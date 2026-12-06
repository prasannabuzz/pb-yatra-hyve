import { storefrontBrand } from '../storefronts/storefront-brand';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { paymentMethodName, statusLabel, type BookingStatus, type BookingSummary, type Channel, type FareBreakdown, type PaymentStatus, type ProductType } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { loadBusDetails } from '../buses/bus.service';
import { loadEsimDetails } from '../esim/esim.service';
import { loadIntlDetails } from '../intl-flights/intl-flights.service';
import { loadHotelDetails } from '../hotels/hotels.service';
import { loadTourDetails } from '../tours/tours.service';
import { loadInsuranceDetails } from '../insurance/insurance.service';
import { loadRentalDetails } from '../rentals/rentals.service';
import { documentView } from './travel-documents';

export type BookingRow = typeof schema.bookings.$inferSelect;

export async function getBookingByRef(reference: string): Promise<BookingRow> {
  const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, reference.toUpperCase()));
  if (!b) throw new AppError('NOT_FOUND', 'Booking not found');
  return b;
}

export async function getBookingById(id: string): Promise<BookingRow> {
  const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.id, id));
  if (!b) throw new AppError('NOT_FOUND', 'Booking not found');
  return b;
}

export async function loadBookingParts(bookingId: string) {
  const [segments, passengers, tickets, payments, cancellations, refunds] = await Promise.all([
    db().select().from(schema.bookingSegments).where(eq(schema.bookingSegments.bookingId, bookingId)).orderBy(asc(schema.bookingSegments.direction)),
    db().select().from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, bookingId)).orderBy(asc(schema.bookingPassengers.position)),
    db().select().from(schema.tickets).where(eq(schema.tickets.bookingId, bookingId)),
    db().select().from(schema.payments).where(eq(schema.payments.bookingId, bookingId)).orderBy(desc(schema.payments.createdAt)),
    db().select().from(schema.cancellations).where(eq(schema.cancellations.bookingId, bookingId)).orderBy(desc(schema.cancellations.createdAt)),
    db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, bookingId)).orderBy(desc(schema.refunds.createdAt)),
  ]);
  // OUTBOUND before INBOUND
  segments.sort((a, b) => (a.direction === b.direction ? 0 : a.direction === 'OUTBOUND' ? -1 : 1));
  return { segments, passengers, tickets, payments, cancellations, refunds };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * What the agency's customer sees of an agency booking (5.4): the agency's customer price (its markup shown as part
 * of the service fee), and no YatraHyve payments, refunds or coupon (those are between the agency and YatraHyve).
 * Consumer bookings are returned as they are.
 */
export async function toCustomerSummary(ctx: AppContext, b: BookingRow): Promise<BookingSummary> {
  const s = await toSummary(ctx, b, { revealEsim: true });
  if (b.channel !== 'B2B' || !b.agencyId) return s;
  const [a] = await db()
    .select({ legalName: schema.agencies.legalName, tradeName: schema.agencies.tradeName, phone: schema.agencies.phone, email: schema.agencies.email })
    .from(schema.agencies)
    .where(eq(schema.agencies.id, b.agencyId));
  return {
    ...s,
    totalAmount: r2(b.totalAmount + b.agencyMarkupTotal),
    fareBreakdown: s.fareBreakdown.map(({ agencyMarkup, ...f }) => ({
      ...f,
      serviceFee: r2(f.serviceFee + (agencyMarkup ?? 0)),
      totalPerPax: r2(f.totalPerPax + (agencyMarkup ?? 0)),
    })),
    coupon: null,
    payments: [],
    refund: null,
    bookedThrough: a ? { name: a.tradeName || a.legalName, phone: a.phone, email: a.email } : null,
  };
}

/** Paying, changing or cancelling an agency booking is done through the agency, not on the public site. */
export async function refuseAgencyBooking(b: BookingRow): Promise<void> {
  if (b.channel !== 'B2B') return;
  const [a] = b.agencyId ? await db().select({ legalName: schema.agencies.legalName, tradeName: schema.agencies.tradeName }).from(schema.agencies).where(eq(schema.agencies.id, b.agencyId)) : [];
  const name = a ? a.tradeName || a.legalName : 'a travel agency';
  throw new AppError('FORBIDDEN', `This booking was made through ${name}. Please contact them to pay for, change or cancel it.`);
}

