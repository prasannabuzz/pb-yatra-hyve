import { createHash, randomBytes } from 'node:crypto';
import type { BusCancellationRule, BusCapabilities, BusCity, BusPoint, SupplierMode } from '@yatrahyve/shared';
import { cancellationChargePercent, hoursUntilDeparture } from '@yatrahyve/shared';
import { AppError } from '../../../core/errors';
import { recordInProcessCall } from '../../../core/http-client';
import type { HealthCheckResult } from '../../suppliers/types';
import type {
  BusCancelRequest,
  BusCancelResult,
  BusConfirmRequest,
  BusConfirmResult,
  BusHoldRequest,
  BusHoldResult,
  BusSearchQuery,
  BusSearchResult,
  IBusSupplier,
  SupplierBusTrip,
  SupplierSeat,
  SupplierSeatLayout,
} from '../types';

/**
 * TEST INVENTORY — not a real bus operator.
 *
 * No bus operator API or credentials are available yet, so this supplier generates a deterministic
 * timetable for a few Nepal routes and keeps holds and tickets in memory. It exists so the bus product
 * can be built and tested end to end. Its mode is `mock`: Operations shows it as "Test inventory",
 * every trip carries `testInventory: true`, and the API refuses to run it in production.
 *
 * Holds and confirmations live in this process only (shared by all instances of the class, so an Ops
 * settings change that rebuilds the adapter keeps them). A restart forgets them, which a real operator
 * wouldn't; fine for test inventory.
 */

const CITIES: (BusCity & { points: string[] })[] = [
  { code: 'KTM', name: 'Kathmandu', points: ['New Bus Park, Gongabu', 'Kalanki Chowk', 'Thankot'] },
  { code: 'PKR', name: 'Pokhara', points: ['Tourist Bus Park', 'Prithvi Chowk', 'Lakeside'] },
  { code: 'CHT', name: 'Chitwan (Sauraha)', points: ['Bharatpur Bus Park', 'Tandi', 'Sauraha Bus Park'] },
  { code: 'LUM', name: 'Lumbini / Bhairahawa', points: ['Bhairahawa Bus Park', 'Lumbini Bazaar'] },
  { code: 'BRT', name: 'Biratnagar', points: ['Itahari Chowk', 'Biratnagar Bus Park'] },
  { code: 'JNK', name: 'Janakpur', points: ['Ramanand Chowk', 'Janakpur Bus Park'] },
];

/** [a, b, minutes, base fare NPR]; every route runs both ways. */
const ROUTES: [string, string, number, number][] = [
  ['KTM', 'PKR', 420, 1200],
  ['KTM', 'CHT', 300, 900],
  ['KTM', 'LUM', 540, 1400],
  ['KTM', 'BRT', 660, 1800],
  ['KTM', 'JNK', 480, 1300],
  ['PKR', 'CHT', 300, 900],
  ['PKR', 'LUM', 420, 1100],
];

type Layout = '2+2' | '2+1' | 'SLEEPER';
interface Service {
  variant: string;
  time: string;
  operatorCode: string;
  operatorName: string;
  busType: string;
  ac: boolean;
  layout: Layout;
  rows: number;
  fareMultiplier: number;
  amenities: string[];
  /** Only on routes at least this long. */
  minMinutes?: number;
}

const SERVICES: Service[] = [
  { variant: 'D', time: '06:30', operatorCode: 'TDT', operatorName: 'Test Deluxe Travels', busType: 'AC Deluxe 2+2', ac: true, layout: '2+2', rows: 10, fareMultiplier: 1, amenities: ['AC', 'Charging point', 'Water bottle'] },
  { variant: 'T', time: '07:15', operatorCode: 'TTC', operatorName: 'Test Tourist Coach', busType: 'Tourist sofa seater 2+1', ac: true, layout: '2+1', rows: 9, fareMultiplier: 1.5, amenities: ['AC', 'Wi-Fi', 'Charging point', 'Snacks', 'Reclining seats'] },
  { variant: 'N', time: '13:00', operatorCode: 'TEX', operatorName: 'Test Express', busType: 'Non-AC 2+2', ac: false, layout: '2+2', rows: 10, fareMultiplier: 0.75, amenities: [] },
  { variant: 'S', time: '19:30', operatorCode: 'TNS', operatorName: 'Test Night Sleeper', busType: 'AC Sleeper', ac: true, layout: 'SLEEPER', rows: 6, fareMultiplier: 1.5, amenities: ['AC', 'Blanket', 'Charging point'], minMinutes: 480 },
];

