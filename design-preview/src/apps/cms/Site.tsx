import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ChevronRight, Copy, Eye, EyeOff, GripVertical, Image as ImageIcon, IndentDecrease, IndentIncrease, Plus, Search, Trash2, UploadCloud, X } from 'lucide-react';
import { Scene } from '../../ds/art';
import { Badge, Button, cx, Drawer, EmptyState, Field, Input, Notice, Progress, Select, Switch, Textarea, useToast } from '../../ds/ui';
import { ENTRIES, HOME_SECTIONS, MEDIA, NAV_TREE, SEO_ROWS } from '../../data/cms';
import { S } from './CmsApp';
import { EntryStatusBadge, StudioTitle } from './Studio';

/* ================================================================== homepage builder */

export function Homepage() {
  const toast = useToast();
  const [sections, setSections] = useState(HOME_SECTIONS);
  const [sel, setSel] = useState(sections[0].id);
  const [dirty, setDirty] = useState(false);
  const move = (i: number, d: -1 | 1) => { const s = [...sections]; [s[i], s[i + d]] = [s[i + d], s[i]]; setSections(s); setDirty(true); };
  const cur = sections.find((s) => s.id === sel)!;
  const thumb = (k: string) => (
    <div className="flex h-full flex-col gap-1 p-1.5">
      {k === 'Hero' ? <><div className="h-2 w-2/3 rounded bg-white/80" /><div className="h-1.5 w-1/2 rounded bg-white/50" /><div className="mt-auto h-3 rounded bg-white" /></>
        : k.includes('grid') ? <div className="grid flex-1 grid-cols-3 gap-0.5">{Array.from({ length: 6 }, (_, i) => <span key={i} className="rounded-sm bg-current opacity-30" />)}</div>
          : k.includes('carousel') || k.includes('rail') ? <div className="flex flex-1 gap-0.5">{[0, 1, 2].map((i) => <span key={i} className="flex-1 rounded-sm bg-current opacity-30" />)}</div>
            : <><div className="h-1.5 w-1/2 rounded bg-current opacity-40" /><div className="h-1 w-3/4 rounded bg-current opacity-25" /><div className="h-1 w-2/3 rounded bg-current opacity-25" /></>}
    </div>
  );
  return (
    <div className="mx-auto max-w-7xl">
      <StudioTitle eyebrow="Website" title="Homepage" sub="Arrange sections, choose what each one shows, and preview before publishing. Live data sections (fares, search) always come from the product." action={<div className="flex gap-2"><a href="/preview/customer" target="_blank" rel="noreferrer"><Button><Eye className="h-4 w-4" />Open live preview</Button></a><Button variant="iris" disabled={!dirty} onClick={() => { setDirty(false); toast({ tone: 'success', title: 'Homepage sent for review' }); }}>Submit for review</Button></div>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <ol className="space-y-2">
          {sections.map((s, i) => (
            <li key={s.id}>
              <div onClick={() => setSel(s.id)} className={cx('flex cursor-pointer items-center gap-4 rounded-2xl border p-3 transition', sel === s.id ? 'border-iris-500 bg-iris-50/40 ring-4 ring-iris-100' : 'border-line hover:border-line-strong', !s.visible && 'opacity-60')}>
                <GripVertical className="h-4 w-4 text-ink-faint" />
                <div className={cx('h-14 w-20 shrink-0 overflow-hidden rounded-lg', s.kind === 'Hero' ? 'bg-brand-800 text-white' : 'bg-mist text-ink')}>{thumb(s.kind)}</div>
                <div className="min-w-0 flex-1"><p className="text-[11px] font-bold uppercase tracking-wider text-iris-600">{s.kind}</p><p className="truncate font-semibold">{s.title}</p><p className="truncate text-xs text-ink-faint">{s.source}</p></div>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <button disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${s.kind} up`} className="rounded-lg p-1.5 hover:bg-mist disabled:opacity-25"><ArrowUp className="h-4 w-4" /></button>
                  <button disabled={i === sections.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${s.kind} down`} className="rounded-lg p-1.5 hover:bg-mist disabled:opacity-25"><ArrowDown className="h-4 w-4" /></button>
                  <button onClick={() => { setSections(sections.map((x) => (x.id === s.id ? { ...x, visible: !x.visible } : x))); setDirty(true); }} aria-label={s.visible ? `Hide ${s.kind}` : `Show ${s.kind}`} className="rounded-lg p-1.5 hover:bg-mist">{s.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}</button>
                </div>
              </div>
            </li>
          ))}
          <li><button onClick={() => toast({ tone: 'info', title: 'Section picker (demo)' })} className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line py-4 text-sm font-semibold text-ink-faint hover:border-iris-300 hover:text-iris-700"><Plus className="h-4 w-4" />Add section</button></li>
        </ol>
        <aside className="h-fit rounded-3xl border border-line p-5 lg:sticky lg:top-32">
          <p className="text-[11px] font-bold uppercase tracking-wider text-iris-600">{cur.kind}</p>
          <div className="mt-4 space-y-4">
            <Field label="Heading"><Input defaultValue={cur.title} key={cur.id} onChange={() => setDirty(true)} /></Field>
            {cur.kind === 'Hero' && <><Field label="Subheading"><Textarea defaultValue="Flights, buses, stays and treks across Nepal and beyond." /></Field><Field label="Banner"><Select><option>Homepage hero · Dashain (published)</option><option>Homepage hero · New Year (scheduled)</option></Select></Field></>}
            {cur.kind.includes('grid') || cur.kind.includes('rail') || cur.kind.includes('carousel') ? <Field label="Items"><Select><option>Manual order</option><option>Automatic by priority</option><option>Most booked this month</option></Select></Field> : null}
            <Field label="Show to"><Select><option>Everyone</option><option>Nepal market</option><option>India market</option><option>Signed-in customers</option></Select></Field>
            <div className="flex items-center justify-between rounded-xl bg-mist p-3 text-sm"><span className="font-semibold">Visible on homepage</span><Switch tone="iris" label="Visible" checked={cur.visible} onChange={(v) => { setSections(sections.map((x) => (x.id === cur.id ? { ...x, visible: v } : x))); setDirty(true); }} /></div>
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ================================================================== banners */

export function Banners() {
  const banners = ENTRIES.filter((e) => e.type === 'banner' || e.type === 'offer');
  const weeks = Array.from({ length: 8 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i * 7 - 7); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); });
  const spans: Record<string, [number, number, string]> = { b1: [0, 2, 'bg-leaf-500'], b2: [0, 8, 'bg-leaf-500'], b3: [3, 6, 'bg-marigold-400'], o1: [0, 4, 'bg-leaf-500'], o2: [2, 7, 'bg-sky-500'] };
  return (
    <div className="mx-auto max-w-7xl">
      <StudioTitle eyebrow="Website" title="Banners & placements" sub="Where promotional content appears, for whom, and when. Overlaps in the same slot are flagged before publishing." action={<Link to={S('/edit/new-offer')}><Button variant="iris"><Plus className="h-4 w-4" />New banner</Button></Link>} />
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {banners.map((b) => (
          <Link key={b.id} to={S(`/edit/${b.id}`)} className="group overflow-hidden rounded-3xl border border-line hover:shadow-[var(--shadow-lift)]">
            <div className="relative h-36"><Scene motif={b.motif} className="h-full w-full" /><div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" /><p className="absolute bottom-3 left-4 right-4 font-display text-lg font-semibold text-white">{b.title}</p></div>
            <div className="flex items-center justify-between p-4"><span className="text-xs text-ink-faint">{b.type === 'banner' ? 'Homepage · hero/band' : 'Offers page · card'}</span><EntryStatusBadge s={b.status} /></div>
          </Link>
        ))}
      </div>
      <section className="mt-8 overflow-x-auto rounded-3xl border border-line">
        <div className="min-w-[760px]">
          <div className="grid grid-cols-[220px_repeat(8,1fr)] border-b border-line bg-cloud text-[11px] font-bold uppercase tracking-wider text-ink-faint"><div className="px-4 py-3">Placement schedule</div>{weeks.map((w, i) => <div key={w} className={cx('border-l border-line px-2 py-3', i === 1 && 'bg-iris-50 text-iris-700')}>{w}</div>)}</div>
          {banners.map((b) => { const [s, e, c] = spans[b.id] ?? [1, 3, 'bg-mist']; return (
            <div key={b.id} className="grid grid-cols-[220px_repeat(8,1fr)] border-b border-line last:border-0">
              <div className="truncate px-4 py-3 text-sm font-semibold">{b.title}</div>
              <div className="relative col-span-8 py-3">{Array.from({ length: 8 }, (_, i) => <span key={i} className="absolute inset-y-0 border-l border-line" style={{ left: `${(i / 8) * 100}%` }} />)}<span className={cx('relative block h-6 rounded-full', c)} style={{ marginLeft: `${(s / 8) * 100}%`, width: `${((e - s) / 8) * 100}%` }} /></div>
            </div>
          ); })}
        </div>
      </section>
      <Notice tone="warning" className="mt-4" title="Overlap in Homepage hero">“Dashain” and “New Year” both target the hero slot in week 4. The newer one wins unless you set an end date.</Notice>
    </div>
  );
}

