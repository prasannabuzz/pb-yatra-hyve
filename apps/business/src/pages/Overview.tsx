/**
 * Home for an approved agency (5.7): shortcuts, then the dashboard for a period (this month by default): bookings
 * today, this month and in the period; where they stand; sales and commission (with `b2b.report.view`); refunds;
 * sales over time; the wallet and its latest transactions (with `b2b.wallet.view`). Exportable as CSV.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Building2, Bus, Download, ListChecks, Plane, Wallet } from 'lucide-react';
import { JOURNAL_KIND_LABELS, type AgencyDashboard, type AgencyMetrics, type AgencyWalletView, type JournalKind, type RefundStatus } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { dt, fileUrl, get, message } from '../api';
import { BarChart } from '../charts';
import { useBusiness } from '../context';
import { ErrorNote, KV, Loading, Panel } from '../ui';
import { Change, PeriodPicker, Tiles, usePeriod } from './report-parts';

const REFUND_LABEL: Record<RefundStatus, string> = { REQUESTED: 'Requested', PENDING: 'Approved, being paid', PROCESSED: 'Paid', REJECTED: 'Rejected' };
/** Axis and tooltip amounts: 20k, 1.5k, 800. */
const compact = (n: number) => (n >= 1000 ? `${(Math.round(n / 100) / 10).toLocaleString('en-IN')}k` : String(Math.round(n)));

