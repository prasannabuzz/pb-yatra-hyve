import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, Armchair, Bus, Car, Check, CheckCircle2, Clock, Coffee, Compass, Copy, Map, MapPin, Mountain, Plane, Shield, Signal, Smartphone, Star, Users, Waves, Wifi,
} from 'lucide-react';
import { Scene } from '../../ds/art';
import { addDays, DatePicker, fmtDay, today } from '../../ds/DatePicker';
import { Badge, Button, Checkbox, cx, DemoBadge, Modal, Notice, npr, Segmented, Select, useToast } from '../../ds/ui';
import { DESTINATIONS, ESIMS, HOTELS, INSURANCE, RENTALS, searchBuses, TOURS } from '../../data/customer';
import { C, Container, PageTitle, useJourney } from './CustomerApp';

/* ================================================================== bus */

export function BusResults() {
  const [sp] = useSearchParams();
  const to = sp.get('to') ?? 'Pokhara';
  const date = sp.get('date') ?? addDays(today(), 2);
  const [type, setType] = useState('All');
  const trips = searchBuses('Kathmandu', to).filter((t) => type === 'All' || t.type.includes(type));
  return (
    <Container>
      <PageTitle eyebrow="Bus tickets" title={<>Kathmandu → {to}</>} sub={`${fmtDay(date)} · choose your seat on the next step. Operator data is a clearly labelled mock until a bus API is connected.`}>
        <Segmented value={type} onChange={setType} items={['All', 'AC', 'Deluxe', 'Sofa'].map((v) => ({ value: v, label: v }))} />
      </PageTitle>
      <div className="space-y-3">
        {trips.map((t) => (
          <article key={t.id} className="grid items-center gap-4 rounded-3xl bg-white p-5 ring-1 ring-sand-strong transition hover:shadow-[var(--shadow-lift)] md:grid-cols-[1.3fr_1fr_auto]">
            <div className="flex items-center gap-4">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-marigold-50 text-marigold-700"><Bus className="h-5 w-5" /></span>
              <div>
                <p className="font-bold">{t.operator}</p>
                <p className="text-sm text-ink-faint">{t.type} · <Star className="inline h-3.5 w-3.5 fill-marigold-400 text-marigold-400" /> {t.rating}</p>
                <p className="mt-1 flex flex-wrap gap-1">{t.amenities.map((a) => <span key={a} className="rounded-md bg-mist px-1.5 py-0.5 text-[11px] font-semibold text-ink-soft">{a}</span>)}</p>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <div><p className="text-lg font-bold tabular">{t.dep}</p><p className="text-xs text-ink-faint">Gongabu</p></div>
              <div className="flex-1 text-center text-xs text-ink-faint">{t.hours}h<div className="my-1 h-px bg-line-strong" />{t.seats} seats left</div>
              <div className="text-right"><p className="text-lg font-bold tabular">{t.arr}</p><p className="text-xs text-ink-faint">{to}</p></div>
            </div>
            <div className="flex items-center justify-between gap-4 md:flex-col md:items-end">
              <p className="text-xl font-bold tabular">{npr(t.fare)}</p>
              <Link to={C(`/bus/${t.id}?to=${to}&date=${date}`)}><Button variant="primary">Choose seats</Button></Link>
            </div>
          </article>
        ))}
      </div>
    </Container>
  );
}

