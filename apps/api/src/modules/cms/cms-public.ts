import { and, asc, eq, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { ArticleFormat, CmsImage, CmsType, FaqCategory, FooterData, HomeSectionKey, HomepageData, NavItem, PublicDestinationPage, PublicEntry, PublicFaq, PublicHomepage, PublicSite } from '@yatrahyve/shared';
import { FAQ_CATEGORIES, HOME_SECTION_KEYS, articleFormat, articlePath, pathInLocale, type Locale } from '@yatrahyve/shared';
import { siteLanguages } from '../../core/locale';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { getSeoSettings, getSiteSettings, type EntryRow } from './cms-entries.service';
import { loadImages } from './cms-media';
import { collectImageIds } from './cms-schemas';
import { liveOffers, toPublicOffer } from './cms-coupons';
import { localised } from './cms-translations';

/**
 * Read side of the CMS for the customer app. Without preview only the published
 * snapshot is ever read; drafts, archived, deleted, inactive and out-of-window
 * entries never leave the database.
 */

function visible(type: CmsType, preview: boolean, now: Date): SQL {
  const base: SQL[] = [eq(schema.cmsEntries.type, type), isNull(schema.cmsEntries.deletedAt), eq(schema.cmsEntries.isActive, true)];
  if (preview) {
    base.push(ne(schema.cmsEntries.status, 'ARCHIVED'));
    base.push(or(isNull(schema.cmsEntries.endsAt), sql`${schema.cmsEntries.endsAt} > ${now}`)!);
  } else {
    base.push(isNotNull(schema.cmsEntries.publishedData));
    base.push(or(isNull(schema.cmsEntries.startsAt), sql`${schema.cmsEntries.startsAt} <= ${now}`)!);
    base.push(or(isNull(schema.cmsEntries.endsAt), sql`${schema.cmsEntries.endsAt} > ${now}`)!);
  }
  return and(...base)!;
}

/** The version a reader sees (published, or the working copy in preview), in the current content language (7.1). */
function view(e: EntryRow, preview: boolean) {
  const { title, data } = localised(preview ? e.title : e.publishedTitle ?? e.title, (preview ? e.data : e.publishedData) as Record<string, any>, preview ? e.translations : e.publishedTranslations);
  return { data: data as Record<string, any>, title, slug: preview ? e.slug : e.publishedSlug };
}

/** Replace every `xImageId` with a resolved `xImage` (deep). */
function resolveImages(value: any, images: Map<string, CmsImage>): any {
  if (Array.isArray(value)) return value.map((v) => resolveImages(v, images));
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (/ImageId$|^imageId$/.test(k)) {
        out[k === 'imageId' ? 'image' : k.replace(/Id$/, '')] = typeof v === 'string' ? images.get(v) ?? null : null;
      } else out[k] = resolveImages(v, images);
    }
    return out;
  }
  return value;
}

async function activeAirports(): Promise<Set<string> | null> {
  const rows = await db().select({ code: schema.airports.code }).from(schema.airports).where(eq(schema.airports.isActive, true));
  return rows.length ? new Set(rows.map((r) => r.code)) : null;
}

/**
 * Drop flight routes and destinations whose airports aren't (or are no longer) in the airline network.
 * Bus routes use bus city codes; the customer app shows them only for cities an open bus supplier serves.
 */
function airportOk(type: CmsType, data: Record<string, any>, airports: Set<string> | null) {
  if (!airports) return true;
  if (type === 'route' && data.product === 'BUS') return true;
  if (type === 'route') return airports.has(data.origin) && airports.has(data.destination);
  if (type === 'destination') return !data.airportCode || airports.has(data.airportCode);
  return true;
}

async function toPublic<T extends CmsType>(rows: EntryRow[], preview: boolean): Promise<PublicEntry<T>[]> {
  const airports = rows.some((r) => r.type === 'route' || r.type === 'destination') ? await activeAirports() : null;
  const views = rows.map((r) => ({ r, v: view(r, preview) })).filter(({ r, v }) => v.data && airportOk(r.type as CmsType, v.data, airports));
  const ids = new Set<string>();
  views.forEach(({ v }) => collectImageIds(v.data, ids));
  const images = await loadImages(ids);
  return views.map(({ r, v }) => ({
    id: r.id,
    type: r.type as T,
    slug: v.slug,
    title: v.title,
    displayOrder: r.displayOrder,
    publishedAt: r.publishedAt?.toISOString() ?? null,
    updatedAt: r.updatedAt.toISOString(),
    startsAt: r.startsAt?.toISOString() ?? null,
    endsAt: r.endsAt?.toISOString() ?? null,
    data: resolveImages(v.data, images),
  }));
}

