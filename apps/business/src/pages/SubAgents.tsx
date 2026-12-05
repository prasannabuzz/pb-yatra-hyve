/**
 * Sub-agents (5.6): the agency's sub-agents with their wallets and this month's figures, and creating a new one with
 * its first user. The temporary password for that user is shown once, to pass on.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Copy, Network, Plus } from 'lucide-react';
import { AGENCY_STATUS_LABELS, type AgencyStatus, type SubAgentList, type SubAgentPerformance } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { day, get, message, post } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, Field, Input, Loading, Note, Panel, Tag } from '../ui';

export const SUB_STATUS_TONE: Record<AgencyStatus, 'neutral' | 'success' | 'warning' | 'danger' | 'info'> = {
  PENDING: 'info',
  UNDER_REVIEW: 'info',
  APPROVED: 'success',
  REJECTED: 'danger',
  SUSPENDED: 'warning',
  INACTIVE: 'neutral',
};
export const subStatusLabel = (s: AgencyStatus, byParent = false) => (s === 'APPROVED' ? 'Active' : s === 'SUSPENDED' ? (byParent ? 'Suspended by you' : 'Suspended by YatraHyve') : AGENCY_STATUS_LABELS[s]);

export function PerformanceFigures({ p }: { p: SubAgentPerformance }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {(
        [
          ['Bookings', String(p.bookings)],
          ['Ticketed', String(p.ticketed)],
          ['Sales', npr(p.sales)],
          ['Their commission', npr(p.commission)],
          ['Your share', npr(p.parentShare)],
        ] as const
      ).map(([k, v]) => (
        <div key={k} className="rounded-xl border border-line bg-white p-3">
          <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{k}</dt>
          <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A temporary password, shown once. */
export function TemporaryPassword({ email, password, onClose, title }: { email: string; password: string; onClose: () => void; title?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Note tone="success" title={title ?? `Account created for ${email}`}>
      <p>Give them this temporary password. It won’t be shown again; they can change it with “Forgot password” after signing in.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="rounded-md bg-white px-2 py-1 font-mono text-sm font-bold text-ink ring-1 ring-line" aria-label="Temporary password">
          {password}
        </code>
        <Btn
          size="sm"
          variant="secondary"
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(password).then(() => setCopied(true));
          }}
        >
          <Copy className="h-3.5 w-3.5" aria-hidden /> {copied ? 'Copied' : 'Copy'}
        </Btn>
        <Btn size="sm" variant="ghost" type="button" onClick={onClose}>
          Done
        </Btn>
      </div>
    </Note>
  );
}

