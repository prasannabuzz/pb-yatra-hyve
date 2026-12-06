import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { B2B_BOOKING_FILTER_STAGES, MAX_ESIMS_PER_BOOKING, PRODUCT_TYPES, type Permission } from '@yatrahyve/shared';
import { requestApiClient } from '../core/locale';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import type { BookingOwner } from '../modules/bookings/orchestrator';
import { createBooking, priceFlightSelection, reserveBooking } from '../modules/bookings/booking.service';
import { cancelAnyBooking, quoteCancellation } from '../modules/bookings/cancellation';
import { getBookingByRef, toCustomerSummary, toSummary } from '../modules/bookings/booking-view';
import { listAirports } from '../modules/airports/airports.service';
import { searchFlights } from '../modules/search/search.service';
import { createBusBooking, getSeatLayout, listBusCities, priceBusSelection, searchBuses } from '../modules/buses/bus.service';
import { initiatePayment, payFromWallet, verifyLatestForBooking } from '../modules/payments/payment.service';
import { methodsForBooking } from '../modules/payments/payment-methods.service';
import { renderTravelDocument } from '../modules/tickets/documents';
import { getInvoice } from '../modules/finance/invoices.service';
import { renderInvoicePdf } from '../modules/finance/invoice-pdf';
import { afterCustomerBooking, resolveBookingCustomer } from '../modules/b2b/agency-customers.service';
import { agencyBookers, agencyBooking, agencyBookingDetail, b2bMoney, listAgencyBookings } from '../modules/b2b/b2b-bookings.service';
import { createBookingSchema, flightSearchSchema } from './public.routes';
import { busBookingSchema, busSearchSchema } from './bus.routes';
import { esimBookingSchema, esimSearchSchema } from './esim.routes';
import { createEsimBooking, getEsimPackage, listEsimDestinations, priceEsimSelection, searchEsimPackages } from '../modules/esim/esim.service';
import { checkIntlOffer, createIntlBooking, intlBookingSchema, intlPlaces, intlSearchSchema, reserveIntlBooking, searchIntlFlights } from '../modules/intl-flights/intl-flights.service';
import { catalog, requireOffering } from '../modules/products/products.service';
import { checkRentalOffer, createRentalBooking, rentalBookingSchema, rentalOffer, rentalPlaces, rentalSearchSchema, searchRentals } from '../modules/rentals/rentals.service';
import { distributorOverview, rentalFeed, rentalFeedSchema, tourFeed, tourFeedSchema } from '../modules/distribution/feed.service';
import { createTourBooking, listTours, quoteTour, tourBookingSchema, tourBySlug, tourListSchema, tourQuoteSchema } from '../modules/tours/tours.service';
import {
  createInsuranceBooking,
  insuranceBookingSchema,
  insuranceCountries,
  insuranceOffer,
  insurancePriceSchema,
  insuranceQuoteSchema,
  insuranceTripPrefill,
  priceInsurance,
  quoteInsurance,
} from '../modules/insurance/insurance.service';
import { checkHotelRate, createHotelBooking, hotelBookingSchema, hotelDestinations, hotelRates, hotelSearchSchema, searchHotels } from '../modules/hotels/hotels.service';
import { assertTripPayable, checkTrip, recordTrip, type CheckedTrip } from '../modules/corporate/corporate-trips.service';

declare module 'express-serve-static-core' {
  interface Request {
    /** 7.7: the trip sent with a company booking, taken off the body before the booking schema. */
    corporateTrip?: unknown;
  }
}

/**
 * YatraHyve Business booking engine (5.2), mounted under /api/b2b. Approved agencies only (`requireAgency`).
 * Every call works on the signed-in user's own agency: prices use the B2B rules for that agency, bookings
 * are owned by it (and record which of its users made them), and another agency's booking is a 404.
 * The passengers and contact are the agency's customer's.
 */
