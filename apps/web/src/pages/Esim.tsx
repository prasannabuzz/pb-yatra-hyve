import { PhoneInput, Approx } from '../components/Market';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, CheckCircle2, ChevronDown, Copy, Download, FlaskConical, Globe2, Infinity as InfinityIcon, Lock, Minus, Plus, QrCode, SearchX, Signal, Smartphone, Wifi } from 'lucide-react';
import { MAX_ESIMS_PER_BOOKING, type BookingSummary, type CouponCheck, type EsimBookingDetails, type EsimPackageView, type EsimSearchResponse } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { EsimSearchForm, EsimTestNote, useEsimAvailability } from '../components/EsimSearchForm';
import { PromoCodeBox } from '../components/PromoCode';
import { Alert, Button, ButtonLink, Card, Checkbox, EmptyState, Field, Input, Segmented, Skeleton } from '../components/ui';
import { api, ApiError, eticketUrl } from '../lib/api';
import { useApp } from '../lib/app-context';
import { newIdempotencyKey, npr } from '../lib/format';

import { tt, tx } from '../lib/i18n';
/** Travel eSIM on the consumer site (6.2): plans for a destination, checkout, and the delivered eSIM. */

const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
export const countryName = (c: string) => {
  try {
    return regionNames?.of(c) ?? c;
  } catch {
    return c;
  }
};

type Sort = 'price' | 'data' | 'days';

const perDay = (p: EsimPackageView) => p.price / p.validityDays;

