import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { rentalDistanceKm, type BookingSummary, type RentalOfferView, type RentalPartnerAdmin, type RentalSearchResponse } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { MockRentalSupplier } from '../../src/integrations/rentals/mock/mock-rental.supplier';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { getBookingByRef } from '../../src/modules/bookings/booking-view';
import { expireHolds } from '../../src/modules/bookings/orchestrator';
import { reconcileIssuance } from '../../src/modules/tickets/ticketing.service';
import { createCoupon } from '../../src/modules/pricing/coupons.service';
import { ensureRentalSamples } from '../../src/modules/rentals/rental-admin.service';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 6.7 — Vehicle rentals with a driver through the rental contract: the test supplier and partner fleets managed in
 * Operations. Search for transfers and hires, the offer check, booking, payment then confirmation (with lookups on
 * unclear answers), the voucher and its email, the driver assignment, availability on a partner's fleet, cancellation
 * free before the partner's deadline and charged after it, coupons, the Business portal, masking and the switch.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `pw-${randomUUID()}`;
type Ops = Awaited<ReturnType<typeof opsAgent>>;
let h: Harness;
let ops: Ops;
let portal: ReturnType<typeof supertest.agent>;
let agencyId: string;

const nepal = (ms = 0) => new Date(Date.now() + 5.75 * 3600_000 + ms).toISOString();
const day = (n: number) => nepal(n * 86_400_000).slice(0, 10);

function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;

const transfer = (extra: Record<string, unknown> = {}) => ({ kind: 'TRANSFER', pickup: 'KTM-AIRPORT', dropoff: 'PKR-CITY', pickupDate: day(20), pickupTime: '09:00', passengers: 3, bags: 2, ...extra });
const hire = (extra: Record<string, unknown> = {}) => ({ kind: 'HIRE', pickup: 'KTM-CITY', dropoff: 'KTM-CITY', pickupDate: day(20), pickupTime: '08:00', endDate: day(22), passengers: 2, bags: 1, ...extra });
const contact = (tag = randomUUID().slice(0, 6)) => ({ name: 'Sita Rai', email: `rental-${tag}@example.com`, phone: '9841000000' });
const lead = (first = 'Ram', last = 'Sharma', title = 'Mr') => ({ title, firstName: first, lastName: last });

async function search(v: Visitor, body: Record<string, unknown>) {
  const r = await v.post('/api/rentals/search').send(body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as RentalSearchResponse;
}
const from = (s: RentalSearchResponse, supplier: string, category?: string) => s.offers.find((o) => o.supplier === supplier && (!category || o.category === category))!;

async function book(v: Visitor, offer: RentalOfferView, extra: Record<string, unknown> = {}) {
  return v.post('/api/rentals/bookings').set('Idempotency-Key', randomUUID()).send({ offerId: offer.offerId, lead: lead(), pickupAddress: 'Arrivals hall, Tribhuvan International Airport', flightNumber: 'QR 652', contact: contact(), ...extra });
}

async function pay(v: Visitor, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

const status = async (v: Visitor, ref: string) => (await v.get(`/api/bookings/${ref}`)).body.booking as BookingSummary;

async function confirmed(body: Record<string, unknown>, supplier = 'mock-rental', category?: string) {
  const v = visitor();
  const offer = from(await search(v, body), supplier, category);
  const r = await book(v, offer);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  await pay(v, ref);
  const done = await waitFor(() => status(v, ref), (x) => x.status === 'TICKETED');
  return { v, ref, offer, booking: done };
}

const partner = (extra: Record<string, unknown> = {}) => ({
  code: `TEST-${randomUUID().slice(0, 6).toUpperCase()}`,
  name: 'Himal Test Cabs',
  phone: '014000000',
  email: null,
  places: ['KTM-CITY', 'KTM-AIRPORT'],
  driverHoursPerDay: 10,
  driverNote: null,
  inclusions: ['Vehicle and driver', 'Fuel'],
  exclusions: ['Parking'],
  cancelFreeHours: 48,
  cancelChargePercent: 40,
  fleet: [{ category: 'SEDAN', vehicle: 'Suzuki Dzire or similar', seats: 3, bags: 2, airCon: true, vehicles: 1, dayRate: 4000, kmPerDay: 150, extraKmRate: 30, perKmRate: 40, minTransferFare: 1000, nightAllowance: 800, active: true }],
  ...extra,
});

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'rental.ops@x.test', 'OPERATIONS_MANAGER');
  const staff = await insertStaff(h.db, 'rental.staff@x.test', 'AGENCY_MANAGER', PW);
  const a = await createAgency({ legalName: 'Rental Travels Pvt Ltd', email: 'owner@rental.test' }, staff.id);
  agencyId = a.id;
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email: 'owner@rental.test', fullName: 'Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  const t = await requestTopup({ agencyId: a.id, amount: 1_000_000, method: 'BANK_TRANSFER', bankReference: 'RENTAL-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  const fin = await insertStaff(h.db, 'rental.fin@x.test', 'FINANCE_MANAGER', PW);
  await decideTopup(t.id, true, fin.id, 'received');
  portal = supertest.agent(h.app);
  expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@rental.test', password: PW })).status).toBe(200);
});
afterAll(async () => h.close());
beforeEach(() => MockRentalSupplier.reset());

