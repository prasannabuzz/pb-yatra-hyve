/**
 * Business preview — "YatraHyve Business". A B2B workbench: deep-teal masthead with the wallet always in view,
 * horizontal task navigation, dense money-first tables. Persona switch shows the agency and company variants.
 */
import { createContext, useContext, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Building2, ChevronDown, Languages, LogOut, Menu as MenuIcon, Plus, Wallet, X } from 'lucide-react';
import { chromeVar, PreviewBar } from '../../ds/PreviewBar';
import { Avatar, cx, DemoBadge, Menu, MenuItem, npr, Wordmark } from '../../ds/ui';
import { AGENCY } from '../../data/business';
import { Overview, Reports, Commissions } from './Overview';
import { NewBooking, Bookings, Customers } from './Booking';
import { WalletPage, Invoices, RefundsB } from './Money';
import { Profile, Staff, SubAgents, Settings, Approvals } from './Org';

export const B = (p = '') => `/preview/business${p}`;
type Persona = 'agency' | 'company';
const Ctx = createContext<{ persona: Persona; setPersona: (p: Persona) => void; lang: 'en' | 'ne' }>({ persona: 'agency', setPersona: () => {}, lang: 'en' });
export const usePersona = () => useContext(Ctx);

type NavT = { to: string; label: string; ne: string; only?: Persona; children?: { to: string; label: string; only?: Persona }[] };
const NAV: NavT[] = [
  { to: '', label: 'Overview', ne: 'सारांश' },
  { to: '/bookings', label: 'Bookings', ne: 'बुकिङ' },
  { to: '/approvals', label: 'Approvals', ne: 'स्वीकृति', only: 'company' },
  { to: '/customers', label: 'Customers', ne: 'ग्राहक', only: 'agency' },
  { to: '/wallet', label: 'Finance', ne: 'वित्त', children: [{ to: '/wallet', label: 'Wallet & credit' }, { to: '/commissions', label: 'Commissions', only: 'agency' }, { to: '/invoices', label: 'Invoices & statements' }, { to: '/refunds', label: 'Refunds & cancellations' }] },
  { to: '/reports', label: 'Reports', ne: 'रिपोर्ट' },
  { to: '/profile', label: 'Organisation', ne: 'संस्था', children: [{ to: '/profile', label: 'Profile & verification' }, { to: '/staff', label: 'Staff & roles' }, { to: '/sub-agents', label: 'Sub-agents & branches', only: 'agency' }, { to: '/settings', label: 'Pricing, storefront & API' }] },
];

