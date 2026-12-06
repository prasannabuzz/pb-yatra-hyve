import { consumerSale } from '../modules/bookings/orchestrator';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { MAX_ESIMS_PER_BOOKING } from '@yatrahyve/shared';
import { limiter } from '../core/rate-limit';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { grantBookingAccess } from '../modules/auth/auth';
import { contactSchema } from '../modules/bookings/passenger-validation';
import { getBookingByRef, toCustomerSummary } from '../modules/bookings/booking-view';
import { createEsimBooking, esimUsage, getEsimPackage, listEsimDestinations, searchEsimPackages, syncEsimCatalogues } from '../modules/esim/esim.service';
import { adminPackages, esimOrders, setPackageHidden, syncRuns } from '../modules/esim/esim-admin.service';
import { requirePermission } from '../modules/identity/staff-auth';
import { requireOffering } from '../modules/products/products.service';

export const esimSearchSchema = z.object({ destination: z.string().trim().min(2, 'Choose a country or region').max(60) });

export const esimBookingSchema = z.object({
  packageId: z.string().uuid('Choose a package'),
  quantity: z.coerce.number().int().min(1).max(MAX_ESIMS_PER_BOOKING, `Up to ${MAX_ESIMS_PER_BOOKING} eSIMs per booking`).default(1),
  contact: contactSchema,
  /** A coupon code (4.1). */
  couponCode: z.string().trim().max(40).nullish(),
});

export const idempotencyKeyOf = (req: Request) => {
  const key = req.get('idempotency-key');
  if (!key || !/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new AppError('VALIDATION_ERROR', 'Idempotency-Key header is required');
  return key;
};


/**
 * Travel eSIM on the consumer site (6.2): destinations, packages for one, a package, and booking. The booking is
 * paid through the usual `/bookings/:ref/payments`; the eSIM is delivered by email and shown on the booking.
 */
export function esimRoutes(): Router {
  const r = Router();
  const searchLimiter = limiter(60_000, 60);

  r.get(
    '/esim/destinations',
    searchLimiter,
    requireOffering('ESIM', 'B2C'),
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json({ destinations: await listEsimDestinations(req.ctx, consumerSale()) });
    }),
  );

  r.get(
    '/esim/packages',
    searchLimiter,
    requireOffering('ESIM', 'B2C'),
    asyncHandler(async (req, res) => {
      res.json(await searchEsimPackages(req.ctx, parse(esimSearchSchema, req.query).destination, consumerSale()));
    }),
  );

  r.get(
    '/esim/packages/:id',
    searchLimiter,
    requireOffering('ESIM', 'B2C'),
    asyncHandler(async (req, res) => {
      res.json({ package: await getEsimPackage(req.ctx, String(req.params.id), consumerSale()) });
    }),
  );

  r.post(
    '/esim/bookings',
    limiter(60_000, 15),
    requireOffering('ESIM', 'B2C'),
    asyncHandler(async (req, res) => {
      const key = idempotencyKeyOf(req);
      const body = parse(esimBookingSchema, req.body);
      const userId = req.customer?.sub ?? null;
      const booking = await createEsimBooking(req.ctx, { ...body, idempotencyKey: key, owner: { channel: 'B2C', userId } }, { type: 'customer', id: userId });
      grantBookingAccess(req, res, booking.reference);
      await audit(req, 'esim.booking.create', { type: 'booking', id: booking.id }, { quantity: body.quantity, ...(booking.couponCode ? { coupon: booking.couponCode } : {}) });
      res.status(201).json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(booking.reference)) });
    }),
  );

  return r;
}

/** Operations (6.2), under /api/admin/esim. */
export function adminEsimRoutes(): Router {
  const r = Router();
  r.get(
    '/esim/packages',
    requirePermission('supplier.view'),
    asyncHandler(async (req, res) => {
      const f = parse(
        z.object({ q: z.string().trim().max(80).optional(), supplier: z.string().max(40).optional(), state: z.enum(['ON_SALE', 'HIDDEN', 'INACTIVE']).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) }),
        req.query,
      );
      res.json(await adminPackages({ ...f, q: f.q || undefined }));
    }),
  );
  r.put(
    '/esim/packages/:id/visibility',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ hidden: z.boolean(), reason: z.string().trim().max(300).optional() }).strict(), req.body);
      await setPackageHidden(req, String(req.params.id), b.hidden, b.reason || null);
      res.json({ ok: true });
    }),
  );
  r.get(
    '/esim/sync-runs',
    requirePermission('supplier.view'),
    asyncHandler(async (_req, res) => res.json({ runs: await syncRuns() })),
  );
  r.post(
    '/esim/sync',
    requirePermission('supplier.manage'),
    limiter(60_000, 5),
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ supplier: z.string().max(40).optional() }).strict(), req.body ?? {});
      const results = await syncEsimCatalogues(req.ctx, { supplier: b.supplier, triggeredBy: req.staff!.id });
      await audit(req, 'esim.sync', { type: 'supplier', id: b.supplier ?? 'all' }, { results: results.map((x) => ({ supplier: x.supplier, ok: x.ok, added: x.added, removed: x.removed, priceChanges: x.priceChanges })) });
      res.json({ results, runs: await syncRuns() });
    }),
  );
  r.get(
    '/esim/orders',
    requirePermission('booking.view'),
    asyncHandler(async (req, res) => {
      const f = parse(z.object({ delivery: z.enum(['PENDING', 'FAILED', 'DELIVERED']).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) }), req.query);
      res.json(await esimOrders(f));
    }),
  );
  r.get(
    '/bookings/:ref/esim/usage/:iccid',
    requirePermission('booking.view'),
    asyncHandler(async (req, res) => {
      const b = await getBookingByRef(String(req.params.ref));
      res.json({ usage: await esimUsage(req.ctx, b, String(req.params.iccid)) });
    }),
  );
  return r;
}
