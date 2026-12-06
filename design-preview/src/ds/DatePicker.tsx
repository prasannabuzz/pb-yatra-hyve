import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { cx } from './ui';

export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromIso = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s: string, n: number) => { const d = fromIso(s); d.setDate(d.getDate() + n); return iso(d); };
export const today = () => iso(new Date());
export const fmtDay = (s: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) => fromIso(s).toLocaleDateString('en-GB', o);

/** Two-month range-aware calendar popover with optional fare hints. */
export function DatePicker({ value, onChange, label, min = today(), rangeEnd, priceHint, className, compact }: {
  value: string; onChange: (v: string) => void; label: string; min?: string; rangeEnd?: string; priceHint?: (d: string) => number | null; className?: string; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => { const d = fromIso(value || min); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  const months = useMemo(() => [0, 1].map((o) => new Date(cursor.getFullYear(), cursor.getMonth() + o, 1)), [cursor]);
  return (
    <div ref={ref} className={cx('relative', className)}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" className={cx('flex w-full items-center gap-2.5 text-left', compact ? 'h-11 rounded-xl border border-line-strong bg-white px-3' : '')}>
        <CalendarDays className="h-4 w-4 shrink-0 text-ink-faint" />
        <span className="min-w-0">
          {!compact && <span className="block text-[11px] font-bold uppercase tracking-wider text-ink-faint">{label}</span>}
          <span className={cx('block truncate font-bold text-ink', compact ? 'text-sm' : 'text-[15px]')}>{value ? fmtDay(value) : 'Add date'}</span>
        </span>
      </button>
      {open && (
        <div role="dialog" aria-label={`Choose ${label.toLowerCase()}`} className="absolute left-0 z-[75] mt-3 w-[min(620px,calc(100vw-2rem))] animate-fade-in rounded-3xl border border-line bg-white p-5 shadow-[var(--shadow-float)]">
          <div className="mb-3 flex items-center justify-between">
            <button type="button" aria-label="Previous month" className="rounded-lg p-1.5 hover:bg-mist" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}><ChevronLeft className="h-5 w-5" /></button>
            <span className="text-xs font-semibold text-ink-faint">Fares shown are lowest demo fares per day</span>
            <button type="button" aria-label="Next month" className="rounded-lg p-1.5 hover:bg-mist" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}><ChevronRight className="h-5 w-5" /></button>
          </div>
          <div className="grid gap-6 sm:grid-cols-2">
            {months.map((m, mi) => (
              <div key={mi} className={mi === 1 ? 'hidden sm:block' : ''}>
                <p className="mb-2 text-center text-sm font-bold">{m.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</p>
                <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-ink-faint">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} className="py-1">{d}</span>)}</div>
                <div className="grid grid-cols-7 gap-y-1">
                  {Array.from({ length: (m.getDay() + 6) % 7 }, (_, i) => <span key={`b${i}`} />)}
                  {Array.from({ length: new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate() }, (_, i) => {
                    const d = iso(new Date(m.getFullYear(), m.getMonth(), i + 1));
                    const dis = d < min;
                    const sel = d === value || d === rangeEnd;
                    const inRange = rangeEnd && value && d > value && d < rangeEnd;
                    const p = !dis && priceHint ? priceHint(d) : null;
                    return (
                      <button key={d} type="button" disabled={dis} onClick={() => { onChange(d); setOpen(false); }}
                        className={cx('flex h-11 flex-col items-center justify-center rounded-xl text-sm tabular transition', dis ? 'text-line-strong' : 'hover:bg-brand-50', sel && 'bg-brand-700 font-bold text-white hover:bg-brand-700', inRange && 'rounded-none bg-brand-50')}>
                        {i + 1}
                        {p !== null && <span className={cx('text-[9px] leading-none', sel ? 'text-white/80' : p < 4500 ? 'font-bold text-leaf-600' : 'text-ink-faint')}>{(p / 1000).toFixed(1)}k</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
