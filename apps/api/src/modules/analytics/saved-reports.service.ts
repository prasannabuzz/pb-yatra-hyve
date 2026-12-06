/**
 * Saved and scheduled reports (7.8). Operations staff and agencies save an analytics table with a relative period
 * (yesterday, last 7 or 30 days, last month, this month) and filters, download it as CSV, and optionally have it
 * emailed as a CSV attachment every day, Monday or 1st of the month at 06:00 Nepal time.
 *
 * Recipients must belong to the same organisation and be allowed to see it: active staff with `report.view` for
 * Operations' reports, the agency's own active users with `b2b.report.view` for an agency's. They are checked again
 * when each email goes out. The CSV is built when the email is delivered, for the period fixed when it was queued.
 */
import { and, asc, eq, isNull, lte, ne } from 'drizzle-orm';
import {
  AGENCY_REPORT_KINDS,
  ANALYTICS_CHANNELS,
  PRODUCT_TYPES,
  REPORT_SCHEDULES,
  REPORT_WINDOWS,
  SAVED_REPORT_KINDS,
  STAFF_REPORT_KINDS,
  toCsv,
  windowDates,
  type FunnelCounts,
  type FunnelRowOf,
  type ReportSchedule,
  type SavedReportFilters,
  type SavedReportInput,
  type SavedReportKind,
  type SavedReportView,
} from '@yatrahyve/shared';
import { AppError } from '../../core/errors';
import { db, schema } from '../../db/client';
import { env } from '../../config/env';
import { logger } from '../../core/logger';
import { notify, registerAttachments } from '../notifications/notification.service';
import { resolveStaff } from '../identity/rbac.service';
import { agencyActorFor } from '../identity/agency-auth';
import { nptToday } from '../reports/reports.service';
import { agencyAnalytics, agencyPerformance, analyticsPeriod, funnelReport, marginsReport, supplierAnalytics, type Period } from './analytics.service';

const R = schema.savedReports;
type Row = typeof R.$inferSelect;
export type Owner = { kind: 'STAFF'; staffId: string } | { kind: 'AGENCY'; agencyId: string; agencyUserId: string };

// ---------------------------------------------------------------------------------------------------- CSV

const FUNNEL_COLS = ['visits', 'searched', 'saw_results', 'chose_option', 'gave_details', 'started_payment', 'paid', 'abandoned', 'conversion', 'abandon_rate'];
const funnelCells = (c: FunnelCounts) => [c.visits, c.search, c.results, c.offer, c.checkout, c.payment, c.booked, c.abandoned, c.conversion, c.abandonRate];
const funnelCsv = (rows: FunnelRowOf<string>[], first: string[], extra: (r: FunnelRowOf<string>) => (string | number | null)[] = (r) => [r.key, r.label]) => toCsv([...first, ...FUNNEL_COLS], rows.map((r) => [...extra(r), ...funnelCells(r)]));

