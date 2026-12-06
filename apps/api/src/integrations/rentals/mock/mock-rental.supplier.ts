import { createHash } from 'node:crypto';
import { RENTAL_CATEGORY_DEFAULTS, rentalDays, rentalDistanceKm, type RentalCategory, type RentalKind, type SupplierMode } from '@yatrahyve/shared';
import { AppError } from '../../../core/errors';
import { recordInProcessCall } from '../../../core/http-client';
import type { HealthCheckResult } from '../../suppliers/types';
import { rentalCancellationSchedule, rentalPickupAt, rentalTripPrice, type RentalRates } from '../pricing';
import type {
  IRentalSupplier,
  RentalCancellationQuote,
  RentalCancellationResult,
  RentalCapabilities,
  SupplierRentalBookRequest,
  SupplierRentalOffer,
  SupplierRentalResult,
  SupplierRentalSearch,
} from '../types';

/**
 * TEST RENTAL SUPPLIER — not a real company, and nothing it books is a real vehicle.
 *
 * It offers the four vehicle categories from one made-up company, "Test Rentals", at made-up rates, priced like the
 * partner fleets (distance for transfers, day rate and night allowance for hires), and names a made-up driver at
 * confirmation. Mode `mock`: Operations shows it as test inventory, every offer and booking carries `testInventory`,
 * and the API refuses to run it in production.
 *
 * Offer keys carry the trip itself, so a restart doesn't lose them; bookings live in this process only (shared by
 * every instance of the class), which a real supplier wouldn't do.
 */

const n32 = (s: string) => createHash('sha256').update(s).digest().readUInt32BE(0);

const RATES: Record<RentalCategory, RentalRates & { features: string[] }> = {
  SEDAN: { dayRate: 4_500, kmPerDay: 150, extraKmRate: 30, perKmRate: 45, minTransferFare: 1_200, nightAllowance: 1_000, features: ['Air conditioning'] },
  SUV: { dayRate: 7_500, kmPerDay: 150, extraKmRate: 45, perKmRate: 65, minTransferFare: 2_000, nightAllowance: 1_000, features: ['Air conditioning', '4×4 for rough roads'] },
  VAN: { dayRate: 9_000, kmPerDay: 150, extraKmRate: 55, perKmRate: 80, minTransferFare: 2_500, nightAllowance: 1_200, features: ['Air conditioning', 'Roof rack'] },
  MINIBUS: { dayRate: 14_000, kmPerDay: 150, extraKmRate: 80, perKmRate: 120, minTransferFare: 4_000, nightAllowance: 1_500, features: ['Air conditioning', 'Luggage hold'] },
};
const PARTNER = 'Test Rentals (not a real company)';
const INCLUSIONS = ['Vehicle and driver', 'Fuel', 'Driver’s food and lodging on overnight trips', 'Highway tolls'];
const EXCLUSIONS = ['Parking and entry fees', 'National park and conservation area vehicle permits'];
const FREE_HOURS = 24;
const CHARGE_PERCENT = 50;

interface Spec {
  c: RentalCategory;
  k: RentalKind;
  p: string;
  d: string;
  pd: string;
  pt: string;
  e: string;
  n: number;
  b: number;
}
const encodeKey = (s: Spec) => `MR1.${Buffer.from(JSON.stringify(s)).toString('base64url')}`;
function decodeKey(key: string): Spec | null {
  if (!key.startsWith('MR1.')) return null;
  try {
    return JSON.parse(Buffer.from(key.slice(4), 'base64url').toString()) as Spec;
  } catch {
    return null;
  }
}

