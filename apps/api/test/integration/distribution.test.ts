/**
 * 7.4 Supplier distribution: net-rate agreements for agencies selling YatraHyve's own tours and rental fleets (four
 * eyes to activate), allotments kept for a distributor until their release, the content and availability feeds over
 * the 7.3 API, bookings through the normal lifecycle settled from the wallet, and sales per distributor in Operations.
 */
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
const PASSWORD = `pw-${randomUUID()}`;
const day = (n: number) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

let h: Harness;
let distId: string;
let otherId: string;
let opsA: Awaited<ReturnType<typeof opsAgent>>;
let opsB: Awaited<ReturnType<typeof opsAgent>>;
let support: Awaited<ReturnType<typeof opsAgent>>;
let distPortal: ReturnType<typeof supertest.agent>;
let otherPortal: ReturnType<typeof supertest.agent>;
let key: string;
let agreementId: string;
let version: number;
let pkgSlug: string;
const deps: Record<'net' | 'allot', string> = { net: '', allot: '' };
let fleetId: string;
let seq = 0;

const contact = () => ({ name: 'Sita Rai', email: `dist-${++seq}@example.com`, phone: '9841000077' });
const traveller = (first = 'Ram') => ({ type: 'ADULT', title: 'Mr', firstName: first, lastName: 'Sharma' });
const v1 = {
  get: (u: string) => supertest(h.app).get(`/api/v1${u}`).set('Authorization', `Bearer ${key}`),
  post: (u: string, idem?: string) => supertest(h.app).post(`/api/v1${u}`).set('Authorization', `Bearer ${key}`).set('Idempotency-Key', idem ?? `k-${randomUUID()}`),
};
const publicPlaces = async (depId: string) => {
  const r = await supertest(h.app).get(`/api/tours/${pkgSlug}`);
  expect(r.status).toBe(200);
  return r.body.tour.departureList.find((d: { id: string }) => d.id === depId).placesLeft as number;
};
const portalPlaces = async (a: ReturnType<typeof supertest.agent>, depId: string) => {
  const r = await a.get(`/api/b2b/tours/${pkgSlug}`);
  expect(r.status).toBe(200);
  return r.body.tour.departureList.find((d: { id: string }) => d.id === depId).placesLeft as number;
};

async function signIn(email: string) {
  const a = supertest.agent(h.app);
  expect((await a.post('/api/b2b/auth/login').set(H).send({ email, password: PASSWORD })).status).toBe(200);
  return a;
}

async function agency(name: string, email: string) {
  const staff = await insertStaff(h.db, `kyc-${randomUUID().slice(0, 6)}@x.test`, 'AGENCY_MANAGER', PASSWORD);
  const a = await createAgency({ legalName: name, email }, staff.id);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email, fullName: `${name} owner`, password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  const t = await requestTopup({ agencyId: a.id, amount: 500_000, method: 'BANK_TRANSFER', bankReference: `DIST-${randomUUID().slice(0, 8)}`, depositedAt: null, note: null, by: { staffId: staff.id } });
  await decideTopup(t.id, true, (await insertStaff(h.db, `fin-${randomUUID().slice(0, 6)}@x.test`, 'FINANCE_MANAGER', PASSWORD)).id, 'received');
  return a.id;
}

/** Book a tour through the API, pay from the wallet and wait for the places to be confirmed. */
async function bookTour(depId: string, travellers: number) {
  const r = await v1.post('/tours/bookings').send({ departureId: depId, travellers: Array.from({ length: travellers }, (_, i) => traveller(`Ram${'abcdefgh'[i]}`)), contact: contact() });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  const paid = await v1.post(`/bookings/${ref}/pay`).send({ method: 'wallet' });
  expect(paid.status, JSON.stringify(paid.body)).toBe(200);
  await waitFor(async () => (await v1.get(`/bookings/${ref}`)).body.booking.status, (s) => s === 'TICKETED');
  return ref;
}

