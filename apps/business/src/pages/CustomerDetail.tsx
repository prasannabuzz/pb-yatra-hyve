/** One agency customer (5.3): details, saved travellers (ID numbers masked until asked for), and their bookings. */
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Pencil, Plus, Trash2, UserRound } from 'lucide-react';
import {
  AGENCY_TRAVELLER_DOCUMENT_LABELS,
  AGENCY_TRAVELLER_DOCUMENT_TYPES,
  TRAVELLER_TITLES,
  type AgencyCustomerDetail,
  type AgencyCustomerTraveller,
  type AgencyTravellerDocumentType,
  type B2bBookingListItem,
} from '@yatrahyve/shared';
import { StatusPill, npr } from '@yatrahyve/ui';
import { ApiError, day, del, dt, get, message, nepalToday, patch, post } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, Field, Input, Loading, Note, Panel, Select, Textarea } from '../ui';
import { issueMap } from './book/parts';

import { tt, tx } from '../i18n';
type CustomerForm = { fullName: string; email: string; phone: string; address: string; notes: string };
const blankCustomer: CustomerForm = { fullName: '', email: '', phone: '', address: '', notes: '' };

function CustomerFields({ initial, onSaved, onCancel, id }: { initial: CustomerForm; id?: string; onSaved: (d: AgencyCustomerDetail) => void; onCancel?: () => void }) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setIssues({});
    try {
      onSaved(id ? await patch<AgencyCustomerDetail>(`/customers/${id}`, f) : await post<AgencyCustomerDetail>('/customers', f));
    } catch (x) {
      if (x instanceof ApiError) setIssues(issueMap(x.details));
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };
  const set = (p: Partial<CustomerForm>) => setF({ ...f, ...p });
  return (
    <form className="space-y-4" onSubmit={save} noValidate>
      <ErrorNote msg={err} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={tt('Full name')} required error={issues.fullName}>
          {(p) => <Input {...p} autoComplete="off" value={f.fullName} onChange={(e) => set({ fullName: e.target.value })} />}
        </Field>
        <Field label={tt('Email')} error={issues.email} hint={tt('Tickets for their bookings go here.')}>
          {(p) => <Input {...p} type="email" autoComplete="off" value={f.email} onChange={(e) => set({ email: e.target.value })} />}
        </Field>
        <Field label={tt('Mobile')} error={issues.phone}>
          {(p) => <Input {...p} type="tel" inputMode="tel" autoComplete="off" value={f.phone} onChange={(e) => set({ phone: e.target.value })} />}
        </Field>
      </div>
      <Field label={tt('Address')} error={issues.address}>
        {(p) => <Input {...p} autoComplete="off" value={f.address} onChange={(e) => set({ address: e.target.value })} />}
      </Field>
      <Field label={tt('Notes')} error={issues.notes} hint={tt('Only your agency sees these.')}>
        {(p) => <Textarea {...p} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Btn type="submit" loading={busy}>
          {id ? tt('Save changes') : tt('Add customer')}
        </Btn>
        {onCancel && (
          <Btn type="button" variant="ghost" onClick={onCancel}>
            {tt('Cancel')}
          </Btn>
        )}
      </div>
    </form>
  );
}

type TravellerForm = {
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  dateOfBirth: string;
  nationality: string;
  docType: AgencyTravellerDocumentType | '';
  docNumber: string;
  docCountry: string;
  docExpiry: string;
};
const blankTraveller: TravellerForm = { title: 'Mr', firstName: '', lastName: '', gender: 'MALE', dateOfBirth: '', nationality: 'NP', docType: '', docNumber: '', docCountry: '', docExpiry: '' };
const formOf = (t: AgencyCustomerTraveller): TravellerForm => ({
  title: t.title,
  firstName: t.firstName,
  lastName: t.lastName,
  gender: t.gender,
  dateOfBirth: t.dateOfBirth ?? '',
  nationality: t.nationality,
  docType: t.document?.type ?? '',
  docNumber: '',
  docCountry: t.document?.country ?? '',
  docExpiry: t.document?.expiry ?? '',
});