/**
 * The booking as the API shows it. `revealEsim`: include eSIM activation details and QR codes (the customer and the
 * agency see them; Operations sees ICCIDs only).
 */
export async function toSummary(ctx: AppContext, b: BookingRow, opts: { revealEsim?: boolean } = {}): Promise<BookingSummary> {
  const parts = await loadBookingParts(b.id);
  // Pending bank transfer: show the payer the instructions they were given (1.7).
  const bank = parts.payments.find((p) => p.gateway === 'bank_transfer' && p.status === 'PENDING');
  const bankInstructions = bank
    ? ((
        await db()
          .select({ payload: schema.paymentEvents.payload })
          .from(schema.paymentEvents)
          .where(and(eq(schema.paymentEvents.paymentId, bank.id), eq(schema.paymentEvents.type, 'INITIATED')))
          .limit(1)
      )[0]?.payload as { instructions?: string } | undefined)?.instructions ?? null
    : null;
  const status = b.status as BookingStatus;
  const [sent] = await db()
    .select({ id: schema.notifications.id })
    .from(schema.notifications)
    .where(and(eq(schema.notifications.bookingId, b.id), inArray(schema.notifications.template, ['TICKET_ISSUED', 'ESIM_DELIVERED', 'HOTEL_CONFIRMED', 'TOUR_CONFIRMED', 'POLICY_ISSUED', 'RENTAL_CONFIRMED']), eq(schema.notifications.status, 'SENT')))
    .limit(1);
  const provider = ctx.airlines.all().find((p) => p.code === b.provider);
  const product = b.productType as ProductType;
  const busSupplier = product === 'BUS' ? ctx.buses.all().find((p) => p.code === b.provider) : undefined;
  const bus = product === 'BUS' ? await loadBusDetails(b.id) : null;
  const esim = product === 'ESIM' ? await loadEsimDetails(b.id, { reveal: !!opts.revealEsim }) : null;
  const intlFlight = await loadIntlDetails(ctx, b);
  const hotel = await loadHotelDetails(b);
  const tour = await loadTourDetails(b);
  const insurance = await loadInsuranceDetails(b);
  const rental = await loadRentalDetails(b);
  const intlSupplier = intlFlight ? ctx.intlFlights.all().find((p) => p.code === b.provider) : undefined;
  const [agency] = b.agencyId
    ? await db().select({ code: schema.agencies.code, name: schema.agencies.legalName }).from(schema.agencies).where(eq(schema.agencies.id, b.agencyId))
    : [];
  // 7.6: a storefront booking carries the storefront's brand for the customer's pages and documents.
  const sf = b.storefrontId ? await storefrontBrand(b.storefrontId) : null;
  return {
    reference: b.reference,
    productType: product,
    channel: b.channel as BookingSummary['channel'],
    agency: agency ?? null,
    storefront: sf ? { name: sf.brand.name, color: sf.brand.color, email: sf.email, phone: sf.phone, website: sf.origin } : null,
    status,
    statusLabel: statusLabel(status, product),
    tripType: b.tripType as BookingSummary['tripType'],
    // PNR is shown, but stage/ticket status is driven by `status`, never by PNR presence.
    pnr: b.pnr,
    totalAmount: b.totalAmount,
    market: b.market,
    currency: b.currency,
    coupon: b.couponCode && b.couponDiscountTotal > 0 ? { code: b.couponCode, discount: b.couponDiscountTotal } : null,
    holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
    createdAt: b.createdAt.toISOString(),
    segments: parts.segments.map((s) => ({
      id: s.id,
      direction: s.direction as 'OUTBOUND' | 'INBOUND',
      airlineName: s.airlineName,
      flightNumber: s.flightNumber,
      origin: s.origin,
      destination: s.destination,
      departureDate: s.departureDate,
      departureTime: s.departureTime,
      arrivalTime: s.arrivalTime,
      fareClass: s.fareClass,
    })),
    passengers: parts.passengers.map((p) => ({
      id: p.id,
      paxType: p.paxType,
      title: p.title,
      firstName: p.firstName,
      lastName: p.lastName,
      gender: p.gender,
      nationality: p.nationality,
      document: documentView(p),
      tickets: bus
        ? // Bus: the confirmed seat is the ticket (no flight segment); segmentId is "bus".
          bus.seats
            .filter((x) => x.passengerId === p.id && x.status === 'CONFIRMED')
            .map((x) => ({ segmentId: 'bus', ticketNumber: x.ticketNumber, status: 'ISSUED' }))
        : parts.tickets
            .filter((t) => t.passengerId === p.id)
            .map((t) => ({ segmentId: t.segmentId, ticketNumber: t.ticketNumber, status: t.status })),
    })),
    contact: { name: b.contactName, email: b.contactEmail, phone: b.contactPhone },
    payments: parts.payments.map((p) => ({
      id: p.id,
      gateway: p.gateway,
      status: p.status as PaymentStatus,
      amount: p.amount,
      reference: p.merchantReference,
      createdAt: p.createdAt.toISOString(),
      verifiedAt: p.verifiedAt?.toISOString() ?? null,
      bankTransfer:
        bank && p.id === bank.id
          ? { instructions: bankInstructions ?? '', reference: p.merchantReference, amount: p.amount, reportedReference: p.depositReportedAt ? p.gatewayReference : null, reportedAt: p.depositReportedAt?.toISOString() ?? null }
          : null,
    })),
    fareBreakdown: b.fareBreakdown as FareBreakdown[],
    cancellation: parts.cancellations[0]
      ? { status: parts.cancellations[0].status, reason: parts.cancellations[0].reason, createdAt: parts.cancellations[0].createdAt.toISOString(), resolvedAt: parts.cancellations[0].resolvedAt?.toISOString() ?? null }
      : null,
    refund: parts.refunds[0]
      ? {
          status: parts.refunds[0].status,
          amount: parts.refunds[0].amount,
          createdAt: parts.refunds[0].createdAt.toISOString(),
          processedAt: parts.refunds[0].processedAt?.toISOString() ?? null,
          method: refundMethod(parts.refunds[0].paymentId, parts.payments),
        }
      : null,
    ticketEmailSent: Boolean(sent),
    bus,
    esim,
    hotel,
    tour,
    insurance,
    rental,
    intlFlight,
    capabilities: provider?.capabilities ??
      (intlSupplier && {
        roundTrip: true,
        infants: intlSupplier.capabilities.infants,
        holds: intlSupplier.capabilities.holds,
        fareRevalidation: 'native' as const,
        cancellation: intlSupplier.capabilities.cancellation,
        refund: intlSupplier.capabilities.cancellation,
        invoiceDownload: false,
        flightStatus: false,
        transactionLookup: intlSupplier.capabilities.orderLookup,
      }) ??
      (busSupplier && {
        roundTrip: false,
        infants: false,
        holds: busSupplier.capabilities.holds,
        fareRevalidation: 'none' as const,
        cancellation: busSupplier.capabilities.cancellation,
        refund: busSupplier.capabilities.cancellation,
        invoiceDownload: false,
        flightStatus: false,
        transactionLookup: busSupplier.capabilities.transactionLookup,
      }) ?? {
      roundTrip: false,
      infants: false,
      holds: false,
      fareRevalidation: 'none',
      cancellation: false,
      refund: false,
      invoiceDownload: false,
      flightStatus: false,
      transactionLookup: false,
    },
  };
}

/** Where a refund goes back to, by the payment it refunds (customer wording). */
function refundMethod(paymentId: string | null, payments: { id: string; gateway: string }[]): string | null {
  const p = paymentId ? payments.find((x) => x.id === paymentId) : undefined;
  return p ? paymentMethodName(p.gateway) : null;
}
