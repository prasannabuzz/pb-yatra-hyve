import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PricedOffer, StorefrontView } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { forgetStorefrontHosts } from '../../src/modules/storefronts/storefront-host';
import { setTxtResolver } from '../../src/modules/storefronts/storefronts.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 7.6 — White-label storefronts: an approved agency's own consumer site at a subdomain (or its verified domain),
 * reviewed by Operations; bookings there are on the B2B2C channel at the agency's B2B price plus its markup, paid to
 * YatraHyve, with the markup and commission credited to the agency's wallet when issued (and taken back on refund);
 * customer accounts and booking access kept per site; branded messages.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(24);
const PASSWORD = `pw-${randomUUID()}`;
const HOST = 'everest.localhost';
const B2B_MARKUP = 300; // YatraHyve's B2B markup rule
const COMMISSION = 150; // the agency's commission
const AGENCY_MARKUP = 500; // the agency's own markup

type Agent = ReturnType<typeof supertest.agent>;
let h: Harness;
let staffId: string;
let agencyId: string;
let owner: Agent;
let booker: Agent;
let other: Agent;
let subOwner: Agent;
type Staff = Awaited<ReturnType<typeof opsAgent>>;
let ops: Staff;
let viewer: Staff;
let finance: Staff;

async function signIn(email: string, password = PASSWORD) {
  const s = supertest.agent(h.app);
  const r = await s.post('/api/b2b/auth/login').set(H).send({ email, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return s;
}
async function approvedAgency(name: string, email: string) {
  const x = await createAgency({ legalName: name, email, phone: '014000000' }, staffId);
  await changeAgencyStatus(x.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(x.id, 'APPROVED', staffId, 'KYC');
  return x.id;
}
/** A visitor's browser on a site: the storefront's host, or YatraHyve's own (no Host override). */
const visitor = () => supertest.agent(h.app);
const on = (a: Agent, host: string | null) => ({
  get: (u: string) => (host ? a.get(u).set('Host', host) : a.get(u)),
  post: (u: string) => (host ? a.post(u).set('Host', host) : a.post(u)).set(H),
});
const setup = {
  subdomain: 'everest',
  displayName: 'Everest Holidays',
  tagline: 'Trips across Nepal',
  primaryColor: '#123456',
  accentColor: '#F4A300',
  contactEmail: 'hello@everest-holidays.test',
  contactPhone: '9801111111',
  address: 'Thamel, Kathmandu',
  products: ['FLIGHT_DOMESTIC'],
};
const adult = { paxType: 'ADULT', title: 'Ms', firstName: 'Maya', lastName: 'Thapa', gender: 'FEMALE', nationality: 'NP' };
const cheapest = (offers: PricedOffer[]) => [...offers].sort((x, y) => x.totalAmount - y.totalAmount)[0];
const wallet = async () => (await owner.get('/api/b2b/wallet')).body.wallet.balance as number;

async function bookOn(a: Agent, host: string | null, email: string) {
  const site = on(a, host);
  const s = await site.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const offer = cheapest(s.body.outbound);
  const c = await site.post('/api/bookings').set('Idempotency-Key', randomUUID()).send({ outboundOfferId: offer.offerId, passengers: [adult], contact: { name: 'Maya Thapa', email, phone: '9851000000' } });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  return { offer, booking: c.body.booking as { reference: string; totalAmount: number; channel: string } };
}
async function payDev(a: Agent, host: string | null, ref: string) {
  const site = on(a, host);
  const init = await site.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const mref = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  await a.post(`/api/payments/dev/checkout/${mref}`).type('form').send({ outcome: 'SUCCESS' });
  const cb = await a.get(`/api/payments/callback/dev/${mref}`);
  await waitFor(async () => (await site.get(`/api/bookings/${ref}`)).body.booking?.status, (s) => s === 'TICKETED');
  return cb.headers.location as string;
}

beforeAll(async () => {
  h = await createHarness();
  staffId = (await insertStaff(h.db, 'sf-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD)).id;
  const approverId = (await insertStaff(h.db, 'sf-fin@x.test', 'FINANCE_MANAGER', PASSWORD)).id;
  agencyId = await approvedAgency('Everest Holidays Pvt Ltd', 'owner@everest.test');
  await createAgencyUser({ agencyId, email: 'owner@everest.test', fullName: 'Everest Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId, email: 'booker@everest.test', fullName: 'Everest Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  const otherId = await approvedAgency('Makalu Travels Pvt Ltd', 'owner@makalu.test');
  await createAgencyUser({ agencyId: otherId, email: 'owner@makalu.test', fullName: 'Makalu Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await db().insert(schema.pricingRules).values([
    { name: 'B2B markup FLIGHT', kind: 'MARKUP', calc: 'FIXED', value: B2B_MARKUP, productType: 'FLIGHT', channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
    { name: 'Everest commission FLIGHT', kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: COMMISSION, productType: 'FLIGHT', channel: 'B2B', agencyId, status: 'ACTIVE', publishedAt: new Date() },
  ]);
  const t = await requestTopup({ agencyId, amount: 10_000, method: 'BANK_TRANSFER', bankReference: 'SF-TEST-1', depositedAt: null, note: null, by: { staffId } });
  await decideTopup(t.id, true, approverId, 'received');
  owner = await signIn('owner@everest.test');
  booker = await signIn('booker@everest.test');
  other = await signIn('owner@makalu.test');
  // A sub-agent of Everest.
  const sub = await owner.post('/api/b2b/subagents').set(H).send({ legalName: 'Namche Travels Pvt Ltd', email: 'office@namche.test', phone: '9841000000', user: { fullName: 'Namche Owner', email: 'owner@namche.test' } });
  expect(sub.status, JSON.stringify(sub.body)).toBe(201);
  subOwner = await signIn('owner@namche.test', sub.body.temporaryPassword);
  ops = await opsAgent(h.app, h.db, 'sf-reviewer@x.test', 'OPERATIONS_MANAGER');
  viewer = await opsAgent(h.app, h.db, 'sf-viewer@x.test', 'BOOKING_EXECUTIVE');
  finance = await opsAgent(h.app, h.db, 'sf-finance@x.test', 'FINANCE_MANAGER');
});
afterAll(async () => {
  setTxtResolver(null);
  await h.close();
});

describe('setting up and reviewing a storefront (7.6)', () => {
  let sf: StorefrontView;

  it('lets the agency admin set it up; others and sub-agents cannot', async () => {
    expect((await owner.get('/api/b2b/storefront')).body).toMatchObject({ storefront: null, baseDomain: 'localhost' });
    expect((await booker.put('/api/b2b/storefront').set(H).send(setup)).status).toBe(403);
    // Reserved and malformed addresses.
    expect((await owner.put('/api/b2b/storefront').set(H).send({ ...setup, subdomain: 'admin' })).status).toBe(400);
    expect((await owner.put('/api/b2b/storefront').set(H).send({ ...setup, subdomain: '-bad-' })).status).toBe(400);
    expect((await owner.put('/api/b2b/storefront').set(H).send({ ...setup, primaryColor: 'blue' })).status).toBe(400);
    const r = await owner.put('/api/b2b/storefront').set(H).send(setup);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    sf = r.body.storefront;
    expect(sf).toMatchObject({ status: 'DRAFT', subdomain: 'everest', subdomainUrl: 'http://everest.localhost', brand: { displayName: 'Everest Holidays', primaryColor: '#123456' }, products: ['FLIGHT_DOMESTIC'] });
    // Another agency can't take the same address.
    expect((await other.put('/api/b2b/storefront').set(H).send({ ...setup, displayName: 'Makalu' })).status).toBe(409);
    // A sub-agent can't have one.
    const subTry = await subOwner.put('/api/b2b/storefront').set(H).send({ ...setup, subdomain: 'namche' });
    expect(subTry.status).toBe(403);
    // Logo: checked to be the image it says it is.
    expect((await owner.put('/api/b2b/storefront/logo').set(H).send({ contentType: 'image/png', data: Buffer.from('not an image at all').toString('base64') })).status).toBe(400);
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4840000000049454e44ae426082', 'hex');
    const logo = await owner.put('/api/b2b/storefront/logo').set(H).send({ contentType: 'image/png', data: png.toString('base64') });
    expect(logo.status, JSON.stringify(logo.body)).toBe(200);
    expect(logo.body.storefront.brand.logoUrl).toMatch(/^\/api\/storefront\/logo\/[0-9a-f-]+\?v=\d+$/);
    const img = await h.get(logo.body.storefront.brand.logoUrl);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    // A page.
    const page = await owner.put('/api/b2b/storefront/pages/about').set(H).send({ title: 'About Everest Holidays', body: 'Family-run since 2001.\n\nBased in Thamel.', published: true });
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect((await owner.put('/api/b2b/storefront/pages/careers').set(H).send({ title: 'Jobs', body: 'x', published: true })).status).toBe(400);
  });

  it('is not open before Operations approves it', async () => {
    const r = await on(visitor(), HOST).get('/api/storefront');
    expect(r.body).toEqual({ storefront: null, unavailable: true });
    // Searching on a claimed address that isn't live is refused.
    const s = await on(visitor(), HOST).post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(s.status).toBe(404);
    expect(s.body.error.code).toBe('STOREFRONT_UNAVAILABLE');
    // YatraHyve's own site is unaffected.
    expect((await visitor().get('/api/storefront')).body).toEqual({ storefront: null, unavailable: false });
    expect((await h.get(`/api/storefronts/domain-check?domain=${HOST}`)).status).toBe(404);
  });

  it('goes through review: sent, sent back with a note, approved; every decision is audited', async () => {
    expect((await ops.post(`/api/admin/storefronts/${sf.id}/review`).send({ action: 'approve' })).status).toBe(409); // still a draft
    const sent = await owner.post('/api/b2b/storefront/submit').set(H);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.storefront.status).toBe('SUBMITTED');
    expect((await owner.post('/api/b2b/storefront/submit').set(H)).status).toBe(409);

    // Operations: seen with agency.view, decided only with storefront.manage.
    expect((await viewer.get('/api/admin/storefronts')).status).toBe(403);
    const list = await finance.get('/api/admin/storefronts?status=SUBMITTED');
    expect(list.status).toBe(200);
    expect(list.body.storefronts.map((x: { id: string }) => x.id)).toContain(sf.id);
    expect((await finance.post(`/api/admin/storefronts/${sf.id}/review`).send({ action: 'approve' })).status).toBe(403);
    expect((await ops.post(`/api/admin/storefronts/${sf.id}/review`).send({ action: 'reject' })).status).toBe(400); // a note is needed
    const back = await ops.post(`/api/admin/storefronts/${sf.id}/review`).send({ action: 'reject', note: 'Add your licence number to the About page' });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.storefront).toMatchObject({ status: 'REJECTED', reviewNote: 'Add your licence number to the About page' });
    expect((await owner.get('/api/b2b/storefront')).body.storefront.reviewNote).toBe('Add your licence number to the About page');

    expect((await owner.post('/api/b2b/storefront/submit').set(H)).status).toBe(200);
    const ok = await ops.post(`/api/admin/storefronts/${sf.id}/review`).send({ action: 'approve' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.storefront.status).toBe('ACTIVE');
    expect(ok.body.history.map((x: { to: string }) => x.to)).toEqual(['ACTIVE', 'SUBMITTED', 'REJECTED', 'SUBMITTED', 'DRAFT']);
    const audit = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, sf.id));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['b2b.storefront.create', 'b2b.storefront.submit', 'storefront.reject', 'storefront.approve']));
  });

  it('serves the agency’s brand, products and pages at its address', async () => {
    const r = await on(visitor(), `${HOST}:5173`).get('/api/storefront');
    expect(r.body.unavailable).toBe(false);
    expect(r.body.storefront).toMatchObject({
      id: sf.id,
      brand: { displayName: 'Everest Holidays', tagline: 'Trips across Nepal', primaryColor: '#123456' },
      contact: { email: 'hello@everest-holidays.test', phone: '9801111111' },
      products: ['FLIGHT_DOMESTIC'],
      pages: [{ slug: 'about', title: 'About Everest Holidays' }],
      operator: { legalName: 'Everest Holidays Pvt Ltd' },
    });
    expect((await on(visitor(), HOST).get('/api/storefront/pages/about')).body.page.body).toContain('Family-run');
    expect((await on(visitor(), HOST).get('/api/storefront/pages/terms')).status).toBe(404);
    expect((await visitor().get('/api/storefront/pages/about')).status).toBe(404); // not on YatraHyve's own site
    // Only the products it sells.
    const meta = await on(visitor(), HOST).get('/api/meta');
    const avail = Object.fromEntries((meta.body.products as { code: string; available: boolean }[]).map((p) => [p.code, p.available]));
    expect(avail.FLIGHT_DOMESTIC).toBe(true);
    expect(avail.BUS).toBe(false);
    const bus = await on(visitor(), HOST).get(`/api/bus/search?from=Kathmandu&to=Pokhara&date=${DEP}`);
    expect(bus.status).toBe(503);
    expect(bus.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await h.get(`/api/storefronts/domain-check?domain=${HOST}`)).status).toBe(200);
  });
});

describe('selling on a storefront (7.6)', () => {
  let ref = '';
  let paidTotal = 0;
  let cookieAgent: Agent;

  it('prices at the agency’s B2B price plus its own markup, which the customer sees as one price', async () => {
    expect((await owner.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: AGENCY_MARKUP })).status).toBe(201);
    const b2b = await booker.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    const b2bOffer = cheapest(b2b.body.outbound);
    const store = await on(visitor(), HOST).post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(store.status, JSON.stringify(store.body)).toBe(200);
    const sfOffer = (store.body.outbound as PricedOffer[]).find((o) => o.flightNumber === b2bOffer.flightNumber && o.fareClass === b2bOffer.fareClass)!;
    const b2bNet = b2bOffer.totalAmount - ((b2bOffer as PricedOffer & { agencyMarkup?: { total: number } | null }).agencyMarkup?.total ?? 0);
    expect(sfOffer.totalAmount).toBe(b2bNet + AGENCY_MARKUP);
    // No separate markup line for the customer: it's in the price.
    expect(JSON.stringify(sfOffer)).not.toContain('Everest');
    // YatraHyve's own site keeps its consumer price.
    const main = await visitor().post('/api/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    const mainOffer = (main.body.outbound as PricedOffer[]).find((o) => o.flightNumber === b2bOffer.flightNumber && o.fareClass === b2bOffer.fareClass)!;
    expect(mainOffer.totalAmount).not.toBe(sfOffer.totalAmount);
    // A storefront's offer booked on YatraHyve's own site is priced as YatraHyve's own sale: no markup, no agency.
    const swap = await visitor().post('/api/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ outboundOfferId: sfOffer.offerId, passengers: [{ ...adult, firstName: 'Gita' }], contact: { name: 'Gita Thapa', email: 'gita@example.com', phone: '9851000001' } });
    expect(swap.status, JSON.stringify(swap.body)).toBe(201);
    expect(swap.body.booking).toMatchObject({ channel: 'B2C', totalAmount: mainOffer.totalAmount });
    expect(swap.body.booking.storefront ?? null).toBeNull();
  });

  it('refuses YatraHyve’s promo codes', async () => {
    const r = await on(visitor(), HOST).post('/api/coupons/check').send({ code: 'WELCOME10', flight: { outboundOfferId: randomUUID() } });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  });

  it('books on the B2B2C channel, paid to YatraHyve by gateway, and returns the customer to the storefront', async () => {
    cookieAgent = visitor();
    const before = await wallet();
    const { booking } = await bookOn(cookieAgent, HOST, 'maya@example.com');
    ref = booking.reference;
    paidTotal = booking.totalAmount;
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    expect(row).toMatchObject({ channel: 'B2B2C', agencyId: null, storefrontId: expect.any(String) });
    expect(row.agencyMarkupTotal).toBe(AGENCY_MARKUP);
    expect(row.agencyCommissionTotal).toBe(COMMISSION);
    const back = await payDev(cookieAgent, HOST, ref);
    expect(back).toMatch(/^http:\/\/everest\.localhost\//);
    // Issued: the markup and commission go to the agency's wallet.
    await waitFor(wallet, (b) => b === before + AGENCY_MARKUP + COMMISSION);
    const view = (await on(cookieAgent, HOST).get(`/api/bookings/${ref}`)).body.booking;
    expect(view).toMatchObject({ channel: 'B2B2C', storefront: { name: 'Everest Holidays', color: '#123456' } });
    // The sale is in the agency's storefront report.
    const sales = (await owner.get('/api/b2b/storefront/sales')).body;
    expect(sales.rows.find((x: { reference: string }) => x.reference === ref)).toMatchObject({ agencyMarkup: AGENCY_MARKUP, commission: COMMISSION, earnings: AGENCY_MARKUP + COMMISSION, credited: true });
    // Operations' CSV.
    const csv = await ops.get(`/api/admin/storefronts/${row.storefrontId}/sales?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(ref);
  });

  it('sends the customer’s messages in the agency’s brand', async () => {
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    const msgs = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.bookingId, row.id));
    expect(msgs.length).toBeGreaterThan(0);
    expect(msgs.every((m) => m.storefrontId === row.storefrontId)).toBe(true);
    const mail = await waitFor(
      async () => h.mailer.sent.filter((m) => m.to === 'maya@example.com'),
      (x) => x.length > 0,
    );
    const html = mail.map((m) => m.html ?? '').join('\n');
    expect(html).toContain('Everest Holidays');
    expect(html).toContain('everest.localhost');
  });

  it('keeps the booking to its own site', async () => {
    // The same browser on YatraHyve's own site, and the lookup there, don't find it.
    expect((await on(cookieAgent, null).get(`/api/bookings/${ref}`)).status).toBe(404);
    const look = await on(visitor(), null).post('/api/bookings/lookup').send({ reference: ref, email: 'maya@example.com' });
    expect(look.status).toBe(404);
    const lookHere = await on(visitor(), HOST).post('/api/bookings/lookup').send({ reference: ref, email: 'maya@example.com' });
    expect(lookHere.status).toBe(200);
  });

  it('takes the earnings back when the booking is refunded', async () => {
    const before = await wallet();
    expect((await on(cookieAgent, HOST).post(`/api/bookings/${ref}/cancel`).send({ reason: 'Change of plans' })).status).toBe(200);
    expect((await ops.post(`/api/admin/bookings/${ref}/cancellation`).send({ approve: true, note: 'Cancelled with airline', refundAmount: Math.min(1000, paidTotal) })).status).toBe(200);
    const rf = (await finance.get('/api/admin/refunds')).body.refunds.find((x: { bookingReference: string }) => x.bookingReference === ref);
    const fm = await opsAgent(h.app, h.db, 'sf-refund-approver@x.test', 'FINANCE_MANAGER');
    expect((await fm.post(`/api/admin/refunds/${rf.id}/approve`).send({ note: 'Airline confirmed' })).status).toBe(200);
    await waitFor(wallet, (b) => b === before - AGENCY_MARKUP - COMMISSION);
    const sales = (await owner.get('/api/b2b/storefront/sales')).body;
    expect(sales.rows.find((x: { reference: string }) => x.reference === ref).credited).toBe(false);
  });
});

describe('customer accounts per storefront (7.6)', () => {
  const email = 'kiran@example.com';
  const pw = `cust-${randomUUID()}`;

  it('keeps an account to the site it was made on', async () => {
    const main = visitor();
    expect((await on(main, null).post('/api/auth/register').send({ email, password: pw, fullName: 'Kiran Main', marketingConsent: true })).status).toBe(201);
    const store = visitor();
    // The same email can have its own account on the storefront.
    const r = await on(store, HOST).post('/api/auth/register').send({ email, password: `${pw}-sf`, fullName: 'Kiran Store', marketingConsent: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await on(store, HOST).post('/api/auth/register').send({ email, password: pw, fullName: 'Again' })).status).toBe(409);
    const rows = await db().select().from(schema.users).where(eq(schema.users.email, email));
    expect(rows).toHaveLength(2);
    expect(rows.find((u) => u.storefrontId)!.fullName).toBe('Kiran Store');
    // YatraHyve's marketing consent is only taken on its own site.
    const sfUser = rows.find((u) => u.storefrontId)!;
    expect(sfUser.marketingConsent).toBe(false);
    expect(rows.find((u) => !u.storefrontId)!.marketingConsent).toBe(true);

    // Each site's password works only there.
    expect((await on(visitor(), HOST).post('/api/auth/login').send({ email, password: pw })).status).toBe(401);
    expect((await on(visitor(), null).post('/api/auth/login').send({ email, password: `${pw}-sf` })).status).toBe(401);
    expect((await on(visitor(), HOST).post('/api/auth/login').send({ email, password: `${pw}-sf` })).status).toBe(200);
    // A storefront session isn't a session on YatraHyve's own site.
    expect((await on(store, HOST).get('/api/auth/me')).body.user?.fullName).toBe('Kiran Store');
    expect((await on(store, null).get('/api/auth/me')).body.user).toBeNull();
    // Operations' customer list is YatraHyve's own customers.
    const list = await ops.get(`/api/admin/customers?q=${encodeURIComponent(email)}`);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain('Kiran Store');
  });
});

describe('own domain, taking down and permissions (7.6)', () => {
  it('verifies the agency’s domain by a DNS record before serving it', async () => {
    const domain = 'travel.everest-holidays.test';
    let sf = (await owner.get('/api/b2b/storefront')).body.storefront as StorefrontView;
    const r = await owner.put('/api/b2b/storefront').set(H).send({ ...setup, customDomain: `https://${domain}/`, version: sf.version });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    sf = r.body.storefront;
    expect(sf.customDomain).toBe(domain);
    expect(sf.domainVerification).toMatchObject({ recordName: `_yatrahyve.${domain}`, recordValue: expect.stringMatching(/^yh-[0-9a-f]+$/), verifiedAt: null });
    forgetStorefrontHosts();
    expect((await on(visitor(), domain).get('/api/storefront')).body).toEqual({ storefront: null, unavailable: true });
    expect((await h.get(`/api/storefronts/domain-check?domain=${domain}`)).status).toBe(404);

    setTxtResolver(async () => [['something-else']]);
    const notYet = await owner.post('/api/b2b/storefront/domain/verify').set(H);
    expect(notYet.status).toBe(400);
    expect(notYet.body.error.message).toContain(`_yatrahyve.${domain}`);
    setTxtResolver(async (name) => (name === `_yatrahyve.${domain}` ? [[sf.domainVerification!.recordValue]] : []));
    const v = await owner.post('/api/b2b/storefront/domain/verify').set(H);
    expect(v.status).toBe(200);
    expect(v.body.storefront.domainVerification.verifiedAt).toBeTruthy();
    forgetStorefrontHosts();
    expect((await on(visitor(), domain).get('/api/storefront')).body.storefront.id).toBe(sf.id);
    expect((await h.get(`/api/storefronts/domain-check?domain=${domain}`)).status).toBe(200);
    expect((await h.get('/api/storefronts/domain-check?domain=unknown.example.com')).status).toBe(404);
  });

  it('lets Operations take a storefront down and reopen it', async () => {
    const sf = (await owner.get('/api/b2b/storefront')).body.storefront as StorefrontView;
    expect((await ops.post(`/api/admin/storefronts/${sf.id}/review`).send({ action: 'suspend', note: 'Misleading prices on the About page' })).status).toBe(200);
    expect((await on(visitor(), HOST).get('/api/storefront')).body).toEqual({ storefront: null, unavailable: true });
    const s = await on(visitor(), HOST).post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(s.body.error.code).toBe('STOREFRONT_UNAVAILABLE');
    expect((await owner.get('/api/b2b/storefront')).body.storefront).toMatchObject({ status: 'SUSPENDED', reviewNote: 'Misleading prices on the About page' });
    expect((await owner.post('/api/b2b/storefront/submit').set(H)).status).toBe(409);
    expect((await ops.post(`/api/admin/storefronts/${sf.id}/review`).send({ action: 'reinstate' })).status).toBe(200);
    expect((await on(visitor(), HOST).get('/api/storefront')).body.storefront.id).toBe(sf.id);
  });

  it('keeps each side to its own permissions', async () => {
    expect((await booker.get('/api/b2b/storefront')).status).toBe(403);
    expect((await booker.post('/api/b2b/storefront/submit').set(H)).status).toBe(403);
    expect((await other.get('/api/b2b/storefront')).body.storefront).toBeNull();
    expect((await other.get('/api/b2b/storefront/sales')).status).toBe(404);
    expect((await owner.get('/api/admin/storefronts')).status).toBe(401);
    const sf = (await owner.get('/api/b2b/storefront')).body.storefront as StorefrontView;
    expect((await finance.post(`/api/admin/storefronts/${sf.id}/review`).send({ action: 'suspend', note: 'No reason at all' })).status).toBe(403);
  });
});
