import type { CircuitState, SupplierSettings } from '@yatrahyve/shared';

/**
 * Per-supplier protection used by the shared HTTP client (per API instance):
 * - token-bucket rate limit, so we never exceed what the supplier allows us;
 * - circuit breaker, so a supplier that is down fails fast instead of tying up requests.
 *
 * Only availability failures (timeout, unreachable, HTTP 5xx) count towards the breaker. A rejected
 * request (4xx, bad credentials, business errors) means the supplier is up. An open circuit refuses
 * *before* anything is sent, so a non-idempotent call (ticket issuance) is never half-sent by this.
 */

export type GuardEvent = { type: 'opened'; failures: number; reason: string } | { type: 'closed' };

export class SupplierGuard {
  private tokens: number;
  private lastRefill: number;
  private state: CircuitState = 'CLOSED';
  private failures = 0;
  private openedAt: number | null = null;
  private trialInFlight = false;

  constructor(
    readonly code: string,
    private settings: SupplierSettings,
    private readonly onEvent: (e: GuardEvent) => void = () => undefined,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = settings.ratePerMinute;
    this.lastRefill = now();
  }

  configure(settings: SupplierSettings) {
    this.settings = settings;
    this.tokens = Math.min(this.tokens, settings.ratePerMinute);
  }

  snapshot() {
    this.refreshState();
    return { state: this.state, consecutiveFailures: this.failures, openedAt: this.openedAt ? new Date(this.openedAt).toISOString() : null };
  }

  private refreshState() {
    if (this.state === 'OPEN' && this.openedAt !== null && this.now() - this.openedAt >= this.settings.breakerCooldownSeconds * 1000) {
      this.state = 'HALF_OPEN';
      this.trialInFlight = false;
    }
  }

  /** Decide whether a request may be sent now. */
  acquire(): { ok: true } | { ok: false; reason: 'CIRCUIT_OPEN' | 'RATE_LIMITED'; retryAfterMs: number } {
    this.refreshState();
    if (this.state === 'OPEN') {
      return { ok: false, reason: 'CIRCUIT_OPEN', retryAfterMs: Math.max(0, this.openedAt! + this.settings.breakerCooldownSeconds * 1000 - this.now()) };
    }
    if (this.state === 'HALF_OPEN') {
      if (this.trialInFlight) return { ok: false, reason: 'CIRCUIT_OPEN', retryAfterMs: 1000 };
      this.trialInFlight = true;
    }
    const t = this.now();
    const perMs = this.settings.ratePerMinute / 60_000;
    this.tokens = Math.min(this.settings.ratePerMinute, this.tokens + (t - this.lastRefill) * perMs);
    this.lastRefill = t;
    if (this.tokens < 1) {
      if (this.state === 'HALF_OPEN') this.trialInFlight = false;
      return { ok: false, reason: 'RATE_LIMITED', retryAfterMs: Math.ceil((1 - this.tokens) / perMs) };
    }
    this.tokens -= 1;
    return { ok: true };
  }

  /** The supplier answered (any non-5xx response). */
  recordSuccess() {
    const wasDown = this.state !== 'CLOSED';
    this.failures = 0;
    this.state = 'CLOSED';
    this.openedAt = null;
    this.trialInFlight = false;
    if (wasDown) this.onEvent({ type: 'closed' });
  }

  /** Timeout, network error or HTTP 5xx. */
  recordFailure(reason: string) {
    this.failures++;
    if (this.state === 'HALF_OPEN' || (this.state === 'CLOSED' && this.failures >= this.settings.breakerFailureThreshold)) {
      this.state = 'OPEN';
      this.openedAt = this.now();
      this.trialInFlight = false;
      this.onEvent({ type: 'opened', failures: this.failures, reason });
    }
  }

  /** Operator override from Operations. */
  reset() {
    const wasOpen = this.state !== 'CLOSED';
    this.failures = 0;
    this.state = 'CLOSED';
    this.openedAt = null;
    this.trialInFlight = false;
    if (wasOpen) this.onEvent({ type: 'closed' });
  }
}

const guards = new Map<string, SupplierGuard>();

export function configureGuard(code: string, settings: SupplierSettings, onEvent?: (e: GuardEvent) => void): SupplierGuard {
  const g = guards.get(code);
  if (g) {
    g.configure(settings);
    return g;
  }
  const n = new SupplierGuard(code, settings, onEvent);
  guards.set(code, n);
  return n;
}

export const getGuard = (code: string) => guards.get(code) ?? null;

/** Tests only. */
export function resetGuards() {
  guards.clear();
}
