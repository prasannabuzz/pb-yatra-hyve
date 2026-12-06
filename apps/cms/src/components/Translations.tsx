import { useState } from 'react';
import { Languages } from 'lucide-react';
import { LOCALES, LOCALE_NAMES, type Locale } from '@yatrahyve/shared';
import { Field, Input, Panel, Textarea } from './ui';

/**
 * Translations of an entry (7.1). Lists every text field of the English content with a box for its translation.
 * Only text is translated: images, links, codes, prices and switches always come from the English. An empty box
 * shows the English on the site. Translations are saved with the draft and go live when the entry is published.
 */
export type Translations = Partial<Record<string, { title?: string; data?: unknown }>>;

const LANGS = LOCALES.filter((l) => l !== 'en') as Exclude<Locale, 'en'>[];

/** Keys whose values are never prose: identifiers, links, codes, choices. */
const NOT_TEXT = /^(id|slug|code|url|href|link|to|path|product|origin|destination|placement|category|format|icon|type|key|kind|motif|tone|status|audience|calc|email|phone|phoneHref|phoneDisplay|author|canonicalUrl|couponCode|airportCode|packageCode|destinationCode|publishDate|color|colors|variant|target|currency|validFrom|validTo)$/;
const looksLikeData = (v: string) => /^(https?:|mailto:|tel:|\/|#[0-9a-f]{3,8}$)/i.test(v) || /^\d{4}-\d{2}-\d{2}/.test(v) || /^[A-Z0-9_-]{2,}$/.test(v) || /^\S+@\S+$/.test(v);
const isHtml = (v: string) => /<\/?(p|h[1-6]|ul|ol|li|strong|em|a|br)\b/i.test(v);

interface TextField {
  path: (string | number)[];
  english: string;
  html: boolean;
}

/** The text fields of English content, in reading order. */
export function textFields(data: unknown, path: (string | number)[] = []): TextField[] {
  if (typeof data === 'string') {
    const key = path[path.length - 1];
    if (!data.trim() || (typeof key === 'string' && (NOT_TEXT.test(key) || /(Id|Code|Href|Url)$/.test(key))) || looksLikeData(data)) return [];
    return [{ path, english: data, html: isHtml(data) }];
  }
  if (Array.isArray(data)) return data.flatMap((v, i) => textFields(v, [...path, i]));
  if (data && typeof data === 'object') return Object.entries(data).flatMap(([k, v]) => (k === 'seo' && path.length === 0 ? textFields(v, ['seo']) : textFields(v, [...path, k])));
  return [];
}

const getAt = (v: unknown, path: (string | number)[]): unknown => path.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as any)[k] : undefined), v);

/** Set a value at a path, creating arrays and objects like the English shape. */
function setAt(root: unknown, path: (string | number)[], value: string): unknown {
  if (!path.length) return value;
  const [k, ...rest] = path;
  if (typeof k === 'number') {
    const arr = Array.isArray(root) ? [...root] : [];
    while (arr.length <= k) arr.push(null);
    arr[k] = setAt(arr[k], rest, value);
    return arr;
  }
  const obj = root && typeof root === 'object' && !Array.isArray(root) ? { ...(root as Record<string, unknown>) } : {};
  obj[k] = setAt(obj[k], rest, value);
  return obj;
}

const human = (path: (string | number)[]) =>
  path
    .map((p) => (typeof p === 'number' ? `#${p + 1}` : p.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase())))
    .join(' › ');

export function TranslationsPanel({ title, data, value, onChange, disabled }: { title: string; data: unknown; value: Translations; onChange: (v: Translations) => void; disabled?: boolean }) {
  const [lang, setLang] = useState<Exclude<Locale, 'en'>>(LANGS[0]!);
  const [open, setOpen] = useState(false);
  if (!LANGS.length) return null;
  const fields = textFields(data);
  const t = value[lang] ?? {};
  const done = fields.filter((f) => String(getAt(t.data, f.path) ?? '').trim()).length + (t.title?.trim() ? 1 : 0);
  const total = fields.length + 1;
  const update = (patch: { title?: string; data?: unknown }) => onChange({ ...value, [lang]: { ...t, ...patch } });
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Languages className="h-4 w-4" /> Translations
        </span>
      }
      subtitle={`${LOCALE_NAMES[lang]}: ${done} of ${total} texts translated. Empty boxes show the English. Images, links and codes always come from the English.`}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {LANGS.length > 1 &&
            LANGS.map((l) => (
              <button key={l} type="button" onClick={() => setLang(l)} className={`rounded-full px-3 py-1 text-sm ${l === lang ? 'bg-brand-600 text-white' : 'bg-mist text-ink'}`}>
                {LOCALE_NAMES[l]}
              </button>
            ))}
          <button type="button" className="text-sm font-semibold text-brand-700 underline-offset-2 hover:underline" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide fields' : `Translate into ${LOCALE_NAMES[lang]}`}
          </button>
        </div>
        {open && (
          <div className="space-y-4" lang={lang}>
            <Field label="Title" hint={<span lang="en">English: {title}</span>}>
              <Input value={t.title ?? ''} onChange={(e) => update({ title: e.target.value })} disabled={disabled} />
            </Field>
            {fields.map((f) => {
              const v = String(getAt(t.data, f.path) ?? '');
              const set = (s: string) => update({ data: setAt(t.data, f.path, s) });
              return (
                <Field key={f.path.join('.')} label={human(f.path)} hint={<span lang="en" className="line-clamp-3">English: {f.html ? f.english.replace(/<[^>]+>/g, ' ') : f.english}</span>}>
                  {f.html || f.english.length > 120 ? (
                    <Textarea rows={f.html ? 8 : 3} value={v} onChange={(e) => set(e.target.value)} disabled={disabled} className={f.html ? 'font-mono text-[13px]' : undefined} placeholder={f.html ? 'HTML, as in the English: keep the tags (<p>, <h2>, <a href>…) and translate the words.' : undefined} />
                  ) : (
                    <Input value={v} onChange={(e) => set(e.target.value)} disabled={disabled} />
                  )}
                </Field>
              );
            })}
          </div>
        )}
      </div>
    </Panel>
  );
}
