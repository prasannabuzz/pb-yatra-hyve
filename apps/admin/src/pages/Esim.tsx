import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import type { EsimOrderRow, EsimPackageAdminRow, EsimSyncRunView } from '@yatrahyve/shared';
import { dt, fx, get, npr, post, put } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Pagination, Panel, SearchBox, SelectSm, Status, Tabs, Tag } from '../ui';

/**
 * Operations → eSIM (6.2): eSIM orders to follow up (waiting, failed, delivered), the synced package catalogue
 * (hide a package from sale with a reason), and the catalogue sync. Retrying a failed delivery and refunding are
 * on the booking itself.
 */

type Tab = 'orders' | 'packages' | 'sync';
type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

export function EsimPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'orders';
  return (
    <div className="space-y-5">
      <PageHeader title="Travel eSIM" subtitle="eSIM orders, the package catalogue synced from eSIM suppliers, and the sync itself. Retry or refund a failed delivery from the booking." />
      <Tabs
        value={tab}
        onChange={(t) => setParams(t === 'orders' ? {} : { tab: t }, { replace: true })}
        tabs={[
          { value: 'orders', label: 'Orders' },
          { value: 'packages', label: 'Packages' },
          { value: 'sync', label: 'Catalogue sync' },
        ]}
      />
      {tab === 'orders' ? <Orders /> : tab === 'packages' ? <Packages /> : <Sync />}
    </div>
  );
}

const DELIVERY_TONE = { DELIVERED: 'success', FAILED: 'danger', PENDING: 'warning' } as const;

