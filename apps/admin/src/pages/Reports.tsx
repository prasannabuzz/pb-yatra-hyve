/**
 * Reports & analytics (3.2): sales by period, product, route, supplier, agency and channel; commissions,
 * cancellation and refund rates, conversion and payments. Every table downloads as CSV.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Ban, CircleDollarSign, Download, HandCoins, Percent, ShoppingBag, Undo2 } from 'lucide-react';
import {
  CHANNEL_LABELS,
  CHANNELS,
  PRODUCT_LABELS,
  PRODUCT_TYPES,
  type ReportExport,
  type SalesMetrics,
  type SalesRates,
  type SalesReport,
  type SalesRow,
} from '@yatrahyve/shared';
import { download, get, npr, nprCompact } from '../api';
import { BarChart, Donut, HBarList, SERIES } from '../components/charts';
import { addDaysISO, todayNPT } from '../lib/dates';
import { Btn, DataTable, EmptyNote, ErrorNote, Loading, PageHeader, Panel, SelectSm, StatCard, Tabs, type Column } from '../ui';
import { Gateway } from './Payments';

type Tab = 'overview' | 'products' | 'routes' | 'suppliers' | 'agencies' | 'cancellations' | 'conversion' | 'payments';
const TAB_EXPORT: Record<Tab, ReportExport> = { overview: 'series', products: 'products', routes: 'routes', suppliers: 'suppliers', agencies: 'agencies', cancellations: 'products', conversion: 'funnel', payments: 'payments' };

const delta = (a: number, b: number) => (b ? ((a - b) / b) * 100 : null);
export const pctf = (n: number | null | undefined) => (n == null ? '—' : `${(n * 100).toFixed(1)}%`);
const int = (n: number) => n.toLocaleString('en-IN');

/** Named windows, worked out from today (Nepal time). */
function preset(name: string): { from: string; to: string } | null {
  const today = todayNPT();
  const first = `${today.slice(0, 7)}-01`;
  switch (name) {
    case '7d':
      return { from: addDaysISO(today, -6), to: today };
    case '30d':
      return { from: addDaysISO(today, -29), to: today };
    case '90d':
      return { from: addDaysISO(today, -89), to: today };
    case '12m':
      return { from: addDaysISO(today, -364), to: today };
    case 'month':
      return { from: first, to: today };
    case 'lastMonth': {
      const end = addDaysISO(first, -1);
      return { from: `${end.slice(0, 7)}-01`, to: end };
    }
    default:
      return null;
  }
}
const PRESETS: [string, string][] = [
  ['7d', '7 days'],
  ['30d', '30 days'],
  ['90d', '90 days'],
  ['month', 'This month'],
  ['lastMonth', 'Last month'],
  ['12m', '12 months'],
  ['custom', 'Custom'],
];

/** Shared columns for the sales tables (products, routes, agencies, channels). */
function salesColumns<T extends SalesRow>(first: Column<T>): Column<T>[] {
  return [
    first,
    { key: 'b', label: 'Bookings', className: 'text-right', sort: (x) => x.bookings, render: (x) => <span className="tabular">{int(x.bookings)}</span> },
    { key: 's', label: 'Sold', className: 'text-right', sort: (x) => x.sold, render: (x) => <span className="tabular">{int(x.sold)}</span> },
    { key: 'cv', label: 'Conversion', className: 'hidden text-right lg:table-cell', sort: (x) => x.conversion ?? -1, render: (x) => <span className="tabular">{pctf(x.conversion)}</span> },
    { key: 'gbv', label: 'GBV', className: 'text-right', sort: (x) => x.gbv, render: (x) => <span className="font-semibold tabular">{npr(x.gbv)}</span> },
    { key: 'nr', label: 'Net revenue', className: 'text-right', sort: (x) => x.netRevenue, render: (x) => <span className="tabular">{npr(x.netRevenue)}</span> },
    { key: 'cm', label: 'Commission', className: 'hidden text-right xl:table-cell', sort: (x) => x.supplierCommission + x.agencyCommission, render: (x) => <span className="tabular" title={`Supplier ${npr(x.supplierCommission)} · agency ${npr(x.agencyCommission)}`}>{npr(x.supplierCommission + x.agencyCommission)}</span> },
    { key: 'cr', label: 'Cancel rate', className: 'hidden text-right xl:table-cell', sort: (x) => x.cancellationRate ?? -1, render: (x) => <span className="tabular">{pctf(x.cancellationRate)}</span> },
    { key: 'rr', label: 'Refund rate', className: 'hidden text-right 2xl:table-cell', sort: (x) => x.refundRate ?? -1, render: (x) => <span className="tabular">{pctf(x.refundRate)}</span> },
  ];
}

