import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/db/client';
import { ensureSampleExchangeRate, quotingRate } from '../../src/modules/finance/exchange-rates.service';
import { createHarness, type Harness } from '../support/harness';

const DAY = 86_400_000;
let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('development sample exchange rate', () => {
  it('is added when missing or stale, never in production, and never over Finance’s rate', async () => {
    const dev = { NODE_ENV: 'development' as const };
    expect(await ensureSampleExchangeRate({ NODE_ENV: 'production' })).toBe(false);
    expect(await ensureSampleExchangeRate(dev)).toBe(true);
    expect((await quotingRate('USD')).row.source).toContain('Sample');
    expect(await ensureSampleExchangeRate(dev)).toBe(false);

    const later = new Date(Date.now() + 40 * DAY);
    expect(await ensureSampleExchangeRate(dev, db(), later)).toBe(true);

    await db().insert(schema.exchangeRates).values({ currency: 'USD', rate: 150, bufferPercent: 0, maxAgeDays: 1, source: 'NRB', effectiveFrom: new Date(later.getTime() + DAY) });
    expect(await ensureSampleExchangeRate(dev, db(), new Date(later.getTime() + 10 * DAY))).toBe(false);
  });
});
