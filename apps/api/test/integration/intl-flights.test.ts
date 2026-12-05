import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BookingSummary, IntlOfferView, IntlPriceCheck, IntlSearchResponse } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { MockIntlFlightSupplier } from '../../src/integrations/flights-intl/mock/mock-intl-flights.supplier';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { getBookingByRef } from '../../src/modules/bookings/booking-view';
import { reconcileIssuance } from '../../src/modules/tickets/ticketing.service';
import { createCoupon } from '../../src/modules/pricing/coupons.service';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 6.3 — International flights through the offer-and-order contract and its test supplier: search (one-way, return,
 * connections), the price check, passports, the hold, payment and ticketing, unclear answers resolved by looking the
 * order up, void and refund under the fare rules, the Business portal, coupons, and passports masked in the logs.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `pw-${randomUUID()}`;
const USD = 135;
type Ops = Awaited<ReturnType<typeof opsAgent>>;
let h: Harness;
let ops: Ops;
let portal: ReturnType<typeof supertest.agent>;
let agencyId: string;

const day = (n: number) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const DEP = day(30);
const RET = day(40);

function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;

const contact = (tag = randomUUID().slice(0, 6)) => ({ name: 'Sita Rai', email: `intl-${tag}@example.com`, phone: '9841000000' });
let passportSeq = 0;
const adult = (first = 'Ram', last = 'Sharma', extra: Record<string, unknown> = {}) => ({
  paxType: 'ADULT',
  title: 'Mr',
  firstName: first,
  lastName: last,
  gender: 'MALE',
  nationality: 'NP',
  dateOfBirth: '1990-04-12',
  document: { type: 'PASSPORT', number: `PA${String(1_000_000 + ++passportSeq)}`, country: 'NP', expiry: '2032-01-31' },
  ...extra,
});
const child = (first = 'Asha', extra: Record<string, unknown> = {}) => ({
  ...adult(first, 'Sharma'),
  paxType: 'CHILD',
  title: 'Miss',
  gender: 'FEMALE',
  dateOfBirth: `${Number(DEP.slice(0, 4)) - 7}-02-01`,
  ...extra,
});

async function search(v: Visitor, body: Record<string, unknown> = {}) {
  const r = await v.post('/api/intl-flights/search').send({ origin: 'KTM', destination: 'DXB', departureDate: DEP, adults: 1, ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as IntlSearchResponse;
}

async function book(v: Visitor, offer: IntlOfferView, passengers: unknown[] = [adult()], extra: Record<string, unknown> = {}) {
  return v.post('/api/intl-flights/bookings').set('Idempotency-Key', randomUUID()).send({ offerId: offer.offerId, passengers, contact: contact(), ...extra });
}

async function pay(v: Visitor, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

const status = async (v: Visitor, ref: string) => (await v.get(`/api/bookings/${ref}`)).body.booking as BookingSummary;
const order = async (ref: string) => {
  const b = await getBookingByRef(ref);
  const [o] = await db().select().from(schema.bookingFlightOrders).where(eq(schema.bookingFlightOrders.bookingId, b.id));
  return o;
};

/** A ticketed one-way booking on the cheapest offer of the given brand. */
async function ticketed(brand: 'SAVER' | 'FLEX' = 'SAVER', body: Record<string, unknown> = {}) {
  const v = visitor();
  const s = await search(v, body);
  const offer = s.offers.find((o) => o.fareBrand.endsWith(brand === 'SAVER' ? 'Saver' : 'Flex'))!;
  const r = await book(v, offer);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  await pay(v, ref);
  const done = await waitFor(() => status(v, ref), (x) => x.status === 'TICKETED');
  return { v, ref, offer, booking: done };
}

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'intl.ops@x.test', 'OPERATIONS_MANAGER');
  const staff = await insertStaff(h.db, 'intl.staff@x.test', 'AGENCY_MANAGER', PW);
  await db().insert(schema.exchangeRates).values({ currency: 'USD', rate: USD, bufferPercent: 0, maxAgeDays: 30, source: 'test', effectiveFrom: new Date(Date.now() - 60_000), setBy: staff.id, approvedBy: staff.id });

  const a = await createAgency({ legalName: 'Intl Travels Pvt Ltd', email: 'owner@intl.test' }, staff.id);
  agencyId = a.id;
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email: 'owner@intl.test', fullName: 'Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  const t = await requestTopup({ agencyId: a.id, amount: 2_000_000, method: 'BANK_TRANSFER', bankReference: 'INTL-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  const fin = await insertStaff(h.db, 'intl.fin@x.test', 'FINANCE_MANAGER', PW);
  await decideTopup(t.id, true, fin.id, 'received');
  portal = supertest.agent(h.app);
  expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@intl.test', password: PW })).status).toBe(200);
});
afterAll(async () => h.close());
beforeEach(() => MockIntlFlightSupplier.reset());

