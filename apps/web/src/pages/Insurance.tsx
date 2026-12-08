import { PhoneInput, Approx } from '../components/Market';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CalendarDays, Check, ExternalLink, FlaskConical, Globe2, Lock, Minus, Plus, Search, ShieldCheck, UserRound, Users, X } from 'lucide-react';
import {
  INSURANCE_MAX_AGE,
  INSURANCE_MAX_COUNTRIES,
  INSURANCE_MAX_DAYS_AHEAD,
  INSURANCE_MAX_TRIP_DAYS,
  MAX_INSURED_TRAVELLERS,
  ageOn,
  insuranceDays,
  type BookingSummary,
  type CouponCheck,
  type InsuranceBookingDetails,
  type InsuranceCoverView,
  type InsurancePlanView,
  type InsurancePriceView,
  type InsuranceQuoteRequest,
  type InsuranceQuoteResponse,
  type InsuranceTripPrefill,
} from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, Button, Card, Checkbox, EmptyState, Field, Input, Select, Skeleton } from '../components/ui';
import { api, ApiError, type InsuranceOfferResponse } from '../lib/api';
import { useApp } from '../lib/app-context';
import { addDays, fmtDate, nepalToday, newIdempotencyKey, npr } from '../lib/format';
import { useSeo } from '../lib/cms';

import { tt, tx } from '../lib/i18n';
/**
 * Travel insurance (6.6): a quote for the trip (countries, dates, travellers' ages), plans side by side, the travellers
 * at checkout with optional covers, and the policy on the booking page. It is also offered on an international flight
 * or tour booking, prefilled from that trip. Plans from the test insurer are marked as such wherever they appear.
 */

const toApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong'));
const longDate = (d: string) => fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const limitText = (c: Pick<InsuranceCoverView, 'limit' | 'currency'>) => (c.limit === null ? 'Not covered' : `${c.currency} ${c.limit.toLocaleString('en-IN')}`);

/** The covers shown on a plan card, in this order. */
const KEY_COVERS = ['MEDICAL', 'EVACUATION', 'TRIP_CANCELLATION', 'BAGGAGE_LOSS', 'FLIGHT_DELAY', 'PERSONAL_ACCIDENT'] as const;

export function useInsuranceAvailability() {
  const { meta } = useApp();
  return { available: !!meta?.products?.find((p) => p.code === 'INSURANCE')?.available };
}

export function InsuranceTestNote({ className }: { className?: string }) {
  return (
    <p className={cx('flex items-start gap-2 rounded-2xl bg-marigold-50 px-4 py-3 text-sm text-marigold-700 ring-1 ring-marigold-200', className)} role="note">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        {tx('{0} These plans come from a test insurer while we connect a real one. Buying works end to end, but no real policy is issued and nothing is covered.', <b>{tt('Test insurer.')}</b>)}
      </span>
    </p>
  );
}

let countriesOnce: Promise<{ code: string; name: string }[]> | null = null;
function useCountries() {
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  useEffect(() => {
    countriesOnce ??= api.insuranceCountries().then((r) => r.countries);
    countriesOnce.then(setCountries).catch(() => (countriesOnce = null));
  }, []);
  return countries;
}

// ---------------------------------------------------------------- the trip form

type TripForm = { countries: string[]; startDate: string; endDate: string; ages: string[] };

export function insuranceQueryString(t: InsuranceQuoteRequest, linked?: string | null) {
  const p = new URLSearchParams({ countries: t.countries.join(','), start: t.startDate, end: t.endDate, ages: t.ages.join(',') });
  if (linked) p.set('for', linked);
  return p.toString();
}

