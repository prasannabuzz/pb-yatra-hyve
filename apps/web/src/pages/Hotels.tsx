import { PhoneInput, Approx } from '../components/Market';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, BedDouble, Check, Clock, Coffee, Lock, MapPin, Phone, SearchX, ShieldCheck, Star, UserRound, X } from 'lucide-react';
import { BOARD_LABELS, roomsLabel, type BoardType, type BookingSummary, type CouponCheck, type HotelBookingDetails, type HotelCancellationPolicy, type HotelRateCheck, type HotelRateView, type HotelRatesResponse, type HotelSearchResponse, type HotelSummaryView } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { HotelSearchForm, HotelTestNote, hotelQueryFrom, hotelQueryString, useHotelAvailability } from '../components/HotelSearchForm';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, Button, Card, Checkbox, EmptyState, Field, Input, Segmented, Select, Skeleton } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useApp } from '../lib/app-context';
import { fmtDate, newIdempotencyKey, npr } from '../lib/format';
import { useSeo } from '../lib/cms';

import { tt, tx } from '../lib/i18n';
/** Hotels on the consumer site (6.4): results, the hotel page with its rooms, checkout, and the stay on a booking. */

const toApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong'));
/** The supplier's address often ends with the city already. */
const withCity = (address: string, city: string) => (address.toLowerCase().includes(city.toLowerCase()) ? address : `${address}, ${city}`);
const longDate = (d: string) => fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export function Stars({ n, className }: { n: number; className?: string }) {
  if (!n) return null;
  return (
    <span className={cx('inline-flex items-center gap-0.5 text-marigold-500', className)} aria-label={tt('{0}-star hotel', n)} role="img">
      {Array.from({ length: n }, (_, i) => (
        <Star key={i} className="h-3.5 w-3.5 fill-current" aria-hidden />
      ))}
    </span>
  );
}

/** The cancellation terms in plain words, green while free cancellation lasts. */
export function CancellationTerms({ c, className }: { c: HotelCancellationPolicy; className?: string }) {
  return (
    <ul className={cx('space-y-1 text-sm text-ink-soft', className)}>
      {c.summary.map((l, i) => (
        <li key={i} className="flex gap-1.5">
          {i === 0 && c.freeUntil ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden />}
          <span className={cx(i === 0 && c.freeUntil && 'font-semibold text-emerald-700')}>{l}</span>
        </li>
      ))}
    </ul>
  );
}