function Masthead({ onMenu }: { onMenu: () => void }) {
  const { persona, setPersona, lang } = usePersona();
  const nav = useNavigate();
  const available = AGENCY.wallet + (AGENCY.creditLimit - AGENCY.creditUsed);
  return (
    <div className="bg-brand-900 text-white">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-4 sm:px-6">
        <button className="rounded-lg p-2 hover:bg-white/10 lg:hidden" onClick={onMenu} aria-label="Open menu"><MenuIcon className="h-5 w-5" /></button>
        <Link to={B()} className="flex items-center gap-3"><Wordmark light size="sm" product="Business" /></Link>
        <span className="mx-2 hidden h-8 w-px bg-white/15 md:block" />
        <Menu align="left" trigger={(o, t) => (
          <button onClick={t} aria-expanded={o} className="hidden items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-white/10 md:flex">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10"><Building2 className="h-4 w-4" /></span>
            <span className="leading-tight"><b className="block text-sm">{persona === 'agency' ? AGENCY.short : 'Kathmandu Corporate'}</b><span className="text-[11px] text-white/60">{persona === 'agency' ? `${AGENCY.tier} agency · ${AGENCY.id}` : 'Company account · CO-2207'}</span></span>
            <ChevronDown className="h-4 w-4 text-white/50" />
          </button>
        )}>
          {(close) => (
            <>
              <p className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-faint">Preview as</p>
              <MenuItem onClick={() => { setPersona('agency'); close(); nav(B()); }} hint={persona === 'agency' ? 'Current' : undefined}>Travel agency · Himal Treks</MenuItem>
              <MenuItem onClick={() => { setPersona('company'); close(); nav(B()); }} hint={persona === 'company' ? 'Current' : undefined}>Company account · Kathmandu Corporate</MenuItem>
            </>
          )}
        </Menu>
        <div className="ml-auto flex items-center gap-1.5">
          <Link to={B('/wallet')} className="hidden items-center gap-2.5 rounded-xl bg-white/[0.07] px-3 py-1.5 ring-1 ring-white/10 hover:bg-white/[0.12] sm:flex" aria-label="Wallet">
            <Wallet className="h-4 w-4 text-marigold-300" />
            <span className="leading-tight"><span className="block font-mono text-sm font-semibold">{npr(persona === 'agency' ? AGENCY.wallet : 0)}</span><span className="block whitespace-nowrap text-[10.5px] text-white/55">{npr(persona === 'agency' ? available : 588000)} available incl. credit</span></span>
          </Link>
          <Link to={B('/book')} className="flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-marigold-400 px-3.5 text-sm font-bold text-ink hover:bg-marigold-300"><Plus className="h-4 w-4" /><span className="hidden lg:inline">{lang === 'ne' ? 'नयाँ बुकिङ' : 'New booking'}</span></Link>
          <button className="relative rounded-xl p-2.5 text-white/75 hover:bg-white/10" aria-label="Notifications, 3"><Bell className="h-5 w-5" /><span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-marigold-400" /></button>
          <Menu trigger={(o, t) => <button onClick={t} aria-expanded={o} className="flex items-center gap-1.5 rounded-xl p-1 hover:bg-white/10" aria-label="Account"><Avatar name={persona === 'agency' ? 'Ramesh Gurung' : 'Nisha Pradhan'} size={32} /><ChevronDown className="hidden h-4 w-4 text-white/50 sm:block" /></button>}>
            {(close) => (
              <>
                <div className="px-3 py-2"><b className="block text-sm">{persona === 'agency' ? 'Ramesh Gurung' : 'Nisha Pradhan'}</b><span className="text-xs text-ink-faint">{persona === 'agency' ? 'Owner' : 'Travel Approver'}</span></div>
                <div className="my-1 h-px bg-line" />
                <MenuItem icon={<Languages className="h-4 w-4" />} onClick={close} hint={lang === 'en' ? 'English' : 'नेपाली'}>Language</MenuItem>
                <MenuItem danger icon={<LogOut className="h-4 w-4" />} onClick={close}>Sign out</MenuItem>
              </>
            )}
          </Menu>
        </div>
      </div>
    </div>
  );
}

