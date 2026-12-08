import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { BedDouble, CalendarDays, FlaskConical, MapPin, Plus, Search, Users, X } from 'lucide-react';
import { HOTEL_MAX_DAYS_AHEAD, HOTEL_MAX_NIGHTS, MAX_CHILD_AGE, MAX_HOTEL_ROOMS, MAX_ROOM_ADULTS, MAX_ROOM_CHILDREN, hotelNights, roomsLabel, type HotelDestination, type HotelRoomRequest, type HotelSearchRequest } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { addDays, nepalToday } from '../lib/format';
import { DatePicker } from './DatePicker';
import { DateCell, PanelCell, SearchSelect } from './SearchFields';
import { Counter, PillSelect } from './SearchForm';
import { Button } from './ui';

import { tt, tx } from '../lib/i18n';
let destinationsOnce: Promise<HotelDestination[]> | null = null;
/** Destinations the hotel suppliers cover, fetched once per page load. */
export function useHotelDestinations() {
  const [destinations, setDestinations] = useState<HotelDestination[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    destinationsOnce ??= api.hotelDestinations().then((r) => r.destinations);
    destinationsOnce.then(setDestinations).catch((e) => {
      destinationsOnce = null;
      setError(e.message);
    });
  }, []);
  return { destinations, error };
}

/** True when the consumer site sells hotels now (6.4). */
export function useHotelAvailability() {
  const { meta } = useApp();
  return { available: !!meta?.products?.find((p) => p.code === 'HOTEL')?.available };
}

export function HotelTestNote({ className }: { className?: string }) {
  return (
    <p className={cx('flex items-start gap-2 rounded-2xl bg-marigold-50 px-4 py-3 text-sm text-marigold-700 ring-1 ring-marigold-200', className)} role="note">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        {tx('{0} These hotels come from a test supplier while we connect a real one. Booking works end to end, but no room is reserved at a real hotel.', <b>{tt('Test inventory.')}</b>)}
      </span>
    </p>
  );
}

/** URL query ↔ search. Rooms are "2" (two adults) or "2-5-9" (two adults, children aged 5 and 9), comma-separated. */
export function hotelQueryString(q: HotelSearchRequest) {
  return new URLSearchParams({ dest: q.destination, in: q.checkIn, out: q.checkOut, rooms: q.rooms.map((r) => [r.adults, ...r.childAges].join('-')).join(',') }).toString();
}
export function hotelQueryFrom(p: URLSearchParams): HotelSearchRequest | null {
  const destination = p.get('dest');
  const checkIn = p.get('in');
  const checkOut = p.get('out');
  if (!destination || !checkIn || !checkOut) return null;
  const rooms = (p.get('rooms') || '2')
    .split(',')
    .slice(0, MAX_HOTEL_ROOMS)
    .map((r) => {
      const [a, ...kids] = r.split('-').map((n) => Number(n));
      return { adults: Math.min(MAX_ROOM_ADULTS, Math.max(1, a || 1)), childAges: kids.filter((k) => Number.isInteger(k) && k >= 0 && k <= MAX_CHILD_AGE).slice(0, MAX_ROOM_CHILDREN) };
    });
  return { destination, checkIn, checkOut, rooms };
}

/** Rooms and guests: adults per room, and each child's age (the hotel prices children by age). */
export function RoomsPicker({ rooms, onChange }: { rooms: HotelRoomRequest[]; onChange: (r: HotelRoomRequest[]) => void }) {
  const set = (i: number, r: Partial<HotelRoomRequest>) => onChange(rooms.map((x, j) => (j === i ? { ...x, ...r } : x)));
  return (
    <PanelCell label={tt('Rooms and guests')} icon={<Users className="h-3.5 w-3.5" />} value={roomsLabel(rooms)}>
        {rooms.map((r, i) => (
          <fieldset key={i} className="py-3">
            <legend className="flex w-full items-center justify-between text-xs font-bold uppercase tracking-wider text-ink-faint">
              {tx('Room {0}{1}', i + 1, rooms.length > 1 && (
                <button type="button" onClick={() => onChange(rooms.filter((_, j) => j !== i))} className="inline-flex items-center gap-1 text-xs font-semibold normal-case tracking-normal text-rhodo-600">
                  <X className="h-3.5 w-3.5" aria-hidden /> {tx('Remove room {0}', i + 1)}
                </button>
              ))}
            </legend>
            <Counter label={tt('Adults')} hint={tt('18 and over')} value={r.adults} min={1} max={MAX_ROOM_ADULTS} onChange={(n) => set(i, { adults: n })} />
            <Counter label={tt('Children')} hint={tt('0–17 years')} value={r.childAges.length} min={0} max={MAX_ROOM_CHILDREN} onChange={(n) => set(i, { childAges: n > r.childAges.length ? [...r.childAges, 8] : r.childAges.slice(0, n) })} />
            {r.childAges.length > 0 && (
              <div className="flex flex-col items-start gap-2 pb-2">
                {r.childAges.map((age, k) => (
                  <PillSelect
                    key={k}
                    label={tt('Child {0}', k + 1)}
                    ariaLabel={tt('Age of child {0}, room {1}', k + 1, i + 1)}
                    value={String(age)}
                    onChange={(v) => set(i, { childAges: r.childAges.map((a, m) => (m === k ? Number(v) : a)) })}
                    options={Array.from({ length: MAX_CHILD_AGE + 1 }, (_, n) => ({ value: String(n), label: n === 0 ? tt('Under 1') : tt('{0} yr{1}', n, n > 1 ? 's' : '') }))}
                  />
                ))}
              </div>
            )}
          </fieldset>
        ))}
        {rooms.length < MAX_HOTEL_ROOMS && (
          <div className="py-3">
            <Button type="button" size="sm" variant="secondary" onClick={() => onChange([...rooms, { adults: 2, childAges: [] }])}>
              <Plus className="h-3.5 w-3.5" /> {tt('Add a room')}
            </Button>
          </div>
        )}
        <p className="py-3 text-xs leading-relaxed text-ink-soft">{tt('Children’s ages on the check-in date. Guests 18 and over count as adults.')}</p>
    </PanelCell>
  );
}

