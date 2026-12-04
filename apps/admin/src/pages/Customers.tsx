/**
 * Customers (3.3): everyone who has booked plus registered accounts. Verification and account status,
 * bookings, payments, refunds and support history, and deactivating or reactivating an account.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BadgeCheck, Ban, CalendarDays, CreditCard, LifeBuoy, LogIn, Mail, Phone, Plane, Repeat, RotateCcw, ShieldOff, Ticket, Undo2, UserCheck, UserRound, Users, XCircle } from 'lucide-react';
import {
  ACCOUNT_REASON_MAX,
  ACCOUNT_REASON_MIN,
  PRODUCT_LABELS,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUS_STAFF_LABELS,
  type AdminCustomerPayment,
  type AdminCustomerRefund,
  type AdminCustomerRow,
  type AdminCustomerSupportTicket,
  type CustomerAccountInfo,
  type CustomerActivity,
  type ProductType,
  type SupportCategory,
  type SupportStatus,
  CONSENT_SOURCE_LABELS,
  SUPPRESSION_REASON_LABELS,
  type ConsentSource,
  type SuppressionReason,
} from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { ago, d, get, npr, post } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Pagination, Panel, SearchBox, StatCard, Status, Tabs, Tag } from '../ui';
import { bookingColumns } from './Bookings';
import type { BookingRow } from './Dashboard';
import { Gateway } from './Payments';

interface Detail {
  customer: AdminCustomerRow;
  account: CustomerAccountInfo | null;
  bookings: BookingRow[];
  payments: AdminCustomerPayment[];
  refunds: AdminCustomerRefund[];
  support: AdminCustomerSupportTicket[];
  activity: CustomerActivity[];
}

function Avatar({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  const initials = name.split(' ').map((w) => w[0]).slice(0, 2).join('');
  const hue = [...name].reduce((s, c) => s + c.charCodeAt(0), 0) % 4;
  const tones = ['bg-brand-100 text-brand-800', 'bg-marigold-100 text-marigold-700', 'bg-sky-100 text-sky-700', 'bg-rhodo-100 text-rhodo-700'];
  return <span className={cx('flex shrink-0 items-center justify-center rounded-full font-bold', tones[hue], size === 'lg' ? 'h-16 w-16 text-xl' : 'h-9 w-9 text-xs')}>{initials}</span>;
}

/** Registered / guest, and whether the account is deactivated. */
export function AccountTag({ c }: { c: Pick<AdminCustomerRow, 'accountStatus'> }) {
  if (c.accountStatus === 'GUEST') return <Tag tone="neutral">Guest</Tag>;
  if (c.accountStatus === 'DEACTIVATED') return <Tag tone="danger">Deactivated</Tag>;
  return <Tag tone="brand">Registered</Tag>;
}

/** Email and phone verification for a registered account; nothing for guests. */
function Verified({ c }: { c: Pick<AdminCustomerRow, 'emailVerified' | 'phoneVerified' | 'registered'> }) {
  if (!c.registered) return <span className="text-xs text-ink-faint">No account</span>;
  const dot = (ok: boolean | null, label: string) => (
    <span className={cx('inline-flex items-center gap-1 text-xs font-semibold', ok ? 'text-brand-700' : 'text-ink-faint')} title={`${label} ${ok ? 'verified' : 'not verified'}`}>
      {ok ? <BadgeCheck className="h-3.5 w-3.5" /> : <span className="h-3 w-3 rounded-full border border-line-strong" />}
      {label}
    </span>
  );
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {dot(c.emailVerified, 'Email')}
      {dot(c.phoneVerified, 'Phone')}
    </span>
  );
}

type Stats = { total: number; registered: number; repeat: number; verified: number; deactivated: number };

