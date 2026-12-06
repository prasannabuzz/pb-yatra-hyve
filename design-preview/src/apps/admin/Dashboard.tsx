import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, Download, RefreshCw } from 'lucide-react';
import { AreaChart, BarChart, Donut, Sparkline } from '../../ds/charts';
import { Badge, Button, Card, cx, npr, num, SectionHead, Segmented, Status, useToast } from '../../ds/ui';
import { ALERTS, BOOKINGS, DAYS30, KPI, PRODUCT_MIX, SUPPLIERS } from '../../data/admin';
import { A, PageHeader } from './AdminApp';

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

export function Kpi({ label, value, delta, spark, color = '#138A85', hint }: { label: string; value: string; delta?: number; spark?: number[]; color?: string; hint?: string }) {
  return (
    <Card className="flex flex-col gap-2 p-4">
      <p className="text-[12px] font-semibold text-ink-faint">{label}</p>
      <div className="flex items-end justify-between gap-2">
        <p className="font-mono text-[22px] font-semibold tracking-tight text-ink">{value}</p>
        {spark && <Sparkline data={spark} color={color} className="h-8 w-20" />}
      </div>
      {delta !== undefined ? (
        <p className={cx('flex items-center gap-1 text-xs font-semibold', delta >= 0 ? 'text-leaf-600' : 'text-rhodo-600')}>
          {delta >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}{Math.abs(delta).toFixed(1)}% <span className="font-medium text-ink-faint">vs previous 30 days</span>
        </p>
      ) : hint ? <p className="text-xs text-ink-faint">{hint}</p> : null}
    </Card>
  );
}

