/**
 * CMS preview — "YatraHyve Studio". An editorial workspace, not another admin: light paper chrome,
 * serif titles for content, iris for workflow state, split-screen editing with live preview.
 */
import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarDays, ChevronDown, ExternalLink, FileText, Gift, Globe, Home, Image, LayoutGrid, ListTree, Map, Megaphone, Menu as MenuIcon, Newspaper, Plus, Rocket, Search, SearchCheck, X,
} from 'lucide-react';
import { chromeVar, PreviewBar } from '../../ds/PreviewBar';
import { Avatar, cx, DemoBadge, Menu, MenuItem, Wordmark } from '../../ds/ui';
import { ENTRIES, TYPES } from '../../data/cms';
import { Calendar, ContentList, StudioHome } from './Studio';
import { Editor } from './Editor';
import { Banners, Homepage, Media, Navigation, Seo } from './Site';

export const S = (p = '') => `/preview/cms${p}`;

const count = (t: string) => ENTRIES.filter((e) => e.type === t).length;
const GROUPS = [
  { title: 'Workspace', items: [{ to: '', label: 'Today', Icon: LayoutGrid }, { to: '/calendar', label: 'Publishing calendar', Icon: CalendarDays }, { to: '/review', label: 'Review queue', Icon: Rocket, badge: ENTRIES.filter((e) => e.status === 'In review').length }] },
  { title: 'Website', items: [{ to: '/homepage', label: 'Homepage', Icon: Home }, { to: '/banners', label: 'Banners & placements', Icon: Megaphone }, { to: '/navigation', label: 'Navigation & menus', Icon: ListTree }] },
  { title: 'Content', items: [
    { to: '/content/article', label: 'Guides & articles', Icon: Newspaper, n: count('article') }, { to: '/content/destination', label: 'Destinations', Icon: Map, n: count('destination') },
    { to: '/content/offer', label: 'Offers', Icon: Gift, n: count('offer') }, { to: '/content/landing', label: 'Landing pages', Icon: Globe, n: count('landing') }, { to: '/content/page', label: 'Static pages', Icon: FileText, n: count('page') },
  ] },
  { title: 'Assets & discovery', items: [{ to: '/media', label: 'Media library', Icon: Image }, { to: '/seo', label: 'SEO', Icon: SearchCheck }] },
];

