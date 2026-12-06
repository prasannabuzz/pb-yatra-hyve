import { Router, type Request } from 'express';
import { z } from 'zod';
import { STOREFRONT_STATUSES, toCsv } from '@yatrahyve/shared';
import { env } from '../config/env';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { currentStorefront } from '../core/locale';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import { requirePermission } from '../modules/identity/staff-auth';
import { domainAllowed, matchHost } from '../modules/storefronts/storefront-host';
import {
  PAGE_SLUG,
  deletePage,
  listStorefronts,
  logoOf,
  logoSchema,
  pageSchema,
  publicPage,
  publicStorefront,
  removeLogo,
  reviewSchema,
  reviewStorefront,
  savePage,
  saveStorefront,
  setLogo,
  storefrontById,
  storefrontHistory,
  storefrontIdOfAgency,
  storefrontOfAgency,
  storefrontSales,
  storefrontSchema,
  submitStorefront,
  verifyDomain,
} from '../modules/storefronts/storefronts.service';
import { period } from './finance.routes';

/**
 * White-label storefronts (7.6).
 * - Consumer site: the storefront it is serving (from the host), its pages and logo, and the proxy's TLS check.
 * - Business portal (`b2b.storefront.manage`): set up the storefront, logo, pages and domain; send it for review;
 *   its sales (also with `b2b.report.view`).
 * - Operations: list and review (`agency.view` to see, `storefront.manage` to decide); every decision is audited.
 */

const uuid = z.string().uuid();

export function publicStorefrontRoutes(): Router {
  const r = Router();

  /** The storefront this host serves, or null on YatraHyve's own site; `unavailable` when it isn't live. */
  r.get(
    '/storefront',
    asyncHandler(async (req, res) => {
      const sf = currentStorefront();
      const unavailable = !sf && (await matchHost(req.hostname ?? '')).claimed;
      res.set('Cache-Control', 'no-store');
      res.json({ storefront: sf ? await publicStorefront(sf.id) : null, unavailable });
    }),
  );

  r.get(
    '/storefront/pages/:slug',
    asyncHandler(async (req, res) => {
      const sf = currentStorefront();
      if (!sf) throw new AppError('NOT_FOUND', 'Page not found');
      res.json({ page: await publicPage(sf.id, parse(PAGE_SLUG, req.params.slug)) });
    }),
  );

  r.get(
    '/storefront/logo/:id',
    asyncHandler(async (req, res) => {
      const logo = await logoOf(parse(uuid, req.params.id));
      if (!logo) throw new AppError('NOT_FOUND', 'No logo');
      res.set('Content-Type', logo.contentType);
      res.set('Cache-Control', 'public, max-age=86400');
      res.set('X-Content-Type-Options', 'nosniff');
      res.send(logo.bytes);
    }),
  );

  /**
   * For the proxy that gets certificates on demand (Caddy's `on_demand_tls { ask … }`): 200 when a certificate may be
   * issued for the domain (a live storefront's subdomain, or its verified domain), 404 otherwise.
   */
  r.get(
    '/storefronts/domain-check',
    limiter(60_000, 120),
    asyncHandler(async (req, res) => {
      const domain = typeof req.query.domain === 'string' ? req.query.domain.slice(0, 253) : '';
      res.status(domain && (await domainAllowed(domain)) ? 200 : 404).end();
    }),
  );

  return r;
}

