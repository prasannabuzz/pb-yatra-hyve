import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@yatrahyve/shared';
import { schema } from '../../src/db/client';
import { syncRbac } from '../../src/modules/identity/rbac.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

let h: Harness;
const PW = 'staff-password-123';
const H = { 'X-Requested-With': 'yatrahyve' };
const ops = (email: string, roles: string | string[]) => opsAgent(h.app, h.db, email, roles, PW);

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => h.close());

async function roleId(code: string) {
  const [r] = await h.db.select().from(schema.roles).where(eq(schema.roles.code, code));
  return r.id;
}

describe('permission catalogue & default roles', () => {
  it('syncs every permission and the spec roles, idempotently', async () => {
    const perms = await h.db.select().from(schema.permissions);
    expect(perms.length).toBe(PERMISSIONS.length);
    const roles = (await h.db.select().from(schema.roles)).map((r) => r.code);
    for (const code of ['SUPER_ADMIN', 'OPERATIONS_MANAGER', 'BOOKING_EXECUTIVE', 'FINANCE_MANAGER', 'FINANCE_EXECUTIVE', 'CUSTOMER_SUPPORT', 'AGENCY_MANAGER', 'SUPPLIER_MANAGER', 'MARKETING_MANAGER', 'REPORTING_ANALYST', 'CMS_ADMIN', 'CONTENT_EDITOR', 'SEO_MANAGER', 'AGENCY_ADMIN']) {
      expect(roles).toContain(code);
    }
    await syncRbac(h.db);
    expect((await h.db.select().from(schema.roles)).length).toBe(roles.length);
  });

  it('never re-applies default grants an administrator removed', async () => {
    const id = await roleId('REPORTING_ANALYST');
    await h.db.delete(schema.rolePermissions).where(sql`${schema.rolePermissions.roleId} = ${id} AND ${schema.rolePermissions.permission} = 'report.view'`);
    await syncRbac(h.db);
    const left = await h.db.select().from(schema.rolePermissions).where(eq(schema.rolePermissions.roleId, id));
    expect(left.map((g) => g.permission)).not.toContain('report.view');
    await h.db.insert(schema.rolePermissions).values({ roleId: id, permission: 'report.view' });
  });
});

describe('app access & enforcement', () => {
  it('signs a staff member into only the apps their roles allow', async () => {
    await insertStaff(h.db, 'editor@staff.test', 'CONTENT_EDITOR', PW);
    const r = await supertest(h.app).post('/api/admin/auth/login').set(H).send({ email: 'editor@staff.test', password: PW });
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/Operations/);
    const c = await supertest(h.app).post('/api/cms/admin/auth/login').set(H).send({ email: 'editor@staff.test', password: PW });
    expect(c.status).toBe(200);
    // One person, both apps: Super Admin signs in to each separately; cookies don't cross over.
    await insertStaff(h.db, 'both@staff.test', 'SUPER_ADMIN', PW);
    const a = supertest.agent(h.app);
    expect((await a.post('/api/admin/auth/login').set(H).send({ email: 'both@staff.test', password: PW })).status).toBe(200);
    expect((await a.get('/api/cms/admin/auth/me')).status).toBe(401);
    expect((await a.post('/api/cms/admin/auth/login').set(H).send({ email: 'both@staff.test', password: PW })).status).toBe(200);
    expect((await a.get('/api/cms/admin/auth/me')).body.user.role).toBe('SUPER_ADMIN');
  });

  it('checks permissions, not role names, on every endpoint', async () => {
    const analyst = await ops('analyst@staff.test', 'REPORTING_ANALYST');
    expect((await analyst.get('/api/admin/dashboard')).status).toBe(200);
    expect((await analyst.get('/api/admin/reports')).status).toBe(200);
    expect((await analyst.get('/api/admin/bookings')).status).toBe(403);
    expect((await analyst.get('/api/admin/customers')).status).toBe(403);
    expect((await analyst.get('/api/admin/audit-logs')).status).toBe(403);
    const me = (await analyst.get('/api/admin/auth/me')).body.admin;
    expect(me.roles).toEqual([{ code: 'REPORTING_ANALYST', name: 'Reporting Analyst' }]);
    expect(me.permissions).toEqual(['dashboard.view', 'ops.access', 'report.view']);

    // A permission granted to the role takes effect without signing in again.
    await h.db.insert(schema.rolePermissions).values({ roleId: await roleId('REPORTING_ANALYST'), permission: 'booking.view' });
    const { invalidatePermissionCache } = await import('../../src/modules/identity/rbac.service');
    invalidatePermissionCache();
    expect((await analyst.get('/api/admin/bookings')).status).toBe(200);
    await h.db.delete(schema.rolePermissions).where(sql`${schema.rolePermissions.permission} = 'booking.view' AND ${schema.rolePermissions.roleId} = ${await roleId('REPORTING_ANALYST')}`);
    invalidatePermissionCache();
  });
});

