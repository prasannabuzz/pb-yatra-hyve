import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingSummary, SupplierManagementView } from '@yatrahyve/shared';
import { schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

/** 3.4 Supplier management: profile and verification, contacts, agreements, settlement and route availability. */

let h: Harness;
let mgr: Awaited<ReturnType<typeof opsAgent>>;
let ops: Awaited<ReturnType<typeof opsAgent>>;

beforeAll(async () => {
  h = await createHarness();
  mgr = await opsAgent(h.app, h.db, 'suppliers.sm34@yatrahyve.test', 'SUPPLIER_MANAGER');
  ops = await opsAgent(h.app, h.db, 'ops.sm34@yatrahyve.test', 'OPERATIONS_MANAGER');
});
afterAll(async () => h.close());
beforeEach(() => MockBusSupplier.reset());

const mgmt = (r: { body: { management: SupplierManagementView } }) => r.body.management;
const auditRows = (action: string) => h.db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, action), eq(schema.auditLogs.entityType, 'supplier')));
const flightSearch = (o = 'KTM', d = 'PKR', days = 20) => h.post('/api/flights/search').send({ origin: o, destination: d, departureDate: futureDate(days), tripType: 'ONE_WAY', adults: 1, children: 0 });

async function ticketedFlight(email = `sm.${randomUUID().slice(0, 6)}@example.com`) {
  const s = await flightSearch();
  const c = await h
    .post('/api/bookings')
    .set('Idempotency-Key', randomUUID())
    .send({
      outboundOfferId: s.body.outbound[0].offerId,
      passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Gopal', lastName: 'Rai', gender: 'MALE', nationality: 'NP' }],
      contact: { name: 'Gopal Rai', email, phone: '9851000001' },
    });
  const ref = c.body.booking.reference as string;
  const init = await h.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await h.agent.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await h.get(sim.headers.location);
  return waitFor(async () => (await h.get(`/api/bookings/${ref}`)).body.booking as BookingSummary, (b) => b?.status === 'TICKETED');
}

