/**
 * Hotels (6.4). Supplier-neutral shapes for a hotel supplier (a bedbank or a channel manager): search by destination,
 * dates, rooms and guests; hotel content (description, amenities, photos); room rates with board and cancellation
 * deadlines; a rate check before booking; booking, voucher, cancellation and retrieval. Prices are in the supplier's
 * currency and sold in rupees at Finance's rate (6.1). Nothing is held before payment: the rate is checked again,
 * then booked with the supplier once paid.
 */
import type { FareBreakdown } from './types';

export const MAX_HOTEL_ROOMS = 4;
export const MAX_ROOM_ADULTS = 4;
export const MAX_ROOM_CHILDREN = 3;
/** Children are 0–17 on the check-in date; older guests are adults. */
export const MAX_CHILD_AGE = 17;
export const HOTEL_MAX_NIGHTS = 30;
/** Days ahead a stay can be searched. */
export const HOTEL_MAX_DAYS_AHEAD = 365;

export const BOARD_TYPES = ['ROOM_ONLY', 'BED_AND_BREAKFAST', 'HALF_BOARD', 'FULL_BOARD', 'ALL_INCLUSIVE'] as const;
export type BoardType = (typeof BOARD_TYPES)[number];
export const BOARD_LABELS: Record<BoardType, string> = {
  ROOM_ONLY: 'Room only',
  BED_AND_BREAKFAST: 'Breakfast included',
  HALF_BOARD: 'Breakfast and dinner',
  FULL_BOARD: 'All meals',
  ALL_INCLUSIVE: 'All inclusive',
};

export interface HotelRoomRequest {
  adults: number;
  /** One age per child, on the check-in date. */
  childAges: number[];
}

export interface HotelSearchRequest {
  /** A destination code from `GET /hotels/destinations`. */
  destination: string;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomRequest[];
}

export interface HotelDestination {
  code: string;
  name: string;
  /** ISO country code. */
  country: string;
  countryName: string;
  hotels: number;
}

/** A hotel in the results list: the cheapest rate for the whole stay, every room. */
export interface HotelSummaryView {
  hotelId: string;
  supplier: string;
  /** Test supplier: nothing real is booked. */
  testInventory: boolean;
  name: string;
  stars: number;
  /** Neighbourhood or area, e.g. "Thamel". */
  area: string | null;
  city: string;
  country: string;
  photo: string | null;
  amenities: string[];
  /** Out of 10, when the supplier has reviews. */
  guestRating: number | null;
  /** NPR, the whole stay, every room. */
  priceFrom: number;
  priceFromBoard: BoardType;
  /** Some rate can be cancelled free of charge. */
  freeCancellation: boolean;
  boards: BoardType[];
  /** Portal (B2B) only, on the cheapest rate. */
  agencyCommission?: number;
}

export interface HotelSearchResponse {
  query: HotelSearchRequest;
  nights: number;
  destination: HotelDestination | null;
  hotels: HotelSummaryView[];
  providerErrors: { provider: string; code: string; message: string }[];
}

export interface HotelPhoto {
  url: string;
  caption: string | null;
}

export interface HotelDetailsView {
  hotelId: string;
  supplier: string;
  testInventory: boolean;
  name: string;
  stars: number;
  description: string;
  address: string;
  area: string | null;
  city: string;
  country: string;
  phone: string | null;
  location: { lat: number; lng: number } | null;
  photos: HotelPhoto[];
  amenities: string[];
  guestRating: number | null;
  /** Local time, "14:00". */
  checkInFrom: string;
  checkOutUntil: string;
  /** House rules the supplier gives (age limits, ID at check-in, pets…). */
  policies: string[];
}

/**
 * When cancelling costs what, in rupees at the booking's rate (an estimate: the supplier's own figure in its currency
 * decides at the time). Free cancellation until `freeUntil`; from each charge's `from`, that amount is kept.
 */
export interface HotelCancellationPolicy {
  refundable: boolean;
  /** Cancel before then for nothing (null = never free). */
  freeUntil: string | null;
  charges: { from: string; amount: number }[];
  /** The policy in words, as shown before booking. */
  summary: string[];
}

export interface HotelRateView {
  offerId: string;
  roomName: string;
  /** "1 double bed", "2 single beds". */
  beds: string | null;
  board: BoardType;
  boardLabel: string;
  refundable: boolean;
  cancellation: HotelCancellationPolicy;
  /** NPR, the whole stay, every room. */
  price: number;
  /** NPR, every room, per night (average). */
  pricePerNight: number;
  breakdown: FareBreakdown[];
  /** Rooms left at this rate, when the supplier says. */
  roomsLeft: number | null;
  /** Taxes the hotel collects at check-in (city tax), in its currency; not part of the price. */
  payAtHotel: { amount: number; currency: string } | null;
  /** Portal (B2B) only. */
  agencyCommission?: number;
  agencyMarkup?: number;
  customerPrice?: number;
  /** The price is guaranteed until then; check it again after. */
  expiresAt: string;
}

export interface HotelRatesResponse {
  hotel: HotelDetailsView;
  query: HotelSearchRequest;
  nights: number;
  rates: HotelRateView[];
}

/** The rate check before booking: the rate as it stands now. */
export interface HotelRateCheck {
  hotel: HotelDetailsView;
  query: HotelSearchRequest;
  nights: number;
  rate: HotelRateView;
  priceChanged: boolean;
  previousPrice: number;
}

/** The lead guest of each room, as the hotel will look for them at check-in. */
export interface HotelGuestInput {
  title: string;
  firstName: string;
  lastName: string;
}

/** Hotel details on a booking. */
export interface HotelBookingDetails {
  supplier: string;
  testInventory: boolean;
  hotelId: string;
  hotelName: string;
  stars: number;
  address: string;
  city: string;
  country: string;
  phone: string | null;
  photo: string | null;
  checkIn: string;
  checkOut: string;
  nights: number;
  checkInFrom: string;
  checkOutUntil: string;
  roomName: string;
  beds: string | null;
  board: BoardType;
  boardLabel: string;
  rooms: { adults: number; childAges: number[]; leadGuest: string }[];
  cancellation: HotelCancellationPolicy;
  payAtHotel: { amount: number; currency: string } | null;
  specialRequests: string | null;
  /** The supplier's booking reference and the hotel's own confirmation number, once confirmed. */
  supplierReference: string | null;
  hotelConfirmation: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
}

/** Nights between check-in and check-out (YYYY-MM-DD). */
export function hotelNights(checkIn: string, checkOut: string): number {
  return Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000);
}

/** "2 rooms · 3 adults, 1 child". */
export function roomsLabel(rooms: HotelRoomRequest[]): string {
  const adults = rooms.reduce((n, r) => n + r.adults, 0);
  const children = rooms.reduce((n, r) => n + r.childAges.length, 0);
  return `${rooms.length} room${rooms.length === 1 ? '' : 's'} · ${adults} adult${adults === 1 ? '' : 's'}${children ? `, ${children} child${children === 1 ? '' : 'ren'}` : ''}`;
}
