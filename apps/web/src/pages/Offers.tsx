import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bus, Check, Copy, Loader2, Plane, TicketPercent } from 'lucide-react';
import { COUPON_AUDIENCE_LABELS, couponOfferText, type PublicOffer } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { cms, staticSeo, useCms, useSeo } from '../lib/cms';
import { setPendingPromo } from '../lib/promo';

import { dateLocale, tt } from '../lib/i18n';
const until = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });

/** The conditions a customer needs before typing the code, in plain words. */
function conditions(o: PublicOffer): string[] {
  const out: string[] = [];
  if (o.products?.length === 1) out.push(o.products[0] === 'BUS' ? 'Bus tickets only' : 'Flights only');
  if (o.origin || o.destination) out.push(`${o.origin ?? 'Anywhere'} → ${o.destination ?? 'anywhere'} only`);
  if (o.audience !== 'EVERYONE') out.push(COUPON_AUDIENCE_LABELS[o.audience]);
  if (o.maxUsesPerCustomer === 1) out.push('Once per customer');
  else if (o.maxUsesPerCustomer) out.push(`Up to ${o.maxUsesPerCustomer} bookings per customer`);
  if (o.validTo) out.push(`Book by ${until(o.validTo)}`);
  return out;
}

function OfferCard({ o }: { o: PublicOffer }) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const flights = !o.products || o.products.includes('FLIGHT');
  const buses = !o.products || o.products.includes('BUS');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(o.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the code is on screen to copy by hand */
    }
  };
  const use = (to: string) => {
    setPendingPromo(o.code);
    navigate(to);
  };
  return (
    <article className="flex flex-col rounded-3xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-brand-600">
        <TicketPercent className="h-4 w-4" aria-hidden /> {couponOfferText(o)}
      </p>
      <h2 className="mt-2 text-xl font-extrabold text-ink">{o.name}</h2>
      {o.description && <p className="mt-1.5 text-sm text-ink-soft">{o.description}</p>}
      {conditions(o).length > 0 && (
        <ul className="mt-3 space-y-0.5 text-xs text-ink-faint">
          {conditions(o).map((c) => (
            <li key={c}>• {c}</li>
          ))}
        </ul>
      )}
      <div className="mt-auto pt-5">
        <div className="flex items-center justify-between gap-2 rounded-2xl border-2 border-dashed border-brand-200 bg-brand-50 px-4 py-2.5">
          <code className="font-mono text-lg font-extrabold tracking-wider text-brand-800">{o.code}</code>
          <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-brand-700 hover:bg-brand-100" aria-label={tt('Copy code {0}', o.code)}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? tt('Copied') : tt('Copy')}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {flights && (
            <button type="button" onClick={() => use('/')} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 py-2 text-sm font-bold text-white hover:bg-brand-800">
              <Plane className="h-4 w-4" aria-hidden /> {tt('Use on flights')}
            </button>
          )}
          {buses && (
            <button type="button" onClick={() => use('/bus')} className={cx('inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold', flights ? 'bg-white text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50' : 'bg-brand-700 text-white hover:bg-brand-800')}>
              <Bus className="h-4 w-4" aria-hidden /> {tt('Use on buses')}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

/** /offers (4.2): live coupons marketing chose to list. The code is applied at checkout. */
export function OffersPage() {
  const { data, loading, error } = useCms(() => cms.offers(), []);
  useSeo(staticSeo('/offers'));
  const offers = data?.offers ?? [];
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-600">{tt('Offers')}</p>
      <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">{tt('Promo codes')}</h1>
      <p className="mt-2 max-w-2xl text-ink-soft">{tt('Enter a code at checkout to see what it takes off your trip before you book. One code per booking. Codes come off our service charges, so the airline’s or operator’s fare is never reduced.')}</p>
      {loading ? (
        <div className="flex justify-center py-24">
          <Loader2 className="h-7 w-7 animate-spin text-brand-600" aria-label={tt('Loading')} />
        </div>
      ) : error ? (
        <p className="mt-10 text-ink-soft">{tt('We couldn’t load offers right now. Please try again shortly.')}</p>
      ) : offers.length === 0 ? (
        <div className="mt-10 rounded-3xl bg-cloud p-8 text-center ring-1 ring-line">
          <p className="font-bold text-ink">{tt('No offers right now.')}</p>
          <p className="mt-1 text-sm text-ink-soft">{tt('Check back soon, or follow us for new codes.')}</p>
          <Link to="/" className="mt-4 inline-block text-sm font-bold text-brand-700 underline">
            {tt('Search flights')}
          </Link>
        </div>
      ) : (
        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {offers.map((o) => (
            <OfferCard key={o.code} o={o} />
          ))}
        </div>
      )}
    </div>
  );
}
