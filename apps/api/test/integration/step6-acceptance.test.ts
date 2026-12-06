import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgencyReport, AgencyWalletView, BookingSummary, BusTrip, SalesReport } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup, runLedgerCheck } from '../../src/modules/ledger/ledger.service';
import { syncEsimCatalogues } from '../../src/modules/esim/esim.service';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * Step 6 acceptance (6.8): every new product, on both channels, end to end over HTTP —
 * search → quote → book → pay (the test gateway for customers, the wallet for agencies) → deliver → document →
 * cancel → refund, with the tax invoice and credit note, the agency's commission (earned and taken back), the
 * ledger, and Operations' and the agency's reports. Then flights and buses still work beside them, and agencies and
 * customers only ever reach their own bookings.
 *
 * Suppliers: the test eSIM, international flight, hotel, insurer and rental suppliers, an own tour package created
 * in Operations, the Buddha Air sandbox stub and the mock bus operator.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `pw-${randomUUID()}`;
const USD = 136;
const day = (n: number) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const NEW_PRODUCTS = ['ESIM', 'INTL', 'HOTEL', 'TOUR', 'INSURANCE', 'RENTAL'] as const;
type Product = (typeof NEW_PRODUCTS)[number];
const PRODUCT_TYPE: Record<Product, string> = { ESIM: 'ESIM', INTL: 'FLIGHT', HOTEL: 'HOTEL', TOUR: 'TOUR', INSURANCE: 'INSURANCE', RENTAL: 'RENTAL' };

type Ops = Awaited<ReturnType<typeof opsAgent>>;
type Agent = ReturnType<typeof supertest.agent>;
let h: Harness;
let ops: Ops; // Operations Manager: products, tours
let fm: Ops; // Finance Manager: approves refunds
let fm2: Ops; // a second Finance Manager: the checker
let fe: Ops; // Finance Executive: pays refunds out
let analyst: Ops; // Reporting Analyst
let agencyA: Agent;
let agencyB: Agent;
let agencyAId = '';
let tourDepartureId = '';

/** Bookings made in this run, by product and channel. */
const made: Record<string, { ref: string; v?: Visitor; total: number; commission: number }> = {};

function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;
const contact = (tag: string) => ({ name: 'Sita Rai', email: `acc6-${tag}-${randomUUID().slice(0, 6)}@example.com`, phone: '9841000000' });
const key = () => ({ 'Idempotency-Key': randomUUID() });

let passportSeq = 0;
const passport = () => ({ type: 'PASSPORT', number: `PA${String(2_000_000 + ++passportSeq)}`, country: 'NP', expiry: '2032-01-31' });
/** A date of birth that makes someone `age` on `on`. */
const bornAged = (age: number, on: string) => {
  const [y, m, d] = on.split('-').map(Number);
  return new Date(Date.UTC(y - age, m - 1, d - 10)).toISOString().slice(0, 10);
};

// ---------------------------------------------------------------- one booking per product, on either channel

/**
 * Search, quote and book one product. `base` is '/api' for a customer and '/api/b2b' for an agency. Returns the
 * booking as made (before payment).
 */