function TabNav({ mobile, onNav }: { mobile?: boolean; onNav?: () => void }) {
  const { persona, lang } = usePersona();
  const loc = useLocation();
  const items = NAV.filter((n) => !n.only || n.only === persona);
  const active = (n: NavT) => (n.to === '' ? loc.pathname === B() || loc.pathname === B('/') : n.children ? n.children.some((c) => loc.pathname.startsWith(B(c.to))) : loc.pathname.startsWith(B(n.to)));
  if (mobile) {
    return (
      <nav className="space-y-4 p-4" aria-label="Business">
        {items.map((n) => (
          <div key={n.label}>
            {n.children ? (
              <><p className="px-2 text-[11px] font-bold uppercase tracking-wider text-ink-faint">{n.label}</p>{n.children.filter((c) => !c.only || c.only === persona).map((c) => <NavLink key={c.to} to={B(c.to)} onClick={onNav} className={({ isActive }) => cx('block rounded-lg px-2 py-2 text-sm font-semibold', isActive ? 'bg-brand-50 text-brand-800' : 'text-ink-soft')}>{c.label}</NavLink>)}</>
            ) : <NavLink to={B(n.to)} end={n.to === ''} onClick={onNav} className={({ isActive }) => cx('block rounded-lg px-2 py-2 text-sm font-semibold', isActive ? 'bg-brand-50 text-brand-800' : 'text-ink')}>{n.label}</NavLink>}
          </div>
        ))}
      </nav>
    );
  }
  return (
    <div className="sticky top-[var(--chrome)] z-40 border-b border-line bg-white/95 backdrop-blur">
      <nav aria-label="Business" className="mx-auto hidden h-12 max-w-[1440px] items-stretch gap-1 px-4 sm:px-6 lg:flex">
        {items.map((n) => n.children ? (
          <Menu key={n.label} align="left" trigger={(o, t) => <button onClick={t} aria-expanded={o} className={cx('flex h-12 items-center gap-1 border-b-2 px-3 text-[13.5px] font-semibold', active(n) ? 'border-brand-600 text-brand-800' : 'border-transparent text-ink-soft hover:text-ink')}>{lang === 'ne' ? n.ne : n.label}<ChevronDown className="h-3.5 w-3.5" /></button>}>
            {(close) => n.children!.filter((c) => !c.only || c.only === persona).map((c) => <Link key={c.to} to={B(c.to)} onClick={close} className="block rounded-xl px-3 py-2 text-sm font-medium hover:bg-mist">{c.label}</Link>)}
          </Menu>
        ) : (
          <NavLink key={n.label} to={B(n.to)} end={n.to === ''} className={() => cx('flex items-center border-b-2 px-3 text-[13.5px] font-semibold', active(n) ? 'border-brand-600 text-brand-800' : 'border-transparent text-ink-soft hover:text-ink')}>{lang === 'ne' ? n.ne : n.label}</NavLink>
        ))}
        <span className="ml-auto flex items-center"><DemoBadge /></span>
      </nav>
    </div>
  );
}

export default function BusinessApp() {
  const [persona, setPersona] = useState<Persona>('agency');
  const [mobile, setMobile] = useState(false);
  const loc = useLocation();
  useEffect(() => { setMobile(false); }, [loc.pathname]);
  return (
    <Ctx.Provider value={{ persona, setPersona, lang: 'en' }}>
      <div className="min-h-screen bg-[#F6F7F8]" style={chromeVar()}>
        <PreviewBar current="business" />
        <Masthead onMenu={() => setMobile(true)} />
        <TabNav />
        {mobile && (
          <div className="fixed inset-0 z-[70] lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
            <button className="absolute inset-0 bg-ink/40" onClick={() => setMobile(false)} aria-label="Close" tabIndex={-1} />
            <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] animate-slide-up overflow-y-auto bg-white">
              <div className="flex items-center justify-between bg-brand-900 p-4"><Wordmark light size="sm" product="Business" /><button onClick={() => setMobile(false)} className="rounded-lg p-1.5 text-white/70" aria-label="Close"><X className="h-5 w-5" /></button></div>
              <div className="border-b border-line p-4"><p className="text-xs text-ink-faint">Wallet</p><p className="font-mono text-lg font-semibold">{npr(AGENCY.wallet)}</p></div>
              <TabNav mobile onNav={() => setMobile(false)} />
            </div>
          </div>
        )}
        <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 sm:py-8">
          <Routes>
            <Route index element={<Overview />} />
            <Route path="book" element={<NewBooking />} />
            <Route path="bookings" element={<Bookings />} />
            <Route path="customers" element={<Customers />} />
            <Route path="wallet" element={<WalletPage />} />
            <Route path="commissions" element={<Commissions />} />
            <Route path="invoices" element={<Invoices />} />
            <Route path="refunds" element={<RefundsB />} />
            <Route path="reports" element={<Reports />} />
            <Route path="profile" element={<Profile />} />
            <Route path="staff" element={<Staff />} />
            <Route path="sub-agents" element={<SubAgents />} />
            <Route path="settings" element={<Settings />} />
            <Route path="approvals" element={<Approvals />} />
            <Route path="*" element={<Overview />} />
          </Routes>
        </main>
      </div>
    </Ctx.Provider>
  );
}
