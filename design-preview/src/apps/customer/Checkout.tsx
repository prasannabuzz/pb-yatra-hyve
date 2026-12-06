import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, Building2, CalendarPlus, Check, CheckCircle2, CreditCard, Download, Loader2, Lock, Mail, QrCode, Shield, ShoppingBag, Tag, Timer, Wallet } from 'lucide-react';
import { Scene } from '../../ds/art';
import { Badge, Button, cx, DemoBadge, EmptyState, Field, Input, Modal, Notice, npr, Select, useToast } from '../../ds/ui';
import { INSURANCE, SAVED_TRAVELLERS } from '../../data/customer';
import { C, Container, useJourney, type CartItem } from './CustomerApp';

const STEPS = ['Travellers', 'Extras', 'Payment'] as const;
const METHODS = [
  { key: 'esewa', label: 'eSewa', sub: 'Wallet · instant', Icon: Wallet, color: '#41A124' },
  { key: 'khalti', label: 'Khalti', sub: 'Wallet · instant', Icon: Wallet, color: '#5C2D91' },
  { key: 'fonepay', label: 'Fonepay QR', sub: 'Any Nepali bank app', Icon: QrCode, color: '#C8102E' },
  { key: 'card', label: 'Card', sub: 'Visa · Mastercard · UnionPay', Icon: CreditCard, color: '#121A24' },
  { key: 'bank', label: 'Bank transfer', sub: 'Confirmed within 2 working hours', Icon: Building2, color: '#2577A5' },
];

