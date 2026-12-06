import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  DISTRIBUTION_PRODUCTS,
  DISTRIBUTION_PRODUCT_LABELS,
  DISTRIBUTION_RELEASE_DAYS_MAX,
  type DistributionAgreementView,
  type DistributionProduct,
  type DistributionSalesRow,
  type DistributionStatus,
  type RentalAllotmentView,
  type TourAllotmentView,
} from '@yatrahyve/shared';
import { d, download, dt, get, npr, post, put } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Panel, Tabs, Tag } from '../ui';

/**
 * Operations → Distribution (7.4): agencies that sell YatraHyve's own tours and rental fleets at net rates. An
 * agreement sets a margin per product over the operator's price, is activated by a colleague (four eyes), and can keep
 * places or vehicles back for the distributor until a release date. Sales shows what each distributor sold.
 */

type Allotments = { tours: TourAllotmentView[]; rentals: RentalAllotmentView[] };
type Inventory = {
  departures: { id: string; date: string; startTime: string; capacity: number; code: string; title: string }[];
  fleets: { id: string; category: string; vehicle: string; vehicles: number; partner: string }[];
};
const field = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';
const nepalDay = (n = 0) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

const STATUS_TAG: Record<DistributionStatus, ReactNode> = {
  DRAFT: <Tag tone="neutral">Draft</Tag>,
  ACTIVE: <Tag tone="success">Active</Tag>,
  SUSPENDED: <Tag tone="warning">Suspended</Tag>,
  ENDED: <Tag tone="neutral">Ended</Tag>,
};

function Label({ htmlFor, children }: { htmlFor: string; children: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-xs font-semibold text-ink-soft">
      {children}
    </label>
  );
}

// ---------------------------------------------------------------- agreement form

type Form = { agencyId: string; agencyLabel: string; margins: Partial<Record<DistributionProduct, string>>; validFrom: string; validTo: string; notes: string };

