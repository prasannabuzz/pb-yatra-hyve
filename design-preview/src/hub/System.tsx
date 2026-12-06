import { useState } from 'react';
import { Search } from 'lucide-react';
import { APPS } from '../ds/PreviewBar';
import { Avatar, Badge, Button, Checkbox, cx, Field, Input, LogoMark, Notice, npr, Progress, Segmented, Select, Status, Switch, Tabs, useToast } from '../ds/ui';
import { Sparkline } from '../ds/charts';
import { Scene } from '../ds/art';
import { HubShell, HubTitle } from './Shell';

const RAMPS: [string, string[]][] = [
  ['brand', ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900']],
  ['marigold', ['50', '100', '200', '300', '400', '500', '600', '700', '800']],
  ['iris', ['50', '100', '200', '300', '400', '500', '600', '700']],
  ['leaf', ['50', '100', '200', '300', '400', '500', '600', '700']],
  ['rhodo', ['50', '100', '200', '300', '400', '500', '600', '700']],
  ['sky', ['50', '100', '200', '500', '600', '700']],
];
const NEUTRALS = ['ink', 'ink-soft', 'ink-faint', 'line-strong', 'line', 'mist', 'cloud', 'paper', 'sand', 'sand-strong', 'night', 'night-2', 'night-3', 'night-line'];

const IDENTITY = [
  { app: 'customer', canvas: 'paper', accent: 'marigold-400', type: 'Fraunces display + Jakarta', density: 'Airy · 16 px base · large tap targets', motion: 'Soft rise on cards, shimmer on loading', voice: 'Warm, reassuring, plain Nepali-English' },
  { app: 'admin', canvas: 'night', accent: 'brand-400', type: 'Jakarta + JetBrains Mono for numbers', density: 'Dense · 13 px tables · keyboard first', motion: 'Minimal; drawers slide, nothing bounces', voice: 'Terse, exact, states what happened' },
  { app: 'cms', canvas: 'cloud', accent: 'iris-500', type: 'Jakarta UI, Fraunces in previews', density: 'Calm · wide writing column', motion: 'Live preview updates as you type', voice: 'Editorial, encouraging' },
  { app: 'business', canvas: 'brand-900', accent: 'marigold-400', type: 'Jakarta + mono for money', density: 'Medium · money always visible', motion: 'Restrained; confirmations are explicit', voice: 'Commercial and transparent about margin' },
] as const;

const STATUSES = ['Ticketed', 'Confirmed', 'Paid', 'Published', 'Held', 'Pending', 'In review', 'Scheduled', 'Refund pending', 'Failed', 'Cancelled', 'Down', 'Draft'];

export default function System() {
  const toast = useToast();
  const [tab, setTab] = useState<'a' | 'b' | 'c'>('a');
  const [seg, setSeg] = useState<'d' | 'w' | 'm'>('w');
  const [on, setOn] = useState(true);
  const [chk, setChk] = useState(true);
  return (
    <HubShell>
      <HubTitle eyebrow="Design system" title="One foundation, four characters"
        sub="All four products share tokens and components, copied from packages/ui into this sandbox and extended there. Each product then bends canvas, accent, type and density to its audience." />

      <section>
        <h2 className="mb-4 text-lg font-bold">How each product bends the system</h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {IDENTITY.map((i) => {
            const a = APPS.find((x) => x.key === i.app)!;
            return (
              <div key={i.app} className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/5">
                <div className={cx('flex h-20 items-end justify-between p-4', `bg-${i.canvas}`)} style={{ background: `var(--color-${i.canvas})` }}>
                  <span className={cx('text-sm font-bold', ['night', 'brand-900'].includes(i.canvas) ? 'text-white' : 'text-ink')}>{a.full}</span>
                  <span className="h-6 w-6 rounded-full ring-2 ring-white" style={{ background: `var(--color-${i.accent})` }} />
                </div>
                <dl className="space-y-2.5 p-4 text-sm">{([['Type', i.type], ['Density', i.density], ['Motion', i.motion], ['Voice', i.voice]] as const).map(([k, v]) => <div key={k}><dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{k}</dt><dd>{v}</dd></div>)}</dl>
              </div>
            );
          })}
        </div>
      </section>

      <section className="mt-12">
        <h2 className="mb-4 text-lg font-bold">Colour</h2>
        <div className="space-y-3 rounded-2xl bg-white p-5 ring-1 ring-black/5">
          {RAMPS.map(([name, steps]) => (
            <div key={name} className="flex items-center gap-3"><span className="w-20 text-sm font-semibold">{name}</span><div className="flex flex-1 overflow-hidden rounded-lg">{steps.map((s) => <span key={s} title={`${name}-${s}`} className="h-10 flex-1" style={{ background: `var(--color-${name}-${s})` }} />)}</div></div>
          ))}
          <div className="flex flex-wrap gap-2 pt-3">{NEUTRALS.map((n) => <span key={n} className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs ring-1 ring-line"><span className="h-5 w-5 rounded ring-1 ring-black/10" style={{ background: `var(--color-${n})` }} />{n}</span>)}</div>
          <p className="pt-2 text-xs text-ink-faint">Text on colour meets WCAG AA: body text uses ink or ink-soft; brand-600 and above carry white text; marigold carries ink.</p>
        </div>
      </section>

      <section className="mt-12 grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl bg-white p-6 ring-1 ring-black/5">
          <h2 className="mb-4 text-lg font-bold">Type</h2>
          <p className="font-display text-4xl font-semibold tracking-tight">From the valley to the summit.</p>
          <p className="mt-1 text-xs text-ink-faint">Fraunces · display · customer headlines and CMS previews</p>
          <p className="mt-5 text-xl font-bold">Bookings needing attention</p>
          <p className="mt-1 text-sm text-ink-soft">Plus Jakarta Sans · UI and body, 13–16 px, 600–700 for headings</p>
          <p className="mt-5 font-mono text-2xl font-bold">{npr(482350)}</p>
          <p className="mt-1 text-xs text-ink-faint">JetBrains Mono · money, references, PNRs, numbers in tables</p>
        </div>
        <div className="rounded-2xl bg-white p-6 ring-1 ring-black/5">
          <h2 className="mb-4 text-lg font-bold">Illustration</h2>
          <div className="grid grid-cols-5 gap-2">{(['peaks', 'lake', 'temple', 'jungle', 'stupa', 'hills', 'city', 'desert', 'beach', 'road'] as const).map((m) => <Scene key={m} motif={m} className="aspect-square rounded-lg" />)}</div>
          <p className="mt-3 text-xs text-ink-faint">Original vector scenes stand in for photography, so the preview ships no licensed images.</p>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="mb-4 text-lg font-bold">Components</h2>
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-5 rounded-2xl bg-white p-6 ring-1 ring-black/5">
            <div className="flex flex-wrap gap-2">{(['primary', 'brand', 'dark', 'outline', 'ghost', 'danger', 'iris', 'soft'] as const).map((v) => <Button key={v} variant={v} size="sm" onClick={() => toast({ tone: 'info', title: `${v} button` })}>{v}</Button>)}</div>
            <div className="flex flex-wrap items-center gap-2"><Button size="xs">xs</Button><Button size="sm">sm</Button><Button>md</Button><Button size="lg">lg</Button><Button loading variant="brand">Saving</Button></div>
            <div className="grid gap-3 sm:grid-cols-2"><Field label="Search"><Input placeholder="Ref, PNR, name" icon={<Search className="h-4 w-4" />} /></Field><Field label="Product"><Select><option>Flights</option></Select></Field><Field label="With error" error="Enter a 10-digit mobile number"><Input defaultValue="98123" /></Field><Field label="Hint" hint="Shown on the ticket" optional><Input /></Field></div>
            <div className="flex flex-wrap items-center gap-5"><Switch checked={on} onChange={setOn} label="Switch" /><Checkbox checked={chk} onChange={setChk} label="Checkbox" /><Segmented size="sm" value={seg} onChange={setSeg} items={[{ value: 'd', label: 'Day' }, { value: 'w', label: 'Week' }, { value: 'm', label: 'Month' }]} /></div>
            <Tabs value={tab} onChange={setTab} items={[{ value: 'a', label: 'Overview' }, { value: 'b', label: 'Payments', count: 3 }, { value: 'c', label: 'Audit' }]} />
          </div>
          <div className="space-y-5 rounded-2xl bg-white p-6 ring-1 ring-black/5">
            <div><p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">Status vocabulary</p><div className="flex flex-wrap gap-1.5">{STATUSES.map((s) => <Status key={s}>{s}</Status>)}</div><p className="mt-2 text-xs text-ink-faint">One mapping from a status word to a tone, shared by every product.</p></div>
            <div className="space-y-2"><Notice tone="info">Your fare is held for 20 minutes.</Notice><Notice tone="warning" title="Fonepay is down">Customers are offered eSewa and Khalti.</Notice><Notice tone="success">Refund credited to wallet.</Notice><Notice tone="danger">Payment failed. Nothing was charged.</Notice></div>
            <div className="flex items-center gap-4"><Avatar name="Sunita Karki" /><Avatar name="Ramesh Gurung" size={40} /><div className="flex-1"><Progress value={64} /></div><Sparkline data={[4, 6, 5, 8, 7, 9, 12]} className="h-8 w-24" /></div>
            <div className="flex flex-wrap items-center gap-3"><LogoMark /><LogoMark tone="night" /><LogoMark tone="iris" /><span className="rounded-lg bg-brand-900 p-1"><LogoMark tone="light" /></span><Badge tone="brand">brand</Badge><Badge tone="iris">iris</Badge><Badge tone="dark">dark</Badge></div>
          </div>
        </div>
      </section>

      <section className="mt-12 rounded-2xl bg-ink p-6 text-white">
        <h2 className="text-lg font-bold">Rules every product follows</h2>
        <ul className="mt-3 grid gap-3 text-sm text-white/80 md:grid-cols-2">
          <li>Money is always in NPR with Indian grouping (4,82,350), in mono, and never rounded on a payment screen.</li>
          <li>Anything that moves money, cancels or publishes asks first and names the amount or the audience.</li>
          <li>Status words come from one vocabulary; colour is never the only signal.</li>
          <li>Touch targets are at least 40 px on mobile; focus is always visible.</li>
          <li>Loading uses skeletons shaped like the content; empty states say what to do next.</li>
          <li>Reduced-motion users get no transitions.</li>
        </ul>
      </section>
    </HubShell>
  );
}
