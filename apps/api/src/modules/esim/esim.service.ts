import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import {
  convertToNpr,
  MAX_ESIMS_PER_BOOKING,
  parseLpa,
  type BookingStatus,
  type EsimBookingDetails,
  type EsimDestination,
  type EsimInstallation,
  type EsimNetwork,
  type EsimPackageKind,
  type EsimPackageView,
  type EsimSearchResponse,
  type EsimUsageView,
  type FxCurrency,
  type FxSnapshot,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Tx } from '../../db/client';
import { AppError, isAppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { personalDataBox } from '../../core/personal-data';
import { transition, type Actor } from '../../core/state-machine';
import type { EsimOrderResult, IEsimSupplier, SupplierEsimPackage } from '../../integrations/esim/types';
import { applyAgencyMarkup, markupPerUnit, markupSetFor, pickMarkupRule } from '../b2b/agency-markup.service';
import { findByIdempotencyKey, insertBookingHeader, queueRefund, type BookingOwner } from '../bookings/orchestrator';
import { getBookingById, getBookingByRef, type BookingRow } from '../bookings/booking-view';
import { bookingFxColumns, quotingRate } from '../finance/exchange-rates.service';
import { enqueueJob } from '../jobs/jobs.service';
import { syncBookingLedgerSafe } from '../ledger/ledger.service';
import { priceBusSeats, type PricedResult } from '../pricing/engine';
import { couponColumns, holdCoupon, recordRedemption, type CouponTarget, type HeldCoupon } from '../pricing/coupons.service';
import { loadRulesFor, recordQuote, type PricingBasis } from '../pricing/pricing.service';
import { claimIssuance } from '../tickets/issuance-claim';

/**
 * Travel eSIM (6.2). The catalogue is synced from each eSIM supplier into `esim_packages`; customers and agencies
 * search it, book a package (paid in rupees at Finance's exchange rate), and once paid the eSIM is ordered from
 * the supplier by a job that retries. A delivery that keeps failing goes to Operations, and is refunded if it
 * isn't fixed within ESIM_AUTO_REFUND_HOURS. An installed eSIM can't be taken back, so a delivered booking can't
 * be cancelled. Talks to suppliers only through `IEsimSupplier`.
 */

const P = schema.esimPackages;
type PackageRow = typeof P.$inferSelect;
type Owner = { channel: 'B2C' | 'B2B'; agencyId: string | null };

export const ESIM_DELIVER_JOB = 'esim.deliver';
const isTest = (s: IEsimSupplier | undefined) => s?.mode() === 'mock';
const ownerOf = (o: BookingOwner): Owner => ({ channel: o.channel, agencyId: o.channel === 'B2B' ? o.agencyId : null });

// ---------------------------------------------------------------- catalogue sync

export interface SyncResult {
  supplier: string;
  ok: boolean;
  added: number;
  updated: number;
  removed: number;
  priceChanges: number;
  dropped: number;
  error: string | null;
}

const packageColumns = (supplier: string, p: SupplierEsimPackage) => ({
  supplier,
  supplierPackageId: p.packageId.slice(0, 160),
  title: p.title.slice(0, 200),
  kind: p.kind,
  destination: p.destination.slice(0, 60),
  destinationName: p.destinationName.slice(0, 120),
  countries: p.countries,
  operatorName: p.operatorName.slice(0, 120),
  dataMb: p.dataMb,
  unlimited: p.unlimited,
  dataLabel: p.dataLabel.slice(0, 40),
  validityDays: p.validityDays,
  voiceMinutes: p.voiceMinutes,
  sms: p.sms,
  networks: p.networks,
  fairUsage: p.fairUsage,
  kyc: p.kyc,
  rechargeable: p.rechargeable,
  supplierCurrency: p.currency.toUpperCase().slice(0, 3),
  supplierPrice: p.price,
  retailPrice: p.retailPrice,
});

/** Sync one supplier's catalogue. An empty catalogue changes nothing (never hide everything on a bad answer). */
export async function syncSupplierCatalogue(supplier: IEsimSupplier, triggeredBy: string | null = null): Promise<SyncResult> {
  const [run] = await db().insert(schema.esimSyncRuns).values({ supplier: supplier.code, triggeredBy }).returning({ id: schema.esimSyncRuns.id });
  const out: SyncResult = { supplier: supplier.code, ok: false, added: 0, updated: 0, removed: 0, priceChanges: 0, dropped: 0, error: null };
  try {
    const cat = await supplier.listPackages();
    out.dropped = cat.droppedItems;
    if (!cat.packages.length) throw new AppError('PROVIDER_INVALID_RESPONSE', `${supplier.name} returned no packages; the catalogue was left as it was`);
    const now = new Date();
    await db().transaction(async (tx) => {
      const existing = await tx.select({ id: P.id, pkg: P.supplierPackageId, price: P.supplierPrice, currency: P.supplierCurrency, active: P.active }).from(P).where(eq(P.supplier, supplier.code));
      const known = new Map(existing.map((e) => [e.pkg, e]));
      const seen = new Set<string>();
      for (const p of cat.packages) {
        const cols = packageColumns(supplier.code, p);
        if (seen.has(cols.supplierPackageId)) continue;
        seen.add(cols.supplierPackageId);
        const before = known.get(cols.supplierPackageId);
        if (!before) out.added++;
        else {
          out.updated++;
          if (before.currency !== cols.supplierCurrency || Math.abs(before.price - cols.supplierPrice) > 0.00005) out.priceChanges++;
        }
        await tx
          .insert(P)
          .values({ ...cols, active: true, syncedAt: now })
          .onConflictDoUpdate({ target: [P.supplier, P.supplierPackageId], set: { ...cols, active: true, syncedAt: now, updatedAt: now } });
      }
      const gone = existing.filter((e) => e.active && !seen.has(e.pkg)).map((e) => e.id);
      if (gone.length) await tx.update(P).set({ active: false, updatedAt: now }).where(inArray(P.id, gone));
      out.removed = gone.length;
    });
    out.ok = true;
    if (cat.warnings.length) logger.warn({ supplier: supplier.code, warnings: cat.warnings.slice(0, 20) }, 'eSIM catalogue warnings');
  } catch (e) {
    out.error = (e as Error).message.slice(0, 1000);
    logger.error({ err: e, supplier: supplier.code }, 'eSIM catalogue sync failed');
  }
  await db()
    .update(schema.esimSyncRuns)
    .set({ status: out.ok ? 'OK' : 'FAILED', added: out.added, updated: out.updated, removed: out.removed, priceChanges: out.priceChanges, dropped: out.dropped, error: out.error, finishedAt: new Date() })
    .where(eq(schema.esimSyncRuns.id, run.id));
  return out;
}

/** Sync every enabled eSIM supplier (scheduled), or one (Operations' "Sync now"). */
export async function syncEsimCatalogues(ctx: AppContext, opts: { supplier?: string; triggeredBy?: string | null } = {}): Promise<SyncResult[]> {
  const list = opts.supplier ? [ctx.esims.get(opts.supplier)] : ctx.esims.configured();
  const out: SyncResult[] = [];
  for (const s of list) {
    if (!s.isConfigured()) throw new AppError('PROVIDER_NOT_CONFIGURED', `${s.name} is not configured`);
    out.push(await syncSupplierCatalogue(s, opts.triggeredBy ?? null));
  }
  return out;
}

/** Sync suppliers that have never been synced (at boot), so the catalogue isn't empty on a fresh install. */
export async function syncEmptyCatalogues(ctx: AppContext) {
  for (const s of ctx.esims.configured()) {
    const [any] = await db().select({ id: P.id }).from(P).where(eq(P.supplier, s.code)).limit(1);
    if (!any) await syncSupplierCatalogue(s);
  }
}

// ---------------------------------------------------------------- pricing

/** Rupee conversion for one search or booking: one rate per currency, looked up once. */
class Converter {
  private rates = new Map<string, { applied: number; rateId: string } | AppError>();
  async unit(currency: string, amount: number): Promise<{ npr: number; rate: { applied: number; rateId: string } | null }> {
    if (currency === 'NPR') return { npr: amount, rate: null };
    if (!this.rates.has(currency)) {
      try {
        const { row, applied } = await quotingRate(currency);
        this.rates.set(currency, { applied, rateId: row.id });
      } catch (e) {
        if (!isAppError(e)) throw e;
        this.rates.set(currency, e);
      }
    }
    const r = this.rates.get(currency)!;
    if (r instanceof AppError) throw r;
    return { npr: convertToNpr(amount, r.applied), rate: r };
  }
}

async function rulesBasis(owner: Owner, supplierCode: string): Promise<PricingBasis> {
  return {
    channel: owner.channel,
    agencyId: owner.agencyId,
    pricedAt: new Date().toISOString(),
    rules: await loadRulesFor({ productType: 'ESIM', channel: owner.channel, agencyId: owner.agencyId, supplierCode }),
    agencyMarkup: await markupSetFor(owner, 'ESIM'),
  };
}

/** Price `quantity` eSIMs of a package at a rupee unit cost; for an agency with its own markup per eSIM. */
function priceUnits(unitNpr: number, quantity: number, basis: PricingBasis, pkg: Pick<PackageRow, 'supplier' | 'destination' | 'supplierCurrency' | 'supplierPrice'>) {
  const priced = priceBusSeats(Array(quantity).fill(unitNpr), {
    rules: basis.rules,
    context: { productType: 'ESIM', channel: basis.channel, agencyId: basis.agencyId, supplierCode: pkg.supplier, origin: null, destination: pkg.destination, at: new Date(basis.pricedAt) },
    unitLabel: (fare) => (pkg.supplierCurrency === 'NPR' ? `eSIM net price (supplier), NPR ${fare}` : `eSIM net price (supplier), ${pkg.supplierCurrency} ${pkg.supplierPrice} = NPR ${fare}`),
  });
  const set = basis.agencyMarkup;
  const rule = set ? pickMarkupRule(set, null, pkg.destination) : null;
  return { ...applyAgencyMarkup(priced, set, null, pkg.destination), markupPerUnit: set ? markupPerUnit(set, rule, priced.perSeat[0]) : null };
}

/** Bases per supplier for one request (rules are loaded once per supplier). */
class Bases {
  private m = new Map<string, Promise<PricingBasis>>();
  constructor(private readonly owner: Owner) {}
  get(supplier: string) {
    if (!this.m.has(supplier)) this.m.set(supplier, rulesBasis(this.owner, supplier));
    return this.m.get(supplier)!;
  }
}

function toView(row: PackageRow, testInventory: boolean, price: ReturnType<typeof priceUnits>, owner: Owner): EsimPackageView {
  return {
    id: row.id,
    supplier: row.supplier,
    testInventory,
    title: row.title,
    kind: row.kind as EsimPackageKind,
    destination: row.destination,
    destinationName: row.destinationName,
    countries: row.countries as string[],
    operatorName: row.operatorName,
    dataMb: row.dataMb,
    unlimited: row.unlimited,
    dataLabel: row.dataLabel,
    validityDays: row.validityDays,
    voiceMinutes: row.voiceMinutes,
    sms: row.sms,
    networks: row.networks as EsimNetwork[],
    fairUsage: row.fairUsage,
    kyc: row.kyc,
    rechargeable: row.rechargeable,
    price: price.perSeat[0],
    ...(owner.channel === 'B2B' ? { agencyCommission: price.totals.agencyCommission, agencyMarkup: price.markupPerUnit ?? 0 } : {}),
  };
}

/** Packages on sale: in the supplier's catalogue, not hidden, from a supplier open for bookings. */
async function sellableRows(ctx: AppContext, where?: ReturnType<typeof and>) {
  const open = ctx.esims.configured().map((s) => s.code);
  if (!open.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'No eSIM supplier is connected yet. eSIMs are unavailable.');
  return db()
    .select()
    .from(P)
    .where(and(eq(P.active, true), eq(P.hidden, false), inArray(P.supplier, open), where))
    .orderBy(asc(P.supplierPrice));
}

/** Price rows for an owner; rows that can't be priced (no exchange rate) are left out. */
async function priceRows(ctx: AppContext, rows: PackageRow[], owner: Owner) {
  const conv = new Converter();
  const bases = new Bases(owner);
  const out: { row: PackageRow; view: EsimPackageView }[] = [];
  let fxError: AppError | null = null;
  for (const row of rows) {
    try {
      const { npr } = await conv.unit(row.supplierCurrency, row.supplierPrice);
      const price = priceUnits(npr, 1, await bases.get(row.supplier), row);
      out.push({ row, view: toView(row, isTest(ctx.esims.all().find((s) => s.code === row.supplier)), price, owner) });
    } catch (e) {
      if (isAppError(e) && e.code === 'FX_RATE_UNAVAILABLE') fxError = e;
      else throw e;
    }
  }
  if (!out.length && fxError) throw fxError;
  return out;
}

const COUNTRY = /^[A-Z]{2}$/;
const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const countryName = (code: string) => {
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
};

/**
 * Where eSIMs can be bought: every country with a package of its own or covered by a regional or global one, and
 * the regions themselves. `priceFrom` is the cheapest package that works there.
 */
export async function listEsimDestinations(ctx: AppContext, owner: Owner): Promise<EsimDestination[]> {
  const priced = await priceRows(ctx, await sellableRows(ctx), owner);
  const map = new Map<string, EsimDestination>();
  const add = (code: string, name: string, kind: EsimPackageKind, countries: string[], price: number) => {
    const d = map.get(code);
    if (!d) map.set(code, { code, name, kind, countries, packages: 1, priceFrom: price });
    else {
      d.packages++;
      d.priceFrom = Math.min(d.priceFrom, price);
    }
  };
  for (const { row, view } of priced) {
    const countries = row.countries as string[];
    if (row.kind === 'LOCAL') add(row.destination, row.destinationName, 'LOCAL', [], view.price);
    else {
      add(row.destination, row.destinationName, row.kind as EsimPackageKind, countries, view.price);
      for (const c of countries) add(c, countryName(c), 'LOCAL', [], view.price);
    }
  }
  return [...map.values()].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'LOCAL' ? -1 : b.kind === 'LOCAL' ? 1 : a.kind.localeCompare(b.kind)));
}

