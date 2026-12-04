import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { APP_ACCESS_PERMISSION, type Permission, type SessionPrincipal, type StaffApp } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { audit, parse } from '../../core/http';
import { maskValue } from '../../core/mask';
import { verifyPassword } from '../auth/auth';
import { resolveStaff, SUPER_ADMIN } from './rbac.service';

/** Cookie per app: an Operations session never opens the CMS and vice versa. */
export const STAFF_COOKIES: Record<StaffApp, string> = { ops: 'ey_admin', cms: 'ey_cms' };
const SESSION_HOURS = 8;
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export interface StaffClaims {
  sub: string;
  kind: 'staff';
  app: StaffApp;
  /** staff_users.token_version at sign-in. */
  tv: number;
}

export interface StaffActor {
  id: string;
  email: string;
  fullName: string;
  app: StaffApp;
  roles: { id: string; code: string; name: string }[];
  permissions: Set<Permission>;
  isSuperAdmin: boolean;
  /** An administrator set the password; the CMS lets the person do nothing but change it (4.6). */
  mustChangePassword: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    staff?: StaffActor;
  }
}

const secretFor = (ctx: AppContext, app: StaffApp) => (app === 'ops' ? ctx.env.ADMIN_JWT_SECRET : ctx.env.CMS_JWT_SECRET);

export function issueStaffSession(res: Response, ctx: AppContext, app: StaffApp, u: { id: string; tokenVersion: number }) {
  const token = jwt.sign({ sub: u.id, kind: 'staff', app, tv: u.tokenVersion } satisfies StaffClaims, secretFor(ctx, app), { expiresIn: `${SESSION_HOURS}h` });
  res.cookie(STAFF_COOKIES[app], token, { httpOnly: true, secure: ctx.env.COOKIE_SECURE, sameSite: 'strict', maxAge: SESSION_HOURS * 3600_000, path: '/' });
}

export const clearStaffSession = (res: Response, app: StaffApp) => res.clearCookie(STAFF_COOKIES[app], { path: '/' });

export const can = (a: StaffActor | undefined, p: Permission) => !!a && a.permissions.has(p);

export function toPrincipal(a: StaffActor): SessionPrincipal {
  return { id: a.id, email: a.email, fullName: a.fullName, roles: a.roles.map(({ code, name }) => ({ code, name })), permissions: [...a.permissions].sort() };
}

async function loadActor(id: string, app: StaffApp): Promise<{ actor: StaffActor; tokenVersion: number } | null> {
  const [u] = await db().select().from(schema.staffUsers).where(eq(schema.staffUsers.id, id));
  if (!u || !u.isActive || u.deletedAt) return null;
  const r = await resolveStaff(u.id);
  return {
    tokenVersion: u.tokenVersion,
    actor: { id: u.id, email: u.email, fullName: u.fullName, app, roles: r.roles, permissions: r.permissions, isSuperAdmin: r.roles.some((x) => x.code === SUPER_ADMIN), mustChangePassword: u.mustChangePassword },
  };
}

/**
 * Staff session for `app` required. Re-reads the account on every request, so disabling a person,
 * changing their roles or their password takes effect immediately.
 */
export function requireStaff(app: StaffApp) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const t = req.cookies?.[STAFF_COOKIES[app]];
      if (!t) throw new AppError('UNAUTHORIZED', 'Sign-in required');
      let c: StaffClaims;
      try {
        c = jwt.verify(t, secretFor(req.ctx, app)) as StaffClaims;
      } catch {
        throw new AppError('UNAUTHORIZED', 'Session expired');
      }
      if (c.kind !== 'staff' || c.app !== app) throw new AppError('UNAUTHORIZED', 'Sign-in required');
      const loaded = await loadActor(c.sub, app);
      if (!loaded) throw new AppError('UNAUTHORIZED', 'Account disabled');
      if (loaded.tokenVersion !== c.tv) throw new AppError('UNAUTHORIZED', 'Session ended. Please sign in again.');
      if (!loaded.actor.permissions.has(APP_ACCESS_PERMISSION[app])) throw new AppError('UNAUTHORIZED', 'Your account no longer has access to this app');
      req.staff = loaded.actor;
      next();
    } catch (e) {
      next(e);
    }
  };
}

/** Passes when the staff member holds ANY of the listed permissions. */
export function requirePermission(...perms: Permission[]) {
  const guard = (req: Request, _res: Response, next: NextFunction) => {
    if (!req.staff) return next(new AppError('UNAUTHORIZED', 'Sign-in required'));
    if (perms.length && !perms.some((p) => req.staff!.permissions.has(p))) return next(new AppError('FORBIDDEN', 'You do not have permission for this action'));
    next();
  };
  // `permissions` lets the route-coverage test (3.7) see which routes are guarded.
  return Object.assign(guard, { permissions: perms });
}

const loginBody = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) });

/**
 * Shared sign-in for every staff app: lockout after repeated failures, audit of both outcomes,
 * and the person must hold that app's access permission.
 */
export async function staffLogin(req: Request, res: Response, app: StaffApp): Promise<StaffActor> {
  const body = parse(loginBody, req.body);
  const auditAction = app === 'ops' ? 'admin.login' : 'cms.login';
  const [u] = await db().select().from(schema.staffUsers).where(eq(schema.staffUsers.email, body.email));
  if (u?.lockedUntil && u.lockedUntil > new Date()) throw new AppError('UNAUTHORIZED', 'Account temporarily locked. Try again later.');
  if (!u || !u.isActive || u.deletedAt || !(await verifyPassword(body.password, u.passwordHash))) {
    if (u) {
      const failed = u.failedLogins + 1;
      await db()
        .update(schema.staffUsers)
        .set({ failedLogins: failed, lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null })
        .where(eq(schema.staffUsers.id, u.id));
    }
    await audit(req, `${auditAction}_failed`, undefined, { email: maskValue(body.email), app });
    throw new AppError('UNAUTHORIZED', 'Incorrect email or password');
  }
  const loaded = await loadActor(u.id, app);
  if (!loaded || !loaded.actor.permissions.has(APP_ACCESS_PERMISSION[app])) {
    await audit(req, `${auditAction}_denied`, { type: 'staff_user', id: u.id }, { app });
    throw new AppError('FORBIDDEN', app === 'ops' ? 'Your account does not have access to YatraHyve Operations' : 'Your account does not have access to YatraHyve CMS');
  }
  await db().update(schema.staffUsers).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(schema.staffUsers.id, u.id));
  issueStaffSession(res, req.ctx, app, { id: u.id, tokenVersion: u.tokenVersion });
  req.staff = loaded.actor;
  await audit(req, auditAction, undefined, { app });
  return loaded.actor;
}
