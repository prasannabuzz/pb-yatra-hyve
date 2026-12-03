/**
 * Audit log (3.7): every staff write, sign-in and export, filtered by period, area, person, record and text,
 * with a CSV export of the same filter. Read-only: nobody can change or remove an entry.
 */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, ScrollText } from 'lucide-react';
import { AUDIT_ACTOR_LABELS, AUDIT_ACTOR_TYPES, auditAreaLabel, type AuditActorType, type AuditLogPage, type AuditLogRow } from '@yatrahyve/shared';
import { download, dt, get } from '../api';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Pagination, Panel, SearchBox, SelectSm, Tag, type Column } from '../ui';

const nepalToday = (offsetDays = 0) => new Date(Date.now() + 5.75 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
const FILTERS = ['from', 'to', 'area', 'actorId', 'actorType', 'action', 'entityType', 'entityId', 'q'] as const;
/** Clears every filter but the period. */
const CLEAR = { area: '', actorId: '', actorType: '', action: '', entityType: '', entityId: '', q: '' };

const actorTone = (t: AuditActorType) => (t === 'staff' ? 'brand' : t === 'anonymous' ? 'warning' : t === 'system' ? 'neutral' : 'info');

export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const from = params.get('from') ?? nepalToday(-29);
  const to = params.get('to') ?? nepalToday();
  const page = Number(params.get('page') ?? 1);
  const [term, setTerm] = useState(params.get('q') ?? '');
  const [data, setData] = useState<AuditLogPage | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<AuditLogRow | null>(null);
  const [exporting, setExporting] = useState(false);

  const query = () => {
    const s = new URLSearchParams({ from, to });
    for (const k of FILTERS) if (k !== 'from' && k !== 'to' && params.get(k)) s.set(k, params.get(k)!);
    return s;
  };

  useEffect(() => {
    setData(null);
    setErr(null);
    const s = query();
    s.set('page', String(page));
    s.set('pageSize', '50');
    get<AuditLogPage>(`/audit-logs?${s}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const setMany = (pairs: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(pairs)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    p.delete('page');
    setParams(p);
  };
  const set = (k: string, v: string) => setMany({ [k]: v });
  const filtered = FILTERS.some((k) => k !== 'from' && k !== 'to' && params.get(k));
  const record = params.get('entityType') && params.get('entityId');

  const exportCsv = async () => {
    setExporting(true);
    setErr(null);
    try {
      await download(`/audit-logs/export?${query()}`, `yatrahyve-audit-${from}-to-${to}.csv`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const columns: Column<AuditLogRow>[] = [
    { key: 'at', label: 'When', render: (r) => <span className="whitespace-nowrap text-xs tabular">{dt(r.at)}</span> },
    {
      key: 'who',
      label: 'Who',
      render: (r) => (
        <span className="flex flex-col">
          {(r.actorName || r.actorType === 'staff') && <span className="font-semibold text-ink">{r.actorName ?? 'Former staff'}</span>}
          {r.actorType !== 'staff' && (
            <span>
              <Tag tone={actorTone(r.actorType)}>{AUDIT_ACTOR_LABELS[r.actorType]}</Tag>
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'what',
      label: 'What',
      render: (r) => (
        <span className="flex flex-col">
          <span className="text-xs font-semibold text-ink-soft">{auditAreaLabel(r.action)}</span>
          <code className="break-all font-mono text-xs text-ink">{r.action}</code>
        </span>
      ),
    },
    {
      key: 'record',
      label: 'Record',
      render: (r) =>
        r.entityPath ? (
          <Link to={r.entityPath} onClick={(e) => e.stopPropagation()} className="font-mono text-xs font-bold text-brand-700 hover:underline">
            {r.entityLabel ?? r.entityId}
          </Link>
        ) : r.entityType ? (
          <span className="text-xs text-ink-soft">
            {r.entityType}
            {r.entityLabel ? ` · ${r.entityLabel}` : ''}
          </span>
        ) : (
          <span className="text-ink-faint">—</span>
        ),
    },
    { key: 'ip', label: 'IP', className: 'hidden xl:table-cell', hideOnCard: true, render: (r) => <span className="font-mono text-xs text-ink-soft">{r.ip ?? '—'}</span> },
  ];

  return (
    <div>
      <PageHeader
        title="Audit log"
        subtitle="Every staff change, sign-in and export, with who did it, when and from where. Entries can't be edited or removed. Times are shown in your browser's time zone."
        actions={
          <Btn variant="secondary" onClick={exportCsv} loading={exporting} disabled={!data || data.total === 0}>
            <Download className="h-4 w-4" /> Export CSV
          </Btn>
        }
      />
      <Panel flush>
        <div className="flex flex-wrap items-end gap-2 border-b border-line p-3">
          <label className="text-xs font-semibold text-ink-soft">
            From
            <input type="date" value={from} max={to} onChange={(e) => e.target.value && set('from', e.target.value)} className="mt-1 block h-9 rounded-lg border border-line-strong px-2 text-sm text-ink" />
          </label>
          <label className="text-xs font-semibold text-ink-soft">
            To
            <input type="date" value={to} min={from} max={nepalToday()} onChange={(e) => e.target.value && set('to', e.target.value)} className="mt-1 block h-9 rounded-lg border border-line-strong px-2 text-sm text-ink" />
          </label>
          <SelectSm label="Area" value={params.get('area') ?? ''} onChange={(v) => set('area', v)}>
            <option value="">All areas</option>
            {data?.facets.areas.map((a) => (
              <option key={a.area} value={a.area}>
                {a.label} ({a.count})
              </option>
            ))}
          </SelectSm>
          <SelectSm label="Staff member" value={params.get('actorId') ?? ''} onChange={(v) => set('actorId', v)}>
            <option value="">Anyone</option>
            {data?.facets.staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.count})
              </option>
            ))}
          </SelectSm>
          <SelectSm label="Kind of actor" value={params.get('actorType') ?? ''} onChange={(v) => set('actorType', v)}>
            <option value="">Staff, customers and others</option>
            {AUDIT_ACTOR_TYPES.map((t) => (
              <option key={t} value={t}>
                {AUDIT_ACTOR_LABELS[t]}
              </option>
            ))}
          </SelectSm>
          <SearchBox value={term} onChange={setTerm} onSubmit={() => set('q', term.trim())} placeholder="Search action, record ID, details, IP" />
          {filtered && (
            <Btn
              variant="ghost"
              size="sm"
              onClick={() => {
                setTerm('');
                setParams(new URLSearchParams({ from, to }));
              }}
            >
              Clear filters
            </Btn>
          )}
        </div>
        {record && (
          <p className="border-b border-line bg-surface-2 px-4 py-2 text-sm text-ink-soft">
            Showing one record: <b className="font-mono text-ink">{data?.logs.find((x) => x.entityLabel)?.entityLabel ?? `${params.get('entityType')} ${params.get('entityId')}`}</b>
          </p>
        )}
        <ErrorNote msg={err} />
        {!data ? (
          err ? null : <Loading rows={8} />
        ) : data.logs.length === 0 ? (
          <EmptyNote>{filtered ? 'Nothing matches these filters in this period.' : 'Nothing was recorded in this period.'}</EmptyNote>
        ) : (
          <>
            <DataTable rows={data.logs} rowKey={(r) => r.id} columns={columns} onRowClick={setOpen} cardTitle={(r) => <code className="font-mono text-xs">{r.action}</code>} />
            <div className="px-4 pb-3">
              <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams((x) => ({ ...Object.fromEntries(x), page: String(p) }))} />
            </div>
          </>
        )}
      </Panel>
      <AuditEntryDrawer row={open} onClose={() => setOpen(null)} onFilter={(pairs) => {
          setOpen(null);
          if ('q' in pairs) setTerm(pairs.q);
          setMany(pairs);
        }} />
    </div>
  );
}

function AuditEntryDrawer({ row: r, onClose, onFilter }: { row: AuditLogRow | null; onClose: () => void; onFilter: (pairs: Record<string, string>) => void }) {
  if (!r) return <Drawer open={false} onClose={onClose} title="" children={null} />;
  const meta = r.metadata ? Object.entries(r.metadata).filter(([k]) => k !== 'actorName') : [];
  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <ScrollText className="h-4 w-4 text-brand-600" /> <code className="break-all font-mono text-sm">{r.action}</code>
        </span>
      }
    >
      <div className="space-y-5 text-sm">
        <KV
          items={[
            ['When', dt(r.at)],
            ['Area', auditAreaLabel(r.action)],
            ['Who', r.actorName ?? AUDIT_ACTOR_LABELS[r.actorType]],
            ['Kind', AUDIT_ACTOR_LABELS[r.actorType]],
            ['Record', r.entityPath ? <Link to={r.entityPath} className="font-bold text-brand-700">{r.entityLabel ?? r.entityId}</Link> : r.entityType ? `${r.entityType} · ${r.entityLabel ?? r.entityId ?? ''}` : '—'],
            ['IP address', <span className="font-mono">{r.ip ?? '—'}</span>],
          ]}
        />
        <section>
          <h3 className="mb-2 font-bold text-ink">Details</h3>
          {meta.length ? (
            <dl className="divide-y divide-line rounded-lg border border-line">
              {meta.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 px-3 py-2">
                  <dt className="break-words font-semibold text-ink-soft">{k}</dt>
                  <dd className="break-words font-mono text-xs text-ink">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-ink-soft">No extra details were recorded.</p>
          )}
        </section>
        <section className="flex flex-wrap gap-2">
          {r.actorType === 'staff' && r.actorId && (
            <Btn variant="secondary" size="sm" onClick={() => onFilter({ ...CLEAR, actorId: r.actorId! })}>
              Everything by {r.actorName ?? 'this person'}
            </Btn>
          )}
          {r.entityType && r.entityId && (
            <Btn
              variant="secondary"
              size="sm"
              onClick={() => onFilter({ ...CLEAR, entityType: r.entityType!, entityId: r.entityId! })}
            >
              Everything on this record
            </Btn>
          )}
        </section>
      </div>
    </Drawer>
  );
}
