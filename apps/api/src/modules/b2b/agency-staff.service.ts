/**
 * Agency staff accounts in YatraHyve Business (5.7, `b2b.users.manage`). An agency adds its own staff with a
 * role and a temporary password shown once, changes roles, disables and re-enables accounts, and issues a new
 * temporary password. It always keeps at least one active Agency Admin, and nobody changes their own access.
 * Changes apply on the next request: permissions are read per request, and disabling or resetting signs out.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AGENCY_STAFF_ROLES, AGENCY_STAFF_ROLE_HELP, CORPORATE_ONLY_STAFF_ROLES, type AgencyStaffList, type AgencyStaffMember, type AgencyStaffRole } from '@yatrahyve/shared';
import type { Tx } from '../../db/client';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { hashPassword } from '../auth/auth';
import { createAgencyUser } from '../identity/agency.service';
import { roleIdsByCode } from '../identity/staff.service';
import { invalidatePermissionCache } from '../identity/rbac.service';
import { tempPassword, usersOf } from './sub-agents.service';

const U = schema.agencyUsers;

/** Roles this account can give: company-only roles (Travel Approver) only in a company (7.7). */
async function staffRolesFor(agencyId: string): Promise<AgencyStaffRole[]> {
  const [a] = await db().select({ t: schema.agencies.accountType }).from(schema.agencies).where(eq(schema.agencies.id, agencyId));
  return AGENCY_STAFF_ROLES.filter((r) => a?.t === 'CORPORATE' || !CORPORATE_ONLY_STAFF_ROLES.includes(r));
}

async function assertRole(agencyId: string, role: AgencyStaffRole) {
  if (!(await staffRolesFor(agencyId)).includes(role)) throw new AppError('VALIDATION_ERROR', 'This role is only for company accounts');
}

export async function listStaff(agencyId: string, meId: string): Promise<AgencyStaffList> {
  const [users, locks, roles, allowed] = await Promise.all([
    usersOf(agencyId),
    db().select({ id: U.id, lockedUntil: U.lockedUntil }).from(U).where(eq(U.agencyId, agencyId)),
    db().select({ code: schema.roles.code, name: schema.roles.name }).from(schema.roles).where(inArray(schema.roles.code, [...AGENCY_STAFF_ROLES])),
    staffRolesFor(agencyId),
  ]);
  const now = Date.now();
  const staff: AgencyStaffMember[] = users.map((u) => {
    const locked = locks.find((l) => l.id === u.id)?.lockedUntil;
    return { ...u, you: u.id === meId, lockedUntil: locked && locked.getTime() > now ? locked.toISOString() : null };
  });
  return {
    staff,
    roles: allowed.map((code) => ({ code, name: roles.find((r) => r.code === code)?.name ?? code, help: AGENCY_STAFF_ROLE_HELP[code] })),
  };
}

/** Lock the agency's users so two admins can't both remove the last Agency Admin at once. */
async function lockStaff(tx: Tx, agencyId: string) {
  await tx.execute(sql`select id from agency_users where agency_id = ${agencyId} for update`);
}

async function target(tx: Tx, agencyId: string, meId: string, userId: string) {
  const [u] = await tx.select().from(U).where(and(eq(U.id, userId), eq(U.agencyId, agencyId), isNull(U.deletedAt)));
  if (!u) throw new AppError('NOT_FOUND', 'Staff member not found');
  if (u.id === meId) throw new AppError('VALIDATION_ERROR', 'You can’t change your own access. Ask another Agency Admin.');
  return u;
}

/** Active Agency Admins other than `except`. */
async function otherActiveAdmins(tx: Tx, agencyId: string, except: string): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`count(distinct ${U.id})::int` })
    .from(U)
    .innerJoin(schema.agencyUserRoles, eq(schema.agencyUserRoles.agencyUserId, U.id))
    .innerJoin(schema.roles, eq(schema.roles.id, schema.agencyUserRoles.roleId))
    .where(and(eq(U.agencyId, agencyId), eq(U.isActive, true), isNull(U.deletedAt), eq(schema.roles.code, 'AGENCY_ADMIN'), sql`${U.id} <> ${except}`));
  return r?.n ?? 0;
}