const POLICY: BusCancellationRule[] = [
  { hoursBeforeDeparture: 24, chargePercent: 10 },
  { hoursBeforeDeparture: 12, chargePercent: 25 },
  { hoursBeforeDeparture: 4, chargePercent: 50 },
  { hoursBeforeDeparture: 0, chargePercent: 100 },
];

const HOLD_MINUTES = 15;
/** How far ahead the timetable is sold. */
const SALE_DAYS = 90;

interface Hold {
  tripId: string;
  seats: string[];
  fares: Record<string, number>;
  expiresAt: Date;
  status: 'HELD' | 'CONFIRMED' | 'RELEASED';
  cancelled: Set<string>;
  pnr: string | null;
  transactionId: string | null;
}

/** Failures tests can inject; each is used once. */
export interface MockBusFaults {
  /** Supplier error on the next hold. */
  hold?: 'ERROR';
  /** PENDING: confirms but answers "pending" (lookup then finds it). FAILED: refuses. ERROR: throws before confirming. */
  confirm?: 'PENDING' | 'FAILED' | 'ERROR';
  cancel?: 'FAILED';
}

const state = { holds: new Map<string, Hold>(), byTransaction: new Map<string, string>(), faults: {} as MockBusFaults };

const cityOf = (code: string) => CITIES.find((c) => c.code === code);
const routeOf = (a: string, b: string) => ROUTES.find(([x, y]) => (x === a && y === b) || (x === b && y === a));
const nepalToday = (now = new Date()) => new Date(now.getTime() + 345 * 60_000).toISOString().slice(0, 10);
const roundFare = (n: number) => Math.round(n / 10) * 10;

function addMinutes(date: string, time: string, minutes: number): { date: string; time: string } {
  const t = new Date(new Date(`${date}T${time}:00Z`).getTime() + minutes * 60_000).toISOString();
  return { date: t.slice(0, 10), time: t.slice(11, 16) };
}

/** Deterministic "already sold elsewhere": about a third of the seats. */
function soldElsewhere(tripId: string, seat: string): boolean {
  return createHash('sha256').update(`${tripId}:${seat}`).digest()[0] < 85;
}

interface ParsedTrip {
  id: string;
  origin: string;
  destination: string;
  date: string;
  minutes: number;
  baseFare: number;
  service: Service;
}

function parseTripId(id: string): ParsedTrip | null {
  const m = /^MOCK-([A-Z]{3})-([A-Z]{3})-(\d{4})(\d{2})(\d{2})-([A-Z])$/.exec(id);
  if (!m) return null;
  const route = routeOf(m[1], m[2]);
  const service = SERVICES.find((s) => s.variant === m[6]);
  if (!route || !service || (service.minMinutes && route[2] < service.minMinutes)) return null;
  return { id, origin: m[1], destination: m[2], date: `${m[3]}-${m[4]}-${m[5]}`, minutes: route[2], baseFare: route[3], service };
}

