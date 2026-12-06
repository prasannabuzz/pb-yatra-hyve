import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  INTL_MAX_DAYS_AHEAD,
  MAX_INTL_PASSENGERS,
  PRODUCT_LIFECYCLES,
  daysBetween,
  retainedServiceFee,
  type Airport,
  type BookingStatus,
  type CabinClass,
  type CancellationQuote,
  type FxCurrency,
  type FxSnapshot,
  type IntlFlightDetails,
  type IntlOfferView,
  type IntlPriceCheck,
  type IntlSearchRequest,
  type IntlSearchResponse,
  type IntlSliceView,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Tx } from '../../db/client';
import { AppError, isAppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { transition, type Actor } from '../../core/state-machine';
import type { IIntlFlightSupplier, SupplierConditions, SupplierOffer, SupplierOrderResult } from '../../integrations/flights-intl/types';
import { applyAgencyMarkup, markupSetFor } from '../b2b/agency-markup.service';
import { findByIdempotencyKey, insertBookingHeader, queueRefund, type BookingOwner } from '../bookings/orchestrator';
import { getBookingById, getBookingByRef, loadBookingParts, type BookingRow } from '../bookings/booking-view';
import { TITLES, ageOn, contactSchema } from '../bookings/passenger-validation';
import { assertPassportValid, passengerDocumentColumns, passengerDocumentNumber, travelDocumentSchema } from '../bookings/travel-documents';
import { bookingFxColumns, quotingRate } from '../finance/exchange-rates.service';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';
import { priceAirFares, type PricedResult } from '../pricing/engine';
import { couponColumns, holdCoupon, recordRedemption, repriceCoupon, type CouponTarget, type HeldCoupon } from '../pricing/coupons.service';
import { currentQuoteBasis, loadRulesFor, recordQuote, type PricingBasis } from '../pricing/pricing.service';
import { claimIssuance } from '../tickets/issuance-claim';

/**
 * International flights (6.3). Search returns whole-itinerary offers from the offer-and-order suppliers
 * (`ctx.intlFlights`), priced in rupees at Finance's rate; the offer is priced again before booking; the booking
 * holds an order with the travellers and their passports, which is ticketed after payment. A ticketed booking can be
 * voided or cancelled under the fare rules, with the supplier's own figure deciding the refund.
 *
 * Bookings are FLIGHT bookings like domestic ones (same statuses, segments, passengers and tickets), with the order in
 * `booking_flight_orders`. Ticketing, cancellation and documents dispatch here when the booking's supplier is an
 * international one (`isIntlBooking`). Domestic routes never come here: they stay with the domestic airlines.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const O = schema.bookingFlightOrders;

export const isIntlSupplier = (ctx: AppContext, code: string) => ctx.intlFlights.all().some((s) => s.code === code);
export const isIntlBooking = (ctx: AppContext, b: Pick<BookingRow, 'productType' | 'provider'>) => b.productType === 'FLIGHT' && isIntlSupplier(ctx, b.provider);
const isTest = (s: IIntlFlightSupplier | undefined) => s?.mode() === 'mock';

export type Owner = { channel: 'B2C'; agencyId: null } | { channel: 'B2B'; agencyId: string };
const ownerOf = (o: BookingOwner): Owner => (o.channel === 'B2B' ? { channel: 'B2B', agencyId: o.agencyId } : { channel: 'B2C', agencyId: null });

// ---------------------------------------------------------------- places

let placesCache: { at: number; key: string; places: Airport[] } | null = null;

/** Airports the open suppliers sell, for the search form (cached for an hour). */
export async function intlPlaces(ctx: AppContext): Promise<Airport[]> {
  const suppliers = ctx.intlFlights.configured();
  if (!suppliers.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'No international flight supplier is connected yet.');
  const key = suppliers.map((s) => s.code).join(',');
  if (placesCache && placesCache.key === key && Date.now() - placesCache.at < 3600_000) return placesCache.places;
  const byCode = new Map<string, Airport>();
  for (const s of suppliers) {
    try {
      for (const p of await s.places()) if (!byCode.has(p.code)) byCode.set(p.code, { code: p.code, name: p.name, city: p.city, country: p.country });
    } catch (e) {
      logger.warn({ err: e, supplier: s.code }, 'Could not load airports from an international flight supplier');
    }
  }
  const places = [...byCode.values()].sort((a, b) => (a.city ?? a.name).localeCompare(b.city ?? b.name));
  placesCache = { at: Date.now(), key, places };
  return places;
}

/** Tests: forget the cached airports. */
export const resetIntlPlaces = () => (placesCache = null);

// ---------------------------------------------------------------- search

const CODE = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use the 3-letter airport code');
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the form YYYY-MM-DD');

export const intlSearchSchema = z
  .object({
    origin: CODE,
    destination: CODE,
    departureDate: DATE,
    returnDate: DATE.nullish(),
    adults: z.coerce.number().int().min(1).max(MAX_INTL_PASSENGERS),
    children: z.coerce.number().int().min(0).max(MAX_INTL_PASSENGERS - 1).default(0),
    cabin: z.enum(['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST']).default('ECONOMY'),
  })
  .strict();

const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);

/** Domestic routes go to the domestic airlines; anything else is checked here. */
async function checkSearch(ctx: AppContext, q: IntlSearchRequest) {
  if (q.origin === q.destination) throw new AppError('VALIDATION_ERROR', 'Choose different airports to fly from and to.');
  if (q.adults + q.children > MAX_INTL_PASSENGERS) throw new AppError('VALIDATION_ERROR', `At most ${MAX_INTL_PASSENGERS} travellers in one booking.`);
  if (q.children > q.adults * 2) throw new AppError('VALIDATION_ERROR', 'Each adult can travel with at most two children.');
  const today = nepalToday();
  if (q.departureDate < today) throw new AppError('VALIDATION_ERROR', 'The departure date is in the past.');
  if (daysBetween(today, q.departureDate) > INTL_MAX_DAYS_AHEAD) throw new AppError('VALIDATION_ERROR', `Flights can be booked up to ${INTL_MAX_DAYS_AHEAD} days ahead.`);
  if (q.returnDate && q.returnDate < q.departureDate) throw new AppError('VALIDATION_ERROR', 'The return date is before the departure date.');
  const places = await intlPlaces(ctx);
  const country = (code: string) => places.find((p) => p.code === code)?.country ?? null;
  const [o, d] = [country(q.origin), country(q.destination)];
  if (o === 'NP' && d === 'NP') throw new AppError('VALIDATION_ERROR', 'Both airports are in Nepal: search domestic flights instead.', { domestic: true });
}

