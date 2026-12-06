/**
 * The agency's own markup (5.4).
 *
 * An agency adds its own markup on top of its YatraHyve (B2B) price, per product and optionally per route: a
 * fixed amount or a percentage, per passenger (flights) or per seat (buses). Operations sets the least and most
 * it may be, per product: for one agency, as the default for all, or else the built-in default.
 *
 * The markup is the agency's money. YatraHyve debits only the B2B price from the wallet; the markup is what the
 * agency's customer pays on top, collected by the agency. It is never posted to YatraHyve's ledger.
 *
 * Calculation, per passenger or seat: the most specific active rule for the route (origin and destination >
 * either one > any), FIXED = value, PERCENT = value % of the agency's price rounded to the rupee, then held
 * within [min, max]. With no rule the markup is the minimum (0 unless Operations sets one).
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  AGENCY_MARKUP_PRODUCTS,
  BUILT_IN_MARKUP_LIMITS,
  type AgencyMarkupInput,
  type AgencyMarkupLimit,
  type AgencyMarkupProduct,
  type AgencyMarkupRule,
  type Channel,
  type PricingCalc,
} from '@yatrahyve/shared';
import { AppError } from '../../core/errors';
import { db, schema, type Db, type Tx } from '../../db/client';
import type { PricedResult } from '../pricing/engine';

const M = schema.agencyMarkups;
const L = schema.agencyMarkupLimits;
type MarkupRow = typeof M.$inferSelect;

/** What a priced search remembers, so the booking charges the markup the agency's customer was quoted. */
export interface AgencyMarkupSet {
  rules: { origin: string | null; destination: string | null; calc: PricingCalc; value: number; updatedAt: string }[];
  minAmount: number;
  maxAmount: number;
}

export const MAX_AGENCY_MARKUP_RULES = 200;

const toP = (n: number) => Math.round(n * 100);
const fromP = (p: number) => Math.round(p) / 100;
const code = (c: string | null | undefined) => (c ? c.trim().toUpperCase() : null) || null;

// ---------------------------------------------------------------- limits

async function limitRows(agencyId: string | null, d: Db | Tx = db()) {
  return d
    .select()
    .from(L)
    .where(agencyId ? sql`${L.agencyId} is null or ${L.agencyId} = ${agencyId}` : isNull(L.agencyId));
}

/** The limits that apply to an agency, per product (its own → the default for all → built in). */
export async function effectiveLimits(agencyId: string | null, d: Db | Tx = db()): Promise<AgencyMarkupLimit[]> {
  const rows = await limitRows(agencyId, d);
  return AGENCY_MARKUP_PRODUCTS.map((productType) => {
    const own = agencyId ? rows.find((r) => r.agencyId === agencyId && r.productType === productType) : undefined;
    const def = rows.find((r) => r.agencyId == null && r.productType === productType);
    const r = own ?? def;
    return r
      ? { productType, minAmount: r.minAmount, maxAmount: r.maxAmount, source: own ? 'AGENCY' : 'DEFAULT' }
      : { productType, ...BUILT_IN_MARKUP_LIMITS[productType], source: 'BUILT_IN' };
  });
}

export interface MarkupLimitsView {
  /** The default for all agencies (or built in). */
  defaults: AgencyMarkupLimit[];
  /** Agencies with their own limits. */
  overrides: { agencyId: string; agencyName: string; productType: AgencyMarkupProduct; minAmount: number; maxAmount: number; updatedAt: string }[];
}

export async function markupLimitsView(): Promise<MarkupLimitsView> {
  const overrides = await db()
    .select({ agencyId: L.agencyId, agencyName: sql<string>`coalesce(${schema.agencies.tradeName}, ${schema.agencies.legalName})`, productType: L.productType, minAmount: L.minAmount, maxAmount: L.maxAmount, updatedAt: L.updatedAt })
    .from(L)
    .innerJoin(schema.agencies, eq(schema.agencies.id, L.agencyId))
    .orderBy(asc(schema.agencies.legalName), asc(L.productType));
  return {
    defaults: await effectiveLimits(null),
    overrides: overrides.map((o) => ({ ...o, agencyId: o.agencyId!, productType: o.productType as AgencyMarkupProduct, updatedAt: o.updatedAt.toISOString() })),
  };
}

/**
 * Set (or with `null`, remove) the limits for one agency, or the default for all (`agencyId` null). Removing the
 * default goes back to the built-in limits.
 */
