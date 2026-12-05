import type { CouponData, PublicOffer } from './coupons';
import type { CampaignData } from './marketing';
/**
 * YatraHyve CMS contract shared by the API (validation, seed), the CMS app (forms)
 * and the customer app (rendering). Content is marketing copy only: fares,
 * seats and schedules always come from the airline integration.
 */

// ------------------------------------------------------------------ roles & permissions

/** The CMS's own roles (managed from the CMS user screen). Definitions and default grants: permissions.ts. */
export const CMS_ROLES = ['CMS_ADMIN', 'CONTENT_MANAGER', 'CONTENT_EDITOR', 'MARKETING_MANAGER', 'SEO_MANAGER'] as const;
export type CmsRole = (typeof CMS_ROLES)[number];

export const CMS_ROLE_LABELS: Record<CmsRole | 'SUPER_ADMIN', string> = {
  SUPER_ADMIN: 'Super Admin',
  CMS_ADMIN: 'CMS Administrator',
  CONTENT_MANAGER: 'Content Manager',
  CONTENT_EDITOR: 'Content Editor',
  MARKETING_MANAGER: 'Marketing Manager',
  SEO_MANAGER: 'SEO Manager',
};

/** Content areas a role may edit. */
export const CMS_AREAS = ['homepage', 'banners', 'destinations', 'tours', 'routes', 'articles', 'pages', 'promotions', 'coupons', 'navigation', 'footer', 'seo'] as const;
export type CmsArea = (typeof CMS_AREAS)[number];

/** Actions beyond editing. */
export const CMS_CAPABILITIES = ['publish', 'approve', 'media', 'users', 'settings', 'activity'] as const;
export type CmsCapability = (typeof CMS_CAPABILITIES)[number];

/** A role's CMS permissions expressed in CMS terms (derived from its cms.* permission grants). */
export interface CmsRolePolicy {
  areas: CmsArea[];
  capabilities: CmsCapability[];
  /** Only content the user created or was assigned. */
  ownOnly: boolean;
}
export type CmsPermissionMatrix = Record<CmsRole, CmsRolePolicy>;


// ------------------------------------------------------------------ content types & workflow

export const CMS_STATUSES = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'] as const;
export type CmsStatus = (typeof CMS_STATUSES)[number];

export const CMS_TYPES = ['homepage', 'hero', 'banner', 'destination', 'route', 'article', 'feature', 'page', 'faq', 'promotion', 'coupon', 'campaign', 'navigation', 'footer', 'tour'] as const;
export type CmsType = (typeof CMS_TYPES)[number];

export const CMS_SINGLETONS: CmsType[] = ['homepage', 'navigation', 'footer'];

/** Which permission area governs each content type. */
export const CMS_TYPE_AREA: Record<CmsType, CmsArea> = {
  homepage: 'homepage',
  hero: 'homepage',
  feature: 'homepage',
  banner: 'banners',
  destination: 'destinations',
  route: 'routes',
  article: 'articles',
  page: 'pages',
  faq: 'pages',
  promotion: 'promotions',
  coupon: 'coupons',
  campaign: 'promotions',
  navigation: 'navigation',
  footer: 'footer',
  tour: 'tours',
};

export const CMS_TYPE_LABELS: Record<CmsType, { one: string; many: string }> = {
  homepage: { one: 'Homepage layout', many: 'Homepage layout' },
  hero: { one: 'Hero', many: 'Hero section' },
  banner: { one: 'Banner', many: 'Homepage banners' },
  destination: { one: 'Destination', many: 'Destinations' },
  route: { one: 'Route', many: 'Popular routes' },
  article: { one: 'Article', many: 'Guides, articles & blog' },
  feature: { one: 'Feature', many: 'Why choose YatraHyve' },
  page: { one: 'Page', many: 'Pages' },
  faq: { one: 'FAQ', many: 'FAQs' },
  promotion: { one: 'Promotion', many: 'Promotions' },
  coupon: { one: 'Coupon', many: 'Coupons' },
  campaign: { one: 'Email campaign', many: 'Email campaigns' },
  navigation: { one: 'Navigation', many: 'Navigation' },
  footer: { one: 'Footer', many: 'Footer' },
  tour: { one: 'Tour page', many: 'Tours and activities' },
};

/** Types with a public URL slug. */
export const CMS_SLUG_TYPES: CmsType[] = ['article', 'page', 'destination'];

/** Page slugs that would shadow customer-app routes. */
export const RESERVED_PAGE_SLUGS = [
  'flights', 'checkout', 'booking', 'ticket', 'manage', 'status', 'help', 'login', 'register', 'forgot-password', 'account', 'pay',
  'inspiration', 'offers', 'destinations', 'tours', 'hotels', 'blog', 'faq', 'bus', 'support', 'unsubscribe', 'cms-preview', 'preview', 'design-preview', 'api', 'admin', 'cms', 'sitemap.xml', 'robots.txt', 'assets', 'media',
];

