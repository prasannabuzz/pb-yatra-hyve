import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BookingSummary, BusSeatLayout, BusTrip, CancellationQueueRow, TimelineEvent } from '@yatrahyve/shared';
import { schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { syncRbac } from '../../src/modules/identity/rbac.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

/** 3.1 Unified booking operations: product-aware lists, notes, the timeline and the cancellation queue. */

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;
let exec: Awaited<ReturnType<typeof opsAgent>>;
let manager: Awaited<ReturnType<typeof opsAgent>>;
let agencyMgr: Awaited<ReturnType<typeof opsAgent>>;
let supportAgent: Awaited<ReturnType<typeof opsAgent>>;

beforeAll(async () => {
  h = await createHarness();
  exec = await opsAgent(h.app, h.db, 'exec.ops31@yatrahyve.test', 'BOOKING_EXECUTIVE');
  manager = await opsAgent(h.app, h.db, 'manager.ops31@yatrahyve.test', 'OPERATIONS_MANAGER');
  agencyMgr = await opsAgent(h.app, h.db, 'agency.ops31@yatrahyve.test', 'AGENCY_MANAGER');
  supportAgent = await opsAgent(h.app, h.db, 'support.ops31@yatrahyve.test', 'CUSTOMER_SUPPORT');
});
afterAll(async () => h.close());
beforeEach(() => MockBusSupplier.reset());

function browser() {
  const a = supertest.agent(h.app);
  return {
    get: (u: string) => a.get(u),
    post: (u: string, b: object = {}) => a.post(u).set(H).send(b),
    async pay(ref: string) {
      const init = await a.post(`/api/bookings/${ref}/payments`).set(H).send({ gateway: 'dev' });
      expect(init.status).toBe(200);
      const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
      const sim = await a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
      await a.get(sim.headers.location);
    },
    ticketed: (ref: string) => waitFor(async () => (await a.get(`/api/bookings/${ref}`)).body.booking as BookingSummary, (b) => b?.status === 'TICKETED'),
  };
}

async function ticketedBus(days = 12) {
  const b = browser();
  const date = futureDate(days);
  const s = await b.get(`/api/bus/search?origin=KTM&destination=PKR&date=${date}`);
  const trip = s.body.trips[0] as BusTrip;
  const layout = (await b.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
  const seat = layout.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const r = await b
    .post('/api/bus/bookings', {
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints.at(-1)!.id,
      passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Hari', lastName: 'Bista', gender: 'MALE', age: 40 }],
      contact: { name: 'Hari Bista', email: `hari.${randomUUID().slice(0, 6)}@example.com`, phone: '9841000001' },
    })
    .set('Idempotency-Key', randomUUID());
  expect(r.status).toBe(201);
  await b.pay(r.body.booking.reference);
  const done = await b.ticketed(r.body.booking.reference);
  return { b, booking: done, date, trip };
}

describe('product-aware booking list', () => {
  it('shows bus route, operator and date, and filters by product and travel date', async () => {
    const { booking, date, trip } = await ticketedBus(14);
    const list = await exec.get(`/api/admin/bookings?product=BUS&travelDate=${date}`);
    expect(list.status).toBe(200);
    const row = list.body.bookings.find((x: { reference: string }) => x.reference === booking.reference);
    expect(row).toMatchObject({ productType: 'BUS', segments: [], travel: { origin: 'KTM', destination: 'PKR', originName: expect.any(String), departureDate: date, carrier: trip.operatorName, roundTrip: false } });

    // A different date, or the flight filter, leaves it out.
    expect((await exec.get(`/api/admin/bookings?travelDate=${futureDate(40)}`)).body.bookings.map((x: { reference: string }) => x.reference)).not.toContain(booking.reference);
    expect((await exec.get(`/api/admin/bookings?product=FLIGHT`)).body.bookings.map((x: { reference: string }) => x.reference)).not.toContain(booking.reference);
    // "Departing from" and the departure sort include buses.
    const sorted = await exec.get(`/api/admin/bookings?departFrom=${date}&sort=departure&pageSize=100`);
    expect(sorted.body.bookings.map((x: { reference: string }) => x.reference)).toContain(booking.reference);

    const detail = await exec.get(`/api/admin/bookings/${booking.reference}`);
    expect(detail.body.booking.bus).toMatchObject({ operatorName: trip.operatorName, seats: [expect.objectContaining({ status: 'CONFIRMED' })] });
    expect(detail.body.booking.pnr).toBeTruthy();
    expect(detail.body.apiCalls.some((c: { provider: string }) => c.provider === 'mock-bus')).toBe(true);
  });
});

describe('internal notes', () => {
  it('lets ops staff add append-only, audited notes that customers never see', async () => {
    const { b, booking } = await ticketedBus(16);
    const ref = booking.reference;

    expect((await exec.post(`/api/admin/bookings/${ref}/notes`).send({ body: ' ' })).status).toBe(400);
    const added = await exec.post(`/api/admin/bookings/${ref}/notes`).send({ body: 'Customer asked to move the seat; operator says the bus is full.' });
    expect(added.status).toBe(201);
    expect(added.body.note).toMatchObject({ staffName: 'BOOKING_EXECUTIVE', body: expect.stringContaining('seat') });

    // Permission-controlled: agency managers can view bookings but not annotate them.
    expect((await agencyMgr.get(`/api/admin/bookings/${ref}`)).status).toBe(200);
    expect((await agencyMgr.post(`/api/admin/bookings/${ref}/notes`).send({ body: 'Should not be saved' })).status).toBe(403);
    expect((await supportAgent.post(`/api/admin/bookings/${ref}/notes`).send({ body: 'Called the customer back.' })).status).toBe(201);

    const detail = (await manager.get(`/api/admin/bookings/${ref}`)).body;
    expect(detail.notes.map((n: { body: string }) => n.body)).toEqual(['Customer asked to move the seat; operator says the bus is full.', 'Called the customer back.']);
    const noteEvents = (detail.timeline as TimelineEvent[]).filter((e) => e.kind === 'note');
    expect(noteEvents.map((e) => e.actor)).toEqual(['BOOKING_EXECUTIVE', 'CUSTOMER_SUPPORT']);

    const [log] = await h.db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'admin.booking.note'), eq(schema.auditLogs.entityId, detail.internal.id)));
    expect(log.metadata).toMatchObject({ noteId: added.body.note.id, actorName: 'BOOKING_EXECUTIVE' });

    // The customer's own view of the booking has no trace of them.
    const mine = await b.get(`/api/bookings/${ref}`);
    expect(JSON.stringify(mine.body)).not.toContain('operator says the bus is full');
  });
});

