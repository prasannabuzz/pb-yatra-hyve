import type { CmsImage, FooterData, PublicEntry, SeoFields, SeoSettings } from '@yatrahyve/shared';
import { DEFAULT_LOCALE, pathInLocale, splitLocalePath, type Locale } from '@yatrahyve/shared';
import { DEFAULT_SEO_SETTINGS, RESERVED_PAGE_SLUGS, ROBOTS_LINE, STATIC_PAGE_SEO, PRIVATE_PAGE_PREFIXES, articleFormat, articlePath, fullTitle, isPrivatePath } from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { env } from '../../config/env';
import { AppError } from '../../core/errors';
import { getSeoSettings, getSiteSettings } from './cms-entries.service';

export { getSeoSettings };
import { loadImages } from './cms-media';
import { publicArticle, publicDestination, publicFaqs, publicList, publicPage } from './cms-public';
import { cached } from './cms-cache';
import { inContentLocale } from './cms-translations';
import { siteLanguages } from '../../core/locale';

/**
 * SEO management (4.4): site SEO settings, robots.txt, structured data (JSON-LD) and the meta tags the web server
 * puts into the customer site's HTML, so crawlers that don't run JavaScript see each page's title, description,
 * canonical URL, sharing image and structured data. Only published content is ever read.
 */

// ------------------------------------------------------------------ settings

export async function saveSeoSettings(value: SeoSettings, by: string) {
  await db()
    .insert(schema.cmsSettings)
    .values({ key: 'seo', value, updatedBy: by })
    .onConflictDoUpdate({ target: schema.cmsSettings.key, set: { value, updatedBy: by, updatedAt: new Date() } });
}

export const invalidRobotsLines = (text: string) => text.split(/\r?\n/).filter((l) => !ROBOTS_LINE.test(l));

export async function siteBaseUrl() {
  return ((await getSiteSettings()).customerSiteUrl || env().PUBLIC_WEB_URL).replace(/\/$/, '');
}

// ------------------------------------------------------------------ robots.txt

export function robotsTxt(base: string, s: SeoSettings, langs: Locale[] = siteLanguages()): string {
  const lines = ['# Managed in the CMS: SEO management → Site SEO', 'User-agent: *'];
  if (!s.allowIndexing) lines.push('Disallow: /');
  else for (const l of langs) for (const p of PRIVATE_PAGE_PREFIXES) lines.push(`Disallow: ${pathInLocale(p, l)}`);
  const extra = s.robotsExtra.trim();
  if (s.allowIndexing && extra) lines.push('', extra);
  lines.push('', `Sitemap: ${base}/sitemap.xml`);
  return `${lines.join('\n')}\n`;
}

// ------------------------------------------------------------------ JSON-LD

type Ld = Record<string, unknown>;
const abs = (base: string, path: string) => (/^https?:\/\//.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`);
const clean = (o: Ld): Ld => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

function organizationLd(base: string, siteName: string, footer: FooterData | null, logo: CmsImage | null): Ld {
  const c = footer?.contact ?? {};
  return clean({
    '@context': 'https://schema.org',
    '@type': 'TravelAgency',
    '@id': `${base}/#organization`,
    name: footer?.companyName || siteName,
    url: `${base}/`,
    logo: logo ? abs(base, logo.url) : undefined,
    description: footer?.description,
    email: c.email,
    telephone: c.phoneHref?.replace(/^tel:/, '') || c.phoneDisplay,
    address: footer?.address,
    sameAs: (footer?.social ?? []).map((s) => s.url).filter((u) => /^https:\/\//.test(u)),
  });
}

const websiteLd = (base: string, siteName: string): Ld => ({ '@context': 'https://schema.org', '@type': 'WebSite', '@id': `${base}/#website`, name: siteName, url: `${base}/`, publisher: { '@id': `${base}/#organization` } });

const breadcrumbLd = (base: string, crumbs: [string, string][]): Ld => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [['Home', '/'] as [string, string], ...crumbs].map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: abs(base, path) })),
});

