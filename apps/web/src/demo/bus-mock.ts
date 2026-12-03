/**
 * DEMO DATA — design preview only (/preview/customer).
 *
 * Bus inventory for the in-browser preview: a small invented timetable shaped like the API's test
 * operator (apps/api/src/integrations/buses/mock). Nothing here is a real bus, seat or ticket.
 */
import { cancellationChargePercent, hoursUntilDeparture, MAX_BUS_SEATS, type BusBookingDetails, type BusCancellationRule, type BusCity, type BusPoint, type BusSeat, type BusSeatLayout, type BusTrip, type CancellationQuote, type FareBreakdown } from '@yatrahyve/shared';

const CITIES: (BusCity & { points: string[] })[] = [
  { code: 'KTM', name: 'Kathmandu', points: ['New Bus Park, Gongabu', 'Kalanki Chowk', 'Thankot'] },
  { code: 'PKR', name: 'Pokhara', points: ['Tourist Bus Park', 'Prithvi Chowk', 'Lakeside'] },
  { code: 'CHT', name: 'Chitwan (Sauraha)', points: ['Bharatpur Bus Park', 'Tandi', 'Sauraha Bus Park'] },
  { code: 'LUM', name: 'Lumbini / Bhairahawa', points: ['Bhairahawa Bus Park', 'Lumbini Bazaar'] },
  { code: 'BRT', name: 'Biratnagar', points: ['Itahari Chowk', 'Biratnagar Bus Park'] },
  { code: 'JNK', name: 'Janakpur', points: ['Ramanand Chowk', 'Janakpur Bus Park'] },
];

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
const SERVICES: { v: string; time: string; operator: string; busType: string; ac: boolean; layout: Layout; rows: number; mult: number; amenities: string[]; minMinutes?: number }[] = [
  { v: 'D', time: '06:30', operator: 'Demo Deluxe Travels', busType: 'AC Deluxe 2+2', ac: true, layout: '2+2', rows: 10, mult: 1, amenities: ['AC', 'Charging point', 'Water bottle'] },
  { v: 'T', time: '07:15', operator: 'Demo Tourist Coach', busType: 'Tourist sofa seater 2+1', ac: true, layout: '2+1', rows: 9, mult: 1.5, amenities: ['AC', 'Wi-Fi', 'Charging point', 'Snacks', 'Reclining seats'] },
  { v: 'N', time: '13:00', operator: 'Demo Express', busType: 'Non-AC 2+2', ac: false, layout: '2+2', rows: 10, mult: 0.75, amenities: [] },
  { v: 'S', time: '19:30', operator: 'Demo Night Sleeper', busType: 'AC Sleeper', ac: true, layout: 'SLEEPER', rows: 6, mult: 1.5, amenities: ['AC', 'Blanket', 'Charging point'], minMinutes: 480 },
];

export const BUS_POLICY: BusCancellationRule[] = [
  { hoursBeforeDeparture: 24, chargePercent: 10 },
  { hoursBeforeDeparture: 12, chargePercent: 25 },
  { hoursBeforeDeparture: 4, chargePercent: 50 },
  { hoursBeforeDeparture: 0, chargePercent: 100 },
];
/** Our service fee per seat in the preview. */
const SEAT_FEE = 50;

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const roundFare = (n: number) => Math.round(n / 10) * 10;
const cityOf = (c: string) => CITIES.find((x) => x.code === c);
const routeOf = (a: string, b: string) => ROUTES.find(([x, y]) => (x === a && y === b) || (x === b && y === a));
const addMinutes = (date: string, time: string, min: number) => {
  const t = new Date(new Date(`${date}T${time}:00Z`).getTime() + min * 60_000).toISOString();
  return { date: t.slice(0, 10), time: t.slice(11, 16) };
};

interface Parsed {
  id: string;
  origin: string;
  destination: string;
  date: string;
  minutes: number;
  baseFare: number;
  s: (typeof SERVICES)[number];
}

function parse(id: string): Parsed | null {
  const m = /^DEMOBUS-([A-Z]{3})-([A-Z]{3})-(\d{4}-\d{2}-\d{2})-([A-Z])$/.exec(id);
  if (!m) return null;
  const r = routeOf(m[1], m[2]);
  const s = SERVICES.find((x) => x.v === m[4]);
  if (!r || !s || (s.minMinutes && r[2] < s.minMinutes)) return null;
  return { id, origin: m[1], destination: m[2], date: m[3], minutes: r[2], baseFare: r[3], s };
}

