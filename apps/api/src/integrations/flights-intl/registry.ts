import { SupplierRegistry } from '../suppliers/registry';
import type { IIntlFlightSupplier } from './types';

/** International flight suppliers (6.3). Filled by the SupplierManager from SUPPLIER_DEFINITIONS and Ops settings. */
export class IntlFlightRegistry extends SupplierRegistry<IIntlFlightSupplier> {
  constructor() {
    super('International flight supplier');
  }
}
