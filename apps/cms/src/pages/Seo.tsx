import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, AlertTriangle, Globe2 } from 'lucide-react';
import { CMS_TYPE_LABELS, ROBOTS_LINE, type SeoFields as Seo, type SeoSettings } from '@yatrahyve/shared';
import { ApiError, get, patch, type Entry } from '../api';
import { useCms } from '../context';
import { SeoFields } from '../components/fields';
import { slugPrefix } from '../components/TypeForms';
import { ImageField } from '../components/MediaPicker';
import { Btn, DataTable, Drawer, ErrorNote, Field, Input, LiveBadge, Loading, Notice, PageHeader, Panel, SearchBox, SelectSm, Tag, Textarea, Toggle, type Column } from '../components/ui';

type Item = Entry & { seo: Seo; path: string | null; issues: string[]; canEditSeo: boolean };
interface SiteReport {
  checks: string[];
  baseUrl: string;
  allowIndexing: boolean;
}
const pathOf = (e: Entry, slug = e.slug) => (e.type === 'homepage' ? '/' : `${slugPrefix(e.type, e.data)}${slug ?? ''}`);

export function SeoPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [sel, setSel] = useState<Item | null>(null);
  const [site, setSite] = useState<SiteReport | null>(null);
  const { area, cap } = useCms();
  const manager = area('seo') || cap('settings');
  const load = useCallback(() => {
    get<{ items: Item[]; site: SiteReport }>('/seo')
      .then((r) => {
        setItems(r.items);
        setSite(r.site);
      })
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const rows = useMemo(() => (items ?? []).filter((i) => (!filter || (filter === 'issues' ? i.issues.length : i.type === filter)) && (!q || `${i.title} ${i.slug}`.toLowerCase().includes(q.toLowerCase()))), [items, q, filter]);
  const ok = (items ?? []).filter((i) => !i.issues.length).length;
  const columns: Column<Item>[] = [
    { key: 'title', label: 'Content', render: (i) => <span><span className="block font-semibold text-ink">{i.title}</span><span className="font-mono text-[11px] text-ink-faint">{pathOf(i)}</span></span>, sort: (i) => i.title },
    { key: 'type', label: 'Type', render: (i) => <Tag>{CMS_TYPE_LABELS[i.type].one}</Tag> },
    { key: 'seo', label: 'SEO title', render: (i) => <span className="block max-w-[260px] truncate text-xs text-ink-soft">{i.seo.title || <i className="text-ink-faint">—</i>}</span> },
    { key: 'issues', label: 'Checks', render: (i) => (i.issues.length ? <span className="flex flex-wrap gap-1">{i.issues.map((x) => <Tag key={x} tone="warning">{x}</Tag>)}</span> : <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Good</span>), sort: (i) => i.issues.length },
    { key: 'live', label: 'On site', render: (i) => <LiveBadge state={i.liveState} changes={i.hasUnpublishedChanges} /> },
  ];
  return (
    <div className="space-y-5">
      <PageHeader
        title="SEO management"
        subtitle="Titles, descriptions and sharing images for every page, article and destination. Changes are saved as drafts and go live when published."
        actions={
          <span className="flex gap-2">
            <a href="/api/cms/sitemap.xml" target="_blank" rel="noreferrer"><Btn variant="secondary"><ExternalLink className="h-4 w-4" /> sitemap.xml</Btn></a>
            <a href="/api/cms/robots.txt" target="_blank" rel="noreferrer"><Btn variant="secondary"><ExternalLink className="h-4 w-4" /> robots.txt</Btn></a>
          </span>
        }
      />
      <ErrorNote msg={err} />
      {items && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Panel><p className="text-xs font-semibold text-ink-soft">Pages, articles & destinations</p><p className="text-2xl font-extrabold text-ink">{items.length}</p></Panel>
          <Panel><p className="text-xs font-semibold text-ink-soft">All checks passing</p><p className="text-2xl font-extrabold text-emerald-700">{ok}</p></Panel>
          <Panel><p className="text-xs font-semibold text-ink-soft">Need attention</p><p className="flex items-center gap-2 text-2xl font-extrabold text-marigold-700"><AlertTriangle className="h-5 w-5" /> {items.length - ok}</p></Panel>
        </div>
      )}
      {site && site.checks.length > 0 && (
        <Notice tone={site.allowIndexing ? 'warning' : 'danger'}>
          <p className="font-bold">Site-wide</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{site.checks.map((c) => <li key={c}>{c}</li>)}</ul>
        </Notice>
      )}
      <Notice>
        Every page of the customer site is served with its title, description, canonical URL, sharing image and structured data (JSON-LD) already in the HTML, so search engines and link previews see them without running JavaScript. The sitemap at <b>/sitemap.xml</b> lists published pages, articles and destinations that are allowed in search engines and don’t point their canonical URL elsewhere.
      </Notice>
      {manager && <SiteSeoPanel onSaved={load} />}
      <Panel flush>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <SearchBox value={q} onChange={setQ} placeholder="Search titles and URLs" />
          <SelectSm label="Filter" value={filter} onChange={setFilter}>
            <option value="">Everything</option>
            <option value="issues">Needs attention</option>
            <option value="page">Pages</option>
            <option value="article">Articles</option>
            <option value="destination">Destinations</option>
            <option value="homepage">Homepage</option>
          </SelectSm>
        </div>
        {!items ? <Loading /> : <DataTable rows={rows} rowKey={(i) => i.id} columns={columns} onRowClick={setSel} cardTitle={(i) => i.title} />}
      </Panel>
      {sel && <SeoDrawer item={sel} onClose={() => setSel(null)} onSaved={() => (setSel(null), load())} />}
    </div>
  );
}

