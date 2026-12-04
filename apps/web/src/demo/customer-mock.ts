/**
 * DEMO DATA — design preview only (/preview/customer).
 *
 * An in-browser stand-in for the YatraHyve public API. It returns the same
 * response shapes as apps/api so the real pages render unchanged, but every
 * flight, fare, PNR and ticket number here is invented. State lives in
 * sessionStorage and is never sent anywhere.
 */
import type { Airport, BookingSummary, CustomerProfile, FareBreakdown, PricedOffer, ProviderCapabilities, SavedTraveller, SearchResponse } from '@yatrahyve/shared';
import { MARKETING_CONSENT_WORDING, STATUS_LABELS, SUPPORT_CATEGORY_LABELS, SUPPORT_STATUS_LABELS, type BookingStatus, type BusBookingDetails, type SupportCategory, type SupportMessageView, type SupportStatus, type SupportTicketView } from '@yatrahyve/shared';
import { demoCoupon } from './offers-mock';
import { BUS_POLICY, demoBusBreakdown, demoBusCities, demoBusLayout, demoBusQuote, demoBusSearch } from './bus-mock';
import { ApiError, type Meta, type SearchParams } from '../lib/api';
import { DESTINATIONS } from '../lib/destinations';
import { CUSTOMER_PREVIEW_BASE } from '../lib/mode';

export const DEMO_OTP = '246810';

const KEY = 'yatrahyve.demo.customer.v2';
const LATENCY = 450;

const CAPS: ProviderCapabilities = {
  roundTrip: true,
  infants: false,
  holds: true,
  fareRevalidation: 'research',
  cancellation: false,
  refund: false,
  invoiceDownload: true,
  flightStatus: true,
  transactionLookup: true,
};

/** Bus bookings: the test operator cancels online; there are no airline invoices or flight status. */
const BUS_CAPS: ProviderCapabilities = { ...CAPS, roundTrip: false, cancellation: true, refund: true, invoiceDownload: false, flightStatus: false };

const AIRPORTS: Airport[] = Object.values(DESTINATIONS).map((d) => ({ code: d.code, name: d.city, city: d.city, country: 'Nepal' }));

/** One-way adult (Nepali) base fare in NPR and block time in minutes, from Kathmandu. */
const FROM_KTM: Record<string, [fare: number, minutes: number]> = {
  PKR: [3650, 25],
  BWA: [4300, 35],
  BIR: [5150, 40],
  BDP: [6300, 50],
  KEP: [6900, 55],
  DHI: [8800, 75],
  BHR: [2950, 20],
  JKR: [3400, 25],
  SIF: [2900, 20],
  TMI: [4800, 35],
  SKH: [7600, 60],
  RJB: [4500, 30],
};

/* ------------------------------------------------------------- utilities */

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed: string) {
  let x = hash(seed) || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}