/** What a stored search offer holds: the supplier's offer, the search, and the rules and rate its price came from. */
export interface StoredIntlOffer {
  kind: 'INTL';
  offer: Omit<SupplierOffer, 'expiresAt'> & { expiresAt: string };
  query: IntlSearchRequest;
  view: IntlOfferView;
  pricing: PricingBasis;
  fx: FxSnapshot | null;
}

type SearchChannel = { channel: 'B2C'; agencyId: null } | { channel: 'B2B'; agencyId: string };

async function rulesBasis(owner: Owner, supplierCode: string): Promise<PricingBasis> {
  return {
    channel: owner.channel,
    agencyId: owner.agencyId,
    pricedAt: new Date().toISOString(),
    rules: await loadRulesFor({ productType: 'FLIGHT', channel: owner.channel, agencyId: owner.agencyId, supplierCode }),
    agencyMarkup: await markupSetFor(owner, 'FLIGHT'),
  };
}

/** The supplier's fares in rupees at `rate` (null = rupee supplier), priced with the rules. */
function priceOffer(offer: Pick<SupplierOffer, 'fares' | 'currency'>, q: Pick<IntlSearchRequest, 'adults' | 'children' | 'origin' | 'destination'>, basis: PricingBasis, rate: number | null, supplierCode: string): PricedResult {
  const npr = (v: number) => (rate === null ? v : r2(v * rate));
  const count = (t: 'ADULT' | 'CHILD') => (t === 'ADULT' ? q.adults : q.children);
  const priced = priceAirFares(
    offer.fares.map((f) => ({ paxType: f.paxType, count: count(f.paxType), base: npr(f.base), taxes: npr(f.taxes) })),
    { rules: basis.rules, context: { productType: 'FLIGHT', channel: basis.channel, agencyId: basis.agencyId, supplierCode, origin: q.origin, destination: q.destination, at: new Date(basis.pricedAt) } },
  );
  // Portal: the agency's own markup per traveller on top (5.4), by route.
  return applyAgencyMarkup(priced, basis.agencyMarkup, q.origin, q.destination);
}

function sliceViews(offer: Pick<SupplierOffer, 'slices'>, places: Airport[]): IntlSliceView[] {
  const name = (c: string) => places.find((p) => p.code === c)?.city ?? null;
  return offer.slices.map((s) => ({
    origin: s.origin,
    destination: s.destination,
    departureDate: s.segments[0].departureDate,
    durationMinutes: s.durationMinutes,
    stops: s.segments.length - 1,
    segments: s.segments.map((g) => ({ ...g, originName: name(g.origin), destinationName: name(g.destination) })),
    layovers: s.segments.slice(1).map((g, i) => {
      const prev = s.segments[i];
      const minutes = Math.round((Date.parse(`${g.departureDate}T${g.departureTime}:00Z`) - Date.parse(`${prev.arrivalDate}T${prev.arrivalTime}:00Z`)) / 60_000);
      return { airport: prev.destination, minutes, changeOfAirport: prev.destination !== g.origin };
    }),
  }));
}

function conditionsView(c: SupplierConditions, rate: number | null, travellers: number) {
  const npr = (v: number | null) => (v === null ? null : rate === null ? v : r2(v * rate));
  const summary: string[] = [];
  if (c.voidHours > 0) summary.push(`Cancel within ${c.voidHours} hours of ticketing for a full refund of the fare (void).`);
  summary.push(c.refundable ? `Refundable before departure, less the airline’s charge${c.refundPenalty ? ` (about NPR ${(npr(c.refundPenalty)! * travellers).toLocaleString('en-IN')} in all)` : ''}.` : 'Non-refundable: only the taxes come back if you cancel after the void window.');
  summary.push(c.changeable ? `Date changes allowed for a charge${c.changePenalty ? ` (about NPR ${npr(c.changePenalty)!.toLocaleString('en-IN')} a traveller)` : ''} plus any fare difference; ask our support team.` : 'No changes: cancel and book again instead.');
  summary.push('Our service fee is not refunded.');
  return { refundable: c.refundable, refundPenalty: c.refundPenalty === null ? null : r2(npr(c.refundPenalty)! * travellers), changeable: c.changeable, changePenalty: npr(c.changePenalty), voidHours: c.voidHours, summary };
}

function toView(offerId: string, supplier: IIntlFlightSupplier, offer: SupplierOffer, q: IntlSearchRequest, priced: PricedResult, basis: PricingBasis, rate: number | null, expiresAt: Date, places: Airport[]): IntlOfferView {
  const adult = priced.breakdown.find((b) => b.paxType === 'ADULT');
  return {
    offerId,
    supplier: supplier.code,
    testInventory: isTest(supplier),
    validatingCarrier: offer.validatingCarrier,
    validatingCarrierName: offer.validatingCarrierName,
    fareBrand: offer.fareBrand,
    cabin: offer.cabin,
    slices: sliceViews(offer, places),
    baggage: offer.baggage,
    conditions: conditionsView(offer.conditions, rate, q.adults + q.children),
    seatsLeft: offer.seatsLeft,
    price: priced.totals.sellingPrice,
    pricePerAdult: adult?.totalPerPax ?? priced.totals.sellingPrice,
    breakdown: priced.breakdown,
    ...(basis.channel === 'B2B'
      ? { agencyCommission: priced.totals.agencyCommission, agencyMarkup: priced.agencyMarkup ?? 0, customerPrice: r2(priced.totals.sellingPrice + (priced.agencyMarkup ?? 0)) }
      : {}),
    expiresAt: expiresAt.toISOString(),
  };
}

const fxOf = (currency: string, amount: number, rate: { applied: number; rateId: string } | null): FxSnapshot | null =>
  rate ? { currency: currency as FxCurrency, supplierAmount: amount, appliedRate: rate.applied, rateId: rate.rateId } : null;

