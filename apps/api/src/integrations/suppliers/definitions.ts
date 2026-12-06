import type { Env } from '../../config/env';
import { BuddhaAirProvider } from '../airlines/buddha-air/buddha-air.provider';
import { MockBusSupplier } from '../buses/mock/mock-bus.supplier';
import { AiraloEsimSupplier } from '../esim/airalo/airalo.provider';
import { MockEsimSupplier } from '../esim/mock/mock-esim.supplier';
import { MockIntlFlightSupplier } from '../flights-intl/mock/mock-intl-flights.supplier';
import { MockHotelSupplier } from '../hotels/mock/mock-hotels.supplier';
import { OwnTourSupplier } from '../tours/own/yatrahyve-tours.supplier';
import { MockInsuranceSupplier } from '../insurance/mock/mock-insurance.supplier';
import { MockRentalSupplier } from '../rentals/mock/mock-rental.supplier';
import { OwnRentalSupplier } from '../rentals/own/yatrahyve-rentals.supplier';
import type { SupplierDefinition } from './types';

/**
 * Every supplier this codebase can talk to. Adding one = an adapter implementing its product contract
 * + an entry here. A row in `suppliers` is created for each at boot.
 */
export const SUPPLIER_DEFINITIONS: SupplierDefinition[] = [
  {
    code: 'buddha-air',
    name: 'Buddha Air',
    productType: 'FLIGHT',
    adapter: 'buddha-air-v2',
    credentialFields: [
      { key: 'username', label: 'API username', secret: false, required: true, envVar: 'BUDDHA_AIR_USERNAME' },
      { key: 'password', label: 'API password', secret: true, required: true, envVar: 'BUDDHA_AIR_PASSWORD' },
      { key: 'agencyId', label: 'Agency ID', secret: false, required: true, envVar: 'BUDDHA_AIR_AGENCY_ID' },
      { key: 'signingSecret', label: 'Request signing secret', secret: true, required: false, envVar: 'BUDDHA_AIR_SIGNING_SECRET' },
    ],
    defaultEnabled: (env: Env) => env.BUDDHA_AIR_ENABLED,
    build: (env, c) =>
      new BuddhaAirProvider({
        ...env,
        BUDDHA_AIR_USERNAME: c.username,
        BUDDHA_AIR_PASSWORD: c.password,
        BUDDHA_AIR_AGENCY_ID: c.agencyId,
        BUDDHA_AIR_SIGNING_SECRET: c.signingSecret,
      }),
  },
  {
    // TEST INVENTORY: no bus operator API or credentials exist yet (see docs/buses.md). Mode `mock`, so
    // Operations labels it "Test inventory" and production refuses to enable it. Never on in production.
    code: 'mock-bus',
    name: 'Test bus operator (mock)',
    productType: 'BUS',
    adapter: 'mock-bus-v1',
    credentialFields: [],
    defaultEnabled: (env: Env) => env.BUS_MOCK_ENABLED && env.NODE_ENV !== 'production',
    build: () => new MockBusSupplier(),
  },
  {
    // Built from Airalo's published API; off until its sandbox confirms each call (docs/esim.md).
    code: 'airalo',
    name: 'Airalo',
    productType: 'ESIM',
    adapter: 'airalo-v2',
    credentialFields: [
      { key: 'clientId', label: 'Client ID', secret: false, required: true, envVar: 'AIRALO_CLIENT_ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true, required: true, envVar: 'AIRALO_CLIENT_SECRET' },
    ],
    defaultEnabled: (env: Env) => env.AIRALO_ENABLED,
    build: (env, c) =>
      new AiraloEsimSupplier({
        enabled: env.AIRALO_ENABLED,
        mode: env.AIRALO_MODE,
        baseUrl: env.AIRALO_BASE_URL,
        clientId: c.clientId,
        clientSecret: c.clientSecret,
        timeoutMs: env.AIRALO_TIMEOUT_MS,
        orderTimeoutMs: env.AIRALO_ORDER_TIMEOUT_MS,
      }),
  },
  {
    // TEST INVENTORY: eSIMs that can't be installed, until Airalo's sandbox is confirmed. Never on in production.
    code: 'mock-esim',
    name: 'Test eSIM supplier (mock)',
    productType: 'ESIM',
    adapter: 'mock-esim-v1',
    credentialFields: [],
    defaultEnabled: (env: Env) => env.ESIM_MOCK_ENABLED && env.NODE_ENV !== 'production',
    build: () => new MockEsimSupplier(),
  },
  {
    // TEST INVENTORY: made-up airlines and fares until a GDS or aggregator is chosen (docs/international-flights.md).
    // Never on in production.
    code: 'mock-intl-air',
    name: 'Test international flights (mock)',
    productType: 'FLIGHT',
    contract: 'intl-flight',
    adapter: 'mock-intl-air-v1',
    credentialFields: [],
    defaultEnabled: (env: Env) => env.INTL_FLIGHTS_MOCK_ENABLED && env.NODE_ENV !== 'production',
    build: () => new MockIntlFlightSupplier(),
  },
  {
    // TEST INVENTORY: made-up hotels until a bedbank or channel manager is chosen (docs/hotels.md). Never on in production.
    code: 'mock-hotels',
    name: 'Test hotels (mock)',
    productType: 'HOTEL',
    adapter: 'mock-hotels-v1',
    credentialFields: [],
    defaultEnabled: (env: Env) => env.HOTELS_MOCK_ENABLED && env.NODE_ENV !== 'production',
    build: () => new MockHotelSupplier(),
  },
  {
    // YatraHyve's own tours and activities (6.5): real inventory managed in Operations (docs/tours.md).
    code: 'yatrahyve-tours',
    name: 'YatraHyve tours (own inventory)',
    productType: 'TOUR',
    adapter: 'own-tours-v1',
    credentialFields: [],
    defaultEnabled: (env: Env) => env.TOURS_ENABLED,
    build: () => new OwnTourSupplier(),
  },
  {
    // TEST INSURER: made-up plans until an insurer partnership is in place and YatraHyve may sell insurance
    // (docs/insurance.md). Never on in production. The product itself is also switched off by default.
    code: 'mock-insurance',
    name: 'Test insurer (mock)',
    productType: 'INSURANCE',
    adapter: 'mock-insurance-v1',
    credentialFields: [],
    defaultEnabled: (env: Env) => env.INSURANCE_MOCK_ENABLED && env.NODE_ENV !== 'production',
    build: () => new MockInsuranceSupplier(),
  },
  {
    // YatraHyve's rental partners without an API (6.7): their fleets are managed in Operations (docs/rentals.md).
    code: 'yatrahyve-rentals',
    name: 'YatraHyve rental partners (managed fleets)',
    productType: 'RENTAL',
    adapter: 'own-rentals-v1',
    credentialFields: [],
    defaultEnabled: (env: Env) => env.RENTALS_ENABLED,
    build: () => new OwnRentalSupplier(),
  },
  {
    // TEST RENTAL SUPPLIER: made-up vehicles from a made-up company (docs/rentals.md). Never on in production.
    code: 'mock-rental',
    name: 'Test rentals (mock)',
    productType: 'RENTAL',
    adapter: 'mock-rental-v1',
    credentialFields: [],
    defaultEnabled: (env: Env) => env.RENTAL_MOCK_ENABLED && env.NODE_ENV !== 'production',
    build: () => new MockRentalSupplier(),
  },
];

export const supplierDefinition = (code: string) => SUPPLIER_DEFINITIONS.find((d) => d.code === code) ?? null;
