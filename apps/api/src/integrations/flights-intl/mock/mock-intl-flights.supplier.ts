import { createHash, randomUUID } from 'node:crypto';
import type { CabinClass, SupplierMode } from '@yatrahyve/shared';
import { AppError } from '../../../core/errors';
import { recordInProcessCall } from '../../../core/http-client';
import type { HealthCheckResult } from '../../suppliers/types';
import type {
  CancellationConfirmResult,
  CancellationQuoteResult,
  CreateOrderRequest,
  IIntlFlightSupplier,
  IntlFlightCapabilities,
  IntlSupplierSearch,
  PriceCheckResult,
  SupplierOffer,
  SupplierOrderResult,
  SupplierPlace,
  SupplierSearchResult,
  SupplierSegment,
  SupplierSlice,
  TicketOrderRequest,
} from '../types';

/**
 * TEST INVENTORY — not a real flight supplier.
 *
 * No GDS or aggregator has been chosen yet (docs/international-flights.md), so this supplier sells a made-up network
 * of four test airlines ("Test …", codes T1–T4) between real airports, with schedules, connections and fares derived
 * from the route and date (the same search gives the same flights). Prices are in US dollars so the exchange-rate
 * path is used. Tickets it issues are numbered 999… and can't be used to travel. Mode `mock`: Operations shows it as
 * test inventory, every offer and booking carries `testInventory`, and the API refuses to run it in production.
 *
 * Offer ids carry the itinerary itself, so a restart doesn't lose them; orders live in this process only (shared by
 * every instance of the class), which a real supplier wouldn't do.
 */

type Airport = SupplierPlace & { lat: number; lon: number; utcOffsetMinutes: number };
const ap = (code: string, name: string, city: string, country: string, lat: number, lon: number, offset: number): Airport => ({ code, name, city, country, lat, lon, utcOffsetMinutes: offset });

export const MOCK_INTL_AIRPORTS: Airport[] = [
  ap('KTM', 'Tribhuvan International', 'Kathmandu', 'NP', 27.7, 85.36, 345),
  ap('BWA', 'Gautam Buddha International', 'Bhairahawa', 'NP', 27.51, 83.42, 345),
  ap('PKR', 'Pokhara International', 'Pokhara', 'NP', 28.2, 83.98, 345),
  ap('DEL', 'Indira Gandhi International', 'Delhi', 'IN', 28.56, 77.1, 330),
  ap('BOM', 'Chhatrapati Shivaji Maharaj International', 'Mumbai', 'IN', 19.09, 72.87, 330),
  ap('BLR', 'Kempegowda International', 'Bengaluru', 'IN', 13.2, 77.7, 330),
  ap('DAC', 'Hazrat Shahjalal International', 'Dhaka', 'BD', 23.84, 90.4, 360),
  ap('CMB', 'Bandaranaike International', 'Colombo', 'LK', 7.18, 79.88, 330),
  ap('DXB', 'Dubai International', 'Dubai', 'AE', 25.25, 55.36, 240),
  ap('DOH', 'Hamad International', 'Doha', 'QA', 25.27, 51.61, 180),
  ap('RUH', 'King Khalid International', 'Riyadh', 'SA', 24.96, 46.7, 180),
  ap('KWI', 'Kuwait International', 'Kuwait City', 'KW', 29.24, 47.97, 180),
  ap('BKK', 'Suvarnabhumi', 'Bangkok', 'TH', 13.69, 100.75, 420),
  ap('SIN', 'Changi', 'Singapore', 'SG', 1.36, 103.99, 480),
  ap('KUL', 'Kuala Lumpur International', 'Kuala Lumpur', 'MY', 2.75, 101.71, 480),
  ap('HKG', 'Hong Kong International', 'Hong Kong', 'HK', 22.31, 113.91, 480),
  ap('PVG', 'Pudong International', 'Shanghai', 'CN', 31.14, 121.81, 480),
  ap('ICN', 'Incheon International', 'Seoul', 'KR', 37.46, 126.44, 540),
  ap('NRT', 'Narita International', 'Tokyo', 'JP', 35.77, 140.39, 540),
  ap('SYD', 'Sydney Kingsford Smith', 'Sydney', 'AU', -33.94, 151.18, 600),
  ap('MEL', 'Melbourne Tullamarine', 'Melbourne', 'AU', -37.67, 144.84, 600),
  ap('IST', 'Istanbul Airport', 'Istanbul', 'TR', 41.26, 28.74, 180),
  ap('FRA', 'Frankfurt Airport', 'Frankfurt', 'DE', 50.04, 8.56, 60),
  ap('CDG', 'Charles de Gaulle', 'Paris', 'FR', 49.01, 2.55, 60),
  ap('LHR', 'Heathrow', 'London', 'GB', 51.47, -0.45, 0),
  ap('JFK', 'John F. Kennedy International', 'New York', 'US', 40.64, -73.78, -300),
  ap('YYZ', 'Toronto Pearson International', 'Toronto', 'CA', 43.68, -79.63, -300),
];
const AIRPORT = new Map(MOCK_INTL_AIRPORTS.map((a) => [a.code, a]));