export function AgencyPicker({ value, label, onPick, inputId = 'dist-agency', heading = 'Agency (approved)' }: { value: string; label: string; onPick: (id: string, label: string) => void; inputId?: string; heading?: string }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ id: string; code: string; legalName: string }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = setTimeout(() => {
      get<{ agencies: { id: string; code: string; legalName: string }[] }>(`/agencies?status=APPROVED&q=${encodeURIComponent(q.trim())}`)
        .then((r) => setHits(r.agencies.slice(0, 8)))
        .catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div>
      <Label htmlFor={inputId}>{heading}</Label>
      {value ? (
        <div className="flex items-center justify-between rounded-lg border border-line p-2 text-sm">
          <span className="font-semibold">{label}</span>
          <button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => onPick('', '')}>
            Change
          </button>
        </div>
      ) : (
        <>
          <input id={inputId} className={field} placeholder="Search by name or code" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.length > 0 && (
            <ul className="mt-1 divide-y divide-line rounded-lg border border-line text-sm">
              {hits.map((a) => (
                <li key={a.id}>
                  <button type="button" className="w-full px-3 py-2 text-left hover:bg-surface-2" onClick={() => onPick(a.id, `${a.legalName} (${a.code})`)}>
                    {a.legalName} <span className="text-ink-soft">({a.code})</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function AgreementEditor({ initial, onSaved, onCancel }: { initial: DistributionAgreementView | null; onSaved: (g: DistributionAgreementView) => void; onCancel: () => void }) {
  const [f, setF] = useState<Form>(() =>
    initial
      ? {
          agencyId: initial.agency.id,
          agencyLabel: `${initial.agency.name} (${initial.agency.code})`,
          margins: Object.fromEntries(initial.rates.map((r) => [r.productType, String(r.marginPercent)])),
          validFrom: initial.validFrom,
          validTo: initial.validTo ?? '',
          notes: initial.notes ?? '',
        }
      : { agencyId: '', agencyLabel: '', margins: {}, validFrom: nepalDay(), validTo: '', notes: '' },
  );
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setErr(null);
    const rates = DISTRIBUTION_PRODUCTS.filter((p) => f.margins[p] !== undefined && f.margins[p] !== '').map((p) => ({ productType: p, marginPercent: Number(f.margins[p]) }));
    if (!rates.length) return setErr('Choose at least one product and its margin.');
    if (rates.some((r) => !Number.isFinite(r.marginPercent))) return setErr('Margins must be numbers.');
    const body = { rates, validFrom: f.validFrom, validTo: f.validTo || null, notes: f.notes.trim() || null };
    setBusy(true);
    try {
      const r = initial
        ? await put<{ agreement: DistributionAgreementView }>(`/distribution/agreements/${initial.id}`, { ...body, version: initial.version })
        : await post<{ agreement: DistributionAgreementView }>('/distribution/agreements', { ...body, agencyId: f.agencyId });
      onSaved(r.agreement);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      {initial ? <p className="text-sm font-semibold">{f.agencyLabel}</p> : <AgencyPicker value={f.agencyId} label={f.agencyLabel} onPick={(id, label) => setF({ ...f, agencyId: id, agencyLabel: label })} />}
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-ink-soft">Net rates: the operator’s price plus this margin (replaces the B2B rules and commission)</legend>
        <div className="space-y-2">
          {DISTRIBUTION_PRODUCTS.map((p) => {
            const on = f.margins[p] !== undefined;
            return (
              <div key={p} className="flex items-center gap-3">
                <label className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0"
                    checked={on}
                    onChange={() => {
                      const m = { ...f.margins };
                      if (on) delete m[p];
                      else m[p] = '10';
                      setF({ ...f, margins: m });
                    }}
                  />
                  {DISTRIBUTION_PRODUCT_LABELS[p]}
                </label>
                <label className="sr-only" htmlFor={`margin-${p}`}>
                  Margin for {DISTRIBUTION_PRODUCT_LABELS[p]} (%)
                </label>
                <input id={`margin-${p}`} className={`${field} !w-24 shrink-0`} type="number" min={0} max={100} step="0.01" disabled={!on} value={f.margins[p] ?? ''} onChange={(e) => setF({ ...f, margins: { ...f.margins, [p]: e.target.value } })} />
                <span className="text-sm text-ink-soft">%</span>
              </div>
            );
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="dist-from">Valid from</Label>
          <input id="dist-from" type="date" className={field} value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="dist-to">Valid to (optional)</Label>
          <input id="dist-to" type="date" className={field} value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} />
        </div>
      </div>
      <div>
        <Label htmlFor="dist-notes">Notes (contract reference, contacts)</Label>
        <textarea id="dist-notes" className={`${field} h-20 py-2`} maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </div>
      <ErrorNote msg={err} />
      <div className="flex gap-2">
        <Btn loading={busy} disabled={!f.agencyId} onClick={save}>
          {initial ? 'Save changes' : 'Create draft'}
        </Btn>
        <Btn variant="secondary" onClick={onCancel}>
          Cancel
        </Btn>
      </div>
      <p className="text-xs text-ink-soft">A colleague must activate the agreement before its rates apply.</p>
    </div>
  );
}

// ---------------------------------------------------------------- allotments

function AllotmentsPanel({ g, allot, onChanged }: { g: DistributionAgreementView; allot: Allotments; onChanged: (a: Allotments) => void }) {
  const { can } = useAdmin();
  const manage = can('distribution.manage') && g.status !== 'ENDED';
  const covers = (p: DistributionProduct) => g.rates.some((r) => r.productType === p);
  const [inv, setInv] = useState<Inventory | null>(null);
  const [tour, setTour] = useState({ departureId: '', places: '2', releaseDays: '7' });
  const [car, setCar] = useState({ fleetId: '', startDate: nepalDay(1), endDate: nepalDay(30), vehicles: '1', releaseDays: '2' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (manage) get<Inventory>('/distribution/inventory').then(setInv).catch((e) => setErr(e.message));
  }, [manage]);
  const run = async (fn: () => Promise<{ allotments: Allotments }>) => {
    setBusy(true);
    setErr(null);
    try {
      onChanged((await fn()).allotments);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const base = `/distribution/agreements/${g.id}/allotments`;
  return (
    <div className="space-y-4">
      <ErrorNote msg={err} />
      {covers('TOUR') && (
        <section>
          <h3 className="text-sm font-bold">Tour places kept</h3>
          {!allot.tours.length ? (
            <EmptyNote>No tour allotments</EmptyNote>
          ) : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {allot.tours.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{a.packageTitle}</span> · {d(a.departureDate)} {a.startTime}
                    <span className="block text-xs text-ink-soft">
                      {a.used} of {a.places} used · {a.released ? 'released' : `released on ${d(a.releaseDate)}`}
                    </span>
                  </span>
                  {manage && (
                    <Btn size="sm" variant="secondary" loading={busy} onClick={() => run(() => post(`${base}/tours/${a.id}/delete`))}>
                      Remove
                    </Btn>
                  )}
                </li>
              ))}
            </ul>
          )}
          {manage && inv && (
            <div className="mt-2 grid grid-cols-[1fr_5rem_6rem_auto] items-end gap-2">
              <div>
                <Label htmlFor="al-dep">Departure</Label>
                <select id="al-dep" className={field} value={tour.departureId} onChange={(e) => setTour({ ...tour, departureId: e.target.value })}>
                  <option value="">Choose…</option>
                  {inv.departures.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title} · {x.date} {x.startTime} ({x.capacity} places)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="al-places">Places</Label>
                <input id="al-places" type="number" min={1} className={field} value={tour.places} onChange={(e) => setTour({ ...tour, places: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="al-rel">Release (days before)</Label>
                <input id="al-rel" type="number" min={0} max={DISTRIBUTION_RELEASE_DAYS_MAX} className={field} value={tour.releaseDays} onChange={(e) => setTour({ ...tour, releaseDays: e.target.value })} />
              </div>
              <Btn loading={busy} disabled={!tour.departureId} onClick={() => run(() => post(`${base}/tours`, { departureId: tour.departureId, places: Number(tour.places), releaseDays: Number(tour.releaseDays) }))}>
                Keep places
              </Btn>
            </div>
          )}
        </section>
      )}
      {covers('RENTAL') && (
        <section>
          <h3 className="text-sm font-bold">Vehicles kept</h3>
          {!allot.rentals.length ? (
            <EmptyNote>No rental allotments</EmptyNote>
          ) : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {allot.rentals.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{a.partnerName}</span> · {a.vehicle}
                    <span className="block text-xs text-ink-soft">
                      {a.vehicles} a day, {d(a.startDate)} to {d(a.endDate)} · busiest day used {a.used} · released {a.releaseDays} days before each pickup
                    </span>
                  </span>
                  {manage && (
                    <Btn size="sm" variant="secondary" loading={busy} onClick={() => run(() => post(`${base}/rentals/${a.id}/delete`))}>
                      Remove
                    </Btn>
                  )}
                </li>
              ))}
            </ul>
          )}
          {manage && inv && (
            <div className="mt-2 grid grid-cols-2 items-end gap-2 sm:grid-cols-3">
              <div className="col-span-2 sm:col-span-3">
                <Label htmlFor="al-fleet">Vehicle category</Label>
                <select id="al-fleet" className={field} value={car.fleetId} onChange={(e) => setCar({ ...car, fleetId: e.target.value })}>
                  <option value="">Choose…</option>
                  {inv.fleets.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.partner} · {x.vehicle} ({x.vehicles} a day)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="al-start">First day</Label>
                <input id="al-start" type="date" className={field} value={car.startDate} onChange={(e) => setCar({ ...car, startDate: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="al-end">Last day</Label>
                <input id="al-end" type="date" className={field} value={car.endDate} onChange={(e) => setCar({ ...car, endDate: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="al-veh">Vehicles a day</Label>
                <input id="al-veh" type="number" min={1} className={field} value={car.vehicles} onChange={(e) => setCar({ ...car, vehicles: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="al-crel">Release (days before)</Label>
                <input id="al-crel" type="number" min={0} max={DISTRIBUTION_RELEASE_DAYS_MAX} className={field} value={car.releaseDays} onChange={(e) => setCar({ ...car, releaseDays: e.target.value })} />
              </div>
              <Btn
                loading={busy}
                disabled={!car.fleetId}
                onClick={() => run(() => post(`${base}/rentals`, { fleetId: car.fleetId, startDate: car.startDate, endDate: car.endDate, vehicles: Number(car.vehicles), releaseDays: Number(car.releaseDays) }))}
              >
                Keep vehicles
              </Btn>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- agreement drawer

function AgreementDrawer({ id, onChanged, onClose }: { id: string; onChanged: () => void; onClose: () => void }) {
  const { can } = useAdmin();
  const [data, setData] = useState<{ agreement: DistributionAgreementView; allotments: Allotments } | null>(null);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    get<{ agreement: DistributionAgreementView; allotments: Allotments }>(`/distribution/agreements/${id}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [id]);
  useEffect(load, [load]);
  const act = async (path: string, body: unknown = {}) => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/distribution/agreements/${id}/${path}`, body);
      setReason('');
      load();
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const g = data?.agreement;
  const manage = can('distribution.manage');
  return (
    <Drawer open onClose={onClose} title={g ? `${g.code} · ${g.agency.name}` : 'Agreement'}>
      {!g ? (
        <Loading rows={4} />
      ) : editing ? (
        <AgreementEditor
          initial={g}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            load();
            onChanged();
          }}
        />
      ) : (
        <div className="space-y-5">
          <KV
            items={[
              ['Agency', <Link to={`/agencies/${g.agency.id}`} className="font-semibold text-brand-700 hover:underline">{`${g.agency.name} (${g.agency.code})`}</Link>],
              ['Status', <span className="flex items-center gap-2">{STATUS_TAG[g.status]}{g.inForce && <Tag tone="brand">In force</Tag>}</span>],
              ['Net rates', g.rates.map((r) => `${DISTRIBUTION_PRODUCT_LABELS[r.productType]}: +${r.marginPercent}%`).join(' · ')],
              ['Valid', `${d(g.validFrom)} to ${g.validTo ? d(g.validTo) : 'no end date'}`],
              ['Last changed by', `${g.updatedBy ?? '—'} · ${dt(g.updatedAt)}`],
              ['Activated by', g.activatedBy ? `${g.activatedBy} · ${dt(g.activatedAt)}` : '—'],
            ]}
          />
          {g.notes && <p className="whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-sm">{g.notes}</p>}
          {g.statusReason && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{g.statusReason}</p>}
          <ErrorNote msg={err} />
          {manage && g.status !== 'ENDED' && (
            <div className="space-y-3 rounded-xl border border-line p-3">
              <div className="flex flex-wrap gap-2">
                {(g.status === 'DRAFT' || g.status === 'SUSPENDED') && (
                  <>
                    <Btn loading={busy} onClick={() => act('activate')}>
                      Activate
                    </Btn>
                    <Btn variant="secondary" onClick={() => setEditing(true)}>
                      Edit rates and dates
                    </Btn>
                  </>
                )}
              </div>
              {(g.status === 'DRAFT' || g.status === 'SUSPENDED') && <p className="text-xs text-ink-soft">Activation must be done by someone other than whoever last changed the agreement.</p>}
              <div>
                <Label htmlFor="dist-reason">Reason the agency will see (to suspend or end)</Label>
                <textarea id="dist-reason" className={`${field} h-16 py-2`} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
              <div className="flex flex-wrap gap-2">
                {g.status === 'ACTIVE' && (
                  <Btn variant="secondary" loading={busy} disabled={reason.trim().length < 5} onClick={() => act('suspend', { reason: reason.trim() })}>
                    Suspend (to change rates)
                  </Btn>
                )}
                <Btn variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={() => act('end', { reason: reason.trim() })}>
                  End agreement
                </Btn>
              </div>
            </div>
          )}
          <AllotmentsPanel g={g} allot={data.allotments} onChanged={(a) => setData({ ...data, allotments: a })} />
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------- sales

function Sales() {
  const [from, setFrom] = useState(nepalDay(-30));
  const [to, setTo] = useState(nepalDay());
  const [rows, setRows] = useState<DistributionSalesRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setRows(null);
    setErr(null);
    get<{ rows: DistributionSalesRow[] }>(`/distribution/sales?from=${from}&to=${to}`)
      .then((r) => setRows(r.rows))
      .catch((e) => setErr(e.message));
  }, [from, to]);
  const sum = (k: 'netSales' | 'operatorCost' | 'margin' | 'bookings' | 'confirmed') => (rows ?? []).reduce((n, r) => n + r[k], 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor="sales-from">Booked from</Label>
          <input id="sales-from" type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="sales-to">to</Label>
          <input id="sales-to" type="date" className={field} value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <Btn variant="secondary" onClick={() => download(`/distribution/sales?from=${from}&to=${to}&format=csv`, `distribution-sales-${from}-to-${to}.csv`).catch((e) => setErr(e.message))}>
          Export CSV
        </Btn>
      </div>
      <ErrorNote msg={err} />
      <Panel flush>
        {!rows ? (
          <Loading />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(r) => `${r.agreementId}:${r.productType}`}
            empty={<EmptyNote>No distributor bookings in this period</EmptyNote>}
            cardTitle={(r) => r.agency.name}
            columns={[
              { key: 'agency', label: 'Distributor', render: (r) => <span className="font-semibold">{r.agency.name}</span>, sort: (r) => r.agency.name },
              { key: 'code', label: 'Agreement', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
              { key: 'product', label: 'Product', render: (r) => DISTRIBUTION_PRODUCT_LABELS[r.productType] },
              { key: 'bookings', label: 'Bookings', render: (r) => r.bookings, sort: (r) => r.bookings },
              { key: 'confirmed', label: 'Confirmed', render: (r) => r.confirmed, sort: (r) => r.confirmed },
              { key: 'cancelled', label: 'Cancelled', render: (r) => r.cancelled },
              { key: 'units', label: 'Travellers / vehicles', render: (r) => r.travellersOrVehicles },
              { key: 'net', label: 'Net sales', render: (r) => npr(r.netSales), sort: (r) => r.netSales },
              { key: 'margin', label: 'Margin', render: (r) => npr(r.margin), sort: (r) => r.margin },
            ]}
          />
        )}
      </Panel>
      {rows && rows.length > 0 && (
        <p className="text-sm text-ink-soft">
          Total: {sum('bookings')} bookings, {sum('confirmed')} confirmed · net sales {npr(sum('netSales'))} · operators {npr(sum('operatorCost'))} · margin {npr(sum('margin'))}
        </p>
      )}
      <p className="text-xs text-ink-soft">Net sales and margin count confirmed bookings still standing (not cancelled or refunded), by booking date in Nepal time.</p>
    </div>
  );
}

// ---------------------------------------------------------------- page

export function DistributionPage() {
  const { can } = useAdmin();
  const [tab, setTab] = useState<'agreements' | 'sales'>('agreements');
  const [rows, setRows] = useState<DistributionAgreementView[] | null>(null);
  const [status, setStatus] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => {
    get<{ agreements: DistributionAgreementView[] }>(`/distribution/agreements${status ? `?status=${status}` : ''}`)
      .then((r) => setRows(r.agreements))
      .catch((e) => setErr(e.message));
  }, [status]);
  useEffect(load, [load]);
  const showSales = can('agency.view') || can('distribution.manage') || can('report.view');
  return (
    <div>
      <PageHeader
        title="Distribution"
        subtitle="Agencies selling YatraHyve’s own tours and rental fleets at net rates, with places kept for them. Bookings follow the normal lifecycle and are paid from the agency’s wallet or credit."
        actions={
          can('distribution.manage') && (
            <Btn onClick={() => setCreating(true)} disabled={creating}>
              New agreement
            </Btn>
          )
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'agreements', label: 'Agreements', count: rows?.length },
          ...(showSales ? [{ value: 'sales' as const, label: 'Sales per distributor' }] : []),
        ]}
      />
      <div className="mt-4">
        {tab === 'sales' ? (
          <Sales />
        ) : (
          <>
            <div className="mb-3">
              <label className="sr-only" htmlFor="dist-status">
                Status
              </label>
              <select id="dist-status" className={`${field} max-w-[200px]`} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Any status</option>
                <option value="ACTIVE">Active</option>
                <option value="DRAFT">Draft</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="ENDED">Ended</option>
              </select>
            </div>
            <ErrorNote msg={err} />
            <Panel flush>
              {!rows ? (
                <Loading />
              ) : (
                <DataTable
                  rows={rows}
                  rowKey={(r) => r.id}
                  onRowClick={(r) => setOpen(r.id)}
                  empty={<EmptyNote>No distribution agreements</EmptyNote>}
                  cardTitle={(r) => r.agency.name}
                  columns={[
                    { key: 'agency', label: 'Distributor', render: (r) => <span className="font-semibold">{r.agency.name}</span>, sort: (r) => r.agency.name },
                    { key: 'code', label: 'Agreement', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
                    { key: 'status', label: 'Status', render: (r) => <span className="flex gap-1">{STATUS_TAG[r.status]}{r.inForce && <Tag tone="brand">In force</Tag>}</span>, sort: (r) => r.status },
                    { key: 'rates', label: 'Net rates', render: (r) => r.rates.map((x) => `${x.productType === 'TOUR' ? 'Tours' : 'Rentals'} +${x.marginPercent}%`).join(', ') },
                    { key: 'valid', label: 'Valid', render: (r) => `${d(r.validFrom)} – ${r.validTo ? d(r.validTo) : '…'}`, sort: (r) => r.validFrom },
                  ]}
                />
              )}
            </Panel>
          </>
        )}
      </div>
      {creating && (
        <Drawer open onClose={() => setCreating(false)} title="New distribution agreement">
          <AgreementEditor
            initial={null}
            onCancel={() => setCreating(false)}
            onSaved={(g) => {
              setCreating(false);
              load();
              setOpen(g.id);
            }}
          />
        </Drawer>
      )}
      {open && <AgreementDrawer id={open} onChanged={load} onClose={() => setOpen(null)} />}
    </div>
  );
}