/* ================================================================== navigation */

export function Navigation() {
  const toast = useToast();
  const [menu, setMenu] = useState<'header' | 'footer' | 'mobile'>('header');
  const [items, setItems] = useState(NAV_TREE);
  const [sel, setSel] = useState<string | null>('n1');
  const cur = items.find((i) => i.id === sel);
  const indent = (id: string, d: number) => setItems(items.map((i) => (i.id === id ? { ...i, depth: Math.max(0, Math.min(1, i.depth + d)) } : i)));
  return (
    <div className="mx-auto max-w-6xl">
      <StudioTitle eyebrow="Website" title="Navigation & menus" sub="Header, footer and mobile menus. Links are checked against published pages so nothing points to a draft." action={<Button variant="iris" onClick={() => toast({ tone: 'success', title: 'Menu sent for review' })}>Submit for review</Button>} />
      <div className="mb-5 flex gap-1 rounded-xl bg-mist p-1 sm:w-fit">{(['header', 'footer', 'mobile'] as const).map((m) => <button key={m} onClick={() => setMenu(m)} className={cx('flex-1 rounded-lg px-4 py-1.5 text-sm font-semibold capitalize sm:flex-none', menu === m ? 'bg-white shadow-sm' : 'text-ink-faint')}>{m} menu</button>)}</div>
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="rounded-3xl border border-line p-3">
          {items.map((i) => (
            <div key={i.id} onClick={() => setSel(i.id)} className={cx('flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5', sel === i.id ? 'bg-iris-50 ring-1 ring-iris-200' : 'hover:bg-mist')} style={{ marginLeft: i.depth * 28 }}>
              <GripVertical className="h-4 w-4 text-ink-faint" />
              {i.depth > 0 && <ChevronRight className="h-3.5 w-3.5 text-ink-faint" />}
              <span className="flex-1 text-sm font-semibold">{i.label}</span>
              <span className="hidden font-mono text-xs text-ink-faint sm:block">{i.url}</span>
            </div>
          ))}
          <button onClick={() => { const id = `n${Date.now()}`; setItems([...items, { id, label: 'New link', url: '/', depth: 0 }]); setSel(id); }} className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line py-3 text-sm font-semibold text-ink-faint hover:text-iris-700"><Plus className="h-4 w-4" />Add link</button>
        </div>
        {cur ? (
          <aside className="h-fit space-y-4 rounded-3xl border border-line p-5">
            <Field label="Label"><Input value={cur.label} onChange={(e) => setItems(items.map((i) => (i.id === cur.id ? { ...i, label: e.target.value } : i)))} /></Field>
            <Field label="Link to"><Select defaultValue={cur.url}><option value={cur.url}>{cur.url}</option><option>/destinations/pokhara</option><option>/offers</option><option>External URL…</option></Select></Field>
            <Field label="नेपाली label" optional><Input placeholder="उडान" /></Field>
            <div className="flex gap-2"><Button size="sm" onClick={() => indent(cur.id, -1)}><IndentDecrease className="h-4 w-4" />Outdent</Button><Button size="sm" onClick={() => indent(cur.id, 1)}><IndentIncrease className="h-4 w-4" />Indent</Button><Button size="sm" variant="ghost" className="ml-auto text-rhodo-600" onClick={() => { setItems(items.filter((i) => i.id !== cur.id)); setSel(null); }} aria-label="Remove link"><Trash2 className="h-4 w-4" /></Button></div>
          </aside>
        ) : <div className="rounded-3xl border border-dashed border-line"><EmptyState title="Select a link to edit" /></div>}
      </div>
    </div>
  );
}

