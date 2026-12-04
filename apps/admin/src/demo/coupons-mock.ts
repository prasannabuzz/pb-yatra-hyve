/**
 * DEMO DATA — design preview only (/preview/admin): coupons (4.1).
 *
 * Invented coupons whose uses point at demo bookings, and the coupon limits. The real list comes from the
 * API; marketing creates coupons in the CMS (4.2).
 */
import { DEFAULT_COUPON_LIMITS, toCsv, type BookingStatus, type CouponLimitsView, type CouponRedemptionView, type CouponView, type ProductType } from '@yatrahyve/shared';

type H = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;

export interface DemoCouponContext {
  staff: { id: string; fullName: string }[];
  bookings: () => { id: string; reference: string; status: BookingStatus; totalAmount: number; createdAt: string; bus?: unknown; customer: { id: string; name: string; email: string; registered: boolean } }[];
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const PAID: BookingStatus[] = ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED', 'TICKETING_FAILED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'];
const UNPAID: BookingStatus[] = ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'];

export function couponDemo(ctx: DemoCouponContext): { routes: [string, RegExp, H][] } {
  let data: { coupons: CouponView[]; uses: CouponRedemptionView[] } | null = null;
  let limits: CouponLimitsView = { ...DEFAULT_COUPON_LIMITS, updatedAt: null, updatedByName: null };
  const all = () => (data ??= seed());

  function seed() {
    const now = Date.now();
    // Marketing creates coupons in the CMS (4.2); the content manager stands in for the marketing user here.
    const who = (ctx.staff[5] ?? ctx.staff[0])?.fullName ?? null;
    const base = { description: null, products: null, supplierCodes: null, origin: null, destination: null, validFrom: null, validTo: null, maxUses: null, maxUsesPerCustomer: 1, budget: null, maxDiscount: null, minSpend: null, createdByName: who, updatedAt: iso(now - 2 * DAY) };
    const coupons: CouponView[] = [
      { ...base, id: 'demo-coupon-1', code: 'DASHAIN10', name: 'Dashain 10% off', description: 'Festival campaign on the homepage and by email.', status: 'ACTIVE', calc: 'PERCENT', value: 10, maxDiscount: 500, minSpend: 3000, audience: 'EVERYONE', validFrom: iso(now - 12 * DAY), validTo: iso(now + 9 * DAY), maxUses: 2000, budget: 250000, createdAt: iso(now - 14 * DAY), usage: zero() },
      { ...base, id: 'demo-coupon-2', code: 'FIRSTBUS', name: 'NPR 150 off your first bus', status: 'ACTIVE', calc: 'FIXED', value: 150, products: ['BUS'], audience: 'FIRST_BOOKING', createdAt: iso(now - 40 * DAY), usage: zero() },
      { ...base, id: 'demo-coupon-3', code: 'PKR-FLY', name: 'Pokhara flights NPR 300 off', status: 'PAUSED', calc: 'FIXED', value: 300, products: ['FLIGHT'], supplierCodes: ['buddha-air'], origin: 'KTM', destination: 'PKR', audience: 'SIGNED_IN', maxUses: 300, createdAt: iso(now - 25 * DAY), usage: zero() },
      { ...base, id: 'demo-coupon-4', code: 'TIHAR2025', name: 'Tihar 2025', status: 'RETIRED', calc: 'PERCENT', value: 8, maxDiscount: 400, audience: 'EVERYONE', validFrom: iso(now - 400 * DAY), validTo: iso(now - 380 * DAY), createdAt: iso(now - 410 * DAY), usage: zero() },
    ];
    const uses: CouponRedemptionView[] = [];
    const bs = ctx.bookings().filter((b) => b.customer && !(b as { agency?: unknown }).agency);
    bs.slice(0, 14).forEach((b, i) => {
      const bus = !!b.bus;
      const c = bus && i % 3 === 0 ? coupons[1] : !bus && i % 4 === 1 ? coupons[2] : coupons[0];
      if (c.code === 'FIRSTBUS' && !bus) return;
      const discount = c.calc === 'FIXED' ? c.value : Math.min(c.maxDiscount ?? Infinity, Math.round(b.totalAmount * c.value) / 100);
      const status = PAID.includes(b.status) ? (b.status === 'REFUNDED' ? 'RELEASED' : 'REDEEMED') : UNPAID.includes(b.status) ? 'RESERVED' : 'RELEASED';
      uses.push({
        id: `demo-use-${i}`,
        code: c.code,
        status,
        discount,
        bookingId: b.id,
        bookingReference: b.reference,
        bookingStatus: b.status,
        productType: (bus ? 'BUS' : 'FLIGHT') as ProductType,
        bookingTotal: b.totalAmount,
        customerName: b.customer.name,
        customerEmail: b.customer.email,
        customerId: b.customer.registered ? b.customer.id : null,
        createdAt: b.createdAt,
        redeemedAt: status === 'REDEEMED' ? iso(Date.parse(b.createdAt) + 6 * 60_000) : null,
        releasedAt: status === 'RELEASED' ? iso(Date.parse(b.createdAt) + 20 * 60_000) : null,
      });
    });
    for (const c of coupons) {
      for (const u of uses.filter((x) => x.code === c.code)) {
        if (u.status === 'REDEEMED') {
          c.usage.redeemed++;
          c.usage.discountGiven = Math.round((c.usage.discountGiven + u.discount) * 100) / 100;
        } else if (u.status === 'RESERVED') {
          c.usage.reserved++;
          c.usage.discountReserved = Math.round((c.usage.discountReserved + u.discount) * 100) / 100;
        } else c.usage.released++;
      }
    }
    // The retired coupon was used well before the demo bookings.
    Object.assign(coupons[3].usage, { redeemed: 412, released: 37, discountGiven: 118_640 });
    uses.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { coupons, uses };
  }

  const csv = (rows: CouponRedemptionView[]) =>
    toCsv(
      ['Used at (UTC)', 'Code', 'Status', 'Discount (NPR)', 'Booking', 'Booking status', 'Product', 'Booking total (NPR)', 'Customer', 'Customer email', 'Redeemed at (UTC)', 'Given back at (UTC)'],
      rows.map((r) => [r.createdAt, r.code, r.status, r.discount.toFixed(2), r.bookingReference, r.bookingStatus, r.productType, r.bookingTotal.toFixed(2), r.customerName, r.customerEmail, r.redeemedAt ?? '', r.releasedAt ?? '']),
    );

  return {
    routes: [
      ['GET', /^\/pricing\/coupon-limits$/, () => ({ limits })],
      [
        'PUT',
        /^\/pricing\/coupon-limits$/,
        (_m, _q, b) => {
          limits = { maxPercent: b.maxPercent, maxDiscountPerBooking: b.maxDiscountPerBooking, maxBudget: b.maxBudget, updatedAt: new Date().toISOString(), updatedByName: ctx.staff[0]?.fullName ?? null };
          return { limits };
        },
      ],
      [
        'GET',
        /^\/pricing\/coupons$/,
        (_m, q) => {
          const s = (q.get('q') ?? '').toLowerCase();
          const status = q.get('status');
          return { coupons: all().coupons.filter((c) => (!s || c.code.toLowerCase().includes(s) || c.name.toLowerCase().includes(s)) && (!status || c.status === status)) };
        },
      ],
      [
        'GET',
        /^\/pricing\/coupons\/([\w-]+)$/,
        (m, q) => {
          const coupon = all().coupons.find((c) => c.id === m[1]);
          const redemptions = all().uses.filter((u) => u.code === coupon?.code && (!q.get('status') || u.status === q.get('status')));
          if (q.get('format') === 'csv') return { csv: csv(redemptions), filename: `coupon-${coupon?.code}-uses.csv` };
          return { coupon, redemptions };
        },
      ],
    ],
  };
}

function zero() {
  return { reserved: 0, redeemed: 0, released: 0, discountGiven: 0, discountReserved: 0 };
}
