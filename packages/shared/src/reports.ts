/**
 * Sales reporting (3.2): the dashboard's performance block and Operations → Reports.
 *
 * Booked basis: every figure is attributed to the day (Nepal time) the booking was created, including its
 * later cancellation and refund. "Sold" means the booking reached TICKETED (an issued e-ticket, a confirmed
 * bus seat or a delivered eSIM), whatever happened afterwards.
 */
import type { Channel, ProductType } from './booking-status';

export const REPORT_GRANULARITIES = ['day', 'week', 'month'] as const;
export type ReportGranularity = (typeof REPORT_GRANULARITIES)[number];

/** The longest window a report covers. */
export const REPORT_MAX_DAYS = 366;

export interface SalesMetrics {
  /** Bookings created. */
  bookings: number;
  /** Bookings with a verified payment. */
  paid: number;
  /** Bookings that reached TICKETED. */
  sold: number;
  /** Passengers on sold bookings. */
  passengers: number;
  /** Gross booking value: what customers were charged for sold bookings. */
  gbv: number;
  /** Net fares owed to suppliers for sold bookings. */
  supplierCost: number;
  /** YatraHyve's margin on sold bookings: markup + service fees − discounts − agency commission. */
  netRevenue: number;
  /** Commission the supplier gave on sold bookings (already deducted from the net fare). */
  supplierCommission: number;
  /** Commission paid to agencies on sold B2B bookings. */
  agencyCommission: number;
  discounts: number;
  /** Verified payments received on these bookings. */
  collected: number;
  /** Sold bookings with a cancellation request. */
  cancellations: number;
  cancellationsApproved: number;
  refunds: number;
  refundAmount: number;
  /** Refunds Finance has paid out. */
  refundsPaid: number;
}

export interface SalesRates {
  /** sold / bookings */
  conversion: number | null;
  /** paid / bookings */
  paymentRate: number | null;
  /** cancellations / sold */
  cancellationRate: number | null;
  /** refundAmount / gbv */
  refundRate: number | null;
  /** netRevenue / gbv */
  margin: number | null;
  /** gbv / sold */
  averageBookingValue: number | null;
}

export type SalesRow = SalesMetrics & SalesRates & { key: string; label: string };

export interface ReportPeriod {
  from: string;
  to: string;
  days: number;
  granularity: ReportGranularity;
}

export interface SupplierPerformanceRow {
  provider: string;
  name: string;
  productType: ProductType | null;
  bookings: number;
  paid: number;
  sold: number;
  gbv: number;
  /** Bookings the supplier held seats for / bookings. */
  holdSuccessRate: number | null;
  /** sold / paid: a paid booking the supplier didn't ticket is our failure to deliver. */
  ticketingSuccessRate: number | null;
  /** Median seconds from paid to ticketed. */
  medianIssueSeconds: number | null;
  apiCalls: number;
  apiSuccessRate: number | null;
  /** Average duration of successful calls. */
  apiAvgMs: number | null;
  cancellations: number;
}

export interface FunnelRow {
  product: ProductType;
  /** Searches logged for the product, or null when the product doesn't log them. */
  searches: number | null;
  bookings: number;
  paid: number;
  sold: number;
}

export interface SalesReport {
  period: ReportPeriod;
  filters: { product: ProductType | null; channel: Channel | null };
  totals: SalesMetrics & SalesRates;
  /** The same length of time immediately before `from`. */
  previous: SalesMetrics & SalesRates;
  series: (SalesMetrics & { bucket: string; label: string })[];
  products: SalesRow[];
  channels: SalesRow[];
  routes: (SalesRow & { productType: ProductType })[];
  suppliers: SupplierPerformanceRow[];
  agencies: (SalesRow & { agencyCode: string })[];
  funnel: FunnelRow[];
  payments: { gateway: string; attempts: number; success: number; failed: number; amount: number }[];
  cancellationReasons: { reason: string; count: number }[];
}

/** The tables Operations can download as CSV. */
export const REPORT_EXPORTS = ['series', 'products', 'channels', 'routes', 'suppliers', 'agencies', 'funnel', 'payments'] as const;
export type ReportExport = (typeof REPORT_EXPORTS)[number];