/* ================================================================== media */

export function Media() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('All');
  const [sel, setSel] = useState<(typeof MEDIA)[number] | null>(null);
  const [drag, setDrag] = useState(false);
  const [uploading, setUploading] = useState<number | null>(null);
  const list = MEDIA.filter((m) => (kind === 'All' || (kind === 'Missing alt' ? !m.alt : m.kind === kind)) && m.name.includes(q.toLowerCase()));
  const upload = () => { setUploading(0); const t = setInterval(() => setUploading((u) => { if (u === null || u >= 100) { clearInterval(t); toast({ tone: 'success', title: 'Uploaded & optimised (demo)', body: 'Converted to WebP, 3 sizes generated.' }); return null; } return u + 20; }), 250); };
  return (
    <div className="mx-auto max-w-7xl">
      <StudioTitle eyebrow="Assets" title="Media library" sub="Images are optimised on upload. Assets in use can’t be deleted until they’re replaced." />
      <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); upload(); }}
        className={cx('mb-6 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed px-6 py-8 text-center transition', drag ? 'border-iris-500 bg-iris-50' : 'border-line')}>
        <UploadCloud className="h-8 w-8 text-iris-600" />
        <p className="mt-2 font-semibold">Drop images here, or <button onClick={upload} className="text-iris-700 underline">browse</button></p>
        <p className="text-xs text-ink-faint">JPG, PNG, WebP or SVG up to 10 MB · nothing is uploaded in the preview</p>
        {uploading !== null && <div className="mt-4 w-64"><Progress value={uploading} tone="iris" /></div>}
      </div>
      <div className="mb-5 flex flex-wrap gap-2">
        <div className="relative w-64"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search file names" aria-label="Search media" className="h-10 w-full rounded-xl border border-line pl-9 pr-3 text-sm focus:border-iris-500 focus:outline-none" /></div>
        {['All', 'Image', 'Illustration', 'Missing alt'].map((k) => <button key={k} onClick={() => setKind(k)} className={cx('rounded-xl px-3.5 py-2 text-sm font-semibold', kind === k ? 'bg-ink text-white' : 'bg-mist text-ink-soft')}>{k}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {list.map((m) => (
          <button key={m.id} onClick={() => setSel(m)} className="group overflow-hidden rounded-2xl text-left ring-1 ring-line transition hover:ring-2 hover:ring-iris-500">
            <div className="relative"><Scene motif={m.motif} className="h-32 w-full" />{!m.alt && <Badge tone="warning" className="absolute left-2 top-2">No alt</Badge>}</div>
            <div className="p-2.5"><p className="truncate text-[13px] font-semibold">{m.name}</p><p className="text-[11px] text-ink-faint">{m.dims} · {m.size}</p></div>
          </button>
        ))}
      </div>
      <Drawer open={!!sel} onClose={() => setSel(null)} title={sel?.name} subtitle={sel ? `${sel.kind} · ${sel.dims} · ${sel.size}` : ''} width="max-w-md"
        footer={<><Button variant="ghost" className="text-rhodo-600" disabled={(sel?.used ?? 0) > 0}><Trash2 className="h-4 w-4" />Delete</Button><Button variant="iris" onClick={() => { setSel(null); toast({ tone: 'success', title: 'Alt text saved' }); }}>Save</Button></>}>
        {sel && (
          <div className="space-y-5">
            <Scene motif={sel.motif} className="h-52 w-full rounded-2xl" />
            <Field label="Alt text" hint="Describe what’s in the image for screen readers and search." error={!sel.alt ? 'Required before this image can be published' : undefined}><Textarea defaultValue={sel.alt} /></Field>
            <Field label="Credit" optional><Input placeholder="Photographer or source" /></Field>
            <div><p className="mb-2 text-[13px] font-semibold">Used in {sel.used} place{sel.used === 1 ? '' : 's'}</p>{sel.used > 0 ? <ul className="space-y-1 text-sm text-ink-soft">{ENTRIES.filter((e) => e.motif === sel.motif).slice(0, sel.used).map((e) => <li key={e.id} className="flex items-center gap-2"><ImageIcon className="h-3.5 w-3.5" />{e.title}</li>)}</ul> : <p className="text-sm text-ink-faint">Not used. Safe to delete.</p>}</div>
            <button className="flex items-center gap-1.5 text-sm font-semibold text-iris-700" onClick={() => toast({ tone: 'success', title: 'URL copied' })}><Copy className="h-4 w-4" />Copy CDN URL</button>
          </div>
        )}
      </Drawer>
    </div>
  );
}

