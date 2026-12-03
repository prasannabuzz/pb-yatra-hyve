/**
 * Read-only queries behind the admin console's list, customer and report screens.
 * Response shapes match what apps/admin expects (and what its demo mock returns).
 */
import { asc, desc, gte, inArray, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../../db/client';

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

type SegLite = { direction: string; origin: string; destination: string; departureDate: string; departureTime: string | null; airlineName: string | null; flightNumber: string };
type TripLite = typeof schema.bookingBusTrips.$inferSelect;

/** One product-neutral line for lists and queues: where, when and with whom (airline or bus operator). */
export function travelOf(segs: SegLite[], bus?: TripLite) {
  if (bus) {
    return { origin: bus.origin, originName: bus.originName, destination: bus.destination, destinationName: bus.destinationName, departureDate: bus.departureDate, departureTime: bus.departureTime, carrier: bus.operatorName, detail: bus.busType, roundTrip: false };
  }
  const out = segs.find((x) => x.direction === 'OUTBOUND') ?? segs[0];
  if (!out) return null;
  return { origin: out.origin, originName: null, destination: out.destination, destinationName: null, departureDate: out.departureDate, departureTime: out.departureTime, carrier: out.airlineName, detail: out.flightNumber, roundTrip: segs.some((x) => x.direction === 'INBOUND') };
}

/** Booking list rows (the /bookings shape) for the given condition, already paged by the caller. */
export async function bookingRows(opts: { where?: SQL; orderBy?: 'created' | 'departure'; limit: number; offset: number }) {
  // Flights travel on their outbound segment, buses on their trip.
  const outboundDeparture = sql`coalesce(
    (select s.departure_date::text || ' ' || coalesce(s.departure_time, '') from ${schema.bookingSegments} s where s.booking_id = ${B.id} and s.direction = 'OUTBOUND' limit 1),
    (select bt.departure_date::text || ' ' || bt.departure_time from ${schema.bookingBusTrips} bt where bt.booking_id = ${B.id})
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
  const [segs, trips, pays, tks] = await Promise.all([
    db().select().from(schema.bookingSegments).where(inArray(schema.bookingSegments.bookingId, ids)),
    db().select().from(schema.bookingBusTrips).where(inArray(schema.bookingBusTrips.bookingId, ids)),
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
    const s = segs.filter((x) => x.bookingId === b.id).sort((x, y) => (x.direction === y.direction ? 0 : x.direction === 'OUTBOUND' ? -1 : 1));
    const p = pays.filter((x) => x.bookingId === b.id);
    const t = tks.filter((x) => x.bookingId === b.id);
    const bus = trips.find((x) => x.bookingId === b.id);
    const paidVia = p.find((x) => x.status === 'SUCCESS') ?? [...p].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0];
    return {
      ...b,
      segments: s.map((x) => ({ flightNumber: x.flightNumber, origin: x.origin, destination: x.destination, departureDate: x.departureDate, departureTime: x.departureTime })),
      airline: s[0]?.airlineName ?? null,
      travel: travelOf(s, bus),
      customerId: customerIdFor(b.contactEmail),
      paymentStatus: paymentStatusOf(p),
      ticketStatus: ticketStatusOf(b.status, t),
      ticketNumbers: [...new Set(t.filter((x) => x.status === 'ISSUED' && x.ticketNumber).map((x) => x.ticketNumber!))],
      gateway: paidVia?.gateway ?? null,
    };
  });
}

/* ------------------------------------------------------------ customers */

type Rows<T> = { rows: T[] };
const rowsOf = <T>(r: unknown) => ((r as Rows<T>).rows ?? (r as T[])) as T[];

interface CustomerRow {
  email: string;
  name: string;
  phone: string | null;
  user_id: string | null;
  created_at: Date | string;
  bookings: number;
  ticketed: number;
  total_spent: number;
  last_booking_at: Date | string | null;
  favourite_route: string | null;
}

/** Everyone who has booked (by contact email) plus registered accounts that haven't booked yet. */
const customersCte = sql`
  with b as (
    select lower(bk.contact_email) as email,
           count(*)::int as bookings,
           max(bk.created_at) as last_booking_at,
           min(bk.created_at) as first_booking_at,
           (array_agg(bk.contact_name order by bk.created_at desc))[1] as name,
           (array_agg(bk.contact_phone order by bk.created_at desc))[1] as phone,
           sum(case when exists (select 1 from tickets t where t.booking_id = bk.id) then 1 else 0 end)::int as ticketed,
           mode() within group (order by s.origin || '–' || s.destination) as favourite_route
      from bookings bk
      left join booking_segments s on s.booking_id = bk.id and s.direction = 'OUTBOUND'
     group by 1
  ),
  spent as (
    select lower(bk.contact_email) as email, sum(coalesce(p.verified_amount, p.amount))::float as total
      from payments p join bookings bk on bk.id = p.booking_id
     where p.status = 'SUCCESS'
     group by 1
  ),
  c as (
    select coalesce(b.email, lower(u.email)) as email,
           coalesce(u.full_name, b.name) as name,
           coalesce(u.phone, b.phone) as phone,
           u.id as user_id,
           coalesce(least(u.created_at, b.first_booking_at), u.created_at, b.first_booking_at) as created_at,
           coalesce(b.bookings, 0) as bookings,
           coalesce(b.ticketed, 0) as ticketed,
           coalesce(spent.total, 0)::float as total_spent,
           b.last_booking_at,
           b.favourite_route
      from b
      full outer join users u on lower(u.email) = b.email
      left join spent on spent.email = coalesce(b.email, lower(u.email))
  )`;

const iso = (d: Date | string | null) => (d == null ? null : new Date(d).toISOString());
const toCustomer = (r: CustomerRow) => ({
  id: customerIdFor(r.email),
  name: r.name,
  email: r.email,
  phone: r.phone ?? '',
  registered: r.user_id != null,
  createdAt: iso(r.created_at),
  city: null as string | null,
  bookings: Number(r.bookings),
  ticketed: Number(r.ticketed),
  totalSpent: r2(Number(r.total_spent)),
  lastBookingAt: iso(r.last_booking_at),
  favouriteRoute: r.favourite_route,
});

export async function listCustomers(q: { q?: string; segment?: 'registered' | 'guest' | 'frequent'; page: number; pageSize: number }) {
  const where: SQL[] = [];
  if (q.q) {
    const like = `%${q.q.replace(/[%_\\]/g, '')}%`;
    where.push(sql`(c.name ilike ${like} or c.email ilike ${like} or c.phone ilike ${like})`);
  }
  if (q.segment === 'registered') where.push(sql`c.user_id is not null`);
  if (q.segment === 'guest') where.push(sql`c.user_id is null`);
  if (q.segment === 'frequent') where.push(sql`c.bookings >= 5`);
  const cond = where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``;
  const [statsRes, pageRes] = await Promise.all([
    db().execute(sql`${customersCte} select count(*)::int as total, count(c.user_id)::int as registered, (count(*) filter (where c.bookings > 1))::int as repeat from c ${cond}`),
    db().execute(sql`${customersCte} select * from c ${cond} order by c.last_booking_at desc nulls last, c.created_at desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`),
  ]);
  const stats = rowsOf<{ total: number; registered: number; repeat: number }>(statsRes)[0];
  return {
    total: Number(stats.total),
    customers: rowsOf<CustomerRow>(pageRes).map(toCustomer),
    stats: { total: Number(stats.total), registered: Number(stats.registered), repeat: Number(stats.repeat) },
  };
}

export async function getCustomer(email: string) {
  const res = await db().execute(sql`${customersCte} select * from c where c.email = ${email} limit 1`);
  const row = rowsOf<CustomerRow>(res)[0];
  if (!row) return null;
  const customer = toCustomer(row);
  const byEmail = sql`lower(${B.contactEmail}) = ${email}`;
  const rows = await bookingRows({ where: row.user_id ? sql`(${byEmail} or ${B.userId} = ${row.user_id})` : byEmail, limit: 100, offset: 0 });
  const ids = rows.map((r) => r.id);
  const [pays, issued, cancels] = ids.length
    ? await Promise.all([
        db().select().from(schema.payments).where(inArray(schema.payments.bookingId, ids)),
        db()
          .select({ bookingId: schema.tickets.bookingId, at: sql<Date>`min(${schema.tickets.issuedAt})` })
          .from(schema.tickets)
          .where(inArray(schema.tickets.bookingId, ids))
          .groupBy(schema.tickets.bookingId),
        db().select().from(schema.cancellations).where(inArray(schema.cancellations.bookingId, ids)),
      ])
    : [[], [], []];
  const refOf = new Map(rows.map((r) => [r.id, r]));
  const amount = (n: number) => n.toLocaleString('en-IN');
  const activity = [
    ...rows.map((b) => ({ at: iso(b.createdAt)!, type: 'booking', text: `Created booking ${b.reference}${b.segments[0] ? ` · ${b.segments[0].origin}→${b.segments[0].destination}` : ''}` })),
    ...pays.map((p) => ({
      at: iso(p.createdAt)!,
      type: 'payment',
      text: `${p.status === 'SUCCESS' ? 'Paid' : p.status === 'FAILED' ? 'Payment failed' : p.status === 'REFUNDED' ? 'Refunded' : 'Payment'} ${amount(p.verifiedAmount ?? p.amount)} via ${p.gateway}`,
    })),
    ...issued.map((t) => ({ at: iso(t.at)!, type: 'ticket', text: `E-ticket issued for ${refOf.get(t.bookingId)?.reference}` })),
    ...cancels.map((c) => ({ at: iso(c.createdAt)!, type: 'cancel', text: `Requested cancellation of ${refOf.get(c.bookingId)?.reference}` })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 25);
  if (customer.registered && customer.createdAt) activity.push({ at: customer.createdAt, type: 'account', text: 'Registered an YatraHyve account' });
  return { customer, bookings: rows, activity };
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
