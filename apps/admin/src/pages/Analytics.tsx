/**
 * Advanced analytics (7.8): the booking funnel from anonymous first-party events, supplier performance, margins,
 * agency performance and saved reports emailed as CSV. Needs `report.view`. See docs/analytics.md.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Mail, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  ANALYTICS_CHANNEL_LABELS,
  ANALYTICS_CHANNELS,
  FUNNEL_STAGE_LABELS,
  PRODUCT_LABELS,
  PRODUCT_TYPES,
  REPORT_SCHEDULE_LABELS,
  REPORT_SCHEDULES,
  REPORT_WINDOW_LABELS,
  REPORT_WINDOWS,
  SAVED_REPORT_KIND_LABELS,
  STAFF_REPORT_KINDS,
  type AgencyPerformanceRow,
  type FunnelCounts,
  type FunnelReport,
  type FunnelRowOf,
  type MarginRow,
  type MarginsReport,
  type SavedReportInput,
  type SavedReportKind,
  type SavedReportView,
  type SupplierAnalyticsRow,
} from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api, download, dt, get, npr, nprCompact, post, put } from '../api';
import { BarChart } from '../components/charts';
import { addDaysISO, todayNPT } from '../lib/dates';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, SelectSm, StatCard, Tabs, Tag, type Column } from '../ui';
import { pctf } from './Reports';

type Tab = 'funnel' | 'suppliers' | 'margins' | 'agencies' | 'saved';
const int = (n: number) => n.toLocaleString('en-IN');
const secs = (n: number | null) => (n == null ? '—' : n < 120 ? `${n} s` : n < 7200 ? `${Math.round(n / 60)} min` : `${(n / 3600).toFixed(1)} h`);
const hours = (n: number | null) => (n == null ? '—' : n < 48 ? `${n.toFixed(1)} h` : `${(n / 24).toFixed(1)} days`);
const ms = (n: number | null) => (n == null ? '—' : `${int(n)} ms`);
const input = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100';

const RANGES: [string, string, number][] = [
  ['7d', 'Last 7 days', 7],
  ['30d', 'Last 30 days', 30],
  ['90d', 'Last 90 days', 90],
];

function Section({ title, subtitle, children, csv }: { title: string; subtitle?: string; children: ReactNode; csv?: () => void }) {
  return (
    <Panel
      title={title}
      subtitle={subtitle}
      flush
      actions={
        csv && (
          <Btn size="sm" variant="secondary" onClick={csv}>
            <Download className="h-3.5 w-3.5" /> CSV
          </Btn>
        )
      }
    >
      {children}
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------- funnel

const STEPS: [keyof FunnelCounts, string][] = [
  ['search', FUNNEL_STAGE_LABELS.SEARCH],
  ['results', FUNNEL_STAGE_LABELS.RESULTS],
  ['offer', FUNNEL_STAGE_LABELS.OFFER],
  ['checkout', FUNNEL_STAGE_LABELS.CHECKOUT],
  ['payment', FUNNEL_STAGE_LABELS.PAYMENT],
  ['booked', FUNNEL_STAGE_LABELS.BOOKED],
];

function FunnelBars({ c }: { c: FunnelCounts }) {
  const top = Math.max(c.search, c.checkout, 1);
  return (
    <ol className="space-y-2 p-4" aria-label="Visits reaching each step">
      {STEPS.map(([k, label], i) => {
        const n = c[k] as number;
        const prev = i ? (c[STEPS[i - 1][0]] as number) : null;
        return (
          <li key={k} className="grid grid-cols-[10rem_1fr_7rem] items-center gap-3 text-sm">
            <span className="font-semibold text-ink">{label}</span>
            <span className="h-6 rounded bg-mist">
              <span className="block h-6 rounded bg-brand-600" style={{ width: `${Math.max(1, (n / top) * 100)}%` }} />
            </span>
            <span className="text-right tabular">
              {int(n)}
              {prev ? <span className="ml-1 text-xs text-ink-faint">{pctf(n / prev)}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function funnelColumns<T extends FunnelRowOf<string>>(first: Column<T>): Column<T>[] {
  const n = (key: keyof FunnelCounts, label: string, hide = ''): Column<T> => ({ key, label, className: cx('text-right', hide), sort: (x) => x[key] as number, render: (x) => <span className="tabular">{int(x[key] as number)}</span> });
  return [
    first,
    n('search', 'Searched'),
    n('results', 'Results', 'hidden lg:table-cell'),
    n('offer', 'Chose', 'hidden lg:table-cell'),
    n('checkout', 'Details'),
    n('payment', 'Payment', 'hidden xl:table-cell'),
    n('booked', 'Paid'),
    { key: 'cv', label: 'Conversion', className: 'text-right', sort: (x) => x.conversion ?? -1, render: (x) => <span className="font-semibold tabular">{pctf(x.conversion)}</span> },
    { key: 'ab', label: 'Abandoned', className: 'hidden text-right lg:table-cell', sort: (x) => x.abandonRate ?? -1, render: (x) => <span className="tabular">{pctf(x.abandonRate)}</span> },
  ];
}

function FunnelTab({ q, csv }: { q: string; csv: (k: SavedReportKind) => void }) {
  const [r, setR] = useState<FunnelReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setR(null);
    get<FunnelReport>(`/analytics/funnel?${q}`)
      .then(setR)
      .catch((e) => setErr(e.message));
  }, [q]);
  if (err) return <ErrorNote msg={err} />;
  if (!r) return <Loading />;
  const t = r.totals;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Visits that searched" value={int(t.search)} hint={`${int(t.visits)} visits in all`} />
        <StatCard label="Paid" value={int(t.booked)} tone="success" hint={`${pctf(t.conversion)} of searches`} />
        <StatCard label="Abandoned at checkout" value={int(t.abandoned)} tone="warning" hint={`${pctf(t.abandonRate)} of those who gave details`} />
        <StatCard label="Chose an option" value={int(t.offer)} tone="info" hint={`${pctf(t.search ? t.offer / t.search : null)} of searches`} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Steps" subtitle="Distinct visits reaching each step. Percentages are of the step before.">
          {t.visits ? <FunnelBars c={t} /> : <EmptyNote>No visits recorded in this period.</EmptyNote>}
        </Section>
        <Section title="Searches and paid visits by day">
          <div className="p-4">
            <BarChart data={r.series.map((s) => ({ label: s.day.slice(5), value: s.search }))} ariaLabel="Visits that searched, by day" />
            <p className="mt-2 text-xs text-ink-faint">Paid visits: {int(r.series.reduce((n, s) => n + s.booked, 0))}</p>
          </div>
        </Section>
      </div>
      <Section title="By product" csv={() => csv('funnel.products')}>
        <DataTable rows={r.products} rowKey={(x) => x.key} columns={funnelColumns({ key: 'p', label: 'Product', render: (x) => <span className="font-semibold">{x.label}</span> })} empty={<EmptyNote>No visits.</EmptyNote>} />
      </Section>
      <Section title="By channel" csv={() => csv('funnel.channels')}>
        <DataTable rows={r.channels} rowKey={(x) => x.key} columns={funnelColumns({ key: 'c', label: 'Channel', render: (x) => <span className="font-semibold">{x.label}</span> })} empty={<EmptyNote>No visits.</EmptyNote>} />
      </Section>
      <Section title="Busiest routes" subtitle="By visits that searched them; the 50 busiest." csv={() => csv('funnel.routes')}>
        <DataTable
          rows={r.routes}
          rowKey={(x) => x.key}
          columns={funnelColumns<FunnelReport['routes'][number]>({ key: 'r', label: 'Route', render: (x) => (
            <span>
              <span className="font-mono font-semibold">{x.label}</span> <span className="text-xs text-ink-faint">{PRODUCT_LABELS[x.product]}</span>
            </span>
          ) })}
          empty={<EmptyNote>No searches.</EmptyNote>}
        />
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------- suppliers

function SuppliersTab({ q, csv }: { q: string; csv: (k: SavedReportKind) => void }) {
  const [rows, setRows] = useState<SupplierAnalyticsRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setRows(null);
    get<{ suppliers: SupplierAnalyticsRow[] }>(`/analytics/suppliers?${q}`)
      .then((r) => setRows(r.suppliers))
      .catch((e) => setErr(e.message));
  }, [q]);
  if (err) return <ErrorNote msg={err} />;
  if (!rows) return <Loading />;
  const sel = rows.find((s) => s.provider === open);
  const cols: Column<SupplierAnalyticsRow>[] = [
    { key: 'n', label: 'Supplier', render: (s) => (
      <span>
        <span className="font-semibold">{s.name}</span> <span className="text-xs text-ink-faint">{s.productType ? PRODUCT_LABELS[s.productType] : s.provider}</span>
      </span>
    ) },
    { key: 'c', label: 'Calls', className: 'text-right', sort: (s) => s.calls, render: (s) => <span className="tabular">{int(s.calls)}</span> },
    { key: 'f', label: 'Failed', className: 'text-right', sort: (s) => s.failureRate ?? -1, render: (s) => <span className={cx('tabular', (s.failureRate ?? 0) > 0.05 && 'font-semibold text-red-700')}>{pctf(s.failureRate)}</span> },
    { key: 'p', label: 'Response p50 / p95', className: 'hidden text-right lg:table-cell', sort: (s) => s.p95Ms ?? -1, render: (s) => <span className="tabular">{ms(s.p50Ms)} / {ms(s.p95Ms)}</span> },
    { key: 'b', label: 'Bookings', className: 'text-right', sort: (s) => s.bookings, render: (s) => <span className="tabular">{int(s.bookings)}</span> },
    { key: 'r', label: 'Refused', className: 'text-right', sort: (s) => s.refusalRate ?? -1, render: (s) => <span className="tabular">{int(s.refusals)} <span className="text-xs text-ink-faint">{pctf(s.refusalRate)}</span></span> },
    { key: 'ct', label: 'Confirmation p50 / p90', className: 'hidden text-right xl:table-cell', sort: (s) => s.confirmP90Seconds ?? -1, render: (s) => <span className="tabular">{secs(s.confirmP50Seconds)} / {secs(s.confirmP90Seconds)}</span> },
    { key: 'rf', label: 'Refund time p50 / p90', className: 'hidden text-right xl:table-cell', sort: (s) => s.refundP90Hours ?? -1, render: (s) => <span className="tabular">{hours(s.refundP50Hours)} / {hours(s.refundP90Hours)}</span> },
    { key: 'pe', label: 'Refunds waiting', className: 'text-right', sort: (s) => s.refundsPending, render: (s) => (s.refundsPending ? <Tag tone="warning">{int(s.refundsPending)} · oldest {hours(s.oldestPendingRefundHours)}</Tag> : <span className="text-ink-faint">—</span>) },
  ];
  return (
    <div className="space-y-4">
      <Section title="Supplier performance" subtitle="API calls in the period; bookings, confirmation and refunds for bookings made in it. Refused: the supplier failed to hold or to issue. Select a row for its calls by operation." csv={() => csv('suppliers')}>
        <DataTable rows={rows} rowKey={(s) => s.provider} columns={cols} onRowClick={(s) => setOpen(s.provider === open ? null : s.provider)} empty={<EmptyNote>No supplier activity in this period.</EmptyNote>} />
      </Section>
      {sel && (
        <Section title={`${sel.name}: calls by operation`} subtitle={Object.keys(sel.failuresByOutcome).length ? `Failures: ${Object.entries(sel.failuresByOutcome).map(([k, v]) => `${k.replace(/_/g, ' ').toLowerCase()} ${v}`).join(' · ')}` : 'No failed calls.'} csv={() => csv('suppliers.operations')}>
          <DataTable
            rows={sel.operations}
            rowKey={(o) => o.operation}
            columns={[
              { key: 'o', label: 'Operation', render: (o) => <span className="font-mono text-xs">{o.operation}</span> },
              { key: 'c', label: 'Calls', className: 'text-right', sort: (o) => o.calls, render: (o) => <span className="tabular">{int(o.calls)}</span> },
              { key: 'f', label: 'Failed', className: 'text-right', sort: (o) => o.failureRate ?? -1, render: (o) => <span className="tabular">{int(o.failures)} <span className="text-xs text-ink-faint">{pctf(o.failureRate)}</span></span> },
              { key: 'p5', label: 'p50', className: 'text-right', render: (o) => <span className="tabular">{ms(o.p50Ms)}</span> },
              { key: 'p9', label: 'p95', className: 'text-right', render: (o) => <span className="tabular">{ms(o.p95Ms)}</span> },
            ]}
          />
        </Section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------- margins

function marginCols<T extends MarginRow>(first: Column<T>): Column<T>[] {
  return [
    first,
    { key: 's', label: 'Sold', className: 'text-right', sort: (x) => x.sold, render: (x) => <span className="tabular">{int(x.sold)}</span> },
    { key: 'g', label: 'GBV', className: 'text-right', sort: (x) => x.gbv, render: (x) => <span className="tabular">{npr(x.gbv)}</span> },
    { key: 'c', label: 'Supplier cost', className: 'hidden text-right lg:table-cell', sort: (x) => x.supplierCost, render: (x) => <span className="tabular">{npr(x.supplierCost)}</span> },
    { key: 'a', label: 'Agency commission', className: 'hidden text-right xl:table-cell', sort: (x) => x.agencyCommission, render: (x) => <span className="tabular">{npr(x.agencyCommission)}</span> },
    { key: 'n', label: 'Net revenue', className: 'text-right', sort: (x) => x.netRevenue, render: (x) => <span className="font-semibold tabular">{npr(x.netRevenue)}</span> },
    { key: 'm', label: 'Margin', className: 'text-right', sort: (x) => x.margin ?? -1, render: (x) => <span className={cx('tabular', (x.margin ?? 0) < 0 && 'font-semibold text-red-700')}>{pctf(x.margin)}</span> },
    { key: 'r', label: 'Refunds', className: 'hidden text-right lg:table-cell', sort: (x) => x.refundAmount, render: (x) => <span className="tabular">{npr(x.refundAmount)}</span> },
  ];
}

function MarginsTab({ q, csv }: { q: string; csv: (k: SavedReportKind) => void }) {
  const [m, setM] = useState<MarginsReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setM(null);
    get<MarginsReport>(`/analytics/margins?${q}`)
      .then(setM)
      .catch((e) => setErr(e.message));
  }, [q]);
  if (err) return <ErrorNote msg={err} />;
  if (!m) return <Loading />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Gross booking value" value={nprCompact(m.totals.gbv)} hint={`${int(m.totals.sold)} sold`} />
        <StatCard label="Net revenue" value={nprCompact(m.totals.netRevenue)} tone="success" hint={`margin ${pctf(m.totals.margin)}`} />
        <StatCard label="Supplier cost" value={nprCompact(m.totals.supplierCost)} tone="neutral" />
        <StatCard label="Agency commission" value={nprCompact(m.totals.agencyCommission)} tone="info" />
      </div>
      <Section title="By product" subtitle="Sold bookings made in the period. Margin = net revenue ÷ GBV." csv={() => csv('margins.products')}>
        <DataTable rows={m.products} rowKey={(x) => x.key} columns={marginCols({ key: 'l', label: 'Product', render: (x) => <span className="font-semibold">{x.label}</span> })} empty={<EmptyNote>No sales.</EmptyNote>} />
      </Section>
      <Section title="By supplier" csv={() => csv('margins.suppliers')}>
        <DataTable rows={m.suppliers} rowKey={(x) => x.key} columns={marginCols({ key: 'l', label: 'Supplier', render: (x) => <span className="font-semibold">{x.label}</span> })} empty={<EmptyNote>No sales.</EmptyNote>} />
      </Section>
      <Section title="By agency" subtitle="Business portal and API sales." csv={() => csv('margins.agencies')}>
        <DataTable
          rows={m.agencies}
          rowKey={(x) => x.key}
          columns={marginCols<MarginsReport['agencies'][number]>({ key: 'l', label: 'Agency', render: (x) => (
            <span>
              <span className="font-semibold">{x.label}</span> <span className="font-mono text-xs text-ink-faint">{x.agencyCode}</span>
            </span>
          ) })}
          empty={<EmptyNote>No agency sales.</EmptyNote>}
        />
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------- agencies

function AgenciesTab({ q, csv }: { q: string; csv: (k: SavedReportKind) => void }) {
  const [rows, setRows] = useState<AgencyPerformanceRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setRows(null);
    get<{ agencies: AgencyPerformanceRow[] }>(`/analytics/agencies?${q}`)
      .then((r) => setRows(r.agencies))
      .catch((e) => setErr(e.message));
  }, [q]);
  if (err) return <ErrorNote msg={err} />;
  if (!rows) return <Loading />;
  return (
    <Section title="Agency performance" subtitle="Bookings made in the period through the Business portal or the API. Portal visits come from the funnel events." csv={() => csv('agencies.performance')}>
      <DataTable
        rows={rows}
        rowKey={(a) => a.agencyId}
        columns={[
          { key: 'n', label: 'Agency', render: (a) => (
            <span>
              <span className="font-semibold">{a.name}</span> <span className="font-mono text-xs text-ink-faint">{a.agencyCode}</span> {a.accountType === 'CORPORATE' && <Tag tone="info">Company</Tag>}
            </span>
          ) },
          { key: 'b', label: 'Bookings', className: 'text-right', sort: (a) => a.bookings, render: (a) => <span className="tabular">{int(a.bookings)}</span> },
          { key: 's', label: 'Sold', className: 'text-right', sort: (a) => a.sold, render: (a) => <span className="tabular">{int(a.sold)} <span className="text-xs text-ink-faint">{pctf(a.conversion)}</span></span> },
          { key: 'g', label: 'GBV', className: 'text-right', sort: (a) => a.gbv, render: (a) => <span className="tabular">{npr(a.gbv)}</span> },
          { key: 'nr', label: 'Net revenue', className: 'hidden text-right lg:table-cell', sort: (a) => a.netRevenue, render: (a) => <span className="tabular">{npr(a.netRevenue)} <span className="text-xs text-ink-faint">{pctf(a.margin)}</span></span> },
          { key: 'c', label: 'Commission', className: 'hidden text-right xl:table-cell', sort: (a) => a.commission, render: (a) => <span className="tabular">{npr(a.commission)}</span> },
          { key: 'cr', label: 'Cancel / refund', className: 'hidden text-right xl:table-cell', sort: (a) => a.cancellationRate ?? -1, render: (a) => <span className="tabular">{pctf(a.cancellationRate)} / {pctf(a.refundRate)}</span> },
          { key: 'pv', label: 'Portal searched → paid', className: 'text-right', sort: (a) => a.portalSearches, render: (a) => <span className="tabular">{int(a.portalSearches)} → {int(a.portalBooked)}</span> },
          { key: 'l', label: 'Last booking', className: 'hidden text-right 2xl:table-cell', sort: (a) => a.lastBookingAt ?? '', render: (a) => <span className="text-xs">{a.lastBookingAt ? dt(a.lastBookingAt) : '—'}</span> },
        ]}
        empty={<EmptyNote>No agency activity in this period.</EmptyNote>}
      />
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------- saved reports

const blank: SavedReportInput = { name: '', kind: 'funnel.products', window: 'last7', schedule: 'WEEKLY', recipients: [], filters: {} };

function ReportForm({ editing, recipients, onDone }: { editing: SavedReportView | null; recipients: { email: string; name: string }[]; onDone: (saved: boolean) => void }) {
  const [f, setF] = useState<SavedReportInput>(editing ? { name: editing.name, kind: editing.kind, window: editing.window, schedule: editing.schedule, recipients: editing.recipients, filters: editing.filters } : blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (editing) await put(`/analytics/reports/${editing.id}`, f);
      else await post('/analytics/reports', f);
      onDone(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (email: string) => setF({ ...f, recipients: f.recipients.includes(email) ? f.recipients.filter((x) => x !== email) : [...f.recipients, email] });
  return (
    <Drawer
      open
      onClose={() => onDone(false)}
      title={editing ? `Edit ${editing.name}` : 'New saved report'}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={() => onDone(false)}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy} disabled={!f.name.trim()}>
            Save
          </Btn>
        </div>
      }
    >
      <div className="space-y-3">
        <label className="block text-sm font-semibold text-ink">
          Name
          <input className={cx(input, 'mt-1')} maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <label className="block text-sm font-semibold text-ink">
          Report
          <select className={cx(input, 'mt-1')} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as SavedReportKind })}>
            {STAFF_REPORT_KINDS.map((k) => (
              <option key={k} value={k}>
                {SAVED_REPORT_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-semibold text-ink">
            Period
            <select className={cx(input, 'mt-1')} value={f.window} onChange={(e) => setF({ ...f, window: e.target.value as SavedReportInput['window'] })}>
              {REPORT_WINDOWS.map((w) => (
                <option key={w} value={w}>
                  {REPORT_WINDOW_LABELS[w]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-ink">
            Product
            <select className={cx(input, 'mt-1')} value={f.filters?.product ?? ''} onChange={(e) => setF({ ...f, filters: { ...f.filters, product: (e.target.value || null) as never } })}>
              <option value="">All products</option>
              {PRODUCT_TYPES.map((p) => (
                <option key={p} value={p}>
                  {PRODUCT_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {f.kind.startsWith('funnel.') && (
          <label className="block text-sm font-semibold text-ink">
            Channel
            <select className={cx(input, 'mt-1')} value={f.filters?.channel ?? ''} onChange={(e) => setF({ ...f, filters: { ...f.filters, channel: (e.target.value || null) as never } })}>
              <option value="">All channels</option>
              {ANALYTICS_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {ANALYTICS_CHANNEL_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-sm font-semibold text-ink">
          Email it
          <select className={cx(input, 'mt-1')} value={f.schedule} onChange={(e) => setF({ ...f, schedule: e.target.value as SavedReportInput['schedule'] })}>
            {REPORT_SCHEDULES.map((s) => (
              <option key={s} value={s}>
                {REPORT_SCHEDULE_LABELS[s]}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs font-normal text-ink-faint">At 06:00 Nepal time, as a CSV attachment.</span>
        </label>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">Recipients</legend>
          <p className="text-xs text-ink-faint">YatraHyve staff who can view reports. Reports never go outside YatraHyve.</p>
          <div className="mt-1 max-h-56 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
            {recipients.map((r) => (
              <label key={r.email} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-brand-700" checked={f.recipients.includes(r.email)} onChange={() => toggle(r.email)} />
                {r.name} <span className="text-xs text-ink-faint">{r.email}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <ErrorNote msg={err} />
      </div>
    </Drawer>
  );
}

function SavedTab() {
  const [d, setD] = useState<{ reports: SavedReportView[]; recipients: { email: string; name: string }[] } | null>(null);
  const [editing, setEditing] = useState<SavedReportView | 'new' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ reports: SavedReportView[]; recipients: { email: string; name: string }[] }>('/analytics/reports')
      .then(setD)
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setErr(null);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (!d) return err ? <ErrorNote msg={err} /> : <Loading />;
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Btn onClick={() => setEditing('new')}>
          <Plus className="h-4 w-4" /> New saved report
        </Btn>
      </div>
      <ErrorNote msg={err} />
      {note && <p className="text-sm text-emerald-700">{note}</p>}
      <Section title="Saved reports" subtitle="Shared by everyone in Operations who can view reports.">
        <DataTable
          rows={d.reports}
          rowKey={(r) => r.id}
          columns={[
            { key: 'n', label: 'Report', render: (r) => (
              <span>
                <span className="font-semibold">{r.name}</span>
                <span className="block text-xs text-ink-faint">
                  {SAVED_REPORT_KIND_LABELS[r.kind]} · {REPORT_WINDOW_LABELS[r.window]}
                  {r.filters.product ? ` · ${PRODUCT_LABELS[r.filters.product]}` : ''}
                  {r.filters.channel ? ` · ${ANALYTICS_CHANNEL_LABELS[r.filters.channel]}` : ''}
                </span>
              </span>
            ) },
            { key: 's', label: 'Emailed', render: (r) => (
              <span className="text-sm">
                {REPORT_SCHEDULE_LABELS[r.schedule]}
                {r.schedule !== 'NONE' && <span className="block text-xs text-ink-faint">to {r.recipients.length} · next {r.nextRunAt ? dt(r.nextRunAt) : '—'}</span>}
              </span>
            ) },
            { key: 'l', label: 'Last sent', className: 'hidden lg:table-cell', render: (r) => (r.lastRunAt ? <span className="text-xs">{dt(r.lastRunAt)} {r.lastStatus !== 'SENT' && <Tag tone="danger">{r.lastError ?? r.lastStatus}</Tag>}</span> : <span className="text-ink-faint">—</span>) },
            { key: 'a', label: '', className: 'text-right', render: (r) => (
              <span className="inline-flex gap-1">
                <Btn size="sm" variant="ghost" aria-label={`Download ${r.name}`} onClick={() => void act(() => download(`/analytics/reports/${r.id}/csv`, `${r.name}.csv`))}>
                  <Download className="h-4 w-4" />
                </Btn>
                {r.recipients.length > 0 && (
                  <Btn size="sm" variant="ghost" aria-label={`Email ${r.name} now`} onClick={() => void act(() => post(`/analytics/reports/${r.id}/send`), `${r.name} is on its way to ${r.recipients.length} recipient(s).`)}>
                    <Mail className="h-4 w-4" />
                  </Btn>
                )}
                <Btn size="sm" variant="ghost" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>
                  <Pencil className="h-4 w-4" />
                </Btn>
                <Btn size="sm" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => void act(() => api('DELETE', `/analytics/reports/${r.id}`))}>
                  <Trash2 className="h-4 w-4" />
                </Btn>
              </span>
            ) },
          ]}
          empty={<EmptyNote>No saved reports yet.</EmptyNote>}
        />
      </Section>
      {editing && (
        <ReportForm
          editing={editing === 'new' ? null : editing}
          recipients={d.recipients}
          onDone={(saved) => {
            setEditing(null);
            if (saved) load();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------- page

export function AnalyticsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') ?? 'funnel') as Tab;
  const range = params.get('range') ?? '30d';
  const product = params.get('product') ?? '';
  const channel = params.get('channel') ?? '';
  const days = RANGES.find((r) => r.at(0) === range)?.[2] ?? 30;
  const to = todayNPT();
  const from = addDaysISO(to, -(days - 1));
  const qs = new URLSearchParams({ from, to });
  if (product) qs.set('product', product);
  if (channel && tab === 'funnel') qs.set('channel', channel);
  const q = qs.toString();
  const [err, setErr] = useState<string | null>(null);
  const set = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p);
  };
  const csv = (kind: SavedReportKind) => download(`/analytics/export?kind=${kind}&${q}`, `yatrahyve-${kind}.csv`).catch((e) => setErr((e as Error).message));
  return (
    <div className="space-y-4">
      <PageHeader title="Analytics" subtitle="The booking funnel from anonymous visits, supplier performance, margins and agencies. Save any table as a report, emailed as CSV on a schedule." />
      <Tabs
        value={tab}
        onChange={(v) => set({ tab: v === 'funnel' ? '' : v })}
        tabs={[
          { value: 'funnel', label: 'Funnel' },
          { value: 'suppliers', label: 'Suppliers' },
          { value: 'margins', label: 'Margins' },
          { value: 'agencies', label: 'Agencies' },
          { value: 'saved', label: 'Saved reports' },
        ]}
      />
      {tab !== 'saved' && (
        <Panel>
          <div className="flex flex-wrap items-end gap-3">
            <SelectSm label="Period" value={range} onChange={(v) => set({ range: v === '30d' ? '' : v })}>
              {RANGES.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </SelectSm>
            {tab !== 'agencies' && (
              <SelectSm label="Product" value={product} onChange={(v) => set({ product: v })}>
                <option value="">All products</option>
                {PRODUCT_TYPES.map((p) => (
                  <option key={p} value={p}>
                    {PRODUCT_LABELS[p]}
                  </option>
                ))}
              </SelectSm>
            )}
            {tab === 'funnel' && (
              <SelectSm label="Channel" value={channel} onChange={(v) => set({ channel: v })}>
                <option value="">All channels</option>
                {ANALYTICS_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {ANALYTICS_CHANNEL_LABELS[c]}
                  </option>
                ))}
              </SelectSm>
            )}
            <span className="text-xs text-ink-faint">
              {from} to {to}, Nepal time
            </span>
          </div>
        </Panel>
      )}
      <ErrorNote msg={err} />
      {tab === 'funnel' && <FunnelTab q={q} csv={csv} />}
      {tab === 'suppliers' && <SuppliersTab q={q} csv={csv} />}
      {tab === 'margins' && <MarginsTab q={q} csv={csv} />}
      {tab === 'agencies' && <AgenciesTab q={q} csv={csv} />}
      {tab === 'saved' && <SavedTab />}
    </div>
  );
}
