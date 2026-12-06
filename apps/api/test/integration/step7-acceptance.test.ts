import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import supertest from 'supertest';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgencyAnalytics, FunnelReport, MarginsReport, PricedOffer, SalesReport, TripView } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup, runLedgerCheck } from '../../src/modules/ledger/ledger.service';
import { runDueReports } from '../../src/modules/analytics/saved-reports.service';
import { nptToday } from '../../src/modules/reports/reports.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * Step 7 acceptance (7.9): every Step 7 capability end to end over HTTP, in one story around one agency network.
 *
 * Himalaya Network (P) is a top-level agency in a two-level group. It has a sub-agent (A), its own storefront, an
 * API client with webhooks and a distribution agreement for YatraHyve's own tours. Makalu Travels (Q) is another
 * agency, and Annapurna Hydro (C) a company account with an approval chain. Along the way: a booking in Nepali, a
 * market with its own payment methods, the funnel and margins in Analytics with a scheduled report, isolation
 * between every party, and the books.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `pw-${randomUUID()}`;
const HOST = 'himalaya.localhost';
const DEVANAGARI = /[ऀ-ॿ]/;
const B2B_MARKUP = 300;
const COMMISSION = 150;
const STORE_MARKUP = 500;
const BRANCH_MARKUP = 250;
const day = (n: number) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const visitId = () => randomUUID().replace(/-/g, '');
const key = () => ({ 'Idempotency-Key': randomUUID() });

type Agent = ReturnType<typeof supertest.agent>;
type Ops = Awaited<ReturnType<typeof opsAgent>>;
let h: Harness;
let staffId: string;
let finId: string;
let opsA: Ops; // Operations Manager: markets, storefront review, distribution (maker), analytics
let opsB: Ops; // Agency Manager: distribution (checker)
let superAdmin: Ops; // agency groups
let pId: string;
let qId: string;
let cId: string;
let aId: string;
let pOwner: Agent;
let pBooker: Agent;
let qOwner: Agent;
let aOwner: Agent;
let cAdmin: Agent;
let cBooker: Agent;
let cAp1: Agent;
let cAp2: Agent;
const cIds = { ap1: '', ap2: '', booker: '' };
let tourDepartureId = '';

/** References made in this run, by who made them. */
const refs = { webNe: '', webIn: '', subA: '', apiP: '', apiCancelled: '', distP: '', store: '', corpIn: '', corpOut: '', corpDeclined: '', portalP: '', portalQ: '' };
let apiKeyP = '';
let apiClientP = '';
let apiKeyQ = '';
let storeVisitor: Agent;

/** Webhook receiver for P's API client. */
const hook = { got: [] as { headers: Record<string, string | string[] | undefined>; body: string }[] };
let server: Server;
let hookUrl = '';
let webhookSecret = '';

let nameSeq = 0;
const NAMES = ['Sita', 'Gita', 'Mina', 'Rita', 'Tika', 'Nima', 'Puja', 'Asha', 'Kopila', 'Sarita', 'Bimala', 'Laxmi', 'Durga', 'Kamala', 'Sabina', 'Anita'];
const adult = () => ({ paxType: 'ADULT', title: 'Ms', firstName: NAMES[nameSeq++ % NAMES.length], lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' });
const contact = (tag: string) => ({ name: 'Sita Rai', email: `acc7-${tag}-${randomUUID().slice(0, 6)}@example.com`, phone: '9841000000' });
const cheapest = (offers: PricedOffer[]) => [...offers].sort((x, y) => x.totalAmount - y.totalAmount)[0];
const flightSearch = (date: string) => ({ origin: 'KTM', destination: 'PKR', departureDate: date, tripType: 'ONE_WAY', adults: 1, children: 0 });

async function signIn(email: string, password = PW) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return a;
}
async function approved(name: string, email: string, accountType?: 'AGENCY' | 'CORPORATE') {
  const x = await createAgency({ legalName: name, email, phone: '014000000', accountType }, staffId);
  await changeAgencyStatus(x.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(x.id, 'APPROVED', staffId, 'KYC');
  const t = await requestTopup({ agencyId: x.id, amount: 500_000, method: 'BANK_TRANSFER', bankReference: `ACC7-${randomUUID().slice(0, 8)}`, depositedAt: null, note: null, by: { staffId } });
  await decideTopup(t.id, true, finId, 'received');
  return x.id;
}
const bookingRow = async (ref: string) => (await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref)))[0];
const walletOf = async (a: Agent) => (await a.get('/api/b2b/wallet')).body.wallet.balance as number;

