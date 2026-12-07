import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Briefcase, ChevronDown, Clock, Luggage, Plane, RefreshCcw, SlidersHorizontal, Sunrise, Sun, Sunset, X } from 'lucide-react';
import { addDays, fmtDay, today } from '../../ds/DatePicker';
import { Badge, Button, Checkbox, cx, DemoBadge, Drawer, EmptyState, npr, Skeleton } from '../../ds/ui';
import { airportCity, fareCalendar, searchFlights, type Flight } from '../../data/customer';
import { C, Container, useJourney } from './CustomerApp';
import { SearchPanel } from './Home';

const dur = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
const WINDOWS = [
  { key: 'early', label: 'Before 9:00', Icon: Sunrise, test: (h: number) => h < 9 },
  { key: 'mid', label: '9:00–15:00', Icon: Sun, test: (h: number) => h >= 9 && h < 15 },
  { key: 'late', label: 'After 15:00', Icon: Sunset, test: (h: number) => h >= 15 },
];

function Monogram({ code }: { code: string }) {
  const bg = { U4: '#0B5D5B', H9: '#B8202E', QR: '#5C0632', FZ: '#1D5E85', '6E': '#2B2A8C', TG: '#4A2C6E', MH: '#0E3A73' }[code] ?? '#46525F';
  return <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold text-white" style={{ background: bg }}>{code}</span>;
}

function FlightCard({ f, pax, onSelect, cheapest }: { f: Flight; pax: number; onSelect: () => void; cheapest: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <article className={cx('overflow-hidden rounded-3xl bg-white ring-1 transition hover:shadow-[var(--shadow-lift)]', cheapest ? 'ring-2 ring-brand-500' : 'ring-sand-strong')}>
      {cheapest && <div className="bg-brand-600 px-5 py-1 text-[11px] font-bold uppercase tracking-wider text-white">Lowest fare today</div>}
      <div className="grid gap-4 p-5 sm:grid-cols-[1fr_auto] sm:items-center">
        <div className="flex items-center gap-4">
          <Monogram code={f.code} />
          <div className="grid flex-1 grid-cols-[auto_1fr_auto] items-center gap-3 sm:gap-5">
            <div><p className="text-xl font-bold tabular">{f.dep}</p><p className="text-xs font-semibold text-ink-faint">{f.from}</p></div>
            <div className="flex flex-col items-center">
              <span className="text-[11px] font-semibold text-ink-faint">{dur(f.mins)}</span>
              <span className="relative my-1 h-px w-full bg-line-strong"><Plane className="absolute -top-2 left-1/2 h-4 w-4 -translate-x-1/2 bg-white px-0.5 text-brand-600" /></span>
              <span className={cx('text-[11px] font-semibold', f.stops ? 'text-marigold-700' : 'text-leaf-600')}>{f.stops ? `1 stop · ${f.via}` : 'Non-stop'}</span>
            </div>
            <div className="text-right"><p className="text-xl font-bold tabular">{f.arr}</p><p className="text-xs font-semibold text-ink-faint">{f.to}</p></div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-sand-strong pt-4 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
          <div className="sm:text-right">
            <p className="text-2xl font-bold tabular">{npr(f.fare + f.tax)}</p>
            <p className="text-xs text-ink-faint">per adult, all taxes in{pax > 1 && <> · {npr((f.fare + f.tax) * pax)} total</>}</p>
          </div>
          <Button variant="primary" onClick={onSelect} className="sm:w-36">Select <ArrowRight className="h-4 w-4" /></Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-sand-strong bg-cloud px-5 py-2.5 text-xs">
        <span className="font-semibold text-ink-soft">{f.airline} · {f.flightNo}</span>
        <Badge tone={f.refundable ? 'success' : 'neutral'}>{f.refundable ? 'Refundable' : 'Non-refundable'}</Badge>
        {f.seats <= 3 && <Badge tone="danger">{f.seats} seat{f.seats > 1 ? 's' : ''} left</Badge>}
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="ml-auto flex items-center gap-1 font-bold text-brand-700">Fare details <ChevronDown className={cx('h-3.5 w-3.5 transition', open && 'rotate-180')} /></button>
      </div>
      {open && (
        <div className="grid animate-fade-in gap-4 border-t border-sand-strong px-5 py-4 text-sm sm:grid-cols-3">
          <div><p className="flex items-center gap-1.5 font-bold"><Luggage className="h-4 w-4 text-brand-600" />Baggage</p><p className="mt-1 text-ink-soft">{f.baggage}</p></div>
          <div><p className="flex items-center gap-1.5 font-bold"><RefreshCcw className="h-4 w-4 text-brand-600" />Changes & refunds</p><p className="mt-1 text-ink-soft">{f.refundable ? 'Refundable minus airline fee (NPR 1,000) and YatraHyve service fee.' : 'No refund after ticketing. Taxes may be refundable.'}</p></div>
          <div><p className="flex items-center gap-1.5 font-bold"><Briefcase className="h-4 w-4 text-brand-600" />Price breakdown</p><p className="mt-1 tabular text-ink-soft">Base {npr(f.fare)} · Taxes & fuel {npr(f.tax)}</p><p className="text-xs text-ink-faint">{f.aircraft}</p></div>
        </div>
      )}
    </article>
  );
}