const idempotencyKey = (req: Request) => {
  const key = req.get('idempotency-key');
  if (!key || !/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new AppError('VALIDATION_ERROR', 'Idempotency-Key header is required');
  return key;
};

const owner = (req: Request, agencyCustomerId?: string | null): Extract<BookingOwner, { channel: 'B2B' }> => ({
  channel: 'B2B',
  agencyId: req.agencyUser!.agency.id,
  agencyUserId: req.agencyUser!.id,
  agencyCustomerId: agencyCustomerId ?? null,
});
const actor = (req: Request) => ({ type: 'agency' as const, id: req.agencyUser!.id });
const sale = (req: Request) => ({ channel: 'B2B' as const, agencyId: req.agencyUser!.agency.id });

/**
 * Agencies book for their customers (5.3): optionally a saved customer (`customerId`), or save the contact as a new
 * one (`saveCustomer`), and save the passengers as that customer's travellers (`saveTravellers`). No consumer coupons.
 */
const agencyCustomerFields = {
  customerId: z.string().uuid().nullish(),
  saveCustomer: z.boolean().optional(),
  saveTravellers: z.boolean().optional(),
};
const flightBooking = createBookingSchema.omit({ saveTravellers: true, couponCode: true }).extend(agencyCustomerFields).strict();
const busBooking = busBookingSchema.omit({ saveTravellers: true, couponCode: true }).extend(agencyCustomerFields).strict();
/** eSIM (6.2): no travellers, so a saved customer is only the contact. */
const esimBooking = esimBookingSchema.omit({ couponCode: true }).extend({ customerId: agencyCustomerFields.customerId, saveCustomer: agencyCustomerFields.saveCustomer }).strict();

/** International flights (6.3): travellers with passports; no consumer coupons. */
const intlBooking = intlBookingSchema.omit({ couponCode: true }).extend(agencyCustomerFields).strict();

/** Hotels (6.4): lead guests per room; a saved customer is the contact. No consumer coupons. */
const hotelBooking = hotelBookingSchema.omit({ couponCode: true }).extend({ customerId: agencyCustomerFields.customerId, saveCustomer: agencyCustomerFields.saveCustomer }).strict();

/** Tours (6.5): travellers by name (children with their age); a saved customer is the contact. No consumer coupons. */
const tourBooking = tourBookingSchema.omit({ couponCode: true }).extend({ customerId: agencyCustomerFields.customerId, saveCustomer: agencyCustomerFields.saveCustomer }).strict();

/** Insurance (6.6): travellers with dates of birth (and passports abroad); a saved customer is the contact. No consumer coupons. */
const insuranceBooking = insuranceBookingSchema.omit({ couponCode: true }).extend({ customerId: agencyCustomerFields.customerId, saveCustomer: agencyCustomerFields.saveCustomer }).strict();

/** Rentals (6.7): the lead passenger and pickup details; a saved customer is the contact. No consumer coupons. */
const rentalBooking = rentalBookingSchema.omit({ couponCode: true }).extend({ customerId: agencyCustomerFields.customerId, saveCustomer: agencyCustomerFields.saveCustomer }).strict();

/** Choosing or saving a customer needs `b2b.customer.manage`; booking without one doesn't. */
async function bookingCustomer(req: Request, body: { customerId?: string | null; saveCustomer?: boolean; contact: { name: string; email: string; phone: string } }) {
  if (!body.customerId && !body.saveCustomer) return null;
  if (!req.agencyUser!.permissions.has('b2b.customer.manage')) throw new AppError('FORBIDDEN', 'You do not have permission to use saved customers');
  return resolveBookingCustomer(req.agencyUser!.agency.id, req.agencyUser!.id, body);
}

/** The trip sent with a booking: required for a company (checked before booking), refused for a travel agency. */
const tripBody = z
  .object({
    employeeIds: z.array(z.string().uuid()).min(1).max(20),
    costCentreId: z.string().uuid().nullish(),
    purpose: z.string().trim().max(120).nullish(),
    reason: z.string().trim().max(500).nullish(),
  })
  .strict();

async function corporateTripFor(req: Request): Promise<CheckedTrip | null> {
  const company = req.agencyUser!.agency.accountType === 'CORPORATE';
  if (!company) {
    if (req.corporateTrip !== undefined) throw new AppError('VALIDATION_ERROR', 'A trip is only for company accounts', { field: 'trip' });
    return null;
  }
  const input = req.corporateTrip === undefined ? undefined : parse(tripBody, req.corporateTrip);
  return checkTrip(req.agencyUser!.agency.id, input);
}

async function afterCorporateBooking(req: Request, bookingId: string, trip: CheckedTrip | null) {
  if (trip) await recordTrip(req.ctx, req.agencyUser!.agency.id, bookingId, req.agencyUser!.id, trip);
}

/** The request bodies, for the public API's OpenAPI document (7.3). */
export const BOOKING_BODIES = { flightBooking, busBooking, esimBooking, intlBooking, hotelBooking, tourBooking, insuranceBooking, rentalBooking };

/** Bus passengers give an age, not a date of birth. */
const busPassengers = (ps: { title: string; firstName: string; lastName: string; gender: 'MALE' | 'FEMALE'; nationality: string }[]) =>
  ps.map(({ title, firstName, lastName, gender, nationality }) => ({ title, firstName, lastName, gender, nationality }));

const listQuery = z.object({
  stage: z.enum(B2B_BOOKING_FILTER_STAGES).optional(),
  product: z.enum(PRODUCT_TYPES).optional(),
  bookedBy: z.union([z.literal('me'), z.string().uuid()]).optional(),
  q: z.string().trim().max(80).optional(),
  customer: z.string().uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Nepal-time calendar day → the UTC instant it starts. */
const nepalDayStart = (d: string) => new Date(new Date(`${d}T00:00:00Z`).getTime() - 5.75 * 3600_000);

/** What a route needs: the portal checks the user's permission, the public API (7.3) its client's scope as well. */
export type BookingNeed = 'catalog' | 'search' | 'book' | 'pay' | 'read' | 'cancel';
export const NEED_PERMISSION: Record<BookingNeed, Permission | null> = {
  catalog: null,
  search: 'b2b.booking.create',
  book: 'b2b.booking.create',
  pay: 'b2b.booking.create',
  read: 'b2b.booking.view',
  cancel: 'b2b.booking.cancel',
};

export interface BookingRouteOptions {
  guard: (need: BookingNeed) => RequestHandler;
  searchLimiter: RequestHandler;
  bookingLimiter: RequestHandler;
}

const portalOptions = (): BookingRouteOptions => ({
  guard: (need) => (NEED_PERMISSION[need] ? requireAgency(NEED_PERMISSION[need]) : requireAgency()),
  searchLimiter: limiter(60_000, 30),
  bookingLimiter: limiter(60_000, 20),
});

/**
 * The booking engine's routes. The Business portal mounts them under /api/b2b (signed-in agency users); the
 * public API mounts the same routes under /api/v1 with an API key (7.3), so both channels share one contract.
 */
export function b2bBookingRoutes(opts: BookingRouteOptions = portalOptions()): Router {
  const r = Router();
  const { searchLimiter, bookingLimiter } = opts;
  const g = opts.guard;
  // 7.7: a company booking carries its trip (employees, cost centre, purpose, reason). It is taken off the body here
  // so each product's strict booking schema stays as it is.
  r.use((req, _res, next) => {
    if (req.method === 'POST' && /^\/[a-z-]+\/bookings$/.test(req.path) && req.body && typeof req.body === 'object' && 'trip' in req.body) {
      const { trip, ...rest } = req.body as Record<string, unknown>;
      req.body = rest;
      req.corporateTrip = trip;
    }
    next();
  });

  r.get(
    '/catalog',
    g('catalog'),
    asyncHandler(async (req, res) => {
      res.json({ products: await catalog(req.ctx, 'B2B') });
    }),
  );

  // ---------------- flights
  r.get(
    '/airports',
    g('search'),
    asyncHandler(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 40) : undefined;
      res.json({ airports: await listAirports(req.ctx, q) });
    }),
  );
  r.post(
    '/flights/search',
    g('search'),
    requireOffering('FLIGHT_DOMESTIC', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      const q = parse(flightSearchSchema, req.body);
      res.json(await searchFlights(req.ctx, { ...q, returnDate: q.tripType === 'ROUND_TRIP' ? q.returnDate : null }, null, sale(req)));
    }),
  );
  /** The agency's price for a chosen flight (or pair): total, commission and net, from the same rules booking uses. */
  r.post(
    '/flights/quote',
    g('search'),
    requireOffering('FLIGHT_DOMESTIC', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ outboundOfferId: z.string().uuid(), inboundOfferId: z.string().uuid().nullish() }), req.body);
      const { priced, currency } = await priceFlightSelection(req.ctx, body, owner(req));
      res.json({ quote: quoteView(priced, currency), breakdown: priced.breakdown });
    }),
  );
  r.post(
    '/flights/bookings',
    g('book'),
    requireOffering('FLIGHT_DOMESTIC', 'B2B'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const key = idempotencyKey(req);
      const { customerId, saveCustomer, saveTravellers, ...body } = parse(flightBooking, req.body);
      const trip = await corporateTripFor(req);
      const customer = await bookingCustomer(req, { customerId, saveCustomer, contact: body.contact });
      const booking = await createBooking(req.ctx, { ...body, idempotencyKey: key, owner: owner(req, customer?.id) }, actor(req));
      await afterCorporateBooking(req, booking.id, trip);
      if (customer) await afterCustomerBooking(req.agencyUser!.agency.id, customer.id, body.passengers, !!saveTravellers);
      let reservationError: AppError | null = null;
      if (booking.status === 'PASSENGER_DETAILS_SUBMITTED') {
        try {
          await reserveBooking(req.ctx, booking.id, actor(req));
        } catch (e) {
          if (e instanceof AppError) reservationError = e;
          else throw e;
        }
      }
      await audit(req, 'b2b.booking.create', { type: 'booking', id: booking.id }, { product: 'FLIGHT', passengers: body.passengers.length, customerId: customer?.id ?? null });
      const fresh = await getBookingByRef(booking.reference);
      res.status(201).json({
        ...(await agencyBookingDetail(req.ctx, fresh)),
        reservationError: reservationError ? { code: reservationError.code, message: reservationError.message, details: reservationError.details } : null,
      });
    }),
  );

  // ---------------- buses
  r.get(
    '/bus/cities',
    g('search'),
    asyncHandler(async (req, res) => {
      res.json({ cities: await listBusCities(req.ctx) });
    }),
  );
  r.get(
    '/bus/search',
    g('search'),
    requireOffering('BUS', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await searchBuses(req.ctx, parse(busSearchSchema, req.query), sale(req)));
    }),
  );
  r.get(
    '/bus/trips/:tripId/seats',
    g('search'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await getSeatLayout(req.ctx, String(req.params.tripId), owner(req)));
    }),
  );
  r.post(
    '/bus/quote',
    g('search'),
    requireOffering('BUS', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ tripId: z.string().uuid(), seatNumbers: z.array(z.string().trim().min(1).max(8)).min(1).max(10) }), req.body);
      const { priced, currency } = await priceBusSelection(req.ctx, body, owner(req));
      res.json({ quote: quoteView(priced, currency) });
    }),
  );
  r.post(
    '/bus/bookings',
    g('book'),
    requireOffering('BUS', 'B2B'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const key = idempotencyKey(req);
      const { customerId, saveCustomer, saveTravellers, ...body } = parse(busBooking, req.body);
      const trip = await corporateTripFor(req);
      const customer = await bookingCustomer(req, { customerId, saveCustomer, contact: body.contact });
      const booking = await createBusBooking(req.ctx, { ...body, idempotencyKey: key, owner: owner(req, customer?.id) }, actor(req));
      await afterCorporateBooking(req, booking.id, trip);
      if (customer) await afterCustomerBooking(req.agencyUser!.agency.id, customer.id, busPassengers(body.passengers), !!saveTravellers);
      await audit(req, 'b2b.booking.create', { type: 'booking', id: booking.id }, { product: 'BUS', seats: body.passengers.length, customerId: customer?.id ?? null });
      res.status(201).json({ ...(await agencyBookingDetail(req.ctx, await getBookingByRef(booking.reference))), reservationError: null });
    }),
  );

  // ---------------- eSIM (6.2)
  r.get(
    '/esim/destinations',
    g('search'),
    requireOffering('ESIM', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json({ destinations: await listEsimDestinations(req.ctx, sale(req)) });
    }),
  );
  r.get(
    '/esim/packages',
    g('search'),
    requireOffering('ESIM', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await searchEsimPackages(req.ctx, parse(esimSearchSchema, req.query).destination, sale(req)));
    }),
  );
  r.get(
    '/esim/packages/:id',
    g('search'),
    requireOffering('ESIM', 'B2B'),
    asyncHandler(async (req, res) => {
      res.json({ package: await getEsimPackage(req.ctx, String(req.params.id), sale(req)) });
    }),
  );
  r.post(
    '/esim/quote',
    g('search'),
    requireOffering('ESIM', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ packageId: z.string().uuid(), quantity: z.coerce.number().int().min(1).max(MAX_ESIMS_PER_BOOKING) }), req.body);
      const { priced, currency } = await priceEsimSelection(req.ctx, body, owner(req));
      res.json({ quote: quoteView(priced, currency) });
    }),
  );
  r.post(
    '/esim/bookings',
    g('book'),
    requireOffering('ESIM', 'B2B'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const key = idempotencyKey(req);
      const { customerId, saveCustomer, ...body } = parse(esimBooking, req.body);
      const trip = await corporateTripFor(req);
      const customer = await bookingCustomer(req, { customerId, saveCustomer, contact: body.contact });
      const booking = await createEsimBooking(req.ctx, { ...body, idempotencyKey: key, owner: owner(req, customer?.id) }, actor(req));
      await afterCorporateBooking(req, booking.id, trip);
      if (customer) await afterCustomerBooking(req.agencyUser!.agency.id, customer.id, [], false);
      await audit(req, 'b2b.booking.create', { type: 'booking', id: booking.id }, { product: 'ESIM', quantity: body.quantity, customerId: customer?.id ?? null });
      res.status(201).json({ ...(await agencyBookingDetail(req.ctx, await getBookingByRef(booking.reference))), reservationError: null });
    }),
  );

  // ---------------- international flights (6.3)
  r.get(
    '/intl-flights/places',
    g('search'),
    requireOffering('FLIGHT_INTERNATIONAL', 'B2B'),
    asyncHandler(async (req, res) => {
      res.json({ airports: await intlPlaces(req.ctx) });
    }),
  );
  r.post(
    '/intl-flights/search',
    g('search'),
    requireOffering('FLIGHT_INTERNATIONAL', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await searchIntlFlights(req.ctx, parse(intlSearchSchema, req.body), sale(req)));
    }),
  );
  /** The price check before booking; the offer comes back with the agency's commission and markup. */
  r.post(
    '/intl-flights/offers/:id/price',
    g('search'),
    requireOffering('FLIGHT_INTERNATIONAL', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await checkIntlOffer(req.ctx, String(req.params.id), sale(req)));
    }),
  );
  r.post(
    '/intl-flights/bookings',
    g('book'),
    requireOffering('FLIGHT_INTERNATIONAL', 'B2B'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const key = idempotencyKey(req);
      const { customerId, saveCustomer, saveTravellers, ...body } = parse(intlBooking, req.body);
      const trip = await corporateTripFor(req);
      const customer = await bookingCustomer(req, { customerId, saveCustomer, contact: body.contact });
      const booking = await createIntlBooking(req.ctx, { ...body, idempotencyKey: key, owner: owner(req, customer?.id) }, actor(req));
      await afterCorporateBooking(req, booking.id, trip);
      if (customer) await afterCustomerBooking(req.agencyUser!.agency.id, customer.id, body.passengers, !!saveTravellers);
      let reservationError: AppError | null = null;
      if (booking.status === 'PASSENGER_DETAILS_SUBMITTED') {
        try {
          await reserveIntlBooking(req.ctx, booking.id, actor(req));
        } catch (e) {
          if (e instanceof AppError) reservationError = e;
          else throw e;
        }
      }
      await audit(req, 'b2b.booking.create', { type: 'booking', id: booking.id }, { product: 'FLIGHT', international: true, passengers: body.passengers.length, customerId: customer?.id ?? null });
      res.status(201).json({
        ...(await agencyBookingDetail(req.ctx, await getBookingByRef(booking.reference))),
        reservationError: reservationError ? { code: reservationError.code, message: reservationError.message, details: reservationError.details } : null,
      });
    }),
  );

  // ---------------- hotels (6.4)
  r.get(
    '/hotels/destinations',
    g('search'),
    requireOffering('HOTEL', 'B2B'),
    asyncHandler(async (req, res) => {
      res.json({ destinations: await hotelDestinations(req.ctx) });
    }),
  );
  r.post(
    '/hotels/search',
    g('search'),
    requireOffering('HOTEL', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await searchHotels(req.ctx, parse(hotelSearchSchema, req.body), sale(req)));
    }),
  );
  r.post(
    '/hotels/:hotelId/rates',
    g('search'),
    requireOffering('HOTEL', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await hotelRates(req.ctx, String(req.params.hotelId), parse(hotelSearchSchema, req.body), sale(req)));
    }),
  );
  /** The rate check before booking; the rate comes back with the agency's commission and markup. */
  r.post(
    '/hotels/rates/:id/check',
    g('search'),
    requireOffering('HOTEL', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await checkHotelRate(req.ctx, String(req.params.id), sale(req)));
    }),
  );
  r.post(
    '/hotels/bookings',
    g('book'),
    requireOffering('HOTEL', 'B2B'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const key = idempotencyKey(req);
      const { customerId, saveCustomer, ...body } = parse(hotelBooking, req.body);
      const trip = await corporateTripFor(req);
      const customer = await bookingCustomer(req, { customerId, saveCustomer, contact: body.contact });
      const booking = await createHotelBooking(req.ctx, { ...body, idempotencyKey: key, owner: owner(req, customer?.id) }, actor(req));
      await afterCorporateBooking(req, booking.id, trip);
      if (customer) await afterCustomerBooking(req.agencyUser!.agency.id, customer.id, [], false);
      await audit(req, 'b2b.booking.create', { type: 'booking', id: booking.id }, { product: 'HOTEL', rooms: body.rooms.length, customerId: customer?.id ?? null });
      res.status(201).json({ ...(await agencyBookingDetail(req.ctx, await getBookingByRef(booking.reference))), reservationError: null });
    }),
  );

  // ---------------- tours and activities (6.5)
  r.get(
    '/tours',
    g('search'),
    requireOffering('TOUR', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await listTours(req.ctx, parse(tourListSchema, req.query), sale(req)));
    }),
  );
  r.get(
    '/tours/:slug',
    g('search'),
    requireOffering('TOUR', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json({ tour: await tourBySlug(req.ctx, String(req.params.slug), sale(req)) });
    }),
  );
  /** A party's price with the agency's commission and markup. */
  r.post(
    '/tours/quote',
    g('search'),
    requireOffering('TOUR', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json({ quote: await quoteTour(req.ctx, parse(tourQuoteSchema, req.body), sale(req)) });
    }),
  );
  r.post(
    '/tours/bookings',
    g('book'),
    requireOffering('TOUR', 'B2B'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const key = idempotencyKey(req);
      const { customerId, saveCustomer, ...body } = parse(tourBooking, req.body);
      const trip = await corporateTripFor(req);
      const customer = await bookingCustomer(req, { customerId, saveCustomer, contact: body.contact });
      const booking = await createTourBooking(req.ctx, { ...body, idempotencyKey: key, owner: owner(req, customer?.id) }, actor(req));
      await afterCorporateBooking(req, booking.id, trip);
      if (customer) await afterCustomerBooking(req.agencyUser!.agency.id, customer.id, [], false);
      await audit(req, 'b2b.booking.create', { type: 'booking', id: booking.id }, { product: 'TOUR', travellers: body.travellers.length, customerId: customer?.id ?? null });
      res.status(201).json({ ...(await agencyBookingDetail(req.ctx, await getBookingByRef(booking.reference))), reservationError: null });
    }),
  );

  // ---------------- travel insurance (6.6)
  const insurance = requireOffering('INSURANCE', 'B2B');
  r.get(
    '/insurance/countries',
    g('search'),
    insurance,
    asyncHandler(async (_req, res) => {
      res.json({ countries: insuranceCountries() });
    }),
  );
  r.post(
    '/insurance/quote',
    g('search'),
    insurance,
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await quoteInsurance(req.ctx, parse(insuranceQuoteSchema, req.body), sale(req)));
    }),
  );
  r.get(
    '/insurance/offers/:id',
    g('search'),
    insurance,
    asyncHandler(async (req, res) => {
      res.json(await insuranceOffer(String(req.params.id), sale(req)));
    }),
  );
  /** A plan's price with options, with the agency's commission. */
  r.post(
    '/insurance/offers/:id/price',
    g('search'),
    insurance,
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json({ price: await priceInsurance(String(req.params.id), parse(insurancePriceSchema, req.body).options, sale(req)) });
    }),
  );
  /** The trip to insure from one of the agency's flight or tour bookings. */
  r.get(
    '/insurance/trip/:ref',
    g('book'),
    insurance,
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      res.json({ trip: await insuranceTripPrefill(req.ctx, b) });
    }),
  );
  r.post(
    '/insurance/bookings',
    g('book'),
    insurance,
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const key = idempotencyKey(req);
      const { customerId, saveCustomer, linkedReference, declaration: _d, ...body } = parse(insuranceBooking, req.body);
      const trip = await corporateTripFor(req);
      const linkedBooking = linkedReference ? await agencyBooking(req.agencyUser!.agency.id, linkedReference) : null;
      const customer = await bookingCustomer(req, { customerId, saveCustomer, contact: body.contact });
      const booking = await createInsuranceBooking(req.ctx, { ...body, linkedBooking, idempotencyKey: key, owner: owner(req, customer?.id) }, actor(req));
      await afterCorporateBooking(req, booking.id, trip);
      if (customer) await afterCustomerBooking(req.agencyUser!.agency.id, customer.id, [], false);
      await audit(req, 'b2b.booking.create', { type: 'booking', id: booking.id }, { product: 'INSURANCE', travellers: body.travellers.length, linked: linkedReference ?? null, customerId: customer?.id ?? null });
      res.status(201).json({ ...(await agencyBookingDetail(req.ctx, await getBookingByRef(booking.reference))), reservationError: null });
    }),
  );

  // ---------------- vehicle rentals (6.7)
  const rental = requireOffering('RENTAL', 'B2B');
  r.get(
    '/rentals/places',
    g('search'),
    rental,
    asyncHandler(async (_req, res) => {
      res.json({ places: rentalPlaces() });
    }),
  );
  r.post(
    '/rentals/search',
    g('search'),
    rental,
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await searchRentals(req.ctx, parse(rentalSearchSchema, req.body), sale(req)));
    }),
  );
  r.get(
    '/rentals/offers/:id',
    g('search'),
    rental,
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await rentalOffer(String(req.params.id), sale(req)));
    }),
  );
  /** The offer check before booking; the offer comes back with the agency's commission and markup. */
  r.post(
    '/rentals/offers/:id/check',
    g('search'),
    rental,
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await checkRentalOffer(req.ctx, String(req.params.id), sale(req)));
    }),
  );
  r.post(
    '/rentals/bookings',
    g('book'),
    rental,
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const key = idempotencyKey(req);
      const { customerId, saveCustomer, ...body } = parse(rentalBooking, req.body);
      const trip = await corporateTripFor(req);
      const customer = await bookingCustomer(req, { customerId, saveCustomer, contact: body.contact });
      const booking = await createRentalBooking(req.ctx, { ...body, idempotencyKey: key, owner: owner(req, customer?.id) }, actor(req));
      await afterCorporateBooking(req, booking.id, trip);
      if (customer) await afterCustomerBooking(req.agencyUser!.agency.id, customer.id, [], false);
      await audit(req, 'b2b.booking.create', { type: 'booking', id: booking.id }, { product: 'RENTAL', customerId: customer?.id ?? null });
      res.status(201).json({ ...(await agencyBookingDetail(req.ctx, await getBookingByRef(booking.reference))), reservationError: null });
    }),
  );

  // ---------------- the agency's bookings
  r.get(
    '/bookings',
    g('read'),
    asyncHandler(async (req, res) => {
      const f = parse(listQuery, req.query);
      if (f.from && f.to && f.to < f.from) throw new AppError('VALIDATION_ERROR', 'The end date is before the start date');
      const agencyId = req.agencyUser!.agency.id;
      const out = await listAgencyBookings({
        agencyId,
        stage: f.stage,
        product: f.product,
        bookedBy: f.bookedBy === 'me' ? req.agencyUser!.id : f.bookedBy,
        q: f.q || undefined,
        customerId: f.customer,
        from: f.from ? nepalDayStart(f.from) : undefined,
        to: f.to ? new Date(nepalDayStart(f.to).getTime() + 86_400_000) : undefined,
        page: f.page,
        pageSize: 25,
      });
      res.json({ ...out, bookers: await agencyBookers(agencyId) });
    }),
  );
  r.get(
    '/bookings/:ref',
    g('read'),
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      res.json(await agencyBookingDetail(req.ctx, b));
    }),
  );
  /** Hold again after a fare change or a failed hold (accepts the new fare). */
  r.post(
    '/bookings/:ref/reserve',
    g('book'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      if (b.productType !== 'FLIGHT') throw new AppError('CONFLICT', 'Only a flight booking can be held again. Search and choose seats again.');
      await reserveBooking(req.ctx, b.id, actor(req));
      res.json(await agencyBookingDetail(req.ctx, await getBookingByRef(b.reference)));
    }),
  );

  // ---------------- paying: wallet (balance plus credit limit) or a gateway enabled for the B2B channel
  r.get(
    '/bookings/:ref/payment-methods',
    g('read'),
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      res.json({ methods: await methodsForBooking(req.ctx, b) });
    }),
  );
  r.post(
    '/bookings/:ref/pay',
    g('pay'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      const { method } = parse(z.object({ method: z.string().trim().min(2).max(20) }), req.body);
      // 7.7: a company booking is paid once its trip is in policy or approved.
      await assertTripPayable(b.id);
      // The public API pays from the wallet only: a gateway payment needs a person at a payment page.
      if (requestApiClient() && method !== 'wallet') throw new AppError('VALIDATION_ERROR', 'Through the API, bookings are paid from the wallet (method "wallet")');
      if (method === 'wallet') {
        const p = await payFromWallet(req.ctx, b.reference, { agencyId: b.agencyId!, agencyUserId: req.agencyUser!.id });
        await audit(req, 'b2b.booking.pay', { type: 'booking', id: b.id }, { method, amount: p.amount });
        const fresh = await getBookingByRef(b.reference);
        return res.json({
          payment: { id: p.id, method, status: p.status, amount: p.amount, walletJournal: p.gatewayReference },
          booking: await toSummary(req.ctx, fresh, { revealEsim: true }),
          detail: await agencyBookingDetail(req.ctx, fresh),
          initiation: null,
        });
      }
      const out = await initiatePayment(req.ctx, b.reference, method, actor(req));
      await audit(req, 'b2b.booking.pay', { type: 'booking', id: b.id }, { method, amount: b.totalAmount });
      res.json({ payment: { id: out.paymentId, method, status: 'PENDING', amount: b.totalAmount }, initiation: out.initiation, detail: await agencyBookingDetail(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );
  /** Ask the server to re-check a pending gateway payment (never trusts the browser). */
  r.post(
    '/bookings/:ref/payments/verify',
    g('pay'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      await verifyLatestForBooking(req.ctx, b.reference);
      res.json(await agencyBookingDetail(req.ctx, await getBookingByRef(b.reference)));
    }),
  );

  // ---------------- cancelling, under the supplier's rules
  r.get(
    '/bookings/:ref/cancellation',
    g('cancel'),
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      res.json({ quote: await quoteCancellation(req.ctx, b) });
    }),
  );
  r.post(
    '/bookings/:ref/cancel',
    g('cancel'),
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      const { reason } = parse(z.object({ reason: z.string().trim().max(500).nullish() }), req.body ?? {});
      await cancelAnyBooking(req.ctx, b, reason || null, actor(req));
      await audit(req, 'b2b.booking.cancel', { type: 'booking', id: b.id }, { status: b.status });
      res.json(await agencyBookingDetail(req.ctx, await getBookingByRef(b.reference)));
    }),
  );

  // ---------------- documents
  r.get(
    '/bookings/:ref/eticket.pdf',
    g('read'),
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      // The e-ticket the agency gives its customer: the customer price, the agency's markup in the service fee (5.4).
      const summary = await toCustomerSummary(req.ctx, b);
      const { pdf, filename } = await renderTravelDocument(b, summary);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdf);
    }),
  );
  r.get(
    '/bookings/:ref/invoices/:id/pdf',
    g('read'),
    asyncHandler(async (req, res) => {
      const b = await agencyBooking(req.agencyUser!.agency.id, String(req.params.ref));
      const id = parse(z.string().uuid(), req.params.id);
      const { invoice } = await getInvoice(id).catch(() => ({ invoice: null }));
      if (!invoice || invoice.bookingReference !== b.reference) throw new AppError('NOT_FOUND', 'Invoice not found');
      const pdf = await renderInvoicePdf(invoice);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${invoice.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdf);
    }),
  );

  // ---------------- distribution (7.4): a distributor's agreement, allotments and inventory feeds
  r.get(
    '/distribution',
    g('search'),
    asyncHandler(async (req, res) => {
      res.json(await distributorOverview(req.agencyUser!.agency.id));
    }),
  );
  r.get(
    '/distribution/tours',
    g('search'),
    requireOffering('TOUR', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await tourFeed(req.ctx, req.agencyUser!.agency.id, parse(tourFeedSchema, req.query)));
    }),
  );
  r.get(
    '/distribution/rentals',
    g('search'),
    requireOffering('RENTAL', 'B2B'),
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await rentalFeed(req.agencyUser!.agency.id, parse(rentalFeedSchema, req.query)));
    }),
  );

  return r;
}

/** Total, commission and net for a quote (the same shape bookings use). */
function quoteView(p: { totals: { sellingPrice: number; agencyCommission: number }; agencyMarkup?: number }, currency: string) {
  return b2bMoney({ totalAmount: p.totals.sellingPrice, agencyCommissionTotal: p.totals.agencyCommission, agencyMarkupTotal: p.agencyMarkup ?? 0, currency });
}
