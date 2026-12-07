/**
 * Small dependency-free SVG charts for the previews. Palette ordered for colour-vision separation
 * (teal, marigold, sky, iris, rhodo, slate) and every chart has a text alternative.
 */
import { useId, useState, type ReactNode } from 'react';
import { cx } from './ui';

export const SERIES = ['#138A85', '#E99A16', '#2F8FC4', '#5A52D5', '#D23B48', '#6B7784'];

export function Sparkline({ data, color = '#138A85', className = 'h-8 w-24', fill = true }: { data: number[]; color?: string; className?: string; fill?: boolean }) {
  const id = `sp-${useId().replace(/:/g, '')}`;
  const max = Math.max(...data), min = Math.min(...data);
  const pts = data.map((v, i) => [(i / (data.length - 1)) * 100, 28 - ((v - min) / (max - min || 1)) * 24 - 2] as const);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={className} aria-hidden>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.25" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      {fill && <path d={`${d} L100 30 L0 30Z`} fill={`url(#${id})`} />}
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/** Area/line chart with hover read-out and up to 3 series. */
export function AreaChart({ labels, series, height = 220, dark = false, format = (n: number) => n.toLocaleString('en-IN'), label }: {
  labels: string[]; series: { name: string; data: number[]; color?: string; dashed?: boolean }[]; height?: number; dark?: boolean; format?: (n: number) => string; label: string;
}) {
  const id = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, P = { l: 8, r: 8, t: 12, b: 26 };
  const all = series.flatMap((s) => s.data);
  const max = Math.max(...all) * 1.12 || 1;
  const x = (i: number) => P.l + (i / (labels.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const grid = dark ? '#24313D' : '#EDF0F3';
  const tick = dark ? 'rgba(255,255,255,0.45)' : '#6B7784';
  const every = Math.ceil(labels.length / 7);
  return (
    <figure className="relative" aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }} preserveAspectRatio="none" onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const i = Math.round(((e.clientX - r.left) / r.width) * (labels.length - 1)); setHover(Math.max(0, Math.min(labels.length - 1, i))); }}>
        <defs>
          {series.map((s, si) => (
            <linearGradient key={si} id={`a-${id}-${si}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={s.color ?? SERIES[si]} stopOpacity={si === 0 ? 0.22 : 0.08} /><stop offset="1" stopColor={s.color ?? SERIES[si]} stopOpacity="0" /></linearGradient>
          ))}
        </defs>
        {[0.25, 0.5, 0.75, 1].map((g) => <line key={g} x1={P.l} x2={W - P.r} y1={y(max * g)} y2={y(max * g)} stroke={grid} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />)}
        {series.map((s, si) => {
          const d = s.data.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
          return (
            <g key={s.name}>
              {!s.dashed && <path d={`${d} L${x(s.data.length - 1)} ${H - P.b} L${x(0)} ${H - P.b}Z`} fill={`url(#a-${id}-${si})`} />}
              <path d={d} fill="none" stroke={s.color ?? SERIES[si]} strokeWidth={si === 0 ? 2.2 : 1.6} strokeDasharray={s.dashed ? '5 5' : undefined} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            </g>
          );
        })}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={H - 6} fontSize="10.5" fill={tick} textAnchor={i === 0 ? 'start' : 'middle'} style={{ fontFamily: 'var(--font-sans)' }}>{l}</text>)}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke={dark ? '#3a4b5a' : '#CBD3DC'} vectorEffect="non-scaling-stroke" />
            {series.map((s, si) => <circle key={si} cx={x(hover)} cy={y(s.data[hover])} r="4" fill={dark ? '#121B24' : '#fff'} stroke={s.color ?? SERIES[si]} strokeWidth="2" vectorEffect="non-scaling-stroke" />)}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className={cx('pointer-events-none absolute top-1 rounded-xl px-3 py-2 text-xs shadow-lg ring-1', dark ? 'bg-night-3 text-white ring-night-line' : 'bg-white text-ink ring-line')} style={{ left: `clamp(0px, calc(${(x(hover) / W) * 100}% - 70px), calc(100% - 150px))` }}>
          <p className="font-bold">{labels[hover]}</p>
          {series.map((s, si) => <p key={si} className="mt-0.5 flex items-center gap-1.5 tabular"><span className="h-2 w-2 rounded-full" style={{ background: s.color ?? SERIES[si] }} />{s.name}: <b>{format(s.data[hover])}</b></p>)}
        </div>
      )}
      <figcaption className="sr-only">{label}</figcaption>
    </figure>
  );
}

