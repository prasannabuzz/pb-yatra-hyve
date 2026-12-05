import { useCallback, useEffect, useState } from 'react';
import { CHANNEL_LABELS, OFFERING_REASON_TEXT, type Channel, type ProductSwitchView } from '@yatrahyve/shared';
import { dt, get, put } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, Tag } from '../ui';

/**
 * Operations → Products (6.1): what the consumer site and the Business portal sell. An offering is sold on a channel
 * when it is built, switched on here, and has a supplier open for bookings.
 */

const CHANNELS: Channel[] = ['B2C', 'B2B'];
const CHANNEL_NAMES: Record<Channel, string> = { B2C: 'Consumer site', B2B: 'Business portal' };

function ChannelStatus({ p, c }: { p: ProductSwitchView; c: Channel }) {
  const st = p.status[c];
  if (st.available) return <Tag tone="success">On sale</Tag>;
  if (st.reason === 'SWITCHED_OFF') return <Tag tone="danger">Switched off</Tag>;
  if (st.reason === 'NOT_BUILT') return <Tag tone="neutral">Coming soon</Tag>;
  return <Tag tone="warning">No supplier</Tag>;
}

export function ProductsPage() {
  const { can } = useAdmin();
  const [rows, setRows] = useState<ProductSwitchView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<ProductSwitchView | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ products: ProductSwitchView[] }>('/products')
      .then((r) => setRows(r.products))
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const manage = can('product.manage');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Products"
        subtitle="What the consumer site and the Business portal sell. A product is on sale when it is built, switched on here, and a supplier is open for bookings. Switching off stops new searches and bookings; existing bookings are still serviced."
      />
      <ErrorNote msg={err} />
      {msg && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {msg}
        </div>
      )}
      <Panel flush>
        {!rows ? (
          <Loading />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(p) => p.code}
            onRowClick={manage ? setOpen : undefined}
            empty={<EmptyNote>No products</EmptyNote>}
            cardTitle={(p) => p.label}
            columns={[
              {
                key: 'p',
                label: 'Product',
                render: (p) => (
                  <span>
                    <span className="font-semibold">{p.label}</span>
                    {!p.built && <span className="block text-xs text-ink-soft">Being built in {p.milestone}</span>}
                    {p.note && (p.status.B2C.reason === 'SWITCHED_OFF' || p.status.B2B.reason === 'SWITCHED_OFF') && <span className="block max-w-[16rem] text-xs text-rhodo-700">Off: {p.note}</span>}
                  </span>
                ),
              },
              ...CHANNELS.map((c) => ({ key: c, label: CHANNEL_NAMES[c], render: (p: ProductSwitchView) => <ChannelStatus p={p} c={c} /> })),
              {
                key: 's',
                label: 'Suppliers',
                render: (p) =>
                  p.suppliers.length ? (
                    <span className="flex flex-wrap gap-1">
                      {p.suppliers.map((s) => (
                        <Tag key={s.code} tone={s.mode === 'mock' ? 'warning' : 'neutral'}>
                          {s.name}
                          {s.mode === 'mock' ? ' · test inventory' : s.mode === 'sandbox' ? ' · sandbox' : ''}
                        </Tag>
                      ))}
                    </span>
                  ) : (
                    <span className="text-xs text-ink-faint">None</span>
                  ),
              },
              ...(manage
                ? [
                    {
                      key: 'a',
                      label: <span className="sr-only">Actions</span>,
                      render: (p: ProductSwitchView) => (
                        <Btn size="sm" variant="secondary" onClick={(e) => (e.stopPropagation(), setOpen(p))} aria-label={`Change ${p.label}`}>
                          Change
                        </Btn>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Panel>
      {open && (
        <SwitchDrawer
          p={open}
          onClose={() => setOpen(null)}
          onSaved={(p) => {
            setOpen(null);
            setMsg(`${p.label}: ${CHANNELS.map((c) => `${CHANNEL_NAMES[c].toLowerCase()} ${p.enabled[c] ? 'on' : 'off'}`).join(', ')}.`);
            load();
          }}
        />
      )}
    </div>
  );
}

function SwitchDrawer({ p, onClose, onSaved }: { p: ProductSwitchView; onClose: () => void; onSaved: (p: ProductSwitchView) => void }) {
  const [on, setOn] = useState<Record<Channel, boolean>>({ ...p.enabled });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const turningOff = CHANNELS.some((c) => p.enabled[c] && !on[c]);
  const changed = CHANNELS.some((c) => p.enabled[c] !== on[c]);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await put<{ product: ProductSwitchView }>(`/products/${p.code}`, { B2C: on.B2C, B2B: on.B2B, ...(note.trim() ? { note: note.trim() } : {}) });
      onSaved(r.product);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={p.label}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy} disabled={!changed || (turningOff && note.trim().length < 3)}>
            Save
          </Btn>
        </div>
      }
    >
      <div className="space-y-4">
        <ErrorNote msg={err} />
        <p className="text-xs text-ink-soft">{p.updatedAt ? `Last changed ${dt(p.updatedAt)}${p.updatedByName ? ` by ${p.updatedByName}` : ''}${p.note ? `: ${p.note}` : ''}.` : 'Never changed: on for both by default.'}</p>
        {!p.built && <p className="rounded-lg bg-mist px-3 py-2 text-sm text-ink">This product is being built ({p.milestone}). Switching it on now has no effect until it is ready.</p>}
        <fieldset className="space-y-3">
          <legend className="mb-1 text-sm font-semibold text-ink">Sell on</legend>
          {CHANNELS.map((c) => (
            <label key={c} className="flex items-start gap-3 rounded-lg border border-line px-3 py-2.5">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={on[c]} aria-label={`Sell on the ${CHANNEL_NAMES[c].toLowerCase()}`} onChange={(e) => setOn((x) => ({ ...x, [c]: e.target.checked }))} />
              <span>
                <span className="block text-sm font-semibold text-ink">{CHANNEL_NAMES[c]}</span>
                <span className="block text-xs text-ink-soft">
                  {CHANNEL_LABELS[c]} bookings.{' '}
                  {p.status[c].available ? 'On sale now.' : p.status[c].reason === 'SWITCHED_OFF' ? 'Switched off now.' : OFFERING_REASON_TEXT[p.status[c].reason!]}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink">Reason{turningOff ? '' : ' (optional)'}</span>
          <input
            className="h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none"
            value={note}
            maxLength={300}
            onChange={(e) => setNote(e.target.value)}
            aria-describedby="switch-note-help"
          />
          <span id="switch-note-help" className="mt-1 block text-xs text-ink-soft">
            {turningOff ? 'Needed when switching off: it goes in the audit trail.' : 'Kept with the change in the audit trail.'} Customers and agencies only see that it is unavailable.
          </span>
        </label>
      </div>
    </Drawer>
  );
}
