import { and, eq, inArray } from 'drizzle-orm';
import { NOTIFICATION_EVENT_INFO, isLocale, pathInLocale, type NotificationChannel, type NotificationEvent } from '@yatrahyve/shared';
import { env } from '../../config/env';
import type { AppContext } from '../../context';
import { db, schema, type Db, type Tx } from '../../db/client';
import { logger } from '../../core/logger';
import { AppError } from '../../core/errors';
import { maskValue } from '../../core/mask';
import { senderFor, type OutgoingMessage } from '../../integrations/notifications/channels';
import { enqueueJob, kickJobs, registerJobHandler } from '../jobs/jobs.service';
import { DEFAULT_TEMPLATES, nepaliTemplate, render } from './templates';

import { chosenLocale, currentStorefront } from '../../core/locale';
import { storefrontBrand } from '../storefronts/storefront-brand';
import { st } from '../../core/i18n';
/**
 * Centralised notifications (milestone 1.6).
 *
 *   business transaction ──► notification_outbox (+ a jobs row) ──► worker renders the template ──► channel
 *
 * The outbox row is written in the same transaction as the change it describes, so a committed change
 * always gets its message and a rolled-back one never does. Delivery retries with backoff; every attempt
 * is logged in `notifications`.
 */

/** Create the default template for any event × channel that has none. Edited templates are never touched. */
export async function syncNotificationTemplates(d: Db = db()) {
  let created = 0;
  for (const t of DEFAULT_TEMPLATES) {
    // 7.1: each default also in Nepali. Whether a message is sent at all is the English template's switch.
    const ne = nepaliTemplate(t);
    const rows = [
      { event: t.event, channel: t.channel, locale: 'en', subject: t.subject ?? null, body: t.body, enabled: t.enabled ?? true },
      ...(ne ? [{ event: t.event, channel: t.channel, locale: 'ne', subject: ne.subject ?? null, body: ne.body, enabled: true }] : []),
    ];
    const r = await d.insert(schema.notificationTemplates).values(rows).onConflictDoNothing().returning({ id: schema.notificationTemplates.id });
    created += r.length;
  }
  return created;
}

/**
 * A variable whose text is written in code (a wallet movement, an alert) rather than taken from data: it is
 * translated into the message's language when the message is delivered (7.1).
 */
export interface Translatable {
  $t: string;
  args?: (string | number)[];
}
export const translatable = (msg: string, ...args: (string | number)[]): Translatable => ({ $t: msg, ...(args.length ? { args } : {}) });
const isTranslatable = (v: unknown): v is Translatable => !!v && typeof v === 'object' && typeof (v as Translatable).$t === 'string';
/** A link to a customer-site page, made at delivery in the message's language (`/ne/support/…` for Nepali). */
export interface SiteLink {
  $site: string;
}
export const siteLink = (path: string): SiteLink => ({ $site: path });
const isSiteLink = (v: unknown): v is SiteLink => !!v && typeof v === 'object' && typeof (v as SiteLink).$site === 'string';
/** The variables with their translatable values and site links in a language. */
export function localiseVars(vars: Record<string, unknown>, locale: string, site = env().PUBLIC_WEB_URL): Record<string, unknown> {
  const web = site.replace(/\/$/, '');
  const lang = isLocale(locale) ? locale : 'en';
  return Object.fromEntries(
    Object.entries(vars).map(([k, v]) => [k, isTranslatable(v) ? st(locale, v.$t, ...(v.args ?? [])) : isSiteLink(v) ? `${web}${pathInLocale(v.$site, lang)}` : v]),
  );
}

export interface NotifyInput {
  event: NotificationEvent;
  /** Where to send, per channel kind. Channels without a recipient are skipped. */
  to: { email?: string | null; phone?: string | null };
  vars: Record<string, string | number | null | undefined | Translatable | SiteLink>;
  /** Unique for this logical message, e.g. `booking:<id>:ticket`. One message per channel is derived from it. */
  dedupeKey: string;
  bookingId?: string | null;
  agencyId?: string | null;
  userId?: string | null;
  /** Don't deliver after this (one-time codes). */
  expiresAt?: Date | null;
  locale?: string;
  /** 7.6: the storefront the message is for; else the booking's, the customer's, or the request's. */
  storefrontId?: string | null;
}

