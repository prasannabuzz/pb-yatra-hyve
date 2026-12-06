import { marketOrDefault } from '../modules/markets/markets.service';
import { currentStorefront, requestedMarket } from '../core/locale';
import { Router, type Request } from 'express';
import { handleTopupCallback, topupByMerchantReference } from '../modules/b2b/agency-wallet.service';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { limiter } from '../core/rate-limit';
import { setMarketingConsent, unsubscribeStatus, unsubscribeWithToken } from '../modules/marketing/consent.service';
import { db, schema } from '../db/client';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import {
  CUSTOMER_COOKIE,
  grantBookingAccess,
  hashPassword,
  issueCustomerSession,
  readBookingAccess,
  requireCustomer,
  verifyPassword,
} from '../modules/auth/auth';
import { requestPasswordReset, resetPassword, RESET_CODE_TTL_MIN, verifyResetCode } from '../modules/auth/password-reset';
import { customerEmailIs } from '../modules/auth/auth';
import { storefrontBrand, subdomainUrl } from '../modules/storefronts/storefront-brand';
import { listAirports } from '../modules/airports/airports.service';
import { createBooking, reserveBooking } from '../modules/bookings/booking.service';
import { cancelAnyBooking, quoteCancellation } from '../modules/bookings/cancellation';
import { getBookingByRef, refuseAgencyBooking, toCustomerSummary, type BookingRow } from '../modules/bookings/booking-view';
import { authorizedBooking, BOOKING_REF } from '../modules/bookings/booking-access';
import { logger } from '../core/logger';
import { contactSchema, passengerSchema } from '../modules/bookings/passenger-validation';
import { rememberTravellers, sendVerificationCode, toProfile } from '../modules/customers/account.service';
import { handleCallback, initiatePayment, reportBankDeposit, verifyLatestForBooking } from '../modules/payments/payment.service';
import { liveMethods, methodsForBooking } from '../modules/payments/payment-methods.service';
import { searchFlights } from '../modules/search/search.service';
import { renderTravelDocument } from '../modules/tickets/documents';
import { DevGateway } from '../integrations/payments/dev.gateway';
import { notify, siteLink } from '../modules/notifications/notification.service';
import { isLocale, pathInLocale } from '@yatrahyve/shared';
import { liveChatConfig } from '../modules/support/live-chat';
import { catalog, requireOffering } from '../modules/products/products.service';

import { chosenLocale } from '../core/locale';
const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const CODE = z.string().trim().toUpperCase().regex(/^[A-Z]{3,4}$/);

export const flightSearchSchema = z
  .object({
    origin: CODE,
    destination: CODE,
    departureDate: ISO_DATE,
    returnDate: ISO_DATE.nullish(),
    tripType: z.enum(['ONE_WAY', 'ROUND_TRIP']),
    nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).default('NP'),
    adults: z.coerce.number().int().min(1).max(9),
    children: z.coerce.number().int().min(0).max(9).default(0),
    infants: z.coerce.number().int().min(0).max(9).default(0),
  })
  .superRefine((v, ctx) => {
    const today = new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10); // Nepal time
    if (v.origin === v.destination) ctx.addIssue({ code: 'custom', path: ['destination'], message: 'Origin and destination must differ' });
    if (v.departureDate < today) ctx.addIssue({ code: 'custom', path: ['departureDate'], message: 'Departure date is in the past' });
    if (v.tripType === 'ROUND_TRIP') {
      if (!v.returnDate) ctx.addIssue({ code: 'custom', path: ['returnDate'], message: 'Return date is required' });
      else if (v.returnDate < v.departureDate) ctx.addIssue({ code: 'custom', path: ['returnDate'], message: 'Return must be after departure' });
    }
    if (v.adults + v.children > 9) ctx.addIssue({ code: 'custom', path: ['adults'], message: 'Maximum 9 passengers per booking' });
    if (v.infants > v.adults) ctx.addIssue({ code: 'custom', path: ['infants'], message: 'Each infant must travel with an adult' });
  });

