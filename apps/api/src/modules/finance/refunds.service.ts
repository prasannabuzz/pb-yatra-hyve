import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { AdminRefundRow, BookingStatus, RefundCounts, RefundEventAction, RefundStatus } from '@yatrahyve/shared';
import { db, schema, type Tx } from '../../db/client';
import { ticketChips } from '../support/sla.service';
import { AppError } from '../../core/errors';
import { transition } from '../../core/state-machine';
import { notifyRefund } from '../notifications/booking-events';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';

/**
 * The one refund workflow (3.5), the same for flights, buses and anything later:
 *   REQUESTED  started by staff, the system (duplicate payment, operator cancellation, late transfer) or a customer action
 *   PENDING    approved by Finance (refund.approve, and not the person who started it); the ledger books it
 *   PROCESSED  paid out at the gateway or to the agency wallet (refund.process, maker-checker by policy)
 *   REJECTED   not approved; the booking goes back to where it was
 */

export async function refundEvent(tx: Tx, refundId: string, action: RefundEventAction, amount: number, note: string | null, actor: { type: 'staff' | 'system' | 'customer'; id: string | null }) {
  await tx.insert(schema.refundEvents).values({ refundId, action, amount, note, actorType: actor.type, actorId: actor.id });
}

async function lockRefund(tx: Tx, id: string) {
  const [r] = await tx.select().from(schema.refunds).where(eq(schema.refunds.id, id)).for('update');
  if (!r) throw new AppError('NOT_FOUND', 'Refund not found');
  return r;
}

const captured = async (tx: Tx, paymentId: string | null) => {
  if (!paymentId) return null;
  const [p] = await tx.select({ amount: schema.payments.amount, verified: schema.payments.verifiedAmount }).from(schema.payments).where(eq(schema.payments.id, paymentId));
  return p ? (p.verified ?? p.amount) : null;
};

/** Approve a requested refund, optionally for less than was asked. */
export async function approveRefund(id: string, staffId: string, input: { amount?: number; note?: string | null }) {
  const out = await db().transaction(async (tx) => {
    const r = await lockRefund(tx, id);
    if (r.status !== 'REQUESTED') throw new AppError('CONFLICT', `This refund is ${r.status === 'PENDING' ? 'already approved' : r.status === 'PROCESSED' ? 'already paid' : 'rejected'}`);
    if (r.requestedByType === 'staff' && r.requestedBy === staffId) throw new AppError('FORBIDDEN', 'Someone else must approve a refund you started');
    const amount = input.amount ?? r.amount;
    if (amount > r.amount) throw new AppError('VALIDATION_ERROR', `Approve at most the amount requested (NPR ${r.amount.toLocaleString('en-IN')})`);
    const max = await captured(tx, r.paymentId);
    if (max != null && amount > max) throw new AppError('VALIDATION_ERROR', 'A refund cannot exceed the amount paid');
    // Two approved refunds of the same payment can't add up to more than it captured.
    if (r.paymentId && max != null) {
      const [{ other }] = await tx
        .select({ other: sql<number>`coalesce(sum(${schema.refunds.amount}), 0)::float` })
        .from(schema.refunds)
        .where(and(eq(schema.refunds.paymentId, r.paymentId), inArray(schema.refunds.status, ['PENDING', 'PROCESSED']), sql`${schema.refunds.id} <> ${id}`));
      if (other + amount > max + 0.001) throw new AppError('CONFLICT', `NPR ${other.toLocaleString('en-IN')} of this payment is already being refunded; at most NPR ${(max - other).toLocaleString('en-IN')} is left`);
    }
    await tx
      .update(schema.refunds)
      .set({ status: 'PENDING', amount, requestedAmount: amount !== r.amount ? r.amount : null, approvedBy: staffId, approvedAt: new Date(), decisionNote: input.note ?? null })
      .where(eq(schema.refunds.id, id));
    await refundEvent(tx, id, 'APPROVED', amount, input.note ?? (amount !== r.amount ? `Lowered from NPR ${r.amount.toLocaleString('en-IN')}` : null), { type: 'staff', id: staffId });
    await notifyRefund(tx, id, 'approved');
    return { bookingId: r.bookingId, amount, requested: r.amount };
  });
  await syncBookingLedgerSafe(out.bookingId);
  return out;
}