export function BarChart({ data, height = 200, dark = false, color = '#138A85', format = (n: number) => n.toLocaleString('en-IN'), label, horizontal = false }: {
  data: { label: string; value: number; color?: string }[]; height?: number; dark?: boolean; color?: string; format?: (n: number) => string; label: string; horizontal?: boolean;
}) {
  const max = Math.max(...data.map((d) => d.value)) || 1;
  if (horizontal) {
    return (
      <ul className="space-y-2.5" aria-label={label}>
        {data.map((d) => (
          <li key={d.label}>
            <div className={cx('mb-1 flex justify-between text-[13px]', dark ? 'text-white/80' : 'text-ink')}><span className="truncate font-medium">{d.label}</span><span className="tabular font-semibold">{format(d.value)}</span></div>
            <div className={cx('h-2 overflow-hidden rounded-full', dark ? 'bg-night-3' : 'bg-mist')}><div className="h-full rounded-full" style={{ width: `${(d.value / max) * 100}%`, background: d.color ?? color }} /></div>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="flex items-end gap-1.5" style={{ height }} role="img" aria-label={label}>
      {data.map((d) => (
        <div key={d.label} className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5">
          <span className={cx('text-[10px] font-semibold tabular opacity-0 transition-opacity group-hover:opacity-100', dark ? 'text-white/70' : 'text-ink-soft')}>{format(d.value)}</span>
          <div className="w-full max-w-9 rounded-t-md transition-all group-hover:opacity-80" style={{ height: `${(d.value / max) * 82}%`, background: d.color ?? color }} />
          <span className={cx('text-[10.5px]', dark ? 'text-white/45' : 'text-ink-faint')}>{d.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Donut({ data, size = 140, thickness = 18, center, dark = false, label }: { data: { label: string; value: number; color?: string }[]; size?: number; thickness?: number; center?: ReactNode; dark?: boolean; label: string }) {
  const total = data.reduce((a, d) => a + d.value, 0) || 1;
  const r = (size - thickness) / 2, c = 2 * Math.PI * r;
  let off = 0;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox={`0 0 ${size} ${size}`} className="-rotate-90" role="img" aria-label={label}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={dark ? '#1B2631' : '#F3F5F7'} strokeWidth={thickness} />
          {data.map((d, i) => {
            const len = (d.value / total) * c;
            const el = <circle key={d.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={d.color ?? SERIES[i]} strokeWidth={thickness} strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-off} />;
            off += len;
            return el;
          })}
        </svg>
        {center && <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{center}</div>}
      </div>
      <ul className="min-w-32 flex-1 space-y-1.5 text-[13px]">
        {data.map((d, i) => (
          <li key={d.label} className={cx('flex items-center gap-2', dark ? 'text-white/75' : 'text-ink-soft')}>
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: d.color ?? SERIES[i] }} />
            <span className="flex-1 truncate">{d.label}</span>
            <span className={cx('tabular font-semibold', dark ? 'text-white' : 'text-ink')}>{Math.round((d.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Funnel with step-to-step conversion. */
export function Funnel({ steps, dark = false }: { steps: { label: string; value: number }[]; dark?: boolean }) {
  const top = steps[0]?.value || 1;
  return (
    <ol className="space-y-2">
      {steps.map((s, i) => (
        <li key={s.label} className="grid grid-cols-[120px_1fr_64px] items-center gap-3 text-[13px]">
          <span className={cx('truncate font-medium', dark ? 'text-white/75' : 'text-ink-soft')}>{s.label}</span>
          <div className={cx('h-7 overflow-hidden rounded-lg', dark ? 'bg-night-3' : 'bg-mist')}>
            <div className="flex h-full items-center rounded-lg px-2 text-[11px] font-bold text-white tabular" style={{ width: `${Math.max(8, (s.value / top) * 100)}%`, background: SERIES[0], opacity: 1 - i * 0.12 }}>{s.value.toLocaleString('en-IN')}</div>
          </div>
          <span className={cx('text-right tabular text-xs', dark ? 'text-white/50' : 'text-ink-faint')}>{i === 0 ? '100%' : `${((s.value / steps[i - 1].value) * 100).toFixed(0)}%`}</span>
        </li>
      ))}
    </ol>
  );
}
