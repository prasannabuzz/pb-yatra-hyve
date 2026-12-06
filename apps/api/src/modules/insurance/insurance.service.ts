import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  INSURANCE_COVER_LABELS,
  INSURANCE_MAX_AGE,
  INSURANCE_MAX_COUNTRIES,
  INSURANCE_MAX_DAYS_AHEAD,
  INSURANCE_MAX_TRIP_DAYS,
  INSURANCE_ZONE_LABELS,
  MAX_INSURED_TRAVELLERS,
  PRODUCT_LIFECYCLES,
  ageOn,
  daysBetween,
  freeLookUntil,
  insuranceCancellationTerms,
  insuranceDays,
  retainedServiceFee,
  type BookingStatus,
  type CancellationQuote,
  type FxCurrency,
  type FxSnapshot,
  type InsuranceBookingDetails,
  type InsuranceCoverView,
  type InsurancePlanView,
  type InsurancePriceView,
  type InsuranceQuoteRequest,
  type InsuranceQuoteResponse,
  type InsuranceTier,
  type InsuranceTripPrefill,
  type InsuranceZone,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Tx } from '../../db/client';
import { AppError, isAppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { transition, type Actor } from '../../core/state-machine';
import type { IInsuranceSupplier, SupplierInsurancePlan, SupplierPolicyResult } from '../../integrations/insurance/types';
import { findByIdempotencyKey, insertBookingHeader, queueRefund, type BookingOwner } from '../bookings/orchestrator';
import { getBookingById, getBookingByRef, type BookingRow } from '../bookings/booking-view';
import { TITLES, contactSchema } from '../bookings/passenger-validation';
import { assertPassportValid, passengerDocumentColumns, passengerDocumentNumber, travelDocumentSchema } from '../bookings/travel-documents';
import { bookingFxColumns, quotingRate } from '../finance/exchange-rates.service';
import { loadIntlDetails } from '../intl-flights/intl-flights.service';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';
import { priceBusSeats, type PricedResult } from '../pricing/engine';
import { couponColumns, holdCoupon, recordRedemption, type CouponTarget, type HeldCoupon } from '../pricing/coupons.service';
import { loadRulesFor, recordQuote, type PricingBasis } from '../pricing/pricing.service';
import { claimIssuance } from '../tickets/issuance-claim';

/**
 * Travel insurance (6.6). Plans come from the insurers (`ctx.insurers`), priced in rupees per traveller (at Finance's
 * rate when an insurer quotes in another currency); each plan shown is stored (`insurance_offers`) so booking charges
 * exactly what was shown. The quote is checked again before the booking is created. Nothing is issued until payment:
 * then the insurer issues the policy, with a lookup by our reference whenever the answer is unclear. A policy can be
 * cancelled for a full premium refund during the free-look period, before the trip starts. Agencies earn their
 * commission; there is no agency markup on insurance (the premium is the insurer's).
 *
 * Insurance is also sold as an add-on to an international flight or a tour: `insuranceTripPrefill` gives the trip and
 * travellers from that booking, and the policy records the booking it was bought for.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const I = schema.bookingInsurance;
const isTest = (s: IInsuranceSupplier | undefined) => s?.mode() === 'mock';

export type Owner = { channel: 'B2C'; agencyId: null } | { channel: 'B2B'; agencyId: string };
const ownerOf = (o: BookingOwner): Owner => (o.channel === 'B2B' ? { channel: 'B2B', agencyId: o.agencyId } : { channel: 'B2C', agencyId: null });

const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
const nepalDate = (d: Date) => new Date(d.getTime() + 5.75 * 3600_000).toISOString().slice(0, 10);
const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
export const countryName = (code: string) => {
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
};

// ---------------------------------------------------------------- countries

/** Region codes the display-name data knows that aren't countries a trip goes to. */
// Not countries (territories without residents, groupings, test codes) and retired codes Intl still names (DY = Benin).
const NOT_COUNTRIES = new Set([
  ...['AC', 'CP', 'CQ', 'DG', 'EA', 'EU', 'EZ', 'IC', 'QO', 'TA', 'UN', 'XA', 'XB', 'ZZ', 'AQ', 'BV', 'HM', 'TF', 'UM'],
  ...['AN', 'BU', 'CS', 'DD', 'DY', 'FX', 'HV', 'NH', 'NT', 'QU', 'RH', 'SU', 'TP', 'VD', 'YD', 'YU', 'ZR'],
]);
let countryList: { code: string; name: string }[] | null = null;

/** Countries a policy can cover, by name (Nepal first). */
export function insuranceCountries(): { code: string; name: string }[] {
  if (countryList) return countryList;
  const out: { code: string; name: string }[] = [];
  for (let i = 65; i <= 90; i++)
    for (let j = 65; j <= 90; j++) {
      const code = String.fromCharCode(i, j);
      if (NOT_COUNTRIES.has(code)) continue;
      const name = countryName(code);
      if (name && name !== code && !out.some((c) => c.name === name)) out.push({ code, name });
    }
  out.sort((a, b) => (a.code === 'NP' ? -1 : b.code === 'NP' ? 1 : a.name.localeCompare(b.name)));
  countryList = out;
  return out;
}

// ---------------------------------------------------------------- quote

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the form YYYY-MM-DD');
export const insuranceQuoteSchema = z
  .object({
    countries: z
      .array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use 2-letter country codes'))
      .min(1, 'Choose where you are going')
      .max(INSURANCE_MAX_COUNTRIES, `Choose at most ${INSURANCE_MAX_COUNTRIES} countries`)
      .transform((a) => [...new Set(a)]),
    startDate: DATE,
    endDate: DATE,
    ages: z
      .array(z.coerce.number().int().min(0).max(INSURANCE_MAX_AGE, `Travellers older than ${INSURANCE_MAX_AGE} can't be insured online`))
      .min(1, 'Add at least one traveller')
      .max(MAX_INSURED_TRAVELLERS, `At most ${MAX_INSURED_TRAVELLERS} travellers per policy`),
  })
  .strict();

function checkTrip(q: InsuranceQuoteRequest) {
  const today = nepalToday();
  if (q.startDate < today) throw new AppError('VALIDATION_ERROR', 'Cover can’t start in the past.');
  if (daysBetween(today, q.startDate) > INSURANCE_MAX_DAYS_AHEAD) throw new AppError('VALIDATION_ERROR', `A policy can start up to ${INSURANCE_MAX_DAYS_AHEAD} days ahead.`);
  if (q.endDate < q.startDate) throw new AppError('VALIDATION_ERROR', 'The end date must be on or after the start date.');
  const days = insuranceDays(q.startDate, q.endDate);
  if (days > INSURANCE_MAX_TRIP_DAYS) throw new AppError('VALIDATION_ERROR', `A single-trip policy covers at most ${INSURANCE_MAX_TRIP_DAYS} days.`);
  const known = new Set(insuranceCountries().map((c) => c.code));
  for (const c of q.countries) if (!known.has(c)) throw new AppError('VALIDATION_ERROR', `Unknown country ${c}.`);
  return days;
}

async function rulesBasis(owner: Owner, supplierCode: string): Promise<PricingBasis> {
  return {
    channel: owner.channel,
    agencyId: owner.agencyId,
    pricedAt: new Date().toISOString(),
    rules: await loadRulesFor({ productType: 'INSURANCE', channel: owner.channel, agencyId: owner.agencyId, supplierCode }),
  };
}

type Rate = { applied: number; rateId: string } | null;
async function rateFor(currency: string): Promise<Rate> {
  if (currency === 'NPR') return null;
  const { row, applied } = await quotingRate(currency);
  return { applied, rateId: row.id };
}

/** Premium per traveller for the plan and the chosen options, in the insurer's currency. */
function unitPremiums(plan: SupplierInsurancePlan, options: string[]) {
  return plan.premiums.map((p, i) => r2(p + plan.options.filter((o) => options.includes(o.code)).reduce((s, o) => s + (o.premiums[i] ?? 0), 0)));
}
const supplierTotalOf = (plan: SupplierInsurancePlan, options: string[]) => r2(unitPremiums(plan, options).reduce((a, b) => a + b, 0));

/** The plan (with options) in rupees per traveller, priced with the rules. */
function pricePlan(plan: SupplierInsurancePlan, options: string[], zone: string, basis: PricingBasis, fx: number | null, supplierCode: string): PricedResult {
  const npr = (v: number) => (fx === null ? r2(v) : r2(v * fx));
  return priceBusSeats(unitPremiums(plan, options).map(npr), {
    rules: basis.rules,
    context: { productType: 'INSURANCE', channel: basis.channel, agencyId: basis.agencyId, supplierCode, origin: null, destination: zone, at: new Date(basis.pricedAt) },
    unitLabel: (fare) => `Premium per traveller, ${plan.name}${options.length ? ' with options' : ''} (insurer)${plan.currency === 'NPR' ? '' : `, ${plan.currency} at the booked rate`} = NPR ${fare}`,
  });
}

const coverViews = (plan: Pick<SupplierInsurancePlan, 'covers'>): InsuranceCoverView[] => plan.covers.map((c) => ({ code: c.code, label: INSURANCE_COVER_LABELS[c.code] ?? c.code, limit: c.limit, currency: c.currency, note: c.note }));

type StoredPlan = Omit<SupplierInsurancePlan, 'expiresAt'> & { expiresAt: string };
const storePlan = (p: SupplierInsurancePlan): StoredPlan => ({ ...p, expiresAt: p.expiresAt.toISOString() });
const livePlan = (p: StoredPlan): SupplierInsurancePlan => ({ ...p, expiresAt: new Date(p.expiresAt) });

function planView(offerId: string, s: IInsuranceSupplier | undefined, supplierCode: string, insurerName: string, plan: SupplierInsurancePlan, zone: string, basis: PricingBasis, fx: number | null, expiresAt: Date): InsurancePlanView {
  const base = pricePlan(plan, [], zone, basis, fx, supplierCode);
  return {
    offerId,
    supplier: supplierCode,
    testInventory: isTest(s),
    insurerName,
    planCode: plan.planCode,
    name: plan.name,
    tier: plan.tier,
    summary: plan.summary,
    covers: coverViews(plan),
    excess: plan.excess,
    options: plan.options.map((o) => ({
      code: o.code,
      label: o.label,
      description: o.description,
      price: r2(pricePlan(plan, [o.code], zone, basis, fx, supplierCode).totals.sellingPrice - base.totals.sellingPrice),
    })),
    price: base.totals.sellingPrice,
    breakdown: base.breakdown,
    freeLookDays: plan.freeLookDays,
    wordingUrl: plan.wordingUrl,
    ...(basis.channel === 'B2B' ? { agencyCommission: base.totals.agencyCommission } : {}),
    expiresAt: expiresAt.toISOString(),
  };
}

const fxOf = (currency: string, supplierAmount: number, fx: Rate): FxSnapshot | null => (fx ? { currency: currency as FxCurrency, supplierAmount, appliedRate: fx.applied, rateId: fx.rateId } : null);

/** Plans from every open insurer for the trip, cheapest first; each is stored so it can be booked by its id. */
export async function quoteInsurance(ctx: AppContext, q: InsuranceQuoteRequest, owner: Owner): Promise<InsuranceQuoteResponse> {
  const days = checkTrip(q);
  const insurers = ctx.insurers.configured();
  if (!insurers.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'No insurer is connected yet. Travel insurance is unavailable.');
  const plans: InsurancePlanView[] = [];
  const notOffered: InsuranceQuoteResponse['notOffered'] = [];
  const providerErrors: InsuranceQuoteResponse['providerErrors'] = [];
  let zone: InsuranceZone | null = null;
  let fxError: AppError | null = null;
  const ttl = Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000;
  await Promise.all(
    insurers.map(async (s) => {
      try {
        const basis = await rulesBasis(owner, s.code);
        const res = await s.quote({ countries: q.countries, startDate: q.startDate, endDate: q.endDate, travellers: q.ages.map((age) => ({ age })), residence: 'NP' });
        zone ??= res.zone;
        notOffered.push(...res.notOffered);
        for (const plan of res.plans) {
          if (plan.premiums.length !== q.ages.length) {
            logger.warn({ supplier: s.code, plan: plan.planCode }, 'Insurance plan premiums don’t match the travellers; dropped');
            continue;
          }
          let fx: Rate;
          try {
            fx = await rateFor(plan.currency);
          } catch (e) {
            if (isAppError(e) && e.code === 'FX_RATE_UNAVAILABLE') {
              fxError = e;
              continue;
            }
            throw e;
          }
          const expiresAt = new Date(Math.min(plan.expiresAt.getTime(), ttl));
          const [row] = await db()
            .insert(schema.insuranceOffers)
            .values({ supplier: s.code, channel: owner.channel, agencyId: owner.agencyId, query: q, zone: res.zone, plan: storePlan(plan), view: {}, pricing: basis, fx: fxOf(plan.currency, plan.total, fx), expiresAt })
            .returning({ id: schema.insuranceOffers.id });
          const view = planView(row.id, s, s.code, s.insurerName, plan, res.zone, basis, fx?.applied ?? null, expiresAt);
          await db().update(schema.insuranceOffers).set({ view }).where(eq(schema.insuranceOffers.id, row.id));
          plans.push(view);
        }
      } catch (e) {
        const code = isAppError(e) ? e.code : 'INTERNAL_ERROR';
        if (!isAppError(e)) logger.error({ err: e, supplier: s.code }, 'Insurance quote failed');
        providerErrors.push({ provider: s.code, code, message: isAppError(e) ? e.message : 'Unexpected error' });
      }
    }),
  );
  if (!plans.length && fxError) throw fxError;
  if (providerErrors.length === insurers.length) throw new AppError(providerErrors[0].code as never, providerErrors[0].message);
  plans.sort((a, b) => a.price - b.price);
  if (Math.random() < 0.05) await db().delete(schema.insuranceOffers).where(lt(schema.insuranceOffers.expiresAt, new Date(Date.now() - 86_400_000)));
  const z0: InsuranceZone = zone ?? 'WORLDWIDE';
  return { query: q, zone: z0, zoneLabel: INSURANCE_ZONE_LABELS[z0], days, countries: q.countries.map((c) => ({ code: c, name: countryName(c) })), plans, notOffered, providerErrors };
}

function openSupplier(ctx: AppContext, code: string) {
  if (!ctx.insurers.isEnabled(code)) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This insurer is not issuing new policies right now. Please get a new quote.');
  const s = ctx.insurers.get(code);
  if (!s.isConfigured()) throw new AppError('PROVIDER_NOT_CONFIGURED', 'This insurer is not issuing new policies right now. Please get a new quote.');
  return s;
}

type OfferRow = typeof schema.insuranceOffers.$inferSelect;

async function storedOffer(offerId: string, owner: Owner): Promise<OfferRow> {
  const [row] = /^[0-9a-f-]{36}$/i.test(offerId) ? await db().select().from(schema.insuranceOffers).where(eq(schema.insuranceOffers.id, offerId)) : [];
  if (!row) throw new AppError('OFFER_EXPIRED', 'This quote is no longer available. Please get a new quote.');
  if (row.expiresAt.getTime() < Date.now()) throw new AppError('OFFER_EXPIRED', 'Premiums may have changed since your quote. Please get a new quote.');
  // Offers belong to the channel and agency they were shown to: another can't open, check or book them.
  if (row.channel !== owner.channel || (row.agencyId ?? null) !== owner.agencyId) throw new AppError('OFFER_EXPIRED', 'This quote is no longer available. Please get a new quote.');
  return row;
}

/** Rules for a booking: the ones the plan was shown with when the same channel (and agency) books it, else today's. */
async function basisFor(row: OfferRow, owner: Owner): Promise<PricingBasis> {
  const shown = row.pricing as PricingBasis;
  if (shown.channel === owner.channel && shown.agencyId === owner.agencyId) return shown;
  return rulesBasis(owner, row.supplier);
}

function checkOptions(plan: SupplierInsurancePlan, options: string[]) {
  const unknown = options.filter((o) => !plan.options.some((x) => x.code === o));
  if (unknown.length) throw new AppError('VALIDATION_ERROR', `Not available on this plan: ${unknown.join(', ')}`);
  return [...new Set(options)];
}

export const insurancePriceSchema = z.object({ options: z.array(z.string().trim().toUpperCase().max(30)).max(10).default([]) }).strict();

/** A plan's price with options (the checkout total before a coupon). */
export async function priceInsurance(offerId: string, optionsIn: string[], owner: Owner): Promise<InsurancePriceView> {
  const row = await storedOffer(offerId, owner);
  const plan = livePlan(row.plan as StoredPlan);
  const options = checkOptions(plan, optionsIn);
  const basis = await basisFor(row, owner);
  const priced = pricePlan(plan, options, row.zone, basis, (row.fx as FxSnapshot | null)?.appliedRate ?? null, row.supplier);
  return { offerId, options, price: priced.totals.sellingPrice, breakdown: priced.breakdown, ...(owner.channel === 'B2B' ? { agencyCommission: priced.totals.agencyCommission } : {}) };
}

/** The offer and its plan as shown, for a checkout page that is reloaded. */
export async function insuranceOffer(offerId: string, owner: Owner): Promise<{ plan: InsurancePlanView; query: InsuranceQuoteRequest; zone: InsuranceZone; zoneLabel: string; days: number; countries: { code: string; name: string }[] }> {
  const row = await storedOffer(offerId, owner);
  const q = row.query as InsuranceQuoteRequest;
  return { plan: row.view as InsurancePlanView, query: q, zone: row.zone as InsuranceZone, zoneLabel: INSURANCE_ZONE_LABELS[row.zone as InsuranceZone], days: insuranceDays(q.startDate, q.endDate), countries: q.countries.map((c) => ({ code: c, name: countryName(c) })) };
}

/** Check the quote with the insurer before booking: the plan as it stands now, priced with the same rules and rate. */
async function recheck(s: IInsuranceSupplier, row: OfferRow, owner: Owner, options: string[]) {
  const old = livePlan(row.plan as StoredPlan);
  const now = await s.checkQuote(old.quoteKey);
  if (!now) throw new AppError('OFFER_EXPIRED', 'The insurer no longer offers this plan for your trip. Please get a new quote.');
  if (now.currency !== old.currency || now.premiums.length !== old.premiums.length) throw new AppError('OFFER_EXPIRED', 'The insurer changed this plan. Please get a new quote.');
  const fxSnap = row.fx as FxSnapshot | null;
  const basis = await basisFor(row, owner);
  const priced = pricePlan(now, options, row.zone, basis, fxSnap?.appliedRate ?? null, s.code);
  const supplierTotal = supplierTotalOf(now, options);
  await db()
    .update(schema.insuranceOffers)
    .set({ plan: storePlan(now), fx: fxSnap && { ...fxSnap, supplierAmount: now.total } })
    .where(eq(schema.insuranceOffers.id, row.id));
  return { plan: now, priced, basis, supplierTotal, fx: fxSnap && { ...fxSnap, supplierAmount: supplierTotal } };
}

// ---------------------------------------------------------------- booking

const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
export const insuranceBookingSchema = z
  .object({
    offerId: z.string().uuid(),
    options: z.array(z.string().trim().toUpperCase().max(30)).max(10).default([]),
    travellers: z
      .array(
        z
          .object({
            title: z.string().trim(),
            firstName: z.string().trim().min(1, 'First name is required').max(40).regex(NAME, 'Use English letters only'),
            lastName: z.string().trim().min(1, 'Last name is required').max(40).regex(NAME, 'Use English letters only'),
            dateOfBirth: DATE,
            nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code').default('NP'),
            /** Required for travel abroad. */
            document: travelDocumentSchema.nullish(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_INSURED_TRAVELLERS),
    /** The customer confirms the declaration (residence, health, pre-existing conditions excluded). */
    declaration: z.literal(true, { error: 'Please confirm the declaration' }),
    contact: contactSchema,
    couponCode: z.string().trim().toUpperCase().max(24).nullish(),
    /** The flight or tour booking this policy is for (the add-on). */
    linkedReference: z.string().trim().toUpperCase().regex(/^(EY|YH)[A-Z0-9]{6}$/, 'Invalid booking reference').nullish(),
  })
  .strict();
export type InsuranceBookingIn = z.infer<typeof insuranceBookingSchema>;

const moneyColumns = (p: PricedResult) => ({
  netFareTotal: p.totals.supplierCost,
  markupTotal: p.totals.markup,
  serviceFeeTotal: p.totals.serviceFee,
  discountTotal: p.totals.discount,
  agencyCommissionTotal: p.totals.agencyCommission,
  agencyMarkupTotal: 0,
  totalAmount: p.totals.sellingPrice,
  fareBreakdown: p.breakdown,
});

const target = (owner: BookingOwner, supplier: string, zone: string): CouponTarget => ({ productType: 'INSURANCE', channel: owner.channel, supplierCode: supplier, origin: null, destination: zone });

/** Price for the checkout's coupon preview: what `createInsuranceBooking` would charge before a coupon. */
export async function priceInsuranceSelection(offerId: string, options: string[], owner: BookingOwner) {
  const row = await storedOffer(offerId, ownerOf(owner));
  const plan = livePlan(row.plan as StoredPlan);
  const basis = await basisFor(row, ownerOf(owner));
  const priced = pricePlan(plan, checkOptions(plan, options), row.zone, basis, (row.fx as FxSnapshot | null)?.appliedRate ?? null, row.supplier);
  return { priced, target: target(owner, row.supplier, row.zone), currency: 'NPR' };
}

export interface CreateInsuranceBookingInput extends Omit<InsuranceBookingIn, 'couponCode' | 'linkedReference' | 'declaration'> {
  idempotencyKey: string;
  owner: BookingOwner;
  couponCode?: string | null;
  /** Already checked by the route: the caller may see this booking. */
  linkedBooking?: BookingRow | null;
}

const ADULT_FROM = 18;

function validateTravellers(input: CreateInsuranceBookingInput, q: InsuranceQuoteRequest, zone: string) {
  if (input.travellers.length !== q.ages.length) throw new AppError('VALIDATION_ERROR', `Give the details of each of the ${q.ages.length} traveller(s) quoted.`);
  const issues: { path: string; message: string }[] = [];
  const seen = new Set<string>();
  const abroad = zone !== 'NEPAL';
  input.travellers.forEach((t, i) => {
    const who = `Traveller ${i + 1}`;
    const age = ageOn(t.dateOfBirth, q.startDate);
    if (t.dateOfBirth > nepalToday() || age < 0) issues.push({ path: `travellers.${i}.dateOfBirth`, message: `${who}: the date of birth is in the future` });
    else if (age !== q.ages[i]) issues.push({ path: `travellers.${i}.dateOfBirth`, message: `${who} is ${age} on ${q.startDate}, but the quote was for age ${q.ages[i]}. Please get a new quote with the right ages.` });
    const titles: readonly string[] = age < ADULT_FROM ? [...TITLES.CHILD, ...TITLES.ADULT] : TITLES.ADULT;
    if (!titles.includes(t.title)) issues.push({ path: `travellers.${i}.title`, message: `${who}: title must be one of ${titles.join(', ')}` });
    const k = `${t.firstName.toLowerCase()}|${t.lastName.toLowerCase()}|${t.dateOfBirth}`;
    if (seen.has(k)) issues.push({ path: `travellers.${i}.firstName`, message: `${who} is named twice` });
    seen.add(k);
    if (abroad && !t.document) issues.push({ path: `travellers.${i}.document`, message: `${who}: the passport is needed for travel abroad` });
  });
  if (issues.length) throw new AppError('VALIDATION_ERROR', issues[0].message, { issues });
  if (abroad) input.travellers.forEach((t, i) => t.document && assertPassportValid(t.document, q.endDate, `Traveller ${i + 1}`, 0));
}

/** A flight or tour the policy can be bought for: the right product, not cancelled. */
export function assertLinkable(b: BookingRow) {
  if (b.productType !== 'FLIGHT' && b.productType !== 'TOUR') throw new AppError('VALIDATION_ERROR', 'Insurance can be added to international flights and tours.');
  if (['CANCELLED', 'CANCELLATION_REQUESTED', 'EXPIRED', 'FAILED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status)) throw new AppError('CONFLICT', `Booking ${b.reference} is ${b.status.toLowerCase().replace(/_/g, ' ')}: there is no trip to insure.`);
}

/**
 * Create an insurance booking from a stored plan. The quote is checked with the insurer once more; if the premium
 * moved, FARE_CHANGED is returned so the customer can accept the new price (booking again books it). Nothing is issued
 * until payment. The price is never taken from the browser.
 */
export async function createInsuranceBooking(ctx: AppContext, input: CreateInsuranceBookingInput, actor: Actor): Promise<BookingRow> {
  const existing = await findByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;
  const row = await storedOffer(input.offerId, ownerOf(input.owner));
  const s = openSupplier(ctx, row.supplier);
  const q = row.query as InsuranceQuoteRequest;
  checkTrip(q);
  validateTravellers(input, q, row.zone);
  const owner = input.owner;
  const shown = livePlan(row.plan as StoredPlan);
  const options = checkOptions(shown, input.options);
  const linked = input.linkedBooking ?? null;
  if (linked) {
    assertLinkable(linked);
    if (owner.channel === 'B2B' && linked.agencyId !== owner.agencyId) throw new AppError('NOT_FOUND', 'Booking not found');
  }

  // The same trip already insured by this contact and not cancelled (a double submit, or a second policy): refuse.
  const [dup] = await db()
    .select({ ref: schema.bookings.reference })
    .from(schema.bookings)
    .innerJoin(I, eq(I.bookingId, schema.bookings.id))
    .where(and(eq(schema.bookings.contactEmail, input.contact.email), eq(I.startDate, q.startDate), eq(I.endDate, q.endDate), inArray(schema.bookings.status, ['PASSENGER_DETAILS_SUBMITTED', ...PRODUCT_LIFECYCLES.INSURANCE.activeStatuses, 'TICKETED'])))
    .limit(1);
  if (dup) throw new AppError('CONFLICT', `You already have insurance ${dup.ref} for these dates.`, { reference: dup.ref });

  const shownPrice = pricePlan(shown, options, row.zone, await basisFor(row, ownerOf(owner)), (row.fx as FxSnapshot | null)?.appliedRate ?? null, row.supplier).totals.sellingPrice;
  const fresh = await recheck(s, row, ownerOf(owner), options);
  if (fresh.priced.totals.sellingPrice !== shownPrice) {
    throw new AppError('FARE_CHANGED', 'The insurer has changed the premium for this plan.', { previousTotal: shownPrice, newTotal: fresh.priced.totals.sellingPrice, offerId: row.id });
  }
  const plan = fresh.plan;
  const userId = owner.channel === 'B2C' ? (owner.userId ?? null) : null;
  const adults = q.ages.filter((a) => a >= ADULT_FROM).length;
  try {
    const booking = await db().transaction(async (tx) => {
      let held: HeldCoupon | null = null;
      let priced = fresh.priced;
      if (input.couponCode) {
        held = await holdCoupon(tx, input.couponCode, target(owner, row.supplier, row.zone), priced, { userId, email: input.contact.email });
        priced = held.priced;
      }
      const b = await insertBookingHeader(
        tx,
        {
          productType: 'INSURANCE',
          owner,
          idempotencyKey: input.idempotencyKey,
          provider: row.supplier,
          nationality: input.travellers[0].nationality,
          adults,
          children: q.ages.length - adults,
          contactName: input.contact.name,
          contactEmail: input.contact.email,
          contactPhone: input.contact.phone,
          currency: 'NPR',
          ...moneyColumns(priced),
          holdExpiresAt: new Date(Date.now() + ctx.env.INSURANCE_PAYMENT_MINUTES * 60_000),
          ...bookingFxColumns(fresh.fx),
          ...couponColumns(held),
        },
        actor,
      );
      if (held) await recordRedemption(tx, held, b.id);
      await recordQuote(tx, { bookingId: b.id, reason: 'BOOKING', currency: 'NPR', priced, basis: fresh.basis, coupon: held, fx: fresh.fx });
      for (const [i, t] of input.travellers.entries()) {
        const age = q.ages[i];
        await tx.insert(schema.bookingPassengers).values({
          ...passengerDocumentColumns(row.zone === 'NEPAL' ? null : t.document),
          bookingId: b.id,
          position: i,
          paxType: age >= ADULT_FROM ? 'ADULT' : 'CHILD',
          title: t.title,
          firstName: t.firstName.toUpperCase(),
          lastName: t.lastName.toUpperCase(),
          gender: t.title === 'Mr' || t.title === 'Mstr' ? 'MALE' : 'FEMALE',
          nationality: t.nationality,
          dateOfBirth: t.dateOfBirth,
        });
      }
      await tx.insert(I).values({
        bookingId: b.id,
        supplier: row.supplier,
        insurerName: s.insurerName.slice(0, 120),
        planCode: plan.planCode.slice(0, 40),
        planName: plan.name.slice(0, 120),
        tier: plan.tier,
        zone: row.zone,
        countries: q.countries,
        startDate: q.startDate,
        endDate: q.endDate,
        days: insuranceDays(q.startDate, q.endDate),
        quoteKey: plan.quoteKey,
        options: plan.options.filter((o) => options.includes(o.code)).map((o) => ({ code: o.code, label: o.label, premium: r2(o.premiums.reduce((a, c) => a + c, 0)) })),
        covers: plan.covers,
        excess: plan.excess,
        premiums: plan.premiums,
        freeLookDays: plan.freeLookDays,
        wordingUrl: plan.wordingUrl,
        supplierCurrency: plan.currency,
        supplierTotal: fresh.supplierTotal,
        testInventory: isTest(s),
        linkedBookingId: linked?.id ?? null,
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

// ---------------------------------------------------------------- issue (after payment)

async function policyRow(bookingId: string, d: Tx | ReturnType<typeof db> = db()) {
  const [p] = await d.select().from(I).where(eq(I.bookingId, bookingId));
  if (!p) throw new AppError('NOT_FOUND', 'Insurance details missing for this booking');
  return p;
}

async function lookup(s: IInsuranceSupplier, b: BookingRow): Promise<SupplierPolicyResult | null> {
  try {
    const p = await policyRow(b.id);
    if (p.policyNumber) return await s.getPolicy(p.policyNumber);
    return s.capabilities.policyLookup ? await s.findPolicy(b.providerTransactionId) : null;
  } catch (e) {
    logger.warn({ err: e, bookingId: b.id }, 'Insurance policy lookup failed');
    return null;
  }
}

const pending = (bookingId: string, message: string) => db().update(schema.bookings).set({ lastError: message.slice(0, 500), updatedAt: new Date() }).where(eq(schema.bookings.id, bookingId));

/**
 * Issue a paid policy with the insurer (the insurance "ticket issue"). Only the caller that wins the claim asks the
 * insurer; a retry after a failure looks the policy up first; an unclear answer is looked up by our reference.
 */
export async function issueInsurancePolicy(ctx: AppContext, bookingId: string, actor: Actor): Promise<void> {
  const b = await getBookingById(bookingId);
  const s = ctx.insurers.get(b.provider);
  if (b.status === 'TICKETING_FAILED') {
    const looked = await lookup(s, b);
    if (looked?.status === 'ISSUED') return recordIssued(bookingId, looked, 'TICKETING_FAILED', actor);
  }
  await claimIssuance(b, actor);
  const p = await policyRow(bookingId);
  const pax = await db().select().from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, bookingId)).orderBy(schema.bookingPassengers.position);
  let res: SupplierPolicyResult;
  try {
    res = await s.issue({
      bookingId,
      quoteKey: p.quoteKey,
      options: (p.options as { code: string }[]).map((o) => o.code),
      reference: b.providerTransactionId,
      holder: { name: b.contactName, email: b.contactEmail, phone: b.contactPhone },
      travellers: await Promise.all(
        pax.map(async (x) => ({ title: x.title, firstName: x.firstName, lastName: x.lastName, dateOfBirth: x.dateOfBirth ?? '', passportNumber: await passengerDocumentNumber(x.id), passportCountry: x.documentCountry })),
      ),
      expectedTotal: p.supplierTotal,
      currency: p.supplierCurrency,
    });
  } catch (e) {
    // No clear answer: the policy may have been issued. Look for it by our reference; never issue it twice.
    const found = s.capabilities.policyLookup ? await s.findPolicy(b.providerTransactionId).catch(() => null) : null;
    if (!found) {
      logger.warn({ err: e, bookingId }, 'Policy issue gave no clear answer');
      await pending(bookingId, isAppError(e) ? e.message : 'No answer from the insurer');
      return;
    }
    res = found;
  }
  await applyResult(bookingId, res, actor);
}

async function applyResult(bookingId: string, res: SupplierPolicyResult, actor: Actor) {
  if (res.status === 'ISSUED') return recordIssued(bookingId, res, 'TICKET_ISSUANCE_PENDING', actor);
  if (res.status === 'FAILED' || res.status === 'PRICE_CHANGED' || res.status === 'CANCELLED') {
    const msg = res.status === 'PRICE_CHANGED' ? `The insurer’s premium changed after payment${res.total !== null ? ` (now ${res.currency} ${res.total})` : ''}` : (res.message ?? 'The insurer refused to issue the policy');
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, msg, { lastError: msg.slice(0, 500) });
    return;
  }
  // PENDING (referred to an underwriter): not issued yet. Reconciliation looks again.
  if (res.policyNumber) await db().update(I).set({ policyNumber: res.policyNumber.slice(0, 60), updatedAt: new Date() }).where(eq(I.bookingId, bookingId));
  await pending(bookingId, res.message ?? 'Awaiting the insurer');
}

async function recordIssued(bookingId: string, res: SupplierPolicyResult, from: 'TICKET_ISSUANCE_PENDING' | 'TICKETING_FAILED', actor: Actor) {
  const p = await policyRow(bookingId);
  const at = res.issuedAt ?? new Date();
  const until = freeLookUntil(nepalDate(at), p.startDate, p.freeLookDays);
  try {
    await db().transaction(async (tx) => {
      await tx
        .update(I)
        .set({ policyNumber: res.policyNumber?.slice(0, 60) ?? p.policyNumber, certificateUrl: res.certificateUrl, issuedAt: at, freeLookUntil: until, updatedAt: new Date() })
        .where(eq(I.bookingId, bookingId));
      const charged = res.total !== null && res.currency === p.supplierCurrency && Math.abs(res.total - p.supplierTotal) > 0.009 ? ` (insurer charged ${p.supplierCurrency} ${res.total}, booked at ${p.supplierTotal})` : '';
      await transition(tx, bookingId, from, 'TICKETED', actor, `Policy issued${res.policyNumber ? `: ${res.policyNumber}` : ''}${charged}`, { pnr: res.policyNumber?.slice(0, 20) ?? null, lastError: null });
    });
  } catch (e) {
    if (isAppError(e) && e.code === 'INVALID_STATE_TRANSITION') {
      logger.info({ bookingId }, 'Policy issue already recorded');
      return;
    }
    throw e;
  }
  await syncBookingLedgerSafe(bookingId);
}

/** Resolve a booking stuck between payment and issue (reconciliation job): look the policy up. */
export async function reconcileInsuranceIssue(ctx: AppContext, bookingId: string, actor: Actor = { type: 'system' }): Promise<string> {
  const b = await getBookingById(bookingId);
  if (b.status === 'PAYMENT_SUCCESS') {
    await issueInsurancePolicy(ctx, bookingId, actor);
    return (await getBookingById(bookingId)).status;
  }
  if (b.status !== 'TICKET_ISSUANCE_PENDING') return b.status;
  const looked = await lookup(ctx.insurers.get(b.provider), b);
  await db()
    .update(schema.bookings)
    .set({ reconcileAttempts: sql`${schema.bookings.reconcileAttempts} + 1` })
    .where(eq(schema.bookings.id, bookingId));
  if (looked && (looked.status === 'ISSUED' || looked.status === 'FAILED' || looked.status === 'CANCELLED')) await applyResult(bookingId, looked, actor);
  else if (b.reconcileAttempts + 1 >= ctx.env.TICKETING_MAX_LOOKUPS) {
    await transition(db(), bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', actor, 'The insurer did not issue the policy — manual check required', { lastError: 'UNCONFIRMED_ISSUANCE' });
  }
  return (await getBookingById(bookingId)).status;
}

// ---------------------------------------------------------------- cancellation (free-look)

const NONE = { chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 };

/** The customer's refund for an insurer refund: what they paid, less our service fee and anything the insurer keeps. */
function customerRefund(b: BookingRow, p: typeof I.$inferSelect, supplierRefund: number) {
  const rate = b.fxRate ?? 1;
  const charge = r2(Math.max(0, p.supplierTotal - supplierRefund) * rate);
  const fee = retainedServiceFee(b);
  return { charge, fee, refund: Math.max(0, r2(b.totalAmount - fee - charge)) };
}

/** What cancelling an issued policy would do now: the insurer says whether the free-look period still applies. */
export async function quoteInsuranceCancellation(ctx: AppContext, b: BookingRow): Promise<CancellationQuote> {
  const s = ctx.insurers.get(b.provider);
  const p = await policyRow(b.id);
  if (!s.capabilities.cancellation || !p.policyNumber) return { mode: 'REQUEST', reason: null, ...NONE };
  const q = await s.quoteCancellation(p.policyNumber);
  if (!q.allowed) return { mode: 'NONE', reason: q.reason, ...NONE };
  if (q.currency !== p.supplierCurrency) return { mode: 'REQUEST', reason: null, ...NONE };
  const { charge, fee, refund } = customerRefund(b, p, q.refund);
  return { mode: 'INSTANT', reason: charge <= 0 ? 'Free-look period: the premium is refunded in full.' : 'The insurer keeps part of the premium.', chargePercent: null, operatorCharge: charge, serviceFee: fee, refundAmount: refund };
}

/**
 * Cancel an insurance booking. Unpaid: cancelled at once (nothing is issued). Issued: cancelled with the insurer during
 * the free-look period, and the premium (less our service fee) queued for refund. Where the insurer can't cancel online,
 * or doesn't answer clearly, a request goes to Operations.
 */
export async function cancelInsuranceBooking(ctx: AppContext, reference: string, reason: string | null, actor: Actor): Promise<BookingRow> {
  const b = await getBookingByRef(reference);
  if (b.productType !== 'INSURANCE') throw new AppError('VALIDATION_ERROR', 'Not an insurance booking');
  const status = b.status as BookingStatus;
  if (['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_FAILED'].includes(status)) {
    await transition(db(), b.id, status, 'CANCELLED', actor, reason ?? 'Cancelled before payment');
    return getBookingById(b.id);
  }
  if (status !== 'TICKETED') throw new AppError('INVALID_STATE_TRANSITION', `A booking that is "${status}" cannot be cancelled online. Please contact support.`);
  const s = ctx.insurers.get(b.provider);
  const p = await policyRow(b.id);
  const request = async (note: string) => {
    await db().transaction(async (tx) => {
      await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'REQUESTED', reason, requestedBy: actor.type, resolutionNote: null });
      await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? note);
    });
    return getBookingById(b.id);
  };
  if (!s.capabilities.cancellation || !p.policyNumber) return request('Cancellation requested');
  const q = await s.quoteCancellation(p.policyNumber);
  if (!q.allowed) throw new AppError('CONFLICT', q.reason);
  if (q.currency !== p.supplierCurrency) return request('Cancellation requested (refund to be checked by our team)');
  const res = await s.cancel(p.policyNumber);
  if (res.status === 'FAILED') throw new AppError('PROVIDER_REJECTED', res.message ?? 'The insurer could not cancel this policy. Please contact support.');
  if (res.status === 'PENDING') return request('Cancellation sent to the insurer; awaiting its confirmation');

  const { charge, fee, refund } = customerRefund(b, p, res.refund);
  await db().transaction(async (tx) => {
    const note = `Policy ${p.policyNumber} cancelled with the insurer${res.cancellationReference ? ` (${res.cancellationReference})` : ''} in the free-look period: insurer refund ${p.supplierCurrency} ${res.refund} of ${p.supplierTotal}${charge > 0 ? ` (NPR ${charge} kept)` : ''}, service fee NPR ${fee} kept, refund NPR ${refund}`;
    await tx.insert(schema.cancellations).values({ bookingId: b.id, status: 'APPROVED', reason, requestedBy: actor.type, resolutionNote: note, resolvedAt: new Date() });
    await tx.update(I).set({ cancellationReference: res.cancellationReference?.slice(0, 80) ?? null, supplierRefund: res.refund, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(I.bookingId, b.id));
    await transition(tx, b.id, 'TICKETED', 'CANCELLATION_REQUESTED', actor, reason ?? 'Cancellation requested');
    await transition(tx, b.id, 'CANCELLATION_REQUESTED', 'CANCELLED', { type: 'system' }, note);
    if (refund > 0) {
      const [paid] = await tx.select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')));
      if (paid) await queueRefund(tx, { bookingId: b.id, payment: paid, amount: Math.min(refund, paid.verifiedAmount ?? paid.amount), reason: 'Insurance policy cancelled', actor: { type: 'system' }, from: 'CANCELLED' });
    }
  });
  await syncBookingLedgerSafe(b.id);
  return getBookingById(b.id);
}

// ---------------------------------------------------------------- the add-on: a trip from a flight or tour

/** Live policies bought for a booking (references). */
async function policiesFor(bookingId: string): Promise<string[]> {
  const rows = await db()
    .select({ ref: schema.bookings.reference })
    .from(I)
    .innerJoin(schema.bookings, eq(schema.bookings.id, I.bookingId))
    .where(and(eq(I.linkedBookingId, bookingId), inArray(schema.bookings.status, ['PASSENGER_DETAILS_SUBMITTED', ...PRODUCT_LIFECYCLES.INSURANCE.activeStatuses, 'TICKETED', 'CANCELLATION_REQUESTED'])));
  return rows.map((r) => r.ref);
}

/**
 * The trip to insure from an international flight or a tour the caller may see: countries, dates and travellers. Null
 * when the booking isn't one insurance is offered for (a domestic flight, or a trip that has already started).
 */
export async function insuranceTripPrefill(ctx: AppContext, b: BookingRow): Promise<InsuranceTripPrefill | null> {
  try {
    assertLinkable(b);
  } catch {
    return null;
  }
  const pax = await db().select().from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, b.id)).orderBy(schema.bookingPassengers.position);
  let out: Omit<InsuranceTripPrefill, 'travellers' | 'existingPolicies'> & { ages?: (number | null)[] };
  if (b.productType === 'TOUR') {
    const [t] = await db()
      .select({ title: schema.bookingTours.title, destination: schema.bookingTours.destination, start: schema.bookingTours.departureDate, end: schema.bookingTours.endDate, travellers: schema.bookingTours.travellers, country: schema.tourPackages.country })
      .from(schema.bookingTours)
      .leftJoin(schema.tourPackages, eq(schema.tourPackages.code, schema.bookingTours.packageCode))
      .where(eq(schema.bookingTours.bookingId, b.id));
    if (!t) return null;
    out = { reference: b.reference, productType: 'TOUR', label: `${t.title}, ${t.destination}`, countries: [t.country ?? 'NP'], startDate: t.start, endDate: t.end, ages: (t.travellers as { age: number | null }[]).map((x) => x.age ?? null) };
  } else {
    const intl = await loadIntlDetails(ctx, b);
    if (!intl || !intl.slices.length) return null;
    const out0 = intl.slices[0];
    const last = intl.slices[intl.slices.length - 1];
    const lastSeg = last.segments[last.segments.length - 1];
    const codes = [...new Set(intl.slices.flatMap((s) => s.segments.map((g) => g.destination)))];
    const airports = codes.length ? await db().select({ code: schema.airports.code, country: schema.airports.country }).from(schema.airports).where(inArray(schema.airports.code, codes)) : [];
    const countries = [...new Set(airports.map((a) => a.country).filter((c): c is string => !!c && c !== 'NP'))].slice(0, 5);
    const end = intl.slices.length > 1 ? lastSeg.arrivalDate : out0.segments[out0.segments.length - 1].arrivalDate;
    out = { reference: b.reference, productType: 'FLIGHT', label: `${out0.origin} → ${out0.destination}${intl.slices.length > 1 ? ' (return)' : ''}`, countries: countries.length ? countries : ['NP'], startDate: out0.departureDate, endDate: end < out0.departureDate ? out0.departureDate : end };
  }
  if (out.startDate < nepalToday()) return null;
  const { ages, ...trip } = out;
  return {
    ...trip,
    travellers: pax.map((p, i) => ({ title: p.title, firstName: p.firstName, lastName: p.lastName, dateOfBirth: p.dateOfBirth ?? null, age: p.dateOfBirth ? ageOn(p.dateOfBirth, trip.startDate) : (ages?.[i] ?? null) })),
    existingPolicies: await policiesFor(b.id),
  };
}

// ---------------------------------------------------------------- views

export async function loadInsuranceDetails(b: Pick<BookingRow, 'id' | 'productType'>): Promise<InsuranceBookingDetails | null> {
  if (b.productType !== 'INSURANCE') return null;
  const [p] = await db().select().from(I).where(eq(I.bookingId, b.id));
  if (!p) return null;
  const pax = await db().select().from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, b.id)).orderBy(schema.bookingPassengers.position);
  const [linked] = p.linkedBookingId ? await db().select({ ref: schema.bookings.reference, productType: schema.bookings.productType, id: schema.bookings.id }).from(schema.bookings).where(eq(schema.bookings.id, p.linkedBookingId)) : [];
  let linkedLabel = '';
  if (linked) {
    if (linked.productType === 'TOUR') {
      const [t] = await db().select({ title: schema.bookingTours.title, d: schema.bookingTours.destination }).from(schema.bookingTours).where(eq(schema.bookingTours.bookingId, linked.id));
      linkedLabel = t ? `Tour: ${t.title}, ${t.d}` : 'Tour';
    } else {
      const [s] = await db().select({ o: schema.bookingSegments.origin, d: schema.bookingSegments.destination }).from(schema.bookingSegments).where(eq(schema.bookingSegments.bookingId, linked.id)).limit(1);
      linkedLabel = s ? `Flight: ${s.o} → ${s.d}` : 'Flight';
    }
  }
  const zone = p.zone as InsuranceZone;
  const until = p.freeLookUntil ?? null;
  return {
    supplier: p.supplier,
    testInventory: p.testInventory,
    insurerName: p.insurerName,
    planCode: p.planCode,
    planName: p.planName,
    tier: p.tier as InsuranceTier,
    zone,
    zoneLabel: INSURANCE_ZONE_LABELS[zone] ?? zone,
    countries: (p.countries as string[]).map((c) => ({ code: c, name: countryName(c) })),
    startDate: p.startDate,
    endDate: p.endDate,
    days: p.days,
    travellers: pax.map((x) => ({ name: `${x.title} ${x.firstName} ${x.lastName}`, dateOfBirth: x.dateOfBirth ?? '', age: x.dateOfBirth ? ageOn(x.dateOfBirth, p.startDate) : 0, passportLast4: x.documentNumberLast4 ?? null })),
    covers: coverViews({ covers: p.covers as SupplierInsurancePlan['covers'] }),
    excess: (p.excess as InsuranceBookingDetails['excess']) ?? null,
    options: (p.options as { code: string; label: string }[]).map((o) => ({ code: o.code, label: o.label })),
    freeLookDays: p.freeLookDays,
    freeLookUntil: until,
    cancellation: insuranceCancellationTerms(p.freeLookDays, until),
    wordingUrl: p.wordingUrl,
    policyNumber: p.policyNumber,
    certificateUrl: p.certificateUrl,
    issuedAt: p.issuedAt?.toISOString() ?? null,
    cancelledAt: p.cancelledAt?.toISOString() ?? null,
    linkedBooking: linked ? { reference: linked.ref, productType: linked.productType, label: linkedLabel } : null,
  };
}

/** "Plan, zone" for lists, by booking id. */
export async function insuranceLabels(ids: string[]): Promise<Map<string, { label: string; startDate: string; endDate: string; plan: string; zone: string; travellers: number }>> {
  if (!ids.length) return new Map();
  const rows = await db()
    .select({ id: I.bookingId, plan: I.planName, zone: I.zone, start: I.startDate, end: I.endDate, n: sql<number>`(select count(*)::int from booking_passengers bp where bp.booking_id = "booking_insurance"."booking_id")` })
    .from(I)
    .where(inArray(I.bookingId, ids));
  return new Map(
    rows.map((r) => [r.id, { label: `${r.plan}, ${INSURANCE_ZONE_LABELS[r.zone as InsuranceZone] ?? r.zone}`, startDate: r.start, endDate: r.end, plan: r.plan, zone: INSURANCE_ZONE_LABELS[r.zone as InsuranceZone] ?? r.zone, travellers: Number(r.n) }]),
  );
}