/** Packages for a country (its own, then regional and global ones that cover it) or for a region. */
export async function searchEsimPackages(ctx: AppContext, destination: string, owner: Owner): Promise<EsimSearchResponse> {
  const code = destination.trim();
  if (!/^[A-Za-z0-9-]{2,60}$/.test(code)) throw new AppError('VALIDATION_ERROR', 'Choose a country or region');
  const country = COUNTRY.test(code.toUpperCase()) && code.length === 2 ? code.toUpperCase() : null;
  const rows = await sellableRows(ctx, country ? sql`(${P.destination} = ${country} or ${P.countries} @> ${JSON.stringify([country])}::jsonb)` : eq(P.destination, code.toLowerCase()));
  const priced = await priceRows(ctx, rows, owner);
  const rank = (k: string) => (k === 'LOCAL' ? 0 : k === 'REGIONAL' ? 1 : 2);
  const packages = priced.map((p) => p.view).sort((a, b) => rank(a.kind) - rank(b.kind) || a.price - b.price || a.validityDays - b.validityDays);
  const first = priced[0]?.row;
  const dest: EsimDestination | null = !priced.length
    ? null
    : country
      ? { code: country, name: priced.find((p) => p.row.destination === country)?.row.destinationName ?? countryName(country), kind: 'LOCAL', countries: [], packages: packages.length, priceFrom: Math.min(...packages.map((p) => p.price)) }
      : { code: first!.destination, name: first!.destinationName, kind: first!.kind as EsimPackageKind, countries: first!.countries as string[], packages: packages.length, priceFrom: Math.min(...packages.map((p) => p.price)) };
  const [last] = await db().select({ at: sql<string | null>`max(${P.syncedAt})::text` }).from(P);
  return { destination: dest, packages, syncedAt: last?.at ? new Date(last.at).toISOString() : null };
}

