import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { currentStorefront } from '../../core/locale';
import type { AppContext } from '../../context';
import { AppError } from '../../core/errors';
import { db, schema } from '../../db/client';

export const CUSTOMER_COOKIE = 'ey_session';
export const BOOKING_ACCESS_COOKIE = 'ey_bookings';

export interface CustomerClaims {
  sub: string;
  email: string;
  kind: 'customer';
  /** users.token_version when issued; bumping it (password change or reset) ends every other session. */
  tv?: number;
  /** 7.6: the storefront the account belongs to (absent: YatraHyve's own site). */
  sf?: string | null;
}

/** The customer account with this email on this site: YatraHyve's own, or the request's storefront (7.6). */
export function customerEmailIs(email: string) {
  const sf = currentStorefront();
  return and(eq(schema.users.email, email), sf ? eq(schema.users.storefrontId, sf.id) : isNull(schema.users.storefrontId));
}

declare module 'express-serve-static-core' {
  interface Request {
    customer?: CustomerClaims;
    ctx: AppContext;
  }
}

export const hashPassword = (p: string) => bcrypt.hash(p, 12);
export const verifyPassword = (p: string, h: string) => bcrypt.compare(p, h);

function cookieOpts(ctx: AppContext, maxAgeMs: number, sameSite: 'lax' | 'strict') {
  return { httpOnly: true, secure: ctx.env.COOKIE_SECURE, sameSite, maxAge: maxAgeMs, path: '/' } as const;
}

export function issueCustomerSession(res: Response, ctx: AppContext, user: { id: string; email: string; tokenVersion?: number; storefrontId?: string | null }) {
  const token = jwt.sign({ sub: user.id, email: user.email, kind: 'customer', tv: user.tokenVersion ?? 0, sf: user.storefrontId ?? null } satisfies CustomerClaims, ctx.env.JWT_SECRET, { expiresIn: '7d' });
  res.cookie(CUSTOMER_COOKIE, token, cookieOpts(ctx, 7 * 24 * 3600_000, 'lax'));
}

/** Guest access to specific bookings (after creating one, or reference+email lookup). */
export function grantBookingAccess(req: Request, res: Response, reference: string) {
  const refs = new Set(readBookingAccess(req));
  refs.add(reference);
  const list = [...refs].slice(-20);
  const token = jwt.sign({ refs: list, kind: 'booking-access' }, req.ctx.env.JWT_SECRET, { expiresIn: '30d' });
  res.cookie(BOOKING_ACCESS_COOKIE, token, cookieOpts(req.ctx, 30 * 24 * 3600_000, 'lax'));
}

export function readBookingAccess(req: Request): string[] {
  const t = req.cookies?.[BOOKING_ACCESS_COOKIE];
  if (!t) return [];
  try {
    const c = jwt.verify(t, req.ctx.env.JWT_SECRET) as { refs?: string[]; kind?: string };
    return c.kind === 'booking-access' && Array.isArray(c.refs) ? c.refs : [];
  } catch {
    return [];
  }
}

export const SUPPORT_ACCESS_COOKIE = 'ey_support';

/** Guest access to support tickets this browser opened (or found by reference + email). */
export function grantSupportAccess(req: Request, res: Response, reference: string) {
  const refs = new Set(readSupportAccess(req));
  refs.add(reference);
  const token = jwt.sign({ refs: [...refs].slice(-20), kind: 'support-access' }, req.ctx.env.JWT_SECRET, { expiresIn: '90d' });
  res.cookie(SUPPORT_ACCESS_COOKIE, token, cookieOpts(req.ctx, 90 * 24 * 3600_000, 'lax'));
}

export function readSupportAccess(req: Request): string[] {
  const t = req.cookies?.[SUPPORT_ACCESS_COOKIE];
  if (!t) return [];
  try {
    const c = jwt.verify(t, req.ctx.env.JWT_SECRET) as { refs?: string[]; kind?: string };
    return c.kind === 'support-access' && Array.isArray(c.refs) ? c.refs : [];
  } catch {
    return [];
  }
}

/**
 * Reads the customer cookie. The session counts only while the account is active and its token version
 * matches, so a password change, reset or deactivation ends other sessions at once. Tokens from before 2.1
 * carry no version and are treated as version 0 (the default), so nobody is signed out by the upgrade.
 */
export async function optionalCustomer(req: Request, res: Response, next: NextFunction) {
  const t = req.cookies?.[CUSTOMER_COOKIE];
  if (!t) return next();
  let c: CustomerClaims;
  try {
    c = jwt.verify(t, req.ctx.env.JWT_SECRET) as CustomerClaims;
  } catch {
    return next(); // expired / invalid → anonymous
  }
  if (c.kind !== 'customer') return next();
  // 7.6: an account works on its own site only (a storefront's on that storefront).
  if ((c.sf ?? null) !== (currentStorefront()?.id ?? null)) return next();
  try {
    const [u] = await db().select({ isActive: schema.users.isActive, tokenVersion: schema.users.tokenVersion, storefrontId: schema.users.storefrontId }).from(schema.users).where(eq(schema.users.id, c.sub));
    if (u?.isActive && u.tokenVersion === (c.tv ?? 0) && (u.storefrontId ?? null) === (c.sf ?? null)) req.customer = c;
    else res.clearCookie(CUSTOMER_COOKIE, { path: '/' });
    next();
  } catch (e) {
    next(e);
  }
}

export function requireCustomer(req: Request, _res: Response, next: NextFunction) {
  if (!req.customer) return next(new AppError('UNAUTHORIZED', 'Please sign in'));
  next();
}
