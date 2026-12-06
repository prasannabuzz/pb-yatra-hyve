/**
 * Advanced analytics (7.8): the booking funnel from first-party events, supplier performance from the API call log
 * and the bookings, margins by product, supplier and agency, agency performance, and each agency's own funnel and
 * earnings. Money figures reuse the 3.2 per-booking facts (reports.service), so they agree with the sales reports.
 * See docs/analytics.md.
 */
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  ANALYTICS_CHANNEL_LABELS,
  PRODUCT_LABELS,
  groupFacts,
  summariseFacts,
  salesRates,
  type AgencyAnalytics,
  type AgencyMarginRow,
  type AgencyPerformanceRow,
  type AnalyticsChannel,
  type FunnelCounts,
  type FunnelReport,
  type FunnelRowOf,
  type MarginRow,
  type MarginsReport,
  type ProductType,
  type SalesFact,
  type SalesRow,
  type SupplierAnalyticsRow,
} from '@yatrahyve/shared';
import { AppError } from '../../core/errors';
import { db, schema } from '../../db/client';
import { addDays, facts, nptToday } from '../reports/reports.service';

const DAY = 86_400_000;
const MAX_DAYS = 366;
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const num = (v: unknown) => Number(v ?? 0);
const rate = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10_000) / 10_000 : null);
const startOf = (day: string) => new Date(`${day}T00:00:00+05:45`);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Rows of a raw query, from node-postgres or PGlite. */
const rowsOf = (r: unknown) => (((r as { rows?: unknown[] }).rows ?? r) as Record<string, any>[]);

export interface Period {
  from: string;
  to: string;
  days: number;
}

/** From/to (YYYY-MM-DD, Nepal time, inclusive); by default the last 30 days to today. */
export function analyticsPeriod(q: { from?: unknown; to?: unknown }): Period {
  const today = nptToday();
  const to = typeof q.to === 'string' && q.to ? q.to : today;
  const from = typeof q.from === 'string' && q.from ? q.from : addDays(to, -29);
  if (!DATE.test(from) || !DATE.test(to)) throw new AppError('VALIDATION_ERROR', 'Dates are YYYY-MM-DD');
  if (from > to) throw new AppError('VALIDATION_ERROR', '"from" must not be after "to"');
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
  if (days > MAX_DAYS) throw new AppError('VALIDATION_ERROR', `A report can cover up to ${MAX_DAYS} days`);
  return { from, to, days };
}

// ------------------------------------------------------------------------------------------------------ funnel

export interface FunnelFilter {
  product?: ProductType | null;
  channel?: AnalyticsChannel | null;
  agencyIds?: string[];
}

function counts(r: Record<string, unknown>): FunnelCounts {
  const c = {
    visits: num(r.visits),
    search: num(r.search),
    results: num(r.results),
    offer: num(r.offer),
    checkout: num(r.checkout),
    payment: num(r.payment),
    booked: num(r.booked),
    abandoned: num(r.abandoned),
  };
  return { ...c, conversion: rate(c.booked, c.search), abandonRate: rate(c.abandoned, c.checkout) };
}

const EMPTY = counts({});