describe('search and the offer check (6.7)', () => {
  it('lists places and finds vehicles with a driver for a transfer, cheapest first, marked as test inventory', async () => {
    const v = visitor();
    const p = await v.get('/api/rentals/places');
    expect(p.status).toBe(200);
    expect(p.body.places.find((x: { code: string }) => x.code === 'KTM-AIRPORT')).toMatchObject({ kind: 'AIRPORT', city: 'Kathmandu' });

    const s = await search(v, transfer());
    expect(s.trip).toMatchObject({ kind: 'TRANSFER', kindLabel: 'One-way transfer', days: 1, endDate: day(20), distanceKm: rentalDistanceKm('KTM-AIRPORT', 'PKR-CITY') });
    expect(s.trip.distanceKm).toBeGreaterThan(150);
    const mock = s.offers.filter((o) => o.supplier === 'mock-rental');
    expect(mock.map((o) => o.category).sort()).toEqual(['MINIBUS', 'SEDAN', 'SUV', 'VAN']);
    expect(s.offers.map((o) => o.price)).toEqual([...s.offers.map((o) => o.price)].sort((a, b) => a - b));
    const sedan = from(s, 'mock-rental', 'SEDAN');
    expect(sedan).toMatchObject({ testInventory: true, partnerName: 'Test Rentals (not a real company)', seats: 3, kmPerDay: null, pricePerDay: null });
    expect(sedan.agencyCommission).toBeUndefined();
    expect(sedan.inclusions).toContain('Fuel');
    expect(sedan.cancellation.summary[0]).toMatch(/^Free cancellation until/);
    expect(sedan.cancellation.summary.join(' ')).toMatch(/no-show is charged in full/);

    // Too many passengers for a car: only bigger vehicles.
    const big = await search(v, transfer({ passengers: 8 }));
    expect(big.offers.every((o) => o.seats >= 8)).toBe(true);
    expect(big.offers.map((o) => o.category)).not.toContain('SEDAN');
  });

  it('prices a hire by the day, with the kilometres included and the rate for more', async () => {
    const s = await search(visitor(), hire());
    expect(s.trip).toMatchObject({ kind: 'HIRE', days: 3, distanceKm: 10 });
    const suv = from(s, 'mock-rental', 'SUV');
    expect(suv.kmPerDay).toBe(150);
    expect(suv.extraKmRate).toBeGreaterThan(0);
    expect(suv.pricePerDay).toBeCloseTo(suv.price / 3, 1);
    expect(suv.exclusions.join(' ')).toMatch(/More than 150 km a day/);
  });

  it('refuses bad trips and reports a supplier outage', async () => {
    const v = visitor();
    for (const [body, msg] of [
      [transfer({ pickupDate: day(-1) }), /at least 6 hours/],
      [transfer({ dropoff: 'KTM-AIRPORT' }), /different drop-off/],
      [hire({ endDate: day(60) }), /at most 30 days/],
      [hire({ endDate: day(19) }), /on or after the pickup/],
      [transfer({ pickupDate: day(400) }), /365 days ahead/],
    ] as const) {
      const r = await v.post('/api/rentals/search').send(body);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.error.message).toMatch(msg);
    }
    expect((await v.post('/api/rentals/search').send(transfer({ pickup: 'ZZZ' }))).status).toBe(400);
    expect((await v.post('/api/rentals/search').send(transfer({ passengers: 30 }))).status).toBe(400);
    MockRentalSupplier.inject({ search: 'ERROR' });
    // The own-fleet supplier answers (with nothing here); the test supplier's outage is reported.
    const down = await v.post('/api/rentals/search').send(transfer({ pickup: 'LUMBINI', dropoff: 'BWA-AIRPORT' }));
    expect(down.status, JSON.stringify(down.body)).toBe(200);
    expect(down.body.providerErrors[0]).toMatchObject({ provider: 'mock-rental', code: 'PROVIDER_UNAVAILABLE' });
  });

  it('checks an offer before booking and reloads it for the checkout', async () => {
    const v = visitor();
    const offer = from(await search(v, transfer()), 'mock-rental', 'SUV');
    const again = await v.get(`/api/rentals/offers/${offer.offerId}`);
    expect(again.status).toBe(200);
    expect(again.body.offer.offerId).toBe(offer.offerId);
    expect(again.body.trip.pickup.name).toMatch(/airport/i);
    const same = await v.post(`/api/rentals/offers/${offer.offerId}/check`).send({});
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect(same.body.priceChanged).toBe(false);
    MockRentalSupplier.inject({ priceIncrease: 500 });
    const up = (await v.post(`/api/rentals/offers/${offer.offerId}/check`).send({})).body;
    expect(up.priceChanged).toBe(true);
    expect(up.offer.price).toBeGreaterThan(offer.price);
    // An agency can't open an offer shown to a customer.
    expect((await portal.get(`/api/b2b/rentals/offers/${offer.offerId}`)).status).toBe(410);
  });
});

