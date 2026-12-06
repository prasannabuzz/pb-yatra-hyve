/**
 * Vehicle rentals (6.7). A vehicle always comes with its driver: self-drive can be added later (docs/rentals.md).
 *
 * Two kinds of trip:
 * - TRANSFER: one way from a pickup place to a drop-off place at a date and time (an airport pickup, Kathmandu to
 *   Pokhara);
 * - HIRE: a vehicle and driver by the day, from a pickup date and time to an end date, ending where it started or
 *   elsewhere.
 *
 * Partners' vehicles come either through a supplier's API or, for partners without one, from their fleets managed in
 * Operations. The price shown includes the vehicle, the driver, fuel and the driver's food and lodging on overnight
 * trips; what is paid on the spot (parking, entry permits, extra kilometres on a hire) is listed with the offer.
 */
import type { FareBreakdown } from './types';

export const RENTAL_KINDS = ['TRANSFER', 'HIRE'] as const;
export type RentalKind = (typeof RENTAL_KINDS)[number];
export const RENTAL_KIND_LABELS: Record<RentalKind, string> = { TRANSFER: 'One-way transfer', HIRE: 'Car with driver by the day' };

export const RENTAL_CATEGORIES = ['SEDAN', 'SUV', 'VAN', 'MINIBUS'] as const;
export type RentalCategory = (typeof RENTAL_CATEGORIES)[number];
export const RENTAL_CATEGORY_LABELS: Record<RentalCategory, string> = { SEDAN: 'Car', SUV: 'SUV or jeep', VAN: 'Van', MINIBUS: 'Minibus' };
/** Typical passengers and bags per category (a partner can set its own). */
export const RENTAL_CATEGORY_DEFAULTS: Record<RentalCategory, { seats: number; bags: number; vehicle: string }> = {
  SEDAN: { seats: 3, bags: 2, vehicle: 'Toyota Corolla or similar' },
  SUV: { seats: 6, bags: 4, vehicle: 'Mahindra Scorpio or similar' },
  VAN: { seats: 10, bags: 8, vehicle: 'Toyota Hiace or similar' },
  MINIBUS: { seats: 20, bags: 15, vehicle: 'Toyota Coaster or similar' },
};

/** Where vehicles pick up and drop off. `city` groups an airport with its city (a ride within it is local). */
export interface RentalPlace {
  code: string;
  name: string;
  kind: 'CITY' | 'AIRPORT';
  city: string;
  lat: number;
  lng: number;
}
export const RENTAL_PLACES: readonly RentalPlace[] = [
  { code: 'KTM-CITY', name: 'Kathmandu', kind: 'CITY', city: 'Kathmandu', lat: 27.7172, lng: 85.324 },
  { code: 'KTM-AIRPORT', name: 'Tribhuvan International Airport (KTM)', kind: 'AIRPORT', city: 'Kathmandu', lat: 27.6966, lng: 85.3591 },
  { code: 'BHAKTAPUR', name: 'Bhaktapur', kind: 'CITY', city: 'Bhaktapur', lat: 27.671, lng: 85.4298 },
  { code: 'NAGARKOT', name: 'Nagarkot', kind: 'CITY', city: 'Nagarkot', lat: 27.7154, lng: 85.5207 },
  { code: 'DHULIKHEL', name: 'Dhulikhel', kind: 'CITY', city: 'Dhulikhel', lat: 27.6253, lng: 85.5561 },
  { code: 'BANDIPUR', name: 'Bandipur', kind: 'CITY', city: 'Bandipur', lat: 27.9367, lng: 84.4064 },
  { code: 'PKR-CITY', name: 'Pokhara', kind: 'CITY', city: 'Pokhara', lat: 28.2096, lng: 83.9856 },
  { code: 'PKR-AIRPORT', name: 'Pokhara International Airport (PKR)', kind: 'AIRPORT', city: 'Pokhara', lat: 28.1997, lng: 84.0119 },
  { code: 'CHITWAN', name: 'Chitwan (Sauraha)', kind: 'CITY', city: 'Chitwan', lat: 27.5776, lng: 84.496 },
  { code: 'LUMBINI', name: 'Lumbini', kind: 'CITY', city: 'Lumbini', lat: 27.484, lng: 83.276 },
  { code: 'BWA-AIRPORT', name: 'Gautam Buddha International Airport (BWA)', kind: 'AIRPORT', city: 'Bhairahawa', lat: 27.5057, lng: 83.4163 },
];
export const rentalPlace = (code: string): RentalPlace | undefined => RENTAL_PLACES.find((p) => p.code === code);

