import { randomBytes } from 'node:crypto';
import { and, desc, eq, lt } from 'drizzle-orm';
import { PRODUCT_LIFECYCLES, type BookingStatus, type ProductType } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError, isAppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { transition, type Actor } from '../../core/state-machine';
import type { PaymentInitiation } from '../../integrations/payments/types';
import { getBookingById, getBookingByRef } from '../bookings/booking-view';
import { issueTickets } from '../tickets/ticketing.service';
import { queueRefund } from '../bookings/orchestrator';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';
import { notifyRefund } from '../notifications/booking-events';
import { debitWalletForBooking, notifyWallet } from '../ledger/ledger.service';
import { assertMethodAllowed } from './payment-methods.service';

type PaymentRow = typeof schema.payments.$inferSelect;

const PAYABLE: BookingStatus[] = ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'];

/** Payable now: after a hold (flights, buses), or straight away for products with no hold (eSIM, 6.2). */
function payable(b: { productType: string; status: string }): boolean {
  const status = b.status as BookingStatus;
  if (PAYABLE.includes(status)) return true;
  return status === 'PASSENGER_DETAILS_SUBMITTED' && !!PRODUCT_LIFECYCLES[b.productType as ProductType]?.transitions[status]?.includes('PAYMENT_PENDING');
}
const windowEnded = (b: { productType: string }) =>
  b.productType === 'TOUR' ? 'Your place hold has expired. Please choose the departure again.' : b.productType === 'FLIGHT' || b.productType === 'BUS' ? 'Your seat hold has expired. Please search again.' : 'The time to pay for this booking has run out. Please book again.';

function callbackUrls(ctx: AppContext, gateway: string, merchantReference: string) {
  // Reference in the path: eSewa appends "?data=…" to success_url.
  const base = `${ctx.env.PUBLIC_API_URL}/api/payments/callback/${gateway}/${encodeURIComponent(merchantReference)}`;
  return { successUrl: base, failureUrl: `${base}?result=failure` };
}

