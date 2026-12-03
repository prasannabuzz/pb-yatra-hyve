import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowUpCircle, Bus, Gauge, Headset, Link2, Lock, Mail, MessageSquare, Phone, Plane, Send, UserRound } from 'lucide-react';
import {
  ESCALATION_LABELS,
  REFUND_STATUS_LABELS,
  SLA_STATE_LABELS,
  type EscalationLevel,
  type RefundStatus,
  type SlaTimer,
  type SupportCategory,
  type SupportTicketChip,
  type SlaPolicyView,
  type SlaReport,
  type SlaReportMetrics,
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUS_STAFF_LABELS,
  type SupportPriority,
  type SupportStatus,
  type SupportTicketDetail,
  type SupportTicketRow,
} from '@yatrahyve/shared';
import { ago, dt, d, get, npr, patch, post, put } from '../api';
import { useAdmin } from '../context';
import { Btn, cx, DataTable, Drawer, ErrorNote, KV, Loading, PageHeader, Pagination, Panel, SearchBox, SelectSm, StatCard, Status, Tabs, Tag, type Column } from '../ui';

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

const SLA_TONE = { ON_TRACK: 'neutral', AT_RISK: 'warning', BREACHED: 'danger', MET: 'success', MISSED: 'danger', PAUSED: 'info', NOT_APPLICABLE: 'neutral' } as const;
const left = (m: number) => {
  const a = Math.abs(m);
  const txt = a >= 1440 ? `${Math.floor(a / 1440)}d ${Math.floor((a % 1440) / 60)}h` : a >= 60 ? `${Math.floor(a / 60)}h ${a % 60}m` : `${a}m`;
  return m < 0 ? `${txt} over` : `${txt} left`;
};
/** One SLA timer: state plus time left or overdue. */
export function SlaBadge({ label, t }: { label?: string; t: SlaTimer }) {
  if (t.state === 'NOT_APPLICABLE') return label ? null : <span className="text-xs text-ink-faint">—</span>;
  return (
    <span className="inline-flex items-center gap-1 text-xs">
      {label && <span className="text-ink-faint">{label}</span>}
      <Tag tone={SLA_TONE[t.state]}>{t.minutesLeft != null ? left(t.minutesLeft) : SLA_STATE_LABELS[t.state].replace(' (waiting for customer)', '')}</Tag>
    </span>
  );
}
/** The timer that matters now: first response until answered, then resolution. */
const liveTimer = (t: SupportTicketRow) => (t.sla.firstResponse.minutesLeft != null ? { label: 'Reply', t: t.sla.firstResponse } : { label: 'Resolve', t: t.sla.resolution });
export const EscalationTag = ({ level }: { level: EscalationLevel }) => (level > 0 ? <Tag tone={level === 2 ? 'danger' : 'warning'}>↑ {ESCALATION_LABELS[level]}</Tag> : null);

