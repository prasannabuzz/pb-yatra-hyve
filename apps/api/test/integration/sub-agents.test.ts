import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgencyWalletView, PricedOffer, SubAgentDetail, SubAgentList } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup, runLedgerCheck, setCreditLimit, syncBookingLedger } from '../../src/modules/ledger/ledger.service';
import { positionsOf } from '../../src/modules/ledger/wallet-position';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 5.6 — Sub-agents. An approved agency creates sub-agents with their own users, within the permissions it allows;
 * moves money to and from their wallets as ledger transfers; sets their credit within its own limit (their use
 * counts against its limit); takes its share of their commission in the ledger; and sees their bookings and
 * figures. One level deep by default. Operations sees the hierarchy and can suspend any of them.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(26);
const PASSWORD = `pw-${randomUUID()}`;
const COMMISSION = 400;

type Agent = ReturnType<typeof supertest.agent>;
let h: Harness;
let parentId: string;
let otherId: string;
let staffId: string;
let approverId: string;
let parent: Agent; // the parent's Agency Admin
let parentBooker: Agent; // the parent's Booking Agent: no sub-agent permission
let other: Agent; // another agency's admin
let ops: Awaited<ReturnType<typeof opsAgent>>;
let subId: string;
let subAdmin: Agent;
let subTemp = '';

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
  return a.id;
}
const fund = async (id: string, amount: number, ref: string) => {
  const t = await requestTopup({ agencyId: id, amount, method: 'BANK_TRANSFER', bankReference: ref, depositedAt: null, note: null, by: { staffId } });
  await decideTopup(t.id, true, approverId, 'received');
};
const detail = async (agent = parent, id = subId) => (await agent.get(`/api/b2b/subagents/${id}`)).body as SubAgentDetail;
const walletOf = async (agent: Agent) => ((await agent.get('/api/b2b/wallet')).body as AgencyWalletView).wallet;
const newSub = (tag: string, extra: Record<string, unknown> = {}) => ({
  legalName: `${tag} Travels Pvt Ltd`,
  tradeName: `${tag} Travels`,
  email: `office@${tag.toLowerCase()}.test`,
  phone: '9841000000',
  city: 'Pokhara',
  user: { fullName: `${tag} Owner`, email: `owner@${tag.toLowerCase()}.test` },
  ...extra,
});

