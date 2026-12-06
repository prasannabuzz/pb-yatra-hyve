import { AppError } from '../../core/errors';
import { requestApiClient } from '../../core/locale';
import type { SupplierAdapter } from './types';

/**
 * The live adapters of one product (flights, buses, …). The SupplierManager fills it from the DB
 * configuration; product modules only ever see the product contract.
 */
export class SupplierRegistry<T extends SupplierAdapter> {
  protected readonly providers = new Map<string, T>();
  /** Switched off in Operations: no new searches or bookings, but existing bookings are still serviced. */
  protected readonly disabled = new Set<string>();
  /** Routes Operations paused per supplier (3.4), as "ORIGIN-DESTINATION". Searches and new bookings skip them. */
  protected pauses = new Map<string, Set<string>>();

  constructor(private readonly label: string) {}

  register(p: T, enabled = true) {
    this.providers.set(p.code, p);
    if (enabled) this.disabled.delete(p.code);
    else this.disabled.add(p.code);
    return this;
  }

  /** Swap in a freshly built set (after supplier settings or credentials change). */
  replace(entries: { provider: T; enabled: boolean }[]) {
    this.providers.clear();
    this.disabled.clear();
    for (const e of entries) this.register(e.provider, e.enabled);
  }

  setRoutePauses(pauses: { supplier: string; origin: string; destination: string }[]) {
    const next = new Map<string, Set<string>>();
    for (const p of pauses) {
      const set = next.get(p.supplier) ?? new Set<string>();
      set.add(`${p.origin.toUpperCase()}-${p.destination.toUpperCase()}`);
      next.set(p.supplier, set);
    }
    this.pauses = next;
  }

  /** Is this one-way route paused for the supplier? (A return trip checks both directions.) */
  routePaused(code: string, origin: string, destination: string): boolean {
    return this.pauses.get(code)?.has(`${origin.toUpperCase()}-${destination.toUpperCase()}`) ?? false;
  }

  /** A sandbox API key (7.3) only reaches test suppliers: test inventory or a supplier's own sandbox. */
  protected hiddenFromSandbox(p: T): boolean {
    return !!requestApiClient()?.sandbox && p.mode() === 'production';
  }

  isEnabled(code: string): boolean {
    const p = this.providers.get(code);
    return !!p && !this.disabled.has(code) && !this.hiddenFromSandbox(p);
  }

  get(code: string): T {
    const p = this.providers.get(code);
    if (!p) throw new AppError('PROVIDER_NOT_CONFIGURED', `${this.label} ${code} is not registered`);
    if (this.hiddenFromSandbox(p)) throw new AppError('SANDBOX_LIVE_SUPPLIER', 'A sandbox key can only use test suppliers');
    return p;
  }

  all(): T[] {
    return [...this.providers.values()];
  }

  /** Suppliers open for new searches and bookings. */
  configured(): T[] {
    return this.all().filter((p) => p.isConfigured() && !this.disabled.has(p.code) && !this.hiddenFromSandbox(p));
  }
}
