import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FX_CURRENCIES, FX_CURRENCY_NAMES, FX_LIMITS, appliedFxRate, type ExchangeRateView, type ExchangeRatesOverview, type FxCurrency } from '@yatrahyve/shared';
import { dt, get, post } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, Tag } from '../ui';

/**
 * Operations → Exchange rates (6.1). Suppliers that price in another currency are converted to rupees at these
 * rates plus the buffer, fixed on each quote. A rate older than its "usable for" is not quoted with: those products
 * show as unavailable until Finance sets a new one. Setting a rate needs a second person (Approvals).
 */

const input = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';
const STATE_TONE = { CURRENT: 'success', STALE: 'danger', SUPERSEDED: 'neutral' } as const;
const STATE_LABEL = { CURRENT: 'In force', STALE: 'Too old to quote', SUPERSEDED: 'Replaced' } as const;
const rate4 = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

type Row = { currency: FxCurrency; rate: ExchangeRateView | null; pending: number };

export function ExchangeRatesPage() {
  const { can } = useAdmin();
  const [data, setData] = useState<ExchangeRatesOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [setting, setSetting] = useState<FxCurrency | null>(null);
  const [history, setHistory] = useState<FxCurrency | null>(null);
  const load = useCallback(() => {
    get<ExchangeRatesOverview>('/exchange-rates')
      .then(setData)
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const manage = can('finance.fx.manage');
  const rows: Row[] = data
    ? FX_CURRENCIES.map((c) => ({ currency: c, rate: data.current.find((r) => r.currency === c) ?? null, pending: data.pending.filter((p) => p.currency === c).length }))
        // Only currencies in use: the rest are reached through "Set a rate".
        .filter((r) => r.rate || r.pending)
    : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Exchange rates"
        subtitle="Rupees for one unit of a supplier’s currency. Customers and agencies pay in rupees: a foreign price is converted at the rate plus the buffer, and the quote keeps that rate. A rate that is too old is not used, so those products show as unavailable until a new rate is set."
        actions={
          manage ? (
            <Btn onClick={() => setSetting('USD')}>Set a rate</Btn>
          ) : undefined
        }
      />
      <ErrorNote msg={err} />
      {msg && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {msg}{' '}
          {msg.startsWith('Sent for approval') && (
            <Link to="/approvals" className="font-bold underline">
              Open approvals
            </Link>
          )}
        </div>
      )}
      <Panel flush>
        {!data ? (
          <Loading />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(r) => r.currency}
            onRowClick={(r) => setHistory(r.currency)}
            empty={<EmptyNote>No rates yet. Products a supplier prices in another currency can’t be sold until one is set.</EmptyNote>}
            cardTitle={(r) => `${r.currency} · ${FX_CURRENCY_NAMES[r.currency]}`}
            columns={[
              { key: 'c', label: 'Currency', render: (r) => (<span><span className="font-semibold">{r.currency}</span> <span className="text-xs text-ink-soft">{FX_CURRENCY_NAMES[r.currency]}</span></span>), sort: (r) => r.currency },
              { key: 'r', label: 'Rate (NPR)', className: 'text-right', render: (r) => (r.rate ? <span className="tabular">{rate4(r.rate.rate)}</span> : <span className="text-xs text-ink-faint">Not set</span>) },
              { key: 'b', label: 'Buffer', className: 'text-right', render: (r) => (r.rate ? <span className="tabular">{r.rate.bufferPercent}%</span> : '—') },
              { key: 'a', label: 'Quotes use', className: 'text-right', render: (r) => (r.rate ? <span className="tabular font-bold">{rate4(r.rate.appliedRate)}</span> : '—') },
              {
                key: 's',
                label: 'Status',
                render: (r) => (
                  <span className="flex flex-wrap items-center gap-1">
                    {r.rate ? <Tag tone={STATE_TONE[r.rate.state]}>{STATE_LABEL[r.rate.state]}</Tag> : <Tag tone="neutral">No rate</Tag>}
                    {r.pending > 0 && <Tag tone="warning">Change awaiting approval</Tag>}
                    {r.rate && <span className="block w-full text-xs text-ink-soft">{r.rate.state === 'STALE' ? 'Expired' : 'Until'} {dt(r.rate.staleAt)}</span>}
                  </span>
                ),
              },
              ...(manage
                ? [
                    {
                      key: 'x',
                      label: <span className="sr-only">Actions</span>,
                      render: (r: Row) => (
                        <Btn size="sm" variant="secondary" onClick={(e) => (e.stopPropagation(), setSetting(r.currency))} aria-label={`Set the ${r.currency} rate`}>
                          {r.rate ? 'Update' : 'Set'}
                        </Btn>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Panel>
      {setting && data && (
        <SetRateDrawer
          initial={setting}
          current={data.current}
          onClose={() => setSetting(null)}
          onDone={(m) => {
            setSetting(null);
            setMsg(m);
            load();
          }}
        />
      )}
      {history && <HistoryDrawer currency={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function SetRateDrawer({ initial, current, onClose, onDone }: { initial: FxCurrency; current: ExchangeRateView[]; onClose: () => void; onDone: (msg: string) => void }) {
  const [currency, setCurrency] = useState<FxCurrency>(initial);
  const now = current.find((r) => r.currency === currency) ?? null;
  const [rate, setRate] = useState('');
  const [buffer, setBuffer] = useState(String(now?.bufferPercent ?? FX_LIMITS.defaultBufferPercent));
  const [days, setDays] = useState(String(now?.maxAgeDays ?? FX_LIMITS.defaultMaxAgeDays));
  const [source, setSource] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const r = Number(rate);
  const b = Number(buffer);
  const dd = Number(days);
  const valid = /^\d+(\.\d{1,4})?$/.test(rate) && r > 0 && /^\d+(\.\d{1,2})?$/.test(buffer) && b <= FX_LIMITS.maxBufferPercent && Number.isInteger(dd) && dd >= FX_LIMITS.minMaxAgeDays && dd <= FX_LIMITS.maxMaxAgeDays && source.trim().length >= 2;
  const bigChange = now && valid ? Math.abs(r - now.rate) / now.rate > 0.05 : false;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const out = await post<{ status: string }>('/exchange-rates', { currency, rate: r, bufferPercent: b, maxAgeDays: dd, source: source.trim(), ...(note.trim() ? { note: note.trim() } : {}) });
      onDone(out.status === 'PENDING_APPROVAL' ? 'Sent for approval: a second finance person confirms the rate in Approvals before it is used.' : `${currency} set to NPR ${r}.`);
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
      title="Set an exchange rate"
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy} disabled={!valid || (bigChange && note.trim().length < 3)}>
            Send for approval
          </Btn>
        </div>
      }
    >
      <div className="space-y-4">
        <ErrorNote msg={err} />
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink">Currency</span>
          <select className={input} value={currency} onChange={(e) => setCurrency(e.target.value as FxCurrency)}>
            {FX_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c} — {FX_CURRENCY_NAMES[c]}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-ink-soft">{now ? `Now NPR ${rate4(now.rate)} + ${now.bufferPercent}% (${STATE_LABEL[now.state].toLowerCase()}).` : 'No rate yet.'}</span>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-ink">Rupees for 1 {currency}</span>
            <input className={input} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.trim())} />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-ink">Buffer (%)</span>
            <input className={input} inputMode="decimal" value={buffer} onChange={(e) => setBuffer(e.target.value.trim())} aria-describedby="fx-buffer-help" />
            <span id="fx-buffer-help" className="mt-1 block text-xs text-ink-soft">
              Up to {FX_LIMITS.maxBufferPercent}%. Covers movement between quote and payment.
            </span>
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink">Usable for (days)</span>
          <input className={input} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.trim())} aria-describedby="fx-days-help" />
          <span id="fx-days-help" className="mt-1 block text-xs text-ink-soft">
            After this the rate is not quoted with, and products in {currency} show as unavailable until a new rate is set.
          </span>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink">Source</span>
          <input className={input} value={source} maxLength={120} placeholder="e.g. Nepal Rastra Bank selling rate, 5 Dec" onChange={(e) => setSource(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink">Note{bigChange ? '' : ' (optional)'}</span>
          <input className={input} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          {bigChange && <span className="mt-1 block text-xs text-amber-800">More than 5% away from the current rate: say why.</span>}
        </label>
        {valid && (
          <p className="rounded-lg bg-mist px-3 py-2 text-sm text-ink" aria-live="polite">
            Quotes will use NPR {rate4(appliedFxRate(r, b))} per {currency}: a {currency} 100 supplier price sells from NPR {(Math.round(appliedFxRate(r, b) * 100 * 100) / 100).toLocaleString('en-IN')} before YatraHyve’s pricing rules.
          </p>
        )}
      </div>
    </Drawer>
  );
}

function HistoryDrawer({ currency, onClose }: { currency: FxCurrency; onClose: () => void }) {
  const [rows, setRows] = useState<ExchangeRateView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<{ history: ExchangeRateView[] }>(`/exchange-rates/${currency}`)
      .then((r) => setRows(r.history))
      .catch((e) => setErr(e.message));
  }, [currency]);
  return (
    <Drawer open onClose={onClose} title={`${currency} · ${FX_CURRENCY_NAMES[currency]}`}>
      <ErrorNote msg={err} />
      {!rows ? (
        <Loading rows={3} />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          empty={<EmptyNote>No rate has been set for {currency}</EmptyNote>}
          columns={[
            { key: 'f', label: 'From', render: (r) => <span className="text-xs">{dt(r.effectiveFrom)}</span> },
            { key: 'r', label: 'Rate', className: 'text-right', render: (r) => <span className="tabular">{rate4(r.rate)} + {r.bufferPercent}%</span> },
            { key: 's', label: 'Status', render: (r) => <Tag tone={STATE_TONE[r.state]}>{STATE_LABEL[r.state]}</Tag> },
            { key: 'w', label: 'Set by', render: (r) => <span className="text-xs">{r.setByName ?? '—'}{r.approvedByName ? `, approved by ${r.approvedByName}` : ''}<span className="block text-ink-soft">{r.source}{r.note ? ` · ${r.note}` : ''}</span></span> },
          ]}
        />
      )}
    </Drawer>
  );
}