beforeAll(async () => {
  h = await createHarness();
  opsA = await opsAgent(h.app, h.db, 'dist-ops-a@x.test', 'OPERATIONS_MANAGER');
  opsB = await opsAgent(h.app, h.db, 'dist-ops-b@x.test', 'AGENCY_MANAGER');
  support = await opsAgent(h.app, h.db, 'dist-support@x.test', 'CUSTOMER_SUPPORT');
  distId = await agency('Distributor Travels Pvt Ltd', 'owner@dist.test');
  otherId = await agency('Other Travels Pvt Ltd', 'owner@other.test');
  distPortal = await signIn('owner@dist.test');
  otherPortal = await signIn('owner@other.test');
  const c = await distPortal.post('/api/b2b/developers/clients').set(H).send({ name: 'Distribution feed', environment: 'LIVE', scopes: ['search', 'book', 'pay', 'read', 'cancel'] });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  key = c.body.secret.secret;

  // Own inventory: a tour with two departures of six places, and a managed fleet of two sedans.
  const pkg = await opsA.post('/api/admin/tours/packages').send({
    code: 'DIST-TREK', slug: 'dist-trek', title: 'Distribution trek', category: 'TREK', destination: 'Pokhara', region: 'Annapurna', durationDays: 2, durationHours: '',
    difficulty: 'EASY', summary: 'A short trek for the distribution test.', operatorKind: 'OWN', operatorName: 'YatraHyve', operatorPhone: '', operatorEmail: '',
    meetingPoint: 'Lakeside, Pokhara', startTime: '07:00', minAge: 0, maxTravellers: 8, itinerary: [{ day: 1, title: 'Start', description: 'Walk in.' }],
    inclusions: ['Permits'], exclusions: ['Insurance'], guideAvailable: false, guidePrice: null, guideNote: null, cancelFreeDays: 7, cancelChargePercent: 40,
  });
  expect(pkg.status, JSON.stringify(pkg.body)).toBe(201);
  pkgSlug = pkg.body.package.slug;
  for (const [k, n] of [['net', 25], ['allot', 26]] as const) {
    const d = await opsA.post(`/api/admin/tours/packages/${pkg.body.package.id}/departures`).send({ departureDate: day(n), startTime: '07:00', capacity: 6, adultPrice: 10_000, childPrice: null, note: '' });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    deps[k] = d.body.departure.id;
  }
  expect((await opsA.put(`/api/admin/tours/packages/${pkg.body.package.id}/status`).send({ status: 'PUBLISHED' })).status).toBe(200);
  const p = await opsA.post('/api/admin/rentals/partners').send({
    code: 'DIST-CABS', name: 'Distribution Test Cabs', phone: '014000000', email: null, places: ['KTM-CITY', 'KTM-AIRPORT'], driverHoursPerDay: 10, driverNote: null,
    inclusions: ['Vehicle and driver'], exclusions: ['Parking'], cancelFreeHours: 48, cancelChargePercent: 40,
    fleet: [{ category: 'SEDAN', vehicle: 'Suzuki Dzire or similar', seats: 3, bags: 2, airCon: true, vehicles: 2, dayRate: 4000, kmPerDay: 150, extraKmRate: 30, perKmRate: 40, minTransferFare: 1000, nightAllowance: 800, active: true }],
  });
  expect(p.status, JSON.stringify(p.body)).toBe(201);
  fleetId = p.body.partner.fleet[0].id;
});
afterAll(async () => {
  await h.close();
});

