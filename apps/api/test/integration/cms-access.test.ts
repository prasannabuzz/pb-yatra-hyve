/**
 * CMS access (4.6).
 * - Marketing and content roles never reach Operations or finance: their default roles hold only CMS permissions,
 *   Operations refuses them at sign-in, a CMS session opens no Operations route (all of them are walked), and
 *   nothing in the CMS can hand out a non-CMS permission.
 * - CMS user management: an administrator-chosen password must be replaced before anything else; sign out
 *   everywhere; handing over assigned content when someone is disabled; all audited.
 */
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CMS_ROLES, DEFAULT_ROLES } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { createHarness, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
const PASSWORD = 'cms-password-1234';
let h: Harness;

async function login(email: string, password = PASSWORD) {
  const agent = supertest.agent(h.app);
  const r = await agent.post('/api/cms/admin/auth/login').set(H).send({ email, password });
  return {
    r,
    agent,
    get: (u: string) => agent.get(`/api/cms/admin${u}`),
    post: (u: string, b: object = {}) => agent.post(`/api/cms/admin${u}`).set(H).send(b),
    patch: (u: string, b: object = {}) => agent.patch(`/api/cms/admin${u}`).set(H).send(b),
  };
}
async function cmsUser(email: string, role: string | string[]) {
  await insertStaff(h.db, email, role, PASSWORD, `${email.split('@')[0]}`);
  const c = await login(email);
  expect(c.r.status).toBe(200);
  return c;
}
type Cms = Awaited<ReturnType<typeof cmsUser>>;

const lastAudit = async (action: string) => (await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, action)).orderBy(desc(schema.auditLogs.createdAt)).limit(1))[0];

// ---------------------------------------------------------------- every Operations route, from the real router

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
  rawPath?: unknown;
}
function opsRoutes(): { method: string; path: string }[] {
  const out: { method: string; path: string }[] = [];
  const walk = (stack: Layer[], prefix: string) => {
    for (const l of stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) out.push({ method: m.toUpperCase(), path: (prefix + l.route.path).replace(/\/{2,}/g, '/') });
      else if (l.handle.stack) walk(l.handle.stack, prefix + (typeof l.rawPath === 'string' ? l.rawPath : ''));
    }
  };
  walk((h.app as unknown as { router: { stack: Layer[] } }).router.stack, '');
  const id = randomUUID();
  return out
    .filter((r) => r.path.startsWith('/api/admin/') && !['_ALL', 'HEAD', 'OPTIONS'].includes(r.method) && !/\/auth\/(login|logout)$/.test(r.path))
    .map((r) => ({ ...r, path: r.path.replace(/:[A-Za-z]+/g, id).replace(/\*[A-Za-z]+/g, 'x') }));
}

let admin: Cms;

beforeAll(async () => {
  h = await createHarness();
  admin = await cmsUser('admin@access.test', 'CMS_ADMIN');
});

afterAll(async () => {
  await h.close();
});

