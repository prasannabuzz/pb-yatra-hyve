import { randomBytes } from 'node:crypto';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  PRODUCT_LIFECYCLES,
  RENTAL_CATEGORY_LABELS,
  STATUS_LABELS,
  rentalPlace,
  type RentalCategory,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUS_LABELS,
  type BookingStatus,
  type ProductType,
  type SupportCategory,
  type SupportMessageView,
  type SupportPriority,
  type SupportStatus,
  type SupportTicketDetail,
  type SupportTicketListItem,
  type SupportTicketRow,
  type SupportTicketView,
} from '@yatrahyve/shared';
import { db, schema, type Tx } from '../../db/client';
import { outboundRoute } from '../bookings/route-label';
import { AppError } from '../../core/errors';
import { env } from '../../config/env';
import { notify } from '../notifications/notification.service';
import { dueTimes, escalationHistory, firstResponse, priorityDueTimes, setEscalation, slaPolicies, statusChange, timersOf } from './sla.service';
import type { EscalationLevel, SupportLinks } from '@yatrahyve/shared';

/**
 * Support tickets (2.4). A ticket is a thread between a customer and Operations. Status rules:
 * - a customer message (new ticket or reply) → OPEN, waiting for us;
 * - a public staff reply → PENDING_CUSTOMER, unless the agent resolves it with the reply;
 * - internal notes change nothing the customer sees;
 * - CLOSED is final: replies are refused and the customer opens a new ticket.
 */

