/**
 * Company travel reports and monthly invoices (7.7).
 * - Reports: trips, issued trips, spend (issued less refunds) and out-of-policy trips, by employee, department,
 *   cost centre or purpose, with CSV. A trip with several employees is shared evenly between them.
 * - Monthly invoices: the month's issued bookings and refunds with the cost-centre breakdown, as PDF or CSV. The
 *   wallet statement stays on the Wallet page.
 */
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { CORPORATE_REPORT_GROUPS, type CorporateInvoiceListItem, type CorporateInvoiceView, type CorporateReport, type CorporateReportGroup } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { day, fileUrl, get, message, nepalToday } from '../../api';
import { Btn, ErrorNote, Field, Input, Loading, Panel, Select } from '../../ui';
import { tt, tx } from '../../i18n';

const GROUP: Record<CorporateReportGroup, string> = { employee: tt('Employee'), department: tt('Department'), costCentre: tt('Cost centre'), purpose: tt('Purpose') };
const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2));

export function CompanyReportsPage() {
  const [by, setBy] = useState<CorporateReportGroup>('employee');
  const [from, setFrom] = useState(`${nepalToday().slice(0, 7)}-01`);
  const [to, setTo] = useState(nepalToday());
  const [r, setR] = useState<CorporateReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const q = `by=${by}&from=${from}&to=${to}`;
  useEffect(() => {
    setErr(null);
    get<{ report: CorporateReport }>(`/corporate/reports?${q}`)
      .then((x) => setR(x.report))
      .catch((e) => setErr(message(e)));
  }, [q]);
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{tt('Travel reports')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('Trips and spend by employee, department, cost centre or purpose. Spend is what issued trips cost, less refunds.')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-4">
        <Field filter label={tt('Group by')} className="w-48">
          {(p) => (
            <Select {...p} value={by} onChange={(e) => setBy(e.target.value as CorporateReportGroup)}>
              {CORPORATE_REPORT_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {GROUP[g]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field filter label={tt('From')} className="w-44">
          {(p) => <Input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
        </Field>
        <Field filter label={tt('To')} className="w-44">
          {(p) => <Input {...p} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
        </Field>
        <a href={fileUrl(`/corporate/reports?${q}&format=csv`)} className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-semibold text-brand-700 hover:bg-mist">
          <Download className="h-4 w-4" aria-hidden /> {tt('CSV')}
        </a>
      </div>
      <ErrorNote msg={err} />
      <Panel flush>
        {!r ? (
          <Loading />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-mist/60 text-left text-xs font-bold uppercase tracking-wider text-ink-faint">
                <tr>
                  <th className="px-4 py-2.5">{GROUP[r.by]}</th>
                  <th className="px-4 py-2.5 text-right">{tt('Trips')}</th>
                  <th className="px-4 py-2.5 text-right">{tt('Issued')}</th>
                  <th className="px-4 py-2.5 text-right">{tt('Spend')}</th>
                  <th className="px-4 py-2.5 text-right">{tt('Out of policy')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {r.rows.map((x) => (
                  <tr key={x.key ?? x.name}>
                    <td className="px-4 py-2.5 font-semibold text-ink">{x.name}</td>
                    <td className="px-4 py-2.5 text-right">{n(x.trips)}</td>
                    <td className="px-4 py-2.5 text-right">{n(x.issued)}</td>
                    <td className="px-4 py-2.5 text-right">{npr(x.spend)}</td>
                    <td className="px-4 py-2.5 text-right">{n(x.outOfPolicy)}</td>
                  </tr>
                ))}
                {!r.rows.length && (
                  <tr>
                    <td colSpan={5} className="px-4 py-3 text-ink-soft">
                      {tt('No trips in this period.')}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot className="border-t border-line font-bold">
                <tr>
                  <td className="px-4 py-2.5">{tt('Total')}</td>
                  <td className="px-4 py-2.5 text-right">{r.totals.trips}</td>
                  <td className="px-4 py-2.5 text-right">{r.totals.issued}</td>
                  <td className="px-4 py-2.5 text-right">{npr(r.totals.spend)}</td>
                  <td className="px-4 py-2.5 text-right">{r.totals.outOfPolicy}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

const monthName = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function CompanyInvoicesPage() {
  const [list, setList] = useState<CorporateInvoiceListItem[] | null>(null);
  const [open, setOpen] = useState<CorporateInvoiceView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<{ invoices: CorporateInvoiceListItem[] }>('/corporate/invoices')
      .then((r) => setList(r.invoices))
      .catch((e) => setErr(message(e)));
  }, []);
  const show = async (id: string) => {
    if (open?.id === id) return setOpen(null);
    try {
      setOpen((await get<{ invoice: CorporateInvoiceView }>(`/corporate/invoices/${id}`)).invoice);
    } catch (e) {
      setErr(message(e));
    }
  };
  const link = (id: string, f: 'pdf' | 'csv', number: string) => (
    <a href={fileUrl(`/corporate/invoices/${id}/${f}`)} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline" aria-label={tt('Download {0} as {1}', number, f.toUpperCase())}>
      <Download className="h-4 w-4" aria-hidden /> {f.toUpperCase()}
    </a>
  );
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{tt('Monthly invoices')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('Early each month you get one invoice for the month before: every booking issued in it and every refund, with the split by cost centre. Each booking keeps its own tax invoice on the Invoices page, and the Wallet page has your statement.')}</p>
      </div>
      <ErrorNote msg={err} />
      <Panel flush>
        {!list ? (
          <Loading />
        ) : !list.length ? (
          <p className="p-4 text-sm text-ink-soft">{tt('No monthly invoices yet. The first comes early next month.')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.map((i) => (
              <li key={i.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="font-mono font-semibold text-ink">{i.number}</span>
                  <span>{monthName(i.period)}</span>
                  <span className="font-semibold">{npr(i.total)}</span>
                  <span className="text-ink-faint">{tx('due {0}', day(i.dueDate))}</span>
                  <span className="text-ink-faint">{tx('{0} line(s)', i.lineCount)}</span>
                  <span className="ml-auto flex gap-3">
                    <Btn size="sm" variant="ghost" onClick={() => void show(i.id)} aria-expanded={open?.id === i.id}>
                      {open?.id === i.id ? tt('Hide') : tt('View')}
                    </Btn>
                    {link(i.id, 'pdf', i.number)}
                    {link(i.id, 'csv', i.number)}
                  </span>
                </div>
                {open?.id === i.id && (
                  <div className="mt-3 space-y-3">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="text-left font-bold uppercase tracking-wider text-ink-faint">
                          <tr>
                            <th className="py-1.5 pr-3">{tt('Date')}</th>
                            <th className="py-1.5 pr-3">{tt('Reference')}</th>
                            <th className="py-1.5 pr-3">{tt('Description')}</th>
                            <th className="py-1.5 pr-3">{tt('Travellers')}</th>
                            <th className="py-1.5 pr-3">{tt('Cost centre')}</th>
                            <th className="py-1.5 text-right">{tt('Amount')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {open.lines.map((l, k) => (
                            <tr key={k}>
                              <td className="py-1.5 pr-3">{l.date}</td>
                              <td className="py-1.5 pr-3 font-mono">{l.reference}</td>
                              <td className="py-1.5 pr-3">{l.description}</td>
                              <td className="py-1.5 pr-3">{l.travellers}</td>
                              <td className="py-1.5 pr-3">{l.costCentre ?? '—'}</td>
                              <td className="py-1.5 text-right">{npr(l.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="text-sm">
                      <p className="font-semibold">{tt('By cost centre')}</p>
                      <ul className="mt-1 space-y-0.5">
                        {open.byCostCentre.map((c) => (
                          <li key={c.costCentre} className="flex max-w-md justify-between">
                            <span>{c.costCentre}</span>
                            <span>{npr(c.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