/** Test airlines, each with its hub and the airports it flies to from there (both ways). */
const CARRIERS = [
  { code: 'T1', name: 'Test Himalaya Airways', hub: 'KTM', to: ['DEL', 'DXB', 'DOH', 'BKK', 'SIN', 'KUL', 'HKG', 'ICN', 'NRT', 'DAC', 'CMB', 'PVG', 'BWA', 'PKR'] },
  { code: 'T2', name: 'Test Gulf Wings', hub: 'DXB', to: ['KTM', 'DEL', 'BOM', 'LHR', 'JFK', 'FRA', 'CDG', 'IST', 'SYD', 'RUH', 'KWI', 'YYZ', 'DOH'] },
  { code: 'T3', name: 'Test Lion Connect', hub: 'SIN', to: ['KTM', 'SYD', 'MEL', 'HKG', 'ICN', 'NRT', 'KUL', 'BKK', 'DEL', 'LHR'] },
  { code: 'T4', name: 'Test Ganga Air', hub: 'DEL', to: ['KTM', 'BOM', 'BLR', 'LHR', 'FRA', 'YYZ', 'JFK', 'DXB', 'BWA'] },
] as const;
type Carrier = (typeof CARRIERS)[number];
const CARRIER = new Map<string, Carrier>(CARRIERS.map((c) => [c.code, c]));

const CABIN_FACTOR: Record<CabinClass, number> = { ECONOMY: 1, PREMIUM_ECONOMY: 1.6, BUSINESS: 3.2, FIRST: 5 };
const OFFER_MINUTES = 30;
const HOLD_HOURS = 2;
const VOID_HOURS = 24;

const hash = (s: string) => createHash('sha256').update(s).digest();
const r2 = (n: number) => Math.round(n * 100) / 100;

function km(a: Airport, b: Airport) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
const flightMinutes = (a: Airport, b: Airport) => Math.round((40 + km(a, b) / 13.5) / 5) * 5;

