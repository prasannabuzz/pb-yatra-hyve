import { and, eq, inArray } from 'drizzle-orm';
import { PRODUCT_LIFECYCLES, type BookingStatus } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError, isAppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { transition, type Actor } from '../../core/state-machine';
import { findByIdempotencyKey, insertBookingHeader, saleOf, saleOfBooking, type BookingOwner } from './orchestrator';
import type { FlightOffer, SearchQuery } from '../../integrations/airlines/types';
import { getStoredOffer, priceWith, type StoredOffer } from '../search/search.service';
import { combinePriced, type PricedResult } from '../pricing/engine';
import { currentQuoteBasis, loadRulesFor, recordQuote, type PricingBasis } from '../pricing/pricing.service';
import { markupSetFor } from '../b2b/agency-markup.service';
import { couponColumns, holdCoupon, recordRedemption, repriceCoupon, type CouponTarget, type HeldCoupon } from '../pricing/coupons.service';
import { getBookingById, getBookingByRef, type BookingRow } from './booking-view';
import { validatePassengers, type PassengerIn } from './passenger-validation';
import { cancelIntlBooking, isIntlBooking, reserveIntlBooking } from '../intl-flights/intl-flights.service';

export { newReference, expireHolds } from './orchestrator';

export interface CreateBookingInput {
  outboundOfferId: string;
  inboundOfferId?: string | null;
  passengers: PassengerIn[];
  contact: { name: string; email: string; phone: string };
  idempotencyKey: string;
  userId?: string | null;
  /** Defaults to a B2C booking for `userId`. */
  owner?: BookingOwner;
  /** A coupon code (4.1); refused with COUPON_NOT_VALID when it can't be used. */
  couponCode?: string | null;
}

function combinePricing(offers: FlightOffer[], q: SearchQuery, ctx: AppContext, basis: PricingBasis): PricedResult {
  return combinePriced(offers.map((o) => priceWith(ctx, o, q, basis)));
}

/** Booking-header money columns for a price. */
const moneyColumns = (p: PricedResult) => ({
  netFareTotal: p.totals.supplierCost,
  markupTotal: p.totals.markup,
  serviceFeeTotal: p.totals.serviceFee,
  discountTotal: p.totals.discount,
  agencyCommissionTotal: p.totals.agencyCommission,
  agencyMarkupTotal: p.agencyMarkup ?? 0,
  totalAmount: p.totals.sellingPrice,
  fareBreakdown: p.breakdown,
});

/**
 * The rules a new booking is priced with. A consumer booking keeps the rules its search was priced
 * with, so the customer pays what they were shown; anything else uses the rules live right now.
 */
async function basisForBooking(stored: StoredOffer, owner: BookingOwner, supplierCode: string): Promise<PricingBasis> {
  const sale = saleOf(owner);
  if (stored.pricing && stored.pricing.channel === sale.channel && stored.pricing.agencyId === sale.agencyId) return stored.pricing;
  return {
    ...sale,
    pricedAt: new Date().toISOString(),
    rules: await loadRulesFor({ productType: 'FLIGHT', ...sale, supplierCode }),
    agencyMarkup: await markupSetFor(sale, 'FLIGHT'),
  };
}

const flightTarget = (owner: BookingOwner, supplierCode: string, q: SearchQuery): CouponTarget => ({
  productType: 'FLIGHT',
  channel: owner.channel,
  supplierCode,
  origin: q.origin,
  destination: q.destination,
});

/** Payments, coupons and the ledger are in rupees: a foreign-currency fare is shown but cannot be booked yet. */
function assertPayable(currency: string) {
  if (currency !== 'NPR') throw new AppError('VALIDATION_ERROR', `Online payment for ${currency} fares isn’t available yet. Please contact us to book this flight.`);
}

/**
 * The price a flight booking would have, before any coupon: for the checkout's coupon preview. Uses the
 * same offers and rules `createBooking` would.
 */
export async function priceFlightSelection(ctx: AppContext, input: { outboundOfferId: string; inboundOfferId?: string | null }, owner: BookingOwner) {
  const outbound = await getStoredOffer(input.outboundOfferId);
  assertPayable(outbound.offer.currency);
  const q = outbound.query;
  const inbound = q.tripType === 'ROUND_TRIP' && input.inboundOfferId ? await getStoredOffer(input.inboundOfferId) : null;
  if (inbound && (inbound.searchId !== outbound.searchId || inbound.provider !== outbound.provider)) throw new AppError('VALIDATION_ERROR', 'Return flight does not belong to this search.');
  const provider = ctx.airlines.get(outbound.provider);
  const basis = await basisForBooking(outbound, owner, provider.code);
  const priced = combinePricing([outbound.offer, ...(inbound ? [inbound.offer] : [])], q, ctx, basis);
  return { priced, target: flightTarget(owner, provider.code, q), currency: outbound.offer.currency };
}

