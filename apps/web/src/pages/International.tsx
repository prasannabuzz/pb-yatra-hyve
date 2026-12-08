import { PhoneInput, Approx } from '../components/Market';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Armchair, ArrowLeft, ArrowRight, Check, ChevronDown, Clock, Lock, Luggage, Pencil, Plane, PlaneTakeoff, SearchX, ShieldCheck, ShieldX, SlidersHorizontal, UserRound, X } from 'lucide-react';
import { CABIN_LABELS, formatDuration, type BookingSummary, type CouponCheck, type IntlFlightDetails, type IntlOfferView, type IntlSearchRequest, type IntlSearchResponse, type IntlSliceView } from '@yatrahyve/shared';
import { AirlineMonogram, cx } from '@yatrahyve/ui';
import { FareTable, fareSplit } from '../components/FlightCard';
import { DateStrip, FilterGroup, SLOTS, toMin, type Slot } from './Results';
import { IntlSearchForm, IntlTestNote, intlQueryFrom, intlQueryString, useIntlAvailability } from '../components/IntlSearchForm';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, Field, Input, Modal, Segmented, Select, Skeleton, Stepper } from '../components/ui';
import { api, ApiError, type IntlPassengerInput } from '../lib/api';
import { useApp } from '../lib/app-context';
import { addDays, fmtDate, nepalToday, newIdempotencyKey, npr } from '../lib/format';
import { useSeo } from '../lib/cms';

import { dateLocale, tt, tx } from '../lib/i18n';
/** International flights on the consumer site (6.3): results, checkout with passports, and the booked itinerary. */

const dayShift = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const stopsLabel = (n: number) => (n === 0 ? 'Direct' : `${n} stop${n > 1 ? 's' : ''}`);

/** One direction of a trip: the headline row, and when opened, every flight and connection. */
export function SliceView({ s, label, open: initiallyOpen = false }: { s: IntlSliceView; label?: string; open?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const first = s.segments[0];
  const last = s.segments[s.segments.length - 1];
  const shift = dayShift(first.departureDate, last.arrivalDate);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {label && <span className="w-14 text-[11px] font-bold uppercase tracking-wider text-ink-faint">{label}</span>}
        <div className="text-right">
          <p className="text-lg font-extrabold tabular text-ink">{first.departureTime}</p>
          <p className="text-xs font-semibold text-ink-soft">{s.origin}</p>
        </div>
        <div className="min-w-24 flex-1 text-center">
          <p className="text-xs text-ink-faint">{formatDuration(s.durationMinutes)}</p>
          <div className="relative my-1 h-px bg-line-strong">
            {s.layovers.map((l, i) => (
              <span key={i} className="absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-marigold-500" style={{ left: `${((i + 1) / (s.layovers.length + 1)) * 100}%` }} aria-hidden />
            ))}
          </div>
          <p className={cx('text-xs font-semibold', s.stops ? 'text-marigold-700' : 'text-emerald-700')}>
            {stopsLabel(s.stops)}
            {s.stops ? tt(' · {0}', s.layovers.map((l) => l.airport).join(', ')) : ''}
          </p>
        </div>
        <div>
          <p className="text-lg font-extrabold tabular text-ink">
            {last.arrivalTime}
            {shift > 0 && <sup className="ml-0.5 text-xs font-bold text-rhodo-600">+{shift}</sup>}
          </p>
          <p className="text-xs font-semibold text-ink-soft">{s.destination}</p>
        </div>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-brand-700">
          {tt('Details')} <ChevronDown className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {open && <Segments s={s} />}
    </div>
  );
}

/** Every flight in one direction, with the connections between them. */
function Segments({ s }: { s: IntlSliceView }) {
  return (
        <ol className="mt-3 space-y-2">
          {s.segments.map((g, i) => (
            <li key={`${g.flightNumber}-${i}`}>
              <div className="rounded-xl bg-cloud p-3 text-sm ring-1 ring-line">
                <p className="font-bold text-ink">
                  {g.departureTime} {g.origin} → {g.arrivalTime} {g.destination}
                  {dayShift(g.departureDate, g.arrivalDate) > 0 && <span className="ml-1 text-xs text-rhodo-600">{tx('(arrives {0})', fmtDate(g.arrivalDate))}</span>}
                </p>
                <p className="text-ink-soft">
                  {tx('{0} · {1} to {2}', fmtDate(g.departureDate, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), g.originName ?? g.origin, g.destinationName ?? g.destination)}
                </p>
                <p className="text-xs text-ink-faint">
                  {g.marketingCarrierName} {g.flightNumber} · {formatDuration(g.durationMinutes)} · {CABIN_LABELS[g.cabin]}
                  {g.aircraft ? tt(' · {0}', g.aircraft) : ''}
                  {g.operatingCarrierName ? tt(' · Operated by {0}', g.operatingCarrierName) : ''}
                </p>
              </div>
              {s.layovers[i] && (
                <p className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-marigold-700">
                  <Clock className="h-3.5 w-3.5" aria-hidden /> {tx('{0} connection in {1}{2}', formatDuration(s.layovers[i].minutes), s.layovers[i].airport, s.layovers[i].changeOfAirport ? tt(' — change of airport') : '')}
                </p>
              )}
            </li>
          ))}
        </ol>
  );
}

