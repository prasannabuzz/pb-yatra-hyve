/** One agency booking: pay it, download its documents, follow it, and cancel it under the supplier's rules. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Clock, Download, FileText, Wallet, XCircle } from 'lucide-react';
import type { B2bBookingDetail, CancellationQuote, PaymentMethodOption } from '@yatrahyve/shared';
import { StatusPill, npr } from '@yatrahyve/ui';
import { day, dt, fileUrl, get, goToGateway, message, post, type PaymentInitiation } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, KV, Loading, Note, Panel, Textarea, cx } from '../ui';
import { MoneyBreakdown, minutesLeft } from './book/parts';

const PAYABLE = ['RESERVED', 'PAYMENT_FAILED', 'PAYMENT_PENDING'];
const BEFORE_TICKET = ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', ...PAYABLE, 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'];
const REFUND_STATUS: Record<string, string> = { REQUESTED: 'waiting for YatraHyve Finance', PENDING: 'approved, being paid', PROCESSED: 'paid', REJECTED: 'declined' };
const CANCELLATION_STATUS: Record<string, string> = { REQUESTED: 'requested, YatraHyve is handling it', APPROVED: 'done', REJECTED: 'declined' };
const DOCS = ['TICKETED', 'CANCELLATION_REQUESTED'];

function PayPanel({ detail, onPaid }: { detail: B2bBookingDetail; onPaid: (d: B2bBookingDetail) => void }) {
  const b = detail.booking;
  const [methods, setMethods] = useState<PaymentMethodOption[] | null>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [instructions, setInstructions] = useState<string | null>(null);
  useEffect(() => {
    get<{ methods: PaymentMethodOption[] }>(`/bookings/${b.reference}/payment-methods`)
      .then((r) => {
        setMethods(r.methods);
        setChoice(r.methods.find((m) => m.available)?.code ?? '');
      })
      .catch((e) => setErr(message(e)));
  }, [b.reference, b.status]);
  const left = minutesLeft(b.holdExpiresAt);

  const pay = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ detail: B2bBookingDetail; initiation: PaymentInitiation | null }>(`/bookings/${b.reference}/pay`, { method: choice });
      if (r.initiation && goToGateway(r.initiation)) return;
      if (r.initiation?.kind === 'instructions') setInstructions(r.initiation.instructions);
      onPaid(r.detail);
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={<span className="flex items-center gap-2"><Wallet className="h-4 w-4 text-brand-700" aria-hidden /> Pay for this booking</span>} className="border-brand-200 ring-1 ring-brand-100" flush>
      <div className="space-y-4 p-4">
        {left != null && (
          <Note tone={left < 10 ? 'warning' : 'info'} icon={<Clock className="h-4 w-4" />}>
            {left > 0 ? `Seats are held for ${left} more minute${left === 1 ? '' : 's'}. Pay before then or the hold is released.` : 'The hold has expired. Search again to book.'}
          </Note>
        )}
        <ErrorNote msg={err} />
        {instructions && <Note title="How to pay">{instructions}</Note>}
        {!methods ? (
          <Loading rows={2} />
        ) : methods.length === 0 ? (
          <Note tone="warning">No payment method is set up for agencies yet. Contact YatraHyve.</Note>
        ) : (
          <fieldset className="space-y-2">
            <legend className="sr-only">Payment method</legend>
            {methods.map((m) => (
              <label key={m.code} className={cx('flex cursor-pointer items-start gap-3 rounded-xl border p-3', choice === m.code ? 'border-brand-600 bg-brand-50/50' : 'border-line', !m.available && 'cursor-not-allowed opacity-60')}>
                <input type="radio" name="method" className="mt-1" value={m.code} checked={choice === m.code} disabled={!m.available} onChange={() => setChoice(m.code)} />
                <span className="min-w-0">
                  <span className="block font-semibold text-ink">{m.code === 'wallet' ? 'Agency wallet (balance and credit)' : m.name}</span>
                  {m.reason ? <span className="block text-xs text-rhodo-700">{m.reason}</span> : m.code === 'wallet' && <span className="block text-xs text-ink-faint">Paid at once; the ticket is issued straight after.</span>}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-soft">
            Amount <span className="text-lg font-extrabold tabular-nums text-ink">{npr(b.totalAmount)}</span>
          </p>
          <Btn onClick={pay} loading={busy} disabled={!choice || left === 0}>
            Pay {npr(b.totalAmount)}
          </Btn>
        </div>
      </div>
    </Panel>
  );
}

function CancelPanel({ detail, onDone }: { detail: B2bBookingDetail; onDone: (d: B2bBookingDetail) => void }) {
  const b = detail.booking;
  const [quote, setQuote] = useState<CancellationQuote | null>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = async () => {
    setOpen(true);
    setErr(null);
    try {
      setQuote((await get<{ quote: CancellationQuote }>(`/bookings/${b.reference}/cancellation`)).quote);
    } catch (e) {
      setErr(message(e));
    }
  };
  const confirm = async () => {
    setBusy(true);
    setErr(null);
    try {
      onDone(await post<B2bBookingDetail>(`/bookings/${b.reference}/cancel`, { reason: reason.trim() || null }));
      setOpen(false);
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <Btn variant="secondary" onClick={load}>
        <XCircle className="h-4 w-4" aria-hidden /> Cancel this booking…
      </Btn>
    );
  return (
    <Panel title="Cancel this booking" flush>
      <div className="space-y-4 p-4">
        <ErrorNote msg={err} />
        {!quote && !err ? (
          <Loading rows={2} />
        ) : quote ? (
          <>
            {quote.mode === 'FREE' && <Note>Nothing has been paid, so the seats are released and there’s no charge.</Note>}
            {quote.mode === 'INSTANT' && (
              <Note tone="warning" title="Cancelled at once under the operator’s rules">
                <KV
                  cols={3}
                  items={[
                    ['Operator charge', `${npr(quote.operatorCharge)}${quote.chargePercent != null ? ` (${quote.chargePercent}%)` : ''}`],
                    ['Service fee kept', npr(quote.serviceFee)],
                    ['Refund', <span className="font-bold">{npr(quote.refundAmount)}</span>],
                  ]}
                />
                <p className="mt-2 text-xs">A wallet payment is refunded to your wallet.</p>
              </Note>
            )}
            {quote.mode === 'REQUEST' && (
              <Note tone="info" title="This sends a cancellation request">
                {quote.reason ?? 'YatraHyve cancels with the airline under the fare rules and lets you know the refund, if any.'}
              </Note>
            )}
            {quote.mode === 'NONE' && <Note tone="danger">{quote.reason ?? 'This booking can’t be cancelled online.'}</Note>}
            {quote.mode !== 'NONE' && (
              <>
                <label className="block text-sm font-semibold text-ink" htmlFor="cancel-reason">
                  Reason <span className="font-normal text-ink-faint">(optional)</span>
                </label>
                <Textarea id="cancel-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              </>
            )}
          </>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Btn variant="ghost" onClick={() => setOpen(false)}>
            Keep the booking
          </Btn>
          {quote && quote.mode !== 'NONE' && (
            <Btn variant="danger" loading={busy} onClick={confirm}>
              {quote.mode === 'REQUEST' ? 'Send cancellation request' : 'Cancel booking'}
            </Btn>
          )}
        </div>
      </div>
    </Panel>
  );
}

export function BookingDetailPage() {
  const { reference = '' } = useParams();
  const { can } = useBusiness();
  const loc = useLocation();
  const [params, setParams] = useSearchParams();
  const [d, setD] = useState<B2bBookingDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const verified = useRef(false);
  const state = (loc.state ?? {}) as { justBooked?: boolean; reservationError?: string | null };
  const paymentResult = params.get('payment');

  const load = useCallback(async () => {
    try {
      setD(await get<B2bBookingDetail>(`/bookings/${reference}`));
      setErr(null);
    } catch (e) {
      setErr(message(e));
    }
  }, [reference]);

  const verify = useCallback(async () => {
    setChecking(true);
    try {
      setD(await post<B2bBookingDetail>(`/bookings/${reference}/payments/verify`));
    } catch (e) {
      setErr(message(e));
    } finally {
      setChecking(false);
    }
  }, [reference]);

  useEffect(() => {
    // Back from a gateway: ask the server to check the payment (the browser's word is never taken).
    if (paymentResult && !verified.current) {
      verified.current = true;
      void verify();
    } else void load();
  }, [load, verify, paymentResult]);

  // While paid but not yet issued, look again every few seconds.
  const status = d?.booking.status;
  useEffect(() => {
    if (status !== 'PAYMENT_SUCCESS' && status !== 'TICKET_ISSUANCE_PENDING') return;
    const t = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(t);
  }, [status, load]);

  if (err && !d) return <ErrorNote msg={err} />;
  if (!d) return <Loading rows={6} />;
  const b = d.booking;

  return (
    <div className="space-y-5">
      <Link to="/bookings" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-soft hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All bookings
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">{b.productType === 'BUS' ? 'Bus' : 'Flight'} booking</p>
          <h1 className="font-mono text-2xl font-extrabold text-ink">{b.reference}</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Booked {dt(b.createdAt)} by {d.bookedBy.name ?? '—'}
            {b.pnr ? ` · PNR ${b.pnr}` : ''}
          </p>
        </div>
        <StatusPill status={b.status} label={b.statusLabel} />
      </div>

      <ErrorNote msg={err} />
      {state.reservationError && b.status !== 'RESERVED' && <Note tone="warning" title="The seats couldn’t be held">{state.reservationError}</Note>}
      {state.justBooked && b.status === 'RESERVED' && <Note tone="success">Seats are on hold for your customer. Pay below to issue the ticket.</Note>}
      {paymentResult && (
        <Note tone={b.status === 'PAYMENT_FAILED' ? 'danger' : 'info'}>
          {checking
            ? 'Checking the payment with the gateway…'
            : b.status === 'PAYMENT_FAILED'
              ? 'The payment didn’t go through. You can try again.'
              : PAYABLE.includes(b.status)
                ? 'We haven’t received the payment yet.'
                : 'Payment received.'}
          <button type="button" className="ml-2 font-semibold underline" onClick={() => setParams({}, { replace: true })}>
            Dismiss
          </button>
        </Note>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          {PAYABLE.includes(b.status) && can('b2b.booking.create') && <PayPanel detail={d} onPaid={setD} />}
          {b.status === 'PAYMENT_PENDING' && (
            <Btn variant="secondary" loading={checking} onClick={verify}>
              Check payment status
            </Btn>
          )}
          {(b.status === 'PAYMENT_SUCCESS' || b.status === 'TICKET_ISSUANCE_PENDING') && <Note tone="info">Paid. The {b.productType === 'BUS' ? 'operator is confirming the seats' : 'airline is issuing the ticket'}; this page updates by itself.</Note>}
          {b.status === 'TICKETING_FAILED' && <Note tone="warning">The ticket couldn’t be issued automatically. YatraHyve’s team is on it and will contact you.</Note>}

          <Panel title={b.productType === 'BUS' ? 'Trip' : 'Flights'} flush>
            <div className="p-4">
              {b.bus ? (
                <div className="space-y-1 text-sm">
                  <p className="font-semibold text-ink">
                    {b.bus.originName} → {b.bus.destinationName} · {day(b.bus.departureDate)}
                  </p>
                  <p className="text-ink-soft">
                    {b.bus.operatorName} · {b.bus.busType} · {b.bus.departureTime}–{b.bus.arrivalTime}
                  </p>
                  <p className="text-ink-soft">
                    Boarding {b.bus.boardingPoint.name} ({b.bus.boardingPoint.time}) · Dropping {b.bus.droppingPoint.name}
                  </p>
                  <p className="text-ink-soft">Seats {b.bus.seats.map((s) => s.seatNumber).join(', ')}</p>
                </div>
              ) : (
                <ul className="space-y-3 text-sm">
                  {b.segments.map((s) => (
                    <li key={s.id}>
                      <p className="font-semibold text-ink">
                        {s.origin} → {s.destination} · {day(s.departureDate)}
                      </p>
                      <p className="text-ink-soft">
                        {s.airlineName} {s.flightNumber} · {s.departureTime ?? '—'}–{s.arrivalTime ?? '—'}
                        {s.fareClass ? ` · Class ${s.fareClass}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>

          <Panel title="Passengers" flush>
            <ul className="divide-y divide-line text-sm">
              {b.passengers.map((p) => {
                const tickets = p.tickets.filter((t) => t.ticketNumber);
                return (
                  <li key={p.id} className="flex flex-wrap justify-between gap-2 px-4 py-3">
                    <span>
                      {p.title} {p.firstName} {p.lastName} <span className="text-ink-faint">· {p.paxType === 'CHILD' ? 'Child' : 'Adult'}</span>
                    </span>
                    {tickets.length > 0 && <span className="font-mono text-xs text-ink-soft">Ticket {tickets.map((t) => t.ticketNumber).join(', ')}</span>}
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel
            title="Your customer"
            actions={
              d.agencyCustomer && can('b2b.customer.manage') ? (
                <Link to={`/customers/${d.agencyCustomer.id}`} className="text-sm font-semibold text-brand-700 hover:underline">
                  Saved customer: {d.agencyCustomer.fullName}
                </Link>
              ) : undefined
            }
            flush
          >
            <div className="p-4">
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                {[
                  ['Name', b.contact.name],
                  ['Email', b.contact.email],
                  ['Mobile', b.contact.phone],
                ].map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{k}</dt>
                    <dd className="mt-0.5 truncate text-ink" title={v}>
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </Panel>

          {b.payments.length > 0 && (
            <Panel title="Payments" flush>
              <ul className="divide-y divide-line text-sm">
                {b.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span>
                      {p.gateway === 'wallet' ? 'Agency wallet' : p.gateway} · <span className="text-ink-faint">{dt(p.createdAt)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="tabular-nums">{npr(p.amount)}</span>
                      <StatusPill status={p.status} />
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {(b.cancellation || b.refund) && (
            <Panel title="Cancellation and refund" flush>
              <div className="p-4">
                <KV
                  cols={2}
                  items={[
                    ...(b.cancellation ? ([['Cancellation', `${CANCELLATION_STATUS[b.cancellation.status] ?? b.cancellation.status.toLowerCase()} · ${dt(b.cancellation.createdAt)}`]] as [string, string][]) : []),
                    ...(b.refund ? ([['Refund', `${npr(b.refund.amount)}${b.refund.method ? ` to ${b.refund.method === 'Agency wallet' || b.refund.method === 'wallet' ? 'your wallet' : b.refund.method}` : ''} · ${REFUND_STATUS[b.refund.status] ?? b.refund.status.toLowerCase()}`]] as [string, string][]) : []),
                  ]}
                />
              </div>
            </Panel>
          )}

          {can('b2b.booking.cancel') && !['CANCELLED', 'EXPIRED', 'FAILED', 'REFUNDED', 'REFUND_PENDING', 'CANCELLATION_REQUESTED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', 'RESERVATION_PENDING'].includes(b.status) && (
            <CancelPanel detail={d} onDone={setD} />
          )}
        </div>

        <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
          <Panel title="Price" flush>
            <div className="p-4">
              <MoneyBreakdown money={d.money} />
            </div>
          </Panel>
          <Panel title="Documents" flush>
            <ul className="space-y-2 p-4 text-sm">
              {DOCS.includes(b.status) ? (
                <li>
                  <a href={fileUrl(`/bookings/${b.reference}/eticket.pdf`)} className="inline-flex items-center gap-2 font-semibold text-brand-700 hover:underline">
                    <Download className="h-4 w-4" aria-hidden /> E-ticket (PDF)
                  </a>
                </li>
              ) : BEFORE_TICKET.includes(b.status) ? (
                <li className="text-ink-faint">The e-ticket is available once the ticket is issued.</li>
              ) : (
                <li className="text-ink-faint">No e-ticket: this booking isn’t active.</li>
              )}
              {d.invoices.map((i) => (
                <li key={i.id}>
                  <a href={fileUrl(`/bookings/${b.reference}/invoices/${i.id}/pdf`)} className="inline-flex items-center gap-2 font-semibold text-brand-700 hover:underline">
                    <FileText className="h-4 w-4" aria-hidden /> {i.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Invoice'} {i.number}
                  </a>
                  <span className="ml-1 text-xs text-ink-faint">{npr(i.total)}</span>
                </li>
              ))}
              {d.invoices.length === 0 && DOCS.includes(b.status) && <li className="text-ink-faint">The invoice appears here shortly after the ticket.</li>}
            </ul>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
