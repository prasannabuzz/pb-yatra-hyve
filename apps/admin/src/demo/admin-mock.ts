/**
 * DEMO DATA — design preview only (/preview/admin).
 *
 * Generates a realistic-looking but entirely invented operations dataset and
 * answers the admin API's routes with the same response shapes (including
 * /customers and /reports). Nothing here talks to
 * YatraHyve, Buddha Air or any payment provider. Actions only change this
 * in-memory copy and are reset on reload.
 */
import { auditDemo } from './audit-mock';
import { couponDemo } from './coupons-mock';
import { APPROVAL_ACTIONS, PRICING_RULE_KIND_LABELS, type PriceQuoteLine, type PricingRuleView, DEFAULT_ROLES, DEFAULT_SUPPLIER_SETTINGS, SUPPLIER_MODE_LABELS, type SupplierView, PERMISSIONS, STATUS_LABELS, permissionsFor, statusLabel, hoursUntilDeparture, dedupeTimeline, NOTIFICATION_EVENT_INFO, type BookingNote, type BookingStatus, type BookingSummary, type BusBookingDetails, type CancellationQueueRow, type FareBreakdown, type NotificationEvent, type TimelineEvent, type TravelLine, CHANNEL_LABELS, PRODUCT_LABELS, REPORT_EXPORTS, REPORT_MAX_DAYS, cancellationReasonsOf, funnelOf, groupFacts, reportCsv, salesRates, seriesOf, summariseFacts, supplierRowsOf, type Channel, type DashboardPerformance, type ProductType, type ReportExport, type ReportGranularity, type SalesFact, type SalesReport, ACCOUNT_REASON_MIN, type AdminCustomerPayment, type AdminCustomerRefund, type AdminCustomerRow, type CustomerAccountEvent, type CustomerAccountInfo, type CustomerActivity, SUPPLIER_VERIFICATION_LABELS, agreementMismatches, agreementState, type SettlementTerms, type SupplierAgreementInput, type SupplierContactInput, type SupplierManagementView, type SupplierVerificationStatus, OFFERINGS, offeringDefaultOn, offeringSwitchOnNote, appliedFxRate, type ProductSwitchView, type ExchangeRateView, type FxCurrency } from '@yatrahyve/shared';
import { ApiError } from '../api';
import { demoPendingTopups, financeDemoRoutes } from './finance-mock';
import { demoInvoicesFor, financeOpsDemoRoutes } from './finance-ops-mock';
import { notificationDemoRoutes } from './notifications-mock';
import { demoPendingBankTransfers, paymentDemoRoutes } from './payments-mock';
import { supportDemo } from './support-mock';

/* ------------------------------------------------------------- utilities */

let seed = 20261129;
const rand = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return ((seed >>> 0) % 1_000_000) / 1_000_000;
};
const pick = <T>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
const weighted = <T>(pairs: [T, number][]) => {
  const t = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rand() * t;
  for (const [v, w] of pairs) if ((r -= w) <= 0) return v;
  return pairs[0][0];
};
const code = (n: number, a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') => Array.from({ length: n }, () => a[Math.floor(rand() * a.length)]).join('');
const r2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');
const NPT = 5.75 * 3600_000;
const nptDay = (ms: number) => new Date(ms + NPT).toISOString().slice(0, 10);
const uuid = () => `${code(8, '0123456789abcdef')}-${code(4, '0123456789abcdef')}-4${code(3, '0123456789abcdef')}-a${code(3, '0123456789abcdef')}-${code(12, '0123456789abcdef')}`;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const NOW = Date.now();
const DAY = 86400_000;

/* ----------------------------------------------------------- reference */

const ROUTES: [string, string, number, number][] = [
  ['KTM', 'PKR', 3650, 25],
  ['KTM', 'BWA', 4300, 35],
  ['KTM', 'BIR', 5150, 40],
  ['KTM', 'BHR', 2950, 20],
  ['KTM', 'KEP', 6900, 55],
  ['KTM', 'BDP', 6300, 50],
  ['KTM', 'DHI', 8800, 75],
  ['KTM', 'TMI', 4800, 35],
  ['KTM', 'JKR', 3400, 25],
  ['PKR', 'BWA', 3300, 25],
];
const ROUTE_WEIGHT = [30, 14, 13, 9, 8, 7, 6, 5, 5, 3];
const FIRST = ['Aasha', 'Bikash', 'Sita', 'Ramesh', 'Anita', 'Suman', 'Pooja', 'Rajan', 'Nisha', 'Prakash', 'Sarita', 'Dipesh', 'Kabita', 'Sanjay', 'Mina', 'Arjun', 'Sunita', 'Kiran', 'Laxmi', 'Hari', 'Bina', 'Sagar', 'Rita', 'Nabin', 'Gita', 'Rohan', 'Sabina', 'Manoj', 'Asmita', 'Bishnu'];
const LAST = ['Gurung', 'Shrestha', 'Thapa', 'Sharma', 'Adhikari', 'Rai', 'Tamang', 'Karki', 'Maharjan', 'Magar', 'Poudel', 'Bhandari', 'Limbu', 'Joshi', 'KC', 'Bajracharya', 'Pandey', 'Sherpa', 'Khadka', 'Basnet'];
const GATEWAYS: [string, number][] = [
  ['esewa', 50],
  ['khalti', 35],
  ['connectips', 15],
];

/* -------------------------------------------------------------- dataset */

interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  registered: boolean;
  createdAt: string;
  city: string;
  /** 3.3: account state (registered customers only). */
  emailVerifiedAt: string | null;
  phoneVerifiedAt: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  events: CustomerAccountEvent[];
}

interface PaymentRec {
  id: string;
  bookingId: string;
  gateway: string;
  merchantReference: string;
  gatewayReference: string | null;
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'REFUNDED';
  amount: number;
  verifiedAmount: number | null;
  failureReason: string | null;
  createdAt: string;
  verifiedAt: string | null;
}

interface Rec {
  id: string;
  reference: string;
  /** Demo agency (B2B) bookings; consumer bookings have none. */
  agency?: { code: string; name: string };
  status: BookingStatus;
  pnr: string | null;
  customer: Customer;
  adults: number;
  children: number;
  tripType: 'ONE_WAY' | 'ROUND_TRIP';
  route: (typeof ROUTES)[number];
  segments: { id: string; direction: 'OUTBOUND' | 'INBOUND'; flightNumber: string; origin: string; destination: string; departureDate: string; departureTime: string; arrivalTime: string; fareClass: string }[];
  fare: FareBreakdown[];
  totalAmount: number;
  netFareTotal: number;
  serviceFeeTotal: number;
  createdAt: string;
  holdExpiresAt: string | null;
  passengers: { id: string; paxType: 'ADULT' | 'CHILD'; title: string; firstName: string; lastName: string; gender: string; nationality: string }[];
  payments: PaymentRec[];
  tickets: { passengerId: string; segmentId: string; ticketNumber: string; status: string }[];
  ticketedAt: string | null;
  lastError: string | null;
  cancellation: { id: string; status: string; reason: string | null; resolutionNote: string | null; createdAt: string; requestedBy?: string; resolvedAt?: string | null; resolvedByName?: string | null } | null;
  /** Bus bookings (3.1 demo): the trip and seats. Flights have none. Internally a bus keeps one segment for dates. */
  bus?: DemoBus;
  refund: { id: string; status: 'REQUESTED' | 'PENDING' | 'PROCESSED' | 'REJECTED'; decisionNote?: string | null; approvedAt?: string | null; amount: number; reason: string; gatewayReference: string | null; createdAt: string } | null;
}

interface DemoBus {
  operatorName: string;
  busType: string;
  originName: string;
  destinationName: string;
  arrivalDate: string;
  boarding: { id: string; name: string; time: string; landmark: string | null };
  dropping: { id: string; name: string; time: string; landmark: string | null };
  seats: { seatNumber: string; deck: 'LOWER' | 'UPPER'; passengerId: string; age: number | null; status: string }[];
}

/** The mock bus operator's services (same names as the API's test inventory). */
const BUS_LINES: [string, string, string, string, number, number, string, string][] = [
  ['KTM', 'Kathmandu', 'PKR', 'Pokhara', 1300, 420, 'Kalanki Bus Park', 'Prithvi Chowk'],
  ['KTM', 'Kathmandu', 'CHT', 'Chitwan', 1000, 330, 'Gongabu Bus Park', 'Sauraha Bus Park'],
  ['PKR', 'Pokhara', 'CHT', 'Chitwan', 900, 300, 'Prithvi Chowk', 'Sauraha Bus Park'],
  ['KTM', 'Kathmandu', 'LUM', 'Lumbini', 1400, 540, 'Kalanki Bus Park', 'Buddha Chowk'],
];
const BUS_SERVICES: [string, string, string, number][] = [
  ['Test Deluxe Travels', 'AC Deluxe 2+2', '06:30', 1],
  ['Test Tourist Coach', 'Tourist sofa seater 2+1', '07:15', 1.5],
  ['Test Express', 'Non-AC 2+2', '13:00', 0.75],
  ['Test Night Sleeper', 'AC Sleeper', '19:30', 1.5],
];
const BUS_POLICY = [
  { hoursBeforeDeparture: 24, chargePercent: 10 },
  { hoursBeforeDeparture: 12, chargePercent: 25 },
  { hoursBeforeDeparture: 4, chargePercent: 50 },
  { hoursBeforeDeparture: 0, chargePercent: 100 },
];
const addMin = (hhmm: string, min: number) => {
  const t = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) + min;
  return { time: `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`, days: Math.floor(t / 1440) };
};
const seatStatusFor = (s: BookingStatus, issued: boolean) =>
  ['TICKETED', 'CANCELLATION_REQUESTED'].includes(s) ? 'CONFIRMED' : ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(s) && issued ? 'CANCELLED' : ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED'].includes(s) ? 'HELD' : ['EXPIRED', 'CANCELLED'].includes(s) ? 'RELEASED' : 'PENDING';

/** Turns a generated flight booking into a bus booking on the mock operator (one way, adults only). */
function toBus(b: Rec) {
  const [o, oName, dst, dName, fare, mins, boardAt, dropAt] = pick(BUS_LINES);
  const [operatorName, busType, time, mult] = pick(BUS_SERVICES);
  const seg = b.segments[0];
  const arr = addMin(time, mins);
  b.tripType = 'ONE_WAY';
  b.children = 0;
  b.passengers = b.passengers.filter((p) => p.paxType === 'ADULT');
  b.route = [o, dst, fare, mins];
  b.segments = [{ ...seg, flightNumber: '', origin: o, destination: dst, departureTime: time, arrivalTime: arr.time, fareClass: '' }];
  b.totalAmount = r2(Math.round(fare * mult) * b.adults + 50 * b.adults);
  b.netFareTotal = r2(Math.round(fare * mult) * b.adults);
  b.serviceFeeTotal = r2(50 * b.adults);
  b.payments.forEach((p) => {
    p.amount = b.totalAmount;
    if (p.verifiedAmount != null) p.verifiedAmount = b.totalAmount;
  });
  if (b.refund) b.refund.amount = r2(b.netFareTotal * 0.9);
  if (b.pnr) b.pnr = `TB${b.pnr.slice(0, 6)}`;
  // One ticket per seat: drop a return flight's tickets.
  b.tickets = b.tickets.filter((t, i, all) => b.passengers.some((p) => p.id === t.passengerId) && all.findIndex((x) => x.passengerId === t.passengerId) === i).map((t) => ({ ...t, segmentId: b.segments[0].id, ticketNumber: `TBT-${t.ticketNumber.slice(3, 11)}` }));
  if (b.cancellation?.resolutionNote) b.cancellation.resolutionNote = 'Cancelled with the operator: 10% cancellation charge, service fee kept';
  if (b.cancellation && b.cancellation.status === 'REQUESTED') b.cancellation.reason = pick(['Change of travel plans', 'Going by flight instead', 'Wrong travel date']);
  if (b.lastError?.startsWith('issue_ticket')) b.lastError = 'confirm: TIMEOUT after 30000ms; the operator did not confirm the seats';
  if (b.lastError?.startsWith('hold')) b.lastError = 'hold: seat no longer available';
  const issued = b.tickets.length > 0;
  b.bus = {
    operatorName,
    busType,
    originName: oName,
    destinationName: dName,
    arrivalDate: nptDay(Date.parse(`${seg.departureDate}T00:00:00+05:45`) + arr.days * DAY + 6 * 3600_000),
    boarding: { id: 'bp1', name: boardAt, time, landmark: null },
    dropping: { id: 'dp1', name: dropAt, time: arr.time, landmark: null },
    seats: b.passengers.map((p, i) => ({ seatNumber: `${String.fromCharCode(65 + Math.floor((i + 4) / 4))}${(i % 4) + 1}`, deck: 'LOWER' as const, passengerId: p.id, age: 22 + Math.floor(rand() * 40), status: seatStatusFor(b.status, issued) })),
  };
}

function fareFor(base: number, adults: number, children: number): FareBreakdown[] {
  const mk = (paxType: 'ADULT' | 'CHILD', count: number): FareBreakdown => {
    const fareCharge = r2(base * (paxType === 'CHILD' ? 0.67 : 1));
    const surcharge = 950;
    const commission = paxType === 'ADULT' ? 125 : 85;
    const vat = r2((fareCharge + surcharge - commission) * 0.13);
    const psc = 200;
    const netFare = r2(fareCharge + surcharge - commission + vat + psc);
    return { paxType, count, fareCharge, surcharge, commission, vat, gst: 0, psc, netFare, markup: 0, serviceFee: 150, discount: 0, totalPerPax: r2(netFare + 150) };
  };
  return [mk('ADULT', adults), ...(children ? [mk('CHILD', children)] : [])];
}

const customers: Customer[] = Array.from({ length: 140 }, (_, i) => {
  const f = pick(FIRST);
  const l = pick(LAST);
  return {
    id: `CUS-${String(1001 + i)}`,
    name: `${f} ${l}`,
    email: `${f}.${l}${i % 7 === 0 ? i : ''}`.toLowerCase().replace(/\s/g, '') + '@example.com',
    phone: `98${Math.floor(10000000 + rand() * 89999999)}`,
    registered: rand() > 0.35,
    createdAt: new Date(NOW - (40 + rand() * 300) * DAY).toISOString(),
    city: pick(['Kathmandu', 'Lalitpur', 'Pokhara', 'Biratnagar', 'Butwal', 'Chitwan', 'Dharan', 'Nepalgunj']),
    emailVerifiedAt: null,
    phoneVerifiedAt: null,
    isActive: true,
    lastLoginAt: null,
    events: [],
  };
});
// Account state is derived from the index (not the random stream) so the rest of the demo data stays put.
customers.forEach((c, i) => {
  if (!c.registered) return;
  const at = (days: number) => new Date(Math.min(NOW - 3600_000, Date.parse(c.createdAt) + days * DAY)).toISOString();
  if (i % 4 !== 1) c.emailVerifiedAt = at(0.01);
  if (i % 3 === 0) c.phoneVerifiedAt = at(2);
  c.lastLoginAt = new Date(NOW - ((i * 37) % 60) * DAY - ((i * 13) % 20) * 3600_000).toISOString();
  if (i === 17 || i === 88) {
    c.isActive = false;
    const off = NOW - (i === 17 ? 6 : 19) * DAY;
    c.events = [{ id: `demo-acct-${i}`, action: 'DEACTIVATE', reason: i === 17 ? 'Repeated chargebacks reported by eSewa on three bookings' : 'Customer asked us to close the account', staffName: 'Bikash Shrestha', createdAt: new Date(off).toISOString() }];
    // They can't have signed in since.
    if (Date.parse(c.lastLoginAt) > off) c.lastLoginAt = new Date(off - 2 * DAY).toISOString();
  }
});