function tripFromParams(params: URLSearchParams): InsuranceQuoteRequest | null {
  const countries = (params.get('countries') ?? '').split(',').filter((c) => /^[A-Z]{2}$/.test(c));
  const ages = (params.get('ages') ?? '').split(',').filter((a) => /^\d{1,2}$/.test(a)).map(Number);
  const startDate = params.get('start') ?? '';
  const endDate = params.get('end') ?? '';
  if (!countries.length || !ages.length || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null;
  return { countries, startDate, endDate, ages };
}

/** Where, when and who: the quote form (on the insurance page and the homepage). */
export function InsuranceSearchForm({ initial, linked, compact }: { initial?: TripForm | null; linked?: string | null; compact?: boolean }) {
  const navigate = useNavigate();
  const countries = useCountries();
  const today = nepalToday();
  const [f, setF] = useState<TripForm>(initial ?? { countries: [], startDate: addDays(today, 14), endDate: addDays(today, 21), ages: ['30'] });
  const [pick, setPick] = useState('');
  const [error, setError] = useState<{ field: string; msg: string } | null>(null);
  useEffect(() => {
    if (initial) setF(initial);
  }, [initial]);
  const name = (code: string) => countries.find((c) => c.code === code)?.name ?? code;
  const days = f.startDate && f.endDate && f.endDate >= f.startDate ? insuranceDays(f.startDate, f.endDate) : 0;
  const set = (x: Partial<TripForm>) => {
    setF((v) => ({ ...v, ...x }));
    setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const fail = (field: string, msg: string) => setError({ field, msg });
    if (!f.countries.length) return fail('countries', 'Add the countries you’re visiting.');
    if (!f.startDate || f.startDate < today || f.startDate > addDays(today, INSURANCE_MAX_DAYS_AHEAD)) return fail('start', `Cover can start today or up to ${INSURANCE_MAX_DAYS_AHEAD} days ahead.`);
    if (!f.endDate || f.endDate < f.startDate) return fail('end', 'The last day must be on or after the first.');
    if (days > INSURANCE_MAX_TRIP_DAYS) return fail('end', `A single trip can be at most ${INSURANCE_MAX_TRIP_DAYS} days.`);
    const ages = f.ages.map((a) => Number(a));
    if (f.ages.some((a) => a === '') || ages.some((a) => !Number.isInteger(a) || a < 0 || a > INSURANCE_MAX_AGE)) return fail('ages', `Enter each traveller’s age on the first day (0–${INSURANCE_MAX_AGE}).`);
    navigate(`/insurance?${insuranceQueryString({ countries: f.countries, startDate: f.startDate, endDate: f.endDate, ages }, linked)}`);
  };
  const errFor = (k: string) => (error?.field === k ? error.msg : null);

  return (
    <form onSubmit={submit} noValidate aria-label={tt('Get a travel insurance quote')} className={cx('rounded-[28px] bg-white', compact ? 'p-3 sm:p-4' : 'p-4 shadow-[var(--shadow-float)] ring-1 ring-black/5 sm:p-6')}>
      <div className="grid gap-2.5 md:grid-cols-[1.3fr_1fr_1fr]">
        <Field label={tt('Where are you going?')} htmlFor="ins-country" error={errFor('countries')} hint={tt('Up to {0} countries', INSURANCE_MAX_COUNTRIES)}>
          <Select
            id="ins-country"
            value={pick}
            invalid={!!errFor('countries')}
            disabled={f.countries.length >= INSURANCE_MAX_COUNTRIES}
            onChange={(e) => {
              const c = e.target.value;
              setPick('');
              if (c && !f.countries.includes(c)) set({ countries: [...f.countries, c] });
            }}
          >
            <option value="">{f.countries.length ? tt('Add another country') : tt('Choose a country')}</option>
            {countries.map((c) => (
              <option key={c.code} value={c.code} disabled={f.countries.includes(c.code)}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tt('First day of cover')} htmlFor="ins-start" error={errFor('start')}>
          <Input
            id="ins-start"
            type="date"
            min={today}
            max={addDays(today, INSURANCE_MAX_DAYS_AHEAD)}
            value={f.startDate}
            invalid={!!errFor('start')}
            onChange={(e) => {
              const v = e.target.value;
              set({ startDate: v, endDate: v && (!f.endDate || f.endDate < v) ? v : f.endDate });
            }}
          />
        </Field>
        <Field label={tt('Last day of cover')} htmlFor="ins-end" error={errFor('end')} hint={days > 0 ? tt('{0} day{1}', days, days === 1 ? '' : 's') : undefined}>
          <Input id="ins-end" type="date" min={f.startDate || today} value={f.endDate} invalid={!!errFor('end')} onChange={(e) => set({ endDate: e.target.value })} />
        </Field>
      </div>
      {!!f.countries.length && (
        <ul className="mt-2.5 flex flex-wrap gap-2" aria-label={tt('Countries')}>
          {f.countries.map((c) => (
            <li key={c} className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-3 pr-1 text-sm font-semibold text-brand-800 ring-1 ring-brand-100">
              {name(c)}
              <button type="button" onClick={() => set({ countries: f.countries.filter((x) => x !== c) })} className="-my-1 grid h-7 w-7 place-items-center rounded-full hover:bg-brand-100" aria-label={tt('Remove {0}', name(c))}>
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="mt-3">
        <legend className="mb-1.5 text-sm font-semibold text-ink">{tt('Travellers’ ages on the first day')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          {f.ages.map((a, i) => (
            <div key={i} className="flex items-center gap-1">
              <label htmlFor={`ins-age-${i}`} className="sr-only">
                {tx('Traveller {0} age', i + 1)}
              </label>
              <div className="w-16">
              <Input id={`ins-age-${i}`} inputMode="numeric" maxLength={2} value={a} className="text-center" invalid={!!errFor('ages') && (a === '' || Number(a) > INSURANCE_MAX_AGE)} onChange={(e) => set({ ages: f.ages.map((x, j) => (j === i ? e.target.value.replace(/\D/g, '') : x)) })} />
              </div>
              {f.ages.length > 1 && (
                <button type="button" onClick={() => set({ ages: f.ages.filter((_, j) => j !== i) })} className="grid h-8 w-8 place-items-center rounded-full text-ink-faint hover:bg-cloud" aria-label={tt('Remove traveller {0}', i + 1)}>
                  <Minus className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
          ))}
          {f.ages.length < MAX_INSURED_TRAVELLERS && (
            <Button type="button" variant="ghost" size="sm" onClick={() => set({ ages: [...f.ages, ''] })}>
              <Plus className="h-4 w-4" /> {tt('Add traveller')}
            </Button>
          )}
        </div>
      </fieldset>
      {error && error.field === 'ages' && (
        <p className="mt-2 text-sm font-semibold text-rhodo-600" role="alert">
          {error.msg}
        </p>
      )}
      <div className="mt-4 flex flex-col-reverse items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <p className="flex items-center justify-center gap-1.5 text-xs text-ink-faint sm:justify-start">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> {tt('For residents of Nepal · Single trip · Free-look cancellation')}
        </p>
        <Button type="submit" variant="accent" size={compact ? 'md' : 'lg'} className="sm:min-w-56">
          <Search className="h-5 w-5" /> {tt('Get a quote')}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- quote page

function PlanCard({ plan, travellers, onChoose }: { plan: InsurancePlanView; travellers: number; onChoose: () => void }) {
  const byCode = new Map(plan.covers.map((c) => [c.code, c]));
  return (
    <Card as="article" className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-extrabold text-ink">{plan.name}</h3>
          <p className="text-xs text-ink-faint">{plan.insurerName}</p>
        </div>
      </div>
      <p className="mt-2 text-sm text-ink-soft">{plan.summary}</p>
      <dl className="mt-4 space-y-1.5 text-sm">
        {KEY_COVERS.map((code) => {
          const c = byCode.get(code);
          if (!c) return null;
          return (
            <div key={code} className="flex items-start justify-between gap-3">
              <dt className="text-ink-soft">{c.label}</dt>
              <dd className={cx('shrink-0 text-right font-semibold tabular', c.limit === null ? 'text-ink-faint' : 'text-ink')}>{limitText(c)}</dd>
            </div>
          );
        })}
        <div className="flex items-start justify-between gap-3 border-t border-line pt-1.5">
          <dt className="text-ink-soft">{tt('Excess per claim')}</dt>
          <dd className="shrink-0 font-semibold text-ink tabular">{plan.excess ? tt('{0} {1}', plan.excess.currency, plan.excess.amount.toLocaleString('en-IN')) : tt('None')}</dd>
        </div>
      </dl>
      {!!plan.options.length && (
        <p className="mt-3 text-xs text-ink-faint">
          {tx('Add at checkout: {0}', plan.options.map((o) => `${o.label} (+${npr(o.price)})`).join(' · '))}
        </p>
      )}
      <div className="mt-auto pt-4">
        <p className="text-2xl font-extrabold text-ink">{npr(plan.price)}</p><Approx npr={plan.price} />
        <p className="text-xs text-ink-faint">
          {tx('{0} traveller{1}, whole trip · {2}-day free look', travellers, travellers === 1 ? '' : 's', plan.freeLookDays)}
        </p>
        <Button className="mt-3 w-full" variant="secondary" onClick={onChoose}>
          {tx('Choose {0}', plan.name)}
        </Button>
      </div>
    </Card>
  );
}

export function InsurancePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { available } = useInsuranceAvailability();
  const { meta } = useApp();
  const linkedRef = params.get('for');
  const trip = useMemo(() => tripFromParams(params), [params]);
  const [prefill, setPrefill] = useState<InsuranceTripPrefill | null>(null);
  const [result, setResult] = useState<InsuranceQuoteResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  useSeo({ title: tt('Travel insurance'), description: tt('Compare travel insurance plans for your trip and buy online.') });

  useEffect(() => {
    if (!linkedRef || !available) return;
    api
      .insuranceTrip(linkedRef)
      .then((r) => setPrefill(r.trip))
      .catch(() => setPrefill(null));
  }, [linkedRef, available]);

  useEffect(() => {
    if (!trip || !available) return;
    setLoading(true);
    setError(null);
    setResult(null);
    api
      .insuranceQuote(trip)
      .then(setResult)
      .catch((e) => setError(toApiError(e)))
      .finally(() => setLoading(false));
  }, [trip, available]);

  const initial = useMemo<TripForm | null>(() => {
    if (trip) return { countries: trip.countries, startDate: trip.startDate, endDate: trip.endDate, ages: trip.ages.map(String) };
    if (prefill) return { countries: prefill.countries, startDate: prefill.startDate, endDate: prefill.endDate, ages: prefill.travellers.map((t) => (t.age === null ? '' : String(t.age))) };
    return null;
  }, [trip, prefill]);

  if (meta && !available) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <EmptyState icon={<ShieldCheck className="h-8 w-8" />} title={tt('Travel insurance isn’t available yet')}>
          {tt('We’ll offer travel insurance here as soon as we can. In the meantime, our support team can point you to an insurer.')}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">{tt('Travel insurance')}</h1>
      <p className="mb-4 mt-1 text-ink-soft">{tt('Medical emergencies, evacuation, cancellations and lost bags: cover for one trip, for residents of Nepal.')}</p>
      {prefill && linkedRef && (
        <Alert tone="info" className="mb-4" title={tt('Insurance for your trip {0}', prefill.reference)}>
          {tx('{0}, {1} to {2}. {3}{4}', prefill.label, longDate(prefill.startDate), longDate(prefill.endDate), prefill.travellers.some((t) => t.age === null) ? tt('Add each traveller’s age, then get a quote.') : tt('We filled in the trip; check it and get a quote.'), !!prefill.existingPolicies.length && <> {tx('This trip already has a policy ({0}).', prefill.existingPolicies.join(', '))}</>)}
        </Alert>
      )}
      <InsuranceSearchForm initial={initial} linked={linkedRef} compact />
      <div className="mt-6" aria-live="polite">
        {loading && (
          <div className="grid gap-4 md:grid-cols-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-96 rounded-3xl" />
            ))}
          </div>
        )}
        {error && (
          <Alert tone="error" title={tt('We couldn’t get a quote')}>
            {error.message}
          </Alert>
        )}
        {result && trip && (
          <>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-bold text-ink">
                {tx('{0} · {1} day{2} · {3} traveller{4}', result.zoneLabel, result.days, result.days === 1 ? '' : 's', trip.ages.length, trip.ages.length === 1 ? '' : 's')}
              </h2>
              <p className="text-sm text-ink-soft">{result.countries.map((c) => c.name).join(', ')}</p>
            </div>
            {result.plans.some((p) => p.testInventory) && <InsuranceTestNote className="mb-4" />}
            {!!result.notOffered.length && (
              <Alert tone="warning" className="mb-4">
                {result.notOffered.map((n) => `${n.planName}: ${n.reason}`).join(' ')}
              </Alert>
            )}
            {result.plans.length ? (
              <div className="grid gap-4 md:grid-cols-3">
                {result.plans.map((p) => (
                  <PlanCard key={p.offerId} plan={p} travellers={trip.ages.length} onChoose={() => navigate(`/insurance/checkout?offer=${p.offerId}${linkedRef ? `&for=${linkedRef}` : ''}`)} />
                ))}
              </div>
            ) : (
              <EmptyState icon={<ShieldCheck className="h-8 w-8" />} title={tt('No plan covers this trip')}>
                {tt('Try fewer travellers, other dates or fewer countries.')}
              </EmptyState>
            )}
            <p className="mt-4 text-xs text-ink-faint">{tt('Prices are for the whole trip, for every traveller, and include our service fee. Pre-existing medical conditions are not covered. The insurer’s policy wording decides every claim.')}</p>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- checkout

const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
type Traveller = { title: string; firstName: string; lastName: string; dateOfBirth: string; number: string; country: string; expiry: string };
const blank = (adult: boolean): Traveller => ({ title: adult ? 'Mr' : 'Mstr', firstName: '', lastName: '', dateOfBirth: '', number: '', country: 'NP', expiry: '' });
const titlesFor = (age: number) => (age >= 18 ? ['Mr', 'Mrs', 'Ms', 'Miss'] : ['Mstr', 'Miss', 'Mr', 'Ms']);

export function InsuranceCheckoutPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const offerId = params.get('offer') ?? '';
  const linkedRef = params.get('for');
  const { user } = useApp();
  const [offer, setOffer] = useState<InsuranceOfferResponse | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [options, setOptions] = useState<string[]>([]);
  const [price, setPrice] = useState<InsurancePriceView | null>(null);
  const [travellers, setTravellers] = useState<Traveller[]>([]);
  const [contact, setContact] = useState({ name: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '' });
  const [declare, setDeclare] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  useSeo({ title: tt('Travellers and payment'), index: false });

  useEffect(() => {
    if (!offerId) return;
    Promise.all([api.insuranceOffer(offerId), linkedRef ? api.insuranceTrip(linkedRef).catch(() => ({ trip: null })) : Promise.resolve({ trip: null as InsuranceTripPrefill | null })])
      .then(([o, t]) => {
        setOffer(o);
        setTravellers(
          o.query.ages.map((age, i) => {
            const p = t.trip?.travellers[i];
            const base = blank(age >= 18);
            if (!p) return base;
            const title = titlesFor(age).includes(p.title) ? p.title : base.title;
            const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
            return { ...base, title, firstName: cap(p.firstName), lastName: cap(p.lastName), dateOfBirth: p.dateOfBirth ?? '' };
          }),
        );
      })
      .catch((e) => setLoadError(toApiError(e)));
  }, [offerId, linkedRef]);
  useEffect(() => {
    if (!offer) return;
    if (!options.length) return setPrice(null);
    api
      .insurancePrice(offerId, options)
      .then((r) => setPrice(r.price))
      .catch((e) => setError(toApiError(e)));
  }, [offer, offerId, options]);
  useEffect(() => {
    if (user) setContact((c) => ({ name: c.name || user.fullName, email: c.email || user.email, phone: c.phone || (user.phone ?? '') }));
  }, [user]);

  if (!offerId) return <Navigate to="/insurance" replace />;
  const backTo = offer ? `/insurance?${insuranceQueryString(offer.query, linkedRef)}` : '/insurance';
  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('This quote has expired')} action={<Link to="/insurance" className="font-semibold underline">{tt('Get a new quote')}</Link>}>
          {loadError.message}
        </Alert>
      </div>
    );
  }
  if (!offer) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6" aria-busy="true">
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  }
  const { plan, query } = offer;
  const abroad = offer.zone !== 'NEPAL';
  const total = price?.price ?? plan.price;
  const breakdown = price?.breakdown ?? plan.breakdown;
  const payable = coupon ? coupon.priceAfter : total;
  const update = (i: number, t: Partial<Traveller>) => {
    setTravellers((list) => list.map((x, j) => (j === i ? { ...x, ...t } : x)));
    setErrors({});
  };
  const toggle = (code: string, on: boolean) => {
    setOptions((o) => (on ? [...o, code] : o.filter((x) => x !== code)));
    setCoupon(null);
  };

  const validate = () => {
    const e: Record<string, string> = {};
    travellers.forEach((t, i) => {
      if (!NAME.test(t.firstName.trim())) e[`t${i}.firstName`] = 'English letters only, as on the passport';
      if (!NAME.test(t.lastName.trim())) e[`t${i}.lastName`] = 'English letters only, as on the passport';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t.dateOfBirth)) e[`t${i}.dob`] = 'Enter the date of birth';
      else if (ageOn(t.dateOfBirth, query.startDate) !== query.ages[i]) e[`t${i}.dob`] = `This makes them ${ageOn(t.dateOfBirth, query.startDate)} on ${fmtDate(query.startDate)}; the quote is for age ${query.ages[i]}`;
      if (abroad) {
        if (!/^[A-Za-z0-9]{5,20}$/.test(t.number.replace(/[\s-]/g, ''))) e[`t${i}.number`] = 'Enter the passport number as printed';
        if (!/^[A-Za-z]{2}$/.test(t.country.trim())) e[`t${i}.country`] = '2-letter code, e.g. NP';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(t.expiry) || t.expiry <= query.endDate) e[`t${i}.expiry`] = 'Must be valid after the trip';
      }
    });
    if (contact.name.trim().length < 2) e['c.name'] = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) e['c.email'] = 'Enter a valid email: the policy is sent here';
    if (!/^(\+?977)?9\d{9}$|^\+?\d{8,15}$/.test(contact.phone.replace(/[\s-]/g, ''))) e['c.phone'] = 'Enter a valid mobile number';
    if (!declare) e.declare = 'Please confirm the declaration to continue';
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
      const res = await api.createInsuranceBooking(
        {
          offerId,
          options,
          travellers: travellers.map((t) => ({
            title: t.title,
            firstName: t.firstName.trim(),
            lastName: t.lastName.trim(),
            dateOfBirth: t.dateOfBirth,
            nationality: 'NP',
            document: abroad ? { type: 'PASSPORT', number: t.number.replace(/[\s-]/g, '').toUpperCase(), country: t.country.trim().toUpperCase(), expiry: t.expiry } : null,
          })),
          declaration: true,
          contact: { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() },
          ...(coupon ? { couponCode: coupon.code } : {}),
          ...(linkedRef ? { linkedReference: linkedRef } : {}),
        },
        key,
      );
      navigate(`/booking/${res.booking.reference}`, { replace: true });
    } catch (e) {
      setKey(newIdempotencyKey());
      const err = toApiError(e);
      setError(err);
      if (err.code === 'FARE_CHANGED' && typeof (err.details as { newTotal?: number } | undefined)?.newTotal === 'number') setCoupon(null);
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
        <ArrowLeft className="h-4 w-4" /> {tt('Other plans')}
      </Link>
      <h1 className="mb-4 text-2xl font-extrabold text-ink sm:text-3xl">{tt('Who’s insured?')}</h1>
      {plan.testInventory && <InsuranceTestNote className="mb-4" />}
      {error && (
        <Alert
          tone="error"
          className="mb-4"
          title={error.code === 'FARE_CHANGED' ? tt('The premium has changed') : error.code === 'COUPON_NOT_VALID' ? tt('Your promo code can’t be used') : error.code === 'OFFER_EXPIRED' ? tt('This quote has expired') : tt('Please check the details')}
        >
          {error.code === 'FARE_CHANGED' && changed !== undefined ? <>{tx('The insurer’s premium is now {0}. Press the button again to buy at the new price, or go back to compare plans.', npr(changed))}</> : error.message}
          {error.code === 'OFFER_EXPIRED' && (
            <>
              {' '}
              <Link to={backTo} className="font-semibold underline">
                {tt('Get a new quote')}
              </Link>
            </>
          )}
        </Alert>
      )}
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-5">
          {!!plan.options.length && (
            <Card as="section" className="p-5 sm:p-6">
              <h2 className="mb-1 font-bold text-ink">{tt('Extra cover')}</h2>
              <p className="mb-4 text-sm text-ink-soft">{tt('Optional, for every traveller on the policy.')}</p>
              <div className="space-y-3">
                {plan.options.map((o) => (
                  <Checkbox key={o.code} id={`opt-${o.code}`} checked={options.includes(o.code)} onChange={(v) => toggle(o.code, v)}>
                    <span className="font-semibold text-ink">{o.label}</span> <span className="text-ink-soft">+{npr(o.price)}</span>
                    <span className="block text-sm text-ink-soft">{o.description}</span>
                  </Checkbox>
                ))}
              </div>
            </Card>
          )}

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="mb-1 flex items-center gap-2 font-bold text-ink">
              <Users className="h-5 w-5 text-brand-600" /> {tt('Travellers')}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">{abroad ? tt('Names and passports exactly as printed: the insurer checks them when you claim.') : tt('Names as on each traveller’s ID: the insurer checks them when you claim.')}</p>
            <div className="space-y-5">
              {travellers.map((t, i) => (
                <fieldset key={i}>
                  <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">
                    {tx('Traveller {0} · aged {1} on {2}', i + 1, query.ages[i], fmtDate(query.startDate))}
                  </legend>
                  <div className="grid gap-4 sm:grid-cols-[110px_1fr_1fr_170px]">
                    <Field label={tt('Title')} htmlFor={`t${i}-title`}>
                      <Select id={`t${i}-title`} value={t.title} onChange={(e) => update(i, { title: e.target.value })}>
                        {titlesFor(query.ages[i]).map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={tt('First name')} htmlFor={`t${i}-first`} error={errors[`t${i}.firstName`]}>
                      <Input id={`t${i}-first`} autoComplete={i === 0 ? 'given-name' : 'off'} value={t.firstName} {...inv(`t${i}.firstName`)} onChange={(e) => update(i, { firstName: e.target.value })} />
                    </Field>
                    <Field label={tt('Last name')} htmlFor={`t${i}-last`} error={errors[`t${i}.lastName`]}>
                      <Input id={`t${i}-last`} autoComplete={i === 0 ? 'family-name' : 'off'} value={t.lastName} {...inv(`t${i}.lastName`)} onChange={(e) => update(i, { lastName: e.target.value })} />
                    </Field>
                    <Field label={tt('Date of birth')} htmlFor={`t${i}-dob`} error={errors[`t${i}.dob`]}>
                      <Input id={`t${i}-dob`} type="date" max={nepalToday()} value={t.dateOfBirth} {...inv(`t${i}.dob`)} onChange={(e) => update(i, { dateOfBirth: e.target.value })} />
                    </Field>
                  </div>
                  {abroad && (
                    <div className="mt-3 grid gap-4 sm:grid-cols-[1fr_120px_170px]">
                      <Field label={tt('Passport number')} htmlFor={`t${i}-pp`} error={errors[`t${i}.number`]}>
                        <Input id={`t${i}-pp`} autoComplete="off" className="uppercase" value={t.number} {...inv(`t${i}.number`)} onChange={(e) => update(i, { number: e.target.value })} />
                      </Field>
                      <Field label={tt('Issued by')} htmlFor={`t${i}-ppc`} error={errors[`t${i}.country`]} hint={tt('2-letter code')}>
                        <Input id={`t${i}-ppc`} maxLength={2} className="uppercase" value={t.country} {...inv(`t${i}.country`)} onChange={(e) => update(i, { country: e.target.value })} />
                      </Field>
                      <Field label={tt('Expiry date')} htmlFor={`t${i}-ppe`} error={errors[`t${i}.expiry`]}>
                        <Input id={`t${i}-ppe`} type="date" min={query.endDate} value={t.expiry} {...inv(`t${i}.expiry`)} onChange={(e) => update(i, { expiry: e.target.value })} />
                      </Field>
                    </div>
                  )}
                </fieldset>
              ))}
            </div>
          </Card>

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">{tt('Contact details')}</h2>
            <p className="mb-5 text-sm text-ink-soft">{tt('We send the policy and anything from the insurer here.')}</p>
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
            <Checkbox id="declare" checked={declare} onChange={(v) => (setDeclare(v), setErrors({}))} invalid={!!errors.declare}>
              {tt('Every traveller lives in Nepal and is fit to travel. I understand that pre-existing medical conditions are not covered, and I’ve read the covers, the excess and the free-look terms.')}
            </Checkbox>
            {errors.declare && <p className="text-sm font-medium text-rhodo-600">{errors.declare}</p>}
            <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-faint">{tx('Next: you pay {0}; the insurer issues the policy straight after.', npr(changed ?? payable))}</p>
              <Button type="submit" variant="accent" size="lg" loading={submitting} className="w-full sm:w-auto">
                <Lock className="h-4 w-4" /> {submitting ? tt('Checking the premium…') : tt('Continue to payment')}
              </Button>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <p className="flex items-center gap-2 font-bold text-ink">
              <ShieldCheck className="h-5 w-5 text-brand-600" aria-hidden /> {plan.name}
            </p>
            <p className="text-sm text-ink-soft">{plan.insurerName}</p>
            <p className="mt-3 flex items-start gap-1.5 text-sm text-ink-soft">
              <Globe2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {offer.zoneLabel}: {offer.countries.map((c) => c.name).join(', ')}
            </p>
            <p className="mt-1 flex items-start gap-1.5 text-sm text-ink-soft">
              <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {tx('{0} to {1} ({2} day{3})', longDate(query.startDate), longDate(query.endDate), offer.days, offer.days === 1 ? '' : 's')}
            </p>
            <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm text-ink-soft">
              {breakdown.map((b, i) => (
                <div key={i} className="flex justify-between gap-3">
                  <span>
                    {tx('Traveller{0} × {1}', b.count > 1 ? 's' : '', b.count)}
                  </span>
                  <span className="tabular">{npr(b.totalPerPax * b.count)}</span>
                </div>
              ))}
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
            <PromoCodeBox className="mt-4" trip={{ insurance: { offerId, options } }} email={contact.email} applied={coupon} onChange={setCoupon} />
          </Card>
          <Card className="p-5">
            <h2 className="mb-2 font-bold text-ink">{tt('Cancelling')}</h2>
            <p className="text-sm text-ink-soft">{tx('Cancel within {0} days of buying, before the trip starts, for a full refund of the premium. After that the policy can’t be cancelled. Our service fee is not refunded.', plan.freeLookDays)}</p>
          </Card>
        </aside>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- booking page

/** The policy on a booking: insurer, period, travellers, covers, options and the free-look terms. */
export function InsuranceBookingPanel({ b, p }: { b: BookingSummary; p: InsuranceBookingDetails }) {
  const cancelled = !!p.cancelledAt || ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status);
  return (
    <Card as="section" className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold text-ink">
            <ShieldCheck className="h-5 w-5 text-brand-600" /> {tx('{0} travel insurance', p.planName)}
          </h2>
          <p className="mt-1 text-sm text-ink-soft">
            {tx('Insured by {0} · {1}: {2}', p.insurerName, p.zoneLabel, p.countries.map((c) => c.name).join(', '))}
          </p>
        </div>
        {p.testInventory && <span className="rounded-full bg-marigold-50 px-2.5 py-0.5 text-xs font-bold text-marigold-700 ring-1 ring-marigold-200">{tt('Test insurer · not a real policy')}</span>}
      </div>
      <div className="grid gap-3 rounded-2xl bg-cloud p-4 text-sm ring-1 ring-line sm:grid-cols-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Cover starts')}</p>
          <p className="font-bold text-ink">{longDate(p.startDate)}</p>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Cover ends')}</p>
          <p className="font-bold text-ink">{longDate(p.endDate)}</p>
          <p className="text-ink-soft">
            {tx('{0} day{1}', p.days, p.days === 1 ? '' : 's')}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Policy number')}</p>
          <p className="font-mono font-bold text-ink">{p.policyNumber ?? tt('After payment')}</p>
        </div>
      </div>
      {p.linkedBooking && (
        <p className="mt-3 text-sm text-ink-soft">
          {tx('For your trip: {0}', <Link to={`/booking/${p.linkedBooking.reference}`} className="font-semibold text-brand-700 underline">
            {p.linkedBooking.label} ({p.linkedBooking.reference})
          </Link>)}
        </p>
      )}
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Insured travellers')}</h3>
      <ul className="divide-y divide-line">
        {p.travellers.map((t, i) => (
          <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span className="flex items-center gap-2 font-semibold text-ink">
              <UserRound className="h-4 w-4 text-ink-faint" /> {t.name}
            </span>
            <span className="text-ink-soft">
              {tx('Born {0} · aged {1}{2}', fmtDate(t.dateOfBirth, { day: 'numeric', month: 'short', year: 'numeric' }), t.age, t.passportLast4 ? tt(' · passport ••••{0}', t.passportLast4) : '')}
            </span>
          </li>
        ))}
      </ul>
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('What’s covered')}</h3>
      <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {p.covers.map((c) => (
          <div key={c.code} className="flex justify-between gap-3">
            <dt className="text-ink-soft">{c.label}</dt>
            <dd className={cx('shrink-0 font-semibold tabular', c.limit === null ? 'text-ink-faint' : 'text-ink')}>{limitText(c)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3">
          <dt className="text-ink-soft">{tt('Excess per claim')}</dt>
          <dd className="shrink-0 font-semibold text-ink tabular">{p.excess ? tt('{0} {1}', p.excess.currency, p.excess.amount.toLocaleString('en-IN')) : tt('None')}</dd>
        </div>
      </dl>
      {!!p.options.length && (
        <p className="mt-3 flex items-center gap-1.5 text-sm text-ink-soft">
          <Check className="h-4 w-4 text-emerald-600" aria-hidden /> {tx('Extra cover: {0}', p.options.map((o) => o.label).join(', '))}
        </p>
      )}
      {(p.certificateUrl || p.wordingUrl) && (
        <p className="mt-3 flex flex-wrap gap-4 text-sm">
          {p.certificateUrl && (
            <a href={p.certificateUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand-700 underline">
              {tt('Insurer’s certificate')} <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {p.wordingUrl && (
            <a href={p.wordingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand-700 underline">
              {tt('Policy wording')} <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </p>
      )}
      <h3 className="mb-2 mt-6 font-bold text-ink">{tt('Cancelling')}</h3>
      {cancelled ? (
        <p className="text-sm text-ink-soft">{tt('This policy has been cancelled.')}</p>
      ) : (
        <ul className="space-y-1 text-sm text-ink-soft">
          {p.cancellation.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * The add-on on an international flight or tour booking: insure this trip (prefilled), or the policy already bought
 * for it. Hidden while insurance is switched off, or when the trip doesn't fit (a domestic flight, a trip under way).
 */
export function InsuranceAddOn({ b }: { b: BookingSummary }) {
  const { available } = useInsuranceAvailability();
  const [trip, setTrip] = useState<InsuranceTripPrefill | null>(null);
  const eligible = available && (b.productType === 'TOUR' || !!b.intlFlight) && ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED'].includes(b.status);
  useEffect(() => {
    if (!eligible) return;
    api
      .insuranceTrip(b.reference)
      .then((r) => setTrip(r.trip))
      .catch(() => setTrip(null));
  }, [eligible, b.reference]);
  if (!eligible || !trip) return null;
  if (trip.existingPolicies.length) {
    return (
      <Card className="flex items-center gap-3 p-4 text-sm">
        <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden />
        <span className="text-ink-soft">
          {tx('This trip is insured: {0}', trip.existingPolicies.map((r, i) => (
            <span key={r}>
              {i > 0 && ', '}
              <Link to={`/booking/${r}`} className="font-semibold text-brand-700 underline">
                {r}
              </Link>
            </span>
          )))}
        </span>
      </Card>
    );
  }
  return (
    <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-brand-600" aria-hidden />
        <div>
          <p className="font-bold text-ink">{tt('Add travel insurance for this trip')}</p>
          <p className="text-sm text-ink-soft">
            {tx('Medical emergencies, evacuation, cancellation and lost bags, {0} to {1}. We fill in the trip and the travellers for you.', fmtDate(trip.startDate), fmtDate(trip.endDate))}
          </p>
        </div>
      </div>
      <Link to={`/insurance?for=${b.reference}`} className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700">
        <ShieldCheck className="h-4 w-4" /> {tt('Get a quote')}
      </Link>
    </Card>
  );
}

export const insuranceSearchAgain = (p: InsuranceBookingDetails | null | undefined) =>
  p ? `/insurance?${insuranceQueryString({ countries: p.countries.map((c) => c.code), startDate: p.startDate, endDate: p.endDate, ages: p.travellers.map((t) => t.age) })}` : '/insurance';
