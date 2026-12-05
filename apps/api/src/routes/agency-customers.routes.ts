import { Router, type Request } from 'express';
import { z } from 'zod';
import { AGENCY_TRAVELLER_DOCUMENT_TYPES, TRAVELLER_TITLES } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import { contactSchema } from '../modules/bookings/passenger-validation';
import {
  CUSTOMER_SORTS,
  addAgencyTraveller,
  createAgencyCustomer,
  deleteAgencyCustomer,
  deleteAgencyTraveller,
  exportAgencyCustomersCsv,
  getAgencyCustomer,
  listAgencyCustomers,
  revealTravellerDocument,
  updateAgencyCustomer,
  updateAgencyTraveller,
} from '../modules/b2b/agency-customers.service';

/**
 * The agency's customers and their travellers (5.3), mounted under /api/b2b. Approved agencies only, and the
 * `b2b.customer.manage` permission (Agency Admin, Booking Agent). Everything is scoped to the user's agency.
 */
const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
const today = () => new Date().toISOString().slice(0, 10);
const optionalText = (max: number) => z.string().trim().max(max).nullish();

const customerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter the customer’s name').max(120),
    email: z.union([z.literal(''), contactSchema.shape.email]).nullish(),
    phone: z.union([z.literal(''), contactSchema.shape.phone]).nullish(),
    address: optionalText(500),
    notes: optionalText(2000),
  })
  .strict();

const documentSchema = z
  .object({
    type: z.enum(AGENCY_TRAVELLER_DOCUMENT_TYPES),
    number: z
      .string()
      .trim()
      .max(30)
      .regex(/^[A-Za-z0-9 /-]*$/, 'Use letters, digits, spaces, dashes or slashes')
      .refine((n) => n === '' || n.replace(/[\s-]/g, '').length >= 4, 'Enter the full number')
      .nullish(),
    country: z
      .union([z.literal(''), z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code')])
      .nullish(),
    expiry: z.union([z.literal(''), z.iso.date()]).nullish(),
  })
  .strict();

const travellerSchema = z
  .object({
    title: z.enum(TRAVELLER_TITLES),
    firstName: z.string().trim().min(1, 'First name is required').max(40).regex(NAME, 'Use English letters only'),
    lastName: z.string().trim().min(1, 'Last name is required').max(40).regex(NAME, 'Use English letters only'),
    gender: z.enum(['MALE', 'FEMALE']),
    dateOfBirth: z.union([z.literal('').transform(() => null), z.iso.date()]).nullish(),
    nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code'),
    document: documentSchema.nullish(),
  })
  .strict()
  .refine((t) => !t.dateOfBirth || t.dateOfBirth <= today(), { path: ['dateOfBirth'], message: 'Date of birth can’t be in the future' });

const listQuery = z.object({
  q: z.string().trim().max(80).optional(),
  sort: z.enum(CUSTOMER_SORTS).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export function agencyCustomerRoutes(): Router {
  const r = Router();
  const manage = requireAgency('b2b.customer.manage');
  const revealLimiter = limiter(60_000, 20);
  const agencyOf = (req: Request) => req.agencyUser!.agency.id;

  r.get(
    '/customers',
    manage,
    asyncHandler(async (req, res) => {
      const f = parse(listQuery, req.query);
      res.json(await listAgencyCustomers({ agencyId: agencyOf(req), q: f.q || undefined, sort: f.sort, page: f.page, pageSize: 25 }));
    }),
  );
  r.get(
    '/customers/export.csv',
    manage,
    asyncHandler(async (req, res) => {
      const f = parse(listQuery, req.query);
      const { csv, count } = await exportAgencyCustomersCsv(agencyOf(req), f.q || undefined, f.sort);
      await audit(req, 'b2b.customer.export', undefined, { count, q: f.q || null });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="customers-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send('﻿' + csv);
    }),
  );
  r.post(
    '/customers',
    manage,
    asyncHandler(async (req, res) => {
      const row = await createAgencyCustomer(agencyOf(req), req.agencyUser!.id, parse(customerSchema, req.body));
      await audit(req, 'b2b.customer.create', { type: 'agency_customer', id: row.id });
      res.status(201).json(await getAgencyCustomer(agencyOf(req), row.id));
    }),
  );
  r.get(
    '/customers/:id',
    manage,
    asyncHandler(async (req, res) => {
      res.json(await getAgencyCustomer(agencyOf(req), String(req.params.id)));
    }),
  );
  r.patch(
    '/customers/:id',
    manage,
    asyncHandler(async (req, res) => {
      const row = await updateAgencyCustomer(agencyOf(req), String(req.params.id), parse(customerSchema, req.body));
      await audit(req, 'b2b.customer.update', { type: 'agency_customer', id: row.id });
      res.json(await getAgencyCustomer(agencyOf(req), row.id));
    }),
  );
  r.delete(
    '/customers/:id',
    manage,
    asyncHandler(async (req, res) => {
      const c = await deleteAgencyCustomer(agencyOf(req), String(req.params.id));
      await audit(req, 'b2b.customer.delete', { type: 'agency_customer', id: c.id });
      res.status(204).end();
    }),
  );

  // ---------------- travellers
  r.post(
    '/customers/:id/travellers',
    manage,
    asyncHandler(async (req, res) => {
      const t = await addAgencyTraveller(agencyOf(req), String(req.params.id), parse(travellerSchema, req.body));
      await audit(req, 'b2b.customer.traveller.create', { type: 'agency_customer', id: String(req.params.id) }, { travellerId: t.id });
      res.status(201).json({ traveller: t });
    }),
  );
  r.patch(
    '/customers/:id/travellers/:travellerId',
    manage,
    asyncHandler(async (req, res) => {
      const t = await updateAgencyTraveller(agencyOf(req), String(req.params.id), String(req.params.travellerId), parse(travellerSchema, req.body));
      await audit(req, 'b2b.customer.traveller.update', { type: 'agency_customer', id: String(req.params.id) }, { travellerId: t.id });
      res.json({ traveller: t });
    }),
  );
  r.delete(
    '/customers/:id/travellers/:travellerId',
    manage,
    asyncHandler(async (req, res) => {
      await deleteAgencyTraveller(agencyOf(req), String(req.params.id), String(req.params.travellerId));
      await audit(req, 'b2b.customer.traveller.delete', { type: 'agency_customer', id: String(req.params.id) }, { travellerId: String(req.params.travellerId) });
      res.status(204).end();
    }),
  );
  /** The full ID number. A POST, so it is never cached or prefetched; every look is audited. */
  r.post(
    '/customers/:id/travellers/:travellerId/document',
    manage,
    revealLimiter,
    asyncHandler(async (req, res) => {
      const d = await revealTravellerDocument(agencyOf(req), String(req.params.id), String(req.params.travellerId));
      await audit(req, 'b2b.customer.document.view', { type: 'agency_customer', id: String(req.params.id) }, { travellerId: String(req.params.travellerId), documentType: d.type });
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ document: d });
    }),
  );
  return r;
}
