import { AlertTriangle, ArrowDown, ArrowUp, BadgeCheck, Clock, CreditCard, Globe, Headset, Heart, MapPin, Plane, Plus, Receipt, ShieldCheck, Smartphone, Star, Ticket, Trash2, Zap } from 'lucide-react';

const ICON_LIB = { BadgeCheck, Receipt, ShieldCheck, Smartphone, Headset, Ticket, Clock, CreditCard, Plane, MapPin, Heart, Star, Zap, Globe };
import {
  ARTICLE_CATEGORIES,
  ARTICLE_FORMATS,
  ARTICLE_FORMAT_LABELS,
  FAQ_CATEGORIES,
  articleFormat,
  DESTINATION_MOTIFS,
  DISCOUNT_TERMS,
  FEATURE_ICONS,
  PROMOTION_PLACEMENTS,
  PROMOTION_PLACEMENT_LABELS,
  type CmsType,
  type FaqItem,
} from '@yatrahyve/shared';
import { ImageField } from './MediaPicker';
import { CouponForm, CouponLink, NEW_COUPON } from './CouponForm';
import { CampaignForm, NEW_CAMPAIGN } from './CampaignForm';
import { Suspense, lazy } from 'react';

// The editor (TipTap/ProseMirror) is the biggest dependency — load it only when a page or article is opened.
const LazyRichText = lazy(() => import('./RichText').then((m) => ({ default: m.RichText })));
function RichText(p: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Suspense fallback={<div className="h-72 animate-pulse rounded-xl border border-line bg-mist" />}>
      <LazyRichText {...p} />
    </Suspense>
  );
}
import { AirportSelect, BusCitySelect, LinkInput, SeoFields, TextField } from './fields';
import { Btn, Field, Input, Notice, SectionHeading, Select, Textarea, Toggle, cx } from './ui';

export type Data = Record<string, any>;

/** Starting data for a new item of each type. */
export const NEW_DATA: Partial<Record<CmsType, Data>> = {
  hero: { heading: '', highlight: '', subheading: '', eyebrow: '', ctaLabel: '', ctaHref: '', showPopularRoutes: true, busSearch: true, defaultProduct: 'flight', backgroundImageId: null, desktopImageId: null, mobileImageId: null },
  banner: { description: '', ctaLabel: '', ctaHref: '', theme: 'dark', desktopImageId: null, mobileImageId: null },
  destination: { airportCode: null, country: 'Nepal', city: '', region: '', description: '', body: '', imageId: null, gallery: [], popularity: 0, featured: false, colors: ['#0B5D5B', '#6DBDB6'], motif: 'hills', seo: { robotsIndex: true, robotsFollow: true } },
  route: { product: 'FLIGHT', origin: 'KTM', destination: '', description: '', imageId: null, durationMinutes: null, recommended: false, badge: '' },
  article: { format: 'GUIDE', category: 'Travel Guides', author: '', publishDate: null, destinationCode: null, excerpt: '', imageId: null, body: '', seo: { robotsIndex: true, robotsFollow: true } },
  feature: { icon: 'BadgeCheck', description: '' },
  page: { body: '', imageId: null, faqItems: [], showFaqLibrary: false, seo: { robotsIndex: true, robotsFollow: true } },
  faq: { answer: '', category: 'General', showInHelp: false },
  promotion: { placement: 'HOME_SECTION', priority: 0, description: '', imageId: null, ctaLabel: '', ctaHref: '', couponCode: null, pricingClaimConfirmed: false },
  coupon: NEW_COUPON,
  campaign: NEW_CAMPAIGN,
  tour: { packageCode: '', description: '', body: '', highlights: [], imageId: null, gallery: [], featured: false, popularity: 0, seo: { robotsIndex: true, robotsFollow: true } },
};

/** The part of a public URL before the slug: /inspiration/ or /blog/ for articles (by format), /destinations/, or /. */
export function slugPrefix(type: CmsType, data?: Data): string {
  if (type === 'article') return articleFormat(data ?? {}) === 'BLOG' ? '/blog/' : '/inspiration/';
  if (type === 'destination') return '/destinations/';
  return '/';
}

