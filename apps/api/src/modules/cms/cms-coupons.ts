import { localised } from './cms-translations';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  DISCOUNT_TERMS,
  couponLimitProblems,
  type CouponData,
  type CouponStatus,
  type CouponTerms,
  type CouponUsageSummary,
  type LinkableCoupon,
  type ProductType,
  type PublicOffer,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import { getCouponLimits, toColumns, toTerms, usageOf } from '../pricing/coupons.service';
import type { EntryRow } from './cms-entries.service';

/**
 * Coupons in the CMS (4.2). Marketing writes a coupon as a CMS entry of type `coupon` and it goes through the
 * normal workflow, with three extra rules:
 *   - it must be approved, by someone other than the person who wrote or submitted it, before it is published,
 *     whatever the site's approval setting;
 *   - approval and publishing check it against the limits Operations sets (coupon_limits);
 *   - it can't be scheduled (its own "valid from" date does that).
 * The `coupons` row the pricing engine uses follows the entry's published state: publishing creates or updates
 * it as live, deactivating or unpublishing pauses it, archiving or deleting retires it. The working copy never
 * reaches pricing.
 */

const asData = (d: unknown) => d as CouponData;

export function couponTermsOf(title: string, d: CouponData): CouponTerms {
  return {
    code: d.code,
    name: title,
    description: d.description?.trim() || null,
    calc: d.calc,
    value: d.value,
    maxDiscount: d.maxDiscount ?? null,
    minSpend: d.minSpend ?? null,
    products: d.products ?? null,
    supplierCodes: d.supplierCodes ?? null,
    origin: d.origin ?? null,
    destination: d.destination ?? null,
    audience: d.audience,
    validFrom: d.validFrom ?? null,
    validTo: d.validTo ?? null,
    maxUses: d.maxUses ?? null,
    maxUsesPerCustomer: d.maxUsesPerCustomer ?? null,
    budget: d.budget ?? null,
  };
}

async function linkedCoupon(d: Tx, entryId: string) {
  const [c] = await d.select().from(schema.coupons).where(eq(schema.coupons.cmsEntryId, entryId));
  return c ?? null;
}

/** On every save: the code is free, and it never changes once the coupon has been live. */
export async function checkCouponEntry(data: Record<string, any>, entryId?: string) {
  const code = asData(data).code;
  const linked = entryId ? await linkedCoupon(db(), entryId) : null;
  if (linked && linked.code !== code) throw new AppError('VALIDATION_ERROR', `The code can't change once the coupon has been live (it is ${linked.code}). Create a new coupon for a new code.`);
  const [taken] = await db()
    .select({ id: schema.coupons.id })
    .from(schema.coupons)
    .where(and(eq(schema.coupons.code, code), entryId ? sql`${schema.coupons.cmsEntryId} is distinct from ${entryId}` : undefined));
  if (taken) throw new AppError('CONFLICT', `The code ${code} is already taken. Codes are never reused.`);
  const [other] = await db()
    .select({ id: schema.cmsEntries.id })
    .from(schema.cmsEntries)
    .where(and(eq(schema.cmsEntries.type, 'coupon'), isNull(schema.cmsEntries.deletedAt), sql`${schema.cmsEntries.data}->>'code' = ${code}`, entryId ? ne(schema.cmsEntries.id, entryId) : undefined));
  if (other) throw new AppError('CONFLICT', `Another coupon in the CMS already uses the code ${code}.`);
}

/** Before approval and publishing: Operations' limits, known suppliers, and dates still ahead. */
export async function assertCouponPublishable(ctx: AppContext, e: EntryRow, data: Record<string, any>) {
  const d = asData(data);
  await checkCouponEntry(data, e.id);
  const unknown = (d.supplierCodes ?? []).filter((c) => !ctx.suppliers.isKnown(c));
  if (unknown.length) throw new AppError('VALIDATION_ERROR', `Unknown supplier${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`);
  const problems = couponLimitProblems(d, await getCouponLimits());
  if (problems.length) throw new AppError('VALIDATION_ERROR', `This coupon is outside the limits Operations sets. ${problems.join(' ')}`, { problems });
  if (d.validTo && new Date(d.validTo) <= new Date()) throw new AppError('VALIDATION_ERROR', 'The coupon has already ended. Change "valid until" first.');
}

