import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { AGENCY_MARKUP_PRODUCTS, CHANNELS, COUPON_REDEMPTION_STATUSES, COUPON_STATUSES, PRICING_CALCS, PRICING_PAX_TYPES, PRICING_RULE_KINDS, PRICING_RULE_STATUSES, PRODUCT_TYPES } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { couponRedemptions, getCoupon, getCouponLimits, listCoupons, redemptionsCsv, setCouponLimits } from '../modules/pricing/coupons.service';
import { AppError } from '../core/errors';
import { db, schema } from '../db/client';
import { effectiveLimits, listAgencyMarkups, markupLimitsView, outsideLimits, setMarkupLimit } from '../modules/b2b/agency-markup.service';
import { requirePermission } from '../modules/identity/staff-auth';
import { priceFlightOffer } from '../modules/pricing/engine';
import type { ProviderFare } from '../integrations/airlines/types';
import {
  createRule,
  deleteDraft,
  duplicateRule,
  getRuleView,
  listRules,
  loadRulesFor,
  requestRuleDecision,
  toSnapshot,
  updateRule,
} from '../modules/pricing/pricing.service';

const iata = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/);
const nullable = <T extends z.ZodTypeAny>(t: T) => t.nullish().transform((v) => v ?? null);
const money = z.number().min(0).max(1_000_000);

/** Draft rule body. Agency is given by its code (AGxxxxx) and stored by id. */
const ruleBody = z
  .object({
    name: z.string().trim().min(3).max(120),
    description: nullable(z.string().trim().max(1000)),
    kind: z.enum(PRICING_RULE_KINDS),
    calc: z.enum(PRICING_CALCS),
    value: z.number().min(0).max(1_000_000),
    minAmount: nullable(money),
    maxAmount: nullable(money),
    productType: z.enum(PRODUCT_TYPES).default('FLIGHT'),
    supplierCode: nullable(z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/)),
    channel: nullable(z.enum(CHANNELS)),
    agencyCode: nullable(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/)),
    includeBranch: z.boolean().default(false),
    paxType: nullable(z.enum(PRICING_PAX_TYPES)),
    origin: nullable(iata),
    destination: nullable(iata),
    validFrom: nullable(z.iso.datetime({ offset: true })),
    validTo: nullable(z.iso.datetime({ offset: true })),
    priority: z.number().int().min(-1000).max(1000).default(0),
  })
  .strict();

async function agencyIdFor(code: string | null): Promise<string | null> {
  if (!code) return null;
  const [a] = await db().select({ id: schema.agencies.id }).from(schema.agencies).where(eq(schema.agencies.code, code));
  if (!a) throw new AppError('VALIDATION_ERROR', `No agency with code ${code}`);
  return a.id;
}

async function toInput(body: unknown, knownSupplier: (c: string) => boolean) {
  const { agencyCode, ...b } = parse(ruleBody, body);
  if (b.supplierCode && !knownSupplier(b.supplierCode)) throw new AppError('VALIDATION_ERROR', `Unknown supplier ${b.supplierCode}`);
  return { ...b, agencyId: await agencyIdFor(agencyCode) };
}

const id = z.string().uuid();
const decisionBody = z.object({ note: z.string().trim().max(500).optional() }).strict();