const div = (a: number, b: number) => (b ? Math.round((a / b) * 10_000) / 10_000 : null);

export function salesRates(m: SalesMetrics): SalesRates {
  return {
    conversion: div(m.sold, m.bookings),
    paymentRate: div(m.paid, m.bookings),
    cancellationRate: div(m.cancellations, m.sold),
    refundRate: div(m.refundAmount, m.gbv),
    margin: div(m.netRevenue, m.gbv),
    averageBookingValue: m.sold ? Math.round((m.gbv / m.sold) * 100) / 100 : null,
  };
}

export const emptyMetrics = (): SalesMetrics => ({
  bookings: 0,
  paid: 0,
  sold: 0,
  passengers: 0,
  gbv: 0,
  supplierCost: 0,
  netRevenue: 0,
  supplierCommission: 0,
  agencyCommission: 0,
  discounts: 0,
  collected: 0,
  cancellations: 0,
  cancellationsApproved: 0,
  refunds: 0,
  refundAmount: 0,
  refundsPaid: 0,
});

/** Monday of the ISO week, or the first of the month, for a YYYY-MM-DD day. */
export function bucketOf(day: string, g: ReportGranularity): string {
  if (g === 'day') return day;
  if (g === 'month') return `${day.slice(0, 7)}-01`;
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Every bucket from `from` to `to`, inclusive. */
export function bucketsBetween(from: string, to: string, g: ReportGranularity): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const b = bucketOf(new Date(t).toISOString().slice(0, 10), g);
    if (out.at(-1) !== b) out.push(b);
  }
  return out;
}

export function bucketLabel(bucket: string, g: ReportGranularity): string {
  const d = new Date(`${bucket}T00:00:00Z`);
  if (g === 'month') return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const s = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return g === 'week' ? `Week of ${s}` : s;
}

