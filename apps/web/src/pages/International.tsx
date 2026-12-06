import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Briefcase, Check, ChevronDown, Clock, Lock, Luggage, Plane, SearchX, ShieldCheck, UserRound, X } from 'lucide-react';
import { CABIN_LABELS, formatDuration, type BookingSummary, type CouponCheck, type IntlFlightDetails, type IntlOfferView, type IntlSearchRequest, type IntlSearchResponse, type IntlSliceView } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { IntlSearchForm, IntlTestNote, intlQueryFrom, intlQueryString, useIntlAvailability } from '../components/IntlSearchForm';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, Button, Card, Checkbox, EmptyState, Field, Input, Segmented, Select, Skeleton } from '../components/ui';
import { api, ApiError, type IntlPassengerInput } from '../lib/api';
import { useApp } from '../lib/app-context';
import { fmtDate, newIdempotencyKey, npr } from '../lib/format';
import { useSeo } from '../lib/cms';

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
            {s.stops ? ` · ${s.layovers.map((l) => l.airport).join(', ')}` : ''}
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
          Details <ChevronDown className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {open && (
        <ol className="mt-3 space-y-2">
          {s.segments.map((g, i) => (
            <li key={`${g.flightNumber}-${i}`}>
              <div className="rounded-xl bg-cloud p-3 text-sm ring-1 ring-line">
                <p className="font-bold text-ink">
                  {g.departureTime} {g.origin} → {g.arrivalTime} {g.destination}
                  {dayShift(g.departureDate, g.arrivalDate) > 0 && <span className="ml-1 text-xs text-rhodo-600">(arrives {fmtDate(g.arrivalDate)})</span>}
                </p>
                <p className="text-ink-soft">
                  {fmtDate(g.departureDate, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} · {g.originName ?? g.origin} to {g.destinationName ?? g.destination}
                </p>
                <p className="text-xs text-ink-faint">
                  {g.marketingCarrierName} {g.flightNumber} · {formatDuration(g.durationMinutes)} · {CABIN_LABELS[g.cabin]}
                  {g.aircraft ? ` · ${g.aircraft}` : ''}
                  {g.operatingCarrierName ? ` · Operated by ${g.operatingCarrierName}` : ''}
                </p>
              </div>
              {s.layovers[i] && (
                <p className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-marigold-700">
                  <Clock className="h-3.5 w-3.5" aria-hidden /> {formatDuration(s.layovers[i].minutes)} connection in {s.layovers[i].airport}
                  {s.layovers[i].changeOfAirport ? ' — change of airport' : ''}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Baggage and the fare rules in plain words. */
export function FareRules({ baggage, conditions, className, level = 3 }: { baggage: IntlOfferView['baggage']; conditions: IntlOfferView['conditions']; className?: string; level?: 3 | 4 }) {
  const H = level === 3 ? 'h3' : 'h4';
  return (
    <div className={cx('grid gap-3 text-sm sm:grid-cols-2', className)}>
      <div>
        <H className="mb-1 flex items-center gap-1.5 font-bold text-ink">
          <Luggage className="h-4 w-4 text-brand-600" aria-hidden /> Baggage per traveller
        </H>
        <p className="text-ink-soft">Cabin: {baggage.cabin ?? 'not included'}</p>
        <p className="text-ink-soft">Checked: {baggage.checked ?? 'not included'}</p>
      </div>
      <div>
        <H className="mb-1 flex items-center gap-1.5 font-bold text-ink">
          <ShieldCheck className="h-4 w-4 text-brand-600" aria-hidden /> Fare rules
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

function OfferCard({ o, onChoose }: { o: IntlOfferView; onChoose: () => void }) {
  const [rules, setRules] = useState(false);
  return (
    <Card as="article" className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-3">
          <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
            {o.validatingCarrierName}
            <span className="rounded-md bg-mist px-1.5 py-0.5 text-[11px] font-bold text-ink-soft">{o.fareBrand}</span>
            {o.testInventory && <span className="rounded-md bg-marigold-100 px-1.5 py-0.5 text-[11px] font-bold text-marigold-700">Test</span>}
            {o.conditions.refundable && <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">Refundable</span>}
          </p>
          {o.slices.map((s, i) => (
            <SliceView key={i} s={s} label={o.slices.length > 1 ? (i === 0 ? 'Depart' : 'Return') : undefined} />
          ))}
          <button type="button" onClick={() => setRules((r) => !r)} aria-expanded={rules} className="inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-brand-700">
            <Briefcase className="h-4 w-4" aria-hidden /> Baggage and fare rules <ChevronDown className={cx('h-4 w-4 transition-transform', rules && 'rotate-180')} aria-hidden />
          </button>
          {rules && <FareRules baggage={o.baggage} conditions={o.conditions} className="rounded-xl bg-cloud p-3 ring-1 ring-line" />}
        </div>
        <div className="flex w-full flex-row items-center justify-between gap-3 border-t border-line pt-3 sm:w-44 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
          <div className="sm:text-right">
            <p className="text-2xl font-extrabold text-ink">{npr(o.price)}</p>
            <p className="text-xs text-ink-faint">{o.breakdown.reduce((n, b) => n + b.count, 0) > 1 ? `${npr(o.pricePerAdult)} per adult · ` : ''}taxes included</p>
            {o.seatsLeft !== null && o.seatsLeft <= 4 && <p className="text-xs font-bold text-rhodo-600">{o.seatsLeft} seats left at this price</p>}
          </div>
          <Button variant="accent" onClick={onChoose}>
            Select
          </Button>
        </div>
      </div>
    </Card>
  );
}

type Sort = 'price' | 'duration' | 'departure';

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
  const [direct, setDirect] = useState(false);
  const [refundable, setRefundable] = useState(false);
  useSeo({ title: query ? `Flights ${query.origin} to ${query.destination}` : 'International flights', index: !query });

  useEffect(() => {
    if (!query) return;
    let live = true;
    setData(null);
    setError(null);
    api
      .intlSearch(query)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong')));
    return () => {
      live = false;
    };
  }, [query]);

  const list = useMemo(() => {
    const all = (data?.offers ?? []).filter((o) => (!direct || o.slices.every((s) => s.stops === 0)) && (!refundable || o.conditions.refundable));
    const dur = (o: IntlOfferView) => o.slices.reduce((n, s) => n + s.durationMinutes, 0);
    const dep = (o: IntlOfferView) => `${o.slices[0].segments[0].departureDate} ${o.slices[0].segments[0].departureTime}`;
    return [...all].sort((a, b) => (sort === 'price' ? a.price - b.price : sort === 'duration' ? dur(a) - dur(b) || a.price - b.price : dep(a).localeCompare(dep(b)) || a.price - b.price));
  }, [data, sort, direct, refundable]);

  if (meta && !available) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="info" title="International flights aren’t available right now">
          Please check back soon.
        </Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <h1 className="mb-1 text-2xl font-extrabold text-ink sm:text-3xl">{query ? `${query.origin} → ${query.destination}` : 'International flights'}</h1>
      {query && (
        <p className="mb-4 text-ink-soft">
          {fmtDate(query.departureDate)}
          {query.returnDate ? ` – ${fmtDate(query.returnDate)}` : ' · one way'} · {query.adults + query.children} traveller{query.adults + query.children > 1 ? 's' : ''} · {CABIN_LABELS[query.cabin]}
        </p>
      )}
      <IntlSearchForm initial={query} compact />
      {!query ? null : error ? (
        <Alert tone="error" className="mt-6" title={error.code === 'PRODUCT_UNAVAILABLE' ? 'International flights aren’t available right now' : 'We couldn’t search these flights'}>
          {error.message}
        </Alert>
      ) : !data ? (
        <div className="mt-6 space-y-4" aria-busy="true" aria-label="Searching flights">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-40 rounded-3xl" />
          ))}
        </div>
      ) : !data.offers.length ? (
        <div className="mt-6">
          <EmptyState icon={<SearchX className="h-6 w-6" />} title="No flights for this search">
            Try other dates or a nearby airport.
          </EmptyState>
        </div>
      ) : (
        <>
          {data.offers.some((o) => o.testInventory) && <IntlTestNote className="mt-5" />}
          {data.providerErrors.length > 0 && (
            <Alert tone="warning" className="mt-4" title="Some results may be missing">
              One of our suppliers didn’t answer. The flights below are still bookable.
            </Alert>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-soft">
              <b className="text-ink">{list.length}</b> option{list.length === 1 ? '' : 's'} · total price for all travellers
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Checkbox checked={direct} onChange={setDirect}>
                Direct only
              </Checkbox>
              <Checkbox checked={refundable} onChange={setRefundable}>
                Refundable
              </Checkbox>
              <Segmented size="sm" label="Sort by" value={sort} onChange={setSort} options={[{ value: 'price', label: 'Cheapest' }, { value: 'duration', label: 'Fastest' }, { value: 'departure', label: 'Earliest' }]} />
            </div>
          </div>
          <div className="mt-4 space-y-4">
            {list.map((o) => (
              <OfferCard key={o.offerId} o={o} onChoose={() => navigate(`/international/checkout?${new URLSearchParams({ offer: o.offerId, back: intlQueryString(query) })}`)} />
            ))}
            {!list.length && <p className="text-sm text-ink-soft">No option matches these filters.</p>}
          </div>
        </>
      )}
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
  useSeo({ title: 'Travellers and passports', index: false });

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
        <Alert tone="error" title="This flight is no longer available" action={<Link to={backTo} className="font-semibold underline">Search again</Link>}>
          {loadError.message}
        </Alert>
      </div>
    );
  }
  if (!check) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6" aria-busy="true">
        <p className="mb-3 text-sm text-ink-soft">Checking the fare with the airline…</p>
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
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> Other flights
      </Link>
      <h1 className="mb-4 text-2xl font-extrabold text-ink sm:text-3xl">Who’s travelling?</h1>
      {o.testInventory && <IntlTestNote className="mb-4" />}
      {check.priceChanged && (
        <Alert tone="warning" className="mb-4" title="The airline changed the fare">
          It was {npr(check.previousPrice)} when you searched; it’s now <b>{npr(o.price)}</b>. Nothing has been charged.
        </Alert>
      )}
      {error && (
        <Alert tone="error" className="mb-4" title={error.code === 'COUPON_NOT_VALID' ? 'Your promo code can’t be used' : 'Please check the details'}>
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
                  <UserRound className="h-5 w-5 text-brand-600" /> Traveller {i + 1} · {p.paxType === 'ADULT' ? 'Adult' : 'Child (2–11)'}
                </h2>
                <p className="mb-4 text-sm text-ink-soft">Exactly as in the passport. The airline checks names letter by letter.</p>
                <div className="grid gap-4 sm:grid-cols-[110px_1fr_1fr]">
                  <Field label="Title" htmlFor={k('title')}>
                    <Select id={k('title')} value={p.title} onChange={(e) => update(i, { title: e.target.value, gender: ['Mrs', 'Ms', 'Miss'].includes(e.target.value) ? 'FEMALE' : 'MALE' })}>
                      {TITLES[p.paxType].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Given names" htmlFor={k('firstName')} error={errors[k('firstName')]}>
                    <Input id={k('firstName')} autoComplete={i === 0 ? 'given-name' : 'off'} value={p.firstName} {...inv('firstName')} onChange={(e) => update(i, { firstName: e.target.value })} />
                  </Field>
                  <Field label="Surname" htmlFor={k('lastName')} error={errors[k('lastName')]}>
                    <Input id={k('lastName')} autoComplete={i === 0 ? 'family-name' : 'off'} value={p.lastName} {...inv('lastName')} onChange={(e) => update(i, { lastName: e.target.value })} />
                  </Field>
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <Field label="Gender" htmlFor={k('gender')}>
                    <Select id={k('gender')} value={p.gender} onChange={(e) => update(i, { gender: e.target.value as 'MALE' | 'FEMALE' })}>
                      <option value="MALE">Male</option>
                      <option value="FEMALE">Female</option>
                    </Select>
                  </Field>
                  <Field label="Date of birth" htmlFor={k('dob')} error={errors[k('dob')]}>
                    <Input id={k('dob')} type="date" value={p.dateOfBirth} {...inv('dob')} onChange={(e) => update(i, { dateOfBirth: e.target.value })} />
                  </Field>
                  <Field label="Nationality" htmlFor={k('nationality')} error={errors[k('nationality')]} hint="2-letter code">
                    <Input id={k('nationality')} maxLength={2} className="uppercase" value={p.nationality} {...inv('nationality')} onChange={(e) => update(i, { nationality: e.target.value })} />
                  </Field>
                </div>
                <div className="mt-4 grid gap-4 rounded-2xl bg-cloud p-4 ring-1 ring-line sm:grid-cols-3">
                  <Field label="Passport number" htmlFor={k('passport')} error={errors[k('passport')]}>
                    <Input id={k('passport')} autoComplete="off" className="uppercase" value={p.document.number} {...inv('passport')} onChange={(e) => update(i, { document: { ...p.document, number: e.target.value } })} />
                  </Field>
                  <Field label="Issuing country" htmlFor={k('country')} error={errors[k('country')]} hint="2-letter code">
                    <Input id={k('country')} maxLength={2} className="uppercase" value={p.document.country} {...inv('country')} onChange={(e) => update(i, { document: { ...p.document, country: e.target.value } })} />
                  </Field>
                  <Field label="Expiry date" htmlFor={k('expiry')} error={errors[k('expiry')]} hint="Valid 6 months after you return">
                    <Input id={k('expiry')} type="date" value={p.document.expiry} {...inv('expiry')} onChange={(e) => update(i, { document: { ...p.document, expiry: e.target.value } })} />
                  </Field>
                </div>
              </Card>
            );
          })}

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">Contact details</h2>
            <p className="mb-5 text-sm text-ink-soft">We send the e-ticket and any schedule change here.</p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Full name" htmlFor="c-name" error={errors['c.name']}>
                <Input id="c-name" autoComplete="name" value={contact.name} invalid={!!errors['c.name']} aria-invalid={!!errors['c.name'] || undefined} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
              </Field>
              <Field label="Email" htmlFor="c-email" error={errors['c.email']}>
                <Input id="c-email" type="email" autoComplete="email" value={contact.email} invalid={!!errors['c.email']} aria-invalid={!!errors['c.email'] || undefined} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
              </Field>
              <Field label="Mobile number" htmlFor="c-phone" error={errors['c.phone']}>
                <Input id="c-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="98XXXXXXXX" value={contact.phone} invalid={!!errors['c.phone']} aria-invalid={!!errors['c.phone'] || undefined} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </Field>
            </div>
          </Card>

          <Card className="space-y-4 p-5 sm:p-6">
            <Checkbox id="agree" checked={agree} onChange={(v) => (setAgree(v), setErrors({}))} invalid={!!errors.agree}>
              The names and passports match the travel documents. I’ve read the fare rules, and I’m responsible for visas, transit visas and entry rules for every country on this trip.
            </Checkbox>
            {errors.agree && <p className="text-sm font-medium text-rhodo-600">{errors.agree}</p>}
            <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-faint">Next: we check the fare once more and hold the seats, then you pay {npr(payable)}.</p>
              <Button type="submit" variant="accent" size="lg" loading={submitting} className="w-full sm:w-auto">
                <Lock className="h-4 w-4" /> {submitting ? 'Holding your seats…' : 'Hold seats & pay'}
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
                    {i === 0 ? 'Depart' : 'Return'} · {s.origin} → {s.destination}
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
                    {b.paxType === 'ADULT' ? 'Adult' : 'Child'} × {b.count}
                  </span>
                  <span className="tabular">{npr(b.totalPerPax * b.count)}</span>
                </div>
              ))}
              {coupon && (
                <div className="flex justify-between">
                  <span>
                    Coupon <code className="font-mono font-bold text-ink">{coupon.code}</code>
                  </span>
                  <span className="tabular font-semibold text-emerald-700">−{npr(coupon.discount)}</span>
                </div>
              )}
            </div>
            <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
              <span className="font-bold text-ink">Total</span>
              <span className="text-xl font-extrabold text-ink">{npr(payable)}</span>
            </div>
            <PromoCodeBox className="mt-4" trip={{ intl: { offerId: o.offerId } }} email={contact.email} applied={coupon} onChange={setCoupon} />
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-bold text-ink">Baggage and fare rules</h2>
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
          <Plane className="h-5 w-5 text-brand-600" /> Itinerary
        </h2>
        <p className="text-sm text-ink-soft">
          {f.validatingCarrierName} · {f.fareBrand} · {CABIN_LABELS[f.cabin]}
          {f.testInventory && <span className="ml-2 rounded-full bg-marigold-50 px-2.5 py-0.5 text-xs font-bold text-marigold-700 ring-1 ring-marigold-200">Test ticket · not valid for travel</span>}
        </p>
      </div>
      <div className="space-y-4">
        {f.slices.map((s, i) => (
          <div key={i} className="rounded-2xl bg-cloud p-4 ring-1 ring-line">
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">
              {i === 0 ? 'Departure' : 'Return'} · {fmtDate(s.departureDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </p>
            <SliceView s={s} open />
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-ink-faint">Times are local at each airport.</p>
      {f.voidUntil && b.status === 'TICKETED' && Date.parse(f.voidUntil) > Date.now() && (
        <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">
          Free cancellation of the fare until {new Date(f.voidUntil).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} (our service fee is not refunded).
        </p>
      )}
      <h3 className="mb-2 mt-6 font-bold text-ink">Travellers</h3>
      <ul className="divide-y divide-line">
        {b.passengers.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span className="flex items-center gap-2 font-semibold text-ink">
              <UserRound className="h-4 w-4 text-ink-faint" /> {p.title} {p.firstName} {p.lastName} <span className="font-normal text-ink-faint">· {p.paxType === 'ADULT' ? 'Adult' : 'Child'}</span>
            </span>
            <span className="flex flex-wrap items-center gap-3">
              {p.document && (
                <span className="text-xs text-ink-soft">
                  Passport {p.document.country} ••••{p.document.last4}
                </span>
              )}
              <span className={cx('font-mono text-xs', p.tickets.length ? 'text-emerald-700' : 'text-ink-faint')}>{p.tickets.length ? [...new Set(p.tickets.map((t) => t.ticketNumber ?? 'Issued'))].join(', ') : 'Not ticketed yet'}</span>
            </span>
          </li>
        ))}
      </ul>
      <h3 className="mb-2 mt-6 font-bold text-ink">Baggage and fare rules</h3>
      <FareRules baggage={f.baggage} conditions={f.conditions} level={4} />
    </Card>
  );
}

/** Where "search again" goes from an international booking. */
export function intlSearchAgain(f: IntlFlightDetails, b: BookingSummary): string {
  const q: IntlSearchRequest = { origin: f.slices[0].origin, destination: f.slices[0].destination, departureDate: f.slices[0].departureDate, returnDate: f.slices[1]?.departureDate ?? null, adults: b.passengers.filter((p) => p.paxType === 'ADULT').length || 1, children: b.passengers.filter((p) => p.paxType === 'CHILD').length, cabin: f.cabin };
  return `/international?${intlQueryString(q)}`;
}
