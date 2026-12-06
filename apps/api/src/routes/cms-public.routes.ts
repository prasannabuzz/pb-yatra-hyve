import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { ARTICLE_CATEGORIES, ARTICLE_FORMATS, DEFAULT_LOCALE, PROMOTION_PLACEMENTS } from '@yatrahyve/shared';
import { siteLanguages } from '../core/locale';
import { inContentLocale } from '../modules/cms/cms-translations';
import { limiter } from '../core/rate-limit';
import { AppError } from '../core/errors';
import { asyncHandler, parse } from '../core/http';
import { CMS_PREVIEW_COOKIE, isPreviewRequest, verifyPreviewToken } from '../modules/cms/cms-auth';
import { cached } from '../modules/cms/cms-cache';
import { promoteScheduledIfDue } from '../modules/cms/cms-entries.service';
import { mediaStorage } from '../modules/cms/cms-media';
import { publicArticle, publicArticles, publicDestination, publicDestinations, publicFaqs, publicHomepage, publicList, publicOffers, publicPage, publicPromotions, publicSite, sitemapXml } from '../modules/cms/cms-public';
import { getSeoSettings, getSiteSettings } from '../modules/cms/cms-entries.service';
import { cachedPageMeta, renderHead, robotsTxt, siteBaseUrl } from '../modules/cms/cms-seo';

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120);

/**
 * Public, read-only content for the customer app. Only published snapshots,
 * unless the request carries a valid preview cookie (then working copies, no-store).
 */
async function send<T>(req: Request, res: Response, key: string, load: (preview: boolean) => Promise<T>) {
  await promoteScheduledIfDue();
  const preview = await isPreviewRequest(req);
  // 7.1: `?lang=ne` reads content in that language, falling back to English field by field. A query parameter
  // rather than a header, so shared caches keep the languages apart.
  const lang = siteLanguages().find((l) => l === req.query.lang) ?? DEFAULT_LOCALE;
  res.vary('Cookie');
  if (preview) {
    res.set('Cache-Control', 'no-store');
    return res.json(await inContentLocale(lang, () => load(true)));
  }
  const { body, etag } = await cached(lang === DEFAULT_LOCALE ? key : `${key}@${lang}`, () => inContentLocale(lang, () => load(false)));
  const ttl = req.ctx.env.CMS_CACHE_SECONDS;
  res.set('Cache-Control', `public, max-age=${ttl}, stale-while-revalidate=${ttl * 4}`);
  res.set('ETag', etag);
  if (req.get('if-none-match') === etag) return res.status(304).end();
  res.json(body);
}

