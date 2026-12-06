import { and, asc, eq, gte, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  MAX_TOUR_TRAVELLERS,
  PRODUCT_LIFECYCLES,
  TOUR_CATEGORIES,
  TOUR_CATEGORY_LABELS,
  TOUR_CHILD_UNDER_AGE,
  TOUR_MAX_DAYS_AHEAD,
  addDays,
  daysBetween,
  retainedServiceFee,
  tourCancellationSummary,
  tourDurationLabel,
  type BookingStatus,
  type CancellationQuote,
  type TourBookingDetails,
  type TourCard,
  type TourCategory,
  type TourContent,
  type TourDepartureView,
  type TourDifficulty,
  type TourItineraryDay,
  type TourOperatorKind,
  type TourPackageView,
  type TourQuote,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError, isAppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { transition, type Actor } from '../../core/state-machine';
import type { ITourSupplier } from '../../integrations/tours/types';
import { applyAgencyMarkup, markupSetFor } from '../b2b/agency-markup.service';
import { findByIdempotencyKey, insertBookingHeader, queueRefund, type BookingOwner } from '../bookings/orchestrator';
import { getBookingById, getBookingByRef, type BookingRow } from '../bookings/booking-view';
import { TITLES, contactSchema } from '../bookings/passenger-validation';
import { publicList } from '../cms/cms-public';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';
import { priceBusSeats, type PricedResult } from '../pricing/engine';
import { couponColumns, holdCoupon, recordRedemption, type CouponTarget, type HeldCoupon } from '../pricing/coupons.service';
import { withDistribution } from '../distribution/distribution.service';
import { loadRulesFor, recordQuote, type PricingBasis } from '../pricing/pricing.service';
import { claimIssuance } from '../tickets/issuance-claim';

/**
 * Tours and activities (6.5). Packages and departures are YatraHyve's own inventory, managed in Operations (partner
 * operators' packages included: the operator's name is on the voucher). Places go through the tour supplier
 * (`ctx.tours`, today the own-inventory supplier `yatrahyve-tours`): held when the booking is made, confirmed straight
 * after payment while the departure has room, released if the booking isn't paid. Prices are per traveller in rupees,
 * priced with the pricing rules like any product. Marketing text and photos come from the CMS (`tour` entries).
 */

const P = schema.tourPackages;
const D = schema.tourDepartures;
const T = schema.bookingTours;
const r2 = (n: number) => Math.round(n * 100) / 100;

export type Owner = { channel: 'B2C'; agencyId: null } | { channel: 'B2B'; agencyId: string };
const ownerOf = (o: BookingOwner): Owner => (o.channel === 'B2B' ? { channel: 'B2B', agencyId: o.agencyId } : { channel: 'B2C', agencyId: null });

/** Today in Nepal (YYYY-MM-DD). */
export const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);

type PackageRow = typeof P.$inferSelect;
type DepartureRow = typeof D.$inferSelect;

/** The supplier selling a package's places (one today: our own inventory). */
function supplierOf(ctx: AppContext): ITourSupplier {
  const open = ctx.tours.configured();
  if (!open.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'Tours are not available right now.');
  return open[0];
}

/** Departures customers can book: open, from tomorrow (Nepal time), within the selling window. */
const bookableDate = (date: string) => {
  const today = nepalToday();
  return date > today && daysBetween(today, date) <= TOUR_MAX_DAYS_AHEAD;
};

// ---------------------------------------------------------------- CMS content

let contentCache: { at: number; map: Map<string, TourContent & { popularity: number }> } | null = null;

/** Published `tour` CMS entries by package code (cached for a minute). */
async function contentByCode(): Promise<Map<string, TourContent & { popularity: number }>> {
  if (contentCache && Date.now() - contentCache.at < 60_000) return contentCache.map;
  const map = new Map<string, TourContent & { popularity: number }>();
  try {
    for (const e of await publicList('tour', false)) {
      const d = e.data as Record<string, any>;
      const code = String(d.packageCode ?? '').toUpperCase();
      if (!code || map.has(code)) continue;
      const img = (i: any) => (i ? { url: String(i.url), srcset: String(i.srcset ?? ''), alt: String(i.alt ?? e.title) } : null);
      map.set(code, {
        description: d.description || null,
        body: d.body || null,
        highlights: Array.isArray(d.highlights) ? d.highlights.filter(Boolean) : [],
        image: img(d.image),
        gallery: (Array.isArray(d.gallery) ? d.gallery : []).filter((g: any) => g?.image).map((g: any) => ({ ...img(g.image)!, caption: String(g.caption ?? '') })),
        featured: Boolean(d.featured),
        seo: d.seo?.title || d.seo?.description ? { title: String(d.seo.title ?? ''), description: String(d.seo.description ?? '') } : null,
        popularity: Number(d.popularity ?? 0),
      });
    }
  } catch (e) {
    logger.warn({ err: e }, 'Tour content from the CMS could not be loaded');
  }
  contentCache = { at: Date.now(), map };
  return map;
}

/** Tests and the CMS: forget cached tour content. */
export const resetTourContent = () => (contentCache = null);

// ---------------------------------------------------------------- pricing

