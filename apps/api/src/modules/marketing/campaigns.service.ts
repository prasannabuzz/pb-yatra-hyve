import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CampaignAudience, CampaignData, CampaignSendView, CampaignStatus } from '@yatrahyve/shared';
import { DEFAULT_TEMPLATES, render } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Db, type Tx } from '../../db/client';
import { env } from '../../config/env';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { enqueueJob, registerJobHandler } from '../jobs/jobs.service';
import { notify, registerDeliveryHooks } from '../notifications/notification.service';
import { normaliseEmail, unsubscribeUrls } from './consent.service';

/**
 * Email campaigns (4.5). A campaign is a CMS entry (type `campaign`). Publishing it, once approved, sends it:
 *
 *   publish ──► email_campaigns row + campaign.prepare job
 *           ──► recipients = consenting, active customers in the audience, minus the suppression list
 *           ──► campaign.batch jobs: CAMPAIGN_BATCH_SIZE messages into the outbox every CAMPAIGN_BATCH_SECONDS
 *           ──► the outbox delivers, re-checking consent and suppression just before each send.
 *
 * A campaign is sent once. Unpublishing, archiving or deleting it while it is going out cancels the rest.
 */

type EntryRow = typeof schema.cmsEntries.$inferSelect;
type CampaignRow = typeof schema.emailCampaigns.$inferSelect;

const sentAlready = async (d: Db | Tx, entryId: string) => (await d.select({ id: schema.emailCampaigns.id, status: schema.emailCampaigns.status }).from(schema.emailCampaigns).where(eq(schema.emailCampaigns.entryId, entryId)))[0] ?? null;

/** Content edits to a campaign that has gone out (or was cancelled) are refused: what was sent is the record. */
export async function assertCampaignEditable(entryId: string | undefined) {
  if (!entryId) return;
  if (await sentAlready(db(), entryId)) throw new AppError('INVALID_STATE_TRANSITION', 'This campaign has already been sent, so it can’t be changed. Duplicate it to send something new.');
}

/** Checks before a campaign may be published (= sent). */
export async function assertCampaignSendable(ctx: AppContext, e: EntryRow, scheduled: boolean) {
  if (e.status !== 'APPROVED') throw new AppError('FORBIDDEN', 'A campaign must be approved before it is sent');
  if (await sentAlready(db(), e.id)) throw new AppError('INVALID_STATE_TRANSITION', 'This campaign has already been sent (or cancelled). Duplicate it to send it again.');
  if (!ctx.mailer.isConfigured()) throw new AppError('CONFLICT', 'Email isn’t set up on this server (SMTP), so the campaign can’t be sent.');
  if (!scheduled && (await audienceSize((e.data as CampaignData).audience)) === 0) throw new AppError('CONFLICT', 'No customers in this audience have agreed to marketing emails yet.');
}

/** Called in the publish transaction (now or on schedule). */
export async function queueCampaign(tx: Tx, e: EntryRow, actorId: string | null) {
  const data = (e.publishedData ?? e.data) as CampaignData;
  const [row] = await tx
    .insert(schema.emailCampaigns)
    .values({ entryId: e.id, title: e.publishedTitle ?? e.title, subject: data.subject, content: data, audience: data.audience, createdBy: actorId })
    .onConflictDoNothing({ target: schema.emailCampaigns.entryId })
    .returning({ id: schema.emailCampaigns.id });
  if (row) await enqueueJob(tx, 'campaign.prepare', { campaignId: row.id }, { dedupeKey: `campaign:${row.id}:prepare` });
  return row?.id ?? null;
}

/**
 * Unpublish, archive or delete: stop what hasn't gone yet, including messages already in the outbox waiting or
 * retrying (the delivery check skips them). Messages already delivered stay delivered. A campaign whose every
 * message has been delivered or settled is left as it is.
 */
export async function cancelCampaign(tx: Tx, entryId: string) {
  const [c] = await tx.select().from(schema.emailCampaigns).where(eq(schema.emailCampaigns.entryId, entryId));
  if (!c || c.status === 'CANCELLED') return false;
  if (c.status === 'DONE') {
    const res = await tx.execute(sql`
      select 1 from campaign_recipients r join notification_outbox o on o.id = r.outbox_id
      where r.campaign_id = ${c.id} and o.status in ('PENDING', 'FAILED') limit 1`);
    if (!rowsOf(res).length) return false;
  }
  await tx.update(schema.emailCampaigns).set({ status: 'CANCELLED', cancelledAt: new Date() }).where(eq(schema.emailCampaigns.id, c.id));
  await tx
    .update(schema.campaignRecipients)
    .set({ status: 'SKIPPED', skipReason: 'Campaign cancelled' })
    .where(and(eq(schema.campaignRecipients.campaignId, c.id), eq(schema.campaignRecipients.status, 'PENDING')));
  return true;
}

// ---------------------------------------------------------------- audience

