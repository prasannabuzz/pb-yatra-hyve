import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Banknote, CheckCircle2, Download, FileText, Landmark, Upload } from 'lucide-react';
import {
  RECEIVABLE_BUCKETS,
  RECON_EXCEPTION_LABELS,
  REFUND_STATUS_LABELS,
  SETTLEMENT_LINE_MATCH_LABELS,
  readSettlementCsv,
  type AdminRefundRow,
  type InvoiceKind,
  type InvoiceView,
  type ReceivablesView,
  type ReconciliationView,
  type RefundCounts,
  type RefundStatus,
  type SettlementView,
  type StatementLine,
  type SupplierPayableRow,
} from '@yatrahyve/shared';
import { d, download, dt, fx, get, npr, post } from '../api';
import { useAdmin } from '../context';
import { MessageCustomerDrawer, TicketChips } from './Support';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Pagination, Panel, SearchBox, SelectSm, StatCard, Tabs, Tag, cx } from '../ui';

const input = 'h-10 w-full rounded-lg border border-line-strong px-3 text-sm';
const nepalToday = (offsetDays = 0) => new Date(Date.now() + 5.75 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
const APPROVAL_SENT = 'Sent for approval: a second finance person confirms it in Approvals before it takes effect.';

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-soft">{hint}</span>}
    </label>
  );
}

function Notice({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
      {msg}{' '}
      {msg === APPROVAL_SENT && (
        <Link to="/approvals" className="font-bold underline">
          Open approvals
        </Link>
      )}
    </div>
  );
}

function PeriodPicker({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-semibold text-ink-soft">
        From
        <input type="date" value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, to)} className="mt-1 block h-9 rounded-lg border border-line-strong px-2 text-sm text-ink" />
      </label>
      <label className="text-xs font-semibold text-ink-soft">
        To
        <input type="date" value={to} min={from} max={nepalToday()} onChange={(e) => e.target.value && onChange(from, e.target.value)} className="mt-1 block h-9 rounded-lg border border-line-strong px-2 text-sm text-ink" />
      </label>
    </div>
  );
}

const refundTone = (s: RefundStatus) => (s === 'REQUESTED' ? 'warning' : s === 'PENDING' ? 'info' : s === 'PROCESSED' ? 'success' : 'danger') as 'warning' | 'info' | 'success' | 'danger';
const who = (r: AdminRefundRow['requestedBy']) => (r.type === 'staff' ? (r.name ?? 'Staff') : r.type === 'customer' ? 'Customer' : 'System');

// ================================================================ refunds

