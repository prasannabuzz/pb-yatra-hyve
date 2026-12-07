import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Bold, CalendarClock, Check, Eye, EyeOff, Heading2, History, ImagePlus, Italic, Link2, List, Monitor, Quote, Send, Smartphone, Tablet, Undo2, MessageSquare, CheckCircle2,
} from 'lucide-react';
import { Scene, type Motif } from '../../ds/art';
import { Avatar, Badge, Button, cx, DemoBadge, Field, Input, Modal, Notice, Progress, Select, Switch, Tabs, Textarea, useToast } from '../../ds/ui';
import { COMMENTS, ENTRIES, MEDIA, TYPES, VERSIONS, type Entry, type EntryStatus } from '../../data/cms';
import { S } from './CmsApp';
import { EntryStatusBadge } from './Studio';

const FLOW: EntryStatus[] = ['Draft', 'In review', 'Approved', 'Published'];
const BODY = `<p>Pokhara wakes up slowly. Fishing boats drift across Phewa Lake while the first light catches Machhapuchhre, and by eight the lakeside cafés fill with trekkers comparing routes.</p><h2>When to go</h2><p>October to November gives the clearest mountain views; March and April bring rhododendrons. Monsoon (June–August) is green and quiet, with clouds over the peaks most afternoons.</p><h2>Don't miss</h2><ul><li>Sunrise from Sarangkot, 30 minutes by taxi</li><li>A rowing boat to Tal Barahi temple</li><li>Tandem paragliding over the lake</li></ul><blockquote>Book the 07:45 flight from Kathmandu: the mountains are almost always out on the way in.</blockquote>`;

function blank(type: string): Entry {
  return { id: `new-${type}`, type, title: '', slug: '', status: 'Draft', author: 'You', updated: 'Not saved', updatedMin: 0, locales: ['EN'], motif: 'peaks', excerpt: '', seoScore: 0, version: 0 };
}

