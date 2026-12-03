import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminCustomerRow, BookingSummary, BusSeatLayout, BusTrip, CustomerAccountInfo } from '@yatrahyve/shared';
import { schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { customerIdFor } from '../../src/modules/admin/admin-queries';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

/** 3.3 Customer management: verification and account status, history, search, deactivate and reactivate. */

const H = { 'X-Requested-With': 'yatrahyve' };
const PASSWORD = 'customer-password-1';
let h: Harness;
let manager: Awaited<ReturnType<typeof opsAgent>>;
let support: Awaited<ReturnType<typeof opsAgent>>;

beforeAll(async () => {
  h = await createHarness();
  manager = await opsAgent(h.app, h.db, 'manager.cm33@yatrahyve.test', 'OPERATIONS_MANAGER');
  support = await opsAgent(h.app, h.db, 'support.cm33@yatrahyve.test', 'CUSTOMER_SUPPORT');
});
afterAll(async () => h.close());
beforeEach(() => MockBusSupplier.reset());

/** A registered customer with a paid, ticketed bus booking and a support request. */
async function customerWithHistory() {
  const email = `sita.${randomUUID().slice(0, 8)}@example.com`;
  const a = supertest.agent(h.app);
  const reg = await a.post('/api/auth/register').set(H).send({ email, password: PASSWORD, fullName: 'Sita Gurung', phone: '9841000077' });
  expect(reg.status).toBe(201);
  const s = await a.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(15)}`);
  const trip = s.body.trips[0] as BusTrip;
  const layout = (await a.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
  const seat = layout.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const r = await a
    .post('/api/bus/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints.at(-1)!.id,
      passengers: [{ seatNumber: seat.number, title: 'Ms', firstName: 'Sita', lastName: 'Gurung', gender: 'FEMALE', age: 31 }],
      contact: { name: 'Sita Gurung', email, phone: '9841000077' },
    });
  expect(r.status).toBe(201);
  const ref = r.body.booking.reference as string;
  const init = await a.post(`/api/bookings/${ref}/payments`).set(H).send({ gateway: 'dev' });
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await a.get(sim.headers.location);
  const booking = await waitFor(async () => (await a.get(`/api/bookings/${ref}`)).body.booking as BookingSummary, (b) => b?.status === 'TICKETED');
  const t = await a.post('/api/support/tickets').set(H).send({ category: 'BOOKING_CHANGE', subject: 'Change my boarding point', message: 'Can I board at Kalanki instead?', bookingReference: ref });
  expect(t.status).toBe(201);
  return { email, agent: a, booking, ticketRef: t.body.ticket.reference as string, id: customerIdFor(email) };
}

async function guestBooking() {
  const email = `guest.${randomUUID().slice(0, 8)}@example.com`;
  const a = supertest.agent(h.app);
  const s = await a.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(16)}`);
  const trip = s.body.trips[0] as BusTrip;
  const layout = (await a.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
  const seat = layout.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const r = await a
    .post('/api/bus/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints.at(-1)!.id,
      passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Ram', lastName: 'Karki', gender: 'MALE', age: 45 }],
      contact: { name: 'Ram Karki', email, phone: '9851000088' },
    });
  expect(r.status).toBe(201);
  return { email, id: customerIdFor(email), reference: r.body.booking.reference as string };
}

const rowOf = async (q: string, email: string) => ((await manager.get(`/api/admin/customers?${q}`)).body.customers as AdminCustomerRow[]).find((c) => c.email === email);

