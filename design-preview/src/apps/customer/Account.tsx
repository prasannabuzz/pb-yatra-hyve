import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight, Bell, BellOff, Calendar, Check, CheckCircle2, ChevronRight, CreditCard, Download, Eye, EyeOff, FileText, Gift, HelpCircle, KeyRound, Lock, Mail, MessageCircle, Phone, Plus, Search, Send, Shield, Ticket, Trash2, User, Users, X,
} from 'lucide-react';
import { Scene } from '../../ds/art';
import { fmtDay } from '../../ds/DatePicker';
import { Badge, Button, cx, DemoBadge, EmptyState, Field, Input, Modal, Notice, npr, Select, Status, Switch, Tabs, Textarea, useToast } from '../../ds/ui';
import { FAQS, MY_BOOKINGS, NOTIFICATIONS, SAVED_TRAVELLERS } from '../../data/customer';
import { dayIso } from '../../data/seed';
import { C, Container, PageTitle, useJourney } from './CustomerApp';

/* ================================================================== trips */

export function Trips() {
  const [tab, setTab] = useState<'upcoming' | 'past' | 'cancelled'>('upcoming');
  const now = dayIso(0);
  const list = MY_BOOKINGS.filter((b) => (tab === 'cancelled' ? b.status.includes('Refund') : tab === 'upcoming' ? b.date >= now && !b.status.includes('Refund') : b.date < now && !b.status.includes('Refund')));
  return (
    <Container>
      <PageTitle eyebrow="My trips" title="Your bookings" sub="Everything you've booked with YatraHyve, in one place.">
        <Link to={C('/manage')}><Button size="sm"><Search className="h-4 w-4" />Find a guest booking</Button></Link>
      </PageTitle>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'upcoming', label: 'Upcoming', count: 3 }, { value: 'past', label: 'Past', count: 2 }, { value: 'cancelled', label: 'Cancelled & refunds', count: 1 }]} />
      <div className="mt-6 space-y-4">
        {list.map((b) => (
          <Link key={b.ref} to={C(`/trips/${b.ref}`)} className="group grid overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong transition hover:shadow-[var(--shadow-lift)] sm:grid-cols-[180px_1fr_auto]">
            <Scene motif={b.motif} className="h-28 w-full sm:h-full" />
            <div className="p-5">
              <div className="flex flex-wrap items-center gap-2"><Badge tone="brand">{b.product}</Badge><Status>{b.status}</Status></div>
              <p className="mt-2 text-lg font-bold">{b.title}</p>
              <p className="text-sm text-ink-faint">{b.sub}</p>
              <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-soft"><Calendar className="h-4 w-4" />{fmtDay(b.date, { weekday: 'long', day: 'numeric', month: 'long' })} · {b.pax.length} traveller{b.pax.length > 1 ? 's' : ''}</p>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-sand-strong px-5 py-3 sm:flex-col sm:items-end sm:justify-center sm:border-0">
              <span className="font-mono text-xs text-ink-faint">{b.ref}</span>
              <span className="flex items-center gap-1 text-sm font-bold text-brand-700">Details <ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5" /></span>
            </div>
          </Link>
        ))}
        {list.length === 0 && <div className="rounded-3xl bg-white ring-1 ring-sand-strong"><EmptyState icon={<Ticket className="h-6 w-6" />} title="No trips here yet" action={<Link to={C()}><Button variant="primary">Plan a trip</Button></Link>} /></div>}
      </div>
    </Container>
  );
}

