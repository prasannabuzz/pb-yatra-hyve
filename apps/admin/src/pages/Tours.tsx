import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus, Trash2, Users } from 'lucide-react';
import {
  MAX_TOUR_TRAVELLERS,
  TOUR_CATEGORIES,
  TOUR_CATEGORY_LABELS,
  TOUR_DEPARTURE_STATUS_LABELS,
  TOUR_DIFFICULTIES,
  TOUR_DIFFICULTY_LABELS,
  TOUR_PACKAGE_STATUS_LABELS,
  tourDurationLabel,
  type TourDepartureAdmin,
  type TourDepartureInput,
  type TourDepartureStatus,
  type TourItineraryDay,
  type TourPackageAdmin,
  type TourPackageInput,
  type TourPackageStatus,
} from '@yatrahyve/shared';
import { d, get, npr, post, put } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Panel, Tabs, Tag } from '../ui';

/**
 * Operations → Tours and activities (6.5). Packages run by YatraHyve or a partner operator, each with an itinerary,
 * inclusions and dated departures (capacity and prices). Photos and marketing copy live in the CMS (a `tour` entry
 * with the same package code). Places are held while a customer pays and confirmed straight after payment.
 */

const input = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';
const area = 'w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none';
const STATUS_TONE = { DRAFT: 'neutral', PUBLISHED: 'success', ARCHIVED: 'warning' } as const;
const DEP_TONE = { OPEN: 'success', CLOSED: 'warning', CANCELLED: 'danger' } as const;

