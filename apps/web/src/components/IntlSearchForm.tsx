import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpDown, CalendarDays, FlaskConical, Info, Plane, PlaneLanding, PlaneTakeoff, Search, Users, X } from 'lucide-react';
import { CABIN_CLASSES, CABIN_LABELS, INTL_MAX_DAYS_AHEAD, MAX_INTL_PASSENGERS, type Airport, type CabinClass, type IntlSearchRequest } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { addDays, fmtDate, nepalToday } from '../lib/format';
import { DatePicker } from './DatePicker';
import { AirportPicker, Cell, Counter, PillSelect } from './SearchForm';
import { Button, Segmented } from './ui';

import { tt, tx } from '../lib/i18n';
let placesOnce: Promise<Airport[]> | null = null;
/** Airports the international supplier flies, fetched once per page load. */
export function useIntlPlaces() {
  const [airports, setAirports] = useState<Airport[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    placesOnce ??= api.intlPlaces().then((r) => r.airports);
    placesOnce.then(setAirports).catch((e) => {
      placesOnce = null;
      setError(e.message);
    });
  }, []);
  return { airports, error };
}

/** True when the consumer site sells international flights now (6.3). */
export function useIntlAvailability() {
  const { meta } = useApp();
  return { available: !!meta?.products?.find((p) => p.code === 'FLIGHT_INTERNATIONAL')?.available };
}

export function IntlTestNote({ className }: { className?: string }) {
  return (
    <p className={cx('flex items-start gap-2 rounded-2xl bg-marigold-50 px-4 py-3 text-sm text-marigold-700 ring-1 ring-marigold-200', className)} role="note">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        {tx('{0} These flights come from a test supplier with made-up airlines while we connect a real one. Booking works end to end, but the tickets can’t be used to travel.', <b>{tt('Test inventory.')}</b>)}
      </span>
    </p>
  );
}

/** URL query ↔ search. */
export function intlQueryString(q: IntlSearchRequest) {
  return new URLSearchParams({ from: q.origin, to: q.destination, depart: q.departureDate, ...(q.returnDate ? { return: q.returnDate } : {}), adults: String(q.adults), children: String(q.children), cabin: q.cabin }).toString();
}
export function intlQueryFrom(p: URLSearchParams): IntlSearchRequest | null {
  const origin = p.get('from');
  const destination = p.get('to');
  const departureDate = p.get('depart');
  if (!origin || !destination || !departureDate) return null;
  const cabin = (CABIN_CLASSES as readonly string[]).includes(p.get('cabin') ?? '') ? (p.get('cabin') as CabinClass) : 'ECONOMY';
  return { origin, destination, departureDate, returnDate: p.get('return') || null, adults: Math.max(1, Number(p.get('adults')) || 1), children: Math.max(0, Number(p.get('children')) || 0), cabin };
}