export function RefundsPage() {
  const { can, admin } = useAdmin();
  const [tab, setTab] = useState<RefundStatus>('REQUESTED');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; refunds: AdminRefundRow[]; counts: RefundCounts } | null>(null);
  const [open, setOpen] = useState<AdminRefundRow | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(() => {
    const p = new URLSearchParams({ status: tab, page: String(page), pageSize: '25' });
    if (search) p.set('q', search);
    get<{ total: number; refunds: AdminRefundRow[]; counts: RefundCounts }>(`/refunds?${p}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [tab, page, search]);
  useEffect(load, [load]);

  const c = data?.counts;
  return (
    <div className="space-y-5">
      <PageHeader title="Refunds" subtitle="Every refund, whatever the product, goes the same way: requested, approved by a finance manager, then paid at the gateway and recorded here." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="To approve" value={c ? c.REQUESTED : '—'} hint={c ? npr(c.toApproveAmount) : undefined} tone="warning" icon={<AlertTriangle className="h-5 w-5" />} />
        <StatCard label="Approved, to pay" value={c ? c.PENDING : '—'} hint={c ? npr(c.toPayAmount) : undefined} tone="info" icon={<Banknote className="h-5 w-5" />} />
        <StatCard label="Paid" value={c ? c.PROCESSED : '—'} tone="success" icon={<CheckCircle2 className="h-5 w-5" />} />
        <StatCard label="Rejected" value={c ? c.REJECTED : '—'} tone="neutral" />
      </div>
      <ErrorNote msg={err} />
      <Notice msg={note} />
      <p className="text-sm text-ink-soft">No gateway here refunds automatically. Pay the refund in the gateway's merchant portal, then record its reference.</p>
      <Panel
        flush
        title={
          <Tabs
            value={tab}
            onChange={(v) => {
              setTab(v);
              setPage(1);
            }}
            tabs={(['REQUESTED', 'PENDING', 'PROCESSED', 'REJECTED'] as const).map((s) => ({ value: s, label: REFUND_STATUS_LABELS[s], count: c?.[s] }))}
          />
        }
        actions={
          <div className="w-full sm:w-64">
            <SearchBox value={q} onChange={setQ} placeholder="Booking ref, customer, gateway ref" onSubmit={() => (setSearch(q.trim()), setPage(1))} />
          </div>
        }
      >
        {!data ? (
          <Loading />
        ) : (
          <>
            <DataTable
              rows={data.refunds}
              rowKey={(r) => r.id}
              onRowClick={setOpen}
              empty={<EmptyNote>No refunds here</EmptyNote>}
              cardTitle={(r) => `${r.bookingReference} · ${npr(r.amount)}`}
              columns={[
                { key: 'ref', label: 'Booking', render: (r) => <span className="font-bold text-brand-700">{r.bookingReference}</span>, sort: (r) => r.bookingReference },
                { key: 'cust', label: 'Customer', render: (r) => <span className="text-sm">{r.customer}</span> },
                { key: 'prod', label: 'Product', render: (r) => <span className="text-xs">{r.productType} · {r.provider}</span>, hideOnCard: true },
                { key: 'amt', label: 'Amount', render: (r) => <span className="tabular font-semibold">{npr(r.amount)}</span>, sort: (r) => r.amount, className: 'text-right' },
                { key: 'reason', label: 'Reason', render: (r) => <span className="text-xs text-ink-soft">{r.reason ?? '—'}</span>, hideOnCard: true },
                { key: 'by', label: 'Requested by', render: (r) => <span className="text-xs">{who(r.requestedBy)}</span> },
                {
                  key: 'status',
                  label: 'Status',
                  render: (r) => (
                    <span className="flex flex-wrap gap-1">
                      <Tag tone={refundTone(r.status)}>{REFUND_STATUS_LABELS[r.status]}</Tag>
                      {r.payoutPendingApproval && <Tag tone="warning">Payout awaiting approval</Tag>}
                    </span>
                  ),
                },
                { key: 'at', label: 'Requested', render: (r) => <span className="text-xs">{dt(r.createdAt)}</span>, sort: (r) => r.createdAt },
              ]}
            />
            <div className="px-4 pb-3">
              <Pagination page={page} pageSize={25} total={data.total} onPage={setPage} />
            </div>
          </>
        )}
      </Panel>
      <RefundDrawer
        refund={open}
        me={admin.id}
        canMessage={can('support.ticket.manage')}
        canApprove={can('refund.approve')}
        canPay={can('refund.process')}
        onClose={() => setOpen(null)}
        onDone={(msg, r) => {
          setNote(msg);
          setOpen(r);
          load();
        }}
      />
    </div>
  );
}

function RefundDrawer({ refund: r, me, canApprove, canPay, canMessage, onClose, onDone }: { refund: AdminRefundRow | null; me: string; canApprove: boolean; canPay: boolean; canMessage: boolean; onClose: () => void; onDone: (msg: string, r: AdminRefundRow | null) => void }) {
  const [messaging, setMessaging] = useState(false);
  const [amount, setAmount] = useState('');
  const [text, setText] = useState('');
  const [gwRef, setGwRef] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setAmount(r ? String(r.amount) : '');
    setText('');
    setGwRef('');
    setErr(null);
  }, [r?.id, r?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return <Drawer open={false} onClose={onClose} title="" children={null} />;
  const mine = r.requestedBy.type === 'staff' && r.requestedBy.id === me;
  const act = async (kind: 'approve' | 'reject' | 'pay') => {
    setBusy(kind);
    setErr(null);
    try {
      if (kind === 'pay') {
        const out = await post<{ status: string }>(`/refunds/${r.id}/process`, { gatewayReference: gwRef.trim() });
        onDone(out.status === 'PENDING_APPROVAL' ? APPROVAL_SENT : `Refund for ${r.bookingReference} recorded as paid.`, null);
      } else if (kind === 'approve') {
        const n = Number(amount);
        const out = await post<{ refund: AdminRefundRow }>(`/refunds/${r.id}/approve`, { ...(n !== r.amount ? { amount: n } : {}), ...(text.trim() ? { note: text.trim() } : {}) });
        onDone(`Approved ${npr(out.refund.amount)} for ${r.bookingReference}. It now waits to be paid at the gateway.`, out.refund);
      } else {
        const out = await post<{ refund: AdminRefundRow }>(`/refunds/${r.id}/reject`, { reason: text.trim() });
        onDone(`Refund for ${r.bookingReference} rejected.`, out.refund);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const n = Number(amount);
  const amountOk = Number.isFinite(n) && n > 0 && n <= r.amount && /^\d+(\.\d{1,2})?$/.test(amount);
  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex flex-wrap items-center gap-2">
          Refund · {r.bookingReference} <Tag tone={refundTone(r.status)}>{REFUND_STATUS_LABELS[r.status]}</Tag>
        </span>
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        <KV
          items={[
            ['Amount', <span className="tabular font-bold">{npr(r.amount)}</span>],
            ['Asked for', r.requestedAmount != null && r.requestedAmount !== r.amount ? npr(r.requestedAmount) : 'Same'],
            ['Customer', r.customer],
            ['Booking', <Link to={`/bookings/${r.bookingReference}`} className="font-bold text-brand-700">{r.bookingReference}</Link>],
            ['Product', `${r.productType} · ${r.provider}`],
            ['Paid with', r.gateway ? `${r.gateway} · ${r.merchantReference ?? ''}` : '—'],
            ['Reason', r.reason ?? '—'],
            ['Requested by', who(r.requestedBy)],
            ['Decided by', r.approvedByName ? `${r.approvedByName}, ${dt(r.approvedAt!)}` : '—'],
            ['Gateway refund ref', r.gatewayReference ?? '—'],
          ]}
        />
        {r.decisionNote && <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-soft">“{r.decisionNote}”</p>}

        {(r.supportTickets.length > 0 || canMessage) && (
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3">
            <div className="min-w-0 text-sm">
              <p className="font-bold text-ink">Customer conversation</p>
              {r.supportTickets.length ? <TicketChips tickets={r.supportTickets} /> : <p className="text-xs text-ink-soft">No support request about this refund yet.</p>}
            </div>
            {canMessage && (
              <Btn variant={r.status === 'REJECTED' ? 'primary' : 'secondary'} size="sm" onClick={() => setMessaging(true)}>
                Message the customer
              </Btn>
            )}
          </section>
        )}

        {r.status === 'REQUESTED' && canApprove && (
          <section className="space-y-3 rounded-xl border border-line p-4">
            <h3 className="font-bold text-ink">Decide</h3>
            {mine ? (
              <p className="text-sm text-ink-soft">You started this refund, so someone else has to approve it.</p>
            ) : (
              <>
                <Field label="Amount to refund (NPR)" hint={`Up to ${npr(r.amount)}. Lower it to keep a cancellation fee.`}>
                  <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} />
                </Field>
                <Field label="Note" hint="Required to reject (the reason). Optional to approve.">
                  <textarea className="min-h-[72px] w-full rounded-lg border border-line-strong px-3 py-2 text-sm" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Btn onClick={() => act('approve')} loading={busy === 'approve'} disabled={!amountOk || !!busy}>
                    Approve {amountOk ? npr(n) : ''}
                  </Btn>
                  <Btn variant="danger" onClick={() => act('reject')} loading={busy === 'reject'} disabled={text.trim().length < 5 || !!busy}>
                    Reject
                  </Btn>
                </div>
                <p className="text-xs text-ink-soft">Rejecting puts the booking back to where it was before the refund was started.</p>
              </>
            )}
          </section>
        )}

        {r.status === 'PENDING' && canPay && (
          <section className="space-y-3 rounded-xl border border-line p-4">
            <h3 className="font-bold text-ink">Record the payout</h3>
            {r.payoutPendingApproval ? (
              <p className="text-sm text-ink-soft">
                A payout is waiting for a second person in <Link to="/approvals" className="font-bold text-brand-700 underline">Approvals</Link>.
              </p>
            ) : (
              <>
                <p className="text-sm text-ink-soft">
                  Refund {npr(r.amount)} in the {r.gateway ?? 'gateway'} merchant portal first, then enter the refund reference it shows.
                </p>
                <Field label="Gateway refund reference">
                  <input className={input} value={gwRef} onChange={(e) => setGwRef(e.target.value)} maxLength={100} />
                </Field>
                <Btn onClick={() => act('pay')} loading={busy === 'pay'} disabled={gwRef.trim().length < 3 || !!busy}>
                  Record as paid
                </Btn>
              </>
            )}
          </section>
        )}

        <section>
          <h3 className="mb-2 font-bold text-ink">History</h3>
          <ol className="space-y-2 border-l-2 border-line pl-4">
            {r.events.map((e, i) => (
              <li key={i} className="text-sm">
                <p className="font-semibold text-ink">
                  {e.action === 'REQUESTED' ? 'Requested' : e.action === 'APPROVED' ? 'Approved' : e.action === 'REJECTED' ? 'Rejected' : 'Paid'} · {npr(e.amount)}
                </p>
                <p className="text-xs text-ink-soft">
                  {dt(e.at)} · {e.actorName ?? (e.actorType === 'system' ? 'System' : e.actorType === 'customer' ? 'Customer' : 'Staff')}
                  {e.note ? ` · ${e.note}` : ''}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <MessageCustomerDrawer
        open={messaging}
        bookingReference={r.bookingReference}
        category="REFUND"
        subject={r.status === 'REJECTED' ? `About your refund for ${r.bookingReference}` : `Your refund for ${r.bookingReference}`}
        link={{ refundId: r.id }}
        onClose={() => setMessaging(false)}
        onSent={(ref) => {
          setMessaging(false);
          onDone(`Support request ${ref} opened and emailed to the customer.`, { ...r, supportTickets: [...r.supportTickets, { reference: ref, status: 'PENDING_CUSTOMER', escalationLevel: 0 }] });
        }}
      />
    </Drawer>
  );
}

// ================================================================ reconciliation

export function ReconciliationPage() {
  const { can } = useAdmin();
  const canManage = can('finance.settlement.manage');
  const [from, setFrom] = useState(nepalToday(-29));
  const [to, setTo] = useState(nepalToday());
  const [data, setData] = useState<ReconciliationView | null>(null);
  const [settlements, setSettlements] = useState<SettlementView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [kind, setKind] = useState('');
  const load = useCallback(() => {
    get<{ reconciliation: ReconciliationView }>(`/finance/reconciliation?from=${from}&to=${to}`)
      .then((r) => setData(r.reconciliation))
      .catch((e) => setErr(e.message));
    if (can('finance.ledger.view') || canManage)
      get<{ settlements: SettlementView[] }>('/finance/settlements')
        .then((r) => setSettlements(r.settlements))
        .catch((e) => setErr(e.message));
  }, [from, to, can, canManage]);
  useEffect(load, [load]);
  const gateways = useMemo(() => [...new Set([...(data?.gateways.map((g) => g.gateway) ?? []), ...(data?.monitor.map((g) => g.gateway) ?? [])])].filter((g) => g !== 'bank_transfer' && g !== 'wallet'), [data]);
  const exceptions = data?.exceptions.filter((e) => !kind || e.kind === kind) ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reconciliation"
        subtitle="Payments compared with the ledger, and gateway settlements matched to the bank. Settlements come from the statement file each gateway sends; nothing here is pulled from a gateway automatically."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <PeriodPicker from={from} to={to} onChange={(f, t) => (setFrom(f), setTo(t))} />
            {canManage && (
              <Btn onClick={() => setImporting(true)}>
                <Upload className="h-4 w-4" /> Import settlement
              </Btn>
            )}
          </div>
        }
      />
      <ErrorNote msg={err} />
      <Notice msg={note} />
      {!data ? (
        <Loading />
      ) : (
        <>
          <Panel title="Last 24 hours" subtitle={`A payment still pending after ${data.stuckAfterMinutes} minutes counts as stuck.`} flush>
            <DataTable
              rows={data.monitor}
              rowKey={(r) => r.gateway}
              empty={<EmptyNote>No payments in the last 24 hours</EmptyNote>}
              columns={[
                { key: 'g', label: 'Gateway', render: (r) => <span className="font-semibold">{r.gateway}</span> },
                { key: 'i', label: 'Started', render: (r) => r.initiated, className: 'text-right' },
                { key: 's', label: 'Paid', render: (r) => r.succeeded, className: 'text-right' },
                { key: 'f', label: 'Failed', render: (r) => r.failed, className: 'text-right' },
                { key: 'rate', label: 'Success', render: (r) => (r.successRate == null ? '—' : `${Math.round(r.successRate * 100)}%`), className: 'text-right' },
                { key: 'amt', label: 'Collected', render: (r) => <span className="tabular">{npr(r.collected)}</span>, className: 'text-right' },
                { key: 'st', label: 'Stuck', render: (r) => (r.stuck ? <Tag tone="warning">{r.stuck}</Tag> : '0'), className: 'text-right' },
              ]}
            />
          </Panel>

          <Panel title="Gateways against the ledger" subtitle={`${d(data.from)} – ${d(new Date(Date.parse(data.to) - 1).toISOString())}. “Not settled” lists payments with no settlement line yet, whatever the period.`} flush>
            <DataTable
              rows={data.gateways}
              rowKey={(r) => r.gateway}
              empty={<EmptyNote>No captured payments in this period</EmptyNote>}
              cardTitle={(r) => r.gateway}
              columns={[
                { key: 'g', label: 'Gateway', render: (r) => <span className="font-semibold">{r.gateway}</span> },
                { key: 'c', label: 'Captured', render: (r) => <span className="tabular">{npr(r.captured.amount)} <span className="text-ink-faint">({r.captured.count})</span></span>, className: 'text-right' },
                { key: 'lc', label: 'In ledger', render: (r) => <span className="tabular">{npr(r.ledgerCaptured)}</span>, className: 'text-right' },
                { key: 'rp', label: 'Refunds paid', render: (r) => <span className="tabular">{npr(r.refundsPaid.amount)}</span>, className: 'text-right', hideOnCard: true },
                { key: 'st', label: 'Settled', render: (r) => <span className="tabular">{npr(r.settled)}</span>, className: 'text-right' },
                { key: 'cb', label: 'Clearing balance', render: (r) => <span className="tabular">{r.clearingBalance == null ? '—' : npr(r.clearingBalance)}</span>, className: 'text-right', hideOnCard: true },
                { key: 'un', label: 'Not settled', render: (r) => <span className="tabular">{npr(r.unsettled.amount)} <span className="text-ink-faint">({r.unsettled.count})</span></span>, className: 'text-right' },
                { key: 'diff', label: 'Difference', render: (r) => (Math.abs(r.difference) < 0.005 ? <Tag tone="success">Agrees</Tag> : <Tag tone="danger">{npr(r.difference)}</Tag>), className: 'text-right' },
              ]}
            />
          </Panel>

          <Panel
            title={`Exceptions (${data.exceptions.length})`}
            subtitle={`Settlements are expected within ${data.settleWithinDays} days of payment.`}
            actions={
              <SelectSm label="Kind" value={kind} onChange={setKind}>
                <option value="">All kinds</option>
                {Object.entries(RECON_EXCEPTION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </SelectSm>
            }
            flush
          >
            <DataTable
              rows={exceptions}
              rowKey={(r) => `${r.kind}:${r.paymentId ?? r.refundId}`}
              empty={<EmptyNote>Nothing to look at. Payments and the ledger agree.</EmptyNote>}
              cardTitle={(r) => `${RECON_EXCEPTION_LABELS[r.kind]} · ${r.bookingReference}`}
              columns={[
                { key: 'k', label: 'Exception', render: (r) => <Tag tone={r.kind === 'NOT_SETTLED' || r.kind === 'STUCK_PENDING' ? 'warning' : 'danger'}>{RECON_EXCEPTION_LABELS[r.kind]}</Tag> },
                { key: 'b', label: 'Booking', render: (r) => <Link to={`/bookings/${r.bookingReference}`} className="font-bold text-brand-700">{r.bookingReference}</Link> },
                { key: 'g', label: 'Gateway', render: (r) => <span className="text-xs">{r.gateway} <span className="font-mono">{r.merchantReference}</span></span> },
                { key: 'a', label: 'Amount', render: (r) => <span className="tabular">{npr(r.amount)}</span>, className: 'text-right', sort: (r) => r.amount },
                { key: 'l', label: 'Ledger', render: (r) => <span className="tabular">{r.ledgerAmount == null ? '—' : npr(r.ledgerAmount)}</span>, className: 'text-right', hideOnCard: true },
                { key: 'd', label: 'Detail', render: (r) => <span className="text-xs text-ink-soft">{r.detail}</span> },
                { key: 'at', label: 'When', render: (r) => <span className="text-xs">{dt(r.at)}</span>, sort: (r) => r.at },
              ]}
            />
          </Panel>
        </>
      )}

      {settlements && (
        <Panel title="Gateway settlements" subtitle="An import stays a draft until a second person posts it. Posting moves the money from gateway clearing to the bank and books the fees." flush>
          <DataTable
            rows={settlements}
            rowKey={(s) => s.id}
            onRowClick={(s) => setOpen(s.id)}
            empty={<EmptyNote>No settlements imported yet</EmptyNote>}
            cardTitle={(s) => `${s.reference} · ${s.gateway}`}
            columns={[
              { key: 'r', label: 'Reference', render: (s) => <span className="font-mono text-xs font-bold">{s.reference}</span> },
              { key: 'g', label: 'Gateway', render: (s) => s.gateway },
              { key: 'd', label: 'Settled on', render: (s) => d(s.settlementDate), sort: (s) => s.settlementDate },
              { key: 'b', label: 'Bank ref', render: (s) => <span className="font-mono text-xs">{s.bankReference}</span>, hideOnCard: true },
              { key: 'n', label: 'Net to bank', render: (s) => <span className="tabular font-semibold">{npr(s.net)}</span>, className: 'text-right' },
              { key: 'f', label: 'Fees', render: (s) => <span className="tabular">{npr(s.fees)}</span>, className: 'text-right', hideOnCard: true },
              { key: 'l', label: 'Lines', render: (s) => (s.exceptionCount ? <Tag tone="danger">{s.exceptionCount} of {s.lineCount} unmatched</Tag> : <span>{s.lineCount}</span>) },
              { key: 's', label: 'Status', render: (s) => <Tag tone={s.status === 'POSTED' ? 'success' : s.status === 'DRAFT' ? 'warning' : 'neutral'}>{s.status === 'POSTED' ? 'Posted' : s.status === 'DRAFT' ? 'Draft' : 'Discarded'}</Tag> },
            ]}
          />
        </Panel>
      )}

      {importing && (
        <ImportSettlementDrawer
          gateways={gateways}
          onClose={() => setImporting(false)}
          onDone={(s) => {
            setImporting(false);
            setNote(`${s.reference} imported as a draft: ${s.lineCount} line${s.lineCount === 1 ? '' : 's'}, ${s.exceptionCount} unmatched.`);
            setOpen(s.id);
            load();
          }}
        />
      )}
      <SettlementDrawer
        id={open}
        canManage={canManage}
        onClose={() => setOpen(null)}
        onChanged={(msg) => {
          setNote(msg);
          load();
        }}
      />
    </div>
  );
}

function ImportSettlementDrawer({ gateways, onClose, onDone }: { gateways: string[]; onClose: () => void; onDone: (s: SettlementView) => void }) {
  const [gateway, setGateway] = useState(gateways[0] ?? 'esewa');
  const [date, setDate] = useState(nepalToday(-1));
  const [bankRef, setBankRef] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const preview = useMemo(() => (file ? readSettlementCsv(file.text) : null), [file]);
  const sum = preview?.rows.reduce((a, r) => ({ gross: a.gross + r.amount, fees: a.fees + r.fee }), { gross: 0, fees: 0 });
  const submit = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ settlement: SettlementView }>('/finance/settlements', { gateway, settlementDate: date, bankReference: bankRef.trim(), csv: file.text, ...(note.trim() ? { note: note.trim() } : {}) });
      onDone(r.settlement);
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
      title="Import a gateway settlement"
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={submit} loading={busy} disabled={!file || !preview?.rows.length || bankRef.trim().length < 3}>
            Import as draft
          </Btn>
        </div>
      }
    >
      <div className="space-y-4">
        <ErrorNote msg={err} />
        <p className="text-sm text-ink-soft">
          Download the settlement report from the gateway's merchant portal as CSV. It needs an amount column and a reference column (merchant reference or the gateway's transaction id). Refunds the gateway deducted appear as negative amounts. Column names for each gateway's real export have not been checked yet: look at the preview before importing.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Gateway">
            <select className={input} value={gateway} onChange={(e) => setGateway(e.target.value)}>
              {(gateways.length ? gateways : ['esewa', 'khalti', 'fonepay']).map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </Field>
          <Field label="Date paid to our bank">
            <input type="date" className={input} value={date} max={nepalToday()} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Bank reference" hint="As it appears on our bank statement. One settlement per gateway and bank reference.">
          <input className={input} value={bankRef} maxLength={100} onChange={(e) => setBankRef(e.target.value)} />
        </Field>
        <Field label="CSV file">
          <input
            type="file"
            accept=".csv,text/csv"
            className="block w-full text-sm"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return setFile(null);
              if (f.size > 1_800_000) return setErr('That file is over 1.8 MB. Split it by date.');
              setErr(null);
              setFile({ name: f.name, text: await f.text() });
            }}
          />
        </Field>
        <Field label="Note (optional)">
          <input className={input} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {preview && (
          <div className="space-y-2 rounded-xl border border-line p-3 text-sm">
            <p className="font-semibold text-ink">
              {preview.rows.length} row{preview.rows.length === 1 ? '' : 's'} read from {file!.name}
            </p>
            {sum && preview.rows.length > 0 && (
              <p className="text-ink-soft">
                Gross {npr(sum.gross)} · fees {npr(sum.fees)} · net {npr(sum.gross - sum.fees)}
              </p>
            )}
            {preview.errors.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-5 text-xs text-rhodo-700">
                {preview.errors.slice(0, 8).map((e) => (
                  <li key={e}>{e}</li>
                ))}
                {preview.errors.length > 8 && <li>…and {preview.errors.length - 8} more</li>}
              </ul>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}

function SettlementDrawer({ id, canManage, onClose, onChanged }: { id: string | null; canManage: boolean; onClose: () => void; onChanged: (msg: string) => void }) {
  const { admin } = useAdmin();
  const [s, setS] = useState<SettlementView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    setS(null);
    setErr(null);
    if (id)
      get<{ settlement: SettlementView }>(`/finance/settlements/${id}`)
        .then((r) => setS(r.settlement))
        .catch((e) => setErr(e.message));
  }, [id]);
  if (!id) return null;
  const act = async (kind: 'post' | 'discard') => {
    let body = {};
    if (kind === 'discard') {
      const reason = prompt('Why discard this import?');
      if (!reason || reason.trim().length < 5) return;
      body = { reason: reason.trim() };
    } else if (!confirm(`Post ${s!.reference}? This moves ${npr(s!.gross)} out of ${s!.gateway} clearing: ${npr(s!.net)} to the bank and ${npr(s!.fees)} to gateway fees. It cannot be undone.`)) return;
    setBusy(kind);
    setErr(null);
    try {
      const r = await post<{ settlement: SettlementView }>(`/finance/settlements/${id}/${kind}`, body);
      setS(r.settlement);
      onChanged(kind === 'post' ? `${r.settlement.reference} posted to the ledger (${r.settlement.journalReference}).` : `${r.settlement.reference} discarded.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const uploadedByMe = s && s.uploadedByName === admin.fullName;
  return (
    <Drawer
      open
      onClose={onClose}
      title={s ? `${s.reference} · ${s.gateway}` : 'Settlement'}
      footer={
        s?.status === 'DRAFT' && canManage ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Btn variant="secondary" onClick={() => act('discard')} loading={busy === 'discard'} disabled={!!busy}>
              Discard
            </Btn>
            <Btn onClick={() => act('post')} loading={busy === 'post'} disabled={!!busy || s.exceptionCount > 0 || !!uploadedByMe}>
              Post to ledger
            </Btn>
          </div>
        ) : undefined
      }
    >
      <ErrorNote msg={err} />
      {!s ? (
        !err && <Loading />
      ) : (
        <div className="space-y-4">
          <KV
            items={[
              ['Status', <Tag tone={s.status === 'POSTED' ? 'success' : s.status === 'DRAFT' ? 'warning' : 'neutral'}>{s.status === 'POSTED' ? 'Posted' : s.status === 'DRAFT' ? 'Draft' : 'Discarded'}</Tag>],
              ['Paid to bank on', d(s.settlementDate)],
              ['Bank reference', <span className="font-mono">{s.bankReference}</span>],
              ['Gross', npr(s.gross)],
              ['Fees', npr(s.fees)],
              ['Net', <span className="font-bold">{npr(s.net)}</span>],
              ['Imported', `${s.uploadedByName}, ${dt(s.uploadedAt)}`],
              ['Posted', s.postedAt ? `${s.postedByName}, ${dt(s.postedAt)}` : '—'],
              ['Journal', s.journalReference ?? '—'],
              ['Note', s.note ?? '—'],
            ]}
          />
          {s.status === 'DRAFT' && (
            <p className={cx('rounded-lg px-3 py-2 text-sm', s.exceptionCount ? 'bg-rhodo-50 text-rhodo-800' : 'bg-surface-2 text-ink-soft')}>
              {s.exceptionCount
                ? `${s.exceptionCount} line${s.exceptionCount === 1 ? '' : 's'} did not match. Fix the file and import it again (discard this one first), or sort out the payment.`
                : uploadedByMe
                  ? 'Every line matched. Someone other than you posts it.'
                  : 'Every line matched. Check the net against the bank statement, then post.'}
            </p>
          )}
          <DataTable
            rows={s.lines ?? []}
            rowKey={(l) => String(l.rowNumber)}
            cardTitle={(l) => `Row ${l.rowNumber} · ${npr(l.amount)}`}
            columns={[
              { key: 'n', label: 'Row', render: (l) => l.rowNumber, sort: (l) => l.rowNumber },
              { key: 'ref', label: 'Reference', render: (l) => <span className="font-mono text-xs">{l.merchantReference ?? l.gatewayReference}</span> },
              { key: 'b', label: 'Booking', render: (l) => (l.kind === 'TOPUP' ? <span><span className="font-mono font-bold">{l.bookingReference}</span> <span className="text-xs text-ink-soft">agency top-up</span></span> : l.bookingReference ? <Link to={`/bookings/${l.bookingReference}`} className="font-bold text-brand-700">{l.bookingReference}</Link> : '—') },
              { key: 'a', label: 'Amount', render: (l) => <span className="tabular">{npr(l.amount)}</span>, className: 'text-right' },
              { key: 'f', label: 'Fee', render: (l) => <span className="tabular">{npr(l.fee)}</span>, className: 'text-right', hideOnCard: true },
              { key: 'm', label: 'Match', render: (l) => <Tag tone={l.match === 'MATCHED' ? 'success' : 'danger'}>{SETTLEMENT_LINE_MATCH_LABELS[l.match]}{l.match === 'AMOUNT_MISMATCH' && l.expectedAmount != null ? `: ours ${npr(l.expectedAmount)}` : ''}</Tag>, sort: (l) => l.match },
            ]}
          />
        </div>
      )}
    </Drawer>
  );
}

// ================================================================ payables and receivables

export function PayablesPage() {
  const { can } = useAdmin();
  const [tab, setTab] = useState<'suppliers' | 'agencies'>('suppliers');
  const [sups, setSups] = useState<SupplierPayableRow[] | null>(null);
  const [rec, setRec] = useState<ReceivablesView | null>(null);
  const [open, setOpen] = useState<SupplierPayableRow | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ suppliers: SupplierPayableRow[] }>('/finance/payables')
      .then((r) => setSups(r.suppliers))
      .catch((e) => setErr(e.message));
    get<{ receivables: ReceivablesView }>('/finance/receivables')
      .then((r) => setRec(r.receivables))
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const owed = sups?.reduce((s, r) => s + Math.max(0, r.payable), 0) ?? 0;
  return (
    <div className="space-y-5">
      <PageHeader title="Payables & receivables" subtitle="What we owe suppliers for tickets issued, and what agencies owe us on credit. Both come from the ledger." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Owed to suppliers" value={sups ? npr(owed) : '—'} icon={<Landmark className="h-5 w-5" />} />
        <StatCard label="Supplier payments awaiting approval" value={sups ? sups.reduce((s, r) => s + r.pendingApprovals, 0) : '—'} tone="warning" />
        <StatCard label="Owed by agencies" value={rec ? npr(rec.totals.outstanding) : '—'} hint={rec ? `${rec.totals.agencies} agenc${rec.totals.agencies === 1 ? 'y' : 'ies'}` : undefined} tone="info" />
        <StatCard label="Over 60 days" value={rec ? npr(rec.totals.byBucket['61+']) : '—'} tone={rec && rec.totals.byBucket['61+'] > 0 ? 'danger' : 'neutral'} />
      </div>
      <ErrorNote msg={err} />
      <Notice msg={note} />
      <Panel
        flush
        title={
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'suppliers', label: 'Supplier payables', count: sups?.length },
              { value: 'agencies', label: 'Agency receivables', count: rec?.rows.length },
            ]}
          />
        }
      >
        {tab === 'suppliers' ? (
          !sups ? (
            <Loading />
          ) : (
            <DataTable
              rows={sups}
              rowKey={(s) => s.code}
              onRowClick={setOpen}
              empty={<EmptyNote>No suppliers</EmptyNote>}
              cardTitle={(s) => s.name}
              columns={[
                { key: 'n', label: 'Supplier', render: (s) => <span className="font-semibold">{s.name}</span>, sort: (s) => s.name },
                { key: 'p', label: 'Product', render: (s) => s.productType, hideOnCard: true },
                { key: 't', label: 'Terms', render: (s) => <span className="text-xs">{[s.terms.model, s.terms.cycle, s.terms.paymentTermsDays != null ? `${s.terms.paymentTermsDays} days` : null].filter(Boolean).join(' · ') || 'Not set'}</span>, hideOnCard: true },
                { key: 'i', label: 'Issued, 30 days', render: (s) => <span className="tabular">{npr(s.issued30d)}</span>, className: 'text-right' },
                { key: 'pd', label: 'Paid, 30 days', render: (s) => <span className="tabular">{npr(s.paid30d)}</span>, className: 'text-right' },
                {
                  key: 'o',
                  label: 'Owed now',
                  render: (s) => (
                    <span className={cx('tabular font-bold', s.payable < 0 && 'text-emerald-700')}>
                      {s.payable < 0 ? `${npr(-s.payable)} ahead` : npr(s.payable)}
                      {s.foreign && <span className="block text-xs font-normal text-ink-soft">{fx(s.currency, s.foreign.payable)}</span>}
                    </span>
                  ),
                  className: 'text-right',
                  sort: (s) => s.payable,
                },
                { key: 'l', label: 'Last payment', render: (s) => <span className="text-xs">{s.lastPayment ? `${npr(s.lastPayment.amount)}, ${d(s.lastPayment.at)}` : '—'}</span> },
                { key: 'a', label: '', render: (s) => (s.pendingApprovals ? <Tag tone="warning">{s.pendingApprovals} awaiting approval</Tag> : null) },
              ]}
            />
          )
        ) : !rec ? (
          <Loading />
        ) : (
          <>
            <div className="flex flex-wrap gap-2 px-4 pt-3">
              {RECEIVABLE_BUCKETS.map((b) => (
                <span key={b} className="rounded-lg border border-line px-3 py-1.5 text-xs">
                  <span className="font-semibold">{b} days</span> <span className="tabular">{npr(rec.totals.byBucket[b])}</span>
                </span>
              ))}
            </div>
            <DataTable
              rows={rec.rows}
              rowKey={(r) => r.agencyId}
              empty={<EmptyNote>No agency owes anything</EmptyNote>}
              cardTitle={(r) => `${r.agencyCode} ${r.agencyName}`}
              columns={[
                { key: 'a', label: 'Agency', render: (r) => <Link to={`/wallets/${r.agencyId}`} className="font-semibold text-brand-700">{r.agencyCode} {r.agencyName}</Link>, sort: (r) => r.agencyName },
                { key: 'o', label: 'Owes', render: (r) => <span className="tabular font-bold">{npr(r.outstanding)}</span>, className: 'text-right', sort: (r) => r.outstanding },
                { key: 'l', label: 'Credit limit', render: (r) => <span className="tabular">{npr(r.creditLimit)}{r.utilisation != null ? ` · ${Math.round(r.utilisation * 100)}%` : ''}</span>, className: 'text-right', hideOnCard: true },
                { key: 'd', label: 'Owing for', render: (r) => <Tag tone={r.bucket === '61+' ? 'danger' : r.bucket === '31-60' ? 'warning' : 'neutral'}>{r.daysOwing} day{r.daysOwing === 1 ? '' : 's'}</Tag>, sort: (r) => r.daysOwing },
                { key: 's', label: 'Since', render: (r) => <span className="text-xs">{d(r.owingSince)}</span>, hideOnCard: true },
                { key: 't', label: 'Last top-up', render: (r) => <span className="text-xs">{r.lastTopup ? `${npr(r.lastTopup.amount)}, ${d(r.lastTopup.at)}` : 'None'}</span> },
              ]}
            />
          </>
        )}
      </Panel>
      {open && (
        <SupplierDrawer
          supplier={open}
          canPay={can('finance.supplier.pay')}
          onClose={() => setOpen(null)}
          onPaid={(msg) => {
            setNote(msg);
            setOpen(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function SupplierDrawer({ supplier: s, canPay, onClose, onPaid }: { supplier: SupplierPayableRow; canPay: boolean; onClose: () => void; onPaid: (msg: string) => void }) {
  const [from, setFrom] = useState(nepalToday(-29));
  const [to, setTo] = useState(nepalToday());
  const [st, setSt] = useState<{ openingBalance: number; closingBalance: number; totalIn: number; totalOut: number; lines: StatementLine[] } | null>(null);
  const [amount, setAmount] = useState('');
  const [foreignAmount, setForeignAmount] = useState('');
  const [bankRef, setBankRef] = useState('');
  const [paidOn, setPaidOn] = useState(nepalToday());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setSt(null);
    get(`/finance/payables/${s.code}/statement?from=${from}&to=${to}`)
      .then((r) => setSt(r.statement))
      .catch((e) => setErr(e.message));
  }, [s.code, from, to]);
  const n = Number(amount);
  const fn = Number(foreignAmount);
  const money = (v: string) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0;
  const ok = money(amount) && bankRef.trim().length >= 3 && (!s.foreign || money(foreignAmount));
  // What the payment would clear at the booked rate, and the exchange difference (positive = loss).
  const estimate = s.foreign && money(amount) && money(foreignAmount) && s.foreign.bookedRate ? Math.round((n - Math.min(fn, s.foreign.payable) * s.foreign.bookedRate - Math.max(0, fn - s.foreign.payable) * (n / fn)) * 100) / 100 : null;
  const pay = async () => {
    const what = s.foreign ? `${fx(s.currency, fn)} (${npr(n)} from our bank)` : npr(n);
    if (!confirm(`Record ${what} paid to ${s.name} (bank ref ${bankRef.trim()})?\n\nOnly once the transfer shows on our bank statement.`)) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ status: string }>(`/finance/payables/${s.code}/payments`, {
        amount: n,
        ...(s.foreign ? { foreignAmount: fn } : {}),
        bankReference: bankRef.trim(),
        paidOn,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onPaid(r.status === 'PENDING_APPROVAL' ? APPROVAL_SENT : `${s.foreign ? fx(s.currency, fn) : npr(n)} paid to ${s.name} recorded.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer open onClose={onClose} title={s.name}>
      <div className="space-y-5">
        <ErrorNote msg={err} />
        <KV
          items={[
            ['Owed now', <span className="font-bold">{s.payable < 0 ? `${npr(-s.payable)} paid ahead` : npr(s.payable)}</span>],
            ...(s.foreign
              ? ([
                  ['Paid in', s.currency],
                  ['Owed in ' + s.currency, <span className="font-bold">{fx(s.currency, s.foreign.payable)}</span>],
                  ['Booked at', s.foreign.bookedRate ? `NPR ${s.foreign.bookedRate} per ${s.currency} (average)` : '—'],
                ] as [string, ReactNode][])
              : []),
            ['Settlement', [s.terms.model, s.terms.cycle].filter(Boolean).join(' · ') || 'Not set'],
            ['Payment terms', s.terms.paymentTermsDays != null ? `${s.terms.paymentTermsDays} days` : '—'],
            ['Credit limit', s.terms.creditLimit != null ? npr(s.terms.creditLimit) : '—'],
          ]}
        />
        {canPay && (
          <section className="space-y-3 rounded-xl border border-line p-4">
            <h3 className="font-bold text-ink">Record a payment to {s.name}</h3>
            {s.pendingApprovals > 0 && <p className="text-sm text-amber-800">{s.pendingApprovals} payment{s.pendingApprovals === 1 ? ' is' : 's are'} already waiting in Approvals.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {s.foreign && (
                <Field label={`Amount the supplier received (${s.currency})`}>
                  <input className={input} inputMode="decimal" value={foreignAmount} onChange={(e) => setForeignAmount(e.target.value.trim())} />
                </Field>
              )}
              <Field label={s.foreign ? 'Rupees that left our bank (NPR)' : 'Amount (NPR)'}>
                <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} />
              </Field>
              <Field label="Paid on">
                <input type="date" className={input} value={paidOn} max={nepalToday()} onChange={(e) => setPaidOn(e.target.value)} />
              </Field>
            </div>
            <Field label="Bank reference" hint="One payment per bank reference, so a retry can't record it twice.">
              <input className={input} value={bankRef} maxLength={100} onChange={(e) => setBankRef(e.target.value)} />
            </Field>
            <Field label="Note (optional)">
              <input className={input} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {estimate != null && (
              <p className="text-sm text-ink-soft" aria-live="polite">
                Paid at NPR {Math.round((n / fn) * 10000) / 10000} per {s.currency}. Exchange {estimate > 0 ? 'loss' : 'gain'} of about {npr(Math.abs(estimate))} against the booked rate.
              </p>
            )}
            <Btn onClick={pay} loading={busy} disabled={!ok}>
              Record payment
            </Btn>
          </section>
        )}
        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <PeriodPicker from={from} to={to} onChange={(f, t) => (setFrom(f), setTo(t))} />
            <Btn variant="secondary" size="sm" onClick={() => download(`/finance/payables/${s.code}/statement?from=${from}&to=${to}&format=csv`, `supplier-${s.code}.csv`)}>
              <Download className="h-4 w-4" /> CSV
            </Btn>
          </div>
          {!st ? (
            <Loading rows={3} />
          ) : (
            <>
              <p className="text-sm text-ink-soft">
                Opening {npr(st.openingBalance)} · owed {npr(st.totalIn)} · paid {npr(st.totalOut)} · closing <span className="font-semibold text-ink">{npr(st.closingBalance)}</span>
              </p>
              <DataTable
                rows={st.lines}
                rowKey={(l) => `${l.journalReference}:${l.date}`}
                empty={<EmptyNote>No movements in this period</EmptyNote>}
                columns={[
                  { key: 'd', label: 'Date', render: (l) => <span className="text-xs">{dt(l.date)}</span> },
                  { key: 'x', label: 'Description', render: (l) => <span className="text-xs">{l.description}</span> },
                  { key: 'a', label: 'Amount', render: (l) => <span className={cx('tabular', l.amount < 0 ? 'text-emerald-700' : 'text-ink')}>{npr(l.amount)}</span>, className: 'text-right' },
                  { key: 'b', label: 'Owed', render: (l) => <span className="tabular">{npr(l.balance)}</span>, className: 'text-right' },
                ]}
              />
            </>
          )}
        </section>
      </div>
    </Drawer>
  );
}

// ================================================================ invoices

interface InvoiceList {
  total: number;
  sums: { total: number; supplierAmount: number; taxableAmount: number; vatAmount: number };
  invoices: InvoiceView[];
  config: { sellerName: string; sellerPan: string | null; vatRate: number };
}

export function InvoicesPage() {
  const [from, setFrom] = useState(nepalToday(-29));
  const [to, setTo] = useState(nepalToday());
  const [kind, setKind] = useState<'' | InvoiceKind>('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InvoiceList | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const qs = useMemo(() => {
    const p = new URLSearchParams({ from, to });
    if (kind) p.set('kind', kind);
    if (search) p.set('q', search);
    return p;
  }, [from, to, kind, search]);
  const load = useCallback(() => {
    setData(null);
    get<InvoiceList>(`/finance/invoices?${qs}&page=${page}&pageSize=25`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [qs, page]);
  useEffect(load, [load]);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Invoices"
        subtitle="One tax invoice per ticketed booking and a credit note for each refund paid, numbered in order within the fiscal year. Invoices can't be edited once issued."
        actions={
          <Btn variant="secondary" onClick={() => download(`/finance/invoices/register.csv?${qs}`, `sales-register-${from}-to-${to}.csv`)}>
            <Download className="h-4 w-4" /> Sales register (CSV)
          </Btn>
        }
      />
      {data && !data.config.sellerPan && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          COMPANY_PAN is not set, so invoices are issued without VAT. Set it (and INVOICE_VAT_PERCENT) once YatraHyve is VAT-registered. Nothing is sent to IRD from here.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Documents" value={data ? data.total : '—'} icon={<FileText className="h-5 w-5" />} />
        <StatCard label="Total (net of credit notes)" value={data ? npr(data.sums.total) : '—'} tone="info" />
        <StatCard label="Taxable" value={data ? npr(data.sums.taxableAmount) : '—'} tone="neutral" />
        <StatCard label={`VAT${data?.config.vatRate ? ` (${data.config.vatRate}%)` : ''}`} value={data ? npr(data.sums.vatAmount) : '—'} tone="neutral" />
      </div>
      <ErrorNote msg={err} />
      <Panel
        flush
        title={
          <div className="flex flex-wrap items-end gap-2">
            <PeriodPicker from={from} to={to} onChange={(f, t) => (setFrom(f), setTo(t), setPage(1))} />
            <SelectSm label="Kind" value={kind} onChange={(v) => (setKind(v as '' | InvoiceKind), setPage(1))}>
              <option value="">Invoices and credit notes</option>
              <option value="INVOICE">Invoices</option>
              <option value="CREDIT_NOTE">Credit notes</option>
            </SelectSm>
          </div>
        }
        actions={
          <div className="w-full sm:w-64">
            <SearchBox value={q} onChange={setQ} placeholder="Number, booking, buyer, PAN" onSubmit={() => (setSearch(q.trim()), setPage(1))} />
          </div>
        }
      >
        {!data ? (
          <Loading />
        ) : (
          <>
            <DataTable
              rows={data.invoices}
              rowKey={(i) => i.id}
              onRowClick={(i) => setOpen(i.id)}
              empty={<EmptyNote>No invoices in this period</EmptyNote>}
              cardTitle={(i) => i.number}
              columns={[
                { key: 'n', label: 'Number', render: (i) => <span className="font-mono text-xs font-bold">{i.number}</span>, sort: (i) => i.number },
                { key: 'k', label: 'Kind', render: (i) => <Tag tone={i.kind === 'INVOICE' ? 'info' : 'warning'}>{i.kind === 'INVOICE' ? 'Invoice' : 'Credit note'}</Tag> },
                { key: 'd', label: 'Issued', render: (i) => <span className="text-xs">{d(i.issuedAt)}</span>, sort: (i) => i.issuedAt },
                { key: 'b', label: 'Booking', render: (i) => i.bookingReference },
                { key: 'buyer', label: 'Buyer', render: (i) => <span className="text-sm">{i.buyer.name}{i.buyer.pan ? <span className="text-ink-faint"> · PAN {i.buyer.pan}</span> : null}</span>, hideOnCard: true },
                { key: 'v', label: 'VAT', render: (i) => <span className="tabular">{npr(i.vatAmount)}</span>, className: 'text-right', hideOnCard: true },
                { key: 't', label: 'Total', render: (i) => <span className="tabular font-semibold">{npr(i.total)}</span>, className: 'text-right', sort: (i) => i.total },
              ]}
            />
            <div className="px-4 pb-3">
              <Pagination page={page} pageSize={25} total={data.total} onPage={setPage} />
            </div>
          </>
        )}
      </Panel>
      <InvoiceDrawer id={open} onClose={() => setOpen(null)} onOpen={setOpen} />
    </div>
  );
}

export function InvoiceDrawer({ id, onClose, onOpen }: { id: string | null; onClose: () => void; onOpen: (id: string) => void }) {
  const [data, setData] = useState<{ invoice: InvoiceView; related: InvoiceView[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    setErr(null);
    if (id)
      get<{ invoice: InvoiceView; related: InvoiceView[] }>(`/finance/invoices/${id}`)
        .then(setData)
        .catch((e) => setErr(e.message));
  }, [id]);
  if (!id) return null;
  const i = data?.invoice;
  return (
    <Drawer open onClose={onClose} title={i ? `${i.kind === 'INVOICE' ? 'Tax invoice' : 'Credit note'} ${i.number}` : 'Invoice'}>
      <ErrorNote msg={err} />
      {!i ? (
        !err && <Loading />
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="text-sm">
              <p className="text-xs font-bold uppercase tracking-wide text-ink-faint">Seller</p>
              <p className="font-semibold text-ink">{i.seller.name}</p>
              <p className="text-ink-soft">{i.seller.pan ? `PAN ${i.seller.pan}` : 'PAN not set'}</p>
              {i.seller.address && <p className="text-ink-soft">{i.seller.address}</p>}
            </div>
            <div className="text-sm">
              <p className="text-xs font-bold uppercase tracking-wide text-ink-faint">Buyer</p>
              <p className="font-semibold text-ink">{i.buyer.name}</p>
              {i.buyer.pan && <p className="text-ink-soft">PAN {i.buyer.pan}</p>}
              {i.buyer.email && <p className="text-ink-soft">{i.buyer.email}</p>}
            </div>
          </div>
          <KV
            items={[
              ['Issued', dt(i.issuedAt)],
              ['Fiscal year', i.fiscalYear],
              ['Booking', <Link to={`/bookings/${i.bookingReference}`} className="font-bold text-brand-700">{i.bookingReference}</Link>],
              ['Against invoice', i.originalNumber ?? '—'],
            ]}
          />
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-ink-soft">
                <th className="py-2">Description</th>
                <th className="py-2">Tax</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {i.lines.map((l, k) => (
                <tr key={k} className="border-b border-line/60">
                  <td className="py-2 pr-2">{l.description}</td>
                  <td className="py-2 text-xs">{l.tax === 'EXEMPT' ? 'Exempt' : 'Taxable'}</td>
                  <td className="tabular py-2 text-right">{npr(l.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="text-sm">
              <tr>
                <td colSpan={2} className="pt-2 text-ink-soft">Taxable value</td>
                <td className="tabular pt-2 text-right">{npr(i.taxableAmount)}</td>
              </tr>
              <tr>
                <td colSpan={2} className="text-ink-soft">VAT {i.vatRate}%</td>
                <td className="tabular text-right">{npr(i.vatAmount)}</td>
              </tr>
              <tr className="font-bold">
                <td colSpan={2} className="pt-1">Total</td>
                <td className="tabular pt-1 text-right">{npr(i.total)}</td>
              </tr>
            </tfoot>
          </table>
          {data!.related.length > 0 && (
            <section>
              <h3 className="mb-2 font-bold text-ink">Same booking</h3>
              <ul className="space-y-1 text-sm">
                {data!.related.map((r) => (
                  <li key={r.id}>
                    <button className="font-mono text-xs font-bold text-brand-700 underline" onClick={() => onOpen(r.id)}>
                      {r.number}
                    </button>{' '}
                    {r.kind === 'INVOICE' ? 'Invoice' : 'Credit note'} · {npr(r.total)}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}

