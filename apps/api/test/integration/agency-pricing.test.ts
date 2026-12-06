import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgencyPricingOverview, BusSeatLayout, BusTrip, CommissionReport, PriceExplanation, PricedOffer } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup, runLedgerCheck, syncBookingLedger } from '../../src/modules/ledger/ledger.service';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 5.4 — Agency pricing: the agency's own markup within Operations' limits, on its quotes, bookings and its
 * customer's documents (never YatraHyve revenue); its pricing explained line by line; commission tracking.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(26);
const NET = 7280; // stub adult net fare KTM-PKR
const B2B_MARKUP = 300; // YatraHyve's B2B markup
const COMMISSION = 200; // this agency's commission
const PASSWORD = `pw-${randomUUID()}`;
const AGENCY_NAME = 'Annapurna Trails Pvt Ltd';

let h: Harness;
let agencyId: string;
let otherAgencyId: string;
let admin: ReturnType<typeof supertest.agent>; // Agency Admin
let booker: ReturnType<typeof supertest.agent>; // Booking Agent
let accountant: ReturnType<typeof supertest.agent>; // Accountant
let other: ReturnType<typeof supertest.agent>; // another agency's admin
let finance: Awaited<ReturnType<typeof opsAgent>>; // pricing.manage
let execAgent: Awaited<ReturnType<typeof opsAgent>>; // no pricing.manage

const adult = { paxType: 'ADULT', title: 'Mr', firstName: 'Bikash', lastName: 'Gurung', gender: 'MALE', nationality: 'NP' };
const adult2 = { ...adult, firstName: 'Suman', lastName: 'Rai' };

async function signIn(email: string) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password: PASSWORD });
  expect(r.status).toBe(200);
  return a;
}

async function approvedAgency(name: string, email: string, staffId: string) {
  const a = await createAgency({ legalName: name, email, phone: '014000000' }, staffId);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staffId, 'KYC');
  return a.id;
}

async function search(agent: ReturnType<typeof supertest.agent>, origin = 'KTM', destination = 'PKR', adults = 2) {
  const r = await agent.post('/api/b2b/flights/search').set(H).send({ origin, destination, departureDate: DEP, tripType: 'ONE_WAY', adults, children: 0 });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.outbound[0] as PricedOffer;
}