async function isAdmin(tx: Tx, userId: string) {
  const [r] = await tx
    .select({ id: schema.roles.id })
    .from(schema.agencyUserRoles)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.agencyUserRoles.roleId))
    .where(and(eq(schema.agencyUserRoles.agencyUserId, userId), eq(schema.roles.code, 'AGENCY_ADMIN')));
  return !!r;
}

const LAST_ADMIN = 'Your agency needs at least one active Agency Admin. Make someone else an Agency Admin first.';

async function view(agencyId: string, meId: string, userId: string): Promise<AgencyStaffMember> {
  const m = (await listStaff(agencyId, meId)).staff.find((s) => s.id === userId);
  if (!m) throw new AppError('NOT_FOUND', 'Staff member not found');
  return m;
}

export async function inviteStaff(agencyId: string, meId: string, input: { fullName: string; email: string; phone?: string | null; role: AgencyStaffRole }) {
  await assertRole(agencyId, input.role);
  const password = tempPassword();
  const u = await createAgencyUser({ agencyId, email: input.email, fullName: input.fullName, phone: input.phone ?? null, password, roleCodes: [input.role] });
  return { member: await view(agencyId, meId, u.id), temporaryPassword: password };
}

export async function setStaffRole(agencyId: string, meId: string, userId: string, role: AgencyStaffRole) {
  await assertRole(agencyId, role);
  const before = await db().transaction(async (tx) => {
    await lockStaff(tx, agencyId);
    const u = await target(tx, agencyId, meId, userId);
    const wasAdmin = await isAdmin(tx, u.id);
    if (wasAdmin && role !== 'AGENCY_ADMIN' && u.isActive && (await otherActiveAdmins(tx, agencyId, u.id)) === 0) throw new AppError('CONFLICT', LAST_ADMIN);
    const roleIds = await roleIdsByCode(tx, [role], 'AGENCY');
    const old = await tx
      .select({ code: schema.roles.code })
      .from(schema.agencyUserRoles)
      .innerJoin(schema.roles, eq(schema.roles.id, schema.agencyUserRoles.roleId))
      .where(eq(schema.agencyUserRoles.agencyUserId, u.id));
    await tx.delete(schema.agencyUserRoles).where(eq(schema.agencyUserRoles.agencyUserId, u.id));
    await tx.insert(schema.agencyUserRoles).values(roleIds.map((roleId) => ({ agencyUserId: u.id, roleId })));
    await tx.update(U).set({ updatedAt: new Date() }).where(eq(U.id, u.id));
    return old.map((r) => r.code);
  });
  invalidatePermissionCache(); // the new role applies on the next request
  return { member: await view(agencyId, meId, userId), before };
}

/** Turn a staff account off (its sessions end) or back on. */
export async function setStaffActive(agencyId: string, meId: string, userId: string, active: boolean) {
  await db().transaction(async (tx) => {
    await lockStaff(tx, agencyId);
    const u = await target(tx, agencyId, meId, userId);
    if (!active && u.isActive && (await isAdmin(tx, u.id)) && (await otherActiveAdmins(tx, agencyId, u.id)) === 0) throw new AppError('CONFLICT', LAST_ADMIN);
    await tx
      .update(U)
      .set({ isActive: active, updatedAt: new Date(), ...(active ? { failedLogins: 0, lockedUntil: null } : { tokenVersion: sql`${U.tokenVersion} + 1` }) })
      .where(eq(U.id, u.id));
  });
  return view(agencyId, meId, userId);
}

/** A new temporary password, shown once. The old one stops working, the account is unlocked and signed out. */
export async function resetStaffPassword(agencyId: string, meId: string, userId: string) {
  const password = tempPassword();
  const hash = await hashPassword(password);
  await db().transaction(async (tx) => {
    const u = await target(tx, agencyId, meId, userId);
    if (!u.isActive) throw new AppError('CONFLICT', 'Enable the account first');
    await tx
      .update(U)
      .set({ passwordHash: hash, failedLogins: 0, lockedUntil: null, tokenVersion: sql`${U.tokenVersion} + 1`, updatedAt: new Date() })
      .where(eq(U.id, u.id));
  });
  return { member: await view(agencyId, meId, userId), temporaryPassword: password };
}
