import { createHash } from 'node:crypto';
import type { BoardType, SupplierMode } from '@yatrahyve/shared';
import { AppError } from '../../../core/errors';
import { recordInProcessCall } from '../../../core/http-client';
import type { HealthCheckResult } from '../../suppliers/types';
import type {
  HotelCancellationQuoteResult,
  HotelCancellationResult,
  HotelCapabilities,
  IHotelSupplier,
  RateCheckResult,
  SupplierCancellationCharge,
  SupplierHotelAvailability,
  SupplierHotelBookingRequest,
  SupplierHotelBookingResult,
  SupplierHotelContent,
  SupplierHotelDestination,
  SupplierHotelSearch,
  SupplierHotelSearchResult,
  SupplierRate,
  SupplierRoomOccupancy,
} from '../types';

/**
 * TEST INVENTORY — not a real hotel supplier.
 *
 * No bedbank or channel manager has been chosen yet (docs/hotels.md), so this supplier sells made-up hotels ("Test …")
 * in real destinations, with rooms, boards, cancellation deadlines and prices derived from the hotel and the dates
 * (the same search gives the same rates). Prices are in US dollars so the exchange-rate path is used; Dubai adds a
 * tourism tax paid at the hotel. Photos are drawn placeholders. Mode `mock`: Operations shows it as test inventory,
 * every rate and booking carries `testInventory`, and the API refuses to run it in production.
 *
 * Rate keys carry the rate itself, so a restart doesn't lose them; bookings live in this process only (shared by every
 * instance of the class), which a real supplier wouldn't do.
 */

const hash = (s: string) => createHash('sha256').update(s).digest();
const n32 = (s: string) => hash(s).readUInt32BE(0);
const r2 = (n: number) => Math.round(n * 100) / 100;

interface Destination {
  code: string;
  name: string;
  country: string;
  /** Price level against Kathmandu. */
  factor: number;
  /** Hotel local time against UTC, minutes. */
  utcOffsetMinutes: number;
  lat: number;
  lng: number;
  areas: string[];
  /** Paid at the hotel, per room per night. */
  localTax?: { amount: number; currency: string; name: string };
}

const DESTINATIONS: Destination[] = [
  { code: 'KTM', name: 'Kathmandu', country: 'NP', factor: 1, utcOffsetMinutes: 345, lat: 27.71, lng: 85.32, areas: ['Thamel', 'Durbar Marg', 'Lazimpat', 'Boudha', 'Patan'] },
  { code: 'PKR', name: 'Pokhara', country: 'NP', factor: 0.95, utcOffsetMinutes: 345, lat: 28.21, lng: 83.96, areas: ['Lakeside', 'Damside', 'Sarangkot', 'Khapaudi'] },
  { code: 'CTW', name: 'Chitwan (Sauraha)', country: 'NP', factor: 0.9, utcOffsetMinutes: 345, lat: 27.58, lng: 84.5, areas: ['Sauraha', 'Riverside', 'Bachhauli'] },
  { code: 'DEL', name: 'New Delhi', country: 'IN', factor: 1.1, utcOffsetMinutes: 330, lat: 28.61, lng: 77.21, areas: ['Connaught Place', 'Aerocity', 'Karol Bagh', 'Paharganj'] },
  { code: 'DXB', name: 'Dubai', country: 'AE', factor: 1.8, utcOffsetMinutes: 240, lat: 25.2, lng: 55.27, areas: ['Deira', 'Downtown', 'Dubai Marina', 'Al Barsha'], localTax: { amount: 15, currency: 'AED', name: 'Tourism Dirham' } },
  { code: 'BKK', name: 'Bangkok', country: 'TH', factor: 1.2, utcOffsetMinutes: 420, lat: 13.75, lng: 100.5, areas: ['Sukhumvit', 'Silom', 'Riverside', 'Khao San'] },
  { code: 'SIN', name: 'Singapore', country: 'SG', factor: 2.2, utcOffsetMinutes: 480, lat: 1.29, lng: 103.85, areas: ['Marina Bay', 'Orchard', 'Chinatown', 'Little India'] },
  { code: 'KUL', name: 'Kuala Lumpur', country: 'MY', factor: 1.1, utcOffsetMinutes: 480, lat: 3.14, lng: 101.69, areas: ['Bukit Bintang', 'KLCC', 'Chinatown'] },
  { code: 'LON', name: 'London', country: 'GB', factor: 2.5, utcOffsetMinutes: 0, lat: 51.51, lng: -0.13, areas: ['Paddington', 'Kensington', 'Southwark', 'Bloomsbury'] },
];
const DEST = new Map(DESTINATIONS.map((d) => [d.code, d]));