export function SubAgentsPage() {
  const { can } = useBusiness();
  const manage = can('b2b.subagent.manage');
  const [v, setV] = useState<SubAgentList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ id: string; name: string; email: string; password: string } | null>(null);

  const load = () =>
    get<SubAgentList>('/subagents')
      .then(setV)
      .catch((e) => setErr(message(e)));
  useEffect(() => {
    void load();
  }, []);

  if (!v) return err ? <ErrorNote msg={err} /> : <Loading />;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">Sub-agents</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-soft">Agencies that sell under you. You decide what they can do, move funds to their wallets, set their credit within your own and take a share of their commission.</p>
        </div>
        {manage && v.canCreate && !creating && (
          <Btn onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New sub-agent
          </Btn>
        )}
      </div>
      <ErrorNote msg={err} />
      {created && (
        <div className="space-y-2">
          <TemporaryPassword email={created.email} password={created.password} onClose={() => setCreated(null)} />
          <p className="text-sm">
            <Link to={`/subagents/${created.id}`} className="font-semibold text-brand-700 hover:underline">
              Open {created.name}
            </Link>{' '}
            to give it funds or credit.
          </p>
        </div>
      )}
      {creating && (
        <CreateForm
          onClose={() => setCreating(false)}
          onCreated={(c) => {
            setCreating(false);
            setCreated(c);
            void load();
          }}
        />
      )}

      <section aria-label="This month">
        <h2 className="mb-2 text-sm font-bold text-ink">
          All sub-agents, {day(v.from)} – {day(v.to)}
        </h2>
        <PerformanceFigures p={v.totals} />
      </section>

      <Panel title="Your sub-agents" flush>
        {v.subAgents.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <Network className="h-8 w-8 text-ink-faint" aria-hidden />
            <p className="text-sm text-ink-soft">{v.canCreate ? 'No sub-agents yet.' : 'Your agency can’t have sub-agents.'}</p>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {v.subAgents.map((s) => (
              <li key={s.id}>
                <Link to={`/subagents/${s.id}`} className="grid gap-2 px-4 py-3 hover:bg-mist sm:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] sm:items-center">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">{s.name}</span>
                    <span className="block text-xs text-ink-soft">
                      <span className="font-mono">{s.code}</span>
                      {s.city ? ` · ${s.city}` : ''} · {s.users} user{s.users === 1 ? '' : 's'}
                    </span>
                    <span className="mt-1 inline-block">
                      <Tag tone={SUB_STATUS_TONE[s.status]}>{subStatusLabel(s.status, s.suspendedByParent)}</Tag>
                    </span>
                  </span>
                  <span className="text-sm">
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-ink-faint">Balance</span>
                    <span className="font-semibold tabular-nums">{npr(s.wallet.balance)}</span>
                    {s.wallet.outstanding > 0 && <span className="block text-xs text-marigold-700">{npr(s.wallet.outstanding)} on credit</span>}
                  </span>
                  <span className="text-sm">
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-ink-faint">This month</span>
                    <span className="tabular-nums">
                      {s.performance.bookings} booking{s.performance.bookings === 1 ? '' : 's'} · {npr(s.performance.sales)}
                    </span>
                  </span>
                  <span className="text-sm">
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-ink-faint">Your share ({s.commissionSharePercent}%)</span>
                    <span className="font-semibold tabular-nums">{npr(s.performance.parentShare)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function CreateForm({ onClose, onCreated }: { onClose: () => void; onCreated: (c: { id: string; name: string; email: string; password: string }) => void }) {
  const [f, setF] = useState({ legalName: '', tradeName: '', panVatNumber: '', email: '', phone: '', city: '', address: '', userName: '', userEmail: '', share: '0' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad: Record<string, string> = {};
    if (f.legalName.trim().length < 2) bad.legalName = 'Enter the registered name';
    if (!email.test(f.email.trim())) bad.email = 'Enter the agency’s email';
    if (f.panVatNumber && !/^\d{9}$/.test(f.panVatNumber.trim())) bad.panVatNumber = 'PAN/VAT is 9 digits';
    if (f.userName.trim().length < 2) bad.userName = 'Enter their name';
    if (!email.test(f.userEmail.trim())) bad.userEmail = 'Enter their email';
    const share = Number(f.share || 0);
    if (!(share >= 0 && share <= 100)) bad.share = 'Between 0 and 100';
    setErrors(bad);
    if (Object.keys(bad).length) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ subAgent: { id: string; name: string }; user: { email: string }; temporaryPassword: string }>('/subagents', {
        legalName: f.legalName.trim(),
        tradeName: f.tradeName.trim() || null,
        panVatNumber: f.panVatNumber.trim() || null,
        email: f.email.trim(),
        phone: f.phone.trim() || null,
        city: f.city.trim() || null,
        address: f.address.trim() || null,
        user: { fullName: f.userName.trim(), email: f.userEmail.trim() },
        commissionSharePercent: share,
      });
      onCreated({ id: r.subAgent.id, name: r.subAgent.name, email: r.user.email, password: r.temporaryPassword });
    } catch (e2) {
      setErr(message(e2));
      setBusy(false);
    }
  };

  return (
    <Panel title="New sub-agent" actions={<Btn variant="ghost" size="sm" onClick={onClose}>Cancel</Btn>}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        <p className="text-sm text-ink-soft">It can do business straight away, under you. You can change what it may do, its credit and your share at any time.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Registered name" required error={errors.legalName}>
            {(p) => <Input {...p} value={f.legalName} maxLength={200} onChange={set('legalName')} />}
          </Field>
          <Field label="Trading name">{(p) => <Input {...p} value={f.tradeName} maxLength={200} onChange={set('tradeName')} />}</Field>
          <Field label="Agency email" required error={errors.email}>
            {(p) => <Input {...p} type="email" value={f.email} onChange={set('email')} />}
          </Field>
          <Field label="Phone">{(p) => <Input {...p} type="tel" value={f.phone} onChange={set('phone')} />}</Field>
          <Field label="PAN/VAT number" error={errors.panVatNumber}>
            {(p) => <Input {...p} inputMode="numeric" value={f.panVatNumber} maxLength={9} onChange={set('panVatNumber')} />}
          </Field>
          <Field label="City">{(p) => <Input {...p} value={f.city} maxLength={80} onChange={set('city')} />}</Field>
        </div>
        <fieldset className="space-y-3 rounded-xl border border-line p-3">
          <legend className="px-1 text-sm font-semibold text-ink">Their first user (an Agency Admin)</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" required error={errors.userName}>
              {(p) => <Input {...p} value={f.userName} maxLength={120} onChange={set('userName')} />}
            </Field>
            <Field label="Email" required error={errors.userEmail} hint="They sign in with this">
              {(p) => <Input {...p} type="email" value={f.userEmail} onChange={set('userEmail')} />}
            </Field>
          </div>
        </fieldset>
        <Field label="Your share of their commission (%)" required error={errors.share} hint="Taken from each ticket’s commission when it’s issued">
          {(p) => <Input {...p} inputMode="decimal" className="sm:max-w-[10rem]" value={f.share} onChange={(e) => setF((x) => ({ ...x, share: e.target.value.replace(/[^\d.]/g, '') }))} />}
        </Field>
        <ErrorNote msg={err} />
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" loading={busy}>
            Create sub-agent
          </Btn>
          <Btn type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
        </div>
      </form>
    </Panel>
  );
}
