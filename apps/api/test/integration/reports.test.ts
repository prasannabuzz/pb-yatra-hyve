import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BookingSummary, BusSeatLayout, BusTrip, SalesReport } from '@yatrahyve/shared';
import { schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { createAgency } from '../../src/modules/identity/agency.service';
import { addDays, nptToday } from '../../src/modules/reports/reports.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/** 3.2 Dashboard & reporting: one fact set, grouped by product, route, supplier, agency and period. */

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;
let ops: Awaited<ReturnType<typeof opsAgent>>;
let support: Awaited<ReturnType<typeof opsAgent>>;
const refs: { flight: string; held: string; bus: string; busCancelled: string; agency: string } = { flight: '', held: '', bus: '', busCancelled: '', agency: '' };
let agencyCode = '';

function browser() {
  const a = supertest.agent(h.app);
  return {
    get: (u: string) => a.get(u),
    post: (u: string, b: object = {}) => a.post(u).set(H).send(b),
    async pay(ref: string) {
      const init = await a.post(`/api/bookings/${ref}/payments`).set(H).send({ gateway: 'dev' });
      const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
      const sim = await a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
      await a.get(sim.headers.location);
      return waitFor(async () => (await a.get(`/api/bookings/${ref}`)).body.booking as BookingSummary, (b) => b?.status === 'TICKETED');
    },
  };
}
const contact = () => ({ name: 'Sita Rai', email: `sita.${randomUUID().slice(0, 6)}@example.com`, phone: '9841000002' });

async function flight(b: ReturnType<typeof browser>) {
  const s = await b.post('/api/flights/search', { origin: 'KTM', destination: 'PKR', departureDate: futureDate(21), tripType: 'ONE_WAY', adults: 1, children: 0 });
  const r = await b
    .post('/api/bookings', { outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Sita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' }], contact: contact() })
    .set('Idempotency-Key', randomUUID());
  expect(r.status).toBe(201);
  return r.body.booking.reference as string;
}

async function bus(b: ReturnType<typeof browser>) {
  const s = await b.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(15)}`);
  const trip = s.body.trips[0] as BusTrip;
  const layout = (await b.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
  const seat = layout.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const r = await b
    .post('/api/bus/bookings', {
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints.at(-1)!.id,
      passengers: [{ seatNumber: seat.number, title: 'Ms', firstName: 'Sita', lastName: 'Rai', gender: 'FEMALE', age: 30 }],
      contact: contact(),
    })
    .set('Idempotency-Key', randomUUID());
  expect(r.status).toBe(201);
  return r.body.booking.reference as string;
}

const report = async (qs = '') => {
  const r = await ops.get(`/api/admin/reports${qs}`);
  expect(r.status).toBe(200);
  return r.body as SalesReport;
};
const bookingRow = async (ref: string) => (await h.db.select().from(schema.bookings).where(eq(schema.bookings.reference, ref)))[0];

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'ops.reports@yatrahyve.test', 'OPERATIONS_MANAGER');
  support = await opsAgent(h.app, h.db, 'support.reports@yatrahyve.test', 'CUSTOMER_SUPPORT');
  MockBusSupplier.reset();
  const b = browser();

  refs.flight = await flight(b);
  await b.pay(refs.flight);
  refs.held = await flight(b); // never paid
  refs.agency = await flight(b);
  await b.pay(refs.agency);
  refs.bus = await bus(b);
  await b.pay(refs.bus);
  refs.busCancelled = await bus(b);
  await b.pay(refs.busCancelled);
  const c = await b.post(`/api/bookings/${refs.busCancelled}/cancel`, { reason: 'Plans changed' });
  expect(c.body.booking.status).toBe('REFUND_PENDING');

  // The agency booking flow is Step 5: mark one ticketed flight as an agency's sale directly.
  const staff = await insertStaff(h.db, 'agency.reports@yatrahyve.test', 'AGENCY_MANAGER', 'staff-password-123');
  const agency = await createAgency({ legalName: 'Annapurna Treks Pvt Ltd', email: 'ops@annapurna.test' }, staff.id);
  agencyCode = agency.code;
  await h.db.update(schema.bookings).set({ channel: 'B2B', agencyId: agency.id, agencyCommissionTotal: 100 }).where(eq(schema.bookings.reference, refs.agency));
});
afterAll(async () => h.close());
beforeEach(() => MockBusSupplier.reset());

describe('sales report', () => {
  it('adds up GBV, net revenue and commissions from the bookings themselves', async () => {
    const r = await report('?days=7');
    const sold = await Promise.all([refs.flight, refs.agency, refs.bus, refs.busCancelled].map(bookingRow));
    const sum = (f: (b: (typeof sold)[number]) => number) => Math.round(sold.reduce((s, b) => s + f(b), 0) * 100) / 100;
    const supplierCommission = sum((b) => (b.fareBreakdown as { commission?: number; count?: number }[]).reduce((s, x) => s + (x.commission ?? 0) * (x.count ?? 1), 0));

    expect(r.totals).toMatchObject({
      bookings: 5,
      paid: 4,
      sold: 4,
      passengers: 4,
      gbv: sum((b) => b.totalAmount),
      supplierCost: sum((b) => b.netFareTotal),
      netRevenue: sum((b) => b.markupTotal + b.serviceFeeTotal - b.discountTotal - b.agencyCommissionTotal),
      agencyCommission: 100,
      supplierCommission,
      cancellations: 1,
      cancellationsApproved: 1,
      refunds: 1,
      refundsPaid: 0,
      conversion: 0.8,
      cancellationRate: 0.25,
    });
    const [refund] = await h.db.select().from(schema.refunds).where(eq(schema.refunds.bookingId, sold[3].id));
    expect(r.totals.refundAmount).toBe(refund.amount);
    expect(r.totals.refundRate).toBeCloseTo(refund.amount / r.totals.gbv, 3);
    expect(r.totals.collected).toBe(r.payments.reduce((s, p) => s + p.amount, 0));

    // Every grouping covers the same bookings.
    for (const rows of [r.products, r.channels, r.routes]) expect(rows.reduce((s, x) => s + x.bookings, 0)).toBe(5);
    expect(r.series.reduce((s, x) => s + x.gbv, 0)).toBeCloseTo(r.totals.gbv, 2);
  });

  it('breaks sales down by product, route, channel, agency and supplier', async () => {
    const r = await report('?days=7');
    expect(r.products.map((p) => [p.key, p.bookings, p.sold, p.cancellations])).toEqual(
      expect.arrayContaining([
        ['FLIGHT', 3, 2, 0],
        ['BUS', 2, 2, 1],
      ]),
    );
    expect(r.products.find((p) => p.key === 'BUS')!.cancellationRate).toBe(0.5);
    expect(r.routes.find((x) => x.key === 'BUS:KTM–PKR')).toMatchObject({ productType: 'BUS', label: expect.stringContaining('→'), sold: 2 });
    expect(r.routes.find((x) => x.key === 'FLIGHT:KTM–PKR')).toMatchObject({ productType: 'FLIGHT', bookings: 3 });
    expect(r.channels.find((c) => c.key === 'B2B')).toMatchObject({ bookings: 1, agencyCommission: 100 });
    expect(r.agencies).toEqual([expect.objectContaining({ agencyCode, label: 'Annapurna Treks Pvt Ltd', sold: 1, agencyCommission: 100 })]);

    const air = r.suppliers.find((s) => s.provider === 'buddha-air')!;
    const road = r.suppliers.find((s) => s.provider === 'mock-bus')!;
    expect(air).toMatchObject({ productType: 'FLIGHT', bookings: 3, paid: 2, sold: 2, ticketingSuccessRate: 1, holdSuccessRate: 1 });
    expect(road).toMatchObject({ productType: 'BUS', bookings: 2, sold: 2, ticketingSuccessRate: 1, cancellations: 1 });
    expect(road.apiCalls).toBeGreaterThanOrEqual(4); // hold + confirm per booking, + cancel (3.1 logging)
    expect(road.apiSuccessRate).toBe(1);
    expect(air.medianIssueSeconds).not.toBeNull();

    // Conversion: flights from logged searches, buses have no search log.
    expect(r.funnel.find((f) => f.product === 'FLIGHT')).toMatchObject({ bookings: 3, paid: 2, sold: 2, searches: expect.any(Number) });
    expect(r.funnel.find((f) => f.product === 'FLIGHT')!.searches).toBeGreaterThanOrEqual(3);
    expect(r.funnel.find((f) => f.product === 'BUS')).toMatchObject({ searches: null, bookings: 2 });
    expect(r.cancellationReasons).toEqual([{ reason: 'Plans changed', count: 1 }]);
  });

  it('filters by product and channel, and compares with the previous period', async () => {
    expect((await report('?days=7&product=BUS')).totals).toMatchObject({ bookings: 2, sold: 2 });
    expect((await report('?days=7&channel=B2B')).totals).toMatchObject({ bookings: 1, agencyCommission: 100 });

    // A window after today is empty; its previous period is the week up to today.
    const today = nptToday();
    const ahead = await report(`?from=${addDays(today, 1)}&to=${addDays(today, 7)}`);
    expect(ahead.totals.bookings).toBe(0);
    expect(ahead.totals.conversion).toBeNull();
    expect(ahead.previous.bookings).toBe(5);
  });

  it('groups by day, week or month', async () => {
    const today = nptToday();
    const wk = await report(`?from=${addDays(today, -59)}&to=${today}`);
    expect(wk.period).toMatchObject({ days: 60, granularity: 'week' });
    expect(wk.series.every((x) => new Date(`${x.bucket}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
    expect(wk.series.at(-1)!.bookings).toBe(5);
    const mo = await report(`?days=90&granularity=month`);
    expect(mo.series.every((x) => x.bucket.endsWith('-01'))).toBe(true);
    expect(mo.series.reduce((s, x) => s + x.bookings, 0)).toBe(5);
    expect((await report('?days=7&granularity=day')).series).toHaveLength(7);
  });

  it('validates the window', async () => {
    const today = nptToday();
    expect((await ops.get(`/api/admin/reports?from=${today}&to=${addDays(today, -1)}`)).status).toBe(400);
    expect((await ops.get(`/api/admin/reports?from=${addDays(today, -400)}&to=${today}`)).status).toBe(400);
    expect((await ops.get(`/api/admin/reports?days=7&from=${today}`)).status).toBe(400);
    expect((await ops.get('/api/admin/reports?from=2026-13-01')).status).toBe(400);
    expect((await ops.get('/api/admin/reports?granularity=year')).status).toBe(400);
  });
});