async function bookFlight(tag: string, opts: { pay?: boolean } = {}) {
  const offer = await search(booker);
  const r = await booker
    .post('/api/b2b/flights/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({ outboundOfferId: offer.offerId, passengers: [adult, adult2], contact: { name: 'Bikash Gurung', email: `traveller-${tag}@example.com`, phone: '9841000099' } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  if (opts.pay) {
    expect((await booker.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' })).status).toBe(200);
    await waitFor(async () => (await booker.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (s) => s === 'TICKETED');
  }
  return { ref, body: r.body, offer };
}

const setMarkup = async (body: Record<string, unknown>) => {
  const r = await admin.post('/api/b2b/pricing/markups').set(H).send(body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string };
};
const clearPricing = async () => {
  await db().delete(schema.agencyMarkups);
  await db().delete(schema.agencyMarkupLimits);
};
const walletBalance = async () => (await admin.get('/api/b2b/wallet')).body.wallet.balance as number;

beforeAll(async () => {
  h = await createHarness();
  const staff = await insertStaff(h.db, 'ap-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD);
  agencyId = await approvedAgency(AGENCY_NAME, 'owner@annapurna.test', staff.id);
  await createAgencyUser({ agencyId, email: 'owner@annapurna.test', fullName: 'Anna Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId, email: 'booker@annapurna.test', fullName: 'Asha Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  await createAgencyUser({ agencyId, email: 'accounts@annapurna.test', fullName: 'Kiran Accounts', password: PASSWORD, roleCodes: ['AGENCY_ACCOUNTANT'] });
  otherAgencyId = await approvedAgency('Langtang Tours Pvt Ltd', 'owner@langtang.test', staff.id);
  await createAgencyUser({ agencyId: otherAgencyId, email: 'owner@langtang.test', fullName: 'Lang Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });

  for (const productType of ['FLIGHT', 'BUS']) {
    await db().insert(schema.pricingRules).values([
      { name: `B2B markup ${productType}`, kind: 'MARKUP', calc: 'FIXED', value: B2B_MARKUP, productType, channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
      { name: `Annapurna commission ${productType}`, kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: COMMISSION, productType, channel: 'B2B', agencyId, status: 'ACTIVE', publishedAt: new Date() },
      { name: `Langtang commission ${productType}`, kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: 50, productType, channel: 'B2B', agencyId: otherAgencyId, status: 'ACTIVE', publishedAt: new Date() },
    ]);
  }
  const t = await requestTopup({ agencyId, amount: 200_000, method: 'BANK_TRANSFER', bankReference: 'AP-TEST-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  const approver = await insertStaff(h.db, 'ap-fin@x.test', 'FINANCE_MANAGER', PASSWORD);
  await decideTopup(t.id, true, approver.id, 'received');

  admin = await signIn('owner@annapurna.test');
  booker = await signIn('booker@annapurna.test');
  accountant = await signIn('accounts@annapurna.test');
  other = await signIn('owner@langtang.test');
  finance = await opsAgent(h.app, h.db, 'ap-pricing@x.test', 'FINANCE_MANAGER');
  execAgent = await opsAgent(h.app, h.db, 'ap-exec@x.test', 'BOOKING_EXECUTIVE');
});
afterAll(async () => h.close());
beforeEach(() => {
  h.stub.state.behaviour.fareBump = 0;
  MockBusSupplier.reset();
});

describe('agency markup and limits (5.4)', () => {
  it('shows the agency its commissions and limits; markups stay within the limits Operations sets', async () => {
    const o = (await accountant.get('/api/b2b/pricing')).body as AgencyPricingOverview;
    expect(o.limits).toEqual([
      { productType: 'FLIGHT', minAmount: 0, maxAmount: 2000, source: 'BUILT_IN' },
      { productType: 'BUS', minAmount: 0, maxAmount: 500, source: 'BUILT_IN' },
      { productType: 'ESIM', minAmount: 0, maxAmount: 1000, source: 'BUILT_IN' },
      { productType: 'HOTEL', minAmount: 0, maxAmount: 3000, source: 'BUILT_IN' },
      { productType: 'TOUR', minAmount: 0, maxAmount: 3000, source: 'BUILT_IN' },
      { productType: 'RENTAL', minAmount: 0, maxAmount: 3000, source: 'BUILT_IN' },
    ]);
    // Its own commission rules, never another agency's.
    expect(o.commissions.map((c) => [c.productType, c.value, c.scope])).toEqual([
      ['BUS', COMMISSION, 'AGENCY'],
      ['FLIGHT', COMMISSION, 'AGENCY'],
    ]);
    expect(JSON.stringify(o)).not.toContain('Annapurna commission'); // internal rule names aren't shown

    // Only the Agency Admin sets markups.
    const body = { productType: 'FLIGHT', calc: 'FIXED', value: 500 };
    expect((await booker.post('/api/b2b/pricing/markups').set(H).send(body)).status).toBe(403);
    expect((await accountant.post('/api/b2b/pricing/markups').set(H).send(body)).status).toBe(403);
    expect((await admin.post('/api/b2b/pricing/markups').set(H).send({ ...body, value: 2500 })).status).toBe(400);
    expect((await admin.post('/api/b2b/pricing/markups').set(H).send({ ...body, calc: 'PERCENT', value: 150 })).status).toBe(400);
    expect((await admin.post('/api/b2b/pricing/markups').set(H).send({ ...body, origin: 'KTM', destination: 'KTM' })).status).toBe(400);

    // Operations: a default for all agencies, then a tighter limit for this one. Needs pricing.manage.
    const put = (b: Record<string, unknown>) => finance.put('/api/admin/pricing/markup-limits').send(b);
    expect((await execAgent.put('/api/admin/pricing/markup-limits').send({ agencyId: null, productType: 'FLIGHT', limit: { minAmount: 0, maxAmount: 1 } })).status).toBe(403);
    expect((await put({ agencyId: null, productType: 'FLIGHT', limit: { minAmount: 500, maxAmount: 100 } })).status).toBe(400);
    expect((await put({ agencyId: null, productType: 'FLIGHT', limit: { minAmount: 100, maxAmount: 3000 } })).status).toBe(200);
    const own = await put({ agencyId, productType: 'FLIGHT', limit: { minAmount: 0, maxAmount: 1000 } });
    expect(own.status).toBe(200);
    expect(own.body.overrides).toEqual([expect.objectContaining({ agencyId, agencyName: AGENCY_NAME, productType: 'FLIGHT', minAmount: 0, maxAmount: 1000 })]);
    expect((await admin.get('/api/b2b/pricing')).body.limits[0]).toEqual({ productType: 'FLIGHT', minAmount: 0, maxAmount: 1000, source: 'AGENCY' });
    expect((await other.get('/api/b2b/pricing')).body.limits[0]).toEqual({ productType: 'FLIGHT', minAmount: 100, maxAmount: 3000, source: 'DEFAULT' });

    const over = await admin.post('/api/b2b/pricing/markups').set(H).send({ ...body, value: 1500 });
    expect(over.status).toBe(400);
    expect(over.body.error.message).toContain('between NPR 0 and NPR 1000 per passenger');
    const m = await setMarkup(body);
    expect((await admin.post('/api/b2b/pricing/markups').set(H).send(body)).status).toBe(409);
    const route = await setMarkup({ productType: 'FLIGHT', origin: 'ktm', destination: 'pkr', calc: 'PERCENT', value: 5 });
    expect((await admin.get('/api/b2b/pricing')).body.markups).toEqual([
      expect.objectContaining({ id: m.id, origin: null, destination: null, calc: 'FIXED', value: 500, active: true, updatedByName: 'Anna Owner' }),
      expect.objectContaining({ id: route.id, origin: 'KTM', destination: 'PKR', calc: 'PERCENT', value: 5 }),
    ]);
    // Another agency can't change or remove it.
    expect((await other.patch(`/api/b2b/pricing/markups/${m.id}`).set(H).send(body)).status).toBe(404);
    expect((await other.delete(`/api/b2b/pricing/markups/${m.id}`).set(H)).status).toBe(404);
    const upd = await admin.patch(`/api/b2b/pricing/markups/${m.id}`).set(H).send({ ...body, value: 600, active: false });
    expect(upd.body).toMatchObject({ value: 600, active: false });
    expect((await admin.delete(`/api/b2b/pricing/markups/${route.id}`).set(H)).status).toBe(204);

    // Removing this agency's limit falls back to the default; a markup now outside it is flagged.
    await put({ agencyId, productType: 'FLIGHT', limit: { minAmount: 700, maxAmount: 1000 } });
    expect((await admin.get('/api/b2b/pricing')).body.outsideLimits).toEqual([m.id]);
    await put({ agencyId, productType: 'FLIGHT', limit: null });
    expect((await admin.get('/api/b2b/pricing')).body.limits[0].source).toBe('DEFAULT');

    // Operations sees the agency's markups, read-only, and its rules on their own.
    const seen = await finance.get(`/api/admin/pricing/agencies/${agencyId}/markups`);
    expect(seen.body.markups).toHaveLength(1);
    const rules = (await finance.get(`/api/admin/pricing/rules?agencyId=${agencyId}`)).body.rules as { name: string }[];
    expect(rules.map((r) => r.name).sort()).toEqual(['Annapurna commission BUS', 'Annapurna commission FLIGHT']);

    const actions = (await db().select({ a: schema.auditLogs.action }).from(schema.auditLogs)).map((x) => x.a);
    expect(actions).toEqual(expect.arrayContaining(['b2b.markup.create', 'b2b.markup.update', 'b2b.markup.delete', 'pricing.markup_limits.update']));
  });

  it('adds the markup to the agency’s search, quote and booking; the wallet pays only the agency price', async () => {
    await clearPricing();
    await setMarkup({ productType: 'FLIGHT', calc: 'FIXED', value: 400 });
    await setMarkup({ productType: 'FLIGHT', origin: 'KTM', destination: 'PKR', calc: 'PERCENT', value: 10 });
    const price = NET + B2B_MARKUP; // agency price per passenger
    const perPax = Math.round(price * 0.1); // the route rule wins over the any-route one

    const offer = await search(booker);
    expect(offer).toMatchObject({ totalAmount: 2 * price, agencyCommission: 2 * COMMISSION, agencyMarkup: 2 * perPax, customerPrice: 2 * (price + perPax) });
    expect(offer.breakdown[0].agencyMarkup).toBe(perPax);
    // The reverse route is another route: the any-route markup.
    expect((await search(booker, 'PKR', 'KTM')).agencyMarkup).toBe(2 * 400);
    // Another agency, and the consumer site, see no markup.
    expect((await search(other)).agencyMarkup).toBe(0);
    const pub = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 2, children: 0 });
    expect(pub.body.outbound[0]).not.toHaveProperty('agencyMarkup');
    expect(pub.body.outbound[0]).not.toHaveProperty('customerPrice');

    const q = await booker.post('/api/b2b/flights/quote').set(H).send({ outboundOfferId: offer.offerId });
    expect(q.body.quote).toEqual({ total: 2 * price, commission: 2 * COMMISSION, net: 2 * (price - COMMISSION), currency: 'NPR', agencyMarkup: 2 * perPax, customerPrice: 2 * (price + perPax) });

    const before = await walletBalance();
    const { ref, body } = await bookFlight('m1', { pay: true });
    expect(body.money).toMatchObject({ total: 2 * price, agencyMarkup: 2 * perPax, customerPrice: 2 * (price + perPax) });
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    expect(row).toMatchObject({ totalAmount: 2 * price, agencyMarkupTotal: 2 * perPax });
    // The wallet pays the agency price; the commission comes back. The markup never touches YatraHyve's books.
    await waitFor(walletBalance, (b) => Math.abs(b - (before - 2 * price + 2 * COMMISSION)) < 0.01);
    const lines = await db()
      .select({ amount: schema.ledgerEntries.amount })
      .from(schema.ledgerEntries)
      .innerJoin(schema.ledgerJournals, eq(schema.ledgerJournals.id, schema.ledgerEntries.journalId))
      .where(eq(schema.ledgerJournals.bookingId, row.id));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some((l) => Math.abs(Math.abs(l.amount) - 2 * perPax) < 0.01)).toBe(false);
    expect((await runLedgerCheck()).ok).toBe(true);
    // The agency's booking list and detail show it.
    const list = (await booker.get('/api/b2b/bookings')).body.items.find((i: { reference: string }) => i.reference === ref);
    expect(list.money.customerPrice).toBe(2 * (price + perPax));

    // Held within the limits: a tighter maximum caps the 10%.
    await finance.put('/api/admin/pricing/markup-limits').send({ agencyId, productType: 'FLIGHT', limit: { minAmount: 0, maxAmount: 500 } });
    expect((await search(booker)).agencyMarkup).toBe(2 * 500);
    // A minimum applies even without a rule.
    await db().delete(schema.agencyMarkups);
    await finance.put('/api/admin/pricing/markup-limits').send({ agencyId, productType: 'FLIGHT', limit: { minAmount: 150, maxAmount: 500 } });
    expect((await search(booker)).agencyMarkup).toBe(2 * 150);
  });

  it('adds the markup per bus seat: search, seat map, quote and booking', async () => {
    await clearPricing();
    await setMarkup({ productType: 'BUS', calc: 'FIXED', value: 120 });
    const s = await booker.get(`/api/b2b/bus/search?origin=KTM&destination=PKR&date=${DEP}`);
    const trip = s.body.trips[0] as BusTrip;
    expect(trip).toMatchObject({ agencyCommissionFrom: COMMISSION, agencyMarkupFrom: 120 });
    const layout = (await booker.get(`/api/b2b/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
    const seat = layout.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
    expect(seat.agencyMarkup).toBe(120);
    expect((await h.get(`/api/bus/trips/${trip.tripId}/seats`)).body.seats[0]).not.toHaveProperty('agencyMarkup');
    const q = await booker.post('/api/b2b/bus/quote').set(H).send({ tripId: trip.tripId, seatNumbers: [seat.number] });
    expect(q.body.quote).toMatchObject({ total: seat.fare, agencyMarkup: 120, customerPrice: seat.fare + 120 });
    const r = await booker
      .post('/api/b2b/bus/bookings')
      .set(H)
      .set('Idempotency-Key', randomUUID())
      .send({
        tripId: trip.tripId,
        boardingPointId: trip.boardingPoints[0].id,
        droppingPointId: trip.droppingPoints.at(-1)!.id,
        passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Ram', lastName: 'Shrestha', gender: 'MALE', age: 34 }],
        contact: { name: 'Ram Shrestha', email: 'ram@example.com', phone: '9841000098' },
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.money).toMatchObject({ total: seat.fare, agencyMarkup: 120, customerPrice: seat.fare + 120 });
  });
});

describe('the agency’s customer (5.4)', () => {
  it('sees the customer price on the manage-booking page, e-ticket and email; pays and cancels through the agency', async () => {
    await clearPricing();
    await setMarkup({ productType: 'FLIGHT', calc: 'FIXED', value: 350 });
    const { ref } = await bookFlight('cust', { pay: true });
    const price = NET + B2B_MARKUP;
    const customerTotal = 2 * (price + 350);

    const traveller = supertest.agent(h.app);
    const look = await traveller.post('/api/bookings/lookup').set(H).send({ reference: ref, email: 'traveller-cust@example.com' });
    expect(look.status).toBe(200);
    const b = look.body.booking;
    expect(b.totalAmount).toBe(customerTotal);
    expect(b.payments).toEqual([]);
    expect(b.refund).toBeNull();
    expect(b.bookedThrough).toEqual({ name: AGENCY_NAME, phone: '014000000', email: 'owner@annapurna.test' });
    expect(b.fareBreakdown[0].totalPerPax).toBe(price + 350);
    expect(b.fareBreakdown[0]).not.toHaveProperty('agencyMarkup');
    expect(JSON.stringify(b)).not.toContain(`"totalAmount":${2 * price}`);
    expect((await traveller.get(`/api/bookings/${ref}`)).body.booking.totalAmount).toBe(customerTotal);

    // Paying, changing and cancelling are done through the agency.
    for (const call of [
      traveller.post(`/api/bookings/${ref}/cancel`).set(H).send({}),
      traveller.get(`/api/bookings/${ref}/cancellation`),
      traveller.get(`/api/bookings/${ref}/payment-methods`),
      traveller.post(`/api/bookings/${ref}/payments`).set(H).send({ gateway: 'esewa' }),
      traveller.post(`/api/bookings/${ref}/reserve`).set(H),
    ]) {
      const r = await call;
      expect(r.status).toBe(403);
      expect(r.body.error.message).toContain(AGENCY_NAME);
    }
    const pdf = await traveller.get(`/api/bookings/${ref}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await booker.get(`/api/b2b/bookings/${ref}/eticket.pdf`)).status).toBe(200);

    // The emails quote the customer price.
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    const out = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.bookingId, row.id));
    expect(out.length).toBeGreaterThan(0);
    for (const o of out) if ((o.payload as { total?: string }).total) expect((o.payload as { total: string }).total).toBe(`NPR ${customerTotal.toLocaleString('en-IN')}`);
  });
});

describe('pricing explained and commission tracking (5.4)', () => {
  it('explains a live price line by line', async () => {
    await clearPricing();
    await setMarkup({ productType: 'FLIGHT', calc: 'FIXED', value: 250 });
    const r = await admin.post('/api/b2b/pricing/check').set(H).send({ productType: 'FLIGHT', origin: 'KTM', destination: 'PKR', date: DEP, adults: 1 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const e = r.body.results[0] as PriceExplanation;
    expect(e.lines.map((l) => l.kind)).toEqual(['SUPPLIER', 'YATRAHYVE', 'SUBTOTAL', 'COMMISSION', 'NET', 'MARKUP', 'CUSTOMER']);
    const amount = (k: string) => e.lines.find((l) => l.kind === k)!.amount;
    expect(amount('SUPPLIER')).toBe(NET);
    expect(amount('SUBTOTAL')).toBe(NET + B2B_MARKUP);
    expect(amount('COMMISSION')).toBe(-COMMISSION);
    expect(amount('NET')).toBe(NET + B2B_MARKUP - COMMISSION);
    expect(amount('MARKUP')).toBe(250);
    expect(amount('CUSTOMER')).toBe(NET + B2B_MARKUP + 250);
    expect(JSON.stringify(e)).not.toContain('B2B markup FLIGHT'); // YatraHyve's rule names stay internal

    const bus = await admin.post('/api/b2b/pricing/check').set(H).send({ productType: 'BUS', origin: 'KTM', destination: 'PKR', date: DEP });
    expect(bus.status).toBe(200);
    expect(bus.body.results[0].lines.at(-1).kind).toBe('CUSTOMER');
    expect((await accountant.post('/api/b2b/pricing/check').set(H).send({ productType: 'BUS', origin: 'KTM', destination: 'PKR', date: DEP })).status).toBe(403);
  });

  it('tracks commission per booking and per month: pending, paid, taken back, not earned', async () => {
    await clearPricing();
    const paid = await bookFlight('c-paid', { pay: true });
    const refunded = await bookFlight('c-refund', { pay: true });
    const pending = await bookFlight('c-pending');
    const lapsed = await bookFlight('c-lapsed');
    expect((await booker.post(`/api/b2b/bookings/${lapsed.ref}/cancel`).set(H).send({})).status).toBe(200);

    // Refund the issued ticket: the commission is taken back.
    const [bk] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, refunded.ref));
    const [pay] = await db().select().from(schema.payments).where(and(eq(schema.payments.bookingId, bk.id), eq(schema.payments.status, 'SUCCESS')));
    await db().insert(schema.refunds).values({ bookingId: bk.id, paymentId: pay.id, status: 'PENDING', amount: 1000, reason: 'Refund' });
    await syncBookingLedger(bk.id);

    expect((await booker.get('/api/b2b/commissions')).status).toBe(403);
    const r = await accountant.get('/api/b2b/commissions');
    expect(r.status).toBe(200);
    const rep = r.body as CommissionReport;
    const state = (ref: string) => rep.items.find((i) => i.reference === ref)?.state;
    expect(state(paid.ref)).toBe('PAID');
    expect(state(refunded.ref)).toBe('REVERSED');
    expect(state(pending.ref)).toBe('PENDING');
    expect(state(lapsed.ref)).toBe('LAPSED');
    const sum = (...states: string[]) => rep.items.filter((i) => states.includes(i.state)).reduce((n, i) => n + i.commission, 0);
    expect(rep.items.find((i) => i.reference === paid.ref)!.commission).toBe(2 * COMMISSION);
    expect(rep.summary.pending).toBe(sum('PENDING'));
    expect(rep.summary.reversed).toBe(sum('REVERSED'));
    expect(rep.summary.net).toBe(sum('PAID'));
    expect(rep.summary.paid).toBe(sum('PAID', 'REVERSED'));
    const month = new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 7);
    expect(rep.months[0]).toMatchObject({ month, paid: rep.summary.paid, reversed: rep.summary.reversed, net: rep.summary.net });

    const only = (await accountant.get('/api/b2b/commissions?state=REVERSED')).body as CommissionReport;
    expect(only.items.map((i) => i.reference)).toEqual([refunded.ref]);
    // Another agency sees none of it.
    expect((await other.get('/api/b2b/commissions')).body.items).toHaveLength(0);

    const csv = await accountant.get('/api/b2b/commissions/export.csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['cache-control']).toBe('private, no-store');
    expect(csv.text).toContain('"Reference","Product","Route"');
    expect(csv.text).toContain(refunded.ref);
    expect(csv.text).toContain('Taken back (refunded)');
  });
});