function seats(t: Parsed, taken: Set<string>): BusSeat[] {
  const fare = (mult: number) => roundFare(t.baseFare * t.s.mult * mult) + SEAT_FEE;
  const out: Omit<BusSeat, 'status'>[] = [];
  if (t.s.layout === 'SLEEPER') {
    for (const deck of ['LOWER', 'UPPER'] as const) {
      let n = 1;
      for (let r = 0; r < t.s.rows; r++) for (const col of [0, 2, 3]) out.push({ number: `${deck[0]}${n++}`, deck, row: r * 2, col, kind: 'SLEEPER', womenOnly: false, fare: fare(deck === 'LOWER' ? 1.1 : 1) });
    }
  } else {
    const cols = t.s.layout === '2+2' ? [0, 1, 3, 4] : [0, 1, 3];
    let n = 1;
    for (let r = 0; r < t.s.rows; r++) for (const col of cols) out.push({ number: String(n++), deck: 'LOWER', row: r, col, kind: 'SEATER', womenOnly: r === 0 && col <= 1, fare: fare(1) });
  }
  return out.map((x) => ({ ...x, status: hash(`${t.id}:${x.number}`) % 3 === 0 || taken.has(x.number) ? 'BOOKED' : 'AVAILABLE' }));
}

function points(city: string, date: string, time: string, offsets: number[]): BusPoint[] {
  return cityOf(city)!.points.map((name, i) => ({ id: `${city}-${i + 1}`, name, time: addMinutes(date, time, offsets[i] ?? offsets[offsets.length - 1]).time, landmark: null }));
}

function toTrip(t: Parsed, taken: Set<string>): BusTrip {
  const arr = addMinutes(t.date, t.s.time, t.minutes);
  const list = seats(t, taken);
  const free = list.filter((x) => x.status === 'AVAILABLE');
  return {
    tripId: t.id,
    supplier: 'mock-bus',
    testInventory: true,
    operatorName: t.s.operator,
    busType: t.s.busType,
    ac: t.s.ac,
    sleeper: t.s.layout === 'SLEEPER',
    origin: t.origin,
    originName: cityOf(t.origin)!.name,
    destination: t.destination,
    destinationName: cityOf(t.destination)!.name,
    departureDate: t.date,
    departureTime: t.s.time,
    arrivalDate: arr.date,
    arrivalTime: arr.time,
    durationMinutes: t.minutes,
    seatsAvailable: free.length,
    fareFrom: Math.min(...list.map((x) => x.fare)),
    currency: 'NPR',
    amenities: t.s.amenities,
    boardingPoints: points(t.origin, t.date, t.s.time, [0, 20, 35]),
    droppingPoints: points(t.destination, arr.date, arr.time, cityOf(t.destination)!.points.length === 3 ? [-40, -20, 0] : [-20, 0]),
    cancellationPolicy: BUS_POLICY,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  };
}

export const demoBusCities = (): BusCity[] => CITIES.map(({ code, name }) => ({ code, name }));

export function demoBusSearch(origin: string, destination: string, date: string, takenOf: (tripId: string) => Set<string>, today: string): BusTrip[] {
  if (!routeOf(origin, destination) || date < today) return [];
  return SERVICES.map((s) => parse(`DEMOBUS-${origin}-${destination}-${date}-${s.v}`))
    .filter((t): t is Parsed => !!t)
    .map((t) => toTrip(t, takenOf(t.id)))
    .filter((t) => hoursUntilDeparture(t.departureDate, t.departureTime) > 1);
}

export function demoBusLayout(tripId: string, taken: Set<string>): BusSeatLayout | null {
  const t = parse(tripId);
  if (!t) return null;
  const trip = toTrip(t, taken);
  const decks = t.s.layout === 'SLEEPER' ? (['LOWER', 'UPPER'] as const).map((deck) => ({ deck, rows: t.s.rows * 2, cols: 4 })) : [{ deck: 'LOWER' as const, rows: t.s.rows, cols: t.s.layout === '2+2' ? 5 : 4 }];
  return { tripId, trip, testInventory: true, currency: 'NPR', decks, seats: seats(t, taken), maxSeatsPerBooking: MAX_BUS_SEATS };
}

/** Fare rows grouped by seat price, as the API's pricing does. */
export function demoBusBreakdown(fares: number[]): FareBreakdown[] {
  const groups = new Map<number, number>();
  for (const f of fares) groups.set(f, (groups.get(f) ?? 0) + 1);
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([fare, count]) => ({ paxType: 'ADULT', count, fareCharge: fare - SEAT_FEE, surcharge: 0, commission: 0, vat: 0, gst: 0, psc: 0, netFare: fare - SEAT_FEE, markup: 0, serviceFee: SEAT_FEE, discount: 0, totalPerPax: fare }));
}

export function demoBusQuote(bus: BusBookingDetails, total: number, seatCount: number): CancellationQuote {
  const pct = cancellationChargePercent(bus.cancellationPolicy, hoursUntilDeparture(bus.departureDate, bus.departureTime));
  if (pct === null) return { mode: 'NONE', reason: 'It’s too close to departure to cancel this ticket.', chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 };
  const serviceFee = SEAT_FEE * seatCount;
  const operatorCharge = Math.round(((total - serviceFee) * pct) / 100);
  return { mode: 'INSTANT', reason: null, chargePercent: pct, operatorCharge, serviceFee, refundAmount: Math.max(0, total - serviceFee - operatorCharge) };
}

export const isDemoBusTrip = (tripId: string) => parse(tripId) !== null;
