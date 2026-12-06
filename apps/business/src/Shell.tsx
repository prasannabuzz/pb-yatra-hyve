/** YatraHyve Business frame: navigation built from the signed-in user's permissions and the agency's status. */
import { DisplayCurrencyChoice } from './display-currency';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Activity, Store, BadgePercent, BadgeCheck, Plane, IdCard, ScrollText, Settings2, Receipt, PieChart, BarChart3, UserCog, Building2, ChevronDown, FileCheck2, FileText, HandCoins, LayoutDashboard, Network, ListChecks, LogOut, Menu, PlusCircle, UsersRound, Wallet, X, type LucideIcon, Code2, Share2, GitBranch } from 'lucide-react';
import type { Locale, Permission } from '@yatrahyve/shared';
import { AGENCY_STATUS_LABELS } from '@yatrahyve/shared';
import { Logo } from '@yatrahyve/ui';
import { useBusiness } from './context';
import { Tag, cx } from './ui';

import { currentLocale, languages, rememberLocale, tt, tx } from './i18n';
import { put } from './api';
interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Shown only when the user holds one of these. */
  perms?: Permission[];
  /** Shown only once the agency is approved. */
  approvedOnly?: boolean;
  /** Shown only while the agency is still applying. */
  applyingOnly?: boolean;
  /** Shown only to an agency with a distribution agreement (7.4). */
  distributorOnly?: boolean;
  /** Not shown to sub-agents (7.6: storefronts are for top-level agencies). */
  topLevelOnly?: boolean;
  /** 7.7: shown only to company accounts, or only to travel agencies. */
  companyOnly?: boolean;
  agencyOnly?: boolean;
}

// Each later milestone (bookings, customers, wallet, reports, team) adds its entry here with its permission.
export const NAV: NavItem[] = [
  { to: '/', label: tt('Overview'), icon: LayoutDashboard, approvedOnly: true },
  { to: '/', label: tt('Application'), icon: FileCheck2, applyingOnly: true },
  { to: '/book', label: tt('New booking'), icon: PlusCircle, approvedOnly: true, perms: ['b2b.booking.create'] },
  { to: '/bookings', label: tt('Bookings'), icon: ListChecks, approvedOnly: true, perms: ['b2b.booking.view'] },
  { to: '/approvals', label: tt('Approvals'), icon: BadgeCheck, approvedOnly: true, companyOnly: true, perms: ['b2b.trip.approve'] },
  { to: '/trips', label: tt('Trips'), icon: Plane, approvedOnly: true, companyOnly: true, perms: ['b2b.booking.view', 'b2b.trip.approve'] },
  { to: '/company/employees', label: tt('Employees'), icon: IdCard, approvedOnly: true, companyOnly: true, perms: ['b2b.corporate.manage', 'b2b.booking.create'] },
  { to: '/company/policies', label: tt('Travel policies'), icon: ScrollText, approvedOnly: true, companyOnly: true, perms: ['b2b.corporate.manage', 'b2b.booking.create', 'b2b.trip.approve'] },
  { to: '/company/setup', label: tt('Company set-up'), icon: Settings2, approvedOnly: true, companyOnly: true, perms: ['b2b.corporate.manage'] },
  { to: '/company/reports', label: tt('Travel reports'), icon: PieChart, approvedOnly: true, companyOnly: true, perms: ['b2b.report.view'] },
  { to: '/company/invoices', label: tt('Monthly invoices'), icon: Receipt, approvedOnly: true, companyOnly: true, perms: ['b2b.wallet.view', 'b2b.report.view'] },
  { to: '/customers', label: tt('Customers'), icon: UsersRound, approvedOnly: true, perms: ['b2b.customer.manage'] },
  { to: '/pricing', label: tt('Your pricing'), icon: BadgePercent, approvedOnly: true, agencyOnly: true, perms: ['b2b.booking.create', 'b2b.markup.manage', 'b2b.report.view'] },
  { to: '/reports', label: tt('Reports'), icon: BarChart3, approvedOnly: true, perms: ['b2b.report.view'] },
  { to: '/analytics', label: tt('Analytics'), icon: Activity, approvedOnly: true, agencyOnly: true, perms: ['b2b.report.view'] },
  { to: '/commissions', label: tt('Commissions'), icon: HandCoins, approvedOnly: true, perms: ['b2b.report.view'] },
  { to: '/wallet', label: tt('Wallet'), icon: Wallet, approvedOnly: true, perms: ['b2b.wallet.view'] },
  { to: '/invoices', label: tt('Invoices'), icon: FileText, approvedOnly: true, perms: ['b2b.wallet.view', 'b2b.report.view'] },
  { to: '/subagents', label: tt('Sub-agents'), icon: Network, approvedOnly: true, perms: ['b2b.subagent.manage'] },
  { to: '/branch', label: tt('Your branch'), icon: GitBranch, approvedOnly: true, perms: ['b2b.subagent.manage'] },
  { to: '/staff', label: tt('Staff'), icon: UserCog, approvedOnly: true, perms: ['b2b.users.manage'] },
  { to: '/distribution', label: tt('Distribution'), icon: Share2, approvedOnly: true, distributorOnly: true, perms: ['b2b.booking.create'] },
  { to: '/storefront', label: tt('Your storefront'), icon: Store, approvedOnly: true, topLevelOnly: true, perms: ['b2b.storefront.manage'] },
  { to: '/developers', label: tt('Developers'), icon: Code2, approvedOnly: true, perms: ['b2b.api.manage'] },
  { to: '/agency', label: tt('Agency profile'), icon: Building2, approvedOnly: true, agencyOnly: true },
  { to: '/agency', label: tt('Company profile'), icon: Building2, approvedOnly: true, companyOnly: true },
];