function PackageCard({ p, onChoose, cheapest }: { p: EsimPackageView; onChoose: () => void; cheapest: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Card as="article" className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-faint">
            {p.operatorName}
            {p.testInventory && (
              <span className="inline-flex items-center gap-1 rounded-md bg-marigold-100 px-1.5 py-0.5 text-[11px] font-bold normal-case tracking-normal text-marigold-700" title={tt('Test supplier: the eSIM can’t be installed')}>
                <FlaskConical className="h-3 w-3" aria-hidden /> {tt('Test')}
              </span>
            )}
            {cheapest && <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold normal-case tracking-normal text-emerald-700 ring-1 ring-emerald-200">{tt('Best value')}</span>}
          </p>
          <h3 className="mt-1 flex items-center gap-2 text-2xl font-extrabold text-ink">
            {p.unlimited ? <InfinityIcon className="h-6 w-6 text-brand-600" aria-hidden /> : null}
            {p.dataLabel}
            <span className="text-base font-semibold text-ink-soft">{tx('· {0} days', p.validityDays)}</span>
          </h3>
          <p className="text-sm text-ink-soft">{p.kind === 'LOCAL' ? p.destinationName : tt('{0} · {1} countries', p.destinationName, p.countries.length)}</p>
        </div>
        <div className="text-right">
          <p className="text-xl font-extrabold text-ink">{npr(p.price)}</p><Approx npr={p.price} />
          <p className="text-xs text-ink-faint">{tx('{0} a day', npr(Math.round(perDay(p))))}</p>
        </div>
      </div>
      <ul className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-semibold text-ink-soft">
        <li className="inline-flex items-center gap-1 rounded-md bg-mist px-1.5 py-0.5">
          <Wifi className="h-3 w-3" aria-hidden /> {tx('Data only{0}', p.voiceMinutes ? tt(' + {0} min', p.voiceMinutes) : '')}
        </li>
        {[...new Set(p.networks.flatMap((n) => n.types))].slice(0, 2).map((t) => (
          <li key={t} className="inline-flex items-center gap-1 rounded-md bg-mist px-1.5 py-0.5">
            <Signal className="h-3 w-3" aria-hidden /> {t}
          </li>
        ))}
        {p.rechargeable && <li className="rounded-md bg-mist px-1.5 py-0.5">{tt('Top-up possible')}</li>}
        {p.kyc && <li className="rounded-md bg-marigold-50 px-1.5 py-0.5 text-marigold-700">{tt('ID check needed')}</li>}
      </ul>
      {p.fairUsage && <p className="mt-2 text-xs text-ink-faint">{tx('Fair use: {0}', p.fairUsage)}</p>}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="mt-3 inline-flex items-center gap-1 self-start text-sm font-semibold text-brand-700">
        {tt('Networks and countries')} <ChevronDown className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="mt-2 rounded-xl bg-cloud p-3 text-sm text-ink-soft ring-1 ring-line">
          {p.networks.length ? (
            <ul className="space-y-1">
              {p.networks.map((n) => (
                <li key={`${n.country}-${n.name}`}>
                  <b className="text-ink">{countryName(n.country)}</b>: {n.name} {n.types.length ? tt('({0})', n.types.join(', ')) : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p>{tx('Works in {0}.', p.countries.map(countryName).join(', '))}</p>
          )}
        </div>
      )}
      <Button variant="accent" className="mt-4" onClick={onChoose}>
        {tt('Choose this plan')}
      </Button>
    </Card>
  );
}

/** /esim?destination=TH: compare the plans for a destination. */
export function EsimPage() {
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const destination = query.get('destination');
  const { available } = useEsimAvailability();
  const { meta } = useApp();
  const [data, setData] = useState<EsimSearchResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [sort, setSort] = useState<Sort>('price');
  const [scope, setScope] = useState<'all' | 'local' | 'multi'>('all');

  useEffect(() => {
    if (!destination) return;
    let live = true;
    setData(null);
    setError(null);
    api
      .esimPackages(destination)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong')));
    return () => {
      live = false;
    };
  }, [destination]);

  const list = useMemo(() => {
    const all = data?.packages ?? [];
    const f = all.filter((p) => scope === 'all' || (scope === 'local' ? p.kind === 'LOCAL' : p.kind !== 'LOCAL'));
    const mb = (p: EsimPackageView) => (p.unlimited ? Number.MAX_SAFE_INTEGER : (p.dataMb ?? 0));
    return [...f].sort((a, b) => (sort === 'price' ? a.price - b.price : sort === 'data' ? mb(b) - mb(a) || a.price - b.price : b.validityDays - a.validityDays || a.price - b.price));
  }, [data, sort, scope]);
  const best = useMemo(() => {
    const priced = (data?.packages ?? []).filter((p) => !p.unlimited && p.dataMb);
    return priced.length > 2 ? priced.reduce((a, b) => (a.price / a.dataMb! <= b.price / b.dataMb! ? a : b)).id : null;
  }, [data]);

  if (meta && !available) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="info" title={tt('Travel eSIMs aren’t available right now')}>
          {tt('Please check back soon.')}
        </Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <h1 className="mb-1 text-2xl font-extrabold text-ink sm:text-3xl">{data?.destination ? tt('eSIM plans for {0}', data.destination.name) : tt('Travel eSIM')}</h1>
      <p className="mb-4 text-ink-soft">{tt('Mobile data abroad without a local SIM. Buy now, get the QR code by email, install it before you fly.')}</p>
      <EsimSearchForm initial={destination} compact />
      {!destination ? (
        <EsimHowItWorks className="mt-6" />
      ) : error ? (
        <Alert tone="error" className="mt-6" title={error.code === 'PRODUCT_UNAVAILABLE' ? tt('Travel eSIMs aren’t available right now') : tt('We couldn’t load the plans')}>
          {error.message}
        </Alert>
      ) : !data ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-60 rounded-3xl" />
          ))}
        </div>
      ) : !data.packages.length ? (
        <div className="mt-6">
          <EmptyState icon={<SearchX className="h-6 w-6" />} title={tt('No plans for this destination yet')}>
            {tt('Try a nearby country, or a regional plan that covers it.')}
          </EmptyState>
        </div>
      ) : (
        <>
          {data.packages.some((p) => p.testInventory) && <EsimTestNote className="mt-5" />}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-soft">
              {tx('{0} plan{1} · prices per eSIM, taxes included', <b className="text-ink">{list.length}</b>, list.length === 1 ? '' : 's')}
            </p>
            <div className="flex flex-wrap gap-2">
              {data.packages.some((p) => p.kind !== 'LOCAL') && data.packages.some((p) => p.kind === 'LOCAL') && (
                <Segmented size="sm" label={tt('Coverage')} value={scope} onChange={setScope} options={[{ value: 'all', label: tt('All') }, { value: 'local', label: tt('This country') }, { value: 'multi', label: tt('Multi-country') }]} />
              )}
              <Segmented size="sm" label={tt('Sort by')} value={sort} onChange={setSort} options={[{ value: 'price', label: tt('Cheapest') }, { value: 'data', label: tt('Most data') }, { value: 'days', label: tt('Longest') }]} />
            </div>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((p) => (
              <PackageCard key={p.id} p={p} cheapest={p.id === best} onChoose={() => navigate(`/esim/checkout?${new URLSearchParams({ package: p.id })}`)} />
            ))}
          </div>
          <EsimHowItWorks className="mt-8" />
        </>
      )}
    </div>
  );
}

