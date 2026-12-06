import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Ban, Download, FileText, Filter, Mail, MessageSquarePlus, RotateCcw, Search, Ticket, X } from 'lucide-react';
import { Badge, Button, Card, cx, DataTable, Drawer, Input, Modal, Notice, npr, num, Select, Status, Switch, Tabs, Textarea, useToast, type Column } from '../../ds/ui';
import { BOOKINGS, type AdminBooking } from '../../data/admin';
import { ESIMS, HOTELS, RENTALS, TOURS } from '../../data/customer';
import { Kpi } from './Dashboard';
import { PageHeader } from './AdminApp';

const PRODUCTS = ['All', 'Flight', 'Intl flight', 'Bus', 'Hotel', 'eSIM', 'Tour', 'Rental', 'Insurance'];

function BookingDrawer({ b, onClose }: { b: AdminBooking | null; onClose: () => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<'overview' | 'pax' | 'payment' | 'timeline' | 'supplier'>('overview');
  const [confirm, setConfirm] = useState<null | 'cancel' | 'retry'>(null);
  useEffect(() => { setTab('overview'); }, [b?.ref]);
  if (!b) return null;
  const failed = b.status === 'Ticketing failed';
  return (
    <Drawer open onClose={onClose} width="max-w-2xl" title={<span className="flex items-center gap-3"><span className="font-mono">{b.ref}</span><Status>{b.status}</Status></span>} subtitle={`${b.product} · ${b.route} · travel ${b.travel}`}
      footer={<>
        <Button size="sm" variant="ghost" onClick={() => toast({ tone: 'success', title: 'E-ticket resent (demo)', body: b.email })}><Mail className="h-4 w-4" />Resend</Button>
        <Button size="sm" onClick={() => toast({ tone: 'info', title: 'Note added (demo)' })}><MessageSquarePlus className="h-4 w-4" />Note</Button>
        <Button size="sm" variant="ghost" className="text-rhodo-600" onClick={() => setConfirm('cancel')}><Ban className="h-4 w-4" />Cancel booking</Button>
        {failed && <Button size="sm" variant="brand" onClick={() => setConfirm('retry')}><RotateCcw className="h-4 w-4" />Retry ticketing</Button>}
      </>}>
      {failed && <Notice tone="danger" title="Ticket issuance failed" className="mb-5">Buddha Air returned a timeout on IssueTicket. Transaction Lookup shows no ticket, so retrying is safe and can't double-issue.</Notice>}
      <Tabs value={tab} onChange={setTab} items={[{ value: 'overview', label: 'Overview' }, { value: 'pax', label: 'Travellers', count: b.pax }, { value: 'payment', label: 'Payment' }, { value: 'timeline', label: 'Timeline' }, { value: 'supplier', label: 'Supplier calls' }]} />
      <div className="mt-5">
        {tab === 'overview' && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
            {[['Customer', b.customer], ['Email', b.email], ['Channel', b.channel + (b.agency ? ` · ${b.agency}` : '')], ['Supplier', b.supplier], ['Supplier ref / PNR', b.pnr], ['Created', b.created], ['Total', npr(b.amount)], ['YatraHyve margin', npr(b.margin)]].map(([k, v]) => (
              <div key={k}><dt className="text-xs text-ink-faint">{k}</dt><dd className={cx('mt-0.5 font-medium', /PNR|Total|margin/.test(k) && 'font-mono')}>{v}</dd></div>
            ))}
          </dl>
        )}
        {tab === 'pax' && <ul className="divide-y divide-line text-sm">{Array.from({ length: b.pax }, (_, i) => <li key={i} className="flex justify-between py-3"><span><b>{i ? `Traveller ${i + 1}` : b.customer}</b><span className="block text-xs text-ink-faint">Adult · Nepali · ID ••••{4821 + i}</span></span><span className="font-mono text-xs">{b.status === 'Ticketed' ? `981-24${i}10566${i}` : '—'}</span></li>)}</ul>}
        {tab === 'payment' && (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between rounded-xl bg-mist p-3"><span><b>{b.gateway}</b><span className="block text-xs text-ink-faint">TXN 908{b.ref.slice(2, 6)} · {b.created}</span></span><Status>{b.payment === 'Paid' ? 'Settled' : b.payment}</Status></div>
            <dl className="space-y-1.5">{[['Base', b.amount * 0.82], ['Taxes', b.amount * 0.13], ['Service fee', b.amount * 0.05]].map(([k, v]) => <div key={k as string} className="flex justify-between"><dt className="text-ink-soft">{k}</dt><dd className="font-mono">{npr(v as number)}</dd></div>)}</dl>
          </div>
        )}
        {tab === 'timeline' && (
          <ol className="relative space-y-5 border-l border-line pl-5 text-sm">
            {[['Booking created', b.created, 'System'], ['Fare revalidated', 'Price unchanged', 'System'], ['Seats held', 'Hold expires in 20 min', 'Buddha Air'], ['Payment received', b.gateway, 'Gateway'], [failed ? 'IssueTicket timed out' : 'Ticket issued', failed ? 'Lookup: not issued' : '2 e-tickets', 'Buddha Air']].map(([t, s, who], i) => (
              <li key={i} className="relative"><span className={cx('absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-white', failed && i === 4 ? 'bg-rhodo-500' : 'bg-brand-500')} /><p className="font-semibold">{t}</p><p className="text-xs text-ink-faint">{s} · {who}</p></li>
            ))}
          </ol>
        )}
        {tab === 'supplier' && (
          <div className="overflow-hidden rounded-xl bg-night font-mono text-[11.5px] text-white/80">
            {[['200', 'FlightAvailability', '412 ms'], ['200', 'Hold', '688 ms'], [failed ? '504' : '200', 'IssueTicket', failed ? '30,000 ms' : '1,204 ms'], ['200', 'TransactionLookup', '355 ms']].map(([c, op, ms], i) => (
              <div key={i} className="flex gap-3 border-b border-night-line px-4 py-2"><span className={c === '200' ? 'text-leaf-500' : 'text-rhodo-500'}>{c}</span><span className="flex-1">{op}</span><span className="text-white/40">{ms}</span></div>
            ))}
            <p className="px-4 py-2 text-white/40">Passenger names and documents masked in logs.</p>
          </div>
        )}
      </div>
      <Modal open={confirm !== null} onClose={() => setConfirm(null)} size="sm" title={confirm === 'cancel' ? `Cancel ${b.ref}?` : 'Retry ticket issuance?'}
        description={confirm === 'cancel' ? 'The supplier is asked to cancel, and a refund case opens for finance. The customer is emailed.' : 'We call IssueTicket again with the same transaction. Safe: lookup confirmed nothing was issued.'}
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Back</Button><Button variant={confirm === 'cancel' ? 'danger' : 'brand'} onClick={() => { toast({ tone: 'success', title: confirm === 'cancel' ? 'Cancellation started (demo)' : 'Ticket issued on retry (demo)' }); setConfirm(null); }}>{confirm === 'cancel' ? 'Cancel booking' : 'Retry now'}</Button></>}>
        {confirm === 'cancel' && <Textarea placeholder="Reason (shown in the audit log)" />}
      </Modal>
    </Drawer>
  );
}

