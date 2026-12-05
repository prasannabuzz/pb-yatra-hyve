/**
 * Exchange rates (6.1). Some suppliers price in foreign currency; customers and agencies always pay in rupees.
 * Finance sets each currency's rate (rupees for one unit) with a buffer, through maker-checker. A quote converts
 * the supplier's price at the rate in force, plus the buffer, and keeps that rate. Selling in other currencies is
 * Step 7.
 */

export const FX_CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CNY', 'THB', 'AED', 'SGD', 'JPY', 'HKD', 'MYR'] as const;
export type FxCurrency = (typeof FX_CURRENCIES)[number];
export const FX_CURRENCY_NAMES: Record<FxCurrency, string> = {
  USD: 'US dollar',
  EUR: 'Euro',
  GBP: 'British pound',
  INR: 'Indian rupee',
  AUD: 'Australian dollar',
  CNY: 'Chinese yuan',
  THB: 'Thai baht',
  AED: 'UAE dirham',
  SGD: 'Singapore dollar',
  JPY: 'Japanese yen',
  HKD: 'Hong Kong dollar',
  MYR: 'Malaysian ringgit',
};

/** Limits on what Finance can set. */
export const FX_LIMITS = { maxBufferPercent: 10, minMaxAgeDays: 1, maxMaxAgeDays: 31, defaultMaxAgeDays: 7, defaultBufferPercent: 2 } as const;

/** Rupees for one unit, with the buffer added, to 4 decimals. */
export const appliedFxRate = (rate: number, bufferPercent: number) => Math.round(rate * (1 + bufferPercent / 100) * 10000) / 10000;

/** A supplier amount in rupees at an applied rate, to the paisa. */
export const convertToNpr = (amount: number, applied: number) => Math.round(amount * applied * 100) / 100;

export interface ExchangeRateView {
  id: string;
  currency: FxCurrency;
  /** Rupees for one unit (the market or bank rate Finance entered). */
  rate: number;
  bufferPercent: number;
  /** The rate quotes use: `rate` plus the buffer. */
  appliedRate: number;
  /** Quotes are refused once a rate is older than this, so a forgotten rate can't sell at a stale price. */
  maxAgeDays: number;
  effectiveFrom: string;
  staleAt: string;
  /** CURRENT: in force; STALE: too old to quote with; SUPERSEDED: replaced by a newer rate. */
  state: 'CURRENT' | 'STALE' | 'SUPERSEDED';
  source: string;
  note: string | null;
  setByName: string | null;
  approvedByName: string | null;
}

/** Operations → Exchange rates: the rate per currency, plus pending changes. */
export interface ExchangeRatesOverview {
  current: ExchangeRateView[];
  pending: { approvalId: string; currency: FxCurrency; rate: number; bufferPercent: number; requestedByName: string; requestedAt: string }[];
}

/** What a quote kept about the conversion (on the booking and the price quote). */
export interface FxSnapshot {
  currency: FxCurrency;
  /** The supplier's price in its currency. */
  supplierAmount: number;
  appliedRate: number;
  rateId: string;
}