/** One analytics table as CSV, with how many rows it has. */
export async function analyticsCsv(kind: SavedReportKind, p: Period, f: SavedReportFilters, agencyId?: string): Promise<{ csv: string; rows: number }> {
  const done = (head: string[], rows: (string | number | null)[][]) => ({ csv: toCsv(head, rows), rows: rows.length });
  switch (kind) {
    case 'funnel.products':
    case 'funnel.channels':
    case 'funnel.routes': {
      const r = await funnelReport(p, { product: f.product ?? null, channel: f.channel ?? null });
      if (kind === 'funnel.routes') return { csv: funnelCsv(r.routes, ['product', 'route'], (x) => [(x as (typeof r.routes)[number]).product, x.label]), rows: r.routes.length };
      const rows = kind === 'funnel.products' ? r.products : r.channels;
      return { csv: funnelCsv(rows, [kind === 'funnel.products' ? 'product' : 'channel', 'label']), rows: rows.length };
    }
    case 'suppliers': {
      const rows = await supplierAnalytics(p, f.product ?? null);
      return done(
        ['supplier', 'name', 'product', 'api_calls', 'failed_calls', 'failure_rate', 'p50_ms', 'p95_ms', 'bookings', 'refusals', 'refusal_rate', 'confirm_p50_seconds', 'confirm_p90_seconds', 'refunds', 'refunds_pending', 'refund_p50_hours', 'refund_p90_hours', 'oldest_pending_refund_hours'],
        rows.map((s) => [s.provider, s.name, s.productType, s.calls, s.failures, s.failureRate, s.p50Ms, s.p95Ms, s.bookings, s.refusals, s.refusalRate, s.confirmP50Seconds, s.confirmP90Seconds, s.refunds, s.refundsPending, s.refundP50Hours, s.refundP90Hours, s.oldestPendingRefundHours]),
      );
    }
    case 'suppliers.operations': {
      const rows = (await supplierAnalytics(p, f.product ?? null)).flatMap((s) => s.operations.map((o) => [s.provider, o.operation, o.calls, o.failures, o.failureRate, o.p50Ms, o.p95Ms]));
      return done(['supplier', 'operation', 'calls', 'failed', 'failure_rate', 'p50_ms', 'p95_ms'], rows);
    }
    case 'margins.products':
    case 'margins.suppliers':
    case 'margins.agencies': {
      const m = await marginsReport(p, f.product ?? null);
      const head = ['key', 'label', 'sold', 'gbv', 'supplier_cost', 'net_revenue', 'agency_commission', 'refunds', 'margin'];
      const cells = (r: (typeof m.products)[number]) => [r.key, r.label, r.sold, r.gbv, r.supplierCost, r.netRevenue, r.agencyCommission, r.refundAmount, r.margin];
      if (kind === 'margins.agencies') return done(['agency_code', ...head], m.agencies.map((r) => [r.agencyCode, ...cells(r)]));
      if (kind === 'margins.suppliers') return done(['product', ...head], m.suppliers.map((r) => [r.productType, ...cells(r)]));
      return done(head, m.products.map(cells));
    }
    case 'agencies.performance': {
      const rows = await agencyPerformance(p);
      return done(
        ['agency_code', 'name', 'type', 'bookings', 'sold', 'gbv', 'net_revenue', 'margin', 'commission', 'conversion', 'cancellation_rate', 'refund_rate', 'average_sale', 'portal_searches', 'portal_paid', 'last_booking_at'],
        rows.map((a) => [a.agencyCode, a.name, a.accountType, a.bookings, a.sold, a.gbv, a.netRevenue, a.margin, a.commission, a.conversion, a.cancellationRate, a.refundRate, a.averageSale, a.portalSearches, a.portalBooked, a.lastBookingAt]),
      );
    }
    case 'agency.funnel': {
      if (!agencyId) throw new AppError('VALIDATION_ERROR', 'This report is for an agency');
      const a = await agencyAnalytics(agencyId, p);
      return { csv: funnelCsv(a.funnel.products, ['product', 'label']), rows: a.funnel.products.length };
    }
    case 'agency.margins': {
      if (!agencyId) throw new AppError('VALIDATION_ERROR', 'This report is for an agency');
      const a = await agencyAnalytics(agencyId, p);
      return done(['product', 'label', 'sold', 'sales', 'commission', 'markup', 'earnings', 'margin'], a.margins.products.map((r) => [r.key, r.label, r.sold, r.sales, r.commission, r.markup, r.earnings, r.margin]));
    }
  }
}

// ---------------------------------------------------------------------------------------------- scheduling

/** The next run after `after`: 06:00 Nepal time the next day, Monday or 1st of the month. */
export function nextRunAfter(schedule: ReportSchedule, after: Date): Date | null {
  if (schedule === 'NONE') return null;
  const NPT = 5.75 * 3600_000;
  const local = new Date(after.getTime() + NPT);
  const at = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d, 6, 0) - NPT);
  let c = at(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  if (c <= after) c = at(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1);
  if (schedule === 'WEEKLY') while (new Date(c.getTime() + NPT).getUTCDay() !== 1) c = new Date(c.getTime() + 86_400_000);
  if (schedule === 'MONTHLY') while (new Date(c.getTime() + NPT).getUTCDate() !== 1) c = new Date(c.getTime() + 86_400_000);
  return c;
}

// ---------------------------------------------------------------------------------------------- recipients

/** Who may receive this owner's reports: emails, lower-cased. */
export async function allowedRecipients(owner: { kind: 'STAFF' } | { kind: 'AGENCY'; agencyId: string }): Promise<{ email: string; name: string }[]> {
  if (owner.kind === 'STAFF') {
    const S = schema.staffUsers;
    const staff = await db().select({ id: S.id, email: S.email, name: S.fullName }).from(S).where(and(eq(S.isActive, true), isNull(S.deletedAt))).orderBy(asc(S.fullName));
    const ok = await Promise.all(staff.map(async (s) => (await resolveStaff(s.id)).permissions.has('report.view')));
    return staff.filter((_, i) => ok[i]).map((s) => ({ email: s.email.toLowerCase(), name: s.name }));
  }
  const U = schema.agencyUsers;
  const users = await db().select({ id: U.id, email: U.email, name: U.fullName }).from(U).where(and(eq(U.agencyId, owner.agencyId), eq(U.isActive, true))).orderBy(asc(U.fullName));
  const ok = await Promise.all(users.map(async (u) => (await agencyActorFor(u.id).catch(() => null))?.permissions.has('b2b.report.view') ?? false));
  return users.filter((_, i) => ok[i]).map((u) => ({ email: u.email.toLowerCase(), name: u.name }));
}