function EsimHowItWorks({ className }: { className?: string }) {
  const steps = [
    { Icon: Smartphone, title: tt('Check your phone'), text: tt('It must support eSIM and be unlocked. Most phones from the last few years do.') },
    { Icon: QrCode, title: tt('Get your QR code'), text: tt('We email it the moment your eSIM is ready. It’s also on your booking.') },
    { Icon: Globe2, title: tt('Install before you fly'), text: tt('Scan it on Wi-Fi at home. The plan starts when it first connects abroad.') },
  ];
  return (
    <Card className={cx('p-5 sm:p-6', className)}>
      <h2 className="mb-4 font-bold text-ink">{tt('How a travel eSIM works')}</h2>
      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map(({ Icon, title, text }, i) => (
          <li key={title} className="flex gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
              <Icon className="h-5 w-5" aria-hidden />
            </span>
            <span>
              <b className="block text-ink">
                {i + 1}. {title}
              </b>
              <span className="text-sm text-ink-soft">{text}</span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** /esim/checkout?package=…: how many, contact, promo code, then pay on the booking page. */
export function EsimCheckoutPage() {
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const id = query.get('package');
  const { user } = useApp();
  const [pkg, setPkg] = useState<EsimPackageView | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [contact, setContact] = useState({ name: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '' });
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);

  useEffect(() => {
    if (!id) return;
    api
      .esimPackage(id)
      .then((r) => setPkg(r.package))
      .catch((e) => setLoadError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong')));
  }, [id]);
  useEffect(() => {
    if (user) setContact((c) => ({ name: c.name || user.fullName, email: c.email || user.email, phone: c.phone || (user.phone ?? '') }));
  }, [user]);
  // A promo code was checked for one quantity; changing it means checking again.
  useEffect(() => setCoupon(null), [quantity]);

  if (!id) return <Navigate to="/esim" replace />;
  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('This plan is no longer available')} action={<Link to="/esim" className="font-semibold underline">{tt('See other plans')}</Link>}>
          {loadError.message}
        </Alert>
      </div>
    );
  }
  if (!pkg) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  }

  const total = pkg.price * quantity;
  const payable = coupon ? coupon.priceAfter : total;

  const validate = () => {
    const e: Record<string, string> = {};
    if (contact.name.trim().length < 2) e['c.name'] = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) e['c.email'] = 'Enter a valid email: the QR code is sent here';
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
      const { booking } = await api.createEsimBooking({ packageId: pkg.id, quantity, contact: { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() }, ...(coupon ? { couponCode: coupon.code } : {}) }, key);
      navigate(`/booking/${booking.reference}`);
    } catch (e) {
      // A failed attempt may have created a booking under this key: never reuse it.
      setKey(newIdempotencyKey());
      setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Something went wrong. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Link to={`/esim?${new URLSearchParams({ destination: pkg.destination })}`} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Other plans')}
      </Link>
      <h1 className="mb-4 text-2xl font-extrabold text-ink sm:text-3xl">{tt('Your eSIM')}</h1>
      {pkg.testInventory && <EsimTestNote className="mb-4" />}
      {error && (
        <Alert tone="error" className="mb-4" title={error.code === 'COUPON_NOT_VALID' ? tt('Your promo code can’t be used') : tt('We couldn’t create your booking')} action={error.code === 'COUPON_NOT_VALID' ? <button type="button" onClick={() => (setCoupon(null), setError(null))} className="font-semibold underline">{tt('Remove the code')}</button> : undefined}>
          {error.message}
        </Alert>
      )}
      <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-5">
          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">{tt('How many eSIMs?')}</h2>
            <p className="mb-4 text-sm text-ink-soft">{tt('One per phone. Each comes with its own QR code.')}</p>
            <div className="flex items-center gap-3">
              <Button type="button" variant="secondary" aria-label={tt('One fewer')} disabled={quantity <= 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))}>
                <Minus className="h-4 w-4" />
              </Button>
              <output className="min-w-10 text-center text-2xl font-extrabold tabular text-ink" aria-live="polite" aria-label={tt('Number of eSIMs')}>
                {quantity}
              </output>
              <Button type="button" variant="secondary" aria-label={tt('One more')} disabled={quantity >= MAX_ESIMS_PER_BOOKING} onClick={() => setQuantity((q) => Math.min(MAX_ESIMS_PER_BOOKING, q + 1))}>
                <Plus className="h-4 w-4" />
              </Button>
              <span className="text-sm text-ink-faint">{tx('Up to {0}', MAX_ESIMS_PER_BOOKING)}</span>
            </div>
          </Card>

          <Card as="section" className="p-5 sm:p-6">
            <h2 className="font-bold text-ink">{tt('Where should we send it?')}</h2>
            <p className="mb-5 text-sm text-ink-soft">{tt('The QR code and installation steps go to this email as soon as the eSIM is ready.')}</p>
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
            <Checkbox id="agree" checked={agree} onChange={(v) => (setAgree(v), setErrors({}))} invalid={!!errors.agree}>
              {tt('My phone supports eSIM and is unlocked. I understand an eSIM can’t be cancelled or refunded once it has been delivered.')}
            </Checkbox>
            {errors.agree && <p className="text-sm font-medium text-rhodo-600">{errors.agree}</p>}
            <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-faint">
                {tx('Next: you pay {0}, then we deliver the eSIM, usually within a minute.', <b className="text-ink">{npr(payable)}</b>)}
              </p>
              <Button type="submit" variant="accent" size="lg" loading={submitting} className="w-full sm:w-auto">
                <Lock className="h-4 w-4" /> {submitting ? tt('Creating your booking…') : tt('Go to payment')}
              </Button>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">{pkg.operatorName}</p>
            <p className="text-xl font-extrabold text-ink">
              {tx('{0} · {1} days', pkg.dataLabel, pkg.validityDays)}
            </p>
            <p className="text-sm text-ink-soft">{pkg.kind === 'LOCAL' ? pkg.destinationName : tt('{0}: {1}', pkg.destinationName, pkg.countries.map(countryName).join(', '))}</p>
            <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm text-ink-soft">
              <div className="flex justify-between">
                <span>
                  {quantity} × {npr(pkg.price)}
                </span>
                <span className="tabular">{npr(total)}</span>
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
            <PromoCodeBox className="mt-4" trip={{ esim: { packageId: pkg.id, quantity } }} email={contact.email} applied={coupon} onChange={setCoupon} />
          </Card>
          <Card className="p-5 text-sm text-ink-soft">
            <h2 className="mb-2 font-bold text-ink">{tt('Good to know')}</h2>
            <ul className="space-y-1.5">
              <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {tx('The {0} days start when the eSIM first connects at your destination.', pkg.validityDays)}</li>
              <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {tt('Keep your Nepali SIM for calls and texts; use the eSIM for data.')}</li>
              <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {tt('If we can’t deliver it, you get a full refund.')}</li>
            </ul>
          </Card>
        </aside>
      </form>
    </div>
  );
}