function statusFor(ageDays: number): BookingStatus {
  if (ageDays < 0.45)
    return weighted<BookingStatus>([
      ['RESERVED', 18],
      ['PAYMENT_PENDING', 10],
      ['TICKET_ISSUANCE_PENDING', 4],
      ['PASSENGER_DETAILS_SUBMITTED', 3],
      ['RESERVATION_PENDING', 3],
      ['TICKETED', 50],
      ['PAYMENT_FAILED', 6],
      ['TICKETING_FAILED', 2],
    ]);
  return weighted<BookingStatus>([
    ['TICKETED', 66],
    ['EXPIRED', 9],
    ['CANCELLED', 5],
    ['FAILED', 3],
    ['TICKETING_FAILED', 1.5],
    ['CANCELLATION_REQUESTED', 2],
    ['REFUND_PENDING', 2],
    ['REFUNDED', 3.5],
    ['PAYMENT_FAILED', 1],
  ]);
}

function makeBooking(createdMs: number): Rec {
  const id = uuid();
  const reference = `YH${code(6)}`;
  const route = weighted(ROUTES.map((r, i) => [r, ROUTE_WEIGHT[i]] as [(typeof ROUTES)[number], number]));
  const reverse = rand() < 0.4;
  const [o, dest] = reverse ? [route[1], route[0]] : [route[0], route[1]];
  const customer = customers[Math.floor(Math.pow(rand(), 1.6) * customers.length)];
  const adults = weighted([
    [1, 55],
    [2, 30],
    [3, 9],
    [4, 6],
  ]);
  const children = rand() < 0.15 ? 1 : 0;
  const tripType = rand() < 0.22 ? 'ROUND_TRIP' : 'ONE_WAY';
  const ageDays = (NOW - createdMs) / DAY;
  const status = statusFor(ageDays);
  const depMs = createdMs + (1 + Math.floor(rand() * 20)) * DAY;
  const depMin = pick([390, 435, 520, 605, 700, 800, 890, 975]);
  const mk = (dir: 'OUTBOUND' | 'INBOUND', from: string, to: string, ms: number, min: number, i: number) => ({
    id: `${id}-S${i}`,
    direction: dir,
    flightNumber: `U4 ${600 + Math.floor(rand() * 60) * 2 + (dir === 'INBOUND' ? 1 : 0)}`,
    origin: from,
    destination: to,
    departureDate: nptDay(ms),
    departureTime: `${pad(Math.floor(min / 60))}:${pad(min % 60)}`,
    arrivalTime: `${pad(Math.floor((min + route[3]) / 60))}:${pad((min + route[3]) % 60)}`,
    fareClass: pick(['Y', 'M', 'O']),
  });
  const segments = [mk('OUTBOUND', o, dest, depMs, depMin, 0), ...(tripType === 'ROUND_TRIP' ? [mk('INBOUND', dest, o, depMs + (2 + Math.floor(rand() * 5)) * DAY, pick([610, 820, 940]), 1)] : [])];
  const base = Math.round((route[2] * (0.9 + rand() * 0.25)) / 10) * 10;
  const one = fareFor(base, adults, children);
  const fare = tripType === 'ROUND_TRIP' ? one.map((b) => ({ ...b, fareCharge: b.fareCharge * 2, surcharge: b.surcharge * 2, commission: b.commission * 2, vat: r2(b.vat * 2), psc: b.psc * 2, netFare: r2(b.netFare * 2), serviceFee: b.serviceFee * 2, totalPerPax: r2(b.totalPerPax * 2) })) : one;
  const totalAmount = r2(fare.reduce((s, b) => s + b.totalPerPax * b.count, 0));
  const netFareTotal = r2(fare.reduce((s, b) => s + b.netFare * b.count, 0));
  const passengers = [
    ...Array.from({ length: adults }, (_, i) => {
      const first = i === 0 ? customer.name.split(' ')[0] : pick(FIRST);
      const female = /a$|i$|ta$/.test(first);
      return { id: `${id}-P${i}`, paxType: 'ADULT' as const, title: female ? pick(['Ms', 'Mrs']) : 'Mr', firstName: first, lastName: customer.name.split(' ')[1], gender: female ? 'FEMALE' : 'MALE', nationality: 'NP' };
    }),
    ...Array.from({ length: children }, (_, i) => ({ id: `${id}-C${i}`, paxType: 'CHILD' as const, title: 'Mstr', firstName: pick(FIRST), lastName: customer.name.split(' ')[1], gender: 'MALE', nationality: 'NP' })),
  ];
  const paidStatuses: BookingStatus[] = ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED', 'TICKETING_FAILED', 'CANCELLATION_REQUESTED', 'REFUND_PENDING', 'REFUNDED'];
  const created = new Date(createdMs).toISOString();
  const payments: PaymentRec[] = [];
  const gw = weighted(GATEWAYS);
  if (status === 'PAYMENT_FAILED' || (paidStatuses.includes(status) && rand() < 0.08)) {
    payments.push({ id: uuid(), bookingId: id, gateway: weighted(GATEWAYS), merchantReference: `EYP-${code(10)}`, gatewayReference: null, status: 'FAILED', amount: totalAmount, verifiedAmount: null, failureReason: pick(['User cancelled at gateway', 'Insufficient wallet balance', 'Gateway verification failed']), createdAt: new Date(createdMs + 3 * 60_000).toISOString(), verifiedAt: null });
  }
  if (paidStatuses.includes(status)) {
    const at = createdMs + 6 * 60_000 + rand() * 6 * 60_000;
    payments.push({ id: uuid(), bookingId: id, gateway: gw, merchantReference: `EYP-${code(10)}`, gatewayReference: `${gw.toUpperCase().slice(0, 3)}${code(9, '0123456789')}`, status: status === 'REFUNDED' ? 'REFUNDED' : 'SUCCESS', amount: totalAmount, verifiedAmount: totalAmount, failureReason: null, createdAt: new Date(at).toISOString(), verifiedAt: new Date(at + 20_000).toISOString() });
  }
  if (status === 'PAYMENT_PENDING') payments.push({ id: uuid(), bookingId: id, gateway: gw, merchantReference: `EYP-${code(10)}`, gatewayReference: null, status: 'PENDING', amount: totalAmount, verifiedAmount: null, failureReason: null, createdAt: new Date(NOW - rand() * 8 * 60_000).toISOString(), verifiedAt: null });

  const issued = ['TICKETED', 'CANCELLATION_REQUESTED'].includes(status) || (status === 'REFUNDED' && rand() < 0.6) || status === 'REFUND_PENDING';
  const tickets = issued ? passengers.flatMap((p) => segments.map((s) => ({ passengerId: p.id, segmentId: s.id, ticketNumber: `109${code(10, '0123456789')}`, status: ['TICKETED', 'CANCELLATION_REQUESTED'].includes(status) ? 'ISSUED' : 'VOID' }))) : [];
  const hasPnr = !['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'FAILED'].includes(status);
  return {
    id,
    reference,
    status,
    pnr: hasPnr ? code(6) : null,
    customer,
    adults,
    children,
    tripType,
    route,
    segments,
    fare,
    totalAmount,
    netFareTotal,
    serviceFeeTotal: r2(totalAmount - netFareTotal),
    createdAt: created,
    holdExpiresAt: ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(status) ? new Date(Math.max(NOW + 2 * 60_000, createdMs + 20 * 60_000) + rand() * 15 * 60_000).toISOString() : status === 'EXPIRED' ? new Date(createdMs + 20 * 60_000).toISOString() : null,
    passengers,
    payments,
    tickets,
    ticketedAt: issued ? new Date(createdMs + 14 * 60_000).toISOString() : null,
    lastError: status === 'TICKETING_FAILED' ? 'issue_ticket: TIMEOUT after 30000ms — transaction lookup returned no ticket' : status === 'FAILED' ? 'hold: Seat not available (fare class closed)' : null,
    cancellation: ['CANCELLATION_REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'CANCELLED'].includes(status) && issued ? { id: uuid(), status: status === 'CANCELLATION_REQUESTED' ? 'REQUESTED' : 'APPROVED', reason: pick(['Change of travel plans', 'Medical reason', 'Flight rescheduled by airline', 'Booked wrong date']), resolutionNote: status === 'CANCELLATION_REQUESTED' ? null : 'Cancelled with Buddha Air reservations desk; 10% cancellation charge applied', createdAt: new Date(createdMs + 2 * DAY).toISOString() } : null,
    refund: ['REFUND_PENDING', 'REFUNDED'].includes(status) ? { id: uuid(), status: status === 'REFUNDED' ? 'PROCESSED' : 'PENDING', amount: r2(totalAmount * 0.9), reason: issued ? 'Customer cancellation' : 'Ticketing failed — full refund', gatewayReference: status === 'REFUNDED' ? `RF${code(8, '0123456789')}` : null, createdAt: new Date(createdMs + 2.2 * DAY).toISOString() } : null,
  };
}

// ~55 days of history, busier recently and at weekends; a handful created in the last hours.
const bookings: Rec[] = [];
for (let dayAgo = 55; dayAgo >= 0; dayAgo--) {
  const dow = new Date(NOW - dayAgo * DAY).getDay();
  const trend = 1 + (55 - dayAgo) / 90;
  const n = Math.round((6 + rand() * 5) * trend * (dow === 5 || dow === 6 ? 1.35 : 1));
  for (let i = 0; i < n; i++) {
    const ms = dayAgo === 0 ? NOW - rand() * Math.min(10, ((NOW + NPT) % DAY) / 3600_000) * 3600_000 : NOW - dayAgo * DAY - rand() * 12 * 3600_000;
    bookings.push(makeBooking(ms));
  }
}
bookings.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const DEMO_AGENCY = { code: 'AG00001', name: 'Himal Travels Pvt Ltd (demo)' };
const notAfterNow = (iso: string, minutesAgo: number) => new Date(Math.min(Date.parse(iso), NOW - minutesAgo * 60_000)).toISOString();
bookings.forEach((b, i) => {
  // A request or refund can't be dated after "now", even for a booking made yesterday.
  if (b.cancellation) b.cancellation.createdAt = notAfterNow(b.cancellation.createdAt, 40);
  if (b.refund) b.refund.createdAt = notAfterNow(b.refund.createdAt, 20);
  if (i % 7 === 3) b.agency = DEMO_AGENCY;
  else if (i % 4 === 1) toBus(b);
});
// Make sure the cancellation queue shows both products.
bookings.find((b) => b.status === 'CANCELLATION_REQUESTED' && !b.bus && !b.agency && bookings.filter((x) => x.status === 'CANCELLATION_REQUESTED' && x.bus).length === 0 && (toBus(b), true));
const byRef = new Map(bookings.map((b) => [b.reference, b]));
const byId = new Map(bookings.map((b) => [b.id, b]));

/* --------------------------------------------------------------- views */

const paymentStatusOf = (b: Rec) => (b.payments.find((p) => p.status === 'SUCCESS' || p.status === 'REFUNDED') ?? b.payments[0])?.status ?? 'NONE';
const ticketStatusOf = (b: Rec) =>
  b.tickets.some((t) => t.status === 'ISSUED') ? 'ISSUED' : b.status === 'TICKETING_FAILED' ? 'FAILED' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(b.status) ? 'PENDING' : b.tickets.length ? 'VOID' : 'NONE';

function travelOf(b: Rec): TravelLine {
  const s = b.segments[0];
  return b.bus
    ? { origin: s.origin, originName: b.bus.originName, destination: s.destination, destinationName: b.bus.destinationName, departureDate: s.departureDate, departureTime: s.departureTime, carrier: b.bus.operatorName, detail: b.bus.busType, roundTrip: false }
    : { origin: s.origin, originName: null, destination: s.destination, destinationName: null, departureDate: s.departureDate, departureTime: s.departureTime, carrier: 'Buddha Air', detail: s.flightNumber, roundTrip: b.segments.length > 1 };
}

function busDetails(b: Rec): BusBookingDetails | null {
  if (!b.bus) return null;
  const s = b.segments[0];
  return {
    operatorName: b.bus.operatorName,
    busType: b.bus.busType,
    origin: s.origin,
    originName: b.bus.originName,
    destination: s.destination,
    destinationName: b.bus.destinationName,
    departureDate: s.departureDate,
    departureTime: s.departureTime,
    arrivalDate: b.bus.arrivalDate,
    arrivalTime: s.arrivalTime,
    boardingPoint: b.bus.boarding,
    droppingPoint: b.bus.dropping,
    cancellationPolicy: BUS_POLICY,
    testInventory: true,
    seats: b.bus.seats.map((x) => ({ ...x, ticketNumber: b.tickets.find((t) => t.passengerId === x.passengerId)?.ticketNumber ?? null })),
  };
}

function row(b: Rec) {
  return {
    id: b.id,
    reference: b.reference,
    productType: b.bus ? ('BUS' as const) : ('FLIGHT' as const),
    channel: b.agency ? ('B2B' as const) : ('B2C' as const),
    status: b.status,
    pnr: b.pnr,
    contactName: b.customer.name,
    totalAmount: b.totalAmount,
    tripType: b.tripType,
    createdAt: b.createdAt,
    adults: b.adults,
    children: b.children,
    segments: b.bus ? [] : b.segments.map((s) => ({ flightNumber: s.flightNumber, origin: s.origin, destination: s.destination, departureDate: s.departureDate, departureTime: s.departureTime })),
    // Same extended row fields as the live GET /api/admin/bookings.
    airline: b.bus ? null : 'Buddha Air',
    travel: travelOf(b),
    contactEmail: b.customer.email,
    customerId: b.customer.id,
    paymentStatus: paymentStatusOf(b),
    ticketStatus: ticketStatusOf(b),
    holdExpiresAt: b.holdExpiresAt,
    ticketNumbers: b.tickets.filter((t) => t.status === 'ISSUED').map((t) => t.ticketNumber),
    gateway: b.payments.find((p) => p.status === 'SUCCESS')?.gateway ?? b.payments[0]?.gateway ?? null,
  };
}

function summary(b: Rec): BookingSummary {
  return {
    reference: b.reference,
    productType: b.bus ? ('BUS' as const) : ('FLIGHT' as const),
    channel: b.agency ? 'B2B' : 'B2C',
    agency: b.agency ?? null,
    status: b.status,
    statusLabel: b.bus ? statusLabel(b.status, 'BUS') : STATUS_LABELS[b.status],
    tripType: b.tripType,
    pnr: b.pnr,
    totalAmount: b.totalAmount,
    currency: 'NPR',
    coupon: null,
    holdExpiresAt: b.holdExpiresAt,
    createdAt: b.createdAt,
    segments: b.bus ? [] : b.segments.map((s) => ({ ...s, airlineName: 'Buddha Air' })),
    bus: busDetails(b),
    passengers: b.passengers.map((p) => ({ ...p, tickets: b.tickets.filter((t) => t.passengerId === p.id).map((t) => ({ segmentId: t.segmentId, ticketNumber: t.ticketNumber, status: t.status })) })),
    contact: { name: b.customer.name, email: b.customer.email, phone: b.customer.phone },
    payments: b.payments.map((p) => ({ id: p.id, gateway: p.gateway, status: p.status, amount: p.amount, reference: p.merchantReference, createdAt: p.createdAt, verifiedAt: p.verifiedAt })),
    fareBreakdown: b.fare,
    cancellation: b.cancellation ? { status: b.cancellation.status, reason: b.cancellation.reason, createdAt: b.cancellation.createdAt, resolvedAt: b.cancellation.resolvedAt ?? null } : null,
    refund: b.refund ? { status: b.refund.status, amount: b.refund.amount, createdAt: b.refund.createdAt } : null,
    capabilities: { roundTrip: true, infants: false, holds: true, fareRevalidation: 'research', cancellation: false, refund: false, invoiceDownload: true, flightStatus: true, transactionLookup: true },
    ticketEmailSent: b.tickets.length > 0,
  };
}

const PATHS: Partial<Record<BookingStatus, BookingStatus[]>> = {
  RESERVATION_PENDING: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING'],
  RESERVED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED'],
  PAYMENT_PENDING: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING'],
  PAYMENT_FAILED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'],
  TICKET_ISSUANCE_PENDING: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'],
  TICKETED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED'],
  TICKETING_FAILED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED'],
  CANCELLATION_REQUESTED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED', 'CANCELLATION_REQUESTED'],
  REFUND_PENDING: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING'],
  REFUNDED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'],
  EXPIRED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'EXPIRED'],
  CANCELLED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'CANCELLED'],
  FAILED: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'FAILED'],
};

