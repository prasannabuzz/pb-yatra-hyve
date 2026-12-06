import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  RENTAL_CATEGORY_LABELS,
  RENTAL_KIND_LABELS,
  RENTAL_KINDS,
  RENTAL_MAX_BAGS,
  RENTAL_MAX_DAYS_AHEAD,
  RENTAL_MAX_HIRE_DAYS,
  RENTAL_MAX_PASSENGERS,
  RENTAL_PLACES,
  daysBetween,
  rentalDays,
  rentalDistanceKm,
  rentalPlace,
  retainedServiceFee,
  type BookingStatus,
  type CancellationQuote,
  type FxCurrency,
  type FxSnapshot,
  type RentalBookingDetails,
  type RentalCancellationPolicy,
  type RentalCategory,
  type RentalDriverTerms,
  type RentalKind,
  type RentalOfferView,
  type RentalSearchRequest,
  type RentalSearchResponse,
  type RentalTripView,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Tx } from '../../db/client';
import { AppError, isAppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { transition, type Actor } from '../../core/state-machine';
import { rentalPickupAt } from '../../integrations/rentals/pricing';
import type { IRentalSupplier, SupplierRentalOffer, SupplierRentalResult } from '../../integrations/rentals/types';
import { applyAgencyMarkup, markupSetFor } from '../b2b/agency-markup.service';
import { findByIdempotencyKey, insertBookingHeader, queueRefund, type BookingOwner } from '../bookings/orchestrator';
import { getBookingById, getBookingByRef, type BookingRow } from '../bookings/booking-view';
import { TITLES, contactSchema } from '../bookings/passenger-validation';
import { bookingFxColumns, quotingRate } from '../finance/exchange-rates.service';
import { nepalWhen } from '../hotels/hotels.service';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';
import { priceBusSeats, type PricedResult } from '../pricing/engine';
import { couponColumns, holdCoupon, recordRedemption, type CouponTarget, type HeldCoupon } from '../pricing/coupons.service';
import { withDistribution } from '../distribution/distribution.service';
import { loadRulesFor, recordQuote, type PricingBasis } from '../pricing/pricing.service';
import { claimIssuance } from '../tickets/issuance-claim';

/**
 * Vehicle rentals with a driver (6.7). Offers come from the rental suppliers (`ctx.rentals`): partners' fleets managed
 * in Operations, and the test supplier. Each vehicle is priced in rupees as one unit through the pricing rules (and,
 * for an agency, its own markup per vehicle); each offer shown is stored (`rental_offers`) so booking charges exactly
 * what was shown. The offer is checked again before the booking is created. Nothing is booked with the partner until
 * payment: then the vehicle is booked ("confirmed"), with a lookup by our reference whenever the answer is unclear.
 * A confirmed rental can be cancelled under the partner's terms until the pickup time.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const R = schema.bookingRentals;
const isTest = (s: IRentalSupplier | undefined) => s?.mode() === 'mock';

export type Owner = { channel: 'B2C'; agencyId: null } | { channel: 'B2B'; agencyId: string };
const ownerOf = (o: BookingOwner): Owner => (o.channel === 'B2B' ? { channel: 'B2B', agencyId: o.agencyId } : { channel: 'B2C', agencyId: null });

const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
const nprText = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const placeName = (code: string) => rentalPlace(code)?.name ?? code;

// ---------------------------------------------------------------- places and search

/** Where vehicles can be picked up and dropped off (Kathmandu first). */
export const rentalPlaces = () => RENTAL_PLACES.map(({ code, name, kind, city }) => ({ code, name, kind, city }));

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the form YYYY-MM-DD');
const PLACE = z
  .string()
  .trim()
  .toUpperCase()
  .refine((c) => !!rentalPlace(c), 'Choose a place from the list');
export const rentalSearchSchema = z
  .object({
    kind: z.enum(RENTAL_KINDS),
    pickup: PLACE,
    dropoff: PLACE,
    pickupDate: DATE,
    pickupTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use the form HH:MM'),
    /** Hire: the last day. A transfer ends on the pickup date (ignored if given). */
    endDate: DATE.optional(),
    passengers: z.coerce.number().int().min(1).max(RENTAL_MAX_PASSENGERS, `At most ${RENTAL_MAX_PASSENGERS} passengers per vehicle`),
    bags: z.coerce.number().int().min(0).max(RENTAL_MAX_BAGS).default(0),
  })
  .strict()
  .transform((q): RentalSearchRequest => ({ ...q, endDate: q.kind === 'TRANSFER' ? q.pickupDate : (q.endDate ?? q.pickupDate) }));

/** Checks a trip and describes it. `minLeadHours`: how soon a pickup can be. */
export function rentalTrip(q: RentalSearchRequest, minLeadHours: number): RentalTripView {
  const today = nepalToday();
  if (q.kind === 'TRANSFER' && q.pickup === q.dropoff) throw new AppError('VALIDATION_ERROR', 'Choose a different drop-off place.');
  const pickupAt = rentalPickupAt(q.pickupDate, q.pickupTime);
  if (Number.isNaN(pickupAt.getTime())) throw new AppError('VALIDATION_ERROR', 'Choose a valid pickup date and time.');
  if (pickupAt.getTime() < Date.now() + minLeadHours * 3600_000) {
    throw new AppError('VALIDATION_ERROR', minLeadHours > 0 ? `The pickup must be at least ${minLeadHours} hours from now, so the rental company can send a vehicle.` : 'The pickup time has passed.');
  }
  if (daysBetween(today, q.pickupDate) > RENTAL_MAX_DAYS_AHEAD) throw new AppError('VALIDATION_ERROR', `Vehicles can be booked up to ${RENTAL_MAX_DAYS_AHEAD} days ahead.`);
  if (q.endDate < q.pickupDate) throw new AppError('VALIDATION_ERROR', 'The last day must be on or after the pickup date.');
  const days = q.kind === 'HIRE' ? rentalDays(q.pickupDate, q.endDate) : 1;
  if (days > RENTAL_MAX_HIRE_DAYS) throw new AppError('VALIDATION_ERROR', `A hire can be at most ${RENTAL_MAX_HIRE_DAYS} days.`);
  return {
    kind: q.kind,
    kindLabel: RENTAL_KIND_LABELS[q.kind],
    pickup: { code: q.pickup, name: placeName(q.pickup) },
    dropoff: { code: q.dropoff, name: placeName(q.dropoff) },
    pickupDate: q.pickupDate,
    pickupTime: q.pickupTime,
    endDate: q.endDate,
    days,
    distanceKm: rentalDistanceKm(q.pickup, q.dropoff),
    passengers: q.passengers,
    bags: q.bags,
  };
}

async function rulesBasis(owner: Owner, supplierCode: string): Promise<PricingBasis> {
  // 7.4: a distributor buys own inventory at its agreement's net rate instead of the B2B rules.
  return withDistribution(
    {
      channel: owner.channel,
      agencyId: owner.agencyId,
      pricedAt: new Date().toISOString(),
      rules: await loadRulesFor({ productType: 'RENTAL', channel: owner.channel, agencyId: owner.agencyId, supplierCode }),
      agencyMarkup: await markupSetFor(owner, 'RENTAL'),
    },
    'RENTAL',
    supplierCode,
  );
}

type Rate = { applied: number; rateId: string } | null;
async function rateFor(currency: string): Promise<Rate> {
  if (currency === 'NPR') return null;
  const { row, applied } = await quotingRate(currency);
  return { applied, rateId: row.id };
}
const fxOf = (o: Pick<SupplierRentalOffer, 'currency' | 'total'>, fx: Rate): FxSnapshot | null => (fx ? { currency: o.currency as FxCurrency, supplierAmount: o.total, appliedRate: fx.applied, rateId: fx.rateId } : null);

/** The vehicle in rupees (one unit), priced with the rules and, for an agency, its markup per vehicle. */
function priceOffer(o: Pick<SupplierRentalOffer, 'total' | 'currency' | 'category'>, trip: Pick<RentalTripView, 'pickup' | 'dropoff' | 'kind' | 'days'>, basis: PricingBasis, fx: number | null, supplierCode: string): PricedResult {
  const npr = fx === null ? r2(o.total) : r2(o.total * fx);
  const what = trip.kind === 'HIRE' ? `${trip.days} day${trip.days === 1 ? '' : 's'}` : 'transfer';
  const priced = priceBusSeats([npr], {
    rules: basis.rules,
    context: { productType: 'RENTAL', channel: basis.channel, agencyId: basis.agencyId, supplierCode, origin: trip.pickup.code, destination: trip.dropoff.code, at: new Date(basis.pricedAt) },
    unitLabel: (fare) => `${RENTAL_CATEGORY_LABELS[o.category] ?? o.category} with driver, ${what} (rental company)${o.currency === 'NPR' ? '' : `, ${o.currency} at the booked rate`} = NPR ${fare}`,
  });
  return applyAgencyMarkup(priced, basis.agencyMarkup, trip.pickup.code, trip.dropoff.code);
}

/** The cancellation terms in rupees at `fx`, and in words. Our service fee is never refunded (as for every product). */
export function rentalCancellationPolicy(charges: { from: string; amount: number }[], fx: number | null, total: number, pickupAt: Date): RentalCancellationPolicy {
  const npr = (v: number) => (fx === null ? r2(v) : r2(v * fx));
  const sorted = [...charges].filter((c) => c.amount > 0).sort((a, b) => a.from.localeCompare(b.from));
  const now = Date.now();
  const first = sorted[0];
  const freeUntil = !first ? pickupAt.toISOString() : Date.parse(first.from) > now ? first.from : null;
  const summary: string[] = [];
  if (freeUntil && pickupAt.getTime() > now) summary.push(`Free cancellation until ${nepalWhen(freeUntil)}.`);
  for (const c of sorted) {
    const all = c.amount >= total - 0.009;
    summary.push(`${Date.parse(c.from) > now ? `From ${nepalWhen(c.from)}` : 'Now'}: ${all ? 'the whole rental is charged' : `the rental company keeps ${nprText(npr(c.amount))}`} if you cancel.`);
  }
  summary.push('No cancellation once the pickup time has passed; a no-show is charged in full.');
  summary.push('Our service fee is not refunded.');
  return { freeUntil: freeUntil && pickupAt.getTime() > now ? freeUntil : null, charges: sorted.map((c) => ({ from: c.from, amount: npr(c.amount) })), summary };
}

type StoredOffer = Omit<SupplierRentalOffer, 'expiresAt' | 'cancellation'> & { expiresAt: string; cancellation: { from: string; amount: number }[] };
const storeOffer = (o: SupplierRentalOffer): StoredOffer => ({ ...o, expiresAt: o.expiresAt.toISOString(), cancellation: o.cancellation.map((c) => ({ from: c.from.toISOString(), amount: c.amount })) });

function offerView(offerId: string, s: IRentalSupplier | undefined, supplierCode: string, o: SupplierRentalOffer | StoredOffer, trip: RentalTripView, priced: PricedResult, basis: PricingBasis, fx: number | null, expiresAt: Date): RentalOfferView {
  const price = priced.totals.sellingPrice;
  const charges = o.cancellation.map((c) => ({ from: typeof c.from === 'string' ? c.from : c.from.toISOString(), amount: c.amount }));
  return {
    offerId,
    supplier: supplierCode,
    testInventory: isTest(s),
    sample: o.sample,
    partnerName: o.partnerName,
    category: o.category,
    categoryLabel: RENTAL_CATEGORY_LABELS[o.category] ?? o.category,
    vehicle: o.vehicle,
    seats: o.seats,
    bags: o.bags,
    airCon: o.airCon,
    features: o.features,
    inclusions: o.inclusions,
    exclusions: o.exclusions,
    driver: o.driverTerms,
    kmPerDay: o.kmPerDay,
    extraKmRate: o.extraKmRate,
    price,
    pricePerDay: trip.kind === 'HIRE' ? r2(price / trip.days) : null,
    breakdown: priced.breakdown,
    cancellation: rentalCancellationPolicy(charges, fx, o.total, rentalPickupAt(trip.pickupDate, trip.pickupTime)),
    ...(basis.channel === 'B2B' ? { agencyCommission: priced.totals.agencyCommission, agencyMarkup: priced.agencyMarkup ?? 0, customerPrice: r2(price + (priced.agencyMarkup ?? 0)) } : {}),
    expiresAt: expiresAt.toISOString(),
  };
}

/** Vehicles with a driver for this trip, cheapest first; each offer is stored so it can be booked by its id. */
export async function searchRentals(ctx: AppContext, q: RentalSearchRequest, owner: Owner): Promise<RentalSearchResponse> {
  const trip = rentalTrip(q, ctx.env.RENTAL_MIN_LEAD_HOURS);
  const suppliers = ctx.rentals.configured();
  if (!suppliers.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'No rental company is connected yet. Vehicle rentals are unavailable.');
  const offers: RentalOfferView[] = [];
  const providerErrors: RentalSearchResponse['providerErrors'] = [];
  const ttl = Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000;
  let fxError: AppError | null = null;
  await Promise.all(
    suppliers.map(async (s) => {
      try {
        const basis = await rulesBasis(owner, s.code);
        const found = await s.search({ ...q, days: trip.days, distanceKm: trip.distanceKm, agencyId: owner.agencyId });
        for (const o of found) {
          let fx: Rate;
          try {
            fx = await rateFor(o.currency);
          } catch (e) {
            if (isAppError(e) && e.code === 'FX_RATE_UNAVAILABLE') {
              fxError = e;
              continue;
            }
            throw e;
          }
          const priced = priceOffer(o, trip, basis, fx?.applied ?? null, s.code);
          const expiresAt = new Date(Math.min(o.expiresAt.getTime(), ttl));
          const [row] = await db()
            .insert(schema.rentalOffers)
            .values({ supplier: s.code, channel: owner.channel, agencyId: owner.agencyId, query: q, offer: storeOffer(o), view: {}, pricing: basis, fx: fxOf(o, fx), expiresAt })
            .returning({ id: schema.rentalOffers.id });
          const view = offerView(row.id, s, s.code, o, trip, priced, basis, fx?.applied ?? null, expiresAt);
          await db().update(schema.rentalOffers).set({ view }).where(eq(schema.rentalOffers.id, row.id));
          offers.push(view);
        }
      } catch (e) {
        const code = isAppError(e) ? e.code : 'INTERNAL_ERROR';
        if (!isAppError(e)) logger.error({ err: e, supplier: s.code }, 'Rental search failed');
        providerErrors.push({ provider: s.code, code, message: isAppError(e) ? e.message : 'Unexpected error' });
      }
    }),
  );
  if (!offers.length && fxError) throw fxError;
  if (providerErrors.length === suppliers.length) throw new AppError(providerErrors[0].code as never, providerErrors[0].message);
  offers.sort((a, b) => a.price - b.price || a.seats - b.seats);
  // Old offers are of no use: clear them now and then.
  if (Math.random() < 0.05) await db().delete(schema.rentalOffers).where(lt(schema.rentalOffers.expiresAt, new Date(Date.now() - 86_400_000)));
  return { query: q, trip, offers, providerErrors };
}

function openSupplier(ctx: AppContext, code: string) {
  if (!ctx.rentals.isEnabled(code)) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This rental company is not taking new bookings right now. Please search again.');
  const s = ctx.rentals.get(code);
  if (!s.isConfigured()) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This rental company is not taking new bookings right now. Please search again.');
  return s;
}

type OfferRow = typeof schema.rentalOffers.$inferSelect;

async function storedOffer(offerId: string, owner: Owner): Promise<OfferRow> {
  const [row] = /^[0-9a-f-]{36}$/i.test(offerId) ? await db().select().from(schema.rentalOffers).where(eq(schema.rentalOffers.id, offerId)) : [];
  if (!row) throw new AppError('OFFER_EXPIRED', 'This vehicle is no longer available. Please search again.');
  if (row.expiresAt.getTime() < Date.now()) throw new AppError('OFFER_EXPIRED', 'Prices may have changed since you searched. Please search again.');
  // Offers belong to the channel and agency they were shown to: another can't open, check or book them.
  if (row.channel !== owner.channel || (row.agencyId ?? null) !== owner.agencyId) throw new AppError('OFFER_EXPIRED', 'This vehicle is no longer available. Please search again.');
  return row;
}

/** Rules for a booking: the ones the offer was shown with when the same channel (and agency) books it, else today's. */
async function basisFor(row: OfferRow, owner: Owner): Promise<PricingBasis> {
  const shown = row.pricing as PricingBasis;
  if (shown.channel === owner.channel && shown.agencyId === owner.agencyId) return shown;
  return rulesBasis(owner, row.supplier);
}

const tripOf = (row: OfferRow) => rentalTrip(row.query as RentalSearchRequest, 0);

/** A stored offer and its trip, for the checkout (only the channel and agency it was shown to). */
export async function rentalOffer(offerId: string, owner: Owner): Promise<{ trip: RentalTripView; offer: RentalOfferView }> {
  const row = await storedOffer(offerId, owner);
  return { trip: tripOf(row), offer: row.view as RentalOfferView };
}

/**
 * The offer check before booking: ask the supplier for the offer as it stands now and price it with the same rules
 * and exchange rate as shown. The stored offer is updated, so booking it charges exactly what this returns.
 */
export async function checkRentalOffer(ctx: AppContext, offerId: string, owner: Owner) {
  const row = await storedOffer(offerId, owner);
  const s = openSupplier(ctx, row.supplier);
  const before = row.view as RentalOfferView;
  const fresh = await recheck(ctx, s, row, owner);
  return { trip: tripOf(row), offer: fresh.view, priceChanged: fresh.view.price !== before.price, previousPrice: before.price };
}

async function recheck(ctx: AppContext, s: IRentalSupplier, row: OfferRow, owner: Owner) {
  const old = row.offer as StoredOffer;
  const now = await s.checkOffer(old.offerKey, owner.agencyId);
  if (!now) throw new AppError('ROOM_UNAVAILABLE', 'This vehicle is no longer free for your trip. Please choose another.');
  if (now.currency !== old.currency || now.category !== old.category) throw new AppError('ROOM_UNAVAILABLE', 'The rental company changed this offer. Please search again.');
  const trip = tripOf(row);
  const fxSnap = row.fx as FxSnapshot | null;
  const fx = fxSnap?.appliedRate ?? null;
  const basis = await basisFor(row, owner);
  const priced = priceOffer(now, trip, basis, fx, s.code);
  const expiresAt = new Date(Math.min(now.expiresAt.getTime(), Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000));
  const view = offerView(row.id, s, s.code, now, trip, priced, basis, fx, expiresAt);
  const nextFx = fxSnap && { ...fxSnap, supplierAmount: now.total };
  await db().update(schema.rentalOffers).set({ offer: storeOffer(now), view, pricing: basis, fx: nextFx, expiresAt }).where(eq(schema.rentalOffers.id, row.id));
  return { view, offer: now, priced, basis, fx: nextFx, trip };
}

// ---------------------------------------------------------------- booking

const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
export const rentalBookingSchema = z
  .object({
    offerId: z.string().uuid(),
    lead: z
      .object({
        title: z.string().trim(),
        firstName: z.string().trim().min(1, 'First name is required').max(40).regex(NAME, 'Use English letters only'),
        lastName: z.string().trim().min(1, 'Last name is required').max(40).regex(NAME, 'Use English letters only'),
      })
      .strict(),
    /** Where the driver collects the passengers: a hotel, a home address, the airport arrivals hall. */
    pickupAddress: z.string().trim().min(5, 'Give the pickup address').max(300),
    dropoffAddress: z.string().trim().max(300).nullish(),
    /** An airport pickup: the arriving flight, so the driver can follow a delay. */
    flightNumber: z
      .string()
      .trim()
      .toUpperCase()
      .transform((s) => s.replace(/\s+/g, ''))
      .refine((s) => s === '' || /^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(s), 'Use a flight number such as U4 601')
      .nullish(),
    notes: z.string().trim().max(500).nullish(),
    contact: contactSchema,
    couponCode: z.string().trim().toUpperCase().max(24).nullish(),
  })
  .strict();
export type RentalBookingIn = z.infer<typeof rentalBookingSchema>;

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

const target = (owner: BookingOwner, supplier: string, q: RentalSearchRequest): CouponTarget => ({ productType: 'RENTAL', channel: owner.channel, supplierCode: supplier, origin: q.pickup, destination: q.dropoff });

/** Price for the checkout's coupon preview: what `createRentalBooking` would charge before a coupon. */
export async function priceRentalSelection(offerId: string, owner: BookingOwner) {
  const row = await storedOffer(offerId, ownerOf(owner));
  const basis = await basisFor(row, ownerOf(owner));
  const priced = priceOffer(row.offer as StoredOffer, tripOf(row), basis, (row.fx as FxSnapshot | null)?.appliedRate ?? null, row.supplier);
  return { priced, target: target(owner, row.supplier, row.query as RentalSearchRequest), currency: 'NPR' };
}

export interface CreateRentalBookingInput extends Omit<RentalBookingIn, 'couponCode'> {
  idempotencyKey: string;
  owner: BookingOwner;
  couponCode?: string | null;
}

/**
 * Create a rental booking from a stored offer. The offer is checked with the supplier once more; if its price moved,
 * the stored offer is updated and FARE_CHANGED returned so the customer can accept the new price (booking again books
 * it). Nothing is booked with the partner until payment. The price is never taken from the browser.
 */
export async function createRentalBooking(ctx: AppContext, input: CreateRentalBookingInput, actor: Actor): Promise<BookingRow> {
  const existing = await findByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;
  const row = await storedOffer(input.offerId, ownerOf(input.owner));
  const s = openSupplier(ctx, row.supplier);
  const q = row.query as RentalSearchRequest;
  rentalTrip(q, ctx.env.RENTAL_MIN_LEAD_HOURS);
  if (!(TITLES.ADULT as readonly string[]).includes(input.lead.title)) throw new AppError('VALIDATION_ERROR', `Title must be one of ${TITLES.ADULT.join(', ')}`, { issues: [{ path: 'lead.title', message: `Title must be one of ${TITLES.ADULT.join(', ')}` }] });
  const owner = input.owner;
  const before = row.view as RentalOfferView;

  // The same trip already booked by this contact and not yet confirmed (a double submit): don't book it twice.
  const [dup] = await db()
    .select({ ref: schema.bookings.reference })
    .from(schema.bookings)
    .innerJoin(R, eq(R.bookingId, schema.bookings.id))
    .where(and(eq(schema.bookings.contactEmail, input.contact.email), eq(R.pickup, q.pickup), eq(R.pickupDate, q.pickupDate), eq(R.pickupTime, q.pickupTime), eq(R.category, before.category), inArray(schema.bookings.status, ['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING'])))
    .limit(1);
  if (dup) throw new AppError('CONFLICT', `You already have booking ${dup.ref} for this vehicle and pickup, waiting for payment.`, { reference: dup.ref });

  const fresh = await recheck(ctx, s, row, ownerOf(owner));
  if (fresh.view.price !== before.price) {
    throw new AppError('FARE_CHANGED', 'The rental company has changed the price of this vehicle.', { previousTotal: before.price, newTotal: fresh.view.price, offerId: row.id });
  }
  const o = fresh.offer;
  const trip = fresh.trip;
  const userId = owner.channel === 'B2C' ? (owner.userId ?? null) : null;
  try {
    const booking = await db().transaction(async (tx) => {
      let held: HeldCoupon | null = null;
      let priced = fresh.priced;
      if (input.couponCode) {
        held = await holdCoupon(tx, input.couponCode, target(owner, row.supplier, q), priced, { userId, email: input.contact.email });
        priced = held.priced;
      }
      const b = await insertBookingHeader(
        tx,
        {
          productType: 'RENTAL',
          owner,
          idempotencyKey: input.idempotencyKey,
          provider: row.supplier,
          nationality: 'NP',
          adults: q.passengers,
          children: 0,
          contactName: input.contact.name,
          contactEmail: input.contact.email,
          contactPhone: input.contact.phone,
          currency: 'NPR',
          ...moneyColumns(priced),
          distributionAgreementId: fresh.basis.distribution?.agreementId ?? null,
          holdExpiresAt: new Date(Date.now() + ctx.env.RENTAL_PAYMENT_MINUTES * 60_000),
          ...bookingFxColumns(fresh.fx),
          ...couponColumns(held),
        },
        actor,
      );
      if (held) await recordRedemption(tx, held, b.id);
      await recordQuote(tx, { bookingId: b.id, reason: 'BOOKING', currency: 'NPR', priced, basis: fresh.basis, coupon: held, fx: fresh.fx });
      await tx.insert(schema.bookingPassengers).values({
        bookingId: b.id,
        position: 0,
        paxType: 'ADULT',
        title: input.lead.title,
        firstName: input.lead.firstName.toUpperCase(),
        lastName: input.lead.lastName.toUpperCase(),
        gender: input.lead.title === 'Mr' ? 'MALE' : 'FEMALE',
        nationality: 'NP',
      });
      await tx.insert(R).values({
        bookingId: b.id,
        supplier: row.supplier,
        offerKey: o.offerKey,
        kind: q.kind,
        pickup: q.pickup,
        dropoff: q.dropoff,
        pickupDate: q.pickupDate,
        pickupTime: q.pickupTime,
        endDate: q.endDate,
        days: trip.days,
        distanceKm: trip.distanceKm,
        passengers: q.passengers,
        bags: q.bags,
        partnerName: o.partnerName.slice(0, 120),
        partnerPhone: o.partnerPhone?.slice(0, 40) ?? null,
        category: o.category,
        vehicle: o.vehicle.slice(0, 120),
        seats: o.seats,
        vehicleBags: o.bags,
        airCon: o.airCon,
        inclusions: o.inclusions,
        exclusions: o.exclusions,
        driverTerms: o.driverTerms,
        kmPerDay: o.kmPerDay,
        extraKmRate: o.extraKmRate,
        pickupAddress: input.pickupAddress,
        dropoffAddress: input.dropoffAddress || null,
        flightNumber: input.flightNumber || null,
        notes: input.notes || null,
        supplierCurrency: o.currency,
        supplierTotal: o.total,
        cancellation: o.cancellation.map((c) => ({ from: c.from.toISOString(), amount: c.amount })),
        testInventory: isTest(s),
        sample: o.sample,
      });
      return b;
    });
    return getBookingById(booking.id);
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await findByIdempotencyKey(input.idempotencyKey);
      if (again) return again;
    }
    throw e;
  }
}

