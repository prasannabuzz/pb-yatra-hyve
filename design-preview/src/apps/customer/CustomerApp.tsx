/**
 * Customer app preview — "YatraHyve Web". Warm paper canvas, editorial display type, marigold CTAs,
 * app-like bottom navigation on phones. All data from src/data/customer.ts (demo).
 */
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, Bus, Car, ChevronDown, Compass, Globe2, Heart, Home as HomeIcon, Hotel, LifeBuoy, LogOut, Map, Menu as MenuIcon, Mountain, Plane, Shield, Smartphone, Tag, Ticket, User, Users, X,
} from 'lucide-react';
import { chromeVar, PreviewBar } from '../../ds/PreviewBar';
import { cx, DemoBadge, Menu, MenuItem, Wordmark } from '../../ds/ui';
import Home from './Home';
import { FlightResults } from './Flights';
import { Checkout, Confirmation } from './Checkout';
import { BusResults, BusSeats, Hotels, HotelDetail, Tours, TourDetail, Esim, Rentals, Insurance, Rides, Offers, Destination } from './Products';
import { Trips, TripDetail, ManageBooking, Auth, Profile, Notifications, Support } from './Account';

export const C = (p = '') => `/preview/customer${p}`;

/* ---------------------------------------------------------------- journey state (in memory only) */
export type CartItem = { product: string; title: string; sub: string; date: string; base: number; taxes: number; pax: number; motif?: import('../../ds/art').Motif; lines?: [string, string][] };
type Journey = { cart: CartItem | null; setCart: (c: CartItem | null) => void; signedIn: boolean; setSignedIn: (v: boolean) => void; lang: 'en' | 'ne'; setLang: (l: 'en' | 'ne') => void };
const JourneyCtx = createContext<Journey>(null as unknown as Journey);
export const useJourney = () => useContext(JourneyCtx);

const NAV = [
  { to: '/flights', label: 'Flights', Icon: Plane },
  { to: '/flights?intl=1&from=KTM&to=DXB', label: 'International', Icon: Globe2, match: 'intl' },
  { to: '/bus', label: 'Bus', Icon: Bus },
  { to: '/hotels', label: 'Hotels', Icon: Hotel },
  { to: '/tours', label: 'Tours', Icon: Mountain },
  { to: '/esim', label: 'eSIM', Icon: Smartphone },
  { to: '/rentals', label: 'Rentals', Icon: Car },
];
const MORE = [
  { to: '/rides', label: 'Rides', sub: 'Airport & city transfers · concept', Icon: Compass },
  { to: '/insurance', label: 'Travel insurance', sub: 'Trekking & international cover', Icon: Shield },
  { to: '/offers', label: 'Offers', sub: 'Festival fares & promo codes', Icon: Tag },
  { to: '/destinations/pokhara', label: 'Destinations', sub: 'Guides for where to go next', Icon: Map },
];

