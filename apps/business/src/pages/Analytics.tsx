/**
 * Analytics (7.8): the agency's own booking funnel in the Business portal (anonymous visits by its staff: searched,
 * chose an option, gave details, paid), what it earned by product, and saved reports emailed to its own users as CSV.
 * Never YatraHyve's costs or other agencies' figures. See docs/analytics.md.
 */
import { useCallback, useEffect, useState } from 'react';
import { Download, Mail, Pencil, Plus, Trash2 } from 'lucide-react';
import { AGENCY_REPORT_KINDS, REPORT_SCHEDULES, REPORT_WINDOWS, type AgencyAnalytics, type AgencyMarginRow, type FunnelCounts, type ReportSchedule, type ReportWindow, type SavedReportInput, type SavedReportKind, type SavedReportView } from '@yatrahyve/shared';
import { cx, npr } from '@yatrahyve/ui';
import { del, dt, fileUrl, get, message, post, put } from '../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Panel, Select, Tag } from '../ui';
import { PeriodPicker, Tiles, usePeriod } from './report-parts';
import { tt, tx } from '../i18n';

const PRODUCT: Record<string, string> = { FLIGHT: tt('Flights'), BUS: tt('Buses'), ESIM: tt('Travel eSIM'), HOTEL: tt('Hotels'), TOUR: tt('Tours and activities'), INSURANCE: tt('Travel insurance'), RENTAL: tt('Vehicle rentals') };
const KIND: Record<string, string> = { 'agency.funnel': tt('Your booking funnel'), 'agency.margins': tt('Your earnings by product') };
const WINDOW: Record<ReportWindow, string> = { yesterday: tt('Yesterday'), last7: tt('Last 7 days'), last30: tt('Last 30 days'), lastMonth: tt('Last month'), monthToDate: tt('This month so far') };
const SCHEDULE: Record<ReportSchedule, string> = { NONE: tt('Not emailed'), DAILY: tt('Every day'), WEEKLY: tt('Every Monday'), MONTHLY: tt('On the 1st of each month') };
const STEPS: [keyof FunnelCounts, string][] = [
  ['search', tt('Searched')],
  ['results', tt('Saw results')],
  ['offer', tt('Chose an option')],
  ['checkout', tt('Gave traveller details')],
  ['payment', tt('Started payment')],
  ['booked', tt('Paid')],
];
const pct = (n: number | null | undefined) => (n == null ? '—' : `${(n * 100).toFixed(1)}%`);
const int = (n: number) => n.toLocaleString('en-IN');
const th = 'py-2 pr-3 text-right';

