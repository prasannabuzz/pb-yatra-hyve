import { Router } from 'express';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { APPROVAL_ACTIONS, APPROVAL_STATUSES, PERMISSIONS, isPermission, type ApprovalAction } from '@yatrahyve/shared';
import { db, schema } from '../db/client';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { maskValue } from '../core/mask';
import { hashPassword } from '../modules/auth/auth';
import { requirePermission } from '../modules/identity/staff-auth';
import { assertCanGrant, assertHoldsAll, invalidatePermissionCache, resolveStaff, SUPER_ADMIN } from '../modules/identity/rbac.service';
import { bumpTokenVersion, createStaff, replaceStaffRoles, staffRoleCodes } from '../modules/identity/staff.service';
import { cancelRequest, decide, listApprovals } from '../modules/identity/approvals.service';
import { agencyAdminRoutes } from './agencies.routes';

const uuid = z.string().uuid();
const password = z.string().min(12, 'Use at least 12 characters').max(128);

/**
 * Identity & access management inside YatraHyve Operations (mounted after requireStaff('ops')).
 * Rules: nobody changes their own roles or status; you can only grant what you hold;
 * only a Super Admin can grant/alter Super Admin or switch maker-checker policies off.
 */
export function staffAccessRoutes(): Router {
  const r = Router();
  const actorRoles = (id: string) => resolveStaff(id);

  // ---------------------------------------------------------------- staff accounts
  r.get(
    '/users',
    requirePermission('staff.manage'),
    asyncHandler(async (_req, res) => {
      const users = await db()
        .select({ id: schema.staffUsers.id, email: schema.staffUsers.email, fullName: schema.staffUsers.fullName, isActive: schema.staffUsers.isActive, lastLoginAt: schema.staffUsers.lastLoginAt, lockedUntil: schema.staffUsers.lockedUntil, createdAt: schema.staffUsers.createdAt })
        .from(schema.staffUsers)
        .where(isNull(schema.staffUsers.deletedAt))
        .orderBy(asc(schema.staffUsers.email));
      const links = await db()
        .select({ staffUserId: schema.staffUserRoles.staffUserId, id: schema.roles.id, code: schema.roles.code, name: schema.roles.name })
        .from(schema.staffUserRoles)
        .innerJoin(schema.roles, eq(schema.roles.id, schema.staffUserRoles.roleId));
      res.json({
        users: users.map((u) => {
          const roles = links.filter((l) => l.staffUserId === u.id).map(({ id, code, name }) => ({ id, code, name }));
          return { ...u, roles, role: roles[0]?.code ?? null };
        }),
      });
    }),
  );

  r.post(
    '/users',
    requirePermission('staff.manage'),
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({ email: z.string().trim().toLowerCase().email(), fullName: z.string().trim().min(2).max(120), password, roleIds: z.array(uuid).min(1, 'Give the person at least one role').max(10) }),
        req.body,
      );
      await assertCanGrant(await actorRoles(req.staff!.id), body.roleIds);
      await assertStaffRoles(body.roleIds);
      const u = await createStaff({ email: body.email, fullName: body.fullName, password: body.password, roleIds: body.roleIds, grantedBy: req.staff!.id });
      await audit(req, 'staff.create', { type: 'staff_user', id: u.id }, { email: maskValue(body.email), roleIds: body.roleIds });
      res.status(201).json({ id: u.id });
    }),
  );

  r.patch(
    '/users/:id',
    requirePermission('staff.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(
        z.object({ fullName: z.string().trim().min(2).max(120).optional(), isActive: z.boolean().optional(), roleIds: z.array(uuid).min(1).max(10).optional(), password: password.optional(), unlock: z.boolean().optional() }),
        req.body,
      );
      const self = id === req.staff!.id;
      if (self && (body.roleIds || body.isActive === false)) throw new AppError('CONFLICT', 'You cannot change your own roles or disable yourself');
      const [target] = await db().select().from(schema.staffUsers).where(eq(schema.staffUsers.id, id));
      if (!target || target.deletedAt) throw new AppError('NOT_FOUND', 'Staff member not found');
      const actor = await actorRoles(req.staff!.id);
      const actorIsSuper = actor.roles.some((x) => x.code === SUPER_ADMIN);
      if (!actorIsSuper && (await staffRoleCodes(id)).includes(SUPER_ADMIN)) throw new AppError('FORBIDDEN', 'Only a Super Admin can change a Super Admin');
      if (body.roleIds) {
        await assertStaffRoles(body.roleIds);
        await assertCanGrant(actor, body.roleIds);
        await replaceStaffRoles(id, body.roleIds, { grantedBy: req.staff!.id });
      }
      const endSessions = body.isActive === false || !!body.password;
      await db().transaction(async (tx) => {
        await tx
          .update(schema.staffUsers)
          .set({
            ...(body.fullName ? { fullName: body.fullName } : {}),
            ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
            ...(body.password ? { passwordHash: await hashPassword(body.password) } : {}),
            ...(body.unlock || body.password ? { failedLogins: 0, lockedUntil: null } : {}),
            updatedAt: new Date(),
          })
          .where(eq(schema.staffUsers.id, id));
        if (endSessions) await bumpTokenVersion(tx, id);
      });
      const { password: pw, ...meta } = body;
      await audit(req, 'staff.update', { type: 'staff_user', id }, { ...meta, passwordReset: !!pw });
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- roles & permissions
  r.get(
    '/roles',
    requirePermission('staff.manage', 'rbac.manage'),
    asyncHandler(async (_req, res) => {
      const roles = await db().select().from(schema.roles).where(isNull(schema.roles.agencyId)).orderBy(asc(schema.roles.audience), asc(schema.roles.name));
      const grants = await db().select().from(schema.rolePermissions);
      const members = await db()
        .select({ roleId: schema.staffUserRoles.roleId, n: sql<number>`count(*)::int` })
        .from(schema.staffUserRoles)
        .groupBy(schema.staffUserRoles.roleId);
      res.json({
        roles: roles.map((x) => ({
          id: x.id,
          code: x.code,
          name: x.name,
          description: x.description,
          audience: x.audience,
          isSystem: x.isSystem,
          /** Super Admin always holds every staff permission, including future ones. */
          allPermissions: x.code === SUPER_ADMIN,
          permissions: grants.filter((g) => g.roleId === x.id).map((g) => g.permission).sort(),
          members: members.find((m) => m.roleId === x.id)?.n ?? 0,
        })),
        catalogue: PERMISSIONS,
      });
    }),
  );

  const rolePermsSchema = z.array(z.string().refine(isPermission, 'Unknown permission')).max(PERMISSIONS.length);

  r.post(
    '/roles',
    requirePermission('rbac.manage'),
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({
          code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{2,39}$/, 'Use 3–40 capital letters, digits or _'),
          name: z.string().trim().min(2).max(80),
          description: z.string().trim().max(500).optional(),
          permissions: rolePermsSchema,
        }),
        req.body,
      );
      assertAudience(body.permissions, 'STAFF');
      assertHoldsAll(await actorRoles(req.staff!.id), body.permissions);
      const [exists] = await db().select({ id: schema.roles.id }).from(schema.roles).where(and(eq(schema.roles.code, body.code), isNull(schema.roles.agencyId)));
      if (exists) throw new AppError('CONFLICT', 'A role with this code exists');
      const role = await db().transaction(async (tx) => {
        const [x] = await tx.insert(schema.roles).values({ code: body.code, name: body.name, description: body.description ?? null, audience: 'STAFF', isSystem: false, seededAt: new Date() }).returning();
        if (body.permissions.length) await tx.insert(schema.rolePermissions).values(body.permissions.map((permission) => ({ roleId: x.id, permission })));
        return x;
      });
      await audit(req, 'rbac.role.create', { type: 'role', id: role.id }, { code: body.code, permissions: body.permissions });
      res.status(201).json({ id: role.id });
    }),
  );

  r.patch(
    '/roles/:id',
    requirePermission('rbac.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(z.object({ name: z.string().trim().min(2).max(80).optional(), description: z.string().trim().max(500).nullable().optional(), permissions: rolePermsSchema.optional() }), req.body);
      const [role] = await db().select().from(schema.roles).where(eq(schema.roles.id, id));
      if (!role || role.agencyId) throw new AppError('NOT_FOUND', 'Role not found');
      if (role.code === SUPER_ADMIN) throw new AppError('CONFLICT', 'Super Admin always holds every permission and cannot be edited');
      let added: string[] = [];
      let removed: string[] = [];
      if (body.permissions) {
        assertAudience(body.permissions, role.audience as 'STAFF' | 'AGENCY');
        const current = (await db().select().from(schema.rolePermissions).where(eq(schema.rolePermissions.roleId, id))).map((g) => g.permission);
        added = body.permissions.filter((p) => !current.includes(p));
        removed = current.filter((p) => !body.permissions!.includes(p));
        if (role.audience === 'STAFF') assertHoldsAll(await actorRoles(req.staff!.id), added);
      }
      await db().transaction(async (tx) => {
        if (body.name || body.description !== undefined) {
          await tx.update(schema.roles).set({ ...(body.name ? { name: body.name } : {}), ...(body.description !== undefined ? { description: body.description } : {}), updatedAt: new Date() }).where(eq(schema.roles.id, id));
        }
        if (removed.length) await tx.delete(schema.rolePermissions).where(and(eq(schema.rolePermissions.roleId, id), inArray(schema.rolePermissions.permission, removed)));
        if (added.length) await tx.insert(schema.rolePermissions).values(added.map((permission) => ({ roleId: id, permission })));
      });
      invalidatePermissionCache();
      await audit(req, 'rbac.role.update', { type: 'role', id }, { code: role.code, added, removed, name: body.name });
      res.json({ ok: true, added, removed });
    }),
  );

  r.delete(
    '/roles/:id',
    requirePermission('rbac.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const [role] = await db().select().from(schema.roles).where(eq(schema.roles.id, id));
      if (!role || role.agencyId) throw new AppError('NOT_FOUND', 'Role not found');
      if (role.isSystem) throw new AppError('CONFLICT', 'Built-in roles cannot be deleted (remove their permissions instead)');
      const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.staffUserRoles).where(eq(schema.staffUserRoles.roleId, id));
      const [{ m }] = await db().select({ m: sql<number>`count(*)::int` }).from(schema.agencyUserRoles).where(eq(schema.agencyUserRoles.roleId, id));
      if (n + m > 0) throw new AppError('CONFLICT', `Role is assigned to ${n + m} account(s); reassign them first`);
      await db().delete(schema.roles).where(eq(schema.roles.id, id));
      invalidatePermissionCache();
      await audit(req, 'rbac.role.delete', { type: 'role', id }, { code: role.code });
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- maker-checker policies
  r.get(
    '/approval-policies',
    requirePermission('rbac.manage', 'approval.decide'),
    asyncHandler(async (_req, res) => {
      const rows = await db().select().from(schema.approvalPolicies);
      res.json({
        policies: Object.entries(APPROVAL_ACTIONS).map(([action, def]) => {
          const p = rows.find((x) => x.action === action);
          return { action, label: def.label, permission: def.permission, enabled: p?.enabled ?? def.defaultEnabled, minAmount: p?.minAmount ?? null, updatedAt: p?.updatedAt ?? null };
        }),
      });
    }),
  );

  r.patch(
    '/approval-policies/:action',
    requirePermission('rbac.manage'),
    asyncHandler(async (req, res) => {
      const action = parse(z.enum(Object.keys(APPROVAL_ACTIONS) as [ApprovalAction, ...ApprovalAction[]]), req.params.action);
      const body = parse(z.object({ enabled: z.boolean(), minAmount: z.number().min(0).nullable().optional() }), req.body);
      const [current] = await db().select().from(schema.approvalPolicies).where(eq(schema.approvalPolicies.action, action));
      const weakens = (current?.enabled ?? true) && (!body.enabled || (body.minAmount ?? 0) > (current?.minAmount ?? 0));
      if (weakens && !req.staff!.isSuperAdmin) throw new AppError('FORBIDDEN', 'Only a Super Admin can switch off or loosen an approval rule');
      await db()
        .insert(schema.approvalPolicies)
        .values({ action, enabled: body.enabled, minAmount: body.minAmount ?? null, updatedBy: req.staff!.id })
        .onConflictDoUpdate({ target: schema.approvalPolicies.action, set: { enabled: body.enabled, minAmount: body.minAmount ?? null, updatedBy: req.staff!.id, updatedAt: new Date() } });
      await audit(req, 'rbac.approval_policy.update', { type: 'approval_policy', id: action }, body);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- approvals queue
  r.get(
    '/approvals',
    asyncHandler(async (req, res) => {
      const { status } = parse(z.object({ status: z.enum([...APPROVAL_STATUSES, 'ALL']).default('PENDING') }), req.query);
      const rows = await listApprovals(status);
      const me = req.staff!;
      const visible = me.permissions.has('approval.decide') ? rows : rows.filter((x) => x.approval.requestedBy === me.id);
      res.json({
        approvals: visible.map((x) => {
          const def = APPROVAL_ACTIONS[x.approval.action as ApprovalAction];
          const mine = x.approval.requestedBy === me.id;
          return {
            ...x.approval,
            actionLabel: def?.label ?? x.approval.action,
            requestedByName: x.requestedByName,
            decidedByName: x.decidedByName,
            mine,
            canDecide: x.approval.status === 'PENDING' && !mine && me.permissions.has('approval.decide') && !!def && me.permissions.has(def.permission),
          };
        }),
      });
    }),
  );

  const note = z.object({ note: z.string().trim().max(500).optional() });
  r.post(
    '/approvals/:id/approve',
    asyncHandler(async (req, res) => {
      const body = parse(note, req.body ?? {});
      res.json({ approval: await decide(req, parse(uuid, req.params.id), true, body.note ?? null) });
    }),
  );
  r.post(
    '/approvals/:id/reject',
    asyncHandler(async (req, res) => {
      const body = parse(note, req.body ?? {});
      res.json({ approval: await decide(req, parse(uuid, req.params.id), false, body.note ?? null) });
    }),
  );
  r.post(
    '/approvals/:id/cancel',
    asyncHandler(async (req, res) => {
      res.json({ approval: await cancelRequest(req, parse(uuid, req.params.id)) });
    }),
  );

  // ---------------------------------------------------------------- agencies (foundation)
  r.use('/agencies', agencyAdminRoutes());

  return r;
}

async function assertStaffRoles(roleIds: string[]) {
  const rows = await db().select({ audience: schema.roles.audience }).from(schema.roles).where(inArray(schema.roles.id, roleIds));
  if (rows.length !== new Set(roleIds).size || rows.some((x) => x.audience !== 'STAFF')) throw new AppError('VALIDATION_ERROR', 'Only staff roles can be given to staff');
}

function assertAudience(perms: string[], audience: 'STAFF' | 'AGENCY') {
  const wrong = perms.filter((p) => PERMISSIONS.find((d) => d.code === p)?.audience !== audience);
  if (wrong.length) throw new AppError('VALIDATION_ERROR', `Not a ${audience.toLowerCase()} permission: ${wrong.join(', ')}`);
}
