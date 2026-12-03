import type { Env } from '../../config/env';
import { BuddhaAirProvider } from '../airlines/buddha-air/buddha-air.provider';
import { MockBusSupplier } from '../buses/mock/mock-bus.supplier';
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
];

export const supplierDefinition = (code: string) => SUPPLIER_DEFINITIONS.find((d) => d.code === code) ?? null;
