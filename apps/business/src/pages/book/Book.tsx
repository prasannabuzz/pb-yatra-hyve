/** "New booking": pick a product, then its booking flow. Products not built, switched off or without a supplier show why (6.1). */
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BedDouble, Bus, Car, Globe2, Mountain, Plane, ShieldCheck, Smartphone, type LucideIcon } from 'lucide-react';
import type { B2bProductCode, B2bProductView } from '@yatrahyve/shared';
import { get, message } from '../../api';
import { ErrorNote, Loading, Note, cx } from '../../ui';
import { BusBooking } from './BusBooking';
import { EsimBooking } from './EsimBooking';
import { FlightBooking } from './FlightBooking';
import { IntlFlightBooking } from './IntlFlightBooking';
import { HotelBooking } from './HotelBooking';
import { TourBooking } from './TourBooking';
import { InsuranceBooking } from './InsuranceBooking';
import { RentalBooking } from './RentalBooking';

import { tt } from '../../i18n';
import { useBusiness } from '../../context';
const SLUG: Record<B2bProductCode, string> = {
  FLIGHT_DOMESTIC: 'flights',
  BUS: 'bus',
  FLIGHT_INTERNATIONAL: 'international',
  ESIM: 'esim',
  HOTEL: 'hotels',
  TOUR: 'tours',
  INSURANCE: 'insurance',
  RENTAL: 'rentals',
};
const ICON: Record<B2bProductCode, LucideIcon> = {
  FLIGHT_DOMESTIC: Plane,
  BUS: Bus,
  FLIGHT_INTERNATIONAL: Globe2,
  ESIM: Smartphone,
  HOTEL: BedDouble,
  TOUR: Mountain,
  INSURANCE: ShieldCheck,
  RENTAL: Car,
};

export function BookPage() {
  const { product = 'flights' } = useParams();
  const company = useBusiness().user.agency.accountType === 'CORPORATE';
  const [products, setProducts] = useState<B2bProductView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<{ products: B2bProductView[] }>('/catalog')
      .then((r) => setProducts(r.products))
      .catch((e) => setErr(message(e)));
  }, []);
  const current = products?.find((p) => SLUG[p.code] === product);
  // On a phone the tabs scroll sideways: keep the chosen one in view.
  const active = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, and React must get nothing back.
    active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [product, products]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{tt('New booking')}</h1>
        <p className="mt-1 text-sm text-ink-soft">{company ? tt('Book travel for your employees. Each booking is checked against their travel policy.') : tt('Book for your customer at your agency’s price. You see your commission on every fare.')}</p>
      </div>
      <ErrorNote msg={err} />
      {!products ? (
        <Loading rows={2} />
      ) : (
        <>
          <nav aria-label={tt('Products')} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <ul className="flex min-w-max gap-2">
              {products.map((p) => {
                const Icon = ICON[p.code];
                const on = SLUG[p.code] === product;
                return (
                  <li key={p.code}>
                    <Link
                      ref={on ? active : undefined}
                      to={`/book/${SLUG[p.code]}`}
                      aria-current={on ? 'page' : undefined}
                      className={cx(
                        'flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition',
                        on ? 'border-brand-700 bg-brand-700 text-white' : p.available ? 'border-line bg-white text-ink hover:border-brand-300' : 'border-dashed border-line bg-white text-ink-faint',
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden /> {p.label}
                      {!p.available && (
                        <span className={cx('rounded px-1.5 py-0.5 text-[10px] font-bold uppercase', on ? 'bg-white/20' : 'bg-mist')}>{p.reasonCode === 'NOT_BUILT' ? tt('Soon') : tt('Unavailable')}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          {!current ? (
            <Note tone="warning">{tt('That product doesn’t exist. Choose one above.')}</Note>
          ) : !current.available ? (
            <Note tone="info" title={tt('{0}: {1}', current.label, current.reasonCode === 'NOT_BUILT' ? 'not yet available' : 'unavailable')}>
              {current.reason} {current.reasonCode === 'NOT_BUILT' ? tt('We’ll let you know when you can book {0} here.', current.label.toLowerCase()) : tt('Please try again later, or contact YatraHyve.')}
            </Note>
          ) : current.code === 'BUS' ? (
            <BusBooking key="bus" />
          ) : current.code === 'ESIM' ? (
            <EsimBooking key="esim" />
          ) : current.code === 'HOTEL' ? (
            <HotelBooking key="hotels" />
          ) : current.code === 'TOUR' ? (
            <TourBooking key="tours" />
          ) : current.code === 'INSURANCE' ? (
            <InsuranceBooking key="insurance" />
          ) : current.code === 'RENTAL' ? (
            <RentalBooking key="rentals" />
          ) : current.code === 'FLIGHT_INTERNATIONAL' ? (
            <IntlFlightBooking key="international" />
          ) : (
            <FlightBooking key="flights" />
          )}
        </>
      )}
    </div>
  );
}