/** Road distances where the straight line misleads (the road to Chitwan goes round by Mugling). */
const ROAD_KM: Record<string, number> = {
  'CHITWAN|KTM-CITY': 160,
  'CHITWAN|KTM-AIRPORT': 160,
  'CHITWAN|PKR-CITY': 150,
  'CHITWAN|PKR-AIRPORT': 150,
};

/**
 * The estimated road distance in km between two places: the straight line × 1.45 (hill roads), rounded to 5 km, with
 * known exceptions. Within one city it is a local ride (10 km). Partners agree to price transfers on this estimate.
 */
export function rentalDistanceKm(from: string, to: string): number {
  const a = rentalPlace(from);
  const b = rentalPlace(to);
  if (!a || !b) return 0;
  if (a.city === b.city) return 10;
  const known = ROAD_KM[[a.code, b.code].sort().join('|')];
  if (known) return known;
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(h));
  return Math.max(10, Math.round((km * 1.45) / 5) * 5);
}

/** Days hired, both dates counted. */
export function rentalDays(startDate: string, endDate: string): number {
  return Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
}

export const RENTAL_MAX_HIRE_DAYS = 30;
export const RENTAL_MAX_DAYS_AHEAD = 365;
export const RENTAL_MAX_PASSENGERS = 25;
export const RENTAL_MAX_BAGS = 30;

export interface RentalSearchRequest {
  kind: RentalKind;
  pickup: string;
  dropoff: string;
  /** Nepal local date and time. */
  pickupDate: string;
  pickupTime: string;
  /** HIRE: the last day (on or after the pickup date). TRANSFER: the pickup date. */
  endDate: string;
  passengers: number;
  bags: number;
}

/** When cancelling costs what, in rupees, and in words. Our service fee is never refunded. */
export interface RentalCancellationPolicy {
  /** Free until then (ISO), or null when no longer free. */
  freeUntil: string | null;
  charges: { from: string; amount: number }[];
  summary: string[];
}

export interface RentalDriverTerms {
  /** Driving hours a day on a hire (the driver rests at night). */
  hoursPerDay: number;
  /** The driver's food and lodging on overnight trips is in the price. */
  overnightIncluded: boolean;
  note: string | null;
}

export interface RentalOfferView {
  offerId: string;
  supplier: string;
  /** From the test supplier: not a real booking. */
  testInventory: boolean;
  /** A sample partner (own fleet, outside production): not a real vehicle. */
  sample: boolean;
  partnerName: string;
  category: RentalCategory;
  categoryLabel: string;
  vehicle: string;
  seats: number;
  bags: number;
  airCon: boolean;
  features: string[];
  inclusions: string[];
  /** Paid on the spot, or not covered. */
  exclusions: string[];
  driver: RentalDriverTerms;
  /** Hire: kilometres a day in the price, and the rate for more (paid to the driver). */
  kmPerDay: number | null;
  extraKmRate: number | null;
  /** The whole trip, in rupees. */
  price: number;
  /** Hire: the price a day. */
  pricePerDay: number | null;
  breakdown: FareBreakdown[];
  cancellation: RentalCancellationPolicy;
  /** Portal (B2B) only. */
  agencyCommission?: number;
  agencyMarkup?: number;
  customerPrice?: number;
  expiresAt: string;
}

export interface RentalTripView {
  kind: RentalKind;
  kindLabel: string;
  pickup: { code: string; name: string };
  dropoff: { code: string; name: string };
  pickupDate: string;
  pickupTime: string;
  endDate: string;
  days: number;
  /** Estimated road distance pickup → drop-off. */
  distanceKm: number;
  passengers: number;
  bags: number;
}

