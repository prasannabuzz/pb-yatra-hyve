import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarDays, Loader2, Mail, Phone, PlaneTakeoff, UserRound } from 'lucide-react';
import { ARTICLE_CATEGORIES, articleFormat, articlePath } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { Button } from '../components/ui';
import { CmsImg, FaqLibrary, FaqList, RichContent } from '../components/CmsBlocks';
import { DestinationArt } from '../components/Artwork';
import { cms, seoOf, staticSeo, useCms, useContact, useSeo } from '../lib/cms';
import { destinationOf } from '../lib/destinations';
import { addDays, nepalToday } from '../lib/format';
import { searchToQuery } from '../lib/store';
import { ArticleCard } from './Home';

import { dateLocale, localePath, tt, tx } from '../lib/i18n';
const fmtDate = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '');

function useFlights() {
  const navigate = useNavigate();
  return (to: string) => navigate(`/flights?${searchToQuery({ origin: 'KTM', destination: to, departureDate: addDays(nepalToday(), 1), returnDate: null, tripType: 'ONE_WAY', nationality: 'NP', adults: 1, children: 0, infants: 0 })}`);
}

export function Spinner() {
  return (
    <div className="flex justify-center py-24">
      <Loader2 className="h-7 w-7 animate-spin text-brand-600" aria-label={tt('Loading')} />
    </div>
  );
}

export function NotFoundPage() {
  useSeo({ title: tt('Page not found'), index: false });
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <p className="text-7xl font-extrabold text-brand-700">404</p>
      <p className="mt-2 text-lg text-ink-soft">{tt('This page took a different flight.')}</p>
      <Link to="/" className="mt-6 inline-block">
        <Button>{tt('Back to search')}</Button>
      </Link>
    </div>
  );
}

// ------------------------------------------------------------------ travel inspiration

