import type { Channel, ProductType } from './booking-status';

/**
 * Pricing rules (milestone 1.4).
 *
 *   supplier cost (net fare, after any airline commission passed on)
 *   + markup + service fee − discount            = selling price (what the customer pays)
 *   selling price − supplier cost − agency commission = platform revenue
 *
 * One rule per kind wins for each passenger type (see the API's pricing engine for the order).
 */
export const PRICING_RULE_KINDS = ['SUPPLIER_COMMISSION', 'MARKUP', 'SERVICE_FEE', 'DISCOUNT', 'AGENCY_COMMISSION'] as const;
export type PricingRuleKind = (typeof PRICING_RULE_KINDS)[number];

export const PRICING_RULE_KIND_LABELS: Record<PricingRuleKind, string> = {
  SUPPLIER_COMMISSION: 'Airline commission passed on',
  MARKUP: 'Markup',
  SERVICE_FEE: 'Service fee',
  DISCOUNT: 'Discount',
  AGENCY_COMMISSION: 'Agency commission',
};

/** What a percentage is taken of, per kind. */
export const PRICING_PERCENT_BASIS: Record<PricingRuleKind, string> = {
  SUPPLIER_COMMISSION: 'base fare + surcharge',
  MARKUP: 'supplier net fare',
  SERVICE_FEE: 'supplier net fare',
  DISCOUNT: 'price before discount',
  AGENCY_COMMISSION: 'supplier net fare',
};

export const PRICING_CALCS = ['FIXED', 'PERCENT'] as const;
export type PricingCalc = (typeof PRICING_CALCS)[number];

export const PRICING_RULE_STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED'] as const;
export type PricingRuleStatus = (typeof PRICING_RULE_STATUSES)[number];

export const PRICING_PAX_TYPES = ['ADULT', 'CHILD'] as const;
export type PricingPaxType = (typeof PRICING_PAX_TYPES)[number];

/** Rule fields that decide what it applies to and how much. */
export interface PricingRuleDefinition {
  name: string;
  description: string | null;
  kind: PricingRuleKind;
  calc: PricingCalc;
  /** NPR per passenger (FIXED) or a percentage, e.g. 2.5 (PERCENT). */
  value: number;
  /** Caps per passenger, NPR. Mostly useful with PERCENT. */
  minAmount: number | null;
  maxAmount: number | null;
  productType: ProductType;
  /** null = any. */
  supplierCode: string | null;
  channel: Channel | null;
  agencyId: string | null;
  /** 7.5: with an agency, also for every sub-agent below it. */
  includeBranch?: boolean;
  paxType: PricingPaxType | null;
  origin: string | null;
  destination: string | null;
  /** Sale window (when the price is quoted). null = open. */
  validFrom: string | null;
  validTo: string | null;
  /** Higher wins. */
  priority: number;
}

export interface PricingRuleView extends PricingRuleDefinition {
  id: string;
  status: PricingRuleStatus;
  version: number;
  agency: { code: string; name: string } | null;
  createdByName: string | null;
  publishedByName: string | null;
  publishedAt: string | null;
  retiredAt: string | null;
  updatedAt: string;
  /** A publish/retire request is waiting for a second person. */
  pendingApproval: { id: string; op: 'publish' | 'retire'; requestedByName: string | null } | null;
}

export const PRICE_COMPONENTS = ['SUPPLIER_COST', 'SUPPLIER_COMMISSION', 'MARKUP', 'SERVICE_FEE', 'DISCOUNT', 'AGENCY_COMMISSION'] as const;
export type PriceComponent = (typeof PRICE_COMPONENTS)[number];

export interface PriceQuoteLine {
  paxType: PricingPaxType;
  paxCount: number;
  component: PriceComponent;
  ruleId: string | null;
  label: string;
  amountPerPax: number;
  amountTotal: number;
}

export interface PriceQuoteTotals {
  supplierCost: number;
  markup: number;
  serviceFee: number;
  discount: number;
  sellingPrice: number;
  agencyCommission: number;
  platformRevenue: number;
}

export interface PriceQuoteView extends PriceQuoteTotals {
  id: string;
  reason: 'BOOKING' | 'REVALIDATION';
  channel: Channel;
  currency: string;
  createdAt: string;
  /** A coupon used on the booking (4.1); its discount is included in `discount`. */
  coupon: { code: string; discount: number } | null;
  lines: PriceQuoteLine[];
}

/** Money fields of FareBreakdown, summed when segments are combined. */
export const FARE_MONEY_KEYS = ['fareCharge', 'surcharge', 'commission', 'vat', 'gst', 'psc', 'netFare', 'markup', 'serviceFee', 'discount', 'totalPerPax'] as const;