export const ARTICLE_CATEGORIES = ['Travel Guides', 'Destination Guides', 'Travel Tips', 'Nepal Tourism', 'Travel News'] as const;

/**
 * What kind of piece an article is (4.3). Guides and articles live under /inspiration; blog posts have their own
 * section at /blog. Entries saved before 4.3 have no format: guide categories read as guides, the rest as articles.
 */
export const ARTICLE_FORMATS = ['GUIDE', 'ARTICLE', 'BLOG'] as const;
export type ArticleFormat = (typeof ARTICLE_FORMATS)[number];
export const ARTICLE_FORMAT_LABELS: Record<ArticleFormat, { one: string; many: string }> = {
  GUIDE: { one: 'Travel guide', many: 'Travel guides' },
  ARTICLE: { one: 'Article', many: 'Articles' },
  BLOG: { one: 'Blog post', many: 'Blog' },
};
export function articleFormat(data: { format?: ArticleFormat | null; category?: string }): ArticleFormat {
  if (data.format && (ARTICLE_FORMATS as readonly string[]).includes(data.format)) return data.format;
  return /guide/i.test(data.category ?? '') ? 'GUIDE' : 'ARTICLE';
}
/** The public address of an article: blog posts under /blog, everything else under /inspiration. */
export const articlePath = (a: { slug: string | null; data: { format?: ArticleFormat | null; category?: string } }) =>
  `${articleFormat(a.data) === 'BLOG' ? '/blog' : '/inspiration'}/${a.slug ?? ''}`;

/** FAQ categories (4.3), in the order the Help centre and the FAQs page show them. */
export const FAQ_CATEGORIES = ['General', 'Booking', 'Payments', 'Tickets & check-in', 'Baggage', 'Changes & refunds', 'Buses', 'Account'] as const;
export type FaqCategory = (typeof FAQ_CATEGORIES)[number];

export const PROMOTION_PLACEMENTS = ['SITE_BANNER', 'HOME_STRIP', 'HOME_SECTION', 'HOME_SEASONAL', 'RESULTS_TOP'] as const;
export type PromotionPlacement = (typeof PROMOTION_PLACEMENTS)[number];
export const PROMOTION_PLACEMENT_LABELS: Record<PromotionPlacement, string> = {
  SITE_BANNER: 'Announcement bar (every page)',
  HOME_STRIP: 'Homepage — under the search',
  HOME_SECTION: 'Homepage — campaign section',
  HOME_SEASONAL: 'Homepage — seasonal campaign',
  RESULTS_TOP: 'Flight results — top of list',
};

/** Words that suggest a fare discount. Promotions using them must link the live coupon that honours the offer (4.2). */
export const DISCOUNT_TERMS = /\b(\d+\s?%|percent|discount|off\b|coupon|promo ?code|voucher|cashback|cash back|save npr|free flight|half price)/i;

/** Icons allowed for "Why choose YatraHyve" features (lucide names). */
export const FEATURE_ICONS = ['BadgeCheck', 'Receipt', 'ShieldCheck', 'Smartphone', 'Headset', 'Ticket', 'Clock', 'CreditCard', 'Plane', 'MapPin', 'Heart', 'Star', 'Zap', 'Globe'] as const;
export type FeatureIcon = (typeof FEATURE_ICONS)[number];

export const DESTINATION_MOTIFS = ['lake', 'peaks', 'temple', 'jungle', 'plains', 'hills'] as const;

/** Internal customer routes the navigation may link to (beyond CMS pages). */
export const NAV_INTERNAL_ROUTES = [
  { href: '/', label: 'Flights (home)' },
  { href: '/manage', label: 'Manage booking' },
  { href: '/status', label: 'Flight status' },
  { href: '/help', label: 'Help centre' },
  { href: '/inspiration', label: 'Travel inspiration' },
  { href: '/destinations', label: 'Destinations' },
  { href: '/blog', label: 'Blog' },
  { href: '/offers', label: 'Offers' },
  { href: '/account', label: 'My trips' },
] as const;

// ------------------------------------------------------------------ data shapes

export interface SeoFields {
  title?: string;
  description?: string;
  canonicalUrl?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImageId?: string | null;
  robotsIndex?: boolean;
  robotsFollow?: boolean;
}

