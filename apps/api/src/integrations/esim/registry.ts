import { SupplierRegistry } from '../suppliers/registry';
import type { IEsimSupplier } from './types';

/** Every eSIM supplier. Filled by the SupplierManager from SUPPLIER_DEFINITIONS and the Ops settings. */
export class EsimRegistry extends SupplierRegistry<IEsimSupplier> {
  constructor() {
    super('eSIM supplier');
  }
}
