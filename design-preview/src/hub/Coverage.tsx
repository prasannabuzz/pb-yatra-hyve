import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Search } from 'lucide-react';
import { APPS, type AppKey } from '../ds/PreviewBar';
import { Badge, cx, Input, Segmented, type Tone } from '../ds/ui';
import { HubShell, HubTitle } from './Shell';

/**
 * Audit of the production apps (apps/web, apps/admin, apps/cms, apps/business routes, read-only)
 * mapped to the preview screen that redesigns each one.
 * Redesigned = the production screen exists; the preview proposes a new design for it.
 * Merged = covered inside another preview screen (a tab, drawer or modal).
 * New = a screen or pattern production does not have; design proposal only.
 * Concept = a capability production does not offer; shown clearly labelled.
 * Not previewed = production screen with no preview yet.
 */
type St = 'Redesigned' | 'Merged' | 'New' | 'Concept' | 'Not previewed';
type Row = [prod: string, area: string, preview: string | null, status: St, note?: string];
const TONE: Record<St, Tone> = { Redesigned: 'success', Merged: 'info', New: 'iris', Concept: 'warning', 'Not previewed': 'neutral' };

const MAP: Record<AppKey, Row[]> = {
  customer: [
    ['/', 'Home & search', '/', 'Redesigned'],
    ['/flights', 'Flight results', '/flights?from=KTM&to=PKR', 'Redesigned', 'Date strip, filters drawer on mobile, round-trip leg picker'],
    ['/international', 'International flights', '/flights?intl=1&from=KTM&to=DXB', 'Merged', 'Same results page with an international search tab'],
    ['/checkout · /*/checkout', 'Checkout & payment', '/checkout', 'Redesigned', 'Travellers → extras → payment, demo gateway with success and failure'],
    ['/pay/:ref', 'Pay a held booking', '/checkout', 'Merged'],
    ['/booking/:ref', 'Confirmation', '/booking/YHDEMO01', 'Redesigned'],
    ['/ticket/:ref', 'E-ticket', '/booking/YHDEMO01', 'Merged', 'Specimen ticket inside the confirmation'],
    ['/bus', 'Bus results', '/bus', 'Redesigned'],
    ['/bus/trip/:tripId', 'Bus seat map', '/bus/bus0', 'Redesigned', 'Women-only seats, boarding point'],
    ['/hotels', 'Hotel search', '/hotels', 'Redesigned', 'List and map views'],
    ['/hotels/:hotelId', 'Hotel detail', '/hotels/h1', 'Redesigned'],
    ['/tours · /tours/:slug', 'Tours', '/tours', 'Redesigned'],
    ['/esim', 'eSIM', '/esim', 'Redesigned', 'Device check → pay → specimen QR'],
    ['/rentals', 'Rentals', '/rentals', 'Redesigned'],
    ['/insurance', 'Travel insurance', '/insurance', 'Redesigned'],
    ['/offers', 'Offers', '/offers', 'Redesigned'],
    ['/destinations/:slug', 'Destination guide', '/destinations/pokhara', 'Redesigned'],
    ['/inspiration · /blog', 'Inspiration & blog', null, 'Not previewed', 'Article layout is shown in the CMS live preview'],
    ['/manage · /status', 'Manage booking', '/manage', 'Redesigned', 'Try reference K7Q2XP'],
    ['/account', 'Account, trips, travellers', '/account', 'Redesigned'],
    ['—', 'My trips & trip detail', '/trips', 'New', 'Production keeps trips inside Account'],
    ['—', 'Notification centre', '/notifications', 'New'],
    ['/login · /register · /forgot-password', 'Sign in', '/login', 'Redesigned', 'Password or OTP; demo code 246810'],
    ['/support · /support/:ref', 'Help & support', '/support', 'Redesigned'],
    ['—', 'Ride-sharing', '/rides', 'Concept', 'Not a YatraHyve capability; labelled as a concept'],
  ],
  admin: [
    ['/', 'Operations dashboard', '/', 'Redesigned'],
    ['/bookings · /bookings/:ref', 'Bookings & booking detail', '/bookings', 'Redesigned', 'Detail moves into a drawer; retry and cancel ask first'],
    ['/reservations · /tickets · /cancellations', 'Booking queues', '/bookings', 'Merged', 'Status tabs and filters'],
    ['/products · /esim · /tours · /rentals', 'Product operations', '/products/flights', 'Redesigned', 'Flights, bus, hotels, eSIM, mobility'],
    ['/airlines', 'Airlines', '/products/flights', 'Merged'],
    ['/refunds', 'Refunds', '/refunds', 'Redesigned', 'Board with SLA, or list'],
    ['/payments · /reconciliation', 'Payments & reconciliation', '/payments', 'Redesigned'],
    ['/pricing', 'Commission & markup rules', '/commissions', 'Redesigned', 'Maker-checker on changes'],
    ['/coupons', 'Promotions', '/promotions', 'Redesigned'],
    ['/customers · /customers/:id', 'Customers', '/customers', 'Redesigned'],
    ['/agencies · /agencies/:id', 'Agencies & KYC', '/agencies', 'Redesigned'],
    ['/suppliers · /api-logs', 'Suppliers & API log', '/suppliers', 'Redesigned'],
    ['/reports · /analytics', 'Reports & funnel', '/reports', 'Redesigned'],
    ['/users · /roles', 'Staff, roles & permissions', '/access', 'Redesigned'],
    ['/audit', 'Audit log', '/audit', 'Redesigned'],
    ['/system · /payment-methods · /notifications', 'System configuration', '/system', 'Redesigned', 'Sections and feature flags'],
    ['—', 'Command palette (⌘K)', '/', 'New'],
    ['/wallets · /topups · /bank-transfers · /ledger', 'Agency wallets & top-ups', null, 'Not previewed', 'Agency side is in the Business preview'],
    ['/payables · /invoices', 'Payables & invoices', null, 'Not previewed'],
    ['/exchange-rates · /markets', 'Markets & exchange rates', null, 'Not previewed'],
    ['/agency-groups · /distribution · /storefronts · /api-clients', 'Agency network, distribution, storefronts, API clients', null, 'Not previewed'],
    ['/support · /support/sla', 'Support desk', null, 'Not previewed'],
    ['/approvals · /jobs', 'Approvals & scheduled jobs', null, 'Not previewed'],
  ],
  cms: [
    ['/', 'Dashboard', '/', 'Redesigned'],
    ['/content/:type', 'Entry lists', '/content/article', 'Redesigned', 'List or grid, status and locale filters'],
    ['/content/:type/:id', 'Entry editor', '/edit/a1', 'Redesigned', 'Writing space, SEO, workflow and live preview side by side'],
    ['/preview', 'Preview', '/edit/a1', 'Merged', 'Split preview at three widths inside the editor'],
    ['—', 'Review queue', '/review', 'New'],
    ['—', 'Publishing calendar', '/calendar', 'New'],
    ['/homepage', 'Homepage builder', '/homepage', 'Redesigned'],
    ['/pages/:slug', 'Singleton pages', '/content/page', 'Merged'],
    ['—', 'Banner placement schedule', '/banners', 'New'],
    ['/navigation · /footer', 'Navigation', '/navigation', 'Redesigned'],
    ['/media', 'Media library', '/media', 'Redesigned', 'Alt-text coverage'],
    ['/seo', 'SEO', '/seo', 'Redesigned'],
    ['/activity', 'Activity', '/', 'Merged'],
    ['/users · /settings · /account', 'Users & settings', null, 'Not previewed'],
    ['/marketing/suppressions', 'Marketing suppressions', null, 'Not previewed'],
  ],
  business: [
    ['/', 'Overview', '/', 'Redesigned', 'Wallet, credit and quick book on top'],
    ['/book/*', 'New booking (all products)', '/book?p=Flight', 'Redesigned', 'Net, markup, sell and commission in one row'],
    ['/bookings · /bookings/:ref', 'Bookings', '/bookings', 'Redesigned'],
    ['/customers · /customers/:id', 'Customers', '/customers', 'Redesigned'],
    ['/wallet', 'Wallet & top-up', '/wallet', 'Redesigned', 'Running balance ledger; top-up never charges'],
    ['/commissions', 'Commissions', '/commissions', 'Redesigned'],
    ['/invoices', 'Invoices', '/invoices', 'Redesigned'],
    ['—', 'Refund tracker', '/refunds', 'New'],
    ['/reports · /analytics', 'Reports & analytics', '/reports', 'Redesigned'],
    ['/staff', 'Staff & roles', '/staff', 'Redesigned'],
    ['/sub-agents · /branch', 'Branches & sub-agents', '/sub-agents', 'Redesigned'],
    ['/pricing · /storefront · /developers', 'Pricing, storefront, API', '/settings', 'Merged', 'Tabs in Settings'],
    ['—', 'Agency profile & tier', '/profile', 'New'],
    ['company: trips & approvals', 'Company approvals', '/approvals', 'Redesigned', 'Switch persona to Company'],
    ['company: employees, policies, setup, reports', 'Company administration', null, 'Not previewed'],
    ['/distribution', 'Distribution agreements', null, 'Not previewed'],
    ['/application · /auth', 'Agency sign-up & sign-in', null, 'Not previewed'],
  ],
};

