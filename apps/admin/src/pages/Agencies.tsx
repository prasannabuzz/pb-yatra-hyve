/**
 * Operations → Agencies (5.1): applications from YatraHyve Business, document review, status decisions with a
 * reason the agency sees, agency users, and contracts. Every action is audited by the API, and the agency is
 * emailed at each status change.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Ban, Check, Eye, FileSignature, FileText, Pencil, Plus, RotateCcw, Send, ShieldCheck, Upload, X, XCircle } from 'lucide-react';
import {
  SUBAGENT_PERMISSION_LABELS,
  type AgencyHierarchyView,
  type AccountType,
  AGENCY_CONTRACT_KINDS,
  AGENCY_CONTRACT_LABELS,
  AGENCY_CONTRACT_STATE_LABELS,
  AGENCY_DOCUMENT_KINDS,
  AGENCY_DOCUMENT_LABELS,
  AGENCY_DOCUMENT_STATUS_LABELS,
  AGENCY_STATUS_LABELS,
  AGENCY_STATUSES,
  AGENCY_TRANSITIONS,
  REQUIRED_AGENCY_DOCUMENTS,
  type AgencyContractKind,
  type AgencyContractState,
  type AgencyDocumentKind,
  type AgencyDocumentView,
  type AgencyHistoryView,
  type AgencyStatus,
  type AgencyMarkupLimit,
  type AgencyMarkupRule,
  type PricingRuleView,
  PRICING_RULE_KIND_LABELS,
} from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { ApiError, dt, get, npr, patch, post } from '../api';
import { KIND_TONE, LimitEditor, RuleDrawer, STATUS_LABEL, amountText, type LimitsView } from './Pricing';
import { useAdmin } from '../context';
import { BranchPanel, HierarchyPanel } from './AgencyHierarchy';
import { CompanyPanel, NewAccountDrawer } from './CompanyAccount';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Pagination, Panel, SearchBox, SelectSm, Status, Tabs, Tag, type Column } from '../ui';

interface AgencyRow {
  id: string;
  code: string;
  legalName: string;
  tradeName: string | null;
  panVatNumber: string | null;
  email: string;
  phone: string | null;
  address: string | null;
  city: string | null;
  website: string | null;
  licenceNumber: string | null;
  contactName: string | null;
  contactPhone: string | null;
  status: AgencyStatus;
  registeredVia: 'SELF' | 'OPS' | 'PARENT';
  submittedAt: string | null;
  approvedAt: string | null;
  parentAgencyId: string | null;
  /** 7.7: a travel agency or a company account. */
  accountType: AccountType;
  createdAt: string;
  docsWaiting?: number;
  parentCode?: string | null;
}

interface Contract {
  id: string;
  kind: AgencyContractKind;
  title: string;
  reference: string | null;
  startsOn: string;
  endsOn: string | null;
  notes: string | null;
  file: { fileName: string; contentType: string; size: number } | null;
  state: AgencyContractState;
  terminatedAt: string | null;
  terminatedReason: string | null;
  createdByName: string | null;
  createdAt: string;
}

interface Detail {
  agency: AgencyRow;
  users: { id: string; email: string; fullName: string; phone: string | null; isActive: boolean; lastLoginAt: string | null; roles: { code: string; name: string }[] }[];
  history: AgencyHistoryView[];
  subAgents: { id: string; code: string; legalName: string; status: AgencyStatus }[];
  /** Where the agency sits in a hierarchy (5.6). */
  hierarchy?: AgencyHierarchyView;
  documents: (AgencyDocumentView & { reviewedByName: string | null; uploadedBy: 'YatraHyve' | 'Agency' })[];
  contracts: Contract[];
  approvalBlockers: string[];
}

const input = 'h-10 w-full rounded-lg border border-line-strong px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100';
const VIA_LABEL: Record<AgencyRow['registeredVia'], string> = { SELF: 'Registered online', OPS: 'Added by Operations', PARENT: 'Sub-agent, created by its parent' };
const name = (a: Pick<AgencyRow, 'tradeName' | 'legalName'>) => a.tradeName ?? a.legalName;
const statusLabel = (s: AgencyStatus) => <Status s={s} label={AGENCY_STATUS_LABELS[s]} />;

