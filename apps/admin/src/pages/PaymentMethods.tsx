import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PAYMENT_CHANNEL_LABELS, PAYMENT_CHANNELS, type BankTransferView, type PaymentChannel, type PaymentMethodConfigView } from '@yatrahyve/shared';
import { dt, d, get, npr, post, put } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Panel, Status, Tabs, Tag } from '../ui';

const input = 'h-10 w-full rounded-lg border border-line-strong px-3 text-sm';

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
  return msg ? <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{msg}</div> : null;
}

/** What a customer actually sees: live, or why not. */
function LiveTag({ m }: { m: PaymentMethodConfigView }) {
  if (m.live) return <Tag tone="success">Offered{m.environment && m.environment !== 'production' ? ` · ${m.environment}` : ''}</Tag>;
  if (!m.configured) return <Tag tone="neutral">Not connected</Tag>;
  if (!m.enabled) return <Tag tone="neutral">Off</Tag>;
  return <Tag tone="warning">Needs details</Tag>;
}

const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));

function EditDrawer({ m, onClose, onSaved }: { m: PaymentMethodConfigView; onClose: () => void; onSaved: (msg: string) => void }) {
  const [enabled, setEnabled] = useState(m.enabled);
  const [label, setLabel] = useState(m.label ?? '');
  const [sortOrder, setSortOrder] = useState(String(m.sortOrder));
  const [minAmount, setMin] = useState(m.minAmount == null ? '' : String(m.minAmount));
  const [maxAmount, setMax] = useState(m.maxAmount == null ? '' : String(m.maxAmount));
  const [minHold, setHold] = useState(m.minHoldMinutes == null ? '' : String(m.minHoldMinutes));
  const [instructions, setInstructions] = useState(m.instructions ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const bank = m.kind === 'bank_transfer';

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await put(`/payment-methods/${m.id}`, {
        enabled,
        sortOrder: Number(sortOrder) || 0,
        label: label.trim() || null,
        minAmount: numOrNull(minAmount),
        maxAmount: numOrNull(maxAmount),
        minHoldMinutes: numOrNull(minHold),
        instructions: bank ? instructions.trim() || null : null,
        version: m.version,
      });
      onSaved(`${m.name} (${m.channel}) saved.`);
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
      title={`${m.name} · ${PAYMENT_CHANNEL_LABELS[m.channel]}`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy}>
            Save
          </Btn>
        </div>
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        <p className="text-sm text-ink-soft">{m.about}</p>
        {!m.configured && (
          <div className="rounded-lg border border-marigold-200 bg-marigold-50 px-4 py-2.5 text-sm text-marigold-800">
            This server has no working credentials for {m.name}, so it won’t be offered even when switched on. Credentials are set in the server’s environment, not here.
          </div>
        )}
        <label className="flex items-center gap-3 text-sm font-semibold text-ink">
          <input type="checkbox" className="h-4 w-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Offer {m.name} to {m.channel === 'B2B' ? 'agencies' : 'customers'}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name shown to payers" hint={`Blank: “${m.name}”`}>
            <input className={input} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
          </Field>
          <Field label="Order" hint="Lower comes first">
            <input className={input} type="number" min={0} max={1000} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
          </Field>
          <Field label="Minimum amount (NPR)" hint="Blank: no minimum">
            <input className={input} type="number" min={0} step="0.01" value={minAmount} onChange={(e) => setMin(e.target.value)} />
          </Field>
          <Field label="Maximum amount (NPR)" hint="Blank: no maximum">
            <input className={input} type="number" min={0} step="0.01" value={maxAmount} onChange={(e) => setMax(e.target.value)} />
          </Field>
          <Field label="Time left on seat hold (minutes)" hint={bank ? 'Only offered when finance has this long to confirm before the airline releases the seat' : 'Blank: no requirement'}>
            <input className={input} type="number" min={0} max={10080} value={minHold} onChange={(e) => setHold(e.target.value)} />
          </Field>
        </div>
        {bank && (
          <Field label="Account details and steps shown to customers" hint="Required to switch bank transfer on. Plain text; customers also see a reference to put in the remarks.">
            <textarea className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" rows={6} maxLength={2000} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder={'Pay to: …\nBank: …\nAccount no.: …'} />
          </Field>
        )}
        <KV items={[['Last changed', m.updatedByName ? `${dt(m.updatedAt)} by ${m.updatedByName}` : dt(m.updatedAt)], ['Version', m.version]]} />
      </div>
    </Drawer>
  );
}

