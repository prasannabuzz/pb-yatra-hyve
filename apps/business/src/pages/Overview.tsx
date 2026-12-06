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

import { tt, tx } from '../i18n';
const REFUND_LABEL: Record<RefundStatus, string> = { REQUESTED: tt('Requested'), PENDING: tt('Approved, being paid'), PROCESSED: tt('Paid'), REJECTED: tt('Rejected') };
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
    <Panel title={<span className="flex items-center gap-2"><Wallet className="h-4 w-4 text-brand-700" aria-hidden /> {tt('Wallet')}</span>}>
      <KV
        cols={2}
        items={[
          [tt('Available to spend'), <span className="text-lg font-extrabold tabular-nums">{npr(w.available)}</span>],
          [tt('Balance'), <span className="tabular-nums">{npr(w.balance)}</span>],
          [tt('Credit limit'), <span className="tabular-nums">{npr(w.creditLimit)}</span>],
          [tt('Outstanding (credit in use)'), <span className="tabular-nums">{npr(w.outstanding)}</span>],
        ]}
      />
      {alerts.map((a) => (
        <p key={a.kind} className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-marigold-700">
          <AlertTriangle className="h-4 w-4" aria-hidden /> {a.message}
        </p>
      ))}
      <h3 className="mt-5 text-sm font-semibold text-ink">{tt('Recent transactions')}</h3>
      {!d.recentTransactions?.length ? (
        <p className="mt-1 text-sm text-ink-soft">{tt('None in the last 90 days.')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-line text-sm">
          {d.recentTransactions.map((t) => (
            <li key={`${t.journalReference}-${t.date}`} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block font-semibold text-ink">{JOURNAL_KIND_LABELS[t.kind as JournalKind] ?? t.kind}</span>
                <span className="block truncate text-xs text-ink-faint">
                  {dt(t.date)}
                  {t.bookingReference ? tt(' · {0}', t.bookingReference) : ''}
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
        {w.pendingTopups > 0 && tt('{0} top-up{1} being verified. ', w.pendingTopups, w.pendingTopups === 1 ? '' : 's')}
        <Link to="/wallet" className="font-semibold text-brand-700 hover:underline">
          {tt('Top up, repay and statements')}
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
  const fig = (label: string, m: AgencyMetrics) => ({ label, value: m.bookings.toLocaleString('en-IN'), sub: <span className="text-xs text-ink-soft">{tx('{0} ticketed{1}', m.ticketed, money ? tt(' · {0}', npr(m.sales)) : '')}</span> });
  const stageLink = (stage: string | null) => (can('b2b.booking.view') && stage ? `/bookings?stage=${stage}&from=${from}&to=${to}` : null);

  return (
    <section aria-labelledby="dash-h" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="dash-h" className="text-lg font-extrabold text-ink">
          {tt('Your business')}
        </h2>
        <a href={fileUrl(`/dashboard?format=csv&${query}`)} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-4 text-sm font-semibold text-ink hover:bg-mist">
          <Download className="h-4 w-4" aria-hidden /> {tt('Export CSV')}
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
              fig(tt('Today'), d.today),
              fig(tt('This month'), d.month),
              { ...fig(tt('In the period'), d.totals), sub: <Change now={d.totals.bookings} before={d.previous.bookings} /> },
              money
                ? { label: tt('Commission in the period'), value: npr(d.totals.commission), sub: <Change now={d.totals.commission} before={d.previous.commission} /> }
                : { label: tt('Passengers and seats'), value: d.totals.passengers.toLocaleString('en-IN') },
            ]}
          />
          {money && (
            <Tiles
              cols={4}
              items={[
                { label: tt('Sales'), value: npr(d.totals.sales), sub: <Change now={d.totals.sales} before={d.previous.sales} /> },
                { label: tt('Your markup'), value: npr(d.totals.markup) },
                { label: tt('Average ticketed booking'), value: d.totals.ticketed ? npr(Math.round(d.totals.sales / d.totals.ticketed)) : '—' },
                { label: tt('Refunded or due back'), value: npr(d.totals.refundAmount), sub: <span className="text-xs text-ink-soft">{tx('{0} refund{1}', d.totals.refunds, d.totals.refunds === 1 ? '' : 's')}</span> },
              ]}
            />
          )}

          <div className="grid gap-5 lg:grid-cols-3">
            <Panel title={tt('Bookings in the period')} subtitle={tt('Where they stand now')} className="lg:col-span-1">
              <ul className="divide-y divide-line text-sm">
                {(
                  [
                    [tt('Pending (not ticketed yet)'), d.stages.pending, null],
                    [tt('Ticketed'), d.stages.ticketed, 'ticketed'],
                    [tt('Needs YatraHyve’s attention'), d.stages.attention, 'attention'],
                    [tt('Cancelled or refunded'), d.stages.cancelled, 'closed'],
                    [tt('Expired or failed'), d.stages.lapsed, 'closed'],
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
              <h3 className="mt-4 text-sm font-semibold text-ink">{tt('Refunds')}</h3>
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

            <Panel title={money ? tt('Sales') : tt('Bookings')} subtitle={tt('By {0}, booked in the period', d.period.granularity === 'day' ? 'day' : d.period.granularity === 'week' ? 'week' : 'month')} className="lg:col-span-2">
              <BarChart
                ariaLabel={`${money ? 'Sales' : 'Bookings'} by ${d.period.granularity}, ${d.period.from} to ${d.period.to}. The table below has the figures.`}
                data={d.series.map((s) => ({ label: s.label, value: money ? s.sales : s.bookings }))}
                format={money ? compact : (n) => String(Math.round(n))}
                tipFormat={money ? (n) => npr(n) : undefined}
              />
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-semibold text-brand-700">{tt('Show the figures')}</summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[28rem] text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-ink-faint">
                      <tr>
                        <th scope="col" className="py-1.5 pr-3">{tt('Period')}</th>
                        <th scope="col" className="py-1.5 pr-3 text-right">{tt('Bookings')}</th>
                        <th scope="col" className="py-1.5 pr-3 text-right">{tt('Ticketed')}</th>
                        {money && <th scope="col" className="py-1.5 pr-3 text-right">{tt('Sales')}</th>}
                        {money && <th scope="col" className="py-1.5 text-right">{tt('Commission')}</th>}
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
                  <h3 className="mt-4 text-sm font-semibold text-ink">{tt('By product')}</h3>
                  <ul className="mt-1 divide-y divide-line text-sm">
                    {d.products.map((p) => (
                      <li key={p.key} className="flex items-center justify-between gap-3 py-2">
                        <span className="text-ink">{tt(p.label)}</span>
                        <span className="tabular-nums text-ink">
                          {tx('{0} booked · {1} ticketed{2}', p.bookings, p.ticketed, money ? tt(' · {0}', npr(p.sales)) : '')}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {can('b2b.report.view') && (
                <Link to={`/reports?${query}`} className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
                  {tx('Reports by product, route, staff{0}', d.hasSubAgents ? tt(' and sub-agent') : '')}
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
        <p className="text-sm font-semibold text-ink-faint">{tx('Namaste, {0}', user.fullName.split(/\s+/)[0])}</p>
        <h1 className="mt-1 text-2xl font-extrabold text-ink">{user.agency.name}</h1>
      </div>
      {(can('b2b.booking.create') || can('b2b.booking.view')) && (
        <div className="grid gap-3 sm:grid-cols-3">
          {can('b2b.booking.create') && (
            <>
              <Link to="/book/flights" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
                <Plane className="h-5 w-5 text-brand-700" aria-hidden /> {tt('Book a domestic flight')}
              </Link>
              <Link to="/book/bus" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
                <Bus className="h-5 w-5 text-brand-700" aria-hidden /> {tt('Book a bus')}
              </Link>
            </>
          )}
          {can('b2b.booking.view') && (
            <Link to="/bookings" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
              <ListChecks className="h-5 w-5 text-brand-700" aria-hidden /> {tt('Your bookings')}
            </Link>
          )}
        </div>
      )}
      {(can('b2b.booking.view') || can('b2b.report.view')) && <Dashboard />}
      <Panel title={<span className="flex items-center gap-2"><Building2 className="h-4 w-4 text-brand-700" aria-hidden /> {tt('Your agency')}</span>}>
        <KV
          cols={2}
          items={[
            [tt('Agency code'), <span className="font-mono">{user.agency.code}</span>],
            [tt('Your role'), user.roles.map((r) => r.name).join(', ')],
          ]}
        />
        <Link to="/agency" className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
          {tt('See your agency profile and documents')}
        </Link>
      </Panel>
    </div>
  );
}