export default function Dashboard() {
  const [range, setRange] = useState<'7' | '30' | '90'>('30');
  const toast = useToast();
  const nav = useNavigate();
  const n = range === '7' ? 7 : 30;
  const gmv = KPI.gmv.slice(-n), prev = KPI.gmvPrev.slice(-n);
  const attention = BOOKINGS.filter((b) => ['Ticketing failed', 'Held', 'Payment pending', 'Cancellation requested', 'Refund pending'].includes(b.status)).slice(0, 6);
  return (
    <>
      <PageHeader title="Good afternoon, Prasanna" sub="Operations across every product, market and channel. Nepal time." actions={
        <>
          <Segmented size="sm" value={range} onChange={setRange} items={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
          <Button size="sm" onClick={() => toast({ tone: 'info', title: 'Dashboard refreshed' })}><RefreshCw className="h-3.5 w-3.5" />Refresh</Button>
          <Button size="sm" variant="dark" onClick={() => toast({ tone: 'success', title: 'Export queued (demo)' })}><Download className="h-3.5 w-3.5" />Export</Button>
        </>
      } />

      {/* attention strip */}
      <div className="mb-6 flex flex-wrap gap-2">
        {ALERTS.map((a) => (
          <Link key={a.t} to={A(a.to)} className={cx('flex items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-medium ring-1 ring-inset transition hover:shadow-sm', a.tone === 'danger' ? 'bg-rhodo-50 text-rhodo-700 ring-rhodo-100' : 'bg-marigold-50 text-marigold-700 ring-marigold-200')}>
            <AlertTriangle className="h-4 w-4" /><b className="tabular">{a.n}</b> {a.t}<ArrowRight className="h-3.5 w-3.5 opacity-60" />
          </Link>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi label="Gross booking value" value={npr(sum(gmv), { compact: true })} delta={((sum(gmv) - sum(prev)) / sum(prev)) * 100} spark={gmv} />
        <Kpi label="Bookings" value={num(sum(KPI.bookings.slice(-n)))} delta={8.4} spark={KPI.bookings.slice(-n)} color="#2F8FC4" />
        <Kpi label="Net margin" value={npr(sum(gmv) * 0.046, { compact: true })} delta={3.1} spark={gmv.map((g) => g * 0.046)} color="#E99A16" />
        <Kpi label="Search → paid" value="3.4%" delta={-0.6} spark={KPI.conversion.slice(-n)} color="#5A52D5" />
        <Kpi label="Ticketing success" value="98.6%" hint="2 failures in 24 h · all retried" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.7fr_1fr]">
        <Card>
          <SectionHead title="Gross booking value" sub={`Daily, last ${n} days, against the previous period`} action={<div className="flex gap-3 text-xs text-ink-soft"><span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-brand-500" />This period</span><span className="flex items-center gap-1.5"><span className="h-0 w-3 border-t-2 border-dashed border-ink-faint" />Previous</span></div>} />
          <div className="mt-4"><AreaChart label="Gross booking value by day" labels={DAYS30.slice(-n)} series={[{ name: 'This period', data: gmv }, { name: 'Previous', data: prev, color: '#9AA5B1', dashed: true }]} format={(v) => npr(v)} height={240} /></div>
        </Card>
        <Card>
          <SectionHead title="Product mix" sub="Share of bookings" />
          <div className="mt-5"><Donut label="Bookings by product" data={PRODUCT_MIX} center={<><span className="font-mono text-xl font-semibold">{num(sum(KPI.bookings.slice(-n)))}</span><span className="text-[11px] text-ink-faint">bookings</span></>} /></div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.7fr_1fr]">
        <Card pad={false}>
          <div className="p-5 pb-3"><SectionHead title="Needs attention" sub="Bookings that can't progress without someone" action={<Link to={A('/bookings')} className="text-[13px] font-semibold text-brand-700 hover:underline">Open queue →</Link>} /></div>
          <table className="w-full text-[13px]">
            <tbody>
              {attention.map((b) => (
                <tr key={b.ref} onClick={() => nav(A(`/bookings?open=${b.ref}`))} className="cursor-pointer border-t border-line hover:bg-cloud">
                  <td className="py-2.5 pl-5 font-mono text-xs font-semibold">{b.ref}</td>
                  <td className="hidden py-2.5 sm:table-cell">{b.product}</td>
                  <td className="py-2.5"><span className="block font-medium">{b.route}</span><span className="text-xs text-ink-faint">{b.customer}</span></td>
                  <td className="py-2.5"><Status>{b.status}</Status></td>
                  <td className="hidden py-2.5 text-right font-mono tabular md:table-cell">{npr(b.amount)}</td>
                  <td className="py-2.5 pr-5 text-right text-xs text-ink-faint">{b.created}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card>
          <SectionHead title="Supplier health" sub="Last 60 minutes" action={<Link to={A('/suppliers')} className="text-[13px] font-semibold text-brand-700 hover:underline">All →</Link>} />
          <ul className="mt-4 space-y-3">
            {SUPPLIERS.slice(0, 6).map((s) => (
              <li key={s.name} className="flex items-center gap-3">
                <span className={cx('h-2 w-2 shrink-0 rounded-full', s.status === 'Operational' ? 'bg-leaf-500' : s.status === 'Degraded' ? 'bg-marigold-500' : 'bg-rhodo-500')} />
                <span className="min-w-0 flex-1"><b className="block truncate text-[13px]">{s.name}</b><span className="text-[11px] text-ink-faint">{s.status === 'Down' ? 'No successful calls · 14 min' : `${s.latency} ms p50 · ${s.errors}% errors`}</span></span>
                <Sparkline data={s.spark} className="h-6 w-16" color={s.status === 'Operational' ? '#23935B' : s.status === 'Degraded' ? '#E99A16' : '#D23B48'} fill={false} />
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <SectionHead title="Revenue by channel" sub="Net margin, this period" />
          <div className="mt-5"><BarChart label="Margin by channel" data={[{ label: 'Web', value: 1840000 }, { label: 'App', value: 1210000 }, { label: 'B2B agencies', value: 2260000, color: '#E99A16' }, { label: 'Public API', value: 420000, color: '#2F8FC4' }, { label: 'Storefronts', value: 610000, color: '#5A52D5' }, { label: 'Corporate', value: 880000, color: '#6B7784' }]} format={(v) => npr(v, { compact: true })} height={200} /></div>
        </Card>
        <Card>
          <SectionHead title="Top routes" sub="Domestic, by bookings" />
          <div className="mt-4"><BarChart horizontal label="Top routes" data={[{ label: 'KTM → PKR', value: 1284 }, { label: 'KTM → BWA', value: 802 }, { label: 'KTM → BIR', value: 655 }, { label: 'PKR → KTM', value: 590 }, { label: 'KTM → BHR', value: 341 }]} /></div>
          <p className="mt-4 flex items-center gap-2 text-xs text-ink-faint"><Badge tone="info">Insight</Badge>KTM → BWA up 22% since Lumbini festival fares.</p>
        </Card>
      </div>
    </>
  );
}
