import type { EsimCapabilities, EsimInstallation, EsimNetwork, EsimPackageKind } from '@yatrahyve/shared';
import type { SupplierAdapter } from '../suppliers/types';

/**
 * eSIM supplier contract (6.2), shaped after Airalo's partner API v2: a catalogue of packages by country or
 * region, an order that returns the eSIMs (ICCID, LPA activation string, installation steps), an order lookup by
 * our own reference, and data usage. Prices are the supplier's price to us, in its currency, before our pricing.
 */

export interface SupplierEsimPackage {
  /** The supplier's package id, e.g. "moshi-moshi-7days-1gb". Ordering uses it. */
  packageId: string;
  title: string;
  kind: EsimPackageKind;
  /** Country code (LOCAL) or region slug (REGIONAL / GLOBAL) it is listed under. */
  destination: string;
  destinationName: string;
  /** ISO country codes it works in. */
  countries: string[];
  operatorName: string;
  dataMb: number | null;
  unlimited: boolean;
  dataLabel: string;
  validityDays: number;
  voiceMinutes: number | null;
  sms: number | null;
  networks: EsimNetwork[];
  fairUsage: string | null;
  kyc: boolean;
  rechargeable: boolean;
  /** Our cost per eSIM, in `currency`. */
  price: number;
  currency: string;
  /** The supplier's suggested retail price, in `currency`. */
  retailPrice: number | null;
}

export interface EsimCatalogue {
  packages: SupplierEsimPackage[];
  /** Items the supplier returned that couldn't be mapped safely (dropped, never guessed). */
  droppedItems: number;
  warnings: string[];
}

export interface EsimOrderRequest {
  bookingId: string;
  packageId: string;
  quantity: number;
  /** Our reference for this order; the key for `lookupOrder`. Sent as the order's description. */
  reference: string;
}

export interface DeliveredSim {
  iccid: string;
  /** "LPA:1$smdp$code". */
  lpa: string;
  appleInstallUrl: string | null;
  androidInstallUrl: string | null;
}

export interface EsimOrderResult {
  /**
   * DELIVERED only when the supplier returned the eSIMs. PENDING = outcome unknown (timeout, still processing):
   * look it up later, never order again blindly. FAILED = the supplier refused; nothing was charged.
   * `retryable` on FAILED: worth trying again later (out of stock, maintenance) rather than a permanent refusal.
   */
  outcome: 'DELIVERED' | 'PENDING' | 'FAILED';
  retryable?: boolean;
  orderId: string | null;
  orderCode: string | null;
  sims: DeliveredSim[];
  installation: EsimInstallation | null;
  /** What the supplier charged for the order, in `currency`. */
  charged: number | null;
  currency: string | null;
  message: string | null;
}

export interface EsimUsage {
  status: 'NOT_ACTIVE' | 'ACTIVE' | 'FINISHED' | 'EXPIRED' | 'UNKNOWN';
  totalMb: number | null;
  remainingMb: number | null;
  unlimited: boolean;
  expiresAt: string | null;
}

export interface IEsimSupplier extends SupplierAdapter {
  readonly productType: 'ESIM';
  readonly capabilities: EsimCapabilities;
  /** The whole sellable catalogue (sync). */
  listPackages(): Promise<EsimCatalogue>;
  order(r: EsimOrderRequest): Promise<EsimOrderResult>;
  /** The order placed with this reference, or null when the supplier has none. */
  lookupOrder(reference: string, bookingId: string): Promise<EsimOrderResult | null>;
  usage(iccid: string): Promise<EsimUsage>;
}
