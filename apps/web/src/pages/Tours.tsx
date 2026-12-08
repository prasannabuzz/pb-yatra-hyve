import { PhoneInput, Approx } from '../components/Market';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock, FlaskConical, Lock, MapPin, Minus, Mountain, Phone, Plus, SearchX, ShieldCheck, UserRound, Users, X } from 'lucide-react';
import { TOUR_CHILD_UNDER_AGE, TOUR_DIFFICULTY_LABELS, type BookingSummary, type CouponCheck, type TourBookingDetails, type TourCard, type TourCategory, type TourDepartureView, type TourPackageView, type TourQuote } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { RichContent } from '../components/CmsBlocks';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, Button, Card, Checkbox, EmptyState, Field, Input, SectionTitle, Select, Skeleton } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useApp } from '../lib/app-context';
import { fmtDate, newIdempotencyKey, npr } from '../lib/format';
import { useSeo } from '../lib/cms';

import { tt, tx } from '../lib/i18n';
/**
 * Tours and activities (6.5): browse packages, a package's page with its departures and a party's price, the
 * travellers at checkout, and the tour on the booking page. Sample packages (test inventory outside production)
 * are marked as such wherever they appear.
 */

const toApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong'));
const longDate = (d: string) => fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export function useTourAvailability() {
  const { meta } = useApp();
  return { available: !!meta?.products?.find((p) => p.code === 'TOUR')?.available };
}

export function TourSampleNote({ className }: { className?: string }) {
  return (
    <p className={cx('flex items-start gap-2 rounded-2xl bg-marigold-50 px-4 py-3 text-sm text-marigold-700 ring-1 ring-marigold-200', className)} role="note">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        {tx('{0} This package is test inventory: booking works end to end, but it isn’t a real trip.', <b>{tt('Sample tour.')}</b>)}
      </span>
    </p>
  );
}

function TourArt({ title, className }: { title: string; className?: string }) {
  // No photo yet: a calm mountain illustration in the brand colours.
  return (
    <div className={cx('relative overflow-hidden bg-gradient-to-br from-brand-700 to-brand-400', className)} aria-hidden>
      <svg viewBox="0 0 400 200" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full">
        <path d="M0 200 L90 90 L150 150 L230 50 L320 140 L400 80 L400 200 Z" fill="rgba(255,255,255,0.18)" />
        <path d="M0 200 L60 140 L130 180 L210 110 L300 170 L400 130 L400 200 Z" fill="rgba(255,255,255,0.28)" />
      </svg>
      <span className="sr-only">{title}</span>
    </div>
  );
}

function CardImage({ t, className }: { t: Pick<TourCard, 'image' | 'title'>; className?: string }) {
  return t.image ? <img src={t.image.url} srcSet={t.image.srcset || undefined} sizes="(min-width: 1024px) 33vw, 90vw" alt={t.image.alt} loading="lazy" className={cx('object-cover', className)} /> : <TourArt title={t.title} className={className} />;
}

export function TourCardView({ t }: { t: TourCard }) {
  return (
    <Link to={`/tours/${t.slug}`} className="group flex flex-col overflow-hidden rounded-3xl border border-line bg-white transition-all hover:border-brand-300 hover:shadow-[var(--shadow-lift)]">
      <div className="relative">
        <CardImage t={t} className="h-44 w-full transition-transform duration-500 group-hover:scale-105" />
        <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-brand-800">{t.categoryLabel}</span>
        {t.sample && <span className="absolute right-3 top-3 rounded-full bg-marigold-100 px-2.5 py-0.5 text-[11px] font-bold text-marigold-800">{tt('Sample')}</span>}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <p className="text-xs font-semibold text-ink-faint">
          <MapPin className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden />
          {t.destination}
          {t.region ? tt(', {0}', t.region) : ''} · {t.durationLabel}
          {t.difficulty ? tt(' · {0}', TOUR_DIFFICULTY_LABELS[t.difficulty]) : ''}
        </p>
        <p className="mt-1 font-bold text-ink group-hover:text-brand-800">{t.title}</p>
        <p className="mt-1 line-clamp-2 text-sm text-ink-soft">{t.summary}</p>
        <div className="mt-auto flex items-end justify-between pt-4">
          {t.fromPrice !== null ? (
            <p className="text-sm text-ink-soft">
              {tx('From {0}{1}', <span className="text-lg font-extrabold text-ink">{npr(t.fromPrice)}</span>, <span className="text-xs"> {tt('/ adult')}</span>)}
            </p>
          ) : (
            <p className="text-sm font-semibold text-ink-faint">{tt('No dates open')}</p>
          )}
          {t.nextDeparture && <p className="text-xs text-ink-faint">{tx('Next: {0}', fmtDate(t.nextDeparture))}</p>}
        </div>
      </div>
    </Link>
  );
}

