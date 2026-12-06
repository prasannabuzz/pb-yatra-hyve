/**
 * Agency pricing (5.4): the agency's own markup on top of its YatraHyve (B2B) price, the limits Operations sets
 * for it, commission tracking, and the line-by-line explanation of a price.
 *
 * The markup is the agency's money: it collects it from its customer. YatraHyve takes only the B2B price from
 * the wallet, and the markup never becomes YatraHyve revenue.
 */
import type { PricingCalc } from './pricing';

export const AGENCY_MARKUP_PRODUCTS = ['FLIGHT', 'BUS', 'ESIM', 'HOTEL', 'TOUR', 'RENTAL'] as const;
export type AgencyMarkupProduct = (typeof AGENCY_MARKUP_PRODUCTS)[number];

/** Per passenger (flights), per seat (buses), per eSIM, per room (hotels) or per traveller (tours), NPR. */
export interface AgencyMarkupLimit {
  productType: AgencyMarkupProduct;
  minAmount: number;
  maxAmount: number;
  /** Where it comes from: this agency's own limit, the default for all agencies, or the built-in default. */
  source: 'AGENCY' | 'DEFAULT' | 'BUILT_IN';
}

/** Until Operations sets limits, agencies can add from nothing up to these, per passenger or seat. */
export const BUILT_IN_MARKUP_LIMITS: Record<AgencyMarkupProduct, { minAmount: number; maxAmount: number }> = {
  FLIGHT: { minAmount: 0, maxAmount: 2000 },
  BUS: { minAmount: 0, maxAmount: 500 },
  ESIM: { minAmount: 0, maxAmount: 1000 },
  HOTEL: { minAmount: 0, maxAmount: 3000 },
  TOUR: { minAmount: 0, maxAmount: 3000 },
  RENTAL: { minAmount: 0, maxAmount: 3000 },
};

export interface AgencyMarkupRule {
  id: string;
  productType: AgencyMarkupProduct;
  /** Airport codes (flights) or city codes (buses); null = any. */
  origin: string | null;
  destination: string | null;
  calc: PricingCalc;
  /** NPR per passenger/seat (FIXED) or % of the agency's price (PERCENT). */
  value: number;
  active: boolean;
  /** 7.5: SELF = the agency's own sales; BRANCH = its sub-agents' sales at every level below it. */
  appliesTo: MarkupAppliesTo;
  updatedByName: string | null;
  updatedAt: string;
}

export const MARKUP_APPLIES_TO = ['SELF', 'BRANCH'] as const;
export type MarkupAppliesTo = (typeof MARKUP_APPLIES_TO)[number];

export interface AgencyMarkupInput {
  productType: AgencyMarkupProduct;
  origin?: string | null;
  destination?: string | null;
  calc: PricingCalc;
  value: number;
  active?: boolean;
  /** 7.5: default SELF. BRANCH needs b2b.subagent.manage too. */
  appliesTo?: MarkupAppliesTo;
}

/** A YatraHyve commission rule as the agency sees it. */
export interface AgencyCommissionView {
  productType: string;
  origin: string | null;
  destination: string | null;
  paxType: string | null;
  calc: PricingCalc;
  value: number;
  minAmount: number | null;
  maxAmount: number | null;
  /** Only for this agency, or for every agency. */
  scope: 'AGENCY' | 'ALL_AGENCIES';
  validTo: string | null;
}

export interface AgencyPricingOverview {
  commissions: AgencyCommissionView[];
  markups: AgencyMarkupRule[];
  limits: AgencyMarkupLimit[];
  /** 7.5: markups agencies above this one set for their branch, nearest first. This agency's own rules win. */
  branchMarkups: (AgencyMarkupRule & { from: { code: string; name: string } })[];
}

/** One line of an explained price, in order. `kind` drives the styling; amounts are for all passengers. */
export interface PriceExplainLine {
  kind: 'SUPPLIER' | 'YATRAHYVE' | 'SUBTOTAL' | 'COMMISSION' | 'NET' | 'MARKUP' | 'CUSTOMER';
  label: string;
  amount: number;
  note?: string;
}

export interface PriceExplanation {
  title: string;
  /** e.g. "U4 601 · 07:00 · 1 adult". */
  detail: string;
  lines: PriceExplainLine[];
}

export const COMMISSION_STATES = ['PENDING', 'PAID', 'REVERSED', 'LAPSED'] as const;
export type CommissionState = (typeof COMMISSION_STATES)[number];
export const COMMISSION_STATE_LABELS: Record<CommissionState, string> = {
  PENDING: 'Pending: not issued yet',
  PAID: 'Paid to your wallet',
  REVERSED: 'Taken back (refunded)',
  LAPSED: 'Not earned (not issued)',
};

export interface CommissionRow {
  reference: string;
  productType: string;
  route: string;
  bookedAt: string;
  status: string;
  statusLabel: string;
  customerName: string;
  commission: number;
  state: CommissionState;
  paidAt: string | null;
  reversedAt: string | null;
  /** The agency's own markup on the booking (collected by the agency from its customer). */
  agencyMarkup: number;
}

export interface CommissionMonth {
  /** YYYY-MM, Nepal time. */
  month: string;
  paid: number;
  reversed: number;
  net: number;
  bookings: number;
}

export interface CommissionReport {
  summary: { pending: number; paid: number; reversed: number; net: number; agencyMarkup: number };
  months: CommissionMonth[];
  items: CommissionRow[];
  total: number;
  page: number;
  pageSize: number;
}
