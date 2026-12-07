import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, ArrowUpRight, Bus, Download, Globe2, Hotel, Mountain, Plane, Smartphone, Timer, TrendingUp } from 'lucide-react';
import { AreaChart, BarChart, Donut } from '../../ds/charts';
import { Badge, Button, Card, cx, DataTable, npr, Progress, SectionHead, Segmented, Select, Status, useToast, type Column } from '../../ds/ui';
import { AGENCY, APPROVALS, B_BOOKINGS, COMM30, DAYS, SALES30, SUB_AGENTS, type B2BBooking } from '../../data/business';
import { B, usePersona } from './BusinessApp';

export function BHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><h1 className="text-[26px] font-bold tracking-tight">{title}</h1>{sub && <p className="mt-1 text-sm text-ink-soft">{sub}</p>}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
export function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: ReactNode; tone?: 'up' | 'warn' }) {
  return (
    <Card className="p-4">
      <p className="text-[12px] font-semibold text-ink-faint">{label}</p>
      <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-tight">{value}</p>
      {sub && <p className={cx('mt-1 flex items-center gap-1 text-xs', tone === 'up' ? 'font-semibold text-leaf-600' : tone === 'warn' ? 'font-semibold text-marigold-700' : 'text-ink-faint')}>{tone === 'up' && <ArrowUpRight className="h-3.5 w-3.5" />}{sub}</p>}
    </Card>
  );
}

const QUICK = [['Flight', Plane], ['International', Globe2], ['Bus', Bus], ['Hotel', Hotel], ['eSIM', Smartphone], ['Tour', Mountain]] as const;