function build(spec: Spec, bump = 0, at = Date.now()): SupplierRentalOffer | null {
  const d = RENTAL_CATEGORY_DEFAULTS[spec.c];
  const r = RATES[spec.c];
  if (!d || !r || d.seats < spec.n || d.bags < spec.b) return null;
  const days = spec.k === 'HIRE' ? rentalDays(spec.pd, spec.e) : 1;
  const total = rentalTripPrice(r, { kind: spec.k, pickup: spec.p, dropoff: spec.d, days, distanceKm: rentalDistanceKm(spec.p, spec.d) }).total + bump;
  const hire = spec.k === 'HIRE';
  return {
    offerKey: encodeKey(spec),
    expiresAt: new Date(at + 30 * 60_000),
    partnerName: PARTNER,
    partnerPhone: null,
    sample: false,
    category: spec.c,
    vehicle: d.vehicle,
    seats: d.seats,
    bags: d.bags,
    airCon: true,
    features: r.features,
    inclusions: INCLUSIONS,
    exclusions: [...EXCLUSIONS, ...(hire ? [`More than ${r.kmPerDay} km a day: NPR ${r.extraKmRate} a km, paid to the driver`] : [])],
    driverTerms: { hoursPerDay: 10, overnightIncluded: true, note: 'Test supplier: no real driver is sent.' },
    kmPerDay: hire ? r.kmPerDay : null,
    extraKmRate: hire ? r.extraKmRate : null,
    total,
    currency: 'NPR',
    cancellation: rentalCancellationSchedule(total, rentalPickupAt(spec.pd, spec.pt), FREE_HOURS, CHARGE_PERCENT),
  };
}

// ---------------------------------------------------------------- state (tests can inject faults)

export interface MockRentalFaults {
  search?: 'ERROR';
  /** From now on (until reset) every trip costs this many rupees more. */
  priceIncrease?: number;
  /** Next booking: TIMEOUT books it but answers with a timeout; FAILED refuses; PENDING confirms on the next lookup. */
  book?: 'TIMEOUT' | 'FAILED' | 'PENDING';
  cancel?: 'FAILED';
}

interface Booking {
  id: string;
  reference: string;
  spec: Spec;
  total: number;
  status: 'CONFIRMED' | 'PENDING' | 'CANCELLED';
  pickupAt: Date;
}
const state = { bookings: new Map<string, Booking>(), faults: {} as MockRentalFaults };

const TEST_DRIVER = { name: 'Test driver (not a real person)', phone: null, vehicleNumber: 'TEST 0001' };

const resultOf = (b: Booking, message: string | null = null): SupplierRentalResult => ({
  status: b.status,
  bookingId: b.id,
  confirmation: b.status === 'PENDING' ? null : b.id,
  driver: b.status === 'CONFIRMED' ? TEST_DRIVER : null,
  total: b.total,
  currency: 'NPR',
  message,
});

/** A booking on request is confirmed the next time anyone looks. */
function settle(b: Booking) {
  if (b.status === 'PENDING') b.status = 'CONFIRMED';
  return b;
}

export class MockRentalSupplier implements IRentalSupplier {
  readonly code = 'mock-rental';
  readonly name = 'Test rentals (mock)';
  readonly productType = 'RENTAL' as const;
  readonly capabilities: RentalCapabilities = { bookingLookup: true, cancellation: true, instantConfirmation: true };

  /** Tests: forget bookings and faults. */
  static reset() {
    state.bookings.clear();
    state.faults = {};
  }
  static inject(f: MockRentalFaults) {
    state.faults = { ...state.faults, ...f };
  }

  mode(): SupplierMode {
    return 'mock';
  }
  isConfigured(): boolean {
    return true;
  }

