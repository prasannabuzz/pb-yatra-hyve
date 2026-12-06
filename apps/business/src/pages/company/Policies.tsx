/**
 * Travel policies (7.7): what employees may book (products), the highest cabin on international flights and hotel
 * star rating, price caps (per traveller; hotels per room-night) and how far ahead to book. A booking outside its
 * policy goes for approval.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { CABIN_CLASSES, CABIN_LABELS, OFFERINGS, POLICY_CAP_PRODUCTS, PRODUCT_LABELS, type OfferingCode, type TravelPolicyInput, type TravelPolicyView } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { del, get, message, post, put } from '../../api';
import { useBusiness } from '../../context';
import { Btn, ErrorNote, Field, Input, Loading, Panel, Select, Tag, Textarea } from '../../ui';
import { tt, tx } from '../../i18n';

const blank: TravelPolicyInput = { name: '', description: '', products: ['FLIGHT_DOMESTIC', 'BUS', 'HOTEL'], maxCabin: null, maxHotelStars: null, priceCaps: {}, minLeadDays: null };

function PolicyForm({ editing, onSaved, onCancel }: { editing: TravelPolicyView | null; onSaved: (p: TravelPolicyView) => void; onCancel: () => void }) {
  const [f, setF] = useState<TravelPolicyInput>(editing ? { name: editing.name, description: editing.description ?? '', products: editing.products, maxCabin: editing.maxCabin, maxHotelStars: editing.maxHotelStars, priceCaps: editing.priceCaps, minLeadDays: editing.minLeadDays } : blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<TravelPolicyInput>) => setF({ ...f, ...p });
  const toggle = (c: OfferingCode) => set({ products: f.products.includes(c) ? f.products.filter((x) => x !== c) : [...f.products, c] });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = editing ? await put<{ policy: TravelPolicyView }>(`/corporate/policies/${editing.id}`, f) : await post<{ policy: TravelPolicyView }>('/corporate/policies', f);
      onSaved(r.policy);
    } catch (x) {
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };
  const num = (v: string) => (v === '' ? null : Number(v));
  return (
    <form onSubmit={submit} className="space-y-4 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tt('Name')} required>
          {(p) => <Input {...p} maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} />}
        </Field>
        <Field label={tt('Description')}>
          {(p) => <Textarea {...p} rows={1} maxLength={500} value={f.description ?? ''} onChange={(e) => set({ description: e.target.value })} />}
        </Field>
      </div>
      <fieldset>
        <legend className="text-sm font-semibold text-ink">{tt('What employees may book')}</legend>
        <div className="mt-2 flex flex-wrap gap-3">
          {OFFERINGS.map((o) => (
            <label key={o.code} className="flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={f.products.includes(o.code)} onChange={() => toggle(o.code)} />
              {tt(o.label)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={tt('Highest cabin (international flights)')}>
          {(p) => (
            <Select {...p} value={f.maxCabin ?? ''} onChange={(e) => set({ maxCabin: (e.target.value || null) as TravelPolicyInput['maxCabin'] })}>
              <option value="">{tt('Any')}</option>
              {CABIN_CLASSES.map((c) => (
                <option key={c} value={c}>
                  {CABIN_LABELS[c]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={tt('Highest hotel stars')}>
          {(p) => (
            <Select {...p} value={f.maxHotelStars ?? ''} onChange={(e) => set({ maxHotelStars: num(e.target.value) })}>
              <option value="">{tt('Any')}</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={tt('Book at least (days ahead)')}>
          {(p) => <Input {...p} type="number" min={0} max={365} value={f.minLeadDays ?? ''} onChange={(e) => set({ minLeadDays: num(e.target.value) })} />}
        </Field>
      </div>
      <fieldset>
        <legend className="text-sm font-semibold text-ink">{tt('Price caps (NPR)')}</legend>
        <p className="text-xs text-ink-faint">{tt('Per traveller; hotels per room-night. Leave empty for no cap.')}</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-4">
          {POLICY_CAP_PRODUCTS.map((c) => (
            <Field key={c} label={tt(PRODUCT_LABELS[c])}>
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={1}
                  value={f.priceCaps?.[c] ?? ''}
                  onChange={(e) => {
                    const caps = { ...f.priceCaps };
                    if (e.target.value) caps[c] = Number(e.target.value);
                    else delete caps[c];
                    set({ priceCaps: caps });
                  }}
                />
              )}
            </Field>
          ))}
        </div>
      </fieldset>
      <ErrorNote msg={err} />
      <div className="flex gap-2">
        <Btn type="submit" loading={busy}>
          {editing ? tt('Save policy') : tt('Add policy')}
        </Btn>
        <Btn type="button" variant="secondary" onClick={onCancel}>
          {tt('Cancel')}
        </Btn>
      </div>
    </form>
  );
}

export function PoliciesPage() {
  const { can } = useBusiness();
  const manage = can('b2b.corporate.manage');
  const [list, setList] = useState<TravelPolicyView[] | null>(null);
  const [editing, setEditing] = useState<TravelPolicyView | 'new' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () =>
    get<{ policies: TravelPolicyView[] }>('/corporate/policies')
      .then((r) => setList(r.policies))
      .catch((e) => setErr(message(e)));
  useEffect(() => {
    void load();
  }, []);
  const remove = async (p: TravelPolicyView) => {
    setErr(null);
    try {
      await del(`/corporate/policies/${p.id}`);
      await load();
    } catch (x) {
      setErr(message(x));
    }
  };
  const label = (c: OfferingCode) => tt(OFFERINGS.find((o) => o.code === c)?.label ?? c);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{tt('Travel policies')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('What employees may book. A booking outside its traveller’s policy needs a reason and approval before it can be paid. Employees without their own policy follow the default.')}</p>
        </div>
        {manage && !editing && (
          <Btn onClick={() => setEditing('new')}>
            <Plus className="h-4 w-4" aria-hidden /> {tt('Add policy')}
          </Btn>
        )}
      </div>
      <ErrorNote msg={err} />
      {editing && (
        <Panel title={editing === 'new' ? tt('New policy') : tx('Edit {0}', editing.name)}>
          <PolicyForm
            editing={editing === 'new' ? null : editing}
            onSaved={() => {
              setEditing(null);
              void load();
            }}
            onCancel={() => setEditing(null)}
          />
        </Panel>
      )}
      {!list ? (
        <Loading />
      ) : list.length === 0 ? (
        <Panel>
          <p className="p-4 text-sm text-ink-soft">{tt('No policies yet. The first one you add becomes the default.')}</p>
        </Panel>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((p) => (
            <Panel
              key={p.id}
              title={
                <span className="flex items-center gap-2">
                  {p.name} {p.isDefault && <Tag tone="brand">{tt('Default')}</Tag>}
                </span>
              }
              actions={
                manage && (
                  <div className="flex gap-1">
                    <Btn size="sm" variant="ghost" onClick={() => setEditing(p)} aria-label={tt('Edit {0}', p.name)}>
                      <Pencil className="h-4 w-4" aria-hidden />
                    </Btn>
                    {!p.isDefault && (
                      <Btn size="sm" variant="ghost" onClick={() => void remove(p)} aria-label={tt('Remove {0}', p.name)}>
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </Btn>
                    )}
                  </div>
                )
              }
            >
              <div className="space-y-2 p-4 text-sm">
                {p.description && <p className="text-ink-soft">{p.description}</p>}
                <p>
                  <span className="font-semibold">{tt('Products:')}</span> {p.products.map(label).join(', ')}
                </p>
                <p>
                  <span className="font-semibold">{tt('Cabin:')}</span> {p.maxCabin ? tx('up to {0}', CABIN_LABELS[p.maxCabin]) : tt('any')} · <span className="font-semibold">{tt('Hotels:')}</span> {p.maxHotelStars ? tx('up to {0} stars', p.maxHotelStars) : tt('any')} ·{' '}
                  <span className="font-semibold">{tt('Book ahead:')}</span> {p.minLeadDays != null ? tx('{0} days', p.minLeadDays) : tt('no minimum')}
                </p>
                <p>
                  <span className="font-semibold">{tt('Price caps:')}</span>{' '}
                  {Object.keys(p.priceCaps).length
                    ? Object.entries(p.priceCaps)
                        .map(([k, v]) => `${tt(PRODUCT_LABELS[k as keyof typeof PRODUCT_LABELS])} ${npr(v!)}`)
                        .join(' · ')
                    : tt('none')}
                </p>
                <p className="text-xs text-ink-faint">{tx('{0} employee(s) on this policy', p.employees)}</p>
              </div>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
