import { sql } from 'drizzle-orm';

/**
 * A flight booking's outbound route for lists and reports: the first outbound flight's origin to the last outbound
 * flight's destination, so a connecting trip (KTM → DXB → LHR, 6.3) reads "KTM → LHR". Domestic bookings have a
 * single outbound segment (no index), which this treats the same way.
 */
export function outboundRoute<S extends { direction: string; origin: string; destination: string; segmentIndex?: number | null; sliceIndex?: number | null }>(segs: S[]) {
  const out = segs.filter((s) => s.direction === 'OUTBOUND').sort((a, b) => (a.segmentIndex ?? 0) - (b.segmentIndex ?? 0));
  if (!out.length) return null;
  return { first: out[0], last: out[out.length - 1], origin: out[0].origin, destination: out[out.length - 1].destination, stops: out.length - 1 };
}

/**
 * The same in SQL, for a correlated subquery. `bookingId` is the outer booking id column written literally (for
 * example `bookings.id` or `bk.id`): Drizzle renders schema columns unqualified inside raw subqueries.
 */
export function outboundRouteSql(bookingId: string, separator = '–') {
  const seg = (col: 'origin' | 'destination', dir: 'asc' | 'desc') =>
    `(select s.${col} from booking_segments s where s.booking_id = ${bookingId} and s.direction = 'OUTBOUND' order by coalesce(s.segment_index, 0) ${dir} limit 1)`;
  return sql.raw(`(${seg('origin', 'asc')} || '${separator}' || ${seg('destination', 'desc')})`);
}

/** The first outbound flight's departure ("YYYY-MM-DD HH:MM", local), for ordering by travel date. */
export function outboundDepartureSql(bookingId: string) {
  return sql.raw(
    `(select s.departure_date::text || ' ' || coalesce(s.departure_time, '') from booking_segments s where s.booking_id = ${bookingId} and s.direction = 'OUTBOUND' order by coalesce(s.segment_index, 0) limit 1)`,
  );
}
