import { Approx } from '../components/Market';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Armchair, BedDouble, Bus, FlaskConical, Moon, Pencil, RefreshCw, SearchX, Snowflake, Sun, Sunrise, Sunset, Wifi } from 'lucide-react';
import type { BusSearchResponse, BusTrip } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { BusSearchForm, TestInventoryNote, useBusAvailability, useBusCities } from '../components/BusSearchForm';
import { Alert, Button, Card, EmptyState, Segmented, Skeleton, Stepper, BUS_BOOKING_STEPS } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { busQueryString, readBusQuery } from '../lib/bus-store';
import { addDays, fmtDate, fmtDuration, nepalToday, npr } from '../lib/format';

import { tt, tx } from '../lib/i18n';
type SortKey = 'time' | 'price' | 'duration';
type Slot = 'early' | 'morning' | 'afternoon' | 'night';
const SLOTS: { key: Slot; label: string; Icon: typeof Sun; test: (m: number) => boolean }[] = [
  { key: 'early', label: tt('Before 08:00'), Icon: Sunrise, test: (m) => m < 480 },
  { key: 'morning', label: '08:00–12:00', Icon: Sun, test: (m) => m >= 480 && m < 720 },
  { key: 'afternoon', label: '12:00–17:00', Icon: Sunset, test: (m) => m >= 720 && m < 1020 },
  { key: 'night', label: tt('After 17:00'), Icon: Moon, test: (m) => m >= 1020 },
];
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

interface Filters {
  slots: Slot[];
  ac: boolean | null;
  sleeper: boolean | null;
  operators: string[];
}
const NONE: Filters = { slots: [], ac: null, sleeper: null, operators: [] };

