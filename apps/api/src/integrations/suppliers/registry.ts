import { AppError } from '../../core/errors';
import type { SupplierAdapter } from './types';

/**
 * The live adapters of one product (flights, buses, …). The SupplierManager fills it from the DB
 * configuration; product modules only ever see the product contract.
 */
export class SupplierRegistry<T extends SupplierAdapter> {
  protected readonly providers = new Map<string, T>();
  /** Switched off in Operations: no new searches or bookings, but existing bookings are still serviced. */
  protected readonly disabled = new Set<string>();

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

  isEnabled(code: string): boolean {
    return this.providers.has(code) && !this.disabled.has(code);
  }

  get(code: string): T {
    const p = this.providers.get(code);
    if (!p) throw new AppError('PROVIDER_NOT_CONFIGURED', `${this.label} ${code} is not registered`);
    return p;
  }

  all(): T[] {
    return [...this.providers.values()];
  }

  /** Suppliers open for new searches and bookings. */
  configured(): T[] {
    return this.all().filter((p) => p.isConfigured() && !this.disabled.has(p.code));
  }
}