export function Overview() {
  const { persona } = usePersona();
  if (persona === 'company') return <CompanyOverview />;
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const avail = AGENCY.creditLimit - AGENCY.creditUsed;
  const recent = B_BOOKINGS.slice(0, 6);
  return (
    <>
      <BHead title="Namaste, Ramesh" sub="Himal Treks & Travels · Gold tier · prices shown are your net fares with your markup on top." />
      <div className="grid gap-6 xl:grid-cols-[1.25fr_1fr]">
        {/* money card */}
        <div className="relative overflow-hidden rounded-3xl bg-brand-900 p-6 text-white">
          <svg viewBox="0 0 400 200" className="absolute -right-10 -top-10 h-64 w-96 opacity-10" aria-hidden><path d="M0 200 L120 60 L180 130 L260 30 L400 200Z" fill="#fff" /></svg>
          <div className="relative grid gap-6 sm:grid-cols-2">
            <div>
              <p className="text-sm text-white/60">Wallet balance</p>
              <p className="mt-1 font-mono text-4xl font-semibold tracking-tight">{npr(AGENCY.wallet)}</p>
              <p className="mt-1 text-sm text-white/60">Last top-up {npr(200000)} · 2 days ago</p>
              <div className="mt-5 flex gap-2"><Link to={B('/wallet?topup=1')}><Button variant="primary" size="sm">Top up</Button></Link><Link to={B('/wallet')}><Button size="sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white">Statement</Button></Link></div>
            </div>
            <div className="rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10">
              <div className="flex items-center justify-between text-sm"><span className="text-white/70">Credit line</span><Badge tone="dark">Due {AGENCY.creditDue}</Badge></div>
              <p className="mt-2 font-mono text-xl font-semibold">{npr(avail)} <span className="text-sm font-normal text-white/50">available</span></p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-marigold-400" style={{ width: `${(AGENCY.creditUsed / AGENCY.creditLimit) * 100}%` }} /></div>
              <p className="mt-2 flex justify-between text-xs text-white/55"><span>{npr(AGENCY.creditUsed)} used</span><span>{npr(AGENCY.creditLimit)} limit</span></p>
            </div>
          </div>
        </div>
        {/* quick book */}
        <Card>
          <SectionHead title="Quick book" sub="Search live inventory at your net rates" />
          <div className="mt-4 grid grid-cols-3 gap-2">
            {QUICK.map(([l, I]) => <Link key={l} to={B(`/book?p=${l}`)} className="flex flex-col items-center gap-2 rounded-2xl p-3 text-center text-[13px] font-semibold ring-1 ring-line transition hover:bg-brand-50 hover:ring-brand-200"><I className="h-5 w-5 text-brand-700" />{l}</Link>)}
          </div>
          <div className="mt-4 space-y-2">
            <Link to={B('/bookings')} className="flex items-center gap-3 rounded-xl bg-marigold-50 px-3 py-2.5 text-[13px] text-marigold-800 ring-1 ring-marigold-200"><Timer className="h-4 w-4" /><span className="flex-1"><b>1 hold</b> expires in 14 min · pay to issue</span><ArrowRight className="h-4 w-4" /></Link>
            <Link to={B('/invoices')} className="flex items-center gap-3 rounded-xl bg-sky-50 px-3 py-2.5 text-[13px] text-sky-700 ring-1 ring-sky-100"><AlertTriangle className="h-4 w-4" /><span className="flex-1">November invoice {npr(1842300)} due 15 Dec</span><ArrowRight className="h-4 w-4" /></Link>
          </div>
        </Card>
      </div>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Sales · 30 days" value={npr(sum(SALES30), { compact: true })} sub="12.4% vs last month" tone="up" />
        <Stat label="Bookings · 30 days" value="412" sub="31 by sub-agents" />
        <Stat label="Commission earned" value={npr(sum(COMM30))} sub="Credited on ticketing" tone="up" />
        <Stat label="Refunds in progress" value="3" sub={`${npr(28400)} to come back`} tone="warn" />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <SectionHead title="Sales & commission" sub="Daily, last 30 days" action={<Link to={B('/reports')} className="text-[13px] font-semibold text-brand-700 hover:underline">Reports →</Link>} />
          <div className="mt-4"><AreaChart label="Daily sales and commission" labels={DAYS} series={[{ name: 'Sales', data: SALES30 }, { name: 'Commission', data: COMM30.map((c) => c * 8), color: '#E99A16', dashed: true }]} format={(v) => npr(v)} height={220} /></div>
        </Card>
        <Card>
          <SectionHead title="Sub-agents & branches" sub="This month" action={<Link to={B('/sub-agents')} className="text-[13px] font-semibold text-brand-700 hover:underline">Manage →</Link>} />
          <ul className="mt-4 space-y-4">{SUB_AGENTS.map((s) => <li key={s.name}><div className="flex justify-between text-[13px]"><b>{s.name}</b><span className="font-mono">{npr(s.gmv, { compact: true })}</span></div><Progress value={s.credit ? (s.used / s.credit) * 100 : 0} tone={s.used / s.credit > 0.9 ? 'rhodo' : 'brand'} className="mt-1.5" /><p className="mt-1 text-[11px] text-ink-faint">{npr(s.used)} of {npr(s.credit)} credit used · {s.status}</p></li>)}</ul>
        </Card>
      </div>
      <Card pad={false} className="mt-6">
        <div className="flex items-center justify-between p-4"><p className="font-bold">Latest bookings</p><Link to={B('/bookings')} className="text-[13px] font-semibold text-brand-700 hover:underline">All bookings →</Link></div>
        <table className="w-full text-[13px]"><tbody>{recent.map((b) => (
          <tr key={b.ref} className="border-t border-line"><td className="py-2.5 pl-4 font-mono text-xs font-semibold">{b.ref}</td><td className="py-2.5"><b className="block font-medium">{b.route}</b><span className="text-xs text-ink-faint">{b.customer} · by {b.agent}</span></td><td className="hidden py-2.5 sm:table-cell"><Status>{b.status}</Status></td><td className="hidden py-2.5 text-right font-mono md:table-cell">{npr(b.sell)}</td><td className="py-2.5 pr-4 text-right font-mono text-leaf-600">+{npr(b.commission)}</td></tr>
        ))}</tbody></table>
      </Card>
    </>
  );
}

