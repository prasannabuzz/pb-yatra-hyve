import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { APPS, type AppKey } from '../ds/PreviewBar';
import { Segmented } from '../ds/ui';
import { BOOKINGS } from '../data/admin';
import { ScaledFrame } from './Frame';
import { HubShell, HubTitle } from './Shell';

type Scene = 'home' | 'list' | 'detail' | 'money';
const SCENES: { value: Scene; label: string; note: string }[] = [
  { value: 'home', label: 'Landing', note: 'The first screen each audience sees.' },
  { value: 'list', label: 'Lists & search', note: 'How each product handles many rows or results.' },
  { value: 'detail', label: 'Detail & editing', note: 'Single record, form or editor.' },
  { value: 'money', label: 'Money', note: 'Payment, refunds, wallet: where trust matters most.' },
];
const ROUTES: Record<Scene, Record<AppKey, [string, string]>> = {
  home: { customer: ['/preview/customer', 'Home & search'], admin: ['/preview/admin', 'Operations dashboard'], cms: ['/preview/cms', 'Content home'], business: ['/preview/business', 'Agency overview'] },
  list: { customer: ['/preview/customer/flights?from=KTM&to=PKR', 'Flight results'], admin: ['/preview/admin/bookings', 'Bookings'], cms: ['/preview/cms/content/article', 'Articles'], business: ['/preview/business/bookings', 'Agency bookings'] },
  detail: { customer: ['/preview/customer/hotels/h1', 'Hotel detail'], admin: [`/preview/admin/bookings?open=${BOOKINGS[0].ref}`, 'Booking drawer'], cms: ['/preview/cms/edit/a1', 'Article editor'], business: ['/preview/business/book?p=Flight', 'New booking'] },
  money: { customer: ['/preview/customer/trips', 'My trips'], admin: ['/preview/admin/refunds', 'Refund board'], cms: ['/preview/cms/banners', 'Offer banners'], business: ['/preview/business/wallet', 'Wallet ledger'] },
};

export default function Compare() {
  const [scene, setScene] = useState<Scene>('home');
  const [cols, setCols] = useState<'2' | '4'>('2');
  const s = SCENES.find((x) => x.value === scene)!;
  return (
    <HubShell wide>
      <HubTitle eyebrow="Compare" title="Same moment, four products" sub={s.note}
        actions={<Segmented size="sm" value={cols} onChange={setCols} items={[{ value: '2', label: '2 across' }, { value: '4', label: '4 across' }]} />} />
      <Segmented className="mb-6" value={scene} onChange={setScene} items={SCENES.map(({ value, label }) => ({ value, label }))} />
      <div className={cols === '4' ? 'grid gap-4 md:grid-cols-2 2xl:grid-cols-4' : 'grid gap-6 lg:grid-cols-2'}>
        {APPS.map((a) => {
          const [src, label] = ROUTES[scene][a.key];
          return (
            <figure key={a.key} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
              <figcaption className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-sm"><span className="h-2 w-2 rounded-full" style={{ background: a.dot }} /><b>{a.name}</b><span className="text-ink-faint">· {label}</span><Link to={src} className="ml-auto flex items-center gap-1 text-xs font-semibold text-ink-soft hover:text-ink">Open<ArrowUpRight className="h-3.5 w-3.5" /></Link></figcaption>
              <ScaledFrame src={src} width={1366} height={860} title={`${a.full}: ${label}`} />
            </figure>
          );
        })}
      </div>
      <p className="mt-6 text-sm text-ink-faint">Frames are live and interactive. Each renders at 1366 px wide and is scaled to fit.</p>
    </HubShell>
  );
}
