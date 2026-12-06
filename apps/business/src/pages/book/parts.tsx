/** Pieces the flight and bus booking screens share: the agency's money, the customer's contact, step headers. */
import type { ReactNode } from 'react';
import type { B2bMoney } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { Field, Input, cx } from '../../ui';

import { tt, tx } from '../../i18n';
import { Approx } from '../../display-currency';
/** The agency's price, its commission and net cost, and (5.4) its own markup and what its customer pays. */
export function MoneyBreakdown({ money, compact = false }: { money: B2bMoney; compact?: boolean }) {
  if (compact) {
    return (
      <div className="text-right">
        <p className="text-lg font-extrabold tabular-nums text-ink">{npr(money.total)}</p>
        {money.commission > 0 ? (
          <p className="text-xs text-ink-soft">
            {tx('{0} · net {1}', <span className="font-semibold text-emerald-700">{tx('{0} commission', npr(money.commission))}</span>, <span className="tabular-nums">{npr(money.net)}</span>)}
          </p>
        ) : (
          <p className="text-xs text-ink-faint">{tt('No commission on this fare')}</p>
        )}
        {money.agencyMarkup > 0 && (
          <p className="text-xs text-ink-soft">
            {tx('Customer pays {0}', <span className="font-semibold tabular-nums text-ink">{npr(money.customerPrice)}</span>)}
          </p>
        )}
        {(money.agencyMarkup > 0 ? money.customerPrice : money.total) > 0 && (
          <Approx npr={money.agencyMarkup > 0 ? money.customerPrice : money.total} />
        )}
      </div>
    );
  }
  return (
    <dl className="space-y-2 text-sm">
      <div className="flex justify-between gap-4">
        <dt className="text-ink-soft">{tt('Your price')}</dt>
        <dd className="font-semibold tabular-nums text-ink">{npr(money.total)}</dd>
      </div>
      <div className="flex justify-between gap-4">
        <dt className="text-ink-soft">{tt('Your commission')}</dt>
        <dd className="font-semibold tabular-nums text-emerald-700">{money.commission > 0 ? tt('− {0}', npr(money.commission)) : npr(0)}</dd>
      </div>
      <div className="flex justify-between gap-4 border-t border-line pt-2">
        <dt className="font-bold text-ink">{tt('Your net cost')}</dt>
        <dd className="text-base font-extrabold tabular-nums text-ink">{npr(money.net)}</dd>
      </div>
      <div className="flex justify-between gap-4 border-t border-dashed border-line pt-2">
        <dt className="text-ink-soft">{tt('Your markup')}</dt>
        <dd className="font-semibold tabular-nums text-ink">{money.agencyMarkup > 0 ? tt('+ {0}', npr(money.agencyMarkup)) : npr(0)}</dd>
      </div>
      <div className="flex justify-between gap-4">
        <dt className="font-bold text-ink">{tt('Your customer pays')}</dt>
        <dd className="text-right">
          <span className="text-base font-extrabold tabular-nums text-ink">{npr(money.customerPrice)}</span>
          <Approx npr={money.customerPrice} />
        </dd>
      </div>
      <p className="text-xs text-ink-faint">
        {money.commissionReversed
          ? tt('The booking was refunded, so the commission has been taken back from your wallet.')
          : tt('Your price is paid from your wallet. The commission is credited when the booking is confirmed (ticket issued, eSIM delivered or room confirmed), and taken back if it is refunded.')}
        {money.agencyMarkup > 0 && tt(' Your markup is yours: you collect it from your customer. Their e-ticket shows it as part of the service charges.')}
      </p>
    </dl>
  );
}

export interface Contact {
  name: string;
  email: string;
  phone: string;
}
export const emptyContact: Contact = { name: '', email: '', phone: '' };

/** The agency's customer: tickets and updates go to this email and phone. */
export function ContactFields({ value, onChange, errors = {} }: { value: Contact; onChange: (c: Contact) => void; errors?: Partial<Record<keyof Contact, string>> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label={tt('Customer name')} required error={errors.name}>
        {(p) => <Input {...p} autoComplete="off" value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />}
      </Field>
      <Field label={tt('Customer email')} required error={errors.email} hint={tt('The e-ticket is sent here.')}>
        {(p) => <Input {...p} type="email" autoComplete="off" value={value.email} onChange={(e) => onChange({ ...value, email: e.target.value })} />}
      </Field>
      <Field label={tt('Customer mobile')} required error={errors.phone}>
        {(p) => <Input {...p} type="tel" inputMode="tel" autoComplete="off" value={value.phone} onChange={(e) => onChange({ ...value, phone: e.target.value })} />}
      </Field>
    </div>
  );
}

/** Numbered steps across the top of a booking. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold" aria-label={tt('Booking steps')}>
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-2" aria-current={i === current ? 'step' : undefined}>
          <span className={cx('grid h-6 w-6 place-items-center rounded-full text-[11px]', i < current ? 'bg-brand-700 text-white' : i === current ? 'bg-brand-100 text-brand-800 ring-2 ring-brand-600' : 'bg-mist text-ink-faint')}>{i + 1}</span>
          <span className={i === current ? 'text-ink' : 'text-ink-faint'}>{s}</span>
          {i < steps.length - 1 && <span className="mx-1 h-px w-5 bg-line-strong" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

export function Section({ title, children, aside }: { title: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-white p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Maps API issues ("contact.email", "passengers.1.firstName") to the fields that show them. */
export function issueMap(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const issues = (details as { issues?: { path: string; message: string }[] } | undefined)?.issues ?? [];
  for (const i of issues) if (!out[i.path]) out[i.path] = i.message;
  return out;
}

export const minutesLeft = (iso: string | null) => (iso ? Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60_000)) : null);
