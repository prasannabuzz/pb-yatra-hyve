import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  cancellationChargePercent,
  hoursUntilDeparture,
  MAX_BUS_SEATS,
  PRODUCT_LIFECYCLES,
  retainedServiceFee,
  type BookingStatus,
  type BusBookingDetails,
  type BusCancellationRule,
  type BusCity,
  type BusDeck,
  type BusPoint,
  type BusSearchResponse,
  type BusSeatLayout,
  type BusTrip,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError, isAppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { transition, type Actor } from '../../core/state-machine';
import type { BusConfirmResult, BusHoldResult, IBusSupplier, SupplierBusTrip } from '../../integrations/buses/types';
import { findByIdempotencyKey, insertBookingHeader, queueRefund, type BookingOwner } from '../bookings/orchestrator';
import { getBookingById, getBookingByRef, type BookingRow } from '../bookings/booking-view';
import { priceBusSeats, type PricedResult } from '../pricing/engine';
import { loadRulesFor, recordQuote, type PricingBasis } from '../pricing/pricing.service';
import { applyAgencyMarkup, markupPerUnit, markupSetFor, pickMarkupRule } from '../b2b/agency-markup.service';
import { couponColumns, holdCoupon, recordRedemption, type CouponTarget, type HeldCoupon } from '../pricing/coupons.service';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';
import { claimIssuance } from '../tickets/issuance-claim';

/**
 * Bus product (2.2): search, seat layout, booking with a seat hold, confirmation after payment, and
 * cancellation. Talks to suppliers only through `IBusSupplier`; any number of suppliers (each selling one
 * or many operators) are searched together. Status changes go through the shared booking core.
 */

