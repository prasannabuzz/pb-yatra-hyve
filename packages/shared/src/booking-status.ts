/**
 * Booking lifecycle, adapted to the documented Buddha Air flow:
 * search → reserve (hold) → [YatraHyve payment] → issue_ticket.
 * See docs/booking-workflow.md.
 */
export const BOOKING_STATUSES = [
  'PASSENGER_DETAILS_SUBMITTED',
  'RESERVATION_PENDING',
  'RESERVED',
  'PAYMENT_PENDING',
  'PAYMENT_SUCCESS',
  'PAYMENT_FAILED',
  'TICKET_ISSUANCE_PENDING',
  'TICKETED',
  'TICKETING_FAILED',
  'CANCELLATION_REQUESTED',
  'CANCELLED',
  'EXPIRED',
  'FAILED',
  'REFUND_PENDING',
  'REFUNDED',
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  PASSENGER_DETAILS_SUBMITTED: ['RESERVATION_PENDING', 'CANCELLED', 'FAILED'],
  // Back to PASSENGER_DETAILS_SUBMITTED when revalidation finds a fare change.
  RESERVATION_PENDING: ['RESERVED', 'FAILED', 'PASSENGER_DETAILS_SUBMITTED'],
  RESERVED: ['PAYMENT_PENDING', 'EXPIRED', 'CANCELLED'],
  PAYMENT_PENDING: ['PAYMENT_SUCCESS', 'PAYMENT_FAILED', 'EXPIRED'],
  // PAYMENT_FAILED → PAYMENT_SUCCESS: an earlier attempt verified late by the gateway.
  PAYMENT_FAILED: ['PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'EXPIRED', 'CANCELLED'],
  PAYMENT_SUCCESS: ['TICKET_ISSUANCE_PENDING'],
  TICKET_ISSUANCE_PENDING: ['TICKETED', 'TICKETING_FAILED'],
  TICKETED: ['CANCELLATION_REQUESTED'],
  TICKETING_FAILED: ['TICKET_ISSUANCE_PENDING', 'TICKETED', 'REFUND_PENDING'],
  CANCELLATION_REQUESTED: ['CANCELLED', 'TICKETED'],
  CANCELLED: ['REFUND_PENDING'],
  // A late payment for an expired hold must still be refunded.
  EXPIRED: ['PAYMENT_SUCCESS', 'REFUND_PENDING'],
  FAILED: [],
  // A rejected refund (3.5) puts the booking back where it was.
  REFUND_PENDING: ['REFUNDED', 'CANCELLED', 'TICKETING_FAILED', 'EXPIRED'],
  REFUNDED: [],
};

export const STATUS_LABELS: Record<BookingStatus, string> = {
  PASSENGER_DETAILS_SUBMITTED: 'Details submitted',
  RESERVATION_PENDING: 'Reserving seat',
  RESERVED: 'Seat on hold — awaiting payment',
  PAYMENT_PENDING: 'Payment in progress',
  PAYMENT_SUCCESS: 'Paid — issuing ticket',
  PAYMENT_FAILED: 'Payment failed',
  TICKET_ISSUANCE_PENDING: 'Paid — ticket being issued',
  TICKETED: 'Ticket issued',
  TICKETING_FAILED: 'Ticketing problem — our team is on it',
  CANCELLATION_REQUESTED: 'Cancellation requested',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Hold expired',
  FAILED: 'Booking failed',
  REFUND_PENDING: 'Refund in progress',
  REFUNDED: 'Refunded',
};

/**
 * Products a booking can be for. Every product shares one status vocabulary (so payments, refunds and
 * operations queues work the same everywhere); each product allows its own subset and transitions.
 * "TICKETED" means *fulfilled*: an airline/bus ticket issued, an eSIM delivered, a hotel, tour or rental
 * confirmed by the supplier, or an insurance policy issued.
 */
export const PRODUCT_TYPES = ['FLIGHT', 'BUS', 'ESIM', 'HOTEL', 'TOUR', 'INSURANCE', 'RENTAL'] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];
export const PRODUCT_LABELS: Record<ProductType, string> = {
  FLIGHT: 'Flight',
  BUS: 'Bus',
  ESIM: 'eSIM',
  HOTEL: 'Hotel',
  TOUR: 'Tour or activity',
  INSURANCE: 'Travel insurance',
  RENTAL: 'Vehicle rental',
};
/** What "the ticket" is called for each product, in documents and messages. */
export const PRODUCT_DOCUMENT_LABELS: Record<ProductType, string> = {
  FLIGHT: 'E-ticket',
  BUS: 'E-ticket',
  ESIM: 'eSIM details',
  HOTEL: 'Hotel voucher',
  TOUR: 'Tour voucher',
  INSURANCE: 'Insurance policy',
  RENTAL: 'Rental voucher',
};

