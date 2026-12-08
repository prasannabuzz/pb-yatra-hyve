import { syncMarkets } from './modules/markets/markets.service';
import { loadEnv, setEnv } from './config/env';
import { buildContext } from './context';
import { createDb, setDb } from './db/client';
import { createApp } from './app';
import { logger } from './core/logger';
import { startJobs } from './modules/jobs/reconciliation.job';
import { ensureCmsSeed } from './modules/cms/cms-seed';
import { syncRbac } from './modules/identity/rbac.service';
import { syncSuppliers } from './modules/suppliers/supplier-manager';
import { syncPricing } from './modules/pricing/pricing.service';
import { syncNotificationTemplates } from './modules/notifications/notification.service';
import { syncPaymentMethods } from './modules/payments/payment-methods.service';
import { rotateAgencyTravellerDocuments } from './modules/b2b/agency-customers.service';
import { rotateEmployeeDocuments } from './modules/corporate/corporate-setup.service';
import { rotatePassengerDocuments } from './modules/bookings/travel-documents';
import { syncSchedules } from './modules/jobs/scheduler';
import { ensureBootstrapStaff } from './modules/identity/staff.service';
import { syncEmptyCatalogues } from './modules/esim/esim.service';
import { ensureTourSamples } from './modules/tours/tour-admin.service';
import { ensureRentalSamples } from './modules/rentals/rental-admin.service';
import { ensureSampleExchangeRate } from './modules/finance/exchange-rates.service';

async function main() {
  const env = loadEnv();
  setEnv(env);
  const handle = await createDb(env.DATABASE_URL);
  setDb(handle);
  // Embedded dev DB migrates on boot; Postgres is migrated explicitly (npm run db:migrate) in deploy.
  if (handle.kind === 'pglite') await handle.migrate();
  // Permission catalogue + default roles + approval policies (idempotent).
  await syncRbac(handle.db);
  await syncSuppliers(handle.db);
  await syncPricing(env, handle.db);
  await syncNotificationTemplates(handle.db);
  await syncPaymentMethods(handle.db);
  await syncMarkets(handle.db);
  // Agency customers' ID numbers: re-encrypt any still sealed with a previous AGENCY_DATA_KEY (5.3).
  await rotateAgencyTravellerDocuments();
  await rotateEmployeeDocuments();
  await rotatePassengerDocuments();
  await ensureCmsSeed(handle.db, env);
  await ensureTourSamples(env, handle.db);
  await ensureRentalSamples(env, handle.db);
  // The embedded dev DB is single-process, so create bootstrap staff here rather than from a second process.
  if (handle.kind === 'pglite') {
    if (await ensureSampleExchangeRate(env, handle.db)) logger.info('Sample USD exchange rate added (development database only)');
    const created = await ensureBootstrapStaff(handle.db, env);
    if (created.length) logger.info({ created }, 'Created bootstrap staff from ADMIN_BOOTSTRAP_* / CMS_BOOTSTRAP_*');
  }
  const ctx = buildContext(env);
  await ctx.suppliers.load();
  // eSIM (6.2): a fresh instance has no package list until the first scheduled sync; fetch it now (in the background).
  void syncEmptyCatalogues(ctx).catch((e) => logger.warn({ err: e }, 'eSIM catalogue sync at boot failed'));
  const app = createApp(ctx);
  const stopJobs = startJobs(ctx);
  // Rows for the recurring tasks, so Operations can list them even on instances that don't run jobs.
  await syncSchedules(handle.db);
  const server = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        db: handle.kind,
        airlines: ctx.airlines.all().map((p) => `${p.code}:${p.isConfigured() ? p.environment() : 'NOT CONFIGURED'}`),
        payments: ctx.payments.available().map((g) => g.code),
      },
      'YatraHyve API listening',
    );
  });
  const shutdown = async () => {
    stopJobs();
    server.close();
    await handle.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  logger.fatal({ err: e }, 'Failed to start');
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
