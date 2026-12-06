import { syncMarkets } from '../modules/markets/markets.service';
import { loadEnv } from '../config/env';
import { createDb, schema } from './client';
import { ensureCmsSeed } from '../modules/cms/cms-seed';
import { syncRbac } from '../modules/identity/rbac.service';
import { syncSuppliers } from '../modules/suppliers/supplier-manager';
import { syncNotificationTemplates } from '../modules/notifications/notification.service';
import { syncPaymentMethods } from '../modules/payments/payment-methods.service';
import { syncPricing } from '../modules/pricing/pricing.service';
import { ensureBootstrapStaff } from '../modules/identity/staff.service';

/**
 * Seeds reference data, RBAC (permissions, default roles) and the bootstrap staff accounts.
 * Airports are NOT seeded — they come from the airline Sectors API.
 */
const env = loadEnv();
const h = await createDb(env.DATABASE_URL);
await h.migrate();
await h.db.insert(schema.airlines).values({ code: 'U4', name: 'Buddha Air', providerCode: 'buddha-air' }).onConflictDoNothing();

await syncRbac(h.db);
await syncSuppliers(h.db);
await syncPricing(env, h.db);
await syncNotificationTemplates(h.db);
await syncPaymentMethods(h.db);
await syncMarkets(h.db);
await ensureCmsSeed(h.db, env);
const created = await ensureBootstrapStaff(h.db, env);
console.log(created.length ? `Created staff: ${created.join(', ')}` : 'Bootstrap staff already exist (or ADMIN_BOOTSTRAP_* / CMS_BOOTSTRAP_* not set).');
await h.close();