async function packageRow(id: string): Promise<PackageRow> {
  const [row] = /^[0-9a-f-]{36}$/i.test(id) ? await db().select().from(P).where(eq(P.id, id)) : [];
  if (!row) throw new AppError('NOT_FOUND', 'This eSIM package is no longer available.');
  return row;
}

function assertSellable(ctx: AppContext, row: PackageRow) {
  if (!row.active || row.hidden) throw new AppError('OFFER_EXPIRED', 'This eSIM package is no longer on sale. Please choose another.');
  if (!ctx.esims.isEnabled(row.supplier) || !ctx.esims.get(row.supplier).isConfigured()) {
    throw new AppError('PROVIDER_NOT_CONFIGURED', 'This eSIM supplier is not taking orders right now. Please choose another package.');
  }
}

export async function getEsimPackage(ctx: AppContext, id: string, owner: Owner): Promise<EsimPackageView> {
  const row = await packageRow(id);
  assertSellable(ctx, row);
  const [p] = await priceRows(ctx, [row], owner);
  if (!p) throw new AppError('FX_RATE_UNAVAILABLE', 'This package can’t be priced right now.');
  return p.view;
}

const esimTarget = (owner: BookingOwner, row: PackageRow): CouponTarget => ({ productType: 'ESIM', channel: owner.channel, supplierCode: row.supplier, origin: null, destination: row.destination });

