import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BusSeatLayout, BusTrip } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup, runLedgerCheck, syncBookingLedger } from '../../src/modules/ledger/ledger.service';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff } from '../support/staff';

/**
 * 5.2 — YatraHyve Business booking engine: an approved agency searches at its own (B2B) price, books for
 * its customer, pays from its wallet, gets the e-ticket and invoice, lists its bookings and cancels.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(21);
const NET = 7280; // stub adult net fare KTM-PKR
const MARKUP = 300; // B2B markup
const COMMISSION = 200; // this agency's commission
const PASSWORD = `pw-${randomUUID()}`;

let h: Harness;
let agencyId: string;
let otherAgencyId: string;
let admin: ReturnType<typeof supertest.agent>; // Agency Admin
let booker: ReturnType<typeof supertest.agent>; // Agency Booking Agent
let accountant: ReturnType<typeof supertest.agent>; // Agency Accountant (no booking)
let other: ReturnType<typeof supertest.agent>; // another agency
let bookerId: string;

const adult = { paxType: 'ADULT', title: 'Mr', firstName: 'Bikash', lastName: 'Gurung', gender: 'MALE', nationality: 'NP' };
const customer = (tag: string) => ({ name: 'Bikash Gurung', email: `customer-${tag}@example.com`, phone: '9841000099' });

async function signIn(email: string) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password: PASSWORD });
  expect(r.status).toBe(200);
  return a;
}

async function approvedAgency(name: string, email: string, staffId: string) {
  const a = await createAgency({ legalName: name, email }, staffId);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staffId, 'KYC');
  return a.id;
}

async function flightSearch(agent: ReturnType<typeof supertest.agent>) {
  const r = await agent.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(r.status).toBe(200);
  return r.body.outbound[0] as { offerId: string; totalAmount: number; agencyCommission?: number };
}

async function bookFlight(agent: ReturnType<typeof supertest.agent>, tag: string) {
  const offer = await flightSearch(agent);
  const r = await agent.post('/api/b2b/flights/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ outboundOfferId: offer.offerId, passengers: [adult], contact: customer(tag) });
  expect(r.status).toBe(201);
  expect(r.body.reservationError).toBeNull();
  return r.body as { booking: { reference: string; status: string; totalAmount: number; channel: string }; money: { total: number; commission: number; net: number } };
}

beforeAll(async () => {
  h = await createHarness();
  const staff = await insertStaff(h.db, 'b2b-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD);
  agencyId = await approvedAgency('Himal Booking Travels Pvt Ltd', 'owner@himal.test', staff.id);
  await createAgencyUser({ agencyId, email: 'owner@himal.test', fullName: 'Himal Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  bookerId = (await createAgencyUser({ agencyId, email: 'booker@himal.test', fullName: 'Asha Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] })).id;
  await createAgencyUser({ agencyId, email: 'accounts@himal.test', fullName: 'Kiran Accounts', password: PASSWORD, roleCodes: ['AGENCY_ACCOUNTANT'] });
  otherAgencyId = await approvedAgency('Other Valley Travels Pvt Ltd', 'owner@valley.test', staff.id);
  await createAgencyUser({ agencyId: otherAgencyId, email: 'owner@valley.test', fullName: 'Valley Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });

  // B2B prices: a markup for every agency, and a commission for this agency only (flights and buses).
  for (const productType of ['FLIGHT', 'BUS']) {
    await db().insert(schema.pricingRules).values([
      { name: `B2B markup ${productType}`, kind: 'MARKUP', calc: 'FIXED', value: MARKUP, productType, channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
      { name: `Himal commission ${productType}`, kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: COMMISSION, productType, channel: 'B2B', agencyId, status: 'ACTIVE', publishedAt: new Date() },
    ]);
  }
  // NPR 50,000 in the wallet.
  const t = await requestTopup({ agencyId, amount: 50_000, method: 'BANK_TRANSFER', bankReference: 'B2B-TEST-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  const approver = await insertStaff(h.db, 'b2b-fin@x.test', 'FINANCE_MANAGER', PASSWORD);
  await decideTopup(t.id, true, approver.id, 'received');

  admin = await signIn('owner@himal.test');
  booker = await signIn('booker@himal.test');
  accountant = await signIn('accounts@himal.test');
  other = await signIn('owner@valley.test');
});
afterAll(async () => h.close());
beforeEach(() => {
  h.stub.state.behaviour.fareBump = 0;
  MockBusSupplier.reset();
});

describe('B2B catalogue and search (5.2)', () => {
  it('lists what the portal sells; international flights and hotels are not yet available; eSIM is (test inventory)', async () => {
    const r = await booker.get('/api/b2b/catalog');
    expect(r.status).toBe(200);
    const by = Object.fromEntries(r.body.products.map((p: { code: string; available: boolean }) => [p.code, p.available]));
    expect(by).toEqual({ FLIGHT_DOMESTIC: true, BUS: true, FLIGHT_INTERNATIONAL: false, HOTEL: false, ESIM: true, TOUR: false, INSURANCE: false, RENTAL: false });
  });

  it('prices flights for the agency: B2B markup and its commission; the consumer site is unchanged', async () => {
    const offer = await flightSearch(booker);
    expect(offer.totalAmount).toBe(NET + MARKUP);
    expect(offer.agencyCommission).toBe(COMMISSION);
    // Another agency gets the B2B price without this agency's commission.
    const theirs = await flightSearch(other);
    expect(theirs.totalAmount).toBe(NET + MARKUP);
    expect(theirs.agencyCommission).toBe(0);
    // Consumers: no B2B rules, no commission field.
    const pub = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(pub.body.outbound[0].totalAmount).toBe(NET);
    expect(pub.body.outbound[0]).not.toHaveProperty('agencyCommission');

    const q = await booker.post('/api/b2b/flights/quote').set(H).send({ outboundOfferId: offer.offerId });
    expect(q.body.quote).toEqual({ total: NET + MARKUP, commission: COMMISSION, net: NET + MARKUP - COMMISSION, currency: 'NPR', agencyMarkup: 0, customerPrice: NET + MARKUP });
  });

  it('only approved agency users with the booking permission can search; others are refused', async () => {
    expect((await accountant.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1 })).status).toBe(403);
    expect((await h.post('/api/b2b/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1 })).status).toBe(401);
    // The accountant can see the bookings, though.
    expect((await accountant.get('/api/b2b/bookings')).status).toBe(200);
  });
});

describe('B2B flight booking (5.2)', () => {
  it('books for the customer, pays from the wallet, tickets, and offers the e-ticket and invoice', async () => {
    const before = (await admin.get('/api/b2b/wallet')).body.wallet.balance as number;
    const made = await bookFlight(booker, 'f1');
    expect(made.booking).toMatchObject({ status: 'RESERVED', channel: 'B2B', totalAmount: NET + MARKUP });
    expect(made.money).toEqual({ total: NET + MARKUP, commission: COMMISSION, net: NET + MARKUP - COMMISSION, currency: 'NPR', agencyMarkup: 0, customerPrice: NET + MARKUP });
    const ref = made.booking.reference;
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    expect(row).toMatchObject({ agencyId, agencyUserId: bookerId, contactEmail: 'customer-f1@example.com', userId: null });

    // The e-ticket isn't ready before payment.
    expect((await booker.get(`/api/b2b/bookings/${ref}/eticket.pdf`)).status).toBe(409);
    const methods = (await booker.get(`/api/b2b/bookings/${ref}/payment-methods`)).body.methods;
    expect(methods).toEqual([expect.objectContaining({ code: 'wallet', available: true })]);
    // A method not enabled for agencies is refused.
    expect((await booker.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'esewa' })).status).toBeGreaterThanOrEqual(400);

    const paid = await booker.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(paid.status).toBe(200);
    expect(paid.body.payment).toMatchObject({ status: 'SUCCESS', amount: NET + MARKUP });
    await waitFor(async () => (await booker.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (s) => s === 'TICKETED');

    // The commission comes back to the wallet when the ticket is issued.
    const after = await waitFor(async () => (await admin.get('/api/b2b/wallet')).body.wallet.balance as number, (b) => Math.abs(b - (before - (NET + MARKUP) + COMMISSION)) < 0.01);
    expect(after).toBeCloseTo(before - NET - MARKUP + COMMISSION, 2);

    const pdf = await booker.get(`/api/b2b/bookings/${ref}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['cache-control']).toBe('private, no-store');

    const detail = await waitFor(async () => (await booker.get(`/api/b2b/bookings/${ref}`)).body, (d) => d.invoices.length === 1);
    expect(detail.bookedBy).toEqual({ id: bookerId, name: 'Asha Booker' });
    const inv = await booker.get(`/api/b2b/bookings/${ref}/invoices/${detail.invoices[0].id}/pdf`).buffer(true);
    expect(inv.status).toBe(200);
    expect(inv.headers['content-type']).toBe('application/pdf');
    expect(inv.body.subarray(0, 4).toString()).toBe('%PDF');
    // An invoice id from the wrong booking is a 404.
    const second = await bookFlight(booker, 'f1b');
    expect((await booker.get(`/api/b2b/bookings/${second.booking.reference}/invoices/${detail.invoices[0].id}/pdf`)).status).toBe(404);

    // Cancelling an issued flight is a request under the airline's rules.
    expect((await booker.get(`/api/b2b/bookings/${ref}/cancellation`)).body.quote.mode).toBe('REQUEST');
    const c = await booker.post(`/api/b2b/bookings/${ref}/cancel`).set(H).send({ reason: 'Customer changed plans' });
    expect(c.status).toBe(200);
    expect(c.body.booking.status).toBe('CANCELLATION_REQUESTED');

    // Once Finance approves the refund of the issued ticket, the commission goes back: once, whatever the amount.
    const [bk] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    const [pay] = await db().select().from(schema.payments).where(and(eq(schema.payments.bookingId, bk.id), eq(schema.payments.status, 'SUCCESS')));
    const reversal = () => db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${bk.id}:commission-reversed`));
    await db().insert(schema.refunds).values({ bookingId: bk.id, paymentId: pay.id, status: 'REQUESTED', amount: NET + MARKUP - 1000, reason: 'Cancelled, airline charge kept' });
    await syncBookingLedger(bk.id);
    expect(await reversal()).toHaveLength(0); // still waiting for Finance
    await db().update(schema.refunds).set({ status: 'PENDING' }).where(eq(schema.refunds.bookingId, bk.id));
    await syncBookingLedger(bk.id);
    await syncBookingLedger(bk.id);
    const [j] = await reversal();
    expect(j).toMatchObject({ kind: 'COMMISSION_REVERSED', agencyId: bk.agencyId });
    expect((await booker.get(`/api/b2b/bookings/${ref}`)).body.money).toMatchObject({ commission: COMMISSION, commissionReversed: true });
    expect((await admin.get('/api/b2b/wallet')).body.wallet.balance).toBeCloseTo(after - COMMISSION, 2);
    // A second refund on the same booking doesn't take it again, and the ledger still balances.
    await db().insert(schema.refunds).values({ bookingId: bk.id, paymentId: pay.id, status: 'PENDING', amount: 500, reason: 'Goodwill' });
    await syncBookingLedger(bk.id);
    expect(await reversal()).toHaveLength(1);
    expect((await admin.get('/api/b2b/wallet')).body.wallet.balance).toBeCloseTo(after - COMMISSION, 2);
    expect((await runLedgerCheck()).ok).toBe(true);
  });

  it('pays through a gateway enabled for agencies, and the gateway sends the user back to YatraHyve Business', async () => {
    // Every online gateway has a B2B row, switched off until Finance turns it on for agencies.
    const b2bRows = await db().select().from(schema.paymentGatewayConfigs).where(eq(schema.paymentGatewayConfigs.channel, 'B2B'));
    expect(Object.fromEntries(b2bRows.map((r) => [r.gateway, r.enabled]))).toEqual({ wallet: true, esewa: false, khalti: false, fonepay: false, connectips: false, dev: false });
    await db().update(schema.paymentGatewayConfigs).set({ enabled: true }).where(and(eq(schema.paymentGatewayConfigs.channel, 'B2B'), eq(schema.paymentGatewayConfigs.gateway, 'dev')));
    try {
      const made = await bookFlight(booker, 'gw');
      const ref = made.booking.reference;
      const codes = (await booker.get(`/api/b2b/bookings/${ref}/payment-methods`)).body.methods.map((m: { code: string }) => m.code);
      expect(codes).toEqual(expect.arrayContaining(['wallet', 'dev']));
      const init = await booker.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'dev' });
      expect(init.status).toBe(200);
      expect(init.body.payment).toMatchObject({ method: 'dev', status: 'PENDING' });
      const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
      const sim = await h.agent.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
      const cb = await h.get(sim.headers.location);
      expect(cb.status).toBe(303);
      expect(cb.headers.location).toBe(`${h.ctx.env.PUBLIC_BUSINESS_URL}/bookings/${ref}?payment=success`);
      await waitFor(async () => (await booker.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (x) => x === 'TICKETED');
    } finally {
      await db().update(schema.paymentGatewayConfigs).set({ enabled: false }).where(eq(schema.paymentGatewayConfigs.channel, 'B2B'));
      await db().update(schema.paymentGatewayConfigs).set({ enabled: true }).where(eq(schema.paymentGatewayConfigs.gateway, 'wallet'));
    }
  });

  it('is idempotent, and refuses consumer-only fields', async () => {
    const offer = await flightSearch(booker);
    const key = randomUUID();
    const body = { outboundOfferId: offer.offerId, passengers: [adult], contact: customer('idem') };
    const a = await booker.post('/api/b2b/flights/bookings').set(H).set('Idempotency-Key', key).send(body);
    const b = await booker.post('/api/b2b/flights/bookings').set(H).set('Idempotency-Key', key).send(body);
    expect(b.body.booking.reference).toBe(a.body.booking.reference);
    expect((await booker.post('/api/b2b/flights/bookings').set(H).send(body)).status).toBe(400);
    expect((await booker.post('/api/b2b/flights/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ ...body, couponCode: 'WELCOME' })).status).toBe(400);
  });

  it('an unpaid booking is released for free; another agency and the consumer site can’t see it', async () => {
    const made = await bookFlight(booker, 'free');
    const ref = made.booking.reference;
    for (const path of ['', '/payment-methods', '/cancellation', '/eticket.pdf']) {
      expect((await other.get(`/api/b2b/bookings/${ref}${path}`)).status).toBe(404);
    }
    expect((await other.post(`/api/b2b/bookings/${ref}/cancel`).set(H).send({})).status).toBe(404);
    expect((await h.get(`/api/bookings/${ref}`)).status).toBe(404);
    // The accountant may view but not cancel.
    expect((await accountant.get(`/api/b2b/bookings/${ref}`)).status).toBe(200);
    expect((await accountant.post(`/api/b2b/bookings/${ref}/cancel`).set(H).send({})).status).toBe(403);

    expect((await booker.get(`/api/b2b/bookings/${ref}/cancellation`)).body.quote.mode).toBe('FREE');
    const c = await booker.post(`/api/b2b/bookings/${ref}/cancel`).set(H).send({ reason: 'Not needed' });
    expect(c.body.booking.status).toBe('CANCELLED');
  });

  it('an agency with no balance and no credit limit can’t pay from the wallet', async () => {
    // The other agency has no money and no credit.
    const offer = await flightSearch(other);
    const r = await other.post('/api/b2b/flights/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ outboundOfferId: offer.offerId, passengers: [adult], contact: customer('nofunds') });
    expect(r.status).toBe(201);
    const ref = r.body.booking.reference;
    const m = (await other.get(`/api/b2b/bookings/${ref}/payment-methods`)).body.methods;
    expect(m).toEqual([expect.objectContaining({ code: 'wallet', available: false })]);
    expect((await other.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' })).status).toBeGreaterThanOrEqual(400);
  });
});

describe('B2B bus booking (5.2)', () => {
  it('searches and quotes at the agency price, books seats, pays from the wallet and cancels under the operator’s rules', async () => {
    const s = await booker.get(`/api/b2b/bus/search?origin=KTM&destination=PKR&date=${DEP}`);
    expect(s.status).toBe(200);
    const trip = s.body.trips[0] as BusTrip;
    expect(trip.agencyCommissionFrom).toBe(COMMISSION);
    const pub = (await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${DEP}`)).body.trips.find((t: BusTrip) => t.tripId === trip.tripId) as BusTrip;
    expect(trip.fareFrom).toBe(pub.fareFrom + MARKUP);
    expect(pub).not.toHaveProperty('agencyCommissionFrom');

    // The seat map is priced for whoever asks, even though both searches share the trip.
    const mine = (await booker.get(`/api/b2b/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
    const theirs = (await h.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
    const seat = mine.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
    expect(seat.fare).toBe(theirs.seats.find((x) => x.number === seat.number)!.fare + MARKUP);

    const q = await booker.post('/api/b2b/bus/quote').set(H).send({ tripId: trip.tripId, seatNumbers: [seat.number] });
    expect(q.body.quote).toMatchObject({ total: seat.fare, commission: COMMISSION, net: seat.fare - COMMISSION });

    const r = await booker
      .post('/api/b2b/bus/bookings')
      .set(H)
      .set('Idempotency-Key', randomUUID())
      .send({
        tripId: trip.tripId,
        boardingPointId: trip.boardingPoints[0].id,
        droppingPointId: trip.droppingPoints.at(-1)!.id,
        passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Ram', lastName: 'Shrestha', gender: 'MALE', age: 34 }],
        contact: customer('bus'),
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.booking).toMatchObject({ productType: 'BUS', status: 'RESERVED', channel: 'B2B' });
    expect(r.body.money.commission).toBe(COMMISSION);
    const ref = r.body.booking.reference;

    expect((await booker.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' })).status).toBe(200);
    await waitFor(async () => (await booker.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (x) => x === 'TICKETED');
    expect((await booker.get(`/api/b2b/bookings/${ref}/eticket.pdf`)).status).toBe(200);

    const quote = (await booker.get(`/api/b2b/bookings/${ref}/cancellation`)).body.quote;
    expect(['INSTANT', 'REQUEST', 'NONE']).toContain(quote.mode);
    if (quote.mode === 'INSTANT') {
      const c = await booker.post(`/api/b2b/bookings/${ref}/cancel`).set(H).send({ reason: 'Trip postponed' });
      expect(c.status).toBe(200);
      expect(['CANCELLED', 'REFUND_PENDING', 'REFUNDED']).toContain(c.body.booking.status);
    }
  });
});

describe('the agency’s booking list (5.2)', () => {
  it('lists only the agency’s bookings, with filters by stage, product, staff member, text and date', async () => {
    const all = await admin.get('/api/b2b/bookings');
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThanOrEqual(5);
    expect(all.body.items.every((i: { customer: { email: string } }) => i.customer.email.endsWith('@example.com'))).toBe(true);
    expect(all.body.bookers.map((b: { name: string }) => b.name)).toEqual(['Asha Booker', 'Himal Owner', 'Kiran Accounts']);
    expect(Object.values(all.body.stages as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(all.body.total);

    const flight = all.body.items.find((i: { productType: string }) => i.productType === 'FLIGHT');
    expect(flight).toMatchObject({ route: 'KTM → PKR', travelDate: DEP, leadPassenger: 'BIKASH GURUNG', passengers: 1, bookedBy: { id: bookerId, name: 'Asha Booker' } });
    expect(flight.money).toEqual({ total: NET + MARKUP, commission: COMMISSION, net: NET + MARKUP - COMMISSION, currency: 'NPR', agencyMarkup: 0, customerPrice: NET + MARKUP });

    const bus = await admin.get('/api/b2b/bookings?product=BUS');
    expect(bus.body.items.length).toBeGreaterThanOrEqual(1);
    expect(bus.body.items.every((i: { productType: string; route: string }) => i.productType === 'BUS' && i.route.includes('→'))).toBe(true);

    const closed = await admin.get('/api/b2b/bookings?stage=closed');
    expect(closed.body.items.every((i: { stage: string }) => i.stage === 'closed')).toBe(true);
    expect(closed.body.stages).toEqual(all.body.stages); // the tabs' counts ignore the stage filter

    expect((await booker.get('/api/b2b/bookings?bookedBy=me')).body.total).toBe(all.body.total); // the booker made them all
    expect((await admin.get('/api/b2b/bookings?bookedBy=me')).body.total).toBe(0);
    expect((await admin.get('/api/b2b/bookings?q=customer-f1@example.com')).body.total).toBe(1);
    expect((await admin.get(`/api/b2b/bookings?q=${flight.reference.toLowerCase()}`)).body.items[0].reference).toBe(flight.reference);
    expect((await admin.get('/api/b2b/bookings?from=2020-01-01&to=2020-01-31')).body.total).toBe(0);
    expect((await admin.get('/api/b2b/bookings?from=2020-02-01&to=2020-01-01')).status).toBe(400);
    expect((await admin.get('/api/b2b/bookings?stage=nope')).status).toBe(400);

    // Another agency sees none of them.
    const theirs = (await other.get('/api/b2b/bookings')).body.items as { reference: string }[];
    expect(theirs.some((i) => all.body.items.some((m: { reference: string }) => m.reference === i.reference))).toBe(false);
  });

  it('a suspended agency can no longer search or book', async () => {
    const staff = await insertStaff(h.db, 'b2b-ops2@x.test', 'OPERATIONS_MANAGER', PASSWORD);
    await changeAgencyStatus(otherAgencyId, 'SUSPENDED', staff.id, 'Overdue');
    const r = await other.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1 });
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/suspended/);
    expect((await other.get('/api/b2b/bookings')).status).toBe(403);
  });
});
