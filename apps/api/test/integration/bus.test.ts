import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { cancellationChargePercent, type BusSeatLayout, type BusTrip } from '@yatrahyve/shared';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { db, schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { supplierDefinition } from '../../src/integrations/suppliers/definitions';
import { cancelBusBooking, createBusBooking, quoteBusCancellation, type BusSeatPassenger } from '../../src/modules/buses/bus.service';
import { expireHolds } from '../../src/modules/bookings/orchestrator';
import { getBookingById, toSummary } from '../../src/modules/bookings/booking-view';
import { issueTickets, reconcileIssuance } from '../../src/modules/tickets/ticketing.service';
import { transition } from '../../src/core/state-machine';
import { priceBusSeats, type RuleSnapshot } from '../../src/modules/pricing/engine';

let h: Harness;
const DATE = futureDate(12);

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => MockBusSupplier.reset());

async function search(origin = 'KTM', destination = 'PKR', date = DATE): Promise<BusTrip[]> {
  const r = await h.get(`/api/bus/search?origin=${origin}&destination=${destination}&date=${date}`);
  expect(r.status).toBe(200);
  return r.body.trips;
}

async function layout(tripId: string): Promise<BusSeatLayout> {
  const r = await h.get(`/api/bus/trips/${tripId}/seats`);
  expect(r.status).toBe(200);
  return r.body;
}

const free = (l: BusSeatLayout, n: number) => l.seats.filter((s) => s.status === 'AVAILABLE' && !s.womenOnly).slice(0, n);

function pax(seatNumber: string, i = 0, gender: 'MALE' | 'FEMALE' = 'MALE'): BusSeatPassenger {
  return { seatNumber, title: gender === 'MALE' ? 'MR' : 'MS', firstName: `Ram${'abcdef'[i]}`, lastName: 'Shrestha', gender, age: 30 + i };
}

async function book(trip: BusTrip, seats: BusSeatPassenger[], email = `bus-${randomUUID().slice(0, 8)}@example.com`) {
  return createBusBooking(
    h.ctx,
    {
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints.at(-1)!.id,
      passengers: seats,
      contact: { name: 'Ram Shrestha', email, phone: '+9779800000000' },
      idempotencyKey: randomUUID(),
      owner: { channel: 'B2C', userId: null },
    },
    { type: 'customer' },
  );
}

