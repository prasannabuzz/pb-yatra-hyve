import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgencyGroupView, AgencyHierarchyView, BranchReport, ConsolidatedStatement, PricedOffer, SubAgentDetail, SubAgentTemplateView } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup, runLedgerCheck, setCreditLimit } from '../../src/modules/ledger/ledger.service';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 7.5 — Advanced agency hierarchies: depth set per agency group, pricing rules and markups a parent's whole branch
 * gets, permission templates with per-role limits, branch reports and consolidated statements, and Operations moving
 * a sub-agent to another parent with its wallet and bookings kept.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(27);
const PASSWORD = `pw-${randomUUID()}`;

type Agent = ReturnType<typeof supertest.agent>;
let h: Harness;
let staffId: string;
let approverId: string;
let ops: Awaited<ReturnType<typeof opsAgent>>;
let topId: string; // P: a top-level agency
let otherTopId: string; // Q: another top-level agency
let top: Agent;
let topBooker: Agent;
let other: Agent;
let aId: string; // A: P's sub-agent
let a: Agent;
let bId: string; // B: A's sub-agent (level 2)
let b: Agent;
let bPassword = '';
let groupId: string;

async function signIn(email: string, password = PASSWORD) {
  const s = supertest.agent(h.app);
  const r = await s.post('/api/b2b/auth/login').set(H).send({ email, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return s;
}
async function approvedAgency(name: string, email: string) {
  const x = await createAgency({ legalName: name, email, phone: '014000000' }, staffId);
  await changeAgencyStatus(x.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(x.id, 'APPROVED', staffId, 'KYC');
  return x.id;
}
const fund = async (id: string, amount: number, ref: string) => {
  const t = await requestTopup({ agencyId: id, amount, method: 'BANK_TRANSFER', bankReference: ref, depositedAt: null, note: null, by: { staffId } });
  await decideTopup(t.id, true, approverId, 'received');
};
const newSub = (tag: string, extra: Record<string, unknown> = {}) => ({
  legalName: `${tag} Travels Pvt Ltd`,
  email: `office@${tag.toLowerCase()}.test`,
  phone: '9841000000',
  user: { fullName: `${tag} Owner`, email: `owner@${tag.toLowerCase()}.test` },
  ...extra,
});
const perms = async (agent: Agent) => ((await agent.get('/api/b2b/auth/me')).body.user.permissions as string[]) ?? [];
async function cheapest(agent: Agent): Promise<PricedOffer> {
  const s = await agent.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return (s.body.outbound as PricedOffer[]).sort((x, y) => x.totalAmount - y.totalAmount)[0];
}
const hierarchy = async (id: string) => (await ops.get(`/api/admin/agencies/${id}`)).body.hierarchy as AgencyHierarchyView;

beforeAll(async () => {
  h = await createHarness();
  staffId = (await insertStaff(h.db, 'hier-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD)).id;
  approverId = (await insertStaff(h.db, 'hier-fin@x.test', 'FINANCE_MANAGER', PASSWORD)).id;
  topId = await approvedAgency('Annapurna Network Pvt Ltd', 'owner@annapurna.test');
  await createAgencyUser({ agencyId: topId, email: 'owner@annapurna.test', fullName: 'Annapurna Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId: topId, email: 'booker@annapurna.test', fullName: 'Annapurna Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  otherTopId = await approvedAgency('Makalu Travels Pvt Ltd', 'owner@makalu.test');
  await createAgencyUser({ agencyId: otherTopId, email: 'owner@makalu.test', fullName: 'Makalu Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  top = await signIn('owner@annapurna.test');
  topBooker = await signIn('booker@annapurna.test');
  other = await signIn('owner@makalu.test');
  ops = await opsAgent(h.app, h.db, 'hier-opsview@x.test', 'SUPER_ADMIN');
});
afterAll(async () => h.close());

describe('Depth per agency group (7.5)', () => {
  it('uses the platform default until the top-level agency is in a group, then the group’s depth', async () => {
    const created = await top.post('/api/b2b/subagents').set(H).send(newSub('Fishtail'));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    aId = created.body.subAgent.id;
    a = await signIn('owner@fishtail.test', created.body.temporaryPassword);
    // Default depth 1: A can't have sub-agents, and P can't allow it.
    expect(await perms(a)).not.toContain('b2b.subagent.manage');
    expect((await top.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ allowedPermissions: ['b2b.booking.view', 'b2b.subagent.manage'] })).status).toBe(400);
    expect((await hierarchy(topId)).maxDepth).toBe(1);

    // Operations makes a group allowing two levels and puts P in it.
    expect((await ops.post('/api/admin/agency-groups').send({ code: 'bad code', name: 'X', maxDepth: 2 })).status).toBe(400);
    const g = await ops.post('/api/admin/agency-groups').send({ code: 'network', name: 'Networks', description: 'Agencies with their own networks', maxDepth: 2 });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    groupId = (g.body.group as AgencyGroupView).id;
    expect(g.body.group).toMatchObject({ code: 'NETWORK', maxDepth: 2, agencies: 0 });
    expect((await ops.post('/api/admin/agency-groups').send({ code: 'NETWORK', name: 'Again', maxDepth: 1 })).status).toBe(409);
    // A sub-agent follows its top: it can't be put in a group itself.
    expect((await ops.put(`/api/admin/agencies/${aId}/group`).send({ groupId })).status).toBe(400);
    const set = await ops.put(`/api/admin/agencies/${topId}/group`).send({ groupId });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.hierarchy).toMatchObject({ maxDepth: 2, group: { code: 'NETWORK' }, branchHeight: 1 });
    expect((await hierarchy(aId)).group?.code).toBe('NETWORK');

    // Now P can let A have sub-agents, and A creates B.
    const s = await top.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ allowedPermissions: ['b2b.booking.view', 'b2b.booking.create', 'b2b.wallet.view', 'b2b.report.view', 'b2b.markup.manage', 'b2b.subagent.manage'] });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(await perms(a)).toContain('b2b.subagent.manage');
    const cb = await a.post('/api/b2b/subagents').set(H).send(newSub('Machhapuchhre'));
    expect(cb.status, JSON.stringify(cb.body)).toBe(201);
    bId = cb.body.subAgent.id;
    bPassword = cb.body.temporaryPassword;
    b = await signIn('owner@machhapuchhre.test', bPassword);
    // B is at the deepest level: no sub-agents of its own.
    expect(await perms(b)).not.toContain('b2b.subagent.manage');
    expect((await a.get('/api/b2b/subagents')).body.canCreate).toBe(true);
    expect((await ops.post('/api/admin/agencies').send({ legalName: 'Too Deep Pvt Ltd', email: 'deep@x.test', parentAgencyId: bId })).status).toBe(400);

    // The group can't allow fewer levels than its deepest hierarchy has.
    const lower = await ops.put(`/api/admin/agency-groups/${groupId}`).send({ code: 'NETWORK', name: 'Networks', maxDepth: 1 });
    expect(lower.status).toBe(409);
    expect(lower.body.error.details).toMatchObject({ deepest: 2 });
    // Nor can P leave the group while its hierarchy is deeper than the default.
    expect((await ops.put(`/api/admin/agencies/${topId}/group`).send({ groupId: null })).status).toBe(409);
    expect((await hierarchy(topId)).group?.id).toBe(groupId);
    const list = (await ops.get('/api/admin/agency-groups')).body.groups as AgencyGroupView[];
    expect(list.find((x) => x.id === groupId)).toMatchObject({ agencies: 1, deepest: 2 });
    // Agency staff can't manage groups.
    const viewer = await opsAgent(h.app, h.db, 'hier-viewer@x.test', 'FINANCE_MANAGER');
    expect((await viewer.post('/api/admin/agency-groups').send({ code: 'OTHER', name: 'Other', maxDepth: 1 })).status).toBe(403);
  });
});

describe('Branch-wide pricing (7.5)', () => {
  it('applies an agency rule marked for its branch to every sub-agent below it, and only there', async () => {
    const base = (await cheapest(other)).totalAmount;
    expect((await cheapest(b)).totalAmount).toBe(base);
    // A B2B markup for P only, then one for P and its branch.
    const [own] = await db()
      .insert(schema.pricingRules)
      .values({ name: 'P only', kind: 'MARKUP', calc: 'FIXED', value: 120, productType: 'FLIGHT', channel: 'B2B', agencyId: topId, status: 'ACTIVE', publishedAt: new Date() })
      .returning();
    expect((await cheapest(top)).totalAmount).toBe(base + 120);
    expect((await cheapest(b)).totalAmount).toBe(base);
    await db().update(schema.pricingRules).set({ includeBranch: true }).where(eq(schema.pricingRules.id, own.id));
    expect((await cheapest(top)).totalAmount).toBe(base + 120);
    expect((await cheapest(a)).totalAmount).toBe(base + 120);
    expect((await cheapest(b)).totalAmount).toBe(base + 120);
    expect((await cheapest(other)).totalAmount).toBe(base);
    // A commission rule for the branch shows on a sub-agent's pricing page.
    await db().insert(schema.pricingRules).values({ name: 'P branch commission', kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: 60, productType: 'FLIGHT', channel: 'B2B', agencyId: topId, includeBranch: true, status: 'ACTIVE', publishedAt: new Date() });
    const pb = (await b.get('/api/b2b/pricing')).body;
    expect(pb.commissions).toEqual(expect.arrayContaining([expect.objectContaining({ productType: 'FLIGHT', value: 60, scope: 'AGENCY' })]));
    expect(((await other.get('/api/b2b/pricing')).body.commissions as { value: number }[]).some((c) => c.value === 60)).toBe(false);
    // Only a rule for one agency can include its branch (API and database).
    const bad = await ops.post('/api/admin/pricing/rules').send({ name: 'Bad', kind: 'MARKUP', calc: 'FIXED', value: 10, productType: 'FLIGHT', channel: 'B2B', includeBranch: true });
    expect(bad.status).toBe(400);
    await expect(db().insert(schema.pricingRules).values({ name: 'Bad', kind: 'MARKUP', calc: 'FIXED', value: 1, productType: 'FLIGHT', channel: 'B2B', includeBranch: true, status: 'DRAFT' })).rejects.toThrow();
    const draft = await ops.post('/api/admin/pricing/rules').send({ name: 'Branch draft', kind: 'MARKUP', calc: 'FIXED', value: 10, productType: 'FLIGHT', channel: 'B2B', agencyCode: (await db().select().from(schema.agencies).where(eq(schema.agencies.id, topId)))[0].code, includeBranch: true });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect(draft.body.rule).toMatchObject({ includeBranch: true, status: 'DRAFT' });
    await db().delete(schema.pricingRules).where(eq(schema.pricingRules.agencyId, topId));
  });

  it('lets a parent set markups for its sub-agents’ sales, which their own markups override', async () => {
    // Only someone who manages sub-agents can set a branch markup.
    expect((await topBooker.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: 250, appliesTo: 'BRANCH' })).status).toBe(403);
    const m = await top.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: 250, appliesTo: 'BRANCH' });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body).toMatchObject({ appliesTo: 'BRANCH', value: 250 });
    // P's own sales: no markup of its own, so nothing; its sub-agents at every level get 250.
    expect((await cheapest(top)).agencyMarkup ?? 0).toBe(0);
    expect((await cheapest(a)).agencyMarkup).toBe(250);
    expect((await cheapest(b)).agencyMarkup).toBe(250);
    // The same product and route can have one own markup and one branch markup.
    expect((await top.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: 50 })).status).toBe(201);
    expect((await cheapest(top)).agencyMarkup).toBe(50);
    expect((await top.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: 300, appliesTo: 'BRANCH' })).status).toBe(409);
    // A's own markup wins for A, and A's branch markup is nearer for B than P's.
    expect((await a.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: 100 })).status).toBe(201);
    expect((await cheapest(a)).agencyMarkup).toBe(100);
    expect((await cheapest(b)).agencyMarkup).toBe(250);
    expect((await a.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: 180, appliesTo: 'BRANCH' })).status).toBe(201);
    expect((await cheapest(b)).agencyMarkup).toBe(180);
    // B sees what is set for it, nearest first.
    const pb = (await b.get('/api/b2b/pricing')).body;
    expect((pb.branchMarkups as { value: number; from: { code: string } }[]).map((x) => x.value)).toEqual([180, 250]);
    expect(pb.markups).toEqual([]);
    // A booker can't change or remove a branch markup.
    const branchRule = ((await top.get('/api/b2b/pricing')).body.markups as { id: string; appliesTo: string }[]).find((x) => x.appliesTo === 'BRANCH')!;
    expect((await topBooker.delete(`/api/b2b/pricing/markups/${branchRule.id}`).set(H)).status).toBe(403);
  });
});