  private async call<T>(operation: string, request: unknown, fn: () => T, bookingId?: string): Promise<T> {
    const t0 = Date.now();
    try {
      const out = fn();
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: operation === 'search' ? { offers: (out as SupplierRentalOffer[]).length } : out, durationMs: Date.now() - t0 });
      return out;
    } catch (e) {
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: null, durationMs: Date.now() - t0, error: e as Error });
      throw e;
    }
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return { ok: true, latencyMs: 0, message: 'Test rental supplier: made-up vehicles; nothing is really booked' };
  }

  async search(q: SupplierRentalSearch): Promise<SupplierRentalOffer[]> {
    return this.call('search', q, () => {
      if (state.faults.search) {
        delete state.faults.search;
        throw new AppError('PROVIDER_UNAVAILABLE', 'Test rental supplier: simulated outage during the search');
      }
      return (Object.keys(RATES) as RentalCategory[])
        .map((c) => build({ c, k: q.kind, p: q.pickup, d: q.dropoff, pd: q.pickupDate, pt: q.pickupTime, e: q.endDate, n: q.passengers, b: q.bags }, state.faults.priceIncrease ?? 0))
        .filter((o): o is SupplierRentalOffer => o !== null);
    });
  }

  async checkOffer(offerKey: string): Promise<SupplierRentalOffer | null> {
    return this.call('checkOffer', { offerKey }, () => {
      const spec = decodeKey(offerKey);
      if (!spec || rentalPickupAt(spec.pd, spec.pt).getTime() < Date.now()) return null;
      return build(spec, state.faults.priceIncrease ?? 0);
    });
  }

  async book(r: SupplierRentalBookRequest): Promise<SupplierRentalResult> {
    return this.call(
      'book',
      r,
      (): SupplierRentalResult => {
        const existing = [...state.bookings.values()].find((b) => b.reference === r.reference && b.status !== 'CANCELLED');
        if (existing) return resultOf(settle(existing));
        const spec = decodeKey(r.offerKey);
        const offer = spec ? build(spec, state.faults.priceIncrease ?? 0) : null;
        const fault = state.faults.book;
        delete state.faults.book;
        const refuse = (message: string): SupplierRentalResult => ({ status: 'FAILED', bookingId: null, confirmation: null, driver: null, total: null, currency: null, message });
        if (!spec || !offer || fault === 'FAILED') return refuse('No vehicle of this kind is free for this trip.');
        const pickupAt = rentalPickupAt(spec.pd, spec.pt);
        if (pickupAt.getTime() < Date.now()) return refuse('The pickup time has passed.');
        if (r.currency !== offer.currency || Math.abs(offer.total - r.expectedTotal) > 0.009) {
          return { status: 'PRICE_CHANGED', bookingId: null, confirmation: null, driver: null, total: offer.total, currency: offer.currency, message: `The price is now NPR ${offer.total}.` };
        }
        const id = `MR-${(n32(`${r.reference}:${Date.now()}`) % 9_000_000) + 1_000_000}`;
        const b: Booking = { id, reference: r.reference, spec, total: offer.total, status: fault === 'PENDING' ? 'PENDING' : 'CONFIRMED', pickupAt };
        state.bookings.set(id, b);
        if (fault === 'TIMEOUT') throw new AppError('PROVIDER_TIMEOUT', 'Test rental supplier: the vehicle was booked but the answer timed out');
        return resultOf(b, fault === 'PENDING' ? 'On request: the company confirms shortly' : null);
      },
      r.bookingId,
    );
  }

  async getBooking(bookingId: string): Promise<SupplierRentalResult | null> {
    const b = state.bookings.get(bookingId);
    return b ? resultOf(settle(b)) : null;
  }

  async findBooking(reference: string): Promise<SupplierRentalResult | null> {
    const b = [...state.bookings.values()].find((x) => x.reference === reference);
    return b ? resultOf(settle(b)) : null;
  }

  private quote(b: Booking | undefined): RentalCancellationQuote {
    if (!b) return { allowed: false, reason: 'The rental company has no such booking.' };
    if (b.status === 'CANCELLED') return { allowed: false, reason: 'This rental is already cancelled.' };
    const now = new Date();
    if (now >= b.pickupAt) return { allowed: false, reason: 'The pickup time has passed: the rental can no longer be cancelled.' };
    const charge = rentalCancellationSchedule(b.total, b.pickupAt, FREE_HOURS, CHARGE_PERCENT)
      .filter((c) => c.from <= now)
      .reduce((m, c) => Math.max(m, c.amount), 0);
    return { allowed: true, refund: b.total - charge, charge, currency: 'NPR' };
  }

  async quoteCancellation(bookingId: string): Promise<RentalCancellationQuote> {
    return this.call('quoteCancellation', { bookingId }, () => this.quote(state.bookings.get(bookingId)));
  }

  async cancel(bookingId: string): Promise<RentalCancellationResult> {
    return this.call('cancel', { bookingId }, (): RentalCancellationResult => {
      if (state.faults.cancel) {
        delete state.faults.cancel;
        return { status: 'FAILED', refund: 0, currency: 'NPR', message: 'Test rental supplier: the cancellation was refused' };
      }
      const b = state.bookings.get(bookingId);
      const q = this.quote(b);
      if (!b || !q.allowed) return { status: 'FAILED', refund: 0, currency: 'NPR', message: q.allowed ? 'No such booking' : q.reason };
      b.status = 'CANCELLED';
      return { status: 'CANCELLED', refund: q.refund, currency: 'NPR', message: null };
    });
  }
}