export async function setMarkupLimit(
  input: { agencyId: string | null; productType: AgencyMarkupProduct; limit: { minAmount: number; maxAmount: number } | null },
  staffId: string,
): Promise<{ before: AgencyMarkupLimit; after: AgencyMarkupLimit }> {
  if (input.agencyId) {
    const [a] = await db().select({ id: schema.agencies.id }).from(schema.agencies).where(eq(schema.agencies.id, input.agencyId));
    if (!a) throw new AppError('NOT_FOUND', 'Agency not found.');
  }
  if (input.limit && input.limit.maxAmount < input.limit.minAmount) throw new AppError('VALIDATION_ERROR', 'The maximum can’t be less than the minimum.');
  const pick = (ls: AgencyMarkupLimit[]) => ls.find((l) => l.productType === input.productType)!;
  return db().transaction(async (tx) => {
    const before = pick(await effectiveLimits(input.agencyId, tx));
    const scope = and(input.agencyId ? eq(L.agencyId, input.agencyId) : isNull(L.agencyId), eq(L.productType, input.productType));
    await tx.delete(L).where(scope);
    if (input.limit) {
      await tx.insert(L).values({ agencyId: input.agencyId, productType: input.productType, minAmount: input.limit.minAmount, maxAmount: input.limit.maxAmount, updatedBy: staffId });
    }
    return { before, after: pick(await effectiveLimits(input.agencyId, tx)) };
  });
}

// ---------------------------------------------------------------- the calculation

/** The markup set for a sale: B2B only. Loaded with the pricing rules and kept with the priced search. */
export async function markupSetFor(owner: { channel: Channel; agencyId: string | null }, productType: AgencyMarkupProduct, d: Db | Tx = db()): Promise<AgencyMarkupSet | undefined> {
  if (owner.channel !== 'B2B' || !owner.agencyId) return undefined;
  const [rows, limits] = await Promise.all([
    d
      .select()
      .from(M)
      .where(and(eq(M.agencyId, owner.agencyId), eq(M.productType, productType), eq(M.active, true))),
    effectiveLimits(owner.agencyId, d),
  ]);
  const limit = limits.find((l) => l.productType === productType)!;
  return {
    rules: rows.map((r) => ({ origin: r.origin, destination: r.destination, calc: r.calc as PricingCalc, value: r.value, updatedAt: r.updatedAt.toISOString() })),
    minAmount: limit.minAmount,
    maxAmount: limit.maxAmount,
  };
}

