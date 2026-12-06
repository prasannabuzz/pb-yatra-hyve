/**
 * Travel insurance (6.6). An insurer quotes plans for a trip (where, when, the travellers' ages); the customer picks a
 * plan and optional covers, gives the travellers' details and pays; the insurer then issues the policy. A policy can
 * be cancelled for a full premium refund during the free-look period (before the trip starts). Insurance is sold on
 * its own and as an add-on to an international flight or a tour, prefilled from that booking.
 *
 * The product is switched off by default (Operations → Products) until YatraHyve is authorised to sell insurance.
 */
import type { FareBreakdown } from './types';

/** Where the policy covers: the insurer decides the zone from the countries visited. */
export const INSURANCE_ZONES = ['NEPAL', 'ASIA', 'WORLDWIDE_EXCL_US', 'WORLDWIDE'] as const;
export type InsuranceZone = (typeof INSURANCE_ZONES)[number];
export const INSURANCE_ZONE_LABELS: Record<InsuranceZone, string> = {
  NEPAL: 'Within Nepal',
  ASIA: 'Asia',
  WORLDWIDE_EXCL_US: 'Worldwide (excluding USA and Canada)',
  WORLDWIDE: 'Worldwide (including USA and Canada)',
};

export const INSURANCE_TIERS = ['ESSENTIAL', 'STANDARD', 'PREMIUM'] as const;
export type InsuranceTier = (typeof INSURANCE_TIERS)[number];

/** What a plan can cover. A plan lists each with a limit, or null when not covered. */
export const INSURANCE_COVERS = [
  'MEDICAL',
  'EVACUATION',
  'TRIP_CANCELLATION',
  'TRIP_INTERRUPTION',
  'BAGGAGE_LOSS',
  'BAGGAGE_DELAY',
  'FLIGHT_DELAY',
  'PASSPORT_LOSS',
  'PERSONAL_ACCIDENT',
  'PERSONAL_LIABILITY',
] as const;
export type InsuranceCoverCode = (typeof INSURANCE_COVERS)[number];
export const INSURANCE_COVER_LABELS: Record<InsuranceCoverCode, string> = {
  MEDICAL: 'Emergency medical expenses',
  EVACUATION: 'Medical evacuation and repatriation',
  TRIP_CANCELLATION: 'Trip cancellation',
  TRIP_INTERRUPTION: 'Trip interruption',
  BAGGAGE_LOSS: 'Lost or damaged baggage',
  BAGGAGE_DELAY: 'Delayed baggage',
  FLIGHT_DELAY: 'Flight delay',
  PASSPORT_LOSS: 'Lost passport',
  PERSONAL_ACCIDENT: 'Personal accident',
  PERSONAL_LIABILITY: 'Personal liability',
};

/** Travellers per policy. */
export const MAX_INSURED_TRAVELLERS = 9;
/** The longest trip a single-trip policy covers, in days (both dates counted). */
export const INSURANCE_MAX_TRIP_DAYS = 180;
/** A policy can start up to this many days ahead. */
export const INSURANCE_MAX_DAYS_AHEAD = 365;
/** Oldest age any plan quotes for (plans may stop earlier). */
export const INSURANCE_MAX_AGE = 85;
/** Countries visited on one policy. */
export const INSURANCE_MAX_COUNTRIES = 5;

