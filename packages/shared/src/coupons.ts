import type { ProductType } from './booking-status';

/**
 * Coupon codes (4.1). A coupon takes money off one consumer booking, on top of any automatic discount rule.
 *
 *   price before coupon = supplier cost + markup + service fee − rule discount
 *   coupon discount     = percent of (or a fixed amount off) that price, capped by the coupon's own
 *                         maximum and by our own charges (markup + service fee − rule discount)
 *
 * The cap means a coupon only ever gives away YatraHyve's margin: the customer always pays at least the
 * supplier's fare, so supplier payables, invoices and VAT on our charges stay right.
 *
 * Usage: a booking made with a code holds one redemption (RESERVED). It is REDEEMED when the booking is
 * paid and RELEASED when the booking expires, fails, is cancelled before payment or is refunded without a
 * ticket ever being issued. Limits count RESERVED and REDEEMED redemptions.
 */

export const COUPON_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'RETIRED'] as const;
export type CouponStatus = (typeof COUPON_STATUSES)[number];
export const COUPON_STATUS_LABELS: Record<CouponStatus, string> = {
  DRAFT: 'Draft',
  ACTIVE: 'Live',
  PAUSED: 'Paused',
  RETIRED: 'Retired',
};

export const COUPON_CALCS = ['PERCENT', 'FIXED'] as const;
export type CouponCalc = (typeof COUPON_CALCS)[number];

/** Who may use a code. FIRST_BOOKING: signed in, with no earlier paid booking (by account or email). */
export const COUPON_AUDIENCES = ['EVERYONE', 'SIGNED_IN', 'FIRST_BOOKING'] as const;
export type CouponAudience = (typeof COUPON_AUDIENCES)[number];
export const COUPON_AUDIENCE_LABELS: Record<CouponAudience, string> = {
  EVERYONE: 'Everyone, including guests',
  SIGNED_IN: 'Signed-in customers',
  FIRST_BOOKING: "Signed-in customers on their first paid booking",
};

export const COUPON_REDEMPTION_STATUSES = ['RESERVED', 'REDEEMED', 'RELEASED'] as const;
export type CouponRedemptionStatus = (typeof COUPON_REDEMPTION_STATUSES)[number];
export const COUPON_REDEMPTION_LABELS: Record<CouponRedemptionStatus, string> = {
  RESERVED: 'Held by an unpaid booking',
  REDEEMED: 'Used',
  RELEASED: 'Given back',
};

/** Codes are stored upper-case: letters, digits and dashes, 3–24 characters. */
export const COUPON_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,22}[A-Z0-9]$/;
export const normalizeCouponCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, '');

/** What a coupon offers and to whom. Amounts in NPR; null means no limit / any. */
export interface CouponTerms {
  code: string;
  name: string;
  description: string | null;
  calc: CouponCalc;
  /** Percent (e.g. 10) or NPR off the booking (FIXED). */
  value: number;
  /** Most a single booking can get off, NPR. */
  maxDiscount: number | null;
  /** Price before the coupon must be at least this, NPR. */
  minSpend: number | null;
  /** Products it applies to; null = all consumer products. */
  products: ProductType[] | null;
  /** Suppliers (airline or bus operator codes); null = any. */
  supplierCodes: string[] | null;
  /** Route; null = any. Applies in that direction only. */
  origin: string | null;
  destination: string | null;
  audience: CouponAudience;
  /** When bookings can use it. */
  validFrom: string | null;
  validTo: string | null;
  /** Bookings that can use it in total. */
  maxUses: number | null;
  /** Per customer (account, or contact email for guests). */
  maxUsesPerCustomer: number | null;
  /** Total discount it may give, NPR. */
  budget: number | null;
}

export interface CouponUsage {
  /** Held by unpaid bookings. */
  reserved: number;
  redeemed: number;
  released: number;
  /** Discount given on redeemed bookings, NPR. */
  discountGiven: number;
  /** Discount held by unpaid bookings, NPR. */
  discountReserved: number;
}

export interface CouponView extends CouponTerms {
  id: string;
  status: CouponStatus;
  createdAt: string;
  updatedAt: string;
  createdByName: string | null;
  usage: CouponUsage;
}

export interface CouponRedemptionView {
  id: string;
  code: string;
  status: CouponRedemptionStatus;
  discount: number;
  bookingId: string;
  bookingReference: string;
  bookingStatus: string;
  productType: ProductType;
  bookingTotal: number;
  customerName: string;
  customerEmail: string;
  customerId: string | null;
  createdAt: string;
  redeemedAt: string | null;
  releasedAt: string | null;
}

/** Why a code can't be used, shown to the customer as is. */
export const COUPON_REFUSALS = {
  UNKNOWN: "We don't recognise this code. Check it and try again.",
  NOT_STARTED: "This code isn't valid yet.",
  ENDED: 'This code has expired.',
  INACTIVE: "This code isn't available right now.",
  PRODUCT: "This code can't be used for this kind of trip.",
  SUPPLIER: "This code can't be used with this airline or operator.",
  ROUTE: "This code can't be used on this route.",
  MIN_SPEND: 'This code needs a bigger booking.',
  SIGN_IN: 'Sign in to use this code.',
  FIRST_BOOKING: 'This code is for your first booking with us.',
  USED_UP: 'This code has been fully used.',
  CUSTOMER_LIMIT: "You've already used this code.",
  NO_MARGIN: "This code can't take anything off this trip's price.",
} as const;
export type CouponRefusal = keyof typeof COUPON_REFUSALS;

/** A code checked against a booking about to be made (the checkout preview). */
export interface CouponCheck {
  code: string;
  name: string;
  /** Price before the coupon. */
  priceBefore: number;
  discount: number;
  priceAfter: number;
  currency: string;
}

