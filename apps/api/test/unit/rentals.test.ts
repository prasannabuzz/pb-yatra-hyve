import { describe, expect, it } from 'vitest';
import { RENTAL_PLACES, rentalDays, rentalDistanceKm, rentalTermsSummary } from '@yatrahyve/shared';
import { rentalCancellationSchedule, rentalPickupAt, rentalTripPrice } from '../../src/integrations/rentals/pricing';
import { rentalCancellationPolicy, rentalSearchSchema } from '../../src/modules/rentals/rentals.service';

/** 6.7 — rental pricing, distances, days and cancellation terms. */
const RATES = { dayRate: 4000, kmPerDay: 150, extraKmRate: 30, perKmRate: 40, minTransferFare: 1000, nightAllowance: 800 };

describe('rentals (6.7)', () => {
  it('estimates road distances: within a city, by override, otherwise from the map', () => {
    expect(rentalDistanceKm('KTM-CITY', 'KTM-AIRPORT')).toBe(10);
    expect(rentalDistanceKm('KTM-AIRPORT', 'CHITWAN')).toBe(160);
    expect(rentalDistanceKm('CHITWAN', 'PKR-CITY')).toBe(150);
    const ktmPkr = rentalDistanceKm('KTM-CITY', 'PKR-CITY');
    expect(ktmPkr % 5).toBe(0);
    expect(ktmPkr).toBeGreaterThan(180);
    expect(ktmPkr).toBeLessThan(260);
    expect(rentalDistanceKm('PKR-CITY', 'KTM-CITY')).toBe(ktmPkr);
    for (const p of RENTAL_PLACES) for (const q of RENTAL_PLACES) expect(rentalDistanceKm(p.code, q.code)).toBeGreaterThanOrEqual(10);
  });

  it('counts hire days with both ends included', () => {
    expect(rentalDays('2026-12-20', '2026-12-20')).toBe(1);
    expect(rentalDays('2026-12-30', '2027-01-02')).toBe(4);
  });

  it('prices a transfer by distance with a minimum fare', () => {
    expect(rentalTripPrice(RATES, { kind: 'TRANSFER', pickup: 'KTM-CITY', dropoff: 'KTM-AIRPORT', days: 1, distanceKm: 10 })).toMatchObject({ total: 1000, perDay: null, parts: [{ label: 'Minimum fare', amount: 1000 }] });
    expect(rentalTripPrice(RATES, { kind: 'TRANSFER', pickup: 'KTM-AIRPORT', dropoff: 'CHITWAN', days: 1, distanceKm: 160 })).toMatchObject({ total: 6400, parts: [{ label: '160 km' }] });
  });

  it('prices a hire by the day, with nights away and the return of a one-way hire', () => {
    const local = rentalTripPrice(RATES, { kind: 'HIRE', pickup: 'KTM-CITY', dropoff: 'KTM-AIRPORT', days: 3, distanceKm: 10 });
    expect(local.total).toBe(4000 * 3 + 800 * 2);
    expect(local.perDay).toBe(Math.round(local.total / 3 / 10) * 10);
    expect(local.parts).toHaveLength(2);
    const oneDay = rentalTripPrice(RATES, { kind: 'HIRE', pickup: 'KTM-CITY', dropoff: 'KTM-CITY', days: 1, distanceKm: 10 });
    expect(oneDay).toMatchObject({ total: 4000, parts: [{ label: '1 day with driver' }] });
    const oneWay = rentalTripPrice(RATES, { kind: 'HIRE', pickup: 'KTM-CITY', dropoff: 'CHITWAN', days: 2, distanceKm: 160 });
    expect(oneWay.total).toBe(8000 + 800 + 6400);
    expect(oneWay.parts.at(-1)!.label).toMatch(/return/);
  });

  it('charges a cancellation from the partner’s deadline, and words the terms', () => {
    const pickup = rentalPickupAt('2026-12-20', '09:00');
    expect(pickup.toISOString()).toBe('2026-12-20T03:15:00.000Z');
    expect(rentalCancellationSchedule(10_000, pickup, 24, 50)).toEqual([{ from: new Date('2026-12-19T03:15:00.000Z'), amount: 5000 }]);
    expect(rentalCancellationSchedule(10_000, pickup, 24, 0)).toEqual([]);
    expect(rentalCancellationSchedule(10_000, pickup, 0, 100)[0].from.getTime()).toBe(0);
    expect(rentalTermsSummary(24, 50)).toEqual([
      'Free cancellation until 24 hours before pickup.',
      'After that, the partner keeps 50% of the rental.',
      'No cancellation once the pickup time has passed; a no-show is charged in full.',
      'Our service fee is not refunded.',
    ]);
  });

  it('shows the cancellation policy in rupees, free until the deadline', () => {
    const pickup = new Date(Date.now() + 5 * 86_400_000);
    const from = new Date(pickup.getTime() - 24 * 3600_000).toISOString();
    const p = rentalCancellationPolicy([{ from, amount: 50 }], 135, 100, pickup);
    expect(p.freeUntil).toBe(from);
    expect(p.charges).toEqual([{ from, amount: 6750 }]);
    expect(p.summary[0]).toMatch(/^Free cancellation until .*\(Nepal time\)\.$/);
    expect(p.summary[1]).toMatch(/keeps NPR 6,750/);
    const all = rentalCancellationPolicy([{ from: new Date(0).toISOString(), amount: 100 }], null, 100, pickup);
    expect(all.freeUntil).toBeNull();
    expect(all.summary[0]).toBe('Now: the whole rental is charged if you cancel.');
    const none = rentalCancellationPolicy([], null, 100, pickup);
    expect(none.freeUntil).toBe(pickup.toISOString());
  });

  it('a transfer ends on its pickup date; a hire keeps its last day', () => {
    const t = rentalSearchSchema.parse({ kind: 'TRANSFER', pickup: 'ktm-airport', dropoff: 'PKR-CITY', pickupDate: '2026-12-20', pickupTime: '09:00', endDate: '2026-12-25', passengers: 2 });
    expect(t).toMatchObject({ pickup: 'KTM-AIRPORT', endDate: '2026-12-20', bags: 0 });
    const h = rentalSearchSchema.parse({ kind: 'HIRE', pickup: 'KTM-CITY', dropoff: 'KTM-CITY', pickupDate: '2026-12-20', pickupTime: '08:00', endDate: '2026-12-22', passengers: 2 });
    expect(h.endDate).toBe('2026-12-22');
    expect(() => rentalSearchSchema.parse({ ...h, pickup: 'MARS' })).toThrow();
    expect(() => rentalSearchSchema.parse({ ...h, pickupTime: '25:00' })).toThrow();
  });
});