/** The storefront a message belongs to (7.6): its customers get the agency's brand. */
async function messageStorefront(tx: Tx | Db, input: NotifyInput): Promise<string | null> {
  if (input.storefrontId !== undefined) return input.storefrontId;
  if (input.bookingId) {
    const [b] = await tx.select({ sf: schema.bookings.storefrontId }).from(schema.bookings).where(eq(schema.bookings.id, input.bookingId));
    if (b) return b.sf;
  }
  if (input.userId) {
    const [u] = await tx.select({ sf: schema.users.storefrontId }).from(schema.users).where(eq(schema.users.id, input.userId));
    if (u) return u.sf;
  }
  if (input.agencyId) return null;
  return currentStorefront()?.id ?? null;
}

const recipientFor = (channel: NotificationChannel, to: NotifyInput['to']) => (channel === 'EMAIL' ? to.email : to.phone)?.trim() || null;

/**
 * 7.1: the language of a message: the one asked for; else the language of the site page that caused it; else the
 * booking's; else the customer's; else English. Staff actions and jobs (no page language) follow the booking or the customer.
 */
async function messageLocale(tx: Tx | Db, input: NotifyInput): Promise<string> {
  if (input.locale) return input.locale;
  const chosen = chosenLocale();
  if (chosen) return chosen;
  if (input.bookingId) {
    const [b] = await tx.select({ locale: schema.bookings.locale }).from(schema.bookings).where(eq(schema.bookings.id, input.bookingId));
    if (b) return b.locale;
  }
  if (input.userId) {
    const [u] = await tx.select({ language: schema.users.language }).from(schema.users).where(eq(schema.users.id, input.userId));
    if (u) return u.language;
  }
  if (input.agencyId) {
    // Agency emails: the language of the user the email goes to, else of the agency's first user (its owner).
    const users = await tx
      .select({ email: schema.agencyUsers.email, language: schema.agencyUsers.language })
      .from(schema.agencyUsers)
      .where(eq(schema.agencyUsers.agencyId, input.agencyId))
      .orderBy(schema.agencyUsers.createdAt)
      .limit(50);
    const email = input.to.email?.trim().toLowerCase();
    const u = users.find((x) => x.email === email) ?? users[0];
    if (u) return u.language;
  }
  return 'en';
}

/**
 * Record the message(s) for an event. Call inside the business transaction. Returns the outbox ids created
 * (none when no template is enabled, or this dedupe key was used before).
 */
export async function notify(tx: Tx | Db, input: NotifyInput): Promise<string[]> {
  const templates = await tx
    .select({ channel: schema.notificationTemplates.channel })
    .from(schema.notificationTemplates)
    .where(and(eq(schema.notificationTemplates.event, input.event), eq(schema.notificationTemplates.locale, 'en'), eq(schema.notificationTemplates.enabled, true)));
  const sensitive = !!NOTIFICATION_EVENT_INFO[input.event].sensitive;
  const locale = await messageLocale(tx, input);
  const storefrontId = await messageStorefront(tx, input);
  const ids: string[] = [];
  for (const { channel } of templates) {
    const recipient = recipientFor(channel as NotificationChannel, input.to);
    if (!recipient) continue;
    const [row] = await tx
      .insert(schema.notificationOutbox)
      .values({
        event: input.event,
        channel,
        locale,
        recipient: recipient.slice(0, 254),
        payload: input.vars,
        sensitive,
        dedupeKey: `${input.dedupeKey}:${channel}`.slice(0, 160),
        bookingId: input.bookingId ?? null,
        agencyId: input.agencyId ?? null,
        userId: input.userId ?? null,
        storefrontId,
        expiresAt: input.expiresAt ?? null,
      })
      .onConflictDoNothing({ target: schema.notificationOutbox.dedupeKey })
      .returning({ id: schema.notificationOutbox.id });
    if (!row) continue;
    await enqueueJob(tx, 'notification.deliver', { outboxId: row.id }, { maxAttempts: 6, dedupeKey: `outbox:${row.id}` });
    ids.push(row.id);
  }
  return ids;
}

