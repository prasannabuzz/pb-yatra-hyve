import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BedDouble, Bus, Car, Mountain, ShieldCheck, Download, ScrollText, Smartphone } from 'lucide-react';
import { CABIN_LABELS, formatDuration, NOTIFICATION_CHANNEL_LABELS, NOTIFICATION_EVENT_INFO, type BookingNote, type BookingSummary, type JournalView, type NotificationChannel, type NotificationEvent, type PriceQuoteView, type TimelineEvent, type EsimUsageView, type InvoiceView, REFUND_STATUS_LABELS, type RefundStatus } from '@yatrahyve/shared';
import { useAdmin } from '../context';
import { dt, get, npr, post } from '../api';
import { Btn, ErrorNote, Json, Loading, PageHeader, Panel, StatCard, Status, Table } from '../ui';
import { paymentOf, ticketOf } from './Bookings';
import { printTicket } from './Queues';
import { QuoteBreakdown } from './Pricing';
import { JournalDrawer, JournalList } from './Finance';
import { InvoiceDrawer } from './FinanceOps';
import { BookingSupportPanel } from './Support';
import { BusItinerary, NotesPanel, TimelinePanel, supplierWord } from './BookingOps';

interface Detail {
  booking: BookingSummary;
  internal: { id: string; provider: string; providerTransactionId: string; netFareTotal: number; markupTotal: number; serviceFeeTotal: number; discountTotal: number; agencyCommissionTotal: number; agencyMarkupTotal?: number; ticketingAttempts: number; reconcileAttempts: number; lastError: string | null; updatedAt: string };
  history: { id: string; fromStatus: string | null; toStatus: string; actorType: string; actorId: string | null; reason: string | null; createdAt: string }[];
  payments: { id: string; gateway: string; merchantReference: string; gatewayReference: string | null; status: string; amount: number; verifiedAmount: number | null; failureReason: string | null; createdAt: string; verifiedAt: string | null; events: { id: string; type: string; payload: unknown; createdAt: string }[] }[];
  reservations: { id: string; status: string; pnr: string | null; providerReference: string | null; holdExpiresAt: string | null; expirySource: string | null; createdAt: string }[];
  apiCalls: { id: string; provider: string; operation: string; outcome: string; responseStatus: number | null; durationMs: number | null; createdAt: string; requestBody: unknown; responseBody: unknown; errorMessage: string | null }[];
  notifications: { id: string; template: string; event?: string; channel?: string; status: string; recipient: string; attempts?: number; createdAt: string; sentAt?: string | null; error: string | null; sensitive?: boolean }[];
  cancellations: { id: string; status: string; reason: string | null; resolutionNote: string | null; createdAt: string }[];
  refunds: { id: string; status: string; amount: number; reason: string | null; gatewayReference: string | null; createdAt: string }[];
  /** 3.5. null when the viewer has no finance access. */
  invoices?: InvoiceView[] | null;
  /** null when the viewer has no pricing access. */
  priceQuotes: PriceQuoteView[] | null;
  /** 3.1. Older demo data may not have them. */
  notes?: BookingNote[];
  timeline?: TimelineEvent[];
}

