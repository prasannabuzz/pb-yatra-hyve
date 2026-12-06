import * as shared from '@yatrahyve/shared';
import { Fragment, createElement, isValidElement, type ReactNode } from 'react';
import { DEFAULT_LOCALE, INTL_LOCALE, LOCALES, LOCALE_NAMES, fillMessage, isLocale, pathInLocale as localisedPath, splitLocalePath, splitMessage, translateLabelTables, type Catalogue, type Locale } from '@yatrahyve/shared';

/**
 * Languages on the consumer site (7.1). English pages live at `/…`, Nepali at `/ne/…` (the router's basename), so
 * each language has its own URL for search engines and for sharing. The catalogue is loaded before the app's
 * modules run (see main.tsx), so text in module-level constants is translated too. Changing language reloads the
 * page at the other language's URL.
 */
let locale: Locale = DEFAULT_LOCALE;
let catalogue: Catalogue | null = null;

const loaders: Record<Exclude<Locale, 'en'>, () => Promise<{ default: Catalogue }>> = {
  ne: () => import('../locales/ne.json'),
};

export { splitLocalePath };

/**
 * The languages this build offers (`VITE_LANGUAGES`, e.g. `en,ne`). Unset: English only in production builds, until
 * the Nepali catalogue has been reviewed; every language in development. Keep it in step with the API's
 * `SITE_LANGUAGES`, which lists the same languages to search engines.
 */
export const OFFERED: Locale[] = (() => {
  const raw = (import.meta.env.VITE_LANGUAGES as string | undefined) ?? (import.meta.env.PROD ? DEFAULT_LOCALE : LOCALES.join(','));
  const list = raw.split(',').map((x) => x.trim()).filter(isLocale);
  return [DEFAULT_LOCALE, ...new Set(list.filter((l) => l !== DEFAULT_LOCALE))];
})();

export async function initI18n(path = window.location.pathname): Promise<Locale> {
  const split = splitLocalePath(path);
  if (!OFFERED.includes(split.locale)) {
    // A language this site doesn't offer (yet): the English page.
    window.location.replace(`${split.rest}${window.location.search}${window.location.hash}`);
    await new Promise(() => undefined);
  }
  locale = split.locale;
  catalogue = locale === DEFAULT_LOCALE ? null : (await loaders[locale as Exclude<Locale, 'en'>]()).default;
  if (catalogue) translateLabelTables(shared as unknown as Record<string, unknown>, lookup);
  document.documentElement.lang = locale;
  return locale;
}

export const currentLocale = () => locale;
export const languages = OFFERED.map((code) => ({ code, name: LOCALE_NAMES[code] }));
/** The router basename for the current language ('' for English). */
export const localeBase = () => (locale === DEFAULT_LOCALE ? '' : `/${locale}`);
/** A site path in the current language, for links outside the router (plain <a>, window.location). */
export const localePath = (path: string) => (path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/api/') ? localisedPath(path, locale) : path);
/** The same page in another language. */
export function pathInLocale(target: Locale, loc: Pick<Location, 'pathname' | 'search' | 'hash'> = window.location) {
  return `${localisedPath(splitLocalePath(loc.pathname).rest, target)}${loc.search}${loc.hash}`;
}
/** Reload the current page in another language: the catalogue and content are loaded for it at start. */
export function switchLanguage(target: Locale) {
  window.location.assign(pathInLocale(target));
}

/** The tag for Intl date and number formatting. */
export const dateLocale = () => INTL_LOCALE[locale];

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