function SeoDrawer({ item, onClose, onSaved }: { item: Item; onClose: () => void; onSaved: () => void }) {
  const { toast } = useCms();
  const [seo, setSeo] = useState<Seo>(item.seo);
  const [slug, setSlug] = useState(item.slug ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const editPath = item.type === 'homepage' ? '/homepage' : `/content/${item.type}/${item.id}`;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await patch(`/seo/${item.id}`, { seo, ...(item.type !== 'homepage' ? { slug } : {}), version: item.version });
      toast('SEO saved as a draft — publish the item to apply it');
      onSaved();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={item.title}
      footer={
        <div className="flex justify-between gap-2">
          <Link to={editPath}><Btn variant="secondary">Open full editor</Btn></Link>
          {item.canEditSeo && <Btn onClick={save} loading={busy}>Save SEO</Btn>}
        </div>
      }
    >
      <div className="space-y-4">
        <ErrorNote msg={err} />
        {item.type !== 'homepage' && (
          <Field label="URL slug" hint="Changing the URL of live content breaks existing links and search rankings.">
            <div className="flex items-center rounded-lg border border-line-strong bg-cloud pl-3 text-sm text-ink-faint">
              {slugPrefix(item.type, item.data)}
              <Input value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} className="border-0 bg-transparent px-1 focus:ring-0" disabled={!item.canEditSeo} />
            </div>
          </Field>
        )}
        <SeoFields value={seo} onChange={setSeo} fallbackTitle={item.title} fallbackDescription={item.data.excerpt} path={pathOf(item, slug)} disabled={!item.canEditSeo} />
      </div>
    </Drawer>
  );
}

/** Site SEO (4.4): indexing, robots.txt rules, organisation logo and Twitter handle. */
function SiteSeoPanel({ onSaved }: { onSaved: () => void }) {
  const { toast } = useCms();
  const [s, setS] = useState<SeoSettings | null>(null);
  const [robots, setRobots] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<{ settings: SeoSettings; robotsTxt: string }>('/seo/settings')
      .then((r) => {
        setS(r.settings);
        setRobots(r.robotsTxt);
      })
      .catch((e) => setErr(e.message));
  }, []);
  if (!s) return err ? <ErrorNote msg={err} /> : null;
  const up = (p: Partial<SeoSettings>) => setS({ ...s, ...p });
  const bad = s.robotsExtra.split(/\r?\n/).filter((l) => !ROBOTS_LINE.test(l));
  const save = async () => {
    if (!s.allowIndexing && !window.confirm('Close the whole site to search engines? Pages drop out of search results until you turn this back on.')) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await patch<{ settings: SeoSettings; robotsTxt: string }>('/seo/settings', { allowIndexing: s.allowIndexing, robotsExtra: s.robotsExtra, organizationLogoId: s.organizationLogoId ?? null, twitterSite: s.twitterSite });
      setS(r.settings);
      setRobots(r.robotsTxt);
      toast('Site SEO saved — live now');
      onSaved();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={<span className="flex items-center gap-1.5"><Globe2 className="h-4 w-4" /> Site SEO</span>} subtitle="Applies to the whole customer site as soon as you save; no publishing step.">
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <ErrorNote msg={err} />
          <Toggle checked={s.allowIndexing} onChange={(v) => up({ allowIndexing: v })} label="Allow search engines" hint="Turn off for a staging site or before launch: robots.txt blocks everything and every page says noindex." />
          <Field label="Extra robots.txt rules" hint="Added after the built-in rules, which keep crawlers out of checkout, accounts, bookings and tickets." error={bad.length ? `Not a robots.txt rule: “${bad[0]}”` : null}>
            <Textarea rows={5} value={s.robotsExtra} onChange={(e) => up({ robotsExtra: e.target.value })} placeholder={'User-agent: ExampleBot\nDisallow: /'} className="font-mono text-xs" disabled={!s.allowIndexing} />
          </Field>
          <ImageField label="Organisation logo" value={s.organizationLogoId ?? null} onChange={(v) => up({ organizationLogoId: v })} aspect="aspect-square" />
          <Field label="Twitter / X handle" hint="Shown on link previews, e.g. @yatrahyve."><Input value={s.twitterSite} onChange={(e) => up({ twitterSite: e.target.value.trim() })} placeholder="@handle" /></Field>
          <Btn onClick={save} loading={busy} disabled={bad.length > 0}>Save site SEO</Btn>
        </div>
        <Field label="robots.txt as served now">
          <pre className="max-h-80 overflow-auto rounded-lg border border-line bg-cloud p-3 font-mono text-[11px] leading-relaxed text-ink-soft">{robots}</pre>
        </Field>
      </div>
    </Panel>
  );
}
