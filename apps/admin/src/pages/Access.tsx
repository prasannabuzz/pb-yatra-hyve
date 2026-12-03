import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, KeyRound, Lock, Plus, ShieldAlert, ShieldCheck, Undo2, Unlock, UserPlus, X } from 'lucide-react';
import type { PermissionDef } from '@yatrahyve/shared';
import { useAdmin } from '../context';
import { ApiError, ago, api, dt, get, npr, post } from '../api';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, Tabs, Tag, type Column } from '../ui';

/* Identity & access screens: staff accounts, roles & permissions, maker-checker approvals. */

interface RoleRef {
  id: string;
  code: string;
  name: string;
}
interface StaffRow {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  roles: RoleRef[];
}
interface Role extends RoleRef {
  description: string | null;
  audience: 'STAFF' | 'AGENCY';
  isSystem: boolean;
  allPermissions: boolean;
  permissions: string[];
  members: number;
}

const input = 'h-10 w-full rounded-lg border border-line-strong px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100';
const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');

function useRoles() {
  const [data, setData] = useState<{ roles: Role[]; catalogue: PermissionDef[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => get('/roles').then(setData).catch((e) => setErr(errMsg(e))), []);
  useEffect(() => void load(), [load]);
  return { data, err, load };
}

const isCmsRole = (r: Role) => r.permissions.includes('cms.access') && !r.permissions.includes('ops.access') && !r.allPermissions;

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm font-semibold text-ink-soft">
      {label}
      <div className="mt-1.5">{children}</div>
      {hint && <span className="mt-1 block text-xs font-normal text-ink-faint">{hint}</span>}
    </label>
  );
}