function detail(b: Rec) {
  const path = PATHS[b.status] ?? [b.status];
  const t0 = Date.parse(b.createdAt);
  // Steps from the cancellation request on happen when the request was made.
  const cAt = b.cancellation ? Date.parse(b.cancellation.createdAt) : null;
  const cIdx = path.indexOf('CANCELLATION_REQUESTED');
  const stepAt = (i: number) => (cAt != null && cIdx >= 0 && i >= cIdx ? cAt + (i - cIdx) * 3 * 3600_000 : t0 + i * 90_000);
  const history = path.map((s, i) => ({ id: `${b.id}-H${i}`, fromStatus: i ? path[i - 1] : null, toStatus: s, actorType: ['TICKETED', 'TICKET_ISSUANCE_PENDING', 'EXPIRED'].includes(s) ? 'system' : ['CANCELLED', 'REFUNDED'].includes(s) ? 'admin' : 'customer', actorId: null, reason: s === 'EXPIRED' ? 'Hold expired before payment' : s === 'TICKETING_FAILED' ? `${b.bus ? 'Operator' : 'Airline'} did not confirm the ticket` : s === 'CANCELLATION_REQUESTED' ? (b.cancellation?.reason ?? null) : null, createdAt: new Date(Math.min(stepAt(i), NOW - 5 * 60_000)).toISOString() }));
  const paidOnce = b.payments.some((p) => p.status === 'SUCCESS');
  const ops = (b.bus ? [['search', 600], ['seat_layout', 450], ['hold', 900], ...(paidOnce ? [['confirm', 1500], ['get_booking', 500]] : [])] : [['search', 1400], ['hold', 2100], ...(paidOnce ? [['issue_ticket', 3200], ['transaction_lookup', 900]] : [])]) as [string, number][];
  const failOp = b.bus ? 'confirm' : 'issue_ticket';
  const apiCalls = ops.map(([op, ms], i) => ({
    id: `${b.id}-A${i}`,
    provider: b.bus ? 'mock-bus' : 'buddha-air',
    operation: op,
    outcome: b.status === 'TICKETING_FAILED' && op === failOp ? 'TIMEOUT' : b.status === 'FAILED' && op === 'hold' ? 'HTTP_ERROR' : 'SUCCESS',
    responseStatus: b.status === 'TICKETING_FAILED' && op === failOp ? null : b.status === 'FAILED' && op === 'hold' ? 422 : 200,
    durationMs: Math.round(ms * (0.7 + rand() * 0.6)),
    createdAt: new Date(t0 + i * 60_000).toISOString(),
    requestBody: b.bus ? { origin: b.segments[0].origin, destination: b.segments[0].destination, date: b.segments[0].departureDate, '…': 'masked' } : { agency_id: '****', sector_from: b.segments[0].origin, sector_to: b.segments[0].destination, flight_date: b.segments[0].departureDate, '…': 'masked' },
    responseBody: { status: 'OK', pnr: b.pnr ? `${b.pnr.slice(0, 2)}****` : null, '…': 'truncated in demo' },
    errorMessage: b.status === 'TICKETING_FAILED' && op === failOp ? 'Request timed out after 30000ms' : null,
  }));
  const out = {
    booking: summary(b),
    internal: { id: b.id, provider: b.bus ? 'mock-bus' : 'buddha-air', providerTransactionId: b.bus ? `MB-${b.id.slice(0, 8).toUpperCase()}` : `BA-TXN-${b.id.slice(0, 8).toUpperCase()}`, netFareTotal: b.netFareTotal, markupTotal: 0, serviceFeeTotal: b.serviceFeeTotal, discountTotal: 0, agencyCommissionTotal: agencyCommissionOf(b), ticketingAttempts: b.status === 'TICKETING_FAILED' ? 2 : b.tickets.length ? 1 : 0, reconcileAttempts: b.status === 'TICKETING_FAILED' ? 1 : 0, lastError: b.lastError, updatedAt: history.at(-1)!.createdAt },
    history,
    payments: b.payments.map((p) => ({ ...p, events: [{ id: `${p.id}-E1`, type: 'initiated', payload: { gateway: p.gateway }, createdAt: p.createdAt }, ...(p.verifiedAt ? [{ id: `${p.id}-E2`, type: 'verified', payload: { amount: p.verifiedAmount }, createdAt: p.verifiedAt }] : []), ...(p.status === 'FAILED' ? [{ id: `${p.id}-E3`, type: 'failed', payload: { reason: p.failureReason }, createdAt: p.createdAt }] : [])] })),
    reservations: b.pnr ? [{ id: `${b.id}-R`, status: ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(b.status) ? 'HELD' : b.status === 'EXPIRED' || b.status === 'CANCELLED' ? 'RELEASED' : 'CONFIRMED', pnr: b.pnr, providerReference: `${b.bus ? 'MB' : 'BA'}-${b.pnr}`, holdExpiresAt: b.holdExpiresAt ?? new Date(t0 + 20 * 60_000).toISOString(), expirySource: b.bus ? 'operator' : 'airline', createdAt: new Date(t0 + 90_000).toISOString() }] : [],
    apiCalls,
    notifications: b.tickets.length ? [{ id: `${b.id}-N`, template: 'TICKET_ISSUED', event: 'TICKET_ISSUED', channel: 'EMAIL', status: 'SENT', recipient: b.customer.email, attempts: 1, createdAt: b.ticketedAt!, sentAt: b.ticketedAt!, error: null, sensitive: false }] : [],
    cancellations: b.cancellation ? [b.cancellation] : [],
    refunds: b.refund ? [{ ...b.refund }] : [],
    invoices: demoInvoicesFor(b.reference),
    priceQuotes: b.bus ? [] : [demoQuote(b)],
    notes: notesOf(b),
  };
  return { ...out, timeline: demoTimeline(b, out) };
}

/* ------------------------------------------------------- notes & timeline (3.1) */

const demoNotes = new Map<string, BookingNote[]>();
function notesOf(b: Rec): BookingNote[] {
  return demoNotes.get(b.reference) ?? [];
}

function demoTimeline(b: Rec, det: { history: { id: string; toStatus: string; actorType: string; reason: string | null; createdAt: string }[]; payments: (PaymentRec & { events: { id: string; type: string; createdAt: string }[] })[]; notifications: { id: string; template: string; channel?: string; status: string; createdAt: string; sentAt?: string | null; error: string | null }[]; notes: BookingNote[]; refunds: NonNullable<Rec['refund']>[] }): TimelineEvent[] {
  const who = (t: string) => (t === 'admin' ? 'Sabina Thapa' : t === 'customer' ? 'Customer' : 'System');
  const out: TimelineEvent[] = [];
  for (const h of det.history) out.push({ id: `h:${h.id}`, at: h.createdAt, kind: 'status', title: statusLabel(h.toStatus as BookingStatus, b.bus ? 'BUS' : 'FLIGHT'), detail: h.reason, actor: who(h.actorType), status: h.toStatus });
  for (const p of det.payments) {
    out.push({ id: `p:${p.id}`, at: p.createdAt, kind: 'payment', title: `Payment of NPR ${p.amount.toLocaleString('en-IN')} started (${p.gateway})`, detail: p.merchantReference, actor: null, status: p.status });
    if (p.verifiedAt) out.push({ id: `pv:${p.id}`, at: p.verifiedAt, kind: 'payment', title: 'Payment verified with the gateway', detail: p.gateway, actor: null, status: null });
  }
  for (const n of det.notifications) out.push({ id: `n:${n.id}`, at: n.sentAt ?? n.createdAt, kind: 'message', title: `${NOTIFICATION_EVENT_INFO[n.template as NotificationEvent]?.label ?? n.template} (${(n.channel ?? 'email').toLowerCase()})`, detail: n.error, actor: null, status: n.status });
  for (const n of det.notes) out.push({ id: `note:${n.id}`, at: n.createdAt, kind: 'note', title: 'Internal note', detail: n.body, actor: n.staffName, status: null });
  const c = b.cancellation;
  if (c) {
    out.push({ id: `c:${c.id}`, at: c.createdAt, kind: 'cancellation', title: 'Cancellation requested', detail: c.reason, actor: who(c.requestedBy ?? 'customer'), status: 'REQUESTED' });
    if (c.status !== 'REQUESTED') out.push({ id: `cr:${c.id}`, at: c.resolvedAt ?? new Date(Date.parse(c.createdAt) + 3 * 3600_000).toISOString(), kind: 'cancellation', title: c.status === 'APPROVED' ? 'Cancellation approved' : 'Cancellation rejected', detail: c.resolutionNote, actor: c.resolvedByName ?? 'Sabina Thapa', status: c.status });
  }
  for (const r of det.refunds) {
    out.push({ id: `r:${r.id}`, at: r.createdAt, kind: 'refund', title: `Refund of NPR ${r.amount.toLocaleString('en-IN')} queued`, detail: r.reason, actor: null, status: 'PENDING' });
    if (r.status === 'PROCESSED') out.push({ id: `rp:${r.id}`, at: new Date(Date.parse(r.createdAt) + DAY).toISOString(), kind: 'refund', title: `Refund of NPR ${r.amount.toLocaleString('en-IN')} paid`, detail: r.gatewayReference, actor: 'Rajan Shrestha', status: 'PROCESSED' });
  }
  for (const t of support.forBooking(b.reference)) {
    out.push({ id: `t:${t.reference}`, at: t.createdAt, kind: 'support', title: `Support request ${t.reference} opened: ${t.subject}`, detail: null, actor: 'Customer', status: t.status, ref: t.reference });
    t.messages.slice(1).forEach((m) => out.push({ id: `tm:${m.id}`, at: m.createdAt, kind: 'support', title: m.internal ? `Internal note on ${t.reference}` : m.author === 'STAFF' ? `Reply on ${t.reference}` : `Customer wrote on ${t.reference}`, detail: m.body.length > 160 ? `${m.body.slice(0, 159)}…` : m.body, actor: m.author === 'CUSTOMER' ? 'Customer' : m.authorName, status: null, ref: t.reference }));
  }
  return dedupeTimeline(out);
}

function cancellationRows(q: URLSearchParams) {
  const status = q.get('status') ?? 'REQUESTED';
  const product = q.get('product');
  const inProduct = bookings.filter((b) => b.cancellation && (!product || (product === 'BUS') === !!b.bus));
  const counts: Record<string, number> = {};
  for (const b of inProduct) counts[b.cancellation!.status] = (counts[b.cancellation!.status] ?? 0) + 1;
  const list = inProduct.filter((b) => b.cancellation!.status === status);
  const dep = (b: Rec) => `${b.segments[0].departureDate} ${b.segments[0].departureTime}`;
  const nowNpt = new Date(Date.now() + NPT).toISOString().slice(0, 16).replace('T', ' ');
  const gone = (b: Rec) => (dep(b) < nowNpt ? 1 : 0);
  list.sort((a, b) => (status === 'REQUESTED' ? gone(a) - gone(b) || dep(a).localeCompare(dep(b)) : (b.cancellation!.resolvedAt ?? b.cancellation!.createdAt).localeCompare(a.cancellation!.resolvedAt ?? a.cancellation!.createdAt)));
  const p = paginate(list, q);
  const cancellations: CancellationQueueRow[] = p.slice.map((b) => {
    const c = b.cancellation!;
    const t = travelOf(b);
    return {
      id: c.id,
      status: c.status as CancellationQueueRow['status'],
      reason: c.reason,
      requestedBy: c.requestedBy ?? 'customer',
      requestedAt: c.createdAt,
      resolvedAt: c.status === 'REQUESTED' ? null : (c.resolvedAt ?? new Date(Date.parse(c.createdAt) + 3 * 3600_000).toISOString()),
      resolvedByName: c.status === 'REQUESTED' ? null : (c.resolvedByName ?? 'Sabina Thapa'),
      resolutionNote: c.resolutionNote,
      booking: { reference: b.reference, productType: b.bus ? 'BUS' : 'FLIGHT', status: b.status, pnr: b.pnr, contactName: b.customer.name, totalAmount: b.totalAmount, provider: b.bus ? 'mock-bus' : 'buddha-air' },
      travel: t,
      hoursToDeparture: t.departureTime ? Math.round(hoursUntilDeparture(t.departureDate, t.departureTime) * 10) / 10 : null,
      supportTickets: support.chips(b.reference, 'cancellation'),
    };
  });
  return { total: p.total, page: p.page, pageSize: p.pageSize, counts, cancellations };
}

