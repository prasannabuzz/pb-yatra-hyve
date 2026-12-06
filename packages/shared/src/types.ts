import type { BookingStatus, Channel, PaymentStatus, ProductType } from './booking-status';

export type TripType = 'ONE_WAY' | 'ROUND_TRIP';
export type PaxType = 'ADULT' | 'CHILD' | 'INFANT';

export interface Airport {
  code: string;
  name: string;
  city: string | null;
  country: string | null;
}

export interface ProviderCapabilities {
  roundTrip: boolean;
  infants: boolean;
  holds: boolean;
  fareRevalidation: 'native' | 'research' | 'none';
  cancellation: boolean;
  refund: boolean;
  invoiceDownload: boolean;
  flightStatus: boolean;
  transactionLookup: boolean;
}

/** Fare components per passenger, all amounts in NPR (2 decimals). */
export interface FareBreakdown {
  paxType: 'ADULT' | 'CHILD';
  count: number;
  fareCharge: number;
  surcharge: number;
  commission: number;
  vat: number;
  gst: number;
  psc: number;
  netFare: number; // owed to airline per pax (supplier cost)
  markup: number; // YatraHyve markup per pax (pricing rules)
  serviceFee: number; // YatraHyve fee per pax
  discount: number; // YatraHyve discount per pax
  totalPerPax: number; // charged to customer per pax = netFare + markup + serviceFee − discount
  /** Agency bookings (5.4): the agency's own markup per pax, on top of `totalPerPax`. Not YatraHyve's. */
  agencyMarkup?: number;
}

export interface PricedOffer {
  offerId: string;
  provider: string;
  airlineCode: string;
  airlineName: string;
  flightNumber: string;
  origin: string;
  destination: string;
  departureDate: string; // YYYY-MM-DD
  departureTime: string | null; // HH:mm
  arrivalTime: string | null;
  durationMinutes: number | null;
  aircraft: string | null;
  fareClass: string | null;
  fareType: string | null;
  seatsAvailable: number | null;
  refundable: boolean | null;
  baggage: string | null;
  currency: string;
  direction: 'OUTBOUND' | 'INBOUND';
  breakdown: FareBreakdown[];
  totalAmount: number; // all pax
  /** B2B searches only: what the agency earns on this offer (all pax), credited to its wallet when the ticket is issued. */
  agencyCommission?: number;
  /** B2B searches only (5.4): the agency's own markup (all pax), and what its customer pays. */
  agencyMarkup?: number;
  customerPrice?: number;
  conditions: string[];
  expiresAt: string;
}

export interface SearchResponse {
  searchId: string;
  tripType: TripType;
  outbound: PricedOffer[];
  inbound: PricedOffer[];
  warnings: string[];
  providerErrors: { provider: string; code: string; message: string }[];
}

export interface PassengerInput {
  paxType: 'ADULT' | 'CHILD';
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  nationality: string;
  dateOfBirth?: string | null;
  royalClubCardNumber?: string | null;
}

export interface ContactInput {
  name: string;
  email: string;
  phone: string;
}

export interface BookingSummary {
  reference: string;
  productType: ProductType;
  /** 7.6: B2B2C for a booking made on an agency storefront. */
  channel: Channel | 'B2B2C';
  /** Set for agency (B2B) bookings. */
  agency: { code: string; name: string } | null;
  /**
   * The traveller's view of an agency booking (5.4): the agency that sold it and how to reach them. Set only where
   * the agency's customer sees the booking (manage-booking page, e-ticket); prices there are the agency's
   * customer price, and paying, changing or cancelling is done through the agency.
   */
  bookedThrough?: { name: string; phone: string | null; email: string } | null;
  /**
   * 7.6: booked on an agency's storefront: its brand for the customer's documents and pages. YatraHyve is shown as
   * the booking platform; paying, changing and cancelling work on the storefront as on YatraHyve's own site.
   */
  storefront?: { name: string; color: string; email: string; phone: string; website: string } | null;
  status: BookingStatus;
  statusLabel: string;
  /** Flight bookings only (the summary shape is flight-specific until other products ship). */
  tripType: TripType;
  pnr: string | null;
  totalAmount: number;
  /** 7.2: the market it was booked in (country code). */
  market?: string;
  currency: string;
  /** A coupon used on the booking (4.1): its discount is already taken off `totalAmount`. */
  coupon: { code: string; discount: number } | null;
  holdExpiresAt: string | null;
  createdAt: string;
  segments: {
    id: string;
    direction: 'OUTBOUND' | 'INBOUND';
    airlineName: string;
    flightNumber: string;
    origin: string;
    destination: string;
    departureDate: string;
    departureTime: string | null;
    arrivalTime: string | null;
    fareClass: string | null;
  }[];
  passengers: {
    id: string;
    paxType: string;
    title: string;
    firstName: string;
    lastName: string;
    gender: string;
    nationality: string;
    /** Passport, for products that need one (6.1): never the full number. */
    document?: import('./products').TravelDocumentView | null;
    tickets: { segmentId: string; ticketNumber: string | null; status: string }[];
  }[];
  contact: { name: string; email: string; phone: string };
  payments: {
    id: string;
    gateway: string;
    status: PaymentStatus;
    amount: number;
    reference: string;
    createdAt: string;
    verifiedAt: string | null;
    /** Pending bank transfer: where to pay and what the customer reported (1.7). */
    bankTransfer?: import('./payments').BankTransferDetails | null;
  }[];
  fareBreakdown: FareBreakdown[];
  /** Latest cancellation request. `resolvedAt`: when it was approved or declined (2.4). */
  cancellation: { status: string; reason: string | null; createdAt: string; resolvedAt?: string | null } | null;
  /**
   * Latest refund (2.4 adds tracking): PENDING = approved and queued for Finance, PROCESSED = paid out
   * (`processedAt`), REJECTED. `method` is where the money goes back to, e.g. "eSewa".
   */
  refund: { status: string; amount: number; createdAt: string; processedAt?: string | null; method?: string | null } | null;
  capabilities: ProviderCapabilities;
  /** Bus bookings only (2.2): trip, boarding and dropping points, seats. */
  bus?: import('./bus').BusBookingDetails | null;
  /** eSIM bookings only (6.2): the package and, once delivered, the eSIMs with their installation details. */
  esim?: import('./esim').EsimBookingDetails | null;
  /** International flight bookings only (6.3): itinerary, fare rules, baggage, the supplier's order. */
  intlFlight?: import('./intl-flights').IntlFlightDetails | null;
  /** Hotels (6.4). */
  hotel?: import('./hotels').HotelBookingDetails | null;
  /** Tours and activities (6.5). */
  tour?: import('./tours').TourBookingDetails | null;
  /** Travel insurance (6.6). */
  insurance?: import('./insurance').InsuranceBookingDetails | null;
  /** Vehicle rentals with a driver (6.7). */
  rental?: import('./rentals').RentalBookingDetails | null;
  /** True only when the e-ticket email was actually delivered to the mail server. */
  ticketEmailSent: boolean;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
