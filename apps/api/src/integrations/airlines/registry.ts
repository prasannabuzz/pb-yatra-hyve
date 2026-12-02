import type { Env } from '../../config/env';
import { AppError } from '../../core/errors';
import { BuddhaAirProvider } from './buddha-air/buddha-air.provider';
import type { IAirlineProvider } from './types';

/**
 * Holds every airline provider. To add an airline: implement IAirlineProvider in its own folder
 * and register it here. Core modules only ever see the interface.
 */
export class AirlineRegistry {
  private readonly providers = new Map<string, IAirlineProvider>();
  /** Switched off in Operations: no new searches or bookings, but existing bookings are still serviced. */
  private readonly disabled = new Set<string>();

  register(p: IAirlineProvider, enabled = true) {
    this.providers.set(p.code, p);
    if (enabled) this.disabled.delete(p.code);
    else this.disabled.add(p.code);
    return this;
  }

  /** Swap in a freshly built set (after supplier settings or credentials change). */
  replace(entries: { provider: IAirlineProvider; enabled: boolean }[]) {
    this.providers.clear();
    this.disabled.clear();
    for (const e of entries) this.register(e.provider, e.enabled);
  }

  isEnabled(code: string): boolean {
    return this.providers.has(code) && !this.disabled.has(code);
  }

  get(code: string): IAirlineProvider {
    const p = this.providers.get(code);
    if (!p) throw new AppError('PROVIDER_NOT_CONFIGURED', `Airline provider ${code} is not registered`);
    return p;
  }

  all(): IAirlineProvider[] {
    return [...this.providers.values()];
  }

  /** Providers open for new searches and bookings. */
  configured(): IAirlineProvider[] {
    return this.all().filter((p) => p.isConfigured() && !this.disabled.has(p.code));
  }
}

export function buildAirlineRegistry(cfg: Env): AirlineRegistry {
  const r = new AirlineRegistry();
  if (cfg.BUDDHA_AIR_ENABLED) r.register(new BuddhaAirProvider(cfg));
  return r;
}
