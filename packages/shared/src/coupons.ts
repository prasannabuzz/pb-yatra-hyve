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