// ---------------------------------------------------------------------------------------------- CRUD

function view(r: Row): SavedReportView {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind as SavedReportKind,
    window: r.window as SavedReportView['window'],
    filters: (r.filters ?? {}) as SavedReportFilters,
    schedule: r.schedule as ReportSchedule,
    recipients: r.recipients,
    createdBy: r.createdByStaff ?? r.createdByAgencyUser,
    nextRunAt: r.nextRunAt?.toISOString() ?? null,
    lastRunAt: r.lastRunAt?.toISOString() ?? null,
    lastStatus: r.lastStatus,
    lastError: r.lastError,
    createdAt: r.createdAt.toISOString(),
  };
}

const ownerWhere = (o: Owner) => (o.kind === 'STAFF' ? and(eq(R.ownerKind, 'STAFF'), isNull(R.deletedAt)) : and(eq(R.ownerKind, 'AGENCY'), eq(R.agencyId, o.agencyId), isNull(R.deletedAt)));

export async function listSavedReports(o: Owner): Promise<SavedReportView[]> {
  return (await db().select().from(R).where(ownerWhere(o)).orderBy(asc(R.name))).map(view);
}

async function own(o: Owner, id: string): Promise<Row> {
  const [r] = await db().select().from(R).where(and(eq(R.id, id), ownerWhere(o)));
  if (!r) throw new AppError('NOT_FOUND', 'Report not found');
  return r;
}

