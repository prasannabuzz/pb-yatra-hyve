/**
 * Booking operations (3.1): internal notes, the unified booking timeline and the cross-product
 * cancellation queue. Read by the Operations app's booking detail and Cancellations pages.
 */
import { ticketChips } from '../support/sla.service';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  hoursUntilDeparture,
  NOTIFICATION_EVENT_INFO,
  statusLabel,
  type BookingNote,
  type BookingStatus,
  type CancellationQueueRow,
  type CancellationStatus,
  type NotificationEvent,
  type ProductType,
  type TimelineEvent,
  dedupeTimeline,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { policyLites, rentalLites, travelOf } from './admin-queries';
import { outboundDepartureSql } from '../bookings/route-label';

type Row<T extends { $inferSelect: unknown }> = T['$inferSelect'];
const iso = (d: Date | string) => new Date(d).toISOString();
const clip = (s: string | null | undefined, n = 160) => (!s ? null : s.length > n ? `${s.slice(0, n - 1)}…` : s);
const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

async function staffNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const uuids = [...new Set(ids.filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x)))];
  if (!uuids.length) return new Map();
  const rows = await db().select({ id: schema.staffUsers.id, name: schema.staffUsers.fullName }).from(schema.staffUsers).where(inArray(schema.staffUsers.id, uuids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

// ---------------------------------------------------------------- notes

export async function listNotes(bookingId: string): Promise<BookingNote[]> {
  const rows = await db()
    .select({ n: schema.bookingNotes, name: schema.staffUsers.fullName })
    .from(schema.bookingNotes)
    .innerJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.bookingNotes.staffId))
    .where(eq(schema.bookingNotes.bookingId, bookingId))
    .orderBy(asc(schema.bookingNotes.createdAt));
  return rows.map(({ n, name }) => ({ id: n.id, body: n.body, staffId: n.staffId, staffName: name, createdAt: iso(n.createdAt) }));
}

export async function addNote(bookingId: string, staff: { id: string; fullName: string }, body: string): Promise<BookingNote> {
  const [n] = await db().insert(schema.bookingNotes).values({ bookingId, staffId: staff.id, body }).returning();
  return { id: n.id, body: n.body, staffId: n.staffId, staffName: staff.fullName, createdAt: iso(n.createdAt) };
}

// ---------------------------------------------------------------- timeline

export interface TimelineSources {
  booking: Row<typeof schema.bookings>;
  history: Row<typeof schema.bookingStatusHistory>[];
  payments: Row<typeof schema.payments>[];
  paymentEvents: Row<typeof schema.paymentEvents>[];
  notifications: Row<typeof schema.notificationOutbox>[];
  notes: BookingNote[];
  cancellations: Row<typeof schema.cancellations>[];
  refunds: Row<typeof schema.refunds>[];
}

const PAYMENT_EVENT_TITLES: Record<string, string> = {
  CALLBACK: 'Gateway returned the customer',
  VERIFIED: 'Payment verified with the gateway',
  VERIFY_FAILED: 'Payment verification failed',
  RECONCILED: 'Payment reconciled',
};

/**
 * Everything that happened to a booking, oldest first: status changes, payments and gateway events,
 * messages sent, internal notes, cancellations, refunds and support requests. Built from the records
 * themselves, so nothing here can drift from the booking.
 */
