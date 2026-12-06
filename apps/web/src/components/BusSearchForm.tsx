import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpDown, CalendarDays, FlaskConical, Info, MapPin, Navigation, Search } from 'lucide-react';
import type { Airport, BusCity } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { busQueryString, type BusQuery } from '../lib/bus-store';
import { addDays, fmtDate, nepalToday } from '../lib/format';
import { DatePicker } from './DatePicker';
import { AirportPicker, Cell } from './SearchForm';
import { Button } from './ui';

import { tt, tx } from '../lib/i18n';
let citiesOnce: Promise<BusCity[]> | null = null;
/** Bus cities, fetched once per page load. */
export function useBusCities() {
  const [cities, setCities] = useState<BusCity[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    citiesOnce ??= api.busCities().then((r) => r.cities);
    citiesOnce.then(setCities).catch((e) => {
      citiesOnce = null;
      setError(e.message);
    });
  }, []);
  return { cities, error };
}

/** True when some bus supplier is open; `test` when all open ones are test inventory. */
export function useBusAvailability() {
  const { meta } = useApp();
  const open = meta?.buses?.filter((b) => b.configured) ?? [];
  // Operations can switch buses off for the consumer site (6.1).
  const switchedOn = meta?.products?.find((p) => p.code === 'BUS')?.reasonCode !== 'SWITCHED_OFF';
  return { ready: meta !== null, available: open.length > 0 && switchedOn, test: open.length > 0 && open.every((b) => b.testInventory) };
}

export function TestInventoryNote({ className }: { className?: string }) {
  return (
    <p className={cx('flex items-start gap-2 rounded-2xl bg-marigold-50 px-4 py-3 text-sm text-marigold-700 ring-1 ring-marigold-200', className)} role="note">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        {tx('{0} These buses come from a test operator while we connect real bus companies. Bookings and tickets work end to end but are not valid for travel.', <b>{tt('Test inventory.')}</b>)}
      </span>
    </p>
  );
}

export function BusSearchForm({ initial, compact = false, onSubmitted }: { initial?: BusQuery | null; compact?: boolean; onSubmitted?: () => void }) {
  const navigate = useNavigate();
  const today = nepalToday();
  const { cities, error: citiesError } = useBusCities();
  const [q, setQ] = useState<BusQuery>(initial ?? { origin: 'KTM', destination: '', date: addDays(today, 1) });
  const [cal, setCal] = useState(false);
  const [spin, setSpin] = useState(false);
  const [error, setError] = useState<{ field: string; msg: string } | null>(null);
  // AirportPicker takes airport-shaped options; a bus city has no airport.
  const places: Airport[] = cities.map((c) => ({ code: c.code, name: c.name, city: 'Bus city', country: 'NP' }));

  useEffect(() => {
    if (initial) setQ(initial);
  }, [initial]);

  const set = <K extends keyof BusQuery>(k: K, v: BusQuery[K]) => {
    setQ((x) => ({ ...x, [k]: v }));
    setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!q.origin) return setError({ field: 'origin', msg: 'Choose where you are leaving from.' });
    if (!q.destination) return setError({ field: 'destination', msg: 'Choose where you are going.' });
    if (q.origin === q.destination) return setError({ field: 'destination', msg: 'Origin and destination must be different.' });
    if (q.date < today) return setError({ field: 'date', msg: 'Travel date can’t be in the past.' });
    setError(null);
    onSubmitted?.();
    navigate(`/bus?${busQueryString(q)}`);
  };

  return (
    <form onSubmit={submit} noValidate aria-label={tt('Search buses')} className={cx('rounded-[28px] bg-white', compact ? 'p-3 sm:p-4' : 'p-4 shadow-[var(--shadow-float)] ring-1 ring-black/5 sm:p-6')}>
      <div className={cx('grid gap-2.5', compact ? 'lg:grid-cols-[1fr_1fr_0.8fr_auto]' : 'lg:grid-cols-[1fr_1fr_0.8fr]')}>
        <div className="relative grid gap-2.5 sm:grid-cols-2 lg:col-span-2">
          <AirportPicker kind="city" label={tt('From')} icon={<Navigation className="h-3.5 w-3.5" />} value={q.origin} onChange={(c) => set('origin', c)} airports={places} exclude={q.destination} invalid={error?.field === 'origin'} />
          <AirportPicker kind="city" label={tt('To')} icon={<MapPin className="h-3.5 w-3.5" />} value={q.destination} onChange={(c) => set('destination', c)} airports={places} exclude={q.origin} invalid={error?.field === 'destination'} />
          <button
            type="button"
            onClick={() => {
              setSpin((s) => !s);
              setQ((x) => ({ ...x, origin: x.destination, destination: x.origin }));
            }}
            aria-label={tt('Swap origin and destination')}
            className="absolute right-5 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white text-brand-700 shadow-md ring-1 ring-line-strong transition-colors hover:bg-brand-700 hover:text-white sm:left-1/2 sm:right-auto sm:-translate-x-1/2"
          >
            <ArrowUpDown className={cx('h-4 w-4 transition-transform duration-300 sm:-rotate-90', spin && 'rotate-180 sm:rotate-90')} />
          </button>
        </div>
        <div className="relative">
          <button type="button" onClick={() => setCal(true)} className="w-full text-left" aria-haspopup="dialog" aria-expanded={cal}>
            <Cell label={tt('Travel date')} icon={<CalendarDays className="h-3.5 w-3.5" />} active={cal} error={error?.field === 'date'}>
              <span className="mt-0.5 block text-lg font-extrabold text-ink">{fmtDate(q.date, { day: 'numeric', month: 'short' })}</span>
              <span className="block text-xs text-ink-faint">{fmtDate(q.date, { weekday: 'long' })}</span>
            </Cell>
          </button>
          <DatePicker
            open={cal}
            onClose={() => setCal(false)}
            min={today}
            start={q.date}
            end={null}
            range={false}
            picking="start"
            align="right"
            onChange={(s, _e, done) => {
              set('date', s);
              if (done) setCal(false);
            }}
            footer={
              <p className="flex items-center gap-1.5 text-xs text-ink-faint">
                <Info className="h-3.5 w-3.5" /> {tt('Dates are in Nepal time.')}
              </p>
            }
          />
        </div>
        {compact && (
          <Button type="submit" variant="accent" className="h-auto min-h-14 px-6">
            <Search className="h-4 w-4" /> {tt('Update')}
          </Button>
        )}
      </div>
      {(error || citiesError) && (
        <p className="mt-3 text-sm font-semibold text-rhodo-600" role="alert">
          {error?.msg ?? citiesError}
        </p>
      )}
      {!compact && (
        <div className="mt-4 flex flex-col-reverse items-stretch justify-between gap-3 sm:mt-5 sm:flex-row sm:items-center">
          <p className="flex items-center justify-center gap-1.5 text-xs text-ink-faint sm:justify-start">
            <Info className="h-3.5 w-3.5" /> {tt('Pick your exact seat · Boarding and drop-off points of your choice')}
          </p>
          <Button type="submit" variant="accent" size="lg" className="sm:min-w-56">
            <Search className="h-5 w-5" /> {tt('Search buses')}
          </Button>
        </div>
      )}
    </form>
  );
}