export const createBookingSchema = z.object({
  outboundOfferId: z.string().uuid(),
  inboundOfferId: z.string().uuid().nullish(),
  passengers: z.array(passengerSchema).min(1).max(9),
  contact: contactSchema,
  /** Signed-in customers: remember these passengers as saved travellers (2.1). */
  saveTravellers: z.boolean().optional(),
  /** A coupon code (4.1). */
  couponCode: z.string().trim().max(40).nullish(),
});

const REF = BOOKING_REF;

/**
 * Where a gateway sends the payer back: the customer site, or YatraHyve Business for an agency booking (5.2).
 * The reference comes from the callback, so it is only used after it matches a booking.
 */
async function bookingPageUrl(req: Request, reference: string, payment: string): Promise<string> {
  const ref = BOOKING_REF.safeParse(reference);
  const b = ref.success ? await getBookingByRef(ref.data).catch(() => null) : null;
  const code = encodeURIComponent(b?.reference ?? reference.replace(/[^A-Za-z0-9]/g, '').slice(0, 12));
  if (b?.channel === 'B2B') return `${req.ctx.env.PUBLIC_BUSINESS_URL.replace(/\/$/, '')}/bookings/${code}?payment=${payment}`;
  // 7.6: a storefront booking goes back to the storefront.
  const site = b?.storefrontId ? ((await storefrontBrand(b.storefrontId))?.origin ?? req.ctx.env.PUBLIC_WEB_URL) : req.ctx.env.PUBLIC_WEB_URL;
  // 7.1: back to the booking page in the language it was made in.
  return `${site.replace(/\/$/, '')}${pathInLocale(`/booking/${code}`, b && isLocale(b.locale) ? b.locale : 'en')}?payment=${payment}`;
}

async function liveMethodsInMarket(ctx: Parameters<typeof liveMethods>[0]) {
  const m = await marketOrDefault(requestedMarket());
  return (await liveMethods(ctx, 'B2C')).filter((x) => !m.paymentMethods || m.paymentMethods.includes(x.code));
}