// ---------------------------------------------------------------- delivery

/** Per-event attachments, built at delivery time (e.g. the e-ticket PDF). Registered by the owning module. */
type AttachmentBuilder = (ctx: AppContext, outbox: typeof schema.notificationOutbox.$inferSelect) => Promise<OutgoingMessage['attachments']>;
const attachmentBuilders = new Map<NotificationEvent, AttachmentBuilder>();
export function registerAttachments(event: NotificationEvent, fn: AttachmentBuilder) {
  attachmentBuilders.set(event, fn);
}

/**
 * Per-event delivery hooks (4.5). `guard` runs just before sending and returns a reason to skip the message
 * (e.g. the customer unsubscribed after it was queued); `headers` adds email headers (List-Unsubscribe).
 */
interface DeliveryHooks {
  guard?: (o: OutboxRow) => Promise<string | null>;
  headers?: (ctx: AppContext, o: OutboxRow) => Record<string, string>;
}
const deliveryHooks = new Map<NotificationEvent, DeliveryHooks>();
export function registerDeliveryHooks(event: NotificationEvent, hooks: DeliveryHooks) {
  deliveryHooks.set(event, hooks);
}

type OutboxRow = typeof schema.notificationOutbox.$inferSelect;
const WIPED = { wiped: true };

async function finish(o: OutboxRow, set: Partial<typeof schema.notificationOutbox.$inferInsert>) {
  await db()
    .update(schema.notificationOutbox)
    .set({ ...set, updatedAt: new Date(), ...(o.sensitive && set.status && set.status !== 'FAILED' && set.status !== 'PENDING' ? { payload: WIPED } : {}) })
    .where(eq(schema.notificationOutbox.id, o.id));
}

async function logAttempt(o: OutboxRow, status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED', error: string | null = null) {
  await db()
    .insert(schema.notifications)
    .values({ bookingId: o.bookingId, channel: o.channel, template: o.event, recipient: o.recipient, status, error, outboxId: o.id })
    .onConflictDoNothing();
}

export async function deliverOutbox(ctx: AppContext, outboxId: string, attempt = { attempts: 1, maxAttempts: 1 }) {
  const [o] = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.id, outboxId));
  if (!o || !['PENDING', 'FAILED'].includes(o.status)) return { status: o?.status ?? 'MISSING' };
  if (o.expiresAt && o.expiresAt < new Date()) {
    await finish(o, { status: 'SKIPPED', lastError: 'Expired before it could be delivered' });
    return { status: 'SKIPPED' };
  }
  const candidates = await db()
    .select()
    .from(schema.notificationTemplates)
    .where(and(eq(schema.notificationTemplates.event, o.event), eq(schema.notificationTemplates.channel, o.channel), inArray(schema.notificationTemplates.locale, [o.locale, 'en'])));
  // 7.1: the English template switches the message on or off for every language. A translation that is
  // switched off (not yet reviewed, say) is skipped and the English one is sent instead.
  const english = candidates.find((c) => c.locale === 'en');
  const t = (o.locale !== 'en' && candidates.find((c) => c.locale === o.locale && c.enabled)) || english;
  if (!t || !english?.enabled) {
    await finish(o, { status: 'SKIPPED', lastError: 'Template is switched off' });
    return { status: 'SKIPPED' };
  }
  const hooks = deliveryHooks.get(o.event as NotificationEvent);
  const skip = await hooks?.guard?.(o);
  if (skip) {
    await finish(o, { status: 'SKIPPED', lastError: skip });
    return { status: 'SKIPPED' };
  }
  // 7.6: a storefront's customer gets the agency's brand, and links to the storefront.
  const sf = o.storefrontId ? await storefrontBrand(o.storefrontId) : null;
  const msg = render(t, localiseVars(o.payload as Record<string, unknown>, t.locale, sf?.origin), t.locale, sf?.brand);
  const send = senderFor(ctx, o.channel as NotificationChannel);
  if (!send) {
    // Not a failure to retry: there is nothing to deliver through. Visible in Operations as SKIPPED.
    if (o.sensitive && ctx.env.NODE_ENV !== 'production') logger.warn({ to: maskValue(o.recipient), text: msg.text }, `${o.channel} not configured: one-time message (dev only)`);
    else logger.warn({ outboxId: o.id, channel: o.channel, event: o.event }, `${o.channel} not configured — message skipped`);
    await finish(o, { status: 'SKIPPED', lastError: `${o.channel === 'EMAIL' ? 'Email (SMTP)' : o.channel} is not configured` });
    await logAttempt(o, 'NOT_CONFIGURED');
    return { status: 'SKIPPED' };
  }
  try {
    const attachments = o.channel === 'EMAIL' ? await attachmentBuilders.get(o.event as NotificationEvent)?.(ctx, o) : undefined;
    const headers = o.channel === 'EMAIL' ? hooks?.headers?.(ctx, o) : undefined;
    await send({ to: o.recipient, subject: msg.subject, text: msg.text, html: msg.html, attachments, headers });
  } catch (e) {
    const err = ((e as Error).message ?? String(e)).slice(0, 1000);
    const dead = attempt.attempts >= attempt.maxAttempts;
    await finish(o, { status: dead ? 'DEAD' : 'FAILED', attempts: o.attempts + 1, lastError: err });
    await logAttempt(o, 'FAILED', err);
    throw e;
  }
  await finish(o, { status: 'SENT', attempts: o.attempts + 1, sentAt: new Date(), lastError: null, templateVersion: t.version, subject: o.sensitive ? null : msg.subject });
  await logAttempt(o, 'SENT');
  return { status: 'SENT' };
}