describe('staff administration', () => {
  it('ends sessions when a person is disabled or their roles change', async () => {
    const root = await ops('root@staff.test', 'SUPER_ADMIN');
    const victim = await ops('victim@staff.test', 'BOOKING_EXECUTIVE');
    const vid = (await victim.get('/api/admin/auth/me')).body.admin.id;
    expect((await victim.get('/api/admin/bookings')).status).toBe(200);
    expect((await root.patch(`/api/admin/users/${vid}`).send({ roleIds: [await roleId('CUSTOMER_SUPPORT')] })).status).toBe(200);
    expect((await victim.get('/api/admin/bookings')).status).toBe(401); // token version bumped
    const again = await ops('victim2@staff.test', 'BOOKING_EXECUTIVE');
    const v2 = (await again.get('/api/admin/auth/me')).body.admin.id;
    expect((await root.patch(`/api/admin/users/${v2}`).send({ isActive: false })).status).toBe(200);
    expect((await again.get('/api/admin/dashboard')).status).toBe(401);
  });

  it('blocks privilege escalation', async () => {
    // A custom role that may manage staff but holds nothing else of value.
    const root = await ops('root2@staff.test', 'SUPER_ADMIN');
    const created = await root.post('/api/admin/roles').send({ code: 'HR_ADMIN', name: 'HR admin', permissions: ['ops.access', 'staff.manage', 'dashboard.view', 'report.view'] });
    expect(created.status).toBe(201);
    const hr = await ops('hr@staff.test', 'HR_ADMIN');
    const hrId = (await hr.get('/api/admin/auth/me')).body.admin.id;
    const create = (roles: string[]) => hr.post('/api/admin/users').send({ email: `${randomUUID()}@staff.test`, fullName: 'New Person', password: PW, roleIds: roles });
    expect((await create([await roleId('FINANCE_MANAGER')])).status).toBe(403); // holds no finance permissions
    expect((await create([await roleId('SUPER_ADMIN')])).status).toBe(403);
    expect((await create([await roleId('REPORTING_ANALYST')])).status).toBe(201); // subset of what HR holds
    expect((await hr.patch(`/api/admin/users/${hrId}`).send({ roleIds: [await roleId('SUPER_ADMIN')] })).status).toBe(409); // never yourself
    const rootId = (await root.get('/api/admin/auth/me')).body.admin.id;
    expect((await hr.patch(`/api/admin/users/${rootId}`).send({ password: 'new-password-1234' })).status).toBe(403); // can't touch a Super Admin
    expect((await hr.post('/api/admin/roles').send({ code: 'SNEAKY', name: 'x', permissions: ['refund.process'] })).status).toBe(403); // no rbac.manage
  });

  it('manages roles with guard rails', async () => {
    const root = await ops('root3@staff.test', 'SUPER_ADMIN');
    const list = await root.get('/api/admin/roles');
    expect(list.body.roles.find((r: any) => r.code === 'SUPER_ADMIN')).toMatchObject({ allPermissions: true, isSystem: true });
    expect(list.body.catalogue.length).toBe(PERMISSIONS.length);
    expect((await root.patch(`/api/admin/roles/${await roleId('SUPER_ADMIN')}`).send({ permissions: [] })).status).toBe(409);
    expect((await root.del(`/api/admin/roles/${await roleId('FINANCE_MANAGER')}`)).status).toBe(409);
    expect((await root.post('/api/admin/roles').send({ code: 'MIXED', name: 'Mixed', permissions: ['b2b.access'] })).status).toBe(400); // agency permission on a staff role
    const custom = await root.post('/api/admin/roles').send({ code: 'NIGHT_DESK', name: 'Night desk', permissions: ['ops.access', 'booking.view'] });
    const upd = await root.patch(`/api/admin/roles/${custom.body.id}`).send({ permissions: ['ops.access', 'booking.view', 'booking.reconcile'] });
    expect(upd.body).toMatchObject({ added: ['booking.reconcile'], removed: [] });
    await insertStaff(h.db, 'night@staff.test', 'NIGHT_DESK', PW);
    expect((await root.del(`/api/admin/roles/${custom.body.id}`)).status).toBe(409); // still assigned
    const audits = await h.db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'rbac.role.update'));
    expect(audits.at(-1)?.actorType).toBe('staff');
  });
});

