/**
 * Admin preview — "YatraHyve Administration". Night sidebar, cool neutral canvas, dense tables with
 * tabular numerals, a command palette, and status colours shared with every other product.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, BadgePercent, Bell, Boxes, Briefcase, Building2, Bus, Car, ChevronDown, ChevronsLeft, CreditCard, FileClock, Hotel, KeyRound, LayoutDashboard, LogOut, Menu as MenuIcon,
  Plane, PlugZap, Receipt, Search, Settings, Smartphone, Undo2, UserCog, Users, X, HandCoins, BarChart3, Command,
} from 'lucide-react';
import { chromeVar, PreviewBar } from '../../ds/PreviewBar';
import { Avatar, cx, DemoBadge, Menu, MenuItem, Wordmark } from '../../ds/ui';
import { BOOKINGS } from '../../data/admin';
import Dashboard from './Dashboard';
import { Bookings, ProductOps } from './Bookings';
import { Commissions, Payments, Refunds } from './Finance';
import { Agencies, Customers, Suppliers } from './Partners';
import { Access, Audit, Promotions, Reports, SystemConfig } from './Platform';

export const A = (p = '') => `/preview/admin${p}`;

type Item = { to: string; label: string; Icon: typeof Plane; badge?: number; tone?: 'danger' | 'warning' };
const GROUPS: { title: string; items: Item[] }[] = [
  { title: 'Overview', items: [{ to: '', label: 'Dashboard', Icon: LayoutDashboard }, { to: '/reports', label: 'Reports & analytics', Icon: BarChart3 }] },
  { title: 'Operations', items: [
    { to: '/bookings', label: 'All bookings', Icon: Boxes, badge: 6, tone: 'danger' },
    { to: '/refunds', label: 'Refunds & cancellations', Icon: Undo2, badge: 4, tone: 'warning' },
  ] },
  { title: 'Products', items: [
    { to: '/products/flights', label: 'Flights', Icon: Plane }, { to: '/products/bus', label: 'Bus', Icon: Bus }, { to: '/products/hotels', label: 'Hotels', Icon: Hotel },
    { to: '/products/esim', label: 'eSIM', Icon: Smartphone }, { to: '/products/mobility', label: 'Rentals & tours', Icon: Car },
  ] },
  { title: 'Money', items: [{ to: '/payments', label: 'Payments', Icon: CreditCard }, { to: '/commissions', label: 'Commissions', Icon: HandCoins }, { to: '/promotions', label: 'Promotions', Icon: BadgePercent }] },
  { title: 'Partners', items: [{ to: '/customers', label: 'Customers', Icon: Users }, { to: '/agencies', label: 'Agencies & business', Icon: Briefcase, badge: 1, tone: 'warning' }, { to: '/suppliers', label: 'Suppliers & integrations', Icon: PlugZap, badge: 1, tone: 'danger' }] },
  { title: 'Platform', items: [{ to: '/access', label: 'Users & roles', Icon: KeyRound }, { to: '/audit', label: 'Audit log', Icon: FileClock }, { to: '/system', label: 'System configuration', Icon: Settings }] },
];
const ALL_ITEMS = GROUPS.flatMap((g) => g.items);

function Sidebar({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col bg-night text-white">
      <div className={cx('flex h-16 shrink-0 items-center border-b border-night-line', collapsed ? 'justify-center' : 'px-5')}>
        {collapsed ? <Wordmark tone="brand" size="sm" light product={undefined} /> : <Wordmark light size="sm" product="Administration" />}
      </div>
      <nav aria-label="Administration" className="dark-scroll flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {GROUPS.map((g) => (
          <div key={g.title}>
            {!collapsed && <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.14em] text-white/35">{g.title}</p>}
            <ul className="space-y-0.5">
              {g.items.map(({ to, label, Icon, badge, tone }) => (
                <li key={label}>
                  <NavLink to={A(to)} end={to === ''} onClick={onNavigate} title={collapsed ? label : undefined}
                    className={({ isActive }) => cx('group relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors', isActive ? 'bg-white/[0.08] text-white' : 'text-white/60 hover:bg-white/[0.04] hover:text-white', collapsed && 'justify-center px-0')}>
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand-400" />}
                        <Icon className={cx('h-4 w-4 shrink-0', isActive ? 'text-brand-300' : '')} />
                        {!collapsed && <span className="flex-1 truncate">{label}</span>}
                        {badge !== undefined && (collapsed
                          ? <span className={cx('absolute right-2 top-1.5 h-1.5 w-1.5 rounded-full', tone === 'danger' ? 'bg-rhodo-500' : 'bg-marigold-400')} />
                          : <span className={cx('rounded-md px-1.5 text-[10px] font-bold tabular', tone === 'danger' ? 'bg-rhodo-500/20 text-rhodo-100' : 'bg-marigold-400/15 text-marigold-200')}>{badge}</span>)}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      {!collapsed && (
        <div className="m-3 rounded-xl border border-night-line bg-night-2 p-3 text-xs">
          <p className="flex items-center gap-2 font-semibold text-white/80"><span className="h-2 w-2 rounded-full bg-marigold-400" />Sandbox environment</p>
          <p className="mt-1 text-white/45">Supplier calls go to test endpoints. Here: none at all.</p>
        </div>
      )}
    </div>
  );
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  useEffect(() => { if (open) setQ(''); }, [open]);
  const results = useMemo(() => {
    const s = q.toLowerCase().trim();
    const pages = ALL_ITEMS.filter((i) => i.label.toLowerCase().includes(s)).slice(0, 5).map((i) => ({ k: i.label, sub: 'Go to page', to: A(i.to) }));
    const bk = s.length < 2 ? [] : BOOKINGS.filter((b) => (b.ref + b.pnr + b.customer + b.email).toLowerCase().includes(s)).slice(0, 6).map((b) => ({ k: `${b.ref} · ${b.customer}`, sub: `${b.product} · ${b.route} · ${b.status}`, to: A(`/bookings?open=${b.ref}`) }));
    return [...bk, ...pages];
  }, [q]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[85] flex items-start justify-center p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Command palette">
      <button className="absolute inset-0 bg-night/60 backdrop-blur-sm" onClick={onClose} aria-label="Close" tabIndex={-1} />
      <div className="relative w-full max-w-xl animate-slide-up overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-line">
        <div className="flex items-center gap-3 border-b border-line px-4"><Search className="h-4 w-4 text-ink-faint" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && results[0]) { nav(results[0].to); onClose(); } }} placeholder="Search bookings, PNR, customers, pages…" className="h-14 flex-1 bg-transparent text-[15px] focus:outline-none" /><kbd className="rounded border border-line px-1.5 text-[10px] text-ink-faint">ESC</kbd></div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {results.map((r) => <li key={r.k}><button onClick={() => { nav(r.to); onClose(); }} className="flex w-full flex-col rounded-xl px-3 py-2 text-left hover:bg-mist"><span className="text-sm font-semibold">{r.k}</span><span className="text-xs text-ink-faint">{r.sub}</span></button></li>)}
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-faint">No matches. Try a booking reference like “{BOOKINGS[3].ref}”.</li>}
        </ul>
      </div>
    </div>
  );
}

export function PageHeader({ title, sub, actions, crumbs }: { title: string; sub?: ReactNode; actions?: ReactNode; crumbs?: string[] }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {crumbs && <p className="mb-1 text-xs font-medium text-ink-faint">{crumbs.join(' / ')}</p>}
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {sub && <p className="mt-1 text-sm text-ink-soft">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export default function AdminApp() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [palette, setPalette] = useState(false);
  const loc = useLocation();
  useEffect(() => { setMobile(false); }, [loc.pathname]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const current = ALL_ITEMS.find((i) => i.to && loc.pathname.startsWith(A(i.to)))?.label ?? 'Dashboard';
  return (
    <div className="min-h-screen bg-[#F4F6F8]" style={chromeVar()}>
      <PreviewBar current="admin" />
      <div className="flex">
        <aside className={cx('sticky top-[var(--chrome)] hidden h-[calc(100vh-var(--chrome))] shrink-0 transition-all lg:block', collapsed ? 'w-[68px]' : 'w-64')}>
          <Sidebar collapsed={collapsed} />
        </aside>
        {mobile && (
          <div className="fixed inset-0 z-[70] lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
            <button className="absolute inset-0 bg-night/60" onClick={() => setMobile(false)} aria-label="Close navigation" tabIndex={-1} />
            <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] animate-slide-up"><Sidebar collapsed={false} onNavigate={() => setMobile(false)} /><button onClick={() => setMobile(false)} className="absolute right-3 top-4 rounded-lg p-1.5 text-white/70 hover:bg-white/10" aria-label="Close"><X className="h-5 w-5" /></button></div>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <header className="sticky top-[var(--chrome)] z-40 flex h-16 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur sm:px-6">
            <button className="rounded-lg p-2 text-ink lg:hidden" onClick={() => setMobile(true)} aria-label="Open navigation"><MenuIcon className="h-5 w-5" /></button>
            <button className="hidden rounded-lg p-2 text-ink-faint hover:bg-mist hover:text-ink lg:block" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}><ChevronsLeft className={cx('h-4 w-4 transition', collapsed && 'rotate-180')} /></button>
            <span className="hidden text-sm font-semibold text-ink-soft md:block">{current}</span>
            <button onClick={() => setPalette(true)} className="ml-auto flex h-10 w-full max-w-sm items-center gap-2 rounded-xl border border-line bg-mist px-3 text-sm text-ink-faint hover:border-line-strong md:ml-6">
              <Search className="h-4 w-4" /><span className="flex-1 truncate text-left">Search booking ref, PNR, customer…</span><kbd className="hidden items-center gap-0.5 rounded border border-line bg-white px-1.5 text-[10px] sm:flex"><Command className="h-2.5 w-2.5" />K</kbd>
            </button>
            <div className="ml-auto flex items-center gap-1">
              <span className="hidden xl:inline-flex"><DemoBadge /></span>
              <Menu trigger={(o, t) => <button onClick={t} aria-expanded={o} className="relative rounded-xl p-2.5 text-ink-soft hover:bg-mist" aria-label="Alerts, 8"><Bell className="h-5 w-5" /><span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rhodo-500 px-1 text-[9px] font-bold text-white">8</span></button>}>
                {() => (
                  <div className="w-80 p-1">
                    <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-ink-faint">Needs attention</p>
                    {[['2 tickets failed to issue', 'Buddha Air · retry available', 'bg-rhodo-500'], ['Fonepay is down', 'Since 14 min · checkout hides it', 'bg-rhodo-500'], ['4 refunds to approve', 'Oldest 41 h · SLA 48 h', 'bg-marigold-500'], ['Terai Travel House applied', 'KYC documents submitted', 'bg-sky-500']].map(([t, s, c]) => (
                      <div key={t} className="flex gap-3 rounded-xl px-3 py-2 hover:bg-mist"><span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', c)} /><span><b className="block text-sm">{t}</b><span className="text-xs text-ink-faint">{s}</span></span></div>
                    ))}
                  </div>
                )}
              </Menu>
              <Menu trigger={(o, t) => <button onClick={t} aria-expanded={o} className="flex items-center gap-2 rounded-xl py-1.5 pl-1.5 pr-2 hover:bg-mist" aria-label="Account"><Avatar name="Prasanna Bajracharya" size={30} /><span className="hidden text-left text-xs leading-tight sm:block"><b className="block text-[13px]">Prasanna B.</b><span className="text-ink-faint">Super Admin</span></span><ChevronDown className="h-4 w-4 text-ink-faint" /></button>}>
                {(close) => (
                  <>
                    <MenuItem icon={<UserCog className="h-4 w-4" />} onClick={close}>My profile & MFA</MenuItem>
                    <MenuItem icon={<Activity className="h-4 w-4" />} onClick={close}>My activity</MenuItem>
                    <MenuItem icon={<Building2 className="h-4 w-4" />} onClick={close} hint="Nepal">Market</MenuItem>
                    <div className="my-1 h-px bg-line" />
                    <MenuItem danger icon={<LogOut className="h-4 w-4" />} onClick={close}>Sign out</MenuItem>
                  </>
                )}
              </Menu>
            </div>
          </header>
          <main className="px-4 py-6 sm:px-6 lg:px-8">
            <Routes>
              <Route index element={<Dashboard />} />
              <Route path="bookings" element={<Bookings />} />
              <Route path="products/:kind" element={<ProductOps />} />
              <Route path="refunds" element={<Refunds />} />
              <Route path="payments" element={<Payments />} />
              <Route path="commissions" element={<Commissions />} />
              <Route path="promotions" element={<Promotions />} />
              <Route path="customers" element={<Customers />} />
              <Route path="agencies" element={<Agencies />} />
              <Route path="suppliers" element={<Suppliers />} />
              <Route path="reports" element={<Reports />} />
              <Route path="access" element={<Access />} />
              <Route path="audit" element={<Audit />} />
              <Route path="system" element={<SystemConfig />} />
              <Route path="*" element={<Dashboard />} />
            </Routes>
          </main>
          <footer className="px-8 pb-8 text-xs text-ink-faint"><Link to="/design-preview" className="hover:underline">Design preview</Link> · Admin console concept · <Receipt className="inline h-3 w-3" /> every figure on this screen is demo data</footer>
        </div>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </div>
  );
}