const round2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const code = (len: number, alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') => Array.from({ length: len }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
const nepalNow = () => new Date(Date.now() + 5.75 * 3600_000);
const nepalToday = () => nepalNow().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

function routeInfo(o: string, d: string): [number, number] {
  if (o === 'KTM' && FROM_KTM[d]) return FROM_KTM[d];
  if (d === 'KTM' && FROM_KTM[o]) return FROM_KTM[o];
  const a = FROM_KTM[o] ?? [4000, 35];
  const b = FROM_KTM[d] ?? [4000, 35];
  return [Math.round((Math.abs(a[0] - b[0]) + 3200) / 50) * 50, Math.max(25, Math.abs(a[1] - b[1]) + 20)];
}

/* --------------------------------------------------------------- storage */

interface DemoBooking extends BookingSummary {
  ticketAt?: number;
  /** Bank transfer: when the pretend finance team confirms it. */
  bankConfirmAt?: number;
}

const DEMO_BANK = 'Pay to: YatraHyve (demo account)\nBank: Example Bank Ltd, Kathmandu\nAccount no.: 0000-DEMO-0000\nThis is invented — don’t send money.';
const DEMO_METHODS = [
  { code: 'esewa', name: 'eSewa', kind: 'gateway' as const, environment: 'demo' },
  { code: 'khalti', name: 'Khalti', kind: 'gateway' as const, environment: 'demo' },
  { code: 'connectips', name: 'connectIPS', kind: 'gateway' as const, environment: 'demo' },
  { code: 'bank_transfer', name: 'Bank transfer', kind: 'bank_transfer' as const, environment: 'demo' },
];
interface DemoState {
  offers: Record<string, PricedOffer>;
  bookings: Record<string, DemoBooking>;
  recent: string[];
  user: CustomerProfile | null;
  travellers?: SavedTraveller[];
  /** Support requests (2.4); seeded on first use so older saved demo state keeps working. */
  tickets?: Record<string, DemoTicket>;
  /** Tickets opened or looked up in this browser (the API's support-access cookie). */
  ticketAccess?: string[];
  /** 4.5: marketing email consent of the signed-in demo user. */
  marketing?: { consent: boolean; at: string | null };
}

interface DemoTicket {
  reference: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  bookingReference: string | null;
  contactEmail: string;
  createdAt: string;
  updatedAt: string;
  messages: SupportMessageView[];
}

/** The demo's code for every verification: shown on screen, nothing is sent. */
const DEMO_VERIFY = DEMO_OTP;
const demoUser = (email: string, fullName: string, phone: string | null, verified: boolean): CustomerProfile => ({ id: 'demo-user', email, fullName, phone, emailVerified: verified, phoneVerified: false, createdAt: new Date().toISOString() });
const seedTravellers = (): SavedTraveller[] => [
  { id: 'demo-t1', title: 'Ms', firstName: 'Aasha', lastName: 'Gurung', gender: 'FEMALE', dateOfBirth: '1992-05-14', nationality: 'NP', lastUsedAt: new Date().toISOString(), createdAt: new Date().toISOString() },
  { id: 'demo-t2', title: 'Mr', firstName: 'Bikram', lastName: 'Gurung', gender: 'MALE', dateOfBirth: null, nationality: 'NP', lastUsedAt: null, createdAt: new Date().toISOString() },
  { id: 'demo-t3', title: 'Miss', firstName: 'Nima', lastName: 'Gurung', gender: 'FEMALE', dateOfBirth: '2018-09-02', nationality: 'NP', lastUsedAt: null, createdAt: new Date().toISOString() },
];

function seedBookings(): Record<string, DemoBooking> {
  const today = nepalToday();
  const mk = (reference: string, status: BookingStatus, o: string, d: string, date: string, time: string, pax: [string, string, string][], pnr: string | null, ticketed: boolean): DemoBooking => {
    const [fare, mins] = routeInfo(o, d);
    const fb = breakdownFor(fare, 'NP', pax.length, 0);
    const [h, m] = time.split(':').map(Number);
    const segId = `${reference}-S1`;
    return {
      reference,
      productType: 'FLIGHT' as const, channel: 'B2C' as const, agency: null,
      status,
      statusLabel: STATUS_LABELS[status],
      tripType: 'ONE_WAY',
      pnr,
      totalAmount: fb.reduce((s, b) => s + b.totalPerPax * b.count, 0),
      coupon: null,
      currency: 'NPR',
      holdExpiresAt: status === 'RESERVED' ? new Date(Date.now() + 18 * 60_000).toISOString() : null,
      createdAt: new Date(Date.now() - 3 * 86400_000).toISOString(),
      segments: [{ id: segId, direction: 'OUTBOUND', airlineName: 'Buddha Air', flightNumber: 'U4 601', origin: o, destination: d, departureDate: date, departureTime: time, arrivalTime: hhmm(h * 60 + m + mins), fareClass: 'Y' }],
      passengers: pax.map(([title, firstName, lastName], i) => ({
        id: `${reference}-P${i}`,
        paxType: 'ADULT',
        title,
        firstName,
        lastName,
        gender: title === 'Mr' ? 'MALE' : 'FEMALE',
        nationality: 'NP',
        tickets: ticketed ? [{ segmentId: segId, ticketNumber: `1092${String(4418231 + i * 17).padStart(9, '0')}`, status: 'ISSUED' }] : [],
      })),
      contact: { name: `${pax[0][1]} ${pax[0][2]}`, email: 'demo@yatrahyve.test', phone: '9800000001' },
      payments: ticketed
        ? [{ id: `${reference}-PAY`, gateway: 'esewa', status: 'SUCCESS', amount: fb.reduce((s, b) => s + b.totalPerPax * b.count, 0), reference: `DEMO-${reference}`, createdAt: new Date(Date.now() - 3 * 86400_000).toISOString(), verifiedAt: new Date(Date.now() - 3 * 86400_000 + 60_000).toISOString() }]
        : [],
      fareBreakdown: fb,
      cancellation: null,
      refund: null,
      capabilities: CAPS,
      ticketEmailSent: ticketed,
    };
  };
  const busDate = addDays(today, 4);
  const bus: BusBookingDetails = {
    operatorName: 'Demo Tourist Coach',
    busType: 'Tourist sofa seater 2+1',
    origin: 'KTM',
    originName: 'Kathmandu',
    destination: 'PKR',
    destinationName: 'Pokhara',
    departureDate: busDate,
    departureTime: '07:15',
    arrivalDate: busDate,
    arrivalTime: '14:15',
    boardingPoint: { id: 'KTM-2', name: 'Kalanki Chowk', time: '07:35', landmark: null },
    droppingPoint: { id: 'PKR-3', name: 'Lakeside', time: '14:15', landmark: null },
    cancellationPolicy: BUS_POLICY,
    testInventory: true,
    seats: [
      { seatNumber: '7', deck: 'LOWER', passengerId: 'YHDEMO03-P0', age: 33, status: 'CONFIRMED', ticketNumber: 'TBDEMO7' },
      { seatNumber: '8', deck: 'LOWER', passengerId: 'YHDEMO03-P1', age: 35, status: 'CONFIRMED', ticketNumber: 'TBDEMO8' },
    ],
  };
  const busFb = demoBusBreakdown([1850, 1850]);
  const busTotal = busFb.reduce((n, f) => n + f.totalPerPax * f.count, 0);
  const busBooking: DemoBooking = {
    ...mk('YHDEMO03', 'TICKETED', 'KTM', 'PKR', busDate, '07:15', [['Ms', 'Aasha', 'Gurung'], ['Mr', 'Bikram', 'Gurung']], 'TBK4Q8', true),
    productType: 'BUS',
    segments: [],
    fareBreakdown: busFb,
    totalAmount: busTotal,
    capabilities: BUS_CAPS,
    bus,
  };
  busBooking.passengers.forEach((p, i) => (p.tickets = [{ segmentId: 'bus', ticketNumber: bus.seats[i].ticketNumber, status: 'ISSUED' }]));
  busBooking.payments[0].amount = busTotal;
  return {
    YHDEMO03: busBooking,
    YHDEMO01: mk('YHDEMO01', 'TICKETED', 'KTM', 'PKR', addDays(today, 6), '07:15', [['Ms', 'Aasha', 'Gurung'], ['Mr', 'Bikash', 'Gurung']], 'K7Q2XP', true),
    YHDEMO02: mk('YHDEMO02', 'RESERVED', 'KTM', 'BWA', addDays(today, 12), '11:40', [['Mr', 'Suman', 'Shrestha']], 'M3HT9A', false),
  };
}

function load(): DemoState {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DemoState;
  } catch {
    /* ignore */
  }
  const s: DemoState = { offers: {}, bookings: seedBookings(), recent: ['YHDEMO01', 'YHDEMO03', 'YHDEMO02'], user: null };
  save(s);
  return s;
}
function save(s: DemoState) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

export function resetCustomerDemo() {
  sessionStorage.removeItem(KEY);
}

/* ----------------------------------------------------------------- fares */

function breakdownFor(baseAdult: number, nationality: string, adults: number, children: number): FareBreakdown[] {
  const foreign = nationality !== 'NP' && nationality !== 'IN';
  const mk = (paxType: 'ADULT' | 'CHILD', count: number): FareBreakdown => {
    const fareCharge = round2(baseAdult * (foreign ? 2.6 : 1) * (paxType === 'CHILD' ? 0.67 : 1));
    const surcharge = round2(foreign ? 1650 : 950);
    const commission = paxType === 'ADULT' ? 125 : 85;
    const vat = round2((fareCharge + surcharge - commission) * 0.13);
    const psc = 200;
    const netFare = round2(fareCharge + surcharge - commission + vat + psc);
    const serviceFee = 150;
    return { paxType, count, fareCharge, surcharge, commission, vat, gst: 0, psc, netFare, markup: 0, serviceFee, discount: 0, totalPerPax: round2(netFare + serviceFee) };
  };
  return [mk('ADULT', adults), ...(children ? [mk('CHILD', children)] : [])];
}