const toP = (n: number) => Math.round(n * 100);
const fromP = (p: number) => Math.round(p) / 100;

/**
 * The coupon's discount on a price, in NPR, before audience and usage checks. `margin` is our own charges
 * (markup + service fee − rule discount − agency commission): the discount never exceeds it.
 */
export function couponAmount(terms: Pick<CouponTerms, 'calc' | 'value' | 'maxDiscount'>, price: number, margin: number): number {
  const priceP = toP(price);
  let p = terms.calc === 'PERCENT' ? Math.floor((priceP * terms.value) / 100) : toP(terms.value);
  if (terms.maxDiscount != null) p = Math.min(p, toP(terms.maxDiscount));
  p = Math.min(p, Math.max(0, toP(margin)), priceP);
  return fromP(Math.max(0, p));
}

/**
 * The part of our service fee kept when a paid booking is cancelled: the fee, but never more than our
 * charges net of discounts (a coupon or discount rule may have taken the fee off already).
 */
export function retainedServiceFee(b: { serviceFeeTotal: number; totalAmount: number; netFareTotal: number }): number {
  return fromP(Math.min(toP(b.serviceFeeTotal), Math.max(0, toP(b.totalAmount) - toP(b.netFareTotal))));
}

// ------------------------------------------------------------------ 4.2: coupons in the CMS

/**
 * A coupon as marketing writes it in the CMS (content type `coupon`). The entry's title is the coupon's name.
 * Publishing the approved entry makes the coupon live; see docs/coupons.md.
 */
export interface CouponData extends Omit<CouponTerms, 'name' | 'description'> {
  description: string;
  /** List it on the public Offers page. Codes not listed still work (e.g. for emails). */
  showOnOffersPage: boolean;
}

/** Limits Operations (pricing.manage) sets on every coupon. Null means no limit. */
export interface CouponLimits {
  /** Highest percentage a coupon may offer. */
  maxPercent: number;
  /**
   * Most one booking may get off, NPR. When set, percentage coupons must have a maximum discount no higher
   * than this, and fixed coupons can't take more than this off.
   */
  maxDiscountPerBooking: number | null;
  /** Largest budget a coupon may have, NPR. When set, every coupon needs a budget. */
  maxBudget: number | null;
}

export interface CouponLimitsView extends CouponLimits {
  updatedAt: string | null;
  updatedByName: string | null;
}

export const DEFAULT_COUPON_LIMITS: CouponLimits = { maxPercent: 20, maxDiscountPerBooking: 1000, maxBudget: 100_000 };

const nprText = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Why a coupon breaks the limits, in words marketing can act on. Empty when it is within them. */
export function couponLimitProblems(t: Pick<CouponTerms, 'calc' | 'value' | 'maxDiscount' | 'budget'>, l: CouponLimits): string[] {
  const out: string[] = [];
  if (t.calc === 'PERCENT' && t.value > l.maxPercent) out.push(`Percentage coupons can offer at most ${l.maxPercent}% off.`);
  if (l.maxDiscountPerBooking != null) {
    if (t.calc === 'PERCENT' && t.maxDiscount == null) out.push(`Percentage coupons need a maximum discount of ${nprText(l.maxDiscountPerBooking)} or less.`);
    if (t.maxDiscount != null && t.maxDiscount > l.maxDiscountPerBooking) out.push(`The maximum discount can be at most ${nprText(l.maxDiscountPerBooking)} a booking.`);
    if (t.calc === 'FIXED' && t.value > l.maxDiscountPerBooking) out.push(`A coupon can take at most ${nprText(l.maxDiscountPerBooking)} off a booking.`);
  }
  if (l.maxBudget != null) {
    if (t.budget == null) out.push(`Every coupon needs a budget of ${nprText(l.maxBudget)} or less.`);
    else if (t.budget > l.maxBudget) out.push(`The budget can be at most ${nprText(l.maxBudget)}.`);
  }
  return out;
}

/** A live coupon as the customer site shows it (Offers page, promotions). No usage figures. */
export interface PublicOffer {
  code: string;
  name: string;
  description: string;
  calc: CouponCalc;
  value: number;
  maxDiscount: number | null;
  minSpend: number | null;
  products: ProductType[] | null;
  origin: string | null;
  destination: string | null;
  audience: CouponAudience;
  validFrom: string | null;
  validTo: string | null;
  maxUsesPerCustomer: number | null;
}

/** "10% off (up to NPR 500, on NPR 3,000 or more)" */
export function couponOfferText(c: Pick<CouponTerms, 'calc' | 'value' | 'maxDiscount' | 'minSpend'>): string {
  const base = c.calc === 'PERCENT' ? `${c.value}% off` : `${nprText(c.value)} off`;
  const caps = [c.maxDiscount != null && c.calc === 'PERCENT' && `up to ${nprText(c.maxDiscount)}`, c.minSpend != null && `on ${nprText(c.minSpend)} or more`].filter(Boolean).join(', ');
  return caps ? `${base} (${caps})` : base;
}

/** What marketing sees of a coupon's use in the CMS: counts and totals, never bookings or customers. */
export interface CouponUsageSummary {
  code: string;
  status: CouponStatus;
  usage: CouponUsage;
  maxUses: number | null;
  budget: number | null;
  /** Budget not yet given or held, NPR. */
  budgetLeft: number | null;
}

/** A coupon a promotion can link to. */
export interface LinkableCoupon {
  code: string;
  name: string;
  /** Live now (published, active and within its dates). */
  live: boolean;
  status: CouponStatus | 'NOT_PUBLISHED';
}