export function BusSeats() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { setCart } = useJourney();
  const trip = searchBuses('Kathmandu', sp.get('to') ?? 'Pokhara').find((t) => t.id === id) ?? searchBuses('Kathmandu', 'Pokhara')[0];
  const booked = useMemo(() => new Set(['A1', 'A2', 'B3', 'C5', 'D2', 'D3', 'E1', 'F4', 'G2']), []);
  const ladies = new Set(['A3', 'A4']);
  const [sel, setSel] = useState<string[]>([]);
  const [board, setBoard] = useState('Gongabu Bus Park · 06:30');
  const toggle = (s: string) => setSel((x) => (x.includes(s) ? x.filter((y) => y !== s) : x.length >= 6 ? x : [...x, s]));
  const rows = 'ABCDEFGH'.split('');
  return (
    <Container className="py-8">
      <Link to={C('/bus')} className="text-sm font-bold text-brand-700 hover:underline">← All buses</Link>
      <h1 className="mt-3 font-display text-3xl font-semibold">{trip.operator}</h1>
      <p className="text-ink-soft">{trip.type} · Kathmandu {trip.dep} → {trip.to} {trip.arr}</p>
      <div className="mt-8 grid gap-8 lg:grid-cols-[auto_1fr]">
        <div className="mx-auto rounded-[36px] bg-white p-6 ring-1 ring-sand-strong">
          <div className="mb-4 flex items-center justify-between border-b border-dashed border-sand-strong pb-3 text-xs font-semibold text-ink-faint"><span>Front</span><span className="flex h-8 w-8 items-center justify-center rounded-full ring-2 ring-line-strong">⎈</span></div>
          <div className="space-y-2" role="group" aria-label="Seat map">
            {rows.map((r) => (
              <div key={r} className="flex items-center gap-2">
                {[1, 2, null, 3, 4].map((n, i) => {
                  if (n === null) return <span key={i} className="w-6" />;
                  const s = `${r}${n}`;
                  const taken = booked.has(s);
                  const on = sel.includes(s);
                  return (
                    <button key={s} disabled={taken} onClick={() => toggle(s)} aria-pressed={on} aria-label={`Seat ${s}${taken ? ', booked' : ladies.has(s) ? ', reserved for women' : ''}`}
                      className={cx('flex h-11 w-11 items-center justify-center rounded-t-xl rounded-b-md text-[11px] font-bold transition', taken ? 'cursor-not-allowed bg-mist text-line-strong' : on ? 'bg-brand-700 text-white' : ladies.has(s) ? 'bg-rhodo-50 text-rhodo-700 ring-1 ring-rhodo-100 hover:bg-rhodo-100' : 'bg-white ring-1 ring-line-strong hover:ring-brand-500')}>
                      {s}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap gap-3 text-[11px] font-semibold text-ink-soft">
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded ring-1 ring-line-strong" />Available</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-brand-700" />Selected</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-mist" />Booked</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-rhodo-100" />Women</span>
          </div>
        </div>
        <div className="space-y-5">
          <div className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
            <p className="font-bold">Boarding point</p>
            <Select className="mt-2" value={board} onChange={(e) => setBoard(e.target.value)}>{['Gongabu Bus Park · 06:30', 'Kalanki · 06:50', 'Naubise · 07:30'].map((b) => <option key={b}>{b}</option>)}</Select>
            <p className="mt-4 font-bold">Dropping point</p>
            <Select className="mt-2"><option>Tourist Bus Park, Pokhara · 13:30</option><option>Prithvi Chowk · 13:15</option></Select>
          </div>
          <div className="rounded-3xl bg-ink p-6 text-white">
            <p className="text-sm text-white/60">Seats</p>
            <p className="mt-1 min-h-8 text-2xl font-bold">{sel.length ? sel.join(', ') : 'Tap seats on the map'}</p>
            <div className="mt-4 flex items-end justify-between border-t border-white/10 pt-4">
              <div><p className="text-sm text-white/60">{sel.length} × {npr(trip.fare)}</p><p className="text-2xl font-bold tabular">{npr(sel.length * trip.fare)}</p></div>
              <Button variant="primary" size="lg" disabled={!sel.length} onClick={() => { setCart({ product: 'Bus ticket', title: `Kathmandu → ${trip.to}`, sub: `${trip.operator} · seats ${sel.join(', ')}`, date: fmtDay(sp.get('date') ?? today()), base: trip.fare * sel.length, taxes: 50 * sel.length, pax: sel.length, motif: 'road', lines: [['Boarding', board], ['Seats', sel.join(', ')]] }); nav(C('/checkout')); }}>Continue</Button>
            </div>
          </div>
        </div>
      </div>
    </Container>
  );
}

/* ================================================================== hotels */

export function Hotels() {
  const [sp] = useSearchParams();
  const [city, setCity] = useState(sp.get('city') ?? 'All');
  const [stars, setStars] = useState(0);
  const [free, setFree] = useState(false);
  const [view, setView] = useState<'list' | 'map'>('list');
  const list = HOTELS.filter((h) => (city === 'All' || h.city === city) && h.stars >= stars && (!free || h.freeCancel));
  return (
    <Container>
      <PageTitle eyebrow="Hotels & stays" title="Places to stay" sub="Hand-picked lodges, heritage houses and resorts. Prices per night, taxes included.">
        <Segmented value={view} onChange={setView} items={[{ value: 'list', label: 'List' }, { value: 'map', label: 'Map' }]} />
      </PageTitle>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {['All', 'Kathmandu', 'Pokhara', 'Chitwan', 'Lalitpur', 'Bhaktapur'].map((c) => <button key={c} onClick={() => setCity(c)} className={cx('rounded-full px-3.5 py-1.5 text-sm font-semibold ring-1', city === c ? 'bg-ink text-white ring-ink' : 'bg-white ring-sand-strong hover:ring-ink-faint')}>{c}</button>)}
        <span className="mx-2 hidden h-6 w-px bg-sand-strong sm:block" />
        <Select value={String(stars)} onChange={(e) => setStars(Number(e.target.value))} className="h-9 w-36 rounded-full text-sm" aria-label="Minimum stars"><option value="0">Any stars</option><option value="3">3★ and up</option><option value="4">4★ and up</option></Select>
        <Checkbox checked={free} onChange={setFree} label="Free cancellation" className="ml-2" />
      </div>
      {view === 'map' ? (
        <div className="relative h-[520px] overflow-hidden rounded-3xl bg-[#E8EFE6] ring-1 ring-sand-strong">
          <svg viewBox="0 0 800 500" className="absolute inset-0 h-full w-full" aria-hidden><path d="M0 300 Q200 220 400 280 T800 240" stroke="#C6D6C2" strokeWidth="40" fill="none" /><path d="M100 0 L260 500 M520 0 L600 500" stroke="#fff" strokeWidth="6" /><ellipse cx="560" cy="200" rx="110" ry="60" fill="#B4DDF1" /></svg>
          {list.map((h, i) => (
            <Link key={h.id} to={C(`/hotels/${h.id}`)} className="absolute -translate-x-1/2 rounded-full bg-white px-3 py-1.5 text-sm font-bold shadow-lg ring-1 ring-line hover:bg-ink hover:text-white" style={{ left: `${15 + ((i * 23) % 70)}%`, top: `${20 + ((i * 37) % 60)}%` }}>{npr(h.price)}</Link>
          ))}
          <span className="absolute bottom-4 left-4"><DemoBadge>Illustrative map</DemoBadge></span>
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((h) => (
            <Link key={h.id} to={C(`/hotels/${h.id}`)} className="group">
              <div className="relative h-56 overflow-hidden rounded-3xl"><Scene motif={h.motif} className="h-full w-full transition duration-500 group-hover:scale-105" />{h.freeCancel && <span className="absolute left-3 top-3 rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold text-leaf-700">Free cancellation</span>}</div>
              <div className="mt-3 flex items-start justify-between gap-3">
                <div><p className="font-bold leading-snug">{h.name}</p><p className="text-sm text-ink-faint">{h.area}, {h.city} · {'★'.repeat(h.stars)}</p></div>
                <span className="rounded-lg bg-brand-700 px-2 py-1 text-sm font-bold text-white">{h.rating}</span>
              </div>
              <p className="mt-1 text-sm"><b className="text-base">{npr(h.price)}</b> <span className="text-ink-faint">/ night · {h.reviews} reviews</span></p>
            </Link>
          ))}
          {list.length === 0 && <Notice tone="info" title="No stays match" className="sm:col-span-3">Try another city or remove the star filter.</Notice>}
        </div>
      )}
    </Container>
  );
}

export function HotelDetail() {
  const { id } = useParams();
  const h = HOTELS.find((x) => x.id === id) ?? HOTELS[0];
  const nav = useNavigate();
  const { setCart } = useJourney();
  const [cin, setCin] = useState(addDays(today(), 9));
  const [cout, setCout] = useState(addDays(today(), 11));
  const nights = Math.max(1, Math.round((new Date(cout).getTime() - new Date(cin).getTime()) / 864e5));
  const rooms = [{ n: 'Deluxe room', d: 'King bed · 28 m² · garden view', p: h.price }, { n: 'Premier lake view', d: 'King bed · 34 m² · balcony', p: Math.round(h.price * 1.35) }, { n: 'Family suite', d: '2 rooms · sleeps 4', p: Math.round(h.price * 1.8) }];
  return (
    <Container className="py-8">
      <Link to={C('/hotels')} className="text-sm font-bold text-brand-700 hover:underline">← All stays</Link>
      <div className="mt-4 grid h-[340px] gap-3 sm:grid-cols-[2fr_1fr]">
        <Scene motif={h.motif} className="h-full w-full rounded-3xl" />
        <div className="hidden grid-rows-2 gap-3 sm:grid"><Scene motif="hills" className="h-full w-full rounded-3xl" /><Scene motif="peaks" className="h-full w-full rounded-3xl" /></div>
      </div>
      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_360px]">
        <div>
          <p className="text-sm text-ink-faint">{'★'.repeat(h.stars)} · {h.area}, {h.city}</p>
          <h1 className="mt-1 font-display text-4xl font-semibold">{h.name}</h1>
          <p className="mt-2 flex items-center gap-2 text-sm"><span className="rounded-lg bg-brand-700 px-2 py-0.5 font-bold text-white">{h.rating}</span><b>Exceptional</b><span className="text-ink-faint">· {h.reviews} verified reviews</span></p>
          <div className="mt-6 flex flex-wrap gap-2">{[...h.perks, 'Wi-Fi', 'Airport pickup'].map((p) => <span key={p} className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-sand-strong">{p === 'Wi-Fi' ? <Wifi className="h-4 w-4 text-brand-600" /> : p === 'Breakfast' ? <Coffee className="h-4 w-4 text-brand-600" /> : p === 'Pool' ? <Waves className="h-4 w-4 text-brand-600" /> : <Check className="h-4 w-4 text-brand-600" />}{p}</span>)}</div>
          <p className="mt-6 max-w-2xl leading-relaxed text-ink-soft">A quiet base a short walk from the water, with rooftop breakfasts facing the Annapurna range. Staff arrange boating, paragliding pick-ups and early taxis for sunrise at Sarangkot.</p>
          <h2 className="mt-10 font-display text-2xl font-semibold">Choose a room</h2>
          <div className="mt-4 space-y-3">
            {rooms.map((r) => (
              <div key={r.n} className="flex flex-wrap items-center gap-4 rounded-2xl bg-white p-5 ring-1 ring-sand-strong">
                <div className="flex-1"><p className="font-bold">{r.n}</p><p className="text-sm text-ink-faint">{r.d}</p><p className="mt-1 text-xs font-semibold text-leaf-600">{h.freeCancel ? 'Free cancellation until 48 h before' : 'Non-refundable · lowest price'}</p></div>
                <div className="text-right"><p className="text-lg font-bold tabular">{npr(r.p * nights)}</p><p className="text-xs text-ink-faint">{nights} night{nights > 1 ? 's' : ''}</p></div>
                <Button variant="primary" onClick={() => { setCart({ product: 'Hotel', title: h.name, sub: `${r.n} · ${nights} night${nights > 1 ? 's' : ''}`, date: `${fmtDay(cin)} – ${fmtDay(cout)}`, base: Math.round(r.p * nights * 0.87), taxes: Math.round(r.p * nights * 0.13), pax: 1, motif: h.motif }); nav(C('/checkout')); }}>Reserve</Button>
              </div>
            ))}
          </div>
        </div>
        <aside className="h-fit rounded-3xl bg-white p-6 ring-1 ring-sand-strong lg:sticky lg:top-32">
          <p className="text-sm text-ink-faint">From</p>
          <p className="text-3xl font-bold tabular">{npr(h.price)} <span className="text-base font-normal text-ink-faint">/ night</span></p>
          <div className="mt-5 grid grid-cols-2 gap-2 rounded-2xl p-1 ring-1 ring-sand-strong">
            <div className="p-2"><DatePicker label="Check-in" value={cin} onChange={setCin} /></div>
            <div className="border-l border-sand-strong p-2"><DatePicker label="Check-out" value={cout} onChange={setCout} min={cin} /></div>
          </div>
          <p className="mt-4 flex items-center gap-2 text-sm text-ink-soft"><Users className="h-4 w-4" />2 adults · 1 room</p>
          <DemoBadge className="mt-5" />
        </aside>
      </div>
    </Container>
  );
}

/* ================================================================== tours */

export function Tours() {
  const [level, setLevel] = useState('All');
  const list = TOURS.filter((t) => level === 'All' || t.level === level);
  return (
    <Container>
      <PageTitle eyebrow="Tours & activities" title="Experiences with local guides" sub="Licensed operators, small groups, and prices that include permits.">
        <Segmented value={level} onChange={setLevel} items={['All', 'Easy', 'Moderate', 'Challenging'].map((v) => ({ value: v, label: v }))} />
      </PageTitle>
      <div className="grid gap-6 md:grid-cols-2">
        {list.map((t) => (
          <Link key={t.slug} to={C(`/tours/${t.slug}`)} className="group grid overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong transition hover:shadow-[var(--shadow-lift)] sm:grid-cols-[200px_1fr]">
            <Scene motif={t.motif} className="h-44 w-full sm:h-full" />
            <div className="p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-brand-600">{t.region} · {t.days === 1 ? 'Day trip' : `${t.days} days`}</p>
              <p className="mt-1 font-display text-xl font-semibold">{t.title}</p>
              <p className="mt-2 text-sm text-ink-soft">{t.blurb}</p>
              <div className="mt-4 flex items-center justify-between"><Badge tone={t.level === 'Challenging' ? 'danger' : t.level === 'Moderate' ? 'warning' : 'success'}>{t.level}</Badge><span className="font-bold">{npr(t.price)} <span className="text-xs font-normal text-ink-faint">pp</span></span></div>
            </div>
          </Link>
        ))}
      </div>
    </Container>
  );
}

export function TourDetail() {
  const { slug } = useParams();
  const t = TOURS.find((x) => x.slug === slug) ?? TOURS[0];
  const nav = useNavigate();
  const { setCart } = useJourney();
  const [date, setDate] = useState(addDays(today(), 14));
  const [people, setPeople] = useState(2);
  const days = Array.from({ length: Math.min(t.days, 6) }, (_, i) => [`Day ${i + 1}`, ['Arrive and meet your guide; briefing and gear check.', 'Drive to the trailhead and walk through terraced villages.', 'Climb through rhododendron forest to the ridge.', 'Summit viewpoint at dawn, then descend for lunch.', 'Rest day: village walk and cooking class.', 'Return to the city; farewell dinner.'][i]] as const);
  return (
    <>
      <div className="relative h-[46vh] min-h-80 overflow-hidden"><Scene motif={t.motif} className="h-full w-full" /><div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
        <Container className="absolute inset-x-0 bottom-0 pb-8 text-white"><p className="text-sm font-semibold text-white/80">{t.region} · {t.level} · ★ {t.rating}</p><h1 className="mt-1 max-w-3xl font-display text-4xl font-semibold sm:text-5xl">{t.title}</h1></Container>
      </div>
      <Container className="py-10">
        <div className="grid gap-10 lg:grid-cols-[1fr_360px]">
          <div>
            <p className="max-w-2xl text-lg leading-relaxed text-ink-soft">{t.blurb}</p>
            <h2 className="mt-10 font-display text-2xl font-semibold">Itinerary</h2>
            <ol className="relative mt-5 space-y-6 border-l-2 border-sand-strong pl-6">
              {days.map(([d, txt]) => <li key={d} className="relative"><span className="absolute -left-[33px] top-0.5 h-4 w-4 rounded-full border-4 border-paper bg-brand-600" /><p className="font-bold">{d}</p><p className="text-sm text-ink-soft">{txt}</p></li>)}
            </ol>
            <h2 className="mt-10 font-display text-2xl font-semibold">Included</h2>
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">{['Licensed English-speaking guide', 'Permits & conservation fees', 'Lodge accommodation', 'All transfers', 'Breakfast & dinner', 'Emergency evacuation plan'].map((x) => <li key={x} className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-4 w-4 text-leaf-600" />{x}</li>)}</ul>
          </div>
          <aside className="h-fit rounded-3xl bg-white p-6 ring-1 ring-sand-strong lg:sticky lg:top-32">
            <p className="text-3xl font-bold tabular">{npr(t.price)} <span className="text-base font-normal text-ink-faint">per person</span></p>
            <div className="mt-5 space-y-3">
              <DatePicker compact label="Start date" value={date} onChange={setDate} />
              <Select value={String(people)} onChange={(e) => setPeople(Number(e.target.value))} aria-label="People">{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} {n > 1 ? 'people' : 'person'}</option>)}</Select>
            </div>
            <div className="mt-5 flex justify-between border-t border-sand-strong pt-4"><span className="text-ink-soft">Total</span><b className="text-xl tabular">{npr(t.price * people)}</b></div>
            <Button variant="primary" size="lg" className="mt-4 w-full" onClick={() => { setCart({ product: 'Tour', title: t.title, sub: `${people} ${people > 1 ? 'people' : 'person'} · ${t.days} days`, date: fmtDay(date), base: Math.round(t.price * people * 0.9), taxes: Math.round(t.price * people * 0.1), pax: people, motif: t.motif }); nav(C('/checkout')); }}>Book this experience</Button>
            <p className="mt-3 text-center text-xs text-ink-faint">Free cancellation up to 7 days before</p>
          </aside>
        </div>
      </Container>
    </>
  );
}

/* ================================================================== eSIM */

export function Esim() {
  const [sp] = useSearchParams();
  const [country, setCountry] = useState(sp.get('country') ?? 'All');
  const [buy, setBuy] = useState<(typeof ESIMS)[number] | null>(null);
  const [step, setStep] = useState<'check' | 'pay' | 'qr'>('check');
  const toast = useToast();
  const list = ESIMS.filter((e) => country === 'All' || e.country === country);
  return (
    <Container>
      <PageTitle eyebrow="Travel eSIM" title="Data that works when you land" sub="Install before you fly. Activates on arrival on a local network. Your phone must be unlocked and eSIM-capable." />
      <div className="mb-6 flex flex-wrap gap-2">{['All', ...new Set(ESIMS.map((e) => e.country))].map((c) => <button key={c} onClick={() => setCountry(c)} className={cx('rounded-full px-3.5 py-1.5 text-sm font-semibold ring-1', country === c ? 'bg-ink text-white ring-ink' : 'bg-white ring-sand-strong')}>{ESIMS.find((e) => e.country === c)?.flag} {c}</button>)}</div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((e) => (
          <div key={e.id} className="flex flex-col rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
            <div className="flex items-center justify-between"><span className="text-3xl">{e.flag}</span>{e.fiveG && <Badge tone="info">5G</Badge>}</div>
            <p className="mt-3 font-bold">{e.country}</p>
            <p className="mt-4 font-display text-4xl font-semibold">{e.data}</p>
            <p className="text-sm text-ink-faint">valid {e.days} days</p>
            <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-soft"><Signal className="h-3.5 w-3.5" />{e.network}</p>
            <div className="mt-5 flex items-center justify-between border-t border-sand-strong pt-4"><b className="text-lg tabular">{npr(e.price)}</b><Button variant="primary" onClick={() => { setBuy(e); setStep('check'); }}>Buy</Button></div>
          </div>
        ))}
      </div>
      <Modal open={!!buy} onClose={() => setBuy(null)} title={buy ? `${buy.country} · ${buy.data}` : ''} description={step === 'qr' ? 'Scan with your phone camera: Settings → Mobile data → Add eSIM.' : undefined} size="sm"
        footer={step === 'check' ? <Button variant="brand" onClick={() => setStep('pay')}>My phone supports eSIM</Button> : step === 'pay' ? <Button variant="primary" onClick={() => { setStep('qr'); toast({ tone: 'success', title: 'eSIM issued (simulated)' }); }}>Pay {buy && npr(buy.price)} with Khalti</Button> : <Button onClick={() => setBuy(null)}>Done</Button>}>
        {step === 'check' && <ul className="space-y-2 text-sm">{['iPhone XS or newer, Pixel 3 or newer, Galaxy S20 or newer', 'Phone is carrier-unlocked', 'You have Wi-Fi to install the profile'].map((x) => <li key={x} className="flex gap-2"><Smartphone className="h-4 w-4 shrink-0 text-brand-600" />{x}</li>)}</ul>}
        {step === 'pay' && <Notice tone="info">Delivered instantly by email and in your account under Trips.</Notice>}
        {step === 'qr' && (
          <div className="text-center">
            <div className="mx-auto grid h-40 w-40 grid-cols-11 gap-px rounded-xl p-2 ring-1 ring-line">{Array.from({ length: 121 }, (_, i) => <span key={i} className={(i * 7 + (i % 5)) % 3 ? 'bg-ink' : 'bg-white'} />)}</div>
            <button className="mx-auto mt-3 flex items-center gap-1.5 text-sm font-semibold text-brand-700"><Copy className="h-4 w-4" />Copy manual activation code</button>
            <DemoBadge className="mt-3">Specimen QR</DemoBadge>
          </div>
        )}
      </Modal>
    </Container>
  );
}

/* ================================================================== rentals / insurance / rides */

export function Rentals() {
  const nav = useNavigate();
  const { setCart } = useJourney();
  const [days, setDays] = useState(3);
  return (
    <Container>
      <PageTitle eyebrow="Vehicle rentals" title="Cars, vans and bikes" sub="Drivers know mountain roads; self-drive includes comprehensive insurance.">
        <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="w-40" aria-label="Rental days">{[1, 2, 3, 5, 7].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}</Select>
      </PageTitle>
      <div className="grid gap-5 md:grid-cols-2">
        {RENTALS.map((r) => (
          <div key={r.id} className="grid overflow-hidden rounded-3xl bg-white ring-1 ring-sand-strong sm:grid-cols-[180px_1fr]">
            <Scene motif={r.motif} className="h-40 w-full sm:h-full" />
            <div className="p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">{r.kind}</p>
              <p className="mt-1 text-lg font-bold">{r.name}</p>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-soft"><Users className="h-4 w-4" />{r.seats} seats</p>
              <div className="mt-2 flex flex-wrap gap-1">{r.features.map((f) => <span key={f} className="rounded-md bg-mist px-1.5 py-0.5 text-[11px] font-semibold">{f}</span>)}</div>
              <div className="mt-4 flex items-center justify-between"><span><b className="text-lg tabular">{npr(r.price * days)}</b> <span className="text-xs text-ink-faint">{days} days</span></span>
                <Button variant="primary" onClick={() => { setCart({ product: 'Vehicle rental', title: r.name, sub: `${r.kind} · ${days} days`, date: fmtDay(addDays(today(), 5)), base: Math.round(r.price * days * 0.87), taxes: Math.round(r.price * days * 0.13), pax: 1, motif: r.motif }); nav(C('/checkout')); }}>Reserve</Button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </Container>
  );
}

export function Insurance() {
  return (
    <Container>
      <PageTitle eyebrow="Travel insurance" title="Cover for the trip you're actually taking" sub="Add it at checkout to any booking, or buy it on its own for a trek." />
      <div className="grid gap-5 md:grid-cols-3">
        {INSURANCE.map((p) => (
          <div key={p.id} className={cx('rounded-3xl p-7 ring-1', p.best ? 'bg-brand-900 text-white ring-brand-900' : 'bg-white ring-sand-strong')}>
            <Shield className={cx('h-7 w-7', p.best ? 'text-marigold-300' : 'text-brand-600')} />
            <p className="mt-4 font-display text-2xl font-semibold">{p.name}</p>
            <p className={cx('mt-1 text-sm', p.best ? 'text-white/70' : 'text-ink-soft')}>{p.cover}</p>
            <p className="mt-5 text-3xl font-bold tabular">{npr(p.price)}<span className="text-sm font-normal opacity-60"> / traveller</span></p>
            <ul className="mt-5 space-y-2 text-sm">{p.perks.map((x) => <li key={x} className="flex gap-2"><Check className="h-4 w-4 shrink-0" />{x}</li>)}</ul>
            <Button variant={p.best ? 'primary' : 'outline'} className="mt-6 w-full">Get a quote</Button>
          </div>
        ))}
      </div>
    </Container>
  );
}

export function Rides() {
  const [kind, setKind] = useState('Airport transfer');
  return (
    <Container>
      <PageTitle eyebrow="Rides · concept" title="Airport and city transfers" sub="Exploration only. Ride-sharing isn't part of the YatraHyve platform today; this screen shows how it could sit beside rentals if a partner is added." />
      <Notice tone="warning" title="Not a supported product" className="mb-6">No ride supplier is integrated in Steps 1–7. Shown so the information architecture can be reviewed; it would need its own supplier, pricing and operations work.</Notice>
      <div className="grid gap-6 lg:grid-cols-[400px_1fr]">
        <div className="rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
          <Segmented value={kind} onChange={setKind} items={['Airport transfer', 'City ride'].map((v) => ({ value: v, label: v }))} />
          <div className="mt-5 space-y-3">
            <div className="flex items-center gap-3 rounded-2xl bg-mist p-3"><Plane className="h-4 w-4 text-brand-600" /><span className="text-sm font-semibold">Tribhuvan International, Arrivals</span></div>
            <div className="flex items-center gap-3 rounded-2xl bg-mist p-3"><MapPin className="h-4 w-4 text-rhodo-500" /><span className="text-sm font-semibold">Thamel Courtyard House</span></div>
          </div>
          <div className="mt-5 space-y-2">
            {[['Saloon', 'Up to 3 · 2 bags', 1200, Car], ['SUV', 'Up to 5 · 4 bags', 1900, Car], ['Van', 'Up to 10', 2800, Bus]].map(([n, d, p, I]) => {
              const Icon = I as typeof Car;
              return <label key={n as string} className="flex items-center gap-3 rounded-2xl p-3 ring-1 ring-sand-strong"><input type="radio" name="ride" defaultChecked={n === 'Saloon'} className="accent-brand-600" /><Icon className="h-5 w-5 text-ink-soft" /><span className="flex-1"><b className="block text-sm">{n as string}</b><span className="text-xs text-ink-faint">{d as string}</span></span><b className="tabular">{npr(p as number)}</b></label>;
            })}
          </div>
          <Button variant="primary" className="mt-5 w-full" disabled>Book ride · concept</Button>
        </div>
        <div className="relative min-h-80 overflow-hidden rounded-3xl bg-[#E9EEF2] ring-1 ring-sand-strong">
          <svg viewBox="0 0 600 400" className="absolute inset-0 h-full w-full" aria-hidden><path d="M60 330 C160 300 200 180 300 170 S480 90 540 60" stroke="#138A85" strokeWidth="5" fill="none" strokeDasharray="10 8" /><circle cx="60" cy="330" r="10" fill="#138A85" /><circle cx="540" cy="60" r="10" fill="#D23B48" /><path d="M0 200 L600 260 M200 0 L260 400" stroke="#fff" strokeWidth="10" /></svg>
          <div className="absolute bottom-4 left-4 rounded-2xl bg-white p-4 shadow-lg"><p className="flex items-center gap-2 text-sm font-bold"><Clock className="h-4 w-4" />About 25 min · 7.2 km</p></div>
          <span className="absolute right-4 top-4"><DemoBadge>Concept</DemoBadge></span>
        </div>
      </div>
    </Container>
  );
}

/* ================================================================== offers & destinations */

export function Offers() {
  const toast = useToast();
  const offers = [
    { code: 'DASHAIN12', t: 'Dashain domestic fares', d: '12% off base fare on any Buddha Air route. Book by Friday, travel by 30 days.', tag: 'Flights', Icon: Plane, ends: '3 days left' },
    { code: 'JUNGLE2K', t: 'Bus + stay in Chitwan', d: 'NPR 2,000 off when you add 2+ nights to a Chitwan bus ticket.', tag: 'Bundle', Icon: Bus, ends: 'Ends 30 Dec' },
    { code: 'HELLO20', t: 'Your first eSIM', d: '20% off any plan on your first eSIM purchase.', tag: 'eSIM', Icon: Smartphone, ends: 'Ongoing' },
    { code: 'TREK500', t: 'Trekker Plus insurance', d: 'NPR 500 off helicopter-rescue cover with any trek booking.', tag: 'Insurance', Icon: Shield, ends: 'Ongoing' },
    { code: 'HERITAGE', t: 'Valley heritage day', d: 'Kids go free on the Kathmandu Valley Heritage Day tour.', tag: 'Tours', Icon: Mountain, ends: 'Weekends' },
  ];
  return (
    <Container>
      <PageTitle eyebrow="Offers" title="Deals worth packing for" sub="Codes apply at checkout. Terms are shown before you pay. All offers here are demo content." />
      <div className="grid gap-4 md:grid-cols-2">
        {offers.map((o) => (
          <div key={o.code} className="flex gap-5 rounded-3xl bg-white p-6 ring-1 ring-sand-strong">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-rhodo-50 text-rhodo-600"><o.Icon className="h-6 w-6" /></span>
            <div className="flex-1">
              <div className="flex items-center gap-2"><Badge tone="danger">{o.tag}</Badge><span className="text-xs text-ink-faint">{o.ends}</span></div>
              <p className="mt-2 text-lg font-bold">{o.t}</p>
              <p className="mt-1 text-sm text-ink-soft">{o.d}</p>
              <button onClick={() => toast({ tone: 'success', title: `Copied ${o.code}` })} className="mt-4 flex items-center gap-2 rounded-xl border border-dashed border-ink-faint px-3 py-1.5 font-mono text-sm font-semibold hover:bg-mist"><Copy className="h-3.5 w-3.5" />{o.code}</button>
            </div>
          </div>
        ))}
      </div>
    </Container>
  );
}

export function Destination() {
  const { slug } = useParams();
  const d = DESTINATIONS.find((x) => x.slug === slug) ?? DESTINATIONS[0];
  const d3 = addDays(today(), 3);
  return (
    <>
      <div className="relative h-[52vh] min-h-96 overflow-hidden"><Scene motif={d.motif} className="h-full w-full" /><div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
        <Container className="absolute inset-x-0 bottom-0 pb-10 text-white"><p className="text-sm font-semibold uppercase tracking-[0.16em] text-white/75">Destination guide</p><h1 className="mt-1 font-display text-5xl font-semibold sm:text-7xl">{d.name}</h1><p className="mt-2 text-lg text-white/85">{d.tag}</p></Container>
      </div>
      <Container className="py-12">
        <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
          <article className="max-w-2xl">
            <p className="font-display text-2xl leading-relaxed">Mornings start early here: the light hits the ridgeline before the town is awake, and by nine the lakeshore cafés are full of people comparing routes.</p>
            <h2 className="mt-10 font-display text-2xl font-semibold">Best time to go</h2>
            <div className="mt-4 grid grid-cols-6 gap-1 sm:grid-cols-12">{['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'].map((m, i) => <div key={i} className="text-center"><div className={cx('h-10 rounded-lg', [2, 3, 9, 10].includes(i) ? 'bg-brand-600' : [1, 4, 8, 11].includes(i) ? 'bg-brand-300' : 'bg-sand-strong')} /><span className="text-xs text-ink-faint">{m}</span></div>)}</div>
            <h2 className="mt-10 font-display text-2xl font-semibold">Things to do</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">{TOURS.slice(0, 4).map((t) => <Link key={t.slug} to={C(`/tours/${t.slug}`)} className="flex gap-3 rounded-2xl bg-white p-3 ring-1 ring-sand-strong hover:shadow-[var(--shadow-lift)]"><Scene motif={t.motif} className="h-16 w-20 shrink-0 rounded-xl" /><span><b className="block text-sm leading-snug">{t.title}</b><span className="text-xs text-ink-faint">from {npr(t.price)}</span></span></Link>)}</div>
          </article>
          <aside className="h-fit space-y-3 lg:sticky lg:top-32">
            <Link to={C(`/flights?from=KTM&to=${d.code}&date=${d3}`)} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-sand-strong hover:bg-cloud"><Plane className="h-5 w-5 text-brand-600" /><span className="flex-1"><b className="block text-sm">Flights to {d.name}</b><span className="text-xs text-ink-faint">from {npr(d.from)}</span></span><ArrowRight className="h-4 w-4" /></Link>
            <Link to={C('/hotels')} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-sand-strong hover:bg-cloud"><Map className="h-5 w-5 text-brand-600" /><span className="flex-1"><b className="block text-sm">Where to stay</b><span className="text-xs text-ink-faint">6 hand-picked stays</span></span><ArrowRight className="h-4 w-4" /></Link>
            <Link to={C('/rides')} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-sand-strong hover:bg-cloud"><Compass className="h-5 w-5 text-brand-600" /><span className="flex-1"><b className="block text-sm">Getting around</b><span className="text-xs text-ink-faint">Rentals & transfers</span></span><ArrowRight className="h-4 w-4" /></Link>
            <Link to={C('/esim')} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-sand-strong hover:bg-cloud"><Armchair className="h-5 w-5 text-brand-600" /><span className="flex-1"><b className="block text-sm">Stay connected</b><span className="text-xs text-ink-faint">Nepal eSIM from {npr(1450)}</span></span><ArrowRight className="h-4 w-4" /></Link>
          </aside>
        </div>
      </Container>
    </>
  );
}