describe('customer list', () => {
  it('shows verification and account status, open support requests, and filters by them', async () => {
    const c = await customerWithHistory();
    const g = await guestBooking();
    expect(await rowOf(`q=${encodeURIComponent(c.email)}`, c.email)).toMatchObject({
      registered: true,
      accountStatus: 'ACTIVE',
      emailVerified: false,
      phoneVerified: false,
      bookings: 1,
      ticketed: 1,
      openSupportTickets: 1,
      favouriteRoute: 'KTM–PKR',
    });
    expect(await rowOf(`q=${encodeURIComponent(g.email)}`, g.email)).toMatchObject({ registered: false, accountStatus: 'GUEST', emailVerified: null, phoneVerified: null });

    expect(await rowOf('segment=unverified&pageSize=100', c.email)).toBeTruthy();
    expect(await rowOf('segment=unverified&pageSize=100', g.email)).toBeUndefined();
    // Verifying the email takes them out of "unverified".
    await h.db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.email, c.email));
    expect(await rowOf('segment=unverified&pageSize=100', c.email)).toBeUndefined();
    expect(await rowOf(`q=${encodeURIComponent(c.email)}`, c.email)).toMatchObject({ emailVerified: true });

    const stats = (await manager.get('/api/admin/customers')).body.stats;
    expect(stats).toMatchObject({ total: expect.any(Number), registered: expect.any(Number), verified: expect.any(Number), deactivated: expect.any(Number) });
    expect((await manager.get('/api/admin/customers?segment=nope')).status).toBe(400);
  });

  it('finds a customer by booking reference, PNR, ticket number or phone digits', async () => {
    const c = await customerWithHistory();
    const [bk] = await h.db.select().from(schema.bookings).where(eq(schema.bookings.reference, c.booking.reference));
    // Bus tickets are numbered per seat.
    const [seat] = await h.db.select().from(schema.bookingBusSeats).where(eq(schema.bookingBusSeats.bookingId, bk.id));
    expect(bk.pnr).toBeTruthy();
    expect(seat?.ticketNumber).toBeTruthy();
    for (const q of [c.booking.reference.toLowerCase(), bk.pnr!, seat.ticketNumber!, '984-100-0077']) {
      const r = await manager.get(`/api/admin/customers?q=${encodeURIComponent(q)}`);
      expect(r.status, q).toBe(200);
      expect(r.body.customers.map((x: AdminCustomerRow) => x.email), q).toContain(c.email);
    }
    // A partial reference doesn't match (references are exact), so a search for "YH" isn't everyone.
    const partial = await manager.get(`/api/admin/customers?q=${c.booking.reference.slice(0, 4)}&pageSize=100`);
    expect(partial.body.customers.map((x: AdminCustomerRow) => x.email)).not.toContain(c.email);
  });
});

describe('customer profile', () => {
  it('has the account, payments, refunds, support history and a combined activity feed', async () => {
    const c = await customerWithHistory();
    const r = await support.get(`/api/admin/customers/${c.id}`);
    expect(r.status).toBe(200);
    expect(r.body.customer).toMatchObject({ email: c.email, accountStatus: 'ACTIVE' });
    expect(r.body.account as CustomerAccountInfo).toMatchObject({ isActive: true, emailVerifiedAt: null, phoneVerifiedAt: null, events: [] });
    expect(r.body.bookings.map((b: { reference: string }) => b.reference)).toEqual([c.booking.reference]);
    expect(r.body.payments).toEqual([expect.objectContaining({ bookingReference: c.booking.reference, productType: 'BUS', gateway: 'dev', status: 'SUCCESS', amount: c.booking.totalAmount })]);
    expect(r.body.refunds).toEqual([]);
    expect(r.body.support).toEqual([expect.objectContaining({ reference: c.ticketRef, subject: 'Change my boarding point', category: 'BOOKING_CHANGE', status: 'OPEN', bookingReference: c.booking.reference })]);
    const types = new Set(r.body.activity.map((a: { type: string }) => a.type));
    for (const t of ['booking', 'payment', 'ticket', 'support', 'account']) expect(types, t).toContain(t);
    const at = r.body.activity.map((a: { at: string }) => a.at);
    expect([...at].sort().reverse()).toEqual(at);

    // Viewing is audited; a guest's profile has no account.
    const [view] = await h.db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'admin.customer.view'), eq(schema.auditLogs.entityId, c.id.slice(0, 60))));
    expect(view).toBeTruthy();
    const g = await guestBooking();
    expect((await manager.get(`/api/admin/customers/${g.id}`)).body).toMatchObject({ account: null, customer: { accountStatus: 'GUEST' } });
  });
});