export const CHANNELS = ['B2C', 'B2B'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string> = { B2C: 'Consumer', B2B: 'Agency' };

type Machine = Partial<Record<BookingStatus, readonly BookingStatus[]>>;

/** Bus: same shape as flight (hold seats → pay → confirm ticket), without the fare-revalidation loop. */
const BUS_TRANSITIONS: Machine = {
  PASSENGER_DETAILS_SUBMITTED: ['RESERVATION_PENDING', 'CANCELLED', 'FAILED'],
  RESERVATION_PENDING: ['RESERVED', 'FAILED'],
  RESERVED: ['PAYMENT_PENDING', 'EXPIRED', 'CANCELLED'],
  PAYMENT_PENDING: ['PAYMENT_SUCCESS', 'PAYMENT_FAILED', 'EXPIRED'],
  PAYMENT_FAILED: ['PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'EXPIRED', 'CANCELLED'],
  PAYMENT_SUCCESS: ['TICKET_ISSUANCE_PENDING'],
  TICKET_ISSUANCE_PENDING: ['TICKETED', 'TICKETING_FAILED'],
  TICKETED: ['CANCELLATION_REQUESTED'],
  TICKETING_FAILED: ['TICKET_ISSUANCE_PENDING', 'TICKETED', 'REFUND_PENDING'],
  CANCELLATION_REQUESTED: ['CANCELLED', 'TICKETED'],
  CANCELLED: ['REFUND_PENDING'],
  EXPIRED: ['PAYMENT_SUCCESS', 'REFUND_PENDING'],
  FAILED: [],
  // A rejected refund (3.5) puts the booking back where it was.
  REFUND_PENDING: ['REFUNDED', 'CANCELLED', 'TICKETING_FAILED', 'EXPIRED'],
  REFUNDED: [],
};

/**
 * eSIM: no supplier hold — pay, then the supplier provisions the eSIM. Once delivered it can't be
 * cancelled from here (an installed eSIM can't be taken back); refunds before delivery only.
 * The payment window uses `hold_expires_at`, so expiry works the same way as for holds.
 */
const ESIM_TRANSITIONS: Machine = {
  // 6.2: an unpaid eSIM booking lapses at the end of its payment window like any other.
  PASSENGER_DETAILS_SUBMITTED: ['PAYMENT_PENDING', 'CANCELLED', 'FAILED', 'EXPIRED'],
  PAYMENT_PENDING: ['PAYMENT_SUCCESS', 'PAYMENT_FAILED', 'EXPIRED'],
  PAYMENT_FAILED: ['PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'EXPIRED', 'CANCELLED'],
  PAYMENT_SUCCESS: ['TICKET_ISSUANCE_PENDING'],
  TICKET_ISSUANCE_PENDING: ['TICKETED', 'TICKETING_FAILED'],
  TICKETED: [],
  TICKETING_FAILED: ['TICKET_ISSUANCE_PENDING', 'TICKETED', 'REFUND_PENDING'],
  CANCELLED: ['REFUND_PENDING'],
  EXPIRED: ['PAYMENT_SUCCESS', 'REFUND_PENDING'],
  FAILED: [],
  // A rejected refund (3.5) puts the booking back where it was.
  REFUND_PENDING: ['REFUNDED', 'CANCELLED', 'TICKETING_FAILED', 'EXPIRED'],
  REFUNDED: [],
};

/**
 * Book-on-payment products with a cancellation window (6.1): hotels, rentals and insurance. Nothing is held
 * before payment (rates are re-checked instead); after payment the supplier confirms. A confirmed booking can be
 * cancelled under the supplier's terms (a hotel's deadline, an insurer's free-look period).
 */
const CONFIRM_ON_PAYMENT_TRANSITIONS: Machine = {
  // 6.4: an unpaid booking lapses at the end of its payment window, as an eSIM does.
  PASSENGER_DETAILS_SUBMITTED: ['PAYMENT_PENDING', 'CANCELLED', 'FAILED', 'EXPIRED'],
  PAYMENT_PENDING: ['PAYMENT_SUCCESS', 'PAYMENT_FAILED', 'EXPIRED'],
  PAYMENT_FAILED: ['PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'EXPIRED', 'CANCELLED'],
  PAYMENT_SUCCESS: ['TICKET_ISSUANCE_PENDING'],
  TICKET_ISSUANCE_PENDING: ['TICKETED', 'TICKETING_FAILED'],
  TICKETED: ['CANCELLATION_REQUESTED'],
  TICKETING_FAILED: ['TICKET_ISSUANCE_PENDING', 'TICKETED', 'REFUND_PENDING'],
  CANCELLATION_REQUESTED: ['CANCELLED', 'TICKETED'],
  CANCELLED: ['REFUND_PENDING'],
  EXPIRED: ['PAYMENT_SUCCESS', 'REFUND_PENDING'],
  FAILED: [],
  // A rejected refund (3.5) puts the booking back where it was.
  REFUND_PENDING: ['REFUNDED', 'CANCELLED', 'TICKETING_FAILED', 'EXPIRED'],
  REFUNDED: [],
};

export interface ProductLifecycle {
  product: ProductType;
  initial: BookingStatus;
  statuses: readonly BookingStatus[];
  transitions: Machine;
  /** Statuses in which `hold_expires_at` is enforced by the expiry job. */
  holdStatuses: readonly BookingStatus[];
  /** Statuses that count as an active booking (duplicate detection, "in progress"). */
  activeStatuses: readonly BookingStatus[];
  labels: Record<BookingStatus, string>;
}

function lifecycle(product: ProductType, transitions: Machine, overrides: Partial<Record<BookingStatus, string>>, holdStatuses: BookingStatus[]): ProductLifecycle {
  const statuses = BOOKING_STATUSES.filter((s) => s in transitions);
  return {
    product,
    initial: 'PASSENGER_DETAILS_SUBMITTED',
    statuses,
    transitions,
    holdStatuses,
    activeStatuses: statuses.filter((s) => ['RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s)),
    labels: { ...STATUS_LABELS, ...overrides },
  };
}

export const PRODUCT_LIFECYCLES: Record<ProductType, ProductLifecycle> = {
  FLIGHT: lifecycle('FLIGHT', BOOKING_TRANSITIONS, {}, ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED']),
  BUS: lifecycle(
    'BUS',
    BUS_TRANSITIONS,
    {
      RESERVATION_PENDING: 'Holding seats',
      RESERVED: 'Seats on hold — awaiting payment',
      PAYMENT_SUCCESS: 'Paid — confirming ticket',
      TICKET_ISSUANCE_PENDING: 'Paid — ticket being confirmed',
      TICKETED: 'Ticket confirmed',
      EXPIRED: 'Seat hold expired',
    },
    ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'],
  ),
  ESIM: lifecycle(
    'ESIM',
    ESIM_TRANSITIONS,
    {
      PASSENGER_DETAILS_SUBMITTED: 'Awaiting payment',
      PAYMENT_SUCCESS: 'Paid — preparing your eSIM',
      TICKET_ISSUANCE_PENDING: 'Paid — eSIM being prepared',
      TICKETED: 'eSIM ready',
      TICKETING_FAILED: 'eSIM delivery problem — our team is on it',
      EXPIRED: 'Payment window expired',
    },
    ['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'],
  ),
  HOTEL: lifecycle(
    'HOTEL',
    CONFIRM_ON_PAYMENT_TRANSITIONS,
    {
      PASSENGER_DETAILS_SUBMITTED: 'Awaiting payment',
      PAYMENT_SUCCESS: 'Paid — confirming with the hotel',
      TICKET_ISSUANCE_PENDING: 'Paid — awaiting hotel confirmation',
      TICKETED: 'Hotel confirmed',
      TICKETING_FAILED: 'Hotel confirmation problem — our team is on it',
      CANCELLATION_REQUESTED: 'Cancellation requested',
      EXPIRED: 'Payment window expired',
    },
    ['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'],
  ),
  // Tours hold places on a departure, like bus seats, while the customer pays.
  TOUR: lifecycle(
    'TOUR',
    BUS_TRANSITIONS,
    {
      RESERVATION_PENDING: 'Holding places',
      RESERVED: 'Places on hold — awaiting payment',
      PAYMENT_SUCCESS: 'Paid — confirming the tour',
      TICKET_ISSUANCE_PENDING: 'Paid — tour being confirmed',
      TICKETED: 'Tour confirmed',
      TICKETING_FAILED: 'Tour confirmation problem — our team is on it',
      EXPIRED: 'Place hold expired',
    },
    ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'],
  ),
  INSURANCE: lifecycle(
    'INSURANCE',
    CONFIRM_ON_PAYMENT_TRANSITIONS,
    {
      PASSENGER_DETAILS_SUBMITTED: 'Awaiting payment',
      PAYMENT_SUCCESS: 'Paid — issuing your policy',
      TICKET_ISSUANCE_PENDING: 'Paid — policy being issued',
      TICKETED: 'Policy issued',
      TICKETING_FAILED: 'Policy issue problem — our team is on it',
      CANCELLATION_REQUESTED: 'Cancellation requested',
      EXPIRED: 'Payment window expired',
    },
    ['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'],
  ),
  RENTAL: lifecycle(
    'RENTAL',
    CONFIRM_ON_PAYMENT_TRANSITIONS,
    {
      PASSENGER_DETAILS_SUBMITTED: 'Awaiting payment',
      PAYMENT_SUCCESS: 'Paid — confirming the vehicle',
      TICKET_ISSUANCE_PENDING: 'Paid — awaiting rental confirmation',
      TICKETED: 'Rental confirmed',
      TICKETING_FAILED: 'Rental confirmation problem — our team is on it',
      CANCELLATION_REQUESTED: 'Cancellation requested',
      EXPIRED: 'Payment window expired',
    },
    ['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'],
  ),
};

export function canTransition(from: BookingStatus, to: BookingStatus, product: ProductType = 'FLIGHT'): boolean {
  return PRODUCT_LIFECYCLES[product].transitions[from]?.includes(to) ?? false;
}

export function statusLabel(status: BookingStatus, product: ProductType = 'FLIGHT'): string {
  return PRODUCT_LIFECYCLES[product].labels[status];
}

/** Customer-facing grouping used by the UI. */
export type BookingStage = 'selected' | 'reserved' | 'paid' | 'ticketed' | 'closed' | 'attention';

export function bookingStage(status: BookingStatus): BookingStage {
  switch (status) {
    case 'PASSENGER_DETAILS_SUBMITTED':
    case 'RESERVATION_PENDING':
      return 'selected';
    case 'RESERVED':
    case 'PAYMENT_PENDING':
    case 'PAYMENT_FAILED':
      return 'reserved';
    case 'PAYMENT_SUCCESS':
    case 'TICKET_ISSUANCE_PENDING':
      return 'paid';
    case 'TICKETED':
    case 'CANCELLATION_REQUESTED':
      return 'ticketed';
    case 'TICKETING_FAILED':
    case 'REFUND_PENDING':
      return 'attention';
    default:
      return 'closed';
  }
}

export const PAYMENT_STATUSES = ['PENDING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

