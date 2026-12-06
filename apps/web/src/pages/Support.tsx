import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, ChevronRight, Headset, LifeBuoy, MessageSquare, Plus, Search, Send } from 'lucide-react';
import { SUPPORT_CATEGORIES, SUPPORT_CATEGORY_LABELS, SUPPORT_MESSAGE_MAX, SUPPORT_SUBJECT_MAX, type BookingSummary, type SupportCategory, type SupportStatus, type SupportTicketListItem, type SupportTicketView } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { Alert, Button, Card, EmptyState, Field, Input, Select, Skeleton } from '../components/ui';
import { useApp } from '../lib/app-context';
import { destinationOf } from '../lib/destinations';
import { api, ApiError } from '../lib/api';
import { staticSeo, useContact, useSeo } from '../lib/cms';

import { dateLocale, tt, tx } from '../lib/i18n';
const TONE: Record<SupportStatus, string> = {
  OPEN: 'bg-marigold-50 text-marigold-700 ring-marigold-200',
  PENDING_CUSTOMER: 'bg-brand-50 text-brand-800 ring-brand-200',
  RESOLVED: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  CLOSED: 'bg-cloud text-ink-soft ring-line',
};

export function SupportStatusPill({ status, label }: { status: SupportStatus; label: string }) {
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold ring-1', TONE[status])}>{label}</span>;
}

const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const TEXTAREA = 'w-full rounded-xl border border-line-strong bg-white p-3 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100';

