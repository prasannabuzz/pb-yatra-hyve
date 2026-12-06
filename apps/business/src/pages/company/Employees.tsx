/**
 * Employees (7.7): the company's travellers with their profile, department, cost centre, travel policy and ID or
 * passport. The document number is kept encrypted; only its last four characters show, and viewing the full number
 * is recorded.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Eye, Pencil, Plus } from 'lucide-react';
import { EMPLOYEE_DOCUMENT_TYPES, TRAVELLER_TITLES, type CorporateSettingsView, type CostCentreView, type DepartmentView, type EmployeeInput, type EmployeeView, type TravelPolicyView } from '@yatrahyve/shared';
import { ApiError, day, get, message, post, put } from '../../api';
import { useBusiness } from '../../context';
import { Btn, ErrorNote, Field, Input, Loading, Panel, Select, Tag } from '../../ui';
import { issueMap } from '../book/parts';
import { tt, tx } from '../../i18n';

interface Overview {
  settings: CorporateSettingsView;
  departments: DepartmentView[];
  costCentres: CostCentreView[];
  policies: TravelPolicyView[];
}
const DOC_LABEL: Record<(typeof EMPLOYEE_DOCUMENT_TYPES)[number], string> = { PASSPORT: tt('Passport'), CITIZENSHIP: tt('Citizenship certificate'), NATIONAL_ID: tt('National ID') };
const blank: EmployeeInput = { title: 'Mr', firstName: '', lastName: '', gender: 'MALE', nationality: 'NP', employeeCode: '', email: '', phone: '', dateOfBirth: '', departmentId: null, costCentreId: null, policyId: null, documentType: null, documentNumber: '', documentCountry: 'NP', documentExpiry: '', active: true };

function EmployeeForm({ overview, editing, onSaved, onCancel }: { overview: Overview; editing: EmployeeView | null; onSaved: (e: EmployeeView) => void; onCancel: () => void }) {
  const [f, setF] = useState<EmployeeInput>(() =>
    editing
      ? {
          employeeCode: editing.employeeCode ?? '',
          title: editing.title,
          firstName: editing.firstName,
          lastName: editing.lastName,
          gender: editing.gender,
          dateOfBirth: editing.dateOfBirth ?? '',
          nationality: editing.nationality,
          email: editing.email ?? '',
          phone: editing.phone ?? '',
          departmentId: editing.department?.id ?? null,
          costCentreId: editing.costCentre?.id ?? null,
          policyId: editing.policy?.own ? editing.policy.id : null,
          documentType: editing.document?.type ?? null,
          documentNumber: '',
          documentCountry: editing.document?.country ?? 'NP',
          documentExpiry: editing.document?.expiry ?? '',
          active: editing.active,
        }
      : blank,
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const set = (p: Partial<EmployeeInput>) => setF({ ...f, ...p });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setIssues({});
    try {
      const body = { ...f, documentNumber: f.documentNumber || null, documentCountry: f.documentType ? f.documentCountry : null };
      const r = editing ? await put<{ employee: EmployeeView }>(`/corporate/employees/${editing.id}`, body) : await post<{ employee: EmployeeView }>('/corporate/employees', body);
      onSaved(r.employee);
    } catch (x) {
      if (x instanceof ApiError && x.code === 'VALIDATION_ERROR') setIssues(issueMap(x.details));
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };
  const def = overview.policies.find((p) => p.isDefault);
  return (
    <form onSubmit={submit} className="space-y-4 p-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-6">
        <Field label={tt('Title')} required className="sm:col-span-1" error={issues.title}>
          {(p) => (
            <Select {...p} value={f.title} onChange={(e) => set({ title: e.target.value })}>
              {TRAVELLER_TITLES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={tt('First name')} required className="sm:col-span-2" error={issues.firstName}>
          {(p) => <Input {...p} maxLength={40} value={f.firstName} onChange={(e) => set({ firstName: e.target.value })} />}
        </Field>
        <Field label={tt('Last name')} required className="sm:col-span-2" error={issues.lastName}>
          {(p) => <Input {...p} maxLength={40} value={f.lastName} onChange={(e) => set({ lastName: e.target.value })} />}
        </Field>
        <Field label={tt('Gender')} required className="sm:col-span-1">
          {(p) => (
            <Select {...p} value={f.gender} onChange={(e) => set({ gender: e.target.value as 'MALE' | 'FEMALE' })}>
              <option value="MALE">{tt('Male')}</option>
              <option value="FEMALE">{tt('Female')}</option>
            </Select>
          )}
        </Field>
        <Field label={tt('Employee code')} className="sm:col-span-2" error={issues.employeeCode}>
          {(p) => <Input {...p} maxLength={30} value={f.employeeCode ?? ''} onChange={(e) => set({ employeeCode: e.target.value })} />}
        </Field>
        <Field label={tt('Date of birth')} className="sm:col-span-2" error={issues.dateOfBirth}>
          {(p) => <Input {...p} type="date" value={f.dateOfBirth ?? ''} onChange={(e) => set({ dateOfBirth: e.target.value })} />}
        </Field>
        <Field label={tt('Nationality')} required className="sm:col-span-2" hint={tt('Two-letter country code, e.g. NP')} error={issues.nationality}>
          {(p) => <Input {...p} maxLength={2} value={f.nationality} onChange={(e) => set({ nationality: e.target.value.toUpperCase() })} />}
        </Field>
        <Field label={tt('Email')} className="sm:col-span-3" error={issues.email}>
          {(p) => <Input {...p} type="email" value={f.email ?? ''} onChange={(e) => set({ email: e.target.value })} />}
        </Field>
        <Field label={tt('Phone')} className="sm:col-span-3" error={issues.phone}>
          {(p) => <Input {...p} type="tel" value={f.phone ?? ''} onChange={(e) => set({ phone: e.target.value })} />}
        </Field>
        <Field label={tt('Department')} className="sm:col-span-2">
          {(p) => (
            <Select {...p} value={f.departmentId ?? ''} onChange={(e) => set({ departmentId: e.target.value || null })}>
              <option value="">{tt('None')}</option>
              {overview.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={tt('Cost centre')} className="sm:col-span-2">
          {(p) => (
            <Select {...p} value={f.costCentreId ?? ''} onChange={(e) => set({ costCentreId: e.target.value || null })}>
              <option value="">{tt('None')}</option>
              {overview.costCentres
                .filter((c) => c.active || c.id === f.costCentreId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Field label={tt('Travel policy')} className="sm:col-span-2">
          {(p) => (
            <Select {...p} value={f.policyId ?? ''} onChange={(e) => set({ policyId: e.target.value || null })}>
              <option value="">{def ? tt('Company default ({0})', def.name) : tt('Company default')}</option>
              {overview.policies.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <fieldset className="grid gap-4 border-t border-line pt-4 sm:grid-cols-6">
        <legend className="mb-2 text-sm font-bold text-ink sm:col-span-6">{tt('ID or passport')}</legend>
        <Field label={tt('Document')} className="sm:col-span-2">
          {(p) => (
            <Select {...p} value={f.documentType ?? ''} onChange={(e) => set({ documentType: (e.target.value || null) as EmployeeInput['documentType'] })}>
              <option value="">{tt('None')}</option>
              {EMPLOYEE_DOCUMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {DOC_LABEL[t]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {f.documentType && (
          <>
            <Field label={tt('Number')} required={!editing?.document} className="sm:col-span-2" hint={editing?.document ? tx('Saved: ending {0}. Leave empty to keep it.', editing.document.last4) : tt('Stored encrypted.')} error={issues.documentNumber}>
              {(p) => <Input {...p} autoComplete="off" value={f.documentNumber ?? ''} onChange={(e) => set({ documentNumber: e.target.value })} />}
            </Field>
            <Field label={tt('Issued by')} className="sm:col-span-1">
              {(p) => <Input {...p} maxLength={2} value={f.documentCountry ?? ''} onChange={(e) => set({ documentCountry: e.target.value.toUpperCase() })} />}
            </Field>
            <Field label={tt('Expires')} className="sm:col-span-1">
              {(p) => <Input {...p} type="date" value={f.documentExpiry ?? ''} onChange={(e) => set({ documentExpiry: e.target.value })} />}
            </Field>
          </>
        )}
      </fieldset>
      {editing && (
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-brand-700" checked={f.active !== false} onChange={(e) => set({ active: e.target.checked })} />
          {tt('Active (can be chosen for new bookings)')}
        </label>
      )}
      <ErrorNote msg={err} />
      <div className="flex gap-2">
        <Btn type="submit" loading={busy}>
          {editing ? tt('Save employee') : tt('Add employee')}
        </Btn>
        <Btn type="button" variant="secondary" onClick={onCancel}>
          {tt('Cancel')}
        </Btn>
      </div>
    </form>
  );
}

export function EmployeesPage() {
  const { can } = useBusiness();
  const manage = can('b2b.corporate.manage');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [list, setList] = useState<EmployeeView[] | null>(null);
  const [q, setQ] = useState('');
  const [dep, setDep] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<EmployeeView | 'new' | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    get<Overview>('/corporate/overview')
      .then(setOverview)
      .catch((e) => setErr(message(e)));
  }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams();
      if (q.trim()) p.set('q', q.trim());
      if (dep) p.set('department', dep);
      if (!showInactive) p.set('active', 'true');
      get<{ employees: EmployeeView[] }>(`/corporate/employees?${p}`)
        .then((r) => setList(r.employees))
        .catch((e) => setErr(message(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [q, dep, showInactive]);

  const reveal = async (e: EmployeeView) => {
    try {
      const r = await post<{ document: { number: string } }>(`/corporate/employees/${e.id}/document`);
      setShown({ ...shown, [e.id]: r.document.number });
    } catch (x) {
      setErr(message(x));
    }
  };
  const saved = (e: EmployeeView) => {
    setList((l) => (l ? (l.some((x) => x.id === e.id) ? l.map((x) => (x.id === e.id ? e : x)) : [e, ...l]) : l));
    setEditing(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{tt('Employees')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('Your travellers. Choose them when booking; their travel policy decides what needs approval.')}</p>
        </div>
        {manage && !editing && overview && (
          <Btn onClick={() => setEditing('new')}>
            <Plus className="h-4 w-4" aria-hidden /> {tt('Add employee')}
          </Btn>
        )}
      </div>
      <ErrorNote msg={err} />
      {editing && overview && (
        <Panel title={editing === 'new' ? tt('New employee') : tx('Edit {0}', editing.fullName)}>
          <EmployeeForm overview={overview} editing={editing === 'new' ? null : editing} onSaved={saved} onCancel={() => setEditing(null)} />
        </Panel>
      )}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-4">
        <Field filter label={tt('Search')} className="w-72">
          {(p) => <Input {...p} type="search" value={q} placeholder={tt('Name, code or email')} onChange={(e) => setQ(e.target.value)} />}
        </Field>
        <Field filter label={tt('Department')} className="w-56">
          {(p) => (
            <Select {...p} value={dep} onChange={(e) => setDep(e.target.value)}>
              <option value="">{tt('All departments')}</option>
              {overview?.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <label className="flex h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          {tt('Show inactive')}
        </label>
      </div>
      <Panel flush>
        {!list ? (
          <Loading />
        ) : list.length === 0 ? (
          <p className="p-4 text-sm text-ink-soft">{tt('No employees match.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-mist/60 text-left text-xs font-bold uppercase tracking-wider text-ink-faint">
                <tr>
                  <th className="px-4 py-2.5">{tt('Employee')}</th>
                  <th className="px-4 py-2.5">{tt('Department')}</th>
                  <th className="px-4 py-2.5">{tt('Cost centre')}</th>
                  <th className="px-4 py-2.5">{tt('Policy')}</th>
                  <th className="px-4 py-2.5">{tt('Document')}</th>
                  <th className="px-4 py-2.5">{tt('Last trip booked')}</th>
                  {manage && <th className="px-4 py-2.5" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((e) => (
                  <tr key={e.id} className={e.active ? '' : 'opacity-60'}>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-ink">{e.fullName}</span> {!e.active && <Tag>{tt('Inactive')}</Tag>}
                      <span className="block text-xs text-ink-faint">{[e.employeeCode, e.email].filter(Boolean).join(' · ')}</span>
                    </td>
                    <td className="px-4 py-2.5">{e.department?.name ?? '—'}</td>
                    <td className="px-4 py-2.5">{e.costCentre ? `${e.costCentre.code}` : '—'}</td>
                    <td className="px-4 py-2.5">
                      {e.policy ? (
                        <>
                          {e.policy.name} {!e.policy.own && <span className="text-xs text-ink-faint">{tt('(default)')}</span>}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {e.document ? (
                        <span className="inline-flex items-center gap-1.5">
                          {DOC_LABEL[e.document.type]} <span className="font-mono">{shown[e.id] ?? `•••• ${e.document.last4}`}</span>
                          {manage && !shown[e.id] && (
                            <button type="button" className="text-brand-700 hover:underline" onClick={() => void reveal(e)} aria-label={tt('Show the full number for {0}', e.fullName)}>
                              <Eye className="h-4 w-4" aria-hidden />
                            </button>
                          )}
                          {e.document.expiry && <span className="text-xs text-ink-faint">{tx('exp. {0}', day(e.document.expiry))}</span>}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-ink-soft">{e.lastTravelledAt ? day(e.lastTravelledAt.slice(0, 10)) : '—'}</td>
                    {manage && (
                      <td className="px-4 py-2.5 text-right">
                        <Btn size="sm" variant="ghost" onClick={() => setEditing(e)} aria-label={tt('Edit {0}', e.fullName)}>
                          <Pencil className="h-4 w-4" aria-hidden />
                        </Btn>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
