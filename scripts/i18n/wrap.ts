/**
 * Languages (7.1): wrap user-facing English in a React app's sources with the translation functions.
 *
 *   npx tsx scripts/i18n/wrap.ts apps/web/src [--dry]
 *
 * - JSX text → `{tt('…')}`. A sentence whose parts are only text, `{expressions}` and inline elements becomes one
 *   message with numbered placeholders: `{tx('Pay {0} by {1}', <strong>{amount}</strong>, time)}`, so a translation
 *   can reorder it.
 * - Text attributes (placeholder, title, aria-label, alt, label, hint…) and strings inside JSX expressions
 *   (ternaries, `&&`, template literals) → `tt(…)`.
 * - Object properties that carry text (label, title, description, hint, message…) and the messages passed to
 *   toast/setError-style calls → `tt(…)`.
 *
 * It runs again safely: anything already inside tt()/tx() is left alone. Review the diff: a string that is data
 * rather than text (a value sent to the API, compared in code) must be unwrapped by hand.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.argv[2];
const dry = process.argv.includes('--dry');
const i18nModule = process.argv.find((a) => a.startsWith('--module='))?.slice(9) ?? 'lib/i18n';
if (!root) throw new Error('usage: wrap.ts <src dir> [--dry] [--module=lib/i18n]');

const TEXT_ATTRS = new Set([
  'placeholder', 'title', 'aria-label', 'alt', 'label', 'hint', 'help', 'description', 'subtitle', 'heading', 'empty', 'emptyText',
  'note', 'caption', 'tooltip', 'confirmLabel', 'cancelLabel', 'message', 'text', 'legend', 'sub', 'cta', 'action', 'actionLabel',
  'eyebrow', 'lead', 'body', 'detail', 'footnote', 'error', 'success', 'question', 'prompt', 'busyLabel', 'submitLabel', 'emptyLabel',
]);
const TEXT_PROPS = new Set([
  'label', 'title', 'description', 'hint', 'help', 'text', 'message', 'placeholder', 'heading', 'subtitle', 'note', 'summary', 'cta',
  'caption', 'tooltip', 'empty', 'emptyText', 'confirmLabel', 'ariaLabel', 'lead', 'body', 'detail', 'eyebrow', 'question', 'answer',
  'short', 'long', 'blurb', 'tagline', 'sub', 'unit', 'action', 'reason', 'error', 'success', 'warning', 'info',
]);
const TEXT_CALLS = new Set(['toast', 'setError', 'setMessage', 'setNotice', 'setInfo', 'setWarning', 'setOk', 'setDone', 'setStatusText', 'alert', 'confirm', 'notify', 'setFlash']);
const INLINE_TAGS = new Set(['strong', 'em', 'b', 'i', 'u', 'span', 'a', 'code', 'br', 'abbr', 'time', 'kbd', 'small', 'sup', 'sub', 'mark', 'Link', 'NavLink', 'Money', 'Price']);
/** Properties whose values are never text even when they look like it. */
const SKIP_PROPS = new Set(['className', 'href', 'to', 'type', 'value', 'id', 'key', 'name', 'variant', 'size', 'icon', 'tone', 'code', 'path', 'url', 'src', 'autoComplete', 'inputMode', 'pattern', 'role', 'kind', 'status', 'method', 'target', 'rel']);

