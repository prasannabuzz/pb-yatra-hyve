/**
 * Company set-up (7.7): departments (each with an optional first-level approver), cost centres, trip purposes,
 * what a booking must name, the default travel policy, the approval chain and payment terms.
 */
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { CorporateSettingsView, CostCentreView, DepartmentView, TravelPolicyView } from '@yatrahyve/shared';
import { del, get, message, post, put } from '../../api';
import { useBusiness } from '../../context';
import { Btn, ErrorNote, Field, Input, Loading, Note, Panel, Select, Tag, Textarea } from '../../ui';
import { tt, tx } from '../../i18n';

interface Overview {
  settings: CorporateSettingsView;
  departments: DepartmentView[];
  costCentres: CostCentreView[];
  policies: TravelPolicyView[];
}
type Person = { id: string; name: string; email: string };

function Departments({ list, approvers, manage, onChange }: { list: DepartmentView[]; approvers: Person[]; manage: boolean; onChange: () => void }) {
  const [name, setName] = useState('');
  const [approver, setApprover] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    setErr(null);
    try {
      await f();
      onChange();
    } catch (x) {
      setErr(message(x));
    }
  };
  return (
    <Panel title={tt('Departments')} subtitle={tt('A department’s approver decides the first approval level for its employees’ trips.')}>
      <ul className="divide-y divide-line">
        {list.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
            <span className="min-w-[8rem] font-semibold text-ink">{d.name}</span>
            <span className="text-xs text-ink-faint">{tx('{0} employee(s)', d.employees)}</span>
            {manage ? (
              <Select className="h-9 w-56 text-sm" aria-label={tt('Approver for {0}', d.name)} value={d.approver?.id ?? ''} onChange={(e) => void run(() => put(`/corporate/departments/${d.id}`, { name: d.name, approverId: e.target.value || null }))}>
                <option value="">{tt('Company chain')}</option>
                {approvers.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            ) : (
              <span>{d.approver?.name ?? tt('Company chain')}</span>
            )}
            {manage && (
              <Btn size="sm" variant="ghost" className="ml-auto" aria-label={tt('Remove {0}', d.name)} onClick={() => void run(() => del(`/corporate/departments/${d.id}`))}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Btn>
            )}
          </li>
        ))}
        {!list.length && <li className="px-4 py-3 text-sm text-ink-soft">{tt('No departments yet.')}</li>}
      </ul>
      {manage && (
        <form
          className="flex flex-wrap items-end gap-2 border-t border-line p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await post('/corporate/departments', { name, approverId: approver || null });
              setName('');
              setApprover('');
            });
          }}
        >
          <Field label={tt('New department')} required className="w-56">
            {(p) => <Input {...p} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field label={tt('Approver')} className="w-56">
            {(p) => (
              <Select {...p} value={approver} onChange={(e) => setApprover(e.target.value)}>
                <option value="">{tt('Company chain')}</option>
                {approvers.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Btn type="submit" disabled={!name.trim()}>
            <Plus className="h-4 w-4" aria-hidden /> {tt('Add')}
          </Btn>
        </form>
      )}
      <div className="px-4 pb-3">
        <ErrorNote msg={err} />
      </div>
    </Panel>
  );
}

function CostCentres({ list, manage, onChange }: { list: CostCentreView[]; manage: boolean; onChange: () => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    setErr(null);
    try {
      await f();
      onChange();
    } catch (x) {
      setErr(message(x));
    }
  };
  return (
    <Panel title={tt('Cost centres')} subtitle={tt('Each trip is charged to one. Switched-off cost centres stay on past trips and invoices.')}>
      <ul className="divide-y divide-line">
        {list.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
            <span className="font-mono font-semibold text-ink">{c.code}</span>
            <span className="text-ink">{c.name}</span>
            {!c.active && <Tag>{tt('Off')}</Tag>}
            {manage && (
              <Btn size="sm" variant="ghost" className="ml-auto" onClick={() => void run(() => put(`/corporate/cost-centres/${c.id}`, { code: c.code, name: c.name, active: !c.active }))}>
                {c.active ? tt('Switch off') : tt('Switch on')}
              </Btn>
            )}
          </li>
        ))}
        {!list.length && <li className="px-4 py-3 text-sm text-ink-soft">{tt('No cost centres yet.')}</li>}
      </ul>
      {manage && (
        <form
          className="flex flex-wrap items-end gap-2 border-t border-line p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await post('/corporate/cost-centres', { code, name });
              setCode('');
              setName('');
            });
          }}
        >
          <Field label={tt('Code')} required className="w-32">
            {(p) => <Input {...p} maxLength={20} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />}
          </Field>
          <Field label={tt('Name')} required className="w-56">
            {(p) => <Input {...p} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Btn type="submit" disabled={!code.trim() || !name.trim()}>
            <Plus className="h-4 w-4" aria-hidden /> {tt('Add')}
          </Btn>
        </form>
      )}
      <div className="px-4 pb-3">
        <ErrorNote msg={err} />
      </div>
    </Panel>
  );
}

