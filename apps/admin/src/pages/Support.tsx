import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Bus, Headset, Lock, Mail, MessageSquare, Phone, Plane, Send, UserRound } from 'lucide-react';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUS_STAFF_LABELS,
  type SupportPriority,
  type SupportStatus,
  type SupportTicketDetail,
  type SupportTicketRow,
} from '@yatrahyve/shared';
import { ago, dt, d, get, npr, patch, post } from '../api';
import { useAdmin } from '../context';
import { Btn, cx, DataTable, ErrorNote, KV, Loading, PageHeader, Pagination, Panel, SearchBox, SelectSm, Status, Tabs, Tag, type Column } from '../ui';

const PRIORITY_TONE: Record<SupportPriority, 'danger' | 'warning' | 'neutral' | 'info'> = { URGENT: 'danger', HIGH: 'warning', NORMAL: 'neutral', LOW: 'info' };
const STATUS_TONE: Record<SupportStatus, 'warning' | 'info' | 'success' | 'neutral'> = { OPEN: 'warning', PENDING_CUSTOMER: 'info', RESOLVED: 'success', CLOSED: 'neutral' };

export const PriorityTag = ({ p }: { p: SupportPriority }) => <Tag tone={PRIORITY_TONE[p]}>{p === 'NORMAL' ? 'Normal' : p.charAt(0) + p.slice(1).toLowerCase()}</Tag>;
export const SupportStatusTag = ({ s }: { s: SupportStatus }) => <Tag tone={STATUS_TONE[s]}>{SUPPORT_STATUS_STAFF_LABELS[s]}</Tag>;

interface QueueResponse {
  rows: SupportTicketRow[];
  total: number;
  counts: Record<string, number>;
  page: number;
  pageSize: number;
}

const waiting = (t: SupportTicketRow) => (t.status === 'OPEN' && t.lastCustomerMessageAt ? ago(t.lastCustomerMessageAt) : '—');

