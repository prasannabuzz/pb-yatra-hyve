import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { API_SCOPE_LABELS, type ApiCallView, type ApiClientView } from '@yatrahyve/shared';
import { dt, get, post } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, Tag } from '../ui';

/**
 * Operations → API clients (7.3): every agency's clients for the public booking API, how much each is used, and
 * suspending one (for abuse, a leaked key, or failing calls). The agency sees the reason; reinstating lifts it.
 */

type Row = ApiClientView & { agency: { id: string; code: string; name: string }; callsLast24h: number };
type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
const field = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';

const statusTag = (s: Row['status']) => (s === 'ACTIVE' ? <Tag tone="success">Active</Tag> : s === 'SUSPENDED' ? <Tag tone="danger">Suspended</Tag> : <Tag tone="neutral">Revoked</Tag>);

function Detail({ row, onChanged, onClose }: { row: Row; onChanged: () => void; onClose: () => void }) {
  const { can } = useAdmin();
  const [calls, setCalls] = useState<Page<ApiCallView> | null>(null);
  const [failed, setFailed] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCalls(null);
    get<Page<ApiCallView>>(`/api-clients/${row.id}/calls${failed ? '?failed=true' : ''}`)
      .then(setCalls)
      .catch((e) => setErr(e.message));
  }, [row.id, failed]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Drawer open onClose={onClose} title={`${row.name} · ${row.agency.name}`}>
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt className="text-ink-soft">Agency</dt>
          <dd>
            <Link to={`/agencies/${row.agency.id}`} className="font-semibold text-brand-700 hover:underline">
              {row.agency.name} ({row.agency.code})
            </Link>
          </dd>
          <dt className="text-ink-soft">Environment</dt>
          <dd>{row.environment === 'LIVE' ? 'Live' : 'Sandbox (test suppliers only)'}</dd>
          <dt className="text-ink-soft">Status</dt>
          <dd>{statusTag(row.status)}</dd>
          <dt className="text-ink-soft">Acts as</dt>
          <dd>{row.actingUser.name}</dd>
          <dt className="text-ink-soft">Scopes</dt>
          <dd>{row.scopes.map((s) => API_SCOPE_LABELS[s]).join(', ')}</dd>
          <dt className="text-ink-soft">Allowed addresses</dt>
          <dd className="font-mono text-xs">{row.ipAllowlist.join(', ') || 'Any'}</dd>
          <dt className="text-ink-soft">Rate limit</dt>
          <dd>{row.rateLimitPerMinute} a minute</dd>
          <dt className="text-ink-soft">Keys</dt>
          <dd className="font-mono text-xs">
            {row.keys
              .filter((k) => !k.revokedAt)
              .map((k) => `${k.prefix}_…${k.last4}`)
              .join(', ') || '—'}
          </dd>
          <dt className="text-ink-soft">Last used</dt>
          <dd>{dt(row.lastUsedAt)}</dd>
        </dl>
        {row.status === 'SUSPENDED' && (
          <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
            Suspended {dt(row.suspendedAt)}: {row.suspendedReason}
          </p>
        )}
        <ErrorNote msg={err} />
        {can('agency.manage') && row.status === 'ACTIVE' && (
          <div className="space-y-2 rounded-xl border border-line p-3">
            <label htmlFor="suspend-reason" className="block text-sm font-semibold">
              Reason the agency will see
            </label>
            <textarea id="suspend-reason" className={`${field} h-20 py-2`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            <Btn variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={() => act(() => post(`/api-clients/${row.id}/suspend`, { reason: reason.trim() }))}>
              Suspend client
            </Btn>
          </div>
        )}
        {can('agency.manage') && row.status === 'SUSPENDED' && (
          <Btn loading={busy} onClick={() => act(() => post(`/api-clients/${row.id}/reinstate`, {}))}>
            Reinstate client
          </Btn>
        )}
        <div>
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold">Recent calls</h3>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={failed} onChange={() => setFailed(!failed)} /> Failed only
            </label>
          </div>
          {!calls ? (
            <Loading rows={3} />
          ) : !calls.items.length ? (
            <EmptyNote>No calls</EmptyNote>
          ) : (
            <ul className="mt-2 divide-y divide-line text-xs">
              {calls.items.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  <span className="w-28 text-ink-soft">{dt(c.createdAt)}</span>
                  <Tag tone={c.status < 400 ? 'success' : c.status < 500 ? 'warning' : 'danger'}>{c.status}</Tag>
                  <span className="font-mono">
                    {c.method} {c.path}
                  </span>
                  {c.errorCode && <span className="font-mono text-ink-soft">{c.errorCode}</span>}
                  {c.bookingReference && (
                    <Link to={`/bookings/${c.bookingReference}`} className="font-mono text-brand-700 hover:underline">
                      {c.bookingReference}
                    </Link>
                  )}
                  <span className="ml-auto text-ink-faint">
                    {c.durationMs} ms · {c.ip}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Drawer>
  );
}

export function ApiClientsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (status) p.set('status', status);
    get<{ clients: Row[] }>(`/api-clients?${p}`)
      .then((r) => setRows(r.clients))
      .catch((e) => setErr(e.message));
  }, [q, status]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);
  const selected = rows?.find((r) => r.id === open) ?? null;
  return (
    <div>
      <PageHeader title="API clients" subtitle="Agencies’ programs booking through the public API (/api/v1). Suspend a client to stop its keys at once; the agency sees the reason." />
      <div className="mb-3 flex flex-wrap gap-2">
        <label className="sr-only" htmlFor="api-q">
          Search
        </label>
        <input id="api-q" className={`${field} max-w-xs`} placeholder="Agency or client name" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="sr-only" htmlFor="api-status">
          Status
        </label>
        <select id="api-status" className={`${field} max-w-[180px]`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="REVOKED">Revoked</option>
        </select>
      </div>
      <ErrorNote msg={err} />
      <Panel flush>
        {!rows ? (
          <Loading />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(r) => r.id}
            onRowClick={(r) => setOpen(r.id)}
            empty={<EmptyNote>No API clients</EmptyNote>}
            cardTitle={(r) => r.name}
            columns={[
              { key: 'agency', label: 'Agency', render: (r) => <span className="font-semibold">{r.agency.name}</span>, sort: (r) => r.agency.name },
              { key: 'name', label: 'Client', render: (r) => r.name, sort: (r) => r.name },
              { key: 'env', label: 'Environment', render: (r) => (r.environment === 'LIVE' ? <Tag tone="brand">Live</Tag> : <Tag tone="info">Sandbox</Tag>) },
              { key: 'status', label: 'Status', render: (r) => statusTag(r.status), sort: (r) => r.status },
              { key: 'calls', label: 'Calls (24 h)', render: (r) => r.callsLast24h, sort: (r) => r.callsLast24h },
              { key: 'used', label: 'Last used', render: (r) => dt(r.lastUsedAt), sort: (r) => r.lastUsedAt ?? '' },
            ]}
          />
        )}
      </Panel>
      {selected && <Detail row={selected} onChanged={load} onClose={() => setOpen(null)} />}
    </div>
  );
}