/** A customer's browser on a site: a storefront's host, or YatraHyve's own (null). */
const site = (a: Agent, host: string | null, extra: Record<string, string> = {}) => ({
  get: (u: string) => (host ? a.get(u).set('Host', host) : a.get(u)).set(extra),
  post: (u: string) => (host ? a.post(u).set('Host', host) : a.post(u)).set(H).set(extra),
});

/** Search, book and pay a domestic flight on a consumer site with the test gateway, as the site's browser would. */
async function customerFlight(a: Agent, host: string | null, extra: Record<string, string>, date: string, tag: string) {
  const s = site(a, host, extra);
  const r = await s.post('/api/flights/search').send(flightSearch(date));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const offer = cheapest(r.body.outbound);
  if (extra['X-YatraHyve-Visit']) expect((await s.post('/api/analytics/offer').send({ product: 'FLIGHT', route: 'KTM-PKR' })).status).toBe(204);
  const c = await s.post('/api/bookings').set(key()).send({ outboundOfferId: offer.offerId, passengers: [adult()], contact: contact(tag) });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  return { offer, booking: c.body.booking as { reference: string; totalAmount: number } };
}
async function payDev(a: Agent, host: string | null, extra: Record<string, string>, ref: string) {
  const s = site(a, host, extra);
  const init = await s.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const mref = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  await a.post(`/api/payments/dev/checkout/${mref}`).type('form').send({ outcome: 'SUCCESS' });
  await a.get(`/api/payments/callback/dev/${mref}`);
  await s.post(`/api/bookings/${ref}/payments/verify`).send({});
  await waitFor(async () => (await s.get(`/api/bookings/${ref}`)).body.booking?.status, (x) => x === 'TICKETED');
}
/** Book a domestic flight in the Business portal and pay it from the wallet. */
async function portalFlight(a: Agent, date: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const s = await a.post('/api/b2b/flights/search').set(H).set(headers).send(flightSearch(date));
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const offer = cheapest(s.body.outbound);
  const r = await a.post('/api/b2b/flights/bookings').set(H).set(headers).set(key()).send({ outboundOfferId: offer.offerId, passengers: [adult()], contact: contact('portal'), ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { offer, ref: r.body.booking.reference as string, body: r.body };
}
async function payWallet(a: Agent, ref: string, headers: Record<string, string> = {}) {
  const pay = await a.post(`/api/b2b/bookings/${ref}/pay`).set(H).set(headers).send({ method: 'wallet' });
  expect(pay.status, JSON.stringify(pay.body)).toBe(200);
  await waitFor(async () => (await a.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (x) => x === 'TICKETED');
}
const v1 = (k: string) => ({
  get: (u: string) => supertest(h.app).get(`/api/v1${u}`).set('Authorization', `Bearer ${k}`),
  post: (u: string) => supertest(h.app).post(`/api/v1${u}`).set('Authorization', `Bearer ${k}`).set(key()),
});

beforeAll(async () => {
  h = await createHarness();
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hook.got.push({ headers: req.headers, body });
      res.end('ok');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  hookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hooks`;

  staffId = (await insertStaff(h.db, 'acc7-staff@x.test', 'OPERATIONS_MANAGER', PW)).id;
  finId = (await insertStaff(h.db, 'acc7-fin@x.test', 'FINANCE_MANAGER', PW)).id;
  opsA = await opsAgent(h.app, h.db, 'analyst@yatrahyve.test', 'OPERATIONS_MANAGER');
  opsB = await opsAgent(h.app, h.db, 'acc7-agencies@x.test', 'AGENCY_MANAGER');
  superAdmin = await opsAgent(h.app, h.db, 'acc7-admin@x.test', 'SUPER_ADMIN');

  pId = await approved('Himalaya Network Pvt Ltd', 'owner@himalaya.test');
  await createAgencyUser({ agencyId: pId, email: 'owner@himalaya.test', fullName: 'Himalaya Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId: pId, email: 'booker@himalaya.test', fullName: 'Himalaya Booker', password: PW, roleCodes: ['AGENCY_BOOKER'] });
  qId = await approved('Makalu Travels Pvt Ltd', 'owner@makalu7.test');
  await createAgencyUser({ agencyId: qId, email: 'owner@makalu7.test', fullName: 'Makalu Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  cId = await approved('Annapurna Hydro Pvt Ltd', 'finance@hydro.test', 'CORPORATE');
  await createAgencyUser({ agencyId: cId, email: 'travel@hydro.test', fullName: 'Tara Travel Manager', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  cIds.booker = (await createAgencyUser({ agencyId: cId, email: 'booker@hydro.test', fullName: 'Bina Booker', password: PW, roleCodes: ['AGENCY_BOOKER'] })).id;
  cIds.ap1 = (await createAgencyUser({ agencyId: cId, email: 'head@hydro.test', fullName: 'Hari Head', password: PW, roleCodes: ['TRAVEL_APPROVER'] })).id;
  cIds.ap2 = (await createAgencyUser({ agencyId: cId, email: 'cfo@hydro.test', fullName: 'Chandra CFO', password: PW, roleCodes: ['TRAVEL_APPROVER'] })).id;

  await db().insert(schema.pricingRules).values([
    { name: 'B2B markup FLIGHT', kind: 'MARKUP', calc: 'FIXED', value: B2B_MARKUP, productType: 'FLIGHT', channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
    { name: 'Himalaya commission FLIGHT', kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: COMMISSION, productType: 'FLIGHT', channel: 'B2B', agencyId: pId, status: 'ACTIVE', publishedAt: new Date() },
  ]);

  // YatraHyve's own tour, for distribution.
  const pkg = await opsA.post('/api/admin/tours/packages').send({
    code: 'ACC7-TREK', slug: 'acc7-trek', title: 'Acceptance trek', category: 'TREK', destination: 'Pokhara', region: 'Annapurna', durationDays: 2, durationHours: '',
    difficulty: 'EASY', summary: 'A short trek for the Step 7 acceptance test.', operatorKind: 'OWN', operatorName: 'YatraHyve', operatorPhone: '', operatorEmail: '',
    meetingPoint: 'Lakeside, Pokhara', startTime: '07:00', minAge: 0, maxTravellers: 8, itinerary: [{ day: 1, title: 'Start', description: 'Walk in.' }],
    inclusions: ['Permits'], exclusions: ['Insurance'], guideAvailable: false, guidePrice: null, guideNote: null, cancelFreeDays: 7, cancelChargePercent: 40,
  });
  expect(pkg.status, JSON.stringify(pkg.body)).toBe(201);
  const dep = await opsA.post(`/api/admin/tours/packages/${pkg.body.package.id}/departures`).send({ departureDate: day(40), startTime: '07:00', capacity: 8, adultPrice: 10_000, childPrice: null, note: '' });
  expect(dep.status, JSON.stringify(dep.body)).toBe(201);
  tourDepartureId = dep.body.departure.id;
  expect((await opsA.put(`/api/admin/tours/packages/${pkg.body.package.id}/status`).send({ status: 'PUBLISHED' })).status).toBe(200);

  pOwner = await signIn('owner@himalaya.test');
  pBooker = await signIn('booker@himalaya.test');
  qOwner = await signIn('owner@makalu7.test');
  cAdmin = await signIn('travel@hydro.test');
  cBooker = await signIn('booker@hydro.test');
  cAp1 = await signIn('head@hydro.test');
  cAp2 = await signIn('cfo@hydro.test');
});
afterAll(async () => {
  server?.close();
  await h.close();
});

describe('Step 7 acceptance', () => {
  it('7.1 languages: a customer books in Nepali and is written to in Nepali; an agency user keeps their own language', async () => {
    const v = { 'X-YatraHyve-Lang': 'ne', 'X-YatraHyve-Visit': visitId() };
    const browser = supertest.agent(h.app);
    const { booking } = await customerFlight(browser, null, v, day(20), 'ne');
    refs.webNe = booking.reference;
    expect((await bookingRow(refs.webNe)).locale).toBe('ne');
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(refs.webNe)), (m) => !!m);
    expect(mail!.subject).toMatch(DEVANAGARI);
    // Errors are translated only when the site asks for Nepali.
    const bad = await site(browser, null, { 'X-YatraHyve-Lang': 'ne' }).post('/api/flights/search').send({});
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(DEVANAGARI);
    await payDev(browser, null, v, refs.webNe);

    const set = await pOwner.put('/api/b2b/auth/me/language').set(H).send({ language: 'ne' });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect((await pOwner.get('/api/b2b/auth/me')).body.user.language).toBe('ne');
    expect((await pOwner.put('/api/b2b/auth/me/language').set(H).send({ language: 'en' })).body.user.language).toBe('en');
  });

  it('7.2 markets: Finance’s rate is shown, and a booking from India records its market and offers only its methods', async () => {
    await db().insert(schema.exchangeRates).values({ currency: 'USD', rate: 136, bufferPercent: 2, maxAgeDays: 30, source: 'test', effectiveFrom: new Date(Date.now() - 60_000), setBy: finId, approvedBy: finId });
    const india = (await opsA.get('/api/admin/markets')).body.markets.find((m: { code: string }) => m.code === 'IN');
    const { code: _c, updatedAt, updatedByName: _u, currenciesWithoutRate: _r, ...rest } = india;
    const put = await opsA.put('/api/admin/markets/IN').send({ ...rest, expectedUpdatedAt: updatedAt, active: true, paymentMethods: ['esewa'] });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const pub = (await supertest(h.app).get('/api/markets')).body;
    expect(pub.markets.map((m: { code: string }) => m.code)).toEqual(['NP', 'IN']);
    expect(pub.rates.find((r: { currency: string }) => r.currency === 'USD')).toMatchObject({ nprPerUnit: 136 });

    const browser = supertest.agent(h.app);
    const { booking } = await customerFlight(browser, null, { 'X-YatraHyve-Market': 'IN' }, day(21), 'in');
    refs.webIn = booking.reference;
    expect((await bookingRow(refs.webIn)).market).toBe('IN');
    expect((await browser.get(`/api/bookings/${refs.webIn}/payment-methods`)).body.methods.map((m: { code: string }) => m.code)).toEqual(['esewa']);
    expect((await site(browser, null).post(`/api/bookings/${refs.webIn}/payments`).send({ gateway: 'dev' })).status).toBe(503);
  });

  it('7.5 hierarchies: a two-level group, a sub-agent selling with the parent’s branch markup, and the branch report', async () => {
    const g = await superAdmin.post('/api/admin/agency-groups').send({ code: 'acc7', name: 'Acceptance networks', maxDepth: 2 });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    expect((await superAdmin.put(`/api/admin/agencies/${pId}/group`).send({ groupId: g.body.group.id })).status).toBe(200);

    const sub = await pOwner.post('/api/b2b/subagents').set(H).send({ legalName: 'Fishtail Travels Pvt Ltd', email: 'office@fishtail7.test', phone: '9841000000', user: { fullName: 'Fishtail Owner', email: 'owner@fishtail7.test' } });
    expect(sub.status, JSON.stringify(sub.body)).toBe(201);
    aId = sub.body.subAgent.id;
    aOwner = await signIn('owner@fishtail7.test', sub.body.temporaryPassword);
    const allow = await pOwner.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ allowedPermissions: ['b2b.booking.view', 'b2b.booking.create', 'b2b.wallet.view', 'b2b.report.view', 'b2b.markup.manage', 'b2b.subagent.manage'] });
    expect(allow.status, JSON.stringify(allow.body)).toBe(200);
    // A may now have sub-agents of its own (level 2), which may not.
    const b = await aOwner.post('/api/b2b/subagents').set(H).send({ legalName: 'Machhapuchhre Travels Pvt Ltd', email: 'office@machha7.test', phone: '9841000000', user: { fullName: 'Machha Owner', email: 'owner@machha7.test' } });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const bOwner = await signIn('owner@machha7.test', b.body.temporaryPassword);
    expect((await bOwner.get('/api/b2b/auth/me')).body.user.permissions).not.toContain('b2b.subagent.manage');

    // P's markup for its branch's sales; P's float for A.
    expect((await pOwner.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: BRANCH_MARKUP, appliesTo: 'BRANCH' })).status).toBe(201);
    expect((await pOwner.post(`/api/b2b/subagents/${aId}/transfers`).set(H).set(key()).send({ direction: 'ALLOCATE', amount: 30_000, note: 'float' })).status).toBe(201);
    const { offer, ref } = await portalFlight(aOwner, day(22));
    expect(offer.agencyMarkup).toBe(BRANCH_MARKUP);
    await payWallet(aOwner, ref);
    refs.subA = ref;
    expect(await bookingRow(ref)).toMatchObject({ agencyId: aId, agencyMarkupTotal: BRANCH_MARKUP });

    const branch = (await pOwner.get(`/api/b2b/branch?from=${nptToday()}&to=${nptToday()}`)).body;
    const rowA = branch.rows.find((x: { id: string }) => x.id === aId);
    expect(rowA, JSON.stringify(branch)).toBeDefined();
    expect(rowA.performance.ticketed).toBeGreaterThanOrEqual(1);
    expect((await aOwner.get('/api/b2b/branch')).body.rows.map((x: { id: string }) => x.id)).not.toContain(pId);
  });

  it('7.3 public API: a client books and pays over /api/v1, logged, with signed webhooks for confirmed and cancelled', async () => {
    const c = await pOwner.post('/api/b2b/developers/clients').set(H).send({ name: 'Himalaya site', environment: 'LIVE', scopes: ['search', 'book', 'pay', 'read', 'cancel'] });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    apiClientP = c.body.client.id;
    apiKeyP = c.body.secret.secret;
    const w = await pOwner.post(`/api/b2b/developers/clients/${apiClientP}/webhooks`).set(H).send({ url: hookUrl, events: ['booking.confirmed', 'booking.cancelled'] });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    webhookSecret = w.body.secret;

    const api = v1(apiKeyP);
    const book = async (date: string) => {
      const s = await api.post('/flights/search').send(flightSearch(date));
      expect(s.status, JSON.stringify(s.body)).toBe(200);
      const r = await api.post('/flights/bookings').send({ outboundOfferId: cheapest(s.body.outbound).offerId, passengers: [adult()], contact: contact('api') });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.booking.reference as string;
    };
    refs.apiP = await book(day(23));
    expect(await bookingRow(refs.apiP)).toMatchObject({ channel: 'B2B', agencyId: pId, apiClientId: apiClientP });
    expect((await api.post(`/bookings/${refs.apiP}/pay`).send({ method: 'wallet' })).status).toBe(200);
    await waitFor(async () => (await api.get(`/bookings/${refs.apiP}`)).body.booking.status, (s) => s === 'TICKETED');
    expect((await api.get(`/bookings/${refs.apiP}/eticket.pdf`)).headers['content-type']).toContain('application/pdf');

    const confirmed = await waitFor(async () => hook.got.find((x) => JSON.parse(x.body).type === 'booking.confirmed'), (x) => !!x);
    const [, t, sig] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(confirmed!.headers['yatrahyve-signature']))!;
    expect(sig).toBe(createHmac('sha256', webhookSecret).update(`${t}.${confirmed!.body}`).digest('hex'));
    expect(JSON.parse(confirmed!.body).data.booking).toMatchObject({ reference: refs.apiP, status: 'TICKETED' });

    refs.apiCancelled = await book(day(24));
    expect((await api.post(`/bookings/${refs.apiCancelled}/cancel`).send({ reason: 'Not needed' })).status).toBe(200);
    await waitFor(async () => hook.got.map((x) => JSON.parse(x.body)), (evs) => evs.some((e) => e.type === 'booking.cancelled' && e.data.booking.reference === refs.apiCancelled));
    const calls = (await pOwner.get(`/api/b2b/developers/clients/${apiClientP}/calls`)).body.items;
    expect(calls.find((x: { path: string; status: number }) => x.path === '/api/v1/flights/bookings' && x.status === 201)).toBeDefined();
  });

  it('7.4 distribution: an agreement activated by a second person sells YatraHyve’s own tour at net rates, settled from the wallet', async () => {
    const c = await opsA.post('/api/admin/distribution/agreements').send({ agencyId: pId, rates: [{ productType: 'TOUR', marginPercent: 12 }], validFrom: day(0), validTo: day(365) });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const agreementId = c.body.agreement.id;
    expect((await opsA.post(`/api/admin/distribution/agreements/${agreementId}/activate`)).status).toBe(403);
    expect((await opsB.post(`/api/admin/distribution/agreements/${agreementId}/activate`)).status).toBe(200);

    const api = v1(apiKeyP);
    const q = await api.post('/tours/quote').send({ departureId: tourDepartureId, adults: 1, children: 0 });
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    expect(q.body.quote).toMatchObject({ total: 11_200, agencyCommission: 0 });
    const other = await qOwner.post('/api/b2b/tours/quote').set(H).send({ departureId: tourDepartureId, adults: 1, children: 0 });
    expect(other.body.quote.total).not.toBe(11_200);
    expect((await api.get('/distribution/tours')).status).toBe(200);

    const before = await walletOf(pOwner);
    const r = await api.post('/tours/bookings').send({ departureId: tourDepartureId, travellers: [{ type: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Sharma' }], contact: contact('dist') });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    refs.distP = r.body.booking.reference;
    expect((await api.post(`/bookings/${refs.distP}/pay`).send({ method: 'wallet' })).status).toBe(200);
    await waitFor(async () => (await api.get(`/bookings/${refs.distP}`)).body.booking.status, (s) => s === 'TICKETED');
    expect(await bookingRow(refs.distP)).toMatchObject({ distributionAgreementId: agreementId, netFareTotal: 10_000, totalAmount: 11_200, agencyCommissionTotal: 0 });
    expect(before - (await walletOf(pOwner))).toBeCloseTo(11_200, 2);
  });

  it('7.6 white-label: P’s storefront, reviewed by Operations, sells at its price and credits its earnings when issued', async () => {
    const setup = { subdomain: 'himalaya', displayName: 'Himalaya Holidays', tagline: 'Trips across Nepal', primaryColor: '#123456', accentColor: '#F4A300', contactEmail: 'hello@himalaya-holidays.test', contactPhone: '9801111111', address: 'Thamel', products: ['FLIGHT_DOMESTIC'] };
    const s = await pOwner.put('/api/b2b/storefront').set(H).send(setup);
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const sfId = s.body.storefront.id;
    expect((await site(supertest.agent(h.app), HOST).get('/api/storefront')).body).toEqual({ storefront: null, unavailable: true });
    expect((await pOwner.post('/api/b2b/storefront/submit').set(H)).status).toBe(200);
    expect((await opsA.post(`/api/admin/storefronts/${sfId}/review`).send({ action: 'approve' })).status).toBe(200);
    expect((await site(supertest.agent(h.app), HOST).get('/api/storefront')).body.storefront).toMatchObject({ brand: { displayName: 'Himalaya Holidays' } });
    expect((await pOwner.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: STORE_MARKUP })).status).toBe(201);

    storeVisitor = supertest.agent(h.app);
    const v = { 'X-YatraHyve-Visit': visitId() };
    const before = await walletOf(pOwner);
    const { booking } = await customerFlight(storeVisitor, HOST, v, day(25), 'store');
    refs.store = booking.reference;
    expect(await bookingRow(refs.store)).toMatchObject({ channel: 'B2B2C', agencyId: null, storefrontId: sfId, agencyMarkupTotal: STORE_MARKUP, agencyCommissionTotal: COMMISSION });
    await payDev(storeVisitor, HOST, v, refs.store);
    await waitFor(() => walletOf(pOwner), (b) => b === before + STORE_MARKUP + COMMISSION);
    const sales = (await pOwner.get('/api/b2b/storefront/sales')).body.rows.find((x: { reference: string }) => x.reference === refs.store);
    expect(sales).toMatchObject({ earnings: STORE_MARKUP + COMMISSION, credited: true });
  });

  it('7.7 corporate: an out-of-policy trip waits for a reason and two approvals before payment; a declined one is cancelled', async () => {
    const pol = await cAdmin.post('/api/b2b/corporate/policies').set(H).send({ name: 'Staff', products: ['FLIGHT_DOMESTIC', 'BUS'], minLeadDays: 30 });
    expect(pol.status, JSON.stringify(pol.body)).toBe(201);
    const dept = await cAdmin.post('/api/b2b/corporate/departments').set(H).send({ name: 'Sales', approverId: cIds.ap1 });
    expect(dept.status, JSON.stringify(dept.body)).toBe(201);
    const cc = (await cAdmin.post('/api/b2b/corporate/cost-centres').set(H).send({ code: 'CC-100', name: 'Sales field' })).body.costCentre.id;
    const set = await cAdmin.put('/api/b2b/corporate/settings').set(H).send({ purposes: ['Client meeting', 'Training'], requirePurpose: true, requireCostCentre: true, defaultPolicyId: pol.body.policy.id, approvalLevels: [[cIds.ap1], [cIds.ap2]], paymentTermsDays: 20 });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const e = await cAdmin.post('/api/b2b/corporate/employees').set(H).send({ employeeCode: 'E-001', title: 'Ms', firstName: 'Sita', lastName: 'Sharma', gender: 'FEMALE', nationality: 'NP', departmentId: dept.body.department.id, costCentreId: cc });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    const trip = { employeeIds: [e.body.employee.id], purpose: 'Client meeting', costCentreId: cc };

    // In policy: booked 40 days ahead, paid at once.
    const okTrip = await portalFlight(cBooker, day(40), { trip });
    expect((okTrip.body.trip as TripView).status).toBe('IN_POLICY');
    await payWallet(cBooker, okTrip.ref);
    refs.corpIn = okTrip.ref;

    // Out of policy: 10 days ahead.
    const out = await portalFlight(cBooker, day(10), { trip });
    refs.corpOut = out.ref;
    expect((out.body.trip as TripView).status).toBe('REASON_NEEDED');
    expect((await cBooker.post(`/api/b2b/bookings/${out.ref}/pay`).set(H).send({ method: 'wallet' })).status).toBe(409);
    expect((await cBooker.post(`/api/b2b/corporate/trips/${out.ref}/reason`).set(H).send({ reason: 'Client asked for an urgent visit' })).body.trip.status).toBe('PENDING');
    expect((await cAp2.post(`/api/b2b/corporate/trips/${out.ref}/decision`).set(H).send({ approved: true })).status).toBe(403);
    expect((await cAp1.post(`/api/b2b/corporate/trips/${out.ref}/decision`).set(H).send({ approved: true })).body.trip.awaiting.level).toBe(2);
    expect((await cAp2.post(`/api/b2b/corporate/trips/${out.ref}/decision`).set(H).send({ approved: true })).body.trip.status).toBe('APPROVED');
    await payWallet(cBooker, out.ref);

    // Declined: the unpaid booking is cancelled.
    const no = await portalFlight(cBooker, day(11), { trip });
    refs.corpDeclined = no.ref;
    await cBooker.post(`/api/b2b/corporate/trips/${no.ref}/reason`).set(H).send({ reason: 'Conference' });
    expect((await cAp1.post(`/api/b2b/corporate/trips/${no.ref}/decision`).set(H).send({ approved: false })).status).toBe(400); // a note is needed
    expect((await cAp1.post(`/api/b2b/corporate/trips/${no.ref}/decision`).set(H).send({ approved: false, note: 'Not this month' })).body.trip.status).toBe('DECLINED');
    await waitFor(async () => (await bookingRow(no.ref)).status, (s) => s === 'CANCELLED');

    const rep = (await cAdmin.get(`/api/b2b/corporate/reports?by=costCentre&from=${nptToday()}&to=${nptToday()}`)).body.report;
    expect(rep.rows.find((r: { key: string | null; name: string }) => r.key === 'CC-100' || r.name.includes('CC-100'))).toMatchObject({ trips: 3, issued: 2, outOfPolicy: 2 });
  });

  it('7.8 analytics: the funnel per channel, margins agreeing with Reports, each agency’s own view and a scheduled CSV', async () => {
    // A search in P's portal, counted for P.
    const pv = { 'X-YatraHyve-Visit': visitId() };
    refs.portalP = (await portalFlight(pBooker, day(26), {}, pv)).ref;
    refs.portalQ = (await portalFlight(qOwner, day(26))).ref;

    const today = nptToday();
    const f = (await opsA.get(`/api/admin/analytics/funnel?from=${today}&to=${today}`)).body as FunnelReport;
    const ch = Object.fromEntries(f.channels.map((c) => [c.key, c]));
    expect(ch.WEB.booked).toBeGreaterThanOrEqual(1);
    expect(ch.B2B2C.booked).toBe(1);
    expect(ch.B2B.search).toBeGreaterThanOrEqual(1);
    expect(f.routes.find((r) => r.key.includes('KTM-PKR'))).toBeDefined();

    const m = (await opsA.get(`/api/admin/analytics/margins?from=${today}&to=${today}`)).body as MarginsReport;
    const sales = (await opsA.get(`/api/admin/reports?from=${today}&to=${today}`)).body as SalesReport;
    expect(m.totals.sold).toBe(sales.totals.sold);
    expect(m.totals.netRevenue).toBeCloseTo(sales.totals.netRevenue, 2);
    expect(m.agencies.map((x) => x.key)).toEqual(expect.arrayContaining([pId, aId, cId]));

    const own = (await pOwner.get(`/api/b2b/analytics?from=${today}&to=${today}`)).body as AgencyAnalytics;
    expect(own.funnel.totals.search).toBeGreaterThanOrEqual(1);
    expect(own.margins.totals.earnings).toBeGreaterThan(0);
    const q = (await qOwner.get(`/api/b2b/analytics?from=${today}&to=${today}`)).body as AgencyAnalytics;
    expect(q.funnel.totals.search).toBe(0); // Q's search sent no visit id

    const r = await opsA.post('/api/admin/analytics/reports').send({ name: 'Daily margins by agency', kind: 'margins.agencies', window: 'monthToDate', schedule: 'DAILY', recipients: ['analyst@yatrahyve.test'], filters: {} });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await db().update(schema.savedReports).set({ nextRunAt: new Date(Date.now() - 60_000) }).where(eq(schema.savedReports.id, r.body.report.id));
    const before = h.mailer.sent.length;
    expect(await runDueReports()).toMatchObject({ due: 1, sent: 1 });
    const mail = await waitFor(async () => h.mailer.sent.slice(before).find((x) => x.to === 'analyst@yatrahyve.test'), (x) => !!x);
    expect(String(mail!.attachments![0].content)).toContain('Himalaya Network Pvt Ltd');
    // Agencies can't send reports outside their own users.
    expect((await pOwner.post('/api/b2b/analytics/reports').set(H).send({ name: 'Leak', kind: 'agency.margins', window: 'last7', schedule: 'DAILY', recipients: ['owner@makalu7.test'], filters: {} })).status).toBe(400);
  });

  it('keeps agencies, sub-agents, storefronts, API clients and companies to their own', async () => {
    const pRefs = [refs.apiP, refs.distP, refs.portalP];
    // Another agency: portal, documents and API.
    for (const ref of [...pRefs, refs.subA, refs.corpIn]) {
      expect((await qOwner.get(`/api/b2b/bookings/${ref}`)).status, ref).toBe(404);
      expect((await qOwner.get(`/api/b2b/bookings/${ref}/eticket.pdf`)).status, ref).toBe(404);
    }
    const qc = await qOwner.post('/api/b2b/developers/clients').set(H).send({ name: 'Makalu site', environment: 'LIVE', scopes: ['read'] });
    apiKeyQ = qc.body.secret.secret;
    for (const ref of pRefs) expect((await v1(apiKeyQ).get(`/bookings/${ref}`)).status, ref).toBe(404);
    expect((await v1(apiKeyQ).get('/bookings')).body.items.map((x: { reference: string }) => x.reference)).toEqual([refs.portalQ]);
    expect((await qOwner.get(`/api/b2b/developers/clients/${apiClientP}/deliveries`)).status).toBe(404);
    expect((await qOwner.get(`/api/b2b/developers/clients/${apiClientP}/calls`)).status).toBe(404);
    // P's API key reads P's bookings only, never its sub-agent's or the company's.
    expect((await v1(apiKeyP).get(`/bookings/${refs.subA}`)).status).toBe(404);
    expect((await v1(apiKeyP).get(`/bookings/${refs.corpIn}`)).status).toBe(404);
    // A sub-agent never sees its parent's bookings.
    expect((await aOwner.get(`/api/b2b/bookings/${refs.portalP}`)).status).toBe(404);
    // The storefront booking belongs to its site: not on YatraHyve's own site, not in P's portal list as P's sale.
    expect((await site(storeVisitor, null).get(`/api/bookings/${refs.store}`)).status).toBe(404);
    expect((await site(storeVisitor, HOST).get(`/api/bookings/${refs.store}`)).status).toBe(200);
    expect((await qOwner.get(`/api/b2b/bookings/${refs.store}`)).status).toBe(404);
    // Companies and agencies: no corporate pages for an agency, no trips or employees across accounts.
    expect((await pOwner.get('/api/b2b/corporate/overview')).status).toBe(404);
    expect((await pOwner.get(`/api/b2b/corporate/trips/${refs.corpOut}`)).status).toBe(404);
    expect((await cAdmin.get(`/api/b2b/bookings/${refs.portalP}`)).status).toBe(404);
    expect((await cAdmin.get('/api/b2b/developers/clients')).status).toBe(403);
    expect((await cAdmin.get('/api/b2b/storefront')).body.storefront).toBeNull();
    expect((await cAdmin.put('/api/b2b/storefront').set(H).send({ subdomain: 'hydro', displayName: 'Hydro', primaryColor: '#123456', accentColor: '#F4A300', contactEmail: 'x@hydro.test', contactPhone: '9801111111', products: ['FLIGHT_DOMESTIC'] })).status).toBe(403);
    // Saved reports and analytics stay with their owner.
    const pr = await pOwner.post('/api/b2b/analytics/reports').set(H).send({ name: 'Mine', kind: 'agency.funnel', window: 'last7', schedule: 'NONE', recipients: [], filters: {} });
    expect(pr.status, JSON.stringify(pr.body)).toBe(201);
    expect((await qOwner.get('/api/b2b/analytics/reports')).body.reports).toEqual([]);
    expect((await qOwner.get(`/api/b2b/analytics/reports/${pr.body.report.id}/csv`)).status).toBe(404);
    // A customer's web booking isn't reachable from another browser.
    expect((await supertest(h.app).get(`/api/bookings/${refs.webNe}`)).status).toBe(404);
  });

  it('balances the books: the ledger check passes and every issued booking has its tax invoice', async () => {
    expect((await runLedgerCheck()).ok).toBe(true);
    const issued = [refs.webNe, refs.subA, refs.apiP, refs.distP, refs.store, refs.corpIn, refs.corpOut];
    const rows = await db().select().from(schema.bookings).where(inArray(schema.bookings.reference, issued));
    expect(rows.map((r) => r.status).every((s) => s === 'TICKETED')).toBe(true);
    for (const b of rows) {
      const inv = await db().select().from(schema.invoices).where(and(eq(schema.invoices.bookingId, b.id), eq(schema.invoices.kind, 'INVOICE')));
      expect(inv.length, b.reference).toBe(1);
    }
  });
});
