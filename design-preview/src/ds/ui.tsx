/**
 * Preview design system — primitives shared by the four preview products.
 * Preview-only: production apps keep their own components (apps/*) and packages/ui.
 */
import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, FlaskConical, Inbox, Info, Loader2, X, XCircle } from 'lucide-react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ================================================================ brand */

export function LogoMark({ className = 'h-8 w-8', tone = 'brand' }: { className?: string; tone?: 'brand' | 'light' | 'night' | 'iris' }) {
  const id = `lm-${useId().replace(/:/g, '')}`;
  const stops = { brand: ['#138A85', '#084645'], light: ['#ffffff', '#EAF6F5'], night: ['#1B2631', '#0B1117'], iris: ['#6E67E0', '#3A3396'] }[tone];
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={stops[0]} />
          <stop offset="1" stopColor={stops[1]} />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill={`url(#${id})`} />
      <circle cx="44" cy="20" r="6" fill="#F4B43C" />
      <path d="M6 50 L22 28 L30 38 L38 26 L58 50 Z" fill={tone === 'light' ? '#0B5D5B' : '#ffffff'} opacity={0.95} />
      <path d="M8 22c9-7 20-9 30-6" stroke="#F4B43C" strokeWidth="3.2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark({ light = false, product, tone = 'brand', size = 'md' }: { light?: boolean; product?: string; tone?: 'brand' | 'light' | 'night' | 'iris'; size?: 'sm' | 'md' }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark tone={tone} className={size === 'sm' ? 'h-7 w-7' : 'h-8 w-8'} />
      <span className="flex flex-col leading-none">
        <span className={cx('font-extrabold tracking-tight', size === 'sm' ? 'text-[17px]' : 'text-[20px]', light ? 'text-white' : 'text-ink')}>
          Yatra<span className={light ? 'text-marigold-300' : 'text-brand-700'}>Hyve</span>
        </span>
        {product && <span className={cx('mt-1 text-[10px] font-bold uppercase tracking-[0.16em]', light ? 'text-white/55' : 'text-ink-faint')}>{product}</span>}
      </span>
    </span>
  );
}

export function DemoBadge({ className, dark = false, children = 'Demo data' }: { className?: string; dark?: boolean; children?: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider', dark ? 'bg-marigold-400/15 text-marigold-300 ring-1 ring-marigold-400/30' : 'bg-marigold-100 text-marigold-700 ring-1 ring-marigold-300/60', className)}>
      <FlaskConical className="h-3 w-3" aria-hidden /> {children}
    </span>
  );
}

/* ================================================================ buttons */

type Variant = 'primary' | 'brand' | 'dark' | 'outline' | 'ghost' | 'danger' | 'iris' | 'soft';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-marigold-400 text-ink hover:bg-marigold-300 shadow-[0_1px_0_rgba(0,0,0,0.08)]',
  brand: 'bg-brand-700 text-white hover:bg-brand-800',
  dark: 'bg-ink text-white hover:bg-ink/90',
  outline: 'bg-white text-ink ring-1 ring-inset ring-line-strong hover:bg-mist',
  ghost: 'text-ink-soft hover:bg-mist hover:text-ink',
  danger: 'bg-rhodo-600 text-white hover:bg-rhodo-700',
  iris: 'bg-iris-600 text-white hover:bg-iris-700',
  soft: 'bg-brand-50 text-brand-800 hover:bg-brand-100',
};
const SIZES = { xs: 'h-7 px-2.5 text-xs gap-1 rounded-lg', sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-lg', md: 'h-10 px-4 text-sm gap-2 rounded-xl', lg: 'h-12 px-6 text-[15px] gap-2 rounded-xl' };

export function Button({ variant = 'outline', size = 'md', loading, icon, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZES; loading?: boolean; icon?: ReactNode }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || loading} className={cx('inline-flex shrink-0 items-center justify-center whitespace-nowrap font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50', VARIANTS[variant], SIZES[size], className)}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={cx('inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-mist hover:text-ink', className)}>
      {children}
    </button>
  );
}

/* ================================================================ badges & status */