/* ================================================================== SEO */

export function Seo() {
  const toast = useToast();
  const [open, setOpen] = useState<(typeof SEO_ROWS)[number] | null>(null);
  const avg = Math.round(SEO_ROWS.reduce((a, r) => a + r.score, 0) / SEO_ROWS.length);
  return (
    <div className="mx-auto max-w-6xl">
      <StudioTitle eyebrow="Discovery" title="SEO" sub="Titles, descriptions, structured data and sitemap for every public URL. Served to crawlers server-side." action={<Button onClick={() => toast({ tone: 'info', title: 'Sitemap regenerated (demo)' })}>Regenerate sitemap</Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        {[['Site score', `${avg}/100`], ['URLs in sitemap', '1,284'], ['Issues', String(SEO_ROWS.reduce((a, r) => a + r.issues.length, 0))], ['robots.txt', 'Managed']].map(([k, v]) => <div key={k} className="rounded-2xl border border-line p-4"><p className="text-xs text-ink-faint">{k}</p><p className="mt-1 font-display text-2xl font-semibold">{v}</p></div>)}
      </div>
      <div className="overflow-hidden rounded-3xl border border-line">
        {SEO_ROWS.map((r) => (
          <button key={r.url} onClick={() => setOpen(r)} className="flex w-full flex-wrap items-center gap-4 border-b border-line px-5 py-4 text-left last:border-0 hover:bg-cloud">
            <span className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-mono text-sm font-bold', r.score >= 85 ? 'bg-leaf-50 text-leaf-700' : r.score >= 70 ? 'bg-marigold-50 text-marigold-700' : 'bg-rhodo-50 text-rhodo-700')}>{r.score}</span>
            <span className="min-w-0 flex-1"><span className="block truncate font-mono text-xs text-ink-faint">{r.url}</span><span className="block truncate font-semibold">{r.title}</span></span>
            <span className="flex flex-wrap gap-1">{r.issues.length ? r.issues.map((i) => <Badge key={i} tone="warning">{i}</Badge>) : <Badge tone="success">No issues</Badge>}</span>
          </button>
        ))}
      </div>
      <Drawer open={!!open} onClose={() => setOpen(null)} title="Edit SEO" subtitle={open?.url} footer={<><Button variant="ghost" onClick={() => setOpen(null)}><X className="h-4 w-4" />Cancel</Button><Button variant="iris" onClick={() => { setOpen(null); toast({ tone: 'success', title: 'SEO saved as draft' }); }}>Save</Button></>}>
        {open && (
          <div className="space-y-5">
            <Field label="Title" hint={`${open.title.length} / 60`}><Input defaultValue={open.title} /></Field>
            <Field label="Description" hint={`${open.desc.length} / 155`}><Textarea defaultValue={open.desc} /></Field>
            <div className="rounded-2xl border border-line p-4"><p className="text-xs text-[#4d5156]">yatrahyve.com{open.url.replace(/\//g, ' › ')}</p><p className="mt-1 truncate text-lg text-[#1a0dab]">{open.title.slice(0, 60)}{open.title.length > 60 && '…'}</p><p className="line-clamp-2 text-sm text-[#4d5156]">{open.desc || 'No description — search engines will pick text from the page.'}</p></div>
            <Field label="Structured data"><Select><option>Auto · {open.url.includes('destinations') ? 'TouristDestination' : open.url.includes('flights') ? 'Flight route (Offer)' : 'WebPage'}</option><option>None</option></Select></Field>
          </div>
        )}
      </Drawer>
    </div>
  );
}