export function publicRoutes(): Router {
  const r = Router();
  const searchLimiter = limiter(60_000, 20);
  const authLimiter = limiter(15 * 60_000, 20);
  const bookingLimiter = limiter(60_000, 15);
  const lookupLimiter = limiter(15 * 60_000, 30);

  r.get('/health', (req, res) => res.json({ ok: true }));

  r.get('/meta', asyncHandler(async (req, res) => {
    const ctx = req.ctx;
    res.json({
      airlines: ctx.airlines.all().map((p) => ({
        code: p.code,
        airlineCode: p.airlineCode,
        name: p.airlineName,
        configured: p.isConfigured() && ctx.airlines.isEnabled(p.code),
        environment: p.environment(),
        testInventory: p.mode() === 'mock',
        capabilities: p.capabilities,
      })),
      // Live chat (2.4): null until a chat provider is connected; the web app then shows no chat button.
      liveChat: liveChatConfig(),
      // Bus suppliers (2.2). A mock one sells test inventory only and is never enabled in production.
      buses: ctx.buses.all().map((p) => ({
        code: p.code,
        name: p.name,
        configured: p.isConfigured() && ctx.buses.isEnabled(p.code),
        testInventory: p.mode() === 'mock',
        capabilities: p.capabilities,
      })),
      // Methods offered to customers (enabled in Operations and configured on this server).
      // 7.2: those offered in the visitor's market.
      paymentMethods: await liveMethodsInMarket(ctx),
      // What the consumer site sells now (6.1): built, switched on in Operations, with a supplier open.
      products: await catalog(ctx, 'B2C'),
      nonProduction:
        ctx.env.NODE_ENV !== 'production' ||
        ctx.airlines.all().some((p) => p.environment() !== 'production') ||
        ctx.buses.configured().some((p) => p.mode() !== 'production'),
    });
  }));

  r.get(
    '/airports',
    asyncHandler(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 40) : undefined;
      res.json({ airports: await listAirports(req.ctx, q) });
    }),
  );

  r.post(
    '/flights/search',
    searchLimiter,
    requireOffering('FLIGHT_DOMESTIC', 'B2C'),
    asyncHandler(async (req, res) => {
      const q = parse(flightSearchSchema, req.body);
      const result = await searchFlights(req.ctx, { ...q, returnDate: q.tripType === 'ROUND_TRIP' ? q.returnDate : null }, req.customer?.sub);
      res.json(result);
    }),
  );

  r.get(
    '/flights/status/:from/:to',
    asyncHandler(async (req, res) => {
      const from = parse(CODE, req.params.from);
      const to = parse(CODE, req.params.to);
      const providers = req.ctx.airlines.configured().filter((p) => p.capabilities.flightStatus);
      if (!providers.length) throw new AppError('PROVIDER_NOT_CONFIGURED', 'Flight status is unavailable');
      const results = await Promise.all(
        providers.map(async (p) => ({ airline: p.airlineName, flights: await p.getFlightStatus(from, to) })),
      );
      res.json({ from, to, results });
    }),
  );

  // ---------------- bookings
  r.post(
    '/bookings',
    bookingLimiter,
    requireOffering('FLIGHT_DOMESTIC', 'B2C'),
    asyncHandler(async (req, res) => {
      const key = req.get('idempotency-key');
      if (!key || !/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new AppError('VALIDATION_ERROR', 'Idempotency-Key header is required');
      const { saveTravellers, ...body } = parse(createBookingSchema, req.body);
      const actor = { type: 'customer' as const, id: req.customer?.sub ?? null };
      const booking = await createBooking(req.ctx, { ...body, idempotencyKey: key, userId: req.customer?.sub ?? null }, actor);
      if (saveTravellers && req.customer) {
        await rememberTravellers(req.customer.sub, body.passengers.map((p) => ({ title: p.title, firstName: p.firstName, lastName: p.lastName, gender: p.gender, dateOfBirth: p.dateOfBirth ?? null, nationality: p.nationality }))).catch((e) =>
          logger.warn({ err: e }, 'Could not save travellers after booking'),
        );
      }
      grantBookingAccess(req, res, booking.reference);
      // Revalidate & hold straight away (only if still fresh — idempotent replays skip this).
      let reserveError: AppError | null = null;
      if (booking.status === 'PASSENGER_DETAILS_SUBMITTED') {
        try {
          await reserveBooking(req.ctx, booking.id, actor);
        } catch (e) {
          if (e instanceof AppError) reserveError = e;
          else throw e;
        }
      }
      const summary = await toCustomerSummary(req.ctx, await getBookingByRef(booking.reference));
      res.status(201).json({
        booking: summary,
        reservationError: reserveError ? { code: reserveError.code, message: reserveError.message, details: reserveError.details } : null,
      });
    }),
  );

  r.post(
    '/bookings/lookup',
    lookupLimiter,
    asyncHandler(async (req, res) => {
      const { reference, email } = parse(
        z.object({
          /** YatraHyve reference (YHxxxxxx; legacy EYxxxxxx still accepted) or the airline PNR. */
          reference: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{5,20}$/, 'Enter your YatraHyve reference or airline PNR'),
          email: z.string().trim().toLowerCase().email(),
        }),
        req.body,
      );
      const byRef = REF.safeParse(reference).success;
      const [b] = await db()
        .select()
        .from(schema.bookings)
        .where(
          and(
            byRef ? eq(schema.bookings.reference, reference) : eq(schema.bookings.pnr, reference),
            eq(schema.bookings.contactEmail, email),
            // 7.6: only this site's bookings (a storefront's on that storefront).
            currentStorefront() ? eq(schema.bookings.storefrontId, currentStorefront()!.id) : isNull(schema.bookings.storefrontId),
          ),
        )
        .orderBy(desc(schema.bookings.createdAt))
        .limit(1);
      if (!b) throw new AppError('NOT_FOUND', 'No booking matches that reference or PNR and email');
      grantBookingAccess(req, res, b.reference);
      res.json({ booking: await toCustomerSummary(req.ctx, b) });
    }),
  );

  r.get(
    '/bookings/:ref',
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      res.json({ booking: await toCustomerSummary(req.ctx, b) });
    }),
  );

  /** Re-attempt revalidation + hold (also used to accept a changed fare). */
  r.post(
    '/bookings/:ref/reserve',
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      await refuseAgencyBooking(b);
      await reserveBooking(req.ctx, b.id, { type: 'customer', id: req.customer?.sub ?? null });
      res.json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  r.post(
    '/bookings/:ref/payments',
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      await refuseAgencyBooking(b);
      const { gateway } = parse(z.object({ gateway: z.string().min(2).max(20) }), req.body);
      const result = await initiatePayment(req.ctx, b.reference, gateway, { type: 'customer', id: req.customer?.sub ?? null });
      res.json(result);
    }),
  );

  /** Methods this booking can be paid with, and why any can't (amount limits, time left on the hold). */
  r.get(
    '/bookings/:ref/payment-methods',
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      await refuseAgencyBooking(b);
      res.json({ methods: await methodsForBooking(req.ctx, b) });
    }),
  );

  /** Bank transfer: the payer reports the transfer so finance can match it (1.7). */
  r.post(
    '/bookings/:ref/payments/:paymentId/bank-deposit',
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      await refuseAgencyBooking(b);
      const body = parse(
        z.object({
          bankReference: z.string().trim().min(4).max(80).regex(/^[A-Za-z0-9 ./#-]+$/, 'Use the reference printed on your receipt'),
          depositDate: z.iso.date().optional(),
          note: z.string().trim().max(300).optional(),
        }),
        req.body,
      );
      await reportBankDeposit(b.reference, parse(z.string().uuid(), req.params.paymentId), { bankReference: body.bankReference, depositDate: body.depositDate ?? null, note: body.note ?? null });
      res.json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  /** Ask the server to re-check pending payments with the gateway (never trusts the browser). */
  r.post(
    '/bookings/:ref/payments/verify',
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      await refuseAgencyBooking(b);
      await verifyLatestForBooking(req.ctx, b.reference);
      res.json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  r.post(
    '/bookings/:ref/cancel',
    bookingLimiter,
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      await refuseAgencyBooking(b);
      const { reason } = parse(z.object({ reason: z.string().trim().max(500).nullish() }), req.body ?? {});
      await cancelAnyBooking(req.ctx, b, reason ?? null, { type: 'customer', id: req.customer?.sub ?? null });
      await audit(req, 'booking.cancel', { type: 'booking', id: b.id });
      res.json({ booking: await toCustomerSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  /** What cancelling now would do: free release, instant cancellation with a refund figure, a request, or not possible. */
  r.get(
    '/bookings/:ref/cancellation',
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      await refuseAgencyBooking(b);
      res.json({ quote: await quoteCancellation(req.ctx, b) });
    }),
  );

  r.get(
    '/bookings/:ref/eticket.pdf',
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      const summary = await toCustomerSummary(req.ctx, b);
      const { pdf, filename } = await renderTravelDocument(b, summary);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdf);
    }),
  );

  r.get(
    '/bookings/:ref/invoice',
    asyncHandler(async (req, res) => {
      const b = await authorizedBooking(req, String(req.params.ref));
      await refuseAgencyBooking(b);
      if (!b.pnr || (b.status !== 'TICKETED' && b.status !== 'CANCELLATION_REQUESTED')) {
        throw new AppError('CONFLICT', 'The airline invoice is available after ticket issuance.');
      }
      if (b.productType !== 'FLIGHT' || req.ctx.intlFlights.all().some((s) => s.code === b.provider)) throw new AppError('CAPABILITY_NOT_SUPPORTED', 'This operator does not provide invoices');
      const provider = req.ctx.airlines.get(b.provider);
      if (!provider.capabilities.invoiceDownload) throw new AppError('CAPABILITY_NOT_SUPPORTED', 'This airline does not provide invoices');
      const doc = await provider.downloadInvoice(b.pnr, b.id);
      res.setHeader('Content-Type', doc.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${doc.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(doc.data);
    }),
  );

  // ---------------- payment callbacks (browser redirects from gateways)
  // Gateways with a fixed return URL (connectIPS; Fonepay also sends PRN) carry our reference in the query.
  r.get(
    '/payments/callback/:gateway',
    asyncHandler(async (req, res) => {
      const gateway = String(req.params.gateway);
      const g = req.ctx.payments.all().find((x) => x.code === gateway);
      const merchantRef = g?.referenceFromCallback?.(req.query as Record<string, unknown>) ?? null;
      if (!merchantRef || !/^[A-Z0-9-]{4,60}$/i.test(merchantRef)) return res.redirect(303, `${req.ctx.env.PUBLIC_WEB_URL}/manage?payment=error`);
      res.redirect(303, `/api/payments/callback/${encodeURIComponent(gateway)}/${encodeURIComponent(merchantRef)}?${new URLSearchParams(req.query as Record<string, string>).toString()}`);
    }),
  );
  r.get(
    '/payments/callback/:gateway/:merchantRef',
    asyncHandler(async (req, res) => {
      const gateway = String(req.params.gateway);
      const merchantRef = String(req.params.merchantRef);
      let target: string;
      // An agency's online wallet top-up (5.5) comes back here too; it returns to the portal's wallet.
      const topup = await topupByMerchantReference(merchantRef);
      if (topup) {
        const business = req.ctx.env.PUBLIC_BUSINESS_URL.replace(/\/$/, '');
        try {
          const t = await handleTopupCallback(req.ctx, topup, gateway, req.query as Record<string, unknown>);
          const result = t.status === 'APPROVED' ? 'credited' : t.status === 'FAILED' ? 'failed' : 'pending';
          return res.redirect(303, `${business}/wallet?topup=${encodeURIComponent(t.reference)}&result=${result}`);
        } catch (e) {
          if (!(e instanceof AppError)) throw e;
          return res.redirect(303, `${business}/wallet?topup=${encodeURIComponent(topup.reference)}&result=error`);
        }
      }
      try {
        const out = await handleCallback(req.ctx, gateway, merchantRef, req.query as Record<string, unknown>);
        target = await bookingPageUrl(req, out.bookingReference, out.status.toLowerCase());
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        target = await bookingPageUrl(req, merchantRef.split('-')[0], 'error');
      }
      res.redirect(303, target);
    }),
  );

  // ---------------- simulated gateway (development only)
  r.get('/payments/dev/checkout/:merchantRef', (req, res) => {
    const dev = req.ctx.payments.all().find((g) => g.code === 'dev');
    if (!dev || !dev.isConfigured()) return res.status(404).end();
    const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const ref = esc(String(req.params.merchantRef));
    const amount = esc(String(req.query.amount ?? ''));
    // form-action also covers where the redirects after the POST end up: the site, or YatraHyve Business (5.2, 5.5).
    // 7.6: and storefronts at their subdomains.
    const origins = [...[req.ctx.env.PUBLIC_WEB_URL, req.ctx.env.PUBLIC_BUSINESS_URL].map((u) => new URL(u).origin), subdomainUrl('*')].join(' ');
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${origins}`);
    res.send(`<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>Test payment</title></head>
<body style="font-family:system-ui;max-width:420px;margin:48px auto;padding:0 16px">
<div style="background:#FFF4D6;border:1px solid #E7C35A;padding:12px;border-radius:8px;margin-bottom:16px"><b>Development test gateway</b><br/>No real money moves. Disabled in production.</div>
<h2>Pay NPR ${amount}</h2><p>Payment reference ${ref}</p>
<form method="post" action="/api/payments/dev/checkout/${ref}"><input type="hidden" name="outcome" value="SUCCESS"/><button style="padding:12px 20px;font-size:16px;width:100%;margin-bottom:8px">Simulate successful payment</button></form>
<form method="post" action="/api/payments/dev/checkout/${ref}"><input type="hidden" name="outcome" value="FAILED"/><button style="padding:12px 20px;font-size:16px;width:100%">Simulate failed payment</button></form>
</body></html>`);
  });

  r.post(
    '/payments/dev/checkout/:merchantRef',
    asyncHandler(async (req, res) => {
      const dev = req.ctx.payments.all().find((g) => g.code === 'dev') as DevGateway | undefined;
      if (!dev || !dev.isConfigured()) throw new AppError('NOT_FOUND', 'Not found');
      const merchantRef = String(req.params.merchantRef);
      const [p] = await db().select().from(schema.payments).where(eq(schema.payments.merchantReference, merchantRef));
      const t = p ? null : await topupByMerchantReference(merchantRef);
      const found = p ?? (t ? { gateway: t.gateway, amount: t.amount } : null);
      if (!found || found.gateway !== 'dev') throw new AppError('NOT_FOUND', 'Payment not found');
      const outcome = req.body?.outcome === 'SUCCESS' ? 'SUCCESS' : 'FAILED';
      dev.simulate(merchantRef, outcome, found.amount);
      res.redirect(303, `/api/payments/callback/dev/${encodeURIComponent(merchantRef)}${outcome === 'FAILED' ? '?result=failure' : ''}`);
    }),
  );

  // ---------------- marketing unsubscribe (4.5)
  // The token is the authority: it can unsubscribe one customer and nothing else. GET only reads, so link
  // scanners that open the link change nothing; the page's button and mail apps' one-click POST unsubscribe.
  const unsubLimiter = limiter(15 * 60_000, 60);
  const TOKEN = z.string().trim().min(40).max(200);
  r.get(
    '/marketing/unsubscribe',
    unsubLimiter,
    asyncHandler(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json(await unsubscribeStatus(parse(TOKEN, req.query.t)));
    }),
  );
  r.post(
    '/marketing/unsubscribe',
    unsubLimiter,
    asyncHandler(async (req, res) => {
      const token = parse(TOKEN, req.query.t ?? req.body?.t);
      // RFC 8058: mail apps POST "List-Unsubscribe=One-Click" (form-encoded) to the List-Unsubscribe URL.
      const oneClick = req.body?.['List-Unsubscribe'] === 'One-Click';
      await unsubscribeWithToken(token, oneClick ? 'ONE_CLICK' : 'UNSUBSCRIBE_PAGE', req);
      res.set('Cache-Control', 'no-store');
      res.json({ unsubscribed: true });
    }),
  );

  // ---------------- customer accounts
  r.post(
    '/auth/register',
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({
          email: z.string().trim().toLowerCase().email().max(254),
          password: z.string().min(10, 'Password must be at least 10 characters').max(128),
          fullName: z.string().trim().min(2).max(120),
          phone: z.string().trim().max(20).nullish(),
          /** 4.5: the unticked-by-default box under the form. */
          marketingConsent: z.boolean().optional().default(false),
        }),
        req.body,
      );
      const [exists] = await db().select({ id: schema.users.id }).from(schema.users).where(customerEmailIs(body.email));
      if (exists) throw new AppError('CONFLICT', 'An account with this email already exists');
      const passwordHash = await hashPassword(body.password);
      const u = await db().transaction(async (tx) => {
        // 7.6: on a storefront, the account is the storefront's.
        const [row] = await tx.insert(schema.users).values({ email: body.email, passwordHash, fullName: body.fullName, phone: body.phone ?? null, language: req.locale, storefrontId: currentStorefront()?.id ?? null }).returning();
        await notify(tx, {
          event: 'REGISTRATION',
          to: { email: row.email, phone: row.phone },
          vars: { name: row.fullName, email: row.email, webUrl: siteLink('/') },
          dedupeKey: `user:${row.id}:welcome`,
          userId: row.id,
        });
        await sendVerificationCode(req.ctx, row, 'EMAIL', tx);
        // 7.6: YatraHyve's marketing is offered on its own site only.
        if (body.marketingConsent && !currentStorefront()) await setMarketingConsent(tx, row.id, true, { source: 'REGISTRATION', req });
        return row;
      });
      issueCustomerSession(res, req.ctx, u);
      res.status(201).json({ user: { id: u.id, email: u.email, fullName: u.fullName } });
    }),
  );

  r.post(
    '/auth/login',
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) }), req.body);
      const [u] = await db().select().from(schema.users).where(customerEmailIs(body.email));
      if (!u || !(await verifyPassword(body.password, u.passwordHash))) {
        throw new AppError('UNAUTHORIZED', 'Incorrect email or password');
      }
      // Said only after the right password, so it doesn't reveal which emails have accounts.
      if (!u.isActive) throw new AppError('FORBIDDEN', 'This account has been deactivated. Contact YatraHyve support if you think this is a mistake.');
      await db().update(schema.users).set({ lastLoginAt: new Date(), ...(chosenLocale() ? { language: chosenLocale()! } : {}) }).where(eq(schema.users.id, u.id));
      issueCustomerSession(res, req.ctx, u);
      res.json({ user: { id: u.id, email: u.email, fullName: u.fullName } });
    }),
  );

  const resetLimiter = limiter(15 * 60_000, 10);
  const EMAIL = z.string().trim().toLowerCase().email().max(254);
  const OTP = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');

  /** Always answers the same way, whether or not the email has an account. */
  r.post(
    '/auth/password/forgot',
    resetLimiter,
    asyncHandler(async (req, res) => {
      const { email } = parse(z.object({ email: EMAIL }), req.body);
      await requestPasswordReset(req.ctx, email);
      res.json({ ok: true, expiresInMinutes: RESET_CODE_TTL_MIN });
    }),
  );

  r.post(
    '/auth/password/verify',
    resetLimiter,
    asyncHandler(async (req, res) => {
      const { email, code } = parse(z.object({ email: EMAIL, code: OTP }), req.body);
      await verifyResetCode(email, code);
      res.json({ ok: true });
    }),
  );

  r.post(
    '/auth/password/reset',
    resetLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({ email: EMAIL, code: OTP, password: z.string().min(10, 'Password must be at least 10 characters').max(128) }),
        req.body,
      );
      const u = await resetPassword(body.email, body.code, body.password);
      await audit(req, 'customer.password_reset', { type: 'user', id: u.id });
      res.json({ ok: true });
    }),
  );

  r.post('/auth/logout', (req, res) => {
    res.clearCookie(CUSTOMER_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  r.get(
    '/auth/me',
    asyncHandler(async (req, res) => {
      if (!req.customer) return res.json({ user: null });
      let [u] = await db().select().from(schema.users).where(eq(schema.users.id, req.customer.sub));
      // 7.1: the customer's emails follow the language of the site they use.
      const chosen = chosenLocale();
      if (u && chosen && u.language !== chosen) [u] = await db().update(schema.users).set({ language: chosen }).where(eq(schema.users.id, u.id)).returning();
      res.json({ user: u ? toProfile(u) : null });
    }),
  );

  r.get(
    '/me/bookings',
    requireCustomer,
    asyncHandler(async (req, res) => {
      const rows = await db()
        .select()
        .from(schema.bookings)
        .where(eq(schema.bookings.userId, req.customer!.sub))
        .orderBy(desc(schema.bookings.createdAt))
        .limit(50);
      res.json({ bookings: await Promise.all(rows.map((b) => toCustomerSummary(req.ctx, b))) });
    }),
  );

  /** Bookings this browser has guest access to. */
  r.get(
    '/me/recent-bookings',
    asyncHandler(async (req, res) => {
      const refs = readBookingAccess(req);
      const out = [];
      for (const ref of refs.slice(-10).reverse()) {
        try {
          out.push(await toCustomerSummary(req.ctx, await getBookingByRef(ref)));
        } catch {
          /* deleted */
        }
      }
      res.json({ bookings: out });
    }),
  );

  return r;
}
