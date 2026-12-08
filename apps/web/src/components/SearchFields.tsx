import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cx } from '@yatrahyve/ui';
import { fmtDate } from '../lib/format';
import { Cell } from './SearchForm';
import { Button } from './ui';

import { tt } from '../lib/i18n';

export interface SelectOption {
  value: string;
  label: string;
  /** Options sharing a group are listed under it, and typing its name finds them. */
  group?: string;
}

/** A search-card dropdown that behaves like the From / To pickers. Type to filter unless `searchable` is false. */
export function SearchSelect({ label, icon, value, onChange, options, placeholder, hint, invalid, searchable = true, inline = false }: { label: string; icon: ReactNode; value: string; onChange: (v: string) => void; options: SelectOption[]; placeholder?: string; hint?: ReactNode; invalid?: boolean; searchable?: boolean; /** Open the list in the page flow, for dialogs that would cut an overlay off. */ inline?: boolean }) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.value === value);
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q) || (o.group ?? '').toLowerCase().includes(q)) : options;

  useEffect(() => {
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, id]);

  const show = () => {
    setQuery('');
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const choose = (o: SelectOption) => {
    onChange(o.value);
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div ref={ref} className="relative min-w-0">
      <Cell label={label} icon={icon} active={open} error={invalid} className="h-full cursor-pointer">
        <div className="mt-0.5 flex items-center gap-2" onClick={() => (document.activeElement === inputRef.current ? show() : inputRef.current?.focus())}>
          <input
            ref={inputRef}
            role="combobox"
            aria-label={label}
            title={selected?.label}
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-activedescendant={open ? `${id}-${active}` : undefined}
            aria-invalid={invalid || undefined}
            autoComplete="off"
            readOnly={!searchable}
            placeholder={open && selected ? selected.label : placeholder}
            className={cx('w-full min-w-0 truncate bg-transparent text-lg font-extrabold text-ink placeholder:text-base placeholder:font-medium placeholder:text-ink-faint focus:outline-none', !searchable && 'cursor-pointer')}
            value={open && searchable ? query : (selected?.label ?? '')}
            onFocus={show}
            onBlur={(e) => {
              setOpen(false);
              e.target.scrollLeft = 0;
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (!open) return show();
                setActive((a) => Math.min(Math.max(a + (e.key === 'ArrowDown' ? 1 : -1), 0), shown.length - 1));
              } else if (e.key === 'Enter' && open && shown[active]) {
                e.preventDefault();
                choose(shown[active]);
              } else if (e.key === 'Escape' && open) {
                // Close the list only, not a dialog around it.
                e.stopPropagation();
                setOpen(false);
              }
              else if (e.key === 'Tab' && open && query && shown[active]) choose(shown[active]);
            }}
          />
          <ChevronDown className={cx('h-4 w-4 shrink-0 text-ink-faint transition-transform', open && 'rotate-180')} aria-hidden />
        </div>
        {hint && <p className="truncate text-xs text-ink-faint">{hint}</p>}
      </Cell>
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} onMouseDown={(e) => e.preventDefault()} className={cx('mt-2 w-full animate-slide-up overflow-auto rounded-2xl border border-line bg-white p-1.5', inline ? 'max-h-48' : 'absolute left-0 top-full z-30 max-h-80 min-w-[12rem] shadow-[var(--shadow-float)]')}>
          {shown.length === 0 && <li className="px-3 py-4 text-sm text-ink-faint">{tt('No matches')}</li>}
          {shown.map((o, i) => (
            <li key={o.value} role="presentation">
              {o.group && o.group !== shown[i - 1]?.group && (
                <p className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wider text-ink-faint" aria-hidden>
                  {o.group}
                </p>
              )}
              <div id={`${id}-${i}`} role="option" aria-selected={i === active} onClick={() => choose(o)} onMouseEnter={() => setActive(i)} className={cx('cursor-pointer rounded-xl px-3 py-2.5 font-bold text-ink', i === active && 'bg-brand-50')}>
                {o.label}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A date shown like the Departure card; opens the calendar the caller renders. */
export function DateCell({ label, icon, date, open, invalid, hint, onClick }: { label: string; icon: ReactNode; date: string; open: boolean; invalid?: boolean; hint?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-left" aria-haspopup="dialog" aria-expanded={open}>
      <Cell label={label} icon={icon} active={open} error={invalid} className="h-full">
        <span className="mt-0.5 block text-lg font-extrabold text-ink">{date ? fmtDate(date, { day: 'numeric', month: 'short' }) : tt('Add date')}</span>
        <span className="block text-xs text-ink-faint">{hint ?? (date ? fmtDate(date, { weekday: 'long' }) : ' ')}</span>
      </Cell>
    </button>
  );
}

/** A card that opens a panel, like Travellers. */
export function PanelCell({ label, icon, value, hint, invalid, children }: { label: string; icon: ReactNode; value: ReactNode; hint?: ReactNode; invalid?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  return (
    <div ref={ref} className="relative min-w-0" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" className="h-full w-full text-left">
        <Cell label={label} icon={icon} active={open} error={invalid} className="h-full">
          <span className="mt-0.5 block text-lg font-extrabold text-ink">{value}</span>
          {hint && <span className="block truncate text-xs text-ink-faint">{hint}</span>}
        </Cell>
      </button>
      {open && (
        <div role="dialog" aria-label={label} className="absolute right-0 top-full z-30 mt-2 max-h-[70vh] w-[min(340px,calc(100vw-2rem))] animate-slide-up overflow-y-auto rounded-3xl border border-line bg-white px-5 py-1 shadow-[var(--shadow-float)]">
          <div className="divide-y divide-line">{children}</div>
          <div className="border-t border-line py-3">
            <Button type="button" size="sm" className="w-full" onClick={() => setOpen(false)}>
              {tt('Done')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
