import sanitizeHtml from 'sanitize-html';
import { z } from 'zod';
import {
  ARTICLE_CATEGORIES,
  CAMPAIGN_AUDIENCES,
  ARTICLE_FORMATS,
  FAQ_CATEGORIES,
  CMS_MAX_HTML,
  DESTINATION_MOTIFS,
  FEATURE_ICONS,
  HOME_SEARCH_PRODUCTS,
  HOME_SECTION_KEYS,
  COUPON_AUDIENCES,
  COUPON_CALCS,
  COUPON_CODE_RE,
  PRODUCT_TYPES,
  PROMOTION_PLACEMENTS,
  RESERVED_PAGE_SLUGS,
  normalizeCouponCode,
  ROUTE_PRODUCTS,
  type CmsType,
} from '@yatrahyve/shared';

// ------------------------------------------------------------------ rich text

const RICH_TEXT: sanitizeHtml.IOptions = {
  allowedTags: ['h2', 'h3', 'h4', 'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'hr', 'code', 'pre', 'figure', 'figcaption'],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
  },
  allowedSchemes: ['https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['https'] },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    h1: 'h2', // the page template owns the <h1>
    a: (tagName, attribs) => {
      const out = { ...attribs };
      if (out.target && out.target !== '_blank') delete out.target;
      if (out.target === '_blank') out.rel = 'noopener noreferrer';
      return { tagName, attribs: out };
    },
  },
  exclusiveFilter: (frame) => frame.tag === 'img' && !/^(https:\/\/|\/api\/cms\/media\/)/.test(frame.attribs.src ?? ''),
};

/** Sanitise editor HTML: allow-listed tags/attributes, safe URL schemes only. */
export const sanitizeRichText = (html: string) => sanitizeHtml(html, RICH_TEXT).trim();

/** Strip all markup from plain-text fields. */
const plain = (max: number) =>
  z
    .string()
    .max(max * 2)
    .transform((s) => sanitizeHtml(s, { allowedTags: [], allowedAttributes: {} }).replace(/&amp;/g, '&').trim())
    .pipe(z.string().max(max));

const optPlain = (max: number) => plain(max).optional().default('');

// ------------------------------------------------------------------ links

/** Customer routes content may never link to (operational, auth and internal tools). */
export const FORBIDDEN_LINK_PREFIXES = ['/api', '/admin', '/cms', '/checkout', '/booking', '/ticket', '/pay', '/login', '/register', '/forgot-password', '/cms-preview', '/preview', '/design-preview'];

export function linkProblem(href: string): string | null {
  const h = href.trim();
  if (!h) return null;
  if (/^https:\/\/[^\s]+$/i.test(h)) return null;
  if (/^(mailto:|tel:)[^\s]+$/i.test(h)) return null;
  if (!h.startsWith('/') || h.startsWith('//')) return 'Use a site path starting with "/" or a full https:// address';
  const path = h.split(/[?#]/)[0].toLowerCase();
  if (FORBIDDEN_LINK_PREFIXES.some((p) => path === p || path.startsWith(p + '/'))) return `Links to ${path} are not allowed (operational or sign-in route)`;
  return null;
}

const href = z
  .string()
  .trim()
  .max(500)
  .superRefine((v, ctx) => {
    const p = linkProblem(v);
    if (p) ctx.addIssue({ code: 'custom', message: p });
  });
const optHref = href.optional().default('');

const imageId = z.string().uuid().nullish().transform((v) => v ?? null);
const airport = z.string().trim().toUpperCase().regex(/^[A-Z]{3,4}$/, 'Use the airport code, e.g. PKR');
const placeCode = z.string().trim().toUpperCase().regex(/^[A-Z]{3,4}$/, 'Use the airport or bus city code, e.g. PKR');
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens');

export const pageSlugSchema = slugSchema.refine((s) => !RESERVED_PAGE_SLUGS.includes(s), 'This URL is used by the booking site — choose another');

const seo = z
  .object({
    title: optPlain(70),
    description: optPlain(170),
    canonicalUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => !v || /^https:\/\/[^\s]+$/.test(v) || /^\/[^\s/][^\s]*$|^\/$/.test(v), 'Canonical URL must be https:// or a site path')
      .optional()
      .default(''),
    ogTitle: optPlain(90),
    ogDescription: optPlain(200),
    ogImageId: imageId,
    robotsIndex: z.boolean().optional().default(true),
    robotsFollow: z.boolean().optional().default(true),
  })
  .optional()
  .default({ robotsIndex: true, robotsFollow: true } as never);

const richText = z
  .string()
  .max(CMS_MAX_HTML, 'Content is too long')
  .transform(sanitizeRichText);

// ------------------------------------------------------------------ per-type data

/** Coupon codes: typed in any case, stored upper-case without spaces. */
const couponCode = z
  .string()
  .max(40)
  .transform(normalizeCouponCode)
  .pipe(z.string().regex(COUPON_CODE_RE, 'Use 3–24 letters, digits or dashes for the code, starting and ending with a letter or digit'));

/** Form fields send '' for "none". */
const blank = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === '' ? null : v), t);
const optMoney = blank(z.coerce.number().min(0.01).max(10_000_000).nullish().transform((v) => v ?? null));
const optCount = blank(z.coerce.number().int().min(1).max(10_000_000).nullish().transform((v) => v ?? null));
const optDate = blank(z.iso.datetime({ offset: true }).nullish().transform((v) => v || null));
const list = <T extends z.ZodTypeAny>(t: T, max: number) =>
  z
    .array(t)
    .max(max)
    .nullish()
    .transform((v) => (v?.length ? [...new Set(v)] : null));

