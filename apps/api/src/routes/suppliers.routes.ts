import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, audit, parse } from '../core/http';
import { AppError } from '../core/errors';
import { requirePermission } from '../modules/identity/staff-auth';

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
      res.json({ suppliers: await req.ctx.suppliers.views(), credentialStorage: req.ctx.suppliers.box.available });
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

  return r;
}