const NAMES = ['Courtyard Inn', 'Heritage Hotel', 'Grand Palace', 'Garden Guest House', 'Boutique Residency', 'Riverside Lodge'];
const STARS = [3, 4, 5, 2, 4, 3];
const STAR_BASE: Record<number, number> = { 2: 22, 3: 40, 4: 78, 5: 150 };

interface Hotel {
  id: string;
  dest: Destination;
  name: string;
  stars: number;
  area: string;
  seed: number;
}

const HOTELS: Hotel[] = DESTINATIONS.flatMap((d) =>
  NAMES.slice(0, d.areas.length + 1).map((n, i) => ({ id: `${d.code}-${i + 1}`, dest: d, name: `Test ${d.areas[i % d.areas.length]} ${n}`, stars: STARS[i], area: d.areas[i % d.areas.length], seed: n32(`${d.code}-${i + 1}`) })),
);
const HOTEL = new Map(HOTELS.map((h) => [h.id, h]));

interface RoomType {
  code: 'STD' | 'DLX' | 'FAM';
  name: string;
  beds: string;
  maxAdults: number;
  maxChildren: number;
  maxGuests: number;
  factor: number;
  minStars: number;
}
const ROOMS: RoomType[] = [
  { code: 'STD', name: 'Standard Room', beds: '1 double bed or 2 single beds', maxAdults: 2, maxChildren: 1, maxGuests: 3, factor: 1, minStars: 2 },
  { code: 'DLX', name: 'Deluxe Room', beds: '1 king bed', maxAdults: 3, maxChildren: 2, maxGuests: 4, factor: 1.4, minStars: 3 },
  { code: 'FAM', name: 'Family Suite', beds: '1 king bed and 2 single beds', maxAdults: 4, maxChildren: 3, maxGuests: 6, factor: 2.1, minStars: 3 },
];
const ROOM = new Map(ROOMS.map((r) => [r.code, r]));

const boardsFor = (stars: number): BoardType[] => (stars <= 3 ? ['ROOM_ONLY', 'BED_AND_BREAKFAST'] : ['BED_AND_BREAKFAST', 'HALF_BOARD']);
const BOARD_SUPPLEMENT: Partial<Record<BoardType, number>> = { BED_AND_BREAKFAST: 7, HALF_BOARD: 18 };

function amenities(h: Hotel): string[] {
  const out = ['Free Wi-Fi', '24-hour front desk'];
  if (h.stars >= 3) out.push('Restaurant', 'Airport transfer (extra charge)');
  if (h.seed % 2 === 0) out.push('Free parking');
  if (h.stars >= 4) out.push('Fitness centre', 'Room service', 'Bar');
  if (h.stars >= 5) out.push('Spa', 'Swimming pool', 'Concierge');
  if (h.seed % 3 === 0) out.push('Garden');
  return out;
}