export async function initiatePayment(
  ctx: AppContext,
  reference: string,
  gatewayCode: string,
  actor: Actor,
): Promise<{ paymentId: string; initiation: PaymentInitiation }> {
  if (gatewayCode === 'wallet') throw new AppError('VALIDATION_ERROR', 'Wallet payments are made by the agency from the Business portal');
  const gateway = ctx.payments.get(gatewayCode);
  const booking = await getBookingByRef(reference);
  const status = booking.status as BookingStatus;
  if (!payable(booking)) {
    throw new AppError('INVALID_STATE_TRANSITION', `This booking cannot be paid now (${status}).`);
  }
  if (booking.holdExpiresAt && booking.holdExpiresAt.getTime() < Date.now() + 60_000) {
    if (status !== 'PAYMENT_PENDING') {
      await transition(db(), booking.id, status, 'EXPIRED', { type: 'system' }, 'Hold expired before payment').catch(() => undefined);
    }
    throw new AppError('HOLD_EXPIRED', windowEnded(booking));
  }

  // Already paid (e.g. verified in another tab)?
  const [success] = await db()
    .select()
    .from(schema.payments)
    .where(and(eq(schema.payments.bookingId, booking.id), eq(schema.payments.status, 'SUCCESS')));
  if (success) throw new AppError('CONFLICT', 'This booking has already been paid.');
  // Enabled for this channel, configured on this server, and within its limits (amount, hold time).
  const method = await assertMethodAllowed(ctx, booking, gatewayCode);

  // Reuse a pending payment on the same gateway; otherwise check the old one before replacing it.
  const [pending] = await db()
    .select()
    .from(schema.payments)
    .where(and(eq(schema.payments.bookingId, booking.id), eq(schema.payments.status, 'PENDING')));
  if (pending) {
    const verified = await verifyPayment(ctx, pending.id, { type: 'system' });
    if (verified.status === 'SUCCESS') throw new AppError('CONFLICT', 'This booking has already been paid.');
    if (verified.status === 'PENDING') {
      if (pending.gateway === 'bank_transfer' && pending.depositReportedAt && gatewayCode !== 'bank_transfer') {
        throw new AppError('CONFLICT', 'You’ve told us you paid by bank transfer, and our finance team is checking it. Please contact support if you’d rather pay another way.');
      }
      if (pending.gateway === gatewayCode) {
        const [ev] = await db()
          .select()
          .from(schema.paymentEvents)
          .where(and(eq(schema.paymentEvents.paymentId, pending.id), eq(schema.paymentEvents.type, 'INITIATED')))
          .orderBy(desc(schema.paymentEvents.createdAt))
          .limit(1);
        if (ev?.payload) return { paymentId: pending.id, initiation: ev.payload as PaymentInitiation };
      }
      // Switching gateway — supersede old attempt. If it later turns out paid, reconciliation flags a refund.
      await db()
        .update(schema.payments)
        .set({ status: 'CANCELLED', failureReason: 'Superseded by new payment attempt', updatedAt: new Date() })
        .where(and(eq(schema.payments.id, pending.id), eq(schema.payments.status, 'PENDING')));
    }
  }

  const merchantReference = `${booking.reference}-${randomBytes(3).toString('hex').toUpperCase()}`;
  const fresh = await getBookingById(booking.id);
  const payment = await db().transaction(async (tx) => {
    const [p] = await tx
      .insert(schema.payments)
      .values({ bookingId: booking.id, gateway: gatewayCode, merchantReference, status: 'PENDING', amount: booking.totalAmount, currency: booking.currency })
      .returning();
    if (fresh.status !== 'PAYMENT_PENDING') {
      await transition(tx, booking.id, fresh.status as BookingStatus, 'PAYMENT_PENDING', actor, `Payment started via ${gatewayCode}`);
    }
    return p;
  });

  let initiation: PaymentInitiation;
  try {
    initiation = await gateway.initiate({
      merchantReference,
      amount: payment.amount,
      bookingReference: booking.reference,
      contact: { name: booking.contactName, email: booking.contactEmail, phone: booking.contactPhone },
      bookingId: booking.id,
      instructions: method.instructions,
      ...callbackUrls(ctx, gatewayCode, merchantReference),
    });
  } catch (e) {
    await db().transaction(async (tx) => {
      await tx.update(schema.payments).set({ status: 'FAILED', failureReason: (e as Error).message, updatedAt: new Date() }).where(eq(schema.payments.id, payment.id));
      await transition(tx, booking.id, 'PAYMENT_PENDING', 'PAYMENT_FAILED', { type: 'system' }, 'Gateway initiation failed');
    });
    throw e;
  }
  await db().transaction(async (tx) => {
    if (initiation.gatewayReference) {
      await tx.update(schema.payments).set({ gatewayReference: initiation.gatewayReference }).where(eq(schema.payments.id, payment.id));
    }
    await tx.insert(schema.paymentEvents).values({ paymentId: payment.id, type: 'INITIATED', payload: initiation });
  });
  return { paymentId: payment.id, initiation };
}

/** Gateway redirect back to us. The browser's claims are recorded but never trusted. */
export async function handleCallback(
  ctx: AppContext,
  gatewayCode: string,
  merchantReference: string,
  query: Record<string, unknown>,
): Promise<{ bookingReference: string; status: PaymentRow['status'] }> {
  const gateway = ctx.payments.getAny(gatewayCode);
  const [payment] = await db().select().from(schema.payments).where(eq(schema.payments.merchantReference, merchantReference));
  if (!payment || payment.gateway !== gatewayCode) throw new AppError('NOT_FOUND', 'Payment not found');
  const cb = gateway.parseCallback(query);
  await db().insert(schema.paymentEvents).values({
    paymentId: payment.id,
    type: 'CALLBACK',
    payload: { claimedStatus: cb.claimedStatus, signatureValid: cb.signatureValid, gatewayReference: cb.gatewayReference },
  });
  if (cb.signatureValid === false) logger.warn({ paymentId: payment.id }, 'Payment callback signature invalid — ignoring claims');
  if (cb.gatewayReference && !payment.gatewayReference && cb.signatureValid !== false) {
    await db().update(schema.payments).set({ gatewayReference: cb.gatewayReference }).where(eq(schema.payments.id, payment.id));
  }
  const verified = await verifyPayment(ctx, payment.id, { type: 'system' });
  const booking = await getBookingById(payment.bookingId);
  return { bookingReference: booking.reference, status: verified.status };
}

