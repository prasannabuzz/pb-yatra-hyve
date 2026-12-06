/**
 * 7.3 Public booking API: API clients and keys made in the Business portal, the /api/v1 contract over the same
 * booking routes (key, scopes, IP allowlist, rate limit, idempotency, call log), sandbox keys, signed webhooks
 * with retries, and Operations suspending a client.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { runDueJobs } from '../../src/modules/jobs/jobs.service';
import { syncEsimCatalogues } from '../../src/modules/esim/esim.service';
import { resetApiRateLimits } from '../../src/modules/public-api/api-auth';
import { runAsApiClient } from '../../src/core/locale';
import { documentedOperations } from '../../src/modules/public-api/openapi';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
const PASSWORD = `pw-${randomUUID()}`;
const DEP = futureDate(24);

let h: Harness;
let agencyId: string;
let admin: ReturnType<typeof supertest.agent>;
let booker: ReturnType<typeof supertest.agent>;
let ops: Awaited<ReturnType<typeof opsAgent>>;
let support: Awaited<ReturnType<typeof opsAgent>>;

/** A receiver for webhooks that records what it gets and answers with `status`. */
const hook = { status: 200, got: [] as { headers: Record<string, string | string[] | undefined>; body: string }[] };
let server: Server;
let hookUrl: string;

const adult = { paxType: 'ADULT', title: 'Ms', firstName: 'Sita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' };
let seq = 0;
const day = (n: number) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
let passportSeq = 0;
const passport = () => ({ type: 'PASSPORT', number: `PB${String(3_000_000 + ++passportSeq)}`, country: 'NP', expiry: '2032-01-31' });
const bornAged = (age: number, on: string) => {
  const [y, m, d] = on.split('-').map(Number);
  return new Date(Date.UTC(y - age, m - 1, d - 10)).toISOString().slice(0, 10);
};
let tourDepartureId = '';

/** The test suppliers of Step 6: a dollar rate, insurance switched on, the eSIM catalogue and an own tour. */
async function setUpProducts() {
  const setter = await insertStaff(h.db, 'api-fx@x.test', 'FINANCE_MANAGER', PASSWORD);
  await db().insert(schema.exchangeRates).values({ currency: 'USD', rate: 136, bufferPercent: 0, maxAgeDays: 30, source: 'test', effectiveFrom: new Date(Date.now() - 60_000), setBy: setter.id, approvedBy: setter.id });
  const pm = await opsAgent(h.app, h.db, 'api-products@x.test', 'OPERATIONS_MANAGER');
  expect((await pm.put('/api/admin/products/INSURANCE').send({ B2C: true, B2B: true, note: 'Test environment: insurer agency agreement TEST-001' })).status).toBe(200);
  expect((await syncEsimCatalogues(h.ctx))[0]).toMatchObject({ ok: true });
  const pkg = await pm.post('/api/admin/tours/packages').send({
    code: 'API-TREK', slug: 'api-trek', title: 'API trek', category: 'TREK', destination: 'Pokhara', region: 'Annapurna', durationDays: 2, durationHours: '',
    difficulty: 'EASY', summary: 'A short trek for the API test.', operatorKind: 'OWN', operatorName: 'YatraHyve', operatorPhone: '', operatorEmail: '',
    meetingPoint: 'Lakeside, Pokhara', startTime: '07:00', minAge: 0, maxTravellers: 8, itinerary: [{ day: 1, title: 'Start', description: 'Walk in.' }],
    inclusions: ['Permits'], exclusions: ['Insurance'], guideAvailable: false, guidePrice: null, guideNote: null, cancelFreeDays: 7, cancelChargePercent: 40,
  });
  expect(pkg.status, JSON.stringify(pkg.body)).toBe(201);
  const dep = await pm.post(`/api/admin/tours/packages/${pkg.body.package.id}/departures`).send({ departureDate: day(25), startTime: '07:00', capacity: 10, adultPrice: 8000, childPrice: null, note: '' });
  expect(dep.status, JSON.stringify(dep.body)).toBe(201);
  tourDepartureId = dep.body.departure.id;
  expect((await pm.put(`/api/admin/tours/packages/${pkg.body.package.id}/status`).send({ status: 'PUBLISHED' })).status).toBe(200);
}
const contact = () => ({ name: 'Sita Rai', email: `api-${++seq}@example.com`, phone: '9841000077' });

