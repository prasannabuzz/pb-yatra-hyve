import type { Request } from 'express';
import { asc, eq, sql } from 'drizzle-orm';
import {
  DEFAULT_MARKET,
  MARKET_SEEDS,
  isLocale,
  isMarketCurrency,
  type MarketAdminView,
  type MarketCurrency,
  type MarketLegal,
  type MarketView,
  type MarketsResponse,
} from '@yatrahyve/shared';
import { db, schema, type Db, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import { audit } from '../../core/http';
import { requestedMarket } from '../../core/locale';
import { displayRates } from '../finance/exchange-rates.service';

/**
 * Markets (7.2): the countries the consumer site serves. Each has a default language, display currencies, the
 * payment methods offered there, a phone format and its legal pages. Charges always stay in rupees; a display
 * currency is an approximate amount shown beside the rupee price (see @yatrahyve/shared markets.ts).
 */

const M = schema.markets;
type Row = typeof M.$inferSelect;

/** Seed the starting markets once (Nepal in force; the others switched off until Operations sets them up). */
export async function syncMarkets(d: Db = db()) {
  const rows = MARKET_SEEDS.map((m, i) => ({ ...m, sortOrder: i * 10 }));
  const r = await d.insert(M).values(rows).onConflictDoNothing().returning({ code: M.code });
  return r.length;
}

const toView = (r: Row): MarketView => ({
  code: r.code,
  name: r.name,
  active: r.active,
  isDefault: r.isDefault,
  defaultLanguage: isLocale(r.defaultLanguage) ? r.defaultLanguage : 'en',
  currencies: r.currencies.filter(isMarketCurrency),
  paymentMethods: r.paymentMethods ?? null,
  phoneCode: r.phoneCode,
  phoneExample: r.phoneExample,
  legal: r.legal,
  sortOrder: r.sortOrder,
});

async function rows(d: Db | Tx = db()) {
  return d.select().from(M).orderBy(asc(M.sortOrder), asc(M.name));
}

/** An active market by code, else the default market. */
export async function marketOrDefault(code: string | null | undefined, d: Db | Tx = db()): Promise<MarketView> {
  const all = await rows(d);
  const hit = code ? all.find((r) => r.code === code && r.active) : undefined;
  const def = all.find((r) => r.isDefault);
  const r = hit ?? def;
  if (!r) return { ...MARKET_SEEDS[0], sortOrder: 0 }; // never seeded (scripts): Nepal
  return toView(r);
}

/** The market a new booking belongs to: the active market the site named, else the default. */
export async function bookingMarket(d: Db | Tx = db()): Promise<string> {
  return (await marketOrDefault(requestedMarket(), d)).code;
}

/**
 * Whether a consumer payment method is offered in a market. A market without a list offers every live method;
 * agency bookings aren't limited by market.
 */
export async function methodOfferedIn(marketCode: string, method: string, d: Db | Tx = db()): Promise<boolean> {
  const m = await marketOrDefault(marketCode, d);
  return !m.paymentMethods || m.paymentMethods.includes(method);
}

/** GET /api/markets: the active markets and the rates prices may be shown at. */
export async function publicMarkets(): Promise<MarketsResponse> {
  const all = (await rows()).map(toView);
  const active = all.filter((m) => m.active);
  return { defaultMarket: all.find((m) => m.isDefault)?.code ?? DEFAULT_MARKET, markets: active, rates: await displayRates() };
}

export async function adminMarkets(): Promise<MarketAdminView[]> {
  const list = await db()
    .select({ m: M, updatedByName: sql<string | null>`(select full_name from staff_users where id = "markets"."updated_by")` })
    .from(M)
    .orderBy(asc(M.sortOrder), asc(M.name));
  const rated = new Set<string>((await displayRates()).map((r) => r.currency));
  return list.map(({ m, updatedByName }) => {
    const v = toView(m);
    return { ...v, updatedAt: m.updatedAt.toISOString(), updatedByName, currenciesWithoutRate: v.currencies.filter((c) => c !== 'NPR' && !rated.has(c)) };
  });
}

export interface MarketInput {
  name: string;
  active: boolean;
  isDefault: boolean;
  defaultLanguage: string;
  currencies: MarketCurrency[];
  paymentMethods: string[] | null;
  phoneCode: string;
  phoneExample: string;
  legal: MarketLegal;
  sortOrder: number;
}

const FIELDS = ['name', 'active', 'isDefault', 'defaultLanguage', 'currencies', 'paymentMethods', 'phoneCode', 'phoneExample', 'legal', 'sortOrder'] as const;

function check(input: MarketInput, before: Row | null) {
  if (input.isDefault && !input.active) throw new AppError('VALIDATION_ERROR', 'The default market must be switched on');
  if (before?.isDefault && !input.isDefault) throw new AppError('VALIDATION_ERROR', 'Make another market the default instead: there is always one default market');
  if (new Set(input.currencies).size !== input.currencies.length) throw new AppError('VALIDATION_ERROR', 'List each currency once');
}

/** Create a market (Operations → Markets). Audited `market.create`. */
export async function createMarket(req: Request, code: string, input: MarketInput) {
  check(input, null);
  const out = await db().transaction(async (tx) => {
    const [exists] = await tx.select({ code: M.code }).from(M).where(eq(M.code, code));
    if (exists) throw new AppError('CONFLICT', `There is already a market for ${code}`);
    if (input.isDefault) await tx.update(M).set({ isDefault: false }).where(eq(M.isDefault, true));
    const [row] = await tx
      .insert(M)
      .values({ code, ...input, updatedBy: req.staff!.id })
      .returning();
    return row;
  });
  await audit(req, 'market.create', { type: 'market', id: code }, { after: pick(input) });
  return (await adminMarkets()).find((m) => m.code === out.code)!;
}

/** Change a market. Making it the default takes that from the old default. Audited `market.update`. */
export async function updateMarket(req: Request, code: string, input: MarketInput, expectedUpdatedAt?: string) {
  const changed = await db().transaction(async (tx) => {
    const [before] = await tx.select().from(M).where(eq(M.code, code)).for('update');
    if (!before) throw new AppError('NOT_FOUND', 'No such market');
    if (expectedUpdatedAt && before.updatedAt.toISOString() !== expectedUpdatedAt) {
      throw new AppError('CONFLICT', 'Someone else changed this market while you were editing. Reload to see their version.');
    }
    check(input, before);
    if (input.isDefault && !before.isDefault) await tx.update(M).set({ isDefault: false }).where(eq(M.isDefault, true));
    await tx
      .update(M)
      .set({ ...input, updatedBy: req.staff!.id, updatedAt: new Date() })
      .where(eq(M.code, code));
    const was = pick(toView(before));
    const now = pick(input);
    return FIELDS.filter((f) => JSON.stringify(was[f]) !== JSON.stringify(now[f])).map((f) => ({ field: f, before: was[f], after: now[f] }));
  });
  if (changed.length) await audit(req, 'market.update', { type: 'market', id: code }, { changes: changed });
  return (await adminMarkets()).find((m) => m.code === code)!;
}

const pick = (m: MarketInput | MarketView) => Object.fromEntries(FIELDS.map((f) => [f, m[f]])) as Record<(typeof FIELDS)[number], unknown>;
