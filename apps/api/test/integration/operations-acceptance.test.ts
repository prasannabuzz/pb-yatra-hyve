import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminRefundRow, AuditLogPage, AuditLogRow, BookingSummary, CancellationQueueRow, SupportTicketDetail, SupportTicketRow, TimelineEvent } from '@yatrahyve/shared';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

/**
 * Step 3 acceptance (3.7): "authorized employees can monitor and manage customer bookings, supplier
 * transactions, cancellations, refunds and operational issues. All sensitive actions must be
 * permission-controlled and auditable."
 *
 * One customer's flight goes through Operations end to end, over HTTP only, each step done by the role that
 * owns it with the spec's default permissions. Every step is first tried by a role that must not do it, and
 * at the end the audit log shows who did what.
 */

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;
type Staff = Awaited<ReturnType<typeof opsAgent>>;
let root: Staff; // Super Admin
let ops: Staff; // Operations Manager
let exec: Staff; // Booking Executive
let fm: Staff; // Finance Manager
let fm2: Staff; // a second Finance Manager (the checker)
let fe: Staff; // Finance Executive
let cs: Staff; // Customer Support
let sm: Staff; // Supplier Manager
let analyst: Staff; // Reporting Analyst
let customer: ReturnType<typeof supertest.agent>;
let booking: BookingSummary;
let bookingId: string;
let refund: AdminRefundRow;
let ticketRef: string;

beforeAll(async () => {
  h = await createHarness();
  root = await opsAgent(h.app, h.db, 'acc-root@x.test', 'SUPER_ADMIN');
  ops = await opsAgent(h.app, h.db, 'acc-ops@x.test', 'OPERATIONS_MANAGER');
  exec = await opsAgent(h.app, h.db, 'acc-exec@x.test', 'BOOKING_EXECUTIVE');
  fm = await opsAgent(h.app, h.db, 'acc-fm@x.test', 'FINANCE_MANAGER');
  fm2 = await opsAgent(h.app, h.db, 'acc-fm2@x.test', 'FINANCE_MANAGER');
  fe = await opsAgent(h.app, h.db, 'acc-fe@x.test', 'FINANCE_EXECUTIVE');
  cs = await opsAgent(h.app, h.db, 'acc-cs@x.test', 'CUSTOMER_SUPPORT');
  sm = await opsAgent(h.app, h.db, 'acc-sm@x.test', 'SUPPLIER_MANAGER');
  analyst = await opsAgent(h.app, h.db, 'acc-analyst@x.test', 'REPORTING_ANALYST');

  // A guest books and pays for a Buddha Air flight (sandbox stub, dev gateway).
  customer = supertest.agent(h.app);
  const s = await customer.post('/api/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(30), tripType: 'ONE_WAY', adults: 1, children: 0 });
  const c = await customer
    .post('/api/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Bikash', lastName: 'Shrestha', gender: 'MALE', nationality: 'NP' }], contact: { name: 'Bikash Shrestha', email: 'bikash-acc@example.com', phone: '9851000011' } });
  expect(c.status).toBe(201);
  const ref = c.body.booking.reference as string;
  const init = await customer.post(`/api/bookings/${ref}/payments`).set(H).send({ gateway: 'dev' });
  const mref = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  await customer.post(`/api/payments/dev/checkout/${mref}`).type('form').send({ outcome: 'SUCCESS' });
  await customer.get(`/api/payments/callback/dev/${mref}`);
  booking = await waitFor(async () => (await customer.get(`/api/bookings/${ref}`)).body.booking as BookingSummary, (b) => b?.status === 'TICKETED');
}, 90_000);
afterAll(async () => h.close());

const auditFor = async (qs: string) => ((await root.get(`/api/admin/audit-logs?pageSize=100&${qs}`)).body as AuditLogPage).logs;