function TravellerEditor({ customerId, existing, onDone, onCancel }: { customerId: string; existing?: AgencyCustomerTraveller; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState<TravellerForm>(existing ? formOf(existing) : blankTraveller);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const set = (p: Partial<TravellerForm>) => setF({ ...f, ...p });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setIssues({});
    const body = {
      title: f.title,
      firstName: f.firstName,
      lastName: f.lastName,
      gender: f.gender,
      dateOfBirth: f.dateOfBirth || null,
      nationality: f.nationality,
      document: f.docType ? { type: f.docType, number: f.docNumber, country: f.docCountry, expiry: f.docExpiry } : null,
    };
    try {
      if (existing) await patch(`/customers/${customerId}/travellers/${existing.id}`, body);
      else await post(`/customers/${customerId}/travellers`, body);
      onDone();
    } catch (x) {
      if (x instanceof ApiError) setIssues(issueMap(x.details));
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };
  const hasStored = !!existing?.document?.last4 && existing.document.type === f.docType;
  return (
    <form className="space-y-4 rounded-lg border border-brand-200 bg-brand-50/40 p-4" onSubmit={save} noValidate>
      <p className="text-sm font-bold text-ink">{existing ? tt('Edit {0} {1}', existing.firstName, existing.lastName) : tt('Add a traveller')}</p>
      <ErrorNote msg={err} />
      <div className="grid gap-4 sm:grid-cols-6">
        <Field label={tt('Title')} required error={issues.title}>
          {(p) => (
            <Select {...p} value={f.title} onChange={(e) => set({ title: e.target.value })}>
              {TRAVELLER_TITLES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={tt('First name')} required className="sm:col-span-2" error={issues.firstName} hint={tt('As on their ID, in English letters')}>
          {(p) => <Input {...p} autoComplete="off" value={f.firstName} onChange={(e) => set({ firstName: e.target.value })} />}
        </Field>
        <Field label={tt('Last name')} required className="sm:col-span-2" error={issues.lastName}>
          {(p) => <Input {...p} autoComplete="off" value={f.lastName} onChange={(e) => set({ lastName: e.target.value })} />}
        </Field>
        <Field label={tt('Gender')} required error={issues.gender}>
          {(p) => (
            <Select {...p} value={f.gender} onChange={(e) => set({ gender: e.target.value as TravellerForm['gender'] })}>
              <option value="MALE">{tt('Male')}</option>
              <option value="FEMALE">{tt('Female')}</option>
            </Select>
          )}
        </Field>
        <Field label={tt('Date of birth')} className="sm:col-span-2" error={issues.dateOfBirth} hint={tt('Needed for children on flights')}>
          {(p) => <Input {...p} type="date" max={nepalToday()} value={f.dateOfBirth} onChange={(e) => set({ dateOfBirth: e.target.value })} />}
        </Field>
        <Field label={tt('Nationality')} required className="sm:col-span-2" error={issues.nationality} hint={tt('2-letter code, e.g. NP, IN')}>
          {(p) => <Input {...p} maxLength={2} value={f.nationality} onChange={(e) => set({ nationality: e.target.value.toUpperCase() })} />}
        </Field>
        <Field label={tt('ID document')} className="sm:col-span-2" error={issues['document.type']}>
          {(p) => (
            <Select {...p} value={f.docType} onChange={(e) => set({ docType: e.target.value as TravellerForm['docType'] })}>
              <option value="">{tt('None')}</option>
              {AGENCY_TRAVELLER_DOCUMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {AGENCY_TRAVELLER_DOCUMENT_LABELS[t]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {f.docType && (
          <>
            <Field label={tt('ID number')} className="sm:col-span-2" error={issues['document.number']} hint={hasStored ? tt('Leave blank to keep the number ending {0}', existing!.document!.last4) : tt('Stored encrypted')}>
              {(p) => <Input {...p} autoComplete="off" value={f.docNumber} onChange={(e) => set({ docNumber: e.target.value })} placeholder={hasStored ? tt('•••• {0}', existing!.document!.last4) : ''} />}
            </Field>
            <Field label={tt('Issued by (country)')} className="sm:col-span-2" error={issues['document.country']}>
              {(p) => <Input {...p} maxLength={2} value={f.docCountry} onChange={(e) => set({ docCountry: e.target.value.toUpperCase() })} placeholder="NP" />}
            </Field>
            <Field label={tt('Expiry date')} className="sm:col-span-2" error={issues['document.expiry']}>
              {(p) => <Input {...p} type="date" value={f.docExpiry} onChange={(e) => set({ docExpiry: e.target.value })} />}
            </Field>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Btn type="submit" size="sm" loading={busy}>
          {existing ? tt('Save traveller') : tt('Add traveller')}
        </Btn>
        <Btn type="button" size="sm" variant="ghost" onClick={onCancel}>
          {tt('Cancel')}
        </Btn>
      </div>
    </form>
  );
}

function TravellerRow({ customerId, t, onEdit, onChanged }: { customerId: string; t: AgencyCustomerTraveller; onEdit: () => void; onChanged: () => void }) {
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const reveal = async () => {
    if (shown) return setShown(null);
    setBusy(true);
    setErr(null);
    try {
      setShown((await post<{ document: { number: string } }>(`/customers/${customerId}/travellers/${t.id}/document`)).document.number);
    } catch (x) {
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await del(`/customers/${customerId}/travellers/${t.id}`);
      onChanged();
    } catch (x) {
      setErr(message(x));
      setBusy(false);
    }
  };
  const doc = t.document;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink">
            {t.title} {t.firstName} {t.lastName}
          </p>
          <p className="text-xs text-ink-soft">
            {t.gender === 'MALE' ? tt('Male') : tt('Female')} · {t.nationality}
            {t.dateOfBirth ? tt(' · born {0}', day(t.dateOfBirth)) : ''}
            {t.lastUsedAt ? tt(' · last booked {0}', dt(t.lastUsedAt)) : ''}
          </p>
          {doc && (
            <p className="mt-1 text-xs text-ink-soft">
              {AGENCY_TRAVELLER_DOCUMENT_LABELS[doc.type]}
              {doc.last4 && (
                <>
                  {' '}
                  <span className="font-mono text-ink">{shown ?? tt('•••• {0}', doc.last4)}</span>
                </>
              )}
              {doc.country ? tt(' · {0}', doc.country) : ''}
              {doc.expiry ? tt(' · expires {0}', day(doc.expiry)) : ''}
              {doc.expiry && doc.expiry < nepalToday() && <span className="ml-1 font-semibold text-rhodo-700">{tt('Expired')}</span>}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          {doc?.last4 && (
            <Btn variant="ghost" size="sm" onClick={() => void reveal()} loading={busy && !confirm} aria-label={shown ? tt('Hide the ID number') : tt('Show the full ID number of {0} {1}', t.firstName, t.lastName)}>
              {shown ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />} {shown ? tt('Hide') : tt('Show number')}
            </Btn>
          )}
          <Btn variant="ghost" size="sm" onClick={onEdit} aria-label={tt('Edit {0} {1}', t.firstName, t.lastName)}>
            <Pencil className="h-4 w-4" aria-hidden /> {tt('Edit')}
          </Btn>
          <Btn variant="ghost" size="sm" onClick={() => setConfirm(true)} aria-label={tt('Remove {0} {1}', t.firstName, t.lastName)}>
            <Trash2 className="h-4 w-4" aria-hidden /> {tt('Remove')}
          </Btn>
        </div>
      </div>
      {confirm && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-mist px-3 py-2 text-sm">
          <span>{tx('Remove {0} from this customer’s travellers?', t.firstName)}</span>
          <Btn size="sm" variant="danger" loading={busy} onClick={() => void remove()}>
            {tt('Remove')}
          </Btn>
          <Btn size="sm" variant="ghost" onClick={() => setConfirm(false)}>
            {tt('Keep')}
          </Btn>
        </div>
      )}
      {shown && <p className="mt-1 text-[11px] text-ink-faint">{tt('Each time an ID number is shown, who looked and when is recorded.')}</p>}
      <ErrorNote msg={err} />
    </li>
  );
}

function CustomerBookings({ customerId }: { customerId: string }) {
  const [items, setItems] = useState<B2bBookingListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<{ items: B2bBookingListItem[]; total: number }>(`/bookings?customer=${customerId}`)
      .then((r) => {
        setItems(r.items.slice(0, 10));
        setTotal(r.total);
      })
      .catch((e) => setErr(message(e)));
  }, [customerId]);
  return (
    <Panel
      title={tt('Bookings')}
      subtitle={items ? tt('{0} booking{1} for this customer', total, total === 1 ? '' : 's') : undefined}
      actions={
        items && total > items.length ? (
          <Link to={`/bookings?customer=${customerId}`} className="text-sm font-semibold text-brand-700 hover:underline">
            {tt('See all')}
          </Link>
        ) : undefined
      }
      flush
    >
      <ErrorNote msg={err} />
      {!items ? (
        <div className="p-4">
          <Loading rows={2} />
        </div>
      ) : items.length === 0 ? (
        <p className="p-4 text-sm text-ink-soft">{tt('No bookings yet. Choose this customer on the passengers step when you book.')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((b) => (
            <li key={b.reference}>
              <Link to={`/bookings/${b.reference}`} className="block space-y-1 px-4 py-3 hover:bg-mist/40">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-mono text-sm font-bold text-brand-800">{b.reference}</span>
                  <span className="whitespace-nowrap font-semibold tabular-nums">{npr(b.money.total)}</span>
                </span>
                <span className="block truncate text-sm text-ink">
                  {b.route} · {day(b.travelDate)}
                </span>
                <span className="block text-xs text-ink-faint">
                  {b.leadPassenger}
                  {b.passengers > 1 ? tt(' +{0}', b.passengers - 1) : ''}
                </span>
                <StatusPill status={b.status} label={tt(b.statusLabel)} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function CustomerDetailPage() {
  const { id = 'new' } = useParams();
  const nav = useNavigate();
  const { can } = useBusiness();
  const isNew = id === 'new';
  const [d, setD] = useState<AgencyCustomerDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [traveller, setTraveller] = useState<'new' | string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = () =>
    get<AgencyCustomerDetail>(`/customers/${id}`)
      .then(setD)
      .catch((e) => setErr(message(e)));
  useEffect(() => {
    setD(null);
    setErr(null);
    setEditing(false);
    setTraveller(null);
    if (!isNew) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const back = (
    <Link to="/customers" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
      <ArrowLeft className="h-4 w-4" aria-hidden /> {tt('Customers')}
    </Link>
  );

  if (isNew)
    return (
      <div className="space-y-5">
        {back}
        <h1 className="text-2xl font-extrabold text-ink">{tt('Add a customer')}</h1>
        <Panel>
          <CustomerFields initial={blankCustomer} onSaved={(saved) => nav(`/customers/${saved.customer.id}`, { replace: true })} />
        </Panel>
      </div>
    );

  if (err && !d)
    return (
      <div className="space-y-5">
        {back}
        <ErrorNote msg={err} />
      </div>
    );
  if (!d)
    return (
      <div className="space-y-5">
        {back}
        <Loading rows={4} />
      </div>
    );

  const c = d.customer;
  const remove = async () => {
    setDeleting(true);
    try {
      await del(`/customers/${c.id}`);
      nav('/customers', { replace: true });
    } catch (x) {
      setErr(message(x));
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-800">
            <UserRound className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-extrabold text-ink">{c.fullName}</h1>
            <p className="text-sm text-ink-soft">
              {tx('Added {0}{1}', dt(c.createdAt), c.createdBy.name ? tt(' by {0}', c.createdBy.name) : '')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('b2b.booking.create') && (
            <Link to="/book" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
              <Plus className="h-4 w-4" aria-hidden /> {tt('New booking')}
            </Link>
          )}
          <Btn variant="secondary" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-4 w-4" aria-hidden /> {tt('Delete')}
          </Btn>
        </div>
      </div>
      {confirmDelete && (
        <Note tone="warning" title={tt('Delete {0}?', c.fullName)}>
          <p>{tt('Their details and saved travellers, including ID numbers, are removed for good. Their bookings stay in your bookings list.')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Btn variant="danger" size="sm" loading={deleting} onClick={() => void remove()}>
              {tt('Delete customer')}
            </Btn>
            <Btn variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
              {tt('Keep')}
            </Btn>
          </div>
        </Note>
      )}
      <ErrorNote msg={err} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-5">
          <Panel
            title={tt('Details')}
            actions={
              !editing && (
                <Btn variant="ghost" size="sm" onClick={() => setEditing(true)}>
                  <Pencil className="h-4 w-4" aria-hidden /> {tt('Edit')}
                </Btn>
              )
            }
          >
            {editing ? (
              <CustomerFields
                id={c.id}
                initial={{ fullName: c.fullName, email: c.email ?? '', phone: c.phone ?? '', address: c.address ?? '', notes: c.notes ?? '' }}
                onSaved={(saved) => {
                  setD(saved);
                  setEditing(false);
                }}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <dl className="grid gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
                {(
                  [
                    [tt('Email'), c.email],
                    [tt('Mobile'), c.phone],
                    [tt('Address'), c.address],
                    [tt('Last booked'), c.lastBookedAt ? dt(c.lastBookedAt) : tt('Never')],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-xs font-semibold text-ink-faint">{k}</dt>
                    <dd className="break-words text-ink">{v || '—'}</dd>
                  </div>
                ))}
                {c.notes && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-semibold text-ink-faint">{tt('Notes')}</dt>
                    <dd className="whitespace-pre-line text-ink">{c.notes}</dd>
                  </div>
                )}
              </dl>
            )}
          </Panel>

          <Panel
            title={tt('Travellers')}
            subtitle={tt('People this customer books for. Choose them on the passengers step.')}
            actions={
              traveller !== 'new' && (
                <Btn variant="secondary" size="sm" onClick={() => setTraveller('new')}>
                  <Plus className="h-4 w-4" aria-hidden /> {tt('Add traveller')}
                </Btn>
              )
            }
          >
            {traveller === 'new' && (
              <TravellerEditor
                customerId={c.id}
                onCancel={() => setTraveller(null)}
                onDone={() => {
                  setTraveller(null);
                  void load();
                }}
              />
            )}
            {d.travellers.length === 0 && traveller !== 'new' ? (
              <p className="text-sm text-ink-soft">{tt('No travellers saved yet.')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {d.travellers.map((t) =>
                  traveller === t.id ? (
                    <li key={t.id} className="py-3">
                      <TravellerEditor
                        customerId={c.id}
                        existing={t}
                        onCancel={() => setTraveller(null)}
                        onDone={() => {
                          setTraveller(null);
                          void load();
                        }}
                      />
                    </li>
                  ) : (
                    <TravellerRow key={t.id} customerId={c.id} t={t} onEdit={() => setTraveller(t.id)} onChanged={() => void load()} />
                  ),
                )}
              </ul>
            )}
          </Panel>
        </div>
        <div className="min-w-0">{can('b2b.booking.view') && <CustomerBookings customerId={c.id} />}</div>
      </div>
    </div>
  );
}
