import { SupplierRegistry } from '../suppliers/registry';
import type { IInsuranceSupplier } from './types';

/** Insurers (6.6). Filled by the SupplierManager from SUPPLIER_DEFINITIONS and Ops settings. */
export class InsuranceRegistry extends SupplierRegistry<IInsuranceSupplier> {
  constructor() {
    super('Insurer');
  }
}