describe('Step 3 acceptance: Operations', () => {
  it('monitors the booking: dashboard, list, detail with payments, supplier calls and timeline', async () => {
    const dash = await analyst.get('/api/admin/dashboard');
    expect(dash.status).toBe(200);
    expect(dash.body.totals).toBeTruthy();
    // The analyst sees numbers, not customers.
    expect((await analyst.get('/api/admin/bookings')).status).toBe(403);

    const list = await exec.get(`/api/admin/bookings?q=${booking.reference}`);
    expect(list.status).toBe(200);
    expect(list.body.bookings.map((b: { reference: string }) => b.reference)).toContain(booking.reference);

    const d = await exec.get(`/api/admin/bookings/${booking.reference}`);
    expect(d.status).toBe(200);
    expect(d.body.booking).toMatchObject({ reference: booking.reference, status: 'TICKETED', productType: 'FLIGHT' });
    bookingId = d.body.internal.id;
    const tl = d.body.timeline as TimelineEvent[];
    expect(tl.some((e) => e.kind === 'payment')).toBe(true);
    expect(tl.some((e) => e.kind === 'status' && e.status === 'TICKETED')).toBe(true);
  });

  it('supplier transactions: the Supplier Manager sees the airline calls and checks the connection', async () => {
    expect((await cs.get('/api/admin/api-logs')).status).toBe(403);
    const logs = await sm.get('/api/admin/api-logs?provider=buddha-air&pageSize=100');
    expect(logs.status).toBe(200);
    expect(logs.body.logs.length).toBeGreaterThan(0);
    expect(logs.body.logs.every((l: { provider: string }) => l.provider === 'buddha-air')).toBe(true);

    expect((await exec.post('/api/admin/suppliers/buddha-air/health-check').send({})).status).toBe(403);
    const hc = await sm.post('/api/admin/suppliers/buddha-air/health-check').send({});
    expect(hc.status).toBe(200);
  });

  it('a booking note: Customer Support can add one, the analyst cannot', async () => {
    expect((await analyst.post(`/api/admin/bookings/${booking.reference}/notes`).send({ body: 'Should not work' })).status).toBe(403);
    expect((await cs.post(`/api/admin/bookings/${booking.reference}/notes`).send({ body: 'Customer called: may need to cancel.' })).status).toBe(201);
  });

  it('cancellation: the customer asks, the queue shows it, a support agent cannot resolve it, the executive does', async () => {
    const c = await customer.post(`/api/bookings/${booking.reference}/cancel`).set(H).send({ reason: 'Meeting moved' });
    expect(c.body.booking.status).toBe('CANCELLATION_REQUESTED');

    const q = await exec.get('/api/admin/cancellations');
    const row = (q.body.cancellations as CancellationQueueRow[]).find((r) => r.booking.reference === booking.reference)!;
    expect(row).toMatchObject({ status: 'REQUESTED', reason: 'Meeting moved', requestedBy: 'customer' });

    expect((await cs.post(`/api/admin/bookings/${booking.reference}/cancellation`).send({ approve: true, note: 'Not my call' })).status).toBe(403);
    const r = await exec.post(`/api/admin/bookings/${booking.reference}/cancellation`).send({ approve: true, note: 'Cancelled with Buddha Air, ref BA-778', refundAmount: 3000 });
    expect(r.status).toBe(200);
    expect(r.body.booking).toMatchObject({ status: 'REFUND_PENDING', refund: { status: 'REQUESTED', amount: 3000 } });
  });

  it('refund: approve by Finance Manager only, payout by Finance Executive with a second person confirming', async () => {
    refund = ((await fm.get(`/api/admin/refunds?q=${booking.reference}`)).body.refunds as AdminRefundRow[])[0];
    expect(refund).toMatchObject({ status: 'REQUESTED', amount: 3000, bookingReference: booking.reference });

    expect((await fe.post(`/api/admin/refunds/${refund.id}/approve`).send({})).status).toBe(403);
    expect((await exec.post(`/api/admin/refunds/${refund.id}/approve`).send({})).status).toBe(403);
    expect((await fm.post(`/api/admin/refunds/${refund.id}/approve`).send({ note: 'Fare rules checked' })).status).toBe(200);

    expect((await cs.post(`/api/admin/refunds/${refund.id}/process`).send({ gatewayReference: 'RF-ACC-1' })).status).toBe(403);
    const pay = await fe.post(`/api/admin/refunds/${refund.id}/process`).send({ gatewayReference: 'RF-ACC-1' });
    expect(pay.status).toBe(202);
    // The maker can't confirm their own payout.
    expect((await fe.post(`/api/admin/approvals/${pay.body.approval.id}/approve`).send({})).status).toBe(403);
    expect((await fm2.post(`/api/admin/approvals/${pay.body.approval.id}/approve`).send({})).status).toBe(200);

    const done = (await fm.get(`/api/admin/refunds/${refund.id}`)).body.refund as AdminRefundRow;
    expect(done.events.map((e) => e.action)).toEqual(['REQUESTED', 'APPROVED', 'PAID']);
    // The customer sees it paid.
    const b = (await customer.get(`/api/bookings/${booking.reference}`)).body.booking as BookingSummary;
    expect(b.status).toBe('REFUNDED');
    expect(b.refund).toMatchObject({ status: 'PROCESSED', amount: 3000 });
  });

  it('operational issue: the customer asks about the refund, support answers, escalates, and the SLA report counts it', async () => {
    const t = await customer.post('/api/support/tickets').set(H).send({ category: 'REFUND', bookingReference: booking.reference, subject: 'Refund received?', message: 'Has the refund been sent?' });
    expect(t.status).toBe(201);
    ticketRef = t.body.ticket.reference;

    expect((await analyst.get('/api/admin/support/tickets')).status).toBe(403);
    const q = await cs.get('/api/admin/support/tickets');
    expect((q.body.rows as SupportTicketRow[]).map((r) => r.reference)).toContain(ticketRef);
    const d = (await cs.get(`/api/admin/support/tickets/${ticketRef}`)).body.ticket as SupportTicketDetail;
    expect(d.links.refund).toMatchObject({ id: refund.id, status: 'PROCESSED' });

    expect((await exec.post(`/api/admin/support/tickets/${ticketRef}/messages`).send({ body: 'Read-only role' })).status).toBe(403);
    expect((await cs.post(`/api/admin/support/tickets/${ticketRef}/messages`).send({ body: 'Yes, it was paid today (ref RF-ACC-1).' })).status).toBe(200);
    expect((await cs.post(`/api/admin/support/tickets/${ticketRef}/escalate`).send({ level: 1, reason: 'Customer asked for a supervisor' })).status).toBe(200);
    // Lowering it again needs a supervisor.
    expect((await cs.post(`/api/admin/support/tickets/${ticketRef}/escalate`).send({ level: 0, reason: 'Handled at front line' })).status).toBe(403);
    expect((await ops.post(`/api/admin/support/tickets/${ticketRef}/escalate`).send({ level: 0, reason: 'Supervisor spoke to the customer' })).status).toBe(200);

    const report = await analyst.get('/api/admin/support/sla-report');
    expect(report.status).toBe(200);
    expect(report.body.report.totals).toMatchObject({ created: 1, responded: 1, escalated: 1 });
  });

  it('every sensitive step is on the audit trail with the person who did it, and only an authorized person can read it', async () => {
    expect((await ops.get('/api/admin/audit-logs')).status).toBe(403);

    const forBooking = await auditFor(`entityType=booking&entityId=${bookingId}`);
    const who = (rows: AuditLogRow[], action: string) => rows.filter((r) => r.action === action).map((r) => r.actorName);
    expect(who(forBooking, 'admin.booking.note')).toEqual(['CUSTOMER_SUPPORT']);
    expect(who(forBooking, 'admin.cancellation.resolve')).toEqual(['BOOKING_EXECUTIVE']);
    expect(forBooking.find((r) => r.action === 'booking.cancel')).toMatchObject({ actorType: 'anonymous', entityLabel: booking.reference, entityPath: `/bookings/${booking.reference}` });

    const forRefund = await auditFor(`entityType=refund&entityId=${refund.id}`);
    expect(who(forRefund, 'admin.refund.approve')).toEqual(['FINANCE_MANAGER']);
    // Paid by the checker's approval, recording both people.
    const paid = forRefund.find((r) => r.action === 'admin.refund.process')!;
    expect(paid.metadata).toMatchObject({ gatewayReference: 'RF-ACC-1' });
    expect(paid.metadata!.requestedBy).not.toBe(paid.metadata!.approvedBy);

    const approvals = await auditFor('area=approval');
    expect(approvals.map((r) => [r.action, r.actorName])).toEqual(expect.arrayContaining([['approval.request', 'FINANCE_EXECUTIVE'], ['approval.approve', 'FINANCE_MANAGER']]));

    const support = await auditFor('area=support');
    expect(support.filter((r) => r.entityLabel === ticketRef).map((r) => [r.action, r.actorName])).toEqual(
      expect.arrayContaining([
        ['support.ticket.reply', 'CUSTOMER_SUPPORT'],
        ['support.ticket.escalate', 'CUSTOMER_SUPPORT'],
        ['support.ticket.escalate', 'OPERATIONS_MANAGER'],
      ]),
    );
    expect(who(await auditFor('action=supplier.health_check'), 'supplier.health_check')).toEqual(['SUPPLIER_MANAGER']);

    // And the trail exports.
    const csv = await root.get(`/api/admin/audit-logs/export?entityType=refund&entityId=${refund.id}`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('admin.refund.approve');
  });
});
