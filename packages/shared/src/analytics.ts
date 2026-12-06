/**
 * Advanced analytics (7.8): first-party funnel events, supplier performance, margins, agency performance and saved
 * reports emailed as CSV. See docs/analytics.md.
 */
import type { ProductType } from './booking-status';

/** The funnel's steps, in order. `abandoned` is derived (checkout without a booking), never recorded. */
export const FUNNEL_STAGES = ['SEARCH', 'RESULTS', 'OFFER', 'CHECKOUT', 'PAYMENT', 'BOOKED'] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];
/** What is stored: a search with its result count stands for both SEARCH and RESULTS. */
export const RECORDED_STAGES = ['SEARCH', 'OFFER', 'CHECKOUT', 'PAYMENT', 'BOOKED'] as const;
export type RecordedStage = (typeof RECORDED_STAGES)[number];

export const FUNNEL_STAGE_LABELS: Record<FunnelStage, string> = {
  SEARCH: 'Searched',
  RESULTS: 'Saw results',
  OFFER: 'Chose an option',
  CHECKOUT: 'Gave traveller details',
  PAYMENT: 'Started payment',
  BOOKED: 'Paid',
};

/** Where an event came from: YatraHyve's site, an agency storefront, or the Business portal. */
export const ANALYTICS_CHANNELS = ['WEB', 'B2B2C', 'B2B'] as const;
export type AnalyticsChannel = (typeof ANALYTICS_CHANNELS)[number];
export const ANALYTICS_CHANNEL_LABELS: Record<AnalyticsChannel, string> = { WEB: 'YatraHyve site', B2B2C: 'Agency storefronts', B2B: 'Business portal' };

/** Header carrying the browser tab's random visit id. Sent only when the visitor allows analytics. */
export const VISIT_HEADER = 'X-YatraHyve-Visit';
export const VISIT_ID = /^[a-f0-9]{32}$/;
/** localStorage key set to "1" when a visitor turns off anonymous usage measurement in Privacy choices. */
export const ANALYTICS_OPT_OUT_KEY = 'yh.analytics.optout';
const VISIT_STORAGE_KEY = 'yh.visit';

/**
 * In a browser: this tab's anonymous visit id (random, kept in sessionStorage, so it ends with the tab), or null when
 * the visitor has opted out or the browser sends Global Privacy Control or Do Not Track. Without it nothing is recorded.
 */