// ---------------------------------------------------------------- confirmation (after payment)

async function rentalRow(bookingId: string, d: Tx | ReturnType<typeof db> = db()) {
  const [r] = await d.select().from(R).where(eq(R.bookingId, bookingId));
  if (!r) throw new AppError('NOT_FOUND', 'Rental details missing for this booking');
  return r;
}

async function lookup(s: IRentalSupplier, b: BookingRow): Promise<SupplierRentalResult | null> {
  try {
    const r = await rentalRow(b.id);
    if (r.supplierReference) return await s.getBooking(r.supplierReference);
    return s.capabilities.bookingLookup ? await s.findBooking(b.providerTransactionId) : null;
  } catch (e) {
    logger.warn({ err: e, bookingId: b.id }, 'Rental booking lookup failed');
    return null;
  }
}

const pending = (bookingId: string, message: string) => db().update(schema.bookings).set({ lastError: message.slice(0, 500), updatedAt: new Date() }).where(eq(schema.bookings.id, bookingId));

/**
 * Book a paid rental with the supplier (the rental "ticket issue"). Only the caller that wins the claim asks the
 * supplier; a retry after a failure looks the booking up first; an unclear answer is looked up by our reference.
 */
export async function confirmRentalBooking(ctx: AppContext, bookingId: string, actor: Actor): Promise<void> {
  const b = await getBookingById(bookingId);
  const s = ctx.rentals.get(b.provider);
  if (b.status === 'TICKETING_FAILED') {
    const looked = await lookup(s, b);
    if (looked?.status === 'CONFIRMED') return recordConfirmed(bookingId, looked, 'TICKETING_FAILED', actor);
  }
  await claimIssuance(b, actor);
  const r = await rentalRow(bookingId);
  const [lead] = await db().select().from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, bookingId)).orderBy(schema.bookingPassengers.position).limit(1);
  let res: SupplierRentalResult;
  try {
    res = await s.book({
      bookingId,
      offerKey: r.offerKey,
      reference: b.providerTransactionId,
      lead: { title: lead?.title ?? '', firstName: lead?.firstName ?? b.contactName, lastName: lead?.lastName ?? '' },
      contact: { name: b.contactName, email: b.contactEmail, phone: b.contactPhone },
      passengers: r.passengers,
      pickupAddress: r.pickupAddress,
      dropoffAddress: r.dropoffAddress,
      flightNumber: r.flightNumber,
      notes: r.notes,
      expectedTotal: r.supplierTotal,
      currency: r.supplierCurrency,
      agencyId: b.agencyId,
    });
  } catch (e) {
    // No clear answer: the vehicle may have been booked. Look for it by our reference; never book it twice.
    const found = s.capabilities.bookingLookup ? await s.findBooking(b.providerTransactionId).catch(() => null) : null;
    if (!found) {
      logger.warn({ err: e, bookingId }, 'Rental booking gave no clear answer');
      await pending(bookingId, isAppError(e) ? e.message : 'No answer from the rental company');
      return;
    }
    res = found;
  }
  await applyResult(bookingId, res, actor);
}