export async function bookingTimeline(src: TimelineSources): Promise<TimelineEvent[]> {
  const b = src.booking;
  const product = b.productType as ProductType;
  const tickets = await db().select().from(schema.supportTickets).where(eq(schema.supportTickets.bookingId, b.id)).orderBy(asc(schema.supportTickets.createdAt));
  const messages = tickets.length
    ? await db().select().from(schema.supportTicketMessages).where(inArray(schema.supportTicketMessages.ticketId, tickets.map((t) => t.id))).orderBy(asc(schema.supportTicketMessages.createdAt))
    : [];
  const names = await staffNames([
    ...src.history.filter((h) => h.actorType === 'admin').map((h) => h.actorId),
    ...src.cancellations.map((c) => c.resolvedBy),
    ...src.refunds.map((r) => r.processedBy),
    ...src.refunds.map((r) => r.approvedBy),
    ...src.payments.map((p) => p.decidedBy),
    ...messages.map((m) => m.staffId),
  ]);
  const who = (type: string, id?: string | null) =>
    type === 'admin' || type === 'staff' ? (id && names.get(id)) || 'Staff' : type === 'customer' ? 'Customer' : type === 'agency' ? 'Agency user' : 'System';

  const out: TimelineEvent[] = [];
  for (const h of src.history) {
    out.push({
      id: `h:${h.id}`,
      at: iso(h.createdAt),
      kind: 'status',
      title: statusLabel(h.toStatus as BookingStatus, product),
      detail: h.reason ?? null,
      actor: who(h.actorType, h.actorId),
      status: h.toStatus,
    });
  }
  for (const p of src.payments) {
    out.push({ id: `p:${p.id}`, at: iso(p.createdAt), kind: 'payment', title: `Payment of ${npr(p.amount)} started (${p.gateway})`, detail: p.merchantReference, actor: null, status: p.status });
    for (const e of src.paymentEvents.filter((x) => x.paymentId === p.id && x.type !== 'INITIATED')) {
      out.push({ id: `pe:${e.id}`, at: iso(e.createdAt), kind: 'payment', title: PAYMENT_EVENT_TITLES[e.type] ?? e.type, detail: p.gateway, actor: null, status: null });
    }
    if (p.decidedBy) out.push({ id: `pd:${p.id}`, at: iso(p.updatedAt), kind: 'payment', title: p.status === 'SUCCESS' ? 'Manual payment confirmed' : 'Manual payment rejected', detail: p.failureReason ?? null, actor: who('admin', p.decidedBy), status: p.status });
  }
  for (const n of src.notifications) {
    const label = NOTIFICATION_EVENT_INFO[n.event as NotificationEvent]?.label ?? n.event;
    out.push({ id: `n:${n.id}`, at: iso(n.sentAt ?? n.createdAt), kind: 'message', title: `${label} (${n.channel.toLowerCase()})`, detail: n.lastError ?? null, actor: null, status: n.status });
  }
  for (const n of src.notes) out.push({ id: `note:${n.id}`, at: n.createdAt, kind: 'note', title: 'Internal note', detail: n.body, actor: n.staffName, status: null });
  for (const c of src.cancellations) {
    out.push({ id: `c:${c.id}`, at: iso(c.createdAt), kind: 'cancellation', title: 'Cancellation requested', detail: c.reason ?? null, actor: who(c.requestedBy), status: 'REQUESTED' });
    if (c.resolvedAt && c.status !== 'REQUESTED') {
      out.push({ id: `cr:${c.id}`, at: iso(c.resolvedAt), kind: 'cancellation', title: c.status === 'APPROVED' ? 'Cancellation approved' : 'Cancellation rejected', detail: c.resolutionNote ?? null, actor: c.resolvedBy ? who('admin', c.resolvedBy) : 'System', status: c.status });
    }
  }
  for (const r of src.refunds) {
    out.push({ id: `r:${r.id}`, at: iso(r.createdAt), kind: 'refund', title: `Refund of ${npr(r.amount)} requested`, detail: r.reason ?? null, actor: null, status: 'PENDING' });
    if (r.approvedAt) out.push({ id: `ra:${r.id}`, at: iso(r.approvedAt), kind: 'refund', title: r.status === 'REJECTED' ? 'Refund rejected' : `Refund of ${npr(r.amount)} approved`, detail: r.decisionNote ?? null, actor: r.approvedBy ? who('admin', r.approvedBy) : null, status: r.status === 'REJECTED' ? 'REJECTED' : 'APPROVED' });
    if (r.processedAt) out.push({ id: `rp:${r.id}`, at: iso(r.processedAt), kind: 'refund', title: r.status === 'PROCESSED' ? `Refund of ${npr(r.amount)} paid` : 'Refund declined', detail: r.gatewayReference ?? null, actor: r.processedBy ? who('admin', r.processedBy) : null, status: r.status });
  }
  for (const t of tickets) {
    out.push({ id: `t:${t.id}`, at: iso(t.createdAt), kind: 'support', title: `Support request ${t.reference} opened: ${t.subject}`, detail: null, actor: 'Customer', status: t.status, ref: t.reference });
    for (const m of messages.filter((x) => x.ticketId === t.id)) {
      const author = m.authorType === 'STAFF' ? who('admin', m.staffId) : m.authorType === 'CUSTOMER' ? 'Customer' : 'System';
      out.push({
        id: `tm:${m.id}`,
        at: iso(m.createdAt),
        kind: 'support',
        title: m.internal ? `Internal note on ${t.reference}` : m.authorType === 'STAFF' ? `Reply on ${t.reference}` : m.authorType === 'CUSTOMER' ? `Customer wrote on ${t.reference}` : `Update on ${t.reference}`,
        detail: clip(m.body),
        actor: author,
        status: null,
        ref: t.reference,
      });
    }
  }
  return dedupeTimeline(out);
}

// ---------------------------------------------------------------- cancellation queue