export async function publicList<T extends CmsType>(type: T, preview: boolean, extra?: SQL): Promise<PublicEntry<T>[]> {
  const rows = await db()
    .select()
    .from(schema.cmsEntries)
    .where(and(visible(type, preview, new Date()), extra))
    .orderBy(asc(schema.cmsEntries.displayOrder), asc(schema.cmsEntries.createdAt));
  return toPublic<T>(rows, preview);
}

async function publicSingleton<T extends CmsType>(type: T, preview: boolean): Promise<PublicEntry<T> | null> {
  return (await publicList(type, preview))[0] ?? null;
}

const byPriority = (a: PublicEntry<'promotion'>, b: PublicEntry<'promotion'>) => (b.data.priority ?? 0) - (a.data.priority ?? 0) || a.displayOrder - b.displayOrder;

/**
 * Promotions that advertise a coupon (4.2) carry it, resolved. One whose coupon isn't usable right now (paused,
 * ended, used up) is hidden: its offer would be untrue. A preview shows it without the coupon instead.
 */
export async function publicPromotions(preview: boolean, placement?: string) {
  const all = (await publicList('promotion', preview)).filter((p) => !placement || p.data.placement === placement);
  const offers = all.some((p) => p.data.couponCode) ? await liveOffers() : new Map();
  const out: PublicEntry<'promotion'>[] = [];
  for (const p of all) {
    const code = p.data.couponCode;
    const offer = code ? offers.get(code) : undefined;
    if (code && !offer && !preview) continue;
    out.push({ ...p, data: { ...p.data, coupon: offer ? toPublicOffer(offer) : null } });
  }
  return out.sort(byPriority);
}

/** The public Offers page: coupons marketing chose to list, usable right now, soonest-ending first. */
export async function publicOffers() {
  const offers = [...(await liveOffers()).values()].filter((o) => o.listed);
  offers.sort((a, b) => (a.validTo ?? '9999').localeCompare(b.validTo ?? '9999') || a.order - b.order);
  return { offers: offers.map(toPublicOffer) };
}

function articleDate(a: PublicEntry<'article'>) {
  return a.data.publishDate || a.publishedAt?.slice(0, 10) || a.updatedAt.slice(0, 10);
}
const byDateDesc = (a: PublicEntry<'article'>, b: PublicEntry<'article'>) => articleDate(b).localeCompare(articleDate(a));

/** Article bodies are big; lists send everything but the body. */
const withoutBody = (a: PublicEntry<'article'>): PublicEntry<'article'> => ({ ...a, data: { ...a.data, body: '' } });

/** Every article carries its format (4.3), so the site can link blog posts to /blog. */
const withFormat = (a: PublicEntry<'article'>): PublicEntry<'article'> => ({ ...a, data: { ...a.data, format: articleFormat(a.data) } });

/**
 * Article lists. `format` narrows to guides, articles or blog posts; without it every format is listed except
 * when `excludeBlog` is set (the /inspiration page shows guides and articles; the blog has its own page).
 */
export async function publicArticles(preview: boolean, q: { category?: string; format?: ArticleFormat; excludeBlog?: boolean; page?: number; pageSize?: number } = {}) {
  const everything = (await publicList('article', preview)).map(withFormat).sort(byDateDesc);
  const all = q.format ? everything.filter((a) => a.data.format === q.format) : q.excludeBlog ? everything.filter((a) => a.data.format !== 'BLOG') : everything;
  const filtered = q.category ? all.filter((a) => a.data.category === q.category) : all;
  const pageSize = q.pageSize ?? 12;
  const page = Math.max(1, q.page ?? 1);
  return {
    total: filtered.length,
    page,
    pageSize,
    categories: [...new Set(all.map((a) => a.data.category))],
    articles: filtered.slice((page - 1) * pageSize, page * pageSize).map(withoutBody),
  };
}

const NOT_FOUND = { article: 'Article not found', page: 'Page not found', destination: 'Destination not found' } as const;

async function bySlug<T extends 'article' | 'page' | 'destination'>(type: T, slug: string, preview: boolean) {
  const col = preview ? schema.cmsEntries.slug : schema.cmsEntries.publishedSlug;
  const [item] = await publicList(type, preview, eq(col, slug));
  if (!item) throw new AppError('NOT_FOUND', NOT_FOUND[type]);
  return item;
}

export async function publicArticle(slug: string, preview: boolean) {
  const article = withFormat(await bySlug('article', slug, preview));
  const same = (a: PublicEntry<'article'>) => Number(a.data.format === article.data.format) * 2 + Number(a.data.category === article.data.category);
  const related = (await publicList('article', preview))
    .map(withFormat)
    .filter((a) => a.id !== article.id)
    .sort((a, b) => same(b) - same(a) || byDateDesc(a, b))
    .slice(0, 3)
    .map(withoutBody);
  return { article, related };
}