export function BookingDetailPage() {
  const { ref = '' } = useParams();
  const { can, demo } = useAdmin();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [openCall, setOpenCall] = useState<string | null>(null);
  const [invoice, setInvoice] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [refundAmount, setRefundAmount] = useState('');

  const load = useCallback(() => get<Detail>(`/bookings/${ref}`).then(setD).catch((e) => setErr(e.message)), [ref]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (name: string, path: string, body: unknown = {}) => {
    if (!confirm(`Confirm: ${name}?`)) return;
    setBusy(name);
    setErr(null);
    try {
      await post(path, body);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!d) return err ? <ErrorNote msg={err} /> : <Loading rows={8} />;
  const b = d.booking;
  const paid = d.payments.find((p) => p.status === 'SUCCESS');
  const isBus = b.productType === 'BUS' && !!b.bus;
  const supplier = supplierWord(b.productType);
  const route = b.rental ? `${b.rental.trip.pickup.name} → ${b.rental.trip.dropoff.name} · ${b.rental.trip.pickupDate} ${b.rental.trip.pickupTime}${b.rental.trip.kind === 'HIRE' ? ` → ${b.rental.trip.endDate}` : ''} · ${b.rental.categoryLabel} · ${b.rental.partnerName}` : b.insurance ? `${b.insurance.planName} insurance · ${b.insurance.zoneLabel} · ${b.insurance.startDate} → ${b.insurance.endDate} · ${b.insurance.travellers.length} traveller${b.insurance.travellers.length === 1 ? '' : 's'}` : b.tour ? `${b.tour.title} · ${b.tour.departureDate} ${b.tour.startTime} · ${b.tour.travellers.length} traveller${b.tour.travellers.length === 1 ? '' : 's'}` : b.hotel ? `${b.hotel.hotelName}, ${b.hotel.city} · ${b.hotel.checkIn} → ${b.hotel.checkOut} · ${b.hotel.rooms.length} room${b.hotel.rooms.length === 1 ? '' : 's'}` : b.esim ? `eSIM · ${b.esim.quantity} × ${b.esim.packageTitle} · ${b.esim.destinationName}` : isBus ? `${b.bus!.originName} → ${b.bus!.destinationName} · ${b.bus!.departureDate} ${b.bus!.departureTime} · ${b.bus!.operatorName}` : b.segments.map((s) => `${s.origin}→${s.destination}`).join(' · ');

  return (
    <div className="space-y-4">
      <PageHeader
        title={b.reference}
        crumbs={[['Bookings', '/bookings'], [b.reference]]}
        subtitle={b.productType === 'ESIM' || b.productType === 'HOTEL' ? `${route} · ${b.contact.name}` : `${route} · ${b.passengers.length} passenger${b.passengers.length > 1 ? 's' : ''} · ${b.contact.name}`}
        actions={
          <>
            <Status s={b.status} label={b.statusLabel} />
            {b.agency && (
              <span className="rounded-lg bg-violet-50 px-2.5 py-1 text-sm font-semibold text-violet-700 ring-1 ring-violet-200" title={b.agency.name}>
                Agency {b.agency.code}
              </span>
            )}
            {isBus && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-sm font-semibold text-sky-700 ring-1 ring-sky-200">
                <Bus className="h-4 w-4" /> Bus
              </span>
            )}
            {b.esim && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-sm font-semibold text-sky-700 ring-1 ring-sky-200">
                <Smartphone className="h-4 w-4" /> eSIM{b.esim.testInventory ? ' · test' : ''}
              </span>
            )}
            {b.tour && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-sm font-semibold text-sky-700 ring-1 ring-sky-200">
                <Mountain className="h-4 w-4" /> Tour{b.tour.sample ? ' · sample' : ''}
              </span>
            )}
            {b.insurance && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-sm font-semibold text-sky-700 ring-1 ring-sky-200">
                <ShieldCheck className="h-4 w-4" /> Insurance{b.insurance.testInventory ? ' · test' : ''}
              </span>
            )}
            {b.rental && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-sm font-semibold text-sky-700 ring-1 ring-sky-200">
                <Car className="h-4 w-4" /> Rental{b.rental.testInventory ? ' · test' : b.rental.sample ? ' · sample' : ''}
              </span>
            )}
            {b.hotel && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-sm font-semibold text-sky-700 ring-1 ring-sky-200">
                <BedDouble className="h-4 w-4" /> Hotel{b.hotel.testInventory ? ' · test' : ''}
              </span>
            )}
            {b.pnr && <span className="rounded-lg bg-white px-2.5 py-1 font-mono text-sm font-bold ring-1 ring-line">{isBus ? 'Operator PNR' : b.hotel ? 'Hotel confirmation' : b.tour ? 'Tour confirmation' : b.insurance ? 'Policy' : b.rental ? 'Rental confirmation' : b.esim ? 'Supplier order' : 'PNR'} {b.pnr}</span>}
            {can('audit.view') && (
              <Link to={`/audit?entityType=booking&entityId=${d.internal.id}`} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-white px-3 text-sm font-semibold text-ink hover:bg-mist">
                <ScrollText className="h-4 w-4" /> Audit trail
              </Link>
            )}
            {b.passengers.some((p) => p.tickets.some((t) => t.ticketNumber)) && (
              <Btn variant="secondary" onClick={() => printTicket(b, demo)}>
                <Download className="h-4 w-4" /> E-ticket
              </Btn>
            )}
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          label={b.agency ? 'Agency price' : 'Customer total'}
          value={npr(b.totalAmount)}
          hint={d.internal.agencyMarkupTotal ? `Their customer pays ${npr(b.totalAmount + d.internal.agencyMarkupTotal)} (agency markup ${npr(d.internal.agencyMarkupTotal)}, not ours)` : undefined}
        />
        <StatCard label={`Net fare (${supplier})`} value={npr(d.internal.netFareTotal)} tone="info" />
        <StatCard
          label="YatraHyve revenue"
          value={npr(d.internal.markupTotal + d.internal.serviceFeeTotal - d.internal.discountTotal - d.internal.agencyCommissionTotal)}
          hint={d.internal.agencyCommissionTotal ? `after ${npr(d.internal.agencyCommissionTotal)} agency commission` : 'Markup + fees − discounts'}
          tone="success"
        />
        <StatCard label="Payment" value={<Status s={paymentOf({ ...(b as any), segments: [], adults: 0, children: 0, contactName: '' })} />} hint={paid ? `${paid.gateway} · ${dt(paid.verifiedAt)}` : 'No verified payment'} />
        <StatCard label={b.productType === 'ESIM' ? 'eSIM delivery' : b.productType === 'HOTEL' ? 'Hotel confirmation' : 'Ticket'} value={<Status s={ticketOf({ ...(b as any), segments: [], adults: 0, children: 0, contactName: '', ticketStatus: ticketRowStatus(b) })} />} hint={`${d.internal.ticketingAttempts} ${b.productType === 'ESIM' ? 'delivery' : 'issue'} attempt(s)`} />
      </div>
      <ErrorNote msg={err} />

      <Panel title="Operations">
        <div className="flex flex-wrap gap-2">
          {can('booking.reconcile') && (
            <Btn variant="secondary" loading={busy === 'Reconcile'} onClick={() => act('Reconcile', `/bookings/${b.reference}/reconcile`)}>
              Reconcile payment & ticket
            </Btn>
          )}
          {can('booking.ticketing.retry') && b.status === 'TICKETING_FAILED' && (
            <Btn loading={busy === 'Retry ticketing'} onClick={() => act('Retry ticketing', `/bookings/${b.reference}/retry-ticketing`)}>
              {b.esim ? 'Retry eSIM delivery (lookup first)' : b.hotel ? 'Retry hotel confirmation (lookup first)' : b.tour ? 'Retry place confirmation (lookup first)' : b.insurance ? 'Retry policy issue (lookup first)' : b.rental ? 'Retry rental confirmation (lookup first)' : 'Retry ticketing (lookup first)'}
            </Btn>
          )}
          {can('refund.initiate') && paid && ['TICKETING_FAILED', 'CANCELLED', 'EXPIRED'].includes(b.status) && (
            <Btn variant="danger" loading={busy === 'Start refund'} onClick={() => act('Start refund', `/bookings/${b.reference}/start-refund`, { reason: note || 'Refund approved by operations', amount: refundAmount ? Number(refundAmount) : undefined })}>
              Start refund
            </Btn>
          )}
        </div>
        {b.status === 'CANCELLATION_REQUESTED' && can('booking.cancellation.resolve') && (
          <div className="mt-4 space-y-2 rounded-lg border border-marigold-100 bg-marigold-50 p-3">
            <p className="text-sm font-semibold text-marigold-700">
              Customer requested cancellation. Cancel it with the {isBus ? `operator (${b.bus!.operatorName})` : 'airline'} first, then record the outcome here{isBus ? '; approving releases the seats.' : '.'}
            </p>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={`Resolution note (${supplier} reference, cancellation rule applied…)`} aria-label="Resolution note" className="w-full rounded-lg border border-line p-2 text-sm" rows={2} />
            <div className="flex flex-wrap items-center gap-2">
              <input value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} placeholder="Refund NPR (optional)" aria-label="Refund amount in NPR" inputMode="decimal" className="h-9 w-48 rounded-lg border border-line px-2 text-sm" />
              <Btn disabled={note.trim().length < 3} loading={busy === 'Approve cancellation'} onClick={() => act('Approve cancellation', `/bookings/${b.reference}/cancellation`, { approve: true, note, refundAmount: refundAmount ? Number(refundAmount) : undefined })}>
                Approve
              </Btn>
              <Btn variant="secondary" disabled={note.trim().length < 3} loading={busy === 'Reject cancellation'} onClick={() => act('Reject cancellation', `/bookings/${b.reference}/cancellation`, { approve: false, note })}>
                Reject
              </Btn>
            </div>
          </div>
        )}
        {d.internal.lastError && <p className="mt-3 text-sm text-red-700">Last error: {d.internal.lastError}</p>}
      </Panel>

      {d.priceQuotes && d.priceQuotes.length > 0 && <PriceQuotesPanel quotes={d.priceQuotes} />}
      {can('finance.ledger.view') && <LedgerPanel reference={b.reference} />}
      <BookingSupportPanel reference={b.reference} />
      {isBus && <BusItinerary bus={b.bus!} pnr={b.pnr} passengers={b.passengers} />}
      {b.esim && <EsimOpsPanel b={b} e={b.esim} />}
      {b.intlFlight && <IntlOpsPanel f={b.intlFlight} status={b.status} />}
      {b.hotel && <HotelOpsPanel h={b.hotel} />}
      {b.tour && <TourOpsPanel t={b.tour} />}
      {b.insurance && <InsuranceOpsPanel p={b.insurance} />}
      {b.rental && <RentalOpsPanel r={b.rental} reference={b.reference} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Booking">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-ink-soft">Provider</dt>
            <dd>{d.internal.provider}</dd>
            <dt className="text-ink-soft">{isBus ? 'Operator booking id' : b.productType === 'ESIM' ? 'Supplier transaction id' : b.productType === 'HOTEL' ? 'Our reference with the supplier' : 'Airline transaction_id'}</dt>
            <dd className="font-mono text-xs">{d.internal.providerTransactionId}</dd>
            <dt className="text-ink-soft">Customer total</dt>
            <dd className="tabular">{npr(b.totalAmount)}</dd>
            <dt className="text-ink-soft">Net fare ({supplier})</dt>
            <dd className="tabular">{npr(d.internal.netFareTotal)}</dd>
            {d.internal.markupTotal > 0 && (
              <>
                <dt className="text-ink-soft">Markup</dt>
                <dd className="tabular">{npr(d.internal.markupTotal)}</dd>
              </>
            )}
            <dt className="text-ink-soft">Service fee</dt>
            <dd className="tabular">{npr(d.internal.serviceFeeTotal)}</dd>
            {d.internal.discountTotal > 0 && (
              <>
                <dt className="text-ink-soft">Discount</dt>
                <dd className="tabular">
                  −{npr(d.internal.discountTotal)}
                  {b.coupon && (
                    <span className="block text-xs text-ink-soft">
                      incl. coupon{' '}
                      <Link to="/coupons" className="font-mono font-bold text-brand-700 hover:underline">
                        {b.coupon.code}
                      </Link>{' '}
                      −{npr(b.coupon.discount)}
                    </span>
                  )}
                </dd>
              </>
            )}
            <dt className="text-ink-soft">Hold expires</dt>
            <dd>{dt(b.holdExpiresAt)}</dd>
            <dt className="text-ink-soft">Issue attempts / lookups</dt>
            <dd>
              {d.internal.ticketingAttempts} / {d.internal.reconcileAttempts}
            </dd>
            <dt className="text-ink-soft">Contact</dt>
            <dd>
              {b.contact.name}
              <br />
              {b.contact.phone}
              <br />
              {b.contact.email}
            </dd>
            {b.channel === 'B2C' && b.market && (
              <>
                <dt className="text-ink-soft">Market</dt>
                <dd>{b.market}</dd>
              </>
            )}
          </dl>
          <div className="mt-4 space-y-2 text-sm">
            {b.segments.map((s) => (
              <div key={s.id} className="rounded-lg bg-mist px-3 py-2">
                <b>{s.direction}</b> {s.flightNumber} {s.origin}→{s.destination} {s.departureDate} {s.departureTime ?? ''}–{s.arrivalTime ?? ''} {s.fareClass ? `· ${s.fareClass}` : ''}
              </div>
            ))}
          </div>
        </Panel>
        {b.passengers.length > 0 && (
        <Panel title={b.hotel ? 'Lead guests' : b.rental ? 'Lead passenger' : b.tour || b.insurance ? 'Travellers' : 'Passengers & tickets'}>
          <Table head={['Name', 'Type', 'Gender', 'Nat.', 'Ticket(s)']}>
            {b.passengers.map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-2 font-semibold">
                  {p.title} {p.firstName} {p.lastName}
                </td>
                <td className="px-3 py-2">{p.paxType}</td>
                <td className="px-3 py-2">{p.gender}</td>
                <td className="px-3 py-2">
                  {p.nationality}
                  {p.document && <span className="block text-xs text-ink-faint">PP {p.document.country} ••••{p.document.last4} · exp {p.document.expiry}</span>}
                </td>
                <td className="px-3 py-2 font-mono text-xs">{[...new Set(p.tickets.map((t) => `${t.ticketNumber ?? '(no number)'} ${t.status}`))].join(', ') || '—'}</td>
              </tr>
            ))}
          </Table>
        </Panel>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <TimelinePanel events={d.timeline} />
        <NotesPanel reference={b.reference} notes={d.notes} canAdd={can('booking.note.add')} onAdded={load} />
      </div>

      <Panel title="Lifecycle history" subtitle="Every status change, with who made it">
        <ol className="space-y-2 text-sm">
          {d.history.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-2">
              <span className="w-40 shrink-0 text-xs text-ink-faint">{dt(h.createdAt)}</span>
              {h.fromStatus && (
                <>
                  <Status s={h.fromStatus} /> →
                </>
              )}
              <Status s={h.toStatus} />
              <span className="text-xs text-ink-soft">
                [{h.actorType}] {h.reason}
              </span>
            </li>
          ))}
        </ol>
      </Panel>

      <Panel title="Payments">
        {d.payments.length === 0 && <p className="text-sm text-ink-faint">No payment attempts</p>}
        <div className="space-y-3">
          {d.payments.map((p) => (
            <div key={p.id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <Status s={p.status} />
                <b>{p.gateway}</b>
                <span className="font-mono text-xs">{p.merchantReference}</span>
                <span className="font-mono text-xs text-ink-soft">gw: {p.gatewayReference ?? '—'}</span>
                <span className="tabular">
                  {npr(p.amount)} {p.verifiedAmount != null && `(verified ${npr(p.verifiedAmount)})`}
                </span>
                <span className="text-xs text-ink-faint">{dt(p.createdAt)}</span>
              </div>
              {p.failureReason && <p className="mt-1 text-xs text-red-700">{p.failureReason}</p>}
              <ul className="mt-2 space-y-0.5 text-xs text-ink-soft">
                {p.events.map((e) => (
                  <li key={e.id}>
                    {dt(e.createdAt)} · <b>{e.type}</b> {e.type !== 'INITIATED' && JSON.stringify(e.payload)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Reservations">
          {d.reservations.map((r) => (
            <p key={r.id} className="text-sm">
              <Status s={r.status} /> {r.pnr ?? ''} · expires {dt(r.holdExpiresAt)} ({r.expirySource})
            </p>
          ))}
        </Panel>
        <Panel title="Messages sent" actions={can('notification.view') || can('notification.manage') ? <Link to={`/notifications`} className="text-xs font-semibold text-brand-700">All messages</Link> : undefined}>
          {d.notifications.length === 0 && <p className="text-sm text-ink-faint">None</p>}
          <ul className="space-y-1.5">
            {d.notifications.map((n) => (
              <li key={n.id} className="text-sm">
                <Status s={n.status} label={n.status === 'FAILED' ? 'Retrying' : n.status === 'DEAD' ? 'Failed' : undefined} /> <b className="font-semibold">{NOTIFICATION_EVENT_INFO[n.template as NotificationEvent]?.label ?? n.template}</b>
                {n.channel && <span className="text-ink-soft"> · {NOTIFICATION_CHANNEL_LABELS[n.channel as NotificationChannel] ?? n.channel}</span>}
                <span className="text-xs text-ink-faint"> · {dt(n.sentAt ?? n.createdAt)}</span>
                {n.error && <span className="block text-xs text-rhodo-700">{n.error}</span>}
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Cancellations & refunds">
          {[...d.cancellations.map((c) => `Cancellation ${c.status}: ${c.reason ?? ''} ${c.resolutionNote ? `— ${c.resolutionNote}` : ''}`), ...d.refunds.map((r) => `Refund ${REFUND_STATUS_LABELS[r.status as RefundStatus] ?? r.status}: ${npr(r.amount)} ${r.gatewayReference ?? ''}`)].map((t) => (
            <p key={t} className="text-sm">
              {t}
            </p>
          ))}
          {d.refunds.length > 0 && (
            <Link to="/refunds" className="mt-2 inline-block text-xs font-semibold text-brand-700">
              Open refunds
            </Link>
          )}
        </Panel>
        {d.invoices && (
          <Panel title="Invoices" subtitle="Issued when the ticket is issued; a credit note for each refund paid">
            {d.invoices.length === 0 ? (
              <p className="text-sm text-ink-soft">None issued for this booking.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {d.invoices.map((i) => (
                  <li key={i.id}>
                    <button className="font-mono text-xs font-bold text-brand-700 underline" onClick={() => setInvoice(i.id)}>
                      {i.number}
                    </button>{' '}
                    {i.kind === 'INVOICE' ? 'Invoice' : 'Credit note'} · {npr(i.total)} · {dt(i.issuedAt)}
                  </li>
                ))}
              </ul>
            )}
            <InvoiceDrawer id={invoice} onClose={() => setInvoice(null)} onOpen={setInvoice} />
          </Panel>
        )}
      </div>

      <Panel title={`${isBus ? 'Operator' : 'Airline'} & gateway API calls (masked)`}>
        <Table head={['Time', 'Provider', 'Operation', 'Outcome', 'HTTP', 'ms', '']}>
          {d.apiCalls.map((c) => (
            <Fragment key={c.id}>
              <tr>
                <td className="px-3 py-2 text-xs">{dt(c.createdAt)}</td>
                <td className="px-3 py-2">{c.provider}</td>
                <td className="px-3 py-2">{c.operation}</td>
                <td className="px-3 py-2">
                  <Status s={c.outcome} />
                </td>
                <td className="px-3 py-2">{c.responseStatus ?? '—'}</td>
                <td className="px-3 py-2 tabular">{c.durationMs ?? '—'}</td>
                <td className="px-3 py-2">
                  <button className="text-xs font-semibold text-brand-700" onClick={() => setOpenCall(openCall === c.id ? null : c.id)}>
                    {openCall === c.id ? 'Hide' : 'Payloads'}
                  </button>
                </td>
              </tr>
              {openCall === c.id && (
                <tr>
                  <td colSpan={7} className="space-y-2 px-3 pb-3">
                    {c.errorMessage && <p className="text-xs text-red-700">{c.errorMessage}</p>}
                    <div className="grid gap-2 lg:grid-cols-2">
                      <Json value={c.requestBody} />
                      <Json value={c.responseBody} />
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </Table>
      </Panel>
    </div>
  );
}

function PriceQuotesPanel({ quotes }: { quotes: PriceQuoteView[] }) {
  const [i, setI] = useState(0);
  const q = quotes[i];
  return (
    <Panel
      title="Price quote"
      subtitle={`${q.reason === 'BOOKING' ? 'Priced when booked' : 'Re-priced at revalidation'} · ${dt(q.createdAt)} · ${q.channel}`}
      actions={
        quotes.length > 1 && (
          <select value={i} onChange={(e) => setI(Number(e.target.value))} className="h-8 rounded-lg border border-line px-2 text-sm" aria-label="Quote">
            {quotes.map((x, k) => (
              <option key={x.id} value={k}>
                {k === 0 ? 'Current' : 'Earlier'} · {x.reason === 'BOOKING' ? 'booking' : 'revalidation'} · {dt(x.createdAt)}
              </option>
            ))}
          </select>
        )
      }
    >
      <div className="max-w-xl">
        <QuoteBreakdown lines={q.lines} totals={q} />
      </div>
    </Panel>
  );
}

/** Journals this booking produced (payments, ticket, refunds). Finance only. */
function LedgerPanel({ reference }: { reference: string }) {
  const [journals, setJournals] = useState<JournalView[] | null>(null);
  const [open, setOpen] = useState<JournalView | null>(null);
  useEffect(() => {
    get<{ journals: JournalView[] }>(`/finance/journals?booking=${reference}&pageSize=50`)
      .then((r) => setJournals(r.journals))
      .catch(() => setJournals([]));
  }, [reference]);
  if (!journals?.length) return null;
  return (
    <Panel title="Ledger" subtitle="Journals posted for this booking" flush>
      <JournalList journals={journals} onOpen={setOpen} />
      <JournalDrawer journal={open} onClose={() => setOpen(null)} />
    </Panel>
  );
}

/**
 * eSIM (6.2): what was ordered, delivery attempts and the supplier's order, and each eSIM's ICCID with a data-usage
 * check. Operations never sees the activation code or QR code: only the customer and the agency do.
 */
/** International flight (6.3): the supplier's order, fare and rules. Passports show only the last four characters. */
/** The tickets' own status when they all agree (VOID, REFUNDED, ISSUED…), so a cancelled ticket doesn't read "None". */
function ticketRowStatus(b: BookingSummary): string | undefined {
  const all = [...new Set(b.passengers.flatMap((p) => p.tickets.map((t) => t.status)))];
  return all.length === 1 ? all[0] : undefined;
}

/** Hotel (6.4): the supplier's booking and the hotel's own number, the stay, lead guests and cancellation terms. */
function HotelOpsPanel({ h }: { h: NonNullable<BookingSummary['hotel']> }) {
  return (
    <Panel title="Hotel" subtitle="Booked with the supplier straight after payment. A retry looks the booking up by our reference first, so nothing is booked twice.">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-4">
        <dt className="text-ink-soft">Supplier</dt>
        <dd>
          {h.supplier}
          {h.testInventory ? ' · test' : ''}
        </dd>
        <dt className="text-ink-soft">Supplier booking</dt>
        <dd className="font-mono text-xs">{h.supplierReference ?? '—'}</dd>
        <dt className="text-ink-soft">Hotel confirmation</dt>
        <dd className="font-mono text-xs">{h.hotelConfirmation ?? '—'}</dd>
        <dt className="text-ink-soft">Confirmed</dt>
        <dd>{h.confirmedAt ? dt(h.confirmedAt) : '—'}</dd>
        <dt className="text-ink-soft">Hotel</dt>
        <dd>
          {h.hotelName}
          {h.stars ? ` · ${h.stars}★` : ''}
        </dd>
        <dt className="text-ink-soft">Address</dt>
        <dd>
          {h.address.toLowerCase().includes(h.city.toLowerCase()) ? h.address : `${h.address}, ${h.city}`}, {h.country}
          {h.phone ? ` · ${h.phone}` : ''}
        </dd>
        <dt className="text-ink-soft">Stay</dt>
        <dd>
          {h.checkIn} → {h.checkOut} · {h.nights} night{h.nights === 1 ? '' : 's'}
        </dd>
        <dt className="text-ink-soft">Room</dt>
        <dd>
          {h.rooms.length} × {h.roomName} · {h.boardLabel}
        </dd>
        <dt className="text-ink-soft">Refundable</dt>
        <dd>{h.cancellation.refundable ? (h.cancellation.freeUntil ? `Free until ${dt(h.cancellation.freeUntil)}` : 'With a charge') : 'No'}</dd>
        <dt className="text-ink-soft">Pay at hotel</dt>
        <dd>{h.payAtHotel ? `${h.payAtHotel.currency} ${h.payAtHotel.amount}` : '—'}</dd>
        <dt className="text-ink-soft">Cancelled</dt>
        <dd>{h.cancelledAt ? dt(h.cancelledAt) : '—'}</dd>
      </dl>
      <ul className="mt-4 space-y-1 text-sm">
        {h.rooms.map((r, i) => (
          <li key={i} className="rounded-lg bg-mist px-3 py-1.5">
            <b>Room {i + 1}</b> · {r.leadGuest} · {r.adults} adult{r.adults === 1 ? '' : 's'}
            {r.childAges.length ? `, children aged ${r.childAges.join(', ')}` : ''}
          </li>
        ))}
      </ul>
      {h.specialRequests && <p className="mt-2 text-sm text-ink-soft">Requests: {h.specialRequests}</p>}
      <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-ink-soft">
        {h.cancellation.summary.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </Panel>
  );
}

/** Travel insurance (6.6): the insurer's policy, the period, travellers, covers and the free-look window. */
function InsuranceOpsPanel({ p }: { p: NonNullable<BookingSummary['insurance']> }) {
  return (
    <Panel title="Travel insurance" subtitle="Paid first, then issued by the insurer. A retry looks the policy up by our reference first, so a policy is never issued twice. Free-look cancellation refunds the full premium; our fee is kept.">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-4">
        <dt className="text-ink-soft">Plan</dt>
        <dd>
          {p.planName} <span className="font-mono text-xs text-ink-faint">{p.planCode}</span>
          {p.testInventory ? ' · test insurer' : ''}
        </dd>
        <dt className="text-ink-soft">Insurer</dt>
        <dd>
          {p.insurerName} <span className="font-mono text-xs text-ink-faint">{p.supplier}</span>
        </dd>
        <dt className="text-ink-soft">Zone</dt>
        <dd>
          {p.zoneLabel} · {p.countries.map((c) => c.code).join(', ')}
        </dd>
        <dt className="text-ink-soft">Period</dt>
        <dd>
          {p.startDate} → {p.endDate} ({p.days} days)
        </dd>
        <dt className="text-ink-soft">Policy</dt>
        <dd className="font-mono text-xs">{p.policyNumber ?? '—'}</dd>
        <dt className="text-ink-soft">Issued</dt>
        <dd>{p.issuedAt ? dt(p.issuedAt) : '—'}</dd>
        <dt className="text-ink-soft">Free look until</dt>
        <dd>{p.freeLookUntil ?? '—'}</dd>
        <dt className="text-ink-soft">Cancelled</dt>
        <dd>{p.cancelledAt ? dt(p.cancelledAt) : '—'}</dd>
        <dt className="text-ink-soft">Options</dt>
        <dd>{p.options.length ? p.options.map((o) => o.label).join(', ') : 'None'}</dd>
        <dt className="text-ink-soft">For booking</dt>
        <dd>
          {p.linkedBooking ? (
            <Link to={`/bookings/${p.linkedBooking.reference}`} className="text-brand-700 hover:underline">
              {p.linkedBooking.reference}
            </Link>
          ) : (
            '—'
          )}
        </dd>
      </dl>
      <ul className="mt-4 space-y-1 text-sm">
        {p.travellers.map((x, i) => (
          <li key={i} className="rounded-lg bg-mist px-3 py-1.5">
            {x.name} · born {x.dateOfBirth} · aged {x.age}
            {x.passportLast4 ? ` · passport ••••${x.passportLast4}` : ''}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-soft">
        {p.covers.map((c) => `${c.label}: ${c.limit === null ? 'not covered' : `${c.currency} ${c.limit.toLocaleString('en-IN')}`}`).join(' · ')}
        {p.excess ? ` · excess ${p.excess.currency} ${p.excess.amount}` : ''}
      </p>
    </Panel>
  );
}

/** Rental (6.7): the vehicle, partner, trip, pickup details, the driver, and terms. Drivers are assigned in Vehicle rentals. */
function RentalOpsPanel({ r, reference }: { r: NonNullable<BookingSummary['rental']>; reference: string }) {
  const t = r.trip;
  return (
    <Panel
      title="Car with driver"
      subtitle="Paid first, then confirmed with the rental company. A retry looks the rental up by our reference first, so a vehicle is never booked twice. Partners without an API send their driver through Operations."
      actions={
        <Link to="/rentals" className="text-sm font-semibold text-brand-700 hover:underline">
          Manifest and drivers
        </Link>
      }
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-4">
        <dt className="text-ink-soft">Kind</dt>
        <dd>
          {t.kindLabel}
          {r.testInventory ? ' · test supplier' : r.sample ? ' · sample partner' : ''}
        </dd>
        <dt className="text-ink-soft">Partner</dt>
        <dd>
          {r.partnerName} <span className="font-mono text-xs text-ink-faint">{r.supplier}</span>
          {r.partnerPhone ? ` · ${r.partnerPhone}` : ''}
        </dd>
        <dt className="text-ink-soft">Vehicle</dt>
        <dd>
          {r.categoryLabel} · {r.vehicle} · {r.seats} seats
        </dd>
        <dt className="text-ink-soft">Trip</dt>
        <dd>
          {t.pickup.name} → {t.dropoff.name} (~{t.distanceKm} km)
        </dd>
        <dt className="text-ink-soft">Pickup</dt>
        <dd>
          {t.pickupDate} {t.pickupTime}
          {t.kind === 'HIRE' ? ` → ${t.endDate} (${t.days} days)` : ''}
        </dd>
        <dt className="text-ink-soft">Passengers</dt>
        <dd>
          {t.passengers} · {t.bags} bags
        </dd>
        <dt className="text-ink-soft">Pickup address</dt>
        <dd>
          {r.pickupAddress}
          {r.flightNumber ? ` · flight ${r.flightNumber}` : ''}
        </dd>
        <dt className="text-ink-soft">Drop-off address</dt>
        <dd>{r.dropoffAddress ?? '—'}</dd>
        <dt className="text-ink-soft">Confirmation</dt>
        <dd className="font-mono text-xs">{r.confirmation ?? '—'}</dd>
        <dt className="text-ink-soft">Supplier reference</dt>
        <dd className="font-mono text-xs">{r.supplierReference ?? '—'}</dd>
        <dt className="text-ink-soft">Confirmed</dt>
        <dd>{r.confirmedAt ? dt(r.confirmedAt) : '—'}</dd>
        <dt className="text-ink-soft">Cancelled</dt>
        <dd>{r.cancelledAt ? dt(r.cancelledAt) : '—'}</dd>
        <dt className="text-ink-soft">Driver</dt>
        <dd className="sm:col-span-3">{r.driver ? [r.driver.name, r.driver.phone, r.driver.vehicleNumber].filter(Boolean).join(' · ') : <span className="text-marigold-700">Not yet assigned ({reference})</span>}</dd>
      </dl>
      {r.notes && <p className="mt-3 rounded-lg bg-mist px-3 py-2 text-sm">Notes for the driver: {r.notes}</p>}
      <p className="mt-3 text-xs text-ink-soft">{r.cancellation.summary.join(' ')}</p>
    </Panel>
  );
}

/** Tour (6.5): our own place allocation, the departure, travellers and cancellation terms. */
function TourOpsPanel({ t }: { t: NonNullable<BookingSummary['tour']> }) {
  return (
    <Panel title="Tour" subtitle="Places are held at booking and confirmed straight after payment. A retry looks the allocation up by our reference first, so places are never taken twice.">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-4">
        <dt className="text-ink-soft">Package</dt>
        <dd>
          <Link to="/tours" className="text-brand-700 hover:underline">
            {t.title}
          </Link>{' '}
          <span className="font-mono text-xs text-ink-faint">{t.packageCode}</span>
          {t.sample ? ' · sample' : ''}
        </dd>
        <dt className="text-ink-soft">Operator</dt>
        <dd>
          {t.operatorName}
          {t.operatorPhone ? ` · ${t.operatorPhone}` : ''}
        </dd>
        <dt className="text-ink-soft">Departure</dt>
        <dd>
          {t.departureDate} {t.startTime}
          {t.endDate !== t.departureDate ? ` → ${t.endDate}` : ''} · {t.durationLabel}
        </dd>
        <dt className="text-ink-soft">Meeting point</dt>
        <dd>{t.meetingPoint}</dd>
        <dt className="text-ink-soft">Party</dt>
        <dd>
          {t.adults} adult{t.adults === 1 ? '' : 's'}
          {t.children ? `, ${t.children} child${t.children === 1 ? '' : 'ren'}` : ''}
          {t.guide ? ' · private guide' : ''}
        </dd>
        <dt className="text-ink-soft">Allocation</dt>
        <dd className="font-mono text-xs">{t.allocationReference ?? '—'}</dd>
        <dt className="text-ink-soft">Confirmed</dt>
        <dd>{t.confirmedAt ? dt(t.confirmedAt) : '—'}</dd>
        <dt className="text-ink-soft">Cancelled</dt>
        <dd>{t.cancelledAt ? dt(t.cancelledAt) : '—'}</dd>
      </dl>
      <ul className="mt-4 space-y-1 text-sm">
        {t.travellers.map((x, i) => (
          <li key={i} className="rounded-lg bg-mist px-3 py-1.5">
            {x.name} · {x.type === 'CHILD' ? `child${x.age !== null ? `, ${x.age}` : ''}` : 'adult'}
          </li>
        ))}
      </ul>
      <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-ink-soft">
        {t.cancellation.summary.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </Panel>
  );
}

function IntlOpsPanel({ f, status }: { f: NonNullable<BookingSummary['intlFlight']>; status: string }) {
  return (
    <Panel title="International flight" subtitle="Ticketing and cancellation go through the supplier's order. A retry looks the order up first, so nothing is ticketed twice.">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-4">
        <dt className="text-ink-soft">Supplier</dt>
        <dd>
          {f.supplier}
          {f.testInventory ? ' · test' : ''}
        </dd>
        <dt className="text-ink-soft">Supplier order</dt>
        <dd className="font-mono text-xs">{f.supplierOrderId ?? '—'}</dd>
        <dt className="text-ink-soft">Fare</dt>
        <dd>
          {f.validatingCarrierName} · {f.fareBrand} · {CABIN_LABELS[f.cabin]}
        </dd>
        <dt className="text-ink-soft">Refundable</dt>
        <dd>{f.conditions.refundable ? `Yes${f.conditions.refundPenalty ? `, charge ${npr(f.conditions.refundPenalty)}` : ''}` : 'No (taxes only)'}</dd>
        <dt className="text-ink-soft">Payment deadline</dt>
        <dd>{f.paymentDeadline ? dt(f.paymentDeadline) : '—'}</dd>
        <dt className="text-ink-soft">Ticketed</dt>
        <dd>{f.ticketedAt ? dt(f.ticketedAt) : '—'}</dd>
        <dt className="text-ink-soft">Void until</dt>
        <dd className={f.voidUntil && status === 'TICKETED' && Date.parse(f.voidUntil) > Date.now() ? 'font-semibold text-emerald-700' : ''}>{f.voidUntil ? dt(f.voidUntil) : '—'}</dd>
        <dt className="text-ink-soft">Baggage</dt>
        <dd>
          Cabin {f.baggage.cabin ?? 'none'} · checked {f.baggage.checked ?? 'none'}
        </dd>
      </dl>
      <div className="mt-4 space-y-2 text-sm">
        {f.slices.map((s, i) => (
          <div key={i} className="rounded-lg bg-mist px-3 py-2">
            <b>{i === 0 ? 'OUTBOUND' : 'INBOUND'}</b> {s.origin}→{s.destination} · {formatDuration(s.durationMinutes)} · {s.stops ? `${s.stops} stop(s)` : 'direct'}
            {s.segments.map((g, j) => (
              <div key={j} className="text-xs text-ink-soft">
                {g.marketingCarrierName} {g.flightNumber} {g.origin} {g.departureDate} {g.departureTime} → {g.destination} {g.arrivalDate} {g.arrivalTime}
                {s.layovers[j] ? ` · ${formatDuration(s.layovers[j].minutes)} in ${s.layovers[j].airport}` : ''}
              </div>
            ))}
          </div>
        ))}
      </div>
    </Panel>
  );
}

function EsimOpsPanel({ b, e }: { b: BookingSummary; e: NonNullable<BookingSummary['esim']> }) {
  const [usage, setUsage] = useState<Record<string, EsimUsageView | string>>({});
  const check = async (iccid: string) => {
    try {
      const r = await get<{ usage: EsimUsageView }>(`/bookings/${b.reference}/esim/usage/${encodeURIComponent(iccid)}`);
      setUsage((u) => ({ ...u, [iccid]: r.usage }));
    } catch (x) {
      setUsage((u) => ({ ...u, [iccid]: (x as Error).message }));
    }
  };
  const mb = (n: number | null) => (n == null ? '—' : n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n} MB`);
  return (
    <Panel title="eSIM" subtitle="Activation codes are shown only to the customer (and the agency that booked). Retry a failed delivery above; it looks the order up first, so nothing is bought twice.">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
        <dt className="text-ink-soft">Plan</dt>
        <dd>
          {e.quantity} × {e.packageTitle}
        </dd>
        <dt className="text-ink-soft">Works in</dt>
        <dd>{e.countries.join(', ') || e.destinationName}</dd>
        <dt className="text-ink-soft">Delivery</dt>
        <dd className="flex flex-wrap items-center gap-x-1">
          <Status s={e.delivery === 'DELIVERED' ? 'TICKETED' : e.delivery === 'FAILED' ? 'TICKETING_FAILED' : 'TICKET_ISSUANCE_PENDING'} label={e.delivery === 'DELIVERED' ? `Delivered ${dt(e.deliveredAt)}` : e.delivery === 'FAILED' ? 'Failed' : 'Waiting'} /> · {e.deliveryAttempts} attempt{e.deliveryAttempts === 1 ? '' : 's'}
        </dd>
        <dt className="text-ink-soft">Supplier order</dt>
        <dd className="break-all font-mono">{e.supplierOrderReference ?? '—'}</dd>
      </dl>
      {e.sims.length > 0 && (
        <div className="mt-3">
          <Table head={['eSIM', 'ICCID', 'Data use']}>
            {e.sims.map((s, i) => {
              const u = usage[s.iccid];
              return (
                <tr key={s.iccid}>
                  <td className="px-3 py-2">{i + 1}</td>
                  <td className="px-3 py-2 font-mono text-xs">{s.iccid}</td>
                  <td className="px-3 py-2 text-sm">
                    {!u ? (
                      <Btn size="sm" variant="secondary" onClick={() => void check(s.iccid)}>
                        Check usage
                      </Btn>
                    ) : typeof u === 'string' ? (
                      <span className="text-red-700">{u}</span>
                    ) : (
                      <span>
                        {u.status.replace('_', ' ').toLowerCase()} · {u.unlimited ? 'unlimited' : `${mb(u.remainingMb)} left of ${mb(u.totalMb)}`}
                        {u.expiresAt ? ` · until ${dt(u.expiresAt)}` : ''}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        </div>
      )}
    </Panel>
  );
}
