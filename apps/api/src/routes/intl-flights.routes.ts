import { consumerSale } from '../modules/bookings/orchestrator';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { logger } from '../core/logger';
import { grantBookingAccess } from '../modules/auth/auth';
import { getBookingByRef, toCustomerSummary } from '../modules/bookings/booking-view';
import { rememberTravellers } from '../modules/customers/account.service';
import { checkIntlOffer, createIntlBooking, intlBookingSchema, intlPlaces, intlSearchSchema, reserveIntlBooking, searchIntlFlights } from '../modules/intl-flights/intl-flights.service';
import { requireOffering } from '../modules/products/products.service';
import { idempotencyKeyOf } from './esim.routes';


/**
 * International flights on the consumer site (6.3): airports, search, the price check, and booking (which checks the
 * price once more and holds the seats, as a domestic booking does). Paying goes through `/bookings/:ref/payments`.
 */
export function intlFlightRoutes(): Router {
  const r = Router();
  const searchLimiter = limiter(60_000, 30);
  const offering = requireOffering('FLIGHT_INTERNATIONAL', 'B2C');

  r.get(
    '/intl-flights/places',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ airports: await intlPlaces(req.ctx) });
    }),
  );

  r.post(
    '/intl-flights/search',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await searchIntlFlights(req.ctx, parse(intlSearchSchema, req.body), consumerSale(), req.customer?.sub ?? null));
    }),
  );

  r.post(
    '/intl-flights/offers/:id/price',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await checkIntlOffer(req.ctx, String(req.params.id), consumerSale()));
    }),
  );

  r.post(
    '/intl-flights/bookings',
    limiter(60_000, 15),
    offering,
    asyncHandler(async (req, res) => {
      const key = idempotencyKeyOf(req);
      const { saveTravellers, ...body } = parse(intlBookingSchema.extend({ saveTravellers: z.boolean().optional() }), req.body);
      const userId = req.customer?.sub ?? null;
      const actor = { type: 'customer' as const, id: userId };
      const booking = await createIntlBooking(req.ctx, { ...body, idempotencyKey: key, owner: { channel: 'B2C', userId } }, actor);
      if (saveTravellers && req.customer) {
        await rememberTravellers(req.customer.sub, body.passengers.map((p) => ({ title: p.title, firstName: p.firstName, lastName: p.lastName, gender: p.gender, dateOfBirth: p.dateOfBirth, nationality: p.nationality }))).catch((e) =>
          logger.warn({ err: e }, 'Could not save travellers after booking'),
        );
      }
      grantBookingAccess(req, res, booking.reference);
      // Price check and hold straight away (only when fresh: an idempotent replay skips this).
      let reservationError: AppError | null = null;
      if (booking.status === 'PASSENGER_DETAILS_SUBMITTED') {
        try {
          await reserveIntlBooking(req.ctx, booking.id, actor);
        } catch (e) {
          if (e instanceof AppError) reservationError = e;
          else throw e;
        }
      }
      await audit(req, 'intl-flight.booking.create', { type: 'booking', id: booking.id }, { passengers: body.passengers.length, ...(booking.couponCode ? { coupon: booking.couponCode } : {}) });
      res.status(201).json({
        booking: await toCustomerSummary(req.ctx, await getBookingByRef(booking.reference)),
        reservationError: reservationError ? { code: reservationError.code, message: reservationError.message, details: reservationError.details } : null,
      });
    }),
  );

  return r;
}
