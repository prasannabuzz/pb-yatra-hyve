/**
 * Supplier distribution (7.4): YatraHyve's own inventory (tours and the managed rental fleets) sold by outside
 * sellers. A distributor is an agency with a net-rate agreement: for the products it covers, the agency pays the
 * operator's price plus the agreed margin (no other B2B charges, no commission), and may have places or vehicles
 * kept back for it (allotments) until a release date. It sells through the portal or the public API, books with the
 * normal lifecycle and settles from its wallet or credit.
 */

export const DISTRIBUTION_PRODUCTS = ['TOUR', 'RENTAL'] as const;
export type DistributionProduct = (typeof DISTRIBUTION_PRODUCTS)[number];
export const DISTRIBUTION_PRODUCT_LABELS: Record<DistributionProduct, string> = { TOUR: 'Tours and activities', RENTAL: 'Car with driver (managed fleets)' };

/** DRAFT → ACTIVE (by a second person) ⇄ SUSPENDED → ENDED (final). Rates change only while not ACTIVE. */
export const DISTRIBUTION_STATUSES = ['DRAFT', 'ACTIVE', 'SUSPENDED', 'ENDED'] as const;
export type DistributionStatus = (typeof DISTRIBUTION_STATUSES)[number];

/** The agreed margin over the operator's price, per product. */
export interface DistributionRate {
  productType: DistributionProduct;
  marginPercent: number;
}
export const DISTRIBUTION_MARGIN_MAX = 100;
/** How far ahead an allotment may be released (days before the departure or pickup). */
export const DISTRIBUTION_RELEASE_DAYS_MAX = 120;

export interface DistributionAgreementView {
  id: string;
  code: string;
  agency: { id: string; code: string; name: string };
  status: DistributionStatus;
  rates: DistributionRate[];
  validFrom: string;
  validTo: string | null;
  notes: string | null;
  statusReason: string | null;
  /** True while it is ACTIVE and today is within its dates: net rates and allotments apply. */
  inForce: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  activatedBy: string | null;
  activatedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface TourAllotmentView {
  id: string;
  departureId: string;
  packageCode: string;
  packageTitle: string;
  departureDate: string;
  startTime: string;
  places: number;
  /** Places of the distributor's bookings on the departure (held or confirmed). */
  used: number;
  releaseDays: number;
  /** The Nepal date from which unused places go back on general sale. */
  releaseDate: string;
  released: boolean;
}

export interface RentalAllotmentView {
  id: string;
  fleetId: string;
  partnerName: string;
  category: string;
  vehicle: string;
  startDate: string;
  endDate: string;
  vehicles: number;
  /** The most vehicles of the distributor's bookings on any one day of the allotment. */
  used: number;
  releaseDays: number;
}

export interface DistributionSalesRow {
  agreementId: string;
  code: string;
  agency: { id: string; code: string; name: string };
  productType: DistributionProduct;
  bookings: number;
  confirmed: number;
  cancelled: number;
  /** What the distributor paid for confirmed bookings still standing (NPR). */
  netSales: number;
  /** What the operators get for them. */
  operatorCost: number;
  /** YatraHyve's margin on them. */
  margin: number;
  travellersOrVehicles: number;
}