/** Reject a requested refund. A booking held in "refund in progress" for it goes back to its earlier status. */
export async function rejectRefund(id: string, staffId: string, reason: string) {
  return db().transaction(async (tx) => {
    const r = await lockRefund(tx, id);
    if (r.status !== 'REQUESTED') throw new AppError('CONFLICT', `Only a refund waiting for approval can be rejected; this one is ${r.status === 'PENDING' ? 'approved' : r.status.toLowerCase()}`);
    if (r.requestedByType === 'staff' && r.requestedBy === staffId) throw new AppError('FORBIDDEN', 'Someone else must decide a refund you started');
    await tx.update(schema.refunds).set({ status: 'REJECTED', approvedBy: staffId, approvedAt: new Date(), decisionNote: reason }).where(eq(schema.refunds.id, id));
    await refundEvent(tx, id, 'REJECTED', r.amount, reason, { type: 'staff', id: staffId });

    let restored: BookingStatus | null = null;
    const [b] = await tx.select({ status: schema.bookings.status }).from(schema.bookings).where(eq(schema.bookings.id, r.bookingId));
    const [open] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.refunds)
      .where(and(eq(schema.refunds.bookingId, r.bookingId), inArray(schema.refunds.status, ['REQUESTED', 'PENDING'])));
    if (b.status === 'REFUND_PENDING' && Number(open.n) === 0) {
      const [h] = await tx
        .select({ from: schema.bookingStatusHistory.fromStatus })
        .from(schema.bookingStatusHistory)
        .where(and(eq(schema.bookingStatusHistory.bookingId, r.bookingId), eq(schema.bookingStatusHistory.toStatus, 'REFUND_PENDING')))
        .orderBy(desc(schema.bookingStatusHistory.createdAt))
        .limit(1);
      const back = (h?.from ?? 'CANCELLED') as BookingStatus;
      if (['CANCELLED', 'TICKETING_FAILED', 'EXPIRED'].includes(back)) {
        await transition(tx, r.bookingId, 'REFUND_PENDING', back, { type: 'admin', id: staffId }, `Refund rejected: ${reason}`);
        restored = back;
      }
    }
    return { bookingId: r.bookingId, restored };
  });
}

/** Records the payout step in the history; called from the refund.process handler. */
export async function recordRefundPaid(tx: Tx, refundId: string, amount: number, gatewayReference: string, staffId: string) {
  await refundEvent(tx, refundId, 'PAID', amount, gatewayReference, { type: 'staff', id: staffId });
}

// ---------------------------------------------------------------- read

export async function listRefunds(f: { status?: RefundStatus; q?: string; page: number; pageSize: number }) {
  const where: SQL[] = [];
  if (f.status) where.push(eq(schema.refunds.status, f.status));
  if (f.q) {
    const like = `%${f.q.replace(/[%_]/g, '')}%`;
    where.push(or(eq(schema.bookings.reference, f.q.toUpperCase()), ilike(schema.bookings.contactName, like), ilike(schema.bookings.contactEmail, like), ilike(schema.payments.merchantReference, like), ilike(schema.refunds.gatewayReference, like))!);
  }
  const cond = where.length ? and(...where) : undefined;
  const base = () =>
    db()
      .select({ r: schema.refunds, ref: schema.bookings.reference, product: schema.bookings.productType, provider: schema.bookings.provider, customer: schema.bookings.contactName, gateway: schema.payments.gateway, merchantReference: schema.payments.merchantReference, paid: schema.payments.verifiedAmount, paidAmount: schema.payments.amount })
      .from(schema.refunds)
      .innerJoin(schema.bookings, eq(schema.bookings.id, schema.refunds.bookingId))
      .leftJoin(schema.payments, eq(schema.payments.id, schema.refunds.paymentId));
  const [{ total }] = await db()
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.refunds)
    .innerJoin(schema.bookings, eq(schema.bookings.id, schema.refunds.bookingId))
    .leftJoin(schema.payments, eq(schema.payments.id, schema.refunds.paymentId))
    .where(cond);
  const rows = await base()
    .where(cond)
    .orderBy(sql`case ${schema.refunds.status} when 'REQUESTED' then 0 when 'PENDING' then 1 else 2 end`, desc(schema.refunds.createdAt))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);
  return { total, refunds: await toRows(rows), counts: await refundCounts() };
}