function offersFor(p: SearchParams, origin: string, destination: string, date: string, direction: 'OUTBOUND' | 'INBOUND'): PricedOffer[] {
  const [fare, mins] = routeInfo(origin, destination);
  const r = rng(`${origin}${destination}${date}`);
  const count = 3 + Math.floor(r() * 5);
  const pax = p.adults + p.children;
  const starts = [6 * 60 + 30, 7 * 60 + 15, 8 * 60 + 40, 10 * 60 + 5, 11 * 60 + 40, 13 * 60 + 20, 14 * 60 + 50, 16 * 60 + 15];
  const classes = [
    { cls: 'Y', mult: 1.0, refundable: true, name: 'Flexi' },
    { cls: 'M', mult: 0.92, refundable: true, name: 'Saver' },
    { cls: 'O', mult: 0.85, refundable: false, name: 'Promo' },
    { cls: 'S', mult: 1.12, refundable: true, name: 'Business' },
  ];
  const isToday = date === nepalToday();
  const nowMin = nepalNow().getUTCHours() * 60 + nepalNow().getUTCMinutes();
  const out: PricedOffer[] = [];
  const used = [...starts].sort(() => r() - 0.5).slice(0, count).sort((a, b) => a - b);
  used.forEach((start, i) => {
    if (isToday && start < nowMin + 90) return;
    const c = classes[Math.floor(r() * 3)];
    const seats = Math.floor(r() * 14);
    if (seats < pax) return;
    const aircraft = r() > 0.35 ? 'ATR 72-500' : 'ATR 42-320';
    const dur = mins + (aircraft === 'ATR 42-320' ? 5 : 0);
    const bd = breakdownFor(Math.round((fare * c.mult * (0.95 + r() * 0.18)) / 10) * 10, p.nationality, p.adults, p.children);
    const total = round2(bd.reduce((s, b) => s + b.totalPerPax * b.count, 0));
    const offerId = `DEMO-${direction[0]}-${origin}${destination}-${date}-${i}-${c.cls}`;
    out.push({
      offerId,
      provider: 'buddha-air',
      airlineCode: 'U4',
      airlineName: 'Buddha Air',
      flightNumber: `U4 ${600 + ((hash(origin + destination) % 90) + i * 2)}`,
      origin,
      destination,
      departureDate: date,
      departureTime: hhmm(start),
      arrivalTime: hhmm(start + dur),
      durationMinutes: dur,
      aircraft,
      fareClass: c.cls,
      fareType: c.name,
      seatsAvailable: seats,
      refundable: c.refundable,
      baggage: '20 kg',
      currency: 'NPR',
      direction,
      breakdown: bd,
      totalAmount: total,
      conditions: ['Free baggage 20 kg', 'Hand baggage 5 kg', c.refundable ? 'Refundable with cancellation charge as per airline rules' : 'Non-refundable fare', 'Report 1 hour before departure'],
      expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
    });
  });
  return out;
}

/* --------------------------------------------------------------- booking */

function refreshTimeline(b: DemoBooking) {
  if (b.status === 'PAYMENT_PENDING' && b.bankConfirmAt && Date.now() > b.bankConfirmAt) {
    const p = b.payments.find((x) => x.status === 'PENDING' && x.bankTransfer);
    if (p) {
      p.status = 'SUCCESS';
      p.verifiedAt = new Date().toISOString();
      p.bankTransfer = null;
    }
    b.bankConfirmAt = undefined;
    setStatus(b, 'PAYMENT_SUCCESS');
    b.holdExpiresAt = null;
    b.ticketAt = Date.now() + 7000;
  }
  if (b.status === 'PAYMENT_SUCCESS' && b.ticketAt && Date.now() > b.ticketAt - 3000) setStatus(b, 'TICKET_ISSUANCE_PENDING');
  if (b.status === 'TICKET_ISSUANCE_PENDING' && b.ticketAt && Date.now() > b.ticketAt) {
    setStatus(b, 'TICKETED');
    b.ticketEmailSent = true;
    if (b.bus) {
      b.pnr = `TB${code(4)}`;
      b.bus.seats.forEach((x) => ((x.status = 'CONFIRMED'), (x.ticketNumber = `TB${code(6)}`)));
      b.passengers.forEach((p) => (p.tickets = b.bus!.seats.filter((x) => x.passengerId === p.id).map((x) => ({ segmentId: 'bus', ticketNumber: x.ticketNumber, status: 'ISSUED' }))));
    } else b.passengers.forEach((p, i) => {
      p.tickets = b.segments.map((s, j) => ({ segmentId: s.id, ticketNumber: `1092${String(Math.floor(Math.random() * 1e9) + i * 7 + j).padStart(9, '0')}`, status: 'ISSUED' }));
    });
  }
  if (['RESERVED', 'PAYMENT_FAILED'].includes(b.status) && b.holdExpiresAt && Date.parse(b.holdExpiresAt) < Date.now()) setStatus(b, 'EXPIRED');
}

function setStatus(b: DemoBooking, s: BookingStatus) {
  b.status = s;
  b.statusLabel = STATUS_LABELS[s];
}

function getBooking(st: DemoState, ref: string) {
  const b = st.bookings[ref.toUpperCase()];
  if (!b) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
  refreshTimeline(b);
  return b;
}

/* ---------------------------------------------------------------- router */

type Handler = (st: DemoState, m: RegExpMatchArray, body: any) => unknown;

