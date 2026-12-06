import { rentalPlace, type RentalKind } from '@yatrahyve/shared';

/** A partner's rates for one vehicle category, in rupees (`rental_fleet`). */
export interface RentalRates {
  dayRate: number;
  kmPerDay: number;
  extraKmRate: number;
  perKmRate: number;
  minTransferFare: number;
  nightAllowance: number;
}

export interface RentalTripShape {
  kind: RentalKind;
  pickup: string;
  dropoff: string;
  days: number;
  distanceKm: number;
}

export interface RentalTripPrice {
  total: number;
  /** Hire only. */
  perDay: number | null;
  parts: { label: string; amount: number }[];
}

const round10 = (n: number) => Math.round(n / 10) * 10;
const cityOf = (code: string) => rentalPlace(code)?.city ?? code;

/**
 * What a trip costs with these rates (6.7), before the pricing rules:
 * - TRANSFER: the estimated distance at the rate a km, never below the minimum fare;
 * - HIRE: the day rate for every day, the driver's night allowance for every night away, and, when the hire ends in
 *   another city, the vehicle's empty return at the rate a km.
 * Kilometres over `kmPerDay` on a hire are not in the price: the customer pays them to the driver at `extraKmRate`.
 */
export function rentalTripPrice(r: RentalRates, t: RentalTripShape): RentalTripPrice {
  if (t.kind === 'TRANSFER') {
    const byKm = round10(r.perKmRate * t.distanceKm);
    const total = Math.max(r.minTransferFare, byKm);
    return { total, perDay: null, parts: [{ label: byKm >= r.minTransferFare ? `${t.distanceKm} km` : 'Minimum fare', amount: total }] };
  }
  const days = Math.max(1, t.days);
  const parts = [{ label: `${days} day${days === 1 ? '' : 's'} with driver`, amount: round10(r.dayRate * days) }];
  if (days > 1 && r.nightAllowance > 0) parts.push({ label: `Driver’s food and lodging, ${days - 1} night${days === 2 ? '' : 's'}`, amount: round10(r.nightAllowance * (days - 1)) });
  if (cityOf(t.pickup) !== cityOf(t.dropoff)) parts.push({ label: 'Vehicle’s return (one-way hire)', amount: round10(r.perKmRate * t.distanceKm) });
  const total = parts.reduce((s, p) => s + p.amount, 0);
  return { total, perDay: round10(total / days), parts };
}

/** The pickup moment (Nepal time, UTC+5:45). */
export const rentalPickupAt = (date: string, time: string) => new Date(`${date}T${time}:00+05:45`);

/** What cancelling costs from when: free until `freeHours` before pickup, then `chargePercent` of the total. */
export function rentalCancellationSchedule(total: number, pickupAt: Date, freeHours: number, chargePercent: number): { from: Date; amount: number }[] {
  if (chargePercent <= 0) return [];
  const amount = Math.round((total * chargePercent) / 100);
  return [{ from: freeHours > 0 ? new Date(pickupAt.getTime() - freeHours * 3600_000) : new Date(0), amount }];
}