export function cmsPublicRoutes(): Router {
  const r = Router();

  r.get('/site', asyncHandler((req, res) => send(req, res, 'site', (p) => publicSite(p))));
  r.get('/homepage', asyncHandler((req, res) => send(req, res, 'homepage', (p) => publicHomepage(p))));
  r.get('/banners', asyncHandler((req, res) => send(req, res, 'banners', async (p) => ({ banners: await publicList('banner', p) }))));
  r.get('/destinations', asyncHandler((req, res) => send(req, res, 'destinations', (p) => publicDestinations(p))));
  r.get(
    '/destinations/:slug',
    asyncHandler((req, res) => {
      const s = parse(slug, req.params.slug);
      return send(req, res, `destination:${s}`, (p) => publicDestination(s, p));
    }),
  );
  r.get(
    '/faqs',
    asyncHandler((req, res) => {
      const q = parse(z.object({ help: z.enum(['1', 'true']).optional() }), req.query);
      return send(req, res, `faqs:${q.help ? 'help' : '*'}`, (p) => publicFaqs(p, { help: !!q.help }));
    }),
  );
  r.get('/routes', asyncHandler((req, res) => send(req, res, 'routes', async (p) => ({ routes: await publicList('route', p) }))));
  r.get('/features', asyncHandler((req, res) => send(req, res, 'features', async (p) => ({ features: await publicList('feature', p) }))));
  r.get('/navigation', asyncHandler((req, res) => send(req, res, 'navigation', async (p) => ({ items: (await publicSite(p)).navigation }))));
  r.get('/footer', asyncHandler((req, res) => send(req, res, 'footer', async (p) => ({ footer: (await publicSite(p)).footer }))));
  r.get(
    '/promotions',
    asyncHandler((req, res) => {
      const placement = parse(z.enum(PROMOTION_PLACEMENTS).optional(), req.query.placement);
      return send(req, res, `promotions:${placement ?? '*'}`, async (p) => ({ promotions: await publicPromotions(p, placement) }));
    }),
  );
  // Live coupons marketing listed (4.2). Never preview-only working copies: a code is usable or it isn't.
  r.get('/offers', asyncHandler((req, res) => send(req, res, 'offers', () => publicOffers())));
  r.get(
    '/articles',
    asyncHandler((req, res) => {
      const raw = parse(
        z.object({
          category: z.enum(ARTICLE_CATEGORIES).optional(),
          format: z.enum(ARTICLE_FORMATS).optional(),
          // /inspiration lists guides and articles; blog posts have their own page.
          excludeBlog: z.enum(['1', 'true']).optional(),
          page: z.coerce.number().int().min(1).max(500).default(1),
        }),
        req.query,
      );
      const q = { ...raw, excludeBlog: !!raw.excludeBlog };
      return send(req, res, `articles:${q.category ?? '*'}:${q.format ?? (q.excludeBlog ? 'NOT_BLOG' : '*')}:${q.page}`, (p) => publicArticles(p, q));
    }),
  );
  r.get(
    '/articles/:slug',
    asyncHandler((req, res) => {
      const s = parse(slug, req.params.slug);
      return send(req, res, `article:${s}`, (p) => publicArticle(s, p));
    }),
  );
  r.get(
    '/pages/:slug',
    asyncHandler((req, res) => {
      const s = parse(slug, req.params.slug);
      return send(req, res, `page:${s}`, async (p) => ({ page: await publicPage(s, p) }));
    }),
  );

  r.get(
    '/sitemap.xml',
    asyncHandler(async (req, res) => {
      const base = (await getSiteSettings()).customerSiteUrl || req.ctx.env.PUBLIC_WEB_URL;
      const { body } = await cached('sitemap', () => sitemapXml(base));
      res.type('application/xml').set('Cache-Control', 'public, max-age=300').send(body);
    }),
  );

  // 4.4: robots.txt, managed in the CMS (SEO management → Site SEO). The web server serves it at /robots.txt.
  r.get(
    '/robots.txt',
    asyncHandler(async (_req, res) => {
      const { body } = await cached('robots', async () => robotsTxt(await siteBaseUrl(), await getSeoSettings()));
      res.type('text/plain').set('Cache-Control', 'public, max-age=300').send(body);
    }),
  );

  /**
   * 4.4: the <head> tags for a customer-site path (title, description, canonical, Open Graph, robots, JSON-LD).
   * The web server includes this in every HTML page it serves (nginx SSI), so crawlers that don't run JavaScript
   * see each page's metadata. Published content only; previews never change it.
   */
  r.get(
    '/head',
    asyncHandler(async (req, res) => {
      const path = parse(z.string().max(2000).default('/'), req.query.path);
      const meta = await cachedPageMeta(path);
      res.set('Cache-Control', 'no-cache');
      if (req.query.format === 'json') return res.json({ meta });
      res.type('text/html').send(renderHead(meta));
    }),
  );

  // Optimised image files. Keys are random and content-addressed per upload, so cache forever.
  r.get(
    '/media/file/*key',
    asyncHandler(async (req, res) => {
      const parts = (req.params as unknown as { key: string[] }).key;
      const key = Array.isArray(parts) ? parts.join('/') : String(parts);
      if (!/^\d{4}-\d{2}\/[0-9a-f-]{36}\/(original|w\d{3,4})\.webp$/.test(key)) throw new AppError('NOT_FOUND', 'Not found');
      const bytes = await mediaStorage().get(key);
      if (!bytes) throw new AppError('NOT_FOUND', 'Not found');
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.set('X-Content-Type-Options', 'nosniff');
      res.type('image/webp').send(bytes);
    }),
  );

  // ---------------- preview session (customer origin)
  const previewLimiter = limiter(15 * 60_000, 60);
  r.post(
    '/preview/session',
    previewLimiter,
    asyncHandler(async (req, res) => {
      const token = parse(z.object({ token: z.string().min(20).max(2000) }), req.body).token;
      if (!verifyPreviewToken(req.ctx, token)) throw new AppError('UNAUTHORIZED', 'This preview link has expired. Open the preview again from the CMS.');
      res.cookie(CMS_PREVIEW_COOKIE, token, { httpOnly: true, secure: req.ctx.env.COOKIE_SECURE, sameSite: 'lax', maxAge: 30 * 60_000, path: '/api/cms' });
      res.json({ preview: true });
    }),
  );
  r.delete('/preview/session', (req, res) => {
    res.clearCookie(CMS_PREVIEW_COOKIE, { path: '/api/cms' });
    res.json({ preview: false });
  });
  r.get(
    '/preview/status',
    asyncHandler(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json({ preview: await isPreviewRequest(req) });
    }),
  );

  return r;
}
