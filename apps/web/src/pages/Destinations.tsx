import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Clock, MapPin, PlaneTakeoff } from 'lucide-react';
import type { CmsImage, PublicEntry } from '@yatrahyve/shared';
import { Button } from '../components/ui';
import { CmsImg, RichContent } from '../components/CmsBlocks';
import { DestinationArt } from '../components/Artwork';
import { cms, seoOf, staticSeo, useCms, useSeo } from '../lib/cms';
import { destinationOf } from '../lib/destinations';
import { addDays, nepalToday } from '../lib/format';
import { searchToQuery } from '../lib/store';
import { ArticleCard, artFor } from './Home';
import { NotFoundPage, Spinner } from './Content';

import { tt, tx } from '../lib/i18n';
function useFlights() {
  const navigate = useNavigate();
  return (origin: string, destination: string) =>
    navigate(`/flights?${searchToQuery({ origin, destination, departureDate: addDays(nepalToday(), 1), returnDate: null, tripType: 'ONE_WAY', nationality: 'NP', adults: 1, children: 0, infants: 0 })}`);
}

const place = (d: PublicEntry<'destination'>) => [d.data.region, d.data.country || 'Nepal'].filter(Boolean).join(', ');

function DestinationCard({ d }: { d: PublicEntry<'destination'> }) {
  return (
    <Link to={`/destinations/${d.slug}`} className="group relative block overflow-hidden rounded-3xl">
      {d.data.image ? (
        <CmsImg img={d.data.image} sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" className="h-60 w-full object-cover transition-transform duration-500 group-hover:scale-105" />
      ) : (
        <DestinationArt d={artFor(d.title, d.data.airportCode, d.data.colors, d.data.motif)} className="h-60 w-full transition-transform duration-500 group-hover:scale-105" />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/10 to-transparent" aria-hidden />
      <div className="absolute inset-x-0 bottom-0 p-5">
        <p className="text-[11px] font-bold uppercase tracking-wider text-white/80">{place(d)}</p>
        <h2 className="mt-1 text-2xl font-extrabold text-white">{d.title}</h2>
        {d.data.description && <p className="mt-0.5 line-clamp-2 text-sm text-white/85">{d.data.description}</p>}
      </div>
    </Link>
  );
}

/** /destinations (4.3): every published destination, featured and most popular first. */
export function DestinationsPage() {
  const { data, loading, error } = useCms(() => cms.destinations(), []);
  useSeo(staticSeo('/destinations'));
  const list = (data?.destinations ?? []).filter((d) => d.slug);
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-600">{tt('Destinations')}</p>
      <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">{tt('Discover Nepal')}</h1>
      <p className="mt-2 max-w-2xl text-ink-soft">{tt('Lakes, temples, national parks and mountain gateways, most of them an hour or less from Kathmandu.')}</p>
      {loading ? (
        <Spinner />
      ) : error ? (
        <p className="mt-10 text-ink-soft">{tt('We couldn’t load destinations right now. Please try again shortly.')}</p>
      ) : !list.length ? (
        <p className="py-16 text-center text-ink-soft">{tt('No destinations yet — check back soon.')}</p>
      ) : (
        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((d) => (
            <DestinationCard key={d.id} d={d} />
          ))}
        </div>
      )}
    </div>
  );
}

