import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import { DEFAULT_LOCALE, LOCALES, type Locale } from '@yatrahyve/shared';
import { AppError } from '../../core/errors';

/**
 * CMS content in other languages (7.1).
 *
 * An entry's English content is the source. A translation holds only text: `{ ne: { title, data } }`, where `data`
 * has the same shape as the English data but only its text fields. Everything else (images, codes, prices, order,
 * links, switches) always comes from the English entry, so a translation can't change what a page does, only
 * what it says. A text field with no translation shows the English, so a half-translated entry is still whole.
 *
 * Translations are part of the working copy: saving one sends the entry back for review like any edit, and
 * publishing copies them with the English (`published_translations`).
 */
export type EntryTranslation = { title?: string; data?: unknown };
export type EntryTranslations = Partial<Record<Exclude<Locale, 'en'>, EntryTranslation>>;

export const TRANSLATED_LOCALES = LOCALES.filter((l): l is Exclude<Locale, 'en'> => l !== DEFAULT_LOCALE);

const MAX_BYTES = 400_000;

/** The input shape: per language, a title and a data object. Content is checked against the English in `cleanTranslations`. */
export const translationsSchema = z
  .object(Object.fromEntries(TRANSLATED_LOCALES.map((l) => [l, z.object({ title: z.string().max(300).optional(), data: z.unknown().optional() }).optional()])))
  .strict();

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/**
 * English with a translation laid over it: the English structure, with each text field replaced by its translation
 * when there is one. Non-text values and anything not in the English are ignored.
 */
export function overlay(base: unknown, tr: unknown): unknown {
  if (typeof base === 'string') return nonEmpty(tr) ? tr : base;
  if (Array.isArray(base)) return base.map((b, i) => overlay(b, Array.isArray(tr) ? tr[i] : undefined));
  if (base && typeof base === 'object') {
    const t = tr && typeof tr === 'object' && !Array.isArray(tr) ? (tr as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, overlay(v, t[k])]));
  }
  return base;
}

/**
 * Only the translated text of `merged` (an overlay that has been validated and sanitised like English content):
 * the fields `raw` filled in, at the English data's shape. What's stored is therefore always clean, and holds no
 * copy of English text that would go stale when the English changes.
 */
function sparse(base: unknown, merged: unknown, raw: unknown): unknown {
  if (typeof base === 'string') return nonEmpty(raw) && typeof merged === 'string' && merged.trim() ? merged : undefined;
  if (Array.isArray(base)) {
    const out = base.map((b, i) => sparse(b, Array.isArray(merged) ? merged[i] : undefined, Array.isArray(raw) ? raw[i] : undefined));
    return out.some((x) => x !== undefined) ? out.map((x) => x ?? null) : undefined;
  }
  if (base && typeof base === 'object') {
    const m = (merged ?? {}) as Record<string, unknown>;
    const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const out = Object.fromEntries(Object.keys(base).map((k) => [k, sparse((base as Record<string, unknown>)[k], m[k], r[k])]).filter(([, v]) => v !== undefined));
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}

/**
 * Check and clean translations against an entry's English data. `validate` is the content type's own validation
 * (it sanitises rich text and strips tags from plain text), run on the English with the translation laid over it.
 */
export function cleanTranslations(input: unknown, base: Record<string, unknown>, validate: (data: unknown) => Record<string, unknown>): EntryTranslations {
  const parsed = translationsSchema.safeParse(input ?? {});
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Translations must be given per language, each with a title and text fields');
  const out: EntryTranslations = {};
  for (const l of TRANSLATED_LOCALES) {
    const t = parsed.data[l] as EntryTranslation | undefined;
    if (!t) continue;
    let data: unknown;
    if (t.data !== undefined) {
      let merged: unknown;
      try {
        merged = validate(overlay(base, t.data));
      } catch (e) {
        if (e instanceof AppError) throw new AppError(e.code, `Translation (${l}): ${e.message}`, e.details);
        throw e;
      }
      data = sparse(base, merged, t.data);
    }
    const title = t.title?.replace(/[<>]/g, '').trim() || undefined;
    if (title || data) out[l] = { ...(title ? { title } : {}), ...(data ? { data } : {}) };
  }
  if (JSON.stringify(out).length > MAX_BYTES) throw new AppError('VALIDATION_ERROR', 'Translations are too long');
  return out;
}

// ------------------------------------------------------------------ the language public content is read in

const contentLocale = new AsyncLocalStorage<Locale>();
/** Run a public read in a language: every entry it reads comes out in that language, falling back to English. */
export const inContentLocale = <T>(locale: Locale, fn: () => Promise<T>) => contentLocale.run(locale, fn);
export const currentContentLocale = (): Locale => contentLocale.getStore() ?? DEFAULT_LOCALE;

/** An entry's title and data in the current content language. */
export function localised(title: string, data: Record<string, any> | null, translations: unknown): { title: string; data: Record<string, any> | null } {
  const l = currentContentLocale();
  if (l === DEFAULT_LOCALE || !data) return { title, data };
  const t = (translations as EntryTranslations | null)?.[l as Exclude<Locale, 'en'>];
  if (!t) return { title, data };
  return { title: nonEmpty(t.title) ? t.title : title, data: t.data ? (overlay(data, t.data) as Record<string, any>) : data };
}
