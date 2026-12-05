import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  ChevronDown,
  ExternalLink,
  Eye,
  FileText,
  Footprints,
  Home,
  Image,
  LayoutDashboard,
  ListTree,
  LogOut,
  Map,
  Megaphone,
  TicketPercent,
  Menu,
  Newspaper,
  Plane,
  Search,
  SearchCheck,
  Settings,
  Sparkles,
  UserCog,
  X,
  GalleryHorizontalEnd,
  CircleHelp,
  Mail,
  MailX,
  Mountain,
} from 'lucide-react';
import { CMS_ROLE_LABELS, type CmsArea, type CmsCapability } from '@yatrahyve/shared';
import { LogoMark } from '@yatrahyve/ui';
import { get, roleLabel } from '../api';
import { useCms } from '../context';
import { cx, useDialogFocus } from './ui';

interface Item {
  to: string;
  label: string;
  Icon: typeof Home;
  area?: CmsArea;
  cap?: CmsCapability;
  end?: boolean;
}

const STANDARD_PAGES: [string, string][] = [
  ['about-us', 'About us'],
  ['contact-us', 'Contact us'],
  ['faqs', 'FAQs'],
  ['terms-and-conditions', 'Terms & conditions'],
  ['privacy-policy', 'Privacy policy'],
  ['cancellation-policy', 'Cancellation policy'],
  ['refund-policy', 'Refund policy'],
];

const GROUPS: { title: string; items: Item[] }[] = [
  { title: 'Overview', items: [{ to: '/', label: 'Dashboard', Icon: LayoutDashboard, end: true }] },
  {
    title: 'Website content',
    items: [
      { to: '/homepage', label: 'Homepage', Icon: Home, area: 'homepage' },
      { to: '/content/banner', label: 'Banners', Icon: GalleryHorizontalEnd, area: 'banners' },
      { to: '/content/promotion', label: 'Promotions', Icon: Megaphone, area: 'promotions' },
      { to: '/content/coupon', label: 'Coupons', Icon: TicketPercent, area: 'coupons' },
      { to: '/content/destination', label: 'Destinations', Icon: Map, area: 'destinations' },
      { to: '/content/tour', label: 'Tours and activities', Icon: Mountain, area: 'tours' },
      { to: '/content/route', label: 'Popular routes', Icon: Plane, area: 'routes' },
      { to: '/content/article', label: 'Guides, articles & blog', Icon: Newspaper, area: 'articles' },
      { to: '/content/feature', label: 'Why choose YatraHyve', Icon: Sparkles, area: 'homepage' },
    ],
  },
  {
    title: 'Email marketing',
    items: [
      { to: '/content/campaign', label: 'Email campaigns', Icon: Mail, area: 'promotions' },
      { to: '/marketing/suppressions', label: 'Suppression list', Icon: MailX, area: 'promotions' },
    ],
  },
  {
    title: 'Pages',
    items: [
      { to: '/content/page', label: 'All pages', Icon: FileText, area: 'pages' },
      { to: '/content/faq', label: 'FAQs', Icon: CircleHelp, area: 'pages' },
    ],
  },
  {
    title: 'Site',
    items: [
      { to: '/media', label: 'Media library', Icon: Image },
      { to: '/navigation', label: 'Navigation', Icon: ListTree, area: 'navigation' },
      { to: '/footer', label: 'Footer', Icon: Footprints, area: 'footer' },
      { to: '/seo', label: 'SEO', Icon: SearchCheck, area: 'seo' },
    ],
  },
  {
    title: 'Administration',
    items: [
      { to: '/users', label: 'Users & permissions', Icon: UserCog, cap: 'users' },
      { to: '/activity', label: 'Activity logs', Icon: Activity, cap: 'activity' },
      { to: '/settings', label: 'CMS settings', Icon: Settings, cap: 'settings' },
    ],
  },
];

