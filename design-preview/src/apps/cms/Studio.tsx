import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CalendarClock, ChevronLeft, ChevronRight, Clock, FileWarning, ImageOff, LayoutList, LayoutGrid as Grid, Link2Off, Plus, Search } from 'lucide-react';
import { Scene } from '../../ds/art';
import { Avatar, Badge, Button, cx, EmptyState, Segmented, Select, type Tone } from '../../ds/ui';
import { ACTIVITY, ENTRIES, TYPES, type Entry, type EntryStatus } from '../../data/cms';
import { S } from './CmsApp';

export const STATUS_TONE: Record<EntryStatus, Tone> = { Draft: 'neutral', 'In review': 'iris', Approved: 'info', Scheduled: 'warning', Published: 'success', Unpublished: 'danger' };
export function EntryStatusBadge({ s }: { s: EntryStatus }) { return <Badge tone={STATUS_TONE[s]} dot>{s}</Badge>; }

export function StudioTitle({ eyebrow, title, sub, action }: { eyebrow?: string; title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <p className="text-xs font-bold uppercase tracking-[0.14em] text-iris-600">{eyebrow}</p>}
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">{title}</h1>
        {sub && <p className="mt-1.5 max-w-2xl text-sm text-ink-soft">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

function EntryRow({ e }: { e: Entry }) {
  return (
    <Link to={S(`/edit/${e.id}`)} className="group flex items-center gap-4 rounded-2xl p-3 transition hover:bg-mist">
      <Scene motif={e.motif} className="h-12 w-16 shrink-0 rounded-lg" sun={false} />
      <span className="min-w-0 flex-1"><b className="block truncate text-[14px] group-hover:text-iris-700">{e.title}</b><span className="text-xs text-ink-faint">{TYPES[e.type].label} · {e.author} · {e.updated}</span></span>
      <EntryStatusBadge s={e.status} />
    </Link>
  );
}

export function StudioHome() {
  const review = ENTRIES.filter((e) => e.status === 'In review');
  const mine = ENTRIES.filter((e) => e.author === 'You' && e.status === 'Draft');
  const scheduled = ENTRIES.filter((e) => e.status === 'Scheduled');
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d; });
  return (
    <div className="mx-auto max-w-6xl">
      <StudioTitle eyebrow={new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} title="Good afternoon, Aashma" sub="Two pieces are waiting for your review, and the New Year hero goes live in a few weeks." />
      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <section className="rounded-3xl border border-iris-100 bg-iris-50/50 p-5">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-bold">Waiting for your review</h2><Link to={S('/review')} className="text-sm font-semibold text-iris-700 hover:underline">Review queue →</Link></div>
          <div className="space-y-1">{review.map((e) => <EntryRow key={e.id} e={e} />)}</div>
        </section>
        <section className="rounded-3xl border border-line p-5">
          <h2 className="mb-3 font-bold">Content health</h2>
          <ul className="space-y-2 text-sm">
            {[[ImageOff, '3 images missing alt text', '/media', 'warning'], [FileWarning, '2 pages without meta description', '/seo', 'warning'], [Link2Off, '1 broken internal link', '/seo', 'danger'], [Clock, '“Monsoon travel” unpublished 40 days', '/content/article', 'neutral']].map(([I, t, to, tone]) => {
              const Icon = I as typeof Clock;
              return <li key={t as string}><Link to={S(to as string)} className="flex items-center gap-3 rounded-xl p-2.5 hover:bg-mist"><Icon className={cx('h-4 w-4', tone === 'danger' ? 'text-rhodo-600' : tone === 'warning' ? 'text-marigold-600' : 'text-ink-faint')} /><span className="flex-1">{t as string}</span><ArrowRight className="h-4 w-4 text-ink-faint" /></Link></li>;
            })}
          </ul>
        </section>
      </div>
      <section className="mt-6 rounded-3xl border border-line p-5">
        <div className="mb-4 flex items-center justify-between"><h2 className="font-bold">Next 7 days</h2><Link to={S('/calendar')} className="text-sm font-semibold text-iris-700 hover:underline">Calendar →</Link></div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {days.map((d, i) => (
            <div key={i} className={cx('min-h-24 rounded-2xl p-3', i === 0 ? 'bg-ink text-white' : 'bg-mist')}>
              <p className={cx('text-[11px] font-bold uppercase', i === 0 ? 'text-white/60' : 'text-ink-faint')}>{d.toLocaleDateString('en-GB', { weekday: 'short' })}</p>
              <p className="font-display text-2xl font-semibold">{d.getDate()}</p>
              {i === 4 && <p className="mt-1 rounded-md bg-marigold-100 px-1.5 py-0.5 text-[11px] font-semibold text-marigold-700">09:00 Lumbini in a day</p>}
              {i === 2 && <p className="mt-1 rounded-md bg-rhodo-100 px-1.5 py-0.5 text-[11px] font-semibold text-rhodo-700">Dashain offer ends</p>}
            </div>
          ))}
        </div>
      </section>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-3xl border border-line p-5">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-bold">Your drafts</h2><Link to={S('/edit/new-article')}><Button size="sm" variant="iris"><Plus className="h-4 w-4" />New article</Button></Link></div>
          <div className="space-y-1">{mine.map((e) => <EntryRow key={e.id} e={e} />)}</div>
          {scheduled.length > 0 && <><p className="mb-2 mt-5 text-xs font-bold uppercase tracking-wider text-ink-faint">Scheduled</p>{scheduled.map((e) => <EntryRow key={e.id} e={e} />)}</>}
        </section>
        <section className="rounded-3xl border border-line p-5">
          <h2 className="mb-3 font-bold">Activity</h2>
          <ol className="space-y-3">{ACTIVITY.map((a, i) => <li key={i} className="flex gap-3 text-sm"><Avatar name={a.who === 'You' ? 'Aashma Editor' : a.who} size={28} /><p className="flex-1"><b>{a.who}</b> <span className="text-ink-soft">{a.what}</span><span className="block text-xs text-ink-faint">{a.at}</span></p></li>)}</ol>
        </section>
      </div>
    </div>
  );
}

