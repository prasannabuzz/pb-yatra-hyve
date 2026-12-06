/**
 * First-party funnel events (7.8), recorded on the server from the API calls a visitor's browser already makes:
 * searches (with how many options came back), opening an option, booking with traveller details, starting a
 * payment and paying. One table of routes covers all eight products on YatraHyve's site, agency storefronts and the
 * Business portal.
 *
 * Nothing personal is kept: the browser tab's random visit id (sessionStorage, sent in X-YatraHyve-Visit), the
 * channel, product, route (airport, city or country codes), result count, amount, market and device class. Never a
 * user, booking, IP address or user agent. An event is recorded only when:
 * - the request carries a visit id (the site sends one only if the visitor hasn't opted out);
 * - the browser doesn't ask not to be tracked (Sec-GPC: 1 or DNT: 1);
 * - a signed-in customer has agreed to marketing.
 * Recording happens after the response is sent and never fails a request.
 */
import type { NextFunction, Request, Response } from 'express';
import { eq, lt, sql } from 'drizzle-orm';
import { env } from '../../config/env';
import { MARKET_HEADER, VISIT_HEADER, VISIT_ID, type AnalyticsChannel, type ProductType, type RecordedStage } from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { logger } from '../../core/logger';
import { currentStorefront } from '../../core/locale';

type Body = Record<string, any>;
interface Rule {
  method: 'GET' | 'POST';
  /** Path under /api (the /b2b prefix is stripped first; the same rules serve both). */
  path: RegExp;
  stage: RecordedStage;
  product: ProductType | ((req: Request, out: Body) => ProductType | null);
  route?: (req: Request) => string | null | undefined;
  results?: (out: Body) => number;
  amount?: (out: Body) => number | null | undefined;
  /** Payment routes: the booking is looked up by its reference for its product and amount. */
  byReference?: boolean;
}

const code = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase().slice(0, 28) : null);
const pair = (a: unknown, b: unknown) => (code(a) && code(b) ? `${code(a)}-${code(b)}` : code(a) ?? code(b));
const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
const bookingTotal = (out: Body) => Number(out.booking?.totalAmount ?? out.detail?.booking?.totalAmount ?? out.detail?.totalAmount ?? NaN) || null;
const bookingProduct = (out: Body): ProductType | null => out.booking?.productType ?? out.detail?.booking?.productType ?? out.detail?.productType ?? null;