function demoQuote(b: { id: string; createdAt: string; netFareTotal: number; serviceFeeTotal: number; totalAmount: number; fare: FareBreakdown[] }) {
  const lines: PriceQuoteLine[] = b.fare.flatMap((f) => [
    { paxType: f.paxType, paxCount: f.count, component: 'SUPPLIER_COST' as const, ruleId: null, label: `${f.paxType === 'ADULT' ? 'Adult' : 'Child'} net fare (supplier)`, amountPerPax: f.netFare, amountTotal: r2(f.netFare * f.count) },
    { paxType: f.paxType, paxCount: f.count, component: 'SUPPLIER_COMMISSION' as const, ruleId: 'demo-r2', label: 'Buddha Air commission passed on (NPR 125)', amountPerPax: f.commission, amountTotal: r2(f.commission * f.count) },
    { paxType: f.paxType, paxCount: f.count, component: 'SERVICE_FEE' as const, ruleId: 'demo-r1', label: 'Consumer service fee (NPR 150)', amountPerPax: f.serviceFee, amountTotal: r2(f.serviceFee * f.count) },
  ]);
  return { id: `${b.id}-Q`, reason: 'BOOKING' as const, channel: 'B2C' as const, currency: 'NPR', createdAt: b.createdAt, supplierCost: b.netFareTotal, markup: 0, serviceFee: b.serviceFeeTotal, discount: 0, sellingPrice: b.totalAmount, agencyCommission: 0, platformRevenue: b.serviceFeeTotal, lines };
}

/* ---------------------------------------------------------- pricing rules */

const ruleBase = { description: null, minAmount: null, maxAmount: null, productType: 'FLIGHT' as const, supplierCode: null, channel: null, agencyId: null, agency: null, paxType: null, origin: null, destination: null, validFrom: null, validTo: null, priority: 0, version: 1, createdByName: 'Sita Karki', publishedByName: 'Bikash Shrestha', retiredAt: null, pendingApproval: null };
const demoRules: PricingRuleView[] = [
  { ...ruleBase, id: 'demo-r1', name: 'Consumer service fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 150, channel: 'B2C', status: 'ACTIVE', publishedAt: '2026-10-02T09:12:00.000Z', updatedAt: '2026-10-02T09:12:00.000Z' },
  { ...ruleBase, id: 'demo-r2', name: 'Buddha Air commission passed on (adult)', description: 'Within the contracted NPR 150 cap.', kind: 'SUPPLIER_COMMISSION', calc: 'FIXED', value: 125, supplierCode: 'buddha-air', paxType: 'ADULT', status: 'ACTIVE', publishedAt: '2026-10-02T09:12:00.000Z', updatedAt: '2026-10-02T09:12:00.000Z' },
  { ...ruleBase, id: 'demo-r3', name: 'Buddha Air commission passed on (child)', kind: 'SUPPLIER_COMMISSION', calc: 'FIXED', value: 85, supplierCode: 'buddha-air', paxType: 'CHILD', status: 'ACTIVE', publishedAt: '2026-10-02T09:12:00.000Z', updatedAt: '2026-10-02T09:12:00.000Z' },
  { ...ruleBase, id: 'demo-r4', name: 'Agency standard commission', kind: 'AGENCY_COMMISSION', calc: 'PERCENT', value: 1, maxAmount: 120, channel: 'B2B', status: 'ACTIVE', publishedAt: '2026-11-05T06:40:00.000Z', updatedAt: '2026-11-05T06:40:00.000Z' },
  { ...ruleBase, id: 'demo-r5', name: 'Mountain flight markup', description: 'Everest sightseeing demand peak.', kind: 'MARKUP', calc: 'PERCENT', value: 3, maxAmount: 400, origin: 'KTM', destination: 'KTM', validFrom: '2026-12-15T00:00:00.000Z', validTo: '2027-01-15T00:00:00.000Z', priority: 10, status: 'DRAFT', publishedAt: null, publishedByName: null, updatedAt: '2026-12-01T11:05:00.000Z', pendingApproval: { id: 'demo-ap', op: 'publish', requestedByName: 'Sita Karki' } },
  { ...ruleBase, id: 'demo-r6', name: 'Dashain festival discount', kind: 'DISCOUNT', calc: 'FIXED', value: 200, channel: 'B2C', validFrom: '2026-09-25T00:00:00.000Z', validTo: '2026-10-15T00:00:00.000Z', status: 'RETIRED', publishedAt: '2026-09-20T08:00:00.000Z', retiredAt: '2026-10-15T00:00:00.000Z', updatedAt: '2026-10-15T00:00:00.000Z' },
];

/** Rough preview for the design preview only (the real engine runs in the API). */
function demoPreview(body: { channel?: string; adults?: number; children?: number; fareCharge: number; surcharge?: number; psc?: number }) {
  const live = demoRules.filter((r) => r.status === 'ACTIVE' && (!r.channel || r.channel === body.channel));
  const lines: PriceQuoteLine[] = [];
  const t = { supplierCost: 0, markup: 0, serviceFee: 0, discount: 0, sellingPrice: 0, agencyCommission: 0, platformRevenue: 0 };
  for (const [paxType, count, fare] of [['ADULT', body.adults ?? 1, body.fareCharge], ['CHILD', body.children ?? 0, r2(body.fareCharge * 0.67)]] as const) {
    if (!count) continue;
    const comm = live.find((r) => r.kind === 'SUPPLIER_COMMISSION' && r.paxType === paxType)?.value ?? 0;
    const net = r2(fare + (body.surcharge ?? 0) - comm + (fare + (body.surcharge ?? 0) - comm) * 0.13 + (body.psc ?? 0));
    const fee = live.find((r) => r.kind === 'SERVICE_FEE')?.value ?? 0;
    const ag = body.channel === 'B2B' ? Math.min(r2(net * 0.01), 120, fee) : 0;
    const add = (component: PriceQuoteLine['component'], amt: number, label: string) => amt && lines.push({ paxType, paxCount: count, component, ruleId: null, label, amountPerPax: amt, amountTotal: r2(amt * count) });
    add('SUPPLIER_COST', net, `${paxType === 'ADULT' ? 'Adult' : 'Child'} net fare (supplier)`);
    add('SUPPLIER_COMMISSION', comm, PRICING_RULE_KIND_LABELS.SUPPLIER_COMMISSION);
    add('SERVICE_FEE', fee, 'Consumer service fee (NPR 150)');
    add('AGENCY_COMMISSION', ag, 'Agency standard commission (1%)');
    t.supplierCost += net * count;
    t.serviceFee += fee * count;
    t.agencyCommission += ag * count;
    t.sellingPrice += (net + fee) * count;
  }
  t.platformRevenue = t.serviceFee - t.agencyCommission;
  for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] = r2(t[k]);
  return { preview: { lines, totals: t } };
}

/* ---------------------------------------------------------- API logs */

const OPS: [string, number, number][] = [
  ['search', 60, 1300],
  ['hold', 14, 2100],
  ['issue_ticket', 8, 3400],
  ['transaction_lookup', 7, 850],
  ['sectors', 4, 500],
  ['flight_status', 7, 700],
];
const logs = Array.from({ length: 420 }, (_, i) => {
  const [operation, , ms] = weighted(OPS.map((o) => [o, o[1]] as [(typeof OPS)[number], number]));
  const outcome = weighted<string>([
    ['SUCCESS', 98.3],
    ['TIMEOUT', 0.6],
    ['HTTP_ERROR', 0.6],
    ['INVALID_RESPONSE', 0.3],
    ['NETWORK_ERROR', 0.2],
  ]);
  const at = NOW - (i / 420) * 2 * DAY - rand() * 120_000;
  return {
    id: uuid(),
    provider: 'buddha-air',
    operation,
    outcome,
    responseStatus: outcome === 'SUCCESS' ? 200 : outcome === 'HTTP_ERROR' ? pick([500, 502, 503, 422]) : outcome === 'INVALID_RESPONSE' ? 200 : null,
    durationMs: outcome === 'TIMEOUT' ? 30000 : Math.round(ms * (0.6 + rand() * 0.9)),
    createdAt: new Date(at).toISOString(),
    errorMessage: outcome === 'SUCCESS' ? null : outcome === 'TIMEOUT' ? 'Request timed out after 30000ms' : outcome === 'HTTP_ERROR' ? 'Upstream returned an error status' : outcome === 'INVALID_RESPONSE' ? 'Response did not match expected shape (missing flight_list)' : 'ECONNRESET',
    requestBody: { agency_id: '****', operation, '…': 'masked' },
    responseBody: outcome === 'SUCCESS' ? { status: 'OK', '…': 'truncated in demo' } : null,
  };
});

/* ------------------------------------------------------------- staff */

const demoRoles = DEFAULT_ROLES.map((r, i) => ({ id: `demo-role-${i}`, code: r.code, name: r.name, description: r.description, audience: r.audience, isSystem: true, allPermissions: r.code === 'SUPER_ADMIN', permissions: [...r.permissions], members: 0 }));
const roleRef = (code: string) => {
  const r = demoRoles.find((x) => x.code === code)!;
  r.members++;
  return { id: r.id, code: r.code, name: r.name };
};
const staff = [
  { id: uuid(), email: 'ops.lead@yatrahyve.test', fullName: 'Pratik Maharjan', roles: [roleRef('SUPER_ADMIN')], isActive: true, lockedUntil: null, lastLoginAt: new Date(NOW - 20 * 60_000).toISOString() },
  { id: uuid(), email: 'ops1@yatrahyve.test', fullName: 'Sabina Thapa', roles: [roleRef('OPERATIONS_MANAGER')], isActive: true, lockedUntil: null, lastLoginAt: new Date(NOW - 2 * 3600_000).toISOString() },
  { id: uuid(), email: 'finance@yatrahyve.test', fullName: 'Rajan Shrestha', roles: [roleRef('FINANCE_MANAGER')], isActive: true, lockedUntil: null, lastLoginAt: new Date(NOW - 5 * 3600_000).toISOString() },
  { id: uuid(), email: 'finance2@yatrahyve.test', fullName: 'Anita Gurung', roles: [roleRef('FINANCE_EXECUTIVE')], isActive: true, lockedUntil: null, lastLoginAt: new Date(NOW - 3 * 3600_000).toISOString() },
  { id: uuid(), email: 'support1@yatrahyve.test', fullName: 'Nisha Rai', roles: [roleRef('CUSTOMER_SUPPORT')], isActive: true, lockedUntil: null, lastLoginAt: new Date(NOW - DAY).toISOString() },
  { id: uuid(), email: 'content@yatrahyve.test', fullName: 'Sujan Karki', roles: [roleRef('CONTENT_MANAGER')], isActive: true, lockedUntil: null, lastLoginAt: new Date(NOW - 2 * DAY).toISOString() },
  { id: uuid(), email: 'support2@yatrahyve.test', fullName: 'Kiran Adhikari', roles: [roleRef('CUSTOMER_SUPPORT')], isActive: false, lockedUntil: null, lastLoginAt: new Date(NOW - 21 * DAY).toISOString() },
];
const demoAdmin = { id: staff[0].id, email: staff[0].email, fullName: staff[0].fullName, role: 'SUPER_ADMIN', roles: [{ code: 'SUPER_ADMIN', name: 'Super Admin' }], permissions: permissionsFor('STAFF') };
const support = supportDemo({
  meId: staff[0].id,
  staff,
  bookings: () =>
    bookings.map((b) => ({
      reference: b.reference,
      status: b.status,
      productType: b.bus ? 'BUS' : 'FLIGHT',
      totalAmount: b.totalAmount,
      travelDate: b.segments[0]?.departureDate ?? null,
      route: b.bus ? `${b.bus.originName} → ${b.bus.destinationName}` : `${b.route[0]} → ${b.route[1]}`,
      customer: b.customer,
      cancellation: b.cancellation,
      refund: b.refund,
    })),
});
const audit = auditDemo({ staff, bookings: () => bookings, tickets: () => support.refs() });
const coupons = couponDemo({ staff, bookings: () => bookings });
// A few notes so the booking timeline has something to show (3.1).
{
  const note = (b: Rec | undefined, hoursAfter: number, staffIdx: number, body: string) => {
    if (!b) return;
    const at = new Date(Math.min(NOW - 60_000, Date.parse(b.createdAt) + hoursAfter * 3600_000)).toISOString();
    demoNotes.set(b.reference, [...(demoNotes.get(b.reference) ?? []), { id: uuid(), body, staffId: staff[staffIdx].id, staffName: staff[staffIdx].fullName, createdAt: at }]);
  };
  const failed = bookings.find((b) => b.status === 'TICKETING_FAILED');
  note(failed, 0.5, 1, 'Supplier timed out on issue. Transaction lookup shows no ticket yet; retrying after their 15-minute window.');
  const busCancel = bookings.find((b) => b.status === 'CANCELLATION_REQUESTED' && b.bus);
  note(busCancel, 49, 4, 'Customer called: wants a refund to the original wallet. Told them the operator rules apply (10% if more than 24 h before departure).');
  note(busCancel, 50, 1, 'Emailed the operator desk for the cancellation reference. Waiting on their reply.');
  note(bookings.find((b) => b.status === 'REFUND_PENDING'), 60, 2, 'Refund amount checked against the fare rules. Ready to pay out.');
}

// Every other seeded unpaid refund still waits for approval (3.5).
bookings.filter((b) => b.refund?.status === 'PENDING').forEach((b, i) => i % 2 === 0 && (b.refund!.status = 'REQUESTED'));
function refundRow(b: Rec) {
  const r = b.refund!;
  const pay = b.payments.find((p) => p.status !== 'FAILED');
  const events: any[] = [{ action: 'REQUESTED' as const, amount: r.amount, note: r.reason, actorType: 'system' as const, actorName: null, at: r.createdAt }];
  if (r.status !== 'REQUESTED') events.push({ action: (r.status === 'REJECTED' ? 'REJECTED' : 'APPROVED') as any, amount: r.amount, note: r.decisionNote ?? null, actorType: 'staff' as any, actorName: 'Rajan Shrestha' as any, at: r.approvedAt ?? r.createdAt });
  if (r.status === 'PROCESSED') events.push({ action: 'PAID' as any, amount: r.amount, note: r.gatewayReference, actorType: 'staff' as any, actorName: 'Anita Gurung' as any, at: r.approvedAt ?? r.createdAt });
  return { id: r.id, bookingReference: b.reference, productType: b.bus ? 'BUS' : 'FLIGHT', provider: b.bus ? 'bus' : 'buddha-air', customer: b.customer.name, status: r.status, amount: r.amount, requestedAmount: null, maxAmount: b.totalAmount, reason: r.reason, gateway: pay?.gateway ?? null, merchantReference: pay?.merchantReference ?? null, gatewayReference: r.gatewayReference, requestedBy: { type: 'system' as const, id: null, name: null }, approvedByName: r.status === 'REQUESTED' ? null : 'Rajan Shrestha', approvedAt: r.status === 'REQUESTED' ? null : (r.approvedAt ?? r.createdAt), decisionNote: r.decisionNote ?? null, processedAt: r.status === 'PROCESSED' ? r.createdAt : null, createdAt: r.createdAt, payoutPendingApproval: false, events, supportTickets: support.chips(b.reference, 'refund') };
}

