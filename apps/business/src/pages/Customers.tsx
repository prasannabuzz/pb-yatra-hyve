/** The agency's customers (5.3): search, sort, add, export. Each opens with their travellers and bookings. */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, Plus, Search, UsersRound } from 'lucide-react';
import type { AgencyCustomerListItem } from '@yatrahyve/shared';
import { dt, fileUrl, get, message } from '../api';
import { Btn, ErrorNote, Field, Input, Loading, Select } from '../ui';

import { tt, tx } from '../i18n';
interface ListResponse {
  items: AgencyCustomerListItem[];
  total: number;
  page: number;
  pageSize: number;
}

const SORTS = [
  ['recent', 'Last booked'],
  ['name', 'Name'],
  ['created', 'Newest added'],
] as const;

export function CustomersPage() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<ListResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState(params.get('q') ?? '');
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);

  useEffect(() => {
    setErr(null);
    get<ListResponse>(`/customers?${params.toString()}`)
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
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const exportQuery = new URLSearchParams([...(q ? [['q', q]] : []), ['sort', params.get('sort') ?? 'name']]).toString();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{tt('Customers')}</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-soft">{tt('Your agency’s customers and the people they book for. They’re your records: YatraHyve doesn’t contact them or use them for marketing.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={fileUrl(`/customers/export.csv?${exportQuery}`)} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-4 text-sm font-semibold text-ink hover:bg-mist">
            <Download className="h-4 w-4" aria-hidden /> {tt('Export CSV')}
          </a>
          <Link to="/customers/new" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
            <Plus className="h-4 w-4" aria-hidden /> {tt('Add customer')}
          </Link>
        </div>
      </div>

      <form
        role="search"
        className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-[minmax(0,1fr)_12rem_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          set({ q: text.trim() || null });
        }}
      >
        <Field filter label={tt('Search')} hint={tt('Name, email, phone, or a traveller’s name')}>
          {(p) => <Input {...p} value={text} onChange={(e) => setText(e.target.value)} placeholder={tt('Customer or traveller')} />}
        </Field>
        <Field filter label={tt('Sort by')}>
          {(p) => (
            <Select {...p} value={params.get('sort') ?? 'recent'} onChange={(e) => set({ sort: e.target.value === 'recent' ? null : e.target.value })}>
              {SORTS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex items-end gap-2">
          <Btn type="submit" className="h-11">
            <Search className="h-4 w-4" aria-hidden /> {tt('Search')}
          </Btn>
          {q && (
            <Btn
              type="button"
              variant="ghost"
              className="h-11"
              onClick={() => {
                setText('');
                set({ q: null });
              }}
            >
              {tt('Clear')}
            </Btn>
          )}
        </div>
      </form>

      <ErrorNote msg={err} />
      {!data ? (
        <Loading rows={5} />
      ) : data.items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-white p-8 text-center">
          <UsersRound className="mx-auto h-8 w-8 text-ink-faint" aria-hidden />
          <p className="mt-2 font-semibold text-ink">{q ? tt('No customers match this search.') : tt('No customers yet.')}</p>
          {!q && (
            <p className="mt-1 text-sm text-ink-soft">
              {tx('Add one here, or tick {0} when you book.', <span className="font-semibold">{tt('Save as a new customer')}</span>)}
            </p>
          )}
        </div>
      ) : (
        <>
          <ul className="space-y-2 md:hidden">
            {data.items.map((c) => (
              <li key={c.id}>
                <Link to={`/customers/${c.id}`} className="block rounded-xl border border-line bg-white p-4 hover:border-brand-300">
                  <p className="font-semibold text-ink">{c.fullName}</p>
                  <p className="truncate text-sm text-ink-soft">{[c.email, c.phone].filter(Boolean).join(' · ') || tt('No contact details')}</p>
                  <p className="mt-1 text-xs text-ink-faint">
                    {tx('{0} traveller{1} · {2} booking{3}{4}', c.travellers, c.travellers === 1 ? '' : 's', c.bookings, c.bookings === 1 ? '' : 's', c.lastBookedAt ? tt(' · last booked {0}', dt(c.lastBookedAt)) : '')}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-white md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-mist/60 text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                <tr>
                  <th scope="col" className="px-4 py-2.5">{tt('Customer')}</th>
                  <th scope="col" className="px-4 py-2.5">{tt('Contact')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right">{tt('Travellers')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right">{tt('Bookings')}</th>
                  <th scope="col" className="px-4 py-2.5">{tt('Last booked')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((c) => (
                  <tr key={c.id} className="hover:bg-mist/40">
                    <td className="px-4 py-3">
                      <Link to={`/customers/${c.id}`} className="font-semibold text-brand-800 hover:underline">
                        {c.fullName}
                      </Link>
                    </td>
                    <td className="max-w-[280px] px-4 py-3">
                      <p className="truncate text-ink">{c.email ?? '—'}</p>
                      <p className="text-xs text-ink-faint">{c.phone ?? ''}</p>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{c.travellers}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{c.bookings}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-soft">{c.lastBookedAt ? dt(c.lastBookedAt) : tt('Never')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-between text-sm">
              <p className="text-ink-soft">
                {tx('Page {0} of {1} · {2} customers', page, pages, data.total)}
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