export function PaymentMethodsPage() {
  const { can } = useAdmin();
  const canEdit = can('payment.config.manage');
  const [methods, setMethods] = useState<PaymentMethodConfigView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<PaymentMethodConfigView | null>(null);

  const load = useCallback(() => {
    get<{ methods: PaymentMethodConfigView[] }>('/payment-methods')
      .then((r) => setMethods(r.methods))
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="space-y-5">
      <PageHeader title="Payment methods" subtitle="Which ways to pay each channel offers, in what order and within what limits. A method is offered only when it’s switched on here and the server has working credentials for it." />
      <ErrorNote msg={err} />
      <Notice msg={note} />
      {!methods ? (
        <Loading />
      ) : (
        PAYMENT_CHANNELS.map((ch: PaymentChannel) => (
          <Panel key={ch} flush title={PAYMENT_CHANNEL_LABELS[ch]}>
            <DataTable
              rows={methods.filter((m) => m.channel === ch)}
              rowKey={(m) => m.id}
              onRowClick={canEdit ? setEditing : undefined}
              cardTitle={(m) => m.name}
              empty={<EmptyNote>No methods for this channel</EmptyNote>}
              columns={[
                { key: 'order', label: '#', hideOnCard: true, render: (m) => <span className="tabular-nums text-ink-faint">{m.sortOrder}</span> },
                {
                  key: 'name',
                  label: 'Method',
                  hideOnCard: true,
                  render: (m) => (
                    <span>
                      <span className="block font-semibold text-ink">{m.label ? `${m.label} (${m.name})` : m.name}</span>
                      <span className="block min-w-[18rem] max-w-md whitespace-normal text-xs text-ink-soft">{m.about}</span>
                    </span>
                  ),
                },
                { key: 'status', label: 'Status', render: (m) => <LiveTag m={m} /> },
                {
                  key: 'limits',
                  label: 'Limits',
                  render: (m) => (
                    <span className="whitespace-normal text-xs text-ink-soft">
                      {[m.minAmount != null && `from ${npr(m.minAmount)}`, m.maxAmount != null && `up to ${npr(m.maxAmount)}`, m.minHoldMinutes && `hold ≥ ${m.minHoldMinutes} min`].filter(Boolean).join(' · ') || '—'}
                    </span>
                  ),
                },
                { key: 'by', label: 'Last changed', render: (m) => <span className="text-xs text-ink-soft">{m.updatedByName ? `${d(m.updatedAt)} · ${m.updatedByName}` : '—'}</span> },
                ...(canEdit
                  ? [
                      {
                        key: 'act',
                        label: '',
                        render: (m: PaymentMethodConfigView) => (
                          <Btn size="sm" variant="secondary" onClick={(e) => (e.stopPropagation(), setEditing(m))}>
                            Edit
                          </Btn>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </Panel>
        ))
      )}
      {editing && (
        <EditDrawer
          m={editing}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            setNote(msg);
            load();
          }}
        />
      )}
    </div>
  );
}

// ================================================================ bank transfers

type Tab = 'OPEN' | 'LATE' | 'SUCCESS' | 'FAILED' | 'REFUNDED';

function DecideDrawer({ t, mode, onClose, onDone }: { t: BankTransferView; mode: 'confirm' | 'reject'; onClose: () => void; onDone: (msg: string) => void }) {
  const [amount, setAmount] = useState(String(t.amount));
  const [bankReference, setRef] = useState(t.reportedReference ?? '');
  const [reason, setReason] = useState('');
  const [received, setReceived] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const late = t.status === 'CANCELLED';
  const valid = mode === 'confirm' ? Number(amount) > 0 && bankReference.trim().length >= 4 : reason.trim().length >= 5 && (!received || bankReference.trim().length >= 4);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'confirm') {
        const r = await post<{ status: string }>(`/bank-transfers/${t.paymentId}/confirm`, { amountReceived: Number(amount), bankReference: bankReference.trim() });
        onDone(r.status === 'REFUNDED' ? `${t.reference}: money recorded. The booking had ended, so a refund was queued.` : `${t.reference} confirmed. Ticketing has started for ${t.bookingReference}.`);
      } else {
        const r = await post<{ status: string }>(`/bank-transfers/${t.paymentId}/reject`, { reason: reason.trim(), receivedAmount: received ? Number(received) : null, bankReference: bankReference.trim() || null });
        onDone(r.status === 'REFUNDED' ? `${t.reference} rejected; a refund of ${npr(Number(received))} was queued.` : `${t.reference} rejected. The customer can choose another way to pay.`);
      }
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
      title={mode === 'confirm' ? `Confirm transfer ${t.reference}` : `Reject transfer ${t.reference}`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant={mode === 'reject' ? 'danger' : 'primary'} onClick={submit} loading={busy} disabled={!valid}>
            {mode === 'confirm' ? 'Confirm money received' : 'Reject transfer'}
          </Btn>
        </div>
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        <KV
          items={[
            ['Booking', <Link className="font-mono hover:underline" to={`/bookings/${t.bookingReference}`}>{t.bookingReference}</Link>],
            ['Customer', t.customer],
            ['Amount due', npr(t.amount)],
            ['Seat hold', t.holdExpiresAt ? dt(t.holdExpiresAt) : '—'],
            ['Reported reference', t.reportedReference ?? 'Not reported yet'],
            ['Reported date', t.reportedDepositDate ? d(t.reportedDepositDate) : '—'],
          ]}
        />
        {late && mode === 'confirm' && (
          <div className="rounded-lg border border-marigold-200 bg-marigold-50 px-4 py-2.5 text-sm text-marigold-800">
            The seat hold ended before this was confirmed. Confirming records the money and queues a full refund; it doesn’t revive the booking.
          </div>
        )}
        {mode === 'confirm' ? (
          <>
            <p className="text-sm text-ink-soft">Only confirm once you’ve seen the money on the bank statement. Remarks should mention {t.reference}.</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Amount received (NPR)" hint={`At least ${npr(t.amount)}`}>
                <input className={input} type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
              <Field label="Bank statement reference">
                <input className={input} value={bankReference} maxLength={80} onChange={(e) => setRef(e.target.value)} />
              </Field>
            </div>
          </>
        ) : (
          <>
            <Field label="Reason" hint="The customer sees this">
              <textarea className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. No matching deposit on the statement" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Money that did arrive (NPR)" hint="Blank if nothing arrived. Anything entered is refunded.">
                <input className={input} type="number" min={0} step="0.01" value={received} onChange={(e) => setReceived(e.target.value)} />
              </Field>
              <Field label="Bank statement reference" hint="Needed when money arrived">
                <input className={input} value={bankReference} maxLength={80} onChange={(e) => setRef(e.target.value)} />
              </Field>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}

export function BankTransfersPage() {
  const { can } = useAdmin();
  const canDecide = can('payment.bank.verify');
  const [tab, setTab] = useState<Tab>('OPEN');
  const [rows, setRows] = useState<BankTransferView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{ t: BankTransferView; mode: 'confirm' | 'reject' } | null>(null);

  const load = useCallback(() => {
    setRows(null);
    get<{ transfers: BankTransferView[] }>(`/bank-transfers?status=${tab}`)
      .then((r) => setRows(r.transfers))
      .catch((e) => setErr(e.message));
  }, [tab]);
  useEffect(load, [load]);

  const actionable = tab === 'OPEN' || tab === 'LATE';
  return (
    <div className="space-y-5">
      <PageHeader title="Bank transfers" subtitle="Customers who chose bank transfer and told us they’ve paid. Match each one against the bank statement, then confirm it so ticketing starts, or reject it." />
      <ErrorNote msg={err} />
      <Notice msg={note} />
      <Panel
        flush
        title={
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'OPEN', label: 'Waiting' },
              { value: 'LATE', label: 'Hold ended' },
              { value: 'SUCCESS', label: 'Confirmed' },
              { value: 'FAILED', label: 'Rejected' },
              { value: 'REFUNDED', label: 'Refunded' },
            ]}
          />
        }
      >
        {!rows ? (
          <Loading />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(t) => t.paymentId}
            cardTitle={(t) => <span className="font-mono">{t.reference}</span>}
            empty={<EmptyNote>{tab === 'OPEN' ? 'No transfers waiting' : tab === 'LATE' ? 'No reported transfers whose seat hold ended' : 'None'}</EmptyNote>}
            columns={[
              {
                key: 'ref',
                label: 'Reference',
                hideOnCard: true,
                render: (t) => (
                  <span>
                    <span className="block font-mono text-sm">{t.reference}</span>
                    <Link className="text-xs text-ink-soft hover:underline" to={`/bookings/${t.bookingReference}`} onClick={(e) => e.stopPropagation()}>
                      {t.bookingReference} · {t.customer}
                    </Link>
                  </span>
                ),
              },
              { key: 'amount', label: 'Amount', className: 'text-right', render: (t) => <span className="font-mono font-semibold tabular-nums">{npr(t.verifiedAmount ?? t.amount)}</span> },
              {
                key: 'reported',
                label: 'Customer says',
                render: (t) =>
                  t.reportedReference ? (
                    <span className="whitespace-normal">
                      <span className="block font-mono text-sm">{t.reportedReference}</span>
                      <span className="block text-xs text-ink-soft">
                        {t.reportedDepositDate ? `Paid ${d(t.reportedDepositDate)} · ` : ''}told us {dt(t.reportedAt)}
                      </span>
                      {t.reportedNote && <span className="block text-xs text-ink-soft">“{t.reportedNote}”</span>}
                    </span>
                  ) : (
                    <span className="text-xs text-ink-faint">Not reported yet</span>
                  ),
              },
              {
                key: 'hold',
                label: actionable ? 'Seat hold ends' : 'Decided',
                render: (t) =>
                  actionable ? (
                    <span className={t.holdExpiresAt && Date.parse(t.holdExpiresAt) - Date.now() < 30 * 60_000 ? 'font-semibold text-rhodo-700' : 'text-ink-soft'}>{t.holdExpiresAt ? dt(t.holdExpiresAt) : '—'}</span>
                  ) : (
                    <span className="whitespace-normal text-xs text-ink-soft">
                      <Status s={t.status} /> {t.decidedByName ? `${t.decidedByName} · ` : ''}
                      {dt(t.verifiedAt)}
                      {t.failureReason && <span className="block text-rhodo-700">{t.failureReason}</span>}
                    </span>
                  ),
              },
              ...(canDecide && actionable
                ? [
                    {
                      key: 'act',
                      label: '',
                      render: (t: BankTransferView) => (
                        <div className="flex justify-end gap-2 whitespace-nowrap">
                          {tab === 'OPEN' && (
                            <Btn size="sm" variant="secondary" onClick={() => setDeciding({ t, mode: 'reject' })}>
                              Reject
                            </Btn>
                          )}
                          <Btn size="sm" onClick={() => setDeciding({ t, mode: 'confirm' })}>
                            {tab === 'LATE' ? 'Record & refund' : 'Confirm'}
                          </Btn>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Panel>
      {deciding && (
        <DecideDrawer
          t={deciding.t}
          mode={deciding.mode}
          onClose={() => setDeciding(null)}
          onDone={(msg) => {
            setDeciding(null);
            setNote(msg);
            load();
          }}
        />
      )}
    </div>
  );
}
