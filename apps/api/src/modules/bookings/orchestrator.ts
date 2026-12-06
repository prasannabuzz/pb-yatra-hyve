import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { PRODUCT_LIFECYCLES, PRODUCT_TYPES, type BookingStatus, type ProductType } from '@yatrahyve/shared';
import { db, schema, type Tx } from '../../db/client';
import { AppError, isAppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { recordCreated, transition, type Actor } from '../../core/state-machine';

import { currentLocale, currentStorefront, requestApiClient } from '../../core/locale';
import { supplierMode } from '../suppliers/supplier-manager';
import { bookingMarket, marketOrDefault } from '../markets/markets.service';

const bookingMarketDefault = async (tx: Tx) => (await marketOrDefault(null, tx)).code;
/**
 * Product-agnostic booking orchestration: who a booking is for, creating the header idempotently,
 * expiring holds, and compensating refunds. Product modules (flights, buses; eSIM later) own their
 * detail rows and supplier calls and use these helpers for everything shared.
 * Status changes always go through `transition` (compare-and-set + timeline).
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Customer-facing booking reference: YH + 6 unambiguous characters (legacy EY… refs stay valid). */
export function newReference(): string {
  const bytes = randomBytes(6);
  return 'YH' + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export type BookingHeader = typeof schema.bookings.$inferInsert;

/** Who is booking. B2C bookings may carry a customer account; B2B bookings belong to an agency. */
export type BookingOwner =
  | { channel: 'B2C'; userId?: string | null }
  /** `agencyCustomerId`: the agency's saved customer the booking is for (5.3), already checked to be the agency's. */
  | { channel: 'B2B'; agencyId: string; agencyUserId: string; agencyCustomerId?: string | null };

/** Who prices a sale. */
export type Sale = { channel: 'B2C'; agencyId: string | null } | { channel: 'B2B'; agencyId: string };

/**
 * The sale an owner makes. 7.6: a consumer on an agency's storefront (the request's storefront) buys at that agency's
 * prices: a consumer sale (B2C) with the agency set.
 */
export function saleOf(o: BookingOwner): Sale {
  return o.channel === 'B2B' ? { channel: 'B2B', agencyId: o.agencyId } : consumerSale();
}
/** The sale a booking was made as (for pricing it again): a storefront booking is its storefront agency's consumer sale. */
export async function saleOfBooking(b: { channel: string; agencyId: string | null; storefrontId: string | null }, d: Tx | ReturnType<typeof db> = db()): Promise<Sale> {
  if (b.channel === 'B2B' && b.agencyId) return { channel: 'B2B', agencyId: b.agencyId };
  if (b.channel === 'B2B2C' && b.storefrontId) {
    const [sf] = await d.select({ agencyId: schema.agencyStorefronts.agencyId }).from(schema.agencyStorefronts).where(eq(schema.agencyStorefronts.id, b.storefrontId));
    return { channel: 'B2C', agencyId: sf?.agencyId ?? null };
  }
  return { channel: 'B2C', agencyId: null };
}

/** The agency whose distribution allotments (7.4) a sale may use: only an agency selling itself, never a storefront. */
export const allotmentHolder = (s: Sale): string | null => (s.channel === 'B2B' ? s.agencyId : null);

/** A consumer-site sale: YatraHyve's own (no agency), or the storefront's agency on a storefront. */
export const consumerSale = (): Sale => ({ channel: 'B2C', agencyId: currentStorefront()?.agencyId ?? null });

export function ownerColumns(owner: BookingOwner): Pick<BookingHeader, 'channel' | 'userId' | 'agencyId' | 'agencyUserId' | 'agencyCustomerId' | 'storefrontId'> {
  if (owner.channel === 'B2B') return { channel: 'B2B', userId: null, agencyId: owner.agencyId, agencyUserId: owner.agencyUserId, agencyCustomerId: owner.agencyCustomerId ?? null, storefrontId: null };
  // 7.6: booked on an agency's storefront: the B2B2C channel, the agency's through its storefront.
  const sf = currentStorefront();
  return { channel: sf ? 'B2B2C' : 'B2C', userId: owner.userId ?? null, agencyId: null, agencyUserId: null, agencyCustomerId: null, storefrontId: sf?.id ?? null };
}

/** An agency can book only while APPROVED, through one of its own active users. */
export async function assertAgencyCanBook(agencyId: string, agencyUserId: string, d: Tx | ReturnType<typeof db> = db()) {
  const [row] = await d
    .select({ status: schema.agencies.status, deletedAt: schema.agencies.deletedAt, userAgency: schema.agencyUsers.agencyId, active: schema.agencyUsers.isActive })
    .from(schema.agencyUsers)
    .innerJoin(schema.agencies, eq(schema.agencies.id, schema.agencyUsers.agencyId))
    .where(eq(schema.agencyUsers.id, agencyUserId));
  if (!row || row.userAgency !== agencyId) throw new AppError('FORBIDDEN', 'This user does not belong to the agency');
  if (!row.active) throw new AppError('FORBIDDEN', 'This agency user is disabled');
  if (row.deletedAt || row.status !== 'APPROVED') throw new AppError('FORBIDDEN', 'The agency is not approved to make bookings');
}

export async function findByIdempotencyKey(key: string) {
  const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.idempotencyKey, key));
  return b ?? null;
}

