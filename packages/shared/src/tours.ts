/**
 * Tours and activities (6.5): YatraHyve's own inventory and partner operators' packages, managed in Operations.
 * A package (tour, trek, adventure, local experience) has an itinerary, inclusions and departures; each departure
 * has a date, a capacity and prices in rupees (adult, child, and a group price per adult from a group size). Places
 * are held while the customer pays and confirmed straight after payment while the departure has room.
 */

export const TOUR_CATEGORIES = ['TOUR', 'TREK', 'ADVENTURE', 'EXPERIENCE'] as const;
export type TourCategory = (typeof TOUR_CATEGORIES)[number];
export const TOUR_CATEGORY_LABELS: Record<TourCategory, string> = {
  TOUR: 'Tour',
  TREK: 'Trek',
  ADVENTURE: 'Adventure',
  EXPERIENCE: 'Local experience',
};

export const TOUR_DIFFICULTIES = ['EASY', 'MODERATE', 'CHALLENGING', 'STRENUOUS'] as const;
export type TourDifficulty = (typeof TOUR_DIFFICULTIES)[number];
export const TOUR_DIFFICULTY_LABELS: Record<TourDifficulty, string> = {
  EASY: 'Easy',
  MODERATE: 'Moderate',
  CHALLENGING: 'Challenging',
  STRENUOUS: 'Strenuous',
};

export const TOUR_PACKAGE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type TourPackageStatus = (typeof TOUR_PACKAGE_STATUSES)[number];
export const TOUR_PACKAGE_STATUS_LABELS: Record<TourPackageStatus, string> = { DRAFT: 'Draft', PUBLISHED: 'On sale', ARCHIVED: 'Archived' };

export const TOUR_DEPARTURE_STATUSES = ['OPEN', 'CLOSED', 'CANCELLED'] as const;
export type TourDepartureStatus = (typeof TOUR_DEPARTURE_STATUSES)[number];
export const TOUR_DEPARTURE_STATUS_LABELS: Record<TourDepartureStatus, string> = { OPEN: 'Open', CLOSED: 'Closed to bookings', CANCELLED: 'Cancelled' };

/** Who runs a package: YatraHyve itself or a partner operator (its name is on the voucher). */
export const TOUR_OPERATOR_KINDS = ['OWN', 'PARTNER'] as const;
export type TourOperatorKind = (typeof TOUR_OPERATOR_KINDS)[number];

/** Travellers per booking. */
export const MAX_TOUR_TRAVELLERS = 12;
/** A child is under this age on the departure date (child price); younger than the package's minimum age can't join. */
export const TOUR_CHILD_UNDER_AGE = 12;
/** Departures can be sold up to this many days ahead. */
export const TOUR_MAX_DAYS_AHEAD = 548;

export interface TourItineraryDay {
  day: number;
  title: string;
  description: string;
  /** Where the night is spent (treks and multi-day tours). */
  overnight?: string | null;
  /** "Breakfast, lunch" etc. */
  meals?: string | null;
}

/** Free cancellation until `freeDays` before the departure date; after that `chargePercent` of the tour price. */
export interface TourCancellationTerms {
  freeDays: number;
  chargePercent: number;
}

/** The terms in words (Nepal dates). Our service fee is never refunded, as for every product. */
export function tourCancellationSummary(t: TourCancellationTerms, departureDate?: string): string[] {
  const out: string[] = [];
  const until = departureDate ? addDays(departureDate, -t.freeDays) : null;
  if (t.freeDays > 0) out.push(`Free cancellation until ${t.freeDays} day${t.freeDays === 1 ? '' : 's'} before departure${until ? ` (by the end of ${until})` : ''}.`);
  if (t.chargePercent >= 100) out.push(t.freeDays > 0 ? 'After that, nothing is refunded.' : 'Non-refundable: nothing is refunded if you cancel.');
  else if (t.chargePercent > 0) out.push(`${t.freeDays > 0 ? 'After that' : 'If you cancel'}, the operator keeps ${t.chargePercent}% of the tour price.`);
  else if (t.freeDays === 0) out.push('Free cancellation until the day before departure.');
  out.push('No cancellations on or after the departure date; no-shows are not refunded.');
  out.push('Our service fee is not refunded.');
  return out;
}

/** YYYY-MM-DD plus whole days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "3 days" / "4 hours". */
export function tourDurationLabel(p: { durationDays: number; durationHours: number | null }): string {
  if (p.durationHours) return `${p.durationHours} hour${p.durationHours === 1 ? '' : 's'}`;
  return `${p.durationDays} day${p.durationDays === 1 ? '' : 's'}`;
}

/** Marketing content from the CMS (`tour` entries, linked by package code). */
export interface TourContent {
  description: string | null;
  body: string | null;
  highlights: string[];
  image: { url: string; srcset: string; alt: string } | null;
  gallery: { url: string; srcset: string; alt: string; caption: string }[];
  featured: boolean;
  seo: { title: string; description: string } | null;
}

