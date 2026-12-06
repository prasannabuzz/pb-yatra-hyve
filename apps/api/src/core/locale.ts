import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { DEFAULT_LOCALE, MARKET_HEADER, isLocale, type Locale } from '@yatrahyve/shared';
import { env } from '../config/env';

/**
 * Languages (7.1): the language of a request. The consumer site and the Business portal send the language the
 * page is in (`X-YatraHyve-Lang`); anything else (Operations, the CMS, gateways) is English, whatever the
 * browser prefers: Operations stays in English. Bookings remember it, and their emails and texts are written in it.
 */
export const LOCALE_HEADER = 'X-YatraHyve-Lang';

declare module 'express-serve-static-core' {
  interface Request {
    locale: Locale;
  }
}

/** 7.3: the API client serving the request, when it came through the public API. */
export interface RequestApiClient {
  id: string;
  agencyId: string;
  sandbox: boolean;
}

/** 7.6: the agency storefront a consumer-site request is for (resolved from the host). */
export interface RequestStorefront {
  id: string;
  agencyId: string;
}

const store = new AsyncLocalStorage<{ locale: Locale; chosen: boolean; market: string | null; apiClient: RequestApiClient | null; storefront: RequestStorefront | null }>();

export function requestLocale(req: Request, _res: Response, next: NextFunction) {
  const sent = req.get(LOCALE_HEADER)?.trim().toLowerCase();
  const chosen = isLocale(sent);
  req.locale = chosen ? sent : DEFAULT_LOCALE;
  // 7.2: the market the consumer site says the visitor is in (checked against the active markets where it matters).
  const market = req.get(MARKET_HEADER)?.trim().toUpperCase();
  store.run({ locale: req.locale, chosen, market: market && /^[A-Z]{2}$/.test(market) ? market : null, apiClient: null, storefront: null }, next);
}

/** The language of the request being served (jobs and scripts get English). */
export const currentLocale = (): Locale => store.getStore()?.locale ?? 'en';
/** The language a site page asked for, or null (Operations, gateways, jobs: they don't choose one). */
export const chosenLocale = (): Locale | null => (store.getStore()?.chosen ? store.getStore()!.locale : null);

/** The market code the request named (not yet checked to be an active market), or null. */
export const requestedMarket = (): string | null => store.getStore()?.market ?? null;

/** The public-API client of this request (7.3), or null for the sites, Operations and jobs. */
export const requestApiClient = (): RequestApiClient | null => store.getStore()?.apiClient ?? null;
/** Set by the API key check, for the rest of the request. */
export function setRequestApiClient(c: RequestApiClient) {
  const s = store.getStore();
  if (!s) throw new Error('No request context');
  s.apiClient = c;
}
/** Run code as an API client outside a request (tests). */
export const runAsApiClient = <T>(c: RequestApiClient, fn: () => T): T => store.run({ locale: 'en', chosen: false, market: null, apiClient: c, storefront: null }, fn);

/** The storefront this consumer-site request is for (7.6), or null on YatraHyve's own site, the portal, Operations and jobs. */
export const currentStorefront = (): RequestStorefront | null => store.getStore()?.storefront ?? null;
/** Set by the host check, for the rest of the request. */
export function setRequestStorefront(s: RequestStorefront | null) {
  const st = store.getStore();
  if (!st) throw new Error('No request context');
  st.storefront = s;
}
/** Run code as if on a storefront, outside a request (tests and scripts). */
export const runAsStorefront = <T>(s: RequestStorefront | null, fn: () => T): T => store.run({ locale: 'en', chosen: false, market: null, apiClient: null, storefront: s }, fn);

/**
 * The languages the consumer site offers (`SITE_LANGUAGES`, e.g. `en,ne`): its hreflang links and sitemap list
 * these. English is always one. Unset: English only in production (until a reviewed catalogue is ready), every
 * supported language elsewhere.
 */
export function siteLanguages(): Locale[] {
  const e = env();
  const raw = e.SITE_LANGUAGES ?? (e.NODE_ENV === 'production' ? DEFAULT_LOCALE : 'en,ne');
  const list = raw.split(',').map((x) => x.trim().toLowerCase()).filter(isLocale);
  return [DEFAULT_LOCALE, ...new Set(list.filter((l) => l !== DEFAULT_LOCALE))];
}
