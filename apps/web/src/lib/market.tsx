import { useEffect, useSyncExternalStore } from 'react';
import {
  DEFAULT_LEGAL,
  DEFAULT_MARKET,
  MARKET_SEEDS,
  formatApprox,
  fromNpr,
  isMarketCurrency,
  legalRewrites,
  type DisplayRate,
  type MarketCurrency,
  type MarketView,
  type MarketsResponse,
} from '@yatrahyve/shared';
import { isDemo } from './mode';
import { OFFERED, currentLocale, dateLocale, switchLanguage } from './i18n';

/**
 * Markets and display currencies on the consumer site (7.2). The visitor's country sets its default language,
 * the currencies prices may be shown in, the payment methods offered, the phone format and the legal pages. A
 * display currency adds an approximate amount beside the rupee price; every charge stays in rupees.
 *
 * The choice is kept in this browser (localStorage) and sent to the API with each request (`X-YatraHyve-Market`),
 * so a booking records the market it was made in and offers that market's payment methods.
 */

const KEY_MARKET = 'yh.market';
const KEY_CURRENCY = 'yh.currency';
const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
};

const FALLBACK: MarketView = { ...MARKET_SEEDS[0], sortOrder: 0 };

interface State {
  loaded: boolean;
  markets: MarketView[];
  rates: DisplayRate[];
  defaultMarket: string;
  code: string;
  currency: MarketCurrency;
}

let state: State = {
  loaded: false,
  markets: [FALLBACK],
  rates: [],
  defaultMarket: DEFAULT_MARKET,
  code: read(KEY_MARKET)?.toUpperCase() || DEFAULT_MARKET,
  currency: (() => {
    const c = read(KEY_CURRENCY);
    return isMarketCurrency(c) ? c : 'NPR';
  })(),
};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

/** The market code sent to the API (as chosen; the API falls back to the default for one that isn't active). */
export const currentMarketCode = () => state.code;

const rateOf = (s: State, c: MarketCurrency) => (c === 'NPR' ? null : (s.rates.find((r) => r.currency === c) ?? null));
/** Currencies of a market that can be shown now: rupees, and those with a rate in force. */
const usable = (s: State, m: MarketView): MarketCurrency[] => {
  const list = m.currencies.filter((c) => c === 'NPR' || !!rateOf(s, c));
  return list.length ? list : ['NPR'];
};
const marketIn = (s: State) => s.markets.find((m) => m.code === s.code) ?? s.markets.find((m) => m.code === s.defaultMarket) ?? s.markets[0] ?? FALLBACK;

/** Keep the chosen market and currency valid against what the API offers. */
function settle(s: State): State {
  const m = marketIn(s);
  const cur = usable(s, m);
  return { ...s, code: m.code, currency: cur.includes(s.currency) ? s.currency : cur[0] };
}

let loading: Promise<void> | null = null;
export function loadMarkets() {
  if (loading || isDemo()) return loading;
  loading = fetch('/api/markets', { credentials: 'include' })
    .then((r) => (r.ok ? (r.json() as Promise<MarketsResponse>) : null))
    .then((r) => {
      if (!r || !r.markets.length) return;
      state = settle({ ...state, loaded: true, markets: r.markets, rates: r.rates, defaultMarket: r.defaultMarket });
      emit();
    })
    .catch(() => undefined);
  return loading;
}

/** Choose a country: its default currency, and its default language when the site offers it (a page reload). */
export function chooseMarket(code: string) {
  const m = state.markets.find((x) => x.code === code);
  if (!m) return;
  write(KEY_MARKET, code);
  const next = settle({ ...state, code, currency: usable(state, m)[0] });
  write(KEY_CURRENCY, next.currency);
  state = next;
  emit();
  if (m.defaultLanguage !== currentLocale() && OFFERED.includes(m.defaultLanguage)) switchLanguage(m.defaultLanguage);
}

export function chooseCurrency(c: MarketCurrency) {
  write(KEY_CURRENCY, c);
  state = settle({ ...state, currency: c });
  emit();
}

const snapshot = () => state;

export function useMarket() {
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    void loadMarkets();
  }, []);
  const market = marketIn(s);
  const rate = rateOf(s, s.currency);
  return {
    loaded: s.loaded,
    markets: s.markets,
    market,
    currency: s.currency,
    currencies: usable(s, market),
    rate,
    /** The approximate amount of a rupee price in the chosen currency, or null when showing rupees. */
    approx: (npr: number | null | undefined) => (rate && npr != null && Number.isFinite(npr) ? formatApprox(fromNpr(npr, rate.nprPerUnit), rate.currency, dateLocale()) : null),
    phoneExample: market.phoneExample,
    legal: market.legal ?? DEFAULT_LEGAL,
    /** A footer or help link to a legal page, rewritten to this market's version. */
    legalHref: (href: string) => legalRewrites(market.legal ?? DEFAULT_LEGAL)[href] ?? href,
  };
}