describe('deactivate and reactivate', () => {
  it('needs customer.manage and a reason', async () => {
    const c = await customerWithHistory();
    expect((await support.post(`/api/admin/customers/${c.id}/deactivate`).send({ reason: 'Fraudulent chargebacks' })).status).toBe(403);
    const short = await manager.post(`/api/admin/customers/${c.id}/deactivate`).send({ reason: 'no' });
    expect(short.status).toBe(400);
    expect((await manager.post(`/api/admin/customers/${c.id}/deactivate`).send({})).status).toBe(400);
    const g = await guestBooking();
    const guest = await manager.post(`/api/admin/customers/${g.id}/deactivate`).send({ reason: 'Fraudulent chargebacks' });
    expect(guest.status).toBe(404);
    expect(guest.body.error.message).toMatch(/guest/);
    expect((await manager.post('/api/admin/customers/!!/deactivate').send({ reason: 'Fraudulent chargebacks' })).status).toBe(404);
  });

  it('blocks sign-in and ends sessions, keeps the bookings, and can be undone; both are audited', async () => {
    const c = await customerWithHistory();
    expect((await c.agent.get('/api/me/profile')).status).toBe(200);

    const off = await manager.post(`/api/admin/customers/${c.id}/deactivate`).send({ reason: 'Repeated chargebacks on card payments' });
    expect(off.status).toBe(200);
    expect(off.body.customer.accountStatus).toBe('DEACTIVATED');
    expect(off.body.account).toMatchObject({ isActive: false, events: [{ action: 'DEACTIVATE', reason: 'Repeated chargebacks on card payments', staffName: 'OPERATIONS_MANAGER' }] });
    expect(off.body.bookings).toHaveLength(1);
    expect(off.body.activity[0]).toMatchObject({ type: 'account', text: 'Account deactivated by OPERATIONS_MANAGER' });

    // The signed-in session ends; the right password gets a clear message, a wrong one the usual answer.
    expect((await c.agent.get('/api/me/profile')).status).toBe(401);
    const login = await supertest(h.app).post('/api/auth/login').set(H).send({ email: c.email, password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.error.message).toMatch(/deactivated/);
    const wrong = await supertest(h.app).post('/api/auth/login').set(H).send({ email: c.email, password: 'not-the-password' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.message).toBe('Incorrect email or password');

    // Already deactivated → 409; the deactivated filter lists them.
    expect((await manager.post(`/api/admin/customers/${c.id}/deactivate`).send({ reason: 'Repeated chargebacks' })).status).toBe(409);
    expect(await rowOf('segment=deactivated&pageSize=100', c.email)).toMatchObject({ accountStatus: 'DEACTIVATED' });
    // Operations still manages the booking.
    expect((await manager.get(`/api/admin/bookings/${c.booking.reference}`)).status).toBe(200);

    const on = await manager.post(`/api/admin/customers/${c.id}/reactivate`).send({ reason: 'Bank confirmed the chargebacks were an error' });
    expect(on.status).toBe(200);
    expect(on.body.account.isActive).toBe(true);
    expect(on.body.account.events.map((e: { action: string }) => e.action)).toEqual(['REACTIVATE', 'DEACTIVATE']);
    expect((await manager.post(`/api/admin/customers/${c.id}/reactivate`).send({ reason: 'Again please' })).status).toBe(409);
    expect((await supertest(h.app).post('/api/auth/login').set(H).send({ email: c.email, password: PASSWORD })).status).toBe(200);

    const [u] = await h.db.select().from(schema.users).where(eq(schema.users.email, c.email));
    const logs = await h.db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, u.id));
    expect(logs.map((l) => l.action).sort()).toEqual(['admin.customer.deactivate', 'admin.customer.reactivate']);
    expect(logs.find((l) => l.action === 'admin.customer.deactivate')).toMatchObject({ actorType: 'staff', entityType: 'user', metadata: expect.objectContaining({ reason: 'Repeated chargebacks on card payments' }) });
  });
});
