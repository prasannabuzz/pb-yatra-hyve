/**
 * Coupons (4.1): every coupon code with its terms, how often it has been used and what it has cost, and
 * each booking that used it. Read-only in Operations: marketing creates and runs coupons in the CMS (4.2).
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, TicketPercent } from 'lucide-react';
import {
  COUPON_AUDIENCE_LABELS,
  COUPON_REDEMPTION_LABELS,
  COUPON_STATUS_LABELS,
  PRODUCT_LABELS,
  type CouponRedemptionStatus,
  type CouponRedemptionView,
  type CouponStatus,
  type CouponView,
} from '@yatrahyve/shared';
import { download, dt, get, npr } from '../api';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Panel, SearchBox, Tabs, Tag, type Column } from '../ui';

const STATUS_TONE: Record<CouponStatus, 'success' | 'warning' | 'neutral' | 'info'> = { ACTIVE: 'success', PAUSED: 'warning', DRAFT: 'info', RETIRED: 'neutral' };
const USE_TONE: Record<CouponRedemptionStatus, 'success' | 'info' | 'neutral'> = { REDEEMED: 'success', RESERVED: 'info', RELEASED: 'neutral' };

export const offerText = (c: Pick<CouponView, 'calc' | 'value' | 'maxDiscount' | 'minSpend'>) => {
  const base = c.calc === 'PERCENT' ? `${c.value}% off` : `${npr(c.value)} off`;
  const caps = [c.maxDiscount != null && `up to ${npr(c.maxDiscount)}`, c.minSpend != null && `on ${npr(c.minSpend)} or more`].filter(Boolean).join(', ');
  return caps ? `${base} (${caps})` : base;
};

const limitText = (n: number | null, unit: string) => (n == null ? 'No limit' : `${n.toLocaleString('en-IN')} ${unit}`);

function whereText(c: CouponView) {
  const out = [c.products ? c.products.map((p) => PRODUCT_LABELS[p]).join(', ') : 'Flights and buses'];
  if (c.supplierCodes) out.push(c.supplierCodes.join(', '));
  if (c.origin || c.destination) out.push(`${c.origin ?? 'Any'} → ${c.destination ?? 'Any'}`);
  return out.join(' · ');
}

const windowText = (c: CouponView) => (c.validFrom || c.validTo ? `${c.validFrom ? dt(c.validFrom) : 'Now'} – ${c.validTo ? dt(c.validTo) : 'no end date'}` : 'Always');

export function CouponsPage() {
  const [coupons, setCoupons] = useState<CouponView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<'live' | 'all'>('live');
  const [term, setTerm] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<CouponView | null>(null);

  useEffect(() => {
    setCoupons(null);
    setErr(null);
    const s = new URLSearchParams();
    if (q) s.set('q', q);
    get<{ coupons: CouponView[] }>(`/pricing/coupons?${s}`)
      .then((r) => setCoupons(r.coupons))
      .catch((e) => setErr(e.message));
  }, [q]);

  const live = coupons?.filter((c) => c.status === 'ACTIVE' || c.status === 'PAUSED') ?? [];
  const rows = tab === 'live' ? live : (coupons ?? []);
  const given = coupons?.reduce((s, c) => s + c.usage.discountGiven, 0) ?? 0;

  const columns: Column<CouponView>[] = [
    {
      key: 'code',
      label: 'Code',
      sort: (c) => c.code,
      render: (c) => (
        <span className="flex flex-col">
          <code className="font-mono text-sm font-bold text-ink">{c.code}</code>
          <span className="text-xs text-ink-soft">{c.name}</span>
        </span>
      ),
    },
    { key: 'status', label: 'Status', render: (c) => <Tag tone={STATUS_TONE[c.status]}>{COUPON_STATUS_LABELS[c.status]}</Tag> },
    { key: 'offer', label: 'Offer', render: (c) => <span className="text-sm">{offerText(c)}</span> },
    { key: 'where', label: 'For', className: 'hidden lg:table-cell', render: (c) => <span className="text-xs text-ink-soft">{whereText(c)}</span> },
    {
      key: 'uses',
      label: 'Used',
      sort: (c) => c.usage.redeemed,
      render: (c) => (
        <span className="tabular text-sm">
          {c.usage.redeemed.toLocaleString('en-IN')}
          {c.maxUses != null && <span className="text-ink-soft"> / {c.maxUses.toLocaleString('en-IN')}</span>}
          {c.usage.reserved > 0 && <span className="block text-xs text-ink-soft">+{c.usage.reserved} unpaid</span>}
        </span>
      ),
    },
    {
      key: 'given',
      label: 'Discount given',
      sort: (c) => c.usage.discountGiven,
      render: (c) => (
        <span className="tabular text-sm">
          {npr(c.usage.discountGiven)}
          {c.budget != null && <span className="block text-xs text-ink-soft">of {npr(c.budget)} budget</span>}
        </span>
      ),
    },
    { key: 'window', label: 'Valid', className: 'hidden xl:table-cell', hideOnCard: true, render: (c) => <span className="text-xs text-ink-soft">{windowText(c)}</span> },
  ];

  return (
    <div>
      <PageHeader
        title="Coupons"
        subtitle="Coupon codes customers can use at checkout, what each has cost and the bookings that used them. A coupon only ever takes off our own charges, never the supplier's fare."
      />
      <Panel
        flush
        title={<Tabs value={tab} onChange={setTab} tabs={[{ value: 'live', label: 'Live and paused', count: live.length }, { value: 'all', label: 'All', count: coupons?.length }]} />}
        actions={<SearchBox value={term} onChange={setTerm} onSubmit={() => setQ(term.trim())} placeholder="Search code or name" />}
      >
        <ErrorNote msg={err} />
        {!coupons ? (
          err ? null : <Loading rows={5} />
        ) : rows.length === 0 ? (
          <EmptyNote>{q ? 'No coupon matches this search.' : tab === 'live' ? 'No coupon is live. Marketing creates coupons in the CMS.' : 'No coupons yet. Marketing creates coupons in the CMS.'}</EmptyNote>
        ) : (
          <>
            <DataTable rows={rows} rowKey={(c) => c.id} columns={columns} onRowClick={setOpen} cardTitle={(c) => <code className="font-mono font-bold">{c.code}</code>} />
            <p className="border-t border-line px-4 py-2 text-xs text-ink-soft">
              Discount given on paid bookings, all coupons: <b className="tabular text-ink">{npr(given)}</b>. It is posted to the ledger as <i>Coupon discounts</i> when a ticket is issued.
            </p>
          </>
        )}
      </Panel>
      <CouponDrawer coupon={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function CouponDrawer({ coupon: c, onClose }: { coupon: CouponView | null; onClose: () => void }) {
  const [uses, setUses] = useState<CouponRedemptionView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!c) return;
    setUses(null);
    setErr(null);
    get<{ redemptions: CouponRedemptionView[] }>(`/pricing/coupons/${c.id}`)
      .then((r) => setUses(r.redemptions))
      .catch((e) => setErr(e.message));
  }, [c]);

  if (!c) return <Drawer open={false} onClose={onClose} title="" children={null} />;

  const exportCsv = async () => {
    setExporting(true);
    setErr(null);
    try {
      await download(`/pricing/coupons/${c.id}?format=csv`, `coupon-${c.code}-uses.csv`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <TicketPercent className="h-4 w-4 text-brand-600" /> <code className="font-mono">{c.code}</code> <Tag tone={STATUS_TONE[c.status]}>{COUPON_STATUS_LABELS[c.status]}</Tag>
        </span>
      }
    >
      <div className="space-y-5 text-sm">
        <section>
          <h3 className="font-bold text-ink">{c.name}</h3>
          {c.description && <p className="mt-1 text-ink-soft">{c.description}</p>}
        </section>
        <KV
          items={[
            ['Offer', offerText(c)],
            ['For', whereText(c)],
            ['Who can use it', COUPON_AUDIENCE_LABELS[c.audience]],
            ['Valid', windowText(c)],
            ['Uses in total', limitText(c.maxUses, 'bookings')],
            ['Uses per customer', limitText(c.maxUsesPerCustomer, c.maxUsesPerCustomer === 1 ? 'booking' : 'bookings')],
            ['Budget', c.budget == null ? 'No limit' : npr(c.budget)],
            ['Created', `${dt(c.createdAt)}${c.createdByName ? ` by ${c.createdByName}` : ''}`],
          ]}
        />
        <section>
          <h3 className="mb-2 font-bold text-ink">Usage</h3>
          <KV
            cols={3}
            items={[
              ['Used (paid)', <span className="tabular">{c.usage.redeemed}</span>],
              ['Held by unpaid bookings', <span className="tabular">{c.usage.reserved}</span>],
              ['Given back', <span className="tabular">{c.usage.released}</span>],
              ['Discount given', <span className="tabular">{npr(c.usage.discountGiven)}</span>],
              ['Discount on hold', <span className="tabular">{npr(c.usage.discountReserved)}</span>],
              ['Budget left', c.budget == null ? '—' : <span className="tabular">{npr(Math.max(0, c.budget - c.usage.discountGiven - c.usage.discountReserved))}</span>],
            ]}
          />
        </section>
        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="font-bold text-ink">Bookings that used it</h3>
            <Btn variant="secondary" size="sm" onClick={exportCsv} loading={exporting} disabled={!uses?.length}>
              <Download className="h-4 w-4" /> Export CSV
            </Btn>
          </div>
          <ErrorNote msg={err} />
          {!uses ? (
            err ? null : <Loading rows={3} />
          ) : uses.length === 0 ? (
            <EmptyNote>Nobody has used this code yet.</EmptyNote>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {uses.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="flex flex-col">
                    <Link to={`/bookings/${u.bookingReference}`} className="font-mono text-xs font-bold text-brand-700 hover:underline">
                      {u.bookingReference}
                    </Link>
                    <span className="text-xs text-ink-soft">
                      {u.customerName} · {PRODUCT_LABELS[u.productType]} · {dt(u.createdAt)}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="tabular text-sm font-semibold">−{npr(u.discount)}</span>
                    <Tag tone={USE_TONE[u.status]}>{COUPON_REDEMPTION_LABELS[u.status]}</Tag>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Drawer>
  );
}
