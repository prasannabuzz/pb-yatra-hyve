/**
 * Coupons in the CMS (4.2). Marketing writes the terms; someone else approves; publishing makes the code usable
 * at checkout. Operations sets the limits shown here, and approval checks them again.
 */
import { useEffect, useState } from 'react';
import { ShieldAlert, TicketPercent } from 'lucide-react';
import {
  COUPON_AUDIENCE_LABELS,
  COUPON_AUDIENCES,
  COUPON_STATUS_LABELS,
  couponLimitProblems,
  couponOfferText,
  normalizeCouponCode,
  type CouponLimitsView,
  type CouponUsageSummary,
  type LinkableCoupon,
} from '@yatrahyve/shared';
import { fromLocalInput, get, toLocalInput } from '../api';
import { Field, Input, Notice, Panel, SectionHeading, Select, Textarea, Toggle, cx } from './ui';

type Data = Record<string, any>;

const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const num = (v: string) => (v.trim() === '' ? null : Number(v));
const CONSUMER_PRODUCTS = [
  ['FLIGHT', 'Flights'],
  ['BUS', 'Buses'],
] as const;

export const NEW_COUPON: Data = {
  code: '',
  description: '',
  calc: 'PERCENT',
  value: 10,
  maxDiscount: 500,
  minSpend: null,
  products: null,
  supplierCodes: null,
  origin: null,
  destination: null,
  audience: 'EVERYONE',
  validFrom: null,
  validTo: null,
  maxUses: null,
  maxUsesPerCustomer: 1,
  budget: 50000,
  showOnOffersPage: false,
};

export function useCouponLimits() {
  const [limits, setLimits] = useState<CouponLimitsView | null>(null);
  useEffect(() => {
    get<{ limits: CouponLimitsView }>('/coupons/limits')
      .then((r) => setLimits(r.limits))
      .catch(() => setLimits(null));
  }, []);
  return limits;
}

function NumberField({ label, value, onChange, hint, disabled, suffix, step = 1 }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void; hint?: string; disabled?: boolean; suffix?: string; step?: number }) {
  return (
    <Field label={label} hint={hint}>
      <div className="flex items-center gap-2">
        <Input type="number" min={0} step={step} value={value ?? ''} onChange={(e) => onChange(num(e.target.value))} disabled={disabled} placeholder="No limit" />
        {suffix && <span className="shrink-0 text-sm text-ink-faint">{suffix}</span>}
      </div>
    </Field>
  );
}