describe('distribution agreements in Operations', () => {
  it('creates an agreement, needs a colleague to activate it, and changes rates only while suspended', async () => {
    expect((await support.post('/api/admin/distribution/agreements').send({ agencyId: distId, rates: [{ productType: 'TOUR', marginPercent: 12 }], validFrom: day(0) })).status).toBe(403);
    expect((await opsA.post('/api/admin/distribution/agreements').send({ agencyId: distId, rates: [], validFrom: day(0) })).status).toBe(400);
    expect((await opsA.post('/api/admin/distribution/agreements').send({ agencyId: distId, rates: [{ productType: 'FLIGHT', marginPercent: 5 }], validFrom: day(0) })).status).toBe(400);
    const c = await opsA.post('/api/admin/distribution/agreements').send({ agencyId: distId, rates: [{ productType: 'TOUR', marginPercent: 12 }, { productType: 'RENTAL', marginPercent: 8 }], validFrom: day(0), validTo: day(365), notes: 'Signed 2026' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body.agreement).toMatchObject({ status: 'DRAFT', inForce: false, code: expect.stringMatching(/^DA-/), agency: { id: distId } });
    agreementId = c.body.agreement.id;
    expect((await opsB.post('/api/admin/distribution/agreements').send({ agencyId: distId, rates: [{ productType: 'TOUR', marginPercent: 1 }], validFrom: day(0) })).status).toBe(409);

    // Four eyes: whoever set the rates can't switch them on.
    const self = await opsA.post(`/api/admin/distribution/agreements/${agreementId}/activate`);
    expect(self.status).toBe(403);
    const on = await opsB.post(`/api/admin/distribution/agreements/${agreementId}/activate`);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body.agreement).toMatchObject({ status: 'ACTIVE', inForce: true, activatedBy: expect.any(String) });
    version = on.body.agreement.version;

    // Rates can't change while it's active.
    const body = { version, rates: [{ productType: 'TOUR', marginPercent: 15 }, { productType: 'RENTAL', marginPercent: 8 }], validFrom: day(0), validTo: day(365), notes: 'Signed 2026' };
    expect((await opsA.put(`/api/admin/distribution/agreements/${agreementId}`).send(body)).status).toBe(409);
    expect((await opsA.post(`/api/admin/distribution/agreements/${agreementId}/suspend`).send({ reason: 'no' })).status).toBe(400);
    const off = await opsA.post(`/api/admin/distribution/agreements/${agreementId}/suspend`).send({ reason: 'Rate review with the distributor' });
    expect(off.body.agreement).toMatchObject({ status: 'SUSPENDED', inForce: false, statusReason: 'Rate review with the distributor' });
    expect((await opsA.put(`/api/admin/distribution/agreements/${agreementId}`).send(body)).status).toBe(409); // stale version
    const edit = await opsA.put(`/api/admin/distribution/agreements/${agreementId}`).send({ ...body, version: off.body.agreement.version, rates: [{ productType: 'TOUR', marginPercent: 12 }, { productType: 'RENTAL', marginPercent: 8 }] });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect((await opsA.post(`/api/admin/distribution/agreements/${agreementId}/activate`)).status).toBe(403);
    expect((await opsB.post(`/api/admin/distribution/agreements/${agreementId}/activate`)).status).toBe(200);

    const list = await support.get('/api/admin/distribution/agreements');
    expect(list.status).toBe(403);
    const seen = await opsB.get('/api/admin/distribution/agreements?status=ACTIVE');
    expect(seen.body.agreements.map((g: { id: string }) => g.id)).toContain(agreementId);
    const actions = (await db().select({ a: schema.auditLogs.action }).from(schema.auditLogs).where(eq(schema.auditLogs.entityId, agreementId))).map((x) => x.a);
    expect(actions).toEqual(expect.arrayContaining(['distribution.agreement.create', 'distribution.agreement.activate', 'distribution.agreement.suspend', 'distribution.agreement.update']));
  });
});