export function TripDetail() {
  const { ref } = useParams();
  const b = MY_BOOKINGS.find((x) => x.ref === ref) ?? MY_BOOKINGS[0];
  const toast = useToast();
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState('Change of plans');
  const [requested, setRequested] = useState(b.status.includes('Refund'));
  const refundable = Math.round(b.amount * 0.8);
  const timeline = requested
    ? [['Cancellation requested', 'Done', true], ['Airline confirms refund amount', '1–2 working days', b.status.includes('Refund')], ['Finance approves refund', 'Usually same day', b.status.includes('Refund')], ['Money back to eSewa', '3–5 working days', false]] as const
    : [['Reservation confirmed', 'PNR ' + (b.pnr ?? '—'), true], ['Payment received', npr(b.amount), true], ['Ticket issued', '2 e-tickets', true], ['Check-in opens', '2 h before departure', false]] as const;
  return (
    <Container className="py-8">
      <Link to={C('/trips')} className="text-sm font-bold text-brand-700 hover:underline">← All trips</Link>
      <div className="mt-4 grid gap-8 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <div className="overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong">
            <div className="relative h-40"><Scene motif={b.motif} className="h-full w-full" /><div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
              <div className="absolute bottom-4 left-6 text-white"><p className="text-sm text-white/80">{b.product} · <span className="font-mono">{b.ref}</span></p><p className="font-display text-3xl font-semibold">{b.title}</p></div>
            </div>
            <div className="grid gap-5 p-6 sm:grid-cols-3">
              <div><p className="text-xs text-ink-faint">Status</p><div className="mt-1"><Status>{requested && !b.status.includes('Refund') ? 'Cancellation requested' : b.status}</Status></div></div>
              <div><p className="text-xs text-ink-faint">Date</p><p className="font-semibold">{fmtDay(b.date, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
              <div><p className="text-xs text-ink-faint">Paid</p><p className="font-semibold tabular">{npr(b.amount)} · eSewa</p></div>
            </div>
          </div>
          <section className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
            <h2 className="font-display text-xl font-semibold">{requested ? 'Refund progress' : 'Booking progress'}</h2>
            <ol className="mt-5 space-y-0">
              {timeline.map(([t, s, done], i) => (
                <li key={t} className="flex gap-4">
                  <div className="flex flex-col items-center"><span className={cx('flex h-7 w-7 items-center justify-center rounded-full', done ? 'bg-leaf-500 text-white' : 'bg-mist text-ink-faint ring-1 ring-line')}>{done ? <Check className="h-4 w-4" /> : i + 1}</span>{i < timeline.length - 1 && <span className={cx('w-0.5 flex-1', done ? 'bg-leaf-500' : 'bg-line')} />}</div>
                  <div className="pb-6"><p className={cx('font-semibold', !done && 'text-ink-faint')}>{t}</p><p className="text-sm text-ink-faint">{s}</p></div>
                </li>
              ))}
            </ol>
          </section>
          <section className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
            <h2 className="font-display text-xl font-semibold">Travellers</h2>
            <ul className="mt-4 divide-y divide-sand-strong">{b.pax.map((p, i) => <li key={p} className="flex items-center justify-between py-3"><span className="flex items-center gap-3"><User className="h-4 w-4 text-ink-faint" /><b className="text-sm">{p}</b></span><span className="font-mono text-xs text-ink-faint">{b.product === 'Flight' ? `ETKT 981-24${i}1056${i}` : `Seat B${4 + i}`}</span></li>)}</ul>
          </section>
        </div>
        <aside className="h-fit space-y-3 lg:sticky lg:top-32">
          <Button variant="brand" className="w-full" onClick={() => toast({ tone: 'info', title: 'E-ticket PDF (simulated)' })}><Download className="h-4 w-4" />Download e-ticket</Button>
          <Button className="w-full" onClick={() => toast({ tone: 'info', title: 'Invoice PDF (simulated)' })}><FileText className="h-4 w-4" />Tax invoice</Button>
          <Link to={C('/support')} className="block"><Button className="w-full"><MessageCircle className="h-4 w-4" />Get help with this booking</Button></Link>
          {!requested && b.date >= dayIso(0) && <Button variant="ghost" className="w-full text-rhodo-600 hover:bg-rhodo-50 hover:text-rhodo-700" onClick={() => setCancel(true)}><X className="h-4 w-4" />Request cancellation</Button>}
          <DemoBadge className="mt-2" />
        </aside>
      </div>
      <Modal open={cancel} onClose={() => setCancel(false)} title="Request cancellation" description="Our team confirms the exact refund with the airline before anything is cancelled. You can still fly until then."
        footer={<><Button variant="ghost" onClick={() => setCancel(false)}>Keep booking</Button><Button variant="danger" onClick={() => { setCancel(false); setRequested(true); toast({ tone: 'success', title: 'Cancellation requested (simulated)', body: 'We will email you within one working day.' }); }}>Request cancellation</Button></>}>
        <dl className="space-y-2 rounded-2xl bg-mist p-4 text-sm">
          <div className="flex justify-between"><dt>Paid</dt><dd className="tabular">{npr(b.amount)}</dd></div>
          <div className="flex justify-between"><dt>Airline cancellation fee (est.)</dt><dd className="tabular">−{npr(b.amount - refundable - 300)}</dd></div>
          <div className="flex justify-between"><dt>YatraHyve service fee</dt><dd className="tabular">−{npr(300)}</dd></div>
          <div className="flex justify-between border-t border-line pt-2 font-bold"><dt>Estimated refund</dt><dd className="tabular">{npr(refundable)}</dd></div>
        </dl>
        <Field label="Reason" className="mt-4"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{['Change of plans', 'Illness', 'Flight time changed', 'Booked by mistake', 'Other'].map((r) => <option key={r}>{r}</option>)}</Select></Field>
      </Modal>
    </Container>
  );
}

export function ManageBooking() {
  const nav = useNavigate();
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [ref, setRef] = useState('');
  const submit = () => {
    setState('loading');
    setTimeout(() => { if (['YHK7Q2XP', 'K7Q2XP', 'YHDEMO01'].includes(ref.trim().toUpperCase())) nav(C('/trips/YHK7Q2XP')); else setState('error'); }, 700);
  };
  return (
    <Container className="py-12">
      <div className="mx-auto grid max-w-4xl overflow-hidden rounded-[32px] bg-white ring-1 ring-sand-strong md:grid-cols-2">
        <div className="relative hidden md:block"><Scene motif="lake" className="h-full w-full" /><div className="absolute inset-0 bg-brand-950/30" /></div>
        <div className="p-8 sm:p-10">
          <h1 className="font-display text-3xl font-semibold">Manage a booking</h1>
          <p className="mt-2 text-sm text-ink-soft">Booked as a guest? Use your booking reference or airline PNR with the email you booked with.</p>
          {state === 'error' && <Notice tone="danger" className="mt-5" title="We couldn't find that booking">Check the reference and email match your confirmation. Try <b>K7Q2XP</b> in this demo.</Notice>}
          <div className="mt-6 space-y-4">
            <Field label="Booking reference or PNR"><Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="YHK7Q2XP or K7Q2XP" className="font-mono uppercase" /></Field>
            <Field label="Email used for booking"><Input type="email" defaultValue="aashma.shrestha@example.test" /></Field>
            <Button variant="primary" size="lg" className="w-full" loading={state === 'loading'} onClick={submit}>Find booking</Button>
          </div>
        </div>
      </div>
    </Container>
  );
}

/* ================================================================== auth */

export function Auth({ mode }: { mode: 'login' | 'register' }) {
  const nav = useNavigate();
  const { setSignedIn } = useJourney();
  const [method, setMethod] = useState<'password' | 'otp'>('password');
  const [show, setShow] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const done = () => { setLoading(true); setTimeout(() => { setSignedIn(true); nav(C('/trips')); }, 600); };
  return (
    <div className="grid min-h-[calc(100vh-108px)] lg:grid-cols-2">
      <div className="relative hidden overflow-hidden lg:block">
        <Scene motif="peaks" className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-0 bg-gradient-to-t from-brand-950/90 to-brand-950/10" />
        <div className="absolute bottom-0 p-12 text-white">
          <p className="font-display text-4xl font-semibold leading-tight">Every trip, every ticket,<br />one account.</p>
          <ul className="mt-6 space-y-2 text-white/80">{['Saved travellers fill checkout for you', 'Refund status without calling anyone', 'Members-only fares during festivals'].map((x) => <li key={x} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-marigold-300" />{x}</li>)}</ul>
        </div>
      </div>
      <div className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <h1 className="font-display text-3xl font-semibold">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
          <p className="mt-2 text-sm text-ink-soft">{mode === 'login' ? <>New here? <Link to={C('/register')} className="font-bold text-brand-700">Create an account</Link></> : <>Already have one? <Link to={C('/login')} className="font-bold text-brand-700">Sign in</Link></>}</p>
          {mode === 'login' && (
            <div className="mt-6 grid grid-cols-2 rounded-xl bg-sand p-1">
              {(['password', 'otp'] as const).map((m) => <button key={m} onClick={() => setMethod(m)} className={cx('rounded-lg py-2 text-sm font-semibold', method === m ? 'bg-white shadow-sm' : 'text-ink-faint')}>{m === 'password' ? 'Password' : 'Mobile OTP'}</button>)}
            </div>
          )}
          <div className="mt-6 space-y-4">
            {mode === 'register' && <Field label="Full name"><Input placeholder="As on your ID" /></Field>}
            {method === 'otp' && mode === 'login' ? (
              <>
                <Field label="Mobile number"><Input inputMode="tel" defaultValue="98" icon={<Phone className="h-4 w-4" />} /></Field>
                {otpSent && <Field label="6-digit code" hint="Demo code: 246810"><Input inputMode="numeric" maxLength={6} className="text-center font-mono text-lg tracking-[0.5em]" /></Field>}
                <Button variant="primary" size="lg" className="w-full" loading={loading} onClick={() => (otpSent ? done() : setOtpSent(true))}>{otpSent ? 'Verify & sign in' : 'Send code'}</Button>
              </>
            ) : (
              <>
                <Field label="Email"><Input type="email" defaultValue="aashma.shrestha@example.test" icon={<Mail className="h-4 w-4" />} /></Field>
                <Field label="Password" hint={mode === 'register' ? 'At least 10 characters.' : undefined}>
                  <span className="relative block"><Input type={show ? 'text' : 'password'} defaultValue="demo-password" icon={<Lock className="h-4 w-4" />} className="pr-10" />
                    <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-faint">{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></span>
                </Field>
                {mode === 'login' && <button className="text-sm font-semibold text-brand-700">Forgot password?</button>}
                {mode === 'register' && <label className="flex items-start gap-2 text-sm text-ink-soft"><input type="checkbox" className="mt-1 accent-brand-600" />Send me festival fares and trip ideas. You can unsubscribe any time.</label>}
                <Button variant="primary" size="lg" className="w-full" loading={loading} onClick={done}>{mode === 'login' ? 'Sign in' : 'Create account'}</Button>
              </>
            )}
            <div className="flex items-center gap-3 text-xs text-ink-faint"><span className="h-px flex-1 bg-sand-strong" />or<span className="h-px flex-1 bg-sand-strong" /></div>
            <Button size="lg" className="w-full" onClick={done}>Continue with Google</Button>
            <DemoBadge className="mx-auto flex w-fit">Any details work · nothing is stored</DemoBadge>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ================================================================== profile */

export function Profile() {
  const [tab, setTab] = useState<'profile' | 'travellers' | 'payments' | 'security' | 'prefs'>('profile');
  const [prefs, setPrefs] = useState({ sms: true, email: true, offers: false, whatsapp: true });
  const toast = useToast();
  const side = [['profile', 'Profile', User], ['travellers', 'Saved travellers', Users], ['payments', 'Payments & refunds', CreditCard], ['security', 'Sign-in & security', KeyRound], ['prefs', 'Notifications', Bell]] as const;
  return (
    <Container>
      <PageTitle eyebrow="Account" title="Aashma Shrestha" sub="Member since March 2025 · 6 trips" />
      <div className="grid gap-8 lg:grid-cols-[240px_1fr]">
        <nav className="flex gap-1 overflow-x-auto scrollbar-none lg:flex-col">
          {side.map(([k, l, I]) => <button key={k} onClick={() => setTab(k)} className={cx('flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-semibold', tab === k ? 'bg-white text-ink ring-1 ring-sand-strong' : 'text-ink-soft hover:bg-sand')}><I className="h-4 w-4" />{l}</button>)}
        </nav>
        <div className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong sm:p-8">
          {tab === 'profile' && (
            <div className="grid max-w-2xl gap-5 sm:grid-cols-2">
              <Field label="First name"><Input defaultValue="Aashma" /></Field>
              <Field label="Last name"><Input defaultValue="Shrestha" /></Field>
              <Field label="Email" hint="Verified"><Input defaultValue="aashma.shrestha@example.test" /></Field>
              <Field label="Mobile" hint="Verified by OTP"><Input defaultValue="98•• ••• 210" /></Field>
              <Field label="Language"><Select><option>English</option><option>नेपाली</option></Select></Field>
              <Field label="Currency"><Select><option>NPR · Nepalese rupee</option><option>INR · Indian rupee</option><option>USD</option></Select></Field>
              <div className="sm:col-span-2"><Button variant="brand" onClick={() => toast({ tone: 'success', title: 'Profile saved (demo)' })}>Save changes</Button></div>
            </div>
          )}
          {tab === 'travellers' && (
            <div>
              <div className="flex items-center justify-between"><p className="font-bold">Saved travellers</p><Button size="sm"><Plus className="h-4 w-4" />Add traveller</Button></div>
              <ul className="mt-4 divide-y divide-line">{SAVED_TRAVELLERS.map((t) => <li key={t.name} className="flex items-center gap-4 py-4"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 font-bold text-brand-700">{t.name[0]}</span><span className="flex-1"><b className="block text-sm">{t.name}</b><span className="text-xs text-ink-faint">{t.type} · {t.nationality} · {t.doc}</span></span><Button size="xs" variant="ghost">Edit</Button><Button size="xs" variant="ghost" aria-label="Remove"><Trash2 className="h-3.5 w-3.5" /></Button></li>)}</ul>
              <p className="mt-4 flex items-center gap-2 text-xs text-ink-faint"><Shield className="h-3.5 w-3.5" />ID numbers are encrypted and only shown masked.</p>
            </div>
          )}
          {tab === 'payments' && (
            <div className="space-y-3">
              {MY_BOOKINGS.map((b) => <div key={b.ref} className="flex items-center gap-4 rounded-2xl p-3 ring-1 ring-line"><span className="flex-1"><b className="block text-sm">{b.title}</b><span className="font-mono text-xs text-ink-faint">{b.ref} · eSewa</span></span>{b.status.includes('Refund') ? <Badge tone="info">Refund {npr(4806)} pending</Badge> : <Badge tone="success">Paid</Badge>}<span className="w-28 text-right font-semibold tabular">{npr(b.amount)}</span></div>)}
            </div>
          )}
          {tab === 'security' && (
            <div className="max-w-lg space-y-4">
              <Field label="Current password"><Input type="password" /></Field>
              <Field label="New password" hint="At least 10 characters"><Input type="password" /></Field>
              <Button variant="brand">Update password</Button>
              <div className="mt-6 rounded-2xl bg-mist p-4 text-sm"><b>Signed-in devices</b><p className="mt-1 text-ink-soft">iPhone 15 · Kathmandu · now<br />Chrome on macOS · Kathmandu · 2 days ago</p><button className="mt-2 font-semibold text-rhodo-600">Sign out everywhere else</button></div>
            </div>
          )}
          {tab === 'prefs' && (
            <ul className="max-w-lg divide-y divide-line">
              {([['sms', 'SMS for schedule changes'], ['email', 'Email tickets & receipts'], ['whatsapp', 'WhatsApp trip reminders'], ['offers', 'Offers & festival fares']] as const).map(([k, l]) => <li key={k} className="flex items-center justify-between py-4"><span className="text-sm font-semibold">{l}</span><Switch label={l} checked={prefs[k]} onChange={(v) => setPrefs({ ...prefs, [k]: v })} /></li>)}
            </ul>
          )}
        </div>
      </div>
    </Container>
  );
}

export function Notifications() {
  const [items, setItems] = useState(NOTIFICATIONS);
  const icon = { booking: Ticket, refund: CreditCard, offer: Gift, support: MessageCircle } as const;
  return (
    <Container>
      <PageTitle eyebrow="Inbox" title="Notifications"><Button size="sm" onClick={() => setItems(items.map((i) => ({ ...i, unread: false })))}><Check className="h-4 w-4" />Mark all read</Button></PageTitle>
      <div className="max-w-3xl overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong">
        {items.length === 0 ? <EmptyState icon={<BellOff className="h-6 w-6" />} title="You're all caught up" /> : items.map((n) => {
          const I = icon[n.kind as keyof typeof icon];
          return (
            <div key={n.id} className={cx('flex gap-4 border-b border-sand-strong p-5 last:border-0', n.unread && 'bg-brand-50/40')}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-sand-strong"><I className="h-4 w-4 text-brand-700" /></span>
              <div className="flex-1"><p className="font-bold">{n.title}</p><p className="mt-0.5 text-sm text-ink-soft">{n.body}</p><p className="mt-1 text-xs text-ink-faint">{n.when}</p></div>
              {n.unread && <span className="mt-2 h-2.5 w-2.5 rounded-full bg-brand-600" aria-label="Unread" />}
              <button onClick={() => setItems(items.filter((x) => x.id !== n.id))} aria-label="Dismiss" className="self-start rounded-full p-1 text-ink-faint hover:bg-mist"><X className="h-4 w-4" /></button>
            </div>
          );
        })}
      </div>
    </Container>
  );
}

/* ================================================================== support */

export function Support() {
  const [open, setOpen] = useState<number | null>(0);
  const [chat, setChat] = useState(false);
  const [msgs, setMsgs] = useState<{ me: boolean; t: string }[]>([{ me: false, t: 'Namaste! I’m Sita from YatraHyve support. How can I help with your trip?' }]);
  const [draft, setDraft] = useState('');
  const [ticket, setTicket] = useState(false);
  const toast = useToast();
  const [q, setQ] = useState('');
  const faqs = FAQS.filter(([a, b]) => (a + b).toLowerCase().includes(q.toLowerCase()));
  const send = () => { if (!draft.trim()) return; setMsgs((m) => [...m, { me: true, t: draft }]); setDraft(''); setTimeout(() => setMsgs((m) => [...m, { me: false, t: 'Thanks! I can see booking YHK7Q2XP. Give me a moment to check with the airline. (Demo reply)' }]), 900); };
  return (
    <>
      <div className="bg-brand-900 text-white">
        <Container className="py-14 text-center">
          <h1 className="font-display text-4xl font-semibold">How can we help?</h1>
          <div className="mx-auto mt-6 max-w-xl"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search refunds, baggage, eSIM…" icon={<Search className="h-4 w-4" />} className="h-13 rounded-2xl border-0 text-ink" /></div>
        </Container>
      </div>
      <Container className="py-10">
        <div className="grid gap-4 sm:grid-cols-3">
          {[{ I: MessageCircle, t: 'Live chat', d: 'Typical reply in 2 min', a: () => setChat(true) }, { I: Phone, t: 'Call us', d: '+977 1 XXX XXXX · 7am–10pm', a: () => toast({ tone: 'info', title: 'Placeholder number' }) }, { I: Mail, t: 'Raise a request', d: 'Tracked, with booking attached', a: () => setTicket(true) }].map((c) => (
            <button key={c.t} onClick={c.a} className="flex items-center gap-4 rounded-3xl bg-white p-5 text-left ring-1 ring-sand-strong hover:shadow-[var(--shadow-lift)]"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"><c.I className="h-5 w-5" /></span><span><b className="block">{c.t}</b><span className="text-sm text-ink-faint">{c.d}</span></span><ArrowRight className="ml-auto h-4 w-4 text-ink-faint" /></button>
          ))}
        </div>
        <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_340px]">
          <div>
            <h2 className="font-display text-2xl font-semibold">Common questions</h2>
            <div className="mt-4 divide-y divide-sand-strong overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong">
              {faqs.map(([qq, a], i) => (
                <div key={qq}>
                  <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className="flex w-full items-center gap-3 px-6 py-4 text-left font-semibold"><HelpCircle className="h-4 w-4 shrink-0 text-brand-600" /><span className="flex-1">{qq}</span><ChevronRight className={cx('h-4 w-4 transition', open === i && 'rotate-90')} /></button>
                  {open === i && <p className="animate-fade-in px-6 pb-5 pl-13 text-sm text-ink-soft">{a}</p>}
                </div>
              ))}
              {faqs.length === 0 && <EmptyState title="No answers match" body="Try another word, or start a chat." />}
            </div>
          </div>
          <div>
            <h2 className="font-display text-2xl font-semibold">Your requests</h2>
            <div className="mt-4 space-y-3">
              {[['YHS-2041', 'Seat change on bus YHB8M3TD', 'Resolved'], ['YHS-2077', 'Refund timing for YHF3P7LK', 'Awaiting airline']].map(([r, t, s]) => <div key={r} className="rounded-2xl bg-white p-4 ring-1 ring-sand-strong"><div className="flex items-center justify-between"><span className="font-mono text-xs text-ink-faint">{r}</span><Status>{s}</Status></div><p className="mt-1 text-sm font-semibold">{t}</p></div>)}
            </div>
          </div>
        </div>
      </Container>
      {/* chat */}
      {chat ? (
        <div className="fixed bottom-20 right-4 z-[60] flex h-[460px] w-[min(360px,calc(100vw-2rem))] animate-slide-up flex-col overflow-hidden rounded-3xl bg-white shadow-[var(--shadow-float)] ring-1 ring-line md:bottom-6">
          <div className="flex items-center gap-3 bg-brand-800 px-4 py-3 text-white"><span className="flex h-9 w-9 items-center justify-center rounded-full bg-marigold-400 font-bold text-ink">S</span><span className="flex-1"><b className="block text-sm">Sita · YatraHyve</b><span className="text-xs text-white/70">Online · demo</span></span><button onClick={() => setChat(false)} aria-label="Close chat"><X className="h-5 w-5" /></button></div>
          <div className="flex-1 space-y-2 overflow-y-auto bg-cloud p-4">{msgs.map((m, i) => <p key={i} className={cx('max-w-[80%] rounded-2xl px-3.5 py-2 text-sm', m.me ? 'ml-auto bg-brand-700 text-white' : 'bg-white ring-1 ring-line')}>{m.t}</p>)}</div>
          <div className="flex gap-2 border-t border-line p-3"><Input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="Type a message" aria-label="Message" className="h-10" /><Button variant="brand" onClick={send} aria-label="Send"><Send className="h-4 w-4" /></Button></div>
        </div>
      ) : (
        <button onClick={() => setChat(true)} className="fixed bottom-20 right-4 z-[60] flex items-center gap-2 rounded-full bg-brand-800 px-5 py-3 text-sm font-bold text-white shadow-[var(--shadow-float)] md:bottom-6"><MessageCircle className="h-5 w-5" />Chat with us</button>
      )}
      <Modal open={ticket} onClose={() => setTicket(false)} title="Raise a support request" footer={<><Button variant="ghost" onClick={() => setTicket(false)}>Cancel</Button><Button variant="brand" onClick={() => { setTicket(false); toast({ tone: 'success', title: 'Request YHS-2102 created (demo)' }); }}>Submit request</Button></>}>
        <div className="space-y-4">
          <Field label="Booking"><Select>{MY_BOOKINGS.map((b) => <option key={b.ref}>{b.ref} · {b.title}</option>)}</Select></Field>
          <Field label="Topic"><Select><option>Cancellation or refund</option><option>Change of date</option><option>Ticket not received</option><option>Something else</option></Select></Field>
          <Field label="Tell us more"><Textarea placeholder="What happened, and what would you like us to do?" /></Field>
        </div>
      </Modal>
    </>
  );
}