describe('CSV export', () => {
  it('downloads a report table and audits the export', async () => {
    const r = await ops.get('/api/admin/reports/export?view=products&days=7');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toMatch(/attachment; filename="yatrahyve-products-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = r.text.trim().split('\r\n');
    expect(lines[0]).toMatch(/^product,bookings,paid,sold,passengers,gbv,/);
    expect(lines.slice(1).map((l) => l.split(',')[0]).sort()).toEqual(['BUS', 'FLIGHT']);

    const agencies = await ops.get('/api/admin/reports/export?view=agencies&days=7');
    expect(agencies.text).toContain('Annapurna Treks Pvt Ltd');
    for (const view of ['series', 'routes', 'suppliers', 'channels', 'funnel', 'payments']) expect((await ops.get(`/api/admin/reports/export?view=${view}&days=7`)).status).toBe(200);
    expect((await ops.get('/api/admin/reports/export?view=everything')).status).toBe(400);

    const logs = await h.db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'admin.report.export'), eq(schema.auditLogs.entityId, 'products')));
    expect(logs[0].metadata).toMatchObject({ granularity: 'day', product: null, actorName: 'OPERATIONS_MANAGER' });
  });
});

describe('access and dashboard', () => {
  it('needs report.view for reports, exports and the dashboard performance block', async () => {
    expect((await support.get('/api/admin/reports')).status).toBe(403);
    expect((await support.get('/api/admin/reports/export?view=products')).status).toBe(403);
    const d = await support.get('/api/admin/dashboard');
    expect(d.status).toBe(200);
    expect(d.body.performance).toBeNull();
  });

  it('shows GBV, revenue, commissions, products, suppliers and refunds on the dashboard', async () => {
    const d = (await ops.get('/api/admin/dashboard')).body;
    const r = await report('?days=30');
    expect(d.performance.month).toMatchObject({ gbv: r.totals.gbv, netRevenue: r.totals.netRevenue, agencyCommission: 100, sold: 4 });
    expect(d.performance.day.bookings).toBe(5);
    expect(d.performance.week.gbv).toBe(r.totals.gbv);
    expect(d.performance.monthly).toHaveLength(30);
    expect(d.performance.products.map((p: { key: string }) => p.key).sort()).toEqual(['BUS', 'FLIGHT']);
    expect(d.performance.suppliers.map((s: { provider: string }) => s.provider).sort()).toEqual(['buddha-air', 'mock-bus']);
    expect(d.performance.pendingRefunds).toMatchObject({ count: 1 });
    expect(d.totals.openCancellations).toBe(0);
    expect(d.bookingsDaily.at(-1)).toMatchObject({ count: 5 });
  });
});