async function rulesBasis(owner: Owner, supplierCode: string): Promise<PricingBasis> {
  // 7.4: a distributor buys own inventory at its agreement's net rate instead of the B2B rules.
  return withDistribution(
    {
      channel: owner.channel,
      agencyId: owner.agencyId,
      pricedAt: new Date().toISOString(),
      rules: await loadRulesFor({ productType: 'TOUR', channel: owner.channel, agencyId: owner.agencyId, supplierCode }),
      agencyMarkup: await markupSetFor(owner, 'TOUR'),
    },
    'TOUR',
    supplierCode,
  );
}

type Unit = { kind: 'ADULT' | 'CHILD' | 'GUIDE'; fare: number };

/** Each traveller (and a private guide) priced like a seat with the rules; for an agency, its own markup per unit. */
function priceUnits(units: Unit[], basis: PricingBasis, supplierCode: string, pkg: Pick<PackageRow, 'title'>) {
  const names = new Map<number, Set<string>>();
  for (const u of units) names.set(u.fare, (names.get(u.fare) ?? new Set()).add(u.kind === 'ADULT' ? 'adult' : u.kind === 'CHILD' ? 'child' : 'private guide'));
  const priced = priceBusSeats(
    units.map((u) => u.fare),
    {
      rules: basis.rules,
      context: { productType: 'TOUR', channel: basis.channel, agencyId: basis.agencyId, supplierCode, origin: null, destination: null, at: new Date(basis.pricedAt) },
      unitLabel: (fare) => `${pkg.title.slice(0, 60)}: ${[...(names.get(fare) ?? [])].join(' / ')} = NPR ${fare}`,
    },
  );
  return applyAgencyMarkup(priced, basis.agencyMarkup, null, null);
}

/** The departure's prices for a party: the group price for every adult once the party is big enough. */
function unitsFor(dep: DepartureRow, pkg: PackageRow, party: { adults: number; children: number; guide: boolean }) {
  const groupPriceApplied = !!dep.groupMinSize && dep.groupAdultPrice !== null && party.adults + party.children >= dep.groupMinSize;
  const adult = groupPriceApplied ? dep.groupAdultPrice! : dep.adultPrice;
  const units: Unit[] = [
    ...Array.from({ length: party.adults }, () => ({ kind: 'ADULT' as const, fare: adult })),
    ...Array.from({ length: party.children }, () => ({ kind: 'CHILD' as const, fare: dep.childPrice ?? 0 })),
    ...(party.guide && pkg.guideAvailable && pkg.guidePrice ? [{ kind: 'GUIDE' as const, fare: pkg.guidePrice }] : []),
  ];
  const supplierTotal = r2(units.reduce((n, u) => n + u.fare, 0));
  return { units, adult, groupPriceApplied, supplierTotal };
}

/** One adult at the departure's price, for cards and departure lists. */
function adultFrom(dep: DepartureRow, pkg: PackageRow, basis: PricingBasis, supplierCode: string) {
  const p = priceUnits([{ kind: 'ADULT', fare: dep.adultPrice }], basis, supplierCode, pkg);
  return { price: p.perSeat[0], commission: p.totals.agencyCommission };
}

// ---------------------------------------------------------------- catalogue

const terms = (p: Pick<PackageRow, 'cancelFreeDays' | 'cancelChargePercent'>, date?: string) => ({
  freeDays: p.cancelFreeDays,
  chargePercent: p.cancelChargePercent,
  summary: tourCancellationSummary({ freeDays: p.cancelFreeDays, chargePercent: p.cancelChargePercent }, date),
});

async function publishedPackages(where?: SQL) {
  return db()
    .select()
    .from(P)
    .where(and(eq(P.status, 'PUBLISHED'), where))
    .orderBy(asc(P.title));
}

async function upcomingDepartures(packageIds: string[]) {
  if (!packageIds.length) return [];
  return db()
    .select()
    .from(D)
    .where(and(inArray(D.packageId, packageIds), gte(D.departureDate, nepalToday())))
    .orderBy(asc(D.departureDate), asc(D.startTime));
}

function departureView(dep: DepartureRow, pkg: PackageRow, left: number, basis: PricingBasis, supplierCode: string): TourDepartureView {
  const units = (fare: number | null) => (fare === null ? null : priceUnits([{ kind: 'ADULT', fare }], basis, supplierCode, pkg).perSeat[0]);
  const adult = adultFrom(dep, pkg, basis, supplierCode);
  return {
    id: dep.id,
    date: dep.departureDate,
    startTime: dep.startTime,
    endDate: addDays(dep.departureDate, pkg.durationDays - 1),
    placesLeft: left,
    capacity: dep.capacity,
    status: dep.status as TourDepartureView['status'],
    bookable: dep.status === 'OPEN' && bookableDate(dep.departureDate) && left > 0,
    adultPrice: adult.price,
    childPrice: units(dep.childPrice),
    groupMinSize: dep.groupMinSize,
    groupAdultPrice: units(dep.groupAdultPrice),
    ...(basis.channel === 'B2B' ? { agencyCommissionPerAdult: adult.commission } : {}),
  };
}