export function Editor() {
  const { id = '' } = useParams();
  const toast = useToast();
  const type = id.startsWith('new-') ? id.slice(4) : ENTRIES.find((e) => e.id === id)?.type ?? 'article';
  const [entry, setEntry] = useState<Entry>(() => ENTRIES.find((e) => e.id === id) ?? blank(type));
  const [tab, setTab] = useState<'content' | 'seo' | 'settings'>('content');
  const [preview, setPreview] = useState(false);
  const [device, setDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [side, setSide] = useState<'workflow' | 'history' | 'comments'>('workflow');
  const [locale, setLocale] = useState<'EN' | 'NE'>('EN');
  const [media, setMedia] = useState(false);
  const [schedule, setSchedule] = useState(false);
  const [html, setHtml] = useState(entry.type === 'article' && entry.id !== `new-${type}` ? BODY : '<p></p>');
  const [metaTitle, setMetaTitle] = useState(entry.title);
  const [metaDesc, setMetaDesc] = useState(entry.excerpt);
  const [dirty, setDirty] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const set = (p: Partial<Entry>) => { setEntry((e) => ({ ...e, ...p })); setDirty(true); };
  const move = (status: EntryStatus, msg: string, extra: Partial<Entry> = {}) => { setEntry((e) => ({ ...e, status, version: e.version + 1, updated: 'just now', ...extra })); setDirty(false); toast({ tone: 'success', title: msg, body: 'Saved in this preview only.' }); };
  const exec = (cmd: string, val?: string) => { editorRef.current?.focus(); document.execCommand(cmd, false, val); setDirty(true); };
  const t = TYPES[entry.type] ?? TYPES.article;
  const titleLen = (metaTitle || entry.title).length;
  const descLen = metaDesc.length;
  const step = entry.status === 'Scheduled' ? 3 : Math.max(0, FLOW.indexOf(entry.status));

  const primary = (() => {
    switch (entry.status) {
      case 'Draft': case 'Unpublished': return <Button variant="iris" size="sm" disabled={!entry.title} onClick={() => move('In review', 'Submitted for review', { reviewer: 'Asmita Rai' })}><Send className="h-4 w-4" />Submit for review</Button>;
      case 'In review': return <><Button size="sm" onClick={() => move('Draft', 'Changes requested')}>Request changes</Button><Button variant="iris" size="sm" onClick={() => move('Approved', 'Approved')}><Check className="h-4 w-4" />Approve</Button></>;
      case 'Approved': return <><Button size="sm" onClick={() => setSchedule(true)}><CalendarClock className="h-4 w-4" />Schedule</Button><Button variant="iris" size="sm" onClick={() => move('Published', 'Published to yatrahyve.com')}>Publish now</Button></>;
      case 'Scheduled': return <><Button size="sm" onClick={() => move('Approved', 'Schedule removed', { scheduled: undefined })}>Unschedule</Button><Button variant="iris" size="sm" onClick={() => move('Published', 'Published now')}>Publish now</Button></>;
      case 'Published': return <><Button size="sm" onClick={() => move('Unpublished', 'Unpublished')}>Unpublish</Button><Button variant="iris" size="sm" disabled={!dirty} onClick={() => move('In review', 'Changes sent for review')}>Submit changes</Button></>;
    }
  })();

  const widths = { desktop: '100%', tablet: '768px', mobile: '390px' };
  return (
    <div className="flex min-h-[calc(100vh-var(--chrome))] flex-col bg-white">
      {/* top bar */}
      <header className="sticky top-[var(--chrome)] z-40 flex flex-wrap items-center gap-2 border-b border-line bg-white/95 px-3 py-2.5 backdrop-blur sm:px-5">
        <Link to={S(`/content/${entry.type}`)} className="rounded-lg p-2 hover:bg-mist" aria-label={`Back to ${t.plural}`}><ArrowLeft className="h-5 w-5" /></Link>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-xs text-ink-faint">{t.plural} <DemoBadge className="scale-90" /></p>
          <p className="flex items-center gap-2 truncate font-semibold">{entry.title || `Untitled ${t.label.toLowerCase()}`} <EntryStatusBadge s={entry.status} /></p>
        </div>
        <span className="hidden text-xs text-ink-faint md:block">{dirty ? 'Unsaved changes' : entry.version ? `Saved · v${entry.version}` : 'New'}</span>
        <div className="flex rounded-lg bg-mist p-0.5 text-xs font-bold" role="radiogroup" aria-label="Language">{(['EN', 'NE'] as const).map((l) => <button key={l} role="radio" aria-checked={locale === l} onClick={() => setLocale(l)} className={cx('rounded-md px-2.5 py-1', locale === l ? 'bg-white shadow-sm' : 'text-ink-faint')}>{l}</button>)}</div>
        <Button size="sm" variant="ghost" onClick={() => { setDirty(false); toast({ tone: 'success', title: 'Draft saved' }); }} disabled={!dirty}>Save draft</Button>
        <Button size="sm" variant={preview ? 'dark' : 'outline'} onClick={() => setPreview((p) => !p)} aria-pressed={preview}>{preview ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}<span className="hidden sm:inline">{preview ? 'Close preview' : 'Preview'}</span></Button>
        {primary}
      </header>

      <div className={cx('grid flex-1', preview ? 'lg:grid-cols-2' : 'lg:grid-cols-[1fr_340px]')}>
        {/* editor */}
        <div className={cx('min-w-0 px-4 py-6 sm:px-10', preview && 'hidden lg:block')}>
          <div className="mx-auto max-w-3xl">
            {locale === 'NE' && <Notice tone="info" title="Editing the नेपाली version" className="mb-5">Untranslated fields fall back to English on the site. Machine translation is not used.</Notice>}
            <Tabs tone="iris" value={tab} onChange={setTab} items={[{ value: 'content', label: 'Content' }, { value: 'seo', label: 'SEO & sharing' }, { value: 'settings', label: 'Settings' }]} />
            {tab === 'content' && (
              <div className="mt-6 space-y-6">
                <input value={entry.title} onChange={(e) => set({ title: e.target.value, slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') })} placeholder={`${t.label} title`} aria-label="Title" className="w-full bg-transparent font-display text-4xl font-semibold tracking-tight placeholder:text-line-strong focus:outline-none" />
                <p className="flex items-center gap-1 font-mono text-xs text-ink-faint">yatrahyve.com{t.urlBase}<input value={entry.slug} onChange={(e) => set({ slug: e.target.value })} aria-label="URL slug" className="min-w-0 flex-1 rounded bg-mist px-1.5 py-0.5 text-ink focus:outline-none focus:ring-2 focus:ring-iris-200" /></p>
                <div className="group relative overflow-hidden rounded-2xl">
                  <Scene motif={entry.motif} className="h-64 w-full" />
                  <div className="absolute inset-0 flex items-end justify-between bg-gradient-to-t from-black/50 to-transparent p-4 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                    <span className="text-xs text-white">Hero image · 2400×1600 · alt text set</span>
                    <Button size="sm" onClick={() => setMedia(true)}><ImagePlus className="h-4 w-4" />Replace</Button>
                  </div>
                </div>
                <Field label="Excerpt" hint="Shown on cards and as the default meta description."><Textarea value={entry.excerpt} onChange={(e) => { set({ excerpt: e.target.value }); setMetaDesc(e.target.value); }} className="min-h-20" /></Field>
                <div>
                  <p className="mb-1.5 text-[13px] font-semibold">Body</p>
                  <div className="overflow-hidden rounded-2xl border border-line-strong focus-within:border-iris-500 focus-within:ring-4 focus-within:ring-iris-100">
                    <div className="flex flex-wrap items-center gap-0.5 border-b border-line bg-cloud px-2 py-1.5" role="toolbar" aria-label="Formatting">
                      {[[Bold, 'Bold', () => exec('bold')], [Italic, 'Italic', () => exec('italic')], [Heading2, 'Heading', () => exec('formatBlock', 'h2')], [List, 'Bulleted list', () => exec('insertUnorderedList')], [Quote, 'Quote', () => exec('formatBlock', 'blockquote')], [Link2, 'Link', () => exec('createLink', 'https://yatrahyve.com/flights')], [ImagePlus, 'Image', () => setMedia(true)], [Undo2, 'Undo', () => exec('undo')]].map(([I, l, fn]) => {
                        const Icon = I as typeof Bold;
                        return <button key={l as string} type="button" onMouseDown={(e) => e.preventDefault()} onClick={fn as () => void} aria-label={l as string} title={l as string} className="rounded-md p-2 text-ink-soft hover:bg-white hover:text-ink"><Icon className="h-4 w-4" /></button>;
                      })}
                      <span className="ml-auto pr-2 text-[11px] text-ink-faint">HTML is sanitised on publish</span>
                    </div>
                    <div ref={editorRef} contentEditable suppressContentEditableWarning onInput={(e) => { setHtml((e.target as HTMLDivElement).innerHTML); setDirty(true); }} className="prose-cms min-h-72 px-5 py-4 text-[15px] focus:outline-none" dangerouslySetInnerHTML={{ __html: html }} aria-label="Body" role="textbox" aria-multiline="true" />
                  </div>
                </div>
              </div>
            )}
            {tab === 'seo' && (
              <div className="mt-6 space-y-6">
                <Field label="Meta title" hint={`${titleLen} / 60 characters`} error={titleLen > 60 ? `${titleLen - 60} characters too long; Google will truncate it.` : undefined}><Input value={metaTitle} onChange={(e) => { setMetaTitle(e.target.value); setDirty(true); }} placeholder={entry.title} /></Field>
                <Progress value={(titleLen / 60) * 100} tone={titleLen > 60 ? 'rhodo' : titleLen < 30 ? 'marigold' : 'leaf'} />
                <Field label="Meta description" hint={`${descLen} / 155 characters`}><Textarea value={metaDesc} onChange={(e) => { setMetaDesc(e.target.value); setDirty(true); }} /></Field>
                <div className="rounded-2xl border border-line p-5">
                  <p className="mb-3 text-xs font-bold uppercase tracking-wider text-ink-faint">Search result preview</p>
                  <p className="text-xs text-[#4d5156]">yatrahyve.com › {t.urlBase.replace(/\//g, ' › ').replace(/^ › | › $/g, '')} › {entry.slug || 'slug'}</p>
                  <p className="mt-1 truncate text-xl text-[#1a0dab]">{(metaTitle || entry.title || 'Untitled').slice(0, 60)}{(metaTitle || entry.title).length > 60 && '…'}</p>
                  <p className="mt-1 line-clamp-2 text-sm text-[#4d5156]">{metaDesc || 'Add a description so search engines don’t pick a random sentence.'}</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2"><Field label="Canonical URL" optional><Input placeholder={`https://yatrahyve.com${t.urlBase}${entry.slug}`} /></Field><Field label="Social image"><Select><option>Use hero image</option><option>Choose from library…</option></Select></Field></div>
                <div className="flex items-center justify-between rounded-2xl bg-mist p-4"><span><b className="block text-sm">Hide from search engines</b><span className="text-xs text-ink-faint">Adds noindex and removes the page from the sitemap.</span></span><Switch tone="iris" label="Noindex" checked={false} onChange={() => {}} /></div>
              </div>
            )}
            {tab === 'settings' && (
              <div className="mt-6 grid gap-5 sm:grid-cols-2">
                <Field label="Author"><Select defaultValue={entry.author}><option>You</option><option>Smriti Joshi</option><option>Ujjwal Lama</option><option>Asmita Rai</option></Select></Field>
                <Field label="Tags"><Input defaultValue="Pokhara, first-timers, lakes" /></Field>
                {entry.type === 'destination' && <><Field label="Nearest airport"><Select><option>PKR · Pokhara</option><option>KTM · Kathmandu</option><option>BWA · Bhairahawa</option></Select></Field><Field label="Best months"><Input defaultValue="Oct, Nov, Mar, Apr" /></Field></>}
                {entry.type === 'offer' && <><Field label="Linked coupon" hint="Validity comes from the pricing engine, so the site never shows an expired code."><Select><option>JUNGLE2K</option><option>DASHAIN12</option><option>HELLO20</option></Select></Field><Field label="Markets"><Select><option>Nepal + India</option><option>All markets</option></Select></Field></>}
                {entry.type === 'landing' && <Field label="Template" className="sm:col-span-2"><Select><option>Campaign · hero + route cards + FAQ</option><option>Product · hero + search + benefits</option></Select></Field>}
                <Field label="Show on site from" optional><Input type="datetime-local" /></Field>
                <Field label="Hide from" optional><Input type="datetime-local" /></Field>
              </div>
            )}
          </div>
        </div>

        {/* right: preview or side panel */}
        {preview ? (
          <div className="flex min-w-0 flex-col border-l border-line bg-mist">
            <div className="flex items-center justify-between gap-2 border-b border-line bg-white px-4 py-2">
              <span className="flex items-center gap-2 text-xs font-semibold text-ink-soft"><span className="h-2 w-2 rounded-full bg-marigold-400" />Draft preview · not public</span>
              <div className="flex rounded-lg bg-mist p-0.5">{([['desktop', Monitor], ['tablet', Tablet], ['mobile', Smartphone]] as const).map(([d, I]) => <button key={d} onClick={() => setDevice(d)} aria-label={`${d} preview`} aria-pressed={device === d} className={cx('rounded-md p-1.5', device === d ? 'bg-white shadow-sm' : 'text-ink-faint')}><I className="h-4 w-4" /></button>)}</div>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <div className="mx-auto overflow-hidden rounded-xl bg-paper shadow-lg ring-1 ring-line transition-all" style={{ width: widths[device], maxWidth: '100%' }}>
                <div className="flex items-center justify-between border-b border-sand-strong px-5 py-3"><span className="text-sm font-extrabold">Yatra<span className="text-brand-700">Hyve</span></span><span className="text-[11px] text-ink-faint">Flights · Hotels · Tours</span></div>
                <Scene motif={entry.motif} className="h-48 w-full" />
                <article className="px-6 py-6">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-600">{t.label} · {locale === 'NE' ? 'नेपाली' : 'English'}</p>
                  <h1 className={cx('mt-2 font-display font-semibold leading-tight', device === 'mobile' ? 'text-2xl' : 'text-4xl')}>{entry.title || 'Untitled'}</h1>
                  <p className="mt-3 text-ink-soft">{entry.excerpt}</p>
                  <div className="prose-cms mt-5 text-[15px] text-ink" dangerouslySetInnerHTML={{ __html: html }} />
                </article>
              </div>
            </div>
          </div>
        ) : (
          <aside className="border-t border-line bg-cloud lg:border-l lg:border-t-0">
            <div className="flex border-b border-line">{([['workflow', 'Workflow', CheckCircle2], ['history', 'History', History], ['comments', 'Comments', MessageSquare]] as const).map(([k, l, I]) => <button key={k} onClick={() => setSide(k)} className={cx('flex flex-1 items-center justify-center gap-1.5 border-b-2 py-3 text-[13px] font-semibold', side === k ? 'border-iris-600 text-iris-700' : 'border-transparent text-ink-faint')}><I className="h-4 w-4" />{l}</button>)}</div>
            <div className="space-y-6 p-5">
              {side === 'workflow' && (
                <>
                  <ol className="space-y-0">
                    {['Draft', 'In review', 'Approved', entry.status === 'Scheduled' ? 'Scheduled' : 'Published'].map((s, i) => (
                      <li key={s} className="flex gap-3">
                        <div className="flex flex-col items-center"><span className={cx('flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold', i < step ? 'bg-iris-600 text-white' : i === step ? 'bg-white text-iris-700 ring-2 ring-iris-600' : 'bg-white text-ink-faint ring-1 ring-line')}>{i < step ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>{i < 3 && <span className={cx('h-7 w-px', i < step ? 'bg-iris-600' : 'bg-line')} />}</div>
                        <div className="pb-3"><p className={cx('text-sm font-semibold', i > step && 'text-ink-faint')}>{s}</p>{i === 1 && entry.reviewer && <p className="text-xs text-ink-faint">Reviewer: {entry.reviewer}</p>}{s === 'Scheduled' && <p className="text-xs text-marigold-700">{entry.scheduled}</p>}</div>
                      </li>
                    ))}
                  </ol>
                  <Field label="Reviewer"><Select defaultValue={entry.reviewer ?? 'Asmita Rai'}><option>Asmita Rai</option><option>Smriti Joshi</option><option>Compliance</option></Select></Field>
                  <div className="rounded-2xl bg-white p-4 ring-1 ring-line">
                    <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">Publishing checks</p>
                    <ul className="mt-2 space-y-1.5 text-sm">
                      {[['Title and slug', !!entry.title], ['Hero image has alt text', true], ['Meta description', metaDesc.length > 50], ['नेपाली translation', entry.locales.includes('NE')], ['No unsafe links or scripts', true]].map(([l, ok]) => <li key={l as string} className="flex items-center gap-2">{ok ? <CheckCircle2 className="h-4 w-4 text-leaf-600" /> : <span className="h-4 w-4 rounded-full border-2 border-marigold-400" />}<span className={ok ? '' : 'text-ink-soft'}>{l as string}</span></li>)}
                    </ul>
                  </div>
                  <p className="text-xs text-ink-faint">Editors can’t approve their own changes. Publishing is logged with the version number.</p>
                </>
              )}
              {side === 'history' && (
                <ol className="space-y-4">{VERSIONS.map((v) => <li key={v.v} className="flex gap-3"><Avatar name={v.who} size={28} /><div className="flex-1"><p className="text-sm"><b>v{v.v}</b> · {v.who}</p><p className="text-xs text-ink-faint">{v.at} · {v.note}</p></div><Button size="xs" variant="ghost" onClick={() => toast({ tone: 'info', title: `Restored v${v.v} as a new draft` })}>Restore</Button></li>)}</ol>
              )}
              {side === 'comments' && (
                <div className="space-y-4">
                  {COMMENTS.map((c, i) => <div key={i} className="rounded-2xl bg-white p-3 ring-1 ring-line"><p className="flex items-center gap-2 text-xs"><Avatar name={c.who} size={22} /><b>{c.who}</b><span className="text-ink-faint">{c.at}</span></p><p className="mt-2 text-sm">{c.body}</p></div>)}
                  <Textarea placeholder="Add a comment for reviewers…" className="min-h-20" />
                  <Button size="sm" variant="iris" onClick={() => toast({ tone: 'success', title: 'Comment added' })}>Comment</Button>
                </div>
              )}
              <DemoBadge>Changes stay in this preview</DemoBadge>
            </div>
          </aside>
        )}
      </div>

      <Modal open={media} onClose={() => setMedia(false)} size="lg" title="Choose an image" description="From the media library. Images are resized and converted to WebP automatically.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {MEDIA.map((m) => <button key={m.id} onClick={() => { set({ motif: m.motif as Motif }); setMedia(false); }} className="overflow-hidden rounded-xl text-left ring-1 ring-line hover:ring-2 hover:ring-iris-500"><Scene motif={m.motif} className="h-24 w-full" /><p className="truncate px-2 py-1.5 text-[11px] font-semibold">{m.name}</p>{!m.alt && <Badge tone="warning" className="mx-2 mb-2">No alt text</Badge>}</button>)}
        </div>
      </Modal>
      <Modal open={schedule} onClose={() => setSchedule(false)} size="sm" title="Schedule publish" description="Times are Nepal time (UTC+05:45)."
        footer={<><Button variant="ghost" onClick={() => setSchedule(false)}>Cancel</Button><Button variant="iris" onClick={() => { setSchedule(false); move('Scheduled', 'Scheduled for Fri 09:00', { scheduled: 'Fri 09:00' }); }}>Schedule</Button></>}>
        <div className="space-y-4"><Field label="Publish at"><Input type="datetime-local" /></Field><Field label="Unpublish at" optional><Input type="datetime-local" /></Field></div>
      </Modal>
    </div>
  );
}
