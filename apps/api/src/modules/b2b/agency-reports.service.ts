/**
 * The agency's dashboard and reports (5.7). Built on the same per-booking facts as Operations' sales reports
 * (3.2), limited to the agency's own B2B bookings (or its sub-agents'), so the two always agree. Agencies see what
 * they sold, earned and are owed back, never YatraHyve's costs or margin. See docs/agency-reports.md.
 */
import { and, asc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  AGENCY_REPORT_DIMENSION_LABELS,
  PRODUCT_LABELS,
  REFUND_STATUSES,
  bookingStage,
  bucketLabel,
  bucketOf,
  bucketsBetween,
  emptyAgencyMetrics,
  toCsv,
  type AgencyBookingStages,
  type AgencyDashboard,
  type AgencyMetrics,
  type AgencyReport,
  type AgencyReportDimension,
  type AgencyReportPeriod,
  type AgencyReportRow,
  type BookingStatus,
  type ProductType,
  type RefundStatus,
  type ReportGranularity,
  type SalesFact,
} from '@yatrahyve/shared';
import { AppError } from '../../core/errors';
import { db, schema } from '../../db/client';
import { addDays, facts, nptToday } from '../reports/reports.service';
import { walletStatement } from '../ledger/ledger.service';
import { walletSummary } from '../ledger/ledger-views';
import { performance } from './sub-agents.service';

const MAX_DAYS = 366;
const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const startOf = (day: string) => new Date(`${day}T00:00:00+05:45`);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
const CANCELLED: readonly string[] = ['CANCELLED', 'REFUNDED'];

/** The period asked for (YYYY-MM-DD, Nepal time, inclusive); by default this month so far. */
export function reportPeriod(q: { from?: string; to?: string }): AgencyReportPeriod {
  const today = nptToday();
  const to = q.to ?? today;
  const from = q.from ?? `${to.slice(0, 7)}-01`;
  if (from > to) throw new AppError('VALIDATION_ERROR', '"from" must not be after "to"');
  const days = daysBetween(from, to);
  if (days > MAX_DAYS) throw new AppError('VALIDATION_ERROR', `A report can cover up to ${MAX_DAYS} days`);
  const granularity: ReportGranularity = days <= 62 ? 'day' : days <= 190 ? 'week' : 'month';
  return { from, to, days, granularity };
}

function addFact(m: AgencyMetrics, f: SalesFact) {
  m.bookings++;
  m.refunds += f.refunds;
  m.refundAmount += f.refundAmount;
  if (!f.sold) return;
  m.ticketed++;
  m.passengers += f.pax;
  m.sales += f.total;
  m.commission += f.agencyCommission;
  m.markup += f.agencyMarkup;
  if (f.cancellation) m.cancellations++;
}

const rounded = (m: AgencyMetrics): AgencyMetrics => ({ ...m, sales: r2(m.sales), commission: r2(m.commission), markup: r2(m.markup), refundAmount: r2(m.refundAmount) });

export function metricsOf(list: SalesFact[]): AgencyMetrics {
  const m = emptyAgencyMetrics();
  for (const f of list) addFact(m, f);
  return rounded(m);
}

function group(list: SalesFact[], keyOf: (f: SalesFact) => string | null, labelOf: (key: string, f: SalesFact) => string): AgencyReportRow[] {
  const rows = new Map<string, AgencyReportRow>();
  for (const f of list) {
    const key = keyOf(f) ?? '';
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { key, label: labelOf(key, f), ...emptyAgencyMetrics() }));
    addFact(row, f);
  }
  return [...rows.values()].map((r) => ({ ...r, ...rounded(r) })).sort((a, b) => b.sales - a.sales || b.bookings - a.bookings || a.label.localeCompare(b.label));
}

/** Without `b2b.report.view` a user sees counts, not money. */
const noMoney = <T extends AgencyMetrics>(m: T): T => ({ ...m, sales: 0, commission: 0, markup: 0, refundAmount: 0 });

