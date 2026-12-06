/** One agency booking: pay it, download its documents, follow it, and cancel it under the supplier's rules. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, BedDouble, Car, Mountain, ShieldCheck, Clock, Download, FileText, Smartphone, Wallet, XCircle } from 'lucide-react';
import { CABIN_LABELS, type B2bBookingDetail, type CancellationQuote, type EsimBookingDetails, type HotelBookingDetails, type InsuranceBookingDetails, type PaymentMethodOption, type RentalBookingDetails, type TourBookingDetails } from '@yatrahyve/shared';
import { SliceLine } from './book/IntlFlightBooking';
import { StatusPill, npr } from '@yatrahyve/ui';
import { day, dt, fileUrl, get, goToGateway, message, post, type PaymentInitiation } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, KV, Loading, Note, Panel, Textarea, cx } from '../ui';
import { MoneyBreakdown, minutesLeft } from './book/parts';

const PAYABLE = ['RESERVED', 'PAYMENT_FAILED', 'PAYMENT_PENDING'];
/** eSIMs (6.2), hotels (6.4), insurance (6.6) and rentals (6.7) are paid straight after booking; other products after the hold. */
const prepaid = (productType: string) => productType === 'ESIM' || productType === 'HOTEL' || productType === 'INSURANCE' || productType === 'RENTAL';
const payable = (b: { productType: string; status: string }) => PAYABLE.includes(b.status) || (prepaid(b.productType) && b.status === 'PASSENGER_DETAILS_SUBMITTED');
const PRODUCT_LABEL: Record<string, string> = { BUS: 'Bus', FLIGHT: 'Flight', ESIM: 'eSIM', HOTEL: 'Hotel', TOUR: 'Tour', INSURANCE: 'Insurance', RENTAL: 'Car with driver' };

