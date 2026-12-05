/** YatraHyve Business booking engine (5.2): what agencies can sell, and how their bookings are listed. */
import type { BookingStage, BookingStatus, ProductType } from './booking-status';
import type { BookingSummary } from './types';

/**
 * What the portal's search offers. `live` products are bookable now (when a supplier is connected);
 * `step6` ones are shown as "not yet available" until Step 6 builds them.
 */
export const B2B_PRODUCTS = [
  { code: 'FLIGHT_DOMESTIC', label: 'Domestic flights', availability: 'live' },
  { code: 'BUS', label: 'Buses', availability: 'live' },
  { code: 'FLIGHT_INTERNATIONAL', label: 'International flights', availability: 'step6' },
  { code: 'HOTEL', label: 'Hotels', availability: 'step6' },
  { code: 'ESIM', label: 'Travel eSIM', availability: 'step6' },
] as const;
export type B2bProductCode = (typeof B2B_PRODUCTS)[number]['code'];

/** A product in `GET /api/b2b/catalog`: `available` is false while no supplier is connected or before Step 6. */
export interface B2bProductView {
  code: B2bProductCode;
  label: string;
  available: boolean;
  reason: string | null;
}

/** Filters for an agency's booking list. `stage` uses the customer-facing grouping. */
export const B2B_BOOKING_FILTER_STAGES = ['reserved', 'paid', 'ticketed', 'attention', 'closed'] as const;
export const B2B_STAGE_LABELS: Record<BookingStage, string> = {
  selected: 'Not held yet',
  reserved: 'On hold, awaiting payment',
  paid: 'Paid, being issued',
  ticketed: 'Issued',
  attention: 'Needs attention',
  closed: 'Closed',
};

/** What the agency pays and earns on a booking. The commission is credited to the wallet when the ticket is issued. */
export interface B2bMoney {
  /** What the customer's fare comes to (the agency pays this). */
  total: number;
  /** The agency's commission on it. */
  commission: number;
  /** Total minus commission: the agency's net cost. */
  net: number;
  currency: string;
  /** The agency's own markup (5.4), collected by the agency from its customer. */
  agencyMarkup: number;
  /** What the agency's customer pays: total + agency markup. */
  customerPrice: number;
  /** The commission was taken back from the wallet because the issued ticket was refunded (detail only). */
  commissionReversed?: boolean;
}

export interface B2bBookingListItem {
  reference: string;
  productType: ProductType;
  status: BookingStatus;
  statusLabel: string;
  stage: BookingStage;
  pnr: string | null;
  /** "KTM → PKR" for flights, "Kathmandu → Pokhara" for buses. */
  route: string;
  travelDate: string | null;
  leadPassenger: string | null;
  passengers: number;
  customer: { name: string; email: string; phone: string };
  /** The saved agency customer it was booked for (5.3), when one was chosen. */
  agencyCustomerId: string | null;
  money: B2bMoney;
  bookedBy: { id: string | null; name: string | null };
  holdExpiresAt: string | null;
  createdAt: string;
}

export interface B2bBookingDetail {
  booking: BookingSummary;
  money: B2bMoney;
  bookedBy: { id: string | null; name: string | null };
  /** The saved agency customer (5.3), when one was chosen; null if none or since deleted. */
  agencyCustomer: { id: string; fullName: string } | null;
  /** Our tax invoice and credit notes for this booking (issued once the ticket is). */
  invoices: { id: string; number: string; kind: 'INVOICE' | 'CREDIT_NOTE'; issuedAt: string; total: number }[];
}
