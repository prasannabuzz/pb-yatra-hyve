import { Approx } from './Market';
import { useState } from 'react';
import { Armchair, Check, ChevronDown, Luggage, Plane, ShieldCheck, ShieldX } from 'lucide-react';
import type { FareBreakdown, PricedOffer } from '@yatrahyve/shared';
import { AirlineMonogram, cx } from '@yatrahyve/ui';
import { fmtDuration, money } from '../lib/format';
import { Badge, Button } from './ui';

import { tt, tx } from '../lib/i18n';
/** Official airline logos, one file per airline code (for example `U4.svg`) in `src/assets/airlines`. */
const LOGOS = import.meta.glob<string>('../assets/airlines/*.{svg,png,webp,jpg}', { eager: true, query: '?url', import: 'default' });
const logoFor = (code: string) => Object.entries(LOGOS).find(([path]) => path.split('/').pop()?.split('.')[0] === code)?.[1];

/** The airline's logo, or its code when no logo file has been added. */
export function AirlineMark({ code }: { code: string }) {
  const logo = logoFor(code);
  // The airline's name is written beside the mark, so the image adds nothing for screen readers.
  return logo ? <img src={logo} alt="" className="h-11 w-11 shrink-0 rounded-xl object-contain" /> : <AirlineMonogram code={code} />;
}

/** Base fare vs taxes & charges for a whole offer. */
export function fareSplit(breakdown: FareBreakdown[], total: number) {
  const base = breakdown.reduce((s, b) => s + b.fareCharge * b.count, 0);
  return { base, taxes: Math.round((total - base) * 100) / 100 };
}

/** `total` is what is paid; a coupon (4.2) is shown as its own line, taken off the booking as a whole. */
export function FareTable({ breakdown, total, product = 'FLIGHT', coupon, agencyBooking = false, international = false, currency = 'NPR' }: { breakdown: FareBreakdown[]; total: number; product?: string; coupon?: { code: string; discount: number } | null; agencyBooking?: boolean; international?: boolean; currency?: string }) {
  const fmt = (n: number) => money(n, currency);
  const bus = product === 'BUS';
  // Hotels (6.4) are priced per room, like bus seats.
  const hotel = product === 'HOTEL';
  // Tours (6.5) are priced per place: adults, children and a private guide, grouped by price like bus seats.
  const tour = product === 'TOUR';
  // Insurance (6.6) is priced per traveller, grouped by premium.
  const insurance = product === 'INSURANCE';
  // Rentals (6.7) are priced per vehicle with its driver.
  const rental = product === 'RENTAL';
  const unit = bus ? 'seat' : hotel ? 'room' : tour ? 'place' : insurance ? 'traveller' : rental ? 'vehicle' : null;
  // Markup is shown with our service fee: to the traveller both are simply YatraHyve's fee.
  // Bookings made before pricing rules (1.4) have no markup/discount fields, hence `?? 0`.
  const rows: [string, (b: FareBreakdown) => number, 'minus' | 'plus'][] = [
    [bus ? 'Seat fare' : hotel ? 'Room rate' : tour ? 'Tour price' : insurance ? 'Premium' : rental ? 'Vehicle and driver' : 'Base fare', (b) => b.fareCharge, 'plus'],
    ['Fuel surcharge', (b) => b.surcharge, 'plus'],
    [bus || tour ? 'Operator discount' : hotel ? 'Hotel discount' : insurance ? 'Insurer discount' : rental ? 'Rental company discount' : 'Airline discount', (b) => b.commission, 'minus'],
    ['VAT (13%)', (b) => b.vat, 'plus'],
    ['GST', (b) => b.gst, 'plus'],
    [international ? 'Taxes and airport charges' : 'Passenger service charge', (b) => b.psc, 'plus'],
    // An agency booking (5.4): the agency's charges are in the fee too, so it isn't only YatraHyve's.
    [agencyBooking ? 'Service charges' : 'YatraHyve service fee', (b) => Math.round(((b.markup ?? 0) + b.serviceFee) * 100) / 100, 'plus'],
    ['YatraHyve discount', (b) => b.discount ?? 0, 'minus'],
  ];
  return (
    <div className="space-y-4 text-sm">
      {breakdown.map((b, i) => (
        <div key={unit ? i : b.paxType}>
          <p className="mb-1.5 flex items-center justify-between font-bold text-ink">
            <span>
              {unit ? (unit === 'seat' ? tt('Seat') : unit === 'room' ? tt('Room') : unit === 'traveller' ? tt('Traveller') : unit === 'vehicle' ? tt('Vehicle') : tt('Place')) : b.paxType === 'ADULT' ? tt('Adult') : tt('Child')} × {b.count}
            </span>
            <span className="text-xs font-semibold text-ink-faint">{unit ? tt('per {0}', unit) : tt('per traveller')}</span>
          </p>
          <dl className="space-y-1 text-ink-soft">
            {rows
              .filter(([, get]) => Number(get(b)) !== 0)
              .map(([label, get, sign]) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt>{label}</dt>
                  <dd className={cx('tabular', sign === 'minus' && 'text-emerald-700')}>{sign === 'minus' ? tt('−{0}', fmt(get(b))) : fmt(get(b))}</dd>
                </div>
              ))}
            <div className="flex justify-between gap-4 border-t border-dashed border-line pt-1 font-semibold text-ink">
              <dt>{tx('Subtotal × {0}', b.count)}</dt>
              <dd className="tabular">{fmt(b.totalPerPax * b.count)}</dd>
            </div>
          </dl>
        </div>
      ))}
      {coupon && coupon.discount > 0 && (
        <div className="flex justify-between gap-4 border-t border-line pt-3 text-ink-soft">
          <span>
            {tx('Coupon {0}', <code className="font-mono font-bold text-ink">{coupon.code}</code>)}
          </span>
          <span className="tabular font-semibold text-emerald-700">−{fmt(coupon.discount)}</span>
        </div>
      )}
      <div className="flex items-baseline justify-between border-t border-line pt-3 text-ink">
        <span className="font-bold">{tt('Total payable')}</span>
        <span className="text-right"><span className="text-xl font-extrabold tabular text-brand-800">{fmt(total)}</span>{currency === 'NPR' && <Approx npr={total} />}</span>
      </div>
    </div>
  );
}