async function applyResult(bookingId: string, res: SupplierRentalResult, actor: Actor) {
  if (res.status === 'CONFIRMED') return recordConfirmed(bookingId, res, 'TICKET_ISSUANCE_PENDING', actor);
  if (res.status === 'FAILED' || res.status === 'PRICE_CHANGED' || res.status === 'CANCELLED') {
    const msg = res.status === 'PRICE_CHANGED' ? `The rental company’s price changed after payment${res.total !== null ? ` (now ${res.currency} ${res.total})` : ''}` : (res.message ?? 'The rental company refused the booking');
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, msg, { lastError: msg.slice(0, 500) });
    return;
  }
  // PENDING (on request): not confirmed yet. Reconciliation looks again.
  if (res.bookingId) await db().update(R).set({ supplierReference: res.bookingId.slice(0, 60), updatedAt: new Date() }).where(eq(R.bookingId, bookingId));
  await pending(bookingId, res.message ?? 'Awaiting the rental company’s confirmation');
}

const driverColumns = (d: SupplierRentalResult['driver']) =>
  d && (d.name || d.phone || d.vehicleNumber) ? { driverName: d.name?.slice(0, 120) ?? null, driverPhone: d.phone?.slice(0, 40) ?? null, vehicleNumber: d.vehicleNumber?.slice(0, 40) ?? null, driverAssignedAt: new Date() } : {};