export function Bookings() {
  const [sp, setSp] = useSearchParams();
  const toast = useToast();
  const [product, setProduct] = useState('All');
  const [status, setStatus] = useState(sp.get('status') ?? 'All');
  const [channel, setChannel] = useState('All');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dense, setDense] = useState(true);
  const open = BOOKINGS.find((b) => b.ref === sp.get('open')) ?? null;
  const rows = useMemo(() => BOOKINGS.filter((b) =>
    (product === 'All' || b.product === product) && (status === 'All' || b.status === status) && (channel === 'All' || b.channel === channel) &&
    (!q || (b.ref + b.pnr + b.customer + b.email + b.route).toLowerCase().includes(q.toLowerCase()))), [product, status, channel, q]);
  const counts = useMemo(() => Object.fromEntries(PRODUCTS.map((p) => [p, p === 'All' ? BOOKINGS.length : BOOKINGS.filter((b) => b.product === p).length])), []);
  const cols: Column<AdminBooking>[] = [
    { key: 'ref', header: 'Reference', cell: (b) => <span className="font-mono text-xs font-semibold">{b.ref}</span>, sort: (b) => b.ref },
    { key: 'product', header: 'Product', cell: (b) => <span className="text-ink-soft">{b.product}</span>, hideOn: 'md' },
    { key: 'route', header: 'Itinerary / customer', cell: (b) => <><span className="block font-medium">{b.route}</span><span className="text-xs text-ink-faint">{b.customer}</span></> },
    { key: 'channel', header: 'Channel', cell: (b) => <><span className="block">{b.channel}</span>{b.agency && <span className="text-xs text-ink-faint">{b.agency}</span>}</>, hideOn: 'lg' },
    { key: 'status', header: 'Status', cell: (b) => <Status>{b.status}</Status>, sort: (b) => b.status },
    { key: 'travel', header: 'Travel', cell: (b) => b.travel, hideOn: 'lg' },
    { key: 'amount', header: 'Amount', align: 'right', cell: (b) => <span className="font-mono tabular">{npr(b.amount)}</span>, sort: (b) => b.amount },
    { key: 'created', header: 'Created', align: 'right', cell: (b) => <span className="text-xs text-ink-faint">{b.created}</span>, sort: (b) => -b.createdMin, hideOn: 'sm' },
  ];
  const clear = () => { setProduct('All'); setStatus('All'); setChannel('All'); setQ(''); };
  return (
    <>
      <PageHeader title="Bookings" crumbs={['Operations']} sub="Every product, channel and market in one queue. Click a row for the full record and actions." actions={
        <><Button size="sm" onClick={() => toast({ tone: 'success', title: `Exported ${rows.length} rows to CSV (demo)` })}><Download className="h-3.5 w-3.5" />Export CSV</Button></>
      } />
      <Card pad={false}>
        <div className="flex gap-1 overflow-x-auto border-b border-line px-3 scrollbar-none">
          {PRODUCTS.map((p) => <button key={p} onClick={() => setProduct(p)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-3 text-[13px] font-semibold', product === p ? 'border-brand-600 text-ink' : 'border-transparent text-ink-faint hover:text-ink')}>{p} <span className="ml-1 font-mono text-[11px] text-ink-faint">{counts[p]}</span></button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2 p-3">
          <div className="min-w-56 flex-1"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Reference, PNR, name, email, route…" icon={<Search className="h-4 w-4" />} className="h-9 rounded-lg" /></div>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setSp({}); }} className="h-9 w-48 rounded-lg" aria-label="Status">{['All', 'Ticketed', 'Confirmed', 'Held', 'Payment pending', 'Ticketing failed', 'Cancellation requested', 'Refund pending', 'Cancelled', 'Refunded'].map((s) => <option key={s} value={s}>{s === 'All' ? 'All statuses' : s}</option>)}</Select>
          <Select value={channel} onChange={(e) => setChannel(e.target.value)} className="h-9 w-40 rounded-lg" aria-label="Channel">{['All', 'Web', 'App', 'B2B', 'API', 'Storefront'].map((s) => <option key={s} value={s}>{s === 'All' ? 'All channels' : s}</option>)}</Select>
          <span className="ml-auto flex items-center gap-2 text-xs text-ink-faint">Compact<Switch label="Compact rows" checked={dense} onChange={setDense} /></span>
        </div>
        {(product !== 'All' || status !== 'All' || channel !== 'All' || q) && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 text-xs"><Filter className="h-3.5 w-3.5 text-ink-faint" />{[product, status, channel].filter((x) => x !== 'All').map((x) => <Badge key={x} tone="brand">{x}</Badge>)}{q && <Badge tone="brand">“{q}”</Badge>}<button onClick={clear} className="font-semibold text-brand-700">Clear all</button><span className="ml-auto text-ink-faint">{num(rows.length)} results</span></div>
        )}
        {sel.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 bg-night px-4 py-2 text-sm text-white">
            <b>{sel.size} selected</b>
            <Button size="xs" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" onClick={() => toast({ tone: 'success', title: `Resent ${sel.size} e-tickets (demo)` })}><Mail className="h-3.5 w-3.5" />Resend tickets</Button>
            <Button size="xs" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" onClick={() => toast({ tone: 'success', title: 'Exported selection (demo)' })}><FileText className="h-3.5 w-3.5" />Export</Button>
            <Button size="xs" variant="ghost" className="ml-auto text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setSel(new Set())}><X className="h-3.5 w-3.5" />Clear</Button>
          </div>
        )}
        <DataTable rows={rows} columns={cols} rowKey={(b) => b.ref} dense={dense} pageSize={12} selectable selected={sel} onSelect={setSel} onRowClick={(b) => setSp({ open: b.ref })} />
      </Card>
      <BookingDrawer b={open} onClose={() => setSp({})} />
    </>
  );
}