function HotelCard({ h, onChoose }: { h: HotelSummaryView; onChoose: () => void }) {
  return (
    <Card as="article" className="overflow-hidden">
      <div className="flex flex-col sm:flex-row">
        {h.photo ? <img src={h.photo} alt="" className="h-44 w-full object-cover sm:h-auto sm:w-56" loading="lazy" /> : <div className="h-44 w-full bg-mist sm:h-auto sm:w-56" />}
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 p-4 sm:flex-row sm:p-5">
          <div className="min-w-0 space-y-1.5">
            <h2 className="text-lg font-extrabold text-ink">
              <button type="button" onClick={onChoose} className="text-left hover:underline">
                {h.name}
              </button>
            </h2>
            <p className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
              <Stars n={h.stars} />
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" aria-hidden /> {h.area ? tt('{0}, ', h.area) : ''}
                {h.city}
              </span>
              {h.guestRating !== null && <span className="rounded-md bg-brand-700 px-1.5 py-0.5 text-xs font-bold text-white">{h.guestRating.toFixed(1)}</span>}
              {h.testInventory && <span className="rounded-md bg-marigold-100 px-1.5 py-0.5 text-[11px] font-bold text-marigold-700">{tt('Test')}</span>}
            </p>
            <p className="text-sm text-ink-soft">{h.amenities.slice(0, 4).join(' · ')}</p>
            <p className="flex flex-wrap gap-2 text-xs font-semibold">
              {h.freeCancellation && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 ring-1 ring-emerald-200">{tt('Free cancellation available')}</span>}
              {h.boards.includes('BED_AND_BREAKFAST') && <span className="rounded-full bg-mist px-2 py-0.5 text-ink-soft">{tt('Breakfast options')}</span>}
            </p>
          </div>
          <div className="flex shrink-0 flex-row items-center justify-between gap-3 border-t border-line pt-3 sm:w-40 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
            <div className="sm:text-right">
              <p className="text-xs text-ink-faint">{tt('from')}</p>
              <p className="text-2xl font-extrabold text-ink">{npr(h.priceFrom)}</p><Approx npr={h.priceFrom} />
              <p className="text-xs text-ink-faint">{tx('{0} · taxes included', BOARD_LABELS[h.priceFromBoard])}</p>
            </div>
            <Button variant="accent" onClick={onChoose}>
              {tt('See rooms')}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

type Sort = 'price' | 'stars' | 'rating';

/** /hotels?dest=KTM&in=…&out=…&rooms=2: hotels for the stay. */
export function HotelResultsPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const query = useMemo(() => hotelQueryFrom(params), [params]);
  const { available } = useHotelAvailability();
  const { meta } = useApp();
  const [data, setData] = useState<HotelSearchResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [sort, setSort] = useState<Sort>('price');
  const [freeCancel, setFreeCancel] = useState(false);
  const [breakfast, setBreakfast] = useState(false);
  const [minStars, setMinStars] = useState(0);
  useSeo({ title: data?.destination ? tt('Hotels in {0}', data.destination.name) : tt('Hotels'), index: !query });

  useEffect(() => {
    if (!query) return;
    let live = true;
    setData(null);
    setError(null);
    api
      .hotelSearch(query)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(toApiError(e)));
    return () => {
      live = false;
    };
  }, [query]);

  const list = useMemo(() => {
    const all = (data?.hotels ?? []).filter((h) => (!freeCancel || h.freeCancellation) && (!breakfast || h.boards.some((b) => b !== 'ROOM_ONLY')) && h.stars >= minStars);
    return [...all].sort((a, b) => (sort === 'price' ? a.priceFrom - b.priceFrom : sort === 'stars' ? b.stars - a.stars || a.priceFrom - b.priceFrom : (b.guestRating ?? 0) - (a.guestRating ?? 0) || a.priceFrom - b.priceFrom));
  }, [data, sort, freeCancel, breakfast, minStars]);

  if (meta && !available) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="info" title={tt('Hotels aren’t available right now')}>
          {tt('Please check back soon.')}
        </Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <h1 className="mb-1 text-2xl font-extrabold text-ink sm:text-3xl">{data?.destination ? tt('Hotels in {0}', data.destination.name) : tt('Hotels')}</h1>
      {query && (
        <p className="mb-4 text-ink-soft">
          {fmtDate(query.checkIn)} – {fmtDate(query.checkOut)}
          {data ? tt(' · {0} night{1}', data.nights, data.nights === 1 ? '' : 's') : ''} · {roomsLabel(query.rooms)}
        </p>
      )}
      <HotelSearchForm initial={query} compact />
      {!query ? null : error ? (
        <Alert tone="error" className="mt-6" title={error.code === 'PRODUCT_UNAVAILABLE' ? tt('Hotels aren’t available right now') : tt('We couldn’t search hotels')}>
          {error.message}
        </Alert>
      ) : !data ? (
        <div className="mt-6 space-y-4" aria-busy="true" aria-label={tt('Searching hotels')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-44 rounded-3xl" />
          ))}
        </div>
      ) : !data.hotels.length ? (
        <div className="mt-6">
          <EmptyState icon={<SearchX className="h-6 w-6" />} title={tt('No rooms for this stay')}>
            {tt('Try other dates, fewer guests per room, or another city.')}
          </EmptyState>
        </div>
      ) : (
        <>
          {data.hotels.some((h) => h.testInventory) && <HotelTestNote className="mt-5" />}
          {data.providerErrors.length > 0 && (
            <Alert tone="warning" className="mt-4" title={tt('Some results may be missing')}>
              {tt('One of our suppliers didn’t answer. The hotels below are still bookable.')}
            </Alert>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-soft">
              {tx('{0} hotel{1} · price for the whole stay, every room', <b className="text-ink">{list.length}</b>, list.length === 1 ? '' : 's')}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Checkbox checked={freeCancel} onChange={setFreeCancel}>
                {tt('Free cancellation')}
              </Checkbox>
              <Checkbox checked={breakfast} onChange={setBreakfast}>
                {tt('Meals included')}
              </Checkbox>
              <Select aria-label={tt('Star rating')} value={minStars} onChange={(e) => setMinStars(Number(e.target.value))} className="h-9 w-auto py-1 text-sm">
                <option value={0}>{tt('Any stars')}</option>
                <option value={3}>{tt('3 stars and up')}</option>
                <option value={4}>{tt('4 stars and up')}</option>
                <option value={5}>{tt('5 stars')}</option>
              </Select>
              <Segmented size="sm" label={tt('Sort by')} value={sort} onChange={setSort} options={[{ value: 'price', label: tt('Cheapest') }, { value: 'stars', label: tt('Stars') }, { value: 'rating', label: tt('Guest rating') }]} />
            </div>
          </div>
          <div className="mt-4 space-y-4">
            {list.map((h) => (
              <HotelCard key={`${h.supplier}:${h.hotelId}`} h={h} onChoose={() => navigate(`/hotels/${encodeURIComponent(h.hotelId)}?${hotelQueryString(query)}`)} />
            ))}
            {!list.length && <p className="text-sm text-ink-soft">{tt('No hotel matches these filters.')}</p>}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- hotel page

function RateRow({ r, onChoose }: { r: HotelRateView; onChoose: () => void }) {
  return (
    <li className="grid gap-3 py-4 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
      <div>
        <p className="flex items-center gap-1.5 text-sm font-bold text-ink">
          <Coffee className="h-4 w-4 text-brand-600" aria-hidden /> {r.boardLabel}
        </p>
        {r.payAtHotel && (
          <p className="mt-1 text-xs text-ink-faint">
            {tx('Plus {0} {1} city tax, paid at the hotel', r.payAtHotel.currency, r.payAtHotel.amount)}
          </p>
        )}
        {r.roomsLeft !== null && r.roomsLeft <= 3 && <p className="mt-1 text-xs font-bold text-rhodo-600">{tx('Only {0} left at this price', r.roomsLeft)}</p>}
      </div>
      <div>
        <p className={cx('text-sm font-bold', r.refundable ? 'text-emerald-700' : 'text-ink')}>{r.refundable ? (r.cancellation.freeUntil ? tt('Free cancellation') : tt('Refundable with a charge')) : tt('Non-refundable')}</p>
        <CancellationTerms c={r.cancellation} className="mt-1 text-xs" />
      </div>
      <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
        <div className="sm:text-right">
          <p className="text-xl font-extrabold text-ink">{npr(r.price)}</p><Approx npr={r.price} />
          <p className="text-xs text-ink-faint">{tx('{0} a night · taxes included', npr(r.pricePerNight))}</p>
        </div>
        <Button variant="accent" onClick={onChoose}>
          {tt('Reserve')}
        </Button>
      </div>
    </li>
  );
}

/** /hotels/:hotelId?dest=…: the hotel, its photos, amenities and rules, and every room and rate for the stay. */
export function HotelPage() {
  const navigate = useNavigate();
  const { hotelId = '' } = useParams();
  const [params] = useSearchParams();
  const query = useMemo(() => hotelQueryFrom(params), [params]);
  const [data, setData] = useState<HotelRatesResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [photo, setPhoto] = useState(0);
  useSeo({ title: data?.hotel.name ?? tt('Hotel'), index: false });

  useEffect(() => {
    if (!query) return;
    let live = true;
    setData(null);
    setError(null);
    api
      .hotelRates(hotelId, query)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(toApiError(e)));
    return () => {
      live = false;
    };
  }, [hotelId, query]);

  const rooms = useMemo(() => {
    const m = new Map<string, HotelRateView[]>();
    for (const r of data?.rates ?? []) m.set(r.roomName, [...(m.get(r.roomName) ?? []), r]);
    return [...m.entries()].map(([name, rates]) => ({ name, beds: rates[0].beds, rates: rates.sort((a, b) => a.price - b.price) })).sort((a, b) => a.rates[0].price - b.rates[0].price);
  }, [data]);

  if (!query) return <Navigate to="/hotels" replace />;
  const back = `/hotels?${hotelQueryString(query)}`;
  if (error) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('We couldn’t load this hotel')} action={<Link to={back} className="font-semibold underline">{tt('Back to hotels')}</Link>}>
          {error.message}
        </Alert>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-6 sm:px-6" aria-busy="true" aria-label={tt('Loading the hotel')}>
        <Skeleton className="h-72 rounded-3xl" />
        <Skeleton className="h-40 rounded-3xl" />
      </div>
    );
  }
  const h = data.hotel;
  const current = h.photos[photo] ?? h.photos[0];
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Link to={back} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Other hotels')}
      </Link>
      <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">{h.name}</h1>
      <p className="mb-4 mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
        <Stars n={h.stars} />
        <span className="inline-flex items-center gap-1">
          <MapPin className="h-3.5 w-3.5" aria-hidden /> {withCity(h.address, h.city)}
        </span>
        {h.guestRating !== null && <span className="rounded-md bg-brand-700 px-1.5 py-0.5 text-xs font-bold text-white">{h.guestRating.toFixed(1)} / 10</span>}
      </p>
      {h.testInventory && <HotelTestNote className="mb-4" />}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-3">
          {current && <img src={current.url} alt={current.caption ?? h.name} className="aspect-[16/9] w-full rounded-3xl object-cover ring-1 ring-line" />}
          {h.photos.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label={tt('Photos')}>
              {h.photos.map((p, i) => (
                <button key={i} type="button" onClick={() => setPhoto(i)} aria-label={p.caption ?? tt('Photo {0}', i + 1)} aria-pressed={i === photo} className={cx('shrink-0 overflow-hidden rounded-xl ring-2', i === photo ? 'ring-brand-600' : 'ring-transparent')}>
                  <img src={p.url} alt="" className="h-16 w-24 object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
        <Card className="space-y-4 p-5">
          <p className="text-sm text-ink-soft">{h.description}</p>
          <div>
            <h2 className="mb-2 text-sm font-bold text-ink">{tt('Amenities')}</h2>
            <ul className="grid grid-cols-2 gap-1 text-sm text-ink-soft">
              {h.amenities.map((a) => (
                <li key={a} className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden /> {a}
                </li>
              ))}
            </ul>
          </div>
          <p className="flex items-center gap-1.5 text-sm text-ink-soft">
            <Clock className="h-4 w-4 text-brand-600" aria-hidden /> {tx('Check-in from {0} · check-out until {1}', h.checkInFrom, h.checkOutUntil)}
          </p>
        </Card>
      </div>

      <h2 className="mb-1 mt-8 text-xl font-extrabold text-ink">{tt('Rooms for your stay')}</h2>
      <p className="mb-4 text-sm text-ink-soft">
        {tx('{0} – {1} · {2} night{3} · {4}. Prices are for the whole stay, every room.', longDate(query.checkIn), longDate(query.checkOut), data.nights, data.nights === 1 ? '' : 's', roomsLabel(query.rooms))}
      </p>
      {!rooms.length ? (
        <EmptyState icon={<BedDouble className="h-6 w-6" />} title={tt('No rooms left for this stay')}>
          {tt('Try other dates or fewer guests per room.')}
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {rooms.map((room) => (
            <Card as="section" key={room.name} className="p-5">
              <h3 className="flex flex-wrap items-baseline gap-2 font-bold text-ink">
                {query.rooms.length > 1 ? tt('{0} × ', query.rooms.length) : ''}
                {room.name}
                {room.beds && <span className="text-sm font-normal text-ink-soft">· {room.beds}</span>}
              </h3>
              <ul className="divide-y divide-line">
                {room.rates.map((r) => (
                  <RateRow key={r.offerId} r={r} onChoose={() => navigate(`/hotels/checkout?${new URLSearchParams({ offer: r.offerId, back: `${encodeURIComponent(hotelId)}?${hotelQueryString(query)}` })}`)} />
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
      {h.policies.length > 0 && (
        <Card as="section" className="mt-6 p-5">
          <h2 className="mb-2 font-bold text-ink">{tt('House rules')}</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
            {h.policies.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- checkout

const TITLES = ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr'];
const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
type Guest = { title: string; firstName: string; lastName: string };

/** /hotels/checkout?offer=…: the rate check, a lead guest per room, contact, promo code, then pay. */
export function HotelCheckoutPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const offerId = params.get('offer');
  const back = params.get('back');
  const { user } = useApp();
  const [check, setCheck] = useState<HotelRateCheck | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [nationality, setNationality] = useState('NP');
  const [requests, setRequests] = useState('');
  const [contact, setContact] = useState({ name: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '' });
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  useSeo({ title: tt('Guests and payment'), index: false });

  useEffect(() => {
    if (!offerId) return;
    api
      .hotelCheck(offerId)
      .then((r) => {
        setCheck(r);
        setGuests(r.query.rooms.map(() => ({ title: 'Mr', firstName: '', lastName: '' })));
      })
      .catch((e) => setLoadError(toApiError(e)));
  }, [offerId]);
  useEffect(() => {
    if (user) setContact((c) => ({ name: c.name || user.fullName, email: c.email || user.email, phone: c.phone || (user.phone ?? '') }));
  }, [user]);

  if (!offerId) return <Navigate to="/hotels" replace />;
  const backTo = `/hotels${back ? `/${back}` : ''}`;
  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('This room is no longer available')} action={<Link to={backTo} className="font-semibold underline">{tt('Choose another room')}</Link>}>
          {loadError.message}
        </Alert>
      </div>
    );
  }
  if (!check) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6" aria-busy="true">
        <p className="mb-3 text-sm text-ink-soft">{tt('Checking the rate with the hotel…')}</p>
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  }
  const { hotel: h, rate: r, query: q } = check;
  const payable = coupon ? coupon.priceAfter : r.price;
  const update = (i: number, g: Partial<Guest>) => {
    setGuests((list) => list.map((x, j) => (j === i ? { ...x, ...g } : x)));
    setErrors({});
  };

  const validate = () => {
    const e: Record<string, string> = {};
    guests.forEach((g, i) => {
      if (!NAME.test(g.firstName.trim())) e[`g${i}.firstName`] = 'English letters only, as on the photo ID';
      if (!NAME.test(g.lastName.trim())) e[`g${i}.lastName`] = 'English letters only, as on the photo ID';
    });
    if (!/^[A-Za-z]{2}$/.test(nationality.trim())) e.nationality = '2-letter code, e.g. NP';
    if (contact.name.trim().length < 2) e['c.name'] = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) e['c.email'] = 'Enter a valid email: the voucher is sent here';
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
      const res = await api.createHotelBooking(
        {
          offerId: r.offerId,
          rooms: guests.map((g) => ({ leadGuest: { title: g.title, firstName: g.firstName.trim(), lastName: g.lastName.trim() } })),
          nationality: nationality.trim().toUpperCase(),
          specialRequests: requests.trim() || null,
          contact: { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() },
          ...(coupon ? { couponCode: coupon.code } : {}),
        },
        key,
      );
      navigate(`/booking/${res.booking.reference}`, { replace: true });
    } catch (e) {
      setKey(newIdempotencyKey());
      const err = toApiError(e);
      if (err.code === 'FARE_CHANGED') {
        // The hotel changed the price: show the new rate before anything is charged.
        api.hotelCheck(r.offerId).then(setCheck).catch(() => undefined);
      }
      setError(err);
      setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    } finally {
      setSubmitting(false);
    }
  };

  const inv = (k: string) => ({ invalid: !!errors[k], 'aria-invalid': !!errors[k] || undefined });
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Other rooms')}
      </Link>
      <h1 className="mb-4 text-2xl font-extrabold text-ink sm:text-3xl">{tt('Who’s staying?')}</h1>
      {h.testInventory && <HotelTestNote className="mb-4" />}
      {check.priceChanged && (
        <Alert tone="warning" className="mb-4" title={tt('The hotel changed the price')}>
          {tx('It was {0} when you searched; it’s now {1}. Nothing has been charged.', npr(check.previousPrice), <b>{npr(r.price)}</b>)}
        </Alert>
      )}
      {error && (
        <Alert tone="error" className="mb-4" title={error.code === 'COUPON_NOT_VALID' ? tt('Your promo code can’t be used') : error.code === 'FARE_CHANGED' ? tt('The price has changed') : tt('Please check the details')}>
          {error.message}
        </Alert>
      )}
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-5">
          <Card as="section" className="p-5 sm:p-6">
            <h2 className="mb-1 flex items-center gap-2 font-bold text-ink">
              <UserRound className="h-5 w-5 text-brand-600" /> {tx('Lead guest{0}', guests.length > 1 ? tt(' for each room') : '')}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">{tt('The hotel looks for this name at check-in. Bring a photo ID (a passport outside Nepal and India).')}</p>
            <div className="space-y-4">
              {guests.map((g, i) => (
                <fieldset key={i}>
                  {guests.length > 1 && (
                    <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">
                      {tx('Room {0} · {1} adult{2}{3}', i + 1, q.rooms[i].adults, q.rooms[i].adults === 1 ? '' : 's', q.rooms[i].childAges.length ? tt(', {0} child{1}', q.rooms[i].childAges.length, q.rooms[i].childAges.length === 1 ? '' : 'ren') : '')}
                    </legend>
                  )}
                  <div className="grid gap-4 sm:grid-cols-[110px_1fr_1fr]">
                    <Field label={tt('Title')} htmlFor={`g${i}-title`}>
                      <Select id={`g${i}-title`} value={g.title} onChange={(e) => update(i, { title: e.target.value })}>
                        {TITLES.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={tt('First name')} htmlFor={`g${i}-first`} error={errors[`g${i}.firstName`]}>
                      <Input id={`g${i}-first`} autoComplete={i === 0 ? 'given-name' : 'off'} value={g.firstName} {...inv(`g${i}.firstName`)} onChange={(e) => update(i, { firstName: e.target.value })} />
                    </Field>
                    <Field label={tt('Last name')} htmlFor={`g${i}-last`} error={errors[`g${i}.lastName`]}>
                      <Input id={`g${i}-last`} autoComplete={i === 0 ? 'family-name' : 'off'} value={g.lastName} {...inv(`g${i}.lastName`)} onChange={(e) => update(i, { lastName: e.target.value })} />
                    </Field>
                  </div>
                </fieldset>
              ))}
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-[160px_1fr]">
              <Field label={tt('Nationality')} htmlFor="h-nat" error={errors.nationality} hint={tt('Of the lead guest')}>
                <Input id="h-nat" maxLength={2} className="uppercase" value={nationality} {...inv('nationality')} onChange={(e) => (setNationality(e.target.value), setErrors({}))} />
              </Field>
              <Field label={tt('Special requests (optional)')} htmlFor="h-req" hint={tt('Passed to the hotel; not guaranteed')}>
                <Input id="h-req" maxLength={500} placeholder={tt('e.g. a quiet room, late arrival')} value={requests} onChange={(e) => setRequests(e.target.value)} />
              </Field>
            </div>
          </Card>

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">{tt('Contact details')}</h2>
            <p className="mb-5 text-sm text-ink-soft">{tt('We send the voucher and any change from the hotel here.')}</p>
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
          </Card>

          <Card className="space-y-4 p-5 sm:p-6">
            <Checkbox id="agree" checked={agree} onChange={(v) => (setAgree(v), setErrors({}))} invalid={!!errors.agree}>
              {tt('I’ve read the room details and the cancellation terms, and the names match the guests’ photo IDs.')}
            </Checkbox>
            {errors.agree && <p className="text-sm font-medium text-rhodo-600">{errors.agree}</p>}
            <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-faint">{tx('Next: you pay {0}, then we confirm the room with the hotel straight away.', npr(payable))}</p>
              <Button type="submit" variant="accent" size="lg" loading={submitting} className="w-full sm:w-auto">
                <Lock className="h-4 w-4" /> {submitting ? tt('Checking the rate…') : tt('Continue to payment')}
              </Button>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="overflow-hidden">
            {h.photos[0] && <img src={h.photos[0].url} alt="" className="h-32 w-full object-cover" />}
            <div className="p-5">
              <p className="font-bold text-ink">{h.name}</p>
              <p className="flex items-center gap-2 text-sm text-ink-soft">
                <Stars n={h.stars} /> {h.city}
              </p>
              <div className="mt-3 space-y-1 text-sm text-ink-soft">
                <p>
                  {tx('{0} → {1} · {2} night{3}', <b className="text-ink">{longDate(q.checkIn)}</b>, <b className="text-ink">{longDate(q.checkOut)}</b>, check.nights, check.nights === 1 ? '' : 's')}
                </p>
                <p>
                  {q.rooms.length} × {r.roomName}
                  {r.beds ? tt(' ({0})', r.beds) : ''}
                </p>
                <p>{r.boardLabel}</p>
                <p>{roomsLabel(q.rooms)}</p>
              </div>
              <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm text-ink-soft">
                <div className="flex justify-between">
                  <span>
                    {tx('{0} room{1} × {2} night{3}', q.rooms.length, q.rooms.length === 1 ? '' : 's', check.nights, check.nights === 1 ? '' : 's')}
                  </span>
                  <span className="tabular">{npr(r.price)}</span>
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
              {r.payAtHotel && (
                <p className="mt-2 text-xs text-ink-faint">
                  {tx('Plus {0} {1} city tax, paid at the hotel.', r.payAtHotel.currency, r.payAtHotel.amount)}
                </p>
              )}
              <PromoCodeBox className="mt-4" trip={{ hotel: { offerId: r.offerId } }} email={contact.email} applied={coupon} onChange={setCoupon} />
            </div>
          </Card>
          <Card className="p-5">
            <h2 className="mb-2 flex items-center gap-1.5 font-bold text-ink">
              <ShieldCheck className="h-4 w-4 text-brand-600" aria-hidden /> {tt('Cancellation')}
            </h2>
            <CancellationTerms c={r.cancellation} />
          </Card>
        </aside>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- booking page

/** The stay on a booking: hotel, dates, rooms with lead guests, references and cancellation terms. */
export function HotelBookingPanel({ b, h }: { b: BookingSummary; h: HotelBookingDetails }) {
  const confirmed = !!h.confirmedAt && !h.cancelledAt;
  return (
    <Card as="section" className="overflow-hidden">
      {h.photo && <img src={h.photo} alt="" className="h-40 w-full object-cover" />}
      <div className="p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-bold text-ink">
              <BedDouble className="h-5 w-5 text-brand-600" /> {h.hotelName}
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
              <Stars n={h.stars} /> {withCity(h.address, h.city)}
              {h.phone && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="h-3.5 w-3.5" aria-hidden /> {h.phone}
                </span>
              )}
            </p>
          </div>
          {h.testInventory && <span className="rounded-full bg-marigold-50 px-2.5 py-0.5 text-xs font-bold text-marigold-700 ring-1 ring-marigold-200">{tt('Test booking · no real room')}</span>}
        </div>
        <div className="grid gap-3 rounded-2xl bg-cloud p-4 text-sm ring-1 ring-line sm:grid-cols-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Check-in')}</p>
            <p className="font-bold text-ink">{longDate(h.checkIn)}</p>
            <p className="text-ink-soft">{tx('from {0}', h.checkInFrom)}</p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Check-out')}</p>
            <p className="font-bold text-ink">{longDate(h.checkOut)}</p>
            <p className="text-ink-soft">{tx('until {0}', h.checkOutUntil)}</p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Stay')}</p>
            <p className="font-bold text-ink">
              {tx('{0} night{1} · {2} × {3}', h.nights, h.nights === 1 ? '' : 's', h.rooms.length, h.roomName)}
            </p>
            <p className="text-ink-soft">{BOARD_LABELS[h.board as BoardType] ?? h.boardLabel}</p>
          </div>
        </div>
        {confirmed && (
          <p className="mt-3 text-sm text-ink-soft">
            {tx('Confirmed with the hotel{0}{1}', h.hotelConfirmation ? (
              <>
                {tx('· hotel confirmation {0}', <b className="font-mono text-ink">{h.hotelConfirmation}</b>)}
              </>
            ) : null, h.supplierReference ? (
              <>
                {tx('· supplier reference {0}', <span className="font-mono">{h.supplierReference}</span>)}
              </>
            ) : null)}
          </p>
        )}
        <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Rooms')}</h3>
        <ul className="divide-y divide-line">
          {h.rooms.map((r, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <span className="flex items-center gap-2 font-semibold text-ink">
                <UserRound className="h-4 w-4 text-ink-faint" /> {r.leadGuest}
                <span className="font-normal text-ink-faint">{tx('· lead guest, room {0}', i + 1)}</span>
              </span>
              <span className="text-ink-soft">
                {tx('{0} adult{1}{2}', r.adults, r.adults === 1 ? '' : 's', r.childAges.length ? tt(', children aged {0}', r.childAges.join(', ')) : '')}
              </span>
            </li>
          ))}
        </ul>
        {h.specialRequests && <p className="mt-2 text-sm text-ink-soft">{tx('Requests: {0} (subject to availability)', h.specialRequests)}</p>}
        {h.payAtHotel && (
          <p className="mt-2 text-sm text-ink-soft">
            {tx('Pay at the hotel: {0} {1} city tax, at check-in.', h.payAtHotel.currency, h.payAtHotel.amount)}
          </p>
        )}
        <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Cancellation')}</h3>
        {h.cancelledAt || ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status) ? <p className="text-sm text-ink-soft">{tt('This stay has been cancelled.')}</p> : <CancellationTerms c={h.cancellation} />}
      </div>
    </Card>
  );
}

/** Where "search again" goes from a hotel booking. */
export const HOTEL_SEARCH_AGAIN = '/hotels';
