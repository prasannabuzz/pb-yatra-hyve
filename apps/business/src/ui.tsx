import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cx } from '@yatrahyve/ui';

import { tt } from './i18n';
// Buttons, panels and notes come from the operations console's kit, so every YatraHyve tool behaves alike.
export { Btn, Panel, ErrorNote, Loading, Tag, KV } from '@yatrahyve/admin/src/ui';
export { cx };

const control =
  'h-11 w-full rounded-xl border border-line-strong bg-white px-3 text-[15px] text-ink placeholder:text-ink-faint focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:bg-mist disabled:text-ink-soft aria-[invalid=true]:border-rhodo-500';

/** A labelled form field. The label is tied to the control, and the hint and error are announced with it. */
export function Field({ label, hint, error, required, filter, children, className }: { label: string; hint?: ReactNode; error?: string | null; required?: boolean; /** A search filter: never "required", so no "(optional)" marker. */ filter?: boolean; className?: string; children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean; required?: boolean }) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold text-ink">
        {label}
        {required ? <span className="sr-only"> {tt('(required)')}</span> : filter ? null : <span className="ml-1 font-normal text-ink-faint">{tt('(optional)')}</span>}
      </label>
      <div className="mt-1.5">{children({ id, 'aria-describedby': [hintId, errId].filter(Boolean).join(' ') || undefined, 'aria-invalid': error ? true : undefined, required })}</div>
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-ink-faint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} role="alert" className="mt-1 text-xs font-semibold text-rhodo-700">
          {error}
        </p>
      )}
    </div>
  );
}

export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(control, 'pr-8', p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(control, 'h-auto min-h-[88px] py-2.5', p.className)} />;

/** A callout. */
export function Note({ tone = 'info', title, children, icon }: { tone?: 'info' | 'success' | 'warning' | 'danger'; title?: ReactNode; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div
      className={cx(
        'flex gap-3 rounded-xl border p-4 text-sm',
        tone === 'info' && 'border-sky-200 bg-sky-50 text-sky-700',
        tone === 'success' && 'border-emerald-200 bg-emerald-50 text-emerald-800',
        tone === 'warning' && 'border-marigold-200 bg-marigold-50 text-marigold-700',
        tone === 'danger' && 'border-rhodo-100 bg-rhodo-50 text-rhodo-700',
      )}
    >
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0">
        {title && <p className="font-bold">{title}</p>}
        {children && <div className={title ? 'mt-1' : ''}>{children}</div>}
      </div>
    </div>
  );
}
