import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, Loader2, MessageSquare, XCircle } from 'lucide-react';
import type { BookingSummary, SupportTicketListItem } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api } from '../lib/api';
import { npr } from '../lib/format';
import { Card } from './ui';
import { SupportStatusPill } from '../pages/Support';

import { dateLocale, tt } from '../lib/i18n';
type State = 'done' | 'active' | 'pending' | 'failed';
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : null);

/**
 * Where a cancellation and its refund have got to (2.4), built only from what the booking records:
 * request → decision → refund approved → refund paid. Shown once a cancellation or refund exists.
 */
export function RefundTracker({ b }: { b: BookingSummary }) {
  const c = b.cancellation;
  const r = b.refund;
  if (!c && !r) return null;
  const supplier = b.productType === 'BUS' || b.productType === 'TOUR' ? 'operator' : b.productType === 'ESIM' ? 'eSIM supplier' : b.productType === 'HOTEL' ? 'hotel' : b.productType === 'INSURANCE' ? 'insurer' : b.productType === 'RENTAL' ? 'rental company' : 'airline';
  const steps: { title: string; state: State; detail: string }[] = [];

  if (c) {
    steps.push({ title: tt('Cancellation requested'), state: 'done', detail: day(c.createdAt) ?? '' });
    steps.push(
      c.status === 'APPROVED'
        ? { title: tt('Booking cancelled'), state: 'done', detail: [`Cancelled with the ${supplier}`, day(c.resolvedAt)].filter(Boolean).join(' · ') }
        : c.status === 'REJECTED'
          ? { title: tt('Cancellation not approved'), state: 'failed', detail: tt('The {0} couldn’t cancel this booking. Ask us below if you’d like to know more.', supplier) }
          : { title: 'Cancelling with the ' + supplier, state: 'active', detail: tt('Our team is handling it with the {0}. We’ll email you when it’s done.', supplier) },
    );
  }
  if (!c || c.status === 'APPROVED') {
    steps.push(
      r
        ? r.status === 'REJECTED'
          ? { title: tt('Refund declined'), state: 'failed', detail: tt('Ask us below if you’d like to know why.') }
          : r.status === 'REQUESTED'
            ? { title: tt('Checking your refund'), state: 'active', detail: tt('{0}: our finance team checks the amount, usually within 2 working days, then pays it back.', npr(r.amount)) }
            : { title: tt('Refund approved'), state: 'done', detail: tt('{0}{1}', npr(r.amount), r.method ? ` to ${r.method}` : '') }
        : { title: tt('Refund'), state: c?.status === 'APPROVED' && b.status === 'CANCELLED' ? 'done' : 'pending', detail: c?.status === 'APPROVED' && b.status === 'CANCELLED' ? tt('No refund is due under the cancellation rules.') : tt('Once the cancellation is confirmed') },
    );
    if (!r || r.status !== 'REJECTED') {
      steps.push(
        r?.status === 'PROCESSED'
          ? { title: tt('Refund paid'), state: 'done', detail: tt('Sent {0}. Banks and wallets can take a few days to show it.', day(r.processedAt)) }
          : r && r.status !== 'REQUESTED'
            ? { title: tt('Paying it back'), state: 'active', detail: tt('Our finance team pays it back{0}, usually within 7 working days.', r.method ? ` to your ${r.method}` : ' to your original payment method') }
            : { title: tt('Refund paid'), state: 'pending', detail: '' },
      );
    }
  }
  // Drop a trailing "Refund paid" placeholder when no refund is due at all.
  const shown = steps.filter((s, i) => !(i === steps.length - 1 && s.state === 'pending' && !s.detail && b.status === 'CANCELLED'));

  return (
    <Card as="section" className="p-5 sm:p-6">
      <h2 className="mb-4 font-bold text-ink">{tt('Cancellation and refund')}</h2>
      <ol className="relative space-y-4" aria-label={tt('Cancellation and refund progress')}>
        {shown.map((s, i) => (
          <li key={s.title} className="relative flex gap-3">
            {i < shown.length - 1 && <span className={cx('absolute left-[11px] top-7 h-[calc(100%-4px)] w-0.5', s.state === 'done' ? 'bg-emerald-300' : 'bg-line')} aria-hidden />}
            <span className="relative z-10 mt-0.5 shrink-0 bg-white">
              {s.state === 'done' ? <CheckCircle2 className="h-6 w-6 text-emerald-600" /> : s.state === 'failed' ? <XCircle className="h-6 w-6 text-rhodo-600" /> : s.state === 'active' ? <Loader2 className="h-6 w-6 animate-spin text-marigold-600" /> : <Circle className="h-6 w-6 text-line-strong" />}
            </span>
            <div>
              <p className={cx('font-bold', s.state === 'pending' ? 'text-ink-faint' : 'text-ink')}>
                {s.title}
                <span className="sr-only"> ({s.state === 'done' ? 'done' : s.state === 'active' ? tt('in progress') : s.state === 'failed' ? tt('not completed') : tt('not started')})</span>
              </p>
              {s.detail && <p className="text-sm text-ink-soft">{s.detail}</p>}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** "Questions about this booking?": its support requests and a link to open one (2.4). */
export function BookingHelp({ b }: { b: BookingSummary }) {
  const [tickets, setTickets] = useState<SupportTicketListItem[]>([]);
  useEffect(() => {
    api
      .supportTickets(b.reference)
      .then((r) => setTickets(r.tickets))
      .catch(() => setTickets([]));
  }, [b.reference]);
  const category = b.refund || b.cancellation ? 'REFUND' : b.status === 'TICKETING_FAILED' || b.status.startsWith('PAYMENT') ? 'PAYMENT' : 'OTHER';
  return (
    <Card className="no-print p-5">
      <h2 className="flex items-center gap-2 font-bold text-ink">
        <MessageSquare className="h-4 w-4 text-brand-600" /> {tt('Questions about this booking?')}
      </h2>
      {tickets.length > 0 && (
        <ul className="mt-3 space-y-2">
          {tickets.map((t) => (
            <li key={t.reference}>
              <Link to={`/support/${t.reference}`} className="flex items-center justify-between gap-2 rounded-xl bg-cloud px-3 py-2 text-sm ring-1 ring-line hover:ring-brand-300">
                <span className="min-w-0 truncate font-semibold text-ink">{t.subject}</span>
                <SupportStatusPill status={t.status} label={t.statusLabel} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link to={`/support/new?booking=${b.reference}&category=${category}`} className="mt-3 inline-block text-sm font-bold text-brand-700 underline underline-offset-4">
        {tickets.length ? tt('Ask something else') : tt('Contact support about this booking')}
      </Link>
    </Card>
  );
}