function Summary({ cart, insurance, discount, timer }: { cart: CartItem; insurance: number; discount: number; timer?: string }) {
  const total = cart.base + cart.taxes + insurance - discount;
  return (
    <aside className="overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong lg:sticky lg:top-32">
      <div className="relative h-28"><Scene motif={cart.motif ?? 'peaks'} className="h-full w-full" /><div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" /><p className="absolute bottom-3 left-5 font-display text-xl font-semibold text-white">{cart.title}</p></div>
      <div className="p-5">
        <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">{cart.product} · {cart.date}</p>
        {cart.lines ? cart.lines.map(([k, v]) => <p key={k} className="mt-2 text-sm"><b>{k}:</b> <span className="text-ink-soft">{v}</span></p>) : <p className="mt-2 text-sm text-ink-soft">{cart.sub}</p>}
        <dl className="mt-5 space-y-2 border-t border-dashed border-sand-strong pt-4 text-sm">
          <div className="flex justify-between"><dt className="text-ink-soft">Base fare × {cart.pax}</dt><dd className="tabular">{npr(cart.base)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-soft">Taxes & fees</dt><dd className="tabular">{npr(cart.taxes)}</dd></div>
          {insurance > 0 && <div className="flex justify-between"><dt className="text-ink-soft">Travel insurance</dt><dd className="tabular">{npr(insurance)}</dd></div>}
          {discount > 0 && <div className="flex justify-between text-leaf-600"><dt>Promo DASHAIN12</dt><dd className="tabular">−{npr(discount)}</dd></div>}
          <div className="flex items-baseline justify-between border-t border-sand-strong pt-3"><dt className="font-bold">Total</dt><dd className="text-2xl font-bold tabular">{npr(total)}</dd></div>
        </dl>
        {timer && <p className="mt-4 flex items-center gap-2 rounded-xl bg-marigold-50 px-3 py-2 text-xs font-semibold text-marigold-700"><Timer className="h-4 w-4" />Seats held for <span className="tabular">{timer}</span></p>}
        <DemoBadge className="mt-4">Demo fare · no seat is held</DemoBadge>
      </div>
    </aside>
  );
}

export function Checkout() {
  const { cart, signedIn } = useJourney();
  const nav = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [ins, setIns] = useState<string | null>(null);
  const [promo, setPromo] = useState('');
  const [promoOk, setPromoOk] = useState<boolean | null>(null);
  const [method, setMethod] = useState('esewa');
  const [gateway, setGateway] = useState(false);
  const [failed, setFailed] = useState(false);
  const [processing, setProcessing] = useState(-1);
  const [secs, setSecs] = useState(15 * 60);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { const t = setInterval(() => setSecs((s) => Math.max(0, s - 1)), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (processing < 0) return;
    if (processing >= 3) { const t = setTimeout(() => nav(C('/booking/YHDEMO01')), 700); return () => clearTimeout(t); }
    const t = setTimeout(() => setProcessing((p) => p + 1), 900);
    return () => clearTimeout(t);
  }, [processing, nav]);

  if (!cart) {
    return (
      <Container className="py-16">
        <div className="rounded-3xl bg-white ring-1 ring-sand-strong">
          <EmptyState icon={<ShoppingBag className="h-6 w-6" />} title="Nothing to check out yet" body="Pick a flight, bus seat, room or experience first. Your selection appears here with every fee itemised." action={<Link to={C('/flights')}><Button variant="primary">Search flights</Button></Link>} />
        </div>
      </Container>
    );
  }
  const insurance = ins ? (INSURANCE.find((i) => i.id === ins)?.price ?? 0) * cart.pax : 0;
  const discount = promoOk ? Math.round(cart.base * 0.12) : 0;
  const timer = cart.product.includes('flight') ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : undefined;
  const next = () => {
    if (step === 0) {
      const e: Record<string, string> = {};
      const phone = (document.getElementById('phone') as HTMLInputElement | null)?.value ?? '';
      if (!/^9[78]\d{8}$/.test(phone.replace(/\D/g, ''))) e.phone = 'Enter a 10-digit Nepali mobile number, e.g. 98XXXXXXXX';
      setErrors(e);
      if (Object.keys(e).length) return;
    }
    setStep((s) => s + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (processing >= 0) {
    const items = ['Reservation confirmed with the supplier', 'Payment received', cart.product.includes('flight') ? 'Ticket issued by the airline' : 'Voucher issued'];
    return (
      <Container className="flex min-h-[60vh] items-center justify-center py-16">
        <div className="w-full max-w-md rounded-3xl bg-white p-8 text-center ring-1 ring-sand-strong">
          <Loader2 className="mx-auto h-10 w-10 animate-spin text-brand-600" />
          <h1 className="mt-5 font-display text-2xl font-semibold">Confirming your booking</h1>
          <p className="mt-1 text-sm text-ink-soft">Please keep this page open. It usually takes under a minute.</p>
          <ol className="mt-6 space-y-3 text-left">
            {items.map((t, i) => (
              <li key={t} className="flex items-center gap-3 text-sm">
                <span className={cx('flex h-7 w-7 items-center justify-center rounded-full', i < processing ? 'bg-leaf-500 text-white' : i === processing ? 'bg-brand-50 text-brand-700' : 'bg-mist text-ink-faint')}>
                  {i < processing ? <Check className="h-4 w-4" /> : i === processing ? <Loader2 className="h-4 w-4 animate-spin" /> : i + 1}
                </span>
                <span className={i <= processing ? 'font-semibold' : 'text-ink-faint'}>{t}</span>
              </li>
            ))}
          </ol>
          <DemoBadge className="mt-6">Simulated · nothing is booked</DemoBadge>
        </div>
      </Container>
    );
  }

  return (
    <Container className="py-8">
      <button onClick={() => (step ? setStep(step - 1) : nav(-1))} className="mb-4 flex items-center gap-1.5 text-sm font-bold text-brand-700 hover:underline"><ArrowLeft className="h-4 w-4" />{step ? `Back to ${STEPS[step - 1].toLowerCase()}` : 'Back to results'}</button>
      <ol className="mb-8 flex items-center gap-2 text-sm" aria-label="Checkout progress">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={cx('flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold', i < step ? 'bg-leaf-500 text-white' : i === step ? 'bg-ink text-white' : 'bg-sand text-ink-faint')}>{i < step ? <Check className="h-4 w-4" /> : i + 1}</span>
            <span className={cx('hidden font-semibold sm:inline', i === step ? 'text-ink' : 'text-ink-faint')} aria-current={i === step ? 'step' : undefined}>{s}</span>
            {i < STEPS.length - 1 && <span className="mx-1 h-px w-8 bg-sand-strong sm:w-14" />}
          </li>
        ))}
      </ol>
      <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          {step === 0 && (
            <>
              {!signedIn && <Notice tone="info" title="Booking as a guest">Sign in to use saved travellers and see this trip in your account. <Link to={C('/login')} className="font-bold underline">Sign in</Link></Notice>}
              <section className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
                <h2 className="font-display text-xl font-semibold">Contact details</h2>
                <p className="mt-1 text-sm text-ink-soft">Tickets and updates go here.</p>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <Field label="Email"><Input type="email" defaultValue="aashma.shrestha@example.test" icon={<Mail className="h-4 w-4" />} /></Field>
                  <Field label="Mobile number" error={errors.phone} hint="We send an SMS if your flight time changes."><Input id="phone" inputMode="tel" defaultValue="98" placeholder="98XXXXXXXX" aria-invalid={!!errors.phone} className={errors.phone ? 'border-rhodo-500' : ''} /></Field>
                </div>
              </section>
              {Array.from({ length: cart.pax }, (_, i) => (
                <section key={i} className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-xl font-semibold">Traveller {i + 1} <span className="text-base font-normal text-ink-faint">· Adult</span></h2>
                    {signedIn && <div className="flex flex-wrap gap-1.5">{SAVED_TRAVELLERS.slice(0, 2).map((t) => <button key={t.name} className="rounded-full bg-sand px-3 py-1 text-xs font-semibold hover:bg-sand-strong">Use {t.name.split(' ')[0]}</button>)}</div>}
                  </div>
                  <div className="mt-5 grid gap-4 sm:grid-cols-[120px_1fr_1fr]">
                    <Field label="Title"><Select defaultValue="Ms"><option>Mr</option><option>Ms</option><option>Mrs</option></Select></Field>
                    <Field label="First name" hint="As on ID"><Input defaultValue={i === 0 ? 'Aashma' : ''} /></Field>
                    <Field label="Last name"><Input defaultValue={i === 0 ? 'Shrestha' : ''} /></Field>
                    <Field label="Nationality" className="sm:col-span-1"><Select defaultValue="NP"><option value="NP">Nepali</option><option value="IN">Indian</option><option>Other</option></Select></Field>
                    <Field label="ID type" ><Select><option>Citizenship</option><option>Passport</option><option>National ID</option></Select></Field>
                    <Field label="ID number" optional><Input /></Field>
                  </div>
                </section>
              ))}
            </>
          )}
          {step === 1 && (
            <>
              <section className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
                <h2 className="flex items-center gap-2 font-display text-xl font-semibold"><Shield className="h-5 w-5 text-brand-600" />Protect this trip</h2>
                <p className="mt-1 text-sm text-ink-soft">Per traveller. Underwritten by a licensed Nepali insurer (demo).</p>
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  {INSURANCE.map((p) => (
                    <button key={p.id} onClick={() => setIns(ins === p.id ? null : p.id)} aria-pressed={ins === p.id} className={cx('relative rounded-2xl p-4 text-left ring-1 transition', ins === p.id ? 'bg-brand-50 ring-2 ring-brand-600' : 'ring-sand-strong hover:ring-brand-300')}>
                      {p.best && <Badge tone="warning" className="absolute -top-2.5 right-3">Popular for treks</Badge>}
                      <p className="font-bold">{p.name}</p>
                      <p className="mt-1 text-xs text-ink-soft">{p.cover}</p>
                      <p className="mt-3 text-lg font-bold tabular">{npr(p.price)}</p>
                      <ul className="mt-2 space-y-1 text-xs text-ink-soft">{p.perks.map((x) => <li key={x} className="flex gap-1.5"><Check className="h-3.5 w-3.5 text-leaf-600" />{x}</li>)}</ul>
                    </button>
                  ))}
                </div>
                <button onClick={() => setIns(null)} className={cx('mt-3 text-sm font-semibold', ins ? 'text-brand-700' : 'text-ink-faint')}>{ins ? 'Remove insurance' : 'No insurance selected'}</button>
              </section>
              <section className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
                <h2 className="flex items-center gap-2 font-display text-xl font-semibold"><Tag className="h-5 w-5 text-brand-600" />Promo code</h2>
                <div className="mt-4 flex max-w-md gap-2">
                  <Input value={promo} onChange={(e) => { setPromo(e.target.value.toUpperCase()); setPromoOk(null); }} placeholder="Try DASHAIN12" aria-label="Promo code" className="font-mono uppercase" />
                  <Button variant="dark" onClick={() => setPromoOk(promo === 'DASHAIN12')}>Apply</Button>
                </div>
                {promoOk === true && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-leaf-600"><CheckCircle2 className="h-4 w-4" />12% off the base fare applied.</p>}
                {promoOk === false && <p className="mt-2 text-sm font-semibold text-rhodo-600">That code isn't valid for this booking.</p>}
              </section>
            </>
          )}
          {step === 2 && (
            <section className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
              <h2 className="font-display text-xl font-semibold">How would you like to pay?</h2>
              {failed && <Notice tone="danger" title="Payment didn't go through" className="mt-4">eSewa declined the payment. You weren't charged. Try again or use another method.</Notice>}
              <div className="mt-5 space-y-2" role="radiogroup" aria-label="Payment method">
                {METHODS.map((m) => (
                  <label key={m.key} className={cx('flex cursor-pointer items-center gap-4 rounded-2xl p-4 ring-1 transition', method === m.key ? 'bg-brand-50/60 ring-2 ring-brand-600' : 'ring-sand-strong hover:bg-cloud')}>
                    <input type="radio" name="pm" checked={method === m.key} onChange={() => setMethod(m.key)} className="accent-brand-600" />
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl text-white" style={{ background: m.color }}><m.Icon className="h-5 w-5" /></span>
                    <span className="flex-1"><span className="block font-bold">{m.label}</span><span className="block text-xs text-ink-faint">{m.sub}</span></span>
                  </label>
                ))}
              </div>
              <p className="mt-5 flex items-center gap-2 text-xs text-ink-faint"><Lock className="h-3.5 w-3.5" />You'll finish on the provider's secure page. We never see your wallet PIN or card number.</p>
            </section>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-faint">By continuing you accept the fare rules and YatraHyve terms.</p>
            {step < 2 ? <Button variant="primary" size="lg" onClick={next}>Continue to {STEPS[step + 1].toLowerCase()}</Button>
              : <Button variant="primary" size="lg" onClick={() => setGateway(true)}><Lock className="h-4 w-4" />Pay {npr(cart.base + cart.taxes + insurance - discount)}</Button>}
          </div>
        </div>
        <Summary cart={cart} insurance={insurance} discount={discount} timer={timer} />
      </div>
      <Modal open={gateway} onClose={() => setGateway(false)} title={`${METHODS.find((m) => m.key === method)?.label} · simulated gateway`} description="This stands in for the payment provider's page. Choose an outcome to see how YatraHyve handles it." size="sm"
        footer={<><Button variant="outline" onClick={() => { setGateway(false); setFailed(true); toast({ tone: 'danger', title: 'Payment declined (simulated)' }); }}>Simulate failure</Button><Button variant="brand" onClick={() => { setGateway(false); setFailed(false); setProcessing(0); }}>Simulate success</Button></>}>
        <div className="rounded-2xl bg-mist p-4 text-center"><p className="text-sm text-ink-soft">Amount</p><p className="text-3xl font-bold tabular">{npr(cart.base + cart.taxes + insurance - discount)}</p></div>
        <DemoBadge className="mt-4">No money moves</DemoBadge>
      </Modal>
    </Container>
  );
}

export function Confirmation() {
  const { ref } = useParams();
  const { cart } = useJourney();
  const toast = useToast();
  const c = cart ?? { product: 'Domestic flight', title: 'Kathmandu → Pokhara', sub: 'U4 601 · 07:45–08:10', date: 'Demo date', base: 9400, taxes: 2520, pax: 2, motif: 'lake' as const };
  return (
    <Container className="py-10">
      <div className="mx-auto max-w-3xl">
        <div className="flex flex-col items-center text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-leaf-500 text-white shadow-[0_0_0_8px_rgba(35,147,91,0.15)]"><BadgeCheck className="h-7 w-7" /></span>
          <h1 className="mt-5 font-display text-3xl font-semibold sm:text-4xl">You're going to {c.title.split(/[→⇄]/)[1]?.trim() ?? c.title}.</h1>
          <p className="mt-2 text-ink-soft">Booking <b className="font-mono text-ink">{ref}</b> · confirmation sent to aashma.shrestha@example.test</p>
        </div>
        <ol className="mt-8 grid gap-3 sm:grid-cols-3">
          {[['Reservation', 'Confirmed · PNR K7Q2XP'], ['Payment', `Received · ${npr(c.base + c.taxes)}`], [c.product.includes('flight') ? 'Ticket' : 'Voucher', 'Issued · 2 e-tickets']].map(([t, s]) => (
            <li key={t} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-sand-strong"><CheckCircle2 className="h-5 w-5 shrink-0 text-leaf-600" /><span><span className="block text-sm font-bold">{t}</span><span className="block text-xs text-ink-faint">{s}</span></span></li>
          ))}
        </ol>
        {/* e-ticket */}
        <div className="mt-8 overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong">
          <div className="flex items-center justify-between bg-brand-800 px-6 py-4 text-white">
            <span className="font-display text-lg">E-ticket</span>
            <span className="rounded-md bg-marigold-400/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-marigold-200">Specimen · demo</span>
          </div>
          <div className="grid gap-6 p-6 sm:grid-cols-[1fr_auto]">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">{c.product} · {c.date}</p>
              <p className="mt-1 text-2xl font-bold">{c.title}</p>
              <p className="mt-1 text-sm text-ink-soft">{c.sub}</p>
              <dl className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-ink-faint">Passengers</dt><dd className="font-semibold">{c.pax} adult{c.pax > 1 ? 's' : ''}</dd></div>
                <div><dt className="text-xs text-ink-faint">PNR</dt><dd className="font-mono font-semibold">K7Q2XP</dd></div>
                <div><dt className="text-xs text-ink-faint">Check-in</dt><dd className="font-semibold">2 h before</dd></div>
              </dl>
            </div>
            <div className="grid h-28 w-28 grid-cols-9 gap-px self-center rounded-xl p-1.5 ring-1 ring-line">{Array.from({ length: 81 }, (_, i) => <span key={i} className={(i * 13 + (i % 7)) % 3 ? 'bg-ink' : 'bg-white'} />)}</div>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-dashed border-sand-strong bg-cloud px-6 py-4">
            <Button size="sm" onClick={() => toast({ tone: 'info', title: 'E-ticket PDF (simulated)', body: 'In the product this downloads the airline-confirmed ticket.' })}><Download className="h-4 w-4" />Download PDF</Button>
            <Button size="sm" onClick={() => toast({ tone: 'success', title: 'Added to calendar (simulated)' })}><CalendarPlus className="h-4 w-4" />Add to calendar</Button>
            <Link to={C('/trips/YHK7Q2XP')} className="ml-auto"><Button size="sm" variant="brand">Manage booking</Button></Link>
          </div>
        </div>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          <Link to={C('/hotels')} className="rounded-3xl bg-sand p-5 hover:bg-sand-strong"><p className="font-bold">Need a place to stay?</p><p className="text-sm text-ink-soft">Lakeside hotels from {npr(5600)} a night.</p></Link>
          <Link to={C('/esim')} className="rounded-3xl bg-sand p-5 hover:bg-sand-strong"><p className="font-bold">Travelling on from here?</p><p className="text-sm text-ink-soft">Add a travel eSIM in two taps.</p></Link>
        </div>
      </div>
    </Container>
  );
}
