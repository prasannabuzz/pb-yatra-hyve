import { useMarket } from '../lib/market';
import { PhoneInput } from '../components/Market';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, MessageSquare, CheckCircle2, Clock, Eye, EyeOff, KeyRound, LifeBuoy, Mail, Phone, Plane, PlaneTakeoff, Search, ShieldCheck, Ticket, UserRound } from 'lucide-react';
import { MARKETING_CONSENT_WORDING, type Airport, type BookingSummary } from '@yatrahyve/shared';
import { DemoTag, Logo, StatusPill, cx } from '@yatrahyve/ui';
import { Alert, Button, Card, Checkbox, EmptyState, Field, Input, Segmented, Select, Skeleton } from '../components/ui';
import { HeroBackdrop } from '../components/Artwork';
import { useApp } from '../lib/app-context';
import { api, ApiError } from '../lib/api';
import { cms, staticSeo, useCms, useContact, useSeo } from '../lib/cms';
import { FaqList } from '../components/CmsBlocks';
import { isDemo } from '../lib/mode';
import { BookingRow } from './Manage';

import { tt, tx } from '../lib/i18n';
/* ============================================================ flight status */

type StatusResult = Awaited<ReturnType<typeof api.flightStatus>>;

export function FlightStatusPage() {
  const { airports } = useApp();
  const [from, setFrom] = useState('KTM');
  const [to, setTo] = useState('');
  const [data, setData] = useState<StatusResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!from || !to || from === to) return setError(tt('Choose two different airports.'));
    setBusy(true);
    setError(null);
    try {
      setData(await api.flightStatus(from, to));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tt('Could not load status'));
      setData(null);
    } finally {
      setBusy(false);
    }
  };
  const opts = (exclude: string) =>
    airports
      .filter((a: Airport) => a.code !== exclude)
      .map((a) => (
        <option key={a.code} value={a.code}>
          {a.name} ({a.code})
        </option>
      ));

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-600">{tt('Flight status')}</p>
      <h1 className="mt-1 text-3xl font-extrabold text-ink">{tt('Is my flight on time?')}</h1>
      <p className="mt-1 text-ink-soft">{tt('Today’s departure information, straight from the airline.')}</p>
      <Card className="mt-6 p-5">
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label={tt('From')} htmlFor="fs-from">
            <Select id="fs-from" value={from} onChange={(e) => setFrom(e.target.value)}>
              <option value="">{tt('Select')}</option>
              {opts(to)}
            </Select>
          </Field>
          <Field label={tt('To')} htmlFor="fs-to">
            <Select id="fs-to" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">{tt('Select')}</option>
              {opts(from)}
            </Select>
          </Field>
          <Button type="submit" size="lg" className="h-12" loading={busy}>
            <Search className="h-4 w-4" /> {tt('Check status')}
          </Button>
        </form>
      </Card>
      {error && <Alert tone="error" className="mt-4">{error}</Alert>}
      {data && (
        <div className="mt-6 space-y-4">
          {data.results.map((r) => (
            <Card key={r.airline} className="overflow-hidden">
              <p className="border-b border-line bg-cloud px-5 py-3 font-bold text-ink">{r.airline}</p>
              {r.flights.length === 0 ? (
                <p className="p-5 text-sm text-ink-soft">{tt('No status information for this route right now.')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {r.flights.map((f, i) => {
                    const late = /delay|cancel/i.test(f.status ?? '');
                    return (
                      <li key={`${f.flightNumber}-${i}`} className="grid grid-cols-[1fr_auto] items-center gap-2 px-5 py-4 sm:grid-cols-[140px_1fr_auto]">
                        <span className="flex items-center gap-2 font-extrabold text-ink">
                          <PlaneTakeoff className="h-4 w-4 text-brand-600" /> {f.flightNumber ?? '—'}
                        </span>
                        <span className="order-3 col-span-2 text-sm text-ink-soft sm:order-none sm:col-span-1">
                          <Clock className="mr-1 inline h-3.5 w-3.5" /> {tx('Scheduled {0}{1}{2}', <b className="tabular text-ink">{f.scheduledDeparture ?? '—'}</b>, f.estimatedDeparture && f.estimatedDeparture !== f.scheduledDeparture && (
                            <>
                              {tx('· Estimated {0}', <b className="tabular text-marigold-700">{f.estimatedDeparture}</b>)}
                            </>
                          ), f.remarks && <span className="block text-xs text-ink-faint">{f.remarks}</span>)}
                        </span>
                        <StatusPill status={late ? 'DEGRADED' : 'OPERATIONAL'} label={f.status ?? tt('Unknown')} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

/* ================================================================== auth */

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="mx-auto grid min-h-[calc(100vh-12rem)] max-w-6xl items-stretch gap-0 px-4 py-8 sm:px-6 lg:grid-cols-2 lg:py-12">
      <div className="relative hidden overflow-hidden rounded-l-[32px] lg:block">
        <HeroBackdrop />
        <div className="relative flex h-full flex-col justify-between p-10 text-white">
          <Logo light />
          <div>
            <p className="text-3xl font-extrabold leading-tight">{tt('Every trip across Nepal, in one place.')}</p>
            <ul className="mt-6 space-y-3 text-sm text-brand-100">
              {['Save traveller details for faster checkout', 'See every booking, ticket and payment', 'Get e-tickets and schedule updates by email'].map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-marigold-300" /> {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      <div className="flex items-center rounded-[32px] bg-white p-6 ring-1 ring-line sm:p-10 lg:rounded-l-none">
        <div className="mx-auto w-full max-w-sm">
          <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">{title}</h1>
          <p className="mt-1 text-sm text-ink-soft">{subtitle}</p>
          <div className="mt-7">{children}</div>
          {footer && <div className="mt-6 text-center text-sm text-ink-soft">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, minLength }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; minLength?: number }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} required minLength={minLength} className="pr-11" />
      <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-ink-faint hover:text-ink" aria-label={show ? tt('Hide password') : tt('Show password')}>
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function OtpInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  // Latest value, updated synchronously so fast typing doesn't read a stale prop between renders.
  const latest = useRef(value);
  latest.current = value;
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');
  const put = (i: number, typed: string) => {
    const cur = latest.current.padEnd(6, ' ').split('');
    typed.split('').forEach((c, k) => i + k < 6 && (cur[i + k] = c));
    const next = cur.join('').replace(/\s+$/, '').replace(/ /g, '');
    latest.current = next;
    onChange(next);
    refs.current[Math.min(5, i + typed.length)]?.focus();
  };
  return (
    <div className="flex justify-between gap-2" role="group" aria-label={tt('One-time code')}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={tt('Digit {0}', i + 1)}
          value={d}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const raw = e.target.value.replace(/\D/g, '');
            if (!raw) {
              const cur = latest.current.split('');
              cur.splice(i, 1);
              latest.current = cur.join('');
              return onChange(latest.current);
            }
            // A box that already had a digit gets the newly typed one; autofill may deliver the whole code at once.
            put(i, raw.length > 1 && raw.startsWith(d) && d ? raw.slice(1) : raw);
          }}
          onKeyDown={(e) => e.key === 'Backspace' && !d && i > 0 && refs.current[i - 1]?.focus()}
          onPaste={(e) => {
            e.preventDefault();
            onChange(e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6));
          }}
          className="h-14 w-full rounded-xl border border-line-strong text-center text-xl font-extrabold tabular focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100"
        />
      ))}
    </div>
  );
}

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { user, refreshUser } = useApp();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', password: '', fullName: '', phone: '', marketingConsent: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/account" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await api.login(form.email, form.password);
      else await api.register({ email: form.email, password: form.password, fullName: form.fullName, phone: form.phone || undefined, marketingConsent: form.marketingConsent });
      await refreshUser();
      navigate('/account');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tt('Failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={mode === 'login' ? tt('Welcome back') : tt('Create your account')}
      subtitle={mode === 'login' ? tt('Log in to see all your trips in one place.') : tt('Save your details and track every booking.')}
      footer={
        mode === 'login' ? (
          <>
            {tx('New to YatraHyve? {0}', <Link to="/register" className="font-bold text-brand-700">
              {tt('Create an account')}
            </Link>)}
          </>
        ) : (
          <>
            {tx('Already have an account? {0}', <Link to="/login" className="font-bold text-brand-700">
              {tt('Log in')}
            </Link>)}
          </>
        )
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {mode === 'register' && (
          <Field label={tt('Full name')} htmlFor="a-name">
            <Input id="a-name" autoComplete="name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
          </Field>
        )}
        <Field label={tt('Email')} htmlFor="a-email">
          <Input id="a-email" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        </Field>
        <Field label={tt('Password')} htmlFor="a-pass" hint={mode === 'register' ? tt('At least 10 characters') : undefined}>
          <PasswordInput id="a-pass" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={form.password} onChange={(v) => setForm({ ...form, password: v })} minLength={mode === 'register' ? 10 : 1} />
        </Field>
        {mode === 'login' && (
          <div className="-mt-1 text-right">
            <Link to="/forgot-password" className="text-sm font-semibold text-brand-700">
              {tt('Forgot password?')}
            </Link>
          </div>
        )}
        {mode === 'register' && (
          <Field label={tt('Mobile (optional)')} htmlFor="a-phone" hint={tt('For flight-change alerts by SMS')}>
            <PhoneInput id="a-phone" type="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
        )}
        {mode === 'register' && (
          // 4.5: off by default; booking emails are sent either way.
          <Checkbox id="a-marketing" checked={form.marketingConsent} onChange={(v) => setForm({ ...form, marketingConsent: v })}>
            <span className="text-sm text-ink-soft">{MARKETING_CONSENT_WORDING.text}</span>
          </Checkbox>
        )}
        {error && <Alert tone="error">{error}</Alert>}
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          {mode === 'login' ? tt('Log in') : tt('Create account')}
        </Button>
        {isDemo() && mode === 'login' && <p className="text-center text-xs text-ink-faint">{tt('Demo: any email and password works, e.g. demo@yatrahyve.test.')}</p>}
        <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-ink-faint">
          <ShieldCheck className="h-3.5 w-3.5" /> {tt('Your details are encrypted and never shared.')}
        </p>
      </form>
    </AuthShell>
  );
}

/**
 * Password reset with OTP. The YatraHyve API has no reset/OTP endpoint yet, so
 * in live mode this explains the alternative; the full flow runs in preview.
 */
function SupportLine() {
  const c = useContact();
  return <>{c.phoneDisplay || c.email ? tt('Contact support{0}{1}.', c.phoneDisplay ? ` on ${c.phoneDisplay}` : '', c.email ? ` or ${c.email}` : '') : tt('Contact YatraHyve support.')}</>;
}

export function ForgotPasswordPage() {
  const [step, setStep] = useState<'email' | 'otp' | 'reset' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [ttl, setTtl] = useState(15);
  const demo = isDemo();
  useEffect(() => {
    if (!seconds) return;
    const t = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [seconds]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tt('Something went wrong. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  const sendCode = () =>
    run(async () => {
      const r = await api.forgotPassword(email.trim());
      setTtl(r.expiresInMinutes);
      setOtp('');
      setStep('otp');
      setSeconds(30);
    });

  const titles = {
    email: ['Forgot your password?', 'Enter the email for your YatraHyve account and we’ll send a 6-digit code.'],
    otp: ['Enter verification code', `If ${email || 'that email'} has an YatraHyve account, we’ve sent a code. It expires in ${ttl} minutes.`],
    reset: ['Choose a new password', 'Use at least 10 characters.'],
    done: ['Password updated', 'You can now log in with your new password.'],
  } as const;
  return (
    <AuthShell title={titles[step][0]} subtitle={titles[step][1]} footer={<Link to="/login" className="inline-flex items-center gap-1 font-bold text-brand-700"><ArrowLeft className="h-4 w-4" /> {tt('Back to log in')}</Link>}>
      {demo && (
        <div className="mb-4">
          <DemoTag>{tt('Demo flow — no email or SMS is sent')}</DemoTag>
        </div>
      )}
      {step === 'email' && (
        <form onSubmit={(e) => (e.preventDefault(), /^\S+@\S+\.\S+$/.test(email.trim()) ? sendCode() : setError(tt('Enter a valid email')))} className="space-y-4">
          <Field label={tt('Email')} htmlFor="fp-email" error={error}>
            <Input id="fp-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!error} />
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            <Mail className="h-4 w-4" /> {busy ? tt('Sending…') : tt('Send code')}
          </Button>
          <p className="text-xs text-ink-faint">
            {tt('No access to that email?')} <SupportLine />
          </p>
        </form>
      )}
      {step === 'otp' && (
        <form onSubmit={(e) => (e.preventDefault(), run(async () => (await api.verifyResetCode(email.trim(), otp), setStep('reset'))))} className="space-y-4">
          <OtpInput value={otp} onChange={setOtp} />
          {error && <p className="text-sm font-medium text-rhodo-600">{error}</p>}
          {demo && <p className="text-xs text-ink-faint">{tx('Demo code: {0}', <b className="font-mono">246810</b>)}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={otp.length < 6 || busy}>
            <KeyRound className="h-4 w-4" /> {busy ? tt('Checking…') : tt('Verify')}
          </Button>
          <button type="button" disabled={seconds > 0 || busy} onClick={sendCode} className="w-full text-sm font-semibold text-brand-700 disabled:text-ink-faint">
            {seconds ? tt('Resend code in {0}s', seconds) : tt('Resend code')}
          </button>
        </form>
      )}
      {step === 'reset' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pw.length < 10) return setError(tt('Use at least 10 characters'));
            run(async () => (await api.resetPassword(email.trim(), otp, pw), setStep('done')));
          }}
          className="space-y-4"
        >
          <Field label={tt('New password')} htmlFor="fp-pw" error={error}>
            <PasswordInput id="fp-pw" value={pw} onChange={setPw} autoComplete="new-password" />
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? tt('Updating…') : tt('Update password')}
          </Button>
        </form>
      )}
      {step === 'done' && (
        <div className="text-center">
          <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-600" />
          <Link to="/login">
            <Button size="lg" className="mt-6 w-full">
              {tt('Log in')}
            </Button>
          </Link>
        </div>
      )}
    </AuthShell>
  );
}

/* ================================================================== help */

export function HelpPage() {
  const { legalHref } = useMarket();
  const c = useContact();
  // 4.3: FAQs are their own content type; the ones marked for the Help centre show here, the rest on /faqs.
  const { data } = useCms(() => cms.faqs({ help: true }), []);
  const faq = (data?.groups ?? []).flatMap((g) => g.items);
  useSeo(staticSeo('/help'));
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-600">{tt('Help centre')}</p>
      <h1 className="mt-1 text-3xl font-extrabold text-ink">{tt('How can we help?')}</h1>
      <div id="contact" className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {([
          c.phoneDisplay && { Icon: Phone, t: `Call ${c.hours}`, v: c.phoneDisplay, href: c.phoneHref || undefined },
          c.email && { Icon: Mail, t: 'Email', v: c.email, href: `mailto:${c.email}` },
          { Icon: Ticket, t: 'Self-service', v: 'Manage booking', href: undefined },
          { Icon: MessageSquare, t: 'Write to us', v: 'Contact support', href: undefined, to: '/support/new' },
        ] as (false | '' | null | undefined | { Icon: typeof Phone; t: string; v: string; href: string | undefined; to?: string })[])
          .filter((x): x is { Icon: typeof Phone; t: string; v: string; href: string | undefined; to?: string } => !!x)
          .map(({ Icon, t, v, href, to }) => {
            const inner = (
              <>
                <Icon className="h-6 w-6 text-brand-700" />
                <span className="min-w-0">
                  <span className="block text-xs text-ink-faint">{t}</span>
                  <span className="block truncate font-bold text-ink">{v}</span>
                </span>
              </>
            );
            return href ? (
              <a key={t} href={href} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-line hover:ring-brand-300">
                {inner}
              </a>
            ) : (
              <Link key={t} to={to ?? '/manage'} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-line hover:ring-brand-300">
                {inner}
              </Link>
            );
          })}
      </div>
      <p className="mt-3 text-sm text-ink-soft">
        {tx('Already wrote to us? {0}.', <Link to="/support" className="font-semibold text-brand-700 underline">{tt('See your support requests')}</Link>)}
      </p>
      {faq.length > 0 && (
        <>
          <h2 className="mb-3 mt-10 text-xl font-bold text-ink">{tt('Frequently asked questions')}</h2>
          <FaqList items={faq} initialOpen={0} />
          <Link to="/faqs" className="mt-3 inline-flex items-center gap-1 text-sm font-bold text-brand-700 hover:underline">
            {tt('All questions, by topic')}
          </Link>
        </>
      )}
      <div className="mt-10 grid gap-4 text-sm text-ink-soft sm:grid-cols-3">
        {[
          ['/about-us', tt('About YatraHyve'), tt('Who we are and how bookings work.')],
          [legalHref('/terms-and-conditions'), tt('Terms and conditions'), tt('The terms that apply to bookings made on YatraHyve.')],
          [legalHref('/privacy-policy'), tt('Privacy policy'), tt('How we use and protect your personal information.')],
          ['/cancellation-policy', tt('Cancellation policy'), tt('How to cancel a flight or bus booked on YatraHyve.')],
          [legalHref('/refund-policy'), tt('Refund policy'), tt('How refunds are processed.')],
          ['/contact-us', tt('Contact us'), tt('Phone and email support.')],
        ].map(([to, t, sub]) => (
          <Link key={to} to={to} className="rounded-2xl bg-white p-5 ring-1 ring-line hover:ring-brand-300">
            <p className="flex items-center gap-2 font-bold text-ink">
              <LifeBuoy className="h-4 w-4 text-brand-600" /> {t}
            </p>
            <p className="mt-1">{sub}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

export { NotFoundPage } from './Content';

/**
 * /unsubscribe?t=… (4.5): the link at the foot of every marketing email. Opening it changes nothing (mail
 * scanners open links); the button unsubscribes. Email apps' own Unsubscribe button posts to the API directly.
 */
export function UnsubscribePage() {
  const [params] = useSearchParams();
  const t = params.get('t') ?? '';
  const [state, setState] = useState<{ email: string; subscribed: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useSeo({ title: tt('Unsubscribe'), index: false, follow: false });
  useEffect(() => {
    if (!t) return setError(tt('This unsubscribe link is incomplete. Sign in to change your email preferences.'));
    api
      .unsubscribeStatus(t)
      .then(setState)
      .catch((e) => setError(e instanceof ApiError ? e.message : tt('We couldn’t check this link. Please try again.')));
  }, [t]);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.unsubscribe(t);
      setDone(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : tt('Something went wrong. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-lg px-4 py-16 sm:px-6">
      <Card className="p-6 sm:p-8">
        <Mail className="h-8 w-8 text-brand-700" aria-hidden />
        <h1 className="mt-3 text-2xl font-extrabold text-ink">{tt('Unsubscribe from offers')}</h1>
        {error ? (
          <Alert tone="error" className="mt-4">{error}</Alert>
        ) : !state ? (
          <Skeleton className="mt-4 h-16" />
        ) : done || !state.subscribed ? (
          <div className="mt-4 space-y-3 text-ink-soft">
            <p className="flex items-center gap-2 font-semibold text-emerald-700"><CheckCircle2 className="h-5 w-5" /> {tx('{0} won’t get offers or news from us any more.', state.email)}</p>
            <p className="text-sm">{tx('You’ll still get emails about your bookings: tickets, changes and refunds. Changed your mind? Turn offers back on in {0}.', <Link to="/account" className="font-semibold text-brand-700">{tt('your account')}</Link>)}</p>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <p className="text-ink-soft">{tx('Stop sending offers, travel ideas and news to {0}? Emails about your bookings aren’t affected.', <b className="text-ink">{state.email}</b>)}</p>
            <Button size="lg" className="w-full" loading={busy} onClick={confirm}>{tt('Unsubscribe')}</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
