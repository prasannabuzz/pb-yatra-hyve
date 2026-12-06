import { PhoneInput } from '../components/Market';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Baby, Lock, Mail, Pencil, Phone, Plane, ShieldCheck, User, UserRound } from 'lucide-react';
import { FARE_MONEY_KEYS, type CouponCheck, type PassengerInput, type PricedOffer, type SavedTraveller } from '@yatrahyve/shared';
import { AirlineMonogram, cx } from '@yatrahyve/ui';
import { FareTable } from '../components/FlightCard';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, Button, Card, Checkbox, Field, Input, Select, Stepper } from '../components/ui';
import { useApp } from '../lib/app-context';
import { api, ApiError } from '../lib/api';
import { fmtDate, fmtDuration, nepalToday, npr } from '../lib/format';
import { clearCheckout, loadCheckout } from '../lib/store';

import { tt, tx } from '../lib/i18n';
const TITLES = { ADULT: ['Mr', 'Mrs', 'Ms', 'Miss'], CHILD: ['Mstr', 'Miss'] } as const;
const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
const NAT_LABEL: Record<string, string> = { NP: tt('Nepali'), IN: tt('Indian'), US: tt('Foreign national') };

interface PaxForm extends PassengerInput {
  key: string;
}

function emptyPax(paxType: 'ADULT' | 'CHILD', nationality: string, i: number): PaxForm {
  return { key: `${paxType}-${i}`, paxType, title: paxType === 'ADULT' ? 'Mr' : 'Mstr', firstName: '', lastName: '', gender: 'MALE', nationality, dateOfBirth: '', royalClubCardNumber: '' };
}

function age(dob: string, on: string) {
  const [y, m, d] = dob.split('-').map(Number);
  const [Y, M, D] = on.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}

/**
 * Can this saved traveller fill this seat? The fare was searched for one nationality group (Nepali, Indian or
 * foreign), and children must be 2–11 on every travel date.
 */
function fits(t: SavedTraveller, paxType: 'ADULT' | 'CHILD', fareNationality: string, firstDate: string, lastDate: string) {
  const group = (n: string) => (n === 'NP' || n === 'IN' ? n : 'FOREIGN');
  if (group(t.nationality) !== group(fareNationality)) return false;
  if (paxType === 'CHILD') return !!t.dateOfBirth && age(t.dateOfBirth, firstDate) >= 2 && age(t.dateOfBirth, lastDate) < 12;
  return !t.dateOfBirth || age(t.dateOfBirth, firstDate) >= 12;
}