function CopyValue({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={tt('Copy {0}', label)}
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex min-h-8 items-center gap-1 px-1 text-xs font-semibold text-brand-700 hover:text-brand-900"
    >
      <Copy className="h-3.5 w-3.5" /> {copied ? tt('Copied') : tt('Copy')}
    </button>
  );
}

/** The eSIM part of a booking: what was bought, and once delivered, each QR code with its steps. */
export function EsimBookingPanel({ b, e }: { b: BookingSummary; e: EsimBookingDetails }) {
  const ins = e.installation;
  return (
    <Card as="section" className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold text-ink">
            <Smartphone className="h-5 w-5 text-brand-600" /> {tt('Travel eSIM')}
          </h2>
          <p className="mt-1 text-lg font-extrabold text-ink">
            {tx('{0} · {1} days', e.dataLabel, e.validityDays)}
          </p>
          <p className="text-sm text-ink-soft">
            {tx('{0} · {1} · {2} eSIM{3}', e.operatorName, e.countries.length > 1 ? tt('{0}: {1}', e.destinationName, e.countries.map(countryName).join(', ')) : e.destinationName, e.quantity, e.quantity > 1 ? 's' : '')}
          </p>
        </div>
        {e.testInventory && <span className="rounded-full bg-marigold-50 px-2.5 py-0.5 text-xs font-bold text-marigold-700 ring-1 ring-marigold-200">{tt('Test eSIM · can’t be installed')}</span>}
      </div>

      {e.delivery === 'DELIVERED' && e.sims.length > 0 && (
        <>
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {e.sims.map((s, i) => (
              <div key={s.iccid} className="rounded-2xl bg-cloud p-4 ring-1 ring-line">
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">{e.sims.length > 1 ? tt('eSIM {0} of {1}', i + 1, e.sims.length) : tt('Your eSIM')}</p>
                {s.qrCodeImage ? (
                  <img src={s.qrCodeImage} alt={tt('QR code to install eSIM {0}', i + 1)} className="mx-auto h-52 w-52 rounded-xl bg-white p-2 ring-1 ring-line" />
                ) : (
                  <p className="text-sm text-ink-faint">{tt('QR code not available here.')}</p>
                )}
                {s.appleInstallUrl && (
                  <ButtonLink href={s.appleInstallUrl} variant="secondary" size="sm" className="mt-3 w-full justify-center" target="_blank" rel="noreferrer">
                    {tt('Install on this iPhone')}
                  </ButtonLink>
                )}
                <dl className="mt-3 space-y-2 text-sm">
                  {s.smdpAddress && (
                    <div>
                      <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('SM-DP+ address')}</dt>
                      <dd className="flex items-center justify-between gap-2 break-all font-mono text-ink">
                        {s.smdpAddress} <CopyValue text={s.smdpAddress} label={tt('SM-DP+ address')} />
                      </dd>
                    </div>
                  )}
                  {s.activationCode && (
                    <div>
                      <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Activation code')}</dt>
                      <dd className="flex items-center justify-between gap-2 break-all font-mono text-ink">
                        {s.activationCode} <CopyValue text={s.activationCode} label={tt('activation code')} />
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('ICCID')}</dt>
                    <dd className="font-mono text-xs text-ink-soft">{s.iccid}</dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <ButtonLink href={eticketUrl(b.reference)} variant="accent">
              <Download className="h-4 w-4" /> {tt('Download eSIM details (PDF)')}
            </ButtonLink>
            {ins?.guideUrl && (
              <ButtonLink href={ins.guideUrl} variant="secondary" target="_blank" rel="noreferrer">
                {tt('Supplier’s installation guide')}
              </ButtonLink>
            )}
          </div>
          {ins && (
            <div className="mt-5 grid gap-4 md:grid-cols-3">
              <Steps title={tt('Install with the QR code')} steps={ins.qrSteps} />
              <Steps title={tt('Or enter the codes by hand')} steps={ins.manualSteps} />
              <Steps title={tt('When you arrive')} steps={[...ins.networkSteps, ...(ins.apn ? [`If asked for an APN, use: ${ins.apn}`] : []), ...(ins.roaming && !ins.networkSteps.length ? ['Turn on data roaming for this eSIM.'] : [])]} />
            </div>
          )}
          <Alert tone="info" className="mt-4" title={tt('Keep this safe')}>
            {tt('Anyone with the QR code can install the eSIM, and it installs only once. Don’t delete it from your phone after installing.')}
          </Alert>
        </>
      )}
    </Card>
  );
}

function Steps({ title, steps }: { title: string; steps: string[] }) {
  if (!steps.length) return null;
  return (
    <div>
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-ink">
        <CheckCircle2 className="h-4 w-4 text-brand-600" /> {title}
      </h3>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-soft">
        {steps.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
    </div>
  );
}