describe('CMS roles stay out of Operations and finance', () => {
  it('default CMS roles hold only CMS permissions, in the definitions and in the database', async () => {
    for (const code of CMS_ROLES) {
      const def = DEFAULT_ROLES.find((r) => r.code === code)!;
      expect(def.permissions.filter((p) => !p.startsWith('cms.')), code).toEqual([]);
    }
    const rows = await db()
      .select({ code: schema.roles.code, permission: schema.rolePermissions.permission })
      .from(schema.rolePermissions)
      .innerJoin(schema.roles, eq(schema.roles.id, schema.rolePermissions.roleId))
      .where(inArray(schema.roles.code, [...CMS_ROLES]));
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.filter((r) => !r.permission.startsWith('cms.'))).toEqual([]);
  });

  it.each(CMS_ROLES.map((r) => [r]))('%s: Operations refuses the sign-in and every Operations route', async (role) => {
    const email = `${role.toLowerCase()}@sep.test`;
    const c = await cmsUser(email, role);
    // Operations sign-in: refused, and the refusal is audited.
    const ops = await supertest(h.app).post('/api/admin/auth/login').set(H).send({ email, password: PASSWORD });
    expect(ops.status).toBe(403);
    expect((await lastAudit('admin.login_denied'))?.entityId).toBe((await c.get('/auth/me')).body.user.id);

    // The CMS session opens no Operations route (bookings, customers, payments, refunds, ledger, finance, staff…).
    const routes = opsRoutes();
    expect(routes.length).toBeGreaterThan(120);
    const opened: string[] = [];
    for (const r of routes) {
      const res = await c.agent[r.method.toLowerCase() as 'get'](r.path).set(H).send({});
      if (res.status !== 401) opened.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(opened).toEqual([]);

    // Presenting the CMS session as an Operations one doesn't work either: different cookie, different key.
    const cmsCookie = (c.r.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('ey_cms='))!.split(';')[0].slice('ey_cms='.length);
    for (const path of ['/api/admin/auth/me', '/api/admin/finance/summary', '/api/admin/bookings', '/api/admin/customers']) {
      expect((await supertest(h.app).get(path).set('Cookie', `ey_admin=${cmsCookie}`)).status, path).toBe(401);
    }
  });

  it('the CMS can only hand out CMS roles and CMS permissions', async () => {
    // Users screen: CMS roles only.
    const finance = await admin.post('/users', { email: 'sneaky@access.test', fullName: 'Sneaky', role: 'FINANCE_MANAGER', password: 'a-long-password-1' });
    expect(finance.status).toBe(400);
    // Role permissions: areas and actions outside the CMS are rejected…
    const m = (await admin.get('/permissions')).body.matrix;
    const bad = { ...m, MARKETING_MANAGER: { ...m.MARKETING_MANAGER, areas: [...m.MARKETING_MANAGER.areas, 'finance'] } };
    expect((await admin.patch('/permissions', { matrix: bad })).status).toBe(400);
    const badCap = { ...m, MARKETING_MANAGER: { ...m.MARKETING_MANAGER, capabilities: [...m.MARKETING_MANAGER.capabilities, 'refund.process'] } };
    expect((await admin.patch('/permissions', { matrix: badCap })).status).toBe(400);
    // …and saving the full matrix (every CMS permission to every role) still grants nothing outside the CMS.
    const all = Object.fromEntries(Object.keys(m).map((r) => [r, m.CMS_ADMIN]));
    expect((await admin.patch('/permissions', { matrix: all })).status).toBe(200);
    const rows = await db()
      .select({ permission: schema.rolePermissions.permission })
      .from(schema.rolePermissions)
      .innerJoin(schema.roles, eq(schema.roles.id, schema.rolePermissions.roleId))
      .where(inArray(schema.roles.code, [...CMS_ROLES]));
    expect(rows.filter((r) => !r.permission.startsWith('cms.'))).toEqual([]);
    expect((await admin.patch('/permissions', { matrix: m })).status).toBe(200);
  });

  it('a person who also works in Operations is managed only from Operations', async () => {
    const both = await cmsUser('both@access.test', ['MARKETING_MANAGER', 'FINANCE_MANAGER']);
    const id = (await both.get('/auth/me')).body.user.id;
    const listed = (await admin.get('/users')).body.users.find((u: { id: string }) => u.id === id);
    expect(listed).toMatchObject({ cmsOnly: false, role: 'MARKETING_MANAGER' });
    for (const change of [{ password: 'another-password-1' }, { isActive: false }, { role: 'CONTENT_EDITOR' }, { signOut: true }]) {
      expect((await admin.patch(`/users/${id}`, change)).status, JSON.stringify(change)).toBe(403);
    }
    // Their CMS session still opens nothing in Operations: each app has its own session.
    expect((await both.agent.get('/api/admin/finance/summary')).status).toBe(401);
  });
});