export function SupportQueuePage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [data, setData] = useState<QueueResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const view = params.get('view') ?? 'active';
  const page = Number(params.get('page') ?? 1);

  useEffect(() => {
    setData(null);
    const s = new URLSearchParams();
    const status = { active: 'ACTIVE', mine: 'ACTIVE', unassigned: 'OPEN', resolved: 'RESOLVED', closed: 'CLOSED' }[view] ?? 'ACTIVE';
    s.set('status', status);
    if (view === 'mine') s.set('assigned', 'me');
    if (view === 'unassigned') s.set('assigned', 'unassigned');
    for (const k of ['category', 'priority', 'q', 'page']) if (params.get(k)) s.set(k, params.get(k)!);
    s.set('pageSize', '25');
    get<QueueResponse>(`/support/tickets?${s}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [params, view]);

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    if (k !== 'page') p.delete('page');
    setParams(p);
  };
  const c = data?.counts ?? {};

  const columns: Column<SupportTicketRow>[] = [
    {
      key: 'ticket',
      label: 'Request',
      render: (t) => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink">{t.subject}</p>
          <p className="text-xs text-ink-faint">
            <span className="font-mono">{t.reference}</span> · {SUPPORT_CATEGORY_LABELS[t.category]}
          </p>
        </div>
      ),
    },
    {
      key: 'customer',
      label: 'Customer',
      render: (t) => (
        <div className="min-w-0">
          <p className="truncate text-ink">{t.contactName}</p>
          <p className="truncate text-xs text-ink-faint">{t.contactEmail}</p>
        </div>
      ),
    },
    {
      key: 'booking',
      label: 'Booking',
      render: (t) =>
        t.bookingReference ? (
          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold">
            {t.productType === 'BUS' ? <Bus className="h-3.5 w-3.5 text-ink-faint" /> : <Plane className="h-3.5 w-3.5 text-ink-faint" />}
            {t.bookingReference}
          </span>
        ) : (
          <span className="text-ink-faint">—</span>
        ),
    },
    { key: 'priority', label: 'Priority', render: (t) => <PriorityTag p={t.priority} /> },
    { key: 'status', label: 'Status', render: (t) => <SupportStatusTag s={t.status} /> },
    { key: 'waiting', label: 'Waiting', render: (t) => <span className={cx('text-xs', t.status === 'OPEN' && 'font-semibold text-ink')}>{waiting(t)}</span>, hideOnCard: true },
    { key: 'assignee', label: 'Assignee', render: (t) => <span className="text-xs">{t.assignedTo?.name ?? <span className="text-marigold-700">Unassigned</span>}</span> },
  ];

  return (
    <div>
      <PageHeader title="Support" subtitle="Customer requests, most urgent first, then whoever has waited longest. Replies are emailed to the customer; internal notes are not." />
      <Panel flush>
        <div className="px-4 pt-2">
          <Tabs
            value={view}
            onChange={(v) => setParams(new URLSearchParams(v === 'active' ? {} : { view: v }))}
            tabs={[
              { value: 'active', label: 'Active', count: (c.OPEN ?? 0) + (c.PENDING_CUSTOMER ?? 0) },
              { value: 'mine', label: 'Mine', count: c.mine },
              { value: 'unassigned', label: 'Unassigned', count: c.unassigned },
              { value: 'resolved', label: 'Resolved', count: c.RESOLVED },
              { value: 'closed', label: 'Closed', count: c.CLOSED },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <SearchBox value={q} onChange={setQ} onSubmit={() => set('q', q.trim())} placeholder="Reference, booking, email, subject" />
          <SelectSm label="Category" value={params.get('category') ?? ''} onChange={(v) => set('category', v)}>
            <option value="">All categories</option>
            {SUPPORT_CATEGORIES.map((x) => (
              <option key={x} value={x}>
                {SUPPORT_CATEGORY_LABELS[x]}
              </option>
            ))}
          </SelectSm>
          <SelectSm label="Priority" value={params.get('priority') ?? ''} onChange={(v) => set('priority', v)}>
            <option value="">Any priority</option>
            {SUPPORT_PRIORITIES.map((x) => (
              <option key={x} value={x}>
                {x.charAt(0) + x.slice(1).toLowerCase()}
              </option>
            ))}
          </SelectSm>
        </div>
        <ErrorNote msg={err} />
        {!data ? (
          <div className="p-4">
            <Loading />
          </div>
        ) : (
          <>
            <DataTable
              rows={data.rows}
              columns={columns}
              rowKey={(t) => t.reference}
              onRowClick={(t) => navigate(`/support/${t.reference}`)}
              cardTitle={(t) => t.subject}
              empty={<p className="p-8 text-center text-sm text-ink-faint">No requests here.</p>}
            />
            <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={(p) => set('page', String(p))} />
          </>
        )}
      </Panel>
    </div>
  );
}

export function SupportTicketPage() {
  const { ref = '' } = useParams();
  const { can, admin } = useAdmin();
  const [t, setT] = useState<SupportTicketDetail | null>(null);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [after, setAfter] = useState<'PENDING_CUSTOMER' | 'RESOLVED'>('PENDING_CUSTOMER');
  const [busy, setBusy] = useState<string | null>(null);
  const manage = can('support.ticket.manage');

  useEffect(() => {
    get<{ ticket: SupportTicketDetail }>(`/support/tickets/${ref}`)
      .then((r) => setT(r.ticket))
      .catch((e) => setErr(e.message));
    get<{ staff: { id: string; name: string }[] }>('/support/staff')
      .then((r) => setStaff(r.staff))
      .catch(() => undefined);
  }, [ref]);

  const run = async (name: string, fn: () => Promise<{ ticket: SupportTicketDetail }>) => {
    setBusy(name);
    setErr(null);
    try {
      setT((await fn()).ticket);
      if (name === 'send') setBody('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const update = (b: Record<string, unknown>) => run('update', () => patch(`/support/tickets/${ref}`, b));

  if (!t) return err ? <ErrorNote msg={err} /> : <Loading />;
  const closed = t.status === 'CLOSED';

  return (
    <div>
      <PageHeader
        crumbs={[['Support', '/support'], [t.reference]]}
        title={t.subject}
        subtitle={`${SUPPORT_CATEGORY_LABELS[t.category]} · opened ${dt(t.createdAt)}`}
        actions={
          <div className="flex items-center gap-2">
            <PriorityTag p={t.priority} />
            <SupportStatusTag s={t.status} />
          </div>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <Panel title="Conversation" subtitle="Grey notes are internal and never sent to the customer.">
            <ol className="space-y-3">
              {t.messages.map((m) => (
                <li
                  key={m.id}
                  className={cx(
                    'rounded-xl px-4 py-3 ring-1',
                    m.author === 'CUSTOMER' ? 'bg-white ring-line' : m.internal ? 'bg-mist ring-line' : m.author === 'SYSTEM' ? 'bg-cloud ring-line' : 'bg-brand-50 ring-brand-100',
                  )}
                >
                  <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                    {m.author === 'CUSTOMER' ? <UserRound className="h-3.5 w-3.5" /> : m.internal ? <Lock className="h-3.5 w-3.5" /> : <Headset className="h-3.5 w-3.5 text-brand-600" />}
                    <b className="text-ink">{m.authorName}</b>
                    {m.internal && <Tag>Internal note</Tag>}
                    <span>{dt(m.createdAt)}</span>
                  </p>
                  <p className="whitespace-pre-wrap break-words text-sm text-ink">{m.body}</p>
                </li>
              ))}
            </ol>
          </Panel>

          {manage && (
            <Panel title={internal || closed ? 'Internal note' : `Reply to ${t.contactName}`}>
              <div className="mb-3 flex gap-1" role="radiogroup" aria-label="Message type">
                {[
                  { v: false, label: 'Reply to customer', Icon: Send, disabled: closed },
                  { v: true, label: 'Internal note', Icon: Lock, disabled: false },
                ].map(({ v, label, Icon, disabled }) => (
                  <button
                    key={label}
                    role="radio"
                    aria-checked={(internal || closed) === v}
                    disabled={disabled}
                    onClick={() => setInternal(v)}
                    className={cx('inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-40', (internal || closed) === v ? 'bg-brand-700 text-white' : 'text-ink-soft hover:bg-mist')}
                  >
                    <Icon className="h-3.5 w-3.5" /> {label}
                  </button>
                ))}
              </div>
              <label htmlFor="msg" className="sr-only">
                Message
              </label>
              <textarea
                id="msg"
                rows={5}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={internal || closed ? 'Visible to staff only' : `Emailed to ${t.contactEmail}`}
                className={cx('w-full rounded-lg border p-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100', internal || closed ? 'border-line bg-mist' : 'border-line-strong bg-white')}
              />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                {!(internal || closed) ? (
                  <SelectSm label="Status after sending" value={after} onChange={(v) => setAfter(v as typeof after)}>
                    <option value="PENDING_CUSTOMER">Then wait for customer</option>
                    <option value="RESOLVED">Then mark resolved</option>
                  </SelectSm>
                ) : (
                  <span className="text-xs text-ink-faint">Not sent to the customer.</span>
                )}
                <Btn
                  disabled={body.trim().length < 2}
                  loading={busy === 'send'}
                  onClick={() => run('send', () => post(`/support/tickets/${ref}/messages`, internal || closed ? { body: body.trim(), internal: true } : { body: body.trim(), internal: false, status: after }))}
                >
                  {internal || closed ? <Lock className="h-4 w-4" /> : <Send className="h-4 w-4" />} {internal || closed ? 'Add note' : 'Send reply'}
                </Btn>
              </div>
            </Panel>
          )}
          <ErrorNote msg={err} />
        </div>

        <aside className="space-y-4">
          <Panel title="Ticket">
            <div className="space-y-3 text-sm">
              <label className="block">
                <span className="text-xs font-semibold text-ink-faint">Assignee</span>
                <select
                  disabled={!manage || busy === 'update'}
                  value={t.assignedTo?.id ?? ''}
                  onChange={(e) => update({ assignedTo: e.target.value || null })}
                  className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-white px-2 text-sm"
                >
                  <option value="">Unassigned</option>
                  {[...staff, ...(t.assignedTo && !staff.some((s) => s.id === t.assignedTo!.id) ? [t.assignedTo] : [])].map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.id === admin.id ? ' (me)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-ink-faint">Priority</span>
                <select disabled={!manage || busy === 'update'} value={t.priority} onChange={(e) => update({ priority: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-white px-2 text-sm">
                  {SUPPORT_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p.charAt(0) + p.slice(1).toLowerCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-ink-faint">Status</span>
                <select disabled={!manage || closed || busy === 'update'} value={t.status} onChange={(e) => update({ status: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-white px-2 text-sm">
                  {(Object.keys(SUPPORT_STATUS_STAFF_LABELS) as SupportStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {SUPPORT_STATUS_STAFF_LABELS[s]}
                    </option>
                  ))}
                </select>
                {!closed && <span className="mt-1 block text-xs text-ink-faint">Closing is final: the customer can no longer reply.</span>}
              </label>
              {!t.assignedTo && manage && (
                <Btn variant="secondary" size="sm" loading={busy === 'update'} onClick={() => update({ assignedTo: admin.id })}>
                  Assign to me
                </Btn>
              )}
              <KV
                cols={1}
                items={[
                  ['First response', t.firstResponseAt ? dt(t.firstResponseAt) : <span className="text-marigold-700">Not yet</span>],
                  ['Last customer message', t.lastCustomerMessageAt ? `${dt(t.lastCustomerMessageAt)} (${ago(t.lastCustomerMessageAt)})` : '—'],
                ]}
              />
            </div>
          </Panel>
          <Panel title="Customer">
            <div className="space-y-1.5 text-sm text-ink-soft">
              <p className="flex items-center gap-2 font-semibold text-ink">
                <UserRound className="h-4 w-4 text-ink-faint" /> {t.contactName}
              </p>
              <p className="flex items-center gap-2 break-all">
                <Mail className="h-4 w-4 shrink-0 text-ink-faint" /> {t.contactEmail}
              </p>
              {t.contactPhone && (
                <p className="flex items-center gap-2">
                  <Phone className="h-4 w-4 text-ink-faint" /> {t.contactPhone}
                </p>
              )}
              {t.customerId && can('customer.view') && (
                <Link to={`/customers/${t.customerId}`} className="inline-block pt-1 text-xs font-bold text-brand-700">
                  Customer profile →
                </Link>
              )}
            </div>
          </Panel>
          {t.booking && (
            <Panel title="Booking">
              <div className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <Link to={`/bookings/${t.booking.reference}`} className="inline-flex items-center gap-1.5 font-mono font-bold text-brand-700">
                    {t.booking.productType === 'BUS' ? <Bus className="h-4 w-4" /> : <Plane className="h-4 w-4" />}
                    {t.booking.reference}
                  </Link>
                  <Status s={t.booking.status} label={t.booking.statusLabel} />
                </div>
                <KV
                  cols={1}
                  items={[
                    ['Route', t.booking.route ?? '—'],
                    ['Travel date', t.booking.travelDate ? d(t.booking.travelDate) : '—'],
                    ['Total', npr(t.booking.totalAmount)],
                  ]}
                />
              </div>
            </Panel>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Support requests about one booking, on the booking page (2.4). */
export function BookingSupportPanel({ reference }: { reference: string }) {
  const [rows, setRows] = useState<SupportTicketRow[] | null>(null);
  const { can } = useAdmin();
  useEffect(() => {
    if (!can('support.ticket.view')) return;
    get<QueueResponse>(`/support/tickets?booking=${reference}`)
      .then((r) => setRows(r.rows))
      .catch(() => setRows([]));
  }, [reference, can]);
  if (!can('support.ticket.view') || !rows?.length) return null;
  return (
    <Panel title={<span className="inline-flex items-center gap-1.5"><MessageSquare className="h-4 w-4 text-brand-600" /> Support requests</span>}>
      <ul className="space-y-2 text-sm">
        {rows.map((t) => (
          <li key={t.reference}>
            <Link to={`/support/${t.reference}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-mist">
              <span className="min-w-0 truncate">
                <span className="font-mono text-xs text-ink-faint">{t.reference}</span> {t.subject}
              </span>
              <SupportStatusTag s={t.status} />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