/** A coupon (4.2). The entry title is its name. Checked again against Operations' limits on approval and publish. */
const coupon = z
  .object({
    code: couponCode,
    description: optPlain(300),
    calc: z.enum(COUPON_CALCS),
    value: z.coerce.number().positive('The discount must be more than zero').max(10_000_000),
    maxDiscount: optMoney,
    minSpend: optMoney,
    products: list(z.enum(PRODUCT_TYPES), PRODUCT_TYPES.length),
    supplierCodes: list(z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/, 'Unknown supplier code'), 20),
    origin: blank(placeCode.nullish().transform((v) => v || null)),
    destination: blank(placeCode.nullish().transform((v) => v || null)),
    audience: z.enum(COUPON_AUDIENCES).default('EVERYONE'),
    validFrom: optDate,
    validTo: optDate,
    maxUses: optCount,
    maxUsesPerCustomer: optCount,
    budget: optMoney,
    showOnOffersPage: z.boolean().optional().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.calc === 'PERCENT' && v.value > 100) ctx.addIssue({ code: 'custom', path: ['value'], message: 'A percentage cannot be more than 100' });
    if (v.calc === 'FIXED' && v.maxDiscount != null && v.maxDiscount < v.value) ctx.addIssue({ code: 'custom', path: ['maxDiscount'], message: 'The maximum discount is below the amount off' });
    if (v.validFrom && v.validTo && new Date(v.validTo) <= new Date(v.validFrom)) ctx.addIssue({ code: 'custom', path: ['validTo'], message: '"Valid until" must be after "valid from"' });
    if (v.maxUses != null && v.maxUsesPerCustomer != null && v.maxUsesPerCustomer > v.maxUses) ctx.addIssue({ code: 'custom', path: ['maxUsesPerCustomer'], message: 'Uses per customer is more than uses in total' });
  });

const navItem: z.ZodType<any> = z.lazy(() =>
  z.object({
    id: z.string().min(1).max(40),
    label: plain(40).pipe(z.string().min(1, 'Menu label is required')),
    kind: z.enum(['internal', 'page', 'external']),
    href: z.string().trim().min(1, 'Link is required').max(500),
    enabled: z.boolean().default(true),
    newTab: z.boolean().optional().default(false),
    children: z.array(navItem).max(12).optional().default([]),
  }).superRefine((v, ctx) => {
    if (v.kind === 'external' && !/^https:\/\/[^\s]+$/i.test(v.href)) ctx.addIssue({ code: 'custom', path: ['href'], message: 'External links must start with https://' });
    if (v.kind !== 'external') {
      const p = linkProblem(v.href);
      if (p || !v.href.startsWith('/')) ctx.addIssue({ code: 'custom', path: ['href'], message: p ?? 'Internal links must start with "/"' });
    }
  }),
);

