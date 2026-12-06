/** The agency's bookings: tabs by stage, filters (product, who booked, text, dates), one row per booking. */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bus, Plane, Plus, Search } from 'lucide-react';
import { B2B_BOOKING_FILTER_STAGES, B2B_STAGE_LABELS, type B2bBookingListItem, type BookingStage } from '@yatrahyve/shared';
import { StatusPill, npr } from '@yatrahyve/ui';
import { day, dt, get, message } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, Field, Input, Loading, Select, cx } from '../ui';

import { tt, tx } from '../i18n';
interface ListResponse {
  items: B2bBookingListItem[];
  total: number;
  page: number;
  pageSize: number;
  stages: Record<BookingStage, number>;
  bookers: { id: string; name: string }[];
}

const FILTERS = ['product', 'bookedBy', 'q', 'from', 'to', 'customer'] as const;

export function BookingsPage() {
  const { can } = useBusiness();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<ListResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState(params.get('q') ?? '');
  // On phones the filters other than search fold away until asked for.
  const [more, setMore] = useState(() => ['product', 'bookedBy', 'from', 'to'].some((f) => params.get(f)));
  const stage = params.get('stage') ?? '';
  const page = Number(params.get('page') ?? 1);

  useEffect(() => {
    setErr(null);
    get<ListResponse>(`/bookings?${params.toString()}`)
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
  const filtered = FILTERS.some((f) => params.get(f));
  const all = data ? Object.values(data.stages).reduce((a, b) => a + b, 0) : 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{tt('Bookings')}</h1>
          <p className="mt-1 text-sm text-ink-soft">{tt('Every booking your agency has made, by anyone on your team.')}</p>
        </div>
        {can('b2b.booking.create') && (
          <Link to="/book" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
            <Plus className="h-4 w-4" aria-hidden /> {tt('New booking')}
          </Link>
        )}
      </div>

      <nav aria-label={tt('Booking stage')} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-1 border-b border-line">
          {[['', 'All', all] as const, ...B2B_BOOKING_FILTER_STAGES.map((s) => [s, B2B_STAGE_LABELS[s], data?.stages[s] ?? 0] as const)].map(([code, label, n]) => (
            <li key={code}>
              <button
                type="button"
                onClick={() => set({ stage: code || null })}
                aria-current={stage === code ? 'page' : undefined}
                className={cx('-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-semibold', stage === code ? 'border-brand-700 text-ink' : 'border-transparent text-ink-soft hover:text-ink')}
              >
                {label}
                <span className={cx('rounded-full px-1.5 text-[11px] tabular-nums', stage === code ? 'bg-brand-100 text-brand-800' : 'bg-mist text-ink-faint')}>{n}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <form
        className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          set({ q: text.trim() || null });
        }}
        role="search"
      >
        <Field filter label={tt('Search')} hint={tt('Reference, PNR, customer name, email or phone')}>
          {(p) => <Input {...p} value={text} onChange={(e) => setText(e.target.value)} placeholder={tt('YH…, PNR or customer')} />}
        </Field>
        <Field filter label={tt('Product')} className={cx(!more && 'hidden xl:block')}>
          {(p) => (
            <Select {...p} value={params.get('product') ?? ''} onChange={(e) => set({ product: e.target.value || null })}>
              <option value="">{tt('All')}</option>
              <option value="FLIGHT">{tt('Flights')}</option>
              <option value="BUS">{tt('Buses')}</option>
            </Select>
          )}
        </Field>
        <Field filter label={tt('Booked by')} className={cx(!more && 'hidden xl:block')}>
          {(p) => (
            <Select {...p} value={params.get('bookedBy') ?? ''} onChange={(e) => set({ bookedBy: e.target.value || null })}>
              <option value="">{tt('Anyone')}</option>
              <option value="me">{tt('Me')}</option>
              {data?.bookers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field filter label={tt('Booked from')} className={cx(!more && 'hidden xl:block')}>
          {(p) => <Input {...p} type="date" value={params.get('from') ?? ''} onChange={(e) => set({ from: e.target.value || null })} />}
        </Field>
        <Field filter label={tt('Booked to')} className={cx(!more && 'hidden xl:block')}>
          {(p) => <Input {...p} type="date" value={params.get('to') ?? ''} onChange={(e) => set({ to: e.target.value || null })} />}
        </Field>
        <div className="flex items-end gap-2">
          <Btn type="button" variant="secondary" className="h-11 xl:hidden" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? tt('Fewer filters') : tt('More filters')}
          </Btn>
          <Btn type="submit" className="h-11">
            <Search className="h-4 w-4" aria-hidden /> {tt('Search')}
          </Btn>
          {filtered && (
            <Btn
              type="button"
              variant="ghost"
              className="h-11"
              onClick={() => {
                setText('');
                setParams(stage ? { stage } : {}, { replace: true });
              }}
            >
              {tt('Clear')}
            </Btn>
          )}
        </div>
      </form>

      {params.get('customer') && <CustomerFilter id={params.get('customer')!} onClear={() => set({ customer: null })} />}
      <ErrorNote msg={err} />
      {!data ? (
        <Loading rows={5} />
      ) : data.items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-white p-8 text-center">
          <p className="font-semibold text-ink">{filtered || stage ? tt('No bookings match these filters.') : tt('No bookings yet.')}</p>
          {!filtered && !stage && can('b2b.booking.create') && (
            <Link to="/book" className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">
              {tt('Make your first booking')}
            </Link>
          )}
        </div>
      ) : (
        <>
          {/* Cards up to small laptops (the sidebar takes room), a table from xl up. */}
          <ul className="space-y-2 xl:hidden">
            {data.items.map((b) => (
              <li key={b.reference}>
                <Link to={`/bookings/${b.reference}`} className="block rounded-xl border border-line bg-white p-4 hover:border-brand-300">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-bold text-ink">{b.reference}</p>
                      <p className="truncate text-sm text-ink">{b.route}</p>
                      <p className="text-xs text-ink-soft">
                        {day(b.travelDate)} · {b.leadPassenger ?? b.customer.name}
                        {b.passengers > 1 ? tt(' +{0}', b.passengers - 1) : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-bold tabular-nums">{npr(b.money.total)}</p>
                      {b.money.commission > 0 && <p className="text-xs text-emerald-700">+{npr(b.money.commission)}</p>}
                      {b.money.agencyMarkup > 0 && <p className="text-xs text-ink-faint">{tx('Customer {0}', npr(b.money.customerPrice))}</p>}
                    </div>
                  </div>
                  <div className="mt-2">
                    <StatusPill status={b.status} label={tt(b.statusLabel)} />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-white xl:block">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-mist/60 text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                <tr>
                  <th scope="col" className="px-4 py-2.5">{tt('Booking')}</th>
                  <th scope="col" className="px-4 py-2.5">{tt('Trip')}</th>
                  <th scope="col" className="px-4 py-2.5">{tt('Passenger / customer')}</th>
                  <th scope="col" className="px-4 py-2.5">{tt('Status')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right">{tt('Fare')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right">{tt('Commission')}</th>
                  <th scope="col" className="px-4 py-2.5">{tt('Booked')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((b) => (
                  <tr key={b.reference} className="hover:bg-mist/40">
                    <td className="px-4 py-3">
                      <Link to={`/bookings/${b.reference}`} className="flex items-center gap-2 font-mono font-bold text-brand-800 hover:underline">
                        {b.productType === 'BUS' ? <Bus className="h-4 w-4 text-ink-faint" aria-label={tt('Bus')} /> : <Plane className="h-4 w-4 text-ink-faint" aria-label={tt('Flight')} />}
                        {b.reference}
                      </Link>
                      {b.pnr && <p className="text-xs text-ink-faint">{tx('PNR {0}', b.pnr)}</p>}
                    </td>
                    <td className="px-4 py-3">
                      <p className="whitespace-nowrap text-ink">{b.route}</p>
                      <p className="whitespace-nowrap text-xs text-ink-faint">{day(b.travelDate)}</p>
                    </td>
                    <td className="max-w-[220px] px-4 py-3">
                      <p className="truncate text-ink">
                        {b.leadPassenger ?? '—'}
                        {b.passengers > 1 ? <span className="text-ink-faint"> +{b.passengers - 1}</span> : null}
                      </p>
                      <p className="truncate text-xs text-ink-faint">{b.customer.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill status={b.status} label={tt(b.statusLabel)} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
                      {npr(b.money.total)}
                      {b.money.agencyMarkup > 0 && <span className="block text-xs font-normal text-ink-faint">{tx('Customer {0}', npr(b.money.customerPrice))}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-emerald-700">{b.money.commission > 0 ? npr(b.money.commission) : '—'}</td>
                    <td className="px-4 py-3">
                      <p className="whitespace-nowrap text-xs text-ink-soft">{dt(b.createdAt)}</p>
                      <p className="text-xs text-ink-faint">{b.bookedBy.name ?? '—'}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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

/** Shown while the list is filtered to one saved customer (from the customer's page). */
function CustomerFilter({ id, onClear }: { id: string; onClear: () => void }) {
  const { can } = useBusiness();
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!can('b2b.customer.manage')) return;
    get<{ customer: { fullName: string } }>(`/customers/${id}`)
      .then((r) => setName(r.customer.fullName))
      .catch(() => setName(null));
  }, [id, can]);
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
      {tt('Showing bookings for')}{' '}
      {name ? (
        <Link to={`/customers/${id}`} className="font-semibold text-brand-800 hover:underline">
          {name}
        </Link>
      ) : (
        tt('one customer')
      )}
      <Btn variant="ghost" size="sm" onClick={onClear}>
        {tt('Show all')}
      </Btn>
    </p>
  );
}