export interface RentalSearchResponse {
  query: RentalSearchRequest;
  trip: RentalTripView;
  offers: RentalOfferView[];
  providerErrors: { provider: string; code: string; message: string }[];
}

export interface RentalDriverView {
  name: string | null;
  phone: string | null;
  vehicleNumber: string | null;
}

export interface RentalBookingDetails {
  supplier: string;
  testInventory: boolean;
  sample: boolean;
  partnerName: string;
  partnerPhone: string | null;
  trip: RentalTripView;
  category: RentalCategory;
  categoryLabel: string;
  vehicle: string;
  seats: number;
  bags: number;
  airCon: boolean;
  inclusions: string[];
  exclusions: string[];
  driverTerms: RentalDriverTerms;
  kmPerDay: number | null;
  extraKmRate: number | null;
  leadTraveller: string;
  pickupAddress: string;
  dropoffAddress: string | null;
  flightNumber: string | null;
  notes: string | null;
  cancellation: RentalCancellationPolicy;
  supplierReference: string | null;
  confirmation: string | null;
  /** Assigned by the partner, shared before pickup. */
  driver: RentalDriverView | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
}

// ---------------------------------------------------------------- Operations: partners and their fleets

export const RENTAL_PARTNER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type RentalPartnerStatus = (typeof RENTAL_PARTNER_STATUSES)[number];

export interface RentalFleetInput {
  category: RentalCategory;
  vehicle: string;
  seats: number;
  bags: number;
  airCon: boolean;
  /** Vehicles of this kind the partner can send on one day. */
  vehicles: number;
  /** Hire: price a day, with `kmPerDay` included; more is paid to the driver at `extraKmRate`. */
  dayRate: number;
  kmPerDay: number;
  extraKmRate: number;
  /** Transfers: price a km on the estimated distance, never below the minimum fare. Also the empty return on a one-way hire. */
  perKmRate: number;
  minTransferFare: number;
  /** The driver's food and lodging a night on a hire. */
  nightAllowance: number;
  active: boolean;
}

export interface RentalPartnerInput {
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  /** Places it picks up from. */
  places: string[];
  driverHoursPerDay: number;
  driverNote: string | null;
  inclusions: string[];
  exclusions: string[];
  /** Free cancellation until this many hours before pickup; after that the partner keeps `cancelChargePercent`. */
  cancelFreeHours: number;
  cancelChargePercent: number;
}

export interface RentalFleetAdmin extends RentalFleetInput {
  id: string;
  /** Upcoming confirmed bookings. */
  upcoming: number;
}

export interface RentalPartnerAdmin extends RentalPartnerInput {
  id: string;
  status: RentalPartnerStatus;
  sample: boolean;
  fleet: RentalFleetAdmin[];
  upcomingBookings: number;
  updatedAt: string;
}

export interface RentalManifestRow {
  reference: string;
  partnerName: string;
  vehicle: string;
  pickupAddress: string;
  flightNumber: string | null;
  sample: boolean;
  testInventory: boolean;
  status: string;
  statusLabel: string;
  category: RentalCategory;
  kind: RentalKind;
  pickupDate: string;
  pickupTime: string;
  endDate: string;
  pickup: string;
  dropoff: string;
  leadTraveller: string;
  phone: string;
  passengers: number;
  driver: RentalDriverView | null;
}

/** Cancellation terms in words for a partner's fleet (Nepal time). */
export function rentalTermsSummary(freeHours: number, chargePercent: number): string[] {
  const out: string[] = [];
  if (freeHours > 0) out.push(`Free cancellation until ${freeHours} hours before pickup.`);
  if (chargePercent > 0) out.push(freeHours > 0 ? `After that, the partner keeps ${chargePercent}% of the rental.` : `Cancelling costs ${chargePercent}% of the rental.`);
  out.push('No cancellation once the pickup time has passed; a no-show is charged in full.');
  out.push('Our service fee is not refunded.');
  return out;
}
