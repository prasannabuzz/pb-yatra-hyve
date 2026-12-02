import type { ProductType } from './booking-status';

/**
 * How a supplier connection is backed:
 * - production: the supplier's live system (real inventory, real tickets)
 * - sandbox: the supplier's own test system
 * - mock: our stub/mock adapter — "Test inventory"; never allowed in production
 */
export const SUPPLIER_MODES = ['production', 'sandbox', 'mock'] as const;
export type SupplierMode = (typeof SUPPLIER_MODES)[number];
export const SUPPLIER_MODE_LABELS: Record<SupplierMode, string> = {
  production: 'Live',
  sandbox: 'Supplier sandbox',
  mock: 'Test inventory',
};

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';
export type SupplierHealthStatus = 'HEALTHY' | 'DEGRADED' | 'DOWN' | 'DISABLED' | 'NOT_CONFIGURED' | 'UNKNOWN';

export interface SupplierSettings {
  /** Requests per minute this instance may send (token bucket). */
  ratePerMinute: number;
  /** Consecutive availability failures (timeout, unreachable, 5xx) that open the circuit. */
  breakerFailureThreshold: number;
  /** Seconds the circuit stays open before one trial request is let through. */
  breakerCooldownSeconds: number;
}

export const DEFAULT_SUPPLIER_SETTINGS: SupplierSettings = {
  ratePerMinute: 300,
  breakerFailureThreshold: 5,
  breakerCooldownSeconds: 30,
};

export interface CredentialFieldView {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  /** Where the effective value comes from; values themselves are never returned. */
  source: 'stored' | 'environment' | null;
}

export interface SupplierView {
  code: string;
  name: string;
  productType: ProductType;
  mode: SupplierMode;
  modeLabel: string;
  enabled: boolean;
  configured: boolean;
  priority: number;
  settings: SupplierSettings;
  credentials: CredentialFieldView[];
  credentialsUpdatedAt: string | null;
  circuit: { state: CircuitState; consecutiveFailures: number; openedAt: string | null };
  health: SupplierHealthStatus;
  lastCheck: { ok: boolean; latencyMs: number | null; message: string | null; at: string } | null;
  calls24h: { total: number; failed: number; avgMs: number };
  capabilities: Record<string, boolean | string>;
}