export function CustomersPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [data, setData] = useState<{ total: number; customers: AdminCustomerRow[]; stats?: Stats } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const page = Number(params.get('page') ?? 1);
  const seg = params.get('segment') ?? '';

  useEffect(() => {
    setData(null);
    setErr(null);
    const s = new URLSearchParams(params);
    s.set('pageSize', '20');
    get(`/customers?${s}`).then(setData).catch((e) => setErr(e.message));
  }, [params]);

  const st = data?.stats;
  return (
    <div>
      <PageHeader title="Customers" subtitle="Everyone who has booked with YatraHyve: registered members and guest bookers." />
      {st && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Customers" value={st.total.toLocaleString()} icon={<Users className="h-4 w-4" />} hint={params.get('q') || seg ? 'matching this view' : undefined} />
          <StatCard label="Registered accounts" value={st.registered.toLocaleString()} icon={<UserCheck className="h-4 w-4" />} tone="success" hint={`${st.verified.toLocaleString()} with a verified email`} />
          <StatCard label="Repeat bookers" value={st.repeat.toLocaleString()} icon={<Repeat className="h-4 w-4" />} tone="info" hint="2+ bookings" />
          <StatCard label="Deactivated" value={st.deactivated.toLocaleString()} icon={<ShieldOff className="h-4 w-4" />} tone="neutral" hint="can't sign in" />
        </div>
      )}
      <Panel flush>
        <div className="px-3 pt-1">
          <Tabs
            value={seg}
            onChange={(v) => setParams(v ? { segment: v, ...(params.get('q') ? { q: params.get('q')! } : {}) } : params.get('q') ? { q: params.get('q')! } : {})}
            tabs={[
              { value: '', label: 'All' },
              { value: 'registered', label: 'Registered' },
              { value: 'guest', label: 'Guest' },
              { value: 'frequent', label: 'Frequent (5+)' },
              { value: 'unverified', label: 'Unverified email' },
              { value: 'deactivated', label: 'Deactivated' },
            ]}
          />
        </div>
        <div className="border-b border-line p-3">
          <SearchBox value={q} onChange={setQ} onSubmit={() => setParams({ ...(seg ? { segment: seg } : {}), ...(q.trim() ? { q: q.trim() } : {}) })} placeholder="Name, email, phone, booking ref, PNR…" />
        </div>
        <ErrorNote msg={err} />
        {!data ? (
          err ? null : <Loading rows={8} />
        ) : (
          <>
            <DataTable
              rows={data.customers}
              rowKey={(c) => c.id}
              onRowClick={(c) => navigate(`/customers/${c.id}`)}
              cardTitle={(c) => c.name}
              empty={params.get('q') ? 'No customer matches that search.' : 'No customers in this view.'}
              columns={[
                { key: 'name', label: 'Customer', hideOnCard: true, sort: (c) => c.name, render: (c) => <span className="flex items-center gap-3"><Avatar name={c.name} /><span className="min-w-0"><span className="block font-bold text-ink">{c.name}</span><span className="block truncate text-xs text-ink-faint">{c.email}</span></span></span> },
                { key: 'phone', label: 'Phone', className: 'hidden lg:table-cell', render: (c) => <span className="text-xs text-ink-soft">{c.phone || '—'}</span> },
                { key: 'type', label: 'Account', render: (c) => <AccountTag c={c} /> },
                { key: 'ver', label: 'Verified', render: (c) => <Verified c={c} /> },
                { key: 'b', label: 'Bookings', className: 'text-center', sort: (c) => c.bookings, render: (c) => <span className="font-bold tabular">{c.bookings}</span> },
                { key: 'sup', label: 'Open support', className: 'hidden text-center xl:table-cell', sort: (c) => c.openSupportTickets, render: (c) => (c.openSupportTickets ? <Tag tone="warning">{c.openSupportTickets}</Tag> : <span className="text-ink-faint">—</span>) },
                { key: 'spent', label: 'Lifetime value', className: 'text-right', sort: (c) => c.totalSpent, render: (c) => <span className="font-semibold tabular">{npr(c.totalSpent)}</span> },
                { key: 'last', label: 'Last booking', className: 'hidden md:table-cell', sort: (c) => c.lastBookingAt ?? '', render: (c) => <span className="text-ink-soft">{c.lastBookingAt ? ago(c.lastBookingAt) : 'No bookings yet'}</span> },
              ]}
            />
            <Pagination page={page} pageSize={20} total={data.total} onPage={(p) => setParams({ ...Object.fromEntries(params), page: String(p) })} />
          </>
        )}
      </Panel>
    </div>
  );
}