const RULES: Rule[] = [
  // ---- searches
  { method: 'POST', path: /^\/flights\/search$/, stage: 'SEARCH', product: 'FLIGHT', route: (r) => pair(r.body?.origin, r.body?.destination), results: (o) => len(o.outbound) },
  { method: 'GET', path: /^\/bus\/search$/, stage: 'SEARCH', product: 'BUS', route: (r) => pair(r.query.origin, r.query.destination), results: (o) => len(o.trips) },
  { method: 'GET', path: /^\/esim\/packages$/, stage: 'SEARCH', product: 'ESIM', route: (r) => code(r.query.destination), results: (o) => len(o.packages) },
  { method: 'POST', path: /^\/intl-flights\/search$/, stage: 'SEARCH', product: 'FLIGHT', route: (r) => pair(r.body?.origin, r.body?.destination), results: (o) => len(o.offers) },
  { method: 'POST', path: /^\/hotels\/search$/, stage: 'SEARCH', product: 'HOTEL', route: (r) => code(r.body?.destination), results: (o) => len(o.hotels) },
  { method: 'GET', path: /^\/tours$/, stage: 'SEARCH', product: 'TOUR', route: (r) => code(r.query.destination), results: (o) => len(o.tours) },
  { method: 'POST', path: /^\/insurance\/quote$/, stage: 'SEARCH', product: 'INSURANCE', route: (r) => (Array.isArray(r.body?.countries) ? r.body.countries.map(code).filter(Boolean).slice(0, 3).join('+') : null), results: (o) => len(o.plans) },
  { method: 'POST', path: /^\/rentals\/search$/, stage: 'SEARCH', product: 'RENTAL', route: (r) => pair(r.body?.pickup, r.body?.dropoff), results: (o) => len(o.offers) },
  // ---- opening or pricing one option
  { method: 'POST', path: /^\/flights\/quote$/, stage: 'OFFER', product: 'FLIGHT' },
  { method: 'GET', path: /^\/bus\/trips\/[^/]+\/seats$/, stage: 'OFFER', product: 'BUS' },
  { method: 'GET', path: /^\/esim\/packages\/[^/]+$/, stage: 'OFFER', product: 'ESIM' },
  { method: 'POST', path: /^\/intl-flights\/offers\/[^/]+\/price$/, stage: 'OFFER', product: 'FLIGHT' },
  { method: 'POST', path: /^\/hotels\/[^/]+\/rates$/, stage: 'OFFER', product: 'HOTEL' },
  { method: 'GET', path: /^\/tours\/(?!featured$|quote$)[^/]+$/, stage: 'OFFER', product: 'TOUR' },
  { method: 'GET', path: /^\/insurance\/offers\/[^/]+$/, stage: 'OFFER', product: 'INSURANCE' },
  { method: 'GET', path: /^\/rentals\/offers\/[^/]+$/, stage: 'OFFER', product: 'RENTAL' },
  // ---- booking with the travellers' details
  { method: 'POST', path: /^\/bookings$/, stage: 'CHECKOUT', product: 'FLIGHT', amount: bookingTotal },
  { method: 'POST', path: /^\/flights\/bookings$/, stage: 'CHECKOUT', product: 'FLIGHT', amount: bookingTotal },
  { method: 'POST', path: /^\/bus\/bookings$/, stage: 'CHECKOUT', product: 'BUS', amount: bookingTotal },
  { method: 'POST', path: /^\/esim\/bookings$/, stage: 'CHECKOUT', product: 'ESIM', amount: bookingTotal },
  { method: 'POST', path: /^\/intl-flights\/bookings$/, stage: 'CHECKOUT', product: 'FLIGHT', amount: bookingTotal },
  { method: 'POST', path: /^\/hotels\/bookings$/, stage: 'CHECKOUT', product: 'HOTEL', amount: bookingTotal },
  { method: 'POST', path: /^\/tours\/bookings$/, stage: 'CHECKOUT', product: 'TOUR', amount: bookingTotal },
  { method: 'POST', path: /^\/insurance\/bookings$/, stage: 'CHECKOUT', product: 'INSURANCE', amount: bookingTotal },
  { method: 'POST', path: /^\/rentals\/bookings$/, stage: 'CHECKOUT', product: 'RENTAL', amount: bookingTotal },
  // ---- paying (the consumer site starts a gateway payment; the portal pays or starts one)
  { method: 'POST', path: /^\/bookings\/[^/]+\/payments$/, stage: 'PAYMENT', product: bookingProduct, byReference: true },
  { method: 'POST', path: /^\/bookings\/[^/]+\/pay$/, stage: 'PAYMENT', product: bookingProduct, byReference: true },
  { method: 'POST', path: /^\/bookings\/[^/]+\/payments\/verify$/, stage: 'BOOKED', product: bookingProduct, byReference: true },
];

/** Exposed for tests and docs. */
export const ANALYTICS_RULES = RULES;

function deviceOf(req: Request): 'MOBILE' | 'DESKTOP' | null {
  const hint = req.get('sec-ch-ua-mobile');
  if (hint) return hint.includes('1') ? 'MOBILE' : 'DESKTOP';
  const ua = req.get('user-agent');
  if (!ua) return null;
  return /Mobi|Android|iPhone|iPad/i.test(ua) ? 'MOBILE' : 'DESKTOP';
}

/** Does this request opt out of analytics? */
export function trackingRefused(req: Request) {
  return req.get('sec-gpc') === '1' || req.get('dnt') === '1';
}

async function customerAllows(req: Request) {
  if (!req.customer) return true;
  const [u] = await db().select({ ok: schema.users.marketingConsent }).from(schema.users).where(eq(schema.users.id, req.customer.sub));
  return !!u?.ok;
}

async function bookingByRef(ref: string) {
  const B = schema.bookings;
  const [b] = await db()
    .select({
      product: B.productType,
      total: B.totalAmount,
      agencyId: B.agencyId,
      paid: sql<boolean>`exists (select 1 from payments p where p.booking_id = bookings.id and p.status in ('SUCCESS','REFUNDED'))`,
    })
    .from(B)
    .where(eq(B.reference, ref.toUpperCase()));
  return b ?? null;
}