describe('net rates', () => {
  it('prices own tours at the operator price plus the margin, with no commission, and books them from the wallet', async () => {
    const q = await v1.post('/tours/quote').send({ departureId: deps.net, adults: 1, children: 0 });
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    expect(q.body.quote).toMatchObject({ adultPrice: 11_200, total: 11_200, agencyCommission: 0 });
    const other = await otherPortal.post('/api/b2b/tours/quote').set(H).send({ departureId: deps.net, adults: 1, children: 0 });
    expect(other.status).toBe(200);
    expect(other.body.quote.total).not.toBe(11_200);

    const before = (await distPortal.get('/api/b2b/wallet')).body;
    const ref = await bookTour(deps.net, 1);
    const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    expect(b).toMatchObject({ distributionAgreementId: agreementId, agencyId: distId, netFareTotal: 10_000, totalAmount: 11_200, agencyCommissionTotal: 0 });
    const after = (await distPortal.get('/api/b2b/wallet')).body;
    // Settled from the agency's wallet at the net price.
    expect(before.wallet.balance - after.wallet.balance).toBeCloseTo(11_200, 2);
    // The quote keeps the agreement's terms; its line has no pricing-rule id.
    const [quote] = await db().select().from(schema.priceQuotes).where(eq(schema.priceQuotes.bookingId, b.id));
    expect((quote.rules as { distribution?: { code: string } }).distribution?.code).toMatch(/^DA-/);
  });

  it('stops net rates while the agreement is suspended', async () => {
    const off = await opsA.post(`/api/admin/distribution/agreements/${agreementId}/suspend`).send({ reason: 'Paused for the test' });
    expect(off.status).toBe(200);
    const q = await v1.post('/tours/quote').send({ departureId: deps.net, adults: 1, children: 0 });
    const other = await otherPortal.post('/api/b2b/tours/quote').set(H).send({ departureId: deps.net, adults: 1, children: 0 });
    expect(q.body.quote.total).toBe(other.body.quote.total);
    expect((await v1.get('/distribution/tours')).status).toBe(403);
    expect((await opsB.post(`/api/admin/distribution/agreements/${agreementId}/activate`)).status).toBe(200);
    expect((await v1.post('/tours/quote').send({ departureId: deps.net, adults: 1, children: 0 })).body.quote.total).toBe(11_200);
  });
});

describe('tour allotments', () => {
  it('keeps places for the distributor until the release date, and only for it', async () => {
    const bad = await opsA.post(`/api/admin/distribution/agreements/${agreementId}/allotments/tours`).send({ departureId: deps.allot, places: 7, releaseDays: 3 });
    expect(bad.status).toBe(409);
    expect(bad.body.error.details).toMatchObject({ room: 6 });
    const a = await opsA.post(`/api/admin/distribution/agreements/${agreementId}/allotments/tours`).send({ departureId: deps.allot, places: 4, releaseDays: 3 });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const allotId = a.body.allotments.tours[0].id as string;
    expect(a.body.allotments.tours[0]).toMatchObject({ places: 4, used: 0, released: false, releaseDate: expect.any(String) });

    expect(await publicPlaces(deps.allot)).toBe(2);
    expect(await portalPlaces(otherPortal, deps.allot)).toBe(2);
    expect(await portalPlaces(distPortal, deps.allot)).toBe(6);

    // Another agency takes the two places on general sale; a third is refused.
    const o1 = await otherPortal.post('/api/b2b/tours/bookings').set(H).set('Idempotency-Key', `o-${randomUUID()}`).send({ departureId: deps.allot, travellers: [traveller('Hari'), traveller('Gopal')], contact: contact() });
    expect(o1.status, JSON.stringify(o1.body)).toBe(201);
    const o2 = await otherPortal.post('/api/b2b/tours/bookings').set(H).set('Idempotency-Key', `o-${randomUUID()}`).send({ departureId: deps.allot, travellers: [traveller('Shyam')], contact: contact() });
    expect(o2.status).toBe(409);
    expect(o2.body.error.code).toBe('SEAT_UNAVAILABLE');

    // The distributor books from its allotment.
    await bookTour(deps.allot, 3);
    expect(await portalPlaces(distPortal, deps.allot)).toBe(1);
    const view = await opsA.get(`/api/admin/distribution/agreements/${agreementId}`);
    expect(view.body.allotments.tours[0]).toMatchObject({ places: 4, used: 3 });
    const feed = await v1.get('/distribution');
    expect(feed.body.allotments.tours[0]).toMatchObject({ places: 4, used: 3 });

    // Released: a release 120 days before a departure 26 days away has passed, so the unused place is on sale again.
    expect((await opsA.put(`/api/admin/distribution/agreements/${agreementId}/allotments/tours/${allotId}`).send({ places: 4, releaseDays: 120 })).status).toBe(200);
    expect(await publicPlaces(deps.allot)).toBe(1);
    expect((await opsA.put(`/api/admin/distribution/agreements/${agreementId}/allotments/tours/${allotId}`).send({ places: 4, releaseDays: 3 })).status).toBe(200);
    expect(await publicPlaces(deps.allot)).toBe(0);
    // Suspending the agreement stops keeping places.
    await opsA.post(`/api/admin/distribution/agreements/${agreementId}/suspend`).send({ reason: 'Paused for the test' });
    expect(await publicPlaces(deps.allot)).toBe(1);
    expect((await opsB.post(`/api/admin/distribution/agreements/${agreementId}/activate`)).status).toBe(200);
  });
});