/** Raw file upload to the Operations API (documents, signed contracts). */
async function uploadFile<T>(url: string, file: File): Promise<T> {
  const res = await fetch(`/api/admin${url}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'yatrahyve', 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
    body: file,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? 'Upload failed');
  return json as T;
}

function FilePick({ onFile, label, busy }: { onFile: (f: File) => void; label: ReactNode; busy?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      <Btn variant="secondary" size="sm" loading={busy} onClick={() => ref.current?.click()}>
        {!busy && <Upload className="h-3.5 w-3.5" />} {label}
      </Btn>
    </>
  );
}

// ------------------------------------------------------------------ list

type Tab = 'ALL' | AgencyStatus;

export function AgenciesPage() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('status') as Tab) || 'UNDER_REVIEW';
  const via = params.get('via') ?? '';
  const type = params.get('type') ?? '';
  const [creating, setCreating] = useState(false);
  const { can } = useAdmin();
  const page = Number(params.get('page') ?? 1);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [data, setData] = useState<{ total: number; pageSize: number; counts: Partial<Record<AgencyStatus, number>>; agencies: AgencyRow[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(p)) v ? next.set(k, v) : next.delete(k);
    if (!('page' in p)) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    setErr(null);
    const qs = new URLSearchParams();
    if (tab !== 'ALL') qs.set('status', tab);
    if (via) qs.set('via', via);
    if (type) qs.set('type', type);
    if (params.get('q')) qs.set('q', params.get('q')!);
    qs.set('page', String(page));
    get<NonNullable<typeof data>>(`/agencies?${qs}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [tab, via, type, page, params]);

  const columns: Column<AgencyRow>[] = [
    {
      key: 'agency',
      label: 'Agency',
      hideOnCard: true,
      render: (a) => (
        <span>
          <span className="font-mono text-xs text-ink-faint">{a.code}</span> <span className="font-medium">{name(a)}</span>
          {a.accountType === 'CORPORATE' && (
            <span className="ml-1">
              <Tag tone="brand">Company</Tag>
            </span>
          )}
          {a.parentCode && <span className="ml-1 text-xs text-ink-faint">· {a.accountType === 'CORPORATE' ? 'managed by' : 'sub-agent of'} {a.parentCode}</span>}
        </span>
      ),
    },
    { key: 'status', label: 'Status', render: (a) => statusLabel(a.status) },
    { key: 'pan', label: 'PAN/VAT', render: (a) => <span className="font-mono text-xs">{a.panVatNumber ?? '—'}</span> },
    { key: 'city', label: 'City', render: (a) => a.city ?? '—' },
    { key: 'docs', label: 'Documents to check', render: (a) => (a.docsWaiting ? <Tag tone="info">{a.docsWaiting}</Tag> : <span className="text-ink-faint">—</span>) },
    { key: 'via', label: 'Source', render: (a) => VIA_LABEL[a.registeredVia] },
    { key: 'when', label: 'Sent / created', render: (a) => <span className="text-xs text-ink-soft">{dt(a.status === 'UNDER_REVIEW' ? a.submittedAt : a.createdAt)}</span> },
  ];
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: 'UNDER_REVIEW', label: 'To review', count: data?.counts.UNDER_REVIEW ?? 0 },
    ...AGENCY_STATUSES.filter((s) => s !== 'UNDER_REVIEW').map((s) => ({ value: s as Tab, label: AGENCY_STATUS_LABELS[s], count: data?.counts[s] ?? 0 })),
    { value: 'ALL', label: 'All' },
  ];
  return (
    <div className="space-y-5">
      <PageHeader
        title="Agencies"
        subtitle="Travel agencies and company accounts on YatraHyve Business: applications to review, approved accounts, and everything they signed with us."
        actions={
          can('agency.manage') && (
            <Btn onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New account
            </Btn>
          )
        }
      />
      {creating && <NewAccountDrawer onClose={() => setCreating(false)} />}
      <ErrorNote msg={err} />
      <Panel flush>
        <div className="px-4 pt-2">
          <Tabs value={tab} onChange={(v) => set({ status: v })} tabs={tabs} />
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <SearchBox value={q} onChange={setQ} placeholder="Code, name, email, PAN or city" onSubmit={() => set({ q: q.trim() })} />
          <SelectSm label="Source" value={via} onChange={(v) => set({ via: v })}>
            <option value="">All sources</option>
            <option value="SELF">Registered online</option>
            <option value="OPS">Added by Operations</option>
            <option value="PARENT">Sub-agents</option>
          </SelectSm>
          <SelectSm label="Type" value={type} onChange={(v) => set({ type: v })}>
            <option value="">Agencies and companies</option>
            <option value="AGENCY">Travel agencies</option>
            <option value="CORPORATE">Companies</option>
          </SelectSm>
        </div>
        {!data ? (
          <Loading />
        ) : (
          <>
            <DataTable
              rows={data.agencies}
              rowKey={(a) => a.id}
              onRowClick={(a) => nav(`/agencies/${a.id}`)}
              cardTitle={(a) => `${a.code} · ${name(a)}`}
              columns={columns}
              empty={<EmptyNote>{tab === 'UNDER_REVIEW' ? 'No applications waiting. New ones appear here when an agency sends its application.' : 'No agencies match.'}</EmptyNote>}
            />
            {data.total > data.pageSize && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={(p) => set({ page: String(p) })} />}
          </>
        )}
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ detail

/** The decisions Operations can take from each status, worded as actions. */
const ACTIONS: Record<AgencyStatus, { label: string; icon: ReactNode; variant?: 'primary' | 'secondary' | 'danger'; hint: string }> = {
  UNDER_REVIEW: { label: 'Start review', icon: <Send className="h-4 w-4" />, variant: 'secondary', hint: 'Use when the agency sent its documents another way. They can’t edit the application during review.' },
  APPROVED: { label: 'Approve', icon: <ShieldCheck className="h-4 w-4" />, variant: 'primary', hint: 'The agency can sign in and do business. They get an email with a link to YatraHyve Business.' },
  PENDING: { label: 'Ask for changes', icon: <RotateCcw className="h-4 w-4" />, variant: 'secondary', hint: 'Sends the application back to the agency. Say exactly what to fix: they see this message.' },
  REJECTED: { label: 'Reject', icon: <XCircle className="h-4 w-4" />, variant: 'danger', hint: 'The agency is told why. They can still fix the application and send it again.' },
  SUSPENDED: { label: 'Suspend', icon: <Ban className="h-4 w-4" />, variant: 'danger', hint: 'Signs every agency user out and stops all bookings until you reactivate it. The agency is told why.' },
  INACTIVE: { label: 'Close account', icon: <X className="h-4 w-4" />, variant: 'danger', hint: 'For agencies that have stopped working with us. It can be reactivated later.' },
};
const actionLabel = (from: AgencyStatus, to: AgencyStatus) => (to === 'APPROVED' && (from === 'SUSPENDED' || from === 'INACTIVE') ? 'Reactivate' : ACTIONS[to].label);

export function AgencyDetailPage() {
  const { id } = useParams();
  const { can } = useAdmin();
  const manage = can('agency.manage');
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [action, setAction] = useState<AgencyStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [addingUser, setAddingUser] = useState(false);
  const load = useCallback(() => {
    get<Detail>(`/agencies/${id}`)
      .then(setD)
      .catch((e) => setErr(e.message));
  }, [id]);
  useEffect(load, [load]);

  if (err && !d) return <ErrorNote msg={err} />;
  if (!d) return <Loading rows={8} />;
  const a = d.agency;
  const next = AGENCY_TRANSITIONS[a.status];
  return (
    <div className="space-y-5">
      <PageHeader
        title={name(a)}
        subtitle={`${a.code} · ${a.accountType === 'CORPORATE' ? 'Company account · ' : ''}${a.registeredVia === 'SELF' ? 'Registered on YatraHyve Business' : a.registeredVia === 'PARENT' ? `Created by ${a.parentCode ?? 'its parent agency'}` : 'Added by Operations'} ${dt(a.createdAt)}`}
        crumbs={[['Agencies', '/agencies'], [a.code]]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {statusLabel(a.status)}
            {manage &&
              next.map((to) => (
                <Btn key={to} variant={ACTIONS[to].variant} onClick={() => setAction(to)}>
                  {ACTIONS[to].icon} {actionLabel(a.status, to)}
                </Btn>
              ))}
          </div>
        }
      />
      {a.status === 'UNDER_REVIEW' && d.approvalBlockers.length > 0 && (
        <div className="rounded-xl border border-marigold-200 bg-marigold-50 p-4 text-sm text-marigold-700">
          <p className="font-bold">Before you can approve</p>
          <ul className="mt-1 list-disc pl-5">
            {d.approvalBlockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <Panel
            title="Business details"
            actions={
              manage && (
                <Btn variant="secondary" size="sm" onClick={() => setEditing(true)}>
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Btn>
              )
            }
          >
            <KV
              cols={3}
              items={[
                ['Registered name', a.legalName],
                ['Trading name', a.tradeName ?? '—'],
                ['PAN/VAT', <span className="font-mono">{a.panVatNumber ?? '—'}</span>],
                ['Licence no.', a.licenceNumber ?? '—'],
                ['Email', <a className="text-brand-700 hover:underline" href={`mailto:${a.email}`}>{a.email}</a>],
                ['Phone', a.phone ?? '—'],
                ['Address', [a.address, a.city].filter(Boolean).join(', ') || '—'],
                ['Website', a.website ? <a className="text-brand-700 hover:underline" href={a.website} target="_blank" rel="noreferrer noopener">{a.website}</a> : '—'],
                ['Contact', [a.contactName, a.contactPhone].filter(Boolean).join(' · ') || '—'],
                ['Application sent', dt(a.submittedAt)],
                ['Approved', dt(a.approvedAt)],
                ['Wallet', a.status === 'APPROVED' || a.approvedAt ? <Link className="text-brand-700 hover:underline" to={`/wallets/${a.id}`}>Open wallet</Link> : '—'],
              ]}
            />
          </Panel>
          {a.accountType === 'CORPORATE' && <CompanyPanel agencyId={a.id} manage={manage} />}
          <DocumentsPanel d={d} manage={manage} onChange={load} />
          <ContractsPanel d={d} manage={manage} onChange={load} />
          {(can('pricing.view') || can('pricing.manage')) && <AgencyPricingPanel agency={a} canManage={can('pricing.manage')} />}
          <Panel
            title="People"
            subtitle="Agency staff who can sign in to YatraHyve Business."
            flush
            actions={
              manage && (
                <Btn size="sm" variant="secondary" onClick={() => setAddingUser(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add user
                </Btn>
              )
            }
          >
            <DataTable
              rows={d.users}
              rowKey={(u) => u.id}
              cardTitle={(u) => u.fullName}
              empty={<EmptyNote>No users yet</EmptyNote>}
              columns={[
                { key: 'name', label: 'Name', hideOnCard: true, render: (u) => <span className="font-medium">{u.fullName}</span> },
                { key: 'email', label: 'Email', render: (u) => <span className="text-xs">{u.email}</span> },
                { key: 'roles', label: 'Roles', render: (u) => u.roles.map((r) => r.name).join(', ') || '—' },
                { key: 'state', label: 'Status', render: (u) => (u.isActive ? <Tag tone="success">Active</Tag> : <Tag>Disabled</Tag>) },
                { key: 'last', label: 'Last sign-in', render: (u) => <span className="text-xs text-ink-soft">{dt(u.lastLoginAt)}</span> },
              ]}
            />
          </Panel>
          {d.hierarchy?.parent && (
            <Panel title="Sub-agent" subtitle="Created and managed by its parent agency, within the limits below. Operations can suspend or close it.">
              <KV
                items={[
                  [
                    'Parent agency',
                    <span key="p">
                      <Link to={`/agencies/${d.hierarchy.parent.id}`} className="font-medium text-brand-700 hover:underline">
                        {d.hierarchy.parent.code} · {d.hierarchy.parent.name}
                      </Link>{' '}
                      {statusLabel(d.hierarchy.parent.status)}
                    </span>,
                  ],
                  ['Parent’s commission share', `${d.hierarchy.settings?.commissionSharePercent ?? 0}%`],
                  ['Allowed', d.hierarchy.settings?.allowedPermissions.map((p) => SUBAGENT_PERMISSION_LABELS[p]).join(', ') || 'Nothing beyond signing in'],
                ]}
              />
            </Panel>
          )}
          {d.hierarchy && (a.status === 'APPROVED' || d.hierarchy.parent || d.hierarchy.subAgents.length > 0) && <HierarchyPanel agencyId={a.id} h={d.hierarchy} manage={manage} onChange={load} />}
          {d.hierarchy && d.hierarchy.subAgents.length > 0 && <BranchPanel agencyId={a.id} code={a.code} />}
          {(d.hierarchy?.subAgents.length ?? d.subAgents.length) > 0 && (
            <Panel title="Sub-agents" subtitle="Their credit counts against this agency’s limit.">
              <ul className="divide-y divide-line text-sm">
                {(d.hierarchy?.subAgents ?? d.subAgents.map((s) => ({ ...s, name: s.legalName, balance: null, creditLimit: null, outstanding: null, commissionSharePercent: null }))).map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <Link to={`/agencies/${s.id}`} className="font-medium text-brand-700 hover:underline">
                        {s.code} · {s.name}
                      </Link>{' '}
                      {statusLabel(s.status)}
                    </span>
                    {s.balance != null && (
                      <span className="text-xs text-ink-soft tabular-nums">
                        Balance {npr(s.balance)} · credit {npr(s.creditLimit ?? 0)}
                        {s.outstanding ? ` (${npr(s.outstanding)} used)` : ''} · parent’s share {s.commissionSharePercent}%
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
        <Panel title="History" className="self-start">
          <ol className="space-y-4">
            {d.history.map((h, i) => (
              <li key={i} className="relative pl-5">
                <span className={cx('absolute left-0 top-1.5 h-2.5 w-2.5 rounded-full', i === 0 ? 'bg-brand-600' : 'bg-line-strong')} />
                <p className="text-sm font-semibold text-ink">{h.toStatus === 'PENDING' && h.fromStatus ? 'Changes requested' : AGENCY_STATUS_LABELS[h.toStatus]}</p>
                <p className="text-xs text-ink-faint">
                  {dt(h.createdAt)}
                  {h.by ? ` · ${h.by}` : ''}
                </p>
                {h.reason && <p className="mt-1 whitespace-pre-line text-xs text-ink-soft">{h.reason}</p>}
              </li>
            ))}
          </ol>
        </Panel>
      </div>
      {action && <StatusDrawer agency={a} to={action} blockers={d.approvalBlockers} onClose={() => setAction(null)} onDone={() => (setAction(null), load())} />}
      {editing && <EditDrawer agency={a} onClose={() => setEditing(false)} onDone={() => (setEditing(false), load())} />}
      {addingUser && <AddUserDrawer agency={a} onClose={() => setAddingUser(false)} onDone={() => (setAddingUser(false), load())} />}
    </div>
  );
}

function StatusDrawer({ agency, to, blockers, onClose, onDone }: { agency: AgencyRow; to: AgencyStatus; blockers: string[]; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const blocked = to === 'APPROVED' && blockers.length > 0;
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/agencies/${agency.id}/status`, { status: to, reason: reason.trim() });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t change the status');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={`${actionLabel(agency.status, to)}: ${name(agency)}`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>Cancel</Btn>
          <Btn variant={ACTIONS[to].variant === 'danger' ? 'danger' : 'primary'} onClick={submit} loading={busy} disabled={reason.trim().length < 3 || blocked}>
            {actionLabel(agency.status, to)}
          </Btn>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-soft">{ACTIONS[to].hint}</p>
        {blocked && (
          <div className="rounded-lg bg-marigold-50 p-3 text-sm text-marigold-700">
            {blockers.map((b) => (
              <p key={b}>{b}</p>
            ))}
          </div>
        )}
        <label className="block text-sm font-semibold text-ink">
          {to === 'APPROVED' ? 'Note for the record' : 'Reason (the agency sees this)'}
          <textarea className={cx(input, 'mt-1.5 h-32 py-2')} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} autoFocus />
        </label>
        <ErrorNote msg={err} />
      </div>
    </Drawer>
  );
}

const FIELDS: [keyof AgencyRow, string, number][] = [
  ['legalName', 'Registered name', 200],
  ['tradeName', 'Trading name', 200],
  ['panVatNumber', 'PAN/VAT number', 9],
  ['licenceNumber', 'Licence no.', 60],
  ['email', 'Email', 254],
  ['phone', 'Phone', 20],
  ['address', 'Address', 500],
  ['city', 'City', 80],
  ['website', 'Website', 200],
  ['contactName', 'Contact person', 120],
  ['contactPhone', 'Contact phone', 20],
];
const NULLABLE = new Set<keyof AgencyRow>(['tradeName', 'licenceNumber', 'website', 'contactPhone']);

function EditDrawer({ agency, onClose, onDone }: { agency: AgencyRow; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map(([k]) => [k, (agency[k] as string | null) ?? ''])));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const changed = Object.fromEntries(FIELDS.filter(([k]) => f[k].trim() !== ((agency[k] as string | null) ?? '')).map(([k]) => [k, NULLABLE.has(k) ? f[k].trim() || null : f[k].trim()]));
    if (!Object.keys(changed).length) return onClose();
    setBusy(true);
    setErr(null);
    try {
      await patch(`/agencies/${agency.id}`, changed);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t save');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={`Edit ${agency.code}`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>Cancel</Btn>
          <Btn onClick={save} loading={busy}>Save</Btn>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-ink-soft">Changes are recorded in the audit log. The agency isn’t emailed about edits.</p>
        {FIELDS.map(([k, label, max]) => (
          <label key={k} className="block text-sm font-semibold text-ink">
            {label}
            <input className={cx(input, 'mt-1')} value={f[k]} maxLength={max} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          </label>
        ))}
        <ErrorNote msg={err} />
      </div>
    </Drawer>
  );
}

const AGENCY_ROLES = [
  { code: 'AGENCY_ADMIN', name: 'Agency Admin', hint: 'Everything, including the application and staff.' },
  { code: 'AGENCY_BOOKER', name: 'Agency Booking Agent', hint: 'Searches, books and manages customers.' },
  { code: 'AGENCY_ACCOUNTANT', name: 'Agency Accountant', hint: 'Wallet, statements and reports.' },
  { code: 'TRAVEL_APPROVER', name: 'Travel Approver', hint: 'Companies only: approves trips outside the travel policy.', companyOnly: true },
];

/** For agencies Operations created, or a replacement admin. Agencies that register online get their admin then. */
function AddUserDrawer({ agency, onClose, onDone }: { agency: AgencyRow; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ fullName: '', email: '', phone: '', password: '', role: 'AGENCY_ADMIN' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/agencies/${agency.id}/users`, { fullName: f.fullName.trim(), email: f.email.trim(), phone: f.phone.trim() || undefined, password: f.password, roles: [f.role] });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t add the user');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={`Add a user to ${agency.code}`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>Cancel</Btn>
          <Btn onClick={save} loading={busy} disabled={f.fullName.trim().length < 2 || !f.email.includes('@') || f.password.length < 12}>Add user</Btn>
        </div>
      }
    >
      <div className="space-y-3">
        <label className="block text-sm font-semibold text-ink">
          Name
          <input className={cx(input, 'mt-1')} maxLength={120} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        </label>
        <label className="block text-sm font-semibold text-ink">
          Email
          <input type="email" className={cx(input, 'mt-1')} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </label>
        <label className="block text-sm font-semibold text-ink">
          Mobile <span className="font-normal text-ink-faint">(optional)</span>
          <input type="tel" className={cx(input, 'mt-1')} maxLength={20} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </label>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">Role</legend>
          <div className="mt-1 space-y-1.5">
            {AGENCY_ROLES.filter((r) => !('companyOnly' in r) || agency.accountType === 'CORPORATE').map((r) => (
              <label key={r.code} className="flex gap-2 text-sm">
                <input type="radio" name="agency-role" className="mt-1 accent-brand-700" checked={f.role === r.code} onChange={() => setF({ ...f, role: r.code })} />
                <span>
                  <span className="font-semibold text-ink">{r.name}</span> <span className="text-ink-soft">· {r.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm font-semibold text-ink">
          Temporary password
          <input type="password" autoComplete="new-password" className={cx(input, 'mt-1')} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <span className="mt-1 block text-xs font-normal text-ink-faint">At least 12 characters. Give it to them privately; they can change it with “Forgot your password?”.</span>
        </label>
        <ErrorNote msg={err} />
      </div>
    </Drawer>
  );
}

// ------------------------------------------------------------------ documents

function DocumentsPanel({ d, manage, onChange }: { d: Detail; manage: boolean; onChange: () => void }) {
  const [rejecting, setRejecting] = useState<Detail['documents'][number] | null>(null);
  const [reason, setReason] = useState('');
  const [kind, setKind] = useState<AgencyDocumentKind>('REGISTRATION_CERTIFICATE');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const review = async (docId: string, decision: 'ACCEPTED' | 'REJECTED', why?: string) => {
    setBusy(docId);
    setErr(null);
    try {
      await post(`/agencies/${d.agency.id}/documents/${docId}/review`, { decision, reason: why });
      setRejecting(null);
      setReason('');
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t save the review');
    } finally {
      setBusy(null);
    }
  };
  const add = async (file: File) => {
    setBusy('upload');
    setErr(null);
    try {
      await uploadFile(`/agencies/${d.agency.id}/documents?kind=${kind}`, file);
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setBusy(null);
    }
  };
  const missing = REQUIRED_AGENCY_DOCUMENTS.filter((k) => !d.documents.some((x) => x.kind === k));
  return (
    <Panel
      title="Documents"
      subtitle="Opening a document is recorded in the audit log."
      actions={
        manage && (
          <div className="flex items-center gap-2">
            <SelectSm label="Document type" value={kind} onChange={(v) => setKind(v as AgencyDocumentKind)}>
              {AGENCY_DOCUMENT_KINDS.map((k) => (
                <option key={k} value={k}>{AGENCY_DOCUMENT_LABELS[k]}</option>
              ))}
            </SelectSm>
            <FilePick label="Upload" busy={busy === 'upload'} onFile={add} />
          </div>
        )
      }
    >
      <ErrorNote msg={err} />
      {missing.length > 0 && <p className="mb-3 text-sm text-marigold-700">Not uploaded yet: {missing.map((k) => AGENCY_DOCUMENT_LABELS[k]).join(', ')}.</p>}
      {d.documents.length === 0 ? (
        <EmptyNote>No documents yet.</EmptyNote>
      ) : (
        <ul className="divide-y divide-line">
          {d.documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center gap-3 py-3">
              <FileText className="h-5 w-5 shrink-0 text-ink-faint" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  {AGENCY_DOCUMENT_LABELS[doc.kind]}
                  {REQUIRED_AGENCY_DOCUMENTS.includes(doc.kind) && <span className="ml-1.5 text-xs font-normal text-ink-faint">required</span>}
                </p>
                <p className="truncate text-xs text-ink-faint">
                  {doc.fileName} · {Math.max(1, Math.round(doc.size / 1024))} KB · uploaded by {doc.uploadedBy === 'YatraHyve' ? 'YatraHyve' : 'the agency'} {dt(doc.createdAt)}
                </p>
                {doc.reviewedAt && (
                  <p className="text-xs text-ink-faint">
                    {AGENCY_DOCUMENT_STATUS_LABELS[doc.status]} by {doc.reviewedByName ?? 'staff'} {dt(doc.reviewedAt)}
                    {doc.reason ? `: ${doc.reason}` : ''}
                  </p>
                )}
              </div>
              <Tag tone={doc.status === 'ACCEPTED' ? 'success' : doc.status === 'REJECTED' ? 'danger' : 'info'}>{AGENCY_DOCUMENT_STATUS_LABELS[doc.status]}</Tag>
              <a href={`/api/admin/agencies/${d.agency.id}/documents/${doc.id}/file`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-ink-soft ring-1 ring-inset ring-line-strong hover:bg-mist">
                <Eye className="h-3.5 w-3.5" /> Open
              </a>
              {manage && doc.status !== 'ACCEPTED' && (
                <Btn size="sm" variant="secondary" loading={busy === doc.id} onClick={() => review(doc.id, 'ACCEPTED')}>
                  <Check className="h-3.5 w-3.5" /> Accept
                </Btn>
              )}
              {manage && doc.status !== 'REJECTED' && (
                <Btn size="sm" variant="danger" onClick={() => (setRejecting(doc), setReason(''))}>
                  Not accepted
                </Btn>
              )}
            </li>
          ))}
        </ul>
      )}
      {rejecting && (
        <Drawer
          open
          onClose={() => setRejecting(null)}
          title={`Don’t accept: ${AGENCY_DOCUMENT_LABELS[rejecting.kind]}`}
          footer={
            <div className="flex justify-end gap-2">
              <Btn variant="secondary" onClick={() => setRejecting(null)}>Cancel</Btn>
              <Btn variant="danger" loading={busy === rejecting.id} disabled={reason.trim().length < 3} onClick={() => review(rejecting.id, 'REJECTED', reason.trim())}>
                Don’t accept
              </Btn>
            </div>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-ink-soft">The agency sees this reason next to the document. To send the application back to them, use “Ask for changes” afterwards.</p>
            <label className="block text-sm font-semibold text-ink">
              Reason
              <textarea className={cx(input, 'mt-1.5 h-28 py-2')} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: the scan is blurred; please upload a clear copy." autoFocus />
            </label>
          </div>
        </Drawer>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ contracts

const STATE_TONE: Record<AgencyContractState, 'success' | 'info' | 'neutral' | 'danger'> = { ACTIVE: 'success', UPCOMING: 'info', EXPIRED: 'neutral', TERMINATED: 'danger' };

function ContractsPanel({ d, manage, onChange }: { d: Detail; manage: boolean; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<Contract | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const attach = async (c: Contract, file: File) => {
    setBusy(c.id);
    setErr(null);
    try {
      await uploadFile(`/agencies/${d.agency.id}/contracts/${c.id}/file`, file);
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Panel
      title="Contracts and agreements"
      actions={
        manage && (
          <Btn size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> Add agreement
          </Btn>
        )
      }
    >
      <ErrorNote msg={err} />
      {d.contracts.length === 0 ? (
        <EmptyNote>No agreements on file.</EmptyNote>
      ) : (
        <ul className="divide-y divide-line">
          {d.contracts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start gap-3 py-3">
              <FileSignature className="mt-0.5 h-5 w-5 shrink-0 text-ink-faint" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  {c.title} <span className="font-normal text-ink-faint">· {AGENCY_CONTRACT_LABELS[c.kind]}</span>
                </p>
                <p className="text-xs text-ink-faint">
                  {c.startsOn} to {c.endsOn ?? 'no end date'}
                  {c.reference ? ` · ref ${c.reference}` : ''}
                  {c.createdByName ? ` · added by ${c.createdByName}` : ''}
                </p>
                {c.notes && <p className="mt-1 whitespace-pre-line text-xs text-ink-soft">{c.notes}</p>}
                {c.terminatedAt && (
                  <p className="mt-1 text-xs text-rhodo-700">
                    Ended {dt(c.terminatedAt)}: {c.terminatedReason}
                  </p>
                )}
              </div>
              <Tag tone={STATE_TONE[c.state]}>{AGENCY_CONTRACT_STATE_LABELS[c.state]}</Tag>
              {c.file ? (
                <a href={`/api/admin/agencies/${d.agency.id}/contracts/${c.id}/file`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-ink-soft ring-1 ring-inset ring-line-strong hover:bg-mist">
                  <Eye className="h-3.5 w-3.5" /> Signed copy
                </a>
              ) : (
                <span className="text-xs text-marigold-700">No signed copy</span>
              )}
              {manage && !c.terminatedAt && <FilePick label={c.file ? 'Replace copy' : 'Attach signed copy'} busy={busy === c.id} onFile={(f) => attach(c, f)} />}
              {manage && !c.terminatedAt && (
                <Btn size="sm" variant="danger" onClick={() => setEnding(c)}>
                  End
                </Btn>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && <ContractDrawer agencyId={d.agency.id} onClose={() => setAdding(false)} onDone={() => (setAdding(false), onChange())} />}
      {ending && <EndContractDrawer agencyId={d.agency.id} c={ending} onClose={() => setEnding(null)} onDone={() => (setEnding(null), onChange())} />}
    </Panel>
  );
}

function ContractDrawer({ agencyId, onClose, onDone }: { agencyId: string; onClose: () => void; onDone: () => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ kind: 'COMMISSION_AGREEMENT' as AgencyContractKind, title: '', reference: '', startsOn: today, endsOn: '', notes: '' });
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ contract: Contract }>(`/agencies/${agencyId}/contracts`, { kind: f.kind, title: f.title.trim(), reference: f.reference.trim() || null, startsOn: f.startsOn, endsOn: f.endsOn || null, notes: f.notes.trim() || null });
      if (file) await uploadFile(`/agencies/${agencyId}/contracts/${r.contract.id}/file`, file);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t save the agreement');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title="Add an agreement"
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>Cancel</Btn>
          <Btn onClick={save} loading={busy} disabled={f.title.trim().length < 3 || !f.startsOn}>Save agreement</Btn>
        </div>
      }
    >
      <div className="space-y-3">
        <label className="block text-sm font-semibold text-ink">
          Type
          <select className={cx(input, 'mt-1')} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AgencyContractKind })}>
            {AGENCY_CONTRACT_KINDS.map((k) => (
              <option key={k} value={k}>{AGENCY_CONTRACT_LABELS[k]}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold text-ink">
          Title
          <input className={cx(input, 'mt-1')} maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Commission agreement 2027" />
        </label>
        <label className="block text-sm font-semibold text-ink">
          Reference <span className="font-normal text-ink-faint">(optional)</span>
          <input className={cx(input, 'mt-1')} maxLength={80} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-semibold text-ink">
            Starts
            <input type="date" className={cx(input, 'mt-1')} value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} />
          </label>
          <label className="block text-sm font-semibold text-ink">
            Ends <span className="font-normal text-ink-faint">(optional)</span>
            <input type="date" className={cx(input, 'mt-1')} min={f.startsOn} value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} />
          </label>
        </div>
        <label className="block text-sm font-semibold text-ink">
          Notes <span className="font-normal text-ink-faint">(optional)</span>
          <textarea className={cx(input, 'mt-1 h-24 py-2')} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Key terms, for example the commission rate. Pricing itself is set in Pricing." />
        </label>
        <div className="text-sm">
          <p className="font-semibold text-ink">Signed copy <span className="font-normal text-ink-faint">(optional, PDF or image)</span></p>
          <div className="mt-1 flex items-center gap-2">
            <FilePick label={file ? 'Choose another' : 'Choose file'} onFile={setFile} />
            {file && <span className="truncate text-xs text-ink-soft">{file.name}</span>}
          </div>
        </div>
        <ErrorNote msg={err} />
      </div>
    </Drawer>
  );
}

function EndContractDrawer({ agencyId, c, onClose, onDone }: { agencyId: string; c: Contract; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/agencies/${agencyId}/contracts/${c.id}/terminate`, { reason: reason.trim() });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t end the agreement');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={`End “${c.title}”`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>Cancel</Btn>
          <Btn variant="danger" onClick={save} loading={busy} disabled={reason.trim().length < 3}>End agreement</Btn>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-ink-soft">The agreement stays on file, marked as ended today. This can’t be undone; add a new agreement instead.</p>
        <label className="block text-sm font-semibold text-ink">
          Reason
          <textarea className={cx(input, 'mt-1 h-24 py-2')} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </label>
        <ErrorNote msg={err} />
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------- pricing (5.4)

interface AgencyMarkupsView {
  markups: AgencyMarkupRule[];
  limits: AgencyMarkupLimit[];
  outsideLimits: string[];
}

/**
 * The agency's own pricing rules (its commission and any agency-specific rule), published through the usual
 * pricing approval; the markup limits that apply to it; and its own markups, read-only.
 */
function AgencyPricingPanel({ agency, canManage }: { agency: AgencyRow; canManage: boolean }) {
  const [rules, setRules] = useState<PricingRuleView[] | null>(null);
  const [m, setM] = useState<AgencyMarkupsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ rules: PricingRuleView[] }>(`/pricing/rules?agencyId=${agency.id}`)
      .then((r) => setRules(r.rules))
      .catch((e) => setErr(e.message));
    get<AgencyMarkupsView>(`/pricing/agencies/${agency.id}/markups`)
      .then(setM)
      .catch((e) => setErr(e.message));
  }, [agency.id]);
  useEffect(load, [load]);

  const publish = async (r: PricingRuleView) => {
    setBusy(r.id);
    setErr(null);
    try {
      const out = await post<{ status: string }>(`/pricing/rules/${r.id}/publish`);
      setNote(out.status === 'PENDING_APPROVAL' ? `"${r.name}" was sent for approval. Another finance manager approves it from Approvals.` : `"${r.name}" is live.`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const route = (o: string | null, d: string | null) => (!o && !d ? 'Any route' : `${o ?? 'Any'} → ${d ?? 'any'}`);

  return (
    <Panel
      title="Pricing"
      subtitle="This agency’s commission and its own rules, published through pricing approval; the markup it may add, and the markups it has set."
      actions={
        canManage && (
          <Btn size="sm" variant="secondary" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> New commission rule
          </Btn>
        )
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        {note && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{note}</div>}
        <section>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">Rules for this agency</h3>
          {!rules ? (
            <Loading rows={2} />
          ) : rules.length === 0 ? (
            <p className="text-sm text-ink-soft">None: the agency gets the B2B rules for all agencies and no commission of its own.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {rules.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">
                      {r.name} <Tag tone={KIND_TONE[r.kind]}>{PRICING_RULE_KIND_LABELS[r.kind]}</Tag>
                    </p>
                    <p className="text-ink-soft">
                      {r.productType === 'BUS' ? 'Buses' : 'Flights'} · {route(r.origin, r.destination)} · {amountText(r)}
                    </p>
                    {r.pendingApproval && <Tag tone="warning">Waiting for approval to {r.pendingApproval.op}</Tag>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Status s={r.status} label={STATUS_LABEL[r.status]} />
                    {canManage && r.status === 'DRAFT' && !r.pendingApproval && (
                      <Btn size="sm" loading={busy === r.id} onClick={() => void publish(r)}>
                        <Send className="h-3.5 w-3.5" /> Publish
                      </Btn>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1.5 text-xs text-ink-faint">
            Edit, retire or check drafts on <Link to="/pricing" className="text-brand-700 hover:underline">Pricing</Link>.
          </p>
        </section>

        <section>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">Markup limits</h3>
          {!m ? (
            <Loading rows={1} />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {m.limits.map((l) => (
                <LimitEditor
                  key={l.productType}
                  agencyId={agency.id}
                  limit={l}
                  canManage={canManage}
                  onSaved={(_v: LimitsView) => load()}
                />
              ))}
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">The agency’s markups</h3>
          {!m ? null : m.markups.length === 0 ? (
            <p className="text-sm text-ink-soft">The agency hasn’t set a markup.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line text-sm">
              {m.markups.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span>
                    <span className="font-medium text-ink">{x.productType === 'BUS' ? 'Buses' : 'Flights'}</span> · {route(x.origin, x.destination)} ·{' '}
                    {x.calc === 'PERCENT' ? `${x.value}%` : `${npr(x.value)} per ${x.productType === 'BUS' ? 'seat' : 'passenger'}`}
                  </span>
                  <span className="flex gap-1.5">
                    {!x.active && <Tag>Off</Tag>}
                    {m.outsideLimits.includes(x.id) && <Tag tone="warning">Outside the limits: held at the limit</Tag>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1.5 text-xs text-ink-faint">Set by the agency on YatraHyve Business. It’s the agency’s money, never YatraHyve revenue.</p>
        </section>
      </div>
      {adding && (
        <RuleDrawer
          rule={null}
          defaults={{ kind: 'AGENCY_COMMISSION', channel: 'B2B', agencyCode: agency.code, name: `${agency.code} commission` }}
          onClose={() => setAdding(false)}
          onSaved={(r) => {
            setAdding(false);
            setNote(`Draft "${r.name}" saved. Publish it to ask for approval.`);
            load();
          }}
        />
      )}
    </Panel>
  );
}