export function SegmentSummary({ o, label }: { o: PricedOffer; label: string }) {
  return (
    <div className="rounded-2xl bg-cloud p-4 ring-1 ring-line">
      <div className="mb-3 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-ink-faint">
        <span>{label}</span>
        <span>{fmtDate(o.departureDate)}</span>
      </div>
      <div className="flex items-center gap-3">
        <AirlineMonogram code={o.airlineCode} size="sm" />
        <div className="flex flex-1 items-center gap-2">
          <div>
            <p className="text-lg font-extrabold tabular text-ink">{o.departureTime ?? '—'}</p>
            <p className="text-xs font-bold text-ink-soft">{o.origin}</p>
          </div>
          <div className="flex flex-1 flex-col items-center px-1 text-[11px] text-ink-faint">
            {fmtDuration(o.durationMinutes)}
            <span className="my-1 h-px w-full bg-line-strong" />
            {o.flightNumber}
          </div>
          <div className="text-right">
            <p className="text-lg font-extrabold tabular text-ink">{o.arrivalTime ?? '—'}</p>
            <p className="text-xs font-bold text-ink-soft">{o.destination}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CheckoutPage() {
  const state = useMemo(loadCheckout, []);
  const { user } = useApp();
  const navigate = useNavigate();
  const [step, setStep] = useState<'details' | 'review'>('details');
  const [pax, setPax] = useState<PaxForm[]>(() =>
    state
      ? [...Array.from({ length: state.search.adults }, (_, i) => emptyPax('ADULT', state.search.nationality, i)), ...Array.from({ length: state.search.children }, (_, i) => emptyPax('CHILD', state.search.nationality, i))]
      : [],
  );
  const [contact, setContact] = useState({ name: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [agree, setAgree] = useState(false);
  const [saved, setSaved] = useState<SavedTraveller[]>([]);
  const [saveTravellers, setSaveTravellers] = useState(true);
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);
  useEffect(() => {
    if (!user) return;
    api
      .travellers()
      .then((r) => setSaved(r.travellers))
      .catch(() => setSaved([]));
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return <Navigate to="/" replace />;
  const { search, outbound, inbound } = state;
  const lastDate = inbound?.departureDate ?? outbound.departureDate;

  const combined = (() => {
    const map = new Map<string, (typeof outbound.breakdown)[number]>();
    for (const o of [outbound, inbound].filter(Boolean) as PricedOffer[]) {
      for (const b of o.breakdown) {
        const m = map.get(b.paxType);
        if (!m) map.set(b.paxType, { ...b });
        else for (const k of FARE_MONEY_KEYS) m[k] = Math.round(((m[k] ?? 0) + (b[k] ?? 0)) * 100) / 100;
      }
    }
    return [...map.values()];
  })();
  const total = outbound.totalAmount + (inbound?.totalAmount ?? 0);
  const payable = coupon ? coupon.priceAfter : total;

  const update = (i: number, patch: Partial<PaxForm>) => setPax((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const fill = (i: number, t: SavedTraveller) => {
    const titles = TITLES[pax[i].paxType] as readonly string[];
    const title = titles.includes(t.title) ? t.title : pax[i].paxType === 'CHILD' ? (t.gender === 'FEMALE' ? 'Miss' : 'Mstr') : t.gender === 'FEMALE' ? 'Ms' : 'Mr';
    update(i, { title, firstName: t.firstName, lastName: t.lastName, gender: t.gender, dateOfBirth: t.dateOfBirth ?? '' });
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith(`p${i}.`))));
  };
  const usedName = (t: SavedTraveller, except: number) => pax.some((p, j) => j !== except && p.firstName.trim().toLowerCase() === t.firstName.toLowerCase() && p.lastName.trim().toLowerCase() === t.lastName.toLowerCase());

  const validateDetails = () => {
    const e: Record<string, string> = {};
    const today = nepalToday();
    pax.forEach((p, i) => {
      if (!p.firstName.trim()) e[`p${i}.firstName`] = 'Enter first name as on ID';
      else if (!NAME.test(p.firstName.trim())) e[`p${i}.firstName`] = 'Use English letters only';
      if (!p.lastName.trim()) e[`p${i}.lastName`] = 'Enter last name as on ID';
      else if (!NAME.test(p.lastName.trim())) e[`p${i}.lastName`] = 'Use English letters only';
      if (p.paxType === 'CHILD') {
        if (!p.dateOfBirth) e[`p${i}.dateOfBirth`] = 'Required for children';
        else if (p.dateOfBirth > today || age(p.dateOfBirth, outbound.departureDate) < 2 || age(p.dateOfBirth, lastDate) >= 12) e[`p${i}.dateOfBirth`] = 'Child must be 2–11 years old on travel dates';
      } else if (p.dateOfBirth && age(p.dateOfBirth, outbound.departureDate) < 12) e[`p${i}.dateOfBirth`] = 'Adults must be 12 or older';
    });
    if (contact.name.trim().length < 2) e['c.name'] = 'Enter contact name';
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) e['c.email'] = 'Enter a valid email — your e-ticket is sent here';
    if (!/^(\+?977)?9\d{9}$|^\+?\d{8,15}$/.test(contact.phone.replace(/[\s-]/g, ''))) e['c.phone'] = 'Enter a valid mobile number, e.g. 98XXXXXXXX';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const toReview = (ev: FormEvent) => {
    ev.preventDefault();
    if (!validateDetails()) {
      setTimeout(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setStep('review');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submit = async () => {
    setApiError(null);
    if (!agree) return setErrors({ agree: 'Please confirm the passenger names and fare rules' });
    setSubmitting(true);
    try {
      const res = await api.createBooking(
        {
          outboundOfferId: outbound.offerId,
          inboundOfferId: inbound?.offerId ?? null,
          passengers: pax.map(({ key: _k, ...p }) => ({ ...p, firstName: p.firstName.trim(), lastName: p.lastName.trim(), dateOfBirth: p.dateOfBirth || null, royalClubCardNumber: p.royalClubCardNumber || null })),
          contact: { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.replace(/[\s-]/g, '') },
          ...(user ? { saveTravellers } : {}),
          ...(coupon ? { couponCode: coupon.code } : {}),
        },
        state.idempotencyKey,
      );
      clearCheckout();
      navigate(`/booking/${res.booking.reference}`, { replace: true, state: { reservationError: res.reservationError } });
    } catch (e) {
      setApiError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Could not create booking'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  const summary = (
    <aside className="lg:sticky lg:top-24 lg:self-start">
      <Card className="overflow-hidden">
        <div className="border-b border-line bg-brand-900 px-5 py-4 text-white">
          <p className="text-xs font-bold uppercase tracking-wider text-brand-200">{tt('Your trip')}</p>
          <p className="mt-0.5 text-lg font-extrabold">
            {outbound.origin} {inbound ? '⇄' : '→'} {outbound.destination}
          </p>
          <p className="text-sm text-brand-200">
            {tx('{0} traveller{1} · {2} fare', pax.length, pax.length > 1 ? 's' : '', NAT_LABEL[search.nationality] ?? search.nationality)}
          </p>
        </div>
        <div className="space-y-3 p-5">
          <SegmentSummary o={outbound} label={tt('Departure')} />
          {inbound && <SegmentSummary o={inbound} label={tt('Return')} />}
          <div className="pt-2">
            <FareTable breakdown={combined} total={payable} coupon={coupon} />
          </div>
          <PromoCodeBox trip={{ flight: { outboundOfferId: outbound.offerId, inboundOfferId: inbound?.offerId ?? null } }} email={contact.email} applied={coupon} onChange={setCoupon} />
          <p className="flex gap-2 rounded-xl bg-sky-50 p-3 text-xs text-sky-700">
            <ShieldCheck className="h-4 w-4 shrink-0" /> {tx('We re-confirm the fare with {0} before holding your seat. If it changes, you’ll be asked first.', outbound.airlineName)}
          </p>
        </div>
      </Card>
    </aside>
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <button type="button" onClick={() => (step === 'review' ? setStep('details') : navigate(-1))} className="mb-1 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
            <ArrowLeft className="h-4 w-4" /> {step === 'review' ? tt('Edit passenger details') : tt('Back to flights')}
          </button>
          <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">{step === 'details' ? tt('Who’s flying?') : tt('Review your booking')}</h1>
        </div>
        <Stepper current={step === 'details' ? 1 : 2} className="w-full sm:w-auto" />
      </div>

      {apiError && (
        <Alert
          tone="error"
          className="mb-4"
          title={apiError.code === 'OFFER_EXPIRED' ? tt('Your selected fare has expired') : apiError.code === 'COUPON_NOT_VALID' ? tt('Your promo code can’t be used') : tt('We could not continue')}
          action={
            apiError.code === 'COUPON_NOT_VALID' ? (
              <button type="button" onClick={() => (setCoupon(null), setApiError(null))} className="font-semibold underline">
                {tt('Remove the code')}
              </button>
            ) : apiError.code === 'OFFER_EXPIRED' || apiError.code === 'CONFLICT' ? (
              <Link to={apiError.code === 'CONFLICT' ? '/manage' : '/'} className="font-semibold underline">
                {apiError.code === 'CONFLICT' ? tt('View my booking') : tt('Search again')}
              </Link>
            ) : undefined
          }
        >
          {apiError.message}
        </Alert>
      )}

      {step === 'details' ? (
        <form onSubmit={toReview} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
          <div className="space-y-5">
            {!user && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-800 ring-1 ring-brand-100">
                <span className="flex items-center gap-2">
                  <UserRound className="h-4 w-4" /> {tt('Log in to fill your details faster and keep all trips in one place.')}
                </span>
                <Link to="/login" className="font-bold underline">
                  {tt('Log in')}
                </Link>
              </div>
            )}
            {pax.map((p, i) => {
              const k = (f: string) => `p${i}.${f}`;
              return (
                <Card key={p.key} as="section" className="p-5 sm:p-6">
                  <h2 className="mb-5 flex items-center gap-3 font-bold text-ink">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-700">{p.paxType === 'ADULT' ? <User className="h-4 w-4" /> : <Baby className="h-4 w-4" />}</span>
                    <span>
                      {tx('Traveller {0}{1}', i + 1, <span className="block text-xs font-medium text-ink-faint">{p.paxType === 'ADULT' ? tt('Adult (12+ years)') : tt('Child (2–11 years)')}</span>)}
                    </span>
                  </h2>
                  {(() => {
                    const options = saved.filter((t) => fits(t, p.paxType, search.nationality, outbound.departureDate, lastDate));
                    if (!options.length) return null;
                    return (
                      <div className="mb-5 flex flex-wrap items-center gap-2" role="group" aria-label={tt('Fill traveller {0} from saved travellers', i + 1)}>
                        <span className="text-xs font-bold uppercase tracking-wider text-ink-faint">{tt('Saved')}</span>
                        {options.map((t) => {
                          const on = p.firstName.trim().toLowerCase() === t.firstName.toLowerCase() && p.lastName.trim().toLowerCase() === t.lastName.toLowerCase();
                          const taken = usedName(t, i);
                          return (
                            <button
                              key={t.id}
                              type="button"
                              disabled={taken}
                              aria-pressed={on}
                              onClick={() => fill(i, t)}
                              title={taken ? tt('Already added as another traveller') : undefined}
                              className={cx('rounded-full px-3 py-1.5 text-sm font-semibold ring-1 transition-colors disabled:opacity-40', on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-ink ring-line hover:ring-brand-300')}
                            >
                              {t.firstName} {t.lastName}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()}
                  <div className="grid gap-4 sm:grid-cols-[120px_1fr_1fr]">
                    <Field label={tt('Title')} htmlFor={k('title')}>
                      <Select id={k('title')} value={p.title} onChange={(e) => update(i, { title: e.target.value, gender: ['Mrs', 'Ms', 'Miss'].includes(e.target.value) ? 'FEMALE' : 'MALE' })}>
                        {TITLES[p.paxType].map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={tt('First & middle name')} htmlFor={k('firstName')} error={errors[k('firstName')]}>
                      <Input id={k('firstName')} autoComplete={i === 0 ? 'given-name' : 'off'} placeholder={tt('As on citizenship / passport')} value={p.firstName} invalid={!!errors[k('firstName')]} onChange={(e) => update(i, { firstName: e.target.value })} />
                    </Field>
                    <Field label={tt('Last name')} htmlFor={k('lastName')} error={errors[k('lastName')]}>
                      <Input id={k('lastName')} autoComplete={i === 0 ? 'family-name' : 'off'} value={p.lastName} invalid={!!errors[k('lastName')]} onChange={(e) => update(i, { lastName: e.target.value })} />
                    </Field>
                    <Field label={tt('Gender')} htmlFor={k('gender')}>
                      <Select id={k('gender')} value={p.gender} onChange={(e) => update(i, { gender: e.target.value as 'MALE' | 'FEMALE' })}>
                        <option value="MALE">{tt('Male')}</option>
                        <option value="FEMALE">{tt('Female')}</option>
                      </Select>
                    </Field>
                    <Field label={p.paxType === 'CHILD' ? tt('Date of birth') : tt('Date of birth (optional)')} htmlFor={k('dateOfBirth')} error={errors[k('dateOfBirth')]}>
                      <Input id={k('dateOfBirth')} type="date" max={nepalToday()} value={p.dateOfBirth ?? ''} invalid={!!errors[k('dateOfBirth')]} onChange={(e) => update(i, { dateOfBirth: e.target.value })} />
                    </Field>
                    <Field label={tt('Nationality')} htmlFor={k('nat')} hint={tt('Matches the fare you searched')}>
                      <Input id={k('nat')} value={NAT_LABEL[p.nationality] ?? p.nationality} readOnly />
                    </Field>
                    <Field label={tt('Royal Club card (optional)')} htmlFor={k('rc')} className="sm:col-span-3 sm:max-w-sm" hint={tt('Buddha Air frequent flyer number')}>
                      <Input id={k('rc')} value={p.royalClubCardNumber ?? ''} onChange={(e) => update(i, { royalClubCardNumber: e.target.value })} inputMode="numeric" />
                    </Field>
                  </div>
                </Card>
              );
            })}

            <Card as="section" className="p-5 sm:p-6">
              <h2 className="font-bold text-ink">{tt('Contact details')}</h2>
              <p className="mb-5 text-sm text-ink-soft">{tt('We’ll send the e-ticket and any schedule changes here.')}</p>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={tt('Full name')} htmlFor="c-name" error={errors['c.name']}>
                  <Input id="c-name" autoComplete="name" value={contact.name} invalid={!!errors['c.name']} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
                </Field>
                <Field label={tt('Email')} htmlFor="c-email" error={errors['c.email']}>
                  <Input id="c-email" type="email" autoComplete="email" value={contact.email} invalid={!!errors['c.email']} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
                </Field>
                <Field label={tt('Mobile number')} htmlFor="c-phone" error={errors['c.phone']}>
                  <PhoneInput id="c-phone" type="tel" inputMode="tel" autoComplete="tel" value={contact.phone} invalid={!!errors['c.phone']} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
                </Field>
              </div>
            </Card>

            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              {user ? (
                <Checkbox id="save-travellers" checked={saveTravellers} onChange={setSaveTravellers}>
                  {tt('Save these travellers to my account for next time')}
                </Checkbox>
              ) : (
                <span />
              )}
              <Button type="submit" variant="accent" size="lg" className="w-full sm:w-auto">
                {tt('Review booking')} <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
          {summary}
        </form>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
          <div className="space-y-5">
            <Card as="section" className="p-5 sm:p-6">
              <h2 className="mb-4 flex items-center gap-2 font-bold text-ink">
                <Plane className="h-5 w-5 text-brand-600" /> {tt('Flights')}
              </h2>
              <div className="grid gap-3 md:grid-cols-2">
                <SegmentSummary o={outbound} label={tt('Departure')} />
                {inbound && <SegmentSummary o={inbound} label={tt('Return')} />}
              </div>
              <ul className="mt-4 grid gap-1.5 text-sm text-ink-soft sm:grid-cols-2">
                {[...new Set([...outbound.conditions, ...(inbound?.conditions ?? [])])].map((c) => (
                  <li key={c}>• {c}</li>
                ))}
              </ul>
            </Card>

            <Card as="section" className="p-5 sm:p-6">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="flex items-center gap-2 font-bold text-ink">
                  <User className="h-5 w-5 text-brand-600" /> {tt('Travellers')}
                </h2>
                <button onClick={() => setStep('details')} className="inline-flex items-center gap-1 text-sm font-bold text-brand-700">
                  <Pencil className="h-3.5 w-3.5" /> {tt('Edit')}
                </button>
              </div>
              <ul className="divide-y divide-line">
                {pax.map((p, i) => (
                  <li key={p.key} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <span className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-mist text-xs font-bold text-ink-soft">{i + 1}</span>
                      <span>
                        <span className="block font-bold uppercase tracking-wide text-ink">
                          {p.title} {p.firstName} {p.lastName}
                        </span>
                        <span className="text-xs text-ink-faint">
                          {p.paxType === 'ADULT' ? tt('Adult') : tt('Child')} · {p.gender === 'MALE' ? tt('Male') : tt('Female')} · {NAT_LABEL[p.nationality] ?? p.nationality}
                          {p.dateOfBirth ? tt(' · Born {0}', fmtDate(p.dateOfBirth, { day: 'numeric', month: 'short', year: 'numeric' })) : ''}
                        </span>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 grid gap-2 rounded-2xl bg-cloud p-4 text-sm ring-1 ring-line sm:grid-cols-3">
                <span className="flex items-center gap-2 font-semibold text-ink">
                  <UserRound className="h-4 w-4 text-ink-faint" /> {contact.name}
                </span>
                <span className="flex items-center gap-2 truncate text-ink-soft">
                  <Mail className="h-4 w-4 text-ink-faint" /> {contact.email}
                </span>
                <span className="flex items-center gap-2 text-ink-soft">
                  <Phone className="h-4 w-4 text-ink-faint" /> {contact.phone}
                </span>
              </div>
            </Card>

            <Card className="space-y-4 p-5 sm:p-6">
              <Checkbox id="agree" checked={agree} onChange={(v) => (setAgree(v), setErrors({}))} invalid={!!errors.agree}>
                {tt('I confirm each traveller’s name matches their government ID and I accept the fare rules above. Name changes may not be possible after the ticket is issued.')}
              </Checkbox>
              {errors.agree && <p className="text-sm font-medium text-rhodo-600">{errors.agree}</p>}
              <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-ink-faint">
                  {tx('Next: we hold your seat with the airline and you pay {0}. Nothing is charged yet.', <b className="text-ink">{npr(payable)}</b>)}
                </p>
                <Button variant="accent" size="lg" loading={submitting} onClick={submit} className={cx('w-full sm:w-auto')}>
                  <Lock className="h-4 w-4" /> {submitting ? tt('Holding your seat…') : tt('Hold seat & go to payment')}
                </Button>
              </div>
            </Card>
          </div>
          {summary}
        </div>
      )}
    </div>
  );
}
