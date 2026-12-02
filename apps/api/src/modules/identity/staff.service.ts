import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Env } from '../../config/env';
import type { Db, Tx } from '../../db/client';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { hashPassword } from '../auth/auth';
import { invalidatePermissionCache } from './rbac.service';

export async function roleIdsByCode(d: Tx, codes: readonly string[], audience: 'STAFF' | 'AGENCY' = 'STAFF'): Promise<string[]> {
  if (!codes.length) return [];
  const rows = await d
    .select({ id: schema.roles.id, code: schema.roles.code })
    .from(schema.roles)
    .where(and(inArray(schema.roles.code, [...codes]), eq(schema.roles.audience, audience), isNull(schema.roles.agencyId)));
  const missing = codes.filter((c) => !rows.some((r) => r.code === c));
  if (missing.length) throw new AppError('VALIDATION_ERROR', `Unknown role: ${missing.join(', ')}`);
  return rows.map((r) => r.id);
}

export interface NewStaff {
  email: string;
  fullName: string;
  password: string;
  roleCodes?: readonly string[];
  roleIds?: readonly string[];
  grantedBy?: string | null;
}

/** Create a staff account with roles. Callers are responsible for authorisation (see assertCanGrant). */
export async function createStaff(input: NewStaff, d: Db = db()): Promise<{ id: string }> {
  const email = input.email.trim().toLowerCase();
  return d.transaction(async (tx) => {
    const [exists] = await tx.select({ id: schema.staffUsers.id }).from(schema.staffUsers).where(eq(schema.staffUsers.email, email));
    if (exists) throw new AppError('CONFLICT', 'A staff account with this email already exists');
    const roleIds = [...(input.roleIds ?? []), ...(await roleIdsByCode(tx, input.roleCodes ?? []))];
    const [u] = await tx
      .insert(schema.staffUsers)
      .values({ email, fullName: input.fullName, passwordHash: await hashPassword(input.password) })
      .returning({ id: schema.staffUsers.id });
    if (roleIds.length) await tx.insert(schema.staffUserRoles).values([...new Set(roleIds)].map((roleId) => ({ staffUserId: u.id, roleId, grantedBy: input.grantedBy ?? null })));
    return u;
  });
}

/**
 * Replace a staff member's roles within `scope` (all staff roles, or only the given role ids — e.g.
 * the CMS only touches CMS roles). Ends their sessions so the change applies immediately.
 */
export async function replaceStaffRoles(staffUserId: string, roleIds: string[], opts: { scope?: string[]; grantedBy: string }) {
  await db().transaction(async (tx) => {
    const current = await tx.select().from(schema.staffUserRoles).where(eq(schema.staffUserRoles.staffUserId, staffUserId));
    const inScope = (id: string) => !opts.scope || opts.scope.includes(id);
    const remove = current.filter((c) => inScope(c.roleId) && !roleIds.includes(c.roleId)).map((c) => c.roleId);
    const add = roleIds.filter((id) => !current.some((c) => c.roleId === id));
    if (remove.length) await tx.delete(schema.staffUserRoles).where(and(eq(schema.staffUserRoles.staffUserId, staffUserId), inArray(schema.staffUserRoles.roleId, remove)));
    if (add.length) await tx.insert(schema.staffUserRoles).values(add.map((roleId) => ({ staffUserId, roleId, grantedBy: opts.grantedBy })));
    if (remove.length || add.length) await bumpTokenVersion(tx, staffUserId);
  });
  invalidatePermissionCache();
}

/** Sign the person out everywhere. */
export async function bumpTokenVersion(tx: Tx, staffUserId: string) {
  await tx.update(schema.staffUsers).set({ tokenVersion: sql`${schema.staffUsers.tokenVersion} + 1`, updatedAt: new Date() }).where(eq(schema.staffUsers.id, staffUserId));
}

export async function staffRoleCodes(staffUserId: string): Promise<string[]> {
  const rows = await db()
    .select({ code: schema.roles.code })
    .from(schema.staffUserRoles)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.staffUserRoles.roleId))
    .where(eq(schema.staffUserRoles.staffUserId, staffUserId));
  return rows.map((r) => r.code);
}

/**
 * Bootstrap accounts from env (seed CLI, and on boot for the embedded dev DB):
 * ADMIN_BOOTSTRAP_* → Super Admin; CMS_BOOTSTRAP_* → CMS Administrator (when it's a different email).
 */
export async function ensureBootstrapStaff(d: Db, env: Env): Promise<string[]> {
  const created: string[] = [];
  const wanted: { email?: string; password?: string; fullName: string; role: string }[] = [
    { email: env.ADMIN_BOOTSTRAP_EMAIL, password: env.ADMIN_BOOTSTRAP_PASSWORD, fullName: 'Super Admin', role: 'SUPER_ADMIN' },
    { email: env.CMS_BOOTSTRAP_EMAIL, password: env.CMS_BOOTSTRAP_PASSWORD, fullName: 'CMS Administrator', role: 'CMS_ADMIN' },
  ];
  for (const w of wanted) {
    if (!w.email || !w.password) continue;
    const email = w.email.toLowerCase();
    const [exists] = await d.select({ id: schema.staffUsers.id }).from(schema.staffUsers).where(eq(schema.staffUsers.email, email));
    if (exists) continue;
    await createStaff({ email, fullName: w.fullName, password: w.password, roleCodes: [w.role] }, d);
    created.push(`${email} (${w.role})`);
  }
  return created;
}
