import { Router } from 'express';
import { z } from 'zod';
import { limiter } from '../core/rate-limit';
import { asyncHandler, parse } from '../core/http';
import { getSeatLayout, listBusCities, searchBuses } from '../modules/buses/bus.service';

const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const CITY = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, 'Unknown city');

const searchSchema = z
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
    asyncHandler(async (req, res) => {
      res.json(await searchBuses(req.ctx, parse(searchSchema, req.query)));
    }),
  );

  r.get(
    '/bus/trips/:tripId/seats',
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.json(await getSeatLayout(req.ctx, String(req.params.tripId)));
    }),
  );

  return r;
}
