import { Router } from 'express';
import { z } from 'zod';
import { FX_CURRENCIES, FX_LIMITS, OFFERING_CODES } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { requirePermission } from '../modules/identity/staff-auth';
import { exchangeRatesOverview, rateHistory, requestRate } from '../modules/finance/exchange-rates.service';
import { catalog, productSwitchViews, setProductSwitch } from '../modules/products/products.service';

/** Operations (6.1): product switches under /api/admin/products, exchange rates under /api/admin/exchange-rates. */
export function adminProductRoutes() {
  const r = Router();

  r.get(
    '/products',
    requirePermission('supplier.view'),
    asyncHandler(async (req, res) => res.json({ products: await productSwitchViews(req.ctx) })),
  );

  r.put(
    '/products/:code',
    requirePermission('product.manage'),
    asyncHandler(async (req, res) => {
      const code = parse(z.enum(OFFERING_CODES as [string, ...string[]]), req.params.code) as (typeof OFFERING_CODES)[number];
      const b = parse(z.object({ B2C: z.boolean().optional(), B2B: z.boolean().optional(), note: z.string().trim().max(300).optional() }).strict(), req.body);
      res.json({ product: await setProductSwitch(req, code, { B2C: b.B2C, B2B: b.B2B, note: b.note || null }) });
    }),
  );

  r.get(
    '/exchange-rates',
    requirePermission('finance.ledger.view'),
    asyncHandler(async (_req, res) => res.json(await exchangeRatesOverview())),
  );

  r.get(
    '/exchange-rates/:currency',
    requirePermission('finance.ledger.view'),
    asyncHandler(async (req, res) => res.json({ history: await rateHistory(parse(z.enum(FX_CURRENCIES), req.params.currency)) })),
  );

  /** Set a rate. Maker-checker (`finance.fx.set`): 202 while it waits for a second person. */
  r.post(
    '/exchange-rates',
    requirePermission('finance.fx.manage'),
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            currency: z.enum(FX_CURRENCIES),
            rate: z.number().positive().max(100_000).multipleOf(0.0001),
            bufferPercent: z.number().min(0).max(FX_LIMITS.maxBufferPercent).multipleOf(0.01),
            maxAgeDays: z.number().int().min(FX_LIMITS.minMaxAgeDays).max(FX_LIMITS.maxMaxAgeDays).default(FX_LIMITS.defaultMaxAgeDays),
            source: z.string().trim().min(2).max(120),
            note: z.string().trim().max(300).optional(),
          })
          .strict(),
        req.body,
      );
      const out = await requestRate(req, { ...b, note: b.note || null });
      await audit(req, 'finance.fx.request', { type: 'exchange_rate', id: b.currency }, { rate: b.rate, bufferPercent: b.bufferPercent, maxAgeDays: b.maxAgeDays, source: b.source, outcome: out.status });
      if (out.status === 'PENDING_APPROVAL') return res.status(202).json({ status: out.status, approval: out.approval });
      res.json({ status: out.status, result: out.result });
    }),
  );

  return r;
}

/** Public (6.1): what the consumer site sells right now. */
export function publicProductRoutes() {
  const r = Router();
  r.get(
    '/products',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json({ products: await catalog(req.ctx, 'B2C') });
    }),
  );
  return r;
}
