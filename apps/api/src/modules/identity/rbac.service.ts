import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  APPROVAL_ACTIONS,
  CMS_AREAS,
  CMS_CAPABILITIES,
  DEFAULT_ROLES,
  PERMISSIONS,
  isPermission,
  permissionsFor,
  type Permission,
  type PermissionAudience,
} from '@yatrahyve/shared';
import type { Db, Tx } from '../../db/client';
import { db, schema } from '../../db/client';
import { logger } from '../../core/logger';
import { AppError } from '../../core/errors';

export const SUPER_ADMIN = 'SUPER_ADMIN';

/**
 * Idempotent RBAC bootstrap, run at boot and by the seed/test harness:
 *  1. sync the permission catalogue from code (new ones added, removed ones marked retired);
 *  2. create any default role that doesn't exist yet;
 *  3. apply default grants to roles never seeded (seeded_at IS NULL) — afterwards the role is data;
 *     a permission new to the catalogue is granted once to the seeded system roles whose defaults list it;
 *  4. carry over a customised legacy CMS permission matrix (cms_settings.permissions) once;
 *  5. create missing approval policies with their default.
 */
export async function syncRbac(d: Db = db()): Promise<void> {
  await d.transaction(async (tx) => {
    const known = new Set((await tx.select({ code: schema.permissions.code }).from(schema.permissions)).map((p) => p.code));
    // Only on an upgrade: a fresh catalogue means nothing has been seeded yet.
    const added = known.size ? PERMISSIONS.map((p) => p.code as string).filter((c) => !known.has(c)) : [];
    for (const p of PERMISSIONS) {
      const sensitive = 'sensitive' in p ? !!p.sensitive : false;
      await tx
        .insert(schema.permissions)
        .values({ code: p.code, audience: p.audience, groupName: p.group, label: p.label, sensitive })
        .onConflictDoUpdate({ target: schema.permissions.code, set: { audience: p.audience, groupName: p.group, label: p.label, sensitive, retiredAt: null } });
    }
    const codes = PERMISSIONS.map((p) => p.code as string);
    await tx.update(schema.permissions).set({ retiredAt: new Date() }).where(and(sql`${schema.permissions.code} NOT IN (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})`, isNull(schema.permissions.retiredAt)));

    const existing = await tx.select().from(schema.roles).where(isNull(schema.roles.agencyId));
    const byCode = new Map(existing.map((r) => [r.code, r]));
    for (const seed of DEFAULT_ROLES) {
      let role = byCode.get(seed.code);
      if (!role) {
        [role] = await tx.insert(schema.roles).values({ code: seed.code, name: seed.name, description: seed.description, audience: seed.audience, isSystem: seed.system }).returning();
        byCode.set(seed.code, role);
      }
      if (!role.seededAt) {
        if (seed.permissions.length) {
          await tx.insert(schema.rolePermissions).values(seed.permissions.map((permission) => ({ roleId: role!.id, permission }))).onConflictDoNothing();
        }
        await tx.update(schema.roles).set({ seededAt: new Date(), description: role.description ?? seed.description }).where(eq(schema.roles.id, role.id));
      } else {
        // An already-configured role gets permissions introduced since, once; removing them later sticks.
        const fresh = seed.permissions.filter((c) => added.includes(c));
        if (fresh.length) await tx.insert(schema.rolePermissions).values(fresh.map((permission) => ({ roleId: role!.id, permission }))).onConflictDoNothing();
      }
    }

    await migrateLegacyCmsMatrix(tx, byCode);

    for (const [action, def] of Object.entries(APPROVAL_ACTIONS)) {
      await tx.insert(schema.approvalPolicies).values({ action, enabled: def.defaultEnabled }).onConflictDoNothing();
    }
  });
  invalidatePermissionCache();
}

/** The CMS used to keep its role → permission matrix as JSON. Apply it to the new roles once, then remove it. */
async function migrateLegacyCmsMatrix(tx: Tx, byCode: Map<string, { id: string }>) {
  const [row] = await tx.select().from(schema.cmsSettings).where(eq(schema.cmsSettings.key, 'permissions'));
  if (!row) return;
  const matrix = (row.value ?? {}) as Record<string, { areas?: string[]; capabilities?: string[]; ownOnly?: boolean }>;
  for (const [legacyRole, policy] of Object.entries(matrix)) {
    if (legacyRole === 'SUPER_ADMIN') continue; // became CMS_ADMIN, which always holds everything in the CMS
    const role = byCode.get(legacyRole);
    if (!role) continue;
    await setCmsPolicy(tx, role.id, {
      areas: (policy.areas ?? []).filter((a) => (CMS_AREAS as readonly string[]).includes(a)),
      capabilities: (policy.capabilities ?? []).filter((c) => (CMS_CAPABILITIES as readonly string[]).includes(c)),
      ownOnly: !!policy.ownOnly,
    });
  }
  await tx.delete(schema.cmsSettings).where(eq(schema.cmsSettings.key, 'permissions'));
  logger.info('Migrated the legacy CMS permission matrix into role permissions');
}