/** Price for the checkout's coupon preview: the same calculation `createEsimBooking` makes. */
export async function priceEsimSelection(ctx: AppContext, input: { packageId: string; quantity: number }, owner: BookingOwner) {
  const row = await packageRow(input.packageId);
  assertSellable(ctx, row);
  const quantity = checkQuantity(input.quantity);
  const { npr } = await new Converter().unit(row.supplierCurrency, row.supplierPrice);
  const priced = priceUnits(npr, quantity, await rulesBasis(ownerOf(owner), row.supplier), row);
  return { priced, target: esimTarget(owner, row), currency: 'NPR' };
}

function checkQuantity(q: number) {
  if (!Number.isInteger(q) || q < 1 || q > MAX_ESIMS_PER_BOOKING) throw new AppError('VALIDATION_ERROR', `Choose between 1 and ${MAX_ESIMS_PER_BOOKING} eSIMs.`);
  return q;
}

// ---------------------------------------------------------------- booking

export interface CreateEsimBookingInput {
  packageId: string;
  quantity: number;
  contact: { name: string; email: string; phone: string };
  idempotencyKey: string;
  owner: BookingOwner;
  couponCode?: string | null;
}

/**
 * Create an eSIM booking. Nothing is held with the supplier: the booking waits for payment for
 * ESIM_PAYMENT_MINUTES, priced from the synced catalogue at today's exchange rate, and the eSIM is ordered once
 * the payment is verified. The price is never taken from the browser.
 */
