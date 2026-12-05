import type { CabinClass } from '@yatrahyve/shared';
import type { SupplierAdapter } from '../suppliers/types';

/**
 * International flight supplier contract (6.3), for a GDS or an aggregator. It follows the offer-and-order model the
 * big aggregators publish (and IATA NDC): a search returns whole-itinerary *offers* (every flight, the fare, its
 * rules and baggage) with an expiry; an offer is priced again before booking; an *order* is created with the
 * travellers and their passports, held or ticketed; a ticketed order can be voided or cancelled under the fare
 * rules, with a cancellation quote first. Amounts are in the supplier's currency.
 *
 * No live adapter exists yet: the provider hasn't been chosen (see docs/international-flights.md). The test supplier
 * (`mock-intl-air`) implements this contract.
 */

export interface IntlFlightCapabilities {
  /** Orders can be held unpaid until a deadline (otherwise the order is created at payment). */
  holds: boolean;
  /** Orders can be found by our reference (`findOrder`), so a timed-out create is never repeated blindly. */
  orderLookup: boolean;
  /** Cancellation and void through the API (otherwise Operations handles it with the supplier). */
  cancellation: boolean;
  /** Infants on a lap (not sold yet). */
  infants: boolean;
}

export interface SupplierPlace {
  /** IATA airport code. */
  code: string;
  name: string;
  city: string;
  /** ISO country code. */
  country: string;
}

export interface IntlSupplierSearch {
  slices: { origin: string; destination: string; departureDate: string }[];
  adults: number;
  children: number;
  cabin: CabinClass;
}

export interface SupplierSegment {
  marketingCarrier: string;
  marketingCarrierName: string;
  operatingCarrierName: string | null;
  flightNumber: string;
  origin: string;
  destination: string;
  departureDate: string;
  departureTime: string;
  arrivalDate: string;
  arrivalTime: string;
  durationMinutes: number;
  aircraft: string | null;
  cabin: CabinClass;
  fareBasis: string | null;
}

export interface SupplierSlice {
  origin: string;
  destination: string;
  durationMinutes: number;
  segments: SupplierSegment[];
}

/** Per passenger type, in the supplier's currency. */
export interface SupplierPaxFare {
  paxType: 'ADULT' | 'CHILD';
  base: number;
  taxes: number;
}

export interface SupplierConditions {
  refundable: boolean;
  /** Per booking, in the offer's currency. */
  refundPenalty: number | null;
  changeable: boolean;
  changePenalty: number | null;
  voidHours: number;
}

export interface SupplierOffer {
  offerId: string;
  /** The offer can be ordered until then. */
  expiresAt: Date;
  validatingCarrier: string;
  validatingCarrierName: string;
  fareBrand: string;
  cabin: CabinClass;
  slices: SupplierSlice[];
  fares: SupplierPaxFare[];
  /** Whole booking, every passenger: Σ (base + taxes) × count. */
  total: number;
  currency: string;
  baggage: { cabin: string | null; checked: string | null };
  conditions: SupplierConditions;
  passportRequired: boolean;
  seatsLeft: number | null;
}

export interface SupplierSearchResult {
  offers: SupplierOffer[];
  /** Items that couldn't be mapped safely (dropped, never guessed). */
  droppedItems: number;
  warnings: string[];
}

/** The price check: the offer as it stands now, or GONE when it can't be sold any more. */
export type PriceCheckResult = { status: 'AVAILABLE'; offer: SupplierOffer } | { status: 'GONE'; message: string };

export interface OrderPassenger {
  /** Our passenger id: the supplier echoes it on tickets. */
  id: string;
  paxType: 'ADULT' | 'CHILD';
  title: string;
  gender: 'MALE' | 'FEMALE';
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  nationality: string;
  passport: { number: string; country: string; expiry: string } | null;
}

export interface CreateOrderRequest {
  bookingId: string;
  offerId: string;
  /** Our reference for the order: the supplier stores it, and `findOrder` finds the order by it. */
  reference: string;
  passengers: OrderPassenger[];
  contact: { email: string; phone: string };
  /** The total we expect to pay (offer currency): the supplier refuses if it differs. */
  expectedTotal: number;
  currency: string;
  /** Hold unpaid until a deadline (only if `capabilities.holds`), or ticket at once. */
  hold: boolean;
}

export interface SupplierTicket {
  passengerId: string;
  ticketNumber: string;
}

/**
 * The state of an order. HELD: booked, unpaid until `paymentDeadline`. TICKETED: tickets issued (only on the
 * supplier's explicit confirmation). PENDING: no clear answer (timeout, still processing): look it up, never retry
 * blindly. FAILED: refused; `retryable` when trying again later may work. PRICE_CHANGED: the fare moved since the
 * price check (nothing booked).
 */
export interface SupplierOrderResult {
  status: 'HELD' | 'TICKETED' | 'PENDING' | 'FAILED' | 'PRICE_CHANGED' | 'CANCELLED';
  orderId: string | null;
  /** Airline booking reference (PNR). */
  bookingReference: string | null;
  paymentDeadline: Date | null;
  tickets: SupplierTicket[];
  /** What the supplier charged (or will charge), in `currency`. */
  total: number | null;
  currency: string | null;
  message: string | null;
  retryable?: boolean;
}

export interface TicketOrderRequest {
  orderId: string;
  reference: string;
  /** What we pay (offer currency): the supplier refuses if the order's price moved. */
  amount: number;
  currency: string;
}

/** What cancelling a ticketed order would refund now. */
export type CancellationQuoteResult =
  | {
      allowed: true;
      quoteId: string;
      kind: 'VOID' | 'REFUND';
      /** Back to us, in `currency`. */
      refundAmount: number;
      /** The airline's charge (penalty), in `currency`. */
      penalty: number;
      currency: string;
      expiresAt: Date;
    }
  | { allowed: false; reason: string };

export interface CancellationConfirmResult {
  status: 'CANCELLED' | 'PENDING' | 'FAILED';
  refundAmount: number;
  currency: string;
  cancellationReference: string | null;
  message: string | null;
}

export interface IIntlFlightSupplier extends SupplierAdapter {
  readonly capabilities: IntlFlightCapabilities;
  /** Airports the supplier sells (for the search form). */
  places(): Promise<SupplierPlace[]>;
  search(q: IntlSupplierSearch): Promise<SupplierSearchResult>;
  priceOffer(offerId: string): Promise<PriceCheckResult>;
  createOrder(r: CreateOrderRequest): Promise<SupplierOrderResult>;
  /** Pay for a held order and issue the tickets. */
  ticketOrder(r: TicketOrderRequest): Promise<SupplierOrderResult>;
  /** null when the supplier has no such order. */
  getOrder(orderId: string): Promise<SupplierOrderResult | null>;
  /** null when no order carries our reference. */
  findOrder(reference: string): Promise<SupplierOrderResult | null>;
  /** Release a held, unpaid order. */
  cancelHold(orderId: string): Promise<void>;
  quoteCancellation(orderId: string): Promise<CancellationQuoteResult>;
  confirmCancellation(quoteId: string): Promise<CancellationConfirmResult>;
}
