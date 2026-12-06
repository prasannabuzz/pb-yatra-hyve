/**
 * Languages (7.1): find every message the code can show, and check the catalogues against them.
 *
 *   npx tsx scripts/i18n/extract.ts            report per catalogue: translated, missing, unused, broken
 *   npx tsx scripts/i18n/extract.ts --missing  print the missing messages of each catalogue as JSON (for translators)
 *
 * Messages are the English string literals passed to:
 *   - tt()/tx() in the consumer site and the Business portal;
 *   - st(locale, …), translatable(…) and `new AppError(code, …)` in the API (its error messages).
 * A message built at run time (a template literal) can't be translated and stays English.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import * as shared from '@yatrahyve/shared';
import { OFFERINGS, PRODUCT_LIFECYCLES, STATIC_PAGE_SEO, isLabelTable } from '@yatrahyve/shared';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface CatalogueSpec {
  name: string;
  /** Source folder, relative to the repository. */
  src: string;
  /** Catalogue files per language, relative to the repository. */
  catalogues: Record<string, string>;
  /** Call name → index of the message argument. */
  calls: Record<string, number>;
  /** `new X(…)` → index of the message argument. */
  constructors?: Record<string, number>;
  /** Also the texts of the shared label tables the app uses (translated at start, see translateLabelTables). */
  labelTables?: boolean;
  /** Further messages that come from shared data rather than calls. */
  extra?: () => string[];
}

/** Booking status labels per product: the API sends them in English (`statusLabel`) and the sites show tt(statusLabel). */
const lifecycleTexts = () => Object.values(PRODUCT_LIFECYCLES).flatMap((l) => Object.values(l.labels));
const staticSeoTexts = () => Object.values(STATIC_PAGE_SEO).flatMap((p) => [p.title, p.description, p.crumb].filter((x): x is string => !!x));

export const SPECS: CatalogueSpec[] = [
  { name: 'web', src: 'apps/web/src', catalogues: { ne: 'apps/web/src/locales/ne.json' }, calls: { tt: 0, tx: 0 }, labelTables: true, extra: () => [...staticSeoTexts(), ...lifecycleTexts()] },
  // The portal shows the offering names with tt(o.label) (storefront products, travel policies).
  { name: 'business', src: 'apps/business/src', catalogues: { ne: 'apps/business/src/locales/ne.json' }, calls: { tt: 0, tx: 0 }, labelTables: true, extra: () => [...OFFERINGS.map((o) => o.label), ...lifecycleTexts()] },
  { name: 'api', src: 'apps/api/src', catalogues: { ne: 'apps/api/src/locales/ne.json' }, calls: { st: 1, translatable: 0 }, constructors: { AppError: 1 } },
];

function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && e.name !== 'locales') out.push(...files(p));
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

const literal = (n: ts.Node | undefined): string | null => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null);

/** The messages in a source folder: message → files it appears in. */
export function extract(spec: CatalogueSpec): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const add = (msg: string, file: string) => {
    // Nothing to translate in a message of placeholders and punctuation (` · {0}`).
    if (!/\p{L}/u.test(msg.replace(/\{\d+\}/g, ''))) return;
    const rel = path.relative(ROOT, file);
    const list = found.get(msg) ?? [];
    if (!list.includes(rel)) list.push(rel);
    found.set(msg, list);
  };
  const sources = files(path.join(ROOT, spec.src)).map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }));
  if (spec.labelTables) {
    for (const [name, table] of Object.entries(shared as Record<string, unknown>)) {
      if (!isLabelTable(name, table)) continue;
      const users = sources.filter((s) => new RegExp(`\\b${name}\\b`).test(s.text));
      if (!users.length) continue;
      for (const v of Object.values(table)) {
        const text = typeof v === 'string' ? v : (v as { label?: unknown } | null)?.label;
        if (typeof text === 'string' && text.trim()) users.forEach((u) => add(text, u.file));
      }
    }
  }
  for (const msg of spec.extra?.() ?? []) add(msg, path.join(ROOT, 'packages/shared/src'));
  for (const { file, text } of sources) {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text in spec.calls) {
        const msg = literal(n.arguments[spec.calls[n.expression.text]]);
        if (msg?.trim()) add(msg, file);
      }
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && spec.constructors && n.expression.text in spec.constructors) {
        const msg = literal(n.arguments?.[spec.constructors[n.expression.text]]);
        if (msg?.trim()) add(msg, file);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return found;
}

const placeholders = (s: string) => new Set([...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]));
/**
 * A translation may use fewer placeholders than the English (English plural endings such as `{1}` → "s" have no
 * place in Nepali), but never one the English doesn't fill.
 */
const placeholdersOk = (msg: string, translation: string) => {
  const own = placeholders(msg);
  return [...placeholders(translation)].every((p) => own.has(p));
};

export interface CatalogueReport {
  name: string;
  locale: string;
  messages: number;
  translated: number;
  missing: string[];
  /** In the catalogue but no longer in the code. */
  unused: string[];
  /** Translations that use a placeholder the English message doesn't fill. */
  broken: { msg: string; translation: string }[];
}

export function check(spec: CatalogueSpec): CatalogueReport[] {
  const msgs = extract(spec);
  return Object.entries(spec.catalogues).map(([locale, file]) => {
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')) as Record<string, string>;
    const missing = [...msgs.keys()].filter((m) => !cat[m]);
    const unused = Object.keys(cat).filter((m) => !msgs.has(m));
    const broken = Object.entries(cat)
      .filter(([m, t]) => msgs.has(m) && !placeholdersOk(m, t))
      .map(([msg, translation]) => ({ msg, translation }));
    return { name: spec.name, locale, messages: msgs.size, translated: msgs.size - missing.length, missing, unused, broken };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const reports = SPECS.flatMap(check);
  if (process.argv.includes('--missing')) {
    console.log(JSON.stringify(Object.fromEntries(reports.map((r) => [`${r.name}:${r.locale}`, r.missing])), null, 2));
  } else {
    for (const r of reports) {
      console.log(`${r.name} (${r.locale}): ${r.translated}/${r.messages} translated (${Math.round((r.translated / Math.max(1, r.messages)) * 100)}%), ${r.missing.length} missing, ${r.unused.length} unused, ${r.broken.length} with wrong placeholders`);
      for (const b of r.broken) console.log(`  broken: ${JSON.stringify(b.msg)} → ${JSON.stringify(b.translation)}`);
    }
  }
}