export function browserVisitId(): string | null {
  const g = globalThis as any;
  try {
    if (!g.sessionStorage || !g.localStorage || !g.navigator) return null;
    if (g.navigator.globalPrivacyControl === true || g.navigator.doNotTrack === '1' || g.localStorage.getItem(ANALYTICS_OPT_OUT_KEY) === '1') return null;
    let id: string | null = g.sessionStorage.getItem(VISIT_STORAGE_KEY);
    if (!id || !VISIT_ID.test(id)) {
      const bytes = new Uint8Array(16);
      g.crypto.getRandomValues(bytes);
      id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      g.sessionStorage.setItem(VISIT_STORAGE_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

/** Whether the visitor has turned measurement off on this device (Privacy choices). */
export const analyticsOptedOut = () => {
  try {
    return (globalThis as any).localStorage?.getItem(ANALYTICS_OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
};
export function setAnalyticsOptOut(off: boolean) {
  const g = globalThis as any;
  try {
    if (off) {
      g.localStorage.setItem(ANALYTICS_OPT_OUT_KEY, '1');
      g.sessionStorage.removeItem(VISIT_STORAGE_KEY);
    } else g.localStorage.removeItem(ANALYTICS_OPT_OUT_KEY);
  } catch {
    /* storage blocked: nothing is sent anyway */
  }
}

/** Counts of distinct visits that reached each step. */
export interface FunnelCounts {
  visits: number;
  search: number;
  results: number;
  offer: number;
  checkout: number;
  payment: number;
  booked: number;
  /** Visits that gave traveller details but didn't pay. */
  abandoned: number;
  /** booked ÷ search (null when nobody searched). */
  conversion: number | null;
  /** abandoned ÷ checkout. */
  abandonRate: number | null;
}

export type FunnelRowOf<K extends string> = FunnelCounts & { key: K; label: string };

export interface FunnelReport {
  period: { from: string; to: string; days: number };
  filters: { product: ProductType | null; channel: AnalyticsChannel | null };
  totals: FunnelCounts;
  products: FunnelRowOf<ProductType>[];
  channels: FunnelRowOf<AnalyticsChannel>[];
  /** Busiest routes (by searches), with the product. */
  routes: (FunnelRowOf<string> & { product: ProductType })[];
  series: { day: string; search: number; booked: number }[];
}

export interface SupplierOperationRow {
  operation: string;
  calls: number;
  failures: number;
  failureRate: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
}

export interface SupplierAnalyticsRow {
  provider: string;
  name: string;
  productType: ProductType | null;
  calls: number;
  failures: number;
  failureRate: number | null;
  /** Failed calls by outcome: HTTP_ERROR, TIMEOUT, NETWORK_ERROR, INVALID_RESPONSE, AUTH_FAILED. */
  failuresByOutcome: Record<string, number>;
  p50Ms: number | null;
  p95Ms: number | null;
  operations: SupplierOperationRow[];
  bookings: number;
  /** Bookings the supplier turned down: failed to hold or to issue. */
  refusals: number;
  refusalRate: number | null;
  /** Seconds from payment to the ticket or confirmation. */
  confirmP50Seconds: number | null;
  confirmP90Seconds: number | null;
  refunds: number;
  refundsPending: number;
  /** Hours from a refund being raised to it being paid. */
  refundP50Hours: number | null;
  refundP90Hours: number | null;
  /** Age in hours of the oldest refund not yet paid. */
  oldestPendingRefundHours: number | null;
}

export interface MarginRow {
  key: string;
  label: string;
  sold: number;
  gbv: number;
  supplierCost: number;
  netRevenue: number;
  agencyCommission: number;
  refundAmount: number;
  /** netRevenue ÷ gbv. */
  margin: number | null;
}

export interface MarginsReport {
  period: { from: string; to: string; days: number };
  totals: MarginRow;
  products: MarginRow[];
  suppliers: (MarginRow & { productType: ProductType | null })[];
  agencies: (MarginRow & { agencyCode: string })[];
}

export interface AgencyPerformanceRow {
  agencyId: string;
  agencyCode: string;
  name: string;
  accountType: string;
  bookings: number;
  sold: number;
  gbv: number;
  netRevenue: number;
  margin: number | null;
  commission: number;
  /** sold ÷ bookings. */
  conversion: number | null;
  cancellationRate: number | null;
  refundRate: number | null;
  averageSale: number | null;
  /** Business portal visits that searched, and that paid (from the funnel events). */
  portalSearches: number;
  portalBooked: number;
  lastBookingAt: string | null;
}

/** What an agency sees of its own margins: what it earned, never YatraHyve's costs. */
export interface AgencyMarginRow {
  key: string;
  label: string;
  sold: number;
  sales: number;
  commission: number;
  markup: number;
  earnings: number;
  /** earnings ÷ sales. */
  margin: number | null;
}

export interface AgencyAnalytics {
  period: { from: string; to: string; days: number };
  funnel: { totals: FunnelCounts; products: FunnelRowOf<ProductType>[]; routes: (FunnelRowOf<string> & { product: ProductType })[] };
  margins: { totals: AgencyMarginRow; products: AgencyMarginRow[] };
}

// ---------------------------------------------------------------- saved and scheduled reports

export const SAVED_REPORT_KINDS = [
  'funnel.products',
  'funnel.channels',
  'funnel.routes',
  'suppliers',
  'suppliers.operations',
  'margins.products',
  'margins.suppliers',
  'margins.agencies',
  'agencies.performance',
  'agency.funnel',
  'agency.margins',
] as const;
export type SavedReportKind = (typeof SAVED_REPORT_KINDS)[number];

/** Operations' reports, and the ones an agency can save for itself. */
export const STAFF_REPORT_KINDS: readonly SavedReportKind[] = ['funnel.products', 'funnel.channels', 'funnel.routes', 'suppliers', 'suppliers.operations', 'margins.products', 'margins.suppliers', 'margins.agencies', 'agencies.performance'];
export const AGENCY_REPORT_KINDS: readonly SavedReportKind[] = ['agency.funnel', 'agency.margins'];

export const SAVED_REPORT_KIND_LABELS: Record<SavedReportKind, string> = {
  'funnel.products': 'Funnel by product',
  'funnel.channels': 'Funnel by channel',
  'funnel.routes': 'Funnel by route',
  suppliers: 'Supplier performance',
  'suppliers.operations': 'Supplier calls by operation',
  'margins.products': 'Margins by product',
  'margins.suppliers': 'Margins by supplier',
  'margins.agencies': 'Margins by agency',
  'agencies.performance': 'Agency performance',
  'agency.funnel': 'Our booking funnel',
  'agency.margins': 'Our earnings by product',
};

/** The period a report covers, relative to the day it runs (Nepal time). */
export const REPORT_WINDOWS = ['yesterday', 'last7', 'last30', 'lastMonth', 'monthToDate'] as const;
export type ReportWindow = (typeof REPORT_WINDOWS)[number];
export const REPORT_WINDOW_LABELS: Record<ReportWindow, string> = {
  yesterday: 'Yesterday',
  last7: 'Last 7 days',
  last30: 'Last 30 days',
  lastMonth: 'Last month',
  monthToDate: 'This month so far',
};

export const REPORT_SCHEDULES = ['NONE', 'DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type ReportSchedule = (typeof REPORT_SCHEDULES)[number];
export const REPORT_SCHEDULE_LABELS: Record<ReportSchedule, string> = {
  NONE: 'Not emailed',
  DAILY: 'Every day',
  WEEKLY: 'Every Monday',
  MONTHLY: 'On the 1st of each month',
};

export interface SavedReportFilters {
  product?: ProductType | null;
  channel?: AnalyticsChannel | null;
}

export interface SavedReportInput {
  name: string;
  kind: SavedReportKind;
  window: ReportWindow;
  filters?: SavedReportFilters;
  schedule: ReportSchedule;
  /** People in the same organisation: Operations staff who can view reports, or the agency's own users. */
  recipients: string[];
}

export interface SavedReportView extends Required<Omit<SavedReportInput, 'filters'>> {
  id: string;
  filters: SavedReportFilters;
  createdBy: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  createdAt: string;
}

/** Turns a window into dates, relative to `today` (YYYY-MM-DD). */
export function windowDates(w: ReportWindow, today: string): { from: string; to: string } {
  const d = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const yesterday = d(today, -1);
  switch (w) {
    case 'yesterday':
      return { from: yesterday, to: yesterday };
    case 'last7':
      return { from: d(today, -7), to: yesterday };
    case 'last30':
      return { from: d(today, -30), to: yesterday };
    case 'monthToDate':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'lastMonth': {
      const firstThis = `${today.slice(0, 7)}-01`;
      const lastPrev = d(firstThis, -1);
      return { from: `${lastPrev.slice(0, 7)}-01`, to: lastPrev };
    }
  }
}