export async function funnelReport(p: Period, f: FunnelFilter = {}): Promise<FunnelReport> {
  if (f.agencyIds && !f.agencyIds.length) return { period: p, filters: { product: f.product ?? null, channel: f.channel ?? null }, totals: EMPTY, products: [], channels: [], routes: [], series: [] };
  const where: SQL[] = [sql`e.occurred_at >= ${startOf(p.from)}`, sql`e.occurred_at < ${startOf(addDays(p.to, 1))}`];
  if (f.product) where.push(sql`e.product = ${f.product}`);
  if (f.channel) where.push(sql`e.channel = ${f.channel}`);
  if (f.agencyIds) where.push(sql`e.agency_id in (${sql.join(f.agencyIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  const cond = sql.join(where, sql` and `);
  // One row per visit, product and channel: which steps it reached, and the route it searched.
  const visits = sql`select e.visit_id, e.product, e.channel,
      max(e.route) filter (where e.stage = 'SEARCH') as route,
      bool_or(e.stage = 'SEARCH') as s, bool_or(e.stage = 'SEARCH' and coalesce(e.results, 0) > 0) as r,
      bool_or(e.stage = 'OFFER') as o, bool_or(e.stage = 'CHECKOUT') as c,
      bool_or(e.stage = 'PAYMENT') as p, bool_or(e.stage = 'BOOKED') as b
    from analytics_events e where ${cond} group by e.visit_id, e.product, e.channel`;
  const agg = sql`count(distinct v.visit_id)::int as visits,
      (count(distinct v.visit_id) filter (where v.s))::int as search,
      (count(distinct v.visit_id) filter (where v.r))::int as results,
      (count(distinct v.visit_id) filter (where v.o))::int as offer,
      (count(distinct v.visit_id) filter (where v.c))::int as checkout,
      (count(distinct v.visit_id) filter (where v.p))::int as payment,
      (count(distinct v.visit_id) filter (where v.b))::int as booked,
      (count(distinct v.visit_id) filter (where v.c and not v.b))::int as abandoned`;
  const [grouped, series] = await Promise.all([
    db().execute(sql`with v as (${visits})
      select v.product, v.channel, v.route, grouping(v.product) as gp, grouping(v.channel) as gc, grouping(v.route) as gr, ${agg}
      from v group by grouping sets ((), (v.product), (v.channel), (v.product, v.route))`),
    db().execute(sql`select to_char(e.occurred_at at time zone 'Asia/Kathmandu', 'YYYY-MM-DD') as day,
        (count(distinct e.visit_id) filter (where e.stage = 'SEARCH'))::int as search,
        (count(distinct e.visit_id) filter (where e.stage = 'BOOKED'))::int as booked
      from analytics_events e where ${cond} group by 1 order by 1`),
  ]);
  const rows = rowsOf(grouped);
  const totals = rows.find((r) => num(r.gp) && num(r.gc) && num(r.gr));
  const products = rows
    .filter((r) => !num(r.gp) && num(r.gc) && num(r.gr))
    .map((r) => ({ key: r.product as ProductType, label: PRODUCT_LABELS[r.product as ProductType] ?? r.product, ...counts(r) }))
    .sort((a, b) => b.search - a.search || b.booked - a.booked);
  const channels = rows
    .filter((r) => num(r.gp) && !num(r.gc))
    .map((r) => ({ key: r.channel as AnalyticsChannel, label: ANALYTICS_CHANNEL_LABELS[r.channel as AnalyticsChannel] ?? r.channel, ...counts(r) }))
    .sort((a, b) => b.search - a.search);
  const routes = rows
    .filter((r) => !num(r.gp) && num(r.gc) && !num(r.gr) && r.route)
    .map((r) => ({ key: `${r.product}:${r.route}`, label: String(r.route), product: r.product as ProductType, ...counts(r) }))
    .sort((a, b) => b.search - a.search || b.booked - a.booked)
    .slice(0, 50);
  return {
    period: p,
    filters: { product: f.product ?? null, channel: f.channel ?? null },
    totals: totals ? counts(totals) : EMPTY,
    products,
    channels,
    routes,
    series: rowsOf(series).map((r) => ({ day: String(r.day), search: num(r.search), booked: num(r.booked) })),
  };
}

// ------------------------------------------------------------------------------------------ supplier performance

export async function supplierAnalytics(p: Period, product?: ProductType | null): Promise<SupplierAnalyticsRow[]> {
  const from = startOf(p.from);
  const to = startOf(addDays(p.to, 1));
  const productCond = product ? sql`and b.product_type = ${product}` : sql``;
  const [defs, calls, ops, outcomes, bookings, refunds] = await Promise.all([
    db().select({ code: schema.suppliers.code, name: schema.suppliers.name, productType: schema.suppliers.productType }).from(schema.suppliers),
    db().execute(sql`select provider, count(*)::int as calls, (count(*) filter (where outcome <> 'SUCCESS'))::int as failures,
        percentile_cont(0.5) within group (order by duration_ms) as p50, percentile_cont(0.95) within group (order by duration_ms) as p95
      from api_transactions where created_at >= ${from} and created_at < ${to} group by provider`),
    db().execute(sql`select provider, operation, count(*)::int as calls, (count(*) filter (where outcome <> 'SUCCESS'))::int as failures,
        percentile_cont(0.5) within group (order by duration_ms) as p50, percentile_cont(0.95) within group (order by duration_ms) as p95
      from api_transactions where created_at >= ${from} and created_at < ${to} group by provider, operation`),
    db().execute(sql`select provider, outcome, count(*)::int as n from api_transactions
      where created_at >= ${from} and created_at < ${to} and outcome <> 'SUCCESS' group by provider, outcome`),
    db().execute(sql`select b.provider, count(*)::int as bookings,
        (count(*) filter (where exists (select 1 from booking_status_history h where h.booking_id = b.id and h.to_status in ('FAILED','TICKETING_FAILED'))))::int as refusals,
        percentile_cont(0.5) within group (order by c.secs) as c50, percentile_cont(0.9) within group (order by c.secs) as c90
      from bookings b
      left join lateral (select extract(epoch from (min(h2.created_at) - min(h1.created_at)))::float as secs
        from booking_status_history h1 join booking_status_history h2 on h2.booking_id = h1.booking_id and h2.to_status = 'TICKETED'
        where h1.booking_id = b.id and h1.to_status = 'PAYMENT_SUCCESS') c on true
      where b.created_at >= ${from} and b.created_at < ${to} ${productCond} group by b.provider`),
    db().execute(sql`select b.provider, count(*)::int as refunds,
        (count(*) filter (where r.status in ('REQUESTED','PENDING')))::int as pending,
        percentile_cont(0.5) within group (order by extract(epoch from (r.processed_at - r.created_at)) / 3600) filter (where r.status = 'PROCESSED' and r.processed_at is not null) as h50,
        percentile_cont(0.9) within group (order by extract(epoch from (r.processed_at - r.created_at)) / 3600) filter (where r.status = 'PROCESSED' and r.processed_at is not null) as h90,
        max(extract(epoch from (now() - r.created_at)) / 3600) filter (where r.status in ('REQUESTED','PENDING')) as oldest
      from refunds r join bookings b on b.id = r.booking_id
      where r.created_at >= ${from} and r.created_at < ${to} ${productCond} group by b.provider`),
  ]);
  const def = new Map(defs.map((d) => [d.code, d]));
  const bk = new Map(rowsOf(bookings).map((r) => [r.provider as string, r]));
  const rf = new Map(rowsOf(refunds).map((r) => [r.provider as string, r]));
  const call = new Map(rowsOf(calls).map((r) => [r.provider as string, r]));
  // Call logs exist for every supplier and for internal providers; keep known suppliers and those with bookings.
  const providers = new Set<string>([...bk.keys(), ...rf.keys(), ...[...call.keys()].filter((k) => def.has(k))]);
  const ms = (v: unknown) => (v == null ? null : Math.round(num(v)));
  const out: SupplierAnalyticsRow[] = [];
  for (const provider of providers) {
    const d = def.get(provider);
    const productType = (d?.productType as ProductType | null) ?? null;
    if (product && productType && productType !== product && !bk.has(provider)) continue;
    const c = call.get(provider);
    const b = bk.get(provider);
    const f = rf.get(provider);
    const bookingsN = num(b?.bookings);
    const refusals = num(b?.refusals);
    out.push({
      provider,
      name: d?.name ?? provider,
      productType,
      calls: num(c?.calls),
      failures: num(c?.failures),
      failureRate: c ? rate(num(c.failures), num(c.calls)) : null,
      failuresByOutcome: Object.fromEntries(rowsOf(outcomes).filter((o) => o.provider === provider).map((o) => [o.outcome, num(o.n)])),
      p50Ms: ms(c?.p50),
      p95Ms: ms(c?.p95),
      operations: rowsOf(ops)
        .filter((o) => o.provider === provider)
        .map((o) => ({ operation: String(o.operation), calls: num(o.calls), failures: num(o.failures), failureRate: rate(num(o.failures), num(o.calls)), p50Ms: ms(o.p50), p95Ms: ms(o.p95) }))
        .sort((a, z) => z.calls - a.calls),
      bookings: bookingsN,
      refusals,
      refusalRate: rate(refusals, bookingsN),
      confirmP50Seconds: ms(b?.c50),
      confirmP90Seconds: ms(b?.c90),
      refunds: num(f?.refunds),
      refundsPending: num(f?.pending),
      refundP50Hours: f?.h50 == null ? null : r2(num(f.h50)),
      refundP90Hours: f?.h90 == null ? null : r2(num(f.h90)),
      oldestPendingRefundHours: f?.oldest == null ? null : r2(num(f.oldest)),
    });
  }
  return out.sort((a, b) => b.bookings - a.bookings || b.calls - a.calls || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------------- margins

const marginOf = (r: SalesRow): MarginRow => ({
  key: r.key,
  label: r.label,
  sold: r.sold,
  gbv: r.gbv,
  supplierCost: r.supplierCost,
  netRevenue: r.netRevenue,
  agencyCommission: r.agencyCommission,
  refundAmount: r.refundAmount,
  margin: r.margin,
});

async function agencyNames(ids: string[]) {
  if (!ids.length) return new Map<string, { code: string; name: string; accountType: string }>();
  const A = schema.agencies;
  const rows = await db().select({ id: A.id, code: A.code, legalName: A.legalName, tradeName: A.tradeName, accountType: A.accountType }).from(A).where(inArray(A.id, ids));
  return new Map(rows.map((a) => [a.id, { code: a.code, name: a.tradeName || a.legalName, accountType: a.accountType }]));
}

export async function marginsReport(p: Period, product?: ProductType | null): Promise<MarginsReport> {
  const list = await facts(p.from, p.to, { product: product ?? null });
  const [defs, names] = await Promise.all([
    db().select({ code: schema.suppliers.code, name: schema.suppliers.name, productType: schema.suppliers.productType }).from(schema.suppliers),
    agencyNames([...new Set(list.map((f) => f.agencyId).filter((x): x is string => !!x))]),
  ]);
  const def = new Map(defs.map((d) => [d.code, d]));
  const totals = summariseFacts(list);
  const byMargin = (a: MarginRow, b: MarginRow) => b.netRevenue - a.netRevenue || b.gbv - a.gbv;
  return {
    period: p,
    totals: marginOf({ key: 'total', label: 'Total', ...totals, ...salesRates(totals) }),
    products: groupFacts(list, (f) => f.productType, (k) => PRODUCT_LABELS[k as ProductType] ?? k).map(marginOf).sort(byMargin),
    suppliers: groupFacts(list, (f) => f.provider, (k) => def.get(k)?.name ?? k)
      .map((r) => ({ ...marginOf(r), productType: (def.get(r.key)?.productType as ProductType | null) ?? (list.find((f) => f.provider === r.key)?.productType ?? null) }))
      .sort(byMargin),
    agencies: groupFacts(list, (f) => f.agencyId, (k) => names.get(k)?.name ?? 'Unknown agency')
      .map((r) => ({ ...marginOf(r), agencyCode: names.get(r.key)?.code ?? '' }))
      .sort(byMargin),
  };
}

// ---------------------------------------------------------------------------------------- agency performance

export async function agencyPerformance(p: Period): Promise<AgencyPerformanceRow[]> {
  const list = (await facts(p.from, p.to, { channel: 'B2B' })).filter((f) => f.agencyId);
  const portal = await db().execute(sql`select agency_id,
      (count(distinct visit_id) filter (where stage = 'SEARCH'))::int as search,
      (count(distinct visit_id) filter (where stage = 'BOOKED'))::int as booked
    from analytics_events where channel = 'B2B' and agency_id is not null
      and occurred_at >= ${startOf(p.from)} and occurred_at < ${startOf(addDays(p.to, 1))} group by agency_id`);
  const portalRows = rowsOf(portal);
  const ids = [...new Set([...list.map((f) => f.agencyId!), ...portalRows.map((r) => String(r.agency_id))])];
  const [names, last] = await Promise.all([
    agencyNames(ids),
    ids.length
      ? db()
          .select({ agencyId: schema.bookings.agencyId, at: sql<string>`max(${schema.bookings.createdAt})` })
          .from(schema.bookings)
          .where(and(eq(schema.bookings.channel, 'B2B'), inArray(schema.bookings.agencyId, ids)))
          .groupBy(schema.bookings.agencyId)
      : [],
  ]);
  const lastAt = new Map(last.map((l) => [l.agencyId, l.at]));
  return ids
    .map((id) => {
      const fs = list.filter((f) => f.agencyId === id);
      const m = summariseFacts(fs);
      const rt = salesRates(m);
      const pr = portalRows.find((r) => String(r.agency_id) === id);
      const n = names.get(id);
      const at = lastAt.get(id);
      return {
        agencyId: id,
        agencyCode: n?.code ?? '',
        name: n?.name ?? 'Unknown agency',
        accountType: n?.accountType ?? 'AGENCY',
        bookings: m.bookings,
        sold: m.sold,
        gbv: m.gbv,
        netRevenue: m.netRevenue,
        margin: rt.margin,
        commission: m.agencyCommission,
        conversion: rt.conversion,
        cancellationRate: rt.cancellationRate,
        refundRate: rt.refundRate,
        averageSale: rt.averageBookingValue,
        portalSearches: num(pr?.search),
        portalBooked: num(pr?.booked),
        lastBookingAt: at ? new Date(at).toISOString() : null,
      };
    })
    .sort((a, b) => b.gbv - a.gbv || b.bookings - a.bookings || a.name.localeCompare(b.name));
}

// -------------------------------------------------------------------------------------------- an agency's own

function agencyMargin(key: string, label: string, list: SalesFact[]): AgencyMarginRow {
  const sold = list.filter((f) => f.sold);
  const sales = r2(sold.reduce((s, f) => s + f.total, 0));
  const commission = r2(sold.reduce((s, f) => s + f.agencyCommission, 0));
  const markup = r2(sold.reduce((s, f) => s + f.agencyMarkup, 0));
  const earnings = r2(commission + markup);
  return { key, label, sold: sold.length, sales, commission, markup, earnings, margin: rate(earnings, sales) };
}

/** The agency's own funnel (its portal visits) and what it earned per product. Never YatraHyve's costs. */
export async function agencyAnalytics(agencyId: string, p: Period): Promise<AgencyAnalytics> {
  const [fun, list] = await Promise.all([funnelReport(p, { channel: 'B2B', agencyIds: [agencyId] }), facts(p.from, p.to, { agencyIds: [agencyId] })]);
  const products = [...new Set(list.map((f) => f.productType))]
    .map((k) => agencyMargin(k, PRODUCT_LABELS[k] ?? k, list.filter((f) => f.productType === k)))
    .sort((a, b) => b.earnings - a.earnings || b.sales - a.sales);
  return {
    period: p,
    funnel: { totals: fun.totals, products: fun.products, routes: fun.routes },
    margins: { totals: agencyMargin('total', 'Total', list), products },
  };
}

export type { FunnelRowOf };
