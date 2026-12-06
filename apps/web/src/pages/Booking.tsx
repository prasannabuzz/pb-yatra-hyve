import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Armchair, BedDouble, Building2, Bus, Car, MapPin, Mountain, Navigation, CheckCircle2, Circle, Clock, Copy, CreditCard, Smartphone, Download, FileText, Loader2, Mail, Phone, Plane, Printer, ShieldCheck, Ticket, UserRound, Wallet, XCircle } from 'lucide-react';
import { paymentMethodName, type BookingSummary, type CancellationQuote, type PaymentMethodOption } from '@yatrahyve/shared';
import { AirlineMonogram, StatusPill, cx } from '@yatrahyve/ui';
import { FareTable } from '../components/FlightCard';
import { Alert, BUS_BOOKING_STEPS, ESIM_BOOKING_STEPS, HOTEL_BOOKING_STEPS, INSURANCE_BOOKING_STEPS, RENTAL_BOOKING_STEPS, TOUR_BOOKING_STEPS, Button, ButtonLink, Card, Field, Input, onRadioGroupKeys, Spinner, Stepper } from '../components/ui';
import { busQueryString } from '../lib/bus-store';
import { EsimBookingPanel } from './Esim';
import { IntlBookingPanel, intlSearchAgain } from './International';
import { HOTEL_SEARCH_AGAIN, HotelBookingPanel } from './Hotels';
import { TourBookingPanel, tourSearchAgain } from './Tours';
import { InsuranceAddOn, InsuranceBookingPanel, insuranceSearchAgain } from './Insurance';
import { RentalBookingPanel, rentalSearchAgain } from './Rentals';
import { useSeo } from '../lib/cms';
import { BookingHelp, RefundTracker } from '../components/RefundTracker';
import { useApp } from '../lib/app-context';
import { api, ApiError, eticketUrl, goToGateway, invoiceUrl } from '../lib/api';
import { fmtDate, npr } from '../lib/format';

const POLL_STATUSES = new Set(['PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'RESERVATION_PENDING']);

const WALLET_STYLE: Record<string, { bg: string; fg: string; sub: string }> = {
  esewa: { bg: '#E9F7EC', fg: '#2E8B3A', sub: 'Pay with your eSewa wallet' },
  khalti: { bg: '#F1ECFA', fg: '#5C2D91', sub: 'Pay with Khalti wallet or bank' },
  fonepay: { bg: '#FDECEC', fg: '#B3261E', sub: 'Scan or pay from your mobile banking app' },
  connectips: { bg: '#E8F0FB', fg: '#1C4E9A', sub: 'Direct from your bank account' },
  bank_transfer: { bg: '#EEF2F6', fg: '#27445E', sub: 'Transfer from any bank; we confirm it by hand' },
  dev: { bg: '#F4F6F8', fg: '#46525F', sub: 'Simulated gateway (test only)' },
};

function useCountdown(iso: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!iso) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [iso]);
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return { expired: true, label: '00:00', urgent: true };
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return { expired: false, label: `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`, urgent: ms < 3 * 60_000 };
}

type StepState = 'done' | 'active' | 'pending' | 'failed';

