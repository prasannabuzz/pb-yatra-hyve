/**
 * One sub-agent (5.6): its wallet, moving funds to and from it, its credit limit, what it may do and your share of its
 * commission, its users, its figures by month and its bookings (read-only).
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download } from 'lucide-react';
import {
  B2B_STAGE_LABELS,
  SUBAGENT_PERMISSION_LABELS,
  type B2bBookingListItem,
  type SubAgentDetail,
  type SubAgentPermission,
  type SubAgentTemplateView,
  type SubAgentUserRole,
} from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { day, dt, fileUrl, get, idempotencyKey, message, nepalToday, post, postOnce, put } from '../api';
import { useBusiness } from '../context';
import { Btn, cx, ErrorNote, Field, Input, KV, Loading, Note, Panel, Select, Tag } from '../ui';
import { PerformanceFigures, SUB_STATUS_TONE, subStatusLabel, TemporaryPassword } from './SubAgents';

import { dateLocale, tt, tx } from '../i18n';
const ROLE_LABELS: Record<SubAgentUserRole, string> = { AGENCY_ADMIN: tt('Agency Admin'), AGENCY_BOOKER: tt('Booking Agent'), AGENCY_ACCOUNTANT: tt('Accountant') };
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(dateLocale(), { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function SubAgentDetailPage() {
  const { id = '' } = useParams();
  const { can } = useBusiness();
  const manage = can('b2b.subagent.manage');
  const [d, setD] = useState<SubAgentDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(
    () =>
      get<SubAgentDetail>(`/subagents/${id}`)
        .then(setD)
        .catch((e) => setErr(message(e))),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (!d) return err ? <ErrorNote msg={err} /> : <Loading />;
  const s = d.subAgent;
  const w = s.wallet;
  const done = (next: SubAgentDetail, text: string) => {
    setD(next);
    setNotice(text);
    setErr(null);
    // The notice sits at the top; forms further down would otherwise confirm nothing visible.
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-5">
      <Link to="/subagents" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {tt('Sub-agents')}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{s.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
            <span className="font-mono">{s.code}</span>
            <Tag tone={SUB_STATUS_TONE[s.status]}>{subStatusLabel(s.status, s.suspendedByParent)}</Tag>
            <span>{tx('Since {0}', day(s.createdAt.slice(0, 10)))}</span>
          </p>
        </div>
        {manage && <StatusAction d={d} onDone={done} onError={setErr} />}
      </div>
      {notice && <Note tone="success">{notice}</Note>}
      <ErrorNote msg={err} />
      {s.status === 'SUSPENDED' && !s.suspendedByParent && <Note tone="warning">{tt('YatraHyve suspended this sub-agent. Contact YatraHyve to have it reactivated.')}</Note>}

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            [tt('Balance'), npr(w.balance), w.balance < 0 ? tt('Below zero: using credit') : tt('Money it holds')],
            [tt('Credit limit'), npr(w.creditLimit), tt('Up to your own {0}', npr(d.parentCreditLimit))],
            [tt('Credit in use'), npr(w.outstanding), tt('Counts against your limit too')],
            [tt('Available to it'), npr(w.available), tt('What it can spend now')],
          ] as const
        ).map(([k, v, hint]) => (
          <div key={k} className="rounded-xl border border-line bg-white p-4">
            <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{k}</dt>
            <dd className="mt-1 text-xl font-extrabold tabular-nums text-ink">{v}</dd>
            <p className="text-xs text-ink-faint">{hint}</p>
          </div>
        ))}
      </dl>

      {manage && (
        <div className="grid gap-5 lg:grid-cols-2">
          <TransferForm d={d} onDone={done} />
          <CreditForm d={d} onDone={done} />
        </div>
      )}

      <Panel title={tt('This month')}>
        <PerformanceFigures p={s.performance} />
      </Panel>

      <Panel title={tt('By month')} subtitle={tt('Bookings made in each month (Nepal time). Your share is what you received, less any given back on refunds.')} flush>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                <th className="px-4 py-2">{tt('Month')}</th>
                <th className="px-4 py-2 text-right">{tt('Bookings')}</th>
                <th className="px-4 py-2 text-right">{tt('Ticketed')}</th>
                <th className="px-4 py-2 text-right">{tt('Sales')}</th>
                <th className="px-4 py-2 text-right">{tt('Their commission')}</th>
                <th className="px-4 py-2 text-right">{tt('Your share')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.months.map((m) => (
                <tr key={m.month}>
                  <td className="px-4 py-2 font-semibold">{monthLabel(m.month)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{m.performance.bookings}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{m.performance.ticketed}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{npr(m.performance.sales)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{npr(m.performance.commission)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{npr(m.performance.parentShare)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Bookings id={id} />

      <SettingsForm d={d} manage={manage} onDone={done} />
      <Users d={d} manage={manage} onChange={load} />

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title={tt('Details')}>
          <KV
            items={[
              [tt('Registered name'), s.legalName],
              [tt('PAN/VAT'), s.panVatNumber ?? '—'],
              [tt('Email'), s.email],
              [tt('Phone'), s.phone ?? '—'],
              [tt('City'), s.city ?? '—'],
              [tt('Address'), s.address ?? '—'],
            ]}
          />
        </Panel>
        <Panel title={tt('History')}>
          <ul className="space-y-2 text-sm">
            {d.statusHistory.map((h, i) => (
              <li key={i}>
                <span className="font-semibold">{subStatusLabel(h.toStatus, h.toStatus === 'SUSPENDED' && h.by !== 'YatraHyve')}</span> · {dt(h.createdAt)} · {h.by}
                {h.reason && <span className="block text-ink-soft">{h.reason}</span>}
              </li>
            ))}
            {d.creditHistory.map((c) => (
              <li key={c.id}>
                <span className="font-semibold">{tx('Credit limit {0}', npr(c.amount))}</span> · {dt(c.createdAt)} · {c.setBy ?? '—'}
                <span className="block text-ink-soft">{c.reason}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}

function StatusAction({ d, onDone, onError }: { d: SubAgentDetail; onDone: (d: SubAgentDetail, t: string) => void; onError: (e: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const s = d.subAgent;
  const to = s.status === 'APPROVED' ? 'SUSPENDED' : s.status === 'SUSPENDED' && s.suspendedByParent ? 'APPROVED' : null;
  if (!to) return null;
  if (!open)
    return (
      <Btn variant={to === 'SUSPENDED' ? 'danger' : 'primary'} onClick={() => setOpen(true)}>
        {to === 'SUSPENDED' ? tt('Suspend') : tt('Reactivate')}
      </Btn>
    );
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2 sm:w-auto"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!reason.trim()) return onError('Give a reason');
        setBusy(true);
        try {
          onDone(await post<SubAgentDetail>(`/subagents/${s.id}/status`, { status: to, reason: reason.trim() }), to === 'SUSPENDED' ? `${s.name} is suspended. Its users were signed out.` : `${s.name} is active again.`);
          setOpen(false);
          setReason('');
        } catch (e2) {
          onError(message(e2));
        }
        setBusy(false);
      }}
    >
      <Field label={to === 'SUSPENDED' ? tt('Why suspend it?') : tt('Why reactivate it?')} required className="min-w-[14rem] flex-1">
        {(p) => <Input {...p} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}
      </Field>
      <Btn type="submit" variant={to === 'SUSPENDED' ? 'danger' : 'primary'} loading={busy} className="h-11">
        {to === 'SUSPENDED' ? tt('Suspend') : tt('Reactivate')}
      </Btn>
      <Btn type="button" variant="secondary" className="h-11" onClick={() => setOpen(false)}>
        {tt('Cancel')}
      </Btn>
    </form>
  );
}

function TransferForm({ d, onDone }: { d: SubAgentDetail; onDone: (d: SubAgentDetail, t: string) => void }) {
  const [direction, setDirection] = useState<'ALLOCATE' | 'RECLAIM'>('ALLOCATE');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(idempotencyKey);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = d.subAgent;
  const max = direction === 'ALLOCATE' ? d.parentAvailable : Math.max(0, s.wallet.balance);
  const n = Math.round(Number(amount) * 100) / 100;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!(n > 0)) return setErr('Enter an amount');
    if (n > max) return setErr(direction === 'ALLOCATE' ? `You have ${npr(max)} available` : `${s.name} holds ${npr(max)}`);
    setBusy(true);
    setErr(null);
    try {
      const r = await postOnce<SubAgentDetail & { journalReference: string }>(`/subagents/${s.id}/transfers`, { direction, amount: n, note: note.trim() || null }, key);
      onDone(r, `${npr(n)} ${direction === 'ALLOCATE' ? `moved to ${s.name}` : `taken back from ${s.name}`} (${r.journalReference}).`);
      setAmount('');
      setNote('');
      setKey(idempotencyKey());
    } catch (e2) {
      setErr(message(e2));
    }
    setBusy(false);
  };

  return (
    <Panel title={tt('Move funds')} subtitle={tt('A transfer between your wallet and theirs, recorded on both statements.')}>
      <form className="space-y-3" onSubmit={submit} noValidate>
        <fieldset>
          <legend className="sr-only">{tt('Direction')}</legend>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['ALLOCATE', tt('Give funds'), tt('You have {0}', npr(d.parentAvailable))],
                ['RECLAIM', tt('Take back'), tt('They hold {0}', npr(Math.max(0, s.wallet.balance)))],
              ] as const
            ).map(([v, title, detail]) => (
              <label key={v} className={cx('flex cursor-pointer items-start gap-2 rounded-xl border p-3', direction === v ? 'border-brand-500 bg-brand-50' : 'border-line bg-white')}>
                <input type="radio" name="direction" className="mt-1" aria-label={title} checked={direction === v} onChange={() => setDirection(v)} disabled={v === 'ALLOCATE' && s.status !== 'APPROVED'} />
                <span>
                  <span className="block text-sm font-semibold text-ink">{title}</span>
                  <span className="block text-xs text-ink-soft">{detail}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tt('Amount (NPR)')} required>
            {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />}
          </Field>
          <Field label={tt('Note')}>{(p) => <Input {...p} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />}</Field>
        </div>
        <ErrorNote msg={err} />
        <Btn type="submit" loading={busy}>
          {direction === 'ALLOCATE' ? tt('Give funds') : tt('Take back')}
        </Btn>
      </form>
    </Panel>
  );
}

function CreditForm({ d, onDone }: { d: SubAgentDetail; onDone: (d: SubAgentDetail, t: string) => void }) {
  const [amount, setAmount] = useState(String(d.subAgent.wallet.creditLimit));
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = Math.round(Number(amount || 0) * 100) / 100;
  return (
    <Panel title={tt('Credit limit')} subtitle={tt('What it may spend beyond its balance. Its use also uses your own credit.')}>
      {d.parentCreditLimit <= 0 ? (
        <p className="text-sm text-ink-soft">{tt('Your agency has no credit limit, so it can’t pass credit on. Ask YatraHyve about credit terms.')}</p>
      ) : (
        <form
          className="space-y-3"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            if (!(n >= 0) || n > d.parentCreditLimit) return setErr(`Between 0 and your own limit, ${npr(d.parentCreditLimit)}`);
            if (!reason.trim()) return setErr('Give a reason');
            setBusy(true);
            setErr(null);
            try {
              onDone(await put<SubAgentDetail>(`/subagents/${d.subAgent.id}/credit-limit`, { amount: n, reason: reason.trim() }), `Credit limit set to ${npr(n)}.`);
              setReason('');
            } catch (e2) {
              setErr(message(e2));
            }
            setBusy(false);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tt('New limit (NPR)')} required hint={tt('Up to {0}', npr(d.parentCreditLimit))}>
              {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />}
            </Field>
            <Field label={tt('Reason')} required>
              {(p) => <Input {...p} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          </div>
          <ErrorNote msg={err} />
          <Btn type="submit" loading={busy}>
            {tt('Set limit')}
          </Btn>
        </form>
      )}
    </Panel>
  );
}

function SettingsForm({ d, manage, onDone }: { d: SubAgentDetail; manage: boolean; onDone: (d: SubAgentDetail, t: string) => void }) {
  const [allowed, setAllowed] = useState<SubAgentPermission[]>(d.settings.allowedPermissions);
  const [share, setShare] = useState(String(d.settings.commissionSharePercent));
  const [templateId, setTemplateId] = useState(d.settings.templateId ?? '');
  const [templates, setTemplates] = useState<SubAgentTemplateView[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    get<{ templates: SubAgentTemplateView[] }>('/subagent-templates').then((r) => setTemplates(r.templates), () => setTemplates([]));
  }, []);
  const pct = Number(share || 0);
  const template = templates.find((t) => t.id === templateId);
  const shown = template ? template.allowedPermissions.filter((p) => d.grantable.includes(p)) : allowed;
  const toggle = (p: SubAgentPermission) => setAllowed((a) => (a.includes(p) ? a.filter((x) => x !== p) : [...a, p]));
  const roleLimits = Object.entries((template ? template.rolePermissions : d.settings.rolePermissions) ?? {}) as [SubAgentUserRole, SubAgentPermission[]][];
  return (
    <Panel title={tt('What it may do')} subtitle={tt('Its users get their role’s permissions, limited to these. You can only allow what your agency can do.')}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!(pct >= 0 && pct <= 100)) return setErr('Your share is between 0 and 100 %');
          setBusy(true);
          setErr(null);
          try {
            // Choosing permissions by hand stops following a template.
            const body = templateId ? { templateId, commissionSharePercent: pct } : { allowedPermissions: allowed, commissionSharePercent: pct };
            onDone(await put<SubAgentDetail>(`/subagents/${d.subAgent.id}/settings`, body), 'Saved. It applies to its users straight away.');
          } catch (e2) {
            setErr(message(e2));
          }
          setBusy(false);
        }}
      >
        <Field label={tt('Permission template')} hint={<Link to="/branch" className="text-brand-700 hover:underline">{tt('Manage templates')}</Link>}>
          {(p) => (
            <Select {...p} className="sm:max-w-sm" disabled={!manage} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">{tt('None: choose permissions here')}</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">{tt('Allowed')}</legend>
          {template && <p className="mt-1 text-xs text-ink-soft">{tt('From the template “{0}”. It changes when you change the template.', template.name)}</p>}
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {d.grantable.map((p) => (
              <label key={p} className="flex min-h-6 items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 shrink-0" checked={shown.includes(p)} disabled={!manage || !!template} onChange={() => toggle(p)} />
                {SUBAGENT_PERMISSION_LABELS[p]}
              </label>
            ))}
          </div>
          {roleLimits.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-ink-soft">
              {roleLimits.map(([role, ps]) => (
                <li key={role}>{tt('{0} keeps: {1}', ROLE_LABELS[role], ps.map((x) => SUBAGENT_PERMISSION_LABELS[x]).join(', ') || tt('only signing in'))}</li>
              ))}
            </ul>
          )}
        </fieldset>
        <Field label={tt('Your share of its commission (%)')} hint={tt('Applies to tickets issued from now on')}>
          {(p) => <Input {...p} inputMode="decimal" className="sm:max-w-[10rem]" disabled={!manage} value={share} onChange={(e) => setShare(e.target.value.replace(/[^\d.]/g, ''))} />}
        </Field>
        <ErrorNote msg={err} />
        {manage && (
          <Btn type="submit" loading={busy}>
            {tt('Save')}
          </Btn>
        )}
      </form>
    </Panel>
  );
}

function Users({ d, manage, onChange }: { d: SubAgentDetail; manage: boolean; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ fullName: '', email: '', role: 'AGENCY_BOOKER' as SubAgentUserRole });
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const id = d.subAgent.id;

  return (
    <Panel
      title={tt('Users')}
      actions={
        manage &&
        !adding && (
          <Btn size="sm" variant="secondary" onClick={() => setAdding(true)}>
            {tt('Add user')}
          </Btn>
        )
      }
    >
      <div className="space-y-3">
        {created && <TemporaryPassword email={created.email} password={created.password} onClose={() => setCreated(null)} />}
        {adding && (
          <form
            className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-[1fr_1fr_12rem_auto] sm:items-end"
            noValidate
            onSubmit={async (e) => {
              e.preventDefault();
              if (f.fullName.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return setErr('Enter their name and email');
              setBusy('add');
              setErr(null);
              try {
                const r = await post<{ user: { email: string }; temporaryPassword: string }>(`/subagents/${id}/users`, { fullName: f.fullName.trim(), email: f.email.trim(), role: f.role });
                setCreated({ email: r.user.email, password: r.temporaryPassword });
                setAdding(false);
                setF({ fullName: '', email: '', role: 'AGENCY_BOOKER' });
                onChange();
              } catch (e2) {
                setErr(message(e2));
              }
              setBusy(null);
            }}
          >
            <Field label={tt('Full name')} required>
              {(p) => <Input {...p} value={f.fullName} maxLength={120} onChange={(e) => setF({ ...f, fullName: e.target.value })} />}
            </Field>
            <Field label={tt('Email')} required>
              {(p) => <Input {...p} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}
            </Field>
            <Field label={tt('Role')} required>
              {(p) => (
                <Select {...p} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as SubAgentUserRole })}>
                  {Object.entries(ROLE_LABELS).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="flex gap-2">
              <Btn type="submit" loading={busy === 'add'} className="h-11">
                {tt('Add')}
              </Btn>
              <Btn type="button" variant="secondary" className="h-11" onClick={() => setAdding(false)}>
                {tt('Cancel')}
              </Btn>
            </div>
          </form>
        )}
        <ErrorNote msg={err} />
        <ul className="divide-y divide-line">
          {d.users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="min-w-0">
                <span className="block font-semibold text-ink">
                  {u.fullName} {!u.isActive && <Tag tone="neutral">{tt('Disabled')}</Tag>}
                </span>
                <span className="block text-xs text-ink-soft">
                  {u.email} · {u.roles.map((r) => r.name).join(', ') || tt('No role')} · {u.lastLoginAt ? tt('Last signed in {0}', dt(u.lastLoginAt)) : tt('Not signed in yet')}
                </span>
              </span>
              {manage && (
                <Btn
                  size="sm"
                  variant={u.isActive ? 'ghost' : 'secondary'}
                  loading={busy === u.id}
                  onClick={async () => {
                    setBusy(u.id);
                    setErr(null);
                    try {
                      await post(`/subagents/${id}/users/${u.id}/${u.isActive ? 'disable' : 'enable'}`);
                      onChange();
                    } catch (e2) {
                      setErr(message(e2));
                    }
                    setBusy(null);
                  }}
                >
                  {u.isActive ? tt('Disable') : tt('Enable')}
                </Btn>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

function Bookings({ id }: { id: string }) {
  const [data, setData] = useState<{ items: B2bBookingListItem[]; total: number; page: number; pageSize: number } | null>(null);
  const [page, setPage] = useState(1);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get(`/subagents/${id}/bookings?page=${page}`)
      .then(setData)
      .catch((e) => setErr(message(e)));
  }, [id, page]);
  const from = new Date(Date.now() + 5.75 * 3600_000 - 30 * 86_400_000).toISOString().slice(0, 10);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <Panel
      title={tt('Bookings')}
      subtitle={tt('Everything it has booked. Only the sub-agent can change its bookings.')}
      actions={
        <a href={fileUrl(`/subagents/${id}/statement?format=csv&from=${from}&to=${nepalToday()}`)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-2.5 text-xs font-semibold text-ink hover:bg-mist">
          <Download className="h-3.5 w-3.5" aria-hidden /> {tt('Statement, last 30 days (CSV)')}
        </a>
      }
      flush
    >
      <ErrorNote msg={err} />
      {!data ? (
        <Loading rows={3} />
      ) : data.items.length === 0 ? (
        <p className="px-4 py-6 text-sm text-ink-soft">{tt('No bookings yet.')}</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {data.items.map((b) => (
              <li key={b.reference} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] sm:items-center">
                <span className="min-w-0">
                  <span className="font-mono font-bold">{b.reference}</span> <span className="text-ink-soft">{b.route}</span>
                  <span className="block truncate text-xs text-ink-soft">
                    {tx('{0} · booked {1}{2}', b.leadPassenger ?? '—', dt(b.createdAt), b.bookedBy.name ? tt(' by {0}', b.bookedBy.name) : '')}
                  </span>
                </span>
                <span>
                  <Tag tone={b.stage === 'ticketed' ? 'success' : b.stage === 'attention' ? 'danger' : b.stage === 'closed' ? 'neutral' : 'info'}>{tt(b.statusLabel)}</Tag>
                  <span className="ml-1 text-xs text-ink-faint">{B2B_STAGE_LABELS[b.stage]}</span>
                </span>
                <span className="text-right tabular-nums">
                  <span className="block font-semibold">{npr(b.money.total)}</span>
                  <span className="block text-xs text-ink-soft">{tx('commission {0}', npr(b.money.commission))}</span>
                </span>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex items-center justify-between border-t border-line px-4 py-2 text-sm">
              <Btn size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {tt('Previous')}
              </Btn>
              <span>
                {tx('Page {0} of {1}', page, pages)}
              </span>
              <Btn size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                {tt('Next')}
              </Btn>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
