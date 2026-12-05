import type { BoardType } from '@yatrahyve/shared';
import type { SupplierAdapter } from '../suppliers/types';

/**
 * Hotel supplier contract (6.4), for a bedbank or a channel manager. It follows the model the large bedbanks publish:
 * an availability search by destination, dates and room occupancy returns hotels with their room *rates* (room type,
 * board, cancellation policy, price for the whole stay) under a rate key with an expiry; the rate is checked again
 * before booking; a booking is made with a lead guest per room and confirmed at once (or left pending); a booking
 * can be looked up by the supplier's reference or by ours, and cancelled after a cancellation quote. Hotel content
 * (description, amenities, photos) comes from `hotel()`. Amounts are in the supplier's currency.
 *
 * No live adapter exists yet: the supplier hasn't been chosen (see docs/hotels.md). The test supplier
 * (`mock-hotels`) implements this contract.
 */

export interface HotelCapabilities {
  /** Bookings can be found by our reference (`findBooking`), so a timed-out booking is never repeated blindly. */
  bookingLookup: boolean;
  /** Cancellation through the API (otherwise Operations handles it with the supplier). */
  cancellation: boolean;
}

export interface SupplierHotelDestination {
  code: string;
  name: string;
  country: string;
  hotels: number;
}

export interface SupplierRoomOccupancy {
  adults: number;
  childAges: number[];
}

export interface SupplierHotelSearch {
  destination: string;
  checkIn: string;
  checkOut: string;
  rooms: SupplierRoomOccupancy[];
  /** The lead guest's nationality (ISO country): some rates depend on it. */
  nationality: string;
  /** Only these hotels (the hotel page asks for one). */
  hotelIds?: string[];
}

export interface SupplierHotelContent {
  hotelId: string;
  name: string;
  stars: number;
  description: string;
  address: string;
  area: string | null;
  city: string;
  country: string;
  phone: string | null;
  location: { lat: number; lng: number } | null;
  photos: { url: string; caption: string | null }[];
  amenities: string[];
  guestRating: number | null;
  checkInFrom: string;
  checkOutUntil: string;
  policies: string[];
}

/** From `from` (an instant) on, cancelling costs `amount` (supplier currency, the whole booking). */
export interface SupplierCancellationCharge {
  from: Date;
  amount: number;
}

export interface SupplierRate {
  rateKey: string;
  /** The rate can be booked until then. */
  expiresAt: Date;
  roomName: string;
  beds: string | null;
  board: BoardType;
  refundable: boolean;
  /** Ascending by `from`. Empty and refundable = free until check-in. */
  cancellation: SupplierCancellationCharge[];
  /** The whole stay, every room, in `currency`. */
  total: number;
  currency: string;
  /** Per room, in the same order as the search's rooms (they add up to `total`). */
  roomTotals: number[];
  roomsLeft: number | null;
  payAtHotel: { amount: number; currency: string } | null;
}

export interface SupplierHotelAvailability {
  hotel: SupplierHotelContent;
  rates: SupplierRate[];
}

export interface SupplierHotelSearchResult {
  hotels: SupplierHotelAvailability[];
  /** Items that couldn't be mapped safely (dropped, never guessed). */
  droppedItems: number;
  warnings: string[];
}

/** The rate check: the rate as it stands now, or GONE when it can't be sold any more. */
export type RateCheckResult = { status: 'AVAILABLE'; rate: SupplierRate } | { status: 'GONE'; message: string };

export interface SupplierHotelBookingRequest {
  bookingId: string;
  rateKey: string;
  /** Our reference: the supplier stores it, and `findBooking` finds the booking by it. */
  reference: string;
  holder: { firstName: string; lastName: string; email: string; phone: string; nationality: string };
  /** The lead guest of each room, in the search's room order. */
  rooms: { adults: number; childAges: number[]; leadGuest: { title: string; firstName: string; lastName: string } }[];
  specialRequests: string | null;
  /** What we expect to pay (rate currency): the supplier refuses if it differs. */
  expectedTotal: number;
  currency: string;
}

/**
 * A booking's state. CONFIRMED: booked (only on the supplier's explicit confirmation). PENDING: no clear answer yet
 * (timeout, on request): look it up, never book again blindly. FAILED: refused; `retryable` when trying again later
 * may work. PRICE_CHANGED: the rate moved (nothing booked).
 */
export interface SupplierHotelBookingResult {
  status: 'CONFIRMED' | 'PENDING' | 'FAILED' | 'PRICE_CHANGED' | 'CANCELLED';
  bookingId: string | null;
  /** The hotel's own confirmation number, when the supplier has it. */
  hotelConfirmation: string | null;
  total: number | null;
  currency: string | null;
  message: string | null;
  retryable?: boolean;
}

/** What cancelling a booking would cost now. */
export type HotelCancellationQuoteResult = { allowed: true; charge: number; refund: number; currency: string } | { allowed: false; reason: string };

export interface HotelCancellationResult {
  status: 'CANCELLED' | 'PENDING' | 'FAILED';
  charge: number;
  refund: number;
  currency: string;
  cancellationReference: string | null;
  message: string | null;
}

export interface IHotelSupplier extends SupplierAdapter {
  readonly productType: 'HOTEL';
  readonly capabilities: HotelCapabilities;
  destinations(): Promise<SupplierHotelDestination[]>;
  search(q: SupplierHotelSearch): Promise<SupplierHotelSearchResult>;
  /** Content of one hotel; null when the supplier no longer has it. */
  hotel(hotelId: string): Promise<SupplierHotelContent | null>;
  checkRate(rateKey: string): Promise<RateCheckResult>;
  book(r: SupplierHotelBookingRequest): Promise<SupplierHotelBookingResult>;
  /** null when the supplier has no such booking. */
  getBooking(supplierBookingId: string): Promise<SupplierHotelBookingResult | null>;
  /** null when no booking carries our reference. */
  findBooking(reference: string): Promise<SupplierHotelBookingResult | null>;
  quoteCancellation(supplierBookingId: string): Promise<HotelCancellationQuoteResult>;
  cancel(supplierBookingId: string): Promise<HotelCancellationResult>;
}
