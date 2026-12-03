import type { AppContext } from '../../context';
import { logger } from '../../core/logger';
import { expireHolds } from '../bookings/booking.service';
import { reconcilePayments } from '../payments/payment.service';
import { purgeExpiredOffers } from '../search/search.service';
import { reconcileTicketing } from '../tickets/ticketing.service';
import { runLedgerCheck } from '../ledger/ledger.service';
import { promoteScheduled } from '../cms/cms-entries.service';

let running = false;

export async function runJobsOnce(ctx: AppContext) {
  if (running) return { skipped: true };
  running = true;
  try {
    const payments = await reconcilePayments(ctx);
    const ticketing = await reconcileTicketing(ctx);
    const expired = await expireHolds();
    const purgedOffers = await purgeExpiredOffers();
    const out = { payments, ticketing, expired, purgedOffers };
    if (payments || ticketing || expired) logger.info(out, 'Reconciliation run');
    return out;
  } finally {
    running = false;
  }
}

export function startJobs(ctx: AppContext): () => void {
  if (!ctx.env.JOBS_ENABLED) return () => undefined;
  const t = setInterval(() => {
    runJobsOnce(ctx).catch((e) => logger.error({ err: e }, 'Reconciliation job failed'));
  }, ctx.env.JOBS_INTERVAL_SECONDS * 1000);
  t.unref();
  // CMS scheduled publishing runs on its own short tick, independent of booking reconciliation.
  const cms = setInterval(() => {
    promoteScheduled().catch((e) => logger.error({ err: e }, 'CMS scheduled publish failed'));
  }, 30_000);
  cms.unref();
  // Supplier changes made on another instance, then periodic health probes.
  const supRefresh = setInterval(() => {
    ctx.suppliers.refreshIfChanged().catch((e) => logger.error({ err: e }, 'Supplier refresh failed'));
  }, 60_000);
  supRefresh.unref();
  const health = setInterval(() => {
    ctx.suppliers.healthCheckAll().catch((e) => logger.error({ err: e }, 'Supplier health check failed'));
  }, ctx.env.SUPPLIER_HEALTH_INTERVAL_SECONDS * 1000);
  health.unref();
  // Ledger: post any booking journals a crash left out, then verify balances.
  const ledger = setInterval(() => {
    runLedgerCheck().catch((e) => logger.error({ err: e }, 'Ledger check failed'));
  }, ctx.env.LEDGER_CHECK_INTERVAL_MINUTES * 60_000);
  ledger.unref();
  return () => {
    clearInterval(ledger);
    clearInterval(t);
    clearInterval(cms);
    clearInterval(supRefresh);
    clearInterval(health);
  };
}
