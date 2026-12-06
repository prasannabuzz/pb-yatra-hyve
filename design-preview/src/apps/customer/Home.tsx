import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight, ArrowRight, BadgeCheck, Bus, Car, Clock3, Compass, Globe2, Headphones, Hotel, MapPin, Minus, Mountain, Plane, Plus, ReceiptText, Search, Shield, Smartphone, Sparkles, Users,
} from 'lucide-react';
import { Scene } from '../../ds/art';
import { Sparkline } from '../../ds/charts';
import { addDays, DatePicker, today } from '../../ds/DatePicker';
import { cx, DemoBadge, npr, Segmented } from '../../ds/ui';
import { AIRPORTS, INTL, series } from '../../data/seed';
import { DESTINATIONS, ESIMS, fareCalendar, TOURS } from '../../data/customer';
import { C, Container } from './CustomerApp';

type Tab = 'flights' | 'intl' | 'bus' | 'hotels' | 'tours' | 'esim' | 'rentals';
const TABS: { key: Tab; label: string; Icon: typeof Plane }[] = [
  { key: 'flights', label: 'Flights', Icon: Plane }, { key: 'intl', label: 'International', Icon: Globe2 }, { key: 'bus', label: 'Bus', Icon: Bus },
  { key: 'hotels', label: 'Hotels', Icon: Hotel }, { key: 'tours', label: 'Tours', Icon: Mountain }, { key: 'esim', label: 'eSIM', Icon: Smartphone }, { key: 'rentals', label: 'Rentals', Icon: Car },
];

function Place({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly { code: string; city: string }[] }) {
  return (
    <label className="block min-w-0 flex-1 cursor-pointer rounded-2xl px-4 py-3 transition hover:bg-sand/60">
      <span className="block text-[11px] font-bold uppercase tracking-wider text-ink-faint">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="-ml-1 w-full cursor-pointer appearance-none truncate bg-transparent text-[15px] font-bold text-ink focus:outline-none">
        {options.map((a) => <option key={a.code} value={a.code}>{a.city} ({a.code})</option>)}
      </select>
    </label>
  );
}

function Counter({ value, onChange, label, min = 0 }: { value: number; onChange: (n: number) => void; label: string; min?: number }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="font-semibold">{label}</span>
      <span className="flex items-center gap-2">
        <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className="flex h-7 w-7 items-center justify-center rounded-full ring-1 ring-line-strong disabled:opacity-30"><Minus className="h-3.5 w-3.5" /></button>
        <span className="w-4 text-center font-bold tabular">{value}</span>
        <button type="button" aria-label={`More ${label}`} onClick={() => onChange(value + 1)} className="flex h-7 w-7 items-center justify-center rounded-full ring-1 ring-line-strong"><Plus className="h-3.5 w-3.5" /></button>
      </span>
    </div>
  );
}