export async function createEsimBooking(ctx: AppContext, input: CreateEsimBookingInput, actor: Actor): Promise<BookingRow> {
  const existing = await findByIdempotencyKey(input.idempotencyKey);
  if (existing) return existing;
  const row = await packageRow(input.packageId);
  assertSellable(ctx, row);
  const quantity = checkQuantity(input.quantity);
  const supplier = ctx.esims.get(row.supplier);
  const conv = new Converter();
  const { npr, rate } = await conv.unit(row.supplierCurrency, row.supplierPrice);
  const basis = await rulesBasis(ownerOf(input.owner), row.supplier);
  const unpriced = priceUnits(npr, quantity, basis, row);
  const fx: FxSnapshot | null = rate ? { currency: row.supplierCurrency as FxCurrency, supplierAmount: Math.round(row.supplierPrice * quantity * 10000) / 10000, appliedRate: rate.applied, rateId: rate.rateId } : null;
  const userId = input.owner.channel === 'B2C' ? (input.owner.userId ?? null) : null;
  try {
    const booking = await db().transaction(async (tx) => {
      let held: HeldCoupon | null = null;
      let pricing: PricedResult = unpriced;
      if (input.couponCode) {
        held = await holdCoupon(tx, input.couponCode, esimTarget(input.owner, row), unpriced, { userId, email: input.contact.email });
        pricing = held.priced;
      }
      const b = await insertBookingHeader(
        tx,
        {
          productType: 'ESIM',
          owner: input.owner,
          idempotencyKey: input.idempotencyKey,
          provider: row.supplier,
          adults: quantity,
          children: 0,
          contactName: input.contact.name,
          contactEmail: input.contact.email,
          contactPhone: input.contact.phone,
          currency: 'NPR',
          netFareTotal: pricing.totals.supplierCost,
          markupTotal: pricing.totals.markup,
          serviceFeeTotal: pricing.totals.serviceFee,
          discountTotal: pricing.totals.discount,
          agencyCommissionTotal: pricing.totals.agencyCommission,
          agencyMarkupTotal: pricing.agencyMarkup ?? 0,
          totalAmount: pricing.totals.sellingPrice,
          fareBreakdown: pricing.breakdown,
          holdExpiresAt: new Date(Date.now() + ctx.env.ESIM_PAYMENT_MINUTES * 60_000),
          ...bookingFxColumns(fx),
          ...couponColumns(held),
        },
        actor,
      );
      if (held) await recordRedemption(tx, held, b.id);
      await recordQuote(tx, { bookingId: b.id, reason: 'BOOKING', currency: 'NPR', priced: pricing, basis, coupon: held, fx });
      await tx.insert(schema.bookingEsims).values({
        bookingId: b.id,
        packageId: row.id,
        supplierPackageId: row.supplierPackageId,
        packageTitle: row.title,
        kind: row.kind,
        destination: row.destination,
        destinationName: row.destinationName,
        countries: row.countries,
        operatorName: row.operatorName,
        dataLabel: row.dataLabel,
        unlimited: row.unlimited,
        validityDays: row.validityDays,
        quantity,
        unitSupplierPrice: row.supplierPrice,
        supplierCurrency: row.supplierCurrency,
        packageSnapshot: { ...row, testInventory: isTest(supplier) },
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

// ---------------------------------------------------------------- delivery

async function esimOf(bookingId: string, d: Tx | ReturnType<typeof db> = db()) {
  const [e] = await d.select().from(schema.bookingEsims).where(eq(schema.bookingEsims.bookingId, bookingId));
  if (!e) throw new AppError('NOT_FOUND', 'eSIM details missing for this booking');
  return e;
}

/** Our order reference for the current attempt: a retry from Operations gets a fresh one. */
const orderReference = (b: BookingRow) => `${b.providerTransactionId}-${b.ticketingAttempts}`;

/**
 * Start delivering a paid eSIM booking (the eSIM "ticket issue"): claim it, then queue the delivery job, which
 * orders from the supplier with retries. Called by the payment flow via `issueTickets`, and by Operations' retry.
 */
export async function deliverEsimBooking(ctx: AppContext, bookingId: string, actor: Actor): Promise<void> {
  const booking = await getBookingById(bookingId);
  if (booking.status === 'TICKETING_FAILED') {
    // The last attempt may have gone through after all.
    const looked = await safeLookup(ctx, booking);
    if (looked?.outcome === 'DELIVERED') return recordDelivered(bookingId, looked, 'TICKETING_FAILED', actor);
  }
  await claimIssuance(booking, actor);
  await queueDelivery(ctx, await getBookingById(bookingId));
}

async function queueDelivery(ctx: AppContext, b: BookingRow, suffix = '') {
  await db().update(schema.bookingEsims).set({ failedAt: null }).where(eq(schema.bookingEsims.bookingId, b.id));
  await enqueueJob(db(), ESIM_DELIVER_JOB, { bookingId: b.id, reference: orderReference(b) }, { maxAttempts: ctx.env.ESIM_DELIVERY_ATTEMPTS, dedupeKey: `${ESIM_DELIVER_JOB}:${b.id}:${b.ticketingAttempts}${suffix}` });
}

async function safeLookup(ctx: AppContext, b: BookingRow, reference = orderReference(b)): Promise<EsimOrderResult | null> {
  const supplier = ctx.esims.all().find((s) => s.code === b.provider);
  if (!supplier?.capabilities.orderLookup) return null;
  try {
    return await supplier.lookupOrder(reference, b.id);
  } catch (e) {
    logger.warn({ err: e, bookingId: b.id }, 'eSIM order lookup failed');
    return null;
  }
}

/**
 * The delivery job: look the order up first (a previous attempt may have placed it), otherwise order. Throws to
 * be retried with backoff (no answer, still processing, out of stock); a permanent refusal stops at once.
 */
export async function runDelivery(ctx: AppContext, payload: { bookingId: string; reference?: string }): Promise<string> {
  const b = await getBookingById(payload.bookingId);
  if (b.status !== 'TICKET_ISSUANCE_PENDING') return `skipped: ${b.status}`;
  const supplier = ctx.esims.get(b.provider);
  const e = await esimOf(b.id);
  const reference = payload.reference ?? orderReference(b);
  await db().update(schema.bookingEsims).set({ deliveryAttempts: sql`${schema.bookingEsims.deliveryAttempts} + 1` }).where(eq(schema.bookingEsims.bookingId, b.id));

  let result: EsimOrderResult | null = supplier.capabilities.orderLookup ? await supplier.lookupOrder(reference, b.id) : null;
  if (!result) result = await supplier.order({ bookingId: b.id, packageId: e.supplierPackageId, quantity: e.quantity, reference });

  if (result.outcome === 'DELIVERED') {
    if (result.sims.length !== e.quantity) throw new Error(`The supplier returned ${result.sims.length} of ${e.quantity} eSIMs`);
    await recordDelivered(b.id, result, 'TICKET_ISSUANCE_PENDING', { type: 'system' });
    return 'delivered';
  }
  if (result.outcome === 'FAILED' && !result.retryable) {
    await markDeliveryFailed(b.id, result.message ?? 'The supplier refused the order');
    return 'failed';
  }
  await db().update(schema.bookings).set({ lastError: result.message ?? 'Waiting for the eSIM supplier', updatedAt: new Date() }).where(eq(schema.bookings.id, b.id));
  throw new Error(result.message ?? 'eSIM not delivered yet');
}

/** Every attempt used, or a permanent refusal: Operations takes over (retry, or refund). */
export async function markDeliveryFailed(bookingId: string, message: string) {
  try {
    await db().transaction(async (tx) => {
      await tx.update(schema.bookingEsims).set({ failedAt: new Date() }).where(eq(schema.bookingEsims.bookingId, bookingId));
      await transition(tx, bookingId, 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', { type: 'system' }, `eSIM delivery failed: ${message}`.slice(0, 500), { lastError: message.slice(0, 500) });
    });
  } catch (e) {
    if (!isAppError(e)) throw e;
    logger.info({ bookingId, err: e }, 'eSIM delivery failure not recorded (status changed meanwhile)');
  }
}

const simContext = (id: string) => `esim-sim:${id}`;

interface SimSecrets {
  lpa: string;
  apple: string | null;
  android: string | null;
}

async function recordDelivered(bookingId: string, r: EsimOrderResult, from: 'TICKET_ISSUANCE_PENDING' | 'TICKETING_FAILED', actor: Actor) {
  const box = personalDataBox();
  try {
    await db().transaction(async (tx) => {
      const e = await esimOf(bookingId, tx);
      for (const [i, s] of r.sims.entries()) {
        const id = randomUUID();
        const secrets: SimSecrets = { lpa: s.lpa, apple: s.appleInstallUrl, android: s.androidInstallUrl };
        await tx
          .insert(schema.bookingEsimSims)
          .values({ id, bookingId, position: i, iccid: s.iccid.slice(0, 32), secretsEncrypted: box.seal(JSON.stringify(secrets), simContext(id)).encrypted })
          .onConflictDoNothing();
      }
      await tx
        .update(schema.bookingEsims)
        .set({ supplierOrderId: r.orderId?.slice(0, 60) ?? null, supplierOrderCode: r.orderCode?.slice(0, 60) ?? null, supplierCharged: r.charged, deliveredAt: new Date(), failedAt: null, installation: r.installation })
        .where(eq(schema.bookingEsims.bookingId, bookingId));
      const expected = Math.round(e.unitSupplierPrice * e.quantity * 10000) / 10000;
      const priceNote = r.charged !== null && (r.currency ?? e.supplierCurrency) === e.supplierCurrency && Math.abs(r.charged - expected) > 0.005 ? ` (supplier charged ${e.supplierCurrency} ${r.charged}, booked at ${expected})` : '';
      await transition(tx, bookingId, from, 'TICKETED', actor, `eSIM delivered${r.orderCode ? `, order ${r.orderCode}` : ''}${priceNote}`, { pnr: r.orderCode?.slice(0, 20) ?? null, lastError: null });
    });
  } catch (e) {
    if (isAppError(e) && e.code === 'INVALID_STATE_TRANSITION') {
      logger.info({ bookingId }, 'eSIM already recorded as delivered');
      return;
    }
    throw e;
  }
  await syncBookingLedgerSafe(bookingId);
}

/** Resolve an eSIM booking stuck between payment and delivery (reconciliation job): a delivery job must exist. */
export async function reconcileEsimDelivery(ctx: AppContext, bookingId: string, actor: Actor = { type: 'system' }): Promise<string> {
  const b = await getBookingById(bookingId);
  if (b.status === 'PAYMENT_SUCCESS') {
    await deliverEsimBooking(ctx, bookingId, actor);
    return (await getBookingById(bookingId)).status;
  }
  if (b.status !== 'TICKET_ISSUANCE_PENDING') return b.status;
  const [live] = await db()
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.kind, ESIM_DELIVER_JOB), sql`${schema.jobs.payload}->>'bookingId' = ${bookingId}`, inArray(schema.jobs.status, ['QUEUED', 'RUNNING'])))
    .limit(1);
  if (!live) await queueDelivery(ctx, b, `:r${Date.now()}`);
  return b.status;
}

/**
 * Delivery problems not fixed in time are refunded (hourly). One last lookup first: an eSIM the supplier delivered
 * late is recorded, not refunded. The refund still needs Finance's approval, as every refund does.
 */
export async function refundUndeliveredEsims(ctx: AppContext, now = new Date()): Promise<{ refunded: number; delivered: number }> {
  const cutoff = new Date(now.getTime() - ctx.env.ESIM_AUTO_REFUND_HOURS * 3600_000);
  const rows = await db()
    .select({ id: schema.bookings.id })
    .from(schema.bookings)
    .innerJoin(schema.bookingEsims, eq(schema.bookingEsims.bookingId, schema.bookings.id))
    .where(and(eq(schema.bookings.productType, 'ESIM'), eq(schema.bookings.status, 'TICKETING_FAILED'), lt(schema.bookingEsims.failedAt, cutoff)));
  const out = { refunded: 0, delivered: 0 };
  for (const { id } of rows) {
    const b = await getBookingById(id);
    const looked = await safeLookup(ctx, b);
    if (looked?.outcome === 'DELIVERED') {
      await recordDelivered(id, looked, 'TICKETING_FAILED', { type: 'system' });
      out.delivered++;
      continue;
    }
    try {
      await db().transaction(async (tx) => {
        const [paid] = await tx.select().from(schema.payments).where(and(eq(schema.payments.bookingId, id), eq(schema.payments.status, 'SUCCESS')));
        if (!paid) return;
        await queueRefund(tx, {
          bookingId: id,
          payment: paid,
          reason: 'eSIM could not be delivered',
          actor: { type: 'system' },
          from: 'TICKETING_FAILED',
          transitionReason: `eSIM not delivered within ${ctx.env.ESIM_AUTO_REFUND_HOURS} hours: refund requested`,
        });
        out.refunded++;
      });
    } catch (e) {
      if (!isAppError(e)) throw e;
      logger.info({ bookingId: id, err: e }, 'Undelivered eSIM refund skipped (status changed meanwhile)');
    }
  }
  return out;
}

// ---------------------------------------------------------------- cancellation

/** Before payment: cancelled at once (nothing is held with the supplier). After payment an eSIM can't be cancelled here. */
export async function cancelEsimBooking(reference: string, reason: string | null, actor: Actor): Promise<BookingRow> {
  const b = await getBookingByRef(reference);
  if (b.productType !== 'ESIM') throw new AppError('VALIDATION_ERROR', 'Not an eSIM booking');
  const status = b.status as BookingStatus;
  if (!['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_FAILED'].includes(status)) {
    throw new AppError(
      'CONFLICT',
      status === 'TICKETED' ? 'An eSIM can’t be cancelled once it has been delivered: it can be installed only once and can’t be taken back.' : 'This eSIM booking can’t be cancelled now. Please contact support.',
    );
  }
  await transition(db(), b.id, status, 'CANCELLED', actor, reason ?? 'Cancelled before payment');
  return getBookingById(b.id);
}

// ---------------------------------------------------------------- views

function openSecrets(id: string, sealed: string): SimSecrets | null {
  try {
    return JSON.parse(personalDataBox().open(sealed, simContext(id))) as SimSecrets;
  } catch (e) {
    logger.error({ err: e, simId: id }, 'Could not decrypt eSIM activation details');
    return null;
  }
}

/**
 * eSIM details of a booking. `reveal`: include the activation details and QR codes (the customer, the agency).
 * Operations sees the ICCIDs only.
 */
export async function loadEsimDetails(bookingId: string, opts: { reveal: boolean }): Promise<EsimBookingDetails | null> {
  const [e] = await db().select().from(schema.bookingEsims).where(eq(schema.bookingEsims.bookingId, bookingId));
  if (!e) return null;
  const sims = await db().select().from(schema.bookingEsimSims).where(eq(schema.bookingEsimSims.bookingId, bookingId)).orderBy(asc(schema.bookingEsimSims.position));
  const snap = e.packageSnapshot as { testInventory?: boolean };
  return {
    packageTitle: e.packageTitle,
    operatorName: e.operatorName,
    destinationName: e.destinationName,
    countries: e.countries as string[],
    dataLabel: e.dataLabel,
    unlimited: e.unlimited,
    validityDays: e.validityDays,
    quantity: e.quantity,
    testInventory: Boolean(snap.testInventory),
    delivery: e.deliveredAt ? 'DELIVERED' : e.failedAt ? 'FAILED' : 'PENDING',
    deliveryAttempts: e.deliveryAttempts,
    deliveredAt: e.deliveredAt?.toISOString() ?? null,
    supplierOrderReference: e.supplierOrderCode,
    sims: await Promise.all(
      sims.map(async (s) => {
        const sec = opts.reveal ? openSecrets(s.id, s.secretsEncrypted) : null;
        const lpa = parseLpa(sec?.lpa);
        return {
          iccid: s.iccid,
          qrCodeData: sec?.lpa ?? null,
          qrCodeImage: sec?.lpa ? await QRCode.toDataURL(sec.lpa, { errorCorrectionLevel: 'M', margin: 1, width: 240 }) : null,
          smdpAddress: lpa.smdpAddress,
          activationCode: lpa.activationCode,
          appleInstallUrl: sec?.apple ?? null,
          androidInstallUrl: sec?.android ?? null,
        };
      }),
    ),
    installation: (e.installation as EsimInstallation | null) ?? null,
  };
}

/** Data use of one of the booking's eSIMs, from the supplier. */
export async function esimUsage(ctx: AppContext, b: BookingRow, iccid: string): Promise<EsimUsageView> {
  const [sim] = await db()
    .select({ iccid: schema.bookingEsimSims.iccid })
    .from(schema.bookingEsimSims)
    .where(and(eq(schema.bookingEsimSims.bookingId, b.id), eq(schema.bookingEsimSims.iccid, iccid)));
  if (!sim) throw new AppError('NOT_FOUND', 'eSIM not found on this booking');
  const supplier = ctx.esims.all().find((s) => s.code === b.provider);
  if (!supplier?.capabilities.usage) throw new AppError('CAPABILITY_NOT_SUPPORTED', 'This supplier doesn’t report data use');
  const u = await supplier.usage(iccid);
  return { iccid, ...u, checkedAt: new Date().toISOString() };
}

/** Consumer price per eSIM for Operations' package list; null where it can't be priced (no exchange rate). */
export async function consumerPrices(rows: PackageRow[]): Promise<Map<string, number | null>> {
  const conv = new Converter();
  const bases = new Bases({ channel: 'B2C', agencyId: null });
  const out = new Map<string, number | null>();
  for (const row of rows) {
    try {
      const { npr } = await conv.unit(row.supplierCurrency, row.supplierPrice);
      out.set(row.id, priceUnits(npr, 1, await bases.get(row.supplier), row).perSeat[0]);
    } catch (e) {
      if (!isAppError(e)) throw e;
      out.set(row.id, null);
    }
  }
  return out;
}