describe('booking timeline', () => {
  it('merges status, payments, messages, notes and support in time order', async () => {
    const { b, booking } = await ticketedBus(18);
    const t = await b.post('/api/support/tickets', { category: 'TICKET', subject: 'Where do I board?', message: 'Which bus park?', bookingReference: booking.reference });
    expect(t.status).toBe(201);
    await exec.post(`/api/admin/bookings/${booking.reference}/notes`).send({ body: 'Sent boarding details by phone.' });
    await waitFor(async () => (await exec.get(`/api/admin/bookings/${booking.reference}`)).body.timeline as TimelineEvent[], (tl) => tl.some((e) => e.kind === 'message'));

    const tl = (await exec.get(`/api/admin/bookings/${booking.reference}`)).body.timeline as TimelineEvent[];
    expect(new Set(tl.map((e) => e.kind))).toEqual(new Set(['status', 'payment', 'message', 'note', 'support']));
    expect(tl.map((e) => e.at)).toEqual([...tl.map((e) => e.at)].sort());
    expect(tl.find((e) => e.kind === 'status' && e.status === 'TICKETED')).toBeTruthy();
    const support = tl.filter((e) => e.kind === 'support');
    // The opening message is folded into "opened": one line, linked to the request.
    expect(support).toHaveLength(1);
    expect(support[0]).toMatchObject({ ref: t.body.ticket.reference, title: expect.stringContaining('Where do I board?') });
  });
});