/** The rule for a route: both ends set > one end > any; then the most recently changed. */
export function pickMarkupRule(set: AgencyMarkupSet, origin: string | null, destination: string | null) {
  const o = code(origin);
  const dst = code(destination);
  const matching = set.rules.filter((r) => (!r.origin || r.origin === o) && (!r.destination || r.destination === dst));
  const score = (r: AgencyMarkupSet['rules'][number]) => (r.origin ? 1 : 0) + (r.destination ? 1 : 0);
  return matching.sort((a, b) => score(b) - score(a) || b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
}

/** The markup on one passenger or seat whose agency price is `price`, NPR. */
export function markupPerUnit(set: AgencyMarkupSet, rule: AgencyMarkupSet['rules'][number] | null, price: number): number {
  const raw = !rule ? 0 : rule.calc === 'FIXED' ? toP(rule.value) : Math.round((price * rule.value) / 100) * 100;
  return fromP(Math.min(Math.max(raw, toP(set.minAmount)), toP(set.maxAmount)));
}

/**
 * Add the agency's markup to a priced result: `agencyMarkup` on each breakdown entry (per passenger or seat) and
 * the total on the result. YatraHyve's own totals are left alone.
 */
export function applyAgencyMarkup<T extends PricedResult>(priced: T, set: AgencyMarkupSet | undefined, origin: string | null, destination: string | null): T {
  if (!set) return priced;
  const rule = pickMarkupRule(set, origin, destination);
  let totalP = 0;
  const breakdown = priced.breakdown.map((b) => {
    const per = markupPerUnit(set, rule, b.totalPerPax);
    totalP += toP(per) * b.count;
    return { ...b, agencyMarkup: per };
  });
  return { ...priced, breakdown, agencyMarkup: fromP(totalP) };
}

// ---------------------------------------------------------------- the agency's rules

function toRule(r: MarkupRow, names: Map<string, string>): AgencyMarkupRule {
  return {
    id: r.id,
    productType: r.productType as AgencyMarkupProduct,
    origin: r.origin,
    destination: r.destination,
    calc: r.calc as PricingCalc,
    value: r.value,
    active: r.active,
    updatedByName: r.updatedBy ? (names.get(r.updatedBy) ?? null) : null,
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listAgencyMarkups(agencyId: string): Promise<AgencyMarkupRule[]> {
  const rows = await db()
    .select({ m: M, name: schema.agencyUsers.fullName })
    .from(M)
    .leftJoin(schema.agencyUsers, eq(schema.agencyUsers.id, M.updatedBy))
    .where(eq(M.agencyId, agencyId))
    .orderBy(asc(M.productType), sql`${M.origin} nulls first`, sql`${M.destination} nulls first`);
  const names = new Map(rows.filter((r) => r.m.updatedBy && r.name).map((r) => [r.m.updatedBy!, r.name!]));
  return rows.map((r) => toRule(r.m, names));
}

async function checkAgainstLimits(agencyId: string, input: AgencyMarkupInput) {
  if (input.calc === 'PERCENT') {
    if (input.value <= 0 || input.value > 100) throw new AppError('VALIDATION_ERROR', 'A percentage markup must be more than 0 and at most 100.', { field: 'value' });
    return;
  }
  const limit = (await effectiveLimits(agencyId)).find((l) => l.productType === input.productType)!;
  if (input.value < limit.minAmount || input.value > limit.maxAmount) {
    const unit = input.productType === 'BUS' ? 'seat' : input.productType === 'ESIM' ? 'eSIM' : input.productType === 'HOTEL' ? 'room' : input.productType === 'TOUR' ? 'traveller' : input.productType === 'RENTAL' ? 'vehicle' : 'passenger';
    throw new AppError('VALIDATION_ERROR', `Your markup must be between NPR ${limit.minAmount} and NPR ${limit.maxAmount} per ${unit}.`, { field: 'value', ...limit });
  }
}

async function findMarkup(agencyId: string, id: string): Promise<MarkupRow> {
  const [row] = await db()
    .select()
    .from(M)
    .where(and(eq(M.id, id), eq(M.agencyId, agencyId)));
  if (!row) throw new AppError('NOT_FOUND', 'Markup not found.');
  return row;
}

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
};
const duplicate = () => new AppError('CONFLICT', 'You already have a markup for this product and route. Edit that one instead.');

export async function createAgencyMarkup(agencyId: string, userId: string, input: AgencyMarkupInput): Promise<AgencyMarkupRule> {
  await checkAgainstLimits(agencyId, input);
  const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(M).where(eq(M.agencyId, agencyId));
  if (n >= MAX_AGENCY_MARKUP_RULES) throw new AppError('VALIDATION_ERROR', `You can have up to ${MAX_AGENCY_MARKUP_RULES} markups.`);
  try {
    const [row] = await db()
      .insert(M)
      .values({
        agencyId,
        productType: input.productType,
        origin: code(input.origin),
        destination: code(input.destination),
        calc: input.calc,
        value: input.value,
        active: input.active ?? true,
        updatedBy: userId,
      })
      .returning();
    return (await listAgencyMarkups(agencyId)).find((r) => r.id === row.id)!;
  } catch (e) {
    if (isUniqueViolation(e)) throw duplicate();
    throw e;
  }
}

export async function updateAgencyMarkup(agencyId: string, userId: string, id: string, input: AgencyMarkupInput): Promise<{ before: AgencyMarkupRule; after: AgencyMarkupRule }> {
  const row = await findMarkup(agencyId, id);
  await checkAgainstLimits(agencyId, input);
  const before = toRule(row, new Map());
  try {
    await db()
      .update(M)
      .set({
        productType: input.productType,
        origin: code(input.origin),
        destination: code(input.destination),
        calc: input.calc,
        value: input.value,
        active: input.active ?? row.active,
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(M.id, id));
  } catch (e) {
    if (isUniqueViolation(e)) throw duplicate();
    throw e;
  }
  return { before, after: (await listAgencyMarkups(agencyId)).find((r) => r.id === id)! };
}

export async function deleteAgencyMarkup(agencyId: string, id: string): Promise<AgencyMarkupRule> {
  const row = await findMarkup(agencyId, id);
  await db().delete(M).where(eq(M.id, id));
  return toRule(row, new Map());
}

/** Rules outside the current limits (Operations may have changed them): they're held within the limits at use. */
export function outsideLimits(rules: AgencyMarkupRule[], limits: AgencyMarkupLimit[]): string[] {
  return rules
    .filter((r) => {
      const l = limits.find((x) => x.productType === r.productType);
      return l && r.calc === 'FIXED' && (r.value < l.minAmount || r.value > l.maxAmount);
    })
    .map((r) => r.id);
}
