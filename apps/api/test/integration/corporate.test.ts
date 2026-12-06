import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CorporateInvoiceView, CorporateReport, EmployeeView, PricedOffer, TravelPolicyView, TripView } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { issueDueCorporateInvoices, previousPeriod } from '../../src/modules/corporate/corporate-billing.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 7.7 — Corporate travel: a company account in YatraHyve Business (direct or managed by an agency), employees with
 * encrypted documents, travel policies, departments, cost centres, out-of-policy trips through an approval chain
 * (pay blocked until approved, declined bookings cancelled), reports and the monthly invoice.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(10);
const PASSWORD = `pw-${randomUUID()}`;

type Agent = ReturnType<typeof supertest.agent>;
type Ops = Awaited<ReturnType<typeof opsAgent>>;
let h: Harness;
let ops: Ops;
let staffId: string;
let companyId: string;
let agencyId: string;
let admin: Agent; // company Agency Admin (travel manager)
let booker: Agent; // company booker
let approver1: Agent;
let approver2: Agent;
let agencyAdmin: Agent;
const ids = { approver1: '', approver2: '', booker: '', admin: '' };
const emp: Record<string, EmployeeView> = {};
let policy: TravelPolicyView;
let strict: TravelPolicyView;
let sales: { id: string };
let it_: { id: string };
let ccSales: string;
let ccIt: string;

async function signIn(email: string, password = PASSWORD) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return a;
}
async function fund(id: string) {
  const t = await requestTopup({ agencyId: id, amount: 200_000, method: 'BANK_TRANSFER', bankReference: `R-${randomUUID().slice(0, 8)}`, depositedAt: null, note: null, by: { staffId } });
  await decideTopup(t.id, true, (await insertStaff(h.db, `fin-${randomUUID().slice(0, 6)}@x.test`, 'FINANCE_MANAGER', PASSWORD)).id, 'received');
}
async function approved(name: string, email: string, accountType?: 'AGENCY' | 'CORPORATE') {
  const a = await createAgency({ legalName: name, email, phone: '014000000', accountType }, staffId);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staffId, 'KYC');
  await fund(a.id);
  return a.id;
}

