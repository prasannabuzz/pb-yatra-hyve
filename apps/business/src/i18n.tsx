import * as shared from '@yatrahyve/shared';
import { Fragment, createElement, isValidElement, type ReactNode } from 'react';
import { DEFAULT_LOCALE, INTL_LOCALE, LOCALES, LOCALE_NAMES, fillMessage, isLocale, splitMessage, translateLabelTables, type Catalogue, type Locale } from '@yatrahyve/shared';

/**
 * Languages in the Business portal (7.1). The language is the agency user's own setting (saved on the server and
 * cached in the browser, so the first screen is already in it). The catalogue is loaded before the portal's
 * modules run (see main.tsx). Changing language saves it and reloads.
 */
const KEY = 'yh-b2b-lang';
let locale: Locale = DEFAULT_LOCALE;
let catalogue: Catalogue | null = null;

const loaders: Record<Exclude<Locale, 'en'>, () => Promise<{ default: Catalogue }>> = {
  ne: () => import('./locales/ne.json'),
};

/**
 * The languages this build offers (`VITE_LANGUAGES`, e.g. `en,ne`). Unset: English only in production builds, until
 * the Nepali catalogue has been reviewed; every language in development.
 */
const OFFERED: Locale[] = (() => {
  const raw = (import.meta.env.VITE_LANGUAGES as string | undefined) ?? (import.meta.env.PROD ? DEFAULT_LOCALE : LOCALES.join(','));
  const list = raw.split(',').map((x) => x.trim()).filter(isLocale);
  return [DEFAULT_LOCALE, ...new Set(list.filter((l) => l !== DEFAULT_LOCALE))];
})();

function stored(): Locale {
  try {
    const v = localStorage.getItem(KEY);
    return isLocale(v) && OFFERED.includes(v) ? v : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export async function initI18n(): Promise<Locale> {
  locale = stored();
  catalogue = locale === DEFAULT_LOCALE ? null : (await loaders[locale as Exclude<Locale, 'en'>]()).default;
  if (catalogue) translateLabelTables(shared as unknown as Record<string, unknown>, lookup);
  document.documentElement.lang = locale;
  return locale;
}

export const currentLocale = () => locale;
export const languages = OFFERED.map((code) => ({ code, name: LOCALE_NAMES[code] }));
export const dateLocale = () => INTL_LOCALE[locale];

/** Use the signed-in user's saved language: reloads once if the browser had another. */
export function adoptLocale(saved: string | null | undefined) {
  if (!isLocale(saved) || saved === locale || !OFFERED.includes(saved)) return;
  rememberLocale(saved);
  window.location.reload();
}
export function rememberLocale(l: Locale) {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    // storage off: the saved setting still applies after sign-in
  }
}

const lookup = (msg: string) => (catalogue && catalogue[msg]) || msg;

/** Translate a message to a string. Placeholders `{0}`… are filled from the arguments. */
export function tt(msg: string, ...args: unknown[]): string {
  return fillMessage(lookup(msg), args);
}

/** Translate a message whose placeholders may be elements (links, bold text). */
export function tx(msg: string, ...args: ReactNode[]): ReactNode {
  if (args.every((a) => !isValidElement(a) && (typeof a === 'string' || typeof a === 'number'))) return fillMessage(lookup(msg), args);
  const parts = splitMessage(lookup(msg)).map((p) => (typeof p === 'number' ? (p < args.length ? args[p] : `{${p}}`) : p));
  return createElement(Fragment, null, ...parts);
}
