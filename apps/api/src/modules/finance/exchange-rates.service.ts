import type { Request } from 'express';
import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm';
import {
  appliedFxRate,
  convertToNpr,
  FX_CURRENCIES,
  FX_CURRENCY_NAMES,
  FX_LIMITS,
  type ExchangeRateView,
  type ExchangeRatesOverview,
  type FxCurrency,
  type FxSnapshot,
} from '@yatrahyve/shared';
import { db, schema, type Db, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import type { Env } from '../../config/env';
import { registerApprovalHandler, requestOrExecute } from '../identity/approvals.service';

/**
 * Exchange rates (6.1). Customers and agencies pay in rupees; a supplier that prices in another currency is
 * converted at Finance's rate plus a buffer, fixed on the quote (`price_quotes` and `bookings` keep the rate row).
 *
 * - Setting a rate is the approval action `finance.fx.set` (maker-checker, on by default).
 * - Rates are history (the table rejects UPDATE and DELETE); the newest row per currency is in force.
 * - A rate older than its `max_age_days` can't be quoted with: the product says prices are unavailable rather
 *   than sell at a forgotten rate.
 */

const R = schema.exchangeRates;
type RateRow = typeof R.$inferSelect;
const DAY = 86_400_000;

export const isFxCurrency = (c: string): c is FxCurrency => (FX_CURRENCIES as readonly string[]).includes(c);

async function latest(currency: FxCurrency, d: Db | Tx = db()): Promise<RateRow | null> {
  const [r] = await d.select().from(R).where(eq(R.currency, currency)).orderBy(desc(R.effectiveFrom), desc(R.createdAt)).limit(1);
  return r ?? null;
}

const staleAt = (r: RateRow) => new Date(r.effectiveFrom.getTime() + r.maxAgeDays * DAY);

/**
 * The rate to quote with now, or FX_RATE_UNAVAILABLE. Product modules call `convertSupplierPrice`; this is for
 * callers that need the rate itself.
 */
export async function quotingRate(currency: string, now = new Date(), d: Db | Tx = db()): Promise<{ row: RateRow; applied: number }> {
  if (!isFxCurrency(currency)) throw new AppError('FX_RATE_UNAVAILABLE', `Prices in ${currency} can't be shown: YatraHyve doesn't convert that currency yet.`);
  const row = await latest(currency, d);
  if (!row) throw new AppError('FX_RATE_UNAVAILABLE', `Prices in ${currency} can't be shown right now: no exchange rate has been set.`);
  if (now >= staleAt(row)) throw new AppError('FX_RATE_UNAVAILABLE', `Prices in ${currency} can't be shown right now: the exchange rate needs updating.`);
  return { row, applied: appliedFxRate(row.rate, row.bufferPercent) };
}

/**
 * A supplier's price in rupees. Rupee prices pass through; foreign ones are converted at the quoting rate and come
 * back with the snapshot to keep on the quote and the booking.
 */
export async function convertSupplierPrice(currency: string, amount: number, d: Db | Tx = db()): Promise<{ npr: number; fx: FxSnapshot | null }> {
  if (currency === 'NPR') return { npr: amount, fx: null };
  const { row, applied } = await quotingRate(currency, new Date(), d);
  return { npr: convertToNpr(amount, applied), fx: { currency: row.currency as FxCurrency, supplierAmount: amount, appliedRate: applied, rateId: row.id } };
}

/** The booking columns for a conversion (all null for a rupee supplier). */
export const bookingFxColumns = (fx: FxSnapshot | null) => ({
  supplierCurrency: fx?.currency ?? null,
  supplierAmount: fx?.supplierAmount ?? null,
  fxRate: fx?.appliedRate ?? null,
  fxRateId: fx?.rateId ?? null,
});

/**
 * 7.2: the rates prices may be *shown* at (display currencies): Finance's rate as entered, without the supplier
 * buffer, for every currency whose rate is in force. A stale rate is left out, so the sites show rupees only.
 */
export async function displayRates(now = new Date(), d: Db | Tx = db()): Promise<{ currency: FxCurrency; nprPerUnit: number; asOf: string }[]> {
  const rows = await d.selectDistinctOn([R.currency]).from(R).orderBy(R.currency, desc(R.effectiveFrom), desc(R.createdAt));
  return rows.filter((r) => isFxCurrency(r.currency) && now < staleAt(r)).map((r) => ({ currency: r.currency as FxCurrency, nprPerUnit: r.rate, asOf: r.effectiveFrom.toISOString() }));
}

// ---------------------------------------------------------------- development sample

const SAMPLE_SOURCE = 'Sample for testing (NRB selling rate, 7 Dec 2026)';
const SAMPLE_USD_RATE = 149.06;

/**
 * A USD rate for the embedded development database, so products priced in dollars can be tried without setting one
 * by hand. It never replaces a rate Finance has set, is renewed only when the sample itself has gone stale, and is
 * not written in production.
 */
export async function ensureSampleExchangeRate(env: Pick<Env, 'NODE_ENV'>, d: Db = db(), now = new Date()): Promise<boolean> {
  if (env.NODE_ENV === 'production') return false;
  const r = await latest('USD', d);
  if (r && (r.source !== SAMPLE_SOURCE || now < staleAt(r))) return false;
  await d.insert(R).values({ currency: 'USD', rate: SAMPLE_USD_RATE, bufferPercent: FX_LIMITS.defaultBufferPercent, maxAgeDays: FX_LIMITS.maxMaxAgeDays, source: SAMPLE_SOURCE, effectiveFrom: now });
  return true;
}

// ---------------------------------------------------------------- views

// Outer columns written literally: Drizzle renders ${R.setBy} unqualified inside a raw subquery.
const staffName = (col: 'set_by' | 'approved_by') => sql<string | null>`(select full_name from staff_users where id = ${sql.raw(`"exchange_rates"."${col}"`)})`;

function toView(r: RateRow & { setByName: string | null; approvedByName: string | null }, current: boolean, now: Date): ExchangeRateView {
  const stale = staleAt(r);
  return {
    id: r.id,
    currency: r.currency as FxCurrency,
    rate: r.rate,
    bufferPercent: r.bufferPercent,
    appliedRate: appliedFxRate(r.rate, r.bufferPercent),
    maxAgeDays: r.maxAgeDays,
    effectiveFrom: r.effectiveFrom.toISOString(),
    staleAt: stale.toISOString(),
    state: !current ? 'SUPERSEDED' : now >= stale ? 'STALE' : 'CURRENT',
    source: r.source,
    note: r.note,
    setByName: r.setByName,
    approvedByName: r.approvedByName,
  };
}

const withNames = () => ({ ...getTableColumns(R), setByName: staffName('set_by'), approvedByName: staffName('approved_by') });

export async function exchangeRatesOverview(): Promise<ExchangeRatesOverview> {
  const now = new Date();
  const rows = await db()
    .selectDistinctOn([R.currency], withNames())
    .from(R)
    .orderBy(R.currency, desc(R.effectiveFrom), desc(R.createdAt));
  const pending = await db()
    .select({
      id: schema.approvalRequests.id,
      payload: schema.approvalRequests.payload,
      createdAt: schema.approvalRequests.createdAt,
      requestedByName: sql<string>`(select full_name from staff_users where id = "approval_requests"."requested_by")`,
    })
    .from(schema.approvalRequests)
    .where(and(eq(schema.approvalRequests.action, 'finance.fx.set'), eq(schema.approvalRequests.status, 'PENDING')))
    .orderBy(desc(schema.approvalRequests.createdAt));
  return {
    current: rows.map((r) => toView(r, true, now)),
    pending: pending.map((p) => {
      const pl = p.payload as SetRatePayload;
      return { approvalId: p.id, currency: pl.currency, rate: pl.rate, bufferPercent: pl.bufferPercent, requestedByName: p.requestedByName, requestedAt: p.createdAt.toISOString() };
    }),
  };
}

export async function rateHistory(currency: FxCurrency, limit = 50): Promise<ExchangeRateView[]> {
  const now = new Date();
  const rows = await db().select(withNames()).from(R).where(eq(R.currency, currency)).orderBy(desc(R.effectiveFrom), desc(R.createdAt)).limit(limit);
  return rows.map((r, i) => toView(r, i === 0, now));
}

// ---------------------------------------------------------------- setting a rate

export interface SetRatePayload {
  currency: FxCurrency;
  rate: number;
  bufferPercent: number;
  maxAgeDays: number;
  source: string;
  note: string | null;
}

/** A change this large from the rate in force needs a note saying why (a typo guard). */
export const FX_BIG_CHANGE_PERCENT = 5;

export async function requestRate(req: Request, input: SetRatePayload) {
  if (input.bufferPercent < 0 || input.bufferPercent > FX_LIMITS.maxBufferPercent) throw new AppError('VALIDATION_ERROR', `The buffer must be between 0 and ${FX_LIMITS.maxBufferPercent}%`);
  if (input.maxAgeDays < FX_LIMITS.minMaxAgeDays || input.maxAgeDays > FX_LIMITS.maxMaxAgeDays) {
    throw new AppError('VALIDATION_ERROR', `A rate can be used for ${FX_LIMITS.minMaxAgeDays} to ${FX_LIMITS.maxMaxAgeDays} days`);
  }
  const prev = await latest(input.currency);
  if (prev && Math.abs(input.rate - prev.rate) / prev.rate > FX_BIG_CHANGE_PERCENT / 100 && !input.note) {
    throw new AppError('VALIDATION_ERROR', `That is more than ${FX_BIG_CHANGE_PERCENT}% away from the current rate (${prev.rate}). Add a note saying why.`);
  }
  return requestOrExecute(req, 'finance.fx.set', {
    payload: input,
    entity: { type: 'exchange_rate', id: input.currency },
    summary: `Set ${input.currency} (${FX_CURRENCY_NAMES[input.currency]}) to NPR ${input.rate} with a ${input.bufferPercent}% buffer, usable for ${input.maxAgeDays} days`,
    note: input.note,
  });
}

registerApprovalHandler<SetRatePayload>('finance.fx.set', async (p, ctx) => {
  const [row] = await db()
    .insert(R)
    .values({
      currency: p.currency,
      rate: p.rate,
      bufferPercent: p.bufferPercent,
      maxAgeDays: p.maxAgeDays,
      source: p.source,
      note: p.note,
      setBy: ctx.requestedBy,
      approvedBy: ctx.approvedBy !== ctx.requestedBy ? ctx.approvedBy : null,
    })
    .returning();
  return { id: row.id, currency: row.currency, rate: row.rate, bufferPercent: row.bufferPercent, appliedRate: appliedFxRate(row.rate, row.bufferPercent) };
});
