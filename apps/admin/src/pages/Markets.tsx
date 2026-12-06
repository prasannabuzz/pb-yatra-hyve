import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_LEGAL, FX_CURRENCY_NAMES, LOCALE_NAMES, LOCALES, MARKET_CURRENCIES, PAYMENT_METHOD_INFO, type MarketAdminView, type MarketCurrency, type MarketLegal } from '@yatrahyve/shared';
import { dt, get, post, put } from '../api';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, Tag } from '../ui';

/**
 * Operations → Markets (7.2): the countries the consumer site serves. Each has a default language, the currencies
 * prices may be shown in (an approximation: every charge stays in rupees), the payment methods offered there, how
 * phone numbers are written and its legal pages.
 */

const CONSUMER_METHODS = Object.entries(PAYMENT_METHOD_INFO).filter(([, i]) => i.channels.includes('B2C'));
const currencyName = (c: MarketCurrency) => (c === 'NPR' ? 'Nepali rupee' : FX_CURRENCY_NAMES[c]);
const field = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';

interface Draft {
  code: string;
  name: string;
  active: boolean;
  isDefault: boolean;
  defaultLanguage: string;
  currencies: MarketCurrency[];
  allMethods: boolean;
  paymentMethods: string[];
  phoneCode: string;
  phoneExample: string;
  legal: MarketLegal;
  sortOrder: number;
}

const blank: Draft = { code: '', name: '', active: false, isDefault: false, defaultLanguage: 'en', currencies: ['NPR'], allMethods: true, paymentMethods: [], phoneCode: '+', phoneExample: '', legal: { ...DEFAULT_LEGAL }, sortOrder: 100 };
const draftOf = (m: MarketAdminView): Draft => ({ ...m, allMethods: !m.paymentMethods, paymentMethods: m.paymentMethods ?? [], legal: { ...m.legal } });

export function MarketsPage() {
  const [rows, setRows] = useState<MarketAdminView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<MarketAdminView | 'new' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ markets: MarketAdminView[] }>('/markets')
      .then((r) => setRows(r.markets))
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Markets"
        subtitle="The countries the consumer site serves. Visitors choose their country on the site; it sets the language, the currencies prices are shown in, the payment methods offered, phone formats and the legal pages. Every charge stays in Nepali rupees: other currencies are shown as approximate amounts at Finance's exchange rates."
        actions={<Btn onClick={() => setOpen('new')}>Add market</Btn>}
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
            rowKey={(m) => m.code}
            onRowClick={setOpen}
            empty={<EmptyNote>No markets</EmptyNote>}
            cardTitle={(m) => m.name}
            columns={[
              {
                key: 'm',
                label: 'Market',
                render: (m) => (
                  <span>
                    <span className="font-semibold">{m.name}</span> <span className="text-xs text-ink-soft">{m.code}</span>
                    {m.isDefault && <span className="block text-xs text-ink-soft">Default: visitors who haven't chosen</span>}
                  </span>
                ),
              },
              { key: 's', label: 'Status', render: (m) => (m.active ? <Tag tone="success">On</Tag> : <Tag tone="neutral">Off</Tag>) },
              {
                key: 'c',
                label: 'Currencies',
                render: (m) => (
                  <span className="flex flex-wrap gap-1">
                    {m.currencies.map((c) => (
                      <Tag key={c} tone={m.currenciesWithoutRate.includes(c) ? 'warning' : 'neutral'}>
                        {c}
                        {m.currenciesWithoutRate.includes(c) ? ' · no rate' : ''}
                      </Tag>
                    ))}
                  </span>
                ),
              },
              { key: 'l', label: 'Language', render: (m) => LOCALE_NAMES[m.defaultLanguage] },
              { key: 'p', label: 'Payment methods', render: (m) => (m.paymentMethods ? m.paymentMethods.map((c) => PAYMENT_METHOD_INFO[c]?.name ?? c).join(', ') : <span className="text-ink-soft">All live methods</span>) },
              {
                key: 'a',
                label: <span className="sr-only">Actions</span>,
                render: (m: MarketAdminView) => (
                  <Btn size="sm" variant="secondary" onClick={(e) => (e.stopPropagation(), setOpen(m))} aria-label={`Change ${m.name}`}>
                    Change
                  </Btn>
                ),
              },
            ]}
          />
        )}
      </Panel>
      {open && (
        <MarketDrawer
          market={open === 'new' ? null : open}
          onClose={() => setOpen(null)}
          onSaved={(m, created) => {
            setOpen(null);
            setMsg(`${m.name} ${created ? 'added' : 'saved'}${m.active ? '' : ' (off: not offered on the site)'}.`);
            load();
          }}
        />
      )}
    </div>
  );
}

