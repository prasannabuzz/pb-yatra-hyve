import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Columns3, LayoutGrid, ListChecks, Monitor, Palette, Smartphone, Tablet } from 'lucide-react';
import { APPS, type AppKey } from '../ds/PreviewBar';
import { Badge, Button, cx } from '../ds/ui';
import { HubShell, HubTitle } from './Shell';

type Info = { who: string; idea: string; screens: number; status: string; concept?: string; journeys: [string, string][] };
const INFO: Record<AppKey, Info> = {
  customer: {
    who: 'Travellers in Nepal and abroad · web and mobile web', idea: 'Warm paper, editorial type and one marigold action per screen. Search first, prices honest, every step reassures.', screens: 24, status: 'Ready for review', concept: 'Rides',
    journeys: [['Search → pay a domestic flight', '/preview/customer/flights?from=KTM&to=PKR'], ['Pick bus seats', '/preview/customer/bus/bus0'], ['Hotel detail', '/preview/customer/hotels/h1'], ['Manage a booking', '/preview/customer/manage'], ['My trips', '/preview/customer/trips']],
  },
  admin: {
    who: 'YatraHyve operations, finance and support staff', idea: 'A dark navigation rail, dense tables and mono numbers. What needs attention comes first; ⌘K reaches any booking.', screens: 18, status: 'Ready for review',
    journeys: [['Operations dashboard', '/preview/admin'], ['Find and retry a booking', '/preview/admin/bookings'], ['Refund board', '/preview/admin/refunds'], ['Supplier health', '/preview/admin/suppliers'], ['Roles & permissions', '/preview/admin/access']],
  },
  cms: {
    who: 'Content, marketing and SEO editors', idea: '“Studio”: a calm writing space with a live preview beside it, and a review workflow that is always visible.', screens: 11, status: 'Ready for review',
    journeys: [['Content home', '/preview/cms'], ['Edit an article', '/preview/cms/edit/a1'], ['Homepage builder', '/preview/cms/homepage'], ['Banner schedule', '/preview/cms/banners'], ['Media library', '/preview/cms/media']],
  },
  business: {
    who: 'Travel agencies, branches, sub-agents and company accounts', idea: 'A deep-teal masthead that always shows the wallet. Book at net, see your margin, and keep the money trail one click away.', screens: 15, status: 'Ready for review',
    journeys: [['Agency overview', '/preview/business'], ['Book at net rate', '/preview/business/book'], ['Wallet & top-up', '/preview/business/wallet'], ['Sub-agents & credit', '/preview/business/sub-agents'], ['Company approvals', '/preview/business/approvals']],
  },
};

/* --------------------------------------------------- miniature of each product's identity */