async function recordConfirmed(bookingId: string, res: SupplierRentalResult, from: 'TICKET_ISSUANCE_PENDING' | 'TICKETING_FAILED', actor: Actor) {
  const r = await rentalRow(bookingId);
  const at = new Date();
  const ref = res.confirmation ?? res.bookingId;
  try {
    await db().transaction(async (tx) => {
      await tx
        .update(R)
        .set({ supplierReference: res.bookingId?.slice(0, 60) ?? r.supplierReference, confirmation: res.confirmation?.slice(0, 40) ?? null, ...driverColumns(res.driver), confirmedAt: at, updatedAt: at })
        .where(eq(R.bookingId, bookingId));
      const charged = res.total !== null && res.currency === r.supplierCurrency && Math.abs(res.total - r.supplierTotal) > 0.009 ? ` (rental company charged ${r.supplierCurrency} ${res.total}, booked at ${r.supplierTotal})` : '';
      await transition(tx, bookingId, from, 'TICKETED', actor, `Rental confirmed${ref ? `, confirmation ${ref}` : ''}${charged}`, { pnr: ref?.slice(0, 20) ?? null, lastError: null });
    });
  } catch (e) {
    if (isAppError(e) && e.code === 'INVALID_STATE_TRANSITION') {
      logger.info({ bookingId }, 'Rental confirmation already recorded');
      return;
    }
    throw e;
  }
  await syncBookingLedgerSafe(bookingId);
}

