import type { Env } from './config/env';
import { buildAirlineRegistry, type AirlineRegistry } from './integrations/airlines/registry';
import { SmtpMailer, type IMailer } from './integrations/notifications/mailer';
import type { IMessageSender } from './integrations/notifications/channels';
import { buildPaymentRegistry, type PaymentRegistry } from './integrations/payments/registry';
import { SupplierManager } from './modules/suppliers/supplier-manager';

export interface AppContext {
  env: Env;
  airlines: AirlineRegistry;
  payments: PaymentRegistry;
  mailer: IMailer;
  /** SMS / push / WhatsApp providers. None is connected yet (1.6 ships the interface only). */
  sms?: IMessageSender;
  push?: IMessageSender;
  whatsapp?: IMessageSender;
  /** Supplier settings/credentials from the DB. Call `suppliers.load()` after migrations. */
  suppliers: SupplierManager;
}

export function buildContext(env: Env, overrides: Partial<AppContext> = {}): AppContext {
  const airlines = overrides.airlines ?? buildAirlineRegistry(env);
  return {
    env,
    airlines,
    payments: overrides.payments ?? buildPaymentRegistry(env),
    mailer: overrides.mailer ?? new SmtpMailer(env),
    sms: overrides.sms,
    push: overrides.push,
    whatsapp: overrides.whatsapp,
    suppliers: overrides.suppliers ?? new SupplierManager(env, airlines),
  };
}