const ACT_ICON: Record<string, typeof Plane> = { booking: Plane, payment: CreditCard, ticket: Ticket, cancel: XCircle, refund: Undo2, support: LifeBuoy, account: UserRound };
type DetailTab = 'bookings' | 'payments' | 'support' | 'account';

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAdmin();
  const [data, setData] = useState<Detail | null>(null);
  const [err, setErr] = useState<{ status?: number; message: string } | null>(null);
  const [tab, setTab] = useState<DetailTab>('bookings');
  const [action, setAction] = useState<'deactivate' | 'reactivate' | null>(null);
  useEffect(() => {
    setData(null);
    get<Detail>(`/customers/${id}`).then(setData).catch((e) => setErr({ status: e.status, message: e.message }));
  }, [id]);
  if (err && !data) return <ErrorNote msg={err.status === 404 ? 'Customer not found.' : err.message} />;
  if (!data) return <Loading rows={6} />;
  const c = data.customer;
  const a = data.account;
  const manage = can('customer.manage') && a;
  return (
    <div className="space-y-4">
      <PageHeader
        title={c.name}
        crumbs={[['Customers', '/customers'], [c.name]]}
        actions={
          manage &&
          (a.isActive ? (
            <Btn variant="secondary" onClick={() => setAction('deactivate')}>
              <Ban className="h-4 w-4" /> Deactivate account
            </Btn>
          ) : (
            <Btn onClick={() => setAction('reactivate')}>
              <RotateCcw className="h-4 w-4" /> Reactivate account
            </Btn>
          ))
        }
      />
      {a && !a.isActive && (
        <div className="flex items-start gap-3 rounded-xl border border-rhodo-100 bg-rhodo-50 px-4 py-3 text-sm text-rhodo-700" role="status">
          <ShieldOff className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <b>This account is deactivated.</b> The customer can't sign in. Their bookings are unaffected.
            {a.events[0]?.action === 'DEACTIVATE' && (
              <span className="block text-xs">
                {a.events[0].staffName}, {d(a.events[0].createdAt)}: “{a.events[0].reason}”
              </span>
            )}
          </span>
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-[360px_1fr]">
        <div className="space-y-4">
          <Panel>
            <div className="flex items-center gap-4">
              <Avatar name={c.name} size="lg" />
              <div className="min-w-0">
                <p className="text-lg font-extrabold text-ink">{c.name}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <AccountTag c={c} />
                  {c.openSupportTickets > 0 && <Tag tone="warning">{c.openSupportTickets} open support</Tag>}
                </div>
              </div>
            </div>
            <ul className="mt-5 space-y-2.5 text-sm">
              <li className="flex items-center gap-2 text-ink">
                <Mail className="h-4 w-4 shrink-0 text-ink-faint" /> <span className="min-w-0 truncate">{c.email}</span>
                {c.registered && <VerifiedMark ok={!!c.emailVerified} />}
              </li>
              <li className="flex items-center gap-2 text-ink">
                <Phone className="h-4 w-4 shrink-0 text-ink-faint" /> {c.phone || '—'}
                {c.registered && c.phone && <VerifiedMark ok={!!c.phoneVerified} />}
              </li>
              <li className="flex items-center gap-2 text-ink">
                <CalendarDays className="h-4 w-4 shrink-0 text-ink-faint" /> Customer since {c.createdAt ? d(c.createdAt) : '—'}
              </li>
              {a && (
                <li className="flex items-center gap-2 text-ink">
                  <LogIn className="h-4 w-4 shrink-0 text-ink-faint" /> {a.lastLoginAt ? `Last signed in ${ago(a.lastLoginAt)}` : 'Never signed in'}
                </li>
              )}
            </ul>
          </Panel>
          <div className="grid grid-cols-2 gap-3">
            <StatCard label="Bookings" value={c.bookings} />
            <StatCard label="Ticketed" value={c.ticketed} tone="success" />
            <StatCard label="Lifetime value" value={npr(c.totalSpent)} />
            <StatCard label="Top route" value={<span className="text-lg">{c.favouriteRoute ?? '—'}</span>} />
          </div>
          <Panel title="Customer activity">
            {data.activity.length === 0 ? (
              <p className="text-sm text-ink-faint">Nothing yet.</p>
            ) : (
              <ol className="relative space-y-4 border-l border-line pl-5">
                {data.activity.map((x, i) => {
                  const I = ACT_ICON[x.type] ?? Plane;
                  return (
                    <li key={i} className="relative">
                      <span className="absolute -left-[29px] flex h-6 w-6 items-center justify-center rounded-full bg-white ring-1 ring-line">
                        <I className="h-3 w-3 text-brand-600" />
                      </span>
                      <p className="text-sm text-ink">{x.text}</p>
                      <p className="text-xs text-ink-faint">{ago(x.at)}</p>
                    </li>
                  );
                })}
              </ol>
            )}
          </Panel>
        </div>
        <div className="min-w-0 space-y-3">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'bookings' as DetailTab, label: 'Bookings', count: data.bookings.length },
              { value: 'payments' as DetailTab, label: 'Payments & refunds', count: data.payments.length + data.refunds.length },
              { value: 'support' as DetailTab, label: 'Support', count: data.support.length },
              { value: 'account' as DetailTab, label: 'Account' },
            ]}
          />
          {tab === 'bookings' && (
            <Panel flush>
              {data.bookings.length ? (
                <DataTable rows={data.bookings} rowKey={(r) => r.reference} columns={bookingColumns.filter((x) => !['cust'].includes(x.key))} cardTitle={(r) => <Link to={`/bookings/${r.reference}`}>{r.reference}</Link>} />
              ) : (
                <EmptyNote>No bookings yet.</EmptyNote>
              )}
            </Panel>
          )}
          {tab === 'payments' && <PaymentsTab payments={data.payments} refunds={data.refunds} />}
          {tab === 'support' && <SupportTab rows={data.support} />}
          {tab === 'account' && <AccountTab c={c} a={a} />}
        </div>
      </div>
      {action && a && (
        <AccountAction
          action={action}
          customer={c}
          onClose={() => setAction(null)}
          onDone={(x) => {
            setData(x);
            setAction(null);
          }}
        />
      )}
    </div>
  );
}

