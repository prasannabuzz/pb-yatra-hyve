/**
 * Your pricing (5.4): the commission YatraHyve pays the agency, the agency's own markup (within the limits
 * Operations sets), and a live price explained line by line.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Calculator, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  AGENCY_MARKUP_PRODUCTS,
  type AgencyMarkupLimit,
  type AgencyMarkupProduct,
  type AgencyMarkupRule,
  type MarkupAppliesTo,
  type AgencyPricingOverview,
  type PriceExplanation,
  type PricingCalc,
} from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { del, dt, get, message, nepalToday, patch, post } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, Field, Input, Loading, Note, Panel, Select, Tag, cx } from '../ui';

import { tt, tx } from '../i18n';
type Overview = AgencyPricingOverview & { outsideLimits: string[] };
interface Place {
  code: string;
  label: string;
}

const PRODUCT_LABEL: Record<string, string> = { FLIGHT: tt('Domestic flights'), BUS: tt('Buses'), ESIM: tt('Travel eSIM'), HOTEL: tt('Hotels'), TOUR: tt('Tours and activities'), RENTAL: tt('Vehicle rentals') };
const unit = (p: string) => (p === 'BUS' ? 'seat' : p === 'ESIM' ? 'eSIM' : p === 'HOTEL' ? 'room' : p === 'TOUR' ? 'traveller' : p === 'RENTAL' ? 'vehicle' : 'passenger');
/** Products priced by destination only (no origin). */
const destinationOnly = (p: string) => p === 'ESIM' || p === 'HOTEL';
/** Tours and rentals: one markup for the whole product, no places. */
const productWide = (p: string) => p === 'TOUR' || p === 'RENTAL';
const route = (o: string | null, d: string | null) => (!o && !d ? tt('Any route') : !o && d && !/^[A-Z]{3}$/.test(d) ? tt('Travelling to {0}', d) : `${o ?? tt('Anywhere')} → ${d ?? tt('anywhere')}`);
const amount = (calc: PricingCalc, value: number, p: string) => (calc === 'PERCENT' ? `${value}% of your price` : `${npr(value)} per ${unit(p)}`);

export function PricingPage() {
  const { can } = useBusiness();
  const [data, setData] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () =>
    get<Overview>('/pricing')
      .then(setData)
      .catch((e) => setErr(message(e)));
  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{tt('Your pricing')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">
          {tt('What you pay YatraHyve, the commission you earn, and the markup you add for your customers. Your markup is your money: you collect it from your customer, and YatraHyve never takes it from your wallet.')}
        </p>
      </div>
      <ErrorNote msg={err} />
      {!data ? (
        <Loading rows={6} />
      ) : (
        <>
          <Commissions data={data} />
          <Markups data={data} canEdit={can('b2b.markup.manage')} canBranch={can('b2b.markup.manage') && can('b2b.subagent.manage')} onChange={load} />
          {(can('b2b.booking.create') || can('b2b.markup.manage')) && <PriceCheck />}
        </>
      )}
    </div>
  );
}