export function CouponForm({ data, set, disabled, locked }: { data: Data; set: (p: Data) => void; disabled?: boolean; locked?: boolean }) {
  const limits = useCouponLimits();
  const problems = limits ? couponLimitProblems({ calc: data.calc, value: Number(data.value) || 0, maxDiscount: data.maxDiscount ?? null, budget: data.budget ?? null }, limits) : [];
  const products: string[] = data.products ?? [];
  const toggleProduct = (p: string, on: boolean) => {
    const next = on ? [...new Set([...products, p])] : products.filter((x) => x !== p);
    set({ products: next.length && next.length < CONSUMER_PRODUCTS.length ? next : null });
  };

  return (
    <div className="space-y-7">
      <div className="space-y-4">
        <SectionHeading title="Code and offer" hint="Customers type the code at flight or bus checkout. A coupon only ever takes off our own charges (service fee and markup), never the airline's or operator's fare." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Code" required hint={locked ? "Can't change once the coupon has been live." : '3–24 letters, digits or dashes. Never reused.'}>
            <Input value={data.code ?? ''} onChange={(e) => set({ code: normalizeCouponCode(e.target.value).slice(0, 24) })} disabled={disabled || locked} className="font-mono font-bold tracking-wider" placeholder="DASHAIN10" />
          </Field>
          <Field label="Who can use it">
            <Select value={data.audience} onChange={(e) => set({ audience: e.target.value })} disabled={disabled}>
              {COUPON_AUDIENCES.map((a) => (
                <option key={a} value={a}>
                  {COUPON_AUDIENCE_LABELS[a]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Description" hint="Shown on the Offers page and with the code at checkout." count={(data.description ?? '').length} max={300}>
          <Textarea value={data.description ?? ''} onChange={(e) => set({ description: e.target.value })} disabled={disabled} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Offer">
            <Select value={data.calc} onChange={(e) => set({ calc: e.target.value })} disabled={disabled}>
              <option value="PERCENT">Percentage off</option>
              <option value="FIXED">Amount off</option>
            </Select>
          </Field>
          <NumberField label={data.calc === 'PERCENT' ? 'Percent off' : 'Amount off'} value={data.value} onChange={(v) => set({ value: v })} suffix={data.calc === 'PERCENT' ? '%' : 'NPR'} step={data.calc === 'PERCENT' ? 0.5 : 1} disabled={disabled} />
          <NumberField label="Maximum discount" value={data.maxDiscount} onChange={(v) => set({ maxDiscount: v })} suffix="NPR" hint="Most one booking can get off." disabled={disabled} />
        </div>
        {Number(data.value) > 0 && (
          <p className="flex items-center gap-2 text-sm text-ink-soft">
            <TicketPercent className="h-4 w-4 text-brand-600" /> Customers see: <b className="text-ink">{couponOfferText({ calc: data.calc, value: Number(data.value), maxDiscount: data.maxDiscount ?? null, minSpend: data.minSpend ?? null })}</b>
          </p>
        )}
      </div>

      <div className="space-y-4">
        <SectionHeading title="Where it applies" hint="Leave empty to allow everything." />
        <div className="flex flex-wrap gap-4">
          {CONSUMER_PRODUCTS.map(([p, label]) => (
            <label key={p} className="flex items-center gap-2 text-sm font-semibold text-ink">
              <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={!data.products || products.includes(p)} onChange={(e) => toggleProduct(p, e.target.checked)} disabled={disabled} /> {label}
            </label>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField label="Minimum spend" value={data.minSpend} onChange={(v) => set({ minSpend: v })} suffix="NPR" hint="Price before the coupon." disabled={disabled} />
          <Field label="From (airport or bus city)" hint="e.g. KTM">
            <Input value={data.origin ?? ''} onChange={(e) => set({ origin: e.target.value.toUpperCase().slice(0, 4) || null })} disabled={disabled} className="font-mono uppercase" placeholder="Any" />
          </Field>
          <Field label="To" hint="One direction only.">
            <Input value={data.destination ?? ''} onChange={(e) => set({ destination: e.target.value.toUpperCase().slice(0, 4) || null })} disabled={disabled} className="font-mono uppercase" placeholder="Any" />
          </Field>
        </div>
        <Field label="Airlines or operators" hint="Supplier codes separated by commas, e.g. buddha-air. Leave empty for any.">
          <Input
            value={(data.supplierCodes ?? []).join(', ')}
            onChange={(e) => {
              const codes = e.target.value
                .split(',')
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean);
              set({ supplierCodes: codes.length ? codes : null });
            }}
            disabled={disabled}
            placeholder="Any"
          />
        </Field>
      </div>

      <div className="space-y-4">
        <SectionHeading title="When and how often" hint="The coupon works between these dates once it is published. Publishing can't be scheduled: set “valid from” to start later." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Valid from">
            <Input type="datetime-local" value={toLocalInput(data.validFrom)} onChange={(e) => set({ validFrom: fromLocalInput(e.target.value) })} disabled={disabled} />
          </Field>
          <Field label="Valid until">
            <Input type="datetime-local" value={toLocalInput(data.validTo)} onChange={(e) => set({ validTo: fromLocalInput(e.target.value) })} min={toLocalInput(data.validFrom) || undefined} disabled={disabled} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField label="Uses in total" value={data.maxUses} onChange={(v) => set({ maxUses: v })} suffix="bookings" disabled={disabled} />
          <NumberField label="Uses per customer" value={data.maxUsesPerCustomer} onChange={(v) => set({ maxUsesPerCustomer: v })} suffix="bookings" disabled={disabled} />
          <NumberField label="Budget" value={data.budget} onChange={(v) => set({ budget: v })} suffix="NPR" hint="Total discount it may give." disabled={disabled} />
        </div>
      </div>

      <Toggle checked={!!data.showOnOffersPage} onChange={(v) => set({ showOnOffersPage: v })} label="List on the Offers page" hint="Off: the code still works for anyone who has it (for emails or partners)." disabled={disabled} />

      {limits && (
        <div className={cx('rounded-xl border p-4', problems.length ? 'border-marigold-200 bg-marigold-50' : 'border-line bg-cloud')}>
          <p className="flex items-center gap-2 text-sm font-bold text-ink">
            <ShieldAlert className={cx('h-4 w-4', problems.length ? 'text-marigold-600' : 'text-ink-faint')} /> Limits set by Operations
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            Up to {limits.maxPercent}% off
            {limits.maxDiscountPerBooking != null && `, at most ${npr(limits.maxDiscountPerBooking)} a booking`}
            {limits.maxBudget != null && `, budget up to ${npr(limits.maxBudget)} a coupon`}. Checked again when the coupon is approved and published.
          </p>
          {problems.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm font-semibold text-marigold-700">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Uses and discount given, for marketing. No bookings, customers or ledger. */
export function CouponUsagePanel({ entryId }: { entryId: string }) {
  const [u, setU] = useState<CouponUsageSummary | null | undefined>(undefined);
  useEffect(() => {
    get<{ usage: CouponUsageSummary | null }>(`/entries/${entryId}/coupon-usage`)
      .then((r) => setU(r.usage))
      .catch(() => setU(null));
  }, [entryId]);
  if (u === undefined) return null;
  if (u === null)
    return (
      <Panel title="Usage">
        <p className="text-sm text-ink-soft">Usage appears here once the coupon has been published.</p>
      </Panel>
    );
  const spent = u.usage.discountGiven + u.usage.discountReserved;
  const pct = u.budget ? Math.min(100, Math.round((spent / u.budget) * 100)) : null;
  return (
    <Panel title="Usage" subtitle={`${u.code} · ${COUPON_STATUS_LABELS[u.status]}`}>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-ink-faint">Used (paid)</dt>
          <dd className="text-lg font-extrabold tabular-nums text-ink">
            {u.usage.redeemed}
            {u.maxUses != null && <span className="text-sm font-semibold text-ink-faint"> / {u.maxUses}</span>}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-faint">Held by unpaid bookings</dt>
          <dd className="text-lg font-extrabold tabular-nums text-ink">{u.usage.reserved}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-faint">Discount given</dt>
          <dd className="font-bold tabular-nums text-ink">{npr(u.usage.discountGiven)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-faint">On hold</dt>
          <dd className="font-bold tabular-nums text-ink">{npr(u.usage.discountReserved)}</dd>
        </div>
      </dl>
      {u.budget != null && pct != null && (
        <div className="mt-4">
          <div className="flex justify-between text-xs text-ink-soft">
            <span>Budget {npr(u.budget)}</span>
            <span>{npr(u.budgetLeft ?? 0)} left</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Budget used">
            <div className={cx('h-full rounded-full', pct >= 90 ? 'bg-rhodo-500' : 'bg-brand-600')} style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}
      <p className="mt-3 text-xs text-ink-faint">Uses given back by expired or cancelled bookings: {u.usage.released}. Bookings and customers are in Operations.</p>
    </Panel>
  );
}

/** Coupon picker for promotions. */
export function CouponLink({ value, onChange, disabled }: { value: string | null | undefined; onChange: (code: string | null) => void; disabled?: boolean }) {
  const [list, setList] = useState<LinkableCoupon[] | null>(null);
  useEffect(() => {
    get<{ coupons: LinkableCoupon[] }>('/coupons/linkable')
      .then((r) => setList(r.coupons))
      .catch(() => setList([]));
  }, []);
  const picked = list?.find((c) => c.code === value);
  return (
    <Field label="Coupon it advertises" hint="Shown with the promotion. The promotion is hidden while the coupon isn't live.">
      <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} disabled={disabled || !list}>
        <option value="">No coupon</option>
        {value && list && !picked && <option value={value}>{value} (not found)</option>}
        {list?.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code} — {c.name} ({c.live ? 'live' : c.status === 'NOT_PUBLISHED' ? 'not published' : COUPON_STATUS_LABELS[c.status].toLowerCase()})
          </option>
        ))}
      </Select>
      {value && picked && !picked.live && <Notice tone="warning" className="mt-2">{picked.code} isn’t live. Publish the coupon before this promotion.</Notice>}
    </Field>
  );
}