/** Days covered, both dates included. */
export function insuranceDays(startDate: string, endDate: string): number {
  return Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Age in whole years on `onDate` (YYYY-MM-DD). */
export function ageOn(dateOfBirth: string, onDate: string): number {
  const [by, bm, bd] = dateOfBirth.split('-').map(Number);
  const [y, m, d] = onDate.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

export interface InsuranceQuoteRequest {
  /** ISO country codes visited (NP alone = a policy within Nepal). */
  countries: string[];
  startDate: string;
  endDate: string;
  /** Each traveller's age on the start date, in the order they'll be named. */
  ages: number[];
}

export interface InsuranceCoverView {
  code: InsuranceCoverCode;
  label: string;
  /** null = not covered. */
  limit: number | null;
  currency: string;
  note: string | null;
}

/** An optional cover the customer can add. `price` is for every traveller, in rupees, on top of the plan. */
export interface InsuranceOptionView {
  code: string;
  label: string;
  description: string;
  price: number;
}

export interface InsurancePlanView {
  offerId: string;
  supplier: string;
  /** Test insurer: the policy is not real. */
  testInventory: boolean;
  insurerName: string;
  planCode: string;
  name: string;
  tier: InsuranceTier;
  summary: string;
  covers: InsuranceCoverView[];
  /** What the traveller pays first on each claim. */
  excess: { amount: number; currency: string } | null;
  options: InsuranceOptionView[];
  /** Every traveller, in rupees, without options. */
  price: number;
  breakdown: FareBreakdown[];
  /** Days after issue during which the policy can be cancelled for a full premium refund (before the trip starts). */
  freeLookDays: number;
  /** The insurer's policy wording, when published. */
  wordingUrl: string | null;
  /** Portal (B2B) only. */
  agencyCommission?: number;
  expiresAt: string;
}

export interface InsuranceQuoteResponse {
  query: InsuranceQuoteRequest;
  zone: InsuranceZone;
  zoneLabel: string;
  days: number;
  countries: { code: string; name: string }[];
  plans: InsurancePlanView[];
  /** Plans the insurer couldn't offer for these travellers (an age limit). */
  notOffered: { planName: string; reason: string }[];
  providerErrors: { provider: string; code: string; message: string }[];
}

/** The price of a plan with the chosen options (what the booking will charge). */
export interface InsurancePriceView {
  offerId: string;
  options: string[];
  price: number;
  breakdown: FareBreakdown[];
  agencyCommission?: number;
}

/** A trip to insure, prefilled from an international flight or tour booking (the add-on). */
export interface InsuranceTripPrefill {
  reference: string;
  productType: 'FLIGHT' | 'TOUR';
  label: string;
  countries: string[];
  startDate: string;
  endDate: string;
  travellers: { title: string; firstName: string; lastName: string; dateOfBirth: string | null; age: number | null }[];
  /** Policies already bought for this trip (live ones). */
  existingPolicies: string[];
}

export interface InsuranceTravellerView {
  name: string;
  dateOfBirth: string;
  age: number;
  /** Last four characters of the passport, when given. */
  passportLast4: string | null;
}

export interface InsuranceBookingDetails {
  supplier: string;
  testInventory: boolean;
  insurerName: string;
  planCode: string;
  planName: string;
  tier: InsuranceTier;
  zone: InsuranceZone;
  zoneLabel: string;
  countries: { code: string; name: string }[];
  startDate: string;
  endDate: string;
  days: number;
  travellers: InsuranceTravellerView[];
  covers: InsuranceCoverView[];
  excess: { amount: number; currency: string } | null;
  options: { code: string; label: string }[];
  freeLookDays: number;
  /** The last day the policy can be cancelled for a full premium refund (null until issued). */
  freeLookUntil: string | null;
  /** Cancellation terms in words. */
  cancellation: string[];
  wordingUrl: string | null;
  policyNumber: string | null;
  /** The insurer's own certificate, when it publishes one. */
  certificateUrl: string | null;
  issuedAt: string | null;
  cancelledAt: string | null;
  /** The flight or tour this policy was bought for. */
  linkedBooking: { reference: string; productType: string; label: string } | null;
}

/** The last day of the free-look period: `days` after issue, and never on or after the start date. */
export function freeLookUntil(issuedOn: string, startDate: string, days: number): string | null {
  if (days <= 0) return null;
  const end = new Date(Date.parse(`${issuedOn}T00:00:00Z`) + (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const dayBeforeStart = new Date(Date.parse(`${startDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const until = end < dayBeforeStart ? end : dayBeforeStart;
  return until < issuedOn ? null : until;
}

/** The cancellation terms in words. */
export function insuranceCancellationTerms(freeLookDays: number, until: string | null): string[] {
  const out: string[] = [];
  if (freeLookDays > 0) {
    out.push(
      until
        ? `Free-look period: cancel until ${until} (and before the trip starts) for a full refund of the premium.`
        : `Free-look period: cancel within ${freeLookDays} days of issue, before the trip starts, for a full refund of the premium.`,
    );
    out.push('After that, or once the trip has started, the policy cannot be cancelled.');
  } else out.push('This policy cannot be cancelled once issued.');
  out.push('Our service fee is not refunded.');
  return out;
}