describe('rental allotments and the feeds', () => {
  it('keeps a vehicle a day for the distributor, prices its rentals at the net rate and shows it in the feed', async () => {
    const r = await opsA.post(`/api/admin/distribution/agreements/${agreementId}/allotments/rentals`).send({ fleetId, startDate: day(30), endDate: day(35), vehicles: 1, releaseDays: 2 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.allotments.rentals[0]).toMatchObject({ vehicles: 1, used: 0, partnerName: 'Distribution Test Cabs' });
    expect((await opsA.post(`/api/admin/distribution/agreements/${agreementId}/allotments/rentals`).send({ fleetId, startDate: day(31), endDate: day(31), vehicles: 2, releaseDays: 0 })).status).toBe(409);

    const trip = { kind: 'HIRE', pickup: 'KTM-CITY', dropoff: 'KTM-CITY', pickupDate: day(31), pickupTime: '08:00', endDate: day(31), passengers: 2, bags: 1 };
    const own = (body: { offers: { supplier: string; offerId: string; price: number }[] }) => body.offers.find((o) => o.supplier === 'yatrahyve-rentals');
    // A customer books one of the two sedans; the other is kept for the distributor.
    const v = supertest.agent(h.app);
    const s1 = await v.post('/api/rentals/search').set(H).send(trip);
    expect(own(s1.body)).toBeDefined();
    const c = await v.post('/api/rentals/bookings').set(H).set('Idempotency-Key', `c-${randomUUID()}`).send({ offerId: own(s1.body)!.offerId, lead: { title: 'Mr', firstName: 'Ram', lastName: 'Sharma' }, pickupAddress: 'Thamel', contact: contact() });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const ref = c.body.booking.reference;
    await db().update(schema.bookings).set({ status: 'PAYMENT_SUCCESS' }).where(eq(schema.bookings.reference, ref)); // the customer's payment
    await db().insert(schema.rentalAllocations).values({ fleetId, reference: `CUST-${ref}`, startDate: day(31), endDate: day(31), pickupAt: new Date(`${day(31)}T08:00:00+05:45`), total: 4000, cancelFreeHours: 48, cancelChargePercent: 40, status: 'CONFIRMED', confirmation: `RN-${ref.slice(-6)}`, confirmedAt: new Date() });
    expect(own((await v.post('/api/rentals/search').set(H).send(trip)).body)).toBeUndefined();
    expect(own((await otherPortal.post('/api/b2b/rentals/search').set(H).send(trip)).body)).toBeUndefined();

    // The distributor still sees its sedan, at the operator's price plus 8%.
    const mine = own((await v1.post('/rentals/search').send(trip)).body);
    expect(mine).toBeDefined();
    expect(mine!.price).toBe(4320);
    const feed = await v1.get(`/distribution/rentals?from=${day(30)}&to=${day(32)}`);
    expect(feed.status, JSON.stringify(feed.body)).toBe(200);
    const sedan = feed.body.partners.find((p: { code: string }) => p.code === 'DIST-CABS').fleet[0];
    expect(sedan.netRates).toMatchObject({ dayRate: 4320, perKmRate: 43.2 });
    expect(sedan.availability).toEqual([
      { date: day(30), free: 2 },
      { date: day(31), free: 1 },
      { date: day(32), free: 2 },
    ]);
    const b = await v1.post('/rentals/bookings').send({ offerId: mine!.offerId, lead: { title: 'Ms', firstName: 'Gita', lastName: 'Rai' }, pickupAddress: 'Durbar Marg', contact: contact() });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const dref = b.body.booking.reference;
    expect((await v1.post(`/bookings/${dref}/pay`).send({ method: 'wallet' })).status).toBe(200);
    await waitFor(async () => (await v1.get(`/bookings/${dref}`)).body.booking.status, (s) => s === 'TICKETED');
    const [alloc] = await db().select().from(schema.rentalAllocations).where(and(eq(schema.rentalAllocations.fleetId, fleetId), eq(schema.rentalAllocations.agencyId, distId)));
    expect(alloc).toBeDefined();
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, dref));
    expect(row).toMatchObject({ distributionAgreementId: agreementId, netFareTotal: 4000, totalAmount: 4320 });
    expect((await v1.get('/distribution')).body.allotments.rentals[0]).toMatchObject({ used: 1 });
  });

  it('feeds tours with content, net departure prices and allotments, and refuses agencies without an agreement', async () => {
    const f = await v1.get('/distribution/tours');
    expect(f.status, JSON.stringify(f.body)).toBe(200);
    const pkg = f.body.packages.find((p: { slug: string }) => p.slug === pkgSlug);
    expect(pkg).toMatchObject({ itinerary: expect.any(Array), inclusions: ['Permits'], updatedAt: expect.any(String) });
    const dep = pkg.departureList.find((d: { id: string }) => d.id === deps.allot);
    expect(dep).toMatchObject({ adultPrice: 11_200, allotment: { places: 4 } });
    expect(pkg.departureList.find((d: { id: string }) => d.id === deps.net).allotment).toBeNull();
    expect((await v1.get(`/distribution/tours?updatedSince=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`)).body.packages).toEqual([]);
    expect((await v1.get('/distribution/rentals?from=2027-01-01&to=2027-06-01')).status).toBe(400);

    expect((await otherPortal.get('/api/b2b/distribution')).body).toMatchObject({ agreement: null });
    expect((await otherPortal.get('/api/b2b/distribution/tours')).status).toBe(403);
    const mine = await distPortal.get('/api/b2b/distribution');
    expect(mine.body.agreement).toMatchObject({ status: 'ACTIVE', inForce: true, rates: expect.arrayContaining([{ productType: 'TOUR', marginPercent: 12 }]) });
    expect(mine.body.agreement.createdBy).toBeUndefined();
  });
});

