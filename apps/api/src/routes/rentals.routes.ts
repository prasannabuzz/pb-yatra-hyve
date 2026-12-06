import { consumerSale } from '../modules/bookings/orchestrator';
import { Router } from 'express';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { grantBookingAccess } from '../modules/auth/auth';
import { getBookingByRef, toCustomerSummary } from '../modules/bookings/booking-view';
import { requireOffering } from '../modules/products/products.service';
import { checkRentalOffer, createRentalBooking, rentalBookingSchema, rentalOffer, rentalPlaces, rentalSearchSchema, searchRentals } from '../modules/rentals/rentals.service';
import { idempotencyKeyOf } from './esim.routes';
import { requirePermission } from '../modules/identity/staff-auth';
import {
  assignRentalDriver,
  createRentalPartner,
  getRentalPartner,
  listRentalPartners,
  rentalDriverSchema,
  rentalManifest,
  rentalManifestSchema,
  rentalPartnerSchema,
  rentalPartnerStatusSchema,
  setRentalPartnerStatus,
  updateRentalPartner,
} from '../modules/rentals/rental-admin.service';


/**
 * Vehicle rentals with a driver on the consumer site (6.7): places, search, an offer (for a reloaded checkout), the
 * offer check, and booking. Nothing is booked with the rental company until payment (`/bookings/:ref/payments`); the
 * vehicle is confirmed straight after.
 */
export function rentalRoutes(): Router {
  const r = Router();
  const searchLimiter = limiter(60_000, 30);
  const offering = requireOffering('RENTAL', 'B2C');

  r.get(
    '/rentals/places',
    offering,
    asyncHandler(async (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({ places: rentalPlaces() });
    }),
  );

  r.post(
    '/rentals/search',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await searchRentals(req.ctx, parse(rentalSearchSchema, req.body), consumerSale()));
    }),
  );

  r.get(
    '/rentals/offers/:id',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await rentalOffer(String(req.params.id), consumerSale()));
    }),
  );

  r.post(
    '/rentals/offers/:id/check',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await checkRentalOffer(req.ctx, String(req.params.id), consumerSale()));
    }),
  );

  r.post(
    '/rentals/bookings',
    limiter(60_000, 15),
    offering,
    asyncHandler(async (req, res) => {
      const key = idempotencyKeyOf(req);
      const body = parse(rentalBookingSchema, req.body);
      const userId = req.customer?.sub ?? null;
      const booking = await createRentalBooking(req.ctx, { ...body, idempotencyKey: key, owner: { channel: 'B2C', userId } }, { type: 'customer', id: userId });
      grantBookingAccess(req, res, booking.reference);
      await audit(req, 'rental.booking.create', { type: 'booking', id: booking.id }, { ...(booking.couponCode ? { coupon: booking.couponCode } : {}) });
      res.status(201).json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(booking.reference)) });
    }),
  );

  return r;
}

/**
 * Operations (6.7): rental partners and their fleets, the manifest of upcoming rentals, and driver assignment.
 * Viewing needs `supplier.view` or `rental.manage`; changes need `rental.manage`.
 */
export function adminRentalRoutes(): Router {
  const r = Router();
  const view = requirePermission('supplier.view', 'rental.manage');
  const manage = requirePermission('rental.manage');

  r.get(
    '/rentals/partners',
    view,
    asyncHandler(async (_req, res) => {
      res.json({ partners: await listRentalPartners(), places: rentalPlaces() });
    }),
  );
  r.post(
    '/rentals/partners',
    manage,
    asyncHandler(async (req, res) => {
      const partner = await createRentalPartner(parse(rentalPartnerSchema, req.body), req.staff!.id);
      await audit(req, 'rental.partner.create', { type: 'rental_partner', id: partner.id }, { code: partner.code, fleet: partner.fleet.length });
      res.status(201).json({ partner });
    }),
  );
  r.get(
    '/rentals/partners/:id',
    view,
    asyncHandler(async (req, res) => {
      res.json({ partner: await getRentalPartner(String(req.params.id)), places: rentalPlaces() });
    }),
  );
  r.put(
    '/rentals/partners/:id',
    manage,
    asyncHandler(async (req, res) => {
      const partner = await updateRentalPartner(String(req.params.id), parse(rentalPartnerSchema, req.body), req.staff!.id);
      await audit(req, 'rental.partner.update', { type: 'rental_partner', id: partner.id }, { code: partner.code, fleet: partner.fleet.length });
      res.json({ partner });
    }),
  );
  r.put(
    '/rentals/partners/:id/status',
    manage,
    asyncHandler(async (req, res) => {
      const { status } = parse(rentalPartnerStatusSchema, req.body);
      const partner = await setRentalPartnerStatus(String(req.params.id), status, req.staff!.id);
      await audit(req, 'rental.partner.status', { type: 'rental_partner', id: partner.id }, { status });
      res.json({ partner });
    }),
  );
  r.get(
    '/rentals/manifest',
    view,
    asyncHandler(async (req, res) => {
      res.json(await rentalManifest(parse(rentalManifestSchema, req.query)));
    }),
  );
  r.put(
    '/rentals/bookings/:ref/driver',
    manage,
    asyncHandler(async (req, res) => {
      const out = await assignRentalDriver(String(req.params.ref), parse(rentalDriverSchema, req.body), req.staff!.id);
      await audit(req, 'rental.driver.assign', { type: 'booking', id: out.reference }, { notified: out.notified });
      res.json(out);
    }),
  );

  return r;
}