function WalletPanel({ d }: { d: AgencyDashboard }) {
  const w = d.wallet!;
  const [alerts, setAlerts] = useState<AgencyWalletView['alerts']>([]);
  useEffect(() => {
    get<AgencyWalletView>('/wallet')
      .then((r) => setAlerts(r.alerts))
      .catch(() => undefined);
  }, []);
  return (
    <Panel title={<span className="flex items-center gap-2"><Wallet className="h-4 w-4 text-brand-700" aria-hidden /> Wallet</span>}>
      <KV
        cols={2}
        items={[
          ['Available to spend', <span className="text-lg font-extrabold tabular-nums">{npr(w.available)}</span>],
          ['Balance', <span className="tabular-nums">{npr(w.balance)}</span>],
          ['Credit limit', <span className="tabular-nums">{npr(w.creditLimit)}</span>],
          ['Outstanding (credit in use)', <span className="tabular-nums">{npr(w.outstanding)}</span>],
        ]}
      />
      {alerts.map((a) => (
        <p key={a.kind} className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-marigold-700">
          <AlertTriangle className="h-4 w-4" aria-hidden /> {a.message}
        </p>
      ))}
      <h3 className="mt-5 text-sm font-semibold text-ink">Recent transactions</h3>
      {!d.recentTransactions?.length ? (
        <p className="mt-1 text-sm text-ink-soft">None in the last 90 days.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line text-sm">
          {d.recentTransactions.map((t) => (
            <li key={`${t.journalReference}-${t.date}`} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block font-semibold text-ink">{JOURNAL_KIND_LABELS[t.kind as JournalKind] ?? t.kind}</span>
                <span className="block truncate text-xs text-ink-faint">
                  {dt(t.date)}
                  {t.bookingReference ? ` · ${t.bookingReference}` : ''}
                </span>
              </span>
              <span className={`shrink-0 font-semibold tabular-nums ${t.amount < 0 ? 'text-ink' : 'text-emerald-700'}`}>
                {t.amount > 0 ? '+' : t.amount < 0 ? '−' : ''}
                {npr(Math.abs(t.amount))}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-sm text-ink-soft">
        {w.pendingTopups > 0 && `${w.pendingTopups} top-up${w.pendingTopups === 1 ? '' : 's'} being verified. `}
        <Link to="/wallet" className="font-semibold text-brand-700 hover:underline">
          Top up, repay and statements
        </Link>
      </p>
    </Panel>
  );
}

function Dashboard() {
  const { can } = useBusiness();
  const { from, to, set } = usePeriod();
  const [d, setD] = useState<AgencyDashboard | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const query = `from=${from}&to=${to}`;
  useEffect(() => {
    setErr(null);
    get<AgencyDashboard>(`/dashboard?${query}`)
      .then(setD)
      .catch((e) => setErr(message(e)));
  }, [query]);

  const money = d?.showMoney ?? false;
  const fig = (label: string, m: AgencyMetrics) => ({ label, value: m.bookings.toLocaleString('en-IN'), sub: <span className="text-xs text-ink-soft">{m.ticketed} ticketed{money ? ` · ${npr(m.sales)}` : ''}</span> });
  const stageLink = (stage: string | null) => (can('b2b.booking.view') && stage ? `/bookings?stage=${stage}&from=${from}&to=${to}` : null);

  return (
    <section aria-labelledby="dash-h" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="dash-h" className="text-lg font-extrabold text-ink">
          Your business
        </h2>
        <a href={fileUrl(`/dashboard?format=csv&${query}`)} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-4 text-sm font-semibold text-ink hover:bg-mist">
          <Download className="h-4 w-4" aria-hidden /> Export CSV
        </a>
      </div>
      <PeriodPicker from={from} to={to} onChange={(p) => set(p)} />
      <ErrorNote msg={err} />
      {!d ? (
        !err && <Loading rows={5} />
      ) : (
        <>
          <Tiles
            items={[
              fig('Today', d.today),
              fig('This month', d.month),
              { ...fig('In the period', d.totals), sub: <Change now={d.totals.bookings} before={d.previous.bookings} /> },
              money
                ? { label: 'Commission in the period', value: npr(d.totals.commission), sub: <Change now={d.totals.commission} before={d.previous.commission} /> }
                : { label: 'Passengers and seats', value: d.totals.passengers.toLocaleString('en-IN') },
            ]}
          />
          {money && (
            <Tiles
              cols={4}
              items={[
                { label: 'Sales', value: npr(d.totals.sales), sub: <Change now={d.totals.sales} before={d.previous.sales} /> },
                { label: 'Your markup', value: npr(d.totals.markup) },
                { label: 'Average ticketed booking', value: d.totals.ticketed ? npr(Math.round(d.totals.sales / d.totals.ticketed)) : '—' },
                { label: 'Refunded or due back', value: npr(d.totals.refundAmount), sub: <span className="text-xs text-ink-soft">{d.totals.refunds} refund{d.totals.refunds === 1 ? '' : 's'}</span> },
              ]}
            />
          )}

          <div className="grid gap-5 lg:grid-cols-3">
            <Panel title="Bookings in the period" subtitle="Where they stand now" className="lg:col-span-1">
              <ul className="divide-y divide-line text-sm">
                {(
                  [
                    ['Pending (not ticketed yet)', d.stages.pending, null],
                    ['Ticketed', d.stages.ticketed, 'ticketed'],
                    ['Needs YatraHyve’s attention', d.stages.attention, 'attention'],
                    ['Cancelled or refunded', d.stages.cancelled, 'closed'],
                    ['Expired or failed', d.stages.lapsed, 'closed'],
                  ] as const
                ).map(([label, n, stage]) => {
                  const href = stageLink(stage);
                  return (
                    <li key={label} className="flex items-center justify-between gap-3 py-2">
                      {href && n > 0 ? (
                        <Link to={href} className="font-semibold text-brand-700 hover:underline">
                          {label}
                        </Link>
                      ) : (
                        <span className="text-ink">{label}</span>
                      )}
                      <span className="font-semibold tabular-nums text-ink">{n}</span>
                    </li>
                  );
                })}
              </ul>
              <h3 className="mt-4 text-sm font-semibold text-ink">Refunds</h3>
              <ul className="mt-1 divide-y divide-line text-sm">
                {d.refunds.map((r) => (
                  <li key={r.status} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-ink">{REFUND_LABEL[r.status]}</span>
                    <span className="tabular-nums text-ink">
                      <b>{r.count}</b>
                      {money && r.count > 0 && <span className="text-ink-soft"> · {npr(r.amount)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel title={money ? 'Sales' : 'Bookings'} subtitle={`By ${d.period.granularity === 'day' ? 'day' : d.period.granularity === 'week' ? 'week' : 'month'}, booked in the period`} className="lg:col-span-2">
              <BarChart
                ariaLabel={`${money ? 'Sales' : 'Bookings'} by ${d.period.granularity}, ${d.period.from} to ${d.period.to}. The table below has the figures.`}
                data={d.series.map((s) => ({ label: s.label, value: money ? s.sales : s.bookings }))}
                format={money ? compact : (n) => String(Math.round(n))}
                tipFormat={money ? (n) => npr(n) : undefined}
              />
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-semibold text-brand-700">Show the figures</summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[28rem] text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-ink-faint">
                      <tr>
                        <th scope="col" className="py-1.5 pr-3">Period</th>
                        <th scope="col" className="py-1.5 pr-3 text-right">Bookings</th>
                        <th scope="col" className="py-1.5 pr-3 text-right">Ticketed</th>
                        {money && <th scope="col" className="py-1.5 pr-3 text-right">Sales</th>}
                        {money && <th scope="col" className="py-1.5 text-right">Commission</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {d.series.map((s) => (
                        <tr key={s.bucket}>
                          <th scope="row" className="py-1.5 pr-3 font-normal">{s.label}</th>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{s.bookings}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{s.ticketed}</td>
                          {money && <td className="py-1.5 pr-3 text-right tabular-nums">{npr(s.sales)}</td>}
                          {money && <td className="py-1.5 text-right tabular-nums">{npr(s.commission)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              {d.products.length > 0 && (
                <>
                  <h3 className="mt-4 text-sm font-semibold text-ink">By product</h3>
                  <ul className="mt-1 divide-y divide-line text-sm">
                    {d.products.map((p) => (
                      <li key={p.key} className="flex items-center justify-between gap-3 py-2">
                        <span className="text-ink">{p.label}</span>
                        <span className="tabular-nums text-ink">
                          {p.bookings} booked · {p.ticketed} ticketed{money ? ` · ${npr(p.sales)}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {can('b2b.report.view') && (
                <Link to={`/reports?${query}`} className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
                  Reports by product, route, staff{d.hasSubAgents ? ' and sub-agent' : ''}
                </Link>
              )}
            </Panel>
          </div>

          {d.wallet && <WalletPanel d={d} />}
        </>
      )}
    </section>
  );
}

export function OverviewPage() {
  const { user, can } = useBusiness();
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-semibold text-ink-faint">Namaste, {user.fullName.split(/\s+/)[0]}</p>
        <h1 className="mt-1 text-2xl font-extrabold text-ink">{user.agency.name}</h1>
      </div>
      {(can('b2b.booking.create') || can('b2b.booking.view')) && (
        <div className="grid gap-3 sm:grid-cols-3">
          {can('b2b.booking.create') && (
            <>
              <Link to="/book/flights" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
                <Plane className="h-5 w-5 text-brand-700" aria-hidden /> Book a domestic flight
              </Link>
              <Link to="/book/bus" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
                <Bus className="h-5 w-5 text-brand-700" aria-hidden /> Book a bus
              </Link>
            </>
          )}
          {can('b2b.booking.view') && (
            <Link to="/bookings" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
              <ListChecks className="h-5 w-5 text-brand-700" aria-hidden /> Your bookings
            </Link>
          )}
        </div>
      )}
      {(can('b2b.booking.view') || can('b2b.report.view')) && <Dashboard />}
      <Panel title={<span className="flex items-center gap-2"><Building2 className="h-4 w-4 text-brand-700" aria-hidden /> Your agency</span>}>
        <KV
          cols={2}
          items={[
            ['Agency code', <span className="font-mono">{user.agency.code}</span>],
            ['Your role', user.roles.map((r) => r.name).join(', ')],
          ]}
        />
        <Link to="/agency" className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
          See your agency profile and documents
        </Link>
      </Panel>
    </div>
  );
}