export async function cancellationQueue(opts: { status: CancellationStatus; product?: ProductType; page: number; pageSize: number }) {
  const C = schema.cancellations;
  const B = schema.bookings;
  const where: SQL[] = [eq(C.status, opts.status)];
  if (opts.product) where.push(eq(B.productType, opts.product));
  const cond = and(...where);
  // Open requests: upcoming departures first, soonest first (the most urgent); already departed after.
  // Resolved: most recent first. Departure is a Nepal-local "YYYY-MM-DD HH:MM" string.
  const departure = sql`coalesce(
    ${outboundDepartureSql('bookings.id')},
    (select bt.departure_date::text || ' ' || bt.departure_time from ${schema.bookingBusTrips} bt where bt.booking_id = ${B.id}),
    (select bh.check_in::text || ' ' || bh.check_in_from from ${schema.bookingHotels} bh where bh.booking_id = ${B.id}),
    (select bto.departure_date::text || ' ' || bto.start_time from ${schema.bookingTours} bto where bto.booking_id = ${B.id}),
    (select bi.start_date::text || ' 00:00' from booking_insurance bi where bi.booking_id = bookings.id),
    (select br.pickup_date::text || ' ' || br.pickup_time from booking_rentals br where br.booking_id = bookings.id)
  )`;
  const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(C).innerJoin(B, eq(B.id, C.bookingId)).where(cond);
  const rows = await db()
    .select({ c: C, b: { id: B.id, reference: B.reference, productType: B.productType, status: B.status, pnr: B.pnr, contactName: B.contactName, totalAmount: B.totalAmount, provider: B.provider } })
    .from(C)
    .innerJoin(B, eq(B.id, C.bookingId))
    .where(cond)
    .orderBy(
      ...(opts.status === 'REQUESTED'
        ? [sql`(${departure} < to_char(now() at time zone 'Asia/Kathmandu', 'YYYY-MM-DD HH24:MI')) asc`, sql`${departure} asc nulls last`, asc(C.createdAt)]
        : [desc(C.resolvedAt), desc(C.createdAt)]),
    )
    .limit(opts.pageSize)
    .offset((opts.page - 1) * opts.pageSize);
  const ids = rows.map((r) => r.b.id);
  const [segs, trips, stays, tours, policies, rentals, names] = await Promise.all([
    ids.length ? db().select().from(schema.bookingSegments).where(inArray(schema.bookingSegments.bookingId, ids)) : [],
    ids.length ? db().select().from(schema.bookingBusTrips).where(inArray(schema.bookingBusTrips.bookingId, ids)) : [],
    ids.length ? db().select().from(schema.bookingHotels).where(inArray(schema.bookingHotels.bookingId, ids)) : [],
    ids.length ? db().select().from(schema.bookingTours).where(inArray(schema.bookingTours.bookingId, ids)) : [],
    policyLites(ids),
    rentalLites(ids),
    staffNames(rows.map((r) => r.c.resolvedBy)),
  ]);
  const chips = await ticketChips(ids);
  const counts = await db()
    .select({ status: C.status, n: sql<number>`count(*)::int` })
    .from(C)
    .innerJoin(B, eq(B.id, C.bookingId))
    .where(opts.product ? eq(B.productType, opts.product) : undefined)
    .groupBy(C.status);
  const cancellations: CancellationQueueRow[] = rows.map(({ c, b }) => {
    const travel = travelOf(segs.filter((s) => s.bookingId === b.id), trips.find((t) => t.bookingId === b.id), stays.find((t) => t.bookingId === b.id), tours.find((t) => t.bookingId === b.id), policies.find((t) => t.bookingId === b.id), rentals.find((t) => t.bookingId === b.id));
    return {
      id: c.id,
      status: c.status as CancellationStatus,
      reason: c.reason,
      requestedBy: c.requestedBy,
      requestedAt: iso(c.createdAt),
      resolvedAt: c.resolvedAt ? iso(c.resolvedAt) : null,
      resolvedByName: c.resolvedBy ? (names.get(c.resolvedBy) ?? 'Staff') : c.resolvedAt ? 'System' : null,
      resolutionNote: c.resolutionNote,
      booking: { reference: b.reference, productType: b.productType as ProductType, status: b.status, pnr: b.pnr, contactName: b.contactName, totalAmount: b.totalAmount, provider: b.provider },
      travel,
      hoursToDeparture: travel?.departureTime ? Math.round(hoursUntilDeparture(travel.departureDate, travel.departureTime) * 10) / 10 : null,
      supportTickets: chips.get(b.id) ?? [],
    };
  });
  return { total, page: opts.page, pageSize: opts.pageSize, counts: Object.fromEntries(counts.map((x) => [x.status, x.n])) as Partial<Record<CancellationStatus, number>>, cancellations };
}
