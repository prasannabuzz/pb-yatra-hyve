import { PhoneInput } from '../components/Market';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { BadgeCheck, CreditCard, KeyRound, Mail, MailCheck, Pencil, Phone, Plane, Plus, Trash2, Undo2, UserRound, Users } from 'lucide-react';
import { MAX_SAVED_TRAVELLERS, TRAVELLER_TITLES, type BookingSummary, type CustomerPaymentRow, type CustomerRefundRow, type SavedTraveller, type SavedTravellerInput, type MarketingPreferences } from '@yatrahyve/shared';
import { StatusPill, cx } from '@yatrahyve/ui';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, Field, Input, Modal, Segmented, Select, Skeleton } from '../components/ui';
import { useApp } from '../lib/app-context';
import { api, ApiError } from '../lib/api';
import { fmtDate, nepalToday, npr, bookingDepartureDate } from '../lib/format';
import { BookingRow } from './Manage';
import { TicketRow } from './Support';
import type { SupportTicketListItem } from '@yatrahyve/shared';

import { tt, tx } from '../lib/i18n';
type Tab = 'trips' | 'travellers' | 'payments' | 'support' | 'profile';
const TABS: Tab[] = ['trips', 'travellers', 'payments', 'support', 'profile'];
const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
const NATIONALITIES: [string, string][] = [
  ['NP', 'Nepal'],
  ['IN', 'India'],
  ['CN', 'China'],
  ['US', 'United States'],
  ['GB', 'United Kingdom'],
  ['AU', 'Australia'],
  ['DE', 'Germany'],
  ['FR', 'France'],
  ['JP', 'Japan'],
  ['KR', 'South Korea'],
  ['BD', 'Bangladesh'],
  ['LK', 'Sri Lanka'],
];
const natName = (c: string) => NATIONALITIES.find(([k]) => k === c)?.[1] ?? c;
const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

/* ------------------------------------------------------------ verification */