/** Local wall-clock date and time at an airport for a UTC instant (offsets are fixed; no summer time). */
function local(utcMs: number, airport: Airport) {
  const iso = new Date(utcMs + airport.utcOffsetMinutes * 60_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
const utcOf = (date: string, time: string, airport: Airport) => Date.parse(`${date}T${time}:00Z`) - airport.utcOffsetMinutes * 60_000;

/** A carrier's flights on one link: up to two a day at fixed local times, flight numbers derived from the link. */
function departures(carrier: Carrier, from: string, to: string): { flightNumber: string; time: string }[] {
  const h = hash(`${carrier.code}:${from}-${to}`);
  const n = 1 + (h[0] % 2);
  const out: { flightNumber: string; time: string }[] = [];
  for (let i = 0; i < n; i++) {
    const minutes = ((h[1 + i] * 7 + i * 610) % (18 * 60)) + 5 * 60; // 05:00–23:00
    const t = Math.round(minutes / 5) * 5;
    out.push({ flightNumber: `${carrier.code}${100 + ((h[3 + i] * 3 + i * 11) % 899)}`, time: `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` });
  }
  return out;
}

const flies = (c: Carrier, a: string, b: string) => (c.hub === a && (c.to as readonly string[]).includes(b)) || (c.hub === b && (c.to as readonly string[]).includes(a));

function segment(c: Carrier, from: Airport, to: Airport, depUtc: number, flightNumber: string, cabin: CabinClass): SupplierSegment & { depUtc: number; arrUtc: number } {
  const minutes = flightMinutes(from, to);
  const arrUtc = depUtc + minutes * 60_000;
  const d = local(depUtc, from);
  const a = local(arrUtc, to);
  return {
    marketingCarrier: c.code,
    marketingCarrierName: c.name,
    operatingCarrierName: null,
    flightNumber,
    origin: from.code,
    destination: to.code,
    departureDate: d.date,
    departureTime: d.time,
    arrivalDate: a.date,
    arrivalTime: a.time,
    durationMinutes: minutes,
    aircraft: km(from, to) > 4000 ? 'Test widebody' : 'Test narrowbody',
    cabin,
    fareBasis: null,
    depUtc,
    arrUtc,
  };
}

type Leg = ReturnType<typeof segment>;

/** Every itinerary on a date: direct flights, and one connection at a carrier's hub (75 min to 10 h on the ground). */
function itineraries(origin: string, destination: string, date: string, cabin: CabinClass): { carrier: Carrier; legs: Leg[] }[] {
  const o = AIRPORT.get(origin);
  const d = AIRPORT.get(destination);
  if (!o || !d || o.code === d.code) return [];
  const out: { carrier: Carrier; legs: Leg[] }[] = [];
  for (const c of CARRIERS) {
    if (flies(c, o.code, d.code)) {
      for (const f of departures(c, o.code, d.code)) out.push({ carrier: c, legs: [segment(c, o, d, utcOf(date, f.time, o), f.flightNumber, cabin)] });
      continue;
    }
    const hub = AIRPORT.get(c.hub)!;
    if (!flies(c, o.code, hub.code) || !flies(c, hub.code, d.code)) continue;
    for (const f1 of departures(c, o.code, hub.code)) {
      const first = segment(c, o, hub, utcOf(date, f1.time, o), f1.flightNumber, cabin);
      // The next connecting flight that leaves 75 minutes to 10 hours later (same or next local day).
      const candidates = [0, 1].flatMap((day) =>
        departures(c, hub.code, d.code).map((f2) => {
          const hubDate = new Date(Date.parse(`${local(first.arrUtc, hub).date}T00:00:00Z`) + day * 86_400_000).toISOString().slice(0, 10);
          return { f2, depUtc: utcOf(hubDate, f2.time, hub) };
        }),
      );
      const next = candidates
        .filter((x) => x.depUtc - first.arrUtc >= 75 * 60_000 && x.depUtc - first.arrUtc <= 10 * 3600_000)
        .sort((a, b) => a.depUtc - b.depUtc)[0];
      if (next) out.push({ carrier: c, legs: [first, segment(c, hub, d, next.depUtc, next.f2.flightNumber, cabin)] });
    }
  }
  return out;
}

/** The test supplier's fares for one direction, in US dollars per adult (base, taxes). */
function sliceFare(legs: Leg[], cabin: CabinClass, date: string) {
  const distance = legs.reduce((n, l) => n + km(AIRPORT.get(l.origin)!, AIRPORT.get(l.destination)!), 0);
  const demand = 0.9 + (hash(`${legs.map((l) => l.flightNumber).join('/')}:${date}`)[0] % 30) / 100;
  // Connections sell a little cheaper than the direct flight.
  const base = (45 + distance * 0.068) * CABIN_FACTOR[cabin] * demand * (legs.length > 1 ? 0.92 : 1);
  return { base: r2(base), taxes: r2(28 + distance * 0.011) };
}

const BRANDS = {
  SAVER: { label: 'Saver', factor: 1, checked: '20 kg', refundable: false, refundPenalty: null as number | null, changeable: false, changePenalty: null as number | null },
  FLEX: { label: 'Flex', factor: 1.35, checked: '30 kg', refundable: true, refundPenalty: 60, changeable: true, changePenalty: 40 },
};
type BrandCode = keyof typeof BRANDS;

/** What an offer id carries: the flights, the brand and who travels, plus when it was offered. */
interface OfferSpec {
  v: 1;
  /** Per slice: flight number and its UTC departure (ms). */
  s: { f: string; o: string; d: string; t: number }[][];
  b: BrandCode;
  c: CabinClass;
  a: number;
  ch: number;
  at: number;
}
const encode = (spec: OfferSpec) => `mia_${Buffer.from(JSON.stringify(spec)).toString('base64url')}`;
function decode(id: string): OfferSpec | null {
  if (!id.startsWith('mia_')) return null;
  try {
    const s = JSON.parse(Buffer.from(id.slice(4), 'base64url').toString()) as OfferSpec;
    return s.v === 1 && Array.isArray(s.s) && BRANDS[s.b] ? s : null;
  } catch {
    return null;
  }
}

function buildOffer(slices: Leg[][], brand: BrandCode, cabin: CabinClass, adults: number, children: number, at: number, extra = 0): SupplierOffer {
  const b = BRANDS[brand];
  const carrier = CARRIER.get(slices[0][0].marketingCarrier)!;
  let base = 0;
  let taxes = 0;
  for (const legs of slices) {
    const f = sliceFare(legs, cabin, legs[0].departureDate);
    base += f.base * b.factor;
    taxes += f.taxes;
  }
  base = r2(base + extra);
  const childBase = r2(base * 0.75);
  const fares = [{ paxType: 'ADULT' as const, base, taxes: r2(taxes) }, ...(children ? [{ paxType: 'CHILD' as const, base: childBase, taxes: r2(taxes) }] : [])];
  const total = r2(fares.reduce((n, f) => n + (f.base + f.taxes) * (f.paxType === 'ADULT' ? adults : children), 0));
  const spec: OfferSpec = { v: 1, s: slices.map((legs) => legs.map((l) => ({ f: l.flightNumber, o: l.origin, d: l.destination, t: l.depUtc }))), b: brand, c: cabin, a: adults, ch: children, at };
  const seed = hash(encode(spec));
  return {
    offerId: encode(spec),
    expiresAt: new Date(at + OFFER_MINUTES * 60_000),
    validatingCarrier: carrier.code,
    validatingCarrierName: carrier.name,
    fareBrand: `${CABINS_SHORT[cabin]} ${b.label}`,
    cabin,
    slices: slices.map((legs): SupplierSlice => ({
      origin: legs[0].origin,
      destination: legs[legs.length - 1].destination,
      durationMinutes: Math.round((legs[legs.length - 1].arrUtc - legs[0].depUtc) / 60_000),
      segments: legs.map(({ depUtc: _d, arrUtc: _a, ...s }) => ({ ...s, fareBasis: `${brand === 'FLEX' ? 'Y' : 'V'}${s.marketingCarrier}${brand.slice(0, 2)}` })),
    })),
    fares,
    total,
    currency: 'USD',
    baggage: { cabin: '7 kg', checked: cabin === 'ECONOMY' ? b.checked : brand === 'FLEX' ? '2 pieces' : '40 kg' },
    conditions: { refundable: b.refundable, refundPenalty: b.refundPenalty, changeable: b.changeable, changePenalty: b.changePenalty, voidHours: VOID_HOURS },
    passportRequired: true,
    seatsLeft: 1 + (seed[0] % 9),
  };
}
const CABINS_SHORT: Record<CabinClass, string> = { ECONOMY: 'Economy', PREMIUM_ECONOMY: 'Premium', BUSINESS: 'Business', FIRST: 'First' };

/** Rebuild the flights an offer id names (they're derived, so the same id always gives the same flights). */
function legsOf(spec: OfferSpec): Leg[][] | null {
  const out: Leg[][] = [];
  for (const slice of spec.s) {
    const legs: Leg[] = [];
    for (const x of slice) {
      const c = CARRIER.get(x.f.slice(0, 2));
      const from = AIRPORT.get(x.o);
      const to = AIRPORT.get(x.d);
      if (!c || !from || !to || !flies(c, from.code, to.code)) return null;
      legs.push(segment(c, from, to, x.t, x.f, spec.c));
    }
    out.push(legs);
  }
  return out;
}

// ---------------------------------------------------------------- state (tests can inject faults)

export interface MockIntlFaults {
  search?: 'ERROR';
  /** From now on (until reset) the fare is up by this many dollars per adult. */
  priceIncrease?: number;
  /** Next price check finds the offer sold out. */
  gone?: boolean;
  /** Next order: TIMEOUT books it but answers with a timeout; FAILED refuses. */
  create?: 'TIMEOUT' | 'FAILED';
  /** Next ticketing: PENDING (issues a moment later), FAILED (refuses), TIMEOUT (issues but times out). */
  ticket?: 'PENDING' | 'FAILED' | 'TIMEOUT';
  cancel?: 'FAILED';
}

interface Order {
  id: string;
  reference: string;
  bookingId: string;
  offer: SupplierOffer;
  spec: OfferSpec;
  passengerIds: string[];
  status: 'HELD' | 'TICKETED' | 'CANCELLED';
  bookingReference: string;
  paymentDeadline: Date | null;
  tickets: { passengerId: string; ticketNumber: string }[];
  ticketedAt: Date | null;
}
const state = { orders: new Map<string, Order>(), quotes: new Map<string, { orderId: string; refund: number; penalty: number; expiresAt: Date }>(), faults: {} as MockIntlFaults };

function result(o: Order, message: string | null = null): SupplierOrderResult {
  return {
    status: o.status,
    orderId: o.id,
    bookingReference: o.bookingReference,
    paymentDeadline: o.status === 'HELD' ? o.paymentDeadline : null,
    tickets: o.tickets,
    total: o.offer.total,
    currency: o.offer.currency,
    message,
  };
}

function issue(o: Order, at = new Date()) {
  o.status = 'TICKETED';
  o.ticketedAt = at;
  o.tickets = o.passengerIds.map((p, i) => ({ passengerId: p, ticketNumber: `999${(hash(`${o.id}:${i}`).readUInt32BE(0) % 10_000_000_000).toString().padStart(10, '0')}` }));
}

export class MockIntlFlightSupplier implements IIntlFlightSupplier {
  readonly code = 'mock-intl-air';
  readonly name = 'Test international flights (mock)';
  readonly productType = 'FLIGHT' as const;
  readonly capabilities: IntlFlightCapabilities = { holds: true, orderLookup: true, cancellation: true, infants: false };

  /** Tests: forget orders and faults. */
  static reset() {
    state.orders.clear();
    state.quotes.clear();
    state.faults = {};
  }
  static inject(f: MockIntlFaults) {
    state.faults = { ...state.faults, ...f };
  }
  /** Tests: move an order's ticketing time back (to leave the void window). */
  static ageTicket(orderId: string, hours: number) {
    const o = state.orders.get(orderId);
    if (o?.ticketedAt) o.ticketedAt = new Date(o.ticketedAt.getTime() - hours * 3600_000);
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
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: out, durationMs: Date.now() - t0 });
      return out;
    } catch (e) {
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: null, durationMs: Date.now() - t0, error: e as Error });
      throw e;
    }
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return { ok: true, latencyMs: 0, message: 'Test inventory: made-up airlines and fares, tickets that cannot be used' };
  }

  async places(): Promise<SupplierPlace[]> {
    return MOCK_INTL_AIRPORTS.map(({ code, name, city, country }) => ({ code, name, city, country }));
  }

  async search(q: IntlSupplierSearch): Promise<SupplierSearchResult> {
    return this.call('search', q, () => {
      if (state.faults.search) {
        delete state.faults.search;
        throw new AppError('PROVIDER_UNAVAILABLE', 'Test supplier: simulated outage during search');
      }
      const at = Date.now();
      const perSlice = q.slices.map((s) => itineraries(s.origin, s.destination, s.departureDate, q.cabin).filter((i) => i.legs[0].depUtc > at + 3 * 3600_000));
      const offers: SupplierOffer[] = [];
      if (perSlice.every((x) => x.length)) {
        // A return trip pairs outbound and return flights of the same airline (one ticket).
        const combos: Leg[][][] = q.slices.length === 1 ? perSlice[0].map((i) => [i.legs]) : perSlice[0].flatMap((out) => perSlice[1].filter((back) => back.carrier.code === out.carrier.code && back.legs[0].depUtc > out.legs[out.legs.length - 1].arrUtc + 3600_000).map((back) => [out.legs, back.legs]));
        for (const legs of combos) for (const brand of ['SAVER', 'FLEX'] as const) offers.push(buildOffer(legs, brand, q.cabin, q.adults, q.children, at));
      }
      return { offers, droppedItems: 0, warnings: [] };
    });
  }

  async priceOffer(offerId: string): Promise<PriceCheckResult> {
    return this.call('price-offer', { offerId: offerId.slice(0, 40) }, (): PriceCheckResult => {
      const spec = decode(offerId);
      const legs = spec && legsOf(spec);
      if (!spec || !legs) return { status: 'GONE', message: 'This offer is not known to the supplier.' };
      if (Date.now() > spec.at + OFFER_MINUTES * 60_000) return { status: 'GONE', message: 'This offer has expired. Please search again.' };
      if (legs[0][0].depUtc < Date.now() + 3 * 3600_000) return { status: 'GONE', message: 'This flight is too close to departure to book online.' };
      if (state.faults.gone) {
        delete state.faults.gone;
        return { status: 'GONE', message: 'Test supplier: these seats have just sold out.' };
      }
      const offer = buildOffer(legs, spec.b, spec.c, spec.a, spec.ch, spec.at, state.faults.priceIncrease ?? 0);
      return { status: 'AVAILABLE', offer: { ...offer, offerId } };
    });
  }

  async createOrder(r: CreateOrderRequest): Promise<SupplierOrderResult> {
    const { passengers, ...rest } = r;
    // Logged masked (names, birth dates and passports are personal data).
    const logged = { ...rest, offerId: r.offerId.slice(0, 40), passengers: passengers.map((p) => ({ id: p.id, paxType: p.paxType, firstName: p.firstName, lastName: p.lastName, dateOfBirth: p.dateOfBirth, passport: p.passport })) };
    return this.call(
      'create-order',
      logged,
      (): SupplierOrderResult => {
        const existing = [...state.orders.values()].find((o) => o.reference === r.reference);
        if (existing) return result(existing);
        const spec = decode(r.offerId);
        const legs = spec && legsOf(spec);
        const fail = (message: string, retryable = false): SupplierOrderResult => ({ status: 'FAILED', orderId: null, bookingReference: null, paymentDeadline: null, tickets: [], total: null, currency: null, message, retryable });
        if (!spec || !legs) return fail('Unknown offer.');
        if (state.faults.create === 'FAILED') {
          delete state.faults.create;
          return fail('Test supplier: the airline refused the booking.');
        }
        if (passengers.length !== spec.a + spec.ch) return fail('The number of passengers differs from the offer.');
        const lastDate = legs[legs.length - 1][legs[legs.length - 1].length - 1].arrivalDate;
        for (const p of passengers) {
          if (!p.passport) return fail(`A passport is required for ${p.firstName} ${p.lastName}.`);
          if (p.passport.expiry <= lastDate) return fail(`The passport of ${p.firstName} ${p.lastName} expires before the trip ends.`);
        }
        const offer = buildOffer(legs, spec.b, spec.c, spec.a, spec.ch, spec.at, state.faults.priceIncrease ?? 0);
        if (Math.abs(offer.total - r.expectedTotal) > 0.009 || r.currency !== offer.currency) {
          return { status: 'PRICE_CHANGED', orderId: null, bookingReference: null, paymentDeadline: null, tickets: [], total: offer.total, currency: offer.currency, message: 'The fare has changed since it was priced.' };
        }
        const id = `ord_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
        const order: Order = {
          id,
          reference: r.reference,
          bookingId: r.bookingId,
          offer,
          spec,
          passengerIds: passengers.map((p) => p.id),
          status: 'HELD',
          bookingReference: hash(id).toString('hex').replace(/[^a-z]/g, '').slice(0, 6).toUpperCase().padEnd(6, 'X'),
          paymentDeadline: new Date(Math.min(Date.now() + HOLD_HOURS * 3600_000, legs[0][0].depUtc - 3600_000)),
          tickets: [],
          ticketedAt: null,
        };
        if (!r.hold) issue(order);
        state.orders.set(id, order);
        if (state.faults.create === 'TIMEOUT') {
          delete state.faults.create;
          throw new AppError('PROVIDER_TIMEOUT', 'Test supplier: no answer in time (the order was created)');
        }
        return result(order);
      },
      r.bookingId,
    );
  }

  async ticketOrder(r: TicketOrderRequest): Promise<SupplierOrderResult> {
    return this.call('ticket-order', r, (): SupplierOrderResult => {
      const o = state.orders.get(r.orderId);
      if (!o) return { status: 'FAILED', orderId: r.orderId, bookingReference: null, paymentDeadline: null, tickets: [], total: null, currency: null, message: 'Unknown order.', retryable: false };
      if (o.status === 'TICKETED') return result(o);
      if (o.status === 'CANCELLED') return { ...result(o, 'The order was cancelled.'), status: 'FAILED', retryable: false };
      if (o.paymentDeadline && o.paymentDeadline.getTime() < Date.now()) return { ...result(o, 'The payment deadline has passed; the seats were released.'), status: 'FAILED', retryable: false };
      if (Math.abs(r.amount - o.offer.total) > 0.009) return { ...result(o, 'The amount differs from the order total.'), status: 'FAILED', retryable: false };
      const fault = state.faults.ticket;
      if (fault) delete state.faults.ticket;
      if (fault === 'FAILED') return { ...result(o, 'Test supplier: the airline refused to issue the tickets.'), status: 'FAILED', retryable: true };
      issue(o);
      if (fault === 'TIMEOUT') throw new AppError('PROVIDER_TIMEOUT', 'Test supplier: no answer in time (the tickets were issued)');
      if (fault === 'PENDING') return { ...result(o, 'Ticketing in progress'), status: 'PENDING', tickets: [] };
      return result(o);
    }, state.orders.get(r.orderId)?.bookingId);
  }

  async getOrder(orderId: string): Promise<SupplierOrderResult | null> {
    return this.call('get-order', { orderId }, () => {
      const o = state.orders.get(orderId);
      return o ? result(o) : null;
    }, state.orders.get(orderId)?.bookingId);
  }

  async findOrder(reference: string): Promise<SupplierOrderResult | null> {
    return this.call('find-order', { reference }, () => {
      const o = [...state.orders.values()].find((x) => x.reference === reference);
      return o ? result(o) : null;
    });
  }

  async cancelHold(orderId: string): Promise<void> {
    await this.call('cancel-hold', { orderId }, () => {
      const o = state.orders.get(orderId);
      if (o?.status === 'HELD') o.status = 'CANCELLED';
      return { ok: true };
    }, state.orders.get(orderId)?.bookingId);
  }

  async quoteCancellation(orderId: string): Promise<CancellationQuoteResult> {
    return this.call('cancellation-quote', { orderId }, (): CancellationQuoteResult => {
      const o = state.orders.get(orderId);
      if (!o || o.status !== 'TICKETED' || !o.ticketedAt) return { allowed: false, reason: 'Only a ticketed order can be cancelled.' };
      const legs = legsOf(o.spec)!;
      if (legs[0][0].depUtc <= Date.now()) return { allowed: false, reason: 'The trip has started; the tickets can no longer be cancelled.' };
      const quoteId = `cq_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const expiresAt = new Date(Date.now() + 15 * 60_000);
      const pax = (t: 'ADULT' | 'CHILD') => (t === 'ADULT' ? o.spec.a : o.spec.ch);
      let refund: number;
      let kind: 'VOID' | 'REFUND' = 'REFUND';
      if (Date.now() - o.ticketedAt.getTime() < o.offer.conditions.voidHours * 3600_000) {
        kind = 'VOID';
        refund = o.offer.total;
      } else if (o.offer.conditions.refundable) {
        refund = Math.max(0, o.offer.total - (o.offer.conditions.refundPenalty ?? 0) * (o.spec.a + o.spec.ch));
      } else {
        // A non-refundable fare still gives the taxes back.
        refund = o.offer.fares.reduce((n, f) => n + f.taxes * pax(f.paxType), 0);
      }
      refund = r2(refund);
      state.quotes.set(quoteId, { orderId, refund, penalty: r2(o.offer.total - refund), expiresAt });
      return { allowed: true, quoteId, kind, refundAmount: refund, penalty: r2(o.offer.total - refund), currency: o.offer.currency, expiresAt };
    }, state.orders.get(orderId)?.bookingId);
  }

  async confirmCancellation(quoteId: string): Promise<CancellationConfirmResult> {
    const q = state.quotes.get(quoteId);
    return this.call('cancellation-confirm', { quoteId }, (): CancellationConfirmResult => {
      if (!q || q.expiresAt.getTime() < Date.now()) return { status: 'FAILED', refundAmount: 0, currency: 'USD', cancellationReference: null, message: 'The cancellation quote has expired.' };
      if (state.faults.cancel) {
        delete state.faults.cancel;
        return { status: 'FAILED', refundAmount: 0, currency: 'USD', cancellationReference: null, message: 'Test supplier: the airline refused the cancellation.' };
      }
      const o = state.orders.get(q.orderId)!;
      o.status = 'CANCELLED';
      state.quotes.delete(quoteId);
      return { status: 'CANCELLED', refundAmount: q.refund, currency: o.offer.currency, cancellationReference: `TEST-CX-${quoteId.slice(3, 11).toUpperCase()}`, message: null };
    }, q ? state.orders.get(q.orderId)?.bookingId : undefined);
  }
}
