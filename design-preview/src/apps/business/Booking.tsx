import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Bus, CheckCircle2, Clock, Download, FileText, Globe2, Hotel, Mail, Mountain, Plane, Plus, Search, Smartphone, Timer, UserPlus, Wallet, X } from 'lucide-react';
import { addDays, DatePicker, fmtDay, today } from '../../ds/DatePicker';
import { Avatar, Badge, Button, Card, cx, DataTable, Drawer, EmptyState, Field, Input, Modal, Notice, npr, Select, Skeleton, Status, Tabs, Textarea, useToast, type Column } from '../../ds/ui';
import { AIRPORTS, INTL } from '../../data/seed';
import { airportCity, ESIMS, HOTELS, searchBuses, searchFlights, TOURS, type Flight } from '../../data/customer';
import { AGENCY, B_BOOKINGS, B_CUSTOMERS, type B2BBooking } from '../../data/business';
import { B } from './BusinessApp';
import { BHead } from './Overview';

const PRODUCTS = [['Flight', Plane], ['International', Globe2], ['Bus', Bus], ['Hotel', Hotel], ['eSIM', Smartphone], ['Tour', Mountain]] as const;
type Item = { id: string; title: string; sub: string; net: number; commission: number; tag?: string };

/* ================================================================== new booking */