describe('profile and verification', () => {
  it('edits the profile, needs the legal details to verify, and is view-only for Operations', async () => {
    const empty = mgmt(await ops.get('/api/admin/suppliers/buddha-air/management'));
    expect(empty.profile).toMatchObject({ legalName: null, country: 'NP', verification: { status: 'PENDING', byName: null } });
    expect((await ops.patch('/api/admin/suppliers/buddha-air/profile').send({ legalName: 'Buddha Air Pvt Ltd' })).status).toBe(403);

    // Verifying without the legal details is refused.
    const early = await mgr.post('/api/admin/suppliers/buddha-air/verification').send({ status: 'VERIFIED' });
    expect(early.status).toBe(400);
    expect(early.body.error.message).toMatch(/legal name/);

    expect((await mgr.patch('/api/admin/suppliers/buddha-air/profile').send({ taxNumber: '12345' })).status).toBe(400);
    expect((await mgr.patch('/api/admin/suppliers/buddha-air/profile').send({ website: 'http://buddhaair.com' })).status).toBe(400);
    expect((await mgr.patch('/api/admin/suppliers/buddha-air/profile').send({})).status).toBe(400);
    const p = await mgr.patch('/api/admin/suppliers/buddha-air/profile').send({ legalName: 'Buddha Air Pvt Ltd', taxNumber: '300045678', address: 'Jawalakhel, Lalitpur', website: 'https://www.buddhaair.com', country: 'np' });
    expect(p.status).toBe(200);
    expect(mgmt(p).profile).toMatchObject({ legalName: 'Buddha Air Pvt Ltd', taxNumber: '300045678', country: 'NP', updatedByName: 'SUPPLIER_MANAGER' });

    const v = await mgr.post('/api/admin/suppliers/buddha-air/verification').send({ status: 'VERIFIED', note: 'Company registration and PAN certificate checked' });
    expect(v.status).toBe(200);
    expect(mgmt(v).profile.verification).toMatchObject({ status: 'VERIFIED', note: 'Company registration and PAN certificate checked', byName: 'SUPPLIER_MANAGER', at: expect.any(String) });
    expect((await mgr.post('/api/admin/suppliers/buddha-air/verification').send({ status: 'VERIFIED' })).status).toBe(409);

    const [a] = await auditRows('supplier.verification');
    expect(a).toMatchObject({ entityId: 'buddha-air', metadata: expect.objectContaining({ from: 'PENDING', to: 'VERIFIED', disabled: false }) });
    const [pa] = await auditRows('supplier.profile.update');
    expect((pa.metadata as { fields: string[] }).fields).toEqual(expect.arrayContaining(['legalName', 'taxNumber']));

    // The supplier list carries the summary.
    const list = await ops.get('/api/admin/suppliers');
    expect(list.body.management['buddha-air']).toMatchObject({ verification: 'VERIFIED', legalName: 'Buddha Air Pvt Ltd' });
  });

  it('suspending switches the supplier off and keeps it off until the suspension is lifted', async () => {
    const s = await mgr.post('/api/admin/suppliers/mock-bus/verification').send({ status: 'SUSPENDED' });
    expect(s.status).toBe(400); // needs a reason
    const ok = await mgr.post('/api/admin/suppliers/mock-bus/verification').send({ status: 'SUSPENDED', note: 'Operator licence under review' });
    expect(ok.status).toBe(200);
    const sup = (await mgr.get('/api/admin/suppliers')).body.suppliers.find((x: { code: string }) => x.code === 'mock-bus');
    expect(sup.enabled).toBe(false);
    expect((await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(10)}`)).status).toBe(503);

    const on = await mgr.patch('/api/admin/suppliers/mock-bus').send({ enabled: true });
    expect(on.status).toBe(409);
    expect(on.body.error.message).toMatch(/suspended/);

    // Lifting the suspension leaves it off; switching it on is a separate step. Test inventory needs no verification.
    expect((await mgr.post('/api/admin/suppliers/mock-bus/verification').send({ status: 'PENDING', note: 'Licence renewed' })).status).toBe(200);
    expect((await mgr.get('/api/admin/suppliers')).body.suppliers.find((x: { code: string }) => x.code === 'mock-bus').enabled).toBe(false);
    expect((await mgr.patch('/api/admin/suppliers/mock-bus').send({ enabled: true })).status).toBe(200);
    expect((await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(10)}`)).status).toBe(200);
    const [a] = (await auditRows('supplier.verification')).filter((x) => (x.metadata as { to: string }).to === 'SUSPENDED');
    expect(a.metadata).toMatchObject({ disabled: true, note: 'Operator licence under review' });
  });
});

describe('live suppliers need verifying', () => {
  it("won't switch on a production supplier until it's verified", async () => {
    // The test adapters are stubs; make Buddha Air report live mode for this check. Each reload builds a
    // fresh adapter, so the spy is set after every call that reloads.
    const live = () => vi.spyOn(h.ctx.airlines.get('buddha-air'), 'mode').mockReturnValue('production');
    await mgr.patch('/api/admin/suppliers/buddha-air/profile').send({ legalName: 'Buddha Air Pvt Ltd', registrationNumber: '1234/053/054' });
    const st = mgmt(await mgr.get('/api/admin/suppliers/buddha-air/management')).profile.verification.status;
    if (st !== 'PENDING') await mgr.post('/api/admin/suppliers/buddha-air/verification').send({ status: 'PENDING', note: 'Re-check documents' });
    expect((await mgr.patch('/api/admin/suppliers/buddha-air').send({ enabled: false })).status).toBe(200);
    live();
    const refused = await mgr.patch('/api/admin/suppliers/buddha-air').send({ enabled: true });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/Verify Buddha Air/);
    await mgr.post('/api/admin/suppliers/buddha-air/verification').send({ status: 'VERIFIED', note: 'Documents checked' });
    live();
    expect((await mgr.patch('/api/admin/suppliers/buddha-air').send({ enabled: true })).status).toBe(200);
    vi.restoreAllMocks();
  });
});