export async function createBooking(ctx: AppContext, input: CreateBookingInput, actor: Actor): Promise<BookingRow> {
  const existing = await findByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;
  const owner: BookingOwner = input.owner ?? { channel: 'B2C', userId: input.userId ?? null };

  const outbound = await getStoredOffer(input.outboundOfferId);
  assertPayable(outbound.offer.currency);
  const q = outbound.query;
  let inbound: (StoredOffer & { searchId: string; provider: string }) | null = null;
  if (q.tripType === 'ROUND_TRIP') {
    if (!input.inboundOfferId) throw new AppError('VALIDATION_ERROR', 'Please choose a return flight.');
    inbound = await getStoredOffer(input.inboundOfferId);
    if (inbound.searchId !== outbound.searchId || inbound.offer.direction !== 'INBOUND') {
      throw new AppError('VALIDATION_ERROR', 'Return flight does not belong to this search.');
    }
  } else if (input.inboundOfferId) {
    throw new AppError('VALIDATION_ERROR', 'A one-way search cannot include a return flight.');
  }
  if (outbound.offer.direction !== 'OUTBOUND') throw new AppError('VALIDATION_ERROR', 'Invalid outbound flight.');
  if (inbound && inbound.provider !== outbound.provider) {
    throw new AppError('VALIDATION_ERROR', 'Outbound and return flights must be with the same airline.');
  }
  const provider = ctx.airlines.get(outbound.provider);
  if (!ctx.airlines.isEnabled(provider.code)) throw new AppError('PROVIDER_NOT_CONFIGURED', `${provider.airlineName} is not taking new bookings right now. Please search again.`);
  if (ctx.airlines.routePaused(provider.code, q.origin, q.destination) || (inbound && ctx.airlines.routePaused(provider.code, q.destination, q.origin))) {
    throw new AppError('PROVIDER_NOT_CONFIGURED', `${provider.airlineName} is not selling this route right now. Please search again.`);
  }

  const errors = validatePassengers(input.passengers, {
    adults: q.adults,
    children: q.children,
    nationality: q.nationality,
    travelDate: outbound.offer.departureDate,
    lastTravelDate: inbound?.offer.departureDate ?? outbound.offer.departureDate,
  });
  if (errors.length) throw new AppError('VALIDATION_ERROR', errors[0], { errors });

  const offers = [outbound.offer, ...(inbound ? [inbound.offer] : [])];
  // Same flight already booked by this contact and still active → prevent duplicates.
  const activeDup = await db()
    .select({ ref: schema.bookings.reference })
    .from(schema.bookings)
    .innerJoin(schema.bookingSegments, eq(schema.bookingSegments.bookingId, schema.bookings.id))
    .where(
      and(
        eq(schema.bookings.contactEmail, input.contact.email),
        eq(schema.bookingSegments.flightNumber, outbound.offer.flightNumber),
        eq(schema.bookingSegments.departureDate, outbound.offer.departureDate),
        inArray(schema.bookings.status, [...PRODUCT_LIFECYCLES.FLIGHT.activeStatuses]),
      ),
    )
    .limit(1);
  if (activeDup[0]) {
    throw new AppError('CONFLICT', `You already have an active booking ${activeDup[0].ref} on this flight.`, { reference: activeDup[0].ref });
  }

  const basis = await basisForBooking(outbound, owner, provider.code);
  const pricing = combinePricing(offers, q, ctx, basis);
  await ensureAirline(provider.airlineCode, provider.airlineName, provider.code);

  const userId = owner.channel === 'B2C' ? (owner.userId ?? null) : null;
  return db().transaction(async (tx) => {
    let held: HeldCoupon | null = null;
    let priced = pricing;
    if (input.couponCode) {
      held = await holdCoupon(tx, input.couponCode, flightTarget(owner, provider.code, q), pricing, { userId, email: input.contact.email });
      priced = held.priced;
    }
    const b = await insertBookingHeader(
      tx,
      {
        productType: 'FLIGHT',
        owner,
        idempotencyKey: input.idempotencyKey,
        provider: provider.code,
        airlineCode: provider.airlineCode,
        tripType: q.tripType,
        nationality: q.nationality,
        adults: q.adults,
        children: q.children,
        contactName: input.contact.name,
        contactEmail: input.contact.email,
        contactPhone: input.contact.phone,
        currency: outbound.offer.currency,
        ...moneyColumns(priced),
        ...couponColumns(held),
      },
      actor,
    );
    if (held) await recordRedemption(tx, held, b.id);
    await recordQuote(tx, { bookingId: b.id, reason: 'BOOKING', currency: outbound.offer.currency, priced, basis, coupon: held });
    for (const o of offers) {
      await tx.insert(schema.bookingSegments).values({
        bookingId: b.id,
        direction: o.direction,
        providerOfferId: o.providerOfferId,
        airlineCode: o.airlineCode,
        airlineName: o.airlineName,
        flightNumber: o.flightNumber,
        origin: o.origin,
        destination: o.destination,
        departureDate: o.departureDate,
        departureTime: o.departureTime,
        arrivalTime: o.arrivalTime,
        fareClass: o.fareClass,
        offerSnapshot: { offer: o, query: q },
      });
    }
    let pos = 0;
    for (const p of input.passengers) {
      await tx.insert(schema.bookingPassengers).values({
        bookingId: b.id,
        position: pos++,
        paxType: p.paxType,
        title: p.title,
        firstName: p.firstName.toUpperCase(),
        lastName: p.lastName.toUpperCase(),
        gender: p.gender,
        nationality: p.nationality,
        dateOfBirth: p.dateOfBirth ?? null,
        royalClubCardNumber: p.royalClubCardNumber || null,
      });
    }
    return b;
  });
}