export async function searchIntlFlights(ctx: AppContext, q: IntlSearchRequest, sale: SearchChannel, userId: string | null = null): Promise<IntlSearchResponse> {
  const suppliers = ctx.intlFlights.configured();
  if (!suppliers.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'No international flight supplier is connected yet. International flights are unavailable.');
  await checkSearch(ctx, q);
  const places = await intlPlaces(ctx);
  const started = Date.now();
  const [search] = await db()
    .insert(schema.flightSearches)
    .values({ userId, origin: q.origin, destination: q.destination, departureDate: q.departureDate, returnDate: q.returnDate ?? null, tripType: q.returnDate ? 'ROUND_TRIP' : 'ONE_WAY', nationality: 'XX', adults: q.adults, children: q.children })
    .returning({ id: schema.flightSearches.id });

  const eligible = suppliers.filter((s) => !ctx.intlFlights.routePaused(s.code, q.origin, q.destination) && (!q.returnDate || !ctx.intlFlights.routePaused(s.code, q.destination, q.origin)));
  const warnings: string[] = [];
  const providerErrors: IntlSearchResponse['providerErrors'] = [];
  const offers: IntlOfferView[] = [];
  const ttl = Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000;
  const rates = new Map<string, { applied: number; rateId: string } | null>();

  await Promise.all(
    eligible.map(async (s) => {
      try {
        const basis = await rulesBasis(sale, s.code);
        const res = await s.search({
          slices: [{ origin: q.origin, destination: q.destination, departureDate: q.departureDate }, ...(q.returnDate ? [{ origin: q.destination, destination: q.origin, departureDate: q.returnDate }] : [])],
          adults: q.adults,
          children: q.children,
          cabin: q.cabin,
        });
        warnings.push(...res.warnings);
        for (const offer of res.offers) {
          if (!rates.has(offer.currency)) {
            if (offer.currency === 'NPR') rates.set(offer.currency, null);
            else {
              const { row, applied } = await quotingRate(offer.currency);
              rates.set(offer.currency, { applied, rateId: row.id });
            }
          }
          const rate = rates.get(offer.currency) ?? null;
          let priced: PricedResult;
          try {
            priced = priceOffer(offer, q, basis, rate?.applied ?? null, s.code);
          } catch (e) {
            logger.warn({ err: e, supplier: s.code }, 'International offer could not be priced; dropped');
            continue;
          }
          const expiresAt = new Date(Math.min(offer.expiresAt.getTime(), ttl));
          const id = randomUUID();
          const view = toView(id, s, offer, q, priced, basis, rate?.applied ?? null, expiresAt, places);
          const stored: StoredIntlOffer = { kind: 'INTL', offer: { ...offer, expiresAt: offer.expiresAt.toISOString() }, query: q, view, pricing: basis, fx: fxOf(offer.currency, offer.total, rate) };
          await db().insert(schema.searchOffers).values({ id, searchId: search.id, provider: s.code, providerOfferId: offer.offerId.slice(0, 2000), direction: 'OUTBOUND', offer: stored, expiresAt });
          offers.push(view);
        }
      } catch (e) {
        const code = isAppError(e) ? e.code : 'INTERNAL_ERROR';
        if (!isAppError(e)) logger.error({ err: e, supplier: s.code }, 'International search failed');
        providerErrors.push({ provider: s.code, code, message: isAppError(e) ? e.message : 'Unexpected error' });
      }
    }),
  );
  offers.sort((a, b) => a.price - b.price || a.slices[0].durationMinutes - b.slices[0].durationMinutes);
  await db()
    .update(schema.flightSearches)
    .set({ resultCount: offers.length, durationMs: Date.now() - started, errorCode: providerErrors[0]?.code ?? null })
    .where(eq(schema.flightSearches.id, search.id));
  if (eligible.length && providerErrors.length === eligible.length) {
    const first = providerErrors[0];
    throw new AppError(first.code as never, first.message);
  }
  return { searchId: search.id, query: q, offers, warnings: [...new Set(warnings)], providerErrors };
}

async function storedOffer(offerId: string, owner: Owner): Promise<StoredIntlOffer & { provider: string; searchId: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(offerId)) throw new AppError('OFFER_EXPIRED', 'This flight option is no longer available. Please search again.');
  const [row] = await db().select().from(schema.searchOffers).where(eq(schema.searchOffers.id, offerId));
  const stored = row?.offer as StoredIntlOffer | undefined;
  if (!row || stored?.kind !== 'INTL') throw new AppError('OFFER_EXPIRED', 'This flight option is no longer available. Please search again.');
  if (row.expiresAt.getTime() < Date.now()) throw new AppError('OFFER_EXPIRED', 'Prices may have changed since you searched. Please search again.');
  // Offers belong to the channel and agency they were shown to: another can't open, check or book them.
  if (stored.pricing.channel !== owner.channel || (stored.pricing.agencyId ?? null) !== owner.agencyId) throw new AppError('OFFER_EXPIRED', 'This flight option is no longer available. Please search again.');
  return { ...stored, provider: row.provider, searchId: row.searchId };
}

const revive = (o: StoredIntlOffer['offer']): SupplierOffer => ({ ...o, expiresAt: new Date(o.expiresAt) });

function openSupplier(ctx: AppContext, code: string, q: IntlSearchRequest) {
  const s = ctx.intlFlights.get(code);
  if (!ctx.intlFlights.isEnabled(code)) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This flight supplier is not taking new bookings right now. Please search again.');
  if (ctx.intlFlights.routePaused(code, q.origin, q.destination) || (q.returnDate && ctx.intlFlights.routePaused(code, q.destination, q.origin))) {
    throw new AppError('PROVIDER_NOT_CONFIGURED', 'This route is not on sale right now. Please search again.');
  }
  return s;
}

/** Rules for a booking: the ones the offer was shown with when the same channel books it, else today's. */
async function basisFor(stored: StoredIntlOffer, owner: Owner, supplierCode: string): Promise<PricingBasis> {
  if (stored.pricing.channel === owner.channel && stored.pricing.agencyId === owner.agencyId) return stored.pricing;
  return rulesBasis(owner, supplierCode);
}

/**
 * The price check before booking: ask the supplier for the offer as it stands now and price it with the same rules
 * and rate as the search. The stored offer is updated, so booking it charges exactly what this shows.
 */
export async function checkIntlOffer(ctx: AppContext, offerId: string, owner: Owner): Promise<IntlPriceCheck> {
  const stored = await storedOffer(offerId, owner);
  const supplier = openSupplier(ctx, stored.provider, stored.query);
  const res = await supplier.priceOffer(stored.offer.offerId);
  if (res.status === 'GONE') throw new AppError('FLIGHT_UNAVAILABLE', `${res.message} Please choose another flight.`);
  const basis = await basisFor(stored, owner, supplier.code);
  const rate = stored.fx ? stored.fx.appliedRate : null;
  if (res.offer.currency !== stored.offer.currency) throw new AppError('FLIGHT_UNAVAILABLE', 'The supplier changed the currency of this offer. Please search again.');
  const priced = priceOffer(res.offer, stored.query, basis, rate, supplier.code);
  const view = toView(offerId, supplier, res.offer, stored.query, priced, basis, rate, new Date(Math.min(res.offer.expiresAt.getTime(), Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000)), await intlPlaces(ctx));
  const next: StoredIntlOffer = { ...stored, offer: { ...res.offer, expiresAt: res.offer.expiresAt.toISOString() }, view, pricing: basis, fx: stored.fx && { ...stored.fx, supplierAmount: res.offer.total } };
  await db()
    .update(schema.searchOffers)
    .set({ offer: { kind: next.kind, offer: next.offer, query: next.query, view: next.view, pricing: next.pricing, fx: next.fx }, providerOfferId: res.offer.offerId.slice(0, 2000), expiresAt: new Date(view.expiresAt) })
    .where(eq(schema.searchOffers.id, offerId));
  return { offer: view, priceChanged: view.price !== stored.view.price, previousPrice: stored.view.price };
}

