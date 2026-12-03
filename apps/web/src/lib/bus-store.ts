import type { BusSeat, BusTrip } from '@yatrahyve/shared';

/**
 * Per-tab bus checkout state: the trip, chosen seats and points. Selection only: the server re-checks
 * every seat and price when the booking is made.
 */
const KEY = 'yatrahyve.bus-checkout';

export interface BusCheckoutState {
  trip: BusTrip;
  seats: Pick<BusSeat, 'number' | 'deck' | 'kind' | 'womenOnly' | 'fare'>[];
  boardingPointId: string;
  droppingPointId: string;
  idempotencyKey: string;
}

export function saveBusCheckout(s: BusCheckoutState) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

export function loadBusCheckout(): BusCheckoutState | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as BusCheckoutState) : null;
  } catch {
    return null;
  }
}

export function clearBusCheckout() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export interface BusQuery {
  origin: string;
  destination: string;
  date: string;
}

export const busQueryString = (q: BusQuery) => new URLSearchParams({ from: q.origin, to: q.destination, date: q.date }).toString();

export function readBusQuery(q: URLSearchParams): BusQuery | null {
  const origin = q.get('from');
  const destination = q.get('to');
  const date = q.get('date');
  if (!origin || !destination || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return { origin: origin.toUpperCase(), destination: destination.toUpperCase(), date };
}
