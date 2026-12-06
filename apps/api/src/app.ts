import { MARKET_HEADER } from '@yatrahyve/shared';
import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { limiter } from './core/rate-limit';
import type { AppContext } from './context';
import { AppError } from './core/errors';
import { errorHandler, requireAppHeader } from './core/http';
import { logger } from './core/logger';
import { optionalCustomer } from './modules/auth/auth';
import { supportRoutes } from './routes/support.routes';
import { accountRoutes } from './routes/account.routes';
import { busRoutes } from './routes/bus.routes';
import { esimRoutes } from './routes/esim.routes';
import { intlFlightRoutes } from './routes/intl-flights.routes';
import { hotelRoutes } from './routes/hotels.routes';
import { insuranceRoutes } from './routes/insurance.routes';
import { rentalRoutes } from './routes/rentals.routes';
import { tourRoutes } from './routes/tours.routes';
import { couponRoutes } from './routes/coupons.routes';
import { adminRoutes } from './routes/admin.routes';
import { b2bAuthRoutes } from './routes/agencies.routes';
import { b2bBookingRoutes } from './routes/b2b-bookings.routes';
import { agencyCustomerRoutes } from './routes/agency-customers.routes';
import { agencyPricingRoutes } from './routes/agency-pricing.routes';
import { agencyWalletRoutes } from './routes/agency-wallet.routes';
import { subAgentRoutes } from './routes/sub-agents.routes';
import { agencyReportRoutes } from './routes/agency-reports.routes';
import { corporateRoutes } from './routes/corporate.routes';
import { publicRoutes } from './routes/public.routes';
import { cmsAdminRoutes } from './routes/cms.routes';
import { cmsPublicRoutes } from './routes/cms-public.routes';
import { publicProductRoutes } from './routes/products.routes';
import { publicMarketRoutes } from './routes/markets.routes';
import { apiV1Routes, developerRoutes } from './routes/public-api.routes';
import { b2bStorefrontRoutes, publicStorefrontRoutes } from './routes/storefronts.routes';
import { storefrontHost } from './modules/storefronts/storefront-host';
import { collectFunnelEvents } from './modules/analytics/collect';
import { b2bAnalyticsRoutes, publicAnalyticsRoutes } from './routes/analytics.routes';

import { LOCALE_HEADER, requestLocale } from './core/locale';
export function createApp(ctx: AppContext) {
  const app = express();
  app.disable('x-powered-by');
  if (ctx.env.TRUST_PROXY) app.set('trust proxy', 1);

  app.use(helmet());
  const origins = new Set([ctx.env.PUBLIC_WEB_URL, ctx.env.PUBLIC_ADMIN_URL, ctx.env.PUBLIC_CMS_URL, ctx.env.PUBLIC_BUSINESS_URL, ...ctx.env.CORS_ORIGINS]);
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || origins.has(origin)),
      credentials: true,
      allowedHeaders: ['Content-Type', 'X-Requested-With', 'Idempotency-Key', 'X-File-Name', LOCALE_HEADER, MARKET_HEADER],
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  if (ctx.env.NODE_ENV !== 'test') {
    app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));
  }
  // The CMS management API parses its own (larger) bodies: rich text and image uploads.
  const json = express.json({ limit: '100kb' });
  // Gateway settlement statements (3.5) arrive as CSV text inside JSON: allow up to 2 MB there only.
  const settlementJson = express.json({ limit: '2mb' });
  // 7.6: a storefront logo arrives as base64 inside JSON (up to 300 KB of image).
  const logoJson = express.json({ limit: '500kb' });
  app.use((req, res, next) =>
    req.path.startsWith('/api/cms/admin')
      ? next()
      : req.method === 'POST' && req.path === '/api/admin/finance/settlements'
        ? settlementJson(req, res, next)
        : req.method === 'PUT' && req.path === '/api/b2b/storefront/logo'
          ? logoJson(req, res, next)
          : json(req, res, next),
  );
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.ctx = ctx;
    next();
  });
  app.use(requestLocale);
  // The public booking API (7.3): API keys, not cookies; its own rate limits and errors. Before the site middleware.
  app.use('/api/v1', apiV1Routes());
  app.use('/api', limiter(60_000, 300));
  app.use('/api', requireAppHeader([/^\/payments\/dev\//, /^\/marketing\/unsubscribe$/, /^\/storefronts\/domain-check$/, /^\/storefront\/logo\//]));
  // 7.6: which agency storefront a consumer-site request is for (before the customer session, which is per site).
  app.use('/api', storefrontHost);
  app.use('/api', optionalCustomer);
  // 7.8: anonymous funnel events, recorded after the response from the calls a visit makes.
  app.use('/api', collectFunnelEvents);
  app.use('/api/admin', adminRoutes());
  app.use('/api/b2b', b2bAuthRoutes());
  app.use('/api/b2b', b2bBookingRoutes());
  app.use('/api/b2b', agencyCustomerRoutes());
  app.use('/api/b2b', agencyPricingRoutes());
  app.use('/api/b2b', agencyWalletRoutes());
  app.use('/api/b2b', subAgentRoutes());
  app.use('/api/b2b', agencyReportRoutes());
  app.use('/api/b2b', developerRoutes());
  app.use('/api/b2b', b2bStorefrontRoutes());
  app.use('/api/b2b/corporate', corporateRoutes());
  app.use('/api/b2b', b2bAnalyticsRoutes());
  app.use('/api/cms/admin', cmsAdminRoutes());
  app.use('/api/cms', cmsPublicRoutes());
  app.use('/api', accountRoutes());
  app.use('/api', busRoutes());
  app.use('/api', esimRoutes());
  app.use('/api', intlFlightRoutes());
  app.use('/api', hotelRoutes());
  app.use('/api', insuranceRoutes());
  app.use('/api', rentalRoutes());
  app.use('/api', tourRoutes());
  app.use('/api', couponRoutes());
  app.use('/api', supportRoutes());
  app.use('/api', publicProductRoutes());
  app.use('/api', publicMarketRoutes());
  app.use('/api', publicStorefrontRoutes());
  app.use('/api', publicAnalyticsRoutes());
  app.use('/api', publicRoutes());
  app.use('/api', (_req, _res, next) => next(new AppError('NOT_FOUND', 'Not found')));
  app.use(errorHandler);
  return app;
}