export async function getRefund(id: string): Promise<AdminRefundRow> {
  const rows = await db()
    .select({ r: schema.refunds, ref: schema.bookings.reference, product: schema.bookings.productType, provider: schema.bookings.provider, customer: schema.bookings.contactName, gateway: schema.payments.gateway, merchantReference: schema.payments.merchantReference, paid: schema.payments.verifiedAmount, paidAmount: schema.payments.amount })
    .from(schema.refunds)
    .innerJoin(schema.bookings, eq(schema.bookings.id, schema.refunds.bookingId))
    .leftJoin(schema.payments, eq(schema.payments.id, schema.refunds.paymentId))
    .where(eq(schema.refunds.id, id));
  if (!rows.length) throw new AppError('NOT_FOUND', 'Refund not found');
  return (await toRows(rows))[0];
}

type Row = {
  r: typeof schema.refunds.$inferSelect;
  ref: string;
  product: string;
  provider: string;
  customer: string;
  gateway: string | null;
  merchantReference: string | null;
  paid: number | null;
  paidAmount: number | null;
};

async function toRows(rows: Row[]): Promise<AdminRefundRow[]> {
  if (!rows.length) return [];
  const ids = rows.map((x) => x.r.id);
  const events = await db().select().from(schema.refundEvents).where(inArray(schema.refundEvents.refundId, ids)).orderBy(schema.refundEvents.createdAt);
  const staffIds = [...new Set([...rows.flatMap((x) => [x.r.requestedBy, x.r.approvedBy]), ...events.filter((e) => e.actorType === 'staff').map((e) => e.actorId)].filter((v): v is string => !!v))];
  const staff = staffIds.length ? await db().select({ id: schema.staffUsers.id, name: schema.staffUsers.fullName }).from(schema.staffUsers).where(inArray(schema.staffUsers.id, staffIds)) : [];
  const name = (id: string | null) => (id ? (staff.find((s) => s.id === id)?.name ?? 'Staff') : null);
  const pendingPayouts = await db()
    .select({ id: schema.approvalRequests.entityId })
    .from(schema.approvalRequests)
    .where(and(eq(schema.approvalRequests.action, 'refund.process'), eq(schema.approvalRequests.status, 'PENDING'), inArray(schema.approvalRequests.entityId, ids)));
  const chips = await ticketChips(rows.map((x) => x.r.bookingId));
  return rows.map(({ r, ref, product, provider, customer, gateway, merchantReference, paid, paidAmount }) => ({
    id: r.id,
    bookingReference: ref,
    productType: product,
    provider,
    customer,
    status: r.status as RefundStatus,
    amount: r.amount,
    requestedAmount: r.requestedAmount,
    maxAmount: paid ?? paidAmount ?? r.amount,
    reason: r.reason,
    gateway,
    merchantReference,
    gatewayReference: r.gatewayReference,
    requestedBy: { type: r.requestedByType as 'staff' | 'system' | 'customer', id: r.requestedBy, name: r.requestedByType === 'staff' ? name(r.requestedBy) : r.requestedByType === 'customer' ? 'Customer' : 'System' },
    approvedByName: name(r.approvedBy),
    approvedAt: r.approvedAt?.toISOString() ?? null,
    decisionNote: r.decisionNote,
    processedAt: r.processedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    payoutPendingApproval: pendingPayouts.some((p) => p.id === r.id),
    events: events
      .filter((e) => e.refundId === r.id)
      .map((e) => ({ action: e.action as RefundEventAction, amount: e.amount, note: e.note, actorType: e.actorType as 'staff' | 'system' | 'customer', actorName: e.actorType === 'staff' ? name(e.actorId) : e.actorType === 'customer' ? 'Customer' : 'System', at: e.createdAt.toISOString() })),
    supportTickets: chips.get(r.bookingId) ?? [],
  }));
}

export async function refundCounts(): Promise<RefundCounts> {
  const rows = await db()
    .select({ status: schema.refunds.status, n: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${schema.refunds.amount}), 0)::float` })
    .from(schema.refunds)
    .groupBy(schema.refunds.status);
  const get = (s: RefundStatus) => rows.find((r) => r.status === s);
  return {
    REQUESTED: Number(get('REQUESTED')?.n ?? 0),
    PENDING: Number(get('PENDING')?.n ?? 0),
    PROCESSED: Number(get('PROCESSED')?.n ?? 0),
    REJECTED: Number(get('REJECTED')?.n ?? 0),
    toApproveAmount: Number(get('REQUESTED')?.amount ?? 0),
    toPayAmount: Number(get('PENDING')?.amount ?? 0),
  };
}
