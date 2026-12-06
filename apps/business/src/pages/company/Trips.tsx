/**
 * Company trips and approvals (7.7). Every company booking is a trip: who travelled, the cost centre and purpose,
 * and how it stands against the travel policy. Out-of-policy trips wait for a reason and then for each approval
 * level; the booking can be paid once the trip is in policy or approved.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Check, X } from 'lucide-react';
import { TRIP_APPROVAL_STATUSES, type TripApprovalStatus, type TripView } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { day, dt, get, message, post } from '../../api';
import { useBusiness } from '../../context';
import { Btn, ErrorNote, Field, Loading, Panel, Select, Tag, Textarea } from '../../ui';
import { tt, tx } from '../../i18n';

export const TRIP_STATUS_LABEL: Record<TripApprovalStatus, string> = {
  IN_POLICY: tt('In policy'),
  REASON_NEEDED: tt('Reason needed'),
  PENDING: tt('Waiting for approval'),
  APPROVED: tt('Approved'),
  DECLINED: tt('Declined'),
};
const TONE: Record<TripApprovalStatus, 'success' | 'warning' | 'info' | 'danger' | 'neutral'> = { IN_POLICY: 'success', REASON_NEEDED: 'warning', PENDING: 'info', APPROVED: 'success', DECLINED: 'danger' };
export const TripStatus = ({ s }: { s: TripApprovalStatus }) => <Tag tone={TONE[s]}>{TRIP_STATUS_LABEL[s]}</Tag>;

/** A trip's facts and, for those who can, its actions: give a reason, approve or decline. */
export function TripCard({ trip, onChange, showBooking = true }: { trip: TripView; onChange: (t: TripView) => void; showBooking?: boolean }) {
  const { user, can } = useBusiness();
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const canDecide = can('b2b.trip.approve') && trip.status === 'PENDING' && !!trip.awaiting?.approvers.some((a) => a.id === user.id);
  const act = async (what: 'approve' | 'decline' | 'reason') => {
    setBusy(what);
    setErr(null);
    try {
      const r =
        what === 'reason'
          ? await post<{ trip: TripView }>(`/corporate/trips/${trip.reference}/reason`, { reason })
          : await post<{ trip: TripView }>(`/corporate/trips/${trip.reference}/decision`, { approved: what === 'approve', note: note || null });
      onChange(r.trip);
      setNote('');
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <TripStatus s={trip.status} />
        {showBooking && (
          <Link to={`/bookings/${trip.reference}`} className="font-mono text-sm font-semibold text-brand-700 hover:underline">
            {trip.reference}
          </Link>
        )}
        <span className="text-sm text-ink-soft">
          {trip.productType} · {npr(trip.totalAmount)}
          {trip.travelDate ? ` · ${day(trip.travelDate)}` : ''}
        </span>
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-ink-faint">{tt('Travellers')}</dt>
          <dd className="text-ink">{trip.employees.map((e) => (e.department ? `${e.name} (${e.department})` : e.name)).join(', ')}</dd>
        </div>
        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-ink-faint">{tt('Cost centre · purpose')}</dt>
          <dd className="text-ink">{[trip.costCentre ? `${trip.costCentre.code} · ${trip.costCentre.name}` : tt('No cost centre'), trip.purpose ?? tt('No purpose')].join(' — ')}</dd>
        </div>
        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-ink-faint">{tt('Policy')}</dt>
          <dd className="text-ink">{trip.policy?.name ?? tt('No policy')}</dd>
        </div>
        <div>
          <dt className="text-xs font-bold uppercase tracking-wider text-ink-faint">{tt('Booked by')}</dt>
          <dd className="text-ink">
            {trip.bookedBy ?? '—'} · {dt(trip.createdAt)}
          </dd>
        </div>
      </dl>
      {trip.violations.length > 0 && (
        <div className="rounded-lg border border-marigold-200 bg-marigold-50 p-3 text-sm text-marigold-700">
          <p className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4" aria-hidden /> {tt('Outside the travel policy')}
          </p>
          <ul className="mt-1 list-disc pl-5">
            {trip.violations.map((v) => (
              <li key={v.code + v.message}>{v.message}</li>
            ))}
          </ul>
          {trip.reason && <p className="mt-2 text-ink">{tx('Reason: {0}', trip.reason)}</p>}
        </div>
      )}
      {trip.decisions.length > 0 && (
        <ol className="space-y-1 text-sm">
          {trip.decisions.map((d, i) => (
            <li key={i} className="flex flex-wrap items-center gap-1.5 text-ink-soft">
              {d.approved ? <Check className="h-4 w-4 text-emerald-700" aria-hidden /> : <X className="h-4 w-4 text-rhodo-700" aria-hidden />}
              {tx('Level {0}: {1} by {2}, {3}', d.level, d.approved ? tt('approved') : tt('declined'), d.by, dt(d.at))}
              {d.note && <span className="text-ink">— {d.note}</span>}
            </li>
          ))}
        </ol>
      )}
      {trip.status === 'PENDING' && trip.awaiting && (
        <p className="text-sm text-ink-soft">{tx('Waiting for level {0}: {1}', trip.awaiting.level, trip.awaiting.approvers.map((a) => a.name).join(', ') || '—')}</p>
      )}
      {trip.status === 'REASON_NEEDED' && can('b2b.booking.create') && (
        <div className="space-y-2">
          <Field label={tt('Why is this trip needed?')} required hint={tt('The trip then goes for approval.')}>
            {(p) => <Textarea {...p} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          <Btn type="button" loading={busy === 'reason'} disabled={!reason.trim()} onClick={() => void act('reason')}>
            {tt('Send for approval')}
          </Btn>
        </div>
      )}
      {canDecide && (
        <div className="space-y-2 rounded-lg border border-line bg-mist/40 p-3">
          <Field label={tt('Note')} hint={tt('Required when you decline. The booker sees it.')}>
            {(p) => <Textarea {...p} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Btn type="button" loading={busy === 'approve'} onClick={() => void act('approve')}>
              <Check className="h-4 w-4" aria-hidden /> {tx('Approve level {0}', trip.awaiting!.level)}
            </Btn>
            <Btn type="button" variant="danger" loading={busy === 'decline'} disabled={!note.trim()} onClick={() => void act('decline')}>
              <X className="h-4 w-4" aria-hidden /> {tt('Decline and cancel the booking')}
            </Btn>
          </div>
        </div>
      )}
      <ErrorNote msg={err} />
    </div>
  );
}

interface TripList {
  trips: TripView[];
  total: number;
  page: number;
  pageSize: number;
  counts: Partial<Record<TripApprovalStatus, number>>;
}

export function TripsPage({ approvals = false }: { approvals?: boolean }) {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<TripList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const status = params.get('status') ?? '';
  const load = useCallback(() => {
    setErr(null);
    const q = new URLSearchParams();
    if (approvals) q.set('awaiting', 'me');
    else if (status) q.set('status', status);
    if (params.get('page')) q.set('page', params.get('page')!);
    get<TripList>(`/corporate/trips?${q}`)
      .then(setData)
      .catch((e) => setErr(message(e)));
  }, [approvals, status, params]);
  useEffect(load, [load]);
  const replace = (t: TripView) => setData((d) => (d ? { ...d, trips: approvals && t.status !== 'PENDING' ? d.trips.filter((x) => x.bookingId !== t.bookingId) : d.trips.map((x) => (x.bookingId === t.bookingId ? t : x)) } : d));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{approvals ? tt('Approvals') : tt('Trips')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">
          {approvals
            ? tt('Trips outside the travel policy that are waiting for your decision. A booking can be paid only once it is approved, and a held fare may expire, so decide soon.')
            : tt('Every company booking, with its travellers, cost centre, purpose and how it stands against the travel policy.')}
        </p>
      </div>
      {!approvals && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-4">
          <Field filter label={tt('Status')} className="w-64">
            {(p) => (
              <Select
                {...p}
                value={status}
                onChange={(e) => {
                  const n = new URLSearchParams(params);
                  if (e.target.value) n.set('status', e.target.value);
                  else n.delete('status');
                  n.delete('page');
                  setParams(n, { replace: true });
                }}
              >
                <option value="">{tt('All trips')}</option>
                {TRIP_APPROVAL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {TRIP_STATUS_LABEL[s]} ({data?.counts[s] ?? 0})
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      )}
      <ErrorNote msg={err} />
      {!data ? (
        <Loading />
      ) : data.trips.length === 0 ? (
        <Panel>
          <p className="p-4 text-sm text-ink-soft">{approvals ? tt('Nothing is waiting for you.') : tt('No trips yet.')}</p>
        </Panel>
      ) : (
        <ul className="space-y-3">
          {data.trips.map((t) => (
            <li key={t.bookingId} className="rounded-xl border border-line bg-white p-4">
              <TripCard trip={t} onChange={replace} />
            </li>
          ))}
        </ul>
      )}
      {!approvals && data && data.total > data.pageSize && (
        <div className="flex items-center gap-2 text-sm">
          {Array.from({ length: Math.ceil(data.total / data.pageSize) }, (_, i) => (
            <Btn
              key={i}
              size="sm"
              variant={data.page === i + 1 ? 'primary' : 'secondary'}
              onClick={() => {
                const n = new URLSearchParams(params);
                n.set('page', String(i + 1));
                setParams(n);
              }}
            >
              {i + 1}
            </Btn>
          ))}
        </div>
      )}
    </div>
  );
}