registerJobHandler<{ outboxId: string }>('notification.deliver', (p, ctx, job) => deliverOutbox(ctx, p.outboxId, job), {
  label: (p) => `Deliver message ${p.outboxId.slice(0, 8)}`,
  onDead: async (p, error) => {
    const [o] = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.id, p.outboxId));
    if (o && o.status !== 'SENT') await finish(o, { status: 'DEAD', lastError: error });
  },
});

// ---------------------------------------------------------------- operations

/** Try a FAILED / DEAD / SKIPPED message again (e.g. after fixing SMTP). Sensitive messages can't be retried. */
export async function retryOutbox(outboxId: string) {
  const [o] = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.id, outboxId));
  if (!o) throw new AppError('NOT_FOUND', 'Message not found');
  if (o.sensitive) throw new AppError('CONFLICT', 'One-time codes can’t be resent. Ask the customer to request a new one.');
  if (!['FAILED', 'DEAD', 'SKIPPED'].includes(o.status)) throw new AppError('CONFLICT', `This message is ${o.status.toLowerCase()}`);
  await db().transaction(async (tx) => {
    await tx.update(schema.notificationOutbox).set({ status: 'PENDING', lastError: null, updatedAt: new Date() }).where(eq(schema.notificationOutbox.id, o.id));
    await enqueueJob(tx, 'notification.deliver', { outboxId: o.id }, { maxAttempts: 6, dedupeKey: `outbox:${o.id}:retry:${Date.now()}` });
  });
  kickJobs();
}

/** Send a delivered message again as a new message (e.g. the customer lost the e-ticket email). */
export async function resendOutbox(outboxId: string) {
  const [o] = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.id, outboxId));
  if (!o) throw new AppError('NOT_FOUND', 'Message not found');
  if (o.sensitive) throw new AppError('CONFLICT', 'One-time codes can’t be resent. Ask the customer to request a new one.');
  if (o.status !== 'SENT') throw new AppError('CONFLICT', 'Only a delivered message can be resent; use Retry for failed ones');
  const id = await db().transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.notificationOutbox)
      .values({ event: o.event, channel: o.channel, locale: o.locale, recipient: o.recipient, payload: o.payload, sensitive: false, dedupeKey: `${o.dedupeKey}:resend:${Date.now()}`.slice(0, 160), bookingId: o.bookingId, agencyId: o.agencyId, userId: o.userId })
      .returning({ id: schema.notificationOutbox.id });
    await enqueueJob(tx, 'notification.deliver', { outboxId: row.id }, { maxAttempts: 6, dedupeKey: `outbox:${row.id}` });
    return row.id;
  });
  kickJobs();
  return id;
}
