import type { RentalCategory, RentalDriverTerms, RentalKind } from '@yatrahyve/shared';
import type { SupplierAdapter } from '../suppliers/types';

/**
 * Rental supplier contract (6.7). It follows what ground-transport and chauffeur-hire suppliers expose to agents: a
 * search for a trip (one-way transfer or hire by the day, pickup and drop-off, date and time, passengers and bags)
 * returns vehicle offers by category, each with its partner, what the price includes, the driver's terms and the
 * cancellation charges, under an offer key with an expiry. A booking is made from the offer key with the lead
 * traveller, the pickup address and (for an airport pickup) the flight number, under our reference, and can be looked
 * up by the supplier's booking id or by our reference; the driver's name, phone and vehicle number may come at once
 * or later. Amounts are in the supplier's currency.
 *
 * Suppliers: the test supplier (`mock-rental`), and YatraHyve's partners without an API, whose fleets are managed in
 * Operations (`yatrahyve-rentals`). A partner's own API would be one more adapter on this contract.
 */

export interface RentalCapabilities {
  /** Bookings can be found by our reference (`findBooking`), so a timed-out booking is never repeated blindly. */
  bookingLookup: boolean;
  /** Cancellation through the supplier (otherwise Operations handles it with the partner). */
  cancellation: boolean;
  /** Confirmed at once while a vehicle is free (otherwise the partner confirms each booking: on request). */
  instantConfirmation: boolean;
}

export interface SupplierRentalSearch {
  kind: RentalKind;
  pickup: string;
  dropoff: string;
  pickupDate: string;
  pickupTime: string;
  endDate: string;
  days: number;
  distanceKm: number;
  passengers: number;
  bags: number;
  /** 7.4: the agency searching (null: a customer). Vehicles kept for other distributors aren't offered. */
  agencyId?: string | null;
}

export interface SupplierRentalOffer {
  /** Identifies the vehicle and the trip: what `book` is called with. */
  offerKey: string;
  expiresAt: Date;
  partnerName: string;
  partnerPhone: string | null;
  /** Own fleet: a sample partner (test inventory outside production). */
  sample: boolean;
  category: RentalCategory;
  vehicle: string;
  seats: number;
  bags: number;
  airCon: boolean;
  features: string[];
  inclusions: string[];
  exclusions: string[];
  driverTerms: RentalDriverTerms;
  kmPerDay: number | null;
  extraKmRate: number | null;
  /** The whole trip. */
  total: number;
  currency: string;
  /** What cancelling costs from each moment on (ascending), in `currency`. Before the first: free. */
  cancellation: { from: Date; amount: number }[];
}

export interface SupplierRentalBookRequest {
  bookingId: string;
  offerKey: string;
  /** Our reference: the supplier stores it, and `findBooking` finds the booking by it. */
  reference: string;
  lead: { title: string; firstName: string; lastName: string };
  contact: { name: string; email: string; phone: string };
  passengers: number;
  pickupAddress: string;
  dropoffAddress: string | null;
  flightNumber: string | null;
  notes: string | null;
  /** What we expect to pay (offer currency): the supplier refuses if it differs. */
  expectedTotal: number;
  currency: string;
  /** 7.4: the agency booking (null: a customer), for its allotment. */
  agencyId?: string | null;
}

export interface SupplierRentalDriver {
  name: string | null;
  phone: string | null;
  vehicleNumber: string | null;
}

/**
 * A rental booking's state. CONFIRMED: a vehicle is booked (only on the supplier's explicit answer). PENDING: no
 * clear answer yet (on request, a timeout): look it up, never book again blindly. FAILED: refused or no vehicle free.
 * PRICE_CHANGED: the price moved (nothing booked). CANCELLED: cancelled.
 */
export interface SupplierRentalResult {
  status: 'CONFIRMED' | 'PENDING' | 'FAILED' | 'PRICE_CHANGED' | 'CANCELLED';
  bookingId: string | null;
  confirmation: string | null;
  driver: SupplierRentalDriver | null;
  total: number | null;
  currency: string | null;
  message: string | null;
}

export type RentalCancellationQuote = { allowed: true; refund: number; charge: number; currency: string } | { allowed: false; reason: string };

export interface RentalCancellationResult {
  status: 'CANCELLED' | 'PENDING' | 'FAILED';
  refund: number;
  currency: string;
  message: string | null;
}

export interface IRentalSupplier extends SupplierAdapter {
  readonly productType: 'RENTAL';
  readonly capabilities: RentalCapabilities;
  search(q: SupplierRentalSearch): Promise<SupplierRentalOffer[]>;
  /** The offer as it stands now, or null when it can't be booked any more (no vehicle free, closed). */
  checkOffer(offerKey: string, agencyId?: string | null): Promise<SupplierRentalOffer | null>;
  book(r: SupplierRentalBookRequest): Promise<SupplierRentalResult>;
  /** null when the supplier has no such booking. */
  getBooking(bookingId: string): Promise<SupplierRentalResult | null>;
  /** null when no booking carries our reference. */
  findBooking(reference: string): Promise<SupplierRentalResult | null>;
  quoteCancellation(bookingId: string): Promise<RentalCancellationQuote>;
  cancel(bookingId: string): Promise<RentalCancellationResult>;
}
