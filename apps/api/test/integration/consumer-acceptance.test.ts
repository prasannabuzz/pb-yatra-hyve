import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BookingSummary, BusSeatLayout, BusTrip } from '@yatrahyve/shared';
import { ensureCmsSeed } from '../../src/modules/cms/cms-seed';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';

/**
 * Step 2 acceptance (2.5): "a customer can register, search available products, complete supported
 * bookings, make payments, retrieve tickets and view booking history."
 *
 * Each scenario runs over HTTP only, in the order the web app calls the API, with one cookie jar per
 * browser. Suppliers are the Buddha Air sandbox stub and the mock bus operator; payment is the dev gateway.
 */

const H = { 'X-Requested-With': 'yatrahyve' };
const PASSWORD = 'acceptance-password-1';
let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await ensureCmsSeed(h.db, h.env);
});
afterAll(async () => h.close());
beforeEach(() => MockBusSupplier.reset());

/** One browser: its own cookies (session, booking and support access). */
function browser() {
  const a = supertest.agent(h.app);
  return {
    get: (u: string) => a.get(u),
    post: (u: string, b: object = {}) => a.post(u).set(H).send(b),
    /** The dev gateway's hosted page and its redirect back, as the browser follows them. */
    async pay(ref: string) {
      const init = await a.post(`/api/bookings/${ref}/payments`).set(H).send({ gateway: 'dev' });
      expect(init.status).toBe(200);
      const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
      const sim = await a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
      expect(sim.status).toBe(303);
      const back = await a.get(sim.headers.location);
      expect(back.status).toBe(303);
      expect(back.headers.location).toContain(`/booking/${ref}?payment=success`);
    },
    async ticketed(ref: string) {
      return waitFor(async () => (await a.get(`/api/bookings/${ref}`)).body.booking as BookingSummary, (b) => b?.status === 'TICKETED');
    },
    async pdf(ref: string) {
      const r = await a.get(`/api/bookings/${ref}/eticket.pdf`).buffer(true);
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toBe('application/pdf');
      expect(r.body.subarray(0, 4).toString()).toBe('%PDF');
    },
  };
}
type Browser = ReturnType<typeof browser>;

const codeFrom = (text: string) => text.match(/\b(\d{6})\b/)![1];