/** Where on the customer site an item shows up (for preview). */
export function previewPath(type: CmsType, slug: string | null, data?: Data): string | null {
  // A coupon has nothing to preview: it is usable at checkout once published, or not at all.
  if (type === 'coupon') return null;
  // A campaign is an email, not a page: the editor has its own email preview.
  if (type === 'campaign') return null;
  if (type === 'article' || type === 'destination') return slug ? `${slugPrefix(type, data)}${slug}` : slugPrefix(type, data).replace(/\/$/, '');
  if (type === 'page') return slug ? `/${slug}` : '/';
  if (type === 'faq') return data?.showInHelp ? '/help' : '/faqs';
  // A tour's page address is set in Operations with the package; the list shows every package on sale.
  if (type === 'tour') return '/tours';
  return '/';
}

interface Props {
  type: CmsType;
  data: Data;
  set: (patch: Data) => void;
  title: string;
  slug: string | null;
  disabled?: boolean;
  /** The entry has been live (coupon codes are locked then). */
  published?: boolean;
}

export function TypeForm(p: Props) {
  switch (p.type) {
    case 'hero':
      return <HeroForm {...p} />;
    case 'banner':
      return <BannerForm {...p} />;
    case 'destination':
      return <DestinationForm {...p} />;
    case 'route':
      return <RouteForm {...p} />;
    case 'article':
      return <ArticleForm {...p} />;
    case 'feature':
      return <FeatureForm {...p} />;
    case 'page':
      return <PageForm {...p} />;
    case 'faq':
      return <FaqForm {...p} />;
    case 'promotion':
      return <PromotionForm {...p} />;
    case 'coupon':
      return <CouponForm data={p.data} set={p.set} disabled={p.disabled} locked={p.published} />;
    case 'tour':
      return <TourForm {...p} />;
    case 'campaign':
      return <CampaignForm data={p.data} set={p.set} disabled={p.disabled || p.published} sent={p.published} />;
    default:
      return <Notice tone="warning">This content type has its own editor.</Notice>;
  }
}