/** A drawn placeholder photo (no external images in test inventory). */
function photo(h: Hotel, i: number, caption: string): { url: string; caption: string } {
  const hue = (h.seed + i * 47) % 360;
  const towers = [0, 1, 2, 3].map((k) => {
    const w = 90 + ((h.seed >> (k * 3)) % 70);
    const ht = 150 + ((h.seed >> (k * 4)) % 180);
    return `<rect x='${80 + k * 165}' y='${430 - ht}' width='${w}' height='${ht}' rx='6' fill='white' opacity='.${18 + k * 4}'/>`;
  });
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 800 500'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>` +
    `<stop offset='0' stop-color='hsl(${hue},55%,66%)'/><stop offset='1' stop-color='hsl(${(hue + 40) % 360},50%,30%)'/></linearGradient></defs>` +
    `<rect width='800' height='500' fill='url(#g)'/>${towers.join('')}<rect y='430' width='800' height='70' fill='black' opacity='.18'/>` +
    `<text x='32' y='474' font-family='Helvetica,Arial,sans-serif' font-size='26' fill='white'>Test photo · ${caption}</text></svg>`;
  return { url: `data:image/svg+xml,${encodeURIComponent(svg)}`, caption };
}

function content(h: Hotel): SupplierHotelContent {
  const d = h.dest;
  return {
    hotelId: h.id,
    name: h.name,
    stars: h.stars,
    description: `${h.name} is a made-up ${h.stars}-star hotel in ${h.area}, ${d.name}, from the test hotel supplier. Rooms, prices and policies are realistic but nothing here can be stayed in: bookings are test bookings.`,
    address: `${10 + (h.seed % 90)} Test Street, ${h.area}, ${d.name}`,
    area: h.area,
    city: d.name,
    country: d.country,
    phone: `+000 ${(h.seed % 9000) + 1000} ${(h.seed % 900) + 100}`,
    location: { lat: r2(d.lat + ((h.seed % 200) - 100) / 4000), lng: r2(d.lng + (((h.seed >> 8) % 200) - 100) / 4000) },
    photos: ['Exterior', 'Room', 'Lobby', h.stars >= 5 ? 'Pool' : 'Restaurant'].map((c, i) => photo(h, i, c)),
    amenities: amenities(h),
    guestRating: r2(6.8 + (h.seed % 30) / 10 + (h.stars - 3) * 0.2) > 9.8 ? 9.8 : r2(6.8 + (h.seed % 30) / 10 + (h.stars - 3) * 0.2),
    checkInFrom: '14:00',
    checkOutUntil: '12:00',
    policies: ['Photo ID (passport for foreign guests) is required at check-in.', 'Children of every age are welcome; cots on request.', 'No pets.'],
  };
}

// ---------------------------------------------------------------- rates

interface RateSpec {
  h: string;
  r: RoomType['code'];
  b: BoardType;
  /** Free cancellation (refundable) or not. */
  f: boolean;
  ci: string;
  co: string;
  rooms: SupplierRoomOccupancy[];
  nat: string;
}

const encodeKey = (s: RateSpec) => `MH1.${Buffer.from(JSON.stringify(s)).toString('base64url')}`;
function decodeKey(key: string): RateSpec | null {
  if (!key.startsWith('MH1.')) return null;
  try {
    return JSON.parse(Buffer.from(key.slice(4), 'base64url').toString()) as RateSpec;
  } catch {
    return null;
  }
}

