import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { BedDouble, FlaskConical, MapPin, Minus, Plus, Search, X } from 'lucide-react';
import { HOTEL_MAX_DAYS_AHEAD, HOTEL_MAX_NIGHTS, MAX_CHILD_AGE, MAX_HOTEL_ROOMS, MAX_ROOM_ADULTS, MAX_ROOM_CHILDREN, hotelNights, roomsLabel, type HotelDestination, type HotelRoomRequest, type HotelSearchRequest } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { addDays, nepalToday } from '../lib/format';
import { Button, Field, Input, Select } from './ui';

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

function Counter({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm font-bold text-ink">{label}</p>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="secondary" aria-label={tt('One fewer: {0}', label.toLowerCase())} disabled={value <= min} onClick={() => onChange(value - 1)}>
          <Minus className="h-3.5 w-3.5" />
        </Button>
        <output className="w-6 text-center font-bold tabular text-ink" aria-label={label}>
          {value}
        </output>
        <Button type="button" size="sm" variant="secondary" aria-label={tt('One more: {0}', label.toLowerCase())} disabled={value >= max} onClick={() => onChange(value + 1)}>
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

/** Rooms and guests: adults per room, and each child's age (the hotel prices children by age). */
export function RoomsPicker({ rooms, onChange }: { rooms: HotelRoomRequest[]; onChange: (r: HotelRoomRequest[]) => void }) {
  const set = (i: number, r: Partial<HotelRoomRequest>) => onChange(rooms.map((x, j) => (j === i ? { ...x, ...r } : x)));
  return (
    <details className="group relative rounded-2xl ring-1 ring-line-strong open:ring-brand-500">
      <summary className="flex min-h-[3.25rem] cursor-pointer list-none flex-col justify-center px-4 py-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Rooms and guests')}</span>
        <span className="font-bold text-ink">{roomsLabel(rooms)}</span>
      </summary>
      <div className="absolute left-0 right-0 top-full z-30 mt-2 max-h-[70vh] space-y-4 overflow-y-auto rounded-2xl bg-white p-4 shadow-[var(--shadow-float)] ring-1 ring-line sm:min-w-80">
        {rooms.map((r, i) => (
          <fieldset key={i} className="space-y-3 border-b border-line pb-4 last:border-0 last:pb-0">
            <legend className="flex w-full items-center justify-between text-xs font-bold uppercase tracking-wider text-ink-faint">
              {tx('Room {0}{1}', i + 1, rooms.length > 1 && (
                <button type="button" onClick={() => onChange(rooms.filter((_, j) => j !== i))} className="inline-flex items-center gap-1 text-xs font-semibold normal-case tracking-normal text-rhodo-600">
                  <X className="h-3.5 w-3.5" aria-hidden /> {tx('Remove room {0}', i + 1)}
                </button>
              ))}
            </legend>
            <Counter label={tt('Adults, room {0}', i + 1)} value={r.adults} min={1} max={MAX_ROOM_ADULTS} onChange={(n) => set(i, { adults: n })} />
            <Counter label={tt('Children, room {0}', i + 1)} value={r.childAges.length} min={0} max={MAX_ROOM_CHILDREN} onChange={(n) => set(i, { childAges: n > r.childAges.length ? [...r.childAges, 8] : r.childAges.slice(0, n) })} />
            {r.childAges.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {r.childAges.map((age, k) => (
                  <Select
                    key={k}
                    aria-label={tt('Age of child {0}, room {1}', k + 1, i + 1)}
                    value={age}
                    onChange={(e) => set(i, { childAges: r.childAges.map((a, m) => (m === k ? Number(e.target.value) : a)) })}
                    className="h-9 py-1 text-sm"
                  >
                    {Array.from({ length: MAX_CHILD_AGE + 1 }, (_, n) => (
                      <option key={n} value={n}>
                        {n === 0 ? tt('Under 1') : tt('{0} yr{1}', n, n > 1 ? 's' : '')}
                      </option>
                    ))}
                  </Select>
                ))}
              </div>
            )}
          </fieldset>
        ))}
        {rooms.length < MAX_HOTEL_ROOMS && (
          <Button type="button" size="sm" variant="secondary" onClick={() => onChange([...rooms, { adults: 2, childAges: [] }])}>
            <Plus className="h-3.5 w-3.5" /> {tt('Add a room')}
          </Button>
        )}
        <p className="text-xs text-ink-faint">{tt('Children’s ages on the check-in date. Guests 18 and over count as adults.')}</p>
      </div>
    </details>
  );
}

/** Hotel search (6.4): destination, check-in and check-out, rooms and guests. */
export function HotelSearchForm({ initial, compact = false }: { initial?: HotelSearchRequest | null; compact?: boolean }) {
  const navigate = useNavigate();
  const { destinations, error: loadError } = useHotelDestinations();
  const today = nepalToday();
  const [q, setQ] = useState<HotelSearchRequest>(initial ?? { destination: '', checkIn: addDays(today, 14), checkOut: addDays(today, 16), rooms: [{ adults: 2, childAges: [] }] });
  const [error, setError] = useState<{ field: string; msg: string } | null>(null);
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
      <div className="grid gap-2.5 md:grid-cols-[1.3fr_1fr_1fr]">
        <Field label={tt('Destination')} htmlFor="hotel-dest" error={errFor('destination')}>
          <div className="relative">
            <MapPin className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden />
            <Select id="hotel-dest" value={q.destination} invalid={!!errFor('destination')} onChange={(e) => set('destination', e.target.value)} className="pl-9">
              <option value="">{tt('Choose a city')}</option>
              {groups.map(([country, list]) => (
                <optgroup key={country} label={country}>
                  {list.map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
        </Field>
        <Field label={tt('Check-in')} htmlFor="hotel-in" error={errFor('in')}>
          <Input
            id="hotel-in"
            type="date"
            min={today}
            max={max}
            value={q.checkIn}
            invalid={!!errFor('in')}
            onChange={(e) => {
              const v = e.target.value;
              setQ((x) => ({ ...x, checkIn: v, checkOut: v && (!x.checkOut || x.checkOut <= v) ? addDays(v, 1) : x.checkOut }));
              setError(null);
            }}
          />
        </Field>
        <Field label={tt('Check-out')} htmlFor="hotel-out" error={errFor('out')} hint={nights > 0 ? tt('{0} night{1}', nights, nights === 1 ? '' : 's') : undefined}>
          <Input id="hotel-out" type="date" min={q.checkIn ? addDays(q.checkIn, 1) : today} max={addDays(max, HOTEL_MAX_NIGHTS)} value={q.checkOut} invalid={!!errFor('out')} onChange={(e) => set('checkOut', e.target.value)} />
        </Field>
      </div>
      <div className="mt-2.5">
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
