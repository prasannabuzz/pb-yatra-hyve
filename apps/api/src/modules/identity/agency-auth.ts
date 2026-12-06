import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { AGENCY_ONLY_PERMISSIONS, CORPORATE_ONLY_PERMISSIONS, type AccountType, type AgencyStatus, type Permission, type SessionPrincipal } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { audit, parse } from '../../core/http';
import { maskValue } from '../../core/mask';
import { verifyPassword } from '../auth/auth';
import { resolveAgencyUser } from './rbac.service';
import { agencyLimits, limitPermissions, type AgencyLimits } from '../b2b/sub-agents.service';

export const AGENCY_COOKIE = 'yh_b2b';
const SESSION_HOURS = 10;

interface AgencyClaims {
  sub: string;
  kind: 'agency';
  tv: number;
}

export interface AgencyActor {
  id: string;
  email: string;
  fullName: string;
  /** The language the user chose for the portal and their emails (7.1). */
  language: string;
  agency: { id: string; code: string; name: string; status: AgencyStatus; parentAgencyId: string | null; accountType: AccountType };
  roles: { id: string; code: string; name: string }[];
  permissions: Set<Permission>;
}

declare module 'express-serve-static-core' {
  interface Request {
    agencyUser?: AgencyActor;
  }
}

function issue(res: Response, ctx: AppContext, u: { id: string; tokenVersion: number }) {
  const token = jwt.sign({ sub: u.id, kind: 'agency', tv: u.tokenVersion } satisfies AgencyClaims, ctx.env.AGENCY_JWT_SECRET, { expiresIn: `${SESSION_HOURS}h` });
  res.cookie(AGENCY_COOKIE, token, { httpOnly: true, secure: ctx.env.COOKIE_SECURE, sameSite: 'strict', maxAge: SESSION_HOURS * 3600_000, path: '/' });
}

export const clearAgencySession = (res: Response) => res.clearCookie(AGENCY_COOKIE, { path: '/' });

async function load(id: string): Promise<{ actor: AgencyActor; tokenVersion: number; isActive: boolean; blockedBy: AgencyLimits['blockedBy'] } | null> {
  const [row] = await db()
    .select({ u: schema.agencyUsers, a: schema.agencies })
    .from(schema.agencyUsers)
    .innerJoin(schema.agencies, eq(schema.agencies.id, schema.agencyUsers.agencyId))
    .where(eq(schema.agencyUsers.id, id));
  if (!row || row.u.deletedAt || row.a.deletedAt) return null;
  const r = await resolveAgencyUser(row.u.id);
  // A sub-agent's users can do only what its parent allows, and nothing while an agency above it can't (5.6).
  const limits = await agencyLimits(row.a.id);
  return {
    tokenVersion: row.u.tokenVersion,
    isActive: row.u.isActive,
    blockedBy: limits.blockedBy,
    actor: {
      id: row.u.id,
      email: row.u.email,
      fullName: row.u.fullName,
      language: row.u.language,
      agency: { id: row.a.id, code: row.a.code, name: row.a.tradeName ?? row.a.legalName, status: row.a.status as AgencyStatus, parentAgencyId: row.a.parentAgencyId, accountType: row.a.accountType as AccountType },
      roles: r.roles,
      permissions: accountPermissions(r.permissions, limitPermissions(r.permissions, limits, r.roles.map((x) => x.code)), row.a.accountType as AccountType),
    },
  };
}

/**
 * What an account type can do (7.7). A company has no customers, markups, sub-agents, API or storefront; it keeps the
 * corporate permissions its roles grant, which a parent agency's ceiling for sub-agents doesn't cover. A travel agency
 * has no corporate permissions.
 */
export function accountPermissions(granted: Set<Permission>, limited: Set<Permission>, type: AccountType): Set<Permission> {
  const out = new Set(limited);
  if (type === 'CORPORATE') {
    for (const p of AGENCY_ONLY_PERMISSIONS) out.delete(p);
    if (out.has('b2b.access')) for (const p of CORPORATE_ONLY_PERMISSIONS) if (granted.has(p)) out.add(p);
  } else for (const p of CORPORATE_ONLY_PERMISSIONS) out.delete(p);
  return out;
}

/** Statuses whose users can sign in to follow their application, before they can do business. */
const APPLICATION_STATUSES: readonly AgencyStatus[] = ['PENDING', 'UNDER_REVIEW', 'REJECTED'];

/** Can this person have a session at all? Suspended and closed agencies can't sign in. */
function assertSession(l: NonNullable<Awaited<ReturnType<typeof load>>>) {
  if (!l.isActive) throw new AppError('UNAUTHORIZED', 'Account disabled');
  const st = l.actor.agency.status;
  if (st === 'SUSPENDED') throw new AppError('FORBIDDEN', 'Your agency is suspended. Contact YatraHyve.');
  if (st !== 'APPROVED' && !APPLICATION_STATUSES.includes(st)) throw new AppError('FORBIDDEN', 'Your agency’s YatraHyve Business account is closed. Contact YatraHyve.');
  if (l.blockedBy) throw new AppError('FORBIDDEN', `${l.blockedBy.name} (${l.blockedBy.code}), the agency you work under, can’t use YatraHyve Business right now. Contact them.`);
  if (!l.actor.permissions.has('b2b.access')) throw new AppError('FORBIDDEN', 'Your account does not have access to YatraHyve Business');
}