/** Hotel search (6.4): destination, check-in and check-out, rooms and guests. */
export function HotelSearchForm({ initial, compact = false }: { initial?: HotelSearchRequest | null; compact?: boolean }) {
  const navigate = useNavigate();
  const { destinations, error: loadError } = useHotelDestinations();
  const today = nepalToday();
  const [q, setQ] = useState<HotelSearchRequest>(initial ?? { destination: '', checkIn: addDays(today, 14), checkOut: addDays(today, 16), rooms: [{ adults: 2, childAges: [] }] });
  const [error, setError] = useState<{ field: string; msg: string } | null>(null);
  const [cal, setCal] = useState<null | 'start' | 'end'>(null);
  useEffect(() => {
    if (initial) setQ(initial);
  }, [initial]);
  const set = <K extends keyof HotelSearchRequest>(k: K, v: HotelSearchRequest[K]) => {
    setQ((x) => ({ ...x, [k]: v }));
    setError(null);
  };
  const groups = useMemo(() => {
    const m = new Map<string, HotelDestination[]>();
    for (const d of destinations) m.set(d.countryName, [...(m.get(d.countryName) ?? []), d]);
    // Nepal first, then by country name.
    return [...m.entries()].sort(([a, x], [b, y]) => Number(y[0].country === 'NP') - Number(x[0].country === 'NP') || a.localeCompare(b));
  }, [destinations]);
  const max = addDays(today, HOTEL_MAX_DAYS_AHEAD);
  const nights = q.checkIn && q.checkOut ? hotelNights(q.checkIn, q.checkOut) : 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const fail = (field: string, msg: string) => setError({ field, msg });
    if (!q.destination) return fail('destination', 'Choose where you’re staying.');
    if (!q.checkIn || q.checkIn < today || q.checkIn > max) return fail('in', `Choose a check-in date in the next ${HOTEL_MAX_DAYS_AHEAD} days.`);
    if (!q.checkOut || nights < 1) return fail('out', 'Choose a check-out date after check-in.');
    if (nights > HOTEL_MAX_NIGHTS) return fail('out', `A stay can be at most ${HOTEL_MAX_NIGHTS} nights.`);
    navigate(`/hotels?${hotelQueryString(q)}`);
  };

  const errFor = (f: string) => (error?.field === f ? error.msg : null);
  return (
    <form onSubmit={submit} noValidate aria-label={tt('Search hotels')} className={cx('rounded-[28px] bg-white', compact ? 'p-3 sm:p-4' : 'p-4 shadow-[var(--shadow-float)] ring-1 ring-black/5 sm:p-6')}>
      <div className="grid gap-2.5 lg:grid-cols-[1.3fr_1.3fr_1fr]">
        <SearchSelect
          label={tt('Destination')}
          icon={<MapPin className="h-3.5 w-3.5" />}
          value={q.destination}
          invalid={!!errFor('destination')}
          onChange={(v) => set('destination', v)}
          options={groups.flatMap(([country, list]) => list.map((d) => ({ value: d.code, label: d.name, group: country })))}
          placeholder={tt('Choose a city')}
          hint={groups.find(([, list]) => list.some((d) => d.code === q.destination))?.[0] ?? tt('Type to search')}
        />
        <div className="relative">
          <div className="grid h-full grid-cols-2 gap-2.5">
            <DateCell label={tt('Check-in')} icon={<CalendarDays className="h-3.5 w-3.5" />} date={q.checkIn} open={cal === 'start'} invalid={!!errFor('in')} onClick={() => setCal('start')} />
            <DateCell label={tt('Check-out')} icon={<CalendarDays className="h-3.5 w-3.5" />} date={q.checkOut} open={cal === 'end'} invalid={!!errFor('out')} onClick={() => setCal('end')} hint={nights > 0 ? tt('{0} night{1}', nights, nights === 1 ? '' : 's') : undefined} />
          </div>
          <DatePicker
            open={cal !== null}
            onClose={() => setCal(null)}
            min={today}
            max={addDays(max, HOTEL_MAX_NIGHTS)}
            start={q.checkIn}
            end={q.checkOut}
            range
            labels={[tt('Check-in'), tt('Check-out')]}
            picking={cal ?? 'start'}
            onChange={(checkIn, checkOut, done) => {
              // A stay is at least one night.
              setQ((x) => ({ ...x, checkIn, checkOut: checkOut && checkOut > checkIn ? checkOut : addDays(checkIn, 1) }));
              setError(null);
              if (done) setCal(null);
            }}
          />
        </div>
        <RoomsPicker rooms={q.rooms} onChange={(rooms) => set('rooms', rooms)} />
      </div>
      {(error || loadError) && (
        <p className="mt-3 text-sm font-semibold text-rhodo-600" role="alert">
          {error?.msg ?? loadError}
        </p>
      )}
      <div className="mt-4 flex flex-col-reverse items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <p className="flex items-center justify-center gap-1.5 text-xs text-ink-faint sm:justify-start">
          <BedDouble className="h-3.5 w-3.5" aria-hidden /> {tt('Total for the whole stay, taxes included · Cancellation terms shown before you pay')}
        </p>
        <Button type="submit" variant="accent" size={compact ? 'md' : 'lg'} className="sm:min-w-56">
          <Search className="h-5 w-5" /> {tt('Search hotels')}
        </Button>
      </div>
    </form>
  );
}
