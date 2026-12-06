import { useEffect, useState } from 'react';
import { PrivacyChoices } from './PrivacyChoices';
import { Link, useParams } from 'react-router-dom';
import { Loader2, Mail, MapPin, Phone, Store } from 'lucide-react';
import type { PublicStorefront, StorefrontPageSlug } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api } from '../lib/api';
import { siteTitle, storefront } from '../lib/storefront';
import { tt } from '../lib/i18n';

/**
 * The agency's storefront (7.6): its logo and name in the header, its contact details, pages and legal details in the
 * footer, with YatraHyve named as the booking platform.
 */

export function StorefrontLogo({ sf, light = false }: { sf: PublicStorefront; light?: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2.5">
      {sf.brand.logoUrl ? (
        <img src={sf.brand.logoUrl} alt="" className={cx('h-10 w-auto max-w-[140px] object-contain', light && 'rounded-lg bg-white p-1')} />
      ) : (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-700 text-white">
          <Store className="h-5 w-5" aria-hidden />
        </span>
      )}
      <span className={cx('truncate text-xl font-extrabold leading-none tracking-tight', light ? 'text-white' : 'text-ink')}>{sf.brand.displayName}</span>
    </span>
  );
}

export function StorefrontFooter({ sf }: { sf: PublicStorefront }) {
  const year = new Date().getFullYear();
  return (
    <footer className="no-print mt-20 bg-brand-950 text-brand-100">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <StorefrontLogo sf={sf} light />
          {sf.brand.tagline && <p className="mt-4 max-w-xs text-sm leading-relaxed text-brand-200">{sf.brand.tagline}</p>}
        </div>
        <div className="space-y-2 text-sm">
          <p className="mb-3 text-xs font-bold uppercase tracking-wider text-brand-300">{tt('Contact')}</p>
          <p className="flex items-center gap-2">
            <Phone className="h-4 w-4 text-marigold-300" /> <a href={`tel:${sf.contact.phone.replace(/[^\d+]/g, '')}`} className="hover:text-white">{sf.contact.phone}</a>
          </p>
          <p className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-marigold-300" /> <a href={`mailto:${sf.contact.email}`} className="hover:text-white">{sf.contact.email}</a>
          </p>
          {sf.contact.address && (
            <p className="flex items-start gap-2">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-marigold-300" /> {sf.contact.address}
            </p>
          )}
        </div>
        {!!sf.pages.length && (
          <div>
            <p className="mb-3 text-xs font-bold uppercase tracking-wider text-brand-300">{tt('Information')}</p>
            <ul className="space-y-2 text-sm">
              {sf.pages.map((p) => (
                <li key={p.slug}>
                  <Link to={`/p/${p.slug}`} className="text-brand-100 hover:text-white">
                    {p.title}
                  </Link>
                </li>
              ))}
              <li>
                <Link to="/manage" className="text-brand-100 hover:text-white">
                  {tt('Manage a booking')}
                </Link>
              </li>
            </ul>
          </div>
        )}
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-5 text-xs text-brand-300 sm:px-6">
          <p>
            © {year} {sf.operator.legalName}
            {sf.operator.licenceNumber ? ` · ${tt('Licence {0}', sf.operator.licenceNumber)}` : ''}
            {sf.operator.panVatNumber ? ` · ${tt('PAN/VAT {0}', sf.operator.panVatNumber)}` : ''}
          </p>
          <p>{tt('Booking platform: YatraHyve. Payments are collected by YatraHyve on behalf of {0}.', sf.brand.displayName)}</p>
          <p>
            <PrivacyChoices />
          </p>
        </div>
      </div>
    </footer>
  );
}

/** One of the agency's own pages (about, contact, terms, privacy, questions). Plain text, shown as paragraphs. */
export function StorefrontPageRoute() {
  const { slug = '' } = useParams();
  const [page, setPage] = useState<{ title: string; body: string } | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    setPage(null);
    setMissing(false);
    api
      .storefrontPage(slug as StorefrontPageSlug)
      .then((r) => {
        setPage(r.page);
        document.title = siteTitle(`${r.page.title} — YatraHyve`);
      })
      .catch(() => setMissing(true));
  }, [slug]);
  if (missing)
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center sm:px-6">
        <h1 className="text-2xl font-extrabold text-ink">{tt('Page not found')}</h1>
        <Link to="/" className="mt-4 inline-block font-semibold text-brand-700">
          {tt('Back to the home page')}
        </Link>
      </div>
    );
  if (!page)
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" aria-label={tt('Loading')} />
      </div>
    );
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">{page.title}</h1>
      <div className="mt-6 space-y-4 leading-relaxed text-ink-soft">
        {page.body.split(/\n{2,}/).map((para, i) => (
          <p key={i} className="whitespace-pre-line">
            {para}
          </p>
        ))}
      </div>
    </article>
  );
}

/** The address belongs to a storefront that isn't open (waiting for review, or taken down by Operations). */
export function StorefrontUnavailablePage() {
  useEffect(() => {
    document.title = tt('This site is not available');
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex';
    document.head.appendChild(robots);
  }, []);
  return (
    <main className="flex min-h-screen items-center justify-center bg-cloud px-4">
      <div className="max-w-md text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-mist text-ink-soft">
          <Store className="h-7 w-7" aria-hidden />
        </span>
        <h1 className="mt-5 text-2xl font-extrabold text-ink">{tt('This site is not available')}</h1>
        <p className="mt-3 text-ink-soft">{tt('This travel site is not open at the moment. If you have a booking made here, contact the agency you booked with.')}</p>
        <p className="mt-6 text-xs text-ink-faint">{tt('Booking platform: YatraHyve')}</p>
      </div>
    </main>
  );
}

/** True on an agency's storefront. */
export const onStorefront = () => !!storefront();