const dayMs = 86_400_000;
const dates = (ci: string, co: string) => {
  const out: string[] = [];
  for (let t = Date.parse(`${ci}T00:00:00Z`); t < Date.parse(`${co}T00:00:00Z`); t += dayMs) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
/** Noon local time at the hotel on `date` minus `daysBefore`, as an instant. */
const localNoon = (d: Destination, date: string, daysBefore: number) => new Date(Date.parse(`${date}T12:00:00Z`) - daysBefore * dayMs - d.utcOffsetMinutes * 60_000);

const fits = (room: RoomType, o: SupplierRoomOccupancy) => o.adults <= room.maxAdults && o.childAges.length <= room.maxChildren && o.adults + o.childAges.length <= room.maxGuests;

/** One room's price for one night (USD). */
function nightPrice(h: Hotel, room: RoomType, board: BoardType, o: SupplierRoomOccupancy, date: string): number {
  const base = STAR_BASE[h.stars] * h.dest.factor * (1 + (h.seed % 17) / 100);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const season = weekday === 5 || weekday === 6 ? 1.1 : 1;
  const children = o.childAges.filter((a) => a >= 2).length;
  const supplement = (BOARD_SUPPLEMENT[board] ?? 0) * (o.adults + children * 0.5);
  return base * room.factor * season + base * 0.15 * children + supplement;
}

/** The rate for a spec now (null = not sold). `bump`: the test price increase per room. */
function buildRate(spec: RateSpec, bump = 0, at = Date.now()): SupplierRate | null {
  const h = HOTEL.get(spec.h);
  const room = ROOM.get(spec.r);
  if (!h || !room || room.minStars > h.stars || !boardsFor(h.stars).includes(spec.b)) return null;
  if (!spec.rooms.every((o) => fits(room, o))) return null;
  const nights = dates(spec.ci, spec.co);
  if (!nights.length || localNoon(h.dest, spec.ci, 0).getTime() < at) return null;
  // Some rooms are sold out on some dates (the same each time).
  const left = n32(`${spec.h}:${spec.r}:${spec.ci}`) % 9;
  if (left === 0 && spec.r !== 'STD') return null;
  const factor = spec.f ? 1 : 0.88;
  const roomTotals = spec.rooms.map((o) => r2(nights.reduce((sum, d) => sum + nightPrice(h, room, spec.b, o, d), 0) * factor + bump));
  const total = r2(roomTotals.reduce((a, b) => a + b, 0));
  const firstNight = r2(spec.rooms.reduce((sum, o) => sum + nightPrice(h, room, spec.b, o, spec.ci) * factor, 0));
  const cancellation: SupplierCancellationCharge[] = spec.f
    ? [
        { from: localNoon(h.dest, spec.ci, 3), amount: Math.min(firstNight, total) },
        { from: localNoon(h.dest, spec.ci, 1), amount: total },
      ]
    : [{ from: new Date(at - 60_000), amount: total }];
  return {
    rateKey: encodeKey(spec),
    expiresAt: new Date(at + 30 * 60_000),
    roomName: room.name,
    beds: room.beds,
    board: spec.b,
    refundable: spec.f,
    cancellation,
    total,
    currency: 'USD',
    roomTotals,
    roomsLeft: left < 4 ? left + 1 : null,
    payAtHotel: h.dest.localTax ? { amount: h.dest.localTax.amount * nights.length * spec.rooms.length, currency: h.dest.localTax.currency } : null,
  };
}

function ratesFor(h: Hotel, q: SupplierHotelSearch, bump: number): SupplierRate[] {
  const out: SupplierRate[] = [];
  for (const room of ROOMS) {
    for (const b of boardsFor(h.stars)) {
      for (const f of [true, false]) {
        const rate = buildRate({ h: h.id, r: room.code, b, f, ci: q.checkIn, co: q.checkOut, rooms: q.rooms, nat: q.nationality }, bump);
        if (rate) out.push(rate);
      }
    }
  }
  return out.sort((a, b) => a.total - b.total);
}

// ---------------------------------------------------------------- state (tests can inject faults)

export interface MockHotelFaults {
  search?: 'ERROR';
  /** From now on (until reset) every room costs this many dollars more for the stay. */
  priceIncrease?: number;
  /** Next rate check finds the room sold out. */
  gone?: boolean;
  /** Next booking: TIMEOUT books it but answers with a timeout; FAILED refuses; PENDING confirms on the next lookup. */
  book?: 'TIMEOUT' | 'FAILED' | 'PENDING';
  cancel?: 'FAILED';
}

interface Booking {
  id: string;
  reference: string;
  spec: RateSpec;
  total: number;
  cancellation: SupplierCancellationCharge[];
  status: 'CONFIRMED' | 'PENDING' | 'CANCELLED';
  hotelConfirmation: string;
}
const state = { bookings: new Map<string, Booking>(), faults: {} as MockHotelFaults };

const resultOf = (b: Booking, message: string | null = null): SupplierHotelBookingResult => ({
  status: b.status,
  bookingId: b.id,
  hotelConfirmation: b.status === 'PENDING' ? null : b.hotelConfirmation,
  total: b.total,
  currency: 'USD',
  message,
});

/** A pending booking is confirmed the next time anyone looks. */
function settle(b: Booking) {
  if (b.status === 'PENDING') b.status = 'CONFIRMED';
  return b;
}

export class MockHotelSupplier implements IHotelSupplier {
  readonly code = 'mock-hotels';
  readonly name = 'Test hotels (mock)';
  readonly productType = 'HOTEL' as const;
  readonly capabilities: HotelCapabilities = { bookingLookup: true, cancellation: true };

  /** Tests: forget bookings and faults. */
  static reset() {
    state.bookings.clear();
    state.faults = {};
  }
  static inject(f: MockHotelFaults) {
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
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: operation === 'search' ? { hotels: (out as SupplierHotelSearchResult).hotels.length } : out, durationMs: Date.now() - t0 });
      return out;
    } catch (e) {
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: null, durationMs: Date.now() - t0, error: e as Error });
      throw e;
    }
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return { ok: true, latencyMs: 0, message: 'Test inventory: made-up hotels; nothing real is booked' };
  }

  async destinations(): Promise<SupplierHotelDestination[]> {
    return DESTINATIONS.map((d) => ({ code: d.code, name: d.name, country: d.country, hotels: HOTELS.filter((h) => h.dest === d).length }));
  }

  async hotel(hotelId: string): Promise<SupplierHotelContent | null> {
    const h = HOTEL.get(hotelId);
    return h ? content(h) : null;
  }

  async search(q: SupplierHotelSearch): Promise<SupplierHotelSearchResult> {
    return this.call('search', q, () => {
      if (state.faults.search) {
        delete state.faults.search;
        throw new AppError('PROVIDER_UNAVAILABLE', 'Test supplier: simulated outage during search');
      }
      const d = DEST.get(q.destination);
      if (!d) return { hotels: [], droppedItems: 0, warnings: [`Unknown destination ${q.destination}`] };
      const hotels: SupplierHotelAvailability[] = [];
      for (const h of HOTELS.filter((x) => x.dest === d && (!q.hotelIds || q.hotelIds.includes(x.id)))) {
        const rates = ratesFor(h, q, state.faults.priceIncrease ?? 0);
        if (rates.length) hotels.push({ hotel: content(h), rates });
      }
      return { hotels, droppedItems: 0, warnings: [] };
    });
  }

  async checkRate(rateKey: string): Promise<RateCheckResult> {
    return this.call('checkRate', { rateKey }, (): RateCheckResult => {
      const spec = decodeKey(rateKey);
      if (state.faults.gone) {
        delete state.faults.gone;
        return { status: 'GONE', message: 'This room has just sold out.' };
      }
      const rate = spec ? buildRate(spec, state.faults.priceIncrease ?? 0) : null;
      return rate ? { status: 'AVAILABLE', rate } : { status: 'GONE', message: 'This room is no longer available.' };
    });
  }

  async book(r: SupplierHotelBookingRequest): Promise<SupplierHotelBookingResult> {
    return this.call(
      'book',
      r,
      (): SupplierHotelBookingResult => {
        const existing = [...state.bookings.values()].find((b) => b.reference === r.reference && b.status !== 'CANCELLED');
        if (existing) return resultOf(settle(existing));
        const spec = decodeKey(r.rateKey);
        const rate = spec ? buildRate(spec, state.faults.priceIncrease ?? 0) : null;
        const fault = state.faults.book;
        delete state.faults.book;
        if (!spec || !rate || fault === 'FAILED') return { status: 'FAILED', bookingId: null, hotelConfirmation: null, total: null, currency: null, message: 'The hotel has no rooms left at this rate.', retryable: false };
        if (r.currency !== rate.currency || Math.abs(rate.total - r.expectedTotal) > 0.009) {
          return { status: 'PRICE_CHANGED', bookingId: null, hotelConfirmation: null, total: rate.total, currency: rate.currency, message: `The rate is now ${rate.currency} ${rate.total}.` };
        }
        if (r.rooms.length !== spec.rooms.length) throw new AppError('VALIDATION_ERROR', 'Test supplier: the rooms don’t match the rate');
        const id = `HTL-${(n32(`${r.reference}:${Date.now()}`) % 9_000_000) + 1_000_000}`;
        const b: Booking = {
          id,
          reference: r.reference,
          spec,
          total: rate.total,
          cancellation: rate.cancellation,
          status: fault === 'PENDING' ? 'PENDING' : 'CONFIRMED',
          hotelConfirmation: `TC${(n32(id) % 900_000) + 100_000}`,
        };
        state.bookings.set(id, b);
        if (fault === 'TIMEOUT') throw new AppError('PROVIDER_TIMEOUT', 'Test supplier: the booking was made but the answer timed out');
        return resultOf(b, fault === 'PENDING' ? 'On request: the hotel has not confirmed yet' : null);
      },
      r.bookingId,
    );
  }

  async getBooking(supplierBookingId: string): Promise<SupplierHotelBookingResult | null> {
    const b = state.bookings.get(supplierBookingId);
    return b ? resultOf(settle(b)) : null;
  }

  async findBooking(reference: string): Promise<SupplierHotelBookingResult | null> {
    const b = [...state.bookings.values()].find((x) => x.reference === reference);
    return b ? resultOf(settle(b)) : null;
  }

  private chargeNow(b: Booking, at = Date.now()) {
    let charge = 0;
    for (const c of b.cancellation) if (c.from.getTime() <= at) charge = c.amount;
    return r2(Math.min(charge, b.total));
  }

  async quoteCancellation(supplierBookingId: string): Promise<HotelCancellationQuoteResult> {
    return this.call('quoteCancellation', { supplierBookingId }, (): HotelCancellationQuoteResult => {
      const b = state.bookings.get(supplierBookingId);
      if (!b) return { allowed: false, reason: 'The supplier has no such booking.' };
      if (b.status === 'CANCELLED') return { allowed: false, reason: 'This booking is already cancelled.' };
      if (localNoon(HOTEL.get(b.spec.h)!.dest, b.spec.co, 0).getTime() < Date.now()) return { allowed: false, reason: 'The stay is over.' };
      const charge = this.chargeNow(b);
      return { allowed: true, charge, refund: r2(b.total - charge), currency: 'USD' };
    });
  }

  async cancel(supplierBookingId: string): Promise<HotelCancellationResult> {
    return this.call('cancel', { supplierBookingId }, (): HotelCancellationResult => {
      const b = state.bookings.get(supplierBookingId);
      if (state.faults.cancel) {
        delete state.faults.cancel;
        return { status: 'FAILED', charge: 0, refund: 0, currency: 'USD', cancellationReference: null, message: 'Test supplier: the hotel refused the cancellation' };
      }
      if (!b || b.status === 'CANCELLED') return { status: 'FAILED', charge: 0, refund: 0, currency: 'USD', cancellationReference: null, message: 'Nothing to cancel' };
      const charge = this.chargeNow(b);
      b.status = 'CANCELLED';
      return { status: 'CANCELLED', charge, refund: r2(b.total - charge), currency: 'USD', cancellationReference: `CXL-${n32(`cxl:${b.id}`) % 1_000_000}`, message: null };
    });
  }
}