function card(pkg: PackageRow, deps: DepartureRow[], left: Map<string, number>, content: TourContent | undefined, basis: PricingBasis, supplierCode: string): TourCard {
  const open = deps.filter((d) => d.packageId === pkg.id && d.status === 'OPEN' && bookableDate(d.departureDate) && (left.get(d.id) ?? 0) > 0);
  const cheapest = open.reduce<DepartureRow | null>((m, d) => (!m || d.adultPrice < m.adultPrice ? d : m), null);
  const from = cheapest ? adultFrom(cheapest, pkg, basis, supplierCode) : null;
  return {
    code: pkg.code,
    slug: pkg.slug,
    title: pkg.title,
    category: pkg.category as TourCategory,
    categoryLabel: TOUR_CATEGORY_LABELS[pkg.category as TourCategory],
    destination: pkg.destination,
    region: pkg.region,
    durationLabel: tourDurationLabel(pkg),
    durationDays: pkg.durationDays,
    difficulty: (pkg.difficulty as TourDifficulty | null) ?? null,
    summary: content?.description || pkg.summary,
    operatorName: pkg.operatorName,
    image: content?.image ?? null,
    featured: content?.featured ?? false,
    fromPrice: from?.price ?? null,
    nextDeparture: open[0]?.departureDate ?? null,
    departures: open.length,
    sample: pkg.sample,
    ...(basis.channel === 'B2B' && from ? { agencyCommissionFrom: from.commission } : {}),
  };
}

export const tourListSchema = z
  .object({
    category: z.enum(TOUR_CATEGORIES).optional(),
    destination: z.string().trim().max(80).optional(),
    q: z.string().trim().max(80).optional(),
  })
  .strict();

/** Packages on sale, with their next open departure and from-price; filters for the browse page. */
export async function listTours(ctx: AppContext, f: z.infer<typeof tourListSchema>, owner: Owner) {
  const s = supplierOf(ctx);
  const all = await publishedPackages();
  const [deps, content, basis] = await Promise.all([upcomingDepartures(all.map((p) => p.id)), contentByCode(), rulesBasis(owner, s.code)]);
  const left = await s.placesLeft(deps.map((d) => d.id), owner.agencyId);
  const q = f.q?.toLowerCase();
  const cards = all
    .filter((p) => (!f.category || p.category === f.category) && (!f.destination || p.destination.toLowerCase() === f.destination.toLowerCase()))
    .filter((p) => !q || `${p.title} ${p.destination} ${p.region ?? ''} ${p.summary}`.toLowerCase().includes(q))
    .map((p) => card(p, deps, left, content.get(p.code), basis, s.code))
    // Bookable first, then by the next departure.
    .sort((a, b) => Number(b.fromPrice !== null) - Number(a.fromPrice !== null) || (a.nextDeparture ?? '9').localeCompare(b.nextDeparture ?? '9') || a.title.localeCompare(b.title));
  return {
    tours: cards,
    destinations: [...new Set(all.map((p) => p.destination))].sort(),
    categories: TOUR_CATEGORIES.filter((c) => all.some((p) => p.category === c)).map((c) => ({ code: c, label: TOUR_CATEGORY_LABELS[c] })),
  };
}

/** The homepage's featured packages: CMS entries marked featured, most popular first, that can be booked. */
export async function featuredTours(ctx: AppContext, limit = 6): Promise<TourCard[]> {
  const content = await contentByCode();
  const codes = [...content.entries()].filter(([, c]) => c.featured).map(([code]) => code);
  if (!codes.length || !ctx.tours.configured().length) return [];
  const s = supplierOf(ctx);
  const pkgs = await publishedPackages(inArray(P.code, codes));
  const deps = await upcomingDepartures(pkgs.map((p) => p.id));
  const left = await s.placesLeft(deps.map((d) => d.id));
  const basis = await rulesBasis({ channel: 'B2C', agencyId: null }, s.code);
  return pkgs
    .map((p) => card(p, deps, left, content.get(p.code), basis, s.code))
    .filter((c) => c.fromPrice !== null)
    .sort((a, b) => (content.get(b.code)?.popularity ?? 0) - (content.get(a.code)?.popularity ?? 0) || a.title.localeCompare(b.title))
    .slice(0, limit);
}

/** A package's page: itinerary, inclusions, terms, CMS content and every upcoming departure with places left. */
export async function tourBySlug(ctx: AppContext, slug: string, owner: Owner): Promise<TourPackageView> {
  const s = supplierOf(ctx);
  const [pkg] = /^[a-z0-9-]{1,120}$/.test(slug) ? await publishedPackages(eq(P.slug, slug)) : [];
  if (!pkg) throw new AppError('NOT_FOUND', 'Tour not found');
  const [deps, content, basis] = await Promise.all([upcomingDepartures([pkg.id]), contentByCode(), rulesBasis(owner, s.code)]);
  const shown = deps.filter((d) => d.status !== 'CANCELLED');
  const left = await s.placesLeft(shown.map((d) => d.id), owner.agencyId);
  const c = content.get(pkg.code) ?? null;
  return {
    ...card(pkg, shown, left, c ?? undefined, basis, s.code),
    operatorKind: pkg.operatorKind as TourOperatorKind,
    meetingPoint: pkg.meetingPoint,
    startTime: pkg.startTime,
    minAge: pkg.minAge,
    maxTravellers: pkg.maxTravellers,
    itinerary: pkg.itinerary as TourItineraryDay[],
    inclusions: pkg.inclusions as string[],
    exclusions: pkg.exclusions as string[],
    guide: { available: pkg.guideAvailable && !!pkg.guidePrice, price: pkg.guideAvailable && pkg.guidePrice ? priceUnits([{ kind: 'GUIDE', fare: pkg.guidePrice }], basis, s.code, pkg).perSeat[0] : null, note: pkg.guideNote },
    cancellation: terms(pkg),
    content: c,
    departureList: shown.map((d) => departureView(d, pkg, left.get(d.id) ?? 0, basis, s.code)),
  };
}