const demoApprovals = [
  { id: uuid(), action: 'refund.process', actionLabel: 'Mark refund as paid out', status: 'PENDING', summary: 'Refund NPR 4,850 (gateway ref KH-RF-20931)', amount: 4850, requestNote: 'Khalti merchant portal shows the refund settled', decisionNote: null, requestedByName: 'Anita Gurung', decidedByName: null, createdAt: new Date(NOW - 40 * 60_000).toISOString(), decidedAt: null, expiresAt: new Date(NOW + 2 * DAY).toISOString(), result: null, mine: false, canDecide: true },
  { id: uuid(), action: 'refund.process', actionLabel: 'Mark refund as paid out', status: 'APPROVED', summary: 'Refund NPR 12,300 (gateway ref ES-88412)', amount: 12300, requestNote: null, decisionNote: 'Matches eSewa statement', requestedByName: 'Anita Gurung', decidedByName: 'Rajan Shrestha', createdAt: new Date(NOW - DAY).toISOString(), decidedAt: new Date(NOW - DAY + 3600_000).toISOString(), expiresAt: new Date(NOW + DAY).toISOString(), result: null, mine: false, canDecide: false },
];

/* ----------------------------------------------------------- routing */

const toast = (msg: string) => window.dispatchEvent(new CustomEvent('demo:action', { detail: msg }));
const paginate = <T>(arr: T[], q: URLSearchParams) => {
  const page = Math.max(1, Number(q.get('page') ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(q.get('pageSize') ?? 25)));
  return { total: arr.length, page, pageSize, slice: arr.slice((page - 1) * pageSize, page * pageSize) };
};
const sum = (statuses: BookingStatus[]) => bookings.filter((b) => statuses.includes(b.status)).length;
const todayStart = () => Date.parse(`${nptDay(NOW)}T00:00:00+05:45`);

function dashboard() {
  const byStatus: Record<string, number> = {};
  for (const b of bookings) byStatus[b.status] = (byStatus[b.status] ?? 0) + 1;
  const paid = bookings.flatMap((b) => b.payments.filter((p) => p.status === 'SUCCESS' || p.status === 'REFUNDED'));
  const rev = (since: number) => {
    const ps = paid.filter((p) => Date.parse(p.verifiedAt!) >= since);
    return { gross: r2(ps.reduce((s, p) => s + (p.verifiedAmount ?? 0), 0)), count: ps.length };
  };
  const d30 = NOW - 30 * DAY;
  const ticketed30 = bookings.filter((b) => b.status === 'TICKETED' && Date.parse(b.createdAt) >= d30);
  const daily = Array.from({ length: 14 }, (_, i) => {
    const day = nptDay(NOW - (13 - i) * DAY);
    const ps = paid.filter((p) => nptDay(Date.parse(p.verifiedAt!)) === day);
    return { day, amount: r2(ps.reduce((s, p) => s + (p.verifiedAmount ?? 0), 0)), count: ps.length };
  });
  const bookingsDaily = Array.from({ length: 30 }, (_, i) => {
    const day = nptDay(NOW - (29 - i) * DAY);
    const bs = bookings.filter((b) => nptDay(Date.parse(b.createdAt)) === day);
    return { day, count: bs.length, ticketed: bs.filter((b) => b.tickets.length).length };
  });
  return {
    totals: {
      bookings: bookings.length,
      today: bookings.filter((b) => Date.parse(b.createdAt) >= todayStart()).length,
      pendingReservations: sum(['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING']),
      confirmedReservations: sum(['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED']),
      paidAwaitingTicket: sum(['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING']),
      ticketed: sum(['TICKETED']),
      failed: sum(['FAILED', 'TICKETING_FAILED']),
      needsAttention: sum(['TICKETING_FAILED', 'CANCELLATION_REQUESTED', 'REFUND_PENDING']),
      pendingPayments: bookings.flatMap((b) => b.payments).filter((p) => p.status === 'PENDING').length,
      pendingTopups: demoPendingTopups(),
      pendingBankTransfers: demoPendingBankTransfers(),
      openSupportTickets: support.openCount(),
      escalatedSupportTickets: support.escalatedCount(),
      openCancellations: bookings.filter((b) => b.cancellation?.status === 'REQUESTED').length,
      refundsToApprove: bookings.filter((b) => b.refund?.status === 'REQUESTED').length,
      apiFailures24h: logs.filter((l) => l.outcome !== 'SUCCESS' && Date.parse(l.createdAt) > NOW - DAY).length,
      cancelled: sum(['CANCELLED', 'CANCELLATION_REQUESTED', 'REFUND_PENDING', 'REFUNDED']),
    },
    byStatus,
    revenue: {
      today: rev(todayStart()),
      last30Days: rev(d30),
      ticketedNetFare30d: r2(ticketed30.reduce((s, b) => s + b.netFareTotal, 0)),
      serviceFees30d: r2(ticketed30.reduce((s, b) => s + b.serviceFeeTotal, 0)),
      platformRevenue30d: r2(ticketed30.reduce((s, b) => s + b.serviceFeeTotal, 0)),
      daily,
    },
    bookingsDaily,
    performance: demoPerformance(),
  };
}

function customersView(): (AdminCustomerRow & { city: string })[] {
  const map = new Map<string, { c: Customer; bs: Rec[] }>();
  for (const b of bookings) {
    const e = map.get(b.customer.id) ?? { c: b.customer, bs: [] };
    e.bs.push(b);
    map.set(b.customer.id, e);
  }
  return [...map.values()].map(({ c, bs }) => {
    const counts = new Map<string, number>();
    bs.forEach((b) => counts.set(`${b.segments[0].origin}–${b.segments[0].destination}`, (counts.get(`${b.segments[0].origin}–${b.segments[0].destination}`) ?? 0) + 1));
    return {
      id: c.id,
      name: c.name,
      email: c.email,
      phone: c.phone,
      city: c.city,
      registered: c.registered,
      accountStatus: !c.registered ? 'GUEST' : c.isActive ? 'ACTIVE' : 'DEACTIVATED',
      emailVerified: c.registered ? !!c.emailVerifiedAt : null,
      phoneVerified: c.registered ? !!c.phoneVerifiedAt : null,
      createdAt: c.createdAt,
      bookings: bs.length,
      ticketed: bs.filter((b) => b.tickets.length).length,
      totalSpent: r2(bs.flatMap((b) => b.payments).filter((p) => p.status === 'SUCCESS').reduce((s, p) => s + p.amount, 0)),
      lastBookingAt: bs[0].createdAt,
      favouriteRoute: [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0],
      openSupportTickets: support.forCustomer(c.email).filter((t) => t.status === 'OPEN' || t.status === 'PENDING_CUSTOMER').length,
    };
  });
}

/** Same search as the API: name, email or phone, or an exact booking reference, PNR or ticket number. */
function customerMatches(c: AdminCustomerRow, term: string) {
  const t = term.toLowerCase();
  const digits = term.replace(/\D/g, '');
  if (c.name.toLowerCase().includes(t) || c.email.includes(t) || c.phone.includes(t)) return true;
  if (digits.length >= 6 && c.phone.replace(/\D/g, '').includes(digits)) return true;
  const up = term.toUpperCase();
  return bookings.some((b) => b.customer.id === c.id && (b.reference === up || b.pnr?.toUpperCase() === up || b.tickets.some((x) => x.ticketNumber.toUpperCase() === up)));
}

function customerDetail(id: string) {
  const c = customersView().find((x) => x.id === id);
  if (!c) throw new ApiError(404, 'NOT_FOUND', 'Customer not found');
  const rec = customers.find((x) => x.id === id)!;
  const bs = bookings.filter((b) => b.customer.id === c.id);
  const product = (b: Rec) => (b.bus ? 'BUS' : 'FLIGHT');
  const payments: AdminCustomerPayment[] = bs
    .flatMap((b) => b.payments.map((p) => ({ id: p.id, bookingReference: b.reference, productType: product(b), gateway: p.gateway, status: p.status, amount: p.verifiedAmount ?? p.amount, failureReason: p.failureReason, createdAt: p.createdAt, verifiedAt: p.verifiedAt })))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const refunds: AdminCustomerRefund[] = bs
    .filter((b) => b.refund)
    .map((b) => ({ id: b.refund!.id, bookingReference: b.reference, productType: product(b), status: b.refund!.status, amount: b.refund!.amount, reason: b.refund!.reason, createdAt: b.refund!.createdAt, processedAt: b.refund!.status === 'PROCESSED' ? b.refund!.createdAt : null }));
  const supportRows = support.forCustomer(c.email);
  const npr = (n: number) => `NPR ${n.toLocaleString('en-IN')}`;
  const account: CustomerAccountInfo | null = c.registered
    ? { userId: `demo-user-${c.id}`, isActive: rec.isActive, emailVerifiedAt: rec.emailVerifiedAt, phoneVerifiedAt: rec.phoneVerifiedAt, lastLoginAt: rec.lastLoginAt, registeredAt: rec.createdAt, events: [...rec.events] }
    : null;
  const activity: CustomerActivity[] = [
    ...bs.flatMap((b) => [
      { at: b.createdAt, type: 'booking' as const, text: `Created booking ${b.reference} · ${b.segments[0].origin}→${b.segments[0].destination}` },
      ...(b.ticketedAt ? [{ at: b.ticketedAt, type: 'ticket' as const, text: `${b.bus ? 'Seats confirmed' : 'Ticket issued'} for ${b.reference}` }] : []),
      ...(b.cancellation ? [{ at: b.cancellation.createdAt, type: 'cancel' as const, text: `Requested cancellation of ${b.reference}` }] : []),
    ]),
    ...payments.map((p) => ({ at: p.createdAt, type: 'payment' as const, text: `${p.status === 'SUCCESS' ? 'Paid' : p.status === 'FAILED' ? 'Payment failed' : p.status === 'REFUNDED' ? 'Paid (later refunded)' : 'Payment started'} ${npr(p.amount)} via ${p.gateway} · ${p.bookingReference}` })),
    ...refunds.map((r) => ({ at: r.processedAt ?? r.createdAt, type: 'refund' as const, text: `${r.status === 'PROCESSED' ? 'Refunded' : 'Refund approved'} ${npr(r.amount)} · ${r.bookingReference}` })),
    ...supportRows.map((t) => ({ at: t.createdAt, type: 'support' as const, text: `Opened support request ${t.reference}: ${t.subject}` })),
    ...(account?.events ?? []).map((e) => ({ at: e.createdAt, type: 'account' as const, text: `${e.action === 'DEACTIVATE' ? 'Account deactivated' : 'Account reactivated'} by ${e.staffName}` })),
    ...(account ? [{ at: account.registeredAt, type: 'account' as const, text: 'Registered a YatraHyve account' }] : []),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 40);
  return { customer: c, account, bookings: bs.map(row), payments, refunds, support: supportRows, activity };
}

function setDemoActive(id: string, active: boolean, body: { reason?: string }) {
  const c = customers.find((x) => x.id === id);
  if (!c) throw new ApiError(404, 'NOT_FOUND', 'Customer not found');
  if (!c.registered) throw new ApiError(404, 'NOT_FOUND', 'This customer has no account to deactivate: they have only booked as a guest');
  const reason = (body.reason ?? '').trim();
  if (reason.length < ACCOUNT_REASON_MIN) throw new ApiError(400, 'VALIDATION_ERROR', `Give a reason of at least ${ACCOUNT_REASON_MIN} characters`);
  if (c.isActive === active) throw new ApiError(409, 'CONFLICT', active ? 'This account is already active' : 'This account is already deactivated');
  c.isActive = active;
  c.events.unshift({ id: uuid(), action: active ? 'REACTIVATE' : 'DEACTIVATE', reason, staffName: demoAdmin.fullName, createdAt: new Date().toISOString() });
  toast(active ? `Demo: ${c.name}'s account reactivated (in this preview only).` : `Demo: ${c.name}'s account deactivated (in this preview only).`);
  return customerDetail(id);
}

/* ------------------------------------------------------------- reports (3.2) */

/** The demo's agency commission: the "Agency standard commission" rule, 1% capped at NPR 120. */
const agencyCommissionOf = (b: Rec) => (b.agency ? Math.min(120, r2(b.totalAmount * 0.01)) : 0);

/** Each demo booking as a report fact, so the preview aggregates with the API's own helpers. */
function factOf(b: Rec): SalesFact {
  const seg = b.segments[0];
  const ok = b.payments.filter((p) => p.status === 'SUCCESS' || p.status === 'REFUNDED');
  return {
    id: b.id,
    day: nptDay(Date.parse(b.createdAt)),
    productType: b.bus ? 'BUS' : 'FLIGHT',
    channel: b.agency ? 'B2B' : 'B2C',
    agencyId: b.agency?.code ?? null,
    agencyUserId: null,
    provider: b.bus ? 'mock-bus' : 'buddha-air',
    status: b.status,
    pax: b.adults + b.children,
    total: b.totalAmount,
    net: b.netFareTotal,
    markup: 0,
    fee: b.serviceFeeTotal,
    discount: 0,
    agencyCommission: agencyCommissionOf(b),
    agencyMarkup: 0,
    supplierCommission: b.bus ? 0 : r2(b.fare.reduce((s, f) => s + f.commission * f.count, 0)),
    sold: b.tickets.length > 0,
    held: !!b.pnr,
    paid: ok.length > 0,
    collected: r2(ok.reduce((s, p) => s + (p.verifiedAmount ?? p.amount), 0)),
    route: `${seg.origin}–${seg.destination}`,
    routeName: b.bus ? `${b.bus.originName} → ${b.bus.destinationName}` : null,
    cancellation: b.cancellation?.status ?? null,
    cancellationReason: b.cancellation?.reason ?? null,
    refunds: b.refund ? 1 : 0,
    refundAmount: b.refund?.amount ?? 0,
    refundsPaid: b.refund?.status === 'PROCESSED' ? b.refund.amount : 0,
    issueSeconds: b.ticketedAt && ok[0]?.verifiedAt ? Math.max(0, (Date.parse(b.ticketedAt) - Date.parse(ok[0].verifiedAt)) / 1000) : null,
  };
}

const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const spanOf = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
const DEMO_SUPPLIERS = [
  { code: 'buddha-air', name: 'Buddha Air', productType: 'FLIGHT' },
  { code: 'mock-bus', name: 'Test bus operator (mock)', productType: 'BUS' },
];

function demoFacts(from: string, to: string, product: ProductType | null, channel: Channel | null) {
  return bookings.map(factOf).filter((f) => f.day >= from && f.day <= to && (!product || f.productType === product) && (!channel || f.channel === channel));
}

function demoSupplierRows(list: SalesFact[], from: string, to: string) {
  const ls = logs.filter((l) => nptDay(Date.parse(l.createdAt)) >= from && nptDay(Date.parse(l.createdAt)) <= to);
  const ok = ls.filter((l) => l.outcome === 'SUCCESS');
  const calls = ls.length ? [{ provider: 'buddha-air', total: ls.length, ok: ok.length, avgMs: ok.reduce((s, l) => s + l.durationMs, 0) / Math.max(1, ok.length) }] : [];
  return supplierRowsOf(list, DEMO_SUPPLIERS, calls);
}