export function InspirationPage() {
  const [params, setParams] = useSearchParams();
  const category = params.get('category') ?? undefined;
  const page = Number(params.get('page') ?? 1);
  const flights = useFlights();
  // Blog posts have their own page (/blog, 4.3).
  const { data, loading } = useCms(() => cms.articles({ category, page, excludeBlog: true }), [category, page]);
  useSeo(category ? { ...staticSeo('/inspiration'), title: tt('{0} — Travel inspiration', category) } : staticSeo('/inspiration'));
  const pages = data ? Math.ceil(data.total / data.pageSize) : 1;
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-600">{tt('Travel inspiration')}</p>
      <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">{tt('Short flights, big stories')}</h1>
      <p className="mt-2 max-w-2xl text-ink-soft">
        {tx('Destination guides, travel tips and news for exploring Nepal by air. Looking for something lighter? {0}.', <Link to="/blog" className="font-semibold text-brand-700 underline">{tt('Read the blog')}</Link>)}
      </p>
      <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label={tt('Filter by category')}>
        {[undefined, ...ARTICLE_CATEGORIES.filter((c) => !data || data.categories.includes(c) || c === category)].map((c) => (
          <button
            key={c ?? 'all'}
            type="button"
            aria-pressed={category === c}
            onClick={() => setParams(c ? { category: c } : {})}
            className={cx('rounded-full px-4 py-1.5 text-sm font-semibold ring-1 transition-colors', category === c ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-ink-soft ring-line hover:text-ink')}
          >
            {c ?? tt('All')}
          </button>
        ))}
      </div>
      {loading && !data ? (
        <Spinner />
      ) : !data?.articles.length ? (
        <p className="py-16 text-center text-ink-soft">{tt('No stories here yet — check back soon.')}</p>
      ) : (
        <>
          <h2 className="sr-only">{tx('{0} stories', category ?? tt('All'))}</h2>
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {data.articles.map((a) => <ArticleCard key={a.id} a={a} onFlights={flights} />)}
          </div>
          {pages > 1 && (
            <div className="mt-10 flex justify-center gap-2">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setParams({ ...(category ? { category } : {}), page: String(page - 1) })}>{tt('Previous')}</Button>
              <span className="px-3 py-2 text-sm text-ink-soft">{tx('Page {0} of {1}', page, pages)}</span>
              <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setParams({ ...(category ? { category } : {}), page: String(page + 1) })}>{tt('Next')}</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** /blog (4.3): blog posts, newest first. */
export function BlogPage() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') ?? 1);
  const flights = useFlights();
  const { data, loading } = useCms(() => cms.articles({ format: 'BLOG', page }), [page]);
  useSeo(staticSeo('/blog'));
  const pages = data ? Math.ceil(data.total / data.pageSize) : 1;
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-600">{tt('Blog')}</p>
      <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">{tt('From the YatraHyve team')}</h1>
      <p className="mt-2 max-w-2xl text-ink-soft">
        {tx('Stories, news and travel notes. For destination guides and tips, see {0}.', <Link to="/inspiration" className="font-semibold text-brand-700 underline">{tt('Travel inspiration')}</Link>)}
      </p>
      {loading && !data ? (
        <Spinner />
      ) : !data?.articles.length ? (
        <p className="py-16 text-center text-ink-soft">{tt('No blog posts yet — check back soon.')}</p>
      ) : (
        <>
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {data.articles.map((a) => <ArticleCard key={a.id} a={a} onFlights={flights} />)}
          </div>
          {pages > 1 && (
            <div className="mt-10 flex justify-center gap-2">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) })}>{tt('Previous')}</Button>
              <span className="px-3 py-2 text-sm text-ink-soft">{tx('Page {0} of {1}', page, pages)}</span>
              <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setParams({ page: String(page + 1) })}>{tt('Next')}</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ArticlePage() {
  const { slug = '' } = useParams();
  const loc = useLocation();
  const flights = useFlights();
  const { data, error, loading } = useCms(() => cms.article(slug), [slug]);
  const a = data?.article;
  useSeo(a ? { ...seoOf(a.title, a.data), canonical: a.data.seo?.canonicalUrl || articlePath(a), ogType: 'article' } : error ? { title: tt('Article not found'), index: false } : null);
  if (loading && !data) return <Spinner />;
  if (error?.status === 404 || !a) return <NotFoundPage />;
  // Blog posts live under /blog, guides and articles under /inspiration (4.3); old links are sent to the right one.
  if (!loc.pathname.startsWith(articlePath(a).replace(/\/[^/]*$/, '/'))) return <Navigate to={articlePath(a)} replace />;
  const blog = articleFormat(a.data) === 'BLOG';
  const code = a.data.destinationCode;
  const dest = code ? destinationOf(code) : undefined;
  return (
    <article className="pb-6">
      <header className="relative overflow-hidden bg-brand-950 text-white">
        {a.data.image ? (
          <CmsImg img={a.data.image} eager sizes="100vw" className="absolute inset-0 h-full w-full object-cover opacity-60" />
        ) : (
          dest && <DestinationArt d={dest} className="absolute inset-0 h-full w-full opacity-50" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-brand-950 via-brand-950/60 to-transparent" aria-hidden />
        <div className="relative mx-auto max-w-3xl px-4 pb-12 pt-16 sm:px-6 sm:pt-24">
          <Link to={blog ? '/blog' : '/inspiration'} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-100 hover:text-white">
            <ArrowLeft className="h-4 w-4" /> {blog ? tt('Blog') : tt('Travel inspiration')}
          </Link>
          <p className="mt-6">
            <Link to={blog ? '/blog' : `/inspiration?category=${encodeURIComponent(a.data.category)}`} className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold uppercase tracking-wider text-marigold-200 backdrop-blur">
              {blog ? tt('Blog') : a.data.category}
            </Link>
          </p>
          <h1 className="mt-4 text-3xl font-extrabold leading-tight sm:text-5xl">{a.title}</h1>
          {a.data.excerpt && <p className="mt-3 text-lg text-brand-100">{a.data.excerpt}</p>}
          <p className="mt-5 flex flex-wrap items-center gap-4 text-sm text-brand-200">
            {a.data.author && (
              <span className="inline-flex items-center gap-1.5"><UserRound className="h-4 w-4" /> {a.data.author}</span>
            )}
            <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" /> {fmtDate(a.data.publishDate || a.publishedAt)}</span>
          </p>
        </div>
      </header>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <RichContent html={a.data.body} className="text-[17px]" />
        {code && code !== 'KTM' && (
          <div className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-brand-50 p-6 ring-1 ring-brand-100">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-brand-600">{tt('Fly there')}</p>
              <p className="text-xl font-extrabold text-ink">{tx('Kathmandu to {0}', dest?.city ?? code)}</p>
              <p className="text-sm text-ink-soft">{tt('See live seats and fares from the airline.')}</p>
            </div>
            <Button onClick={() => flights(code)}>
              <PlaneTakeoff className="h-4 w-4" /> {tt('Find flights')}
            </Button>
          </div>
        )}
      </div>
      {!!data.related.length && (
        <section className="mx-auto max-w-7xl px-4 sm:px-6">
          <h2 className="mb-5 text-2xl font-extrabold text-ink">{tt('More stories')}</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {data.related.map((r) => <ArticleCard key={r.id} a={r} onFlights={flights} />)}
          </div>
        </section>
      )}
    </article>
  );
}

// ------------------------------------------------------------------ static pages

/** Any single-segment path not used by the booking app: a CMS page, or 404. */
export function CmsPageRoute() {
  const loc = useLocation();
  const slug = loc.pathname.replace(/^\/|\/$/g, '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return <NotFoundPage />;
  return <CmsPage key={slug} slug={slug} />;
}

function CmsPage({ slug }: { slug: string }) {
  const { data, error, loading } = useCms(() => cms.page(slug), [slug]);
  const c = useContact();
  const p = data?.page;
  useSeo(p ? seoOf(p.title, p.data) : error ? { title: tt('Page not found'), index: false } : null);
  if (loading && !data) return <Spinner />;
  if (!p) return <NotFoundPage />;
  const contact = slug === 'contact-us';
  return (
    <div>
      {p.data.image && (
        <div className="h-48 overflow-hidden bg-brand-900 sm:h-64">
          <CmsImg img={p.data.image} eager sizes="100vw" className="h-full w-full object-cover" />
        </div>
      )}
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-extrabold text-ink sm:text-4xl">{p.title}</h1>
        <p className="mt-2 text-xs text-ink-faint">{tx('Last updated {0}', fmtDate(p.publishedAt ?? p.updatedAt))}</p>
        {contact && (c.phoneDisplay || c.email) && (
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {c.phoneDisplay && (
              <a href={c.phoneHref || undefined} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-line hover:ring-brand-300">
                <Phone className="h-6 w-6 text-brand-700" />
                <span>
                  <span className="block text-xs text-ink-faint">{tx('Call {0}', c.hours)}</span>
                  <span className="font-bold text-ink">{c.phoneDisplay}</span>
                  {c.mobileDisplay && <span className="block text-sm text-ink-soft">{c.mobileDisplay}</span>}
                </span>
              </a>
            )}
            {c.email && (
              <a href={`mailto:${c.email}`} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-line hover:ring-brand-300">
                <Mail className="h-6 w-6 text-brand-700" />
                <span className="min-w-0">
                  <span className="block text-xs text-ink-faint">{tt('Email')}</span>
                  <span className="block truncate font-bold text-ink">{c.email}</span>
                </span>
              </a>
            )}
          </div>
        )}
        {p.data.body && <RichContent html={p.data.body} className="mt-8 text-[16px]" />}
        {!!p.data.faqItems?.length && (
          <div className="mt-8">
            <FaqList items={p.data.faqItems} initialOpen={0} />
          </div>
        )}
        {p.data.showFaqLibrary && <FaqLibrary className="mt-8" />}
        <Link to="/help" className="mt-10 inline-flex items-center gap-1 text-sm font-bold text-brand-700 hover:gap-2">
          {tt('Visit the help centre')} <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ preview entry

/** /cms-preview?token=…&next=/path — exchange the CMS link for a preview session, then go to the page. */
export function CmsPreviewEntry() {
  const [params] = useSearchParams();
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const token = params.get('token');
    const next = params.get('next') ?? '/';
    const safeNext = /^\/(?!\/)[^\s]*$/.test(next) ? next : '/';
    if (!token) return setErr('This preview link is incomplete.');
    cms
      .startPreview(token)
      // Full reload so every component re-reads content with the preview session.
      .then(() => window.location.replace(localePath(safeNext)))
      .catch((e) => setErr(e.message));
  }, [params]);
  useSeo({ title: tt('Preview'), index: false, follow: false });
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      {err ? (
        <>
          <p className="text-lg font-bold text-ink">{tt('Preview unavailable')}</p>
          <p className="mt-2 text-ink-soft">{err}</p>
        </>
      ) : (
        <>
          <Loader2 className="mx-auto h-7 w-7 animate-spin text-brand-600" />
          <p className="mt-3 text-ink-soft">{tt('Opening preview…')}</p>
        </>
      )}
    </div>
  );
}