/** Featured first, then the editors' popularity score, then their manual order (4.3). */
const byPopularity = (a: PublicEntry<'destination'>, b: PublicEntry<'destination'>) =>
  Number(!!b.data.featured) - Number(!!a.data.featured) || (b.data.popularity ?? 0) - (a.data.popularity ?? 0) || a.displayOrder - b.displayOrder;

/** Destination lists carry everything but the page body and gallery. */
const destinationCard = (d: PublicEntry<'destination'>): PublicEntry<'destination'> => ({ ...d, data: { ...d.data, body: '', gallery: [] } });

export async function publicDestinations(preview: boolean) {
  return { destinations: (await publicList('destination', preview)).sort(byPopularity).map(destinationCard) };
}

/** A destination's page: its content, the guides written about it, flight routes there and other places to go. */
export async function publicDestination(slug: string, preview: boolean): Promise<PublicDestinationPage> {
  const destination = await bySlug('destination', slug, preview);
  const code = destination.data.airportCode;
  const [articles, routes, others] = await Promise.all([
    code ? publicList('article', preview) : Promise.resolve([]),
    code ? publicList('route', preview) : Promise.resolve([]),
    publicList('destination', preview),
  ]);
  const guides = articles
    .map(withFormat)
    .filter((a) => a.data.destinationCode === code)
    .sort((a, b) => Number(b.data.format === 'GUIDE') - Number(a.data.format === 'GUIDE') || byDateDesc(a, b))
    .slice(0, 6)
    .map(withoutBody);
  return {
    destination,
    guides,
    routes: routes.filter((r) => r.data.product !== 'BUS' && r.data.destination === code),
    more: others.filter((d) => d.id !== destination.id).sort(byPopularity).slice(0, 3).map(destinationCard),
  };
}

/** The FAQ library (4.3), grouped in FAQ_CATEGORIES order, each group in display order. */
export async function publicFaqs(preview: boolean, q: { help?: boolean } = {}) {
  const rows = await publicList('faq', preview);
  const faqs: PublicFaq[] = rows
    .map((r) => ({ id: r.id, q: r.title, a: r.data.answer, category: r.data.category, showInHelp: !!r.data.showInHelp }))
    .filter((f) => !q.help || f.showInHelp);
  const groups = FAQ_CATEGORIES.map((category) => ({ category: category as FaqCategory, items: faqs.filter((f) => f.category === category) })).filter((g) => g.items.length);
  return { total: faqs.length, groups };
}

export const publicPage = (slug: string, preview: boolean) => bySlug('page', slug, preview);

const DEFAULT_LAYOUT: HomepageData = { sections: HOME_SECTION_KEYS.map((key) => ({ key, enabled: true })) };

/**
 * Sections added in a later release (6.5: featured tours) appear on a layout saved before them, after the section that
 * precedes them in the default order, until an editor saves the layout again. Each shows only when it has content.
 */
const ADDED_LATER: readonly HomeSectionKey[] = ['tours'];
function withNewSections(layout: HomepageData): HomepageData {
  const sections = [...layout.sections];
  for (const [i, key] of HOME_SECTION_KEYS.entries()) {
    if (!ADDED_LATER.includes(key) || sections.some((s) => s.key === key)) continue;
    const before = HOME_SECTION_KEYS[i - 1];
    const at = sections.findIndex((s) => s.key === before);
    sections.splice(at < 0 ? sections.length : at + 1, 0, { key, enabled: true });
  }
  return { ...layout, sections };
}

export async function publicHomepage(preview: boolean): Promise<PublicHomepage> {
  const [layout, heroes, banners, destinations, routes, articles, features, promotions] = await Promise.all([
    publicSingleton('homepage', preview),
    publicList('hero', preview),
    publicList('banner', preview),
    publicList('destination', preview),
    publicList('route', preview),
    publicArticles(preview, { pageSize: 4 }),
    publicList('feature', preview),
    publicPromotions(preview),
  ]);
  return {
    layout: withNewSections((layout?.data as HomepageData) ?? DEFAULT_LAYOUT),
    hero: heroes[0] ?? null,
    banners,
    destinations: destinations.sort(byPopularity).map(destinationCard),
    routes,
    articles: articles.articles,
    features,
    promotions: promotions.filter((p) => p.data.placement === 'HOME_STRIP' || p.data.placement === 'HOME_SECTION' || p.data.placement === 'HOME_SEASONAL'),
    preview,
  };
}

const enabledNav = (items: NavItem[]): NavItem[] => items.filter((i) => i.enabled).map((i) => ({ ...i, children: enabledNav(i.children ?? []) }));