export function ContentList({ review = false }: { review?: boolean }) {
  const { type = 'article' } = useParams();
  const nav = useNavigate();
  const [status, setStatus] = useState<'All' | EntryStatus>('All');
  const [view, setView] = useState<'list' | 'grid'>(type === 'destination' || type === 'offer' ? 'grid' : 'list');
  const [q, setQ] = useState('');
  const [locale, setLocale] = useState('All');
  const base = review ? ENTRIES.filter((e) => e.status === 'In review' || e.status === 'Approved') : ENTRIES.filter((e) => e.type === type);
  const rows = base.filter((e) => (status === 'All' || e.status === status) && (locale === 'All' || e.locales.includes(locale)) && (!q || e.title.toLowerCase().includes(q.toLowerCase())));
  const counts = useMemo(() => Object.fromEntries(['Draft', 'In review', 'Approved', 'Scheduled', 'Published'].map((s) => [s, base.filter((e) => e.status === s).length])), [base]);
  const t = TYPES[type];
  return (
    <div className="mx-auto max-w-6xl">
      <StudioTitle eyebrow={review ? 'Workflow' : 'Content'} title={review ? 'Review queue' : t.plural} sub={review ? 'Content waiting for a reviewer or ready to publish. Editors can’t approve their own work.' : `${base.length} entries. Draft → In review → Approved → Published or Scheduled.`}
        action={!review && <Button variant="iris" onClick={() => nav(S(`/edit/new-${type}`))}><Plus className="h-4 w-4" />New {t.label.toLowerCase()}</Button>} />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-xl bg-mist p-1">
          {(['All', 'Draft', 'In review', 'Approved', 'Scheduled', 'Published'] as const).map((s) => (
            <button key={s} onClick={() => setStatus(s)} className={cx('rounded-lg px-3 py-1.5 text-[13px] font-semibold', status === s ? 'bg-white shadow-sm' : 'text-ink-faint hover:text-ink')}>{s}{s !== 'All' && <span className="ml-1.5 text-[11px] text-ink-faint">{counts[s]}</span>}</button>
          ))}
        </div>
        <Select value={locale} onChange={(e) => setLocale(e.target.value)} className="h-10 w-36" aria-label="Locale"><option value="All">All languages</option><option value="EN">English</option><option value="NE">नेपाली</option></Select>
        <div className="relative ml-auto w-60"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by title" aria-label="Filter by title" className="h-10 w-full rounded-xl border border-line pl-9 pr-3 text-sm focus:border-iris-500 focus:outline-none" /></div>
        <Segmented size="sm" value={view} onChange={setView} items={[{ value: 'list', label: <LayoutList className="h-4 w-4" /> }, { value: 'grid', label: <Grid className="h-4 w-4" /> }]} />
      </div>
      {rows.length === 0 ? <div className="rounded-3xl border border-dashed border-line-strong"><EmptyState title={`No ${review ? 'items' : t.plural.toLowerCase()} match`} body="Clear the filters, or create something new." action={<Button variant="iris" onClick={() => { setStatus('All'); setQ(''); setLocale('All'); }}>Clear filters</Button>} /></div>
        : view === 'grid' ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((e) => (
              <Link key={e.id} to={S(`/edit/${e.id}`)} className="group overflow-hidden rounded-3xl border border-line transition hover:shadow-[var(--shadow-lift)]">
                <div className="relative"><Scene motif={e.motif} className="h-40 w-full" /><span className="absolute left-3 top-3"><EntryStatusBadge s={e.status} /></span></div>
                <div className="p-4"><p className="font-display text-lg font-semibold leading-snug group-hover:text-iris-700">{e.title}</p><p className="mt-1 line-clamp-2 text-sm text-ink-soft">{e.excerpt}</p><p className="mt-3 flex items-center justify-between text-xs text-ink-faint"><span>{e.author} · {e.updated}</span><span>{e.locales.join(' · ')}</span></p></div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="overflow-hidden rounded-3xl border border-line">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-line bg-cloud text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint"><th className="px-4 py-3">Title</th><th className="hidden px-4 py-3 md:table-cell">Author</th><th className="px-4 py-3">Status</th><th className="hidden px-4 py-3 lg:table-cell">Languages</th><th className="hidden px-4 py-3 sm:table-cell">Updated</th></tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} onClick={() => nav(S(`/edit/${e.id}`))} className="cursor-pointer border-b border-line last:border-0 hover:bg-cloud">
                    <td className="px-4 py-3"><span className="flex items-center gap-3"><Scene motif={e.motif} className="h-10 w-14 shrink-0 rounded-md" sun={false} /><span><b className="block font-semibold">{e.title}</b><span className="font-mono text-[11px] text-ink-faint">{TYPES[e.type].urlBase}{e.slug}</span></span></span></td>
                    <td className="hidden px-4 py-3 md:table-cell"><span className="flex items-center gap-2"><Avatar name={e.author} size={24} />{e.author}</span></td>
                    <td className="px-4 py-3"><EntryStatusBadge s={e.status} />{e.scheduled && <span className="mt-1 flex items-center gap-1 text-[11px] text-marigold-700"><CalendarClock className="h-3 w-3" />{e.scheduled}</span>}{e.reviewer && e.status === 'In review' && <span className="mt-1 block text-[11px] text-iris-700">Reviewer: {e.reviewer}</span>}</td>
                    <td className="hidden px-4 py-3 lg:table-cell">{e.locales.map((l) => <span key={l} className="mr-1 rounded bg-mist px-1.5 py-0.5 text-[11px] font-semibold">{l}</span>)}{!e.locales.includes('NE') && <span className="text-[11px] text-marigold-700"><AlertCircle className="mr-0.5 inline h-3 w-3" />NE missing</span>}</td>
                    <td className="hidden px-4 py-3 text-xs text-ink-faint sm:table-cell">{e.updated}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}

export function Calendar() {
  const [offset, setOffset] = useState(0);
  const base = new Date(); base.setDate(1); base.setMonth(base.getMonth() + offset);
  const first = (base.getDay() + 6) % 7;
  const daysIn = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  const today = new Date();
  const events: Record<number, { t: string; tone: string }[]> = offset === 0
    ? { [Math.min(daysIn, today.getDate() + 4)]: [{ t: '09:00 · Lumbini in a day', tone: 'bg-marigold-100 text-marigold-800' }], [Math.min(daysIn, today.getDate() + 2)]: [{ t: 'Dashain offer ends', tone: 'bg-rhodo-100 text-rhodo-700' }], [25]: [{ t: '00:00 · New Year hero', tone: 'bg-iris-100 text-iris-700' }, { t: 'NEWYEAR26 coupon starts', tone: 'bg-sky-100 text-sky-700' }], [Math.max(1, today.getDate() - 2)]: [{ t: 'Published · Dashain fares', tone: 'bg-leaf-100 text-leaf-700' }] }
    : { 3: [{ t: 'Losar landing page (draft)', tone: 'bg-mist text-ink-soft' }], 14: [{ t: 'Spring trekking guide', tone: 'bg-iris-100 text-iris-700' }] };
  return (
    <div className="mx-auto max-w-6xl">
      <StudioTitle eyebrow="Workflow" title="Publishing calendar" sub="Scheduled publishes, unpublishes and campaign windows across the site and storefronts."
        action={<div className="flex items-center gap-2"><Button size="sm" onClick={() => setOffset(offset - 1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button><span className="w-36 text-center font-display text-lg font-semibold">{base.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</span><Button size="sm" onClick={() => setOffset(offset + 1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button></div>} />
      <div className="overflow-hidden rounded-3xl border border-line">
        <div className="grid grid-cols-7 border-b border-line bg-cloud text-center text-[11px] font-bold uppercase tracking-wider text-ink-faint">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-2.5">{d}</div>)}</div>
        <div className="grid grid-cols-7">
          {Array.from({ length: first }, (_, i) => <div key={`b${i}`} className="min-h-28 border-b border-r border-line bg-cloud/50" />)}
          {Array.from({ length: daysIn }, (_, i) => {
            const d = i + 1;
            const isToday = offset === 0 && d === today.getDate();
            return (
              <div key={d} className="min-h-28 border-b border-r border-line p-2">
                <span className={cx('inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold', isToday && 'bg-iris-600 text-white')}>{d}</span>
                <div className="mt-1 space-y-1">{(events[d] ?? []).map((e) => <p key={e.t} className={cx('truncate rounded-md px-1.5 py-1 text-[11px] font-semibold', e.tone)} title={e.t}>{e.t}</p>)}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
