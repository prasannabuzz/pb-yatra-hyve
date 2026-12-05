import { SupplierRegistry } from '../suppliers/registry';
import type { IHotelSupplier } from './types';

/** Hotel suppliers (6.4). Filled by the SupplierManager from SUPPLIER_DEFINITIONS and Ops settings. */
export class HotelRegistry extends SupplierRegistry<IHotelSupplier> {
  constructor() {
    super('Hotel supplier');
  }
}
