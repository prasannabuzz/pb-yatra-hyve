import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import {
  CMS_AREAS,
  CMS_CAPABILITIES,
  CMS_ROLES,
  CMS_TYPE_AREA,
  type CmsArea,
  type CmsCapability,
  type CmsPermissionMatrix,
  type CmsRole,
  type CmsRolePolicy,
  type CmsType,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { STAFF_COOKIES, requireStaff, type StaffActor } from '../identity/staff-auth';
import { invalidatePermissionCache, setCmsPolicy } from '../identity/rbac.service';

const STAFF_COOKIES_CMS = STAFF_COOKIES.cms;

export const CMS_COOKIE = STAFF_COOKIES_CMS;
export const CMS_PREVIEW_COOKIE = 'ey_cms_preview';

/**
 * The CMS view of a staff member. `policy` is derived from their cms.* permissions, so the content
 * workflow code keeps asking "may this person edit banners / publish / approve?" in CMS terms.
 */
export interface CmsActor {
  sub: string;
  email: string;
  fullName: string;
  /** The person's CMS role (for display), or SUPER_ADMIN. Null when CMS access comes from a custom role. */
  role: CmsRole | 'SUPER_ADMIN' | null;
  /** Holds CMS Administrator (or Super Admin): may manage other CMS administrators. */
  isCmsAdmin: boolean;
  policy: CmsRolePolicy;
  roles: { code: string; name: string }[];
  mustChangePassword: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    cms?: CmsActor;
  }
}

export function policyFromPermissions(perms: ReadonlySet<string>): CmsRolePolicy {
  return {
    areas: CMS_AREAS.filter((a) => perms.has(`cms.area.${a}`)),
    capabilities: CMS_CAPABILITIES.filter((c) => perms.has(`cms.${c}`)),
    ownOnly: !perms.has('cms.content.edit_any'),
  };
}

export function toCmsActor(s: StaffActor): CmsActor {
  const codes = s.roles.map((r) => r.code);
  const role = s.isSuperAdmin ? 'SUPER_ADMIN' : ((CMS_ROLES.find((c) => codes.includes(c)) as CmsRole | undefined) ?? null);
  return {
    sub: s.id,
    email: s.email,
    fullName: s.fullName,
    role,
    isCmsAdmin: s.isSuperAdmin || codes.includes('CMS_ADMIN'),
    policy: policyFromPermissions(s.permissions),
    roles: s.roles.map(({ code, name }) => ({ code, name })),
    mustChangePassword: s.mustChangePassword,
  };
}

// ------------------------------------------------------------------ permission matrix (CMS roles only)

/** Role → CMS policy for the CMS's own roles, read from role permissions. */
export async function getPermissionMatrix(): Promise<CmsPermissionMatrix> {
  const rows = await db()
    .select({ code: schema.roles.code, permission: schema.rolePermissions.permission })
    .from(schema.roles)
    .leftJoin(schema.rolePermissions, eq(schema.rolePermissions.roleId, schema.roles.id))
    .where(and(inArray(schema.roles.code, [...CMS_ROLES]), isNull(schema.roles.agencyId)));
  const byRole = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!byRole.has(r.code)) byRole.set(r.code, new Set());
    if (r.permission) byRole.get(r.code)!.add(r.permission);
  }
  const out = {} as CmsPermissionMatrix;
  for (const role of CMS_ROLES) out[role] = policyFromPermissions(byRole.get(role) ?? new Set());
  out.CMS_ADMIN = { areas: [...CMS_AREAS], capabilities: [...CMS_CAPABILITIES], ownOnly: false };
  return out;
}

/** Save the matrix: only cms.* grants of the CMS roles change; CMS Administrator always keeps everything. */
export async function savePermissionMatrix(matrix: CmsPermissionMatrix) {
  const roles = await db().select().from(schema.roles).where(and(inArray(schema.roles.code, [...CMS_ROLES]), isNull(schema.roles.agencyId)));
  await db().transaction(async (tx) => {
    for (const r of roles) {
      if (r.code === 'CMS_ADMIN') continue;
      const p = matrix[r.code as CmsRole];
      if (p) await setCmsPolicy(tx, r.id, p);
    }
  });
  invalidatePermissionCache();
}