const faqPageLd = (items: { q: string; a: string }[]): Ld | null =>
  items.length ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: text(f.a) } })) } : null;

function articleLd(base: string, a: PublicEntry<'article'>, canonical: string, image: string | null): Ld {
  return clean({
    '@context': 'https://schema.org',
    '@type': articleFormat(a.data) === 'BLOG' ? 'BlogPosting' : 'Article',
    headline: a.title.slice(0, 110),
    description: a.data.seo?.description || a.data.excerpt,
    image: image ?? undefined,
    datePublished: a.data.publishDate || a.publishedAt || undefined,
    dateModified: a.publishedAt || a.updatedAt,
    author: a.data.author ? { '@type': 'Person', name: a.data.author } : { '@id': `${base}/#organization` },
    publisher: { '@id': `${base}/#organization` },
    mainEntityOfPage: canonical,
    articleSection: a.data.category,
  });
}

function destinationLd(base: string, d: PublicEntry<'destination'>, canonical: string): Ld {
  const images = [d.data.image, ...((d.data.gallery ?? []) as { image?: CmsImage | null }[]).map((g) => g.image)].filter((i): i is CmsImage => !!i).map((i) => abs(base, i.url));
  return clean({
    '@context': 'https://schema.org',
    '@type': 'TouristDestination',
    name: d.title,
    description: d.data.seo?.description || d.data.description,
    url: canonical,
    image: images,
    address: clean({ '@type': 'PostalAddress', addressLocality: d.data.city || d.title, addressRegion: d.data.region, addressCountry: d.data.country || 'Nepal' }),
  });
}

// ------------------------------------------------------------------ page metadata

export interface PageMeta {
  title: string;
  description: string | null;
  canonical: string;
  ogTitle: string;
  ogDescription: string | null;
  ogType: 'website' | 'article';
  ogImage: string | null;
  robots: string | null;
  twitterSite: string | null;
  jsonLd: Ld[];
  /** 7.1: the page in each language the site offers (hreflang), with `x-default` for English. Empty for pages that aren't indexed. */
  alternates?: { hreflang: string; href: string }[];
  /** The path resolved to nothing (or to unpublished content): the app shows its not-found page. */
  notFound?: boolean;
}

interface Ctx {
  base: string;
  siteName: string;
  titleTemplate: string;
  defaultDescription: string;
  defaultImage: string | null;
  seo: SeoSettings;
}

interface Input {
  title: string | null;
  description?: string | null;
  canonical?: string;
  fields?: SeoFields & { ogImage?: CmsImage | null };
  image?: CmsImage | null;
  index?: boolean;
  follow?: boolean;
  ogType?: 'website' | 'article';
  jsonLd?: (Ld | null)[];
}

function build(ctx: Ctx, path: string, i: Input): PageMeta {
  const f = i.fields ?? {};
  const title = fullTitle(f.title || i.title, ctx);
  const description = f.description || i.description || ctx.defaultDescription || null;
  const img = f.ogImage ?? i.image ?? null;
  const index = ctx.seo.allowIndexing && i.index !== false && f.robotsIndex !== false;
  const follow = ctx.seo.allowIndexing && i.follow !== false && f.robotsFollow !== false;
  const robots = index && follow ? null : `${index ? 'index' : 'noindex'}, ${follow ? 'follow' : 'nofollow'}`;
  return {
    title,
    description,
    canonical: abs(ctx.base, f.canonicalUrl || i.canonical || path),
    ogTitle: f.ogTitle || title,
    ogDescription: f.ogDescription || description,
    ogType: i.ogType ?? 'website',
    ogImage: img ? abs(ctx.base, img.url) : ctx.defaultImage,
    robots,
    twitterSite: ctx.seo.twitterSite || null,
    jsonLd: index ? (i.jsonLd ?? []).filter((x): x is Ld => !!x) : [],
  };
}

const notFound = (ctx: Ctx, path: string): PageMeta => ({ ...build(ctx, path, { title: 'Page not found', index: false }), notFound: true });