describe('sales per distributor', () => {
  it('reports bookings, confirmations, net sales and margin by distributor and product, with a CSV', async () => {
    expect((await support.get(`/api/admin/distribution/sales?from=${day(0)}&to=${day(0)}`)).status).toBe(403);
    const r = await opsB.get(`/api/admin/distribution/sales?from=${day(-1)}&to=${day(0)}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const tours = r.body.rows.find((x: { productType: string }) => x.productType === 'TOUR');
    expect(tours).toMatchObject({ agreementId, agency: { id: distId }, bookings: 2, confirmed: 2, netSales: 11_200 * 4, operatorCost: 10_000 * 4, margin: 1_200 * 4, travellersOrVehicles: 4 });
    const rentals = r.body.rows.find((x: { productType: string }) => x.productType === 'RENTAL');
    expect(rentals).toMatchObject({ bookings: 1, confirmed: 1, netSales: 4320, margin: 320, travellersOrVehicles: 1 });
    expect(r.body.rows.every((x: { agency: { id: string } }) => x.agency.id !== otherId)).toBe(true);
    const csv = await opsB.get(`/api/admin/distribution/sales?from=${day(-1)}&to=${day(0)}&format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toMatch(/Tours and activities/);
  });

  it('ends an agreement for good and frees its allotments', async () => {
    const e = await opsA.post(`/api/admin/distribution/agreements/${agreementId}/end`).send({ reason: 'Contract ended' });
    expect(e.status).toBe(200);
    expect(e.body.agreement).toMatchObject({ status: 'ENDED', inForce: false });
    expect((await opsB.post(`/api/admin/distribution/agreements/${agreementId}/activate`)).status).toBe(409);
    expect(await publicPlaces(deps.allot)).toBe(1);
    expect((await v1.get('/distribution')).body.agreement).toBeNull();
    // A new agreement can now be made for the agency.
    expect((await opsA.post('/api/admin/distribution/agreements').send({ agencyId: distId, rates: [{ productType: 'TOUR', marginPercent: 10 }], validFrom: day(0) })).status).toBe(201);
  });
});
