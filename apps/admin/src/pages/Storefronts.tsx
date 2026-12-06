import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, ExternalLink } from 'lucide-react';
import { OFFERINGS, STOREFRONT_STATUS_LABEL, STOREFRONT_STATUSES, type StorefrontListItem, type StorefrontSales, type StorefrontStatus, type StorefrontView } from '@yatrahyve/shared';
import { download, dt, get, npr, post } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, Tag } from '../ui';

/**
 * Operations → Storefronts (7.6): agencies' white-label consumer sites. Operations approves a storefront before it
 * opens, asks for changes, and can take a live one down (and reopen it). Every decision is kept with its note and
 * audited. Each storefront's sales, with the agency's markup and commission credited to its wallet.
 */

type History = { from: string | null; to: string; by: string | null; byStaff: boolean; note: string | null; at: string }[];
const field = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';
const productLabel = (code: string) => OFFERINGS.find((o) => o.code === code)?.label ?? code;

export const storefrontTag = (s: StorefrontStatus) => {
  const tone = s === 'ACTIVE' ? 'success' : s === 'SUBMITTED' ? 'warning' : s === 'DRAFT' ? 'neutral' : 'danger';
  return <Tag tone={tone}>{STOREFRONT_STATUS_LABEL[s]}</Tag>;
};

function Swatch({ colour, label }: { colour: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="h-4 w-4 rounded ring-1 ring-line" style={{ background: colour }} aria-hidden /> {label} <span className="font-mono text-ink-faint">{colour}</span>
    </span>
  );
}