function Funnel({ c }: { c: FunnelCounts }) {
  const top = Math.max(c.search, c.checkout, 1);
  return (
    <ol className="space-y-2" aria-label={tt('Visits reaching each step')}>
      {STEPS.map(([k, label], i) => {
        const n = c[k] as number;
        const prev = i ? (c[STEPS[i - 1][0]] as number) : 0;
        return (
          <li key={k} className="grid grid-cols-[minmax(8rem,12rem)_1fr_6rem] items-center gap-3 text-sm">
            <span className="font-semibold text-ink">{label}</span>
            <span className="h-5 rounded bg-mist">
              <span className="block h-5 rounded bg-brand-600" style={{ width: `${Math.max(1, (n / top) * 100)}%` }} />
            </span>
            <span className="text-right tabular-nums">
              {int(n)} {prev ? <span className="text-xs text-ink-faint">{pct(n / prev)}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const blank: SavedReportInput = { name: '', kind: 'agency.funnel', window: 'last7', schedule: 'WEEKLY', recipients: [], filters: {} };

function SavedReports() {
  const [d, setD] = useState<{ reports: SavedReportView[]; recipients: { email: string; name: string }[] } | null>(null);
  const [form, setForm] = useState<{ id: string | null; f: SavedReportInput } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ reports: SavedReportView[]; recipients: { email: string; name: string }[] }>('/analytics/reports')
      .then(setD)
      .catch((e) => setErr(message(e)));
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
      setErr(message(e));
    }
  };
  const save = async () => {
    if (!form) return;
    setBusy(true);
    setErr(null);
    try {
      if (form.id) await put(`/analytics/reports/${form.id}`, form.f);
      else await post('/analytics/reports', form.f);
      setForm(null);
      load();
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  };
  const f = form?.f;
  const setF = (patch: Partial<SavedReportInput>) => form && setForm({ ...form, f: { ...form.f, ...patch } });
  return (
    <Panel
      title={tt('Saved reports')}
      subtitle={tt('Email a report as CSV to people in your agency who can view reports, at 06:00 Nepal time.')}
      actions={
        !form && (
          <Btn size="sm" onClick={() => setForm({ id: null, f: blank })}>
            <Plus className="h-4 w-4" aria-hidden /> {tt('New saved report')}
          </Btn>
        )
      }
    >
      <ErrorNote msg={err} />
      {note && <Note tone="success">{note}</Note>}
      {form && f && d && (
        <div className="mb-4 space-y-3 rounded-xl border border-line p-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label={tt('Name')} required>
              {(p) => <Input {...p} maxLength={120} value={f.name} onChange={(e) => setF({ name: e.target.value })} />}
            </Field>
            <Field label={tt('Report')}>
              {(p) => (
                <Select {...p} value={f.kind} onChange={(e) => setF({ kind: e.target.value as SavedReportKind })}>
                  {AGENCY_REPORT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND[k]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={tt('Period')}>
              {(p) => (
                <Select {...p} value={f.window} onChange={(e) => setF({ window: e.target.value as ReportWindow })}>
                  {REPORT_WINDOWS.map((w) => (
                    <option key={w} value={w}>
                      {WINDOW[w]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={tt('Email it')}>
              {(p) => (
                <Select {...p} value={f.schedule} onChange={(e) => setF({ schedule: e.target.value as ReportSchedule })}>
                  {REPORT_SCHEDULES.map((s) => (
                    <option key={s} value={s}>
                      {SCHEDULE[s]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <fieldset>
            <legend className="text-sm font-semibold text-ink">{tt('Recipients')}</legend>
            {!d.recipients.length && <p className="text-sm text-ink-soft">{tt('Nobody in your agency can view reports yet.')}</p>}
            <div className="mt-1 grid gap-1 sm:grid-cols-2">
              {d.recipients.map((r) => (
                <label key={r.email} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-brand-700"
                    checked={f.recipients.includes(r.email)}
                    onChange={() => setF({ recipients: f.recipients.includes(r.email) ? f.recipients.filter((x) => x !== r.email) : [...f.recipients, r.email] })}
                  />
                  {r.name} <span className="text-xs text-ink-faint">{r.email}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex justify-end gap-2">
            <Btn variant="secondary" onClick={() => setForm(null)}>
              {tt('Cancel')}
            </Btn>
            <Btn onClick={save} loading={busy} disabled={!f.name.trim()}>
              {tt('Save')}
            </Btn>
          </div>
        </div>
      )}
      {!d ? (
        !err && <Loading rows={2} />
      ) : !d.reports.length ? (
        <p className="text-sm text-ink-soft">{tt('No saved reports yet.')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {d.reports.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-semibold text-ink">{r.name}</p>
                <p className="text-xs text-ink-soft">
                  {KIND[r.kind]} · {WINDOW[r.window]} · {SCHEDULE[r.schedule]}
                  {r.schedule !== 'NONE' && r.nextRunAt ? ` · ${tt('next {0}', dt(r.nextRunAt))}` : ''}
                </p>
                {r.lastRunAt && (
                  <p className="text-xs text-ink-faint">
                    {tt('Last sent {0}', dt(r.lastRunAt))} {r.lastStatus && r.lastStatus !== 'SENT' && <Tag tone="danger">{r.lastError ?? r.lastStatus}</Tag>}
                  </p>
                )}
              </div>
              <div className="flex gap-1">
                <a href={fileUrl(`/analytics/reports/${r.id}/csv`)} className="inline-flex h-8 items-center rounded-lg px-2 text-ink hover:bg-mist" aria-label={tt('Download {0}', r.name)}>
                  <Download className="h-4 w-4" aria-hidden />
                </a>
                {r.recipients.length > 0 && (
                  <Btn size="sm" variant="ghost" aria-label={tt('Email {0} now', r.name)} onClick={() => void act(() => post(`/analytics/reports/${r.id}/send`), tt('{0} is on its way.', r.name))}>
                    <Mail className="h-4 w-4" aria-hidden />
                  </Btn>
                )}
                <Btn size="sm" variant="ghost" aria-label={tt('Edit {0}', r.name)} onClick={() => setForm({ id: r.id, f: { name: r.name, kind: r.kind, window: r.window, schedule: r.schedule, recipients: r.recipients, filters: {} } })}>
                  <Pencil className="h-4 w-4" aria-hidden />
                </Btn>
                <Btn size="sm" variant="ghost" aria-label={tt('Delete {0}', r.name)} onClick={() => void act(() => del(`/analytics/reports/${r.id}`))}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Btn>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function EarningsTable({ rows }: { rows: AgencyMarginRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-ink-faint">
          <tr>
            <th scope="col" className="py-2 pr-3">{tt('Product')}</th>
            <th scope="col" className={th}>{tt('Sold')}</th>
            <th scope="col" className={th}>{tt('Sales')}</th>
            <th scope="col" className={th}>{tt('Commission')}</th>
            <th scope="col" className={th}>{tt('Your markup')}</th>
            <th scope="col" className={th}>{tt('Earnings')}</th>
            <th scope="col" className="py-2 text-right">{tt('Margin')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((x) => (
            <tr key={x.key}>
              <th scope="row" className="py-2 pr-3 font-semibold text-ink">{PRODUCT[x.key] ?? x.label}</th>
              <td className={cx(th, 'tabular-nums')}>{int(x.sold)}</td>
              <td className={cx(th, 'tabular-nums')}>{npr(x.sales)}</td>
              <td className={cx(th, 'tabular-nums')}>{npr(x.commission)}</td>
              <td className={cx(th, 'tabular-nums')}>{npr(x.markup)}</td>
              <td className={cx(th, 'font-semibold tabular-nums')}>{npr(x.earnings)}</td>
              <td className="py-2 text-right tabular-nums">{pct(x.margin)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AnalyticsPage() {
  const { from, to, set } = usePeriod();
  const [a, setA] = useState<AgencyAnalytics | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const q = `from=${from}&to=${to}`;
  useEffect(() => {
    setErr(null);
    setA(null);
    get<AgencyAnalytics>(`/analytics?${q}`)
      .then(setA)
      .catch((e) => setErr(message(e)));
  }, [q]);
  const csv = (kind: SavedReportKind) => (
    <a href={fileUrl(`/analytics/export?kind=${kind}&${q}`)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-3 text-xs font-semibold text-ink hover:bg-mist">
      <Download className="h-3.5 w-3.5" aria-hidden /> CSV
    </a>
  );
  const t = a?.funnel.totals;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{tt('Analytics')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">
          {tt('How searches in this portal turn into paid bookings, and what your agency earned. Visits are counted without recording who made them.')}
        </p>
      </div>
      <PeriodPicker from={from} to={to} onChange={(p) => set(p)} />
      <ErrorNote msg={err} />
      {!a || !t ? (
        !err && <Loading rows={6} />
      ) : (
        <>
          <Tiles
            items={[
              { label: tt('Visits that searched'), value: int(t.search) },
              { label: tt('Paid'), value: int(t.booked), sub: tt('{0} of searches', pct(t.conversion)) },
              { label: tt('Abandoned at checkout'), value: int(t.abandoned), sub: tt('{0} of those who gave details', pct(t.abandonRate)) },
              { label: tt('Earnings'), value: npr(a.margins.totals.earnings), sub: tt('commission and your markup') },
            ]}
          />
          <Panel title={tt('Your booking funnel')} subtitle={tt('Distinct portal visits reaching each step. Percentages are of the step before.')} actions={csv('agency.funnel')}>
            {t.visits ? <Funnel c={t} /> : <p className="text-sm text-ink-soft">{tt('No searches in this period.')}</p>}
            {a.funnel.products.length > 0 && (
              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[36rem] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-ink-faint">
                    <tr>
                      <th scope="col" className="py-2 pr-3">{tt('Product')}</th>
                      <th scope="col" className={th}>{tt('Searched')}</th>
                      <th scope="col" className={th}>{tt('Gave traveller details')}</th>
                      <th scope="col" className={th}>{tt('Paid')}</th>
                      <th scope="col" className={th}>{tt('Conversion')}</th>
                      <th scope="col" className="py-2 text-right">{tt('Abandoned')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {a.funnel.products.map((x) => (
                      <tr key={x.key}>
                        <th scope="row" className="py-2 pr-3 font-semibold text-ink">{PRODUCT[x.key] ?? x.label}</th>
                        <td className={cx(th, 'tabular-nums')}>{int(x.search)}</td>
                        <td className={cx(th, 'tabular-nums')}>{int(x.checkout)}</td>
                        <td className={cx(th, 'tabular-nums')}>{int(x.booked)}</td>
                        <td className={cx(th, 'font-semibold tabular-nums')}>{pct(x.conversion)}</td>
                        <td className="py-2 text-right tabular-nums">{pct(x.abandonRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          {a.funnel.routes.length > 0 && (
            <Panel title={tt('Your busiest routes')}>
              <ul className="divide-y divide-line text-sm">
                {a.funnel.routes.slice(0, 15).map((r) => (
                  <li key={r.key} className="flex justify-between gap-3 py-2">
                    <span>
                      <span className="font-mono font-semibold">{r.label}</span> <span className="text-xs text-ink-faint">{PRODUCT[r.product]}</span>
                    </span>
                    <span className="tabular-nums">
                      {tx('{0} searched, {1} paid', int(r.search), int(r.booked))}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel title={tt('Your earnings by product')} subtitle={tt('Ticketed bookings made in the period. Earnings are your commission plus your markup; margin is earnings ÷ sales.')} actions={csv('agency.margins')}>
            {a.margins.products.length ? <EarningsTable rows={a.margins.products} /> : <p className="text-sm text-ink-soft">{tt('No sales in this period.')}</p>}
          </Panel>
        </>
      )}
      <SavedReports />
    </div>
  );
}
