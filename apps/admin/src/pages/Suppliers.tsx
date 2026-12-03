import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, Bus, CheckCircle2, Clock, FlaskConical, KeyRound, Power, RefreshCw, ServerCrash, ShieldAlert, XCircle, Zap } from 'lucide-react';
import { AirlineMonogram, StatusPill, cx } from '@yatrahyve/ui';
import { PRODUCT_LABELS, SUPPLIER_VERIFICATION_LABELS, type SupplierView } from '@yatrahyve/shared';
import { ago, api, dt, get, post } from '../api';
import { useAdmin } from '../context';
import { HBarList, SERIES, StackBar, STATUS_COLORS } from '../components/charts';
import { Btn, DataTable, Drawer, ErrorNote, Loading, PageHeader, Panel, StatCard, Status, Tabs, Tag } from '../ui';
import { SupplierManagement, VERIFICATION_TONE, type ManagementSection, type ManagementSummary } from './SupplierManagement';
import { ApiLogsPage } from './Other';

interface Logs {
  total: number;
  logs: { id: string; provider: string; operation: string; outcome: string; responseStatus: number | null; durationMs: number | null; createdAt: string; errorMessage: string | null }[];
  summary24h: { provider: string; operation: string; outcome: string; count: number; avgMs: number }[];
}

const CAP_LABEL: Record<string, string> = {
  roundTrip: 'Round-trip search',
  infants: 'Infant passengers',
  holds: 'Seat holds (PNR)',
  fareRevalidation: 'Fare revalidation',
  cancellation: 'Online cancellation',
  refund: 'Online refund',
  invoiceDownload: 'Invoice download',
  flightStatus: 'Flight status',
  transactionLookup: 'Transaction lookup',
  partialCancellation: 'Cancel some seats',
};

const HEALTH_LABEL: Record<SupplierView['health'], string> = {
  HEALTHY: 'Healthy',
  DEGRADED: 'Degraded',
  DOWN: 'Down',
  DISABLED: 'Switched off',
  NOT_CONFIGURED: 'Not configured',
  UNKNOWN: 'No data yet',
};

