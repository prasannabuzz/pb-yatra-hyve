import { requestApiClient } from '../../core/locale';
import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, type SQL } from 'drizzle-orm';
import {
  bookingStage,
  statusLabel,
  type B2bBookingDetail,
  type B2bBookingListItem,
  type B2bMoney,
  type BookingStage,
  type BookingStatus,
  type ProductType,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { outboundRoute } from '../bookings/route-label';
import { AppError } from '../../core/errors';
import { getBookingByRef, toSummary, type BookingRow } from '../bookings/booking-view';
import { invoicesForBooking } from '../finance/invoices.service';
import { hotelLabels } from '../hotels/hotels.service';
import { tourLabels } from '../tours/tours.service';
import { insuranceLabels } from '../insurance/insurance.service';
import { rentalLabels } from '../rentals/rentals.service';
import { tripForBooking } from '../corporate/corporate-trips.service';

/**
 * YatraHyve Business booking engine (5.2). Searching, booking, paying and cancelling reuse the consumer
 * services with an agency owner (`{ channel: 'B2B', agencyId, agencyUserId }`), so prices come from the
 * B2B rules for that agency. This module adds what only agencies need: the catalogue, the booking list
 * with filters, and money views with the agency's commission.
 */

const round = (n: number) => Math.round(n * 100) / 100;

export function b2bMoney(b: Pick<BookingRow, 'totalAmount' | 'agencyCommissionTotal' | 'agencyMarkupTotal' | 'currency'>): B2bMoney {
  return {
    total: b.totalAmount,
    commission: b.agencyCommissionTotal,
    net: round(b.totalAmount - b.agencyCommissionTotal),
    currency: b.currency,
    agencyMarkup: b.agencyMarkupTotal,
    customerPrice: round(b.totalAmount + b.agencyMarkupTotal),
  };
}

/** The agency's own booking, or 404 (never reveals another agency's booking). */
const sandboxClientIds = async (agencyId: string) =>
  (await db().select({ id: schema.apiClients.id }).from(schema.apiClients).where(and(eq(schema.apiClients.agencyId, agencyId), eq(schema.apiClients.environment, 'SANDBOX')))).map((r) => r.id);

export async function agencyBooking(agencyId: string, reference: string): Promise<BookingRow> {
  const ref = reference.trim().toUpperCase();
  if (!/^(EY|YH)[A-Z0-9]{6}$/.test(ref)) throw new AppError('NOT_FOUND', 'Booking not found');
  const b = await getBookingByRef(ref).catch(() => null);
  if (!b || b.channel !== 'B2B' || b.agencyId !== agencyId) throw new AppError('NOT_FOUND', 'Booking not found');
  // 7.3: a sandbox key sees only bookings made with sandbox keys.
  if (requestApiClient()?.sandbox && !(b.apiClientId && (await sandboxClientIds(agencyId)).includes(b.apiClientId))) throw new AppError('NOT_FOUND', 'Booking not found');
  return b;
}

async function userNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const set = [...new Set(ids.filter((v): v is string => !!v))];
  if (!set.length) return new Map();
  const rows = await db().select({ id: schema.agencyUsers.id, name: schema.agencyUsers.fullName }).from(schema.agencyUsers).where(inArray(schema.agencyUsers.id, set));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function agencyBookingDetail(ctx: AppContext, b: BookingRow): Promise<B2bBookingDetail> {
  const names = await userNames([b.agencyUserId]);
  const invoices = await invoicesForBooking(b.id);
  const [reversed] = await db()
    .select({ id: schema.ledgerJournals.id })
    .from(schema.ledgerJournals)
    .where(eq(schema.ledgerJournals.idempotencyKey, `booking:${b.id}:commission-reversed`))
    .limit(1);
  const [saved] = b.agencyCustomerId
    ? await db()
        .select({ id: schema.agencyCustomers.id, fullName: schema.agencyCustomers.fullName })
        .from(schema.agencyCustomers)
        .where(and(eq(schema.agencyCustomers.id, b.agencyCustomerId), eq(schema.agencyCustomers.agencyId, b.agencyId!)))
    : [];
  return {
    booking: await toSummary(ctx, b, { revealEsim: true }),
    money: { ...b2bMoney(b), ...(reversed ? { commissionReversed: true } : {}) },
    bookedBy: { id: b.agencyUserId, name: b.agencyUserId ? (names.get(b.agencyUserId) ?? null) : null },
    agencyCustomer: saved ?? null,
    invoices: invoices.map((i) => ({ id: i.id, number: i.number, kind: i.kind, issuedAt: i.issuedAt, total: i.total })),
    trip: await tripForBooking(b.agencyId, b.id),
  };
}

/** Statuses in each list stage (the reverse of `bookingStage`). */
const STAGE_STATUSES: Record<BookingStage, BookingStatus[]> = {
  selected: ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING'],
  reserved: ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'],
  paid: ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'],
  ticketed: ['TICKETED', 'CANCELLATION_REQUESTED'],
  attention: ['TICKETING_FAILED', 'REFUND_PENDING'],
  closed: ['CANCELLED', 'EXPIRED', 'FAILED', 'REFUNDED'],
};

export interface AgencyBookingFilter {
  agencyId: string;
  stage?: BookingStage;
  product?: ProductType;
  /** Only bookings made by this agency user. */
  bookedBy?: string;
  /** Reference, PNR, customer name, email or phone. */
  q?: string;
  /** Only bookings for this saved agency customer (5.3). */
  customerId?: string;
  /** Booked on or after / before (exclusive) these instants. */
  from?: Date;
  to?: Date;
  page: number;
  pageSize: number;
}

export async function listAgencyBookings(f: AgencyBookingFilter) {
  const where: SQL[] = [eq(schema.bookings.channel, 'B2B'), eq(schema.bookings.agencyId, f.agencyId)];
  if (requestApiClient()?.sandbox) where.push(inArray(schema.bookings.apiClientId, [...(await sandboxClientIds(f.agencyId)), '00000000-0000-0000-0000-000000000000']));
  if (f.product) where.push(eq(schema.bookings.productType, f.product));
  if (f.bookedBy) where.push(eq(schema.bookings.agencyUserId, f.bookedBy));
  if (f.customerId) where.push(eq(schema.bookings.agencyCustomerId, f.customerId));
  if (f.from) where.push(gte(schema.bookings.createdAt, f.from));
  if (f.to) where.push(lt(schema.bookings.createdAt, f.to));
  if (f.q) {
    const term = f.q.trim();
    const like = `%${term.replace(/[%_\\]/g, '')}%`;
    where.push(
      or(
        eq(schema.bookings.reference, term.toUpperCase()),
        eq(schema.bookings.pnr, term.toUpperCase()),
        ilike(schema.bookings.contactName, like),
        ilike(schema.bookings.contactEmail, like),
        ilike(schema.bookings.contactPhone, like),
      )!,
    );
  }
  // The stage filter is applied last: the per-stage counts for the tabs use every other filter.
  const cond = and(...where, ...(f.stage ? [inArray(schema.bookings.status, STAGE_STATUSES[f.stage])] : []));
  const [{ total }] = await db().select({ total: count() }).from(schema.bookings).where(cond);
  const rows = await db()
    .select()
    .from(schema.bookings)
    .where(cond)
    .orderBy(desc(schema.bookings.createdAt), desc(schema.bookings.id))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);

  const byStatus = await db().select({ status: schema.bookings.status, n: count() }).from(schema.bookings).where(and(...where)).groupBy(schema.bookings.status);
  const stages = Object.fromEntries(Object.keys(STAGE_STATUSES).map((s) => [s, 0])) as Record<BookingStage, number>;
  for (const r of byStatus) stages[bookingStage(r.status as BookingStatus)] += r.n;

  const ids = rows.map((r) => r.id);
  const [segments, trips, passengers, names, esims, stays, tours, policies, rentals] = ids.length
    ? await Promise.all([
        db()
          .select({ bookingId: schema.bookingSegments.bookingId, origin: schema.bookingSegments.origin, destination: schema.bookingSegments.destination, date: schema.bookingSegments.departureDate, direction: schema.bookingSegments.direction, segmentIndex: schema.bookingSegments.segmentIndex })
          .from(schema.bookingSegments)
          .where(inArray(schema.bookingSegments.bookingId, ids)),
        db()
          .select({ bookingId: schema.bookingBusTrips.bookingId, origin: schema.bookingBusTrips.originName, destination: schema.bookingBusTrips.destinationName, date: schema.bookingBusTrips.departureDate })
          .from(schema.bookingBusTrips)
          .where(inArray(schema.bookingBusTrips.bookingId, ids)),
        db()
          .select({ bookingId: schema.bookingPassengers.bookingId, firstName: schema.bookingPassengers.firstName, lastName: schema.bookingPassengers.lastName })
          .from(schema.bookingPassengers)
          .where(inArray(schema.bookingPassengers.bookingId, ids))
          .orderBy(asc(schema.bookingPassengers.position)),
        userNames(rows.map((r) => r.agencyUserId)),
        db().select({ bookingId: schema.bookingEsims.bookingId, destination: schema.bookingEsims.destinationName }).from(schema.bookingEsims).where(inArray(schema.bookingEsims.bookingId, ids)),
        hotelLabels(ids),
        tourLabels(ids),
        insuranceLabels(ids),
        rentalLabels(ids),
      ])
    : [[], [], [], new Map<string, string>(), [], new Map<string, { label: string; checkIn: string }>(), new Map<string, { label: string; date: string }>(), new Map<string, { label: string; startDate: string }>(), new Map<string, { label: string; pickupDate: string }>()];
  const items: B2bBookingListItem[] = rows.map((b) => {
    const product = b.productType as ProductType;
    const status = b.status as BookingStatus;
    const out = outboundRoute(segments.filter((s) => s.bookingId === b.id));
    const trip = trips.find((t) => t.bookingId === b.id);
    const pax = passengers.filter((p) => p.bookingId === b.id);
    const esim = esims.find((e) => e.bookingId === b.id);
    const stay = stays.get(b.id);
    const tour = tours.get(b.id);
    const policy = policies.get(b.id);
    const rental = rentals.get(b.id);
    const route = rental ? rental.label : policy ? `Insurance · ${policy.label}` : tour ? tour.label : stay ? stay.label : esim ? `eSIM · ${esim.destination}` : trip ? `${trip.origin} → ${trip.destination}` : out ? `${out.origin} → ${out.destination}${b.tripType === 'ROUND_TRIP' ? ' (return)' : ''}` : '';
    return {
      reference: b.reference,
      productType: product,
      status,
      statusLabel: statusLabel(status, product),
      stage: bookingStage(status),
      pnr: b.pnr,
      route,
      travelDate: rental?.pickupDate ?? policy?.startDate ?? tour?.date ?? stay?.checkIn ?? trip?.date ?? out?.first.date ?? null,
      leadPassenger: pax[0] ? `${pax[0].firstName} ${pax[0].lastName}` : null,
      passengers: pax.length,
      customer: { name: b.contactName, email: b.contactEmail, phone: b.contactPhone },
      agencyCustomerId: b.agencyCustomerId,
      money: b2bMoney(b),
      bookedBy: { id: b.agencyUserId, name: b.agencyUserId ? (names.get(b.agencyUserId) ?? null) : null },
      holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
      createdAt: b.createdAt.toISOString(),
    };
  });
  return { items, total, page: f.page, pageSize: f.pageSize, stages };
}

/** The agency's users, for the "booked by" filter. */
export async function agencyBookers(agencyId: string) {
  return db()
    .select({ id: schema.agencyUsers.id, name: schema.agencyUsers.fullName })
    .from(schema.agencyUsers)
    .where(eq(schema.agencyUsers.agencyId, agencyId))
    .orderBy(asc(schema.agencyUsers.fullName));
}