/** Reservation, payment and ticket issuance are separate confirmations — show each explicitly. */
function ConfirmationTrack({ b }: { b: BookingSummary }) {
  const s = b.status;
  const paid = b.payments.find((p) => p.status === 'SUCCESS');
  const bankPending = b.payments.some((p) => p.status === 'PENDING' && p.bankTransfer);
  // One ticket number can cover several flights (an international itinerary): count numbers, not flights.
  const tickets = [...new Set(b.passengers.flatMap((p) => p.tickets).map((t) => t.ticketNumber).filter(Boolean))];
  const bus = b.productType === 'BUS';
  const esim = b.productType === 'ESIM' ? b.esim : null;
  const hotel = b.productType === 'HOTEL' ? b.hotel : null;
  const tour = b.productType === 'TOUR' ? (b.tour ?? null) : null;
  const insurance = b.productType === 'INSURANCE' ? (b.insurance ?? null) : null;
  const rental = b.productType === 'RENTAL' ? (b.rental ?? null) : null;
  const supplier = bus ? 'operator' : 'airline';
  // A bus hold has no PNR: the operator gives one only when the ticket is confirmed.
  const reservation: StepState = (b.pnr || bus) && !['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'FAILED'].includes(s) ? 'done' : s === 'FAILED' ? 'failed' : 'active';
  // An agency booking (5.4): the agency pays YatraHyve; the traveller settles with the agency.
  const viaAgency = !!b.bookedThrough && ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED', 'CANCELLATION_REQUESTED', 'TICKETING_FAILED'].includes(s);
  const payment: StepState = paid || viaAgency ? 'done' : s === 'PAYMENT_FAILED' ? 'failed' : ['RESERVED', 'PAYMENT_PENDING'].includes(s) || ((esim || hotel || insurance || rental) && s === 'PASSENGER_DETAILS_SUBMITTED') ? 'active' : 'pending';
  const ticket: StepState = tickets.length && ['TICKETED', 'CANCELLATION_REQUESTED'].includes(s) ? 'done' : s === 'TICKETING_FAILED' ? 'failed' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'active' : 'pending';
  const tourDone = !!tour?.confirmedAt && ['TICKETED', 'CANCELLATION_REQUESTED'].includes(s);
  const policyDone = !!insurance?.policyNumber && ['TICKETED', 'CANCELLATION_REQUESTED'].includes(s);
  const rentalDone = !!rental?.confirmedAt && ['TICKETED', 'CANCELLATION_REQUESTED'].includes(s);
  const items: { title: string; state: StepState; detail: ReactNode; Icon: typeof Armchair }[] = rental
    ? [
        { title: 'Vehicle', state: ['CANCELLED', 'EXPIRED'].includes(s) && !rental.confirmedAt ? 'failed' : 'done', Icon: Car, detail: `${rental.categoryLabel} with driver, ${fmtDate(rental.trip.pickupDate)} at ${rental.trip.pickupTime}` },
        { title: 'Payment', state: payment, Icon: CreditCard, detail: paid ? <>{npr(paid.amount)} via {paymentMethodName(paid.gateway)} · verified</> : viaAgency ? `Paid through ${b.bookedThrough!.name}` : payment === 'failed' ? 'Not completed — try again' : payment === 'active' ? (s === 'PAYMENT_PENDING' ? (bankPending ? 'Waiting for your bank transfer' : 'Confirming with provider…') : 'Awaiting payment') : 'After you choose a vehicle' },
        { title: 'Rental confirmation', state: rentalDone ? 'done' : s === 'TICKETING_FAILED' ? 'failed' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'active' : 'pending', Icon: Ticket, detail: rentalDone ? (rental.driver?.name ? `Confirmed · driver ${rental.driver.name}` : 'Confirmed · voucher ready') : s === 'TICKETING_FAILED' ? 'Needs attention — payment safe' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'Confirming with the rental company…' : rental.cancelledAt ? 'Rental cancelled' : ['REFUND_PENDING', 'REFUNDED'].includes(s) ? 'Not confirmed — refunded' : 'After payment' },
      ]
    : insurance
    ? [
        { title: 'Plan', state: ['CANCELLED', 'EXPIRED'].includes(s) && !insurance.policyNumber ? 'failed' : 'done', Icon: ShieldCheck, detail: `${insurance.planName}, ${insurance.travellers.length} traveller${insurance.travellers.length === 1 ? '' : 's'}, ${insurance.days} day${insurance.days === 1 ? '' : 's'}` },
        { title: 'Payment', state: payment, Icon: CreditCard, detail: paid ? <>{npr(paid.amount)} via {paymentMethodName(paid.gateway)} · verified</> : viaAgency ? `Paid through ${b.bookedThrough!.name}` : payment === 'failed' ? 'Not completed — try again' : payment === 'active' ? (s === 'PAYMENT_PENDING' ? (bankPending ? 'Waiting for your bank transfer' : 'Confirming with provider…') : 'Awaiting payment') : 'After you choose a plan' },
        { title: 'Policy', state: policyDone ? 'done' : s === 'TICKETING_FAILED' ? 'failed' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'active' : 'pending', Icon: Ticket, detail: policyDone ? `Issued · ${insurance.policyNumber}` : s === 'TICKETING_FAILED' ? 'Needs attention — payment safe' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'The insurer is issuing your policy…' : insurance.cancelledAt ? 'Policy cancelled' : ['REFUND_PENDING', 'REFUNDED'].includes(s) ? 'Not issued — refunded' : 'After payment' },
      ]
    : tour
    ? [
        { title: 'Places', state: ['CANCELLED', 'EXPIRED', 'FAILED'].includes(s) && !tour.confirmedAt ? 'failed' : ['PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING'].includes(s) ? 'active' : 'done', Icon: Mountain, detail: `${tour.travellers.length} place${tour.travellers.length === 1 ? '' : 's'} on ${fmtDate(tour.departureDate)}${['RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(s) ? ' · on hold' : ''}` },
        { title: 'Payment', state: payment, Icon: CreditCard, detail: paid ? <>{npr(paid.amount)} via {paymentMethodName(paid.gateway)} · verified</> : viaAgency ? `Paid through ${b.bookedThrough!.name}` : payment === 'failed' ? 'Not completed — try again' : payment === 'active' ? (s === 'PAYMENT_PENDING' ? (bankPending ? 'Waiting for your bank transfer' : 'Confirming with provider…') : 'Awaiting payment') : 'After your places are held' },
        { title: 'Tour confirmation', state: tourDone ? 'done' : s === 'TICKETING_FAILED' ? 'failed' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'active' : 'pending', Icon: Ticket, detail: tourDone ? 'Confirmed · voucher ready' : s === 'TICKETING_FAILED' ? 'Needs attention — payment safe' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'Confirming your places…' : tour.cancelledAt ? 'Tour cancelled' : ['REFUND_PENDING', 'REFUNDED'].includes(s) ? 'Not confirmed — refunded' : 'After payment' },
      ]
    : hotel
    ? [
        { title: 'Room', state: ['CANCELLED', 'EXPIRED'].includes(s) ? 'failed' : 'done', Icon: BedDouble, detail: `${hotel.rooms.length} × ${hotel.roomName}, ${hotel.nights} night${hotel.nights === 1 ? '' : 's'}` },
        { title: 'Payment', state: payment, Icon: CreditCard, detail: paid ? <>{npr(paid.amount)} via {paymentMethodName(paid.gateway)} · verified</> : viaAgency ? `Paid through ${b.bookedThrough!.name}` : payment === 'failed' ? 'Not completed — try again' : payment === 'active' ? (s === 'PAYMENT_PENDING' ? (bankPending ? 'Waiting for your bank transfer' : 'Confirming with provider…') : 'Awaiting payment') : 'After you choose a room' },
        { title: 'Hotel confirmation', state: hotel.confirmedAt && ['TICKETED', 'CANCELLATION_REQUESTED'].includes(s) ? 'done' : s === 'TICKETING_FAILED' ? 'failed' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'active' : 'pending', Icon: Ticket, detail: hotel.confirmedAt && ['TICKETED', 'CANCELLATION_REQUESTED'].includes(s) ? 'Confirmed · voucher ready' : s === 'TICKETING_FAILED' ? 'Needs attention — payment safe' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'Confirming with the hotel…' : hotel.cancelledAt ? 'Stay cancelled' : ['REFUND_PENDING', 'REFUNDED'].includes(s) ? 'Not confirmed — refunded' : 'After payment' },
      ]
    : esim
    ? [
        { title: 'Plan', state: ['CANCELLED', 'EXPIRED'].includes(s) ? 'failed' : 'done', Icon: Smartphone, detail: `${esim.quantity} × ${esim.dataLabel}, ${esim.validityDays} days` },
        { title: 'Payment', state: payment, Icon: CreditCard, detail: paid ? <>{npr(paid.amount)} via {paymentMethodName(paid.gateway)} · verified</> : viaAgency ? `Paid through ${b.bookedThrough!.name}` : payment === 'failed' ? 'Not completed — try again' : payment === 'active' ? (s === 'PAYMENT_PENDING' ? (bankPending ? 'Waiting for your bank transfer' : 'Confirming with provider…') : 'Awaiting payment') : 'After you choose a plan' },
        { title: 'eSIM delivery', state: esim.delivery === 'DELIVERED' ? 'done' : s === 'TICKETING_FAILED' ? 'failed' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'active' : 'pending', Icon: Ticket, detail: esim.delivery === 'DELIVERED' ? `${esim.sims.length} QR code${esim.sims.length > 1 ? 's' : ''} ready` : s === 'TICKETING_FAILED' ? 'Needs attention — payment safe' : ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(s) ? 'Getting your eSIM…' : ['REFUND_PENDING', 'REFUNDED'].includes(s) ? 'Not delivered — refunded' : 'After payment' },
      ]
    : [
    { title: 'Reservation', state: reservation, Icon: Armchair, detail: b.pnr ? <>{bus ? 'Seats confirmed' : b.passengers.length > 1 ? 'Seats held' : 'Seat held'} · PNR <b className="tracking-wider text-ink">{b.pnr}</b></> : reservation === 'failed' ? (bus ? 'Seats could not be held' : 'Seat could not be held') : reservation === 'done' ? `Seats ${b.bus?.seats.map((x) => x.seatNumber).join(', ')} held` : `Waiting for the ${supplier}` },
    { title: 'Payment', state: payment, Icon: CreditCard, detail: paid ? <>{npr(paid.amount)} via {paymentMethodName(paid.gateway)} · verified</> : viaAgency ? `Paid through ${b.bookedThrough!.name}` : b.bookedThrough && payment !== 'pending' ? `Through ${b.bookedThrough.name}` : payment === 'failed' ? 'Not completed — try again' : payment === 'active' ? (s === 'PAYMENT_PENDING' ? (bankPending ? 'Waiting for your bank transfer' : 'Confirming with provider…') : 'Awaiting payment') : 'After reservation' },
    { title: 'Ticket issuance', state: ticket, Icon: Ticket, detail: ticket === 'done' ? `${tickets.length} e-ticket${tickets.length > 1 ? 's' : ''} issued` : ticket === 'failed' ? 'Needs attention — payment safe' : ticket === 'active' ? (bus ? 'Operator is confirming…' : 'Airline is issuing…') : tickets.length && ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(s) ? 'Ticket cancelled' : 'After payment' },
      ];
  return (
    <ol className="grid gap-3 sm:grid-cols-3" aria-label="Booking confirmations">
      {items.map(({ title, state, detail, Icon }) => (
        <li key={title} className={cx('rounded-2xl p-4 ring-1', state === 'done' ? 'bg-emerald-50/60 ring-emerald-200' : state === 'failed' ? 'bg-rhodo-50 ring-rhodo-100' : state === 'active' ? 'bg-marigold-50/60 ring-marigold-200' : 'bg-cloud ring-line')}>
          <div className="flex items-center justify-between">
            <span className={cx('flex h-9 w-9 items-center justify-center rounded-xl', state === 'done' ? 'bg-emerald-600 text-white' : state === 'failed' ? 'bg-rhodo-600 text-white' : state === 'active' ? 'bg-marigold-400 text-ink' : 'bg-white text-ink-faint ring-1 ring-line')}>
              <Icon className="h-4 w-4" />
            </span>
            {state === 'done' ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : state === 'failed' ? <XCircle className="h-5 w-5 text-rhodo-600" /> : state === 'active' ? <Loader2 className="h-5 w-5 animate-spin text-marigold-600" /> : <Circle className="h-5 w-5 text-line-strong" />}
          </div>
          <p className="mt-3 text-sm font-bold text-ink">{title}</p>
          <p className="mt-0.5 text-xs text-ink-soft">{detail}</p>
        </li>
      ))}
    </ol>
  );
}

function CopyPnr({ pnr }: { pnr: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard?.writeText(pnr);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      aria-label={copied ? 'PNR copied' : 'Copy PNR'}
      className="-my-3 inline-flex min-h-10 items-center gap-1 px-1 text-xs font-semibold text-brand-200 hover:text-white"
    >
      <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function CopyText({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="-my-3 inline-flex min-h-10 items-center gap-1 px-1 text-xs font-semibold text-brand-700 hover:text-brand-900"
    >
      <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

type BankPayment = BookingSummary['payments'][number] & { bankTransfer: NonNullable<BookingSummary['payments'][number]['bankTransfer']> };

/** Bank transfer: where to pay, what to write in the remarks, and a form to tell us it's done. */
function BankTransferPanel({ booking, payment, onUpdated }: { booking: BookingSummary; payment: BankPayment; onUpdated: (b: BookingSummary) => void }) {
  const t = payment.bankTransfer;
  const [bankReference, setBankReference] = useState('');
  const [depositDate, setDepositDate] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onUpdated((await api.reportBankDeposit(booking.reference, payment.id, { bankReference: bankReference.trim(), depositDate: depositDate || undefined })).booking);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-cloud p-4 ring-1 ring-line">
        <p className="mb-2 flex items-center gap-2 text-sm font-bold text-ink">
          <Building2 className="h-4 w-4 text-brand-600" /> Transfer {npr(t.amount)} to
        </p>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">{t.instructions}</p>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-line">
          <span className="text-xs text-ink-faint">
            Write this in the transfer remarks: <b className="font-mono text-sm tracking-wide text-ink">{t.reference}</b>
          </span>
          <CopyText text={t.reference} label="payment reference" />
        </div>
      </div>
      {t.reportedReference ? (
        <Alert tone="info" title="Thanks, we’ve got your transfer details">
          Bank reference <b>{t.reportedReference}</b>. Our finance team matches it against the bank statement, then your ticket is issued
          automatically. This page updates by itself, and we’ll email you.
        </Alert>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <p className="text-sm font-semibold text-ink-soft">Done the transfer? Tell us so we can confirm it sooner.</p>
          <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
            <Field label="Bank reference / transaction ID" htmlFor="bank-ref" hint="As printed on your receipt or banking app">
              <Input id="bank-ref" value={bankReference} onChange={(e) => setBankReference(e.target.value)} minLength={4} maxLength={80} required autoComplete="off" />
            </Field>
            <Field label="Date of transfer" htmlFor="bank-date">
              <Input id="bank-date" type="date" value={depositDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDepositDate(e.target.value)} />
            </Field>
          </div>
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" loading={busy} disabled={bankReference.trim().length < 4}>
            I’ve made the transfer
          </Button>
        </form>
      )}
    </div>
  );
}

export function BookingPage() {
  const { ref = '' } = useParams();
  const [query] = useSearchParams();
  const location = useLocation();
  const { meta } = useApp();
  const [b, setB] = useState<BookingSummary | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  useSeo({ title: `Booking ${ref}`, index: false });
  const [actionError, setActionError] = useState<string | null>(null);
  const [fareChange, setFareChange] = useState<{ previousTotal: number; newTotal: number } | null>(
    (location.state as { reservationError?: { code: string; details?: any } } | null)?.reservationError?.code === 'FARE_CHANGED' ? (location.state as any).reservationError.details : null,
  );
  const [reserveError] = useState<string | null>((location.state as any)?.reservationError && (location.state as any).reservationError.code !== 'FARE_CHANGED' ? (location.state as any).reservationError.message : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [method, setMethod] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const verifyTicks = useRef(0);
  const countdown = useCountdown(b && payStatuses(b).includes(b.status) ? b.holdExpiresAt : null);
  const paymentParam = query.get('payment');

  const load = useCallback(async () => {
    try {
      const r = await api.booking(ref);
      setB(r.booking);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', 'Could not load booking'));
    }
  }, [ref]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while something is in flight. For pending payments ask the server to re-verify with the gateway.
  useEffect(() => {
    if (!b || !POLL_STATUSES.has(b.status)) return;
    // A bank transfer is confirmed by a person, not the gateway: check now and then, don't re-verify.
    const bank = b.status === 'PAYMENT_PENDING' && b.payments.some((p) => p.status === 'PENDING' && p.bankTransfer);
    const t = setTimeout(async () => {
      try {
        if (!bank && !b.bookedThrough && b.status === 'PAYMENT_PENDING' && verifyTicks.current++ % 2 === 0) setB((await api.verifyPayment(ref)).booking);
        else await load();
      } catch {
        /* keep polling */
      }
    }, bank ? 30_000 : 3000);
    return () => clearTimeout(t);
  }, [b, load, ref]);

  // Per-booking options (limits, time left on the hold); the site-wide list until they arrive.
  const [options, setOptions] = useState<PaymentMethodOption[] | null>(null);
  const canPay = !!b && !b.bookedThrough && payStatuses(b).includes(b.status);
  useEffect(() => {
    if (!canPay) return;
    let live = true;
    api
      .paymentMethods(ref)
      .then((r) => live && setOptions(r.methods))
      .catch(() => live && setOptions(null));
    return () => {
      live = false;
    };
  }, [ref, canPay, b?.totalAmount]);
  const methods: PaymentMethodOption[] = options ?? (meta?.paymentMethods ?? []).map((m) => ({ ...m, kind: 'gateway' as const, available: true, reason: null }));
  useEffect(() => {
    const first = methods.find((m) => m.available);
    if ((!method || !methods.some((m) => m.code === method && m.available)) && first) setMethod(first.code);
  }, [methods, method]);

  const act = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      if (err?.code === 'FARE_CHANGED') setFareChange(err.details as never);
      setActionError(err?.message ?? 'Something went wrong');
      await load();
    } finally {
      setBusy(null);
    }
  };

  // What cancelling would do now (refund estimate, online vs by request), fetched when the panel opens.
  const [quote, setQuote] = useState<CancellationQuote | null>(null);
  useEffect(() => {
    if (!cancelOpen) return;
    let live = true;
    setQuote(null);
    api
      .cancellationQuote(ref)
      .then((r) => live && setQuote(r.quote))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [cancelOpen, ref, b?.status]);

  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert tone="error" title="Booking not found" action={<Link to="/manage" className="font-semibold underline">Find your booking</Link>}>
          {loadError.status === 404 ? 'Look up your booking with its reference and email to view it on this device.' : loadError.message}
        </Alert>
      </div>
    );
  }
  if (!b) {
    return (
      <div className="flex justify-center py-28">
        <Spinner label="Loading your booking" />
      </div>
    );
  }

  const ticketed = b.status === 'TICKETED' || b.status === 'CANCELLATION_REQUESTED';
  const bankPayment = b.status === 'PAYMENT_PENDING' ? (b.payments.find((p) => p.status === 'PENDING' && p.bankTransfer) as BankPayment | undefined) : undefined;
  // Once the payer says they've transferred, offering other methods invites paying twice.
  const bankReported = !!bankPayment?.bankTransfer.reportedReference;
  const chosen = methods.find((m) => m.code === method);
  // An agency booking (5.4) is paid, changed and cancelled through the agency, not here.
  const agency = b.bookedThrough ?? null;
  const payable = !agency && payStatuses(b).includes(b.status) && !countdown?.expired;
  const issuing = ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(b.status);
  const stepIndex = ticketed || issuing ? 4 : 3;
  const paxCount = b.passengers.length;
  const bus = b.productType === 'BUS' ? b.bus : undefined;
  const supplier = bus ? 'operator' : 'airline';
  const intl = b.intlFlight ?? null;
  const tour = b.productType === 'TOUR' ? (b.tour ?? null) : null;
  const supplierName = bus ? bus.operatorName : intl ? intl.validatingCarrierName : b.productType === 'HOTEL' ? b.hotel?.hotelName : tour ? tour.operatorName : b.productType === 'INSURANCE' ? b.insurance?.insurerName : b.productType === 'RENTAL' ? b.rental?.partnerName : b.segments[0]?.airlineName;
  const searchAgain = intl ? intlSearchAgain(intl, b) : bus ? `/bus?${busQueryString({ origin: bus.origin, destination: bus.destination, date: bus.departureDate })}` : b.productType === 'ESIM' ? '/esim' : b.productType === 'HOTEL' ? HOTEL_SEARCH_AGAIN : tour ? tourSearchAgain(tour) : b.productType === 'INSURANCE' ? insuranceSearchAgain(b.insurance) : b.productType === 'RENTAL' ? rentalSearchAgain(b.rental) : '/';
  const esim = b.productType === 'ESIM' ? b.esim : null;
  const hotel = b.productType === 'HOTEL' ? (b.hotel ?? null) : null;
  const insurance = b.productType === 'INSURANCE' ? (b.insurance ?? null) : null;
  const rental = b.productType === 'RENTAL' ? (b.rental ?? null) : null;
  // eSIMs, hotels, insurance and rentals are paid straight away; nothing is held with the supplier first.
  const prepaid = !!esim || !!hotel || !!insurance || !!rental;
  const seatWord = esim || hotel || insurance || rental ? 'price' : tour ? 'places' : bus ? (bus.seats.length > 1 ? 'seats' : 'seat') : paxCount > 1 ? 'seats' : 'seat';

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="no-print mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-ink-faint">YatraHyve booking reference</p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-extrabold tracking-wider text-ink sm:text-3xl">{b.reference}</h1>
            <StatusPill status={b.status} label={b.statusLabel} />
          </div>
        </div>
        <Stepper current={stepIndex as 3 | 4} steps={esim ? ESIM_BOOKING_STEPS : hotel ? HOTEL_BOOKING_STEPS : insurance ? INSURANCE_BOOKING_STEPS : rental ? RENTAL_BOOKING_STEPS : tour ? TOUR_BOOKING_STEPS : bus ? BUS_BOOKING_STEPS : undefined} className="w-full sm:w-auto" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-5">
          <Card className="no-print p-4 sm:p-5">
            <ConfirmationTrack b={b} />
          </Card>

          {agency && (
            <Alert tone="info" title={`Booked through ${agency.name}`}>
              To pay for, change or cancel this booking, please contact them
              {agency.phone ? (
                <>
                  {' '}
                  on <a className="font-semibold underline" href={`tel:${agency.phone}`}>{agency.phone}</a>
                </>
              ) : null}{' '}
              or at <a className="font-semibold underline" href={`mailto:${agency.email}`}>{agency.email}</a>.
            </Alert>
          )}

          {actionError && <Alert tone="error">{actionError}</Alert>}
          {reserveError && b.status === 'FAILED' && (
            <Alert tone="error" title={`We couldn’t hold your ${seatWord}`} action={<Link to={searchAgain} className="font-semibold underline">Search again</Link>}>
              {reserveError}
            </Alert>
          )}
          {paymentParam === 'failed' && b.status === 'PAYMENT_FAILED' && (
            <Alert tone="error" title="Payment was not completed">
              No money was taken by YatraHyve. You can try again while your seat is on hold.
            </Alert>
          )}

          {/* -------- fare change / not yet reserved -------- */}
          {!agency && !prepaid && b.status === 'PASSENGER_DETAILS_SUBMITTED' && (
            <Alert
              tone="warning"
              title={fareChange ? 'The airline changed the fare' : 'Your seat is not on hold yet'}
              action={
                <div className="flex flex-wrap gap-2">
                  <Button variant="accent" loading={busy === 'reserve'} onClick={() => act('reserve', async () => { setB((await api.reserve(b.reference)).booking); setFareChange(null); })}>
                    {fareChange ? `Accept ${npr(fareChange.newTotal)} & hold seat` : 'Hold my seat'}
                  </Button>
                  <Button variant="secondary" loading={busy === 'cancel'} onClick={() => act('cancel', async () => setB((await api.cancel(b.reference, 'Declined')).booking))}>
                    Cancel
                  </Button>
                </div>
              }
            >
              {fareChange ? (
                <>
                  Previous total {npr(fareChange.previousTotal)} → new total <b>{npr(fareChange.newTotal)}</b>. Nothing has been charged.
                </>
              ) : (
                'We need to confirm availability with the airline before you can pay.'
              )}
            </Alert>
          )}

          {/* -------- payment -------- */}
          {payable && (
            <Card as="section" className="no-print overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-cloud px-5 py-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">{esim ? 'Pay now · your eSIM is delivered straight after' : insurance ? 'Pay now · the insurer issues your policy straight after' : rental ? 'Pay now · we confirm the vehicle with the rental company straight after' : hotel ? 'Pay now · we confirm the room with the hotel straight after' : tour ? 'Places on hold · confirmed straight after payment' : 'Reservation confirmed · not yet ticketed'}</p>
                  <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
                    <Wallet className="h-5 w-5 text-brand-600" /> Complete payment · {npr(b.totalAmount)}
                  </h2>
                </div>
                {countdown && (
                  <span className={cx('inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-bold tabular', countdown.urgent ? 'bg-rhodo-50 text-rhodo-700' : 'bg-marigold-50 text-marigold-700')} aria-live="polite">
                    <Clock className="h-4 w-4" aria-hidden /> {esim || hotel || insurance || rental ? 'Price' : tour ? 'Places' : bus || paxCount > 1 ? 'Seats' : 'Seat'} held for {countdown.label}
                  </span>
                )}
              </div>
              <div className="p-5">
                {bankPayment && (
                  <div className="mb-5">
                    <BankTransferPanel booking={b} payment={bankPayment} onUpdated={setB} />
                    {!bankReported && <p className="mt-4 border-t border-line pt-4 text-sm font-semibold text-ink-soft">Or pay another way</p>}
                  </div>
                )}
                {b.status === 'PAYMENT_PENDING' && !bankPayment && (
                  <Alert tone="info" title="Waiting for payment confirmation" className="mb-4">
                    If you’ve completed payment, we’re confirming it with the provider — this page updates automatically. Please don’t pay twice.
                  </Alert>
                )}
                {bankReported ? null : methods.length === 0 ? (
                  <Alert tone="warning" title="Online payment is not available">
                    No payment provider is configured. Please contact YatraHyve support to complete this booking.
                  </Alert>
                ) : (
                  <>
                    {!bankPayment && <p className="mb-3 text-sm font-semibold text-ink-soft">Choose a payment method</p>}
                    <div role="radiogroup" aria-label="Payment method" onKeyDown={onRadioGroupKeys} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {methods.map((m) => {
                        const st = WALLET_STYLE[m.code] ?? WALLET_STYLE.dev;
                        const on = method === m.code;
                        return (
                          <button key={m.code} role="radio" aria-checked={on} tabIndex={on || (!method && m === methods.find((x) => x.available)) ? 0 : -1} aria-disabled={!m.available} title={m.reason ?? undefined} disabled={!!busy || !m.available} onClick={() => setMethod(m.code)} className={cx('flex items-center gap-3 rounded-2xl p-4 text-left ring-1 transition-all disabled:opacity-60', on ? 'bg-brand-50/50 ring-2 ring-brand-500' : 'ring-line hover:ring-brand-300')}>
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold" style={{ background: st.bg, color: st.fg }}>
                              {m.name.slice(0, 2)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block font-bold text-ink">{m.name}</span>
                              <span className={cx('block text-xs', m.available ? 'truncate text-ink-faint' : 'text-marigold-700')}>
                                {!m.available ? m.reason : m.kind === 'bank_transfer' || m.environment === 'production' ? st.sub : `${m.environment} environment`}
                              </span>
                            </span>
                            <span className={cx('h-5 w-5 shrink-0 rounded-full ring-2', on ? 'bg-brand-600 ring-brand-600 [box-shadow:inset_0_0_0_3px_white]' : 'ring-line-strong')} />
                          </button>
                        );
                      })}
                    </div>
                    <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="flex items-start gap-2 text-xs text-ink-faint">
                        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
                        {chosen?.kind === 'bank_transfer'
                          ? `We’ll show the account to pay into. Your ${b.productType === 'ESIM' ? 'eSIM is sent' : hotel ? 'room is confirmed' : tour ? 'places are confirmed' : insurance ? 'policy is issued' : rental ? 'rental is confirmed' : 'ticket is issued'} once our finance team sees the money arrive.`
                          : `You’ll be redirected to the provider. Your ${b.productType === 'ESIM' ? 'eSIM is sent' : hotel ? 'room is confirmed' : tour ? 'places are confirmed' : insurance ? 'policy is issued' : rental ? 'rental is confirmed' : 'ticket is issued'} only after we verify the payment with them directly.`}
                      </p>
                      <Button
                        variant="accent"
                        size="lg"
                        disabled={!chosen?.available}
                        loading={!!busy && busy.startsWith('pay-')}
                        onClick={() =>
                          method &&
                          act(`pay-${method}`, async () => {
                            if (!goToGateway((await api.pay(b.reference, method)).initiation)) await load();
                          })
                        }
                        className="shrink-0"
                      >
                        {chosen?.kind === 'bank_transfer' ? 'Show bank details' : `Pay ${npr(b.totalAmount)}`}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </Card>
          )}

          {countdown?.expired && ['RESERVED', 'PAYMENT_FAILED', ...(prepaid ? ['PASSENGER_DETAILS_SUBMITTED'] : [])].includes(b.status) && (
            <Alert tone="error" title={`Your ${seatWord} hold has expired`} action={<Link to={searchAgain} className="font-semibold underline">Search again</Link>}>
              {esim || insurance ? 'Choose the plan again to see today’s price.' : hotel ? 'Choose the room again to see today’s price.' : rental ? 'Choose the vehicle again to see today’s price.' : `The ${supplier} released the ${seatWord}.`} No payment was taken.
            </Alert>
          )}
          {b.status === 'EXPIRED' && (
            <Alert tone="error" title={`Your ${seatWord} hold has expired`} action={<Link to={searchAgain} className="font-semibold underline">Search again</Link>}>
              {b.payments.some((p) => p.status === 'SUCCESS') ? 'A payment was received after expiry — our team will refund it.' : esim || insurance ? 'No payment was taken. Choose the plan again to book.' : hotel ? 'No payment was taken. Choose the room again to book.' : rental ? 'No payment was taken. Choose the vehicle again to book.' : `The ${supplier} released the ${seatWord}. No payment was taken.`}
            </Alert>
          )}

          {issuing && (
            <Card className="flex items-start gap-4 p-5">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-50">
                <Loader2 className="h-6 w-6 animate-spin text-brand-600" aria-hidden />
              </span>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Payment confirmed</p>
                <p className="text-lg font-bold text-ink">{esim ? 'Getting your eSIM…' : insurance ? 'Issuing your policy…' : rental ? 'Confirming your vehicle…' : hotel ? 'Confirming your room…' : tour ? 'Confirming your places…' : 'Issuing your e-ticket…'}</p>
                <p className="mt-0.5 text-sm text-ink-soft">
                  {tour ? 'This usually takes a few seconds; we email you the voucher as soon as your places are confirmed.' : rental ? 'We’re booking it with the rental company. This usually takes under a minute; if it is slow we keep checking and email you the voucher as soon as it’s confirmed.' : insurance ? 'The insurer usually issues it within a minute; if it is slow we keep checking and email you the policy as soon as it’s issued.' : hotel ? 'We’re booking it with the hotel. This usually takes under a minute; if the hotel is slow we keep checking and email you the voucher as soon as it’s confirmed.' : esim ? 'We’re ordering it from the eSIM supplier. This usually takes under a minute; if the supplier is slow we keep trying and email you the QR code as soon as it’s ready.' : `We’re waiting for ${supplierName} to confirm. This usually takes under a minute.`} You can safely close this page and find it later under Manage booking.
                </p>
              </div>
            </Card>
          )}
          {b.status === 'TICKETING_FAILED' && esim && (
            <Alert tone="error" title="Your payment is safe — your eSIM is delayed">
              The supplier couldn’t deliver your eSIM yet. Our operations team is on it; if it can’t be delivered, you get a full refund. Reference: {b.reference}.
            </Alert>
          )}
          {b.status === 'TICKETING_FAILED' && hotel && (
            <Alert tone="error" title="Your payment is safe — the hotel hasn’t confirmed yet">
              The hotel didn’t confirm your room automatically. Our operations team is on it; if it can’t be confirmed, you get a full refund. Reference: {b.reference}.
            </Alert>
          )}
          {b.status === 'TICKETING_FAILED' && tour && (
            <Alert tone="error" title="Your payment is safe — your places aren’t confirmed yet">
              We couldn’t confirm your places automatically. Our operations team is on it; if they can’t be confirmed, you get a full refund. Reference: {b.reference}.
            </Alert>
          )}
          {b.status === 'TICKETING_FAILED' && insurance && (
            <Alert tone="error" title="Your payment is safe — the policy isn’t issued yet">
              The insurer didn’t issue your policy automatically. Our operations team is on it; if it can’t be issued, you get a full refund. You are not covered until it is issued. Reference: {b.reference}.
            </Alert>
          )}
          {b.status === 'TICKETING_FAILED' && rental && (
            <Alert tone="error" title="Your payment is safe — the vehicle isn’t confirmed yet">
              The rental company didn’t confirm your vehicle automatically. Our operations team is on it; if it can’t be confirmed, you get a full refund. Reference: {b.reference}.
            </Alert>
          )}
          {b.status === 'TICKETING_FAILED' && !esim && !hotel && !tour && !insurance && !rental && (
            <Alert tone="error" title="Your payment is safe — ticketing needs attention">
              The {supplier} didn’t confirm your ticket automatically. Our operations team has been alerted and will either issue it or refund you in full. Reference: {b.reference}.
            </Alert>
          )}

          {/* -------- ticketed: boarding-pass style confirmation -------- */}
          {ticketed && esim && (
            <section className="flex items-center gap-3 rounded-[28px] bg-brand-900 p-6 text-white shadow-[var(--shadow-float)]">
              <CheckCircle2 className="h-10 w-10 shrink-0 text-emerald-300" aria-hidden />
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">eSIM ready</p>
                <p className="text-xl font-extrabold">Scan the QR code to install. Have a great trip!</p>
                <p className="text-sm text-brand-200">{b.ticketEmailSent ? `Also emailed to ${b.contact.email}` : 'Install it on Wi-Fi before you travel.'}</p>
              </div>
            </section>
          )}
          {ticketed && hotel && (
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] bg-brand-900 p-6 text-white shadow-[var(--shadow-float)]">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-10 w-10 shrink-0 text-emerald-300" aria-hidden />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">Room confirmed</p>
                  <p className="text-xl font-extrabold">You’re booked at {hotel.hotelName}. Enjoy your stay!</p>
                  <p className="text-sm text-brand-200">{b.ticketEmailSent ? `Voucher emailed to ${b.contact.email}` : 'Download your voucher and show it at check-in.'}</p>
                </div>
              </div>
              <div className="no-print flex flex-wrap items-center gap-2">
                {hotel.hotelConfirmation && (
                  <div className="rounded-2xl bg-white/10 px-5 py-3 text-right ring-1 ring-white/15">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-brand-200">Hotel confirmation</p>
                    <p className="font-mono text-xl font-extrabold tracking-wider">{hotel.hotelConfirmation}</p>
                  </div>
                )}
                <ButtonLink href={eticketUrl(b.reference)} variant="accent">
                  <Download className="h-4 w-4" /> Download voucher
                </ButtonLink>
              </div>
            </section>
          )}
          {ticketed && tour && (
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] bg-brand-900 p-6 text-white shadow-[var(--shadow-float)]">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-10 w-10 shrink-0 text-emerald-300" aria-hidden />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">Tour confirmed</p>
                  <p className="text-xl font-extrabold">You’re going on {tour.title}. Have a wonderful trip!</p>
                  <p className="text-sm text-brand-200">{b.ticketEmailSent ? `Voucher emailed to ${b.contact.email}` : 'Download your voucher and show it at the meeting point.'}</p>
                </div>
              </div>
              <div className="no-print flex flex-wrap items-center gap-2">
                {b.pnr && (
                  <div className="rounded-2xl bg-white/10 px-5 py-3 text-right ring-1 ring-white/15">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-brand-200">Confirmation</p>
                    <p className="font-mono text-xl font-extrabold tracking-wider">{b.pnr}</p>
                  </div>
                )}
                <ButtonLink href={eticketUrl(b.reference)} variant="accent">
                  <Download className="h-4 w-4" /> Download voucher
                </ButtonLink>
              </div>
            </section>
          )}
          {ticketed && insurance && (
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] bg-brand-900 p-6 text-white shadow-[var(--shadow-float)]">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-10 w-10 shrink-0 text-emerald-300" aria-hidden />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">Policy issued</p>
                  <p className="text-xl font-extrabold">You’re insured from {fmtDate(insurance.startDate)} to {fmtDate(insurance.endDate)}. Safe travels!</p>
                  <p className="text-sm text-brand-200">{b.ticketEmailSent ? `Policy schedule emailed to ${b.contact.email}` : 'Download the policy schedule and keep it with you when you travel.'}</p>
                </div>
              </div>
              <div className="no-print flex flex-wrap items-center gap-2">
                {insurance.policyNumber && (
                  <div className="rounded-2xl bg-white/10 px-5 py-3 text-right ring-1 ring-white/15">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-brand-200">Policy number</p>
                    <p className="font-mono text-xl font-extrabold tracking-wider">{insurance.policyNumber}</p>
                  </div>
                )}
                <ButtonLink href={eticketUrl(b.reference)} variant="accent">
                  <Download className="h-4 w-4" /> Download policy
                </ButtonLink>
              </div>
            </section>
          )}
          {ticketed && rental && (
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] bg-brand-900 p-6 text-white shadow-[var(--shadow-float)]">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-10 w-10 shrink-0 text-emerald-300" aria-hidden />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">Rental confirmed</p>
                  <p className="text-xl font-extrabold">Your driver meets you at {rental.trip.pickup.name} on {fmtDate(rental.trip.pickupDate)} at {rental.trip.pickupTime}.</p>
                  <p className="text-sm text-brand-200">{b.ticketEmailSent ? `Voucher emailed to ${b.contact.email}` : 'Download your voucher and show it to the driver.'}</p>
                </div>
              </div>
              <div className="no-print flex flex-wrap items-center gap-2">
                {rental.confirmation && (
                  <div className="rounded-2xl bg-white/10 px-5 py-3 text-right ring-1 ring-white/15">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-brand-200">Confirmation</p>
                    <p className="font-mono text-xl font-extrabold tracking-wider">{rental.confirmation}</p>
                  </div>
                )}
                <ButtonLink href={eticketUrl(b.reference)} variant="accent">
                  <Download className="h-4 w-4" /> Download voucher
                </ButtonLink>
              </div>
            </section>
          )}
          {ticketed && !esim && !hotel && !tour && !insurance && !rental && (
            <section className="overflow-hidden rounded-[28px] bg-brand-900 text-white shadow-[var(--shadow-float)]">
              <div className="flex flex-wrap items-center justify-between gap-4 p-6">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="h-10 w-10 text-emerald-300" aria-hidden />
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">Ticket issued</p>
                    <p className="text-xl font-extrabold">You’re booked! Have a great {bus ? 'trip' : 'flight'}.</p>
                    <p className="text-sm text-brand-200">{b.ticketEmailSent ? `E-ticket emailed to ${b.contact.email}` : 'Download your e-ticket and keep it with you when you travel.'}</p>
                  </div>
                </div>
                {b.pnr && (
                  <div className="rounded-2xl bg-white/10 px-5 py-3 text-right ring-1 ring-white/15">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-brand-200">{bus ? 'Operator PNR' : 'Airline PNR'}</p>
                    <p className="font-mono text-3xl font-extrabold tracking-[0.2em]">{b.pnr}</p>
                    <CopyPnr pnr={b.pnr} />
                  </div>
                )}
              </div>
              <div className="relative border-t border-dashed border-white/25 bg-brand-950/40 p-6">
                <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-cloud" aria-hidden />
                <span className="absolute -right-3 -top-3 h-6 w-6 rounded-full bg-cloud" aria-hidden />
                <ul className="grid gap-2 text-sm sm:grid-cols-2">
                  {b.passengers.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 rounded-xl bg-white/5 px-3 py-2">
                      <span className="font-semibold uppercase">
                        {p.title} {p.firstName} {p.lastName}
                      </span>
                      <span className="font-mono text-xs text-brand-200">{[...new Set(p.tickets.map((t) => t.ticketNumber ?? 'Issued'))].join(' · ') || '—'}</span>
                    </li>
                  ))}
                </ul>
                <div className="no-print mt-5 flex flex-wrap gap-2">
                  <ButtonLink href={eticketUrl(b.reference)} variant="accent">
                    <Download className="h-4 w-4" /> Download e-ticket
                  </ButtonLink>
                  {!agency && b.capabilities.invoiceDownload && (
                    <ButtonLink href={invoiceUrl(b.reference)} className="bg-white/10 text-white ring-1 ring-white/20 hover:bg-white/20">
                      <FileText className="h-4 w-4" /> Airline invoice
                    </ButtonLink>
                  )}
                  <Button className="bg-white/10 text-white ring-1 ring-white/20 hover:bg-white/20" onClick={() => window.print()}>
                    <Printer className="h-4 w-4" /> Print
                  </Button>
                </div>
              </div>
            </section>
          )}

          {/* -------- itinerary & passengers (eSIM: the plan and its QR codes) -------- */}
          {esim && <EsimBookingPanel b={b} e={esim} />}
          {intl && <IntlBookingPanel b={b} f={intl} />}
          {hotel && <HotelBookingPanel b={b} h={hotel} />}
          {tour && <TourBookingPanel b={b} t={tour} />}
          {insurance && <InsuranceBookingPanel b={b} p={insurance} />}
          {rental && <RentalBookingPanel b={b} r={rental} />}
          {!agency && (tour || intl) && <InsuranceAddOn b={b} />}
          {!esim && !intl && !hotel && !tour && !insurance && !rental && (
          <Card as="section" className="p-5 sm:p-6">
            <h2 className="mb-4 flex items-center gap-2 font-bold text-ink">
              {bus ? <Bus className="h-5 w-5 text-brand-600" /> : <Plane className="h-5 w-5 text-brand-600" />} Itinerary
            </h2>
            {bus && <BusItinerary bus={bus} />}
            <div className="space-y-3">
              {b.segments.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-4 rounded-2xl bg-cloud p-4 ring-1 ring-line">
                  <AirlineMonogram code={s.flightNumber.split(' ')[0] || 'U4'} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="font-extrabold text-ink">
                      {s.origin} <span className="tabular">{s.departureTime ?? ''}</span> <span className="text-ink-faint">→</span> {s.destination} <span className="tabular">{s.arrivalTime ?? ''}</span>
                    </p>
                    <p className="text-sm text-ink-soft">
                      {fmtDate(s.departureDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · {s.airlineName} {s.flightNumber}
                      {s.fareClass ? ` · Class ${s.fareClass}` : ''}
                    </p>
                  </div>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-ink-soft ring-1 ring-line">{s.direction === 'OUTBOUND' ? 'Depart' : 'Return'}</span>
                </div>
              ))}
            </div>
            <h3 className="mb-2 mt-6 font-bold text-ink">Passengers</h3>
            <ul className="divide-y divide-line">
              {b.passengers.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <span className="flex items-center gap-2 font-semibold text-ink">
                    <UserRound className="h-4 w-4 text-ink-faint" /> {p.title} {p.firstName} {p.lastName}{' '}
                    <span className="font-normal text-ink-faint">· {bus ? busPaxNote(bus, p.id, p.gender) : p.paxType === 'ADULT' ? 'Adult' : 'Child'}</span>
                  </span>
                  <span className={cx('font-mono text-xs', p.tickets.length ? 'text-emerald-700' : 'text-ink-faint')}>{p.tickets.length ? [...new Set(p.tickets.map((t) => t.ticketNumber ?? 'Issued'))].join(', ') : 'Not ticketed yet'}</span>
                </li>
              ))}
            </ul>
          </Card>
          )}

          {/* -------- cancellation & refund progress (2.4) -------- */}
          <RefundTracker b={b} />

          {/* -------- cancel -------- */}
          {/* A delivered eSIM can't be cancelled. */}
          {!agency && ['PASSENGER_DETAILS_SUBMITTED', 'RESERVED', 'PAYMENT_FAILED', ...(esim ? [] : ['TICKETED'])].includes(b.status) && (
            <div className="no-print">
              {!cancelOpen ? (
                <button onClick={() => setCancelOpen(true)} className="inline-flex min-h-10 items-center text-sm font-semibold text-ink-soft underline hover:text-rhodo-600">
                  {b.status === 'TICKETED' ? (bus ? 'Cancel this ticket' : b.productType === 'HOTEL' ? 'Cancel this stay' : tour ? 'Cancel this tour' : insurance ? 'Cancel this policy' : rental ? 'Cancel this rental' : 'Request cancellation') : 'Cancel this booking'}
                </button>
              ) : (
                <Card className="p-5">
                  <p className="font-bold text-ink">{b.status !== 'TICKETED' ? 'Cancel booking?' : quote?.mode === 'INSTANT' ? (b.productType === 'HOTEL' ? 'Cancel this stay?' : tour ? 'Cancel this tour?' : insurance ? 'Cancel this policy?' : rental ? 'Cancel this rental?' : 'Cancel this ticket?') : 'Request cancellation'}</p>
                  <CancelQuoteText b={b} quote={quote} supplierName={supplierName} />
                  <label htmlFor="reason" className="mt-3 block text-sm font-medium text-ink-soft">
                    Reason (optional)
                  </label>
                  <textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className="mt-1 w-full rounded-xl border border-line-strong p-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100" rows={2} />
                  <div className="mt-3 flex gap-2">
                    <Button variant="danger" loading={busy === 'cancel'} disabled={b.status === 'TICKETED' && (!quote || quote.mode === 'NONE')} onClick={() => act('cancel', async () => { setB((await api.cancel(b.reference, reason)).booking); setCancelOpen(false); })}>
                      Confirm
                    </Button>
                    <Button variant="ghost" onClick={() => setCancelOpen(false)}>
                      Keep booking
                    </Button>
                  </div>
                </Card>
              )}
            </div>
          )}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <h2 className="mb-3 font-bold text-ink">
              {insurance || rental ? 'Price' : 'Fare'} breakdown <span className="text-sm font-normal text-ink-faint">· {rental ? 1 : hotel ? roomsCount(hotel) : esim ? esim.quantity : tour ? tour.travellers.length : insurance ? insurance.travellers.length : paxCount} {rental ? 'vehicle' : hotel ? 'room' : esim ? 'eSIM' : bus ? 'seat' : 'traveller'}{(rental ? 1 : hotel ? roomsCount(hotel) : esim ? esim.quantity : tour ? tour.travellers.length : insurance ? insurance.travellers.length : paxCount) > 1 ? 's' : ''}</span>
            </h2>
            <FareTable breakdown={b.fareBreakdown} total={b.totalAmount} product={b.productType} coupon={b.coupon} agencyBooking={!!agency} international={!!b.intlFlight} />
          </Card>
          {!agency && (
          <Card className="p-5">
            <h2 className="mb-3 font-bold text-ink">Payment details</h2>
            {b.payments.length === 0 ? (
              <p className="text-sm text-ink-faint">No payment yet.</p>
            ) : (
              <ul className="space-y-3 text-sm">
                {b.payments.map((p) => (
                  <li key={p.id} className="rounded-xl bg-cloud p-3 ring-1 ring-line">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-ink">{paymentMethodName(p.gateway)}</span>
                      <StatusPill status={p.status} />
                    </div>
                    <p className="mt-1 text-xs text-ink-faint">
                      {npr(p.amount)} · {new Date(p.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                    </p>
                    <p className="font-mono text-[11px] text-ink-faint">{p.reference}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          )}
          <Card className="space-y-1.5 p-5 text-sm text-ink-soft">
            <p className="mb-2 font-bold text-ink">Contact</p>
            <p className="flex items-center gap-2">
              <UserRound className="h-4 w-4 text-ink-faint" /> {b.contact.name}
            </p>
            <p className="flex items-center gap-2">
              <Phone className="h-4 w-4 text-ink-faint" /> {b.contact.phone}
            </p>
            <p className="flex items-center gap-2 break-all">
              <Mail className="h-4 w-4 shrink-0 text-ink-faint" /> {b.contact.email}
            </p>
          </Card>
          <BookingHelp b={b} />
        </aside>
      </div>
    </div>
  );
}

const roomsCount = (h: NonNullable<BookingSummary['hotel']>) => h.rooms.length;

/** eSIMs and hotels are paid straight after choosing; other products after the hold. */
const payStatuses = (b: BookingSummary) => (b.productType === 'ESIM' || b.productType === 'HOTEL' || b.productType === 'INSURANCE' || b.productType === 'RENTAL' ? ['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_FAILED', 'PAYMENT_PENDING'] : ['RESERVED', 'PAYMENT_FAILED', 'PAYMENT_PENDING']);

function busPaxNote(bus: NonNullable<BookingSummary['bus']>, passengerId: string, gender: string) {
  const seat = bus.seats.find((x) => x.passengerId === passengerId);
  return [seat ? `Seat ${seat.seatNumber}${seat.deck === 'UPPER' ? ' (upper)' : ''}` : null, seat?.age != null ? `${seat.age} yrs` : null, gender === 'FEMALE' ? 'F' : 'M'].filter(Boolean).join(' · ');
}

function BusItinerary({ bus }: { bus: NonNullable<BookingSummary['bus']> }) {
  return (
    <div className="rounded-2xl bg-cloud p-4 ring-1 ring-line">
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-brand-700 ring-1 ring-line">
          <Bus className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-extrabold text-ink">
            {bus.originName} <span className="tabular">{bus.departureTime}</span> <span className="text-ink-faint">→</span> {bus.destinationName} <span className="tabular">{bus.arrivalTime}</span>
            {bus.arrivalDate !== bus.departureDate && <sup className="ml-0.5 text-xs text-marigold-700">+1</sup>}
          </p>
          <p className="text-sm text-ink-soft">
            {fmtDate(bus.departureDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · {bus.operatorName} · {bus.busType}
          </p>
        </div>
        {bus.testInventory && <span className="rounded-full bg-marigold-50 px-2.5 py-0.5 text-xs font-bold text-marigold-700 ring-1 ring-marigold-200">Test ticket · not valid for travel</span>}
      </div>
      <dl className="mt-4 grid gap-3 border-t border-line pt-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-faint">
            <Navigation className="h-3.5 w-3.5" aria-hidden /> Boarding
          </dt>
          <dd className="mt-0.5 text-ink">
            <b className="tabular">{bus.boardingPoint.time}</b> {bus.boardingPoint.name}
            {bus.boardingPoint.landmark && <span className="block text-xs text-ink-faint">{bus.boardingPoint.landmark}</span>}
          </dd>
        </div>
        <div>
          <dt className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-faint">
            <MapPin className="h-3.5 w-3.5" aria-hidden /> Dropping
          </dt>
          <dd className="mt-0.5 text-ink">
            <b className="tabular">{bus.droppingPoint.time}</b> {bus.droppingPoint.name}
            {bus.droppingPoint.landmark && <span className="block text-xs text-ink-faint">{bus.droppingPoint.landmark}</span>}
          </dd>
        </div>
        <div>
          <dt className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-faint">
            <Armchair className="h-3.5 w-3.5" aria-hidden /> Seats
          </dt>
          <dd className="mt-0.5 font-semibold text-ink">{bus.seats.map((x) => `${x.seatNumber}${x.deck === 'UPPER' ? ' (U)' : ''}`).join(', ')}</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-ink-faint">Be at the boarding point 15 minutes early with a photo ID for each passenger.</p>
    </div>
  );
}

function CancelQuoteText({ b, quote, supplierName }: { b: BookingSummary; quote: CancellationQuote | null; supplierName: string | undefined }) {
  if (b.status !== 'TICKETED') return <p className="mt-1 text-sm text-ink-soft">Nothing has been charged. Your hold will be released.</p>;
  if (!quote) return <p className="mt-1 text-sm text-ink-faint">Checking the cancellation charges…</p>;
  if (quote.mode === 'NONE') return <p className="mt-1 text-sm font-medium text-rhodo-600">{quote.reason ?? 'This booking can no longer be cancelled online.'}</p>;
  if (quote.mode === 'REQUEST') {
    return (
      <p className="mt-1 text-sm text-ink-soft">
        {supplierName ?? 'The supplier'} doesn’t support instant online cancellation. We’ll process your request with them; the refund follows their rules.
      </p>
    );
  }
  return (
    <div className="mt-2 text-sm text-ink-soft">
      <p>{supplierName ?? 'The supplier'} cancels online right away. Your refund:</p>
      <dl className="mt-2 max-w-sm space-y-1 rounded-xl bg-cloud p-3 ring-1 ring-line">
        <div className="flex justify-between">
          <dt>Paid</dt>
          <dd className="tabular">{npr(b.totalAmount)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>{b.productType === 'HOTEL' ? 'Hotel charge' : b.productType === 'INSURANCE' ? 'Insurer charge' : b.productType === 'RENTAL' ? 'Rental company charge' : b.productType === 'BUS' || b.productType === 'TOUR' ? 'Operator charge' : 'Airline charge'}{quote.chargePercent != null ? ` (${quote.chargePercent}%)` : ''}</dt>
          <dd className="tabular">−{npr(quote.operatorCharge)}</dd>
        </div>
        {quote.serviceFee > 0 && (
          <div className="flex justify-between">
            <dt>YatraHyve service fee (not refunded)</dt>
            <dd className="tabular">−{npr(quote.serviceFee)}</dd>
          </div>
        )}
        <div className="flex justify-between border-t border-line pt-1 font-bold text-ink">
          <dt>Refund</dt>
          <dd className="tabular">{npr(quote.refundAmount)}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-ink-faint">Refunds go back to your original payment method, usually within 7 working days. This can’t be undone.</p>
    </div>
  );
}