export function TicketRow({ t }: { t: SupportTicketListItem }) {
  return (
    <Link to={`/support/${t.reference}`} className="group flex items-center gap-4 rounded-2xl border border-line bg-white p-4 transition-all hover:border-brand-300 hover:shadow-[var(--shadow-lift)]">
      <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 sm:flex">
        <MessageSquare className="h-5 w-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold text-ink">{t.subject}</p>
        <p className="truncate text-sm text-ink-soft">
          {t.reference}
          {t.bookingReference ? tt(' · booking {0}', t.bookingReference) : ''} · {t.lastMessageFrom === 'STAFF' ? tt('We replied') : tt('Updated')} {when(t.lastMessageAt)}
        </p>
      </div>
      <SupportStatusPill status={t.status} label={t.statusLabel} />
      <ChevronRight className="h-5 w-5 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

/* ================================================================ /support */

export function SupportHomePage() {
  const navigate = useNavigate();
  const contact = useContact();
  const [tickets, setTickets] = useState<SupportTicketListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ref, setRef] = useState('');
  const [email, setEmail] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useSeo(staticSeo('/support'));

  useEffect(() => {
    api
      .supportTickets()
      .then((r) => setTickets(r.tickets))
      .catch((e) => setError(e.message));
  }, []);

  const lookup = async (e: FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    if (!/^SP[A-Z0-9]{6}$/i.test(ref.trim())) return setLookupError('Enter the reference from your email, like SP7Q2KWX.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setLookupError('Enter the email you used.');
    setBusy(true);
    try {
      const r = await api.lookupSupportTicket(ref.trim().toUpperCase(), email.trim());
      navigate(`/support/${r.ticket.reference}`);
    } catch (err) {
      setLookupError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <Link to="/help" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Help centre')}
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-600">{tt('Support')}</p>
          <h1 className="mt-1 text-3xl font-extrabold text-ink">{tt('Your support requests')}</h1>
          <p className="mt-1 text-ink-soft">{tt('Our team replies by email and here. We usually answer within one working day.')}</p>
        </div>
        <Link to="/support/new" className="inline-flex items-center gap-2 rounded-xl bg-marigold-400 px-5 py-3 font-bold text-ink hover:bg-marigold-300">
          <Plus className="h-4 w-4" /> {tt('New request')}
        </Link>
      </div>

      <section className="mt-6 space-y-3" aria-label={tt('Your requests')}>
        {error && <Alert tone="error">{error}</Alert>}
        {!tickets && !error && [0, 1].map((i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}
        {tickets?.length === 0 && (
          <EmptyState icon={<LifeBuoy className="h-6 w-6" />} title={tt('No requests on this device')}>
            {tt('Requests you open here, or while signed in, show up in this list. Opened one elsewhere? Find it below.')}
          </EmptyState>
        )}
        {tickets?.map((t) => <TicketRow key={t.reference} t={t} />)}
      </section>

      <div className="mt-8 grid gap-4 md:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-bold text-ink">
            <Search className="h-4 w-4 text-brand-600" /> {tt('Find a request')}
          </h2>
          <form onSubmit={lookup} noValidate className="mt-3 space-y-3">
            <Field label={tt('Support reference')} htmlFor="sp-ref">
              <Input id="sp-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="SP7Q2KWX" autoCapitalize="characters" />
            </Field>
            <Field label={tt('Email')} htmlFor="sp-email">
              <Input id="sp-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {lookupError && (
              <p className="text-sm font-medium text-rhodo-600" role="alert">
                {lookupError}
              </p>
            )}
            <Button type="submit" variant="secondary" loading={busy}>
              {tt('Find request')}
            </Button>
          </form>
        </Card>
        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-bold text-ink">
            <Headset className="h-4 w-4 text-brand-600" /> {tt('Urgent, travelling today?')}
          </h2>
          <p className="mt-2 text-sm text-ink-soft">{tx('For problems on the day of travel, call us{0}.', contact.hours ? tt(' ({0})', contact.hours) : '')}</p>
          {contact.phoneDisplay && (
            <a href={contact.phoneHref || undefined} className="mt-3 inline-block text-lg font-extrabold text-brand-800 underline-offset-4 hover:underline">
              {contact.phoneDisplay}
            </a>
          )}
          {contact.email && (
            <p className="mt-2 text-sm text-ink-soft">
              {tx('Or email {0}', <a href={`mailto:${contact.email}`} className="font-semibold text-brand-700">{contact.email}</a>)}
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

/* ============================================================ /support/new */

export function NewSupportPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user } = useApp();
  const [bookings, setBookings] = useState<BookingSummary[]>([]);
  const initialCategory = SUPPORT_CATEGORIES.includes(params.get('category') as SupportCategory) ? (params.get('category') as SupportCategory) : '';
  const [category, setCategory] = useState<SupportCategory | ''>(initialCategory);
  const [bookingRef, setBookingRef] = useState(params.get('booking')?.toUpperCase() ?? '');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState({ name: '', email: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useSeo({ title: tt('Contact support'), description: tt('Send a question to YatraHyve support.') });

  useEffect(() => {
    (user ? api.myBookings() : api.recent())
      .then((r) => setBookings(r.bookings))
      .catch(() => setBookings([]));
  }, [user]);

  const booking = useMemo(() => bookings.find((b) => b.reference === bookingRef) ?? null, [bookings, bookingRef]);
  const needsContact = !user && !bookingRef;
  const routeOf = (b: BookingSummary) => (b.bus ? `${b.bus.originName} → ${b.bus.destinationName}` : b.intlFlight ? `${b.intlFlight.slices[0].origin} → ${b.intlFlight.slices[0].destination}` : b.segments[0] ? `${destinationOf(b.segments[0].origin)?.city ?? b.segments[0].origin} → ${destinationOf(b.segments[0].destination)?.city ?? b.segments[0].destination}` : '');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!category) er.category = 'Choose what it’s about';
    if (subject.trim().length < 3) er.subject = 'Add a short subject';
    if (message.trim().length < 10) er.message = 'Tell us a little more (at least 10 characters)';
    if (needsContact) {
      if (contact.name.trim().length < 2) er.name = 'Enter your name';
      if (!/^\S+@\S+\.\S+$/.test(contact.email.trim())) er.email = 'Enter a valid email so we can reply';
    }
    setErrors(er);
    if (Object.keys(er).length) {
      document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.createSupportTicket({
        category: category as SupportCategory,
        subject: subject.trim(),
        message: message.trim(),
        bookingReference: bookingRef || null,
        contact: needsContact ? { name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() || null } : null,
      });
      navigate(`/support/${r.ticket.reference}?new=1`);
    } catch (err) {
      setError(err instanceof ApiError ? (err.status === 404 ? tt('We couldn’t open that booking on this device. Find it under Manage booking first, or leave the booking out.') : err.message) : tt('Something went wrong. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Link to="/support" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Support requests')}
      </Link>
      <h1 className="text-3xl font-extrabold text-ink">{tt('Contact support')}</h1>
      <p className="mt-1 text-ink-soft">{tx('Tell us what you need. We’ll reply by email{0} and on the request page.', user ? tt(' to {0}', user.email) : '')}</p>
      {error && (
        <Alert tone="error" className="mt-5">
          {error}
        </Alert>
      )}
      <form onSubmit={submit} noValidate className="mt-6 space-y-5">
        <Card className="space-y-4 p-5 sm:p-6">
          <Field label={tt('What is it about?')} htmlFor="s-cat" error={errors.category}>
            <Select id="s-cat" value={category} invalid={!!errors.category} aria-invalid={!!errors.category || undefined} onChange={(e) => (setCategory(e.target.value as SupportCategory), setErrors({}))}>
              <option value="">{tt('Choose…')}</option>
              {SUPPORT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {SUPPORT_CATEGORY_LABELS[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tt('Booking')} htmlFor="s-booking" hint={bookings.length ? undefined : tt('Bookings you made or opened on this device appear here.')}>
            <Select id="s-booking" value={bookingRef} onChange={(e) => setBookingRef(e.target.value)}>
              <option value="">{tt('No particular booking')}</option>
              {bookingRef && !bookings.some((b) => b.reference === bookingRef) && <option value={bookingRef}>{bookingRef}</option>}
              {bookings.map((b) => (
                <option key={b.reference} value={b.reference}>
                  {b.reference} · {routeOf(b)} · {b.statusLabel}
                </option>
              ))}
            </Select>
          </Field>
          {booking && (category === 'CANCELLATION' || category === 'REFUND') && (
            <Alert tone="info">
              {tx('You can see where a cancellation or refund has got to on {0}{1}.', <Link to={`/booking/${booking.reference}`} className="font-semibold underline">{tt('the booking page')}</Link>, booking.status === 'TICKETED' && booking.productType === 'BUS' ? tt(', and cancel a bus ticket there yourself') : '')}
            </Alert>
          )}
          <Field label={tt('Subject')} htmlFor="s-subject" error={errors.subject}>
            <Input id="s-subject" maxLength={SUPPORT_SUBJECT_MAX} value={subject} invalid={!!errors.subject} aria-invalid={!!errors.subject || undefined} onChange={(e) => (setSubject(e.target.value), setErrors({}))} placeholder={tt('e.g. Change of boarding point')} />
          </Field>
          <Field label={tt('Message')} htmlFor="s-message" error={errors.message} hint={tt('{0}/{1}', message.length, SUPPORT_MESSAGE_MAX)}>
            <textarea
              id="s-message"
              rows={6}
              maxLength={SUPPORT_MESSAGE_MAX}
              value={message}
              aria-invalid={!!errors.message || undefined}
              onChange={(e) => (setMessage(e.target.value), setErrors({}))}
              className={cx(TEXTAREA, errors.message && 'border-rhodo-500')}
              placeholder={tt('What happened, and what would you like us to do? Please don’t include card or bank details.')}
            />
          </Field>
        </Card>
        {needsContact && (
          <Card className="grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
            <p className="text-sm text-ink-soft sm:col-span-3">
              {tx('How do we reach you? {0} to skip this.', <Link to="/login" className="font-semibold text-brand-700 underline">{tt('Log in')}</Link>)}
            </p>
            <Field label={tt('Your name')} htmlFor="s-name" error={errors.name}>
              <Input id="s-name" autoComplete="name" value={contact.name} invalid={!!errors.name} aria-invalid={!!errors.name || undefined} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
            </Field>
            <Field label={tt('Email')} htmlFor="s-email" error={errors.email}>
              <Input id="s-email" type="email" autoComplete="email" value={contact.email} invalid={!!errors.email} aria-invalid={!!errors.email || undefined} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
            </Field>
            <Field label={tt('Mobile (optional)')} htmlFor="s-phone">
              <Input id="s-phone" type="tel" autoComplete="tel" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
            </Field>
          </Card>
        )}
        {!needsContact && !user && booking && <p className="text-sm text-ink-soft">{tx('We’ll reply to the booking’s contact email, {0}.', booking.contact.email)}</p>}
        <Button type="submit" variant="accent" size="lg" loading={busy} className="w-full sm:w-auto">
          <Send className="h-4 w-4" /> {tt('Send to support')}
        </Button>
      </form>
    </div>
  );
}

/* ========================================================= /support/:ref */

export function SupportTicketPage() {
  const { ref = '' } = useParams();
  const [params] = useSearchParams();
  const [t, setT] = useState<SupportTicketView | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useSeo({ title: tt('Support request {0}', ref.toUpperCase()) });

  useEffect(() => {
    api
      .supportTicket(ref.toUpperCase())
      .then((r) => setT(r.ticket))
      .catch((e) => setLoadError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Could not load this request')));
  }, [ref]);

  const act = async (name: string, fn: () => Promise<{ ticket: SupportTicketView }>) => {
    setBusy(name);
    setError(null);
    try {
      setT((await fn()).ticket);
      if (name === 'reply') setReply('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : tt('Something went wrong'));
    } finally {
      setBusy(null);
    }
  };

  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title={tt('Support request not found')} action={<Link to="/support" className="font-semibold underline">{tt('Find your request')}</Link>}>
          {loadError.status === 404 ? tt('Find it with its reference and your email to open it on this device.') : loadError.message}
        </Alert>
      </div>
    );
  }
  if (!t) {
    return (
      <div className="mx-auto max-w-3xl space-y-3 px-4 py-10" aria-busy="true">
        <Skeleton className="h-24 rounded-3xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Link to="/support" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
        <ArrowLeft className="h-4 w-4" /> {tt('Support requests')}
      </Link>
      {params.get('new') && (
        <Alert tone="success" title={tt('Request sent')} className="mb-4">
          {tx('We’ve emailed a copy to {0}. Keep the reference {1}: you can find this request with it from any device.', t.contactEmail, <b>{t.reference}</b>)}
        </Alert>
      )}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">
              {t.reference} · {t.categoryLabel}
            </p>
            <h1 className="mt-1 text-2xl font-extrabold text-ink">{t.subject}</h1>
            {t.bookingReference && (
              <p className="mt-1 text-sm text-ink-soft">
                {tx('About booking {0}', <Link to={`/booking/${t.bookingReference}`} className="font-semibold text-brand-700 underline">
                  {t.bookingReference}
                </Link>)}
              </p>
            )}
          </div>
          <SupportStatusPill status={t.status} label={t.statusLabel} />
        </div>
      </Card>

      <ol className="mt-5 space-y-3" aria-label={tt('Messages')}>
        {t.messages.map((m) =>
          m.author === 'SYSTEM' ? (
            <li key={m.id} className="text-center text-xs text-ink-faint">
              {m.body} · {when(m.createdAt)}
            </li>
          ) : (
            <li key={m.id} className={cx('flex', m.author === 'CUSTOMER' ? 'justify-end' : 'justify-start')}>
              <div className={cx('max-w-[85%] rounded-2xl px-4 py-3 ring-1', m.author === 'CUSTOMER' ? 'bg-brand-50 ring-brand-100' : 'bg-white ring-line')}>
                <p className="mb-1 flex items-center gap-2 text-xs font-bold text-ink-soft">
                  {m.author === 'STAFF' && <Headset className="h-3.5 w-3.5 text-brand-600" aria-hidden />}
                  {m.authorName} <span className="font-normal text-ink-faint">· {when(m.createdAt)}</span>
                </p>
                <p className="whitespace-pre-wrap break-words text-sm text-ink">{m.body}</p>
              </div>
            </li>
          ),
        )}
      </ol>

      {error && (
        <Alert tone="error" className="mt-4">
          {error}
        </Alert>
      )}
      {t.canReply ? (
        <Card className="mt-5 p-5">
          <label htmlFor="reply" className="block text-sm font-bold text-ink">
            {t.status === 'RESOLVED' ? tt('Still need help? Reply to reopen it') : tt('Reply')}
          </label>
          <textarea id="reply" rows={4} maxLength={SUPPORT_MESSAGE_MAX} value={reply} onChange={(e) => setReply(e.target.value)} className={cx(TEXTAREA, 'mt-2')} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            {t.status !== 'RESOLVED' ? (
              <button type="button" disabled={!!busy} onClick={() => act('resolve', () => api.resolveSupportTicket(t.reference))} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-ink-soft underline hover:text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> {tt('My question is answered')}
              </button>
            ) : (
              <span />
            )}
            <Button variant="primary" disabled={reply.trim().length < 2} loading={busy === 'reply'} onClick={() => act('reply', () => api.replySupportTicket(t.reference, reply.trim()))}>
              <Send className="h-4 w-4" /> {tt('Send reply')}
            </Button>
          </div>
        </Card>
      ) : (
        <Alert tone="info" className="mt-5" action={<Link to={`/support/new${t.bookingReference ? `?booking=${t.bookingReference}` : ''}`} className="font-semibold underline">{tt('Open a new request')}</Link>}>
          {tt('This request is closed.')}
        </Alert>
      )}
    </div>
  );
}