/** CMS-only permission codes for a CMS policy (areas + capabilities + own-only flag). */
export function cmsPolicyToPermissions(p: { areas: readonly string[]; capabilities: readonly string[]; ownOnly: boolean }): Permission[] {
  const out: string[] = ['cms.access', ...p.areas.map((a) => `cms.area.${a}`), ...p.capabilities.map((c) => `cms.${c}`)];
  if (!p.ownOnly) out.push('cms.content.edit_any');
  return out.filter(isPermission);
}

/** Replace only the cms.* grants of a role, leaving its other permissions alone. */
export async function setCmsPolicy(tx: Tx, roleId: string, p: { areas: readonly string[]; capabilities: readonly string[]; ownOnly: boolean }) {
  await tx.delete(schema.rolePermissions).where(and(eq(schema.rolePermissions.roleId, roleId), sql`${schema.rolePermissions.permission} LIKE 'cms.%'`));
  const perms = cmsPolicyToPermissions(p);
  if (perms.length) await tx.insert(schema.rolePermissions).values(perms.map((permission) => ({ roleId, permission })));
}

// ---------------------------------------------------------------- effective permissions

export interface ResolvedRoles {
  roles: { id: string; code: string; name: string }[];
  permissions: Set<Permission>;
}

const cache = new Map<string, { at: number; value: ResolvedRoles }>();
const CACHE_MS = 2_000;
export const invalidatePermissionCache = () => cache.clear();

async function resolve(kind: 'staff' | 'agency', principalId: string): Promise<ResolvedRoles> {
  const key = `${kind}:${principalId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const link = kind === 'staff' ? schema.staffUserRoles : schema.agencyUserRoles;
  const owner = kind === 'staff' ? schema.staffUserRoles.staffUserId : schema.agencyUserRoles.agencyUserId;
  const audience: PermissionAudience = kind === 'staff' ? 'STAFF' : 'AGENCY';
  const rows = await db()
    .select({ id: schema.roles.id, code: schema.roles.code, name: schema.roles.name, audience: schema.roles.audience })
    .from(link)
    .innerJoin(schema.roles, eq(schema.roles.id, link.roleId))
    .where(eq(owner, principalId));
  const roles = rows.filter((r) => r.audience === audience);
  const permissions = new Set<Permission>();
  if (roles.some((r) => r.code === SUPER_ADMIN) && kind === 'staff') {
    for (const p of permissionsFor('STAFF')) permissions.add(p);
  } else if (roles.length) {
    const grants = await db()
      .select({ permission: schema.rolePermissions.permission })
      .from(schema.rolePermissions)
      .innerJoin(schema.permissions, eq(schema.permissions.code, schema.rolePermissions.permission))
      .where(and(inArray(schema.rolePermissions.roleId, roles.map((r) => r.id)), isNull(schema.permissions.retiredAt), eq(schema.permissions.audience, audience)));
    for (const g of grants) if (isPermission(g.permission)) permissions.add(g.permission);
  }
  const value = { roles: roles.map(({ id, code, name }) => ({ id, code, name })), permissions };
  cache.set(key, { at: Date.now(), value });
  return value;
}

export const resolveStaff = (staffUserId: string) => resolve('staff', staffUserId);
export const resolveAgencyUser = (agencyUserId: string) => resolve('agency', agencyUserId);

// ---------------------------------------------------------------- privilege-escalation guard

/**
 * A person may only hand out what they hold: every permission of every role being granted (or
 * added to a role) must already be theirs. Super Admin passes; only Super Admin can grant Super Admin.
 */
export async function assertCanGrant(actor: ResolvedRoles, roleIds: string[]) {
  if (!roleIds.length) return;
  const actorIsSuper = actor.roles.some((r) => r.code === SUPER_ADMIN);
  const targets = await db().select().from(schema.roles).where(inArray(schema.roles.id, roleIds));
  if (targets.length !== new Set(roleIds).size) throw new AppError('VALIDATION_ERROR', 'Unknown role');
  if (actorIsSuper) return;
  if (targets.some((r) => r.code === SUPER_ADMIN)) throw new AppError('FORBIDDEN', 'Only a Super Admin can grant Super Admin');
  const grants = await db().select().from(schema.rolePermissions).where(inArray(schema.rolePermissions.roleId, roleIds));
  assertHoldsAll(actor, grants.map((g) => g.permission));
}

export function assertHoldsAll(actor: ResolvedRoles, perms: string[]) {
  if (actor.roles.some((r) => r.code === SUPER_ADMIN)) return;
  const missing = [...new Set(perms)].filter((p) => !actor.permissions.has(p as Permission));
  if (missing.length) throw new AppError('FORBIDDEN', `You can't grant permissions you don't hold: ${missing.slice(0, 5).join(', ')}`);
}
