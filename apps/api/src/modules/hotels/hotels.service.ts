import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  BOARD_LABELS,
  HOTEL_MAX_DAYS_AHEAD,
  HOTEL_MAX_NIGHTS,
  MAX_CHILD_AGE,
  MAX_HOTEL_ROOMS,
  MAX_ROOM_ADULTS,
  MAX_ROOM_CHILDREN,
  PRODUCT_LIFECYCLES,
  daysBetween,
  hotelNights,
  retainedServiceFee,
  type BoardType,
  type BookingStatus,
  type CancellationQuote,
  type FxCurrency,
  type FxSnapshot,
  type HotelBookingDetails,
  type HotelCancellationPolicy,
  type HotelDestination,
  type HotelDetailsView,
  type HotelRateCheck,
  type HotelRateView,
  type HotelRatesResponse,
  type HotelSearchRequest,
  type HotelSearchResponse,
  type HotelSummaryView,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Tx } from '../../db/client';
import { AppError, isAppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { transition, type Actor } from '../../core/state-machine';
import type { IHotelSupplier, SupplierHotelBookingResult, SupplierHotelContent, SupplierRate } from '../../integrations/hotels/types';
import { applyAgencyMarkup, markupSetFor } from '../b2b/agency-markup.service';
import { findByIdempotencyKey, insertBookingHeader, queueRefund, type BookingOwner } from '../bookings/orchestrator';
import { getBookingById, getBookingByRef, type BookingRow } from '../bookings/booking-view';
import { TITLES, contactSchema } from '../bookings/passenger-validation';
import { bookingFxColumns, quotingRate } from '../finance/exchange-rates.service';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';
import { priceBusSeats, type PricedResult } from '../pricing/engine';
import { couponColumns, holdCoupon, recordRedemption, type CouponTarget, type HeldCoupon } from '../pricing/coupons.service';
import { loadRulesFor, recordQuote, type PricingBasis } from '../pricing/pricing.service';
import { claimIssuance } from '../tickets/issuance-claim';

/**
 * Hotels (6.4). Search and room rates come from the hotel suppliers (`ctx.hotels`), priced in rupees at Finance's rate
 * per room; each rate shown on a hotel page is stored (`hotel_offers`) so booking charges exactly what was shown. The
 * rate is checked again before the booking is created. Nothing is held with the supplier: once the booking is paid,
 * it is booked with the supplier ("confirmed"), with a lookup by our reference whenever the answer is unclear.
 * A confirmed stay can be cancelled under the rate's policy: free until the deadline, the supplier's charge after it,
 * with the supplier's own figure deciding the refund.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const H = schema.bookingHotels;
const isTest = (s: IHotelSupplier | undefined) => s?.mode() === 'mock';

export type Owner = { channel: 'B2C'; agencyId: null } | { channel: 'B2B'; agencyId: string };
const ownerOf = (o: BookingOwner): Owner => (o.channel === 'B2B' ? { channel: 'B2B', agencyId: o.agencyId } : { channel: 'B2C', agencyId: null });

/** The id a client uses for a hotel: the supplier and its hotel id. */
export const hotelKey = (supplier: string, hotelId: string) => `${supplier}:${hotelId}`;
function parseHotelKey(key: string) {
  const i = key.indexOf(':');
  if (i < 1 || i === key.length - 1 || key.length > 160) throw new AppError('NOT_FOUND', 'Hotel not found');
  return { supplier: key.slice(0, i), hotelId: key.slice(i + 1) };
}

const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const countryName = (code: string) => {
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
};
/** "15 Dec 2026, 12:15 (Nepal time)". */
export function nepalWhen(iso: string | Date) {
  const d = new Date(new Date(iso).getTime() + 345 * 60_000);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}, ${d.toISOString().slice(11, 16)} (Nepal time)`;
}
const nprText = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------- destinations

let destCache: { at: number; key: string; list: (HotelDestination & { suppliers: string[] })[] } | null = null;

async function destinationIndex(ctx: AppContext) {
  const suppliers = ctx.hotels.configured();
  if (!suppliers.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'No hotel supplier is connected yet. Hotels are unavailable.');
  const key = suppliers.map((s) => s.code).join(',');
  if (destCache && destCache.key === key && Date.now() - destCache.at < 3600_000) return destCache.list;
  const byCode = new Map<string, HotelDestination & { suppliers: string[] }>();
  for (const s of suppliers) {
    try {
      for (const d of await s.destinations()) {
        const e = byCode.get(d.code);
        if (e) {
          e.hotels += d.hotels;
          e.suppliers.push(s.code);
        } else byCode.set(d.code, { code: d.code, name: d.name, country: d.country, countryName: countryName(d.country), hotels: d.hotels, suppliers: [s.code] });
      }
    } catch (e) {
      logger.warn({ err: e, supplier: s.code }, 'Could not load destinations from a hotel supplier');
    }
  }
  // Nepal first, then by name.
  const list = [...byCode.values()].sort((a, b) => (a.country === b.country ? a.name.localeCompare(b.name) : a.country === 'NP' ? -1 : b.country === 'NP' ? 1 : a.name.localeCompare(b.name)));
  destCache = { at: Date.now(), key, list };
  return list;
}

/** Where hotels can be searched (cached for an hour). */
export async function hotelDestinations(ctx: AppContext): Promise<HotelDestination[]> {
  return (await destinationIndex(ctx)).map(({ suppliers: _s, ...d }) => d);
}

/** Tests: forget the cached destinations. */
export const resetHotelDestinations = () => (destCache = null);

// ---------------------------------------------------------------- search

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the form YYYY-MM-DD');
const roomSchema = z
  .object({
    adults: z.coerce.number().int().min(1).max(MAX_ROOM_ADULTS),
    childAges: z.array(z.coerce.number().int().min(0).max(MAX_CHILD_AGE)).max(MAX_ROOM_CHILDREN).default([]),
  })
  .strict();
export const hotelSearchSchema = z
  .object({
    destination: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/, 'Choose a destination'),
    checkIn: DATE,
    checkOut: DATE,
    rooms: z.array(roomSchema).min(1).max(MAX_HOTEL_ROOMS),
  })
  .strict();

function checkStay(q: HotelSearchRequest) {
  const today = nepalToday();
  if (q.checkIn < today) throw new AppError('VALIDATION_ERROR', 'The check-in date is in the past.');
  if (daysBetween(today, q.checkIn) > HOTEL_MAX_DAYS_AHEAD) throw new AppError('VALIDATION_ERROR', `Hotels can be booked up to ${HOTEL_MAX_DAYS_AHEAD} days ahead.`);
  const nights = hotelNights(q.checkIn, q.checkOut);
  if (nights < 1) throw new AppError('VALIDATION_ERROR', 'The check-out date must be after the check-in date.');
  if (nights > HOTEL_MAX_NIGHTS) throw new AppError('VALIDATION_ERROR', `A stay can be at most ${HOTEL_MAX_NIGHTS} nights.`);
  return nights;
}

async function rulesBasis(owner: Owner, supplierCode: string): Promise<PricingBasis> {
  return {
    channel: owner.channel,
    agencyId: owner.agencyId,
    pricedAt: new Date().toISOString(),
    rules: await loadRulesFor({ productType: 'HOTEL', channel: owner.channel, agencyId: owner.agencyId, supplierCode }),
    agencyMarkup: await markupSetFor(owner, 'HOTEL'),
  };
}

type Rate = { applied: number; rateId: string } | null;

/** One exchange rate per currency for a request. */
class Rates {
  private m = new Map<string, Rate>();
  async get(currency: string): Promise<Rate> {
    if (currency === 'NPR') return null;
    if (!this.m.has(currency)) {
      const { row, applied } = await quotingRate(currency);
      this.m.set(currency, { applied, rateId: row.id });
    }
    return this.m.get(currency)!;
  }
}

/** A rate in rupees per room, priced with the rules (and, for an agency, its own markup per room). */
function priceRate(rate: Pick<SupplierRate, 'roomTotals' | 'currency' | 'total'>, nights: number, destination: string, basis: PricingBasis, fx: number | null, supplierCode: string): PricedResult {
  const npr = (v: number) => (fx === null ? r2(v) : r2(v * fx));
  const priced = priceBusSeats(
    rate.roomTotals.map(npr),
    {
      rules: basis.rules,
      context: { productType: 'HOTEL', channel: basis.channel, agencyId: basis.agencyId, supplierCode, origin: null, destination, at: new Date(basis.pricedAt) },
      unitLabel: (fare) => `Room, ${nights} night${nights === 1 ? '' : 's'} (hotel supplier)${rate.currency === 'NPR' ? '' : `, ${rate.currency} at the booked rate`} = NPR ${fare}`,
    },
  );
  return applyAgencyMarkup(priced, basis.agencyMarkup, null, destination);
}

type StoredRate = Omit<SupplierRate, 'expiresAt' | 'cancellation'> & { expiresAt: string; cancellation: { from: string; amount: number }[] };
const storeRate = (r: SupplierRate): StoredRate => ({ ...r, expiresAt: r.expiresAt.toISOString(), cancellation: r.cancellation.map((c) => ({ from: c.from.toISOString(), amount: c.amount })) });

/**
 * The cancellation policy in rupees at `fx`, and in words. Our service fee is never refunded (as for every product).
 * `retainedFee`: the fee kept on a cancellation, to state it.
 */
export function cancellationPolicy(refundable: boolean, charges: { from: string; amount: number }[], fx: number | null, total: number, checkIn: string): HotelCancellationPolicy {
  const npr = (v: number) => (fx === null ? r2(v) : r2(v * fx));
  const sorted = [...charges].sort((a, b) => a.from.localeCompare(b.from));
  const now = Date.now();
  const firstCharge = sorted.find((c) => c.amount > 0);
  const free = refundable && (!firstCharge || Date.parse(firstCharge.from) > now);
  const freeUntil = !refundable ? null : firstCharge ? (Date.parse(firstCharge.from) > now ? firstCharge.from : null) : `${checkIn}T00:00:00.000Z`;
  const summary: string[] = [];
  if (!refundable) summary.push('Non-refundable: if you cancel or don’t arrive, nothing is refunded.');
  else {
    if (free && freeUntil) summary.push(`Free cancellation until ${nepalWhen(freeUntil)}.`);
    for (const c of sorted) {
      if (c.amount <= 0) continue;
      const all = c.amount >= total - 0.009;
      summary.push(`${Date.parse(c.from) > now ? `From ${nepalWhen(c.from)}` : 'Now'}: ${all ? 'the whole stay is charged' : `the hotel charges ${nprText(npr(c.amount))}`} if you cancel.`);
    }
    summary.push('No-shows are charged the whole stay.');
  }
  summary.push('Our service fee is not refunded.');
  return { refundable, freeUntil: free ? freeUntil : null, charges: sorted.map((c) => ({ from: c.from, amount: npr(c.amount) })), summary };
}

function rateView(offerId: string, rate: SupplierRate | StoredRate, priced: PricedResult, nights: number, basis: PricingBasis, fx: number | null, checkIn: string, expiresAt: Date): HotelRateView {
  const charges = rate.cancellation.map((c) => ({ from: typeof c.from === 'string' ? c.from : c.from.toISOString(), amount: c.amount }));
  const price = priced.totals.sellingPrice;
  return {
    offerId,
    roomName: rate.roomName,
    beds: rate.beds,
    board: rate.board,
    boardLabel: BOARD_LABELS[rate.board],
    refundable: rate.refundable,
    cancellation: cancellationPolicy(rate.refundable, charges, fx, rate.total, checkIn),
    price,
    pricePerNight: r2(price / nights),
    breakdown: priced.breakdown,
    roomsLeft: rate.roomsLeft,
    payAtHotel: rate.payAtHotel,
    ...(basis.channel === 'B2B'
      ? { agencyCommission: priced.totals.agencyCommission, agencyMarkup: priced.agencyMarkup ?? 0, customerPrice: r2(price + (priced.agencyMarkup ?? 0)) }
      : {}),
    expiresAt: expiresAt.toISOString(),
  };
}

function detailsView(supplier: IHotelSupplier | undefined, supplierCode: string, h: SupplierHotelContent): HotelDetailsView {
  return {
    hotelId: hotelKey(supplierCode, h.hotelId),
    supplier: supplierCode,
    testInventory: isTest(supplier),
    name: h.name,
    stars: h.stars,
    description: h.description,
    address: h.address,
    area: h.area,
    city: h.city,
    country: h.country,
    phone: h.phone,
    location: h.location,
    photos: h.photos,
    amenities: h.amenities,
    guestRating: h.guestRating,
    checkInFrom: h.checkInFrom,
    checkOutUntil: h.checkOutUntil,
    policies: h.policies,
  };
}

/** Hotels with a room for these dates and guests, cheapest first; each with the price of its cheapest rate. */
export async function searchHotels(ctx: AppContext, q: HotelSearchRequest, owner: Owner): Promise<HotelSearchResponse> {
  const nights = checkStay(q);
  const index = await destinationIndex(ctx);
  const dest = index.find((d) => d.code === q.destination) ?? null;
  if (!dest) throw new AppError('VALIDATION_ERROR', 'Choose a destination from the list.');
  const suppliers = ctx.hotels.configured().filter((s) => dest.suppliers.includes(s.code));
  const rates = new Rates();
  const hotels: HotelSummaryView[] = [];
  const providerErrors: HotelSearchResponse['providerErrors'] = [];
  let fxError: AppError | null = null;
  await Promise.all(
    suppliers.map(async (s) => {
      try {
        const basis = await rulesBasis(owner, s.code);
        const res = await s.search({ destination: q.destination, checkIn: q.checkIn, checkOut: q.checkOut, rooms: q.rooms, nationality: 'NP' });
        for (const a of res.hotels) {
          let best: { price: number; rate: SupplierRate; priced: PricedResult } | null = null;
          for (const rate of a.rates) {
            try {
              const fx = await rates.get(rate.currency);
              const priced = priceRate(rate, nights, q.destination, basis, fx?.applied ?? null, s.code);
              if (!best || priced.totals.sellingPrice < best.price) best = { price: priced.totals.sellingPrice, rate, priced };
            } catch (e) {
              if (isAppError(e) && e.code === 'FX_RATE_UNAVAILABLE') fxError = e;
              else logger.warn({ err: e, supplier: s.code }, 'Hotel rate could not be priced; dropped');
            }
          }
          if (!best) continue;
          hotels.push({
            hotelId: hotelKey(s.code, a.hotel.hotelId),
            supplier: s.code,
            testInventory: isTest(s),
            name: a.hotel.name,
            stars: a.hotel.stars,
            area: a.hotel.area,
            city: a.hotel.city,
            country: a.hotel.country,
            photo: a.hotel.photos[0]?.url ?? null,
            amenities: a.hotel.amenities.slice(0, 6),
            guestRating: a.hotel.guestRating,
            priceFrom: best.price,
            priceFromBoard: best.rate.board,
            freeCancellation: a.rates.some((r) => r.refundable),
            boards: [...new Set(a.rates.map((r) => r.board))],
            ...(owner.channel === 'B2B' ? { agencyCommission: best.priced.totals.agencyCommission } : {}),
          });
        }
      } catch (e) {
        const code = isAppError(e) ? e.code : 'INTERNAL_ERROR';
        if (!isAppError(e)) logger.error({ err: e, supplier: s.code }, 'Hotel search failed');
        providerErrors.push({ provider: s.code, code, message: isAppError(e) ? e.message : 'Unexpected error' });
      }
    }),
  );
  if (!hotels.length && fxError) throw fxError;
  if (suppliers.length && providerErrors.length === suppliers.length) throw new AppError(providerErrors[0].code as never, providerErrors[0].message);
  hotels.sort((a, b) => a.priceFrom - b.priceFrom);
  // Old rates are of no use: clear them now and then.
  if (Math.random() < 0.05) await db().delete(schema.hotelOffers).where(lt(schema.hotelOffers.expiresAt, new Date(Date.now() - 86_400_000)));
  const { suppliers: _s, ...destination } = dest;
  return { query: q, nights, destination, hotels, providerErrors };
}

function openSupplier(ctx: AppContext, code: string) {
  if (!ctx.hotels.isEnabled(code)) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This hotel supplier is not taking new bookings right now. Please search again.');
  const s = ctx.hotels.get(code);
  if (!s.isConfigured()) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This hotel supplier is not taking new bookings right now. Please search again.');
  return s;
}

/** A hotel's content and its rates for the stay; each rate is stored so it can be booked by its id. */
export async function hotelRates(ctx: AppContext, key: string, q: HotelSearchRequest, owner: Owner): Promise<HotelRatesResponse> {
  const nights = checkStay(q);
  const { supplier: code, hotelId } = parseHotelKey(key);
  if (!ctx.hotels.all().some((s) => s.code === code)) throw new AppError('NOT_FOUND', 'Hotel not found');
  const s = openSupplier(ctx, code);
  const res = await s.search({ destination: q.destination, checkIn: q.checkIn, checkOut: q.checkOut, rooms: q.rooms, nationality: 'NP', hotelIds: [hotelId] });
  const found = res.hotels.find((h) => h.hotel.hotelId === hotelId);
  const content = found?.hotel ?? (await s.hotel(hotelId));
  if (!content) throw new AppError('NOT_FOUND', 'Hotel not found');
  const basis = await rulesBasis(owner, s.code);
  const rates = new Rates();
  const ttl = Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000;
  const views: HotelRateView[] = [];
  let fxError: AppError | null = null;
  for (const rate of found?.rates ?? []) {
    let fx: Rate;
    try {
      fx = await rates.get(rate.currency);
    } catch (e) {
      if (isAppError(e) && e.code === 'FX_RATE_UNAVAILABLE') {
        fxError = e;
        continue;
      }
      throw e;
    }
    const priced = priceRate(rate, nights, q.destination, basis, fx?.applied ?? null, s.code);
    const expiresAt = new Date(Math.min(rate.expiresAt.getTime(), ttl));
    const [row] = await db()
      .insert(schema.hotelOffers)
      .values({ supplier: s.code, supplierHotelId: hotelId, channel: owner.channel, agencyId: owner.agencyId, query: q, hotel: content, rate: storeRate(rate), view: {}, pricing: basis, fx: fxOf(rate, fx), expiresAt })
      .returning({ id: schema.hotelOffers.id });
    const view = rateView(row.id, rate, priced, nights, basis, fx?.applied ?? null, q.checkIn, expiresAt);
    await db().update(schema.hotelOffers).set({ view }).where(eq(schema.hotelOffers.id, row.id));
    views.push(view);
  }
  if (!views.length && fxError) throw fxError;
  views.sort((a, b) => a.price - b.price);
  return { hotel: detailsView(s, s.code, content), query: q, nights, rates: views };
}

const fxOf = (rate: Pick<SupplierRate, 'currency' | 'total'>, fx: Rate): FxSnapshot | null => (fx ? { currency: rate.currency as FxCurrency, supplierAmount: rate.total, appliedRate: fx.applied, rateId: fx.rateId } : null);

type OfferRow = typeof schema.hotelOffers.$inferSelect;

async function storedOffer(offerId: string, owner: Owner): Promise<OfferRow> {
  const [row] = /^[0-9a-f-]{36}$/i.test(offerId) ? await db().select().from(schema.hotelOffers).where(eq(schema.hotelOffers.id, offerId)) : [];
  if (!row) throw new AppError('OFFER_EXPIRED', 'This room rate is no longer available. Please search again.');
  if (row.expiresAt.getTime() < Date.now()) throw new AppError('OFFER_EXPIRED', 'Prices may have changed since you searched. Please search again.');
  // Offers belong to the channel and agency they were shown to: another can't open, check or book them.
  if (row.channel !== owner.channel || (row.agencyId ?? null) !== owner.agencyId) throw new AppError('OFFER_EXPIRED', 'This room rate is no longer available. Please search again.');
  return row;
}

/** Rules for a booking: the ones the rate was shown with when the same channel (and agency) books it, else today's. */
async function basisFor(row: OfferRow, owner: Owner): Promise<PricingBasis> {
  const shown = row.pricing as PricingBasis;
  if (shown.channel === owner.channel && shown.agencyId === owner.agencyId) return shown;
  return rulesBasis(owner, row.supplier);
}

const stayOf = (row: OfferRow) => {
  const q = row.query as HotelSearchRequest;
  return { q, nights: hotelNights(q.checkIn, q.checkOut) };
};

/**
 * The rate check before booking: ask the supplier for the rate as it stands now and price it with the same rules and
 * exchange rate as shown. The stored rate is updated, so booking it charges exactly what this returns.
 */
export async function checkHotelRate(ctx: AppContext, offerId: string, owner: Owner): Promise<HotelRateCheck> {
  const row = await storedOffer(offerId, owner);
  const s = openSupplier(ctx, row.supplier);
  const before = row.view as HotelRateView;
  const { q, nights } = stayOf(row);
  const fresh = await recheck(ctx, s, row, owner);
  return { hotel: detailsView(s, row.supplier, row.hotel as SupplierHotelContent), query: q, nights, rate: fresh.view, priceChanged: fresh.view.price !== before.price, previousPrice: before.price };
}

async function recheck(ctx: AppContext, s: IHotelSupplier, row: OfferRow, owner: Owner) {
  const old = row.rate as StoredRate;
  const res = await s.checkRate(old.rateKey);
  if (res.status === 'GONE') throw new AppError('ROOM_UNAVAILABLE', `${res.message} Please choose another room.`);
  if (res.rate.currency !== old.currency || res.rate.roomTotals.length !== old.roomTotals.length) throw new AppError('ROOM_UNAVAILABLE', 'The hotel changed this rate. Please search again.');
  const { q, nights } = stayOf(row);
  const fxSnap = row.fx as FxSnapshot | null;
  const fx = fxSnap?.appliedRate ?? null;
  const basis = await basisFor(row, owner);
  const priced = priceRate(res.rate, nights, q.destination, basis, fx, s.code);
  const expiresAt = new Date(Math.min(res.rate.expiresAt.getTime(), Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000));
  const view = rateView(row.id, res.rate, priced, nights, basis, fx, q.checkIn, expiresAt);
  const stored = storeRate(res.rate);
  const nextFx = fxSnap && { ...fxSnap, supplierAmount: res.rate.total };
  await db().update(schema.hotelOffers).set({ rate: stored, view, pricing: basis, fx: nextFx, expiresAt }).where(eq(schema.hotelOffers.id, row.id));
  return { view, rate: res.rate, priced, basis, fx: nextFx, changed: Math.abs(res.rate.total - old.total) > 0.009 };
}

// ---------------------------------------------------------------- booking

const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
export const hotelBookingSchema = z
  .object({
    offerId: z.string().uuid(),
    rooms: z
      .array(
        z
          .object({
            leadGuest: z
              .object({
                title: z.string().trim(),
                firstName: z.string().trim().min(1, 'First name is required').max(40).regex(NAME, 'Use English letters only'),
                lastName: z.string().trim().min(1, 'Last name is required').max(40).regex(NAME, 'Use English letters only'),
              })
              .strict(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_HOTEL_ROOMS),
    /** The lead guest's nationality (rates can depend on it). */
    nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code').default('NP'),
    specialRequests: z.string().trim().max(500).nullish(),
    contact: contactSchema,
    couponCode: z.string().trim().toUpperCase().max(24).nullish(),
  })
  .strict();
export type HotelBookingIn = z.infer<typeof hotelBookingSchema>;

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

const target = (owner: BookingOwner, supplier: string, destination: string): CouponTarget => ({ productType: 'HOTEL', channel: owner.channel, supplierCode: supplier, origin: null, destination });

/** Price for the checkout's coupon preview: what `createHotelBooking` would charge before a coupon. */
export async function priceHotelSelection(ctx: AppContext, offerId: string, owner: BookingOwner) {
  const row = await storedOffer(offerId, ownerOf(owner));
  const { q, nights } = stayOf(row);
  const basis = await basisFor(row, ownerOf(owner));
  const priced = priceRate(row.rate as StoredRate, nights, q.destination, basis, (row.fx as FxSnapshot | null)?.appliedRate ?? null, row.supplier);
  void ctx;
  return { priced, target: target(owner, row.supplier, q.destination), currency: 'NPR' };
}

export interface CreateHotelBookingInput extends Omit<HotelBookingIn, 'couponCode' | 'nationality'> {
  nationality?: string;
  idempotencyKey: string;
  owner: BookingOwner;
  couponCode?: string | null;
}

function validateGuests(input: CreateHotelBookingInput, q: HotelSearchRequest) {
  if (input.rooms.length !== q.rooms.length) throw new AppError('VALIDATION_ERROR', `Give a lead guest for each of the ${q.rooms.length} room(s).`);
  const issues: { path: string; message: string }[] = [];
  const seen = new Set<string>();
  input.rooms.forEach((r, i) => {
    const g = r.leadGuest;
    if (!(TITLES.ADULT as readonly string[]).includes(g.title)) issues.push({ path: `rooms.${i}.leadGuest.title`, message: `Room ${i + 1}: title must be one of ${TITLES.ADULT.join(', ')}` });
    const k = `${g.firstName.toLowerCase()}|${g.lastName.toLowerCase()}`;
    if (seen.has(k)) issues.push({ path: `rooms.${i}.leadGuest.firstName`, message: `Room ${i + 1}: each room needs a different lead guest` });
    seen.add(k);
  });
  if (issues.length) throw new AppError('VALIDATION_ERROR', issues[0].message, { issues });
}

/**
 * Create a hotel booking from a stored rate. The rate is checked with the supplier once more; if its price moved, the
 * stored rate is updated and FARE_CHANGED returned so the customer can accept the new price (booking again books it).
 * Nothing is booked with the supplier until payment. The price is never taken from the browser.
 */
export async function createHotelBooking(ctx: AppContext, input: CreateHotelBookingInput, actor: Actor): Promise<BookingRow> {
  const existing = await findByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;
  const row = await storedOffer(input.offerId, ownerOf(input.owner));
  const s = openSupplier(ctx, row.supplier);
  const { q, nights } = stayOf(row);
  checkStay(q);
  validateGuests(input, q);
  const owner = input.owner;
  const before = row.view as HotelRateView;

  // The same hotel and dates already booked by this contact and not yet confirmed (a double submit): don't book it twice.
  const [dup] = await db()
    .select({ ref: schema.bookings.reference })
    .from(schema.bookings)
    .innerJoin(H, eq(H.bookingId, schema.bookings.id))
    .where(and(eq(schema.bookings.contactEmail, input.contact.email), eq(H.supplier, row.supplier), eq(H.supplierHotelId, row.supplierHotelId), eq(H.checkIn, q.checkIn), inArray(schema.bookings.status, ['PASSENGER_DETAILS_SUBMITTED', ...PRODUCT_LIFECYCLES.HOTEL.activeStatuses])))
    .limit(1);
  if (dup) throw new AppError('CONFLICT', `You already have an active booking ${dup.ref} at this hotel for these dates.`, { reference: dup.ref });

  const fresh = await recheck(ctx, s, row, ownerOf(owner));
  if (fresh.view.price !== before.price) {
    throw new AppError('FARE_CHANGED', 'The hotel has changed the price of this room.', { previousTotal: before.price, newTotal: fresh.view.price, offerId: row.id });
  }
  const content = row.hotel as SupplierHotelContent;
  const rate = fresh.rate;
  const userId = owner.channel === 'B2C' ? (owner.userId ?? null) : null;
  const nationality = input.nationality ?? 'NP';
  try {
    const booking = await db().transaction(async (tx) => {
      let held: HeldCoupon | null = null;
      let priced = fresh.priced;
      if (input.couponCode) {
        held = await holdCoupon(tx, input.couponCode, target(owner, row.supplier, q.destination), priced, { userId, email: input.contact.email });
        priced = held.priced;
      }
      const b = await insertBookingHeader(
        tx,
        {
          productType: 'HOTEL',
          owner,
          idempotencyKey: input.idempotencyKey,
          provider: row.supplier,
          nationality,
          adults: q.rooms.reduce((n, r) => n + r.adults, 0),
          children: q.rooms.reduce((n, r) => n + r.childAges.length, 0),
          contactName: input.contact.name,
          contactEmail: input.contact.email,
          contactPhone: input.contact.phone,
          currency: 'NPR',
          ...moneyColumns(priced),
          holdExpiresAt: new Date(Date.now() + ctx.env.HOTEL_PAYMENT_MINUTES * 60_000),
          ...bookingFxColumns(fresh.fx),
          ...couponColumns(held),
        },
        actor,
      );
      if (held) await recordRedemption(tx, held, b.id);
      await recordQuote(tx, { bookingId: b.id, reason: 'BOOKING', currency: 'NPR', priced, basis: fresh.basis, coupon: held, fx: fresh.fx });
      for (const [i, r] of input.rooms.entries()) {
        const g = r.leadGuest;
        await tx.insert(schema.bookingPassengers).values({
          bookingId: b.id,
          position: i,
          paxType: 'ADULT',
          title: g.title,
          firstName: g.firstName.toUpperCase(),
          lastName: g.lastName.toUpperCase(),
          gender: g.title === 'Mr' ? 'MALE' : 'FEMALE',
          nationality,
        });
      }
      await tx.insert(H).values({
        bookingId: b.id,
        supplier: row.supplier,
        supplierHotelId: row.supplierHotelId,
        hotelName: content.name.slice(0, 200),
        stars: Math.max(0, Math.min(5, Math.round(content.stars))),
        address: content.address.slice(0, 300),
        city: content.city.slice(0, 120),
        country: content.country.slice(0, 2),
        destination: q.destination,
        phone: content.phone?.slice(0, 40) ?? null,
        photo: content.photos[0]?.url ?? null,
        checkIn: q.checkIn,
        checkOut: q.checkOut,
        nights,
        checkInFrom: content.checkInFrom.slice(0, 5),
        checkOutUntil: content.checkOutUntil.slice(0, 5),
        roomName: rate.roomName.slice(0, 120),
        beds: rate.beds?.slice(0, 120) ?? null,
        board: rate.board,
        rateKey: rate.rateKey,
        refundable: rate.refundable,
        rooms: q.rooms.map((o, i) => ({ adults: o.adults, childAges: o.childAges, leadGuest: { title: input.rooms[i].leadGuest.title, firstName: input.rooms[i].leadGuest.firstName.toUpperCase(), lastName: input.rooms[i].leadGuest.lastName.toUpperCase() } })),
        cancellation: rate.cancellation.map((c) => ({ from: c.from.toISOString(), amount: c.amount })),
        payAtHotel: rate.payAtHotel,
        specialRequests: input.specialRequests || null,
        nationality,
        supplierCurrency: rate.currency,
        supplierTotal: rate.total,
        testInventory: isTest(s),
        hotelSnapshot: content,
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

async function stayRow(bookingId: string, d: Tx | ReturnType<typeof db> = db()) {
  const [h] = await d.select().from(H).where(eq(H.bookingId, bookingId));
  if (!h) throw new AppError('NOT_FOUND', 'Hotel details missing for this booking');
  return h;
}

async function lookup(s: IHotelSupplier, b: BookingRow): Promise<SupplierHotelBookingResult | null> {
  try {
    const h = await stayRow(b.id);
    if (h.supplierBookingId) return await s.getBooking(h.supplierBookingId);
    return s.capabilities.bookingLookup ? await s.findBooking(b.providerTransactionId) : null;
  } catch (e) {
    logger.warn({ err: e, bookingId: b.id }, 'Hotel booking lookup failed');
    return null;
  }
}

const pending = (bookingId: string, message: string) => db().update(schema.bookings).set({ lastError: message.slice(0, 500), updatedAt: new Date() }).where(eq(schema.bookings.id, bookingId));

/**
 * Book a paid stay with the supplier (the hotel "ticket issue"). Only the caller that wins the claim asks the supplier;
 * a retry after a failure looks the booking up first; an unclear answer is looked up by our reference, never repeated.
 */
export async function confirmHotelBooking(ctx: AppContext, bookingId: string, actor: Actor): Promise<void> {
  const b = await getBookingById(bookingId);
  const s = ctx.hotels.get(b.provider);
  if (b.status === 'TICKETING_FAILED') {
    const looked = await lookup(s, b);
    if (looked?.status === 'CONFIRMED') return recordConfirmed(bookingId, looked, 'TICKETING_FAILED', actor);
  }
  await claimIssuance(b, actor);
  const h = await stayRow(bookingId);
  const rooms = h.rooms as { adults: number; childAges: number[]; leadGuest: { title: string; firstName: string; lastName: string } }[];
  const [first, ...rest] = b.contactName.trim().split(/\s+/);
  let res: SupplierHotelBookingResult;
  try {
    res = await s.book({
      bookingId,
      rateKey: h.rateKey,
      reference: b.providerTransactionId,
      holder: { firstName: rooms[0]?.leadGuest.firstName ?? first, lastName: rooms[0]?.leadGuest.lastName ?? (rest.join(' ') || first), email: b.contactEmail, phone: b.contactPhone, nationality: h.nationality },
      rooms,
      specialRequests: h.specialRequests,
      expectedTotal: h.supplierTotal,
      currency: h.supplierCurrency,
    });
  } catch (e) {
    // No clear answer: the stay may have been booked. Look for it by our reference; never book it twice.
    const found = s.capabilities.bookingLookup ? await s.findBooking(b.providerTransactionId).catch(() => null) : null;
    if (!found) {
      logger.warn({ err: e, bookingId }, 'Hotel booking gave no clear answer');
      await pending(bookingId, isAppError(e) ? e.message : 'No answer from the hotel supplier');
      return;
    }
    res = found;
  }
  await applyResult(bookingId, res, actor);
}

async function applyResult(bookingId: string, res: SupplierHotelBookingResult, actor: Actor) {
  if (res.status === 'CONFIRMED') return recordConfirmed(bookingId, res, 'TICKET_ISSUANCE_PENDING', actor);
  if (res.status === 'FAILED' || res.status === 'PRICE_CHANGED' || res.status === 'CANCELLED') {
    const msg = res.status === 'PRICE_CHANGED' ? `The hotel’s price changed after payment${res.total !== null ? ` (now ${res.currency} ${res.total})` : ''}` : (res.message ?? 'The hotel supplier refused the booking');
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, msg, { lastError: msg.slice(0, 500) });
    return;
  }
  // PENDING (on request): not confirmed yet. Reconciliation looks again.
  if (res.bookingId) await db().update(H).set({ supplierBookingId: res.bookingId.slice(0, 80), updatedAt: new Date() }).where(eq(H.bookingId, bookingId));
  await pending(bookingId, res.message ?? 'Awaiting the hotel’s confirmation');
}

async function recordConfirmed(bookingId: string, res: SupplierHotelBookingResult, from: 'TICKET_ISSUANCE_PENDING' | 'TICKETING_FAILED', actor: Actor) {
  const h = await stayRow(bookingId);
  const at = new Date();
  const ref = res.hotelConfirmation ?? res.bookingId;
  try {
    await db().transaction(async (tx) => {
      await tx
        .update(H)
        .set({ supplierBookingId: res.bookingId?.slice(0, 80) ?? h.supplierBookingId, hotelConfirmation: res.hotelConfirmation?.slice(0, 80) ?? null, confirmedAt: at, updatedAt: at })
        .where(eq(H.bookingId, bookingId));
      const charged = res.total !== null && res.currency === h.supplierCurrency && Math.abs(res.total - h.supplierTotal) > 0.009 ? ` (supplier charged ${h.supplierCurrency} ${res.total}, booked at ${h.supplierTotal})` : '';
      await transition(tx, bookingId, from, 'TICKETED', actor, `Hotel confirmed${res.bookingId ? `, supplier booking ${res.bookingId}` : ''}${res.hotelConfirmation ? `, hotel confirmation ${res.hotelConfirmation}` : ''}${charged}`, {
        pnr: ref?.slice(0, 20) ?? null,
        lastError: null,
      });
    });
  } catch (e) {
    if (isAppError(e) && e.code === 'INVALID_STATE_TRANSITION') {
      logger.info({ bookingId }, 'Hotel confirmation already recorded');
      return;
    }
    throw e;
  }
  await syncBookingLedgerSafe(bookingId);
}

/** Resolve a booking stuck between payment and confirmation (reconciliation job): look the booking up. */
export async function reconcileHotelConfirmation(ctx: AppContext, bookingId: string, actor: Actor = { type: 'system' }): Promise<string> {
  const b = await getBookingById(bookingId);
  if (b.status === 'PAYMENT_SUCCESS') {
    await confirmHotelBooking(ctx, bookingId, actor);
    return (await getBookingById(bookingId)).status;
  }
  if (b.status !== 'TICKET_ISSUANCE_PENDING') return b.status;
  const looked = await lookup(ctx.hotels.get(b.provider), b);
  await db()
    .update(schema.bookings)
    .set({ reconcileAttempts: sql`${schema.bookings.reconcileAttempts} + 1` })
    .where(eq(schema.bookings.id, bookingId));
  if (looked && (looked.status === 'CONFIRMED' || looked.status === 'FAILED' || looked.status === 'CANCELLED')) await applyResult(bookingId, looked, actor);
  else if (b.reconcileAttempts + 1 >= ctx.env.TICKETING_MAX_LOOKUPS) {
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, 'The hotel supplier did not confirm the booking — manual check required', { lastError: 'UNCONFIRMED_ISSUANCE' });
  }
  return (await getBookingById(bookingId)).status;
}

// ---------------------------------------------------------------- cancellation

const NONE = { chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 };

/** The customer's refund for a supplier refund: what they paid, less our service fee and the hotel's charge. */
function customerRefund(b: BookingRow, h: typeof H.$inferSelect, supplierRefund: number) {
  const rate = b.fxRate ?? 1;
  const charge = r2(Math.max(0, h.supplierTotal - supplierRefund) * rate);
  const fee = retainedServiceFee(b);
  return { charge, fee, refund: Math.max(0, r2(b.totalAmount - fee - charge)) };
}

/** What cancelling a confirmed stay would do now: the supplier quotes its charge. */
export async function quoteHotelCancellation(ctx: AppContext, b: BookingRow): Promise<CancellationQuote> {
  const s = ctx.hotels.get(b.provider);
  const h = await stayRow(b.id);
  if (!s.capabilities.cancellation || !h.supplierBookingId) return { mode: 'REQUEST', reason: null, ...NONE };
  const q = await s.quoteCancellation(h.supplierBookingId);
  if (!q.allowed) return { mode: 'NONE', reason: q.reason, ...NONE };
  if (q.currency !== h.supplierCurrency) return { mode: 'REQUEST', reason: null, ...NONE };
  const { charge, fee, refund } = customerRefund(b, h, q.refund);
  return {
    mode: 'INSTANT',
    reason: charge <= 0 ? 'Free cancellation: the hotel keeps nothing.' : refund <= 0 ? 'The hotel keeps the whole amount: nothing will be refunded.' : 'The cancellation deadline has passed: the hotel keeps its cancellation charge.',
    chargePercent: null,
    operatorCharge: charge,
    serviceFee: fee,
    refundAmount: refund,
  };
}

/**
 * Cancel a hotel booking. Unpaid: cancelled at once (nothing is booked with the supplier). Confirmed: cancelled with
 * the supplier now, and the customer's refund (less the hotel's charge and our service fee) queued for Finance. Where
 * the supplier can't cancel online, or doesn't answer clearly, a request goes to Operations.
 */
export async function cancelHotelBooking(ctx: AppContext, reference: string, reason: string | null, actor: Actor): Promise<BookingRow> {
  const b = await getBookingByRef(reference);
  if (b.productType !== 'HOTEL') throw new AppError('VALIDATION_ERROR', 'Not a hotel booking');
  const status = b.status as BookingStatus;
  if (['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_FAILED'].includes(status)) {
    await transition(db(), b.id, status, 'CANCELLED', actor, reason ?? 'Cancelled before payment');
    return getBookingById(b.id);
  }
  if (status !== 'TICKETED') throw new AppError('INVALID_STATE_TRANSITION', `A booking that is "${status}" cannot be cancelled online. Please contact support.`);
  const s = ctx.hotels.get(b.provider);
  const h = await stayRow(b.id);
  const request = async (note: string) => {
    await db().transaction(async (tx) => {
      await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'REQUESTED', reason, requestedBy: actor.type, resolutionNote: null });
      await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? note);
    });
    return getBookingById(b.id);
  };
  if (!s.capabilities.cancellation || !h.supplierBookingId) return request('Cancellation requested');
  const q = await s.quoteCancellation(h.supplierBookingId);
  if (!q.allowed) throw new AppError('CONFLICT', q.reason);
  if (q.currency !== h.supplierCurrency) return request('Cancellation requested (refund to be checked by our team)');
  const res = await s.cancel(h.supplierBookingId);
  if (res.status === 'FAILED') throw new AppError('PROVIDER_REJECTED', res.message ?? 'The hotel could not cancel this booking. Please contact support.');
  if (res.status === 'PENDING') return request('Cancellation sent to the hotel; awaiting its confirmation');

  const { charge, fee, refund } = customerRefund(b, h, res.refund);
  await db().transaction(async (tx) => {
    const note = `Cancelled with the hotel supplier${res.cancellationReference ? ` (${res.cancellationReference})` : ''}: hotel charge ${h.supplierCurrency} ${res.charge} of ${h.supplierTotal} (NPR ${charge}), service fee NPR ${fee} kept, refund NPR ${refund}`;
    await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'APPROVED', reason, requestedBy: actor.type, resolutionNote: note, resolvedAt: new Date() });
    await tx.update(H).set({ cancellationReference: res.cancellationReference?.slice(0, 80) ?? null, supplierCharge: res.charge, supplierRefund: res.refund, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(H.bookingId, b.id));
    await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? 'Cancellation requested');
    await transition(tx, b.id, 'CANCELLATION_REQUESTED', 'CANCELLED', { type: 'system' }, note);
    if (refund > 0) {
      const [paid] = await tx.select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')));
      if (paid) await queueRefund(tx, { bookingId: b.id, payment: paid, amount: Math.min(refund, paid.verifiedAmount ?? paid.amount), reason: 'Hotel booking cancelled', actor: { type: 'system' }, from: 'CANCELLED' });
    }
  });
  await syncBookingLedgerSafe(b.id);
  return getBookingById(b.id);
}

// ---------------------------------------------------------------- views

export async function loadHotelDetails(b: Pick<BookingRow, 'id' | 'productType' | 'fxRate' | 'totalAmount'>): Promise<HotelBookingDetails | null> {
  if (b.productType !== 'HOTEL') return null;
  const [h] = await db().select().from(H).where(eq(H.bookingId, b.id));
  if (!h) return null;
  const rooms = h.rooms as { adults: number; childAges: number[]; leadGuest: { title: string; firstName: string; lastName: string } }[];
  return {
    supplier: h.supplier,
    testInventory: h.testInventory,
    hotelId: hotelKey(h.supplier, h.supplierHotelId),
    hotelName: h.hotelName,
    stars: h.stars,
    address: h.address,
    city: h.city,
    country: h.country,
    phone: h.phone,
    photo: h.photo,
    checkIn: h.checkIn,
    checkOut: h.checkOut,
    nights: h.nights,
    checkInFrom: h.checkInFrom,
    checkOutUntil: h.checkOutUntil,
    roomName: h.roomName,
    beds: h.beds,
    board: h.board as BoardType,
    boardLabel: BOARD_LABELS[h.board as BoardType] ?? h.board,
    rooms: rooms.map((r) => ({ adults: r.adults, childAges: r.childAges, leadGuest: `${r.leadGuest.title} ${r.leadGuest.firstName} ${r.leadGuest.lastName}` })),
    cancellation: cancellationPolicy(h.refundable, h.cancellation as { from: string; amount: number }[], b.fxRate, h.supplierTotal, h.checkIn),
    payAtHotel: (h.payAtHotel as HotelBookingDetails['payAtHotel']) ?? null,
    specialRequests: h.specialRequests,
    supplierReference: h.supplierBookingId,
    hotelConfirmation: h.hotelConfirmation,
    confirmedAt: h.confirmedAt?.toISOString() ?? null,
    cancelledAt: h.cancelledAt?.toISOString() ?? null,
  };
}

/** "Hotel name, City" for lists, by booking id. */
export async function hotelLabels(ids: string[]): Promise<Map<string, { label: string; checkIn: string }>> {
  if (!ids.length) return new Map();
  const rows = await db().select({ id: H.bookingId, name: H.hotelName, city: H.city, checkIn: H.checkIn }).from(H).where(inArray(H.bookingId, ids));
  return new Map(rows.map((r) => [r.id, { label: `${r.name}, ${r.city}`, checkIn: r.checkIn }]));
}

