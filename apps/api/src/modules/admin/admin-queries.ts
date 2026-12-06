/**
 * Read-only queries behind the admin console's list, customer and report screens.
 * Response shapes match what apps/admin expects (and what its demo mock returns).
 */
import { asc, desc, gte, inArray, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../../db/client';
import { outboundDepartureSql, outboundRoute } from '../bookings/route-label';
import { INSURANCE_ZONE_LABELS, RENTAL_CATEGORY_LABELS, RENTAL_KIND_LABELS, rentalPlace, type InsuranceZone, type RentalCategory, type RentalKind, type TravelLine } from '@yatrahyve/shared';

const DAY = 86_400_000;
const NPT_OFFSET = 5.75 * 3600_000;
/** Calendar day in Nepal time (YYYY-MM-DD). */
export const nptDay = (d: Date | number | string) => new Date(new Date(d).getTime() + NPT_OFFSET).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

const PAID = ['SUCCESS', 'REFUNDED'];
const ISSUING = ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'];

/* ------------------------------------------------------------ customer ids */

/** Customers are keyed by contact email (guests have no account), encoded so it's URL-safe. */
export const customerIdFor = (email: string) => Buffer.from(email.trim().toLowerCase(), 'utf8').toString('base64url');
export function emailFromCustomerId(id: string): string | null {
  if (!/^[A-Za-z0-9_-]{4,400}$/.test(id)) return null;
  const email = Buffer.from(id, 'base64url').toString('utf8');
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
}

/* ------------------------------------------------------------ booking rows */

export type PaymentStatusFilter = 'SUCCESS' | 'PENDING' | 'FAILED' | 'CANCELLED' | 'REFUNDED' | 'NONE';
export type TicketStatusFilter = 'ISSUED' | 'PENDING' | 'FAILED' | 'VOID' | 'NONE';

const B = schema.bookings;
const hasPayment = (status?: string[]) =>
  sql`exists (select 1 from ${schema.payments} p where p.booking_id = ${B.id}${status ? sql` and p.status in (${sql.join(status.map((s) => sql`${s}`), sql`, `)})` : sql``})`;
const hasTicket = (status?: string) =>
  sql`exists (select 1 from ${schema.tickets} t where t.booking_id = ${B.id}${status ? sql` and t.status = ${status}` : sql``})`;

/** SQL filter matching the payment status shown on a booking row (see `paymentStatusOf`). */
export function paymentStatusCondition(s: PaymentStatusFilter): SQL {
  if (s === 'NONE') return sql`not ${hasPayment()}`;
  if (PAID.includes(s)) return hasPayment([s]);
  return sql`(${hasPayment([s])} and not ${hasPayment(PAID)})`;
}

/** SQL filter matching the ticket status shown on a booking row (see `ticketStatusOf`). */
export function ticketStatusCondition(s: TicketStatusFilter): SQL {
  switch (s) {
    case 'ISSUED':
      return hasTicket('ISSUED');
    case 'FAILED':
      return sql`(${B.status} = 'TICKETING_FAILED' and not ${hasTicket('ISSUED')})`;
    case 'PENDING':
      return sql`(${inArray(B.status, ISSUING)} and not ${hasTicket('ISSUED')})`;
    case 'VOID':
      return sql`(${hasTicket()} and not ${hasTicket('ISSUED')} and ${B.status} <> 'TICKETING_FAILED' and ${B.status} not in ('PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'))`;
    case 'NONE':
      return sql`(not ${hasTicket()} and ${B.status} not in ('TICKETING_FAILED', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'))`;
  }
}

type PayLite = { bookingId: string; status: string; gateway: string; createdAt: Date };
type TicketLite = { bookingId: string; status: string; ticketNumber: string | null };

function paymentStatusOf(ps: PayLite[]): string {
  const sorted = [...ps].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return (sorted.find((p) => PAID.includes(p.status)) ?? sorted[0])?.status ?? 'NONE';
}
function ticketStatusOf(status: string, ts: TicketLite[]): string {
  if (ts.some((t) => t.status === 'ISSUED')) return 'ISSUED';
  if (status === 'TICKETING_FAILED') return 'FAILED';
  if (ISSUING.includes(status)) return 'PENDING';
  return ts.length ? 'VOID' : 'NONE';
}

type SegLite = { direction: string; origin: string; destination: string; departureDate: string; departureTime: string | null; airlineName: string | null; flightNumber: string; segmentIndex?: number | null };
type TripLite = typeof schema.bookingBusTrips.$inferSelect;
type TourLite = Pick<typeof schema.bookingTours.$inferSelect, 'title' | 'destination' | 'departureDate' | 'startTime' | 'adults' | 'children' | 'operatorName'>;
type StayLite = Pick<typeof schema.bookingHotels.$inferSelect, 'hotelName' | 'city' | 'destination' | 'checkIn' | 'checkInFrom' | 'nights'>;
type PolicyLite = { planName: string; insurerName: string; zone: string; startDate: string; endDate: string; travellers: number };

/** Insurance policies for list rows (6.6), with their traveller counts. */
export async function policyLites(ids: string[]): Promise<(PolicyLite & { bookingId: string })[]> {
  if (!ids.length) return [];
  const rows = await db()
    .select({ bookingId: schema.bookingInsurance.bookingId, planName: schema.bookingInsurance.planName, insurerName: schema.bookingInsurance.insurerName, zone: schema.bookingInsurance.zone, startDate: schema.bookingInsurance.startDate, endDate: schema.bookingInsurance.endDate, travellers: sql<number>`(select count(*)::int from booking_passengers bp where bp.booking_id = "booking_insurance"."booking_id")` })
    .from(schema.bookingInsurance)
    .where(inArray(schema.bookingInsurance.bookingId, ids));
  return rows.map((r) => ({ ...r, travellers: Number(r.travellers) }));
}

type RentalLite = Pick<typeof schema.bookingRentals.$inferSelect, 'kind' | 'category' | 'vehicle' | 'partnerName' | 'pickup' | 'dropoff' | 'pickupDate' | 'pickupTime' | 'endDate' | 'passengers'>;

/** Rentals for list rows (6.7). */
export async function rentalLites(ids: string[]): Promise<(RentalLite & { bookingId: string })[]> {
  if (!ids.length) return [];
  const R = schema.bookingRentals;
  return db()
    .select({ bookingId: R.bookingId, kind: R.kind, category: R.category, vehicle: R.vehicle, partnerName: R.partnerName, pickup: R.pickup, dropoff: R.dropoff, pickupDate: R.pickupDate, pickupTime: R.pickupTime, endDate: R.endDate, passengers: R.passengers })
    .from(R)
    .where(inArray(R.bookingId, ids));
}

/** One product-neutral line for lists and queues: where, when and with whom (airline, bus operator or hotel). */
export function travelOf(segs: SegLite[], bus?: TripLite, stay?: StayLite, tour?: TourLite, policy?: PolicyLite, rental?: RentalLite): TravelLine | null {
  if (rental) {
    const name = (c: string) => rentalPlace(c)?.name ?? c;
    const vehicle = RENTAL_CATEGORY_LABELS[rental.category as RentalCategory] ?? rental.category;
    const kind = RENTAL_KIND_LABELS[rental.kind as RentalKind] ?? rental.kind;
    return { origin: rental.pickup, originName: name(rental.pickup), destination: rental.dropoff, destinationName: name(rental.dropoff), departureDate: rental.pickupDate, departureTime: rental.pickupTime, carrier: rental.partnerName, detail: `${vehicle}, ${rental.passengers} passenger${rental.passengers === 1 ? '' : 's'}`, roundTrip: false, rental: { vehicle: `${vehicle} (${rental.vehicle})`, kind, pickup: name(rental.pickup), dropoff: name(rental.dropoff), endDate: rental.endDate } };
  }
  if (policy) {
    const zone = INSURANCE_ZONE_LABELS[policy.zone as InsuranceZone] ?? policy.zone;
    return { origin: policy.zone, originName: policy.planName, destination: policy.zone, destinationName: zone, departureDate: policy.startDate, departureTime: null, carrier: policy.insurerName, detail: `${policy.travellers} traveller${policy.travellers === 1 ? '' : 's'}`, roundTrip: false, insurance: { plan: policy.planName, zone, travellers: policy.travellers, endDate: policy.endDate } };
  }
  if (tour) {
    const n = tour.adults + tour.children;
    return { origin: tour.destination, originName: tour.title, destination: tour.destination, destinationName: tour.destination, departureDate: tour.departureDate, departureTime: tour.startTime, carrier: tour.operatorName, detail: `${n} traveller${n === 1 ? '' : 's'}`, roundTrip: false, tour: { title: tour.title, destination: tour.destination, travellers: n } };
  }
  if (stay) {
    return { origin: stay.destination, originName: stay.hotelName, destination: stay.destination, destinationName: stay.city, departureDate: stay.checkIn, departureTime: stay.checkInFrom, carrier: stay.hotelName, detail: `${stay.nights} night${stay.nights === 1 ? '' : 's'}`, roundTrip: false, stay: { hotel: stay.hotelName, city: stay.city, nights: stay.nights } };
  }
  if (bus) {
    return { origin: bus.origin, originName: bus.originName, destination: bus.destination, destinationName: bus.destinationName, departureDate: bus.departureDate, departureTime: bus.departureTime, carrier: bus.operatorName, detail: bus.busType, roundTrip: false };
  }
  const route = outboundRoute(segs);
  const out = route?.first ?? segs[0];
  if (!out) return null;
  return { origin: out.origin, originName: null, destination: route?.destination ?? out.destination, destinationName: null, departureDate: out.departureDate, departureTime: out.departureTime, carrier: out.airlineName, detail: out.flightNumber, roundTrip: segs.some((x) => x.direction === 'INBOUND') };
}

/** Booking list rows (the /bookings shape) for the given condition, already paged by the caller. */
export async function bookingRows(opts: { where?: SQL; orderBy?: 'created' | 'departure'; limit: number; offset: number }) {
  // Flights travel on their outbound segment, buses on their trip.
  const outboundDeparture = sql`coalesce(
    ${outboundDepartureSql('bookings.id')},
    (select bt.departure_date::text || ' ' || bt.departure_time from ${schema.bookingBusTrips} bt where bt.booking_id = ${B.id}),
    (select bh.check_in::text || ' ' || bh.check_in_from from ${schema.bookingHotels} bh where bh.booking_id = ${B.id}),
    (select bto.departure_date::text || ' ' || bto.start_time from ${schema.bookingTours} bto where bto.booking_id = ${B.id}),
    (select bi.start_date::text || ' 00:00' from booking_insurance bi where bi.booking_id = bookings.id),
    (select br.pickup_date::text || ' ' || br.pickup_time from booking_rentals br where br.booking_id = bookings.id)
  )`;
  const rows = await db()
    .select({
      id: B.id,
      reference: B.reference,
      productType: B.productType,
      channel: B.channel,
      agencyId: B.agencyId,
      status: B.status,
      pnr: B.pnr,
      contactName: B.contactName,
      contactEmail: B.contactEmail,
      totalAmount: B.totalAmount,
      tripType: B.tripType,
      createdAt: B.createdAt,
      adults: B.adults,
      children: B.children,
      holdExpiresAt: B.holdExpiresAt,
    })
    .from(B)
    .where(opts.where)
    .orderBy(...(opts.orderBy === 'departure' ? [asc(outboundDeparture), asc(B.createdAt)] : [desc(B.createdAt)]))
    .limit(opts.limit)
    .offset(opts.offset);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [segs, trips, stays, tours, policies, rentals, pays, tks] = await Promise.all([
    db().select().from(schema.bookingSegments).where(inArray(schema.bookingSegments.bookingId, ids)),
    db().select().from(schema.bookingBusTrips).where(inArray(schema.bookingBusTrips.bookingId, ids)),
    db().select().from(schema.bookingHotels).where(inArray(schema.bookingHotels.bookingId, ids)),
    db().select().from(schema.bookingTours).where(inArray(schema.bookingTours.bookingId, ids)),
    policyLites(ids),
    rentalLites(ids),
    db()
      .select({ bookingId: schema.payments.bookingId, status: schema.payments.status, gateway: schema.payments.gateway, createdAt: schema.payments.createdAt })
      .from(schema.payments)
      .where(inArray(schema.payments.bookingId, ids)),
    db()
      .select({ bookingId: schema.tickets.bookingId, status: schema.tickets.status, ticketNumber: schema.tickets.ticketNumber })
      .from(schema.tickets)
      .where(inArray(schema.tickets.bookingId, ids)),
  ]);
  return rows.map((b) => {
    const s = segs.filter((x) => x.bookingId === b.id).sort((x, y) => (x.direction === y.direction ? (x.segmentIndex ?? 0) - (y.segmentIndex ?? 0) : x.direction === 'OUTBOUND' ? -1 : 1));
    const p = pays.filter((x) => x.bookingId === b.id);
    const t = tks.filter((x) => x.bookingId === b.id);
    const bus = trips.find((x) => x.bookingId === b.id);
    const paidVia = p.find((x) => x.status === 'SUCCESS') ?? [...p].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0];
    return {
      ...b,
      segments: s.map((x) => ({ flightNumber: x.flightNumber, origin: x.origin, destination: x.destination, departureDate: x.departureDate, departureTime: x.departureTime })),
      airline: s[0]?.airlineName ?? null,
      travel: travelOf(s, bus, stays.find((x) => x.bookingId === b.id), tours.find((x) => x.bookingId === b.id), policies.find((x) => x.bookingId === b.id), rentals.find((x) => x.bookingId === b.id)),
      customerId: customerIdFor(b.contactEmail),
      paymentStatus: paymentStatusOf(p),
      ticketStatus: ticketStatusOf(b.status, t),
      ticketNumbers: [...new Set(t.filter((x) => x.status === 'ISSUED' && x.ticketNumber).map((x) => x.ticketNumber!))],
      gateway: paidVia?.gateway ?? null,
    };
  });
}

/* ------------------------------------------------------------ dashboard */

/** Bookings created per NPT day for the last `days` days, with how many of them got tickets. */
export async function bookingsDaily(days = 30) {
  const from = new Date(`${nptDay(Date.now() - (days - 1) * DAY)}T00:00:00+05:45`);
  const day = sql<string>`to_char(${B.createdAt} at time zone 'Asia/Kathmandu', 'YYYY-MM-DD')`;
  const rows = await db()
    // Outer column written literally: an interpolated one renders unqualified in a select-list subquery.
    .select({ day, count: sql<number>`count(*)::int`, ticketed: sql<number>`sum(case when exists (select 1 from tickets t where t.booking_id = bookings.id) then 1 else 0 end)::int` })
    .from(B)
    .where(gte(B.createdAt, from))
    .groupBy(sql`1`);
  const by = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const d = nptDay(Date.now() - (days - 1 - i) * DAY);
    return { day: d, count: Number(by.get(d)?.count ?? 0), ticketed: Number(by.get(d)?.ticketed ?? 0) };
  });
}
