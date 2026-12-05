import { Router } from 'express';
import { z } from 'zod';
import { MAX_BUS_SEATS, TRAVELLER_TITLES } from '@yatrahyve/shared';
import { limiter } from '../core/rate-limit';
import { AppError } from '../core/errors';
import { logger } from '../core/logger';
import { asyncHandler, audit, parse } from '../core/http';
import { grantBookingAccess } from '../modules/auth/auth';
import { contactSchema } from '../modules/bookings/passenger-validation';
import { getBookingByRef, toSummary } from '../modules/bookings/booking-view';
import { rememberTravellers } from '../modules/customers/account.service';
import { createBusBooking, getSeatLayout, listBusCities, searchBuses } from '../modules/buses/bus.service';
import { requireOffering } from '../modules/products/products.service';

const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const CITY = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, 'Unknown city');

const NAME = /^[A-Za-z][A-Za-z .'-]*$/;

export const busBookingSchema = z.object({
  tripId: z.string().uuid('Choose a bus'),
  boardingPointId: z.string().trim().min(1, 'Choose a boarding point').max(40),
  droppingPointId: z.string().trim().min(1, 'Choose a dropping point').max(40),
  passengers: z
    .array(
      z.object({
        seatNumber: z.string().trim().min(1).max(8),
        title: z.enum(TRAVELLER_TITLES),
        firstName: z.string().trim().min(1, 'First name is required').max(40).regex(NAME, 'Use English letters only'),
        lastName: z.string().trim().min(1, 'Last name is required').max(40).regex(NAME, 'Use English letters only'),
        gender: z.enum(['MALE', 'FEMALE']),
        age: z.coerce.number().int().min(1, 'Enter an age between 1 and 120').max(120, 'Enter an age between 1 and 120'),
        nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).default('NP'),
      }),
    )
    .min(1, 'Choose at least one seat')
    .max(MAX_BUS_SEATS, `You can book up to ${MAX_BUS_SEATS} seats at a time`),
  contact: contactSchema,
  saveTravellers: z.boolean().optional(),
  /** A coupon code (4.1). */
  couponCode: z.string().trim().max(40).nullish(),
});

export const busSearchSchema = z
  .object({ origin: CITY, destination: CITY, date: ISO_DATE })
  .refine((q) => q.origin !== q.destination, { message: 'Origin and destination must be different', path: ['destination'] });

/**
 * Public bus endpoints (2.2): cities, search and seat layout. Booking, payment and cancellation endpoints
 * come with the consumer bus flow (2.3); the service functions behind them are in modules/buses.
 */
export function busRoutes(): Router {
  const r = Router();
  const searchLimiter = limiter(60_000, 30);

  r.get(
    '/bus/cities',
    asyncHandler(async (req, res) => {
      res.json({ cities: await listBusCities(req.ctx) });
    }),
  );

  r.get(
    '/bus/search',
    searchLimiter,
    requireOffering('BUS', 'B2C'),
    asyncHandler(async (req, res) => {
      res.json(await searchBuses(req.ctx, parse(busSearchSchema, req.query)));
    }),
  );

  r.get(
    '/bus/trips/:tripId/seats',
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await getSeatLayout(req.ctx, String(req.params.tripId)));
    }),
  );

  /**
   * Book seats: creates the booking and holds the seats with the operator in one step. On success the
   * booking is RESERVED and is paid through the usual `/bookings/:ref/payments`. A seat taken meanwhile
   * answers 409 SEAT_UNAVAILABLE: the customer picks again.
   */
  r.post(
    '/bus/bookings',
    limiter(60_000, 15),
    requireOffering('BUS', 'B2C'),
    asyncHandler(async (req, res) => {
      const key = req.get('idempotency-key');
      if (!key || !/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new AppError('VALIDATION_ERROR', 'Idempotency-Key header is required');
      const { saveTravellers, ...body } = parse(busBookingSchema, req.body);
      const userId = req.customer?.sub ?? null;
      const booking = await createBusBooking(
        req.ctx,
        { ...body, idempotencyKey: key, owner: { channel: 'B2C', userId } },
        { type: 'customer', id: userId },
      );
      grantBookingAccess(req, res, booking.reference);
      if (saveTravellers && req.customer) {
        await rememberTravellers(
          req.customer.sub,
          body.passengers.map((p) => ({ title: p.title, firstName: p.firstName, lastName: p.lastName, gender: p.gender, dateOfBirth: null, nationality: p.nationality })),
        ).catch((e) => logger.warn({ err: e }, 'Could not save travellers after bus booking'));
      }
      await audit(req, 'bus.booking.create', { type: 'booking', id: booking.id }, { seats: body.passengers.length, ...(booking.couponCode ? { coupon: booking.couponCode } : {}) });
      res.status(201).json({ booking: await toSummary(req.ctx, await getBookingByRef(booking.reference)) });
    }),
  );

  return r;
}