/** Four eyes: whoever approves a coupon didn't write it or send it for review. */
export async function assertCouponApprover(e: EntryRow, actorId: string) {
  const rows = await db()
    .select({ action: schema.cmsEntryVersions.action, actorId: schema.cmsEntryVersions.actorId })
    .from(schema.cmsEntryVersions)
    .where(and(eq(schema.cmsEntryVersions.entryId, e.id), inArray(schema.cmsEntryVersions.action, ['CREATE', 'SAVE', 'RESTORE', 'SUBMIT'])))
    .orderBy(desc(schema.cmsEntryVersions.createdAt));
  const lastEdit = rows.find((r) => r.action !== 'SUBMIT');
  const lastSubmit = rows.find((r) => r.action === 'SUBMIT');
  if (lastEdit?.actorId === actorId || lastSubmit?.actorId === actorId)
    throw new AppError('FORBIDDEN', `${e.type === 'campaign' ? 'An email campaign' : 'A coupon'} must be approved by someone other than the person who wrote it or sent it for review.`);
}

/** Keep the pricing coupon in step with the entry. Call inside the transaction that changes the entry. */
export async function syncCouponEntry(tx: Tx, e: EntryRow, actorId: string | null) {
  const c = await linkedCoupon(tx, e.id);
  const retired = !!e.deletedAt || e.status === 'ARCHIVED';
  const now = new Date();
  if (e.publishedData && !retired) {
    const cols = toColumns(couponTermsOf(e.publishedTitle ?? e.title, asData(e.publishedData)));
    const status: CouponStatus = e.isActive ? 'ACTIVE' : 'PAUSED';
    if (!c) {
      await tx.insert(schema.coupons).values({ ...cols, status, cmsEntryId: e.id, createdBy: e.createdBy, updatedBy: actorId });
      return;
    }
    const changed = JSON.stringify(toTerms(c)) !== JSON.stringify(toTerms({ ...c, ...cols }));
    if (changed || c.status !== status)
      await tx
        .update(schema.coupons)
        .set({ ...cols, status, version: changed ? c.version + 1 : c.version, updatedBy: actorId, updatedAt: now })
        .where(eq(schema.coupons.id, c.id));
    return;
  }
  if (!c) return;
  const status: CouponStatus = retired ? 'RETIRED' : 'PAUSED';
  if (c.status !== status) await tx.update(schema.coupons).set({ status, updatedBy: actorId, updatedAt: now }).where(eq(schema.coupons.id, c.id));
}

/** What marketing sees: counts and totals only. Null when the coupon has never been live. */
export async function couponUsageForEntry(entryId: string): Promise<CouponUsageSummary | null> {
  const c = await linkedCoupon(db(), entryId);
  if (!c) return null;
  const usage = (await usageOf([c.id])).get(c.id)!;
  return {
    code: c.code,
    status: c.status as CouponStatus,
    usage,
    maxUses: c.maxUses,
    budget: c.budget,
    budgetLeft: c.budget == null ? null : Math.max(0, Math.round((c.budget - usage.discountGiven - usage.discountReserved) * 100) / 100),
  };
}

const inWindow = (c: { validFrom: Date | null; validTo: Date | null }, now: Date) => (!c.validFrom || c.validFrom <= now) && (!c.validTo || c.validTo > now);

/** Coupons a promotion can link to: every coupon written in the CMS that isn't archived or deleted. */
export async function linkableCoupons(): Promise<LinkableCoupon[]> {
  const rows = await db()
    .select({ title: schema.cmsEntries.title, data: schema.cmsEntries.data, coupon: schema.coupons })
    .from(schema.cmsEntries)
    .leftJoin(schema.coupons, eq(schema.coupons.cmsEntryId, schema.cmsEntries.id))
    .where(and(eq(schema.cmsEntries.type, 'coupon'), isNull(schema.cmsEntries.deletedAt), ne(schema.cmsEntries.status, 'ARCHIVED')))
    .orderBy(schema.cmsEntries.title);
  const now = new Date();
  return rows.map((r) => ({
    code: r.coupon?.code ?? asData(r.data).code,
    name: r.coupon?.name ?? r.title,
    status: (r.coupon?.status as CouponStatus) ?? 'NOT_PUBLISHED',
    live: r.coupon?.status === 'ACTIVE' && inWindow(r.coupon, now),
  }));
}

