import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { MARKETING_CONSENT_WORDING, type ConsentSource, type MarketingPreferences, type SuppressionReason } from '@yatrahyve/shared';
import type { Request } from 'express';
import { db, schema, type Db, type Tx } from '../../db/client';
import { env } from '../../config/env';
import { AppError } from '../../core/errors';

/**
 * Marketing consent (4.5). Consent is a flag on the customer plus an append-only log of every change and where
 * it came from. The suppression list is separate: an address on it never gets marketing email, whatever its
 * consent says (unsubscribed, bounced, complained, or added by staff).
 */

export const normaliseEmail = (e: string) => e.trim().toLowerCase();

export interface ConsentMeta {
  source: ConsentSource;
  campaignId?: string | null;
  req?: Request;
}

/**
 * Record a consent change. No-op (and no log row) when nothing changes, so registering without ticking the box
 * logs nothing. Returns whether it changed.
 */
export async function setMarketingConsent(d: Db | Tx, userId: string, granted: boolean, meta: ConsentMeta): Promise<boolean> {
  const [u] = await d.select({ consent: schema.users.marketingConsent, email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u) throw new AppError('NOT_FOUND', 'Customer not found');
  if (u.consent === granted) return false;
  const now = new Date();
  await d.update(schema.users).set({ marketingConsent: granted, marketingConsentAt: granted ? now : null, updatedAt: now }).where(eq(schema.users.id, userId));
  await d.insert(schema.marketingConsentLog).values({
    userId,
    granted,
    source: meta.source,
    wording: granted ? MARKETING_CONSENT_WORDING.version : null,
    campaignId: meta.campaignId ?? null,
    ip: meta.req?.ip?.slice(0, 64) ?? null,
    userAgent: meta.req?.get('user-agent')?.slice(0, 200) ?? null,
  });
  const email = normaliseEmail(u.email);
  if (!granted && meta.source !== 'STAFF') {
    // An unsubscribe also suppresses the address, so it stays out even if the account changes hands or is re-created.
    await d.insert(schema.marketingSuppressions).values({ email, reason: 'UNSUBSCRIBED', campaignId: meta.campaignId ?? null }).onConflictDoNothing();
  }
  if (granted && meta.source !== 'STAFF') {
    // The customer opting in again themself lifts their own unsubscribe, never a bounce, complaint or staff block.
    await d.delete(schema.marketingSuppressions).where(and(eq(schema.marketingSuppressions.email, email), eq(schema.marketingSuppressions.reason, 'UNSUBSCRIBED')));
  }
  return true;
}

export async function preferences(userId: string): Promise<MarketingPreferences> {
  const [u] = await db().select({ consent: schema.users.marketingConsent, at: schema.users.marketingConsentAt, email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u) throw new AppError('UNAUTHORIZED', 'Please sign in');
  return { marketingConsent: u.consent, consentedAt: u.at?.toISOString() ?? null, wording: MARKETING_CONSENT_WORDING.text };
}

export async function suppressionFor(email: string): Promise<SuppressionReason | null> {
  const [row] = await db().select({ reason: schema.marketingSuppressions.reason }).from(schema.marketingSuppressions).where(eq(schema.marketingSuppressions.email, normaliseEmail(email)));
  return (row?.reason as SuppressionReason) ?? null;
}

// ---------------------------------------------------------------- unsubscribe tokens

/**
 * Signed, non-expiring unsubscribe token: `<userId>.<campaignId|0>.<hmac>`. It can only unsubscribe that one
 * customer, so a leaked link can do no more than that. The key is derived from JWT_SECRET for this one purpose.
 */
const tokenKey = () => createHmac('sha256', env().JWT_SECRET).update('yatrahyve:marketing-unsubscribe:v1').digest();
const mac = (body: string) => createHmac('sha256', tokenKey()).update(body).digest('base64url').slice(0, 32);

export function unsubscribeToken(userId: string, campaignId: string | null) {
  const body = `${userId}.${campaignId ?? '0'}`;
  return `${body}.${mac(body)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function readUnsubscribeToken(token: string): { userId: string; campaignId: string | null } {
  const [u, c, sig] = token.split('.');
  const bad = () => new AppError('VALIDATION_ERROR', 'This unsubscribe link isn’t valid. Sign in to change your email preferences.');
  if (!u || !c || !sig || !UUID.test(u) || (c !== '0' && !UUID.test(c))) throw bad();
  const want = Buffer.from(mac(`${u}.${c}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw bad();
  return { userId: u, campaignId: c === '0' ? null : c };
}

export const unsubscribeUrls = (userId: string, campaignId: string | null) => {
  const t = unsubscribeToken(userId, campaignId);
  return {
    token: t,
    /** The page the email links to: shows the address and an Unsubscribe button. */
    page: `${env().PUBLIC_WEB_URL.replace(/\/$/, '')}/unsubscribe?t=${encodeURIComponent(t)}`,
    /** RFC 8058 one-click endpoint for List-Unsubscribe-Post. */
    oneClick: `${env().PUBLIC_API_URL.replace(/\/$/, '')}/api/marketing/unsubscribe?t=${encodeURIComponent(t)}`,
  };
};

const maskEmail = (e: string) => {
  const [local, domain] = e.split('@');
  return `${local!.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, local!.length - 2)))}@${domain}`;
};

/** What the unsubscribe page shows before the customer confirms. Changes nothing. */
export async function unsubscribeStatus(token: string) {
  const { userId } = readUnsubscribeToken(token);
  const [u] = await db().select({ email: schema.users.email, consent: schema.users.marketingConsent }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u) throw new AppError('NOT_FOUND', 'This unsubscribe link isn’t valid any more.');
  return { email: maskEmail(u.email), subscribed: u.consent && !(await suppressionFor(u.email)) };
}

export async function unsubscribeWithToken(token: string, source: 'UNSUBSCRIBE_PAGE' | 'ONE_CLICK', req: Request) {
  const { userId, campaignId } = readUnsubscribeToken(token);
  await db().transaction(async (tx) => {
    const [u] = await tx.select({ id: schema.users.id, email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId));
    if (!u) throw new AppError('NOT_FOUND', 'This unsubscribe link isn’t valid any more.');
    const changed = await setMarketingConsent(tx, userId, false, { source, campaignId, req });
    // Already opted out: still make sure the address is suppressed (e.g. consent was withdrawn by staff).
    if (!changed) await tx.insert(schema.marketingSuppressions).values({ email: normaliseEmail(u.email), reason: 'UNSUBSCRIBED', campaignId }).onConflictDoNothing();
  });
}
