import { currentStorefront } from '../../core/locale';
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import {
  COUPON_CODE_RE,
  COUPON_REFUSALS,
  DEFAULT_COUPON_LIMITS,
  couponAmount,
  normalizeCouponCode,
  type BookingStatus,
  type Channel,
  type CouponCheck,
  type CouponLimits,
  type CouponLimitsView,
  type CouponRedemptionStatus,
  type CouponRedemptionView,
  type CouponRefusal,
  type CouponStatus,
  type CouponTerms,
  type CouponUsage,
  type CouponView,
  type ProductType,
} from '@yatrahyve/shared';
import { db, schema, type Db, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import type { PricedResult } from './engine';

/**
 * Coupons (4.1): checking a code against a booking about to be made, holding a use while the booking is
 * unpaid, and redeeming or giving it back as the booking moves on. See packages/shared/src/coupons.ts for
 * the rules. Coupons are for consumer (B2C) bookings only.
 */

type CouponRow = typeof schema.coupons.$inferSelect;

export function toTerms(r: CouponRow): CouponTerms {
  return {
    code: r.code,
    name: r.name,
    description: r.description,
    calc: r.calc as CouponTerms['calc'],
    value: Number(r.value),
    maxDiscount: r.maxDiscount,
    minSpend: r.minSpend,
    products: (r.products as ProductType[] | null) ?? null,
    supplierCodes: r.supplierCodes ?? null,
    origin: r.origin,
    destination: r.destination,
    audience: r.audience as CouponTerms['audience'],
    validFrom: r.validFrom?.toISOString() ?? null,
    validTo: r.validTo?.toISOString() ?? null,
    maxUses: r.maxUses,
    maxUsesPerCustomer: r.maxUsesPerCustomer,
    budget: r.budget,
  };
}

const refuse = (reason: CouponRefusal) => new AppError('COUPON_NOT_VALID', COUPON_REFUSALS[reason], { reason });
const toP = (n: number) => Math.round(n * 100);
const fromP = (p: number) => Math.round(p) / 100;

/** What a booking is for, as far as a coupon cares. */
export interface CouponTarget {
  productType: ProductType;
  channel: Channel;
  supplierCode: string;
  origin: string | null;
  destination: string | null;
}

/** Who is booking: the account when signed in, and the contact email (the key for guests). */
export interface CouponCustomer {
  userId: string | null;
  /** Unknown at a checkout preview before the contact details are filled in. */
  email: string | null;
}

/** Our own charges on a price: the most a coupon can take off. */
export const marginOf = (p: PricedResult) =>
  fromP(Math.max(0, toP(p.totals.markup) + toP(p.totals.serviceFee) - toP(p.totals.discount) - toP(p.totals.agencyCommission)));

/** The coupon's terms against the booking and its price: no database access. Returns the discount, NPR. */
export function evaluateCoupon(terms: CouponTerms, status: string, target: CouponTarget, priced: PricedResult, at: Date): number {
  // 7.6: YatraHyve's coupons are for its own site, not for agencies' storefronts.
  if (status !== 'ACTIVE' || target.channel !== 'B2C' || currentStorefront()) throw refuse('INACTIVE');
  if (terms.validFrom && new Date(terms.validFrom) > at) throw refuse('NOT_STARTED');
  if (terms.validTo && new Date(terms.validTo) <= at) throw refuse('ENDED');
  if (terms.products && !terms.products.includes(target.productType)) throw refuse('PRODUCT');
  if (terms.supplierCodes && !terms.supplierCodes.includes(target.supplierCode)) throw refuse('SUPPLIER');
  if ((terms.origin && terms.origin !== target.origin) || (terms.destination && terms.destination !== target.destination)) throw refuse('ROUTE');
  const price = priced.totals.sellingPrice;
  if (terms.minSpend != null && price < terms.minSpend) throw refuse('MIN_SPEND');
  const amount = couponAmount(terms, price, marginOf(priced));
  if (amount <= 0) throw refuse('NO_MARGIN');
  return amount;
}

/** The price with a coupon's discount taken off. Per-passenger breakdown and quote lines are unchanged. */
export function applyCoupon(priced: PricedResult, discount: number): PricedResult {
  const d = toP(discount);
  if (d <= 0) return priced;
  const t = priced.totals;
  return {
    ...priced,
    totals: {
      ...t,
      discount: fromP(toP(t.discount) + d),
      sellingPrice: fromP(toP(t.sellingPrice) - d),
      platformRevenue: fromP(toP(t.platformRevenue) - d),
    },
  };
}

const LIVE: CouponRedemptionStatus[] = ['RESERVED', 'REDEEMED'];

async function findCoupon(d: Db | Tx, code: string, lock: boolean) {
  const c = normalizeCouponCode(code);
  if (!COUPON_CODE_RE.test(c)) throw refuse('UNKNOWN');
  const q = d.select().from(schema.coupons).where(eq(schema.coupons.code, c));
  const [row] = lock ? await q.for('update') : await q;
  // A draft has never been offered to anyone: treat it as unknown rather than "not available".
  if (!row || row.status === 'DRAFT') throw refuse('UNKNOWN');
  return row;
}

/**
 * Audience and usage checks. Returns the discount, reduced to what is left of the budget. Run with the
 * coupon row locked (FOR UPDATE) when a use is about to be held, so two bookings can't both take the last one.
 */
async function checkUsage(d: Db | Tx, row: CouponRow, customer: CouponCustomer, discount: number): Promise<number> {
  if (row.audience !== 'EVERYONE' && !customer.userId) throw refuse('SIGN_IN');
  if (row.audience === 'FIRST_BOOKING') {
    const who: SQL[] = [eq(schema.bookings.userId, customer.userId!)];
    if (customer.email) who.push(sql`lower(${schema.bookings.contactEmail}) = ${customer.email.toLowerCase()}`);
    const [paid] = await d
      .select({ id: schema.bookings.id })
      .from(schema.bookings)
      .innerJoin(schema.payments, eq(schema.payments.bookingId, schema.bookings.id))
      .where(and(or(...who), inArray(schema.payments.status, ['SUCCESS', 'REFUNDED'])))
      .limit(1);
    if (paid) throw refuse('FIRST_BOOKING');
  }
  const [used] = await d
    .select({ n: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${schema.couponRedemptions.discount}), 0)::float` })
    .from(schema.couponRedemptions)
    .where(and(eq(schema.couponRedemptions.couponId, row.id), inArray(schema.couponRedemptions.status, LIVE)));
  if (row.maxUses != null && used.n >= row.maxUses) throw refuse('USED_UP');
  let amount = discount;
  if (row.budget != null) {
    const left = fromP(toP(row.budget) - toP(used.total));
    if (left <= 0) throw refuse('USED_UP');
    amount = Math.min(amount, left);
  }
  if (row.maxUsesPerCustomer != null && (customer.userId || customer.email)) {
    const who: SQL[] = [];
    if (customer.userId) who.push(eq(schema.couponRedemptions.customerId, customer.userId));
    if (customer.email) who.push(eq(schema.couponRedemptions.customerEmail, customer.email.toLowerCase()));
    const [mine] = await d
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.couponRedemptions)
      .where(and(eq(schema.couponRedemptions.couponId, row.id), inArray(schema.couponRedemptions.status, LIVE), or(...who)));
    if (mine.n >= row.maxUsesPerCustomer) throw refuse('CUSTOMER_LIMIT');
  }
  return amount;
}

/** Checkout preview: what the code would take off. Holds nothing. */
export async function previewCoupon(code: string, target: CouponTarget, priced: PricedResult, customer: CouponCustomer, currency: string): Promise<CouponCheck> {
  const row = await findCoupon(db(), code, false);
  const terms = toTerms(row);
  let discount = evaluateCoupon(terms, row.status, target, priced, new Date());
  discount = await checkUsage(db(), row, customer, discount);
  return {
    code: row.code,
    name: row.name,
    priceBefore: priced.totals.sellingPrice,
    discount,
    priceAfter: applyCoupon(priced, discount).totals.sellingPrice,
    currency,
  };
}

export interface HeldCoupon {
  couponId: string;
  code: string;
  discount: number;
  terms: CouponTerms;
  customer: CouponCustomer & { email: string };
  priced: PricedResult;
}

/**
 * Inside the booking's transaction, before the header is written: lock the coupon, check everything and
 * return the price with the coupon applied. Then call `recordRedemption` with the new booking's id.
 */
export async function holdCoupon(tx: Tx, code: string, target: CouponTarget, priced: PricedResult, customer: CouponCustomer & { email: string }): Promise<HeldCoupon> {
  const row = await findCoupon(tx, code, true);
  const terms = toTerms(row);
  let discount = evaluateCoupon(terms, row.status, target, priced, new Date());
  discount = await checkUsage(tx, row, customer, discount);
  return { couponId: row.id, code: row.code, discount, terms, customer, priced: applyCoupon(priced, discount) };
}

export async function recordRedemption(tx: Tx, held: HeldCoupon, bookingId: string) {
  await tx.insert(schema.couponRedemptions).values({
    couponId: held.couponId,
    bookingId,
    code: held.code,
    customerId: held.customer.userId,
    customerEmail: held.customer.email.toLowerCase(),
    status: 'RESERVED',
    discount: held.discount,
    terms: held.terms,
  });
}

/** Booking-header columns for a held coupon. */
export const couponColumns = (held: HeldCoupon | null) => ({ couponCode: held?.code ?? null, couponDiscountTotal: held?.discount ?? 0 });

/**
 * A booking re-priced after a fare change keeps its coupon on the terms it was booked with. Returns the
 * new price and the coupon columns; when the coupon can no longer take anything off, its use is given back.
 */
export async function repriceCoupon(
  d: Db | Tx,
  bookingId: string,
  priced: PricedResult,
  opts: { write: boolean },
): Promise<{ priced: PricedResult; coupon: { code: string; discount: number } | null }> {
  const q = d
    .select()
    .from(schema.couponRedemptions)
    .where(and(eq(schema.couponRedemptions.bookingId, bookingId), eq(schema.couponRedemptions.status, 'RESERVED')));
  const [r] = opts.write ? await q.for('update') : await q;
  if (!r) return { priced, coupon: null };
  const terms = r.terms as CouponTerms;
  // Never more than was promised when the booking was made (that amount already passed the budget check).
  const discount = Math.min(couponAmount(terms, priced.totals.sellingPrice, marginOf(priced)), r.discount);
  if (discount <= 0) {
    if (opts.write) await d.update(schema.couponRedemptions).set({ status: 'RELEASED', releasedAt: new Date() }).where(eq(schema.couponRedemptions.id, r.id));
    return { priced, coupon: null };
  }
  if (opts.write && discount !== r.discount) await d.update(schema.couponRedemptions).set({ discount }).where(eq(schema.couponRedemptions.id, r.id));
  return { priced: applyCoupon(priced, discount), coupon: { code: r.code, discount } };
}

/**
 * Called by every booking status change (core/state-machine), in its transaction:
 * paid → REDEEMED; expired, failed or cancelled while unpaid → RELEASED; refunded without a ticket ever
 * being issued → RELEASED. A ticket cancelled later keeps its coupon used.
 */
export async function couponOnTransition(tx: Tx, bookingId: string, to: BookingStatus): Promise<void> {
  const now = new Date();
  const where = (status: CouponRedemptionStatus) => and(eq(schema.couponRedemptions.bookingId, bookingId), eq(schema.couponRedemptions.status, status));
  if (to === 'PAYMENT_SUCCESS') {
    await tx.update(schema.couponRedemptions).set({ status: 'REDEEMED', redeemedAt: now }).where(where('RESERVED'));
  } else if (to === 'EXPIRED' || to === 'FAILED' || to === 'CANCELLED') {
    await tx.update(schema.couponRedemptions).set({ status: 'RELEASED', releasedAt: now }).where(where('RESERVED'));
  } else if (to === 'REFUNDED') {
    const [ticketed] = await tx
      .select({ id: schema.bookingStatusHistory.id })
      .from(schema.bookingStatusHistory)
      .where(and(eq(schema.bookingStatusHistory.bookingId, bookingId), eq(schema.bookingStatusHistory.toStatus, 'TICKETED')))
      .limit(1);
    if (!ticketed) await tx.update(schema.couponRedemptions).set({ status: 'RELEASED', releasedAt: now }).where(where('REDEEMED'));
  }
}

// ---------------------------------------------------------------- management

export type CouponInput = CouponTerms;

/** Business checks the DB constraints don't cover, with friendly messages. */
export function checkCouponInput(i: CouponInput) {
  if (!COUPON_CODE_RE.test(i.code)) throw new AppError('VALIDATION_ERROR', 'Use 3–24 letters, digits or dashes for the code');
  if (i.value <= 0) throw new AppError('VALIDATION_ERROR', 'The discount must be more than zero');
  if (i.calc === 'PERCENT' && i.value > 100) throw new AppError('VALIDATION_ERROR', 'A percentage cannot be more than 100');
  if (i.validFrom && i.validTo && new Date(i.validTo) <= new Date(i.validFrom)) throw new AppError('VALIDATION_ERROR', '"Valid until" must be after "valid from"');
  if (i.calc === 'FIXED' && i.maxDiscount != null && i.maxDiscount < i.value) throw new AppError('VALIDATION_ERROR', 'The maximum discount is below the amount off');
}

export const toColumns = (i: CouponInput) => ({
  ...i,
  code: normalizeCouponCode(i.code),
  products: i.products?.length ? i.products : null,
  supplierCodes: i.supplierCodes?.length ? i.supplierCodes : null,
  validFrom: i.validFrom ? new Date(i.validFrom) : null,
  validTo: i.validTo ? new Date(i.validTo) : null,
});

/** Creates a coupon (DRAFT unless a status is given). The CMS (4.2) wraps this in its workflow. */
export async function createCoupon(input: CouponInput, staffId: string | null, status: CouponStatus = 'DRAFT') {
  const i = { ...input, code: normalizeCouponCode(input.code) };
  checkCouponInput(i);
  const [exists] = await db().select({ id: schema.coupons.id }).from(schema.coupons).where(eq(schema.coupons.code, i.code));
  if (exists) throw new AppError('CONFLICT', `The code ${i.code} is already taken. Codes can't be reused.`);
  const [r] = await db().insert(schema.coupons).values({ ...toColumns(i), status, createdBy: staffId, updatedBy: staffId }).returning();
  return r;
}

export async function setCouponStatus(id: string, status: CouponStatus, staffId: string | null) {
  const [r] = await db().update(schema.coupons).set({ status, updatedBy: staffId, updatedAt: new Date() }).where(eq(schema.coupons.id, id)).returning();
  if (!r) throw new AppError('NOT_FOUND', 'Coupon not found');
  return r;
}

export async function usageOf(ids: string[]): Promise<Map<string, CouponUsage>> {
  const out = new Map<string, CouponUsage>();
  for (const id of ids) out.set(id, { reserved: 0, redeemed: 0, released: 0, discountGiven: 0, discountReserved: 0 });
  if (!ids.length) return out;
  const rows = await db()
    .select({
      couponId: schema.couponRedemptions.couponId,
      status: schema.couponRedemptions.status,
      n: sql<number>`count(*)::int`,
      total: sql<number>`coalesce(sum(${schema.couponRedemptions.discount}), 0)::float`,
    })
    .from(schema.couponRedemptions)
    .where(inArray(schema.couponRedemptions.couponId, ids))
    .groupBy(schema.couponRedemptions.couponId, schema.couponRedemptions.status);
  for (const r of rows) {
    const u = out.get(r.couponId)!;
    if (r.status === 'RESERVED') {
      u.reserved = r.n;
      u.discountReserved = fromP(toP(r.total));
    } else if (r.status === 'REDEEMED') {
      u.redeemed = r.n;
      u.discountGiven = fromP(toP(r.total));
    } else u.released = r.n;
  }
  return out;
}

export async function listCoupons(filter: { status?: CouponStatus; q?: string } = {}): Promise<CouponView[]> {
  const where: SQL[] = [];
  if (filter.status) where.push(eq(schema.coupons.status, filter.status));
  if (filter.q) {
    const like = `%${filter.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(schema.coupons.code, like), ilike(schema.coupons.name, like))!);
  }
  const rows = await db()
    .select({ c: schema.coupons, createdByName: sql<string | null>`(select full_name from staff_users where id = ${schema.coupons.createdBy})` })
    .from(schema.coupons)
    .where(where.length ? and(...where) : undefined)
    .orderBy(sql`case ${schema.coupons.status} when 'ACTIVE' then 0 when 'PAUSED' then 1 when 'DRAFT' then 2 else 3 end`, desc(schema.coupons.createdAt));
  const usage = await usageOf(rows.map((r) => r.c.id));
  return rows.map(({ c, createdByName }) => ({
    id: c.id,
    ...toTerms(c),
    status: c.status as CouponStatus,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    createdByName,
    usage: usage.get(c.id)!,
  }));
}

export async function getCoupon(id: string): Promise<CouponView> {
  const [r] = await db().select({ code: schema.coupons.code }).from(schema.coupons).where(eq(schema.coupons.id, id));
  if (!r) throw new AppError('NOT_FOUND', 'Coupon not found');
  return (await listCoupons({ q: r.code })).find((c) => c.id === id)!;
}

export async function couponRedemptions(filter: { couponId?: string; status?: CouponRedemptionStatus; bookingId?: string }, limit = 500): Promise<CouponRedemptionView[]> {
  const where: SQL[] = [];
  if (filter.couponId) where.push(eq(schema.couponRedemptions.couponId, filter.couponId));
  if (filter.status) where.push(eq(schema.couponRedemptions.status, filter.status));
  if (filter.bookingId) where.push(eq(schema.couponRedemptions.bookingId, filter.bookingId));
  const rows = await db()
    .select({ r: schema.couponRedemptions, b: { reference: schema.bookings.reference, status: schema.bookings.status, productType: schema.bookings.productType, total: schema.bookings.totalAmount, name: schema.bookings.contactName } })
    .from(schema.couponRedemptions)
    .innerJoin(schema.bookings, eq(schema.bookings.id, schema.couponRedemptions.bookingId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.couponRedemptions.createdAt))
    .limit(limit);
  return rows.map(({ r, b }) => ({
    id: r.id,
    code: r.code,
    status: r.status as CouponRedemptionStatus,
    discount: r.discount,
    bookingId: r.bookingId,
    bookingReference: b.reference,
    bookingStatus: b.status,
    productType: b.productType as ProductType,
    bookingTotal: b.total,
    customerName: b.name,
    customerEmail: r.customerEmail,
    customerId: r.customerId,
    createdAt: r.createdAt.toISOString(),
    redeemedAt: r.redeemedAt?.toISOString() ?? null,
    releasedAt: r.releasedAt?.toISOString() ?? null,
  }));
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** A coupon's uses as CSV, newest first (times in UTC). */
export function redemptionsCsv(rows: CouponRedemptionView[]): string {
  const head = ['Used at (UTC)', 'Code', 'Status', 'Discount (NPR)', 'Booking', 'Booking status', 'Product', 'Booking total (NPR)', 'Customer', 'Customer email', 'Redeemed at (UTC)', 'Given back at (UTC)'];
  const lines = rows.map((r) =>
    [r.createdAt, r.code, r.status, r.discount.toFixed(2), r.bookingReference, r.bookingStatus, r.productType, r.bookingTotal.toFixed(2), r.customerName, r.customerEmail, r.redeemedAt ?? '', r.releasedAt ?? ''].map(csvCell).join(','),
  );
  return [head.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n';
}

// ------------------------------------------------------------------ limits Operations sets (4.2)

export async function getCouponLimits(d: Db | Tx = db()): Promise<CouponLimitsView> {
  const [r] = await d
    .select({ l: schema.couponLimits, by: sql<string | null>`(select full_name from staff_users where id = ${schema.couponLimits.updatedBy})` })
    .from(schema.couponLimits)
    .where(eq(schema.couponLimits.id, 'default'));
  if (!r) return { ...DEFAULT_COUPON_LIMITS, updatedAt: null, updatedByName: null };
  return { maxPercent: r.l.maxPercent, maxDiscountPerBooking: r.l.maxDiscountPerBooking, maxBudget: r.l.maxBudget, updatedAt: r.l.updatedAt.toISOString(), updatedByName: r.by };
}

/** New limits apply when a coupon is next approved or published; live coupons keep their terms. */
export async function setCouponLimits(l: CouponLimits, staffId: string) {
  const row = { maxPercent: l.maxPercent, maxDiscountPerBooking: l.maxDiscountPerBooking, maxBudget: l.maxBudget, updatedBy: staffId, updatedAt: new Date() };
  await db()
    .insert(schema.couponLimits)
    .values({ id: 'default', ...row })
    .onConflictDoUpdate({ target: schema.couponLimits.id, set: row });
  return getCouponLimits();
}