function stagesOf(list: SalesFact[]): AgencyBookingStages {
  const s: AgencyBookingStages = { pending: 0, ticketed: 0, attention: 0, cancelled: 0, lapsed: 0 };
  for (const f of list) {
    const stage = bookingStage(f.status as BookingStatus);
    if (stage === 'selected' || stage === 'reserved' || stage === 'paid') s.pending++;
    else if (stage === 'ticketed') s.ticketed++;
    else if (stage === 'attention') s.attention++;
    else if (CANCELLED.includes(f.status)) s.cancelled++;
    else s.lapsed++;
  }
  return s;
}

function seriesOf(list: SalesFact[], p: AgencyReportPeriod) {
  const buckets = new Map(bucketsBetween(p.from, p.to, p.granularity).map((b) => [b, emptyAgencyMetrics()]));
  for (const f of list) {
    const m = buckets.get(bucketOf(f.day, p.granularity));
    if (m) addFact(m, f);
  }
  return [...buckets].map(([bucket, m]) => ({ bucket, label: bucketLabel(bucket, p.granularity), ...rounded(m) }));
}

const productRows = (list: SalesFact[]) => group(list, (f) => f.productType, (k) => PRODUCT_LABELS[k as ProductType] ?? k);

async function refundsByStatus(agencyId: string, p: AgencyReportPeriod) {
  const R = schema.refunds;
  const B = schema.bookings;
  const rows = await db()
    .select({ status: R.status, count: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${R.amount}), 0)::float` })
    .from(R)
    .innerJoin(B, eq(B.id, R.bookingId))
    .where(and(eq(B.channel, 'B2B'), eq(B.agencyId, agencyId), gte(B.createdAt, startOf(p.from)), lt(B.createdAt, startOf(addDays(p.to, 1)))))
    .groupBy(R.status);
  return REFUND_STATUSES.map((status: RefundStatus) => {
    const r = rows.find((x) => x.status === status);
    return { status, count: r?.count ?? 0, amount: r2(r?.amount ?? 0) };
  });
}

export async function agencyDashboard(agencyId: string, p: AgencyReportPeriod, can: { money: boolean; wallet: boolean }): Promise<AgencyDashboard> {
  const today = nptToday();
  const monthFrom = `${today.slice(0, 7)}-01`;
  const prevTo = addDays(p.from, -1);
  const prevFrom = addDays(p.from, -p.days);
  const mine = { agencyIds: [agencyId] };
  const now = new Date();
  const [cur, prev, month, refunds, wallet, statement, subs] = await Promise.all([
    facts(p.from, p.to, mine),
    facts(prevFrom, prevTo, mine),
    facts(monthFrom, today, mine),
    refundsByStatus(agencyId, p),
    can.wallet ? walletSummary(agencyId) : null,
    can.wallet ? walletStatement(agencyId, new Date(now.getTime() - 90 * DAY), now) : null,
    db()
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.agencies)
      .where(and(eq(schema.agencies.parentAgencyId, agencyId), isNull(schema.agencies.deletedAt))),
  ]);
  const hide = can.money ? <T extends AgencyMetrics>(m: T) => m : noMoney;
  return {
    period: p,
    showMoney: can.money,
    today: hide(metricsOf(month.filter((f) => f.day === today))),
    month: hide(metricsOf(month)),
    totals: hide(metricsOf(cur)),
    previous: hide(metricsOf(prev)),
    stages: stagesOf(cur),
    refunds: can.money ? refunds : refunds.map((r) => ({ ...r, amount: 0 })),
    series: seriesOf(cur, p).map(hide),
    products: productRows(cur).map(hide),
    wallet,
    recentTransactions: statement ? statement.lines.slice(-8).reverse() : null,
    hasSubAgents: (subs[0]?.n ?? 0) > 0,
  };
}

/** One report: the agency's bookings in the period grouped by product, route or staff member, or its sub-agents'. */
export async function agencyReport(agencyId: string, by: AgencyReportDimension, p: AgencyReportPeriod): Promise<AgencyReport> {
  if (by === 'subagent') {
    const subs = await db()
      .select({ id: schema.agencies.id, code: schema.agencies.code, legalName: schema.agencies.legalName, tradeName: schema.agencies.tradeName })
      .from(schema.agencies)
      .where(and(eq(schema.agencies.parentAgencyId, agencyId), isNull(schema.agencies.deletedAt)))
      .orderBy(asc(schema.agencies.code));
    const ids = subs.map((s) => s.id);
    const [list, perf] = await Promise.all([facts(p.from, p.to, { agencyIds: ids }), performance(ids, startOf(p.from), startOf(addDays(p.to, 1)))]);
    const grouped = new Map(group(list, (f) => f.agencyId, (k) => k).map((r) => [r.key, r]));
    const rows: AgencyReportRow[] = subs.map((s) => ({
      ...(grouped.get(s.id) ?? { ...emptyAgencyMetrics(), key: s.id, label: '' }),
      key: s.id,
      label: `${s.tradeName || s.legalName} (${s.code})`,
      parentShare: perf.get(s.id)?.parentShare ?? 0,
    }));
    rows.sort((a, b) => b.sales - a.sales || b.bookings - a.bookings || a.label.localeCompare(b.label));
    return { period: p, by, rows, totals: metricsOf(list) };
  }
  const list = await facts(p.from, p.to, { agencyIds: [agencyId] });
  let rows: AgencyReportRow[];
  if (by === 'product') rows = productRows(list);
  else if (by === 'route') rows = group(list, (f) => (f.route ? `${f.productType}:${f.route}` : null), (k, f) => (k ? `${f.routeName ?? f.route} · ${PRODUCT_LABELS[f.productType]}` : 'No route'));
  else {
    const ids = [...new Set(list.map((f) => f.agencyUserId).filter((x): x is string => !!x))];
    const users = ids.length ? await db().select({ id: schema.agencyUsers.id, name: schema.agencyUsers.fullName }).from(schema.agencyUsers).where(inArray(schema.agencyUsers.id, ids)) : [];
    rows = group(list, (f) => f.agencyUserId, (k) => users.find((u) => u.id === k)?.name ?? 'Not recorded');
  }
  return { period: p, by, rows, totals: metricsOf(list) };
}

const METRIC_HEAD = ['Bookings', 'Ticketed', 'Passengers/seats', 'Sales (NPR)', 'Commission (NPR)', 'Your markup (NPR)', 'Cancellations', 'Refunds', 'Refund amount (NPR)'];
const metricCells = (m: AgencyMetrics) => [m.bookings, m.ticketed, m.passengers, m.sales, m.commission, m.markup, m.cancellations, m.refunds, m.refundAmount];

export function agencyReportCsv(r: AgencyReport): string {
  const share = r.by === 'subagent';
  const head = [AGENCY_REPORT_DIMENSION_LABELS[r.by], ...METRIC_HEAD, ...(share ? ['Your share (NPR)'] : [])];
  const rows = r.rows.map((x) => [x.label, ...metricCells(x), ...(share ? [x.parentShare ?? 0] : [])]);
  rows.push(['Total', ...metricCells(r.totals), ...(share ? [r2(r.rows.reduce((s, x) => s + (x.parentShare ?? 0), 0))] : [])]);
  return toCsv(head, rows);
}

export function dashboardCsv(d: AgencyDashboard): string {
  const head = [d.period.granularity === 'day' ? 'Day' : d.period.granularity === 'week' ? 'Week of' : 'Month', ...(d.showMoney ? METRIC_HEAD : ['Bookings', 'Ticketed', 'Passengers/seats', 'Cancellations', 'Refunds'])];
  const cells = (m: AgencyMetrics) => (d.showMoney ? metricCells(m) : [m.bookings, m.ticketed, m.passengers, m.cancellations, m.refunds]);
  return toCsv(head, [...d.series.map((s) => [s.bucket, ...cells(s)]), ['Total', ...cells(d.totals)]]);
}
