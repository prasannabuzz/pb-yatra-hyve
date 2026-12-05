import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgencyDashboard, AgencyReport, AgencyStaffList, BusTrip, PricedOffer } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { setStaffActive, setStaffRole } from '../../src/modules/b2b/agency-staff.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff } from '../support/staff';

/**
 * 5.7 — The agency's dashboard and reports (by product, route, staff member and sub-agent, with CSV), its staff
 * accounts, and isolation: no agency, staff member or sub-agent sees data outside its scope.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(24);
const PASSWORD = `pw-${randomUUID()}`;
const MARKUP = 500;
const COMMISSION = 400;
const today = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);

type Agent = ReturnType<typeof supertest.agent>;
let h: Harness;
let staffId: string;
let approverId: string;
let agencyId: string;
let otherId: string;
let admin: Agent;
let booker: Agent;
let accountant: Agent;
let other: Agent;
let subId: string;
let subAdmin: Agent;
const refs: { flight: string; bus: string; other: string; sub: string } = { flight: '', bus: '', other: '', sub: '' };

async function signIn(email: string, password = PASSWORD) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return a;
}
const login = (email: string, password: string) => supertest.agent(h.app).post('/api/b2b/auth/login').set(H).send({ email, password });
async function approvedAgency(name: string, email: string) {
  const a = await createAgency({ legalName: name, email, phone: '014000000' }, staffId);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staffId, 'KYC');
  const t = await requestTopup({ agencyId: a.id, amount: 100_000, method: 'BANK_TRANSFER', bankReference: `R-${randomUUID().slice(0, 8)}`, depositedAt: null, note: null, by: { staffId } });
  await decideTopup(t.id, true, approverId, 'received');
  return a.id;
}

async function flight(agent: Agent, tag: string) {
  const s = await agent.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const offer = s.body.outbound[0] as PricedOffer;
  const r = await agent
    .post('/api/b2b/flights/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({
      outboundOfferId: offer.offerId,
      passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Sita', lastName: 'Thapa', gender: 'FEMALE', nationality: 'NP' }],
      contact: { name: 'Sita Thapa', email: `rep-${tag}@example.com`, phone: '9841000077' },
    });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { ref: r.body.booking.reference as string, total: offer.totalAmount };
}
async function payAndTicket(agent: Agent, ref: string) {
  const pay = await agent.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
  expect(pay.status, JSON.stringify(pay.body)).toBe(200);
  await waitFor(async () => (await agent.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (x) => x === 'TICKETED');
  const [bk] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
  await waitFor(() => db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${bk.id}:ticketed`)), (j) => j.length === 1);
}
async function bus(agent: Agent) {
  const s = await agent.get(`/api/b2b/bus/search?origin=KTM&destination=PKR&date=${DEP}`);
  const trip = s.body.trips[0] as BusTrip;
  const seats = (await agent.get(`/api/b2b/bus/trips/${trip.tripId}/seats`)).body.seats as { number: string; status: string; womenOnly: boolean }[];
  const seat = seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const r = await agent
    .post('/api/b2b/bus/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints.at(-1)!.id,
      passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Ram', lastName: 'Shrestha', gender: 'MALE', age: 34 }],
      contact: { name: 'Ram Shrestha', email: 'rep-bus@example.com', phone: '9841000078' },
    });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.booking.reference as string;
}

beforeAll(async () => {
  h = await createHarness();
  MockBusSupplier.reset();
  staffId = (await insertStaff(h.db, 'rep-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD)).id;
  approverId = (await insertStaff(h.db, 'rep-fin@x.test', 'FINANCE_MANAGER', PASSWORD)).id;
  await db().insert(schema.pricingRules).values(
    (['FLIGHT', 'BUS'] as const).flatMap((productType) => [
      { name: `B2B markup ${productType}`, kind: 'MARKUP', calc: 'FIXED', value: MARKUP, productType, channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
      { name: `B2B commission ${productType}`, kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: COMMISSION, productType, channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
    ]),
  );
  agencyId = await approvedAgency('Annapurna Treks Pvt Ltd', 'owner@annapurna-rep.test');
  await createAgencyUser({ agencyId, email: 'owner@annapurna-rep.test', fullName: 'Asha Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId, email: 'booker@annapurna-rep.test', fullName: 'Bikash Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  await createAgencyUser({ agencyId, email: 'accounts@annapurna-rep.test', fullName: 'Chandra Accounts', password: PASSWORD, roleCodes: ['AGENCY_ACCOUNTANT'] });
  otherId = await approvedAgency('Lumbini Tours Pvt Ltd', 'owner@lumbini-rep.test');
  await createAgencyUser({ agencyId: otherId, email: 'owner@lumbini-rep.test', fullName: 'Lumbini Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  admin = await signIn('owner@annapurna-rep.test');
  booker = await signIn('booker@annapurna-rep.test');
  accountant = await signIn('accounts@annapurna-rep.test');
  other = await signIn('owner@lumbini-rep.test');

  // The agency: a ticketed flight by the booker, a bus by the admin, and an unpaid flight. Another agency books too.
  const f = await flight(booker, 'a');
  refs.flight = f.ref;
  await payAndTicket(booker, f.ref);
  refs.bus = await bus(admin);
  await payAndTicket(admin, refs.bus);
  await flight(booker, 'unpaid');
  refs.other = (await flight(other, 'o')).ref;
  await payAndTicket(other, refs.other);

  // A sub-agent with a 25% share, funded by the parent, that tickets one flight.
  const c = await admin
    .post('/api/b2b/subagents')
    .set(H)
    .send({ legalName: 'Fewa Travels Pvt Ltd', tradeName: 'Fewa Travels', email: 'office@fewa-rep.test', city: 'Pokhara', user: { fullName: 'Fewa Owner', email: 'owner@fewa-rep.test' }, commissionSharePercent: 25 });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  subId = c.body.subAgent.id;
  subAdmin = await signIn('owner@fewa-rep.test', c.body.temporaryPassword);
  expect((await admin.post(`/api/b2b/subagents/${subId}/transfers`).set(H).send({ direction: 'ALLOCATE', amount: 20_000 })).status).toBe(201);
  refs.sub = (await flight(subAdmin, 'sub')).ref;
  await payAndTicket(subAdmin, refs.sub);
});
afterAll(async () => h.close());

describe('dashboard', () => {
  it('shows bookings today, this month and in the period, where they stand, sales, commission, refunds, wallet and recent transactions', async () => {
    const r = await admin.get('/api/b2b/dashboard');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = r.body as AgencyDashboard;
    expect(d.period).toMatchObject({ from: `${today().slice(0, 7)}-01`, to: today(), granularity: 'day' });
    expect(d.showMoney).toBe(true);
    // Three bookings of its own (not the other agency's, not the sub-agent's), two ticketed.
    expect(d.today).toMatchObject({ bookings: 3, ticketed: 2, commission: 2 * COMMISSION });
    expect(d.month).toMatchObject({ bookings: 3, ticketed: 2 });
    expect(d.totals).toMatchObject({ bookings: 3, ticketed: 2, passengers: 2, commission: 2 * COMMISSION, cancellations: 0 });
    expect(d.totals.sales).toBeGreaterThan(0);
    expect(d.stages).toEqual({ pending: 1, ticketed: 2, attention: 0, cancelled: 0, lapsed: 0 });
    expect(d.refunds.map((x) => x.status)).toEqual(['REQUESTED', 'PENDING', 'PROCESSED', 'REJECTED']);
    expect(d.products.map((p) => [p.key, p.bookings, p.ticketed])).toEqual(expect.arrayContaining([['FLIGHT', 2, 1], ['BUS', 1, 1]]));
    expect(d.series.find((s) => s.bucket === today())).toMatchObject({ bookings: 3, ticketed: 2 });
    expect(d.series.reduce((s, x) => s + x.bookings, 0)).toBe(3);
    expect(d.hasSubAgents).toBe(true);
    // Wallet: 100k − two bookings − 20k to the sub-agent + two commissions + the sub-agent's share.
    expect(d.wallet).toMatchObject({ agencyId, creditLimit: 0 });
    expect(d.recentTransactions!.map((t) => t.kind)).toEqual(expect.arrayContaining(['WALLET_BOOKING_DEBIT', 'WALLET_TRANSFER', 'COMMISSION_SHARE', 'BOOKING_TICKETED']));
    expect(d.recentTransactions!.length).toBeLessThanOrEqual(8);
    // YatraHyve's own figures never reach an agency.
    for (const k of ['netRevenue', 'supplierCost', 'gbv', 'margin', 'supplierCommission']) expect(JSON.stringify(d)).not.toContain(`"${k}"`);
  });

  it('filters by date, compares with the period before, and exports CSV', async () => {
    const past = await admin.get('/api/b2b/dashboard?from=2026-01-01&to=2026-01-31');
    expect(past.status).toBe(200);
    expect((past.body as AgencyDashboard).totals.bookings).toBe(0);
    expect((past.body as AgencyDashboard).series).toHaveLength(31);
    expect((await admin.get('/api/b2b/dashboard?from=2026-02-01&to=2026-01-01')).status).toBe(400);
    expect((await admin.get('/api/b2b/dashboard?from=2024-01-01&to=2026-01-01')).status).toBe(400);
    expect((await admin.get('/api/b2b/dashboard?from=2025-12-01&to=2026-11-30')).body.period.granularity).toBe('month');

    const csv = await admin.get(`/api/b2b/dashboard?format=csv&from=${today()}&to=${today()}`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename="dashboard-AG\d+-/);
    const lines = csv.text.trim().split(/\r?\n/);
    expect(lines[0]).toMatch(/^Day,Bookings,Ticketed,Passengers\/seats,Sales \(NPR\),Commission \(NPR\)/);
    expect(lines[1]).toMatch(new RegExp(`^${today()},3,2,2,`));
    expect(lines.at(-1)).toMatch(/^Total,3,2,2,/);
    const [log] = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'b2b.report.export'));
    expect(log).toMatchObject({ entityId: agencyId });
  });

  it('a booking agent sees counts but no money and no wallet; reports and staff are not theirs', async () => {
    const d = (await booker.get('/api/b2b/dashboard')).body as AgencyDashboard;
    expect(d).toMatchObject({ showMoney: false, wallet: null, recentTransactions: null });
    expect(d.totals).toMatchObject({ bookings: 3, ticketed: 2, sales: 0, commission: 0, markup: 0 });
    expect(d.series.every((s) => s.sales === 0 && s.commission === 0)).toBe(true);
    expect((await booker.get('/api/b2b/dashboard?format=csv')).text.split(/\r?\n/)[0]).toBe('Day,Bookings,Ticketed,Passengers/seats,Cancellations,Refunds');
    expect((await booker.get('/api/b2b/reports')).status).toBe(403);
    expect((await booker.get('/api/b2b/staff')).status).toBe(403);
    // The accountant sees money and the wallet.
    const a = (await accountant.get('/api/b2b/dashboard')).body as AgencyDashboard;
    expect(a.showMoney).toBe(true);
    expect(a.wallet).not.toBeNull();
  });
});

describe('reports', () => {
  it('by product, route and staff member, with totals that agree with the dashboard', async () => {
    const dash = (await admin.get('/api/b2b/dashboard')).body as AgencyDashboard;
    const product = (await accountant.get('/api/b2b/reports?by=product')).body as AgencyReport;
    expect(product.totals).toEqual(dash.totals);
    expect(product.rows.map((r) => r.label).sort()).toEqual(['Bus', 'Flight']);

    const route = (await admin.get('/api/b2b/reports?by=route')).body as AgencyReport;
    expect(route.rows.length).toBe(2);
    expect(route.rows.some((r) => r.label.endsWith('· Flight') && r.bookings === 2)).toBe(true);
    expect(route.totals).toEqual(dash.totals);

    const staff = (await admin.get('/api/b2b/reports?by=staff')).body as AgencyReport;
    expect(Object.fromEntries(staff.rows.map((r) => [r.label, [r.bookings, r.ticketed]]))).toEqual({ 'Bikash Booker': [2, 1], 'Asha Owner': [1, 1] });

    expect((await admin.get('/api/b2b/reports?by=nonsense')).status).toBe(400);
    const csv = await admin.get('/api/b2b/reports?by=staff&format=csv');
    expect(csv.text.split(/\r?\n/)[0]).toBe('Staff member,Bookings,Ticketed,Passengers/seats,Sales (NPR),Commission (NPR),Your markup (NPR),Cancellations,Refunds,Refund amount (NPR)');
    expect(csv.text).toMatch(/\r\nTotal,3,2,/);
  });

  it('by sub-agent: their bookings and your share; a sub-agent has none of its own and never sees its parent’s', async () => {
    const r = (await admin.get('/api/b2b/reports?by=subagent')).body as AgencyReport;
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ key: subId, label: expect.stringMatching(/^Fewa Travels \(AG\d+\)$/), bookings: 1, ticketed: 1, commission: COMMISSION, parentShare: COMMISSION / 4 });
    expect((await admin.get('/api/b2b/reports?by=subagent&format=csv')).text.split(/\r?\n/)[0]).toMatch(/,Your share \(NPR\)$/);

    // The sub-agent's own reports are its own bookings only.
    const own = (await subAdmin.get('/api/b2b/reports?by=product')).body as AgencyReport;
    expect(own.totals).toMatchObject({ bookings: 1, ticketed: 1, commission: COMMISSION });
    expect((await subAdmin.get('/api/b2b/reports?by=subagent')).body.rows).toEqual([]);
    const subDash = (await subAdmin.get('/api/b2b/dashboard')).body as AgencyDashboard;
    expect(subDash.totals.bookings).toBe(1);
    expect(subDash.hasSubAgents).toBe(false);
  });
});

describe('staff', () => {
  let newId = '';
  let newPassword = '';

  it('the admin adds a staff member with a role and a temporary password shown once', async () => {
    const list = (await admin.get('/api/b2b/staff')).body as AgencyStaffList;
    expect(list.staff.map((s) => [s.email, s.you])).toEqual(
      expect.arrayContaining([
        ['owner@annapurna-rep.test', true],
        ['booker@annapurna-rep.test', false],
      ]),
    );
    expect(list.roles.map((r) => r.code)).toEqual(['AGENCY_ADMIN', 'AGENCY_BOOKER', 'AGENCY_ACCOUNTANT']);
    expect(list.staff.every((s) => !('passwordHash' in s))).toBe(true);

    expect((await admin.post('/api/b2b/staff').set(H).send({ fullName: 'X', email: 'nope', role: 'AGENCY_BOOKER' })).status).toBe(400);
    expect((await admin.post('/api/b2b/staff').set(H).send({ fullName: 'Super', email: 'super@annapurna-rep.test', role: 'SUPER_ADMIN' })).status).toBe(400);
    expect((await admin.post('/api/b2b/staff').set(H).send({ fullName: 'Dup', email: 'booker@annapurna-rep.test', role: 'AGENCY_BOOKER' })).status).toBe(409);

    const r = await admin.post('/api/b2b/staff').set(H).send({ fullName: 'Dawa Sherpa', email: 'Dawa@Annapurna-rep.test', phone: '9841000099', role: 'AGENCY_BOOKER' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.member).toMatchObject({ fullName: 'Dawa Sherpa', email: 'dawa@annapurna-rep.test', isActive: true, you: false, roles: [{ code: 'AGENCY_BOOKER' }] });
    newId = r.body.member.id;
    newPassword = r.body.temporaryPassword;
    expect(newPassword).toMatch(/^[\w-]{16}$/);
    expect((await login('dawa@annapurna-rep.test', newPassword)).status).toBe(200);
    expect((await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'b2b.staff.create'))).map((a) => a.entityId)).toContain(newId);
  });

  it('changes roles (applied straight away), disables and re-enables, and issues a new password', async () => {
    const dawa = await signIn('dawa@annapurna-rep.test', newPassword);
    expect((await dawa.get('/api/b2b/wallet')).status).toBe(403);
    const role = await admin.put(`/api/b2b/staff/${newId}/role`).set(H).send({ role: 'AGENCY_ACCOUNTANT' });
    expect(role.status, JSON.stringify(role.body)).toBe(200);
    expect(role.body.member.roles).toEqual([{ code: 'AGENCY_ACCOUNTANT', name: expect.any(String) }]);
    expect((await dawa.get('/api/b2b/wallet')).status).toBe(200); // same session, new permissions
    expect((await dawa.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 })).status).toBe(403);

    expect((await admin.post(`/api/b2b/staff/${newId}/disable`).set(H)).body.member.isActive).toBe(false);
    expect((await dawa.get('/api/b2b/auth/me')).status).toBe(401); // signed out
    expect((await login('dawa@annapurna-rep.test', newPassword)).status).not.toBe(200);
    expect((await admin.post(`/api/b2b/staff/${newId}/reset-password`).set(H)).status).toBe(409); // enable first
    expect((await admin.post(`/api/b2b/staff/${newId}/enable`).set(H)).body.member.isActive).toBe(true);

    const reset = await admin.post(`/api/b2b/staff/${newId}/reset-password`).set(H);
    expect(reset.status).toBe(200);
    expect(reset.body.temporaryPassword).not.toBe(newPassword);
    expect((await login('dawa@annapurna-rep.test', newPassword)).status).not.toBe(200);
    expect((await login('dawa@annapurna-rep.test', reset.body.temporaryPassword)).status).toBe(200);
    const actions = (await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, newId))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['b2b.staff.role', 'b2b.staff.disable', 'b2b.staff.enable', 'b2b.staff.password_reset']));
  });

  it('keeps an active Agency Admin and never lets you change your own access', async () => {
    const list = (await admin.get('/api/b2b/staff')).body.staff as { id: string; you: boolean; email: string }[];
    const me = list.find((s) => s.you)!;
    const bookerId = list.find((s) => s.email === 'booker@annapurna-rep.test')!.id;
    expect((await admin.post(`/api/b2b/staff/${me.id}/disable`).set(H)).status).toBe(400);
    expect((await admin.put(`/api/b2b/staff/${me.id}/role`).set(H).send({ role: 'AGENCY_BOOKER' })).status).toBe(400);
    // Asha is the only active Agency Admin. Whoever else may manage staff (today only admins can; a custom role
    // could), she can't be disabled or demoted.
    await expect(setStaffActive(agencyId, bookerId, me.id, false)).rejects.toThrow(/at least one active Agency Admin/);
    await expect(setStaffRole(agencyId, bookerId, me.id, 'AGENCY_BOOKER')).rejects.toThrow(/at least one active Agency Admin/);
    // With a second admin, the other one can be demoted.
    expect((await admin.put(`/api/b2b/staff/${newId}/role`).set(H).send({ role: 'AGENCY_ADMIN' })).status).toBe(200);
    expect((await setStaffRole(agencyId, bookerId, me.id, 'AGENCY_ADMIN')).member.roles[0].code).toBe('AGENCY_ADMIN');
    expect((await admin.put(`/api/b2b/staff/${newId}/role`).set(H).send({ role: 'AGENCY_BOOKER' })).status).toBe(200);
    // Another agency's staff member is "not found".
    const lumbini = (await other.get('/api/b2b/staff')).body.staff[0].id;
    expect((await admin.post(`/api/b2b/staff/${lumbini}/disable`).set(H)).status).toBe(404);
    expect((await admin.put(`/api/b2b/staff/${lumbini}/role`).set(H).send({ role: 'AGENCY_BOOKER' })).status).toBe(404);
  });

  it('a sub-agent manages its own staff, never its parent’s, and the parent can take that away', async () => {
    const mine = (await subAdmin.get('/api/b2b/staff')).body as AgencyStaffList;
    expect(mine.staff.map((s) => s.email)).toEqual(['owner@fewa-rep.test']);
    const add = await subAdmin.post('/api/b2b/staff').set(H).send({ fullName: 'Fewa Booker', email: 'booker@fewa-rep.test', role: 'AGENCY_BOOKER' });
    expect(add.status).toBe(201);
    const parentBooker = (await admin.get('/api/b2b/staff')).body.staff.find((s: { email: string }) => s.email === 'booker@annapurna-rep.test');
    expect((await subAdmin.post(`/api/b2b/staff/${parentBooker.id}/disable`).set(H)).status).toBe(404);
    expect((await admin.post(`/api/b2b/staff/${add.body.member.id}/disable`).set(H)).status).toBe(404);

    const settings = (await admin.get(`/api/b2b/subagents/${subId}`)).body.settings.allowedPermissions as string[];
    expect(settings).toContain('b2b.users.manage');
    expect((await admin.put(`/api/b2b/subagents/${subId}/settings`).set(H).send({ allowedPermissions: settings.filter((p) => p !== 'b2b.users.manage') })).status).toBe(200);
    expect((await subAdmin.get('/api/b2b/staff')).status).toBe(403);
  });
});

describe('isolation', () => {
  it('no agency sees another’s bookings, figures, wallet, customers, invoices, staff or sub-agents', async () => {
    const otherBookings = (await other.get('/api/b2b/bookings')).body.items.map((b: { reference: string }) => b.reference);
    expect(otherBookings).toEqual([refs.other]);
    for (const ref of [refs.flight, refs.bus, refs.sub]) {
      for (const path of ['', '/eticket.pdf', '/cancellation', '/payment-methods']) expect((await other.get(`/api/b2b/bookings/${ref}${path}`)).status, `${ref}${path}`).toBe(404);
    }
    expect((await other.get('/api/b2b/dashboard')).body.totals.bookings).toBe(1);
    expect((await other.get('/api/b2b/reports?by=staff')).body.rows.map((r: { label: string }) => r.label)).toEqual(['Lumbini Owner']);
    expect((await other.get('/api/b2b/reports?by=subagent')).body.rows).toEqual([]);
    expect((await other.get(`/api/b2b/subagents/${subId}`)).status).toBe(404);
    expect((await other.get(`/api/b2b/subagents/${subId}/bookings`)).status).toBe(404);
    expect((await other.get('/api/b2b/staff')).body.staff.map((s: { email: string }) => s.email)).toEqual(['owner@lumbini-rep.test']);
    const invoices = (await other.get('/api/b2b/invoices')).body;
    expect(JSON.stringify(invoices)).not.toContain(refs.flight);
    const statement = (await other.get('/api/b2b/wallet/statement')).body;
    expect(JSON.stringify(statement)).not.toMatch(new RegExp(`${refs.flight}|${refs.bus}|${refs.sub}`));
  });

  it('a sub-agent sees only its own bookings; its parent sees them read-only through Sub-agents', async () => {
    expect((await subAdmin.get('/api/b2b/bookings')).body.items.map((b: { reference: string }) => b.reference)).toEqual([refs.sub]);
    for (const ref of [refs.flight, refs.bus]) expect((await subAdmin.get(`/api/b2b/bookings/${ref}`)).status).toBe(404);
    expect((await subAdmin.get(`/api/b2b/subagents/${agencyId}`)).status).toBe(404);
    // The parent's own booking list doesn't mix in the sub-agent's; Sub-agents shows them, without changing them.
    expect((await admin.get('/api/b2b/bookings')).body.items.map((b: { reference: string }) => b.reference)).not.toContain(refs.sub);
    expect((await admin.get(`/api/b2b/bookings/${refs.sub}`)).status).toBe(404);
    expect((await admin.post(`/api/b2b/bookings/${refs.sub}/cancel`).set(H).send({ reason: 'x' })).status).toBe(404);
    expect((await admin.get(`/api/b2b/subagents/${subId}/bookings`)).body.items.map((b: { reference: string }) => b.reference)).toEqual([refs.sub]);
  });

  it('each staff member only reaches what their role allows', async () => {
    const checks: [Agent, string, string, number][] = [
      [booker, 'GET', '/api/b2b/wallet', 403],
      [booker, 'GET', '/api/b2b/commissions', 403],
      [booker, 'GET', '/api/b2b/subagents', 403],
      [booker, 'GET', '/api/b2b/invoices', 403],
      [accountant, 'POST', '/api/b2b/flights/search', 403],
      [accountant, 'GET', '/api/b2b/customers', 403],
      [accountant, 'GET', '/api/b2b/staff', 403],
      [accountant, 'POST', '/api/b2b/subagents', 403],
      [accountant, 'GET', '/api/b2b/reports', 200],
      [booker, 'GET', '/api/b2b/bookings', 200],
    ];
    for (const [a, method, url, status] of checks) {
      const r = method === 'GET' ? await a.get(url) : await a.post(url).set(H).send({});
      expect(r.status, `${method} ${url}`).toBe(status);
    }
    // Signed out, nothing.
    for (const url of ['/api/b2b/dashboard', '/api/b2b/reports', '/api/b2b/staff']) expect((await supertest(h.app).get(url)).status).toBe(401);
  });
});
