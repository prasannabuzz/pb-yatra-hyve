import { randomBytes } from 'node:crypto';
import { and, eq, gte, lte, sql } from 'drizzle-orm';
import { rentalDays, rentalDistanceKm, type RentalCategory, type RentalKind, type SupplierMode } from '@yatrahyve/shared';
import { db, schema, type Tx } from '../../../db/client';
import type { HealthCheckResult } from '../../suppliers/types';
import { rentalCancellationSchedule, rentalPickupAt, rentalTripPrice } from '../pricing';
import { protectedRentalVehicles } from '../../../modules/distribution/allotments';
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

const P = schema.rentalPartners;
const F = schema.rentalFleet;
const A = schema.rentalAllocations;

/** The trip an offer key stands for, with the fleet it is on. */
interface OfferSpec {
  f: string;
  k: RentalKind;
  p: string;
  d: string;
  pd: string;
  pt: string;
  e: string;
  n: number;
  b: number;
}
const encodeKey = (s: OfferSpec) => `OF1.${Buffer.from(JSON.stringify(s)).toString('base64url')}`;
function decodeKey(key: string): OfferSpec | null {
  if (!key.startsWith('OF1.')) return null;
  try {
    return JSON.parse(Buffer.from(key.slice(4), 'base64url').toString()) as OfferSpec;
  } catch {
    return null;
  }
}

/** "RN-7Q4K2M": the confirmation number on the voucher. */
const confirmationCode = () => `RN-${randomBytes(4).toString('hex').toUpperCase().slice(0, 6)}`;
const OFFER_MINUTES = 30;

type FleetRow = typeof F.$inferSelect;
type PartnerRow = typeof P.$inferSelect;

/** Vehicles of a fleet already booked on any day from `start` to `end`. */
async function booked(tx: Tx | ReturnType<typeof db>, fleetId: string, start: string, end: string): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(A)
    .where(and(eq(A.fleetId, fleetId), eq(A.status, 'CONFIRMED'), lte(A.startDate, end), gte(A.endDate, start)));
  return Number(r?.n ?? 0);
}

function offerOf(spec: OfferSpec, f: FleetRow, p: PartnerRow, at = Date.now()): SupplierRentalOffer {
  const days = spec.k === 'HIRE' ? rentalDays(spec.pd, spec.e) : 1;
  const price = rentalTripPrice(f, { kind: spec.k, pickup: spec.p, dropoff: spec.d, days, distanceKm: rentalDistanceKm(spec.p, spec.d) });
  const pickupAt = rentalPickupAt(spec.pd, spec.pt);
  const hire = spec.k === 'HIRE';
  return {
    offerKey: encodeKey(spec),
    expiresAt: new Date(at + OFFER_MINUTES * 60_000),
    partnerName: p.name,
    partnerPhone: p.phone,
    sample: p.sample,
    category: f.category as RentalCategory,
    vehicle: f.vehicle,
    seats: f.seats,
    bags: f.bags,
    airCon: f.airCon,
    features: [],
    inclusions: p.inclusions as string[],
    exclusions: [...(p.exclusions as string[]), ...(hire && f.extraKmRate > 0 ? [`More than ${f.kmPerDay} km a day: NPR ${f.extraKmRate} a km, paid to the driver`] : [])],
    driverTerms: { hoursPerDay: p.driverHoursPerDay, overnightIncluded: true, note: p.driverNote },
    kmPerDay: hire ? f.kmPerDay : null,
    extraKmRate: hire ? f.extraKmRate : null,
    total: price.total,
    currency: 'NPR',
    cancellation: rentalCancellationSchedule(price.total, pickupAt, p.cancelFreeHours, p.cancelChargePercent),
  };
}

/**
 * YatraHyve's rental partners without an API (6.7): partners and their fleets managed in Operations, vehicles counted
 * in `rental_allocations` under a row lock on the fleet, so two bookings can never take the last vehicle on a day.
 * Real inventory: confirmed at once while the partner has a vehicle free; Operations then assigns the driver.
 */
export class OwnRentalSupplier implements IRentalSupplier {
  readonly code = 'yatrahyve-rentals';
  readonly name = 'YatraHyve rental partners (managed fleets)';
  readonly productType = 'RENTAL' as const;
  readonly capabilities: RentalCapabilities = { bookingLookup: true, cancellation: true, instantConfirmation: true };

  mode(): SupplierMode {
    return 'production';
  }
  isConfigured(): boolean {
    return true;
  }
  async healthCheck(): Promise<HealthCheckResult> {
    const t0 = Date.now();
    await db().select({ n: sql<number>`count(*)::int` }).from(P);
    return { ok: true, latencyMs: Date.now() - t0, message: 'Partner fleets managed in Operations (YatraHyve database)' };
  }

  async search(q: SupplierRentalSearch): Promise<SupplierRentalOffer[]> {
    const rows = await db()
      .select({ f: F, p: P })
      .from(F)
      .innerJoin(P, eq(P.id, F.partnerId))
      .where(and(eq(P.status, 'ACTIVE'), eq(F.active, true), gte(F.seats, q.passengers), gte(F.bags, q.bags), sql`${F.vehicles} > 0`));
    const out: SupplierRentalOffer[] = [];
    for (const { f, p } of rows) {
      if (!(p.places as string[]).includes(q.pickup)) continue;
      if ((await booked(db(), f.id, q.pickupDate, q.endDate)) + (await protectedRentalVehicles(db(), f.id, q.pickupDate, q.endDate, q.agencyId ?? null)) >= f.vehicles) continue;
      out.push(offerOf({ f: f.id, k: q.kind, p: q.pickup, d: q.dropoff, pd: q.pickupDate, pt: q.pickupTime, e: q.endDate, n: q.passengers, b: q.bags }, f, p));
    }
    return out.sort((a, b) => a.total - b.total);
  }