/* ================================================================== product operations */

type Cat = { title: string; sub: string; kpis: [string, string, number?][]; cols: Column<Record<string, string | number>>[]; rows: Record<string, string | number>[]; toggleLabel: string };
const money = (k: string): Column<Record<string, string | number>> => ({ key: k, header: k, align: 'right', cell: (r) => <span className="font-mono">{typeof r[k] === 'number' ? npr(r[k] as number) : r[k]}</span>, sort: (r) => r[k] as number });
const text = (k: string, hideOn?: 'sm' | 'md' | 'lg'): Column<Record<string, string | number>> => ({ key: k, header: k, cell: (r) => (k === 'Status' ? <Status>{String(r[k])}</Status> : String(r[k])), hideOn, sort: (r) => String(r[k]) });

const CATALOG: Record<string, Cat> = {
  flights: {
    title: 'Flights', sub: 'Domestic (Buddha Air, Reservation API V2) and international inventory, routes and markups.', toggleLabel: 'Sell this route',
    kpis: [['Tickets issued · 30 d', '9,412', 6.2], ['Avg. domestic fare', 'NPR 5,180', -1.4], ['Hold → ticket', '96.8%', 0.4], ['Failed issuance', '0.6%']],
    cols: [text('Route'), text('Carrier', 'md'), text('Flights / day', 'lg'), text('Load (sold)', 'md'), text('Markup'), money('Avg fare'), text('Status')],
    rows: [['KTM → PKR', 'Buddha Air', '9', '84%', '3.0%', 5120, 'Active'], ['KTM → BWA', 'Buddha Air', '4', '78%', '3.0%', 6210, 'Active'], ['KTM → BIR', 'Buddha Air', '6', '71%', '3.0%', 5890, 'Active'], ['KTM → BHR', 'Buddha Air', '3', '66%', '2.5%', 4390, 'Active'], ['KTM → TMI', 'Buddha Air', '1', '52%', '3.0%', 8450, 'Paused'], ['KTM → DXB', 'Intl aggregator', '14', '—', '1.8%', 48200, 'Active'], ['KTM → DEL', 'Intl aggregator', '11', '—', '1.8%', 21400, 'Active']].map(([a, b, c, d, e, f, g]) => ({ Route: a, Carrier: b, 'Flights / day': c, 'Load (sold)': d, Markup: e, 'Avg fare': f, Status: g })),
  },
  bus: {
    title: 'Bus', sub: 'Operators, routes and seat inventory. The operator is a labelled mock until a real bus API is connected.', toggleLabel: 'Bookable',
    kpis: [['Seats sold · 30 d', '3,904', 11.2], ['Operators', '5'], ['Avg. occupancy', '72%', 3.3], ['Cancellations', '2.1%']],
    cols: [text('Operator'), text('Routes', 'md'), text('Fleet', 'lg'), text('Rating', 'md'), money('Avg seat'), text('Status')],
    rows: [['Mountain Express', 'KTM–PKR, KTM–CTW', '18', '4.6', 1850, 'Active'], ['Pokhara Swift', 'KTM–PKR', '9', '4.4', 1650, 'Active'], ['Lumbini Comfort Coach', 'PKR–LUM, KTM–LUM', '7', '4.3', 2100, 'Active'], ['Mahendra Highway Deluxe', 'KTM–BIR', '11', '4.1', 2450, 'Pending review'], ['Trishuli Travels', 'KTM–CTW', '5', '3.9', 1200, 'Suspended']].map(([a, b, c, d, e, f]) => ({ Operator: a, Routes: b, Fleet: c, Rating: d, 'Avg seat': e, Status: f })),
  },
  hotels: {
    title: 'Hotels', sub: 'Properties from the hotel supplier with content, rates and our markup.', toggleLabel: 'Listed',
    kpis: [['Room nights · 30 d', '1,288', 14.8], ['Properties live', '412'], ['Avg. nightly rate', 'NPR 9,640', 2.2], ['Content issues', '9']],
    cols: [text('Property'), text('City', 'md'), text('Stars', 'lg'), text('Rating', 'md'), money('From / night'), text('Status')],
    rows: HOTELS.map((h, i) => ({ Property: h.name, City: h.city, Stars: '★'.repeat(h.stars), Rating: String(h.rating), 'From / night': h.price, Status: i === 2 ? 'Content review' : 'Active' })),
  },
  esim: {
    title: 'eSIM', sub: 'Airalo catalogue priced in USD, sold in NPR with exchange-rate buffer and margin.', toggleLabel: 'On sale',
    kpis: [['eSIMs issued · 30 d', '1,022', 21.5], ['Countries', '190+'], ['Avg. margin', '18.4%'], ['Install issues', '0.8%']],
    cols: [text('Plan'), text('Network', 'lg'), money('Supplier cost'), money('Retail'), text('Margin', 'md'), text('Status')],
    rows: ESIMS.map((e) => ({ Plan: `${e.flag} ${e.country} · ${e.data} / ${e.days} d`, Network: e.network, 'Supplier cost': Math.round(e.price * 0.82), Retail: e.price, Margin: '18%', Status: 'Active' })),
  },
  mobility: {
    title: 'Rentals & tours', sub: 'Vehicle rentals and tours & activities from partner suppliers.', toggleLabel: 'Bookable',
    kpis: [['Bookings · 30 d', '316', 9.1], ['Products', String(RENTALS.length + TOURS.length)], ['Avg. value', 'NPR 31,800'], ['Partner response', '3.2 h']],
    cols: [text('Product'), text('Type', 'md'), text('Region', 'lg'), money('Price'), text('Status')],
    rows: [...RENTALS.map((r) => ({ Product: r.name, Type: r.kind, Region: 'Kathmandu, Pokhara', Price: r.price, Status: 'Active' })), ...TOURS.map((t) => ({ Product: t.title, Type: 'Tour', Region: t.region, Price: t.price, Status: t.slug === 'ilam-tea-trail' ? 'Draft' : 'Active' }))],
  },
};