/** /destinations/:slug (4.3): the destination, its gallery and guides, and flights there. */
export function DestinationPage() {
  const { slug = '' } = useParams();
  const flights = useFlights();
  const { data, error, loading } = useCms(() => cms.destination(slug), [slug]);
  const d = data?.destination;
  useSeo(d ? seoOf(`${d.title}, ${d.data.country || 'Nepal'}`, { seo: d.data.seo, excerpt: d.data.description, image: d.data.image }) : error ? { title: tt('Destination not found'), index: false } : null);
  if (loading && !data) return <Spinner />;
  if (!d || !data) return <NotFoundPage />;
  const code = d.data.airportCode;
  const airport = code ? destinationOf(code)?.airport : undefined;
  // Public gallery items carry the resolved `image` in place of `imageId`.
  const gallery = ((d.data.gallery ?? []) as { image?: CmsImage | null; caption?: string }[]).filter((g): g is { image: CmsImage; caption?: string } => !!g.image);
  return (
    <article className="pb-6">
      <header className="relative overflow-hidden bg-brand-950 text-white">
        {d.data.image ? (
          <CmsImg img={d.data.image} eager sizes="100vw" className="absolute inset-0 h-full w-full object-cover opacity-70" />
        ) : (
          <DestinationArt d={artFor(d.title, code, d.data.colors, d.data.motif)} className="absolute inset-0 h-full w-full opacity-60" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-brand-950 via-brand-950/50 to-transparent" aria-hidden />
        <div className="relative mx-auto max-w-7xl px-4 pb-12 pt-16 sm:px-6 sm:pt-28">
          <Link to="/destinations" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-100 hover:text-white">
            <ArrowLeft className="h-4 w-4" /> {tt('All destinations')}
          </Link>
          <p className="mt-6 flex items-center gap-1.5 text-sm font-semibold text-marigold-200">
            <MapPin className="h-4 w-4" aria-hidden /> {[d.data.city && d.data.city !== d.title ? d.data.city : null, place(d)].filter(Boolean).join(' · ')}
          </p>
          <h1 className="mt-2 text-4xl font-extrabold leading-tight sm:text-6xl">{d.title}</h1>
          {d.data.description && <p className="mt-3 max-w-2xl text-lg text-brand-100">{d.data.description}</p>}
          {code && code !== 'KTM' && (
            <Button className="mt-6" onClick={() => flights('KTM', code)}>
              <PlaneTakeoff className="h-4 w-4" /> {tt('Flights from Kathmandu')}
            </Button>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        {d.data.body && <RichContent html={d.data.body} className="max-w-3xl text-[17px]" />}

        {gallery.length > 0 && (
          <section className="mt-12" aria-labelledby="gallery-h">
            <h2 id="gallery-h" className="mb-4 text-2xl font-extrabold text-ink">{tt('Gallery')}</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {gallery.map((g, i) => (
                <figure key={g.image.id + i} className="overflow-hidden rounded-2xl bg-mist">
                  <CmsImg img={g.image} sizes="(min-width: 768px) 33vw, 50vw" className="aspect-[4/3] w-full object-cover" />
                  {g.caption && <figcaption className="px-3 py-2 text-xs text-ink-soft">{g.caption}</figcaption>}
                </figure>
              ))}
            </div>
          </section>
        )}

        {data.routes.length > 0 && (
          <section className="mt-12" aria-labelledby="routes-h">
            <h2 id="routes-h" className="text-2xl font-extrabold text-ink">{tx('Fly to {0}', d.title)}</h2>
            {airport && <p className="mt-1 text-sm text-ink-soft">{airport}</p>}
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.routes.map((r) => (
                <button key={r.id} onClick={() => flights(r.data.origin, r.data.destination)} className="group flex items-center justify-between gap-3 rounded-2xl border border-line bg-white p-4 text-left hover:border-brand-300">
                  <span>
                    <span className="block font-bold text-ink">{destinationOf(r.data.origin)?.city ?? r.data.origin} → {d.title}</span>
                    <span className="mt-0.5 flex items-center gap-1 text-xs text-ink-faint">
                      {r.data.durationMinutes ? (
                        <>
                          <Clock className="h-3.5 w-3.5" aria-hidden /> {tx('~{0} min · See live fares', r.data.durationMinutes)}
                        </>
                      ) : (
                        tt('See live seats and fares')
                      )}
                    </span>
                  </span>
                  <ArrowRight className="h-4 w-4 text-brand-700 transition-transform group-hover:translate-x-1" aria-hidden />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      {data.guides.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 sm:px-6" aria-labelledby="guides-h">
          <h2 id="guides-h" className="mb-5 text-2xl font-extrabold text-ink">{tx('Travel guides for {0}', d.title)}</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {data.guides.map((a) => (
              <ArticleCard key={a.id} a={a} onFlights={(c) => flights('KTM', c)} />
            ))}
          </div>
        </section>
      )}

      {data.more.length > 0 && (
        <section className="mx-auto mt-14 max-w-7xl px-4 sm:px-6" aria-labelledby="more-h">
          <h2 id="more-h" className="mb-5 text-2xl font-extrabold text-ink">{tt('More places to explore')}</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {data.more.filter((m) => m.slug).map((m) => (
              <DestinationCard key={m.id} d={m} />
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
