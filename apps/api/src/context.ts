import type { Env } from './config/env';
import { buildAirlineRegistry, type AirlineRegistry } from './integrations/airlines/registry';
import { BusRegistry } from './integrations/buses/registry';
import { EsimRegistry } from './integrations/esim/registry';
import { IntlFlightRegistry } from './integrations/flights-intl/registry';
import { HotelRegistry } from './integrations/hotels/registry';
import { TourRegistry } from './integrations/tours/registry';
import { InsuranceRegistry } from './integrations/insurance/registry';
import { RentalRegistry } from './integrations/rentals/registry';
import { SmtpMailer, type IMailer } from './integrations/notifications/mailer';
import type { IMessageSender } from './integrations/notifications/channels';
import { buildPaymentRegistry, type PaymentRegistry } from './integrations/payments/registry';
import { SupplierManager } from './modules/suppliers/supplier-manager';

export interface AppContext {
  env: Env;
  airlines: AirlineRegistry;
  /** Bus suppliers, filled by `suppliers.load()`. */
  buses: BusRegistry;
  /** eSIM suppliers (6.2), filled by `suppliers.load()`. */
  esims: EsimRegistry;
  /** International flight suppliers (6.3), filled by `suppliers.load()`. Domestic airlines are `airlines`. */
  intlFlights: IntlFlightRegistry;
  /** Hotel suppliers (6.4), filled by `suppliers.load()`. */
  hotels: HotelRegistry;
  /** Tour suppliers (6.5): YatraHyve's own inventory. */
  tours: TourRegistry;
  /** Insurers (6.6). */
  insurers: InsuranceRegistry;
  /** Rental suppliers (6.7): partner fleets managed in Operations, and the test supplier. */
  rentals: RentalRegistry;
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
  const buses = overrides.buses ?? new BusRegistry();
  const esims = overrides.esims ?? new EsimRegistry();
  const intlFlights = overrides.intlFlights ?? new IntlFlightRegistry();
  const hotels = overrides.hotels ?? new HotelRegistry();
  const tours = overrides.tours ?? new TourRegistry();
  const insurers = overrides.insurers ?? new InsuranceRegistry();
  const rentals = overrides.rentals ?? new RentalRegistry();
  return {
    env,
    airlines,
    buses,
    esims,
    intlFlights,
    hotels,
    tours,
    insurers,
    rentals,
    payments: overrides.payments ?? buildPaymentRegistry(env),
    mailer: overrides.mailer ?? new SmtpMailer(env),
    sms: overrides.sms,
    push: overrides.push,
    whatsapp: overrides.whatsapp,
    suppliers: overrides.suppliers ?? new SupplierManager(env, airlines, buses, esims, intlFlights, hotels, tours, insurers, rentals),
  };
}