export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'iris' | 'dark';
const TONES: Record<Tone, string> = {
  neutral: 'bg-mist text-ink-soft ring-line',
  brand: 'bg-brand-50 text-brand-800 ring-brand-200',
  success: 'bg-leaf-50 text-leaf-700 ring-leaf-100',
  warning: 'bg-marigold-50 text-marigold-700 ring-marigold-200',
  danger: 'bg-rhodo-50 text-rhodo-700 ring-rhodo-100',
  info: 'bg-sky-50 text-sky-700 ring-sky-100',
  iris: 'bg-iris-50 text-iris-700 ring-iris-100',
  dark: 'bg-night-3 text-white/80 ring-night-line',
};
const DOTS: Record<Tone, string> = { neutral: 'bg-ink-faint', brand: 'bg-brand-500', success: 'bg-leaf-500', warning: 'bg-marigold-500', danger: 'bg-rhodo-500', info: 'bg-sky-500', iris: 'bg-iris-500', dark: 'bg-white/60' };

export function Badge({ tone = 'neutral', dot, children, className }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset', TONES[tone], className)}>
      {dot && <span className={cx('h-1.5 w-1.5 rounded-full', DOTS[tone])} />}
      {children}
    </span>
  );
}

/** One status vocabulary for every product: same word, same colour. */
export function statusTone(s: string): Tone {
  const k = s.toLowerCase();
  if (/(ticketed|issued|confirmed|paid|published|active|approved|verified|completed|healthy|live|settled|resolved|credited|delivered|operational|on time)/.test(k)) return 'success';
  if (/(failed|rejected|cancelled|declined|suspended|down|error|overdue|expired|blocked|disputed)/.test(k)) return 'danger';
  if (/(pending|held|review|awaiting|processing|degraded|draft|due|requested|in progress|open|delayed|partial)/.test(k)) return k.includes('draft') ? 'neutral' : 'warning';
  if (/(scheduled|refund|queued|new|invited)/.test(k)) return 'info';
  return 'neutral';
}
export function Status({ children }: { children: string }) {
  return <Badge tone={statusTone(children)} dot>{children}</Badge>;
}

/* ================================================================ form controls */

export function Field({ label, hint, error, children, className, optional }: { label: string; hint?: string; error?: string; children: ReactNode; className?: string; optional?: boolean }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 flex items-baseline justify-between text-[13px] font-semibold text-ink">
        {label}
        {optional && <span className="text-[11px] font-medium text-ink-faint">Optional</span>}
      </span>
      {children}
      {error ? <span className="mt-1 flex items-center gap-1 text-xs font-medium text-rhodo-600"><XCircle className="h-3.5 w-3.5" />{error}</span> : hint ? <span className="mt-1 block text-xs text-ink-faint">{hint}</span> : null}
    </label>
  );
}

const control = 'w-full rounded-xl border border-line-strong bg-white px-3.5 text-sm text-ink placeholder:text-ink-faint transition focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:bg-mist';
export function Input({ className, icon, ...rest }: InputHTMLAttributes<HTMLInputElement> & { icon?: ReactNode }) {
  if (!icon) return <input {...rest} className={cx(control, 'h-11', className)} />;
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint">{icon}</span>
      <input {...rest} className={cx(control, 'h-11 pl-9', className)} />
    </span>
  );
}
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative block">
      <select {...rest} className={cx(control, 'h-11 appearance-none pr-9', className)}>{children}</select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
    </span>
  );
}
export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cx(control, 'min-h-24 py-2.5', className)} />;
}
export function Switch({ checked, onChange, label, tone = 'brand' }: { checked: boolean; onChange: (v: boolean) => void; label: string; tone?: 'brand' | 'iris' }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className={cx('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors', checked ? (tone === 'iris' ? 'bg-iris-600' : 'bg-brand-600') : 'bg-line-strong')}>
      <span className={cx('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-5.5' : 'translate-x-0.5')} />
    </button>
  );
}
export function Checkbox({ checked, onChange, label, className }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; className?: string }) {
  return (
    <label className={cx('inline-flex cursor-pointer items-center gap-2 text-sm text-ink', className)}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 rounded border-line-strong accent-brand-600" />
      {label}
    </label>
  );
}

/* ================================================================ tabs / segmented */