export function ProductOps() {
  const { kind = 'flights' } = useParams();
  const c = CATALOG[kind] ?? CATALOG.flights;
  const toast = useToast();
  const [edit, setEdit] = useState<Record<string, string | number> | null>(null);
  const [q, setQ] = useState('');
  const recent = BOOKINGS.filter((b) => (kind === 'flights' ? b.product.includes('light') : kind === 'bus' ? b.product === 'Bus' : kind === 'hotels' ? b.product === 'Hotel' : kind === 'esim' ? b.product === 'eSIM' : ['Tour', 'Rental'].includes(b.product))).slice(0, 5);
  const rows = c.rows.filter((r) => !q || Object.values(r).join(' ').toLowerCase().includes(q.toLowerCase()));
  const first = c.cols[0].key;
  return (
    <>
      <PageHeader title={c.title} crumbs={['Products']} sub={c.sub} actions={<Button size="sm" variant="dark" onClick={() => toast({ tone: 'info', title: 'Supplier sync started (demo)' })}><RotateCcw className="h-3.5 w-3.5" />Sync supplier</Button>} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{c.kpis.map(([l, v, d]) => <Kpi key={l} label={l} value={v} delta={d} hint={d === undefined ? 'Last 30 days' : undefined} />)}</div>
      <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card pad={false}>
          <div className="flex flex-wrap items-center justify-between gap-3 p-4"><p className="font-bold">Catalogue</p><div className="w-64"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" icon={<Search className="h-4 w-4" />} className="h-9 rounded-lg" /></div></div>
          <DataTable rows={rows} columns={c.cols} rowKey={(r) => String(r[first])} dense onRowClick={setEdit} />
        </Card>
        <Card pad={false}>
          <div className="p-4"><p className="font-bold">Latest {c.title.toLowerCase()} bookings</p></div>
          <ul className="divide-y divide-line border-t border-line text-[13px]">{recent.map((b) => <li key={b.ref} className="flex items-center gap-3 px-4 py-2.5"><Ticket className="h-4 w-4 text-ink-faint" /><span className="min-w-0 flex-1"><b className="block truncate">{b.route}</b><span className="font-mono text-[11px] text-ink-faint">{b.ref}</span></span><Status>{b.status}</Status></li>)}</ul>
        </Card>
      </div>
      <Drawer open={!!edit} onClose={() => setEdit(null)} title={edit ? String(edit[first]) : ''} subtitle={c.title} width="max-w-md" footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Close</Button><Button variant="brand" onClick={() => { setEdit(null); toast({ tone: 'success', title: 'Pricing rule saved (demo)', body: 'Takes effect on the next search. Logged in the audit trail.' }); }}>Save</Button></>}>
        {edit && (
          <div className="space-y-5">
            <dl className="grid grid-cols-2 gap-4 text-sm">{Object.entries(edit).map(([k, v]) => <div key={k}><dt className="text-xs text-ink-faint">{k}</dt><dd className="font-medium">{typeof v === 'number' ? npr(v) : v}</dd></div>)}</dl>
            <div className="flex items-center justify-between rounded-xl bg-mist p-3 text-sm"><span className="font-semibold">{c.toggleLabel}</span><Switch label={c.toggleLabel} checked={edit.Status === 'Active'} onChange={() => {}} /></div>
            <label className="block text-sm font-semibold">Markup<div className="mt-1.5 flex gap-2"><Select className="w-32"><option>Percent</option><option>Fixed</option></Select><Input defaultValue="3.0" /></div></label>
            <Notice tone="info">Markup changes above 1 percentage point need a second approver (Finance).</Notice>
          </div>
        )}
      </Drawer>
    </>
  );
}