function Kpis({ t, p }: { t: SalesMetrics & SalesRates; p: SalesMetrics & SalesRates }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
      <StatCard label="Gross booking value" value={nprCompact(t.gbv)} icon={<CircleDollarSign className="h-4 w-4" />} delta={delta(t.gbv, p.gbv)} hint="vs previous period" />
      <StatCard label="Net revenue" value={nprCompact(t.netRevenue)} icon={<HandCoins className="h-4 w-4" />} tone="success" delta={delta(t.netRevenue, p.netRevenue)} hint={`margin ${pctf(t.margin)}`} />
      <StatCard label="Commissions" value={nprCompact(t.supplierCommission + t.agencyCommission)} icon={<Percent className="h-4 w-4" />} tone="info" hint={`supplier ${nprCompact(t.supplierCommission)} · agency ${nprCompact(t.agencyCommission)}`} />
      <StatCard label="Sold bookings" value={int(t.sold)} icon={<ShoppingBag className="h-4 w-4" />} tone="brand" delta={delta(t.sold, p.sold)} hint={`of ${int(t.bookings)} · ${pctf(t.conversion)}`} />
      <StatCard label="Cancellation rate" value={pctf(t.cancellationRate)} icon={<Ban className="h-4 w-4" />} tone="warning" hint={`${int(t.cancellations)} of ${int(t.sold)} sold`} />
      <StatCard label="Refunds" value={nprCompact(t.refundAmount)} icon={<Undo2 className="h-4 w-4" />} tone="neutral" hint={`${pctf(t.refundRate)} of GBV · ${nprCompact(t.refundsPaid)} paid`} />
    </div>
  );
}

