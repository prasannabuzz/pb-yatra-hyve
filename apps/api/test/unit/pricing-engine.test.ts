import { describe, expect, it } from 'vitest';
import { combinePriced, priceFlightOffer, ruleAmount, selectRule, type PricingContext, type RuleSnapshot } from '../../src/modules/pricing/engine';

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

const ctx = (o: Partial<PricingContext> = {}): PricingContext => ({
  productType: 'FLIGHT',
  channel: 'B2C',
  agencyId: null,
  supplierCode: 'buddha-air',
  origin: 'KTM',
  destination: 'PKR',
  at: new Date('2026-06-01T00:00:00Z'),
  ...o,
});

const offer = {
  origin: 'KTM',
  destination: 'PKR',
  fareType: null,
  fares: [
    { paxType: 'ADULT' as const, fareCharge: 4000, surcharge: 2000, psc: 500, taxRegime: null },
    { paxType: 'CHILD' as const, fareCharge: 2000, surcharge: 2000, psc: 500, taxRegime: null },
  ],
};
const price = (rules: RuleSnapshot[], c: Partial<PricingContext> = {}, pax = { adults: 2, children: 1 }) =>
  priceFlightOffer(offer, pax, { gstSectors: [], rules, context: ctx(c) });

describe('pricing engine', () => {
  it('with no rules charges exactly the airline net fare', () => {
    const p = price([]);
    // adult: 6000 + 780 VAT + 500 = 7280; child: 4000 + 520 + 500 = 5020
    expect(p.totals).toEqual({ supplierCost: 7280 * 2 + 5020, markup: 0, serviceFee: 0, discount: 0, sellingPrice: 7280 * 2 + 5020, agencyCommission: 0, platformRevenue: 0 });
    expect(p.lines.map((l) => l.component)).toEqual(['SUPPLIER_COST', 'SUPPLIER_COST']);
  });

  it('adds a fixed service fee per passenger (the old PLATFORM_SERVICE_FEE_NPR behaviour)', () => {
    const p = price([rule({ kind: 'SERVICE_FEE', value: 100 })]);
    expect(p.totals.serviceFee).toBe(300);
    expect(p.totals.sellingPrice).toBe(7280 * 2 + 5020 + 300);
    expect(p.breakdown[0]).toMatchObject({ serviceFee: 100, markup: 0, discount: 0, totalPerPax: 7380 });
  });

  it('passes airline commission on through the Net Fare formula (lowers VAT too)', () => {
    const p = price([rule({ kind: 'SUPPLIER_COMMISSION', value: 100, paxType: 'ADULT' })], {}, { adults: 1, children: 0 });
    // taxable 5900 → VAT 767 → 5900 + 767 + 500
    expect(p.breakdown[0]).toMatchObject({ commission: 100, vat: 767, netFare: 7167 });
    expect(p.totals.supplierCost).toBe(7167);
  });

  it('percentage markup with min/max caps, rounded to paisa', () => {
    expect(ruleAmount(rule({ calc: 'PERCENT', value: 2.5 }), 728_000)).toBe(18_200);
    expect(ruleAmount(rule({ calc: 'PERCENT', value: 2.5, maxAmount: 150 }), 728_000)).toBe(15_000);
    expect(ruleAmount(rule({ calc: 'PERCENT', value: 0.1, minAmount: 50 }), 728_000)).toBe(5_000);
    expect(ruleAmount(rule({ calc: 'PERCENT', value: 1 }), 333)).toBe(3);
  });

  it('never discounts below the supplier cost', () => {
    const p = price([rule({ kind: 'MARKUP', value: 100 }), rule({ kind: 'DISCOUNT', value: 500 })], {}, { adults: 1, children: 0 });
    expect(p.breakdown[0]).toMatchObject({ markup: 100, discount: 100, totalPerPax: 7280 });
    expect(p.totals.platformRevenue).toBe(0);
  });

  it('chooses one rule per kind: priority, then specificity, then latest published', () => {
    const general = rule({ value: 100 });
    const route = rule({ value: 200, origin: 'KTM', destination: 'PKR' });
    const urgent = rule({ value: 50, priority: 10 });
    const c = ctx();
    expect(selectRule([general, route], 'MARKUP', c, 'ADULT')?.id).toBe(route.id);
    expect(selectRule([general, route, urgent], 'MARKUP', c, 'ADULT')?.id).toBe(urgent.id);
    const newer = rule({ value: 300, publishedAt: '2026-05-01T00:00:00.000Z' });
    expect(selectRule([general, newer], 'MARKUP', c, 'ADULT')?.id).toBe(newer.id);
    // Same input, same answer, whatever the order.
    expect(selectRule([newer, general], 'MARKUP', c, 'ADULT')?.id).toBe(newer.id);
  });

  it('respects scope: channel, agency, supplier, passenger type and sale window', () => {
    const b2b = rule({ value: 100, channel: 'B2B' });
    const agency = rule({ value: 200, channel: 'B2B', agencyId: 'a1' });
    const other = rule({ value: 300, supplierCode: 'yeti' });
    const child = rule({ value: 400, paxType: 'CHILD' });
    const window = rule({ value: 500, validFrom: '2026-07-01T00:00:00Z' });
    const all = [b2b, agency, other, child, window];
    expect(selectRule(all, 'MARKUP', ctx(), 'ADULT')).toBeNull();
    expect(selectRule(all, 'MARKUP', ctx(), 'CHILD')?.id).toBe(child.id);
    expect(selectRule(all, 'MARKUP', ctx({ channel: 'B2B', agencyId: 'a2' }), 'ADULT')?.id).toBe(b2b.id);
    expect(selectRule(all, 'MARKUP', ctx({ channel: 'B2B', agencyId: 'a1' }), 'ADULT')?.id).toBe(agency.id);
    expect(selectRule(all, 'MARKUP', ctx({ at: new Date('2026-07-02T00:00:00Z') }), 'ADULT')?.id).toBe(window.id);
  });

  it('agency commission comes out of our margin and never changes the customer price', () => {
    const rules = [rule({ kind: 'MARKUP', value: 300 }), rule({ kind: 'AGENCY_COMMISSION', channel: 'B2B', value: 500 })];
    const b2c = price(rules, {}, { adults: 1, children: 0 });
    const b2b = price(rules, { channel: 'B2B', agencyId: 'a1' }, { adults: 1, children: 0 });
    expect(b2b.totals.sellingPrice).toBe(b2c.totals.sellingPrice);
    expect(b2c.totals.agencyCommission).toBe(0);
    expect(b2b.totals).toMatchObject({ agencyCommission: 300, platformRevenue: 0 });
  });

  it('totals always balance and segments combine', () => {
    const rules = [rule({ kind: 'MARKUP', calc: 'PERCENT', value: 3.3 }), rule({ kind: 'SERVICE_FEE', value: 75.5 }), rule({ kind: 'DISCOUNT', calc: 'PERCENT', value: 1.1 })];
    const one = price(rules);
    const both = combinePriced([one, one]);
    for (const p of [one, both]) {
      const t = p.totals;
      expect(Math.round((t.supplierCost + t.markup + t.serviceFee - t.discount) * 100)).toBe(Math.round(t.sellingPrice * 100));
      const fromBreakdown = p.breakdown.reduce((s, b) => s + Math.round(b.totalPerPax * 100) * b.count, 0);
      expect(fromBreakdown).toBe(Math.round(t.sellingPrice * 100));
    }
    expect(both.totals.sellingPrice).toBe(Math.round(one.totals.sellingPrice * 200) / 100);
    expect(both.lines.length).toBe(one.lines.length);
  });
});

describe('foreign-currency fares', () => {
  it('applies only uncapped percentage rules, never rupee amounts', () => {
    const rules = [rule({ kind: 'MARKUP', calc: 'PERCENT', value: 10 }), rule({ kind: 'SERVICE_FEE', value: 200 }), rule({ kind: 'SUPPLIER_COMMISSION', calc: 'PERCENT', value: 5, minAmount: 100 })];
    const usd = { origin: 'KTM', destination: 'PKR', fareType: null, currency: 'USD', fares: [{ paxType: 'ADULT' as const, fareCharge: 70, surcharge: 18, psc: 5, taxRegime: 'VAT' as const }] };
    const r = priceFlightOffer(usd, { adults: 1, children: 0 }, { gstSectors: [], rules, context: ctx() });
    // net (88 × 1.13) + 5 = 104.44, plus the 10% markup only
    expect(r.totals).toMatchObject({ supplierCost: 104.44, serviceFee: 0, markup: 10.44, sellingPrice: 114.88 });
  });
});