export function SearchPanel({ initial = 'flights' }: { initial?: Tab }) {
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>(initial);
  const [trip, setTrip] = useState<'O' | 'R'>('O');
  const [from, setFrom] = useState('KTM');
  const [to, setTo] = useState('PKR');
  const [ito, setIto] = useState('DXB');
  const [date, setDate] = useState(addDays(today(), 3));
  const [ret, setRet] = useState(addDays(today(), 7));
  const [ad, setAd] = useState(2);
  const [ch, setCh] = useState(0);
  const [pax, setPax] = useState(false);
  const [city, setCity] = useState('Pokhara');
  const [country, setCountry] = useState('Thailand');
  const cities = [{ code: 'Kathmandu', city: 'Kathmandu' }, { code: 'Pokhara', city: 'Pokhara' }, { code: 'Chitwan', city: 'Chitwan' }, { code: 'Lalitpur', city: 'Lalitpur' }, { code: 'Bhaktapur', city: 'Bhaktapur' }];
  const go = () => {
    const q = new URLSearchParams({ from, to: tab === 'intl' ? ito : to, date, ad: String(ad), ch: String(ch) });
    if (trip === 'R') q.set('ret', ret);
    if (tab === 'intl') q.set('intl', '1');
    if (tab === 'flights' || tab === 'intl') nav(C(`/flights?${q}`));
    else if (tab === 'bus') nav(C(`/bus?from=Kathmandu&to=${city}&date=${date}`));
    else if (tab === 'hotels') nav(C(`/hotels?city=${city}`));
    else if (tab === 'tours') nav(C('/tours'));
    else if (tab === 'esim') nav(C(`/esim?country=${encodeURIComponent(country)}`));
    else nav(C('/rentals'));
  };
  const swap = () => { setFrom(to); setTo(from); };
  const divider = <span className="hidden w-px self-stretch bg-sand-strong lg:block" />;
  return (
    <div className="rounded-[28px] bg-white p-2 shadow-[var(--shadow-float)] ring-1 ring-black/5">
      <div role="tablist" aria-label="What would you like to book?" className="flex gap-1 overflow-x-auto p-1 scrollbar-none">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={cx('flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-semibold transition', tab === t.key ? 'bg-ink text-white' : 'text-ink-soft hover:bg-sand')}>
            <t.Icon className="h-4 w-4" />{t.label}
          </button>
        ))}
      </div>
      {(tab === 'flights' || tab === 'intl') && (
        <div className="px-3 pt-2"><Segmented size="sm" value={trip} onChange={setTrip} items={[{ value: 'O', label: 'One way' }, { value: 'R', label: 'Round trip' }]} /></div>
      )}
      <div className="mt-1 flex flex-col gap-1 p-1 lg:flex-row lg:items-stretch">
        {tab === 'flights' || tab === 'intl' ? (
          <>
            <div className="relative flex flex-1 flex-col sm:flex-row">
              <Place label="From" value={from} onChange={setFrom} options={AIRPORTS} />
              <button onClick={swap} aria-label="Swap origin and destination" className="absolute left-1/2 top-1/2 z-10 hidden h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-brand-700 ring-1 ring-sand-strong hover:bg-brand-50 sm:flex"><ArrowLeftRight className="h-3.5 w-3.5" /></button>
              <Place label="To" value={tab === 'intl' ? ito : to} onChange={tab === 'intl' ? setIto : setTo} options={tab === 'intl' ? INTL : AIRPORTS} />
            </div>
            {divider}
            <div className="flex flex-1 gap-1">
              <div className="flex-1 rounded-2xl px-4 py-3 hover:bg-sand/60"><DatePicker label="Depart" value={date} onChange={setDate} priceHint={tab === 'flights' ? fareCalendar : undefined} rangeEnd={trip === 'R' ? ret : undefined} /></div>
              {trip === 'R' && <div className="flex-1 rounded-2xl px-4 py-3 hover:bg-sand/60"><DatePicker label="Return" value={ret} onChange={setRet} min={date} /></div>}
            </div>
            {divider}
            <div className="relative">
              <button onClick={() => setPax((p) => !p)} aria-expanded={pax} className="flex h-full w-full items-center gap-2.5 rounded-2xl px-4 py-3 text-left hover:bg-sand/60 lg:w-44">
                <Users className="h-4 w-4 text-ink-faint" />
                <span><span className="block text-[11px] font-bold uppercase tracking-wider text-ink-faint">Travellers</span><span className="block text-[15px] font-bold">{ad + ch} · Economy</span></span>
              </button>
              {pax && (
                <div className="absolute right-0 z-30 mt-2 w-72 rounded-2xl border border-line bg-white p-4 shadow-[var(--shadow-float)]">
                  <Counter label="Adults" value={ad} onChange={setAd} min={1} />
                  <Counter label="Children (2–11)" value={ch} onChange={setCh} />
                  <p className="mt-2 rounded-xl bg-marigold-50 p-2.5 text-xs text-marigold-700">Infants can't be booked online on domestic flights yet. Support adds them for you.</p>
                  <button onClick={() => setPax(false)} className="mt-3 w-full rounded-xl bg-ink py-2 text-sm font-semibold text-white">Done</button>
                </div>
              )}
            </div>
          </>
        ) : tab === 'esim' ? (
          <label className="flex-1 rounded-2xl px-4 py-3 hover:bg-sand/60">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-ink-faint">Where are you travelling?</span>
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="-ml-1 w-full appearance-none bg-transparent text-[15px] font-bold focus:outline-none">
              {[...new Set(ESIMS.map((e) => e.country))].map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
        ) : (
          <>
            {tab === 'bus' && <Place label="From" value="Kathmandu" onChange={() => {}} options={[{ code: 'Kathmandu', city: 'Kathmandu' }]} />}
            <Place label={tab === 'bus' ? 'To' : tab === 'hotels' ? 'City or area' : tab === 'rentals' ? 'Pick-up city' : 'Destination'} value={city} onChange={setCity} options={cities} />
            {divider}
            <div className="flex-1 rounded-2xl px-4 py-3 hover:bg-sand/60"><DatePicker label={tab === 'hotels' ? 'Check-in' : tab === 'rentals' ? 'Pick-up' : 'Date'} value={date} onChange={setDate} /></div>
            {(tab === 'hotels' || tab === 'rentals') && <><span className="hidden w-px self-stretch bg-sand-strong lg:block" /><div className="flex-1 rounded-2xl px-4 py-3 hover:bg-sand/60"><DatePicker label={tab === 'hotels' ? 'Check-out' : 'Return'} value={ret} onChange={setRet} min={date} /></div></>}
          </>
        )}
        <button onClick={go} className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-marigold-400 px-7 text-[15px] font-bold text-ink transition hover:bg-marigold-300 lg:h-auto">
          <Search className="h-5 w-5" /> Search
        </button>
      </div>
    </div>
  );
}

