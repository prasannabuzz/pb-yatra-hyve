import { SupplierRegistry } from '../suppliers/registry';
import type { IBusSupplier } from './types';

/** Every bus supplier. Filled by the SupplierManager from SUPPLIER_DEFINITIONS and the Ops settings. */
export class BusRegistry extends SupplierRegistry<IBusSupplier> {
  constructor() {
    super('Bus supplier');
  }
}