export default function Coverage() {
  const [app, setApp] = useState<'all' | AppKey>('all');
  const [st, setSt] = useState<'all' | St>('all');
  const [q, setQ] = useState('');
  const all = useMemo(() => APPS.flatMap((a) => MAP[a.key].map((r) => ({ app: a, r }))), []);
  const rows = all.filter(({ app: a, r }) => (app === 'all' || a.key === app) && (st === 'all' || r[3] === st) && (!q || (r[0] + r[1]).toLowerCase().includes(q.toLowerCase())));
  const count = (s: St) => all.filter(({ r }) => r[3] === s).length;
  return (
    <HubShell>
      <HubTitle eyebrow="Coverage map" title="Production screens → preview screens"
        sub="Built from the production routes in apps/web, apps/admin, apps/cms and apps/business (read, never changed). Every row says whether the preview redesigns it, folds it into another screen, proposes something new, or has not got to it yet." />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {(['Redesigned', 'Merged', 'New', 'Concept', 'Not previewed'] as St[]).map((s) => (
          <button key={s} onClick={() => setSt(st === s ? 'all' : s)} className={cx('rounded-2xl bg-white p-4 text-left ring-1', st === s ? 'ring-2 ring-ink' : 'ring-black/5')}>
            <p className="font-mono text-2xl font-bold">{count(s)}</p><Badge tone={TONE[s]}>{s}</Badge>
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented size="sm" value={app} onChange={setApp} items={[{ value: 'all', label: 'All' }, ...APPS.map((a) => ({ value: a.key, label: a.name }))]} />
        <div className="w-full sm:ml-auto sm:w-64"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Route or screen…" icon={<Search className="h-4 w-4" />} className="h-9" /></div>
      </div>
      <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-black/5">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint"><th className="px-4 py-3">App</th><th className="px-4 py-3">Production route</th><th className="px-4 py-3">Screen</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Preview</th></tr></thead>
          <tbody>
            {rows.map(({ app: a, r: [prod, area, prev, s, note] }) => (
              <tr key={a.key + prod + area} className="border-b border-line last:border-0 align-top">
                <td className="px-4 py-3"><span className="flex items-center gap-1.5 text-xs font-semibold"><span className="h-2 w-2 rounded-full" style={{ background: a.dot }} />{a.name}</span></td>
                <td className="px-4 py-3 font-mono text-xs text-ink-soft">{prod}</td>
                <td className="px-4 py-3"><b className="font-medium">{area}</b>{note && <span className="block text-xs text-ink-faint">{note}</span>}</td>
                <td className="px-4 py-3"><Badge tone={TONE[s]}>{s}</Badge></td>
                <td className="px-4 py-3">{prev ? <Link to={a.base + (prev === '/' ? '' : prev)} className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-brand-700 hover:underline">{prev}<ArrowUpRight className="h-3 w-3" /></Link> : <span className="text-xs text-ink-faint">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </HubShell>
  );
}
