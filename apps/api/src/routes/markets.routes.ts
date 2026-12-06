import { Router } from 'express';
import { z } from 'zod';
import { LOCALES, MARKET_CURRENCIES, PAYMENT_METHOD_INFO } from '@yatrahyve/shared';
import { asyncHandler, parse } from '../core/http';
import { requirePermission } from '../modules/identity/staff-auth';
import { adminMarkets, createMarket, publicMarkets, updateMarket } from '../modules/markets/markets.service';

const CONSUMER_METHODS = Object.entries(PAYMENT_METHOD_INFO)
  .filter(([, i]) => i.channels.includes('B2C'))
  .map(([code]) => code) as [string, ...string[]];
const path = z
  .string()
  .trim()
  .regex(/^\/[a-z0-9][a-z0-9\-/]*$/, 'Use a site path such as /terms-and-conditions')
  .max(120);

const marketBody = z
  .object({
    name: z.string().trim().min(2, 'Enter the country name').max(80),
    active: z.boolean(),
    isDefault: z.boolean(),
    defaultLanguage: z.enum(LOCALES),
    currencies: z.array(z.enum(MARKET_CURRENCIES)).min(1, 'Choose at least one currency').max(6, 'At most six currencies'),
    paymentMethods: z.array(z.enum(CONSUMER_METHODS)).min(1, 'Choose at least one payment method, or offer them all').nullable(),
    phoneCode: z.string().trim().regex(/^\+\d{1,4}$/, 'A calling code such as +977'),
    phoneExample: z.string().trim().min(4).max(30),
    legal: z.object({ terms: path, privacy: path, refunds: path }).strict(),
    sortOrder: z.number().int().min(0).max(10_000).default(0),
  })
  .strict();

/** Operations (7.2): Markets. */
export function adminMarketRoutes() {
  const r = Router();
  r.get(
    '/markets',
    requirePermission('market.manage'),
    asyncHandler(async (_req, res) => res.json({ markets: await adminMarkets() })),
  );
  r.post(
    '/markets',
    requirePermission('market.manage'),
    asyncHandler(async (req, res) => {
      const b = parse(marketBody.extend({ code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'A two-letter country code such as IN') }), req.body);
      const { code, ...input } = b;
      res.status(201).json({ market: await createMarket(req, code, input) });
    }),
  );
  r.put(
    '/markets/:code',
    requirePermission('market.manage'),
    asyncHandler(async (req, res) => {
      const code = parse(z.string().regex(/^[A-Z]{2}$/), req.params.code);
      const { expectedUpdatedAt, ...input } = parse(marketBody.extend({ expectedUpdatedAt: z.string().datetime().optional() }), req.body);
      res.json({ market: await updateMarket(req, code, input, expectedUpdatedAt) });
    }),
  );
  return r;
}

/** Public (7.2): the active markets and the display rates. */
export function publicMarketRoutes() {
  const r = Router();
  r.get(
    '/markets',
    asyncHandler(async (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json(await publicMarkets());
    }),
  );
  return r;
}
