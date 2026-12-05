/**
 * Travel eSIM (6.2). Supplier-neutral shapes the API returns to the consumer site, the Business portal and
 * Operations. Packages come from a synced supplier catalogue (Airalo's partner API, or test inventory); the
 * customer always pays in rupees, converted at Finance's rate (6.1).
 */

/** Most eSIMs in one booking (one per traveller's phone). */
export const MAX_ESIMS_PER_BOOKING = 5;

/** LOCAL: one country. REGIONAL: several countries (Asia, Europe…). GLOBAL: most of the world. */
export const ESIM_PACKAGE_KINDS = ['LOCAL', 'REGIONAL', 'GLOBAL'] as const;
export type EsimPackageKind = (typeof ESIM_PACKAGE_KINDS)[number];

export interface EsimCapabilities {
  /** We can ask the supplier whether an order went through (by our reference). */
  orderLookup: boolean;
  /** Data usage of a delivered eSIM. */
  usage: boolean;
  /** Top-up packages (not sold yet). */
  topUp: boolean;
}

export interface EsimNetwork {
  country: string;
  name: string;
  /** e.g. ["4G", "5G"]. */
  types: string[];
}

/** A place a customer can search for: a country, or a region / global package's area. */
export interface EsimDestination {
  /** ISO country code (LOCAL) or a region slug (REGIONAL / GLOBAL), e.g. "TH", "asia", "world". */
  code: string;
  name: string;
  kind: EsimPackageKind;
  /** Countries a region covers (empty for a country). */
  countries: string[];
  packages: number;
  /** Cheapest package for this channel, in rupees. */
  priceFrom: number;
}

export interface EsimPackageView {
  /** Our id for the synced package. */
  id: string;
  supplier: string;
  testInventory: boolean;
  title: string;
  kind: EsimPackageKind;
  /** The country or region it was listed under. */
  destination: string;
  destinationName: string;
  /** Country codes it works in. */
  countries: string[];
  operatorName: string;
  /** Data in MB; null when unlimited. */
  dataMb: number | null;
  unlimited: boolean;
  /** e.g. "3 GB", as the supplier names it. */
  dataLabel: string;
  validityDays: number;
  voiceMinutes: number | null;
  sms: number | null;
  networks: EsimNetwork[];
  /** Fair-usage limit on an unlimited package, as the supplier words it. */
  fairUsage: string | null;
  /** Needs identity checks before it works. */
  kyc: boolean;
  rechargeable: boolean;
  /** Customer price per eSIM, rupees. */
  price: number;
  /** B2B: the agency's commission and own markup per eSIM. */
  agencyCommission?: number;
  agencyMarkup?: number;
}

export interface EsimSearchResponse {
  destination: EsimDestination | null;
  packages: EsimPackageView[];
  /** When the catalogue was last synced from the supplier. */
  syncedAt: string | null;
}

/** Installation steps, ready to show. */
export interface EsimInstallation {
  /** Steps to install by scanning the QR code. */
  qrSteps: string[];
  /** Steps to install by typing the SM-DP+ address and activation code. */
  manualSteps: string[];
  /** Mobile data / APN settings to check after installing. */
  networkSteps: string[];
  apn: string | null;
  /** Data roaming must be on (the eSIM roams on local networks). */
  roaming: boolean;
  /** The supplier's own guide. */
  guideUrl: string | null;
}

/** One delivered eSIM. The activation code is shown only to whoever may see the booking. */
export interface EsimSimView {
  iccid: string;
  /** LPA string for the QR code: "LPA:1$<SM-DP+>$<activation code>". Null when not shown (Operations). */
  qrCodeData: string | null;
  /** The QR code as a PNG data URL, when shown. */
  qrCodeImage: string | null;
  smdpAddress: string | null;
  activationCode: string | null;
  /** iPhone one-tap install link, when the supplier gives one. */
  appleInstallUrl: string | null;
  androidInstallUrl: string | null;
}

export interface EsimBookingDetails {
  packageTitle: string;
  operatorName: string;
  destinationName: string;
  countries: string[];
  dataLabel: string;
  unlimited: boolean;
  validityDays: number;
  quantity: number;
  testInventory: boolean;
  /** PENDING until the supplier delivers; DELIVERED; FAILED after every attempt. */
  delivery: 'PENDING' | 'DELIVERED' | 'FAILED';
  deliveryAttempts: number;
  deliveredAt: string | null;
  supplierOrderReference: string | null;
  sims: EsimSimView[];
  installation: EsimInstallation | null;
}

/** Data use of a delivered eSIM (when the supplier reports it). */
export interface EsimUsageView {
  iccid: string;
  status: 'NOT_ACTIVE' | 'ACTIVE' | 'FINISHED' | 'EXPIRED' | 'UNKNOWN';
  totalMb: number | null;
  remainingMb: number | null;
  unlimited: boolean;
  expiresAt: string | null;
  checkedAt: string;
}

// ---------------------------------------------------------------- Operations

export interface EsimPackageAdminRow {
  id: string;
  supplier: string;
  supplierPackageId: string;
  title: string;
  kind: EsimPackageKind;
  destination: string;
  destinationName: string;
  countries: string[];
  dataLabel: string;
  validityDays: number;
  supplierCurrency: string;
  supplierPrice: number;
  /** The supplier's suggested retail price, in its currency. */
  retailPrice: number | null;
  /** Consumer price now, rupees; null when it can't be priced (no exchange rate). */
  consumerPrice: number | null;
  /** Still in the supplier's latest catalogue. */
  active: boolean;
  /** Hidden by Operations: not sold even though the supplier offers it. */
  hidden: boolean;
  hiddenReason: string | null;
  syncedAt: string;
}

export interface EsimSyncRunView {
  id: string;
  supplier: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'RUNNING' | 'OK' | 'FAILED';
  added: number;
  updated: number;
  removed: number;
  priceChanges: number;
  error: string | null;
  triggeredBy: string | null;
}

export interface EsimOrderRow {
  reference: string;
  channel: string;
  agencyName: string | null;
  status: string;
  statusLabel: string;
  packageTitle: string;
  destinationName: string;
  quantity: number;
  totalAmount: number;
  delivery: EsimBookingDetails['delivery'];
  deliveryAttempts: number;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
  testInventory: boolean;
}

/** Turn "1024" MB into "1 GB" when the supplier gives no label. */
export function esimDataLabel(mb: number | null, unlimited: boolean): string {
  if (unlimited) return 'Unlimited';
  if (mb === null) return '—';
  if (mb >= 1024) {
    const gb = mb / 1024;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${mb} MB`;
}

/** Split an LPA string ("LPA:1$smdp$code") into its SM-DP+ address and activation code. */
export function parseLpa(lpa: string | null | undefined): { smdpAddress: string | null; activationCode: string | null } {
  const m = /^LPA:1\$([^$]+)\$([^$]+)/i.exec((lpa ?? '').trim());
  return m ? { smdpAddress: m[1], activationCode: m[2] } : { smdpAddress: null, activationCode: null };
}
