/** Pieces the flight and bus booking screens share: the agency's money, the customer's contact, step headers. */
import type { ReactNode } from 'react';
import type { B2bMoney } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { Field, Input, cx } from '../../ui';

/** Fare, the agency's commission, and its net cost. */
export function MoneyBreakdown({ money, compact = false }: { money: B2bMoney; compact?: boolean }) {
  if (compact) {
    return (
      <div className="text-right">
        <p className="text-lg font-extrabold tabular-nums text-ink">{npr(money.total)}</p>
        {money.commission > 0 ? (
          <p className="text-xs text-ink-soft">
            <span className="font-semibold text-emerald-700">{npr(money.commission)} commission</span> · net <span className="tabular-nums">{npr(money.net)}</span>
          </p>
        ) : (
          <p className="text-xs text-ink-faint">No commission on this fare</p>
        )}
      </div>
    );
  }
  return (
    <dl className="space-y-2 text-sm">
      <div className="flex justify-between gap-4">
        <dt className="text-ink-soft">Customer fare</dt>
        <dd className="font-semibold tabular-nums text-ink">{npr(money.total)}</dd>
      </div>
      <div className="flex justify-between gap-4">
        <dt className="text-ink-soft">Your commission</dt>
        <dd className="font-semibold tabular-nums text-emerald-700">{money.commission > 0 ? `− ${npr(money.commission)}` : npr(0)}</dd>
      </div>
      <div className="flex justify-between gap-4 border-t border-line pt-2">
        <dt className="font-bold text-ink">Your net cost</dt>
        <dd className="text-base font-extrabold tabular-nums text-ink">{npr(money.net)}</dd>
      </div>
      <p className="text-xs text-ink-faint">
        {money.commissionReversed
          ? 'The ticket was refunded, so the commission has been taken back from your wallet.'
          : 'You pay the customer fare. The commission is credited to your wallet when the ticket is issued, and taken back if the ticket is refunded.'}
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
      <Field label="Customer name" required error={errors.name}>
        {(p) => <Input {...p} autoComplete="off" value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />}
      </Field>
      <Field label="Customer email" required error={errors.email} hint="The e-ticket is sent here.">
        {(p) => <Input {...p} type="email" autoComplete="off" value={value.email} onChange={(e) => onChange({ ...value, email: e.target.value })} />}
      </Field>
      <Field label="Customer mobile" required error={errors.phone}>
        {(p) => <Input {...p} type="tel" inputMode="tel" autoComplete="off" value={value.phone} onChange={(e) => onChange({ ...value, phone: e.target.value })} />}
      </Field>
    </div>
  );
}

/** Numbered steps across the top of a booking. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold" aria-label="Booking steps">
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
