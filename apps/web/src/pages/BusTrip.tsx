import { PhoneInput, Approx } from '../components/Market';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Bus, Lock, MapPin, Navigation, User } from 'lucide-react';
import { MAX_BUS_SEATS, TRAVELLER_TITLES, type BusDeck, type BusPoint, type BusSeat, type BusSeatLayout, type BusTrip, type CouponCheck, type SavedTraveller } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { TestInventoryNote } from '../components/BusSearchForm';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, BUS_BOOKING_STEPS, Button, Card, Checkbox, Field, Input, Select, Skeleton, Stepper } from '../components/ui';
import { useApp } from '../lib/app-context';
import { api, ApiError } from '../lib/api';
import { busQueryString, clearBusCheckout, loadBusCheckout, saveBusCheckout, type BusCheckoutState } from '../lib/bus-store';
import { fmtDate, fmtDuration, nepalToday, newIdempotencyKey, npr } from '../lib/format';

import { tt, tx } from '../lib/i18n';
const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
const searchLink = (t: Pick<BusTrip, 'origin' | 'destination' | 'departureDate'>) => `/bus?${busQueryString({ origin: t.origin, destination: t.destination, date: t.departureDate })}`;

/* ------------------------------------------------------------------ seat map */

const seatLabel = (s: BusSeat, selected: boolean) =>
  `Seat ${s.number}${s.deck === 'UPPER' ? ', upper deck' : ''}, ${s.kind === 'SLEEPER' ? 'sleeper' : 'seater'}, ${npr(s.fare)}${s.womenOnly ? ', reserved for women' : ''}, ${s.status === 'BOOKED' ? 'not available' : selected ? 'selected' : 'available'}`;

