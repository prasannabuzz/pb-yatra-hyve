import { consumerSale } from '../modules/bookings/orchestrator';
import { Router } from 'express';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { grantBookingAccess } from '../modules/auth/auth';
import { authorizedBooking } from '../modules/bookings/booking-access';
import { getBookingByRef, toCustomerSummary } from '../modules/bookings/booking-view';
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
import { requireOffering } from '../modules/products/products.service';
import { idempotencyKeyOf } from './esim.routes';


/**
 * Travel insurance on the consumer site (6.6): countries, a quote for the trip, a plan's price with options, the trip
 * from a flight or tour booking (the add-on), and booking. Nothing is issued until payment (`/bookings/:ref/payments`);
 * the policy is issued straight after. Every route answers 503 while insurance is switched off.
 */
export function insuranceRoutes(): Router {
  const r = Router();
  const quoteLimiter = limiter(60_000, 30);
  const offering = requireOffering('INSURANCE', 'B2C');

  r.get(
    '/insurance/countries',
    offering,
    asyncHandler(async (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({ countries: insuranceCountries() });
    }),
  );

  r.post(
    '/insurance/quote',
    quoteLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await quoteInsurance(req.ctx, parse(insuranceQuoteSchema, req.body), consumerSale()));
    }),
  );

  /** A quoted plan, for a checkout page that is reloaded. */
  r.get(
    '/insurance/offers/:id',
    quoteLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await insuranceOffer(String(req.params.id), consumerSale()));
    }),
  );

  r.post(
    '/insurance/offers/:id/price',
    quoteLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json({ price: await priceInsurance(String(req.params.id), parse(insurancePriceSchema, req.body).options, consumerSale()) });
    }),
  );

  /** The trip to insure from a flight or tour booking this browser may see (null when insurance doesn't fit it). */
  r.get(
    '/insurance/trip/:ref',
    quoteLimiter,
    offering,
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      res.json({ trip: await insuranceTripPrefill(req.ctx, b) });
    }),
  );

  r.post(
    '/insurance/bookings',
    limiter(60_000, 15),
    offering,
    asyncHandler(async (req, res) => {
      const key = idempotencyKeyOf(req);
      const { linkedReference, declaration: _d, ...body } = parse(insuranceBookingSchema, req.body);
      const linkedBooking = linkedReference ? await authorizedBooking(req, linkedReference) : null;
      const userId = req.customer?.sub ?? null;
      const booking = await createInsuranceBooking(req.ctx, { ...body, linkedBooking, idempotencyKey: key, owner: { channel: 'B2C', userId } }, { type: 'customer', id: userId });
      grantBookingAccess(req, res, booking.reference);
      await audit(req, 'insurance.booking.create', { type: 'booking', id: booking.id }, { travellers: body.travellers.length, options: body.options, linked: linkedReference ?? null, ...(booking.couponCode ? { coupon: booking.couponCode } : {}) });
      res.status(201).json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(booking.reference)) });
    }),
  );

  return r;
}
