/**
 * The trip part of a company booking (7.7): who is travelling (the company's employees), the cost centre, the
 * purpose and, when the trip may be outside the travel policy, why. The chosen employees can fill the passengers.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { AgencyCustomerDetail, CorporateSettingsView, CostCentreView, EmployeeView, TravelPolicyView } from '@yatrahyve/shared';
import { get, message } from '../../api';
import { ErrorNote, Field, Input, Note, Select, Textarea, cx } from '../../ui';
import type { CustomerChoice } from '../book/CustomerPicker';
import type { Contact } from '../book/parts';
import { tt, tx } from '../../i18n';

interface Overview {
  settings: CorporateSettingsView;
  costCentres: CostCentreView[];
  policies: TravelPolicyView[];
}

/** Employees as saved travellers, so the booking form's "Fill from a saved traveller" offers them. */
const asTravellers = (list: EmployeeView[]): AgencyCustomerDetail => ({
  customer: { id: '', fullName: '', email: null, phone: null, travellers: list.length, bookings: 0, lastBookedAt: null, createdAt: '', address: null, notes: null, createdBy: { id: null, name: null }, updatedAt: '' },
  travellers: list.map((e) => ({
    id: e.id,
    title: e.title,
    firstName: e.firstName,
    lastName: e.lastName,
    gender: e.gender,
    dateOfBirth: e.dateOfBirth,
    nationality: e.nationality,
    document: e.document ? { type: e.document.type === 'PASSPORT' ? 'PASSPORT' : 'NATIONAL_ID', last4: e.document.last4, country: e.document.country, expiry: e.document.expiry } : null,
    lastUsedAt: null,
  })) as AgencyCustomerDetail['travellers'],
});

export function TripSection({ choice, onChoice, contact, onContact }: { choice: CustomerChoice; onChoice: (c: CustomerChoice) => void; contact: Contact; onContact: (c: Contact) => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [employees, setEmployees] = useState<EmployeeView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const listId = useId();

  useEffect(() => {
    Promise.all([get<Overview>('/corporate/overview'), get<{ employees: EmployeeView[] }>('/corporate/employees?active=true')])
      .then(([o, e]) => {
        setOverview(o);
        setEmployees(e.employees);
      })
      .catch((e) => setErr(message(e)));
  }, []);

  const trip = choice.trip ?? { employeeIds: [] };
  const chosen = useMemo(() => trip.employeeIds.map((id) => employees?.find((e) => e.id === id)).filter((e): e is EmployeeView => !!e), [trip.employeeIds, employees]);
  const set = (patch: Partial<typeof trip>, list = chosen) => {
    const next = { ...trip, ...patch };
    onChoice({ ...choice, trip: next, customer: list.length ? asTravellers(list) : null, saveCustomer: false });
  };
  const toggle = (e: EmployeeView) => {
    const on = trip.employeeIds.includes(e.id);
    const ids = on ? trip.employeeIds.filter((x) => x !== e.id) : [...trip.employeeIds, e.id];
    const list = ids.map((id) => employees!.find((x) => x.id === id)!).filter(Boolean);
    set({ employeeIds: ids }, list);
    // The lead traveller's contact details fill an empty contact.
    if (!on && !trip.employeeIds.length && !contact.name) onContact({ name: e.fullName, email: e.email ?? contact.email, phone: e.phone ?? contact.phone });
  };

  if (err) return <ErrorNote msg={err} />;
  if (!overview || !employees) return <p className="text-sm text-ink-soft">{tt('Loading employees…')}</p>;
  const term = q.trim().toLowerCase();
  const matches = term ? employees.filter((e) => `${e.fullName} ${e.employeeCode ?? ''} ${e.department?.name ?? ''}`.toLowerCase().includes(term)).slice(0, 8) : [];
  const s = overview.settings;
  const lead = chosen[0];
  const activeCcs = overview.costCentres.filter((c) => c.active);
  const leadPolicy = lead?.policy ? overview.policies.find((p) => p.id === lead.policy!.id) : null;

  return (
    <div className="space-y-4 rounded-xl border border-brand-100 bg-brand-50/40 p-4">
      <div>
        <h3 className="text-sm font-bold text-ink">{tt('Trip')}</h3>
        <p className="mt-0.5 text-xs text-ink-soft">{tt('Who is travelling, and what the trip is for. The booking is checked against the travel policy when you book.')}</p>
      </div>
      {!employees.length && <Note tone="warning">{tt('There are no employees yet. Add them on the Employees page first.')}</Note>}
      <div>
        <label htmlFor={`${listId}-q`} className="mb-1.5 block text-sm font-semibold text-ink">
          {tt('Employees travelling')}
        </label>
        {chosen.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-2" aria-label={tt('Chosen employees')}>
            {chosen.map((e, i) => (
              <li key={e.id} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-sm ring-1 ring-line">
                <span className="font-semibold text-ink">{e.fullName}</span>
                {i === 0 && <span className="text-xs text-ink-faint">{tt('lead')}</span>}
                <button type="button" onClick={() => toggle(e)} className="rounded-full p-0.5 text-ink-faint hover:bg-mist hover:text-ink" aria-label={tt('Remove {0}', e.fullName)}>
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden />
          <Input id={`${listId}-q`} className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tt('Name, employee code or department')} autoComplete="off" aria-controls={matches.length ? listId : undefined} />
        </div>
        {term && (
          <ul id={listId} className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line bg-white" aria-label={tt('Matching employees')}>
            {matches.length === 0 ? (
              <li className="px-3 py-2.5 text-sm text-ink-soft">{tt('No employee matches.')}</li>
            ) : (
              matches.map((e) => {
                const on = trip.employeeIds.includes(e.id);
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => {
                        toggle(e);
                        setQ('');
                      }}
                      aria-pressed={on}
                      className={cx('flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-mist/60', on && 'bg-brand-50')}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-ink">{e.fullName}</span>
                        <span className="block truncate text-xs text-ink-faint">{[e.employeeCode, e.department?.name, e.policy?.name].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-brand-700">{on ? tt('Remove') : tt('Add')}</span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        )}
        {lead && <p className="mt-1.5 text-xs text-ink-faint">{tx('Policy: {0}. Fill each passenger from the employees with “Fill from a saved traveller”.', leadPolicy?.name ?? lead.policy?.name ?? tt('none'))}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tt('Cost centre')} required={s.requireCostCentre && !lead?.costCentre}>
          {(p) => (
            <Select {...p} value={trip.costCentreId ?? ''} onChange={(e) => set({ costCentreId: e.target.value || null })}>
              <option value="">{lead?.costCentre ? tt('The lead employee’s: {0}', `${lead.costCentre.code} · ${lead.costCentre.name}`) : tt('Choose…')}</option>
              {activeCcs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={tt('Purpose')} required={s.requirePurpose}>
          {(p) =>
            s.purposes.length ? (
              <Select {...p} value={trip.purpose ?? ''} onChange={(e) => set({ purpose: e.target.value || null })}>
                <option value="">{tt('Choose…')}</option>
                {s.purposes.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </Select>
            ) : (
              <Input {...p} maxLength={120} value={trip.purpose ?? ''} onChange={(e) => set({ purpose: e.target.value || null })} />
            )
          }
        </Field>
      </div>
      <Field label={tt('Reason, if the trip is outside the policy')} hint={tt('If it is outside the policy, the booking goes for approval and can be paid once approved. You can also give the reason later.')}>
        {(p) => <Textarea {...p} maxLength={500} rows={2} value={trip.reason ?? ''} onChange={(e) => set({ reason: e.target.value || null })} />}
      </Field>
    </div>
  );
}