export function FlightCard({ offer, selected, onSelect, paxCount }: { offer: PricedOffer; selected: boolean; onSelect: () => void; paxCount: number }) {
  const [open, setOpen] = useState(false);
  const duration = fmtDuration(offer.durationMinutes);
  const fewSeats = offer.seatsAvailable !== null && offer.seatsAvailable <= 5;
  const adult = offer.breakdown.find((b) => b.paxType === 'ADULT');
  const { base, taxes } = fareSplit(offer.breakdown, offer.totalAmount);
  const fmt = (n: number) => money(n, offer.currency);

  return (
    <article className={cx('overflow-hidden rounded-[var(--radius-card)] border bg-white transition-all', selected ? 'border-brand-500 shadow-[var(--shadow-lift)] ring-2 ring-brand-500/30' : 'border-line hover:border-brand-200 hover:shadow-[var(--shadow-lift)]')}>
      <div className="grid gap-4 p-4 sm:grid-cols-[1fr_auto] sm:gap-6 sm:p-5">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <AirlineMark code={offer.airlineCode} />
            <div className="mr-auto min-w-0">
              <p className="font-bold text-ink">{offer.airlineName}</p>
              <p className="truncate text-xs text-ink-faint">
                {offer.flightNumber}
                {offer.aircraft ? tt(' · {0}', offer.aircraft) : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {offer.fareType && <Badge tone="info">{offer.fareType}{offer.fareClass ? tt(' · {0}', offer.fareClass) : ''}</Badge>}
              {offer.refundable === true && (
                <Badge tone="success">
                  <ShieldCheck className="h-3 w-3" /> {tt('Refundable')}
                </Badge>
              )}
              {offer.refundable === false && (
                <Badge tone="neutral">
                  <ShieldX className="h-3 w-3" /> {tt('Non-refundable')}
                </Badge>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3 sm:gap-5">
            <div>
              <p className="text-[26px] font-extrabold leading-none tabular text-ink sm:text-3xl">{offer.departureTime ?? '—'}</p>
              <p className="mt-1 text-sm font-bold text-ink-soft">{offer.origin}</p>
            </div>
            <div className="flex min-w-16 flex-1 flex-col items-center">
              <span className="text-xs font-semibold text-ink-soft">{duration ?? '—'}</span>
              <div className="relative my-1.5 flex w-full items-center">
                <span className="h-2 w-2 rounded-full border-2 border-brand-500 bg-white" />
                <span className="h-px flex-1 bg-gradient-to-r from-brand-300 via-line-strong to-brand-300" />
                <Plane className="mx-1 h-4 w-4 rotate-45 text-brand-600" aria-hidden />
                <span className="h-px flex-1 bg-gradient-to-r from-brand-300 via-line-strong to-brand-300" />
                <span className="h-2 w-2 rounded-full bg-brand-500" />
              </div>
              <span className="text-xs text-emerald-700">{tt('Non-stop')}</span>
            </div>
            <div className="text-right">
              <p className="text-[26px] font-extrabold leading-none tabular text-ink sm:text-3xl">{offer.arrivalTime ?? '—'}</p>
              <p className="mt-1 text-sm font-bold text-ink-soft">{offer.destination}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-faint">
            {offer.baggage && (
              <span className="flex items-center gap-1">
                <Luggage className="h-3.5 w-3.5" /> {tx('{0} checked', offer.baggage)}
              </span>
            )}
            {offer.seatsAvailable !== null && (
              <span className={cx('flex items-center gap-1', fewSeats && 'font-bold text-rhodo-600')}>
                <Armchair className="h-3.5 w-3.5" /> {fewSeats ? tt('Only {0} seats left', offer.seatsAvailable) : tt('{0} seats available', offer.seatsAvailable)}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-line pt-4 sm:min-w-48 sm:flex-col sm:items-end sm:justify-center sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
          <div className="sm:text-right">
            {adult && paxCount > 1 && <p className="text-xs text-ink-faint">{tx('{0} / adult', fmt(adult.totalPerPax))}</p>}
            <p className="text-2xl font-extrabold tabular text-brand-800">{fmt(offer.totalAmount)}</p>{offer.currency === 'NPR' && <Approx npr={offer.totalAmount} />}
            <p className="text-[11px] text-ink-faint">
              {tx('{0}incl. {1} taxes', paxCount > 1 ? tt('Total for {0} · ', paxCount) : '', fmt(taxes))}
            </p>
          </div>
          <Button onClick={onSelect} variant={selected ? 'primary' : 'accent'} aria-pressed={selected} className="min-w-28">
            {selected ? (
              <>
                <Check className="h-4 w-4" /> {tt('Selected')}
              </>
            ) : (
              tt('Select')
            )}
          </Button>
        </div>
      </div>

      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between border-t border-line bg-cloud px-5 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50/50">
        <span>
          {tx('Fare details {0}', <span className="font-normal text-ink-faint">{tx('· Base {0} + taxes & charges {1}', fmt(base), fmt(taxes))}</span>)}
        </span>
        <ChevronDown className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="grid animate-fade-in gap-6 border-t border-line p-5 sm:grid-cols-2">
          <FareTable breakdown={offer.breakdown} total={offer.totalAmount} currency={offer.currency} />
          <div className="text-sm text-ink-soft">
            <p className="mb-2 font-bold text-ink">{tt('Fare rules')}</p>
            <ul className="space-y-2">
              {offer.conditions.map((c) => (
                <li key={c} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" /> {c}
                </li>
              ))}
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" /> {tt('Fare re-confirmed with the airline before your seat is held.')}
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" /> {tt('Cancellations handled by YatraHyve support under airline fare rules.')}
              </li>
            </ul>
          </div>
        </div>
      )}
    </article>
  );
}
