import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { CABIN_CLASSES, CORPORATE_REPORT_GROUPS, EMPLOYEE_DOCUMENT_TYPES, OFFERING_CODES, POLICY_CAP_PRODUCTS, TRAVELLER_TITLES, TRIP_APPROVAL_STATUSES, type Permission } from '@yatrahyve/shared';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import { agencyBooking } from '../modules/b2b/b2b-bookings.service';
import {
  approverCandidates,
  createEmployee,
  deleteDepartment,
  deletePolicy,
  getEmployee,
  getSettings,
  listCostCentres,
  listDepartments,
  listEmployees,
  listPolicies,
  revealEmployeeDocument,
  saveCostCentre,
  saveDepartment,
  savePolicy,
  saveSettings,
  updateEmployee,
} from '../modules/corporate/corporate-setup.service';
import { decideTrip, giveReason, listTrips, tripForBooking } from '../modules/corporate/corporate-trips.service';
import { corporateInvoiceCsv, corporateReport, corporateReportCsv, getCorporateInvoice, listCorporateInvoices, renderCorporateInvoicePdf } from '../modules/corporate/corporate-billing.service';

/**
 * Corporate travel in YatraHyve Business (7.7), mounted under /api/b2b/corporate. Company accounts only: for a
 * travel agency these routes are 404. Always the signed-in user's own company.
 * - Set-up (employees, policies, departments, cost centres, settings): reading needs any of booking, approving,
 *   reports or `b2b.corporate.manage`; changing needs `b2b.corporate.manage`.
 * - Trips: listing needs `b2b.booking.view` or `b2b.trip.approve`; deciding needs `b2b.trip.approve`.
 * - Reports: `b2b.report.view`. Invoices: `b2b.wallet.view` or `b2b.report.view`.
 */
const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const day = z.iso
  .date()
  .nullish()
  .or(z.literal('').transform(() => null));

const employeeBody = z.object({
  employeeCode: optional(30),
  title: z.enum(TRAVELLER_TITLES),
  firstName: text(40),
  lastName: text(40),
  gender: z.enum(['MALE', 'FEMALE']),
  dateOfBirth: day,
  nationality: z.string().trim().length(2),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email()
    .nullish()
    .or(z.literal('').transform(() => null)),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s]{6,20}$/, 'Enter a valid phone number')
    .nullish()
    .or(z.literal('').transform(() => null)),
  departmentId: uuid.nullish(),
  costCentreId: uuid.nullish(),
  policyId: uuid.nullish(),
  documentType: z.enum(EMPLOYEE_DOCUMENT_TYPES).nullish(),
  documentNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9\s-]{4,30}$/, 'Enter a valid document number')
    .nullish()
    .or(z.literal('').transform(() => null)),
  documentCountry: z.string().trim().length(2).nullish(),
  documentExpiry: day,
  active: z.boolean().optional(),
});

const policyBody = z.object({
  name: text(80),
  description: optional(500),
  products: z.array(z.enum(OFFERING_CODES as [string, ...string[]])).min(1),
  maxCabin: z.enum(CABIN_CLASSES).nullish(),
  maxHotelStars: z.number().int().min(1).max(5).nullish(),
  priceCaps: z.partialRecord(z.enum(POLICY_CAP_PRODUCTS), z.number().positive().max(10_000_000)).optional(),
  minLeadDays: z.number().int().min(0).max(365).nullish(),
});

const settingsBody = z.object({
  purposes: z.array(z.string().trim().min(1).max(120)).max(30),
  requirePurpose: z.boolean(),
  requireCostCentre: z.boolean(),
  defaultPolicyId: uuid.nullable(),
  approvalLevels: z.array(z.array(uuid).max(10)).max(5),
  paymentTermsDays: z.number().int().min(0).max(90),
});

function send(res: Response, name: string, type: string, body: string | Buffer) {
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(body);
}