/** Values sent to the API that look like words (passenger titles). */
const DATA_WORDS = new Set(['Mr', 'Ms', 'Mrs', 'Miss', 'Mstr', 'Master', 'Dr']);
const hasLetters = (s: string) => /[A-Za-z]/.test(s);
/** A string literal (not JSX text) that reads as text rather than a code, class list, path or id. */
function looksLikeText(s: string) {
  const v = s.trim();
  if (!hasLetters(v) || v.length < 2) return false;
  if (DATA_WORDS.has(v)) return false;
  if (/^(https?:|mailto:|tel:|\/|#|\.|data:)/.test(v)) return false;
  if (/^[A-Z0-9_.:-]+$/.test(v)) return false; // CODES, IDs
  if (/[{}]/.test(v)) return false;
  if (/^[a-z0-9-]+(:[a-z0-9-]+)*$/.test(v)) return false; // css-ish or identifiers without spaces
  if (/\b(bg|text|px|py|mt|mb|ml|mr|grid|flex|rounded|ring|border|gap|w|h)-[a-z0-9]/.test(v) && !/[.!?]$/.test(v)) return false; // class lists
  return /\s/.test(v) || /^[A-Z][a-z]/.test(v) || /^[a-z]+[.!?]?$/.test(v);
}

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', middot: '·', times: '×', rarr: '→', larr: '←', copy: '©' };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m));

/** React's whitespace rule for JSX text. */
function jsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  let out = '';
  lines.forEach((line, i) => {
    let l = line.replace(/\t/g, ' ');
    if (i !== 0) l = l.replace(/^[ ]+/, '');
    if (i !== lines.length - 1) l = l.replace(/[ ]+$/, '');
    if (l) out += (out && i !== 0 ? ' ' : '') + l;
  });
  return decode(out);
}

type Edit = { start: number; end: number; build: () => string };

function processFile(file: string) {
  const text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits: Edit[] = [];
  let usesTt = false;
  let usesTx = false;

  /** The source of [start, end) with every edit inside it applied. */
  const apply = (start: number, end: number): string => {
    const inner = edits.filter((e) => e.start >= start && e.end <= end && !(e.start === start && e.end === end));
    // keep only outermost
    const top = inner.filter((e) => !inner.some((o) => o !== e && o.start <= e.start && o.end >= e.end && (o.start !== e.start || o.end !== e.end)));
    top.sort((a, b) => a.start - b.start);
    let out = '';
    let pos = start;
    for (const e of top) {
      out += text.slice(pos, e.start) + e.build();
      pos = e.end;
    }
    return out + text.slice(pos, end);
  };

  const isWrapped = (n: ts.Node) => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && (p.expression.text === 'tt' || p.expression.text === 'tx')) return true;
      if (ts.isJsxElement(p) || ts.isSourceFile(p) || ts.isBlock(p)) return false;
    }
    return false;
  };

  /** A string-ish expression in a text position → tt(...). Recurses through ternaries and logical operators. */
  function stringPosition(e: ts.Expression) {
    if (isWrapped(e)) return;
    if (ts.isParenthesizedExpression(e)) return stringPosition(e.expression);
    if (ts.isConditionalExpression(e)) {
      stringPosition(e.whenTrue);
      stringPosition(e.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) return stringPosition(e.right);
      if (k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken) {
        stringPosition(e.left);
        stringPosition(e.right);
      }
      return;
    }
    if ((ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) && looksLikeText(e.text)) {
      usesTt = true;
      const s = e.text;
      edits.push({ start: e.getStart(sf), end: e.getEnd(), build: () => `tt(${q(s)})` });
      return;
    }
    if (ts.isTemplateExpression(e)) {
      let msg = e.head.text;
      const args: ts.Expression[] = [];
      e.templateSpans.forEach((span, i) => {
        msg += `{${i}}` + span.literal.text;
        args.push(span.expression);
      });
      if (!looksLikeText(msg.replace(/\{\d+\}/g, ' x '))) return;
      if (/[{}]/.test(msg.replace(/\{\d+\}/g, ''))) return;
      usesTt = true;
      edits.push({ start: e.getStart(sf), end: e.getEnd(), build: () => `tt(${q(msg)}${args.map((a) => ', ' + apply(a.getStart(sf), a.getEnd())).join('')})` });
    }
  }

  const tagName = (n: ts.JsxElement | ts.JsxSelfClosingElement) => (ts.isJsxElement(n) ? n.openingElement.tagName : n.tagName).getText(sf);

  function children(node: ts.JsxElement | ts.JsxFragment) {
    const kids = node.children.filter((c) => !(ts.isJsxText(c) && !c.text.trim()) || /\S/.test(c.text));
    const all = [...node.children];
    const textKids = all.filter((c): c is ts.JsxText => ts.isJsxText(c) && hasLetters(jsxText(c.text)));
    if (!textKids.length) return;
    let meaningful = all.filter((c) => !(ts.isJsxText(c) && !c.text.trim() && /\n/.test(c.text)));
    // Icons and other self-closing decoration at either end are not part of the sentence.
    const decoration = (c: ts.Node) => ts.isJsxSelfClosingElement(c) && !INLINE_TAGS.has(tagName(c));
    while (meaningful.length && decoration(meaningful[0])) meaningful = meaningful.slice(1);
    while (meaningful.length && decoration(meaningful[meaningful.length - 1])) meaningful = meaningful.slice(0, -1);
    while (meaningful.length && ts.isJsxText(meaningful[0]) && !meaningful[0].text.trim()) meaningful = meaningful.slice(1);
    while (meaningful.length && ts.isJsxText(meaningful[meaningful.length - 1]) && !meaningful[meaningful.length - 1].text.trim()) meaningful = meaningful.slice(0, -1);
    const inline = meaningful.every((c) => {
      if (ts.isJsxText(c)) return true;
      if (ts.isJsxExpression(c)) return !!c.expression; // comments block merging
      if (ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c)) return INLINE_TAGS.has(tagName(c));
      return false;
    });
    const placeholders = meaningful.filter((c) => !ts.isJsxText(c) && !(ts.isJsxExpression(c) && c.expression && ts.isStringLiteral(c.expression)));
    void kids;
    if (inline && placeholders.length && meaningful.length > 1) {
      let msg = '';
      const args: ts.Node[] = [];
      for (const c of meaningful) {
        if (ts.isJsxText(c)) {
          // keep single spaces between parts on one line
          const raw = c.text;
          const norm = jsxText(raw);
          const lead = /^[ \t]+\S/.test(raw) || (/^[ \t]+$/.test(raw) && !/\n/.test(raw)) ? ' ' : '';
          const trail = /\S[ \t]+$/.test(raw) ? ' ' : '';
          msg += norm ? lead + norm + trail : !/\n/.test(raw) && raw.length ? ' ' : '';
        } else if (ts.isJsxExpression(c) && c.expression && ts.isStringLiteral(c.expression)) {
          msg += c.expression.text;
        } else {
          msg += `{${args.length}}`;
          args.push(c);
        }
      }
      msg = msg.replace(/\s+/g, ' ').trim();
      if (/[{}]/.test(msg.replace(/\{\d+\}/g, ''))) return; // literal braces: leave it
      usesTx = true;
      const first = meaningful[0];
      const last = meaningful[meaningful.length - 1];
      const startOf = (c: ts.Node) => (ts.isJsxText(c) ? c.pos + c.text.match(/^\s*/)![0].length : c.getStart(sf));
      const endOf = (c: ts.Node) => (ts.isJsxText(c) ? c.end - c.text.match(/\s*$/)![0].length : c.getEnd());
      const argSrc = (a: ts.Node) => {
        if (ts.isJsxExpression(a)) return apply(a.expression!.getStart(sf), a.expression!.getEnd());
        return apply(a.getStart(sf), a.getEnd());
      };
      edits.push({ start: startOf(first), end: endOf(last), build: () => `{tx(${q(msg)}${args.map((a) => ', ' + argSrc(a)).join('')})}` });
      // still visit the arguments for their own text
      return;
    }
    for (const c of textKids) {
      const raw = c.text;
      const norm = jsxText(raw).trim();
      if (/[{}]/.test(norm)) continue;
      const m = raw.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
      const start = c.pos + m[1].length;
      const end = c.end - m[3].length;
      usesTt = true;
      edits.push({ start, end, build: () => `{tt(${q(norm)})}` });
    }
  }

  function visit(n: ts.Node) {
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) children(n);
    if (ts.isJsxAttribute(n)) {
      const name = n.name.getText(sf);
      if (TEXT_ATTRS.has(name) && n.initializer) {
        if (ts.isStringLiteral(n.initializer) && looksLikeText(n.initializer.text) && !/[{}]/.test(n.initializer.text)) {
          usesTt = true;
          const s = n.initializer.text;
          const init = n.initializer;
          edits.push({ start: init.getStart(sf), end: init.getEnd(), build: () => `{tt(${q(s)})}` });
        } else if (ts.isJsxExpression(n.initializer) && n.initializer.expression) {
          stringPosition(n.initializer.expression);
        }
      }
    }
    if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) stringPosition(n.expression);
    if (ts.isPropertyAssignment(n) && !ts.isComputedPropertyName(n.name)) {
      const name = n.name.getText(sf).replace(/['"]/g, '');
      if (TEXT_PROPS.has(name) && !SKIP_PROPS.has(name)) stringPosition(n.initializer);
    }
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText(sf).replace(/^window\./, '');
      if (TEXT_CALLS.has(callee) && n.arguments[0]) stringPosition(n.arguments[0]);
    }
    n.forEachChild(visit);
  }
  visit(sf);
  if (!edits.length) return 0;

  let out = apply(0, text.length);
  const need = [usesTt && 'tt', usesTx && 'tx'].filter(Boolean) as string[];
  const mod = path.relative(path.dirname(file), path.join(root, i18nModule)).replace(/\\/g, '/');
  const spec = mod.startsWith('.') ? mod : `./${mod}`;
  const existing = out.match(new RegExp(`import \\{([^}]*)\\} from '${spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}';`));
  if (existing) {
    const have = existing[1].split(',').map((s) => s.trim()).filter(Boolean);
    const all = [...new Set([...have, ...need])].sort();
    out = out.replace(existing[0], `import { ${all.join(', ')} } from '${spec}';`);
  } else {
    // after the last import
    const imports = [...out.matchAll(/^import[\s\S]*?;\s*$/gm)];
    const at = imports.length ? imports[imports.length - 1].index! + imports[imports.length - 1][0].length : 0;
    out = out.slice(0, at) + `\nimport { ${need.sort().join(', ')} } from '${spec}';` + out.slice(at);
  }
  if (!dry) fs.writeFileSync(file, out);
  return edits.length;
}

const files: string[] = [];
const walk = (d: string) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) {
      if (['demo', 'preview', 'locales', 'node_modules'].includes(f.name)) continue;
      walk(p);
    } else if (/\.tsx$/.test(f.name)) files.push(p);
  }
};
walk(root);
let total = 0;
for (const f of files) {
  const n = processFile(f);
  if (n) console.log(`${String(n).padStart(4)}  ${path.relative(root, f)}`);
  total += n;
}
console.log(`${total} edits in ${files.length} files${dry ? ' (dry run)' : ''}`);