/** Ask for a code, then enter it. Used for email (always) and phone (when SMS is connected). */
function VerifyPanel({ what, target, onVerified, autoSent = false }: { what: 'email' | 'phone'; target: string; onVerified: () => void; autoSent?: boolean }) {
  const [sent, setSent] = useState(autoSent);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const send = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.sendVerification(what);
      setSent(true);
      setMsg({ tone: 'info', text: tt('We sent a 6-digit code to {0}. It works for {1} minutes.', target, r.expiresInMinutes) });
    } catch (e) {
      setMsg({ tone: 'error', text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api.verify(what, code.trim());
      onVerified();
    } catch (err) {
      setMsg({ tone: 'error', text: errMsg(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {sent ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <Field label={tt('Verification code')} htmlFor={`code-${what}`} className="w-40">
            <Input id={`code-${what}`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Button type="submit" loading={busy} disabled={code.length !== 6}>
            {tt('Verify')}
          </Button>
          <button type="button" className="pb-2.5 text-sm font-semibold text-brand-700 hover:underline" onClick={send} disabled={busy}>
            {tt('Send a new code')}
          </button>
        </form>
      ) : (
        <Button variant="secondary" onClick={send} loading={busy}>
          {tx('Send code to {0}', target)}
        </Button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- trips */

function Trips({ bookings, error }: { bookings: BookingSummary[] | null; error: string | null }) {
  const [view, setView] = useState<'upcoming' | 'all'>('upcoming');
  const today = nepalToday();
  const upcoming = bookings?.filter((b) => bookingDepartureDate(b) >= today && !NOT_UPCOMING.includes(b.status)) ?? null;
  const shown = view === 'upcoming' ? upcoming : bookings;
  return (
    <div className="space-y-3">
      <Segmented label={tt('Which trips')} size="sm" value={view} onChange={setView} options={[{ value: 'upcoming', label: tt('Upcoming{0}', upcoming ? ` (${upcoming.length})` : '') }, { value: 'all', label: tt('All bookings') }]} />
      {error && <Alert tone="error">{error}</Alert>}
      {shown === null && !error && (
        <>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </>
      )}
      {shown?.length === 0 && (
        <EmptyState icon={<Plane className="h-6 w-6" />} title={view === 'upcoming' ? tt('No upcoming trips') : tt('No bookings yet')} action={<Link to="/"><Button>{tt('Search flights')}</Button></Link>}>
          {tt('Bookings you make while signed in appear here.')}
        </EmptyState>
      )}
      {shown?.map((b) => <BookingRow key={b.reference} b={b} />)}
    </div>
  );
}

/* ------------------------------------------------------------- travellers */

const blank: SavedTravellerInput = { title: 'Mr', firstName: '', lastName: '', gender: 'MALE', dateOfBirth: '', nationality: 'NP' };

function TravellerModal({ initial, onClose, onSaved }: { initial: SavedTraveller | null; onClose: () => void; onSaved: () => void }) {
  const [t, setT] = useState<SavedTravellerInput>(initial ? { title: initial.title, firstName: initial.firstName, lastName: initial.lastName, gender: initial.gender, dateOfBirth: initial.dateOfBirth ?? '', nationality: initial.nationality } : blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiErr, setApiErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    const er: Record<string, string> = {};
    if (!NAME.test(t.firstName.trim())) er.firstName = t.firstName.trim() ? 'Use English letters only' : 'Enter first name as on ID';
    if (!NAME.test(t.lastName.trim())) er.lastName = t.lastName.trim() ? 'Use English letters only' : 'Enter last name as on ID';
    if (t.dateOfBirth && t.dateOfBirth > nepalToday()) er.dateOfBirth = 'Can’t be in the future';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    setApiErr(null);
    try {
      const body = { ...t, firstName: t.firstName.trim(), lastName: t.lastName.trim(), dateOfBirth: t.dateOfBirth || null };
      if (initial) await api.updateTraveller(initial.id, body);
      else await api.addTraveller(body);
      onSaved();
    } catch (err) {
      setApiErr(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? tt('Edit traveller') : tt('Add a traveller')}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {tt('Cancel')}
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            {tt('Save traveller')}
          </Button>
        </div>
      }
    >
      <form onSubmit={save} className="space-y-4" noValidate>
        {apiErr && <Alert tone="error">{apiErr}</Alert>}
        <p className="text-sm text-ink-soft">{tt('Enter names exactly as on the traveller’s citizenship card or passport.')}</p>
        <div className="grid grid-cols-[110px_1fr] gap-3">
          <Field label={tt('Title')} htmlFor="t-title">
            <Select id="t-title" value={t.title} onChange={(e) => setT({ ...t, title: e.target.value, gender: ['Mrs', 'Ms', 'Miss'].includes(e.target.value) ? 'FEMALE' : 'MALE' })}>
              {TRAVELLER_TITLES.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </Select>
          </Field>
          <Field label={tt('First & middle name')} htmlFor="t-first" error={errors.firstName}>
            <Input id="t-first" value={t.firstName} invalid={!!errors.firstName} onChange={(e) => setT({ ...t, firstName: e.target.value })} />
          </Field>
        </div>
        <Field label={tt('Last name')} htmlFor="t-last" error={errors.lastName}>
          <Input id="t-last" value={t.lastName} invalid={!!errors.lastName} onChange={(e) => setT({ ...t, lastName: e.target.value })} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tt('Gender')} htmlFor="t-gender">
            <Select id="t-gender" value={t.gender} onChange={(e) => setT({ ...t, gender: e.target.value as 'MALE' | 'FEMALE' })}>
              <option value="MALE">{tt('Male')}</option>
              <option value="FEMALE">{tt('Female')}</option>
            </Select>
          </Field>
          <Field label={tt('Date of birth')} htmlFor="t-dob" hint={tt('Needed for children')} error={errors.dateOfBirth}>
            <Input id="t-dob" type="date" max={nepalToday()} value={t.dateOfBirth ?? ''} invalid={!!errors.dateOfBirth} onChange={(e) => setT({ ...t, dateOfBirth: e.target.value })} />
          </Field>
          <Field label={tt('Nationality')} htmlFor="t-nat">
            <Select id="t-nat" value={t.nationality} onChange={(e) => setT({ ...t, nationality: e.target.value })}>
              {NATIONALITIES.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function Travellers() {
  const [list, setList] = useState<SavedTraveller[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<SavedTraveller | 'new' | null>(null);
  const load = useCallback(() => {
    api
      .travellers()
      .then((r) => setList(r.travellers))
      .catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);
  const remove = async (t: SavedTraveller) => {
    if (!confirm(tt('Remove {0} {1} from your saved travellers?', t.firstName, t.lastName))) return;
    try {
      await api.deleteTraveller(t.id);
      load();
    } catch (e) {
      setError(errMsg(e));
    }
  };
  const full = (list?.length ?? 0) >= MAX_SAVED_TRAVELLERS;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">{tt('Saved travellers fill in passenger details at checkout. Only you can see them.')}</p>
        <Button size="sm" onClick={() => setEditing('new')} disabled={full} title={full ? tt('You can save up to {0}', MAX_SAVED_TRAVELLERS) : undefined}>
          <Plus className="h-4 w-4" /> {tt('Add traveller')}
        </Button>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {list === null && !error && <Skeleton className="h-20" />}
      {list?.length === 0 && (
        <EmptyState icon={<Users className="h-6 w-6" />} title={tt('No saved travellers yet')}>
          {tt('Add yourself and the people you travel with, or tick “Save these travellers” when you book.')}
        </EmptyState>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {list?.map((t) => (
          <li key={t.id} className="flex items-start gap-3 rounded-2xl bg-white p-4 ring-1 ring-line">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-sm font-extrabold text-brand-700">
              {t.firstName[0]}
              {t.lastName[0]}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold uppercase tracking-wide text-ink">
                {t.title} {t.firstName} {t.lastName}
              </span>
              <span className="block text-xs text-ink-faint">
                {t.gender === 'MALE' ? tt('Male') : tt('Female')} · {natName(t.nationality)}
                {t.dateOfBirth ? tt(' · Born {0}', fmtDate(t.dateOfBirth, { day: 'numeric', month: 'short', year: 'numeric' })) : ''}
              </span>
            </span>
            <button className="rounded-lg p-2 text-ink-faint hover:bg-mist hover:text-ink" aria-label={tt('Edit {0} {1}', t.firstName, t.lastName)} onClick={() => setEditing(t)}>
              <Pencil className="h-4 w-4" />
            </button>
            <button className="rounded-lg p-2 text-ink-faint hover:bg-rhodo-50 hover:text-rhodo-700" aria-label={tt('Remove {0} {1}', t.firstName, t.lastName)} onClick={() => void remove(t)}>
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <TravellerModal
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

/* --------------------------------------------------------------- payments */

const REFUND_LABEL: Record<string, { label: string; tone: 'info' | 'success' | 'error' | 'neutral' }> = {
  REQUESTED: { label: tt('Being checked'), tone: 'info' },
  PENDING: { label: tt('Approved · being paid'), tone: 'info' },
  PROCESSED: { label: tt('Paid back'), tone: 'success' },
  REJECTED: { label: tt('Not approved'), tone: 'error' },
};

function Payments() {
  const [data, setData] = useState<{ payments: CustomerPaymentRow[]; refunds: CustomerRefundRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .myPayments()
      .then(setData)
      .catch((e) => setError(errMsg(e)));
  }, []);
  if (error) return <Alert tone="error">{error}</Alert>;
  if (!data) return <Skeleton className="h-28" />;
  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-3 flex items-center gap-2 font-bold text-ink">
          <Undo2 className="h-4 w-4 text-brand-600" /> {tt('Refunds')}
        </h2>
        {data.refunds.length === 0 ? (
          <p className="text-sm text-ink-faint">{tt('No refunds. If you cancel a booking, its refund shows here until it’s paid back.')}</p>
        ) : (
          <ul className="space-y-2">
            {data.refunds.map((r) => {
              const st = REFUND_LABEL[r.status] ?? { label: r.status, tone: 'neutral' as const };
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-line">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-ink">
                      {tx('{0} to {1}', npr(r.amount), r.methodName)}
                    </span>
                    <span className="block text-xs text-ink-faint">
                      {tx('{0} · approved {1}{2}', <Link to={`/booking/${r.bookingReference}`} className="font-mono hover:underline">
                        {r.bookingReference}
                      </Link>, fmtDate(r.createdAt.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' }), r.processedAt ? tt(' · paid {0}', fmtDate(r.processedAt.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })) : '')}
                    </span>
                    {r.reason && <span className="block text-xs text-ink-soft">{r.reason}</span>}
                  </span>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section>
        <h2 className="mb-3 flex items-center gap-2 font-bold text-ink">
          <CreditCard className="h-4 w-4 text-brand-600" /> {tt('Payments')}
        </h2>
        {data.payments.length === 0 ? (
          <p className="text-sm text-ink-faint">{tt('No payments yet.')}</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl ring-1 ring-line">
            <table className="w-full min-w-[520px] bg-white text-sm">
              <thead className="bg-cloud text-left text-xs uppercase tracking-wider text-ink-faint">
                <tr>
                  <th className="px-4 py-2.5 font-bold">{tt('Date')}</th>
                  <th className="px-4 py-2.5 font-bold">{tt('Booking')}</th>
                  <th className="px-4 py-2.5 font-bold">{tt('Method')}</th>
                  <th className="px-4 py-2.5 text-right font-bold">{tt('Amount')}</th>
                  <th className="px-4 py-2.5 font-bold">{tt('Status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-soft">{fmtDate(p.createdAt.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                    <td className="px-4 py-3">
                      <Link to={`/booking/${p.bookingReference}`} className="font-mono text-brand-700 hover:underline">
                        {p.bookingReference}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-ink">{p.methodName}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink">{npr(p.amount)}</td>
                    <td className="px-4 py-3">
                      <StatusPill status={p.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- profile */

function Profile() {
  const { user, refreshUser, logout } = useApp();
  const [canVerifyPhone, setCanVerifyPhone] = useState(false);
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwBusy, setPwBusy] = useState(false);
  const [pwNote, setPwNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  useEffect(() => {
    api
      .profile()
      .then((r) => setCanVerifyPhone(r.canVerifyPhone))
      .catch(() => undefined);
  }, []);
  if (!user) return null;

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNote(null);
    try {
      await api.updateProfile({ fullName: fullName.trim(), phone: phone.trim() || null });
      await refreshUser();
      setNote({ tone: 'success', text: tt('Saved.') });
    } catch (err) {
      setNote({ tone: 'error', text: errMsg(err) });
    } finally {
      setSaving(false);
    }
  };
  const savePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwBusy(true);
    setPwNote(null);
    try {
      await api.changePassword(pw.current, pw.next);
      setPw({ current: '', next: '' });
      setPwNote({ tone: 'success', text: tt('Password changed. You’ve been signed out on your other devices.') });
    } catch (err) {
      setPwNote({ tone: 'error', text: errMsg(err) });
    } finally {
      setPwBusy(false);
    }
  };
  const dirty = fullName.trim() !== user.fullName || (phone.trim() || null) !== (user.phone ?? null);

  return (
    <div className="space-y-4">
      <EmailPreferences />
      <Card className="p-6">
        <h2 className="mb-4 flex items-center gap-2 font-bold text-ink">
          <UserRound className="h-4 w-4 text-brand-600" /> {tt('Personal details')}
        </h2>
        <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2">
          {note && <Alert tone={note.tone} className="sm:col-span-2">{note.text}</Alert>}
          <Field label={tt('Full name')} htmlFor="p-name">
            <Input id="p-name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} minLength={2} maxLength={120} required />
          </Field>
          <Field label={tt('Mobile number')} htmlFor="p-phone" hint={phone.trim() !== (user.phone ?? '') && user.phoneVerified ? tt('A new number needs verifying again') : undefined}>
            <PhoneInput id="p-phone" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" loading={saving} disabled={!dirty || fullName.trim().length < 2}>
              {tt('Save changes')}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-5 p-6">
        <h2 className="flex items-center gap-2 font-bold text-ink">
          <BadgeCheck className="h-4 w-4 text-brand-600" /> {tt('Verification')}
        </h2>
        <div className="space-y-3 border-b border-line pb-5">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Mail className="h-4 w-4 text-ink-faint" /> <b className="text-ink">{user.email}</b>
            {user.emailVerified ? <Badge tone="success">{tt('Verified')}</Badge> : <Badge tone="warning">{tt('Not verified')}</Badge>}
          </p>
          {!user.emailVerified && <VerifyPanel what="email" target={user.email} onVerified={() => void refreshUser()} />}
          <p className="text-xs text-ink-faint">{tt('To change your email address, contact support.')}</p>
        </div>
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Phone className="h-4 w-4 text-ink-faint" /> <b className="text-ink">{user.phone ?? tt('No mobile number')}</b>
            {user.phone && (user.phoneVerified ? <Badge tone="success">{tt('Verified')}</Badge> : <Badge tone="warning">{tt('Not verified')}</Badge>)}
          </p>
          {user.phone && !user.phoneVerified &&
            (canVerifyPhone ? (
              <VerifyPanel what="phone" target={user.phone} onVerified={() => void refreshUser()} />
            ) : (
              <p className="text-sm text-ink-soft">{tt('Verifying by text message isn’t available yet. Your number still works for booking updates by email.')}</p>
            ))}
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="mb-4 flex items-center gap-2 font-bold text-ink">
          <KeyRound className="h-4 w-4 text-brand-600" /> {tt('Password')}
        </h2>
        <form onSubmit={savePassword} className="grid gap-4 sm:grid-cols-2">
          {pwNote && <Alert tone={pwNote.tone} className="sm:col-span-2">{pwNote.text}</Alert>}
          <Field label={tt('Current password')} htmlFor="pw-cur">
            <Input id="pw-cur" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <Field label={tt('New password')} htmlFor="pw-new" hint={tt('At least 10 characters')} error={pw.next && pw.next.length < 10 ? tt('At least 10 characters') : undefined}>
            <Input id="pw-new" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" variant="secondary" loading={pwBusy} disabled={!pw.current || pw.next.length < 10}>
              {tt('Change password')}
            </Button>
          </div>
        </form>
      </Card>

      <Button variant="secondary" onClick={() => void logout()}>
        {tt('Sign out')}
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

/** A trip that won't happen: cancelled (a refund may still be on its way), expired or failed. */
const NOT_UPCOMING: string[] = ['CANCELLED', 'EXPIRED', 'FAILED', 'REFUNDED', 'REFUND_PENDING'];

export function AccountPage() {
  const { user, userReady, refreshUser } = useApp();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'trips';
  const setTab = (t: Tab) => setParams(t === 'trips' ? {} : { tab: t }, { replace: true });
  const [bookings, setBookings] = useState<BookingSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  useEffect(() => {
    if (!user) return;
    api
      .myBookings()
      .then((r) => setBookings(r.bookings))
      .catch((e) => setError(errMsg(e)));
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!userReady)
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <Skeleton className="h-36" />
      </div>
    );
  if (!user) return <Navigate to="/login" replace />;
  const today = nepalToday();
  const upcoming = bookings?.filter((b) => bookingDepartureDate(b) >= today && !NOT_UPCOMING.includes(b.status));
  const initials = user.fullName.split(' ').map((w) => w[0]).slice(0, 2).join('');

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center gap-5 rounded-[28px] bg-brand-900 p-6 text-white sm:p-8">
        <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-marigold-400 text-xl font-extrabold text-ink">{initials}</span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-wider text-brand-200">{tt('My YatraHyve')}</p>
          <h1 className="text-2xl font-extrabold">{tx('Namaste, {0}', user.fullName.split(' ')[0])}</h1>
          <p className="flex min-w-0 items-center gap-1.5 text-sm text-brand-200">
            <span className="truncate">{user.email}</span> {user.emailVerified && <MailCheck className="h-4 w-4 text-emerald-300" aria-label={tt('Email verified')} />}
          </p>
        </div>
        <div className="flex w-full gap-6 border-t border-white/15 pt-4 text-center sm:w-auto sm:border-0 sm:pt-0">
          <div>
            <p className="text-2xl font-extrabold">{upcoming?.length ?? '–'}</p>
            <p className="text-xs text-brand-200">{tt('Upcoming')}</p>
          </div>
          <div>
            <p className="text-2xl font-extrabold">{bookings?.filter((b) => b.status === 'TICKETED').length ?? '–'}</p>
            <p className="text-xs text-brand-200">{tt('Ticketed')}</p>
          </div>
        </div>
      </div>

      {!user.emailVerified && (
        <Alert
          tone="warning"
          className="mt-4"
          title={tt('Verify your email')}
          action={
            !verifyOpen ? (
              <button className="font-semibold underline" onClick={() => setVerifyOpen(true)}>
                {tt('Enter code')}
              </button>
            ) : undefined
          }
        >
          {tx('We sent a code to {0} when you signed up. Verifying lets our support team confirm it’s you.{1}', user.email, verifyOpen && (
            <div className="mt-3">
              <VerifyPanel what="email" target={user.email} autoSent onVerified={() => void refreshUser()} />
            </div>
          ))}
        </Alert>
      )}

      <nav className="mt-6 overflow-x-auto" aria-label={tt('Account sections')}>
        <Segmented
          label={tt('Account sections')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'trips', label: tt('Trips') },
            { value: 'travellers', label: tt('Travellers') },
            { value: 'payments', label: tt('Payments & refunds') },
            { value: 'support', label: tt('Support') },
            { value: 'profile', label: tt('Profile & security') },
          ]}
        />
      </nav>

      <div className={cx('mt-5')}>
        {tab === 'trips' && <Trips bookings={bookings} error={error} />}
        {tab === 'travellers' && <Travellers />}
        {tab === 'payments' && <Payments />}
        {tab === 'support' && <SupportTab />}
        {tab === 'profile' && <Profile />}
      </div>
    </div>
  );
}

/** Support requests on this account (2.4). */
function SupportTab() {
  const [tickets, setTickets] = useState<SupportTicketListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .supportTickets()
      .then((r) => setTickets(r.tickets))
      .catch((e) => setError(e.message));
  }, []);
  return (
    <section className="space-y-3" aria-label={tt('Support requests')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">{tt('Questions you’ve sent us, and our replies.')}</p>
        <Link to="/support/new" className="text-sm font-bold text-brand-700 underline underline-offset-4">
          {tt('New request')}
        </Link>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {!tickets && !error && <Skeleton className="h-20 rounded-2xl" />}
      {tickets?.length === 0 && <p className="rounded-2xl bg-white p-5 text-sm text-ink-faint ring-1 ring-line">{tt('No support requests yet.')}</p>}
      {tickets?.map((t) => <TicketRow key={t.reference} t={t} />)}
    </section>
  );
}

/** 4.5: marketing email consent. Saved at once; every change is logged. Booking emails are never affected. */
function EmailPreferences() {
  const [prefs, setPrefs] = useState<MarketingPreferences | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api.marketing().then(setPrefs).catch((e) => setError(e instanceof ApiError ? e.message : tt('Couldn’t load your email preferences')));
  }, []);
  const change = async (v: boolean) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      setPrefs(await api.setMarketing(v));
      setSaved(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : tt('Couldn’t save. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-6">
      <h2 className="mb-3 flex items-center gap-2 font-bold text-ink">
        <Mail className="h-4 w-4 text-brand-600" /> {tt('Email preferences')}
      </h2>
      {!prefs ? (
        error ? <Alert tone="error">{error}</Alert> : <Skeleton className="h-10" />
      ) : (
        <div className="space-y-2">
          <div className={cx(busy && 'pointer-events-none opacity-60')}>
            <Checkbox id="pref-marketing" checked={prefs.marketingConsent} onChange={change}>
              <span className="text-sm text-ink">{prefs.wording}</span>
            </Checkbox>
          </div>
          <p className="text-xs text-ink-faint">
            {tx('{0}Emails about your bookings (tickets, changes, refunds) are always sent.', prefs.marketingConsent && prefs.consentedAt ? tt('On since {0}. ', fmtDate(prefs.consentedAt.slice(0, 10))) : '')}
          </p>
          {saved && <p className="text-xs font-semibold text-emerald-700" role="status">{tt('Saved')}</p>}
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      )}
    </Card>
  );
}
