import { describe, expect, it } from 'vitest';
import { DEFAULT_LEGAL, MARKET_SEEDS, formatApprox, fromNpr, isMarketCurrency, legalRewrites } from '@yatrahyve/shared';

describe('display currencies (7.2)', () => {
  it('converts rupees at the display rate and rounds an estimate sensibly', () => {
    expect(fromNpr(13_350, 133.5)).toBe(100);
    expect(formatApprox(fromNpr(13_350, 133.5), 'USD')).toBe('USD 100');
    expect(formatApprox(1234.56, 'USD')).toBe('USD 1,235');
    expect(formatApprox(12.345, 'EUR')).toBe('EUR 12.35');
    expect(formatApprox(500, 'INR', 'en-IN')).toBe('INR 500');
  });

  it('knows which currencies a market may list', () => {
    expect(isMarketCurrency('NPR')).toBe(true);
    expect(isMarketCurrency('USD')).toBe(true);
    expect(isMarketCurrency('XYZ')).toBe(false);
  });

  it('rewrites the footer’s legal links to a market’s own pages', () => {
    const r = legalRewrites({ ...DEFAULT_LEGAL, terms: '/in/terms' });
    expect(r['/terms-and-conditions']).toBe('/in/terms');
    expect(r['/privacy-policy']).toBe('/privacy-policy');
  });

  it('seeds exactly one default market, switched on', () => {
    const d = MARKET_SEEDS.filter((m) => m.isDefault);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ code: 'NP', active: true });
    for (const m of MARKET_SEEDS) expect(m.currencies.every(isMarketCurrency), m.code).toBe(true);
  });
});