async function flightOffer(agent: Agent) {
  const s = await agent.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return s.body.outbound[0] as PricedOffer;
}
const NAMES = ['Sita', 'Gita', 'Mina', 'Rita', 'Tika', 'Nima', 'Puja', 'Asha', 'Kopila', 'Sarita', 'Bimala', 'Laxmi'];
let nameIdx = 0;
function bookFlight(agent: Agent, offer: PricedOffer, trip: unknown) {
  // A different passenger each time: the same person can't hold two bookings on one flight.
  const first = NAMES[nameIdx++ % NAMES.length];
  return agent
    .post('/api/b2b/flights/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({
      outboundOfferId: offer.offerId,
      passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: first, lastName: 'Sharma', gender: 'FEMALE', nationality: 'NP' }],
      contact: { name: `${first} Sharma`, email: 'sita@annapurna-corp.test', phone: '9841000077' },
      ...(trip === undefined ? {} : { trip }),
    });
}
async function payAndTicket(agent: Agent, ref: string) {
  const pay = await agent.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
  expect(pay.status, JSON.stringify(pay.body)).toBe(200);
  await waitFor(async () => (await agent.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (x) => x === 'TICKETED');
}

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'corp-ops@x.test', 'AGENCY_MANAGER');
  staffId = (await insertStaff(h.db, 'corp-staff@x.test', 'OPERATIONS_MANAGER', PASSWORD)).id;
  companyId = await approved('Annapurna Hydro Pvt Ltd', 'finance@annapurna-corp.test', 'CORPORATE');
  ids.admin = (await createAgencyUser({ agencyId: companyId, email: 'travel@annapurna-corp.test', fullName: 'Tara Travel Manager', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] })).id;
  ids.booker = (await createAgencyUser({ agencyId: companyId, email: 'booker@annapurna-corp.test', fullName: 'Bina Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] })).id;
  ids.approver1 = (await createAgencyUser({ agencyId: companyId, email: 'head@annapurna-corp.test', fullName: 'Hari Head of Sales', password: PASSWORD, roleCodes: ['TRAVEL_APPROVER'] })).id;
  ids.approver2 = (await createAgencyUser({ agencyId: companyId, email: 'cfo@annapurna-corp.test', fullName: 'Chandra CFO', password: PASSWORD, roleCodes: ['TRAVEL_APPROVER'] })).id;
  agencyId = await approved('Everest Holidays Pvt Ltd', 'owner@everest-corp.test');
  await createAgencyUser({ agencyId, email: 'owner@everest-corp.test', fullName: 'Everest Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  admin = await signIn('travel@annapurna-corp.test');
  booker = await signIn('booker@annapurna-corp.test');
  approver1 = await signIn('head@annapurna-corp.test');
  approver2 = await signIn('cfo@annapurna-corp.test');
  agencyAdmin = await signIn('owner@everest-corp.test');
});
afterAll(async () => h.close());

describe('the company account type', () => {
  it('gives a company the corporate permissions and none of an agency’s own (customers, markups, sub-agents, API, storefront)', async () => {
    const me = (await admin.get('/api/b2b/auth/me')).body.user;
    expect(me.agency.accountType).toBe('CORPORATE');
    expect(me.permissions).toEqual(expect.arrayContaining(['b2b.corporate.manage', 'b2b.trip.approve', 'b2b.booking.create', 'b2b.wallet.view']));
    for (const p of ['b2b.customer.manage', 'b2b.markup.manage', 'b2b.subagent.manage', 'b2b.api.manage', 'b2b.storefront.manage']) expect(me.permissions).not.toContain(p);
    const ag = (await agencyAdmin.get('/api/b2b/auth/me')).body.user;
    expect(ag.agency.accountType).toBe('AGENCY');
    expect(ag.permissions).toContain('b2b.subagent.manage');
    expect(ag.permissions).not.toContain('b2b.corporate.manage');
    expect(ag.permissions).not.toContain('b2b.trip.approve');
    const ap = (await approver1.get('/api/b2b/auth/me')).body.user;
    expect(ap.permissions.sort()).toEqual(['b2b.access', 'b2b.booking.view', 'b2b.report.view', 'b2b.trip.approve']);
  });

  it('keeps corporate pages from travel agencies and agency pages from companies', async () => {
    expect((await agencyAdmin.get('/api/b2b/corporate/overview')).status).toBe(404);
    expect((await admin.get('/api/b2b/customers')).status).toBe(403);
    expect((await admin.post('/api/b2b/subagents').set(H).send({ legalName: 'X Pvt Ltd', email: 'x@x.test', user: { fullName: 'X', email: 'x2@x.test' } })).status).toBe(403);
    // Travel Approver is a company role.
    expect((await agencyAdmin.post('/api/b2b/staff').set(H).send({ fullName: 'Ap', email: 'ap@everest-corp.test', role: 'TRAVEL_APPROVER' })).status).toBe(400);
    const staff = (await admin.get('/api/b2b/staff')).body;
    expect(staff.roles.map((r: { code: string }) => r.code)).toContain('TRAVEL_APPROVER');
    expect((await agencyAdmin.get('/api/b2b/staff')).body.roles.map((r: { code: string }) => r.code)).not.toContain('TRAVEL_APPROVER');
  });

  it('lets Operations create a company and filter the list by account type', async () => {
    const c = await ops.post('/api/admin/agencies').send({ legalName: 'Gorkha Cement Pvt Ltd', email: 'accounts@gorkha-corp.test', accountType: 'CORPORATE' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body.agency.accountType).toBe('CORPORATE');
    const list = await ops.get('/api/admin/agencies?type=CORPORATE');
    expect(list.body.agencies.map((a: { legalName: string }) => a.legalName)).toEqual(expect.arrayContaining(['Gorkha Cement Pvt Ltd', 'Annapurna Hydro Pvt Ltd']));
    expect(list.body.agencies.every((a: { accountType: string }) => a.accountType === 'CORPORATE')).toBe(true);
    expect((await ops.post('/api/admin/agencies').send({ legalName: 'Bad', email: 'b@b.test', accountType: 'OTHER' })).status).toBe(400);
  });

  it('lets a travel agency manage a company as its sub-account, which can’t have sub-agents of its own', async () => {
    const c = await agencyAdmin
      .post('/api/b2b/subagents')
      .set(H)
      .send({ legalName: 'Himal Bank Ltd', tradeName: 'Himal Bank', email: 'travel@himalbank-corp.test', accountType: 'CORPORATE', user: { fullName: 'Himal Travel Desk', email: 'desk@himalbank-corp.test' } });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const [a] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, c.body.subAgent.id));
    expect(a).toMatchObject({ accountType: 'CORPORATE', parentAgencyId: agencyId, status: 'APPROVED' });
    const desk = await signIn('desk@himalbank-corp.test', c.body.temporaryPassword);
    const me = (await desk.get('/api/b2b/auth/me')).body.user;
    expect(me.permissions).toEqual(expect.arrayContaining(['b2b.corporate.manage', 'b2b.trip.approve']));
    expect(me.permissions).not.toContain('b2b.subagent.manage');
    expect((await desk.get('/api/b2b/corporate/overview')).status).toBe(200);
  });
});

describe('set-up', () => {
  it('makes travel policies, the first being the default', async () => {
    const p = await admin.post('/api/b2b/corporate/policies').set(H).send({
      name: 'Staff',
      description: 'Everyone',
      products: ['FLIGHT_DOMESTIC', 'BUS', 'HOTEL'],
      maxHotelStars: 3,
      priceCaps: { FLIGHT: 1_000_000 },
      minLeadDays: 3,
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    policy = p.body.policy;
    expect(policy).toMatchObject({ name: 'Staff', isDefault: true, products: ['FLIGHT_DOMESTIC', 'BUS', 'HOTEL'], maxHotelStars: 3, minLeadDays: 3 });
    const s = await admin.post('/api/b2b/corporate/policies').set(H).send({ name: 'Interns', products: ['BUS'], priceCaps: { FLIGHT: 100 }, minLeadDays: 30 });
    expect(s.status).toBe(201);
    expect((await admin.post('/api/b2b/corporate/policies').set(H).send({ name: 'Odd', products: ['BUS'], priceCaps: { FLIGHT_DOMESTIC: 5 } })).status).toBe(400); // caps only for known products
    strict = s.body.policy;
    expect(strict.isDefault).toBe(false);
    expect((await admin.post('/api/b2b/corporate/policies').set(H).send({ name: 'None', products: [] })).status).toBe(400);
    expect((await booker.post('/api/b2b/corporate/policies').set(H).send({ name: 'Mine', products: ['BUS'] })).status).toBe(403);
    expect((await admin.delete(`/api/b2b/corporate/policies/${policy.id}`).set(H)).status).toBe(409);
  });

  it('sets up departments with approvers, cost centres and the approval chain', async () => {
    expect((await admin.post('/api/b2b/corporate/departments').set(H).send({ name: 'Sales', approverId: ids.booker })).status).toBe(400); // the booker can't approve
    const d = await admin.post('/api/b2b/corporate/departments').set(H).send({ name: 'Sales', approverId: ids.approver1 });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    sales = d.body.department;
    expect(d.body.department.approver).toMatchObject({ id: ids.approver1, name: 'Hari Head of Sales' });
    expect((await admin.post('/api/b2b/corporate/departments').set(H).send({ name: 'sales' })).status).toBe(409);
    it_ = (await admin.post('/api/b2b/corporate/departments').set(H).send({ name: 'IT' })).body.department;
    ccSales = (await admin.post('/api/b2b/corporate/cost-centres').set(H).send({ code: 'cc-100', name: 'Sales field' })).body.costCentre.id;
    ccIt = (await admin.post('/api/b2b/corporate/cost-centres').set(H).send({ code: 'CC-200', name: 'IT projects' })).body.costCentre.id;
    expect((await admin.post('/api/b2b/corporate/cost-centres').set(H).send({ code: 'CC-100', name: 'Again' })).status).toBe(409);

    const s = await admin.put('/api/b2b/corporate/settings').set(H).send({
      purposes: ['Client meeting', 'Site visit', 'Training'],
      requirePurpose: true,
      requireCostCentre: true,
      defaultPolicyId: policy.id,
      approvalLevels: [[ids.approver1], [ids.approver2]],
      paymentTermsDays: 20,
    });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.settings.approvalLevels).toEqual([
      { level: 1, approvers: [{ id: ids.approver1, name: 'Hari Head of Sales' }] },
      { level: 2, approvers: [{ id: ids.approver2, name: 'Chandra CFO' }] },
    ]);
    const cand = (await admin.get('/api/b2b/corporate/settings')).body.approvers.map((u: { id: string }) => u.id);
    expect(cand).toEqual(expect.arrayContaining([ids.admin, ids.approver1, ids.approver2]));
    expect(cand).not.toContain(ids.booker);
  });

  it('keeps employees with their documents encrypted, shows only the last four, and audits a full view', async () => {
    const make = async (body: Record<string, unknown>) => {
      const r = await admin.post('/api/b2b/corporate/employees').set(H).send(body);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.employee as EmployeeView;
    };
    emp.sita = await make({ employeeCode: 'E-001', title: 'Ms', firstName: 'Sita', lastName: 'Sharma', gender: 'FEMALE', nationality: 'np', email: 'sita@annapurna-corp.test', departmentId: sales.id, costCentreId: ccSales, documentType: 'PASSPORT', documentNumber: 'PA 1234-5678', documentCountry: 'NP', documentExpiry: '2031-01-01' });
    emp.ram = await make({ employeeCode: 'E-002', title: 'Mr', firstName: 'Ram', lastName: 'Karki', gender: 'MALE', nationality: 'NP', departmentId: it_.id, costCentreId: ccIt });
    emp.intern = await make({ employeeCode: 'E-003', title: 'Ms', firstName: 'Gita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP', departmentId: sales.id, policyId: strict.id });
    expect(emp.sita).toMatchObject({ nationality: 'NP', department: { name: 'Sales' }, costCentre: { code: 'CC-100' }, policy: { id: policy.id, own: false }, document: { type: 'PASSPORT', last4: '5678' } });
    expect(emp.intern.policy).toMatchObject({ id: strict.id, own: true });
    expect((await admin.post('/api/b2b/corporate/employees').set(H).send({ employeeCode: 'E-001', title: 'Mr', firstName: 'X', lastName: 'Y', gender: 'MALE', nationality: 'NP' })).status).toBe(409);

    const [row] = await db().select().from(schema.corporateEmployees).where(eq(schema.corporateEmployees.id, emp.sita.id));
    expect(row.documentNumberEncrypted).toBeTruthy();
    expect(row.documentNumberEncrypted).not.toContain('PA12345678');
    expect(JSON.stringify((await admin.get('/api/b2b/corporate/employees')).body)).not.toContain('PA12345678');
    const rev = await admin.post(`/api/b2b/corporate/employees/${emp.sita.id}/document`).set(H);
    expect(rev.body.document).toEqual({ type: 'PASSPORT', number: 'PA12345678' });
    const [log] = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'b2b.corporate.employee.document_view'));
    expect(log).toMatchObject({ entityId: emp.sita.id });
    expect(JSON.stringify(log)).not.toContain('PA12345678');
    // Updating without the number keeps it; the booker can read employees but not change them.
    const u = await admin.put(`/api/b2b/corporate/employees/${emp.sita.id}`).set(H).send({ employeeCode: 'E-001', title: 'Ms', firstName: 'Sita', lastName: 'Sharma', gender: 'FEMALE', nationality: 'NP', departmentId: sales.id, costCentreId: ccSales, documentType: 'PASSPORT', documentCountry: 'NP', documentExpiry: '2031-01-01' });
    expect(u.body.employee.document.last4).toBe('5678');
    expect((await booker.get('/api/b2b/corporate/employees?q=sharma')).body.employees.map((e: EmployeeView) => e.id)).toEqual([emp.sita.id]);
    expect((await booker.post(`/api/b2b/corporate/employees/${emp.sita.id}/document`).set(H)).status).toBe(403);
    // Another company's or agency's users never see them.
    expect((await agencyAdmin.get(`/api/b2b/corporate/employees/${emp.sita.id}`)).status).toBe(404);
    // Employees without their own policy count towards the default one.
    const all = (await admin.get('/api/b2b/corporate/employees')).body.employees as EmployeeView[];
    const pols = (await admin.get('/api/b2b/corporate/policies')).body.policies as { id: string; employees: number }[];
    expect(pols.find((x) => x.id === policy.id)?.employees).toBe(all.filter((e) => !e.policy?.own).length);
    expect(pols.find((x) => x.id === strict.id)?.employees).toBe(1);
  });
});

describe('trips', () => {
  let inPolicy: string;
  let outRef: string;

  it('asks a company booking for its employees, cost centre and purpose, and refuses a trip from a travel agency', async () => {
    const offer = await flightOffer(booker);
    expect((await bookFlight(booker, offer, undefined)).status).toBe(400);
    const noPurpose = await bookFlight(booker, offer, { employeeIds: [emp.sita.id] });
    expect(noPurpose.status).toBe(400);
    expect(noPurpose.body.error.details).toMatchObject({ field: 'trip.purpose' });
    expect((await bookFlight(booker, offer, { employeeIds: [emp.sita.id], purpose: 'Holiday' })).status).toBe(400);
    expect((await bookFlight(booker, offer, { employeeIds: [randomUUID()], purpose: 'Training' })).status).toBe(400);
    const agencyOffer = await flightOffer(agencyAdmin);
    expect((await bookFlight(agencyAdmin, agencyOffer, { employeeIds: [emp.sita.id] })).status).toBe(400);
  });

  it('books an in-policy trip that is paid and issued as usual', async () => {
    const offer = await flightOffer(booker);
    const r = await bookFlight(booker, offer, { employeeIds: [emp.sita.id], purpose: 'Client meeting' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    inPolicy = r.body.booking.reference;
    const trip = r.body.trip as TripView;
    expect(trip).toMatchObject({ status: 'IN_POLICY', violations: [], purpose: 'Client meeting', costCentre: { code: 'CC-100' }, policy: { id: policy.id }, travelDate: DEP, bookedBy: 'Bina Booker' });
    expect(trip.employees).toEqual([{ id: emp.sita.id, name: 'Sita Sharma', department: 'Sales' }]);
    await payAndTicket(booker, inPolicy);
    expect((await admin.get(`/api/b2b/bookings/${inPolicy}`)).body.trip.status).toBe('IN_POLICY');
  });

  it('holds an out-of-policy trip until a reason is given and every level approves; payment waits', async () => {
    const offer = await flightOffer(booker);
    // The intern's policy has no flights, a NPR 100 cap and a 30-day lead time.
    const r = await bookFlight(booker, offer, { employeeIds: [emp.intern.id], purpose: 'Training', costCentreId: ccSales });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    outRef = r.body.booking.reference;
    const trip = r.body.trip as TripView;
    expect(trip.status).toBe('REASON_NEEDED');
    expect(trip.violations.map((v) => v.code).sort()).toEqual(['LEAD_TIME', 'PRICE_CAP', 'PRODUCT']);
    expect(trip.violations.find((v) => v.code === 'LEAD_TIME')!.message).toMatch(/Booked 10 days ahead; the policy asks for 30/);

    const blocked = await booker.post(`/api/b2b/bookings/${outRef}/pay`).set(H).send({ method: 'wallet' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details).toMatchObject({ tripStatus: 'REASON_NEEDED' });

    const reason = await booker.post(`/api/b2b/corporate/trips/${outRef}/reason`).set(H).send({ reason: 'Only training slot this quarter' });
    expect(reason.status, JSON.stringify(reason.body)).toBe(200);
    // Level 1 is the Sales department's approver.
    expect(reason.body.trip).toMatchObject({ status: 'PENDING', reason: 'Only training slot this quarter', awaiting: { level: 1, approvers: [{ id: ids.approver1 }] } });
    const mails = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.event, 'TRIP_APPROVAL_REQUESTED'));
    expect(mails.map((m) => m.recipient)).toEqual(['head@annapurna-corp.test']);
    expect(mails[0].payload).toMatchObject({ reference: outRef, travellers: 'Gita Rai', reason: 'Only training slot this quarter' });
    expect((await booker.post(`/api/b2b/bookings/${outRef}/pay`).set(H).send({ method: 'wallet' })).status).toBe(409);

    // Not at this level, not the booker's, and the booker can't approve at all.
    expect((await approver2.post(`/api/b2b/corporate/trips/${outRef}/decision`).set(H).send({ approved: true })).status).toBe(403);
    expect((await booker.post(`/api/b2b/corporate/trips/${outRef}/decision`).set(H).send({ approved: true })).status).toBe(403);
    expect((await approver1.get('/api/b2b/corporate/trips?awaiting=me')).body.trips.map((t: TripView) => t.reference)).toEqual([outRef]);
    expect((await approver2.get('/api/b2b/corporate/trips?awaiting=me')).body.trips).toEqual([]);

    const l1 = await approver1.post(`/api/b2b/corporate/trips/${outRef}/decision`).set(H).send({ approved: true, note: 'Fine by Sales' });
    expect(l1.status, JSON.stringify(l1.body)).toBe(200);
    expect(l1.body.trip).toMatchObject({ status: 'PENDING', awaiting: { level: 2, approvers: [{ id: ids.approver2 }] } });
    expect((await approver1.post(`/api/b2b/corporate/trips/${outRef}/decision`).set(H).send({ approved: true })).status).toBe(403);
    const l2 = await approver2.post(`/api/b2b/corporate/trips/${outRef}/decision`).set(H).send({ approved: true });
    expect(l2.body.trip).toMatchObject({ status: 'APPROVED', awaiting: null });
    expect(l2.body.trip.decisions.map((d: { level: number; by: string }) => [d.level, d.by])).toEqual([
      [1, 'Hari Head of Sales'],
      [2, 'Chandra CFO'],
    ]);
    const [told] = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.event, 'TRIP_APPROVED'));
    expect(told.recipient).toBe('booker@annapurna-corp.test');
    await payAndTicket(booker, outRef);
    expect((await approver1.post(`/api/b2b/corporate/trips/${outRef}/decision`).set(H).send({ approved: true })).status).toBe(409);
  });

  it('declines with a note, which cancels the unpaid booking', async () => {
    const offer = await flightOffer(admin);
    const r = await bookFlight(admin, offer, { employeeIds: [emp.intern.id, emp.ram.id], purpose: 'Site visit', reason: 'Urgent site issue' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference;
    // The admin booked it, so the admin can't approve it even though they could approve others.
    expect(r.body.trip.status).toBe('PENDING');
    expect((await admin.post(`/api/b2b/corporate/trips/${ref}/decision`).set(H).send({ approved: true })).status).toBe(403);
    expect((await approver1.post(`/api/b2b/corporate/trips/${ref}/decision`).set(H).send({ approved: false })).status).toBe(400);
    const d = await approver1.post(`/api/b2b/corporate/trips/${ref}/decision`).set(H).send({ approved: false, note: 'Take the bus' });
    expect(d.body.trip).toMatchObject({ status: 'DECLINED', awaiting: null });
    expect(['CANCELLED', 'EXPIRED']).toContain((await admin.get(`/api/b2b/bookings/${ref}`)).body.booking.status);
    const pay = await admin.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(pay.status).toBe(409);
    const [log] = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'b2b.corporate.trip.decline'));
    expect(log).toMatchObject({ actorId: ids.approver1 });
    const list = (await admin.get('/api/b2b/corporate/trips')).body;
    expect(list.counts).toMatchObject({ IN_POLICY: 1, APPROVED: 1, DECLINED: 1 });
  });

  it('reports trips by employee, department, cost centre and purpose, with CSV', async () => {
    const byEmp = (await admin.get('/api/b2b/corporate/reports?by=employee')).body.report as CorporateReport;
    expect(byEmp.totals).toMatchObject({ trips: 3, issued: 2, outOfPolicy: 2 });
    const sita = byEmp.rows.find((r) => r.name === 'Sita Sharma')!;
    expect(sita).toMatchObject({ trips: 1, issued: 1, outOfPolicy: 0 });
    expect(sita.spend).toBeGreaterThan(0);
    // The declined trip had two employees: each gets half.
    expect(byEmp.rows.find((r) => r.name === 'Ram Karki')).toMatchObject({ trips: 0.5, issued: 0, spend: 0, outOfPolicy: 0.5 });
    const byDep = (await admin.get('/api/b2b/corporate/reports?by=department')).body.report as CorporateReport;
    expect(byDep.rows.find((r) => r.name === 'Sales')).toMatchObject({ trips: 2.5, issued: 2 });
    const byCc = (await admin.get('/api/b2b/corporate/reports?by=costCentre')).body.report as CorporateReport;
    expect(byCc.rows.map((r) => r.name)).toEqual(expect.arrayContaining(['CC-100 · Sales field']));
    const byPurpose = (await admin.get('/api/b2b/corporate/reports?by=purpose')).body.report as CorporateReport;
    expect(byPurpose.rows.map((r) => r.name).sort()).toEqual(['Client meeting', 'Site visit', 'Training']);
    const csv = await admin.get('/api/b2b/corporate/reports?by=costCentre&format=csv');
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split(/\r?\n/)[0]).toBe('Cost centre,Trips,Issued,Spend (NPR),Out of policy');
    expect((await booker.get('/api/b2b/corporate/reports')).status).toBe(403);
    expect((await approver1.get('/api/b2b/corporate/reports')).status).toBe(200);
  });

  it('issues the monthly invoice once, with cost centres, PDF and CSV, by the scheduler or Operations', async () => {
    const period = previousPeriod();
    // The two issued trips are moved into last month, as if ticketed then.
    const bookings = await db().select({ id: schema.bookings.id }).from(schema.bookings).where(inArray(schema.bookings.reference, [inPolicy, outRef]));
    const when = new Date(`${period}-15T06:00:00Z`);
    await db()
      .update(schema.bookingStatusHistory)
      .set({ createdAt: when })
      .where(and(inArray(schema.bookingStatusHistory.bookingId, bookings.map((b) => b.id)), eq(schema.bookingStatusHistory.toStatus, 'TICKETED')));

    expect((await ops.post(`/api/admin/agencies/${companyId}/corporate/invoices`).send({ period: new Date().toISOString().slice(0, 7) })).status).toBe(400);
    expect((await ops.post(`/api/admin/agencies/${agencyId}/corporate/invoices`).send({ period })).status).toBe(404);

    const run = await issueDueCorporateInvoices();
    expect(run).toMatchObject({ period });
    // Only the company with trips last month; the agency's company client had none, so it gets no invoice or email.
    expect(run.issued).toBe(1);
    const again = await ops.post(`/api/admin/agencies/${companyId}/corporate/invoices`).send({ period });
    expect(again.status).toBe(200);
    expect(again.body.created).toBe(false);
    const inv = again.body.invoice as CorporateInvoiceView;
    expect(inv.number).toMatch(new RegExp(`^CI-${period.replace('-', '')}-AG\\d+$`));
    expect(inv.lines.map((l) => l.reference).sort()).toEqual([inPolicy, outRef].sort());
    expect(inv.lines.find((l) => l.reference === outRef)).toMatchObject({ travellers: 'Gita Rai', costCentre: 'CC-100 · Sales field', purpose: 'Training', department: 'Sales' });
    expect(inv.total).toBeCloseTo(inv.lines.reduce((n, l) => n + l.amount, 0), 2);
    expect(inv.byCostCentre).toEqual([{ costCentre: 'CC-100 · Sales field', amount: inv.total }]);
    const [mail] = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.event, 'CORPORATE_INVOICE_ISSUED'));
    expect(mail.recipient).toBe('finance@annapurna-corp.test');

    const mine = (await admin.get('/api/b2b/corporate/invoices')).body.invoices;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ period, lineCount: 2 });
    const pdf = await admin.get(`/api/b2b/corporate/invoices/${inv.id}/pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(String(pdf.body.subarray(0, 5))).toBe('%PDF-');
    const csv = await admin.get(`/api/b2b/corporate/invoices/${inv.id}/csv`);
    expect(csv.text.split(/\r?\n/)[0]).toBe('Date,Reference,Product,Description,Travellers,Department,Cost centre,Purpose,Amount (NPR)');
    expect((await ops.get(`/api/admin/agencies/${companyId}/corporate/invoices/${inv.id}/csv`)).status).toBe(200);
    expect((await agencyAdmin.get(`/api/b2b/corporate/invoices/${inv.id}`)).status).toBe(404);
    expect((await booker.get(`/api/b2b/corporate/invoices`)).status).toBe(403);

    const panel = (await ops.get(`/api/admin/agencies/${companyId}/corporate`)).body;
    expect(panel).toMatchObject({ employees: 3, previousPeriod: period });
    expect(panel.invoices).toHaveLength(1);
    expect(panel.trips.length).toBe(3);
  });
});