function Section({ title, subtitle, children, onExport }: { title: string; subtitle?: string; children: ReactNode; onExport?: () => void }) {
  return (
    <Panel
      title={title}
      subtitle={subtitle}
      flush
      actions={
        onExport && (
          <Btn size="sm" variant="secondary" onClick={onExport}>
            <Download className="h-3.5 w-3.5" /> CSV
          </Btn>
        )
      }
    >
      {children}
    </Panel>
  );
}

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') ?? 'overview') as Tab;
  const range = params.get('range') ?? '30d';
  const window = preset(range) ?? { from: params.get('from') ?? addDaysISO(todayNPT(), -29), to: params.get('to') ?? todayNPT() };
  const granularity = params.get('granularity') ?? '';
  const product = params.get('product') ?? '';
  const channel = params.get('channel') ?? '';
  const [r, setR] = useState<SalesReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const qs = new URLSearchParams({ from: window.from, to: window.to });
  if (granularity) qs.set('granularity', granularity);
  if (product) qs.set('product', product);
  if (channel) qs.set('channel', channel);
  const query = qs.toString();

  useEffect(() => {
    setR(null);
    setErr(null);
    get<SalesReport>(`/reports?${query}`)
      .then(setR)
      .catch((e) => setErr(e.message));
  }, [query]);

  const set = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p);
  };
  const exportView = async (view: ReportExport) => {
    setBusy(true);
    try {
      await download(`/reports/export?view=${view}&${query}`, `yatrahyve-${view}.csv`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports & analytics"
        subtitle="Sales by product, route, supplier and agency; commissions, cancellations, refunds and conversion. Figures are by booking date (Nepal time)."
        actions={
          <Btn variant="secondary" onClick={() => exportView(TAB_EXPORT[tab])} disabled={!r} loading={busy}>
            <Download className="h-4 w-4" /> Export this tab
          </Btn>
        }
      />

      <Panel>
        <div className="flex flex-wrap items-end gap-3">
          <SelectSm label="Date range" value={range} onChange={(v) => set(v === 'custom' ? { range: v, from: window.from, to: window.to } : { range: v === '30d' ? '' : v, from: '', to: '' })}>
            {PRESETS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </SelectSm>
          {range === 'custom' && (
            <>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-ink-soft">
                From
                <input type="date" value={window.from} max={window.to} onChange={(e) => e.target.value && set({ from: e.target.value })} className="h-9 rounded-lg border border-line-strong px-2 text-sm text-ink" />
              </label>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-ink-soft">
                To
                <input type="date" value={window.to} min={window.from} onChange={(e) => e.target.value && set({ to: e.target.value })} className="h-9 rounded-lg border border-line-strong px-2 text-sm text-ink" />
              </label>
            </>
          )}
          <SelectSm label="Group by" value={granularity} onChange={(v) => set({ granularity: v })}>
            <option value="">Group: automatic</option>
            <option value="day">By day</option>
            <option value="week">By week</option>
            <option value="month">By month</option>
          </SelectSm>
          <SelectSm label="Product" value={product} onChange={(v) => set({ product: v })}>
            <option value="">All products</option>
            {PRODUCT_TYPES.map((p) => (
              <option key={p} value={p}>
                {PRODUCT_LABELS[p]}
              </option>
            ))}
          </SelectSm>
          <SelectSm label="Channel" value={channel} onChange={(v) => set({ channel: v })}>
            <option value="">All channels</option>
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {CHANNEL_LABELS[c]}
              </option>
            ))}
          </SelectSm>
          {r && (
            <span className="ml-auto text-xs text-ink-faint">
              {r.period.from} to {r.period.to} · {r.period.days} day{r.period.days === 1 ? '' : 's'} · by {r.period.granularity}
            </span>
          )}
        </div>
      </Panel>

      <ErrorNote msg={err} />
      {!r ? (
        err ? null : <Loading rows={8} />
      ) : (
        <>
          <Kpis t={r.totals} p={r.previous} />
          <Tabs
            value={tab}
            onChange={(v) => set({ tab: v === 'overview' ? '' : v })}
            tabs={[
              { value: 'overview' as Tab, label: 'Overview' },
              { value: 'products' as Tab, label: 'Products & channels' },
              { value: 'routes' as Tab, label: 'Routes', count: r.routes.length },
              { value: 'suppliers' as Tab, label: 'Suppliers', count: r.suppliers.length },
              { value: 'agencies' as Tab, label: 'Agencies', count: r.agencies.length },
              { value: 'cancellations' as Tab, label: 'Cancellations & refunds' },
              { value: 'conversion' as Tab, label: 'Conversion' },
              { value: 'payments' as Tab, label: 'Payments' },
            ]}
          />
          {tab === 'overview' && <Overview r={r} onExport={() => exportView('series')} />}
          {tab === 'products' && (
            <div className="space-y-4">
              <Section title="Sales by product" onExport={() => exportView('products')}>
                <SalesTable rows={r.products} first={{ key: 'k', label: 'Product', hideOnCard: true, sort: (x) => x.label, render: (x) => <b>{x.label}</b> }} />
              </Section>
              <Section title="Sales by channel" subtitle="Consumer website and app, and agencies" onExport={() => exportView('channels')}>
                <SalesTable rows={r.channels} first={{ key: 'k', label: 'Channel', hideOnCard: true, sort: (x) => x.label, render: (x) => <b>{x.label}</b> }} />
              </Section>
            </div>
          )}
          {tab === 'routes' && (
            <Section title="Sales by route" subtitle="Outbound flight sector, or bus cities" onExport={() => exportView('routes')}>
              <SalesTable
                rows={r.routes}
                first={{ key: 'k', label: 'Route', hideOnCard: true, sort: (x) => x.label, render: (x) => <span><b>{x.label}</b> <span className="ml-1 rounded bg-sky-50 px-1.5 text-[10px] font-bold uppercase text-sky-700">{PRODUCT_LABELS[x.productType]}</span></span> }}
              />
            </Section>
          )}
          {tab === 'suppliers' && <Suppliers r={r} onExport={() => exportView('suppliers')} />}
          {tab === 'agencies' && (
            <Section title="Sales by agency" subtitle="Bookings made through the business portal, with the commission each agency earned" onExport={() => exportView('agencies')}>
              {r.agencies.length === 0 ? (
                <EmptyNote>No agency bookings in this period.</EmptyNote>
              ) : (
                <SalesTable rows={r.agencies} first={{ key: 'k', label: 'Agency', hideOnCard: true, sort: (x) => x.label, render: (x) => <span><b>{x.label}</b> <span className="font-mono text-xs text-ink-faint">{x.agencyCode}</span></span> }} />
              )}
            </Section>
          )}
          {tab === 'cancellations' && <Cancellations r={r} />}
          {tab === 'conversion' && <Conversion r={r} onExport={() => exportView('funnel')} />}
          {tab === 'payments' && <Payments r={r} onExport={() => exportView('payments')} />}
        </>
      )}
    </div>
  );
}

