import { SupplierRegistry } from '../suppliers/registry';
import type { IRentalSupplier } from './types';

/** Rental suppliers (6.7). Filled by the SupplierManager from SUPPLIER_DEFINITIONS and Ops settings. */
export class RentalRegistry extends SupplierRegistry<IRentalSupplier> {
  constructor() {
    super('Rental supplier');
  }
}
