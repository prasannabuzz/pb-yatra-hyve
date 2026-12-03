import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { BookingSummary, BusSeatLayout, BusTrip } from '@yatrahyve/shared';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { db, schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';

/** Bus booking through the public HTTP API, as the web app does it (2.3). */

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;
const DATE = futureDate(15);

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => MockBusSupplier.reset());

async function firstTrip(): Promise<{ trip: BusTrip; layout: BusSeatLayout }> {
  const s = await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${DATE}`);
  expect(s.status).toBe(200);
  const trip = s.body.trips[0] as BusTrip;
  const l = await h.get(`/api/bus/trips/${trip.tripId}/seats`);
  expect(l.status).toBe(200);
  return { trip, layout: l.body };
}

const freeSeats = (l: BusSeatLayout, n: number) => l.seats.filter((s) => s.status === 'AVAILABLE' && !s.womenOnly).slice(0, n);

function body(trip: BusTrip, seats: string[], extra: Record<string, unknown> = {}) {
  return {
    tripId: trip.tripId,
    boardingPointId: trip.boardingPoints[0].id,
    droppingPointId: trip.droppingPoints.at(-1)!.id,
    passengers: seats.map((seatNumber, i) => ({ seatNumber, title: 'Mr', firstName: `Hari${'abcdef'[i]}`, lastName: 'Karki', gender: 'MALE', age: 40 + i })),
    contact: { name: 'Hari Karki', email: `hari-${randomUUID().slice(0, 6)}@example.com`, phone: '9841000000' },
    ...extra,
  };
}

/** A fresh cookie jar, so booking access granted to one visitor doesn't leak to another. */
function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}

async function payWithDev(v: ReturnType<typeof visitor>, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

describe('bus booking flow (2.3)', () => {
  it('POST /bus/bookings validates input and needs an idempotency key', async () => {
    const { trip, layout } = await firstTrip();
    const [seat] = freeSeats(layout, 1);
    const v = visitor();

    const noKey = await v.post('/api/bus/bookings').send(body(trip, [seat.number]));
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.message).toMatch(/Idempotency-Key/);

    const badAge = await v.post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send({ ...body(trip, [seat.number]), passengers: [{ ...body(trip, [seat.number]).passengers[0], age: 0 }] });
    expect(badAge.status).toBe(400);

    const badTitle = await v.post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send({ ...body(trip, [seat.number]), passengers: [{ ...body(trip, [seat.number]).passengers[0], title: 'Dr' }] });
    expect(badTitle.status).toBe(400);

    const seven = freeSeats(layout, 7).map((s) => s.number);
    const tooMany = await v.post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send(body(trip, seven));
    expect(tooMany.status).toBe(400);

    const women = layout.seats.find((s) => s.womenOnly && s.status === 'AVAILABLE');
    if (women) {
      const man = await v.post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send(body(trip, [women.number]));
      expect(man.status).toBe(400);
    }
  });

  it('books, pays through the gateway, confirms with the operator and serves the bus e-ticket', async () => {
    const { trip, layout } = await firstTrip();
    const seats = freeSeats(layout, 2).map((s) => s.number);
    const v = visitor();
    const key = randomUUID();

    const created = await v.post('/api/bus/bookings').set('Idempotency-Key', key).send(body(trip, seats));
    expect(created.status).toBe(201);
    const b = created.body.booking as BookingSummary;
    expect(b).toMatchObject({ productType: 'BUS', status: 'RESERVED', pnr: null });
    expect(b.holdExpiresAt).toBeTruthy();
    expect(b.bus!.seats.map((s) => s.seatNumber).sort()).toEqual([...seats].sort());
    expect(b.bus!.boardingPoint.id).toBe(trip.boardingPoints[0].id);
    expect(b.capabilities.invoiceDownload).toBe(false);

    // Same key → same booking, not a second hold.
    const again = await v.post('/api/bus/bookings').set('Idempotency-Key', key).send(body(trip, seats));
    expect(again.body.booking.reference).toBe(b.reference);

    // The booking is readable by this visitor only.
    expect((await v.get(`/api/bookings/${b.reference}`)).status).toBe(200);
    expect((await visitor().get(`/api/bookings/${b.reference}`)).status).toBe(404);

    // The seats now show as taken.
    const after = (await h.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
    for (const n of seats) expect(after.seats.find((s) => s.number === n)!.status).toBe('BOOKED');

    expect((await v.get(`/api/bookings/${b.reference}/eticket.pdf`)).status).toBe(409);
    const methods = await v.get(`/api/bookings/${b.reference}/payment-methods`);
    expect(methods.body.methods.some((m: { code: string; available: boolean }) => m.code === 'dev' && m.available)).toBe(true);

    await payWithDev(v, b.reference);
    const done = await waitFor(async () => (await v.get(`/api/bookings/${b.reference}`)).body.booking as BookingSummary, (x) => x.status === 'TICKETED');
    expect(done.pnr).toBeTruthy();
    expect(done.passengers.every((p) => p.tickets.length === 1 && p.tickets[0].segmentId === 'bus' && !!p.tickets[0].ticketNumber)).toBe(true);
    expect(done.bus!.seats.every((s) => s.status === 'CONFIRMED')).toBe(true);

    const pdf = await v.get(`/api/bookings/${b.reference}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');

    const inv = await v.get(`/api/bookings/${b.reference}/invoice`);
    expect(inv.status).toBe(422);
    expect(inv.body.error.code).toBe('CAPABILITY_NOT_SUPPORTED');

    // The ticket email carries the bus e-ticket.
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(b.reference) && m.subject.includes('e-ticket')), (m) => !!m);
    expect(mail?.attachments?.[0].contentType).toBe('application/pdf');
  });

  it('quotes and cancels a confirmed ticket online, queueing the refund', async () => {
    const { trip, layout } = await firstTrip();
    const seats = freeSeats(layout, 1).map((s) => s.number);
    const v = visitor();
    const b = (await v.post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send(body(trip, seats))).body.booking as BookingSummary;

    const free = await v.get(`/api/bookings/${b.reference}/cancellation`);
    expect(free.body.quote).toMatchObject({ mode: 'FREE', refundAmount: 0 });

    await payWithDev(v, b.reference);
    await waitFor(async () => (await v.get(`/api/bookings/${b.reference}`)).body.booking.status, (s) => s === 'TICKETED');

    // 15 days out → the 24 h band: 10% of the fare kept, our service fee kept.
    const q = (await v.get(`/api/bookings/${b.reference}/cancellation`)).body.quote;
    expect(q).toMatchObject({ mode: 'INSTANT', chargePercent: 10 });
    expect(q.refundAmount).toBeCloseTo(b.totalAmount - q.serviceFee - q.operatorCharge, 2);
    expect(q.refundAmount).toBeGreaterThan(0);

    expect((await visitor().get(`/api/bookings/${b.reference}/cancellation`)).status).toBe(404);

    const c = await v.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'Plans changed' });
    expect(c.status).toBe(200);
    // Cancelled with the operator, then the refund is queued for Finance.
    expect(c.body.booking.status).toBe('REFUND_PENDING');
    expect(c.body.booking.cancellation).toMatchObject({ status: 'APPROVED' });
    expect(c.body.booking.refund).toMatchObject({ amount: q.refundAmount });

    // Seat is on sale again.
    const l = (await h.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
    expect(l.seats.find((s) => s.number === seats[0])!.status).toBe('AVAILABLE');

    const none = (await v.get(`/api/bookings/${b.reference}/cancellation`)).body.quote;
    expect(none.mode).toBe('NONE');
  });

  it('cancelling before payment releases the hold; a taken seat answers SEAT_UNAVAILABLE', async () => {
    const { trip, layout } = await firstTrip();
    const [seat] = freeSeats(layout, 1);
    const v = visitor();
    const b = (await v.post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send(body(trip, [seat.number]))).body.booking as BookingSummary;

    const clash = await visitor().post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send(body(trip, [seat.number]));
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('SEAT_UNAVAILABLE');

    const c = await v.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'Wrong date' });
    expect(c.body.booking.status).toBe('CANCELLED');
    const retry = await visitor().post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send(body(trip, [seat.number]));
    expect(retry.status).toBe(201);
  });

  it('a signed-in customer can save the passengers and sees the trip in their bookings', async () => {
    const { trip, layout } = await firstTrip();
    const seats = freeSeats(layout, 1).map((s) => s.number);
    const v = visitor();
    const email = `bus-acct-${randomUUID().slice(0, 6)}@example.com`;
    expect((await v.post('/api/auth/register').send({ email, password: 'customer-password-1', fullName: 'Hari Karki' })).status).toBe(201);

    const r = await v.post('/api/bus/bookings').set('Idempotency-Key', randomUUID()).send(body(trip, seats, { saveTravellers: true, contact: { name: 'Hari Karki', email, phone: '9841000000' } }));
    expect(r.status).toBe(201);

    const t = await v.get('/api/me/travellers');
    expect(t.body.travellers).toEqual([expect.objectContaining({ firstName: 'Haria', lastName: 'Karki', dateOfBirth: null })]);

    const mine = await v.get('/api/me/bookings');
    const row = (mine.body.bookings as BookingSummary[]).find((x) => x.reference === r.body.booking.reference);
    expect(row?.bus).toMatchObject({ origin: 'KTM', destination: 'PKR', departureDate: DATE });

    const [owner] = await db().select({ userId: schema.bookings.userId }).from(schema.bookings).where(eq(schema.bookings.reference, r.body.booking.reference));
    expect(owner.userId).toBeTruthy();
  });
});