export function Shell({ children }: { children: ReactNode }) {
  const { user, area, cap, logout } = useCms();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [siteUrl, setSiteUrl] = useState<string>('');
  const [q, setQ] = useState('');
  const loc = useLocation();
  const navigate = useNavigate();
  const menuRef = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  useEffect(() => setMobileOpen(false), [loc.pathname]);
  useDialogFocus(mobileOpen, drawer, () => setMobileOpen(false));
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);
  useEffect(() => {
    get('/settings').then((r) => setSiteUrl(r.settings.customerSiteUrl)).catch(() => undefined);
    const onDoc = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenuOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const allowed = (i: Item) => (!i.area || area(i.area)) && (!i.cap || cap(i.cap));
  const link = ({ to, label, Icon, end }: Item, small = false) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      className={({ isActive }) => cx('group flex items-center gap-3 rounded-lg px-3 text-sm font-semibold transition-colors', small ? 'py-1.5 text-[13px]' : 'py-2', isActive ? 'bg-white/10 text-white' : 'text-brand-100/80 hover:bg-white/5 hover:text-white')}
    >
      {({ isActive }) => (
        <>
          <Icon className={cx('h-4 w-4 shrink-0', isActive ? 'text-marigold-300' : 'text-brand-300/70 group-hover:text-brand-100')} />
          <span className="flex-1 truncate">{label}</span>
        </>
      )}
    </NavLink>
  );

  const sidebar = (
    <div className="flex h-full flex-col bg-brand-950 text-white">
      <Link to="/" className="flex items-center gap-2.5 px-5 py-5">
        <LogoMark className="h-8 w-8" />
        <span className="leading-tight">
          <span className="block text-lg font-extrabold">
            Yatra<span className="text-marigold-300">Hyve</span>
          </span>
          <span className="block text-[10px] font-bold uppercase tracking-[0.18em] text-marigold-300/90">Content studio</span>
        </span>
      </Link>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4" aria-label="CMS">
        {GROUPS.map((g) => {
          const items = g.items.filter(allowed);
          if (!items.length) return null;
          return (
            <div key={g.title}>
              <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.14em] text-brand-300/60">{g.title}</p>
              <ul className="space-y-0.5">
                {items.map((i) => (
                  <li key={i.to}>{link(i)}</li>
                ))}
                {g.title === 'Pages' && area('pages') && (
                  <li className="ml-4 border-l border-white/10 pl-2">
                    {STANDARD_PAGES.map(([slug, label]) => link({ to: `/pages/${slug}`, label, Icon: FileText }, true))}
                  </li>
                )}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="m-3 rounded-xl bg-white/5 p-3 text-xs ring-1 ring-white/10">
        <p className="font-bold text-white">Website content only</p>
        <p className="mt-0.5 text-brand-200">Fares, seats and bookings come from the airline and stay in Operations.</p>
      </div>
    </div>
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
  };
  const initials = user.fullName.split(' ').map((w) => w[0]).slice(0, 2).join('');

  return (
    <div className="min-h-screen bg-mist lg:grid lg:grid-cols-[256px_1fr]">
      <a href="#main" className="sr-only z-[100] rounded-lg bg-white px-4 py-2 font-semibold text-brand-800 shadow focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-screen lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <button className="absolute inset-0 bg-ink/50" onClick={() => setMobileOpen(false)} aria-label="Close navigation" tabIndex={-1} />
          <div ref={drawer} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Navigation" className="absolute inset-y-0 left-0 w-72 max-w-[85vw] animate-slide-up shadow-2xl focus:outline-none">
            {sidebar}
            <button onClick={() => setMobileOpen(false)} className="absolute right-3 top-5 rounded-lg p-1.5 text-white/70 hover:bg-white/10" aria-label="Close">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-40 border-b border-line bg-white/90 backdrop-blur">
          <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
            <button className="rounded-lg p-2 text-ink lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation" aria-expanded={mobileOpen}>
              <Menu className="h-5 w-5" />
            </button>
            <form onSubmit={submit} role="search" className="relative hidden max-w-md flex-1 sm:block">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
              <input type="search" aria-label="Search content" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages, articles, banners…" className="h-10 w-full rounded-xl border border-line bg-mist pl-9 pr-3 text-sm placeholder:text-ink-faint focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-100" />
            </form>
            <div className="ml-auto flex items-center gap-2">
              <Link to="/search" className="rounded-lg p-2 text-ink hover:bg-mist sm:hidden" aria-label="Search content">
                <Search className="h-5 w-5" />
              </Link>
              <Link to="/preview" className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-ink-soft hover:bg-mist hover:text-ink sm:inline-flex">
                <Eye className="h-4 w-4" /> Preview site
              </Link>
              {siteUrl && (
                <a href={siteUrl} target="_blank" rel="noreferrer" className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-ink-soft hover:bg-mist hover:text-ink md:inline-flex">
                  <ExternalLink className="h-4 w-4" /> Live site
                </a>
              )}
              <div ref={menuRef} className="relative">
                <button onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} aria-haspopup="menu" aria-label={`Account: ${user.fullName}`} className="flex items-center gap-2 rounded-xl py-1.5 pl-1.5 pr-2 hover:bg-mist">
                  <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-marigold-400 text-xs font-bold text-ink">{initials}</span>
                  <span className="hidden text-left leading-tight md:block">
                    <span className="block text-sm font-bold text-ink">{user.fullName}</span>
                    <span className="block text-[11px] text-ink-faint">{roleLabel(user)}</span>
                  </span>
                  <ChevronDown className="hidden h-4 w-4 text-ink-faint md:block" />
                </button>
                {menuOpen && (
                  <div className="absolute right-0 top-full z-50 mt-2 w-64 animate-slide-up rounded-xl border border-line bg-white p-1.5 shadow-[var(--shadow-lift)]">
                    <div className="px-3 py-2">
                      <p className="text-sm font-bold text-ink">{user.fullName}</p>
                      <p className="truncate text-xs text-ink-faint">{user.email}</p>
                    </div>
                    <Link to="/account" onClick={() => setMenuOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-mist">
                      <UserCog className="h-4 w-4 text-ink-faint" /> My account
                    </Link>
                    <button onClick={logout} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-ink-soft hover:bg-mist">
                      <LogOut className="h-4 w-4" /> Sign out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto max-w-[1400px] p-4 focus:outline-none sm:p-6">{children}</main>
      </div>
    </div>
  );
}