export interface HomeSection {
  key: HomeSectionKey;
  enabled: boolean;
  eyebrow?: string;
  title?: string;
  subtitle?: string;
}
export const HOME_SECTION_KEYS = ['trust', 'banners', 'campaigns', 'seasonal', 'recommended', 'tours', 'routes', 'busRoutes', 'destinations', 'howItWorks', 'inspiration', 'whyChoose', 'support'] as const;
export type HomeSectionKey = (typeof HOME_SECTION_KEYS)[number];
export const HOME_SECTION_LABELS: Record<HomeSectionKey, string> = {
  trust: 'Trust strip',
  banners: 'Homepage banners',
  campaigns: 'Campaigns (promotions)',
  seasonal: 'Seasonal campaign',
  recommended: 'Recommended trips',
  tours: 'Featured tours and activities',
  routes: 'Popular flight routes',
  busRoutes: 'Popular bus routes',
  destinations: 'Popular destinations',
  howItWorks: 'How booking works',
  inspiration: 'Travel inspiration',
  whyChoose: 'Why choose YatraHyve',
  support: 'Customer support',
};

export interface HomepageData {
  sections: HomeSection[];
  whyChooseBody?: string;
  seo?: SeoFields;
}
export interface HeroData {
  eyebrow?: string;
  heading: string;
  highlight?: string;
  subheading?: string;
  backgroundImageId?: string | null;
  desktopImageId?: string | null;
  mobileImageId?: string | null;
  ctaLabel?: string;
  ctaHref?: string;
  showPopularRoutes?: boolean;
  /** Offer the Buses tab in the hero search while a bus supplier is open (2.5). Default true. */
  busSearch?: boolean;
  /** Which search tab is open first. Default flight. A visitor's own choice wins for the rest of their visit. */
  defaultProduct?: HomeSearchProduct;
}
export const HOME_SEARCH_PRODUCTS = ['flight', 'bus'] as const;
export type HomeSearchProduct = (typeof HOME_SEARCH_PRODUCTS)[number];
export const ROUTE_PRODUCTS = ['FLIGHT', 'BUS'] as const;
export type RouteProduct = (typeof ROUTE_PRODUCTS)[number];
export interface BannerData {
  description?: string;
  desktopImageId?: string | null;
  mobileImageId?: string | null;
  ctaLabel?: string;
  ctaHref?: string;
  theme?: 'dark' | 'light';
}
export interface GalleryImage {
  imageId?: string | null;
  caption?: string;
}
export interface DestinationData {
  airportCode?: string | null;
  /** 4.3: where it is. Country defaults to Nepal; city defaults to the title. */
  country?: string;
  city?: string;
  region?: string;
  /** Short line for cards. */
  description?: string;
  /** 4.3: the destination page's main text (rich text). */
  body?: string;
  imageId?: string | null;
  gallery?: GalleryImage[];
  /** 4.3: 0–100, editors' ranking. Higher shows first after featured destinations. */
  popularity?: number;
  featured?: boolean;
  seo?: SeoFields;
  colors?: [string, string];
  motif?: (typeof DESTINATION_MOTIFS)[number];
}
export interface RouteData {
  /** FLIGHT (default): airport codes. BUS (2.5): bus city codes, shown under Popular bus routes. */
  product?: RouteProduct;
  origin: string;
  destination: string;
  description?: string;
  imageId?: string | null;
  durationMinutes?: number | null;
  /** 4.3: shown under Recommended trips on the homepage, with an optional badge ("Festival pick"). */
  recommended?: boolean;
  badge?: string;
}
export interface ArticleData {
  excerpt?: string;
  imageId?: string | null;
  body: string;
  author?: string;
  category: (typeof ARTICLE_CATEGORIES)[number];
  format?: ArticleFormat;
  publishDate?: string | null;
  destinationCode?: string | null;
  seo?: SeoFields;
}
export interface FeatureData {
  description?: string;
  icon: FeatureIcon;
}
export interface FaqItem {
  q: string;
  a: string;
}
export interface PageData {
  body: string;
  imageId?: string | null;
  faqItems?: FaqItem[];
  /** 4.3: show the whole FAQ library (the faq entries), grouped by category, under the content. */
  showFaqLibrary?: boolean;
  seo?: SeoFields;
}
/** A FAQ (4.3). The entry title is the question; display order sorts it within its category. */
export interface FaqData {
  answer: string;
  category: FaqCategory;
  /** Listed on the Help centre's front page as well as the FAQs page. */
  showInHelp?: boolean;
}
export interface PublicFaq {
  id: string;
  q: string;
  a: string;
  category: FaqCategory;
  showInHelp: boolean;
}
export interface PromotionData {
  description?: string;
  imageId?: string | null;
  ctaLabel?: string;
  ctaHref?: string;
  placement: PromotionPlacement;
  priority?: number;
  /** The coupon this campaign advertises (4.2). It must be live for the promotion to be published or shown. */
  couponCode?: string | null;
  /**
   * For copy that implies a discount without a coupon: confirms a live Operations discount rule honours it.
   * Promotions that advertise a code link the coupon instead.
   */
  pricingClaimConfirmed?: boolean;
  /** Public output only: the linked coupon, resolved. */
  coupon?: PublicOffer | null;
}
export interface NavItem {
  id: string;
  label: string;
  kind: 'internal' | 'page' | 'external';
  href: string;
  enabled: boolean;
  newTab?: boolean;
  children?: NavItem[];
}
export interface NavigationData {
  items: NavItem[];
}
export interface FooterLink {
  label: string;
  href: string;
}
export interface FooterData {
  description?: string;
  companyName?: string;
  address?: string;
  registration?: string;
  contact: { phoneDisplay?: string; phoneHref?: string; mobileDisplay?: string; email?: string; hours?: string };
  columns: { title: string; links: FooterLink[] }[];
  legalLinks: FooterLink[];
  social: { platform: string; url: string }[];
  copyright?: string;
  paymentMethods: { name: string; imageId?: string | null }[];
}

