/**
 * What YatraHyve sells (6.1). An *offering* is what a customer or agency picks ("International flights"); several
 * offerings can share a product type (domestic and international flights are both FLIGHT bookings).
 *
 * An offering is available on a channel when it is built, Operations has it switched on for that channel, and an
 * enabled supplier can serve it. Step 6 milestones flip `built` as each product lands.
 */
import type { Channel, ProductType } from './booking-status';

export const OFFERINGS = [
  { code: 'FLIGHT_DOMESTIC', productType: 'FLIGHT', label: 'Domestic flights', built: true, milestone: null },
  { code: 'BUS', productType: 'BUS', label: 'Buses', built: true, milestone: null },
  { code: 'FLIGHT_INTERNATIONAL', productType: 'FLIGHT', label: 'International flights', built: true, milestone: null },
  { code: 'ESIM', productType: 'ESIM', label: 'Travel eSIM', built: true, milestone: null },
  { code: 'HOTEL', productType: 'HOTEL', label: 'Hotels', built: true, milestone: null },
  { code: 'TOUR', productType: 'TOUR', label: 'Tours and activities', built: true, milestone: null },
  { code: 'INSURANCE', productType: 'INSURANCE', label: 'Travel insurance',
    built: true,
    milestone: null,
    // Off until YatraHyve may sell insurance (an insurer's agency agreement or the regulator's permission).
    defaultOn: false,
    switchOnNote: 'Name the authorisation that allows YatraHyve to sell insurance (the insurer agency agreement or the regulator’s permission).',
  },
  { code: 'RENTAL', productType: 'RENTAL', label: 'Vehicle rentals', built: false, milestone: '6.7' },
] as const satisfies readonly {
  code: string;
  productType: ProductType;
  label: string;
  built: boolean;
  milestone: string | null;
  /** Switched on when Operations has never set it (default true). */
  defaultOn?: boolean;
  /** Switching it on needs a note saying this (why it may be sold). */
  switchOnNote?: string;
}[];

export type OfferingCode = (typeof OFFERINGS)[number]['code'];
export const OFFERING_CODES = OFFERINGS.map((o) => o.code) as OfferingCode[];
export const offeringOf = (code: OfferingCode) => OFFERINGS.find((o) => o.code === code)!;
/** Whether an offering is on before Operations sets its switch. */
export const offeringDefaultOn = (code: OfferingCode): boolean => {
  const o = offeringOf(code) as { defaultOn?: boolean };
  return o.defaultOn ?? true;
};
/** What a note must say to switch the offering on, when it needs one. */
export const offeringSwitchOnNote = (code: OfferingCode): string | null => (offeringOf(code) as { switchOnNote?: string }).switchOnNote ?? null;

/** Why an offering can't be sold on a channel right now (null = available). */
export type OfferingUnavailableReason = 'NOT_BUILT' | 'SWITCHED_OFF' | 'NO_SUPPLIER';
export const OFFERING_REASON_TEXT: Record<OfferingUnavailableReason, string> = {
  NOT_BUILT: 'Coming soon.',
  SWITCHED_OFF: 'Not offered at the moment.',
  NO_SUPPLIER: 'No supplier is connected yet.',
};

/** One offering on one channel, as the consumer site and the Business portal see it. */
export interface OfferingView {
  code: OfferingCode;
  productType: ProductType;
  label: string;
  available: boolean;
  reasonCode: OfferingUnavailableReason | null;
  reason: string | null;
}

/** Operations → Products: an offering with its switches and what each channel would show. */
export interface ProductSwitchView {
  code: OfferingCode;
  productType: ProductType;
  label: string;
  built: boolean;
  milestone: string | null;
  /** Switching it on needs a note saying this (null = no note needed). */
  switchOnNote: string | null;
  /** Switched on for the consumer site and the Business portal. */
  enabled: Record<Channel, boolean>;
  /** Enabled suppliers that can serve it, and whether any is test inventory. */
  suppliers: { code: string; name: string; mode: string }[];
  /** What each channel shows now. */
  status: Record<Channel, { available: boolean; reason: OfferingUnavailableReason | null }>;
  note: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

// ---------------------------------------------------------------- travel documents

/**
 * A traveller's passport (6.1), for international flights, hotels abroad, insurance and eSIM where a supplier asks
 * for it. The number is stored encrypted on the booking; only the last four characters are ever shown.
 */
export interface TravelDocumentView {
  type: 'PASSPORT';
  last4: string;
  country: string;
  expiry: string;
}

/**
 * Whether a passport is valid for a trip: not expired on the last travel date and, for countries that ask for it,
 * valid for `months` beyond it (six is the common rule). Dates are YYYY-MM-DD. Returns a message, or null if fine.
 */
export function passportProblem(expiry: string, lastTravelDate: string, months = 6): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !/^\d{4}-\d{2}-\d{2}$/.test(lastTravelDate)) return 'Use dates in the form YYYY-MM-DD';
  if (expiry <= lastTravelDate) return 'The passport expires before the end of the trip';
  if (months > 0) {
    const [y, m, d] = lastTravelDate.split('-').map(Number);
    const limit = new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
    if (expiry < limit) return `The passport must be valid for ${months} months after the trip (until at least ${limit})`;
  }
  return null;
}