// ---------------------------------------------------------------- browse

const CATEGORY_ORDER: TourCategory[] = ['TOUR', 'TREK', 'ADVENTURE', 'EXPERIENCE'];

export function ToursPage() {
  const [params, setParams] = useSearchParams();
  const category = (params.get('category') as TourCategory | null) ?? undefined;
  const destination = params.get('destination') ?? undefined;
  const [q, setQ] = useState(params.get('q') ?? '');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.tours>> | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  useSeo({ title: tt('Tours and activities in Nepal'), description: tt('Treks, tours, adventures and local experiences with fixed departures, clear prices and instant confirmation.') });

  useEffect(() => {
    setData(null);
    api
      .tours({ category, destination, q: params.get('q') ?? undefined })
      .then(setData)
      .catch((e) => setError(toApiError(e)));
  }, [category, destination, params]);

  const set = (k: string, v: string | undefined) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const categories = data?.categories.length ? CATEGORY_ORDER.filter((c) => data.categories.some((x) => x.code === c)) : [];
  const label = (c: TourCategory) => data?.categories.find((x) => x.code === c)?.label ?? c;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-wider text-brand-700">{tt('Tours and activities')}</p>
      <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">{tt('Treks, tours and experiences')}</h1>
      <p className="mt-2 max-w-2xl text-ink-soft">{tt('Fixed departures with the price per person up front. Your places are held while you pay and confirmed straight after.')}</p>

      <div className="mt-6 flex flex-wrap items-end gap-3">
        <div role="group" aria-label={tt('Kind of trip')} className="flex flex-wrap gap-2">
          <button type="button" onClick={() => set('category', undefined)} className={cx('rounded-full px-4 py-2 text-sm font-bold ring-1', !category ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-ink-soft ring-line hover:ring-brand-300')} aria-pressed={!category}>
            {tt('All')}
          </button>
          {categories.map((c) => (
            <button key={c} type="button" onClick={() => set('category', c)} className={cx('rounded-full px-4 py-2 text-sm font-bold ring-1', category === c ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-ink-soft ring-line hover:ring-brand-300')} aria-pressed={category === c}>
              {label(c)}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap gap-3">
          <Field label={tt('Where')} htmlFor="t-dest" className="w-44">
            <Select id="t-dest" value={destination ?? ''} onChange={(e) => set('destination', e.target.value || undefined)}>
              <option value="">{tt('Anywhere')}</option>
              {data?.destinations.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </Select>
          </Field>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              set('q', q.trim() || undefined);
            }}
          >
            <Field label={tt('Search')} htmlFor="t-q" className="w-56">
              <Input id="t-q" type="search" placeholder={tt('e.g. Poon Hill')} value={q} onChange={(e) => setQ(e.target.value)} />
            </Field>
          </form>
        </div>
      </div>

      {error ? (
        <Alert tone="error" className="mt-8" title={tt('Tours are unavailable right now')}>
          {error.message}
        </Alert>
      ) : !data ? (
        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-80 rounded-3xl" />
          ))}
        </div>
      ) : !data.tours.length ? (
        <div className="mt-8">
          <EmptyState icon={<SearchX className="h-6 w-6" />} title={tt('No tours match')}>
            {tt('Try another kind of trip or place.')}
          </EmptyState>
        </div>
      ) : (
        <>
          {data.tours.some((t) => t.sample) && <TourSampleNote className="mt-6" />}
          <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {data.tours.map((t) => (
              <TourCardView key={t.code} t={t} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- package page

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-semibold text-ink">{label}</span>
      <span className="flex items-center gap-2">
        <button type="button" aria-label={tt('Fewer {0}', label.toLowerCase())} disabled={value <= min} onClick={() => onChange(value - 1)} className="grid h-8 w-8 place-items-center rounded-full ring-1 ring-line disabled:opacity-40">
          <Minus className="h-4 w-4" />
        </button>
        <span className="w-6 text-center font-bold tabular" aria-live="polite">
          {value}
        </span>
        <button type="button" aria-label={tt('More {0}', label.toLowerCase())} disabled={value >= max} onClick={() => onChange(value + 1)} className="grid h-8 w-8 place-items-center rounded-full ring-1 ring-line disabled:opacity-40">
          <Plus className="h-4 w-4" />
        </button>
      </span>
    </div>
  );
}

function DepartureOption({ d, chosen, onChoose }: { d: TourDepartureView; chosen: boolean; onChoose: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      disabled={!d.bookable}
      onClick={onChoose}
      className={cx('flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-2.5 text-left ring-1 transition', chosen ? 'bg-brand-50 ring-2 ring-brand-600' : 'bg-white ring-line hover:ring-brand-300', !d.bookable && 'cursor-not-allowed opacity-50')}
    >
      <span>
        <span className="block text-sm font-bold text-ink">{longDate(d.date)}</span>
        <span className="block text-xs text-ink-faint">
          {d.startTime}
          {d.endDate !== d.date ? tt(' · back {0}', fmtDate(d.endDate)) : ''} · {d.status !== 'OPEN' ? tt('Closed') : d.placesLeft === 0 ? tt('Full') : d.placesLeft <= 3 ? tt('{0} left', d.placesLeft) : tt('{0} places', d.placesLeft)}
        </span>
      </span>
      <span className="text-right text-sm font-extrabold text-ink tabular">{npr(d.adultPrice)}</span>
    </button>
  );
}

export function TourPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const [tour, setTour] = useState<TourPackageView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [depId, setDepId] = useState<string | null>(null);
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [guide, setGuide] = useState(false);
  const [quote, setQuote] = useState<TourQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  useSeo(tour ? { title: tour.content?.seo?.title || tour.title, description: tour.content?.seo?.description || tour.summary } : { title: null });

  useEffect(() => {
    api
      .tour(slug)
      .then((r) => {
        setTour(r.tour);
        setDepId(r.tour.departureList.find((d) => d.bookable)?.id ?? null);
      })
      .catch((e) => setError(toApiError(e)));
  }, [slug]);

  const dep = tour?.departureList.find((d) => d.id === depId) ?? null;
  const max = tour ? Math.min(tour.maxTravellers, dep?.placesLeft ?? tour.maxTravellers) : 1;
  useEffect(() => {
    if (!dep) return setQuote(null);
    let live = true;
    setQuoteError(null);
    api
      .tourQuote({ departureId: dep.id, adults, children, guide })
      .then((r) => live && setQuote(r.quote))
      .catch((e) => live && (setQuote(null), setQuoteError(toApiError(e).message)));
    return () => {
      live = false;
    };
  }, [dep, adults, children, guide]);

  if (error) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('Tour not found')} action={<Link to="/tours" className="font-semibold underline">{tt('All tours')}</Link>}>
          {error.message}
        </Alert>
      </div>
    );
  }
  if (!tour) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6" aria-busy="true">
        <Skeleton className="h-72 rounded-3xl" />
      </div>
    );
  }
  const c = tour.content;
  const childOk = dep ? dep.childPrice !== null : true;
  const book = () => {
    if (!dep) return;
    const q = new URLSearchParams({ tour: tour.slug, departure: dep.id, adults: String(adults), children: String(children), ...(guide ? { guide: '1' } : {}) });
    navigate(`/tours/checkout?${q}`);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Link to="/tours" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('All tours')}
      </Link>
      <div className="relative overflow-hidden rounded-[28px]">
        <CardImage t={{ image: c?.image ?? null, title: tour.title }} className="h-56 w-full sm:h-80" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-5 sm:p-8">
          <p className="flex flex-wrap gap-2 text-[11px] font-bold uppercase tracking-wider text-white">
            <span className="rounded-full bg-white/20 px-2.5 py-0.5 backdrop-blur">{tour.categoryLabel}</span>
            <span className="rounded-full bg-white/20 px-2.5 py-0.5 backdrop-blur">{tour.durationLabel}</span>
            {tour.difficulty && <span className="rounded-full bg-white/20 px-2.5 py-0.5 backdrop-blur">{TOUR_DIFFICULTY_LABELS[tour.difficulty]}</span>}
          </p>
          <h1 className="mt-2 text-2xl font-extrabold text-white sm:text-4xl">{tour.title}</h1>
          <p className="mt-1 text-sm text-white/85">
            <MapPin className="mr-1 inline h-4 w-4 align-[-3px]" aria-hidden />
            {tx('{0}{1} · run by {2}', tour.destination, tour.region ? tt(', {0}', tour.region) : '', tour.operatorName)}
          </p>
        </div>
      </div>
      {tour.sample && <TourSampleNote className="mt-4" />}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <Card as="section" className="p-5 sm:p-6">
            <p className="text-ink-soft">{c?.description || tour.summary}</p>
            {!!c?.highlights.length && (
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {c.highlights.map((h) => (
                  <li key={h} className="flex items-start gap-2 text-sm text-ink">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> {h}
                  </li>
                ))}
              </ul>
            )}
            {c?.body && <RichContent html={c.body} className="mt-4" />}
          </Card>

          {!!c?.gallery.length && (
            <section aria-label={tt('Photos')} className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 scrollbar-none sm:mx-0 sm:px-0">
              {c.gallery.map((g, i) => (
                <figure key={i} className="w-64 shrink-0 snap-start">
                  <img src={g.url} srcSet={g.srcset || undefined} sizes="256px" alt={g.alt} loading="lazy" className="h-44 w-full rounded-2xl object-cover" />
                  {g.caption && <figcaption className="mt-1 text-xs text-ink-faint">{g.caption}</figcaption>}
                </figure>
              ))}
            </section>
          )}

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="mb-4 flex items-center gap-2 font-bold text-ink">
              <Mountain className="h-5 w-5 text-brand-600" /> {tt('Itinerary')}
            </h2>
            <ol className="space-y-4">
              {tour.itinerary.map((d) => (
                <li key={`${d.day}-${d.title}`} className="grid grid-cols-[56px_1fr] gap-3">
                  <span className="text-xs font-bold uppercase tracking-wider text-brand-700">{tx('Day {0}', d.day)}</span>
                  <div>
                    <p className="font-bold text-ink">{d.title}</p>
                    <p className="text-sm text-ink-soft">{d.description}</p>
                    {(d.overnight || d.meals) && (
                      <p className="mt-1 text-xs text-ink-faint">
                        {d.overnight ? tt('Night: {0}', d.overnight) : ''}
                        {d.overnight && d.meals ? ' · ' : ''}
                        {d.meals ? tt('Meals: {0}', d.meals) : ''}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </Card>

          <div className="grid gap-6 sm:grid-cols-2">
            <Card as="section" className="p-5">
              <h2 className="mb-2 font-bold text-ink">{tt('What’s included')}</h2>
              <ul className="space-y-1.5 text-sm text-ink-soft">
                {tour.inclusions.map((x) => (
                  <li key={x} className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> {x}
                  </li>
                ))}
              </ul>
            </Card>
            <Card as="section" className="p-5">
              <h2 className="mb-2 font-bold text-ink">{tt('Not included')}</h2>
              <ul className="space-y-1.5 text-sm text-ink-soft">
                {tour.exclusions.map((x) => (
                  <li key={x} className="flex gap-2">
                    <X className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" aria-hidden /> {x}
                  </li>
                ))}
                {!tour.exclusions.length && <li>{tt('Nothing listed.')}</li>}
              </ul>
            </Card>
          </div>

          <Card as="section" className="grid gap-4 p-5 text-sm sm:grid-cols-2">
            <div>
              <h2 className="mb-1 font-bold text-ink">{tt('Meeting point')}</h2>
              <p className="text-ink-soft">
                {tx('{0}, at {1} unless the departure says otherwise.', tour.meetingPoint, tour.startTime)}
              </p>
              <p className="mt-2 text-ink-soft">{tx('{0}Up to {1} travellers per booking.', tour.minAge ? tt('Minimum age {0}. ', tour.minAge) : '', tour.maxTravellers)}</p>
            </div>
            <div>
              <h2 className="mb-1 flex items-center gap-1.5 font-bold text-ink">
                <ShieldCheck className="h-4 w-4 text-brand-600" aria-hidden /> {tt('Cancellation')}
              </h2>
              <ul className="space-y-1 text-ink-soft">
                {tour.cancellation.summary.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <h2 className="mb-3 flex items-center gap-2 font-bold text-ink">
              <CalendarDays className="h-5 w-5 text-brand-600" /> {tt('Choose a date')}
            </h2>
            {!tour.departureList.length ? (
              <p className="text-sm text-ink-soft">{tt('No departures are open right now. Check back soon.')}</p>
            ) : (
              <div role="radiogroup" aria-label={tt('Departures')} className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {tour.departureList.map((d) => (
                  <DepartureOption key={d.id} d={d} chosen={d.id === depId} onChoose={() => setDepId(d.id)} />
                ))}
              </div>
            )}
            {dep && (
              <div className="mt-4 space-y-3 border-t border-line pt-4">
                <Stepper label={tt('Adults')} value={adults} min={1} max={Math.max(1, max - children)} onChange={setAdults} />
                {childOk ? (
                  <Stepper label={tt('Children (under {0})', TOUR_CHILD_UNDER_AGE)} value={children} min={0} max={Math.max(0, max - adults)} onChange={setChildren} />
                ) : (
                  <p className="text-xs text-ink-faint">{tt('This departure is for adults only.')}</p>
                )}
                {tour.guide.available && (
                  <Checkbox id="t-guide" checked={guide} onChange={setGuide}>
                    {tx('Add a private guide (+{0}){1}', npr(tour.guide.price ?? 0), tour.guide.note && <span className="block text-xs text-ink-faint">{tour.guide.note}</span>)}
                  </Checkbox>
                )}
                {dep.groupMinSize && dep.groupAdultPrice !== null && (
                  <p className="text-xs text-ink-faint">
                    {tx('Groups of {0} or more pay {1} per adult.', dep.groupMinSize, npr(dep.groupAdultPrice))}
                  </p>
                )}
                {quoteError && <p className="text-sm font-medium text-rhodo-600">{quoteError}</p>}
                {quote && (
                  <div className="space-y-1 rounded-2xl bg-cloud p-3 text-sm ring-1 ring-line">
                    {quote.breakdown.map((b) => (
                      <div key={b.label} className="flex justify-between text-ink-soft">
                        <span>
                          {b.label} × {b.count}
                        </span>
                        <span className="tabular">{npr(b.amount)}</span>
                      </div>
                    ))}
                    <div className="flex items-baseline justify-between border-t border-line pt-2">
                      <span className="font-bold text-ink">{tt('Total')}</span>
                      <span className="text-right"><span className="text-xl font-extrabold text-ink tabular">{npr(quote.total)}</span><Approx npr={quote.total} /></span>
                    </div>
                  </div>
                )}
                <Button variant="accent" size="lg" className="w-full" disabled={!quote} onClick={book}>
                  {tx('Book {0} place{1}', adults + children, adults + children === 1 ? '' : 's')} <ArrowRight className="h-4 w-4" />
                </Button>
                <p className="flex items-start gap-1.5 text-xs text-ink-faint">
                  <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {tt('We hold your places while you pay, then confirm them straight away.')}
                </p>
              </div>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- checkout

type Traveller = { type: 'ADULT' | 'CHILD'; title: string; firstName: string; lastName: string; age: string };
const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
const TITLES = { ADULT: ['Mr', 'Mrs', 'Ms', 'Miss'], CHILD: ['Mstr', 'Miss'] } as const;

export function TourCheckoutPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const slug = params.get('tour') ?? '';
  const departureId = params.get('departure') ?? '';
  const adults = Math.max(1, Number(params.get('adults') ?? 1) || 1);
  const children = Math.max(0, Number(params.get('children') ?? 0) || 0);
  const guide = params.get('guide') === '1';
  const { user } = useApp();
  const [tour, setTour] = useState<TourPackageView | null>(null);
  const [quote, setQuote] = useState<TourQuote | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [travellers, setTravellers] = useState<Traveller[]>(() => [
    ...Array.from({ length: adults }, () => ({ type: 'ADULT' as const, title: 'Mr', firstName: '', lastName: '', age: '' })),
    ...Array.from({ length: children }, () => ({ type: 'CHILD' as const, title: 'Mstr', firstName: '', lastName: '', age: '' })),
  ]);
  const [contact, setContact] = useState({ name: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '' });
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  useSeo({ title: tt('Travellers and payment'), index: false });

  const party = useMemo(() => ({ departureId, adults, children, guide }), [departureId, adults, children, guide]);
  useEffect(() => {
    if (!slug || !departureId) return;
    Promise.all([api.tour(slug), api.tourQuote(party)])
      .then(([t, q]) => {
        setTour(t.tour);
        setQuote(q.quote);
      })
      .catch((e) => setLoadError(toApiError(e)));
  }, [slug, departureId, party]);
  useEffect(() => {
    if (user) setContact((c) => ({ name: c.name || user.fullName, email: c.email || user.email, phone: c.phone || (user.phone ?? '') }));
  }, [user]);

  if (!slug || !departureId) return <Navigate to="/tours" replace />;
  const backTo = `/tours/${slug}`;
  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('This departure can’t be booked')} action={<Link to={backTo} className="font-semibold underline">{tt('Choose another date')}</Link>}>
          {loadError.message}
        </Alert>
      </div>
    );
  }
  if (!tour || !quote) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6" aria-busy="true">
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  }
  const dep = tour.departureList.find((d) => d.id === departureId);
  const payable = coupon ? coupon.priceAfter : quote.total;
  const update = (i: number, t: Partial<Traveller>) => {
    setTravellers((list) => list.map((x, j) => (j === i ? { ...x, ...t } : x)));
    setErrors({});
  };

  const validate = () => {
    const e: Record<string, string> = {};
    travellers.forEach((t, i) => {
      if (!NAME.test(t.firstName.trim())) e[`t${i}.firstName`] = 'English letters only, as on the photo ID';
      if (!NAME.test(t.lastName.trim())) e[`t${i}.lastName`] = 'English letters only, as on the photo ID';
      if (t.type === 'CHILD') {
        const age = Number(t.age);
        if (t.age === '' || !Number.isInteger(age) || age < 0 || age >= TOUR_CHILD_UNDER_AGE) e[`t${i}.age`] = `Age 0–${TOUR_CHILD_UNDER_AGE - 1} on the departure date`;
        else if (age < tour.minAge) e[`t${i}.age`] = `The minimum age is ${tour.minAge}`;
      }
    });
    if (contact.name.trim().length < 2) e['c.name'] = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) e['c.email'] = 'Enter a valid email: the voucher is sent here';
    if (!/^(\+?977)?9\d{9}$|^\+?\d{8,15}$/.test(contact.phone.replace(/[\s-]/g, ''))) e['c.phone'] = 'Enter a valid mobile number';
    if (!agree) e.agree = 'Please confirm to continue';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!validate()) {
      setTimeout(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.createTourBooking(
        {
          departureId,
          travellers: travellers.map((t) => ({ type: t.type, title: t.title, firstName: t.firstName.trim(), lastName: t.lastName.trim(), ...(t.type === 'CHILD' ? { age: Number(t.age) } : {}) })),
          guide,
          contact: { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() },
          ...(coupon ? { couponCode: coupon.code } : {}),
        },
        key,
      );
      navigate(`/booking/${res.booking.reference}`, { replace: true });
    } catch (e) {
      setKey(newIdempotencyKey());
      setError(toApiError(e));
      setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    } finally {
      setSubmitting(false);
    }
  };

  const inv = (k: string) => ({ invalid: !!errors[k], 'aria-invalid': !!errors[k] || undefined });
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Other dates')}
      </Link>
      <h1 className="mb-4 text-2xl font-extrabold text-ink sm:text-3xl">{tt('Who’s coming?')}</h1>
      {tour.sample && <TourSampleNote className="mb-4" />}
      {error && (
        <Alert tone="error" className="mb-4" title={error.code === 'COUPON_NOT_VALID' ? tt('Your promo code can’t be used') : error.code === 'SEAT_UNAVAILABLE' ? tt('Not enough places left') : tt('Please check the details')}>
          {error.message}
          {error.code === 'SEAT_UNAVAILABLE' && (
            <>
              {' '}
              <Link to={backTo} className="font-semibold underline">
                {tt('Choose another date')}
              </Link>
            </>
          )}
        </Alert>
      )}
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-5">
          <Card as="section" className="p-5 sm:p-6">
            <h2 className="mb-1 flex items-center gap-2 font-bold text-ink">
              <Users className="h-5 w-5 text-brand-600" /> {tt('Travellers')}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">{tt('Names as on each traveller’s photo ID: the operator checks them at the meeting point.')}</p>
            <div className="space-y-4">
              {travellers.map((t, i) => (
                <fieldset key={i}>
                  <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">
                    {tx('Traveller {0} · {1}', i + 1, t.type === 'ADULT' ? 'adult' : tt('child (under {0})', TOUR_CHILD_UNDER_AGE))}
                  </legend>
                  <div className={cx('grid gap-4', t.type === 'CHILD' ? 'sm:grid-cols-[110px_1fr_1fr_90px]' : 'sm:grid-cols-[110px_1fr_1fr]')}>
                    <Field label={tt('Title')} htmlFor={`t${i}-title`}>
                      <Select id={`t${i}-title`} value={t.title} onChange={(e) => update(i, { title: e.target.value })}>
                        {TITLES[t.type].map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={tt('First name')} htmlFor={`t${i}-first`} error={errors[`t${i}.firstName`]}>
                      <Input id={`t${i}-first`} autoComplete={i === 0 ? 'given-name' : 'off'} value={t.firstName} {...inv(`t${i}.firstName`)} onChange={(e) => update(i, { firstName: e.target.value })} />
                    </Field>
                    <Field label={tt('Last name')} htmlFor={`t${i}-last`} error={errors[`t${i}.lastName`]}>
                      <Input id={`t${i}-last`} autoComplete={i === 0 ? 'family-name' : 'off'} value={t.lastName} {...inv(`t${i}.lastName`)} onChange={(e) => update(i, { lastName: e.target.value })} />
                    </Field>
                    {t.type === 'CHILD' && (
                      <Field label={tt('Age')} htmlFor={`t${i}-age`} error={errors[`t${i}.age`]}>
                        <Input id={`t${i}-age`} inputMode="numeric" maxLength={2} value={t.age} {...inv(`t${i}.age`)} onChange={(e) => update(i, { age: e.target.value.replace(/\D/g, '') })} />
                      </Field>
                    )}
                  </div>
                </fieldset>
              ))}
            </div>
          </Card>

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">{tt('Contact details')}</h2>
            <p className="mb-5 text-sm text-ink-soft">{tt('We send the voucher and any change from the operator here.')}</p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={tt('Full name')} htmlFor="c-name" error={errors['c.name']}>
                <Input id="c-name" autoComplete="name" value={contact.name} {...inv('c.name')} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
              </Field>
              <Field label={tt('Email')} htmlFor="c-email" error={errors['c.email']}>
                <Input id="c-email" type="email" autoComplete="email" value={contact.email} {...inv('c.email')} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
              </Field>
              <Field label={tt('Mobile number')} htmlFor="c-phone" error={errors['c.phone']}>
                <PhoneInput id="c-phone" type="tel" inputMode="tel" autoComplete="tel" value={contact.phone} {...inv('c.phone')} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </Field>
            </div>
          </Card>

          <Card className="space-y-4 p-5 sm:p-6">
            <Checkbox id="agree" checked={agree} onChange={(v) => (setAgree(v), setErrors({}))} invalid={!!errors.agree}>
              {tt('I’ve read the itinerary, what’s included and the cancellation terms, and the names match the travellers’ photo IDs.')}
            </Checkbox>
            {errors.agree && <p className="text-sm font-medium text-rhodo-600">{errors.agree}</p>}
            <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-faint">{tx('Next: we hold your places and you pay {0}; they are confirmed straight after.', npr(payable))}</p>
              <Button type="submit" variant="accent" size="lg" loading={submitting} className="w-full sm:w-auto">
                <Lock className="h-4 w-4" /> {submitting ? tt('Holding your places…') : tt('Hold places and pay')}
              </Button>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="overflow-hidden">
            <CardImage t={{ image: tour.content?.image ?? null, title: tour.title }} className="h-28 w-full" />
            <div className="p-5">
              <p className="font-bold text-ink">{tour.title}</p>
              <p className="text-sm text-ink-soft">
                {tour.destination} · {tour.durationLabel}
              </p>
              {dep && (
                <p className="mt-3 text-sm text-ink-soft">
                  {tx('{0} at {1}{2}', <b className="text-ink">{longDate(dep.date)}</b>, dep.startTime, dep.endDate !== dep.date ? tt(' → {0}', longDate(dep.endDate)) : '')}
                </p>
              )}
              <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm text-ink-soft">
                {quote.breakdown.map((b) => (
                  <div key={b.label} className="flex justify-between">
                    <span>
                      {b.label} × {b.count}
                    </span>
                    <span className="tabular">{npr(b.amount)}</span>
                  </div>
                ))}
                {coupon && (
                  <div className="flex justify-between">
                    <span>
                      {tx('Coupon {0}', <code className="font-mono font-bold text-ink">{coupon.code}</code>)}
                    </span>
                    <span className="tabular font-semibold text-emerald-700">−{npr(coupon.discount)}</span>
                  </div>
                )}
              </div>
              <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
                <span className="font-bold text-ink">{tt('Total')}</span>
                <span className="text-right"><span className="text-xl font-extrabold text-ink">{npr(payable)}</span><Approx npr={payable} /></span>
              </div>
              <PromoCodeBox className="mt-4" trip={{ tour: party }} email={contact.email} applied={coupon} onChange={setCoupon} />
            </div>
          </Card>
          <Card className="p-5">
            <h2 className="mb-2 flex items-center gap-1.5 font-bold text-ink">
              <ShieldCheck className="h-4 w-4 text-brand-600" aria-hidden /> {tt('Cancellation')}
            </h2>
            <ul className="space-y-1 text-sm text-ink-soft">
              {tour.cancellation.summary.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </Card>
        </aside>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- booking page

/** The tour on a booking: departure, meeting point, travellers, confirmation and terms. */
export function TourBookingPanel({ b, t }: { b: BookingSummary; t: TourBookingDetails }) {
  const cancelled = !!t.cancelledAt || ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status);
  return (
    <Card as="section" className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold text-ink">
            <Mountain className="h-5 w-5 text-brand-600" /> {t.title}
          </h2>
          <p className="mt-1 text-sm text-ink-soft">
            {tx('{0} · {1} · {2} · run by {3}{4}', t.categoryLabel, t.destination, t.durationLabel, t.operatorName, t.operatorPhone && (
              <span className="ml-2 inline-flex items-center gap-1">
                <Phone className="h-3.5 w-3.5" aria-hidden /> {t.operatorPhone}
              </span>
            ))}
          </p>
        </div>
        {t.sample && <span className="rounded-full bg-marigold-50 px-2.5 py-0.5 text-xs font-bold text-marigold-700 ring-1 ring-marigold-200">{tt('Sample tour · not a real trip')}</span>}
      </div>
      <div className="grid gap-3 rounded-2xl bg-cloud p-4 text-sm ring-1 ring-line sm:grid-cols-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Departure')}</p>
          <p className="font-bold text-ink">{longDate(t.departureDate)}</p>
          <p className="text-ink-soft">{tx('at {0}', t.startTime)}</p>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{t.endDate !== t.departureDate ? tt('Ends') : tt('Duration')}</p>
          <p className="font-bold text-ink">{t.endDate !== t.departureDate ? longDate(t.endDate) : t.durationLabel}</p>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Meeting point')}</p>
          <p className="text-ink">{t.meetingPoint}</p>
        </div>
      </div>
      {t.confirmedAt && !cancelled && b.pnr && (
        <p className="mt-3 text-sm text-ink-soft">
          {tx('Places confirmed · confirmation {0}', <b className="font-mono text-ink">{b.pnr}</b>)}
        </p>
      )}
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Travellers')}</h3>
      <ul className="divide-y divide-line">
        {t.travellers.map((x, i) => (
          <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span className="flex items-center gap-2 font-semibold text-ink">
              <UserRound className="h-4 w-4 text-ink-faint" /> {x.name}
            </span>
            <span className="text-ink-soft">{x.type === 'CHILD' ? tt('Child{0}', x.age !== null ? `, aged ${x.age}` : '') : tt('Adult')}</span>
          </li>
        ))}
      </ul>
      {t.guide && <p className="mt-2 text-sm text-ink-soft">{tt('A private guide comes with your party.')}</p>}
      {!!t.inclusions.length && (
        <>
          <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Included')}</h3>
          <p className="text-sm text-ink-soft">{t.inclusions.join(' · ')}</p>
        </>
      )}
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Cancellation')}</h3>
      {cancelled ? (
        <p className="text-sm text-ink-soft">{tt('This tour booking has been cancelled.')}</p>
      ) : (
        <ul className="space-y-1 text-sm text-ink-soft">
          {t.cancellation.summary.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- homepage

/** The homepage's featured tours (CMS entries marked featured, with live from-prices). Hidden when there are none. */
export function FeaturedTours({ eyebrow, title, subtitle }: { eyebrow?: string; title?: string; subtitle?: string }) {
  const [tours, setTours] = useState<TourCard[]>([]);
  useEffect(() => {
    api
      .featuredTours()
      .then((r) => setTours(r.tours))
      .catch(() => setTours([]));
  }, []);
  if (!tours.length) return null;
  return (
    <section className="mx-auto mt-20 max-w-7xl px-4 sm:px-6">
      <SectionTitle
        eyebrow={eyebrow}
        title={title || tt('Tours and activities')}
        subtitle={subtitle}
        action={
          <Link to="/tours" className="inline-flex items-center gap-1 text-sm font-bold text-brand-700 hover:gap-2">
            {tt('All tours')} <ArrowRight className="h-4 w-4" />
          </Link>
        }
      />
      <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 scrollbar-none sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3">
        {tours.map((t) => (
          <div key={t.code} className="w-72 shrink-0 snap-start sm:w-auto">
            <TourCardView t={t} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** Where "search again" goes from a tour booking. */
export const tourSearchAgain = (t: TourBookingDetails | null | undefined) => (t ? `/tours/${t.slug}` : '/tours');
