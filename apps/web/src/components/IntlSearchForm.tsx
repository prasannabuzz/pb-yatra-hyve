import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftRight, FlaskConical, Minus, Plane, PlaneLanding, PlaneTakeoff, Plus, Search } from 'lucide-react';
import { CABIN_CLASSES, CABIN_LABELS, INTL_MAX_DAYS_AHEAD, MAX_INTL_PASSENGERS, type Airport, type CabinClass, type IntlSearchRequest } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { addDays, nepalToday } from '../lib/format';
import { AirportPicker } from './SearchForm';
import { Button, Field, Input, Segmented, Select } from './ui';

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

function Counter({ label, hint, value, min, max, onChange }: { label: string; hint: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className="text-sm font-bold text-ink">{label}</p>
        <p className="text-xs text-ink-faint">{hint}</p>
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="secondary" aria-label={tt('One fewer {0}', label.toLowerCase())} disabled={value <= min} onClick={() => onChange(value - 1)}>
          <Minus className="h-3.5 w-3.5" />
        </Button>
        <output className="w-6 text-center font-bold tabular text-ink" aria-label={label}>
          {value}
        </output>
        <Button type="button" size="sm" variant="secondary" aria-label={tt('One more {0}', label.toLowerCase())} disabled={value >= max} onClick={() => onChange(value + 1)}>
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

/** International flight search (6.3): from Nepal or anywhere the supplier flies, one way or return. */
export function IntlSearchForm({ initial, compact = false }: { initial?: IntlSearchRequest | null; compact?: boolean }) {
  const navigate = useNavigate();
  const { airports, error: loadError } = useIntlPlaces();
  const today = nepalToday();
  const [q, setQ] = useState<IntlSearchRequest>(initial ?? { origin: 'KTM', destination: '', departureDate: addDays(today, 14), returnDate: null, adults: 1, children: 0, cabin: 'ECONOMY' });
  const [round, setRound] = useState(!!initial?.returnDate);
  const [error, setError] = useState<{ field: string; msg: string } | null>(null);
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
  return (
    <form onSubmit={submit} noValidate aria-label={tt('Search international flights')} className={cx('rounded-[28px] bg-white', compact ? 'p-3 sm:p-4' : 'p-4 shadow-[var(--shadow-float)] ring-1 ring-black/5 sm:p-6')}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented
          size="sm"
          label={tt('Trip type')}
          value={round ? 'rt' : 'ow'}
          onChange={(v) => {
            setRound(v === 'rt');
            if (v === 'rt' && !q.returnDate) set('returnDate', addDays(q.departureDate, 7));
          }}
          options={[
            { value: 'ow', label: tt('One way') },
            { value: 'rt', label: tt('Return') },
          ]}
        />
        <Select aria-label={tt('Cabin')} value={q.cabin} onChange={(e) => set('cabin', e.target.value as CabinClass)} className="h-9 w-auto py-1 text-sm">
          {CABIN_CLASSES.map((c) => (
            <option key={c} value={c}>
              {CABIN_LABELS[c]}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid gap-2.5 md:grid-cols-[1fr_auto_1fr]">
        <AirportPicker label={tt('From')} icon={<PlaneTakeoff className="h-3.5 w-3.5" />} value={q.origin} onChange={(c) => set('origin', c)} airports={airports} exclude={q.destination} invalid={!!errFor('origin')} kind="city" placeholder={tt('City or airport')} />
        <button type="button" aria-label={tt('Swap from and to')} onClick={() => setQ((x) => ({ ...x, origin: x.destination, destination: x.origin }))} className="mx-auto flex h-10 w-10 items-center justify-center self-center rounded-full bg-mist text-brand-700 ring-1 ring-line hover:bg-brand-50">
          <ArrowLeftRight className="h-4 w-4" />
        </button>
        <AirportPicker label={tt('To')} icon={<PlaneLanding className="h-3.5 w-3.5" />} value={q.destination} onChange={(c) => set('destination', c)} airports={airports} exclude={q.origin} invalid={!!errFor('destination')} kind="city" placeholder={tt('City or airport')} />
      </div>
      <div className={cx('mt-2.5 grid gap-2.5', round ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        <Field label={tt('Departure')} htmlFor="intl-depart" error={errFor('depart')}>
          <Input id="intl-depart" type="date" min={today} max={max} value={q.departureDate} invalid={!!errFor('depart')} onChange={(e) => set('departureDate', e.target.value)} />
        </Field>
        {round && (
          <Field label={tt('Return')} htmlFor="intl-return" error={errFor('return')}>
            <Input id="intl-return" type="date" min={q.departureDate} max={max} value={q.returnDate ?? ''} invalid={!!errFor('return')} onChange={(e) => set('returnDate', e.target.value)} />
          </Field>
        )}
        <details className="group relative rounded-2xl ring-1 ring-line-strong open:ring-brand-500">
          <summary className="flex min-h-[3.25rem] cursor-pointer list-none flex-col justify-center px-4 py-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Travellers')}</span>
            <span className="font-bold text-ink">
              {tx('{0} adult{1}{2}', q.adults, q.adults > 1 ? 's' : '', q.children ? tt(', {0} child{1}', q.children, q.children > 1 ? 'ren' : '') : '')}
            </span>
          </summary>
          <div className="absolute left-0 right-0 top-full z-30 mt-2 space-y-3 rounded-2xl bg-white p-4 shadow-[var(--shadow-float)] ring-1 ring-line">
            <Counter label={tt('Adults')} hint={tt('12 years and over')} value={q.adults} min={1} max={MAX_INTL_PASSENGERS - q.children} onChange={(n) => set('adults', n)} />
            <Counter label={tt('Children')} hint={tt('2–11 years')} value={q.children} min={0} max={Math.min(MAX_INTL_PASSENGERS - q.adults, q.adults * 2)} onChange={(n) => set('children', n)} />
            <p className="text-xs text-ink-faint">{tt('Travelling with a baby under 2? Please contact our support team to book.')}</p>
          </div>
        </details>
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
