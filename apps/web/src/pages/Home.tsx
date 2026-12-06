import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BadgeCheck, BedDouble, Bus, Car, Globe2, Smartphone, Plane, Sparkles, ChevronLeft, ChevronRight, Clock, Headset, Mail, MessageCircle, MousePointerClick, Phone, PlaneTakeoff, Receipt, Search, ShieldCheck, Ticket } from 'lucide-react';
import { FeaturedTours } from './Tours';
import { InsuranceSearchForm, useInsuranceAvailability } from './Insurance';
import { RentalSearchForm, useRentalAvailability } from './Rentals';
import { articleFormat, articlePath, type HomeSection, type HomeSectionKey, type PublicEntry, type PublicHomepage } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { HeroBackdrop, DestinationArt } from '../components/Artwork';
import { SearchForm } from '../components/SearchForm';
import { BusSearchForm, useBusAvailability, useBusCities } from '../components/BusSearchForm';
import { EsimSearchForm, useEsimAvailability } from '../components/EsimSearchForm';
import { IntlSearchForm, useIntlAvailability } from '../components/IntlSearchForm';
import { HotelSearchForm, useHotelAvailability } from '../components/HotelSearchForm';
import { onRadioGroupKeys, SectionTitle } from '../components/ui';
import { CmsImg, CmsLink, CmsPicture, FeatureIcon, PromoCard } from '../components/CmsBlocks';
import { cms, seoOf, useCms, useContact, useSeo } from '../lib/cms';
import { storefront } from '../lib/storefront';
import { useApp } from '../lib/app-context';
import { destinationOf, type DestinationInfo } from '../lib/destinations';
import { addDays, fmtDuration, nepalToday } from '../lib/format';
import { busQueryString } from '../lib/bus-store';
import { searchToQuery } from '../lib/store';

import { dateLocale, tt, tx } from '../lib/i18n';
function useQuickSearch() {
  const navigate = useNavigate();
  return (origin: string, destination: string) =>
    navigate(`/flights?${searchToQuery({ origin, destination, departureDate: addDays(nepalToday(), 1), returnDate: null, tripType: 'ONE_WAY', nationality: 'NP', adults: 1, children: 0, infants: 0 })}`);
}

function useBusQuickSearch() {
  const navigate = useNavigate();
  return (origin: string, destination: string) => navigate(`/bus?${busQueryString({ origin, destination, date: addDays(nepalToday(), 1) })}`);
}

const cityOf = (code: string) => destinationOf(code)?.city ?? code;
const isBus = (r: PublicEntry<'route'>) => r.data.product === 'BUS';

/** CMS bus routes the open bus suppliers actually serve, with city names; empty while buses are off. */
function useBusRoutes(routes: PublicEntry<'route'>[] | undefined) {
  const { available } = useBusAvailability();
  const { cities } = useBusCities();
  if (!available || !routes) return [];
  const name = (c: string) => cities.find((x) => x.code === c)?.name;
  return routes.filter(isBus).flatMap((r) => {
    const from = name(r.data.origin);
    const to = name(r.data.destination);
    return from && to ? [{ r, from, to }] : [];
  });
}

/** Generated artwork for a CMS destination without a photo. */
export function artFor(name: string, code: string | null | undefined, colors?: [string, string], motif?: string): DestinationInfo {
  const known = code ? destinationOf(code) : undefined;
  return {
    code: code ?? name.slice(0, 3).toUpperCase(),
    city: name,
    airport: known?.airport ?? '',
    region: known?.region ?? '',
    tagline: '',
    colors: colors ?? known?.colors ?? ['#0B5D5B', '#6DBDB6'],
    motif: (motif as DestinationInfo['motif']) ?? known?.motif ?? 'hills',
  };
}

const DEFAULT_HERO = { heading: tt('Fly across Nepal,'), highlight: 'fares you can trust.', subheading: 'Live seats straight from the airline, every tax itemised before you pay, and your e-ticket in minutes.', eyebrow: tt('Domestic flights across Nepal') };

// ------------------------------------------------------------------ sections