function Sidebar({ onNav }: { onNav?: () => void }) {
  return (
    <div className="flex h-full flex-col border-r border-line bg-[#FCFCFD]">
      <div className="flex h-16 items-center gap-2 px-5"><Wordmark size="sm" tone="iris" /><span className="font-display text-lg font-semibold text-iris-600">Studio</span></div>
      <nav aria-label="Studio" className="flex-1 space-y-6 overflow-y-auto px-3 py-3">
        {GROUPS.map((g) => (
          <div key={g.title}>
            <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-faint">{g.title}</p>
            <ul className="space-y-0.5">
              {g.items.map((i) => (
                <li key={i.label}>
                  <NavLink to={S(i.to)} end={i.to === ''} onClick={onNav} className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] font-medium transition', isActive ? 'bg-iris-50 text-iris-700' : 'text-ink-soft hover:bg-mist hover:text-ink')}>
                    <i.Icon className="h-4 w-4" /><span className="flex-1">{i.label}</span>
                    {'badge' in i && i.badge ? <span className="rounded-full bg-iris-600 px-1.5 text-[10px] font-bold text-white">{i.badge}</span> : 'n' in i ? <span className="text-[11px] text-ink-faint">{i.n}</span> : null}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-line p-4 text-xs text-ink-faint">
        <p className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-leaf-500" />Content API healthy</p>
        <p className="mt-1">Published pages cached at the edge for 60 s.</p>
      </div>
    </div>
  );
}

export default function CmsApp() {
  const [mobile, setMobile] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => { setMobile(false); }, [loc.pathname]);
  const editing = /\/edit\//.test(loc.pathname);
  return (
    <div className="min-h-screen bg-white" style={chromeVar()}>
      <PreviewBar current="cms" />
      <div className="flex">
        {!editing && <aside className="sticky top-[var(--chrome)] hidden h-[calc(100vh-var(--chrome))] w-64 shrink-0 lg:block"><Sidebar /></aside>}
        {mobile && (
          <div className="fixed inset-0 z-[70] lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
            <button className="absolute inset-0 bg-ink/40" onClick={() => setMobile(false)} aria-label="Close" tabIndex={-1} />
            <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] animate-slide-up shadow-xl"><Sidebar onNav={() => setMobile(false)} /><button onClick={() => setMobile(false)} className="absolute right-3 top-4 rounded-lg p-1.5 hover:bg-mist" aria-label="Close"><X className="h-5 w-5" /></button></div>
          </div>
        )}
        <div className="min-w-0 flex-1">
          {!editing && (
            <header className="sticky top-[var(--chrome)] z-40 flex h-16 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur sm:px-6">
              <button className="rounded-lg p-2 lg:hidden" onClick={() => setMobile(true)} aria-label="Open navigation"><MenuIcon className="h-5 w-5" /></button>
              <Menu align="left" trigger={(o, t) => <button onClick={t} aria-expanded={o} className="hidden items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold hover:bg-mist sm:flex"><Globe className="h-4 w-4 text-iris-600" />yatrahyve.com · English<ChevronDown className="h-4 w-4 text-ink-faint" /></button>}>
                {(close) => <>{['yatrahyve.com · English', 'yatrahyve.com · नेपाली', 'Storefront: Himal Treks (agency)'].map((s) => <MenuItem key={s} onClick={close}>{s}</MenuItem>)}</>}
              </Menu>
              <div className="relative ml-auto w-full max-w-xs md:ml-4"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" /><input aria-label="Search content" placeholder="Search content…" className="h-10 w-full rounded-xl bg-mist pl-9 pr-3 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-iris-200" /></div>
              <div className="ml-auto flex items-center gap-2">
                <span className="hidden md:inline-flex"><DemoBadge /></span>
                <a href="/preview/customer" target="_blank" rel="noreferrer" className="hidden items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold text-ink-soft hover:bg-mist lg:flex"><ExternalLink className="h-4 w-4" />View site</a>
                <Menu trigger={(o, t) => <button onClick={t} aria-expanded={o} className="flex h-10 items-center gap-1.5 rounded-xl bg-iris-600 px-3.5 text-sm font-semibold text-white hover:bg-iris-700"><Plus className="h-4 w-4" /><span className="hidden sm:inline">Create</span></button>}>
                  {(close) => <>{Object.entries(TYPES).filter(([k]) => k !== 'banner').map(([k, v]) => <MenuItem key={k} onClick={() => { close(); nav(S(`/edit/new-${k}`)); }}>{v.label}</MenuItem>)}<MenuItem onClick={() => { close(); nav(S('/banners')); }}>Banner</MenuItem></>}
                </Menu>
                <Avatar name="Aashma Editor" size={34} className="ml-1" />
              </div>
            </header>
          )}
          <main className={editing ? '' : 'px-4 py-8 sm:px-8'}>
            <Routes>
              <Route index element={<StudioHome />} />
              <Route path="calendar" element={<Calendar />} />
              <Route path="review" element={<ContentList review />} />
              <Route path="content/:type" element={<ContentList />} />
              <Route path="edit/:id" element={<Editor />} />
              <Route path="homepage" element={<Homepage />} />
              <Route path="banners" element={<Banners />} />
              <Route path="navigation" element={<Navigation />} />
              <Route path="media" element={<Media />} />
              <Route path="seo" element={<Seo />} />
              <Route path="*" element={<StudioHome />} />
            </Routes>
          </main>
        </div>
      </div>
    </div>
  );
}