const isNotFound = (e: unknown) => e instanceof AppError && e.code === 'NOT_FOUND';
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Normalises a request path: no query or fragment, no trailing slash, lower case. Null when it can't be a page. */
export function normalisePath(raw: string): string | null {
  let p = raw.split(/[?#]/)[0] ?? '';
  try {
    p = decodeURIComponent(p);
  } catch {
    return null;
  }
  if (!p.startsWith('/') || p.length > 300 || /[\s<>"'\\]/.test(p)) return null;
  p = p.replace(/\/{2,}/g, '/').toLowerCase();
  return p.length > 1 ? p.replace(/\/$/, '') : p;
}

async function context(): Promise<Ctx> {
  const [site, seo] = await Promise.all([getSiteSettings(), getSeoSettings()]);
  const img = site.defaultOgImageId ? (await loadImages([site.defaultOgImageId])).get(site.defaultOgImageId) ?? null : null;
  const base = (site.customerSiteUrl || env().PUBLIC_WEB_URL).replace(/\/$/, '');
  return { base, siteName: site.siteName, titleTemplate: site.titleTemplate, defaultDescription: site.defaultDescription, defaultImage: img ? abs(base, img.url) : null, seo };
}

async function resolve(ctx: Ctx, path: string): Promise<PageMeta> {
  const { base } = ctx;
  if (isPrivatePath(path)) return build(ctx, path, { title: null, index: false, follow: false });

  if (path === '/') {
    const [home] = await publicList('homepage', false);
    const [footer] = await publicList('footer', false);
    const logo = ctx.seo.organizationLogoId ? (await loadImages([ctx.seo.organizationLogoId])).get(ctx.seo.organizationLogoId) ?? null : null;
    return build(ctx, '/', {
      title: null,
      fields: home?.data.seo,
      jsonLd: [organizationLd(base, ctx.siteName, (footer?.data as FooterData) ?? null, logo), websiteLd(base, ctx.siteName)],
    });
  }

  const fixed = STATIC_PAGE_SEO[path];
  if (fixed) {
    const ld: (Ld | null)[] = [];
    if (path === '/help') ld.push(faqPageLd((await publicFaqs(false, { help: true })).groups.flatMap((g) => g.items)));
    if (fixed.crumb) ld.push(breadcrumbLd(base, [[fixed.crumb, path]]));
    return build(ctx, path, { title: fixed.title, description: fixed.description, index: fixed.index, jsonLd: ld });
  }

  const parts = path.split('/').slice(1);
  if (parts.length === 2 && SLUG.test(parts[1]!)) {
    const [section, slug] = parts as [string, string];
    if (section === 'destinations') {
      const page = await orNull(publicDestination(slug, false));
      if (!page) return notFound(ctx, path);
      const d = page.destination;
      const canonical = abs(base, d.data.seo?.canonicalUrl || path);
      return build(ctx, path, {
        title: `${d.title}, ${d.data.country || 'Nepal'}`,
        description: d.data.description,
        fields: d.data.seo,
        image: d.data.image,
        jsonLd: [destinationLd(base, d, canonical), breadcrumbLd(base, [['Destinations', '/destinations'], [d.title, path]])],
      });
    }
    if (section === 'inspiration' || section === 'blog') {
      const r = await orNull(publicArticle(slug, false));
      if (!r) return notFound(ctx, path);
      const a = r.article;
      // The app redirects an article opened under the wrong section; its canonical is always the right one.
      const own = articlePath(a);
      const canonical = abs(base, a.data.seo?.canonicalUrl || own);
      const img = (a.data.seo as { ogImage?: CmsImage | null } | undefined)?.ogImage ?? a.data.image ?? null;
      const listing = own.startsWith('/blog/') ? '/blog' : '/inspiration';
      return build(ctx, own, {
        title: a.title,
        description: a.data.excerpt,
        fields: a.data.seo,
        image: a.data.image,
        ogType: 'article',
        jsonLd: [articleLd(base, a, canonical, img ? abs(base, img.url) : ctx.defaultImage), breadcrumbLd(base, [[STATIC_PAGE_SEO[listing]!.crumb!, listing], [a.title, own]])],
      });
    }
  }

  if (parts.length === 1 && SLUG.test(parts[0]!) && !RESERVED_PAGE_SLUGS.includes(parts[0]!)) {
    const p = await orNull(publicPage(parts[0]!, false));
    if (!p) return notFound(ctx, path);
    const faqs = [...(p.data.faqItems ?? []), ...(p.data.showFaqLibrary ? (await publicFaqs(false)).groups.flatMap((g) => g.items) : [])];
    return build(ctx, path, {
      title: p.title,
      fields: p.data.seo,
      image: p.data.image,
      jsonLd: [faqPageLd(faqs), breadcrumbLd(base, [[p.title, path]])],
    });
  }
  return notFound(ctx, path);
}

/**
 * 7.1: a page's metadata in a language. Content is read in that language; the canonical URL is the page's own
 * language version (each language is indexed separately), and `alternates` lists every language's version.
 */
function inLanguage(ctx: Ctx, m: PageMeta, locale: Locale): PageMeta {
  const local = (url: string) => (url.startsWith(`${ctx.base}/`) ? `${ctx.base}${pathInLocale(url.slice(ctx.base.length), locale)}` : url);
  const canonicalPath = m.canonical.startsWith(`${ctx.base}/`) ? m.canonical.slice(ctx.base.length) : null;
  const langs = siteLanguages();
  const alternates =
    canonicalPath && !m.notFound && !m.robots?.includes('noindex') && langs.length > 1
      ? [...langs.map((l) => ({ hreflang: l, href: `${ctx.base}${pathInLocale(canonicalPath, l)}` })), { hreflang: 'x-default', href: `${ctx.base}${canonicalPath}` }]
      : [];
  return { ...m, canonical: local(m.canonical), alternates };
}

/** Metadata for a customer-site path. Pages that exist are cached until content changes. */
export async function pageMeta(rawPath: string): Promise<PageMeta> {
  const path = normalisePath(rawPath);
  const ctx = await context();
  if (!path) return notFound(ctx, '/');
  const { locale, rest } = splitLocalePath(path);
  if (locale !== DEFAULT_LOCALE && !siteLanguages().includes(locale)) return notFound(ctx, path);
  return inLanguage(ctx, await inContentLocale(locale, () => resolve(ctx, rest)), locale);
}

/** Cached until content changes. Misses (unknown paths) aren't stored, so random URLs can't fill the cache. */
export async function cachedPageMeta(rawPath: string): Promise<PageMeta> {
  const path = normalisePath(rawPath);
  if (!path) return pageMeta('');
  return (await cached(`head:${path}`, () => pageMeta(path), (m) => !m.notFound)).body;
}

// ------------------------------------------------------------------ HTML

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** JSON inside <script>: "<" escaped so no value can close the element. */
const ldJson = (o: Ld) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** The <head> tags for a page. The customer app's useSeo updates the same tags as visitors move around. */
export function renderHead(m: PageMeta): string {
  const tags = [`<title>${esc(m.title)}</title>`];
  const meta = (attr: 'name' | 'property', key: string, value: string | null) => value && tags.push(`<meta ${attr}="${key}" content="${esc(value)}" />`);
  meta('name', 'description', m.description);
  if (m.robots) meta('name', 'robots', m.robots);
  tags.push(`<link rel="canonical" href="${esc(m.canonical)}" />`);
  for (const a of m.alternates ?? []) tags.push(`<link rel="alternate" hreflang="${esc(a.hreflang)}" href="${esc(a.href)}" data-seo-alt />`);
  meta('property', 'og:title', m.ogTitle);
  meta('property', 'og:description', m.ogDescription);
  meta('property', 'og:type', m.ogType);
  meta('property', 'og:url', m.canonical);
  meta('property', 'og:image', m.ogImage);
  meta('name', 'twitter:card', m.ogImage ? 'summary_large_image' : 'summary');
  meta('name', 'twitter:site', m.twitterSite);
  for (const ld of m.jsonLd) tags.push(`<script type="application/ld+json" data-seo-ld>${ldJson(ld)}</script>`);
  return tags.join('\n    ');
}