function Header() {
  const { signedIn, setSignedIn, lang, setLang } = useJourney();
  const [mobile, setMobile] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const active = (to: string, match?: string) => {
    const p = loc.pathname.replace('/preview/customer', '') || '/';
    if (match === 'intl') return p === '/flights' && loc.search.includes('intl=1');
    if (to === '/flights') return p === '/flights' && !loc.search.includes('intl=1');
    return p.startsWith(to);
  };
  return (
    <header className="sticky top-[var(--chrome)] z-50 border-b border-sand-strong/70 bg-paper/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Link to={C()} aria-label="YatraHyve home"><Wordmark /></Link>
        <nav aria-label="Travel services" className="ml-4 hidden items-center gap-0.5 xl:flex">
          {NAV.map((n) => (
            <Link key={n.label} to={C(n.to)} className={cx('flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold transition-colors', active(n.to, n.match) ? 'bg-brand-700 text-white' : 'text-ink-soft hover:bg-sand hover:text-ink')}>
              <n.Icon className="h-4 w-4" />{n.label}
            </Link>
          ))}
          <Menu align="left" trigger={(o, t) => <button onClick={t} aria-expanded={o} className="flex items-center gap-1 rounded-full px-3 py-2 text-sm font-semibold text-ink-soft hover:bg-sand hover:text-ink">More <ChevronDown className="h-4 w-4" /></button>}>
            {(close) => MORE.map((m) => (
              <button key={m.to} onClick={() => { close(); nav(C(m.to)); }} className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-mist">
                <m.Icon className="mt-0.5 h-4 w-4 text-brand-700" /><span><span className="block text-sm font-semibold">{m.label}</span><span className="block text-xs text-ink-faint">{m.sub}</span></span>
              </button>
            ))}
          </Menu>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => setLang(lang === 'en' ? 'ne' : 'en')} className="hidden rounded-full px-3 py-2 text-sm font-semibold text-ink-soft hover:bg-sand sm:block" aria-label="Switch language">{lang === 'en' ? 'नेपाली' : 'English'} · NPR</button>
          <Link to={C('/trips')} className="hidden items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold text-ink-soft hover:bg-sand md:flex"><Ticket className="h-4 w-4" />Trips</Link>
          {signedIn ? (
            <>
              <Link to={C('/notifications')} className="relative rounded-full p-2.5 text-ink-soft hover:bg-sand" aria-label="Notifications, 2 unread"><Bell className="h-5 w-5" /><span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-rhodo-500 ring-2 ring-paper" /></Link>
              <Menu trigger={(o, t) => (
                <button onClick={t} aria-expanded={o} className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 hover:bg-sand" aria-label="Account menu">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-700 text-xs font-bold text-white">AS</span><ChevronDown className="hidden h-4 w-4 text-ink-faint sm:block" />
                </button>
              )}>
                {(close) => (
                  <>
                    <div className="px-3 py-2"><p className="text-sm font-bold">Aashma Shrestha</p><p className="text-xs text-ink-faint">aashma.shrestha@example.test</p></div>
                    <div className="my-1 h-px bg-line" />
                    <MenuItem icon={<Ticket className="h-4 w-4" />} onClick={() => { close(); nav(C('/trips')); }}>My trips</MenuItem>
                    <MenuItem icon={<User className="h-4 w-4" />} onClick={() => { close(); nav(C('/account')); }}>Profile & travellers</MenuItem>
                    <MenuItem icon={<Bell className="h-4 w-4" />} onClick={() => { close(); nav(C('/notifications')); }} hint="2 new">Notifications</MenuItem>
                    <MenuItem icon={<LifeBuoy className="h-4 w-4" />} onClick={() => { close(); nav(C('/support')); }}>Help & support</MenuItem>
                    <div className="my-1 h-px bg-line" />
                    <MenuItem danger icon={<LogOut className="h-4 w-4" />} onClick={() => { close(); setSignedIn(false); }}>Sign out</MenuItem>
                  </>
                )}
              </Menu>
            </>
          ) : (
            <Link to={C('/login')} className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-ink/90">Sign in</Link>
          )}
          <button className="rounded-full p-2.5 text-ink xl:hidden" onClick={() => setMobile(true)} aria-label="Open menu"><MenuIcon className="h-5 w-5" /></button>
        </div>
      </div>
      {mobile && (
        <div className="fixed inset-0 z-[70] xl:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-ink/40" onClick={() => setMobile(false)} aria-label="Close menu" tabIndex={-1} />
          <div className="absolute inset-y-0 right-0 w-80 max-w-[88vw] animate-slide-left overflow-y-auto bg-paper p-5">
            <div className="mb-5 flex items-center justify-between"><Wordmark size="sm" /><button onClick={() => setMobile(false)} aria-label="Close" className="rounded-full p-2 hover:bg-sand"><X className="h-5 w-5" /></button></div>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-faint">Book</p>
            <div className="grid grid-cols-3 gap-2">
              {NAV.map((n) => (
                <Link key={n.label} to={C(n.to)} onClick={() => setMobile(false)} className="flex flex-col items-center gap-1.5 rounded-2xl bg-white p-3 text-center text-xs font-semibold ring-1 ring-sand-strong">
                  <n.Icon className="h-5 w-5 text-brand-700" />{n.label}
                </Link>
              ))}
            </div>
            <p className="mb-2 mt-6 text-[11px] font-bold uppercase tracking-wider text-ink-faint">More</p>
            {MORE.map((m) => <Link key={m.to} to={C(m.to)} onClick={() => setMobile(false)} className="flex items-center gap-3 rounded-xl px-2 py-2.5 text-sm font-semibold hover:bg-sand"><m.Icon className="h-4 w-4 text-brand-700" />{m.label}</Link>)}
            <Link to={C('/manage')} onClick={() => setMobile(false)} className="flex items-center gap-3 rounded-xl px-2 py-2.5 text-sm font-semibold hover:bg-sand"><Ticket className="h-4 w-4 text-brand-700" />Manage a booking</Link>
            <Link to={C('/support')} onClick={() => setMobile(false)} className="flex items-center gap-3 rounded-xl px-2 py-2.5 text-sm font-semibold hover:bg-sand"><LifeBuoy className="h-4 w-4 text-brand-700" />Help & support</Link>
          </div>
        </div>
      )}
    </header>
  );
}

