import type { Env } from '../../config/env';
import { SupplierRegistry } from '../suppliers/registry';
import { BuddhaAirProvider } from './buddha-air/buddha-air.provider';
import type { IAirlineProvider } from './types';

/**
 * Holds every airline provider. To add an airline: implement IAirlineProvider in its own folder
 * and add it to SUPPLIER_DEFINITIONS. Core modules only ever see the interface.
 */
export class AirlineRegistry extends SupplierRegistry<IAirlineProvider> {
  constructor() {
    super('Airline provider');
  }
}

export function buildAirlineRegistry(cfg: Env): AirlineRegistry {
  const r = new AirlineRegistry();
  if (cfg.BUDDHA_AIR_ENABLED) r.register(new BuddhaAirProvider(cfg));
  return r;
}