function F({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block text-sm ${className ?? ''}`}>
      <span className="mb-1 block font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-faint">{hint}</span>}
    </label>
  );
}

type Pkg = { package: TourPackageAdmin; departures: TourDepartureAdmin[] };

// ---------------------------------------------------------------- list

export function ToursPage() {
  const { can } = useAdmin();
  const nav = useNavigate();
  const [status, setStatus] = useState<'ALL' | TourPackageStatus>('ALL');
  const [rows, setRows] = useState<TourPackageAdmin[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => {
    setRows(null);
    get<{ packages: TourPackageAdmin[] }>(`/tours/packages${status === 'ALL' ? '' : `?status=${status}`}`)
      .then((r) => setRows(r.packages))
      .catch((e) => setErr(e.message));
  }, [status]);
  useEffect(load, [load]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tours and activities"
        subtitle="Packages run by YatraHyve or a partner operator. Add departures with a capacity and prices; places are held while the customer pays and confirmed straight after. Photos and marketing copy are added in the CMS with the same package code."
        actions={can('tour.manage') ? <Btn onClick={() => setCreating(true)}><Plus className="h-4 w-4" /> New package</Btn> : undefined}
      />
      <ErrorNote msg={err} />
      <Tabs
        value={status}
        onChange={setStatus}
        tabs={[{ value: 'ALL', label: 'All' }, { value: 'PUBLISHED', label: 'On sale' }, { value: 'DRAFT', label: 'Draft' }, { value: 'ARCHIVED', label: 'Archived' }]}
      />
      <Panel flush>
        {!rows ? (
          <Loading />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(r) => r.id}
            onRowClick={(r) => nav(`/tours/${r.id}`)}
            cardTitle={(r) => r.title}
            empty={<EmptyNote>No packages yet.</EmptyNote>}
            columns={[
              {
                key: 't',
                label: 'Package',
                render: (r) => (
                  <span>
                    <span className="font-semibold">{r.title}</span>{' '}
                    {r.sample && <Tag tone="warning">Sample</Tag>}
                    <span className="block font-mono text-xs text-ink-faint">{r.code}</span>
                  </span>
                ),
                sort: (r) => r.title,
              },
              { key: 'c', label: 'Kind', render: (r) => `${TOUR_CATEGORY_LABELS[r.category]} · ${tourDurationLabel(r)}` },
              { key: 'd', label: 'Where', render: (r) => r.destination, sort: (r) => r.destination },
              { key: 'o', label: 'Operator', render: (r) => (<span>{r.operatorName} <span className="text-xs text-ink-faint">{r.operatorKind === 'OWN' ? 'own' : 'partner'}</span></span>) },
              { key: 'u', label: 'Open departures', className: 'text-right', render: (r) => <span className="tabular">{r.upcomingDepartures}</span>, sort: (r) => r.upcomingDepartures },
              { key: 'm', label: 'CMS content', render: (r) => (r.hasContent ? <Tag tone="success">Yes</Tag> : <Tag>None</Tag>) },
              { key: 's', label: 'Status', render: (r) => <Tag tone={STATUS_TONE[r.status]}>{TOUR_PACKAGE_STATUS_LABELS[r.status]}</Tag> },
            ]}
          />
        )}
      </Panel>
      {creating && (
        <PackageEditor
          initial={null}
          onClose={() => setCreating(false)}
          onSaved={(p) => {
            setCreating(false);
            nav(`/tours/${p.package.id}`);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- package editor

const blankPackage: TourPackageInput = {
  code: '',
  slug: '',
  title: '',
  category: 'TOUR',
  destination: '',
  region: null,
  country: 'NP',
  durationDays: 1,
  durationHours: null,
  difficulty: null,
  summary: '',
  operatorKind: 'OWN',
  operatorName: 'YatraHyve',
  operatorPhone: null,
  operatorEmail: null,
  meetingPoint: '',
  startTime: '07:00',
  minAge: 0,
  maxTravellers: MAX_TOUR_TRAVELLERS,
  itinerary: [{ day: 1, title: '', description: '', overnight: null, meals: null }],
  inclusions: [],
  exclusions: [],
  guideAvailable: false,
  guidePrice: null,
  guideNote: null,
  cancelFreeDays: 7,
  cancelChargePercent: 50,
};
const toInput = (p: TourPackageAdmin): TourPackageInput => {
  const { id: _i, status: _s, sample: _sa, upcomingDepartures: _u, hasContent: _h, createdAt: _c, updatedAt: _up, ...rest } = p;
  return rest;
};
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const opt = (s: string) => (s.trim() ? s.trim() : null);

function PackageEditor({ initial, onClose, onSaved }: { initial: TourPackageAdmin | null; onClose: () => void; onSaved: (p: Pkg) => void }) {
  const [f, setF] = useState<TourPackageInput>(initial ? toInput(initial) : blankPackage);
  const [inc, setInc] = useState((initial?.inclusions ?? []).join('\n'));
  const [exc, setExc] = useState((initial?.exclusions ?? []).join('\n'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (v: Partial<TourPackageInput>) => setF((x) => ({ ...x, ...v }));
  const setDay = (i: number, v: Partial<TourItineraryDay>) => set({ itinerary: f.itinerary.map((x, j) => (j === i ? { ...x, ...v } : x)) });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const body: TourPackageInput = { ...f, code: f.code.trim().toUpperCase(), slug: f.slug.trim() || slugify(f.title), inclusions: lines(inc), exclusions: lines(exc) };
      onSaved(initial ? await put<Pkg>(`/tours/packages/${initial.id}`, body) : await post<Pkg>('/tours/packages', body));
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={initial ? `Edit ${initial.title}` : 'New tour package'}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn type="submit" form="tour-pkg" loading={busy}>
            {initial ? 'Save' : 'Create as draft'}
          </Btn>
        </div>
      }
    >
      <form id="tour-pkg" onSubmit={save} className="space-y-4">
        <ErrorNote msg={err} />
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Title">
            <input className={input} required maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} />
          </F>
          <F label="Package code" hint="Links the CMS content. Locked once the package has bookings.">
            <input className={`${input} font-mono uppercase`} required maxLength={40} value={f.code} onChange={(e) => set({ code: e.target.value })} />
          </F>
          <F label="Web address" hint={`/tours/${f.slug || slugify(f.title) || '…'}`}>
            <input className={input} maxLength={80} value={f.slug} placeholder={slugify(f.title)} onChange={(e) => set({ slug: e.target.value })} />
          </F>
          <F label="Kind">
            <select className={input} value={f.category} onChange={(e) => set({ category: e.target.value as TourPackageInput['category'] })}>
              {TOUR_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {TOUR_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </F>
          <F label="Destination">
            <input className={input} required maxLength={80} value={f.destination} onChange={(e) => set({ destination: e.target.value })} />
          </F>
          <F label="Region (optional)">
            <input className={input} maxLength={80} value={f.region ?? ''} onChange={(e) => set({ region: opt(e.target.value) })} />
          </F>
          <F label="Days">
            <input className={input} type="number" min={1} max={60} required value={f.durationDays} onChange={(e) => set({ durationDays: Number(e.target.value) })} />
          </F>
          <F label="Hours (short activities)" hint="Leave empty for full days. Hours mean a 1-day activity.">
            <input className={input} type="number" min={1} max={23} value={f.durationHours ?? ''} onChange={(e) => set({ durationHours: e.target.value ? Number(e.target.value) : null })} />
          </F>
          <F label="Difficulty">
            <select className={input} value={f.difficulty ?? ''} onChange={(e) => set({ difficulty: (e.target.value || null) as TourPackageInput['difficulty'] })}>
              <option value="">Not stated</option>
              {TOUR_DIFFICULTIES.map((x) => (
                <option key={x} value={x}>
                  {TOUR_DIFFICULTY_LABELS[x]}
                </option>
              ))}
            </select>
          </F>
          <F label="Start time" hint="A departure can override it.">
            <input className={input} type="time" required value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </F>
        </div>
        <F label="Summary" hint="One or two sentences for lists and the booking page.">
          <textarea className={area} rows={2} required maxLength={400} value={f.summary} onChange={(e) => set({ summary: e.target.value })} />
        </F>
        <F label="Meeting point">
          <input className={input} required maxLength={200} value={f.meetingPoint} onChange={(e) => set({ meetingPoint: e.target.value })} />
        </F>

        <fieldset className="space-y-3 rounded-lg border border-line p-3">
          <legend className="px-1 text-sm font-bold text-ink">Operator</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Run by">
              <select className={input} value={f.operatorKind} onChange={(e) => set({ operatorKind: e.target.value as TourPackageInput['operatorKind'], operatorName: e.target.value === 'OWN' ? 'YatraHyve' : f.operatorName })}>
                <option value="OWN">YatraHyve</option>
                <option value="PARTNER">A partner operator</option>
              </select>
            </F>
            <F label="Operator name" hint="On the voucher.">
              <input className={input} required maxLength={120} value={f.operatorName} onChange={(e) => set({ operatorName: e.target.value })} />
            </F>
            <F label="Operator phone">
              <input className={input} maxLength={30} value={f.operatorPhone ?? ''} onChange={(e) => set({ operatorPhone: opt(e.target.value) })} />
            </F>
            <F label="Operator email" hint="For the manifest; not shown to customers.">
              <input className={input} type="email" maxLength={200} value={f.operatorEmail ?? ''} onChange={(e) => set({ operatorEmail: opt(e.target.value) })} />
            </F>
          </div>
        </fieldset>

        <fieldset className="space-y-3 rounded-lg border border-line p-3">
          <legend className="px-1 text-sm font-bold text-ink">Itinerary</legend>
          {f.itinerary.map((x, i) => (
            <div key={i} className="grid gap-2 rounded-lg bg-mist/60 p-3 sm:grid-cols-[4rem_1fr_auto]">
              <F label="Day">
                <input className={input} type="number" min={1} max={60} value={x.day} onChange={(e) => setDay(i, { day: Number(e.target.value) })} />
              </F>
              <F label="Title">
                <input className={input} required maxLength={120} value={x.title} onChange={(e) => setDay(i, { title: e.target.value })} />
              </F>
              <div className="flex items-end">
                <Btn type="button" variant="ghost" size="sm" aria-label={`Remove day ${x.day}`} disabled={f.itinerary.length === 1} onClick={() => set({ itinerary: f.itinerary.filter((_, j) => j !== i) })}>
                  <Trash2 className="h-4 w-4" />
                </Btn>
              </div>
              <F label="What happens" className="sm:col-span-3">
                <textarea className={area} rows={2} required maxLength={1000} value={x.description} onChange={(e) => setDay(i, { description: e.target.value })} />
              </F>
              <F label="Overnight">
                <input className={input} maxLength={120} value={x.overnight ?? ''} onChange={(e) => setDay(i, { overnight: opt(e.target.value) })} />
              </F>
              <F label="Meals" className="sm:col-span-2">
                <input className={input} maxLength={120} value={x.meals ?? ''} onChange={(e) => setDay(i, { meals: opt(e.target.value) })} />
              </F>
            </div>
          ))}
          <Btn type="button" variant="secondary" size="sm" onClick={() => set({ itinerary: [...f.itinerary, { day: Math.min(60, (f.itinerary.at(-1)?.day ?? 0) + 1), title: '', description: '', overnight: null, meals: null }] })}>
            <Plus className="h-4 w-4" /> Add a day
          </Btn>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Included" hint="One per line.">
            <textarea className={area} rows={4} value={inc} onChange={(e) => setInc(e.target.value)} />
          </F>
          <F label="Not included" hint="One per line.">
            <textarea className={area} rows={4} value={exc} onChange={(e) => setExc(e.target.value)} />
          </F>
        </div>

        <fieldset className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-bold text-ink">Travellers, guide and cancellation</legend>
          <F label="Minimum age">
            <input className={input} type="number" min={0} max={80} value={f.minAge} onChange={(e) => set({ minAge: Number(e.target.value) })} />
          </F>
          <F label="Travellers per booking">
            <input className={input} type="number" min={1} max={MAX_TOUR_TRAVELLERS} value={f.maxTravellers} onChange={(e) => set({ maxTravellers: Number(e.target.value) })} />
          </F>
          <label className="flex items-center gap-2 text-sm font-semibold text-ink sm:col-span-2">
            <input type="checkbox" checked={f.guideAvailable} onChange={(e) => set({ guideAvailable: e.target.checked, guidePrice: e.target.checked ? f.guidePrice : null })} /> A private guide can be added (one price per booking)
          </label>
          {f.guideAvailable && (
            <>
              <F label="Guide price (NPR)">
                <input className={input} type="number" min={1} required value={f.guidePrice ?? ''} onChange={(e) => set({ guidePrice: e.target.value ? Number(e.target.value) : null })} />
              </F>
              <F label="Guide note">
                <input className={input} maxLength={200} value={f.guideNote ?? ''} onChange={(e) => set({ guideNote: opt(e.target.value) })} />
              </F>
            </>
          )}
          <F label="Free cancellation until (days before)" hint="0: no free period.">
            <input className={input} type="number" min={0} max={90} value={f.cancelFreeDays} onChange={(e) => set({ cancelFreeDays: Number(e.target.value) })} />
          </F>
          <F label="Charge after that (% of the tour price)">
            <input className={input} type="number" min={0} max={100} value={f.cancelChargePercent} onChange={(e) => set({ cancelChargePercent: Number(e.target.value) })} />
          </F>
        </fieldset>
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------- package detail

export function TourPackagePage() {
  const { id = '' } = useParams();
  const { can } = useAdmin();
  const [data, setData] = useState<Pkg | null>(null);
  const [past, setPast] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [dep, setDep] = useState<TourDepartureAdmin | 'new' | null>(null);
  const [manifest, setManifest] = useState<TourDepartureAdmin | null>(null);
  const load = useCallback(() => {
    get<Pkg>(`/tours/packages/${id}${past ? '?past=1' : ''}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [id, past]);
  useEffect(load, [load]);
  const manage = can('tour.manage');

  const status = async (s: TourPackageStatus) => {
    setErr(null);
    try {
      setData(await put<Pkg>(`/tours/packages/${id}/status`, { status: s }));
      setMsg(s === 'PUBLISHED' ? 'The package is on sale.' : s === 'ARCHIVED' ? 'The package is archived: it is no longer shown or sold.' : 'The package is back to draft: it is no longer shown or sold.');
    } catch (x) {
      setErr((x as Error).message);
    }
  };
  const depStatus = async (x: TourDepartureAdmin, s: TourDepartureStatus) => {
    setErr(null);
    try {
      await put(`/tours/departures/${x.id}/status`, { status: s });
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  if (!data) return err ? <ErrorNote msg={err} /> : <Loading />;
  const p = data.package;
  return (
    <div className="space-y-5">
      <PageHeader
        title={p.title}
        crumbs={[['Tours and activities', '/tours'], [p.code]]}
        subtitle={`${TOUR_CATEGORY_LABELS[p.category]} · ${p.destination} · ${tourDurationLabel(p)} · run by ${p.operatorName}`}
        actions={
          manage ? (
            <div className="flex flex-wrap gap-2">
              <Btn variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Btn>
              {p.status !== 'PUBLISHED' && <Btn onClick={() => void status('PUBLISHED')}>Put on sale</Btn>}
              {p.status === 'PUBLISHED' && (
                <Btn variant="secondary" onClick={() => void status('DRAFT')}>
                  Take off sale
                </Btn>
              )}
              {p.status !== 'ARCHIVED' && (
                <Btn variant="ghost" onClick={() => void status('ARCHIVED')}>
                  Archive
                </Btn>
              )}
            </div>
          ) : undefined
        }
      />
      <ErrorNote msg={err} />
      {msg && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {msg}
        </div>
      )}
      {p.sample && <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">Sample package (test inventory, outside production only). Customers see it marked as a sample.</div>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel
          title="Departures"
          actions={
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-ink-soft">
                <input type="checkbox" checked={past} onChange={(e) => setPast(e.target.checked)} /> Show the last 90 days
              </label>
              {manage && (
                <Btn size="sm" onClick={() => setDep('new')}>
                  <Plus className="h-4 w-4" /> Add departure
                </Btn>
              )}
            </div>
          }
          flush
        >
          <DataTable
            rows={data.departures}
            rowKey={(r) => r.id}
            cardTitle={(r) => d(r.departureDate)}
            empty={<EmptyNote>No departures yet. Add one to put dates on sale.</EmptyNote>}
            columns={[
              { key: 'd', label: 'Date', render: (r) => (<span><span className="font-semibold">{d(r.departureDate)}</span> <span className="text-xs text-ink-faint">{r.startTime}</span></span>), sort: (r) => r.departureDate },
              { key: 'p', label: 'Adult / child', render: (r) => (<span className="tabular">{npr(r.adultPrice)} / {r.childPrice === null ? 'adults only' : npr(r.childPrice)}{r.groupMinSize ? <span className="block text-xs text-ink-faint">{r.groupMinSize}+: {npr(r.groupAdultPrice)}</span> : null}</span>) },
              { key: 'c', label: 'Sold / held / left', className: 'text-right', render: (r) => <span className="tabular">{r.confirmed} / {r.held} / <b>{r.placesLeft}</b> of {r.capacity}</span> },
              { key: 's', label: 'Status', render: (r) => <Tag tone={DEP_TONE[r.status]}>{TOUR_DEPARTURE_STATUS_LABELS[r.status]}</Tag> },
              {
                key: 'a',
                label: '',
                render: (r) => (
                  <div className="flex flex-wrap justify-end gap-1">
                    {can('booking.view') && (
                      <Btn size="sm" variant="ghost" onClick={() => setManifest(r)}>
                        <Users className="h-4 w-4" /> {r.bookings}
                      </Btn>
                    )}
                    {manage && r.status !== 'CANCELLED' && (
                      <>
                        <Btn size="sm" variant="secondary" onClick={() => setDep(r)}>
                          Edit
                        </Btn>
                        <Btn size="sm" variant="ghost" onClick={() => void depStatus(r, r.status === 'OPEN' ? 'CLOSED' : 'OPEN')}>
                          {r.status === 'OPEN' ? 'Close' : 'Reopen'}
                        </Btn>
                        {r.bookings === 0 && (
                          <Btn size="sm" variant="ghost" onClick={() => void depStatus(r, 'CANCELLED')}>
                            Cancel
                          </Btn>
                        )}
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </Panel>
        <div className="space-y-5">
          <Panel title="Package">
            <KV
              cols={1}
              items={[
                ['Status', <Tag tone={STATUS_TONE[p.status]}>{TOUR_PACKAGE_STATUS_LABELS[p.status]}</Tag>],
                ['Web address', <span className="font-mono text-xs">/tours/{p.slug}</span>],
                ['Meeting point', `${p.meetingPoint}, ${p.startTime}`],
                ['Travellers', `Up to ${p.maxTravellers} per booking${p.minAge ? `, from age ${p.minAge}` : ''}`],
                ['Private guide', p.guideAvailable ? `${npr(p.guidePrice)}${p.guideNote ? ` · ${p.guideNote}` : ''}` : 'Not offered'],
                ['Cancellation', `${p.cancelFreeDays ? `Free until ${p.cancelFreeDays} days before; then ` : ''}${p.cancelChargePercent}% charge`],
                ['Operator', `${p.operatorName}${p.operatorPhone ? ` · ${p.operatorPhone}` : ''}`],
                ['CMS content', p.hasContent ? 'Published' : 'None yet: add a "Tour" entry in the CMS with this code'],
              ]}
            />
          </Panel>
          <Panel title="Itinerary">
            <ol className="space-y-2 text-sm">
              {p.itinerary.map((x) => (
                <li key={`${x.day}-${x.title}`}>
                  <span className="font-semibold">Day {x.day}: {x.title}</span>
                  <span className="block text-ink-soft">{x.description}</span>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>
      {editing && (
        <PackageEditor
          initial={p}
          onClose={() => setEditing(false)}
          onSaved={(x) => {
            setEditing(false);
            setData(x);
            setMsg('Saved.');
          }}
        />
      )}
      {dep && (
        <DepartureEditor
          packageId={p.id}
          initial={dep === 'new' ? null : dep}
          onClose={() => setDep(null)}
          onSaved={() => {
            setDep(null);
            load();
          }}
        />
      )}
      {manifest && <Manifest dep={manifest} onClose={() => setManifest(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- departures

function DepartureEditor({ packageId, initial, onClose, onSaved }: { packageId: string; initial: TourDepartureAdmin | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    departureDate: initial?.departureDate ?? '',
    startTime: initial?.startTime ?? '07:00',
    capacity: String(initial?.capacity ?? 12),
    adultPrice: String(initial?.adultPrice ?? ''),
    childPrice: initial?.childPrice == null ? '' : String(initial.childPrice),
    groupMinSize: initial?.groupMinSize == null ? '' : String(initial.groupMinSize),
    groupAdultPrice: initial?.groupAdultPrice == null ? '' : String(initial.groupAdultPrice),
    note: initial?.note ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (v: Partial<typeof f>) => setF((x) => ({ ...x, ...v }));
  const num = (s: string) => (s.trim() === '' ? null : Number(s));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const body: TourDepartureInput = {
      departureDate: f.departureDate,
      startTime: f.startTime,
      capacity: Number(f.capacity),
      adultPrice: Number(f.adultPrice),
      childPrice: num(f.childPrice),
      groupMinSize: num(f.groupMinSize),
      groupAdultPrice: num(f.groupAdultPrice),
      note: f.note.trim() || null,
    };
    try {
      if (initial) await put(`/tours/departures/${initial.id}`, body);
      else await post(`/tours/packages/${packageId}/departures`, body);
      onSaved();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const used = initial ? initial.confirmed + initial.held : 0;

  return (
    <Drawer
      open
      onClose={onClose}
      title={initial ? `Departure ${d(initial.departureDate)}` : 'New departure'}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn type="submit" form="tour-dep" loading={busy}>
            Save
          </Btn>
        </div>
      }
    >
      <form id="tour-dep" onSubmit={save} className="space-y-4">
        <ErrorNote msg={err} />
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Date" hint={initial?.bookings ? 'Can’t change: the departure has bookings.' : undefined}>
            <input className={input} type="date" required disabled={!!initial?.bookings} value={f.departureDate} onChange={(e) => set({ departureDate: e.target.value })} />
          </F>
          <F label="Start time">
            <input className={input} type="time" required value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </F>
          <F label="Capacity (places)" hint={used ? `At least ${used}: sold and held places.` : undefined}>
            <input className={input} type="number" min={Math.max(1, used)} max={500} required value={f.capacity} onChange={(e) => set({ capacity: e.target.value })} />
          </F>
          <F label="Adult price (NPR)" hint="What the operator charges per adult; our pricing rules and fee are added.">
            <input className={input} type="number" min={1} step="0.01" required value={f.adultPrice} onChange={(e) => set({ adultPrice: e.target.value })} />
          </F>
          <F label="Child price (NPR)" hint="Empty: adults only.">
            <input className={input} type="number" min={0} step="0.01" value={f.childPrice} onChange={(e) => set({ childPrice: e.target.value })} />
          </F>
          <div />
          <F label="Group size" hint="Optional: with the group price.">
            <input className={input} type="number" min={2} max={MAX_TOUR_TRAVELLERS} value={f.groupMinSize} onChange={(e) => set({ groupMinSize: e.target.value })} />
          </F>
          <F label="Group price per adult (NPR)" hint="Below the adult price.">
            <input className={input} type="number" min={1} step="0.01" value={f.groupAdultPrice} onChange={(e) => set({ groupAdultPrice: e.target.value })} />
          </F>
        </div>
        <F label="Note for Operations (optional)">
          <input className={input} maxLength={300} value={f.note} onChange={(e) => set({ note: e.target.value })} />
        </F>
      </form>
    </Drawer>
  );
}

type ManifestView = {
  departure: TourDepartureAdmin;
  bookings: { reference: string; status: string; statusLabel: string; channel: string; contact: { name: string; email: string; phone: string }; guide: boolean; confirmation: string | null; travellers: { name: string; type: string; age: number | null; nationality: string | null }[] }[];
};

function Manifest({ dep, onClose }: { dep: TourDepartureAdmin; onClose: () => void }) {
  const [m, setM] = useState<ManifestView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<ManifestView>(`/tours/departures/${dep.id}/manifest`)
      .then(setM)
      .catch((e) => setErr(e.message));
  }, [dep.id]);
  return (
    <Drawer open onClose={onClose} title={`Manifest · ${d(dep.departureDate)} ${dep.startTime}`}>
      <ErrorNote msg={err} />
      {!m ? (
        <Loading />
      ) : m.bookings.length === 0 ? (
        <EmptyNote>No bookings on this departure.</EmptyNote>
      ) : (
        <ul className="space-y-3">
          {m.bookings.map((b) => (
            <li key={b.reference} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link to={`/bookings/${b.reference}`} className="font-mono font-bold text-brand-700 hover:underline">
                  {b.reference}
                </Link>
                <span className="flex gap-1">
                  {b.channel === 'B2B' && <Tag>Agency</Tag>}
                  <Tag tone={b.status === 'TICKETED' ? 'success' : ['CANCELLED', 'EXPIRED', 'REFUNDED'].includes(b.status) ? 'neutral' : 'warning'}>{b.statusLabel}</Tag>
                </span>
              </div>
              <p className="text-ink-soft">
                {b.contact.name} · {b.contact.phone}
                {b.guide ? ' · private guide' : ''}
                {b.confirmation ? ` · ${b.confirmation}` : ''}
              </p>
              <ul className="mt-1 list-disc pl-5 text-ink">
                {b.travellers.map((t, i) => (
                  <li key={i}>
                    {t.name} <span className="text-xs text-ink-faint">{t.type === 'CHILD' ? `child${t.age !== null ? `, ${t.age}` : ''}` : 'adult'}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}