describe('CMS user management', () => {
  it('an administrator-chosen password must be replaced before anything else', async () => {
    const created = await admin.post('/users', { email: 'new@access.test', fullName: 'New Editor', role: 'CONTENT_EDITOR', password: 'temporary-pass-1' });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect((await admin.get('/users')).body.users.find((u: { id: string }) => u.id === id)).toMatchObject({ mustChangePassword: true, assignedCount: 0 });

    const u = await login('new@access.test', 'temporary-pass-1');
    expect(u.r.status).toBe(200);
    expect(u.r.body.user.mustChangePassword).toBe(true);
    // Only who-am-I and the password change work.
    expect((await u.get('/auth/me')).status).toBe(200);
    for (const [m, path] of [['get', '/entries?type=page'], ['get', '/dashboard'], ['post', '/preview/token']] as const) {
      const r = m === 'get' ? await u.get(path) : await u.post(path, { path: '/' });
      expect(r.status, path).toBe(403);
      expect(r.body.error.message).toMatch(/own password/);
    }
    expect((await u.post('/entries', { type: 'page', title: 'Sneaky page', data: { body: '<p>x</p>' } })).status).toBe(403);
    expect((await u.post('/auth/password', { currentPassword: 'temporary-pass-1', newPassword: 'temporary-pass-1' })).status).toBe(400);
    expect((await u.post('/auth/password', { currentPassword: 'temporary-pass-1', newPassword: 'my-own-password-9' })).status).toBe(200);
    expect((await u.get('/auth/me')).body.user.mustChangePassword).toBe(false);
    expect((await u.get('/entries?type=page')).status).toBe(200);

    // A reset by the administrator ends their sessions and asks again.
    expect((await admin.patch(`/users/${id}`, { password: 'reset-by-admin-1' })).status).toBe(200);
    expect((await u.get('/entries?type=page')).status).toBe(401);
    const again = await login('new@access.test', 'reset-by-admin-1');
    expect(again.r.body.user.mustChangePassword).toBe(true);
    expect((await lastAudit('cms.user.update'))?.metadata).toMatchObject({ passwordReset: true });
    // An administrator changes their own password from My account, not the users screen.
    const adminId = (await admin.get('/auth/me')).body.user.id;
    expect((await admin.patch(`/users/${adminId}`, { password: 'whatever-pass-12' })).status).toBe(409);
  });

  it('signs a person out everywhere, and hands over their content when they are disabled', async () => {
    const editor = await cmsUser('leaver@access.test', 'CONTENT_EDITOR');
    const manager = await cmsUser('keeper@access.test', 'CONTENT_MANAGER');
    const editorId = (await editor.get('/auth/me')).body.user.id as string;
    const managerId = (await manager.get('/auth/me')).body.user.id as string;
    const ids: string[] = [];
    for (const title of ['Leaver page one', 'Leaver page two']) {
      const c = await editor.post('/entries', { type: 'page', title, data: { body: '<p>x</p>' } });
      expect(c.status).toBe(201);
      ids.push(c.body.entry.id);
    }
    await db().update(schema.cmsEntries).set({ assignedTo: editorId }).where(inArray(schema.cmsEntries.id, ids));
    expect((await admin.get('/users')).body.users.find((u: { id: string }) => u.id === editorId).assignedCount).toBe(2);

    // Sign out everywhere: their session ends; they can sign in again.
    expect((await admin.patch(`/users/${editorId}`, { signOut: true })).status).toBe(200);
    expect((await editor.get('/entries?type=page')).status).toBe(401);
    expect((await lastAudit('cms.user.update'))?.metadata).toMatchObject({ signOut: true });
    const adminId = (await admin.get('/auth/me')).body.user.id;
    expect((await admin.patch(`/users/${adminId}`, { signOut: true })).status).toBe(409);

    // Handing over: only to someone else who is an active CMS user.
    expect((await admin.patch(`/users/${editorId}`, { isActive: false, reassignTo: editorId })).status).toBe(400);
    expect((await admin.patch(`/users/${editorId}`, { isActive: false, reassignTo: randomUUID() })).status).toBe(400);
    const off = await admin.patch(`/users/${editorId}`, { isActive: false, reassignTo: managerId });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.reassigned).toBe(2);
    const rows = await db().select({ assignedTo: schema.cmsEntries.assignedTo }).from(schema.cmsEntries).where(inArray(schema.cmsEntries.id, ids));
    expect(rows.every((r) => r.assignedTo === managerId)).toBe(true);
    expect((await lastAudit('cms.user.update'))?.metadata).toMatchObject({ isActive: false, reassignTo: managerId, reassigned: 2 });
    expect((await login('leaver@access.test')).r.status).toBe(401);
    const list = (await admin.get('/users')).body.users;
    expect(list.find((u: { id: string }) => u.id === editorId)).toMatchObject({ isActive: false, assignedCount: 0 });
    expect(list.find((u: { id: string }) => u.id === managerId).assignedCount).toBe(2);
  });

  it('only people who may manage users see or change them', async () => {
    const marketing = await cmsUser('mk@access.test', 'MARKETING_MANAGER');
    expect((await marketing.get('/users')).status).toBe(403);
    const someone = (await admin.get('/users')).body.users[0].id;
    expect((await marketing.patch(`/users/${someone}`, { signOut: true })).status).toBe(403);
    // A Super Admin's account can't be touched from the CMS (it also works in Operations).
    const root = await opsAgent(h.app, h.db, 'root@access.test', 'SUPER_ADMIN');
    const rootId = (await root.get('/api/admin/auth/me')).body.admin.id;
    const audits = await db().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'cms.user.update'), eq(schema.auditLogs.entityId, rootId)));
    expect((await admin.patch(`/users/${rootId}`, { password: 'take-over-pass-1' })).status).toBe(404); // not a CMS user at all
    expect(audits).toEqual([]);
  });
});