const METHOD_NAMES: Record<string, string> = { esewa: 'eSewa', khalti: 'Khalti', connectips: 'connectIPS', fonepay: 'Fonepay', bank_transfer: 'Bank transfer' };
const fail = (status: number, message: string, code = status === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR'): never => {
  throw new ApiError(status, code, message);
};
/** Seats on live demo bookings of this trip (the preview's own bookings, on top of the invented "sold" ones). */
function busTaken(st: DemoState, tripId: string): Set<string> {
  const [, o, d, ...rest] = tripId.split('-');
  const date = rest.slice(0, 3).join('-');
  const out = new Set<string>();
  for (const b of Object.values(st.bookings)) {
    if (!b.bus || b.bus.origin !== o || b.bus.destination !== d || b.bus.departureDate !== date) continue;
    if (!b.bus.seats.length || !['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED'].includes(b.status)) continue;
    // Same departure time = same service.
    if (b.bus.departureTime !== demoBusLayout(tripId, new Set())?.trip.departureTime) continue;
    for (const x of b.bus.seats) out.add(x.seatNumber);
  }
  return out;
}

function signedIn(st: DemoState) {
  if (!st.user) throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in');
  return st.user;
}

/* --------------------------------------------------------------- support */

const STAFF_NAME = 'YatraHyve support';
const msg = (author: SupportMessageView['author'], body: string, minutesAgo = 0): SupportMessageView => ({
  id: `m${Date.now()}${Math.floor(Math.random() * 1e6)}`,
  author,
  authorName: author === 'STAFF' ? STAFF_NAME : author === 'SYSTEM' ? 'YatraHyve' : 'You',
  body,
  internal: false,
  createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
});

function seedTickets(): Record<string, DemoTicket> {
  const t: DemoTicket = {
    reference: 'SPDEMO1',
    category: 'BOOKING_CHANGE',
    subject: 'Can I change the name spelling on my ticket?',
    status: 'PENDING_CUSTOMER',
    bookingReference: 'YHDEMO01',
    contactEmail: 'demo@yatrahyve.test',
    createdAt: new Date(Date.now() - 26 * 3600_000).toISOString(),
    updatedAt: new Date(Date.now() - 20 * 3600_000).toISOString(),
    messages: [
      msg('CUSTOMER', 'My brother’s surname is spelt “Gurang” on the e-ticket instead of “Gurung”. Can this be corrected before we fly?', 26 * 60),
      msg('STAFF', 'Namaste Aasha, thanks for letting us know. Buddha Air allows a small spelling correction free of charge. Please reply with a photo of his citizenship card or passport page and we’ll ask the airline to correct it.', 20 * 60),
    ],
  };
  return { [t.reference]: t };
}

function tickets(st: DemoState) {
  st.tickets ??= seedTickets();
  st.ticketAccess ??= ['SPDEMO1'];
  return st.tickets;
}

function ticketView(t: DemoTicket): SupportTicketView {
  return { ...t, categoryLabel: SUPPORT_CATEGORY_LABELS[t.category], statusLabel: SUPPORT_STATUS_LABELS[t.status], canReply: t.status !== 'CLOSED' };
}
const ticketListItem = (t: DemoTicket) => {
  const { messages, ...v } = ticketView(t);
  const last = messages[messages.length - 1];
  return { ...v, lastMessageAt: last.createdAt, lastMessageFrom: last.author };
};

function visibleTicket(st: DemoState, ref: string) {
  const t = tickets(st)[ref.toUpperCase()];
  if (!t || !(st.ticketAccess ?? []).includes(t.reference)) return fail(404, 'Support request not found');
  return t;
}