async function signIn(email: string) {
  const a = supertest.agent(h.app);
  expect((await a.post('/api/b2b/auth/login').set(H).send({ email, password: PASSWORD })).status).toBe(200);
  return a;
}

const api = (key: string) => ({
  get: (u: string) => supertest(h.app).get(`/api/v1${u}`).set('Authorization', `Bearer ${key}`),
  post: (u: string, idem?: string) => {
    const r = supertest(h.app).post(`/api/v1${u}`).set('Authorization', `Bearer ${key}`);
    return idem ? r.set('Idempotency-Key', idem) : r;
  },
});

async function newClient(body: Record<string, unknown>) {
  const r = await admin.post('/api/b2b/developers/clients').set(H).send({ name: 'Booking site', environment: 'LIVE', scopes: ['search', 'book', 'pay', 'read', 'cancel'], ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { id: r.body.client.id as string, key: r.body.secret.secret as string };
}

async function bookFlight(key: string) {
  const s = await api(key).post('/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const r = await api(key).post('/flights/bookings', `book-${randomUUID()}`).send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [adult], contact: contact() });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.booking.reference as string;
}

beforeAll(async () => {
  h = await createHarness();
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hook.got.push({ headers: req.headers, body });
      res.statusCode = hook.status;
      res.end('ok');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  hookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hooks`;

  const staff = await insertStaff(h.db, 'api-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD);
  const a = await createAgency({ legalName: 'Api Travels Pvt Ltd', email: 'owner@api.test' }, staff.id);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  agencyId = a.id;
  await createAgencyUser({ agencyId, email: 'owner@api.test', fullName: 'Api Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId, email: 'booker@api.test', fullName: 'Api Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  const t = await requestTopup({ agencyId, amount: 100_000, method: 'BANK_TRANSFER', bankReference: 'API-TEST-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  await decideTopup(t.id, true, (await insertStaff(h.db, 'api-fin@x.test', 'FINANCE_MANAGER', PASSWORD)).id, 'received');
  admin = await signIn('owner@api.test');
  booker = await signIn('booker@api.test');
  ops = await opsAgent(h.app, h.db, 'api-agency-mgr@x.test', 'AGENCY_MANAGER');
  support = await opsAgent(h.app, h.db, 'api-support@x.test', 'CUSTOMER_SUPPORT');
});
// Each test makes its own clients; an agency may have only 10 at a time.
beforeEach(async () => {
  await db().update(schema.apiClients).set({ status: 'REVOKED' }).where(eq(schema.apiClients.agencyId, agencyId));
});
afterAll(async () => {
  server?.close();
  await h.close();
});

describe('API clients in the Business portal', () => {
  it('lets the agency admin make a client and shows its key once, hashed at rest', async () => {
    expect((await booker.get('/api/b2b/developers/clients')).status).toBe(403);
    expect((await admin.post('/api/b2b/developers/clients').set(H).send({ name: 'x', environment: 'LIVE', scopes: [] })).status).toBe(400);
    expect((await admin.post('/api/b2b/developers/clients').set(H).send({ name: 'Site', environment: 'LIVE', scopes: ['search'], ipAllowlist: ['not-an-ip'] })).status).toBe(400);

    const { id, key } = await newClient({ ipAllowlist: ['127.0.0.1', '::1/128'] });
    expect(key).toMatch(/^yh_live_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
    const [k] = await db().select().from(schema.apiKeys).where(eq(schema.apiKeys.clientId, id));
    expect(k.secretHash).toHaveLength(64);
    // The secret is everything after the prefix (it can itself contain '_').
    expect(JSON.stringify(k)).not.toContain(key.slice(k.prefix.length + 1));

    const list = (await admin.get('/api/b2b/developers/clients')).body;
    expect(list.docsUrl).toBe('http://api.test/api/v1/openapi.json');
    const c = list.clients.find((x: any) => x.id === id);
    expect(c).toMatchObject({ status: 'ACTIVE', environment: 'LIVE', ipAllowlist: ['127.0.0.1', '::1/128'], actingUser: { name: 'Api Owner' } });
    expect(JSON.stringify(list)).not.toContain(key);

    const [log] = await db().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'b2b.api.client.create'), eq(schema.auditLogs.entityId, id)));
    expect(log.actorType).toBe('agency');
  });

  it('rotates keys (two at a time) and stops a revoked key', async () => {
    const { id, key } = await newClient({});
    const k2 = await admin.post(`/api/b2b/developers/clients/${id}/keys`).set(H).send({});
    expect(k2.status).toBe(201);
    expect((await admin.post(`/api/b2b/developers/clients/${id}/keys`).set(H).send({})).status).toBe(409);
    expect((await api(k2.body.secret).get('/catalog')).status).toBe(200);
    const first = (await admin.get('/api/b2b/developers/clients')).body.clients.find((c: any) => c.id === id).keys.find((k: any) => k.id !== k2.body.key.id);
    expect((await admin.post(`/api/b2b/developers/clients/${id}/keys/${first.id}/revoke`).set(H).send({})).status).toBe(200);
    expect((await api(key).get('/catalog')).status).toBe(401);
    expect((await api(k2.body.secret).get('/catalog')).status).toBe(200);

    expect((await admin.post(`/api/b2b/developers/clients/${id}/revoke`).set(H).send({})).status).toBe(200);
    expect((await api(k2.body.secret).get('/catalog')).status).toBe(401);
  });
});

describe('/api/v1', () => {
  it('publishes an OpenAPI document covering all eight products', async () => {
    const r = await supertest(h.app).get('/api/v1/openapi.json');
    expect(r.status).toBe(200);
    expect(r.body.openapi).toBe('3.1.0');
    const paths = Object.keys(r.body.paths);
    for (const p of ['/flights/bookings', '/intl-flights/bookings', '/hotels/bookings', '/bus/bookings', '/rentals/bookings', '/esim/bookings', '/tours/bookings', '/insurance/bookings', '/bookings/{ref}/pay', '/bookings/{ref}/cancel', '/bookings/{ref}/eticket.pdf']) {
      expect(paths).toContain(p);
    }
    expect(r.body.paths['/flights/bookings'].post.requestBody.content['application/json'].schema.properties).toHaveProperty('passengers');
    // Every documented route exists (answers something other than the API's 404).
    const { key } = await newClient({ rateLimitPerMinute: 600 });
    for (const op of documentedOperations()) {
      const [method, path] = op.split(' ');
      const url = path.replace(/\{[^}]+\}/g, '00000000-0000-0000-0000-000000000000');
      const res = method === 'GET' ? await api(key).get(url) : await api(key).post(url, `doc-${randomUUID()}`).send({});
      expect(res.body?.error?.message, op).not.toBe('Not found');
    }
  });

  it('needs a valid key', async () => {
    expect((await supertest(h.app).get('/api/v1/catalog')).status).toBe(401);
    expect((await supertest(h.app).get('/api/v1/catalog').set('Authorization', 'Bearer yh_live_00000000_' + 'a'.repeat(43))).status).toBe(401);
    expect((await supertest(h.app).get('/api/v1/nowhere').set('Authorization', 'Bearer nonsense')).status).toBe(401);
    // A portal cookie is not an API key.
    expect((await admin.get('/api/v1/catalog')).status).toBe(401);
  });

  it('books, pays from the wallet, retrieves, gets documents and logs each call', async () => {
    const { id, key } = await newClient({});
    const ref = await bookFlight(key);
    const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    expect(b).toMatchObject({ channel: 'B2B', agencyId, apiClientId: id });
    const [audit] = await db().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'b2b.booking.create'), eq(schema.auditLogs.entityId, b.id)));
    expect((audit.metadata as any).apiClientId).toBe(id);

    // Only the wallet through the API.
    expect((await api(key).post(`/bookings/${ref}/pay`, `pay-${randomUUID()}`).send({ method: 'esewa' })).status).toBe(400);
    const paid = await api(key).post(`/bookings/${ref}/pay`, `pay-${randomUUID()}`).send({ method: 'wallet' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    await waitFor(async () => (await api(key).get(`/bookings/${ref}`)).body.booking.status, (s) => s === 'TICKETED');
    const pdf = await api(key).get(`/bookings/${ref}/eticket.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((await api(key).get('/bookings')).body.items.map((x: any) => x.reference)).toContain(ref);

    const calls = (await admin.get(`/api/b2b/developers/clients/${id}/calls`)).body.items;
    expect(calls.find((c: any) => c.path === '/api/v1/flights/bookings')).toMatchObject({ method: 'POST', status: 201, bookingReference: ref });
    expect(calls.find((c: any) => c.status === 400 && c.path === '/api/v1/bookings/:ref/pay')).toMatchObject({ errorCode: 'VALIDATION_ERROR' });
    expect((await admin.get(`/api/b2b/developers/clients/${id}/calls?failed=true`)).body.items.every((c: any) => c.status >= 400)).toBe(true);
    // A call refused before it reaches a route (no Idempotency-Key) is logged with its own path.
    await api(key).post('/flights/bookings').send({});
    const again = (await admin.get(`/api/b2b/developers/clients/${id}/calls?failed=true`)).body.items;
    expect(again.find((c: any) => c.errorCode === 'VALIDATION_ERROR' && c.method === 'POST' && c.path.endsWith('/flights/bookings')).path).toBe('/api/v1/flights/bookings');
  });

  it('books every product through the same contract', async () => {
    await setUpProducts();
    const { id, key } = await newClient({ rateLimitPerMinute: 600 });
    const ok = async (r: supertest.Test, code = 200) => {
      const res = await r;
      expect(res.status, JSON.stringify(res.body)).toBe(code);
      return res.body;
    };
    const k = () => `p-${randomUUID()}`;
    const v = api(key);
    const refs: Record<string, string> = {};
    refs.FLIGHT = await bookFlight(key);
    // International flight
    const intl = (await ok(v.post('/intl-flights/search').send({ origin: 'KTM', destination: 'DXB', departureDate: day(30), adults: 1 }))).offers[0];
    await ok(v.post(`/intl-flights/offers/${intl.offerId}/price`).send({}));
    const pax = { paxType: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Sharma', gender: 'MALE', nationality: 'NP', dateOfBirth: '1990-04-12', document: passport() };
    refs.INTL = (await ok(v.post('/intl-flights/bookings', k()).send({ offerId: intl.offerId, passengers: [pax], contact: contact() }), 201)).booking.reference;
    // Hotel
    const stay = { destination: 'KTM', checkIn: day(30), checkOut: day(32), rooms: [{ adults: 2, childAges: [] }] };
    const hotel = (await ok(v.post('/hotels/search').send(stay))).hotels[0];
    const rate = (await ok(v.post(`/hotels/${encodeURIComponent(hotel.hotelId)}/rates`).send(stay))).rates.find((r: { refundable: boolean }) => r.refundable);
    await ok(v.post(`/hotels/rates/${rate.offerId}/check`).send({}));
    refs.HOTEL = (await ok(v.post('/hotels/bookings', k()).send({ offerId: rate.offerId, rooms: [{ leadGuest: { title: 'Mr', firstName: 'Ram', lastName: 'Sharma' } }], contact: contact() }), 201)).booking.reference;
    // Bus
    const trip = (await ok(v.get(`/bus/search?origin=KTM&destination=PKR&date=${futureDate(15)}`))).trips[0];
    const seat = (await ok(v.get(`/bus/trips/${trip.tripId}/seats`))).seats.find((x: { status: string; womenOnly: boolean }) => x.status === 'AVAILABLE' && !x.womenOnly);
    await ok(v.post('/bus/quote').send({ tripId: trip.tripId, seatNumbers: [seat.number] }));
    refs.BUS = (
      await ok(
        v.post('/bus/bookings', k()).send({
          tripId: trip.tripId,
          boardingPointId: trip.boardingPoints[0].id,
          droppingPointId: trip.droppingPoints.at(-1).id,
          passengers: [{ seatNumber: seat.number, title: 'Ms', firstName: 'Dolma', lastName: 'Lama', gender: 'FEMALE', age: 40 }],
          contact: contact(),
        }),
        201,
      )
    ).booking.reference;
    // Car with driver
    const car = (await ok(v.post('/rentals/search').send({ kind: 'TRANSFER', pickup: 'KTM-AIRPORT', dropoff: 'PKR-CITY', pickupDate: day(30), pickupTime: '09:00', passengers: 2, bags: 2 }))).offers.find(
      (o: { supplier: string }) => o.supplier === 'mock-rental',
    );
    await ok(v.post(`/rentals/offers/${car.offerId}/check`).send({}));
    refs.RENTAL = (await ok(v.post('/rentals/bookings', k()).send({ offerId: car.offerId, lead: { title: 'Mr', firstName: 'Ram', lastName: 'Sharma' }, pickupAddress: 'Arrivals hall, Tribhuvan International Airport', contact: contact() }), 201)).booking.reference;
    // eSIM
    const pkg = (await ok(v.get('/esim/packages?destination=TH'))).packages[0];
    await ok(v.post('/esim/quote').send({ packageId: pkg.id, quantity: 1 }));
    refs.ESIM = (await ok(v.post('/esim/bookings', k()).send({ packageId: pkg.id, quantity: 1, contact: contact() }), 201)).booking.reference;
    // Tour
    await ok(v.post('/tours/quote').send({ departureId: tourDepartureId, adults: 1, children: 0 }));
    refs.TOUR = (await ok(v.post('/tours/bookings', k()).send({ departureId: tourDepartureId, travellers: [{ type: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Sharma' }], contact: contact() }), 201)).booking.reference;
    // Insurance
    const start = day(20);
    const plan = (await ok(v.post('/insurance/quote').send({ countries: ['TH'], startDate: start, endDate: day(30), ages: [34] }))).plans.find((x: { tier: string }) => x.tier === 'STANDARD');
    await ok(v.post(`/insurance/offers/${plan.offerId}/price`).send({ options: [] }));
    const traveller = { title: 'Mr', firstName: 'Ram', lastName: 'Sharma', dateOfBirth: bornAged(34, start), nationality: 'NP', document: passport() };
    refs.INSURANCE = (await ok(v.post('/insurance/bookings', k()).send({ offerId: plan.offerId, options: [], travellers: [traveller], declaration: true, contact: contact() }), 201)).booking.reference;

    for (const [p, ref] of Object.entries(refs)) {
      const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
      expect(b, p).toMatchObject({ apiClientId: id, agencyId, channel: 'B2B' });
      // Each is paid from the wallet and its document can be fetched once issued.
      const paid = await v.post(`/bookings/${ref}/pay`, k()).send({ method: 'wallet' });
      expect(paid.status, `${p} pay: ${JSON.stringify(paid.body)}`).toBe(200);
    }
    expect(Object.keys(refs).sort()).toEqual(['BUS', 'ESIM', 'FLIGHT', 'HOTEL', 'INSURANCE', 'INTL', 'RENTAL', 'TOUR']);
  });

  it('replays a retried write and refuses a key reused for something else', async () => {
    const { key } = await newClient({});
    expect((await api(key).post('/flights/bookings').send({})).status).toBe(400); // no Idempotency-Key
    const s = await api(key).post('/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    const body = { outboundOfferId: s.body.outbound[0].offerId, passengers: [adult], contact: contact() };
    const k = `idem-${randomUUID()}`;
    const a = await api(key).post('/flights/bookings', k).send(body);
    const b = await api(key).post('/flights/bookings', k).send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body.booking.reference).toBe(a.body.booking.reference);
    const c = await api(key).post('/flights/bookings', k).send({ ...body, contact: contact() });
    expect(c.status).toBe(422);
    expect(c.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    // Another client's same key is its own.
    const other = await newClient({});
    const s2 = await api(other.key).post('/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    const d = await api(other.key).post('/flights/bookings', k).send({ ...body, outboundOfferId: s2.body.outbound[0].offerId, contact: contact() });
    expect(d.status).toBe(201);
    expect(d.body.booking.reference).not.toBe(a.body.booking.reference);
  });

  it('keeps a client to its scopes, its IP addresses and its rate limit', async () => {
    const searchOnly = await newClient({ scopes: ['search'] });
    expect((await api(searchOnly.key).post('/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 })).status).toBe(200);
    const denied = await api(searchOnly.key).post('/flights/bookings', `s-${randomUUID()}`).send({});
    expect(denied.status).toBe(403);
    expect((await api(searchOnly.key).get('/bookings')).status).toBe(403);

    const elsewhere = await newClient({ ipAllowlist: ['203.0.113.0/24'] });
    expect((await api(elsewhere.key).get('/catalog')).status).toBe(403);

    resetApiRateLimits();
    const slow = await newClient({ rateLimitPerMinute: 2 });
    expect((await api(slow.key).get('/catalog')).status).toBe(200);
    expect((await api(slow.key).get('/catalog')).status).toBe(200);
    const r = await api(slow.key).get('/catalog');
    expect(r.status).toBe(429);
    expect(r.headers['ratelimit-limit']).toBe('2');

  });
});

describe('sandbox keys', () => {
  it('reach only test suppliers and see only sandbox bookings', async () => {
    const live = await newClient({});
    const liveRef = await bookFlight(live.key);
    const sb = await newClient({ environment: 'SANDBOX' });
    expect(sb.key).toMatch(/^yh_test_/);
    // The airline here is the test stub, so a sandbox key can book it.
    const sbRef = await bookFlight(sb.key);
    expect((await api(sb.key).get(`/bookings/${liveRef}`)).status).toBe(404);
    expect((await api(sb.key).get('/bookings')).body.items.map((x: any) => x.reference)).toEqual([sbRef]);
    // Tours are YatraHyve's own live inventory, with no test supplier: hidden from a sandbox key.
    const sandbox = { id: sb.id, agencyId, sandbox: true };
    expect(runAsApiClient(sandbox, () => h.ctx.tours.configured().map((t) => t.code))).toEqual([]);
    expect(runAsApiClient(sandbox, () => h.ctx.airlines.configured().map((t) => t.code))).toEqual(['buddha-air']);
    expect(h.ctx.tours.configured().map((t) => t.code)).toEqual(['yatrahyve-tours']);
    expect(() => runAsApiClient(sandbox, () => h.ctx.tours.get('yatrahyve-tours'))).toThrow(/test suppliers/);
    const r = await api(sb.key).get('/catalog');
    expect(r.headers['yatrahyve-environment']).toBe('sandbox');
  });
});

describe('webhooks', () => {
  it('signs booking events, retries failures and can be sent again', async () => {
    const { id, key } = await newClient({});
    expect((await admin.post(`/api/b2b/developers/clients/${id}/webhooks`).set(H).send({ url: 'ftp://x.test', events: ['booking.confirmed'] })).status).toBe(400);
    const w = await admin.post(`/api/b2b/developers/clients/${id}/webhooks`).set(H).send({ url: hookUrl, events: ['booking.confirmed', 'booking.cancelled'] });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    const secret = w.body.secret as string;
    expect(secret).toMatch(/^whsec_/);
    const [row] = await db().select().from(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.id, w.body.webhook.id));
    expect(row.secretEncrypted).not.toContain(secret);

    // Confirmed: paid from the wallet and ticketed.
    hook.got = [];
    const ref = await bookFlight(key);
    await api(key).post(`/bookings/${ref}/pay`, `pay-${randomUUID()}`).send({ method: 'wallet' });
    const got = await waitFor(async () => hook.got, (g) => g.some((x) => JSON.parse(x.body).type === 'booking.confirmed'));
    const ev = got.find((x) => JSON.parse(x.body).type === 'booking.confirmed')!;
    const payload = JSON.parse(ev.body);
    expect(payload.data.booking).toMatchObject({ reference: ref, status: 'TICKETED', product: 'FLIGHT' });
    expect(ev.headers['yatrahyve-event']).toBe('booking.confirmed');
    expect(ev.headers['yatrahyve-event-id']).toBe(payload.id);
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(ev.headers['yatrahyve-signature']))!;
    expect(v1).toBe(createHmac('sha256', secret).update(`${t}.${ev.body}`).digest('hex'));

    // Cancelled, but the receiver is down: the delivery waits for a retry.
    hook.status = 500;
    hook.got = [];
    const ref2 = await bookFlight(key);
    expect((await api(key).post(`/bookings/${ref2}/cancel`, `c-${randomUUID()}`).send({ reason: 'Not needed' })).status).toBe(200);
    const pending = await waitFor(
      async () => (await admin.get(`/api/b2b/developers/clients/${id}/deliveries`)).body.items.find((d: any) => d.bookingReference === ref2),
      (d) => d?.attempts === 1,
    );
    expect(pending).toMatchObject({ eventType: 'booking.cancelled', status: 'PENDING', lastStatusCode: 500 });
    hook.status = 200;
    await db().update(schema.jobs).set({ runAt: new Date() }).where(eq(schema.jobs.kind, 'webhook.deliver'));
    await runDueJobs(h.ctx);
    const done = (await admin.get(`/api/b2b/developers/clients/${id}/deliveries`)).body.items.find((d: any) => d.bookingReference === ref2);
    expect(done).toMatchObject({ status: 'DELIVERED', attempts: 2 });

    // Sent again on request, and a ping to test the endpoint.
    expect((await admin.post(`/api/b2b/developers/clients/${id}/deliveries/${done.id}/retry`).set(H).send({})).status).toBe(202);
    expect((await admin.post(`/api/b2b/developers/clients/${id}/webhooks/${w.body.webhook.id}/test`).set(H).send({})).status).toBe(202);
    await waitFor(async () => hook.got.map((g) => JSON.parse(g.body).type), (types) => types.includes('ping') && types.filter((x) => x === 'booking.cancelled').length >= 2);

    // Events nobody asked for, and bookings made in the portal, send nothing.
    const before = (await admin.get(`/api/b2b/developers/clients/${id}/deliveries`)).body.total;
    const s = await booker.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    const portal = await booker.post('/api/b2b/flights/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [adult], contact: contact() });
    await booker.post(`/api/b2b/bookings/${portal.body.booking.reference}/cancel`).set(H).send({});
    expect((await admin.get(`/api/b2b/developers/clients/${id}/deliveries`)).body.total).toBe(before);
  });
});

describe('Operations', () => {
  it('lists clients and suspends one, audited', async () => {
    const { id, key } = await newClient({ name: 'Suspend me' });
    const list = (await ops.get('/api/admin/api-clients?q=Api%20Travels')).body.clients;
    expect(list.find((c: any) => c.id === id)).toMatchObject({ agency: { id: agencyId }, status: 'ACTIVE' });
    expect((await support.post(`/api/admin/api-clients/${id}/suspend`).send({ reason: 'Too many failed bookings' })).status).toBe(403);
    expect((await ops.post(`/api/admin/api-clients/${id}/suspend`).send({ reason: 'x' })).status).toBe(400);
    expect((await ops.post(`/api/admin/api-clients/${id}/suspend`).send({ reason: 'Too many failed bookings' })).status).toBe(200);
    const r = await api(key).get('/catalog');
    expect(r.status).toBe(403);
    expect(r.body.error.message).toContain('suspended');
    expect((await admin.get('/api/b2b/developers/clients')).body.clients.find((c: any) => c.id === id)).toMatchObject({ status: 'SUSPENDED', suspendedReason: 'Too many failed bookings' });
    expect((await ops.get(`/api/admin/api-clients/${id}/calls`)).body.items[0]).toMatchObject({ status: 403 });
    expect((await ops.post(`/api/admin/api-clients/${id}/reinstate`).send({})).status).toBe(200);
    expect((await api(key).get('/catalog')).status).toBe(200);
    const [log] = await db().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'api_client.suspend'), eq(schema.auditLogs.entityId, id)));
    expect((log.metadata as any).reason).toBe('Too many failed bookings');
  });
});
