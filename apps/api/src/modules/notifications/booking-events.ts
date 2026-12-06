import { and, asc, eq, sql } from 'drizzle-orm';
import { BOARD_LABELS, INSURANCE_ZONE_LABELS, RENTAL_CATEGORY_LABELS, rentalPlace, type BoardType, type BookingStatus, type InsuranceZone, type RentalCategory } from '@yatrahyve/shared';
import { db, schema, type Db, type Tx } from '../../db/client';
import { env } from '../../config/env';
import { notify, siteLink, translatable } from './notification.service';

/** Customer-facing messages for booking and refund events. Called inside the transaction that made the change. */

const nprText = (n: number) => `NPR ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
/**
 * "2026-12-18 07:30 (Nepal time)" from an instant. Texts written here are translatable: they are put into the
 * language of the template actually sent (7.1), so an English fallback never carries Nepali words.
 */
export const nepalText = (d: Date) => {
  const t = new Date(d.getTime() + 345 * 60_000).toISOString();
  return translatable('{0} {1} (Nepal time)', t.slice(0, 10), t.slice(11, 16));
};

type RentalRow = typeof schema.bookingRentals.$inferSelect;
const placeName = (code: string) => rentalPlace(code)?.name ?? code;
/** "SUV or jeep with driver (Mahindra Scorpio or similar): Kathmandu airport → Pokhara, 2026-12-18 at 09:00, 3 passengers. Pickup: …" */
function rentalLine(r: RentalRow) {
  const what = `${RENTAL_CATEGORY_LABELS[r.category as RentalCategory] ?? r.category} with driver (${r.vehicle}), ${r.partnerName}`;
  const when = r.kind === 'HIRE' ? `${r.pickupDate} at ${r.pickupTime} to ${r.endDate} (${r.days} day${r.days === 1 ? '' : 's'})` : `${r.pickupDate} at ${r.pickupTime}`;
  return `${what}: ${placeName(r.pickup)} → ${placeName(r.dropoff)}, ${when}, ${r.passengers} passenger${r.passengers === 1 ? '' : 's'}. Pickup: ${r.pickupAddress}${r.flightNumber ? ` (flight ${r.flightNumber})` : ''}`;
}
/** The driver, once the rental company has named one. */
function driverText(r: RentalRow) {
  const who = [r.driverName, r.driverPhone].filter(Boolean).join(', ');
  if (r.vehicleNumber) return who ? translatable('{0}, vehicle {1}', who, r.vehicleNumber) : translatable('vehicle {0}', r.vehicleNumber);
  return who || translatable('Driver details will follow before pickup.');
}

async function bookingVars(tx: Tx | Db, bookingId: string) {
  const [b] = await tx.select().from(schema.bookings).where(eq(schema.bookings.id, bookingId));
  if (!b) return null;
  const segs = await tx
    .select()
    .from(schema.bookingSegments)
    .where(eq(schema.bookingSegments.bookingId, bookingId))
    .orderBy(asc(schema.bookingSegments.departureDate), asc(schema.bookingSegments.departureTime));
  const [bus] = await tx.select().from(schema.bookingBusTrips).where(eq(schema.bookingBusTrips.bookingId, bookingId));
  const [esim] = b.productType === 'ESIM' ? await tx.select().from(schema.bookingEsims).where(eq(schema.bookingEsims.bookingId, bookingId)) : [];
  const [tour] = b.productType === 'TOUR' ? await tx.select().from(schema.bookingTours).where(eq(schema.bookingTours.bookingId, bookingId)) : [];
  const [hotel] = b.productType === 'HOTEL' ? await tx.select().from(schema.bookingHotels).where(eq(schema.bookingHotels.bookingId, bookingId)) : [];
  const [policy] = b.productType === 'INSURANCE' ? await tx.select().from(schema.bookingInsurance).where(eq(schema.bookingInsurance.bookingId, bookingId)) : [];
  const [rental] = b.productType === 'RENTAL' ? await tx.select().from(schema.bookingRentals).where(eq(schema.bookingRentals.bookingId, bookingId)) : [];
  const insured = policy ? (await tx.select({ n: schema.bookingPassengers.id }).from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, bookingId))).length : 0;
  const busSeats = bus ? await tx.select({ n: schema.bookingBusSeats.seatNumber }).from(schema.bookingBusSeats).where(eq(schema.bookingBusSeats.bookingId, bookingId)) : [];
  const itinerary = [
    ...segs.map((s) => `${s.airlineName} ${s.flightNumber}: ${s.origin} → ${s.destination}, ${s.departureDate}${s.departureTime ? ` ${s.departureTime}` : ''}`),
    ...(bus
      ? [
          `${bus.operatorName} (${bus.busType}): ${bus.originName} → ${bus.destinationName}, ${bus.departureDate} ${bus.departureTime}, seat${busSeats.length === 1 ? '' : 's'} ${busSeats.map((x) => x.n).join(', ')}. Board at ${(bus.boardingPoint as { name: string; time: string }).name} (${(bus.boardingPoint as { time: string }).time}).`,
        ]
      : []),
    ...(esim ? [`${esim.packageTitle} (${esim.operatorName}), ${esim.quantity} eSIM${esim.quantity === 1 ? '' : 's'}`] : []),
    ...(tour
      ? [`${tour.title} (${tour.destination}): ${tour.departureDate} at ${tour.startTime}, ${tour.adults} adult${tour.adults === 1 ? '' : 's'}${tour.children ? `, ${tour.children} child${tour.children === 1 ? '' : 'ren'}` : ''}${tour.guide ? ', private guide' : ''}. Meet at: ${tour.meetingPoint}`]
      : []),
    ...(hotel
      ? [
          `${hotel.hotelName}, ${hotel.city}: ${hotel.checkIn} to ${hotel.checkOut} (${hotel.nights} night${hotel.nights === 1 ? '' : 's'}), ${hotel.roomName}, ${BOARD_LABELS[hotel.board as BoardType] ?? hotel.board}, ${(hotel.rooms as unknown[]).length} room${(hotel.rooms as unknown[]).length === 1 ? '' : 's'}`,
        ]
      : []),
    ...(policy
      ? [`${policy.planName} travel insurance (${policy.insurerName}): ${policy.startDate} to ${policy.endDate} (${policy.days} day${policy.days === 1 ? '' : 's'}), ${INSURANCE_ZONE_LABELS[policy.zone as InsuranceZone] ?? policy.zone}, ${insured} traveller${insured === 1 ? '' : 's'}`]
      : []),
    ...(rental ? [rentalLine(rental)] : []),
  ].join('\n');
  /** First departure, flight or bus (for travel reminders). */
  const departure = segs[0]
    ? { date: segs[0].departureDate, time: segs[0].departureTime }
    : bus
      ? { date: bus.departureDate, time: (bus.boardingPoint as { time: string }).time ?? bus.departureTime }
      : null;
  return {
    booking: b,
    segments: segs,
    departure,
    vars: {
      name: b.contactName,
      reference: b.reference,
      pnr: b.pnr ?? '',
      itinerary,
      // An agency booking's traveller sees the agency's customer price, its markup included (5.4). A storefront
      // booking's total already includes it (7.6).
      total: nprText(Math.round((b.totalAmount + (b.channel === 'B2B' ? b.agencyMarkupTotal : 0)) * 100) / 100),
      manageUrl: siteLink(`/manage?ref=${encodeURIComponent(b.reference)}`),
      ...(rental ? { driver: driverText(rental) } : {}),
    },
  };
}

/** eSIM (6.2): delivered, or every automatic delivery attempt failed. Payment needs no message: delivery follows at once. */
const esimEvent = (from: BookingStatus, to: BookingStatus) =>
  to === 'TICKETED' ? ('ESIM_DELIVERED' as const) : to === 'TICKETING_FAILED' && from === 'TICKET_ISSUANCE_PENDING' ? ('ESIM_DELIVERY_DELAYED' as const) : to === 'CANCELLED' && from !== 'PASSENGER_DETAILS_SUBMITTED' ? ('BOOKING_CANCELLED' as const) : null;

/** Hotels (6.4): confirmed (with the voucher), cancelled after payment. Payment needs no message: confirmation follows at once. */
const hotelEvent = (from: BookingStatus, to: BookingStatus) =>
  to === 'TICKETED' && from !== 'CANCELLATION_REQUESTED' ? ('HOTEL_CONFIRMED' as const) : to === 'CANCELLED' && from !== 'PASSENGER_DETAILS_SUBMITTED' && from !== 'PAYMENT_FAILED' ? ('BOOKING_CANCELLED' as const) : null;

/** Tours (6.5): held places get the usual "booking confirmed, pay now" message; then confirmed (with the voucher) or cancelled. */
const tourEvent = (from: BookingStatus, to: BookingStatus) =>
  to === 'RESERVED'
    ? ('BOOKING_CONFIRMED' as const)
    : to === 'TICKETED' && from !== 'CANCELLATION_REQUESTED'
      ? ('TOUR_CONFIRMED' as const)
      : to === 'CANCELLED' && !['PASSENGER_DETAILS_SUBMITTED', 'RESERVED', 'PAYMENT_FAILED'].includes(from)
        ? ('BOOKING_CANCELLED' as const)
        : null;

/** Insurance (6.6): the policy issued (with the schedule), cancelled after payment. Payment needs no message: issue follows at once. */
const insuranceEvent = (from: BookingStatus, to: BookingStatus) =>
  to === 'TICKETED' && from !== 'CANCELLATION_REQUESTED' ? ('POLICY_ISSUED' as const) : to === 'CANCELLED' && from !== 'PASSENGER_DETAILS_SUBMITTED' && from !== 'PAYMENT_FAILED' ? ('BOOKING_CANCELLED' as const) : null;

/** Rentals (6.7): confirmed (with the voucher), cancelled after payment. Payment needs no message: confirmation follows at once. */
const rentalEvent = (from: BookingStatus, to: BookingStatus) =>
  to === 'TICKETED' && from !== 'CANCELLATION_REQUESTED' ? ('RENTAL_CONFIRMED' as const) : to === 'CANCELLED' && from !== 'PASSENGER_DETAILS_SUBMITTED' && from !== 'PAYMENT_FAILED' ? ('BOOKING_CANCELLED' as const) : null;

/** Rentals (6.7): the driver and vehicle named (or changed) for a confirmed rental. One message per assignment. */
export async function notifyRentalDriver(tx: Tx, bookingId: string, assignedAt: Date) {
  const v = await bookingVars(tx, bookingId);
  if (!v) return;
  await notify(tx, {
    event: 'RENTAL_DRIVER_ASSIGNED',
    to: { email: v.booking.contactEmail, phone: v.booking.contactPhone },
    vars: v.vars,
    dedupeKey: `booking:${bookingId}:RENTAL_DRIVER_ASSIGNED:${assignedAt.getTime()}`,
    bookingId,
    agencyId: v.booking.agencyId,
    locale: v.booking.locale,
  });
}

/** Booking status changes that customers hear about. */
export async function notifyBookingStatus(tx: Tx, bookingId: string, from: BookingStatus, to: BookingStatus, productType?: string) {
  const product = productType ?? (await tx.select({ p: schema.bookings.productType }).from(schema.bookings).where(eq(schema.bookings.id, bookingId)))[0]?.p;
  const event = product === 'ESIM' ? esimEvent(from, to) : product === 'HOTEL' ? hotelEvent(from, to) : product === 'TOUR' ? tourEvent(from, to) : product === 'INSURANCE' ? insuranceEvent(from, to) : product === 'RENTAL' ? rentalEvent(from, to) : to === 'RESERVED'
      ? ('BOOKING_CONFIRMED' as const)
      : to === 'PAYMENT_SUCCESS'
        ? ('PAYMENT_CONFIRMED' as const)
        : to === 'TICKETED'
          ? ('TICKET_ISSUED' as const)
          : to === 'CANCELLED' && from !== 'PASSENGER_DETAILS_SUBMITTED'
            ? ('BOOKING_CANCELLED' as const)
            : null;
  if (!event) return;
  const v = await bookingVars(tx, bookingId);
  if (!v) return;
  const extra =
    event === 'BOOKING_CONFIRMED'
      ? { payBy: v.booking.holdExpiresAt ? nepalText(v.booking.holdExpiresAt) : translatable('as soon as possible') }
      : event === 'ESIM_DELIVERY_DELAYED'
        ? { refundHours: String(env().ESIM_AUTO_REFUND_HOURS) }
        : {};
  // A booking re-reserved after a fare change gets a fresh "seats held" message; the others go once.
  const key = event === 'BOOKING_CONFIRMED' ? `booking:${bookingId}:${event}:${v.booking.holdExpiresAt?.getTime() ?? 0}` : `booking:${bookingId}:${event}`;
  await notify(tx, {
    event,
    to: { email: v.booking.contactEmail, phone: v.booking.contactPhone },
    vars: { ...v.vars, ...extra },
    dedupeKey: key,
    bookingId,
    agencyId: v.booking.agencyId,
    locale: v.booking.locale,
  });
}

/** A refund was approved (queued for payout) or paid out. */
export async function notifyRefund(tx: Tx | Db, refundId: string, stage: 'approved' | 'paid') {
  const [r] = await tx.select().from(schema.refunds).where(eq(schema.refunds.id, refundId));
  if (!r) return;
  const v = await bookingVars(tx, r.bookingId);
  if (!v) return;
  // An agency booking is refunded to the agency's wallet, not to the traveller: the agency settles with them (5.4).
  if (v.booking.channel === 'B2B') return;
  await notify(tx, {
    event: 'REFUND_UPDATE',
    to: { email: v.booking.contactEmail, phone: v.booking.contactPhone },
    vars: {
      ...v.vars,
      refundAmount: nprText(r.amount),
      refundStatus: stage === 'approved' ? translatable('approved') : translatable('paid'),
      refundDetail:
        stage === 'approved'
          ? translatable('We’ll pay it back to your original payment method. Most refunds arrive within 7 working days.')
          : r.gatewayReference
            ? translatable('It has been sent to your original payment method (reference {0}). Your bank or wallet may take a few days to show it.', r.gatewayReference)
            : translatable('It has been sent to your original payment method. Your bank or wallet may take a few days to show it.'),
    },
    dedupeKey: `refund:${refundId}:${stage}`,
    bookingId: r.bookingId,
    agencyId: v.booking.agencyId,
    locale: v.booking.locale,
  });
}

/**
 * Travel reminders: ticketed bookings whose first departure is 18–30 hours away. Run hourly; the dedupe key
 * means each booking is reminded once. Departure times are Nepal local times.
 */
export async function queueTravelReminders(now = new Date()) {
  const from = new Date(now.getTime() + 18 * 3600_000);
  const to = new Date(now.getTime() + 30 * 3600_000);
  const day = (d: Date) => new Date(d.getTime() + 345 * 60_000).toISOString().slice(0, 10);
  const candidates = await db()
    .select({ id: schema.bookings.id })
    .from(schema.bookings)
    .where(
      and(
        eq(schema.bookings.status, 'TICKETED'),
        sql`(exists (select 1 from booking_segments s where s.booking_id = bookings.id and s.departure_date between ${day(from)} and ${day(to)}) or exists (select 1 from booking_bus_trips t where t.booking_id = bookings.id and t.departure_date between ${day(from)} and ${day(to)}))`,
        sql`not exists (select 1 from notification_outbox o where o.booking_id = bookings.id and o.event = 'TRAVEL_REMINDER')`,
      ),
    )
    .limit(500);
  let queued = 0;
  for (const { id } of candidates) {
    const v = await bookingVars(db(), id);
    const first = v?.departure;
    if (!v || !first) continue;
    const departs = new Date(`${first.date}T${first.time ?? '06:00'}:00+05:45`);
    if (departs < from || departs > to) continue;
    const ids = await db().transaction((tx) =>
      notify(tx, {
        event: 'TRAVEL_REMINDER',
        to: { email: v.booking.contactEmail, phone: v.booking.contactPhone },
        vars: { ...v.vars, departure: nepalText(departs) },
        dedupeKey: `booking:${id}:TRAVEL_REMINDER`,
        bookingId: id,
        agencyId: v.booking.agencyId,
        locale: v.booking.locale,
      }),
    );
    queued += ids.length ? 1 : 0;
  }
  return { checked: candidates.length, queued };
}

