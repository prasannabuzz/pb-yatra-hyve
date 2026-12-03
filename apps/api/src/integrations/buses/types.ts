import type { BusCancellationRule, BusCapabilities, BusCity, BusDeck, BusPoint, BusSeatKind } from '@yatrahyve/shared';
import type { SupplierAdapter } from '../suppliers/types';

/**
 * Bus supplier contract. One supplier may sell many operators (an aggregator) or be one operator's own
 * system; trips always carry the operator. Amounts are the supplier's price to us (gross fare per seat),
 * before our pricing rules.
 */

export interface BusSearchQuery {
  /** City codes from `listCities()`. */
  origin: string;
  destination: string;
  /** Travel date, YYYY-MM-DD (Nepal). */
  date: string;
}

export interface SupplierBusTrip {
  supplierTripId: string;
  operatorCode: string;
  operatorName: string;
  busType: string;
  ac: boolean;
  sleeper: boolean;
  origin: string;
  originName: string;
  destination: string;
  destinationName: string;
  departureDate: string;
  departureTime: string;
  arrivalDate: string;
  arrivalTime: string;
  durationMinutes: number | null;
  seatsAvailable: number | null;
  /** Lowest seat fare. */
  fareFrom: number;
  currency: string;
  amenities: string[];
  boardingPoints: BusPoint[];
  droppingPoints: BusPoint[];
  cancellationPolicy: BusCancellationRule[];
}

export interface BusSearchResult {
  trips: SupplierBusTrip[];
  /** Items the supplier returned that couldn't be mapped safely (dropped, never guessed). */
  droppedItems: number;
  warnings: string[];
}

export interface SupplierSeat {
  number: string;
  deck: BusDeck;
  row: number;
  col: number;
  kind: BusSeatKind;
  available: boolean;
  womenOnly: boolean;
  fare: number;
}

export interface SupplierSeatLayout {
  decks: { deck: BusDeck; rows: number; cols: number }[];
  seats: SupplierSeat[];
}

export interface BusPassenger {
  seatNumber: string;
  name: string;
  gender: 'MALE' | 'FEMALE';
  age: number | null;
}

export interface BusHoldRequest {
  bookingId: string;
  supplierTripId: string;
  boardingPointId: string;
  droppingPointId: string;
  passengers: BusPassenger[];
  contact: { name: string; email: string; phone: string };
}

export interface BusHoldResult {
  holdReference: string;
  /** null when the supplier doesn't say; BUS_HOLD_MINUTES is used. */
  holdExpiresAt: Date | null;
  /** The supplier's fare per held seat: what the booking is checked against. */
  seatFares: { seatNumber: string; fare: number }[];
}

export interface BusConfirmRequest {
  bookingId: string;
  holdReference: string;
  /** Our id for this confirmation; the key for `lookupConfirmation`. */
  transactionId: string;
}

export interface BusConfirmResult {
  /** CONFIRMED only on the supplier's explicit confirmation. PENDING = unknown → look up later, never assume. */
  outcome: 'CONFIRMED' | 'PENDING' | 'FAILED';
  pnr: string | null;
  tickets: { seatNumber: string; ticketNumber: string | null }[];
  message: string | null;
}

export interface BusCancelRequest {
  bookingId: string;
  pnr: string;
  seatNumbers: string[];
}

export interface BusCancelResult {
  outcome: 'CANCELLED' | 'FAILED';
  /** What the supplier keeps and returns to us, for the cancelled seats. */
  charge: number;
  refundAmount: number;
  cancellationReference: string | null;
  message: string | null;
}

export interface IBusSupplier extends SupplierAdapter {
  readonly productType: 'BUS';
  readonly capabilities: BusCapabilities;
  listCities(): Promise<BusCity[]>;
  search(q: BusSearchQuery): Promise<BusSearchResult>;
  getSeatLayout(supplierTripId: string): Promise<SupplierSeatLayout>;
  /** Hold seats while the customer pays. Throws SEAT_UNAVAILABLE if any seat is gone. */
  holdSeats(r: BusHoldRequest): Promise<BusHoldResult>;
  /** Give held seats back (customer cancelled before paying). Safe to call for an expired hold. */
  releaseHold(holdReference: string): Promise<void>;
  confirm(r: BusConfirmRequest): Promise<BusConfirmResult>;
  /** null when the supplier has no record of the transaction. */
  lookupConfirmation(transactionId: string, holdReference: string): Promise<BusConfirmResult | null>;
  cancel(r: BusCancelRequest): Promise<BusCancelResult>;
}