async function departureAndPackage(departureId: string) {
  const [row] = /^[0-9a-f-]{36}$/i.test(departureId) ? await db().select({ d: D, p: P }).from(D).innerJoin(P, eq(P.id, D.packageId)).where(eq(D.id, departureId)) : [];
  if (!row) throw new AppError('NOT_FOUND', 'Departure not found');
  return row;
}

function checkParty(pkg: PackageRow, dep: DepartureRow, party: { adults: number; children: number; guide: boolean }) {
  if (pkg.status !== 'PUBLISHED') throw new AppError('OFFER_EXPIRED', 'This tour is no longer on sale.');
  if (dep.status !== 'OPEN' || !bookableDate(dep.departureDate)) throw new AppError('OFFER_EXPIRED', 'This departure is no longer taking bookings. Please choose another date.');
  const n = party.adults + party.children;
  if (party.adults < 1) throw new AppError('VALIDATION_ERROR', 'At least one adult must travel.');
  if (n > Math.min(pkg.maxTravellers, MAX_TOUR_TRAVELLERS)) throw new AppError('VALIDATION_ERROR', `Up to ${Math.min(pkg.maxTravellers, MAX_TOUR_TRAVELLERS)} travellers per booking.`);
  if (party.children && dep.childPrice === null) throw new AppError('VALIDATION_ERROR', 'This departure doesn’t take children.');
  if (party.guide && !(pkg.guideAvailable && pkg.guidePrice)) throw new AppError('VALIDATION_ERROR', 'A private guide isn’t offered on this tour.');
}

export const tourQuoteSchema = z
  .object({
    departureId: z.string().uuid(),
    adults: z.coerce.number().int().min(1).max(MAX_TOUR_TRAVELLERS),
    children: z.coerce.number().int().min(0).max(MAX_TOUR_TRAVELLERS).default(0),
    guide: z.boolean().default(false),
  })
  .strict();

/** The price of a party on a departure, as booking it would charge (before a coupon). */
export async function quoteTour(ctx: AppContext, q: z.infer<typeof tourQuoteSchema>, owner: Owner): Promise<TourQuote> {
  const s = supplierOf(ctx);
  const { d, p } = await departureAndPackage(q.departureId);
  checkParty(p, d, q);
  const basis = await rulesBasis(owner, s.code);
  const u = unitsFor(d, p, q);
  const priced = priceUnits(u.units, basis, s.code, p);
  const each = (kind: Unit['kind']) => {
    const i = u.units.findIndex((x) => x.kind === kind);
    return i < 0 ? null : priced.perSeat[i];
  };
  const left = (await s.placesLeft([d.id], owner.agencyId)).get(d.id) ?? 0;
  const adult = each('ADULT')!;
  const child = each('CHILD');
  const guide = each('GUIDE');
  const total = priced.totals.sellingPrice;
  return {
    departureId: d.id,
    adults: q.adults,
    children: q.children,
    guide: !!guide,
    adultPrice: adult,
    childPrice: child ?? (d.childPrice === null ? null : priceUnits([{ kind: 'CHILD', fare: d.childPrice }], basis, s.code, p).perSeat[0]),
    guidePrice: guide,
    groupPriceApplied: u.groupPriceApplied,
    total,
    placesLeft: left,
    breakdown: [
      { label: u.groupPriceApplied ? `Adults (group price from ${d.groupMinSize})` : 'Adults', count: q.adults, unit: adult, amount: r2(adult * q.adults) },
      ...(q.children ? [{ label: `Children (under ${TOUR_CHILD_UNDER_AGE})`, count: q.children, unit: child!, amount: r2(child! * q.children) }] : []),
      ...(guide ? [{ label: 'Private guide', count: 1, unit: guide, amount: guide }] : []),
    ],
    ...(owner.channel === 'B2B' ? { agencyCommission: priced.totals.agencyCommission, agencyMarkup: priced.agencyMarkup ?? 0, customerPrice: r2(total + (priced.agencyMarkup ?? 0)) } : {}),
  };
}

// ---------------------------------------------------------------- booking