export function Tabs<T extends string>({ value, onChange, items, className, tone = 'brand' }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number }[]; className?: string; tone?: 'brand' | 'iris' | 'night' }) {
  return (
    <div role="tablist" className={cx('flex gap-1 overflow-x-auto border-b scrollbar-none', tone === 'night' ? 'border-night-line' : 'border-line', className)}>
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button key={it.value} role="tab" aria-selected={on} type="button" onClick={() => onChange(it.value)}
            className={cx('-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors',
              on ? (tone === 'iris' ? 'border-iris-600 text-iris-700' : tone === 'night' ? 'border-brand-400 text-white' : 'border-brand-600 text-brand-800') : (tone === 'night' ? 'border-transparent text-white/50 hover:text-white/80' : 'border-transparent text-ink-faint hover:text-ink'))}>
            {it.label}
            {it.count !== undefined && <span className={cx('rounded-full px-1.5 text-[11px] font-bold', on ? 'bg-current/10' : 'bg-mist text-ink-faint')}><span className={on ? '' : ''}>{it.count}</span></span>}
          </button>
        );
      })}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, items, size = 'md', className }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[]; size?: 'sm' | 'md'; className?: string }) {
  return (
    <div role="radiogroup" className={cx('inline-flex rounded-xl bg-mist p-1', className)}>
      {items.map((it) => (
        <button key={it.value} type="button" role="radio" aria-checked={value === it.value} onClick={() => onChange(it.value)}
          className={cx('rounded-lg font-semibold transition', size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm', value === it.value ? 'bg-white text-ink shadow-sm' : 'text-ink-faint hover:text-ink')}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

/* ================================================================ overlays */

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', h); document.body.style.overflow = prev; };
  }, [open, onClose]);
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: string; description?: ReactNode; children?: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  useEscape(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button className="absolute inset-0 animate-fade-in bg-ink/45 backdrop-blur-[2px]" onClick={onClose} aria-label="Close dialog" tabIndex={-1} />
      <div className={cx('relative max-h-[92vh] w-full animate-slide-up overflow-y-auto rounded-t-3xl bg-white shadow-[var(--shadow-float)] sm:rounded-3xl', size === 'sm' ? 'sm:max-w-md' : size === 'lg' ? 'sm:max-w-3xl' : 'sm:max-w-xl')}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink">{title}</h2>
            {description && <p className="mt-1 text-sm text-ink-soft">{description}</p>}
          </div>
          <IconButton label="Close" onClick={onClose}><X className="h-5 w-5" /></IconButton>
        </div>
        {children && <div className="px-6 py-5">{children}</div>}
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-cloud px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer, width = 'max-w-xl', dark = false }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; width?: string; dark?: boolean }) {
  useEscape(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true">
      <button className="absolute inset-0 animate-fade-in bg-ink/40" onClick={onClose} aria-label="Close panel" tabIndex={-1} />
      <aside className={cx('absolute inset-y-0 right-0 flex w-full animate-slide-left flex-col shadow-2xl', width, dark ? 'bg-night-2 text-white' : 'bg-white')}>
        <header className={cx('flex items-start justify-between gap-4 border-b px-6 py-5', dark ? 'border-night-line' : 'border-line')}>
          <div className="min-w-0">
            <div className="text-lg font-bold">{title}</div>
            {subtitle && <div className={cx('mt-0.5 text-sm', dark ? 'text-white/60' : 'text-ink-soft')}>{subtitle}</div>}
          </div>
          <IconButton label="Close" onClick={onClose} className={dark ? 'text-white/70 hover:bg-white/10 hover:text-white' : ''}><X className="h-5 w-5" /></IconButton>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <footer className={cx('flex flex-wrap justify-end gap-2 border-t px-6 py-4', dark ? 'border-night-line' : 'border-line bg-cloud')}>{footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}

/** Click-outside popover menu. */
export function Menu({ trigger, children, align = 'right', className }: { trigger: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {trigger(open, () => setOpen((o) => !o))}
      {open && (
        <div role="menu" className={cx('absolute z-[70] mt-2 min-w-56 animate-fade-in rounded-2xl border border-line bg-white p-1.5 text-ink shadow-[var(--shadow-float)]', align === 'right' ? 'right-0' : 'left-0', className)}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
export function MenuItem({ icon, children, onClick, danger, hint }: { icon?: ReactNode; children: ReactNode; onClick?: () => void; danger?: boolean; hint?: string }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={cx('flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors', danger ? 'text-rhodo-600 hover:bg-rhodo-50' : 'hover:bg-mist')}>
      {icon && <span className="text-ink-faint">{icon}</span>}
      <span className="flex-1">{children}</span>
      {hint && <span className="text-[11px] text-ink-faint">{hint}</span>}
    </button>
  );
}

/* ================================================================ toast */

type ToastT = { id: number; tone: 'success' | 'info' | 'danger'; title: string; body?: string };
const ToastCtx = createContext<(t: Omit<ToastT, 'id'>) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastT[]>([]);
  const push = useCallback((t: Omit<ToastT, 'id'>) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { ...t, id }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[90] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="pointer-events-auto flex animate-slide-up gap-3 rounded-2xl border border-line bg-white p-4 shadow-[var(--shadow-float)]">
            {t.tone === 'success' ? <CheckCircle2 className="h-5 w-5 shrink-0 text-leaf-600" /> : t.tone === 'danger' ? <AlertTriangle className="h-5 w-5 shrink-0 text-rhodo-600" /> : <Info className="h-5 w-5 shrink-0 text-sky-600" />}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-ink">{t.title}</p>
              {t.body && <p className="mt-0.5 text-[13px] text-ink-soft">{t.body}</p>}
              <DemoBadge className="mt-2">Nothing was sent</DemoBadge>
            </div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ================================================================ data display */

export function Card({ children, className, pad = true }: { children: ReactNode; className?: string; pad?: boolean }) {
  return <div className={cx('rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]', pad && 'p-5', className)}>{children}</div>;
}

export function SectionHead({ title, sub, action, className }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-wrap items-end justify-between gap-3', className)}>
      <div>
        <h3 className="text-[15px] font-bold text-ink">{title}</h3>
        {sub && <p className="mt-0.5 text-[13px] text-ink-faint">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function Avatar({ name, size = 32, className }: { name: string; size?: number; className?: string }) {
  const initials = name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const hues = ['#0B5D5B', '#C97D0B', '#2577A5', '#4A42BE', '#B8202E', '#1A7A4A', '#46525F'];
  const bg = hues[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length];
  return <span className={cx('inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white', className)} style={{ width: size, height: size, background: bg, fontSize: size * 0.38 }} aria-hidden>{initials}</span>;
}

export function EmptyState({ icon, title, body, action, className }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center px-6 py-12 text-center', className)}>
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-mist text-ink-faint">{icon ?? <Inbox className="h-6 w-6" />}</span>
      <p className="mt-4 font-bold text-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-ink-soft">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Notice({ tone = 'info', title, children, className, action }: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: string; children?: ReactNode; className?: string; action?: ReactNode }) {
  const map = { info: ['bg-sky-50 ring-sky-100 text-sky-700', Info], warning: ['bg-marigold-50 ring-marigold-200 text-marigold-700', AlertTriangle], danger: ['bg-rhodo-50 ring-rhodo-100 text-rhodo-700', XCircle], success: ['bg-leaf-50 ring-leaf-100 text-leaf-700', CheckCircle2] } as const;
  const [cls, Icon] = map[tone];
  return (
    <div className={cx('flex gap-3 rounded-2xl p-4 ring-1 ring-inset', cls, className)} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1 text-sm">
        {title && <p className="font-bold">{title}</p>}
        {children && <div className="text-ink-soft">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span className={cx('skeleton block rounded-lg', className)} aria-hidden />;
}

export function Progress({ value, tone = 'brand', className }: { value: number; tone?: 'brand' | 'marigold' | 'rhodo' | 'iris' | 'leaf'; className?: string }) {
  const c = { brand: 'bg-brand-500', marigold: 'bg-marigold-500', rhodo: 'bg-rhodo-500', iris: 'bg-iris-500', leaf: 'bg-leaf-500' }[tone];
  return (
    <div className={cx('h-1.5 overflow-hidden rounded-full bg-mist', className)} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full', c)} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

/* ================================================================ table */

export type Column<T> = { key: string; header: ReactNode; cell: (r: T) => ReactNode; sort?: (r: T) => string | number; align?: 'left' | 'right' | 'center'; className?: string; hideOn?: 'sm' | 'md' | 'lg' };

export function DataTable<T>({ rows, columns, rowKey, onRowClick, pageSize = 10, dense = false, dark = false, empty, selectable, selected, onSelect }: {
  rows: T[]; columns: Column<T>[]; rowKey: (r: T) => string; onRowClick?: (r: T) => void; pageSize?: number; dense?: boolean; dark?: boolean; empty?: ReactNode;
  selectable?: boolean; selected?: Set<string>; onSelect?: (s: Set<string>) => void;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [rows.length]);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    return [...rows].sort((a, b) => { const x = col.sort!(a), y = col.sort!(b); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
  }, [rows, sort, columns]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const view = sorted.slice(page * pageSize, page * pageSize + pageSize);
  const hide = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' };
  const allOn = selectable && view.length > 0 && view.every((r) => selected?.has(rowKey(r)));
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className={cx('text-[11px] font-bold uppercase tracking-wider', dark ? 'text-white/45' : 'text-ink-faint')}>
              {selectable && (
                <th className={cx('w-10 border-b px-3 py-2.5', dark ? 'border-night-line' : 'border-line')}>
                  <input type="checkbox" aria-label="Select page" checked={!!allOn} onChange={(e) => { const s = new Set(selected); view.forEach((r) => (e.target.checked ? s.add(rowKey(r)) : s.delete(rowKey(r)))); onSelect?.(s); }} className="accent-brand-600" />
                </th>
              )}
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cx('border-b px-3 py-2.5 whitespace-nowrap', dark ? 'border-night-line' : 'border-line', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.hideOn && hide[c.hideOn], c.className)}>
                  {c.sort ? (
                    <button type="button" className="inline-flex items-center gap-1 uppercase hover:text-current" onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: (s.dir * -1) as 1 | -1 } : { key: c.key, dir: 1 }))}>
                      {c.header}<ChevronsUpDown className={cx('h-3 w-3', sort?.key === c.key ? 'opacity-100' : 'opacity-40')} />
                    </button>
                  ) : c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.map((r) => {
              const k = rowKey(r);
              return (
                <tr key={k} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx('group transition-colors', onRowClick && 'cursor-pointer', dark ? 'hover:bg-white/[0.03]' : 'hover:bg-cloud', selected?.has(k) && (dark ? 'bg-brand-400/10' : 'bg-brand-50/60'))}>
                  {selectable && (
                    <td className={cx('border-b px-3', dark ? 'border-night-line' : 'border-line')} onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${k}`} checked={!!selected?.has(k)} onChange={(e) => { const s = new Set(selected); e.target.checked ? s.add(k) : s.delete(k); onSelect?.(s); }} className="accent-brand-600" />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td key={c.key} className={cx('border-b px-3 align-middle text-[13px]', dense ? 'py-2' : 'py-3', dark ? 'border-night-line text-white/85' : 'border-line text-ink', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.hideOn && hide[c.hideOn], c.className)}>
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (empty ?? <EmptyState title="Nothing matches these filters" body="Try clearing a filter or widening the date range." />)}
      </div>
      {rows.length > pageSize && <Pagination page={page} pages={pages} total={rows.length} pageSize={pageSize} onPage={setPage} dark={dark} />}
    </div>
  );
}

export function Pagination({ page, pages, total, pageSize, onPage, dark }: { page: number; pages: number; total: number; pageSize: number; onPage: (p: number) => void; dark?: boolean }) {
  const from = page * pageSize + 1, to = Math.min(total, (page + 1) * pageSize);
  const nums = Array.from({ length: pages }, (_, i) => i).filter((i) => i === 0 || i === pages - 1 || Math.abs(i - page) <= 1);
  return (
    <div className={cx('flex flex-wrap items-center justify-between gap-3 px-3 py-3 text-[13px]', dark ? 'text-white/60' : 'text-ink-soft')}>
      <span className="tabular">{from}–{to} of {total}</span>
      <div className="flex items-center gap-1">
        <IconButton label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)} className={cx('h-8 w-8 disabled:opacity-30', dark && 'text-white/70 hover:bg-white/10 hover:text-white')}><ChevronLeft className="h-4 w-4" /></IconButton>
        {nums.map((n, i) => (
          <span key={n} className="flex items-center">
            {i > 0 && n - nums[i - 1] > 1 && <span className="px-1">…</span>}
            <button type="button" onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined} className={cx('h-8 min-w-8 rounded-lg px-2 font-semibold tabular', n === page ? (dark ? 'bg-white/10 text-white' : 'bg-ink text-white') : (dark ? 'hover:bg-white/5' : 'hover:bg-mist'))}>{n + 1}</button>
          </span>
        ))}
        <IconButton label="Next page" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className={cx('h-8 w-8 disabled:opacity-30', dark && 'text-white/70 hover:bg-white/10 hover:text-white')}><ChevronRight className="h-4 w-4" /></IconButton>
      </div>
    </div>
  );
}

/* ================================================================ formatting */

export const npr = (n: number, opts: { compact?: boolean; sign?: boolean } = {}) => {
  const s = opts.sign && n > 0 ? '+' : n < 0 ? '−' : '';
  const a = Math.abs(n);
  if (opts.compact && a >= 1e7) return `${s}NPR ${(a / 1e7).toFixed(2)} Cr`;
  if (opts.compact && a >= 1e5) return `${s}NPR ${(a / 1e5).toFixed(1)} L`;
  return `${s}NPR ${a.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
};
export const num = (n: number) => n.toLocaleString('en-IN');
export const pct = (n: number, d = 1) => `${n.toFixed(d)}%`;