const footerLink = z.object({ label: plain(60).pipe(z.string().min(1)), href });

export const TYPE_SCHEMAS: Record<CmsType, z.ZodTypeAny> = {
  homepage: z.object({
    sections: z
      .array(
        z.object({
          key: z.enum(HOME_SECTION_KEYS),
          enabled: z.boolean(),
          eyebrow: optPlain(60),
          title: optPlain(120),
          subtitle: optPlain(240),
        }),
      )
      .max(HOME_SECTION_KEYS.length)
      .refine((s) => new Set(s.map((x) => x.key)).size === s.length, 'Each section can appear once'),
    whyChooseBody: optPlain(400),
    seo,
  }),
  hero: z.object({
    eyebrow: optPlain(60),
    heading: plain(90).pipe(z.string().min(3, 'Heading is required')),
    highlight: optPlain(80),
    subheading: optPlain(240),
    backgroundImageId: imageId,
    desktopImageId: imageId,
    mobileImageId: imageId,
    ctaLabel: optPlain(30),
    ctaHref: optHref,
    showPopularRoutes: z.boolean().optional().default(true),
    busSearch: z.boolean().optional().default(true),
    defaultProduct: z.enum(HOME_SEARCH_PRODUCTS).optional().default('flight'),
  }),
  banner: z.object({
    description: optPlain(240),
    desktopImageId: imageId,
    mobileImageId: imageId,
    ctaLabel: optPlain(30),
    ctaHref: optHref,
    theme: z.enum(['dark', 'light']).optional().default('dark'),
  }),
  destination: z.object({
    airportCode: airport.nullish().or(z.literal('')).transform((v) => v || null),
    country: plain(60).optional().transform((v) => v || 'Nepal'),
    city: optPlain(60),
    region: optPlain(40),
    description: optPlain(300),
    body: richText.optional().default(''),
    imageId,
    gallery: z
      .array(z.object({ imageId: z.string().uuid('Pick a gallery photo'), caption: optPlain(140) }))
      .max(12, 'A gallery holds up to 12 photos')
      .optional()
      .default([]),
    popularity: z.coerce.number().int().min(0).max(100).optional().default(0),
    featured: z.boolean().optional().default(false),
    colors: z.tuple([hex, hex]).optional(),
    motif: z.enum(DESTINATION_MOTIFS).optional(),
    seo,
  }),
  route: z
    .object({
      product: z.enum(ROUTE_PRODUCTS).optional().default('FLIGHT'),
      origin: placeCode,
      destination: placeCode,
      description: optPlain(240),
      imageId,
      // Flights: block time up to 10 h. Buses (2.5): journey time up to a day.
      durationMinutes: z.coerce.number().int().min(5).max(1440).nullish().transform((v) => v ?? null),
      recommended: z.boolean().optional().default(false),
      badge: optPlain(30),
    })
    .refine((v) => v.origin !== v.destination, { path: ['destination'], message: 'Origin and destination must differ' })
    .refine((v) => v.product === 'BUS' || v.durationMinutes === null || v.durationMinutes <= 600, { path: ['durationMinutes'], message: 'A flight time is at most 600 minutes' }),
  article: z.object({
    excerpt: optPlain(300),
    imageId,
    body: richText,
    author: optPlain(80),
    category: z.enum(ARTICLE_CATEGORIES),
    // No default: entries from before 4.3 keep reading as guide or article by category (articleFormat).
    format: z.enum(ARTICLE_FORMATS).optional(),
    publishDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal('')).transform((v) => v || null),
    destinationCode: airport.nullish().or(z.literal('')).transform((v) => v || null),
    seo,
  }),
  feature: z.object({
    description: optPlain(240),
    icon: z.enum(FEATURE_ICONS),
  }),
  page: z.object({
    body: richText.optional().default(''),
    imageId,
    faqItems: z
      .array(z.object({ q: plain(200).pipe(z.string().min(3)), a: plain(2000).pipe(z.string().min(1)) }))
      .max(100)
      .optional()
      .default([]),
    showFaqLibrary: z.boolean().optional().default(false),
    seo,
  }),
  faq: z.object({
    answer: plain(2000).pipe(z.string().min(1, 'Write the answer')),
    category: z.enum(FAQ_CATEGORIES),
    showInHelp: z.boolean().optional().default(false),
  }),
  promotion: z.object({
    description: optPlain(300),
    imageId,
    ctaLabel: optPlain(30),
    ctaHref: optHref,
    placement: z.enum(PROMOTION_PLACEMENTS),
    priority: z.coerce.number().int().min(0).max(100).optional().default(0),
    couponCode: blank(couponCode.nullish().transform((v) => v || null)),
    pricingClaimConfirmed: z.boolean().optional().default(false),
  }),
  coupon,
  // 4.5: plain text, so every campaign email uses the same escaped layout as the rest of our email.
  campaign: z.object({
    subject: plain(150).pipe(z.string().min(3, 'Write a subject line')),
    body: z
      .string()
      .max(10_000)
      .transform((s) => sanitizeHtml(s, { allowedTags: [], allowedAttributes: {} }).replace(/&amp;/g, '&').replace(/\r\n/g, '\n').trim())
      .pipe(z.string().min(10, 'Write the email').max(5000, 'Keep the email under 5,000 characters')),
    ctaLabel: optPlain(40),
    ctaUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => !v || /^https:\/\/[^\s]+$/.test(v) || /^\/[^\s]*$/.test(v), 'Use https:// or a site path like /offers')
      .optional()
      .default(''),
    audience: z.enum(CAMPAIGN_AUDIENCES).optional().default('ALL'),
  }),
  /** 6.5: a tour or activity page, linked to the bookable package in Operations by its code. */
  tour: z.object({
    packageCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{2,39}$/, 'Use the package code from Operations, e.g. POON-HILL-4D'),
    description: optPlain(300),
    body: richText.optional().default(''),
    highlights: z.array(plain(140).pipe(z.string().min(1))).max(10, 'Up to 10 highlights').optional().default([]),
    imageId,
    gallery: z
      .array(z.object({ imageId: z.string().uuid('Pick a gallery photo'), caption: optPlain(140) }))
      .max(12, 'A gallery holds up to 12 photos')
      .optional()
      .default([]),
    featured: z.boolean().optional().default(false),
    popularity: z.coerce.number().int().min(0).max(100).optional().default(0),
    seo,
  }),
  navigation: z.object({ items: z.array(navItem).max(12) }),
  footer: z.object({
    description: optPlain(400),
    companyName: optPlain(120),
    address: optPlain(200),
    registration: optPlain(120),
    contact: z.object({
      phoneDisplay: optPlain(30),
      phoneHref: z.string().trim().max(40).regex(/^(tel:\+?[0-9]{6,15})?$/, 'Use tel:+977…').optional().default(''),
      mobileDisplay: optPlain(30),
      email: z.string().trim().max(120).refine((v) => !v || z.string().email().safeParse(v).success, 'Invalid email').optional().default(''),
      hours: optPlain(30),
    }),
    columns: z.array(z.object({ title: plain(40).pipe(z.string().min(1)), links: z.array(footerLink).max(12) })).max(5),
    legalLinks: z.array(footerLink).max(10),
    social: z.array(z.object({ platform: z.enum(['facebook', 'instagram', 'x', 'youtube', 'tiktok', 'linkedin']), url: z.string().trim().regex(/^https:\/\/[^\s]+$/, 'Use a full https:// address') })).max(8),
    copyright: optPlain(200),
    paymentMethods: z.array(z.object({ name: plain(30).pipe(z.string().min(1)), imageId })).max(10),
  }),
};

/** Common entry fields (columns, not data). */
export const entryMetaSchema = z.object({
  title: plain(200).pipe(z.string().min(2, 'Title is required')),
  slug: z.string().trim().max(120).nullish(),
  startsAt: z.string().datetime({ offset: true }).nullish(),
  endsAt: z.string().datetime({ offset: true }).nullish(),
  displayOrder: z.coerce.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
  assignedTo: z.string().uuid().nullish(),
});

/** Every `…ImageId` value in a data object (deep). */
export function collectImageIds(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => collectImageIds(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (/ImageId$|^imageId$/.test(k) && typeof v === 'string') out.add(v);
      else collectImageIds(v, out);
    }
  }
  return out;
}
