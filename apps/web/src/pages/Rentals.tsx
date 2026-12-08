import { PhoneInput, Approx } from '../components/Market';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Briefcase, CalendarDays, Car, Check, Clock, FlaskConical, Lock, MapPin, Phone, Search, Snowflake, UserRound, Users, X } from 'lucide-react';
import {
  RENTAL_MAX_BAGS,
  RENTAL_MAX_DAYS_AHEAD,
  RENTAL_MAX_HIRE_DAYS,
  RENTAL_MAX_PASSENGERS,
  RENTAL_PLACES,
  rentalDays,
  rentalPlace,
  type BookingSummary,
  type CouponCheck,
  type RentalBookingDetails,
  type RentalKind,
  type RentalOfferView,
  type RentalSearchRequest,
  type RentalSearchResponse,
  type RentalTripView,
} from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, Button, Card, EmptyState, Field, Input, Select, Skeleton } from '../components/ui';
import { DatePicker } from '../components/DatePicker';
import { DateCell, PanelCell, SearchSelect } from '../components/SearchFields';
import { Counter } from '../components/SearchForm';
import { api, ApiError } from '../lib/api';
import { useApp } from '../lib/app-context';
import { addDays, fmtDate, nepalToday, newIdempotencyKey, npr } from '../lib/format';
import { useSeo } from '../lib/cms';

import { tt, tx } from '../lib/i18n';
/**
 * Vehicle rentals with a driver (6.7): a one-way transfer or a vehicle by the day, vehicles by category with what the
 * price includes, the lead passenger and pickup details at checkout, and the rental on the booking page with the
 * driver once named. Offers from the test supplier or a sample partner are marked as such wherever they appear.
 */

const toApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong'));
const longDate = (d: string) => fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const placeName = (code: string) => rentalPlace(code)?.name ?? code;

export function useRentalAvailability() {
  const { meta } = useApp();
  return { available: !!meta?.products?.find((p) => p.code === 'RENTAL')?.available };
}

export function RentalTestNote({ className, sample, single }: { className?: string; sample?: boolean; single?: boolean }) {
  return (
    <p className={cx('flex items-start gap-2 rounded-2xl bg-marigold-50 px-4 py-3 text-sm text-marigold-700 ring-1 ring-marigold-200', className)} role="note">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        <b>{single ? (sample ? tt('Sample vehicle.') : tt('Test vehicle.')) : sample ? tt('Sample vehicles.') : tt('Test vehicles.')}</b> {single ? tt('This vehicle is test data while we sign up rental partners. Booking it works end to end, but no vehicle or driver is sent.') : tt('Some of these vehicles are test data while we sign up rental partners. Booking them works end to end, but no vehicle or driver is sent.')}
      </span>
    </p>
  );
}

const isTest = (o: Pick<RentalOfferView, 'testInventory' | 'sample'>) => o.testInventory || o.sample;

// ---------------------------------------------------------------- the trip form

type TripForm = { kind: RentalKind; pickup: string; dropoff: string; pickupDate: string; pickupTime: string; endDate: string; passengers: string; bags: string };

export function rentalQueryString(t: RentalSearchRequest) {
  const p = new URLSearchParams({ kind: t.kind, from: t.pickup, to: t.dropoff, date: t.pickupDate, time: t.pickupTime, passengers: String(t.passengers), bags: String(t.bags) });
  if (t.kind === 'HIRE') p.set('end', t.endDate);
  return p.toString();
}

function tripFromParams(params: URLSearchParams): RentalSearchRequest | null {
  const kind = params.get('kind') === 'HIRE' ? 'HIRE' : params.get('kind') === 'TRANSFER' ? 'TRANSFER' : null;
  const pickup = params.get('from') ?? '';
  const dropoff = params.get('to') ?? '';
  const pickupDate = params.get('date') ?? '';
  const pickupTime = params.get('time') ?? '';
  const passengers = Number(params.get('passengers'));
  const bags = Number(params.get('bags') ?? 0);
  if (!kind || !rentalPlace(pickup) || !rentalPlace(dropoff) || !/^\d{4}-\d{2}-\d{2}$/.test(pickupDate) || !/^\d{2}:\d{2}$/.test(pickupTime) || !Number.isInteger(passengers) || passengers < 1) return null;
  const endDate = kind === 'HIRE' && /^\d{4}-\d{2}-\d{2}$/.test(params.get('end') ?? '') ? params.get('end')! : pickupDate;
  return { kind, pickup, dropoff, pickupDate, pickupTime, endDate, passengers, bags: Number.isInteger(bags) && bags >= 0 ? bags : 0 };
}

