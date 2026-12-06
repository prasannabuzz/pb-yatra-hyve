import type { NextFunction, Request, Response } from 'express';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { env } from '../../config/env';
import { AppError } from '../../core/errors';
import { setRequestStorefront, type RequestStorefront } from '../../core/locale';
import { db, schema } from '../../db/client';

/**
 * Which storefront a consumer-site request is for (7.6), from its host: `<subdomain>.<STOREFRONT_BASE_DOMAIN>`, or an
 * agency's own domain once its DNS record is verified. A storefront is live while ACTIVE and its agency is approved.
 * A host that belongs to a storefront that isn't live gets STOREFRONT_UNAVAILABLE rather than YatraHyve's own site.
 */
export interface HostMatch {
  /** The live storefront, or null. */
  live: RequestStorefront | null;
  /** The host is a storefront's (subdomain form, or a known custom domain), live or not. */
  claimed: boolean;
}

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: HostMatch }>();
/** Forget cached host lookups (after a storefront or its agency changes). */
export const forgetStorefrontHosts = () => cache.clear();

const SF = schema.agencyStorefronts;
const A = schema.agencies;

export const normaliseHost = (host: string) => host.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');

/** The subdomain part of a storefront host, or null when the host isn't `<label>.<base>`. */
export function subdomainOf(host: string): string | null {
  const base = env().STOREFRONT_BASE_DOMAIN;
  const h = normaliseHost(host);
  if (!h.endsWith(`.${base}`)) return null;
  const label = h.slice(0, -(base.length + 1));
  return label && !label.includes('.') ? label : null;
}

/** Hosts of YatraHyve's own apps: never looked up as custom domains. */
function ownHosts(): Set<string> {
  const e = env();
  const hosts = [e.PUBLIC_WEB_URL, e.PUBLIC_ADMIN_URL, e.PUBLIC_CMS_URL, e.PUBLIC_BUSINESS_URL, e.PUBLIC_API_URL].map((u) => new URL(u).hostname.toLowerCase());
  return new Set([...hosts, e.STOREFRONT_BASE_DOMAIN, 'localhost', '127.0.0.1', '[::1]']);
}

export async function matchHost(host: string): Promise<HostMatch> {
  const h = normaliseHost(host);
  const hit = cache.get(h);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await lookup(h);
  cache.set(h, { at: Date.now(), value });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return value;
}

async function lookup(h: string): Promise<HostMatch> {
  const sub = subdomainOf(h);
  if (!sub && (ownHosts().has(h) || !h.includes('.'))) return { live: null, claimed: false };
  const [row] = await db()
    .select({ id: SF.id, agencyId: SF.agencyId, status: SF.status, verified: SF.domainVerifiedAt, agencyStatus: A.status, deletedAt: A.deletedAt })
    .from(SF)
    .innerJoin(A, eq(A.id, SF.agencyId))
    .where(sub ? eq(SF.subdomain, sub) : eq(SF.customDomain, h));
  if (!row) return { live: null, claimed: !!sub };
  const live = row.status === 'ACTIVE' && row.agencyStatus === 'APPROVED' && !row.deletedAt && (!!sub || !!row.verified);
  return { live: live ? { id: row.id, agencyId: row.agencyId } : null, claimed: true };
}

/** Paths a storefront host may call even when its storefront isn't live. */
const ALWAYS = [/^\/storefront$/, /^\/health$/, /^\/meta$/, /^\/storefronts\/domain-check$/];
/** Areas that are never a storefront's: Operations, the portal, the CMS editor, the public API. */
const NOT_CONSUMER = /^\/(admin|b2b|cms\/admin|v1)(\/|$)/;

/** Middleware on /api: sets the request's storefront from its host. */
export async function storefrontHost(req: Request, _res: Response, next: NextFunction) {
  if (NOT_CONSUMER.test(req.path)) return next();
  try {
    const m = await matchHost(req.hostname ?? '');
    setRequestStorefront(m.live);
    if (m.claimed && !m.live && !ALWAYS.some((r) => r.test(req.path))) {
      return next(new AppError('STOREFRONT_UNAVAILABLE', 'This site is not available at the moment.'));
    }
    next();
  } catch (e) {
    next(e);
  }
}

/** Domains allowed a certificate (for the proxy's on-demand TLS check): live storefronts' verified domains. */
export async function domainAllowed(domain: string): Promise<boolean> {
  const h = normaliseHost(domain);
  if (subdomainOf(h)) return (await matchHost(h)).live !== null;
  const [row] = await db()
    .select({ id: SF.id })
    .from(SF)
    .innerJoin(A, eq(A.id, SF.agencyId))
    .where(and(eq(SF.customDomain, h), sql`${SF.domainVerifiedAt} is not null`, eq(SF.status, 'ACTIVE'), eq(A.status, 'APPROVED'), isNull(A.deletedAt)));
  return !!row;
}