/** Support requests on a cancellation or refund row (3.6). */
export function TicketChips({ tickets }: { tickets: SupportTicketChip[] }) {
  if (!tickets.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {tickets.map((t) => (
        <Link key={t.reference} to={`/support/${t.reference}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 rounded-md bg-mist px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-700 hover:bg-brand-50">
          <MessageSquare className="h-3 w-3" /> {t.reference}
          {t.status === 'CLOSED' || t.status === 'RESOLVED' ? <span className="font-sans font-normal text-ink-faint">· {SUPPORT_STATUS_STAFF_LABELS[t.status].toLowerCase()}</span> : null}
          {t.escalationLevel > 0 && <ArrowUpCircle className="h-3 w-3 text-marigold-700" aria-label="Escalated" />}
        </Link>
      ))}
    </span>
  );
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
    const status = { active: 'ACTIVE', mine: 'ACTIVE', unassigned: 'OPEN', resolved: 'RESOLVED', closed: 'CLOSED' }[view];
    if (status) s.set('status', status);
    if (view === 'escalated') s.set('escalated', '1');
    if (view === 'overdue') s.set('overdue', '1');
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
          <p className="flex items-center gap-1.5 truncate font-semibold text-ink">
            <span className="truncate">{t.subject}</span> <EscalationTag level={t.escalationLevel} />
          </p>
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
    {
      key: 'sla',
      label: 'SLA',
      render: (t) => {
        const x = liveTimer(t);
        return <SlaBadge label={x.label} t={x.t} />;
      },
    },
    { key: 'waiting', label: 'Waiting', render: (t) => <span className={cx('text-xs', t.status === 'OPEN' && 'font-semibold text-ink')}>{waiting(t)}</span>, hideOnCard: true },
    { key: 'assignee', label: 'Assignee', render: (t) => <span className="text-xs">{t.assignedTo?.name ?? <span className="text-marigold-700">Unassigned</span>}</span> },
  ];

  return (
    <div>
      <PageHeader
        title="Support"
        subtitle="Escalated requests first, then by priority and whoever has waited longest. Replies are emailed to the customer; internal notes are not."
        actions={
          <Link to="/support/sla" className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-3 text-sm font-semibold text-ink hover:bg-mist">
            <Gauge className="h-4 w-4" /> SLAs & reporting
          </Link>
        }
      />
      <Panel flush>
        <div className="px-4 pt-2">
          <Tabs
            value={view}
            onChange={(v) => setParams(new URLSearchParams(v === 'active' ? {} : { view: v }))}
            tabs={[
              { value: 'active', label: 'Active', count: (c.OPEN ?? 0) + (c.PENDING_CUSTOMER ?? 0) },
              { value: 'mine', label: 'Mine', count: c.mine },
              { value: 'unassigned', label: 'Unassigned', count: c.unassigned },
              { value: 'escalated', label: 'Escalated', count: c.escalated },
              { value: 'overdue', label: 'Overdue', count: c.overdue },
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
          <div className="flex flex-wrap items-center gap-2">
            <EscalationTag level={t.escalationLevel} />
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
          <Panel title="SLA" subtitle="The resolution clock stops while we wait for the customer.">
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-ink-soft">First response</span>
                <SlaBadge t={t.sla.firstResponse} />
              </div>
              {t.sla.firstResponse.dueAt && t.sla.firstResponse.state !== 'NOT_APPLICABLE' && <p className="text-right text-xs text-ink-faint">due {dt(t.sla.firstResponse.dueAt)}</p>}
              <div className="flex items-center justify-between gap-2">
                <span className="text-ink-soft">Resolution</span>
                <SlaBadge t={t.sla.resolution} />
              </div>
              {t.sla.resolution.dueAt && <p className="text-right text-xs text-ink-faint">due {dt(t.sla.resolution.dueAt)}</p>}
              {t.openedByStaff && <p className="text-xs text-ink-faint">Opened by {t.openedByStaff}, so there is no first-response target.</p>}
            </div>
          </Panel>
          <EscalationPanel t={t} onChange={setT} />
          {(t.links.cancellation || t.links.refund) && (
            <Panel title={<span className="inline-flex items-center gap-1.5"><Link2 className="h-4 w-4 text-brand-600" /> Linked</span>}>
              <div className="space-y-2 text-sm">
                {t.links.cancellation && (
                  <Link to="/cancellations" className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-mist">
                    <span>Cancellation request{t.links.cancellation.reason ? `: ${t.links.cancellation.reason}` : ''}</span>
                    <Status s={t.links.cancellation.status} />
                  </Link>
                )}
                {t.links.refund && (
                  <Link to="/refunds" className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-mist">
                    <span>Refund {npr(t.links.refund.amount)}</span>
                    <Tag tone="info">{REFUND_STATUS_LABELS[t.links.refund.status as RefundStatus] ?? t.links.refund.status}</Tag>
                  </Link>
                )}
              </div>
            </Panel>
          )}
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

// ================================================================ 3.6: escalation

function EscalationPanel({ t, onChange }: { t: SupportTicketDetail; onChange: (t: SupportTicketDetail) => void }) {
  const { can } = useAdmin();
  const [level, setLevel] = useState<EscalationLevel>(t.escalationLevel);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setLevel(t.escalationLevel), [t.escalationLevel]);
  const raise = can('support.ticket.manage');
  const lower = can('support.supervise');
  const allowed = (l: EscalationLevel) => l === t.escalationLevel || (l > t.escalationLevel ? raise : lower);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ ticket: SupportTicketDetail }>(`/support/tickets/${t.reference}/escalate`, { level, reason: reason.trim() });
      setReason('');
      onChange(r.ticket);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={<span className="inline-flex items-center gap-1.5"><ArrowUpCircle className="h-4 w-4 text-brand-600" /> Escalation</span>}>
      <div className="space-y-3 text-sm">
        <p>
          Now with: <b>{ESCALATION_LABELS[t.escalationLevel]}</b>
        </p>
        {t.status !== 'CLOSED' && (raise || lower) && (
          <>
            <label className="block">
              <span className="text-xs font-semibold text-ink-faint">Move to</span>
              <select value={level} onChange={(e) => setLevel(Number(e.target.value) as EscalationLevel)} className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-white px-2 text-sm">
                {([0, 1, 2] as EscalationLevel[]).map((l) => (
                  <option key={l} value={l} disabled={!allowed(l)}>
                    {ESCALATION_LABELS[l]}
                    {l === t.escalationLevel ? ' (now)' : !allowed(l) ? ' (supervisor only)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {level !== t.escalationLevel && (
              <>
                <label className="block">
                  <span className="text-xs font-semibold text-ink-faint">Why</span>
                  <textarea rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-lg border border-line-strong p-2 text-sm" />
                </label>
                <Btn size="sm" onClick={submit} loading={busy} disabled={reason.trim().length < 5}>
                  {level > t.escalationLevel ? 'Escalate' : 'Lower escalation'}
                </Btn>
              </>
            )}
            <ErrorNote msg={err} />
          </>
        )}
        {t.escalations.length > 0 && (
          <ol className="space-y-1.5 border-l-2 border-line pl-3 text-xs">
            {t.escalations.map((e, i) => (
              <li key={i}>
                <p className="font-semibold text-ink">
                  {ESCALATION_LABELS[e.fromLevel]} → {ESCALATION_LABELS[e.toLevel]}
                </p>
                <p className="text-ink-soft">
                  {e.actorName} · {dt(e.at)} · {e.reason}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Panel>
  );
}

// ================================================================ 3.6: message the customer (from a cancellation or refund)

export function MessageCustomerDrawer({
  open,
  bookingReference,
  category,
  subject: initialSubject,
  link,
  onClose,
  onSent,
}: {
  open: boolean;
  bookingReference: string;
  category: SupportCategory;
  subject: string;
  link?: { cancellationId?: string; refundId?: string };
  onClose: () => void;
  onSent: (reference: string) => void;
}) {
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setSubject(initialSubject);
    setBody('');
    setErr(null);
  }, [open, initialSubject]);
  if (!open) return null;
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ ticket: SupportTicketDetail }>('/support/tickets', { bookingReference, category, subject: subject.trim(), message: body.trim(), ...link });
      onSent(r.ticket.reference);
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
      title={`Message the customer · ${bookingReference}`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={send} loading={busy} disabled={subject.trim().length < 3 || body.trim().length < 2}>
            <Send className="h-4 w-4" /> Send
          </Btn>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <ErrorNote msg={err} />
        <p className="text-ink-soft">This opens a support request and emails it to the booking's contact. Their reply comes back to the support queue, and the request is assigned to you.</p>
        <label className="block">
          <span className="mb-1 block font-semibold text-ink">Subject</span>
          <input value={subject} maxLength={140} onChange={(e) => setSubject(e.target.value)} className="h-10 w-full rounded-lg border border-line-strong px-3" />
        </label>
        <label className="block">
          <span className="mb-1 block font-semibold text-ink">Message</span>
          <textarea rows={7} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} className="w-full rounded-lg border border-line-strong p-3" />
        </label>
      </div>
    </Drawer>
  );
}

// ================================================================ 3.6: SLA targets and reporting

const nepalToday = (offset = 0) => new Date(Date.now() + 5.75 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);
const pct = (r: number | null) => (r == null ? '—' : `${Math.round(r * 100)}%`);
const mins = (m: number | null) => (m == null ? '—' : m >= 1440 ? `${(m / 1440).toFixed(1)} d` : m >= 60 ? `${(m / 60).toFixed(1)} h` : `${m} min`);
const rateTone = (r: number | null) => (r == null ? 'neutral' : r >= 0.9 ? 'success' : r >= 0.75 ? 'warning' : 'danger');

export function SupportSlaPage() {
  const { can } = useAdmin();
  const [from, setFrom] = useState(nepalToday(-29));
  const [to, setTo] = useState(nepalToday());
  const [r, setR] = useState<SlaReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const load = () => {
    setR(null);
    get<{ report: SlaReport }>(`/support/sla-report?from=${from}&to=${to}`)
      .then((x) => setR(x.report))
      .catch((e) => setErr(e.message));
  };
  useEffect(load, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const metricCols = <T extends SlaReportMetrics>(first: Column<T>): Column<T>[] => [
    first,
    { key: 'n', label: 'Opened', render: (x) => x.created, className: 'text-right', sort: (x) => x.created },
    { key: 'fr', label: 'First reply on time', render: (x) => <Tag tone={rateTone(x.firstResponseRate)}>{pct(x.firstResponseRate)}</Tag>, sort: (x) => x.firstResponseRate ?? -1 },
    { key: 'frm', label: 'Median first reply', render: (x) => mins(x.medianFirstResponseMinutes), className: 'text-right' },
    { key: 'rs', label: 'Resolved on time', render: (x) => <Tag tone={rateTone(x.resolutionRate)}>{pct(x.resolutionRate)}</Tag>, sort: (x) => x.resolutionRate ?? -1 },
    { key: 'rsm', label: 'Median time to resolve', render: (x) => mins(x.medianResolutionMinutes), className: 'text-right', hideOnCard: true },
    { key: 'e', label: 'Escalated', render: (x) => x.escalated, className: 'text-right' },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        crumbs={[['Support', '/support'], ['SLAs & reporting']]}
        title="SLAs & reporting"
        subtitle="Targets run on calendar time (24/7), from when the request was opened. The resolution clock stops while we wait for the customer."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-semibold text-ink-soft">
              From
              <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="mt-1 block h-9 rounded-lg border border-line-strong px-2 text-sm text-ink" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              To
              <input type="date" value={to} min={from} max={nepalToday()} onChange={(e) => e.target.value && setTo(e.target.value)} className="mt-1 block h-9 rounded-lg border border-line-strong px-2 text-sm text-ink" />
            </label>
          </div>
        }
      />
      <ErrorNote msg={err} />
      {!r ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="First reply on time" value={pct(r.totals.firstResponseRate)} hint={`median ${mins(r.totals.medianFirstResponseMinutes)}`} tone={rateTone(r.totals.firstResponseRate)} />
            <StatCard label="Resolved on time" value={pct(r.totals.resolutionRate)} hint={`median ${mins(r.totals.medianResolutionMinutes)}`} tone={rateTone(r.totals.resolutionRate)} />
            <StatCard label="Opened in period" value={r.totals.created} hint={`${r.totals.escalated} escalated · ${r.totals.reopened} reopened · ${r.totals.autoClosed} auto-closed`} />
            <StatCard
              label="Overdue now"
              value={r.now.firstResponseOverdue + r.now.resolutionOverdue}
              hint={`${r.now.atRisk} due soon · ${r.now.paused} waiting for customer`}
              tone={r.now.firstResponseOverdue + r.now.resolutionOverdue ? 'danger' : 'success'}
              icon={<AlertTriangle className="h-5 w-5" />}
              to="/support?view=overdue"
            />
          </div>
          <Panel title="Open requests by escalation level">
            <div className="flex flex-wrap gap-2 text-sm">
              {([0, 1, 2] as EscalationLevel[]).map((l) => (
                <span key={l} className="rounded-lg border border-line px-3 py-1.5">
                  {ESCALATION_LABELS[l]}: <b>{r.now.byLevel[l]}</b>
                </span>
              ))}
              <Link to="/support?view=escalated" className="self-center text-xs font-semibold text-brand-700">
                Open the escalated list →
              </Link>
            </div>
          </Panel>
          <Panel title="By priority" flush>
            <DataTable rows={r.byPriority} rowKey={(x) => x.priority} columns={metricCols<SlaReport['byPriority'][number]>({ key: 'p', label: 'Priority', render: (x) => <PriorityTag p={x.priority} /> })} />
          </Panel>
          <Panel title="By category" flush>
            <DataTable rows={r.byCategory} rowKey={(x) => x.category} empty={<p className="p-6 text-center text-sm text-ink-faint">No requests in this period.</p>} columns={metricCols<SlaReport['byCategory'][number]>({ key: 'c', label: 'Category', render: (x) => SUPPORT_CATEGORY_LABELS[x.category] })} />
          </Panel>
          <Panel title="By assignee" subtitle="Who the request is assigned to now." flush>
            <DataTable rows={r.byAgent} rowKey={(x) => x.staffId ?? 'none'} empty={<p className="p-6 text-center text-sm text-ink-faint">No requests in this period.</p>} columns={metricCols<SlaReport['byAgent'][number]>({ key: 'a', label: 'Assignee', render: (x) => <span className="font-semibold">{x.name}</span> })} />
          </Panel>
          <Panel
            title="Targets"
            subtitle={`Changes apply to requests opened or re-prioritised afterwards. Resolved requests close after ${r.autoCloseDays ? `${r.autoCloseDays} days with no reply` : 'never (auto-close is off)'}.`}
            actions={
              can('support.supervise') && !editing ? (
                <Btn variant="secondary" size="sm" onClick={() => setEditing(true)}>
                  Edit targets
                </Btn>
              ) : undefined
            }
          >
            {editing ? (
              <SlaEditor
                policies={r.policies}
                onCancel={() => setEditing(false)}
                onSaved={() => {
                  setEditing(false);
                  load();
                }}
              />
            ) : (
              <KV cols={2} items={r.policies.map((p) => [<PriorityTag key={p.priority} p={p.priority} />, `first reply ${mins(p.firstResponseMinutes)} · resolve ${mins(p.resolutionMinutes)}${p.updatedByName ? ` · set by ${p.updatedByName}` : ''}`])} />
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

function SlaEditor({ policies, onCancel, onSaved }: { policies: SlaPolicyView[]; onCancel: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState(policies.map((p) => ({ priority: p.priority, fr: String(p.firstResponseMinutes), rs: String(p.resolutionMinutes) })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const valid = rows.every((x) => /^\d+$/.test(x.fr) && /^\d+$/.test(x.rs));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await put('/support/sla', { policies: rows.map((x) => ({ priority: x.priority, firstResponseMinutes: Number(x.fr), resolutionMinutes: Number(x.rs) })) });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <ErrorNote msg={err} />
      <div className="grid gap-3 sm:grid-cols-2">
        {rows.map((x, i) => (
          <fieldset key={x.priority} className="rounded-xl border border-line p-3">
            <legend className="px-1">
              <PriorityTag p={x.priority} />
            </legend>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <label>
                <span className="text-xs font-semibold text-ink-faint">First reply (min)</span>
                <input inputMode="numeric" value={x.fr} onChange={(e) => setRows(rows.map((y, j) => (j === i ? { ...y, fr: e.target.value.trim() } : y)))} className="mt-1 h-9 w-full rounded-lg border border-line-strong px-2" />
              </label>
              <label>
                <span className="text-xs font-semibold text-ink-faint">Resolve (min)</span>
                <input inputMode="numeric" value={x.rs} onChange={(e) => setRows(rows.map((y, j) => (j === i ? { ...y, rs: e.target.value.trim() } : y)))} className="mt-1 h-9 w-full rounded-lg border border-line-strong px-2" />
              </label>
            </div>
          </fieldset>
        ))}
      </div>
      <p className="text-xs text-ink-faint">More urgent priorities can't have longer targets than less urgent ones.</p>
      <div className="flex gap-2">
        <Btn onClick={save} loading={busy} disabled={!valid}>
          Save targets
        </Btn>
        <Btn variant="secondary" onClick={onCancel}>
          Cancel
        </Btn>
      </div>
    </div>
  );
}