/**
 * Server-to-server verification. Idempotent: an already-final payment is returned as is.
 * On success the booking moves to PAYMENT_SUCCESS and ticket issuance is triggered.
 */
export async function verifyPayment(ctx: AppContext, paymentId: string, actor: Actor): Promise<PaymentRow> {
  const [payment] = await db().select().from(schema.payments).where(eq(schema.payments.id, paymentId));
  if (!payment) throw new AppError('NOT_FOUND', 'Payment not found');
  if (payment.status === 'SUCCESS' || payment.status === 'FAILED' || payment.status === 'REFUNDED') return payment;

  const gateway = ctx.payments.getAny(payment.gateway);
  let result;
  try {
    result = await gateway.verify({
      merchantReference: payment.merchantReference,
      gatewayReference: payment.gatewayReference,
      amount: payment.amount,
      bookingId: payment.bookingId,
    });
  } catch (e) {
    await db()
      .update(schema.payments)
      .set({ verificationAttempts: payment.verificationAttempts + 1, updatedAt: new Date() })
      .where(eq(schema.payments.id, payment.id));
    await db().insert(schema.paymentEvents).values({ paymentId: payment.id, type: 'VERIFY_ERROR', payload: { message: (e as Error).message } });
    if (isAppError(e)) return { ...payment, verificationAttempts: payment.verificationAttempts + 1 };
    throw e;
  }
  await db().insert(schema.paymentEvents).values({ paymentId: payment.id, type: 'VERIFIED', payload: { status: result.status, amount: result.amount, message: result.message } });

  if (result.status === 'PENDING') {
    await db()
      .update(schema.payments)
      .set({ verificationAttempts: payment.verificationAttempts + 1, updatedAt: new Date() })
      .where(eq(schema.payments.id, payment.id));
    return (await db().select().from(schema.payments).where(eq(schema.payments.id, payment.id)))[0];
  }

  if (result.status === 'SUCCESS') return settleSuccess(ctx, payment, result, actor);

  return markPaymentFailed(payment, result.message ?? 'Payment failed', actor);
}


/**
 * A payment is confirmed (by the gateway, or by finance for a bank transfer). Checks the amount, records it,
 * moves the booking to PAYMENT_SUCCESS and starts ticketing. A second payment for the same booking, or one
 * for a cancelled booking, is recorded and queued for refund instead.
 */