function BottomNav() {
  const tabs = [
    { to: C(), label: 'Home', Icon: HomeIcon, end: true },
    { to: C('/flights'), label: 'Explore', Icon: Compass },
    { to: C('/trips'), label: 'Trips', Icon: Ticket },
    { to: C('/offers'), label: 'Saved', Icon: Heart },
    { to: C('/account'), label: 'Account', Icon: Users },
  ];
  return (
    <nav aria-label="App" className="fixed inset-x-0 bottom-0 z-40 border-t border-sand-strong bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      <div className="grid grid-cols-5">
        {tabs.map((t) => (
          <NavLink key={t.label} to={t.to} end={t.end} className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2.5 text-[10.5px] font-semibold', isActive ? 'text-brand-700' : 'text-ink-faint')}>
            <t.Icon className="h-5 w-5" />{t.label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

function Footer() {
  const cols: [string, [string, string][]][] = [
    ['Book', [['Domestic flights', '/flights'], ['International flights', '/flights?intl=1&from=KTM&to=DXB'], ['Bus tickets', '/bus'], ['Hotels', '/hotels'], ['Tours & treks', '/tours'], ['Travel eSIM', '/esim']]],
    ['Manage', [['My trips', '/trips'], ['Manage booking', '/manage'], ['Refund status', '/trips/YHF3P7LK'], ['Notifications', '/notifications']]],
    ['Help', [['Help centre', '/support'], ['Contact us', '/support'], ['Travel insurance', '/insurance'], ['Offers', '/offers']]],
  ];
  return (
    <footer className="mt-20 bg-brand-950 pb-24 text-white/70 md:pb-0">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <Wordmark light />
          <p className="mt-4 max-w-xs text-sm leading-relaxed">Flights, buses, stays and experiences across Nepal and beyond, with every fee shown before you pay.</p>
          <div className="mt-5 flex gap-2 text-xs">{['eSewa', 'Khalti', 'Fonepay', 'Visa', 'Mastercard'].map((p) => <span key={p} className="rounded-md bg-white/10 px-2 py-1 font-semibold text-white/80">{p}</span>)}</div>
        </div>
        {cols.map(([h, links]) => (
          <div key={h}>
            <p className="text-xs font-bold uppercase tracking-wider text-white/40">{h}</p>
            <ul className="mt-3 space-y-2 text-sm">{links.map(([l, to]) => <li key={l}><Link to={C(to)} className="hover:text-white">{l}</Link></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs sm:px-6">
          <span>© YatraHyve · Design preview. Prices, flights and bookings on this site are demo data.</span>
          <DemoBadge dark />
        </div>
      </div>
    </footer>
  );
}

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mx-auto max-w-7xl px-4 sm:px-6', className)}>{children}</div>;
}
export function PageTitle({ eyebrow, title, sub, children }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-6 pt-8 sm:pt-10">
      <div>
        {eyebrow && <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-600">{eyebrow}</p>}
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{title}</h1>
        {sub && <p className="mt-2 max-w-2xl text-ink-soft">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

export default function CustomerApp() {
  const [cart, setCart] = useState<CartItem | null>(null);
  const [signedIn, setSignedIn] = useState(true);
  const [lang, setLang] = useState<'en' | 'ne'>('en');
  return (
    <JourneyCtx.Provider value={{ cart, setCart, signedIn, setSignedIn, lang, setLang }}>
      <div className="min-h-screen bg-paper" style={chromeVar()}>
        <PreviewBar current="customer" />
        <Header />
        <main>
          <Routes>
            <Route index element={<Home />} />
            <Route path="flights" element={<FlightResults />} />
            <Route path="checkout" element={<Checkout />} />
            <Route path="booking/:ref" element={<Confirmation />} />
            <Route path="bus" element={<BusResults />} />
            <Route path="bus/:id" element={<BusSeats />} />
            <Route path="hotels" element={<Hotels />} />
            <Route path="hotels/:id" element={<HotelDetail />} />
            <Route path="tours" element={<Tours />} />
            <Route path="tours/:slug" element={<TourDetail />} />
            <Route path="esim" element={<Esim />} />
            <Route path="rentals" element={<Rentals />} />
            <Route path="rides" element={<Rides />} />
            <Route path="insurance" element={<Insurance />} />
            <Route path="offers" element={<Offers />} />
            <Route path="destinations/:slug" element={<Destination />} />
            <Route path="trips" element={<Trips />} />
            <Route path="trips/:ref" element={<TripDetail />} />
            <Route path="manage" element={<ManageBooking />} />
            <Route path="login" element={<Auth mode="login" />} />
            <Route path="register" element={<Auth mode="register" />} />
            <Route path="account" element={<Profile />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="support" element={<Support />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </main>
        <Footer />
        <BottomNav />
      </div>
    </JourneyCtx.Provider>
  );
}