export function useNav() {
  const { approved, can, user } = useBusiness();
  const company = user.agency.accountType === 'CORPORATE';
  return NAV.filter((n) => (!n.approvedOnly || approved) && (!n.applyingOnly || !approved) && (!n.distributorOnly || user.distributor) && (!n.topLevelOnly || !user.agency.parentAgencyId) && (!n.companyOnly || company) && (!n.agencyOnly || !company) && (!n.perms || n.perms.some(can)));
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const items = useNav();
  return (
    <ul className="space-y-1">
      {items.map((n) => (
        <li key={n.label}>
          <NavLink
            to={n.to}
            end={n.to === '/'}
            onClick={onNavigate}
            className={({ isActive }) => cx('flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold transition-colors', isActive ? 'bg-white/10 text-white' : 'text-brand-100 hover:bg-white/5 hover:text-white')}
          >
            <n.icon className="h-4 w-4" aria-hidden /> {n.label}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

/** 7.1: the user's language, saved to their account (it also sets their emails' language), then the portal reloads in it. */
function LanguageChoice() {
  const [busy, setBusy] = useState<Locale | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (languages.length < 2) return null;
  const choose = async (l: Locale) => {
    if (l === currentLocale()) return;
    setBusy(l);
    setErr(null);
    try {
      await put('/auth/me/language', { language: l });
      rememberLocale(l);
      window.location.reload();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  };
  return (
    <div className="border-y border-line px-2 py-2" role="group" aria-label={tt('Language')}>
      <p className="mb-1 text-xs text-ink-faint">{tt('Language')}</p>
      <div className="flex flex-wrap gap-1">
        {languages.map(({ code, name }) => (
          <button
            key={code}
            type="button"
            role="menuitemradio"
            aria-checked={code === currentLocale()}
            lang={code}
            disabled={!!busy}
            onClick={() => void choose(code)}
            className={cx('rounded-lg px-2.5 py-1 text-sm font-semibold', code === currentLocale() ? 'bg-brand-700 text-white' : 'bg-mist text-ink hover:bg-brand-50')}
          >
            {name}
          </button>
        ))}
      </div>
      {err && <p className="mt-1 text-xs text-rose-700">{err}</p>}
    </div>
  );
}

function AccountMenu() {
  const { user, logout } = useBusiness();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-mist" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-700 text-xs font-bold text-white" aria-hidden>
          {user.fullName.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
        </span>
        <span className="sr-only sm:hidden">{tx('Account menu for {0}', user.fullName)}</span>
        <span className="hidden text-left sm:block">
          <span className="block font-semibold leading-tight text-ink">{user.fullName}</span>
          <span className="block text-xs leading-tight text-ink-faint">{user.roles.map((r) => r.name).join(', ')}</span>
        </span>
        <ChevronDown className="h-4 w-4 text-ink-faint" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-line bg-white p-2 shadow-xl">
          <p className="px-2 py-1.5 text-xs text-ink-faint">
            {tx('Signed in as {0}', <span className="font-semibold text-ink">{user.email}</span>)}
          </p>
          <LanguageChoice />
          <DisplayCurrencyChoice />
          <button type="button" role="menuitem" onClick={logout} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold text-ink-soft hover:bg-mist hover:text-ink">
            <LogOut className="h-4 w-4" aria-hidden /> {tt('Sign out')}
          </button>
        </div>
      )}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { user } = useBusiness();
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [drawer]);
  const status = user.agency.status;
  const side = (
    <div className="flex h-full flex-col gap-6 p-4">
      <Logo light suffix={<span className="ml-1 text-[10px] font-bold uppercase tracking-[0.2em] text-marigold-300">{tt('Business')}</span>} className="px-2 pr-12 lg:pr-2" />
      <div className="rounded-xl bg-white/5 px-3 py-2.5">
        <p className="truncate text-sm font-bold text-white">{user.agency.name}</p>
        <p className="mt-0.5 flex items-center gap-2 text-xs text-brand-200">
          <span className="font-mono">{user.agency.code}</span>
          {status !== 'APPROVED' && <span className="rounded bg-marigold-400/20 px-1.5 py-0.5 font-semibold text-marigold-200">{AGENCY_STATUS_LABELS[status]}</span>}
        </p>
      </div>
      <nav aria-label={tt('Main')}>
        <NavLinks onNavigate={() => setDrawer(false)} />
      </nav>
    </div>
  );
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:font-semibold focus:shadow">
        {tt('Skip to content')}
      </a>
      <aside className="sticky top-0 hidden h-screen bg-brand-950 lg:block">{side}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={tt('Menu')}>
          <div className="absolute inset-0 bg-ink/50" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-brand-950">
            <button type="button" className="absolute right-3 top-3 rounded-lg p-2 text-brand-100 hover:bg-white/10" onClick={() => setDrawer(false)} aria-label={tt('Close menu')} autoFocus>
              <X className="h-5 w-5" />
            </button>
            {side}
          </div>
        </div>
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-white/90 px-4 backdrop-blur sm:px-6">
          <button type="button" className="rounded-lg p-2 text-ink-soft hover:bg-mist lg:hidden" onClick={() => setDrawer(true)} aria-label={tt('Open menu')} aria-expanded={drawer}>
            <Menu className="h-5 w-5" />
          </button>
          <span className="hidden lg:block">{status === 'APPROVED' ? <Tag tone="success">{user.agency.accountType === 'CORPORATE' ? tt('Approved company') : tt('Approved agency')}</Tag> : null}</span>
          <AccountMenu />
        </header>
        <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-6 focus:outline-none sm:px-6 sm:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
