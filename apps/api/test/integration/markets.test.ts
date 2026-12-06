/**
 * 7.2 Markets and display currencies: the markets Operations sets up, what the consumer site is told (active
 * markets, display rates), the market a booking records, and the payment methods that follow it.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '../../src/db/client';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;
let ops: Awaited<ReturnType<typeof opsAgent>>;
let support: Awaited<ReturnType<typeof opsAgent>>;

const pub = (headers: Record<string, string> = {}) => ({
  // One browser (cookie jar): bookings are only visible to the browser that made them.
  get: (u: string) => h.agent.get(u).set(headers),
  post: (u: string) => h.agent.post(u).set({ ...H, ...headers }),
});

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'ops@markets.test', 'OPERATIONS_MANAGER');
  support = await opsAgent(h.app, h.db, 'support@markets.test', 'CUSTOMER_SUPPORT');
});
afterAll(async () => h.close());

const market = async (code: string) => (await ops.get('/api/admin/markets')).body.markets.find((m: any) => m.code === code);
const body = (m: any, over: Record<string, unknown> = {}) => {
  const { code: _c, updatedAt, updatedByName: _u, currenciesWithoutRate: _r, ...rest } = m;
  return { ...rest, expectedUpdatedAt: updatedAt, ...over };
};

let seq = 0;
async function book(headers: Record<string, string>) {
  seq++;
  const s = await pub().post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 });
  const r = await pub(headers)
    .post('/api/bookings')
    .set('Idempotency-Key', randomUUID())
    .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: `Sharma${'abcdefghij'[seq]}`, gender: 'MALE', nationality: 'NP' }], contact: { name: 'Ram Sharma', email: `ram${seq}@x.test`, phone: '+91 98765 43210' } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.booking.reference as string;
}

describe('markets', () => {
  it('starts with Nepal in force and the others ready but off', async () => {
    const r = await pub().get('/api/markets');
    expect(r.status).toBe(200);
    expect(r.body.defaultMarket).toBe('NP');
    expect(r.body.markets.map((m: any) => m.code)).toEqual(['NP']);
    expect(r.body.markets[0]).toMatchObject({ isDefault: true, currencies: ['NPR', 'USD'], phoneCode: '+977', legal: { terms: '/terms-and-conditions' } });
    expect(r.body.rates).toEqual([]);

    const all = (await ops.get('/api/admin/markets')).body.markets;
    expect(all.map((m: any) => m.code)).toEqual(['NP', 'IN', 'US', 'GB', 'AU', 'CN']);
    expect(all.find((m: any) => m.code === 'NP').currenciesWithoutRate).toEqual(['USD']);
    expect((await support.get('/api/admin/markets')).status).toBe(403);
  });

  it('shows prices at Finance’s rates in force, without the supplier buffer', async () => {
    const day = 86_400_000;
    await h.db.insert(schema.exchangeRates).values([
      { currency: 'USD', rate: 133.5, bufferPercent: 2, maxAgeDays: 7, source: 'test' },
      { currency: 'INR', rate: 1.6, bufferPercent: 1, maxAgeDays: 7, source: 'test' },
      { currency: 'EUR', rate: 150, bufferPercent: 2, maxAgeDays: 1, source: 'test', effectiveFrom: new Date(Date.now() - 3 * day) },
    ]);
    const rates = (await pub().get('/api/markets')).body.rates;
    expect(rates.find((r: any) => r.currency === 'USD')).toMatchObject({ nprPerUnit: 133.5 });
    expect(rates.find((r: any) => r.currency === 'EUR')).toBeUndefined(); // stale: rupees only
    expect((await market('NP')).currenciesWithoutRate).toEqual([]);
  });

  it('lets Operations set a market up, checked and audited', async () => {
    const india = await market('IN');
    expect((await support.put('/api/admin/markets/IN').send(body(india, { active: true }))).status).toBe(403);
    expect((await ops.put('/api/admin/markets/IN').send(body(india, { currencies: ['XYZ'] }))).status).toBe(400);
    expect((await ops.put('/api/admin/markets/IN').send(body(india, { paymentMethods: ['wallet'] }))).status).toBe(400); // agencies only
    expect((await ops.put('/api/admin/markets/IN').send(body(india, { legal: { ...india.legal, terms: 'https://evil.test' } }))).status).toBe(400);
    expect((await ops.put('/api/admin/markets/IN').send(body(india, { currencies: ['INR', 'INR'] }))).status).toBe(400);

    const r = await ops.put('/api/admin/markets/IN').send(body(india, { active: true, paymentMethods: ['esewa'], legal: { ...india.legal, terms: '/in/terms' } }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.market).toMatchObject({ code: 'IN', active: true, paymentMethods: ['esewa'], legal: { terms: '/in/terms' }, updatedByName: expect.any(String) });
    // An edit from a stale copy is refused.
    expect((await ops.put('/api/admin/markets/IN').send(body(india, { active: false }))).status).toBe(409);

    const [log] = await h.db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'market.update'), eq(schema.auditLogs.entityId, 'IN')));
    expect((log.metadata as any).changes.map((c: any) => c.field).sort()).toEqual(['active', 'legal', 'paymentMethods']);

    const pubList = (await pub().get('/api/markets')).body.markets.map((m: any) => m.code);
    expect(pubList).toEqual(['NP', 'IN']);
  });

  it('keeps exactly one default market, always switched on', async () => {
    const np = await market('NP');
    expect((await ops.put('/api/admin/markets/NP').send(body(np, { active: false }))).status).toBe(400);
    expect((await ops.put('/api/admin/markets/NP').send(body(np, { isDefault: false }))).status).toBe(400);
    const us = await market('US');
    expect((await ops.put('/api/admin/markets/US').send(body(us, { isDefault: true, active: false }))).status).toBe(400);
    expect((await ops.put('/api/admin/markets/US').send(body(us, { isDefault: true, active: true }))).status).toBe(200);
    expect((await pub().get('/api/markets')).body.defaultMarket).toBe('US');
    expect((await market('NP')).isDefault).toBe(false);
    const np2 = await market('NP');
    expect((await ops.put('/api/admin/markets/NP').send(body(np2, { isDefault: true }))).status).toBe(200);
    const us2 = await market('US');
    expect((await ops.put('/api/admin/markets/US').send(body(us2, { active: false }))).status).toBe(200);
    expect((await pub().get('/api/markets')).body.defaultMarket).toBe('NP');
  });

  it('adds new markets, once each', async () => {
    const add = (code: string) =>
      ops.post('/api/admin/markets').send({ code, name: 'Thailand', active: false, isDefault: false, defaultLanguage: 'en', currencies: ['THB', 'NPR'], paymentMethods: null, phoneCode: '+66', phoneExample: '+66 81 234 5678', legal: { terms: '/terms-and-conditions', privacy: '/privacy-policy', refunds: '/refund-policy' } });
    const r = await add('th');
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.market).toMatchObject({ code: 'TH', currenciesWithoutRate: ['THB'] });
    expect((await add('TH')).status).toBe(409);
    expect((await add('THA')).status).toBe(400);
  });
});

describe('the market of a booking', () => {
  it('records the active market the site named, else the default', async () => {
    const marketOf = async (ref: string) => (await h.db.select({ m: schema.bookings.market }).from(schema.bookings).where(eq(schema.bookings.reference, ref)))[0].m;
    expect(await marketOf(await book({ 'X-YatraHyve-Market': 'IN' }))).toBe('IN');
    expect(await marketOf(await book({ 'X-YatraHyve-Market': 'US' }))).toBe('NP'); // switched off
    expect(await marketOf(await book({ 'X-YatraHyve-Market': 'nowhere' }))).toBe('NP');
    expect(await marketOf(await book({}))).toBe('NP');
  });

  it('offers the market’s payment methods and refuses others', async () => {
    const inRef = await book({ 'X-YatraHyve-Market': 'IN' });
    const npRef = await book({ 'X-YatraHyve-Market': 'NP' });
    const methods = async (ref: string) => (await pub().get(`/api/bookings/${ref}/payment-methods`)).body.methods.map((m: any) => m.code);
    expect(await methods(inRef)).toEqual(['esewa']);
    expect(await methods(npRef)).toEqual(expect.arrayContaining(['esewa', 'dev']));
    const refused = await pub().post(`/api/bookings/${inRef}/payments`).send({ gateway: 'dev' });
    expect(refused.status).toBe(503);
    expect(refused.body.error.code).toBe('PAYMENT_GATEWAY_NOT_CONFIGURED');
    expect((await pub().post(`/api/bookings/${npRef}/payments`).send({ gateway: 'dev' })).status).toBe(200);

    // The site's footer lists the visitor's market's methods.
    const meta = async (m: string) => (await pub({ 'X-YatraHyve-Market': m }).get('/api/meta')).body.paymentMethods.map((x: any) => x.code);
    expect(await meta('IN')).toEqual(['esewa']);
    expect(await meta('NP')).toEqual(expect.arrayContaining(['esewa', 'dev']));

    // Operations sees the market on the booking.
    const view = (await ops.get(`/api/admin/bookings/${inRef}`)).body;
    expect(JSON.stringify(view)).toContain('"market":"IN"');
  });
});
