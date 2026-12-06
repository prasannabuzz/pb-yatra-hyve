import { Router } from 'express';
import { z } from 'zod';
import { DISTRIBUTION_PRODUCT_LABELS, DISTRIBUTION_RELEASE_DAYS_MAX, DISTRIBUTION_STATUSES, toCsv } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { requirePermission } from '../modules/identity/staff-auth';
import {
  activateAgreement,
  addRentalAllotment,
  addTourAllotment,
  agreementRow,
  agreementView,
  allotmentsOf,
  createAgreement,
  createAgreementSchema,
  distributableInventory,
  endAgreement,
  listAgreements,
  removeRentalAllotment,
  removeTourAllotment,
  rentalAllotmentSchema,
  statusReasonSchema,
  suspendAgreement,
  tourAllotmentSchema,
  updateAgreement,
  updateAgreementSchema,
  updateRentalAllotment,
  updateTourAllotment,
} from '../modules/distribution/distribution.service';
import { distributionSales, salesSchema } from '../modules/distribution/feed.service';

/**
 * Operations → Distribution (7.4): distributors' net-rate agreements, their allotments, and sales per distributor.
 * Viewing needs `agency.view`, `supplier.view` or `distribution.manage`; changes need `distribution.manage`, and an
 * agreement is activated by someone other than whoever last changed it. Every change is audited.
 */

const VIEW = requirePermission('agency.view', 'supplier.view', 'distribution.manage');
const MANAGE = requirePermission('distribution.manage');
const uuid = z.string().uuid();
const allotmentChange = z.object({ releaseDays: z.number().int().min(0).max(DISTRIBUTION_RELEASE_DAYS_MAX) });

