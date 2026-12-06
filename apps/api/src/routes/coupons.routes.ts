import { Router } from 'express';
import { z } from 'zod';
import { MAX_BUS_SEATS, MAX_ESIMS_PER_BOOKING } from '@yatrahyve/shared';
import { limiter } from '../core/rate-limit';
import { asyncHandler, parse } from '../core/http';
import { priceFlightSelection } from '../modules/bookings/booking.service';
import { priceBusSelection } from '../modules/buses/bus.service';
import { priceEsimSelection } from '../modules/esim/esim.service';
import { priceIntlSelection } from '../modules/intl-flights/intl-flights.service';
import { priceHotelSelection } from '../modules/hotels/hotels.service';
import { priceTourSelection } from '../modules/tours/tours.service';
import { priceInsuranceSelection } from '../modules/insurance/insurance.service';
import { priceRentalSelection } from '../modules/rentals/rentals.service';
import { previewCoupon } from '../modules/pricing/coupons.service';

const CODE = z.string().trim().min(1, 'Enter a code').max(40);

const checkSchema = z
  .object({
    code: CODE,
    /** The contact email, when the customer has entered it: used for the one-per-customer limit. */
    email: z.string().trim().toLowerCase().email().nullish(),
    flight: z.object({ outboundOfferId: z.string().uuid(), inboundOfferId: z.string().uuid().nullish() }).optional(),
    bus: z.object({ tripId: z.string().uuid(), seatNumbers: z.array(z.string().trim().min(1).max(8)).min(1).max(MAX_BUS_SEATS) }).optional(),
    esim: z.object({ packageId: z.string().uuid(), quantity: z.coerce.number().int().min(1).max(MAX_ESIMS_PER_BOOKING) }).optional(),
    /** International flight offer (6.3). */
    intl: z.object({ offerId: z.string().uuid() }).optional(),
    hotel: z.object({ offerId: z.string().uuid() }).optional(),
    /** Tours (6.5): the departure and the party. */
    tour: z.object({ departureId: z.string().uuid(), adults: z.coerce.number().int().min(1).max(12), children: z.coerce.number().int().min(0).max(12).default(0), guide: z.boolean().default(false) }).optional(),
    /** Travel insurance (6.6): the plan and its options. */
    insurance: z.object({ offerId: z.string().uuid(), options: z.array(z.string().trim().toUpperCase().max(30)).max(10).default([]) }).optional(),
    /** Vehicle rentals (6.7): the vehicle offer. */
    rental: z.object({ offerId: z.string().uuid() }).optional(),
  })
  .refine((b) => [b.flight, b.bus, b.esim, b.intl, b.hotel, b.tour, b.insurance, b.rental].filter(Boolean).length === 1, { message: 'Choose a flight, bus seats, an eSIM, a hotel room, a tour, an insurance plan or a vehicle first', path: ['flight'] });

/**
 * Checkout coupon check (4.1): what a code would take off the trip the customer is about to book. Holds
 * nothing; the booking request carries the code and checks it again. A refused code answers 422
 * COUPON_NOT_VALID with a message for the customer and `details.reason`.
 */
export function couponRoutes(): Router {
  const r = Router();
  // Tight: stops anyone guessing codes.
  const checkLimiter = limiter(10 * 60_000, 20);

  r.post(
    '/coupons/check',
    checkLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(checkSchema, req.body);
      const owner = { channel: 'B2C' as const, userId: req.customer?.sub ?? null };
      const sel = body.flight
        ? await priceFlightSelection(req.ctx, body.flight, owner)
        : body.bus
          ? await priceBusSelection(req.ctx, body.bus, owner)
          : body.intl
            ? await priceIntlSelection(req.ctx, body.intl.offerId, owner)
            : body.hotel
              ? await priceHotelSelection(req.ctx, body.hotel.offerId, owner)
              : body.tour
                ? await priceTourSelection(req.ctx, body.tour, owner)
              : body.insurance
                ? await priceInsuranceSelection(body.insurance.offerId, body.insurance.options, owner)
              : body.rental
                ? await priceRentalSelection(body.rental.offerId, owner)
            : await priceEsimSelection(req.ctx, body.esim!, owner);
      const check = await previewCoupon(body.code, sel.target, sel.priced, { userId: owner.userId, email: body.email ?? null }, sel.currency);
      res.json({ coupon: check });
    }),
  );

  return r;
}
