import { Router, type Request } from 'express';
import { z } from 'zod';
import { AGENCY_MARKUP_PRODUCTS, COMMISSION_STATES, MARKUP_APPLIES_TO, PRICING_CALCS, type PriceExplanation } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import { createAgencyMarkup, deleteAgencyMarkup, outsideLimits, updateAgencyMarkup } from '../modules/b2b/agency-markup.service';
import { agencyPricingOverview, commissionCsv, commissionReport, explainPrice } from '../modules/b2b/agency-pricing.service';
import { priceFlightSelection } from '../modules/bookings/booking.service';
import { priceBusTripFrom, searchBuses } from '../modules/buses/bus.service';
import { searchFlights } from '../modules/search/search.service';
import { flightSearchSchema } from './public.routes';
import { busSearchSchema } from './bus.routes';

/**
 * Agency pricing on YatraHyve Business (5.4), mounted under /api/b2b: the agency's commission rules, its own
 * markups (Agency Admin), a live price explained line by line, and commission tracking (Admin, Accountant).
 */
const ROUTE_CODE = z
  .union([z.literal(''), z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,40}$/, 'Use a place code')])
  .nullish()
  .transform((v) => v || null);

const markupSchema = z
  .object({
    productType: z.enum(AGENCY_MARKUP_PRODUCTS),
    origin: ROUTE_CODE,
    destination: ROUTE_CODE,
    calc: z.enum(PRICING_CALCS),
    value: z.coerce.number().min(0).max(100_000).multipleOf(0.01),
    active: z.boolean().optional(),
    appliesTo: z.enum(MARKUP_APPLIES_TO).optional(),
  })
  .strict()
  .refine((m) => !m.origin || m.origin !== m.destination, { path: ['destination'], message: 'Origin and destination must differ' })
  // Flights and buses: 3-letter airport / city codes. eSIM (6.2): a destination only (a country or region code).
  .refine((m) => m.productType === 'ESIM' || m.productType === 'HOTEL' || m.productType === 'TOUR' || m.productType === 'RENTAL' || [m.origin, m.destination].every((c) => !c || /^[A-Z]{3}$/.test(c)), { path: ['origin'], message: 'Use a 3-letter code' })
  .refine((m) => (m.productType !== 'ESIM' && m.productType !== 'HOTEL') || !m.origin, { path: ['origin'], message: 'An eSIM or hotel markup is set per destination only' })
  // Tours (6.5): one markup for every tour (per traveller).
  .refine((m) => m.productType !== 'TOUR' || (!m.origin && !m.destination), { path: ['destination'], message: 'A tour markup applies to every tour' })
  .refine((m) => m.productType !== 'RENTAL' || (!m.origin && !m.destination), { path: ['destination'], message: 'A rental markup applies to every vehicle' });

const checkSchema = z.discriminatedUnion('productType', [
  z.object({ productType: z.literal('FLIGHT'), origin: z.string(), destination: z.string(), date: z.string(), adults: z.coerce.number().default(1), children: z.coerce.number().default(0) }),
  z.object({ productType: z.literal('BUS'), origin: z.string(), destination: z.string(), date: z.string() }),
]);

const reportQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  state: z.enum(COMMISSION_STATES).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Nepal-time calendar day → the UTC instant it starts. */
const nepalDayStart = (d: string) => new Date(new Date(`${d}T00:00:00Z`).getTime() - 5.75 * 3600_000);
const nextDay = (d: string) => new Date(nepalDayStart(d).getTime() + 86_400_000);
const MAX_CHECK_RESULTS = 6;