async function ensureAirline(code: string, name: string, providerCode: string) {
  await db().insert(schema.airlines).values({ code, name, providerCode }).onConflictDoNothing();
}

const sameFlight = (a: FlightOffer, b: FlightOffer) =>
  a.flightNumber === b.flightNumber &&
  a.departureDate === b.departureDate &&
  a.direction === b.direction &&
  (a.departureTime ?? '') === (b.departureTime ?? '') &&
  (a.fareClass ?? '') === (b.fareClass ?? '');

/**
 * Revalidate (fresh search — Buddha Air has no fare-quote endpoint) and hold the seat(s).
 * On a fare change the booking returns to PASSENGER_DETAILS_SUBMITTED with the new price and
 * FARE_CHANGED is thrown; calling again after the customer accepts proceeds.
 */
export async function reserveBooking(ctx: AppContext, bookingId: string, actor: Actor): Promise<BookingRow> {
  // International bookings (6.3): price check and an order with the supplier instead.
  if (isIntlBooking(ctx, await getBookingById(bookingId))) return reserveIntlBooking(ctx, bookingId, actor);
  await transition(db(), bookingId, 'PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', actor, 'Revalidating fare');
  const booking = await getBookingById(bookingId);
  const provider = ctx.airlines.get(booking.provider);
  const segments = await db().select().from(schema.bookingSegments).where(eq(schema.bookingSegments.bookingId, bookingId));
  const snap = segments[0].offerSnapshot as { query: SearchQuery };
  const q = snap.query;

  // 1. Revalidate
  let fresh: FlightOffer[];
  try {
    const res = await provider.search(q);
    fresh = res.offers;
  } catch (e) {
    await transition(db(), bookingId, 'RESERVATION_PENDING', 'PASSENGER_DETAILS_SUBMITTED', { type: 'system' }, `Revalidation failed: ${(e as Error).message}`);
    throw e;
  }
  const matched: FlightOffer[] = [];
  for (const s of segments) {
    const old = (s.offerSnapshot as { offer: FlightOffer }).offer;
    const m = fresh.find((f) => sameFlight(f, old));
    if (!m) {
      await transition(db(), bookingId, 'RESERVATION_PENDING', 'FAILED', { type: 'system' }, `Flight ${old.flightNumber} no longer available`, {
        lastError: 'FLIGHT_UNAVAILABLE',
      });
      throw new AppError('FLIGHT_UNAVAILABLE', `Flight ${old.flightNumber} on ${old.departureDate} is no longer available. Please search again.`);
    }
    matched.push(m);
  }
  matched.sort((a, b) => (a.direction === b.direction ? 0 : a.direction === 'OUTBOUND' ? -1 : 1));
  // Re-price the new supplier fares with the rules the booking was quoted with: a pricing-rule change
  // made after the customer booked never shows up as a "fare change".
  const basis =
    (await currentQuoteBasis(bookingId)) ??
    (await (async () => {
      const sale = await saleOfBooking(booking);
      return { ...sale, pricedAt: new Date().toISOString(), rules: await loadRulesFor({ productType: 'FLIGHT', ...sale, supplierCode: provider.code }), agencyMarkup: await markupSetFor(sale, 'FLIGHT') } satisfies PricingBasis;
    })());
  // A coupon stays on the terms it was booked with (4.1).
  const { priced: pricing } = await repriceCoupon(db(), bookingId, combinePricing(matched, q, ctx, basis), { write: false });

  // Refresh offer IDs (and snapshots) — new search returns new flight_search_ids.
  await db().transaction(async (tx) => {
    for (const s of segments) {
      const m = matched.find((x) => x.direction === s.direction)!;
      await tx
        .update(schema.bookingSegments)
        .set({ providerOfferId: m.providerOfferId, offerSnapshot: { offer: m, query: q } })
        .where(eq(schema.bookingSegments.id, s.id));
    }
  });

  const newTotal = pricing.totals.sellingPrice;
  if (newTotal !== booking.totalAmount) {
    await db().transaction(async (tx) => {
      const c = await repriceCoupon(tx, bookingId, combinePricing(matched, q, ctx, basis), { write: true });
      await transition(tx, bookingId, 'RESERVATION_PENDING', 'PASSENGER_DETAILS_SUBMITTED', { type: 'system' }, `Fare changed ${booking.totalAmount} → ${c.priced.totals.sellingPrice}`, {
        ...moneyColumns(c.priced),
        couponCode: c.coupon?.code ?? null,
        couponDiscountTotal: c.coupon?.discount ?? 0,
      });
      await recordQuote(tx, { bookingId, reason: 'REVALIDATION', currency: booking.currency, priced: c.priced, basis, coupon: c.coupon });
    });
    throw new AppError('FARE_CHANGED', 'The airline has changed the fare for this flight.', {
      previousTotal: booking.totalAmount,
      newTotal,
      reference: booking.reference,
    });
  }

  // 2. Hold
  try {
    const held = await provider.reserve({
      bookingId,
      providerOfferIds: matched.map((m) => m.providerOfferId),
      contact: { name: booking.contactName, email: booking.contactEmail, phone: booking.contactPhone },
      remarks: `YatraHyve ${booking.reference}`,
    });
    const expiresAt = held.holdExpiresAt ?? new Date(Date.now() + ctx.env.BUDDHA_AIR_HOLD_MINUTES * 60_000);
    await db().transaction(async (tx) => {
      await tx.insert(schema.reservations).values({
        bookingId,
        provider: provider.code,
        status: 'HELD',
        providerReference: held.providerReference,
        pnr: held.pnr,
        holdExpiresAt: expiresAt,
        expirySource: held.holdExpiresAt ? 'provider' : 'configured',
      });
      await transition(tx, bookingId, 'RESERVATION_PENDING', 'RESERVED', { type: 'system' }, held.pnr ? `Held, PNR ${held.pnr}` : 'Held', {
        pnr: held.pnr,
        holdExpiresAt: expiresAt,
      });
    });
  } catch (e) {
    const msg = isAppError(e) ? e.message : 'Reservation failed';
    if (!isAppError(e)) logger.error({ err: e }, 'Reserve failed');
    await db().insert(schema.reservations).values({ bookingId, provider: provider.code, status: 'FAILED' });
    await transition(db(), bookingId, 'RESERVATION_PENDING', 'FAILED', { type: 'system' }, msg, { lastError: msg });
    throw isAppError(e) ? e : new AppError('FLIGHT_UNAVAILABLE', msg);
  }
  return getBookingById(bookingId);
}