function VerifiedMark({ ok }: { ok: boolean }) {
  return ok ? (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-700">
      <BadgeCheck className="h-3.5 w-3.5" /> Verified
    </span>
  ) : (
    <span className="ml-auto shrink-0 text-xs font-semibold text-ink-faint">Not verified</span>
  );
}

const productLabel = (p: string) => PRODUCT_LABELS[p as ProductType] ?? p;

function PaymentsTab({ payments, refunds }: { payments: AdminCustomerPayment[]; refunds: AdminCustomerRefund[] }) {
  return (
    <div className="space-y-4">
      <Panel title="Payments" subtitle="Every payment attempt on this customer's bookings" flush>
        {payments.length === 0 ? (
          <EmptyNote>No payments yet.</EmptyNote>
        ) : (
          <DataTable
            rows={payments}
            rowKey={(p) => p.id}
            cardTitle={(p) => <Link to={`/bookings/${p.bookingReference}`}>{p.bookingReference}</Link>}
            columns={[
              { key: 'at', label: 'Date', sort: (p) => p.createdAt, render: (p) => <span className="text-ink-soft">{d(p.createdAt)}</span> },
              { key: 'ref', label: 'Booking', hideOnCard: true, render: (p) => <Link className="font-mono font-bold text-brand-700" to={`/bookings/${p.bookingReference}`} onClick={(e) => e.stopPropagation()}>{p.bookingReference}</Link> },
              { key: 'prod', label: 'Product', className: 'hidden lg:table-cell', render: (p) => productLabel(p.productType) },
              { key: 'gw', label: 'Method', render: (p) => <Gateway code={p.gateway} /> },
              { key: 'st', label: 'Status', render: (p) => <span title={p.failureReason ?? undefined}><Status s={p.status} /></span> },
              { key: 'amt', label: 'Amount', className: 'text-right', sort: (p) => p.amount, render: (p) => <span className="font-semibold tabular">{npr(p.amount)}</span> },
            ]}
          />
        )}
      </Panel>
      <Panel title="Refunds" flush>
        {refunds.length === 0 ? (
          <EmptyNote>No refunds.</EmptyNote>
        ) : (
          <DataTable
            rows={refunds}
            rowKey={(r) => r.id}
            cardTitle={(r) => <Link to={`/bookings/${r.bookingReference}`}>{r.bookingReference}</Link>}
            columns={[
              { key: 'at', label: 'Raised', sort: (r) => r.createdAt, render: (r) => <span className="text-ink-soft">{d(r.createdAt)}</span> },
              { key: 'ref', label: 'Booking', hideOnCard: true, render: (r) => <Link className="font-mono font-bold text-brand-700" to={`/bookings/${r.bookingReference}`}>{r.bookingReference}</Link> },
              { key: 'reason', label: 'Reason', className: 'hidden lg:table-cell', render: (r) => <span className="text-ink-soft">{r.reason ?? '—'}</span> },
              { key: 'st', label: 'Status', render: (r) => <Status s={r.status} /> },
              { key: 'paid', label: 'Paid out', className: 'hidden md:table-cell', render: (r) => (r.processedAt ? d(r.processedAt) : '—') },
              { key: 'amt', label: 'Amount', className: 'text-right', sort: (r) => r.amount, render: (r) => <span className="font-semibold tabular">{npr(r.amount)}</span> },
            ]}
          />
        )}
      </Panel>
    </div>
  );
}

