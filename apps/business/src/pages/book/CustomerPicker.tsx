/**
 * Choosing the agency's customer at booking (5.3): find a saved customer (their contact fills in, and their
 * travellers can fill the passengers), or type a new one and optionally save them. Users without
 * `b2b.customer.manage` just type the contact.
 */
import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, UserRound, X } from 'lucide-react';
import type { AgencyCustomerDetail, AgencyCustomerListItem, AgencyCustomerTraveller, TripInput } from '@yatrahyve/shared';
import { TripSection } from '../company/TripSection';
import { get, message } from '../../api';
import { useBusiness } from '../../context';
import { Btn, ErrorNote, Input, Select, cx } from '../../ui';
import { ContactFields, type Contact } from './parts';

import { tt, tx } from '../../i18n';
export interface CustomerChoice {
  customer: AgencyCustomerDetail | null;
  /** No saved customer chosen: add the contact as a new one. */
  saveCustomer: boolean;
  /** Add passengers not saved yet to the customer's travellers. */
  saveTravellers: boolean;
  /** 7.7: a company's booking carries its trip (employees, cost centre, purpose, reason). */
  trip?: TripInput;
}
export const noCustomer: CustomerChoice = { customer: null, saveCustomer: false, saveTravellers: true };

/** What the booking request carries. */
export const customerFields = (c: CustomerChoice) =>
  c.trip
    ? { trip: c.trip }
    : c.customer
    ? { customerId: c.customer.customer.id, saveTravellers: c.saveTravellers }
    : c.saveCustomer
      ? { saveCustomer: true, saveTravellers: c.saveTravellers }
      : {};

/** Whole years on a date (YYYY-MM-DD), for bus passengers' age. */
export function ageOn(dob: string, on: string) {
  const [y, m, d] = dob.split('-').map(Number);
  const [Y, M, D] = on.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}

/** The customer section's heading: a company books its own employees, so it is the trip and its contact. */
export function CustomerTitle() {
  const { user } = useBusiness();
  return <>{user.agency.accountType === 'CORPORATE' ? tt('Trip and contact') : tt('Your customer')}</>;
}

