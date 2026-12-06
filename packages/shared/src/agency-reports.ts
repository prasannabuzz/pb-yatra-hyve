import type { RefundStatus } from './finance';
import type { ReportGranularity } from './reports';
import type { WalletSummary } from './ledger';
import type { SubAgentUserView } from './sub-agents';

/**
 * The agency's dashboard and reports in YatraHyve Business (5.7). Booked basis, like Operations' sales reports
 * (3.2): every figure belongs to the day (Nepal time) the booking was made. "Ticketed" means the booking reached
 * TICKETED, whatever happened afterwards. Agencies see what they sold and earned, never YatraHyve's costs or margin.
 */

export interface AgencyMetrics {
  /** Bookings made. */
  bookings: number;
  /** Bookings that reached TICKETED. */
  ticketed: number;
  /** Passengers or seats on ticketed bookings. */
  passengers: number;
  /** What YatraHyve charged for ticketed bookings (the agency's selling price, before its own markup). */
  sales: number;
  /** Commission earned on ticketed bookings. */
  commission: number;
  /** The agency's own markup on ticketed bookings, collected from its customers. */
  markup: number;
  /** Ticketed bookings with a cancellation request. */
  cancellations: number;
  /** Refunds requested or made (not rejected) on these bookings, and their amount. */
  refunds: number;
  refundAmount: number;
}

export type AgencyReportRow = AgencyMetrics & {
  key: string;
  label: string;
  /** Sub-agent rows: the agency's share of the sub-agent's commission in the period. */
  parentShare?: number;
};

export const AGENCY_REPORT_DIMENSIONS = ['product', 'route', 'staff', 'subagent'] as const;
export type AgencyReportDimension = (typeof AGENCY_REPORT_DIMENSIONS)[number];
export const AGENCY_REPORT_DIMENSION_LABELS: Record<AgencyReportDimension, string> = {
  product: 'Product',
  route: 'Route',
  staff: 'Staff member',
  subagent: 'Sub-agent',
};

export interface AgencyReportPeriod {
  /** YYYY-MM-DD, Nepal time, inclusive. */
  from: string;
  to: string;
  days: number;
  granularity: ReportGranularity;
}

export interface AgencyReport {
  period: AgencyReportPeriod;
  by: AgencyReportDimension;
  rows: AgencyReportRow[];
  totals: AgencyMetrics;
}

/** Where the bookings made in the period are now. */
export interface AgencyBookingStages {
  /** Being made, held or paid, not ticketed yet. */
  pending: number;
  /** Ticketed (including those with a cancellation request in progress). */
  ticketed: number;
  /** Ticketing failed or a refund is in progress: YatraHyve is on it. */
  attention: number;
  /** Cancelled or refunded. */
  cancelled: number;
  /** Expired or failed before ticketing. */
  lapsed: number;
}

export interface AgencyDashboard {
  period: AgencyReportPeriod;
  /** Money (sales, commission, markup, refund amounts) is shown with `b2b.report.view` only; otherwise zero. */
  showMoney: boolean;
  today: AgencyMetrics;
  /** This calendar month, Nepal time. */
  month: AgencyMetrics;
  totals: AgencyMetrics;
  /** The same length of time just before the period. */
  previous: AgencyMetrics;
  stages: AgencyBookingStages;
  /** Refunds on the agency's bookings made in the period, by status. */
  refunds: { status: RefundStatus; count: number; amount: number }[];
  series: (AgencyMetrics & { bucket: string; label: string })[];
  products: AgencyReportRow[];
  /** With `b2b.wallet.view`: the wallet and its latest transactions (newest first). */
  wallet: WalletSummary | null;
  recentTransactions: { date: string; journalReference: string; kind: string; description: string; bookingReference: string | null; amount: number; balance: number }[] | null;
  /** The agency has sub-agents (the sub-agent report applies). */
  hasSubAgents: boolean;
}

export const emptyAgencyMetrics = (): AgencyMetrics => ({
  bookings: 0,
  ticketed: 0,
  passengers: 0,
  sales: 0,
  commission: 0,
  markup: 0,
  cancellations: 0,
  refunds: 0,
  refundAmount: 0,
});

// ---------------------------------------------------------------- staff (b2b.users.manage)

/** Roles an agency can give its staff. */
export const AGENCY_STAFF_ROLES = ['AGENCY_ADMIN', 'AGENCY_BOOKER', 'AGENCY_ACCOUNTANT', 'TRAVEL_APPROVER'] as const;
export type AgencyStaffRole = (typeof AGENCY_STAFF_ROLES)[number];
export const AGENCY_STAFF_ROLE_HELP: Record<AgencyStaffRole, string> = {
  AGENCY_ADMIN: 'Everything, including staff, wallet and sub-agents',
  AGENCY_BOOKER: 'Searches, books, cancels and keeps customers',
  AGENCY_ACCOUNTANT: 'Wallet, top-ups, statements, invoices and reports',
  TRAVEL_APPROVER: 'Approves or declines out-of-policy trips, and sees bookings and reports',
};
/** Staff roles only a company account (7.7) can give. */
export const CORPORATE_ONLY_STAFF_ROLES: readonly AgencyStaffRole[] = ['TRAVEL_APPROVER'];

export type AgencyStaffMember = SubAgentUserView & {
  /** The signed-in user. */
  you: boolean;
  /** Locked after too many wrong passwords (until the time given). */
  lockedUntil: string | null;
};

export interface AgencyStaffList {
  staff: AgencyStaffMember[];
  roles: { code: AgencyStaffRole; name: string; help: string }[];
}