function SupportTab({ rows }: { rows: AdminCustomerSupportTicket[] }) {
  const navigate = useNavigate();
  return (
    <Panel title="Support requests" flush>
      {rows.length === 0 ? (
        <EmptyNote>No support requests.</EmptyNote>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(t) => t.id}
          onRowClick={(t) => navigate(`/support/${t.reference}`)}
          cardTitle={(t) => t.subject}
          columns={[
            { key: 'ref', label: 'Request', hideOnCard: true, render: (t) => <span><span className="block font-semibold text-ink">{t.subject}</span><span className="font-mono text-xs text-ink-faint">{t.reference}</span></span> },
            { key: 'cat', label: 'Category', className: 'hidden lg:table-cell', render: (t) => SUPPORT_CATEGORY_LABELS[t.category as SupportCategory] ?? t.category },
            { key: 'bk', label: 'Booking', className: 'hidden md:table-cell', render: (t) => (t.bookingReference ? <span className="font-mono text-xs">{t.bookingReference}</span> : '—') },
            { key: 'st', label: 'Status', render: (t) => <Tag tone={t.status === 'OPEN' ? 'warning' : t.status === 'PENDING_CUSTOMER' ? 'info' : 'neutral'}>{SUPPORT_STATUS_STAFF_LABELS[t.status as SupportStatus] ?? t.status}</Tag> },
            { key: 'at', label: 'Opened', sort: (t) => t.createdAt, render: (t) => <span className="text-ink-soft">{ago(t.createdAt)}</span> },
          ]}
        />
      )}
    </Panel>
  );
}

