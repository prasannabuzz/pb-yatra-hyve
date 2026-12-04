import { describe, expect, it } from 'vitest';
import { COUPON_CODE_RE, DEFAULT_COUPON_LIMITS, couponAmount, couponLimitProblems, couponOfferText, normalizeCouponCode, retainedServiceFee, type CouponTerms } from '@yatrahyve/shared';
import { applyCoupon, evaluateCoupon, marginOf, type CouponTarget } from '../../src/modules/pricing/coupons.service';
import type { PricedResult } from '../../src/modules/pricing/engine';

const priced = (t: Partial<PricedResult['totals']>): PricedResult => {
  const totals = { supplierCost: 7000, markup: 0, serviceFee: 400, discount: 0, agencyCommission: 0, ...t } as PricedResult['totals'];
  totals.sellingPrice = totals.supplierCost + totals.markup + totals.serviceFee - totals.discount;
  totals.platformRevenue = totals.markup + totals.serviceFee - totals.discount - totals.agencyCommission;
  return { breakdown: [], lines: [], totals, ruleIds: [] };
};

const terms = (o: Partial<CouponTerms> = {}): CouponTerms => ({
  code: 'SAVE',
  name: 'Save',
  description: null,
  calc: 'PERCENT',
  value: 10,
  maxDiscount: null,
  minSpend: null,
  products: null,
  supplierCodes: null,
  origin: null,
  destination: null,
  audience: 'EVERYONE',
  validFrom: null,
  validTo: null,
  maxUses: null,
  maxUsesPerCustomer: null,
  budget: null,
  ...o,
});

const target: CouponTarget = { productType: 'FLIGHT', channel: 'B2C', supplierCode: 'buddha-air', origin: 'KTM', destination: 'PKR' };
const reasonOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { details?: { reason?: string } }).details?.reason;
  }
  return null;
};