function Deck({ deck, rows, cols, seats, selected, onToggle, full }: { deck: BusDeck; rows: number; cols: number; seats: BusSeat[]; selected: string[]; onToggle: (s: BusSeat) => void; full: boolean }) {
  const sleeper = seats.some((s) => s.kind === 'SLEEPER');
  return (
    <div className="rounded-3xl bg-cloud p-3 ring-1 ring-line sm:p-4">
      <div className="mb-3 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-ink-faint">
        <span>{deck === 'UPPER' ? tt('Upper deck') : tt('Lower deck')}</span>
        {deck === 'LOWER' && <span className="rounded-md bg-white px-2 py-0.5 ring-1 ring-line">{tt('Front · driver')}</span>}
      </div>
      <div
        role="group"
        aria-label={deck === 'UPPER' ? tt('Upper deck seats') : tt('Lower deck seats')}
        className="mx-auto grid w-fit gap-1.5"
        style={{ gridTemplateColumns: `repeat(${cols}, 2.6rem)`, gridTemplateRows: `repeat(${rows}, ${sleeper ? '1.45rem' : '2.6rem'})` }}
      >
        {seats.map((s) => {
          const on = selected.includes(s.number);
          const booked = s.status === 'BOOKED';
          return (
            <button
              key={s.number}
              type="button"
              aria-pressed={on}
              aria-label={seatLabel(s, on)}
              title={booked ? tt('Seat {0} · taken', s.number) : tt('Seat {0} · {1}{2}', s.number, npr(s.fare), s.womenOnly ? ' · women only' : '')}
              disabled={booked || (!on && full)}
              onClick={() => onToggle(s)}
              style={{ gridRow: `${s.row + 1} / span ${s.kind === 'SLEEPER' ? 2 : 1}`, gridColumn: s.col + 1 }}
              className={cx(
                'relative flex items-center justify-center rounded-lg text-xs font-bold tabular transition-colors focus-visible:z-10',
                booked
                  ? 'cursor-not-allowed bg-line text-ink-faint line-through'
                  : on
                    ? 'bg-brand-700 text-white ring-2 ring-brand-700'
                    : s.womenOnly
                      ? 'bg-pink-50 text-pink-800 ring-1 ring-pink-400 hover:bg-pink-100 disabled:opacity-50'
                      : 'bg-white text-ink ring-1 ring-emerald-500 hover:bg-emerald-50 disabled:opacity-50',
              )}
            >
              {s.number}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Legend() {
  const item = (cls: string, label: string) => (
    <li className="flex items-center gap-1.5">
      <span className={cx('h-4 w-4 rounded', cls)} aria-hidden /> {label}
    </li>
  );
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-soft">
      {item('bg-white ring-1 ring-emerald-500', 'Available')}
      {item('bg-brand-700', 'Your seat')}
      {item('bg-line', 'Taken')}
      {item('bg-pink-50 ring-1 ring-pink-400', 'Women only')}
    </ul>
  );
}

function PointPicker({ legend, points, value, onChange, Icon }: { legend: string; points: BusPoint[]; value: string; onChange: (id: string) => void; Icon: typeof MapPin }) {
  return (
    <fieldset>
      <legend className="mb-2 flex items-center gap-1.5 text-sm font-bold text-ink">
        <Icon className="h-4 w-4 text-brand-600" aria-hidden /> {legend}
      </legend>
      <div className="space-y-1.5">
        {points.map((p) => (
          <label key={p.id} className={cx('flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm ring-1 transition-colors', value === p.id ? 'bg-brand-50 ring-brand-500' : 'ring-line hover:ring-brand-300')}>
            <input type="radio" name={legend} value={p.id} checked={value === p.id} onChange={() => onChange(p.id)} className="accent-brand-700" />
            <span className="w-11 font-bold tabular text-ink">{p.time}</span>
            <span className="min-w-0 flex-1 text-ink-soft">{p.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function TripHeader({ t }: { t: BusTrip }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
        <Bus className="h-5 w-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-extrabold text-ink">
          {t.originName} {t.departureTime} <span className="text-ink-faint">→</span> {t.destinationName} {t.arrivalTime}
          {t.arrivalDate !== t.departureDate && <sup className="ml-0.5 text-xs text-marigold-700">+1</sup>}
        </p>
        <p className="text-sm text-ink-soft">
          {fmtDate(t.departureDate, { weekday: 'short', day: 'numeric', month: 'short' })} · {t.operatorName} · {t.busType}
          {t.durationMinutes ? tt(' · {0}', fmtDuration(t.durationMinutes)) : ''}
        </p>
      </div>
    </div>
  );
}

/** /bus/trip/:tripId: choose seats and boarding / dropping points. */
export function BusSeatsPage() {
  const { tripId = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [layout, setLayout] = useState<BusSeatLayout | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const prior = useMemo(() => {
    const s = loadBusCheckout();
    return s?.trip.tripId === tripId ? s : null;
  }, [tripId]);
  const [selected, setSelected] = useState<string[]>(prior?.seats.map((s) => s.number) ?? []);
  const [boarding, setBoarding] = useState(prior?.boardingPointId ?? '');
  const [dropping, setDropping] = useState(prior?.droppingPointId ?? '');
  const [deckTab, setDeckTab] = useState<BusDeck>('LOWER');
  const [hint, setHint] = useState<string | null>(null);
  const taken = params.get('taken');

  useEffect(() => {
    api
      .busSeats(tripId)
      .then((l) => {
        setLayout(l);
        // Drop any remembered seat that is no longer free.
        setSelected((sel) => sel.filter((n) => l.seats.find((s) => s.number === n)?.status === 'AVAILABLE'));
        setBoarding((b) => b || l.trip.boardingPoints[0]?.id || '');
        setDropping((d) => d || l.trip.droppingPoints.at(-1)?.id || '');
      })
      .catch((e) => setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Could not load seats')));
  }, [tripId]);

  if (error) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={error.status === 410 ? tt('This bus is no longer available') : tt('We couldn’t load the seats')} action={<Link to={prior ? searchLink(prior.trip) : '/bus'} className="font-semibold underline">{tt('Search again')}</Link>}>
          {error.message}
        </Alert>
      </div>
    );
  }
  if (!layout) {
    return (
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-6 sm:px-6" aria-busy="true" aria-label={tt('Loading seats')}>
        <Skeleton className="h-24 rounded-3xl" />
        <Skeleton className="h-96 rounded-3xl" />
      </div>
    );
  }

  const t = layout.trip;
  const chosen = selected.map((n) => layout.seats.find((s) => s.number === n)!).filter(Boolean);
  const total = chosen.reduce((n, s) => n + s.fare, 0);
  const full = selected.length >= layout.maxSeatsPerBooking;
  const decks = layout.decks;
  const toggle = (s: BusSeat) => {
    setHint(null);
    setSelected((sel) => (sel.includes(s.number) ? sel.filter((x) => x !== s.number) : sel.length >= layout.maxSeatsPerBooking ? sel : [...sel, s.number]));
    if (s.womenOnly && !selected.includes(s.number)) setHint(`Seat ${s.number} is reserved for women: its passenger must be female.`);
  };
  const go = () => {
    const state: BusCheckoutState = {
      trip: t,
      seats: chosen.map(({ number, deck, kind, womenOnly, fare }) => ({ number, deck, kind, womenOnly, fare })),
      boardingPointId: boarding,
      droppingPointId: dropping,
      idempotencyKey: newIdempotencyKey(),
    };
    saveBusCheckout(state);
    navigate('/bus/checkout');
  };
  const fares = [...new Set(layout.seats.filter((s) => s.status === 'AVAILABLE').map((s) => s.fare))].sort((a, b) => a - b);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Stepper current={1} steps={BUS_BOOKING_STEPS} className="mb-5" />
      <Link to={searchLink(t)} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('All buses')}
      </Link>
      <Card className="mb-4 p-4">
        <TripHeader t={t} />
      </Card>
      {layout.testInventory && <TestInventoryNote className="mb-4" />}
      {taken && (
        <Alert tone="warning" title={tt('Seat {0} has just been taken', taken)} className="mb-4">
          {tt('Someone booked it moments ago. Please choose another seat.')}
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <Card as="section" className="p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-lg font-extrabold text-ink">{tt('Choose your seats')}</h1>
            <p className="text-sm text-ink-soft">
              {tx('Up to {0} · {1}', layout.maxSeatsPerBooking, fares.length ? (fares.length === 1 ? npr(fares[0]) : tt('{0}–{1}', npr(fares[0]), npr(fares.at(-1)!))) : tt('sold out'))}
            </p>
          </div>
          <Legend />
          {decks.length > 1 && (
            <div className="mt-4 flex gap-2 lg:hidden" role="tablist" aria-label={tt('Deck')}>
              {decks.map((d) => (
                <button key={d.deck} role="tab" aria-selected={deckTab === d.deck} onClick={() => setDeckTab(d.deck)} className={cx('flex-1 rounded-xl py-2 text-sm font-bold ring-1', deckTab === d.deck ? 'bg-brand-700 text-white ring-brand-700' : 'text-ink-soft ring-line')}>
                  {d.deck === 'UPPER' ? tt('Upper deck') : tt('Lower deck')}
                </button>
              ))}
            </div>
          )}
          <div className={cx('mt-4 grid gap-4', decks.length > 1 && 'lg:grid-cols-2')}>
            {decks.map((d) => (
              <div key={d.deck} className={cx(decks.length > 1 && deckTab !== d.deck && 'hidden lg:block')}>
                <Deck deck={d.deck} rows={d.rows} cols={d.cols} seats={layout.seats.filter((s) => s.deck === d.deck)} selected={selected} onToggle={toggle} full={full} />
              </div>
            ))}
          </div>
          <p className="mt-3 min-h-5 text-sm text-ink-soft" aria-live="polite">
            {hint ?? (full ? tt('That’s the most seats one booking can hold ({0}).', MAX_BUS_SEATS) : '')}
          </p>
        </Card>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="space-y-5 p-5">
            <PointPicker legend={tt('Boarding point')} points={t.boardingPoints} value={boarding} onChange={setBoarding} Icon={Navigation} />
            <PointPicker legend={tt('Dropping point')} points={t.droppingPoints} value={dropping} onChange={setDropping} Icon={MapPin} />
          </Card>
          <Card className="p-5">
            <h2 className="mb-2 font-bold text-ink">{tt('Your seats')}</h2>
            {chosen.length === 0 ? (
              <p className="text-sm text-ink-faint">{tt('Tap a green seat on the map.')}</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {chosen.map((s) => (
                  <li key={s.number} className="flex items-center justify-between">
                    <span className="font-semibold text-ink">
                      {tx('Seat {0}{1}', s.number, <span className="font-normal text-ink-faint">
                        {s.deck === 'UPPER' ? tt(' · upper') : ''}
                        {s.kind === 'SLEEPER' ? tt(' · sleeper') : ''}
                        {s.womenOnly ? tt(' · women only') : ''}
                      </span>)}
                    </span>
                    <span className="tabular text-ink">{npr(s.fare)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
              <span className="font-bold text-ink">{tt('Total')}</span>
              <span className="text-right"><span className="text-xl font-extrabold text-ink">{npr(total)}</span><Approx npr={total} /></span>
            </div>
            <Button variant="accent" size="lg" className="mt-4 w-full" disabled={!chosen.length || !boarding || !dropping} onClick={go}>
              {tt('Continue')} <ArrowRight className="h-4 w-4" />
            </Button>
          </Card>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ checkout */

interface PaxForm {
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  age: string;
}

const ageFrom = (dob: string | null) => {
  if (!dob) return '';
  const [y, m, d] = dob.split('-').map(Number);
  const [Y, M, D] = nepalToday().split('-').map(Number);
  return String(Y - y - (M < m || (M === m && D < d) ? 1 : 0));
};
const FEMALE_TITLES = ['Mrs', 'Ms', 'Miss'];

/** /bus/checkout: passengers and contact, then hold the seats and go to payment. */
export function BusCheckoutPage() {
  const navigate = useNavigate();
  const { user } = useApp();
  const [state, setState] = useState(loadBusCheckout);
  const [pax, setPax] = useState<PaxForm[]>(() => (state?.seats ?? []).map((s) => ({ title: s.womenOnly ? 'Ms' : 'Mr', firstName: '', lastName: '', gender: s.womenOnly ? 'FEMALE' : 'MALE', age: '' })));
  const [contact, setContact] = useState({ name: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '' });
  const [saved, setSaved] = useState<SavedTraveller[]>([]);
  const [saveTravellers, setSaveTravellers] = useState(true);
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);

  useEffect(() => {
    if (!user) return;
    setContact((c) => ({ name: c.name || user.fullName, email: c.email || user.email, phone: c.phone || (user.phone ?? '') }));
    api
      .travellers()
      .then((r) => setSaved(r.travellers))
      .catch(() => undefined);
  }, [user]);

  if (!state || !state.seats.length) return <Navigate to="/bus" replace />;
  const t = state.trip;
  const boarding = t.boardingPoints.find((p) => p.id === state.boardingPointId);
  const dropping = t.droppingPoints.find((p) => p.id === state.droppingPointId);
  const total = state.seats.reduce((n, s) => n + s.fare, 0);
  const payable = coupon ? coupon.priceAfter : total;

  const update = (i: number, patch: Partial<PaxForm>) => {
    setPax((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
    setErrors({});
  };
  const fill = (i: number, tr: SavedTraveller) => update(i, { title: tr.title, firstName: tr.firstName, lastName: tr.lastName, gender: tr.gender, age: ageFrom(tr.dateOfBirth) || pax[i].age });
  const usedName = (tr: SavedTraveller, i: number) => pax.some((p, j) => j !== i && p.firstName.trim().toLowerCase() === tr.firstName.toLowerCase() && p.lastName.trim().toLowerCase() === tr.lastName.toLowerCase());

  const validate = () => {
    const e: Record<string, string> = {};
    pax.forEach((p, i) => {
      if (!p.firstName.trim()) e[`p${i}.firstName`] = 'First name is required';
      else if (!NAME.test(p.firstName.trim())) e[`p${i}.firstName`] = 'Use English letters only';
      if (!p.lastName.trim()) e[`p${i}.lastName`] = 'Last name is required';
      else if (!NAME.test(p.lastName.trim())) e[`p${i}.lastName`] = 'Use English letters only';
      const a = Number(p.age);
      if (!p.age || !Number.isInteger(a) || a < 1 || a > 120) e[`p${i}.age`] = 'Enter an age between 1 and 120';
      if (state.seats[i].womenOnly && p.gender !== 'FEMALE') e[`p${i}.gender`] = `Seat ${state.seats[i].number} is for women`;
    });
    if (contact.name.trim().length < 2) e['c.name'] = 'Enter the contact name';
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) e['c.email'] = 'Enter a valid email';
    if (!/^(\+?977)?9\d{9}$|^\+?\d{8,15}$/.test(contact.phone.replace(/[\s-]/g, ''))) e['c.phone'] = 'Enter a valid mobile number';
    if (!agree) e.agree = 'Please confirm to continue';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!validate()) {
      document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { booking } = await api.createBusBooking(
        {
          tripId: t.tripId,
          boardingPointId: state.boardingPointId,
          droppingPointId: state.droppingPointId,
          passengers: pax.map((p, i) => ({ seatNumber: state.seats[i].number, title: p.title, firstName: p.firstName.trim(), lastName: p.lastName.trim(), gender: p.gender, age: Number(p.age), nationality: 'NP' })),
          contact: { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() },
          saveTravellers: !!user && saveTravellers,
          ...(coupon ? { couponCode: coupon.code } : {}),
        },
        state.idempotencyKey,
      );
      clearBusCheckout();
      navigate(`/booking/${booking.reference}`);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong. Please try again.');
      // A failed attempt may have created a (failed) booking under this key: never reuse it.
      const next = { ...state, idempotencyKey: newIdempotencyKey() };
      saveBusCheckout(next);
      setState(next);
      if (err.code === 'SEAT_UNAVAILABLE') {
        const seat = (err.details as { seat?: string } | undefined)?.seat;
        navigate(`/bus/trip/${t.tripId}${seat ? `?taken=${encodeURIComponent(seat)}` : '?taken=one'}`);
        return;
      }
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Stepper current={2} steps={BUS_BOOKING_STEPS} className="mb-5" />
      <Link to={`/bus/trip/${t.tripId}`} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Change seats')}
      </Link>
      <h1 className="mb-4 text-2xl font-extrabold text-ink sm:text-3xl">{tt('Who’s travelling?')}</h1>
      {t.testInventory && <TestInventoryNote className="mb-4" />}
      {error && (
        <Alert
          tone="error"
          title={error.code === 'OFFER_EXPIRED' ? tt('This bus is no longer available') : error.code === 'COUPON_NOT_VALID' ? tt('Your promo code can’t be used') : tt('We couldn’t hold your seats')}
          className="mb-4"
          action={
            error.code === 'OFFER_EXPIRED' ? (
              <Link to={searchLink(t)} className="font-semibold underline">{tt('Search again')}</Link>
            ) : error.code === 'COUPON_NOT_VALID' ? (
              <button type="button" onClick={() => (setCoupon(null), setError(null))} className="font-semibold underline">
                {tt('Remove the code')}
              </button>
            ) : undefined
          }
        >
          {error.message}
        </Alert>
      )}
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-5">
          {!user && (
            <Alert tone="info">
              {tx('Booking as a guest. {0} to use your saved travellers.', <Link to="/login" className="font-bold underline">{tt('Log in')}</Link>)}
            </Alert>
          )}
          {pax.map((p, i) => {
            const seat = state.seats[i];
            const k = (f: string) => `p${i}.${f}`;
            const options = saved.filter((s) => !seat.womenOnly || s.gender === 'FEMALE');
            return (
              <Card key={seat.number} as="section" className="p-5 sm:p-6">
                <h2 className="mb-5 flex items-center gap-3 font-bold text-ink">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                    <User className="h-4 w-4" aria-hidden />
                  </span>
                  <span>
                    {tx('Passenger {0} · Seat {1}{2}', i + 1, seat.number, <span className="block text-xs font-medium text-ink-faint">
                      {seat.deck === 'UPPER' ? tt('Upper deck · ') : ''}
                      {seat.kind === 'SLEEPER' ? tt('Sleeper') : tt('Seater')}
                      {seat.womenOnly ? tt(' · reserved for women') : ''}
                    </span>)}
                  </span>
                </h2>
                {options.length > 0 && (
                  <div className="mb-5 flex flex-wrap items-center gap-2" role="group" aria-label={tt('Fill passenger {0} from saved travellers', i + 1)}>
                    <span className="text-xs font-bold uppercase tracking-wider text-ink-faint">{tt('Saved')}</span>
                    {options.map((s) => {
                      const on = p.firstName.trim().toLowerCase() === s.firstName.toLowerCase() && p.lastName.trim().toLowerCase() === s.lastName.toLowerCase();
                      const used = usedName(s, i);
                      return (
                        <button key={s.id} type="button" aria-pressed={on} disabled={used} onClick={() => fill(i, s)} title={used ? tt('Already added as another passenger') : undefined} className={cx('rounded-full px-3 py-1.5 text-sm font-semibold ring-1 transition-colors disabled:opacity-40', on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-ink ring-line hover:ring-brand-300')}>
                          {s.firstName} {s.lastName}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-[110px_1fr_1fr]">
                  <Field label={tt('Title')} htmlFor={k('title')}>
                    <Select id={k('title')} value={p.title} onChange={(e) => update(i, { title: e.target.value, gender: seat.womenOnly || FEMALE_TITLES.includes(e.target.value) ? 'FEMALE' : 'MALE' })}>
                      {TRAVELLER_TITLES.filter((x) => !seat.womenOnly || FEMALE_TITLES.includes(x)).map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={tt('First name')} htmlFor={k('firstName')} error={errors[k('firstName')]}>
                    <Input id={k('firstName')} autoComplete={i === 0 ? 'given-name' : 'off'} value={p.firstName} invalid={!!errors[k('firstName')]} aria-invalid={!!errors[k('firstName')] || undefined} onChange={(e) => update(i, { firstName: e.target.value })} />
                  </Field>
                  <Field label={tt('Last name')} htmlFor={k('lastName')} error={errors[k('lastName')]}>
                    <Input id={k('lastName')} autoComplete={i === 0 ? 'family-name' : 'off'} value={p.lastName} invalid={!!errors[k('lastName')]} aria-invalid={!!errors[k('lastName')] || undefined} onChange={(e) => update(i, { lastName: e.target.value })} />
                  </Field>
                  <Field label={tt('Gender')} htmlFor={k('gender')} error={errors[k('gender')]} hint={seat.womenOnly ? tt('This seat is for women') : undefined}>
                    <Select id={k('gender')} value={p.gender} disabled={seat.womenOnly} onChange={(e) => update(i, { gender: e.target.value as 'MALE' | 'FEMALE' })}>
                      <option value="MALE">{tt('Male')}</option>
                      <option value="FEMALE">{tt('Female')}</option>
                    </Select>
                  </Field>
                  <Field label={tt('Age')} htmlFor={k('age')} error={errors[k('age')]}>
                    <Input id={k('age')} type="number" inputMode="numeric" min={1} max={120} value={p.age} invalid={!!errors[k('age')]} aria-invalid={!!errors[k('age')] || undefined} onChange={(e) => update(i, { age: e.target.value })} />
                  </Field>
                </div>
              </Card>
            );
          })}

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">{tt('Contact details')}</h2>
            <p className="mb-5 text-sm text-ink-soft">{tt('We’ll send the ticket here, and the operator may call this number about your trip.')}</p>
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
            {user && (
              <Checkbox id="save-travellers" checked={saveTravellers} onChange={setSaveTravellers}>
                {tt('Save these passengers to my account for next time')}
              </Checkbox>
            )}
            <Checkbox id="agree" checked={agree} onChange={(v) => (setAgree(v), setErrors({}))} invalid={!!errors.agree}>
              {tt('The names and ages are correct, and I accept the operator’s cancellation policy shown here.')}
            </Checkbox>
            {errors.agree && <p className="text-sm font-medium text-rhodo-600">{errors.agree}</p>}
            <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-faint">
                {tx('Next: we hold your seats with the operator and you pay {0}. Nothing is charged yet.', <b className="text-ink">{npr(payable)}</b>)}
              </p>
              <Button type="submit" variant="accent" size="lg" loading={submitting} className="w-full sm:w-auto">
                <Lock className="h-4 w-4" /> {submitting ? tt('Holding your seats…') : tt('Hold seats & go to payment')}
              </Button>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <TripHeader t={t} />
            <dl className="mt-4 space-y-2 border-t border-line pt-4 text-sm">
              <div className="flex gap-2">
                <dt className="w-20 shrink-0 text-ink-faint">{tt('Board')}</dt>
                <dd className="text-ink">
                  <b className="tabular">{boarding?.time}</b> {boarding?.name}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-20 shrink-0 text-ink-faint">{tt('Drop')}</dt>
                <dd className="text-ink">
                  <b className="tabular">{dropping?.time}</b> {dropping?.name}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-20 shrink-0 text-ink-faint">{tt('Seats')}</dt>
                <dd className="text-ink">{state.seats.map((s) => s.number).join(', ')}</dd>
              </div>
            </dl>
            {coupon && (
              <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm text-ink-soft">
                <div className="flex justify-between">
                  <span>{tt('Seats')}</span>
                  <span className="tabular">{npr(total)}</span>
                </div>
                <div className="flex justify-between">
                  <span>
                    {tx('Coupon {0}', <code className="font-mono font-bold text-ink">{coupon.code}</code>)}
                  </span>
                  <span className="tabular font-semibold text-emerald-700">−{npr(coupon.discount)}</span>
                </div>
              </div>
            )}
            <div className="mt-4 flex items-baseline justify-between border-t border-line pt-3">
              <span className="font-bold text-ink">{tt('Total')}</span>
              <span className="text-right"><span className="text-xl font-extrabold text-ink">{npr(payable)}</span><Approx npr={payable} /></span>
            </div>
            <p className="mt-1 text-xs text-ink-faint">{tt('Seat fares include the operator’s VAT and our service fee.')}</p>
            <PromoCodeBox className="mt-4" trip={{ bus: { tripId: t.tripId, seatNumbers: state.seats.map((s) => s.number) } }} email={contact.email} applied={coupon} onChange={setCoupon} />
          </Card>
          <Card className="p-5">
            <h2 className="mb-2 font-bold text-ink">{tt('Cancellation policy')}</h2>
            <CancellationPolicy rules={t.cancellationPolicy} />
          </Card>
        </aside>
      </form>
    </div>
  );
}

export function CancellationPolicy({ rules }: { rules: BusTrip['cancellationPolicy'] }) {
  const bands = [...rules].sort((a, b) => b.hoursBeforeDeparture - a.hoursBeforeDeparture);
  const lastCancellable = Math.min(...bands.filter((r) => r.chargePercent < 100).map((r) => r.hoursBeforeDeparture));
  return (
    <ul className="space-y-1.5 text-sm text-ink-soft">
      {bands.map((r) => (
        <li key={r.hoursBeforeDeparture} className="flex justify-between gap-3">
          <span>{r.chargePercent >= 100 ? tt('Under {0} h before departure', lastCancellable) : tt('{0} h or more before', r.hoursBeforeDeparture)}</span>
          <span className={cx('font-semibold', r.chargePercent >= 100 ? 'text-rhodo-600' : 'text-ink')}>{r.chargePercent >= 100 ? tt('No cancellation') : tt('{0}% charge', r.chargePercent)}</span>
        </li>
      ))}
      <li className="pt-1 text-xs text-ink-faint">{tt('Our service fee isn’t refunded. Cancel online from your booking.')}</li>
    </ul>
  );
}