const Grid = ({ children, cols = 2 }: { children: React.ReactNode; cols?: 2 | 3 }) => <div className={cx('grid gap-4', cols === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>{children}</div>;

function HeroForm({ data, set, disabled }: Props) {
  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <SectionHeading title="Text" hint="The search box always sits under this text. Its fields can’t be changed here; which products it offers can (below)." />
        <TextField label="Small label above the heading" value={data.eyebrow} onChange={(v) => set({ eyebrow: v })} max={60} disabled={disabled} />
        <Grid>
          <TextField label="Heading" required value={data.heading} onChange={(v) => set({ heading: v })} max={90} disabled={disabled} />
          <TextField label="Highlighted second line" value={data.highlight} onChange={(v) => set({ highlight: v })} max={80} hint="Shown in marigold under the heading." disabled={disabled} />
        </Grid>
        <TextField label="Sub-heading" value={data.subheading} onChange={(v) => set({ subheading: v })} max={240} multiline disabled={disabled} />
        <Toggle checked={data.showPopularRoutes !== false} onChange={(v) => set({ showPopularRoutes: v })} label="Show popular route shortcuts under the search" disabled={disabled} />
      </div>
      <div className="space-y-4">
        <SectionHeading title="Search" hint="Buses appear only while a bus supplier is open in Operations. With none open, the hero shows flight search alone, whatever is set here." />
        <Toggle checked={data.busSearch !== false} onChange={(v) => set({ busSearch: v, ...(v ? {} : { defaultProduct: 'flight' }) })} label="Offer bus search (Flights / Buses tabs)" disabled={disabled} />
        <Field label="Tab open first" hint="A visitor’s own choice is remembered for the rest of their visit.">
          <Select value={data.defaultProduct ?? 'flight'} onChange={(e) => set({ defaultProduct: e.target.value })} disabled={disabled || data.busSearch === false}>
            <option value="flight">Flights</option>
            <option value="bus">Buses</option>
          </Select>
        </Field>
      </div>
      <div className="space-y-4">
        <SectionHeading title="Images" hint="Optional. Without images the illustrated Himalayan backdrop is used. Text sits on a dark overlay, so busy photos stay readable." />
        <ImageField label="Background image" value={data.backgroundImageId} onChange={(v) => set({ backgroundImageId: v })} folder="banners" aspect="aspect-[3/1]" disabled={disabled} />
        <Grid>
          <ImageField label="Desktop banner image" value={data.desktopImageId} onChange={(v) => set({ desktopImageId: v })} folder="banners" hint="Wide, 1920 × 800 px or larger. Overrides the background on large screens." disabled={disabled} />
          <ImageField label="Mobile banner image" value={data.mobileImageId} onChange={(v) => set({ mobileImageId: v })} folder="banners" aspect="aspect-[4/5]" hint="Portrait, 900 × 1100 px." disabled={disabled} />
        </Grid>
      </div>
      <div className="space-y-4">
        <SectionHeading title="Call to action (optional)" />
        <Grid>
          <TextField label="Button text" value={data.ctaLabel} onChange={(v) => set({ ctaLabel: v })} max={30} disabled={disabled} />
          <LinkInput label="Button destination" value={data.ctaHref} onChange={(v) => set({ ctaHref: v })} disabled={disabled} />
        </Grid>
      </div>
    </div>
  );
}

function BannerForm({ data, set, disabled }: Props) {
  return (
    <div className="space-y-5">
      <TextField label="Description" value={data.description} onChange={(v) => set({ description: v })} max={240} multiline disabled={disabled} />
      <Grid>
        <ImageField label="Desktop image" value={data.desktopImageId} onChange={(v) => set({ desktopImageId: v })} folder="banners" aspect="aspect-[16/6]" hint="1600 × 600 px recommended." disabled={disabled} />
        <ImageField label="Mobile image" value={data.mobileImageId} onChange={(v) => set({ mobileImageId: v })} folder="banners" aspect="aspect-[4/5]" hint="Optional. Falls back to the desktop image." disabled={disabled} />
      </Grid>
      <Grid>
        <TextField label="Button text" value={data.ctaLabel} onChange={(v) => set({ ctaLabel: v })} max={30} disabled={disabled} />
        <LinkInput label="Button destination" value={data.ctaHref} onChange={(v) => set({ ctaHref: v })} disabled={disabled} />
      </Grid>
      <Field label="Text colour">
        <Select value={data.theme ?? 'dark'} onChange={(e) => set({ theme: e.target.value })} disabled={disabled}>
          <option value="dark">White text on dark overlay</option>
          <option value="light">Dark text on light overlay</option>
        </Select>
      </Field>
    </div>
  );
}

function GalleryEditor({ items, onChange, disabled, folder = 'destinations' }: { items: { imageId: string | null; caption?: string }[]; onChange: (v: { imageId: string | null; caption?: string }[]) => void; disabled?: boolean; folder?: string }) {
  return (
    <div className="space-y-3">
      {items.map((g, i) => (
        <div key={i} className="grid gap-3 rounded-xl border border-line bg-white p-3 sm:grid-cols-[1fr_1.4fr_auto]">
          <ImageField label={`Photo ${i + 1}`} value={g.imageId} onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, imageId: v } : x)))} folder={folder} aspect="aspect-[4/3]" disabled={disabled} />
          <TextField label="Caption" value={g.caption ?? ''} onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, caption: v } : x)))} max={140} multiline disabled={disabled} />
          {!disabled && (
            <Btn size="sm" variant="ghost" type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`Remove photo ${i + 1}`} className="self-start">
              <Trash2 className="h-3.5 w-3.5 text-rhodo-600" />
            </Btn>
          )}
        </div>
      ))}
      {!disabled && items.length < 12 && (
        <Btn variant="secondary" type="button" onClick={() => onChange([...items, { imageId: null, caption: '' }])}>
          <Plus className="h-4 w-4" /> Add photo
        </Btn>
      )}
    </div>
  );
}

