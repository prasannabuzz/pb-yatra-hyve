import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BedDouble, Car, Mountain, ShieldCheck, Bus, ChevronRight, Smartphone, Download, FileSearch, Mail, Plane, Search, Ticket, Wallet, XCircle } from 'lucide-react';
import type { BookingSummary } from '@yatrahyve/shared';
import { StatusPill } from '@yatrahyve/ui';
import { Alert, Button, Card, EmptyState, Field, Input, Skeleton } from '../components/ui';
import { useApp } from '../lib/app-context';
import { api, ApiError } from '../lib/api';
import { fmtDate, npr } from '../lib/format';
import { isDemo } from '../lib/mode';

import { tt, tx } from '../lib/i18n';
export function BookingRow({ b }: { b: BookingSummary }) {
  const s = b.segments[0];
  const bus = b.bus;
  const date = bus?.departureDate ?? b.hotel?.checkIn ?? b.tour?.departureDate ?? b.insurance?.startDate ?? b.rental?.trip.pickupDate ?? s?.departureDate;
  return (
    <Link to={`/booking/${b.reference}`} className="group flex items-center gap-4 rounded-2xl border border-line bg-white p-4 transition-all hover:border-brand-300 hover:shadow-[var(--shadow-lift)]">
      <span className="hidden h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl bg-brand-50 text-brand-800 sm:flex">
        {date ? (
          <>
            <span className="text-[10px] font-bold uppercase">{fmtDate(date, { month: 'short' })}</span>
            <span className="text-lg font-extrabold leading-none">{fmtDate(date, { day: 'numeric' })}</span>
          </>
        ) : b.productType === 'ESIM' ? (
          <Smartphone className="h-5 w-5" />
        ) : b.productType === 'BUS' ? (
          <Bus className="h-5 w-5" />
        ) : (
          <Plane className="h-5 w-5" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-extrabold text-ink">
          {bus ? (
            <>
              <Bus className="mr-1.5 inline h-4 w-4 align-[-2px] text-brand-600" aria-label={tt('Bus')} />
              {bus.originName} → {bus.destinationName}
            </>
          ) : b.esim ? (
            <>
              <Smartphone className="mr-1.5 inline h-4 w-4 align-[-2px] text-brand-600" aria-label="eSIM" />
              {tx('eSIM · {0}', b.esim.destinationName)}
            </>
          ) : b.hotel ? (
            <>
              <BedDouble className="mr-1.5 inline h-4 w-4 align-[-2px] text-brand-600" aria-label={tt('Hotel')} />
              {b.hotel.hotelName}, {b.hotel.city}
            </>
          ) : b.tour ? (
            <>
              <Mountain className="mr-1.5 inline h-4 w-4 align-[-2px] text-brand-600" aria-label={tt('Tour')} />
              {b.tour.title}
            </>
          ) : b.insurance ? (
            <>
              <ShieldCheck className="mr-1.5 inline h-4 w-4 align-[-2px] text-brand-600" aria-label={tt('Travel insurance')} />
              {tx('{0} insurance · {1}', b.insurance.planName, b.insurance.zoneLabel)}
            </>
          ) : b.rental ? (
            <>
              <Car className="mr-1.5 inline h-4 w-4 align-[-2px] text-brand-600" aria-label={tt('Car with driver')} />
              {b.rental.trip.pickup.name} → {b.rental.trip.dropoff.name}
            </>
          ) : b.intlFlight ? (
            tt('{0} → {1}', b.intlFlight.slices[0].origin, b.intlFlight.slices[0].destination)
          ) : s ? (
            tt('{0} → {1}', s.origin, s.destination)
          ) : (
            b.reference
          )}
          {(b.intlFlight ? b.intlFlight.slices.length > 1 : b.segments.length > 1) && <span className="ml-1 text-xs font-semibold text-ink-faint">{tt('· return')}</span>}
        </p>
        <p className="truncate text-sm text-ink-soft">
          {bus ? tt('{0} · {1} · ', bus.operatorName, bus.departureTime) : b.esim ? tt('{0} × {1}, {2} days · ', b.esim.quantity, b.esim.dataLabel, b.esim.validityDays) : b.hotel ? tt('{0} – {1} · ', fmtDate(b.hotel.checkIn), fmtDate(b.hotel.checkOut)) : b.tour ? tt('{0} · {1} · ', b.tour.destination, b.tour.startTime) : b.insurance ? tt('{0} – {1} · ', fmtDate(b.insurance.startDate), fmtDate(b.insurance.endDate)) : b.rental ? tt('{0} with driver · {1} · ', b.rental.categoryLabel, b.rental.trip.pickupTime) : s && tt('{0} · {1} · ', s.flightNumber, s.departureTime ?? '')}
          {b.reference}
          {b.pnr ? tt(' · PNR {0}', b.pnr) : ''} · {npr(b.totalAmount)}
        </p>
      </div>
      <StatusPill status={b.status} label={b.statusLabel} className="hidden sm:inline-flex" />
      <ChevronRight className="h-5 w-5 text-ink-faint transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

export function ManagePage() {
  const navigate = useNavigate();
  const { user } = useApp();
  const [reference, setReference] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<BookingSummary[] | null>(null);

  useEffect(() => {
    api
      .recent()
      .then((r) => setRecent(r.bookings))
      .catch(() => setRecent([]));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const q = reference.trim().toUpperCase();
    const isRef = /^(EY|YH)[A-Z0-9]{6}$/.test(q);
    const isPnr = /^[A-Z0-9]{5,8}$/.test(q) && !isRef;
    if (!isRef && !isPnr) return setError(tt('Enter your YatraHyve reference (e.g. YH7K2M9Q) or airline PNR.'));
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError(tt('Enter the email address used for the booking.'));
    setBusy(true);
    try {
      const r = await api.lookup(q, email.trim());
      navigate(`/booking/${r.booking.reference}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tt('Lookup failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <section className="bg-brand-900">
        <div className="mx-auto max-w-5xl px-4 pb-24 pt-12 text-center sm:px-6">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-marigold-300">{tt('Manage booking')}</p>
          <h1 className="mt-2 text-3xl font-extrabold text-white sm:text-4xl">{tt('Find your trip')}</h1>
          <p className="mx-auto mt-2 max-w-lg text-brand-200">{tt('View trip and passenger details, check booking and payment status, download your e-ticket or cancel.')}</p>
        </div>
      </section>
      <div className="mx-auto -mt-16 max-w-3xl px-4 sm:px-6">
        <Card className="p-5 shadow-[var(--shadow-float)] sm:p-6">
          <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label={tt('Booking reference or PNR')} htmlFor="ref">
              <Input id="ref" placeholder={tt('YH7K2M9Q or K7Q2XP')} value={reference} onChange={(e) => setReference(e.target.value)} autoCapitalize="characters" className="font-mono uppercase tracking-wider" />
            </Field>
            <Field label={tt('Contact email')} htmlFor="em">
              <Input id="em" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Button type="submit" size="lg" className="h-12" loading={busy}>
              <Search className="h-4 w-4" /> {tt('Find booking')}
            </Button>
          </form>
          {error && <Alert tone="error" className="mt-4">{error}</Alert>}
          {isDemo() && <p className="mt-3 text-xs text-ink-faint">{tx('Demo: try {0} or PNR {1} with {2}.', <b className="font-mono">{tt('YHDEMO01')}</b>, <b className="font-mono">{tt('K7Q2XP')}</b>, <b>{tt('demo@yatrahyve.test')}</b>)}</p>}
        </Card>

        <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { Icon: Ticket, t: 'Booking status' },
            { Icon: Download, t: 'Download e-ticket' },
            { Icon: Wallet, t: 'Payment details' },
            { Icon: XCircle, t: 'Request cancellation' },
          ].map(({ Icon, t }) => (
            <div key={t} className="flex flex-col items-center gap-2 rounded-2xl bg-white p-4 text-center ring-1 ring-line">
              <Icon className="h-5 w-5 text-brand-600" />
              <span className="text-xs font-semibold text-ink-soft">{t}</span>
            </div>
          ))}
        </div>

        <div className="mb-3 mt-10 flex items-center justify-between">
          <h2 className="font-bold text-ink">{tt('Bookings on this device')}</h2>
          {user && (
            <Link to="/account" className="text-sm font-bold text-brand-700">
              {tt('All my trips →')}
            </Link>
          )}
        </div>
        {recent === null ? (
          <div className="space-y-3">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        ) : recent.length === 0 ? (
          <EmptyState icon={<FileSearch className="h-6 w-6" />} title={tt('No bookings on this device yet')}>
            {user ? (
              <Link to="/account" className="font-semibold text-brand-700">
                {tt('See your account trips')}
              </Link>
            ) : (
              <>
                {tx('{0} to see bookings from any device.', <Link to="/login" className="font-semibold text-brand-700">
                  {tt('Log in')}
                </Link>)}
              </>
            )}
          </EmptyState>
        ) : (
          <div className="space-y-3">
            {recent.map((b) => (
              <BookingRow key={b.reference} b={b} />
            ))}
          </div>
        )}
        <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-ink-faint">
          <Mail className="h-3.5 w-3.5" /> {tt('Can’t find your reference? It’s in the confirmation email sent after booking.')}
        </p>
      </div>
    </div>
  );
}