/** Same query rules as the API: from/to or days, at most 366 days, granularity by span when not given. */
function demoReportQuery(q: URLSearchParams) {
  const today = nptDay(NOW);
  const bad = (msg: string) => new ApiError(400, 'VALIDATION_ERROR', msg);
  const days = q.get('days');
  if (days && (q.get('from') || q.get('to'))) throw bad('Use either days or from/to');
  const to = q.get('to') ?? today;
  const from = q.get('from') ?? addDay(to, -(Number(days ?? 30) - 1));
  if (from > to) throw bad('from must be on or before to');
  const span = spanOf(from, to);
  if (span > REPORT_MAX_DAYS) throw bad(`A report covers at most ${REPORT_MAX_DAYS} days`);
  const g = q.get('granularity') as ReportGranularity | null;
  return { from, to, span, granularity: g ?? (span <= 45 ? 'day' : span <= 120 ? 'week' : 'month'), product: (q.get('product') as ProductType | null) || null, channel: (q.get('channel') as Channel | null) || null };
}

function demoSalesReport(q: URLSearchParams): SalesReport {
  const r = demoReportQuery(q);
  const cur = demoFacts(r.from, r.to, r.product, r.channel);
  const prev = demoFacts(addDay(r.from, -r.span), addDay(r.from, -1), r.product, r.channel);
  const totals = summariseFacts(cur);
  const previous = summariseFacts(prev);
  const flightBookings = cur.filter((f) => f.productType === 'FLIGHT').length;
  const pays = cur.flatMap((f) => byId.get(f.id)!.payments);
  return {
    period: { from: r.from, to: r.to, days: r.span, granularity: r.granularity },
    filters: { product: r.product, channel: r.channel },
    totals: { ...totals, ...salesRates(totals) },
    previous: { ...previous, ...salesRates(previous) },
    series: seriesOf(cur, r.from, r.to, r.granularity),
    products: groupFacts(cur, (f) => f.productType, (k) => PRODUCT_LABELS[k as ProductType] ?? k),
    channels: groupFacts(cur, (f) => f.channel, (k) => CHANNEL_LABELS[k as Channel] ?? k),
    routes: groupFacts(cur, (f) => `${f.productType}:${f.route}`, (_k, f) => f.routeName ?? f.route!).map((x) => ({ ...x, productType: x.key.split(':')[0] as ProductType })),
    suppliers: demoSupplierRows(cur, r.from, r.to),
    agencies: groupFacts(cur, (f) => f.agencyId, () => DEMO_AGENCY.name).map((x) => ({ ...x, agencyCode: x.key })),
    // The demo invents a search log of about seven searches per flight booking.
    funnel: funnelOf(cur, { FLIGHT: Math.round(flightBookings * 7.4) }, r.product),
    payments: GATEWAYS.map(([g]) => {
      const ps = pays.filter((p) => p.gateway === g);
      const ok = ps.filter((p) => p.status === 'SUCCESS' || p.status === 'REFUNDED');
      return { gateway: g, attempts: ps.length, success: ok.length, failed: ps.filter((p) => p.status === 'FAILED').length, amount: r2(ok.reduce((s, p) => s + (p.verifiedAmount ?? p.amount), 0)) };
    })
      .filter((p) => p.attempts)
      .sort((a, b) => b.amount - a.amount),
    cancellationReasons: cancellationReasonsOf(cur),
  };
}

function demoPerformance(): DashboardPerformance {
  const today = nptDay(NOW);
  const win = (n: number) => {
    const m = summariseFacts(demoFacts(addDay(today, -(n - 1)), today, null, null));
    return { ...m, ...salesRates(m) };
  };
  const month = demoFacts(addDay(today, -29), today, null, null);
  return {
    day: win(1),
    week: win(7),
    month: win(30),
    monthly: seriesOf(month, addDay(today, -29), today, 'day').map((x) => ({ bucket: x.bucket, gbv: x.gbv, netRevenue: x.netRevenue, sold: x.sold })),
    products: groupFacts(month, (f) => f.productType, (k) => PRODUCT_LABELS[k as ProductType] ?? k),
    suppliers: demoSupplierRows(month, addDay(today, -29), today),
    pendingRefunds: { count: bookings.filter((b) => b.refund?.status === 'PENDING').length, amount: r2(bookings.filter((b) => b.refund?.status === 'PENDING').reduce((s, b) => s + b.refund!.amount, 0)) },
  };
}

type H = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
function demoSupplier(): SupplierView {
  const recent = logs.filter((l) => Date.parse(l.createdAt) > NOW - DAY);
  const ok = recent.filter((l) => l.outcome === 'SUCCESS');
  return {
    code: 'buddha-air',
    name: 'Buddha Air',
    productType: 'FLIGHT',
    mode: 'sandbox',
    modeLabel: SUPPLIER_MODE_LABELS.sandbox,
    enabled: true,
    configured: true,
    priority: 100,
    settings: DEFAULT_SUPPLIER_SETTINGS,
    credentials: [
      { key: 'username', label: 'API username', secret: false, required: true, source: 'stored' },
      { key: 'password', label: 'API password', secret: true, required: true, source: 'stored' },
      { key: 'agencyId', label: 'Agency ID', secret: false, required: true, source: 'environment' },
      { key: 'signingSecret', label: 'Request signing secret', secret: true, required: false, source: null },
    ],
    credentialsUpdatedAt: new Date(NOW - 9 * DAY).toISOString(),
    circuit: { state: 'CLOSED', consecutiveFailures: 0, openedAt: null },
    health: recent.length && ok.length / recent.length < 0.97 ? 'DEGRADED' : 'HEALTHY',
    lastCheck: { ok: true, latencyMs: 412, message: '24 sectors', at: new Date(NOW - 4 * 60_000).toISOString() },
    calls24h: { total: recent.length, failed: recent.length - ok.length, avgMs: Math.round(ok.reduce((a, l) => a + l.durationMs, 0) / Math.max(1, ok.length)) },
    capabilities: summary(bookings[0]).capabilities as unknown as Record<string, boolean | string>,
  };
}

/** The mock bus operator (2.2): test inventory, no credentials. */
function demoBusSupplier(): SupplierView {
  return {
    code: 'mock-bus',
    name: 'Test bus operator (mock)',
    productType: 'BUS',
    mode: 'mock',
    modeLabel: SUPPLIER_MODE_LABELS.mock,
    enabled: true,
    configured: true,
    priority: 100,
    settings: DEFAULT_SUPPLIER_SETTINGS,
    credentials: [],
    credentialsUpdatedAt: null,
    circuit: { state: 'CLOSED', consecutiveFailures: 0, openedAt: null },
    health: 'HEALTHY',
    lastCheck: { ok: true, latencyMs: 0, message: 'Test inventory: generated timetable, no real operator', at: new Date(NOW - 4 * 60_000).toISOString() },
    calls24h: { total: 0, failed: 0, avgMs: 0 },
    capabilities: { holds: true, cancellation: true, partialCancellation: true, transactionLookup: true },
  };
}

/* ---------------------------------------------------------- supplier management (3.4) */

const ROUTE_NAMES: Record<string, string> = { KTM: 'Kathmandu', PKR: 'Pokhara', BWA: 'Bhairahawa', BIR: 'Biratnagar', KEP: 'Nepalgunj', BDP: 'Bhadrapur', JKR: 'Janakpur', TMI: 'Tumlingtar', CTN: 'Chitwan', BRT: 'Butwal', BHR: 'Bharatpur', DHI: 'Dhangadhi', SIF: 'Simara', JMO: 'Jomsom' };
const demoMgmt: Record<string, SupplierManagementView> = {
  'buddha-air': {
    code: 'buddha-air',
    profile: {
      legalName: 'Buddha Air Pvt. Ltd.',
      tradeName: 'Buddha Air',
      registrationNumber: '1234/053-054',
      taxNumber: '500012345',
      country: 'NP',
      address: 'Jawalakhel, Lalitpur, Nepal',
      website: 'https://www.buddhaair.com',
      notes: 'Contracted through the IATA-agent desk. Fare filings come by email every Friday.',
      verification: { status: 'VERIFIED', note: 'Registration certificate, PAN and AOC on file.', byName: 'Bikash Shrestha', at: '2026-09-14T06:20:00.000Z' },
      updatedAt: '2026-11-18T09:02:00.000Z',
      updatedByName: 'Sita Karki',
    },
    contacts: [
      { id: 'demo-sc1', name: 'Rajesh Thapa', role: 'ACCOUNT_MANAGER', email: 'agency.sales@example.com', phone: '+977 1 5542494', isPrimary: true },
      { id: 'demo-sc2', name: 'Reservations desk', role: 'OPERATIONS', email: null, phone: '+977 1 4237700', isPrimary: false },
      { id: 'demo-sc3', name: 'Anita Gurung', role: 'FINANCE', email: 'agency.accounts@example.com', phone: null, isPrimary: false },
    ],
    agreements: [
      { id: 'demo-ag1', reference: 'BA-AGT-2026', calc: 'FIXED', value: 150, capPerPax: null, paxType: 'ADULT', validFrom: '2026-07-16', validTo: '2027-07-15', notes: 'Domestic sectors only. Mountain flights excluded.', state: 'ACTIVE', createdByName: 'Bikash Shrestha', createdAt: '2026-07-10T05:00:00.000Z', mismatches: [] },
      { id: 'demo-ag2', reference: 'BA-AGT-2026-CHD', calc: 'FIXED', value: 75, capPerPax: null, paxType: 'CHILD', validFrom: '2026-07-16', validTo: '2027-07-15', notes: null, state: 'ACTIVE', createdByName: 'Bikash Shrestha', createdAt: '2026-07-10T05:00:00.000Z', mismatches: [] },
      { id: 'demo-ag0', reference: 'BA-AGT-2025', calc: 'FIXED', value: 120, capPerPax: null, paxType: null, validFrom: '2025-07-16', validTo: '2026-07-15', notes: null, state: 'ENDED', createdByName: 'Bikash Shrestha', createdAt: '2025-07-12T05:00:00.000Z', mismatches: [] },
    ],
    commissionRules: [],
    settlement: { terms: { model: 'PREPAID_DEPOSIT', cycle: 'WEEKLY', paymentTermsDays: 0, creditLimit: null, notes: 'Top up the agent deposit by bank transfer before it falls under NPR 200,000.', currency: 'NPR' }, payable: 0, issued30d: 0, creditUsed: null },
    availability: { source: 'bookings', routes: [], otherPauses: [] },
  },
  'mock-bus': {
    code: 'mock-bus',
    profile: { legalName: null, tradeName: null, registrationNumber: null, taxNumber: null, country: 'NP', address: null, website: null, notes: 'Test inventory used in development. Not a real operator.', verification: { status: 'PENDING', note: null, byName: null, at: null }, updatedAt: null, updatedByName: null },
    contacts: [],
    agreements: [],
    commissionRules: [],
    settlement: { terms: { model: null, cycle: null, paymentTermsDays: null, creditLimit: null, notes: null, currency: 'NPR' }, payable: 0, issued30d: 0, creditUsed: null },
    availability: { source: 'bookings', routes: [], otherPauses: [] },
  },
};
const demoPauses: { id: string; code: string; origin: string; destination: string; reason: string; byName: string; at: string }[] = [
  { id: 'demo-rp1', code: 'buddha-air', origin: 'KTM', destination: 'TMI', reason: 'Tumlingtar runway resurfacing; Buddha Air not operating until 20 Dec', byName: 'Sita Karki', at: '2026-11-28T04:15:00.000Z' },
];

/** Recomputes the derived parts (states, mismatches, routes, ledger) the way the API does. */
function demoManagement(code: string): SupplierManagementView {
  const m = demoMgmt[code];
  if (!m) throw new ApiError(404, 'NOT_FOUND', 'Supplier not found');
  const today = nptDay(NOW);
  const facts = bookings.map(factOf).filter((f) => f.provider === code);
  const rules = demoRules
    .filter((r) => r.kind === 'SUPPLIER_COMMISSION' && r.status === 'ACTIVE' && r.supplierCode === code)
    .map((r) => ({ id: r.id, name: r.name, calc: r.calc as 'FIXED' | 'PERCENT', value: r.value, maxAmount: r.maxAmount, paxType: r.paxType }));
  const agreements = m.agreements.map((a) => {
    const state = agreementState(a, today);
    return { ...a, state, mismatches: state === 'ACTIVE' ? agreementMismatches(a, rules) : [] };
  });
  const counts = new Map<string, { n: number; names: string | null }>();
  for (const f of facts) {
    if (!f.route || f.day < addDay(today, -89)) continue;
    const c = counts.get(f.route) ?? { n: 0, names: f.routeName };
    if (f.day >= addDay(today, -29)) c.n += 1;
    counts.set(f.route, c);
  }
  const pauseOf = (o: string, dst: string) => {
    const p = demoPauses.find((x) => x.code === code && x.origin === o && x.destination === dst);
    return p ? { id: p.id, reason: p.reason, byName: p.byName, at: p.at } : null;
  };
  const routes = [...counts.entries()]
    .map(([k, c]) => {
      const [origin, destination] = k.split('–');
      const names = c.names?.split(' → ');
      return { origin, destination, originName: names?.[0] ?? ROUTE_NAMES[origin] ?? null, destinationName: names?.[1] ?? ROUTE_NAMES[destination] ?? null, bookings30d: c.n, pause: pauseOf(origin, destination) };
    })
    .sort((a, b) => b.bookings30d - a.bookings30d);
  const otherPauses = demoPauses
    .filter((p) => p.code === code && !routes.some((r) => r.origin === p.origin && r.destination === p.destination))
    .map((p) => ({ origin: p.origin, destination: p.destination, originName: ROUTE_NAMES[p.origin] ?? null, destinationName: ROUTE_NAMES[p.destination] ?? null, bookings30d: 0, pause: pauseOf(p.origin, p.destination) }));
  const sold = facts.filter((f) => f.sold);
  const issued30d = r2(sold.filter((f) => f.day >= addDay(today, -29)).reduce((s, f) => s + f.net, 0));
  // The demo has no ledger: treat the last week of issued tickets as unsettled.
  const payable = r2(sold.filter((f) => f.day >= addDay(today, -6) && f.status !== 'REFUNDED').reduce((s, f) => s + f.net, 0));
  const t = m.settlement.terms;
  return {
    ...m,
    agreements,
    commissionRules: rules,
    settlement: { terms: t, payable, issued30d, creditUsed: t.model === 'CREDIT' && t.creditLimit ? r2(payable / t.creditLimit) : null },
    availability: { source: 'bookings', routes, otherPauses },
  };
}

const demoMgmtSummaries = () =>
  Object.fromEntries(
    Object.keys(demoMgmt).map((c) => {
      const v = demoManagement(c);
      return [c, { verification: v.profile.verification.status, legalName: v.profile.legalName, contacts: v.contacts.length, pausedRoutes: demoPauses.filter((p) => p.code === c).length, activeAgreements: v.agreements.filter((a) => a.state === 'ACTIVE').length }];
    }),
  );

const mgmtOut = (code: string, msg?: string) => (msg && toast(msg), { management: demoManagement(code) });
const bad = (msg: string) => new ApiError(400, 'VALIDATION_ERROR', msg);
const conflict = (msg: string) => new ApiError(409, 'CONFLICT', msg);
const touchProfile = (code: string) => Object.assign(demoMgmt[code].profile, { updatedAt: new Date().toISOString(), updatedByName: demoAdmin.fullName });
const blank = (v: unknown) => (typeof v === 'string' ? v.trim() || null : (v as null));

