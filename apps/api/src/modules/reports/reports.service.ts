/**
 * Sales reporting (3.2). One query loads a fact row per booking in the window (money, outcome, route,
 * supplier, agency, cancellation and refund); every table in the report is a grouping of those rows, so
 * the numbers always add up across tables. See docs/reporting.md for the definitions.
 *
 * Correlated subqueries name the outer table literally (`bookings.id`): Drizzle renders an interpolated
 * column unqualified inside a select-list subquery, which would bind to the inner table.
 */
import { and, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import {
  bucketsBetween,
  cancellationReasonsOf,
  funnelOf,
  supplierRowsOf,
  groupFacts,
  salesRates,
  seriesOf,
  summariseFacts,
  type SalesFact,
  type Channel,
  type FunnelRow,
  type ProductType,
  type ReportGranularity,
  type DashboardPerformance,
  type SalesMetrics,
  type SalesReport,
  type SalesRow,
  type SupplierPerformanceRow,
  PRODUCT_LABELS,
  CHANNEL_LABELS,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';

const DAY = 86_400_000;
const NPT_OFFSET = 5.75 * 3600_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
export const nptToday = () => new Date(Date.now() + NPT_OFFSET).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const startOf = (day: string) => new Date(`${day}T00:00:00+05:45`);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;

type Fact = SalesFact;

const num = (v: unknown) => Number(v ?? 0);

export async function facts(from: string, to: string, filter: { product?: ProductType | null; channel?: Channel | null; agencyIds?: string[] }): Promise<Fact[]> {
  const B = schema.bookings;
  const where: SQL[] = [gte(B.createdAt, startOf(from)), lt(B.createdAt, startOf(addDays(to, 1)))];
  if (filter.product) where.push(eq(B.productType, filter.product));
  if (filter.channel) where.push(eq(B.channel, filter.channel));
  if (filter.agencyIds) {
    if (!filter.agencyIds.length) return [];
    where.push(eq(B.channel, 'B2B'), inArray(B.agencyId, filter.agencyIds));
  }
  const rows = await db()
    .select({
      id: B.id,
      day: sql<string>`to_char(bookings.created_at at time zone 'Asia/Kathmandu', 'YYYY-MM-DD')`,
      productType: B.productType,
      channel: B.channel,
      agencyId: B.agencyId,
      agencyUserId: B.agencyUserId,
      provider: B.provider,
      status: B.status,
      pax: sql<number>`(bookings.adults + bookings.children)`,
      total: B.totalAmount,
      net: B.netFareTotal,
      markup: B.markupTotal,
      fee: B.serviceFeeTotal,
      discount: B.discountTotal,
      agencyCommission: B.agencyCommissionTotal,
      agencyMarkup: B.agencyMarkupTotal,
      supplierCommission: sql<number>`coalesce((select sum(coalesce((e->>'commission')::numeric, 0) * coalesce((e->>'count')::numeric, 1)) from jsonb_array_elements(case when jsonb_typeof(bookings.fare_breakdown) = 'array' then bookings.fare_breakdown else '[]'::jsonb end) e), 0)::float`,
      sold: sql<boolean>`exists (select 1 from booking_status_history h where h.booking_id = bookings.id and h.to_status = 'TICKETED')`,
      held: sql<boolean>`exists (select 1 from booking_status_history h where h.booking_id = bookings.id and h.to_status = 'RESERVED')`,
      paid: sql<boolean>`exists (select 1 from payments p where p.booking_id = bookings.id and p.status in ('SUCCESS', 'REFUNDED'))`,
      collected: sql<number>`coalesce((select sum(coalesce(p.verified_amount, p.amount)) from payments p where p.booking_id = bookings.id and p.status in ('SUCCESS', 'REFUNDED')), 0)::float`,
      route: sql<string | null>`coalesce(
        (select s.origin || '–' || s.destination from booking_segments s where s.booking_id = bookings.id and s.direction = 'OUTBOUND' limit 1),
        (select t.origin || '–' || t.destination from booking_bus_trips t where t.booking_id = bookings.id))`,
      routeName: sql<string | null>`(select t.origin_name || ' → ' || t.destination_name from booking_bus_trips t where t.booking_id = bookings.id)`,
      cancellation: sql<string | null>`(select c.status from cancellations c where c.booking_id = bookings.id order by c.created_at desc limit 1)`,
      cancellationReason: sql<string | null>`(select c.reason from cancellations c where c.booking_id = bookings.id order by c.created_at desc limit 1)`,
      refunds: sql<number>`(select count(*) from refunds r where r.booking_id = bookings.id and r.status <> 'REJECTED')::int`,
      refundAmount: sql<number>`coalesce((select sum(r.amount) from refunds r where r.booking_id = bookings.id and r.status <> 'REJECTED'), 0)::float`,
      refundsPaid: sql<number>`coalesce((select sum(r.amount) from refunds r where r.booking_id = bookings.id and r.status = 'PROCESSED'), 0)::float`,
      issueSeconds: sql<number | null>`(select extract(epoch from (max(h2.created_at) - min(h1.created_at)))::float
        from booking_status_history h1, booking_status_history h2
        where h1.booking_id = bookings.id and h1.to_status = 'PAYMENT_SUCCESS' and h2.booking_id = bookings.id and h2.to_status = 'TICKETED')`,
    })
    .from(B)
    .where(and(...where));
  return rows.map((r) => ({
    ...r,
    productType: r.productType as ProductType,
    channel: r.channel as Channel,
    pax: num(r.pax),
    supplierCommission: num(r.supplierCommission),
    collected: num(r.collected),
    refunds: num(r.refunds),
    refundAmount: num(r.refundAmount),
    refundsPaid: num(r.refundsPaid),
    issueSeconds: r.issueSeconds == null ? null : num(r.issueSeconds),
    sold: !!r.sold,
    held: !!r.held,
    paid: !!r.paid,
  }));
}

export const summarise = summariseFacts;
const groupRows = groupFacts;

async function supplierPerformance(list: Fact[], from: string, to: string): Promise<SupplierPerformanceRow[]> {
  const T = schema.apiTransactions;
  const [defs, calls] = await Promise.all([
    db().select({ code: schema.suppliers.code, name: schema.suppliers.name, productType: schema.suppliers.productType }).from(schema.suppliers),
    db()
      .select({
        provider: T.provider,
        total: sql<number>`count(*)::int`,
        ok: sql<number>`(count(*) filter (where ${T.outcome} = 'SUCCESS'))::int`,
        avgMs: sql<number | null>`(avg(${T.durationMs}) filter (where ${T.outcome} = 'SUCCESS'))::float`,
      })
      .from(T)
      .where(and(gte(T.createdAt, startOf(from)), lt(T.createdAt, startOf(addDays(to, 1)))))
      .groupBy(T.provider),
  ]);
  return supplierRowsOf(list, defs, calls.map((c) => ({ provider: c.provider, total: num(c.total), ok: num(c.ok), avgMs: c.avgMs == null ? null : num(c.avgMs) })));
}

async function funnel(list: Fact[], from: string, to: string, product?: ProductType | null): Promise<FunnelRow[]> {
  const S = schema.flightSearches;
  const [{ n }] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(S)
    .where(and(gte(S.createdAt, startOf(from)), lt(S.createdAt, startOf(addDays(to, 1)))));
  // Only flight searches are logged today (flight_searches); bus and eSIM searches aren't.
  return funnelOf(list, { FLIGHT: num(n) }, product);
}

async function payments(from: string, to: string, filter: { product?: ProductType | null; channel?: Channel | null }) {
  const P = schema.payments;
  const B = schema.bookings;
  const where: SQL[] = [gte(B.createdAt, startOf(from)), lt(B.createdAt, startOf(addDays(to, 1)))];
  if (filter.product) where.push(eq(B.productType, filter.product));
  if (filter.channel) where.push(eq(B.channel, filter.channel));
  const rows = await db()
    .select({
      gateway: P.gateway,
      attempts: sql<number>`count(*)::int`,
      success: sql<number>`(count(*) filter (where ${P.status} in ('SUCCESS', 'REFUNDED')))::int`,
      failed: sql<number>`(count(*) filter (where ${P.status} = 'FAILED'))::int`,
      amount: sql<number>`coalesce(sum(coalesce(${P.verifiedAmount}, ${P.amount})) filter (where ${P.status} in ('SUCCESS', 'REFUNDED')), 0)::float`,
    })
    .from(P)
    .innerJoin(B, eq(B.id, P.bookingId))
    .where(and(...where))
    .groupBy(P.gateway);
  return rows.map((r) => ({ gateway: r.gateway, attempts: num(r.attempts), success: num(r.success), failed: num(r.failed), amount: r2(num(r.amount)) })).sort((a, b) => b.amount - a.amount);
}

export interface ReportQuery {
  from: string;
  to: string;
  granularity: ReportGranularity;
  product?: ProductType | null;
  channel?: Channel | null;
}

export async function salesReport(q: ReportQuery): Promise<SalesReport> {
  const days = daysBetween(q.from, q.to);
  const prevTo = addDays(q.from, -1);
  const prevFrom = addDays(q.from, -days);
  const filter = { product: q.product ?? null, channel: q.channel ?? null };
  const [cur, prev] = await Promise.all([facts(q.from, q.to, filter), facts(prevFrom, prevTo, filter)]);
  const agencyIds = [...new Set(cur.map((f) => f.agencyId).filter((x): x is string => !!x))];
  const [agencies, suppliers, fun, pays] = await Promise.all([
    agencyIds.length ? db().select({ id: schema.agencies.id, code: schema.agencies.code, legalName: schema.agencies.legalName, tradeName: schema.agencies.tradeName }).from(schema.agencies).where(inArray(schema.agencies.id, agencyIds)) : [],
    supplierPerformance(cur, q.from, q.to),
    funnel(cur, q.from, q.to, q.product),
    payments(q.from, q.to, filter),
  ]);

  const totals = summarise(cur);
  const previous = summarise(prev);
  const agencyName = new Map(agencies.map((a) => [a.id, a]));
  return {
    period: { from: q.from, to: q.to, days, granularity: q.granularity },
    filters: filter,
    totals: { ...totals, ...salesRates(totals) },
    previous: { ...previous, ...salesRates(previous) },
    series: seriesOf(cur, q.from, q.to, q.granularity),
    products: groupRows(cur, (f) => f.productType, (k) => PRODUCT_LABELS[k as ProductType] ?? k),
    channels: groupRows(cur, (f) => f.channel, (k) => CHANNEL_LABELS[k as Channel] ?? k),
    routes: groupRows(cur, (f) => (f.route ? `${f.productType}:${f.route}` : null), (_k, f) => f.routeName ?? f.route!).map((r) => ({ ...r, productType: r.key.split(':')[0] as ProductType })),
    suppliers,
    agencies: groupRows(cur, (f) => f.agencyId, (k) => {
      const a = agencyName.get(k);
      return a?.tradeName || a?.legalName || 'Unknown agency';
    }).map((r) => ({ ...r, agencyCode: agencyName.get(r.key)?.code ?? '' })),
    funnel: fun,
    payments: pays,
    cancellationReasons: cancellationReasonsOf(cur),
  };
}

/** The dashboard's performance block: today, the last 7 and the last 30 days, with the products and suppliers of the 30 days. */
export async function dashboardPerformance(): Promise<DashboardPerformance> {
  const today = nptToday();
  const [day, week, month] = await Promise.all(
    [1, 7, 30].map(async (n) => {
      const from = addDays(today, -(n - 1));
      const list = await facts(from, today, {});
      const m = summarise(list);
      return { from, to: today, list, totals: { ...m, ...salesRates(m) } };
    }),
  );
  const pendingRefunds = await db()
    .select({ n: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${schema.refunds.amount}), 0)::float` })
    .from(schema.refunds)
    .where(inArray(schema.refunds.status, ['REQUESTED', 'PENDING']));
  return {
    day: day.totals,
    week: week.totals,
    month: month.totals,
    monthly: bucketsBetween(addDays(today, -29), today, 'day').map((b) => {
      const m = summarise(month.list.filter((f) => f.day === b));
      return { bucket: b, gbv: m.gbv, netRevenue: m.netRevenue, sold: m.sold };
    }),
    products: groupRows(month.list, (f) => f.productType, (k) => PRODUCT_LABELS[k as ProductType] ?? k),
    suppliers: await supplierPerformance(month.list, month.from, today),
    pendingRefunds: { count: num(pendingRefunds[0].n), amount: r2(num(pendingRefunds[0].amount)) },
  };
}
