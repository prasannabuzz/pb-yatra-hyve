import { describe, expect, it } from 'vitest';
import { maskDeep } from '../../src/core/mask';
import { MockIntlFlightSupplier, MOCK_INTL_AIRPORTS } from '../../src/integrations/flights-intl/mock/mock-intl-flights.supplier';
import { priceAirFares, type PricingContext, type RuleSnapshot } from '../../src/modules/pricing/engine';
import { outboundRoute } from '../../src/modules/bookings/route-label';

let seq = 0;
const rule = (o: Partial<RuleSnapshot>): RuleSnapshot => ({
  id: `00000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`,
  name: 'r',
  description: null,
  kind: 'MARKUP',
  calc: 'FIXED',
  value: 0,
  minAmount: null,
  maxAmount: null,
  productType: 'FLIGHT',
  supplierCode: null,
  channel: null,
  agencyId: null,
  paxType: null,
  origin: null,
  destination: null,
  validFrom: null,
  validTo: null,
  priority: 0,
  publishedAt: '2026-01-01T00:00:00.000Z',
  ...o,
});
const ctx: PricingContext = { productType: 'FLIGHT', channel: 'B2C', agencyId: null, supplierCode: 'mock-intl-air', origin: 'KTM', destination: 'DXB', at: new Date('2026-06-01T00:00:00Z') };
const fares = [
  { paxType: 'ADULT' as const, count: 2, base: 30_000, taxes: 8_000 },
  { paxType: 'CHILD' as const, count: 1, base: 22_500, taxes: 8_000 },
];

describe('priceAirFares (6.3)', () => {
  it('charges the airline fare and taxes as they are, with no VAT on top', () => {
    const p = priceAirFares(fares, { rules: [], context: ctx });
    expect(p.totals.supplierCost).toBe(38_000 * 2 + 30_500);
    expect(p.totals.sellingPrice).toBe(p.totals.supplierCost);
    expect(p.breakdown.map((b) => [b.paxType, b.count, b.totalPerPax])).toEqual([
      ['ADULT', 2, 38_000],
      ['CHILD', 1, 30_500],
    ]);
  });

  it('commission comes off the base fare only; fees and markup per traveller', () => {
    const p = priceAirFares(fares, {
      rules: [rule({ kind: 'SUPPLIER_COMMISSION', calc: 'PERCENT', value: 5 }), rule({ kind: 'SERVICE_FEE', value: 500 }), rule({ kind: 'MARKUP', value: 300 })],
      context: ctx,
    });
    // Adult: 30000 − 1500 + 8000; child: 22500 − 1125 + 8000.
    expect(p.totals.supplierCost).toBe(36_500 * 2 + 29_375);
    expect(p.totals.serviceFee).toBe(1500);
    expect(p.totals.markup).toBe(900);
    expect(p.totals.sellingPrice).toBe(p.totals.supplierCost + 2400);
  });

  it('a rule scoped to another supplier does not apply; travellers with no count are left out', () => {
    const p = priceAirFares([...fares.slice(0, 1), { ...fares[1], count: 0 }], { rules: [rule({ kind: 'SERVICE_FEE', value: 700, supplierCode: 'buddha-air' })], context: ctx });
    expect(p.totals.serviceFee).toBe(0);
    expect(p.breakdown).toHaveLength(1);
  });

  it('refuses bad fare components', () => {
    expect(() => priceAirFares([{ paxType: 'ADULT', count: 1, base: -1, taxes: 0 }], { rules: [], context: ctx })).toThrow();
  });
});

describe('test international network (6.3)', () => {
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const s = new MockIntlFlightSupplier();

  it('has Nepal’s airports and international hubs', () => {
    expect(MOCK_INTL_AIRPORTS.filter((a) => a.country === 'NP').map((a) => a.code).sort()).toEqual(['BWA', 'KTM', 'PKR']);
    expect(MOCK_INTL_AIRPORTS.length).toBeGreaterThan(20);
  });

  it('gives the same offers for the same search, each with a brand pair and consistent timings', async () => {
    const q = { slices: [{ origin: 'KTM', destination: 'LHR', departureDate: day }], adults: 1, children: 0, cabin: 'ECONOMY' as const };
    const [a, b] = [await s.search(q), await s.search(q)];
    expect(a.offers.map((o) => o.total)).toEqual(b.offers.map((o) => o.total));
    expect(a.offers.length % 2).toBe(0);
    for (const o of a.offers) {
      const segs = o.slices[0].segments;
      expect(segs[0].origin).toBe('KTM');
      expect(segs.at(-1)!.destination).toBe('LHR');
      expect(o.total).toBeCloseTo(o.fares.reduce((n, f) => n + f.base + f.taxes, 0), 2);
      expect(o.offerId.startsWith('mia_')).toBe(true);
    }
  });

  it('prices a business cabin above economy, and children below adults', async () => {
    const q = (cabin: 'ECONOMY' | 'BUSINESS') => s.search({ slices: [{ origin: 'KTM', destination: 'DXB', departureDate: day }], adults: 1, children: 1, cabin });
    const [eco, biz] = [(await q('ECONOMY')).offers[0], (await q('BUSINESS')).offers[0]];
    expect(biz.total).toBeGreaterThan(eco.total);
    const [ad, ch] = [eco.fares.find((f) => f.paxType === 'ADULT')!, eco.fares.find((f) => f.paxType === 'CHILD')!];
    expect(ch.base).toBeLessThan(ad.base);
  });

  it('forgets an offer it did not make', async () => {
    expect((await s.priceOffer('mia_not-an-offer')).status).toBe('GONE');
  });
});

describe('passport masking (6.3)', () => {
  it('masks the passport object, birth dates and names in supplier logs', () => {
    const out = JSON.stringify(maskDeep({ passengers: [{ firstName: 'Ram', dateOfBirth: '1990-04-12', passport: { number: 'PA1234567', country: 'NP', expiry: '2032-01-31' } }] }));
    expect(out).not.toContain('PA1234567');
    expect(out).not.toContain('1990-04-12');
    expect(out).not.toContain('2032-01-31');
  });
});

describe('outbound route label (6.3)', () => {
  it('spans a connection and ignores the return', () => {
    const r = outboundRoute([
      { direction: 'OUTBOUND', origin: 'DXB', destination: 'LHR', segmentIndex: 1 },
      { direction: 'INBOUND', origin: 'LHR', destination: 'KTM', segmentIndex: 0 },
      { direction: 'OUTBOUND', origin: 'KTM', destination: 'DXB', segmentIndex: 0 },
    ]);
    expect(r).toMatchObject({ origin: 'KTM', destination: 'LHR', stops: 1 });
    expect(outboundRoute([{ direction: 'OUTBOUND', origin: 'KTM', destination: 'PKR' }])).toMatchObject({ origin: 'KTM', destination: 'PKR', stops: 0 });
    expect(outboundRoute([])).toBeNull();
  });
});
