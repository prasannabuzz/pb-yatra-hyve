import { syncMarkets } from '../../src/modules/markets/markets.service';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import supertest from 'supertest';
import { loadEnv, setEnv, type Env } from '../../src/config/env';
import { buildContext, type AppContext } from '../../src/context';
import { createDb, setDb } from '../../src/db/client';
import { createApp } from '../../src/app';
import { MemoryMailer } from '../../src/integrations/notifications/mailer';
import { resetAirportCache } from '../../src/modules/airports/airports.service';
import { startBuddhaAirStub } from './buddha-air-stub';
import { syncRbac } from '../../src/modules/identity/rbac.service';
import { syncSuppliers } from '../../src/modules/suppliers/supplier-manager';
import { syncPricing } from '../../src/modules/pricing/pricing.service';
import { syncNotificationTemplates } from '../../src/modules/notifications/notification.service';
import { syncPaymentMethods } from '../../src/modules/payments/payment-methods.service';
import { startJobs } from '../../src/modules/jobs/reconciliation.job';
import { syncSchedules } from '../../src/modules/jobs/scheduler';
import { resetGuards } from '../../src/core/supplier-guard';
import { setAgencyFiles } from '../../src/modules/identity/agency-onboarding';

export async function createHarness(envOverrides: Record<string, string> = {}) {
  const stub = await startBuddhaAirStub();
  const env: Env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: 'pglite:memory',
    BUDDHA_AIR_ENV: 'stub',
    BUDDHA_AIR_BASE_URL: stub.url,
    BUDDHA_AIR_USERNAME: 'stub-user',
    BUDDHA_AIR_PASSWORD: 'stub-pass',
    BUDDHA_AIR_AGENCY_ID: 'stub-agency',
    BUDDHA_AIR_TIMEOUT_MS: '1500',
    DEV_PAYMENT_GATEWAY_ENABLED: 'true',
    PAYMENT_GATEWAYS: 'esewa',
    ESEWA_PRODUCT_CODE: 'EPAYTEST',
    ESEWA_SECRET_KEY: 'test-secret',
    JOBS_ENABLED: 'false',
    RATE_LIMIT_ENABLED: 'false',
    PUBLIC_API_URL: 'http://api.test',
    PUBLIC_WEB_URL: 'http://web.test',
    SUPPLIER_CREDENTIALS_KEY: '0123456789abcdef'.repeat(4), // test-only key
    // Agency documents (5.1) go to a throwaway directory, never the project's .data.
    AGENCY_DOCS_DIR: path.join(os.tmpdir(), `yh-agency-docs-${randomUUID()}`),
    ...envOverrides,
  });
  setEnv(env);
  setAgencyFiles(null);
  const handle = await createDb(env.DATABASE_URL);
  await handle.migrate();
  setDb(handle);
  await syncRbac(handle.db);
  await syncSuppliers(handle.db);
  await syncPricing(env, handle.db);
  await syncNotificationTemplates(handle.db);
  await syncPaymentMethods(handle.db);
  await syncMarkets(handle.db);
  await syncSchedules(handle.db);
  resetGuards();
  resetAirportCache();
  const mailer = new MemoryMailer();
  const ctx: AppContext = buildContext(env, { mailer });
  await ctx.suppliers.load();
  const app = createApp(ctx);
  // JOBS_ENABLED=false here: no pollers or scheduler, but jobs queued by a request are delivered at once.
  const stopJobs = startJobs(ctx);
  const agent = supertest.agent(app);
  return {
    ctx,
    env,
    app,
    agent,
    stub,
    mailer,
    db: handle.db,
    /** Agent preconfigured with the CSRF header. */
    post: (url: string) => agent.post(url).set('X-Requested-With', 'yatrahyve'),
    get: (url: string) => agent.get(url),
    close: async () => {
      stopJobs();
      await stub.close();
      await handle.close();
    },
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;

export const futureDate = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);

export async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 8000): Promise<T> {
  const start = Date.now();
  let last: T;
  do {
    last = await fn();
    if (ok(last)) return last;
    await new Promise((r) => setTimeout(r, 50));
  } while (Date.now() - start < timeoutMs);
  return last;
}