async function settleSuccess(
  ctx: AppContext,
  payment: PaymentRow,
  result: { amount: number | null; gatewayReference: string | null },
  actor: Actor,
  opts: { decidedBy?: string | null; refundIfEnded?: boolean } = {},
): Promise<PaymentRow> {
  const decided = opts.decidedBy ? { decidedBy: opts.decidedBy } : {};
  if (result.amount === null || Math.round(result.amount * 100) < Math.round(payment.amount * 100)) {
    logger.error({ paymentId: payment.id, expected: payment.amount, got: result.amount }, 'Payment amount mismatch');
    return markPaymentFailed(payment, `Amount mismatch: expected ${payment.amount}, gateway reported ${result.amount}`, actor);
  }
  const outcome = await db().transaction(async (tx) => {
    const [already] = await tx
      .select({ id: schema.payments.id })
      .from(schema.payments)
      .where(and(eq(schema.payments.bookingId, payment.bookingId), eq(schema.payments.status, 'SUCCESS')));
    if (already) {
      // Customer paid twice — record and queue a refund for this one.
      await tx
        .update(schema.payments)
        .set({ status: 'REFUNDED', verifiedAmount: result.amount, gatewayReference: result.gatewayReference ?? payment.gatewayReference, verifiedAt: new Date(), failureReason: 'Duplicate payment — refund required', updatedAt: new Date(), ...decided })
        .where(eq(schema.payments.id, payment.id));
      await queueRefund(tx, { bookingId: payment.bookingId, payment: { id: payment.id, amount: result.amount!, verifiedAmount: result.amount! }, reason: 'Duplicate payment', actor });
      return 'duplicate' as const;
    }
    const [b] = await tx.select({ status: schema.bookings.status }).from(schema.bookings).where(eq(schema.bookings.id, payment.bookingId));
    const from = b.status as BookingStatus;
    if (opts.refundIfEnded && !PAYABLE.includes(from)) {
      // A bank transfer confirmed after the booking expired or was cancelled: the seats are gone, so the
      // money goes back. (Gateway payments keep the older behaviour below and try to ticket.)
      await tx
        .update(schema.payments)
        .set({ status: 'REFUNDED', verifiedAmount: result.amount, gatewayReference: result.gatewayReference ?? payment.gatewayReference, verifiedAt: new Date(), failureReason: `Received after the booking ended (${from.toLowerCase()}) — refund required`, updatedAt: new Date(), ...decided })
        .where(eq(schema.payments.id, payment.id));
      await queueRefund(tx, { bookingId: payment.bookingId, payment: { id: payment.id, amount: result.amount!, verifiedAmount: result.amount! }, reason: 'Bank transfer received after the booking ended', actor });
      return 'recorded' as const;
    }
    await tx
      .update(schema.payments)
      .set({ status: 'SUCCESS', verifiedAmount: result.amount, gatewayReference: result.gatewayReference ?? payment.gatewayReference, verifiedAt: new Date(), updatedAt: new Date(), ...decided })
      .where(eq(schema.payments.id, payment.id));
    if (['PAYMENT_PENDING', 'PAYMENT_FAILED', 'EXPIRED', 'RESERVED'].includes(from)) {
      if (from === 'RESERVED') {
        await transition(tx, payment.bookingId, 'RESERVED', 'PAYMENT_PENDING', actor, 'Late payment verification');
        await transition(tx, payment.bookingId, 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', actor, `Verified with ${payment.gateway}`);
      } else {
        await transition(tx, payment.bookingId, from, 'PAYMENT_SUCCESS', actor, `Verified with ${payment.gateway}`);
      }
      return 'paid' as const;
    }
    if (from === 'CANCELLED') {
      await queueRefund(tx, {
        bookingId: payment.bookingId,
        payment: { id: payment.id, amount: result.amount!, verifiedAmount: result.amount! },
        reason: 'Payment received after cancellation',
        actor,
        from: 'CANCELLED',
        transitionReason: 'Paid after cancellation',
      });
    }
    return 'recorded' as const;
  });
  // Ledger: payment captured (and any refund just queued). Never blocks the booking.
  await syncBookingLedgerSafe(payment.bookingId);
  if (outcome === 'paid') {
    // Fire-and-forget; reconciliation worker retries if this process dies.
    void issueTickets(ctx, payment.bookingId, { type: 'system' }).catch((e) => logger.error({ err: e, bookingId: payment.bookingId }, 'Issuance after payment failed'));
  }
  return (await db().select().from(schema.payments).where(eq(schema.payments.id, payment.id)))[0];
}

async function markPaymentFailed(payment: PaymentRow, reason: string, actor: Actor): Promise<PaymentRow> {
  await db().transaction(async (tx) => {
    await tx
      .update(schema.payments)
      .set({ status: 'FAILED', failureReason: reason, updatedAt: new Date() })
      .where(eq(schema.payments.id, payment.id));
    const [b] = await tx.select({ status: schema.bookings.status }).from(schema.bookings).where(eq(schema.bookings.id, payment.bookingId));
    const [otherPending] = await tx
      .select({ id: schema.payments.id })
      .from(schema.payments)
      .where(and(eq(schema.payments.bookingId, payment.bookingId), eq(schema.payments.status, 'PENDING')));
    if (b.status === 'PAYMENT_PENDING' && !otherPending) {
      await transition(tx, payment.bookingId, 'PAYMENT_PENDING', 'PAYMENT_FAILED', actor, reason);
    }
  });
  return (await db().select().from(schema.payments).where(eq(schema.payments.id, payment.id)))[0];
}

/** Re-verify the latest pending payment for a booking (customer "I've paid" / page poll). */
export async function verifyLatestForBooking(ctx: AppContext, reference: string) {
  const b = await getBookingByRef(reference);
  const pendings = await db()
    .select()
    .from(schema.payments)
    .where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'PENDING')));
  for (const p of pendings) await verifyPayment(ctx, p.id, { type: 'system' });
}