type TicketRow = typeof schema.supportTickets.$inferSelect;
type MessageRow = typeof schema.supportTicketMessages.$inferSelect;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newTicketReference = () => 'SP' + Array.from(randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');
export const TICKET_REF = /^SP[A-Z0-9]{6}$/;

const ticketUrl = (reference: string) => `${env().PUBLIC_WEB_URL.replace(/\/$/, '')}/support/${reference}`;

export async function getTicketByRef(reference: string): Promise<TicketRow> {
  const [t] = await db().select().from(schema.supportTickets).where(eq(schema.supportTickets.reference, reference.toUpperCase()));
  if (!t) throw new AppError('NOT_FOUND', 'Support request not found');
  return t;
}

/** First departure date of a booking, flight or bus. */
async function travelDateOf(bookingId: string): Promise<string | null> {
  const [seg] = await db()
    .select({ d: schema.bookingSegments.departureDate })
    .from(schema.bookingSegments)
    .where(eq(schema.bookingSegments.bookingId, bookingId))
    .orderBy(asc(schema.bookingSegments.departureDate))
    .limit(1);
  if (seg) return String(seg.d);
  const [bus] = await db().select({ d: schema.bookingBusTrips.departureDate }).from(schema.bookingBusTrips).where(eq(schema.bookingBusTrips.bookingId, bookingId));
  if (bus) return String(bus.d);
  const [stay] = await db().select({ d: schema.bookingHotels.checkIn }).from(schema.bookingHotels).where(eq(schema.bookingHotels.bookingId, bookingId));
  if (stay) return String(stay.d);
  const [tour] = await db().select({ d: schema.bookingTours.departureDate }).from(schema.bookingTours).where(eq(schema.bookingTours.bookingId, bookingId));
  if (tour) return String(tour.d);
  const [policy] = await db().select({ d: schema.bookingInsurance.startDate }).from(schema.bookingInsurance).where(eq(schema.bookingInsurance.bookingId, bookingId));
  if (policy) return String(policy.d);
  const [rental] = await db().select({ d: schema.bookingRentals.pickupDate }).from(schema.bookingRentals).where(eq(schema.bookingRentals.bookingId, bookingId));
  return rental ? String(rental.d) : null;
}

/** Trips in the next two days, and money questions on cancelled bookings, go to the top of the queue. */
async function initialPriority(bookingId: string | null, category: SupportCategory, now = new Date()): Promise<SupportPriority> {
  if (!bookingId) return 'NORMAL';
  const date = await travelDateOf(bookingId);
  if (date) {
    const days = (new Date(`${date}T00:00:00+05:45`).getTime() - now.getTime()) / 86400_000;
    if (days >= -1 && days < 1) return 'URGENT';
    if (days >= -1 && days < 2) return 'HIGH';
  }
  return category === 'PAYMENT' ? 'HIGH' : 'NORMAL';
}

export interface CreateTicketInput {
  category: SupportCategory;
  subject: string;
  message: string;
  booking: { id: string; reference: string; contactName: string; contactEmail: string; contactPhone: string } | null;
  userId: string | null;
  contact: { name: string; email: string; phone: string | null };
}

/** A cancellation or refund request on this booking that a new request is about (3.6). */
async function linksFor(bookingId: string | null, category: SupportCategory) {
  if (!bookingId) return { cancellationId: null, refundId: null };
  let cancellationId: string | null = null;
  let refundId: string | null = null;
  if (category === 'CANCELLATION' || category === 'REFUND') {
    const [c] = await db().select({ id: schema.cancellations.id }).from(schema.cancellations).where(eq(schema.cancellations.bookingId, bookingId)).orderBy(desc(schema.cancellations.createdAt)).limit(1);
    cancellationId = c?.id ?? null;
  }
  if (category === 'REFUND' || category === 'CANCELLATION' || category === 'PAYMENT') {
    const [r] = await db().select({ id: schema.refunds.id }).from(schema.refunds).where(eq(schema.refunds.bookingId, bookingId)).orderBy(desc(schema.refunds.createdAt)).limit(1);
    refundId = r?.id ?? null;
  }
  return { cancellationId, refundId };
}

export async function createTicket(input: CreateTicketInput): Promise<TicketRow> {
  const priority = await initialPriority(input.booking?.id ?? null, input.category);
  const targets = (await slaPolicies())[priority];
  const links = await linksFor(input.booking?.id ?? null, input.category);
  return db().transaction(async (tx) => {
    const now = new Date();
    let ticket: TicketRow | undefined;
    for (let i = 0; i < 5 && !ticket; i++) {
      [ticket] = await tx
        .insert(schema.supportTickets)
        .values({
          reference: newTicketReference(),
          userId: input.userId,
          bookingId: input.booking?.id ?? null,
          contactName: input.contact.name,
          contactEmail: input.contact.email.toLowerCase(),
          contactPhone: input.contact.phone,
          category: input.category,
          subject: input.subject,
          status: 'OPEN',
          priority,
          lastCustomerMessageAt: now,
          ...dueTimes(now, targets),
          ...links,
          createdAt: now,
        })
        .onConflictDoNothing({ target: schema.supportTickets.reference })
        .returning();
    }
    if (!ticket) throw new AppError('INTERNAL_ERROR', 'Could not allocate a support reference');
    await tx.insert(schema.supportTicketMessages).values({ ticketId: ticket.id, authorType: 'CUSTOMER', body: input.message });
    await notify(tx, {
      event: 'SUPPORT_TICKET_RECEIVED',
      to: { email: ticket.contactEmail },
      vars: { name: ticket.contactName, ticketReference: ticket.reference, subject: ticket.subject, bookingReference: input.booking?.reference ?? '', ticketUrl: ticketUrl(ticket.reference) },
      dedupeKey: `support:${ticket.id}:received`,
      bookingId: ticket.bookingId,
      userId: ticket.userId,
    });
    return ticket;
  });
}

export async function addCustomerMessage(ticket: TicketRow, body: string): Promise<void> {
  if (ticket.status === 'CLOSED') throw new AppError('CONFLICT', 'This request is closed. Please open a new one if you still need help.');
  await db().transaction(async (tx) => {
    const now = new Date();
    await tx.insert(schema.supportTicketMessages).values({ ticketId: ticket.id, authorType: 'CUSTOMER', body });
    await tx.update(schema.supportTickets).set({ ...statusChange(ticket, 'OPEN', now), lastCustomerMessageAt: now, updatedAt: now }).where(eq(schema.supportTickets.id, ticket.id));
  });
}

/** The customer says their question is answered. */
export async function customerResolve(ticket: TicketRow): Promise<void> {
  if (ticket.status === 'CLOSED' || ticket.status === 'RESOLVED') return;
  const now = new Date();
  await db().transaction(async (tx) => {
    await tx.insert(schema.supportTicketMessages).values({ ticketId: ticket.id, authorType: 'SYSTEM', body: 'Marked as resolved by the customer.' });
    await tx.update(schema.supportTickets).set(statusChange(ticket, 'RESOLVED', now)).where(eq(schema.supportTickets.id, ticket.id));
  });
}

export interface StaffMessageInput {
  body: string;
  internal: boolean;
  /** Status after a public reply (default PENDING_CUSTOMER). Ignored for internal notes. */
  status?: 'PENDING_CUSTOMER' | 'RESOLVED' | 'CLOSED';
}

export async function addStaffMessage(ticket: TicketRow, staffId: string, input: StaffMessageInput): Promise<void> {
  if (ticket.status === 'CLOSED' && !input.internal) throw new AppError('CONFLICT', 'This ticket is closed; the customer would not see a reply. Add an internal note instead.');
  await db().transaction(async (tx) => {
    const now = new Date();
    const [msg] = await tx.insert(schema.supportTicketMessages).values({ ticketId: ticket.id, authorType: 'STAFF', staffId, body: input.body, internal: input.internal }).returning();
    if (input.internal) {
      await tx.update(schema.supportTickets).set({ updatedAt: now }).where(eq(schema.supportTickets.id, ticket.id));
      return;
    }
    const status = input.status ?? 'PENDING_CUSTOMER';
    await tx
      .update(schema.supportTickets)
      .set({
        ...statusChange(ticket, status, now),
        ...firstResponse(ticket, now),
        lastStaffMessageAt: now,
        // Whoever answers an unassigned ticket takes it.
        assignedTo: ticket.assignedTo ?? staffId,
        updatedAt: now,
      })
      .where(eq(schema.supportTickets.id, ticket.id));
    await notify(tx, {
      event: 'SUPPORT_TICKET_REPLY',
      to: { email: ticket.contactEmail },
      vars: { name: ticket.contactName, ticketReference: ticket.reference, subject: ticket.subject, message: input.body, ticketUrl: ticketUrl(ticket.reference) },
      dedupeKey: `support:${ticket.id}:reply:${msg.id}`,
      bookingId: ticket.bookingId,
      userId: ticket.userId,
    });
  });
}

export interface TicketUpdate {
  status?: SupportStatus;
  priority?: SupportPriority;
  /** Staff id, or null to unassign. */
  assignedTo?: string | null;
}

export async function updateTicket(ticket: TicketRow, staffId: string, staffName: string, u: TicketUpdate): Promise<void> {
  const changes: string[] = [];
  const set: Partial<typeof schema.supportTickets.$inferInsert> = { updatedAt: new Date() };
  if (u.status && u.status !== ticket.status) {
    if (ticket.status === 'CLOSED') throw new AppError('CONFLICT', 'A closed ticket cannot be reopened. Ask the customer to open a new one.');
    Object.assign(set, statusChange(ticket, u.status));
    changes.push(`status ${ticket.status} → ${u.status}`);
  }
  if (u.priority && u.priority !== ticket.priority) {
    set.priority = u.priority;
    Object.assign(set, await priorityDueTimes(ticket, u.priority));
    changes.push(`priority ${ticket.priority} → ${u.priority}`);
  }
  if (u.assignedTo !== undefined && u.assignedTo !== ticket.assignedTo) {
    if (u.assignedTo) {
      const [s] = await db().select({ id: schema.staffUsers.id, name: schema.staffUsers.fullName, active: schema.staffUsers.isActive }).from(schema.staffUsers).where(eq(schema.staffUsers.id, u.assignedTo));
      if (!s?.active) throw new AppError('VALIDATION_ERROR', 'Unknown or inactive staff member');
      changes.push(`assigned to ${s.name}`);
    } else changes.push('unassigned');
    set.assignedTo = u.assignedTo;
  }
  if (!changes.length) return;
  await db().transaction(async (tx) => {
    await tx.update(schema.supportTickets).set(set).where(eq(schema.supportTickets.id, ticket.id));
    // Kept as an internal note so the thread shows who changed what.
    await tx.insert(schema.supportTicketMessages).values({ ticketId: ticket.id, authorType: 'STAFF', staffId, internal: true, body: `${staffName}: ${changes.join('; ')}` });
  });
}

// ---------------------------------------------------------------- 3.6: staff-opened requests and escalation

export interface StaffTicketInput {
  booking: { id: string; reference: string; userId: string | null; contactName: string; contactEmail: string; contactPhone: string | null };
  category: SupportCategory;
  subject: string;
  message: string;
  cancellationId: string | null;
  refundId: string | null;
}

/**
 * Staff write to the customer first, e.g. about a cancellation or a rejected refund. The request starts
 * waiting for the customer; it has no first-response target, and the opener is assigned.
 */
export async function createStaffTicket(input: StaffTicketInput, staffId: string): Promise<TicketRow> {
  const priority = await initialPriority(input.booking.id, input.category);
  const targets = (await slaPolicies())[priority];
  return db().transaction(async (tx) => {
    const now = new Date();
    let ticket: TicketRow | undefined;
    for (let i = 0; i < 5 && !ticket; i++) {
      [ticket] = await tx
        .insert(schema.supportTickets)
        .values({
          reference: newTicketReference(),
          userId: input.booking.userId,
          bookingId: input.booking.id,
          contactName: input.booking.contactName,
          contactEmail: input.booking.contactEmail.toLowerCase(),
          contactPhone: input.booking.contactPhone,
          category: input.category,
          subject: input.subject,
          status: 'PENDING_CUSTOMER',
          priority,
          assignedTo: staffId,
          openedBy: staffId,
          lastStaffMessageAt: now,
          firstResponseAt: now,
          pausedSince: now,
          ...dueTimes(now, targets, true),
          cancellationId: input.cancellationId,
          refundId: input.refundId,
          createdAt: now,
        })
        .onConflictDoNothing({ target: schema.supportTickets.reference })
        .returning();
    }
    if (!ticket) throw new AppError('INTERNAL_ERROR', 'Could not allocate a support reference');
    const [msg] = await tx.insert(schema.supportTicketMessages).values({ ticketId: ticket.id, authorType: 'STAFF', staffId, body: input.message }).returning();
    await notify(tx, {
      event: 'SUPPORT_TICKET_REPLY',
      to: { email: ticket.contactEmail },
      vars: { name: ticket.contactName, ticketReference: ticket.reference, subject: ticket.subject, message: input.message, ticketUrl: ticketUrl(ticket.reference) },
      dedupeKey: `support:${ticket.id}:reply:${msg.id}`,
      bookingId: ticket.bookingId,
      userId: ticket.userId,
    });
    return ticket;
  });
}

/** Raise or lower the escalation level. Lowering needs a supervisor (checked by the route). */
export async function escalateTicket(ticket: TicketRow, level: EscalationLevel, reason: string, staff: { id: string; name: string }): Promise<void> {
  if (ticket.status === 'CLOSED') throw new AppError('CONFLICT', 'A closed request cannot be escalated');
  if (level === ticket.escalationLevel) throw new AppError('CONFLICT', 'The request is already at that level');
  await db().transaction(async (tx) => {
    await setEscalation(tx, ticket, level, reason, staff);
  });
}

// ---------------------------------------------------------------- customer views

async function bookingRefs(ids: (string | null)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const rows = await db().select({ id: schema.bookings.id, reference: schema.bookings.reference }).from(schema.bookings).where(inArray(schema.bookings.id, list));
  return new Map(rows.map((r) => [r.id, r.reference]));
}

function customerMessage(m: MessageRow): SupportMessageView {
  return { id: m.id, author: m.authorType as SupportMessageView['author'], authorName: m.authorType === 'CUSTOMER' ? 'You' : 'YatraHyve support', body: m.body, internal: false, createdAt: m.createdAt.toISOString() };
}

function customerHeader(t: TicketRow, bookingRef: string | null): Omit<SupportTicketView, 'messages'> {
  return {
    reference: t.reference,
    category: t.category as SupportCategory,
    categoryLabel: SUPPORT_CATEGORY_LABELS[t.category as SupportCategory],
    subject: t.subject,
    status: t.status as SupportStatus,
    statusLabel: SUPPORT_STATUS_LABELS[t.status as SupportStatus],
    bookingReference: bookingRef,
    contactEmail: t.contactEmail,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    canReply: t.status !== 'CLOSED',
  };
}

export async function customerTicketView(t: TicketRow): Promise<SupportTicketView> {
  const [refs, messages] = await Promise.all([
    bookingRefs([t.bookingId]),
    db()
      .select()
      .from(schema.supportTicketMessages)
      .where(and(eq(schema.supportTicketMessages.ticketId, t.id), eq(schema.supportTicketMessages.internal, false)))
      .orderBy(asc(schema.supportTicketMessages.createdAt)),
  ]);
  return { ...customerHeader(t, t.bookingId ? (refs.get(t.bookingId) ?? null) : null), messages: messages.map(customerMessage) };
}

/** Tickets a customer may see: their account's, plus those granted to this browser. */
export async function listCustomerTickets(q: { userId: string | null; references: string[]; bookingId?: string | null; staffOpenedOnBooking?: boolean }): Promise<SupportTicketListItem[]> {
  const who: SQL[] = [];
  // 3.6: requests staff opened about a booking the caller can open.
  if (q.staffOpenedOnBooking && q.bookingId) who.push(and(eq(schema.supportTickets.bookingId, q.bookingId), isNotNull(schema.supportTickets.openedBy))!);
  if (q.userId) who.push(eq(schema.supportTickets.userId, q.userId));
  if (q.references.length) who.push(inArray(schema.supportTickets.reference, q.references));
  if (!who.length) return [];
  const where = and(or(...who), q.bookingId ? eq(schema.supportTickets.bookingId, q.bookingId) : undefined);
  const rows = await db().select().from(schema.supportTickets).where(where).orderBy(desc(schema.supportTickets.updatedAt)).limit(100);
  if (!rows.length) return [];
  const refs = await bookingRefs(rows.map((r) => r.bookingId));
  const last = await db()
    .selectDistinctOn([schema.supportTicketMessages.ticketId], { ticketId: schema.supportTicketMessages.ticketId, at: schema.supportTicketMessages.createdAt, author: schema.supportTicketMessages.authorType })
    .from(schema.supportTicketMessages)
    .where(and(inArray(schema.supportTicketMessages.ticketId, rows.map((r) => r.id)), eq(schema.supportTicketMessages.internal, false)))
    .orderBy(schema.supportTicketMessages.ticketId, desc(schema.supportTicketMessages.createdAt));
  const lastBy = new Map(last.map((l) => [l.ticketId, l]));
  return rows.map((t) => {
    const l = lastBy.get(t.id);
    return { ...customerHeader(t, t.bookingId ? (refs.get(t.bookingId) ?? null) : null), lastMessageAt: (l?.at ?? t.createdAt).toISOString(), lastMessageFrom: (l?.author ?? 'CUSTOMER') as SupportTicketListItem['lastMessageFrom'] };
  });
}

// ---------------------------------------------------------------- Operations views

export interface QueueFilter {
  status?: SupportStatus | 'ACTIVE';
  assigned?: 'me' | 'unassigned' | 'any';
  category?: SupportCategory;
  priority?: SupportPriority;
  q?: string;
  bookingId?: string;
  /** 3.6: only requests escalated above the front line. */
  escalated?: boolean;
  /** 3.6: only requests whose SLA is overdue now. */
  overdue?: boolean;
  page: number;
  pageSize: number;
}

export async function queue(f: QueueFilter, staffId: string): Promise<{ rows: SupportTicketRow[]; total: number; counts: Record<string, number> }> {
  const t = schema.supportTickets;
  const conds: SQL[] = [];
  if (f.status === 'ACTIVE') conds.push(inArray(t.status, ['OPEN', 'PENDING_CUSTOMER']));
  else if (f.status) conds.push(eq(t.status, f.status));
  if (f.assigned === 'me') conds.push(eq(t.assignedTo, staffId));
  if (f.assigned === 'unassigned') conds.push(isNull(t.assignedTo));
  if (f.category) conds.push(eq(t.category, f.category));
  if (f.priority) conds.push(eq(t.priority, f.priority));
  if (f.bookingId) conds.push(eq(t.bookingId, f.bookingId));
  if (f.escalated) conds.push(sql`${t.escalationLevel} > 0`, inArray(t.status, ['OPEN', 'PENDING_CUSTOMER']));
  if (f.overdue)
    conds.push(
      eq(t.status, 'OPEN'),
      or(and(isNull(t.firstResponseAt), sql`${t.firstResponseDueAt} < now()`), sql`${t.resolutionDueAt} + make_interval(secs => ${t.pausedSeconds}) < now()`)!,
    );
  if (f.q) {
    const like = `%${f.q.replace(/[%_]/g, '')}%`;
    conds.push(or(ilike(t.reference, like), ilike(t.subject, like), ilike(t.contactEmail, like), ilike(t.contactName, like), sql`${t.bookingId} in (select id from bookings where reference ilike ${like})`)!);
  }
  const where = and(...conds);
  // Most urgent first, then whoever has waited longest for us.
  const order = [
    sql`case when ${t.status} in ('OPEN','PENDING_CUSTOMER') then ${t.escalationLevel} else 0 end desc`,
    sql`case ${t.priority} when 'URGENT' then 0 when 'HIGH' then 1 when 'NORMAL' then 2 else 3 end`,
    sql`case ${t.status} when 'OPEN' then 0 else 1 end`,
    asc(t.lastCustomerMessageAt),
  ];
  const [rows, [{ n }], countRows] = await Promise.all([
    db().select().from(t).where(where).orderBy(...order).limit(f.pageSize).offset((f.page - 1) * f.pageSize),
    db().select({ n: count() }).from(t).where(where),
    db().select({ status: t.status, n: count() }).from(t).groupBy(t.status),
  ]);
  const counts: Record<string, number> = Object.fromEntries(countRows.map((c) => [c.status, Number(c.n)]));
  const [mine] = await db().select({ n: count() }).from(t).where(and(eq(t.assignedTo, staffId), inArray(t.status, ['OPEN', 'PENDING_CUSTOMER'])));
  const [unassigned] = await db().select({ n: count() }).from(t).where(and(isNull(t.assignedTo), eq(t.status, 'OPEN')));
  counts.mine = Number(mine.n);
  counts.unassigned = Number(unassigned.n);
  const [esc] = await db().select({ n: count() }).from(t).where(and(sql`${t.escalationLevel} > 0`, inArray(t.status, ['OPEN', 'PENDING_CUSTOMER'])));
  const [late] = await db()
    .select({ n: count() })
    .from(t)
    .where(and(eq(t.status, 'OPEN'), or(and(isNull(t.firstResponseAt), sql`${t.firstResponseDueAt} < now()`), sql`${t.resolutionDueAt} + make_interval(secs => ${t.pausedSeconds}) < now()`)));
  counts.escalated = Number(esc.n);
  counts.overdue = Number(late.n);
  return { rows: await toRows(rows), total: Number(n), counts };
}

async function toRows(rows: TicketRow[]): Promise<SupportTicketRow[]> {
  if (!rows.length) return [];
  const bookingIds = [...new Set(rows.map((r) => r.bookingId).filter((x): x is string => !!x))];
  const staffIds = [...new Set(rows.map((r) => r.assignedTo).filter((x): x is string => !!x))];
  const policies = await slaPolicies();
  const now = Date.now();
  const [bookings, staff, msgCounts] = await Promise.all([
    bookingIds.length ? db().select({ id: schema.bookings.id, reference: schema.bookings.reference, productType: schema.bookings.productType }).from(schema.bookings).where(inArray(schema.bookings.id, bookingIds)) : [],
    staffIds.length ? db().select({ id: schema.staffUsers.id, name: schema.staffUsers.fullName }).from(schema.staffUsers).where(inArray(schema.staffUsers.id, staffIds)) : [],
    db()
      .select({ ticketId: schema.supportTicketMessages.ticketId, n: count() })
      .from(schema.supportTicketMessages)
      .where(and(inArray(schema.supportTicketMessages.ticketId, rows.map((r) => r.id)), eq(schema.supportTicketMessages.internal, false)))
      .groupBy(schema.supportTicketMessages.ticketId),
  ]);
  const bookingBy = new Map(bookings.map((b) => [b.id, b]));
  const staffBy = new Map(staff.map((s) => [s.id, s]));
  const countBy = new Map(msgCounts.map((m) => [m.ticketId, Number(m.n)]));
  return rows.map((t) => ({
    id: t.id,
    reference: t.reference,
    category: t.category as SupportCategory,
    subject: t.subject,
    status: t.status as SupportStatus,
    priority: t.priority as SupportPriority,
    bookingReference: t.bookingId ? (bookingBy.get(t.bookingId)?.reference ?? null) : null,
    productType: t.bookingId ? (bookingBy.get(t.bookingId)?.productType ?? null) : null,
    contactName: t.contactName,
    contactEmail: t.contactEmail,
    assignedTo: t.assignedTo ? (staffBy.get(t.assignedTo) ?? null) : null,
    createdAt: t.createdAt.toISOString(),
    lastCustomerMessageAt: t.lastCustomerMessageAt?.toISOString() ?? null,
    lastStaffMessageAt: t.lastStaffMessageAt?.toISOString() ?? null,
    firstResponseAt: t.firstResponseAt?.toISOString() ?? null,
    messageCount: countBy.get(t.id) ?? 0,
    escalationLevel: t.escalationLevel as EscalationLevel,
    sla: timersOf(t, policies[t.priority as SupportPriority], now),
  }));
}

export async function staffTicketDetail(t: TicketRow): Promise<SupportTicketDetail> {
  const [[row], messages] = await Promise.all([
    toRows([t]),
    db()
      .select({ m: schema.supportTicketMessages, staffName: schema.staffUsers.fullName })
      .from(schema.supportTicketMessages)
      .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.supportTicketMessages.staffId))
      .where(eq(schema.supportTicketMessages.ticketId, t.id))
      .orderBy(asc(schema.supportTicketMessages.createdAt)),
  ]);
  let booking: SupportTicketDetail['booking'] = null;
  if (t.bookingId) {
    const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.id, t.bookingId));
    if (b) {
      const travelDate = await travelDateOf(b.id);
      const segRoute = outboundRoute(await db().select({ direction: schema.bookingSegments.direction, origin: schema.bookingSegments.origin, destination: schema.bookingSegments.destination, segmentIndex: schema.bookingSegments.segmentIndex }).from(schema.bookingSegments).where(eq(schema.bookingSegments.bookingId, b.id)));
      const seg = segRoute ? { o: segRoute.origin, d: segRoute.destination } : undefined;
      const [bus] = seg ? [] : await db().select({ o: schema.bookingBusTrips.originName, d: schema.bookingBusTrips.destinationName }).from(schema.bookingBusTrips).where(eq(schema.bookingBusTrips.bookingId, b.id));
      const leg = seg ?? bus;
      const [esim] = leg ? [] : await db().select({ d: schema.bookingEsims.destinationName }).from(schema.bookingEsims).where(eq(schema.bookingEsims.bookingId, b.id));
      const [stay] = leg || esim ? [] : await db().select({ name: schema.bookingHotels.hotelName, city: schema.bookingHotels.city }).from(schema.bookingHotels).where(eq(schema.bookingHotels.bookingId, b.id));
      const [tour] = leg || esim || stay ? [] : await db().select({ title: schema.bookingTours.title, dest: schema.bookingTours.destination }).from(schema.bookingTours).where(eq(schema.bookingTours.bookingId, b.id));
      const [policy] = leg || esim || stay || tour ? [] : await db().select({ plan: schema.bookingInsurance.planName }).from(schema.bookingInsurance).where(eq(schema.bookingInsurance.bookingId, b.id));
      const [rental] = leg || esim || stay || tour || policy ? [] : await db().select({ category: schema.bookingRentals.category, p: schema.bookingRentals.pickup, d: schema.bookingRentals.dropoff }).from(schema.bookingRentals).where(eq(schema.bookingRentals.bookingId, b.id));
      const life = PRODUCT_LIFECYCLES[b.productType as ProductType];
      booking = { reference: b.reference, status: b.status, statusLabel: life?.labels[b.status as BookingStatus] ?? STATUS_LABELS[b.status as BookingStatus] ?? b.status, productType: b.productType, totalAmount: b.totalAmount, travelDate, route: leg ? `${leg.o} → ${leg.d}` : esim ? `eSIM · ${esim.d}` : stay ? `${stay.name}, ${stay.city}` : tour ? `${tour.title}, ${tour.dest}` : policy ? `Insurance · ${policy.plan}` : rental ? `${RENTAL_CATEGORY_LABELS[rental.category as RentalCategory] ?? rental.category}: ${rentalPlace(rental.p)?.name ?? rental.p} → ${rentalPlace(rental.d)?.name ?? rental.d}` : null };
    }
  }
  const links: SupportLinks = { cancellation: null, refund: null };
  if (t.cancellationId) {
    const [c] = await db().select().from(schema.cancellations).where(eq(schema.cancellations.id, t.cancellationId));
    if (c) links.cancellation = { id: c.id, status: c.status, reason: c.reason, requestedAt: c.createdAt.toISOString() };
  }
  if (t.refundId) {
    const [r] = await db().select().from(schema.refunds).where(eq(schema.refunds.id, t.refundId));
    if (r) links.refund = { id: r.id, status: r.status, amount: r.amount, requestedAt: r.createdAt.toISOString() };
  }
  const [opener] = t.openedBy ? await db().select({ name: schema.staffUsers.fullName }).from(schema.staffUsers).where(eq(schema.staffUsers.id, t.openedBy)) : [];
  return {
    ...row,
    contactPhone: t.contactPhone,
    customerId: t.userId,
    resolvedAt: t.resolvedAt?.toISOString() ?? null,
    closedAt: t.closedAt?.toISOString() ?? null,
    escalations: await escalationHistory(t.id),
    links,
    openedByStaff: t.openedBy ? (opener?.name ?? 'Staff') : null,
    booking,
    messages: messages.map(({ m, staffName }) => ({
      id: m.id,
      author: m.authorType as SupportMessageView['author'],
      authorName: m.authorType === 'CUSTOMER' ? t.contactName : m.authorType === 'SYSTEM' ? 'System' : (staffName ?? 'Staff'),
      body: m.body,
      internal: m.internal,
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

/** Staff who can be assigned tickets: active, with support.ticket.manage (directly or as Super Admin). */
export async function assignableStaff(): Promise<{ id: string; name: string }[]> {
  const rows = await db()
    .selectDistinct({ id: schema.staffUsers.id, name: schema.staffUsers.fullName })
    .from(schema.staffUsers)
    .innerJoin(schema.staffUserRoles, eq(schema.staffUserRoles.staffUserId, schema.staffUsers.id))
    .innerJoin(schema.roles, eq(schema.roles.id, schema.staffUserRoles.roleId))
    .leftJoin(schema.rolePermissions, eq(schema.rolePermissions.roleId, schema.roles.id))
    .where(and(eq(schema.staffUsers.isActive, true), or(eq(schema.rolePermissions.permission, 'support.ticket.manage'), eq(schema.roles.code, 'SUPER_ADMIN'))))
    .orderBy(asc(schema.staffUsers.fullName));
  return rows;
}

export type { Tx };