const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
export const tourBookingSchema = z
  .object({
    departureId: z.string().uuid(),
    travellers: z
      .array(
        z
          .object({
            type: z.enum(['ADULT', 'CHILD']),
            title: z.string().trim(),
            firstName: z.string().trim().min(1, 'First name is required').max(40).regex(NAME, 'Use English letters only'),
            lastName: z.string().trim().min(1, 'Last name is required').max(40).regex(NAME, 'Use English letters only'),
            age: z.coerce.number().int().min(0).max(17).nullish(),
            nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code').default('NP'),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_TOUR_TRAVELLERS),
    guide: z.boolean().default(false),
    contact: contactSchema,
    couponCode: z.string().trim().toUpperCase().max(24).nullish(),
  })
  .strict();
export type TourBookingIn = z.infer<typeof tourBookingSchema>;

export interface CreateTourBookingInput extends Omit<TourBookingIn, 'couponCode'> {
  idempotencyKey: string;
  owner: BookingOwner;
  couponCode?: string | null;
}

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

const target = (owner: BookingOwner, supplier: string): CouponTarget => ({ productType: 'TOUR', channel: owner.channel, supplierCode: supplier, origin: null, destination: null });

/** Price for the checkout's coupon preview: what `createTourBooking` would charge before a coupon. */
export async function priceTourSelection(ctx: AppContext, q: z.infer<typeof tourQuoteSchema>, owner: BookingOwner) {
  const s = supplierOf(ctx);
  const { d, p } = await departureAndPackage(q.departureId);
  checkParty(p, d, q);
  const priced = priceUnits(unitsFor(d, p, q).units, await rulesBasis(ownerOf(owner), s.code), s.code, p);
  return { priced, target: target(owner, s.code), currency: 'NPR' };
}

function validateTravellers(input: CreateTourBookingInput, pkg: PackageRow) {
  const issues: { path: string; message: string }[] = [];
  const seen = new Set<string>();
  input.travellers.forEach((t, i) => {
    const who = `Traveller ${i + 1}`;
    if (!(TITLES[t.type] as readonly string[]).includes(t.title)) issues.push({ path: `travellers.${i}.title`, message: `${who}: title must be one of ${TITLES[t.type].join(', ')}` });
    if (t.type === 'CHILD') {
      if (t.age === null || t.age === undefined) issues.push({ path: `travellers.${i}.age`, message: `${who}: give the child’s age on the departure date` });
      else if (t.age >= TOUR_CHILD_UNDER_AGE) issues.push({ path: `travellers.${i}.age`, message: `${who}: travellers aged ${TOUR_CHILD_UNDER_AGE} or over book as adults` });
      else if (t.age < pkg.minAge) issues.push({ path: `travellers.${i}.age`, message: `${who}: the minimum age for this tour is ${pkg.minAge}` });
    }
    const k = `${t.firstName.toLowerCase()}|${t.lastName.toLowerCase()}`;
    if (seen.has(k)) issues.push({ path: `travellers.${i}.firstName`, message: `${who}: each traveller needs their own name` });
    seen.add(k);
  });
  if (issues.length) throw new AppError('VALIDATION_ERROR', issues[0].message, { issues });
}

/**
 * Create a tour booking and hold its places on the departure. The booking is RESERVED with the hold's expiry; the
 * customer then pays as for any booking, and the places are confirmed straight after. Prices come from the departure,
 * never from the browser.
 */
export async function createTourBooking(ctx: AppContext, input: CreateTourBookingInput, actor: Actor): Promise<BookingRow> {
  const existing = await findByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;
  const s = supplierOf(ctx);
  const { d, p } = await departureAndPackage(input.departureId);
  const party = { adults: input.travellers.filter((t) => t.type === 'ADULT').length, children: input.travellers.filter((t) => t.type === 'CHILD').length, guide: input.guide };
  checkParty(p, d, party);
  validateTravellers(input, p);
  const left = (await s.placesLeft([d.id], ownerOf(input.owner).agencyId)).get(d.id) ?? 0;
  const places = party.adults + party.children;
  if (left < places) throw new AppError('SEAT_UNAVAILABLE', left <= 0 ? 'This departure is full. Please choose another date.' : `Only ${left} place${left === 1 ? '' : 's'} left on this departure.`, { placesLeft: left });

  const [dup] = await db()
    .select({ ref: schema.bookings.reference })
    .from(schema.bookings)
    .innerJoin(T, eq(T.bookingId, schema.bookings.id))
    .where(and(eq(schema.bookings.contactEmail, input.contact.email), eq(T.departureId, d.id), inArray(schema.bookings.status, ['PASSENGER_DETAILS_SUBMITTED', ...PRODUCT_LIFECYCLES.TOUR.activeStatuses])))
    .limit(1);
  if (dup) throw new AppError('CONFLICT', `You already have an active booking ${dup.ref} on this departure.`, { reference: dup.ref });

  const owner = input.owner;
  const basis = await rulesBasis(ownerOf(owner), s.code);
  const u = unitsFor(d, p, party);
  const unpriced = priceUnits(u.units, basis, s.code, p);
  const userId = owner.channel === 'B2C' ? (owner.userId ?? null) : null;
  let booking: BookingRow;
  try {
    booking = await db().transaction(async (tx) => {
      let held: HeldCoupon | null = null;
      let priced: PricedResult = unpriced;
      if (input.couponCode) {
        held = await holdCoupon(tx, input.couponCode, target(owner, s.code), unpriced, { userId, email: input.contact.email });
        priced = held.priced;
      }
      const b = await insertBookingHeader(
        tx,
        {
          productType: 'TOUR',
          owner,
          idempotencyKey: input.idempotencyKey,
          provider: s.code,
          nationality: input.travellers[0].nationality,
          adults: party.adults,
          children: party.children,
          contactName: input.contact.name,
          contactEmail: input.contact.email,
          contactPhone: input.contact.phone,
          currency: 'NPR',
          ...moneyColumns(priced),
          distributionAgreementId: basis.distribution?.agreementId ?? null,
          ...couponColumns(held),
        },
        actor,
      );
      if (held) await recordRedemption(tx, held, b.id);
      await recordQuote(tx, { bookingId: b.id, reason: 'BOOKING', currency: 'NPR', priced, basis, coupon: held });
      for (const [i, t] of input.travellers.entries()) {
        await tx.insert(schema.bookingPassengers).values({
          bookingId: b.id,
          position: i,
          paxType: t.type,
          title: t.title,
          firstName: t.firstName.toUpperCase(),
          lastName: t.lastName.toUpperCase(),
          gender: t.title === 'Mr' || t.title === 'Mstr' ? 'MALE' : 'FEMALE',
          nationality: t.nationality,
        });
      }
      await tx.insert(T).values({
        bookingId: b.id,
        supplier: s.code,
        packageId: p.id,
        departureId: d.id,
        packageCode: p.code,
        slug: p.slug,
        title: p.title,
        category: p.category,
        destination: p.destination,
        operatorName: p.operatorName,
        operatorPhone: p.operatorPhone,
        meetingPoint: p.meetingPoint,
        departureDate: d.departureDate,
        startTime: d.startTime,
        endDate: addDays(d.departureDate, p.durationDays - 1),
        durationDays: p.durationDays,
        durationHours: p.durationHours,
        adults: party.adults,
        children: party.children,
        guide: u.units.some((x) => x.kind === 'GUIDE'),
        adultPrice: u.adult,
        childPrice: party.children ? d.childPrice : null,
        guidePrice: party.guide ? p.guidePrice : null,
        groupPriceApplied: u.groupPriceApplied,
        supplierTotal: u.supplierTotal,
        travellers: input.travellers.map((t) => ({ type: t.type, age: t.type === 'CHILD' ? (t.age ?? null) : null })),
        inclusions: p.inclusions,
        itinerary: p.itinerary,
        cancelFreeDays: p.cancelFreeDays,
        cancelChargePercent: p.cancelChargePercent,
        sample: p.sample,
      });
      await transition(tx, b.id, 'PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', { type: 'system' }, 'Holding places');
      return b;
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await findByIdempotencyKey(input.idempotencyKey);
      if (again) return again;
    }
    throw e;
  }
  return holdPlaces(ctx, s, booking, d.id, places);
}

async function holdPlaces(ctx: AppContext, s: ITourSupplier, booking: BookingRow, departureId: string, places: number): Promise<BookingRow> {
  const fail = async (msg: string) =>
    db().transaction(async (tx) => {
      await tx.insert(schema.reservations).values({ bookingId: booking.id, provider: s.code, status: 'FAILED' });
      await transition(tx, booking.id, 'RESERVATION_PENDING', 'FAILED', { type: 'system' }, msg, { lastError: msg });
    });
  let res;
  try {
    res = await s.hold({ departureId, reference: booking.providerTransactionId, places, holdMinutes: ctx.env.TOUR_HOLD_MINUTES, agencyId: booking.agencyId });
  } catch (e) {
    const msg = isAppError(e) ? e.message : 'The places could not be held';
    if (!isAppError(e)) logger.error({ err: e, bookingId: booking.id }, 'Tour hold failed');
    await fail(msg);
    throw isAppError(e) ? e : new AppError('PROVIDER_UNAVAILABLE', msg);
  }
  if (res.status !== 'HELD') {
    await fail(res.message);
    throw new AppError(res.status === 'SOLD_OUT' ? 'SEAT_UNAVAILABLE' : 'OFFER_EXPIRED', res.message, res.status === 'SOLD_OUT' ? { placesLeft: res.placesLeft } : undefined);
  }
  await db().transaction(async (tx) => {
    await tx.insert(schema.reservations).values({ bookingId: booking.id, provider: s.code, status: 'HELD', providerReference: res.reference, holdExpiresAt: res.heldUntil, expirySource: 'configured' });
    await tx.update(T).set({ allocationReference: res.reference, updatedAt: new Date() }).where(eq(T.bookingId, booking.id));
    await transition(tx, booking.id, 'RESERVATION_PENDING', 'RESERVED', { type: 'system' }, `${places} place${places === 1 ? '' : 's'} held`, { holdExpiresAt: res.heldUntil });
  });
  return getBookingById(booking.id);
}

// ---------------------------------------------------------------- confirmation (after payment)

async function tourRow(bookingId: string) {
  const [t] = await db().select().from(T).where(eq(T.bookingId, bookingId));
  if (!t) throw new AppError('NOT_FOUND', 'Tour details missing for this booking');
  return t;
}

/**
 * Confirm a paid tour booking's places (the tour "ticket issue"). Only the caller that wins the claim confirms; a
 * repeat after a failure looks the places up first. A hold that lapsed before a late payment is confirmed only if the
 * departure still has room; otherwise Operations refunds or moves the booking.
 */
export async function confirmTourBooking(ctx: AppContext, bookingId: string, actor: Actor): Promise<void> {
  const b = await getBookingById(bookingId);
  const s = ctx.tours.get(b.provider);
  if (b.status === 'TICKETING_FAILED') {
    const found = await s.find(b.providerTransactionId).catch(() => null);
    if (found?.status === 'CONFIRMED' && found.confirmation) return recordConfirmed(bookingId, found.confirmation, new Date(), 'TICKETING_FAILED', actor);
  }
  await claimIssuance(b, actor);
  let res;
  try {
    res = await s.confirm(b.providerTransactionId);
  } catch (e) {
    logger.error({ err: e, bookingId }, 'Tour confirmation threw');
    await db().update(schema.bookings).set({ lastError: 'No answer when confirming the places', updatedAt: new Date() }).where(eq(schema.bookings.id, bookingId));
    return;
  }
  await applyResult(bookingId, res, actor);
}

async function applyResult(bookingId: string, res: Awaited<ReturnType<ITourSupplier['confirm']>>, actor: Actor) {
  if (res.status === 'CONFIRMED') return recordConfirmed(bookingId, res.confirmation, res.confirmedAt, 'TICKET_ISSUANCE_PENDING', actor);
  if (res.status === 'FAILED') {
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, res.message, { lastError: res.message.slice(0, 500) });
    return;
  }
  await db().update(schema.bookings).set({ lastError: res.message.slice(0, 500), updatedAt: new Date() }).where(eq(schema.bookings.id, bookingId));
}

async function recordConfirmed(bookingId: string, confirmation: string, at: Date, from: 'TICKET_ISSUANCE_PENDING' | 'TICKETING_FAILED', actor: Actor) {
  try {
    await db().transaction(async (tx) => {
      await tx.update(T).set({ confirmation, confirmedAt: at, updatedAt: new Date() }).where(eq(T.bookingId, bookingId));
      await tx.update(schema.reservations).set({ status: 'CONSUMED' }).where(and(eq(schema.reservations.bookingId, bookingId), eq(schema.reservations.status, 'HELD')));
      await transition(tx, bookingId, from, 'TICKETED', actor, `Tour confirmed, ${confirmation}`, { pnr: confirmation, lastError: null });
    });
  } catch (e) {
    if (isAppError(e) && e.code === 'INVALID_STATE_TRANSITION') return;
    throw e;
  }
  await syncBookingLedgerSafe(bookingId);
}

/** Resolve a tour booking stuck between payment and confirmation (reconciliation job). */
export async function reconcileTourConfirmation(ctx: AppContext, bookingId: string, actor: Actor = { type: 'system' }): Promise<string> {
  const b = await getBookingById(bookingId);
  if (b.status === 'PAYMENT_SUCCESS') {
    await confirmTourBooking(ctx, bookingId, actor);
    return (await getBookingById(bookingId)).status;
  }
  if (b.status !== 'TICKET_ISSUANCE_PENDING') return b.status;
  const s = ctx.tours.get(b.provider);
  await db()
    .update(schema.bookings)
    .set({ reconcileAttempts: sql`${schema.bookings.reconcileAttempts} + 1` })
    .where(eq(schema.bookings.id, bookingId));
  const found = await s.find(b.providerTransactionId).catch(() => null);
  if (found?.status === 'CONFIRMED' && found.confirmation) await recordConfirmed(bookingId, found.confirmation, new Date(), 'TICKET_ISSUANCE_PENDING', actor);
  else if (found?.status === 'HELD' || found?.status === 'RELEASED') await applyResult(bookingId, await s.confirm(b.providerTransactionId), actor);
  else if (b.reconcileAttempts + 1 >= ctx.env.TICKETING_MAX_LOOKUPS) {
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, 'The places could not be confirmed — manual check required', { lastError: 'UNCONFIRMED_ISSUANCE' });
  }
  return (await getBookingById(bookingId)).status;
}

// ---------------------------------------------------------------- cancellation

const NONE = { chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 };

/** The operator's charge now under the booking's terms (NPR), or null once it is too late to cancel. */
function chargeNow(t: typeof T.$inferSelect): { pct: number; charge: number } | null {
  const daysBefore = daysBetween(nepalToday(), t.departureDate);
  if (daysBefore <= 0) return null;
  const free = t.cancelFreeDays > 0 && daysBefore >= t.cancelFreeDays;
  const pct = free ? 0 : t.cancelChargePercent;
  return { pct, charge: r2((t.supplierTotal * pct) / 100) };
}

/** What cancelling a confirmed tour would do now, under the package's terms. */
export async function quoteTourCancellation(b: BookingRow): Promise<CancellationQuote> {
  const t = await tourRow(b.id);
  const now = chargeNow(t);
  if (!now) return { mode: 'NONE', reason: 'Tours can’t be cancelled on or after the departure date.', ...NONE };
  const fee = retainedServiceFee(b);
  const refund = Math.max(0, r2(b.totalAmount - fee - now.charge));
  return {
    mode: 'INSTANT',
    reason: now.charge <= 0 ? 'Free cancellation: the operator keeps nothing.' : refund <= 0 ? 'The operator keeps the whole amount: nothing will be refunded.' : `The free cancellation period has passed: the operator keeps ${now.pct}% of the tour price.`,
    chargePercent: now.pct,
    operatorCharge: now.charge,
    serviceFee: fee,
    refundAmount: refund,
  };
}

/**
 * Cancel a tour booking. Unpaid: cancelled at once and the held places released. Confirmed: the places are cancelled
 * (back on sale) and the refund (less the operator's charge under the terms and our service fee) queued for Finance.
 */
export async function cancelTourBooking(ctx: AppContext, reference: string, reason: string | null, actor: Actor): Promise<BookingRow> {
  const b = await getBookingByRef(reference);
  if (b.productType !== 'TOUR') throw new AppError('VALIDATION_ERROR', 'Not a tour booking');
  const status = b.status as BookingStatus;
  const s = ctx.tours.get(b.provider);
  if (['PASSENGER_DETAILS_SUBMITTED', 'RESERVED', 'PAYMENT_FAILED'].includes(status)) {
    await db().transaction(async (tx) => {
      await transition(tx, b.id, status, 'CANCELLED', actor, reason ?? 'Cancelled before payment');
      await tx.update(schema.reservations).set({ status: 'RELEASED' }).where(and(eq(schema.reservations.bookingId, b.id), eq(schema.reservations.status, 'HELD')));
    });
    await s.release(b.providerTransactionId).catch((e) => logger.warn({ err: e, bookingId: b.id }, 'Releasing tour places failed (the hold will lapse)'));
    return getBookingById(b.id);
  }
  if (status !== 'TICKETED') throw new AppError('INVALID_STATE_TRANSITION', `A booking that is "${status}" cannot be cancelled online. Please contact support.`);
  const t = await tourRow(b.id);
  const now = chargeNow(t);
  if (!now) throw new AppError('CONFLICT', 'Tours can’t be cancelled on or after the departure date.');
  const res = await s.cancel(b.providerTransactionId);
  if (res.status !== 'CANCELLED') throw new AppError('PROVIDER_REJECTED', res.message);
  const fee = retainedServiceFee(b);
  const refund = Math.max(0, r2(b.totalAmount - fee - now.charge));
  await db().transaction(async (tx) => {
    const note = `Places cancelled: operator charge NPR ${now.charge} (${now.pct}% of NPR ${t.supplierTotal}), service fee NPR ${fee} kept, refund NPR ${refund}`;
    await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'APPROVED', reason, requestedBy: actor.type, resolutionNote: note, resolvedAt: new Date() });
    await tx.update(T).set({ supplierCharge: now.charge, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(T.bookingId, b.id));
    await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? 'Cancellation requested');
    await transition(tx, b.id, 'CANCELLATION_REQUESTED', 'CANCELLED', { type: 'system' }, note);
    if (refund > 0) {
      const [paid] = await tx.select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')));
      if (paid) await queueRefund(tx, { bookingId: b.id, payment: paid, amount: Math.min(refund, paid.verifiedAmount ?? paid.amount), reason: 'Tour booking cancelled', actor: { type: 'system' }, from: 'CANCELLED' });
    }
  });
  await syncBookingLedgerSafe(b.id);
  return getBookingById(b.id);
}