export function corporateRoutes(): Router {
  const r = Router();
  const me = (req: Request) => ({ companyId: req.agencyUser!.agency.id, userId: req.agencyUser!.id, code: req.agencyUser!.agency.code });
  const id = (req: Request) => parse(uuid, req.params.id);
  const READ: Permission[] = ['b2b.corporate.manage', 'b2b.booking.create', 'b2b.trip.approve', 'b2b.report.view'];
  const read = requireAgency(...READ);
  const manage = requireAgency('b2b.corporate.manage');

  // Company accounts only; the guards above have already signed the user in.
  const company = (req: Request, _res: Response, next: NextFunction) => {
    if (req.agencyUser?.agency.accountType !== 'CORPORATE') return next(new AppError('NOT_FOUND', 'This is for company accounts'));
    next();
  };
  const g = (...perms: Permission[]) => [requireAgency(...perms), company];

  // ---------------- what the booking form and set-up pages need
  r.get(
    '/overview',
    read,
    company,
    asyncHandler(async (req, res) => {
      const { companyId } = me(req);
      const [settings, departments, costCentres, policies] = await Promise.all([getSettings(companyId), listDepartments(companyId), listCostCentres(companyId), listPolicies(companyId)]);
      res.json({ settings, departments, costCentres, policies });
    }),
  );

  // ---------------- settings
  r.get('/settings', read, company, asyncHandler(async (req, res) => res.json({ settings: await getSettings(me(req).companyId), approvers: await approverCandidates(me(req).companyId) })));
  r.put(
    '/settings',
    manage,
    company,
    asyncHandler(async (req, res) => {
      const b = parse(settingsBody, req.body);
      const settings = await saveSettings(me(req).companyId, b);
      await audit(req, 'b2b.corporate.settings', { type: 'agency', id: me(req).companyId }, { levels: b.approvalLevels.length, purposes: b.purposes.length });
      res.json({ settings });
    }),
  );

  // ---------------- departments and cost centres
  const departmentBody = z.object({ name: text(80), approverId: uuid.nullish() });
  r.post(
    '/departments',
    manage,
    company,
    asyncHandler(async (req, res) => {
      const department = await saveDepartment(me(req).companyId, null, parse(departmentBody, req.body));
      await audit(req, 'b2b.corporate.department.create', { type: 'corporate_department', id: department.id });
      res.status(201).json({ department });
    }),
  );
  r.put(
    '/departments/:id',
    manage,
    company,
    asyncHandler(async (req, res) => {
      const department = await saveDepartment(me(req).companyId, id(req), parse(departmentBody, req.body));
      await audit(req, 'b2b.corporate.department.update', { type: 'corporate_department', id: department.id });
      res.json({ department });
    }),
  );
  r.delete(
    '/departments/:id',
    manage,
    company,
    asyncHandler(async (req, res) => {
      await deleteDepartment(me(req).companyId, id(req));
      await audit(req, 'b2b.corporate.department.delete', { type: 'corporate_department', id: id(req) });
      res.status(204).end();
    }),
  );
  const costCentreBody = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9-]{1,20}$/, 'Letters, digits and hyphens, up to 20'), name: text(80), active: z.boolean().optional() });
  r.post(
    '/cost-centres',
    manage,
    company,
    asyncHandler(async (req, res) => {
      const costCentre = await saveCostCentre(me(req).companyId, null, parse(costCentreBody, req.body));
      await audit(req, 'b2b.corporate.cost_centre.create', { type: 'corporate_cost_centre', id: costCentre.id });
      res.status(201).json({ costCentre });
    }),
  );
  r.put(
    '/cost-centres/:id',
    manage,
    company,
    asyncHandler(async (req, res) => {
      const costCentre = await saveCostCentre(me(req).companyId, id(req), parse(costCentreBody, req.body));
      await audit(req, 'b2b.corporate.cost_centre.update', { type: 'corporate_cost_centre', id: costCentre.id });
      res.json({ costCentre });
    }),
  );

  // ---------------- travel policies
  r.get('/policies', read, company, asyncHandler(async (req, res) => res.json({ policies: await listPolicies(me(req).companyId) })));
  r.post(
    '/policies',
    manage,
    company,
    asyncHandler(async (req, res) => {
      const policy = await savePolicy(me(req).companyId, null, parse(policyBody, req.body) as never);
      await audit(req, 'b2b.corporate.policy.create', { type: 'corporate_policy', id: policy.id });
      res.status(201).json({ policy });
    }),
  );
  r.put(
    '/policies/:id',
    manage,
    company,
    asyncHandler(async (req, res) => {
      const policy = await savePolicy(me(req).companyId, id(req), parse(policyBody, req.body) as never);
      await audit(req, 'b2b.corporate.policy.update', { type: 'corporate_policy', id: policy.id });
      res.json({ policy });
    }),
  );
  r.delete(
    '/policies/:id',
    manage,
    company,
    asyncHandler(async (req, res) => {
      await deletePolicy(me(req).companyId, id(req));
      await audit(req, 'b2b.corporate.policy.delete', { type: 'corporate_policy', id: id(req) });
      res.status(204).end();
    }),
  );

  // ---------------- employees
  r.get(
    '/employees',
    read,
    company,
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ q: z.string().trim().max(80).optional(), department: uuid.optional(), active: z.enum(['true', 'false']).optional() }), req.query);
      res.json({ employees: await listEmployees(me(req).companyId, { q: q.q || undefined, departmentId: q.department, active: q.active === undefined ? undefined : q.active === 'true' }) });
    }),
  );
  r.get('/employees/:id', read, company, asyncHandler(async (req, res) => res.json({ employee: await getEmployee(me(req).companyId, id(req)) })));
  r.post(
    '/employees',
    manage,
    company,
    limiter(60 * 60_000, 300),
    asyncHandler(async (req, res) => {
      const employee = await createEmployee(me(req).companyId, parse(employeeBody, req.body));
      await audit(req, 'b2b.corporate.employee.create', { type: 'corporate_employee', id: employee.id });
      res.status(201).json({ employee });
    }),
  );
  r.put(
    '/employees/:id',
    manage,
    company,
    asyncHandler(async (req, res) => {
      const b = parse(employeeBody, req.body);
      const employee = await updateEmployee(me(req).companyId, id(req), b);
      await audit(req, 'b2b.corporate.employee.update', { type: 'corporate_employee', id: employee.id }, { documentChanged: !!b.documentNumber, active: employee.active });
      res.json({ employee });
    }),
  );
  /** The full ID number: audited, rate-limited. */
  r.post(
    '/employees/:id/document',
    manage,
    company,
    limiter(60 * 60_000, 60),
    asyncHandler(async (req, res) => {
      const doc = await revealEmployeeDocument(me(req).companyId, id(req));
      await audit(req, 'b2b.corporate.employee.document_view', { type: 'corporate_employee', id: id(req) });
      res.json({ document: doc });
    }),
  );

  // ---------------- trips and approvals
  r.get(
    '/trips',
    ...g('b2b.booking.view', 'b2b.trip.approve'),
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ status: z.enum(TRIP_APPROVAL_STATUSES).optional(), awaiting: z.literal('me').optional(), page: z.coerce.number().int().min(1).max(1000).default(1) }), req.query);
      res.json(await listTrips(me(req).companyId, { status: q.status, awaitingMe: q.awaiting ? me(req).userId : undefined, page: q.page }));
    }),
  );
  const tripOf = async (req: Request) => {
    const b = await agencyBooking(me(req).companyId, String(req.params.ref));
    return b;
  };
  r.post(
    '/trips/:ref/reason',
    ...g('b2b.booking.create'),
    asyncHandler(async (req, res) => {
      const { reason } = parse(z.object({ reason: text(500) }), req.body);
      const b = await tripOf(req);
      await giveReason(me(req).companyId, b.id, me(req).userId, reason);
      await audit(req, 'b2b.corporate.trip.reason', { type: 'booking', id: b.id });
      res.json({ trip: await tripForBooking(me(req).companyId, b.id) });
    }),
  );
  r.post(
    '/trips/:ref/decision',
    ...g('b2b.trip.approve'),
    limiter(60_000, 30),
    asyncHandler(async (req, res) => {
      const { approved, note } = parse(z.object({ approved: z.boolean(), note: optional(500) }), req.body);
      const b = await tripOf(req);
      const t = await decideTrip(req.ctx, me(req).companyId, b.id, me(req).userId, approved, note);
      await audit(req, approved ? 'b2b.corporate.trip.approve' : 'b2b.corporate.trip.decline', { type: 'booking', id: b.id }, { status: t.status, note });
      res.json({ trip: await tripForBooking(me(req).companyId, b.id) });
    }),
  );

  // ---------------- reports
  r.get(
    '/reports',
    ...g('b2b.report.view'),
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ by: z.enum(CORPORATE_REPORT_GROUPS).default('employee'), from: z.iso.date().optional(), to: z.iso.date().optional(), format: z.enum(['json', 'csv']).default('json') }), req.query);
      const report = await corporateReport(me(req).companyId, q);
      if (q.format === 'csv') {
        await audit(req, 'b2b.corporate.report.export', { type: 'agency', id: me(req).companyId }, { by: q.by, from: report.from, to: report.to });
        return send(res, `trips-by-${q.by}-${report.from}-to-${report.to}.csv`, 'text/csv; charset=utf-8', corporateReportCsv(report));
      }
      res.json({ report });
    }),
  );

  // ---------------- monthly invoices
  r.get('/invoices', ...g('b2b.wallet.view', 'b2b.report.view'), asyncHandler(async (req, res) => res.json({ invoices: await listCorporateInvoices(me(req).companyId) })));
  r.get('/invoices/:id', ...g('b2b.wallet.view', 'b2b.report.view'), asyncHandler(async (req, res) => res.json(await getCorporateInvoice(id(req), me(req).companyId))));
  r.get(
    '/invoices/:id/:file',
    ...g('b2b.wallet.view', 'b2b.report.view'),
    asyncHandler(async (req, res) => {
      const file = parse(z.enum(['pdf', 'csv']), req.params.file);
      const d = await getCorporateInvoice(id(req), me(req).companyId);
      if (file === 'csv') return send(res, `${d.invoice.number}.csv`, 'text/csv; charset=utf-8', corporateInvoiceCsv(d.invoice));
      send(res, `${d.invoice.number}.pdf`, 'application/pdf', await renderCorporateInvoicePdf(d));
    }),
  );

  return r;
}