/** Pay the booking as the payment flow would (payment verified, status PAYMENT_SUCCESS). */
async function markPaid(bookingId: string) {
  const b = await getBookingById(bookingId);
  await db().transaction(async (tx) => {
    await transition(tx, bookingId, 'RESERVED', 'PAYMENT_PENDING', { type: 'customer' });
    await tx.insert(schema.payments).values({
      bookingId,
      gateway: 'dev',
      merchantReference: `M-${randomUUID().slice(0, 8)}`,
      status: 'SUCCESS',
      amount: b.totalAmount,
      verifiedAmount: b.totalAmount,
      verifiedAt: new Date(),
    });
    await transition(tx, bookingId, 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', { type: 'system' });
  });
}

const seatRows = (bookingId: string) => db().select().from(schema.bookingBusSeats).where(eq(schema.bookingBusSeats.bookingId, bookingId));

describe('bus supplier framework (2.2)', () => {
  it('registers the mock operator as BUS test inventory, never on in production', async () => {
    const views = await h.ctx.suppliers.views();
    const bus = views.find((v) => v.code === 'mock-bus');
    expect(bus).toMatchObject({ productType: 'BUS', mode: 'mock', modeLabel: 'Test inventory', enabled: true, configured: true });
    expect(bus!.capabilities).toMatchObject({ holds: true, cancellation: true, partialCancellation: true });
    expect(h.ctx.buses.configured().map((s) => s.code)).toEqual(['mock-bus']);

    const meta = await h.get('/api/meta');
    expect(meta.body.buses).toEqual([expect.objectContaining({ code: 'mock-bus', configured: true, testInventory: true })]);

    const def = supplierDefinition('mock-bus')!;
    expect(def.defaultEnabled({ ...h.env, NODE_ENV: 'production' })).toBe(false);
    expect(def.defaultEnabled({ ...h.env, BUS_MOCK_ENABLED: false })).toBe(false);
  });

  it('switching the operator off in Operations stops new searches', async () => {
    const [admin] = await db().select({ id: schema.staffUsers.id }).from(schema.staffUsers).limit(1);
    await h.ctx.suppliers.update('mock-bus', { enabled: false }, admin?.id ?? (null as unknown as string));
    try {
      const r = await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${DATE}`);
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe('PROVIDER_NOT_CONFIGURED');
    } finally {
      await h.ctx.suppliers.update('mock-bus', { enabled: true }, admin?.id ?? (null as unknown as string));
    }
  });

  it('lists cities and validates searches', async () => {
    const c = await h.get('/api/bus/cities');
    expect(c.body.cities).toEqual(expect.arrayContaining([{ code: 'KTM', name: 'Kathmandu' }, { code: 'PKR', name: 'Pokhara' }]));
    expect((await h.get(`/api/bus/search?origin=KTM&destination=KTM&date=${DATE}`)).status).toBe(400);
    expect((await h.get('/api/bus/search?origin=KTM&destination=PKR&date=tomorrow')).status).toBe(400);
    expect(await search('KTM', 'PKR', futureDate(-2))).toEqual([]);
    expect(await search('KTM', 'XYZ')).toEqual([]);
  });

  it('search returns priced trips from several operators, labelled test inventory', async () => {
    const trips = await search('KTM', 'PKR');
    expect(trips.map((t) => t.operatorName)).toEqual(['Test Deluxe Travels', 'Test Tourist Coach', 'Test Express']);
    expect(trips.map((t) => t.departureTime)).toEqual(['06:30', '07:15', '13:00']);
    const t = trips[0];
    expect(t).toMatchObject({ testInventory: true, supplier: 'mock-bus', origin: 'KTM', originName: 'Kathmandu', destination: 'PKR', arrivalTime: '13:30', durationMinutes: 420, currency: 'NPR', ac: true, sleeper: false });
    expect(t.boardingPoints[0]).toMatchObject({ id: 'KTM-1', time: '06:30' });
    expect(t.droppingPoints.at(-1)).toMatchObject({ time: '13:30' });
    expect(t.cancellationPolicy[0]).toEqual({ hoursBeforeDeparture: 24, chargePercent: 10 });
    expect(t.fareFrom).toBeGreaterThan(0);
    // Long routes add the overnight sleeper (two decks).
    const long = await search('KTM', 'BRT');
    const sleeper = long.find((x) => x.sleeper)!;
    expect(sleeper).toMatchObject({ operatorName: 'Test Night Sleeper', departureTime: '19:30' });
    const l = await layout(sleeper.tripId);
    expect(l.decks.map((d) => d.deck)).toEqual(['LOWER', 'UPPER']);
    expect(l.seats.every((s) => s.kind === 'SLEEPER')).toBe(true);
    // Same trip searched again keeps its id.
    expect((await search('KTM', 'PKR'))[0].tripId).toBe(t.tripId);
  });

  it('seat layout: women-only front seats, sold seats, unknown trip', async () => {
    const [t] = await search();
    const l = await layout(t.tripId);
    expect(l).toMatchObject({ testInventory: true, maxSeatsPerBooking: 6, decks: [{ deck: 'LOWER', rows: 10, cols: 5 }] });
    expect(l.seats).toHaveLength(40);
    expect(l.seats.filter((s) => s.womenOnly).map((s) => s.number)).toEqual(['1', '2']);
    expect(l.seats.some((s) => s.status === 'BOOKED')).toBe(true);
    expect(l.seats.filter((s) => s.status === 'AVAILABLE').length).toBe(t.seatsAvailable);
    expect((await h.get(`/api/bus/trips/${randomUUID()}/seats`)).status).toBe(410);
    expect((await h.get('/api/bus/trips/not-an-id/seats')).status).toBe(410);
  });

  it('pricing rules for BUS apply per seat', async () => {
    const [t] = await search('KTM', 'CHT');
    const before = (await layout(t.tripId)).seats[5].fare;
    const [rule] = await db()
      .insert(schema.pricingRules)
      .values({ name: 'Bus service fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 50, productType: 'BUS', status: 'ACTIVE', publishedAt: new Date() })
      .returning();
    try {
      const [again] = await search('KTM', 'CHT');
      expect((await layout(again.tripId)).seats[5].fare).toBe(before + 50);
      expect(again.fareFrom).toBe(t.fareFrom + 50);
    } finally {
      await db().delete(schema.pricingRules).where(eq(schema.pricingRules.id, rule.id));
      await search('KTM', 'CHT');
    }
  });

  it('priceBusSeats groups seats by fare and keeps discounts above cost', () => {
    const rule = (r: Partial<RuleSnapshot>): RuleSnapshot =>
      ({ id: randomUUID(), name: r.kind!, description: null, kind: 'MARKUP', calc: 'PERCENT', value: 0, productType: 'BUS', supplierCode: null, channel: null, agencyId: null, paxType: null, origin: null, destination: null, minAmount: null, maxAmount: null, validFrom: null, validTo: null, priority: 0, publishedAt: null, ...r }) as RuleSnapshot;
    const p = priceBusSeats([1000, 1000, 1500], {
      rules: [rule({ kind: 'MARKUP', calc: 'PERCENT', value: 5 }), rule({ kind: 'SERVICE_FEE', calc: 'FIXED', value: 20 }), rule({ kind: 'DISCOUNT', calc: 'FIXED', value: 500 })],
      context: { productType: 'BUS', channel: 'B2C', agencyId: null, supplierCode: 'mock-bus', origin: 'KTM', destination: 'PKR', at: new Date() },
    });
    // 1000 seat: +50 markup +20 fee, discount capped at 70 → 1000. 1500 seat: +75 +20 −95 → 1500.
    expect(p.perSeat).toEqual([1000, 1000, 1500]);
    expect(p.breakdown.map((b) => [b.fareCharge, b.count])).toEqual([
      [1000, 2],
      [1500, 1],
    ]);
    expect(p.totals).toMatchObject({ supplierCost: 3500, sellingPrice: 3500, platformRevenue: 0 });
  });

  it('booking holds the seats with the operator and on our side', async () => {
    const [t] = await search();
    const l = await layout(t.tripId);
    const picks = free(l, 2);
    const b = await book(t, picks.map((s, i) => pax(s.number, i)));
    expect(b).toMatchObject({ productType: 'BUS', status: 'RESERVED', provider: 'mock-bus', adults: 2, airlineCode: null });
    expect(b.holdExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
    expect(b.totalAmount).toBe(picks[0].fare + picks[1].fare);
    const seats = await seatRows(b.id);
    expect(seats.map((s) => s.status)).toEqual(['HELD', 'HELD']);
    const [trip] = await db().select().from(schema.bookingBusTrips).where(eq(schema.bookingBusTrips.bookingId, b.id));
    expect(trip).toMatchObject({ operatorName: 'Test Deluxe Travels', originName: 'Kathmandu', boardingPoint: expect.objectContaining({ id: 'KTM-1' }) });
    expect(trip.holdReference).toMatch(/^MH/);
    const [res] = await db().select().from(schema.reservations).where(eq(schema.reservations.bookingId, b.id));
    expect(res).toMatchObject({ status: 'HELD', expirySource: 'provider' });
    // Those seats are no longer offered.
    const after = await layout(t.tripId);
    expect(picks.every((p) => after.seats.find((s) => s.number === p.number)!.status === 'BOOKED')).toBe(true);
    // The booking summary carries the bus details.
    const sum = await toSummary(h.ctx, b);
    expect(sum.bus).toMatchObject({ operatorName: 'Test Deluxe Travels', testInventory: true, seats: expect.arrayContaining([expect.objectContaining({ seatNumber: picks[0].number, status: 'HELD' })]) });
    expect(sum.capabilities).toMatchObject({ cancellation: true, holds: true });
    expect(sum.statusLabel).toBe('Seats on hold — awaiting payment');
  });

  it('refuses taken seats, women-only seats for men, duplicates and bad input', async () => {
    const [, t] = await search();
    const l = await layout(t.tripId);
    const [a, b2] = free(l, 2);
    const booked = l.seats.find((s) => s.status === 'BOOKED')!;
    const email = `dup-${randomUUID().slice(0, 6)}@example.com`;
    await book(t, [pax(a.number)], email);
    await expect(book(t, [pax(a.number)])).rejects.toMatchObject({ code: 'SEAT_UNAVAILABLE' });
    await expect(book(t, [pax(booked.number)])).rejects.toMatchObject({ code: 'SEAT_UNAVAILABLE' });
    await expect(book(t, [pax(b2.number)], email)).rejects.toMatchObject({ code: 'CONFLICT' });
    const women = l.seats.find((s) => s.womenOnly && s.status === 'AVAILABLE');
    if (women) {
      await expect(book(t, [pax(women.number)])).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      const ok = await book(t, [pax(women.number, 0, 'FEMALE')]);
      expect(ok.status).toBe('RESERVED');
    }
    await expect(book(t, [pax(b2.number), pax(b2.number, 1)])).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(book(t, [])).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(book(t, [{ ...pax(b2.number), firstName: '१२३' }])).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(book(t, [pax('99')])).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('one seat can be live on only one of our bookings (database guard)', async () => {
    const [t] = await search('PKR', 'CHT');
    const [s] = free(await layout(t.tripId), 1);
    const b = await book(t, [pax(s.number)]);
    const [row] = await seatRows(b.id);
    const [p2] = await db().insert(schema.bookingPassengers).values({ bookingId: b.id, position: 9, paxType: 'ADULT', title: 'MR', firstName: 'X', lastName: 'Y', gender: 'MALE', nationality: 'NP' }).returning();
    await expect(
      db().insert(schema.bookingBusSeats).values({ ...row, id: undefined, passengerId: p2.id, bookingId: b.id, seatNumber: row.seatNumber }),
    ).rejects.toThrow();
  });

  it('an operator failure while holding fails the booking and frees the seats', async () => {
    const [t] = await search('PKR', 'LUM');
    const [s] = free(await layout(t.tripId), 1);
    MockBusSupplier.injectFaults({ hold: 'ERROR' });
    const email = `fail-${randomUUID().slice(0, 6)}@example.com`;
    await expect(book(t, [pax(s.number)], email)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.contactEmail, email));
    expect(b.status).toBe('FAILED');
    expect((await seatRows(b.id)).map((x) => x.status)).toEqual(['RELEASED']);
    expect((await layout(t.tripId)).seats.find((x) => x.number === s.number)!.status).toBe('AVAILABLE');
    // …and the seat can be booked again.
    expect((await book(t, [pax(s.number)])).status).toBe('RESERVED');
  });

  it('cancelling before payment releases the seats with the operator', async () => {
    const [t] = await search('KTM', 'JNK');
    const [s] = free(await layout(t.tripId), 1);
    const b = await book(t, [pax(s.number)]);
    const c = await cancelBusBooking(h.ctx, b.reference, 'Changed plans', { type: 'customer' });
    expect(c.status).toBe('CANCELLED');
    expect((await seatRows(b.id))[0].status).toBe('RELEASED');
    expect((await layout(t.tripId)).seats.find((x) => x.number === s.number)!.status).toBe('AVAILABLE');
  });

  it('expired holds release our seat rows', async () => {
    const [t] = await search('KTM', 'LUM');
    const [s] = free(await layout(t.tripId), 1);
    const b = await book(t, [pax(s.number)]);
    await db().update(schema.bookings).set({ holdExpiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.bookings.id, b.id));
    await expireHolds();
    expect((await getBookingById(b.id)).status).toBe('EXPIRED');
    expect((await seatRows(b.id))[0].status).toBe('RELEASED');
  });

  it('after payment the operator confirms the ticket (via the shared issuance)', async () => {
    const [t] = await search();
    const picks = free(await layout(t.tripId), 2);
    const b = await book(t, picks.map((s, i) => pax(s.number, i)));
    // Never confirmed without a verified payment.
    await expect(issueTickets(h.ctx, b.id, { type: 'system' })).rejects.toMatchObject({ code: 'PAYMENT_VERIFICATION_FAILED' });
    await markPaid(b.id);
    await issueTickets(h.ctx, b.id, { type: 'system' });
    const done = await getBookingById(b.id);
    expect(done.status).toBe('TICKETED');
    expect(done.pnr).toMatch(/^TB/);
    const seats = await seatRows(b.id);
    expect(seats.every((s) => s.status === 'CONFIRMED' && s.ticketNumber === `${done.pnr}-${s.seatNumber}`)).toBe(true);
    const [res] = await db().select().from(schema.reservations).where(eq(schema.reservations.bookingId, b.id));
    expect(res.status).toBe('CONSUMED');
    // The customer's message names the bus, seats and boarding point.
    const [msg] = await db()
      .select()
      .from(schema.notificationOutbox)
      .where(and(eq(schema.notificationOutbox.bookingId, b.id), eq(schema.notificationOutbox.event, 'TICKET_ISSUED')));
    expect(JSON.stringify(msg.payload)).toContain('Test Deluxe Travels');
    expect(JSON.stringify(msg.payload)).toContain('Board at New Bus Park, Gongabu');
    // Running issuance again changes nothing.
    await expect(issueTickets(h.ctx, b.id, { type: 'system' })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it('an unclear confirmation is resolved by lookup, never by confirming twice', async () => {
    const [, t] = await search();
    const [s] = free(await layout(t.tripId), 1);
    const b = await book(t, [pax(s.number)]);
    await markPaid(b.id);
    MockBusSupplier.injectFaults({ confirm: 'PENDING' });
    await issueTickets(h.ctx, b.id, { type: 'system' });
    expect((await getBookingById(b.id)).status).toBe('TICKET_ISSUANCE_PENDING');
    expect(await reconcileIssuance(h.ctx, b.id)).toBe('TICKETED');
    expect((await seatRows(b.id))[0].status).toBe('CONFIRMED');
  });

  it('a refused confirmation goes to TICKETING_FAILED and can be retried', async () => {
    const [, , t] = await search();
    const [s] = free(await layout(t.tripId), 1);
    const b = await book(t, [pax(s.number)]);
    await markPaid(b.id);
    MockBusSupplier.injectFaults({ confirm: 'FAILED' });
    await issueTickets(h.ctx, b.id, { type: 'system' });
    expect((await getBookingById(b.id)).status).toBe('TICKETING_FAILED');
    await issueTickets(h.ctx, b.id, { type: 'system' });
    expect((await getBookingById(b.id)).status).toBe('TICKETED');
  });

  it('cancelling a confirmed ticket cancels with the operator and queues the refund', async () => {
    const [t] = await search('KTM', 'BRT');
    const picks = free(await layout(t.tripId), 2);
    const b = await book(t, picks.map((s, i) => pax(s.number, i)));
    await markPaid(b.id);
    await issueTickets(h.ctx, b.id, { type: 'system' });
    const ticketed = await getBookingById(b.id);
    const supplierFare = (await seatRows(b.id)).reduce((n, s) => n + s.supplierFare, 0);
    const quote = await quoteBusCancellation(h.ctx, ticketed);
    // More than 24 h before departure: the operator keeps 10%.
    expect(quote).toMatchObject({ cancellable: true, chargePercent: 10, operatorCharge: supplierFare / 10 });
    expect(quote.refundAmount).toBe(Math.round((ticketed.totalAmount - ticketed.serviceFeeTotal - supplierFare / 10) * 100) / 100);

    const c = await cancelBusBooking(h.ctx, b.reference, 'Trip postponed', { type: 'customer' });
    expect(c.status).toBe('REFUND_PENDING');
    expect((await seatRows(b.id)).every((s) => s.status === 'CANCELLED' && s.cancelledAt)).toBe(true);
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, b.id));
    expect(refund).toMatchObject({ status: 'REQUESTED', amount: quote.refundAmount });
    const [canc] = await db().select().from(schema.cancellations).where(eq(schema.cancellations.bookingId, b.id));
    expect(canc).toMatchObject({ status: 'APPROVED' });
    expect(canc.resolutionNote).toContain('operator charge');
    // The seats are back on sale.
    expect((await layout(t.tripId)).seats.find((s) => s.number === picks[0].number)!.status).toBe('AVAILABLE');
  });

  it('an operator refusal to cancel leaves the ticket as it was', async () => {
    const [t] = await search('PKR', 'KTM');
    const [s] = free(await layout(t.tripId), 1);
    const b = await book(t, [pax(s.number)]);
    await markPaid(b.id);
    await issueTickets(h.ctx, b.id, { type: 'system' });
    MockBusSupplier.injectFaults({ cancel: 'FAILED' });
    await expect(cancelBusBooking(h.ctx, b.reference, null, { type: 'customer' })).rejects.toMatchObject({ code: 'PROVIDER_REJECTED' });
    expect((await getBookingById(b.id)).status).toBe('TICKETED');
    expect((await seatRows(b.id))[0].status).toBe('CONFIRMED');
  });

  it('cancellation charges follow the policy bands', () => {
    const policy = [
      { hoursBeforeDeparture: 24, chargePercent: 10 },
      { hoursBeforeDeparture: 12, chargePercent: 25 },
      { hoursBeforeDeparture: 4, chargePercent: 50 },
      { hoursBeforeDeparture: 0, chargePercent: 100 },
    ];
    expect(cancellationChargePercent(policy, 30)).toBe(10);
    expect(cancellationChargePercent(policy, 24)).toBe(10);
    expect(cancellationChargePercent(policy, 13)).toBe(25);
    expect(cancellationChargePercent(policy, 5)).toBe(50);
    expect(cancellationChargePercent(policy, 2)).toBeNull();
    expect(cancellationChargePercent(policy, -1)).toBeNull();
  });
});