function seatsOf(t: ParsedTrip): SupplierSeatLayout {
  const s = t.service;
  const fare = (mult: number) => roundFare(t.baseFare * s.fareMultiplier * mult);
  const seats: Omit<SupplierSeat, 'available'>[] = [];
  if (s.layout === 'SLEEPER') {
    // 1 + 2 berths per row, each berth two grid rows long; upper berths a little cheaper.
    for (const deck of ['LOWER', 'UPPER'] as const) {
      let n = 1;
      for (let r = 0; r < s.rows; r++) {
        for (const col of [0, 2, 3]) {
          seats.push({ number: `${deck[0]}${n++}`, deck, row: r * 2, col, kind: 'SLEEPER', womenOnly: false, fare: fare(deck === 'LOWER' ? 1.1 : 1) });
        }
      }
    }
    return { decks: [{ deck: 'LOWER', rows: s.rows * 2, cols: 4 }, { deck: 'UPPER', rows: s.rows * 2, cols: 4 }], seats: seats.map((x) => ({ ...x, available: true })) };
  }
  const cols = s.layout === '2+2' ? [0, 1, 3, 4] : [0, 1, 3];
  let n = 1;
  for (let r = 0; r < s.rows; r++) {
    for (const col of cols) {
      // Front row, door side: reserved for women.
      seats.push({ number: String(n++), deck: 'LOWER', row: r, col, kind: 'SEATER', womenOnly: r === 0 && col <= 1, fare: fare(1) });
    }
  }
  return { decks: [{ deck: 'LOWER', rows: s.rows, cols: cols[cols.length - 1] + 1 }], seats: seats.map((x) => ({ ...x, available: true })) };
}

function takenSeats(tripId: string, now = new Date()): Set<string> {
  const out = new Set<string>();
  for (const h of state.holds.values()) {
    if (h.tripId !== tripId) continue;
    if (h.status === 'CONFIRMED' || (h.status === 'HELD' && h.expiresAt > now)) for (const s of h.seats) if (!h.cancelled.has(s)) out.add(s);
  }
  return out;
}

function layoutWithAvailability(t: ParsedTrip): SupplierSeatLayout {
  const l = seatsOf(t);
  const taken = takenSeats(t.id);
  return { ...l, seats: l.seats.map((s) => ({ ...s, available: !soldElsewhere(t.id, s.number) && !taken.has(s.number) })) };
}

function points(city: string, date: string, time: string, offsets: number[]): BusPoint[] {
  const c = cityOf(city)!;
  return c.points.map((name, i) => ({ id: `${city}-${i + 1}`, name, time: addMinutes(date, time, offsets[i] ?? offsets[offsets.length - 1]).time, landmark: null }));
}

function toTrip(t: ParsedTrip): SupplierBusTrip {
  const s = t.service;
  const arr = addMinutes(t.date, s.time, t.minutes);
  const layout = layoutWithAvailability(t);
  const o = cityOf(t.origin)!;
  const d = cityOf(t.destination)!;
  return {
    supplierTripId: t.id,
    operatorCode: s.operatorCode,
    operatorName: s.operatorName,
    busType: s.busType,
    ac: s.ac,
    sleeper: s.layout === 'SLEEPER',
    origin: o.code,
    originName: o.name,
    destination: d.code,
    destinationName: d.name,
    departureDate: t.date,
    departureTime: s.time,
    arrivalDate: arr.date,
    arrivalTime: arr.time,
    durationMinutes: t.minutes,
    seatsAvailable: layout.seats.filter((x) => x.available).length,
    fareFrom: Math.min(...layout.seats.map((x) => x.fare)),
    currency: 'NPR',
    amenities: s.amenities,
    // Boarding: first stop at departure, then 20 and 35 minutes later. Dropping: the last stops before arrival.
    boardingPoints: points(t.origin, t.date, s.time, [0, 20, 35]),
    droppingPoints: points(t.destination, arr.date, arr.time, cityOf(t.destination)!.points.length === 3 ? [-40, -20, 0] : [-20, 0]),
    cancellationPolicy: POLICY,
  };
}

function code(prefix: string, n = 6) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return prefix + Array.from(randomBytes(n), (b) => A[b % A.length]).join('');
}

export class MockBusSupplier implements IBusSupplier {
  readonly code = 'mock-bus';
  readonly name = 'Test bus operator (mock)';
  readonly productType = 'BUS' as const;
  readonly capabilities: BusCapabilities = { holds: true, cancellation: true, partialCancellation: true, transactionLookup: true };

  /** Tests: clear holds and faults. */
  static reset() {
    state.holds.clear();
    state.byTransaction.clear();
    state.faults = {};
  }

  /** Tests: make the next call(s) fail. */
  static injectFaults(f: MockBusFaults) {
    state.faults = { ...state.faults, ...f };
  }

  mode(): SupplierMode {
    return 'mock';
  }