const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

const placeOptions = () => {
  const cities = [...new Set(RENTAL_PLACES.map((p) => p.city))];
  return cities.flatMap((c) => RENTAL_PLACES.filter((p) => p.city === c).map((p) => ({ value: p.code, label: p.name, group: c })));
};

/** Transfer or hire, where, when and how many: the search form (on the rentals page and the homepage). */
export function RentalSearchForm({ initial, compact }: { initial?: RentalSearchRequest | null; compact?: boolean }) {
  const navigate = useNavigate();
  const today = nepalToday();
  const toForm = (t: RentalSearchRequest): TripForm => ({ ...t, passengers: String(t.passengers), bags: String(t.bags) });
  const [f, setF] = useState<TripForm>(initial ? toForm(initial) : { kind: 'TRANSFER', pickup: 'KTM-AIRPORT', dropoff: '', pickupDate: addDays(today, 7), pickupTime: '09:00', endDate: addDays(today, 7), passengers: '2', bags: '2' });
  const [error, setError] = useState<{ field: string; msg: string } | null>(null);
  const [cal, setCal] = useState<null | 'start' | 'end'>(null);
  useEffect(() => {
    if (initial) setF(toForm(initial));
  }, [initial]);
  const set = (x: Partial<TripForm>) => {
    setF((v) => ({ ...v, ...x }));
    setError(null);
  };
  const hire = f.kind === 'HIRE';
  const days = hire && f.pickupDate && f.endDate >= f.pickupDate ? rentalDays(f.pickupDate, f.endDate) : 1;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const fail = (field: string, msg: string) => setError({ field, msg });
    if (!f.pickup) return fail('pickup', 'Choose where to be picked up.');
    if (!f.dropoff) return fail('dropoff', hire ? 'Choose where the hire ends.' : 'Choose where you’re going.');
    if (!hire && f.pickup === f.dropoff) return fail('dropoff', 'Choose a different drop-off place.');
    if (!f.pickupDate || f.pickupDate < today || f.pickupDate > addDays(today, RENTAL_MAX_DAYS_AHEAD)) return fail('date', `Pick a date from today up to ${RENTAL_MAX_DAYS_AHEAD} days ahead.`);
    if (hire && (!f.endDate || f.endDate < f.pickupDate)) return fail('end', 'The last day must be on or after the pickup date.');
    if (hire && days > RENTAL_MAX_HIRE_DAYS) return fail('end', `A hire can be at most ${RENTAL_MAX_HIRE_DAYS} days.`);
    const passengers = Number(f.passengers);
    const bags = Number(f.bags || 0);
    if (!Number.isInteger(passengers) || passengers < 1 || passengers > RENTAL_MAX_PASSENGERS) return fail('passengers', `1–${RENTAL_MAX_PASSENGERS} passengers.`);
    if (!Number.isInteger(bags) || bags < 0 || bags > RENTAL_MAX_BAGS) return fail('bags', `0–${RENTAL_MAX_BAGS} bags.`);
    navigate(`/rentals?${rentalQueryString({ kind: f.kind, pickup: f.pickup, dropoff: f.dropoff, pickupDate: f.pickupDate, pickupTime: f.pickupTime, endDate: hire ? f.endDate : f.pickupDate, passengers, bags })}`);
  };
  const errFor = (k: string) => (error?.field === k ? error.msg : null);

  return (
    <form onSubmit={submit} noValidate aria-label={tt('Find a vehicle with a driver')} className={cx('rounded-[28px] bg-white', compact ? 'p-3 sm:p-4' : 'p-4 shadow-[var(--shadow-float)] ring-1 ring-black/5 sm:p-6')}>
      <div role="radiogroup" aria-label={tt('Kind of trip')} className="mb-3 inline-flex rounded-full bg-cloud p-1 ring-1 ring-line">
        {(
          [
            ['TRANSFER', 'One-way transfer'],
            ['HIRE', 'By the day'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={f.kind === k} onClick={() => set({ kind: k, ...(k === 'HIRE' && !f.dropoff ? { dropoff: f.pickup } : {}) })} className={cx('rounded-full px-4 py-1.5 text-sm font-bold transition-colors', f.kind === k ? 'bg-white text-brand-800 shadow-sm ring-1 ring-line' : 'text-ink-soft hover:text-ink')}>
            {label}
          </button>
        ))}
      </div>
      <div className={cx('grid gap-2.5 md:grid-cols-2', compact ? 'lg:grid-cols-3' : hire ? 'lg:grid-cols-[1.2fr_1.2fr_1.5fr_0.7fr_0.8fr]' : 'lg:grid-cols-[1.6fr_1.6fr_0.8fr_0.7fr_0.8fr]')}>
        <SearchSelect label={tt('Pickup')} icon={<MapPin className="h-3.5 w-3.5" />} value={f.pickup} invalid={!!errFor('pickup')} onChange={(v) => set({ pickup: v })} options={placeOptions()} placeholder={tt('Choose a place')} hint={rentalPlace(f.pickup)?.city ?? tt('Type to search')} />
        <SearchSelect label={hire ? tt('The hire ends at') : tt('Drop-off')} icon={<MapPin className="h-3.5 w-3.5" />} value={f.dropoff} invalid={!!errFor('dropoff')} onChange={(v) => set({ dropoff: v })} options={placeOptions()} placeholder={tt('Choose a place')} hint={rentalPlace(f.dropoff)?.city ?? tt('Type to search')} />
        <div className="relative">
          <div className={cx('grid h-full gap-2.5', hire && 'grid-cols-2')}>
            <DateCell label={tt('Pickup date')} icon={<CalendarDays className="h-3.5 w-3.5" />} date={f.pickupDate} open={cal === 'start'} invalid={!!errFor('date')} onClick={() => setCal('start')} />
            {hire && <DateCell label={tt('Last day')} icon={<CalendarDays className="h-3.5 w-3.5" />} date={f.endDate} open={cal === 'end'} invalid={!!errFor('end')} onClick={() => setCal('end')} hint={days > 0 ? tt('{0} day{1} with the driver', days, days === 1 ? '' : 's') : undefined} />}
          </div>
          <DatePicker
            open={cal !== null}
            onClose={() => setCal(null)}
            min={today}
            max={addDays(today, RENTAL_MAX_DAYS_AHEAD + (hire ? RENTAL_MAX_HIRE_DAYS : 0))}
            start={f.pickupDate}
            end={hire ? f.endDate : null}
            range={hire}
            labels={[tt('Pickup date'), tt('Last day')]}
            picking={cal ?? 'start'}
            onChange={(pickupDate, endDate, done) => {
              set({ pickupDate, endDate: endDate && endDate >= pickupDate ? endDate : pickupDate });
              if (done) setCal(null);
            }}
          />
        </div>
        <SearchSelect label={tt('Time')} icon={<Clock className="h-3.5 w-3.5" />} value={f.pickupTime} onChange={(v) => set({ pickupTime: v })} options={TIMES.map((t) => ({ value: t, label: t }))} hint={tt('Nepal time')} searchable={false} />
        <PanelCell label={tt('Passengers')} icon={<Users className="h-3.5 w-3.5" />} value={f.passengers} hint={tt('{0} bag{1}', f.bags, f.bags === '1' ? '' : 's')} invalid={!!errFor('passengers') || !!errFor('bags')}>
          <Counter label={tt('Passengers')} hint={tt('Everyone travelling')} value={Number(f.passengers) || 1} min={1} max={RENTAL_MAX_PASSENGERS} onChange={(n) => set({ passengers: String(n) })} />
          <Counter label={tt('Bags')} hint={tt('Suitcases and large bags')} value={Number(f.bags) || 0} min={0} max={RENTAL_MAX_BAGS} onChange={(n) => set({ bags: String(n) })} />
        </PanelCell>
      </div>
      {error && (
        <p className="mt-3 text-sm font-semibold text-rhodo-600" role="alert">
          {error.msg}
        </p>
      )}
      <div className="mt-4 flex flex-col-reverse items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <p className="flex items-center justify-center gap-1.5 text-xs text-ink-faint sm:justify-start">
          <Car className="h-3.5 w-3.5" aria-hidden /> {tt('Every vehicle comes with its driver · Fuel included')}
        </p>
        <Button type="submit" variant="accent" size={compact ? 'md' : 'lg'} className="sm:min-w-56">
          <Search className="h-5 w-5" /> {tt('Find vehicles')}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- results

function tripLine(t: RentalTripView) {
  return t.kind === 'HIRE'
    ? `${t.pickup.name} → ${t.dropoff.name} · ${longDate(t.pickupDate)} at ${t.pickupTime} to ${longDate(t.endDate)} (${t.days} day${t.days === 1 ? '' : 's'})`
    : `${t.pickup.name} → ${t.dropoff.name} · ${longDate(t.pickupDate)} at ${t.pickupTime} · about ${t.distanceKm} km`;
}

function OfferCard({ o, trip, onChoose }: { o: RentalOfferView; trip: RentalTripView; onChoose: () => void }) {
  return (
    <Card as="article" className="flex flex-col gap-4 p-5 sm:flex-row sm:items-stretch">
      <div className="flex h-20 w-full shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 sm:h-auto sm:w-28" aria-hidden>
        <Car className="h-10 w-10" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-extrabold text-ink">{tx('{0} with driver', o.categoryLabel)}</h3>
          {isTest(o) && <span className="rounded-full bg-marigold-50 px-2 py-0.5 text-[11px] font-bold text-marigold-700 ring-1 ring-marigold-200">{o.testInventory ? tt('Test') : tt('Sample')}</span>}
        </div>
        <p className="text-sm text-ink-soft">
          {o.vehicle} · {o.partnerName}
        </p>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-soft">
          <li className="flex items-center gap-1">
            <Users className="h-4 w-4" aria-hidden /> {tx('{0} seats', o.seats)}
          </li>
          <li className="flex items-center gap-1">
            <Briefcase className="h-4 w-4" aria-hidden /> {tx('{0} bags', o.bags)}
          </li>
          {o.airCon && (
            <li className="flex items-center gap-1">
              <Snowflake className="h-4 w-4" aria-hidden /> {tt('Air conditioning')}
            </li>
          )}
          {trip.kind === 'HIRE' && o.kmPerDay !== null && (
            <li className="flex items-center gap-1">
              <MapPin className="h-4 w-4" aria-hidden /> {tx('{0} km a day included', o.kmPerDay)}
            </li>
          )}
        </ul>
        <p className="mt-2 text-sm text-ink-soft">
          <Check className="mr-1 inline h-4 w-4 align-[-3px] text-emerald-600" aria-hidden />
          {o.inclusions.join(' · ')}
        </p>
        <p className="mt-1 text-xs text-ink-faint">{o.cancellation.summary[0]}</p>
      </div>
      <div className="flex shrink-0 flex-col justify-between gap-2 sm:w-44 sm:text-right">
        <div>
          <p className="text-2xl font-extrabold text-ink">{npr(o.price)}</p><Approx npr={o.price} />
          <p className="text-xs text-ink-faint">{o.pricePerDay !== null ? tt('{0} a day · whole hire', npr(o.pricePerDay)) : tt('Whole trip, one vehicle')}</p>
        </div>
        <Button variant="secondary" onClick={onChoose} className="w-full">
          {tt('Choose')} <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </Card>
  );
}

export function RentalsPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { available } = useRentalAvailability();
  const { meta } = useApp();
  const trip = useMemo(() => tripFromParams(params), [params]);
  const [result, setResult] = useState<RentalSearchResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  useSeo({ title: tt('Cars and vans with a driver'), description: tt('Airport transfers, one-way trips and vehicles by the day, with a driver, across Nepal.') });

  useEffect(() => {
    if (!trip || !available) return;
    setLoading(true);
    setError(null);
    setResult(null);
    api
      .rentalSearch(trip)
      .then(setResult)
      .catch((e) => setError(toApiError(e)))
      .finally(() => setLoading(false));
  }, [trip, available]);

  if (meta && !available) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <EmptyState icon={<Car className="h-8 w-8" />} title={tt('Vehicle rentals aren’t available right now')}>
          {tt('Please check again soon, or ask our support team to arrange a vehicle.')}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">{tt('Cars and vans with a driver')}</h1>
      <p className="mb-4 mt-1 text-ink-soft">{tt('Airport pickups, one-way trips between cities, or a vehicle and driver by the day.')}</p>
      <RentalSearchForm initial={trip} compact />
      <div className="mt-6" aria-live="polite">
        {loading && (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-40 rounded-3xl" />
            ))}
          </div>
        )}
        {error && (
          <Alert tone="error" title={tt('We couldn’t search vehicles')}>
            {error.message}
          </Alert>
        )}
        {result && (
          <>
            <h2 className="mb-1 text-lg font-bold text-ink">{tripLine(result.trip)}</h2>
            <p className="mb-4 text-sm text-ink-soft">
              {tx('{0} · {1} passenger{2}, {3} bag{4}', result.trip.kindLabel, result.trip.passengers, result.trip.passengers === 1 ? '' : 's', result.trip.bags, result.trip.bags === 1 ? '' : 's')}
            </p>
            {result.offers.some(isTest) && <RentalTestNote className="mb-4" sample={!result.offers.some((o) => o.testInventory)} />}
            {result.offers.length ? (
              <div className="space-y-3">
                {result.offers.map((o) => (
                  <OfferCard key={o.offerId} o={o} trip={result.trip} onChoose={() => navigate(`/rentals/checkout?offer=${o.offerId}`)} />
                ))}
              </div>
            ) : (
              <EmptyState icon={<Car className="h-8 w-8" />} title={tt('No vehicle for this trip')}>
                {tt('No partner has a vehicle free for these dates and this many passengers. Try another time, or fewer passengers per vehicle.')}
              </EmptyState>
            )}
            <p className="mt-4 text-xs text-ink-faint">{tt('Prices are for one vehicle with its driver for the whole trip, and include our service fee. What is paid on the spot (parking, permits, extra kilometres on a hire) is listed at checkout.')}</p>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- checkout

const NAME = /^[A-Za-z][A-Za-z .'-]*$/;

export function RentalCheckoutPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const offerId = params.get('offer') ?? '';
  const { user } = useApp();
  const [data, setData] = useState<{ trip: RentalTripView; offer: RentalOfferView } | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [lead, setLead] = useState({ title: 'Mr', firstName: '', lastName: '' });
  const [pickup, setPickup] = useState({ address: '', dropoff: '', flight: '', notes: '' });
  const [contact, setContact] = useState({ name: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  useSeo({ title: tt('Passenger and payment'), index: false });

  useEffect(() => {
    if (!offerId) return;
    api
      .rentalOffer(offerId)
      .then(setData)
      .catch((e) => setLoadError(toApiError(e)));
  }, [offerId]);
  useEffect(() => {
    if (user) setContact((c) => ({ name: c.name || user.fullName, email: c.email || user.email, phone: c.phone || (user.phone ?? '') }));
  }, [user]);

  if (!offerId) return <Navigate to="/rentals" replace />;
  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('This offer has expired')} action={<Link to="/rentals" className="font-semibold underline">{tt('Search again')}</Link>}>
          {loadError.message}
        </Alert>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6" aria-busy="true">
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  }
  const { trip, offer } = data;
  const backTo = `/rentals?${rentalQueryString({ kind: trip.kind, pickup: trip.pickup.code, dropoff: trip.dropoff.code, pickupDate: trip.pickupDate, pickupTime: trip.pickupTime, endDate: trip.endDate, passengers: trip.passengers, bags: trip.bags })}`;
  const airport = rentalPlace(trip.pickup.code)?.kind === 'AIRPORT';
  const payable = coupon ? coupon.priceAfter : offer.price;

  const validate = () => {
    const e: Record<string, string> = {};
    if (!NAME.test(lead.firstName.trim())) e.firstName = 'English letters only';
    if (!NAME.test(lead.lastName.trim())) e.lastName = 'English letters only';
    if (pickup.address.trim().length < 5) e.address = airport ? 'Say where to meet, e.g. the arrivals hall' : 'Give the hotel or street address';
    if (pickup.flight.trim() && !/^[A-Za-z0-9]{2}\s?\d{1,4}[A-Za-z]?$/.test(pickup.flight.trim())) e.flight = 'A flight number such as U4 601';
    if (contact.name.trim().length < 2) e['c.name'] = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) e['c.email'] = 'Enter a valid email: the voucher is sent here';
    if (!/^(\+?977)?9\d{9}$|^\+?\d{8,15}$/.test(contact.phone.replace(/[\s-]/g, ''))) e['c.phone'] = 'Enter a valid mobile number: the driver may call it';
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
      const res = await api.createRentalBooking(
        {
          offerId,
          lead: { title: lead.title, firstName: lead.firstName.trim(), lastName: lead.lastName.trim() },
          pickupAddress: pickup.address.trim(),
          dropoffAddress: pickup.dropoff.trim() || null,
          flightNumber: pickup.flight.trim() || null,
          notes: pickup.notes.trim() || null,
          contact: { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() },
          ...(coupon ? { couponCode: coupon.code } : {}),
        },
        key,
      );
      navigate(`/booking/${res.booking.reference}`, { replace: true });
    } catch (e) {
      setKey(newIdempotencyKey());
      const err = toApiError(e);
      setError(err);
      if (err.code === 'FARE_CHANGED') setCoupon(null);
      setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    } finally {
      setSubmitting(false);
    }
  };

  const inv = (k: string) => ({ invalid: !!errors[k], 'aria-invalid': !!errors[k] || undefined });
  const changed = error?.code === 'FARE_CHANGED' ? (error.details as { newTotal?: number } | undefined)?.newTotal : undefined;
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Other vehicles')}
      </Link>
      <h1 className="mb-4 text-2xl font-extrabold text-ink sm:text-3xl">{tt('Pickup details')}</h1>
      {isTest(offer) && <RentalTestNote className="mb-4" sample={!offer.testInventory} single />}
      {error && (
        <Alert
          tone="error"
          className="mb-4"
          title={error.code === 'FARE_CHANGED' ? tt('The price has changed') : error.code === 'COUPON_NOT_VALID' ? tt('Your promo code can’t be used') : error.code === 'OFFER_EXPIRED' || error.code === 'ROOM_UNAVAILABLE' ? tt('This vehicle is no longer available') : tt('Please check the details')}
        >
          {error.code === 'FARE_CHANGED' && changed !== undefined ? <>{tx('The rental company’s price is now {0}. Press the button again to book at the new price, or go back to compare vehicles.', npr(changed))}</> : error.message}
          {(error.code === 'OFFER_EXPIRED' || error.code === 'ROOM_UNAVAILABLE') && (
            <>
              {' '}
              <Link to={backTo} className="font-semibold underline">
                {tt('Search again')}
              </Link>
            </>
          )}
        </Alert>
      )}
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-5">
          <Card as="section" className="p-5 sm:p-6">
            <h2 className="mb-1 flex items-center gap-2 font-bold text-ink">
              <UserRound className="h-5 w-5 text-brand-600" /> {tt('Lead passenger')}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">{tt('The driver asks for this person at pickup.')}</p>
            <div className="grid gap-4 sm:grid-cols-[110px_1fr_1fr]">
              <Field label={tt('Title')} htmlFor="l-title">
                <Select id="l-title" value={lead.title} onChange={(e) => setLead({ ...lead, title: e.target.value })}>
                  {['Mr', 'Mrs', 'Ms', 'Miss'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </Select>
              </Field>
              <Field label={tt('First name')} htmlFor="l-first" error={errors.firstName}>
                <Input id="l-first" autoComplete="given-name" value={lead.firstName} {...inv('firstName')} onChange={(e) => setLead({ ...lead, firstName: e.target.value })} />
              </Field>
              <Field label={tt('Last name')} htmlFor="l-last" error={errors.lastName}>
                <Input id="l-last" autoComplete="family-name" value={lead.lastName} {...inv('lastName')} onChange={(e) => setLead({ ...lead, lastName: e.target.value })} />
              </Field>
            </div>
          </Card>

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="mb-1 flex items-center gap-2 font-bold text-ink">
              <MapPin className="h-5 w-5 text-brand-600" /> {tt('Where to meet')}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">
              {tx('Pickup at {0}, {1} at {2}.', trip.pickup.name, longDate(trip.pickupDate), trip.pickupTime)}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={airport ? tt('Meeting point at the airport') : tt('Pickup address')} htmlFor="p-addr" error={errors.address} hint={airport ? tt('e.g. Arrivals hall, international terminal') : tt('Hotel name or street address')}>
                <Input id="p-addr" value={pickup.address} {...inv('address')} onChange={(e) => setPickup({ ...pickup, address: e.target.value })} />
              </Field>
              {airport ? (
                <Field label={tt('Arriving flight (optional)')} htmlFor="p-flight" error={errors.flight} hint={tt('So the driver can follow a delay')}>
                  <Input id="p-flight" className="uppercase" maxLength={8} value={pickup.flight} {...inv('flight')} onChange={(e) => setPickup({ ...pickup, flight: e.target.value })} />
                </Field>
              ) : (
                <div />
              )}
              <Field label={tt('Drop-off address in {0} (optional)', rentalPlace(trip.dropoff.code)?.city ?? trip.dropoff.name)} htmlFor="p-drop">
                <Input id="p-drop" value={pickup.dropoff} onChange={(e) => setPickup({ ...pickup, dropoff: e.target.value })} />
              </Field>
              <Field label={tt('Notes for the driver (optional)')} htmlFor="p-notes" hint={tt('Child seats, a stop on the way, a sign with a name…')}>
                <textarea id="p-notes" rows={2} maxLength={500} value={pickup.notes} onChange={(e) => setPickup({ ...pickup, notes: e.target.value })} className="w-full rounded-xl border border-line-strong p-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100" />
              </Field>
            </div>
          </Card>

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">{tt('Contact details')}</h2>
            <p className="mb-5 text-sm text-ink-soft">{tt('We send the voucher and the driver’s details here. The driver may call this number.')}</p>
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
            <div className="mt-5 flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-faint">{tx('Next: you pay {0}; we confirm the vehicle with the rental company straight after.', npr(changed ?? payable))}</p>
              <Button type="submit" variant="accent" size="lg" loading={submitting} className="w-full sm:w-auto">
                <Lock className="h-4 w-4" /> {submitting ? tt('Checking the price…') : tt('Continue to payment')}
              </Button>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <p className="flex items-center gap-2 font-bold text-ink">
              <Car className="h-5 w-5 text-brand-600" aria-hidden /> {tx('{0} with driver', offer.categoryLabel)}
            </p>
            <p className="text-sm text-ink-soft">
              {tx('{0} · {1} seats, {2} bags', offer.vehicle, offer.seats, offer.bags)}
            </p>
            <p className="text-sm text-ink-soft">{offer.partnerName}</p>
            <p className="mt-3 flex items-start gap-1.5 text-sm text-ink-soft">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {trip.pickup.name} → {trip.dropoff.name}
            </p>
            <p className="mt-1 flex items-start gap-1.5 text-sm text-ink-soft">
              <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {tx('{0} at {1}{2}', longDate(trip.pickupDate), trip.pickupTime, trip.kind === 'HIRE' ? tt(' to {0} ({1} day{2})', longDate(trip.endDate), trip.days, trip.days === 1 ? '' : 's') : '')}
            </p>
            <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm text-ink-soft">
              <div className="flex justify-between gap-3">
                <span>{trip.kind === 'HIRE' ? tt('Vehicle and driver, {0} day{1}', trip.days, trip.days === 1 ? '' : 's') : tt('Vehicle and driver')}</span>
                <span className="tabular">{npr(offer.price)}</span>
              </div>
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
            <PromoCodeBox className="mt-4" trip={{ rental: { offerId } }} email={contact.email} applied={coupon} onChange={setCoupon} />
          </Card>
          <Card className="p-5 text-sm">
            <h2 className="mb-2 font-bold text-ink">{tt('Included')}</h2>
            <ul className="space-y-1 text-ink-soft">
              {offer.inclusions.map((x) => (
                <li key={x} className="flex gap-1.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> {x}
                </li>
              ))}
            </ul>
            <h2 className="mb-2 mt-4 font-bold text-ink">{tt('Paid on the spot or not included')}</h2>
            <ul className="space-y-1 text-ink-soft">
              {offer.exclusions.map((x) => (
                <li key={x} className="flex gap-1.5">
                  <X className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" aria-hidden /> {x}
                </li>
              ))}
            </ul>
            {(trip.kind === 'HIRE' || offer.driver.note) && (
              <p className="mt-3 flex gap-1.5 text-ink-soft">
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {trip.kind === 'HIRE' ? tt('The driver drives up to {0} hours a day.', offer.driver.hoursPerDay) : ''}
                {offer.driver.note ? ` ${offer.driver.note}` : ''}
              </p>
            )}
            <h2 className="mb-2 mt-4 font-bold text-ink">{tt('Cancelling')}</h2>
            <ul className="space-y-1 text-ink-soft">
              {offer.cancellation.summary.map((s) => (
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

/** The rental on a booking: the trip, the vehicle and partner, the pickup details, the driver and the terms. */
export function RentalBookingPanel({ b, r }: { b: BookingSummary; r: RentalBookingDetails }) {
  const cancelled = !!r.cancelledAt || ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status);
  const t = r.trip;
  return (
    <Card as="section" className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold text-ink">
            <Car className="h-5 w-5 text-brand-600" /> {tx('{0} with driver', r.categoryLabel)}
          </h2>
          <p className="mt-1 text-sm text-ink-soft">
            {tx('{0} · {1} seats · {2}{3}', r.vehicle, r.seats, r.partnerName, r.partnerPhone ? tt(' ({0})', r.partnerPhone) : '')}
          </p>
        </div>
        {(r.testInventory || r.sample) && <span className="rounded-full bg-marigold-50 px-2.5 py-0.5 text-xs font-bold text-marigold-700 ring-1 ring-marigold-200">{tx('{0} · no real vehicle', r.testInventory ? tt('Test supplier') : tt('Sample partner'))}</span>}
      </div>
      <div className="grid gap-3 rounded-2xl bg-cloud p-4 text-sm ring-1 ring-line sm:grid-cols-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Pickup')}</p>
          <p className="font-bold text-ink">{longDate(t.pickupDate)}</p>
          <p className="text-ink-soft">
            {t.pickupTime} · {t.pickup.name}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{t.kind === 'HIRE' ? tt('Ends') : tt('Drop-off')}</p>
          <p className="font-bold text-ink">{t.kind === 'HIRE' ? longDate(t.endDate) : t.dropoff.name}</p>
          <p className="text-ink-soft">{t.kind === 'HIRE' ? tt('{0} · {1} day{2}', t.dropoff.name, t.days, t.days === 1 ? '' : 's') : tt('about {0} km', t.distanceKm)}</p>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Confirmation')}</p>
          <p className="font-mono font-bold text-ink">{r.confirmation ?? tt('After payment')}</p>
        </div>
      </div>
      <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink-faint">{tt('Lead passenger')}</dt>
          <dd className="font-semibold text-ink">
            {tx('{0} · {1} passenger{2}, {3} bag{4}', r.leadTraveller, t.passengers, t.passengers === 1 ? '' : 's', t.bags, t.bags === 1 ? '' : 's')}
          </dd>
        </div>
        <div>
          <dt className="text-ink-faint">{tt('Pickup address')}</dt>
          <dd className="font-semibold text-ink">
            {r.pickupAddress}
            {r.flightNumber ? tt(' · flight {0}', r.flightNumber) : ''}
          </dd>
        </div>
        {r.dropoffAddress && (
          <div>
            <dt className="text-ink-faint">{tt('Drop-off address')}</dt>
            <dd className="font-semibold text-ink">{r.dropoffAddress}</dd>
          </div>
        )}
        {r.notes && (
          <div>
            <dt className="text-ink-faint">{tt('Notes for the driver')}</dt>
            <dd className="font-semibold text-ink">{r.notes}</dd>
          </div>
        )}
      </dl>
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Your driver')}</h3>
      {r.driver ? (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink">
          <span className="flex items-center gap-1.5 font-semibold">
            <UserRound className="h-4 w-4 text-ink-faint" /> {r.driver.name ?? tt('Named at pickup')}
          </span>
          {r.driver.phone && (
            <a href={`tel:${r.driver.phone}`} className="flex items-center gap-1.5 font-semibold text-brand-700 underline">
              <Phone className="h-4 w-4" /> {r.driver.phone}
            </a>
          )}
          {r.driver.vehicleNumber && <span className="font-mono">{r.driver.vehicleNumber}</span>}
        </p>
      ) : (
        <p className="text-sm text-ink-soft">{['TICKETED'].includes(b.status) ? tt('The rental company names the driver and vehicle before pickup; we’ll email you as soon as it does.') : tt('Named once the rental is confirmed.')}</p>
      )}
      <div className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <h3 className="mb-2 font-bold text-ink">{tt('Included')}</h3>
          <ul className="space-y-1 text-ink-soft">
            {r.inclusions.map((x) => (
              <li key={x}>{x}</li>
            ))}
            {t.kind === 'HIRE' && (
              <li>
                {tx('Driver up to {0} hours a day{1}', r.driverTerms.hoursPerDay, r.kmPerDay ? tt(', {0} km a day', r.kmPerDay) : '')}
              </li>
            )}
          </ul>
        </div>
        <div>
          <h3 className="mb-2 font-bold text-ink">{tt('Paid on the spot or not included')}</h3>
          <ul className="space-y-1 text-ink-soft">
            {r.exclusions.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      </div>
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Cancelling')}</h3>
      {cancelled ? (
        <p className="text-sm text-ink-soft">{tt('This rental has been cancelled.')}</p>
      ) : (
        <ul className="space-y-1 text-sm text-ink-soft">
          {r.cancellation.summary.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export const rentalSearchAgain = (r: RentalBookingDetails | null | undefined) =>
  r
    ? `/rentals?${rentalQueryString({ kind: r.trip.kind, pickup: r.trip.pickup.code, dropoff: r.trip.dropoff.code, pickupDate: r.trip.pickupDate, pickupTime: r.trip.pickupTime, endDate: r.trip.endDate, passengers: r.trip.passengers, bags: r.trip.bags })}`
    : '/rentals';
