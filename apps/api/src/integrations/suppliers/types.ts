import type { ProductType, SupplierMode, SupplierSettings } from '@yatrahyve/shared';
import type { Env } from '../../config/env';

/** Result of a cheap, read-only call that proves we can reach and authenticate with the supplier. */
export interface HealthCheckResult {
  ok: boolean;
  latencyMs: number;
  message: string | null;
}

/**
 * What every supplier adapter offers, whatever it sells. Product contracts extend this:
 * `IAirlineProvider` (flights) today; bus and eSIM contracts arrive with those products.
 */
export interface SupplierAdapter {
  readonly code: string;
  readonly name: string;
  readonly productType: ProductType;
  /** production / sandbox / mock ("Test inventory"). */
  mode(): SupplierMode;
  isConfigured(): boolean;
  healthCheck(): Promise<HealthCheckResult>;
}

export interface CredentialField {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  /** Env var used when nothing is stored for this field. */
  envVar?: keyof Env;
}

export type Credentials = Record<string, string>;

/** Registration entry: how to build an adapter from deployment config + stored credentials. */
export interface SupplierDefinition<A extends SupplierAdapter = SupplierAdapter> {
  code: string;
  name: string;
  productType: ProductType;
  /**
   * Which product contract the adapter implements, when a product has more than one: flights are the domestic
   * airline contract (`IAirlineProvider`) unless `intl-flight` (`IIntlFlightSupplier`, 6.3).
   */
  contract?: 'intl-flight';
  adapter: string;
  credentialFields: CredentialField[];
  /** Whether this deployment should offer the supplier at all (seed value for `enabled`). */
  defaultEnabled(env: Env): boolean;
  defaultSettings?: Partial<SupplierSettings>;
  /** `credentials` holds the effective values (stored over env). */
  build(env: Env, credentials: Credentials): A;
}
