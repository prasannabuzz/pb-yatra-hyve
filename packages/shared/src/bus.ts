/**
 * Bus product (Step 2.2). Supplier-neutral shapes the API returns to the web app. A bus *supplier* is an
 * integration (one operator's API or an aggregator selling many operators); every trip names its operator,
 * so results from several suppliers and operators sit side by side.
 */

/** Most seats one booking can hold. */
export const MAX_BUS_SEATS = 6;

export const BUS_DECKS = ['LOWER', 'UPPER'] as const;
export type BusDeck = (typeof BUS_DECKS)[number];

export const BUS_SEAT_KINDS = ['SEATER', 'SLEEPER'] as const;
export type BusSeatKind = (typeof BUS_SEAT_KINDS)[number];

export interface BusCity {
  code: string;
  name: string;
}

/** A boarding or dropping point on one trip. */
export interface BusPoint {
  id: string;
  name: string;
  /** Local time (Nepal) the bus is there, HH:mm. */
  time: string;
  landmark: string | null;
}

/** "Cancelled at least N hours before departure → this % of the fare is kept." Sorted by hours, descending. */
export interface BusCancellationRule {
  hoursBeforeDeparture: number;
  chargePercent: number;
}

export interface BusCapabilities {
  /** Supplier keeps seats for us while the customer pays. */
  holds: boolean;
  /** Cancel a confirmed ticket through the API (otherwise support handles it with the operator). */
  cancellation: boolean;
  /** Cancel some seats of a booking and keep the rest. */
  partialCancellation: boolean;
  /** Ask for the outcome of a confirmation by our transaction id. */
  transactionLookup: boolean;
}

/** One trip in search results, priced for the customer. */
export interface BusTrip {
  /** Our id for this trip; pass it to the seat-layout call. */
  tripId: string;
  supplier: string;
  /** True when the supplier is a mock: the trip is not real and can't be travelled on. */
  testInventory: boolean;
  operatorName: string;
  busType: string;
  ac: boolean;
  sleeper: boolean;
  origin: string;
  originName: string;
  destination: string;
  destinationName: string;
  departureDate: string; // YYYY-MM-DD
  departureTime: string; // HH:mm
  arrivalDate: string;
  arrivalTime: string;
  durationMinutes: number | null;
  seatsAvailable: number | null;
  /** Customer price of the cheapest seat. */
  fareFrom: number;
  /** B2B searches only: the agency's commission on that seat. */
  agencyCommissionFrom?: number;
  /** B2B (5.4): the agency's own markup on that seat. */
  agencyMarkupFrom?: number;
  currency: string;
  amenities: string[];
  boardingPoints: BusPoint[];
  droppingPoints: BusPoint[];
  cancellationPolicy: BusCancellationRule[];
  /** After this, search again (seat layout and booking refuse an expired trip). */
  expiresAt: string;
}

export interface BusSearchResponse {
  trips: BusTrip[];
  warnings: string[];
  providerErrors: { provider: string; code: string; message: string }[];
}

export type BusSeatStatus = 'AVAILABLE' | 'BOOKED';

export interface BusSeat {
  number: string;
  deck: BusDeck;
  /** Grid position, 0-based, within the deck. Sleepers span two rows. */
  row: number;
  col: number;
  kind: BusSeatKind;
  status: BusSeatStatus;
  /** Only a female passenger may take it. */
  womenOnly: boolean;
  /** Customer price for this seat (for an agency: its YatraHyve price). */
  fare: number;
  /** Agency seat maps (5.4): the agency's own markup on this seat. */
  agencyMarkup?: number;
}

export interface BusSeatLayout {
  tripId: string;
  /** The trip itself, so the seat page works from a direct link. */
  trip: BusTrip;
  testInventory: boolean;
  currency: string;
  decks: { deck: BusDeck; rows: number; cols: number }[];
  seats: BusSeat[];
  maxSeatsPerBooking: number;
}

/** Bus details shown on a booking. */
export interface BusBookingDetails {
  operatorName: string;
  busType: string;
  origin: string;
  originName: string;
  destination: string;
  destinationName: string;
  departureDate: string;
  departureTime: string;
  arrivalDate: string;
  arrivalTime: string;
  boardingPoint: BusPoint;
  droppingPoint: BusPoint;
  cancellationPolicy: BusCancellationRule[];
  testInventory: boolean;
  seats: { seatNumber: string; deck: BusDeck; passengerId: string; age: number | null; status: string; ticketNumber: string | null }[];
}

/** Hours from `now` to a Nepal-local departure date and time. */
export function hoursUntilDeparture(departureDate: string, departureTime: string, now: Date = new Date()): number {
  return (new Date(`${departureDate}T${departureTime}:00+05:45`).getTime() - now.getTime()) / 3600_000;
}

/** The cancellation charge (in %) that applies now, or null when the trip can no longer be cancelled. */
export function cancellationChargePercent(policy: readonly BusCancellationRule[], hoursBefore: number): number | null {
  const rule = [...policy].sort((a, b) => b.hoursBeforeDeparture - a.hoursBeforeDeparture).find((r) => hoursBefore >= r.hoursBeforeDeparture);
  if (!rule || rule.chargePercent >= 100) return null;
  return rule.chargePercent;
}

/**
 * What cancelling a booking now would do (any product), from `GET /bookings/:ref/cancellation`.
 * - FREE: not paid yet; the hold is released, nothing to refund.
 * - INSTANT: the supplier cancels online now; `refundAmount` is queued for refund.
 * - REQUEST: our team cancels with the supplier; the refund follows its rules.
 * - NONE: can't be cancelled now (`reason` says why).
 */
export interface CancellationQuote {
  mode: 'FREE' | 'INSTANT' | 'REQUEST' | 'NONE';
  reason: string | null;
  chargePercent: number | null;
  operatorCharge: number;
  serviceFee: number;
  refundAmount: number;
}