describe('booking, payment and confirmation (6.7)', () => {
  it('books a transfer, confirms after payment, with the voucher, its email and the driver', async () => {
    const v = visitor();
    const offer = from(await search(v, transfer()), 'mock-rental', 'SUV');

    const noAddress = await book(v, offer, { pickupAddress: '' });
    expect(noAddress.status).toBe(400);
    const badTitle = await book(v, offer, { lead: lead('Ram', 'Sharma', 'Mstr') });
    expect(badTitle.status).toBe(400);
    const badFlight = await book(v, offer, { flightNumber: 'nope!' });
    expect(badFlight.status).toBe(400);

    const r = await book(v, offer, { notes: 'Two child seats please' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const b = r.body.booking as BookingSummary;
    expect(b).toMatchObject({ productType: 'RENTAL', status: 'PASSENGER_DETAILS_SUBMITTED', totalAmount: offer.price });
    expect(b.statusLabel).toBe('Awaiting payment');
    expect(b.rental).toMatchObject({ category: 'SUV', testInventory: true, leadTraveller: 'Mr RAM SHARMA', flightNumber: 'QR652', notes: 'Two child seats please', confirmation: null, driver: null });
    expect(b.rental!.trip).toMatchObject({ kind: 'TRANSFER', passengers: 3, pickup: { code: 'KTM-AIRPORT' } });
    const row = await getBookingByRef(b.reference);
    expect(row).toMatchObject({ adults: 3, children: 0 });
    expect((await v.get(`/api/bookings/${b.reference}/eticket.pdf`)).status).toBe(409);

    // The same vehicle and pickup can't be booked twice by the same contact while the first waits for payment.
    const twice = await v.post('/api/rentals/bookings').set('Idempotency-Key', randomUUID()).send({ offerId: offer.offerId, lead: lead(), pickupAddress: 'Arrivals hall', contact: { ...contact(), email: row.contactEmail } });
    expect(twice.status).toBe(409);
    expect(twice.body.error.details.reference).toBe(b.reference);

    await pay(v, b.reference);
    const done = await waitFor(() => status(v, b.reference), (x) => x.status === 'TICKETED');
    expect(done.statusLabel).toBe('Rental confirmed');
    expect(done.rental!.confirmation).toMatch(/^MR-/);
    expect(done.pnr).toBe(done.rental!.confirmation);
    expect(done.rental!.driver).toMatchObject({ name: 'Test driver (not a real person)', vehicleNumber: 'TEST 0001' });

    const pdf = await v.get(`/api/bookings/${b.reference}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.headers['content-disposition']).toContain(`YatraHyve-Rental-${b.reference}.pdf`);
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(b.reference) && m.subject.includes('vehicle rental is confirmed')), (m) => !!m);
    expect(mail?.attachments?.[0]).toMatchObject({ contentType: 'application/pdf', filename: `YatraHyve-Rental-${b.reference}.pdf` });
    expect(JSON.stringify(mail)).toContain('Test driver');

    // Operations lists the rental by its route and pickup.
    const list = await ops.get(`/api/admin/bookings?q=${b.reference}`);
    const item = list.body.bookings.find((x: { reference: string }) => x.reference === b.reference);
    expect(item.travel).toMatchObject({ departureDate: day(20), departureTime: '09:00', rental: { kind: 'One-way transfer', pickup: 'Tribhuvan International Airport (KTM)' } });
  });

  it('a price change at booking returns FARE_CHANGED; booking again takes the new price', async () => {
    const v = visitor();
    const offer = from(await search(v, transfer({ pickupDate: day(21) })), 'mock-rental', 'SEDAN');
    MockRentalSupplier.inject({ priceIncrease: 400 });
    const r = await book(v, offer);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('FARE_CHANGED');
    expect(r.body.error.details.newTotal).toBeGreaterThan(offer.price);
    const ok = await book(v, offer);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.booking.totalAmount).toBeCloseTo(r.body.error.details.newTotal, 2);
  });

  it('an unclear answer is found by our reference; on request waits for reconciliation; a refusal fails', async () => {
    const v = visitor();
    const s = await search(v, transfer({ pickupDate: day(25) }));
    const [a, b, c] = s.offers.filter((o) => o.supplier === 'mock-rental');

    const r1 = await book(v, a);
    MockRentalSupplier.inject({ book: 'TIMEOUT' });
    await pay(v, r1.body.booking.reference);
    await waitFor(() => status(v, r1.body.booking.reference), (x) => x.status === 'TICKETED');

    const r2 = await book(v, b);
    const ref2 = r2.body.booking.reference as string;
    MockRentalSupplier.inject({ book: 'PENDING' });
    await pay(v, ref2);
    const stuck = await waitFor(() => getBookingByRef(ref2), (x) => x.status === 'TICKET_ISSUANCE_PENDING' && !!x.lastError);
    expect(stuck.lastError).toMatch(/On request/);
    expect(await reconcileIssuance(h.ctx, stuck.id)).toBe('TICKETED');

    const r3 = await book(v, c);
    const ref3 = r3.body.booking.reference as string;
    MockRentalSupplier.inject({ book: 'FAILED' });
    await pay(v, ref3);
    const failed = await waitFor(() => getBookingByRef(ref3), (x) => x.status === 'TICKETING_FAILED');
    expect(failed.lastError).toMatch(/No vehicle/);
  });

  it('an unpaid booking can be cancelled, and lapses when its payment window ends', async () => {
    const v = visitor();
    const s = await search(v, transfer({ pickupDate: day(26) }));
    const r = await book(v, from(s, 'mock-rental', 'VAN'));
    const ref = r.body.booking.reference as string;
    expect((await v.get(`/api/bookings/${ref}/cancellation`)).body.quote.mode).toBe('FREE');
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Changed plans' })).status).toBe(200);
    expect((await status(v, ref)).status).toBe('CANCELLED');

    const late = await book(v, from(s, 'mock-rental', 'MINIBUS'));
    const row = await getBookingByRef(late.body.booking.reference);
    await db().update(schema.bookings).set({ holdExpiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.bookings.id, row.id));
    await expireHolds();
    const after = await status(v, row.reference);
    expect(after.status).toBe('EXPIRED');
    expect(after.statusLabel).toBe('Payment window expired');
  });
});

describe('partner fleets managed in Operations (6.7)', () => {
  it('Operations adds a partner and its fleet; its vehicles are priced from its rates and sold until booked up', async () => {
    const bad = await ops.post('/api/admin/rentals/partners').send(partner({ places: ['NOWHERE'] }));
    expect(bad.status).toBe(400);
    const c = await ops.post('/api/admin/rentals/partners').send(partner());
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const p = c.body.partner as RentalPartnerAdmin;
    expect(p).toMatchObject({ status: 'ACTIVE', sample: false, upcomingBookings: 0 });
    expect(p.fleet[0]).toMatchObject({ category: 'SEDAN', vehicles: 1, upcoming: 0 });
    expect((await ops.post('/api/admin/rentals/partners').send(partner({ code: p.code }))).status).toBe(409);

    // A three-day hire in the valley: three day rates and two nights' allowance.
    const v = visitor();
    const s = await search(v, hire({ pickupDate: day(40), endDate: day(42) }));
    const own = from(s, 'yatrahyve-rentals', 'SEDAN');
    expect(own).toMatchObject({ partnerName: 'Himal Test Cabs', testInventory: false, sample: false, vehicle: 'Suzuki Dzire or similar', kmPerDay: 150, extraKmRate: 30 });
    expect(own.driver).toMatchObject({ hoursPerDay: 10, overnightIncluded: true });
    expect(own.cancellation.summary.join(' ')).toMatch(/keeps NPR/);
    const r = await book(v, own, { pickupAddress: 'Hotel Shanker, Lazimpat', flightNumber: null });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference as string;
    expect((await getBookingByRef(ref)).netFareTotal).toBe(4000 * 3 + 800 * 2);

    // A second customer, same days: the partner's one car is still free until the first booking is confirmed.
    const v2 = visitor();
    const other = from(await search(v2, hire({ pickupDate: day(41), endDate: day(41) })), 'yatrahyve-rentals', 'SEDAN');
    expect(other).toBeDefined();

    await pay(v, ref);
    const done = await waitFor(() => status(v, ref), (x) => x.status === 'TICKETED');
    expect(done.rental!.confirmation).toMatch(/^RN-/);
    expect(done.rental!.driver).toBeNull();

    // Booked up on those days: no longer offered, and the stored offer can't be booked.
    const after = await search(v2, hire({ pickupDate: day(41), endDate: day(41) }));
    expect(after.offers.find((o) => o.supplier === 'yatrahyve-rentals')).toBeUndefined();
    const taken = await book(v2, other, { pickupAddress: 'Thamel, Kathmandu' });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('ROOM_UNAVAILABLE');
    // The day after is free again.
    expect(from(await search(v2, hire({ pickupDate: day(43), endDate: day(43) })), 'yatrahyve-rentals')).toBeDefined();

    // The fleet can't be cut below what is booked, or removed while booked.
    const detail = (await ops.get(`/api/admin/rentals/partners/${p.id}`)).body.partner as RentalPartnerAdmin;
    expect(detail.upcomingBookings).toBe(1);
    const zero = await ops.put(`/api/admin/rentals/partners/${p.id}`).send({ ...partner({ code: p.code }), fleet: [{ ...partner().fleet[0], vehicles: 0 }] });
    expect(zero.status).toBe(409);
    expect((await ops.put(`/api/admin/rentals/partners/${p.id}`).send({ ...partner({ code: p.code }), fleet: [] })).status).toBe(409);
    const more = await ops.put(`/api/admin/rentals/partners/${p.id}`).send({ ...partner({ code: p.code }), fleet: [{ ...partner().fleet[0], vehicles: 2, dayRate: 4500 }] });
    expect(more.status, JSON.stringify(more.body)).toBe(200);
    expect(from(await search(v2, hire({ pickupDate: day(41), endDate: day(41) })), 'yatrahyve-rentals')).toBeDefined();

    // The manifest, the driver and the customer's message.
    const m = await ops.get(`/api/admin/rentals/manifest?from=${day(39)}&to=${day(45)}`);
    expect(m.status).toBe(200);
    const line = m.body.rows.find((x: { reference: string }) => x.reference === ref);
    expect(line).toMatchObject({ partnerName: 'Himal Test Cabs', pickupAddress: 'Hotel Shanker, Lazimpat', leadTraveller: 'Mr RAM SHARMA', passengers: 2, driver: null, statusLabel: 'Rental confirmed' });
    expect((await ops.put(`/api/admin/rentals/bookings/${ref}/driver`).send({ name: 'Hari Thapa', phone: 'abc', vehicleNumber: 'BA 2 PA 1234' })).status).toBe(400);
    const d = await ops.put(`/api/admin/rentals/bookings/${ref}/driver`).send({ name: 'Hari Thapa', phone: '+977 9800000001', vehicleNumber: 'Ba 2 Pa 1234' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect((await status(v, ref)).rental!.driver).toEqual({ name: 'Hari Thapa', phone: '+9779800000001', vehicleNumber: 'BA 2 PA 1234' });
    const mail = await waitFor(async () => h.mailer.sent.find((x) => x.subject === `Your driver for ${ref}`), (x) => !!x);
    expect(JSON.stringify(mail)).toContain('Hari Thapa');
    const [alloc] = await db().select().from(schema.rentalAllocations).where(eq(schema.rentalAllocations.reference, (await getBookingByRef(ref)).providerTransactionId));
    expect(alloc).toMatchObject({ driverName: 'Hari Thapa', status: 'CONFIRMED' });

    // Cancelled more than 48 hours ahead: free; the car goes back on sale.
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q).toMatchObject({ mode: 'INSTANT', operatorCharge: 0 });
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Plans changed' })).status).toBe(200);
    const [freed] = await db().select().from(schema.rentalAllocations).where(eq(schema.rentalAllocations.id, alloc.id));
    expect(freed.status).toBe('CANCELLED');

    // An inactive partner is not offered.
    expect((await ops.put(`/api/admin/rentals/partners/${p.id}/status`).send({ status: 'INACTIVE' })).status).toBe(200);
    expect((await search(v2, hire({ pickupDate: day(41), endDate: day(41) }))).offers.find((o) => o.supplier === 'yatrahyve-rentals')).toBeUndefined();
    expect((await ops.put(`/api/admin/rentals/partners/${p.id}/status`).send({ status: 'ACTIVE' })).status).toBe(200);
  });

  it('a one-way hire to another city adds the vehicle’s return', async () => {
    const c = await ops.post('/api/admin/rentals/partners').send(partner({ name: 'One Way Test Cabs' }));
    expect(c.status).toBe(201);
    const s = await search(visitor(), hire({ pickup: 'KTM-AIRPORT', dropoff: 'CHITWAN', pickupDate: day(50), endDate: day(51) }));
    const own = s.offers.find((o) => o.partnerName === 'One Way Test Cabs')!;
    expect(own.breakdown.length).toBeGreaterThan(0);
    // 2 days, 1 night, and the return over the road distance.
    const row = await db().select().from(schema.rentalOffers).where(eq(schema.rentalOffers.id, own.offerId));
    expect((row[0].offer as { total: number }).total).toBe(4000 * 2 + 800 + 40 * rentalDistanceKm('KTM-AIRPORT', 'CHITWAN'));
    await ops.put(`/api/admin/rentals/partners/${c.body.partner.id}/status`).send({ status: 'INACTIVE' });
  });

  it('sample partners are created on an empty database outside production, marked as samples', async () => {
    const before = await db().select().from(schema.rentalPartners);
    expect(await ensureRentalSamples({ ...h.ctx.env, NODE_ENV: 'production' })).toBe(0);
    // Not empty here (partners were added above): nothing is created.
    expect(await ensureRentalSamples(h.ctx.env)).toBe(0);
    expect(await db().select().from(schema.rentalPartners)).toHaveLength(before.length);
  });

  it('only staff who may manage rentals change partners or assign drivers', async () => {
    const support = await opsAgent(h.app, h.db, 'rental.support@x.test', 'CUSTOMER_SUPPORT');
    expect((await support.post('/api/admin/rentals/partners').send(partner())).status).toBe(403);
    expect((await support.put('/api/admin/rentals/bookings/ABC123/driver').send({ name: 'X', phone: '9800000000', vehicleNumber: 'BA 1' })).status).toBe(403);
  });
});

describe('cancellation (6.7)', () => {
  it('before the free period ends: everything back except our service fee', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Rental service fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 200, productType: 'RENTAL', channel: 'B2C', supplierCode: 'mock-rental', status: 'ACTIVE', publishedAt: new Date() });
    const { v, ref, booking } = await confirmed(transfer({ pickupDate: day(30) }), 'mock-rental', 'SEDAN');
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q).toMatchObject({ mode: 'INSTANT', operatorCharge: 0, serviceFee: 200 });
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Trip postponed' })).status).toBe(200);
    const row = await getBookingByRef(ref);
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, row.id));
    expect(refund.amount).toBeCloseTo(booking.totalAmount - 200, 2);
    expect((await status(v, ref)).rental!.cancelledAt).toBeTruthy();
  });

  it('inside the free period the rental company keeps half; a refusal leaves the rental confirmed', async () => {
    // Pickup in about 12 hours (Nepal time): inside the test supplier's 24 hours.
    const at = nepal(12 * 3600_000);
    const soon = transfer({ pickupDate: at.slice(0, 10), pickupTime: at.slice(11, 16) });
    const { v, ref, booking } = await confirmed(soon, 'mock-rental', 'SEDAN');
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q.mode).toBe('INSTANT');
    expect(q.reason).toMatch(/free cancellation period has passed/);
    const [r] = await db().select().from(schema.bookingRentals).where(eq(schema.bookingRentals.bookingId, (await getBookingByRef(ref)).id));
    expect(q.operatorCharge).toBe(Math.round(r.supplierTotal / 2));
    expect(q.refundAmount).toBeCloseTo(booking.totalAmount - q.serviceFee - q.operatorCharge, 2);

    const other = await confirmed(transfer({ pickupDate: day(31) }), 'mock-rental', 'SUV');
    MockRentalSupplier.inject({ cancel: 'FAILED' });
    const c = await other.v.post(`/api/bookings/${other.ref}/cancel`).send({ reason: 'x' });
    expect(c.status).toBe(422);
    expect((await status(other.v, other.ref)).status).toBe('TICKETED');
  });
});

describe('coupons, portal, switches and logs (6.7)', () => {
  it('takes a coupon for rentals', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Rental fee for coupon', kind: 'SERVICE_FEE', calc: 'FIXED', value: 500, productType: 'RENTAL', channel: 'B2C', supplierCode: 'mock-rental', status: 'ACTIVE', publishedAt: new Date() });
    const code = `RIDE-${randomUUID().slice(0, 6).toUpperCase()}`;
    await createCoupon(
      { code, name: 'Ride 150 off', description: null, calc: 'FIXED', value: 150, maxDiscount: null, minSpend: null, products: ['RENTAL'], supplierCodes: null, origin: null, destination: null, audience: 'EVERYONE', validFrom: null, validTo: null, maxUses: null, maxUsesPerCustomer: null, budget: null },
      null,
      'ACTIVE',
    );
    const v = visitor();
    const offer = from(await search(v, transfer({ pickupDate: day(33) })), 'mock-rental', 'VAN');
    const check = await v.post('/api/coupons/check').send({ code, rental: { offerId: offer.offerId } });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body.coupon).toMatchObject({ discount: 150 });
    const r = await book(v, offer, { couponCode: code });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.booking.totalAmount).toBeCloseTo(offer.price - 150, 2);
  });

  it('the Business portal searches with commission and markup, and books from the wallet', async () => {
    const s = await portal.post('/api/b2b/rentals/search').set(H).send(transfer({ pickupDate: day(34) }));
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const offer = from(s.body as RentalSearchResponse, 'mock-rental', 'SEDAN');
    expect(offer.agencyCommission).toBeDefined();
    expect(offer.customerPrice).toBeDefined();
    expect((await portal.post(`/api/b2b/rentals/offers/${offer.offerId}/check`).set(H).send({})).status).toBe(200);
    const r = await portal.post('/api/b2b/rentals/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ offerId: offer.offerId, lead: lead('Hari', 'Thapa'), pickupAddress: 'Arrivals hall', contact: contact() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference as string;
    const paid = await portal.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const done = await waitFor(async () => (await portal.get(`/api/b2b/bookings/${ref}`)).body.booking as BookingSummary, (b) => b.status === 'TICKETED');
    expect(done.rental?.category).toBe('SEDAN');
    expect((await getBookingByRef(ref)).agencyId).toBe(agencyId);
    const list = await portal.get('/api/b2b/bookings');
    const item = list.body.items.find((x: { reference: string }) => x.reference === ref);
    expect(item.route).toBe('Car: Tribhuvan International Airport (KTM) → Pokhara');
    expect(item.travelDate).toBe(day(34));
  });

  it('masks names, contact details, addresses and notes in the supplier log', async () => {
    const v = visitor();
    const offer = from(await search(v, transfer({ pickupDate: day(35) })), 'mock-rental', 'SUV');
    const r = await book(v, offer, { lead: lead('Bikash', 'Gurung'), pickupAddress: 'Hotel Annapurna, Durbar Marg', notes: 'Celebrating our anniversary' });
    expect(r.status).toBe(201);
    await pay(v, r.body.booking.reference);
    await waitFor(() => status(v, r.body.booking.reference), (x) => x.status === 'TICKETED');
    const logged = JSON.stringify(await db().select().from(schema.apiTransactions).where(and(eq(schema.apiTransactions.provider, 'mock-rental'), eq(schema.apiTransactions.operation, 'book'))));
    expect(logged.length).toBeGreaterThan(10);
    expect(logged).not.toContain('Bikash');
    expect(logged).not.toContain('BIKASH');
    expect(logged).not.toContain('Durbar Marg');
    expect(logged).not.toContain('anniversary');
    expect(logged).not.toMatch(/rental-[0-9a-f]{6}@/);
  });

  it('stops selling when the product is switched off', async () => {
    expect((await ops.put('/api/admin/products/RENTAL').send({ B2C: false, note: 'Partner review' })).status).toBe(200);
    const off = await visitor().post('/api/rentals/search').send(transfer());
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await portal.post('/api/b2b/rentals/search').set(H).send(transfer())).status).toBe(200);
    expect((await ops.put('/api/admin/products/RENTAL').send({ B2C: true, note: 'Back' })).status).toBe(200);
    expect((await visitor().get('/api/rentals/places')).status).toBe(200);
  });
});
