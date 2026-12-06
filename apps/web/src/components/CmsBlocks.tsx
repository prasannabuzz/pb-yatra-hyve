import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck, Clock, CreditCard, Eye, Globe, Headset, Heart, MapPin, Megaphone, Plane, Receipt, ShieldCheck, Smartphone, Star, Ticket, X, Zap } from 'lucide-react';
import { couponOfferText, type CmsImage, type FaqItem, type PublicEntry } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { cms, useCms, useSite } from '../lib/cms';
import { setPendingPromo } from '../lib/promo';

import { tt } from '../lib/i18n';
const ICONS = { BadgeCheck, Receipt, ShieldCheck, Smartphone, Headset, Ticket, Clock, CreditCard, Plane, MapPin, Heart, Star, Zap, Globe };
export function FeatureIcon({ name, className }: { name: string; className?: string }) {
  const I = ICONS[name as keyof typeof ICONS] ?? BadgeCheck;
  return <I className={className} aria-hidden />;
}

/** Responsive CMS image (WebP variants via srcset). */
export function CmsImg({ img, sizes = '100vw', className, eager }: { img: CmsImage | null | undefined; sizes?: string; className?: string; eager?: boolean }) {
  if (!img) return null;
  return <img src={img.url} srcSet={img.srcset || undefined} sizes={sizes} alt={img.alt} width={img.width ?? undefined} height={img.height ?? undefined} loading={eager ? 'eager' : 'lazy'} decoding="async" className={className} />;
}

/** Desktop + mobile art direction. */
export function CmsPicture({ desktop, mobile, className, eager }: { desktop: CmsImage | null | undefined; mobile?: CmsImage | null; className?: string; eager?: boolean }) {
  const main = desktop ?? mobile;
  if (!main) return null;
  return (
    <picture>
      {mobile && desktop && <source media="(max-width: 639px)" srcSet={mobile.srcset || mobile.url} sizes="100vw" />}
      <img src={main.url} srcSet={main.srcset || undefined} sizes="100vw" alt={main.alt} loading={eager ? 'eager' : 'lazy'} decoding="async" className={className} />
    </picture>
  );
}

/** Link that stays inside the SPA for site paths. */
export function CmsLink({ href, className, children, newTab }: { href: string; className?: string; children: ReactNode; newTab?: boolean }) {
  if (/^(https?:|mailto:|tel:)/i.test(href)) {
    return (
      <a href={href} className={className} {...(newTab || /^https?:/i.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
        {children}
      </a>
    );
  }
  return (
    <Link to={href} className={className}>
      {children}
    </Link>
  );
}

/** Rich text from the CMS. It is sanitised by the API on save and publish. */
export function RichContent({ html, className }: { html: string; className?: string }) {
  return <div className={cx('prose-cms', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function FaqList({ items, initialOpen }: { items: FaqItem[]; initialOpen?: number }) {
  const [open, setOpen] = useState<number | null>(initialOpen ?? null);
  if (!items.length) return null;
  return (
    <div className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-white">
      {items.map((f, i) => (
        <div key={i}>
          <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left font-semibold text-ink hover:bg-cloud">
            {f.q}
            <span className={cx('text-xl text-brand-600 transition-transform', open === i && 'rotate-45')} aria-hidden>
              +
            </span>
          </button>
          {open === i && <p className="animate-fade-in whitespace-pre-line px-5 pb-5 text-sm leading-relaxed text-ink-soft">{f.a}</p>}
        </div>
      ))}
    </div>
  );
}

/** Anchor id for an FAQ category, e.g. /faqs#faq-changes-refunds. */
export const faqAnchor = (category: string) => `faq-${category.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

/** The FAQ library (4.3): every published FAQ, grouped by category. Renders nothing while there are none. */
export function FaqLibrary({ className }: { className?: string }) {
  const { data, loading } = useCms(() => cms.faqs(), []);
  if (loading || !data?.groups.length) return null;
  return (
    <div className={className}>
      {data.groups.length > 1 && (
        <nav aria-label={tt('FAQ topics')} className="mb-6 flex flex-wrap gap-2">
          {data.groups.map((g) => (
            <a key={g.category} href={`#${faqAnchor(g.category)}`} className="rounded-full bg-white px-3.5 py-1.5 text-sm font-semibold text-ink-soft ring-1 ring-line hover:text-brand-700 hover:ring-brand-300">
              {g.category}
            </a>
          ))}
        </nav>
      )}
      <div className="space-y-8">
        {data.groups.map((g, i) => (
          <section key={g.category} id={faqAnchor(g.category)} className="scroll-mt-24">
            <h2 className="mb-3 text-xl font-bold text-ink">{g.category}</h2>
            <FaqList items={g.items} initialOpen={i === 0 ? 0 : undefined} />
          </section>
        ))}
      </div>
    </div>
  );
}

