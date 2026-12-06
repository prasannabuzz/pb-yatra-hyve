import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2, UserRound } from 'lucide-react';
import {
  RENTAL_CATEGORIES,
  RENTAL_CATEGORY_DEFAULTS,
  RENTAL_CATEGORY_LABELS,
  RENTAL_PLACES,
  rentalTermsSummary,
  type RentalCategory,
  type RentalFleetInput,
  type RentalManifestRow,
  type RentalPartnerAdmin,
  type RentalPartnerInput,
} from '@yatrahyve/shared';
import { d, get, npr, post, put } from '../api';
import { useAdmin } from '../context';
import { addDaysISO } from '../lib/dates';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, Tabs, Tag } from '../ui';

/**
 * Operations → Vehicle rentals (6.7). Partner companies without an API: their fleets (vehicles by category, how many a
 * day, day rate, per-km rate, minimum fare), where they pick up, the driver's terms and cancellation terms. The
 * manifest lists upcoming rentals; the driver and vehicle the partner sends are recorded here and sent to the customer.
 */

const input = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';
const area = 'w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none';
const nepalToday = () => new Date(Date.now() + 345 * 60_000).toISOString().slice(0, 10);

function F({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block text-sm ${className ?? ''}`}>
      <span className="mb-1 block font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-faint">{hint}</span>}
    </label>
  );
}

type Tab = 'manifest' | 'partners';

export function RentalsPage() {
  const [tab, setTab] = useState<Tab>('manifest');
  return (
    <div className="space-y-5">
      <PageHeader
        title="Vehicle rentals"
        subtitle="Cars and vans with a driver from partner companies. Partners without an API are managed here: their fleets, prices and terms. The manifest lists upcoming rentals; record the driver the partner sends and the customer is told."
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'manifest', label: 'Upcoming rentals' },
          { value: 'partners', label: 'Partners and fleets' },
        ]}
      />
      {tab === 'manifest' ? <Manifest /> : <Partners />}
    </div>
  );
}

// ---------------------------------------------------------------- manifest

function Manifest() {
  const { can } = useAdmin();
  const [from, setFrom] = useState(nepalToday);
  const [to, setTo] = useState(() => addDaysISO(nepalToday(), 7));
  const [rows, setRows] = useState<RentalManifestRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [assigning, setAssigning] = useState<RentalManifestRow | null>(null);
  const load = useCallback(() => {
    setRows(null);
    setErr(null);
    get<{ rows: RentalManifestRow[] }>(`/rentals/manifest?from=${from}&to=${to}`)
      .then((r) => setRows(r.rows))
      .catch((e) => setErr(e.message));
  }, [from, to]);
  useEffect(load, [load]);

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <F label="Pickups from">
          <input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} />
        </F>
        <F label="to">
          <input type="date" className={input} min={from} value={to} onChange={(e) => setTo(e.target.value)} />
        </F>
      </div>
      <ErrorNote msg={err} />
      <Panel flush>
        {!rows ? (
          <Loading />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(r) => r.reference}
            cardTitle={(r) => `${r.pickup} → ${r.dropoff}`}
            empty={<EmptyNote>No rentals pick up in these days.</EmptyNote>}
            columns={[
              {
                key: 'w',
                label: 'Pickup',
                render: (r) => (
                  <span>
                    <span className="font-semibold">{d(r.pickupDate)}</span> {r.pickupTime}
                    {r.kind === 'HIRE' && r.endDate !== r.pickupDate && <span className="block text-xs text-ink-faint">to {d(r.endDate)}</span>}
                  </span>
                ),
                sort: (r) => `${r.pickupDate} ${r.pickupTime}`,
              },
              {
                key: 'b',
                label: 'Booking',
                render: (r) => (
                  <span>
                    <Link to={`/bookings/${r.reference}`} className="font-mono font-semibold text-brand-700 hover:underline">
                      {r.reference}
                    </Link>{' '}
                    {r.testInventory ? <Tag tone="warning">Test</Tag> : r.sample ? <Tag tone="warning">Sample</Tag> : null}
                    <span className="block text-xs text-ink-faint">{r.statusLabel}</span>
                  </span>
                ),
              },
              {
                key: 't',
                label: 'Trip',
                render: (r) => (
                  <span>
                    {r.pickup} → {r.dropoff}
                    <span className="block text-xs text-ink-faint">
                      {r.pickupAddress}
                      {r.flightNumber ? ` · flight ${r.flightNumber}` : ''}
                    </span>
                  </span>
                ),
              },
              {
                key: 'p',
                label: 'Passenger',
                render: (r) => (
                  <span>
                    {r.leadTraveller}
                    <span className="block text-xs text-ink-faint">
                      {r.phone} · {r.passengers} pax
                    </span>
                  </span>
                ),
              },
              { key: 'v', label: 'Partner and vehicle', render: (r) => (<span>{r.partnerName}<span className="block text-xs text-ink-faint">{RENTAL_CATEGORY_LABELS[r.category]} · {r.vehicle}</span></span>), sort: (r) => r.partnerName },
              {
                key: 'd',
                label: 'Driver',
                render: (r) =>
                  r.driver ? (
                    <span>
                      {r.driver.name}
                      <span className="block text-xs text-ink-faint">
                        {[r.driver.phone, r.driver.vehicleNumber].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  ) : (
                    <Tag tone="warning">Not yet</Tag>
                  ),
              },
              {
                key: 'a',
                label: '',
                className: 'text-right',
                hideOnCard: false,
                render: (r) =>
                  can('rental.manage') && r.status === 'TICKETED' ? (
                    <Btn size="sm" variant="secondary" onClick={() => setAssigning(r)}>
                      <UserRound className="h-4 w-4" /> {r.driver ? 'Change driver' : 'Assign driver'}
                    </Btn>
                  ) : null,
              },
            ]}
          />
        )}
      </Panel>
      {assigning && (
        <DriverDrawer
          row={assigning}
          onClose={() => setAssigning(null)}
          onSaved={() => {
            setAssigning(null);
            load();
          }}
        />
      )}
    </>
  );
}

function DriverDrawer({ row, onClose, onSaved }: { row: RentalManifestRow; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: row.driver?.name ?? '', phone: row.driver?.phone ?? '', vehicleNumber: row.driver?.vehicleNumber ?? '', notify: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await put(`/rentals/bookings/${row.reference}/driver`, f);
      onSaved();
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
      title={`Driver for ${row.reference}`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn type="submit" form="rental-driver" loading={busy}>
            Save
          </Btn>
        </div>
      }
    >
      <form id="rental-driver" onSubmit={save} className="space-y-4">
        <ErrorNote msg={err} />
        <p className="text-sm text-ink-soft">
          {row.partnerName} · {row.vehicle} · {d(row.pickupDate)} at {row.pickupTime}, {row.pickup}
        </p>
        <F label="Driver’s name">
          <input className={input} required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </F>
        <F label="Driver’s phone" hint="Shown to the customer and on the voucher">
          <input className={input} required type="tel" placeholder="+9779800000000" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </F>
        <F label="Vehicle number plate">
          <input className={`${input} uppercase`} required maxLength={40} value={f.vehicleNumber} onChange={(e) => setF({ ...f, vehicleNumber: e.target.value })} />
        </F>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.notify} onChange={(e) => setF({ ...f, notify: e.target.checked })} /> Tell the customer now (email, and SMS when connected)
        </label>
        {(row.testInventory || row.sample) && <p className="text-xs text-marigold-700">This is a {row.testInventory ? 'test' : 'sample'} booking: no real vehicle is sent.</p>}
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------- partners

function Partners() {
  const { can } = useAdmin();
  const [rows, setRows] = useState<RentalPartnerAdmin[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<RentalPartnerAdmin | 'new' | null>(null);
  const load = useCallback(() => {
    setRows(null);
    get<{ partners: RentalPartnerAdmin[] }>('/rentals/partners')
      .then((r) => setRows(r.partners))
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const toggle = async (p: RentalPartnerAdmin) => {
    setErr(null);
    try {
      await put(`/rentals/partners/${p.id}/status`, { status: p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' });
      load();
    } catch (x) {
      setErr((x as Error).message);
    }
  };

  return (
    <>
      {can('rental.manage') && (
        <div className="flex justify-end">
          <Btn onClick={() => setEditing('new')}>
            <Plus className="h-4 w-4" /> New partner
          </Btn>
        </div>
      )}
      <ErrorNote msg={err} />
      <Panel flush>
        {!rows ? (
          <Loading />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(r) => r.id}
            onRowClick={can('rental.manage') ? (r) => setEditing(r) : undefined}
            cardTitle={(r) => r.name}
            empty={<EmptyNote>No rental partners yet.</EmptyNote>}
            columns={[
              {
                key: 'n',
                label: 'Partner',
                render: (r) => (
                  <span>
                    <span className="font-semibold">{r.name}</span> {r.sample && <Tag tone="warning">Sample</Tag>}
                    <span className="block font-mono text-xs text-ink-faint">{r.code}</span>
                  </span>
                ),
                sort: (r) => r.name,
              },
              { key: 'p', label: 'Picks up from', render: (r) => r.places.map((c) => RENTAL_PLACES.find((p) => p.code === c)?.name ?? c).join(', ') },
              {
                key: 'f',
                label: 'Fleet',
                render: (r) =>
                  r.fleet.length
                    ? r.fleet.map((f) => (
                        <span key={f.id} className={`block text-xs ${f.active ? '' : 'text-ink-faint line-through'}`}>
                          {f.vehicles} × {RENTAL_CATEGORY_LABELS[f.category]} · {npr(f.dayRate)}/day · {npr(f.perKmRate)}/km
                        </span>
                      ))
                    : '—',
              },
              { key: 'c', label: 'Cancellation', render: (r) => <span className="text-xs">{rentalTermsSummary(r.cancelFreeHours, r.cancelChargePercent).slice(0, 2).join(' ')}</span> },
              { key: 'u', label: 'Upcoming', className: 'text-right', render: (r) => <span className="tabular">{r.upcomingBookings}</span>, sort: (r) => r.upcomingBookings },
              {
                key: 's',
                label: 'Status',
                render: (r) => (
                  <span className="flex items-center gap-2">
                    <Tag tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status === 'ACTIVE' ? 'Active' : 'Inactive'}</Tag>
                    {can('rental.manage') && (
                      <button
                        type="button"
                        className="text-xs font-semibold text-brand-700 hover:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggle(r);
                        }}
                      >
                        {r.status === 'ACTIVE' ? 'Stop sales' : 'Start sales'}
                      </button>
                    )}
                  </span>
                ),
              },
            ]}
          />
        )}
      </Panel>
      {editing && (
        <PartnerEditor
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </>
  );
}

type PartnerForm = RentalPartnerInput & { fleet: RentalFleetInput[] };
const blankFleet = (category: RentalCategory): RentalFleetInput => ({
  category,
  ...RENTAL_CATEGORY_DEFAULTS[category],
  airCon: true,
  vehicles: 1,
  dayRate: category === 'SEDAN' ? 6000 : category === 'SUV' ? 9000 : category === 'VAN' ? 10000 : 14000,
  kmPerDay: 150,
  extraKmRate: category === 'SEDAN' ? 40 : 60,
  perKmRate: category === 'SEDAN' ? 45 : category === 'SUV' ? 65 : category === 'VAN' ? 70 : 95,
  minTransferFare: category === 'SEDAN' ? 1500 : 2500,
  nightAllowance: 1500,
  active: true,
});
const blankPartner: PartnerForm = {
  code: '',
  name: '',
  phone: null,
  email: null,
  places: ['KTM-CITY', 'KTM-AIRPORT'],
  driverHoursPerDay: 10,
  driverNote: null,
  inclusions: ['Driver', 'Fuel', 'Tolls'],
  exclusions: ['Parking and entry fees', 'National park and conservation area permits'],
  cancelFreeHours: 24,
  cancelChargePercent: 50,
  fleet: [blankFleet('SEDAN')],
};
const toForm = (p: RentalPartnerAdmin): PartnerForm => ({
  code: p.code,
  name: p.name,
  phone: p.phone,
  email: p.email,
  places: p.places,
  driverHoursPerDay: p.driverHoursPerDay,
  driverNote: p.driverNote,
  inclusions: p.inclusions,
  exclusions: p.exclusions,
  cancelFreeHours: p.cancelFreeHours,
  cancelChargePercent: p.cancelChargePercent,
  fleet: p.fleet.map(({ id: _i, upcoming: _u, ...f }) => f),
});
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const opt = (s: string) => (s.trim() ? s.trim() : null);

function PartnerEditor({ initial, onClose, onSaved }: { initial: RentalPartnerAdmin | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<PartnerForm>(initial ? toForm(initial) : blankPartner);
  const [inc, setInc] = useState(f.inclusions.join('\n'));
  const [exc, setExc] = useState(f.exclusions.join('\n'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (v: Partial<PartnerForm>) => setF((x) => ({ ...x, ...v }));
  const setFleet = (i: number, v: Partial<RentalFleetInput>) => set({ fleet: f.fleet.map((x, j) => (j === i ? { ...x, ...v } : x)) });
  const unused = RENTAL_CATEGORIES.filter((c) => !f.fleet.some((x) => x.category === c));
  const num = (v: string) => (v === '' ? 0 : Number(v));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const body = { ...f, code: f.code.trim().toUpperCase(), inclusions: lines(inc), exclusions: lines(exc) };
      if (initial) await put(`/rentals/partners/${initial.id}`, body);
      else await post('/rentals/partners', body);
      onSaved();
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
      title={initial ? `Edit ${initial.name}` : 'New rental partner'}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn type="submit" form="rental-partner" loading={busy}>
            {initial ? 'Save' : 'Create'}
          </Btn>
        </div>
      }
    >
      <form id="rental-partner" onSubmit={save} className="space-y-5">
        <ErrorNote msg={err} />
        {initial?.sample && <p className="rounded-lg bg-marigold-50 p-3 text-xs text-marigold-700">A sample partner: it is never on sale in production and its bookings send no vehicle.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Code" hint="3–40 capital letters, digits and dashes">
            <input className={`${input} font-mono uppercase`} required value={f.code} onChange={(e) => set({ code: e.target.value })} />
          </F>
          <F label="Company name">
            <input className={input} required maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} />
          </F>
          <F label="Phone" hint="Shown on the voucher">
            <input className={input} value={f.phone ?? ''} onChange={(e) => set({ phone: opt(e.target.value) })} />
          </F>
          <F label="Email" hint="For Operations only">
            <input className={input} type="email" value={f.email ?? ''} onChange={(e) => set({ email: opt(e.target.value) })} />
          </F>
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">Picks up from</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {RENTAL_PLACES.map((p) => (
              <label key={p.code} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={f.places.includes(p.code)} onChange={(e) => set({ places: e.target.checked ? [...f.places, p.code] : f.places.filter((c) => c !== p.code) })} /> {p.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-3">
          <F label="Driving hours a day" hint="On a hire">
            <input className={input} type="number" min={4} max={16} value={f.driverHoursPerDay} onChange={(e) => set({ driverHoursPerDay: num(e.target.value) })} />
          </F>
          <F label="Free cancellation until" hint="Hours before pickup; 0 for none">
            <input className={input} type="number" min={0} max={720} value={f.cancelFreeHours} onChange={(e) => set({ cancelFreeHours: num(e.target.value) })} />
          </F>
          <F label="Then the partner keeps" hint="% of the rental">
            <input className={input} type="number" min={0} max={100} value={f.cancelChargePercent} onChange={(e) => set({ cancelChargePercent: num(e.target.value) })} />
          </F>
        </div>
        <p className="text-xs text-ink-faint">{rentalTermsSummary(f.cancelFreeHours, f.cancelChargePercent).join(' ')}</p>
        <F label="About the driver (optional)" hint="Shown at checkout, e.g. ‘Drivers speak basic English’">
          <input className={input} maxLength={300} value={f.driverNote ?? ''} onChange={(e) => set({ driverNote: opt(e.target.value) })} />
        </F>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Included" hint="One per line">
            <textarea className={area} rows={4} value={inc} onChange={(e) => setInc(e.target.value)} />
          </F>
          <F label="Paid on the spot or not included" hint="One per line">
            <textarea className={area} rows={4} value={exc} onChange={(e) => setExc(e.target.value)} />
          </F>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">Fleet</h3>
            {unused.length > 0 && (
              <select className="h-9 rounded-lg border border-line-strong bg-white px-2 text-sm" value="" onChange={(e) => e.target.value && set({ fleet: [...f.fleet, blankFleet(e.target.value as RentalCategory)] })} aria-label="Add a vehicle category">
                <option value="">+ Add a category</option>
                {unused.map((c) => (
                  <option key={c} value={c}>
                    {RENTAL_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="space-y-3">
            {f.fleet.map((v, i) => {
              const upcoming = initial?.fleet.find((x) => x.category === v.category)?.upcoming ?? 0;
              return (
                <fieldset key={v.category} className="rounded-lg border border-line p-3">
                  <legend className="flex items-center gap-2 px-1 text-sm font-bold text-ink">
                    {RENTAL_CATEGORY_LABELS[v.category]}
                    {upcoming > 0 && <Tag tone="info">{upcoming} upcoming</Tag>}
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-4">
                    <F label="Vehicle" className="sm:col-span-2">
                      <input className={input} required maxLength={120} value={v.vehicle} onChange={(e) => setFleet(i, { vehicle: e.target.value })} />
                    </F>
                    <F label="Seats">
                      <input className={input} type="number" min={1} max={50} value={v.seats} onChange={(e) => setFleet(i, { seats: num(e.target.value) })} />
                    </F>
                    <F label="Bags">
                      <input className={input} type="number" min={0} max={60} value={v.bags} onChange={(e) => setFleet(i, { bags: num(e.target.value) })} />
                    </F>
                    <F label="Vehicles a day">
                      <input className={input} type="number" min={0} max={200} value={v.vehicles} onChange={(e) => setFleet(i, { vehicles: num(e.target.value) })} />
                    </F>
                    <F label="Day rate (NPR)">
                      <input className={input} type="number" min={0} value={v.dayRate} onChange={(e) => setFleet(i, { dayRate: num(e.target.value) })} />
                    </F>
                    <F label="Km a day included">
                      <input className={input} type="number" min={0} value={v.kmPerDay} onChange={(e) => setFleet(i, { kmPerDay: num(e.target.value) })} />
                    </F>
                    <F label="Extra km (NPR)" hint="Paid to the driver">
                      <input className={input} type="number" min={0} value={v.extraKmRate} onChange={(e) => setFleet(i, { extraKmRate: num(e.target.value) })} />
                    </F>
                    <F label="Per km (NPR)" hint="Transfers, empty returns">
                      <input className={input} type="number" min={0} value={v.perKmRate} onChange={(e) => setFleet(i, { perKmRate: num(e.target.value) })} />
                    </F>
                    <F label="Minimum transfer (NPR)">
                      <input className={input} type="number" min={0} value={v.minTransferFare} onChange={(e) => setFleet(i, { minTransferFare: num(e.target.value) })} />
                    </F>
                    <F label="Driver’s night allowance" hint="Each night on a hire">
                      <input className={input} type="number" min={0} value={v.nightAllowance} onChange={(e) => setFleet(i, { nightAllowance: num(e.target.value) })} />
                    </F>
                    <div className="flex items-end gap-3 pb-2">
                      <label className="flex items-center gap-1.5 text-sm">
                        <input type="checkbox" checked={v.airCon} onChange={(e) => setFleet(i, { airCon: e.target.checked })} /> AC
                      </label>
                      <label className="flex items-center gap-1.5 text-sm">
                        <input type="checkbox" checked={v.active} onChange={(e) => setFleet(i, { active: e.target.checked })} /> On sale
                      </label>
                      {upcoming === 0 && (
                        <button type="button" aria-label={`Remove ${RENTAL_CATEGORY_LABELS[v.category]}`} className="text-ink-faint hover:text-rhodo-600" onClick={() => set({ fleet: f.fleet.filter((_, j) => j !== i) })}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </fieldset>
              );
            })}
          </div>
        </div>
      </form>
    </Drawer>
  );
}
