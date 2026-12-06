/**
 * Commissions (5.4): what the agency has earned from YatraHyve, per booking and per month. Pending until the
 * ticket is issued, then paid to the wallet; taken back if the issued ticket is refunded; not earned if the
 * booking ends without a ticket. The agency's own markup is shown alongside.
 */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import { COMMISSION_STATES, COMMISSION_STATE_LABELS, type CommissionReport, type CommissionState } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { day, dt, fileUrl, get, message } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, Field, Input, Loading, Panel, Select, Tag } from '../ui';

import { dateLocale, tt, tx } from '../i18n';
const STATE_TONE: Record<CommissionState, 'neutral' | 'success' | 'warning' | 'danger'> = { PENDING: 'warning', PAID: 'success', REVERSED: 'danger', LAPSED: 'neutral' };
// Translated when the module loads: the catalogue is loaded before the portal's modules run (main.tsx).
const SHORT: Record<CommissionState, string> = { PENDING: tt('Pending'), PAID: tt('Paid'), REVERSED: tt('Taken back'), LAPSED: tt('Not earned') };
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function CommissionsPage() {
  const { can } = useBusiness();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<CommissionReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const page = Number(params.get('page') ?? 1);

  useEffect(() => {
    setErr(null);
    get<CommissionReport>(`/commissions?${params.toString()}`)
      .then(setData)
      .catch((e) => setErr(message(e)));
  }, [params]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v);
    else next.delete(k);
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  const exportQuery = new URLSearchParams([...params.entries()].filter(([k]) => k !== 'page')).toString();
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const s = data?.summary;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{tt('Commissions')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('What YatraHyve pays you on your bookings. It reaches your wallet when the ticket is issued and is taken back if an issued ticket is refunded.')}</p>
        </div>
        <a href={fileUrl(`/commissions/export.csv?${exportQuery}`)} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-4 text-sm font-semibold text-ink hover:bg-mist">
          <Download className="h-4 w-4" aria-hidden /> {tt('Export CSV')}
        </a>
      </div>

      <form className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-3" onSubmit={(e) => e.preventDefault()}>
        <Field filter label={tt('Booked from')}>
          {(p) => <Input {...p} type="date" value={params.get('from') ?? ''} onChange={(e) => set({ from: e.target.value || null })} />}
        </Field>
        <Field filter label={tt('Booked to')}>
          {(p) => <Input {...p} type="date" value={params.get('to') ?? ''} onChange={(e) => set({ to: e.target.value || null })} />}
        </Field>
        <Field filter label={tt('Commission')}>
          {(p) => (
            <Select {...p} value={params.get('state') ?? ''} onChange={(e) => set({ state: e.target.value || null })}>
              <option value="">{tt('All')}</option>
              {COMMISSION_STATES.map((x) => (
                <option key={x} value={x}>
                  {COMMISSION_STATE_LABELS[x]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </form>

      <ErrorNote msg={err} />
      {!data || !s ? (
        <Loading rows={6} />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {(
              [
                [tt('Pending'), s.pending, tt('Booked, not issued yet')],
                [tt('Paid to your wallet'), s.paid, tt('On issued tickets')],
                [tt('Taken back'), s.reversed, tt('Issued tickets refunded')],
                [tt('Net earned'), s.net, tt('Paid minus taken back')],
                [tt('Your markup'), s.agencyMarkup, tt('On issued bookings, collected by you')],
              ] as const
            ).map(([label, value, hint]) => (
              <div key={label} className="rounded-xl border border-line bg-white p-4">
                <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{label}</dt>
                <dd className="mt-1 text-xl font-extrabold tabular-nums text-ink">{npr(value)}</dd>
                <p className="text-xs text-ink-faint">{hint}</p>
              </div>
            ))}
          </dl>
          <p className="text-xs text-ink-faint">{tx('For bookings made {0}.', params.get('from') || params.get('to') ? `${params.get('from') ? `from ${day(params.get('from'))}` : ''} ${params.get('to') ? `to ${day(params.get('to'))}` : ''}`.trim() : tt('at any time'))}</p>

          {data.months.length > 0 && (
            <Panel title={tt('By month')} subtitle={tt('When the commission was paid or taken back (Nepal time).')} flush>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-mist/60 text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">{tt('Month')}</th>
                      <th scope="col" className="px-4 py-2.5 text-right">{tt('Tickets issued')}</th>
                      <th scope="col" className="px-4 py-2.5 text-right">{tt('Paid')}</th>
                      <th scope="col" className="px-4 py-2.5 text-right">{tt('Taken back')}</th>
                      <th scope="col" className="px-4 py-2.5 text-right">{tt('Net')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.months.map((m) => (
                      <tr key={m.month}>
                        <td className="px-4 py-3 font-semibold text-ink">{monthName(m.month)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{m.bookings}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-emerald-700">{npr(m.paid)}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-rhodo-700">{m.reversed ? tt('− {0}', npr(m.reversed)) : '—'}</td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">{npr(m.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          <Panel title={tt('By booking')} flush>
            {data.items.length === 0 ? (
              <p className="p-4 text-sm text-ink-soft">{tt('No bookings with a commission match these filters.')}</p>
            ) : (
              <>
                <ul className="divide-y divide-line lg:hidden">
                  {data.items.map((r) => (
                    <li key={r.reference} className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <BookingRef reference={r.reference} linked={can('b2b.booking.view')} />
                          <p className="truncate text-sm text-ink-soft">
                            {r.route || r.productType} · {r.customerName}
                          </p>
                          <p className="text-xs text-ink-faint">{tx('Booked {0}', dt(r.bookedAt))}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="font-bold tabular-nums">{npr(r.commission)}</p>
                          <Tag tone={STATE_TONE[r.state]}>{SHORT[r.state]}</Tag>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full text-sm">
                    <thead className="border-b border-line bg-mist/60 text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">{tt('Booking')}</th>
                        <th scope="col" className="px-4 py-2.5">{tt('Customer')}</th>
                        <th scope="col" className="px-4 py-2.5">{tt('Booked')}</th>
                        <th scope="col" className="px-4 py-2.5 text-right">{tt('Commission')}</th>
                        <th scope="col" className="px-4 py-2.5">{tt('State')}</th>
                        <th scope="col" className="px-4 py-2.5 text-right">{tt('Your markup')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {data.items.map((r) => (
                        <tr key={r.reference}>
                          <td className="px-4 py-3">
                            <BookingRef reference={r.reference} linked={can('b2b.booking.view')} />
                            <p className="text-xs text-ink-faint">
                              {r.route || r.productType} · {tt(r.statusLabel)}
                            </p>
                          </td>
                          <td className="max-w-[200px] truncate px-4 py-3">{r.customerName}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-soft">{dt(r.bookedAt)}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{npr(r.commission)}</td>
                          <td className="px-4 py-3">
                            <Tag tone={STATE_TONE[r.state]}>{SHORT[r.state]}</Tag>
                            {(r.reversedAt ?? r.paidAt) && <p className="mt-0.5 text-xs text-ink-faint">{dt(r.reversedAt ?? r.paidAt)}</p>}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-ink-soft">{r.agencyMarkup ? npr(r.agencyMarkup) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Panel>
          {pages > 1 && (
            <div className="flex items-center justify-between text-sm">
              <p className="text-ink-soft">
                {tx('Page {0} of {1} · {2} bookings', page, pages, data.total)}
              </p>
              <div className="flex gap-2">
                <Btn variant="secondary" size="sm" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>
                  {tt('Previous')}
                </Btn>
                <Btn variant="secondary" size="sm" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>
                  {tt('Next')}
                </Btn>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function BookingRef({ reference, linked }: { reference: string; linked: boolean }) {
  return linked ? (
    <Link to={`/bookings/${reference}`} className="font-mono font-semibold text-brand-800 hover:underline">
      {reference}
    </Link>
  ) : (
    <span className="font-mono font-semibold text-ink">{reference}</span>
  );
}