function CompanyOverview() {
  return (
    <>
      <BHead title="Kathmandu Corporate Travel" sub="Company account · monthly invoicing · 3 trips waiting for your approval." actions={<Link to={B('/book')}><Button variant="brand">Book a trip</Button></Link>} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Spend this month" value={npr(612400)} sub="Invoiced on the 1st" />
        <Stat label="Trips" value="48" sub="6 out of policy" tone="warn" />
        <Stat label="Credit available" value={npr(588000)} sub="Limit NPR 10 L" />
        <Stat label="Avg. lead time" value="9.4 days" sub="Policy: 3+ days" tone="up" />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card pad={false}>
          <div className="flex items-center justify-between p-4"><p className="font-bold">Waiting for your approval</p><Link to={B('/approvals')} className="text-[13px] font-semibold text-brand-700 hover:underline">Review all →</Link></div>
          <ul className="divide-y divide-line border-t border-line">{APPROVALS.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]"><span className="min-w-0 flex-1"><b className="block">{a.traveller} · {a.trip}</b><span className="text-xs text-marigold-700">{a.policy}</span></span><span className="font-mono">{npr(a.cost)}</span><Badge tone="warning">{a.level} level</Badge></li>)}</ul>
        </Card>
        <Card><SectionHead title="Spend by department" /><div className="mt-4"><Donut label="Spend by department" data={[{ label: 'Sales', value: 38 }, { label: 'Engineering', value: 24 }, { label: 'Finance', value: 14 }, { label: 'Operations', value: 24 }]} /></div></Card>
      </div>
    </>
  );
}

/* ================================================================== reports */

export function Reports() {
  const toast = useToast();
  const [range, setRange] = useState('30');
  const [product, setProduct] = useState('All');
  const rows = B_BOOKINGS.filter((b) => product === 'All' || b.product === product);
  const by = (p: string) => B_BOOKINGS.filter((b) => b.product === p).reduce((a, b) => a + b.sell, 0);
  const cols: Column<B2BBooking>[] = [
    { key: 'ref', header: 'Ref', cell: (b) => <span className="font-mono text-xs">{b.ref}</span> },
    { key: 'product', header: 'Product', cell: (b) => b.product, hideOn: 'md' },
    { key: 'route', header: 'Itinerary', cell: (b) => b.route },
    { key: 'agent', header: 'Booked by', cell: (b) => b.subAgent ?? b.agent, hideOn: 'lg' },
    { key: 'net', header: 'Net', align: 'right', cell: (b) => <span className="font-mono">{npr(b.net)}</span>, sort: (b) => b.net, hideOn: 'sm' },
    { key: 'sell', header: 'Sold', align: 'right', cell: (b) => <span className="font-mono">{npr(b.sell)}</span>, sort: (b) => b.sell },
    { key: 'margin', header: 'Your margin', align: 'right', cell: (b) => <span className="font-mono text-leaf-600">{npr(b.sell - b.net + b.commission)}</span>, sort: (b) => b.sell - b.net + b.commission },
  ];
  return (
    <>
      <BHead title="Reports" sub="Sales, margin and staff performance. Exports include only your agency and its sub-agents." actions={<><Segmented size="sm" value={range} onChange={setRange} items={[{ value: '7', label: '7 d' }, { value: '30', label: '30 d' }, { value: 'q', label: 'Quarter' }]} /><Button size="sm" variant="dark" onClick={() => toast({ tone: 'success', title: 'Report CSV exported (demo)' })}><Download className="h-3.5 w-3.5" />Export CSV</Button></>} />
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2"><SectionHead title="Sales by product" /><div className="mt-5"><BarChart label="Sales by product" data={['Flight', 'Intl flight', 'Bus', 'Hotel', 'eSIM', 'Tour'].map((p, i) => ({ label: p.replace(' flight', ''), value: by(p), color: ['#138A85', '#2F8FC4', '#E99A16', '#5A52D5', '#D23B48', '#6B7784'][i] }))} format={(v) => npr(v, { compact: true })} height={210} /></div></Card>
        <Card><SectionHead title="By staff member" /><div className="mt-4"><BarChart horizontal label="Sales by staff" data={[{ label: 'Sunita K.', value: 1_840_000 }, { label: 'Dipesh M.', value: 1_210_000 }, { label: 'Ramesh G.', value: 640_000 }, { label: 'Pokhara branch', value: 820_000, color: '#E99A16' }]} format={(v) => npr(v, { compact: true })} /></div></Card>
      </div>
      <Card pad={false} className="mt-6">
        <div className="flex items-center justify-between p-4"><p className="font-bold">Booking detail</p><Select value={product} onChange={(e) => setProduct(e.target.value)} className="h-9 w-44 rounded-lg" aria-label="Product">{['All', 'Flight', 'Intl flight', 'Bus', 'Hotel', 'eSIM', 'Tour'].map((p) => <option key={p}>{p}</option>)}</Select></div>
        <DataTable rows={rows} columns={cols} rowKey={(b) => b.ref} dense pageSize={10} />
      </Card>
    </>
  );
}