type TripRow = typeof schema.busTrips.$inferSelect;
const LIVE_SEAT = ['PENDING', 'HELD', 'CONFIRMED'] as const;
const NAME_RE = /^[A-Za-z][A-Za-z .'-]{0,59}$/;

const isTest = (s: IBusSupplier | undefined) => s?.mode() === 'mock';

async function rulesBasis(owner: { channel: 'B2C' | 'B2B'; agencyId: string | null }, supplierCode: string): Promise<PricingBasis> {
  return {
    channel: owner.channel,
    agencyId: owner.agencyId,
    pricedAt: new Date().toISOString(),
    rules: await loadRulesFor({ productType: 'BUS', channel: owner.channel, agencyId: owner.agencyId, supplierCode }),
    agencyMarkup: await markupSetFor(owner, 'BUS'),
  };
}

/** Price seats; for an agency, with its own markup on each seat too (5.4). */
function priceSeats(fares: number[], basis: PricingBasis, supplier: string, trip: Pick<SupplierBusTrip, 'origin' | 'destination'>) {
  const priced = priceBusSeats(fares, {
    rules: basis.rules,
    context: { productType: 'BUS', channel: basis.channel, agencyId: basis.agencyId, supplierCode: supplier, origin: trip.origin, destination: trip.destination, at: new Date(basis.pricedAt) },
  });
  const set = basis.agencyMarkup;
  const rule = set ? pickMarkupRule(set, trip.origin, trip.destination) : null;
  return {
    ...applyAgencyMarkup(priced, set, trip.origin, trip.destination),
    markupPerSeat: set ? priced.perSeat.map((p) => markupPerUnit(set, rule, p)) : null,
  };
}

// ---------------------------------------------------------------- search

/** Cities any open bus supplier serves, by name. */
export async function listBusCities(ctx: AppContext): Promise<BusCity[]> {
  const out = new Map<string, BusCity>();
  for (const s of ctx.buses.configured()) {
    try {
      for (const c of await s.listCities()) if (!out.has(c.code)) out.set(c.code, c);
    } catch (e) {
      logger.warn({ err: e, supplier: s.code }, 'Bus city list failed');
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The cheapest seat's price and, for an agency, its commission on it. */
function fromPrice(p: ReturnType<typeof priceSeats>, basis: PricingBasis): Pick<BusTrip, 'fareFrom' | 'agencyCommissionFrom' | 'agencyMarkupFrom'> {
  return {
    fareFrom: p.perSeat[0],
    ...(basis.channel === 'B2B' ? { agencyCommissionFrom: p.totals.agencyCommission, agencyMarkupFrom: p.markupPerSeat?.[0] ?? 0 } : {}),
  };
}

function toBusTrip(row: TripRow, testInventory: boolean, basis: PricingBasis): BusTrip {
  const t = row.trip as SupplierBusTrip;
  return {
    tripId: row.id,
    supplier: row.supplier,
    testInventory,
    operatorName: t.operatorName,
    busType: t.busType,
    ac: t.ac,
    sleeper: t.sleeper,
    origin: t.origin,
    originName: t.originName,
    destination: t.destination,
    destinationName: t.destinationName,
    departureDate: t.departureDate,
    departureTime: t.departureTime,
    arrivalDate: t.arrivalDate,
    arrivalTime: t.arrivalTime,
    durationMinutes: t.durationMinutes,
    seatsAvailable: t.seatsAvailable,
    ...fromPrice(priceSeats([t.fareFrom], basis, row.supplier, t), basis),
    currency: t.currency,
    amenities: t.amenities,
    boardingPoints: t.boardingPoints,
    droppingPoints: t.droppingPoints,
    cancellationPolicy: t.cancellationPolicy,
    expiresAt: row.expiresAt.toISOString(),
  };
}

/** Search every open bus supplier, priced for the consumer site (B2C) or for an agency (B2B). */
export async function searchBuses(
  ctx: AppContext,
  q: { origin: string; destination: string; date: string },
  owner: { channel: 'B2C' | 'B2B'; agencyId: string | null } = { channel: 'B2C', agencyId: null },
): Promise<BusSearchResponse> {
  const suppliers = ctx.buses.configured();
  if (!suppliers.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'No bus operator is connected yet. Bus search is unavailable.');
  if (q.origin === q.destination) throw new AppError('VALIDATION_ERROR', 'Origin and destination must be different.');
  const expiresAt = new Date(Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000);
  const trips: BusTrip[] = [];
  const warnings: string[] = [];
  const providerErrors: BusSearchResponse['providerErrors'] = [];
  await Promise.all(
    // Routes Operations paused for an operator (3.4) aren't searched.
    suppliers.filter((s) => !ctx.buses.routePaused(s.code, q.origin, q.destination)).map(async (s) => {
      try {
        const basis = await rulesBasis(owner, s.code);
        const res = await s.search(q);
        warnings.push(...res.warnings);
        for (const t of res.trips) {
          const values = {
            supplier: s.code,
            supplierTripId: t.supplierTripId,
            operatorName: t.operatorName.slice(0, 120),
            busType: t.busType.slice(0, 80),
            origin: t.origin,
            destination: t.destination,
            departureDate: t.departureDate,
            departureTime: t.departureTime,
            trip: t,
            pricing: basis,
            expiresAt,
          };
          const [row] = await db()
            .insert(schema.busTrips)
            .values(values)
            .onConflictDoUpdate({ target: [schema.busTrips.supplier, schema.busTrips.supplierTripId], set: { ...values, updatedAt: new Date() } })
            .returning();
          try {
            trips.push(toBusTrip(row, isTest(s), basis));
          } catch (e) {
            logger.warn({ err: e, trip: t.supplierTripId }, 'Bus trip could not be priced; dropped');
          }
        }
      } catch (e) {
        const code = isAppError(e) ? e.code : 'INTERNAL_ERROR';
        if (!isAppError(e)) logger.error({ err: e, supplier: s.code }, 'Bus search failed');
        providerErrors.push({ provider: s.code, code, message: isAppError(e) ? e.message : 'Unexpected error' });
      }
    }),
  );
  if (providerErrors.length === suppliers.length) throw new AppError(providerErrors[0].code as never, providerErrors[0].message);
  trips.sort((a, b) => a.departureTime.localeCompare(b.departureTime) || a.fareFrom - b.fareFrom);
  return { trips, warnings: [...new Set(warnings)], providerErrors };
}

async function tripRow(tripId: string): Promise<TripRow> {
  const [row] = /^[0-9a-f-]{36}$/i.test(tripId) ? await db().select().from(schema.busTrips).where(eq(schema.busTrips.id, tripId)) : [];
  if (!row) throw new AppError('OFFER_EXPIRED', 'This bus is no longer available. Please search again.');
  if (row.expiresAt.getTime() < Date.now()) throw new AppError('OFFER_EXPIRED', 'Seats and prices may have changed since you searched. Please search again.');
  return row;
}

/** Seats on our own live bookings for a trip (never offered again, whatever the supplier says). */
async function seatsWeHold(supplier: string, supplierTripId: string): Promise<Set<string>> {
  const rows = await db()
    .select({ seat: schema.bookingBusSeats.seatNumber })
    .from(schema.bookingBusSeats)
    .where(and(eq(schema.bookingBusSeats.supplier, supplier), eq(schema.bookingBusSeats.supplierTripId, supplierTripId), inArray(schema.bookingBusSeats.status, [...LIVE_SEAT])));
  return new Set(rows.map((r) => r.seat));
}

/**
 * Seat map with each seat's price for whoever asks: consumer (B2C) or an agency (B2B). The trip row keeps
 * the basis of its latest search, which may have been another channel's, so it's only reused when it matches.
 */
export async function getSeatLayout(ctx: AppContext, tripId: string, owner: BookingOwner = { channel: 'B2C' }): Promise<BusSeatLayout> {
  const row = await tripRow(tripId);
  const supplier = ctx.buses.get(row.supplier);
  if (!ctx.buses.isEnabled(supplier.code)) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This operator is not taking bookings right now. Please search again.');
  const trip = row.trip as SupplierBusTrip;
  const [layout, ours] = await Promise.all([supplier.getSeatLayout(row.supplierTripId), seatsWeHold(row.supplier, row.supplierTripId)]);
  const basis = await basisFor(row, owner);
  const seatPrices = priceSeats(layout.seats.map((s) => s.fare), basis, row.supplier, trip);
  const priced = seatPrices.perSeat;
  return {
    tripId: row.id,
    trip: { ...toBusTrip(row, isTest(supplier), basis), seatsAvailable: layout.seats.filter((x) => x.available && !ours.has(x.number)).length },
    testInventory: isTest(supplier),
    currency: trip.currency,
    decks: layout.decks,
    seats: layout.seats.map((s, i) => ({
      number: s.number,
      deck: s.deck,
      row: s.row,
      col: s.col,
      kind: s.kind,
      status: s.available && !ours.has(s.number) ? 'AVAILABLE' : 'BOOKED',
      womenOnly: s.womenOnly,
      fare: priced[i],
      ...(seatPrices.markupPerSeat ? { agencyMarkup: seatPrices.markupPerSeat[i] } : {}),
    })),
    maxSeatsPerBooking: MAX_BUS_SEATS,
  };
}

// ---------------------------------------------------------------- booking + hold

export interface BusSeatPassenger {
  seatNumber: string;
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  age: number | null;
  nationality?: string | null;
}

export interface CreateBusBookingInput {
  tripId: string;
  boardingPointId: string;
  droppingPointId: string;
  passengers: BusSeatPassenger[];
  contact: { name: string; email: string; phone: string };
  idempotencyKey: string;
  owner: BookingOwner;
  /** A coupon code (4.1); refused with COUPON_NOT_VALID when it can't be used. */
  couponCode?: string | null;
}

const busTarget = (owner: BookingOwner, supplierCode: string, trip: Pick<SupplierBusTrip, 'origin' | 'destination'>): CouponTarget => ({
  productType: 'BUS',
  channel: owner.channel,
  supplierCode,
  origin: trip.origin,
  destination: trip.destination,
});

function basisFor(row: TripRow, owner: BookingOwner): Promise<PricingBasis> | PricingBasis {
  const agencyId = owner.channel === 'B2B' ? owner.agencyId : null;
  const stored = row.pricing as PricingBasis;
  return stored.channel === owner.channel && stored.agencyId === agencyId ? stored : rulesBasis({ channel: owner.channel, agencyId }, row.supplier);
}

/** The cheapest seat on a searched trip, priced for an owner: for the agency's price check (5.4). */
export async function priceBusTripFrom(tripId: string, owner: BookingOwner) {
  const row = await tripRow(tripId);
  const trip = row.trip as SupplierBusTrip;
  return priceSeats([trip.fareFrom], await basisFor(row, owner), row.supplier, trip);
}

/**
 * The price of some seats before any coupon: for the checkout's coupon preview. Uses the operator's live
 * seat fares and the same rules `createBusBooking` would.
 */
export async function priceBusSelection(ctx: AppContext, input: { tripId: string; seatNumbers: string[] }, owner: BookingOwner) {
  const row = await tripRow(input.tripId);
  const supplier = ctx.buses.get(row.supplier);
  const trip = row.trip as SupplierBusTrip;
  const layout = await supplier.getSeatLayout(row.supplierTripId);
  const fares = input.seatNumbers.map((n) => {
    const s = layout.seats.find((x) => x.number === n);
    if (!s) throw new AppError('VALIDATION_ERROR', `Seat ${n} doesn't exist on this bus.`);
    return s.fare;
  });
  const priced = priceSeats(fares, await basisFor(row, owner), row.supplier, trip);
  return { priced, target: busTarget(owner, row.supplier, trip), currency: trip.currency };
}

function validateBusPassengers(ps: BusSeatPassenger[]): string[] {
  const errors: string[] = [];
  if (ps.length < 1) errors.push('Choose at least one seat.');
  if (ps.length > MAX_BUS_SEATS) errors.push(`You can book up to ${MAX_BUS_SEATS} seats at a time.`);
  const seats = ps.map((p) => p.seatNumber);
  if (new Set(seats).size !== seats.length) errors.push('Each passenger needs a different seat.');
  ps.forEach((p, i) => {
    const who = `Passenger ${i + 1}`;
    if (!NAME_RE.test(p.firstName.trim()) || !NAME_RE.test(p.lastName.trim())) errors.push(`${who}: enter the first and last name in English letters.`);
    if (p.age !== null && (!Number.isInteger(p.age) || p.age < 1 || p.age > 120)) errors.push(`${who}: age must be between 1 and 120.`);
    if (p.nationality && !/^[A-Z]{2}$/.test(p.nationality)) errors.push(`${who}: nationality must be a 2-letter country code.`);
  });
  return errors;
}

/**
 * Create a bus booking and hold its seats with the supplier. On success the booking is RESERVED with the
 * hold's expiry; the customer then pays as for any booking. Seat prices are re-checked against the
 * supplier's live layout and hold, never taken from the browser.
 */
export async function createBusBooking(ctx: AppContext, input: CreateBusBookingInput, actor: Actor): Promise<BookingRow> {
  const existing = await findByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;
  const row = await tripRow(input.tripId);
  const supplier = ctx.buses.get(row.supplier);
  if (!ctx.buses.isEnabled(supplier.code)) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This operator is not taking bookings right now. Please search again.');
  if (ctx.buses.routePaused(supplier.code, row.origin, row.destination)) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This operator is not selling this route right now. Please search again.');
  const trip = row.trip as SupplierBusTrip;

  const errors = validateBusPassengers(input.passengers);
  const boarding = trip.boardingPoints.find((p) => p.id === input.boardingPointId);
  const dropping = trip.droppingPoints.find((p) => p.id === input.droppingPointId);
  if (!boarding) errors.push('Choose a boarding point.');
  if (!dropping) errors.push('Choose a dropping point.');
  if (errors.length) throw new AppError('VALIDATION_ERROR', errors[0], { errors });

  const layout = await supplier.getSeatLayout(row.supplierTripId);
  const ours = await seatsWeHold(row.supplier, row.supplierTripId);
  const seats = input.passengers.map((p) => {
    const s = layout.seats.find((x) => x.number === p.seatNumber);
    if (!s) throw new AppError('VALIDATION_ERROR', `Seat ${p.seatNumber} doesn't exist on this bus.`);
    if (!s.available || ours.has(s.number)) throw new AppError('SEAT_UNAVAILABLE', `Seat ${p.seatNumber} has just been taken. Please choose another.`, { seat: p.seatNumber });
    if (s.womenOnly && p.gender !== 'FEMALE') throw new AppError('VALIDATION_ERROR', `Seat ${p.seatNumber} is reserved for women.`);
    return s;
  });

  const [dup] = await db()
    .select({ ref: schema.bookings.reference })
    .from(schema.bookings)
    .innerJoin(schema.bookingBusTrips, eq(schema.bookingBusTrips.bookingId, schema.bookings.id))
    .where(
      and(
        eq(schema.bookings.contactEmail, input.contact.email),
        eq(schema.bookingBusTrips.supplierTripId, row.supplierTripId),
        inArray(schema.bookings.status, [...PRODUCT_LIFECYCLES.BUS.activeStatuses]),
      ),
    )
    .limit(1);
  if (dup) throw new AppError('CONFLICT', `You already have an active booking ${dup.ref} on this bus.`, { reference: dup.ref });

  const basis = await basisFor(row, input.owner);
  const fares = seats.map((s) => s.fare);
  const unpriced = priceSeats(fares, basis, row.supplier, trip);
  const userId = input.owner.channel === 'B2C' ? (input.owner.userId ?? null) : null;

  let booking: BookingRow;
  try {
    booking = await db().transaction(async (tx) => {
      let held: HeldCoupon | null = null;
      let pricing: PricedResult = unpriced;
      if (input.couponCode) {
        held = await holdCoupon(tx, input.couponCode, busTarget(input.owner, row.supplier, trip), unpriced, { userId, email: input.contact.email });
        pricing = held.priced;
      }
      const b = await insertBookingHeader(
        tx,
        {
          productType: 'BUS',
          owner: input.owner,
          idempotencyKey: input.idempotencyKey,
          provider: row.supplier,
          adults: seats.length,
          children: 0,
          contactName: input.contact.name,
          contactEmail: input.contact.email,
          contactPhone: input.contact.phone,
          currency: trip.currency,
          netFareTotal: pricing.totals.supplierCost,
          markupTotal: pricing.totals.markup,
          serviceFeeTotal: pricing.totals.serviceFee,
          discountTotal: pricing.totals.discount,
          agencyCommissionTotal: pricing.totals.agencyCommission,
          agencyMarkupTotal: pricing.agencyMarkup ?? 0,
          totalAmount: pricing.totals.sellingPrice,
          fareBreakdown: pricing.breakdown,
          ...couponColumns(held),
        },
        actor,
      );
      if (held) await recordRedemption(tx, held, b.id);
      await recordQuote(tx, { bookingId: b.id, reason: 'BOOKING', currency: trip.currency, priced: pricing, basis, coupon: held });
      await tx.insert(schema.bookingBusTrips).values({
        bookingId: b.id,
        busTripId: row.id,
        supplierTripId: row.supplierTripId,
        operatorName: row.operatorName,
        busType: row.busType,
        origin: trip.origin,
        originName: trip.originName,
        destination: trip.destination,
        destinationName: trip.destinationName,
        departureDate: trip.departureDate,
        departureTime: trip.departureTime,
        arrivalDate: trip.arrivalDate,
        arrivalTime: trip.arrivalTime,
        boardingPoint: boarding!,
        droppingPoint: dropping!,
        cancellationPolicy: trip.cancellationPolicy,
        tripSnapshot: { trip, testInventory: isTest(supplier) },
      });
      for (const [i, p] of input.passengers.entries()) {
        const [pax] = await tx
          .insert(schema.bookingPassengers)
          .values({
            bookingId: b.id,
            position: i,
            paxType: 'ADULT',
            title: p.title,
            firstName: p.firstName.trim().toUpperCase(),
            lastName: p.lastName.trim().toUpperCase(),
            gender: p.gender,
            nationality: p.nationality ?? 'NP',
          })
          .returning({ id: schema.bookingPassengers.id });
        await tx.insert(schema.bookingBusSeats).values({
          bookingId: b.id,
          passengerId: pax.id,
          supplier: row.supplier,
          supplierTripId: row.supplierTripId,
          seatNumber: p.seatNumber,
          deck: seats[i].deck,
          age: p.age,
          supplierFare: seats[i].fare,
          // Before any coupon: the coupon is taken off the booking, not a seat.
          sellingFare: unpriced.perSeat[i],
          status: 'PENDING',
        });
      }
      await transition(tx, b.id, 'PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', { type: 'system' }, 'Holding seats');
      return b;
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await findByIdempotencyKey(input.idempotencyKey);
      if (again) return again;
      throw new AppError('SEAT_UNAVAILABLE', 'One of these seats has just been taken. Please choose again.');
    }
    throw e;
  }
  return holdSeats(ctx, booking, supplier, row.supplierTripId, input);
}

export async function setSeatStatus(bookingId: string, from: readonly string[], to: 'HELD' | 'CONFIRMED' | 'RELEASED' | 'CANCELLED', d: Pick<ReturnType<typeof db>, 'update'> = db()) {
  await d
    .update(schema.bookingBusSeats)
    .set({ status: to, ...(to === 'CANCELLED' ? { cancelledAt: new Date() } : {}) })
    .where(and(eq(schema.bookingBusSeats.bookingId, bookingId), inArray(schema.bookingBusSeats.status, [...from])));
}

async function holdSeats(ctx: AppContext, booking: BookingRow, supplier: IBusSupplier, supplierTripId: string, input: CreateBusBookingInput): Promise<BookingRow> {
  const fail = async (msg: string) => {
    await db().transaction(async (tx) => {
      await tx.insert(schema.reservations).values({ bookingId: booking.id, provider: supplier.code, status: 'FAILED' });
      await setSeatStatus(booking.id, ['PENDING', 'HELD'], 'RELEASED', tx);
      await transition(tx, booking.id, 'RESERVATION_PENDING', 'FAILED', { type: 'system' }, msg, { lastError: msg });
    });
  };
  let held: BusHoldResult;
  try {
    held = await supplier.holdSeats({
      bookingId: booking.id,
      supplierTripId,
      boardingPointId: input.boardingPointId,
      droppingPointId: input.droppingPointId,
      passengers: input.passengers.map((p) => ({ seatNumber: p.seatNumber, name: `${p.firstName} ${p.lastName}`.trim(), gender: p.gender, age: p.age })),
      contact: input.contact,
    });
  } catch (e) {
    const msg = isAppError(e) ? e.message : 'The operator could not hold these seats';
    if (!isAppError(e)) logger.error({ err: e, bookingId: booking.id }, 'Bus hold failed');
    await fail(msg);
    throw isAppError(e) ? e : new AppError('PROVIDER_UNAVAILABLE', msg);
  }
  // The hold's fares must be the ones we priced; otherwise give the seats back and ask to choose again.
  const seatRows = await db().select().from(schema.bookingBusSeats).where(eq(schema.bookingBusSeats.bookingId, booking.id));
  const changed = seatRows.some((s) => {
    const f = held.seatFares.find((x) => x.seatNumber === s.seatNumber);
    return !f || Math.round(f.fare * 100) !== Math.round(s.supplierFare * 100);
  });
  if (changed) {
    await supplier.releaseHold(held.holdReference).catch((e) => logger.warn({ err: e }, 'Releasing bus hold failed'));
    await fail('Seat fares changed while holding');
    throw new AppError('FARE_CHANGED', 'The operator has changed the fare for these seats. Please choose your seats again.');
  }
  const expiresAt = held.holdExpiresAt ?? new Date(Date.now() + ctx.env.BUS_HOLD_MINUTES * 60_000);
  await db().transaction(async (tx) => {
    await tx.insert(schema.reservations).values({
      bookingId: booking.id,
      provider: supplier.code,
      status: 'HELD',
      providerReference: held.holdReference,
      holdExpiresAt: expiresAt,
      expirySource: held.holdExpiresAt ? 'provider' : 'configured',
    });
    await tx.update(schema.bookingBusTrips).set({ holdReference: held.holdReference }).where(eq(schema.bookingBusTrips.bookingId, booking.id));
    await setSeatStatus(booking.id, ['PENDING'], 'HELD', tx);
    await transition(tx, booking.id, 'RESERVATION_PENDING', 'RESERVED', { type: 'system' }, `Seats held (${held.holdReference})`, { holdExpiresAt: expiresAt });
  });
  return getBookingById(booking.id);
}

// ---------------------------------------------------------------- confirmation (after payment)

async function busTripOf(bookingId: string) {
  const [t] = await db().select().from(schema.bookingBusTrips).where(eq(schema.bookingBusTrips.bookingId, bookingId));
  if (!t) throw new AppError('NOT_FOUND', 'Bus details missing for this booking');
  return t;
}

async function safeLookup(supplier: IBusSupplier, booking: BookingRow, holdReference: string | null): Promise<BusConfirmResult | null> {
  if (!supplier.capabilities.transactionLookup) return null;
  try {
    return await supplier.lookupConfirmation(booking.providerTransactionId, holdReference ?? '');
  } catch (e) {
    logger.warn({ err: e, bookingId: booking.id }, 'Bus confirmation lookup failed');
    return null;
  }
}

/**
 * Confirm a paid bus booking with the supplier (the bus "ticket issue"). Called by the payment flow via
 * `issueTickets`. Safe to repeat: only the caller that claims TICKET_ISSUANCE_PENDING asks the supplier.
 */
export async function confirmBusBooking(ctx: AppContext, bookingId: string, actor: Actor): Promise<void> {
  const booking = await getBookingById(bookingId);
  const supplier = ctx.buses.get(booking.provider);
  const trip = await busTripOf(bookingId);
  if (booking.status === 'TICKETING_FAILED') {
    const looked = await safeLookup(supplier, booking, trip.holdReference);
    if (looked?.outcome === 'CONFIRMED') return recordConfirmed(bookingId, looked, 'TICKETING_FAILED', actor);
  }
  await claimIssuance(booking, actor);
  if (!trip.holdReference) {
    await applyConfirmResult(bookingId, { outcome: 'FAILED', pnr: null, tickets: [], message: 'No seat hold to confirm' }, actor);
    return;
  }
  let result: BusConfirmResult;
  try {
    result = await supplier.confirm({ bookingId, holdReference: trip.holdReference, transactionId: booking.providerTransactionId });
  } catch (e) {
    // We don't know whether the operator confirmed: leave it pending for the lookup, never confirm twice.
    logger.error({ err: e, bookingId }, 'Bus confirm threw');
    result = { outcome: 'PENDING', pnr: null, tickets: [], message: isAppError(e) ? e.message : 'Unexpected confirmation error' };
  }
  await applyConfirmResult(bookingId, result, actor);
}

async function applyConfirmResult(bookingId: string, r: BusConfirmResult, actor: Actor) {
  if (r.outcome === 'CONFIRMED') return recordConfirmed(bookingId, r, 'TICKET_ISSUANCE_PENDING', actor);
  if (r.outcome === 'FAILED') {
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, r.message ?? 'Operator refused the confirmation', { lastError: r.message });
    return;
  }
  await db()
    .update(schema.bookings)
    .set({ lastError: r.message ?? 'Awaiting operator confirmation', updatedAt: new Date() })
    .where(eq(schema.bookings.id, bookingId));
}

async function recordConfirmed(bookingId: string, r: BusConfirmResult, from: 'TICKET_ISSUANCE_PENDING' | 'TICKETING_FAILED', actor: Actor) {
  await db().transaction(async (tx) => {
    const seats = await tx.select().from(schema.bookingBusSeats).where(eq(schema.bookingBusSeats.bookingId, bookingId));
    for (const s of seats) {
      // A hold that expired before a late payment is back in use once the operator confirms it.
      if (s.status === 'CANCELLED') continue;
      const t = r.tickets.find((x) => x.seatNumber === s.seatNumber);
      await tx.update(schema.bookingBusSeats).set({ status: 'CONFIRMED', ticketNumber: t?.ticketNumber ?? null }).where(eq(schema.bookingBusSeats.id, s.id));
    }
    await tx.update(schema.reservations).set({ status: 'CONSUMED' }).where(and(eq(schema.reservations.bookingId, bookingId), eq(schema.reservations.status, 'HELD')));
    await transition(tx, bookingId, from, 'TICKETED', actor, r.pnr ? `Ticket confirmed, PNR ${r.pnr}` : 'Ticket confirmed', { pnr: r.pnr, lastError: null });
  });
  await syncBookingLedgerSafe(bookingId);
}

/** Resolve a bus booking stuck between payment and confirmation (reconciliation job). */
export async function reconcileBusConfirmation(ctx: AppContext, bookingId: string, actor: Actor = { type: 'system' }): Promise<string> {
  const booking = await getBookingById(bookingId);
  if (booking.status === 'PAYMENT_SUCCESS') {
    await confirmBusBooking(ctx, bookingId, actor);
    return (await getBookingById(bookingId)).status;
  }
  if (booking.status !== 'TICKET_ISSUANCE_PENDING') return booking.status;
  const trip = await busTripOf(bookingId);
  const looked = await safeLookup(ctx.buses.get(booking.provider), booking, trip.holdReference);
  await db()
    .update(schema.bookings)
    .set({ reconcileAttempts: sql`${schema.bookings.reconcileAttempts} + 1` })
    .where(eq(schema.bookings.id, bookingId));
  if (looked && looked.outcome !== 'PENDING') await applyConfirmResult(bookingId, looked, actor);
  else if (booking.reconcileAttempts + 1 >= ctx.env.TICKETING_MAX_LOOKUPS) {
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, 'Operator did not confirm the ticket — manual check required', {
      lastError: 'UNCONFIRMED_ISSUANCE',
    });
  }
  return (await getBookingById(bookingId)).status;
}

// ---------------------------------------------------------------- cancellation

export interface BusCancellationQuote {
  cancellable: boolean;
  reason: string | null;
  chargePercent: number | null;
  /** Operator's charge on the seat fares. */
  operatorCharge: number;
  /** Our service fee, which isn't refunded. */
  serviceFee: number;
  refundAmount: number;
}

/** What the customer gets back if they cancel a confirmed bus booking now. */
export async function quoteBusCancellation(ctx: AppContext, booking: BookingRow): Promise<BusCancellationQuote> {
  const trip = await busTripOf(booking.id);
  const supplier = ctx.buses.all().find((s) => s.code === booking.provider);
  const none = (reason: string): BusCancellationQuote => ({ cancellable: false, reason, chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 });
  if (booking.status !== 'TICKETED') return none('Only a confirmed ticket can be cancelled this way.');
  if (!supplier?.capabilities.cancellation) return none('This operator cancels through our support team.');
  const pct = cancellationChargePercent(trip.cancellationPolicy as BusCancellationRule[], hoursUntilDeparture(trip.departureDate, trip.departureTime));
  if (pct === null) return none('It is too close to departure to cancel.');
  const seats = await db()
    .select()
    .from(schema.bookingBusSeats)
    .where(and(eq(schema.bookingBusSeats.bookingId, booking.id), eq(schema.bookingBusSeats.status, 'CONFIRMED')));
  const operatorCharge = Math.round(seats.reduce((n, s) => n + s.supplierFare, 0) * pct) / 100;
  // Our fee isn't refunded, but never more of it than the customer actually paid after a coupon or discount.
  const fee = retainedServiceFee(booking);
  const refundAmount = Math.max(0, Math.round((booking.totalAmount - fee - operatorCharge) * 100) / 100);
  return { cancellable: true, reason: null, chargePercent: pct, operatorCharge, serviceFee: fee, refundAmount };
}

/**
 * Cancel a bus booking. Before payment: released at once. Confirmed ticket: cancelled with the operator
 * now (when it supports it), and the refund (fare less the operator's charge and our service fee) is
 * queued for Finance. Otherwise a cancellation request goes to Operations, as for flights.
 */
export async function cancelBusBooking(ctx: AppContext, reference: string, reason: string | null, actor: Actor): Promise<BookingRow> {
  const b = await getBookingByRef(reference);
  if (b.productType !== 'BUS') throw new AppError('VALIDATION_ERROR', 'Not a bus booking');
  const status = b.status as BookingStatus;
  if (['PASSENGER_DETAILS_SUBMITTED', 'RESERVED', 'PAYMENT_FAILED'].includes(status)) {
    const trip = await busTripOf(b.id);
    await db().transaction(async (tx) => {
      await transition(tx, b.id, status, 'CANCELLED', actor, reason ?? 'Cancelled by customer before payment');
      await tx.update(schema.reservations).set({ status: 'RELEASED' }).where(and(eq(schema.reservations.bookingId, b.id), eq(schema.reservations.status, 'HELD')));
      await setSeatStatus(b.id, ['PENDING', 'HELD'], 'RELEASED', tx);
    });
    if (trip.holdReference) {
      await ctx.buses
        .get(b.provider)
        .releaseHold(trip.holdReference)
        .catch((e) => logger.warn({ err: e, bookingId: b.id }, 'Releasing bus hold failed (it will expire)'));
    }
    return getBookingById(b.id);
  }
  if (status !== 'TICKETED') throw new AppError('INVALID_STATE_TRANSITION', `A booking that is "${status}" cannot be cancelled online. Please contact support.`);

  const quote = await quoteBusCancellation(ctx, b);
  if (!quote.cancellable && quote.reason !== 'This operator cancels through our support team.') throw new AppError('CONFLICT', quote.reason ?? 'This booking cannot be cancelled');
  if (!quote.cancellable) {
    await db().transaction(async (tx) => {
      await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'REQUESTED', reason, requestedBy: actor.type });
      await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? 'Cancellation requested');
    });
    return getBookingById(b.id);
  }

  const seats = await db()
    .select()
    .from(schema.bookingBusSeats)
    .where(and(eq(schema.bookingBusSeats.bookingId, b.id), eq(schema.bookingBusSeats.status, 'CONFIRMED')))
    .orderBy(asc(schema.bookingBusSeats.seatNumber));
  if (!b.pnr) throw new AppError('CONFLICT', 'This ticket has no operator reference; please contact support.');
  const res = await ctx.buses.get(b.provider).cancel({ bookingId: b.id, pnr: b.pnr, seatNumbers: seats.map((s) => s.seatNumber) });
  if (res.outcome !== 'CANCELLED') throw new AppError('PROVIDER_REJECTED', res.message ?? 'The operator could not cancel this ticket. Please contact support.');

  // The operator's own figure wins over our estimate.
  const refundAmount = Math.max(0, Math.round((b.totalAmount - retainedServiceFee(b) - res.charge) * 100) / 100);
  await db().transaction(async (tx) => {
    const note = `Cancelled with the operator${res.cancellationReference ? ` (${res.cancellationReference})` : ''}: operator charge NPR ${res.charge}, service fee NPR ${b.serviceFeeTotal} kept, refund NPR ${refundAmount}`;
    await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'APPROVED', reason, requestedBy: actor.type, resolutionNote: note, resolvedAt: new Date() });
    await setSeatStatus(b.id, ['CONFIRMED'], 'CANCELLED', tx);
    await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? 'Cancellation requested');
    await transition(tx, b.id, 'CANCELLATION_REQUESTED', 'CANCELLED', { type: 'system' }, note);
    if (refundAmount > 0) {
      const [paid] = await tx.select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')));
      if (paid) await queueRefund(tx, { bookingId: b.id, payment: paid, amount: Math.min(refundAmount, paid.verifiedAmount ?? paid.amount), reason: 'Bus ticket cancelled', actor: { type: 'system' }, from: 'CANCELLED' });
    }
  });
  return getBookingById(b.id);
}