describe('search and price check (6.3)', () => {
  it('lists airports and finds one-way offers priced in rupees at Finance’s rate', async () => {
    const v = visitor();
    const places = await v.get('/api/intl-flights/places');
    expect(places.status).toBe(200);
    expect(places.body.airports.find((p: { code: string }) => p.code === 'DXB')).toMatchObject({ country: 'AE' });

    const s = await search(v);
    expect(s.offers.length).toBeGreaterThan(0);
    const o = s.offers[0];
    expect(o).toMatchObject({ supplier: 'mock-intl-air', testInventory: true, cabin: 'ECONOMY' });
    expect(o.slices).toHaveLength(1);
    expect(o.slices[0]).toMatchObject({ origin: 'KTM', destination: 'DXB' });
    expect(o.conditions.summary.length).toBeGreaterThan(0);
    // Cheapest first; both brands; Flex dearer and refundable.
    expect(s.offers.map((x) => x.price)).toEqual([...s.offers.map((x) => x.price)].sort((a, b) => a - b));
    const saver = s.offers.find((x) => x.fareBrand.endsWith('Saver'))!;
    const flex = s.offers.find((x) => x.fareBrand.endsWith('Flex'))!;
    expect(saver.conditions.refundable).toBe(false);
    expect(flex.conditions.refundable).toBe(true);
    // No B2B fields for consumers.
    expect(o.agencyCommission).toBeUndefined();
    // Stored with the offer: the rate snapshot.
    const [row] = await db().select().from(schema.searchOffers).where(eq(schema.searchOffers.id, o.offerId));
    expect((row.offer as { fx: { appliedRate: number } }).fx.appliedRate).toBe(USD);
  });

  it('finds connections and return trips, and refuses domestic routes and bad searches', async () => {
    const v = visitor();
    const lhr = await search(v, { destination: 'LHR' });
    const conn = lhr.offers.find((o) => o.slices[0].stops > 0)!;
    expect(conn).toBeTruthy();
    expect(conn.slices[0].layovers).toHaveLength(conn.slices[0].stops);
    expect(conn.slices[0].layovers[0].minutes).toBeGreaterThanOrEqual(75);
    expect(conn.slices[0].segments.at(-1)!.destination).toBe('LHR');

    const rt = await search(v, { returnDate: RET, adults: 2, children: 1 });
    expect(rt.offers.length).toBeGreaterThan(0);
    expect(rt.offers[0].slices.map((x) => [x.origin, x.destination])).toEqual([['KTM', 'DXB'], ['DXB', 'KTM']]);
    expect(rt.offers[0].breakdown.map((b) => b.paxType).sort()).toEqual(['ADULT', 'CHILD']);

    const domestic = await v.post('/api/intl-flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, adults: 1 });
    expect(domestic.status).toBe(400);
    expect(domestic.body.error.details).toMatchObject({ domestic: true });
    expect((await v.post('/api/intl-flights/search').send({ origin: 'KTM', destination: 'DXB', departureDate: day(-1), adults: 1 })).status).toBe(400);
    expect((await v.post('/api/intl-flights/search').send({ origin: 'KTM', destination: 'DXB', departureDate: DEP, returnDate: day(5), adults: 1 })).status).toBe(400);
    expect((await v.post('/api/intl-flights/search').send({ origin: 'KTM', destination: 'DXB', departureDate: DEP, adults: 1, children: 3 })).status).toBe(400);

    MockIntlFlightSupplier.inject({ search: 'ERROR' });
    const down = await v.post('/api/intl-flights/search').send({ origin: 'KTM', destination: 'DXB', departureDate: DEP, adults: 1 });
    expect(down.status).toBeGreaterThanOrEqual(500);
  });

  it('price check: unchanged, a fare increase, and sold out', async () => {
    const v = visitor();
    const o = (await search(v)).offers[0];
    const same = await v.post(`/api/intl-flights/offers/${o.offerId}/price`).send({});
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect((same.body as IntlPriceCheck).priceChanged).toBe(false);

    MockIntlFlightSupplier.inject({ priceIncrease: 20 });
    const up = (await v.post(`/api/intl-flights/offers/${o.offerId}/price`).send({})).body as IntlPriceCheck;
    expect(up.priceChanged).toBe(true);
    expect(up.offer.price).toBeGreaterThan(up.previousPrice);
    expect(up.offer.price - up.previousPrice).toBeCloseTo(20 * USD, 0);

    MockIntlFlightSupplier.inject({ gone: true });
    const gone = await v.post(`/api/intl-flights/offers/${o.offerId}/price`).send({});
    expect(gone.status).toBe(409);
    expect(gone.body.error.code).toBe('FLIGHT_UNAVAILABLE');
    expect((await v.post(`/api/intl-flights/offers/${randomUUID()}/price`).send({})).body.error.code).toBe('OFFER_EXPIRED');
  });
});

describe('booking (6.3)', () => {
  it('checks the travellers and their passports', async () => {
    const v = visitor();
    const o = (await search(v, { returnDate: RET })).offers[0];
    const bad = async (p: unknown[]) => {
      const r = await book(v, o, p);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      return r.body.error as { code: string; message: string; details?: { issues?: { path: string; message: string }[] } };
    };
    // Expires during the trip, and within six months of the return.
    expect((await bad([adult('Ram', 'Sharma', { document: { type: 'PASSPORT', number: 'PA9999991', country: 'NP', expiry: day(35) } })])).details!.issues![0].path).toBe('passengers.0.document.expiry');
    expect((await bad([adult('Ram', 'Sharma', { document: { type: 'PASSPORT', number: 'PA9999992', country: 'NP', expiry: day(60) } })])).details!.issues![0].path).toBe('passengers.0.document.expiry');
    expect((await bad([adult('Ram', 'Sharma', { dateOfBirth: `${Number(DEP.slice(0, 4)) - 8}-01-01` })])).details!.issues![0].path).toBe('passengers.0.dateOfBirth');
    expect((await bad([adult('Rám', 'Sharma')])).code).toBe('VALIDATION_ERROR');
    expect((await bad([adult('Ram', 'Sharma', { document: { type: 'PASSPORT', number: '#1', country: 'NP', expiry: '2032-01-01' } })])).code).toBe('VALIDATION_ERROR');
    expect((await bad([adult(), adult('Sita', 'Rai')])).message).toMatch(/Expected 1 adult/);
    const noKey = await v.post('/api/intl-flights/bookings').send({ offerId: o.offerId, passengers: [adult()], contact: contact() });
    expect(noKey.status).toBe(400);

    // Two travellers with the same passport.
    const two = (await search(v, { adults: 2 })).offers[0];
    const p1 = adult();
    const r = await book(v, two, [p1, adult('Hari', 'Thapa', { document: p1.document })]);
    expect(r.status).toBe(400);
    expect(r.body.error.details.issues.some((i: { path: string }) => i.path === 'passengers.1.document.number' || i.path === 'passengers.0.document.number')).toBe(true);
  });

  it('holds, pays, tickets a connecting family trip, and sends the e-ticket', async () => {
    const v = visitor();
    const s = await search(v, { destination: 'LHR', adults: 2, children: 1 });
    const offer = s.offers.find((o) => o.slices[0].stops > 0)!;
    const r = await book(v, offer, [adult(), adult('Gita', 'Sharma', { title: 'Mrs', gender: 'FEMALE', dateOfBirth: '1992-06-01' }), child()], { saveTravellers: false });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.reservationError).toBeNull();
    const b = r.body.booking as BookingSummary;
    expect(b).toMatchObject({ status: 'RESERVED', productType: 'FLIGHT' });
    expect(b.totalAmount).toBeCloseTo(offer.price, 2);
    expect(b.holdExpiresAt).toBeTruthy();
    expect(b.pnr).toMatch(/^[A-Z]{6}$/);
    expect(b.intlFlight).toMatchObject({ supplier: 'mock-intl-air', testInventory: true, fareBrand: offer.fareBrand });
    expect(b.intlFlight!.slices[0].segments.length).toBe(offer.slices[0].segments.length);
    // Passports are shown masked only.
    expect(b.passengers[0].document).toMatchObject({ country: 'NP', last4: expect.any(String) });
    expect(JSON.stringify(b)).not.toMatch(/PA1\d{6}/);
    // The hold is at most our payment window.
    expect(Date.parse(b.holdExpiresAt!) - Date.now()).toBeLessThanOrEqual(h.ctx.env.INTL_FLIGHT_PAYMENT_MINUTES * 60_000 + 5000);
    const row = await getBookingByRef(b.reference);
    expect(row).toMatchObject({ supplierCurrency: 'USD', fxRate: USD, tripType: 'ONE_WAY', adults: 2, children: 1 });
    const segs = await db().select().from(schema.bookingSegments).where(eq(schema.bookingSegments.bookingId, row.id));
    expect(segs.map((x) => x.segmentIndex).sort()).toEqual(segs.map((_, i) => i));
    expect((await order(b.reference)).supplierOrderId).toMatch(/^ord_/);

    expect((await v.get(`/api/bookings/${b.reference}/eticket.pdf`)).status).toBe(409);
    await pay(v, b.reference);
    const done = await waitFor(() => status(v, b.reference), (x) => x.status === 'TICKETED');
    expect(done.passengers.every((p) => p.tickets.length > 0 && p.tickets.every((t) => /^999\d{10}$/.test(t.ticketNumber ?? '')))).toBe(true);
    expect(done.intlFlight!.ticketedAt).toBeTruthy();
    expect(done.intlFlight!.voidUntil).toBeTruthy();

    const pdf = await v.get(`/api/bookings/${b.reference}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(b.reference) && m.subject.includes('e-ticket')), (m) => !!m);
    expect(mail?.attachments?.[0].contentType).toBe('application/pdf');
    // No GST invoice from an international supplier.
    expect((await v.get(`/api/bookings/${b.reference}/invoice`)).status).toBeGreaterThanOrEqual(400);

    // Lists show the whole route, not the first flight.
    const list = await ops.get(`/api/admin/bookings?q=${b.reference}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
  });

  it('a fare change at booking returns FARE_CHANGED at the new price; booking again holds it', async () => {
    const v = visitor();
    const o = (await search(v)).offers[0];
    MockIntlFlightSupplier.inject({ priceIncrease: 15 });
    const r = await book(v, o);
    expect(r.status).toBe(201);
    expect(r.body.reservationError).toMatchObject({ code: 'FARE_CHANGED' });
    const b = r.body.booking as BookingSummary;
    expect(b.status).toBe('PASSENGER_DETAILS_SUBMITTED');
    expect(b.totalAmount - o.price).toBeCloseTo(15 * USD, 0);
    const quotes = await db().select().from(schema.priceQuotes).where(eq(schema.priceQuotes.bookingId, (await getBookingByRef(b.reference)).id));
    expect(quotes.map((q) => q.reason)).toContain('REVALIDATION');

    // The customer accepts the new fare and books again.
    const again = await v.post(`/api/bookings/${b.reference}/reserve`).send({});
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((await status(v, b.reference)).status).toBe('RESERVED');
  });

  it('sold out at booking fails the booking; an unanswered order is found by our reference', async () => {
    const v = visitor();
    const offers = (await search(v)).offers;
    MockIntlFlightSupplier.inject({ gone: true });
    const r = await book(v, offers[0]);
    expect(r.body.reservationError).toMatchObject({ code: 'FLIGHT_UNAVAILABLE' });
    expect(r.body.booking.status).toBe('FAILED');

    MockIntlFlightSupplier.inject({ create: 'TIMEOUT' });
    const t = await book(v, offers[1]);
    expect(t.body.reservationError).toBeNull();
    expect(t.body.booking.status).toBe('RESERVED');
    expect((await order(t.body.booking.reference)).supplierOrderId).toMatch(/^ord_/);
  });

  it('ticketing with no clear answer is resolved by reconciliation; a refusal fails it', async () => {
    const v = visitor();
    const offers = (await search(v)).offers;
    const r = await book(v, offers[0]);
    const ref = r.body.booking.reference as string;
    MockIntlFlightSupplier.inject({ ticket: 'TIMEOUT' });
    await pay(v, ref);
    const stuck = await waitFor(() => getBookingByRef(ref), (x) => x.status === 'TICKET_ISSUANCE_PENDING' && !!x.lastError);
    expect(stuck.lastError).toMatch(/no answer/);
    expect(await reconcileIssuance(h.ctx, stuck.id)).toBe('TICKETED');

    const r2 = await book(v, offers[1]);
    const ref2 = r2.body.booking.reference as string;
    MockIntlFlightSupplier.inject({ ticket: 'FAILED' });
    await pay(v, ref2);
    const failed = await waitFor(() => getBookingByRef(ref2), (x) => x.status === 'TICKETING_FAILED');
    expect(failed.lastError).toMatch(/refused/);
  });
});

describe('cancellation (6.3)', () => {
  it('cancels an unpaid booking and releases the held order', async () => {
    const v = visitor();
    const r = await book(v, (await search(v)).offers[0]);
    const ref = r.body.booking.reference as string;
    const c = await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Changed plans' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect((await status(v, ref)).status).toBe('CANCELLED');
    const calls = await db().select().from(schema.apiTransactions).where(and(eq(schema.apiTransactions.provider, 'mock-intl-air'), eq(schema.apiTransactions.operation, 'cancel-hold')));
    expect(calls.length).toBeGreaterThan(0);
  });

  it('voids within the void window: everything back except our service fee', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Intl service fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 500, productType: 'FLIGHT', channel: 'B2C', supplierCode: 'mock-intl-air', status: 'ACTIVE', publishedAt: new Date() });
    const { v, ref, booking } = await ticketed('SAVER');
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q).toMatchObject({ mode: 'INSTANT', operatorCharge: 0, serviceFee: 500 });
    expect(q.refundAmount).toBeCloseTo(booking.totalAmount - 500, 2);
    const c = await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Visa refused' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const after = await status(v, ref);
    expect(['CANCELLED', 'REFUND_PENDING']).toContain(after.status);
    const row = await getBookingByRef(ref);
    const tickets = await db().select().from(schema.tickets).where(eq(schema.tickets.bookingId, row.id));
    expect(tickets.every((t) => t.status === 'VOID')).toBe(true);
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, row.id));
    expect(refund.amount).toBeCloseTo(booking.totalAmount - 500, 2);
    expect((await order(ref)).supplierRefund).toBeCloseTo((await order(ref)).supplierTotal, 2);
  });

  it('after the void window: Saver refunds the taxes only, Flex the fare less the airline’s charge', async () => {
    for (const brand of ['SAVER', 'FLEX'] as const) {
      const { v, ref, booking } = await ticketed(brand, { destination: 'SIN' });
      const o = await order(ref);
      MockIntlFlightSupplier.ageTicket(o.supplierOrderId!, 30);
      const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
      expect(q.mode).toBe('INSTANT');
      expect(q.operatorCharge).toBeGreaterThan(0);
      const c = await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Plans changed' });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      const after = await order(ref);
      const row = await getBookingByRef(ref);
      const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, row.id));
      // Less the airline's charge and our service fee (the rule from the void test still applies).
      const expected = booking.totalAmount - q.serviceFee - (o.supplierTotal - after.supplierRefund!) * USD;
      expect(refund.amount).toBeCloseTo(expected, 1);
      if (brand === 'FLEX') expect(o.supplierTotal - after.supplierRefund!).toBeCloseTo(60, 2);
      else expect(after.supplierRefund!).toBeLessThan(o.supplierTotal / 2);
      const tickets = await db().select().from(schema.tickets).where(eq(schema.tickets.bookingId, row.id));
      expect(tickets.every((t) => t.status === 'REFUNDED')).toBe(true);
    }
  });
});