function DestinationForm({ data, set, title, slug, disabled }: Props) {
  const colors: [string, string] = data.colors ?? ['#0B5D5B', '#6DBDB6'];
  const gallery = data.gallery ?? [];
  return (
    <div className="space-y-5">
      <Grid cols={3}>
        <TextField label="Country" value={data.country ?? 'Nepal'} onChange={(v) => set({ country: v })} max={60} disabled={disabled} />
        <TextField label="Region / province" value={data.region} onChange={(v) => set({ region: v })} max={40} disabled={disabled} />
        <TextField label="City or town" value={data.city ?? ''} onChange={(v) => set({ city: v })} max={60} hint="If it differs from the name, e.g. Sauraha for Chitwan." disabled={disabled} />
      </Grid>
      <Grid>
        <AirportSelect label="Airport" optional value={data.airportCode} onChange={(v) => set({ airportCode: v })} hint="Adds “Flights from Kathmandu”, the routes there and the guides written about this airport. Leave empty for a non-flight destination." disabled={disabled} />
        <Field label="Popularity (0–100)" hint="Higher shows first, after featured destinations.">
          <Input type="number" min={0} max={100} value={data.popularity ?? 0} onChange={(e) => set({ popularity: e.target.value === '' ? 0 : Number(e.target.value) })} disabled={disabled} />
        </Field>
      </Grid>
      <TextField label="Short description" value={data.description} onChange={(v) => set({ description: v })} max={300} multiline hint="On cards and as the default meta description." disabled={disabled} />
      <ImageField label="Destination photo" value={data.imageId} onChange={(v) => set({ imageId: v })} folder="destinations" aspect="aspect-[4/3]" hint="Landscape, 1200 × 900 px. Without a photo an illustrated card is generated from the colours below." disabled={disabled} />
      <Toggle checked={!!data.featured} onChange={(v) => set({ featured: v })} label="Featured" hint="Featured destinations are shown first and larger." disabled={disabled} />
      <div>
        <p className="mb-1.5 text-sm font-semibold text-ink">About the destination</p>
        <p className="mb-2 text-xs text-ink-faint">The main text of its page. Travel guides linked to the same airport are listed underneath automatically.</p>
        <RichText value={data.body ?? ''} onChange={(v) => set({ body: v })} disabled={disabled} />
      </div>
      <details className="rounded-xl border border-line bg-cloud p-4" open={gallery.length > 0}>
        <summary className="cursor-pointer text-sm font-bold text-ink">Gallery ({gallery.length})</summary>
        <p className="mt-1 text-xs text-ink-faint">Up to 12 photos, shown on the destination page.</p>
        <div className="mt-4">
          <GalleryEditor items={gallery} onChange={(v) => set({ gallery: v })} disabled={disabled} />
        </div>
      </details>
      <details className="rounded-xl border border-line bg-cloud p-4">
        <summary className="cursor-pointer text-sm font-bold text-ink">SEO & sharing</summary>
        <div className="mt-4">
          <SeoFields value={data.seo} onChange={(v) => set({ seo: v })} fallbackTitle={title} fallbackDescription={data.description} path={`/destinations/${slug ?? ''}`} disabled={disabled} />
        </div>
      </details>
      <details className="rounded-xl border border-line bg-cloud p-4">
        <summary className="cursor-pointer text-sm font-semibold text-ink">Illustration fallback</summary>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Colour 1">
            <Input type="color" value={colors[0]} onChange={(e) => set({ colors: [e.target.value, colors[1]] })} className="h-10 p-1" disabled={disabled} />
          </Field>
          <Field label="Colour 2">
            <Input type="color" value={colors[1]} onChange={(e) => set({ colors: [colors[0], e.target.value] })} className="h-10 p-1" disabled={disabled} />
          </Field>
          <Field label="Motif">
            <Select value={data.motif ?? 'hills'} onChange={(e) => set({ motif: e.target.value })} disabled={disabled}>
              {DESTINATION_MOTIFS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Select>
          </Field>
        </div>
      </details>
    </div>
  );
}

/** Marketing content for a tour package (6.5): linked by the package code from Operations, which owns dates and prices. */
function TourForm({ data, set, title, disabled }: Props) {
  const gallery = data.gallery ?? [];
  const highlights: string[] = data.highlights ?? [];
  return (
    <div className="space-y-5">
      <Notice tone="info">The itinerary, departures, prices and cancellation terms are managed in Operations → Tours and activities. This entry adds the photos and the words customers read.</Notice>
      <Grid>
        <Field label="Package code" hint="Exactly as in Operations, e.g. SAMPLE-POONHILL. One published entry per package.">
          <Input value={data.packageCode ?? ''} onChange={(e) => set({ packageCode: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40) })} className="font-mono uppercase" disabled={disabled} />
        </Field>
        <Field label="Popularity (0–100)" hint="Higher shows first in lists, after featured tours.">
          <Input type="number" min={0} max={100} value={data.popularity ?? 0} onChange={(e) => set({ popularity: e.target.value === '' ? 0 : Number(e.target.value) })} disabled={disabled} />
        </Field>
      </Grid>
      <TextField label="Short description" value={data.description ?? ''} onChange={(v) => set({ description: v })} max={300} multiline hint="Under the title on the tour page and as the default meta description." disabled={disabled} />
      <Field label="Highlights" hint="One per line, up to 8. Shown as a checklist on the tour page.">
        <Textarea rows={4} value={highlights.join('\n')} onChange={(e) => set({ highlights: e.target.value.split('\n').map((x) => x.slice(0, 120)).slice(0, 8) })} onBlur={() => set({ highlights: highlights.map((x) => x.trim()).filter(Boolean) })} disabled={disabled} />
      </Field>
      <ImageField label="Main photo" value={data.imageId} onChange={(v) => set({ imageId: v })} folder="tours" aspect="aspect-[4/3]" hint="Landscape, 1600 × 900 px or larger. Without a photo an illustration is shown." disabled={disabled} />
      <Toggle checked={!!data.featured} onChange={(v) => set({ featured: v })} label="Featured on the homepage" hint="Shown in “Featured tours and activities” while the package is on sale and has open dates." disabled={disabled} />
      <div>
        <p className="mb-1.5 text-sm font-semibold text-ink">About the tour</p>
        <p className="mb-2 text-xs text-ink-faint">The longer story on the tour page, under the highlights.</p>
        <RichText value={data.body ?? ''} onChange={(v) => set({ body: v })} disabled={disabled} />
      </div>
      <details className="rounded-xl border border-line bg-cloud p-4" open={gallery.length > 0}>
        <summary className="cursor-pointer text-sm font-bold text-ink">Gallery ({gallery.length})</summary>
        <p className="mt-1 text-xs text-ink-faint">Up to 12 photos, shown on the tour page.</p>
        <div className="mt-4">
          <GalleryEditor items={gallery} onChange={(v) => set({ gallery: v })} disabled={disabled} folder="tours" />
        </div>
      </details>
      <details className="rounded-xl border border-line bg-cloud p-4">
        <summary className="cursor-pointer text-sm font-bold text-ink">SEO & sharing</summary>
        <div className="mt-4">
          <SeoFields value={data.seo} onChange={(v) => set({ seo: v })} fallbackTitle={title} fallbackDescription={data.description} path="/tours" disabled={disabled} />
        </div>
      </details>
    </div>
  );
}