  isConfigured(): boolean {
    return true;
  }

  /** Booking calls are logged like a real operator API's, so Operations sees them on the booking. */
  private async logged<T>(operation: string, bookingId: string, request: unknown, fn: () => Promise<T>): Promise<T> {
    const t0 = Date.now();
    try {
      const out = await fn();
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: out, durationMs: Date.now() - t0 });
      return out;
    } catch (e) {
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: null, durationMs: Date.now() - t0, error: e as Error });
      throw e;
    }
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return { ok: true, latencyMs: 0, message: 'Test inventory: generated timetable, no real operator' };
  }

  async listCities(): Promise<BusCity[]> {
    return CITIES.map(({ code, name }) => ({ code, name }));
  }

  async search(q: BusSearchQuery): Promise<BusSearchResult> {
    const route = routeOf(q.origin, q.destination);
    const today = nepalToday();
    const last = addMinutes(today, '00:00', SALE_DAYS * 1440).date;
    if (!route || q.date < today || q.date > last) return { trips: [], droppedItems: 0, warnings: [] };
    const trips: SupplierBusTrip[] = [];
    for (const s of SERVICES) {
      const t = parseTripId(`MOCK-${q.origin}-${q.destination}-${q.date.replace(/-/g, '')}-${s.variant}`);
      if (!t) continue;
      // Sales close 30 minutes before departure.
      if (hoursUntilDeparture(t.date, s.time) < 0.5) continue;
      trips.push(toTrip(t));
    }
    return { trips, droppedItems: 0, warnings: [] };
  }

  private trip(id: string): ParsedTrip {
    const t = parseTripId(id);
    if (!t) throw new AppError('SEAT_UNAVAILABLE', 'This bus is no longer available. Please search again.');
    return t;
  }

  async getSeatLayout(supplierTripId: string): Promise<SupplierSeatLayout> {
    return layoutWithAvailability(this.trip(supplierTripId));
  }

  async holdSeats(r: BusHoldRequest): Promise<BusHoldResult> {
    return this.logged('hold', r.bookingId, r, () => this.holdSeatsNow(r));
  }

  private async holdSeatsNow(r: BusHoldRequest): Promise<BusHoldResult> {
    if (state.faults.hold) {
      delete state.faults.hold;
      throw new AppError('PROVIDER_UNAVAILABLE', 'Test operator: simulated outage while holding seats');
    }
    const t = this.trip(r.supplierTripId);
    if (hoursUntilDeparture(t.date, t.service.time) < 0.5) throw new AppError('SEAT_UNAVAILABLE', 'Sales for this bus have closed.');
    const trip = toTrip(t);
    if (!trip.boardingPoints.some((p) => p.id === r.boardingPointId)) throw new AppError('VALIDATION_ERROR', 'Unknown boarding point');
    if (!trip.droppingPoints.some((p) => p.id === r.droppingPointId)) throw new AppError('VALIDATION_ERROR', 'Unknown dropping point');
    const layout = layoutWithAvailability(t);
    const fares: Record<string, number> = {};
    for (const p of r.passengers) {
      const seat = layout.seats.find((s) => s.number === p.seatNumber);
      if (!seat) throw new AppError('VALIDATION_ERROR', `Seat ${p.seatNumber} doesn't exist on this bus`);
      if (!seat.available) throw new AppError('SEAT_UNAVAILABLE', `Seat ${p.seatNumber} has just been taken. Please choose another.`, { seat: p.seatNumber });
      if (seat.womenOnly && p.gender !== 'FEMALE') throw new AppError('VALIDATION_ERROR', `Seat ${p.seatNumber} is reserved for women.`);
      fares[p.seatNumber] = seat.fare;
    }
    const ref = code('MH');
    const expiresAt = new Date(Date.now() + HOLD_MINUTES * 60_000);
    state.holds.set(ref, { tripId: t.id, seats: r.passengers.map((p) => p.seatNumber), fares, expiresAt, status: 'HELD', cancelled: new Set(), pnr: null, transactionId: null });
    return { holdReference: ref, holdExpiresAt: expiresAt, seatFares: Object.entries(fares).map(([seatNumber, fare]) => ({ seatNumber, fare })) };
  }

  async releaseHold(holdReference: string): Promise<void> {
    const h = state.holds.get(holdReference);
    if (h && h.status === 'HELD') h.status = 'RELEASED';
  }

  private result(h: Hold): BusConfirmResult {
    return { outcome: 'CONFIRMED', pnr: h.pnr, tickets: h.seats.map((s) => ({ seatNumber: s, ticketNumber: `${h.pnr}-${s}` })), message: null };
  }

  async confirm(r: BusConfirmRequest): Promise<BusConfirmResult> {
    return this.logged('confirm', r.bookingId, r, () => this.confirmNow(r));
  }

  private async confirmNow(r: BusConfirmRequest): Promise<BusConfirmResult> {
    const fault = state.faults.confirm;
    if (fault) delete state.faults.confirm;
    if (fault === 'ERROR') throw new AppError('PROVIDER_TIMEOUT', 'Test operator: simulated timeout while confirming');
    const done = state.byTransaction.get(r.transactionId);
    if (done) return this.result(state.holds.get(done)!);
    const h = state.holds.get(r.holdReference);
    if (!h || h.status !== 'HELD') return { outcome: 'FAILED', pnr: null, tickets: [], message: 'Hold not found or released' };
    if (fault === 'FAILED') return { outcome: 'FAILED', pnr: null, tickets: [], message: 'Test operator: simulated refusal' };
    // An expired hold is confirmed if nobody took the seats meanwhile (as most operators do).
    if (h.expiresAt <= new Date()) {
      const taken = takenSeats(h.tripId);
      if (h.seats.some((s) => taken.has(s))) return { outcome: 'FAILED', pnr: null, tickets: [], message: 'Hold expired and the seats were sold' };
    }
    h.status = 'CONFIRMED';
    h.pnr = code('TB');
    h.transactionId = r.transactionId;
    state.byTransaction.set(r.transactionId, r.holdReference);
    if (fault === 'PENDING') return { outcome: 'PENDING', pnr: null, tickets: [], message: 'Test operator: confirmation pending' };
    return this.result(h);
  }

  async lookupConfirmation(transactionId: string): Promise<BusConfirmResult | null> {
    const ref = state.byTransaction.get(transactionId);
    return ref ? this.result(state.holds.get(ref)!) : null;
  }

  async cancel(r: BusCancelRequest): Promise<BusCancelResult> {
    return this.logged('cancel', r.bookingId, r, () => this.cancelNow(r));
  }

  private async cancelNow(r: BusCancelRequest): Promise<BusCancelResult> {
    if (state.faults.cancel) {
      delete state.faults.cancel;
      return { outcome: 'FAILED', charge: 0, refundAmount: 0, cancellationReference: null, message: 'Test operator: simulated refusal' };
    }
    const h = [...state.holds.values()].find((x) => x.pnr === r.pnr && x.status === 'CONFIRMED');
    if (!h) return { outcome: 'FAILED', charge: 0, refundAmount: 0, cancellationReference: null, message: 'Ticket not found' };
    const bad = r.seatNumbers.filter((s) => !h.seats.includes(s) || h.cancelled.has(s));
    if (bad.length || !r.seatNumbers.length) return { outcome: 'FAILED', charge: 0, refundAmount: 0, cancellationReference: null, message: `Seat(s) not on this ticket: ${bad.join(', ')}` };
    const t = this.trip(h.tripId);
    const pct = cancellationChargePercent(POLICY, hoursUntilDeparture(t.date, t.service.time));
    if (pct === null) return { outcome: 'FAILED', charge: 0, refundAmount: 0, cancellationReference: null, message: 'Too close to departure to cancel' };
    const gross = r.seatNumbers.reduce((n, s) => n + h.fares[s], 0);
    const charge = Math.round(gross * pct) / 100;
    r.seatNumbers.forEach((s) => h.cancelled.add(s));
    return { outcome: 'CANCELLED', charge, refundAmount: Math.round((gross - charge) * 100) / 100, cancellationReference: code('MC'), message: null };
  }
}