/** Operations → Pricing (mounted under /api/admin/pricing). */
export function pricingRoutes(): Router {
  const r = Router();
  const view = requirePermission('pricing.view', 'pricing.manage');
  const manage = requirePermission('pricing.manage');

  r.get(
    '/rules',
    view,
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ status: z.enum(PRICING_RULE_STATUSES).optional(), productType: z.enum(PRODUCT_TYPES).optional(), agencyId: z.string().uuid().optional() }), req.query);
      res.json({ rules: await listRules(q) });
    }),
  );

  r.get(
    '/rules/:id',
    view,
    asyncHandler(async (req, res) => res.json({ rule: await getRuleView(parse(id, req.params.id)) })),
  );

  r.post(
    '/rules',
    manage,
    asyncHandler(async (req, res) => {
      const input = await toInput(req.body, (c) => req.ctx.suppliers.isKnown(c));
      res.status(201).json({ rule: await createRule(req, input) });
    }),
  );

  r.put(
    '/rules/:id',
    manage,
    asyncHandler(async (req, res) => {
      const input = await toInput(req.body, (c) => req.ctx.suppliers.isKnown(c));
      res.json({ rule: await updateRule(req, parse(id, req.params.id), input) });
    }),
  );

  r.delete(
    '/rules/:id',
    manage,
    asyncHandler(async (req, res) => {
      await deleteDraft(req, parse(id, req.params.id));
      res.json({ ok: true });
    }),
  );

  r.post(
    '/rules/:id/duplicate',
    manage,
    asyncHandler(async (req, res) => res.status(201).json({ rule: await duplicateRule(req, parse(id, req.params.id)) })),
  );

  for (const op of ['publish', 'retire'] as const) {
    r.post(
      `/rules/:id/${op}`,
      manage,
      asyncHandler(async (req, res) => {
        const ruleId = parse(id, req.params.id);
        const body = parse(decisionBody, req.body ?? {});
        const out = await requestRuleDecision(req, ruleId, op, body.note ?? null);
        if (out.status === 'PENDING_APPROVAL') return res.status(202).json({ status: out.status, approval: out.approval, rule: await getRuleView(ruleId) });
        res.json({ status: out.status, rule: await getRuleView(ruleId) });
      }),
    );
  }

  /**
   * Price a sample flight fare with the live rules, optionally as if one draft were live too.
   * Nothing is stored; this is what Operations uses to check a rule before asking for approval.
   */
  r.post(
    '/preview',
    view,
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            supplierCode: z.string().trim().toLowerCase().default('buddha-air'),
            channel: z.enum(CHANNELS).default('B2C'),
            agencyCode: nullable(z.string().trim().toUpperCase().max(20)),
            origin: iata,
            destination: iata,
            adults: z.number().int().min(1).max(9).default(1),
            children: z.number().int().min(0).max(9).default(0),
            fareCharge: money,
            surcharge: money.default(0),
            psc: money.default(0),
            childFareCharge: nullable(money),
            at: nullable(z.iso.datetime({ offset: true })),
            includeDraftId: nullable(z.string().uuid()),
          })
          .strict(),
        req.body,
      );
      if (b.channel === 'B2C' && b.agencyCode) throw new AppError('VALIDATION_ERROR', 'An agency can only be given for B2B');
      const agencyId = b.channel === 'B2B' ? await agencyIdFor(b.agencyCode) : null;
      const rules = await loadRulesFor({ productType: 'FLIGHT', channel: b.channel, agencyId, supplierCode: b.supplierCode });
      if (b.includeDraftId) {
        const [d] = await db().select().from(schema.pricingRules).where(eq(schema.pricingRules.id, b.includeDraftId));
        if (!d || d.status !== 'DRAFT') throw new AppError('VALIDATION_ERROR', 'That rule is not a draft');
        // Treat the draft as just published, so it wins ties against older rules the way it would when live.
        rules.push({ ...toSnapshot(d), publishedAt: new Date().toISOString() });
      }
      const fares: ProviderFare[] = [{ paxType: 'ADULT', fareCharge: b.fareCharge, surcharge: b.surcharge, psc: b.psc, taxRegime: null }];
      if (b.children) fares.push({ paxType: 'CHILD', fareCharge: b.childFareCharge ?? b.fareCharge, surcharge: b.surcharge, psc: b.psc, taxRegime: null });
      const priced = priceFlightOffer(
        { origin: b.origin, destination: b.destination, fareType: null, fares },
        { adults: b.adults, children: b.children },
        {
          gstSectors: req.ctx.env.BUDDHA_AIR_GST_SECTORS,
          rules,
          context: { productType: 'FLIGHT', channel: b.channel, agencyId, supplierCode: b.supplierCode, origin: b.origin, destination: b.destination, at: b.at ? new Date(b.at) : new Date() },
        },
      );
      res.json({ preview: priced });
    }),
  );

  // ---------------- agency markup limits (5.4)

  /** The least and most agencies may add as their own markup: the default for all, and per-agency limits. */
  r.get(
    '/markup-limits',
    view,
    asyncHandler(async (_req, res) => res.json(await markupLimitsView())),
  );
  /** Set the limits for one agency (`agencyId`) or the default for all (`agencyId: null`); `limit: null` removes them. */
  r.put(
    '/markup-limits',
    manage,
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            agencyId: z.string().uuid().nullable(),
            productType: z.enum(AGENCY_MARKUP_PRODUCTS),
            limit: z
              .object({ minAmount: z.number().min(0).max(100_000), maxAmount: z.number().min(0).max(100_000) })
              .strict()
              .refine((l) => l.maxAmount >= l.minAmount, { path: ['maxAmount'], message: 'The maximum can’t be less than the minimum' })
              .nullable(),
          })
          .strict(),
        req.body,
      );
      const { before, after } = await setMarkupLimit(b, req.staff!.id);
      await audit(req, 'pricing.markup_limits.update', { type: 'agency_markup_limit', id: `${b.agencyId ?? 'default'}:${b.productType}` }, { agencyId: b.agencyId, productType: b.productType, before, after });
      res.json({ limit: after, ...(await markupLimitsView()) });
    }),
  );
  /** An agency's own markups (read-only here) and the limits that apply to it. */
  r.get(
    '/agencies/:id/markups',
    view,
    asyncHandler(async (req, res) => {
      const agencyId = parse(id, req.params.id);
      const [markups, limits] = await Promise.all([listAgencyMarkups(agencyId), effectiveLimits(agencyId)]);
      res.json({ markups, limits, outsideLimits: outsideLimits(markups, limits) });
    }),
  );

  // ---------------- coupons (4.1): read-only here; marketing creates them in the CMS (4.2)

  /** Limits on every coupon marketing creates (4.2). Checked when a coupon is approved or published. */
  r.get(
    '/coupon-limits',
    view,
    asyncHandler(async (_req, res) => res.json({ limits: await getCouponLimits() })),
  );

  r.put(
    '/coupon-limits',
    manage,
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            maxPercent: z.number().gt(0).max(100),
            maxDiscountPerBooking: z.number().positive().max(1_000_000).nullable(),
            maxBudget: z.number().positive().max(100_000_000).nullable(),
          })
          .strict(),
        req.body,
      );
      const before = await getCouponLimits();
      const limits = await setCouponLimits(b, req.staff!.id);
      await audit(req, 'pricing.coupon_limits.update', { type: 'coupon_limits', id: 'default' }, {
        before: { maxPercent: before.maxPercent, maxDiscountPerBooking: before.maxDiscountPerBooking, maxBudget: before.maxBudget },
        after: b,
      });
      res.json({ limits });
    }),
  );

  r.get(
    '/coupons',
    view,
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ status: z.enum(COUPON_STATUSES).optional(), q: z.string().trim().max(60).optional() }), req.query);
      res.json({ coupons: await listCoupons(q) });
    }),
  );

  r.get(
    '/coupons/:id',
    view,
    asyncHandler(async (req, res) => {
      const couponId = parse(id, req.params.id);
      const { status } = parse(z.object({ status: z.enum(COUPON_REDEMPTION_STATUSES).optional() }), req.query);
      const coupon = await getCoupon(couponId);
      const redemptions = await couponRedemptions({ couponId, status });
      if (req.query.format === 'csv') {
        const all = await couponRedemptions({ couponId, status }, 50_000);
        await audit(req, 'pricing.coupon.export', { type: 'coupon', id: couponId }, { code: coupon.code, rows: all.length });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="coupon-${coupon.code}-uses.csv"`);
        return res.send(redemptionsCsv(all));
      }
      res.json({ coupon, redemptions });
    }),
  );

  return r;
}