function RouteForm({ data, set, disabled }: Props) {
  const bus = data.product === 'BUS';
  return (
    <div className="space-y-5">
      <Notice>Routes link to a live search. Fares and seats are never stored here — they always come from the airline or bus operator when the customer searches.</Notice>
      <Field label="Travel by" hint="Flight routes show under Popular flight routes; bus routes under Popular bus routes (only while a bus supplier is open).">
        <Select value={bus ? 'BUS' : 'FLIGHT'} onChange={(e) => set({ product: e.target.value, origin: e.target.value === 'BUS' ? data.origin : 'KTM', destination: '', durationMinutes: null })} disabled={disabled}>
          <option value="FLIGHT">Flight</option>
          <option value="BUS">Bus</option>
        </Select>
      </Field>
      <Grid>
        {bus ? (
          <>
            <BusCitySelect label="From" value={data.origin} onChange={(v) => set({ origin: v })} disabled={disabled} />
            <BusCitySelect label="To" value={data.destination} onChange={(v) => set({ destination: v })} disabled={disabled} />
          </>
        ) : (
          <>
            <AirportSelect label="From" value={data.origin} onChange={(v) => set({ origin: v })} disabled={disabled} />
            <AirportSelect label="To" value={data.destination} onChange={(v) => set({ destination: v })} disabled={disabled} />
          </>
        )}
      </Grid>
      <Grid>
        <Field label={bus ? 'Typical journey time (minutes)' : 'Typical flight time (minutes)'} hint={bus ? 'Optional, shown as “~7 h”. Use the operator’s published timetable.' : 'Optional, shown as “~25 min”. Use the airline’s published block time.'}>
          <Input type="number" min={5} max={bus ? 1440 : 600} value={data.durationMinutes ?? ''} onChange={(e) => set({ durationMinutes: e.target.value ? Number(e.target.value) : null })} disabled={disabled} />
        </Field>
      </Grid>
      <TextField label="Promotional description" value={data.description} onChange={(v) => set({ description: v })} max={240} multiline hint="Describe the destination, not prices or availability." disabled={disabled} />
      <Toggle checked={!!data.recommended} onChange={(v) => set({ recommended: v })} label="Recommended trip" hint="Also shown under Recommended trips on the homepage." disabled={disabled} />
      {data.recommended && <TextField label="Badge" value={data.badge ?? ''} onChange={(v) => set({ badge: v })} max={30} hint="Optional, e.g. “Festival pick”. No prices or discounts." disabled={disabled} />}
      <ImageField label="Display image" value={data.imageId} onChange={(v) => set({ imageId: v })} folder="destinations" aspect="aspect-[4/3]" disabled={disabled} />
    </div>
  );
}

