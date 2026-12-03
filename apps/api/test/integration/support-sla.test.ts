import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { AdminRefundRow, BookingSummary, BusSeatLayout, BusTrip, CancellationQueueRow, SlaReport, SupportTicketDetail, SupportTicketRow, SupportTicketView } from '@yatrahyve/shared';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';
import { schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';

/** 3.6 — SLA timers, escalation, links from cancellations and refunds, SLA reporting, auto-close. */

const H = { 'X-Requested-With': 'yatrahyve' };
const MIN = 60_000;
let h: Harness;
type Staff = Awaited<ReturnType<typeof opsAgent>>;
let cs: Staff; // Customer Support
let cs2: Staff;
let mgr: Staff; // Operations Manager: support.supervise, system.operate
let fm: Staff; // Finance Manager: no support permissions

beforeAll(async () => {
  h = await createHarness();
  cs = await opsAgent(h.app, h.db, 'sla-cs@example.com', 'CUSTOMER_SUPPORT');
  cs2 = await opsAgent(h.app, h.db, 'sla-cs2@example.com', 'CUSTOMER_SUPPORT');
  mgr = await opsAgent(h.app, h.db, 'sla-mgr@example.com', 'OPERATIONS_MANAGER');
  fm = await opsAgent(h.app, h.db, 'sla-fm@example.com', 'FINANCE_MANAGER');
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

async function busBooking(v: Visitor, days = 25): Promise<BookingSummary> {
  const s = await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(days)}`);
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
      passengers: [{ seatNumber: seat.number, title: 'Ms', firstName: 'Maya', lastName: 'Rai', gender: 'FEMALE', age: 30 }],
      contact: { name: 'Maya Rai', email: `sla-${randomUUID().slice(0, 6)}@example.com`, phone: '9841000002' },
    });
  expect(r.status).toBe(201);
  return r.body.booking;
}

/** A general question from a guest (NORMAL priority). */
async function guestTicket(v = visitor(), subject = 'Do you sell trekking permits?') {
  const r = await v.post('/api/support/tickets').send({ category: 'OTHER', subject, message: 'Just wondering, thanks.', contact: { name: 'Hari KC', email: `hari-${randomUUID().slice(0, 6)}@example.com` } });
  expect(r.status).toBe(201);
  return { v, t: r.body.ticket as SupportTicketView };
}

const T = () => schema.supportTickets;
const row = async (ref: string) => (await h.db.select().from(T()).where(eq(T().reference, ref)))[0];
const detail = async (ref: string) => (await cs.get(`/api/admin/support/tickets/${ref}`)).body.ticket as SupportTicketDetail;
/** Move a ticket's clocks back in time, as if it had been opened `minutes` ago. */
async function age(ref: string, minutes: number) {
  const t = await row(ref);
  const back = (d: Date | null) => (d ? new Date(d.getTime() - minutes * MIN) : null);
  await h.db
    .update(T())
    .set({ createdAt: back(t.createdAt)!, firstResponseDueAt: back(t.firstResponseDueAt), resolutionDueAt: back(t.resolutionDueAt), pausedSince: back(t.pausedSince), resolvedAt: back(t.resolvedAt), lastCustomerMessageAt: back(t.lastCustomerMessageAt) })
    .where(eq(T().id, t.id));
}
const sweep = async () => {
  const r = await mgr.post('/api/admin/jobs/schedules/support.sla/run').send({});
  expect(r.status).toBe(200);
  return r.body;
};
const auditRows = (action: string) => h.db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, action));

describe('SLA timers (3.6)', () => {
  it('sets due times from the priority’s targets; replying stops the first-response clock and pauses resolution', async () => {
    const { v, t } = await guestTicket();
    const r = await row(t.reference);
    expect(r.priority).toBe('NORMAL');
    expect(r.firstResponseDueAt!.getTime() - r.createdAt.getTime()).toBe(480 * MIN);
    expect(r.resolutionDueAt!.getTime() - r.createdAt.getTime()).toBe(2880 * MIN);
    let d = await detail(t.reference);
    expect(d.sla.firstResponse.state).toBe('ON_TRACK');
    expect(d.sla.resolution.state).toBe('ON_TRACK');
    expect(d.escalationLevel).toBe(0);

    // The agent replies: first response met, resolution paused while we wait for the customer.
    expect((await cs.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'We don’t, sorry. Anything else?' })).status).toBe(200);
    d = await detail(t.reference);
    expect(d.sla.firstResponse.state).toBe('MET');
    expect(d.sla.resolution).toMatchObject({ state: 'PAUSED', dueAt: null });

    // Two hours later the customer replies: those two hours don't count.
    await h.db.update(T()).set({ pausedSince: new Date(Date.now() - 120 * MIN) }).where(eq(T().reference, t.reference));
    expect((await v.post(`/api/support/tickets/${t.reference}/messages`).send({ message: 'What about bus tickets to Pokhara?' })).status).toBe(200);
    const after = await row(t.reference);
    expect(after.status).toBe('OPEN');
    expect(after.pausedSince).toBeNull();
    expect(after.pausedSeconds).toBeGreaterThanOrEqual(7190);
    d = await detail(t.reference);
    expect(Date.parse(d.sla.resolution.dueAt!) - after.resolutionDueAt!.getTime()).toBe(after.pausedSeconds * 1000);

    // Resolved in time: met.
    expect((await cs.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'Yes, search on the Bus tab.', status: 'RESOLVED' })).status).toBe(200);
    d = await detail(t.reference);
    expect(d.sla.resolution.state).toBe('MET');
  });

  it('a priority change re-times the clocks from when the request was opened', async () => {
    const { t } = await guestTicket();
    expect((await cs.patch(`/api/admin/support/tickets/${t.reference}`).send({ priority: 'URGENT' })).status).toBe(200);
    const r = await row(t.reference);
    expect(r.firstResponseDueAt!.getTime() - r.createdAt.getTime()).toBe(30 * MIN);
    expect(r.resolutionDueAt!.getTime() - r.createdAt.getTime()).toBe(240 * MIN);
  });

  it('the sweep flags overdue requests, escalates them, and escalates again when far over; a late reply is a miss', async () => {
    const { t } = await guestTicket();
    await age(t.reference, 481); // first response (8 h) just missed
    const out = await sweep();
    expect(out.result ?? out.run?.result ?? out).toBeTruthy();
    let r = await row(t.reference);
    expect(r.firstResponseBreached).toBe(true);
    expect(r.resolutionBreached).toBe(false);
    expect(r.escalationLevel).toBe(1);
    let d = await detail(t.reference);
    expect(d.sla.firstResponse.state).toBe('BREACHED');
    expect(d.escalations).toEqual([expect.objectContaining({ fromLevel: 0, toLevel: 1, automatic: true, actorName: 'SLA check' })]);
    expect(d.escalations[0].reason).toMatch(/No first reply within 8 h/);

    // Queue filters and the dashboard see it.
    const esc = (await cs.get('/api/admin/support/tickets?escalated=1')).body;
    expect(esc.rows.map((x: SupportTicketRow) => x.reference)).toContain(t.reference);
    expect(esc.counts.escalated).toBeGreaterThanOrEqual(1);
    const late = (await cs.get('/api/admin/support/tickets?overdue=1')).body;
    expect(late.rows.map((x: SupportTicketRow) => x.reference)).toContain(t.reference);
    expect((await mgr.get('/api/admin/dashboard')).body.totals.escalatedSupportTickets).toBeGreaterThanOrEqual(1);
    // Escalated requests head the queue.
    const q = (await cs.get('/api/admin/support/tickets')).body.rows as SupportTicketRow[];
    expect(q[0].escalationLevel).toBeGreaterThanOrEqual(1);

    // Past the resolution target (48 h) and then half again (72 h): Operations manager.
    await age(t.reference, 2880);
    await sweep();
    r = await row(t.reference);
    expect(r.resolutionBreached).toBe(true);
    expect(r.escalationLevel).toBe(1);
    await age(t.reference, 1500);
    await sweep();
    r = await row(t.reference);
    expect(r.escalationLevel).toBe(2);
    // Running it again changes nothing.
    await sweep();
    d = await detail(t.reference);
    expect(d.escalations.map((e) => e.toLevel)).toEqual([1, 2]);

    // Answering now: the first response was missed, and resolving late is a miss.
    await cs.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'Sorry for the wait.', status: 'RESOLVED' });
    d = await detail(t.reference);
    expect(d.sla.firstResponse.state).toBe('MISSED');
    expect(d.sla.resolution.state).toBe('MISSED');
  });
});

describe('escalation (3.6)', () => {
  it('support raises the level with a reason; only a supervisor lowers it; each change is noted and audited', async () => {
    const { v, t } = await guestTicket();
    const url = `/api/admin/support/tickets/${t.reference}/escalate`;
    expect((await cs.post(url).send({ level: 1, reason: 'no' })).status).toBe(400);
    expect((await fm.post(url).send({ level: 1, reason: 'Customer is upset' })).status).toBe(403);
    expect((await cs.post(url).send({ level: 2, reason: 'Needs a refund decision from a manager' })).status).toBe(200);
    expect((await cs.post(url).send({ level: 2, reason: 'Again, same level' })).status).toBe(409);
    expect((await cs2.post(url).send({ level: 0, reason: 'Handled at front line' })).status).toBe(403);
    const lowered = await mgr.post(url).send({ level: 1, reason: 'Decision made, back to the team lead' });
    expect(lowered.status).toBe(200);
    const d = lowered.body.ticket as SupportTicketDetail;
    expect(d.escalationLevel).toBe(1);
    expect(d.escalations.map((e) => [e.fromLevel, e.toLevel, e.automatic])).toEqual([
      [0, 2, false],
      [2, 1, false],
    ]);
    expect(d.messages.filter((m) => m.internal && /escalated/.test(m.body))).toHaveLength(2);
    // The customer never sees escalation notes.
    const mine = (await v.get(`/api/support/tickets/${t.reference}`)).body.ticket as SupportTicketView;
    expect(mine.messages.some((m) => /escalat/i.test(m.body))).toBe(false);
    const a = await auditRows('support.ticket.escalate');
    expect(a.find((x) => x.entityId === d.id && (x.metadata as { to: number }).to === 1)).toBeTruthy();
    // History can't be rewritten.
    await expect(h.db.update(schema.supportEscalations).set({ reason: 'x' }).where(eq(schema.supportEscalations.ticketId, d.id))).rejects.toThrow();
  });
});

describe('auto-close (3.6)', () => {
  it('closes requests resolved more than SUPPORT_AUTO_CLOSE_DAYS ago, and tells the customer', async () => {
    const old = await guestTicket(visitor(), 'Old question');
    const recent = await guestTicket(visitor(), 'Recent question');
    for (const x of [old, recent]) await cs.post(`/api/admin/support/tickets/${x.t.reference}/messages`).send({ body: 'Here you go.', status: 'RESOLVED' });
    await age(old.t.reference, 8 * 1440);
    await age(recent.t.reference, 2 * 1440);
    await sweep();
    const o = await row(old.t.reference);
    expect(o).toMatchObject({ status: 'CLOSED', autoClosed: true });
    expect(o.closedAt).toBeTruthy();
    expect((await row(recent.t.reference)).status).toBe('RESOLVED');
    const view = (await old.v.get(`/api/support/tickets/${old.t.reference}`)).body.ticket as SupportTicketView;
    expect(view).toMatchObject({ status: 'CLOSED', canReply: false });
    expect(view.messages.at(-1)).toMatchObject({ author: 'SYSTEM', body: expect.stringContaining('Closed automatically') });
    expect((await old.v.post(`/api/support/tickets/${old.t.reference}/messages`).send({ message: 'One more thing' })).status).toBe(409);
  });

  it('a customer reopening a resolved request counts as a reopen and restarts the clock', async () => {
    const { v, t } = await guestTicket();
    await cs.post(`/api/admin/support/tickets/${t.reference}/messages`).send({ body: 'Done.', status: 'RESOLVED' });
    await v.post(`/api/support/tickets/${t.reference}/messages`).send({ message: 'Actually, not quite.' });
    const r = await row(t.reference);
    expect(r).toMatchObject({ status: 'OPEN', reopenCount: 1, resolvedAt: null, pausedSince: null });
  });
});

describe('SLA targets (3.6)', () => {
  it('a supervisor edits targets; they must be ordered by urgency; new requests use them', async () => {
    expect((await cs.get('/api/admin/support/sla')).body.policies).toHaveLength(4);
    expect((await cs.put('/api/admin/support/sla').send({ policies: [{ priority: 'URGENT', firstResponseMinutes: 15, resolutionMinutes: 120 }] })).status).toBe(403);
    expect((await mgr.put('/api/admin/support/sla').send({ policies: [{ priority: 'NORMAL', firstResponseMinutes: 600, resolutionMinutes: 300 }] })).status).toBe(400);
    expect((await mgr.put('/api/admin/support/sla').send({ policies: [{ priority: 'HIGH', firstResponseMinutes: 10, resolutionMinutes: 720 }] })).status).toBe(400);
    const ok = await mgr.put('/api/admin/support/sla').send({ policies: [{ priority: 'NORMAL', firstResponseMinutes: 240, resolutionMinutes: 1440 }] });
    expect(ok.status).toBe(200);
    expect(ok.body.policies.find((p: { priority: string }) => p.priority === 'NORMAL')).toMatchObject({ firstResponseMinutes: 240, resolutionMinutes: 1440, updatedByName: 'OPERATIONS_MANAGER' });
    const { t } = await guestTicket();
    const r = await row(t.reference);
    expect(r.firstResponseDueAt!.getTime() - r.createdAt.getTime()).toBe(240 * MIN);
    expect((await auditRows('support.sla.update')).length).toBe(1);
    // Put the default back for the other tests.
    await mgr.put('/api/admin/support/sla').send({ policies: [{ priority: 'NORMAL', firstResponseMinutes: 480, resolutionMinutes: 2880 }] });
  });
});

describe('links from cancellations and refunds (3.6)', () => {
  it('staff open a request to the customer from a refund; it is linked, waits for the customer and has no first-response target', async () => {
    const v = visitor();
    const b = await busBooking(v);
    const [bk] = await h.db.select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    const [rf] = await h.db.insert(schema.refunds).values({ bookingId: bk.id, status: 'REJECTED', amount: 500, reason: 'Customer asked', decisionNote: 'Non-refundable fare' }).returning();
    const other = await busBooking(visitor());
    const [otherBk] = await h.db.select().from(schema.bookings).where(eq(schema.bookings.reference, other.reference));
    const [otherRf] = await h.db.insert(schema.refunds).values({ bookingId: otherBk.id, status: 'REQUESTED', amount: 300 }).returning();

    const send = (who: Staff, body: object) => who.post('/api/admin/support/tickets').send({ bookingReference: b.reference, category: 'REFUND', subject: 'About your refund', message: 'Your refund was declined because the fare is non-refundable.', ...body });
    expect((await send(fm, { refundId: rf.id })).status).toBe(403);
    expect((await send(cs, { refundId: otherRf.id })).status).toBe(400);
    expect((await send(cs, { refundId: rf.id, bookingReference: 'YHNOPE00' })).status).toBe(404);
    const r = await send(cs, { refundId: rf.id });
    expect(r.status).toBe(201);
    const d = r.body.ticket as SupportTicketDetail;
    expect(d).toMatchObject({ status: 'PENDING_CUSTOMER', bookingReference: b.reference, contactEmail: b.contact.email, openedByStaff: 'CUSTOMER_SUPPORT', assignedTo: expect.objectContaining({ name: 'CUSTOMER_SUPPORT' }) });
    expect(d.links.refund).toMatchObject({ id: rf.id, status: 'REJECTED', amount: 500 });
    expect(d.sla.firstResponse.state).toBe('NOT_APPLICABLE');
    expect(d.sla.resolution.state).toBe('PAUSED');
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.to === b.contact.email && m.subject.includes(d.reference)), (m) => !!m);
    expect(mail?.text).toContain('non-refundable');
    // The customer (this browser has the booking) sees it on the booking.
    const list = (await v.get(`/api/support/tickets?booking=${b.reference}`)).body;
    expect(JSON.stringify(list)).toContain(d.reference);
    expect((await v.get(`/api/support/tickets/${d.reference}`)).status).toBe(200);
    expect((await visitor().get(`/api/support/tickets/${d.reference}`)).status).toBe(404);
    expect((await auditRows('support.ticket.open')).length).toBe(1);

    // The refund list shows the request.
    const refunds = (await fm.get('/api/admin/refunds?status=REJECTED')).body.refunds as AdminRefundRow[];
    expect(refunds.find((x) => x.id === rf.id)?.supportTickets).toEqual([{ reference: d.reference, status: 'PENDING_CUSTOMER', escalationLevel: 0 }]);
  });

  it('a customer’s cancellation question links to the open cancellation, and the cancellation queue shows it', async () => {
    const v = visitor();
    const b = await busBooking(v);
    const [bk] = await h.db.select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    const [c] = await h.db.insert(schema.cancellations).values({ bookingId: bk.id, status: 'REQUESTED', reason: 'Plans changed', requestedBy: 'customer' }).returning();
    const r = await v.post('/api/support/tickets').send({ category: 'CANCELLATION', subject: 'Where is my cancellation?', message: 'I asked yesterday.', bookingReference: b.reference });
    expect(r.status).toBe(201);
    const d = await detail(r.body.ticket.reference);
    expect(d.links.cancellation).toMatchObject({ id: c.id, status: 'REQUESTED', reason: 'Plans changed' });
    const q = (await mgr.get('/api/admin/cancellations?status=REQUESTED&pageSize=100')).body.cancellations as CancellationQueueRow[];
    expect(q.find((x) => x.id === c.id)?.supportTickets.map((s) => s.reference)).toEqual([d.reference]);
    const [t] = await h.db.select().from(T()).where(and(eq(T().bookingId, bk.id), eq(T().cancellationId, c.id)));
    expect(t).toBeTruthy();
  });
});

describe('SLA report (3.6)', () => {
  it('reports first-response and resolution performance by priority, category and agent, and the live queue', async () => {
    const res = await cs.get('/api/admin/support/sla-report');
    expect(res.status).toBe(200);
    const r = res.body.report as SlaReport;
    expect(r.totals.created).toBeGreaterThanOrEqual(8);
    expect(r.totals.firstResponseMet + (r.totals.responded - r.totals.firstResponseMet)).toBe(r.totals.responded);
    expect(r.totals.firstResponseRate).toBeGreaterThan(0);
    expect(r.totals.firstResponseRate).toBeLessThan(1); // one was missed above
    expect(r.totals.escalated).toBeGreaterThanOrEqual(2);
    expect(r.totals.autoClosed).toBe(1);
    expect(r.totals.reopened).toBeGreaterThanOrEqual(1);
    expect(r.byPriority.map((p) => p.priority)).toEqual(['URGENT', 'HIGH', 'NORMAL', 'LOW']);
    expect(r.byCategory.find((c) => c.category === 'OTHER')!.created).toBeGreaterThanOrEqual(6);
    expect(r.byAgent.find((a) => a.name === 'CUSTOMER_SUPPORT')!.resolved).toBeGreaterThanOrEqual(3);
    expect(r.policies).toHaveLength(4);
    expect(r.autoCloseDays).toBe(7);
    expect(r.now.open).toBeGreaterThanOrEqual(1);
    expect(r.now.byLevel[0] + r.now.byLevel[1] + r.now.byLevel[2]).toBe(r.now.open);
    expect(r.now.paused).toBeGreaterThanOrEqual(1);
    expect((await cs.get('/api/admin/support/sla-report?from=2026-12-05&to=2026-12-01')).status).toBe(400);
  });
});