// ---------------------------------------------------------------- booking

export const intlPassengerSchema = z
  .object({
    paxType: z.enum(['ADULT', 'CHILD']),
    title: z.string().trim(),
    firstName: z.string().trim().min(1, 'First name is required').max(40).regex(/^[A-Za-z][A-Za-z .'-]*$/, 'Use English letters only, as in the passport'),
    lastName: z.string().trim().min(1, 'Last name is required').max(40).regex(/^[A-Za-z][A-Za-z .'-]*$/, 'Use English letters only, as in the passport'),
    gender: z.enum(['MALE', 'FEMALE']),
    nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code'),
    dateOfBirth: DATE,
    document: travelDocumentSchema,
  })
  .strict();
export type IntlPassengerIn = z.infer<typeof intlPassengerSchema>;

export const intlBookingSchema = z
  .object({
    offerId: z.string().uuid(),
    passengers: z.array(intlPassengerSchema).min(1).max(MAX_INTL_PASSENGERS),
    contact: contactSchema,
    couponCode: z.string().trim().toUpperCase().max(24).nullish(),
  })
  .strict();

/** Names as in the passport, ages on the travel dates, a passport valid long enough after the trip. */
function validateIntlPassengers(ctx: AppContext, passengers: IntlPassengerIn[], q: IntlSearchRequest, firstDate: string, lastDate: string) {
  const adults = passengers.filter((p) => p.paxType === 'ADULT').length;
  const children = passengers.filter((p) => p.paxType === 'CHILD').length;
  if (adults !== q.adults || children !== q.children) throw new AppError('VALIDATION_ERROR', `Expected ${q.adults} adult(s) and ${q.children} child(ren), got ${adults} and ${children}.`);
  const today = nepalToday();
  const seen = new Set<string>();
  const issues: { path: string; message: string }[] = [];
  passengers.forEach((p, i) => {
    const who = `Traveller ${i + 1}`;
    const at = (field: string, message: string) => issues.push({ path: `passengers.${i}.${field}`, message: `${who}: ${message}` });
    if (!(TITLES[p.paxType] as readonly string[]).includes(p.title)) at('title', `title must be one of ${TITLES[p.paxType].join(', ')}`);
    if (p.dateOfBirth > today) at('dateOfBirth', 'the date of birth is in the future');
    else {
      const age = ageOn(p.dateOfBirth, firstDate);
      const ageLast = ageOn(p.dateOfBirth, lastDate);
      if (p.paxType === 'ADULT' && age < 12) at('dateOfBirth', 'adults must be 12 or older on the travel date');
      if (p.paxType === 'CHILD' && (age < 2 || ageLast >= 12)) at('dateOfBirth', 'a child must be 2–11 years old on the travel dates (infants can’t be booked online yet)');
      if (age > 120) at('dateOfBirth', 'check the date of birth');
    }
    try {
      assertPassportValid(p.document, lastDate, who, ctx.env.INTL_PASSPORT_VALIDITY_MONTHS);
    } catch (e) {
      if (isAppError(e)) at('document.expiry', e.message.replace(`${who}: `, ''));
      else throw e;
    }
    const key = `${p.firstName.toLowerCase()}|${p.lastName.toLowerCase()}|${p.dateOfBirth}`;
    if (seen.has(key)) at('firstName', 'this traveller is listed twice');
    seen.add(key);
    if (passengers.some((o, j) => j !== i && o.document.number === p.document.number && o.document.country === p.document.country)) at('document.number', 'two travellers have the same passport number');
  });
  if (issues.length) throw new AppError('VALIDATION_ERROR', issues[0].message, { issues });
}

/** Booking columns for a price. */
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

const target = (owner: BookingOwner, supplier: string, q: IntlSearchRequest): CouponTarget => ({ productType: 'FLIGHT', channel: owner.channel, supplierCode: supplier, origin: q.origin, destination: q.destination });

/** The price for the checkout's coupon preview: what `createIntlBooking` would charge before a coupon. */
export async function priceIntlSelection(ctx: AppContext, offerId: string, owner: BookingOwner) {
  const stored = await storedOffer(offerId, ownerOf(owner));
  const basis = await basisFor(stored, ownerOf(owner), stored.provider);
  const priced = priceOffer(revive(stored.offer), stored.query, basis, stored.fx?.appliedRate ?? null, stored.provider);
  return { priced, target: target(owner, stored.provider, stored.query), currency: 'NPR' };
}

export interface CreateIntlBookingInput {
  offerId: string;
  passengers: IntlPassengerIn[];
  contact: { name: string; email: string; phone: string };
  idempotencyKey: string;
  owner: BookingOwner;
  couponCode?: string | null;
}

/**
 * Create an international booking from a (price-checked) offer. Nothing is booked with the supplier yet:
 * `reserveIntlBooking` checks the price once more and holds the order. The price is never taken from the browser.
 */
export async function createIntlBooking(ctx: AppContext, input: CreateIntlBookingInput, actor: Actor): Promise<BookingRow> {
  const existing = await findByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;
  const stored = await storedOffer(input.offerId, ownerOf(input.owner));
  const q = stored.query;
  const supplier = openSupplier(ctx, stored.provider, q);
  const offer = revive(stored.offer);
  const firstSeg = offer.slices[0].segments[0];
  const lastSlice = offer.slices[offer.slices.length - 1];
  const lastDate = lastSlice.segments[lastSlice.segments.length - 1].arrivalDate;
  validateIntlPassengers(ctx, input.passengers, q, firstSeg.departureDate, lastDate);

  // The same flight already booked by this contact and still active: don't book it twice.
  const [dup] = await db()
    .select({ ref: schema.bookings.reference })
    .from(schema.bookings)
    .innerJoin(schema.bookingSegments, eq(schema.bookingSegments.bookingId, schema.bookings.id))
    .where(
      and(
        eq(schema.bookings.contactEmail, input.contact.email),
        eq(schema.bookingSegments.flightNumber, firstSeg.flightNumber),
        eq(schema.bookingSegments.departureDate, firstSeg.departureDate),
        inArray(schema.bookings.status, [...PRODUCT_LIFECYCLES.FLIGHT.activeStatuses]),
      ),
    )
    .limit(1);
  if (dup) throw new AppError('CONFLICT', `You already have an active booking ${dup.ref} on this flight.`, { reference: dup.ref });

  const owner = input.owner;
  const basis = await basisFor(stored, ownerOf(owner), supplier.code);
  const rate = stored.fx?.appliedRate ?? null;
  const unpriced = priceOffer(offer, q, basis, rate, supplier.code);
  const fx = stored.fx && { ...stored.fx, supplierAmount: offer.total };
  await db().insert(schema.airlines).values({ code: offer.validatingCarrier, name: offer.validatingCarrierName, providerCode: supplier.code }).onConflictDoNothing();
  const userId = owner.channel === 'B2C' ? (owner.userId ?? null) : null;
  const places = await intlPlaces(ctx);
  try {
    const booking = await db().transaction(async (tx) => {
      let held: HeldCoupon | null = null;
      let priced = unpriced;
      if (input.couponCode) {
        held = await holdCoupon(tx, input.couponCode, target(owner, supplier.code, q), unpriced, { userId, email: input.contact.email });
        priced = held.priced;
      }
      const b = await insertBookingHeader(
        tx,
        {
          productType: 'FLIGHT',
          owner,
          idempotencyKey: input.idempotencyKey,
          provider: supplier.code,
          airlineCode: offer.validatingCarrier,
          tripType: q.returnDate ? 'ROUND_TRIP' : 'ONE_WAY',
          nationality: input.passengers[0].nationality,
          adults: q.adults,
          children: q.children,
          contactName: input.contact.name,
          contactEmail: input.contact.email,
          contactPhone: input.contact.phone,
          currency: 'NPR',
          ...moneyColumns(priced),
          ...bookingFxColumns(fx),
          ...couponColumns(held),
        },
        actor,
      );
      if (held) await recordRedemption(tx, held, b.id);
      await recordQuote(tx, { bookingId: b.id, reason: 'BOOKING', currency: 'NPR', priced, basis, coupon: held, fx });
      for (const [si, slice] of offer.slices.entries()) {
        for (const [gi, g] of slice.segments.entries()) {
          await tx.insert(schema.bookingSegments).values({
            bookingId: b.id,
            direction: si === 0 ? 'OUTBOUND' : 'INBOUND',
            providerOfferId: offer.offerId.slice(0, 2000),
            airlineCode: g.marketingCarrier,
            airlineName: g.marketingCarrierName,
            flightNumber: g.flightNumber,
            origin: g.origin,
            destination: g.destination,
            departureDate: g.departureDate,
            departureTime: g.departureTime,
            arrivalTime: g.arrivalTime,
            arrivalDate: g.arrivalDate,
            fareClass: g.fareBasis,
            sliceIndex: si,
            segmentIndex: gi,
            offerSnapshot: { segment: g, cabin: g.cabin },
          });
        }
      }
      for (const [i, p] of input.passengers.entries()) {
        await tx.insert(schema.bookingPassengers).values({
          ...passengerDocumentColumns(p.document),
          bookingId: b.id,
          position: i,
          paxType: p.paxType,
          title: p.title,
          firstName: p.firstName.toUpperCase(),
          lastName: p.lastName.toUpperCase(),
          gender: p.gender,
          nationality: p.nationality,
          dateOfBirth: p.dateOfBirth,
        });
      }
      await tx.insert(O).values({
        bookingId: b.id,
        supplier: supplier.code,
        supplierOfferId: offer.offerId,
        validatingCarrier: offer.validatingCarrier,
        validatingCarrierName: offer.validatingCarrierName,
        fareBrand: offer.fareBrand,
        cabin: offer.cabin,
        slices: sliceViews(offer, places),
        baggage: offer.baggage,
        conditions: offer.conditions,
        supplierCurrency: offer.currency,
        supplierTotal: offer.total,
        testInventory: isTest(supplier),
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

async function orderOf(bookingId: string, d: Tx | ReturnType<typeof db> = db()) {
  const [o] = await d.select().from(O).where(eq(O.bookingId, bookingId));
  if (!o) throw new AppError('NOT_FOUND', 'Flight order details missing for this booking');
  return o;
}

async function orderPassengers(bookingId: string) {
  const { passengers } = await loadBookingParts(bookingId);
  return Promise.all(
    passengers.map(async (p) => {
      const number = await passengerDocumentNumber(p.id);
      return {
        id: p.id,
        paxType: p.paxType as 'ADULT' | 'CHILD',
        title: p.title,
        gender: p.gender as 'MALE' | 'FEMALE',
        firstName: p.firstName,
        lastName: p.lastName,
        dateOfBirth: p.dateOfBirth ?? '',
        nationality: p.nationality,
        passport: number && p.documentCountry && p.documentExpiry ? { number, country: p.documentCountry, expiry: p.documentExpiry } : null,
      };
    }),
  );
}

/** The search a booking was made from, rebuilt from its order (for pricing again). */
async function queryOf(b: BookingRow, o: typeof O.$inferSelect): Promise<IntlSearchRequest> {
  const slices = o.slices as IntlSliceView[];
  return {
    origin: slices[0].origin,
    destination: slices[0].destination,
    departureDate: slices[0].departureDate,
    returnDate: slices[1]?.departureDate ?? null,
    adults: b.adults ?? 1,
    children: b.children ?? 0,
    cabin: o.cabin as CabinClass,
  };
}

/**
 * Check the price once more and hold the order with the travellers' passports (the "reserve" step). A price change
 * sends the booking back to PASSENGER_DETAILS_SUBMITTED at the new price with FARE_CHANGED; calling again after the
 * customer accepts goes on. A supplier without holds gets the order created at payment instead.
 */
export async function reserveIntlBooking(ctx: AppContext, bookingId: string, actor: Actor): Promise<BookingRow> {
  await transition(db(), bookingId, 'PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', actor, 'Checking the fare with the airline');
  const b = await getBookingById(bookingId);
  const o = await orderOf(bookingId);
  const supplier = ctx.intlFlights.get(b.provider);
  const q = await queryOf(b, o);
  const back = (msg: string) => transition(db(), bookingId, 'RESERVATION_PENDING', 'PASSENGER_DETAILS_SUBMITTED', { type: 'system' }, msg);

  let check;
  try {
    check = await supplier.priceOffer(o.supplierOfferId);
  } catch (e) {
    await back(`Price check failed: ${(e as Error).message}`);
    throw e;
  }
  if (check.status === 'GONE') {
    await transition(db(), bookingId, 'RESERVATION_PENDING', 'FAILED', { type: 'system' }, check.message, { lastError: 'FLIGHT_UNAVAILABLE' });
    throw new AppError('FLIGHT_UNAVAILABLE', `${check.message} Please search again.`);
  }
  const fresh = check.offer;
  if (fresh.currency !== o.supplierCurrency) {
    await transition(db(), bookingId, 'RESERVATION_PENDING', 'FAILED', { type: 'system' }, 'Offer currency changed', { lastError: 'FLIGHT_UNAVAILABLE' });
    throw new AppError('FLIGHT_UNAVAILABLE', 'The airline changed this offer. Please search again.');
  }
  await db().update(O).set({ supplierOfferId: fresh.offerId, updatedAt: new Date() }).where(eq(O.bookingId, bookingId));
  if (Math.abs(fresh.total - o.supplierTotal) > 0.009) return fareChanged(ctx, b, o, fresh, q);

  if (!supplier.capabilities.holds) {
    // Ordered at payment: the booking waits for payment as long as the offer stays valid.
    const until = new Date(Math.min(fresh.expiresAt.getTime(), Date.now() + ctx.env.INTL_FLIGHT_PAYMENT_MINUTES * 60_000));
    await transition(db(), bookingId, 'RESERVATION_PENDING', 'RESERVED', { type: 'system' }, 'Fare confirmed; pay to book', { holdExpiresAt: until });
    return getBookingById(bookingId);
  }

  let res: SupplierOrderResult;
  try {
    res = await supplier.createOrder({
      bookingId,
      offerId: fresh.offerId,
      reference: b.providerTransactionId,
      passengers: await orderPassengers(bookingId),
      contact: { email: b.contactEmail, phone: b.contactPhone },
      expectedTotal: fresh.total,
      currency: fresh.currency,
      hold: true,
    });
  } catch (e) {
    // No clear answer: the order may exist. Look for it by our reference; never create it twice.
    const found = await supplier.findOrder(b.providerTransactionId).catch(() => null);
    if (!found) {
      await back(`Booking with the airline failed: ${(e as Error).message}`);
      throw isAppError(e) ? e : new AppError('PROVIDER_UNAVAILABLE', 'The airline did not answer. Please try again.');
    }
    res = found;
  }
  if (res.status === 'PRICE_CHANGED') {
    const again = await supplier.priceOffer(fresh.offerId);
    if (again.status === 'AVAILABLE') return fareChanged(ctx, b, o, again.offer, q);
    res = { ...res, status: 'FAILED', message: again.message };
  }
  if (res.status !== 'HELD' && res.status !== 'TICKETED') {
    const msg = res.message ?? 'The airline could not book these seats';
    await db().insert(schema.reservations).values({ bookingId, provider: supplier.code, status: 'FAILED' });
    await transition(db(), bookingId, 'RESERVATION_PENDING', 'FAILED', { type: 'system' }, msg, { lastError: msg });
    throw new AppError('FLIGHT_UNAVAILABLE', `${msg} Please search again.`);
  }
  const deadline = res.paymentDeadline ?? fresh.expiresAt;
  const until = new Date(Math.min(deadline.getTime(), Date.now() + ctx.env.INTL_FLIGHT_PAYMENT_MINUTES * 60_000));
  await db().transaction(async (tx) => {
    await tx.update(O).set({ supplierOrderId: res.orderId, paymentDeadline: res.paymentDeadline, updatedAt: new Date() }).where(eq(O.bookingId, bookingId));
    await tx.insert(schema.reservations).values({ bookingId, provider: supplier.code, status: 'HELD', providerReference: res.orderId, pnr: res.bookingReference, holdExpiresAt: until, expirySource: res.paymentDeadline ? 'provider' : 'configured' });
    await transition(tx, bookingId, 'RESERVATION_PENDING', 'RESERVED', { type: 'system' }, `Seats held${res.bookingReference ? `, PNR ${res.bookingReference}` : ''}`, { pnr: res.bookingReference, holdExpiresAt: until });
  });
  return getBookingById(bookingId);
}

/** The fare moved: reprice at the booking's rate and rules, back to PASSENGER_DETAILS_SUBMITTED, FARE_CHANGED. */
async function fareChanged(ctx: AppContext, b: BookingRow, o: typeof O.$inferSelect, fresh: SupplierOffer, q: IntlSearchRequest): Promise<never> {
  const basis = (await currentQuoteBasis(b.id)) ?? (await rulesBasis(b.channel === 'B2B' && b.agencyId ? { channel: 'B2B', agencyId: b.agencyId } : { channel: 'B2C', agencyId: null }, b.provider));
  const repriced = priceOffer(fresh, q, basis, b.fxRate, b.provider);
  let total = 0;
  await db().transaction(async (tx) => {
    const c = await repriceCoupon(tx, b.id, repriced, { write: true });
    total = c.priced.totals.sellingPrice;
    await tx.update(O).set({ supplierOfferId: fresh.offerId, supplierTotal: fresh.total, conditions: fresh.conditions, updatedAt: new Date() }).where(eq(O.bookingId, b.id));
    const fx = b.fxRate && b.fxRateId ? { currency: fresh.currency as FxCurrency, supplierAmount: fresh.total, appliedRate: b.fxRate, rateId: b.fxRateId } : null;
    await transition(tx, b.id, 'RESERVATION_PENDING', 'PASSENGER_DETAILS_SUBMITTED', { type: 'system' }, `Fare changed ${b.totalAmount} → ${total}`, {
      ...moneyColumns(c.priced),
      ...bookingFxColumns(fx),
      couponCode: c.coupon?.code ?? null,
      couponDiscountTotal: c.coupon?.discount ?? 0,
    });
    await recordQuote(tx, { bookingId: b.id, reason: 'REVALIDATION', currency: 'NPR', priced: c.priced, basis, coupon: c.coupon, fx });
  });
  void ctx;
  throw new AppError('FARE_CHANGED', 'The airline has changed the fare for this trip.', { previousTotal: b.totalAmount, newTotal: total, reference: b.reference });
}

// ---------------------------------------------------------------- ticketing

/**
 * Ticket a paid international booking: pay for the held order (or create it now, for a supplier without holds).
 * Only the caller that wins the claim asks the supplier. A retry after a failure looks the order up first.
 */
export async function issueIntlTickets(ctx: AppContext, bookingId: string, actor: Actor): Promise<void> {
  const b = await getBookingById(bookingId);
  const supplier = ctx.intlFlights.get(b.provider);
  if (b.status === 'TICKETING_FAILED') {
    const looked = await lookup(supplier, b);
    if (looked?.status === 'TICKETED') return recordIntlIssued(bookingId, looked, 'TICKETING_FAILED', actor);
  }
  await claimIssuance(b, actor);
  const o = await orderOf(bookingId);
  let res: SupplierOrderResult;
  try {
    res = o.supplierOrderId
      ? await supplier.ticketOrder({ orderId: o.supplierOrderId, reference: b.providerTransactionId, amount: o.supplierTotal, currency: o.supplierCurrency })
      : await supplier.createOrder({
          bookingId,
          offerId: o.supplierOfferId,
          reference: b.providerTransactionId,
          passengers: await orderPassengers(bookingId),
          contact: { email: b.contactEmail, phone: b.contactPhone },
          expectedTotal: o.supplierTotal,
          currency: o.supplierCurrency,
          hold: false,
        });
  } catch (e) {
    // No clear answer: the tickets may have been issued. The reconciliation job looks the order up.
    const msg = isAppError(e) ? e.message : 'Unexpected ticketing error';
    logger.warn({ err: e, bookingId }, 'International ticketing gave no clear answer');
    await pending(bookingId, msg);
    return;
  }
  await applyResult(bookingId, res, actor);
}

async function lookup(supplier: IIntlFlightSupplier, b: BookingRow): Promise<SupplierOrderResult | null> {
  try {
    const o = await orderOf(b.id);
    return o.supplierOrderId ? await supplier.getOrder(o.supplierOrderId) : await supplier.findOrder(b.providerTransactionId);
  } catch (e) {
    logger.warn({ err: e, bookingId: b.id }, 'International order lookup failed');
    return null;
  }
}

async function pending(bookingId: string, message: string) {
  await db().update(schema.bookings).set({ lastError: message, updatedAt: new Date() }).where(eq(schema.bookings.id, bookingId));
}

async function applyResult(bookingId: string, res: SupplierOrderResult, actor: Actor) {
  if (res.status === 'TICKETED') return recordIntlIssued(bookingId, res, 'TICKET_ISSUANCE_PENDING', actor);
  if (res.status === 'FAILED' || res.status === 'CANCELLED' || res.status === 'PRICE_CHANGED') {
    const msg = res.message ?? 'The airline refused to issue the tickets';
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, msg, { lastError: msg });
    return;
  }
  // HELD after paying, or PENDING: not issued yet. Never re-issue blindly; reconciliation looks again.
  await pending(bookingId, res.message ?? 'Awaiting the airline’s confirmation');
}

async function recordIntlIssued(bookingId: string, res: SupplierOrderResult, from: 'TICKET_ISSUANCE_PENDING' | 'TICKETING_FAILED', actor: Actor) {
  const parts = await loadBookingParts(bookingId);
  const o = await orderOf(bookingId);
  const at = new Date();
  const voidHours = (o.conditions as SupplierConditions).voidHours;
  try {
    await db().transaction(async (tx) => {
      for (const pax of parts.passengers) {
        const t = res.tickets.find((x) => x.passengerId === pax.id) ?? null;
        for (const seg of parts.segments) {
          await tx.insert(schema.tickets).values({ bookingId, passengerId: pax.id, segmentId: seg.id, ticketNumber: t?.ticketNumber ?? null, pnr: res.bookingReference, status: 'ISSUED' }).onConflictDoNothing();
        }
      }
      await tx.update(schema.reservations).set({ status: 'CONSUMED' }).where(and(eq(schema.reservations.bookingId, bookingId), eq(schema.reservations.status, 'HELD')));
      await tx
        .update(O)
        .set({ supplierOrderId: res.orderId ?? o.supplierOrderId, ticketedAt: at, voidUntil: voidHours > 0 ? new Date(at.getTime() + voidHours * 3600_000) : null, paymentDeadline: null, updatedAt: at })
        .where(eq(O.bookingId, bookingId));
      const charged = res.total !== null && res.currency === o.supplierCurrency && Math.abs(res.total - o.supplierTotal) > 0.009 ? ` (supplier charged ${o.supplierCurrency} ${res.total}, booked at ${o.supplierTotal})` : '';
      await transition(tx, bookingId, from, 'TICKETED', actor, `Tickets issued${res.bookingReference ? `, PNR ${res.bookingReference}` : ''}${charged}`, { pnr: res.bookingReference, lastError: null });
    });
  } catch (e) {
    if (isAppError(e) && e.code === 'INVALID_STATE_TRANSITION') {
      logger.info({ bookingId }, 'International tickets already recorded');
      return;
    }
    throw e;
  }
  await syncBookingLedgerSafe(bookingId);
}

/** Resolve a booking stuck between payment and tickets (reconciliation job): look the order up. */
export async function reconcileIntlIssuance(ctx: AppContext, bookingId: string, actor: Actor = { type: 'system' }): Promise<string> {
  const b = await getBookingById(bookingId);
  if (b.status === 'PAYMENT_SUCCESS') {
    await issueIntlTickets(ctx, bookingId, actor);
    return (await getBookingById(bookingId)).status;
  }
  if (b.status !== 'TICKET_ISSUANCE_PENDING') return b.status;
  const looked = await lookup(ctx.intlFlights.get(b.provider), b);
  await db()
    .update(schema.bookings)
    .set({ reconcileAttempts: sql`${schema.bookings.reconcileAttempts} + 1` })
    .where(eq(schema.bookings.id, bookingId));
  if (looked && (looked.status === 'TICKETED' || looked.status === 'FAILED' || looked.status === 'CANCELLED')) await applyResult(bookingId, looked, actor);
  else if (b.reconcileAttempts + 1 >= ctx.env.TICKETING_MAX_LOOKUPS) {
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, 'The airline did not confirm the tickets — manual check required', { lastError: 'UNCONFIRMED_ISSUANCE' });
  }
  return (await getBookingById(bookingId)).status;
}

// ---------------------------------------------------------------- cancellation

const NONE = { chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 };

/** The customer's refund for a supplier refund: what they paid, less our service fee and the airline's charge. */
function customerRefund(b: BookingRow, o: typeof O.$inferSelect, supplierRefund: number) {
  const rate = b.fxRate ?? 1;
  const charge = r2(Math.max(0, o.supplierTotal - supplierRefund) * rate);
  const fee = retainedServiceFee(b);
  return { charge, fee, refund: Math.max(0, r2(b.totalAmount - fee - charge)) };
}

/** What cancelling a ticketed international booking would do now: the supplier quotes the refund. */
export async function quoteIntlCancellation(ctx: AppContext, b: BookingRow): Promise<CancellationQuote> {
  const supplier = ctx.intlFlights.get(b.provider);
  const o = await orderOf(b.id);
  if (!supplier.capabilities.cancellation || !o.supplierOrderId) return { mode: 'REQUEST', reason: null, ...NONE };
  const q = await supplier.quoteCancellation(o.supplierOrderId);
  if (!q.allowed) return { mode: 'NONE', reason: q.reason, ...NONE };
  if (q.currency !== o.supplierCurrency) return { mode: 'REQUEST', reason: null, ...NONE };
  const { charge, fee, refund } = customerRefund(b, o, q.refundAmount);
  return {
    mode: 'INSTANT',
    reason: q.kind === 'VOID' ? 'Within the void window: the airline keeps nothing.' : charge > 0 ? 'Refund under the fare rules: the airline keeps its cancellation charge.' : null,
    chargePercent: null,
    operatorCharge: charge,
    serviceFee: fee,
    refundAmount: refund,
  };
}

/**
 * Cancel an international booking. Unpaid: cancelled at once and the held order released. Ticketed: voided or
 * cancelled with the supplier now, at its quoted refund, and the customer's refund (less the airline's charge and
 * our service fee) queued for Finance. Where the supplier can't do it online, a request goes to Operations.
 */
export async function cancelIntlBooking(ctx: AppContext, reference: string, reason: string | null, actor: Actor): Promise<BookingRow> {
  const b = await getBookingByRef(reference);
  const status = b.status as BookingStatus;
  const supplier = ctx.intlFlights.get(b.provider);
  const o = await orderOf(b.id);
  if (['PASSENGER_DETAILS_SUBMITTED', 'RESERVED', 'PAYMENT_FAILED'].includes(status)) {
    await db().transaction(async (tx) => {
      await transition(tx, b.id, status, 'CANCELLED', actor, reason ?? 'Cancelled by customer before payment');
      await tx.update(schema.reservations).set({ status: 'RELEASED' }).where(and(eq(schema.reservations.bookingId, b.id), eq(schema.reservations.status, 'HELD')));
    });
    if (o.supplierOrderId) await supplier.cancelHold(o.supplierOrderId).catch((e) => logger.warn({ err: e, bookingId: b.id }, 'Releasing the held order failed (it lapses at its deadline)'));
    return getBookingById(b.id);
  }
  if (status !== 'TICKETED') throw new AppError('INVALID_STATE_TRANSITION', `A booking that is "${status}" cannot be cancelled online. Please contact support.`);

  const request = async (note: string) => {
    await db().transaction(async (tx) => {
      await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'REQUESTED', reason, requestedBy: actor.type, resolutionNote: null });
      await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? note);
    });
    return getBookingById(b.id);
  };
  if (!supplier.capabilities.cancellation || !o.supplierOrderId) return request('Cancellation requested');
  const q = await supplier.quoteCancellation(o.supplierOrderId);
  if (!q.allowed) throw new AppError('CONFLICT', q.reason);
  if (q.currency !== o.supplierCurrency) return request('Cancellation requested (refund to be checked by our team)');
  const res = await supplier.confirmCancellation(q.quoteId);
  if (res.status === 'FAILED') throw new AppError('PROVIDER_REJECTED', res.message ?? 'The airline could not cancel these tickets. Please contact support.');
  if (res.status === 'PENDING') return request('Cancellation sent to the airline; awaiting its confirmation');

  const { charge, fee, refund } = customerRefund(b, o, res.refundAmount);
  await db().transaction(async (tx) => {
    const kind = q.kind === 'VOID' ? 'Voided' : 'Cancelled';
    const note = `${kind} with the airline${res.cancellationReference ? ` (${res.cancellationReference})` : ''}: airline refund ${o.supplierCurrency} ${res.refundAmount} of ${o.supplierTotal}, airline charge NPR ${charge}, service fee NPR ${fee} kept, refund NPR ${refund}`;
    await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'APPROVED', reason, requestedBy: actor.type, resolutionNote: note, resolvedAt: new Date() });
    await tx.update(schema.tickets).set({ status: q.kind === 'VOID' ? 'VOID' : 'REFUNDED' }).where(eq(schema.tickets.bookingId, b.id));
    await tx.update(O).set({ cancellationReference: res.cancellationReference, supplierRefund: res.refundAmount, updatedAt: new Date() }).where(eq(O.bookingId, b.id));
    await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? 'Cancellation requested');
    await transition(tx, b.id, 'CANCELLATION_REQUESTED', 'CANCELLED', { type: 'system' }, note);
    if (refund > 0) {
      const [paid] = await tx.select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')));
      if (paid) await queueRefund(tx, { bookingId: b.id, payment: paid, amount: Math.min(refund, paid.verifiedAmount ?? paid.amount), reason: q.kind === 'VOID' ? 'Flight tickets voided' : 'Flight tickets cancelled', actor: { type: 'system' }, from: 'CANCELLED' });
    }
  });
  await syncBookingLedgerSafe(b.id);
  return getBookingById(b.id);
}

// ---------------------------------------------------------------- views

export async function loadIntlDetails(ctx: AppContext, b: Pick<BookingRow, 'id' | 'productType' | 'provider' | 'fxRate' | 'adults' | 'children'>): Promise<IntlFlightDetails | null> {
  if (!isIntlBooking(ctx, b)) return null;
  const [o] = await db().select().from(O).where(eq(O.bookingId, b.id));
  if (!o) return null;
  return {
    supplier: o.supplier,
    testInventory: o.testInventory,
    validatingCarrierName: o.validatingCarrierName,
    fareBrand: o.fareBrand,
    cabin: o.cabin as CabinClass,
    slices: o.slices as IntlSliceView[],
    baggage: o.baggage as IntlFlightDetails['baggage'],
    conditions: conditionsView(o.conditions as SupplierConditions, b.fxRate, (b.adults ?? 1) + (b.children ?? 0)),
    supplierOrderId: o.supplierOrderId,
    paymentDeadline: o.paymentDeadline?.toISOString() ?? null,
    ticketedAt: o.ticketedAt?.toISOString() ?? null,
    voidUntil: o.voidUntil?.toISOString() ?? null,
  };
}