export interface LiveOffer extends PublicOffer {
  /** Listed on the Offers page. */
  listed: boolean;
  order: number;
}

/**
 * Coupons customers can use right now: live, started and not ended, with uses and budget left. Codes made
 * outside the CMS can be linked from promotions but are never listed.
 */
export async function liveOffers(now = new Date()): Promise<Map<string, LiveOffer>> {
  const rows = await db()
    .select({ c: schema.coupons, data: schema.cmsEntries.publishedData, translations: schema.cmsEntries.publishedTranslations, order: schema.cmsEntries.displayOrder })
    .from(schema.coupons)
    .leftJoin(schema.cmsEntries, and(eq(schema.cmsEntries.id, schema.coupons.cmsEntryId), isNull(schema.cmsEntries.deletedAt)))
    .where(eq(schema.coupons.status, 'ACTIVE'));
  const open = rows.filter((r) => inWindow(r.c, now));
  const usage = await usageOf(open.map((r) => r.c.id));
  const out = new Map<string, LiveOffer>();
  for (const { c, data, translations, order } of open) {
    const u = usage.get(c.id)!;
    if (c.maxUses != null && u.reserved + u.redeemed >= c.maxUses) continue;
    if (c.budget != null && u.discountGiven + u.discountReserved >= c.budget) continue;
    const t = toTerms(c);
    // 7.1: the offer's name and description in the reader's language when the coupon's entry is translated.
    const text = data ? localised(t.name, data as Record<string, any>, translations) : null;
    out.set(c.code, {
      code: t.code,
      name: text?.title ?? t.name,
      description: (text?.data?.description as string | undefined) || t.description || '',
      calc: t.calc,
      value: t.value,
      maxDiscount: t.maxDiscount,
      minSpend: t.minSpend,
      products: t.products as ProductType[] | null,
      origin: t.origin,
      destination: t.destination,
      audience: t.audience,
      validFrom: t.validFrom,
      validTo: t.validTo,
      maxUsesPerCustomer: t.maxUsesPerCustomer,
      listed: !!(data as CouponData | null)?.showOnOffersPage,
      order: order ?? 0,
    });
  }
  return out;
}

export const toPublicOffer = ({ listed: _l, order: _o, ...o }: LiveOffer): PublicOffer => o;

/** Promotion rule: copy that promises a discount links a live coupon (or, failing that, a confirmed discount rule). */
export async function assertPromotionClaims(title: string, data: Record<string, any>) {
  if (data.couponCode) {
    const [c] = await db().select().from(schema.coupons).where(eq(schema.coupons.code, data.couponCode));
    if (!c) {
      const [draft] = await db()
        .select({ id: schema.cmsEntries.id })
        .from(schema.cmsEntries)
        .where(and(eq(schema.cmsEntries.type, 'coupon'), isNull(schema.cmsEntries.deletedAt), sql`${schema.cmsEntries.data}->>'code' = ${data.couponCode}`));
      if (draft) throw new AppError('VALIDATION_ERROR', `The coupon ${data.couponCode} isn't live. Publish the coupon before the promotion that advertises it.`);
      throw new AppError('VALIDATION_ERROR', `There is no coupon ${data.couponCode}. Pick a coupon from the list.`);
    }
    if (c.status !== 'ACTIVE') throw new AppError('VALIDATION_ERROR', `The coupon ${c.code} isn't live. Publish the coupon before the promotion that advertises it.`);
    if (c.validTo && c.validTo <= new Date()) throw new AppError('VALIDATION_ERROR', `The coupon ${c.code} has ended. Link another coupon or remove the link.`);
    return;
  }
  const text = `${title} ${data.description ?? ''} ${data.ctaLabel ?? ''}`;
  if (DISCOUNT_TERMS.test(text) && !data.pricingClaimConfirmed)
    throw new AppError(
      'VALIDATION_ERROR',
      'This promotion mentions a discount or offer. Link the coupon that honours it, or, if an Operations discount rule honours it, tick “Honoured by a discount rule”. Otherwise reword it.',
    );
}