function Filters({ windows, setWindows, refundable, setRefundable, maxPrice, setMaxPrice, ceiling, airlines, chosen, setChosen, nonstop, setNonstop, intl }: {
  windows: Set<string>; setWindows: (s: Set<string>) => void; refundable: boolean; setRefundable: (b: boolean) => void; maxPrice: number; setMaxPrice: (n: number) => void; ceiling: number;
  airlines: string[]; chosen: Set<string>; setChosen: (s: Set<string>) => void; nonstop: boolean; setNonstop: (b: boolean) => void; intl: boolean;
}) {
  const toggle = (s: Set<string>, k: string, set: (s: Set<string>) => void) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); set(n); };
  return (
    <div className="space-y-7">
      <section>
        <p className="text-sm font-bold">Departure time</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {WINDOWS.map((w) => (
            <button key={w.key} onClick={() => toggle(windows, w.key, setWindows)} aria-pressed={windows.has(w.key)} className={cx('flex flex-col items-center gap-1 rounded-xl px-2 py-2.5 text-[11px] font-semibold ring-1 transition', windows.has(w.key) ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white ring-sand-strong hover:ring-brand-300')}>
              <w.Icon className="h-4 w-4" />{w.label}
            </button>
          ))}
        </div>
      </section>
      <section>
        <div className="flex items-center justify-between text-sm"><p className="font-bold">Max price</p><span className="font-semibold tabular text-brand-700">{npr(maxPrice)}</span></div>
        <input type="range" min={Math.round(ceiling * 0.4)} max={ceiling} step={100} value={maxPrice} onChange={(e) => setMaxPrice(Number(e.target.value))} className="mt-3 w-full accent-brand-600" aria-label="Maximum price" />
      </section>
      <section className="space-y-2.5">
        <p className="text-sm font-bold">Fare</p>
        <Checkbox checked={refundable} onChange={setRefundable} label="Refundable fares only" />
        {intl && <Checkbox checked={nonstop} onChange={setNonstop} label="Non-stop only" />}
      </section>
      {airlines.length > 1 && (
        <section className="space-y-2.5">
          <p className="text-sm font-bold">Airlines</p>
          {airlines.map((a) => <Checkbox key={a} checked={chosen.size === 0 || chosen.has(a)} onChange={() => toggle(chosen.size === 0 ? new Set(airlines) : chosen, a, setChosen)} label={a} className="flex" />)}
        </section>
      )}
      <p className="rounded-2xl bg-sand p-3 text-xs leading-relaxed text-ink-soft">Fares come straight from the airline and are re-checked before we hold your seat. <DemoBadge className="mt-1.5" /></p>
    </div>
  );
}

export function FlightResults() {
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const { setCart } = useJourney();
  const intl = sp.get('intl') === '1';
  const from = sp.get('from') ?? 'KTM';
  const to = sp.get('to') ?? (intl ? 'DXB' : 'PKR');
  const date = sp.get('date') ?? addDays(today(), 3);
  const ret = sp.get('ret');
  const pax = Number(sp.get('ad') ?? 2) + Number(sp.get('ch') ?? 0);
  const [leg, setLeg] = useState<Flight | null>(null);
  const legDate = leg && ret ? ret : date;
  const [lf, lt] = leg ? [to, from] : [from, to];
  const flights = useMemo(() => searchFlights(lf, lt, legDate, intl), [lf, lt, legDate, intl]);
  const ceiling = Math.max(...flights.map((f) => f.fare + f.tax));

  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [sort, setSort] = useState<'price' | 'time' | 'dur'>('price');
  const [windows, setWindows] = useState<Set<string>>(new Set());
  const [refundable, setRefundable] = useState(false);
  const [nonstop, setNonstop] = useState(false);
  const [maxPrice, setMaxPrice] = useState(ceiling);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  useEffect(() => { setLoading(true); setMaxPrice(ceiling); const t = setTimeout(() => setLoading(false), 650); return () => clearTimeout(t); }, [lf, lt, legDate, ceiling]);

  const airlines = [...new Set(flights.map((f) => f.airline))];
  const shown = flights
    .filter((f) => windows.size === 0 || WINDOWS.some((w) => windows.has(w.key) && w.test(Number(f.dep.slice(0, 2)))))
    .filter((f) => !refundable || f.refundable)
    .filter((f) => !nonstop || f.stops === 0)
    .filter((f) => f.fare + f.tax <= maxPrice)
    .filter((f) => chosen.size === 0 || chosen.has(f.airline))
    .sort((a, b) => (sort === 'price' ? a.fare + a.tax - (b.fare + b.tax) : sort === 'time' ? a.dep.localeCompare(b.dep) : a.mins - b.mins));
  const minFare = Math.min(...flights.map((f) => f.fare + f.tax));
  const filtersOn = windows.size + (refundable ? 1 : 0) + (nonstop ? 1 : 0) + (chosen.size ? 1 : 0) + (maxPrice < ceiling ? 1 : 0);
  const reset = () => { setWindows(new Set()); setRefundable(false); setNonstop(false); setChosen(new Set()); setMaxPrice(ceiling); };

  const select = (f: Flight) => {
    if (ret && !leg) { setLeg(f); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const legs = leg ? [leg, f] : [f];
    const base = legs.reduce((a, l) => a + l.fare, 0) * pax;
    const taxes = legs.reduce((a, l) => a + l.tax, 0) * pax;
    setCart({
      product: intl ? 'International flight' : 'Domestic flight', title: `${airportCity(from)} ${ret ? '⇄' : '→'} ${airportCity(to)}`,
      sub: legs.map((l) => `${l.flightNo} · ${l.dep}–${l.arr}`).join('  ·  '), date: fmtDay(date) + (ret ? ` – ${fmtDay(ret)}` : ''), base, taxes, pax, motif: intl ? 'city' : 'lake',
      lines: legs.map((l, i) => [i ? 'Return' : 'Outbound', `${l.airline} ${l.flightNo}, ${l.from} ${l.dep} → ${l.to} ${l.arr}`]),
    });
    nav(C('/checkout'));
  };

  const filterProps = { windows, setWindows, refundable, setRefundable, maxPrice, setMaxPrice, ceiling, airlines, chosen, setChosen, nonstop, setNonstop, intl };
  return (
    <>
      <div className="border-b border-sand-strong bg-white">
        <Container className="py-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-lg font-bold">{airportCity(from)} <ArrowRight className="h-4 w-4 text-ink-faint" /> {airportCity(to)} {intl && <Badge tone="info">International</Badge>}</p>
              <p className="text-sm text-ink-faint">{fmtDay(date)}{ret && ` – ${fmtDay(ret)}`} · {pax} traveller{pax > 1 ? 's' : ''} · Economy</p>
            </div>
            <Button size="sm" onClick={() => setEdit((e) => !e)} aria-expanded={edit}>{edit ? <><X className="h-4 w-4" />Close</> : 'Modify search'}</Button>
          </div>
          {edit && <div className="mt-4 animate-fade-in"><SearchPanel initial={intl ? 'intl' : 'flights'} /></div>}
        </Container>
      </div>

      {/* date strip */}
      {!leg && (
        <div className="border-b border-sand-strong bg-paper">
          <Container>
            <div className="-mx-1 flex gap-1 overflow-x-auto py-2 scrollbar-none">
              {Array.from({ length: 9 }, (_, i) => addDays(date, i - 3)).filter((d) => d >= today()).map((d) => {
                const p = fareCalendar(d) + (intl ? 22000 : 0);
                return (
                  <button key={d} onClick={() => { const n = new URLSearchParams(sp); n.set('date', d); setSp(n); }} aria-current={d === date ? 'date' : undefined}
                    className={cx('min-w-[96px] rounded-2xl px-3 py-2 text-center transition', d === date ? 'bg-ink text-white' : 'hover:bg-sand')}>
                    <span className="block text-xs font-semibold opacity-75">{fmtDay(d)}</span>
                    <span className={cx('block text-sm font-bold tabular', d !== date && p < (intl ? 26500 : 4600) && 'text-leaf-600')}>{npr(p)}</span>
                  </button>
                );
              })}
            </div>
          </Container>
        </div>
      )}

      <Container className="py-8">
        {ret && (
          <ol className="mb-6 flex flex-wrap items-center gap-3 text-sm">
            <li className={cx('flex items-center gap-2 rounded-full px-3 py-1.5 font-semibold', !leg ? 'bg-ink text-white' : 'bg-leaf-50 text-leaf-700')}>1 · Outbound {leg && `· ${leg.flightNo} ✓`}</li>
            <li className={cx('rounded-full px-3 py-1.5 font-semibold', leg ? 'bg-ink text-white' : 'bg-sand text-ink-faint')}>2 · Return {ret && fmtDay(ret)}</li>
            {leg && <button onClick={() => setLeg(null)} className="font-bold text-brand-700 hover:underline">Change outbound</button>}
          </ol>
        )}
        <div className="grid gap-8 lg:grid-cols-[260px_1fr]">
          <aside className="hidden lg:block">
            <div className="sticky top-32">
              <div className="mb-4 flex items-center justify-between"><p className="font-display text-xl font-semibold">Filters</p>{filtersOn > 0 && <button onClick={reset} className="text-sm font-bold text-brand-700">Reset</button>}</div>
              <Filters {...filterProps} />
            </div>
          </aside>
          <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink-soft" aria-live="polite">{loading ? 'Checking live fares…' : <><b className="text-ink">{shown.length}</b> of {flights.length} flights</>}</p>
              <div className="flex items-center gap-2">
                <Button size="sm" className="lg:hidden" onClick={() => setSheet(true)}><SlidersHorizontal className="h-4 w-4" />Filters{filtersOn > 0 && ` · ${filtersOn}`}</Button>
                <div className="inline-flex rounded-xl bg-white p-1 ring-1 ring-sand-strong" role="radiogroup" aria-label="Sort">
                  {([['price', 'Cheapest'], ['time', 'Earliest'], ['dur', 'Fastest']] as const).map(([k, l]) => (
                    <button key={k} role="radio" aria-checked={sort === k} onClick={() => setSort(k)} className={cx('rounded-lg px-3 py-1.5 text-sm font-semibold', sort === k ? 'bg-brand-700 text-white' : 'text-ink-soft hover:text-ink')}>{l}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="space-y-4">
              {loading
                ? Array.from({ length: 4 }, (_, i) => (
                    <div key={i} className="rounded-3xl bg-white p-5 ring-1 ring-sand-strong">
                      <div className="flex items-center gap-4"><Skeleton className="h-10 w-10 rounded-xl" /><Skeleton className="h-6 w-16" /><Skeleton className="h-2 flex-1" /><Skeleton className="h-6 w-16" /><Skeleton className="ml-6 hidden h-10 w-36 rounded-xl sm:block" /></div>
                    </div>
                  ))
                : shown.length === 0
                  ? <div className="rounded-3xl bg-white ring-1 ring-sand-strong"><EmptyState icon={<Clock className="h-6 w-6" />} title="No flights match these filters" body="Loosen the departure time or price filter to see the other flights on this day." action={<Button variant="brand" onClick={reset}>Clear filters</Button>} /></div>
                  : shown.map((f) => <FlightCard key={f.id} f={f} pax={pax} cheapest={f.fare + f.tax === minFare && sort === 'price'} onSelect={() => select(f)} />)}
            </div>
          </div>
        </div>
      </Container>
      <Drawer open={sheet} onClose={() => setSheet(false)} title="Filters" width="max-w-sm" footer={<><Button variant="ghost" onClick={reset}>Reset</Button><Button variant="brand" onClick={() => setSheet(false)}>Show {shown.length} flights</Button></>}>
        <Filters {...filterProps} />
      </Drawer>
    </>
  );
}
