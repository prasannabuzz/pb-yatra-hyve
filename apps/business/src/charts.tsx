/**
 * The Business portal's bar chart: a copy of the Operations console's (apps/admin/src/components/charts.tsx),
 * same rules: one y-axis, recessive grid, a tooltip on hover. Pair it with a table: the chart is a picture.
 */
import { useRef, useState, type ReactNode } from 'react';

/** Categorical order — validated for CVD separation and 3:1 contrast on white. Assign in order, never cycle. */
export const SERIES = ['#00A08F', '#C97D0B', '#4C6EDB', '#C2417E'] as const;

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

function Tooltip({ x, y, children, width }: { x: number; y: number; children: ReactNode; width: number }) {
  const left = Math.min(Math.max(x, 70), width - 70);
  return (
    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-ink px-2.5 py-1.5 text-[11px] text-white shadow-lg" style={{ left, top: y - 8 }}>
      {children}
    </div>
  );
}

export interface Point {
  label: string;
  value: number;
}

export function BarChart({ data, height = 200, format = (n) => n.toLocaleString(), tipFormat, color = SERIES[0], ariaLabel, highlightLast = false }: { data: Point[]; height?: number; format?: (n: number) => string; /** The tooltip's value, when the axis is abbreviated. */ tipFormat?: (n: number) => string; color?: string; ariaLabel: string; highlightLast?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = height;
  const pad = { l: 48, r: 8, t: 10, b: 24 };
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const bw = (W - pad.l - pad.r) / data.length;
  const gap = Math.max(2, bw * 0.28);
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const every = Math.ceil(data.length / 8);
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={ariaLabel}>
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t * max)} y2={y(t * max)} stroke="#E2E7ED" />
            <text x={pad.l - 6} y={y(t * max) + 4} textAnchor="end" className="fill-ink-faint text-[10px]">
              {format(t * max)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const bx = pad.l + i * bw + gap / 2;
          const h = Math.max(0, y(0) - y(d.value));
          const r = Math.min(4, (bw - gap) / 2, h);
          const top = y(d.value);
          const w = bw - gap;
          const p = h > 0 ? `M${bx},${y(0)} V${top + r} Q${bx},${top} ${bx + r},${top} H${bx + w - r} Q${bx + w},${top} ${bx + w},${top + r} V${y(0)} Z` : '';
          return (
            <g key={d.label} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + i * bw} y={pad.t} width={bw} height={H - pad.t - pad.b} fill="transparent" />
              {p && <path d={p} fill={color} opacity={hover === null ? (highlightLast && i !== data.length - 1 ? 0.55 : 1) : hover === i ? 1 : 0.4} />}
              {(i % every === 0 || i === data.length - 1) && (
                <text x={bx + w / 2} y={H - 7} textAnchor="middle" className="fill-ink-faint text-[10px]">
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover !== null && ref.current && (
        <Tooltip x={((pad.l + hover * bw + bw / 2) / W) * ref.current.clientWidth} y={(y(data[hover].value) / H) * ref.current.clientHeight} width={ref.current.clientWidth}>
          <span className="block text-white/70">{data[hover].label}</span>
          <b className="tabular-nums">{(tipFormat ?? format)(data[hover].value)}</b>
        </Tooltip>
      )}
    </div>
  );
}
