/**
 * Languages (7.1). English is the source language: every message is written in English in the code, and that
 * English text is its key in the other languages' catalogues (gettext style). A message missing from a catalogue
 * is shown in English, so a new screen never breaks a language; the catalogue tests report what is missing.
 *
 * Placeholders are numbered: `tt('Pay {0} by {1}', amount, time)`. A translation may reorder them.
 */
export const LOCALES = ['en', 'ne'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Each language's name, written in that language (what the switcher shows). */
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', ne: 'नेपाली' };

/**
 * The tag for dates and numbers. Digits stay Latin in Nepali too: references, prices, times and dates are copied
 * into airline, hotel and payment systems, and mixed digits on one page are worse than none.
 */
export const INTL_LOCALE: Record<Locale, string> = { en: 'en-GB', ne: 'ne-NP-u-nu-latn' };

export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALES as readonly string[]).includes(v);

/** The best supported language for an `Accept-Language` header or a stored preference. */
export function pickLocale(...candidates: (string | null | undefined)[]): Locale {
  for (const c of candidates) {
    if (!c) continue;
    for (const part of c.split(',')) {
      const tag = part.split(';')[0].trim().toLowerCase().split('-')[0];
      if (isLocale(tag)) return tag;
    }
  }
  return DEFAULT_LOCALE;
}

/** The language a site path is in, and the path without its prefix: `/ne/help` → `ne`, `/help`. English has none. */
export function splitLocalePath(path: string): { locale: Locale; rest: string } {
  const m = path.match(/^\/([a-z]{2})(\/.*|$)/);
  if (m && isLocale(m[1]) && m[1] !== DEFAULT_LOCALE) return { locale: m[1], rest: m[2] || '/' };
  return { locale: DEFAULT_LOCALE, rest: path || '/' };
}

/** A site path in a language: `('/help', 'ne')` → `/ne/help`, `('/', 'ne')` → `/ne`. */
export function pathInLocale(path: string, locale: Locale): string {
  if (locale === DEFAULT_LOCALE) return path || '/';
  return `/${locale}${path === '/' ? '' : path}`;
}

/** A catalogue: English message → translation. */
export type Catalogue = Record<string, string>;

/** Fill `{0}`, `{1}`… with the arguments. Unknown placeholders are left as they are. */
export function fillMessage(msg: string, args: readonly unknown[]): string {
  if (!args.length) return msg;
  return msg.replace(/\{(\d+)\}/g, (m, i: string) => (Number(i) < args.length ? String(args[Number(i)] ?? '') : m));
}

/** Split a filled message into text and argument slots, for renderers that interpolate nodes rather than strings. */
export function splitMessage(msg: string): (string | number)[] {
  const out: (string | number)[] = [];
  let last = 0;
  for (const m of msg.matchAll(/\{(\d+)\}/g)) {
    if (m.index! > last) out.push(msg.slice(last, m.index));
    out.push(Number(m[1]));
    last = m.index! + m[0].length;
  }
  if (last < msg.length) out.push(msg.slice(last));
  return out;
}

export function translator(catalogue: Catalogue | null) {
  return (msg: string, ...args: unknown[]) => fillMessage((catalogue && catalogue[msg]) || msg, args);
}

/** The placeholders a message uses, for checking a translation keeps none it doesn't have. */
export const placeholdersOf = (msg: string) => new Set([...msg.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])));

/** Exported label tables (`…_LABEL`, `…_LABELS`): code → text shown to people. */
export const isLabelTable = (name: string, v: unknown): v is Record<string, unknown> => /_LABELS?$/.test(name) && !!v && typeof v === 'object' && !Array.isArray(v);

/** Every text in the label tables of a module (for the catalogue checks). */
export function labelTexts(mod: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [name, table] of Object.entries(mod)) {
    if (!isLabelTable(name, table)) continue;
    for (const v of Object.values(table)) {
      if (typeof v === 'string') out.push(v);
      else if (v && typeof v === 'object' && typeof (v as { label?: unknown }).label === 'string') out.push((v as { label: string }).label);
    }
  }
  return out;
}

/**
 * Translate the label tables of the shared module in place, once, when a site starts in another language. The
 * sites then show `BOOKING_STATUS_LABELS[s]` and the like in that language without wrapping each use.
 */
export function translateLabelTables(mod: Record<string, unknown>, translate: (msg: string) => string) {
  for (const [name, table] of Object.entries(mod)) {
    if (!isLabelTable(name, table) || Object.isFrozen(table)) continue;
    for (const [k, v] of Object.entries(table)) {
      if (typeof v === 'string') table[k] = translate(v);
      else if (v && typeof v === 'object' && typeof (v as { label?: unknown }).label === 'string' && !Object.isFrozen(v)) (v as { label: string }).label = translate((v as { label: string }).label);
    }
  }
}