/** Consenting, active customers not on the suppression list, narrowed by the audience. Raw SQL over `users u`. */
function audienceWhere(audience: CampaignAudience) {
  // 7.6: a storefront's customers agreed to the agency's site, not to YatraHyve's marketing.
  const base = sql`u.storefront_id is null and u.marketing_consent and u.is_active and not exists (select 1 from marketing_suppressions s where s.email = lower(u.email))`;
  if (audience === 'BOOKED') return sql`${base} and exists (select 1 from bookings b where b.user_id = u.id and b.status = 'TICKETED')`;
  if (audience === 'NOT_BOOKED') return sql`${base} and not exists (select 1 from bookings b where b.user_id = u.id)`;
  return base;
}

const rowsOf = <T>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[]));

export async function audienceSize(audience: CampaignAudience): Promise<number> {
  const res = await db().execute(sql`select count(*)::int as n from users u where ${audienceWhere(audience)}`);
  return rowsOf<{ n: number }>(res)[0]?.n ?? 0;
}

// ---------------------------------------------------------------- jobs

const absolute = (href: string) => (/^https?:\/\//.test(href) ? href : `${env().PUBLIC_WEB_URL.replace(/\/$/, '')}${href.startsWith('/') ? '' : '/'}${href}`);

/** The campaign's text as the template's {{content}}: body, then the call to action as a clickable line. */
export function campaignContent(d: CampaignData) {
  const cta = d.ctaUrl ? `\n\n${d.ctaLabel || 'Find out more'}: ${absolute(d.ctaUrl)}` : '';
  return `${d.body.trim()}${cta}`;
}

async function prepare(campaignId: string) {
  const [c] = await db().select().from(schema.emailCampaigns).where(eq(schema.emailCampaigns.id, campaignId));
  if (!c || c.status !== 'PREPARING') return { status: c?.status ?? 'MISSING' };
  await db().execute(sql`
    insert into campaign_recipients (campaign_id, user_id, email)
    select ${campaignId}, u.id, lower(u.email) from users u where ${audienceWhere(c.audience as CampaignAudience)}
    on conflict do nothing`);
  const n = await db().$count(schema.campaignRecipients, eq(schema.campaignRecipients.campaignId, campaignId));
  await db().transaction(async (tx) => {
    const [row] = await tx
      .update(schema.emailCampaigns)
      .set({ status: n ? 'SENDING' : 'DONE', recipientCount: n, startedAt: new Date(), ...(n ? {} : { finishedAt: new Date() }) })
      .where(and(eq(schema.emailCampaigns.id, campaignId), eq(schema.emailCampaigns.status, 'PREPARING')))
      .returning();
    if (row && n) await enqueueJob(tx, 'campaign.batch', { campaignId, n: 1 }, { dedupeKey: `campaign:${campaignId}:batch:1` });
  });
  logger.info({ campaignId, recipients: n }, 'Campaign prepared');
  return { recipients: n };
}

async function batch(campaignId: string, n: number) {
  const [c] = await db().select().from(schema.emailCampaigns).where(eq(schema.emailCampaigns.id, campaignId));
  if (!c || c.status !== 'SENDING') return { status: c?.status ?? 'MISSING' };
  const content = campaignContent(c.content as CampaignData);
  const size = env().CAMPAIGN_BATCH_SIZE;
  const queued = await db().transaction(async (tx) => {
    const res = await tx.execute(sql`
      select r.id, r.user_id, r.email, u.full_name from campaign_recipients r left join users u on u.id = r.user_id
      where r.campaign_id = ${campaignId} and r.status = 'PENDING' order by r.id limit ${size} for update of r skip locked`);
    const rows = rowsOf<{ id: string; user_id: string | null; email: string; full_name: string | null }>(res);
    for (const r of rows) {
      if (!r.user_id) {
        await tx.update(schema.campaignRecipients).set({ status: 'SKIPPED', skipReason: 'Account deleted' }).where(eq(schema.campaignRecipients.id, r.id));
        continue;
      }
      const ids = await notify(tx, {
        event: 'MARKETING_CAMPAIGN',
        to: { email: r.email },
        vars: { name: r.full_name ?? 'traveller', subject: c.subject, content, unsubscribeUrl: unsubscribeUrls(r.user_id, campaignId).page, campaignId },
        dedupeKey: `campaign:${campaignId}:${r.id}`,
        userId: r.user_id,
      });
      await tx
        .update(schema.campaignRecipients)
        .set(ids[0] ? { status: 'QUEUED', outboxId: ids[0] } : { status: 'SKIPPED', skipReason: 'Campaign emails are switched off in Operations' })
        .where(eq(schema.campaignRecipients.id, r.id));
    }
    const left = await tx.$count(schema.campaignRecipients, and(eq(schema.campaignRecipients.campaignId, campaignId), eq(schema.campaignRecipients.status, 'PENDING')));
    if (left) {
      await enqueueJob(tx, 'campaign.batch', { campaignId, n: n + 1 }, { dedupeKey: `campaign:${campaignId}:batch:${n + 1}`, runAt: new Date(Date.now() + env().CAMPAIGN_BATCH_SECONDS * 1000) });
    } else {
      await tx.update(schema.emailCampaigns).set({ status: 'DONE', finishedAt: new Date() }).where(and(eq(schema.emailCampaigns.id, campaignId), eq(schema.emailCampaigns.status, 'SENDING')));
    }
    return rows.length;
  });
  return { batch: n, queued };
}

registerJobHandler<{ campaignId: string }>('campaign.prepare', (p) => prepare(p.campaignId), { label: (p) => `Prepare campaign ${p.campaignId.slice(0, 8)}` });
registerJobHandler<{ campaignId: string; n: number }>('campaign.batch', (p) => batch(p.campaignId, p.n), { label: (p) => `Campaign ${p.campaignId.slice(0, 8)}, batch ${p.n}` });

// ---------------------------------------------------------------- delivery checks

registerDeliveryHooks('MARKETING_CAMPAIGN', {
  /** Just before sending: the customer may have unsubscribed, or the campaign been cancelled, since it was queued. */
  async guard(o) {
    const campaignId = (o.payload as { campaignId?: string }).campaignId;
    if (campaignId) {
      const [c] = await db().select({ status: schema.emailCampaigns.status }).from(schema.emailCampaigns).where(eq(schema.emailCampaigns.id, campaignId));
      if (c?.status === 'CANCELLED') return 'Campaign cancelled';
    }
    if (!o.userId) return 'No customer account';
    const [u] = await db().select({ consent: schema.users.marketingConsent, active: schema.users.isActive, email: schema.users.email }).from(schema.users).where(eq(schema.users.id, o.userId));
    if (!u || !u.active) return 'Account closed';
    if (!u.consent) return 'Unsubscribed';
    const [s] = await db().select({ reason: schema.marketingSuppressions.reason }).from(schema.marketingSuppressions).where(eq(schema.marketingSuppressions.email, normaliseEmail(o.recipient)));
    if (s) return 'On the suppression list';
    return null;
  },
  /** RFC 2369 / 8058: mail apps show an Unsubscribe button that unsubscribes in one click. */
  headers(_ctx, o): Record<string, string> {
    if (!o.userId) return {};
    const urls = unsubscribeUrls(o.userId, (o.payload as { campaignId?: string }).campaignId ?? null);
    return { 'List-Unsubscribe': `<${urls.oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
  },
});

// ---------------------------------------------------------------- views

export async function campaignSend(entryId: string): Promise<CampaignSendView | null> {
  const [row] = await db()
    .select({ c: schema.emailCampaigns, by: schema.staffUsers.fullName })
    .from(schema.emailCampaigns)
    .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.emailCampaigns.createdBy))
    .where(eq(schema.emailCampaigns.entryId, entryId));
  if (!row) return null;
  return toView(row.c, row.by);
}

async function toView(c: CampaignRow, by: string | null): Promise<CampaignSendView> {
  const res = await db().execute(sql`
    select r.status as rs, o.status as os, count(*)::int as n
    from campaign_recipients r left join notification_outbox o on o.id = r.outbox_id
    where r.campaign_id = ${c.id} group by 1, 2`);
  const counts = { pending: 0, sent: 0, failed: 0, skipped: 0 };
  for (const { rs, os, n } of rowsOf<{ rs: string; os: string | null; n: number }>(res)) {
    if (rs === 'SKIPPED' || os === 'SKIPPED' || os === 'CANCELLED') counts.skipped += n;
    else if (os === 'SENT') counts.sent += n;
    else if (os === 'DEAD') counts.failed += n;
    else counts.pending += n;
  }
  const unsubscribed = await db().$count(schema.marketingConsentLog, and(eq(schema.marketingConsentLog.campaignId, c.id), eq(schema.marketingConsentLog.granted, false)));
  return {
    id: c.id,
    entryId: c.entryId,
    status: c.status as CampaignStatus,
    audience: c.audience as CampaignAudience,
    recipients: c.recipientCount,
    ...counts,
    unsubscribed,
    startedAt: c.startedAt?.toISOString() ?? null,
    finishedAt: c.finishedAt?.toISOString() ?? null,
    cancelledAt: c.cancelledAt?.toISOString() ?? null,
    createdByName: by,
  };
}

/** The email as a customer would get it, from the template Operations keeps (CMS preview). */
export async function previewCampaign(d: CampaignData, name = 'Sita Rai') {
  const [t] = await db()
    .select()
    .from(schema.notificationTemplates)
    .where(and(eq(schema.notificationTemplates.event, 'MARKETING_CAMPAIGN'), eq(schema.notificationTemplates.channel, 'EMAIL'), eq(schema.notificationTemplates.locale, 'en')));
  const tpl = t ?? { ...DEFAULT_TEMPLATES.find((x) => x.event === 'MARKETING_CAMPAIGN')!, channel: 'EMAIL', subject: '{{subject}}' };
  const msg = render({ channel: 'EMAIL', subject: tpl.subject ?? '{{subject}}', body: tpl.body, event: 'MARKETING_CAMPAIGN' }, { name, subject: d.subject, content: campaignContent(d), unsubscribeUrl: `${env().PUBLIC_WEB_URL.replace(/\/$/, '')}/unsubscribe?t=…` });
  return { ...msg, enabled: t ? t.enabled : true };
}
