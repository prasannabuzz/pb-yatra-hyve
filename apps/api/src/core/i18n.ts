import { isLocale, translator, type Catalogue, type Locale } from '@yatrahyve/shared';
import ne from '../locales/ne.json';

/**
 * Server-side text in other languages (7.1): words the API puts into messages (refund details, driver text, times)
 * and its error messages. English is the key, as on the sites; a message with no translation stays English.
 */
const CATALOGUES: Record<Locale, Catalogue | null> = { en: null, ne: ne as Catalogue };
const translators = Object.fromEntries(Object.entries(CATALOGUES).map(([l, c]) => [l, translator(c)])) as Record<Locale, (msg: string, ...args: unknown[]) => string>;

/** Translate a server message into a language (English for an unknown one). */
export function st(locale: string | null | undefined, msg: string, ...args: unknown[]): string {
  return translators[isLocale(locale) ? locale : 'en'](msg, ...args);
}

export const hasTranslation = (locale: Locale, msg: string) => !!CATALOGUES[locale]?.[msg];