/** Resolve a booking stuck between payment and confirmation (reconciliation job): look the booking up. */
export async function reconcileRentalConfirmation(ctx: AppContext, bookingId: string, actor: Actor = { type: 'system' }): Promise<string> {
  const b = await getBookingById(bookingId);
  if (b.status === 'PAYMENT_SUCCESS') {
    await confirmRentalBooking(ctx, bookingId, actor);
    return (await getBookingById(bookingId)).status;
  }
  if (b.status !== 'TICKET_ISSUANCE_PENDING') return b.status;
  const looked = await lookup(ctx.rentals.get(b.provider), b);
  await db()
    .update(schema.bookings)
    .set({ reconcileAttempts: sql`${schema.bookings.reconcileAttempts} + 1` })
    .where(eq(schema.bookings.id, bookingId));
  if (looked && (looked.status === 'CONFIRMED' || looked.status === 'FAILED' || looked.status === 'CANCELLED')) await applyResult(bookingId, looked, actor);
  else if (b.reconcileAttempts + 1 >= ctx.env.TICKETING_MAX_LOOKUPS) {
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, 'The rental company did not confirm the booking — manual check required', { lastError: 'UNCONFIRMED_ISSUANCE' });
  }
  return (await getBookingById(bookingId)).status;
}

// ---------------------------------------------------------------- cancellation

