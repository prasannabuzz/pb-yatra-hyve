import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BookingSummary, HotelRateCheck, HotelRatesResponse, HotelRateView, HotelSearchResponse } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { MockHotelSupplier } from '../../src/integrations/hotels/mock/mock-hotels.supplier';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { getBookingByRef } from '../../src/modules/bookings/booking-view';
import { expireHolds } from '../../src/modules/bookings/orchestrator';
import { reconcileIssuance } from '../../src/modules/tickets/ticketing.service';
import { createCoupon } from '../../src/modules/pricing/coupons.service';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 6.4 — Hotels through the hotel contract and its test supplier: destinations and search, a hotel's rates, the rate
 * check, lead guests per room, payment then confirmation (with lookups on unclear answers), the voucher, cancellation
 * free before the deadline and charged after it, the Business portal, coupons, masking and the product switch.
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
const IN = day(30);
const OUT = day(33);

function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;

const stay = (extra: Record<string, unknown> = {}) => ({ destination: 'KTM', checkIn: IN, checkOut: OUT, rooms: [{ adults: 2, childAges: [] }], ...extra });
const contact = (tag = randomUUID().slice(0, 6)) => ({ name: 'Sita Rai', email: `hotel-${tag}@example.com`, phone: '9841000000' });
const guest = (first = 'Ram', last = 'Sharma', title = 'Mr') => ({ leadGuest: { title, firstName: first, lastName: last } });

async function search(v: Visitor, body: Record<string, unknown> = {}) {
  const r = await v.post('/api/hotels/search').send(stay(body));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as HotelSearchResponse;
}

async function rates(v: Visitor, body: Record<string, unknown> = {}, pick = 0) {
  const s = await search(v, body);
  const hotel = s.hotels[pick];
  const r = await v.post(`/api/hotels/${encodeURIComponent(hotel.hotelId)}/rates`).send(stay(body));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as HotelRatesResponse;
}

async function book(v: Visitor, rate: HotelRateView, rooms: unknown[] = [guest()], extra: Record<string, unknown> = {}) {
  return v.post('/api/hotels/bookings').set('Idempotency-Key', randomUUID()).send({ offerId: rate.offerId, rooms, contact: contact(), ...extra });
}

async function pay(v: Visitor, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

const status = async (v: Visitor, ref: string) => (await v.get(`/api/bookings/${ref}`)).body.booking as BookingSummary;
const stayRow = async (ref: string) => {
  const b = await getBookingByRef(ref);
  const [s] = await db().select().from(schema.bookingHotels).where(eq(schema.bookingHotels.bookingId, b.id));
  return s;
};

/** A confirmed one-room stay on the cheapest rate that is (or isn't) refundable. */
async function confirmed(refundable: boolean, body: Record<string, unknown> = {}) {
  const v = visitor();
  const rs = await rates(v, body);
  const rate = rs.rates.find((r) => r.refundable === refundable)!;
  const r = await book(v, rate);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  await pay(v, ref);
  const done = await waitFor(() => status(v, ref), (x) => x.status === 'TICKETED');
  return { v, ref, rate, booking: done };
}

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'hotel.ops@x.test', 'OPERATIONS_MANAGER');
  const staff = await insertStaff(h.db, 'hotel.staff@x.test', 'AGENCY_MANAGER', PW);
  await db().insert(schema.exchangeRates).values({ currency: 'USD', rate: USD, bufferPercent: 0, maxAgeDays: 30, source: 'test', effectiveFrom: new Date(Date.now() - 60_000), setBy: staff.id, approvedBy: staff.id });

  const a = await createAgency({ legalName: 'Hotel Travels Pvt Ltd', email: 'owner@hotel.test' }, staff.id);
  agencyId = a.id;
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email: 'owner@hotel.test', fullName: 'Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  const t = await requestTopup({ agencyId: a.id, amount: 2_000_000, method: 'BANK_TRANSFER', bankReference: 'HOTEL-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  const fin = await insertStaff(h.db, 'hotel.fin@x.test', 'FINANCE_MANAGER', PW);
  await decideTopup(t.id, true, fin.id, 'received');
  portal = supertest.agent(h.app);
  expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@hotel.test', password: PW })).status).toBe(200);
});
afterAll(async () => h.close());
beforeEach(() => MockHotelSupplier.reset());