function Sales({ id }: { id: string }) {
  const [s, setS] = useState<StorefrontSales | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<StorefrontSales>(`/storefronts/${id}/sales`)
      .then(setS)
      .catch((e) => setErr(e.message));
  }, [id]);
  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">Sales (last 30 days)</h3>
        <Btn size="sm" variant="secondary" onClick={() => download(`/storefronts/${id}/sales?format=csv`, 'storefront-sales.csv').catch((e) => setErr(e.message))}>
          <Download className="h-3.5 w-3.5" /> CSV
        </Btn>
      </div>
      <ErrorNote msg={err} />
      {!s ? (
        <Loading rows={2} />
      ) : (
        <>
          <dl className="mt-2 grid grid-cols-4 gap-2 text-center text-xs">
            {[
              ['Bookings', s.bookings],
              ['Issued', s.issued],
              ['Sales', npr(s.sales)],
              ['Agency earnings', npr(s.earnings)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-mist p-2">
                <dt className="text-ink-soft">{k}</dt>
                <dd className="font-bold">{v}</dd>
              </div>
            ))}
          </dl>
          {!s.rows.length ? (
            <EmptyNote>No bookings yet</EmptyNote>
          ) : (
            <ul className="mt-2 divide-y divide-line text-xs">
              {s.rows.slice(0, 20).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  <Link to={`/bookings/${r.reference}`} className="font-mono text-brand-700 hover:underline">
                    {r.reference}
                  </Link>
                  <span>{r.productType}</span>
                  <Tag>{r.status}</Tag>
                  <span className="ml-auto">
                    {npr(r.totalAmount)} · earns {npr(r.earnings)} {r.credited ? '(credited)' : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function Detail({ id, onChanged, onClose }: { id: string; onChanged: () => void; onClose: () => void }) {
  const { can } = useAdmin();
  const [sf, setSf] = useState<StorefrontView | null>(null);
  const [history, setHistory] = useState<History>([]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    get<{ storefront: StorefrontView; history: History }>(`/storefronts/${id}`)
      .then((r) => (setSf(r.storefront), setHistory(r.history)))
      .catch((e) => setErr(e.message));
  }, [id]);
  const review = async (action: 'approve' | 'reject' | 'suspend' | 'reinstate') => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ storefront: StorefrontView; history: History }>(`/storefronts/${id}/review`, { action, note: note.trim() || null });
      setSf(r.storefront);
      setHistory(r.history);
      setNote('');
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const needsNote = note.trim().length < 5;
  return (
    <Drawer open onClose={onClose} title={sf ? `${sf.brand.displayName} · ${sf.agency.name}` : 'Storefront'}>
      {!sf ? (
        <>
          <ErrorNote msg={err} />
          <Loading />
        </>
      ) : (
        <div className="space-y-5">
          {/* What customers will see: the agency's colours, logo and name. */}
          <div className="overflow-hidden rounded-xl border border-line">
            <div className="flex items-center gap-3 p-4 text-white" style={{ background: sf.brand.primaryColor }}>
              {sf.brand.logoUrl && <img src={sf.brand.logoUrl} alt="Logo" className="h-10 w-auto max-w-[120px] rounded bg-white object-contain p-1" />}
              <div>
                <p className="text-lg font-extrabold">{sf.brand.displayName}</p>
                {sf.brand.tagline && <p className="text-sm opacity-90">{sf.brand.tagline}</p>}
              </div>
              <span className="ml-auto rounded-full px-3 py-1 text-xs font-bold text-ink" style={{ background: sf.brand.accentColor }}>
                Search
              </span>
            </div>
            <div className="flex flex-wrap gap-3 p-3">
              <Swatch colour={sf.brand.primaryColor} label="Main" />
              <Swatch colour={sf.brand.accentColor} label="Accent" />
            </div>
          </div>
          <dl className="grid grid-cols-[140px_1fr] gap-2 text-sm">
            <dt className="text-ink-soft">Agency</dt>
            <dd>
              <Link to={`/agencies/${sf.agency.id}`} className="font-semibold text-brand-700 hover:underline">
                {sf.agency.name} ({sf.agency.code})
              </Link>{' '}
              <Tag>{sf.agency.status}</Tag>
            </dd>
            <dt className="text-ink-soft">Status</dt>
            <dd>{storefrontTag(sf.status)}</dd>
            <dt className="text-ink-soft">Address</dt>
            <dd>
              <a href={sf.subdomainUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-brand-700 hover:underline">
                {sf.subdomainUrl} <ExternalLink className="h-3 w-3" />
              </a>
            </dd>
            <dt className="text-ink-soft">Own domain</dt>
            <dd className="font-mono text-xs">
              {sf.customDomain ? (
                <>
                  {sf.customDomain} {sf.domainVerification?.verifiedAt ? <Tag tone="success">Verified</Tag> : <Tag tone="warning">Not verified</Tag>}
                </>
              ) : (
                '—'
              )}
            </dd>
            <dt className="text-ink-soft">Contact</dt>
            <dd>
              {sf.contact.email} · {sf.contact.phone}
              {sf.contact.address && <span className="block text-xs text-ink-soft">{sf.contact.address}</span>}
            </dd>
            <dt className="text-ink-soft">Sells</dt>
            <dd>{sf.products.map(productLabel).join(', ') || '—'}</dd>
            <dt className="text-ink-soft">Sent for review</dt>
            <dd>{dt(sf.submittedAt)}</dd>
          </dl>

          <div>
            <h3 className="text-sm font-bold">Pages</h3>
            {!sf.pages.length ? (
              <p className="text-sm text-ink-faint">No pages</p>
            ) : (
              <div className="mt-2 space-y-2">
                {sf.pages.map((p) => (
                  <details key={p.slug} className="rounded-lg border border-line p-2 text-sm">
                    <summary className="cursor-pointer font-semibold">
                      {p.title} {!p.published && <Tag>Hidden</Tag>}
                    </summary>
                    <p className="mt-2 whitespace-pre-line text-ink-soft">{p.body}</p>
                  </details>
                ))}
              </div>
            )}
          </div>

          <ErrorNote msg={err} />
          {can('storefront.manage') && sf.status !== 'DRAFT' && (
            <div className="space-y-2 rounded-xl border border-line p-3">
              <label htmlFor="sf-note" className="block text-sm font-semibold">
                Note for the agency
              </label>
              <textarea id="sf-note" className={`${field} h-20 py-2`} value={note} maxLength={1000} placeholder="Required to ask for changes or take the storefront down" onChange={(e) => setNote(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                {sf.status === 'SUBMITTED' && (
                  <>
                    <Btn loading={busy} disabled={sf.agency.status !== 'APPROVED'} onClick={() => review('approve')}>
                      Approve and open
                    </Btn>
                    <Btn variant="secondary" loading={busy} disabled={needsNote} onClick={() => review('reject')}>
                      Ask for changes
                    </Btn>
                  </>
                )}
                {sf.status === 'ACTIVE' && (
                  <Btn variant="danger" loading={busy} disabled={needsNote} onClick={() => review('suspend')}>
                    Take down
                  </Btn>
                )}
                {sf.status === 'SUSPENDED' && (
                  <Btn loading={busy} onClick={() => review('reinstate')}>
                    Reopen
                  </Btn>
                )}
              </div>
              {sf.status === 'SUBMITTED' && sf.agency.status !== 'APPROVED' && <p className="text-xs text-ink-soft">The agency must be approved before its storefront can open.</p>}
            </div>
          )}

          <Sales id={sf.id} />

          <div>
            <h3 className="text-sm font-bold">History</h3>
            <ul className="mt-2 space-y-1.5 text-xs">
              {history.map((h, i) => (
                <li key={i} className="rounded-lg bg-mist p-2">
                  <span className="font-semibold">{h.from ? `${STOREFRONT_STATUS_LABEL[h.from as StorefrontStatus] ?? h.from} → ` : ''}{STOREFRONT_STATUS_LABEL[h.to as StorefrontStatus] ?? h.to}</span> · {dt(h.at)} · {h.by ?? 'System'}
                  {h.byStaff ? ' (Operations)' : ''}
                  {h.note && <span className="block text-ink-soft">{h.note}</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Drawer>
  );
}

export function StorefrontsPage() {
  const [rows, setRows] = useState<StorefrontListItem[] | null>(null);
  const [status, setStatus] = useState<string>('SUBMITTED');
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ storefronts: StorefrontListItem[] }>(`/storefronts${status ? `?status=${status}` : ''}`)
      .then((r) => setRows(r.storefronts))
      .catch((e) => setErr(e.message));
  }, [status]);
  useEffect(load, [load]);
  return (
    <div>
      <PageHeader title="Storefronts" subtitle="Agencies’ own consumer sites. Approve one before it opens; take a live one down with a note the agency sees. Sales there are paid to YatraHyve and earn the agency its markup and commission." />
      <div className="mb-3 flex flex-wrap gap-2">
        <label className="sr-only" htmlFor="sf-status">
          Status
        </label>
        <select id="sf-status" className={`${field} max-w-[220px]`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {STOREFRONT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STOREFRONT_STATUS_LABEL[s]}
            </option>
          ))}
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
            empty={<EmptyNote>No storefronts</EmptyNote>}
            cardTitle={(r) => r.displayName}
            columns={[
              { key: 'name', label: 'Storefront', render: (r) => <span className="font-semibold">{r.displayName}</span>, sort: (r) => r.displayName },
              { key: 'agency', label: 'Agency', render: (r) => r.agency.name, sort: (r) => r.agency.name },
              { key: 'address', label: 'Address', render: (r) => <span className="font-mono text-xs">{r.customDomain && r.domainVerified ? r.customDomain : r.subdomain}</span> },
              { key: 'status', label: 'Status', render: (r) => storefrontTag(r.status), sort: (r) => r.status },
              { key: 'submitted', label: 'Sent for review', render: (r) => dt(r.submittedAt), sort: (r) => r.submittedAt ?? '' },
              { key: 'updated', label: 'Updated', render: (r) => dt(r.updatedAt), sort: (r) => r.updatedAt },
            ]}
          />
        )}
      </Panel>
      {open && <Detail id={open} onChanged={load} onClose={() => setOpen(null)} />}
    </div>
  );
}