export function adminDistributionRoutes(): Router {
  const r = Router();

  r.get(
    '/distribution/agreements',
    VIEW,
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ q: z.string().trim().max(80).optional(), status: z.enum(DISTRIBUTION_STATUSES).optional() }), req.query);
      res.json({ agreements: await listAgreements({ q: q.q || undefined, status: q.status }) });
    }),
  );
  r.get(
    '/distribution/inventory',
    VIEW,
    asyncHandler(async (_req, res) => {
      res.json(await distributableInventory());
    }),
  );
  r.get(
    '/distribution/sales',
    requirePermission('agency.view', 'distribution.manage', 'report.view'),
    asyncHandler(async (req, res) => {
      const { format, ...q } = parse(z.object({ from: z.string(), to: z.string(), format: z.enum(['json', 'csv']).optional() }), req.query);
      const f = parse(salesSchema, q);
      const rows = await distributionSales(f);
      if (format === 'csv') {
        await audit(req, 'distribution.sales.export', { type: 'report', id: 'distribution-sales' }, f);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Content-Disposition', `attachment; filename="distribution-sales-${f.from}-to-${f.to}.csv"`);
        return res.send(
          toCsv(
            ['Agreement', 'Agency code', 'Agency', 'Product', 'Bookings', 'Confirmed', 'Cancelled', 'Travellers or vehicles', 'Net sales (NPR)', 'Operator cost (NPR)', 'Margin (NPR)'],
            rows.map((x) => [x.code, x.agency.code, x.agency.name, DISTRIBUTION_PRODUCT_LABELS[x.productType], x.bookings, x.confirmed, x.cancelled, x.travellersOrVehicles, x.netSales, x.operatorCost, x.margin]),
          ),
        );
      }
      res.json({ from: f.from, to: f.to, rows });
    }),
  );

  r.post(
    '/distribution/agreements',
    MANAGE,
    asyncHandler(async (req, res) => {
      const input = parse(createAgreementSchema, req.body);
      const g = await createAgreement(input, req.staff!.id);
      await audit(req, 'distribution.agreement.create', { type: 'distribution_agreement', id: g.id }, { agencyId: g.agencyId, code: g.code, rates: g.rates, validFrom: g.validFrom, validTo: g.validTo });
      res.status(201).json({ agreement: await agreementView(g) });
    }),
  );
  r.get(
    '/distribution/agreements/:id',
    VIEW,
    asyncHandler(async (req, res) => {
      const g = await agreementRow(parse(uuid, req.params.id));
      res.json({ agreement: await agreementView(g), allotments: await allotmentsOf(g) });
    }),
  );
  r.put(
    '/distribution/agreements/:id',
    MANAGE,
    asyncHandler(async (req, res) => {
      const out = await updateAgreement(parse(uuid, req.params.id), parse(updateAgreementSchema, req.body), req.staff!.id);
      await audit(req, 'distribution.agreement.update', { type: 'distribution_agreement', id: out.row.id }, { changes: out.changes, before: { rates: out.before.rates, validFrom: out.before.validFrom, validTo: out.before.validTo }, after: { rates: out.row.rates, validFrom: out.row.validFrom, validTo: out.row.validTo } });
      res.json({ agreement: await agreementView(out.row) });
    }),
  );
  r.post(
    '/distribution/agreements/:id/activate',
    MANAGE,
    asyncHandler(async (req, res) => {
      const out = await activateAgreement(parse(uuid, req.params.id), req.staff!.id);
      await audit(req, 'distribution.agreement.activate', { type: 'distribution_agreement', id: out.row.id }, { agencyId: out.row.agencyId, rates: out.row.rates, from: out.before.status });
      res.json({ agreement: await agreementView(out.row) });
    }),
  );
  r.post(
    '/distribution/agreements/:id/suspend',
    MANAGE,
    asyncHandler(async (req, res) => {
      const { reason } = parse(statusReasonSchema, req.body);
      const out = await suspendAgreement(parse(uuid, req.params.id), reason);
      await audit(req, 'distribution.agreement.suspend', { type: 'distribution_agreement', id: out.row.id }, { agencyId: out.row.agencyId, reason });
      res.json({ agreement: await agreementView(out.row) });
    }),
  );
  r.post(
    '/distribution/agreements/:id/end',
    MANAGE,
    asyncHandler(async (req, res) => {
      const { reason } = parse(statusReasonSchema, req.body);
      const out = await endAgreement(parse(uuid, req.params.id), reason);
      await audit(req, 'distribution.agreement.end', { type: 'distribution_agreement', id: out.row.id }, { agencyId: out.row.agencyId, reason, from: out.before.status });
      res.json({ agreement: await agreementView(out.row) });
    }),
  );

  // ---------------- allotments
  r.post(
    '/distribution/agreements/:id/allotments/tours',
    MANAGE,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const a = await addTourAllotment(id, parse(tourAllotmentSchema, req.body), req.staff!.id);
      await audit(req, 'distribution.allotment.create', { type: 'distribution_tour_allotment', id: a.id }, { agreementId: id, departureId: a.departureId, places: a.places, releaseDays: a.releaseDays });
      res.status(201).json({ allotments: await allotmentsOf(await agreementRow(id)) });
    }),
  );
  r.put(
    '/distribution/agreements/:id/allotments/tours/:aid',
    MANAGE,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const input = parse(allotmentChange.extend({ places: z.number().int().min(1).max(500) }).strict(), req.body);
      const out = await updateTourAllotment(id, parse(uuid, req.params.aid), input);
      await audit(req, 'distribution.allotment.update', { type: 'distribution_tour_allotment', id: out.row.id }, { agreementId: id, before: { places: out.before.places, releaseDays: out.before.releaseDays }, after: input });
      res.json({ allotments: await allotmentsOf(await agreementRow(id)) });
    }),
  );
  r.post(
    '/distribution/agreements/:id/allotments/tours/:aid/delete',
    MANAGE,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const a = await removeTourAllotment(id, parse(uuid, req.params.aid));
      await audit(req, 'distribution.allotment.delete', { type: 'distribution_tour_allotment', id: a.id }, { agreementId: id, departureId: a.departureId, places: a.places });
      res.json({ allotments: await allotmentsOf(await agreementRow(id)) });
    }),
  );
  r.post(
    '/distribution/agreements/:id/allotments/rentals',
    MANAGE,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const a = await addRentalAllotment(id, parse(rentalAllotmentSchema, req.body), req.staff!.id);
      await audit(req, 'distribution.allotment.create', { type: 'distribution_rental_allotment', id: a.id }, { agreementId: id, fleetId: a.fleetId, startDate: a.startDate, endDate: a.endDate, vehicles: a.vehicles, releaseDays: a.releaseDays });
      res.status(201).json({ allotments: await allotmentsOf(await agreementRow(id)) });
    }),
  );
  r.put(
    '/distribution/agreements/:id/allotments/rentals/:aid',
    MANAGE,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const input = parse(allotmentChange.extend({ vehicles: z.number().int().min(1).max(200) }).strict(), req.body);
      const out = await updateRentalAllotment(id, parse(uuid, req.params.aid), input);
      await audit(req, 'distribution.allotment.update', { type: 'distribution_rental_allotment', id: out.row.id }, { agreementId: id, before: { vehicles: out.before.vehicles, releaseDays: out.before.releaseDays }, after: input });
      res.json({ allotments: await allotmentsOf(await agreementRow(id)) });
    }),
  );
  r.post(
    '/distribution/agreements/:id/allotments/rentals/:aid/delete',
    MANAGE,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const a = await removeRentalAllotment(id, parse(uuid, req.params.aid));
      await audit(req, 'distribution.allotment.delete', { type: 'distribution_rental_allotment', id: a.id }, { agreementId: id, fleetId: a.fleetId, vehicles: a.vehicles });
      res.json({ allotments: await allotmentsOf(await agreementRow(id)) });
    }),
  );
  return r;
}