function Mini({ app }: { app: AppKey }) {
  if (app === 'customer') return (
    <div className="h-full bg-paper p-3">
      <div className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-brand-700" /><span className="h-1.5 w-10 rounded bg-ink/70" /><span className="ml-auto h-1.5 w-6 rounded bg-ink/20" /><span className="h-1.5 w-6 rounded bg-ink/20" /></div>
      <p className="mt-4 font-display text-[15px] leading-tight text-ink">Where to next,<br /><em className="text-marigold-700">namaste?</em></p>
      <div className="mt-3 rounded-lg bg-white p-1.5 shadow-sm ring-1 ring-line"><div className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="h-5 flex-1 rounded bg-mist" />)}<span className="h-5 w-10 rounded bg-marigold-400" /></div></div>
      <div className="mt-3 grid grid-cols-3 gap-1.5">{['bg-brand-200', 'bg-marigold-200', 'bg-sky-200'].map((c) => <span key={c} className={cx('h-10 rounded-md', c)} />)}</div>
    </div>
  );
  if (app === 'admin') return (
    <div className="flex h-full bg-cloud">
      <div className="w-9 space-y-1.5 bg-night p-2">{[0, 1, 2, 3, 4].map((i) => <span key={i} className={cx('block h-1.5 rounded', i === 1 ? 'bg-brand-400' : 'bg-white/20')} />)}</div>
      <div className="flex-1 p-2.5">
        <div className="grid grid-cols-3 gap-1.5">{['NPR 9.8L', '412', '97.2%'].map((v) => <div key={v} className="rounded bg-white p-1.5 ring-1 ring-line"><span className="block h-1 w-6 rounded bg-ink/20" /><span className="mt-1 block font-mono text-[9px] font-bold">{v}</span></div>)}</div>
        <svg viewBox="0 0 100 30" className="mt-2 h-10 w-full rounded bg-white ring-1 ring-line"><path d="M0 24 L12 20 L24 22 L36 14 L48 16 L60 9 L72 12 L84 6 L100 8" fill="none" stroke="#1D7D76" strokeWidth="1.5" /></svg>
        <div className="mt-2 space-y-1">{[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-1.5 rounded bg-white px-1.5 py-1 ring-1 ring-line"><span className="h-1 w-8 rounded bg-ink/30" /><span className="h-1 flex-1 rounded bg-ink/10" /><span className={cx('h-1.5 w-5 rounded-full', i === 0 ? 'bg-rhodo-300' : 'bg-leaf-300')} /></div>)}</div>
      </div>
    </div>
  );
  if (app === 'cms') return (
    <div className="flex h-full bg-white">
      <div className="w-10 space-y-1.5 border-r border-line bg-[#FAFAFB] p-2">{[0, 1, 2, 3, 4].map((i) => <span key={i} className={cx('block h-1.5 rounded', i === 2 ? 'bg-iris-500' : 'bg-ink/15')} />)}</div>
      <div className="flex-1 space-y-1.5 p-2.5"><span className="block h-2 w-3/4 rounded bg-ink/70" /><span className="block h-1 w-full rounded bg-ink/15" /><span className="block h-1 w-5/6 rounded bg-ink/15" /><span className="block h-1 w-2/3 rounded bg-ink/15" /><span className="mt-2 inline-block rounded-full bg-iris-100 px-1.5 py-0.5 text-[8px] font-semibold text-iris-700">In review</span></div>
      <div className="w-[38%] border-l border-line bg-paper p-2"><span className="block h-9 rounded bg-brand-200" /><span className="mt-1.5 block h-1.5 w-3/4 rounded bg-ink/50" /><span className="mt-1 block h-1 w-full rounded bg-ink/15" /></div>
    </div>
  );
  return (
    <div className="h-full bg-cloud">
      <div className="flex items-center gap-1.5 bg-brand-900 px-2.5 py-2"><span className="h-3 w-3 rounded bg-white/80" /><span className="h-1.5 w-12 rounded bg-white/40" /><span className="ml-auto rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[8px] text-white">NPR 4,82,350</span><span className="h-3 w-8 rounded bg-marigold-400" /></div>
      <div className="flex gap-2 border-b border-line bg-white px-2.5 py-1.5">{[0, 1, 2, 3].map((i) => <span key={i} className={cx('h-1 w-7 rounded', i === 0 ? 'bg-brand-700' : 'bg-ink/15')} />)}</div>
      <div className="p-2.5"><div className="rounded-md bg-brand-800 p-2"><span className="block h-1 w-8 rounded bg-white/40" /><span className="mt-1 block font-mono text-[10px] font-bold text-white">NPR 4,82,350</span></div><div className="mt-1.5 grid grid-cols-3 gap-1.5">{[0, 1, 2].map((i) => <span key={i} className="h-6 rounded bg-white ring-1 ring-line" />)}</div></div>
    </div>
  );
}

const TONES: Record<AppKey, string> = { customer: 'from-marigold-100/70', admin: 'from-[#0F1720]/10', cms: 'from-iris-100/70', business: 'from-brand-100/70' };

export default function Hub() {
  return (
    <HubShell>
      <HubTitle eyebrow="Design preview environment" title="Four products, reviewed side by side"
        sub={<>Every screen here runs on demo data inside its own sandbox. Nothing calls the YatraHyve API, a payment gateway, a supplier or a wallet. The production apps in <code className="rounded bg-black/5 px-1 text-[13px]">apps/</code> are untouched.</>}
        actions={<><Link to="/design-preview/compare"><Button size="sm"><Columns3 className="h-4 w-4" />Compare</Button></Link><Link to="/design-preview/coverage"><Button size="sm"><ListChecks className="h-4 w-4" />Coverage map</Button></Link></>} />

      <div className="grid gap-5 md:grid-cols-2">
        {APPS.map((a) => {
          const i = INFO[a.key];
          return (
            <article key={a.key} className={cx('group flex flex-col overflow-hidden rounded-3xl bg-gradient-to-b to-white ring-1 ring-black/5', TONES[a.key])}>
              <div className="flex items-start gap-3 p-5 pb-0 sm:p-6 sm:pb-0">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-white shadow-sm ring-1 ring-black/5"><a.Icon className="h-5 w-5" style={{ color: a.dot }} /></span>
                <div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase tracking-wider text-ink-faint">{a.name}</p><h2 className="text-xl font-bold">{a.full}</h2></div>
                <Badge tone="success" dot>{i.status}</Badge>
              </div>
              <Link to={a.base} className="mx-5 mt-5 block overflow-hidden rounded-xl shadow-lg ring-1 ring-black/10 transition-transform group-hover:-translate-y-0.5 sm:mx-6" aria-label={`Open ${a.full}`}>
                <div className="flex items-center gap-1 bg-[#E9E6E0] px-2 py-1.5">{[0, 1, 2].map((d) => <span key={d} className="h-1.5 w-1.5 rounded-full bg-black/15" />)}<span className="ml-2 h-3 flex-1 rounded bg-white/70 px-1.5 text-[8px] leading-3 text-ink-faint">{a.base}</span></div>
                <div className="h-44"><Mini app={a.key} /></div>
              </Link>
              <div className="flex flex-1 flex-col p-5 sm:p-6">
                <p className="text-sm text-ink-soft">{i.idea}</p>
                <p className="mt-2 text-xs text-ink-faint">For: {i.who}</p>
                <ul className="mt-4 flex flex-wrap gap-1.5">{i.journeys.map(([l, to]) => <li key={l}><Link to={to} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-medium ring-1 ring-black/10 hover:ring-ink/40">{l}<ArrowUpRight className="h-3 w-3 text-ink-faint" /></Link></li>)}</ul>
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
                  <Link to={a.base}><Button variant="dark">Open {a.name}<ArrowRight className="h-4 w-4" /></Button></Link>
                  <span className="flex rounded-lg bg-white p-0.5 ring-1 ring-black/10">{([['tablet', Tablet], ['mobile', Smartphone]] as const).map(([d, I]) => <Link key={d} to={`/design-preview/device?d=${d}&src=${encodeURIComponent(a.base)}`} aria-label={`${a.name} on ${d}`} className="rounded-md p-1.5 text-ink-soft hover:bg-mist"><I className="h-4 w-4" /></Link>)}</span>
                  <span className="ml-auto text-xs text-ink-faint">{i.screens} screens{i.concept && <> · <Badge tone="warning">Concept: {i.concept}</Badge></>}</span>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <section className="mt-12 grid gap-4 md:grid-cols-3">
        {([['/design-preview/compare', Columns3, 'Compare', 'One representative screen from each product, live, at the same size.'], ['/design-preview/device', Monitor, 'Devices', 'Any screen in a desktop, tablet or 375 px phone frame.'], ['/design-preview/system', Palette, 'Design system', 'Shared tokens and components, and how each product bends them.']] as const).map(([to, I, t, d]) => (
          <Link key={to} to={to} className="flex items-start gap-3 rounded-2xl bg-white p-5 ring-1 ring-black/5 hover:ring-ink/20"><I className="mt-0.5 h-5 w-5 text-ink-soft" /><span><b className="block">{t}</b><span className="text-sm text-ink-soft">{d}</span></span></Link>
        ))}
      </section>

      <section className="mt-12 rounded-2xl bg-white p-6 ring-1 ring-black/5">
        <h2 className="flex items-center gap-2 font-bold"><LayoutGrid className="h-4 w-4" />How to review</h2>
        <ol className="mt-3 grid gap-3 text-sm text-ink-soft md:grid-cols-4">
          <li><b className="text-ink">1. Open a product.</b> The dark bar on top stays with you: switch products, change device, or come back here.</li>
          <li><b className="text-ink">2. Walk a journey.</b> Forms validate, filters filter, payments succeed or fail on a demo gateway.</li>
          <li><b className="text-ink">3. Compare.</b> Look for where the products should feel related and where they should not.</li>
          <li><b className="text-ink">4. Check coverage.</b> Each screen is marked as existing, improved, new or concept.</li>
        </ol>
      </section>
    </HubShell>
  );
}