export interface EventInput {
  visitId: string;
  channel: AnalyticsChannel;
  stage: RecordedStage;
  product: ProductType;
  route?: string | null;
  results?: number | null;
  amount?: number | null;
  agencyId?: string | null;
  storefrontId?: string | null;
  market?: string | null;
  device?: string | null;
  at?: Date;
}

export async function recordEvent(e: EventInput) {
  await db()
    .insert(schema.analyticsEvents)
    .values({
      visitId: e.visitId,
      channel: e.channel,
      stage: e.stage,
      product: e.product,
      route: e.route ? e.route.slice(0, 60) : null,
      results: e.results ?? null,
      amount: e.amount == null || !Number.isFinite(e.amount) ? null : e.amount,
      agencyId: e.agencyId ?? null,
      storefrontId: e.storefrontId ?? null,
      market: e.market ?? null,
      device: e.device ?? null,
      ...(e.at ? { occurredAt: e.at } : {}),
    });
}

/** The request's channel and visit, or null when it mustn't be counted. */
export function visitOf(req: Request): { visitId: string; channel: AnalyticsChannel; storefrontId: string | null; market: string | null; device: string | null } | null {
  const visitId = req.get(VISIT_HEADER)?.toLowerCase();
  if (!visitId || !VISIT_ID.test(visitId) || trackingRefused(req)) return null;
  const sf = currentStorefront();
  const b2b = req.originalUrl.startsWith('/api/b2b/');
  const market = req.get(MARKET_HEADER);
  return {
    visitId,
    channel: b2b ? 'B2B' : sf ? 'B2B2C' : 'WEB',
    storefrontId: b2b ? null : sf?.id ?? null,
    market: market && /^[A-Za-z]{2,8}$/.test(market) ? market.toUpperCase() : null,
    device: deviceOf(req),
  };
}

/** Express middleware for /api: matches the rule, keeps the JSON it answers with, and records after the response. */
export function collectFunnelEvents(req: Request, res: Response, next: NextFunction) {
  if (req.method !== 'GET' && req.method !== 'POST') return next();
  const path = req.path.replace(/^\/b2b(?=\/)/, '');
  if (path.startsWith('/v1/') || path.startsWith('/admin/') || path.startsWith('/cms/')) return next();
  const rule = RULES.find((r) => r.method === req.method && r.path.test(path));
  if (!rule) return next();
  // A storefront's or the portal's channel is known now; the request context may be gone after the response.
  const visit = visitOf(req);
  if (!visit) return next();
  let out: Body = {};
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    out = (body && typeof body === 'object' ? body : {}) as Body;
    return json(body);
  };
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    void (async () => {
      if (!(await customerAllows(req))) return;
      const isB2b = visit.channel === 'B2B';
      if (isB2b && !req.agencyUser) return;
      let product = typeof rule.product === 'function' ? rule.product(req, out) : rule.product;
      let amount = rule.amount?.(out) ?? null;
      let stage = rule.stage;
      if (rule.byReference) {
        const ref = path.split('/')[2];
        const b = ref ? await bookingByRef(ref) : null;
        if (!b) return;
        product = b.product as ProductType;
        amount = b.total;
        // The portal's wallet payment pays at once; a verified gateway payment is a paid booking.
        if (stage === 'BOOKED' && !b.paid) return;
        if (stage === 'PAYMENT' && b.paid && path.endsWith('/pay')) {
          await recordEvent({ ...visit, stage: 'PAYMENT', product, amount, agencyId: isB2b ? req.agencyUser!.agency.id : null });
          stage = 'BOOKED';
        }
      } else if (rule.stage === 'CHECKOUT') {
        product = bookingProduct(out) ?? product;
      }
      if (!product) return;
      await recordEvent({
        ...visit,
        stage,
        product,
        route: rule.route?.(req) ?? null,
        results: rule.results ? rule.results(out) : null,
        amount,
        agencyId: isB2b ? req.agencyUser!.agency.id : null,
      });
    })().catch((e) => logger.warn({ err: e }, 'Could not record an analytics event'));
  });
  next();
}

/** Deletes events older than ANALYTICS_RETENTION_DAYS. */
export async function pruneAnalyticsEvents() {
  const before = new Date(Date.now() - env().ANALYTICS_RETENTION_DAYS * 86_400_000);
  const gone = await db().delete(schema.analyticsEvents).where(lt(schema.analyticsEvents.occurredAt, before)).returning({ id: schema.analyticsEvents.id });
  return { deleted: gone.length };
}
