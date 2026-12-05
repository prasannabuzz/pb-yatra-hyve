/**
 * Invoices and credit notes (5.5): YatraHyve's invoices to the agency for its bookings, and the credit notes
 * issued when a refund is paid. Each downloads as a PDF.
 */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import type { InvoiceView } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { dt, fileUrl, get, message } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, Field, Input, Loading, Panel, Select, Tag } from '../ui';

interface InvoiceList {
  invoices: InvoiceView[];
  total: number;
  page: number;
  pageSize: number;
}

export function InvoicesPage() {
  const { can } = useBusiness();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<InvoiceList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState(params.get('q') ?? '');
  const page = Number(params.get('page') ?? 1);

  useEffect(() => {
    setErr(null);
    get<InvoiceList>(`/invoices?${params.toString()}`)
      .then(setData)
      .catch((e) => setErr(message(e)));
  }, [params]);
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('q') ?? '') !== q.trim()) set({ q: q.trim() || null });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v);
    else next.delete(k);
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const bookingLink = (ref: string) =>
    can('b2b.booking.view') ? (
      <Link to={`/bookings/${ref}`} className="font-mono text-brand-700 hover:underline">
        {ref}
      </Link>
    ) : (
      <span className="font-mono">{ref}</span>
    );
  const pdf = (i: InvoiceView) => (
    <a href={fileUrl(`/invoices/${i.id}/pdf`)} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline" aria-label={`Download ${i.number} as PDF`}>
      <Download className="h-4 w-4" aria-hidden /> PDF
    </a>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">Invoices</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">YatraHyve’s invoices for your bookings, and the credit notes issued when a refund is paid.</p>
      </div>
      <form className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => e.preventDefault()}>
        <Field filter label="Invoice or booking">
          {(p) => <Input {...p} type="search" value={q} placeholder="Number or reference" onChange={(e) => setQ(e.target.value)} />}
        </Field>
        <Field filter label="Type">
          {(p) => (
            <Select {...p} value={params.get('kind') ?? ''} onChange={(e) => set({ kind: e.target.value || null })}>
              <option value="">Invoices and credit notes</option>
              <option value="INVOICE">Invoices</option>
              <option value="CREDIT_NOTE">Credit notes</option>
            </Select>
          )}
        </Field>
        <Field filter label="Issued from">
          {(p) => <Input {...p} type="date" value={params.get('from') ?? ''} onChange={(e) => set({ from: e.target.value || null })} />}
        </Field>
        <Field filter label="Issued to">
          {(p) => <Input {...p} type="date" value={params.get('to') ?? ''} onChange={(e) => set({ to: e.target.value || null })} />}
        </Field>
      </form>
      <ErrorNote msg={err} />
      {!data ? (
        !err && <Loading rows={6} />
      ) : (
        <Panel flush>
          {data.invoices.length === 0 ? (
            <p className="p-4 text-sm text-ink-soft">No invoices match these filters. An invoice is issued when a booking’s ticket is issued.</p>
          ) : (
            <>
              <ul className="divide-y divide-line md:hidden">
                {data.invoices.map((i) => (
                  <li key={i.id} className="flex items-start justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold text-ink">{i.number}</p>
                      <p className="text-sm text-ink-soft">
                        {i.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Invoice'} · {bookingLink(i.bookingReference)}
                      </p>
                      <p className="text-xs text-ink-faint">{dt(i.issuedAt)}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-bold tabular-nums">{npr(i.total)}</p>
                      {pdf(i)}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-mist/60 text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">Number</th>
                      <th scope="col" className="px-4 py-2.5">Type</th>
                      <th scope="col" className="px-4 py-2.5">Booking</th>
                      <th scope="col" className="px-4 py-2.5">Issued</th>
                      <th scope="col" className="px-4 py-2.5 text-right">VAT</th>
                      <th scope="col" className="px-4 py-2.5 text-right">Total</th>
                      <th scope="col" className="px-4 py-2.5"><span className="sr-only">Download</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.invoices.map((i) => (
                      <tr key={i.id}>
                        <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold">{i.number}</td>
                        <td className="px-4 py-3">
                          <Tag tone={i.kind === 'CREDIT_NOTE' ? 'warning' : 'neutral'}>{i.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Invoice'}</Tag>
                          {i.originalNumber && <p className="mt-0.5 text-xs text-ink-faint">for {i.originalNumber}</p>}
                        </td>
                        <td className="px-4 py-3">{bookingLink(i.bookingReference)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-soft">{dt(i.issuedAt)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-ink-soft">{npr(i.vatAmount)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{npr(i.total)}</td>
                        <td className="px-4 py-3 text-right">{pdf(i)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Panel>
      )}
      {data && pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <p className="text-ink-soft">
            Page {page} of {pages} · {data.total} documents
          </p>
          <div className="flex gap-2">
            <Btn variant="secondary" size="sm" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>
              Previous
            </Btn>
            <Btn variant="secondary" size="sm" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>
              Next
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}