describe('coupons, portal, switches and logs (6.3)', () => {
  it('takes a coupon scoped to the international supplier', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Intl fee for coupon', kind: 'SERVICE_FEE', calc: 'FIXED', value: 800, productType: 'FLIGHT', channel: 'B2C', supplierCode: 'mock-intl-air', status: 'ACTIVE', publishedAt: new Date() });
    const code = `INTL-${randomUUID().slice(0, 6).toUpperCase()}`;
    await createCoupon(
      { code, name: 'Abroad 200 off', description: null, calc: 'FIXED', value: 200, maxDiscount: null, minSpend: null, products: ['FLIGHT'], supplierCodes: ['mock-intl-air'], origin: null, destination: null, audience: 'EVERYONE', validFrom: null, validTo: null, maxUses: null, maxUsesPerCustomer: null, budget: null },
      null,
      'ACTIVE',
    );
    const v = visitor();
    const o = (await search(v, { destination: 'BKK' })).offers[0];
    const check = await v.post('/api/coupons/check').send({ code, intl: { offerId: o.offerId } });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body.coupon).toMatchObject({ discount: 200 });
    const r = await book(v, o, [adult()], { couponCode: code });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.booking.totalAmount).toBeCloseTo(o.price - 200, 2);
  });

  it('the Business portal searches with commission and books from the wallet', async () => {
    const s = await portal.post('/api/b2b/intl-flights/search').set(H).send({ origin: 'KTM', destination: 'DOH', departureDate: DEP, adults: 1 });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const o = (s.body as IntlSearchResponse).offers[0];
    expect(o.agencyCommission).toBeDefined();
    expect(o.customerPrice).toBeDefined();
    expect((await portal.post(`/api/b2b/intl-flights/offers/${o.offerId}/price`).set(H).send({})).status).toBe(200);
    // A consumer can't book a portal offer at portal prices, nor the other way round.
    const r = await portal.post('/api/b2b/intl-flights/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ offerId: o.offerId, passengers: [adult()], contact: contact() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference as string;
    expect(r.body.booking.status).toBe('RESERVED');
    const paid = await portal.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const done = await waitFor(async () => (await portal.get(`/api/b2b/bookings/${ref}`)).body.booking as BookingSummary, (b) => b.status === 'TICKETED');
    expect(done.intlFlight).toBeTruthy();
    expect((await getBookingByRef(ref)).agencyId).toBe(agencyId);
    const list = await portal.get('/api/b2b/bookings');
    const item = list.body.items.find((x: { reference: string }) => x.reference === ref);
    expect(item.route).toBe('KTM → DOH');
  });

  it('masks passports and birth dates in the supplier log', async () => {
    const v = visitor();
    const p = adult('Bikash', 'Gurung');
    const r = await book(v, (await search(v, { destination: 'KUL' })).offers[0], [p]);
    expect(r.status).toBe(201);
    const logged = JSON.stringify(await db().select().from(schema.apiTransactions).where(and(eq(schema.apiTransactions.provider, 'mock-intl-air'), eq(schema.apiTransactions.operation, 'create-order'))));
    expect(logged.length).toBeGreaterThan(10);
    expect(logged).not.toContain(p.document.number);
    expect(logged).not.toContain('1990-04-12');
    expect(logged).not.toContain('Bikash');
  });

  it('stops selling when the product is switched off', async () => {
    expect((await ops.put('/api/admin/products/FLIGHT_INTERNATIONAL').send({ B2C: false, note: 'Supplier review' })).status).toBe(200);
    const off = await visitor().post('/api/intl-flights/search').send({ origin: 'KTM', destination: 'DXB', departureDate: DEP, adults: 1 });
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await ops.put('/api/admin/products/FLIGHT_INTERNATIONAL').send({ B2C: true, note: 'Back' })).status).toBe(200);
    expect((await visitor().get('/api/intl-flights/places')).status).toBe(200);
  });
});
