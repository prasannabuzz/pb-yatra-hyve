import { Fragment, useCallback, useEffect, useState } from 'react';
import { Lock, LogOut, Plus, ShieldCheck, Unlock } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CMS_AREAS,
  CMS_CAPABILITIES,
  CMS_ROLES,
  CMS_ROLE_LABELS,
  type CmsArea,
  type CmsCapability,
  type CmsPermissionMatrix,
  type CmsRole,
  type CmsSiteSettings,
} from '@yatrahyve/shared';
import { ApiError, ago, dt, get, patch, post, roleLabel } from '../api';
import { useCms } from '../context';
import { ImageField } from '../components/MediaPicker';
import { ActivityLine, type Activity } from './Dashboard';
import { Btn, DataTable, ErrorNote, Field, Input, Loading, Modal, Notice, PageHeader, Panel, SearchBox, Select, SelectSm, Tabs, Tag, Toggle, cx, type Column } from '../components/ui';

// ================================================================== users & permissions

interface U {
  id: string;
  email: string;
  fullName: string;
  role: CmsRole | null;
  /** False when the person also works in Operations: their account is managed there. */
  cmsOnly: boolean;
  isActive: boolean;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  createdAt: string;
  /** An administrator set their password and they haven't replaced it yet. */
  mustChangePassword: boolean;
  /** Content items assigned to them. */
  assignedCount: number;
}

const AREA_LABEL: Record<CmsArea, string> = { homepage: 'Homepage, hero & features', banners: 'Banners', destinations: 'Destinations', tours: 'Tours and activities', routes: 'Routes', articles: 'Travel inspiration', pages: 'Pages', promotions: 'Promotions & email campaigns', coupons: 'Coupons', navigation: 'Navigation', footer: 'Footer', seo: 'SEO' };
const CAP_LABEL: Record<CmsCapability, string> = { publish: 'Publish & unpublish', approve: 'Approve content', media: 'Upload & manage media', users: 'Manage users & permissions', settings: 'Change CMS settings', activity: 'View activity logs' };

export function UsersPage() {
  const [tab, setTab] = useState<'users' | 'roles'>('users');
  return (
    <div>
      <PageHeader title="Users & permissions" subtitle="One staff account per person, shared with Operations. People who also work in Operations are managed there. Changes are audited." />
      <div className="mb-4">
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'users', label: 'Users' }, { value: 'roles', label: 'Role permissions' }]} />
      </div>
      {tab === 'users' ? <UsersTab /> : <RolesTab />}
    </div>
  );
}

type Status = 'active' | 'locked' | 'disabled' | 'new';
const isLocked = (u: U) => !!u.lockedUntil && new Date(u.lockedUntil) > new Date();
const statusOf = (u: U): Status => (!u.isActive ? 'disabled' : isLocked(u) ? 'locked' : u.mustChangePassword ? 'new' : 'active');
const STATUS_TAG: Record<Status, [string, 'success' | 'warning' | 'danger' | 'neutral']> = {
  active: ['Active', 'success'],
  new: ['Password not yet changed', 'neutral'],
  locked: ['Locked', 'warning'],
  disabled: ['Disabled', 'danger'],
};

