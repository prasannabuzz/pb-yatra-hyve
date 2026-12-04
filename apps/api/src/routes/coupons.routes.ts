import { Router } from 'express';
import { z } from 'zod';
import { MAX_BUS_SEATS } from '@yatrahyve/shared';
import { limiter } from '../core/rate-limit';
import { asyncHandler, parse } from '../core/http';
import { priceFlightSelection } from '../modules/bookings/booking.service';
import { priceBusSelection } from '../modules/buses/bus.service';
import { previewCoupon } from '../modules/pricing/coupons.service';

const CODE = z.string().trim().min(1, 'Enter a code').max(40);

const checkSchema = z
  .object({
    code: CODE,
    /** The contact email, when the customer has entered it: used for the one-per-customer limit. */
    email: z.string().trim().toLowerCase().email().nullish(),
    flight: z.object({ outboundOfferId: z.string().uuid(), inboundOfferId: z.string().uuid().nullish() }).optional(),
    bus: z.object({ tripId: z.string().uuid(), seatNumbers: z.array(z.string().trim().min(1).max(8)).min(1).max(MAX_BUS_SEATS) }).optional(),
  })
  .refine((b) => !!b.flight !== !!b.bus, { message: 'Choose a flight or bus seats first', path: ['flight'] });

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
      const sel = body.flight ? await priceFlightSelection(req.ctx, body.flight, owner) : await priceBusSelection(req.ctx, body.bus!, owner);
      const check = await previewCoupon(body.code, sel.target, sel.priced, { userId: owner.userId, email: body.email ?? null }, sel.currency);
      res.json({ coupon: check });
    }),
  );

  return r;
}
