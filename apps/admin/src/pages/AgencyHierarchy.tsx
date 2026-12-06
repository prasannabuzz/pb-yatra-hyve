/**
 * Advanced agency hierarchies in Operations (7.5): agency groups and the depth each allows, an agency's place in its
 * hierarchy (its group, moving a sub-agent to another parent), and its whole branch: figures per agency and a
 * consolidated statement of every wallet in it.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HIERARCHY_DEPTH_MAX, type AgencyGroupView, type AgencyHierarchyView, type BranchReport, type ConsolidatedStatement } from '@yatrahyve/shared';
import { download, dt, get, npr, post, put } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Panel, Tag } from '../ui';
import { AgencyPicker } from './Distribution';

const field = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';
const nepalDay = (n = 0) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const levels = (n: number) => (n === 0 ? 'No sub-agents' : n === 1 ? '1 level of sub-agents' : `${n} levels of sub-agents`);

function Label({ htmlFor, children }: { htmlFor: string; children: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-xs font-semibold text-ink-soft">
      {children}
    </label>
  );
}

// ---------------------------------------------------------------- groups page

export function AgencyGroupsPage() {
  const { can } = useAdmin();
  const manage = can('agency.manage');
  const [groups, setGroups] = useState<AgencyGroupView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<AgencyGroupView | 'new' | null>(null);
  const load = useCallback(() => {
    get<{ groups: AgencyGroupView[] }>('/agency-groups')
      .then((r) => setGroups(r.groups))
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Agency groups"
        subtitle="How many levels of sub-agents each group’s agencies may have. A top-level agency without a group uses the platform default; sub-agents follow the agency at the top of their hierarchy."
        crumbs={[['Agencies', '/agencies'], ['Groups']]}
        actions={manage && <Btn onClick={() => setEditing('new')}>New group</Btn>}
      />
      <ErrorNote msg={err} />
      {!groups ? (
        <Loading rows={4} />
      ) : (
        <Panel flush>
          <DataTable
            rows={groups}
            rowKey={(g) => g.id}
            cardTitle={(g) => g.name}
            onRowClick={manage ? (g) => setEditing(g) : undefined}
            empty={<EmptyNote>No groups yet. Every hierarchy uses the platform default.</EmptyNote>}
            columns={[
              { key: 'code', label: 'Code', render: (g) => <span className="font-mono text-xs font-semibold">{g.code}</span> },
              { key: 'name', label: 'Name', hideOnCard: true, render: (g) => <span className="font-medium">{g.name}</span> },
              { key: 'depth', label: 'Allows', render: (g) => levels(g.maxDepth) },
              { key: 'agencies', label: 'Agencies', render: (g) => g.agencies },
              { key: 'deepest', label: 'Deepest now', render: (g) => (g.agencies ? levels(g.deepest) : '—') },
              { key: 'updated', label: 'Changed', render: (g) => <span className="text-xs text-ink-soft">{dt(g.updatedAt)}</span> },
            ]}
          />
        </Panel>
      )}
      {editing && <GroupDrawer group={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={() => (setEditing(null), load())} />}
    </div>
  );
}

function GroupDrawer({ group, onClose, onDone }: { group: AgencyGroupView | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ code: group?.code ?? '', name: group?.name ?? '', description: group?.description ?? '', maxDepth: String(group?.maxDepth ?? 1) });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { code: f.code, name: f.name, description: f.description || null, maxDepth: Number(f.maxDepth) };
      if (group) await put(`/agency-groups/${group.id}`, body);
      else await post('/agency-groups', body);
      onDone();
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
      title={group ? `Edit ${group.name}` : 'New agency group'}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy}>
            Save
          </Btn>
        </div>
      }
    >
      <div className="space-y-4">
        <ErrorNote msg={err} />
        <div>
          <Label htmlFor="g-code">Code</Label>
          <input id="g-code" className={field} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} placeholder="e.g. NETWORK" />
        </div>
        <div>
          <Label htmlFor="g-name">Name</Label>
          <input id="g-name" className={field} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="g-desc">Description</Label>
          <textarea id="g-desc" className={`${field} h-20 py-2`} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="g-depth">Levels of sub-agents allowed</Label>
          <select id="g-depth" className={field} value={f.maxDepth} onChange={(e) => setF({ ...f, maxDepth: e.target.value })}>
            {Array.from({ length: HIERARCHY_DEPTH_MAX + 1 }, (_, i) => (
              <option key={i} value={i}>
                {i === 0 ? '0: no sub-agents' : i === 1 ? '1: sub-agents, but no sub-agents of their own' : `${i} levels`}
              </option>
            ))}
          </select>
          {group && group.agencies > 0 && <p className="mt-1 text-xs text-ink-soft">The deepest hierarchy in this group has {levels(group.deepest).toLowerCase()}; the group can’t allow fewer.</p>}
        </div>
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------- an agency's place in its hierarchy

export function HierarchyPanel({ agencyId, h, manage, onChange }: { agencyId: string; h: AgencyHierarchyView; manage: boolean; onChange: () => void }) {
  const [groups, setGroups] = useState<AgencyGroupView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const top = !h.parent;
  useEffect(() => {
    if (top && manage) get<{ groups: AgencyGroupView[] }>('/agency-groups').then((r) => setGroups(r.groups), () => setGroups([]));
  }, [top, manage]);
  const setGroup = async (groupId: string) => {
    setBusy(true);
    setErr(null);
    try {
      await put(`/agencies/${agencyId}/group`, { groupId: groupId || null });
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title="Hierarchy"
      subtitle="How deep this agency’s hierarchy may go, and where it sits in it."
      actions={
        manage &&
        !top && (
          <Btn size="sm" variant="secondary" onClick={() => setMoving(true)}>
            Move to another parent
          </Btn>
        )
      }
    >
      <ErrorNote msg={err} />
      <KV
        cols={2}
        items={[
          [
            'Group',
            top && manage && groups ? (
              <select aria-label="Agency group" className={`${field} h-9`} disabled={busy} value={h.group?.id ?? ''} onChange={(e) => setGroup(e.target.value)}>
                <option value="">None (platform default)</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({levels(g.maxDepth).toLowerCase()})
                  </option>
                ))}
              </select>
            ) : h.group ? (
              `${h.group.name}${top ? '' : ' (from the top-level agency)'}`
            ) : (
              'None (platform default)'
            ),
          ],
          ['Allows', levels(h.maxDepth)],
          ['This agency’s level', h.depth === 0 ? 'Top level' : `${h.depth} below the top`],
          ['Its branch', h.branchHeight === 0 ? 'No sub-agents' : `${levels(h.branchHeight).replace(' of sub-agents', '')} below it`],
        ]}
      />
      {moving && h.parent && <MoveDrawer agencyId={agencyId} parent={h.parent} onClose={() => setMoving(false)} onDone={() => (setMoving(false), onChange())} />}
    </Panel>
  );
}

function MoveDrawer({ agencyId, parent, onClose, onDone }: { agencyId: string; parent: { code: string; name: string }; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState<{ id: string; label: string }>({ id: '', label: '' });
  const [topLevel, setTopLevel] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/agencies/${agencyId}/move`, { parentAgencyId: topLevel ? null : to.id, reason });
      onDone();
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
      title="Move to another parent"
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy} disabled={(!topLevel && !to.id) || reason.trim().length < 5}>
            Move
          </Btn>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <p>
          Now under <span className="font-semibold">{parent.code} · {parent.name}</span>. Its wallet, bookings, users and statements stay its own, and its own sub-agents move with it.
        </p>
        <ul className="list-disc space-y-1 pl-5 text-ink-soft">
          <li>What it may do is cut to what the new parent can allow.</li>
          <li>The new parent takes no commission share until it sets one; the old parent’s template no longer applies.</li>
          <li>Its credit limit must be within the new parent’s, and the credit its branch uses must fit in the new parent’s free credit.</li>
          <li>Its users are signed out so their portal reloads.</li>
        </ul>
        <ErrorNote msg={err} />
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={topLevel} onChange={(e) => setTopLevel(e.target.checked)} /> Make it a top-level agency (no parent)
        </label>
        {!topLevel && <AgencyPicker inputId="move-parent" heading="New parent (approved)" value={to.id} label={to.label} onPick={(id, label) => setTo({ id, label })} />}
        <div>
          <Label htmlFor="move-reason">Reason (kept in its history)</Label>
          <textarea id="move-reason" className={`${field} h-20 py-2`} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------- the whole branch

export function BranchPanel({ agencyId, code }: { agencyId: string; code: string }) {
  const [range, setRange] = useState({ from: nepalDay(-30), to: nepalDay() });
  const [r, setR] = useState<BranchReport | null>(null);
  const [s, setS] = useState<ConsolidatedStatement | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const q = `from=${range.from}&to=${range.to}`;
    setErr(null);
    Promise.all([get<BranchReport>(`/agencies/${agencyId}/branch?${q}`), get<{ statement: ConsolidatedStatement }>(`/agencies/${agencyId}/branch/statement?${q}`)])
      .then(([rep, st]) => (setR(rep), setS(st.statement)))
      .catch((e) => setErr(e.message));
  }, [agencyId, range]);
  return (
    <Panel
      title="Branch"
      subtitle="This agency and every sub-agent below it: bookings made in the period, and all their wallets together."
      actions={
        <Btn size="sm" variant="secondary" onClick={() => download(`/agencies/${agencyId}/branch/statement?from=${range.from}&to=${range.to}&format=csv`, `branch-statement-${code}.csv`)}>
          Consolidated statement (CSV)
        </Btn>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-3 text-sm">
        <div>
          <Label htmlFor="br-from">From</Label>
          <input id="br-from" type="date" className={`${field} h-9`} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="br-to">To</Label>
          <input id="br-to" type="date" className={`${field} h-9`} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        </div>
      </div>
      <ErrorNote msg={err} />
      {!r || !s ? (
        <Loading rows={3} />
      ) : (
        <div className="space-y-4">
          <DataTable
            rows={r.rows}
            rowKey={(x) => x.id}
            cardTitle={(x) => `${x.code} · ${x.name}`}
            columns={[
              {
                key: 'agency',
                label: 'Agency',
                hideOnCard: true,
                render: (x) => (
                  <span style={{ paddingLeft: `${x.level * 16}px` }}>
                    {x.level > 0 ? (
                      <Link to={`/agencies/${x.id}`} className="font-medium text-brand-700 hover:underline">
                        {x.code} · {x.name}
                      </Link>
                    ) : (
                      <span className="font-semibold">
                        {x.code} · {x.name}
                      </span>
                    )}
                    {x.status !== 'APPROVED' && (
                      <>
                        {' '}
                        <Tag tone="warning">{x.status.toLowerCase()}</Tag>
                      </>
                    )}
                  </span>
                ),
              },
              { key: 'level', label: 'Level', render: (x) => (x.level === 0 ? 'This agency' : x.level) },
              { key: 'bookings', label: 'Bookings', render: (x) => `${x.performance.bookings} (${x.performance.ticketed} ticketed)` },
              { key: 'sales', label: 'Sales', render: (x) => npr(x.performance.sales) },
              { key: 'commission', label: 'Commission', render: (x) => npr(x.performance.commission) },
              { key: 'balance', label: 'Balance', render: (x) => npr(x.balance) },
            ]}
          />
          <p className="text-sm">
            Branch total: {r.totals.bookings} bookings, {r.totals.ticketed} ticketed, sales {npr(r.totals.sales)}, commission {npr(r.totals.commission)}.
          </p>
          <KV
            cols={3}
            items={[
              ['All wallets at the start', npr(s.combined.opening)],
              ['Money in (from outside the branch)', npr(s.combined.credits)],
              ['Money out (to outside the branch)', npr(s.combined.debits)],
              ['All wallets at the end', npr(s.combined.closing)],
              ['Moved within the branch', npr(s.combined.internal)],
              ['Entries', `${s.entries.length}${s.truncated ? '+ (the CSV has them all)' : ''}`],
            ]}
          />
        </div>
      )}
    </Panel>
  );
}
