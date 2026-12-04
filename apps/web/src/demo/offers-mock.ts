/**
 * DEMO DATA — design preview only (/preview/customer): promo codes (4.2).
 *
 * Invented codes for the Offers page, promotions and checkout. The real ones come from the CMS through
 * /api/cms/offers and /api/coupons/check; nothing here reaches the API.
 */
import { COUPON_REFUSALS, couponAmount, normalizeCouponCode, type CouponCheck, type FareBreakdown, type PublicOffer } from '@yatrahyve/shared';
import { ApiError } from '../lib/api';

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

export const DEMO_OFFERS: PublicOffer[] = [
  { code: 'DEMO10', name: 'Demo: 10% off flights', description: 'Invented demo offer. Shows how a percentage code looks at checkout.', calc: 'PERCENT', value: 10, maxDiscount: 300, minSpend: null, products: ['FLIGHT'], origin: null, destination: null, audience: 'EVERYONE', validFrom: null, validTo: inDays(12), maxUsesPerCustomer: 1 },
  { code: 'DEMOBUS', name: 'Demo: NPR 100 off a bus trip', description: 'Invented demo offer for bus tickets.', calc: 'FIXED', value: 100, maxDiscount: null, minSpend: 1500, products: ['BUS'], origin: null, destination: null, audience: 'EVERYONE', validFrom: null, validTo: null, maxUsesPerCustomer: null },
];

const refuse = (reason: keyof typeof COUPON_REFUSALS) => new ApiError(422, 'COUPON_NOT_VALID', COUPON_REFUSALS[reason], { reason });

/** The demo's coupon check: our charges (fee + markup) cap the discount, as in the real engine. */
export function demoCoupon(code: string, product: 'FLIGHT' | 'BUS', breakdown: FareBreakdown[], price: number): CouponCheck {
  const o = DEMO_OFFERS.find((x) => x.code === normalizeCouponCode(code));
  if (!o) throw refuse('UNKNOWN');
  if (o.products && !o.products.includes(product)) throw refuse('PRODUCT');
  if (o.minSpend != null && price < o.minSpend) throw refuse('MIN_SPEND');
  const margin = breakdown.reduce((n, b) => n + ((b.markup ?? 0) + b.serviceFee - (b.discount ?? 0)) * b.count, 0);
  const discount = couponAmount(o, price, margin);
  if (discount <= 0) throw refuse('NO_MARGIN');
  return { code: o.code, name: o.name, priceBefore: price, discount, priceAfter: Math.round((price - discount) * 100) / 100, currency: 'NPR' };
}