function Commissions({ data }: { data: Overview }) {
  return (
    <Panel title={tt('Your commission from YatraHyve')} subtitle={tt('Credited to your wallet when a ticket is issued, and taken back if it is refunded.')} flush>
      {data.commissions.length === 0 ? (
        <p className="p-4 text-sm text-ink-soft">{tt('No commission applies to your agency at the moment. Your YatraHyve account manager can tell you more.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-mist/60 text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
              <tr>
                <th scope="col" className="px-4 py-2.5">{tt('Product')}</th>
                <th scope="col" className="px-4 py-2.5">{tt('Route')}</th>
                <th scope="col" className="px-4 py-2.5">{tt('Commission')}</th>
                <th scope="col" className="px-4 py-2.5">{tt('For')}</th>
                <th scope="col" className="px-4 py-2.5">{tt('Until')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.commissions.map((c, i) => (
                <tr key={i}>
                  <td className="px-4 py-3 font-semibold text-ink">{PRODUCT_LABEL[c.productType] ?? c.productType}</td>
                  <td className="px-4 py-3">
                    {route(c.origin, c.destination)}
                    {c.paxType && <span className="text-ink-faint"> · {c.paxType === 'CHILD' ? 'children' : 'adults'}</span>}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {c.calc === 'PERCENT' ? tt('{0}% of the net fare', c.value) : tt('{0} per {1}', npr(c.value), unit(c.productType))}
                    {(c.minAmount != null || c.maxAmount != null) && (
                      <span className="block text-xs text-ink-faint">
                        {c.minAmount != null ? tt('at least {0}', npr(c.minAmount)) : ''}
                        {c.minAmount != null && c.maxAmount != null ? ', ' : ''}
                        {c.maxAmount != null ? tt('at most {0}', npr(c.maxAmount)) : ''}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">{c.scope === 'AGENCY' ? <Tag tone="success">{tt('Your agency')}</Tag> : <Tag>{tt('All agencies')}</Tag>}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-soft">{c.validTo ? dt(c.validTo) : tt('No end date')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- markups

interface Form {
  id: string | null;
  productType: AgencyMarkupProduct;
  origin: string;
  destination: string;
  calc: PricingCalc;
  value: string;
  active: boolean;
  /** 7.5: your own sales, or your sub-agents'. */
  appliesTo: MarkupAppliesTo;
}
const blank: Form = { id: null, productType: 'FLIGHT', origin: '', destination: '', calc: 'FIXED', value: '', active: true, appliesTo: 'SELF' };

/** Airports for flights, cities for buses, eSIM destinations: what a markup can be set on. */
function usePlaces() {
  const [places, setPlaces] = useState<Record<AgencyMarkupProduct, Place[]>>({ FLIGHT: [], BUS: [], ESIM: [], HOTEL: [], TOUR: [], RENTAL: [] });
  useEffect(() => {
    get<{ airports: { code: string; name: string; city?: string | null }[] }>('/airports')
      .then((r) => setPlaces((p) => ({ ...p, FLIGHT: r.airports.map((a) => ({ code: a.code, label: tt('{0} ({1})', a.city ?? a.name, a.code) })).sort((a, b) => a.label.localeCompare(b.label)) })))
      .catch(() => undefined);
    get<{ cities: { code: string; name: string }[] }>('/bus/cities')
      .then((r) => setPlaces((p) => ({ ...p, BUS: r.cities.map((c) => ({ code: c.code, label: tt('{0} ({1})', c.name, c.code) })) })))
      .catch(() => undefined);
    get<{ destinations: { code: string; name: string }[] }>('/esim/destinations')
      .then((r) => setPlaces((p) => ({ ...p, ESIM: r.destinations.map((d) => ({ code: d.code.toUpperCase(), label: d.name })) })))
      .catch(() => undefined);
    get<{ destinations: { code: string; name: string; countryName: string }[] }>('/hotels/destinations')
      .then((r) => setPlaces((p) => ({ ...p, HOTEL: r.destinations.map((d) => ({ code: d.code, label: tt('{0}, {1}', d.name, d.countryName) })) })))
      .catch(() => undefined);
  }, []);
  return places;
}

function Markups({ data, canEdit, canBranch, onChange }: { data: Overview; canEdit: boolean; canBranch: boolean; onChange: () => void }) {
  const [form, setForm] = useState<Form | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const places = usePlaces();
  const limitOf = (p: string) => data.limits.find((l) => l.productType === p)!;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setErr(null);
    const body = { productType: form.productType, origin: form.origin || null, destination: form.destination || null, calc: form.calc, value: Number(form.value), active: form.active, appliesTo: form.appliesTo };
    try {
      if (form.id) await patch(`/pricing/markups/${form.id}`, body);
      else await post('/pricing/markups', body);
      setForm(null);
      onChange();
    } catch (x) {
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (m: AgencyMarkupRule) => {
    if (!window.confirm(tt('Remove your markup on {0}, {1}?', PRODUCT_LABEL[m.productType], route(m.origin, m.destination)))) return;
    try {
      await del(`/pricing/markups/${m.id}`);
      onChange();
    } catch (x) {
      setErr(message(x));
    }
  };

  return (
    <Panel
      title={tt('Your markup')}
      subtitle={tt('Added on top of your price, per passenger or seat. The most specific route wins; set none and nothing is added.')}
      actions={
        canEdit && !form ? (
          <Btn size="sm" onClick={() => setForm({ ...blank })}>
            <Plus className="h-4 w-4" aria-hidden /> {tt('Add markup')}
          </Btn>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <ul className="grid gap-2 sm:grid-cols-2">
          {data.limits.map((l) => (
            <LimitLine key={l.productType} l={l} />
          ))}
        </ul>
        {!canEdit && <Note>{tt('Only your Agency Admin can change your markup.')}</Note>}
        <ErrorNote msg={err} />
        {form && <MarkupForm form={form} setForm={setForm} places={places[form.productType]} limit={limitOf(form.productType)} busy={busy} onSubmit={save} canBranch={canBranch} />}
        {data.markups.length === 0 ? (
          <p className="text-sm text-ink-soft">{tx('No markup yet: your customers pay your YatraHyve price{0}.', limitOf('FLIGHT').minAmount > 0 || limitOf('BUS').minAmount > 0 ? tt(', plus the minimum above') : '')}</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {data.markups.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">
                    {PRODUCT_LABEL[m.productType]} · {route(m.origin, m.destination)} {m.appliesTo === 'BRANCH' && <Tag tone="info">{tt('For your sub-agents')}</Tag>}
                  </p>
                  <p className="text-sm text-ink-soft">
                    {amount(m.calc, m.value, m.productType)}
                    {m.updatedByName ? <span className="text-ink-faint"> {tx('· changed by {0}, {1}', m.updatedByName, dt(m.updatedAt))}</span> : null}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!m.active && <Tag>{tt('Off')}</Tag>}
                  {data.outsideLimits.includes(m.id) && <Tag tone="warning">{tt('Outside your limits: held at the limit')}</Tag>}
                  {canEdit && (m.appliesTo !== 'BRANCH' || canBranch) && (
                    <>
                      <Btn
                        variant="ghost"
                        size="sm"
                        aria-label={tt('Edit markup {0}', route(m.origin, m.destination))}
                        onClick={() => setForm({ id: m.id, productType: m.productType, origin: m.origin ?? '', destination: m.destination ?? '', calc: m.calc, value: String(m.value), active: m.active, appliesTo: m.appliesTo })}
                      >
                        <Pencil className="h-4 w-4" aria-hidden /> {tt('Edit')}
                      </Btn>
                      <Btn variant="ghost" size="sm" aria-label={tt('Remove markup {0}', route(m.origin, m.destination))} onClick={() => void remove(m)}>
                        <Trash2 className="h-4 w-4" aria-hidden /> {tt('Remove')}
                      </Btn>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {data.branchMarkups.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold text-ink">{tt('Set for you by the agency you work under')}</h3>
            <p className="text-xs text-ink-soft">{tt('Used for a route where you have no markup of your own. Held within your limits.')}</p>
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
              {data.branchMarkups.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <span>
                    <span className="font-semibold text-ink">
                      {PRODUCT_LABEL[m.productType]} · {route(m.origin, m.destination)}
                    </span>{' '}
                    · {amount(m.calc, m.value, m.productType)}
                  </span>
                  <span className="text-ink-soft">
                    {m.from.name} {!m.active && <Tag>{tt('Off')}</Tag>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

function LimitLine({ l }: { l: AgencyMarkupLimit }) {
  return (
    <li className="rounded-lg bg-mist/60 px-3 py-2 text-sm">
      {tx('{0} {1} per {2}{3}', <span className="font-semibold text-ink">{PRODUCT_LABEL[l.productType]}:</span>, <span className="tabular-nums">
        {tx('{0} to {1}', npr(l.minAmount), npr(l.maxAmount))}
      </span>, unit(l.productType), <span className="block text-xs text-ink-faint">{l.source === 'AGENCY' ? tt('Set for your agency by YatraHyve') : tt('YatraHyve’s limit for all agencies')}</span>)}
    </li>
  );
}

function MarkupForm({ form, setForm, places, limit, busy, onSubmit, canBranch }: { form: Form; setForm: (f: Form | null) => void; places: Place[]; limit: AgencyMarkupLimit; busy: boolean; onSubmit: (e: FormEvent) => void; canBranch: boolean }) {
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const placeSelect = (value: string, onChange: (v: string) => void, p: { id: string }) => (
    <Select {...p} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{tt('Anywhere')}</option>
      {places.map((x) => (
        <option key={x.code} value={x.code}>
          {x.label}
        </option>
      ))}
      {value && !places.some((x) => x.code === value) && <option value={value}>{value}</option>}
    </Select>
  );
  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-4">
      <p className="font-semibold text-ink">{form.id ? tt('Edit markup') : tt('New markup')}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {canBranch && (
          <Field label={tt('For')} required hint={form.appliesTo === 'BRANCH' ? tt('Your sub-agents’ sales, at every level, where they have no markup of their own') : undefined}>
            {(p) => (
              <Select {...p} value={form.appliesTo} onChange={(e) => set({ appliesTo: e.target.value as MarkupAppliesTo })}>
                <option value="SELF">{tt('Your own sales')}</option>
                <option value="BRANCH">{tt('Your sub-agents’ sales')}</option>
              </Select>
            )}
          </Field>
        )}
        <Field label={tt('Product')} required>
          {(p) => (
            <Select {...p} value={form.productType} onChange={(e) => set({ productType: e.target.value as AgencyMarkupProduct, origin: '', destination: '' })}>
              {AGENCY_MARKUP_PRODUCTS.map((x) => (
                <option key={x} value={x}>
                  {PRODUCT_LABEL[x]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {!destinationOnly(form.productType) && !productWide(form.productType) && (
          <Field label={tt('From')} filter>
            {(p) => placeSelect(form.origin, (v) => set({ origin: v }), p)}
          </Field>
        )}
        {!productWide(form.productType) && (
          <Field label={destinationOnly(form.productType) ? tt('Destination') : tt('To')} filter>
            {(p) => placeSelect(form.destination, (v) => set({ destination: v }), p)}
          </Field>
        )}
        <Field label={tt('Markup type')} required>
          {(p) => (
            <Select {...p} value={form.calc} onChange={(e) => set({ calc: e.target.value as PricingCalc })}>
              <option value="FIXED">{tx('Fixed amount per {0}', unit(form.productType))}</option>
              <option value="PERCENT">{tt('Percentage of your price')}</option>
            </Select>
          )}
        </Field>
        <Field label={form.calc === 'PERCENT' ? tt('Percentage') : tt('Amount (NPR)')} required hint={form.calc === 'FIXED' ? tt('Between {0} and {1}', npr(limit.minAmount), npr(limit.maxAmount)) : tt('Held between {0} and {1} per {2}', npr(limit.minAmount), npr(limit.maxAmount), unit(form.productType))}>
          {(p) => <Input {...p} type="number" inputMode="decimal" min={0} step="0.01" max={form.calc === 'PERCENT' ? 100 : limit.maxAmount} value={form.value} onChange={(e) => set({ value: e.target.value })} />}
        </Field>
        <label className="flex items-center gap-2 self-end pb-2.5 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={form.active} onChange={(e) => set({ active: e.target.checked })} /> {tt('On')}
        </label>
      </div>
      <div className="flex gap-2">
        <Btn type="submit" loading={busy} disabled={form.value === ''}>
          {tt('Save')}
        </Btn>
        <Btn type="button" variant="ghost" onClick={() => setForm(null)}>
          {tt('Cancel')}
        </Btn>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- price check

function PriceCheck() {
  const places = usePlaces();
  const [q, setQ] = useState({ productType: 'FLIGHT' as AgencyMarkupProduct, origin: '', destination: '', date: nepalToday(), adults: '1' });
  const [res, setRes] = useState<{ results: PriceExplanation[]; warnings: string[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = places[q.productType];
  useEffect(() => {
    if (!q.origin && list.length > 1) setQ((x) => ({ ...x, origin: list[0].code, destination: list[1].code }));
  }, [list, q.origin]);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setRes(null);
    try {
      setRes(await post('/pricing/check', { ...q, adults: Number(q.adults) }));
    } catch (x) {
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={tt('Check a price')} subtitle={tt('A live search, the cheapest options explained line by line with your current commission and markup.')}>
      <form onSubmit={run} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)_10rem_7rem_auto]">
        <Field label={tt('Product')} filter>
          {(p) => (
            <Select {...p} value={q.productType} onChange={(e) => setQ({ ...q, productType: e.target.value as AgencyMarkupProduct, origin: '', destination: '' })}>
              {AGENCY_MARKUP_PRODUCTS.filter((x) => !destinationOnly(x) && !productWide(x)).map((x) => (
                <option key={x} value={x}>
                  {PRODUCT_LABEL[x]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {(['origin', 'destination'] as const).map((k) => (
          <Field key={k} label={k === 'origin' ? tt('From') : tt('To')} filter>
            {(p) => (
              <Select {...p} value={q[k]} onChange={(e) => setQ({ ...q, [k]: e.target.value })}>
                {list.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ))}
        <Field label={tt('Date')} filter>
          {(p) => <Input {...p} type="date" min={nepalToday()} value={q.date} onChange={(e) => setQ({ ...q, date: e.target.value })} />}
        </Field>
        {q.productType === 'FLIGHT' ? (
          <Field label={tt('Adults')} filter>
            {(p) => (
              <Select {...p} value={q.adults} onChange={(e) => setQ({ ...q, adults: e.target.value })}>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <div className="hidden lg:block" />
        )}
        <div className="flex items-end">
          <Btn type="submit" className="h-11 w-full sm:w-auto" loading={busy} disabled={!q.origin || !q.destination || q.origin === q.destination}>
            <Calculator className="h-4 w-4" aria-hidden /> {tt('Check')}
          </Btn>
        </div>
      </form>
      <div className="mt-4 space-y-3">
        <ErrorNote msg={err} />
        {res?.warnings.map((w) => (
          <Note key={w} tone="warning">
            {w}
          </Note>
        ))}
        {res && res.results.length === 0 && <p className="text-sm text-ink-soft">{tt('Nothing found on that day. Try another date.')}</p>}
        {res && res.results.length > 0 && (
          <div className="grid gap-3 lg:grid-cols-2">
            {res.results.map((r, i) => (
              <Explanation key={i} e={r} />
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

const LINE_STYLE: Record<string, string> = {
  SUPPLIER: 'text-ink-soft',
  YATRAHYVE: 'text-ink-soft',
  SUBTOTAL: 'border-t border-line pt-2 font-semibold text-ink',
  COMMISSION: 'text-emerald-700',
  NET: 'font-semibold text-ink',
  MARKUP: 'border-t border-dashed border-line pt-2 text-ink',
  CUSTOMER: 'border-t border-line pt-2 text-base font-extrabold text-ink',
};

export function Explanation({ e }: { e: PriceExplanation }) {
  const lines = useMemo(() => e.lines, [e]);
  return (
    <article className="rounded-lg border border-line p-4">
      <h3 className="font-bold text-ink">{e.title}</h3>
      <p className="text-xs text-ink-faint">{e.detail}</p>
      <dl className="mt-3 space-y-1.5 text-sm">
        {lines.map((l, i) => (
          <div key={i} className={cx(LINE_STYLE[l.kind])}>
            <div className="flex justify-between gap-4">
              <dt>{l.label}</dt>
              <dd className="tabular-nums">{l.amount < 0 ? tt('− {0}', npr(-l.amount)) : npr(l.amount)}</dd>
            </div>
            {l.note && <p className="text-xs font-normal text-ink-faint">{l.note}</p>}
          </div>
        ))}
      </dl>
    </article>
  );
}