/**
 * A tour or activity's page content (6.5). The bookable package (itinerary, departures, prices) lives in Operations;
 * this entry adds the marketing text and photos, linked by the package code. `featured` puts it on the homepage.
 */
export interface TourPageData {
  packageCode: string;
  description?: string;
  body?: string;
  highlights?: string[];
  imageId?: string | null;
  gallery?: GalleryImage[];
  featured?: boolean;
  popularity?: number;
  seo?: SeoFields;
}

export interface CmsTypeData {
  homepage: HomepageData;
  hero: HeroData;
  banner: BannerData;
  destination: DestinationData;
  route: RouteData;
  article: ArticleData;
  feature: FeatureData;
  page: PageData;
  faq: FaqData;
  promotion: PromotionData;
  coupon: CouponData;
  campaign: CampaignData;
  navigation: NavigationData;
  footer: FooterData;
  tour: TourPageData;
}

/** Resolved image as served to the customer app. */
export interface CmsImage {
  id: string;
  url: string;
  srcset: string;
  width: number | null;
  height: number | null;
  alt: string;
}

/** Public item: published data with `…ImageId` fields resolved to `…Image`. */
export interface PublicEntry<T extends CmsType = CmsType> {
  id: string;
  type: T;
  slug: string | null;
  title: string;
  displayOrder: number;
  publishedAt: string | null;
  updatedAt: string;
  startsAt: string | null;
  endsAt: string | null;
  data: CmsTypeData[T] & Record<string, any>;
}

export interface CmsSiteSettings {
  siteName: string;
  titleTemplate: string;
  defaultDescription: string;
  defaultOgImageId?: string | null;
  requireApproval: boolean;
  customerSiteUrl: string;
}

export const DEFAULT_SITE_SETTINGS: CmsSiteSettings = {
  siteName: 'YatraHyve',
  titleTemplate: '%s · YatraHyve',
  defaultDescription: 'Book domestic flights across Nepal with live airline fares, every tax shown up front, and e-tickets in minutes.',
  defaultOgImageId: null,
  requireApproval: true,
  customerSiteUrl: 'http://localhost:5173',
};

export interface PublicSite {
  navigation: NavItem[];
  footer: FooterData | null;
  settings: Pick<CmsSiteSettings, 'siteName' | 'titleTemplate' | 'defaultDescription'> & { defaultOgImage: CmsImage | null; allowIndexing: boolean; twitterSite: string };
  announcements: PublicEntry<'promotion'>[];
  preview: boolean;
}

export interface PublicHomepage {
  layout: HomepageData;
  hero: PublicEntry<'hero'> | null;
  banners: PublicEntry<'banner'>[];
  destinations: PublicEntry<'destination'>[];
  routes: PublicEntry<'route'>[];
  articles: PublicEntry<'article'>[];
  features: PublicEntry<'feature'>[];
  promotions: PublicEntry<'promotion'>[];
  preview: boolean;
}

/** /api/cms/destinations/:slug (4.3). */
export interface PublicDestinationPage {
  destination: PublicEntry<'destination'>;
  /** Published guides and articles about the destination's airport, newest first, without bodies. */
  guides: PublicEntry<'article'>[];
  /** Popular flight routes into the destination's airport. */
  routes: PublicEntry<'route'>[];
  /** Other destinations to explore. */
  more: PublicEntry<'destination'>[];
}

/** Sanity limit for rich text bodies (characters of HTML). */
export const CMS_MAX_HTML = 200_000;
