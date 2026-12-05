import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, audit, parse } from '../core/http';
import { AppError } from '../core/errors';
import { requirePermission } from '../modules/identity/staff-auth';
import {
  SETTLEMENT_CYCLES,
  FX_CURRENCIES,
  SETTLEMENT_MODELS,
  SUPPLIER_CONTACT_ROLES,
  SUPPLIER_VERIFICATION_STATUSES,
} from '@yatrahyve/shared';
import {
  addAgreement,
  addContact,
  deleteContact,
  managementSummaries,
  managementView,
  pauseRoute,
  resumeRoute,
  setVerification,
  updateAgreement,
  updateContact,
  updateProfile,
  updateSettlement,
} from '../modules/suppliers/supplier-admin.service';

const code = z.string().regex(/^[a-z0-9-]{2,40}$/);

/** Operations → Suppliers (mounted under /api/admin/suppliers). Credential values are write-only. */
export function supplierRoutes(): Router {
  const r = Router();

  const known = (c: string, ctx: { suppliers: { isKnown(c: string): boolean } }) => {
    if (!ctx.suppliers.isKnown(c)) throw new AppError('NOT_FOUND', 'Supplier not found');
    return c;
  };

  r.get(
    '/',
    requirePermission('supplier.view'),
    asyncHandler(async (req, res) => {
      await req.ctx.suppliers.refreshIfChanged();
      res.json({ suppliers: await req.ctx.suppliers.views(), credentialStorage: req.ctx.suppliers.box.available, management: await managementSummaries() });
    }),
  );

  r.get(
    '/:code/health',
    requirePermission('supplier.view'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      res.json({ history: await req.ctx.suppliers.history(c) });
    }),
  );

  r.patch(
    '/:code',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const body = parse(
        z
          .object({
            enabled: z.boolean().optional(),
            priority: z.number().int().min(0).max(1000).optional(),
            settings: z
              .object({
                ratePerMinute: z.number().int().min(1).max(10_000).optional(),
                breakerFailureThreshold: z.number().int().min(1).max(100).optional(),
                breakerCooldownSeconds: z.number().int().min(5).max(3600).optional(),
              })
              .strict()
              .optional(),
          })
          .strict(),
        req.body,
      );
      await req.ctx.suppliers.update(c, body, req.staff!.id);
      await audit(req, 'supplier.update', { type: 'supplier', id: c }, body);
      res.json({ supplier: (await req.ctx.suppliers.views()).find((s) => s.code === c) });
    }),
  );

  r.put(
    '/:code/credentials',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const { values } = parse(z.object({ values: z.record(z.string(), z.string().max(2000).nullable()) }).strict(), req.body);
      if (!Object.keys(values).length) throw new AppError('VALIDATION_ERROR', 'Nothing to change');
      const fields = await req.ctx.suppliers.setCredentials(c, values, req.staff!.id);
      // Field names only — never values.
      await audit(req, 'supplier.credentials.update', { type: 'supplier', id: c }, { fields, cleared: fields.filter((f) => values[f] === null || values[f] === '') });
      res.json({ supplier: (await req.ctx.suppliers.views()).find((s) => s.code === c) });
    }),
  );

  r.delete(
    '/:code/credentials',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      await req.ctx.suppliers.clearCredentials(c, req.staff!.id);
      await audit(req, 'supplier.credentials.clear', { type: 'supplier', id: c });
      res.json({ supplier: (await req.ctx.suppliers.views()).find((s) => s.code === c) });
    }),
  );

  r.post(
    '/:code/health-check',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const result = await req.ctx.suppliers.healthCheck(c);
      await audit(req, 'supplier.health_check', { type: 'supplier', id: c }, { ok: result.ok });
      res.json({ result, supplier: (await req.ctx.suppliers.views()).find((s) => s.code === c) });
    }),
  );

  r.post(
    '/:code/circuit/reset',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      req.ctx.suppliers.resetCircuit(c);
      await audit(req, 'supplier.circuit.reset', { type: 'supplier', id: c });
      res.json({ supplier: (await req.ctx.suppliers.views()).find((s) => s.code === c) });
    }),
  );

  // ---------------------------------------------------------------- supplier management (3.4)

  const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable();
  const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Not a real date');
  const routeCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, 'Use the route code, e.g. KTM');
  const id = z.string().uuid();
  const view = async (req: Parameters<Parameters<typeof asyncHandler>[0]>[0], c: string) => ({ management: await managementView(req.ctx, c) });

  r.get(
    '/:code/management',
    requirePermission('supplier.view'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      res.json(await view(req, c));
    }),
  );

  r.patch(
    '/:code/profile',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const body = parse(
        z
          .object({
            legalName: text(160).optional(),
            tradeName: text(120).optional(),
            registrationNumber: text(40).optional(),
            taxNumber: z.string().trim().regex(/^(\d{9})?$/, 'A PAN/VAT number is 9 digits').transform((v) => v || null).nullable().optional(),
            country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code').optional(),
            address: text(500).optional(),
            website: z.string().trim().max(200).refine((v) => !v || /^https:\/\/[^\s]+$/.test(v), 'Use a full https:// address').transform((v) => v || null).nullable().optional(),
            notes: text(2000).optional(),
          })
          .strict(),
        req.body,
      );
      if (!Object.keys(body).length) throw new AppError('VALIDATION_ERROR', 'Nothing to change');
      const fields = await updateProfile(c, body, req.staff!.id);
      await audit(req, 'supplier.profile.update', { type: 'supplier', id: c }, { fields });
      res.json(await view(req, c));
    }),
  );

  r.post(
    '/:code/verification',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const body = parse(z.object({ status: z.enum(SUPPLIER_VERIFICATION_STATUSES), note: z.string().trim().max(1000).optional() }).strict(), req.body);
      if (body.status === 'SUSPENDED' && (body.note ?? '').length < 5) throw new AppError('VALIDATION_ERROR', 'Say why the supplier is suspended (at least 5 characters)');
      const r2 = await setVerification(req.ctx, c, body.status, body.note || null, req.staff!.id);
      await audit(req, 'supplier.verification', { type: 'supplier', id: c }, { from: r2.before, to: body.status, note: body.note || null, disabled: r2.disabled });
      res.json(await view(req, c));
    }),
  );

  r.patch(
    '/:code/settlement',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const body = parse(
        z
          .object({
            model: z.enum(SETTLEMENT_MODELS).nullable().optional(),
            cycle: z.enum(SETTLEMENT_CYCLES).nullable().optional(),
            paymentTermsDays: z.number().int().min(0).max(120).nullable().optional(),
            creditLimit: z.number().min(0).max(1_000_000_000).nullable().optional(),
            notes: text(2000).optional(),
            currency: z.enum(['NPR', ...FX_CURRENCIES]).optional(),
          })
          .strict(),
        req.body,
      );
      if (!Object.keys(body).length) throw new AppError('VALIDATION_ERROR', 'Nothing to change');
      await updateSettlement(c, body, req.staff!.id);
      await audit(req, 'supplier.settlement.update', { type: 'supplier', id: c }, body);
      res.json(await view(req, c));
    }),
  );

  const contactSchema = z.object({
    name: z.string().trim().min(2).max(120),
    role: z.enum(SUPPLIER_CONTACT_ROLES),
    email: z.string().trim().toLowerCase().email().max(254).nullable().optional().or(z.literal('').transform(() => null)),
    phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number').nullable().optional().or(z.literal('').transform(() => null)),
    isPrimary: z.boolean().optional(),
  });

  r.post(
    '/:code/contacts',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const body = parse(contactSchema.strict(), req.body);
      const contactId = await addContact(c, body);
      // Contact details are personal data: the audit log records which contact and its role only.
      await audit(req, 'supplier.contact.add', { type: 'supplier', id: c }, { contactId, role: body.role });
      res.status(201).json(await view(req, c));
    }),
  );

  r.patch(
    '/:code/contacts/:id',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const contactId = parse(id, req.params.id);
      const body = parse(contactSchema.partial().strict(), req.body);
      await updateContact(c, contactId, body);
      await audit(req, 'supplier.contact.update', { type: 'supplier', id: c }, { contactId, fields: Object.keys(body) });
      res.json(await view(req, c));
    }),
  );

  r.delete(
    '/:code/contacts/:id',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const contactId = parse(id, req.params.id);
      await deleteContact(c, contactId);
      await audit(req, 'supplier.contact.remove', { type: 'supplier', id: c }, { contactId });
      res.json(await view(req, c));
    }),
  );

  r.post(
    '/:code/agreements',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const body = parse(
        z
          .object({
            reference: z.string().trim().min(2).max(60),
            calc: z.enum(['FIXED', 'PERCENT']),
            value: z.number().min(0).max(100_000),
            capPerPax: z.number().min(0).max(100_000).nullable().optional(),
            paxType: z.enum(['ADULT', 'CHILD']).nullable().optional(),
            validFrom: isoDay,
            validTo: isoDay.nullable().optional(),
            notes: text(2000).optional(),
          })
          .strict()
          .refine((x) => x.calc === 'FIXED' || x.value <= 100, { message: 'A percentage must be 100 or less', path: ['value'] })
          .refine((x) => !x.validTo || x.validTo >= x.validFrom, { message: 'The end date must be on or after the start date', path: ['validTo'] }),
        req.body,
      );
      const agreementId = await addAgreement(c, body, req.staff!.id);
      await audit(req, 'supplier.agreement.add', { type: 'supplier', id: c }, { agreementId, ...body });
      res.status(201).json(await view(req, c));
    }),
  );

  r.patch(
    '/:code/agreements/:id',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const agreementId = parse(id, req.params.id);
      const body = parse(z.object({ validTo: isoDay.nullable().optional(), notes: text(2000).optional() }).strict(), req.body);
      if (!Object.keys(body).length) throw new AppError('VALIDATION_ERROR', 'Nothing to change');
      await updateAgreement(c, agreementId, body);
      await audit(req, 'supplier.agreement.update', { type: 'supplier', id: c }, { agreementId, ...body });
      res.json(await view(req, c));
    }),
  );

  r.post(
    '/:code/route-pauses',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const body = parse(z.object({ origin: routeCode, destination: routeCode, reason: z.string().trim().min(5, 'Say why (at least 5 characters)').max(500) }).strict(), req.body);
      const pauseId = await pauseRoute(req.ctx, c, body, req.staff!.id);
      await audit(req, 'supplier.route.pause', { type: 'supplier', id: c }, { pauseId, ...body });
      res.status(201).json(await view(req, c));
    }),
  );

  r.delete(
    '/:code/route-pauses/:id',
    requirePermission('supplier.manage'),
    asyncHandler(async (req, res) => {
      const c = known(parse(code, req.params.code), req.ctx);
      const p = await resumeRoute(req.ctx, c, parse(id, req.params.id), req.staff!.id);
      await audit(req, 'supplier.route.resume', { type: 'supplier', id: c }, { pauseId: p.id, origin: p.origin, destination: p.destination });
      res.json(await view(req, c));
    }),
  );

  return r;
}