function Settings({ overview, approvers, manage, onSaved }: { overview: Overview; approvers: Person[]; manage: boolean; onSaved: () => void }) {
  const s = overview.settings;
  const [purposes, setPurposes] = useState(s.purposes.join('\n'));
  const [requirePurpose, setRequirePurpose] = useState(s.requirePurpose);
  const [requireCostCentre, setRequireCostCentre] = useState(s.requireCostCentre);
  const [defaultPolicyId, setDefault] = useState(s.defaultPolicyId ?? '');
  const [levels, setLevels] = useState<string[][]>(s.approvalLevels.map((l) => l.approvers.map((a) => a.id)));
  const [terms, setTerms] = useState(s.paymentTermsDays);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    setOk(false);
    try {
      await put('/corporate/settings', {
        purposes: purposes.split('\n').map((x) => x.trim()).filter(Boolean),
        requirePurpose,
        requireCostCentre,
        defaultPolicyId: defaultPolicyId || null,
        approvalLevels: levels.filter((l) => l.length),
        paymentTermsDays: terms,
      });
      setOk(true);
      onSaved();
    } catch (x) {
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (i: number, id: string) => setLevels(levels.map((l, j) => (j === i ? (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]) : l)));
  return (
    <Panel title={tt('Trips and approvals')}>
      <fieldset disabled={!manage} className="space-y-5 p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tt('Trip purposes')} hint={tt('One per line. Bookers choose from these.')}>
            {(p) => <Textarea {...p} rows={4} value={purposes} onChange={(e) => setPurposes(e.target.value)} />}
          </Field>
          <div className="space-y-3 text-sm">
            <label className="flex min-h-6 items-center gap-2">
              <input type="checkbox" className="h-4 w-4 shrink-0 accent-brand-700" checked={requirePurpose} onChange={(e) => setRequirePurpose(e.target.checked)} />
              {tt('Every booking needs a purpose')}
            </label>
            <label className="flex min-h-6 items-center gap-2">
              <input type="checkbox" className="h-4 w-4 shrink-0 accent-brand-700" checked={requireCostCentre} onChange={(e) => setRequireCostCentre(e.target.checked)} />
              {tt('Every booking needs a cost centre (the lead employee’s counts)')}
            </label>
            <Field label={tt('Default travel policy')}>
              {(p) => (
                <Select {...p} value={defaultPolicyId} onChange={(e) => setDefault(e.target.value)}>
                  <option value="">{tt('None')}</option>
                  {overview.policies.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={tt('Invoice payment terms (days)')}>
              {(p) => <Input {...p} type="number" min={0} max={90} value={terms} onChange={(e) => setTerms(Number(e.target.value))} />}
            </Field>
          </div>
        </div>
        <div>
          <h3 className="text-sm font-bold text-ink">{tt('Approval chain')}</h3>
          <p className="text-xs text-ink-faint">{tt('Out-of-policy trips go through each level in turn. Anyone ticked at a level can decide it, but never the person who booked. With no levels, anyone who can approve trips decides.')}</p>
          {!approvers.length && <Note tone="warning">{tt('Nobody can approve trips yet. Give someone the Travel Approver role on the Staff page.')}</Note>}
          <ol className="mt-3 space-y-3">
            {levels.map((l, i) => (
              <li key={i} className="rounded-lg border border-line p-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{tx('Level {0}', i + 1)}</span>
                  {manage && (
                    <Btn size="sm" variant="ghost" type="button" onClick={() => setLevels(levels.filter((_, j) => j !== i))} aria-label={tt('Remove level {0}', i + 1)}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </Btn>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-3">
                  {approvers.map((a) => (
                    <label key={a.id} className="flex min-h-6 items-center gap-2 text-sm">
                      <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={l.includes(a.id)} onChange={() => toggle(i, a.id)} />
                      {a.name}
                    </label>
                  ))}
                </div>
              </li>
            ))}
          </ol>
          {manage && levels.length < 5 && (
            <Btn type="button" size="sm" variant="secondary" className="mt-2" onClick={() => setLevels([...levels, []])}>
              <Plus className="h-4 w-4" aria-hidden /> {tt('Add a level')}
            </Btn>
          )}
        </div>
        <ErrorNote msg={err} />
        {ok && <Note tone="success">{tt('Saved.')}</Note>}
        {manage && (
          <Btn type="button" loading={busy} onClick={() => void save()}>
            {tt('Save')}
          </Btn>
        )}
      </fieldset>
    </Panel>
  );
}

export function CompanySetupPage() {
  const { can } = useBusiness();
  const manage = can('b2b.corporate.manage');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [approvers, setApprovers] = useState<Person[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const load = () =>
    Promise.all([get<Overview>('/corporate/overview'), get<{ approvers: Person[] }>('/corporate/settings')])
      .then(([o, s]) => {
        setOverview(o);
        setApprovers(s.approvers);
      })
      .catch((e) => setErr(message(e)));
  useEffect(() => {
    void load();
  }, []);
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{tt('Company set-up')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('Departments, cost centres, trip purposes and who approves trips outside the travel policy.')}</p>
      </div>
      <ErrorNote msg={err} />
      {!overview ? (
        <Loading />
      ) : (
        <>
          <Settings key={rev} overview={overview} approvers={approvers} manage={manage} onSaved={() => void load().then(() => setRev(rev + 1))} />
          <div className="grid gap-5 lg:grid-cols-2">
            <Departments list={overview.departments} approvers={approvers} manage={manage} onChange={() => void load()} />
            <CostCentres list={overview.costCentres} manage={manage} onChange={() => void load()} />
          </div>
        </>
      )}
    </div>
  );
}