export function b2bStorefrontRoutes(): Router {
  const r = Router();
  const manage = requireAgency('b2b.storefront.manage');
  const read = requireAgency('b2b.storefront.manage', 'b2b.report.view');
  const me = (req: Request) => ({ agencyId: req.agencyUser!.agency.id, userId: req.agencyUser!.id });
  const audited = (req: Request, action: string, id: string, meta?: Record<string, unknown>) => audit(req, action, { type: 'storefront', id }, meta);

  r.get(
    '/storefront',
    read,
    asyncHandler(async (req, res) => {
      res.json({ storefront: await storefrontOfAgency(me(req).agencyId), baseDomain: env().STOREFRONT_BASE_DOMAIN });
    }),
  );

  r.put(
    '/storefront',
    manage,
    asyncHandler(async (req, res) => {
      const { before, after } = await saveStorefront(me(req).agencyId, me(req).userId, parse(storefrontSchema, req.body));
      await audited(req, before ? 'b2b.storefront.update' : 'b2b.storefront.create', after.id, { before, after: { ...after, pages: undefined } });
      res.status(before ? 200 : 201).json({ storefront: after });
    }),
  );

  r.post(
    '/storefront/submit',
    manage,
    asyncHandler(async (req, res) => {
      const sf = await submitStorefront(me(req).agencyId, me(req).userId);
      await audited(req, 'b2b.storefront.submit', sf.id);
      res.json({ storefront: sf });
    }),
  );

  r.put(
    '/storefront/logo',
    manage,
    asyncHandler(async (req, res) => {
      const sf = await setLogo(me(req).agencyId, parse(logoSchema, req.body));
      await audited(req, 'b2b.storefront.logo', sf.id);
      res.json({ storefront: sf });
    }),
  );

  r.delete(
    '/storefront/logo',
    manage,
    asyncHandler(async (req, res) => {
      const sf = await removeLogo(me(req).agencyId);
      await audited(req, 'b2b.storefront.logo', sf.id, { removed: true });
      res.json({ storefront: sf });
    }),
  );

  r.put(
    '/storefront/pages/:slug',
    manage,
    asyncHandler(async (req, res) => {
      const slug = parse(PAGE_SLUG, req.params.slug);
      const sf = await savePage(me(req).agencyId, me(req).userId, slug, parse(pageSchema, req.body));
      await audited(req, 'b2b.storefront.page', sf.id, { slug });
      res.json({ storefront: sf });
    }),
  );

  r.delete(
    '/storefront/pages/:slug',
    manage,
    asyncHandler(async (req, res) => {
      const slug = parse(PAGE_SLUG, req.params.slug);
      const sf = await deletePage(me(req).agencyId, slug);
      await audited(req, 'b2b.storefront.page', sf.id, { slug, removed: true });
      res.json({ storefront: sf });
    }),
  );

  r.post(
    '/storefront/domain/verify',
    manage,
    limiter(60_000, 10),
    asyncHandler(async (req, res) => {
      const sf = await verifyDomain(me(req).agencyId);
      await audited(req, 'b2b.storefront.domain', sf.id, { domain: sf.customDomain, verified: !!sf.domainVerification?.verifiedAt });
      res.json({ storefront: sf });
    }),
  );

  r.get(
    '/storefront/sales',
    read,
    asyncHandler(async (req, res) => {
      const id = await storefrontIdOfAgency(me(req).agencyId);
      if (!id) throw new AppError('NOT_FOUND', 'No storefront yet');
      const { from, to } = period(req.query);
      res.json(await storefrontSales(id, from, to));
    }),
  );

  return r;
}

export function adminStorefrontRoutes(): Router {
  const r = Router();
  const view = requirePermission('agency.view', 'storefront.manage');
  const manage = requirePermission('storefront.manage');

  r.get(
    '/storefronts',
    view,
    asyncHandler(async (req, res) => {
      const { status } = parse(z.object({ status: z.enum(STOREFRONT_STATUSES).optional() }), req.query);
      res.json({ storefronts: await listStorefronts({ status }) });
    }),
  );

  r.get(
    '/storefronts/:id',
    view,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      res.json({ storefront: await storefrontById(id), history: await storefrontHistory(id) });
    }),
  );

  r.post(
    '/storefronts/:id/review',
    manage,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const input = parse(reviewSchema, req.body);
      const { before, after } = await reviewStorefront(req.staff!.id, id, input);
      await audit(req, `storefront.${input.action}`, { type: 'storefront', id }, { before: before.status, after: after.status, note: input.note ?? null });
      res.json({ storefront: after, history: await storefrontHistory(id) });
    }),
  );

  r.get(
    '/storefronts/:id/sales',
    view,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const { from, to } = period(req.query);
      const s = await storefrontSales(id, from, to, 5000);
      if (req.query.format === 'csv') {
        await audit(req, 'storefront.sales.export', { type: 'storefront', id }, { from: s.from, to: s.to });
        res.set('Content-Type', 'text/csv; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="storefront-sales-${s.from.slice(0, 10)}.csv"`);
        return res.send(
          toCsv(
            ['Reference', 'Product', 'Status', 'Booked', 'Customer', 'Paid', 'Markup', 'Commission', 'Earnings', 'Credited'],
            s.rows.map((x) => [x.reference, x.productType, x.status, x.createdAt, x.contactName, x.totalAmount, x.agencyMarkup, x.commission, x.earnings, x.credited ? 'yes' : 'no']),
          ),
        );
      }
      res.json({ ...s, rows: s.rows.slice(0, 500) });
    }),
  );

  return r;
}
