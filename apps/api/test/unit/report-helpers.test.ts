import { describe, expect, it } from 'vitest';
import { bucketOf, bucketsBetween, emptyMetrics, groupFacts, salesRates, summariseFacts, toCsv, type SalesFact } from '@yatrahyve/shared';

const fact = (over: Partial<SalesFact>): SalesFact => ({
  id: 'x',
  day: '2026-12-01',
  productType: 'FLIGHT',
  channel: 'B2C',
  agencyId: null,
  agencyUserId: null,
  provider: 'buddha-air',
  status: 'TICKETED',
  pax: 1,
  total: 1000,
  net: 900,
  markup: 20,
  fee: 100,
  discount: 10,
  agencyCommission: 0,
  agencyMarkup: 0,
  supplierCommission: 125,
  sold: true,
  held: true,
  paid: true,
  collected: 1000,
  route: 'KTM–PKR',
  routeName: null,
  cancellation: null,
  cancellationReason: null,
  refunds: 0,
  refundAmount: 0,
  refundsPaid: 0,
  issueSeconds: 30,
  ...over,
});

describe('report helpers', () => {
  it('escapes CSV quoting and formula-looking text cells', () => {
    const csv = toCsv(['a', 'b', 'c'], [['=HYPERLINK("x")', 'Pokhara, Nepal', -5], ['+1', '@x', null]]);
    expect(csv).toBe('a,b,c\r\n"\'=HYPERLINK(""x"")","Pokhara, Nepal",-5\r\n\'+1,\'@x,\r\n');
  });

  it('buckets days into ISO weeks and months', () => {
    expect(bucketOf('2026-12-03', 'week')).toBe('2026-11-30'); // Thursday → Monday
    expect(bucketOf('2026-11-30', 'week')).toBe('2026-11-30');
    expect(bucketOf('2026-12-03', 'month')).toBe('2026-12-01');
    expect(bucketsBetween('2026-11-28', '2026-12-03', 'week')).toEqual(['2026-11-23', '2026-11-30']);
    expect(bucketsBetween('2026-10-31', '2026-12-01', 'month')).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
  });

  it('counts money only on sold bookings and nets agency commission out of revenue', () => {
    const m = summariseFacts([
      fact({}),
      fact({ id: 'b2b', channel: 'B2B', agencyId: 'a1', agencyCommission: 10, cancellation: 'APPROVED', refunds: 1, refundAmount: 500, refundsPaid: 500 }),
      fact({ id: 'held', sold: false, paid: false, collected: 0 }),
    ]);
    expect(m).toMatchObject({ bookings: 3, paid: 2, sold: 2, gbv: 2000, supplierCost: 1800, netRevenue: 210, discounts: 20, agencyCommission: 10, supplierCommission: 250, cancellations: 1, cancellationsApproved: 1, refundAmount: 500 });
    expect(salesRates(m)).toMatchObject({ conversion: 0.6667, cancellationRate: 0.5, refundRate: 0.25, averageBookingValue: 1000 });
    expect(salesRates(emptyMetrics())).toMatchObject({ conversion: null, margin: null, averageBookingValue: null });
    const rows = groupFacts([fact({}), fact({ id: 'bus', productType: 'BUS', total: 3000 })], (f) => f.productType, (k) => k);
    expect(rows.map((r) => r.key)).toEqual(['BUS', 'FLIGHT']);
  });
});
