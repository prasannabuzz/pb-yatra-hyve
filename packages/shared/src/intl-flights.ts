/**
 * International flights (6.3). Supplier-neutral shapes for an offer-and-order flight supplier (a GDS or an
 * aggregator): whole-itinerary offers with connections, fare rules and baggage, a price check before booking, an
 * order with passport details, ticketing, void and cancellation. Prices are in the supplier's currency and sold in
 * rupees at Finance's rate (6.1). Domestic routes stay with the domestic airlines.
 */
import type { FareBreakdown } from './types';

export const CABIN_CLASSES = ['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST'] as const;
export type CabinClass = (typeof CABIN_CLASSES)[number];
export const CABIN_LABELS: Record<CabinClass, string> = {
  ECONOMY: 'Economy',
  PREMIUM_ECONOMY: 'Premium economy',
  BUSINESS: 'Business',
  FIRST: 'First',
};

/** Most travellers in one international booking (adults and children together), as most airlines allow. */
export const MAX_INTL_PASSENGERS = 9;
/** Days ahead an international flight can be searched. */
export const INTL_MAX_DAYS_AHEAD = 330;

export interface IntlSearchRequest {
  origin: string;
  destination: string;
  departureDate: string;
  /** Set for a return trip. */
  returnDate?: string | null;
  adults: number;
  children: number;
  cabin: CabinClass;
}

export interface IntlSegmentView {
  /** Airline code and name that sell the flight (the flight number's prefix). */
  marketingCarrier: string;
  marketingCarrierName: string;
  /** Who flies it, when another airline does (codeshare). */
  operatingCarrierName: string | null;
  flightNumber: string;
  origin: string;
  originName: string | null;
  destination: string;
  destinationName: string | null;
  /** Local date and time at each airport. */
  departureDate: string;
  departureTime: string;
  arrivalDate: string;
  arrivalTime: string;
  durationMinutes: number;
  aircraft: string | null;
  cabin: CabinClass;
  fareBasis: string | null;
}

/** One direction of the trip (outbound, or the return), with its flights and the connections between them. */
export interface IntlSliceView {
  origin: string;
  destination: string;
  departureDate: string;
  /** Door to door, connections included. */
  durationMinutes: number;
  stops: number;
  segments: IntlSegmentView[];
  /** Time on the ground between flights, in order. */
  layovers: { airport: string; minutes: number; changeOfAirport: boolean }[];
}

export interface IntlBaggage {
  /** Per adult, as the airline states it ("7 kg", "1 piece"). null = none included. */
  cabin: string | null;
  checked: string | null;
}

/**
 * What the fare rules allow, in rupees at the quoting rate (an estimate: the airline's own figure in its currency
 * decides at the time).
 */
export interface IntlFareConditions {
  refundable: boolean;
  /** Per booking, when refundable before departure. */
  refundPenalty: number | null;
  changeable: boolean;
  changePenalty: number | null;
  /** Hours after ticketing during which a ticket can be voided at no charge (0 = no void). */
  voidHours: number;
  /** The rules in words, as shown before booking. */
  summary: string[];
}

export interface IntlOfferView {
  offerId: string;
  supplier: string;
  /** Test supplier: tickets can't be used. */
  testInventory: boolean;
  /** The airline that issues the ticket. */
  validatingCarrier: string;
  validatingCarrierName: string;
  fareBrand: string;
  cabin: CabinClass;
  slices: IntlSliceView[];
  baggage: IntlBaggage;
  conditions: IntlFareConditions;
  /** Seats left at this price, when the supplier says. */
  seatsLeft: number | null;
  /** All travellers, in rupees. */
  price: number;
  pricePerAdult: number;
  breakdown: FareBreakdown[];
  /** Portal (B2B) only. */
  agencyCommission?: number;
  agencyMarkup?: number;
  customerPrice?: number;
  /** The price is guaranteed until then; check it again after. */
  expiresAt: string;
}

export interface IntlSearchResponse {
  searchId: string;
  query: IntlSearchRequest;
  offers: IntlOfferView[];
  warnings: string[];
  providerErrors: { provider: string; code: string; message: string }[];
}

/** The price check before booking: the offer as it stands now. */
export interface IntlPriceCheck {
  offer: IntlOfferView;
  priceChanged: boolean;
  previousPrice: number;
}

/** International flight details on a booking. */
export interface IntlFlightDetails {
  supplier: string;
  testInventory: boolean;
  validatingCarrierName: string;
  fareBrand: string;
  cabin: CabinClass;
  slices: IntlSliceView[];
  baggage: IntlBaggage;
  conditions: IntlFareConditions;
  /** The supplier's order, once created (held or ticketed). */
  supplierOrderId: string | null;
  /** Pay by then or the airline releases the seats. */
  paymentDeadline: string | null;
  ticketedAt: string | null;
  /** A ticket can be voided without charge until then. */
  voidUntil: string | null;
}

/** Days between two YYYY-MM-DD dates. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
