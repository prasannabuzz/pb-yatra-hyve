import { consumerSale } from '../modules/bookings/orchestrator';
import { Router } from 'express';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { grantBookingAccess } from '../modules/auth/auth';
import { getBookingByRef, toCustomerSummary } from '../modules/bookings/booking-view';
import { checkHotelRate, createHotelBooking, hotelBookingSchema, hotelDestinations, hotelRates, hotelSearchSchema, searchHotels } from '../modules/hotels/hotels.service';
import { requireOffering } from '../modules/products/products.service';
import { idempotencyKeyOf } from './esim.routes';


/**
 * Hotels on the consumer site (6.4): destinations, search, a hotel's rooms and rates, the rate check, and booking.
 * Nothing is booked with the hotel until payment (`/bookings/:ref/payments`); the stay is confirmed straight after.
 */
export function hotelRoutes(): Router {
  const r = Router();
  const searchLimiter = limiter(60_000, 30);
  const offering = requireOffering('HOTEL', 'B2C');

  r.get(
    '/hotels/destinations',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ destinations: await hotelDestinations(req.ctx) });
    }),
  );

  r.post(
    '/hotels/search',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await searchHotels(req.ctx, parse(hotelSearchSchema, req.body), consumerSale()));
    }),
  );

  /** A hotel's content and its rates for the stay (POST: the stay is in the body). */
  r.post(
    '/hotels/:hotelId/rates',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await hotelRates(req.ctx, String(req.params.hotelId), parse(hotelSearchSchema, req.body), consumerSale()));
    }),
  );

  r.post(
    '/hotels/rates/:id/check',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await checkHotelRate(req.ctx, String(req.params.id), consumerSale()));
    }),
  );

  r.post(
    '/hotels/bookings',
    limiter(60_000, 15),
    offering,
    asyncHandler(async (req, res) => {
      const key = idempotencyKeyOf(req);
      const body = parse(hotelBookingSchema, req.body);
      const userId = req.customer?.sub ?? null;
      const booking = await createHotelBooking(req.ctx, { ...body, idempotencyKey: key, owner: { channel: 'B2C', userId } }, { type: 'customer', id: userId });
      grantBookingAccess(req, res, booking.reference);
      await audit(req, 'hotel.booking.create', { type: 'booking', id: booking.id }, { rooms: body.rooms.length, ...(booking.couponCode ? { coupon: booking.couponCode } : {}) });
      res.status(201).json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(booking.reference)) });
    }),
  );

  return r;
}