/** International flight search (6.3): from Nepal or anywhere the supplier flies, one way or return. */
export function IntlSearchForm({ initial, compact = false }: { initial?: IntlSearchRequest | null; compact?: boolean }) {
  const navigate = useNavigate();
  const { airports, error: loadError } = useIntlPlaces();
  const today = nepalToday();
  const [q, setQ] = useState<IntlSearchRequest>(initial ?? { origin: 'KTM', destination: '', departureDate: addDays(today, 14), returnDate: null, adults: 1, children: 0, cabin: 'ECONOMY' });
  const [round, setRound] = useState(!!initial?.returnDate);
  const [error, setError] = useState<{ field: string; msg: string } | null>(null);
  const [paxOpen, setPaxOpen] = useState(false);
  const [cal, setCal] = useState<null | 'start' | 'end'>(null);
  const [spin, setSpin] = useState(false);
  const paxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => !paxRef.current?.contains(e.target as Node) && setPaxOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  useEffect(() => {
    if (initial) {
      setQ(initial);
      setRound(!!initial.returnDate);
    }
  }, [initial]);
  const set = <K extends keyof IntlSearchRequest>(k: K, v: IntlSearchRequest[K]) => {
    setQ((x) => ({ ...x, [k]: v }));
    setError(null);
  };
  const country = (c: string) => airports.find((a) => a.code === c)?.country;
  const max = addDays(today, INTL_MAX_DAYS_AHEAD);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const fail = (field: string, msg: string) => setError({ field, msg });
    if (!q.origin) return fail('origin', 'Choose where you’re flying from.');
    if (!q.destination) return fail('destination', 'Choose where you’re flying to.');
    if (q.origin === q.destination) return fail('destination', 'Choose a different destination.');
    if (country(q.origin) === 'NP' && country(q.destination) === 'NP') return fail('destination', 'Both airports are in Nepal: use the Flights tab for domestic flights.');
    if (!q.departureDate || q.departureDate < today || q.departureDate > max) return fail('depart', `Choose a departure date in the next ${INTL_MAX_DAYS_AHEAD} days.`);
    if (round && (!q.returnDate || q.returnDate < q.departureDate)) return fail('return', 'Choose a return date on or after the departure.');
    if (q.children > q.adults * 2) return fail('pax', 'Each adult can travel with at most two children.');
    navigate(`/international?${intlQueryString({ ...q, returnDate: round ? q.returnDate : null })}`);
  };

  const errFor = (f: string) => (error?.field === f ? error.msg : null);
  const setTrip = (r: boolean) => {
    setRound(r);
    if (r && !q.returnDate) set('returnDate', addDays(q.departureDate, 7));
  };
  const total = q.adults + q.children;
  return (
    <form onSubmit={submit} noValidate aria-label={tt('Search international flights')} className={cx('rounded-[28px] bg-white', compact ? 'p-3 sm:p-4' : 'p-4 shadow-[var(--shadow-float)] ring-1 ring-black/5 sm:p-6')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 sm:mb-4">
        <Segmented
          label={tt('Trip type')}
          value={round ? 'rt' : 'ow'}
          onChange={(v) => setTrip(v === 'rt')}
          options={[
            { value: 'ow', label: tt('One way') },
            { value: 'rt', label: tt('Return') },
          ]}
        />
        <PillSelect label={tt('Cabin')} value={q.cabin} onChange={(v) => set('cabin', v)} options={CABIN_CLASSES.map((c) => ({ value: c, label: CABIN_LABELS[c] }))} />
      </div>

      <div className="grid gap-2.5 lg:grid-cols-[1fr_1fr_1.3fr_0.95fr]">
        {/* From / To with swap */}
        <div className="relative grid gap-2.5 sm:grid-cols-2 lg:col-span-2">
          <AirportPicker kind="intl" label={tt('From')} icon={<PlaneTakeoff className="h-3.5 w-3.5" />} value={q.origin} onChange={(c) => set('origin', c)} airports={airports} exclude={q.destination} invalid={!!errFor('origin')} />
          <AirportPicker kind="intl" label={tt('To')} icon={<PlaneLanding className="h-3.5 w-3.5" />} value={q.destination} onChange={(c) => set('destination', c)} airports={airports} exclude={q.origin} invalid={!!errFor('destination')} />
          <button
            type="button"
            onClick={() => {
              setSpin((x) => !x);
              setQ((x) => ({ ...x, origin: x.destination, destination: x.origin }));
            }}
            aria-label={tt('Swap from and to')}
            className="absolute right-5 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white text-brand-700 shadow-md ring-1 ring-line-strong transition-colors hover:bg-brand-700 hover:text-white sm:left-1/2 sm:right-auto sm:-translate-x-1/2"
          >
            <ArrowUpDown className={cx('h-4 w-4 transition-transform duration-300 sm:-rotate-90', spin && 'rotate-180 sm:rotate-90')} />
          </button>
        </div>

        {/* Dates */}
        <div className="relative">
          <div className="grid h-full grid-cols-2 gap-2.5">
            <button type="button" onClick={() => setCal('start')} className="text-left" aria-haspopup="dialog" aria-expanded={cal === 'start'}>
              <Cell label={tt('Departure')} icon={<CalendarDays className="h-3.5 w-3.5" />} active={cal === 'start'} error={!!errFor('depart')} className="h-full">
                <span className="mt-0.5 block text-lg font-extrabold text-ink">{fmtDate(q.departureDate, { day: 'numeric', month: 'short' })}</span>
                <span className="block text-xs text-ink-faint">{fmtDate(q.departureDate, { weekday: 'long' })}</span>
              </Cell>
            </button>
            {round ? (
              <button type="button" onClick={() => setCal('end')} className="text-left" aria-haspopup="dialog" aria-expanded={cal === 'end'}>
                <Cell label={tt('Return')} icon={<CalendarDays className="h-3.5 w-3.5" />} active={cal === 'end'} error={!!errFor('return')} className="h-full">
                  <span className="mt-0.5 block text-lg font-extrabold text-ink">{q.returnDate ? fmtDate(q.returnDate, { day: 'numeric', month: 'short' }) : tt('Add date')}</span>
                  <span className="block text-xs text-ink-faint">{q.returnDate ? fmtDate(q.returnDate, { weekday: 'long' }) : ' '}</span>
                </Cell>
              </button>
            ) : (
              <button type="button" onClick={() => (setTrip(true), setCal('end'))} className="text-left">
                <Cell label={tt('Return')} icon={<CalendarDays className="h-3.5 w-3.5" />} className="h-full border-dashed">
                  <span className="mt-0.5 block text-base font-bold text-brand-700">{tt('+ Add return')}</span>
                  <span className="block text-xs text-ink-faint">{tt('Save time on the way back')}</span>
                </Cell>
              </button>
            )}
          </div>
          {round && cal === 'end' && q.returnDate && (
            <button type="button" onClick={() => (setRound(false), set('returnDate', null), setCal(null))} className="absolute right-2 top-2 z-10 rounded-full p-1 text-ink-faint hover:bg-mist" aria-label={tt('Remove return flight')}>
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <DatePicker
            open={cal !== null}
            onClose={() => setCal(null)}
            min={today}
            max={max}
            start={q.departureDate}
            end={round ? (q.returnDate ?? null) : null}
            range={round}
            picking={cal ?? 'start'}
            onChange={(start, end, done) => {
              setQ((x) => ({ ...x, departureDate: start, returnDate: round ? end : null }));
              setError(null);
              if (done) setCal(null);
            }}
            footer={
              <p className="flex items-center gap-1.5 text-xs text-ink-faint">
                <Info className="h-3.5 w-3.5" /> {tt('Dates are in Nepal time. Fares are confirmed live after you search.')}
              </p>
            }
          />
        </div>

        {/* Travellers */}
        <div ref={paxRef} className="relative">
          <button type="button" onClick={() => setPaxOpen((o) => !o)} aria-expanded={paxOpen} aria-haspopup="dialog" className="h-full w-full text-left">
            <Cell label={tt('Travellers')} icon={<Users className="h-3.5 w-3.5" />} active={paxOpen} error={!!errFor('pax')} className="h-full">
              <span className="mt-0.5 block text-lg font-extrabold text-ink">
                {total} {total === 1 ? tt('Traveller') : tt('Travellers')}
              </span>
              <span className="block truncate text-xs text-ink-faint">
                {tx('{0} adult{1}{2}', q.adults, q.adults > 1 ? 's' : '', q.children ? tt(', {0} child{1}', q.children, q.children > 1 ? 'ren' : '') : '')} · {CABIN_LABELS[q.cabin]}
              </span>
            </Cell>
          </button>
          {paxOpen && (
            <div role="dialog" aria-label={tt('Travellers')} className="absolute right-0 top-full z-30 mt-2 w-[min(340px,calc(100vw-2rem))] animate-slide-up divide-y divide-line rounded-3xl border border-line bg-white px-5 py-1 shadow-[var(--shadow-float)]">
              <Counter label={tt('Adults')} hint={tt('12 years and over')} value={q.adults} min={1} max={MAX_INTL_PASSENGERS - q.children} onChange={(n) => set('adults', n)} />
              <Counter label={tt('Children')} hint={tt('2–11 years')} value={q.children} min={0} max={Math.min(MAX_INTL_PASSENGERS - q.adults, q.adults * 2)} onChange={(n) => set('children', n)} />
              <p className="py-3 text-xs leading-relaxed text-ink-soft">{tt('Travelling with a baby under 2? Please contact our support team to book.')}</p>
              <div className="py-3">
                <Button type="button" size="sm" className="w-full" onClick={() => setPaxOpen(false)}>
                  {tt('Done')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      {(error || loadError) && (
        <p className="mt-3 text-sm font-semibold text-rhodo-600" role="alert">
          {error?.msg ?? loadError}
        </p>
      )}
      <div className="mt-4 flex flex-col-reverse items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <p className="flex items-center justify-center gap-1.5 text-xs text-ink-faint sm:justify-start">
          <Plane className="h-3.5 w-3.5" aria-hidden /> {tt('Passport needed for every traveller · Fare rules shown before you pay')}
        </p>
        <Button type="submit" variant="accent" size={compact ? 'md' : 'lg'} className="sm:min-w-56">
          <Search className="h-5 w-5" /> {tt('Search flights')}
        </Button>
      </div>
    </form>
  );
}