/** Rows as CSV text (RFC 4180 quoting; formula-looking cells are prefixed so spreadsheets don't run them). */
export function toCsv(head: string[], rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const METRIC_COLUMNS: (keyof SalesMetrics)[] = ['bookings', 'paid', 'sold', 'passengers', 'gbv', 'supplierCost', 'netRevenue', 'supplierCommission', 'agencyCommission', 'discounts', 'collected', 'cancellations', 'cancellationsApproved', 'refunds', 'refundAmount', 'refundsPaid'];
const RATE_COLUMNS: (keyof SalesRates)[] = ['conversion', 'paymentRate', 'cancellationRate', 'refundRate', 'margin', 'averageBookingValue'];

/** One report table as CSV. Shared by the API export and the design preview. */
export function reportCsv(r: SalesReport, view: ReportExport): string {
  const m = (x: SalesMetrics) => METRIC_COLUMNS.map((k) => x[k]);
  const rt = (x: SalesRates) => RATE_COLUMNS.map((k) => x[k]);
  switch (view) {
    case 'series':
      return toCsv(['period_start', ...METRIC_COLUMNS], r.series.map((x) => [x.bucket, ...m(x)]));
    case 'products':
    case 'channels':
      return toCsv([view === 'products' ? 'product' : 'channel', ...METRIC_COLUMNS, ...RATE_COLUMNS], r[view].map((x) => [x.key, ...m(x), ...rt(x)]));
    case 'routes':
      return toCsv(['product', 'route', 'route_name', ...METRIC_COLUMNS, ...RATE_COLUMNS], r.routes.map((x) => [x.productType, x.key.split(':')[1] ?? x.key, x.label, ...m(x), ...rt(x)]));
    case 'agencies':
      return toCsv(['agency_code', 'agency', ...METRIC_COLUMNS, ...RATE_COLUMNS], r.agencies.map((x) => [x.agencyCode, x.label, ...m(x), ...rt(x)]));
    case 'suppliers':
      return toCsv(
        ['supplier', 'name', 'product', 'bookings', 'paid', 'sold', 'gbv', 'hold_success_rate', 'ticketing_success_rate', 'median_issue_seconds', 'api_calls', 'api_success_rate', 'api_avg_ms', 'cancellations'],
        r.suppliers.map((x) => [x.provider, x.name, x.productType, x.bookings, x.paid, x.sold, x.gbv, x.holdSuccessRate, x.ticketingSuccessRate, x.medianIssueSeconds, x.apiCalls, x.apiSuccessRate, x.apiAvgMs, x.cancellations]),
      );
    case 'funnel':
      return toCsv(['product', 'searches', 'bookings', 'paid', 'sold'], r.funnel.map((x) => [x.product, x.searches, x.bookings, x.paid, x.sold]));
    case 'payments':
      return toCsv(['gateway', 'attempts', 'success', 'failed', 'amount'], r.payments.map((x) => [x.gateway, x.attempts, x.success, x.failed, x.amount]));
  }
}

/** The dashboard's financial block (needs report.view): today, last 7 and last 30 days. */
export interface DashboardPerformance {
  day: SalesMetrics & SalesRates;
  week: SalesMetrics & SalesRates;
  month: SalesMetrics & SalesRates;
  /** Last 30 days, one point per day. */
  monthly: { bucket: string; gbv: number; netRevenue: number; sold: number }[];
  products: SalesRow[];
  suppliers: SupplierPerformanceRow[];
  pendingRefunds: { count: number; amount: number };
}

/**
 * One booking, reduced to what the reports need. The API loads these with one query; the design preview
 * builds them from its demo bookings. Every report table is a grouping of facts, so tables always agree.
 */
export interface SalesFact {
  id: string;
  /** Booking creation day, Nepal time (YYYY-MM-DD). */
  day: string;
  productType: ProductType;
  channel: Channel;
  agencyId: string | null;
  /** The agency user who made a B2B booking. */
  agencyUserId: string | null;
  provider: string;
  status: string;
  pax: number;
  total: number;
  net: number;
  markup: number;
  fee: number;
  discount: number;
  agencyCommission: number;
  /** The agency's own markup (5.4), collected by the agency. */
  agencyMarkup: number;
  supplierCommission: number;
  /** Reached TICKETED at some point. */
  sold: boolean;
  /** The supplier held seats (reached RESERVED). */
  held: boolean;
  paid: boolean;
  collected: number;
  /** "KTM–PKR" (outbound sector or bus cities). */
  route: string | null;
  /** Bus city names; flights use the route code. */
  routeName: string | null;
  /** Status of the latest cancellation request. */
  cancellation: string | null;
  cancellationReason: string | null;
  refunds: number;
  refundAmount: number;
  refundsPaid: number;
  /** Seconds from the first PAYMENT_SUCCESS to TICKETED. */
  issueSeconds: number | null;
}

/** Adds one booking to a running total. Money and cancellations count only once the booking is sold. */
export function addFact(m: SalesMetrics, f: SalesFact) {
  m.bookings++;
  if (f.paid) m.paid++;
  m.collected += f.collected;
  m.refunds += f.refunds;
  m.refundAmount += f.refundAmount;
  m.refundsPaid += f.refundsPaid;
  if (!f.sold) return;
  m.sold++;
  m.passengers += f.pax;
  m.gbv += f.total;
  m.supplierCost += f.net;
  m.netRevenue += f.markup + f.fee - f.discount - f.agencyCommission;
  m.supplierCommission += f.supplierCommission;
  m.agencyCommission += f.agencyCommission;
  m.discounts += f.discount;
  if (f.cancellation) m.cancellations++;
  if (f.cancellation === 'APPROVED') m.cancellationsApproved++;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
export function roundMetrics(m: SalesMetrics): SalesMetrics {
  const out = { ...m };
  for (const k of ['gbv', 'supplierCost', 'netRevenue', 'supplierCommission', 'agencyCommission', 'discounts', 'collected', 'refundAmount', 'refundsPaid'] as const) out[k] = r2(out[k]);
  return out;
}

export function summariseFacts(list: SalesFact[]): SalesMetrics {
  const m = emptyMetrics();
  for (const f of list) addFact(m, f);
  return roundMetrics(m);
}

/** Groups facts into report rows, largest gross booking value first. Facts whose key is null are left out. */
export function groupFacts(list: SalesFact[], keyOf: (f: SalesFact) => string | null, labelOf: (key: string, f: SalesFact) => string): SalesRow[] {
  const groups = new Map<string, { label: string; m: SalesMetrics }>();
  for (const f of list) {
    const k = keyOf(f);
    if (k == null) continue;
    const g = groups.get(k) ?? { label: labelOf(k, f), m: emptyMetrics() };
    addFact(g.m, f);
    groups.set(k, g);
  }
  return [...groups.entries()]
    .map(([key, g]) => {
      const m = roundMetrics(g.m);
      return { key, label: g.label, ...m, ...salesRates(m) };
    })
    .sort((a, b) => b.gbv - a.gbv || b.bookings - a.bookings || a.label.localeCompare(b.label));
}

/** The time-series of a report: one row per bucket, empty buckets included. */
export function seriesOf(list: SalesFact[], from: string, to: string, g: ReportGranularity): SalesReport['series'] {
  const buckets = bucketsBetween(from, to, g);
  const byBucket = new Map(buckets.map((b) => [b, emptyMetrics()]));
  for (const f of list) {
    const m = byBucket.get(bucketOf(f.day, g));
    if (m) addFact(m, f);
  }
  return buckets.map((b) => ({ bucket: b, label: bucketLabel(b, g), ...roundMetrics(byBucket.get(b)!) }));
}

/** Reasons given on cancellation requests, most common first. */
export function cancellationReasonsOf(list: SalesFact[]): SalesReport['cancellationReasons'] {
  const reasons = new Map<string, number>();
  for (const f of list) {
    if (!f.cancellation) continue;
    const k = f.cancellationReason?.trim() || 'Not given';
    reasons.set(k, (reasons.get(k) ?? 0) + 1);
  }
  return [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

const rate = (a: number, b: number) => (b ? Math.round((a / b) * 10_000) / 10_000 : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
};

/**
 * Supplier performance from the facts plus each supplier's API call stats for the window. Suppliers with
 * calls but no bookings are listed too, when they're a known supplier.
 */
export function supplierRowsOf(
  list: SalesFact[],
  suppliers: { code: string; name: string; productType: string | null }[],
  calls: { provider: string; total: number; ok: number; avgMs: number | null }[],
): SupplierPerformanceRow[] {
  const providers = new Set([...list.map((f) => f.provider), ...calls.map((c) => c.provider).filter((p) => suppliers.some((d) => d.code === p))]);
  return [...providers]
    .map((provider) => {
      const fs = list.filter((f) => f.provider === provider);
      const def = suppliers.find((d) => d.code === provider);
      const c = calls.find((x) => x.provider === provider);
      const paid = fs.filter((f) => f.paid);
      const sold = fs.filter((f) => f.sold);
      return {
        provider,
        name: def?.name ?? provider,
        productType: (def?.productType as ProductType | null | undefined) ?? fs[0]?.productType ?? null,
        bookings: fs.length,
        paid: paid.length,
        sold: sold.length,
        gbv: r2(sold.reduce((s, f) => s + f.total, 0)),
        holdSuccessRate: rate(fs.filter((f) => f.held).length, fs.length),
        ticketingSuccessRate: rate(paid.filter((f) => f.sold).length, paid.length),
        medianIssueSeconds: median(sold.map((f) => f.issueSeconds).filter((x): x is number => x != null && x >= 0)),
        apiCalls: c?.total ?? 0,
        apiSuccessRate: c ? rate(c.ok, c.total) : null,
        apiAvgMs: c?.avgMs == null ? null : Math.round(c.avgMs),
        cancellations: sold.filter((f) => f.cancellation).length,
      };
    })
    .sort((a, b) => b.gbv - a.gbv || b.bookings - a.bookings);
}

/** Searches → bookings → paid → sold per product. `searches` holds only the products that log them. */
export function funnelOf(list: SalesFact[], searches: Partial<Record<ProductType, number>>, product?: ProductType | null): FunnelRow[] {
  const products = [...new Set<ProductType>(['FLIGHT', 'BUS', ...list.map((f) => f.productType)])].filter((p) => !product || p === product);
  return products
    .map((p) => {
      const fs = list.filter((f) => f.productType === p);
      return { product: p, searches: searches[p] ?? null, bookings: fs.length, paid: fs.filter((f) => f.paid).length, sold: fs.filter((f) => f.sold).length };
    })
    .filter((r) => r.bookings || r.searches);
}