function ArticleForm({ data, set, title, slug, disabled }: Props) {
  const format = articleFormat(data);
  return (
    <div className="space-y-6">
      <Field label="Format" required hint={format === 'BLOG' ? 'Blog posts are listed at /blog.' : 'Guides and articles are listed at Travel inspiration (/inspiration).'}>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Format">
          {ARTICLE_FORMATS.map((f) => (
            <button key={f} type="button" role="radio" aria-checked={format === f} disabled={disabled} onClick={() => set({ format: f })} className={cx('rounded-lg px-3 py-1.5 text-sm font-semibold ring-1', format === f ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-ink-soft ring-line hover:text-ink')}>
              {ARTICLE_FORMAT_LABELS[f].one}
            </button>
          ))}
        </div>
      </Field>
      <Grid cols={3}>
        <Field label="Category" required>
          <Select value={data.category} onChange={(e) => set({ category: e.target.value })} disabled={disabled}>
            {ARTICLE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <TextField label="Author" value={data.author} onChange={(v) => set({ author: v })} max={80} disabled={disabled} />
        <Field label="Publication date" hint="Shown on the article. Defaults to when it goes live.">
          <Input type="date" value={data.publishDate ?? ''} onChange={(e) => set({ publishDate: e.target.value || null })} disabled={disabled} />
        </Field>
      </Grid>
      <AirportSelect label="Related destination" optional value={data.destinationCode} onChange={(v) => set({ destinationCode: v })} hint="Adds a “Find flights” button to this airport and lists this piece on the destination’s page." disabled={disabled} />
      <TextField label="Short description" value={data.excerpt} onChange={(v) => set({ excerpt: v })} max={300} multiline hint="Shown on cards and as the default meta description." disabled={disabled} />
      <ImageField label="Featured image" value={data.imageId} onChange={(v) => set({ imageId: v })} folder="articles" disabled={disabled} />
      <div>
        <p className="mb-1.5 text-sm font-semibold text-ink">Content</p>
        <RichText value={data.body ?? ''} onChange={(v) => set({ body: v })} disabled={disabled} />
      </div>
      <details className="rounded-xl border border-line bg-cloud p-4" open>
        <summary className="cursor-pointer text-sm font-bold text-ink">SEO & sharing</summary>
        <div className="mt-4">
          <SeoFields value={data.seo} onChange={(v) => set({ seo: v })} fallbackTitle={title} fallbackDescription={data.excerpt} path={`${slugPrefix('article', data)}${slug ?? ''}`} disabled={disabled} />
        </div>
      </details>
    </div>
  );
}

function FeatureForm({ data, set, disabled }: Props) {
  const lib = ICON_LIB as Record<string, typeof Star>;
  return (
    <div className="space-y-5">
      <TextField label="Description" value={data.description} onChange={(v) => set({ description: v })} max={240} multiline disabled={disabled} />
      <div>
        <p className="text-sm font-semibold text-ink">Icon</p>
        <div className="mt-2 grid grid-cols-7 gap-2 sm:grid-cols-10">
          {FEATURE_ICONS.map((n) => {
            const I = lib[n];
            return (
              <button key={n} type="button" disabled={disabled} onClick={() => set({ icon: n })} title={n} aria-label={n} aria-pressed={data.icon === n} className={cx('flex aspect-square items-center justify-center rounded-xl border', data.icon === n ? 'border-brand-600 bg-brand-50 text-brand-700 ring-4 ring-brand-100' : 'border-line text-ink-soft hover:border-brand-300')}>
                {I && <I className="h-5 w-5" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function FaqEditor({ items, onChange, disabled }: { items: FaqItem[]; onChange: (v: FaqItem[]) => void; disabled?: boolean }) {
  const move = (i: number, d: number) => {
    const n = [...items];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x);
    onChange(n);
  };
  return (
    <div className="space-y-3">
      {items.map((f, i) => (
        <div key={i} className="rounded-xl border border-line bg-white p-3">
          <div className="flex items-start gap-2">
            <span className="mt-2 w-6 shrink-0 text-center text-xs font-bold text-ink-faint">{i + 1}</span>
            <div className="flex-1 space-y-2">
              <Input value={f.q} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} placeholder="Question" disabled={disabled} />
              <Textarea value={f.a} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} placeholder="Answer" disabled={disabled} />
            </div>
            {!disabled && (
              <div className="flex flex-col gap-1">
                <Btn size="sm" variant="ghost" type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="h-3.5 w-3.5" /></Btn>
                <Btn size="sm" variant="ghost" type="button" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="h-3.5 w-3.5" /></Btn>
                <Btn size="sm" variant="ghost" type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove question"><Trash2 className="h-3.5 w-3.5 text-rhodo-600" /></Btn>
              </div>
            )}
          </div>
        </div>
      ))}
      {!disabled && (
        <Btn variant="secondary" type="button" onClick={() => onChange([...items, { q: '', a: '' }])}>
          <Plus className="h-4 w-4" /> Add question
        </Btn>
      )}
    </div>
  );
}

function PageForm({ data, set, title, slug, disabled }: Props) {
  return (
    <div className="space-y-6">
      <div>
        <p className="mb-1.5 text-sm font-semibold text-ink">Content</p>
        <RichText value={data.body ?? ''} onChange={(v) => set({ body: v })} disabled={disabled} />
      </div>
      <ImageField label="Featured image" value={data.imageId} onChange={(v) => set({ imageId: v })} hint="Optional banner at the top of the page." aspect="aspect-[3/1]" disabled={disabled} />
      <Toggle checked={!!data.showFaqLibrary} onChange={(v) => set({ showFaqLibrary: v })} label="Show the FAQ library" hint="Lists every published FAQ, grouped by category, under the content (the FAQs page does this)." disabled={disabled} />
      <details className="rounded-xl border border-line bg-cloud p-4" open={(data.faqItems ?? []).length > 0}>
        <summary className="cursor-pointer text-sm font-bold text-ink">Questions & answers ({(data.faqItems ?? []).length})</summary>
        <p className="mt-1 text-xs text-ink-faint">Questions for this page only, shown as an accordion under the content. Site-wide questions belong in FAQs.</p>
        <div className="mt-4">
          <FaqEditor items={data.faqItems ?? []} onChange={(v) => set({ faqItems: v })} disabled={disabled} />
        </div>
      </details>
      <details className="rounded-xl border border-line bg-cloud p-4" open>
        <summary className="cursor-pointer text-sm font-bold text-ink">SEO & sharing</summary>
        <div className="mt-4">
          <SeoFields value={data.seo} onChange={(v) => set({ seo: v })} fallbackTitle={title} path={`/${slug ?? ''}`} disabled={disabled} />
        </div>
      </details>
    </div>
  );
}

function FaqForm({ data, set, disabled }: Props) {
  return (
    <div className="space-y-5">
      <Grid>
        <Field label="Category" required hint="Questions are grouped by category on the FAQs page.">
          <Select value={data.category ?? 'General'} onChange={(e) => set({ category: e.target.value })} disabled={disabled}>
            {FAQ_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
      </Grid>
      <TextField label="Answer" value={data.answer ?? ''} onChange={(v) => set({ answer: v })} max={2000} multiline hint="Plain text. Line breaks are kept. Give the rule, not a promise: fares, baggage and refunds follow the airline’s or operator’s terms." disabled={disabled} />
      <Toggle checked={!!data.showInHelp} onChange={(v) => set({ showInHelp: v })} label="Show on the Help centre" hint="The Help centre lists these first; every FAQ is on the FAQs page. Order within a category follows the FAQ list order." disabled={disabled} />
    </div>
  );
}

function PromotionForm({ data, set, title, disabled }: Props) {
  const claims = DISCOUNT_TERMS.test(`${title} ${data.description ?? ''} ${data.ctaLabel ?? ''}`) && !data.couponCode;
  return (
    <div className="space-y-5">
      <Grid>
        <Field label="Where it appears" required>
          <Select value={data.placement} onChange={(e) => set({ placement: e.target.value })} disabled={disabled}>
            {PROMOTION_PLACEMENTS.map((p) => (
              <option key={p} value={p}>
                {PROMOTION_PLACEMENT_LABELS[p]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Display priority" hint="0–100. Higher shows first when several campaigns share a spot.">
          <Input type="number" min={0} max={100} value={data.priority ?? 0} onChange={(e) => set({ priority: Number(e.target.value) })} disabled={disabled} />
        </Field>
      </Grid>
      <TextField label="Campaign description" value={data.description} onChange={(v) => set({ description: v })} max={300} multiline disabled={disabled} />
      <ImageField label="Promotional banner" value={data.imageId} onChange={(v) => set({ imageId: v })} folder="banners" aspect="aspect-[16/6]" hint="Not used by the announcement bar." disabled={disabled} />
      <Grid>
        <TextField label="Button text" value={data.ctaLabel} onChange={(v) => set({ ctaLabel: v })} max={30} disabled={disabled} />
        <LinkInput label="Button destination" value={data.ctaHref} onChange={(v) => set({ ctaHref: v })} disabled={disabled} />
      </Grid>
      <CouponLink value={data.couponCode} onChange={(v) => set({ couponCode: v })} disabled={disabled} />
      <div className={cx('rounded-xl border p-4', claims ? 'border-marigold-200 bg-marigold-50' : 'border-line bg-cloud')}>
        <p className="flex items-center gap-2 text-sm font-bold text-ink">
          <AlertTriangle className={cx('h-4 w-4', claims ? 'text-marigold-600' : 'text-ink-faint')} /> Offers and discounts
        </p>
        <p className="mt-1 text-sm text-ink-soft">
          A promotion can only promise a discount the booking will actually give. Link the coupon above and the code is shown with the campaign; the campaign is hidden whenever the coupon isn’t live.
          {claims && <b className="text-marigold-700"> This campaign’s wording looks like a discount, so it can’t be approved without a live coupon.</b>}
        </p>
        {!data.couponCode && (
          <div className="mt-3">
            <Toggle checked={!!data.pricingClaimConfirmed} onChange={(v) => set({ pricingClaimConfirmed: v })} label="Honoured by a discount rule" hint="No code: the offer is an automatic discount rule that Operations has live in pricing." disabled={disabled} />
          </div>
        )}
      </div>
    </div>
  );
}