const NONE = { chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 };

/** The customer's refund for a supplier refund: what they paid, less our service fee and the rental company's charge. */
function customerRefund(b: BookingRow, r: typeof R.$inferSelect, supplierRefund: number) {
  const rate = b.fxRate ?? 1;
  const charge = r2(Math.max(0, r.supplierTotal - supplierRefund) * rate);
  const fee = retainedServiceFee(b);
  return { charge, fee, refund: Math.max(0, r2(b.totalAmount - fee - charge)) };
}

/** What cancelling a confirmed rental would do now: the supplier quotes its charge. */
export async function quoteRentalCancellation(ctx: AppContext, b: BookingRow): Promise<CancellationQuote> {
  const s = ctx.rentals.get(b.provider);
  const r = await rentalRow(b.id);
  if (!s.capabilities.cancellation || !r.supplierReference) return { mode: 'REQUEST', reason: null, ...NONE };
  const q = await s.quoteCancellation(r.supplierReference);
  if (!q.allowed) return { mode: 'NONE', reason: q.reason, ...NONE };
  if (q.currency !== r.supplierCurrency) return { mode: 'REQUEST', reason: null, ...NONE };
  const { charge, fee, refund } = customerRefund(b, r, q.refund);
  return {
    mode: 'INSTANT',
    reason: charge <= 0 ? 'Free cancellation: the rental company keeps nothing.' : refund <= 0 ? 'The rental company keeps the whole amount: nothing will be refunded.' : 'The free cancellation period has passed: the rental company keeps its cancellation charge.',
    chargePercent: null,
    operatorCharge: charge,
    serviceFee: fee,
    refundAmount: refund,
  };
}