/** Role checkboxes grouped by app. Roles the API would refuse (escalation) still show; the API explains. */
function RolePicker({ roles, value, onChange, disabled }: { roles: Role[]; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const groups: [string, Role[]][] = [
    ['Operations', roles.filter((r) => r.audience === 'STAFF' && !isCmsRole(r))],
    ['CMS', roles.filter((r) => r.audience === 'STAFF' && isCmsRole(r))],
  ];
  return (
    <div className="space-y-3">
      {groups.map(([title, list]) => (
        <fieldset key={title} disabled={disabled}>
          <legend className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-faint">{title}</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {list.map((r) => {
              const on = value.includes(r.id);
              return (
                <label key={r.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${on ? 'border-brand-300 bg-brand-50' : 'border-line hover:bg-cloud'} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}>
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-brand-600)]" checked={on} onChange={() => onChange(on ? value.filter((x) => x !== r.id) : [...value, r.id])} />
                  <span>
                    <span className="block font-semibold text-ink">{r.name}</span>
                    {r.description && <span className="block text-xs text-ink-faint">{r.description}</span>}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

// ================================================================== staff

export function StaffPage() {
  const { admin } = useAdmin();
  const [rows, setRows] = useState<StaffRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<StaffRow | 'new' | null>(null);
  const { data: roleData } = useRoles();
  const load = useCallback(() => get<{ users: StaffRow[] }>('/users').then((r) => setRows(r.users)).catch((e) => setErr(errMsg(e))), []);
  useEffect(() => void load(), [load]);

  const columns: Column<StaffRow>[] = [
    { key: 'name', label: 'Name', render: (u) => <span><span className="block font-semibold text-ink">{u.fullName}{u.id === admin.id && <span className="ml-1 text-xs font-normal text-ink-faint">(you)</span>}</span><span className="text-xs text-ink-faint">{u.email}</span></span>, sort: (u) => u.fullName.toLowerCase() },
    { key: 'roles', label: 'Roles', render: (u) => <span className="flex flex-wrap gap-1">{u.roles.length ? u.roles.map((r) => <Tag key={r.id} tone={r.code === 'SUPER_ADMIN' ? 'brand' : 'neutral'}>{r.name}</Tag>) : <Tag tone="warning">No roles</Tag>}</span> },
    { key: 'status', label: 'Status', render: (u) => (!u.isActive ? <Tag tone="danger">Disabled</Tag> : u.lockedUntil && new Date(u.lockedUntil) > new Date() ? <Tag tone="warning">Locked</Tag> : <Tag tone="success">Active</Tag>), sort: (u) => (u.isActive ? 1 : 0) },
    { key: 'login', label: 'Last sign-in', render: (u) => <span className="text-xs text-ink-soft">{u.lastLoginAt ? ago(u.lastLoginAt) : 'Never'}</span>, sort: (u) => u.lastLoginAt ?? '' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="Staff" subtitle="One account per person. Roles decide which apps (Operations, CMS) they can open and what they can do there." actions={<Btn onClick={() => setEdit('new')}><UserPlus className="h-4 w-4" /> Add staff</Btn>} />
      <ErrorNote msg={err} />
      <Panel flush>{rows ? <DataTable rows={rows} columns={columns} rowKey={(u) => u.id} onRowClick={(u) => setEdit(u)} cardTitle={(u) => u.fullName} initialSort={{ key: 'name', dir: 'asc' }} /> : <Loading />}</Panel>
      {edit && roleData && (
        <StaffDrawer
          u={edit === 'new' ? null : edit}
          self={edit !== 'new' && edit.id === admin.id}
          roles={roleData.roles}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function StaffDrawer({ u, self, roles, onClose, onSaved }: { u: StaffRow | null; self: boolean; roles: Role[]; onClose: () => void; onSaved: () => void }) {
  const [fullName, setFullName] = useState(u?.fullName ?? '');
  const [email, setEmail] = useState(u?.email ?? '');
  const [roleIds, setRoleIds] = useState<string[]>(u?.roles.map((r) => r.id) ?? []);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onSaved();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(() =>
      u
        ? api('PATCH', `/users/${u.id}`, { fullName, ...(self ? {} : { roleIds }), ...(password ? { password } : {}) })
        : post('/users', { fullName, email, password, roleIds }),
    );
  const locked = !!u?.lockedUntil && new Date(u.lockedUntil) > new Date();
  return (
    <Drawer
      open
      onClose={onClose}
      title={u ? u.fullName : 'Add staff member'}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            {u && !self && (
              <Btn variant={u.isActive ? 'danger' : 'secondary'} size="sm" disabled={busy} onClick={() => run(() => api('PATCH', `/users/${u.id}`, { isActive: !u.isActive }))}>
                {u.isActive ? <><Lock className="h-4 w-4" /> Disable</> : <><Unlock className="h-4 w-4" /> Enable</>}
              </Btn>
            )}
            {u && locked && <Btn variant="secondary" size="sm" disabled={busy} onClick={() => run(() => api('PATCH', `/users/${u.id}`, { unlock: true }))}><Unlock className="h-4 w-4" /> Unlock</Btn>}
          </div>
          <div className="flex gap-2">
            <Btn variant="secondary" onClick={onClose}>Cancel</Btn>
            <Btn onClick={save} loading={busy} disabled={!fullName || (!u && (!email || password.length < 12 || !roleIds.length)) || (!!u && !self && !roleIds.length)}>{u ? 'Save changes' : 'Create account'}</Btn>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <ErrorNote msg={err} />
        <Field label="Full name"><input className={input} value={fullName} onChange={(e) => setFullName(e.target.value)} /></Field>
        <Field label="Work email"><input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!!u} /></Field>
        <Field label={u ? 'Set a new password' : 'Temporary password'} hint={u ? 'Leave empty to keep it. Setting one signs the person out everywhere.' : 'At least 12 characters. Share it securely and ask them to change it.'}>
          <input className={input} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div>
          <p className="mb-2 text-sm font-semibold text-ink-soft">Roles</p>
          {self && <p className="mb-2 text-xs text-ink-faint">You can’t change your own roles.</p>}
          <RolePicker roles={roles} value={roleIds} onChange={setRoleIds} disabled={self} />
          <p className="mt-2 text-xs text-ink-faint">You can only give roles whose permissions you hold yourself. Changing roles signs the person out so the change applies at once.</p>
        </div>
        {u && <p className="text-xs text-ink-faint">Last sign-in: {dt(u.lastLoginAt)}</p>}
      </div>
    </Drawer>
  );
}

// ================================================================== roles & permissions

export function RolesPage() {
  const { can, admin } = useAdmin();
  const { data, err, load } = useRoles();
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = can('rbac.manage');
  const staffRoles = useMemo(() => (data?.roles ?? []).filter((r) => r.audience === 'STAFF'), [data]);
  const agencyRoles = useMemo(() => (data?.roles ?? []).filter((r) => r.audience === 'AGENCY'), [data]);
  const role = data?.roles.find((r) => r.id === selected) ?? staffRoles[0];
  useEffect(() => {
    setDraft(role ? [...role.permissions] : null);
    setSaveErr(null);
  }, [role?.id, data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <div className="space-y-4"><PageHeader title="Roles & permissions" /><ErrorNote msg={err} />{!err && <Loading rows={8} />}</div>;
  const catalogue = data.catalogue.filter((p) => p.audience === role?.audience);
  const groups = [...new Set(catalogue.map((p) => p.group))];
  const dirty = !!role && !!draft && (draft.length !== role.permissions.length || draft.some((p) => !role.permissions.includes(p)));
  const readOnly = !editable || !role || role.allPermissions;
  const holds = (p: string) => admin.permissions.includes(p as never);

  const save = async () => {
    if (!role || !draft) return;
    setBusy(true);
    setSaveErr(null);
    try {
      const r = await api<{ added: string[]; removed: string[] }>('PATCH', `/roles/${role.id}`, { permissions: draft });
      setMsg(`${role.name}: ${r.added.length} added, ${r.removed.length} removed. Applies on everyone’s next request.`);
      await load();
    } catch (e) {
      setSaveErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const roleButton = (r: Role) => (
    <li key={r.id}>
      <button onClick={() => setSelected(r.id)} className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm ${role?.id === r.id ? 'bg-brand-50 font-bold text-brand-800' : 'text-ink hover:bg-cloud'}`}>
        <span className="truncate">{r.name}</span>
        <span className="shrink-0 text-xs font-normal text-ink-faint">{r.members}</span>
      </button>
    </li>
  );

  return (
    <div className="space-y-4">
      <PageHeader title="Roles & permissions" subtitle="What each role may do. Built-in roles follow the YatraHyve defaults and can be adjusted; Super Admin always has everything." actions={editable && <Btn variant="secondary" onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New role</Btn>} />
      {msg && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{msg}</p>}
      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <Panel className="self-start" flush>
          <nav className="space-y-3 p-2" aria-label="Roles">
            <div><p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-faint">Staff roles</p><ul>{staffRoles.map(roleButton)}</ul></div>
            <div><p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-faint">Agency roles (Business)</p><ul>{agencyRoles.map(roleButton)}</ul></div>
          </nav>
        </Panel>
        {role && draft && (
          <Panel
            title={<span className="flex flex-wrap items-center gap-2">{role.name} {role.isSystem ? <Tag>Built-in</Tag> : <Tag tone="info">Custom</Tag>} <span className="font-mono text-xs font-normal text-ink-faint">{role.code}</span></span>}
            subtitle={role.description ?? undefined}
            actions={!readOnly && (
              <div className="flex gap-2">
                <Btn size="sm" variant="ghost" disabled={!dirty || busy} onClick={() => setDraft([...role.permissions])}><Undo2 className="h-4 w-4" /> Reset</Btn>
                <Btn size="sm" disabled={!dirty} loading={busy} onClick={save}>Save</Btn>
              </div>
            )}
          >
            <ErrorNote msg={saveErr} />
            {role.allPermissions && <p className="mb-3 flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800"><ShieldCheck className="h-4 w-4" /> Super Admin holds every staff permission, including ones added in future releases. It can’t be edited.</p>}
            <div className="space-y-5">
              {groups.map((g) => (
                <fieldset key={g}>
                  <legend className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-faint">{g}</legend>
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {catalogue.filter((p) => p.group === g).map((p) => {
                      const on = role.allPermissions || draft.includes(p.code);
                      const canToggle = !readOnly && (role.audience === 'AGENCY' || holds(p.code) || on);
                      return (
                        <li key={p.code}>
                          <label className={`flex items-start gap-3 px-3 py-2 text-sm ${canToggle ? 'cursor-pointer hover:bg-cloud' : ''}`}>
                            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-brand-600)]" checked={on} disabled={!canToggle} onChange={() => setDraft(on ? draft.filter((x) => x !== p.code) : [...draft, p.code])} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-ink">{p.label}{p.sensitive && <span className="ml-1.5 align-middle"><Tag tone="warning">Needs approval</Tag></span>}</span>
                              <span className="font-mono text-[11px] text-ink-faint">{p.code}</span>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </fieldset>
              ))}
            </div>
          </Panel>
        )}
      </div>
      {(can('rbac.manage') || can('approval.decide')) && <ApprovalPolicies />}
      {creating && <NewRoleDrawer catalogue={data.catalogue.filter((p) => p.audience === 'STAFF')} onClose={() => setCreating(false)} onCreated={async (id) => { setCreating(false); await load(); setSelected(id); }} />}
    </div>
  );
}

function NewRoleDrawer({ catalogue, onClose, onCreated }: { catalogue: PermissionDef[]; onClose: () => void; onCreated: (id: string) => void }) {
  const { admin } = useAdmin();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [perms, setPerms] = useState<string[]>(['ops.access']);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const autoCode = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  return (
    <Drawer
      open
      onClose={onClose}
      title="New role"
      footer={<div className="flex justify-end gap-2"><Btn variant="secondary" onClick={onClose}>Cancel</Btn><Btn loading={busy} disabled={name.length < 2} onClick={async () => { setBusy(true); setErr(null); try { const r = await post<{ id: string }>('/roles', { name, code: code || autoCode, description: description || undefined, permissions: perms }); onCreated(r.id); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } }}>Create role</Btn></div>}
    >
      <div className="space-y-4">
        <ErrorNote msg={err} />
        <Field label="Name"><input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Night desk" /></Field>
        <Field label="Code" hint="Stable identifier used in audit logs."><input className={`${input} font-mono uppercase`} value={code || autoCode} onChange={(e) => setCode(e.target.value.toUpperCase())} /></Field>
        <Field label="Description"><input className={input} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div>
          <p className="mb-2 text-sm font-semibold text-ink-soft">Permissions <span className="font-normal text-ink-faint">(only ones you hold)</span></p>
          <ul className="max-h-[50vh] divide-y divide-line overflow-y-auto rounded-lg border border-line">
            {catalogue.filter((p) => admin.permissions.includes(p.code as never)).map((p) => (
              <li key={p.code}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-cloud">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-brand-600)]" checked={perms.includes(p.code)} onChange={() => setPerms(perms.includes(p.code) ? perms.filter((x) => x !== p.code) : [...perms, p.code])} />
                  <span><span className="block text-ink">{p.label}</span><span className="font-mono text-[11px] text-ink-faint">{p.group} · {p.code}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Drawer>
  );
}

function ApprovalPolicies() {
  const { admin, can } = useAdmin();
  const [rows, setRows] = useState<{ action: string; label: string; permission: string; enabled: boolean; minAmount: number | null }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => get('/approval-policies').then((r) => setRows(r.policies)).catch((e) => setErr(errMsg(e))), []);
  useEffect(() => void load(), [load]);
  const isSuper = admin.roles.some((r) => r.code === 'SUPER_ADMIN');
  const update = async (action: string, body: { enabled: boolean; minAmount: number | null }) => {
    setErr(null);
    try {
      await api('PATCH', `/approval-policies/${action}`, body);
      await load();
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Panel title={<span className="flex items-center gap-2"><ShieldAlert className="h-4 w-4 text-marigold-600" /> Two-person approval (maker-checker)</span>} subtitle="When on, the person who starts the action can’t complete it: a second person with the same permission and “Approve requests made by others” must approve.">
      <ErrorNote msg={err} />
      {!rows ? <Loading rows={3} /> : (
        <ul className="divide-y divide-line">
          {rows.map((p) => (
            <li key={p.action} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span>
                <span className="block font-semibold text-ink">{p.label}</span>
                <span className="text-xs text-ink-faint">{p.enabled ? (p.minAmount ? `Required from ${npr(p.minAmount)}` : 'Always required') : 'Off: runs immediately'}</span>
              </span>
              {can('rbac.manage') && (
                <span className="flex items-center gap-2">
                  {p.enabled && <input aria-label={`${p.label} threshold (NPR)`} type="number" min={0} placeholder="Any amount" defaultValue={p.minAmount ?? ''} onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== p.minAmount) void update(p.action, { enabled: true, minAmount: v }); }} className="h-9 w-32 rounded-lg border border-line px-2 text-sm tabular" />}
                  <Btn size="sm" variant={p.enabled ? 'secondary' : 'primary'} disabled={p.enabled && !isSuper} title={p.enabled && !isSuper ? 'Only a Super Admin can switch approval off' : undefined} onClick={() => update(p.action, { enabled: !p.enabled, minAmount: p.minAmount })}>
                    {p.enabled ? 'Switch off' : 'Switch on'}
                  </Btn>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ================================================================== approvals

interface Approval {
  id: string;
  action: string;
  actionLabel: string;
  status: string;
  summary: string;
  amount: number | null;
  requestNote: string | null;
  decisionNote: string | null;
  requestedByName: string;
  decidedByName: string | null;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string;
  result: { error?: string } | null;
  mine: boolean;
  canDecide: boolean;
}

const APPROVAL_TONE: Record<string, 'warning' | 'success' | 'danger' | 'neutral'> = { PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger', FAILED: 'danger', CANCELLED: 'neutral', EXPIRED: 'neutral' };

export function ApprovalsPage() {
  const [tab, setTab] = useState<'PENDING' | 'ALL'>('PENDING');
  const [rows, setRows] = useState<Approval[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    setRows(null);
    get<{ approvals: Approval[] }>(`/approvals?status=${tab}`).then((r) => setRows(r.approvals)).catch((e) => setErr(errMsg(e)));
  }, [tab]);
  useEffect(load, [load]);
  const act = async (id: string, verb: 'approve' | 'reject' | 'cancel', body: object = {}) => {
    setBusy(id);
    setErr(null);
    try {
      const r = await post<{ approval: Approval }>(`/approvals/${id}/${verb}`, body);
      if (r.approval.status === 'FAILED') setErr(`Approved, but the action failed: ${r.approval.result?.error ?? 'unknown error'}`);
      setRejecting(null);
      setNote('');
      load();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Approvals" subtitle="Sensitive actions waiting for a second person. You can’t approve your own requests." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'PENDING', label: 'Waiting' }, { value: 'ALL', label: 'History' }]} />
      <ErrorNote msg={err} />
      {!rows ? <Loading /> : !rows.length ? (
        <Panel><EmptyNote>{tab === 'PENDING' ? 'Nothing is waiting for approval.' : 'No approval requests yet.'}</EmptyNote></Panel>
      ) : (
        <ul className="space-y-3">
          {rows.map((a) => (
            <li key={a.id}>
              <Panel>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm"><Tag tone={APPROVAL_TONE[a.status] ?? 'neutral'}>{a.status.toLowerCase()}</Tag><span className="font-bold text-ink">{a.actionLabel}</span>{a.amount != null && <span className="tabular font-semibold text-ink">{npr(a.amount)}</span>}</p>
                    <p className="mt-1 text-sm text-ink-soft">{a.summary}</p>
                    <p className="mt-1 text-xs text-ink-faint">Requested by {a.mine ? 'you' : a.requestedByName} · {ago(a.createdAt)}{a.status === 'PENDING' && ` · expires ${dt(a.expiresAt)}`}</p>
                    {a.requestNote && <p className="mt-1 text-xs text-ink-soft">“{a.requestNote}”</p>}
                    {a.decidedByName && a.status !== 'PENDING' && <p className="mt-1 text-xs text-ink-faint">{a.status === 'CANCELLED' ? 'Withdrawn' : `Decided by ${a.decidedByName}`} · {dt(a.decidedAt)}{a.decisionNote && ` — “${a.decisionNote}”`}</p>}
                    {a.status === 'FAILED' && <p className="mt-1 text-xs text-rhodo-700">{a.result?.error}</p>}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {a.canDecide && rejecting !== a.id && (
                      <>
                        <Btn size="sm" variant="secondary" disabled={!!busy} onClick={() => setRejecting(a.id)}><X className="h-4 w-4" /> Reject</Btn>
                        <Btn size="sm" loading={busy === a.id} onClick={() => act(a.id, 'approve')}><Check className="h-4 w-4" /> Approve</Btn>
                      </>
                    )}
                    {a.mine && a.status === 'PENDING' && <Btn size="sm" variant="ghost" loading={busy === a.id} onClick={() => act(a.id, 'cancel')}>Withdraw</Btn>}
                    {!a.canDecide && !a.mine && a.status === 'PENDING' && <span className="flex items-center gap-1 text-xs text-ink-faint"><KeyRound className="h-3.5 w-3.5" /> Needs someone who can approve this</span>}
                  </div>
                </div>
                {rejecting === a.id && (
                  <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void act(a.id, 'reject', { note }); }}>
                    <input autoFocus required minLength={3} className={`${input} flex-1`} aria-label="Reason for rejecting" placeholder="Reason for rejecting (shown to the requester)" value={note} onChange={(e) => setNote(e.target.value)} />
                    <Btn type="button" variant="ghost" onClick={() => setRejecting(null)}>Cancel</Btn>
                    <Btn type="submit" variant="danger" loading={busy === a.id}>Reject</Btn>
                  </form>
                )}
              </Panel>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