describe('coupon arithmetic (4.1)', () => {
  it('takes a percentage of the price, capped by the maximum and by our own charges', () => {
    expect(couponAmount({ calc: 'PERCENT', value: 10, maxDiscount: null }, 2000, 1000)).toBe(200);
    expect(couponAmount({ calc: 'PERCENT', value: 10, maxDiscount: 150 }, 2000, 1000)).toBe(150);
    // Our margin is only 120: the supplier's fare is never discounted.
    expect(couponAmount({ calc: 'PERCENT', value: 10, maxDiscount: null }, 2000, 120)).toBe(120);
    // Percentages round down to the paisa.
    expect(couponAmount({ calc: 'PERCENT', value: 7.5, maxDiscount: null }, 1234.57, 1000)).toBe(92.59);
  });

  it('takes a fixed amount, never more than the margin or the price', () => {
    expect(couponAmount({ calc: 'FIXED', value: 300, maxDiscount: null }, 7400, 400)).toBe(300);
    expect(couponAmount({ calc: 'FIXED', value: 500, maxDiscount: null }, 7400, 400)).toBe(400);
    expect(couponAmount({ calc: 'FIXED', value: 500, maxDiscount: null }, 7400, 0)).toBe(0);
  });

  it('margin is markup + fee − rule discount − agency commission', () => {
    expect(marginOf(priced({ markup: 100, serviceFee: 400, discount: 50 }))).toBe(450);
    expect(marginOf(priced({ serviceFee: 0 }))).toBe(0);
  });

  it('applying a coupon moves selling price and revenue, not supplier cost', () => {
    const p = applyCoupon(priced({ serviceFee: 400, discount: 50 }), 200);
    expect(p.totals).toMatchObject({ supplierCost: 7000, serviceFee: 400, discount: 250, sellingPrice: 7150, platformRevenue: 150 });
    // The quote balance the DB checks: selling = cost + markup + fee − discount.
    expect(p.totals.sellingPrice).toBe(p.totals.supplierCost + p.totals.markup + p.totals.serviceFee - p.totals.discount);
  });

  it('checks status, window, product, supplier, route, minimum spend and margin', () => {
    const p = priced({});
    const now = new Date('2026-12-04T00:00:00Z');
    expect(evaluateCoupon(terms(), 'ACTIVE', target, p, now)).toBe(400); // 10% of 7400 = 740, capped at the 400 margin
    expect(reasonOf(() => evaluateCoupon(terms(), 'PAUSED', target, p, now))).toBe('INACTIVE');
    expect(reasonOf(() => evaluateCoupon(terms(), 'ACTIVE', { ...target, channel: 'B2B' }, p, now))).toBe('INACTIVE');
    expect(reasonOf(() => evaluateCoupon(terms({ validFrom: '2026-12-05T00:00:00Z' }), 'ACTIVE', target, p, now))).toBe('NOT_STARTED');
    expect(reasonOf(() => evaluateCoupon(terms({ validTo: '2026-12-04T00:00:00Z' }), 'ACTIVE', target, p, now))).toBe('ENDED');
    expect(reasonOf(() => evaluateCoupon(terms({ products: ['BUS'] }), 'ACTIVE', target, p, now))).toBe('PRODUCT');
    expect(reasonOf(() => evaluateCoupon(terms({ supplierCodes: ['yeti'] }), 'ACTIVE', target, p, now))).toBe('SUPPLIER');
    expect(reasonOf(() => evaluateCoupon(terms({ origin: 'PKR' }), 'ACTIVE', target, p, now))).toBe('ROUTE');
    expect(evaluateCoupon(terms({ origin: 'KTM', destination: 'PKR' }), 'ACTIVE', target, p, now)).toBe(400);
    expect(reasonOf(() => evaluateCoupon(terms({ minSpend: 8000 }), 'ACTIVE', target, p, now))).toBe('MIN_SPEND');
    expect(reasonOf(() => evaluateCoupon(terms(), 'ACTIVE', target, priced({ serviceFee: 0 }), now))).toBe('NO_MARGIN');
  });

  it('normalises and validates codes', () => {
    expect(normalizeCouponCode(' dashain 10 ')).toBe('DASHAIN10');
    expect(COUPON_CODE_RE.test('DASHAIN10')).toBe(true);
    expect(COUPON_CODE_RE.test('PKR-FLY')).toBe(true);
    expect(COUPON_CODE_RE.test('-BAD')).toBe(false);
    expect(COUPON_CODE_RE.test('AB')).toBe(false);
  });

  it('keeps only the part of the service fee the customer actually paid on cancellation', () => {
    expect(retainedServiceFee({ serviceFeeTotal: 100, totalAmount: 1100, netFareTotal: 1000 })).toBe(100);
    expect(retainedServiceFee({ serviceFeeTotal: 100, totalAmount: 1040, netFareTotal: 1000 })).toBe(40);
    expect(retainedServiceFee({ serviceFeeTotal: 100, totalAmount: 1000, netFareTotal: 1000 })).toBe(0);
  });

  it('checks a coupon against the limits Operations sets (4.2)', () => {
    const l = { maxPercent: 20, maxDiscountPerBooking: 1000, maxBudget: 50000 };
    expect(couponLimitProblems({ calc: 'PERCENT', value: 15, maxDiscount: 800, budget: 20000 }, l)).toEqual([]);
    expect(couponLimitProblems({ calc: 'PERCENT', value: 25, maxDiscount: 800, budget: 20000 }, l)).toHaveLength(1);
    // A percentage needs a cap when a per-booking limit is set, and a budget when a budget limit is set.
    expect(couponLimitProblems({ calc: 'PERCENT', value: 10, maxDiscount: null, budget: null }, l)).toHaveLength(2);
    expect(couponLimitProblems({ calc: 'FIXED', value: 1500, maxDiscount: null, budget: 60000 }, l)).toHaveLength(2);
    // No limits: only the percentage ceiling applies.
    expect(couponLimitProblems({ calc: 'FIXED', value: 5000, maxDiscount: null, budget: null }, { maxPercent: 100, maxDiscountPerBooking: null, maxBudget: null })).toEqual([]);
    expect(DEFAULT_COUPON_LIMITS).toEqual({ maxPercent: 20, maxDiscountPerBooking: 1000, maxBudget: 100000 });
  });

  it('describes an offer the way customers read it', () => {
    expect(couponOfferText({ calc: 'PERCENT', value: 10, maxDiscount: 500, minSpend: 3000 })).toBe('10% off (up to NPR 500, on NPR 3,000 or more)');
    expect(couponOfferText({ calc: 'FIXED', value: 250, maxDiscount: 250, minSpend: null })).toBe('NPR 250 off');
  });
});