const SERVICES = [
  { to: '/flights', label: 'Domestic flights', sub: 'Live Buddha Air fares', Icon: Plane, tint: 'bg-brand-50 text-brand-700' },
  { to: '/flights?intl=1&from=KTM&to=DXB', label: 'International', sub: '600+ airlines', Icon: Globe2, tint: 'bg-sky-50 text-sky-700' },
  { to: '/bus', label: 'Bus tickets', sub: 'Pick your seat', Icon: Bus, tint: 'bg-marigold-50 text-marigold-700' },
  { to: '/hotels', label: 'Hotels & stays', sub: 'Lodges to resorts', Icon: Hotel, tint: 'bg-iris-50 text-iris-700' },
  { to: '/tours', label: 'Tours & treks', sub: 'Guided experiences', Icon: Mountain, tint: 'bg-leaf-50 text-leaf-700' },
  { to: '/esim', label: 'Travel eSIM', sub: 'Data in 190 countries', Icon: Smartphone, tint: 'bg-rhodo-50 text-rhodo-700' },
  { to: '/rentals', label: 'Vehicle rentals', sub: 'With or without driver', Icon: Car, tint: 'bg-sand text-ink-soft' },
  { to: '/insurance', label: 'Insurance', sub: 'Trek & travel cover', Icon: Shield, tint: 'bg-brand-50 text-brand-700' },
  { to: '/rides', label: 'Rides', sub: 'Concept', Icon: Compass, tint: 'bg-mist text-ink-faint' },
];

const ROUTES = [['KTM', 'PKR', 4120], ['KTM', 'BWA', 5340], ['KTM', 'BIR', 4980], ['PKR', 'KTM', 4120], ['KTM', 'BHR', 3890], ['KTM', 'KEP', 7240]] as const;
const city = (c: string) => AIRPORTS.find((a) => a.code === c)?.city ?? c;