/* ================================================================== commissions */

export function Commissions() {
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  return (
    <>
      <BHead title="Commissions" sub="What YatraHyve pays you on top of your own markup. Credited to your wallet when a ticket or voucher is issued; reversed if it’s refunded." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Earned · 30 days" value={npr(sum(COMM30))} sub="12.1% vs last month" tone="up" />
        <Stat label="Pending (not yet issued)" value={npr(8_420)} sub="Holds and confirmations" />
        <Stat label="Reversed on refunds" value={`−${npr(2_310)}`} sub="3 bookings" />
        <Stat label="Your markup earned" value={npr(96_400)} sub={`Default ${AGENCY.markup} on net`} />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_1.4fr]">
        <Card>
          <SectionHead title="Your rates (Gold tier)" sub="Set by YatraHyve; read-only" />
          <ul className="mt-4 divide-y divide-line text-sm">{[['Domestic flights', '3.8% of net · cap NPR 800'], ['International flights', '1.5% of base'], ['Bus', 'NPR 60 per seat'], ['Hotels', '8% of room total (from 1 Jan)'], ['eSIM', '10% of retail'], ['Tours', '7.5% (pending)']].map(([p, r]) => <li key={p} className="flex justify-between py-2.5"><span className="font-semibold">{p}</span><span className="font-mono text-ink-soft">{r}</span></li>)}</ul>
          <p className="mt-4 flex items-center gap-2 rounded-xl bg-leaf-50 p-3 text-xs text-leaf-700"><TrendingUp className="h-4 w-4" />NPR 1.2 crore more this quarter moves you to Platinum (4.2% on domestic).</p>
        </Card>
        <Card pad={false}>
          <div className="p-4"><p className="font-bold">Commission statement</p></div>
          <table className="w-full text-[13px]"><thead><tr className="border-y border-line text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint"><th className="px-4 py-2.5">Booking</th><th className="px-4 py-2.5">Product</th><th className="hidden px-4 py-2.5 sm:table-cell">Status</th><th className="px-4 py-2.5 text-right">Commission</th></tr></thead>
            <tbody>{B_BOOKINGS.slice(0, 10).map((b) => <tr key={b.ref} className="border-b border-line last:border-0"><td className="px-4 py-2.5 font-mono text-xs">{b.ref}</td><td className="px-4 py-2.5">{b.product}</td><td className="hidden px-4 py-2.5 sm:table-cell"><Status>{b.status === 'Refunded' || b.status === 'Cancelled' ? 'Reversed' : b.status === 'Held' ? 'Pending' : 'Credited'}</Status></td><td className={cx('px-4 py-2.5 text-right font-mono', b.status === 'Refunded' || b.status === 'Cancelled' ? 'text-rhodo-600' : 'text-leaf-600')}>{b.status === 'Refunded' || b.status === 'Cancelled' ? '−' : '+'}{npr(b.commission)}</td></tr>)}</tbody></table>
        </Card>
      </div>
    </>
  );
}