describe('maker-checker', () => {
  async function pendingRefund(email: string) {
    const s = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(40), tripType: 'ONE_WAY', adults: 1, children: 0 });
    const c = await h
      .post('/api/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Hari', lastName: 'Karki', gender: 'MALE', nationality: 'NP' }], contact: { name: 'Hari Karki', email, phone: '9851000001' } });
    const ref = c.body.booking.reference;
    const init = await h.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
    const mref = new URL(init.body.initiation.url).pathname.split('/').pop();
    await h.agent.post(`/api/payments/dev/checkout/${mref}`).type('form').send({ outcome: 'SUCCESS' });
    await h.get(`/api/payments/callback/dev/${mref}`);
    await waitFor(async () => (await h.get(`/api/bookings/${ref}`)).body.booking, (x) => x.status === 'TICKETED');
    await h.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Plans changed' });
    const desk = await ops(`desk-${randomUUID()}@staff.test`, 'BOOKING_EXECUTIVE');
    await desk.post(`/api/admin/bookings/${ref}/cancellation`).send({ approve: true, note: 'Cancelled with airline', refundAmount: 1000 });
    const [rf] = await h.db.select().from(schema.refunds).innerJoin(schema.bookings, eq(schema.bookings.id, schema.refunds.bookingId)).where(eq(schema.bookings.reference, ref));
    const approver = await ops(`approver-${randomUUID()}@staff.test`, 'FINANCE_MANAGER');
    expect((await approver.post(`/api/admin/refunds/${rf.refunds.id}/approve`).send({})).status).toBe(200);
    return { ref, refundId: rf.refunds.id };
  }

  it('rejection needs a reason and leaves the refund pending; requester can withdraw', async () => {
    const maker = await ops('maker@staff.test', 'FINANCE_EXECUTIVE');
    const checker = await ops('checker@staff.test', 'FINANCE_MANAGER');
    const { ref, refundId } = await pendingRefund('mc1@example.com');
    const a = (await maker.post(`/api/admin/refunds/${refundId}/process`).send({ gatewayReference: 'GW-1' })).body.approval;
    expect((await maker.get('/api/admin/approvals')).body.approvals.map((x: any) => x.id)).toContain(a.id); // own requests visible without approval.decide
    expect((await checker.post(`/api/admin/approvals/${a.id}/reject`).send({})).status).toBe(400);
    expect((await checker.post(`/api/admin/approvals/${a.id}/reject`).send({ note: 'Gateway shows no refund yet' })).body.approval.status).toBe('REJECTED');
    expect((await h.get(`/api/bookings/${ref}`)).body.booking.status).toBe('REFUND_PENDING');
    const b = (await maker.post(`/api/admin/refunds/${refundId}/process`).send({ gatewayReference: 'GW-2' })).body.approval;
    expect((await checker.post(`/api/admin/approvals/${b.id}/cancel`).send({})).status).toBe(409); // not theirs
    expect((await maker.post(`/api/admin/approvals/${b.id}/cancel`).send({})).body.approval.status).toBe('CANCELLED');
  });

  it('only a Super Admin can switch a rule off; then the action runs directly', async () => {
    const lead = await ops('lead@staff.test', ['FINANCE_MANAGER', 'OPERATIONS_MANAGER']);
    await h.db.insert(schema.rolePermissions).values({ roleId: await roleId('FINANCE_MANAGER'), permission: 'rbac.manage' }).onConflictDoNothing();
    const { invalidatePermissionCache } = await import('../../src/modules/identity/rbac.service');
    invalidatePermissionCache();
    expect((await lead.patch('/api/admin/approval-policies/refund.process').send({ enabled: false })).status).toBe(403);
    const root = await ops('root4@staff.test', 'SUPER_ADMIN');
    expect((await root.patch('/api/admin/approval-policies/refund.process').send({ enabled: true, minAmount: 50000 })).status).toBe(200);
    const { ref, refundId } = await pendingRefund('mc2@example.com');
    const r = await lead.post(`/api/admin/refunds/${refundId}/process`).send({ gatewayReference: 'GW-3' });
    expect(r.status).toBe(200); // NPR 1,000 is under the threshold
    expect((await h.get(`/api/bookings/${ref}`)).body.booking.status).toBe('REFUNDED');
    expect((await lead.patch('/api/admin/approval-policies/refund.process').send({ enabled: true, minAmount: 0 })).status).toBe(200); // tightening is allowed
    await h.db.delete(schema.rolePermissions).where(sql`${schema.rolePermissions.permission} = 'rbac.manage' AND ${schema.rolePermissions.roleId} = ${await roleId('FINANCE_MANAGER')}`);
    invalidatePermissionCache();
  });
});