describe('contacts', () => {
  it('adds, edits and removes contacts with one primary, and keeps their details out of the audit log', async () => {
    expect((await mgr.post('/api/admin/suppliers/buddha-air/contacts').send({ name: 'No Way', role: 'FINANCE' })).status).toBe(400);
    expect((await mgr.post('/api/admin/suppliers/buddha-air/contacts').send({ name: 'Bad', role: 'CEO', email: 'x@y.com' })).status).toBe(400);
    const a = await mgr.post('/api/admin/suppliers/buddha-air/contacts').send({ name: 'Anil Shakya', role: 'ACCOUNT_MANAGER', email: 'Anil@BuddhaAir.example', phone: '+977 1 5521015', isPrimary: true });
    expect(a.status).toBe(201);
    const b = await mgr.post('/api/admin/suppliers/buddha-air/contacts').send({ name: 'Reservations desk', role: 'OPERATIONS', phone: '01-5542494', isPrimary: true });
    const contacts = mgmt(b).contacts;
    expect(contacts.filter((c) => c.isPrimary).map((c) => c.name)).toEqual(['Reservations desk']);
    expect(contacts.find((c) => c.name === 'Anil Shakya')).toMatchObject({ email: 'anil@buddhaair.example', isPrimary: false });

    const anil = contacts.find((c) => c.name === 'Anil Shakya')!;
    const e = await mgr.patch(`/api/admin/suppliers/buddha-air/contacts/${anil.id}`).send({ role: 'FINANCE', isPrimary: true });
    expect(mgmt(e).contacts.filter((c) => c.isPrimary).map((c) => c.name)).toEqual(['Anil Shakya']);
    expect((await mgr.patch(`/api/admin/suppliers/buddha-air/contacts/${anil.id}`).send({ email: null, phone: null })).status).toBe(400);
    // A contact can't be reached through another supplier.
    expect((await mgr.del(`/api/admin/suppliers/mock-bus/contacts/${anil.id}`)).status).toBe(404);
    const d = await mgr.del(`/api/admin/suppliers/buddha-air/contacts/${anil.id}`);
    expect(mgmt(d).contacts.map((c) => c.name)).toEqual(['Reservations desk']);

    const rows = [...(await auditRows('supplier.contact.add')), ...(await auditRows('supplier.contact.update'))];
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(rows.map((r) => r.metadata))).not.toMatch(/buddhaair|5521015|5542494/i);
  });
});

describe('commission agreements', () => {
  it('records agreements and flags pricing rules that pass on more than agreed', async () => {
    const [rule] = await h.db
      .insert(schema.pricingRules)
      .values({ name: 'Buddha Air commission passed on (adult)', kind: 'SUPPLIER_COMMISSION', calc: 'FIXED', value: 150, productType: 'FLIGHT', supplierCode: 'buddha-air', paxType: 'ADULT', status: 'ACTIVE', publishedAt: new Date() })
      .returning();
    try {
      expect((await mgr.post('/api/admin/suppliers/buddha-air/agreements').send({ reference: 'BA/2026/14', calc: 'PERCENT', value: 140, validFrom: '2026-01-01' })).status).toBe(400);
      expect((await mgr.post('/api/admin/suppliers/buddha-air/agreements').send({ reference: 'BA/2026/14', calc: 'FIXED', value: 120, validFrom: '2026-06-01', validTo: '2026-01-01' })).status).toBe(400);
      expect((await mgr.post('/api/admin/suppliers/buddha-air/agreements').send({ reference: 'BA/2026/14', calc: 'FIXED', value: 120, capPerPax: 100, validFrom: '2026-01-01' })).status).toBe(400);

      const a = await mgr.post('/api/admin/suppliers/buddha-air/agreements').send({ reference: 'BA/2026/14', calc: 'FIXED', value: 120, paxType: 'ADULT', validFrom: '2026-01-01', notes: 'Domestic sectors' });
      expect(a.status).toBe(201);
      const pct = await mgr.post('/api/admin/suppliers/buddha-air/agreements').send({ reference: 'BA/2027/01', calc: 'PERCENT', value: 3, capPerPax: 140, validFrom: '2099-01-01' });
      const m = mgmt(pct);
      expect(m.commissionRules.map((r) => r.id)).toContain(rule.id);
      const active = m.agreements.find((x) => x.reference === 'BA/2026/14')!;
      expect(active).toMatchObject({ state: 'ACTIVE', calc: 'FIXED', value: 120, paxType: 'ADULT', createdByName: 'SUPPLIER_MANAGER' });
      expect(active.mismatches).toEqual([expect.objectContaining({ ruleId: rule.id, message: expect.stringMatching(/150.*120/) })]);
      // Future agreements aren't checked yet.
      expect(m.agreements.find((x) => x.reference === 'BA/2027/01')).toMatchObject({ state: 'UPCOMING', mismatches: [] });

      // Ending it: only the end date and notes can change.
      const ended = await mgr.patch(`/api/admin/suppliers/buddha-air/agreements/${active.id}`).send({ validTo: '2026-02-01' });
      expect(mgmt(ended).agreements.find((x) => x.id === active.id)).toMatchObject({ state: 'ENDED', mismatches: [] });
      expect((await mgr.patch(`/api/admin/suppliers/buddha-air/agreements/${active.id}`).send({ value: 200 })).status).toBe(400);
      expect((await mgr.patch(`/api/admin/suppliers/buddha-air/agreements/${active.id}`).send({ validTo: '2025-01-01' })).status).toBe(400);
      expect((await auditRows('supplier.agreement.add')).length).toBe(2);
    } finally {
      await h.db.update(schema.pricingRules).set({ status: 'RETIRED', retiredAt: new Date() }).where(eq(schema.pricingRules.id, rule.id));
    }
  });
});