// ------------------------------------------------------------------ middleware

const PASSWORD_CHANGE_PATHS = new Set(['GET /auth/me', 'POST /auth/password']);

/** CMS session required (a staff session for the CMS app). */
export function requireCms() {
  const staff = requireStaff('cms');
  const guard = (req: Request, res: Response, next: NextFunction) =>
    staff(req, res, (err?: unknown) => {
      if (err) return next(err);
      req.cms = toCmsActor(req.staff!);
      // A password an administrator chose must be replaced first: only who-am-I and the password change work.
      if (req.cms.mustChangePassword && !PASSWORD_CHANGE_PATHS.has(`${req.method} ${req.path}`)) return next(new AppError('FORBIDDEN', 'Choose your own password before you continue'));
      next();
    });
  // App access only; the route-coverage test (3.7) still wants a capability or area check on writes.
  return Object.assign(guard, { permissions: ['cms.access'] });
}

export const hasArea = (a: CmsActor, area: CmsArea) => a.policy.areas.includes(area);
export const hasCap = (a: CmsActor, cap: CmsCapability) => a.policy.capabilities.includes(cap);

export function requireCap(cap: CmsCapability) {
  // `permissions` lets the route-coverage test (3.7) see which routes are guarded.
  return Object.assign((req: Request, _res: Response, next: NextFunction) => {
    if (!req.cms || !hasCap(req.cms, cap)) return next(new AppError('FORBIDDEN', 'You do not have permission for this action'));
    next();
  }, { permissions: [`cms:${cap}`] });
}

export function requireArea(area: CmsArea) {
  // `permissions` lets the route-coverage test (3.7) see which routes are guarded.
  return Object.assign((req: Request, _res: Response, next: NextFunction) => {
    if (!req.cms || !hasArea(req.cms, area)) return next(new AppError('FORBIDDEN', 'You do not have permission for this section'));
    next();
  }, { permissions: [`cms:${area}`] });
}

/** May this actor edit this entry? (area permission + own/assigned restriction) */
export function canEditEntry(a: CmsActor, e: { type: string; createdBy: string | null; assignedTo: string | null }): boolean {
  if (!hasArea(a, CMS_TYPE_AREA[e.type as CmsType])) return false;
  if (a.policy.ownOnly) return e.createdBy === a.sub || e.assignedTo === a.sub;
  return true;
}

export function assertCanEdit(a: CmsActor, e: { type: string; createdBy: string | null; assignedTo: string | null }) {
  if (!canEditEntry(a, e)) throw new AppError('FORBIDDEN', 'You can only edit content in your sections (or assigned to you)');
}

// ------------------------------------------------------------------ preview tokens

export interface PreviewClaims {
  kind: 'cms-preview';
  sub: string;
}

export function signPreviewToken(ctx: AppContext, userId: string): string {
  return jwt.sign({ kind: 'cms-preview', sub: userId } satisfies PreviewClaims, ctx.env.CMS_JWT_SECRET, { expiresIn: '30m', audience: 'yatrahyve-preview' });
}

export function verifyPreviewToken(ctx: AppContext, token: string | undefined): PreviewClaims | null {
  if (!token) return null;
  try {
    const c = jwt.verify(token, ctx.env.CMS_JWT_SECRET, { audience: 'yatrahyve-preview' }) as PreviewClaims;
    return c.kind === 'cms-preview' ? c : null;
  } catch {
    return null;
  }
}

/** Preview is active when the request carries a valid preview cookie whose CMS user is still active. */
export async function isPreviewRequest(req: Request): Promise<boolean> {
  const c = verifyPreviewToken(req.ctx, req.cookies?.[CMS_PREVIEW_COOKIE]);
  if (!c) return false;
  try {
    const [u] = await db().select({ isActive: schema.staffUsers.isActive }).from(schema.staffUsers).where(eq(schema.staffUsers.id, c.sub));
    return !!u?.isActive;
  } catch (e) {
    logger.warn({ err: e }, 'Preview check failed');
    return false;
  }
}
