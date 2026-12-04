/** Signed-out screens of YatraHyve Business: sign in, register an agency, reset a password. */
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Building2, Check, KeyRound, Lock, Plane, ShieldCheck, Wallet } from 'lucide-react';
import { Logo } from '@yatrahyve/ui';
import { ApiError, message, post, type AgencyUser } from '../api';
import { Btn, ErrorNote, Field, Input, Note, cx } from '../ui';

export function AuthLayout({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="grid min-h-screen bg-brand-950 lg:grid-cols-[minmax(0,1fr)_minmax(0,560px)]">
      <aside className="relative hidden overflow-hidden lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_75%_20%,rgba(244,180,60,0.30),transparent_45%),radial-gradient(circle_at_15%_90%,rgba(19,138,133,0.45),transparent_50%)]" />
        <div className="relative flex h-full flex-col justify-between p-12 text-white">
          <Logo light suffix={<span className="ml-1 text-xs font-bold uppercase tracking-[0.2em] text-marigold-300">Business</span>} />
          <div className="max-w-md">
            <p className="text-3xl font-extrabold leading-tight">Book Nepal’s flights and buses for your customers.</p>
            <ul className="mt-6 space-y-3 text-brand-100">
              <li className="flex gap-3"><Plane className="mt-0.5 h-5 w-5 shrink-0 text-marigold-300" aria-hidden /> Live seats and fares, straight from the airlines and operators.</li>
              <li className="flex gap-3"><Wallet className="mt-0.5 h-5 w-5 shrink-0 text-marigold-300" aria-hidden /> One agency wallet, with statements your accountant can use.</li>
              <li className="flex gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-marigold-300" aria-hidden /> Verified agencies only. We check every registration.</li>
            </ul>
          </div>
          <p className="text-xs text-brand-300">For registered travel agencies in Nepal. Travelling yourself? Book on the YatraHyve website.</p>
        </div>
      </aside>
      <main className="flex items-start justify-center bg-white px-4 py-10 sm:px-8 lg:items-center">
        <div className={cx('w-full', wide ? 'max-w-lg' : 'max-w-sm')}>
          <div className="mb-8 lg:hidden">
            <Logo suffix={<span className="ml-1 text-xs font-bold uppercase tracking-[0.2em] text-marigold-600">Business</span>} />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ sign in

export function SignIn({ onDone }: { onDone: (u: AgencyUser) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      onDone((await post<{ user: AgencyUser }>('/auth/login', { email, password })).user);
    } catch (e2) {
      setErr(message(e2, 'Sign-in failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout>
      <form onSubmit={submit} className="space-y-5" aria-labelledby="signin-title">
        <div>
          <h1 id="signin-title" className="text-2xl font-extrabold text-ink">Sign in to YatraHyve Business</h1>
          <p className="mt-1 text-sm text-ink-soft">Use the email your agency registered with.</p>
        </div>
        <Field label="Email" required>
          {(p) => <Input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Password" required>
          {(p) => <Input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <ErrorNote msg={err} />
        <Btn type="submit" loading={busy} className="h-11 w-full">
          <Lock className="h-4 w-4" aria-hidden /> Sign in
        </Btn>
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <Link to="/forgot-password" className="font-semibold text-brand-700 hover:underline">Forgot your password?</Link>
          <Link to="/register" className="font-semibold text-brand-700 hover:underline">Register your agency</Link>
        </div>
      </form>
    </AuthLayout>
  );
}

// ------------------------------------------------------------------ register

type Form = Record<
  'legalName' | 'tradeName' | 'panVatNumber' | 'licenceNumber' | 'website' | 'email' | 'phone' | 'address' | 'city' | 'contactName' | 'contactPhone' | 'fullName' | 'userEmail' | 'userPhone' | 'password' | 'password2',
  string
>;
const EMPTY: Form = { legalName: '', tradeName: '', panVatNumber: '', licenceNumber: '', website: '', email: '', phone: '', address: '', city: '', contactName: '', contactPhone: '', fullName: '', userEmail: '', userPhone: '', password: '', password2: '' };

const STEPS = ['Your business', 'Office and contact', 'Your sign-in'] as const;

/** Checks each step before moving on, so mistakes show next to the field rather than at the end. */
function validate(step: number, f: Form): Partial<Record<keyof Form, string>> {
  const e: Partial<Record<keyof Form, string>> = {};
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const phone = /^\+?[0-9 ()-]{7,20}$/;
  if (step === 0) {
    if (f.legalName.trim().length < 2) e.legalName = 'Enter the name on your company registration certificate.';
    if (!/^\d{9}$/.test(f.panVatNumber.trim())) e.panVatNumber = 'PAN/VAT is 9 digits.';
    if (f.website && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(f.website.trim())) e.website = 'Enter a full web address, starting with https://';
  }
  if (step === 1) {
    if (!email.test(f.email.trim())) e.email = 'Enter the agency’s email address.';
    if (!phone.test(f.phone.trim())) e.phone = 'Enter a phone number we can call.';
    if (f.address.trim().length < 5) e.address = 'Enter the office address.';
    if (f.city.trim().length < 2) e.city = 'Enter the city.';
    if (f.contactName.trim().length < 2) e.contactName = 'Who should we talk to about this application?';
    if (f.contactPhone && !phone.test(f.contactPhone.trim())) e.contactPhone = 'Enter a valid phone number, or leave it empty.';
  }
  if (step === 2) {
    if (f.fullName.trim().length < 2) e.fullName = 'Enter your name.';
    if (!email.test(f.userEmail.trim())) e.userEmail = 'Enter your work email.';
    if (f.userPhone && !phone.test(f.userPhone.trim())) e.userPhone = 'Enter a valid phone number, or leave it empty.';
    if (f.password.length < 12) e.password = 'Use at least 12 characters.';
    if (f.password2 !== f.password) e.password2 = 'The passwords don’t match.';
  }
  return e;
}

/** Map an API validation error (field path like "agency.panVatNumber") back to a form field. */
const FIELD_FROM_API: Record<string, keyof Form> = { 'user.email': 'userEmail', 'user.phone': 'userPhone', 'user.fullName': 'fullName', 'user.password': 'password' };
const STEP_OF: Record<keyof Form, number> = {
  legalName: 0, tradeName: 0, panVatNumber: 0, licenceNumber: 0, website: 0,
  email: 1, phone: 1, address: 1, city: 1, contactName: 1, contactPhone: 1,
  fullName: 2, userEmail: 2, userPhone: 2, password: 2, password2: 2,
};

export function Register({ onDone }: { onDone: (u: AgencyUser) => void }) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const field = (k: keyof Form, label: string, opts: { required?: boolean; hint?: ReactNode; type?: string; autoComplete?: string; inputMode?: 'numeric' | 'tel' | 'email'; maxLength?: number; className?: string } = {}) => (
    <Field label={label} required={opts.required} hint={opts.hint} error={errors[k]} className={opts.className}>
      {(p) => <Input {...p} type={opts.type ?? 'text'} autoComplete={opts.autoComplete} inputMode={opts.inputMode} maxLength={opts.maxLength} value={f[k]} onChange={set(k)} />}
    </Field>
  );

  const next = (e: FormEvent) => {
    e.preventDefault();
    const v = validate(step, f);
    setErrors(v);
    if (Object.keys(v).length) return;
    if (step < STEPS.length - 1) return setStep(step + 1);
    void submit();
  };

  const submit = async () => {
    if (!agree) return setErr('Tick the declaration to register.');
    setBusy(true);
    setErr(null);
    const opt = (v: string) => v.trim() || null;
    try {
      const r = await post<{ user: AgencyUser }>('/register', {
        agency: {
          legalName: f.legalName.trim(),
          tradeName: opt(f.tradeName),
          panVatNumber: f.panVatNumber.trim(),
          email: f.email.trim(),
          phone: f.phone.trim(),
          address: f.address.trim(),
          city: f.city.trim(),
          website: opt(f.website),
          licenceNumber: opt(f.licenceNumber),
          contactName: f.contactName.trim(),
          contactPhone: opt(f.contactPhone),
        },
        user: { fullName: f.fullName.trim(), email: f.userEmail.trim(), phone: opt(f.userPhone), password: f.password },
        acceptTerms: true,
      });
      onDone(r.user);
      nav('/', { replace: true });
    } catch (e2) {
      // Show the API's field errors next to the fields, on the first step that has one.
      if (e2 instanceof ApiError && Array.isArray(e2.details?.issues)) {
        const fe: Partial<Record<keyof Form, string>> = {};
        for (const i of e2.details.issues as { path: string; message: string }[]) {
          const key = FIELD_FROM_API[i.path] ?? (i.path.startsWith('agency.') ? (i.path.slice(7) as keyof Form) : undefined);
          if (key && key in EMPTY) fe[key] = i.message;
        }
        setErrors(fe);
        const steps = Object.keys(fe).map((k) => STEP_OF[k as keyof Form]);
        if (steps.length) setStep(Math.min(...steps));
      } else if (e2 instanceof ApiError && e2.status === 409) {
        // Duplicate PAN/VAT (step 1) or sign-in email (step 3).
        setStep(/PAN/.test(e2.message) ? 0 : 2);
      }
      setErr(message(e2, 'Registration failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout wide>
      <form onSubmit={next} noValidate className="space-y-5" aria-labelledby="register-title">
        <div>
          <h1 id="register-title" className="text-2xl font-extrabold text-ink">Register your agency</h1>
          <p className="mt-1 text-sm text-ink-soft">Takes about five minutes. Next, you’ll upload your company registration and PAN/VAT certificates, and we’ll review them.</p>
        </div>
        <ol className="grid grid-cols-3 gap-2" aria-label="Registration steps">
          {STEPS.map((s, i) => (
            <li key={s} aria-current={i === step ? 'step' : undefined} className={cx('rounded-lg border-t-4 pt-2 text-xs font-semibold', i < step ? 'border-brand-600 text-brand-700' : i === step ? 'border-marigold-400 text-ink' : 'border-line text-ink-faint')}>
              <span className="sr-only">Step {i + 1}: </span>
              {i < step && <Check className="mr-1 inline h-3.5 w-3.5" aria-hidden />}
              {s}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <fieldset className="space-y-4">
            <legend className="sr-only">Your business</legend>
            {field('legalName', 'Registered company name', { required: true, hint: 'Exactly as on your company registration certificate.', autoComplete: 'organization', maxLength: 200 })}
            {field('tradeName', 'Trading name', { hint: 'If your customers know you by another name.', maxLength: 200 })}
            <div className="grid gap-4 sm:grid-cols-2">
              {field('panVatNumber', 'PAN/VAT number', { required: true, inputMode: 'numeric', maxLength: 9 })}
              {field('licenceNumber', 'Tourism or IATA licence no.', { maxLength: 60 })}
            </div>
            {field('website', 'Website', { type: 'url', hint: 'For example https://yourtravels.com.np', maxLength: 200 })}
          </fieldset>
        )}
        {step === 1 && (
          <fieldset className="space-y-4">
            <legend className="sr-only">Office and contact</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              {field('email', 'Agency email', { required: true, type: 'email', inputMode: 'email', hint: 'We send approval and account emails here.' })}
              {field('phone', 'Office phone', { required: true, type: 'tel', inputMode: 'tel', autoComplete: 'tel', maxLength: 20 })}
            </div>
            {field('address', 'Office address', { required: true, autoComplete: 'street-address', maxLength: 500 })}
            {field('city', 'City', { required: true, autoComplete: 'address-level2', maxLength: 80 })}
            <div className="grid gap-4 sm:grid-cols-2">
              {field('contactName', 'Contact person', { required: true, hint: 'Owner, director or manager.', maxLength: 120 })}
              {field('contactPhone', 'Contact person’s mobile', { type: 'tel', inputMode: 'tel', maxLength: 20 })}
            </div>
          </fieldset>
        )}
        {step === 2 && (
          <fieldset className="space-y-4">
            <legend className="sr-only">Your sign-in</legend>
            <p className="text-sm text-ink-soft">You’ll be the agency’s administrator. You can add your team once the agency is approved.</p>
            {field('fullName', 'Your name', { required: true, autoComplete: 'name', maxLength: 120 })}
            <div className="grid gap-4 sm:grid-cols-2">
              {field('userEmail', 'Your work email', { required: true, type: 'email', inputMode: 'email', autoComplete: 'username', hint: 'You sign in with this.' })}
              {field('userPhone', 'Your mobile', { type: 'tel', inputMode: 'tel', autoComplete: 'tel', maxLength: 20 })}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {field('password', 'Password', { required: true, type: 'password', autoComplete: 'new-password', hint: 'At least 12 characters.' })}
              {field('password2', 'Password again', { required: true, type: 'password', autoComplete: 'new-password' })}
            </div>
            <label className="flex gap-3 rounded-xl border border-line bg-cloud p-3 text-sm text-ink-soft">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand-700" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>I confirm these details are correct, that I’m authorised to register this agency, and that YatraHyve may verify them with the documents I upload.</span>
            </label>
          </fieldset>
        )}

        <ErrorNote msg={err} />
        <div className="flex items-center justify-between gap-3">
          {step > 0 ? (
            <Btn type="button" variant="secondary" className="h-11" onClick={() => setStep(step - 1)}>
              <ArrowLeft className="h-4 w-4" aria-hidden /> Back
            </Btn>
          ) : (
            <Link to="/" className="text-sm font-semibold text-brand-700 hover:underline">I already have an account</Link>
          )}
          <Btn type="submit" loading={busy} className="h-11" disabled={step === 2 && !agree}>
            {step < 2 ? (
              <>
                Continue <ArrowRight className="h-4 w-4" aria-hidden />
              </>
            ) : (
              <>
                <Building2 className="h-4 w-4" aria-hidden /> Register agency
              </>
            )}
          </Btn>
        </div>
      </form>
    </AuthLayout>
  );
}

// ------------------------------------------------------------------ forgot password

export function ForgotPassword() {
  const [stage, setStage] = useState<'email' | 'code' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (e: FormEvent, fn: () => Promise<void>) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e2) {
      setErr(message(e2));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout>
      {stage === 'email' && (
        <form className="space-y-5" onSubmit={(e) => run(e, async () => (await post('/auth/password/forgot', { email }), setStage('code')))} aria-labelledby="fp-title">
          <div>
            <h1 id="fp-title" className="text-2xl font-extrabold text-ink">Reset your password</h1>
            <p className="mt-1 text-sm text-ink-soft">We’ll email you a 6-digit code.</p>
          </div>
          <Field label="Email" required>
            {(p) => <Input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <ErrorNote msg={err} />
          <Btn type="submit" loading={busy} className="h-11 w-full" disabled={!email.includes('@')}>
            Send code
          </Btn>
          <Link to="/" className="block text-center text-sm font-semibold text-brand-700 hover:underline">Back to sign in</Link>
        </form>
      )}
      {stage === 'code' && (
        <form
          className="space-y-5"
          onSubmit={(e) =>
            run(e, async () => {
              await post('/auth/password/reset', { email, code, password });
              setStage('done');
            })
          }
          aria-labelledby="fp2-title"
        >
          <div>
            <h1 id="fp2-title" className="text-2xl font-extrabold text-ink">Check your email</h1>
            <p className="mt-1 text-sm text-ink-soft">If {email} has a YatraHyve Business account, we’ve sent a code. It expires in 15 minutes.</p>
          </div>
          <Field label="6-digit code" required>
            {(p) => <Input {...p} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}
          </Field>
          <Field label="New password" required hint="At least 12 characters. This signs you out everywhere else.">
            {(p) => <Input {...p} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <ErrorNote msg={err} />
          <Btn type="submit" loading={busy} className="h-11 w-full" disabled={code.length !== 6 || password.length < 12}>
            <KeyRound className="h-4 w-4" aria-hidden /> Set new password
          </Btn>
          <button type="button" className="w-full text-center text-sm font-semibold text-brand-700 hover:underline" onClick={() => (setStage('email'), setCode(''))}>
            Use a different email, or send a new code
          </button>
        </form>
      )}
      {stage === 'done' && (
        <div className="space-y-5">
          <Note tone="success" title="Password changed">You can sign in with your new password now.</Note>
          <Link to="/" className="block">
            <Btn className="h-11 w-full">Sign in</Btn>
          </Link>
        </div>
      )}
    </AuthLayout>
  );
}