/** A package in lists and on the homepage. Prices are what the customer (or agency) pays per adult. */
export interface TourCard {
  code: string;
  slug: string;
  title: string;
  category: TourCategory;
  categoryLabel: string;
  destination: string;
  region: string | null;
  durationLabel: string;
  durationDays: number;
  difficulty: TourDifficulty | null;
  summary: string;
  operatorName: string;
  image: TourContent['image'];
  featured: boolean;
  /** The lowest adult price over the open departures, or null when none is open. */
  fromPrice: number | null;
  nextDeparture: string | null;
  departures: number;
  /** A sample package (test inventory outside production): not a real trip. */
  sample: boolean;
  /** B2B: the agency's commission on the from-price. */
  agencyCommissionFrom?: number;
}

export interface TourDepartureView {
  id: string;
  date: string;
  startTime: string;
  endDate: string;
  placesLeft: number;
  capacity: number;
  status: TourDepartureStatus;
  /** Bookable now (open, in the future, with places). */
  bookable: boolean;
  adultPrice: number;
  childPrice: number | null;
  groupMinSize: number | null;
  groupAdultPrice: number | null;
  /** B2B: commission per adult at the adult price. */
  agencyCommissionPerAdult?: number;
}

export interface TourPackageView extends TourCard {
  operatorKind: TourOperatorKind;
  meetingPoint: string;
  startTime: string;
  minAge: number;
  maxTravellers: number;
  itinerary: TourItineraryDay[];
  inclusions: string[];
  exclusions: string[];
  guide: { available: boolean; price: number | null; note: string | null };
  cancellation: TourCancellationTerms & { summary: string[] };
  content: TourContent | null;
  departures: number;
  departureList: TourDepartureView[];
}

export interface TourQuoteRequest {
  departureId: string;
  adults: number;
  children: number;
  guide: boolean;
}

export interface TourQuote {
  departureId: string;
  adults: number;
  children: number;
  guide: boolean;
  /** Per traveller, as charged: the group price applies to every adult when the group is big enough. */
  adultPrice: number;
  childPrice: number | null;
  guidePrice: number | null;
  groupPriceApplied: boolean;
  total: number;
  placesLeft: number;
  breakdown: { label: string; count: number; unit: number; amount: number }[];
  agencyCommission?: number;
  agencyMarkup?: number;
  customerPrice?: number;
}

export interface TourTravellerInput {
  type: 'ADULT' | 'CHILD';
  title: string;
  firstName: string;
  lastName: string;
  /** Children: age on the departure date. */
  age?: number | null;
  nationality?: string;
}

/** Tour details on a booking. */
export interface TourBookingDetails {
  supplier: string;
  sample: boolean;
  packageCode: string;
  slug: string;
  title: string;
  category: TourCategory;
  categoryLabel: string;
  destination: string;
  operatorName: string;
  operatorPhone: string | null;
  meetingPoint: string;
  departureDate: string;
  startTime: string;
  endDate: string;
  durationLabel: string;
  adults: number;
  children: number;
  guide: boolean;
  travellers: { name: string; type: 'ADULT' | 'CHILD'; age: number | null }[];
  inclusions: string[];
  itinerary: TourItineraryDay[];
  cancellation: TourCancellationTerms & { summary: string[] };
  /** The place allocation's reference and when the places were confirmed. */
  allocationReference: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
}

// ---------------------------------------------------------------- Operations

export interface TourPackageInput {
  code: string;
  slug: string;
  title: string;
  category: TourCategory;
  destination: string;
  region: string | null;
  country: string;
  durationDays: number;
  durationHours: number | null;
  difficulty: TourDifficulty | null;
  summary: string;
  operatorKind: TourOperatorKind;
  operatorName: string;
  operatorPhone: string | null;
  operatorEmail: string | null;
  meetingPoint: string;
  startTime: string;
  minAge: number;
  maxTravellers: number;
  itinerary: TourItineraryDay[];
  inclusions: string[];
  exclusions: string[];
  guideAvailable: boolean;
  guidePrice: number | null;
  guideNote: string | null;
  cancelFreeDays: number;
  cancelChargePercent: number;
}

export interface TourPackageAdmin extends TourPackageInput {
  id: string;
  status: TourPackageStatus;
  sample: boolean;
  upcomingDepartures: number;
  hasContent: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TourDepartureInput {
  departureDate: string;
  startTime: string;
  capacity: number;
  adultPrice: number;
  childPrice: number | null;
  groupMinSize: number | null;
  groupAdultPrice: number | null;
  note: string | null;
}

export interface TourDepartureAdmin extends TourDepartureInput {
  id: string;
  packageId: string;
  status: TourDepartureStatus;
  confirmed: number;
  held: number;
  placesLeft: number;
  bookings: number;
}