function AccountTab({ c, a }: { c: AdminCustomerRow; a: CustomerAccountInfo | null }) {
  if (!a)
    return (
      <Panel title="Account">
        <p className="text-sm text-ink-soft">{c.name} has only booked as a guest, so there's no account to verify or deactivate. Guest bookings are found by booking reference and email.</p>
      </Panel>
    );
  return (
    <div className="space-y-4">
      <Panel title="Account">
        <KV
          items={[
            ['Status', a.isActive ? <Tag tone="success">Active</Tag> : <Tag tone="danger">Deactivated</Tag>],
            ['Registered', d(a.registeredAt)],
            ['Email', a.emailVerifiedAt ? `Verified ${d(a.emailVerifiedAt)}` : 'Not verified'],
            ['Phone', !c.phone ? 'No phone number' : a.phoneVerifiedAt ? `Verified ${d(a.phoneVerifiedAt)}` : 'Not verified'],
            ['Last sign-in', a.lastLoginAt ? `${d(a.lastLoginAt)} (${ago(a.lastLoginAt)})` : 'Never'],
          ]}
        />
      </Panel>
      {a.marketing && (
        <Panel title="Marketing emails" subtitle="Consent is the customer's own choice; they change it in their account or from any campaign email.">
          <KV
            items={[
              ['Consent', a.marketing.consent ? <Tag tone="success">Agreed</Tag> : <Tag>Not agreed</Tag>],
              ['Suppression list', a.marketing.suppressed ? SUPPRESSION_REASON_LABELS[a.marketing.suppressed as SuppressionReason] ?? a.marketing.suppressed : 'Not listed'],
            ]}
          />
          {a.marketing.log.length > 0 && (
            <ol className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">
              {a.marketing.log.map((l, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2">
                  <span className="text-ink">
                    {l.granted ? 'Agreed' : 'Withdrew'} · {CONSENT_SOURCE_LABELS[l.source as ConsentSource] ?? l.source}
                    {l.wording && <span className="ml-1 text-xs text-ink-faint">(wording {l.wording})</span>}
                  </span>
                  <span className="text-xs text-ink-faint">{d(l.createdAt)}</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      )}
      <Panel title="Account history" subtitle="Deactivations and reactivations, newest first">
        {a.events.length === 0 ? (
          <p className="text-sm text-ink-faint">No changes to this account.</p>
        ) : (
          <ol className="space-y-3">
            {a.events.map((e) => (
              <li key={e.id} className="rounded-lg border border-line p-3 text-sm">
                <p className="font-semibold text-ink">
                  {e.action === 'DEACTIVATE' ? 'Deactivated' : 'Reactivated'} by {e.staffName}
                  <span className="ml-2 text-xs font-normal text-ink-faint">{d(e.createdAt)}</span>
                </p>
                <p className="mt-1 text-ink-soft">{e.reason}</p>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

function AccountAction({ action, customer, onClose, onDone }: { action: 'deactivate' | 'reactivate'; customer: AdminCustomerRow; onClose: () => void; onDone: (d: Detail) => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const off = action === 'deactivate';
  const ok = reason.trim().length >= ACCOUNT_REASON_MIN;
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      onDone(await post<Detail>(`/customers/${customer.id}/${action}`, { reason: reason.trim() }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={off ? 'Deactivate account' : 'Reactivate account'}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant={off ? 'danger' : 'primary'} onClick={submit} disabled={!ok} loading={busy}>
            {off ? 'Deactivate' : 'Reactivate'}
          </Btn>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="text-ink">
          {off ? (
            <>
              <b>{customer.name}</b> ({customer.email}) won't be able to sign in, and any device they're signed in on is signed out. Their bookings, tickets and refunds aren't affected, and they can still look up a booking by reference.
            </>
          ) : (
            <>
              <b>{customer.name}</b> will be able to sign in again with their existing password.
            </>
          )}
        </p>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-ink-soft">Reason (kept in the account history and audit log)</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={ACCOUNT_REASON_MAX}
            rows={4}
            className="w-full rounded-lg border border-line-strong p-2 text-sm text-ink"
            placeholder={off ? 'For example: repeated chargebacks reported by the bank' : 'For example: the bank confirmed the chargebacks were an error'}
            autoFocus
          />
          <span className="mt-1 block text-xs text-ink-faint">At least {ACCOUNT_REASON_MIN} characters.</span>
        </label>
        <ErrorNote msg={err} />
      </div>
    </Drawer>
  );
}