/** Thin bar shown while this browser is previewing CMS drafts. */
export function PreviewModeBar() {
  const { site } = useSite();
  if (!site?.preview) return null;
  return (
    <div className="no-print sticky top-0 z-[60] flex flex-wrap items-center justify-center gap-3 bg-marigold-400 px-4 py-1.5 text-center text-xs font-bold text-ink">
      <span className="inline-flex items-center gap-1.5">
        <Eye className="h-3.5 w-3.5" /> {tt('Preview mode — you’re seeing unpublished CMS content. Visitors see the published site.')}
      </span>
      <button
        onClick={async () => {
          await cms.endPreview();
          window.location.reload();
        }}
        className="rounded-full bg-ink px-2.5 py-0.5 text-white hover:bg-ink/85"
      >
        {tt('Exit preview')}
      </button>
    </div>
  );
}

/** One SITE_BANNER promotion at the very top, dismissible for the session. */
export function AnnouncementBar() {
  const { site } = useSite();
  const a = site?.announcements?.[0];
  const key = a ? `ey.ann.${a.id}.${a.updatedAt}` : '';
  const [hidden, setHidden] = useState(() => (key ? sessionStorage.getItem(key) === '1' : false));
  if (!a || hidden) return null;
  return (
    <div className="no-print relative flex items-center justify-center gap-3 bg-brand-900 px-10 py-2 text-center text-sm text-white">
      <Megaphone className="hidden h-4 w-4 shrink-0 text-marigold-300 sm:block" aria-hidden />
      <span>
        <b>{a.title}</b>
        {a.data.description && <span className="text-brand-100"> — {a.data.description}</span>}
        {a.data.ctaHref && (
          <CmsLink href={a.data.ctaHref} className="ml-2 font-bold text-marigold-300 underline-offset-2 hover:underline">
            {a.data.ctaLabel || tt('Learn more')}
          </CmsLink>
        )}
      </span>
      <button
        onClick={() => {
          sessionStorage.setItem(key, '1');
          setHidden(true);
        }}
        className="absolute right-2 rounded-full p-1 text-brand-200 hover:bg-white/10 hover:text-white"
        aria-label={tt('Dismiss announcement')}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** A promotion card. `tall` (seasonal campaign, 4.3) adds an eyebrow and a note such as the end date. */
export function PromoCard({ p, compact, tall, eyebrow, note }: { p: PublicEntry<'promotion'>; compact?: boolean; tall?: boolean; eyebrow?: string; note?: string }) {
  const d = p.data;
  const [saved, setSaved] = useState(false);
  return (
    <article className={cx('group relative overflow-hidden rounded-3xl bg-brand-900 text-white', compact ? 'min-h-[120px]' : tall ? 'min-h-[300px] sm:min-h-[360px]' : 'min-h-[220px]')}>
      {d.image ? (
        <CmsImg img={d.image} sizes="(min-width: 1024px) 50vw, 100vw" className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_85%_20%,rgba(244,180,60,0.35),transparent_45%),radial-gradient(circle_at_10%_90%,rgba(19,138,133,0.6),transparent_55%)]" aria-hidden />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/35 to-transparent" aria-hidden />
      <div className={cx('relative flex h-full flex-col justify-end', compact ? 'p-5' : 'p-6 sm:p-8')}>
        {eyebrow && <p className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-marigold-200">{eyebrow}</p>}
        <h3 className={cx('max-w-lg font-extrabold leading-tight', compact ? 'text-lg' : tall ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl')}>{p.title}</h3>
        {note && <p className="mt-1 text-sm font-semibold text-marigold-200">{note}</p>}
        {d.description && <p className="mt-1.5 max-w-lg text-sm text-white/85">{d.description}</p>}
        {d.coupon && (
          <button
            type="button"
            onClick={() => (setPendingPromo(d.coupon!.code), setSaved(true))}
            aria-live="polite"
            className="mt-3 inline-flex w-fit items-center gap-2 rounded-xl border border-dashed border-white/50 bg-white/10 px-3 py-1.5 text-sm text-white backdrop-blur-sm hover:bg-white/20"
          >
            {saved ? tt('Saved for checkout:') : tt('Use code')} <code className="font-mono font-extrabold tracking-wider text-marigold-300">{d.coupon.code}</code>
            <span className="hidden text-xs text-white/75 sm:inline">· {couponOfferText(d.coupon)}</span>
          </button>
        )}
        {d.ctaHref && (
          <CmsLink href={d.ctaHref} className="mt-4 inline-flex w-fit items-center gap-1.5 rounded-xl bg-marigold-400 px-4 py-2 text-sm font-bold text-ink hover:bg-marigold-300">
            {d.ctaLabel || tt('Learn more')} <ArrowRight className="h-4 w-4" />
          </CmsLink>
        )}
      </div>
    </article>
  );
}

/** Promotions for one placement (e.g. RESULTS_TOP). Renders nothing when there are none. */
export function PromoSlot({ placement, className }: { placement: 'RESULTS_TOP'; className?: string }) {
  const { data } = useCms(() => cms.promotions(placement), [placement]);
  const p = data?.promotions?.[0];
  if (!p) return null;
  return (
    <div className={className}>
      <PromoCard p={p} compact />
    </div>
  );
}