async function validate(o: Owner, input: SavedReportInput) {
  const name = input.name.trim();
  if (!name) throw new AppError('VALIDATION_ERROR', 'Give the report a name');
  if (!SAVED_REPORT_KINDS.includes(input.kind)) throw new AppError('VALIDATION_ERROR', 'Unknown report');
  const kinds = o.kind === 'STAFF' ? STAFF_REPORT_KINDS : AGENCY_REPORT_KINDS;
  if (!kinds.includes(input.kind)) throw new AppError('VALIDATION_ERROR', 'This report isn’t available here');
  if (!REPORT_WINDOWS.includes(input.window)) throw new AppError('VALIDATION_ERROR', 'Unknown period');
  if (!REPORT_SCHEDULES.includes(input.schedule)) throw new AppError('VALIDATION_ERROR', 'Unknown schedule');
  const filters: SavedReportFilters = {};
  if (input.filters?.product) {
    if (!PRODUCT_TYPES.includes(input.filters.product)) throw new AppError('VALIDATION_ERROR', 'Unknown product');
    filters.product = input.filters.product;
  }
  if (input.filters?.channel && o.kind === 'STAFF') {
    if (!ANALYTICS_CHANNELS.includes(input.filters.channel)) throw new AppError('VALIDATION_ERROR', 'Unknown channel');
    filters.channel = input.filters.channel;
  }
  const recipients = [...new Set(input.recipients.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (input.schedule !== 'NONE' && !recipients.length) throw new AppError('VALIDATION_ERROR', 'Choose who gets the emails');
  if (recipients.length > 20) throw new AppError('VALIDATION_ERROR', 'Up to 20 recipients');
  if (recipients.length) {
    const allowed = new Set((await allowedRecipients(o.kind === 'STAFF' ? { kind: 'STAFF' } : { kind: 'AGENCY', agencyId: o.agencyId })).map((r) => r.email));
    const bad = recipients.filter((e) => !allowed.has(e));
    if (bad.length)
      throw new AppError('VALIDATION_ERROR', o.kind === 'STAFF' ? 'Reports go only to YatraHyve staff who can view reports' : 'Reports go only to your own users who can view reports', { recipients: bad });
  }
  return { name: name.slice(0, 120), kind: input.kind, window: input.window, filters, schedule: input.schedule, recipients };
}

export async function saveReport(o: Owner, id: string | null, input: SavedReportInput): Promise<SavedReportView> {
  const v = await validate(o, input);
  const now = new Date();
  if (id) {
    const cur = await own(o, id);
    const nextRunAt = v.schedule === cur.schedule && cur.nextRunAt ? cur.nextRunAt : nextRunAfter(v.schedule, now);
    const [r] = await db().update(R).set({ ...v, nextRunAt, updatedAt: now }).where(eq(R.id, cur.id)).returning();
    return view(r);
  }
  const [r] = await db()
    .insert(R)
    .values({
      ...v,
      ownerKind: o.kind,
      agencyId: o.kind === 'AGENCY' ? o.agencyId : null,
      createdByStaff: o.kind === 'STAFF' ? o.staffId : null,
      createdByAgencyUser: o.kind === 'AGENCY' ? o.agencyUserId : null,
      nextRunAt: nextRunAfter(v.schedule, now),
    })
    .returning();
  return view(r);
}

export async function deleteReport(o: Owner, id: string) {
  const r = await own(o, id);
  await db().update(R).set({ deletedAt: new Date(), nextRunAt: null, updatedAt: new Date() }).where(eq(R.id, r.id));
}

const periodOf = (w: SavedReportView['window'], today = nptToday()) => analyticsPeriod(windowDates(w, today));

/** The saved report's CSV for its period as of today. */
export async function savedReportCsv(o: Owner, id: string) {
  const r = await own(o, id);
  const p = periodOf(r.window as SavedReportView['window']);
  const out = await analyticsCsv(r.kind as SavedReportKind, p, (r.filters ?? {}) as SavedReportFilters, r.agencyId ?? undefined);
  return { ...out, filename: `${r.name.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'report'}-${p.from}-to-${p.to}.csv` };
}

const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Queue the emails for one saved report now. Returns how many went to the outbox. */
async function send(r: Row, runKey: string): Promise<number> {
  const p = periodOf(r.window as SavedReportView['window']);
  const { rows } = await analyticsCsv(r.kind as SavedReportKind, p, (r.filters ?? {}) as SavedReportFilters, r.agencyId ?? undefined);
  const allowed = new Set((await allowedRecipients(r.ownerKind === 'STAFF' ? { kind: 'STAFF' } : { kind: 'AGENCY', agencyId: r.agencyId! })).map((x) => x.email));
  const to = r.recipients.filter((e) => allowed.has(e.toLowerCase()));
  const appUrl = r.ownerKind === 'STAFF' ? `${env().PUBLIC_ADMIN_URL.replace(/\/$/, '')}/analytics` : `${env().PUBLIC_BUSINESS_URL.replace(/\/$/, '')}/analytics`;
  for (const email of to)
    await notify(db(), {
      event: 'SCHEDULED_REPORT',
      to: { email },
      vars: { reportName: r.name, period: p.from === p.to ? fmt(p.from) : `${fmt(p.from)} – ${fmt(p.to)}`, rows: String(rows), appUrl, reportId: r.id, from: p.from, to: p.to },
      agencyId: r.agencyId ?? undefined,
      dedupeKey: `saved-report:${r.id}:${runKey}:${email}`,
    });
  return to.length;
}

export async function sendReportNow(o: Owner, id: string) {
  const r = await own(o, id);
  if (!r.recipients.length) throw new AppError('VALIDATION_ERROR', 'Add recipients first');
  const sent = await send(r, `now-${Date.now()}`);
  await db().update(R).set({ lastRunAt: new Date(), lastStatus: 'SENT', lastError: null }).where(eq(R.id, r.id));
  return { sent };
}

/** The scheduler task: every due report is claimed by moving its next run, then emailed. */
export async function runDueReports(now = new Date()) {
  const due = await db()
    .select()
    .from(R)
    .where(and(isNull(R.deletedAt), ne(R.schedule, 'NONE'), lte(R.nextRunAt, now)))
    .limit(100);
  let sent = 0;
  let failed = 0;
  for (const r of due) {
    const next = nextRunAfter(r.schedule as ReportSchedule, now);
    const [claimed] = await db()
      .update(R)
      .set({ nextRunAt: next })
      .where(and(eq(R.id, r.id), eq(R.nextRunAt, r.nextRunAt!)))
      .returning({ id: R.id });
    if (!claimed) continue;
    try {
      const n = await send(r, r.nextRunAt!.toISOString());
      await db().update(R).set({ lastRunAt: now, lastStatus: n ? 'SENT' : 'NO_ONE', lastError: n ? null : 'None of the recipients can receive it any more' }).where(eq(R.id, r.id));
      sent += n;
    } catch (e) {
      failed++;
      logger.error({ err: e, reportId: r.id }, 'Could not send a scheduled report');
      await db()
        .update(R)
        .set({ lastRunAt: now, lastStatus: 'FAILED', lastError: e instanceof Error ? e.message.slice(0, 500) : 'Failed' })
        .where(eq(R.id, r.id));
    }
  }
  return { due: due.length, sent, failed };
}

// The CSV goes with the email; it is built at delivery for the period fixed when the email was queued.
registerAttachments('SCHEDULED_REPORT', async (_ctx, o) => {
  const v = (o.payload ?? {}) as Record<string, string>;
  if (!v.reportId || !v.from || !v.to) return undefined;
  const [r] = await db().select().from(R).where(eq(R.id, v.reportId));
  if (!r || r.deletedAt) return undefined;
  const { csv } = await analyticsCsv(r.kind as SavedReportKind, analyticsPeriod({ from: v.from, to: v.to }), (r.filters ?? {}) as SavedReportFilters, r.agencyId ?? undefined);
  return [{ filename: `${r.name.replace(/[^\w-]+/g, '-').toLowerCase()}-${v.from}-to-${v.to}.csv`, content: Buffer.from(csv, 'utf8'), contentType: 'text/csv' }];
});

