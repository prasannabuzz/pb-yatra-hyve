/**
 * Your branch (7.5): your agency and every sub-agent below it, at all levels. Figures per agency for a period, a
 * consolidated statement of all the wallets together, and permission templates: named sets of what sub-agents may do
 * and what each role keeps there, which sub-agents can follow.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import {
  SUBAGENT_GRANTABLE_PERMISSIONS,
  SUBAGENT_PERMISSION_LABELS,
  SUBAGENT_USER_ROLES,
  type BranchReport,
  type ConsolidatedStatement,
  type SubAgentPermission,
  type SubAgentTemplateView,
  type SubAgentUserRole,
} from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { del, dt, fileUrl, get, message, nepalToday, post, put } from '../api';
import { useBusiness } from '../context';
import { Btn, cx, ErrorNote, Field, Input, KV, Loading, Note, Panel, Tag, Textarea } from '../ui';
import { PerformanceFigures, SUB_STATUS_TONE, subStatusLabel } from './SubAgents';
import { tt } from '../i18n';

type Tab = 'report' | 'statement' | 'templates';
const ROLE_LABELS: Record<SubAgentUserRole, string> = { AGENCY_ADMIN: tt('Agency Admin'), AGENCY_BOOKER: tt('Booking Agent'), AGENCY_ACCOUNTANT: tt('Accountant') };
const daysAgo = (n: number) => new Date(Date.now() + 5.75 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);

export function BranchPage() {
  const { can } = useBusiness();
  const [tab, setTab] = useState<Tab>('report');
  const tabs: [Tab, string][] = [
    ['report', tt('By agency')],
    ['statement', tt('Consolidated statement')],
    ...(can('b2b.subagent.manage') ? ([['templates', tt('Permission templates')]] as [Tab, string][]) : []),
  ];
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">{tt('Your branch')}</h1>
        <p className="mt-1 text-sm text-ink-soft">{tt('Your agency and every sub-agent below it, at all levels.')}</p>
      </div>
      <div role="tablist" className="flex flex-wrap gap-2">
        {tabs.map(([v, label]) => (
          <button
            key={v}
            role="tab"
            type="button"
            aria-selected={tab === v}
            onClick={() => setTab(v)}
            className={cx('rounded-full px-3 py-1.5 text-sm font-semibold', tab === v ? 'bg-brand-700 text-white' : 'bg-white text-ink ring-1 ring-line hover:bg-mist')}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'report' && <Report />}
      {tab === 'statement' && <Statement />}
      {tab === 'templates' && <Templates />}
    </div>
  );
}

function Period({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label={tt('From')} filter>
        {(p) => <Input {...p} type="date" value={from} max={to} onChange={(e) => onChange(e.target.value, to)} />}
      </Field>
      <Field label={tt('To')} filter>
        {(p) => <Input {...p} type="date" value={to} min={from} max={nepalToday()} onChange={(e) => onChange(from, e.target.value)} />}
      </Field>
    </div>
  );
}

function Report() {
  const [range, setRange] = useState({ from: daysAgo(29), to: nepalToday() });
  const [r, setR] = useState<BranchReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setErr(null);
    get<BranchReport>(`/branch?from=${range.from}&to=${range.to}`)
      .then(setR)
      .catch((e) => setErr(message(e)));
  }, [range]);
  return (
    <Panel title={tt('Bookings made in the period')}>
      <div className="space-y-4">
        <Period from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
        <ErrorNote msg={err} />
        {!r ? (
          <Loading rows={3} />
        ) : (
          <>
            <div>
              <h3 className="mb-2 text-sm font-semibold">{tt('Your sub-agents together')}</h3>
              <PerformanceFigures p={r.branchTotals} />
            </div>
            {r.rows.length <= 1 ? (
              <Note>{tt('You have no sub-agents yet.')}</Note>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-ink-faint">
                      <th className="py-2 pr-3">{tt('Agency')}</th>
                      <th className="py-2 pr-3">{tt('Bookings')}</th>
                      <th className="py-2 pr-3">{tt('Ticketed')}</th>
                      <th className="py-2 pr-3 text-right">{tt('Sales')}</th>
                      <th className="py-2 pr-3 text-right">{tt('Commission')}</th>
                      <th className="py-2 pr-3 text-right">{tt('Share to its parent')}</th>
                      <th className="py-2 text-right">{tt('Balance')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.rows.map((x) => (
                      <tr key={x.id} className="border-b border-line last:border-0">
                        <td className="py-2 pr-3" style={{ paddingLeft: `${x.level * 1.25}rem` }}>
                          {x.level === 1 ? (
                            <Link to={`/subagents/${x.id}`} className="font-semibold text-brand-700 hover:underline">
                              {x.name}
                            </Link>
                          ) : (
                            <span className={x.level === 0 ? 'font-bold' : 'font-semibold'}>{x.level === 0 ? tt('{0} (you)', x.name) : x.name}</span>
                          )}{' '}
                          <span className="text-xs text-ink-faint">{x.code}</span>
                          {x.level > 1 && x.parent && <span className="text-xs text-ink-faint"> · {tt('under {0}', x.parent.code)}</span>}
                          {x.status !== 'APPROVED' && (
                            <>
                              {' '}
                              <Tag tone={SUB_STATUS_TONE[x.status]}>{tt(subStatusLabel(x.status))}</Tag>
                            </>
                          )}
                        </td>
                        <td className="py-2 pr-3 tabular-nums">{x.performance.bookings}</td>
                        <td className="py-2 pr-3 tabular-nums">{x.performance.ticketed}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{npr(x.performance.sales)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{npr(x.performance.commission)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{x.level === 0 ? '—' : npr(x.performance.parentShare)}</td>
                        <td className="py-2 text-right tabular-nums">{npr(x.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-xs text-ink-soft">{tt('Sales and commission count ticketed bookings. Your agency and the whole branch together: {0} bookings, sales {1}.', r.totals.bookings, npr(r.totals.sales))}</p>
          </>
        )}
      </div>
    </Panel>
  );
}

function Statement() {
  const [range, setRange] = useState({ from: daysAgo(29), to: nepalToday() });
  const [s, setS] = useState<ConsolidatedStatement | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setErr(null);
    get<{ statement: ConsolidatedStatement }>(`/branch/statement?from=${range.from}&to=${range.to}`)
      .then((x) => setS(x.statement))
      .catch((e) => setErr(message(e)));
  }, [range]);
  return (
    <Panel
      title={tt('All the wallets in your branch')}
      subtitle={tt('Money moved between wallets in the branch (funds you give or take back, commission shares) cancels out in the totals.')}
      actions={
        <a href={fileUrl(`/branch/statement?format=csv&from=${range.from}&to=${range.to}`)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-2.5 text-xs font-semibold text-ink hover:bg-mist">
          <Download className="h-3.5 w-3.5" aria-hidden /> {tt('Download (CSV)')}
        </a>
      }
    >
      <div className="space-y-4">
        <Period from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
        <ErrorNote msg={err} />
        {!s ? (
          <Loading rows={3} />
        ) : (
          <>
            <KV
              cols={3}
              items={[
                [tt('Opening, all wallets'), npr(s.combined.opening)],
                [tt('Money in'), npr(s.combined.credits)],
                [tt('Money out'), npr(s.combined.debits)],
                [tt('Closing, all wallets'), npr(s.combined.closing)],
                [tt('Moved within the branch'), npr(s.combined.internal)],
              ]}
            />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-ink-faint">
                    <th className="py-2 pr-3">{tt('Agency')}</th>
                    <th className="py-2 pr-3 text-right">{tt('Opening')}</th>
                    <th className="py-2 pr-3 text-right">{tt('In')}</th>
                    <th className="py-2 pr-3 text-right">{tt('Out')}</th>
                    <th className="py-2 text-right">{tt('Closing')}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.agencies.map((a) => (
                    <tr key={a.id} className="border-b border-line last:border-0">
                      <td className="py-2 pr-3" style={{ paddingLeft: `${a.level * 1.25}rem` }}>
                        <span className="font-semibold">{a.name}</span> <span className="text-xs text-ink-faint">{a.code}</span>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{npr(a.opening)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{npr(a.credits)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{npr(a.debits)}</td>
                      <td className="py-2 text-right tabular-nums">{npr(a.closing)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3 className="text-sm font-semibold">{tt('Entries')}</h3>
            {!s.entries.length ? (
              <p className="text-sm text-ink-soft">{tt('No wallet movements in the period.')}</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {s.entries.map((e, i) => (
                  <li key={`${e.reference}:${e.agencyCode}:${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <span className="text-xs text-ink-faint">{dt(e.at)}</span> · <span className="font-semibold">{e.agencyCode}</span> · {e.description}{' '}
                      {e.internal && <Tag tone="neutral">{tt('within the branch')}</Tag>}
                    </span>
                    <span className={cx('tabular-nums font-semibold', e.amount < 0 ? 'text-ink' : 'text-success-700')}>{e.amount > 0 ? `+${npr(e.amount)}` : npr(e.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
            {s.truncated && <Note>{tt('Showing the first {0} entries. The CSV has them all.', s.entries.length)}</Note>}
          </>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- templates

type Draft = { id: string | null; name: string; description: string; allowed: SubAgentPermission[]; roles: Partial<Record<SubAgentUserRole, SubAgentPermission[]>> };
const blank: Draft = { id: null, name: '', description: '', allowed: [], roles: {} };

function Templates() {
  const [list, setList] = useState<SubAgentTemplateView[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ templates: SubAgentTemplateView[] }>('/subagent-templates')
      .then((r) => setList(r.templates))
      .catch((e) => setErr(message(e)));
  }, []);
  useEffect(load, [load]);
  return (
    <div className="space-y-4">
      <Panel
        title={tt('Permission templates')}
        subtitle={tt('Named sets of what a sub-agent may do, and what each of its roles keeps. Sub-agents that follow a template change when you change it.')}
        actions={
          !draft && (
            <Btn size="sm" onClick={() => (setDone(null), setDraft({ ...blank }))}>
              {tt('New template')}
            </Btn>
          )
        }
      >
        <ErrorNote msg={err} />
        {done && <Note tone="success">{done}</Note>}
        {!list ? (
          <Loading rows={2} />
        ) : !list.length ? (
          <p className="text-sm text-ink-soft">{tt('No templates yet. You can still choose each sub-agent’s permissions by hand.')}</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {list.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-semibold">{t.name}</span> · {tt('{0} permissions', t.allowedPermissions.length)} · {t.subAgents === 1 ? tt('1 sub-agent follows it') : tt('{0} sub-agents follow it', t.subAgents)}
                  {t.description && <span className="block text-xs text-ink-soft">{t.description}</span>}
                </span>
                <span className="flex gap-2">
                  <Btn size="sm" variant="secondary" onClick={() => (setDone(null), setDraft({ id: t.id, name: t.name, description: t.description ?? '', allowed: t.allowedPermissions, roles: t.rolePermissions }))}>
                    {tt('Edit')}
                  </Btn>
                  <Btn
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      if (!window.confirm(tt('Delete “{0}”? Sub-agents that follow it keep their current permissions as their own.', t.name))) return;
                      try {
                        await del(`/subagent-templates/${t.id}`);
                        setDone(tt('Template deleted.'));
                        load();
                      } catch (e) {
                        setErr(message(e));
                      }
                    }}
                  >
                    {tt('Delete')}
                  </Btn>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {draft && <TemplateEditor draft={draft} onCancel={() => setDraft(null)} onSaved={(msg) => (setDraft(null), setDone(msg), load())} />}
    </div>
  );
}

function TemplateEditor({ draft, onCancel, onSaved }: { draft: Draft; onCancel: () => void; onSaved: (msg: string) => void }) {
  const [d, setD] = useState<Draft>(draft);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = (p: SubAgentPermission) =>
    setD((x) => {
      const allowed = x.allowed.includes(p) ? x.allowed.filter((y) => y !== p) : [...x.allowed, p];
      const roles = Object.fromEntries(Object.entries(x.roles).map(([r, ps]) => [r, (ps ?? []).filter((y) => allowed.includes(y))]));
      return { ...x, allowed, roles };
    });
  const toggleRole = (role: SubAgentUserRole, p: SubAgentPermission) =>
    setD((x) => {
      const cur = x.roles[role] ?? [];
      return { ...x, roles: { ...x.roles, [role]: cur.includes(p) ? cur.filter((y) => y !== p) : [...cur, p] } };
    });
  const limitRole = (role: SubAgentUserRole, on: boolean) =>
    setD((x) => {
      const roles = { ...x.roles };
      if (on) roles[role] = [...x.allowed];
      else delete roles[role];
      return { ...x, roles };
    });
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { name: d.name, description: d.description || null, allowedPermissions: d.allowed, rolePermissions: d.roles };
      if (d.id) await put(`/subagent-templates/${d.id}`, body);
      else await post('/subagent-templates', body);
      onSaved(d.id ? tt('Template saved. Sub-agents that follow it have the new permissions now.') : tt('Template created. Choose it on a sub-agent’s page.'));
    } catch (e) {
      setErr(message(e));
    }
    setBusy(false);
  };
  return (
    <Panel title={d.id ? tt('Edit template') : tt('New template')}>
      <div className="space-y-4">
        <Field label={tt('Name')} required>
          {(p) => <Input {...p} value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} />}
        </Field>
        <Field label={tt('Description')}>
          {(p) => <Textarea {...p} value={d.description} maxLength={500} onChange={(e) => setD({ ...d, description: e.target.value })} />}
        </Field>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">{tt('The sub-agent may')}</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {SUBAGENT_GRANTABLE_PERMISSIONS.map((p) => (
              <label key={p} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={d.allowed.includes(p)} onChange={() => toggle(p)} />
                {SUBAGENT_PERMISSION_LABELS[p]}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-ink-soft">{tt('Only what your agency can allow is passed on.')}</p>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-ink">{tt('What each role keeps')}</legend>
          <p className="text-xs text-ink-soft">{tt('By default a role keeps everything its permissions and the list above allow. Limit a role to narrow it further.')}</p>
          {SUBAGENT_USER_ROLES.map((role) => {
            const limited = !!d.roles[role];
            return (
              <div key={role} className="rounded-xl border border-line p-3">
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input type="checkbox" checked={limited} onChange={(e) => limitRole(role, e.target.checked)} /> {tt('Limit {0}', ROLE_LABELS[role])}
                </label>
                {limited && (
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {d.allowed.map((p) => (
                      <label key={p} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={(d.roles[role] ?? []).includes(p)} onChange={() => toggleRole(role, p)} />
                        {SUBAGENT_PERMISSION_LABELS[p]}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
        <ErrorNote msg={err} />
        <div className="flex gap-2">
          <Btn onClick={save} loading={busy}>
            {tt('Save')}
          </Btn>
          <Btn variant="secondary" onClick={onCancel}>
            {tt('Cancel')}
          </Btn>
        </div>
      </div>
    </Panel>
  );
}