describe('Permission templates (7.5)', () => {
  let templateId: string;
  it('sets what a sub-agent may do and what each role keeps, and follows changes to the template', async () => {
    const bad = await top.post('/api/b2b/subagent-templates').set(H).send({ name: 'Bad', allowedPermissions: ['b2b.booking.view'], rolePermissions: { AGENCY_ACCOUNTANT: ['b2b.report.view'] } });
    expect(bad.status).toBe(400);
    const t = await top
      .post('/api/b2b/subagent-templates')
      .set(H)
      .send({
        name: 'Booking desk',
        allowedPermissions: ['b2b.booking.view', 'b2b.booking.create', 'b2b.wallet.view', 'b2b.report.view', 'b2b.users.manage', 'b2b.subagent.manage'],
        rolePermissions: { AGENCY_ACCOUNTANT: ['b2b.wallet.view', 'b2b.report.view'] },
      });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    templateId = (t.body.template as SubAgentTemplateView).id;
    expect((await top.post('/api/b2b/subagent-templates').set(H).send({ name: 'booking DESK', allowedPermissions: [] })).status).toBe(409);
    expect((await other.get('/api/b2b/subagent-templates')).body.templates).toEqual([]);
    expect((await other.put(`/api/b2b/subagent-templates/${templateId}`).set(H).send({ name: 'Mine', allowedPermissions: [] })).status).toBe(404);

    const applied = await top.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ templateId });
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    expect((applied.body as SubAgentDetail).settings).toMatchObject({ templateId, rolePermissions: { AGENCY_ACCOUNTANT: ['b2b.wallet.view', 'b2b.report.view'] } });
    expect((await top.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ templateId, allowedPermissions: [] })).status).toBe(400);
    const adminPerms = await perms(a);
    expect(adminPerms).toEqual(expect.arrayContaining(['b2b.booking.create', 'b2b.report.view', 'b2b.subagent.manage']));
    expect(adminPerms).not.toContain('b2b.markup.manage');
    // A's accountant keeps only what the template gives accountants.
    const acc = await top.post(`/api/b2b/subagents/${aId}/users`).set(H).send({ fullName: 'Fishtail Accounts', email: 'accounts@fishtail.test', role: 'AGENCY_ACCOUNTANT' });
    expect(acc.status, JSON.stringify(acc.body)).toBe(201);
    const accountant = await signIn('accounts@fishtail.test', acc.body.temporaryPassword);
    const accPerms = await perms(accountant);
    expect(accPerms).toEqual(expect.arrayContaining(['b2b.access', 'b2b.wallet.view', 'b2b.report.view']));
    expect(accPerms).not.toContain('b2b.booking.view');

    // Changing the template changes A at once.
    const up = await top
      .put(`/api/b2b/subagent-templates/${templateId}`)
      .set(H)
      .send({ name: 'Booking desk', allowedPermissions: ['b2b.booking.view', 'b2b.booking.create', 'b2b.wallet.view', 'b2b.users.manage', 'b2b.subagent.manage'], rolePermissions: { AGENCY_ACCOUNTANT: ['b2b.wallet.view'] } });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.template.subAgents).toBe(1);
    expect(await perms(a)).not.toContain('b2b.report.view');
    expect(await perms(accountant)).not.toContain('b2b.report.view');
    expect(((await top.get('/api/b2b/subagent-templates')).body.templates as SubAgentTemplateView[])[0]).toMatchObject({ name: 'Booking desk', subAgents: 1 });

    // Choosing permissions by hand stops following the template.
    const hand = await top.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ allowedPermissions: ['b2b.booking.view', 'b2b.booking.create', 'b2b.wallet.view', 'b2b.report.view', 'b2b.markup.manage', 'b2b.subagent.manage'] });
    expect(hand.status).toBe(200);
    expect((hand.body as SubAgentDetail).settings.templateId).toBeNull();
    expect(await perms(a)).toContain('b2b.report.view');
    // Following it again, then deleting it: A keeps what it had.
    await top.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ templateId });
    expect((await top.delete(`/api/b2b/subagent-templates/${templateId}`).set(H)).status).toBe(204);
    const after = (await top.get(`/api/b2b/subagents/${aId}`)).body as SubAgentDetail;
    expect(after.settings.templateId).toBeNull();
    expect(after.settings.allowedPermissions).toContain('b2b.subagent.manage');
    // Put back what A needs for the rest of the tests.
    await top.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ allowedPermissions: ['b2b.booking.view', 'b2b.booking.create', 'b2b.wallet.view', 'b2b.report.view', 'b2b.markup.manage', 'b2b.subagent.manage'] });
    // A new sub-agent can start on a template.
    const t2 = (await top.post('/api/b2b/subagent-templates').set(H).send({ name: 'View only', allowedPermissions: ['b2b.booking.view'] })).body.template as SubAgentTemplateView;
    const c = await top.post('/api/b2b/subagents').set(H).send(newSub('Dhaulagiri', { templateId: t2.id }));
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(((await top.get(`/api/b2b/subagents/${c.body.subAgent.id}`)).body as SubAgentDetail).settings).toMatchObject({ templateId: t2.id, allowedPermissions: ['b2b.booking.view'] });
    expect((await top.post('/api/b2b/subagents').set(H).send(newSub('Kanchenjunga', { templateId: randomUUID() }))).status).toBe(404);
  });
});

