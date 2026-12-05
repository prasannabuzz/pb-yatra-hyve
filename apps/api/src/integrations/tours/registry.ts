import { SupplierRegistry } from '../suppliers/registry';
import type { ITourSupplier } from './types';

/** Tour suppliers (6.5). Filled by the SupplierManager from SUPPLIER_DEFINITIONS and Ops settings. */
export class TourRegistry extends SupplierRegistry<ITourSupplier> {
  constructor() {
    super('Tour supplier');
  }
}