function Label({ children, htmlFor, hint }: { children: ReactNode; htmlFor?: string; hint?: ReactNode }) {
  return (
    <span className="mb-1 block">
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-ink">
        {children}
      </label>
      {hint && <span className="block text-xs text-ink-soft">{hint}</span>}
    </span>
  );
}

function MarketDrawer({ market, onClose, onSaved }: { market: MarketAdminView | null; onClose: () => void; onSaved: (m: MarketAdminView, created: boolean) => void }) {
  const [d, setD] = useState<Draft>(market ? draftOf(market) : blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const toggleCurrency = (c: MarketCurrency, on: boolean) => set('currencies', on ? [...d.currencies, c] : d.currencies.filter((x) => x !== c));
  const makeFirst = (c: MarketCurrency) => set('currencies', [c, ...d.currencies.filter((x) => x !== c)]);
  const toggleMethod = (c: string, on: boolean) => set('paymentMethods', on ? [...d.paymentMethods, c] : d.paymentMethods.filter((x) => x !== c));

  const save = async () => {
    setBusy(true);
    setErr(null);
    const body = {
      name: d.name,
      active: d.active,
      isDefault: d.isDefault,
      defaultLanguage: d.defaultLanguage,
      currencies: d.currencies,
      paymentMethods: d.allMethods ? null : d.paymentMethods,
      phoneCode: d.phoneCode,
      phoneExample: d.phoneExample,
      legal: d.legal,
      sortOrder: d.sortOrder,
    };
    try {
      const r = market ? await put<{ market: MarketAdminView }>(`/markets/${market.code}`, { ...body, expectedUpdatedAt: market.updatedAt }) : await post<{ market: MarketAdminView }>('/markets', { ...body, code: d.code });
      onSaved(r.market, !market);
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
      title={market ? `${market.name} (${market.code})` : 'Add market'}
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy} disabled={!d.name.trim() || !d.currencies.length || (!d.allMethods && !d.paymentMethods.length) || (!market && !/^[A-Za-z]{2}$/.test(d.code))}>
            Save
          </Btn>
        </div>
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        {market && <p className="text-xs text-ink-soft">Last changed {dt(market.updatedAt)}{market.updatedByName ? ` by ${market.updatedByName}` : ''}.</p>}
        <div className="grid gap-3 sm:grid-cols-[6rem_1fr]">
          {!market && (
            <div>
              <Label htmlFor="mk-code" hint="ISO, 2 letters">Code</Label>
              <input id="mk-code" className={field} value={d.code} maxLength={2} onChange={(e) => set('code', e.target.value.toUpperCase())} />
            </div>
          )}
          <div className={market ? 'sm:col-span-2' : ''}>
            <Label htmlFor="mk-name">Country</Label>
            <input id="mk-name" className={field} value={d.name} maxLength={80} onChange={(e) => set('name', e.target.value)} />
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold text-ink">On the site</legend>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={d.active} disabled={market?.isDefault} onChange={(e) => set('active', e.target.checked)} />
            <span className="text-sm">
              Offered to visitors
              {market?.isDefault && <span className="block text-xs text-ink-soft">The default market is always on.</span>}
            </span>
          </label>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={d.isDefault} disabled={market?.isDefault} onChange={(e) => setD((x) => ({ ...x, isDefault: e.target.checked, active: e.target.checked || x.active }))} />
            <span className="text-sm">
              Default market
              <span className="block text-xs text-ink-soft">{market?.isDefault ? 'To change it, make another market the default.' : 'For visitors who haven’t chosen a country, and for agency bookings.'}</span>
            </span>
          </label>
        </fieldset>

        <div>
          <Label htmlFor="mk-lang" hint="The site switches to it when a visitor chooses this country, if the site offers it.">Default language</Label>
          <select id="mk-lang" className={field} value={d.defaultLanguage} onChange={(e) => set('defaultLanguage', e.target.value)}>
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {LOCALE_NAMES[l]}
              </option>
            ))}
          </select>
        </div>

        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">Display currencies</legend>
          <p className="mb-2 text-xs text-ink-soft">Shown next to the rupee price as an approximation. Charges stay in rupees. The first is the market's default; a currency without a current rate is shown in rupees only.</p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {MARKET_CURRENCIES.map((c) => {
              const on = d.currencies.includes(c);
              return (
                <span key={c} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm">
                  <label className="flex min-h-6 flex-1 items-center gap-2">
                    <input type="checkbox" className="h-4 w-4 shrink-0" checked={on} onChange={(e) => toggleCurrency(c, e.target.checked)} />
                    <span>
                      <span className="font-semibold">{c}</span> <span className="text-xs text-ink-soft">{currencyName(c)}</span>
                    </span>
                  </label>
                  {on && (d.currencies[0] === c ? <Tag tone="info">Default</Tag> : <button type="button" className="min-h-6 text-xs font-semibold text-brand-700 hover:underline" onClick={() => makeFirst(c)} aria-label={`Make ${c} the default currency`}>Make default</button>)}
                </span>
              );
            })}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">Payment methods</legend>
          <label className="mb-2 flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 shrink-0" checked={d.allMethods} onChange={(e) => set('allMethods', e.target.checked)} />
            Every method that is live (Operations → Payment methods)
          </label>
          {!d.allMethods && (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {CONSUMER_METHODS.map(([code, info]) => (
                <label key={code} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm">
                  <input type="checkbox" className="h-4 w-4" checked={d.paymentMethods.includes(code)} onChange={(e) => toggleMethod(code, e.target.checked)} />
                  {info.name}
                </label>
              ))}
            </div>
          )}
          <p className="mt-1 text-xs text-ink-soft">A method listed here still needs to be live to be offered.</p>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-[7rem_1fr]">
          <div>
            <Label htmlFor="mk-phone">Calling code</Label>
            <input id="mk-phone" className={field} value={d.phoneCode} maxLength={5} onChange={(e) => set('phoneCode', e.target.value)} />
          </div>
          <div>
            <Label htmlFor="mk-phone-ex" hint="Shown in phone fields on the site.">Mobile number example</Label>
            <input id="mk-phone-ex" className={field} value={d.phoneExample} maxLength={30} onChange={(e) => set('phoneExample', e.target.value)} />
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-ink">Legal pages</legend>
          <p className="text-xs text-ink-soft">Site paths of CMS pages. Use the market's own versions where its law needs them; the footer and help links follow.</p>
          {(['terms', 'privacy', 'refunds'] as const).map((k) => (
            <div key={k}>
              <Label htmlFor={`mk-legal-${k}`}>{k === 'terms' ? 'Terms and conditions' : k === 'privacy' ? 'Privacy policy' : 'Refund policy'}</Label>
              <input id={`mk-legal-${k}`} className={field} value={d.legal[k]} maxLength={120} onChange={(e) => set('legal', { ...d.legal, [k]: e.target.value })} />
            </div>
          ))}
        </fieldset>

        <div className="max-w-[10rem]">
          <Label htmlFor="mk-order" hint="Lower comes first.">Order in the list</Label>
          <input id="mk-order" type="number" min={0} max={10000} className={field} value={d.sortOrder} onChange={(e) => set('sortOrder', Number(e.target.value) || 0)} />
        </div>
      </div>
    </Drawer>
  );
}
