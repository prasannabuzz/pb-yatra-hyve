import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { transition, type Actor } from '../../core/state-machine';
import type { BookingRow } from '../bookings/booking-view';

/**
 * Claim the right to fulfil a paid booking (any product): checks a verified payment covers the total and
 * moves PAYMENT_SUCCESS / TICKETING_FAILED → TICKET_ISSUANCE_PENDING. Only one concurrent caller wins,
 * so the supplier is asked to issue at most once per attempt.
 */
export async function claimIssuance(booking: BookingRow, actor: Actor): Promise<void> {
  await db().transaction(async (tx) => {
    const [paid] = await tx
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.bookingId, booking.id), eq(schema.payments.status, 'SUCCESS')));
    if (!paid || paid.verifiedAmount === null || Math.round(paid.verifiedAmount * 100) < Math.round(booking.totalAmount * 100)) {
      throw new AppError('PAYMENT_VERIFICATION_FAILED', 'Ticket cannot be issued without a verified payment.');
    }
    await transition(tx, booking.id, ['PAYMENT_SUCCESS', 'TICKETING_FAILED'], 'TICKET_ISSUANCE_PENDING', actor, 'Issuing ticket', {
      ticketingAttempts: sql`${schema.bookings.ticketingAttempts} + 1` as unknown as number,
      reconcileAttempts: 0,
    });
  });
}