export function NewBooking() {
  const [sp] = useSearchParams();
  const toast = useToast();
  const [product, setProduct] = useState<string>(sp.get('p') ?? 'Flight');
  const [from, setFrom] = useState('KTM');
  const [to, setTo] = useState('PKR');
  const [date, setDate] = useState(addDays(today(), 4));
  const [pax, setPax] = useState(2);
  const [markup, setMarkup] = useState(2);
  const [state, setState] = useState<'idle' | 'loading' | 'results'>('idle');
  const [pick, setPick] = useState<Item | null>(null);
  const [customer, setCustomer] = useState(B_CUSTOMERS[0].name);
  const [pay, setPay] = useState<'wallet' | 'credit' | 'hold'>('wallet');
  const [done, setDone] = useState<string | null>(null);
  const intl = product === 'International';
  const items: Item[] = useMemo(() => {
    if (product === 'Flight' || intl) return searchFlights(from, intl ? (INTL.find((x) => x.code === to) ? to : 'DXB') : to, date, intl).map((f: Flight) => ({ id: f.id, title: `${f.airline} ${f.flightNo}`, sub: `${f.dep} → ${f.arr} · ${f.stops ? `1 stop ${f.via}` : 'non-stop'} · ${f.refundable ? 'refundable' : 'non-refundable'}`, net: f.fare + f.tax, commission: Math.round(f.fare * (intl ? 0.015 : 0.038)), tag: f.seats <= 3 ? `${f.seats} left` : undefined }));
    if (product === 'Bus') return searchBuses('Kathmandu', 'Pokhara').map((b) => ({ id: b.id, title: b.operator, sub: `${b.dep} → ${b.arr} · ${b.type} · ${b.seats} seats`, net: b.fare, commission: 60 }));
    if (product === 'Hotel') return HOTELS.map((h) => ({ id: h.id, title: h.name, sub: `${h.area}, ${h.city} · ${'★'.repeat(h.stars)} · ${h.freeCancel ? 'free cancellation' : 'non-refundable'}`, net: Math.round(h.price * 0.88), commission: Math.round(h.price * 0.07) }));
    if (product === 'eSIM') return ESIMS.map((e) => ({ id: e.id, title: `${e.flag} ${e.country} · ${e.data}`, sub: `${e.days} days · ${e.network}`, net: Math.round(e.price * 0.9), commission: Math.round(e.price * 0.1) }));
    return TOURS.map((t) => ({ id: t.slug, title: t.title, sub: `${t.region} · ${t.days} days · ${t.level}`, net: Math.round(t.price * 0.9), commission: Math.round(t.price * 0.075) }));
  }, [product, from, to, date, intl]);
  const search = () => { setState('loading'); setPick(null); setTimeout(() => setState('results'), 700); };
  const sell = (n: number) => Math.round(n * (1 + markup / 100));
  const total = pick ? sell(pick.net) * pax : 0;
  const confirm = () => { const ref = 'YH' + Math.random().toString(36).slice(2, 8).toUpperCase(); setDone(ref); toast({ tone: 'success', title: pay === 'hold' ? `Held ${ref} (demo)` : `Booked ${ref} (demo)`, body: pay === 'hold' ? 'Pay within 20 minutes to issue.' : `${npr(pick!.net * pax)} would be debited from your ${pay}.` }); };

  if (done && pick) {
    return (
      <div className="mx-auto max-w-2xl py-6">
        <Card className="p-8 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-leaf-600" />
          <h1 className="mt-4 text-2xl font-bold">{pay === 'hold' ? 'Seats held' : 'Booking issued'} · <span className="font-mono">{done}</span></h1>
          <p className="mt-2 text-ink-soft">{pick.title} for {customer} · {pax} traveller{pax > 1 ? 's' : ''}</p>
          <dl className="mx-auto mt-6 max-w-sm space-y-2 rounded-2xl bg-mist p-4 text-left text-sm">
            <div className="flex justify-between"><dt>Charged to {pay === 'hold' ? '—' : pay}</dt><dd className="font-mono">{pay === 'hold' ? 'Nothing yet' : npr(pick.net * pax)}</dd></div>
            <div className="flex justify-between"><dt>Customer pays you</dt><dd className="font-mono">{npr(total)}</dd></div>
            <div className="flex justify-between text-leaf-700"><dt>Commission (on issue)</dt><dd className="font-mono">+{npr(pick.commission * pax)}</dd></div>
          </dl>
          <div className="mt-6 flex flex-wrap justify-center gap-2"><Button><Download className="h-4 w-4" />Ticket with your logo</Button><Button><Mail className="h-4 w-4" />Email customer</Button><Button variant="brand" onClick={() => { setDone(null); setPick(null); setState('idle'); }}>New booking</Button></div>
          <p className="mt-6 text-xs text-ink-faint">Demo: no wallet was debited and no supplier was contacted.</p>
        </Card>
      </div>
    );
  }

  return (
    <>
      <BHead title="New booking" sub="Live inventory at your net rate. Add your markup, pick the customer, pay from wallet or credit." />
      <Card pad={false}>
        <div className="flex gap-1 overflow-x-auto border-b border-line px-3 scrollbar-none">{PRODUCTS.map(([p, I]) => <button key={p} onClick={() => { setProduct(p); setState('idle'); setPick(null); if (p === 'International') setTo('DXB'); else if (p === 'Flight') setTo('PKR'); }} className={cx('-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3.5 text-sm font-semibold', product === p ? 'border-brand-600 text-brand-800' : 'border-transparent text-ink-faint hover:text-ink')}><I className="h-4 w-4" />{p}</button>)}</div>
        <div className="grid gap-3 p-4 md:grid-cols-[1fr_1fr_1fr_120px_120px_auto] md:items-end">
          {product === 'Flight' || intl ? (
            <>
              <Field label="From"><Select value={from} onChange={(e) => setFrom(e.target.value)}>{AIRPORTS.map((a) => <option key={a.code} value={a.code}>{a.city} ({a.code})</option>)}</Select></Field>
              <Field label="To"><Select value={to} onChange={(e) => setTo(e.target.value)}>{(intl ? INTL : AIRPORTS).map((a) => <option key={a.code} value={a.code}>{a.city} ({a.code})</option>)}</Select></Field>
            </>
          ) : (
            <Field label={product === 'Hotel' ? 'City' : product === 'eSIM' ? 'Country' : 'Route / region'} className="md:col-span-2"><Select>{product === 'Bus' ? <option>Kathmandu → Pokhara</option> : product === 'Hotel' ? ['Pokhara', 'Kathmandu', 'Chitwan'].map((c) => <option key={c}>{c}</option>) : product === 'eSIM' ? <option>All countries</option> : <option>All regions</option>}</Select></Field>
          )}
          <Field label="Date"><DatePicker compact label="Date" value={date} onChange={setDate} /></Field>
          <Field label="Travellers"><Select value={String(pax)} onChange={(e) => setPax(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
          <Field label="Your markup %"><Input type="number" step="0.5" min={0} value={markup} onChange={(e) => setMarkup(Number(e.target.value))} /></Field>
          <Button variant="brand" className="h-11" onClick={search}><Search className="h-4 w-4" />Search</Button>
        </div>
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card pad={false}>
          {state === 'idle' ? <EmptyState icon={<Search className="h-6 w-6" />} title={`Search ${product.toLowerCase()} inventory`} body={`Results show your net rate, your selling price with a ${markup}% markup, and the commission you earn.`} />
            : state === 'loading' ? <div className="space-y-3 p-4">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-14 w-full" />)}</div>
              : (
                <>
                  <div className="flex items-center justify-between border-b border-line px-4 py-3 text-sm"><span><b>{items.length}</b> results{(product === 'Flight' || intl) && <> · {airportCity(from)} → {airportCity(to)} · {fmtDay(date)}</>}</span><span className="text-xs text-ink-faint">Prices per traveller</span></div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead><tr className="text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint"><th className="px-4 py-2.5">Option</th><th className="px-4 py-2.5 text-right">Net</th><th className="px-4 py-2.5 text-right">You sell at</th><th className="hidden px-4 py-2.5 text-right sm:table-cell">Commission</th><th className="px-4 py-2.5" /></tr></thead>
                      <tbody>
                        {items.map((it) => (
                          <tr key={it.id} className={cx('border-t border-line', pick?.id === it.id && 'bg-brand-50/60')}>
                            <td className="px-4 py-3"><b className="block">{it.title} {it.tag && <Badge tone="danger" className="ml-1">{it.tag}</Badge>}</b><span className="text-xs text-ink-faint">{it.sub}</span></td>
                            <td className="px-4 py-3 text-right font-mono">{npr(it.net)}</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold">{npr(sell(it.net))}</td>
                            <td className="hidden px-4 py-3 text-right font-mono text-leaf-600 sm:table-cell">+{npr(it.commission)}</td>
                            <td className="px-4 py-3 text-right"><Button size="sm" variant={pick?.id === it.id ? 'brand' : 'outline'} onClick={() => setPick(it)}>{pick?.id === it.id ? 'Selected' : 'Select'}</Button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
        </Card>
        <Card className="h-fit xl:sticky xl:top-32">
          <p className="font-bold">Booking</p>
          {!pick ? <p className="mt-2 text-sm text-ink-faint">Select an option to continue.</p> : (
            <div className="mt-4 space-y-4">
              <div className="rounded-xl bg-mist p-3 text-sm"><b className="block">{pick.title}</b><span className="text-xs text-ink-faint">{pick.sub}</span></div>
              <Field label="Customer"><div className="flex gap-2"><Select value={customer} onChange={(e) => setCustomer(e.target.value)}>{B_CUSTOMERS.slice(0, 10).map((c) => <option key={c.id}>{c.name}</option>)}</Select><Button aria-label="New customer"><UserPlus className="h-4 w-4" /></Button></div></Field>
              <p className="text-xs text-ink-faint">Traveller names and IDs are taken from the customer’s saved travellers; you can edit them on the next screen.</p>
              <fieldset><legend className="mb-2 text-[13px] font-semibold">Pay with</legend>
                <div className="space-y-2">
                  {([['wallet', 'Wallet', npr(AGENCY.wallet), Wallet], ['credit', 'Credit line', `${npr(AGENCY.creditLimit - AGENCY.creditUsed)} available`, FileText], ['hold', 'Hold, pay later', '20 min · flights only', Timer]] as const).map(([k, l, s, I]) => (
                    <label key={k} className={cx('flex cursor-pointer items-center gap-3 rounded-xl p-3 ring-1', pay === k ? 'bg-brand-50/60 ring-2 ring-brand-600' : 'ring-line')}><input type="radio" name="pay" checked={pay === k} onChange={() => setPay(k)} className="accent-brand-600" /><I className="h-4 w-4 text-ink-faint" /><span className="flex-1 text-sm"><b className="block">{l}</b><span className="text-xs text-ink-faint">{s}</span></span></label>
                  ))}
                </div>
              </fieldset>
              <dl className="space-y-1.5 border-t border-line pt-3 text-sm">
                <div className="flex justify-between"><dt className="text-ink-soft">Net × {pax}</dt><dd className="font-mono">{npr(pick.net * pax)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-soft">Your markup ({markup}%)</dt><dd className="font-mono">{npr(total - pick.net * pax)}</dd></div>
                <div className="flex justify-between font-bold"><dt>Customer price</dt><dd className="font-mono">{npr(total)}</dd></div>
                <div className="flex justify-between text-leaf-700"><dt>Commission</dt><dd className="font-mono">+{npr(pick.commission * pax)}</dd></div>
              </dl>
              {pick.net * pax > AGENCY.wallet && pay === 'wallet' && <Notice tone="warning">Not enough in your wallet. Use credit or top up.</Notice>}
              <Button variant="primary" size="lg" className="w-full" onClick={confirm} disabled={pick.net * pax > AGENCY.wallet && pay === 'wallet'}>{pay === 'hold' ? 'Hold seats' : `Book & pay ${npr(pick.net * pax)}`}</Button>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

/* ================================================================== bookings */

export function Bookings() {
  const toast = useToast();
  const [tab, setTab] = useState<'all' | 'upcoming' | 'held' | 'cancel'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<B2BBooking | null>(null);
  const [cancel, setCancel] = useState(false);
  const rows = B_BOOKINGS.filter((b) => (tab === 'all' || (tab === 'held' ? b.status === 'Held' : tab === 'cancel' ? /Cancel|Refund/.test(b.status) : ['Ticketed', 'Confirmed'].includes(b.status))) && (!q || (b.ref + b.pnr + b.customer + b.route).toLowerCase().includes(q.toLowerCase())));
  const cols: Column<B2BBooking>[] = [
    { key: 'ref', header: 'Reference', cell: (b) => <><span className="block font-mono text-xs font-semibold">{b.ref}</span><span className="font-mono text-[11px] text-ink-faint">PNR {b.pnr}</span></> },
    { key: 'route', header: 'Itinerary', cell: (b) => <><b className="block font-medium">{b.route}</b><span className="text-xs text-ink-faint">{b.product} · travel {b.travel}</span></> },
    { key: 'customer', header: 'Customer', cell: (b) => b.customer, hideOn: 'md' },
    { key: 'status', header: 'Status', cell: (b) => <Status>{b.status}</Status> },
    { key: 'by', header: 'Booked by', cell: (b) => <span className="text-ink-soft">{b.subAgent ?? b.agent}</span>, hideOn: 'lg' },
    { key: 'sell', header: 'Amount', align: 'right', cell: (b) => <span className="font-mono">{npr(b.sell)}</span>, sort: (b) => b.sell },
    { key: 'created', header: 'Created', align: 'right', cell: (b) => <span className="text-xs text-ink-faint">{b.created}</span>, sort: (b) => -b.createdMin, hideOn: 'sm' },
  ];
  return (
    <>
      <BHead title="Bookings" sub="Everything your agency, staff and sub-agents booked." actions={<><Button size="sm" onClick={() => toast({ tone: 'success', title: 'CSV exported (demo)' })}><Download className="h-3.5 w-3.5" />Export</Button><Link to={B('/book')}><Button size="sm" variant="brand"><Plus className="h-3.5 w-3.5" />New booking</Button></Link></>} />
      <Card pad={false}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3"><Tabs className="border-0" value={tab} onChange={setTab} items={[{ value: 'all', label: 'All', count: B_BOOKINGS.length }, { value: 'upcoming', label: 'Confirmed' }, { value: 'held', label: 'On hold', count: B_BOOKINGS.filter((b) => b.status === 'Held').length }, { value: 'cancel', label: 'Cancellations' }]} /><div className="w-full py-2 sm:w-72"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ref, PNR, customer…" icon={<Search className="h-4 w-4" />} className="h-9 rounded-lg" /></div></div>
        <div className="border-t border-line"><DataTable rows={rows} columns={cols} rowKey={(b) => b.ref} onRowClick={setOpen} dense pageSize={12} /></div>
      </Card>
      <Drawer open={!!open} onClose={() => setOpen(null)} title={<span className="flex items-center gap-2 font-mono">{open?.ref}{open && <Status>{open.status}</Status>}</span>} subtitle={open ? `${open.product} · ${open.route} · ${open.travel}` : ''}
        footer={<><Button size="sm"><Download className="h-4 w-4" />Ticket</Button><Button size="sm"><FileText className="h-4 w-4" />Invoice</Button>{open && ['Ticketed', 'Confirmed'].includes(open.status) && <Button size="sm" variant="ghost" className="text-rhodo-600" onClick={() => setCancel(true)}><X className="h-4 w-4" />Request cancellation</Button>}</>}>
        {open && (
          <div className="space-y-5">
            {open.status === 'Held' && <Notice tone="warning" title="Hold expires in 14 minutes">Pay from wallet or credit to issue. Unpaid holds are released automatically.</Notice>}
            <dl className="grid grid-cols-2 gap-4 text-sm">{[['Customer', open.customer], ['Booked by', open.subAgent ?? open.agent], ['Net to YatraHyve', npr(open.net)], ['Sold to customer', npr(open.sell)], ['Commission', `+${npr(open.commission)}`], ['Created', open.created]].map(([k, v]) => <div key={k}><dt className="text-xs text-ink-faint">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
            <div><p className="mb-2 text-sm font-bold">Timeline</p><ol className="space-y-2 text-sm">{['Booked from wallet', 'Supplier confirmed', open.status === 'Ticketed' ? 'Ticket issued · commission credited' : open.status].map((t) => <li key={t} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-leaf-600" />{t}</li>)}</ol></div>
          </div>
        )}
      </Drawer>
      <Modal open={cancel} onClose={() => setCancel(false)} title="Request cancellation" description="YatraHyve operations confirm the supplier refund first. The refund goes back to your wallet; commission is reversed."
        footer={<><Button variant="ghost" onClick={() => setCancel(false)}>Back</Button><Button variant="danger" onClick={() => { setCancel(false); setOpen(null); toast({ tone: 'success', title: 'Cancellation requested (demo)' }); }}>Request</Button></>}>
        <Textarea placeholder="Reason, shared with operations" />
      </Modal>
    </>
  );
}

/* ================================================================== customers */

type Cust = (typeof B_CUSTOMERS)[number];
export function Customers() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Cust | null>(null);
  const [add, setAdd] = useState(false);
  const toast = useToast();
  const rows = B_CUSTOMERS.filter((c) => !q || (c.name + c.email + c.phone).toLowerCase().includes(q.toLowerCase()));
  const cols: Column<Cust>[] = [
    { key: 'name', header: 'Customer', cell: (c) => <span className="flex items-center gap-2.5"><Avatar name={c.name} size={28} /><span><b className="block">{c.name}</b><span className="text-xs text-ink-faint">{c.email}</span></span></span>, sort: (c) => c.name },
    { key: 'type', header: 'Type', cell: (c) => <Badge tone={c.type === 'Corporate' ? 'info' : c.type === 'Group leader' ? 'warning' : 'neutral'}>{c.type}</Badge>, hideOn: 'md' },
    { key: 'trips', header: 'Trips', align: 'right', cell: (c) => <span className="font-mono">{c.trips}</span>, sort: (c) => c.trips },
    { key: 'spend', header: 'Spend', align: 'right', cell: (c) => <span className="font-mono">{npr(c.spend)}</span>, sort: (c) => c.spend },
    { key: 'last', header: 'Last trip', cell: (c) => <span className="text-ink-soft">{c.last}</span>, hideOn: 'sm' },
    { key: 'docs', header: 'IDs on file', cell: (c) => c.docs ? <Badge tone="success">Saved</Badge> : <Badge tone="warning">Missing</Badge>, hideOn: 'lg' },
  ];
  return (
    <>
      <BHead title="Customers" sub="Your customers stay yours: YatraHyve never markets to them." actions={<Button size="sm" variant="brand" onClick={() => setAdd(true)}><UserPlus className="h-3.5 w-3.5" />Add customer</Button>} />
      <Card pad={false}><div className="p-3"><div className="w-full sm:w-80"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email, phone…" icon={<Search className="h-4 w-4" />} className="h-9 rounded-lg" /></div></div><DataTable rows={rows} columns={cols} rowKey={(c) => c.id} onRowClick={setOpen} dense pageSize={12} /></Card>
      <Drawer open={!!open} onClose={() => setOpen(null)} title={open?.name} subtitle={open ? `${open.email} · ${open.phone}` : ''} footer={<Link to={B('/book')}><Button size="sm" variant="brand">Book for {open?.name.split(' ')[0]}<ArrowRight className="h-4 w-4" /></Button></Link>}>
        {open && <div className="space-y-5"><div className="grid grid-cols-3 gap-3">{[['Trips', String(open.trips)], ['Spend', npr(open.spend)], ['Last', open.last]].map(([k, v]) => <div key={k} className="rounded-xl bg-mist p-3"><p className="text-xs text-ink-faint">{k}</p><p className="font-mono font-semibold">{v}</p></div>)}</div><div><p className="mb-2 text-sm font-bold">Saved travellers</p><ul className="space-y-2 text-sm">{[open.name, 'Family member'].map((t) => <li key={t} className="flex items-center justify-between rounded-xl p-3 ring-1 ring-line"><span>{t}</span><span className="text-xs text-ink-faint">Passport ••••{t.length * 37}</span></li>)}</ul></div><div><p className="mb-2 text-sm font-bold">Recent bookings</p>{B_BOOKINGS.slice(open.trips, open.trips + 3).map((b) => <p key={b.ref} className="flex items-center gap-2 border-b border-line py-2 text-sm last:border-0"><Clock className="h-3.5 w-3.5 text-ink-faint" /><span className="flex-1">{b.route}</span><Status>{b.status}</Status></p>)}</div></div>}
      </Drawer>
      <Modal open={add} onClose={() => setAdd(false)} title="Add customer" footer={<><Button variant="ghost" onClick={() => setAdd(false)}>Cancel</Button><Button variant="brand" onClick={() => { setAdd(false); toast({ tone: 'success', title: 'Customer added (demo)' }); }}>Save</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2"><Field label="Full name"><Input /></Field><Field label="Mobile"><Input inputMode="tel" /></Field><Field label="Email" className="sm:col-span-2"><Input type="email" /></Field><Field label="Nationality"><Select><option>Nepali</option><option>Indian</option><option>Other</option></Select></Field><Field label="ID number" optional hint="Encrypted, shown masked"><Input /></Field></div>
      </Modal>
    </>
  );
}
