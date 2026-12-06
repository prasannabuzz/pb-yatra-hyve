import { randomBytes } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SupplierMode } from '@yatrahyve/shared';
import { db, schema, type Tx } from '../../../db/client';
import type { HealthCheckResult } from '../../suppliers/types';
import { liveTourAllocation, protectedTourPlaces } from '../../../modules/distribution/allotments';
import type { ITourSupplier, TourAllocationView, TourCapabilities, TourConfirmResult, TourHoldResult } from '../types';

const A = schema.tourAllocations;
const D = schema.tourDepartures;

const live = liveTourAllocation;

async function taken(tx: Tx, departureId: string, now: Date, except?: string): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`coalesce(sum(${A.places}), 0)::int` })
    .from(A)
    .where(and(eq(A.departureId, departureId), live(now), except ? sql`${A.reference} <> ${except}` : undefined));
  return Number(r?.n ?? 0);
}

/** "TR-7Q4K2M": the confirmation number on the voucher. */
const confirmationCode = () => `TR-${randomBytes(4).toString('hex').toUpperCase().slice(0, 6)}`;

/**
 * YatraHyve's own tour inventory (6.5): packages and departures managed in Operations, places counted in
 * `tour_allocations` under a row lock on the departure, so two bookings can never take the last place twice.
 * Real inventory: confirmed at once while the departure has room.
 */
export class OwnTourSupplier implements ITourSupplier {
  readonly code = 'yatrahyve-tours';
  readonly name = 'YatraHyve tours (own inventory)';
  readonly productType = 'TOUR' as const;
  readonly capabilities: TourCapabilities = { instantConfirmation: true, cancellation: true };

  mode(): SupplierMode {
    return 'production';
  }
  isConfigured(): boolean {
    return true;
  }
  async healthCheck(): Promise<HealthCheckResult> {
    const t0 = Date.now();
    await db().select({ n: sql<number>`count(*)::int` }).from(D);
    return { ok: true, latencyMs: Date.now() - t0, message: 'Own inventory (YatraHyve database)' };
  }

  async placesLeft(departureIds: string[], agencyId: string | null = null): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!departureIds.length) return out;
    const now = new Date();
    const [deps, used, kept] = await Promise.all([
      db().select({ id: D.id, capacity: D.capacity }).from(D).where(inArray(D.id, departureIds)),
      db()
        .select({ id: A.departureId, n: sql<number>`coalesce(sum(${A.places}), 0)::int` })
        .from(A)
        .where(and(inArray(A.departureId, departureIds), live(now)))
        .groupBy(A.departureId),
      protectedTourPlaces(db(), departureIds, agencyId, now),
    ]);
    for (const d of deps) out.set(d.id, Math.max(0, d.capacity - Number(used.find((u) => u.id === d.id)?.n ?? 0) - (kept.get(d.id) ?? 0)));
    return out;
  }

  async hold(input: { departureId: string; reference: string; places: number; holdMinutes: number; agencyId?: string | null }): Promise<TourHoldResult> {
    return db().transaction(async (tx) => {
      const now = new Date();
      const [existing] = await tx.select().from(A).where(eq(A.reference, input.reference));
      if (existing && (existing.status === 'HELD' || existing.status === 'CONFIRMED')) {
        return { status: 'HELD', reference: existing.reference, heldUntil: existing.heldUntil ?? now, placesLeft: 0 };
      }
      const [dep] = await tx.select().from(D).where(eq(D.id, input.departureId)).for('update');
      if (!dep || dep.status !== 'OPEN') return { status: 'CLOSED', message: 'This departure is no longer taking bookings.' };
      // 7.4: places kept for other distributors aren't for sale to this buyer.
      const kept = (await protectedTourPlaces(tx, [dep.id], input.agencyId ?? null, now)).get(dep.id) ?? 0;
      const left = dep.capacity - (await taken(tx, dep.id, now)) - kept;
      if (left < input.places) {
        return { status: 'SOLD_OUT', placesLeft: Math.max(0, left), message: left <= 0 ? 'This departure is full.' : `Only ${left} place${left === 1 ? '' : 's'} left on this departure.` };
      }
      const heldUntil = new Date(now.getTime() + input.holdMinutes * 60_000);
      if (existing) {
        await tx.update(A).set({ departureId: dep.id, agencyId: input.agencyId ?? null, places: input.places, status: 'HELD', heldUntil, releasedAt: null, updatedAt: now }).where(eq(A.id, existing.id));
      } else {
        await tx.insert(A).values({ departureId: dep.id, reference: input.reference, agencyId: input.agencyId ?? null, places: input.places, status: 'HELD', heldUntil });
      }
      return { status: 'HELD', reference: input.reference, heldUntil, placesLeft: left - input.places };
    });
  }

  async confirm(reference: string): Promise<TourConfirmResult> {
    return db().transaction(async (tx) => {
      const now = new Date();
      const [a] = await tx.select().from(A).where(eq(A.reference, reference));
      if (!a) return { status: 'FAILED', message: 'No places were held for this booking.' };
      if (a.status === 'CONFIRMED') return { status: 'CONFIRMED', confirmation: a.confirmation!, confirmedAt: a.confirmedAt ?? now };
      if (a.status === 'CANCELLED') return { status: 'FAILED', message: 'These places were cancelled.' };
      const [dep] = await tx.select().from(D).where(eq(D.id, a.departureId)).for('update');
      if (!dep || dep.status === 'CANCELLED') return { status: 'FAILED', message: 'The departure has been cancelled.' };
      // A hold that lapsed (payment arrived late) is confirmed only if the places are still free.
      const stillHeld = a.status === 'HELD' && a.heldUntil && a.heldUntil > now;
      if (!stillHeld) {
        const kept = (await protectedTourPlaces(tx, [dep.id], a.agencyId, now)).get(dep.id) ?? 0;
        const left = dep.capacity - (await taken(tx, dep.id, now, reference)) - kept;
        if (left < a.places) return { status: 'FAILED', message: `The place hold ended before payment and the departure now has ${Math.max(0, left)} place${left === 1 ? '' : 's'} left.` };
      }
      const confirmation = confirmationCode();
      await tx.update(A).set({ status: 'CONFIRMED', confirmation, confirmedAt: now, heldUntil: null, updatedAt: now }).where(eq(A.id, a.id));
      return { status: 'CONFIRMED', confirmation, confirmedAt: now };
    });
  }

  async release(reference: string): Promise<void> {
    await db().update(A).set({ status: 'RELEASED', releasedAt: new Date(), updatedAt: new Date() }).where(and(eq(A.reference, reference), eq(A.status, 'HELD')));
  }

  async find(reference: string): Promise<TourAllocationView | null> {
    const [a] = await db().select().from(A).where(eq(A.reference, reference));
    return a ? { reference: a.reference, departureId: a.departureId, places: a.places, status: a.status as TourAllocationView['status'], heldUntil: a.heldUntil, confirmation: a.confirmation } : null;
  }

  async cancel(reference: string): Promise<{ status: 'CANCELLED' } | { status: 'FAILED'; message: string }> {
    const [a] = await db().select().from(A).where(eq(A.reference, reference));
    if (!a) return { status: 'FAILED', message: 'No places found for this booking.' };
    if (a.status !== 'CANCELLED') await db().update(A).set({ status: 'CANCELLED', releasedAt: new Date(), updatedAt: new Date() }).where(eq(A.id, a.id));
    return { status: 'CANCELLED' };
  }
}
