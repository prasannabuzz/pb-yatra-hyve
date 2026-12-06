import { and, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { logger } from '../../core/logger';
import { expireHolds } from '../bookings/booking.service';
import { reconcilePayments } from '../payments/payment.service';
import { reconcileTopups } from '../b2b/agency-wallet.service';
import { purgeExpiredOffers } from '../search/search.service';
import { reconcileTicketing } from '../tickets/ticketing.service';
import { runLedgerCheck } from '../ledger/ledger.service';
import { promoteScheduled } from '../cms/cms-entries.service';
import { queueTravelReminders } from '../notifications/booking-events';
import { runSlaSweep } from '../support/sla.service';
import { attachJobRunner, pruneJobs, runDueJobs } from './jobs.service';
import { registerSchedule, syncSchedules, tickScheduler } from './scheduler';
import '../esim/esim.jobs';
import { issueDueCorporateInvoices } from '../corporate/corporate-billing.service';
import { runDueReports } from '../analytics/saved-reports.service';
import { pruneAnalyticsEvents } from '../analytics/collect';

let running = false;

/** Booking reconciliation: payments, ticketing, expired holds, stale offers. Also "Run jobs now" in Operations. */
export async function runJobsOnce(ctx: AppContext) {
  if (running) return { skipped: true };
  running = true;
  try {
    const payments = await reconcilePayments(ctx);
    const topups = await reconcileTopups(ctx);
    const ticketing = await reconcileTicketing(ctx);
    const expired = await expireHolds();
    const purgedOffers = await purgeExpiredOffers();
    const out = { payments, topups, ticketing, expired, purgedOffers };
    if (payments || topups || ticketing || expired) logger.info(out, 'Reconciliation run');
    return out;
  } finally {
    running = false;
  }
}

/** Wipe one-time codes from outbox rows that are finished or expired; mark expired pending ones skipped. */
export async function notificationHousekeeping() {
  const now = new Date();
  const expired = await db()
    .update(schema.notificationOutbox)
    .set({ status: 'SKIPPED', lastError: 'Expired before it could be delivered', payload: { wiped: true }, updatedAt: now })
    .where(and(inArray(schema.notificationOutbox.status, ['PENDING', 'FAILED']), isNotNull(schema.notificationOutbox.expiresAt), lt(schema.notificationOutbox.expiresAt, now)))
    .returning({ id: schema.notificationOutbox.id });
  const wiped = await db()
    .update(schema.notificationOutbox)
    .set({ payload: { wiped: true } })
    .where(
      and(
        eq(schema.notificationOutbox.sensitive, true),
        sql`${schema.notificationOutbox.payload}->>'wiped' is null`,
        or(inArray(schema.notificationOutbox.status, ['SENT', 'SKIPPED', 'DEAD', 'CANCELLED']), lt(schema.notificationOutbox.expiresAt, now)),
      ),
    )
    .returning({ id: schema.notificationOutbox.id });
  return { expired: expired.length, wiped: wiped.length, prunedJobs: await pruneJobs(14) };
}

// ---------------------------------------------------------------- recurring tasks (one instance runs each)

registerSchedule({
  name: 'bookings.reconcile',
  label: 'Booking reconciliation',
  description: 'Confirms pending payments and ticket issuance with the gateway and airline, expires unpaid holds, clears stale search offers.',
  intervalSeconds: (ctx) => ctx.env.JOBS_INTERVAL_SECONDS,
  run: runJobsOnce,
});
registerSchedule({
  name: 'cms.publish-scheduled',
  label: 'CMS scheduled publishing',
  description: 'Publishes CMS entries whose scheduled time has come.',
  intervalSeconds: () => 30,
  run: () => promoteScheduled(),
});
registerSchedule({
  name: 'ledger.check',
  label: 'Ledger check',
  description: 'Posts any missing booking journals, then confirms every balance matches its entries.',
  intervalSeconds: (ctx) => ctx.env.LEDGER_CHECK_INTERVAL_MINUTES * 60,
  run: async () => {
    const c = await runLedgerCheck();
    if (!c.ok) throw new Error(`Ledger check failed: ${(c.mismatches as unknown[]).length} mismatches, ${c.unbalancedJournals} unbalanced journals`);
    return { ok: c.ok, posted: c.posted, accounts: c.accountsChecked };
  },
});
registerSchedule({
  name: 'support.sla',
  label: 'Support SLAs',
  description: 'Flags support requests past their SLA, escalates them, and closes requests resolved more than SUPPORT_AUTO_CLOSE_DAYS ago.',
  intervalSeconds: (ctx) => ctx.env.SUPPORT_SLA_INTERVAL_SECONDS,
  run: () => runSlaSweep(),
});
registerSchedule({
  name: 'notifications.travel-reminders',
  label: 'Travel reminders',
  description: 'Queues a reminder for ticketed bookings departing in about a day.',
  intervalSeconds: () => 3600,
  run: () => queueTravelReminders(),
});
registerSchedule({
  name: 'corporate.invoices',
  label: 'Company invoices',
  description: 'Issues last month’s invoice to every approved company account that doesn’t have one yet (7.7).',
  intervalSeconds: () => 3600,
  run: () => issueDueCorporateInvoices(),
});
registerSchedule({
  name: 'analytics.saved-reports',
  label: 'Scheduled reports',
  description: 'Emails each saved report that is due, as a CSV, to its recipients (7.8).',
  intervalSeconds: () => 900,
  run: () => runDueReports(),
});
registerSchedule({
  name: 'analytics.retention',
  label: 'Analytics retention',
  description: 'Deletes anonymous funnel events older than ANALYTICS_RETENTION_DAYS (7.8).',
  intervalSeconds: () => 86_400,
  run: () => pruneAnalyticsEvents(),
});
registerSchedule({
  name: 'maintenance.housekeeping',
  label: 'Housekeeping',
  description: 'Wipes delivered one-time codes, skips expired messages, deletes finished jobs older than 14 days.',
  intervalSeconds: () => 3600,
  run: notificationHousekeeping,
});

/**
 * Start background work for this instance (when JOBS_ENABLED):
 * - the job queue worker (notification delivery and other queued jobs), polled every few seconds;
 * - the scheduler, which runs each due recurring task on exactly one instance;
 * - per-instance supplier tasks (cache refresh, health probes): every instance needs its own.
 * Every instance, jobs enabled or not, delivers the jobs it queues itself straight away.
 */
export function startJobs(ctx: AppContext): () => void {
  attachJobRunner(ctx);
  if (!ctx.env.JOBS_ENABLED) return () => attachJobRunner(null);
  syncSchedules().catch((e) => logger.error({ err: e }, 'Schedule sync failed'));
  const timers = [
    setInterval(() => runDueJobs(ctx).catch((e) => logger.error({ err: e }, 'Job worker failed')), ctx.env.JOB_POLL_SECONDS * 1000),
    setInterval(() => tickScheduler(ctx).catch((e) => logger.error({ err: e }, 'Scheduler tick failed')), 5_000),
    setInterval(() => ctx.suppliers.refreshIfChanged().catch((e) => logger.error({ err: e }, 'Supplier refresh failed')), 60_000),
    setInterval(() => ctx.suppliers.healthCheckAll().catch((e) => logger.error({ err: e }, 'Supplier health check failed')), ctx.env.SUPPLIER_HEALTH_INTERVAL_SECONDS * 1000),
  ];
  for (const t of timers) t.unref();
  return () => {
    for (const t of timers) clearInterval(t);
    attachJobRunner(null);
  };
}