describe('agencies & YatraHyve Business sign-in', () => {
  it('agencies still applying see only their application; approval opens the portal; suspension ends access', async () => {
    const mgr = await ops('agencies@staff.test', 'AGENCY_MANAGER');
    const support = await ops('support-ag@staff.test', 'CUSTOMER_SUPPORT');
    expect((await support.post('/api/admin/agencies').send({ legalName: 'Nope', email: 'x@y.test' })).status).toBe(403);
    const a = (await mgr.post('/api/admin/agencies').send({ legalName: 'Himalayan Treks Pvt. Ltd.', tradeName: 'Himalayan Treks', panVatNumber: '601234567', email: 'ops@himalayantreks.test' })).body.agency;
    expect(a).toMatchObject({ status: 'PENDING', code: expect.stringMatching(/^AG\d{5}$/) });
    expect((await mgr.post(`/api/admin/agencies/${a.id}/users`).send({ email: 'owner@himalayantreks.test', fullName: 'Pemba Sherpa', password: PW, roles: ['AGENCY_ADMIN'] })).status).toBe(201);

    const portal = supertest.agent(h.app);
    const login = () => portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@himalayantreks.test', password: PW });
    // 5.1: a pending agency can sign in to follow its application, but not do business.
    expect((await login()).status).toBe(200);
    expect((await portal.get('/api/b2b/wallet')).status).toBe(403);
    expect((await mgr.post(`/api/admin/agencies/${a.id}/status`).send({ status: 'APPROVED', reason: 'skip review' })).status).toBe(409);
    await mgr.post(`/api/admin/agencies/${a.id}/status`).send({ status: 'UNDER_REVIEW', reason: 'Documents received' });
    // Approval needs the required documents on file and accepted.
    expect((await mgr.post(`/api/admin/agencies/${a.id}/status`).send({ status: 'APPROVED', reason: 'PAN verified' })).status).toBe(409);
    for (const kind of ['REGISTRATION_CERTIFICATE', 'PAN_VAT_CERTIFICATE']) {
      const d = await mgr.agent.post(`/api/admin/agencies/${a.id}/documents?kind=${kind}`).set(H).set('Content-Type', 'application/pdf').send(Buffer.from('%PDF-1.4 test'));
      expect(d.status).toBe(201);
      await mgr.post(`/api/admin/agencies/${a.id}/documents/${d.body.document.id}/review`).send({ decision: 'ACCEPTED' });
    }
    expect((await mgr.post(`/api/admin/agencies/${a.id}/status`).send({ status: 'APPROVED', reason: 'PAN verified' })).status).toBe(200);
    const ok = await login();
    expect(ok.status).toBe(200);
    expect(ok.body.user.agency).toMatchObject({ id: a.id, status: 'APPROVED' });
    expect(ok.body.user.permissions).toContain('b2b.booking.create');
    expect((await portal.get('/api/b2b/auth/me')).status).toBe(200);
    // Staff cookies don't open the portal; the portal cookie doesn't open Operations.
    expect((await mgr.get('/api/b2b/auth/me')).status).toBe(401);
    expect((await portal.get('/api/admin/dashboard')).status).toBe(401);

    await mgr.post(`/api/admin/agencies/${a.id}/status`).send({ status: 'SUSPENDED', reason: 'Unpaid balance' });
    const me = await portal.get('/api/b2b/auth/me');
    expect(me.status).toBe(403);
    expect(me.body.error.message).toMatch(/suspended/);
    const detail = (await mgr.get(`/api/admin/agencies/${a.id}`)).body;
    expect(detail.history.map((x: any) => x.toStatus)).toEqual(['SUSPENDED', 'APPROVED', 'UNDER_REVIEW', 'PENDING']);
    expect(detail.users[0].roles).toEqual([{ code: 'AGENCY_ADMIN', name: 'Agency Admin' }]);
  });
});