/**
 * Cancel a rental booking. Unpaid: cancelled at once (nothing is booked with the partner). Confirmed: cancelled with the
 * supplier now, and the customer's refund (less the rental company's charge and our service fee) queued for Finance.
 * Where the supplier can't cancel online, or doesn't answer clearly, a request goes to Operations.
 */
export async function cancelRentalBooking(ctx: AppContext, reference: string, reason: string | null, actor: Actor): Promise<BookingRow> {
  const b = await getBookingByRef(reference);
  if (b.productType !== 'RENTAL') throw new AppError('VALIDATION_ERROR', 'Not a rental booking');
  const status = b.status as BookingStatus;
  if (['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_FAILED'].includes(status)) {
    await transition(db(), b.id, status, 'CANCELLED', actor, reason ?? 'Cancelled before payment');
    return getBookingById(b.id);
  }
  if (status !== 'TICKETED') throw new AppError('INVALID_STATE_TRANSITION', `A booking that is "${status}" cannot be cancelled online. Please contact support.`);
  const s = ctx.rentals.get(b.provider);
  const r = await rentalRow(b.id);
  const request = async (note: string) => {
    await db().transaction(async (tx) => {
      await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'REQUESTED', reason, requestedBy: actor.type, resolutionNote: null });
      await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? note);
    });
    return getBookingById(b.id);
  };
  if (!s.capabilities.cancellation || !r.supplierReference) return request('Cancellation requested');
  const q = await s.quoteCancellation(r.supplierReference);
  if (!q.allowed) throw new AppError('CONFLICT', q.reason);
  if (q.currency !== r.supplierCurrency) return request('Cancellation requested (refund to be checked by our team)');
  const res = await s.cancel(r.supplierReference);
  if (res.status === 'FAILED') throw new AppError('PROVIDER_REJECTED', res.message ?? 'The rental company could not cancel this booking. Please contact support.');
  if (res.status === 'PENDING') return request('Cancellation sent to the rental company; awaiting its confirmation');

  const { charge, fee, refund } = customerRefund(b, r, res.refund);
  await db().transaction(async (tx) => {
    const note = `Cancelled with the rental company: charge ${r.supplierCurrency} ${r2(r.supplierTotal - res.refund)} of ${r.supplierTotal} (NPR ${charge}), service fee NPR ${fee} kept, refund NPR ${refund}`;
    await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'APPROVED', reason, requestedBy: actor.type, resolutionNote: note, resolvedAt: new Date() });
    await tx.update(R).set({ supplierRefund: res.refund, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(R.bookingId, b.id));
    await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? 'Cancellation requested');
    await transition(tx, b.id, 'CANCELLATION_REQUESTED', 'CANCELLED', { type: 'system' }, note);
    if (refund > 0) {
      const [paid] = await tx.select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')));
      if (paid) await queueRefund(tx, { bookingId: b.id, payment: paid, amount: Math.min(refund, paid.verifiedAmount ?? paid.amount), reason: 'Rental cancelled', actor: { type: 'system' }, from: 'CANCELLED' });
    }
  });
  await syncBookingLedgerSafe(b.id);
  return getBookingById(b.id);
}