/** The stay: hotel, dates, rooms and lead guests, references, cancellation terms. */
function HotelPanel({ h, cancelled }: { h: HotelBookingDetails; cancelled: boolean }) {
  return (
    <Panel title="Stay" flush>
      <div className="space-y-3 p-4 text-sm">
        <div>
          <p className="flex items-center gap-2 font-semibold text-ink">
            <BedDouble className="h-4 w-4 text-brand-600" aria-hidden /> {h.hotelName}
            {h.stars ? <span className="text-xs font-normal text-ink-faint">{h.stars}-star</span> : null}
          </p>
          <p className="text-ink-soft">
            {h.address.toLowerCase().includes(h.city.toLowerCase()) ? h.address : `${h.address}, ${h.city}`}
            {h.phone ? ` · ${h.phone}` : ''}
            {h.testInventory ? ' · test supplier, no real room' : ''}
          </p>
        </div>
        <p className="text-ink">
          {day(h.checkIn)} (from {h.checkInFrom}) → {day(h.checkOut)} (until {h.checkOutUntil}) · {h.nights} night{h.nights === 1 ? '' : 's'}
        </p>
        <p className="text-ink-soft">
          {h.rooms.length} × {h.roomName}
          {h.beds ? ` (${h.beds})` : ''} · {h.boardLabel}
        </p>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {h.rooms.map((r, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 px-3 py-2">
              <span className="font-semibold text-ink">
                Room {i + 1}: {r.leadGuest}
              </span>
              <span className="text-ink-soft">
                {r.adults} adult{r.adults === 1 ? '' : 's'}
                {r.childAges.length ? `, children aged ${r.childAges.join(', ')}` : ''}
              </span>
            </li>
          ))}
        </ul>
        {(h.hotelConfirmation || h.supplierReference) && (
          <p className="text-ink-soft">
            {h.hotelConfirmation && (
              <>
                Hotel confirmation <span className="font-mono font-semibold text-ink">{h.hotelConfirmation}</span>
              </>
            )}
            {h.supplierReference && <> · supplier reference <span className="font-mono">{h.supplierReference}</span></>}
          </p>
        )}
        {h.specialRequests && <p className="text-ink-soft">Requests: {h.specialRequests}</p>}
        {h.payAtHotel && (
          <p className="text-ink-soft">
            Paid at the hotel: {h.payAtHotel.currency} {h.payAtHotel.amount} city tax
          </p>
        )}
        {!cancelled && (
          <div className="rounded-lg bg-mist p-3 text-xs text-ink-soft">
            <ul className="list-disc pl-4">
              {h.cancellation.summary.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** The policy: plan, insurer, period, travellers, covers and the free-look terms. */
function InsurancePanel({ p, cancelled }: { p: InsuranceBookingDetails; cancelled: boolean }) {
  const key = p.covers.filter((c) => ['MEDICAL', 'EVACUATION', 'TRIP_CANCELLATION', 'BAGGAGE_LOSS'].includes(c.code));
  return (
    <Panel title="Travel insurance" flush>
      <div className="space-y-3 p-4 text-sm">
        <div>
          <p className="flex items-center gap-2 font-semibold text-ink">
            <ShieldCheck className="h-4 w-4 text-brand-600" aria-hidden /> {p.planName} · {p.insurerName}
          </p>
          <p className="text-ink-soft">
            {p.zoneLabel}: {p.countries.map((c) => c.name).join(', ')}
            {p.testInventory ? ' · test insurer, not a real policy' : ''}
          </p>
        </div>
        <p className="text-ink">
          {day(p.startDate)} → {day(p.endDate)} ({p.days} days)
          {p.policyNumber && !cancelled && (
            <>
              {' '}
              · policy <span className="font-mono font-semibold">{p.policyNumber}</span>
            </>
          )}
        </p>
        {p.linkedBooking && (
          <p className="text-ink-soft">
            For{' '}
            <Link to={`/bookings/${p.linkedBooking.reference}`} className="font-semibold text-brand-700 hover:underline">
              {p.linkedBooking.label} ({p.linkedBooking.reference})
            </Link>
          </p>
        )}
        <ul className="divide-y divide-line rounded-lg border border-line">
          {p.travellers.map((x, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 px-3 py-2">
              <span className="font-semibold text-ink">{x.name}</span>
              <span className="text-ink-soft">
                Aged {x.age}
                {x.passportLast4 ? ` · passport ••••${x.passportLast4}` : ''}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-soft">
          {key.map((c) => `${c.label}: ${c.limit === null ? 'not covered' : `${c.currency} ${c.limit.toLocaleString('en-IN')}`}`).join(' · ')}
          {p.options.length ? ` · extra: ${p.options.map((o) => o.label).join(', ')}` : ''}
        </p>
        {!cancelled && (
          <div className="rounded-lg bg-mist p-3 text-xs text-ink-soft">
            <ul className="list-disc pl-4">
              {p.cancellation.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** The rental: vehicle and partner, trip, pickup details, driver once named, and terms. */
function RentalPanel({ r, cancelled }: { r: RentalBookingDetails; cancelled: boolean }) {
  const t = r.trip;
  return (
    <Panel title="Car with driver" flush>
      <div className="space-y-3 p-4 text-sm">
        <div>
          <p className="flex items-center gap-2 font-semibold text-ink">
            <Car className="h-4 w-4 text-brand-600" aria-hidden /> {r.categoryLabel} · {r.vehicle}
          </p>
          <p className="text-ink-soft">
            {r.partnerName}
            {r.partnerPhone ? ` · ${r.partnerPhone}` : ''}
            {r.testInventory ? ' · test supplier, no real vehicle' : r.sample ? ' · sample partner, no real vehicle' : ''}
          </p>
        </div>
        <p className="text-ink">
          {t.kindLabel}: {t.pickup.name} → {t.dropoff.name}
          <br />
          {day(t.pickupDate)} at {t.pickupTime}
          {t.kind === 'HIRE' ? ` to ${day(t.endDate)} (${t.days} day${t.days === 1 ? '' : 's'})` : ` · about ${t.distanceKm} km`}
          {r.confirmation && !cancelled && (
            <>
              {' '}
              · confirmation <span className="font-mono font-semibold">{r.confirmation}</span>
            </>
          )}
        </p>
        <KV
          items={[
            ['Lead passenger', `${r.leadTraveller} · ${t.passengers} passenger${t.passengers === 1 ? '' : 's'}, ${t.bags} bag${t.bags === 1 ? '' : 's'}`],
            ['Pickup address', `${r.pickupAddress}${r.flightNumber ? ` · flight ${r.flightNumber}` : ''}`],
            ...(r.dropoffAddress ? ([['Drop-off address', r.dropoffAddress]] as [string, string][]) : []),
            ...(r.notes ? ([['Notes for the driver', r.notes]] as [string, string][]) : []),
            ['Driver', r.driver ? [r.driver.name ?? 'Named at pickup', r.driver.phone, r.driver.vehicleNumber].filter(Boolean).join(' · ') : 'Named by the rental company before pickup'],
          ]}
        />
        <p className="text-xs text-ink-soft">Included: {r.inclusions.join(' · ')}. Not included: {r.exclusions.join(' · ')}.</p>
        {!cancelled && (
          <div className="rounded-lg bg-mist p-3 text-xs text-ink-soft">
            <ul className="list-disc pl-4">
              {r.cancellation.summary.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** The tour: package, departure, meeting point, travellers, confirmation and terms. */
function TourPanel({ t, confirmation, cancelled }: { t: TourBookingDetails; confirmation: string | null; cancelled: boolean }) {
  return (
    <Panel title="Tour" flush>
      <div className="space-y-3 p-4 text-sm">
        <div>
          <p className="flex items-center gap-2 font-semibold text-ink">
            <Mountain className="h-4 w-4 text-brand-600" aria-hidden /> {t.title}
          </p>
          <p className="text-ink-soft">
            {t.categoryLabel} · {t.destination} · {t.durationLabel} · run by {t.operatorName}
            {t.operatorPhone ? ` · ${t.operatorPhone}` : ''}
            {t.sample ? ' · sample tour, not a real trip' : ''}
          </p>
        </div>
        <p className="text-ink">
          {day(t.departureDate)} at {t.startTime}
          {t.endDate !== t.departureDate ? ` → ${day(t.endDate)}` : ''} · meet at {t.meetingPoint}
        </p>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {t.travellers.map((x, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 px-3 py-2">
              <span className="font-semibold text-ink">{x.name}</span>
              <span className="text-ink-soft">{x.type === 'CHILD' ? `Child${x.age !== null ? `, ${x.age}` : ''}` : 'Adult'}</span>
            </li>
          ))}
        </ul>
        {t.guide && <p className="text-ink-soft">Private guide included.</p>}
        {confirmation && t.confirmedAt && !cancelled && (
          <p className="text-ink-soft">
            Confirmation <span className="font-mono font-semibold text-ink">{confirmation}</span>
          </p>
        )}
        {!cancelled && (
          <div className="rounded-lg bg-mist p-3 text-xs text-ink-soft">
            <ul className="list-disc pl-4">
              {t.cancellation.summary.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** The eSIM: what was bought, and once delivered, each QR code for the customer's phone. */
function EsimPanel({ e }: { e: EsimBookingDetails }) {
  return (
    <Panel title="eSIM" flush>
      <div className="space-y-3 p-4 text-sm">
        <div>
          <p className="font-semibold text-ink">
            {e.quantity} × {e.dataLabel}, {e.validityDays} days · {e.destinationName}
          </p>
          <p className="text-ink-soft">
            {e.operatorName}
            {e.countries.length > 1 ? ` · ${e.countries.join(', ')}` : ''}
            {e.testInventory ? ' · test eSIM, can’t be installed' : ''}
          </p>
        </div>
        {e.delivery === 'DELIVERED' ? (
          <>
            <ul className="grid gap-3 sm:grid-cols-2">
              {e.sims.map((s, i) => (
                <li key={s.iccid} className="rounded-lg border border-line p-3">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">{e.sims.length > 1 ? `eSIM ${i + 1}` : 'QR code'}</p>
                  {s.qrCodeImage && <img src={s.qrCodeImage} alt={`QR code for eSIM ${i + 1}`} className="h-40 w-40 rounded bg-white p-1 ring-1 ring-line" />}
                  <dl className="mt-2 space-y-1 text-xs">
                    {s.smdpAddress && (
                      <div>
                        <dt className="text-ink-faint">SM-DP+ address</dt>
                        <dd className="break-all font-mono text-ink">{s.smdpAddress}</dd>
                      </div>
                    )}
                    {s.activationCode && (
                      <div>
                        <dt className="text-ink-faint">Activation code</dt>
                        <dd className="break-all font-mono text-ink">{s.activationCode}</dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-ink-faint">ICCID</dt>
                      <dd className="font-mono text-ink-soft">{s.iccid}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
            <p className="text-xs text-ink-faint">The QR codes and installation steps were emailed to your customer. Anyone with a QR code can install that eSIM, once: share it only with your customer.</p>
          </>
        ) : (
          <p className="text-ink-soft">{e.delivery === 'FAILED' ? 'Delivery failed; YatraHyve’s team is on it.' : 'The QR code appears here once the eSIM is delivered (straight after payment).'}</p>
        )}
      </div>
    </Panel>
  );
}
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
            {left > 0
              ? `${prepaid(b.productType) ? 'The price is' : b.productType === 'TOUR' ? 'Places are' : 'Seats are'} held for ${left} more minute${left === 1 ? '' : 's'}. Pay before then or the hold is released.`
              : 'The hold has expired. Search again to book.'}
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
                  {m.reason ? <span className="block text-xs text-rhodo-700">{m.reason}</span> : m.code === 'wallet' && <span className="block text-xs text-ink-faint">Paid at once; the {b.productType === 'ESIM' ? 'eSIM is delivered' : b.productType === 'HOTEL' ? 'room is confirmed' : b.productType === 'TOUR' ? 'places are confirmed' : 'ticket is issued'} straight after.</span>}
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
          <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">{PRODUCT_LABEL[b.productType] ?? 'Flight'} booking</p>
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
      {state.justBooked && b.status === 'RESERVED' && b.productType !== 'TOUR' && <Note tone="success">Seats are on hold for your customer. Pay below to issue the ticket.</Note>}
      {paymentResult && (
        <Note tone={b.status === 'PAYMENT_FAILED' ? 'danger' : 'info'}>
          {checking
            ? 'Checking the payment with the gateway…'
            : b.status === 'PAYMENT_FAILED'
              ? 'The payment didn’t go through. You can try again.'
              : payable(b)
                ? 'We haven’t received the payment yet.'
                : 'Payment received.'}
          <button type="button" className="ml-2 font-semibold underline" onClick={() => setParams({}, { replace: true })}>
            Dismiss
          </button>
        </Note>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          {payable(b) && can('b2b.booking.create') && <PayPanel detail={d} onPaid={setD} />}
          {b.status === 'PAYMENT_PENDING' && (
            <Btn variant="secondary" loading={checking} onClick={verify}>
              Check payment status
            </Btn>
          )}
          {(b.status === 'PAYMENT_SUCCESS' || b.status === 'TICKET_ISSUANCE_PENDING') && <Note tone="info">Paid. {b.productType === 'ESIM' ? 'The eSIM is being delivered' : b.productType === 'HOTEL' ? 'The hotel is confirming the room' : b.productType === 'TOUR' ? 'We’re confirming the places' : b.productType === 'INSURANCE' ? 'The insurer is issuing the policy' : b.productType === 'RENTAL' ? 'The rental company is confirming the vehicle' : b.productType === 'BUS' ? 'The operator is confirming the seats' : 'The airline is issuing the ticket'}; this page updates by itself.</Note>}
          {b.status === 'TICKETING_FAILED' && <Note tone="warning">{b.productType === 'ESIM' ? 'The eSIM couldn’t be delivered yet. YatraHyve’s team is on it; if it can’t be delivered, the full amount goes back to your wallet.' : b.productType === 'HOTEL' ? 'The hotel hasn’t confirmed the room yet. YatraHyve’s team is on it; if it can’t be confirmed, the full amount goes back to your wallet.' : b.productType === 'TOUR' ? 'The places couldn’t be confirmed yet. YatraHyve’s team is on it; if they can’t be confirmed, the full amount goes back to your wallet.' : b.productType === 'INSURANCE' ? 'The insurer hasn’t issued the policy yet, so the customer isn’t covered. YatraHyve’s team is on it; if it can’t be issued, the full amount goes back to your wallet.' : b.productType === 'RENTAL' ? 'The rental company hasn’t confirmed the vehicle yet. YatraHyve’s team is on it; if it can’t be confirmed, the full amount goes back to your wallet.' : 'The ticket couldn’t be issued automatically. YatraHyve’s team is on it and will contact you.'}</Note>}
          {state.justBooked && b.productType === 'ESIM' && payable(b) && <Note tone="success">Booked. Pay below and the eSIM is delivered straight away.</Note>}
          {state.justBooked && b.productType === 'HOTEL' && payable(b) && <Note tone="success">Booked. Pay below and the room is confirmed with the hotel straight away.</Note>}

          {b.esim && <EsimPanel e={b.esim} />}
          {state.justBooked && b.productType === 'TOUR' && payable(b) && <Note tone="success">Places held. Pay below and they are confirmed straight away.</Note>}
          {b.tour && <TourPanel t={b.tour} confirmation={b.pnr} cancelled={!!b.tour.cancelledAt || ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status)} />}
          {state.justBooked && b.productType === 'INSURANCE' && payable(b) && <Note tone="success">Booked. Pay below and the insurer issues the policy straight away.</Note>}
          {b.insurance && <InsurancePanel p={b.insurance} cancelled={!!b.insurance.cancelledAt || ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status)} />}
          {(b.tour || b.intlFlight) && ['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED'].includes(b.status) && can('b2b.booking.create') && (
            <Link to={`/book/insurance?for=${b.reference}`} className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold text-brand-700 hover:border-brand-300">
              <ShieldCheck className="h-4 w-4" aria-hidden /> Add travel insurance for this trip
            </Link>
          )}
          {state.justBooked && b.productType === 'RENTAL' && payable(b) && <Note tone="success">Booked. Pay below and the vehicle is confirmed with the rental company straight away.</Note>}
          {b.rental && <RentalPanel r={b.rental} cancelled={!!b.rental.cancelledAt || ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status)} />}
          {b.hotel && <HotelPanel h={b.hotel} cancelled={!!b.hotel.cancelledAt || ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(b.status)} />}

          {!b.esim && !b.hotel && !b.tour && !b.insurance && !b.rental && (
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
              ) : b.intlFlight ? (
                <div className="space-y-3">
                  <p className="text-sm text-ink-soft">
                    {b.intlFlight.validatingCarrierName} · {b.intlFlight.fareBrand} · {CABIN_LABELS[b.intlFlight.cabin]}
                    {b.intlFlight.testInventory ? ' · test supplier, not valid for travel' : ''}
                  </p>
                  {b.intlFlight.slices.map((s, i) => (
                    <SliceLine key={i} s={s} label={b.intlFlight!.slices.length > 1 ? (i ? 'Return' : 'Depart') : undefined} detail />
                  ))}
                  <div className="rounded-lg bg-mist p-3 text-xs text-ink-soft">
                    <p>
                      Baggage per traveller: cabin {b.intlFlight.baggage.cabin ?? 'none'}, checked {b.intlFlight.baggage.checked ?? 'none'}
                    </p>
                    <ul className="mt-1 list-disc pl-4">
                      {b.intlFlight.conditions.summary.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                    {b.intlFlight.voidUntil && b.status === 'TICKETED' && Date.parse(b.intlFlight.voidUntil) > Date.now() && <p className="mt-1 font-semibold text-emerald-700">Free void until {dt(b.intlFlight.voidUntil)} (service fee kept).</p>}
                  </div>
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
          )}

          {b.passengers.length > 0 && !b.hotel && !b.tour && !b.insurance && !b.rental && (
          <Panel title="Passengers" flush>
            <ul className="divide-y divide-line text-sm">
              {b.passengers.map((p) => {
                const tickets = p.tickets.filter((t) => t.ticketNumber);
                return (
                  <li key={p.id} className="flex flex-wrap justify-between gap-2 px-4 py-3">
                    <span>
                      {p.title} {p.firstName} {p.lastName} <span className="text-ink-faint">· {p.paxType === 'CHILD' ? 'Child' : 'Adult'}</span>
                      {p.document && <span className="ml-2 text-xs text-ink-faint">Passport {p.document.country} ••••{p.document.last4}</span>}
                    </span>
                    {tickets.length > 0 && <span className="font-mono text-xs text-ink-soft">Ticket {[...new Set(tickets.map((t) => t.ticketNumber))].join(', ')}</span>}
                  </li>
                );
              })}
            </ul>
          </Panel>
          )}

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
                    {b.esim ? <Smartphone className="h-4 w-4" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />} {b.esim ? 'eSIM details with QR codes (PDF)' : b.hotel ? 'Hotel voucher (PDF)' : b.tour ? 'Tour voucher (PDF)' : b.insurance ? 'Policy schedule (PDF)' : b.rental ? 'Rental voucher (PDF)' : 'E-ticket (PDF)'}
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