/**
 * Insert a booking header in its product's initial status and write the first timeline entry.
 * Call inside the product's transaction so the detail rows land atomically with the header.
 */
export async function insertBookingHeader(
  tx: Tx,
  input: Omit<BookingHeader, 'status' | 'reference' | 'providerTransactionId' | 'channel' | 'userId' | 'agencyId' | 'agencyUserId'> & {
    productType: ProductType;
    owner: BookingOwner;
  },
  actor: Actor,
) {
  const { owner, ...rest } = input;
  if (!PRODUCT_TYPES.includes(rest.productType)) throw new AppError('VALIDATION_ERROR', `Unknown product ${rest.productType}`);
  if (owner.channel === 'B2B') await assertAgencyCanBook(owner.agencyId, owner.agencyUserId, tx);
  // 7.3: a booking made through the public API records its client; a sandbox key books with test suppliers only.
  const api = requestApiClient();
  const apiClientId = api && owner.channel === 'B2B' && api.agencyId === owner.agencyId ? api.id : null;
  if (api?.sandbox && (!rest.provider || (supplierMode(rest.provider) ?? 'production') === 'production')) {
    throw new AppError('SANDBOX_LIVE_SUPPLIER', 'A sandbox key can only use test suppliers');
  }
  const life = PRODUCT_LIFECYCLES[rest.productType];
  const [b] = await tx
    .insert(schema.bookings)
    .values({
      ...rest,
      ...ownerColumns(owner),
      apiClientId,
      // 7.1: the language it was booked in; its emails and texts are written in it.
      locale: currentLocale(),
      // 7.2: the customer's market (its payment methods apply); agency bookings get the default market.
      market: owner.channel === 'B2C' ? await bookingMarket(tx) : await bookingMarketDefault(tx),
      status: life.initial,
      reference: newReference(),
      providerTransactionId: randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase(),
    })
    .returning();
  await recordCreated(tx, b.id, life.initial, actor, rest.productType);
  return b;
}

/** Statuses (across all products) in which a hold or payment window can expire. */
const HOLD_STATUSES = [...new Set(Object.values(PRODUCT_LIFECYCLES).flatMap((l) => l.holdStatuses))];