describe('settlement', () => {
  it('stores the terms and shows what we owe from the ledger', async () => {
    const before = mgmt(await mgr.get('/api/admin/suppliers/buddha-air/management')).settlement;
    const b = await ticketedFlight();
    const [row] = await h.db.select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    await waitFor(async () => mgmt(await mgr.get('/api/admin/suppliers/buddha-air/management')).settlement, (s) => s.payable > before.payable);

    expect((await mgr.patch('/api/admin/suppliers/buddha-air/settlement').send({ model: 'BARTER' })).status).toBe(400);
    const r = await mgr.patch('/api/admin/suppliers/buddha-air/settlement').send({ model: 'CREDIT', cycle: 'FORTNIGHTLY', paymentTermsDays: 7, creditLimit: 500000, notes: 'BSP-style fortnightly statement', currency: 'NPR' });
    expect(r.status).toBe(200);
    const s = mgmt(r).settlement;
    expect(s.terms).toEqual({ model: 'CREDIT', cycle: 'FORTNIGHTLY', paymentTermsDays: 7, creditLimit: 500000, notes: 'BSP-style fortnightly statement', currency: 'NPR' });
    expect(s.payable).toBeCloseTo(before.payable + row.netFareTotal, 2);
    expect(s.issued30d).toBeGreaterThanOrEqual(row.netFareTotal);
    expect(s.creditUsed).toBeCloseTo(s.payable / 500000, 4);
    const [a] = await auditRows('supplier.settlement.update');
    expect(a.metadata).toMatchObject({ model: 'CREDIT', creditLimit: 500000 });
  });
});

