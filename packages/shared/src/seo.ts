import { articlePath, type ArticleFormat } from './cms';

/**
 * SEO management (4.4): site-wide SEO settings, the customer site's fixed pages and their metadata,
 * and the rules the API's robots.txt and server-rendered meta tags share with the customer app.
 */

/** Site-wide SEO settings, kept apart from the CMS settings so SEO managers can change them. */
export interface SeoSettings {
  /** Off on staging or before launch: robots.txt disallows everything and every page is noindex. */
  allowIndexing: boolean;
  /** Extra robots.txt lines (User-agent, Allow, Disallow, Crawl-delay or # comments), added after the built-in rules. */
  robotsExtra: string;
  /** Square logo for Organization structured data. */
  organizationLogoId?: string | null;
  /** Shown as twitter:site, e.g. "@yatrahyve". */
  twitterSite: string;
}

export const DEFAULT_SEO_SETTINGS: SeoSettings = {
  allowIndexing: true,
  robotsExtra: '',
  organizationLogoId: null,
  twitterSite: '',
};

/** Line shapes robots.txt may contain. */
export const ROBOTS_LINE = /^(\s*|#.*|(User-agent|Allow|Disallow|Crawl-delay|Sitemap)\s*:\s*\S.*)$/i;

export interface StaticPageSeo {
  title: string;
  description?: string;
  /** False: noindex (search results, private pages). */
  index?: boolean;
  /** Breadcrumb label; listing pages appear in the breadcrumbs of the entries under them. */
  crumb?: string;
}

/** The customer site's fixed pages. The server-rendered tags and the app's own useSeo read the same table. */
export const STATIC_PAGE_SEO: Record<string, StaticPageSeo> = {
  '/inspiration': { title: 'Travel inspiration', description: 'Guides, tips and stories for flying around Nepal.', crumb: 'Travel inspiration' },
  '/blog': { title: 'Blog', description: 'Stories, news and notes from the YatraHyve team.', crumb: 'Blog' },
  '/destinations': { title: 'Destinations', description: 'Places to fly to across Nepal: lakes, temples, national parks and mountain gateways.', crumb: 'Destinations' },
  '/offers': { title: 'Offers', description: 'Current YatraHyve promo codes for flights and buses in Nepal.' },
  '/help': { title: 'Help centre', description: 'Answers about baggage, tickets, ID, check-in, cancellations and refunds, plus how to reach YatraHyve support.' },
  '/status': { title: 'Flight status', description: 'Check whether a domestic flight in Nepal is on time.' },
  '/support': { title: 'Support requests', description: 'Ask YatraHyve support about a booking, a cancellation or a refund, and follow the replies.' },
  '/flights': { title: 'Flight search', index: false },
  '/bus': { title: 'Bus search', index: false },
};

/**
 * Private pages: never indexed, and robots.txt keeps crawlers out (checkout, accounts, bookings, tickets, previews).
 * Search result pages aren't here: crawlers may fetch them to read their noindex tag. A trailing slash matches
 * everything under it.
 */
export const PRIVATE_PAGE_PREFIXES = ['/checkout', '/bus/checkout', '/bus/trip/', '/account', '/booking/', '/ticket/', '/manage', '/pay/', '/cms-preview', '/support/', '/login', '/register', '/forgot-password', '/unsubscribe'];

export const isPrivatePath = (path: string) => PRIVATE_PAGE_PREFIXES.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p || path.startsWith(`${p}/`)));

/** "%s · YatraHyve" applied to a page title, unless the title already names the site. */
export function fullTitle(title: string | null | undefined, s: { siteName?: string; titleTemplate?: string } | null | undefined, fallback = 'YatraHyve — Flights across Nepal') {
  if (!title) return fallback;
  const site = s?.siteName || 'YatraHyve';
  return title.includes(site) ? title : (s?.titleTemplate || '%s · YatraHyve').replace('%s', title);
}

/** The public address of a page, article or destination (null for types without their own page). */
export function entryPath(type: string, slug: string | null, data: { format?: ArticleFormat | null; category?: string }): string | null {
  if (!slug) return null;
  if (type === 'page') return `/${slug}`;
  if (type === 'destination') return `/destinations/${slug}`;
  if (type === 'article') return articlePath({ slug, data });
  return null;
}

/** SEO overview checks (the CMS's SEO management screen). */
export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MIN = 70;
