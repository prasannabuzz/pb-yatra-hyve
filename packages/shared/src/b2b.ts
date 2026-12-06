/** YatraHyve Business booking engine (5.2): what agencies can sell, and how their bookings are listed. */
import type { BookingStage, BookingStatus, ProductType } from './booking-status';
import type { BookingSummary } from './types';
import type { OfferingCode, OfferingView } from './products';
import type { TripView } from './corporate';

/** What the portal's search offers: every offering (6.1), available or not. */
export type B2bProductCode = OfferingCode;

/** A product in `GET /api/b2b/catalog`: `available` is false until it is built, switched on and has a supplier. */
export type B2bProductView = OfferingView;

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
  /** 7.7: a company booking's trip (employees, cost centre, purpose, policy check and approval). */
  trip?: TripView | null;
}