describe('route availability', () => {
  it('pauses a bus route: search and booking skip it, other routes still sell, and resuming restores it', async () => {
    const date = futureDate(18);
    const before = await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${date}`);
    expect(before.body.trips.length).toBeGreaterThan(0);
    const tripId = before.body.trips[0].tripId as string;

    expect((await mgr.post('/api/admin/suppliers/mock-bus/route-pauses').send({ origin: 'KTM', destination: 'KTM', reason: 'Testing it' })).status).toBe(400);
    expect((await mgr.post('/api/admin/suppliers/mock-bus/route-pauses').send({ origin: 'KTM', destination: 'PKR', reason: 'no' })).status).toBe(400);
    expect((await ops.post('/api/admin/suppliers/mock-bus/route-pauses').send({ origin: 'KTM', destination: 'PKR', reason: 'Landslide at Mugling' })).status).toBe(403);
    const p = await mgr.post('/api/admin/suppliers/mock-bus/route-pauses').send({ origin: 'ktm', destination: 'pkr', reason: 'Landslide at Mugling' });
    expect(p.status).toBe(201);
    const route = [...mgmt(p).availability.routes, ...mgmt(p).availability.otherPauses].find((r) => r.origin === 'KTM' && r.destination === 'PKR')!;
    expect(route).toMatchObject({ originName: 'Kathmandu', pause: { reason: 'Landslide at Mugling', byName: 'SUPPLIER_MANAGER' } });
    expect(mgmt(p).availability.source).toBe('supplier');
    expect((await mgr.post('/api/admin/suppliers/mock-bus/route-pauses').send({ origin: 'KTM', destination: 'PKR', reason: 'Landslide at Mugling' })).status).toBe(409);

    expect((await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${date}`)).body.trips).toEqual([]);
    // The other direction still sells.
    expect((await h.get(`/api/bus/search?origin=PKR&destination=KTM&date=${date}`)).body.trips.length).toBeGreaterThan(0);
    // A trip found before the pause can't be booked.
    const layout = (await h.get(`/api/bus/trips/${tripId}/seats`)).body;
    const trip = before.body.trips[0];
    const seat = layout.seats.find((x: { status: string; womenOnly: boolean }) => x.status === 'AVAILABLE' && !x.womenOnly);
    const book = await h
      .post('/api/bus/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({
        tripId,
        boardingPointId: trip.boardingPoints[0].id,
        droppingPointId: trip.droppingPoints.at(-1).id,
        passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Hari', lastName: 'Bista', gender: 'MALE', age: 40 }],
        contact: { name: 'Hari Bista', email: 'hari.pause@example.com', phone: '9841000001' },
      });
    expect(book.status).toBe(503);
    expect(book.body.error.message).toMatch(/not selling this route/);

    const resumed = await mgr.del(`/api/admin/suppliers/mock-bus/route-pauses/${route.pause!.id}`);
    expect(resumed.status).toBe(200);
    expect((await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${date}`)).body.trips.length).toBeGreaterThan(0);
    expect((await mgr.del(`/api/admin/suppliers/mock-bus/route-pauses/${route.pause!.id}`)).status).toBe(404);
    expect((await auditRows('supplier.route.pause'))[0].metadata).toMatchObject({ origin: 'KTM', destination: 'PKR', reason: 'Landslide at Mugling' });
    expect((await auditRows('supplier.route.resume')).length).toBe(1);
  });

  it('pauses a flight route for the airline and lists the routes it has sold', async () => {
    await ticketedFlight();
    const p = await mgr.post('/api/admin/suppliers/buddha-air/route-pauses').send({ origin: 'KTM', destination: 'PKR', reason: 'Runway works at Pokhara' });
    const m = mgmt(p);
    expect(m.availability.source).toBe('bookings');
    expect(m.availability.routes.find((r) => r.origin === 'KTM' && r.destination === 'PKR')).toMatchObject({ bookings30d: expect.any(Number), pause: expect.objectContaining({ reason: 'Runway works at Pokhara' }) });
    const s = await flightSearch();
    expect(s.body.outbound ?? []).toEqual([]);
    // A return trip needs both directions open.
    const rt = await h.post('/api/flights/search').send({ origin: 'PKR', destination: 'KTM', departureDate: futureDate(20), returnDate: futureDate(24), tripType: 'ROUND_TRIP', adults: 1, children: 0 });
    expect(rt.body.outbound ?? []).toEqual([]);
    expect((await flightSearch('PKR', 'KTM')).body.outbound.length).toBeGreaterThan(0);
    const id = m.availability.routes.find((r) => r.origin === 'KTM' && r.destination === 'PKR')!.pause!.id;
    await mgr.del(`/api/admin/suppliers/buddha-air/route-pauses/${id}`);
    expect((await flightSearch()).body.outbound.length).toBeGreaterThan(0);
  });
});