/** Baggage and the fare rules in plain words. */
export function FareRules({ baggage, conditions, className, level = 3 }: { baggage: IntlOfferView['baggage']; conditions: IntlOfferView['conditions']; className?: string; level?: 3 | 4 }) {
  const H = level === 3 ? 'h3' : 'h4';
  return (
    <div className={cx('grid gap-3 text-sm sm:grid-cols-2', className)}>
      <div>
        <H className="mb-1 flex items-center gap-1.5 font-bold text-ink">
          <Luggage className="h-4 w-4 text-brand-600" aria-hidden /> {tt('Baggage per traveller')}
        </H>
        <p className="text-ink-soft">{tx('Cabin: {0}', baggage.cabin ?? tt('not included'))}</p>
        <p className="text-ink-soft">{tx('Checked: {0}', baggage.checked ?? tt('not included'))}</p>
      </div>
      <div>
        <H className="mb-1 flex items-center gap-1.5 font-bold text-ink">
          <ShieldCheck className="h-4 w-4 text-brand-600" aria-hidden /> {tt('Fare rules')}
        </H>
        <ul className="space-y-1 text-ink-soft">
          {conditions.summary.map((l) => (
            <li key={l} className="flex gap-1.5">
              {!/Non-refundable|No changes|not refunded/.test(l) ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rhodo-600" />}
              <span>{l}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** One direction on a result card, laid out like a domestic flight. */
function SliceRow({ s, label }: { s: IntlSliceView; label?: string }) {
  const first = s.segments[0];
  const last = s.segments[s.segments.length - 1];
  const shift = dayShift(first.departureDate, last.arrivalDate);
  return (
    <div>
      {label && <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-ink-faint">{label}</p>}
      <div className="flex items-center gap-3 sm:gap-5">
        <div>
          <p className="text-[26px] font-extrabold leading-none tabular text-ink sm:text-3xl">{first.departureTime}</p>
          <p className="mt-1 text-sm font-bold text-ink-soft">{s.origin}</p>
        </div>
        <div className="flex min-w-16 flex-1 flex-col items-center">
          <span className="text-xs font-semibold text-ink-soft">{formatDuration(s.durationMinutes)}</span>
          <div className="relative my-1.5 flex w-full items-center">
            <span className="h-2 w-2 rounded-full border-2 border-brand-500 bg-white" />
            <span className="h-px flex-1 bg-gradient-to-r from-brand-300 via-line-strong to-brand-300" />
            <Plane className="mx-1 h-4 w-4 rotate-45 text-brand-600" aria-hidden />
            <span className="h-px flex-1 bg-gradient-to-r from-brand-300 via-line-strong to-brand-300" />
            <span className="h-2 w-2 rounded-full bg-brand-500" />
          </div>
          <span className={cx('text-center text-xs', s.stops ? 'font-semibold text-marigold-700' : 'text-emerald-700')}>
            {s.stops ? stopsLabel(s.stops) : tt('Non-stop')}
            {s.stops ? tt(' · {0}', s.layovers.map((l) => l.airport).join(', ')) : ''}
          </span>
        </div>
        <div className="text-right">
          <p className="text-[26px] font-extrabold leading-none tabular text-ink sm:text-3xl">
            {last.arrivalTime}
            {shift > 0 && <sup className="ml-0.5 text-xs font-bold text-rhodo-600">+{shift}</sup>}
          </p>
          <p className="mt-1 text-sm font-bold text-ink-soft">{s.destination}</p>
        </div>
      </div>
    </div>
  );
}

function OfferCard({ o, onChoose }: { o: IntlOfferView; onChoose: () => void }) {
  const [open, setOpen] = useState(false);
  const pax = o.breakdown.reduce((n, b) => n + b.count, 0);
  const { base, taxes } = fareSplit(o.breakdown, o.price);
  const round = o.slices.length > 1;
  const label = (i: number) => (i === 0 ? tt('Depart') : tt('Return'));
  const fewSeats = o.seatsLeft !== null && o.seatsLeft <= 4;
  return (
    <article className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-white transition-all hover:border-brand-200 hover:shadow-[var(--shadow-lift)]">
      <div className="grid gap-4 p-4 sm:grid-cols-[1fr_auto] sm:gap-6 sm:p-5">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <AirlineMonogram code={o.validatingCarrier} />
            <div className="mr-auto min-w-0">
              <p className="font-bold text-ink">{o.validatingCarrierName}</p>
              <p className="truncate text-xs text-ink-faint">{o.slices.flatMap((s) => s.segments.map((g) => g.flightNumber)).join(' · ')}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="info">{o.fareBrand}</Badge>
              {o.testInventory && <Badge tone="warning">{tt('Test')}</Badge>}
              {o.conditions.refundable ? (
                <Badge tone="success">
                  <ShieldCheck className="h-3 w-3" /> {tt('Refundable')}
                </Badge>
              ) : (
                <Badge tone="neutral">
                  <ShieldX className="h-3 w-3" /> {tt('Non-refundable')}
                </Badge>
              )}
            </div>
          </div>
          <div className="space-y-4">
            {o.slices.map((s, i) => (
              <SliceRow key={i} s={s} label={round ? label(i) : undefined} />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-faint">
            {o.baggage.checked && (
              <span className="flex items-center gap-1">
                <Luggage className="h-3.5 w-3.5" /> {tx('{0} checked', o.baggage.checked)}
              </span>
            )}
            {o.seatsLeft !== null && (
              <span className={cx('flex items-center gap-1', fewSeats && 'font-bold text-rhodo-600')}>
                <Armchair className="h-3.5 w-3.5" /> {fewSeats ? tt('Only {0} seats left', o.seatsLeft) : tt('{0} seats available', o.seatsLeft)}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-line pt-4 sm:min-w-48 sm:flex-col sm:items-end sm:justify-center sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
          <div className="sm:text-right">
            {pax > 1 && <p className="text-xs text-ink-faint">{tx('{0} / adult', npr(o.pricePerAdult))}</p>}
            <p className="text-2xl font-extrabold tabular text-brand-800">{npr(o.price)}</p>
            <Approx npr={o.price} />
            <p className="text-[11px] text-ink-faint">{tx('{0}incl. {1} taxes', pax > 1 ? tt('Total for {0} · ', pax) : '', npr(taxes))}</p>
          </div>
          <Button variant="accent" onClick={onChoose} className="min-w-28">
            {tt('Select')}
          </Button>
        </div>
      </div>

      <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open} className="flex w-full items-center justify-between border-t border-line bg-cloud px-5 py-2.5 text-left text-sm font-semibold text-brand-700 hover:bg-brand-50/50">
        <span>{tx('Fare details {0}', <span className="font-normal text-ink-faint">{tx('· Base {0} + taxes & charges {1}', npr(base), npr(taxes))}</span>)}</span>
        <ChevronDown className={cx('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="animate-fade-in space-y-5 border-t border-line p-5">
          {o.slices.map((s, i) => (
            <div key={i}>
              <h3 className="text-sm font-bold text-ink">{round ? label(i) : tt('Flights')}</h3>
              <Segments s={s} />
            </div>
          ))}
          <div className="grid gap-6 sm:grid-cols-2">
            <FareTable breakdown={o.breakdown} total={o.price} international />
            <FareRules baggage={o.baggage} conditions={o.conditions} className="content-start sm:grid-cols-1" />
          </div>
        </div>
      )}
    </article>
  );
}

type Sort = 'price' | 'duration' | 'departure';

interface Filters {
  slots: Slot[];
  directOnly: boolean;
  refundableOnly: boolean;
  airlines: string[];
  maxPrice: number | null;
}
const NO_FILTERS: Filters = { slots: [], directOnly: false, refundableOnly: false, airlines: [], maxPrice: null };

const departureOf = (o: IntlOfferView) => o.slices[0].segments[0];
const inSlot = (o: IntlOfferView, key: Slot) => SLOTS.find((x) => x.key === key)!.test(toMin(departureOf(o).departureTime));
const durationOf = (o: IntlOfferView) => o.slices.reduce((n, s) => n + s.durationMinutes, 0);

function applyFilters(offers: IntlOfferView[], f: Filters, sort: Sort) {
  const dep = (o: IntlOfferView) => `${departureOf(o).departureDate} ${departureOf(o).departureTime}`;
  return offers
    .filter((o) => !f.slots.length || f.slots.some((s) => inSlot(o, s)))
    .filter((o) => !f.directOnly || o.slices.every((s) => s.stops === 0))
    .filter((o) => !f.refundableOnly || o.conditions.refundable)
    .filter((o) => !f.airlines.length || f.airlines.includes(o.validatingCarrierName))
    .filter((o) => f.maxPrice === null || o.price <= f.maxPrice)
    .sort((a, b) => (sort === 'price' ? a.price - b.price : sort === 'duration' ? durationOf(a) - durationOf(b) || a.price - b.price : dep(a).localeCompare(dep(b)) || a.price - b.price));
}

function FilterPanel({ offers, f, setF }: { offers: IntlOfferView[]; f: Filters; setF: (f: Filters) => void }) {
  const airlines = [...new Set(offers.map((o) => o.validatingCarrierName))];
  const prices = offers.map((o) => o.price);
  const min = prices.length ? Math.min(...prices) : 0;
  const max = prices.length ? Math.max(...prices) : 0;
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <div className="space-y-6">
      <FilterGroup title={tt('Departure time')}>
        <div className="grid grid-cols-2 gap-2">
          {SLOTS.map(({ key, label, range, Icon }) => {
            const on = f.slots.includes(key);
            return (
              <button key={key} type="button" aria-pressed={on} disabled={!offers.some((o) => inSlot(o, key))} onClick={() => setF({ ...f, slots: toggle(f.slots, key) })} className={cx('rounded-xl p-2.5 text-left ring-1 transition-colors disabled:opacity-40', on ? 'bg-brand-50 ring-brand-500' : 'ring-line hover:ring-brand-300')}>
                <Icon className={cx('h-4 w-4', on ? 'text-brand-700' : 'text-ink-faint')} />
                <span className="mt-1 block text-sm font-bold text-ink">{label}</span>
                <span className="block text-[11px] text-ink-faint">{range}</span>
              </button>
            );
          })}
        </div>
      </FilterGroup>
      {max > min && (
        <FilterGroup title={tt('Maximum price')}>
          <input type="range" min={min} max={max} step="any" value={f.maxPrice ?? max} onChange={(e) => setF({ ...f, maxPrice: Number(e.target.value) >= max ? null : Number(e.target.value) })} className="w-full accent-brand-700" aria-label={tt('Maximum total price')} />
          <div className="mt-1 flex justify-between text-xs text-ink-faint">
            <span>{npr(min)}</span>
            <span className="font-bold text-ink">{npr(f.maxPrice ?? max)}</span>
          </div>
        </FilterGroup>
      )}
      <FilterGroup title={tt('Stops')}>
        <Checkbox checked={f.directOnly} onChange={(v) => setF({ ...f, directOnly: v })}>
          {tt('Direct only')}
        </Checkbox>
      </FilterGroup>
      <FilterGroup title={tt('Fare type')}>
        <Checkbox checked={f.refundableOnly} onChange={(v) => setF({ ...f, refundableOnly: v })}>
          {tt('Refundable fares only')}
        </Checkbox>
      </FilterGroup>
      <FilterGroup title={tt('Airlines')}>
        {airlines.map((a) => (
          <label key={a} className="flex cursor-pointer items-center justify-between rounded-xl px-1 py-1.5 text-sm font-semibold text-ink">
            <span>
              {a} <span className="font-normal text-ink-faint">({offers.filter((o) => o.validatingCarrierName === a).length})</span>
            </span>
            <input type="checkbox" checked={!f.airlines.length || f.airlines.includes(a)} onChange={() => setF({ ...f, airlines: f.airlines.length ? toggle(f.airlines, a) : airlines.filter((x) => x !== a) })} className="h-5 w-5 accent-brand-700" />
          </label>
        ))}
      </FilterGroup>
    </div>
  );
}

/** /international?from=KTM&to=DXB&depart=…: compare offers. */
export function IntlResultsPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const query = useMemo(() => intlQueryFrom(params), [params]);
  const { available } = useIntlAvailability();
  const { meta } = useApp();
  const [data, setData] = useState<IntlSearchResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [sort, setSort] = useState<Sort>('price');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [editing, setEditing] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  useSeo({ title: query ? tt('Flights {0} to {1}', query.origin, query.destination) : tt('International flights'), index: !query });

  useEffect(() => {
    if (!query) return;
    let live = true;
    setData(null);
    setError(null);
    setFilters(NO_FILTERS);
    setEditing(false);
    api
      .intlSearch(query)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong')));
    return () => {
      live = false;
    };
  }, [query]);

  const offers = data?.offers ?? [];
  const list = useMemo(() => applyFilters(data?.offers ?? [], filters, sort), [data, filters, sort]);
  const activeFilters = filters.slots.length + (filters.directOnly ? 1 : 0) + (filters.refundableOnly ? 1 : 0) + (filters.airlines.length ? 1 : 0) + (filters.maxPrice !== null ? 1 : 0);

  if (meta && !available) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="info" title={tt('International flights aren’t available right now')}>
          {tt('Please check back soon.')}
        </Alert>
      </div>
    );
  }

  if (!query) {
    return (
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-10">
        <h1 className="mb-5 text-2xl font-extrabold tracking-tight text-ink">{tt('International flights')}</h1>
        <IntlSearchForm />
      </div>
    );
  }

  const travellers = query.adults + query.children;
  const cheapest = offers.length ? Math.min(...offers.map((o) => o.price)) : null;
  const first = offers[0]?.slices[0];
  const place = (code: string, found?: string | null) => found ?? code;
  const changeDate = (d: string) => navigate(`/international?${intlQueryString({ ...query, departureDate: d, returnDate: query.returnDate && query.returnDate < d ? d : query.returnDate })}`);

  return (
    <div className="pb-16">
      <div className="border-b border-line bg-white">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 sm:flex">
                <PlaneTakeoff className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h1 className="flex flex-wrap items-center gap-x-2 text-lg font-extrabold text-ink sm:text-xl">
                  {place(query.origin, first?.segments[0].originName)} <ArrowRight className="h-4 w-4 text-ink-faint" aria-label="to" /> {place(query.destination, first?.segments[first.segments.length - 1].destinationName)}
                  {query.returnDate && <span className="rounded-full bg-mist px-2 py-0.5 text-xs font-bold text-ink-soft">{tt('Round trip')}</span>}
                </h1>
                <p className="text-sm text-ink-soft">
                  {tx('{0}{1} · {2} traveller{3} · {4}', fmtDate(query.departureDate), query.returnDate ? tt(' – {0}', fmtDate(query.returnDate)) : tt(' · one way'), travellers, travellers > 1 ? 's' : '', CABIN_LABELS[query.cabin])}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <Stepper current={0} className="hidden md:block" />
              <Button variant="secondary" size="sm" onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
                {editing ? <X className="h-4 w-4" /> : <Pencil className="h-4 w-4" />} {editing ? tt('Close') : tt('Modify')}
              </Button>
            </div>
          </div>
          {editing && (
            <div className="mt-4 animate-fade-in rounded-[28px] bg-mist p-1">
              <IntlSearchForm initial={query} compact />
            </div>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <DateStrip date={query.departureDate} onPick={changeDate} min={nepalToday()} />
        {offers.some((o) => o.testInventory) && <IntlTestNote className="mt-4" />}
        {data && data.providerErrors.length > 0 && (
          <Alert tone="warning" className="mt-4" title={tt('Some results may be missing')}>
            {tt('One of our suppliers didn’t answer. The flights below are still bookable.')}
          </Alert>
        )}

        <div className="mt-6 grid gap-6 lg:grid-cols-[280px_1fr]">
          <aside className="hidden lg:block">
            <Card className="sticky top-24 p-5">
              <div className="mb-5 flex items-center justify-between">
                <p className="font-bold text-ink">{tt('Filters')}</p>
                {activeFilters > 0 && (
                  <button onClick={() => setFilters(NO_FILTERS)} className="text-xs font-bold text-brand-700">
                    {tt('Reset')}
                  </button>
                )}
              </div>
              {!data && !error ? <Skeleton className="h-64" /> : <FilterPanel offers={offers} f={filters} setF={setFilters} />}
            </Card>
          </aside>

          <section aria-label={tt('Available flights')} className="min-w-0">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink-soft" aria-live="polite">
                {data ? tx('{0} of {1} flights{2}', <b className="text-ink">{list.length}</b>, offers.length, cheapest !== null && <> {tx('· from {0}', <b className="text-ink">{npr(cheapest)}</b>)}</>) : error ? null : tt('Searching flights')}
              </p>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" className="lg:hidden" onClick={() => setFiltersOpen(true)}>
                  <SlidersHorizontal className="h-4 w-4" /> {tx('Filters{0}', activeFilters ? tt(' ({0})', activeFilters) : '')}
                </Button>
                <Segmented size="sm" label={tt('Sort flights')} value={sort} onChange={setSort} options={[{ value: 'price', label: tt('Cheapest') }, { value: 'departure', label: tt('Earliest') }, { value: 'duration', label: tt('Fastest') }]} />
              </div>
            </div>

            {error ? (
              <Alert tone="error" title={error.code === 'PRODUCT_UNAVAILABLE' ? tt('International flights aren’t available right now') : tt('We couldn’t search these flights')}>
                {error.message}
              </Alert>
            ) : !data ? (
              <div className="space-y-3" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-40 rounded-3xl" />
                ))}
              </div>
            ) : !offers.length ? (
              <EmptyState icon={<SearchX className="h-6 w-6" />} title={tt('No flights for this search')}>
                {tt('Try other dates or a nearby airport.')}
              </EmptyState>
            ) : !list.length ? (
              <EmptyState icon={<SlidersHorizontal className="h-6 w-6" />} title={tt('No flights match your filters')} action={<Button variant="secondary" onClick={() => setFilters(NO_FILTERS)}>{tt('Clear filters')}</Button>} />
            ) : (
              <div className="space-y-3">
                {list.map((o) => (
                  <OfferCard key={o.offerId} o={o} onChoose={() => navigate(`/international/checkout?${new URLSearchParams({ offer: o.offerId, back: intlQueryString(query) })}`)} />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <Modal open={filtersOpen} onClose={() => setFiltersOpen(false)} title={tt('Filters')} footer={<div className="flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setFilters(NO_FILTERS)}>{tt('Reset')}</Button><Button className="flex-1" onClick={() => setFiltersOpen(false)}>{tx('Show {0} flights', list.length)}</Button></div>}>
        <FilterPanel offers={offers} f={filters} setF={setFilters} />
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------- checkout

const TITLES = { ADULT: ['Mr', 'Mrs', 'Ms', 'Miss'], CHILD: ['Mstr', 'Miss'] } as const;
const blank = (paxType: 'ADULT' | 'CHILD'): IntlPassengerInput => ({
  paxType,
  title: paxType === 'ADULT' ? 'Mr' : 'Mstr',
  firstName: '',
  lastName: '',
  gender: 'MALE',
  nationality: 'NP',
  dateOfBirth: '',
  document: { type: 'PASSPORT', number: '', country: 'NP', expiry: '' },
});
const NAME = /^[A-Za-z][A-Za-z .'-]*$/;

/** /international/checkout?offer=…: price check, travellers with passports, contact, promo code, then hold and pay. */
export function IntlCheckoutPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const offerId = params.get('offer');
  const back = params.get('back');
  const { user } = useApp();
  const [check, setCheck] = useState<{ offer: IntlOfferView; priceChanged: boolean; previousPrice: number } | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [pax, setPax] = useState<IntlPassengerInput[]>([]);
  const [contact, setContact] = useState({ name: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '' });
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  useSeo({ title: tt('Travellers and passports'), index: false });

  useEffect(() => {
    if (!offerId) return;
    api
      .intlPrice(offerId)
      .then((r) => {
        setCheck(r);
        const count = (t: 'ADULT' | 'CHILD') => r.offer.breakdown.find((b) => b.paxType === t)?.count ?? 0;
        setPax([...Array.from({ length: count('ADULT') }, () => blank('ADULT')), ...Array.from({ length: count('CHILD') }, () => blank('CHILD'))]);
      })
      .catch((e) => setLoadError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong')));
  }, [offerId]);
  useEffect(() => {
    if (user) setContact((c) => ({ name: c.name || user.fullName, email: c.email || user.email, phone: c.phone || (user.phone ?? '') }));
  }, [user]);

  if (!offerId) return <Navigate to="/international" replace />;
  const backTo = `/international${back ? `?${back}` : ''}`;
  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('This flight is no longer available')} action={<Link to={backTo} className="font-semibold underline">{tt('Search again')}</Link>}>
          {loadError.message}
        </Alert>
      </div>
    );
  }
  if (!check) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6" aria-busy="true">
        <p className="mb-3 text-sm text-ink-soft">{tt('Checking the fare with the airline…')}</p>
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  }
  const o = check.offer;
  const payable = coupon ? coupon.priceAfter : o.price;
  const update = (i: number, p: Partial<IntlPassengerInput>) => {
    setPax((list) => list.map((x, j) => (j === i ? { ...x, ...p } : x)));
    setErrors({});
  };
  const lastDate = (() => {
    const s = o.slices[o.slices.length - 1];
    return s.segments[s.segments.length - 1].arrivalDate;
  })();

  const validate = () => {
    const e: Record<string, string> = {};
    pax.forEach((p, i) => {
      const k = (f: string) => `p${i}.${f}`;
      if (!NAME.test(p.firstName.trim())) e[k('firstName')] = 'As in the passport, English letters only';
      if (!NAME.test(p.lastName.trim())) e[k('lastName')] = 'As in the passport, English letters only';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dateOfBirth)) e[k('dob')] = 'Enter the date of birth';
      if (!/^[A-Za-z0-9]{5,20}$/.test(p.document.number.replace(/\s/g, ''))) e[k('passport')] = 'Letters and digits as printed';
      if (!/^[A-Za-z]{2}$/.test(p.document.country.trim())) e[k('country')] = '2-letter code, e.g. NP';
      if (!/^[A-Za-z]{2}$/.test(p.nationality.trim())) e[k('nationality')] = '2-letter code, e.g. NP';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.document.expiry)) e[k('expiry')] = 'Enter the expiry date';
      else if (p.document.expiry <= lastDate) e[k('expiry')] = 'The passport expires before the trip ends';
    });
    if (contact.name.trim().length < 2) e['c.name'] = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) e['c.email'] = 'Enter a valid email: the e-ticket is sent here';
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
      const passengers = pax.map((p) => ({ ...p, firstName: p.firstName.trim(), lastName: p.lastName.trim(), nationality: p.nationality.trim().toUpperCase(), document: { ...p.document, number: p.document.number.replace(/\s/g, '').toUpperCase(), country: p.document.country.trim().toUpperCase() } }));
      const res = await api.createIntlBooking({ offerId: o.offerId, passengers, contact: { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() }, ...(coupon ? { couponCode: coupon.code } : {}) }, key);
      navigate(`/booking/${res.booking.reference}`, { replace: true, state: { reservationError: res.reservationError } });
    } catch (e) {
      setKey(newIdempotencyKey());
      const err = e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong. Please try again.');
      // The server names the traveller field that failed.
      const issues = (err.details as { issues?: { path: string; message: string }[] } | undefined)?.issues;
      if (issues?.length) {
        const map: Record<string, string> = {};
        for (const is of issues) {
          const m = /^passengers\.(\d+)\.(.+)$/.exec(is.path);
          if (m) map[`p${m[1]}.${{ 'document.expiry': 'expiry', 'document.number': 'passport', dateOfBirth: 'dob' }[m[2]] ?? m[2]}`] = is.message.replace(/^Traveller \d+: /, '');
        }
        setErrors(map);
      }
      setError(err);
      // Show the problem: the first field the server named, else the message at the top.
      setTimeout(() => {
        const field = document.querySelector<HTMLElement>('[aria-invalid="true"]');
        if (field) field.focus();
        else window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Other flights')}
      </Link>
      <h1 className="mb-4 text-2xl font-extrabold text-ink sm:text-3xl">{tt('Who’s travelling?')}</h1>
      {o.testInventory && <IntlTestNote className="mb-4" />}
      {check.priceChanged && (
        <Alert tone="warning" className="mb-4" title={tt('The airline changed the fare')}>
          {tx('It was {0} when you searched; it’s now {1}. Nothing has been charged.', npr(check.previousPrice), <b>{npr(o.price)}</b>)}
        </Alert>
      )}
      {error && (
        <Alert tone="error" className="mb-4" title={error.code === 'COUPON_NOT_VALID' ? tt('Your promo code can’t be used') : tt('Please check the details')}>
          {error.message}
        </Alert>
      )}
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-5">
          {pax.map((p, i) => {
            const k = (f: string) => `p${i}.${f}`;
            const inv = (f: string) => ({ invalid: !!errors[k(f)], 'aria-invalid': !!errors[k(f)] || undefined });
            return (
              <Card as="section" key={i} className="p-5 sm:p-6">
                <h2 className="mb-1 flex items-center gap-2 font-bold text-ink">
                  <UserRound className="h-5 w-5 text-brand-600" /> {tx('Traveller {0} · {1}', i + 1, p.paxType === 'ADULT' ? tt('Adult') : tt('Child (2–11)'))}
                </h2>
                <p className="mb-4 text-sm text-ink-soft">{tt('Exactly as in the passport. The airline checks names letter by letter.')}</p>
                <div className="grid gap-4 sm:grid-cols-[110px_1fr_1fr]">
                  <Field label={tt('Title')} htmlFor={k('title')}>
                    <Select id={k('title')} value={p.title} onChange={(e) => update(i, { title: e.target.value, gender: ['Mrs', 'Ms', 'Miss'].includes(e.target.value) ? 'FEMALE' : 'MALE' })}>
                      {TITLES[p.paxType].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={tt('Given names')} htmlFor={k('firstName')} error={errors[k('firstName')]}>
                    <Input id={k('firstName')} autoComplete={i === 0 ? 'given-name' : 'off'} value={p.firstName} {...inv('firstName')} onChange={(e) => update(i, { firstName: e.target.value })} />
                  </Field>
                  <Field label={tt('Surname')} htmlFor={k('lastName')} error={errors[k('lastName')]}>
                    <Input id={k('lastName')} autoComplete={i === 0 ? 'family-name' : 'off'} value={p.lastName} {...inv('lastName')} onChange={(e) => update(i, { lastName: e.target.value })} />
                  </Field>
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <Field label={tt('Gender')} htmlFor={k('gender')}>
                    <Select id={k('gender')} value={p.gender} onChange={(e) => update(i, { gender: e.target.value as 'MALE' | 'FEMALE' })}>
                      <option value="MALE">{tt('Male')}</option>
                      <option value="FEMALE">{tt('Female')}</option>
                    </Select>
                  </Field>
                  <Field label={tt('Date of birth')} htmlFor={k('dob')} error={errors[k('dob')]}>
                    <Input id={k('dob')} type="date" value={p.dateOfBirth} {...inv('dob')} onChange={(e) => update(i, { dateOfBirth: e.target.value })} />
                  </Field>
                  <Field label={tt('Nationality')} htmlFor={k('nationality')} error={errors[k('nationality')]} hint={tt('2-letter code')}>
                    <Input id={k('nationality')} maxLength={2} className="uppercase" value={p.nationality} {...inv('nationality')} onChange={(e) => update(i, { nationality: e.target.value })} />
                  </Field>
                </div>
                <div className="mt-4 grid gap-4 rounded-2xl bg-cloud p-4 ring-1 ring-line sm:grid-cols-3">
                  <Field label={tt('Passport number')} htmlFor={k('passport')} error={errors[k('passport')]}>
                    <Input id={k('passport')} autoComplete="off" className="uppercase" value={p.document.number} {...inv('passport')} onChange={(e) => update(i, { document: { ...p.document, number: e.target.value } })} />
                  </Field>
                  <Field label={tt('Issuing country')} htmlFor={k('country')} error={errors[k('country')]} hint={tt('2-letter code')}>
                    <Input id={k('country')} maxLength={2} className="uppercase" value={p.document.country} {...inv('country')} onChange={(e) => update(i, { document: { ...p.document, country: e.target.value } })} />
                  </Field>
                  <Field label={tt('Expiry date')} htmlFor={k('expiry')} error={errors[k('expiry')]} hint={tt('Valid 6 months after you return')}>
                    <Input id={k('expiry')} type="date" value={p.document.expiry} {...inv('expiry')} onChange={(e) => update(i, { document: { ...p.document, expiry: e.target.value } })} />
                  </Field>
                </div>
              </Card>
            );
          })}

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">{tt('Contact details')}</h2>
            <p className="mb-5 text-sm text-ink-soft">{tt('We send the e-ticket and any schedule change here.')}</p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={tt('Full name')} htmlFor="c-name" error={errors['c.name']}>
                <Input id="c-name" autoComplete="name" value={contact.name} invalid={!!errors['c.name']} aria-invalid={!!errors['c.name'] || undefined} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
              </Field>
              <Field label={tt('Email')} htmlFor="c-email" error={errors['c.email']}>
                <Input id="c-email" type="email" autoComplete="email" value={contact.email} invalid={!!errors['c.email']} aria-invalid={!!errors['c.email'] || undefined} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
              </Field>
              <Field label={tt('Mobile number')} htmlFor="c-phone" error={errors['c.phone']}>
                <PhoneInput id="c-phone" type="tel" inputMode="tel" autoComplete="tel" value={contact.phone} invalid={!!errors['c.phone']} aria-invalid={!!errors['c.phone'] || undefined} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </Field>
            </div>
          </Card>

          <Card className="space-y-4 p-5 sm:p-6">
            <Checkbox id="agree" checked={agree} onChange={(v) => (setAgree(v), setErrors({}))} invalid={!!errors.agree}>
              {tt('The names and passports match the travel documents. I’ve read the fare rules, and I’m responsible for visas, transit visas and entry rules for every country on this trip.')}
            </Checkbox>
            {errors.agree && <p className="text-sm font-medium text-rhodo-600">{errors.agree}</p>}
            <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-faint">{tx('Next: we check the fare once more and hold the seats, then you pay {0}.', npr(payable))}</p>
              <Button type="submit" variant="accent" size="lg" loading={submitting} className="w-full sm:w-auto">
                <Lock className="h-4 w-4" /> {submitting ? tt('Holding your seats…') : tt('Hold seats & pay')}
              </Button>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <p className="flex items-center gap-2 text-sm font-bold text-ink">
              <Plane className="h-4 w-4 text-brand-600" aria-hidden /> {o.validatingCarrierName} · {o.fareBrand}
            </p>
            <div className="mt-3 space-y-3">
              {o.slices.map((s, i) => (
                <div key={i} className="text-sm">
                  <p className="font-bold text-ink">
                    {i === 0 ? tt('Depart') : tt('Return')} · {s.origin} → {s.destination}
                  </p>
                  <p className="text-ink-soft">
                    {fmtDate(s.departureDate)} · {s.segments[0].departureTime} · {formatDuration(s.durationMinutes)} · {stopsLabel(s.stops)}
                  </p>
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm text-ink-soft">
              {o.breakdown.map((b) => (
                <div key={b.paxType} className="flex justify-between">
                  <span>
                    {b.paxType === 'ADULT' ? tt('Adult') : tt('Child')} × {b.count}
                  </span>
                  <span className="tabular">{npr(b.totalPerPax * b.count)}</span>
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
            <PromoCodeBox className="mt-4" trip={{ intl: { offerId: o.offerId } }} email={contact.email} applied={coupon} onChange={setCoupon} />
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-bold text-ink">{tt('Baggage and fare rules')}</h2>
            <FareRules baggage={o.baggage} conditions={o.conditions} className="sm:grid-cols-1" />
          </Card>
        </aside>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- booking page

/** The international itinerary on a booking: every flight, connections, travellers with masked passports, rules. */
export function IntlBookingPanel({ b, f }: { b: BookingSummary; f: IntlFlightDetails }) {
  return (
    <Card as="section" className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 font-bold text-ink">
          <Plane className="h-5 w-5 text-brand-600" /> {tt('Itinerary')}
        </h2>
        <p className="text-sm text-ink-soft">
          {f.validatingCarrierName} · {f.fareBrand} · {CABIN_LABELS[f.cabin]}
          {f.testInventory && <span className="ml-2 rounded-full bg-marigold-50 px-2.5 py-0.5 text-xs font-bold text-marigold-700 ring-1 ring-marigold-200">{tt('Test ticket · not valid for travel')}</span>}
        </p>
      </div>
      <div className="space-y-4">
        {f.slices.map((s, i) => (
          <div key={i} className="rounded-2xl bg-cloud p-4 ring-1 ring-line">
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">
              {i === 0 ? tt('Departure') : tt('Return')} · {fmtDate(s.departureDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </p>
            <SliceView s={s} open />
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-ink-faint">{tt('Times are local at each airport.')}</p>
      {f.voidUntil && b.status === 'TICKETED' && Date.parse(f.voidUntil) > Date.now() && (
        <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">
          {tx('Free cancellation of the fare until {0} (our service fee is not refunded).', new Date(f.voidUntil).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}
        </p>
      )}
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Travellers')}</h3>
      <ul className="divide-y divide-line">
        {b.passengers.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span className="flex items-center gap-2 font-semibold text-ink">
              <UserRound className="h-4 w-4 text-ink-faint" /> {p.title} {p.firstName} {p.lastName} <span className="font-normal text-ink-faint">· {p.paxType === 'ADULT' ? tt('Adult') : tt('Child')}</span>
            </span>
            <span className="flex flex-wrap items-center gap-3">
              {p.document && (
                <span className="text-xs text-ink-soft">
                  {tx('Passport {0} ••••{1}', p.document.country, p.document.last4)}
                </span>
              )}
              <span className={cx('font-mono text-xs', p.tickets.length ? 'text-emerald-700' : 'text-ink-faint')}>{p.tickets.length ? [...new Set(p.tickets.map((t) => t.ticketNumber ?? 'Issued'))].join(', ') : tt('Not ticketed yet')}</span>
            </span>
          </li>
        ))}
      </ul>
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Baggage and fare rules')}</h3>
      <FareRules baggage={f.baggage} conditions={f.conditions} level={4} />
    </Card>
  );
}

/** Where "search again" goes from an international booking. */
export function intlSearchAgain(f: IntlFlightDetails, b: BookingSummary): string {
  const q: IntlSearchRequest = { origin: f.slices[0].origin, destination: f.slices[0].destination, departureDate: f.slices[0].departureDate, returnDate: f.slices[1]?.departureDate ?? null, adults: b.passengers.filter((p) => p.paxType === 'ADULT').length || 1, children: b.passengers.filter((p) => p.paxType === 'CHILD').length, cabin: f.cabin };
  return `/international?${intlQueryString(q)}`;
}
