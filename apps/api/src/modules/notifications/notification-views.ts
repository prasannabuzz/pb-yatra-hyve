import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { NotificationChannel, NotificationEvent, NotificationTemplateView, OutboxStatus, OutboxView } from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { maskValue } from '../../core/mask';

/** Read models for Operations → Notifications. */

export async function templateViews(): Promise<NotificationTemplateView[]> {
  const rows = await db()
    .select({ t: schema.notificationTemplates, by: schema.staffUsers.fullName })
    .from(schema.notificationTemplates)
    .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.notificationTemplates.updatedBy))
    .orderBy(schema.notificationTemplates.event, schema.notificationTemplates.channel, schema.notificationTemplates.locale);
  return rows.map(({ t, by }) => ({
    id: t.id,
    event: t.event as NotificationEvent,
    channel: t.channel as NotificationChannel,
    locale: t.locale,
    subject: t.subject,
    body: t.body,
    enabled: t.enabled,
    version: t.version,
    updatedAt: t.updatedAt.toISOString(),
    updatedByName: by ?? null,
  }));
}

export interface OutboxFilter {
  status?: OutboxStatus;
  event?: NotificationEvent;
  channel?: NotificationChannel;
  bookingId?: string;
  agencyId?: string;
  /** Booking reference, or (for viewers who may see customer details) the exact recipient. */
  q?: string;
  page: number;
  pageSize: number;
}

export async function listOutbox(f: OutboxFilter, opts: { showRecipients: boolean }): Promise<{ items: OutboxView[]; total: number }> {
  const o = schema.notificationOutbox;
  const where: SQL[] = [];
  if (f.status) where.push(eq(o.status, f.status));
  if (f.event) where.push(eq(o.event, f.event));
  if (f.channel) where.push(eq(o.channel, f.channel));
  if (f.bookingId) where.push(eq(o.bookingId, f.bookingId));
  if (f.agencyId) where.push(eq(o.agencyId, f.agencyId));
  if (f.q) {
    const q = f.q.trim();
    where.push(
      opts.showRecipients
        ? sql`(upper(${schema.bookings.reference}) = upper(${q}) or lower(${o.recipient}) = lower(${q}))`
        : sql`upper(${schema.bookings.reference}) = upper(${q})`,
    );
  }
  const cond = where.length ? and(...where) : undefined;
  const base = () =>
    db()
      .select({
        o,
        reference: schema.bookings.reference,
        agencyCode: schema.agencies.code,
        nextAttemptAt: sql<string | null>`(select min(j.run_at) from jobs j where j.status = 'QUEUED' and j.kind = 'notification.deliver' and j.payload->>'outboxId' = notification_outbox.id::text)`,
      })
      .from(o)
      .leftJoin(schema.bookings, eq(schema.bookings.id, o.bookingId))
      .leftJoin(schema.agencies, eq(schema.agencies.id, o.agencyId))
      .where(cond);
  const [rows, [{ n }]] = await Promise.all([
    base()
      .orderBy(desc(o.createdAt))
      .limit(f.pageSize)
      .offset((f.page - 1) * f.pageSize),
    db()
      .select({ n: sql<number>`count(*)::int` })
      .from(o)
      .leftJoin(schema.bookings, eq(schema.bookings.id, o.bookingId))
      .where(cond),
  ]);
  return {
    total: n,
    items: rows.map((r) => ({
      id: r.o.id,
      event: r.o.event as NotificationEvent,
      channel: r.o.channel as NotificationChannel,
      recipient: opts.showRecipients ? r.o.recipient : maskValue(r.o.recipient),
      status: r.o.status as OutboxStatus,
      attempts: r.o.attempts,
      lastError: r.o.lastError,
      subject: r.o.subject,
      bookingReference: r.reference ?? null,
      agencyCode: r.agencyCode ?? null,
      createdAt: r.o.createdAt.toISOString(),
      sentAt: r.o.sentAt?.toISOString() ?? null,
      nextAttemptAt: r.nextAttemptAt ? new Date(r.nextAttemptAt).toISOString() : null,
      sensitive: r.o.sensitive,
    })),
  };
}

/** Counts by status for the last 24 hours, for the page header and dashboard. */
export async function outboxCounts() {
  const rows = await db()
    .select({ status: schema.notificationOutbox.status, n: sql<number>`count(*)::int` })
    .from(schema.notificationOutbox)
    .where(sql`${schema.notificationOutbox.createdAt} > now() - interval '24 hours'`)
    .groupBy(schema.notificationOutbox.status);
  const out: Record<string, number> = {};
  for (const r of rows) out[r.status] = r.n;
  return out;
}