describe('search, rates and the rate check (6.4)', () => {
  it('lists destinations and finds hotels priced in rupees at Finance’s rate, cheapest first', async () => {
    const v = visitor();
    const d = await v.get('/api/hotels/destinations');
    expect(d.status).toBe(200);
    expect(d.body.destinations[0]).toMatchObject({ country: 'NP' });
    expect(d.body.destinations.find((x: { code: string }) => x.code === 'DXB')).toMatchObject({ name: 'Dubai', countryName: 'United Arab Emirates' });

    const s = await search(v);
    expect(s.nights).toBe(3);
    expect(s.destination).toMatchObject({ code: 'KTM', name: 'Kathmandu' });
    expect(s.hotels.length).toBeGreaterThan(2);
    expect(s.hotels[0]).toMatchObject({ supplier: 'mock-hotels', testInventory: true, city: 'Kathmandu' });
    expect(s.hotels[0].hotelId).toMatch(/^mock-hotels:KTM-\d$/);
    expect(s.hotels.map((x) => x.priceFrom)).toEqual([...s.hotels.map((x) => x.priceFrom)].sort((a, b) => a - b));
    expect(s.hotels[0].agencyCommission).toBeUndefined();
    // A rupee price from a dollar rate: whole paisa, at least the dollar price at Finance's rate.
    expect(s.hotels[0].priceFrom).toBeGreaterThan(20 * 3 * USD);
  });

  it('refuses bad stays and reports a supplier outage', async () => {
    const v = visitor();
    for (const [body, msg] of [
      [{ checkIn: day(-1) }, /past/],
      [{ checkOut: IN }, /after the check-in/],
      [{ checkOut: day(70) }, /at most 30 nights/],
      [{ destination: 'ZZZ' }, /destination/],
    ] as const) {
      const r = await v.post('/api/hotels/search').send(stay(body));
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.error.message).toMatch(msg);
    }
    expect((await v.post('/api/hotels/search').send(stay({ rooms: [{ adults: 5, childAges: [] }] }))).status).toBe(400);
    expect((await v.post('/api/hotels/search').send(stay({ rooms: [{ adults: 1, childAges: [18] }] }))).status).toBe(400);
    MockHotelSupplier.inject({ search: 'ERROR' });
    const down = await v.post('/api/hotels/search').send(stay());
    expect(down.status).toBe(502);
  });

  it('shows a hotel with its rooms, boards and cancellation policies, and checks a rate', async () => {
    const v = visitor();
    const rs = await rates(v, { destination: 'PKR' });
    expect(rs.hotel).toMatchObject({ city: 'Pokhara', testInventory: true, checkInFrom: '14:00' });
    expect(rs.hotel.photos.length).toBeGreaterThan(1);
    expect(rs.hotel.photos[0].url).toMatch(/^data:image\/svg\+xml,/);
    expect(rs.hotel.amenities).toContain('Free Wi-Fi');
    const flex = rs.rates.find((r) => r.refundable)!;
    const nr = rs.rates.find((r) => !r.refundable && r.roomName === flex.roomName && r.board === flex.board)!;
    expect(nr.price).toBeLessThan(flex.price);
    expect(flex.cancellation.freeUntil).toBeTruthy();
    expect(flex.cancellation.summary[0]).toMatch(/^Free cancellation until/);
    expect(nr.cancellation.summary[0]).toMatch(/Non-refundable/);
    expect(flex.pricePerNight).toBeCloseTo(flex.price / 3, 1);

    const same = await v.post(`/api/hotels/rates/${flex.offerId}/check`).send({});
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect((same.body as HotelRateCheck).priceChanged).toBe(false);

    MockHotelSupplier.inject({ priceIncrease: 10 });
    const up = (await v.post(`/api/hotels/rates/${flex.offerId}/check`).send({})).body as HotelRateCheck;
    expect(up.priceChanged).toBe(true);
    expect(up.rate.price - flex.price).toBeCloseTo(10 * USD, 0);

    MockHotelSupplier.inject({ gone: true });
    const gone = await v.post(`/api/hotels/rates/${flex.offerId}/check`).send({});
    expect(gone.status).toBe(409);
    expect(gone.body.error.code).toBe('ROOM_UNAVAILABLE');
  });

  it('a Dubai stay states the tax paid at the hotel', async () => {
    const rs = await rates(visitor(), { destination: 'DXB' });
    expect(rs.rates[0].payAtHotel).toEqual({ amount: 45, currency: 'AED' });
  });
});