/** Customer cancellation. Unpaid → cancelled at once. Ticketed → request (no airline cancel API). */
export async function cancelBooking(ctx: AppContext, reference: string, reason: string | null, actor: Actor): Promise<BookingRow> {
  const b = await getBookingByRef(reference);
  if (isIntlBooking(ctx, b)) return cancelIntlBooking(ctx, reference, reason, actor);
  const status = b.status as BookingStatus;
  if (['PASSENGER_DETAILS_SUBMITTED', 'RESERVED', 'PAYMENT_FAILED'].includes(status)) {
    await db().transaction(async (tx) => {
      await transition(tx, b.id, status, 'CANCELLED', actor, reason ?? 'Cancelled by customer before payment');
      await tx.update(schema.reservations).set({ status: 'RELEASED' }).where(and(eq(schema.reservations.bookingId, b.id), eq(schema.reservations.status, 'HELD')));
    });
    return getBookingById(b.id);
  }
  if (status === 'TICKETED') {
    await db().transaction(async (tx) => {
      await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'REQUESTED', reason, requestedBy: actor.type });
      await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? 'Cancellation requested');
    });
    return getBookingById(b.id);
  }
  throw new AppError('INVALID_STATE_TRANSITION', `A booking that is "${status}" cannot be cancelled online. Please contact support.`);
}