// ---------------------------------------------------------------- views

export async function loadBusDetails(bookingId: string): Promise<BusBookingDetails | null> {
  const [t] = await db().select().from(schema.bookingBusTrips).where(eq(schema.bookingBusTrips.bookingId, bookingId));
  if (!t) return null;
  const seats = await db().select().from(schema.bookingBusSeats).where(eq(schema.bookingBusSeats.bookingId, bookingId));
  const snap = t.tripSnapshot as { testInventory?: boolean };
  return {
    operatorName: t.operatorName,
    busType: t.busType,
    origin: t.origin,
    originName: t.originName,
    destination: t.destination,
    destinationName: t.destinationName,
    departureDate: t.departureDate,
    departureTime: t.departureTime,
    arrivalDate: t.arrivalDate,
    arrivalTime: t.arrivalTime,
    boardingPoint: t.boardingPoint as BusPoint,
    droppingPoint: t.droppingPoint as BusPoint,
    cancellationPolicy: t.cancellationPolicy as BusCancellationRule[],
    testInventory: Boolean(snap.testInventory),
    seats: seats.map((s) => ({ seatNumber: s.seatNumber, deck: s.deck as BusDeck, passengerId: s.passengerId, age: s.age, status: s.status, ticketNumber: s.ticketNumber })),
  };
}