function UsersTab() {
  const { user, toast } = useCms();
  const [rows, setRows] = useState<U[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<U | 'new' | null>(null);
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const load = useCallback(() => {
    get<{ users: U[] }>('/users')
      .then((r) => (setRows(r.users), setErr(null)))
      .catch((e) => (setRows([]), setErr(e instanceof ApiError ? e.message : 'Couldn’t load users')));
  }, []);
  useEffect(load, [load]);
  const shown = (rows ?? []).filter(
    (u) => (!q || `${u.fullName} ${u.email}`.toLowerCase().includes(q.trim().toLowerCase())) && (!role || u.role === role) && (!status || statusOf(u) === status),
  );
  const columns: Column<U>[] = [
    { key: 'name', label: 'Name', render: (u) => <span><span className="block font-semibold text-ink">{u.fullName}{u.id === user.id && <span className="ml-1 text-xs font-normal text-ink-faint">(you)</span>}</span><span className="text-xs text-ink-faint">{u.email}</span></span>, sort: (u) => u.fullName },
    { key: 'role', label: 'Role', render: (u) => <span className="flex flex-wrap items-center gap-1"><Tag tone={u.role === 'CMS_ADMIN' ? 'brand' : 'neutral'}>{u.role ? CMS_ROLE_LABELS[u.role] : '—'}</Tag>{!u.cmsOnly && <Tag>Also in Operations</Tag>}</span>, sort: (u) => u.role ?? '' },
    { key: 'status', label: 'Status', render: (u) => <Tag tone={STATUS_TAG[statusOf(u)][1]}>{STATUS_TAG[statusOf(u)][0]}</Tag>, sort: (u) => statusOf(u) },
    { key: 'assigned', label: 'Assigned', render: (u) => <span className="tabular-nums text-xs text-ink-soft">{u.assignedCount || '—'}</span>, sort: (u) => u.assignedCount },
    { key: 'login', label: 'Last sign-in', render: (u) => <span className="text-xs text-ink-soft" title={u.lastLoginAt ? dt(u.lastLoginAt) : undefined}>{u.lastLoginAt ? ago(u.lastLoginAt) : 'Never'}</span>, sort: (u) => u.lastLoginAt ?? '' },
  ];
  const counts = (rows ?? []).reduce<Record<Status, number>>((c, u) => ((c[statusOf(u)] += 1), c), { active: 0, new: 0, locked: 0, disabled: 0 });
  return (
    <Panel flush actions={<Btn size="sm" onClick={() => setEdit('new')}><Plus className="h-3.5 w-3.5" /> Add user</Btn>} title="CMS users" subtitle={rows ? `${rows.length} people · ${counts.active + counts.new} active${counts.locked ? ` · ${counts.locked} locked` : ''}${counts.disabled ? ` · ${counts.disabled} disabled` : ''}` : undefined}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <SearchBox value={q} onChange={setQ} placeholder="Search name or email" />
        <SelectSm label="Role" value={role} onChange={setRole}>
          <option value="">All roles</option>
          {CMS_ROLES.map((r) => <option key={r} value={r}>{CMS_ROLE_LABELS[r]}</option>)}
        </SelectSm>
        <SelectSm label="Status" value={status} onChange={setStatus}>
          <option value="">Any status</option>
          {(Object.keys(STATUS_TAG) as Status[]).map((s2) => <option key={s2} value={s2}>{STATUS_TAG[s2][0]}</option>)}
        </SelectSm>
      </div>
      <ErrorNote msg={err} />
      {!rows ? <Loading /> : <DataTable rows={shown} rowKey={(u) => u.id} columns={columns} onRowClick={setEdit} cardTitle={(u) => u.fullName} empty="No one matches these filters." />}
      {edit && (
        <UserDialog
          u={edit === 'new' ? null : edit}
          self={edit !== 'new' && edit.id === user.id}
          others={(rows ?? []).filter((x) => x.isActive && (edit === 'new' || x.id !== edit.id))}
          onClose={() => setEdit(null)}
          onSaved={(m) => {
            toast(m);
            setEdit(null);
            load();
          }}
        />
      )}
    </Panel>
  );
}

/** The person's latest CMS actions, for whoever may see the activity log. */
function RecentActivity({ id }: { id: string }) {
  const [rows, setRows] = useState<Activity[] | null>(null);
  useEffect(() => {
    get<{ activity: Activity[] }>(`/activity?actorId=${id}&days=90&pageSize=5`).then((r) => setRows(r.activity)).catch(() => setRows([]));
  }, [id]);
  if (!rows) return <Loading />;
  return (
    <div className="space-y-2">
      {rows.length ? (
        <ul className="space-y-1.5">
          {rows.map((a) => (
            <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <ActivityLine a={a} />
              <span className="text-xs text-ink-faint">{ago(a.createdAt)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-faint">Nothing in the last 90 days.</p>
      )}
      <Link to={`/activity?actor=${id}`} className="inline-block text-sm font-semibold text-brand-700 hover:underline">All their activity</Link>
    </div>
  );
}

function UserDialog({ u, self, others, onClose, onSaved }: { u: U | null; self: boolean; others: U[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const { user, cap } = useCms();
  const [fullName, setFullName] = useState(u?.fullName ?? '');
  const [email, setEmail] = useState(u?.email ?? '');
  const [role, setRole] = useState<CmsRole>(u?.role ?? 'CONTENT_EDITOR');
  const [isActive, setActive] = useState(u?.isActive ?? true);
  const [password, setPassword] = useState('');
  const [reassignTo, setReassignTo] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const roles = CMS_ROLES.filter((r) => r !== 'CMS_ADMIN' || user.isCmsAdmin);
  const managedElsewhere = !!u && !u.cmsOnly;
  const disabling = !!u && u.isActive && !isActive;
  const act = async (key: string, fn: () => Promise<string>) => {
    setBusy(key);
    setErr(null);
    try {
      onSaved(await fn());
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Save failed');
    } finally {
      setBusy(null);
    }
  };
  const save = () =>
    act('save', async () => {
      if (!u) {
        await post('/users', { fullName, email, role, password });
        return `${fullName} added. Share the temporary password securely; they choose their own when they first sign in.`;
      }
      const r = await patch<{ reassigned: number }>(`/users/${u.id}`, {
        fullName,
        ...(self ? {} : { role, isActive }),
        ...(password && !self ? { password } : {}),
        ...(disabling && reassignTo ? { reassignTo } : {}),
      });
      return r.reassigned ? `User updated. ${r.reassigned} item${r.reassigned === 1 ? '' : 's'} handed over.` : 'User updated';
    });
  return (
    <Modal
      open
      onClose={onClose}
      wide={!!u}
      title={u ? `Edit ${u.fullName}` : 'Add CMS user'}
      footer={
        <>
          <Btn variant="secondary" onClick={onClose}>Cancel</Btn>
          <Btn onClick={save} loading={busy === 'save'} disabled={managedElsewhere || !!busy}>{u ? 'Save' : 'Add user'}</Btn>
        </>
      }
    >
      <div className={cx('grid gap-6', u && 'md:grid-cols-[1fr_260px]')}>
        <div className="space-y-4">
          <ErrorNote msg={err} />
          {managedElsewhere && <Notice>{u!.fullName} also works in YatraHyve Operations, so their account (password, status, roles) is managed there by a staff administrator.</Notice>}
          <Field label="Full name" required><Input value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="off" disabled={managedElsewhere} /></Field>
          <Field label="Work email" required hint={u ? 'The sign-in email can’t be changed.' : undefined}><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!!u} autoComplete="off" /></Field>
          <Field label="Role" hint={self ? 'You can’t change your own role.' : undefined}>
            <Select value={role} onChange={(e) => setRole(e.target.value as CmsRole)} disabled={self || managedElsewhere}>
              {roles.map((r) => <option key={r} value={r}>{CMS_ROLE_LABELS[r]}</option>)}
            </Select>
          </Field>
          {self ? (
            <Notice>Change your own password from <Link to="/account" className="font-semibold underline">My account</Link>.</Notice>
          ) : (
            !managedElsewhere && (
              <Field label={u ? 'Set a new password' : 'Temporary password'} required={!u} hint="At least 12 characters. They must choose their own password when they next sign in, and are signed out everywhere now.">
                <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
            )
          )}
          {u && !self && !managedElsewhere && <Toggle checked={isActive} onChange={setActive} label="Account active" hint="Disabled users are signed out immediately and can’t sign in to the CMS or Operations." />}
          {disabling && u!.assignedCount > 0 && (
            <Field label={`Hand over their ${u!.assignedCount} assigned item${u!.assignedCount === 1 ? '' : 's'} to`} hint="Optional. Otherwise the items stay assigned to them until someone reassigns each one.">
              <Select value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
                <option value="">Keep as they are</option>
                {others.map((o) => <option key={o.id} value={o.id}>{o.fullName}{o.role ? ` (${CMS_ROLE_LABELS[o.role]})` : ''}</option>)}
              </Select>
            </Field>
          )}
        </div>
        {u && (
          <aside className="space-y-4 border-line text-sm md:border-l md:pl-6">
            <dl className="space-y-2">
              <div><dt className="text-xs text-ink-faint">Status</dt><dd><Tag tone={STATUS_TAG[statusOf(u)][1]}>{STATUS_TAG[statusOf(u)][0]}</Tag></dd></div>
              <div><dt className="text-xs text-ink-faint">Added</dt><dd className="text-ink">{dt(u.createdAt)}</dd></div>
              <div><dt className="text-xs text-ink-faint">Last sign-in</dt><dd className="text-ink">{u.lastLoginAt ? dt(u.lastLoginAt) : 'Never'}</dd></div>
              {isLocked(u) && <div><dt className="text-xs text-ink-faint">Locked until</dt><dd className="text-ink">{dt(u.lockedUntil)}</dd></div>}
              <div><dt className="text-xs text-ink-faint">Assigned content</dt><dd className="text-ink">{u.assignedCount} item{u.assignedCount === 1 ? '' : 's'}</dd></div>
            </dl>
            {!self && !managedElsewhere && (
              <div className="flex flex-wrap gap-2">
                {isLocked(u) && (
                  <Btn size="sm" variant="secondary" loading={busy === 'unlock'} onClick={() => act('unlock', async () => (await patch(`/users/${u.id}`, { unlock: true }), 'Account unlocked'))}>
                    <Unlock className="h-3.5 w-3.5" /> Unlock
                  </Btn>
                )}
                {u.isActive && (
                  <Btn size="sm" variant="secondary" loading={busy === 'signout'} onClick={() => act('signout', async () => (await patch(`/users/${u.id}`, { signOut: true }), `${u.fullName} is signed out everywhere`))}>
                    <LogOut className="h-3.5 w-3.5" /> Sign out everywhere
                  </Btn>
                )}
              </div>
            )}
            {cap('activity') && (
              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">Recent activity</h3>
                <RecentActivity id={u.id} />
              </div>
            )}
          </aside>
        )}
      </div>
    </Modal>
  );
}

function RolesTab() {
  const { cap, toast } = useCms();
  const [m, setM] = useState<CmsPermissionMatrix | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    get('/permissions').then((r) => setM(r.matrix)).catch(() => undefined);
  }, []);
  if (!m) return <Loading />;
  const editable = cap('users');
  const toggle = (role: CmsRole, key: 'areas' | 'capabilities', v: string) =>
    setM({ ...m, [role]: { ...m[role], [key]: (m[role][key] as string[]).includes(v) ? (m[role][key] as string[]).filter((x) => x !== v) : [...m[role][key], v] } });
  const roles = CMS_ROLES.filter((r) => r !== 'CMS_ADMIN');
  const cell = (on: boolean, onClick: (() => void) | undefined, label: string) => (
    <td className="px-3 py-2 text-center">
      <input type="checkbox" checked={on} onChange={onClick} disabled={!onClick} aria-label={label} className="h-4 w-4 accent-[var(--color-brand-600)]" />
    </td>
  );
  return (
    <div className="space-y-4">
      <Notice>CMS Administrators (and platform Super Admins) always have every CMS permission. You can only switch on permissions you hold yourself. Approval is still required before publishing when “Require approval” is on in CMS settings — unless the person can approve.</Notice>
      <Panel flush title="What each role can do" actions={editable && <Btn size="sm" loading={busy} onClick={async () => { setBusy(true); try { setM((await patch('/permissions', { matrix: m })).matrix); toast('Permissions saved — they apply on the next request'); } catch (e) { toast(e instanceof ApiError ? e.message : 'Save failed', 'error'); } finally { setBusy(false); } }}>Save permissions</Btn>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-line bg-cloud text-[11px] uppercase tracking-wider text-ink-faint">
                <th className="px-3 py-2.5 text-left font-bold">Permission</th>
                <th scope="col" className="px-3 py-2.5 font-bold">{CMS_ROLE_LABELS.CMS_ADMIN}</th>
                {roles.map((r) => <th key={r} scope="col" className="px-3 py-2.5 font-bold">{CMS_ROLE_LABELS[r]}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              <tr><td colSpan={roles.length + 2} className="bg-mist/60 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-faint">Edit content</td></tr>
              {CMS_AREAS.map((a) => (
                <tr key={a}>
                  <th scope="row" className="px-3 py-2 text-left font-semibold text-ink">{AREA_LABEL[a]}</th>
                  {cell(true, undefined, `${CMS_ROLE_LABELS.CMS_ADMIN}: ${AREA_LABEL[a]}`)}
                  {roles.map((r) => <Fragment key={r}>{cell(m[r].areas.includes(a), editable ? () => toggle(r, 'areas', a) : undefined, `${CMS_ROLE_LABELS[r]}: ${AREA_LABEL[a]}`)}</Fragment>)}
                </tr>
              ))}
              <tr><td colSpan={roles.length + 2} className="bg-mist/60 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-faint">Actions</td></tr>
              {CMS_CAPABILITIES.map((c) => (
                <tr key={c}>
                  <th scope="row" className="px-3 py-2 text-left font-semibold text-ink">{CAP_LABEL[c]}</th>
                  {cell(true, undefined, `${CMS_ROLE_LABELS.CMS_ADMIN}: ${CAP_LABEL[c]}`)}
                  {roles.map((r) => <Fragment key={r}>{cell(m[r].capabilities.includes(c), editable ? () => toggle(r, 'capabilities', c) : undefined, `${CMS_ROLE_LABELS[r]}: ${CAP_LABEL[c]}`)}</Fragment>)}
                </tr>
              ))}
              <tr>
                <td className="px-3 py-2 font-semibold text-ink">Only their own / assigned content<p className="text-xs font-normal text-ink-faint">Can only edit items they created or were assigned.</p></td>
                {cell(false, undefined, `${CMS_ROLE_LABELS.CMS_ADMIN}: only their own content`)}
                {roles.map((r) => <Fragment key={r}>{cell(m[r].ownOnly, editable ? () => setM({ ...m, [r]: { ...m[r], ownOnly: !m[r].ownOnly } }) : undefined, `${CMS_ROLE_LABELS[r]}: only their own content`)}</Fragment>)}
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

// ================================================================== activity

export function ActivityPage() {
  const [rows, setRows] = useState<Activity[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [days, setDays] = useState('30');
  const [params, setParams] = useSearchParams();
  const actor = params.get('actor') ?? '';
  const [actorName, setActorName] = useState<string | null>(null);
  useEffect(() => {
    if (!actor) return setActorName(null);
    get<{ users: { id: string; fullName: string }[] }>('/users/directory').then((r) => setActorName(r.users.find((x) => x.id === actor)?.fullName ?? 'one person')).catch(() => setActorName('one person'));
  }, [actor]);
  useEffect(() => {
    const p = new URLSearchParams({ page: String(page), days, pageSize: '50' });
    if (actor) p.set('actorId', actor);
    if (q) p.set('q', q);
    if (action) p.set('action', action);
    get<{ activity: Activity[]; total: number }>(`/activity?${p}`).then((r) => (setRows(r.activity), setTotal(r.total))).catch(() => setRows([]));
  }, [page, q, action, days, actor]);
  return (
    <div>
      <PageHeader title="Activity logs" subtitle="Every change, publication, upload and sign-in in the CMS." />
      <Panel flush>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <SearchBox value={q} onChange={(v) => (setQ(v), setPage(1))} placeholder="Search titles, names…" />
          <SelectSm label="Action" value={action} onChange={(v) => (setAction(v), setPage(1))}>
            <option value="">All actions</option>
            <option value="entry.publish">Published</option>
            <option value="entry.unpublish">Unpublished</option>
            <option value="entry.save">Edited</option>
            <option value="entry.submit">Submitted</option>
            <option value="entry.approve">Approved</option>
            <option value="entry.reject">Sent back</option>
            <option value="entry.delete">Deleted</option>
            <option value="media">Media</option>
            <option value="user">Users</option>
            <option value="permissions">Permissions</option>
            <option value="login">Sign-ins</option>
          </SelectSm>
          <SelectSm label="Period" value={days} onChange={(v) => (setDays(v), setPage(1))}>
            <option value="1">Last 24 hours</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="365">Last year</option>
          </SelectSm>
          {actor && (
            <button type="button" onClick={() => (setParams({}), setPage(1))} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800 hover:bg-brand-100" aria-label="Show everyone’s activity">
              Only {actorName ?? '…'} <span aria-hidden>×</span>
            </button>
          )}
          <span className="ml-auto text-xs text-ink-faint">{total} events</span>
        </div>
        {!rows ? (
          <Loading />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5">
                <ActivityLine a={a} />
                <span className="text-xs text-ink-faint" title={dt(a.createdAt)}>{dt(a.createdAt)}</span>
              </li>
            ))}
            {!rows.length && <li className="px-4 py-10 text-center text-sm text-ink-faint">No activity in this period.</li>}
          </ul>
        )}
        {total > 50 && (
          <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
            <Btn size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Btn>
            <Btn size="sm" variant="secondary" disabled={page * 50 >= total} onClick={() => setPage(page + 1)}>Next</Btn>
          </div>
        )}
      </Panel>
    </div>
  );
}

// ================================================================== settings

export function SettingsPage() {
  const { cap, toast } = useCms();
  const [s, setS] = useState<CmsSiteSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get('/settings').then((r) => setS(r.settings)).catch((e) => setErr(e.message));
  }, []);
  if (!s) return err ? <ErrorNote msg={err} /> : <Loading />;
  const editable = cap('settings');
  const up = (p: Partial<CmsSiteSettings>) => setS({ ...s, ...p });
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      setS((await patch('/settings', s)).settings);
      toast('Settings saved');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="max-w-3xl">
      <PageHeader title="CMS settings" actions={editable && <Btn onClick={save} loading={busy}>Save settings</Btn>} />
      <div className="space-y-4">
        <ErrorNote msg={err} />
        <Panel title="Publishing">
          <Toggle checked={s.requireApproval} onChange={(v) => up({ requireApproval: v })} label="Require approval before publishing" hint="When on, content must be approved by someone with the Approve permission before it can go live." disabled={!editable} />
        </Panel>
        <Panel title="Site defaults" subtitle="Used when a page doesn’t set its own SEO.">
          <div className="space-y-4">
            <Field label="Site name"><Input value={s.siteName} onChange={(e) => up({ siteName: e.target.value })} disabled={!editable} /></Field>
            <Field label="Page title template" hint="%s is replaced by the page title, e.g. “About us · YatraHyve”."><Input value={s.titleTemplate} onChange={(e) => up({ titleTemplate: e.target.value })} disabled={!editable} /></Field>
            <Field label="Default meta description" count={s.defaultDescription.length} max={170}><Input value={s.defaultDescription} onChange={(e) => up({ defaultDescription: e.target.value })} disabled={!editable} /></Field>
            <ImageField label="Default social share image" value={s.defaultOgImageId ?? null} onChange={(v) => up({ defaultOgImageId: v })} aspect="aspect-[1.91/1]" disabled={!editable} />
          </div>
        </Panel>
        <Panel title="Customer site">
          <Field label="Customer site address" hint="Used for previews and the sitemap."><Input value={s.customerSiteUrl} onChange={(e) => up({ customerSiteUrl: e.target.value })} disabled={!editable} /></Field>
        </Panel>
      </div>
    </div>
  );
}

// ================================================================== my account

export function AccountPage() {
  const { user, toast } = useCms();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="max-w-xl">
      <PageHeader title="My account" />
      <div className="space-y-4">
        <Panel>
          <p className="flex items-center gap-2 font-bold text-ink"><ShieldCheck className="h-4 w-4 text-emerald-600" /> {user.fullName}</p>
          <p className="text-sm text-ink-soft">{user.email} · {roleLabel(user)}</p>
          <div className="mt-3 flex flex-wrap gap-1">
            {user.policy.areas.map((a) => <Tag key={a} tone="brand">{AREA_LABEL[a]}</Tag>)}
            {user.policy.capabilities.map((c) => <Tag key={c}>{CAP_LABEL[c]}</Tag>)}
          </div>
        </Panel>
        <Panel title={<span className="flex items-center gap-1.5"><Lock className="h-4 w-4" /> Change password</span>}>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setErr(null);
              try {
                await post('/auth/password', { currentPassword: cur, newPassword: next });
                toast('Password changed');
                setCur('');
                setNext('');
              } catch (e2) {
                setErr(e2 instanceof ApiError ? e2.message : 'Failed');
              } finally {
                setBusy(false);
              }
            }}
          >
            <ErrorNote msg={err} />
            <Field label="Current password"><Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
            <Field label="New password" hint="At least 12 characters."><Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
            <Btn type="submit" loading={busy} disabled={!cur || next.length < 12}>Change password</Btn>
          </form>
        </Panel>
      </div>
    </div>
  );
}

