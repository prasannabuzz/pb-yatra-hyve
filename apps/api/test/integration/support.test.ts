import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { BookingSummary, BusSeatLayout, BusTrip, SupportTicketDetail, SupportTicketView } from '@yatrahyve/shared';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';
import { schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';

/** Support tickets, customer and Operations sides, and refund tracking on bookings (2.4). */

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;
type Staff = Awaited<ReturnType<typeof opsAgent>>;
let agent: Staff;
let agent2: Staff;
let finance: Staff;

beforeAll(async () => {
  h = await createHarness();
  agent = await opsAgent(h.app, h.db, 'support-1@example.com', 'CUSTOMER_SUPPORT');
  agent2 = await opsAgent(h.app, h.db, 'support-2@example.com', 'CUSTOMER_SUPPORT');
  finance = await opsAgent(h.app, h.db, 'fin-exec@example.com', 'FINANCE_EXECUTIVE');
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => MockBusSupplier.reset());

function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;

/** A held bus booking for this visitor (the visitor gets booking access). */
async function busBooking(v: Visitor, days = 25, email = `trav-${randomUUID().slice(0, 6)}@example.com`): Promise<BookingSummary> {
  const date = futureDate(days);
  const s = await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${date}`);
  const trip = s.body.trips.at(-1) as BusTrip;
  const l = (await h.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
  const seat = l.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const r = await v
    .post('/api/bus/bookings')
    .set('Idempotency-Key', randomUUID())
    .send({
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints[0].id,
      passengers: [{ seatNumber: seat.number, title: 'Ms', firstName: 'Gita', lastName: 'Lama', gender: 'FEMALE', age: 33 }],
      contact: { name: 'Gita Lama', email, phone: '9841000001' },
    });
  expect(r.status).toBe(201);
  return r.body.booking;
}

const mailsTo = (to: string) => h.mailer.sent.filter((m) => m.to === to);

describe('support tickets: customers (2.4)', () => {
  it('a guest asks about their booking; contact comes from the booking and an acknowledgement is emailed', async () => {
    const v = visitor();
    const b = await busBooking(v);
    const r = await v.post('/api/support/tickets').send({ category: 'BOOKING_CHANGE', subject: 'Change boarding point', message: 'Can I board at Thankot instead?', bookingReference: b.reference });
    expect(r.status).toBe(201);
    const t = r.body.ticket as SupportTicketView;
    expect(t.reference).toMatch(/^SP[A-Z0-9]{6}$/);
    expect(t).toMatchObject({ status: 'OPEN', statusLabel: 'Waiting for YatraHyve', bookingReference: b.reference, contactEmail: b.contact.email, canReply: true });
    expect(t.messages).toEqual([expect.objectContaining({ author: 'CUSTOMER', authorName: 'You', body: 'Can I board at Thankot instead?' })]);

    const mail = await waitFor(async () => mailsTo(b.contact.email).find((m) => m.subject.includes(t.reference)), (m) => !!m);
    expect(mail!.text).toContain(`/support/${t.reference}`);

    // This browser can read it; another can't, until it looks it up with the email.
    expect((await v.get(`/api/support/tickets/${t.reference}`)).status).toBe(200);
    const other = visitor();
    expect((await other.get(`/api/support/tickets/${t.reference}`)).status).toBe(404);
    expect((await other.post('/api/support/tickets/lookup').send({ reference: t.reference, email: 'wrong@example.com' })).status).toBe(404);
    expect((await other.post('/api/support/tickets/lookup').send({ reference: t.reference, email: b.contact.email.toUpperCase() })).status).toBe(200);
    expect((await other.get(`/api/support/tickets/${t.reference}`)).status).toBe(200);

    // Listed for the booking.
    const list = await v.get(`/api/support/tickets?booking=${b.reference}`);
    expect(list.body.tickets.map((x: SupportTicketView) => x.reference)).toEqual([t.reference]);
  });

  it('validates input, refuses bookings this browser cannot see, and needs contact details from guests', async () => {
    const owner = visitor();
    const b = await busBooking(owner);
    const stranger = visitor();
    expect((await stranger.post('/api/support/tickets').send({ category: 'REFUND', subject: 'Refund please', message: 'Where is my money?', bookingReference: b.reference })).status).toBe(404);
    expect((await stranger.post('/api/support/tickets').send({ category: 'NOPE', subject: 'Hi there', message: 'Hello' })).status).toBe(400);
    expect((await stranger.post('/api/support/tickets').send({ category: 'OTHER', subject: 'Hi', message: 'x' })).status).toBe(400);
    const noContact = await stranger.post('/api/support/tickets').send({ category: 'OTHER', subject: 'A general question', message: 'Do you sell eSIMs?' });
    expect(noContact.status).toBe(400);
    const ok = await stranger.post('/api/support/tickets').send({ category: 'OTHER', subject: 'A general question', message: 'Do you sell eSIMs?', contact: { name: 'Ram Thapa', email: 'Ram@Example.com' } });
    expect(ok.status).toBe(201);
    expect(ok.body.ticket).toMatchObject({ bookingReference: null, contactEmail: 'ram@example.com' });
  });

  it('a signed-in customer’s tickets use their profile and are listed on any device', async () => {
    const v = visitor();
    const email = `acct-${randomUUID().slice(0, 6)}@example.com`;
    expect((await v.post('/api/auth/register').send({ email, password: 'customer-password-1', fullName: 'Maya Shrestha' })).status).toBe(201);
    const r = await v.post('/api/support/tickets').send({ category: 'PAYMENT', subject: 'Charged twice?', message: 'My card shows two charges.', contact: { name: 'Ignored', email: 'ignored@example.com' } });
    expect(r.body.ticket.contactEmail).toBe(email);

    const other = visitor();
    await other.post('/api/auth/login').send({ email, password: 'customer-password-1' });
    const list = await other.get('/api/support/tickets');
    expect(list.body.tickets.map((x: SupportTicketView) => x.reference)).toContain(r.body.ticket.reference);
  });
});

describe('support tickets: Operations (2.4)', () => {
  async function newTicket(days = 25) {
    const v = visitor();
    const b = await busBooking(v, days);
    const r = await v.post('/api/support/tickets').send({ category: 'REFUND', subject: `Refund for ${b.reference}`, message: 'When will I get my refund?', bookingReference: b.reference });
    return { v, b, t: r.body.ticket as SupportTicketView };
  }

  it('queue lists open tickets with booking context; priority rises for trips that are close', async () => {
    const far = await newTicket(25);
    const near = await newTicket(1);
    const q = await agent.get('/api/admin/support/tickets?q=' + far.t.reference);
    expect(q.status).toBe(200);
    expect(q.body.rows).toEqual([expect.objectContaining({ reference: far.t.reference, status: 'OPEN', priority: 'NORMAL', bookingReference: far.b.reference, productType: 'BUS', assignedTo: null, messageCount: 1 })]);
    const nearRow = (await agent.get('/api/admin/support/tickets?q=' + near.t.reference)).body.rows[0];
    expect(['URGENT', 'HIGH']).toContain(nearRow.priority);

    const all = await agent.get('/api/admin/support/tickets?pageSize=100');
    const refs = all.body.rows.map((x: { reference: string }) => x.reference);
    expect(refs.indexOf(near.t.reference)).toBeLessThan(refs.indexOf(far.t.reference));
    expect(all.body.counts.OPEN).toBeGreaterThanOrEqual(2);

    const byBooking = await agent.get(`/api/admin/support/tickets?booking=${far.b.reference}`);
    expect(byBooking.body.rows.map((x: { reference: string }) => x.reference)).toEqual([far.t.reference]);

    const d = await agent.get(`/api/admin/support/tickets/${far.t.reference}`);
    expect(d.body.ticket.booking).toMatchObject({ reference: far.b.reference, productType: 'BUS', route: 'Kathmandu → Pokhara' });
  });

  it('reply, note, customer reply, resolve and close follow the status rules; notes never reach the customer', async () => {
    const { v, b, t } = await newTicket();

    const note = await agent.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'Checking with Finance first.', internal: true });
    expect(note.status).toBe(200);
    expect(note.body.ticket).toMatchObject({ status: 'OPEN', firstResponseAt: null, assignedTo: null });

    const reply = await agent.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'Your refund is approved and on its way.' });
    const d = reply.body.ticket as SupportTicketDetail;
    expect(d.status).toBe('PENDING_CUSTOMER');
    expect(d.firstResponseAt).toBeTruthy();
    expect(d.assignedTo?.name).toBe('CUSTOMER_SUPPORT'); // whoever answers takes an unassigned ticket
    expect(d.messages.map((m) => [m.author, m.internal])).toEqual([
      ['CUSTOMER', false],
      ['STAFF', true],
      ['STAFF', false],
    ]);

    const mail = await waitFor(async () => mailsTo(b.contact.email).find((m) => m.subject.startsWith('Re: ') && m.subject.includes(t.reference)), (m) => !!m);
    expect(mail!.text).toContain('Your refund is approved');
    expect(mailsTo(b.contact.email).some((m) => m.text.includes('Checking with Finance'))).toBe(false);

    const seen = (await v.get(`/api/support/tickets/${t.reference}`)).body.ticket as SupportTicketView;
    expect(seen.status).toBe('PENDING_CUSTOMER');
    expect(seen.messages.map((m) => m.body)).toEqual(['When will I get my refund?', 'Your refund is approved and on its way.']);
    expect(seen.messages[1].authorName).toBe('YatraHyve support');
    expect(JSON.stringify(seen)).not.toContain('Checking with Finance');

    const back = await v.post(`/api/support/tickets/${t.reference}/messages`).send({ message: 'Thanks! Which account?' });
    expect(back.body.ticket.status).toBe('OPEN');

    await agent.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'The eSewa wallet you paid from.', status: 'RESOLVED' });
    expect((await v.get(`/api/support/tickets/${t.reference}`)).body.ticket.status).toBe('RESOLVED');
    // A reply reopens a resolved ticket.
    expect((await v.post(`/api/support/tickets/${t.reference}/messages`).send({ message: 'One more thing…' })).body.ticket.status).toBe('OPEN');
    expect((await v.post(`/api/support/tickets/${t.reference}/resolve`)).body.ticket.status).toBe('RESOLVED');

    const closed = await agent.patch(`/api/admin/support/tickets/${t.reference}`).send({ status: 'CLOSED' });
    expect(closed.body.ticket.status).toBe('CLOSED');
    expect((await v.post(`/api/support/tickets/${t.reference}/messages`).send({ message: 'Hello?' })).status).toBe(409);
    expect((await agent.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'Public reply' })).status).toBe(409);
    expect((await agent.patch(`/api/admin/support/tickets/${t.reference}`).send({ status: 'OPEN' })).status).toBe(409);
    expect((await v.get(`/api/support/tickets/${t.reference}`)).body.ticket.canReply).toBe(false);
  });

  it('assignment and priority changes are recorded; only support staff may act', async () => {
    const { t } = await newTicket();
    const staff = (await agent.get('/api/admin/support/staff')).body.staff as { id: string; name: string }[];
    const [me] = await h.db.select().from(schema.staffUsers).where(eq(schema.staffUsers.email, 'support-2@example.com'));
    expect(staff.map((s) => s.id)).toContain(me.id);

    const u = await agent.patch(`/api/admin/support/tickets/${t.reference}`).send({ assignedTo: me.id, priority: 'HIGH' });
    expect(u.status).toBe(200);
    expect(u.body.ticket).toMatchObject({ priority: 'HIGH', assignedTo: { id: me.id } });
    expect(u.body.ticket.messages.at(-1)).toMatchObject({ internal: true, author: 'STAFF' });
    expect(u.body.ticket.messages.at(-1).body).toMatch(/priority NORMAL → HIGH.*assigned to/);

    const mine = await agent2.get('/api/admin/support/tickets?assigned=me');
    expect(mine.body.rows.map((x: { reference: string }) => x.reference)).toContain(t.reference);
    expect((await agent.patch(`/api/admin/support/tickets/${t.reference}`).send({})).status).toBe(400);
    expect((await agent.patch(`/api/admin/support/tickets/${t.reference}`).send({ assignedTo: randomUUID() })).status).toBe(400);

    expect((await finance.get('/api/admin/support/tickets')).status).toBe(403);
    expect((await finance.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'hello there' })).status).toBe(403);
    expect((await visitor().get('/api/admin/support/tickets')).status).toBe(401);
  });
});

describe('cancellation and refund tracking (2.4)', () => {
  it('booking summary carries when the cancellation was resolved and where the refund goes', async () => {
    const v = visitor();
    const b = await busBooking(v, 30);
    const init = await v.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'dev' });
    const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
    const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
    await v.get(sim.headers.location);
    await waitFor(async () => (await v.get(`/api/bookings/${b.reference}`)).body.booking.status, (s) => s === 'TICKETED');

    const c = await v.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'Change of plans' });
    const after = c.body.booking as BookingSummary;
    expect(after.status).toBe('REFUND_PENDING');
    expect(after.cancellation).toMatchObject({ status: 'APPROVED' });
    expect(after.cancellation!.resolvedAt).toBeTruthy();
    expect(after.refund).toMatchObject({ status: 'REQUESTED', processedAt: null });
    expect(after.refund!.method).toBeTruthy();
  });
});