async function ticketedFlight(agent: Agent, tag: string) {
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
      contact: { name: 'Sita Thapa', email: `sub-${tag}@example.com`, phone: '9841000077' },
    });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  const pay = await agent.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
  expect(pay.status, JSON.stringify(pay.body)).toBe(200);
  await waitFor(async () => (await agent.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (x) => x === 'TICKETED');
  // The ledger posts right after the ticket is issued.
  const [bk] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
  await waitFor(() => db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${bk.id}:ticketed`)), (j) => j.length === 1);
  return { ref, total: offer.totalAmount };
}

beforeAll(async () => {
  h = await createHarness();
  staffId = (await insertStaff(h.db, 'sub-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD)).id;
  approverId = (await insertStaff(h.db, 'sub-fin@x.test', 'FINANCE_MANAGER', PASSWORD)).id;
  parentId = await approvedAgency('Everest Holidays Pvt Ltd', 'owner@everest.test');
  await createAgencyUser({ agencyId: parentId, email: 'owner@everest.test', fullName: 'Everest Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId: parentId, email: 'booker@everest.test', fullName: 'Everest Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  otherId = await approvedAgency('Lumbini Tours Pvt Ltd', 'owner@lumbini.test');
  await createAgencyUser({ agencyId: otherId, email: 'owner@lumbini.test', fullName: 'Lumbini Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  // A commission for every agency on B2B flights, so sub-agents earn one too.
  // (Commission comes out of YatraHyve's margin, so there is a B2B markup to pay it from.)
  await db().insert(schema.pricingRules).values([
    { name: 'B2B markup FLIGHT', kind: 'MARKUP', calc: 'FIXED', value: 500, productType: 'FLIGHT', channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
    { name: 'B2B commission FLIGHT', kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: COMMISSION, productType: 'FLIGHT', channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
  ]);
  parent = await signIn('owner@everest.test');
  parentBooker = await signIn('booker@everest.test');
  other = await signIn('owner@lumbini.test');
  ops = await opsAgent(h.app, h.db, 'sub-opsview@x.test', 'SUPER_ADMIN');
});
afterAll(async () => h.close());

describe('Credit across a hierarchy (pure)', () => {
  it('counts a sub-agent’s credit against its parent and never lends past the parent’s room', () => {
    const pos = positionsOf([
      { id: 'P', parent: null, balance: 1000, limit: 30_000 },
      { id: 'A', parent: 'P', balance: -8000, limit: 10_000 },
      { id: 'B', parent: 'P', balance: 500, limit: 25_000 },
    ]);
    // Parent: cash 1,000 + its 30,000 limit less the 8,000 its sub-agent A uses.
    expect(pos.get('P')).toMatchObject({ outstanding: 0, subAgentCredit: 8000, available: 23_000 });
    // A: 2,000 left on its own limit.
    expect(pos.get('A')).toMatchObject({ outstanding: 8000, available: 2000 });
    // B: its 25,000 limit is capped by the 22,000 the parent has left.
    expect(pos.get('B')!.available).toBe(500 + 22_000);
    // A standalone agency is balance + limit, as before.
    expect(positionsOf([{ id: 'S', parent: null, balance: -2000, limit: 5000 }]).get('S')!.available).toBe(3000);
    // An overdrawn parent leaves its sub-agents only their own cash.
    const tight = positionsOf([
      { id: 'P', parent: null, balance: -30_000, limit: 30_000 },
      { id: 'C', parent: 'P', balance: 700, limit: 10_000 },
    ]);
    expect(tight.get('C')!.available).toBe(700);
  });
});

describe('Creating sub-agents (5.6)', () => {
  it('lets the agency admin create a sub-agent with a first user; others are refused', async () => {
    expect((await parentBooker.post('/api/b2b/subagents').set(H).send(newSub('Fewa'))).status).toBe(403);
    expect((await parentBooker.get('/api/b2b/subagents')).status).toBe(403);
    const bad = await parent.post('/api/b2b/subagents').set(H).send({ ...newSub('Fewa'), commissionSharePercent: 120 });
    expect(bad.status).toBe(400);

    const r = await parent.post('/api/b2b/subagents').set(H).send(newSub('Fewa', { commissionSharePercent: 25 }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    subId = r.body.subAgent.id;
    subTemp = r.body.temporaryPassword;
    expect(subTemp.length).toBeGreaterThanOrEqual(12);
    expect(r.body.subAgent).toMatchObject({ status: 'APPROVED', name: 'Fewa Travels', commissionSharePercent: 25, users: 1 });
    expect(r.body.user).toMatchObject({ email: 'owner@fewa.test', roles: [{ code: 'AGENCY_ADMIN' }] });
    const [row] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, subId));
    expect(row).toMatchObject({ parentAgencyId: parentId, registeredVia: 'PARENT', status: 'APPROVED' });
    const [audit] = await db().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'b2b.subagent.create'), eq(schema.auditLogs.entityId, subId)));
    expect(audit).toBeTruthy();

    // The sub-agent's user signs in with the temporary password; their permissions stop at what the parent allows.
    subAdmin = await signIn('owner@fewa.test', subTemp);
    const me = (await subAdmin.get('/api/b2b/auth/me')).body;
    expect(me.user.agency.parentAgencyId).toBe(parentId);
    expect(me.user.permissions).toContain('b2b.booking.create');
    expect(me.user.permissions).not.toContain('b2b.subagent.manage');
    expect(me.user.permissions).toContain('b2b.users.manage'); // its own staff (5.7), unless the parent says otherwise

    // One level by default: a sub-agent can't have sub-agents, and Operations can't put one under it either.
    expect((await subAdmin.post('/api/b2b/subagents').set(H).send(newSub('Deep'))).status).toBe(403);
    await expect(createAgency({ legalName: 'Too Deep Pvt Ltd', email: 'deep@x.test', parentAgencyId: subId }, staffId)).rejects.toThrow(/deepest level/);
    const opsCreate = await ops.post('/api/admin/agencies').send({ legalName: 'Ops Sub Pvt Ltd', email: 'opssub@x.test', parentAgencyId: subId });
    expect(opsCreate.status).toBe(400);

    // Another agency's sub-agents don't exist for this one.
    expect((await other.get(`/api/b2b/subagents/${subId}`)).status).toBe(404);
    expect((await other.post(`/api/b2b/subagents/${subId}/transfers`).set(H).send({ direction: 'ALLOCATE', amount: 10 })).status).toBe(404);
    expect(((await other.get('/api/b2b/subagents')).body as SubAgentList).subAgents).toHaveLength(0);
    // A duplicate user email is refused.
    expect((await parent.post('/api/b2b/subagents').set(H).send({ ...newSub('Begnas'), user: { fullName: 'X', email: 'owner@fewa.test' } })).status).toBe(409);
  });

  it('limits what the sub-agent can do to what the parent allows, and never more than the parent has', async () => {
    const d = await detail();
    expect(d.grantable).not.toContain('b2b.subagent.manage'); // depth 1
    expect(d.settings.allowedPermissions).toContain('b2b.booking.create');
    expect((await parent.put(`/api/b2b/subagents/${subId}/settings`).set(H).send({ allowedPermissions: ['b2b.booking.view', 'b2b.subagent.manage'] })).status).toBe(400);

    // Take booking away: the sub-agent can still look, but not search or book.
    const off = await parent.put(`/api/b2b/subagents/${subId}/settings`).set(H).send({ allowedPermissions: ['b2b.booking.view', 'b2b.wallet.view'] });
    expect(off.status).toBe(200);
    expect((await subAdmin.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 })).status).toBe(403);
    expect((await subAdmin.get('/api/b2b/bookings')).status).toBe(200);
    expect((await subAdmin.get('/api/b2b/auth/me')).body.user.permissions.sort()).toEqual(['b2b.access', 'b2b.booking.view', 'b2b.wallet.view']);
    // Back on, with the defaults.
    const on = await parent
      .put(`/api/b2b/subagents/${subId}/settings`)
      .set(H)
      .send({ allowedPermissions: ['b2b.profile.manage', 'b2b.booking.view', 'b2b.booking.create', 'b2b.booking.cancel', 'b2b.customer.manage', 'b2b.wallet.view', 'b2b.wallet.topup', 'b2b.report.view'] });
    expect(on.body.settings.allowedPermissions).toHaveLength(8);
    // A Booking Agent role stays a Booking Agent: the allowance never adds to a role.
    const added = await parent.post(`/api/b2b/subagents/${subId}/users`).set(H).send({ fullName: 'Fewa Booker', email: 'booker@fewa.test', role: 'AGENCY_BOOKER' });
    expect(added.status).toBe(201);
    const fb = await signIn('booker@fewa.test', added.body.temporaryPassword);
    expect((await fb.get('/api/b2b/auth/me')).body.user.permissions).not.toContain('b2b.wallet.view');
    // Disabling the user ends their session.
    expect((await parent.post(`/api/b2b/subagents/${subId}/users/${added.body.user.id}/disable`).set(H)).body.user.isActive).toBe(false);
    expect((await fb.get('/api/b2b/auth/me')).status).toBe(401);
    expect((await parent.post(`/api/b2b/subagents/${subId}/users/${added.body.user.id}/enable`).set(H)).body.user.isActive).toBe(true);
    expect((await other.post(`/api/b2b/subagents/${subId}/users/${added.body.user.id}/disable`).set(H)).status).toBe(404);
  });
});

describe('Sub-agent money (5.6)', () => {
  it('moves funds to and from the sub-agent as ledger transfers, never past what is there', async () => {
    await fund(parentId, 60_000, 'SUB-PARENT-1');
    expect((await parent.post(`/api/b2b/subagents/${subId}/transfers`).set(H).send({ direction: 'ALLOCATE', amount: 70_000 })).status).toBe(409);

    const key = randomUUID();
    const t = await parent.post(`/api/b2b/subagents/${subId}/transfers`).set(H).set('Idempotency-Key', key).send({ direction: 'ALLOCATE', amount: 20_000, note: 'Float for December' });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    expect(t.body.subAgent.wallet.balance).toBe(20_000);
    // The same request again moves nothing.
    const again = await parent.post(`/api/b2b/subagents/${subId}/transfers`).set(H).set('Idempotency-Key', key).send({ direction: 'ALLOCATE', amount: 20_000, note: 'Float for December' });
    expect(again.status).toBe(200);
    expect(again.body.journalReference).toBe(t.body.journalReference);
    expect((await walletOf(parent)).balance).toBe(40_000);
    expect((await walletOf(subAdmin)).balance).toBe(20_000);

    const [j] = await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.reference, t.body.journalReference));
    expect(j).toMatchObject({ kind: 'WALLET_TRANSFER', agencyId: subId });

    expect((await parent.post(`/api/b2b/subagents/${subId}/transfers`).set(H).send({ direction: 'RECLAIM', amount: 25_000 })).status).toBe(409);
    const back = await parent.post(`/api/b2b/subagents/${subId}/transfers`).set(H).send({ direction: 'RECLAIM', amount: 5000, note: 'Not needed' });
    expect(back.status).toBe(201);
    expect(back.body.subAgent.wallet.balance).toBe(15_000);
    expect((await walletOf(parent)).balance).toBe(45_000);
    // Both sides on the sub-agent's statement, visible to the parent too.
    const st = (await parent.get(`/api/b2b/subagents/${subId}/statement`)).body;
    expect(st.lines.filter((l: { kind: string }) => l.kind === 'WALLET_TRANSFER').map((l: { amount: number }) => l.amount)).toEqual([20_000, -5000]);
    const csv = await parent.get(`/api/b2b/subagents/${subId}/statement?format=csv`);
    expect(csv.headers['content-type']).toContain('text/csv');
    // The sub-agent was emailed about both.
    const mails = await db().select().from(schema.notificationOutbox).where(and(eq(schema.notificationOutbox.agencyId, subId), eq(schema.notificationOutbox.event, 'WALLET_TRANSACTION')));
    expect(mails).toHaveLength(2);
    expect((await runLedgerCheck()).ok).toBe(true);
  });

  it('sets sub-agent credit within the parent’s own limit; using it counts against the parent', async () => {
    expect((await parent.put(`/api/b2b/subagents/${subId}/credit-limit`).set(H).send({ amount: 5000, reason: 'Trial' })).status).toBe(400); // parent has no credit
    await setCreditLimit({ agencyId: parentId, amount: 30_000, reason: 'Terms' }, { requestedBy: staffId, approvedBy: approverId });
    expect((await parent.put(`/api/b2b/subagents/${subId}/credit-limit`).set(H).send({ amount: 40_000, reason: 'Too much' })).status).toBe(400);
    const ok = await parent.put(`/api/b2b/subagents/${subId}/credit-limit`).set(H).send({ amount: 10_000, reason: 'December season' });
    expect(ok.status).toBe(200);
    expect(ok.body.subAgent.wallet).toMatchObject({ creditLimit: 10_000, available: 25_000 });
    expect(ok.body.creditHistory[0]).toMatchObject({ amount: 10_000, setBy: 'Everest Owner' });

    // Take the sub-agent's cash back so its next booking runs on credit.
    await parent.post(`/api/b2b/subagents/${subId}/transfers`).set(H).send({ direction: 'RECLAIM', amount: 15_000 });
    const before = await walletOf(parent);
    expect(before).toMatchObject({ balance: 60_000, available: 90_000, subAgentCredit: 0 });
    const { total } = await ticketedFlight(subAdmin, 'credit');
    const sub = await walletOf(subAdmin);
    // The commission (less the parent's 25 %) came back at ticketing.
    expect(sub.balance).toBeCloseTo(-total + COMMISSION * 0.75, 2);
    const p = await walletOf(parent);
    expect(p.subAgentCredit).toBeCloseTo(sub.outstanding, 2);
    expect(p.available).toBeCloseTo(60_000 + COMMISSION * 0.25 + 30_000 - sub.outstanding, 2);
    // Operations sees the same figures.
    const opsWallet = (await ops.get(`/api/admin/finance/wallets/${parentId}`)).body.wallet;
    expect(opsWallet.subAgentCredit).toBeCloseTo(sub.outstanding, 2);
  });
});

describe('Commission share (5.6)', () => {
  it('posts the parent’s share at ticketing and gives it back when the ticket is refunded', async () => {
    await parent.post(`/api/b2b/subagents/${subId}/transfers`).set(H).send({ direction: 'ALLOCATE', amount: 20_000 });
    const { ref } = await ticketedFlight(subAdmin, 'share');
    const [bk] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    const share = await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${bk.id}:commission-share`));
    expect(share).toHaveLength(1);
    expect(share[0]).toMatchObject({ kind: 'COMMISSION_SHARE', agencyId: subId });
    expect(share[0].metadata).toMatchObject({ parentAgencyId: parentId, percent: 25, parentShare: COMMISSION * 0.25 });
    const parentBefore = (await walletOf(parent)).balance;
    const subBefore = (await walletOf(subAdmin)).balance;

    // Posting the ledger again changes nothing.
    await syncBookingLedger(bk.id);
    expect(await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${bk.id}:commission-share`))).toHaveLength(1);

    // Refund approved: the commission goes back to YatraHyve and the parent returns its share to the sub-agent.
    const [pay] = await db().select().from(schema.payments).where(and(eq(schema.payments.bookingId, bk.id), eq(schema.payments.status, 'SUCCESS')));
    await db().insert(schema.refunds).values({ bookingId: bk.id, paymentId: pay.id, status: 'PENDING', amount: 1000, reason: 'Cancelled' });
    await syncBookingLedger(bk.id);
    await syncBookingLedger(bk.id);
    const rev = await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${bk.id}:commission-share-reversed`));
    expect(rev).toHaveLength(1);
    expect((await walletOf(parent)).balance).toBeCloseTo(parentBefore - COMMISSION * 0.25, 2);
    // The sub-agent loses the commission it kept (75 %): it gives back 100 % and gets the parent's 25 % back.
    expect((await walletOf(subAdmin)).balance).toBeCloseTo(subBefore - COMMISSION * 0.75, 2);

    // No share when the percentage is 0.
    await parent.put(`/api/b2b/subagents/${subId}/settings`).set(H).send({ commissionSharePercent: 0 });
    const free = await ticketedFlight(subAdmin, 'noshare');
    const [b2] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, free.ref));
    expect(await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${b2.id}:commission-share`))).toHaveLength(0);
    await parent.put(`/api/b2b/subagents/${subId}/settings`).set(H).send({ commissionSharePercent: 25 });
    expect((await runLedgerCheck()).ok).toBe(true);
  });
});

describe('The parent’s view and oversight (5.6)', () => {
  it('shows each sub-agent’s bookings and figures', async () => {
    const list = (await parent.get('/api/b2b/subagents')).body as SubAgentList;
    expect(list.canCreate).toBe(true);
    expect(list.parentCreditLimit).toBe(30_000);
    const s = list.subAgents.find((x) => x.id === subId)!;
    expect(s.performance).toMatchObject({ bookings: 3, ticketed: 3, commission: COMMISSION * 3 });
    // 25 % of two tickets' commission; the refunded one's share was given back.
    expect(s.performance.parentShare).toBeCloseTo(COMMISSION * 0.25, 2);
    expect(list.totals.bookings).toBe(3);
    const d = await detail();
    expect(d.months).toHaveLength(6);
    expect(d.months[5].performance.bookings).toBe(3);
    const b = (await parent.get(`/api/b2b/subagents/${subId}/bookings`)).body;
    expect(b.total).toBe(3);
    // The parent's own booking list stays its own.
    expect((await parent.get('/api/b2b/bookings')).body.total).toBe(0);
    // The sub-agent has none of its own and can't create any; its parent's are not its business.
    const mine = (await subAdmin.get('/api/b2b/subagents')).body as SubAgentList;
    expect(mine).toMatchObject({ subAgents: [], canCreate: false });
    expect((await subAdmin.get(`/api/b2b/subagents/${subId}`)).status).toBe(404);
  });

  it('lets the parent suspend and reactivate; a YatraHyve suspension stays with Operations', async () => {
    expect((await parent.post(`/api/b2b/subagents/${subId}/status`).set(H).send({ status: 'SUSPENDED', reason: 'Unpaid credit' })).body.subAgent).toMatchObject({ status: 'SUSPENDED', suspendedByParent: true });
    expect((await subAdmin.get('/api/b2b/auth/me')).status).toBe(401); // session ended
    expect((await login('owner@fewa.test', subTemp)).status).toBe(403);
    expect((await parent.post(`/api/b2b/subagents/${subId}/transfers`).set(H).send({ direction: 'ALLOCATE', amount: 100 })).status).toBe(409);
    expect((await parent.post(`/api/b2b/subagents/${subId}/status`).set(H).send({ status: 'APPROVED', reason: 'Paid' })).status).toBe(200);
    subAdmin = await signIn('owner@fewa.test', subTemp);

    // Operations suspends it: the parent can't lift that.
    await changeAgencyStatus(subId, 'SUSPENDED', staffId, 'Compliance check');
    const r = await parent.post(`/api/b2b/subagents/${subId}/status`).set(H).send({ status: 'APPROVED', reason: 'Please' });
    expect(r.status).toBe(403);
    expect((await detail()).subAgent.suspendedByParent).toBe(false);
    await changeAgencyStatus(subId, 'APPROVED', staffId, 'Cleared');

    // When the parent itself is suspended, its sub-agents can't sign in either.
    await changeAgencyStatus(parentId, 'SUSPENDED', staffId, 'Review');
    const blocked = await login('owner@fewa.test', subTemp);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toMatch(/Everest Holidays/);
    await changeAgencyStatus(parentId, 'APPROVED', staffId, 'Done');
    subAdmin = await signIn('owner@fewa.test', subTemp);
    parent = await signIn('owner@everest.test');
  });

  it('shows Operations the hierarchy', async () => {
    const p = (await ops.get(`/api/admin/agencies/${parentId}`)).body;
    expect(p.hierarchy).toMatchObject({ parent: null, depth: 0, maxDepth: 1, settings: null });
    expect(p.hierarchy.subAgents).toEqual([expect.objectContaining({ id: subId, commissionSharePercent: 25, creditLimit: 10_000 })]);
    const s = (await ops.get(`/api/admin/agencies/${subId}`)).body;
    expect(s.hierarchy).toMatchObject({ parent: { id: parentId }, depth: 1 });
    expect(s.hierarchy.settings.allowedPermissions).toContain('b2b.booking.create');
    // The credit-limit history names who set it.
    const w = (await ops.get(`/api/admin/finance/wallets/${subId}`)).body;
    expect(w.creditLimits[0].requestedByName).toBe('Everest Owner (parent agency)');
  });
});