function Hero({ hp, quick, loading }: { hp: PublicHomepage | null; quick: (o: string, d: string) => void; loading: boolean }) {
  // No live hero (or CMS unreachable) → the built-in headline. While loading, keep the space without flashing old copy.
  // 7.6: an agency's storefront has its own name and tagline, and none of YatraHyve's campaign content.
  const sf = storefront();
  const hero = sf ? { heading: sf.brand.displayName, highlight: null, subheading: sf.brand.tagline ?? tt('Search, compare and book your trip in minutes.'), eyebrow: null } : (hp?.hero?.data ?? DEFAULT_HERO);
  const { meta } = useApp();
  // Domestic flights are the default tab; a storefront may not sell them.
  const flightOpen = !sf || !!meta?.products?.find((p) => p.code === 'FLIGHT_DOMESTIC')?.available;
  const { available } = useBusAvailability();
  // Marketing can switch the Buses tab off; it only ever shows while a bus supplier is open.
  const busOpen = available && hp?.hero?.data.busSearch !== false;
  const esimOpen = useEsimAvailability().available;
  const intlOpen = useIntlAvailability().available;
  const hotelOpen = useHotelAvailability().available;
  const insuranceOpen = useInsuranceAvailability().available;
  const rentalOpen = useRentalAvailability().available;
  const [chosen, setMode] = useHomeProduct();
  const firstOpen: Product = flightOpen ? 'flight' : intlOpen ? 'intl' : hotelOpen ? 'hotel' : busOpen ? 'bus' : rentalOpen ? 'rental' : esimOpen ? 'esim' : insuranceOpen ? 'insurance' : 'flight';
  const fallback: Product = busOpen && hp?.hero?.data.defaultProduct === 'bus' ? 'bus' : firstOpen;
  const mode: Product = chosen === 'bus' ? (busOpen ? 'bus' : fallback) : chosen === 'esim' ? (esimOpen ? 'esim' : fallback) : chosen === 'intl' ? (intlOpen ? 'intl' : fallback) : chosen === 'hotel' ? (hotelOpen ? 'hotel' : fallback) : chosen === 'insurance' ? (insuranceOpen ? 'insurance' : fallback) : chosen === 'rental' ? (rentalOpen ? 'rental' : fallback) : chosen === 'flight' ? (flightOpen ? 'flight' : fallback) : (chosen ?? fallback);
  const busQuick = useBusQuickSearch();
  const busRoutes = useBusRoutes(hp?.routes);
  const flightRoutes = hp?.routes.filter((r) => !isBus(r)) ?? [];
  const desktop = hp?.hero?.data.desktopImage ?? hp?.hero?.data.backgroundImage ?? null;
  const mobile = hp?.hero?.data.mobileImage ?? null;
  const shortcuts = hp?.hero ? hp.hero.data.showPopularRoutes !== false : true;
  return (
    <section className="relative z-20 pb-10 pt-10 sm:pb-14 sm:pt-16">
      <div className="absolute inset-0 overflow-hidden" aria-hidden>
        {desktop || mobile ? (
          <>
            <CmsPicture desktop={desktop} mobile={mobile} eager className="absolute inset-0 h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-b from-brand-950/80 via-brand-900/60 to-brand-900/80" />
          </>
        ) : (
          <HeroBackdrop />
        )}
      </div>
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
        <div className={cx('max-w-3xl transition-opacity duration-300', loading && 'opacity-0')}>
          {hero.eyebrow && (
            <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-marigold-200 ring-1 ring-white/15 backdrop-blur">
              <PlaneTakeoff className="h-3.5 w-3.5" /> {hero.eyebrow}
            </p>
          )}
          <h1 className="mt-4 text-[34px] font-extrabold leading-[1.08] tracking-tight text-white sm:text-6xl">
            {hero.heading}
            {hero.highlight && (
              <>
                <br className="hidden sm:block" /> <span className="text-marigold-300">{hero.highlight}</span>
              </>
            )}
          </h1>
          {hero.subheading && <p className="mt-4 max-w-xl text-base text-brand-100 sm:text-lg">{hero.subheading}</p>}
          {hp?.hero?.data.ctaHref && (
            <CmsLink href={hp.hero.data.ctaHref} className="mt-5 inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-sm font-bold text-white ring-1 ring-white/25 backdrop-blur hover:bg-white hover:text-brand-800">
              {hp.hero.data.ctaLabel || tt('Learn more')} <ArrowRight className="h-4 w-4" />
            </CmsLink>
          )}
        </div>
        {/* Search is part of the booking app, not CMS content. Buses appear only while a bus supplier is open. */}
        <div className="relative z-10 mt-8 sm:mt-10">
          {(busOpen || esimOpen || intlOpen || hotelOpen || insuranceOpen || rentalOpen) && <ProductTabs value={mode} onChange={setMode} flight={flightOpen} bus={busOpen} esim={esimOpen} intl={intlOpen} hotel={hotelOpen} insurance={insuranceOpen} rental={rentalOpen} />}
          {mode === 'bus' ? <BusSearchForm /> : mode === 'esim' ? <EsimSearchForm /> : mode === 'intl' ? <IntlSearchForm /> : mode === 'hotel' ? <HotelSearchForm /> : mode === 'insurance' ? <InsuranceSearchForm /> : mode === 'rental' ? <RentalSearchForm /> : <SearchForm />}
        </div>
        {shortcuts && mode === 'bus' && !!busRoutes.length && (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-200">{tt('Popular')}</span>
            {busRoutes.slice(0, 5).map(({ r, from, to }) => (
              <button key={r.id} onClick={() => busQuick(r.data.origin, r.data.destination)} className="rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-semibold text-white ring-1 ring-white/20 backdrop-blur transition-colors hover:bg-white hover:text-brand-800">
                {from} → {to}
              </button>
            ))}
          </div>
        )}
        {shortcuts && mode === 'flight' && !!flightRoutes.length && (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-200">{tt('Popular')}</span>
            {flightRoutes.slice(0, 5).map((r) => (
              <button key={r.id} onClick={() => quick(r.data.origin, r.data.destination)} className="rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-semibold text-white ring-1 ring-white/20 backdrop-blur transition-colors hover:bg-white hover:text-brand-800">
                {cityOf(r.data.origin)} → {cityOf(r.data.destination)}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Trust() {
  const contact = useContact();
  return (
    <section className="border-b border-line bg-white">
      <div className="mx-auto grid max-w-7xl grid-cols-2 gap-4 px-4 py-6 sm:px-6 lg:grid-cols-4">
        {[
          { Icon: BadgeCheck, t: 'Live airline fares', s: 'Priced the moment you search' },
          { Icon: Receipt, t: 'No hidden charges', s: 'Fuel, VAT & PSC itemised' },
          { Icon: ShieldCheck, t: 'Verified payments', s: 'eSewa · Khalti · connectIPS' },
          storefront()
            ? { Icon: Headset, t: tt('Help from {0}', storefront()!.brand.displayName), s: storefront()!.contact.phone }
            : { Icon: Headset, t: `${contact.hours || '24/7'} support`, s: 'Real people, in Nepali & English' },
        ].map(({ Icon, t, s }) => (
          <div key={t} className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
              <Icon className="h-5 w-5" />
            </span>
            <span>
              <span className="block text-sm font-bold text-ink">{t}</span>
              <span className="block text-xs text-ink-faint">{s}</span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Wrap({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx('mx-auto mt-16 max-w-7xl px-4 sm:px-6', className)}>{children}</section>;
}

function Banners({ items, s }: { items: PublicEntry<'banner'>[]; s: HomeSection }) {
  const [i, setI] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (items.length < 2) return;
    timer.current = setInterval(() => setI((x) => (x + 1) % items.length), 7000);
    return () => clearInterval(timer.current!);
  }, [items.length]);
  if (!items.length) return null;
  const go = (n: number) => {
    clearInterval(timer.current!);
    setI((n + items.length) % items.length);
  };
  return (
    <Wrap>
      {s.title && <SectionTitle eyebrow={s.eyebrow} title={s.title} subtitle={s.subtitle} />}
      <div className="relative overflow-hidden rounded-[28px]" aria-roledescription="carousel">
        <div className="flex transition-transform duration-700" style={{ transform: `translateX(-${i * 100}%)` }}>
          {items.map((b, n) => {
            const light = b.data.theme === 'light';
            return (
              <article key={b.id} className={cx('relative min-h-[260px] w-full shrink-0 sm:min-h-[320px]', light ? 'bg-marigold-50' : 'bg-brand-900')} aria-hidden={n !== i} aria-roledescription="slide" aria-label={tt('{0} of {1}', n + 1, items.length)}>
                {b.data.desktopImage || b.data.mobileImage ? (
                  <CmsPicture desktop={b.data.desktopImage} mobile={b.data.mobileImage} className="absolute inset-0 h-full w-full object-cover" />
                ) : (
                  <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_30%,rgba(244,180,60,0.35),transparent_45%),radial-gradient(circle_at_10%_90%,rgba(19,138,133,0.55),transparent_55%)]" aria-hidden />
                )}
                <div className={cx('absolute inset-0', light ? 'bg-gradient-to-r from-white/90 via-white/60 to-transparent' : 'bg-gradient-to-r from-black/70 via-black/30 to-transparent')} aria-hidden />
                <div className={cx('relative flex h-full min-h-[260px] max-w-xl flex-col justify-end p-6 sm:min-h-[320px] sm:p-10', light ? 'text-ink' : 'text-white')}>
                  <h3 className="text-2xl font-extrabold leading-tight sm:text-4xl">{b.title}</h3>
                  {b.data.description && <p className={cx('mt-2 text-sm sm:text-base', light ? 'text-ink-soft' : 'text-white/85')}>{b.data.description}</p>}
                  {b.data.ctaHref && (
                    <CmsLink href={b.data.ctaHref} className="mt-5 inline-flex w-fit items-center gap-1.5 rounded-xl bg-marigold-400 px-5 py-2.5 text-sm font-bold text-ink hover:bg-marigold-300">
                      {b.data.ctaLabel || tt('Learn more')} <ArrowRight className="h-4 w-4" />
                    </CmsLink>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        {items.length > 1 && (
          <>
            <button onClick={() => go(i - 1)} className="absolute left-3 top-1/2 hidden -translate-y-1/2 rounded-full bg-white/80 p-2 text-ink shadow hover:bg-white sm:block" aria-label={tt('Previous banner')}><ChevronLeft className="h-5 w-5" /></button>
            <button onClick={() => go(i + 1)} className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-full bg-white/80 p-2 text-ink shadow hover:bg-white sm:block" aria-label={tt('Next banner')}><ChevronRight className="h-5 w-5" /></button>
            <div className="absolute bottom-4 right-5 flex gap-1.5">
              {items.map((b, n) => (
                <button key={b.id} onClick={() => go(n)} aria-label={tt('Show banner {0}', n + 1)} aria-current={n === i} className={cx('h-2 rounded-full transition-all', n === i ? 'w-6 bg-marigold-400' : 'w-2 bg-white/70')} />
              ))}
            </div>
          </>
        )}
      </div>
    </Wrap>
  );
}

function Campaigns({ items, s }: { items: PublicEntry<'promotion'>[]; s: HomeSection }) {
  const strip = items.filter((p) => p.data.placement === 'HOME_STRIP');
  const section = items.filter((p) => p.data.placement === 'HOME_SECTION');
  return (
    <>
      {!!strip.length && (
        <Wrap className="mt-8">
          <div className="grid gap-4 md:grid-cols-2">
            {strip.slice(0, 2).map((p) => <PromoCard key={p.id} p={p} compact />)}
          </div>
        </Wrap>
      )}
      {!!section.length && (
        <Wrap>
          {s.title && <SectionTitle eyebrow={s.eyebrow} title={s.title} subtitle={s.subtitle} />}
          <div className={cx('grid gap-5', section.length > 1 && 'lg:grid-cols-2')}>
            {section.slice(0, 4).map((p) => <PromoCard key={p.id} p={p} />)}
          </div>
        </Wrap>
      )}
    </>
  );
}

const untilDate = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long' });

/** Seasonal campaign (4.3): the top HOME_SEASONAL promotion as a wide band, with the date it ends. */
function Seasonal({ items, s }: { items: PublicEntry<'promotion'>[]; s: HomeSection }) {
  const p = items.find((x) => x.data.placement === 'HOME_SEASONAL');
  if (!p) return null;
  return (
    <Wrap>
      {s.title && <SectionTitle eyebrow={s.eyebrow} title={s.title} subtitle={s.subtitle} />}
      <PromoCard p={p} eyebrow={s.title ? undefined : s.eyebrow} note={p.endsAt ? tt('Until {0}', untilDate(p.endsAt)) : undefined} tall />
    </Wrap>
  );
}

/**
 * Recommended trips (4.3): routes marketing marked as recommended, flights and buses together. Bus routes show
 * only while a bus supplier serves both cities. Tours join this section when they launch (Step 6).
 */
function Recommended({ items, s, quick }: { items: PublicEntry<'route'>[]; s: HomeSection; quick: (o: string, d: string) => void }) {
  const picked = items.filter((r) => r.data.recommended);
  const bus = useBusRoutes(picked);
  const goBus = useBusQuickSearch();
  const cards = [
    ...picked.filter((r) => !isBus(r)).map((r) => ({ r, from: cityOf(r.data.origin), to: cityOf(r.data.destination), go: () => quick(r.data.origin, r.data.destination) })),
    ...bus.map(({ r, from, to }) => ({ r, from, to, go: () => goBus(r.data.origin, r.data.destination) })),
  ].sort((a, b) => a.r.displayOrder - b.r.displayOrder);
  if (!cards.length) return null;
  return (
    <Wrap>
      <SectionTitle eyebrow={s.eyebrow} title={s.title || tt('Recommended trips')} subtitle={s.subtitle} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.slice(0, 8).map(({ r, from, to, go }) => {
          const Icon = isBus(r) ? Bus : Plane;
          return (
            <button key={r.id} onClick={go} className="group flex flex-col overflow-hidden rounded-3xl border border-line bg-white text-left transition-all hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-[var(--shadow-lift)]">
              <div className="relative">
                {r.data.image ? (
                  <CmsImg img={r.data.image} sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw" className="h-36 w-full object-cover" />
                ) : (
                  <DestinationArt d={artFor(to, isBus(r) ? null : r.data.destination)} className="h-36 w-full" />
                )}
                {r.data.badge && (
                  <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-marigold-400 px-2.5 py-0.5 text-xs font-bold text-ink">
                    <Sparkles className="h-3 w-3" aria-hidden /> {r.data.badge}
                  </span>
                )}
              </div>
              <div className="flex flex-1 flex-col p-4">
                <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-600">
                  <Icon className="h-3.5 w-3.5" aria-hidden /> {isBus(r) ? tt('By bus') : tt('By air')}
                  {r.data.durationMinutes ? <span className="font-semibold normal-case tracking-normal text-ink-faint">· ~{fmtDuration(r.data.durationMinutes)}</span> : null}
                </p>
                <p className="mt-1 font-extrabold leading-snug text-ink">
                  {from} <span className="text-ink-faint" aria-label="to">→</span> {to}
                </p>
                {r.data.description && <p className="mt-1 line-clamp-2 text-sm text-ink-soft">{r.data.description}</p>}
                <span className="mt-auto inline-flex items-center gap-1 pt-3 text-sm font-bold text-brand-700 group-hover:gap-2">
                  {isBus(r) ? tt('See tomorrow’s seats') : tt('See live fares')} <ArrowRight className="h-4 w-4" aria-hidden />
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </Wrap>
  );
}

function Routes({ items: all, s, quick }: { items: PublicEntry<'route'>[]; s: HomeSection; quick: (o: string, d: string) => void }) {
  const items = all.filter((r) => !isBus(r));
  if (!items.length) return null;
  return (
    <Wrap>
      <SectionTitle eyebrow={s.eyebrow} title={s.title || tt('Popular flight routes')} subtitle={s.subtitle} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((r) => (
          <button key={r.id} onClick={() => quick(r.data.origin, r.data.destination)} className="group flex items-center gap-4 overflow-hidden rounded-2xl border border-line bg-white p-4 text-left transition-all hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-[var(--shadow-lift)]">
            {r.data.image && <CmsImg img={r.data.image} sizes="64px" className="h-14 w-14 shrink-0 rounded-xl object-cover" />}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-lg font-extrabold text-ink">
                {r.data.origin}
                <span className="relative h-px flex-1 bg-line-strong">
                  <PlaneTakeoff className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 bg-white px-0.5 text-brand-600" />
                </span>
                {r.data.destination}
              </div>
              <p className="mt-1 truncate text-sm text-ink-soft">{r.title}</p>
              <p className="mt-2 flex items-center gap-1 text-xs text-ink-faint">
                {r.data.durationMinutes ? (
                  <>
                    <Clock className="h-3.5 w-3.5" /> {tx('~{0} min · Non-stop', r.data.durationMinutes)}
                  </>
                ) : (
                  r.data.description || tt('See live seats and fares')
                )}
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-mist text-brand-700 transition-colors group-hover:bg-brand-700 group-hover:text-white">
              <ArrowRight className="h-4 w-4" />
            </span>
          </button>
        ))}
      </div>
    </Wrap>
  );
}

/** Popular bus routes (2.5): CMS bus routes, shown only while a bus supplier serves both cities. */
function BusRoutes({ items, s }: { items: PublicEntry<'route'>[]; s: HomeSection }) {
  const routes = useBusRoutes(items);
  const go = useBusQuickSearch();
  if (!routes.length) return null;
  return (
    <Wrap>
      <SectionTitle eyebrow={s.eyebrow} title={s.title || tt('Popular bus routes')} subtitle={s.subtitle} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {routes.map(({ r, from, to }) => (
          <button key={r.id} onClick={() => go(r.data.origin, r.data.destination)} className="group flex items-center gap-4 overflow-hidden rounded-2xl border border-line bg-white p-4 text-left transition-all hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-[var(--shadow-lift)]">
            {r.data.image ? (
              <CmsImg img={r.data.image} sizes="64px" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
            ) : (
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-marigold-50 text-marigold-700" aria-hidden>
                <Bus className="h-6 w-6" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-base font-extrabold leading-snug text-ink">
                {from} <span className="text-ink-faint" aria-label="to">→</span> {to}
              </p>
              <p className="mt-1 truncate text-sm text-ink-soft">{r.title}</p>
              <p className="mt-2 flex items-center gap-1 text-xs text-ink-faint">
                {r.data.durationMinutes ? (
                  <>
                    <Clock className="h-3.5 w-3.5" aria-hidden /> {tx('~{0} by road', fmtDuration(r.data.durationMinutes))}
                  </>
                ) : (
                  r.data.description || tt('See tomorrow’s seats and fares')
                )}
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-mist text-brand-700 transition-colors group-hover:bg-brand-700 group-hover:text-white" aria-hidden>
              <ArrowRight className="h-4 w-4" />
            </span>
          </button>
        ))}
      </div>
    </Wrap>
  );
}

function Destinations({ items, s, quick }: { items: PublicEntry<'destination'>[]; s: HomeSection; quick: (o: string, d: string) => void }) {
  if (!items.length) return null;
  return (
    <Wrap className="mt-20">
      <SectionTitle
        eyebrow={s.eyebrow}
        title={s.title || tt('Popular destinations')}
        subtitle={s.subtitle}
        action={
          <Link to="/destinations" className="inline-flex items-center gap-1 text-sm font-bold text-brand-700 hover:gap-2">
            {tt('All destinations')} <ArrowRight className="h-4 w-4" />
          </Link>
        }
      />
      <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 scrollbar-none sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3">
        {items.map((d, i) => {
          const big = i === 0 && !!d.data.featured;
          const code = d.data.airportCode;
          const inner = (
            <>
              {d.data.image ? (
                <CmsImg img={d.data.image} sizes="(min-width: 1024px) 33vw, 80vw" className={`h-56 w-full object-cover transition-transform duration-500 group-hover:scale-105 ${big ? 'lg:h-full' : ''}`} />
              ) : (
                <DestinationArt d={artFor(d.title, code, d.data.colors, d.data.motif)} className={`h-56 w-full transition-transform duration-500 group-hover:scale-105 ${big ? 'lg:h-full' : ''}`} />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/10 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-5">
                {d.data.region && <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white backdrop-blur">{d.data.region}</span>}
                <p className="mt-2 text-2xl font-extrabold text-white">{d.title}</p>
                {d.data.description && <p className="mt-0.5 line-clamp-2 text-sm text-white/85">{d.data.description}</p>}
                {d.slug ? (
                  <p className="mt-3 inline-flex items-center gap-1 text-sm font-bold text-marigold-200">
                    {tx('Explore {0}', d.title)} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </p>
                ) : (
                  code &&
                  code !== 'KTM' && (
                    <p className="mt-3 inline-flex items-center gap-1 text-sm font-bold text-marigold-200">
                      {tt('Flights from Kathmandu')} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                    </p>
                  )
                )}
              </div>
            </>
          );
          const cls = `group relative w-[78vw] shrink-0 snap-start overflow-hidden rounded-3xl text-left sm:w-auto ${big ? 'lg:row-span-2' : ''}`;
          // 4.3: a destination with a page opens it; the page has the flight search.
          if (d.slug)
            return (
              <Link key={d.id} to={`/destinations/${d.slug}`} className={cls}>
                {inner}
              </Link>
            );
          return code && code !== 'KTM' ? (
            <button key={d.id} onClick={() => quick('KTM', code)} className={cls}>
              {inner}
            </button>
          ) : (
            <div key={d.id} className={cls}>
              {inner}
            </div>
          );
        })}
      </div>
    </Wrap>
  );
}

function HowItWorks({ s }: { s: HomeSection }) {
  return (
    <section className="mt-20 bg-white py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <SectionTitle eyebrow={s.eyebrow} title={s.title || tt('How booking works')} className="text-center [&>div]:mx-auto" />
        <ol className="grid gap-4 md:grid-cols-3">
          {[
            { Icon: Search, t: 'Search', s: 'Pick your route, dates and travellers. We fetch live seats from the airline.' },
            { Icon: MousePointerClick, t: 'Select & hold', s: 'Compare times and fares, then we hold your seat while you pay.' },
            { Icon: Ticket, t: 'Pay & fly', s: 'Pay with your favourite wallet and get your e-ticket instantly.' },
          ].map(({ Icon, t, s: sub }, i) => (
            <li key={t} className="relative rounded-3xl border border-line bg-cloud p-6">
              <span className="absolute right-6 top-5 text-5xl font-extrabold text-line">{i + 1}</span>
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-700 text-white">
                <Icon className="h-5 w-5" />
              </span>
              <p className="mt-4 text-lg font-bold text-ink">{t}</p>
              <p className="mt-1 text-sm text-ink-soft">{sub}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function ArticleCard({ a, onFlights }: { a: PublicEntry<'article'>; onFlights?: (code: string) => void }) {
  const code = a.data.destinationCode;
  const href = articlePath(a);
  const blog = articleFormat(a.data) === 'BLOG';
  return (
    <article className="group flex flex-col overflow-hidden rounded-3xl border border-line bg-white">
      <Link to={href} className="relative block overflow-hidden">
        {a.data.image ? (
          <CmsImg img={a.data.image} sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw" className="h-40 w-full object-cover transition-transform duration-500 group-hover:scale-105" />
        ) : (
          <DestinationArt d={artFor(a.title, code)} className="h-40 w-full transition-transform duration-500 group-hover:scale-105" />
        )}
        <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-0.5 text-xs font-bold text-ink">{blog ? tt('Blog') : a.data.category}</span>
      </Link>
      <div className="flex flex-1 flex-col p-5">
        {code && <p className="text-xs font-semibold text-ink-faint">{cityOf(code)}</p>}
        <h3 className="mt-1 font-bold leading-snug text-ink">
          <Link to={href} className="hover:text-brand-700">{a.title}</Link>
        </h3>
        {a.data.excerpt && <p className="mt-1.5 text-sm text-ink-soft">{a.data.excerpt}</p>}
        <div className="mt-auto flex items-center gap-4 pt-4">
          <Link to={href} className="inline-flex items-center gap-1 text-sm font-bold text-brand-700 hover:gap-2">
            {tt('Read more')} <ArrowRight className="h-4 w-4" />
          </Link>
          {code && onFlights && code !== 'KTM' && (
            <button onClick={() => onFlights(code)} className="-my-2 inline-flex min-h-10 items-center text-sm font-semibold text-ink-soft hover:text-brand-700">
              {tt('Find flights')}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function Inspiration({ items, s, quick }: { items: PublicEntry<'article'>[]; s: HomeSection; quick: (o: string, d: string) => void }) {
  if (!items.length) return null;
  return (
    <Wrap className="mt-20">
      <SectionTitle
        eyebrow={s.eyebrow}
        title={s.title || tt('Travel inspiration')}
        subtitle={s.subtitle}
        action={
          <Link to="/inspiration" className="inline-flex items-center gap-1 text-sm font-bold text-brand-700 hover:gap-2">
            {tt('All stories')} <ArrowRight className="h-4 w-4" />
          </Link>
        }
      />
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((a) => <ArticleCard key={a.id} a={a} onFlights={(c) => quick('KTM', c)} />)}
      </div>
    </Wrap>
  );
}

function WhyChoose({ items, s, body }: { items: PublicEntry<'feature'>[]; s: HomeSection; body?: string }) {
  if (!items.length) return null;
  return (
    <Wrap className="mt-20">
      <div className="overflow-hidden rounded-[32px] bg-brand-900 text-white">
        <div className="grid gap-10 p-8 sm:p-12 lg:grid-cols-[1fr_1.3fr]">
          <div>
            {s.eyebrow && <p className="text-xs font-bold uppercase tracking-[0.18em] text-marigold-300">{s.eyebrow}</p>}
            <h2 className="mt-2 text-3xl font-extrabold leading-tight">{s.title || tt('Why choose YatraHyve')}</h2>
            {body && <p className="mt-3 text-brand-200">{body}</p>}
            <Link to="/manage" className="mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-brand-800 hover:bg-marigold-100">
              {tt('Manage a booking')} <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {items.map((f) => (
              <div key={f.id} className="rounded-2xl bg-white/5 p-5 ring-1 ring-white/10">
                <FeatureIcon name={f.data.icon} className="h-6 w-6 text-marigold-300" />
                <p className="mt-3 font-bold">{f.title}</p>
                {f.data.description && <p className="mt-1 text-sm text-brand-200">{f.data.description}</p>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Wrap>
  );
}

function Support({ s }: { s: HomeSection }) {
  const c = useContact();
  return (
    <Wrap className="mt-20">
      <div className="grid gap-6 rounded-[32px] border border-line bg-white p-8 sm:p-10 lg:grid-cols-[1.2fr_1fr_1fr_1fr] lg:items-center">
        <div>
          {s.eyebrow && <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-600">{s.eyebrow}</p>}
          <h2 className="mt-1 text-2xl font-extrabold text-ink">{s.title || tt('Customer support')}</h2>
        </div>
        {c.phoneDisplay ? (
          <a href={c.phoneHref || undefined} className="flex items-center gap-3 rounded-2xl bg-cloud p-4 ring-1 ring-line hover:ring-brand-300">
            <Phone className="h-6 w-6 text-brand-700" />
            <span>
              <span className="block text-xs text-ink-faint">{tx('Call {0}', c.hours)}</span>
              <span className="font-bold text-ink">{c.phoneDisplay}</span>
            </span>
          </a>
        ) : <span />}
        {c.email ? (
          <a href={`mailto:${c.email}`} className="flex items-center gap-3 rounded-2xl bg-cloud p-4 ring-1 ring-line hover:ring-brand-300">
            <Mail className="h-6 w-6 text-brand-700" />
            <span className="min-w-0">
              <span className="block text-xs text-ink-faint">{tt('Email us')}</span>
              <span className="block truncate font-bold text-ink">{c.email}</span>
            </span>
          </a>
        ) : <span />}
        <Link to="/help" className="flex items-center gap-3 rounded-2xl bg-cloud p-4 ring-1 ring-line hover:ring-brand-300">
          <MessageCircle className="h-6 w-6 text-brand-700" />
          <span>
            <span className="block text-xs text-ink-faint">{tt('Self-service')}</span>
            <span className="font-bold text-ink">{tt('Help centre & FAQs')}</span>
          </span>
        </Link>
      </div>
    </Wrap>
  );
}

// ------------------------------------------------------------------ page

export function HomePage() {
  const quick = useQuickSearch();
  const { data: cmsHome, error, loading } = useCms(() => cms.homepage(), []);
  // 7.6: a storefront's home page is its search and the trust strip, without YatraHyve's marketing sections.
  const sf = storefront();
  const hp = sf ? null : cmsHome;
  useSeo(hp ? seoOf('YatraHyve — Flights across Nepal', { seo: hp.layout.seo }) : { title: null });

  const render = (s: HomeSection): ReactNode => {
    if (!hp || !s.enabled) return null;
    const by: Record<HomeSectionKey, () => ReactNode> = {
      trust: () => <Trust />,
      banners: () => <Banners items={hp.banners} s={s} />,
      campaigns: () => <Campaigns items={hp.promotions} s={s} />,
      seasonal: () => <Seasonal items={hp.promotions} s={s} />,
      recommended: () => <Recommended items={hp.routes} s={s} quick={quick} />,
      tours: () => <FeaturedTours eyebrow={s.eyebrow} title={s.title} subtitle={s.subtitle} />,
      routes: () => <Routes items={hp.routes} s={s} quick={quick} />,
      busRoutes: () => <BusRoutes items={hp.routes} s={s} />,
      destinations: () => <Destinations items={hp.destinations} s={s} quick={quick} />,
      howItWorks: () => <HowItWorks s={s} />,
      inspiration: () => <Inspiration items={hp.articles} s={s} quick={quick} />,
      whyChoose: () => <WhyChoose items={hp.features} s={s} body={hp.layout.whyChooseBody} />,
      support: () => <Support s={s} />,
    };
    return <div key={s.key}>{by[s.key]?.()}</div>;
  };

  return (
    <>
      <Hero hp={hp} quick={quick} loading={!sf && loading} />
      {/* If the CMS is unreachable the booking site still works: hero + search, trust strip and support. */}
      {error && !sf && (
        <>
          <Trust />
          <Support s={{ key: 'support', enabled: true, eyebrow: tt('Customer support'), title: tt('We’re here before, during and after your flight.') }} />
        </>
      )}
      {sf && <Trust />}
      {hp?.layout.sections.map(render)}
    </>
  );
}

type Product = 'flight' | 'intl' | 'hotel' | 'bus' | 'esim' | 'insurance' | 'rental';
const PRODUCT_KEY = 'yatrahyve.home-product';

function ProductTabs({ value, onChange, flight, bus, esim, intl, hotel, insurance, rental }: { value: Product; onChange: (v: Product) => void; flight: boolean; bus: boolean; esim: boolean; intl: boolean; hotel: boolean; insurance: boolean; rental: boolean }) {
  const tabs: { v: Product; label: string; Icon: typeof Plane }[] = [
    ...(flight ? [{ v: 'flight' as const, label: intl ? tt('Flights in Nepal') : tt('Flights'), Icon: Plane }] : []),
    ...(intl ? [{ v: 'intl' as const, label: tt('International'), Icon: Globe2 }] : []),
    ...(hotel ? [{ v: 'hotel' as const, label: tt('Hotels'), Icon: BedDouble }] : []),
    ...(bus ? [{ v: 'bus' as const, label: tt('Buses'), Icon: Bus }] : []),
    ...(rental ? [{ v: 'rental' as const, label: tt('Car with driver'), Icon: Car }] : []),
    ...(esim ? [{ v: 'esim' as const, label: tt('Travel eSIM'), Icon: Smartphone }] : []),
    ...(insurance ? [{ v: 'insurance' as const, label: tt('Insurance'), Icon: ShieldCheck }] : []),
  ];
  return (
    <div role="radiogroup" aria-label={tt('What are you booking?')} onKeyDown={onRadioGroupKeys} className="mb-3 inline-flex max-w-full flex-wrap rounded-full bg-white/10 p-1 ring-1 ring-white/20 backdrop-blur">
      {tabs.map(({ v, label, Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          tabIndex={value === v ? 0 : -1}
          onClick={() => onChange(v)}
          className={cx('inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold transition-colors', value === v ? 'bg-white text-brand-800 shadow-sm' : 'text-white hover:bg-white/10')}
        >
          <Icon className="h-4 w-4" aria-hidden /> {label}
        </button>
      ))}
    </div>
  );
}

/** The visitor's own Flights/Buses choice this visit, or null to use the CMS default. */
function useHomeProduct(): [Product | null, (p: Product) => void] {
  const [mode, setMode] = useState<Product | null>(() => {
    try {
      const v = sessionStorage.getItem(PRODUCT_KEY);
      return v === 'bus' || v === 'flight' || v === 'esim' || v === 'intl' || v === 'hotel' || v === 'insurance' || v === 'rental' ? v : null;
    } catch {
      return null;
    }
  });
  const set = (p: Product) => {
    setMode(p);
    try {
      sessionStorage.setItem(PRODUCT_KEY, p);
    } catch {
      /* private mode */
    }
  };
  return [mode, set];
}