  async checkOffer(offerKey: string, agencyId: string | null = null): Promise<SupplierRentalOffer | null> {
    const spec = decodeKey(offerKey);
    if (!spec) return null;
    const [row] = await db().select({ f: F, p: P }).from(F).innerJoin(P, eq(P.id, F.partnerId)).where(eq(F.id, spec.f));
    if (!row || row.p.status !== 'ACTIVE' || !row.f.active || row.f.seats < spec.n) return null;
    if ((await booked(db(), row.f.id, spec.pd, spec.e)) + (await protectedRentalVehicles(db(), row.f.id, spec.pd, spec.e, agencyId)) >= row.f.vehicles) return null;
    return offerOf(spec, row.f, row.p);
  }

  async book(r: SupplierRentalBookRequest): Promise<SupplierRentalResult> {
    const spec = decodeKey(r.offerKey);
    const fail = (message: string): SupplierRentalResult => ({ status: 'FAILED', bookingId: null, confirmation: null, driver: null, total: null, currency: null, message });
    if (!spec) return fail('This offer is not valid.');
    return db().transaction(async (tx) => {
      const [existing] = await tx.select().from(A).where(eq(A.reference, r.reference));
      if (existing && existing.status === 'CONFIRMED') return this.resultOf(existing);
      const [f] = await tx.select().from(F).where(eq(F.id, spec.f)).for('update');
      const [p] = f ? await tx.select().from(P).where(eq(P.id, f.partnerId)) : [];
      if (!f || !p || p.status !== 'ACTIVE' || !f.active) return fail('The rental company is no longer taking bookings for this vehicle.');
      const offer = offerOf(spec, f, p);
      if (r.currency !== offer.currency || Math.abs(offer.total - r.expectedTotal) > 0.009) {
        return { status: 'PRICE_CHANGED', bookingId: null, confirmation: null, driver: null, total: offer.total, currency: offer.currency, message: `The price is now NPR ${offer.total}.` };
      }
      // 7.4: vehicles kept for other distributors aren't free to this buyer.
      if ((await booked(tx, f.id, spec.pd, spec.e)) + (await protectedRentalVehicles(tx, f.id, spec.pd, spec.e, r.agencyId ?? null)) >= f.vehicles) return fail('No vehicle of this kind is free on these dates any more.');
      const now = new Date();
      const values = {
        fleetId: f.id,
        reference: r.reference,
        agencyId: r.agencyId ?? null,
        startDate: spec.pd,
        endDate: spec.e,
        pickupAt: rentalPickupAt(spec.pd, spec.pt),
        total: offer.total,
        cancelFreeHours: p.cancelFreeHours,
        cancelChargePercent: p.cancelChargePercent,
        status: 'CONFIRMED',
        confirmation: confirmationCode(),
        confirmedAt: now,
        cancelledAt: null,
        updatedAt: now,
      };
      const [a] = existing
        ? await tx.update(A).set(values).where(eq(A.id, existing.id)).returning()
        : await tx.insert(A).values(values).returning();
      return this.resultOf(a!);
    });
  }

  private resultOf(a: typeof A.$inferSelect, message: string | null = null): SupplierRentalResult {
    return {
      status: a.status === 'CANCELLED' ? 'CANCELLED' : 'CONFIRMED',
      bookingId: a.confirmation,
      confirmation: a.confirmation,
      driver: a.driverName || a.driverPhone || a.vehicleNumber ? { name: a.driverName, phone: a.driverPhone, vehicleNumber: a.vehicleNumber } : null,
      total: a.total,
      currency: 'NPR',
      message,
    };
  }

  async getBooking(bookingId: string): Promise<SupplierRentalResult | null> {
    const [a] = await db().select().from(A).where(eq(A.confirmation, bookingId));
    return a ? this.resultOf(a) : null;
  }

  async findBooking(reference: string): Promise<SupplierRentalResult | null> {
    const [a] = await db().select().from(A).where(eq(A.reference, reference));
    return a ? this.resultOf(a) : null;
  }

  async quoteCancellation(bookingId: string): Promise<RentalCancellationQuote> {
    const [a] = await db().select().from(A).where(eq(A.confirmation, bookingId));
    if (!a) return { allowed: false, reason: 'The rental company has no such booking.' };
    if (a.status === 'CANCELLED') return { allowed: false, reason: 'This rental is already cancelled.' };
    const now = new Date();
    if (now >= a.pickupAt) return { allowed: false, reason: 'The pickup time has passed: the rental can no longer be cancelled.' };
    const charge = rentalCancellationSchedule(a.total, a.pickupAt, a.cancelFreeHours, a.cancelChargePercent)
      .filter((c) => c.from <= now)
      .reduce((m, c) => Math.max(m, c.amount), 0);
    return { allowed: true, refund: Math.round((a.total - charge) * 100) / 100, charge, currency: 'NPR' };
  }

  async cancel(bookingId: string): Promise<RentalCancellationResult> {
    const q = await this.quoteCancellation(bookingId);
    if (!q.allowed) return { status: 'FAILED', refund: 0, currency: 'NPR', message: q.reason };
    const now = new Date();
    await db().update(A).set({ status: 'CANCELLED', cancelledAt: now, updatedAt: now }).where(eq(A.confirmation, bookingId));
    return { status: 'CANCELLED', refund: q.refund, currency: 'NPR', message: null };
  }
}