describe('Branch reports and consolidated statements (7.5)', () => {
  it('shows every agency in the branch and nets out money moved inside it', async () => {
    await fund(topId, 20_000, 'HIER-TOP-1');
    expect((await top.post(`/api/b2b/subagents/${aId}/transfers`).set(H).set('Idempotency-Key', randomUUID()).send({ direction: 'ALLOCATE', amount: 5000, note: 'float' })).status).toBe(201);
    expect((await a.post(`/api/b2b/subagents/${bId}/transfers`).set(H).set('Idempotency-Key', randomUUID()).send({ direction: 'ALLOCATE', amount: 2000, note: 'float' })).status).toBe(201);

    const r = (await top.get('/api/b2b/branch')).body as BranchReport;
    const codes = r.rows.map((x) => [x.level, x.id]);
    expect(codes[0]).toEqual([0, topId]);
    expect(codes).toEqual(expect.arrayContaining([[1, aId], [2, bId]]));
    expect(r.rows.find((x) => x.id === bId)).toMatchObject({ balance: 2000, parent: { id: aId } });
    expect(r.rows.find((x) => x.id === aId)!.balance).toBe(3000);
    // A sees only its own branch; B's booker-less view is refused without the permissions.
    expect(((await a.get('/api/b2b/branch')).body as BranchReport).rows.map((x) => x.id)).toEqual([aId, bId]);
    expect((await topBooker.get('/api/b2b/branch')).status).toBe(403);

    const today = new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
    const s = (await top.get(`/api/b2b/branch/statement?from=${today}&to=${today}`)).body.statement as ConsolidatedStatement;
    expect(s.agencies.find((x) => x.id === topId)).toMatchObject({ credits: 20_000, debits: 5000, closing: 15_000 });
    // Together: 20,000 came in from outside; the 7,000 moved inside the branch cancels out.
    expect(s.combined).toMatchObject({ credits: 20_000, debits: 0, internal: 7000 });
    expect(s.combined.closing - s.combined.opening).toBe(20_000);
    expect(s.entries.filter((e) => e.internal)).toHaveLength(4);
    // For A, the 5,000 from P came from outside its branch.
    const sa = (await a.get(`/api/b2b/branch/statement?from=${today}&to=${today}`)).body.statement as ConsolidatedStatement;
    expect(sa.combined).toMatchObject({ credits: 5000, internal: 2000 });
    const csv = await top.get(`/api/b2b/branch/statement?from=${today}&to=${today}&format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Consolidated statement');
    expect(csv.text).toContain('"Moved within the branch"');
    // Operations sees the same.
    const os = (await ops.get(`/api/admin/agencies/${topId}/branch/statement?from=${today}&to=${today}`)).body.statement as ConsolidatedStatement;
    expect(os.combined).toEqual(s.combined);
    expect(((await ops.get(`/api/admin/agencies/${topId}/branch?from=${today}&to=${today}`)).body as BranchReport).rows).toHaveLength(r.rows.length);
  });
});

describe('Moving a sub-agent (7.5)', () => {
  it('moves a sub-agent with its wallet and bookings to another parent, within the new hierarchy’s limits', async () => {
    // Refusals: a top-level agency, under its own sub-agent, under an agency that can't do business.
    expect((await ops.post(`/api/admin/agencies/${topId}/move`).send({ parentAgencyId: otherTopId, reason: 'Merger' })).status).toBe(400);
    expect((await ops.post(`/api/admin/agencies/${aId}/move`).send({ parentAgencyId: bId, reason: 'Merger' })).status).toBe(400);
    expect((await ops.post(`/api/admin/agencies/${aId}/move`).send({ parentAgencyId: otherTopId, reason: 'x' })).status).toBe(400);
    const pending = await createAgency({ legalName: 'Pending Pvt Ltd', email: 'pending@x.test', phone: '014000000' }, staffId);
    expect((await ops.post(`/api/admin/agencies/${bId}/move`).send({ parentAgencyId: pending.id, reason: 'Merger' })).status).toBe(409);
    // Q is on the default depth (1): A with its sub-agent B would be two levels.
    const deep = await ops.post(`/api/admin/agencies/${aId}/move`).send({ parentAgencyId: otherTopId, reason: 'Merger' });
    expect(deep.status).toBe(409);
    expect(deep.body.error.details).toMatchObject({ allowed: 1, would: 2 });
    // Credit: A's limit can't be above its new parent's.
    await setCreditLimit({ agencyId: topId, amount: 10_000, reason: 'Terms' }, { requestedBy: staffId, approvedBy: approverId });
    expect((await top.put(`/api/b2b/subagents/${aId}/credit-limit`).set(H).send({ amount: 4000, reason: 'Season' })).status).toBe(200);
    await ops.put(`/api/admin/agencies/${otherTopId}/group`).send({ groupId });
    const credit = await ops.post(`/api/admin/agencies/${aId}/move`).send({ parentAgencyId: otherTopId, reason: 'Merger' });
    expect(credit.status).toBe(409);
    expect(credit.body.error.details).toMatchObject({ creditLimit: 4000, parentLimit: 0 });
    expect((await top.put(`/api/b2b/subagents/${aId}/credit-limit`).set(H).send({ amount: 0, reason: 'Moving' })).status).toBe(200);

    // B moves from A up to P: its wallet stays, A loses it, P gains it.
    const before = (await b.get('/api/b2b/wallet')).body.wallet.balance;
    await top.put(`/api/b2b/subagents/${aId}/settings`).set(H).send({ commissionSharePercent: 10 });
    await a.put(`/api/b2b/subagents/${bId}/settings`).set(H).send({ commissionSharePercent: 25 });
    const mv = await ops.post(`/api/admin/agencies/${bId}/move`).send({ parentAgencyId: topId, reason: 'Reorganised branches' });
    expect(mv.status, JSON.stringify(mv.body)).toBe(200);
    expect(mv.body.hierarchy).toMatchObject({ parent: { id: topId }, depth: 1, settings: { commissionSharePercent: 0, templateId: null } });
    expect((await a.get(`/api/b2b/subagents/${bId}`)).status).toBe(404);
    expect(((await top.get('/api/b2b/subagents')).body.subAgents as { id: string }[]).map((x) => x.id)).toContain(bId);
    // B's users were signed out; signing in again works and the wallet is untouched.
    expect((await b.get('/api/b2b/auth/me')).status).toBe(401);
    b = await signIn('owner@machhapuchhre.test', bPassword);
    expect((await b.get('/api/b2b/wallet')).body.wallet.balance).toBe(before);
    const history = await db().select().from(schema.agencyStatusHistory).where(eq(schema.agencyStatusHistory.agencyId, bId));
    expect(history.some((x) => x.reason?.startsWith('Moved from') && x.reason.includes('Reorganised branches'))).toBe(true);
    const [w] = await db().select().from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, `AGENCY_WALLET:${bId}`));
    expect(-Number(w.cachedBalance)).toBe(before);
    // Now A has no sub-agents and can move to Q (in the two-level group); then make B a top-level agency.
    const ma = await ops.post(`/api/admin/agencies/${aId}/move`).send({ parentAgencyId: otherTopId, reason: 'Sold to Makalu' });
    expect(ma.status, JSON.stringify(ma.body)).toBe(200);
    expect(((await other.get('/api/b2b/subagents')).body.subAgents as { id: string }[]).map((x) => x.id)).toEqual([aId]);
    // What A may do was cut to what Q can allow: Q is an Agency Admin at the top, so nothing is lost.
    expect(ma.body.hierarchy.settings.allowedPermissions).toContain('b2b.booking.create');
    const mt = await ops.post(`/api/admin/agencies/${bId}/move`).send({ parentAgencyId: null, reason: 'Independent now' });
    expect(mt.status, JSON.stringify(mt.body)).toBe(200);
    expect(mt.body.hierarchy).toMatchObject({ parent: null, depth: 0, settings: null });
    // Agency staff can't move agencies.
    const viewer = await opsAgent(h.app, h.db, 'hier-viewer2@x.test', 'FINANCE_MANAGER');
    expect((await viewer.post(`/api/admin/agencies/${aId}/move`).send({ parentAgencyId: topId, reason: 'Nope nope' })).status).toBe(403);
    // The ledger still balances.
    const check = await runLedgerCheck();
    expect(check.ok, JSON.stringify(check)).toBe(true);
  });
});