const supplierMgmtRoutes: [string, RegExp, H][] = [
  ['GET', /^\/suppliers\/([\w-]+)\/management$/, (m) => mgmtOut(m[1])],
  [
    'PATCH',
    /^\/suppliers\/([\w-]+)\/profile$/,
    (m, _q, body) => {
      const b = body as Record<string, string>;
      if (b.taxNumber && !/^\d{9}$/.test(b.taxNumber.trim())) throw bad('A PAN/VAT number is 9 digits');
      if (b.website && !/^https:\/\/\S+$/.test(b.website.trim())) throw bad('Use a full https:// address');
      if (b.country && !/^[A-Za-z]{2}$/.test(b.country.trim())) throw bad('Use a 2-letter country code');
      const p = demoMgmt[m[1]].profile;
      for (const k of ['legalName', 'tradeName', 'registrationNumber', 'taxNumber', 'address', 'website', 'notes'] as const) if (k in b) p[k] = blank(b[k]);
      if (b.country) p.country = b.country.trim().toUpperCase();
      touchProfile(m[1]);
      return mgmtOut(m[1], 'Demo: profile saved in this preview only.');
    },
  ],
  [
    'POST',
    /^\/suppliers\/([\w-]+)\/verification$/,
    (m, _q, body) => {
      const { status, note } = body as { status: SupplierVerificationStatus; note?: string };
      const p = demoMgmt[m[1]].profile;
      if (p.verification.status === status) throw conflict(`Already ${SUPPLIER_VERIFICATION_LABELS[status].toLowerCase()}`);
      if (status === 'SUSPENDED' && (note?.trim().length ?? 0) < 5) throw bad('Say why the supplier is suspended (at least 5 characters)');
      if (status === 'VERIFIED' && (!p.legalName || !(p.registrationNumber || p.taxNumber))) throw bad('Add the legal name and a registration or PAN/VAT number before verifying');
      p.verification = { status, note: note?.trim() || null, byName: demoAdmin.fullName, at: new Date().toISOString() };
      return mgmtOut(m[1], status === 'SUSPENDED' ? 'Demo: suspended in this preview only. A real suspension also switches the supplier off.' : 'Demo: verification saved in this preview only.');
    },
  ],
  [
    'PATCH',
    /^\/suppliers\/([\w-]+)\/settlement$/,
    (m, _q, body) => {
      const b = body as SettlementTerms;
      if (b.paymentTermsDays != null && (b.paymentTermsDays < 0 || b.paymentTermsDays > 120)) throw bad('Payment terms are 0 to 120 days');
      Object.assign(demoMgmt[m[1]].settlement.terms, { ...b, notes: blank(b.notes) });
      return mgmtOut(m[1], 'Demo: settlement terms saved in this preview only.');
    },
  ],
  [
    'POST',
    /^\/suppliers\/([\w-]+)\/contacts$/,
    (m, _q, body) => {
      const c = demoContact(body);
      const list = demoMgmt[m[1]].contacts;
      if (c.isPrimary) list.forEach((x) => (x.isPrimary = false));
      list.push({ id: uuid(), ...c });
      return mgmtOut(m[1], 'Demo: contact added in this preview only.');
    },
  ],
  [
    'PATCH',
    /^\/suppliers\/([\w-]+)\/contacts\/([\w-]+)$/,
    (m, _q, body) => {
      const list = demoMgmt[m[1]].contacts;
      const i = list.findIndex((x) => x.id === m[2]);
      if (i < 0) throw new ApiError(404, 'NOT_FOUND', 'Contact not found');
      const c = demoContact(body);
      if (c.isPrimary) list.forEach((x) => (x.isPrimary = false));
      list[i] = { ...list[i], ...c, isPrimary: 'isPrimary' in (body as object) ? c.isPrimary : list[i].isPrimary };
      return mgmtOut(m[1], 'Demo: contact saved in this preview only.');
    },
  ],
  [
    'DELETE',
    /^\/suppliers\/([\w-]+)\/contacts\/([\w-]+)$/,
    (m) => {
      const s = demoMgmt[m[1]];
      s.contacts = s.contacts.filter((x) => x.id !== m[2]);
      return mgmtOut(m[1], 'Demo: contact removed in this preview only.');
    },
  ],
  [
    'POST',
    /^\/suppliers\/([\w-]+)\/agreements$/,
    (m, _q, body) => {
      const b = body as SupplierAgreementInput;
      if ((b.reference ?? '').trim().length < 2) throw bad('Give the contract reference');
      if (!(b.value >= 0)) throw bad('Enter the commission');
      if (b.calc === 'PERCENT' && b.value > 100) throw bad('A percentage is at most 100');
      if (b.validTo && b.validTo < b.validFrom) throw bad('The end date is before the start');
      demoMgmt[m[1]].agreements.unshift({ id: uuid(), reference: b.reference.trim(), calc: b.calc, value: b.value, capPerPax: b.calc === 'PERCENT' ? (b.capPerPax ?? null) : null, paxType: b.paxType ?? null, validFrom: b.validFrom, validTo: b.validTo ?? null, notes: blank(b.notes ?? null), state: 'ACTIVE', createdByName: demoAdmin.fullName, createdAt: new Date().toISOString(), mismatches: [] });
      return mgmtOut(m[1], 'Demo: agreement recorded in this preview only.');
    },
  ],
  [
    'PATCH',
    /^\/suppliers\/([\w-]+)\/agreements\/([\w-]+)$/,
    (m, _q, body) => {
      const a = demoMgmt[m[1]].agreements.find((x) => x.id === m[2]);
      if (!a) throw new ApiError(404, 'NOT_FOUND', 'Agreement not found');
      const b = body as { validTo?: string | null; notes?: string | null };
      if (b.validTo && b.validTo < a.validFrom) throw bad('The end date is before the start');
      if ('validTo' in b) a.validTo = b.validTo ?? null;
      if ('notes' in b) a.notes = blank(b.notes ?? null);
      return mgmtOut(m[1], 'Demo: agreement updated in this preview only.');
    },
  ],
  [
    'POST',
    /^\/suppliers\/([\w-]+)\/route-pauses$/,
    (m, _q, body) => {
      const b = body as { origin: string; destination: string; reason: string };
      const [o, dst] = [b.origin?.trim().toUpperCase(), b.destination?.trim().toUpperCase()];
      if (!/^[A-Z0-9]{2,8}$/.test(o ?? '') || !/^[A-Z0-9]{2,8}$/.test(dst ?? '')) throw bad('Use the route code, e.g. KTM');
      if (o === dst) throw bad('From and to are the same');
      if ((b.reason ?? '').trim().length < 5) throw bad('Say why (at least 5 characters)');
      if (demoPauses.some((p) => p.code === m[1] && p.origin === o && p.destination === dst)) throw conflict(`${o} → ${dst} is already paused`);
      demoPauses.push({ id: uuid(), code: m[1], origin: o, destination: dst, reason: b.reason.trim(), byName: demoAdmin.fullName, at: new Date().toISOString() });
      return mgmtOut(m[1], 'Demo: route paused in this preview only. Search is not affected.');
    },
  ],
  [
    'DELETE',
    /^\/suppliers\/([\w-]+)\/route-pauses\/([\w-]+)$/,
    (m) => {
      const i = demoPauses.findIndex((p) => p.id === m[2] && p.code === m[1]);
      if (i < 0) throw new ApiError(404, 'NOT_FOUND', 'That route is not paused');
      demoPauses.splice(i, 1);
      return mgmtOut(m[1], 'Demo: route resumed in this preview only.');
    },
  ],
];

function demoContact(body: unknown) {
  const b = body as SupplierContactInput;
  if ((b.name ?? '').trim().length < 2) throw bad('Enter a name');
  const email = blank(b.email ?? null);
  const phone = blank(b.phone ?? null);
  if (!email && !phone) throw bad('Give an email or a phone number');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email');
  if (phone && !/^\+?[0-9 ()-]{7,20}$/.test(phone)) throw bad('Enter a valid phone number');
  return { name: b.name.trim(), role: b.role, email: email?.toLowerCase() ?? null, phone, isPrimary: !!b.isPrimary };
}


// ---------------------------------------------------------------- 6.1 products and exchange rates

const demoProducts: ProductSwitchView[] = OFFERINGS.map((o) => {
  const suppliers = o.code === 'FLIGHT_DOMESTIC' ? [{ code: 'buddha-air', name: 'Buddha Air', mode: 'sandbox' }] : o.code === 'BUS' ? [{ code: 'mock-bus', name: 'Test bus operator (mock)', mode: 'mock' }] : [];
  const on = offeringDefaultOn(o.code);
  const st = !o.built ? { available: false, reason: 'NOT_BUILT' as const } : on ? { available: true, reason: null } : { available: false, reason: 'SWITCHED_OFF' as const };
  return { code: o.code, productType: o.productType, label: o.label, built: o.built, milestone: o.milestone, switchOnNote: offeringSwitchOnNote(o.code), enabled: { B2C: on, B2B: on }, suppliers, status: { B2C: { ...st }, B2B: { ...st } }, note: null, updatedAt: null, updatedByName: null };
});
const fxRow = (currency: FxCurrency, rate: number, days: number, ageDays: number): ExchangeRateView => {
  const from = new Date(Date.now() - ageDays * 86_400_000);
  const stale = new Date(from.getTime() + days * 86_400_000);
  return { id: `demo-fx-${currency}`, currency, rate, bufferPercent: 2, appliedRate: appliedFxRate(rate, 2), maxAgeDays: days, effectiveFrom: from.toISOString(), staleAt: stale.toISOString(), state: stale.getTime() <= Date.now() ? 'STALE' : 'CURRENT', source: 'Nepal Rastra Bank selling rate', note: null, setByName: 'Sunita Karki', approvedByName: 'Bikash Shrestha' };
};
const demoRates: ExchangeRateView[] = [fxRow('USD', 136.25, 7, 2), fxRow('INR', 1.6015, 7, 2), fxRow('EUR', 147.9, 7, 9)];