/** Reconciliation: verify pending payments older than `olderThanMs`; also re-check superseded ones. */
export async function reconcilePayments(ctx: AppContext, olderThanMs = 2 * 60_000): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanMs);
  const rows = await db()
    .select({ id: schema.payments.id, status: schema.payments.status })
    .from(schema.payments)
    .where(and(eq(schema.payments.status, 'PENDING'), lt(schema.payments.createdAt, cutoff)));
  for (const r of rows) {
    try {
      await verifyPayment(ctx, r.id, { type: 'system' });
    } catch (e) {
      logger.warn({ err: e, paymentId: r.id }, 'Payment reconciliation failed');
    }
  }
  // Superseded (CANCELLED) attempts from the last 2h: did the customer pay anyway?
  const superseded = await db()
    .select()
    .from(schema.payments)
    .where(and(eq(schema.payments.status, 'CANCELLED'), lt(schema.payments.createdAt, cutoff)));
  for (const p of superseded) {
    if (Date.now() - p.createdAt.getTime() > 2 * 3600_000) continue;
    try {
      const r = await ctx.payments.getAny(p.gateway).verify({ merchantReference: p.merchantReference, gatewayReference: p.gatewayReference, amount: p.amount, bookingId: p.bookingId });
      if (r.status === 'SUCCESS') {
        await db().update(schema.payments).set({ status: 'PENDING' }).where(and(eq(schema.payments.id, p.id), eq(schema.payments.status, 'CANCELLED'))).catch(async () => {
          // A pending payment already exists — treat as duplicate requiring refund.
          await db().update(schema.payments).set({ status: 'REFUNDED', failureReason: 'Paid superseded attempt — refund required', verifiedAmount: r.amount }).where(eq(schema.payments.id, p.id));
          await db().transaction(async (tx) => {
            const [rf] = await tx.insert(schema.refunds).values({ bookingId: p.bookingId, paymentId: p.id, status: 'PENDING', amount: r.amount ?? p.amount, reason: 'Paid superseded payment attempt' }).returning();
            await notifyRefund(tx, rf.id, 'approved');
          });
        });
        await verifyPayment(ctx, p.id, { type: 'system' });
        await syncBookingLedgerSafe(p.bookingId);
      }
    } catch (e) {
      logger.warn({ err: e, paymentId: p.id }, 'Superseded payment check failed');
    }
  }
  return rows.length;
}

// ---------------------------------------------------------------- bank transfer (1.7)

