import { useEffect, useSyncExternalStore } from 'react';
import { FX_CURRENCY_NAMES, formatApprox, fromNpr, isMarketCurrency, type DisplayRate, type MarketCurrency, type MarketsResponse } from '@yatrahyve/shared';
import { cx } from './ui';
import { dateLocale, tt } from './i18n';

/**
 * Display currency in the Business portal (7.2). An agency quoting a foreign customer can see an approximate amount
 * in another currency beside the customer's price, at Finance's exchange rate. Everything is still charged and
 * settled in rupees. The choice is kept in this browser.
 */

const KEY = 'yhb.currency';
const read = () => {
  try {
    const c = localStorage.getItem(KEY);
    return isMarketCurrency(c) ? c : 'NPR';
  } catch {
    return 'NPR';
  }
};

let state: { currency: MarketCurrency; rates: DisplayRate[] } = { currency: read(), rates: [] };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));
const snapshot = () => state;
let loading: Promise<void> | null = null;

function load() {
  loading ??= fetch('/api/markets', { credentials: 'include' })
    .then((r) => (r.ok ? (r.json() as Promise<MarketsResponse>) : null))
    .then((r) => {
      if (!r) return;
      state = { ...state, rates: r.rates };
      listeners.forEach((l) => l());
    })
    .catch(() => undefined);
  return loading;
}

export function chooseDisplayCurrency(c: MarketCurrency) {
  try {
    localStorage.setItem(KEY, c);
  } catch {
    /* this page only */
  }
  state = { ...state, currency: c };
  listeners.forEach((l) => l());
}

export function useDisplayCurrency() {
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    void load();
  }, []);
  const rate = s.currency === 'NPR' ? null : (s.rates.find((r) => r.currency === s.currency) ?? null);
  return {
    currency: rate ? s.currency : ('NPR' as MarketCurrency),
    /** Currencies that can be shown now: rupees and those with a rate in force. */
    options: ['NPR', ...s.rates.map((r) => r.currency)] as MarketCurrency[],
    rate,
    approx: (npr: number | null | undefined) => (rate && npr != null && Number.isFinite(npr) ? formatApprox(fromNpr(npr, rate.nprPerUnit), rate.currency, dateLocale()) : null),
  };
}

/** "≈ USD 144" under a rupee amount, when a display currency is chosen. */
export function Approx({ npr, className }: { npr: number | null | undefined; className?: string }) {
  const { approx, rate } = useDisplayCurrency();
  const a = approx(npr);
  if (!a || !rate) return null;
  return (
    <span className={cx('block text-xs font-medium text-ink-faint', className)} title={tt('Approximate, at YatraHyve’s rate of {0}. Charged in rupees.', new Date(rate.asOf).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }))}>
      <span aria-hidden>≈ {a}</span>
      <span className="sr-only">{tt('about {0}', a)}</span>
    </span>
  );
}

/** The account menu's choice of display currency. Hidden when no other currency has a rate. */
export function DisplayCurrencyChoice() {
  const { currency, options } = useDisplayCurrency();
  if (options.length < 2) return null;
  return (
    <div className="border-b border-line px-2 py-2">
      <label htmlFor="display-currency" className="mb-1 block text-xs text-ink-faint">
        {tt('Show approximate prices in')}
      </label>
      <select
        id="display-currency"
        value={currency}
        onChange={(e) => chooseDisplayCurrency(e.target.value as MarketCurrency)}
        className="h-9 w-full rounded-lg border border-line bg-white px-2 text-sm"
      >
        {options.map((c) => (
          <option key={c} value={c}>
            {c === 'NPR' ? tt('Rupees only') : `${c} · ${FX_CURRENCY_NAMES[c as Exclude<MarketCurrency, 'NPR'>]}`}
          </option>
        ))}
      </select>
      <p className="mt-1 text-[11px] text-ink-faint">{tt('A guide for quoting customers. You and your customers are always charged in rupees.')}</p>
    </div>
  );
}