// ---------------------------------------------------------------- views

export async function loadRentalDetails(b: Pick<BookingRow, 'id' | 'productType' | 'fxRate'>): Promise<RentalBookingDetails | null> {
  if (b.productType !== 'RENTAL') return null;
  const [r] = await db().select().from(R).where(eq(R.bookingId, b.id));
  if (!r) return null;
  const [lead] = await db().select().from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, b.id)).orderBy(schema.bookingPassengers.position).limit(1);
  const kind = r.kind as RentalKind;
  const category = r.category as RentalCategory;
  return {
    supplier: r.supplier,
    testInventory: r.testInventory,
    sample: r.sample,
    partnerName: r.partnerName,
    partnerPhone: r.partnerPhone,
    trip: {
      kind,
      kindLabel: RENTAL_KIND_LABELS[kind] ?? kind,
      pickup: { code: r.pickup, name: placeName(r.pickup) },
      dropoff: { code: r.dropoff, name: placeName(r.dropoff) },
      pickupDate: r.pickupDate,
      pickupTime: r.pickupTime,
      endDate: r.endDate,
      days: r.days,
      distanceKm: r.distanceKm,
      passengers: r.passengers,
      bags: r.bags,
    },
    category,
    categoryLabel: RENTAL_CATEGORY_LABELS[category] ?? category,
    vehicle: r.vehicle,
    seats: r.seats,
    bags: r.vehicleBags,
    airCon: r.airCon,
    inclusions: r.inclusions as string[],
    exclusions: r.exclusions as string[],
    driverTerms: r.driverTerms as RentalDriverTerms,
    kmPerDay: r.kmPerDay,
    extraKmRate: r.extraKmRate,
    leadTraveller: lead ? `${lead.title} ${lead.firstName} ${lead.lastName}` : '',
    pickupAddress: r.pickupAddress,
    dropoffAddress: r.dropoffAddress,
    flightNumber: r.flightNumber,
    notes: r.notes,
    cancellation: rentalCancellationPolicy(r.cancellation as { from: string; amount: number }[], b.fxRate, r.supplierTotal, rentalPickupAt(r.pickupDate, r.pickupTime)),
    supplierReference: r.supplierReference,
    confirmation: r.confirmation,
    driver: r.driverName || r.driverPhone || r.vehicleNumber ? { name: r.driverName, phone: r.driverPhone, vehicleNumber: r.vehicleNumber } : null,
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
  };
}

/** "SUV or jeep: Kathmandu airport → Pokhara" for lists, by booking id. */
export async function rentalLabels(ids: string[]): Promise<Map<string, { label: string; pickupDate: string }>> {
  if (!ids.length) return new Map();
  const rows = await db().select({ id: R.bookingId, category: R.category, pickup: R.pickup, dropoff: R.dropoff, pickupDate: R.pickupDate }).from(R).where(inArray(R.bookingId, ids));
  return new Map(rows.map((r) => [r.id, { label: `${RENTAL_CATEGORY_LABELS[r.category as RentalCategory] ?? r.category}: ${placeName(r.pickup)} → ${placeName(r.dropoff)}`, pickupDate: r.pickupDate }]));
}