export default function Home() {
  const d3 = addDays(today(), 3);
  return (
    <>
      {/* ------------------------------------------------------------ hero */}
      <section className="relative overflow-hidden bg-brand-950">
        <Scene motif="peaks" className="absolute inset-0 h-full w-full opacity-60" sun={false} />
        <div className="absolute inset-0 bg-gradient-to-b from-brand-950/70 via-brand-950/30 to-paper" />
        <Container className="relative pb-10 pt-12 sm:pt-20">
          <div className="max-w-3xl">
            <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white/85 ring-1 ring-white/15 backdrop-blur"><Sparkles className="h-3.5 w-3.5 text-marigold-300" /> Dashain fares are live · up to 12% off</p>
            <h1 className="mt-5 font-display text-[40px] font-semibold leading-[1.02] tracking-tight text-white sm:text-6xl lg:text-7xl">From the valley<br />to the summit.</h1>
            <p className="mt-4 max-w-xl text-lg text-white/80">Flights, buses, stays and treks across Nepal and beyond. One account, every fee shown before you pay.</p>
          </div>
          <div className="mt-8 sm:mt-10"><SearchPanel /></div>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-soft">
            <span className="flex items-center gap-1.5"><BadgeCheck className="h-4 w-4 text-brand-600" />Airline-confirmed tickets</span>
            <span className="flex items-center gap-1.5"><ReceiptText className="h-4 w-4 text-brand-600" />Taxes & fees shown upfront</span>
            <span className="flex items-center gap-1.5"><Headphones className="h-4 w-4 text-brand-600" />Real people, 7am–10pm NPT</span>
          </div>
        </Container>
      </section>

      {/* ------------------------------------------------------------ services */}
      <Container className="mt-6">
        <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 scrollbar-none sm:mx-0 sm:grid sm:grid-cols-3 sm:px-0 lg:grid-cols-9">
          {SERVICES.map((s) => (
            <Link key={s.label} to={C(s.to)} className="group flex w-36 shrink-0 flex-col rounded-2xl bg-white p-4 ring-1 ring-sand-strong transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)] sm:w-auto">
              <span className={cx('flex h-10 w-10 items-center justify-center rounded-xl', s.tint)}><s.Icon className="h-5 w-5" /></span>
              <span className="mt-3 text-sm font-bold leading-tight">{s.label}</span>
              <span className="mt-0.5 text-xs text-ink-faint">{s.sub}</span>
            </Link>
          ))}
        </div>
      </Container>

      {/* ------------------------------------------------------------ offers */}
      <Container className="mt-16">
        <div className="flex items-end justify-between gap-4">
          <h2 className="font-display text-3xl font-semibold tracking-tight">This week's offers</h2>
          <Link to={C('/offers')} className="flex items-center gap-1 text-sm font-bold text-brand-700 hover:underline">All offers <ArrowRight className="h-4 w-4" /></Link>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          {[
            { t: 'Dashain domestic fares', d: 'Up to 12% off any Buddha Air route booked by Friday.', code: 'DASHAIN12', motif: 'temple' as const, dark: true },
            { t: 'Chitwan by bus + 2 nights', d: 'Save NPR 2,000 when you add a stay to your bus ticket.', code: 'JUNGLE2K', motif: 'jungle' as const, dark: true },
            { t: 'First eSIM, 20% off', d: 'Stay connected abroad from the moment you land.', code: 'HELLO20', motif: 'beach' as const, dark: true },
          ].map((o) => (
            <Link to={C('/offers')} key={o.code} className="group relative h-52 overflow-hidden rounded-3xl">
              <Scene motif={o.motif} className="absolute inset-0 h-full w-full transition duration-500 group-hover:scale-105" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-5 text-white">
                <p className="font-display text-xl font-semibold">{o.t}</p>
                <p className="mt-1 text-sm text-white/80">{o.d}</p>
                <span className="mt-3 inline-block rounded-lg border border-dashed border-white/50 px-2 py-0.5 font-mono text-xs font-semibold">{o.code}</span>
              </div>
            </Link>
          ))}
        </div>
      </Container>

      {/* ------------------------------------------------------------ destinations */}
      <Container className="mt-20">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-600">Where to next</p>
        <h2 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Nepal, one flight away.</h2>
        <div className="mt-6 grid auto-rows-[180px] gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {DESTINATIONS.map((d, i) => (
            <Link key={d.slug} to={C(`/destinations/${d.slug}`)} className={cx('group relative overflow-hidden rounded-3xl', i === 0 && 'sm:col-span-2 sm:row-span-2', i === 3 && 'lg:col-span-2')}>
              <Scene motif={d.motif} className="absolute inset-0 h-full w-full transition duration-700 group-hover:scale-105" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/65 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-5 text-white">
                <div>
                  <p className={cx('font-display font-semibold', i === 0 ? 'text-4xl' : 'text-2xl')}>{d.name}</p>
                  <p className="text-sm text-white/80">{d.tag}</p>
                </div>
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">from {npr(d.from)}</span>
              </div>
            </Link>
          ))}
        </div>
      </Container>

      {/* ------------------------------------------------------------ popular routes */}
      <Container className="mt-20">
        <div className="grid gap-8 lg:grid-cols-[1fr_1.3fr]">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-600">Popular routes</p>
            <h2 className="mt-1 font-display text-3xl font-semibold tracking-tight">Fares worth watching.</h2>
            <p className="mt-3 text-ink-soft">Lowest one-way fare per adult for the next 30 days, taxes included. Tap a route to see every flight on {new Date(d3).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.</p>
            <div className="mt-6 rounded-3xl bg-brand-900 p-6 text-white">
              <p className="flex items-center gap-2 text-sm font-semibold text-brand-200"><Clock3 className="h-4 w-4" />Fare alert</p>
              <p className="mt-2 font-display text-2xl">Kathmandu → Pokhara dropped to {npr(4120)}</p>
              <p className="mt-1 text-sm text-white/70">Lowest in 14 days. Fares change with seat availability.</p>
              <Link to={C(`/flights?from=KTM&to=PKR&date=${d3}`)} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-marigold-400 px-4 py-2.5 text-sm font-bold text-ink hover:bg-marigold-300">See flights <ArrowRight className="h-4 w-4" /></Link>
            </div>
          </div>
          <ul className="divide-y divide-sand-strong overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong">
            {ROUTES.map(([f, t, p], i) => (
              <li key={f + t}>
                <Link to={C(`/flights?from=${f}&to=${t}&date=${d3}`)} className="flex items-center gap-4 px-5 py-4 hover:bg-cloud">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-brand-700"><Plane className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold">{city(f)} → {city(t)}</span>
                    <span className="block text-xs text-ink-faint">{f}–{t} · {[6, 9, 4, 6, 3, 2][i]} flights daily</span>
                  </span>
                  <Sparkline data={series(i + 3, 14, p, 0.3, -0.004)} className="hidden h-8 w-24 sm:block" color={i % 2 ? '#E99A16' : '#138A85'} />
                  <span className="text-right"><span className="block text-[11px] text-ink-faint">from</span><span className="font-bold tabular">{npr(p)}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </Container>

      {/* ------------------------------------------------------------ experiences */}
      <Container className="mt-20">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-600">Experiences</p>
            <h2 className="mt-1 font-display text-3xl font-semibold tracking-tight">Treks, safaris & day trips.</h2>
          </div>
          <Link to={C('/tours')} className="hidden items-center gap-1 text-sm font-bold text-brand-700 hover:underline sm:flex">All experiences <ArrowRight className="h-4 w-4" /></Link>
        </div>
        <div className="-mx-4 mt-6 flex snap-x gap-4 overflow-x-auto px-4 pb-3 scrollbar-none">
          {TOURS.map((t) => (
            <Link key={t.slug} to={C(`/tours/${t.slug}`)} className="group w-72 shrink-0 snap-start">
              <div className="relative h-48 overflow-hidden rounded-3xl"><Scene motif={t.motif} className="h-full w-full transition duration-500 group-hover:scale-105" /><span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-xs font-bold">{t.days === 1 ? 'Day trip' : `${t.days} days`}</span></div>
              <p className="mt-3 font-bold leading-snug">{t.title}</p>
              <p className="mt-0.5 flex items-center gap-1 text-sm text-ink-faint"><MapPin className="h-3.5 w-3.5" />{t.region} · {t.level} · ★ {t.rating}</p>
              <p className="mt-1 text-sm"><span className="text-ink-faint">from </span><b>{npr(t.price)}</b></p>
            </Link>
          ))}
        </div>
      </Container>

      {/* ------------------------------------------------------------ promises */}
      <Container className="mt-20">
        <div className="grid gap-px overflow-hidden rounded-3xl bg-sand-strong ring-1 ring-sand-strong md:grid-cols-3">
          {[
            { Icon: ReceiptText, t: 'The price you see is the price you pay', d: 'Every tax, surcharge and fee is in the total before you choose a flight, not added at the end.' },
            { Icon: BadgeCheck, t: 'Three confirmations, never one vague one', d: 'Reservation held, payment received, ticket issued. You see each step and its status.' },
            { Icon: Headphones, t: 'Help from people who know the routes', d: 'Chat, phone or email, 7am to 10pm Nepal time. Weather delays included.' },
          ].map((p) => (
            <div key={p.t} className="bg-white p-7">
              <p.Icon className="h-6 w-6 text-brand-600" />
              <p className="mt-4 font-display text-xl font-semibold leading-snug">{p.t}</p>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">{p.d}</p>
            </div>
          ))}
        </div>
      </Container>

      {/* ------------------------------------------------------------ esim band */}
      <Container className="mt-20">
        <div className="relative grid overflow-hidden rounded-[32px] bg-ink text-white md:grid-cols-2">
          <div className="p-8 sm:p-12">
            <DemoBadge dark>Partner: eSIM supplier</DemoBadge>
            <h2 className="mt-4 font-display text-3xl font-semibold sm:text-4xl">Land connected.</h2>
            <p className="mt-3 max-w-md text-white/70">Buy a data plan before you fly, install it with a QR code, and skip the airport SIM queue. Plans from {npr(990)}.</p>
            <div className="mt-6 flex flex-wrap gap-2">
              {ESIMS.slice(2, 6).map((e) => <Link key={e.id} to={C(`/esim?country=${encodeURIComponent(e.country)}`)} className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold hover:bg-white/20">{e.flag} {e.country}</Link>)}
            </div>
          </div>
          <div className="relative hidden min-h-64 md:block">
            <Scene motif="city" className="absolute inset-0 h-full w-full opacity-80" />
            <div className="absolute bottom-0 left-1/2 w-52 -translate-x-1/2 translate-y-6 rounded-t-[32px] border-[6px] border-b-0 border-ink bg-white p-4 text-ink">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Thailand · 8 GB</p>
              <div className="mx-auto mt-3 grid h-28 w-28 grid-cols-7 gap-0.5 rounded-lg bg-white p-1 ring-1 ring-line">{Array.from({ length: 49 }, (_, i) => <span key={i} className={(i * 7 + (i % 5)) % 3 ? 'bg-ink' : 'bg-white'} />)}</div>
              <p className="mt-3 text-center text-xs font-semibold text-leaf-600">Ready to install</p>
            </div>
          </div>
        </div>
      </Container>
    </>
  );
}