const routes: [string, RegExp, Handler][] = [
  [
    'GET',
    /^\/meta$/,
    (): Meta => ({
      airlines: [{ code: 'buddha-air', airlineCode: 'U4', name: 'Buddha Air', configured: true, environment: 'demo', capabilities: CAPS }],
      buses: [{ code: 'mock-bus', name: 'Test bus operator (mock)', configured: true, testInventory: true, capabilities: { holds: true, cancellation: true, partialCancellation: true, transactionLookup: true } }],
      paymentMethods: DEMO_METHODS,
      nonProduction: true,
      liveChat: null,
    }),
  ],
  ['GET', /^\/airports$/, () => ({ airports: AIRPORTS })],
  [
    'POST',
    /^\/coupons\/check$/,
    (st, _m, body) => {
      if (body.bus) {
        const layout = demoBusLayout(body.bus.tripId, busTaken(st, body.bus.tripId));
        if (!layout) fail(410, 'This bus is no longer on sale. Please search again.', 'OFFER_EXPIRED');
        const fares = body.bus.seatNumbers.map((n: string) => layout!.seats.find((x) => x.number === n)?.fare ?? 0);
        const fb = demoBusBreakdown(fares);
        return { coupon: demoCoupon(body.code, 'BUS', fb, fb.reduce((n, f) => n + f.totalPerPax * f.count, 0)) };
      }
      const offers = [st.offers[body.flight?.outboundOfferId], body.flight?.inboundOfferId ? st.offers[body.flight.inboundOfferId] : null].filter(Boolean) as PricedOffer[];
      if (!offers.length) fail(409, 'This fare has expired. Please search again for current prices.', 'OFFER_EXPIRED');
      return { coupon: demoCoupon(body.code, 'FLIGHT', offers.flatMap((o) => o.breakdown), round2(offers.reduce((s, o) => s + o.totalAmount, 0))) };
    },
  ],
  ['GET', /^\/bus\/cities$/, () => ({ cities: demoBusCities() })],
  [
    'GET',
    /^\/bus\/search$/,
    (st, _m, q: { origin: string; destination: string; date: string }) => {
      if (!q?.origin || !q.destination || q.origin === q.destination) fail(400, 'Choose two different cities');
      return { trips: demoBusSearch(q.origin, q.destination, q.date, (id) => busTaken(st, id), nepalToday()), warnings: [], providerErrors: [] };
    },
  ],
  ['GET', /^\/bus\/trips\/([\w-]+)\/seats$/, (st, m) => demoBusLayout(m[1], busTaken(st, m[1])) ?? fail(410, 'This bus is no longer on sale. Please search again.', 'OFFER_EXPIRED')],
  [
    'POST',
    /^\/bus\/bookings$/,
    (st, _m, body) => {
      const layout = demoBusLayout(body.tripId, busTaken(st, body.tripId));
      if (!layout) fail(409, 'This bus is no longer on sale. Please search again.', 'OFFER_EXPIRED');
      const t = layout!.trip;
      const picked = body.passengers.map((p: any) => layout!.seats.find((x) => x.number === p.seatNumber));
      const gone = body.passengers.find((p: any, i: number) => picked[i]?.status !== 'AVAILABLE');
      if (gone) throw new ApiError(409, 'SEAT_UNAVAILABLE', `Seat ${gone.seatNumber} has just been taken.`, { seat: gone.seatNumber });
      const reference = `YH${code(6)}`;
      const fb = demoBusBreakdown(picked.map((x: any) => x.fare));
      const bus: BusBookingDetails = {
        operatorName: t.operatorName,
        busType: t.busType,
        origin: t.origin,
        originName: t.originName,
        destination: t.destination,
        destinationName: t.destinationName,
        departureDate: t.departureDate,
        departureTime: t.departureTime,
        arrivalDate: t.arrivalDate,
        arrivalTime: t.arrivalTime,
        boardingPoint: t.boardingPoints.find((p) => p.id === body.boardingPointId) ?? t.boardingPoints[0],
        droppingPoint: t.droppingPoints.find((p) => p.id === body.droppingPointId) ?? t.droppingPoints[0],
        cancellationPolicy: t.cancellationPolicy,
        testInventory: true,
        seats: body.passengers.map((p: any, i: number) => ({ seatNumber: p.seatNumber, deck: picked[i].deck, passengerId: `${reference}-P${i}`, age: p.age, status: 'HELD', ticketNumber: null })),
      };
      const b: DemoBooking = {
        reference,
        productType: 'BUS',
        channel: 'B2C',
        agency: null,
        status: 'RESERVED',
        statusLabel: STATUS_LABELS.RESERVED,
        tripType: 'ONE_WAY',
        pnr: null,
        ...(() => {
          const price = fb.reduce((n, f) => n + f.totalPerPax * f.count, 0);
          const c = body.couponCode ? demoCoupon(body.couponCode, 'BUS', fb, price) : null;
          return { totalAmount: c ? c.priceAfter : price, coupon: c ? { code: c.code, discount: c.discount } : null };
        })(),
        currency: 'NPR',
        holdExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
        createdAt: new Date().toISOString(),
        segments: [],
        passengers: body.passengers.map((p: any, i: number) => ({ id: `${reference}-P${i}`, paxType: 'ADULT', title: p.title, firstName: p.firstName, lastName: p.lastName, gender: p.gender, nationality: p.nationality ?? 'NP', tickets: [] })),
        contact: body.contact,
        payments: [],
        fareBreakdown: fb,
        cancellation: null,
        refund: null,
        capabilities: BUS_CAPS,
        ticketEmailSent: false,
        bus,
      };
      st.bookings[reference] = b;
      st.recent = [reference, ...st.recent.filter((r) => r !== reference)].slice(0, 10);
      return { booking: b };
    },
  ],
  [
    'GET',
    /^\/bookings\/(\w+)\/cancellation$/,
    (st, m) => {
      const b = getBooking(st, m[1]);
      if (['RESERVED', 'PAYMENT_FAILED', 'PASSENGER_DETAILS_SUBMITTED'].includes(b.status)) return { quote: { mode: 'FREE', reason: null, chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 } };
      if (b.status !== 'TICKETED') return { quote: { mode: 'NONE', reason: 'This booking can’t be cancelled online now.', chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 } };
      if (b.bus) return { quote: demoBusQuote(b.bus, b.totalAmount, b.bus.seats.length) };
      return { quote: { mode: 'REQUEST', reason: null, chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 } };
    },
  ],
  [
    'POST',
    /^\/flights\/search$/,
    (st, _m, p: SearchParams): SearchResponse => {
      if (!p.origin || !p.destination || p.origin === p.destination) throw new ApiError(400, 'VALIDATION_ERROR', 'Choose two different airports');
      const outbound = offersFor(p, p.origin, p.destination, p.departureDate, 'OUTBOUND');
      const inbound = p.tripType === 'ROUND_TRIP' && p.returnDate ? offersFor(p, p.destination, p.origin, p.returnDate, 'INBOUND') : [];
      for (const o of [...outbound, ...inbound]) st.offers[o.offerId] = o;
      return { searchId: `DEMO-${Date.now()}`, tripType: p.tripType, outbound, inbound, warnings: [], providerErrors: [] };
    },
  ],
  [
    'GET',
    /^\/flights\/status\/(\w+)\/(\w+)$/,
    (_st, m) => {
      const r = rng(`${m[1]}${m[2]}${nepalToday()}status`);
      const flights = [0, 1, 2, 3].map((i) => {
        const t = 6 * 60 + 30 + i * 150 + Math.floor(r() * 30);
        const delayed = r() > 0.72;
        return {
          flightNumber: `U4 ${600 + i * 2 + (hash(m[1] + m[2]) % 50)}`,
          status: delayed ? 'Delayed' : i === 0 ? 'Departed' : 'On time',
          scheduledDeparture: hhmm(t),
          estimatedDeparture: hhmm(t + (delayed ? 25 : 0)),
          remarks: delayed ? 'Weather at destination' : null,
        };
      });
      return { results: [{ airline: 'Buddha Air', flights }] };
    },
  ],
  [
    'POST',
    /^\/bookings$/,
    (st, _m, body) => {
      const out = st.offers[body.outboundOfferId];
      const inb = body.inboundOfferId ? st.offers[body.inboundOfferId] : null;
      if (!out || Date.parse(out.expiresAt) < Date.now()) throw new ApiError(409, 'OFFER_EXPIRED', 'This fare has expired. Please search again for current prices.');
      const reference = `YH${code(6)}`;
      const offers = [out, inb].filter(Boolean) as PricedOffer[];
      const segments = offers.map((o, i) => ({ id: `${reference}-S${i}`, direction: o.direction, airlineName: o.airlineName, flightNumber: o.flightNumber, origin: o.origin, destination: o.destination, departureDate: o.departureDate, departureTime: o.departureTime, arrivalTime: o.arrivalTime, fareClass: o.fareClass }));
      const fb = new Map<string, FareBreakdown>();
      for (const o of offers)
        for (const b of o.breakdown) {
          const x = fb.get(b.paxType);
          if (!x) fb.set(b.paxType, { ...b });
          else for (const k of ['fareCharge', 'surcharge', 'commission', 'vat', 'gst', 'psc', 'netFare', 'serviceFee', 'totalPerPax'] as const) x[k] = round2(x[k] + b[k]);
        }
      const b: DemoBooking = {
        reference,
        productType: 'FLIGHT' as const, channel: 'B2C' as const, agency: null,
        status: 'RESERVED',
        statusLabel: STATUS_LABELS.RESERVED,
        tripType: inb ? 'ROUND_TRIP' : 'ONE_WAY',
        pnr: code(6),
        ...(() => {
          const price = round2(offers.reduce((s, o) => s + o.totalAmount, 0));
          const c = body.couponCode ? demoCoupon(body.couponCode, 'FLIGHT', offers.flatMap((o) => o.breakdown), price) : null;
          return { totalAmount: c ? c.priceAfter : price, coupon: c ? { code: c.code, discount: c.discount } : null };
        })(),
        currency: 'NPR',
        holdExpiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
        createdAt: new Date().toISOString(),
        segments,
        passengers: body.passengers.map((p: any, i: number) => ({ id: `${reference}-P${i}`, paxType: p.paxType, title: p.title, firstName: p.firstName, lastName: p.lastName, gender: p.gender, nationality: p.nationality, tickets: [] })),
        contact: body.contact,
        payments: [],
        fareBreakdown: [...fb.values()],
        cancellation: null,
        refund: null,
        capabilities: CAPS,
        ticketEmailSent: false,
      };
      st.bookings[reference] = b;
      st.recent = [reference, ...st.recent.filter((r) => r !== reference)].slice(0, 10);
      return { booking: b, reservationError: null };
    },
  ],
  [
    'POST',
    /^\/bookings\/lookup$/,
    (st, _m, body) => {
      const q = String(body.reference ?? '').trim().toUpperCase();
      const b = Object.values(st.bookings).find((x) => (x.reference === q || x.pnr === q) && x.contact.email.toLowerCase() === String(body.email ?? '').trim().toLowerCase());
      if (!b) throw new ApiError(404, 'NOT_FOUND', 'No booking matches that reference and email. Demo hint: try YHDEMO01 (flight) or YHDEMO03 (bus) with demo@yatrahyve.test');
      st.recent = [b.reference, ...st.recent.filter((r) => r !== b.reference)];
      return { booking: getBooking(st, b.reference) };
    },
  ],
  ['GET', /^\/bookings\/(\w+)$/, (st, m) => ({ booking: getBooking(st, m[1]) })],
  [
    'POST',
    /^\/bookings\/(\w+)\/reserve$/,
    (st, m) => {
      const b = getBooking(st, m[1]);
      setStatus(b, 'RESERVED');
      b.holdExpiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
      b.pnr ??= code(6);
      return { booking: b };
    },
  ],
  ['GET', /^\/bookings\/(\w+)\/payment-methods$/, (st, m) => (getBooking(st, m[1]), { methods: DEMO_METHODS.map((x) => ({ ...x, available: true, reason: null })) })],
  [
    'POST',
    /^\/bookings\/(\w+)\/payments\/([\w-]+)\/bank-deposit$/,
    (st, m, body: { bankReference: string }) => {
      const b = getBooking(st, m[1]);
      const p = b.payments.find((x) => x.id === m[2] && x.status === 'PENDING' && x.bankTransfer);
      if (!p?.bankTransfer) throw new ApiError(409, 'CONFLICT', 'This transfer is no longer open. Please choose a payment method again.');
      p.bankTransfer.reportedReference = body.bankReference;
      p.bankTransfer.reportedAt = new Date().toISOString();
      b.bankConfirmAt = Date.now() + 20_000; // pretend finance matches it 20 s later
      return { booking: b };
    },
  ],
  [
    'POST',
    /^\/bookings\/(\w+)\/payments$/,
    (st, m, body) => {
      const b = getBooking(st, m[1]);
      if (!['RESERVED', 'PAYMENT_FAILED', 'PAYMENT_PENDING'].includes(b.status)) throw new ApiError(409, 'INVALID_STATE_TRANSITION', 'This booking cannot be paid now');
      if (b.payments.some((x) => x.status === 'PENDING' && x.bankTransfer?.reportedReference)) throw new ApiError(409, 'CONFLICT', 'You’ve already told us about a bank transfer for this booking.');
      b.payments.forEach((x) => x.status === 'PENDING' && (x.status = 'CANCELLED'));
      const id = `${b.reference}-PAY${b.payments.length + 1}`;
      if (body.gateway === 'bank_transfer') {
        const reference = `${b.reference}-${code(6)}`;
        b.payments.unshift({ id, gateway: 'bank_transfer', status: 'PENDING', amount: b.totalAmount, reference, createdAt: new Date().toISOString(), verifiedAt: null, bankTransfer: { instructions: DEMO_BANK, reference, amount: b.totalAmount, reportedReference: null, reportedAt: null } });
        setStatus(b, 'PAYMENT_PENDING');
        return { paymentId: id, initiation: { kind: 'instructions', instructions: DEMO_BANK, reference, amount: b.totalAmount } };
      }
      b.payments.unshift({ id, gateway: body.gateway, status: 'PENDING', amount: b.totalAmount, reference: `DEMO-${code(8)}`, createdAt: new Date().toISOString(), verifiedAt: null });
      setStatus(b, 'PAYMENT_PENDING');
      return { paymentId: id, initiation: { kind: 'redirect', url: `${CUSTOMER_PREVIEW_BASE}/pay/${b.reference}?gateway=${encodeURIComponent(body.gateway)}` } };
    },
  ],
  [
    'POST',
    /^\/demo\/payments\/(\w+)\/complete$/,
    (st, m, body: { outcome: 'success' | 'failed' }) => {
      const b = getBooking(st, m[1]);
      const p = b.payments.find((x) => x.status === 'PENDING');
      if (!p) throw new ApiError(409, 'CONFLICT', 'No pending payment');
      if (body.outcome === 'success') {
        p.status = 'SUCCESS';
        p.verifiedAt = new Date().toISOString();
        setStatus(b, 'PAYMENT_SUCCESS');
        b.holdExpiresAt = null;
        b.ticketAt = Date.now() + 7000;
      } else {
        p.status = 'FAILED';
        setStatus(b, 'PAYMENT_FAILED');
      }
      return { booking: b };
    },
  ],
  ['POST', /^\/bookings\/(\w+)\/payments\/verify$/, (st, m) => ({ booking: getBooking(st, m[1]) })],
  [
    'POST',
    /^\/bookings\/(\w+)\/cancel$/,
    (st, m, body) => {
      const b = getBooking(st, m[1]);
      if (b.status === 'TICKETED' && b.bus) {
        const q = demoBusQuote(b.bus, b.totalAmount, b.bus.seats.length);
        if (q.mode === 'NONE') fail(409, q.reason ?? 'This ticket can no longer be cancelled', 'CONFLICT');
        setStatus(b, q.refundAmount > 0 ? 'REFUND_PENDING' : 'CANCELLED');
        b.bus.seats.forEach((x) => (x.status = 'CANCELLED'));
        b.cancellation = { status: 'APPROVED', reason: null, createdAt: new Date().toISOString(), resolvedAt: new Date().toISOString() };
        if (q.refundAmount > 0) b.refund = { status: 'PENDING', amount: q.refundAmount, createdAt: new Date().toISOString(), processedAt: null, method: METHOD_NAMES[b.payments[0]?.gateway] ?? null };
      } else if (b.status === 'TICKETED') {
        setStatus(b, 'CANCELLATION_REQUESTED');
        b.cancellation = { status: 'REQUESTED', reason: body.reason || null, createdAt: new Date().toISOString() };
      } else {
        setStatus(b, 'CANCELLED');
        b.holdExpiresAt = null;
        b.bus?.seats.forEach((x) => (x.status = 'RELEASED'));
      }
      return { booking: b };
    },
  ],
  ['GET', /^\/me\/recent-bookings$/, (st) => ({ bookings: st.recent.map((r) => st.bookings[r]).filter(Boolean).map((b) => (refreshTimeline(b), b)) })],
  ['GET', /^\/me\/bookings$/, (st) => ({ bookings: Object.values(st.bookings).filter((b) => b.contact.email === st.user?.email || b.reference.startsWith('YHDEMO')) })],
  ['GET', /^\/auth\/me$/, (st) => ({ user: st.user })],
  ['GET', /^\/me\/profile$/, (st) => ({ profile: signedIn(st), canVerifyPhone: false })],
  [
    'PATCH',
    /^\/me\/profile$/,
    (st, _m, b: { fullName: string; phone: string | null }) => {
      const u = signedIn(st);
      if (b.phone !== u.phone) u.phoneVerified = false;
      Object.assign(u, { fullName: b.fullName, phone: b.phone });
      return { profile: u };
    },
  ],
  ['POST', /^\/me\/password$/, (_st, _m, b: { currentPassword: string; newPassword: string }) => (b.newPassword.length < 10 ? fail(400, 'Password must be at least 10 characters') : { ok: true })],
  ['POST', /^\/me\/verify\/email\/send$/, (st) => (signedIn(st), { sent: true, expiresInMinutes: 30 })],
  ['POST', /^\/me\/verify\/phone\/send$/, () => fail(503, 'We can’t send text messages yet, so mobile numbers can’t be verified for now', 'PROVIDER_NOT_CONFIGURED')],
  [
    'POST',
    /^\/me\/verify\/email$/,
    (st, _m, b: { code: string }) => {
      const u = signedIn(st);
      if (b.code !== DEMO_VERIFY) return fail(400, `That code is incorrect. In the demo the code is ${DEMO_VERIFY}.`);
      u.emailVerified = true;
      return { profile: u };
    },
  ],
  ['GET', /^\/me\/marketing$/, (st) => (signedIn(st), demoMarketing(st))],
  [
    'PUT',
    /^\/me\/marketing$/,
    (st, _m, b: { marketingConsent: boolean }) => {
      signedIn(st);
      st.marketing = { consent: b.marketingConsent, at: b.marketingConsent ? new Date().toISOString() : null };
      return demoMarketing(st);
    },
  ],
  // The demo has no real unsubscribe links; any token shows a sample address.
  ['GET', /^\/marketing\/unsubscribe$/, (st) => ({ email: 'de•••@yatrahyve.test', subscribed: st.marketing?.consent !== false })],
  ['POST', /^\/marketing\/unsubscribe$/, (st) => ((st.marketing = { consent: false, at: null }), { unsubscribed: true })],
  ['GET', /^\/me\/travellers$/, (st) => (signedIn(st), { travellers: st.travellers ?? [] })],
  [
    'POST',
    /^\/me\/travellers$/,
    (st, _m, b: SavedTraveller) => {
      signedIn(st);
      st.travellers ??= [];
      if (st.travellers.length >= 20) return fail(400, 'You can save up to 20 travellers. Remove one first.');
      const t: SavedTraveller = { ...b, id: `demo-t${Date.now()}`, dateOfBirth: b.dateOfBirth || null, lastUsedAt: null, createdAt: new Date().toISOString() };
      st.travellers.push(t);
      return { traveller: t };
    },
  ],
  [
    'PUT',
    /^\/me\/travellers\/([\w-]+)$/,
    (st, m, b: SavedTraveller) => {
      const t = (st.travellers ?? []).find((x) => x.id === m[1]);
      if (!t) return fail(404, 'Traveller not found');
      Object.assign(t, { ...b, id: t.id, dateOfBirth: b.dateOfBirth || null });
      return { traveller: t };
    },
  ],
  ['DELETE', /^\/me\/travellers\/([\w-]+)$/, (st, m) => ((st.travellers = (st.travellers ?? []).filter((x) => x.id !== m[1])), { ok: true })],
  [
    'GET',
    /^\/me\/payments$/,
    (st) => {
      signedIn(st);
      const mine = Object.values(st.bookings).filter((b) => b.contact.email === st.user?.email || b.reference.startsWith('YHDEMO'));
      return {
        payments: mine.flatMap((b) => b.payments.map((p) => ({ id: p.id, bookingReference: b.reference, productType: 'FLIGHT', method: p.gateway, methodName: METHOD_NAMES[p.gateway] ?? p.gateway, amount: p.amount, status: p.status, createdAt: p.createdAt, verifiedAt: p.verifiedAt }))),
        refunds: mine.filter((b) => b.refund).map((b) => ({ id: `${b.reference}-R`, bookingReference: b.reference, productType: 'FLIGHT', amount: b.refund!.amount, status: b.refund!.status, reason: 'Cancelled by you', methodName: 'Original payment method', createdAt: new Date().toISOString(), processedAt: null })),
      };
    },
  ],
  ['GET', /^\/support\/tickets$/, (st, _m, q?: { booking?: string }) => {
    const all = Object.values(tickets(st)).filter((t) => st.ticketAccess!.includes(t.reference) || (st.user && t.contactEmail === st.user.email));
    const list = q?.booking ? all.filter((t) => t.bookingReference === q.booking!.toUpperCase()) : all;
    return { tickets: list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(ticketListItem) };
  }],
  ['POST', /^\/support\/tickets$/, (st, _m, b: { category: SupportCategory; subject: string; message: string; bookingReference?: string | null; contact?: { email: string } | null }) => {
    const booking = b.bookingReference ? getBooking(st, b.bookingReference) : null;
    const email = st.user?.email ?? booking?.contact.email ?? b.contact?.email;
    if (!email) return fail(400, 'Tell us your name and email so we can reply');
    if ((b.subject ?? '').trim().length < 3) return fail(400, 'Add a short subject');
    if ((b.message ?? '').trim().length < 2) return fail(400, 'Please write a message');
    const ref = `SP${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const now = new Date().toISOString();
    const t: DemoTicket = { reference: ref, category: b.category, subject: b.subject.trim(), status: 'OPEN', bookingReference: booking?.reference ?? null, contactEmail: email, createdAt: now, updatedAt: now, messages: [msg('CUSTOMER', b.message.trim())] };
    tickets(st)[ref] = t;
    st.ticketAccess!.push(ref);
    return { ticket: ticketView(t) };
  }],
  ['POST', /^\/support\/tickets\/lookup$/, (st, _m, b: { reference: string; email: string }) => {
    const t = tickets(st)[String(b.reference ?? '').trim().toUpperCase()];
    if (!t || t.contactEmail !== String(b.email ?? '').trim().toLowerCase()) return fail(404, 'No support request matches that reference and email');
    if (!st.ticketAccess!.includes(t.reference)) st.ticketAccess!.push(t.reference);
    return { ticket: ticketView(t) };
  }],
  ['GET', /^\/support\/tickets\/(\w+)$/, (st, m) => ({ ticket: ticketView(visibleTicket(st, m[1])) })],
  ['POST', /^\/support\/tickets\/(\w+)\/messages$/, (st, m, b: { message: string }) => {
    const t = visibleTicket(st, m[1]);
    if (t.status === 'CLOSED') return fail(409, 'This request is closed. Please open a new one.', 'CONFLICT');
    if ((b.message ?? '').trim().length < 2) return fail(400, 'Please write a message');
    t.messages.push(msg('CUSTOMER', b.message.trim()));
    t.status = 'OPEN';
    t.updatedAt = new Date().toISOString();
    return { ticket: ticketView(t) };
  }],
  ['POST', /^\/support\/tickets\/(\w+)\/resolve$/, (st, m) => {
    const t = visibleTicket(st, m[1]);
    if (t.status === 'CLOSED') return fail(409, 'This request is already closed.', 'CONFLICT');
    t.messages.push(msg('SYSTEM', 'You marked this request as answered.'));
    t.status = 'RESOLVED';
    t.updatedAt = new Date().toISOString();
    return { ticket: ticketView(t) };
  }],
  // Password reset: no email is sent in the preview; the code is always 246810.
  ['POST', /^\/auth\/password\/forgot$/, () => ({ ok: true, expiresInMinutes: 15 })],
  [
    'POST',
    /^\/auth\/password\/(verify|reset)$/,
    (_st, m, body) => {
      if (String(body.code ?? '') !== DEMO_OTP) throw new ApiError(400, 'VALIDATION_ERROR', `That code is incorrect or has expired. Demo code: ${DEMO_OTP}`);
      if (m[1] === 'reset' && String(body.password ?? '').length < 10) throw new ApiError(400, 'VALIDATION_ERROR', 'Password must be at least 10 characters');
      return { ok: true };
    },
  ],
  [
    'POST',
    /^\/auth\/login$/,
    (st, _m, body) => {
      if (!body.email || !body.password) throw new ApiError(400, 'VALIDATION_ERROR', 'Enter your email and password');
      st.user = demoUser(body.email, body.email === 'demo@yatrahyve.test' ? 'Aasha Gurung' : body.email.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()), '9800000001', true);
      st.travellers ??= seedTravellers();
      return { user: { fullName: st.user.fullName } };
    },
  ],
  [
    'POST',
    /^\/auth\/register$/,
    (st, _m, body) => {
      if (!body.email || String(body.password ?? '').length < 10) throw new ApiError(400, 'VALIDATION_ERROR', 'Password must be at least 10 characters');
      st.user = demoUser(body.email, body.fullName, body.phone ?? null, false);
      st.travellers = [];
      st.marketing = { consent: !!body.marketingConsent, at: body.marketingConsent ? new Date().toISOString() : null };
      return { user: { fullName: body.fullName } };
    },
  ],
  [
    'POST',
    /^\/auth\/logout$/,
    (st) => {
      st.user = null;
      return {};
    },
  ],
];

const demoMarketing = (st: DemoState) => ({ marketingConsent: !!st.marketing?.consent, consentedAt: st.marketing?.at ?? null, wording: MARKETING_CONSENT_WORDING.text });

export async function handleDemoRequest<T>(method: string, url: string, body?: unknown): Promise<T> {
  await sleep(url.startsWith('/flights/search') ? LATENCY * 2 : LATENCY / 3);
  const [path, query] = url.split('?');
  const st = load();
  for (const [m, re, h] of routes) {
    const match = method === m ? path.match(re) : null;
    if (match) {
      try {
        const out = h(st, match, body ?? (query ? Object.fromEntries(new URLSearchParams(query)) : undefined));
        return clone(out) as T;
      } finally {
        save(st);
      }
    }
  }
  throw new ApiError(404, 'NOT_FOUND', `Demo API has no handler for ${method} ${path}`);
}

/** Used by the demo payment page (preview only). */
export const completeDemoPayment = (ref: string, outcome: 'success' | 'failed') => handleDemoRequest<{ booking: BookingSummary }>('POST', `/demo/payments/${ref}/complete`, { outcome });
