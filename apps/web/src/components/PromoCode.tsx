import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { TicketPercent, X } from 'lucide-react';
import type { CouponCheck } from '@yatrahyve/shared';
import { api, ApiError } from '../lib/api';
import { npr } from '../lib/format';
import { pendingPromo, setPendingPromo } from '../lib/promo';
import { storefront } from '../lib/storefront';
import { Button, Input, cx } from './ui';

import { tt, tx } from '../lib/i18n';
type Trip = { flight: { outboundOfferId: string; inboundOfferId?: string | null } } | { bus: { tripId: string; seatNumbers: string[] } } | { esim: { packageId: string; quantity: number } } | { intl: { offerId: string } } | { hotel: { offerId: string } } | { tour: { departureId: string; adults: number; children: number; guide: boolean } } | { insurance: { offerId: string; options: string[] } } | { rental: { offerId: string } };

/**
 * Promo code at checkout (4.2). Applying checks the code against this trip and shows the new total; nothing is
 * held until the booking is made, which checks the code again.
 */
type BoxProps = { trip: Trip; email: string; applied: CouponCheck | null; onChange: (c: CouponCheck | null) => void; className?: string };

/** 7.6: YatraHyve's promo codes aren't offered on an agency's storefront (the agency prices its own sales). */
export function PromoCodeBox(props: BoxProps) {
  return storefront() ? null : <PromoCodeField {...props} />;
}

function PromoCodeField({ trip, email, applied, onChange, className }: BoxProps) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tried = useRef(false);

  const apply = async (raw: string) => {
    const c = raw.trim();
    if (!c) return;
    setBusy(true);
    setError(null);
    try {
      const validEmail = /^\S+@\S+\.\S+$/.test(email.trim()) ? email.trim() : undefined;
      const r = await api.checkCoupon({ code: c, ...(validEmail ? { email: validEmail } : {}), ...trip });
      onChange(r.coupon);
      setOpen(false);
      setCode('');
    } catch (e) {
      setError(e instanceof ApiError ? (e.status === 429 ? tt('Too many tries. Wait a few minutes and try again.') : e.message) : tt('We couldn’t check this code. Try again.'));
      setOpen(true);
      setCode(c);
    } finally {
      setBusy(false);
    }
  };

  // A code picked on the Offers page is tried once, automatically.
  useEffect(() => {
    if (tried.current || applied) return;
    tried.current = true;
    const pending = pendingPromo();
    if (pending) {
      setPendingPromo(null);
      void apply(pending);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    void apply(code);
  };

  if (applied)
    return (
      <div className={cx('flex items-center justify-between gap-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm ring-1 ring-emerald-200', className)}>
        <span className="flex min-w-0 items-center gap-2 text-emerald-800">
          <TicketPercent className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            {tx('{0} applied · {1}{2}', <code className="font-mono font-bold">{applied.code}</code>, <b>−{npr(applied.discount)}</b>, <span className="block truncate text-xs text-emerald-700">{applied.name}</span>)}
          </span>
        </span>
        <button type="button" onClick={() => onChange(null)} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100" aria-label={tt('Remove code {0}', applied.code)}>
          <X className="h-3.5 w-3.5" /> {tt('Remove')}
        </button>
      </div>
    );

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className={cx('inline-flex items-center gap-2 text-sm font-bold text-brand-700 hover:underline', className)}>
        <TicketPercent className="h-4 w-4" aria-hidden /> {tt('Have a promo code?')}
      </button>
    );

  return (
    <div className={className}>
      {/* Not a <form>: the checkout page is already one. */}
      <div className="flex gap-2" onKeyDown={(e) => e.key === 'Enter' && submit(e as unknown as FormEvent)}>
        <label htmlFor="promo-code" className="sr-only">
          {tt('Promo code')}
        </label>
        <Input id="promo-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder={tt('Promo code')} autoComplete="off" autoFocus className="font-mono uppercase" invalid={!!error} aria-describedby={error ? 'promo-error' : undefined} />
        <Button type="button" variant="secondary" loading={busy} onClick={() => apply(code)} disabled={!code.trim()}>
          {tt('Apply')}
        </Button>
      </div>
      {error && (
        <p id="promo-error" role="alert" className="mt-1.5 text-sm font-medium text-rhodo-600">
          {error}
        </p>
      )}
      <Link to="/offers" className="mt-1.5 inline-block text-xs font-semibold text-brand-700 hover:underline">
        {tt('See current offers')}
      </Link>
    </div>
  );
}