async function authenticate(req: Request) {
  const t = req.cookies?.[AGENCY_COOKIE];
  if (!t) throw new AppError('UNAUTHORIZED', 'Sign-in required');
  let c: AgencyClaims;
  try {
    c = jwt.verify(t, req.ctx.env.AGENCY_JWT_SECRET) as AgencyClaims;
  } catch {
    throw new AppError('UNAUTHORIZED', 'Session expired');
  }
  if (c.kind !== 'agency') throw new AppError('UNAUTHORIZED', 'Sign-in required');
  const l = await load(c.sub);
  if (!l) throw new AppError('UNAUTHORIZED', 'Account disabled');
  if (l.tokenVersion !== c.tv) throw new AppError('UNAUTHORIZED', 'Session ended. Please sign in again.');
  assertSession(l);
  return l;
}

function guard(approvedOnly: boolean, perms: Permission[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const l = await authenticate(req);
      if (approvedOnly && l.actor.agency.status !== 'APPROVED') throw new AppError('FORBIDDEN', 'Your agency is not approved yet.');
      if (perms.length && !perms.some((p) => l.actor.permissions.has(p))) throw new AppError('FORBIDDEN', 'You do not have permission for this action');
      req.agencyUser = l.actor;
      next();
    } catch (e) {
      next(e);
    }
  };
}

/**
 * The agency user an API client acts as (7.3), checked like a session: the user and the agency must still be
 * allowed to do business, and the agency must be approved.
 */
export async function agencyActorFor(userId: string): Promise<AgencyActor> {
  const l = await load(userId);
  if (!l) throw new AppError('UNAUTHORIZED', 'This API client’s user no longer exists. Create a new client.');
  assertSession(l);
  if (l.actor.agency.status !== 'APPROVED') throw new AppError('FORBIDDEN', 'Your agency is not approved yet.');
  return l.actor;
}

/** Business features: the agency must be APPROVED. */
export const requireAgency = (...perms: Permission[]) => guard(true, perms);
/** Any signed-in agency user, approved or still applying (their application, their session). */
export const requireAgencySession = (...perms: Permission[]) => guard(false, perms);

export function agencyPrincipal(a: AgencyActor): SessionPrincipal & { agency: AgencyActor['agency'] } {
  return { id: a.id, email: a.email, fullName: a.fullName, language: a.language, roles: a.roles.map(({ code, name }) => ({ code, name })), permissions: [...a.permissions].sort(), agency: a.agency };
}

export async function agencyLogin(req: Request, res: Response): Promise<AgencyActor> {
  const body = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) }), req.body);
  const [u] = await db().select().from(schema.agencyUsers).where(eq(schema.agencyUsers.email, body.email));
  if (u?.lockedUntil && u.lockedUntil > new Date()) throw new AppError('UNAUTHORIZED', 'Account temporarily locked. Try again later.');
  if (!u || u.deletedAt || !(await verifyPassword(body.password, u.passwordHash))) {
    if (u) {
      const failed = u.failedLogins + 1;
      await db().update(schema.agencyUsers).set({ failedLogins: failed, lockedUntil: failed >= 5 ? new Date(Date.now() + 15 * 60_000) : null }).where(eq(schema.agencyUsers.id, u.id));
    }
    await audit(req, 'b2b.login_failed', undefined, { email: maskValue(body.email) });
    throw new AppError('UNAUTHORIZED', 'Incorrect email or password');
  }
  const l = await load(u.id);
  if (!l) throw new AppError('UNAUTHORIZED', 'Incorrect email or password');
  assertSession(l);
  await db().update(schema.agencyUsers).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(schema.agencyUsers.id, u.id));
  issue(res, req.ctx, { id: u.id, tokenVersion: u.tokenVersion });
  req.agencyUser = l.actor;
  await audit(req, 'b2b.login', { type: 'agency', id: l.actor.agency.id });
  return l.actor;
}

/** Sign in a just-registered agency admin (5.1). */
export async function startAgencySession(req: Request, res: Response, userId: string): Promise<AgencyActor> {
  const l = await load(userId);
  if (!l) throw new AppError('UNAUTHORIZED', 'Account disabled');
  assertSession(l);
  await db().update(schema.agencyUsers).set({ lastLoginAt: new Date() }).where(eq(schema.agencyUsers.id, userId));
  issue(res, req.ctx, { id: userId, tokenVersion: l.tokenVersion });
  req.agencyUser = l.actor;
  return l.actor;
}
