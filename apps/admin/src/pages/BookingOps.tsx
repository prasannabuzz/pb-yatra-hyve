/**
 * Booking operations (3.1): the bus itinerary panel, internal notes, the unified timeline and the
 * cross-product cancellation queue.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Armchair, Bus, CreditCard, LifeBuoy, Mail, MessageSquareText, Plane, Undo2, XCircle, type LucideIcon } from 'lucide-react';
import {
  PRODUCT_LABELS,
  PRODUCT_TYPES,
  TIMELINE_KIND_LABELS,
  TIMELINE_KINDS,
  type BookingNote,
  type BookingSummary,
  type BusBookingDetails,
  type CancellationQueueRow,
  type CancellationStatus,
  type ProductType,
  type TimelineEvent,
  type TimelineKind,
} from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { ago, d, dt, get, npr, post } from '../api';
import { useAdmin } from '../context';
import { MessageCustomerDrawer, TicketChips } from './Support';
import { Btn, DataTable, EmptyNote, ErrorNote, Loading, PageHeader, Pagination, Panel, SelectSm, Status, Table, Tabs, type Column } from '../ui';

export const supplierWord = (p: ProductType | undefined) => (p === 'BUS' ? 'operator' : p === 'ESIM' ? 'eSIM supplier' : p === 'HOTEL' ? 'hotel supplier' : p === 'TOUR' ? 'tour operator' : 'airline');

// ---------------------------------------------------------------- bus itinerary

export function BusItinerary({ bus, pnr, passengers }: { bus: BusBookingDetails; pnr: string | null; passengers: BookingSummary['passengers'] }) {
  const name = (id: string) => {
    const p = passengers.find((x) => x.id === id);
    return p ? `${p.title} ${p.firstName} ${p.lastName}` : '—';
  };
  return (
    <Panel title="Bus trip" subtitle={`${bus.operatorName} · ${bus.busType}${bus.testInventory ? ' · test inventory' : ''}`}>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 text-sm">
          <div className="flex items-start gap-3 rounded-lg bg-mist p-3">
            <Bus className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            <div className="min-w-0">
              <p className="font-semibold">
                {bus.originName} ({bus.origin}) → {bus.destinationName} ({bus.destination})
              </p>
              <p className="text-ink-soft">
                Departs {d(bus.departureDate)} {bus.departureTime} · arrives {d(bus.arrivalDate)} {bus.arrivalTime}
              </p>
            </div>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-ink-soft">Operator PNR</dt>
            <dd className="font-mono font-bold">{pnr ?? 'Not issued yet'}</dd>
            <dt className="text-ink-soft">Boarding</dt>
            <dd>
              {bus.boardingPoint.time} · {bus.boardingPoint.name}
              {bus.boardingPoint.landmark && <span className="text-ink-faint"> ({bus.boardingPoint.landmark})</span>}
            </dd>
            <dt className="text-ink-soft">Dropping</dt>
            <dd>
              {bus.droppingPoint.time} · {bus.droppingPoint.name}
              {bus.droppingPoint.landmark && <span className="text-ink-faint"> ({bus.droppingPoint.landmark})</span>}
            </dd>
            <dt className="text-ink-soft">Cancellation rules</dt>
            <dd>
              {bus.cancellationPolicy.length
                ? bus.cancellationPolicy.map((r) => `${r.hoursBeforeDeparture}h+ before: ${r.chargePercent}% charge`).join(' · ')
                : 'Not cancellable online'}
            </dd>
          </dl>
        </div>
        <Table head={['Seat', 'Deck', 'Passenger', 'Age', 'Status', 'Ticket']} minWidth={480}>
          {bus.seats.map((s) => (
            <tr key={`${s.seatNumber}-${s.passengerId}`}>
              <td className="px-3 py-2 font-bold">
                <Armchair className="mr-1 inline h-3.5 w-3.5 text-ink-faint" />
                {s.seatNumber}
              </td>
              <td className="px-3 py-2 text-ink-soft">{s.deck === 'UPPER' ? 'Upper' : 'Lower'}</td>
              <td className="px-3 py-2">{name(s.passengerId)}</td>
              <td className="px-3 py-2 tabular">{s.age ?? '—'}</td>
              <td className="px-3 py-2">
                <Status s={s.status} />
              </td>
              <td className="px-3 py-2 font-mono text-xs">{s.ticketNumber ?? '—'}</td>
            </tr>
          ))}
        </Table>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- notes

export function NotesPanel({ reference, notes, canAdd, onAdded }: { reference: string; notes?: BookingNote[]; canAdd: boolean; onAdded: () => unknown }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const list = notes ?? [];
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/bookings/${reference}/notes`, { body: body.trim() });
      setBody('');
      await onAdded();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Internal notes" subtitle="Staff only. Notes can't be edited or deleted.">
      {canAdd && (
        <div className="mb-4 space-y-2">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            maxLength={2000}
            aria-label="New internal note"
            placeholder="What happened, what you agreed with the customer or supplier, what to do next…"
            className="w-full rounded-lg border border-line-strong p-2 text-sm"
          />
          <ErrorNote msg={err} />
          <div className="flex justify-end">
            <Btn size="sm" disabled={body.trim().length < 2} loading={busy} onClick={save}>
              Add note
            </Btn>
          </div>
        </div>
      )}
      {list.length === 0 ? (
        <p className="text-sm text-ink-faint">No notes yet.</p>
      ) : (
        <ul className="space-y-3">
          {[...list].reverse().map((n) => (
            <li key={n.id} className="rounded-lg bg-marigold-50/60 p-3 text-sm ring-1 ring-marigold-100">
              <p className="whitespace-pre-wrap break-words">{n.body}</p>
              <p className="mt-1 text-xs text-ink-faint">
                {n.staffName} · <span title={dt(n.createdAt)}>{ago(n.createdAt)}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- timeline

const KIND_ICON: Record<TimelineKind, LucideIcon> = {
  status: Plane,
  payment: CreditCard,
  message: Mail,
  note: MessageSquareText,
  cancellation: XCircle,
  refund: Undo2,
  support: LifeBuoy,
};
const KIND_TONE: Record<TimelineKind, string> = {
  status: 'bg-brand-50 text-brand-700',
  payment: 'bg-sky-50 text-sky-700',
  message: 'bg-mist text-ink-soft',
  note: 'bg-marigold-50 text-marigold-700',
  cancellation: 'bg-rhodo-50 text-rhodo-700',
  refund: 'bg-violet-50 text-violet-700',
  support: 'bg-emerald-50 text-emerald-700',
};

export function TimelinePanel({ events }: { events?: TimelineEvent[] }) {
  const [hidden, setHidden] = useState<TimelineKind[]>([]);
  const all = events ?? [];
  const present = TIMELINE_KINDS.filter((k) => all.some((e) => e.kind === k));
  const shown = all.filter((e) => !hidden.includes(e.kind));
  return (
    <Panel title="Timeline" subtitle="Status, payments, messages, notes, cancellations, refunds and support, oldest first">
      {present.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Show in timeline">
          {present.map((k) => {
            const on = !hidden.includes(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => setHidden((h) => (on ? [...h, k] : h.filter((x) => x !== k)))}
                className={cx('min-h-8 rounded-full px-2.5 text-xs font-semibold ring-1', on ? 'bg-ink text-white ring-ink' : 'bg-white text-ink-soft ring-line-strong')}
              >
                {TIMELINE_KIND_LABELS[k]} <span className="tabular opacity-70">{all.filter((e) => e.kind === k).length}</span>
              </button>
            );
          })}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-ink-faint">Nothing recorded yet.</p>
      ) : (
        <ol className="relative space-y-3 border-l border-line pl-5">
          {shown.map((e) => {
            const Icon = KIND_ICON[e.kind];
            return (
              <li key={e.id} className="relative text-sm">
                <span className={cx('absolute -left-[31px] top-0 flex h-5 w-5 items-center justify-center rounded-full ring-2 ring-white', KIND_TONE[e.kind])}>
                  <Icon className="h-3 w-3" aria-hidden />
                </span>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-ink">{e.ref ? <Link to={`/support/${e.ref}`} className="hover:underline">{e.title}</Link> : e.title}</span>
                  {e.status && e.kind !== 'status' && <Status s={e.status} />}
                </div>
                {e.detail && <p className={cx('mt-0.5 break-words text-ink-soft', e.kind === 'note' && 'whitespace-pre-wrap')}>{e.detail}</p>}
                <p className="mt-0.5 text-xs text-ink-faint">
                  {dt(e.at)}
                  {e.actor && ` · ${e.actor}`}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- cancellation queue

interface QueueData {
  total: number;
  page: number;
  pageSize: number;
  counts: Partial<Record<CancellationStatus, number>>;
  cancellations: CancellationQueueRow[];
}

function Departs({ r }: { r: CancellationQueueRow }) {
  if (!r.travel) return <span className="text-ink-faint">—</span>;
  const h = r.hoursToDeparture;
  const urgent = r.status === 'REQUESTED' && h != null && h >= 0 && h < 24;
  return (
    <span>
      <span className="tabular">
        {d(r.travel.departureDate)} <span className="text-ink-faint">{r.travel.departureTime}</span>
      </span>
      {r.status === 'REQUESTED' && h != null && (
        <span className={cx('mt-0.5 block text-xs font-semibold', h < 0 ? 'text-ink-faint' : urgent ? 'text-rhodo-700' : 'text-ink-soft')}>
          {h < 0 ? 'Already departed' : h < 48 ? `in ${Math.round(h)} h` : `in ${Math.round(h / 24)} days`}
        </span>
      )}
    </span>
  );
}

const cancellationColumns = (status: CancellationStatus, onMessage?: (r: CancellationQueueRow) => void): Column<CancellationQueueRow>[] => [
  {
    key: 'ref',
    label: 'Booking',
    hideOnCard: true,
    sort: (r) => r.booking.reference,
    render: (r) => (
      <span>
        <Link to={`/bookings/${r.booking.reference}`} onClick={(e) => e.stopPropagation()} className="font-bold text-brand-700 hover:underline">
          {r.booking.reference}
        </Link>
        <span className="block font-mono text-[11px] text-ink-faint">{r.booking.pnr ?? 'no PNR'}</span>
      </span>
    ),
  },
  { key: 'product', label: 'Product', sort: (r) => r.booking.productType, render: (r) => <ProductTag p={r.booking.productType} /> },
  { key: 'cust', label: 'Customer', sort: (r) => r.booking.contactName, render: (r) => <span className="font-semibold">{r.booking.contactName}</span> },
  {
    key: 'trip',
    label: 'Trip',
    render: (r) =>
      r.travel ? (
        <span>
          <span className="font-semibold">
            {r.travel.stay ? `${r.travel.stay.hotel}, ${r.travel.stay.city}` : r.travel.tour ? `${r.travel.tour.title}, ${r.travel.tour.destination}` : r.travel.insurance ? `${r.travel.insurance.plan} insurance, ${r.travel.insurance.zone}` : `${r.travel.originName ?? r.travel.origin} ${r.travel.roundTrip ? '⇄' : '→'} ${r.travel.destinationName ?? r.travel.destination}`}
          </span>
          <span className="block text-xs text-ink-faint">{r.travel.carrier}</span>
        </span>
      ) : (
        '—'
      ),
  },
  { key: 'dep', label: 'Departs', sort: (r) => `${r.travel?.departureDate}${r.travel?.departureTime}`, render: (r) => <Departs r={r} /> },
  status === 'REQUESTED'
    ? { key: 'req', label: 'Requested', sort: (r) => r.requestedAt, render: (r) => <span title={dt(r.requestedAt)}>{ago(r.requestedAt)}<span className="block text-xs capitalize text-ink-faint">by {r.requestedBy}</span></span> }
    : { key: 'res', label: 'Resolved', sort: (r) => r.resolvedAt ?? '', render: (r) => <span title={dt(r.resolvedAt)}>{r.resolvedAt ? ago(r.resolvedAt) : '—'}<span className="block text-xs text-ink-faint">{r.resolvedByName}</span></span> },
  { key: 'reason', label: status === 'REQUESTED' ? 'Reason' : 'Outcome', className: 'hidden xl:table-cell', render: (r) => <span className="line-clamp-2 max-w-xs text-ink-soft">{(status === 'REQUESTED' ? r.reason : r.resolutionNote) ?? '—'}</span> },
  { key: 'amt', label: 'Amount', className: 'text-right', sort: (r) => r.booking.totalAmount, render: (r) => <span className="font-semibold tabular">{npr(r.booking.totalAmount)}</span> },
  {
    key: 'support',
    label: 'Support',
    render: (r) => (
      <span className="flex flex-wrap items-center gap-1.5">
        <TicketChips tickets={r.supportTickets} />
        {onMessage && (
          <button
            type="button"
            aria-label={`Message the customer about ${r.booking.reference}`}
            onClick={(e) => {
              e.stopPropagation();
              onMessage(r);
            }}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
          >
            <Mail className="h-3 w-3" /> Message
          </button>
        )}
        {!onMessage && !r.supportTickets.length && <span className="text-ink-faint">—</span>}
      </span>
    ),
  },
];

function ProductTag({ p }: { p: ProductType }) {
  const Icon = p === 'BUS' ? Bus : Plane;
  return (
    <span className="inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-bold uppercase text-sky-700">
      <Icon className="h-3 w-3" aria-hidden /> {PRODUCT_LABELS[p]}
    </span>
  );
}

export function CancellationsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') ?? 'REQUESTED') as CancellationStatus;
  const product = params.get('product') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [data, setData] = useState<QueueData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [messaging, setMessaging] = useState<CancellationQueueRow | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const { can } = useAdmin();

  useEffect(() => {
    setData(null);
    setErr(null);
    const s = new URLSearchParams({ status, page: String(page), pageSize: '25' });
    if (product) s.set('product', product);
    get<QueueData>(`/cancellations?${s}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [status, product, page, reload]);

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    p.delete('page');
    setParams(p);
  };

  return (
    <div>
      <PageHeader title="Cancellations" subtitle="Cancellation requests for every product. Open requests show upcoming departures first, soonest at the top; trips that have already left come last." />
      <Panel flush>
        <div className="px-3 pt-1">
          <Tabs
            value={status}
            onChange={(v) => set('status', v === 'REQUESTED' ? '' : v)}
            tabs={[
              { value: 'REQUESTED' as CancellationStatus, label: 'Open', count: data?.counts.REQUESTED ?? 0 },
              { value: 'APPROVED' as CancellationStatus, label: 'Approved', count: data?.counts.APPROVED ?? 0 },
              { value: 'REJECTED' as CancellationStatus, label: 'Rejected', count: data?.counts.REJECTED ?? 0 },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <SelectSm label="Product" value={product} onChange={(v) => set('product', v)}>
            <option value="">All products</option>
            {PRODUCT_TYPES.map((p) => (
              <option key={p} value={p}>
                {PRODUCT_LABELS[p]}
              </option>
            ))}
          </SelectSm>
          <span className="text-xs text-ink-faint">Open a booking to approve or reject its request.</span>
        </div>
        <ErrorNote msg={err} />
        {sent && (
          <p className="border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800" role="status">
            Support request <Link to={`/support/${sent}`} className="font-bold underline">{sent}</Link> opened and emailed to the customer.
          </p>
        )}
        {!data ? (
          err ? null : <Loading rows={6} />
        ) : data.cancellations.length === 0 ? (
          <EmptyNote>{status === 'REQUESTED' ? 'No open cancellation requests.' : 'Nothing here yet.'}</EmptyNote>
        ) : (
          <>
            <DataTable rows={data.cancellations} rowKey={(r) => r.id} columns={cancellationColumns(status, can('support.ticket.manage') ? setMessaging : undefined)} onRowClick={(r) => navigate(`/bookings/${r.booking.reference}`)} cardTitle={(r) => r.booking.reference} />
            <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams((x) => ({ ...Object.fromEntries(x), page: String(p) }))} />
          </>
        )}
      </Panel>
      <MessageCustomerDrawer
        open={!!messaging}
        bookingReference={messaging?.booking.reference ?? ''}
        category="CANCELLATION"
        subject={messaging ? `Your cancellation request for ${messaging.booking.reference}` : ''}
        link={messaging ? { cancellationId: messaging.id } : undefined}
        onClose={() => setMessaging(null)}
        onSent={(ref) => {
          setMessaging(null);
          setSent(ref);
          setReload((n) => n + 1);
        }}
      />
    </div>
  );
}