function Orders() {
  const nav = useNavigate();
  const [delivery, setDelivery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<EsimOrderRow> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    get<Page<EsimOrderRow>>(`/esim/orders?${new URLSearchParams({ page: String(page), ...(delivery ? { delivery } : {}) })}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [delivery, page]);
  return (
    <Panel
      flush
      title="Paid eSIM orders"
      subtitle="Failed deliveries are refunded automatically if not fixed in time; open one to retry it or refund now."
      actions={
        <SelectSm label="Delivery" value={delivery} onChange={(v) => (setDelivery(v), setPage(1))}>
          <option value="">All</option>
          <option value="PENDING">Waiting for the supplier</option>
          <option value="FAILED">Failed</option>
          <option value="DELIVERED">Delivered</option>
        </SelectSm>
      }
    >
      <ErrorNote msg={err} />
      {!data ? (
        <Loading />
      ) : (
        <>
          <DataTable
            rows={data.items}
            rowKey={(r) => r.reference}
            onRowClick={(r) => nav(`/bookings/${r.reference}`)}
            cardTitle={(r) => r.reference}
            empty={<EmptyNote>No eSIM orders</EmptyNote>}
            columns={[
              { key: 'ref', label: 'Booking', render: (r) => <span className="font-mono font-semibold">{r.reference}</span> },
              {
                key: 'pkg',
                label: 'eSIM',
                render: (r) => (
                  <span>
                    {r.quantity} × {r.packageTitle}
                    <span className="block text-xs text-ink-soft">
                      {r.destinationName}
                      {r.testInventory ? ' · test inventory' : ''}
                    </span>
                  </span>
                ),
              },
              { key: 'ch', label: 'Sold', render: (r) => (r.agencyName ? <span>Agency<span className="block text-xs text-ink-soft">{r.agencyName}</span></span> : 'Consumer site') },
              { key: 'amt', label: 'Amount', render: (r) => npr(r.totalAmount), sort: (r) => r.totalAmount },
              {
                key: 'dl',
                label: 'Delivery',
                render: (r) => (
                  <span>
                    <Tag tone={DELIVERY_TONE[r.delivery]}>{r.delivery === 'PENDING' ? 'Waiting' : r.delivery === 'FAILED' ? 'Failed' : 'Delivered'}</Tag>
                    <span className="block text-xs text-ink-soft">
                      {r.deliveryAttempts} attempt{r.deliveryAttempts === 1 ? '' : 's'}
                      {r.delivery !== 'DELIVERED' && r.lastError ? ` · ${r.lastError}` : ''}
                    </span>
                  </span>
                ),
              },
              { key: 'st', label: 'Status', render: (r) => <Status s={r.status} label={r.statusLabel} /> },
              { key: 'at', label: 'Booked', render: (r) => dt(r.createdAt), sort: (r) => r.createdAt },
            ]}
          />
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}

function Packages() {
  const { can } = useAdmin();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [state, setState] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<(Page<EsimPackageAdminRow> & { counts: { onSale: number; hidden: number; inactive: number } }) | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<EsimPackageAdminRow | null>(null);
  const load = useCallback(() => {
    get<typeof data>(`/esim/packages?${new URLSearchParams({ page: String(page), ...(query ? { q: query } : {}), ...(state ? { state } : {}) })}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [page, query, state]);
  useEffect(load, [load]);
  const manage = can('supplier.manage');

  return (
    <>
      <Panel
        flush
        title="Packages"
        subtitle={data ? `${data.counts.onSale} on sale · ${data.counts.hidden} hidden by Operations · ${data.counts.inactive} no longer offered by the supplier` : undefined}
        actions={
          <div className="flex flex-wrap gap-2">
            <SearchBox value={q} onChange={setQ} placeholder="Country, region or package" onSubmit={() => (setQuery(q.trim()), setPage(1))} />
            <SelectSm label="Show" value={state} onChange={(v) => (setState(v), setPage(1))}>
              <option value="">All</option>
              <option value="ON_SALE">On sale</option>
              <option value="HIDDEN">Hidden</option>
              <option value="INACTIVE">No longer offered</option>
            </SelectSm>
          </div>
        }
      >
        <ErrorNote msg={err} />
        {!data ? (
          <Loading />
        ) : (
          <>
            <DataTable
              rows={data.items}
              rowKey={(r) => r.id}
              onRowClick={manage ? setOpen : undefined}
              cardTitle={(r) => r.title}
              empty={<EmptyNote>No packages. Run a catalogue sync.</EmptyNote>}
              columns={[
                {
                  key: 't',
                  label: 'Package',
                  render: (r) => (
                    <span>
                      <span className="font-semibold">{r.title}</span>
                      <span className="block text-xs text-ink-soft">
                        {r.supplier} · <span className="font-mono">{r.supplierPackageId}</span>
                      </span>
                    </span>
                  ),
                },
                { key: 'd', label: 'Destination', render: (r) => <span>{r.destinationName}<span className="block text-xs text-ink-soft">{r.kind === 'LOCAL' ? 'Country' : `${r.kind === 'GLOBAL' ? 'Global' : 'Region'} · ${r.countries.length} countries`}</span></span>, sort: (r) => r.destinationName },
                { key: 'p', label: 'Plan', render: (r) => `${r.dataLabel} · ${r.validityDays} days` },
                { key: 'c', label: 'Supplier cost', render: (r) => <span>{fx(r.supplierCurrency, r.supplierPrice)}{r.retailPrice ? <span className="block text-xs text-ink-soft">RRP {fx(r.supplierCurrency, r.retailPrice)}</span> : null}</span>, sort: (r) => r.supplierPrice },
                { key: 'n', label: 'Consumer price', render: (r) => (r.consumerPrice == null ? <span className="text-xs text-rhodo-700">No exchange rate</span> : npr(r.consumerPrice)), sort: (r) => r.consumerPrice ?? 0 },
                {
                  key: 's',
                  label: 'Sale',
                  render: (r) =>
                    !r.active ? (
                      <Tag tone="neutral">No longer offered</Tag>
                    ) : r.hidden ? (
                      <span>
                        <Tag tone="danger">Hidden</Tag>
                        {r.hiddenReason && <span className="block max-w-[14rem] text-xs text-ink-soft">{r.hiddenReason}</span>}
                      </span>
                    ) : (
                      <Tag tone="success">On sale</Tag>
                    ),
                },
                { key: 'y', label: 'Synced', render: (r) => dt(r.syncedAt), hideOnCard: true },
              ]}
            />
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </Panel>
      {open && (
        <VisibilityDrawer
          p={open}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            load();
          }}
        />
      )}
    </>
  );
}

function VisibilityDrawer({ p, onClose, onSaved }: { p: EsimPackageAdminRow; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const hide = !p.hidden;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await put(`/esim/packages/${p.id}/visibility`, { hidden: hide, ...(hide ? { reason: reason.trim() } : {}) });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={p.title}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant={hide ? 'danger' : 'primary'} onClick={save} loading={busy} disabled={hide && reason.trim().length < 3}>
            {hide ? 'Hide from sale' : 'Put back on sale'}
          </Btn>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <ErrorNote msg={err} />
        <p className="text-ink-soft">
          {p.supplier} · {p.supplierPackageId} · {p.dataLabel}, {p.validityDays} days · {p.destinationName}
        </p>
        {!p.active && <p className="rounded-lg bg-mist px-3 py-2 text-ink">The supplier no longer offers this package, so it isn’t sold whatever you choose here.</p>}
        {hide ? (
          <label className="block">
            <span className="mb-1 block font-semibold text-ink">Why hide it?</span>
            <input className="h-10 w-full rounded-lg border border-line-strong bg-white px-3 focus:border-brand-500 focus:outline-none" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            <span className="mt-1 block text-xs text-ink-soft">Goes in the audit trail. Customers and agencies just stop seeing the package; bookings already made aren’t affected. It stays hidden across syncs.</span>
          </label>
        ) : (
          <p className="text-ink-soft">Hidden: {p.hiddenReason ?? 'no reason recorded'}. Putting it back makes it bookable again at the current price.</p>
        )}
      </div>
    </Drawer>
  );
}

function Sync() {
  const { can } = useAdmin();
  const [runs, setRuns] = useState<EsimSyncRunView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    get<{ runs: EsimSyncRunView[] }>('/esim/sync-runs')
      .then((r) => setRuns(r.runs))
      .catch((e) => setErr(e.message));
  }, []);
  const sync = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await post<{ results: { supplier: string; ok: boolean; added: number; updated: number; removed: number; priceChanges: number; error?: string | null }[]; runs: EsimSyncRunView[] }>('/esim/sync', {});
      setRuns(r.runs);
      setMsg(r.results.map((x) => (x.ok ? `${x.supplier}: ${x.added} new, ${x.removed} taken off sale, ${x.priceChanges} price changes` : `${x.supplier}: failed (${x.error})`)).join(' · ') || 'No eSIM supplier is open.');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      flush
      title="Catalogue sync"
      subtitle="Packages and prices are refreshed from each eSIM supplier on a schedule. A sync that returns nothing changes nothing; packages a supplier stops offering are taken off sale."
      actions={
        can('supplier.manage') ? (
          <Btn size="sm" onClick={sync} loading={busy}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Sync now
          </Btn>
        ) : undefined
      }
    >
      <ErrorNote msg={err} />
      {msg && (
        <div role="status" className="mx-4 mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {msg}
        </div>
      )}
      {!runs ? (
        <Loading />
      ) : (
        <DataTable
          rows={runs}
          rowKey={(r) => r.id}
          cardTitle={(r) => `${r.supplier} · ${dt(r.startedAt)}`}
          empty={<EmptyNote>No sync yet</EmptyNote>}
          columns={[
            { key: 'at', label: 'Started', render: (r) => dt(r.startedAt) },
            { key: 'sup', label: 'Supplier', render: (r) => r.supplier },
            { key: 'st', label: 'Result', render: (r) => (r.status === 'OK' ? <Tag tone="success">OK</Tag> : r.status === 'FAILED' ? <span><Tag tone="danger">Failed</Tag><span className="block max-w-[18rem] text-xs text-rhodo-700">{r.error}</span></span> : <Tag tone="warning">Running</Tag>) },
            { key: 'ch', label: 'Changes', render: (r) => `${r.added} new · ${r.updated} updated · ${r.removed} removed · ${r.priceChanges} price changes` },
            { key: 'by', label: 'By', render: (r) => r.triggeredBy ?? 'Schedule' },
          ]}
        />
      )}
    </Panel>
  );
}