export function SuppliersPage() {
  const { can } = useAdmin();
  const [params, setParams] = useSearchParams();
  const canView = can('supplier.view');
  const tab = canView ? (params.get('tab') ?? 'overview') : 'logs';
  const [suppliers, setSuppliers] = useState<SupplierView[] | null>(null);
  const [storage, setStorage] = useState(true);
  const [summaries, setSummaries] = useState<Record<string, ManagementSummary>>({});
  const [logs, setLogs] = useState<Logs | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!canView) return;
    get<{ suppliers: SupplierView[]; credentialStorage: boolean; management?: Record<string, ManagementSummary> }>('/suppliers')
      .then((r) => {
        setSuppliers(r.suppliers);
        setStorage(r.credentialStorage);
        setSummaries(r.management ?? {});
      })
      .catch((e) => setErr(e.message));
    if (can('integration.logs.view')) get<Logs>('/api-logs?outcome=FAILED&pageSize=8').then(setLogs).catch((e) => setErr(e.message));
    else setLogs({ total: 0, logs: [], summary24h: [] });
  }, [canView, can]);
  useEffect(load, [load]);

  const replace = (s: SupplierView) => {
    setSuppliers((xs) => xs?.map((x) => (x.code === s.code ? s : x)) ?? null);
    // Actions (health check, credentials) make calls of their own; refresh the call stats too.
    if (can('integration.logs.view')) get<Logs>('/api-logs?outcome=FAILED&pageSize=8').then(setLogs).catch(() => undefined);
  };

  return (
    <div>
      <PageHeader title="Suppliers" subtitle="Airlines and bus operators: who they are, what we agreed, which routes we sell, and how their connection is doing." />
      <div className="mb-4">
        <Tabs
          value={tab}
          onChange={(v) => setParams(v === 'overview' ? {} : { tab: v })}
          tabs={[...(canView ? [{ value: 'overview', label: 'Overview' }] : []), ...(can('integration.logs.view') ? [{ value: 'logs', label: 'API call log' }] : [])]}
        />
      </div>
      {tab === 'logs' ? (
        <ApiLogsPage />
      ) : (
        <>
          <ErrorNote msg={err} />
          {!suppliers || !logs ? (
            <Loading rows={6} />
          ) : (
            <div className="space-y-4">
              {suppliers.map((s) => (
                <SupplierCard key={s.code} s={s} logs={logs} storage={storage} summary={summaries[s.code]} onSummary={(x) => setSummaries((m) => ({ ...m, [s.code]: x }))} onReload={load} onChange={replace} onError={setErr} />
              ))}
              {logs.logs.length > 0 && (
                <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
                  <Panel title="Recent failed calls" subtitle="Payloads masked" flush actions={<button onClick={() => setParams({ tab: 'logs' })} className="text-xs font-bold text-brand-700">Full log →</button>}>
                    <DataTable
                      rows={logs.logs}
                      rowKey={(l) => l.id}
                      cardTitle={(l) => l.operation}
                      columns={[
                        { key: 't', label: 'Time', render: (l) => <span className="text-ink-soft">{ago(l.createdAt)}</span> },
                        { key: 'p', label: 'Supplier', render: (l) => <span className="font-mono text-xs">{l.provider}</span> },
                        { key: 'op', label: 'Operation', hideOnCard: true, render: (l) => <span className="font-mono text-xs">{l.operation}</span> },
                        { key: 'o', label: 'Outcome', render: (l) => <Status s={l.outcome} /> },
                        { key: 'e', label: 'Error', render: (l) => <span className="block max-w-xs truncate text-xs text-ink-soft" title={l.errorMessage ?? ''}>{l.errorMessage ?? '—'}</span> },
                      ]}
                    />
                  </Panel>
                  <Panel title="Error types · 24 h">
                    <HBarList
                      color={SERIES[3]}
                      rows={Object.entries(logs.summary24h.filter((x) => x.outcome !== 'SUCCESS').reduce<Record<string, number>>((m, x) => ((m[x.outcome] = (m[x.outcome] ?? 0) + x.count), m), {})).map(([k, v]) => ({ key: k, label: k.replace('_', ' ').toLowerCase(), value: v }))}
                    />
                  </Panel>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SupplierCard({ s, logs, storage, summary, onSummary, onReload, onChange, onError }: { s: SupplierView; logs: Logs; storage: boolean; summary?: ManagementSummary; onSummary: (x: ManagementSummary) => void; onReload: () => void; onChange: (s: SupplierView) => void; onError: (m: string | null) => void }) {
  const [section, setSection] = useState<'connection' | ManagementSection>('connection');
  const { can } = useAdmin();
  const manage = can('supplier.manage');
  const [busy, setBusy] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<'credentials' | 'limits' | null>(null);

  const act = async (key: string, fn: () => Promise<{ supplier: SupplierView }>) => {
    setBusy(key);
    onError(null);
    try {
      onChange((await fn()).supplier);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const mine = logs.summary24h.filter((x) => x.provider === s.code);
  const ops = [...new Set(mine.map((m) => m.operation))].map((op) => {
    const rows = mine.filter((m) => m.operation === op);
    const n = rows.reduce((a, r) => a + r.count, 0);
    const good = rows.filter((r) => r.outcome === 'SUCCESS').reduce((a, r) => a + r.count, 0);
    return { op, n, good, failed: n - good, avg: Math.round(rows.reduce((a, r) => a + r.avgMs * r.count, 0) / Math.max(1, n)) };
  });
  const rate = s.calls24h.total ? 1 - s.calls24h.failed / s.calls24h.total : null;
  const missing = s.credentials.filter((c) => c.required && !c.source);

  return (
    <Panel flush>
      <div className="flex flex-wrap items-center gap-4 border-b border-line p-5">
        {s.productType === 'FLIGHT' ? (
          <AirlineMonogram code="U4" size="lg" />
        ) : (
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-mist text-ink-soft">{s.productType === 'BUS' ? <Bus className="h-6 w-6" aria-hidden /> : null}</span>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-lg font-extrabold text-ink">
            {s.name}
            <span className="rounded-md bg-mist px-1.5 py-0.5 text-xs font-semibold text-ink-soft">{PRODUCT_LABELS[s.productType]}</span>
            {s.mode === 'mock' && (
              <span className="inline-flex items-center gap-1 rounded-md bg-marigold-100 px-1.5 py-0.5 text-xs font-bold text-marigold-700" title="Simulated supplier — not real inventory. Refused in production.">
                <FlaskConical className="h-3.5 w-3.5" /> Test inventory
              </span>
            )}
          </p>
          <p className="text-sm text-ink-soft">
            {summary?.legalName ? <>{summary.legalName} · </> : null}Code <span className="font-mono">{s.code}</span> · connection <b>{s.modeLabel}</b>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {summary && <Tag tone={VERIFICATION_TONE[summary.verification]}>{SUPPLIER_VERIFICATION_LABELS[summary.verification]}</Tag>}
          <StatusPill status={s.health === 'HEALTHY' ? 'OPERATIONAL' : s.health} label={HEALTH_LABEL[s.health]} />
          {s.circuit.state !== 'CLOSED' && <StatusPill status={s.circuit.state} label={s.circuit.state === 'OPEN' ? 'Paused (circuit open)' : 'Testing recovery'} />}
          {manage && (
            <Btn size="sm" variant={s.enabled ? 'secondary' : 'primary'} loading={busy === 'toggle'} onClick={() => act('toggle', () => api('PATCH', `/suppliers/${s.code}`, { enabled: !s.enabled }))}>
              <Power className="h-4 w-4" /> {s.enabled ? 'Switch off' : 'Switch on'}
            </Btn>
          )}
        </div>
      </div>

      <div className="px-5 pt-2">
        <Tabs
          value={section}
          onChange={setSection}
          tabs={[
            { value: 'connection', label: 'Connection' },
            { value: 'profile', label: 'Profile & contacts', ...(summary ? { count: summary.contacts } : {}) },
            { value: 'commercial', label: 'Commission & settlement', ...(summary ? { count: summary.activeAgreements } : {}) },
            { value: 'routes', label: summary?.pausedRoutes ? `Routes · ${summary.pausedRoutes} paused` : 'Routes' },
          ]}
        />
      </div>

      {section !== 'connection' ? (
        <SupplierManagement s={s} section={section} onSummary={onSummary} onSupplierChanged={onReload} />
      ) : (
      <>
      {s.circuit.state === 'OPEN' && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-rhodo-50 px-5 py-3 text-sm text-rhodo-700">
          <ShieldAlert className="h-4 w-4" />
          <span className="flex-1">
            Requests to {s.name} are paused after {s.circuit.consecutiveFailures} failures in a row{ s.circuit.openedAt ? ` (since ${dt(s.circuit.openedAt)})` : ''}. One trial request goes through after {s.settings.breakerCooldownSeconds}s.
          </span>
          {manage && (
            <Btn size="sm" variant="secondary" loading={busy === 'reset'} onClick={() => act('reset', () => post(`/suppliers/${s.code}/circuit/reset`))}>
              Resume now
            </Btn>
          )}
        </div>
      )}

      <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="API success rate · 24 h" value={rate === null ? '—' : `${(rate * 100).toFixed(1)}%`} icon={<Activity className="h-4 w-4" />} tone={rate !== null && rate < 0.97 ? 'warning' : 'success'} hint={`${s.calls24h.total.toLocaleString()} calls`} />
        <StatCard label="Avg response" value={s.calls24h.avgMs ? `${s.calls24h.avgMs.toLocaleString()} ms` : '—'} icon={<Zap className="h-4 w-4" />} tone="info" />
        <StatCard label="Errors · 24 h" value={s.calls24h.failed.toLocaleString()} icon={<ServerCrash className="h-4 w-4" />} tone={s.calls24h.failed ? 'danger' : 'neutral'} to="/suppliers?tab=logs" />
        <StatCard
          label="Last health check"
          value={s.lastCheck ? (s.lastCheck.ok ? 'Passed' : 'Failed') : 'Never'}
          icon={<Clock className="h-4 w-4" />}
          tone={!s.lastCheck ? 'neutral' : s.lastCheck.ok ? 'success' : 'danger'}
          hint={s.lastCheck ? `${ago(s.lastCheck.at)}${s.lastCheck.latencyMs ? ` · ${s.lastCheck.latencyMs} ms` : ''}${s.lastCheck.ok ? '' : ` · ${s.lastCheck.message ?? ''}`}` : undefined}
        />
      </div>

      <div className="grid gap-4 border-t border-line p-5 xl:grid-cols-[1.2fr_1fr]">
        <div>
          <p className="mb-3 text-[11px] font-bold uppercase tracking-wider text-ink-faint">Operation health · last 24 h</p>
          {ops.length === 0 ? (
            <p className="text-sm text-ink-faint">No calls in the last 24 hours.</p>
          ) : (
            <ul className="space-y-3">
              {ops.sort((x, y) => y.n - x.n).map((o) => (
                <li key={o.op} className="grid grid-cols-[130px_1fr_auto] items-center gap-3 text-sm">
                  <span className="font-mono text-xs font-semibold text-ink">{o.op}</span>
                  <StackBar parts={[{ value: o.good, color: STATUS_COLORS.success, label: 'Success' }, { value: o.failed, color: STATUS_COLORS.danger, label: 'Failed' }]} />
                  <span className="w-36 text-right text-xs text-ink-soft">
                    <b className="text-ink">{o.n}</b> calls · {o.failed ? <b className="text-rhodo-600">{o.failed} failed</b> : '0 failed'} · {o.avg} ms
                  </span>
                </li>
              ))}
            </ul>
          )}
          {Object.keys(s.capabilities).length > 0 && (
            <>
              <p className="mb-3 mt-6 text-[11px] font-bold uppercase tracking-wider text-ink-faint">Capabilities</p>
              <ul className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
                {Object.entries(s.capabilities).map(([k, v]) => {
                  const on = v === true || (typeof v === 'string' && v !== 'none');
                  return (
                    <li key={k} className={cx('flex items-center gap-2', on ? 'text-ink' : 'text-ink-faint')}>
                      {on ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-line-strong" />}
                      {CAP_LABEL[k] ?? k}
                      {typeof v === 'string' && <span className="text-xs text-ink-faint">({v})</span>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Credentials</p>
              {manage && s.credentials.length > 0 && (
                <button onClick={() => setDrawer('credentials')} className="text-xs font-bold text-brand-700">
                  Update…
                </button>
              )}
            </div>
            {s.credentials.length === 0 ? (
              <p className="rounded-lg px-3 py-2 text-sm text-ink-soft ring-1 ring-line">
                None needed{s.mode === 'mock' ? ': this is test inventory and connects to no real supplier.' : '.'}
              </p>
            ) : (
            <>
            <ul className="divide-y divide-line rounded-lg ring-1 ring-line">
              {s.credentials.map((c) => (
                <li key={c.key} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="text-ink">
                    {c.label}
                    {!c.required && <span className="text-xs text-ink-faint"> · optional</span>}
                  </span>
                  <span className={cx('text-xs font-semibold', c.source ? 'text-ink-soft' : c.required ? 'text-rhodo-600' : 'text-ink-faint')}>
                    {c.source === 'stored' ? 'Stored (encrypted)' : c.source === 'environment' ? 'From server config' : 'Not set'}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 flex items-start gap-2 text-xs text-ink-soft">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-faint" />
              Values are write-only: they're encrypted at rest and never shown again.
              {s.credentialsUpdatedAt ? ` Last changed ${ago(s.credentialsUpdatedAt)}.` : ''}
              {missing.length > 0 && <b className="text-rhodo-600"> Missing: {missing.map((m) => m.label).join(', ')}.</b>}
            </p>
            </>
            )}
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Protection</p>
              {manage && (
                <button onClick={() => setDrawer('limits')} className="text-xs font-bold text-brand-700">
                  Adjust…
                </button>
              )}
            </div>
            <p className="text-sm text-ink-soft">
              Up to <b className="text-ink">{s.settings.ratePerMinute}</b> requests/min per server · pause after <b className="text-ink">{s.settings.breakerFailureThreshold}</b> failures in a row for{' '}
              <b className="text-ink">{s.settings.breakerCooldownSeconds}s</b>
            </p>
          </div>

          {manage && (
            <Btn size="sm" variant="secondary" loading={busy === 'check'} disabled={!s.configured} onClick={() => act('check', () => post(`/suppliers/${s.code}/health-check`))}>
              <RefreshCw className="h-4 w-4" /> Check connection now
            </Btn>
          )}
        </div>
      </div>
      </>
      )}

      {drawer === 'credentials' && <CredentialsDrawer s={s} storage={storage} onClose={() => setDrawer(null)} onSaved={(x) => (onChange(x), setDrawer(null))} />}
      {drawer === 'limits' && <LimitsDrawer s={s} onClose={() => setDrawer(null)} onSaved={(x) => (onChange(x), setDrawer(null))} />}
    </Panel>
  );
}

function CredentialsDrawer({ s, storage, onClose, onSaved }: { s: SupplierView; storage: boolean; onClose: () => void; onSaved: (s: SupplierView) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [clear, setClear] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changes = { ...Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())), ...Object.fromEntries([...clear].map((k) => [k, null])) };

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      onSaved((await api<{ supplier: SupplierView }>('PUT', `/suppliers/${s.code}/credentials`, { values: changes })).supplier);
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
      title={`${s.name} credentials`}
      footer={
        <>
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy} disabled={!storage || Object.keys(changes).length === 0}>
            Save
          </Btn>
        </>
      }
    >
      <div className="space-y-4">
        {!storage && <ErrorNote msg="Credential storage is off on this server (SUPPLIER_CREDENTIALS_KEY is not set). Credentials can only come from server config." />}
        <ErrorNote msg={err} />
        <p className="text-sm text-ink-soft">Fill in only what you want to change. Stored values override server config, and they're used straight away for new requests.</p>
        {s.credentials.map((c) => (
          <label key={c.key} className="block">
            <span className="mb-1 flex items-center justify-between text-sm font-semibold text-ink">
              {c.label}
              <span className="text-xs font-normal text-ink-faint">{c.source === 'stored' ? 'Stored' : c.source === 'environment' ? 'From server config' : 'Not set'}</span>
            </span>
            <input
              type={c.secret ? 'password' : 'text'}
              autoComplete="off"
              disabled={clear.has(c.key)}
              value={values[c.key] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [c.key]: e.target.value }))}
              placeholder={c.source ? 'Leave blank to keep the current value' : 'Not set'}
              className="h-10 w-full rounded-lg border border-line-strong px-3 text-sm disabled:bg-mist"
            />
            {c.source === 'stored' && (
              <span className="mt-1 flex items-center gap-1.5 text-xs text-ink-soft">
                <input type="checkbox" checked={clear.has(c.key)} onChange={(e) => setClear((x) => { const n = new Set(x); if (e.target.checked) n.add(c.key); else n.delete(c.key); return n; })} />
                Remove the stored value (fall back to server config)
              </span>
            )}
          </label>
        ))}
      </div>
    </Drawer>
  );
}

function LimitsDrawer({ s, onClose, onSaved }: { s: SupplierView; onClose: () => void; onSaved: (s: SupplierView) => void }) {
  const [v, setV] = useState(s.settings);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (k: keyof typeof v, label: string, hint: string, min: number, max: number) => (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-ink">{label}</span>
      <input type="number" min={min} max={max} value={v[k]} onChange={(e) => setV((x) => ({ ...x, [k]: Number(e.target.value) }))} className="h-10 w-40 rounded-lg border border-line-strong px-3 text-sm" />
      <span className="mt-1 block text-xs text-ink-soft">{hint}</span>
    </label>
  );
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      onSaved((await api<{ supplier: SupplierView }>('PATCH', `/suppliers/${s.code}`, { settings: v })).supplier);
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
      title={`${s.name} protection`}
      footer={
        <>
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy}>
            Save
          </Btn>
        </>
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        {field('ratePerMinute', 'Requests per minute', 'Per API server. Keep this under the limit the supplier gave you.', 1, 10000)}
        {field('breakerFailureThreshold', 'Pause after this many failures in a row', 'Only timeouts, unreachable and server errors count. A rejected request means the supplier is up.', 1, 100)}
        {field('breakerCooldownSeconds', 'Pause length (seconds)', 'After this, one trial request goes through. Success resumes normal traffic.', 5, 3600)}
      </div>
    </Drawer>
  );
}
