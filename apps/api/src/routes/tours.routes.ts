import { consumerSale } from '../modules/bookings/orchestrator';
import { Router } from 'express';
import { z } from 'zod';
import { TOUR_DEPARTURE_STATUSES, TOUR_PACKAGE_STATUSES } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { grantBookingAccess } from '../modules/auth/auth';
import { getBookingByRef, toCustomerSummary } from '../modules/bookings/booking-view';
import { requirePermission } from '../modules/identity/staff-auth';
import { assertOffering, requireOffering } from '../modules/products/products.service';
import {
  createDeparture,
  createTourPackage,
  departureManifest,
  getTourPackage,
  listTourPackages,
  setDepartureStatus,
  setTourPackageStatus,
  tourDepartureSchema,
  tourPackageSchema,
  updateDeparture,
  updateTourPackage,
} from '../modules/tours/tour-admin.service';
import { createTourBooking, featuredTours, listTours, quoteTour, tourBookingSchema, tourBySlug, tourListSchema, tourQuoteSchema } from '../modules/tours/tours.service';
import { idempotencyKeyOf } from './esim.routes';


/**
 * Tours and activities on the consumer site (6.5): browse, a package with its departures, a price for a party, and
 * booking (places are held; payment is `/bookings/:ref/payments`, and the places are confirmed straight after).
 */
export function tourRoutes(): Router {
  const r = Router();
  const searchLimiter = limiter(60_000, 60);
  const offering = requireOffering('TOUR', 'B2C');

  r.get(
    '/tours',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json(await listTours(req.ctx, parse(tourListSchema, req.query), consumerSale()));
    }),
  );

  /** The homepage's featured tours (an empty list while tours are switched off). */
  r.get(
    '/tours/featured',
    searchLimiter,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=60');
      const open = await assertOffering(req.ctx, 'TOUR', 'B2C').then(
        () => true,
        () => false,
      );
      res.json({ tours: open ? await featuredTours(req.ctx) : [] });
    }),
  );

  r.get(
    '/tours/:slug',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json({ tour: await tourBySlug(req.ctx, String(req.params.slug), consumerSale()) });
    }),
  );

  r.post(
    '/tours/quote',
    searchLimiter,
    offering,
    asyncHandler(async (req, res) => {
      res.json({ quote: await quoteTour(req.ctx, parse(tourQuoteSchema, req.body), consumerSale()) });
    }),
  );

  r.post(
    '/tours/bookings',
    limiter(60_000, 15),
    offering,
    asyncHandler(async (req, res) => {
      const key = idempotencyKeyOf(req);
      const body = parse(tourBookingSchema, req.body);
      const userId = req.customer?.sub ?? null;
      const booking = await createTourBooking(req.ctx, { ...body, idempotencyKey: key, owner: { channel: 'B2C', userId } }, { type: 'customer', id: userId });
      grantBookingAccess(req, res, booking.reference);
      await audit(req, 'tour.booking.create', { type: 'booking', id: booking.id }, { travellers: body.travellers.length, ...(booking.couponCode ? { coupon: booking.couponCode } : {}) });
      res.status(201).json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(booking.reference)) });
    }),
  );

  return r;
}

/** Operations (6.5): tour packages and departures under /api/admin/tours. Viewing needs supplier.view; changes tour.manage. */
export function adminTourRoutes(): Router {
  const r = Router();
  const view = requirePermission('supplier.view', 'tour.manage');
  const manage = requirePermission('tour.manage');

  r.get(
    '/tours/packages',
    view,
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ status: z.enum(TOUR_PACKAGE_STATUSES).optional() }), req.query);
      res.json({ packages: await listTourPackages(q) });
    }),
  );
  r.post(
    '/tours/packages',
    manage,
    asyncHandler(async (req, res) => {
      const out = await createTourPackage(parse(tourPackageSchema, req.body), req.staff!.id);
      await audit(req, 'tour.package.create', { type: 'tour_package', id: out.package.id }, { code: out.package.code });
      res.status(201).json(out);
    }),
  );
  r.get(
    '/tours/packages/:id',
    view,
    asyncHandler(async (req, res) => {
      res.json(await getTourPackage(String(req.params.id), { past: req.query.past === '1' }));
    }),
  );
  r.put(
    '/tours/packages/:id',
    manage,
    asyncHandler(async (req, res) => {
      const out = await updateTourPackage(String(req.params.id), parse(tourPackageSchema, req.body), req.staff!.id);
      await audit(req, 'tour.package.update', { type: 'tour_package', id: out.package.id }, { code: out.package.code });
      res.json(out);
    }),
  );
  r.put(
    '/tours/packages/:id/status',
    manage,
    asyncHandler(async (req, res) => {
      const { status } = parse(z.object({ status: z.enum(TOUR_PACKAGE_STATUSES) }).strict(), req.body);
      const out = await setTourPackageStatus(String(req.params.id), status, req.staff!.id);
      await audit(req, 'tour.package.status', { type: 'tour_package', id: out.package.id }, { status });
      res.json(out);
    }),
  );
  r.post(
    '/tours/packages/:id/departures',
    manage,
    asyncHandler(async (req, res) => {
      const d = await createDeparture(String(req.params.id), parse(tourDepartureSchema, req.body));
      await audit(req, 'tour.departure.create', { type: 'tour_departure', id: d.id }, { date: d.departureDate, capacity: d.capacity });
      res.status(201).json({ departure: d });
    }),
  );
  r.put(
    '/tours/departures/:id',
    manage,
    asyncHandler(async (req, res) => {
      const d = await updateDeparture(String(req.params.id), parse(tourDepartureSchema, req.body));
      await audit(req, 'tour.departure.update', { type: 'tour_departure', id: d.id }, { date: d.departureDate, capacity: d.capacity, adultPrice: d.adultPrice });
      res.json({ departure: d });
    }),
  );
  r.put(
    '/tours/departures/:id/status',
    manage,
    asyncHandler(async (req, res) => {
      const { status } = parse(z.object({ status: z.enum(TOUR_DEPARTURE_STATUSES) }).strict(), req.body);
      const d = await setDepartureStatus(String(req.params.id), status);
      await audit(req, 'tour.departure.status', { type: 'tour_departure', id: d.id }, { status });
      res.json({ departure: d });
    }),
  );
  /** The departure's manifest (travellers' names: booking.view too). */
  r.get(
    '/tours/departures/:id/manifest',
    requirePermission('booking.view'),
    asyncHandler(async (req, res) => {
      res.json(await departureManifest(String(req.params.id)));
    }),
  );

  return r;
}
