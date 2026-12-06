/**
 * Markets and display currencies (7.2).
 *
 * A market is a country the consumer site serves: its default language, the currencies prices may be shown in,
 * the payment methods offered there, how a phone number is written, and its legal pages. Operations sets them up
 * (Operations → Markets).
 *
 * **Every charge stays in Nepali rupees.** A display currency only shows an approximate amount next to the rupee
 * price, at Finance's exchange rate (the rate itself, without the supplier buffer). Charging in another currency
 * needs an international card acquirer and Nepal Rastra Bank's rules on foreign-currency receipts, so it is not
 * built (see docs/markets.md).
 */
import { FX_CURRENCIES, type FxCurrency } from './exchange-rates';
import type { Locale } from './i18n';

export const MARKET_CURRENCIES = ['NPR', ...FX_CURRENCIES] as const;
export type MarketCurrency = (typeof MARKET_CURRENCIES)[number];
export const isMarketCurrency = (c: unknown): c is MarketCurrency => typeof c === 'string' && (MARKET_CURRENCIES as readonly string[]).includes(c);

/** The market a visitor is in when they haven't chosen one, and the fallback for a market switched off. */
export const DEFAULT_MARKET = 'NP';
/** Header the consumer site sends with the visitor's market (bookings record it; payment methods follow it). */
export const MARKET_HEADER = 'X-YatraHyve-Market';

export interface MarketLegal {
  /** Site paths of the market's legal pages (CMS pages). */
  terms: string;
  privacy: string;
  refunds: string;
}
export const DEFAULT_LEGAL: MarketLegal = { terms: '/terms-and-conditions', privacy: '/privacy-policy', refunds: '/refund-policy' };

export interface MarketView {
  /** ISO 3166-1 alpha-2, e.g. NP, IN. */
  code: string;
  name: string;
  active: boolean;
  isDefault: boolean;
  defaultLanguage: Locale;
  /** Currencies prices may be shown in; the first is the market's default. */
  currencies: MarketCurrency[];
  /** Consumer payment methods offered in this market; null = every method that is live. */
  paymentMethods: string[] | null;
  /** Country calling code, e.g. +977. */
  phoneCode: string;
  /** How a mobile number is written there, shown in phone fields. */
  phoneExample: string;
  legal: MarketLegal;
  sortOrder: number;
}

export interface MarketAdminView extends MarketView {
  updatedAt: string;
  updatedByName: string | null;
  /** Currencies listed that have no usable rate now: their prices show in rupees only. */
  currenciesWithoutRate: MarketCurrency[];
}

/** A display rate: rupees for one unit, as Finance set it. */
export interface DisplayRate {
  currency: FxCurrency;
  nprPerUnit: number;
  /** When the rate took effect (ISO). */
  asOf: string;
}

/** GET /api/markets: what the consumer site and the portal need to show prices in other currencies. */
export interface MarketsResponse {
  defaultMarket: string;
  markets: MarketView[];
  rates: DisplayRate[];
}

/** Seeds for a new installation: Nepal in force, the others ready for Operations to switch on. */
export const MARKET_SEEDS: Omit<MarketView, 'sortOrder'>[] = [
  { code: 'NP', name: 'Nepal', active: true, isDefault: true, defaultLanguage: 'en', currencies: ['NPR', 'USD'], paymentMethods: null, phoneCode: '+977', phoneExample: '98XXXXXXXX', legal: DEFAULT_LEGAL },
  { code: 'IN', name: 'India', active: false, isDefault: false, defaultLanguage: 'en', currencies: ['INR', 'NPR'], paymentMethods: null, phoneCode: '+91', phoneExample: '+91 98765 43210', legal: DEFAULT_LEGAL },
  { code: 'US', name: 'United States', active: false, isDefault: false, defaultLanguage: 'en', currencies: ['USD', 'NPR'], paymentMethods: null, phoneCode: '+1', phoneExample: '+1 201 555 0123', legal: DEFAULT_LEGAL },
  { code: 'GB', name: 'United Kingdom', active: false, isDefault: false, defaultLanguage: 'en', currencies: ['GBP', 'NPR'], paymentMethods: null, phoneCode: '+44', phoneExample: '+44 7700 900123', legal: DEFAULT_LEGAL },
  { code: 'AU', name: 'Australia', active: false, isDefault: false, defaultLanguage: 'en', currencies: ['AUD', 'NPR'], paymentMethods: null, phoneCode: '+61', phoneExample: '+61 412 345 678', legal: DEFAULT_LEGAL },
  { code: 'CN', name: 'China', active: false, isDefault: false, defaultLanguage: 'en', currencies: ['CNY', 'NPR'], paymentMethods: null, phoneCode: '+86', phoneExample: '+86 131 2345 6789', legal: DEFAULT_LEGAL },
];

/** A rupee amount in another currency at a display rate (rupees per unit). */
export const fromNpr = (npr: number, nprPerUnit: number) => npr / nprPerUnit;

/**
 * An approximate amount for display: whole units from 100 up (cents add false precision to an estimate), two
 * decimals below. `intlLocale` is the page's number locale.
 */
export function formatApprox(amount: number, currency: string, intlLocale = 'en-GB') {
  const digits = Math.abs(amount) >= 100 ? 0 : 2;
  try {
    return new Intl.NumberFormat(intlLocale, { style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount).replace(/ /g, ' ');
  } catch {
    return `${currency} ${amount.toFixed(digits)}`;
  }
}

/** The legal page paths a market overrides, keyed by the default path (to rewrite the footer's links). */
export const legalRewrites = (legal: MarketLegal): Record<string, string> => ({
  [DEFAULT_LEGAL.terms]: legal.terms,
  [DEFAULT_LEGAL.privacy]: legal.privacy,
  [DEFAULT_LEGAL.refunds]: legal.refunds,
});