async function flightBooking(b: Browser, contact: { name: string; email: string; phone: string }, extra: Record<string, unknown> = {}) {
  const s = await b.post('/api/flights/search', { origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status).toBe(200);
  expect(s.body.outbound.length).toBeGreaterThan(0);
  const offer = s.body.outbound[0];
  const r = await b
    .post('/api/bookings', {
      outboundOfferId: offer.offerId,
      passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Asha', lastName: 'Gurung', gender: 'FEMALE', nationality: 'NP' }],
      contact,
      ...extra,
    })
    .set('Idempotency-Key', randomUUID());
  expect(r.status).toBe(201);
  expect(r.body.booking).toMatchObject({ productType: 'FLIGHT', status: 'RESERVED' });
  return r.body.booking as BookingSummary;
}

async function busBooking(b: Browser, contact: { name: string; email: string; phone: string }, extra: Record<string, unknown> = {}) {
  const s = await b.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(15)}`);
  expect(s.status).toBe(200);
  const trip = s.body.trips[0] as BusTrip;
  const layout = (await b.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
  const seat = layout.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const r = await b
    .post('/api/bus/bookings', {
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints.at(-1)!.id,
      passengers: [{ seatNumber: seat.number, title: 'Ms', firstName: 'Asha', lastName: 'Gurung', gender: 'FEMALE', age: 31 }],
      contact,
      ...extra,
    })
    .set('Idempotency-Key', randomUUID());
  expect(r.status).toBe(201);
  expect(r.body.booking).toMatchObject({ productType: 'BUS', status: 'RESERVED' });
  return r.body.booking as BookingSummary;
}

describe('Step 2 acceptance: registered customer', () => {
  it('registers, finds both products, books and pays for a flight and a bus, gets both tickets and sees the history on another device', async () => {
    const email = 'asha.acceptance@example.com';
    const contact = { name: 'Asha Gurung', email, phone: '9841234567' };
    const laptop = browser();

    // --- Register and verify the email address.
    const reg = await laptop.post('/api/auth/register', { email, password: PASSWORD, fullName: 'Asha Gurung', phone: '9841234567' });
    expect(reg.status).toBe(201);
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.to === email && m.subject.includes('verification code')), (m) => !!m);
    const verified = await laptop.post('/api/me/verify/email', { code: codeFrom(mail!.text) });
    expect(verified.body.profile.emailVerified).toBe(true);

    // --- The site offers what can be booked: the homepage content and both product searches.
    const meta = (await laptop.get('/api/meta')).body;
    expect(meta.airlines.some((a: { configured: boolean }) => a.configured)).toBe(true);
    expect(meta.buses.some((b: { configured: boolean }) => b.configured)).toBe(true);
    const home = (await laptop.get('/api/cms/homepage')).body;
    expect(home.layout.sections.map((s: { key: string }) => s.key)).toEqual(expect.arrayContaining(['routes', 'busRoutes']));
    expect((await laptop.get('/api/bus/cities')).body.cities.length).toBeGreaterThan(0);

    // --- Flight: search → book (saving the traveller) → pay → ticket.
    const flight = await flightBooking(laptop, contact, { saveTravellers: true });
    await laptop.pay(flight.reference);
    const flightDone = await laptop.ticketed(flight.reference);
    expect(flightDone.pnr).toBeTruthy();
    expect(flightDone.passengers[0].tickets[0].ticketNumber).toBeTruthy();
    await laptop.pdf(flight.reference);
    expect((await laptop.get('/api/me/travellers')).body.travellers.map((t: { firstName: string }) => t.firstName)).toEqual(['Asha']);

    // --- Bus: search → seat → book → pay → ticket.
    const bus = await busBooking(laptop, contact);
    await laptop.pay(bus.reference);
    const busDone = await laptop.ticketed(bus.reference);
    expect(busDone.bus!.seats[0].status).toBe('CONFIRMED');
    await laptop.pdf(bus.reference);

    // --- Tickets also arrive by email.
    for (const ref of [flight.reference, bus.reference]) {
      const m = await waitFor(async () => h.mailer.sent.find((x) => x.to === email && x.subject.includes(ref) && x.subject.includes('e-ticket')), (x) => !!x);
      expect(m!.attachments?.[0].contentType).toBe('application/pdf');
    }

    // --- History on a second device after signing in.
    const phone = browser();
    expect((await phone.get(`/api/bookings/${flight.reference}`)).status).toBe(404); // not before signing in
    expect((await phone.post('/api/auth/login', { email, password: PASSWORD })).status).toBe(200);
    const mine = (await phone.get('/api/me/bookings')).body.bookings as BookingSummary[];
    expect(mine.map((b) => [b.reference, b.productType, b.status])).toEqual([
      [bus.reference, 'BUS', 'TICKETED'],
      [flight.reference, 'FLIGHT', 'TICKETED'],
    ]);
    await phone.pdf(bus.reference);
    const money = (await phone.get('/api/me/payments')).body;
    expect(money.payments.map((p: { bookingReference: string; status: string }) => [p.bookingReference, p.status]).sort()).toEqual(
      [
        [bus.reference, 'SUCCESS'],
        [flight.reference, 'SUCCESS'],
      ].sort(),
    );

    // --- After-sales: cancel the bus online and follow the refund; ask support about it.
    const quote = (await phone.get(`/api/bookings/${bus.reference}/cancellation`)).body.quote;
    expect(quote.mode).toBe('INSTANT');
    const cancelled = await phone.post(`/api/bookings/${bus.reference}/cancel`, { reason: 'Plans changed' });
    expect(cancelled.body.booking).toMatchObject({ status: 'REFUND_PENDING', cancellation: { status: 'APPROVED' }, refund: { status: 'REQUESTED', amount: quote.refundAmount } });
    expect(cancelled.body.booking.cancellation.resolvedAt).toBeTruthy();
    expect((await phone.get('/api/me/payments')).body.refunds).toEqual([expect.objectContaining({ bookingReference: bus.reference, amount: quote.refundAmount, status: 'REQUESTED' })]);

    const ticket = await phone.post('/api/support/tickets', { category: 'REFUND', subject: 'When does my bus refund arrive?', message: 'I cancelled my bus ticket today.', bookingReference: bus.reference });
    expect(ticket.status).toBe(201);
    // The request follows the account back to the first device.
    expect((await laptop.get('/api/support/tickets')).body.tickets.map((t: { reference: string }) => t.reference)).toEqual([ticket.body.ticket.reference]);
  });
});

describe('Step 2 acceptance: guest', () => {
  it('books and pays without an account, and gets the ticket back on another device with reference and email', async () => {
    const email = 'guest.acceptance@example.com';
    const contact = { name: 'Ram Thapa', email, phone: '9851234567' };
    const kiosk = browser();

    const flight = await flightBooking(kiosk, contact);
    await kiosk.pay(flight.reference);
    const done = await kiosk.ticketed(flight.reference);
    expect(done.contact.email).toBe(email);
    expect((await kiosk.get('/api/me/recent-bookings')).body.bookings.map((b: BookingSummary) => b.reference)).toEqual([flight.reference]);
    expect((await kiosk.get('/api/me/bookings')).status).toBe(401); // history by account needs an account

    // Another device: Manage booking with the reference (or the airline PNR) and the email.
    const home = browser();
    expect((await home.get(`/api/bookings/${flight.reference}`)).status).toBe(404);
    expect((await home.post('/api/bookings/lookup', { reference: flight.reference, email: 'someone.else@example.com' })).status).toBe(404);
    const byPnr = await home.post('/api/bookings/lookup', { reference: done.pnr!, email });
    expect(byPnr.status).toBe(200);
    expect(byPnr.body.booking.reference).toBe(flight.reference);
    await home.pdf(flight.reference);
    expect((await home.get('/api/me/recent-bookings')).body.bookings.map((b: BookingSummary) => b.reference)).toEqual([flight.reference]);
  });

  it('a guest bus ticket works the same way', async () => {
    const email = 'guest.bus@example.com';
    const kiosk = browser();
    const bus = await busBooking(kiosk, { name: 'Sita Rai', email, phone: '9861234567' });
    await kiosk.pay(bus.reference);
    await kiosk.ticketed(bus.reference);

    const home = browser();
    expect((await home.post('/api/bookings/lookup', { reference: bus.reference, email })).status).toBe(200);
    await home.pdf(bus.reference);
  });
});