export async function publicSite(preview: boolean): Promise<PublicSite> {
  const [nav, footer, settings, seo, announcements] = await Promise.all([
    publicSingleton('navigation', preview),
    publicSingleton('footer', preview),
    getSiteSettings(),
    getSeoSettings(),
    publicPromotions(preview, 'SITE_BANNER'),
  ]);
  const og = settings.defaultOgImageId ? (await loadImages([settings.defaultOgImageId])).get(settings.defaultOgImageId) ?? null : null;
  return {
    navigation: enabledNav((nav?.data.items as NavItem[]) ?? []),
    footer: (footer?.data as FooterData) ?? null,
    settings: { siteName: settings.siteName, titleTemplate: settings.titleTemplate, defaultDescription: settings.defaultDescription, defaultOgImage: og, allowIndexing: seo.allowIndexing, twitterSite: seo.twitterSite },
    announcements: announcements.slice(0, 1),
    preview,
  };
}

const xml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

type SitemapUrl = { loc: string; lastmod: string; priority: string; images?: string[] };

/** Indexable, and not pointing search engines at another address. */
function listable(e: PublicEntry<CmsType>, path: string, base: string) {
  const seo = (e.data as { seo?: { robotsIndex?: boolean; canonicalUrl?: string } }).seo;
  if (!e.slug || seo?.robotsIndex === false) return false;
  const c = seo?.canonicalUrl;
  return !c || c === path || c === `${base}${path}`;
}

const imagesOf = (base: string, ...imgs: (CmsImage | null | undefined)[]) => imgs.filter((i): i is CmsImage => !!i).map((i) => (/^https?:/.test(i.url) ? i.url : `${base}${i.url}`));

/**
 * sitemap.xml (4.4): the homepage, listing pages, and every published, indexable destination, page and article
 * with its images. Empty while the site is closed to search engines (SEO management → Site SEO).
 */
export async function sitemapXml(baseUrl: string): Promise<string> {
  const base = baseUrl.replace(/\/$/, '');
  const [pages, articles, destinations, home, offers, seo] = await Promise.all([
    publicList('page', false),
    publicList('article', false),
    publicList('destination', false),
    publicSingleton('homepage', false),
    publicOffers(),
    getSeoSettings(),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const day = (e: PublicEntry<CmsType>) => (e.publishedAt ?? e.updatedAt).slice(0, 10);
  const urls: SitemapUrl[] = [];
  if (seo.allowIndexing) {
    urls.push({ loc: `${base}/`, lastmod: (home?.updatedAt ?? new Date().toISOString()).slice(0, 10), priority: '1.0' });
    urls.push({ loc: `${base}/destinations`, lastmod: today, priority: '0.7' });
    urls.push({ loc: `${base}/inspiration`, lastmod: today, priority: '0.6' });
    if (articles.some((a) => articleFormat(a.data) === 'BLOG')) urls.push({ loc: `${base}/blog`, lastmod: today, priority: '0.6' });
    if (offers.offers.length) urls.push({ loc: `${base}/offers`, lastmod: today, priority: '0.6' });
    urls.push({ loc: `${base}/help`, lastmod: today, priority: '0.4' });
    for (const d of destinations) {
      const path = `/destinations/${d.slug}`;
      if (listable(d, path, base)) urls.push({ loc: `${base}${path}`, lastmod: day(d), priority: '0.7', images: imagesOf(base, d.data.image, ...((d.data.gallery ?? []) as { image?: CmsImage | null }[]).map((g) => g.image)) });
    }
    for (const p of pages) if (listable(p, `/${p.slug}`, base)) urls.push({ loc: `${base}/${p.slug}`, lastmod: day(p), priority: '0.5', images: imagesOf(base, p.data.image) });
    for (const a of articles) if (listable(a, articlePath(a), base)) urls.push({ loc: `${base}${articlePath(a)}`, lastmod: day(a), priority: '0.7', images: imagesOf(base, a.data.image) });
  }
  // 7.1: every page in each language the site offers, each listing the others (hreflang), English as x-default.
  const langs = siteLanguages();
  const at = (loc: string, l: Locale) => (loc.startsWith(`${base}/`) ? `${base}${pathInLocale(loc.slice(base.length), l)}` : loc);
  const alternates = (u: SitemapUrl) =>
    langs.length > 1 ? [...langs.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${xml(at(u.loc, l))}"/>`), `<xhtml:link rel="alternate" hreflang="x-default" href="${xml(u.loc)}"/>`].join('') : '';
  const entry = (u: SitemapUrl, l: Locale) =>
    `  <url><loc>${xml(at(u.loc, l))}</loc><lastmod>${u.lastmod}</lastmod><priority>${u.priority}</priority>${alternates(u)}${(u.images ?? []).slice(0, 20).map((i) => `<image:image><image:loc>${xml(i)}</image:loc></image:image>`).join('')}</url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"${langs.length > 1 ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : ''}>\n${urls.flatMap((u) => langs.map((l) => entry(u, l))).join('\n')}\n</urlset>\n`;
}