/** Expire bookings whose supplier hold / payment window has passed. Safe to run on several instances. */
export async function expireHolds(now = new Date()): Promise<number> {
  const candidates = await db()
    .select({ id: schema.bookings.id, status: schema.bookings.status, productType: schema.bookings.productType, holdExpiresAt: schema.bookings.holdExpiresAt })
    .from(schema.bookings)
    .where(inArray(schema.bookings.status, HOLD_STATUSES));
  let n = 0;
  for (const c of candidates) {
    const life = PRODUCT_LIFECYCLES[c.productType as ProductType];
    const status = c.status as BookingStatus;
    if (!life?.holdStatuses.includes(status)) continue;
    if (!c.holdExpiresAt || c.holdExpiresAt > now) continue;
    // A PAYMENT_PENDING booking with a pending payment is re-verified first by the payment job.
    if (status === 'PAYMENT_PENDING') {
      const pending = await db()
        .select({ id: schema.payments.id })
        .from(schema.payments)
        .where(and(eq(schema.payments.bookingId, c.id), eq(schema.payments.status, 'PENDING')));
      // Give gateways a grace period of 15 min after hold expiry to report.
      if (pending.length && now.getTime() - c.holdExpiresAt.getTime() < 15 * 60_000) continue;
    }
    try {
      await db().transaction(async (tx) => {
        await transition(tx, c.id, status, 'EXPIRED', { type: 'system' }, life.product === 'ESIM' || status === 'PASSENGER_DETAILS_SUBMITTED' ? 'Payment window expired' : 'Hold expired');
        await tx.update(schema.reservations).set({ status: 'EXPIRED' }).where(and(eq(schema.reservations.bookingId, c.id), eq(schema.reservations.status, 'HELD')));
        // Bus seats on hold go back on sale on our side too.
        await tx
          .update(schema.bookingBusSeats)
          .set({ status: 'RELEASED' })
          .where(and(eq(schema.bookingBusSeats.bookingId, c.id), inArray(schema.bookingBusSeats.status, ['PENDING', 'HELD'])));
        // Tour places on hold (6.5) go back on sale.
        if (life.product === 'TOUR') {
          await tx
            .update(schema.tourAllocations)
            .set({ status: 'RELEASED', releasedAt: new Date(), updatedAt: new Date() })
            .where(and(eq(schema.tourAllocations.status, 'HELD'), sql`${schema.tourAllocations.reference} = (select provider_transaction_id from bookings where id = ${c.id})`));
        }
        // An unconfirmed bank transfer can't be used any more. Finance can still confirm it if the money
        // arrives (it is then refunded).
        await tx
          .update(schema.payments)
          .set({ status: 'CANCELLED', failureReason: 'The seat hold ended before the transfer was confirmed', updatedAt: new Date() })
          .where(and(eq(schema.payments.bookingId, c.id), eq(schema.payments.gateway, 'bank_transfer'), eq(schema.payments.status, 'PENDING')));
      });
      n++;
    } catch (e) {
      if (!isAppError(e)) throw e;
      logger.debug({ bookingId: c.id, err: e }, 'Hold expiry skipped (status changed meanwhile)');
    }
  }
  return n;
}

/**
 * Compensation: money was taken but the booking can't be (or no longer is) fulfilled.
 * Moves the booking to REFUND_PENDING (when `from` is given) and queues a refund for Finance,
 * capped at what the payment actually captured.
 */
export async function queueRefund(
  tx: Tx,
  input: {
    bookingId: string;
    payment: { id: string; amount: number; verifiedAmount: number | null };
    amount?: number;
    reason: string;
    actor: Actor;
    /** Current status(es) to move from; omit to queue a refund without a status change (e.g. duplicate payment). */
    from?: BookingStatus | BookingStatus[];
    transitionReason?: string;
  },
) {
  const captured = input.payment.verifiedAmount ?? input.payment.amount;
  const amount = input.amount ?? captured;
  if (amount <= 0) throw new AppError('VALIDATION_ERROR', 'Refund amount must be positive');
  if (amount > captured) throw new AppError('VALIDATION_ERROR', 'Refund cannot exceed amount paid');
  if (input.from) await transition(tx, input.bookingId, input.from, 'REFUND_PENDING', input.actor, input.transitionReason ?? input.reason);
  // 3.5: every refund, for every product, starts as REQUESTED. Finance approves it (someone other than the
  // person who started it), then pays it out. The ledger and the customer hear about it at approval.
  const by = refundActor(input.actor);
  const [refund] = await tx
    .insert(schema.refunds)
    .values({ bookingId: input.bookingId, paymentId: input.payment.id, status: 'REQUESTED', amount, reason: input.reason, requestedByType: by.type, requestedBy: by.type === 'staff' ? by.id : null })
    .returning();
  await tx.insert(schema.refundEvents).values({ refundId: refund.id, action: 'REQUESTED', amount, note: input.reason, actorType: by.type, actorId: by.id });
  return refund;
}

/** Booking actors as refund actors: staff, customer or system. Agency users count as customers. */
export function refundActor(a: Actor): { type: 'staff' | 'system' | 'customer'; id: string | null } {
  if (a.type === 'admin') return { type: 'staff', id: a.id ?? null };
  if (a.type === 'customer' || a.type === 'agency') return { type: 'customer', id: isUuid(a.id) ? a.id! : null };
  return { type: 'system', id: null };
}
const isUuid = (v: string | null | undefined) => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