export function agencyPricingRoutes(): Router {
  const r = Router();
  const agencyOf = (req: Request) => req.agencyUser!.agency.id;
  const canBranch = (req: Request) => req.agencyUser!.permissions.has('b2b.subagent.manage');
  const manage = requireAgency('b2b.markup.manage');
  const report = requireAgency('b2b.report.view');
  const checkLimiter = limiter(60_000, 10);

  /** Commissions, markups and limits: anyone who books or manages pricing or reports. */
  r.get(
    '/pricing',
    requireAgency('b2b.booking.create', 'b2b.markup.manage', 'b2b.report.view'),
    asyncHandler(async (req, res) => {
      const o = await agencyPricingOverview(agencyOf(req));
      res.json({ ...o, outsideLimits: outsideLimits(o.markups, o.limits) });
    }),
  );

  r.post(
    '/pricing/markups',
    manage,
    asyncHandler(async (req, res) => {
      const m = await createAgencyMarkup(agencyOf(req), req.agencyUser!.id, parse(markupSchema, req.body), canBranch(req));
      await audit(req, 'b2b.markup.create', { type: 'agency_markup', id: m.id }, { after: m });
      res.status(201).json(m);
    }),
  );
  r.patch(
    '/pricing/markups/:id',
    manage,
    asyncHandler(async (req, res) => {
      const { before, after } = await updateAgencyMarkup(agencyOf(req), req.agencyUser!.id, parse(z.string().uuid(), req.params.id), parse(markupSchema, req.body), canBranch(req));
      await audit(req, 'b2b.markup.update', { type: 'agency_markup', id: after.id }, { before, after });
      res.json(after);
    }),
  );
  r.delete(
    '/pricing/markups/:id',
    manage,
    asyncHandler(async (req, res) => {
      const m = await deleteAgencyMarkup(agencyOf(req), parse(z.string().uuid(), req.params.id), canBranch(req));
      await audit(req, 'b2b.markup.delete', { type: 'agency_markup', id: m.id }, { before: m });
      res.status(204).end();
    }),
  );

  /** A live search, the cheapest few results explained line by line with the agency's own rules and markup. */
  r.post(
    '/pricing/check',
    requireAgency('b2b.booking.create', 'b2b.markup.manage'),
    checkLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(checkSchema, req.body);
      const sale = { channel: 'B2B' as const, agencyId: agencyOf(req) };
      const owner = { ...sale, agencyUserId: req.agencyUser!.id, agencyCustomerId: null };
      const out: PriceExplanation[] = [];
      let warnings: string[] = [];
      if (body.productType === 'FLIGHT') {
        const q = parse(flightSearchSchema, { origin: body.origin, destination: body.destination, departureDate: body.date, tripType: 'ONE_WAY', adults: body.adults, children: body.children });
        const s = await searchFlights(req.ctx, { ...q, returnDate: null }, null, sale);
        warnings = [...s.warnings, ...s.providerErrors.map((e) => e.message)];
        const pax = `${q.adults} adult${q.adults === 1 ? '' : 's'}${q.children ? `, ${q.children} child${q.children === 1 ? '' : 'ren'}` : ''}`;
        for (const o of [...s.outbound].sort((a, b) => a.totalAmount - b.totalAmount).slice(0, MAX_CHECK_RESULTS)) {
          const { priced } = await priceFlightSelection(req.ctx, { outboundOfferId: o.offerId }, owner);
          out.push(explainPrice(priced, `${o.airlineName} ${o.flightNumber}`, `${o.origin} → ${o.destination} · ${o.departureDate} ${o.departureTime ?? ''} · ${pax}`.trim(), 'passenger'));
        }
      } else {
        const q = parse(busSearchSchema, { origin: body.origin, destination: body.destination, date: body.date });
        const s = await searchBuses(req.ctx, q, sale);
        warnings = [...s.warnings, ...s.providerErrors.map((e) => e.message)];
        for (const t of [...s.trips].sort((a, b) => a.fareFrom - b.fareFrom).slice(0, MAX_CHECK_RESULTS)) {
          const priced = await priceBusTripFrom(t.tripId, owner);
          out.push(explainPrice(priced, t.operatorName, `${t.originName} → ${t.destinationName} · ${t.departureDate} ${t.departureTime} · cheapest seat`, 'seat'));
        }
      }
      res.json({ results: out, warnings });
    }),
  );

  r.get(
    '/commissions',
    report,
    asyncHandler(async (req, res) => {
      const f = parse(reportQuery, req.query);
      res.json(await commissionReport({ agencyId: agencyOf(req), from: f.from ? nepalDayStart(f.from) : undefined, to: f.to ? nextDay(f.to) : undefined, state: f.state, page: f.page, pageSize: 25 }));
    }),
  );
  r.get(
    '/commissions/export.csv',
    report,
    asyncHandler(async (req, res) => {
      const f = parse(reportQuery, req.query);
      const { csv, count } = await commissionCsv({ agencyId: agencyOf(req), from: f.from ? nepalDayStart(f.from) : undefined, to: f.to ? nextDay(f.to) : undefined, state: f.state });
      await audit(req, 'b2b.commission.export', undefined, { count, from: f.from ?? null, to: f.to ?? null });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="commissions-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send('﻿' + csv);
    }),
  );

  return r;
}
