/** Reports (5.7): the agency's bookings in a period by product, route or staff member, or its sub-agents', with CSV. */
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { AGENCY_REPORT_DIMENSIONS, AGENCY_REPORT_DIMENSION_LABELS, type AgencyMetrics, type AgencyReport, type AgencyReportDimension } from '@yatrahyve/shared';
import { cx, npr } from '@yatrahyve/ui';
import { fileUrl, get, message } from '../api';
import { useBusiness } from '../context';
import { ErrorNote, Loading, Panel } from '../ui';
import { PeriodPicker, Tiles, usePeriod } from './report-parts';

const COLS: { key: keyof AgencyMetrics; label: string; money?: boolean }[] = [
  { key: 'bookings', label: 'Bookings' },
  { key: 'ticketed', label: 'Ticketed' },
  { key: 'passengers', label: 'Pax/seats' },
  { key: 'sales', label: 'Sales', money: true },
  { key: 'commission', label: 'Commission', money: true },
  { key: 'markup', label: 'Your markup', money: true },
  { key: 'cancellations', label: 'Cancellations' },
  { key: 'refundAmount', label: 'Refunds', money: true },
];

export function ReportsPage() {
  const { can } = useBusiness();
  const { from, to, params, set } = usePeriod();
  const by = (AGENCY_REPORT_DIMENSIONS as readonly string[]).includes(params.get('by') ?? '') ? (params.get('by') as AgencyReportDimension) : 'product';
  const [r, setR] = useState<AgencyReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hasSubs, setHasSubs] = useState(false);
  const query = `by=${by}&from=${from}&to=${to}`;

  useEffect(() => {
    setErr(null);
    setR(null);
    get<AgencyReport>(`/reports?${query}`)
      .then(setR)
      .catch((e) => setErr(message(e)));
  }, [query]);
  useEffect(() => {
    get<{ subAgents: unknown[] }>('/subagents')
      .then((x) => setHasSubs(x.subAgents.length > 0))
      .catch(() => setHasSubs(false));
  }, []);

  const tabs = AGENCY_REPORT_DIMENSIONS.filter((d) => d !== 'subagent' || hasSubs || by === 'subagent');
  const share = by === 'subagent';
  const totalShare = r ? r.rows.reduce((s, x) => s + (x.parentShare ?? 0), 0) : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">Reports</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-soft">
            Bookings made in the period (Nepal time). Sales, commission and your markup count ticketed bookings, even if later cancelled; refunds show what came back.
          </p>
        </div>
        <a href={fileUrl(`/reports?format=csv&${query}`)} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-4 text-sm font-semibold text-ink hover:bg-mist">
          <Download className="h-4 w-4" aria-hidden /> Export CSV
        </a>
      </div>
      <PeriodPicker from={from} to={to} onChange={(p) => set(p)} />

      <div role="group" aria-label="Report by" className="flex flex-wrap gap-2">
        {tabs.map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={by === d}
            onClick={() => set({ by: d === 'product' ? null : d })}
            className={cx('h-9 rounded-full border px-4 text-sm font-semibold', by === d ? 'border-brand-700 bg-brand-700 text-white' : 'border-line-strong bg-white text-ink hover:bg-mist')}
          >
            By {AGENCY_REPORT_DIMENSION_LABELS[d].toLowerCase()}
          </button>
        ))}
      </div>

      <ErrorNote msg={err} />
      {!r ? (
        !err && <Loading rows={6} />
      ) : (
        <>
          <Tiles
            cols={share ? 5 : 4}
            items={[
              { label: 'Bookings', value: r.totals.bookings.toLocaleString('en-IN') },
              { label: 'Ticketed', value: r.totals.ticketed.toLocaleString('en-IN') },
              { label: 'Sales', value: npr(r.totals.sales) },
              { label: share ? 'Their commission' : 'Commission', value: npr(r.totals.commission) },
              ...(share ? [{ label: 'Your share', value: npr(totalShare) }] : []),
            ]}
          />
          <Panel title={`By ${AGENCY_REPORT_DIMENSION_LABELS[by].toLowerCase()}`} subtitle={by === 'staff' ? 'Who made each booking' : by === 'subagent' ? 'Bookings your sub-agents made, and your share of their commission' : undefined}>
            {!r.rows.length ? (
              <p className="text-sm text-ink-soft">No bookings in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] text-left text-sm">
                  <caption className="sr-only">
                    {AGENCY_REPORT_DIMENSION_LABELS[by]} report, {r.period.from} to {r.period.to}
                  </caption>
                  <thead className="text-xs uppercase tracking-wide text-ink-faint">
                    <tr>
                      <th scope="col" className="py-2 pr-3">{AGENCY_REPORT_DIMENSION_LABELS[by]}</th>
                      {COLS.map((c) => (
                        <th key={c.key} scope="col" className="py-2 pr-3 text-right">
                          {share && c.key === 'commission' ? 'Their commission' : c.label}
                        </th>
                      ))}
                      {share && <th scope="col" className="py-2 text-right">Your share</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {r.rows.map((x) => (
                      <tr key={x.key}>
                        <th scope="row" className="py-2 pr-3 font-semibold text-ink">{x.label}</th>
                        {COLS.map((c) => (
                          <td key={c.key} className="py-2 pr-3 text-right tabular-nums">
                            {c.money ? npr(x[c.key]) : x[c.key]}
                          </td>
                        ))}
                        {share && <td className="py-2 text-right tabular-nums">{npr(x.parentShare ?? 0)}</td>}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-line font-semibold">
                    <tr>
                      <th scope="row" className="py-2 pr-3">Total</th>
                      {COLS.map((c) => (
                        <td key={c.key} className="py-2 pr-3 text-right tabular-nums">
                          {c.money ? npr(r.totals[c.key]) : r.totals[c.key]}
                        </td>
                      ))}
                      {share && <td className="py-2 text-right tabular-nums">{npr(totalShare)}</td>}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Panel>
          {by === 'subagent' && can('b2b.subagent.manage') && <p className="text-sm text-ink-soft">Each sub-agent’s bookings and wallet are on its page under Sub-agents.</p>}
        </>
      )}
    </div>
  );
}