/** The payer says they've transferred the money. Finance matches it against the bank statement. */
export async function reportBankDeposit(reference: string, paymentId: string, input: { bankReference: string; depositDate: string | null; note: string | null }) {
  const b = await getBookingByRef(reference);
  const [p] = await db().select().from(schema.payments).where(and(eq(schema.payments.id, paymentId), eq(schema.payments.bookingId, b.id)));
  if (!p || p.gateway !== 'bank_transfer') throw new AppError('NOT_FOUND', 'Bank transfer not found');
  if (p.status !== 'PENDING') throw new AppError('CONFLICT', p.status === 'SUCCESS' ? 'This transfer is already confirmed.' : 'This transfer is no longer open. Please choose a payment method again.');
  try {
    await db().transaction(async (tx) => {
      await tx
        .update(schema.payments)
        .set({ gatewayReference: input.bankReference, depositDate: input.depositDate, depositNote: input.note, depositReportedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(schema.payments.id, p.id), eq(schema.payments.status, 'PENDING')));
      await tx.insert(schema.paymentEvents).values({ paymentId: p.id, type: 'DEPOSIT_REPORTED', payload: { bankReference: input.bankReference, depositDate: input.depositDate, note: input.note } });
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new AppError('CONFLICT', 'That bank reference has already been reported for another payment. Check the reference on your receipt.');
    throw e;
  }
}

async function loadBankTransfer(paymentId: string) {
  const [p] = await db().select().from(schema.payments).where(eq(schema.payments.id, paymentId));
  if (!p || p.gateway !== 'bank_transfer') throw new AppError('NOT_FOUND', 'Bank transfer not found');
  return p;
}

/**
 * Finance saw the money on the bank statement. The booking is paid and ticketing starts; if the booking has
 * already expired or been cancelled, the money is recorded and a refund queued instead.
 */
export async function confirmBankTransfer(ctx: AppContext, paymentId: string, input: { amountReceived: number; bankReference: string }, staffId: string) {
  const p = await loadBankTransfer(paymentId);
  // A transfer cancelled because the hold ran out can still be confirmed when the money turns up later.
  if (!(p.status === 'PENDING' || p.status === 'CANCELLED')) throw new AppError('CONFLICT', `This transfer is already ${p.status.toLowerCase()}`);
  if (Math.round(input.amountReceived * 100) < Math.round(p.amount * 100)) {
    throw new AppError('VALIDATION_ERROR', `Received NPR ${input.amountReceived.toLocaleString('en-IN')} but NPR ${p.amount.toLocaleString('en-IN')} is due. Reject it and enter the amount received so it is refunded, or ask the customer to transfer the rest first.`);
  }
  const [clash] = await db()
    .select({ id: schema.payments.id })
    .from(schema.payments)
    .where(and(eq(schema.payments.gateway, 'bank_transfer'), eq(schema.payments.gatewayReference, input.bankReference)));
  if (clash && clash.id !== p.id) throw new AppError('CONFLICT', 'That bank reference is already matched to another payment');
  await db().insert(schema.paymentEvents).values({ paymentId: p.id, type: 'BANK_CONFIRMED', payload: { amountReceived: input.amountReceived, bankReference: input.bankReference, staffId } });
  return settleSuccess(ctx, p, { amount: input.amountReceived, gatewayReference: input.bankReference }, { type: 'admin', id: staffId }, { decidedBy: staffId, refundIfEnded: true });
}

/**
 * Finance can't match the transfer (or it was short). The payer can choose another method. If some money did
 * arrive, enter it: the payment is recorded and refunded.
 */
export async function rejectBankTransfer(paymentId: string, input: { reason: string; receivedAmount: number | null; bankReference: string | null }, staffId: string) {
  const p = await loadBankTransfer(paymentId);
  if (!(p.status === 'PENDING' || p.status === 'CANCELLED')) throw new AppError('CONFLICT', `This transfer is already ${p.status.toLowerCase()}`);
  const actor: Actor = { type: 'admin', id: staffId };
  await db().insert(schema.paymentEvents).values({ paymentId: p.id, type: 'BANK_REJECTED', payload: { reason: input.reason, receivedAmount: input.receivedAmount, staffId } });
  if (input.receivedAmount && input.receivedAmount > 0) {
    await db().transaction(async (tx) => {
      await tx
        .update(schema.payments)
        .set({ status: 'REFUNDED', verifiedAmount: input.receivedAmount, verifiedAt: new Date(), gatewayReference: input.bankReference ?? p.gatewayReference, failureReason: input.reason, decidedBy: staffId, updatedAt: new Date() })
        .where(eq(schema.payments.id, p.id));
      await queueRefund(tx, { bookingId: p.bookingId, payment: { id: p.id, amount: input.receivedAmount!, verifiedAmount: input.receivedAmount! }, reason: `Bank transfer not accepted: ${input.reason}`, actor });
      const [b] = await tx.select({ status: schema.bookings.status }).from(schema.bookings).where(eq(schema.bookings.id, p.bookingId));
      if (b.status === 'PAYMENT_PENDING') await transition(tx, p.bookingId, 'PAYMENT_PENDING', 'PAYMENT_FAILED', actor, `Bank transfer not accepted: ${input.reason}`);
    });
    await syncBookingLedgerSafe(p.bookingId);
  } else {
    await db().update(schema.payments).set({ decidedBy: staffId }).where(eq(schema.payments.id, p.id));
    await markPaymentFailed(p, `Bank transfer not accepted: ${input.reason}`, actor);
  }
  return (await db().select().from(schema.payments).where(eq(schema.payments.id, p.id)))[0];
}

// ---------------------------------------------------------------- agency wallet (1.7)

/**
 * Pay an agency booking from the agency's wallet (balance + credit limit). Settles at once: the wallet debit,
 * the payment and the booking's move to PAYMENT_SUCCESS commit together, then ticketing starts.
 */
export async function payFromWallet(ctx: AppContext, reference: string, by: { agencyId: string; agencyUserId: string }) {
  const booking = await getBookingByRef(reference);
  if (booking.agencyId !== by.agencyId) throw new AppError('NOT_FOUND', 'Booking not found');
  const status = booking.status as BookingStatus;
  if (!payable(booking)) throw new AppError('INVALID_STATE_TRANSITION', `This booking cannot be paid now (${status}).`);
  if (booking.holdExpiresAt && booking.holdExpiresAt.getTime() < Date.now() + 60_000) throw new AppError('HOLD_EXPIRED', windowEnded(booking));
  const actor: Actor = { type: 'agency', id: by.agencyUserId };
  const payment = await db().transaction(async (tx) => {
    await assertMethodAllowed(ctx, booking, 'wallet', tx);
    const [paid] = await tx
      .select({ id: schema.payments.id })
      .from(schema.payments)
      .where(and(eq(schema.payments.bookingId, booking.id), eq(schema.payments.status, 'SUCCESS')));
    if (paid) throw new AppError('CONFLICT', 'This booking has already been paid.');
    const [pending] = await tx
      .select({ id: schema.payments.id })
      .from(schema.payments)
      .where(and(eq(schema.payments.bookingId, booking.id), eq(schema.payments.status, 'PENDING')));
    if (pending) throw new AppError('CONFLICT', 'Another payment for this booking is still in progress.');
    const { journal } = await debitWalletForBooking(tx, { agencyId: by.agencyId, bookingId: booking.id, amount: booking.totalAmount, description: `Booking ${booking.reference} paid from wallet`, actor: { type: 'agency', id: by.agencyUserId } });
    const now = new Date();
    const [p] = await tx
      .insert(schema.payments)
      .values({
        bookingId: booking.id,
        gateway: 'wallet',
        merchantReference: `${booking.reference}-W${randomBytes(2).toString('hex').toUpperCase()}`,
        gatewayReference: journal.reference,
        status: 'SUCCESS',
        amount: booking.totalAmount,
        verifiedAmount: booking.totalAmount,
        currency: booking.currency,
        verifiedAt: now,
      })
      .returning();
    await tx.insert(schema.paymentEvents).values({ paymentId: p.id, type: 'WALLET_DEBITED', payload: { journal: journal.reference } });
    const viaPending = status === 'RESERVED' || status === 'PASSENGER_DETAILS_SUBMITTED';
    if (viaPending) await transition(tx, booking.id, status, 'PAYMENT_PENDING', actor, 'Paying from agency wallet');
    await transition(tx, booking.id, viaPending ? 'PAYMENT_PENDING' : status, 'PAYMENT_SUCCESS', actor, `Paid from wallet (${journal.reference})`);
    await notifyWallet(tx, by.agencyId, { what: `Booking ${booking.reference} paid`, amount: booking.totalAmount, reference: journal.reference, dedupeKey: `wallet:${journal.id}` });
    return p;
  });
  await syncBookingLedgerSafe(booking.id);
  void issueTickets(ctx, booking.id, { type: 'system' }).catch((e) => logger.error({ err: e, bookingId: booking.id }, 'Issuance after wallet payment failed'));
  return payment;
}