async function bookProduct(p: Product, base: '/api' | '/api/b2b', send: Send) {
  const ok = (r: supertest.Response, code = 200) => {
    expect(r.status, `${p}: ${JSON.stringify(r.body)}`).toBe(code);
    return r.body;
  };
  const tag = `${p}-${base === '/api' ? 'b2c' : 'b2b'}`.toLowerCase();
  switch (p) {
    case 'ESIM': {
      const pkg = ok(await send('get', `${base}/esim/packages?destination=TH`)).packages[0];
      if (base === '/api/b2b') ok(await send('post', `${base}/esim/quote`, { packageId: pkg.id, quantity: 1 }));
      return ok(await send('post', `${base}/esim/bookings`, { packageId: pkg.id, quantity: 1, contact: contact(tag) }, key()), 201);
    }
    case 'INTL': {
      const s = ok(await send('post', `${base}/intl-flights/search`, { origin: 'KTM', destination: 'DXB', departureDate: day(30), adults: 1 }));
      const offer = s.offers[0];
      ok(await send('post', `${base}/intl-flights/offers/${offer.offerId}/price`, {}));
      const pax = { paxType: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Sharma', gender: 'MALE', nationality: 'NP', dateOfBirth: '1990-04-12', document: passport() };
      return ok(await send('post', `${base}/intl-flights/bookings`, { offerId: offer.offerId, passengers: [pax], contact: contact(tag) }, key()), 201);
    }
    case 'HOTEL': {
      const stay = { destination: 'KTM', checkIn: day(30), checkOut: day(32), rooms: [{ adults: 2, childAges: [] }] };
      const hotel = ok(await send('post', `${base}/hotels/search`, stay)).hotels[0];
      const rate = ok(await send('post', `${base}/hotels/${encodeURIComponent(hotel.hotelId)}/rates`, stay)).rates.find((r: { refundable: boolean }) => r.refundable);
      ok(await send('post', `${base}/hotels/rates/${rate.offerId}/check`, {}));
      return ok(await send('post', `${base}/hotels/bookings`, { offerId: rate.offerId, rooms: [{ leadGuest: { title: 'Mr', firstName: 'Ram', lastName: 'Sharma' } }], contact: contact(tag) }, key()), 201);
    }
    case 'TOUR': {
      ok(await send('post', `${base}/tours/quote`, { departureId: tourDepartureId, adults: 1, children: 0 }));
      return ok(await send('post', `${base}/tours/bookings`, { departureId: tourDepartureId, travellers: [{ type: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Sharma' }], contact: contact(tag) }, key()), 201);
    }
    case 'INSURANCE': {
      const start = day(20);
      const q = ok(await send('post', `${base}/insurance/quote`, { countries: ['TH'], startDate: start, endDate: day(30), ages: [34] }));
      const plan = q.plans.find((x: { tier: string }) => x.tier === 'STANDARD');
      ok(await send('post', `${base}/insurance/offers/${plan.offerId}/price`, { options: [] }));
      const traveller = { title: 'Mr', firstName: 'Ram', lastName: 'Sharma', dateOfBirth: bornAged(34, start), nationality: 'NP', document: passport() };
      return ok(await send('post', `${base}/insurance/bookings`, { offerId: plan.offerId, options: [], travellers: [traveller], declaration: true, contact: contact(tag) }, key()), 201);
    }
    case 'RENTAL': {
      const s = ok(await send('post', `${base}/rentals/search`, { kind: 'TRANSFER', pickup: 'KTM-AIRPORT', dropoff: 'PKR-CITY', pickupDate: day(30), pickupTime: '09:00', passengers: 2, bags: 2 }));
      const offer = s.offers.find((o: { supplier: string; category: string }) => o.supplier === 'mock-rental' && o.category === 'SEDAN');
      ok(await send('post', `${base}/rentals/offers/${offer.offerId}/check`, {}));
      return ok(await send('post', `${base}/rentals/bookings`, { offerId: offer.offerId, lead: { title: 'Mr', firstName: 'Ram', lastName: 'Sharma' }, pickupAddress: 'Arrivals hall, Tribhuvan International Airport', contact: contact(tag) }, key()), 201);
    }
  }
}

type Send = (method: 'get' | 'post', url: string, body?: object, headers?: Record<string, string>) => Promise<supertest.Response>;
const asVisitor = (v: Visitor): Send => (method, url, body, headers) => (method === 'get' ? v.get(url) : v.post(url).set(headers ?? {}).send(body ?? {}));
const asAgency = (a: Agent): Send => (method, url, body, headers) => (method === 'get' ? a.get(url) : a.post(url).set(H).set(headers ?? {}).send(body ?? {}));

async function payByGateway(v: Visitor, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

const bookingRow = async (ref: string) => (await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref)))[0];
const invoicesOf = async (ref: string) => (await db().select().from(schema.invoices).where(eq(schema.invoices.bookingId, (await bookingRow(ref)).id))).map((i) => i.kind).sort();
const journalKinds = async (ref: string) => (await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.bookingId, (await bookingRow(ref)).id))).map((j) => j.kind).sort();
const walletA = async () => ((await agencyA.get('/api/b2b/wallet')).body as AgencyWalletView).wallet;

/** Approve and pay out the refund for a cancelled booking, then wait for REFUNDED. */
async function settleRefund(ref: string, read: () => Promise<BookingSummary>) {
  const [rf] = (await fm.get(`/api/admin/refunds?q=${ref}`)).body.refunds as { id: string; status: string; amount: number }[];
  expect(rf, `refund for ${ref}`).toBeDefined();
  if (rf.status === 'REQUESTED') expect((await fm.post(`/api/admin/refunds/${rf.id}/approve`).send({ note: 'Supplier terms checked' })).status).toBe(200);
  const pay = await fe.post(`/api/admin/refunds/${rf.id}/process`).send({ gatewayReference: `ACC6-${ref}` });
  if (pay.status === 202) expect((await fm2.post(`/api/admin/approvals/${pay.body.approval.id}/approve`).send({})).status).toBe(200);
  else expect(pay.status, JSON.stringify(pay.body)).toBe(200);
  const b = await waitFor(read, (x) => x.status === 'REFUNDED');
  expect(b.status, `${ref} refunded`).toBe('REFUNDED');
  return rf.amount;
}

async function makeAgency(name: string, email: string, amount: number) {
  const staff = await insertStaff(h.db, `acc6.${name.toLowerCase()}@x.test`, 'AGENCY_MANAGER', PW);
  const a = await createAgency({ legalName: `${name} Travels Pvt Ltd`, email }, staff.id);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email, fullName: `${name} Owner`, password: PW, roleCodes: ['AGENCY_ADMIN'] });
  const t = await requestTopup({ agencyId: a.id, amount, method: 'BANK_TRANSFER', bankReference: `ACC6-${name}`, depositedAt: null, note: null, by: { staffId: staff.id } });
  const fin = await insertStaff(h.db, `acc6.${name.toLowerCase()}.fin@x.test`, 'FINANCE_MANAGER', PW);
  await decideTopup(t.id, true, fin.id, 'received');
  const agent = supertest.agent(h.app);
  expect((await agent.post('/api/b2b/auth/login').set(H).send({ email, password: PW })).status).toBe(200);
  return { id: a.id, agent };
}

beforeAll(async () => {
  h = await createHarness();
  MockBusSupplier.reset();
  ops = await opsAgent(h.app, h.db, 'acc6.ops@x.test', 'OPERATIONS_MANAGER');
  fm = await opsAgent(h.app, h.db, 'acc6.fm@x.test', 'FINANCE_MANAGER');
  fm2 = await opsAgent(h.app, h.db, 'acc6.fm2@x.test', 'FINANCE_MANAGER');
  fe = await opsAgent(h.app, h.db, 'acc6.fe@x.test', 'FINANCE_EXECUTIVE');
  analyst = await opsAgent(h.app, h.db, 'acc6.analyst@x.test', 'REPORTING_ANALYST');

  // An approved US dollar rate for the suppliers that price in USD (6.1).
  const setter = await insertStaff(h.db, 'acc6.fx@x.test', 'FINANCE_MANAGER', PW);
  await db().insert(schema.exchangeRates).values({ currency: 'USD', rate: USD, bufferPercent: 0, maxAgeDays: 30, source: 'test', effectiveFrom: new Date(Date.now() - 60_000), setBy: setter.id, approvedBy: setter.id });
  // Insurance is off until Operations names the authorisation (6.6).
  expect((await ops.put('/api/admin/products/INSURANCE').send({ B2C: true, B2B: true, note: 'Test environment: insurer agency agreement TEST-001' })).status).toBe(200);
  expect((await syncEsimCatalogues(h.ctx))[0]).toMatchObject({ ok: true });
  // An own tour package with one departure (6.5).
  const pkg = await ops.post('/api/admin/tours/packages').send({
    code: 'ACC6-TREK',
    slug: 'acc6-trek',
    title: 'Acceptance trek',
    category: 'TREK',
    destination: 'Pokhara',
    region: 'Annapurna',
    durationDays: 2,
    durationHours: '',
    difficulty: 'EASY',
    summary: 'A short trek for the acceptance test.',
    operatorKind: 'OWN',
    operatorName: 'YatraHyve',
    operatorPhone: '',
    operatorEmail: '',
    meetingPoint: 'Lakeside, Pokhara',
    startTime: '07:00',
    minAge: 0,
    maxTravellers: 8,
    itinerary: [{ day: 1, title: 'Start', description: 'Walk in.' }],
    inclusions: ['Permits'],
    exclusions: ['Insurance'],
    guideAvailable: false,
    guidePrice: null,
    guideNote: null,
    cancelFreeDays: 7,
    cancelChargePercent: 40,
  });
  expect(pkg.status, JSON.stringify(pkg.body)).toBe(201);
  const dep = await ops.post(`/api/admin/tours/packages/${pkg.body.package.id}/departures`).send({ departureDate: day(25), startTime: '07:00', capacity: 10, adultPrice: 8000, childPrice: null, note: '' });
  expect(dep.status, JSON.stringify(dep.body)).toBe(201);
  tourDepartureId = dep.body.departure.id;
  expect((await ops.put(`/api/admin/tours/packages/${pkg.body.package.id}/status`).send({ status: 'PUBLISHED' })).status).toBe(200);

  // YatraHyve's B2B pricing: a markup over the supplier price, and the agency's commission out of it.
  await db().insert(schema.pricingRules).values(
    (['FLIGHT', 'BUS', 'ESIM', 'HOTEL', 'TOUR', 'INSURANCE', 'RENTAL'] as const).flatMap((productType) => [
      { name: `Acc6 B2B markup ${productType}`, kind: 'MARKUP' as const, calc: 'PERCENT' as const, value: 10, productType, channel: 'B2B' as const, status: 'ACTIVE' as const, publishedAt: new Date() },
      { name: `Acc6 B2B commission ${productType}`, kind: 'AGENCY_COMMISSION' as const, calc: 'PERCENT' as const, value: 5, productType, channel: 'B2B' as const, status: 'ACTIVE' as const, publishedAt: new Date() },
    ]),
  );

  const a = await makeAgency('Everest', 'owner@acc6-everest.test', 3_000_000);
  agencyA = a.agent;
  agencyAId = a.id;
  agencyB = (await makeAgency('Lumbini', 'owner@acc6-lumbini.test', 500_000)).agent;
});
afterAll(async () => h.close());

describe('Step 6 acceptance: every new product on the consumer site', () => {
  it.each(NEW_PRODUCTS)('%s: search, quote, book, pay by gateway, delivered with its document and tax invoice', async (p) => {
    const v = visitor();
    const b = (await bookProduct(p, '/api', asVisitor(v))).booking as BookingSummary;
    expect(b.productType).toBe(PRODUCT_TYPE[p]);
    await payByGateway(v, b.reference);
    const done = await waitFor(async () => (await v.get(`/api/bookings/${b.reference}`)).body.booking as BookingSummary, (x) => x.status === 'TICKETED');
    expect(done.status, `${p} delivered`).toBe('TICKETED');
    expect(done.payments.find((x) => x.status === 'SUCCESS')?.amount).toBe(done.totalAmount);
    const doc = await v.get(`/api/bookings/${b.reference}/eticket.pdf`).buffer(true);
    expect(doc.status, `${p} document`).toBe(200);
    expect(doc.headers['content-type']).toBe('application/pdf');
    expect(doc.headers['content-disposition']).toContain(b.reference);
    expect(await waitFor(() => invoicesOf(b.reference), (k) => k.includes('INVOICE'))).toEqual(['INVOICE']);
    expect(await journalKinds(b.reference)).toEqual(expect.arrayContaining(['PAYMENT_CAPTURED', 'BOOKING_TICKETED']));
    // Another browser can't open it, nor its document.
    const stranger = visitor();
    expect((await stranger.get(`/api/bookings/${b.reference}`)).status).toBe(404);
    expect((await stranger.get(`/api/bookings/${b.reference}/eticket.pdf`)).status).toBe(404);
    made[`${p}:B2C`] = { ref: b.reference, v, total: done.totalAmount, commission: 0 };
  });

  it.each(NEW_PRODUCTS)('%s: cancelled under the supplier’s terms and refunded, with a credit note', async (p) => {
    const { ref, v } = made[`${p}:B2C`];
    const read = async () => (await v!.get(`/api/bookings/${ref}`)).body.booking as BookingSummary;
    const q = (await v!.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    if (p === 'ESIM') {
      // A delivered eSIM can't be cancelled.
      expect(q.mode).toBe('NONE');
      expect((await v!.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Changed plans' })).status).toBeGreaterThanOrEqual(400);
      return;
    }
    expect(['INSTANT', 'FREE'], `${p} quote ${JSON.stringify(q)}`).toContain(q.mode);
    const c = await v!.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Trip postponed' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const refunded = await settleRefund(ref, read);
    expect(refunded).toBeCloseTo(q.refundAmount, 2);
    expect(await waitFor(() => invoicesOf(ref), (k) => k.includes('CREDIT_NOTE'))).toEqual(['CREDIT_NOTE', 'INVOICE']);
    expect(await journalKinds(ref)).toEqual(expect.arrayContaining(['PAYMENT_CAPTURED', 'BOOKING_TICKETED']));
  });
});

describe('Step 6 acceptance: every new product in the Business portal', () => {
  it.each(NEW_PRODUCTS)('%s: books for a customer with commission, pays from the wallet, delivered with document and invoice', async (p) => {
    const before = await walletA();
    const r = await bookProduct(p, '/api/b2b', asAgency(agencyA));
    const ref = r.booking.reference as string;
    expect(r.money.commission, `${p} commission`).toBeGreaterThan(0);
    const paid = await agencyA.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const done = await waitFor(async () => (await agencyA.get(`/api/b2b/bookings/${ref}`)).body, (d) => d.booking.status === 'TICKETED' && d.invoices.length === 1);
    expect(done.booking.status, `${p} delivered`).toBe('TICKETED');
    expect(done.booking.productType).toBe(PRODUCT_TYPE[p]);
    expect(done.money.commission).toBe(r.money.commission);
    const doc = await agencyA.get(`/api/b2b/bookings/${ref}/eticket.pdf`).buffer(true);
    expect(doc.status, `${p} document`).toBe(200);
    expect(doc.headers['content-type']).toBe('application/pdf');
    expect((await agencyA.get(`/api/b2b/bookings/${ref}/invoices/${done.invoices[0].id}/pdf`)).status).toBe(200);
    // Paid the agency price, and the commission credited once delivered.
    await waitFor(() => journalKinds(ref), (k) => k.includes('BOOKING_TICKETED'));
    expect(await journalKinds(ref)).toEqual(['BOOKING_TICKETED', 'WALLET_BOOKING_DEBIT']);
    expect((await walletA()).balance).toBeCloseTo(before.balance - done.booking.totalAmount + r.money.commission, 2);
    made[`${p}:B2B`] = { ref, total: done.booking.totalAmount, commission: r.money.commission };
  });

  it.each(NEW_PRODUCTS)('%s: cancelled from the portal, refunded to the wallet, and the commission taken back', async (p) => {
    const { ref, commission } = made[`${p}:B2B`];
    const read = async () => (await agencyA.get(`/api/b2b/bookings/${ref}`)).body.booking as BookingSummary;
    const q = (await agencyA.get(`/api/b2b/bookings/${ref}/cancellation`)).body.quote;
    if (p === 'ESIM') {
      expect(q.mode).toBe('NONE');
      return;
    }
    expect(['INSTANT', 'FREE'], `${p} quote ${JSON.stringify(q)}`).toContain(q.mode);
    const before = await walletA();
    const c = await agencyA.post(`/api/b2b/bookings/${ref}/cancel`).set(H).send({ reason: 'Customer postponed' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const refunded = await settleRefund(ref, read);
    await waitFor(() => journalKinds(ref), (k) => k.includes('COMMISSION_REVERSED') && k.includes('WALLET_REFUND_CREDIT'));
    expect(await journalKinds(ref)).toEqual(['BOOKING_TICKETED', 'COMMISSION_REVERSED', 'REFUND_QUEUED', 'WALLET_BOOKING_DEBIT', 'WALLET_REFUND_CREDIT']);
    expect((await walletA()).balance).toBeCloseTo(before.balance + refunded - commission, 2);
    const d = await waitFor(async () => (await agencyA.get(`/api/b2b/bookings/${ref}`)).body, (x) => x.invoices.length === 2);
    expect(d.invoices.map((i: { kind: string }) => i.kind).sort()).toEqual(['CREDIT_NOTE', 'INVOICE']);
    expect(d.money.commissionReversed).toBe(true);
  });
});

describe('Step 6 acceptance: flights and buses still work beside the new products', () => {
  it('a customer books and pays a domestic flight and a bus; both are ticketed', async () => {
    const v = visitor();
    const s = await v.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const f = await v
      .post('/api/bookings')
      .set(key())
      .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Asha', lastName: 'Gurung', gender: 'FEMALE', nationality: 'NP' }], contact: contact('flight-b2c') });
    expect(f.status, JSON.stringify(f.body)).toBe(201);
    const bus = await busBooking((u, body) => v.post(u).set(key()).send(body), (u) => v.get(u), 'bus-b2c');
    for (const ref of [f.body.booking.reference, bus]) {
      await payByGateway(v, ref);
      expect((await waitFor(async () => (await v.get(`/api/bookings/${ref}`)).body.booking as BookingSummary, (x) => x.status === 'TICKETED')).status).toBe('TICKETED');
      expect((await v.get(`/api/bookings/${ref}/eticket.pdf`)).status).toBe(200);
    }
    made['FLIGHT:B2C'] = { ref: f.body.booking.reference, total: 0, commission: 0 };
    made['BUS:B2C'] = { ref: bus, total: 0, commission: 0 };
  });

  it('an agency books a domestic flight and a bus from the wallet, with commission', async () => {
    const s = await agencyA.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(21), tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const f = await agencyA
      .post('/api/b2b/flights/bookings')
      .set(H)
      .set(key())
      .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Pemba', lastName: 'Sherpa', gender: 'MALE', nationality: 'NP' }], contact: contact('flight-b2b') });
    expect(f.status, JSON.stringify(f.body)).toBe(201);
    expect(f.body.money.commission).toBeGreaterThan(0);
    const bus = await busBooking((u, body) => agencyA.post(u.replace('/api/', '/api/b2b/')).set(H).set(key()).send(body), (u) => agencyA.get(u.replace('/api/', '/api/b2b/')), 'bus-b2b');
    for (const ref of [f.body.booking.reference as string, bus]) {
      expect((await agencyA.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' })).status).toBe(200);
      expect((await waitFor(async () => (await agencyA.get(`/api/b2b/bookings/${ref}`)).body.booking as BookingSummary, (x) => x.status === 'TICKETED')).status).toBe('TICKETED');
      await waitFor(() => journalKinds(ref), (k) => k.includes('BOOKING_TICKETED'));
    }
    made['FLIGHT:B2B'] = { ref: f.body.booking.reference, total: 0, commission: 0 };
    made['BUS:B2B'] = { ref: bus, total: 0, commission: 0 };
  });
});

async function busBooking(post: (u: string, body: object) => Promise<supertest.Response>, get: (u: string) => Promise<supertest.Response>, tag: string) {
  const s = await get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(15)}`);
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const trip = s.body.trips[0] as BusTrip;
  const seats = (await get(`/api/bus/trips/${trip.tripId}/seats`)).body.seats as { number: string; status: string; womenOnly: boolean }[];
  const seat = seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const r = await post('/api/bus/bookings', {
    tripId: trip.tripId,
    boardingPointId: trip.boardingPoints[0].id,
    droppingPointId: trip.droppingPoints.at(-1)!.id,
    passengers: [{ seatNumber: seat.number, title: 'Ms', firstName: 'Dolma', lastName: 'Lama', gender: 'FEMALE', age: 40 }],
    contact: contact(tag),
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.booking.reference as string;
}

describe('Step 6 acceptance: agencies only reach their own bookings', () => {
  it('another agency can’t open, download, cancel or list them, nor book the first agency’s offers', async () => {
    for (const p of NEW_PRODUCTS) {
      const { ref } = made[`${p}:B2B`];
      expect((await agencyB.get(`/api/b2b/bookings/${ref}`)).status, `${p} detail`).toBe(404);
      expect((await agencyB.get(`/api/b2b/bookings/${ref}/eticket.pdf`)).status, `${p} document`).toBe(404);
      expect((await agencyB.get(`/api/b2b/bookings/${ref}/cancellation`)).status, `${p} quote`).toBe(404);
      expect((await agencyB.post(`/api/b2b/bookings/${ref}/cancel`).set(H).send({ reason: 'Not mine' })).status, `${p} cancel`).toBe(404);
      expect((await agencyB.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' })).status, `${p} pay`).toBe(404);
    }
    const list = (await agencyB.get('/api/b2b/bookings')).body.items as { reference: string }[];
    expect(list).toEqual([]);
    expect(((await agencyB.get('/api/b2b/reports?by=product')).body as AgencyReport).rows.every((r) => r.bookings === 0)).toBe(true);

    // An offer priced for one agency can't be opened, checked or booked by another, nor by a customer.
    const rental = (await agencyA.post('/api/b2b/rentals/search').set(H).send({ kind: 'TRANSFER', pickup: 'KTM-AIRPORT', dropoff: 'PKR-CITY', pickupDate: day(40), pickupTime: '10:00', passengers: 1, bags: 1 })).body.offers[0];
    const stay = { destination: 'KTM', checkIn: day(40), checkOut: day(41), rooms: [{ adults: 1, childAges: [] }] };
    const hotel = (await agencyA.post('/api/b2b/hotels/search').set(H).send(stay)).body.hotels[0];
    const rate = (await agencyA.post(`/api/b2b/hotels/${encodeURIComponent(hotel.hotelId)}/rates`).set(H).send(stay)).body.rates[0];
    const intl = (await agencyA.post('/api/b2b/intl-flights/search').set(H).send({ origin: 'KTM', destination: 'DXB', departureDate: day(40), adults: 1 })).body.offers[0];
    const plan = (await agencyA.post('/api/b2b/insurance/quote').set(H).send({ countries: ['TH'], startDate: day(40), endDate: day(45), ages: [30] })).body.plans[0];
    const lead = { title: 'Mr', firstName: 'Hari', lastName: 'Thapa' };
    const attempts: [string, string, object][] = [
      ['rental check', '/rentals/offers/' + rental.offerId + '/check', {}],
      ['rental book', '/rentals/bookings', { offerId: rental.offerId, lead, pickupAddress: 'Arrivals hall', contact: contact('steal') }],
      ['hotel check', '/hotels/rates/' + rate.offerId + '/check', {}],
      ['hotel book', '/hotels/bookings', { offerId: rate.offerId, rooms: [{ leadGuest: lead }], contact: contact('steal') }],
      ['intl price', '/intl-flights/offers/' + intl.offerId + '/price', {}],
      ['insurance price', '/insurance/offers/' + plan.offerId + '/price', { options: [] }],
    ];
    for (const [what, path, body] of attempts) {
      const other = await agencyB.post('/api/b2b' + path).set(H).set(key()).send(body);
      expect(other.status, `another agency: ${what} ${JSON.stringify(other.body)}`).toBe(410);
      const customer = await visitor().post('/api' + path).set(key()).send(body);
      expect(customer.status, `a customer: ${what} ${JSON.stringify(customer.body)}`).toBe(410);
    }
    expect((await agencyB.get(`/api/b2b/rentals/offers/${rental.offerId}`)).status).toBe(410);
    expect((await agencyB.get(`/api/b2b/insurance/offers/${plan.offerId}`)).status).toBe(410);
    expect((await visitor().get(`/api/insurance/offers/${plan.offerId}`)).status).toBe(410);
    // The first agency can still book its own offer, at the price it was shown.
    const own = await agencyA.post('/api/b2b/rentals/bookings').set(H).set(key()).send({ offerId: rental.offerId, lead, pickupAddress: 'Arrivals hall', contact: contact('own') });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    expect(own.body.booking.totalAmount).toBe(rental.price);
    // Insurance can be linked only to the agency's own trips.
    expect((await agencyB.get(`/api/b2b/insurance/trip/${made['TOUR:B2B'].ref}`)).status).toBe(404);
  });
});

describe('Step 6 acceptance: reports and books', () => {
  it('Operations’ report counts every product on both channels; the agency’s agrees; the ledger balances', async () => {
    const rep = (await analyst.get(`/api/admin/reports?from=${day(-1)}&to=${day(1)}`)).body as SalesReport;
    const row = (k: string) => rep.products.find((x) => x.key === k);
    for (const k of ['ESIM', 'HOTEL', 'TOUR', 'INSURANCE', 'RENTAL', 'BUS']) expect(row(k)?.sold, k).toBeGreaterThanOrEqual(2);
    // Domestic and international flights both count as FLIGHT: two of each.
    expect(row('FLIGHT')?.sold).toBeGreaterThanOrEqual(4);
    for (const k of ['HOTEL', 'TOUR', 'INSURANCE', 'RENTAL']) expect(row(k)?.refunds, `${k} refunds`).toBe(2);
    expect(row('ESIM')?.refunds).toBe(0);
    expect(rep.channels.map((c) => c.key).sort()).toEqual(['B2B', 'B2C']);
    const agencyRow = rep.agencies.find((a) => a.label.includes('Everest'));
    expect(agencyRow?.agencyCommission).toBeGreaterThan(0);
    expect((await analyst.get(`/api/admin/reports/export?view=products&from=${day(-1)}&to=${day(1)}`)).status).toBe(200);

    const mine = (await agencyA.get(`/api/b2b/reports?by=product&from=${day(-1)}&to=${day(1)}`)).body as AgencyReport;
    for (const k of ['ESIM', 'FLIGHT', 'HOTEL', 'TOUR', 'INSURANCE', 'RENTAL', 'BUS']) expect(mine.rows.find((x) => x.key === k)?.bookings, k).toBeGreaterThan(0);
    const fromOps = rep.agencies.find((a) => a.label.includes('Everest'))!;
    expect(mine.totals.bookings).toBe(fromOps.bookings);

    expect((await runLedgerCheck()).ok).toBe(true);
    // Every agency booking is the first agency's, and every one has its tax invoice.
    for (const [k, m] of Object.entries(made)) {
      if (k.endsWith(':B2B')) expect((await bookingRow(m.ref)).agencyId).toBe(agencyAId);
      expect(await invoicesOf(m.ref), k).toContain('INVOICE');
    }
    const pending = await db().select().from(schema.refunds).where(and(eq(schema.refunds.status, 'PENDING')));
    expect(pending).toEqual([]);
  });
});