describe('booking, payment and confirmation (6.4)', () => {
  it('books two rooms for a family, confirms after payment, with the voucher and its email', async () => {
    const v = visitor();
    const body = { rooms: [{ adults: 2, childAges: [7] }, { adults: 1, childAges: [] }] };
    const rs = await rates(v, body);
    const rate = rs.rates.find((r) => r.refundable)!;

    // One lead guest per room, adult titles, two different people.
    const short = await book(v, rate, [guest()]);
    expect(short.status).toBe(400);
    const badTitle = await book(v, rate, [guest('Ram', 'Sharma', 'Mstr'), guest('Gita', 'Sharma', 'Mrs')]);
    expect(badTitle.status).toBe(400);
    expect(badTitle.body.error.details.issues[0].path).toBe('rooms.0.leadGuest.title');
    const twice = await book(v, rate, [guest(), guest()]);
    expect(twice.body.error.details.issues[0].path).toBe('rooms.1.leadGuest.firstName');

    const r = await book(v, rate, [guest(), guest('Gita', 'Sharma', 'Mrs')], { specialRequests: 'Rooms next to each other' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const b = r.body.booking as BookingSummary;
    expect(b).toMatchObject({ productType: 'HOTEL', status: 'PASSENGER_DETAILS_SUBMITTED', totalAmount: rate.price });
    expect(b.statusLabel).toBe('Awaiting payment');
    expect(b.holdExpiresAt).toBeTruthy();
    expect(b.hotel).toMatchObject({ nights: 3, roomName: rate.roomName, board: rate.board, supplierReference: null });
    expect(b.hotel!.rooms).toEqual([
      { adults: 2, childAges: [7], leadGuest: 'Mr RAM SHARMA' },
      { adults: 1, childAges: [], leadGuest: 'Mrs GITA SHARMA' },
    ]);
    const row = await getBookingByRef(b.reference);
    expect(row).toMatchObject({ adults: 3, children: 1, supplierCurrency: 'USD' });
    // The voucher waits for the hotel's confirmation.
    expect((await v.get(`/api/bookings/${b.reference}/eticket.pdf`)).status).toBe(409);

    // The same hotel and dates can't be booked twice by the same contact while the first waits for payment.
    const again = await v.post('/api/hotels/bookings').set('Idempotency-Key', randomUUID()).send({ offerId: rate.offerId, rooms: [guest(), guest('Gita', 'Sharma', 'Mrs')], contact: { name: 'Sita Rai', email: row.contactEmail, phone: '9841000000' } });
    expect(again.status).toBe(409);
    expect(again.body.error.details.reference).toBe(b.reference);

    await pay(v, b.reference);
    const done = await waitFor(() => status(v, b.reference), (x) => x.status === 'TICKETED');
    expect(done.statusLabel).toBe('Hotel confirmed');
    expect(done.hotel!.supplierReference).toMatch(/^HTL-/);
    expect(done.hotel!.hotelConfirmation).toMatch(/^TC/);
    expect(done.pnr).toBe(done.hotel!.hotelConfirmation);

    const pdf = await v.get(`/api/bookings/${b.reference}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(b.reference) && m.subject.includes('hotel is confirmed')), (m) => !!m);
    expect(mail?.attachments?.[0]).toMatchObject({ contentType: 'application/pdf', filename: `YatraHyve-Hotel-${b.reference}.pdf` });
    expect(JSON.stringify(mail)).toContain('(3 nights)');
    // No GST invoice from a hotel supplier.
    expect((await v.get(`/api/bookings/${b.reference}/invoice`)).status).toBeGreaterThanOrEqual(400);

    // Operations lists the stay by hotel and check-in.
    const list = await ops.get(`/api/admin/bookings?q=${b.reference}`);
    const item = list.body.bookings.find((x: { reference: string }) => x.reference === b.reference);
    expect(item.travel).toMatchObject({ departureDate: IN, stay: { hotel: rs.hotel.name, city: 'Kathmandu', nights: 3 } });

  });

  it('a price change at booking returns FARE_CHANGED; booking again takes the new price', async () => {
    const v = visitor();
    const rate = (await rates(v)).rates[0];
    MockHotelSupplier.inject({ priceIncrease: 12 });
    const r = await book(v, rate);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('FARE_CHANGED');
    expect(r.body.error.details.newTotal - rate.price).toBeCloseTo(12 * USD, 0);
    const ok = await book(v, rate);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.booking.totalAmount).toBeCloseTo(r.body.error.details.newTotal, 2);
    await pay(v, ok.body.booking.reference);
    await waitFor(() => status(v, ok.body.booking.reference), (x) => x.status === 'TICKETED');
  });

  it('an unclear answer is found by our reference; on request waits for reconciliation; a refusal fails', async () => {
    const v = visitor();
    const list = (await rates(v, { destination: 'BKK' })).rates;

    // The supplier booked it but the answer timed out: found by our reference straight away.
    const r1 = await book(v, list[0]);
    MockHotelSupplier.inject({ book: 'TIMEOUT' });
    await pay(v, r1.body.booking.reference);
    await waitFor(() => status(v, r1.body.booking.reference), (x) => x.status === 'TICKETED');
    const calls = await db().select().from(schema.apiTransactions).where(and(eq(schema.apiTransactions.provider, 'mock-hotels'), eq(schema.apiTransactions.operation, 'book')));
    expect(calls.length).toBeGreaterThan(0);

    // On request: not confirmed yet; reconciliation looks again.
    const r2 = await book(v, list[1]);
    const ref2 = r2.body.booking.reference as string;
    MockHotelSupplier.inject({ book: 'PENDING' });
    await pay(v, ref2);
    const stuck = await waitFor(() => getBookingByRef(ref2), (x) => x.status === 'TICKET_ISSUANCE_PENDING' && !!x.lastError);
    expect(stuck.lastError).toMatch(/On request/);
    expect(await reconcileIssuance(h.ctx, stuck.id)).toBe('TICKETED');

    // Refused after payment: Operations takes over.
    const r3 = await book(v, list[2]);
    const ref3 = r3.body.booking.reference as string;
    MockHotelSupplier.inject({ book: 'FAILED' });
    await pay(v, ref3);
    const failed = await waitFor(() => getBookingByRef(ref3), (x) => x.status === 'TICKETING_FAILED');
    expect(failed.lastError).toMatch(/no rooms left/);
  });

  it('an unpaid booking can be cancelled, and lapses when its payment window ends', async () => {
    const v = visitor();
    const list = (await rates(v, { destination: 'CTW' })).rates;
    const r = await book(v, list[0]);
    const ref = r.body.booking.reference as string;
    expect((await v.get(`/api/bookings/${ref}/cancellation`)).body.quote.mode).toBe('FREE');
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Changed plans' })).status).toBe(200);
    expect((await status(v, ref)).status).toBe('CANCELLED');

    const late = await book(v, list[1]);
    const row = await getBookingByRef(late.body.booking.reference);
    await db().update(schema.bookings).set({ holdExpiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.bookings.id, row.id));
    await expireHolds();
    const after = await status(v, row.reference);
    expect(after.status).toBe('EXPIRED');
    expect(after.statusLabel).toBe('Payment window expired');
  });
});

describe('cancellation (6.4)', () => {
  it('before the deadline: free, everything back except our service fee', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Hotel service fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 300, productType: 'HOTEL', channel: 'B2C', supplierCode: 'mock-hotels', status: 'ACTIVE', publishedAt: new Date() });
    const { v, ref, booking } = await confirmed(true);
    // One room: the fee applies once per room.
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q).toMatchObject({ mode: 'INSTANT', operatorCharge: 0, serviceFee: 300 });
    expect(q.refundAmount).toBeCloseTo(booking.totalAmount - 300, 2);
    const c = await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Trip postponed' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(['CANCELLED', 'REFUND_PENDING']).toContain((await status(v, ref)).status);
    const row = await getBookingByRef(ref);
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, row.id));
    expect(refund.amount).toBeCloseTo(booking.totalAmount - 300, 2);
    const s = await stayRow(ref);
    expect(s.supplierCharge).toBe(0);
    expect(s.cancellationReference).toMatch(/^CXL-/);
    const after = await status(v, ref);
    expect(after.hotel!.cancelledAt).toBeTruthy();
  });

  it('inside the deadline the hotel keeps the first night; a non-refundable rate refunds nothing', async () => {
    const soon = { checkIn: day(2), checkOut: day(4) };
    const { v, ref, booking } = await confirmed(true, soon);
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q.mode).toBe('INSTANT');
    expect(q.operatorCharge).toBeGreaterThan(0);
    expect(q.reason).toMatch(/deadline has passed/);
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Ill' })).status).toBe(200);
    const s = await stayRow(ref);
    expect(s.supplierCharge).toBeGreaterThan(0);
    expect(s.supplierCharge!).toBeLessThan(s.supplierTotal);
    const row = await getBookingByRef(ref);
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, row.id));
    expect(refund.amount).toBeCloseTo(booking.totalAmount - q.serviceFee - s.supplierCharge! * USD, 1);

    const nr = await confirmed(false, { destination: 'DEL' });
    const nq = (await nr.v.get(`/api/bookings/${nr.ref}/cancellation`)).body.quote;
    expect(nq).toMatchObject({ mode: 'INSTANT', refundAmount: 0 });
    expect(nq.reason).toMatch(/nothing will be refunded/);
    expect((await nr.v.post(`/api/bookings/${nr.ref}/cancel`).send({ reason: 'No longer going' })).status).toBe(200);
    expect((await status(nr.v, nr.ref)).status).toBe('CANCELLED');
    const nrow = await getBookingByRef(nr.ref);
    expect(await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, nrow.id))).toHaveLength(0);
  });

  it('a refusal by the hotel leaves the booking confirmed', async () => {
    const { v, ref } = await confirmed(true, { destination: 'SIN' });
    MockHotelSupplier.inject({ cancel: 'FAILED' });
    const c = await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'x' });
    expect(c.status).toBe(422);
    expect((await status(v, ref)).status).toBe('TICKETED');
  });
});

describe('coupons, portal, switches and logs (6.4)', () => {
  it('takes a coupon for hotels', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Hotel fee for coupon', kind: 'SERVICE_FEE', calc: 'FIXED', value: 600, productType: 'HOTEL', channel: 'B2C', supplierCode: 'mock-hotels', status: 'ACTIVE', publishedAt: new Date() });
    const code = `STAY-${randomUUID().slice(0, 6).toUpperCase()}`;
    await createCoupon(
      { code, name: 'Stay 250 off', description: null, calc: 'FIXED', value: 250, maxDiscount: null, minSpend: null, products: ['HOTEL'], supplierCodes: null, origin: null, destination: null, audience: 'EVERYONE', validFrom: null, validTo: null, maxUses: null, maxUsesPerCustomer: null, budget: null },
      null,
      'ACTIVE',
    );
    const v = visitor();
    const rate = (await rates(v, { destination: 'KUL' })).rates[0];
    const check = await v.post('/api/coupons/check').send({ code, hotel: { offerId: rate.offerId } });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body.coupon).toMatchObject({ discount: 250 });
    const r = await book(v, rate, [guest()], { couponCode: code });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.booking.totalAmount).toBeCloseTo(rate.price - 250, 2);
  });

  it('the Business portal searches with commission and books from the wallet', async () => {
    const s = await portal.post('/api/b2b/hotels/search').set(H).send(stay({ destination: 'LON' }));
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const hotel = (s.body as HotelSearchResponse).hotels[0];
    expect(hotel.agencyCommission).toBeDefined();
    const rs = await portal.post(`/api/b2b/hotels/${encodeURIComponent(hotel.hotelId)}/rates`).set(H).send(stay({ destination: 'LON' }));
    expect(rs.status, JSON.stringify(rs.body)).toBe(200);
    const rate = (rs.body as HotelRatesResponse).rates[0];
    expect(rate.customerPrice).toBeDefined();
    expect((await portal.post(`/api/b2b/hotels/rates/${rate.offerId}/check`).set(H).send({})).status).toBe(200);
    const r = await portal.post('/api/b2b/hotels/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ offerId: rate.offerId, rooms: [guest('Hari', 'Thapa')], contact: contact() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference as string;
    const paid = await portal.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const done = await waitFor(async () => (await portal.get(`/api/b2b/bookings/${ref}`)).body.booking as BookingSummary, (b) => b.status === 'TICKETED');
    expect(done.hotel?.city).toBe('London');
    expect((await getBookingByRef(ref)).agencyId).toBe(agencyId);
    const list = await portal.get('/api/b2b/bookings');
    const item = list.body.items.find((x: { reference: string }) => x.reference === ref);
    expect(item.route).toBe(`${hotel.name}, London`);
    expect(item.travelDate).toBe(IN);
  });

  it('masks guest names, contact details and requests in the supplier log', async () => {
    const v = visitor();
    const rate = (await rates(v, { destination: 'KTM' }, 1)).rates[0];
    const r = await book(v, rate, [guest('Bikash', 'Gurung')], { specialRequests: 'Celebrating our anniversary' });
    expect(r.status).toBe(201);
    await pay(v, r.body.booking.reference);
    await waitFor(() => status(v, r.body.booking.reference), (x) => x.status === 'TICKETED');
    const logged = JSON.stringify(await db().select().from(schema.apiTransactions).where(and(eq(schema.apiTransactions.provider, 'mock-hotels'), eq(schema.apiTransactions.operation, 'book'))));
    expect(logged.length).toBeGreaterThan(10);
    expect(logged).not.toContain('Bikash');
    expect(logged).not.toContain('BIKASH');
    expect(logged).not.toContain('anniversary');
    expect(logged).not.toMatch(/hotel-[0-9a-f]{6}@/);
  });

  it('stops selling when the product is switched off', async () => {
    expect((await ops.put('/api/admin/products/HOTEL').send({ B2C: false, note: 'Supplier review' })).status).toBe(200);
    const off = await visitor().post('/api/hotels/search').send(stay());
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await portal.post('/api/b2b/hotels/search').set(H).send(stay())).status).toBe(200);
    expect((await ops.put('/api/admin/products/HOTEL').send({ B2C: true, note: 'Back' })).status).toBe(200);
    expect((await visitor().get('/api/hotels/destinations')).status).toBe(200);
  });
});