export function CustomerSection({
  choice,
  onChoice,
  contact,
  onContact,
  errors,
}: {
  choice: CustomerChoice;
  onChoice: (c: CustomerChoice) => void;
  contact: Contact;
  onContact: (c: Contact) => void;
  errors: Partial<Record<keyof Contact, string>>;
}) {
  const { can, user } = useBusiness();
  const manage = can('b2b.customer.manage');
  const company = user.agency.accountType === 'CORPORATE';
  const [q, setQ] = useState('');
  const [found, setFound] = useState<AgencyCustomerListItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const listId = useId();

  useEffect(() => {
    const term = q.trim();
    if (!manage || term.length < 2) {
      setFound(null);
      return;
    }
    const t = setTimeout(() => {
      get<{ items: AgencyCustomerListItem[] }>(`/customers?q=${encodeURIComponent(term)}`)
        .then((r) => setFound(r.items.slice(0, 8)))
        .catch((e) => setErr(message(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [q, manage]);

  const choose = async (id: string) => {
    setLoading(id);
    setErr(null);
    try {
      const d = await get<AgencyCustomerDetail>(`/customers/${id}`);
      onChoice({ ...choice, customer: d, saveCustomer: false });
      onContact({ name: d.customer.fullName, email: d.customer.email ?? '', phone: d.customer.phone ?? '' });
      setQ('');
      setFound(null);
    } catch (e) {
      setErr(message(e));
    } finally {
      setLoading(null);
    }
  };

  const c = choice.customer?.customer;
  if (company)
    return (
      <div className="space-y-4">
        <TripSection choice={choice} onChoice={onChoice} onContact={onContact} contact={contact} />
        <ContactFields value={contact} onChange={onContact} errors={errors} />
      </div>
    );
  return (
    <div className="space-y-4">
      {manage &&
        (c ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2.5">
            <p className="flex min-w-0 items-center gap-2 text-sm text-ink">
              <UserRound className="h-4 w-4 shrink-0 text-brand-700" aria-hidden />
              <span className="min-w-0">
                {tx('Booking for {0}{1}', <Link to={`/customers/${c.id}`} target="_blank" className="font-semibold text-brand-800 hover:underline">{c.fullName}</Link>, <span className="text-ink-faint"> {tx('· {0} saved traveller{1}', choice.customer!.travellers.length, choice.customer!.travellers.length === 1 ? '' : 's')}</span>)}
              </span>
            </p>
            <Btn type="button" variant="ghost" size="sm" onClick={() => onChoice({ ...noCustomer })}>
              <X className="h-4 w-4" aria-hidden /> {tt('Change')}
            </Btn>
          </div>
        ) : (
          <div className="relative">
            <label htmlFor={`${listId}-q`} className="mb-1.5 block text-sm font-semibold text-ink">
              {tt('Find a saved customer')}
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden />
              <Input
                id={`${listId}-q`}
                className="pl-9"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={tt('Name, email, phone or a traveller’s name')}
                autoComplete="off"
                aria-controls={found ? listId : undefined}
                aria-expanded={!!found}
              />
            </div>
            {found && (
              <ul id={listId} className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line bg-white" aria-label={tt('Matching customers')}>
                {found.length === 0 ? (
                  <li className="px-3 py-2.5 text-sm text-ink-soft">{tt('No saved customer matches. Type their details below.')}</li>
                ) : (
                  found.map((f) => (
                    <li key={f.id}>
                      <button type="button" onClick={() => void choose(f.id)} disabled={loading === f.id} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-mist/60">
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-ink">{f.fullName}</span>
                          <span className="block truncate text-xs text-ink-faint">{[f.email, f.phone].filter(Boolean).join(' · ') || tt('No contact details')}</span>
                        </span>
                        <span className="shrink-0 text-xs text-ink-faint">
                          {tx('{0} traveller{1}', f.travellers, f.travellers === 1 ? '' : 's')}
                        </span>
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
          </div>
        ))}
      <ErrorNote msg={err} />
      <ContactFields value={contact} onChange={onContact} errors={errors} />
      {manage && (
        <div className="space-y-2 text-sm">
          {!c && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={choice.saveCustomer} onChange={(e) => onChoice({ ...choice, saveCustomer: e.target.checked })} />
              <span>
                {tx('Save as a new customer {0}', <span className="text-ink-faint">{tt('(or add to the saved customer with this email)')}</span>)}
              </span>
            </label>
          )}
          {(c || choice.saveCustomer) && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={choice.saveTravellers} onChange={(e) => onChoice({ ...choice, saveTravellers: e.target.checked })} />
              <span>{tt('Save these passengers to the customer’s travellers')}</span>
            </label>
          )}
        </div>
      )}
    </div>
  );
}

/** Fill one passenger from the chosen customer's saved travellers. */
export function TravellerFill({ travellers, onPick, className }: { travellers: AgencyCustomerTraveller[]; onPick: (t: AgencyCustomerTraveller) => void; className?: string }) {
  const id = useId();
  if (!travellers.length) return null;
  return (
    <div className={cx('flex flex-wrap items-center gap-2', className)}>
      <label htmlFor={id} className="text-xs font-semibold text-ink-soft">
        {tt('Fill from a saved traveller')}
      </label>
      <Select
        id={id}
        className="h-9 w-auto min-w-[12rem] text-sm"
        value=""
        onChange={(e) => {
          const t = travellers.find((x) => x.id === e.target.value);
          if (t) onPick(t);
        }}
      >
        <option value="">{tt('Choose…')}</option>
        {travellers.map((t) => (
          <option key={t.id} value={t.id}>
            {t.firstName} {t.lastName}
            {t.dateOfBirth ? tt(' · born {0}', t.dateOfBirth) : ''}
          </option>
        ))}
      </Select>
    </div>
  );
}