function Chip({ on, onClick, children, disabled }: { on: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} className={cx('inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold ring-1 transition-colors disabled:opacity-40', on ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-ink-soft ring-line-strong hover:ring-brand-300')}>
      {children}
    </button>
  );
}

const AMENITY_ICON: Record<string, typeof Wifi> = { 'Wi-Fi': Wifi, AC: Snowflake };

export function BusTripCard({ t, onSelect }: { t: BusTrip; onSelect: () => void }) {
  const nextDay = t.arrivalDate !== t.departureDate;
  const few = t.seatsAvailable !== null && t.seatsAvailable <= 5;
  return (
    <Card as="article" className="overflow-hidden p-0">
      <div className="grid gap-4 p-4 sm:grid-cols-[1.2fr_1.6fr_auto] sm:items-center sm:p-5">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-extrabold text-ink">
            {t.operatorName}
            {t.testInventory && (
              <span className="inline-flex items-center gap-1 rounded-md bg-marigold-100 px-1.5 py-0.5 text-[11px] font-bold text-marigold-700" title={tt('Test operator: not a real bus')}>
                <FlaskConical className="h-3 w-3" aria-hidden /> {tt('Test')}
              </span>
            )}
          </p>
          <p className="text-sm text-ink-soft">{t.busType}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md bg-mist px-1.5 py-0.5 text-[11px] font-semibold text-ink-soft">
              {t.sleeper ? <BedDouble className="h-3 w-3" aria-hidden /> : <Armchair className="h-3 w-3" aria-hidden />} {t.sleeper ? tt('Sleeper') : tt('Seater')}
            </span>
            {t.amenities.slice(0, 4).map((a) => {
              const I = AMENITY_ICON[a];
              return (
                <span key={a} className="inline-flex items-center gap-1 rounded-md bg-mist px-1.5 py-0.5 text-[11px] font-semibold text-ink-soft">
                  {I && <I className="h-3 w-3" aria-hidden />} {a}
                </span>
              );
            })}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-left">
            <p className="text-2xl font-extrabold tabular text-ink">{t.departureTime}</p>
            <p className="truncate text-xs text-ink-faint">{t.boardingPoints[0]?.name ?? t.originName}</p>
          </div>
          <div className="flex min-w-16 flex-1 flex-col items-center text-[11px] text-ink-faint">
            <span>{fmtDuration(t.durationMinutes) ?? ''}</span>
            <span className="relative my-1 block h-px w-full bg-line-strong">
              <Bus className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 bg-white px-0.5 text-brand-600" aria-hidden />
            </span>
            <span>{tx('{0} pickup · {1} drop', t.boardingPoints.length, t.droppingPoints.length)}</span>
          </div>
          <div className="text-right">
            <p className="text-2xl font-extrabold tabular text-ink">
              {t.arrivalTime}
              {nextDay && <sup className="ml-0.5 text-xs font-bold text-marigold-700">+1</sup>}
            </p>
            <p className="truncate text-xs text-ink-faint">{t.droppingPoints.at(-1)?.name ?? t.destinationName}</p>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-line pt-3 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
          <div className="sm:text-right">
            <p className="text-xs text-ink-faint">{tt('from')}</p>
            <p className="text-xl font-extrabold text-ink">{npr(t.fareFrom)}</p><Approx npr={t.fareFrom} />
            <p className={cx('text-xs font-semibold', few ? 'text-rhodo-600' : 'text-emerald-700')}>{t.seatsAvailable === 0 ? tt('Sold out') : t.seatsAvailable !== null ? tt('{0} seat{1} left', t.seatsAvailable, t.seatsAvailable === 1 ? '' : 's') : tt('Seats available')}</p>
          </div>
          <Button variant="accent" onClick={onSelect} disabled={t.seatsAvailable === 0} aria-label={tt('Select seats on {0} at {1}', t.operatorName, t.departureTime)}>
            {tt('Select seats')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function BusLanding() {
  const { available, ready, test } = useBusAvailability();
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <p className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-700">
        <Bus className="h-3.5 w-3.5" aria-hidden /> {tt('Buses across Nepal')}
      </p>
      <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">{tt('Book your bus seat')}</h1>
      <p className="mt-2 max-w-xl text-ink-soft">{tt('Compare operators, choose your exact seat and where you get on and off, and pay online.')}</p>
      {ready && !available ? (
        <Alert tone="info" title={tt('Bus booking isn’t available yet')} className="mt-6">
          {tx('We’re connecting bus operators. Flights can be booked now. {0}', <Link to="/" className="font-semibold underline">{tt('Search flights')}</Link>)}
        </Alert>
      ) : (
        <>
          {test && <TestInventoryNote className="mt-6" />}
          <div className="mt-6">
            <BusSearchForm />
          </div>
        </>
      )}
    </div>
  );
}

/** /bus: the search landing page, or results when the URL carries a search. */
export function BusResultsPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const q = useMemo(() => readBusQuery(params), [params]);
  const { cities } = useBusCities();
  const [res, setRes] = useState<BusSearchResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [sort, setSort] = useState<SortKey>('time');
  const [f, setF] = useState<Filters>(NONE);

  const run = useCallback(async () => {
    if (!q) return;
    setLoading(true);
    setError(null);
    setRes(null);
    setF(NONE);
    try {
      setRes(await api.busSearch(q));
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Search failed'));
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    void run();
  }, [run]);

  if (!q) return <BusLanding />;

  const cityName = (c: string) => cities.find((x) => x.code === c)?.name ?? c;
  const today = nepalToday();
  const shift = (n: number) => navigate(`/bus?${busQueryString({ ...q, date: addDays(q.date, n) })}`);
  const trips = res?.trips ?? [];
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const operators = [...new Set(trips.map((t) => t.operatorName))];
  const shown = trips
    .filter((t) => !f.slots.length || f.slots.some((s) => SLOTS.find((x) => x.key === s)!.test(toMin(t.departureTime))))
    .filter((t) => f.ac === null || t.ac === f.ac)
    .filter((t) => f.sleeper === null || t.sleeper === f.sleeper)
    .filter((t) => !f.operators.length || f.operators.includes(t.operatorName))
    .sort((a, b) => (sort === 'price' ? a.fareFrom - b.fareFrom : sort === 'duration' ? (a.durationMinutes ?? 9999) - (b.durationMinutes ?? 9999) : a.departureTime.localeCompare(b.departureTime)));
  const filtered = f !== NONE && (f.slots.length || f.ac !== null || f.sleeper !== null || f.operators.length);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <Stepper current={0} steps={BUS_BOOKING_STEPS} className="mb-5" />
      <Card className="mb-4 p-4">
        {editing ? (
          <BusSearchForm initial={q} compact onSubmitted={() => setEditing(false)} />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-2 text-xl font-extrabold text-ink">
                {cityName(q.origin)} <ArrowRight className="h-5 w-5 text-ink-faint" aria-label="to" /> {cityName(q.destination)}
              </h1>
              <p className="text-sm text-ink-soft">{tx('{0} · bus', fmtDate(q.date, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" disabled={q.date <= today} onClick={() => shift(-1)} aria-label={tt('Previous day')}>
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <Button variant="secondary" size="sm" onClick={() => shift(1)} aria-label={tt('Next day')}>
                <ArrowRight className="h-4 w-4" />
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                <Pencil className="h-4 w-4" /> {tt('Change')}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {trips.some((t) => t.testInventory) && <TestInventoryNote className="mb-4" />}

      {error ? (
        <Alert tone="error" title={error.code === 'PROVIDER_NOT_CONFIGURED' ? tt('Bus booking isn’t available') : tt('We couldn’t search buses')} action={<Button variant="secondary" size="sm" onClick={run}><RefreshCw className="h-4 w-4" /> {tt('Try again')}</Button>}>
          {error.message}
        </Alert>
      ) : loading || !res ? (
        <div className="space-y-3" aria-busy="true" aria-label={tt('Searching buses')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36 rounded-3xl" />
          ))}
        </div>
      ) : trips.length === 0 ? (
        <EmptyState icon={<SearchX className="h-6 w-6" />} title={tt('No buses on this date')} action={<Button variant="secondary" onClick={() => shift(1)}>{tt('Try the next day')}</Button>}>
          {tx('No operator runs {0} to {1} on {2}, or sales have closed.', cityName(q.origin), cityName(q.destination), fmtDate(q.date))}
        </EmptyState>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-soft">
              {tx('{0} of {1} bus{2}', <b className="text-ink">{shown.length}</b>, trips.length, trips.length === 1 ? '' : 'es')}
            </p>
            <Segmented label={tt('Sort by')} size="sm" value={sort} onChange={setSort} options={[{ value: 'time', label: tt('Departure') }, { value: 'price', label: tt('Price') }, { value: 'duration', label: tt('Fastest') }]} />
          </div>
          <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label={tt('Filters')}>
            {SLOTS.map(({ key, label, Icon }) => (
              <Chip key={key} on={f.slots.includes(key)} disabled={!trips.some((t) => SLOTS.find((x) => x.key === key)!.test(toMin(t.departureTime)))} onClick={() => setF({ ...f, slots: toggle(f.slots, key) })}>
                <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
              </Chip>
            ))}
            <Chip on={f.ac === true} onClick={() => setF({ ...f, ac: f.ac === true ? null : true })}>{tt('AC')}</Chip>
            <Chip on={f.ac === false} onClick={() => setF({ ...f, ac: f.ac === false ? null : false })}>{tt('Non-AC')}</Chip>
            <Chip on={f.sleeper === true} onClick={() => setF({ ...f, sleeper: f.sleeper === true ? null : true })}>{tt('Sleeper')}</Chip>
            <Chip on={f.sleeper === false} onClick={() => setF({ ...f, sleeper: f.sleeper === false ? null : false })}>{tt('Seater')}</Chip>
            {operators.length > 1 &&
              operators.map((o) => (
                <Chip key={o} on={f.operators.includes(o)} onClick={() => setF({ ...f, operators: toggle(f.operators, o) })}>
                  {o}
                </Chip>
              ))}
            {filtered ? (
              <button type="button" onClick={() => setF(NONE)} className="shrink-0 px-2 text-sm font-semibold text-brand-700 underline">
                {tt('Clear filters')}
              </button>
            ) : null}
          </div>
          {res.providerErrors.length > 0 && (
            <Alert tone="warning" className="mb-3">
              {tt('Some operators couldn’t be reached, so not every bus may be shown.')}
            </Alert>
          )}
          {shown.length === 0 ? (
            <EmptyState icon={<SearchX className="h-6 w-6" />} title={tt('No buses match these filters')} action={<Button variant="secondary" onClick={() => setF(NONE)}>{tt('Clear filters')}</Button>} />
          ) : (
            <ul className="space-y-3">
              {shown.map((t) => (
                <li key={t.tripId}>
                  <BusTripCard t={t} onSelect={() => navigate(`/bus/trip/${t.tripId}`)} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