function SalesTable<T extends SalesRow>({ rows, first }: { rows: T[]; first: Column<T> }) {
  if (!rows.length) return <EmptyNote>No bookings in this period.</EmptyNote>;
  return <DataTable rows={rows} rowKey={(x) => x.key} initialSort={{ key: 'gbv', dir: 'desc' }} cardTitle={(x) => x.label} columns={salesColumns(first)} />;
}

function Overview({ r, onExport }: { r: SalesReport; onExport: () => void }) {
  const t = r.totals;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Gross booking value" subtitle={`Sold bookings, by ${r.period.granularity}`}>
          <BarChart data={r.series.map((x) => ({ label: x.label, value: x.gbv }))} ariaLabel={`Gross booking value by ${r.period.granularity}`} format={(v) => nprCompact(v).replace('NPR ', '')} height={220} />
        </Panel>
        <Panel title="Net revenue" subtitle="Markup and service fees, less discounts and agency commission">
          <BarChart data={r.series.map((x) => ({ label: x.label, value: x.netRevenue }))} ariaLabel={`Net revenue by ${r.period.granularity}`} color={SERIES[2]} format={(v) => nprCompact(v).replace('NPR ', '')} height={220} />
        </Panel>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_2fr]">
        <Panel title="Where the money goes" subtitle="Gross booking value, split">
          <dl className="space-y-2 text-sm">
            {[
              ['Owed to suppliers (net fares)', t.supplierCost],
              ['YatraHyve net revenue', t.netRevenue],
              ['Agency commission', t.agencyCommission],
              ['Discounts given', t.discounts],
              ['Supplier commission earned', t.supplierCommission],
            ].map(([k, v]) => (
              <div key={k as string} className="flex justify-between gap-3 border-b border-line pb-1.5 last:border-0">
                <dt className="text-ink-soft">{k}</dt>
                <dd className="font-semibold tabular">{npr(v as number)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-ink-faint">Supplier commission is already deducted from the net fare, so it is not added again. Payments received: {npr(t.collected)}.</p>
        </Panel>
        <Section title={`By ${r.period.granularity}`} onExport={onExport}>
          <DataTable
            rows={[...r.series].reverse()}
            rowKey={(x) => x.bucket}
            cardTitle={(x) => x.label}
            columns={[
              { key: 'p', label: 'Period', hideOnCard: true, render: (x) => <b>{x.label}</b> },
              { key: 'b', label: 'Bookings', className: 'text-right', sort: (x) => x.bookings, render: (x) => <span className="tabular">{int(x.bookings)}</span> },
              { key: 's', label: 'Sold', className: 'text-right', sort: (x) => x.sold, render: (x) => <span className="tabular">{int(x.sold)}</span> },
              { key: 'g', label: 'GBV', className: 'text-right', sort: (x) => x.gbv, render: (x) => <span className="font-semibold tabular">{npr(x.gbv)}</span> },
              { key: 'n', label: 'Net revenue', className: 'text-right', sort: (x) => x.netRevenue, render: (x) => <span className="tabular">{npr(x.netRevenue)}</span> },
              { key: 'c', label: 'Cancelled', className: 'hidden text-right lg:table-cell', sort: (x) => x.cancellations, render: (x) => <span className="tabular">{int(x.cancellations)}</span> },
              { key: 'r', label: 'Refunds', className: 'hidden text-right lg:table-cell', sort: (x) => x.refundAmount, render: (x) => <span className="tabular">{npr(x.refundAmount)}</span> },
            ]}
          />
        </Section>
      </div>
    </div>
  );
}

function Suppliers({ r, onExport }: { r: SalesReport; onExport: () => void }) {
  return (
    <Section title="Supplier performance" subtitle="Sales, delivery and API health for each airline and bus operator" onExport={onExport}>
      {r.suppliers.length === 0 ? (
        <EmptyNote>No supplier activity in this period.</EmptyNote>
      ) : (
        <DataTable
          rows={r.suppliers}
          rowKey={(x) => x.provider}
          cardTitle={(x) => x.name}
          initialSort={{ key: 'gbv', dir: 'desc' }}
          columns={[
            { key: 'n', label: 'Supplier', hideOnCard: true, sort: (x) => x.name, render: (x) => <span><b>{x.name}</b><span className="block text-xs text-ink-faint">{x.productType ? PRODUCT_LABELS[x.productType] : '—'} · {x.provider}</span></span> },
            { key: 'b', label: 'Bookings', className: 'text-right', sort: (x) => x.bookings, render: (x) => <span className="tabular">{int(x.bookings)}</span> },
            { key: 'gbv', label: 'GBV', className: 'text-right', sort: (x) => x.gbv, render: (x) => <span className="font-semibold tabular">{npr(x.gbv)}</span> },
            { key: 'h', label: 'Hold success', className: 'text-right', sort: (x) => x.holdSuccessRate ?? -1, render: (x) => <span className="tabular">{pctf(x.holdSuccessRate)}</span> },
            { key: 't', label: 'Ticketing success', className: 'text-right', sort: (x) => x.ticketingSuccessRate ?? -1, render: (x) => <span className="tabular" title={`${x.sold} ticketed of ${x.paid} paid`}>{pctf(x.ticketingSuccessRate)}</span> },
            { key: 'i', label: 'Median issue time', className: 'hidden text-right lg:table-cell', sort: (x) => x.medianIssueSeconds ?? -1, render: (x) => (x.medianIssueSeconds == null ? '—' : `${x.medianIssueSeconds}s`) },
            { key: 'a', label: 'API success', className: 'hidden text-right lg:table-cell', sort: (x) => x.apiSuccessRate ?? -1, render: (x) => <span className="tabular" title={`${x.apiCalls} calls`}>{pctf(x.apiSuccessRate)}</span> },
            { key: 'ms', label: 'API avg', className: 'hidden text-right xl:table-cell', sort: (x) => x.apiAvgMs ?? -1, render: (x) => (x.apiAvgMs == null ? '—' : `${x.apiAvgMs} ms`) },
            { key: 'c', label: 'Cancellations', className: 'hidden text-right xl:table-cell', sort: (x) => x.cancellations, render: (x) => <span className="tabular">{x.cancellations}</span> },
          ]}
        />
      )}
    </Section>
  );
}

function Cancellations({ r }: { r: SalesReport }) {
  const t = r.totals;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="grid grid-cols-2 gap-3">
        <StatCard label="Cancellation requests" value={int(t.cancellations)} tone="warning" hint={`${int(t.cancellationsApproved)} approved`} />
        <StatCard label="Cancellation rate" value={pctf(t.cancellationRate)} tone="warning" hint="of sold bookings" />
        <StatCard label="Refunds raised" value={int(t.refunds)} tone="info" hint={npr(t.refundAmount)} />
        <StatCard label="Refund rate" value={pctf(t.refundRate)} tone="neutral" hint={`${npr(t.refundsPaid)} paid out`} />
      </div>
      <Panel title="Reasons given">
        {r.cancellationReasons.length === 0 ? (
          <p className="text-sm text-ink-faint">No cancellations in this period.</p>
        ) : (
          <HBarList color={SERIES[1]} rows={r.cancellationReasons.map((x) => ({ key: x.reason, label: x.reason, value: x.count }))} />
        )}
      </Panel>
      <Panel title="Cancellation and refund rate by product" className="xl:col-span-2" flush>
        <DataTable
          rows={r.products}
          rowKey={(x) => x.key}
          cardTitle={(x) => x.label}
          columns={[
            { key: 'p', label: 'Product', hideOnCard: true, render: (x) => <b>{x.label}</b> },
            { key: 's', label: 'Sold', className: 'text-right', render: (x) => <span className="tabular">{int(x.sold)}</span> },
            { key: 'c', label: 'Cancellations', className: 'text-right', render: (x) => <span className="tabular">{int(x.cancellations)}</span> },
            { key: 'cr', label: 'Cancel rate', className: 'text-right', sort: (x) => x.cancellationRate ?? -1, render: (x) => <span className="tabular">{pctf(x.cancellationRate)}</span> },
            { key: 'ra', label: 'Refunded', className: 'text-right', render: (x) => <span className="tabular">{npr(x.refundAmount)}</span> },
            { key: 'rr', label: 'Refund rate', className: 'text-right', sort: (x) => x.refundRate ?? -1, render: (x) => <span className="tabular">{pctf(x.refundRate)}</span> },
          ]}
        />
      </Panel>
    </div>
  );
}

function Conversion({ r, onExport }: { r: SalesReport; onExport: () => void }) {
  return (
    <Section title="Conversion" subtitle="Searches → bookings → paid → sold. Only flight searches are logged today." onExport={onExport}>
      {r.funnel.length === 0 ? (
        <EmptyNote>No activity in this period.</EmptyNote>
      ) : (
        <div className="space-y-5 p-4">
          {r.funnel.map((f) => {
            const steps: [string, number | null][] = [
              ['Searches', f.searches],
              ['Bookings started', f.bookings],
              ['Paid', f.paid],
              ['Sold', f.sold],
            ];
            const top = Math.max(1, ...steps.map(([, v]) => v ?? 0));
            return (
              <div key={f.product}>
                <p className="mb-2 text-sm font-bold">{PRODUCT_LABELS[f.product]}</p>
                <ol className="space-y-1.5">
                  {steps.map(([label, v], i) => {
                    const prev = steps.slice(0, i).reverse().find(([, x]) => x != null)?.[1] ?? null;
                    return (
                      <li key={label} className="grid grid-cols-[8rem_1fr_6rem] items-center gap-3 text-sm">
                        <span className="text-ink-soft">{label}</span>
                        <span className="h-3 overflow-hidden rounded-full bg-mist">
                          {v != null && <span className="block h-full rounded-full bg-brand-600" style={{ width: `${Math.max(2, (v / top) * 100)}%` }} />}
                        </span>
                        <span className="text-right tabular">
                          {v == null ? <span className="text-ink-faint">not logged</span> : int(v)}
                          {v != null && prev ? <span className="block text-[11px] text-ink-faint">{pctf(v / prev)} of previous</span> : null}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

function Payments({ r, onExport }: { r: SalesReport; onExport: () => void }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_1.4fr]">
      <Panel title="Payments received by method">
        {r.payments.length ? (
          <Donut ariaLabel="Payments received by method" data={r.payments.map((p, i) => ({ label: p.gateway, value: Math.round(p.amount), color: SERIES[i % SERIES.length] }))} center={<span className="text-xs font-bold text-ink-soft">NPR</span>} />
        ) : (
          <p className="text-sm text-ink-faint">No payments in this period.</p>
        )}
      </Panel>
      <Section title="Payment methods" subtitle="Attempts on bookings made in this period" onExport={onExport}>
        <DataTable
          rows={r.payments}
          rowKey={(p) => p.gateway}
          cardTitle={(p) => <Gateway code={p.gateway} />}
          columns={[
            { key: 'g', label: 'Method', hideOnCard: true, render: (p) => <Gateway code={p.gateway} /> },
            { key: 'a', label: 'Attempts', className: 'text-right', sort: (p) => p.attempts, render: (p) => <span className="tabular">{p.attempts}</span> },
            { key: 's', label: 'Success rate', className: 'text-right', sort: (p) => p.success / Math.max(1, p.attempts), render: (p) => <span className="tabular">{pctf(p.attempts ? p.success / p.attempts : null)}</span> },
            { key: 'f', label: 'Failed', className: 'text-right', sort: (p) => p.failed, render: (p) => <span className="tabular">{p.failed}</span> },
            { key: 'amt', label: 'Received', className: 'text-right', sort: (p) => p.amount, render: (p) => <span className="font-semibold tabular">{npr(p.amount)}</span> },
          ]}
        />
      </Section>
    </div>
  );
}
