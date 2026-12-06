import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Monitor, RotateCw, Smartphone, Tablet } from 'lucide-react';
import { APPS } from '../ds/PreviewBar';
import { cx, DemoBadge } from '../ds/ui';

const SIZES = { desktop: [1440, 900], tablet: [834, 1112], mobile: [375, 812] } as const;
type D = keyof typeof SIZES;

/** Any preview route inside a desktop, tablet or phone frame. `?d=mobile&src=/preview/customer` */
export default function Device() {
  const [sp, setSp] = useSearchParams();
  const d = (sp.get('d') as D) in SIZES ? (sp.get('d') as D) : 'mobile';
  const src = sp.get('src')?.startsWith('/preview/') ? sp.get('src')! : '/preview/customer';
  const [land, setLand] = useState(false);
  const [w0, h0] = SIZES[d];
  const [w, h] = land && d !== 'desktop' ? [h0, w0] : [w0, h0];
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [key, setKey] = useState(0);
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const fit = () => { const pad = d === 'desktop' ? 48 : 96; setScale(Math.min(1, (el.clientWidth - pad) / w, (el.clientHeight - pad) / h)); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, [w, h, d]);
  const set = (k: string, v: string) => { sp.set(k, v); setSp(sp, { replace: true }); };
  const app = APPS.find((a) => src.startsWith(a.base)) ?? APPS[0];
  const bezel = d === 'mobile' ? 'rounded-[44px] p-3' : d === 'tablet' ? 'rounded-[32px] p-4' : 'rounded-xl p-0';

  return (
    <div className="flex h-screen flex-col bg-[#15191E] text-white">
      <header className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2 sm:gap-3 sm:px-4">
        <Link to="/design-preview" className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-white/70 hover:bg-white/10 hover:text-white"><ArrowLeft className="h-3.5 w-3.5" />Design review</Link>
        <span className="h-5 w-px bg-white/15" />
        <nav className="flex gap-0.5" aria-label="Application">{APPS.map((a) => <button key={a.key} onClick={() => set('src', a.base)} aria-pressed={a.key === app.key} className={cx('flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold', a.key === app.key ? 'bg-white/12 text-white' : 'text-white/55 hover:text-white')}><span className="h-1.5 w-1.5 rounded-full" style={{ background: a.dot }} />{a.name}</button>)}</nav>
        <div className="flex rounded-lg bg-white/5 p-0.5" aria-label="Device">
          {([['desktop', Monitor], ['tablet', Tablet], ['mobile', Smartphone]] as const).map(([k, I]) => <button key={k} onClick={() => set('d', k)} aria-pressed={d === k} aria-label={k} className={cx('rounded-md px-2.5 py-1.5', d === k ? 'bg-white text-ink' : 'text-white/60 hover:text-white')}><I className="h-4 w-4" /></button>)}
        </div>
        {d !== 'desktop' && <button onClick={() => setLand(!land)} className="rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white" aria-label="Rotate"><RotateCw className="h-4 w-4" /></button>}
        <span className="font-mono text-xs text-white/50">{w}×{h}{scale < 1 && ` · ${Math.round(scale * 100)}%`}</span>
        <span className="ml-auto flex items-center gap-2">
          <code className="hidden max-w-[260px] truncate rounded bg-white/5 px-2 py-1 text-[11px] text-white/60 lg:block">{src}</code>
          <button onClick={() => setKey(key + 1)} className="rounded-lg px-2 py-1.5 text-xs text-white/60 hover:bg-white/10 hover:text-white">Reload</button>
          <Link to={src} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-white/70 hover:bg-white/10 hover:text-white">Full screen<ExternalLink className="h-3.5 w-3.5" /></Link>
          <DemoBadge dark />
        </span>
      </header>
      <div ref={stage} className="relative flex flex-1 items-center justify-center overflow-hidden">
        <div style={{ width: w * scale, height: h * scale }} className="relative">
          <div className={cx('absolute left-0 top-0 origin-top-left bg-[#0A0C0F] shadow-2xl ring-1 ring-white/10', bezel)} style={{ transform: `scale(${scale})`, width: w + (d === 'mobile' ? 24 : d === 'tablet' ? 32 : 0), height: h + (d === 'mobile' ? 24 : d === 'tablet' ? 32 : 0), marginLeft: d === 'desktop' ? 0 : -(d === 'mobile' ? 12 : 16) * scale, marginTop: d === 'desktop' ? 0 : -(d === 'mobile' ? 12 : 16) * scale }}>
            <iframe key={key + src} title={`${app.full} on ${d}`} src={src} style={{ width: w, height: h }} className={cx('block border-0 bg-white', d === 'mobile' ? 'rounded-[32px]' : d === 'tablet' ? 'rounded-[18px]' : 'rounded-xl')} />
          </div>
        </div>
      </div>
    </div>
  );
}