describe('cancellation queue', () => {
  it('lists requests across products, soonest departure first, and resolves a bus request with the operator wording', async () => {
    // This operator cancels through support, so the customer's request waits for Operations.
    const supplier = h.ctx.buses.get('mock-bus') as unknown as { capabilities: { cancellation: boolean } };
    supplier.capabilities.cancellation = false;
    try {
      const later = await ticketedBus(20);
      const sooner = await ticketedBus(8);
      for (const x of [later, sooner]) {
        const c = await x.b.post(`/api/bookings/${x.booking.reference}/cancel`, { reason: 'Plans changed' });
        expect(c.body.booking.status).toBe('CANCELLATION_REQUESTED');
      }

      const q = await exec.get('/api/admin/cancellations');
      expect(q.status).toBe(200);
      const refs = (q.body.cancellations as CancellationQueueRow[]).map((r) => r.booking.reference);
      expect(refs.indexOf(sooner.booking.reference)).toBeLessThan(refs.indexOf(later.booking.reference));
      const row = (q.body.cancellations as CancellationQueueRow[]).find((r) => r.booking.reference === sooner.booking.reference)!;
      expect(row).toMatchObject({ status: 'REQUESTED', reason: 'Plans changed', requestedBy: 'customer', booking: { productType: 'BUS', provider: 'mock-bus' }, travel: { carrier: sooner.trip.operatorName } });
      expect(row.hoursToDeparture).toBeGreaterThan(24 * 7);
      expect(q.body.counts.REQUESTED).toBeGreaterThanOrEqual(2);
      expect((await exec.get('/api/admin/cancellations?product=FLIGHT')).body.cancellations.map((r: CancellationQueueRow) => r.booking.reference)).not.toContain(sooner.booking.reference);

      // Resolving needs booking.cancellation.resolve.
      const ref = sooner.booking.reference;
      expect((await supportAgent.post(`/api/admin/bookings/${ref}/cancellation`).send({ approve: true, note: 'Operator ref OP-1' })).status).toBe(403);
      const res = await manager.post(`/api/admin/bookings/${ref}/cancellation`).send({ approve: true, note: 'Operator ref OP-1, 10% charge', refundAmount: 500 });
      expect(res.status).toBe(200);
      expect(res.body.booking).toMatchObject({ status: 'REFUND_PENDING', refund: { status: 'REQUESTED', amount: 500 } });
      expect(res.body.booking.bus.seats.every((s: { status: string }) => s.status === 'CANCELLED')).toBe(true);

      const detail = (await manager.get(`/api/admin/bookings/${ref}`)).body;
      expect(detail.history.some((x: { reason: string | null }) => x.reason?.startsWith('Cancelled with the operator'))).toBe(true);
      const tl = detail.timeline as TimelineEvent[];
      expect(tl.find((e) => e.title === 'Cancellation approved')).toMatchObject({ actor: 'OPERATIONS_MANAGER', detail: 'Operator ref OP-1, 10% charge' });
      expect(tl.some((e) => e.kind === 'refund')).toBe(true);
      const [log] = await h.db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'admin.cancellation.resolve'), eq(schema.auditLogs.entityId, detail.internal.id)));
      expect(log.metadata).toMatchObject({ approve: true, product: 'BUS', refundAmount: 500 });

      const open = (await exec.get('/api/admin/cancellations')).body.cancellations.map((r: CancellationQueueRow) => r.booking.reference);
      expect(open).not.toContain(ref);
      const approved = (await exec.get('/api/admin/cancellations?status=APPROVED')).body.cancellations as CancellationQueueRow[];
      expect(approved.find((r) => r.booking.reference === ref)).toMatchObject({ resolvedByName: 'OPERATIONS_MANAGER', resolutionNote: 'Operator ref OP-1, 10% charge' });

      // The dashboard counts what is still open.
      expect((await manager.get('/api/admin/dashboard')).body.totals.openCancellations).toBeGreaterThanOrEqual(1);
    } finally {
      supplier.capabilities.cancellation = true;
    }
  });
});

describe('RBAC upgrade', () => {
  it('grants a newly released permission to already-seeded system roles once, and a later removal sticks', async () => {
    const [role] = await h.db.select().from(schema.roles).where(eq(schema.roles.code, 'BOOKING_EXECUTIVE'));
    const grants = async () => (await h.db.select().from(schema.rolePermissions).where(and(eq(schema.rolePermissions.roleId, role.id), eq(schema.rolePermissions.permission, 'booking.note.add')))).length;

    // Simulate an install from before 3.1: the permission doesn't exist yet.
    await h.db.delete(schema.rolePermissions).where(eq(schema.rolePermissions.permission, 'booking.note.add'));
    await h.db.delete(schema.permissions).where(eq(schema.permissions.code, 'booking.note.add'));
    await syncRbac(h.db);
    expect(await grants()).toBe(1);

    // An administrator takes it away; the next boot leaves it that way.
    await h.db.delete(schema.rolePermissions).where(and(eq(schema.rolePermissions.roleId, role.id), eq(schema.rolePermissions.permission, 'booking.note.add')));
    await syncRbac(h.db);
    expect(await grants()).toBe(0);
    // Put it back for any later test.
    await h.db.insert(schema.rolePermissions).values({ roleId: role.id, permission: 'booking.note.add' });
    await syncRbac(h.db);
  });
});