const routes: [string, RegExp, H][] = [
  ['GET', /^\/auth\/me$/, () => ({ admin: demoAdmin })],
  ['POST', /^\/auth\/login$/, () => ({ admin: demoAdmin })],
  ['POST', /^\/auth\/logout$/, () => (toast('Demo: sign-out is disabled in the preview'), {})],
  ['GET', /^\/dashboard$/, () => dashboard()],
  [
    'GET',
    /^\/bookings$/,
    (_m, q) => {
      const statuses = (q.get('status') ?? '').split(',').filter(Boolean);
      const term = (q.get('q') ?? '').trim().toLowerCase();
      const travel = q.get('travelDate');
      const pay = q.get('paymentStatus');
      const tk = q.get('ticketStatus');
      const from = q.get('departFrom');
      const channel = q.get('channel');
      const product = q.get('product');
      const list = bookings
        .filter((b) => !product || (product === 'BUS') === !!b.bus)
        .filter((b) => !statuses.length || statuses.includes(b.status))
        .filter((b) => !channel || (channel === 'B2B') === Boolean(b.agency))
        .filter((b) => !travel || b.segments.some((s) => s.departureDate === travel))
        .filter((b) => !from || b.segments[0].departureDate >= from)
        .filter((b) => !pay || paymentStatusOf(b) === pay)
        .filter((b) => !tk || ticketStatusOf(b) === tk)
        .filter((b) => !term || b.reference.toLowerCase() === term || (b.pnr ?? '').toLowerCase() === term || b.customer.name.toLowerCase().includes(term) || b.customer.email.includes(term) || b.passengers.some((p) => `${p.firstName} ${p.lastName}`.toLowerCase().includes(term)) || b.tickets.some((t) => t.ticketNumber.includes(term)));
      if (q.get('sort') === 'departure') list.sort((a, b) => (a.segments[0].departureDate + a.segments[0].departureTime).localeCompare(b.segments[0].departureDate + b.segments[0].departureTime));
      const p = paginate(list, q);
      return { total: p.total, page: p.page, pageSize: p.pageSize, bookings: p.slice.map(row) };
    },
  ],
  [
    'GET',
    /^\/bookings\/(\w+)$/,
    (m) => {
      const b = byRef.get(m[1]);
      if (!b) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
      return detail(b);
    },
  ],
  ['GET', /^\/cancellations$/, (_m, q) => cancellationRows(q)],
  [
    'POST',
    /^\/bookings\/(\w+)\/notes$/,
    (m, _q, body) => {
      const b = byRef.get(m[1]);
      if (!b) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
      const text = String(body.body ?? '').trim();
      if (text.length < 2) throw new ApiError(400, 'VALIDATION_ERROR', 'Write a note of at least 2 characters');
      const note: BookingNote = { id: uuid(), body: text, staffId: demoAdmin.id, staffName: demoAdmin.fullName, createdAt: new Date().toISOString() };
      demoNotes.set(b.reference, [...notesOf(b), note]);
      toast('Demo: the note is kept in this preview copy only.');
      return { note };
    },
  ],
  [
    'POST',
    /^\/bookings\/(\w+)\/(reconcile|retry-ticketing|start-refund|cancellation)$/,
    (m, _q, body) => {
      const b = byRef.get(m[1]);
      if (!b) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
      if (m[2] === 'retry-ticketing' && b.status === 'TICKETING_FAILED') {
        b.status = 'TICKETED';
        b.lastError = null;
        b.tickets = b.passengers.flatMap((p) => b.segments.map((s) => ({ passengerId: p.id, segmentId: s.id, ticketNumber: `109${code(10, '0123456789')}`, status: 'ISSUED' })));
      }
      if (m[2] === 'start-refund') {
        b.status = 'REFUND_PENDING';
        b.refund = { id: uuid(), status: 'REQUESTED', amount: body.amount ?? b.totalAmount, reason: body.reason, gatewayReference: null, createdAt: new Date().toISOString() };
      }
      if (m[2] === 'cancellation' && b.cancellation) {
        b.cancellation.status = body.approve ? 'APPROVED' : 'REJECTED';
        b.cancellation.resolutionNote = body.note;
        b.status = body.approve ? (body.refundAmount ? 'REFUND_PENDING' : 'CANCELLED') : 'TICKETED';
        b.cancellation.resolvedAt = new Date().toISOString();
        b.cancellation.resolvedByName = demoAdmin.fullName;
        if (body.approve) b.tickets.forEach((t) => (t.status = 'VOID'));
        if (body.approve && b.bus) b.bus.seats.forEach((x) => (x.status = 'CANCELLED'));
        if (body.approve && body.refundAmount) b.refund = { id: uuid(), status: 'REQUESTED', amount: body.refundAmount, reason: 'Customer cancellation', gatewayReference: null, createdAt: new Date().toISOString() };
      }
      toast(`Demo: “${m[2].replace('-', ' ')}” applied to this preview copy only. Nothing was sent to ${b.bus ? 'the bus operator' : 'Buddha Air'}.`);
      return { booking: summary(b) };
    },
  ],
  [
    'GET',
    /^\/payments$/,
    (_m, q) => {
      const st = q.get('status');
      const gw = q.get('gateway');
      const term = (q.get('q') ?? '').toLowerCase();
      const all = bookings
        .flatMap((b) => b.payments.map((p) => ({ payment: p, reference: b.reference, customer: b.customer.name, refund: b.refund ? { status: b.refund.status, amount: b.refund.amount } : null })))
        .filter((x) => !st || x.payment.status === st)
        .filter((x) => !gw || x.payment.gateway === gw)
        .filter((x) => !term || x.reference.toLowerCase().includes(term) || x.payment.merchantReference.toLowerCase().includes(term) || x.customer.toLowerCase().includes(term))
        .sort((a, b) => b.payment.createdAt.localeCompare(a.payment.createdAt));
      const p = paginate(all, q);
      return { total: p.total, payments: p.slice };
    },
  ],
  [
    'GET',
    /^\/refunds$/,
    (_m, q) => {
      const all = bookings.filter((b) => b.refund).map(refundRow);
      const counts = { REQUESTED: 0, PENDING: 0, PROCESSED: 0, REJECTED: 0, toApproveAmount: 0, toPayAmount: 0 };
      all.forEach((r) => {
        counts[r.status]++;
        if (r.status === 'REQUESTED') counts.toApproveAmount = r2(counts.toApproveAmount + r.amount);
        if (r.status === 'PENDING') counts.toPayAmount = r2(counts.toPayAmount + r.amount);
      });
      const st = q.get('status');
      const term = (q.get('q') ?? '').toLowerCase();
      const rows = all.filter((r) => (!st || r.status === st) && (!term || r.bookingReference.toLowerCase().includes(term) || r.customer.toLowerCase().includes(term))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const p = paginate(rows, q);
      return { total: p.total, refunds: p.slice, counts };
    },
  ],
  [
    'POST',
    /^\/refunds\/([\w-]+)\/(approve|reject)$/,
    (m, _q, body) => {
      const b = bookings.find((x) => x.refund?.id === m[1]);
      if (!b?.refund || b.refund.status !== 'REQUESTED') throw new ApiError(409, 'CONFLICT', 'Refund is not waiting for approval');
      b.refund.approvedAt = new Date().toISOString();
      if (m[2] === 'approve') {
        if (body.amount) b.refund.amount = body.amount;
        b.refund.status = 'PENDING';
        b.refund.decisionNote = body.note ?? null;
      } else {
        b.refund.status = 'REJECTED';
        b.refund.decisionNote = body.reason;
        b.status = 'CANCELLED';
      }
      toast(`Demo: refund ${m[2] === 'approve' ? 'approved' : 'rejected'} in the preview copy only.`);
      return { refund: refundRow(b) };
    },
  ],
  [
    'POST',
    /^\/refunds\/([\w-]+)\/process$/,
    (m, _q, body) => {
      const b = bookings.find((x) => x.refund?.id === m[1]);
      if (!b?.refund) throw new ApiError(409, 'CONFLICT', 'Refund is not pending');
      b.refund.status = 'PROCESSED';
      b.refund.gatewayReference = body.gatewayReference;
      b.status = 'REFUNDED';
      toast('Demo: refund marked processed in the preview copy only.');
      return { ok: true };
    },
  ],
  [
    'GET',
    /^\/api-logs$/,
    (_m, q) => {
      const outcome = q.get('outcome');
      const op = q.get('operation');
      const list = logs.filter((l) => (!outcome ? true : outcome === 'FAILED' ? l.outcome !== 'SUCCESS' : l.outcome === outcome)).filter((l) => !op || l.operation === op);
      const recent = logs.filter((l) => Date.parse(l.createdAt) > NOW - DAY);
      const groups = new Map<string, { provider: string; operation: string; outcome: string; count: number; avgMs: number }>();
      for (const l of recent) {
        const k = `${l.operation}|${l.outcome}`;
        const g = groups.get(k) ?? { provider: l.provider, operation: l.operation, outcome: l.outcome, count: 0, avgMs: 0 };
        g.avgMs = Math.round((g.avgMs * g.count + l.durationMs) / (g.count + 1));
        g.count++;
        groups.set(k, g);
      }
      const p = paginate(list, q);
      return { total: p.total, logs: p.slice, summary24h: [...groups.values()] };
    },
  ],
  [
    'GET',
    /^\/system$/,
    () => ({
      nodeEnv: 'demo',
      airlines: [{ code: 'buddha-air', name: 'Buddha Air', configured: true, environment: 'sandbox', capabilities: summary(bookings[0]).capabilities }],
      paymentGateways: [
        { code: 'esewa', name: 'eSewa', configured: true, environment: 'sandbox' },
        { code: 'khalti', name: 'Khalti', configured: true, environment: 'sandbox' },
        { code: 'connectips', name: 'connectIPS', configured: false, environment: 'sandbox' },
      ],
      email: { configured: true },
      jobs: { enabled: true, intervalSeconds: 60 },
      pricing: { gstSectors: '' },
    }),
  ],
  ['GET', /^\/pricing\/rules$/, () => ({ rules: demoRules })],
  ['GET', /^\/pricing\/rules\/([\w-]+)$/, (m) => ({ rule: demoRules.find((r) => r.id === m[1]) })],
  ['POST', /^\/pricing\/rules$/, () => { throw new ApiError(400, 'DEMO', 'Demo: pricing rules are not saved in the preview.'); }],
  ['PUT', /^\/pricing\/rules\/[\w-]+$/, () => { throw new ApiError(400, 'DEMO', 'Demo: pricing rules are not saved in the preview.'); }],
  ['DELETE', /^\/pricing\/rules\/[\w-]+$/, () => (toast('Demo: nothing was deleted.'), { ok: true })],
  ['POST', /^\/pricing\/rules\/[\w-]+\/(publish|retire|duplicate)$/, (m) => { throw new ApiError(400, 'DEMO', `Demo: “${m[1]}” is not available in the preview.`); }],
  ['POST', /^\/pricing\/preview$/, (_m, _q, body) => demoPreview(body as never)],
  ['GET', /^\/suppliers$/, () => ({ suppliers: [demoSupplier(), demoBusSupplier()], credentialStorage: true, management: demoMgmtSummaries() })],
  ...supplierMgmtRoutes,
  ['GET', /^\/suppliers\/[\w-]+\/health$/, () => ({ history: [] })],
  ['PATCH', /^\/suppliers\/[\w-]+$/, () => (toast('Demo: supplier settings are not saved in the preview.'), { supplier: demoSupplier() })],
  ['PUT', /^\/suppliers\/[\w-]+\/credentials$/, () => (toast('Demo: credentials are never stored in the preview.'), { supplier: demoSupplier() })],
  ['POST', /^\/suppliers\/[\w-]+\/(health-check|circuit\/reset)$/, () => (toast('Demo: no supplier was contacted.'), { result: { ok: true, latencyMs: 412, message: 'demo' }, supplier: demoSupplier() })],
  ['POST', /^\/system\/(sync-airports|run-jobs)$/, (m) => (toast(`Demo: “${m[1]}” simulated — no job was run.`), { ok: true, demo: true })],
  ['GET', /^\/users$/, () => ({ users: staff })],
  ['GET', /^\/roles$/, () => ({ roles: demoRoles, catalogue: PERMISSIONS })],
  ['POST', /^\/roles$/, () => { throw new ApiError(400, 'DEMO', 'Demo: roles can’t be created in the preview.'); }],
  ['PATCH', /^\/roles\/([\w-]+)$/, () => (toast('Demo: role changes are not saved in the preview.'), { added: [], removed: [] })],
  ['GET', /^\/approval-policies$/, () => ({ policies: Object.entries(APPROVAL_ACTIONS).map(([action, d]) => ({ action, label: d.label, permission: d.permission, enabled: d.defaultEnabled, minAmount: null })) })],
  ['PATCH', /^\/approval-policies\/([\w.]+)$/, () => (toast('Demo: approval rules are not saved in the preview.'), { ok: true })],
  ['GET', /^\/approvals$/, (_m, q) => ({ approvals: q.get('status') === 'ALL' ? demoApprovals : demoApprovals.filter((a) => a.status === 'PENDING') })],
  ['POST', /^\/approvals\/([\w-]+)\/(approve|reject|cancel)$/, (m) => {
    const a = demoApprovals.find((x) => x.id === m[1]);
    if (a) Object.assign(a, { status: m[2] === 'approve' ? 'APPROVED' : m[2] === 'reject' ? 'REJECTED' : 'CANCELLED', decidedByName: demoAdmin.fullName, decidedAt: new Date().toISOString(), canDecide: false });
    toast('Demo: decision recorded in the preview copy only.');
    return { approval: a };
  }],
  ['POST', /^\/users$/, () => (toast('Demo: staff accounts can’t be created in the preview.'), { ok: true })],
  ['PATCH', /^\/users\/([\w-]+)$/, () => (toast('Demo: staff changes are not saved in the preview.'), { ok: true })],
  ...audit.routes,
  ...coupons.routes,
  [
    'GET',
    /^\/customers$/,
    (_m, q) => {
      const term = (q.get('q') ?? '').trim();
      const seg = q.get('segment');
      const list = customersView()
        .filter((c) => !term || customerMatches(c, term))
        .filter((c) =>
          !seg ||
          (seg === 'registered' ? c.registered : seg === 'guest' ? !c.registered : seg === 'frequent' ? c.bookings >= 5 : seg === 'unverified' ? c.registered && !c.emailVerified : seg === 'deactivated' ? c.accountStatus === 'DEACTIVATED' : true),
        )
        .sort((a, b) => (b.lastBookingAt ?? '').localeCompare(a.lastBookingAt ?? ''));
      const p = paginate(list, q);
      return {
        total: p.total,
        customers: p.slice,
        stats: {
          total: list.length,
          registered: list.filter((c) => c.registered).length,
          repeat: list.filter((c) => c.bookings > 1).length,
          verified: list.filter((c) => c.emailVerified).length,
          deactivated: list.filter((c) => c.accountStatus === 'DEACTIVATED').length,
        },
      };
    },
  ],
  ['GET', /^\/customers\/([\w-]+)$/, (m) => customerDetail(m[1])],
  ['POST', /^\/customers\/([\w-]+)\/deactivate$/, (m, _q, body) => setDemoActive(m[1], false, body)],
  ['POST', /^\/customers\/([\w-]+)\/reactivate$/, (m, _q, body) => setDemoActive(m[1], true, body)],
  ['GET', /^\/reports$/, (_m, q) => demoSalesReport(q)],
  [
    'GET',
    /^\/reports\/export$/,
    (_m, q) => {
      const view = q.get('view') as ReportExport;
      if (!REPORT_EXPORTS.includes(view)) throw new ApiError(400, 'VALIDATION_ERROR', `view must be one of ${REPORT_EXPORTS.join(', ')}`);
      const r = demoSalesReport(q);
      return { csv: reportCsv(r, view), filename: `yatrahyve-${view}-${r.period.from}-to-${r.period.to}.csv` };
    },
  ],
  // 6.2: travel eSIM (design preview only: test inventory, nothing real).
  ['GET', /^\/esim\/packages$/, () => {
    const now = new Date().toISOString();
    const row = (id: string, dest: string, name: string, data: string, days: number, usd: number, hidden = false) => ({ id, supplier: 'mock-esim', supplierPackageId: `test-${dest.toLowerCase()}-${days}days-${data.replace(' ', '').toLowerCase()}`, title: `${name} ${data} · ${days} days`, kind: 'LOCAL' as const, destination: dest, destinationName: name, countries: [dest], dataLabel: data, validityDays: days, supplierCurrency: 'USD', supplierPrice: usd, retailPrice: Math.round(usd * 1.25 * 100) / 100, consumerPrice: Math.round(usd * 137 + 150), active: true, hidden, hiddenReason: hidden ? 'Network outage reported' : null, syncedAt: now });
    const items = [row('demo-esim-1', 'TH', 'Thailand', '1 GB', 7, 3.6), row('demo-esim-2', 'TH', 'Thailand', '5 GB', 15, 9.5), row('demo-esim-3', 'IN', 'India', '3 GB', 15, 6.5, true), row('demo-esim-4', 'JP', 'Japan', '10 GB', 30, 18)];
    return { items, total: items.length, page: 1, pageSize: 50, counts: { onSale: 3, hidden: 1, inactive: 0 } };
  }],
  ['PUT', /^\/esim\/packages\/([\w-]+)\/visibility$/, () => ({ ok: true })],
  ['GET', /^\/esim\/sync-runs$/, () => ({ runs: [{ id: 'demo-sync-1', supplier: 'mock-esim', startedAt: new Date(Date.now() - 3600_000).toISOString(), finishedAt: new Date(Date.now() - 3599_000).toISOString(), status: 'OK', added: 0, updated: 26, removed: 0, priceChanges: 0, error: null, triggeredBy: null }] })],
  ['POST', /^\/esim\/sync$/, () => ({ results: [{ supplier: 'mock-esim', ok: true, added: 0, updated: 26, removed: 0, priceChanges: 0 }], runs: [] })],
  ['GET', /^\/esim\/orders$/, () => ({ items: [], total: 0, page: 1, pageSize: 50 })],
  // 6.1: products and exchange rates (design preview only).
  ['GET', /^\/products$/, () => ({ products: demoProducts })],
  ['PUT', /^\/products\/([A-Z_]+)$/, (m, _q, b: any) => {
    const p = demoProducts.find((x) => x.code === m[1])!;
    p.enabled = { B2C: b.B2C ?? p.enabled.B2C, B2B: b.B2B ?? p.enabled.B2B };
    for (const c of ['B2C', 'B2B'] as const) p.status[c] = !p.built ? { available: false, reason: 'NOT_BUILT' } : !p.enabled[c] ? { available: false, reason: 'SWITCHED_OFF' } : p.suppliers.length ? { available: true, reason: null } : { available: false, reason: 'NO_SUPPLIER' };
    p.note = b.note ?? null;
    p.updatedAt = new Date().toISOString();
    p.updatedByName = demoAdmin.fullName;
    return { product: p };
  }],
  ['GET', /^\/exchange-rates$/, () => ({ current: demoRates, pending: [] })],
  ['GET', /^\/exchange-rates\/([A-Z]{3})$/, (m) => ({ history: demoRates.filter((r) => r.currency === m[1]) })],
  ['POST', /^\/exchange-rates$/, () => ({ status: 'PENDING_APPROVAL', approval: { id: 'demo-fx' } })],
  ...financeOpsDemoRoutes,
  ...financeDemoRoutes,
  ...notificationDemoRoutes,
  ...paymentDemoRoutes,
  ...support.routes,
];

export async function handleAdminDemo<T>(method: string, url: string, body?: unknown): Promise<T> {
  await new Promise((r) => setTimeout(r, 160 + Math.random() * 180));
  const [path, qs = ''] = url.split('?');
  const q = new URLSearchParams(qs);
  for (const [m, re, h] of routes) {
    const match = m === method ? path.match(re) : null;
    if (match) return clone(h(match, q, body ?? {})) as T;
  }
  throw new ApiError(404, 'NOT_FOUND', `Demo API has no handler for ${method} ${path}`);
}