// ---------------------------------------------------------------- views

export async function loadTourDetails(b: Pick<BookingRow, 'id' | 'productType'>): Promise<TourBookingDetails | null> {
  if (b.productType !== 'TOUR') return null;
  const [t] = await db().select().from(T).where(eq(T.bookingId, b.id));
  if (!t) return null;
  const pax = await db().select().from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, b.id)).orderBy(asc(schema.bookingPassengers.position));
  const extra = t.travellers as { type: 'ADULT' | 'CHILD'; age: number | null }[];
  return {
    supplier: t.supplier,
    sample: t.sample,
    packageCode: t.packageCode,
    slug: t.slug,
    title: t.title,
    category: t.category as TourCategory,
    categoryLabel: TOUR_CATEGORY_LABELS[t.category as TourCategory] ?? t.category,
    destination: t.destination,
    operatorName: t.operatorName,
    operatorPhone: t.operatorPhone,
    meetingPoint: t.meetingPoint,
    departureDate: t.departureDate,
    startTime: t.startTime,
    endDate: t.endDate,
    durationLabel: tourDurationLabel(t),
    adults: t.adults,
    children: t.children,
    guide: t.guide,
    travellers: pax.map((p, i) => ({ name: `${p.title} ${p.firstName} ${p.lastName}`, type: (extra[i]?.type ?? p.paxType) as 'ADULT' | 'CHILD', age: extra[i]?.age ?? null })),
    inclusions: t.inclusions as string[],
    itinerary: t.itinerary as TourItineraryDay[],
    cancellation: terms(t, t.departureDate),
    allocationReference: t.allocationReference,
    confirmedAt: t.confirmedAt?.toISOString() ?? null,
    cancelledAt: t.cancelledAt?.toISOString() ?? null,
  };
}

/** "Title, Destination" for lists, by booking id. */
export async function tourLabels(ids: string[]): Promise<Map<string, { label: string; date: string; title: string; destination: string; travellers: number; startTime: string }>> {
  if (!ids.length) return new Map();
  const rows = await db()
    .select({ id: T.bookingId, title: T.title, destination: T.destination, date: T.departureDate, startTime: T.startTime, adults: T.adults, children: T.children })
    .from(T)
    .where(inArray(T.bookingId, ids));
  return new Map(rows.map((r) => [r.id, { label: `${r.title}, ${r.destination}`, date: r.date, title: r.title, destination: r.destination, travellers: r.adults + r.children, startTime: r.startTime }]));
}