describe('legacy account migration (0003/0004)', () => {
  it('merges an email that had both an Operations and a CMS account', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = path.resolve(__dirname, '../../drizzle');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const pg = new PGlite();
    const run = async (f: string) => {
      for (const stmt of fs.readFileSync(path.join(dir, f), 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await pg.exec(stmt);
    };
    for (const f of files.filter((x) => x < '0003')) await run(f);
    const opsId = randomUUID();
    const cmsDup = randomUUID();
    const cmsOnly = randomUUID();
    await pg.exec(`
      insert into admin_users (id, email, password_hash, full_name, role) values ('${opsId}', 'same@x.test', 'ops-hash', 'Same Person', 'FINANCE');
      insert into cms_users (id, email, password_hash, full_name, role) values ('${cmsDup}', 'same@x.test', 'cms-hash', 'Same Person', 'MARKETING_MANAGER'),
                                                                                ('${cmsOnly}', 'writer@x.test', 'w-hash', 'Writer', 'CONTENT_EDITOR');
      insert into cms_entries (type, title, status, data, created_by, updated_by) values ('banner', 'B', 'DRAFT', '{}', '${cmsDup}', '${cmsOnly}');`);
    for (const f of files.filter((x) => x >= '0003')) await run(f);
    const staff = (await pg.query<{ id: string; email: string; password_hash: string; roles: string }>(
      `select s.id, s.email, s.password_hash, string_agg(r.code, ',' order by r.code) roles from staff_users s join staff_user_roles sr on sr.staff_user_id = s.id join roles r on r.id = sr.role_id group by 1,2,3 order by 2`,
    )).rows;
    expect(staff).toEqual([
      { id: opsId, email: 'same@x.test', password_hash: 'ops-hash', roles: 'FINANCE_MANAGER,MARKETING_MANAGER' },
      { id: cmsOnly, email: 'writer@x.test', password_hash: 'w-hash', roles: 'CONTENT_EDITOR' },
    ]);
    const entry = (await pg.query<{ created_by: string; updated_by: string }>('select created_by, updated_by from cms_entries')).rows[0];
    expect(entry).toEqual({ created_by: opsId, updated_by: cmsOnly });
    await pg.close();
  });
});
