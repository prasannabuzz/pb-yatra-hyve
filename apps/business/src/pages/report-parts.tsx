/** Pieces the dashboard and the reports share: the period picker and figure tiles. */
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { cx } from '@yatrahyve/ui';
import { nepalToday } from '../api';
import { Field, Input, Select } from '../ui';

import { tt, tx } from '../i18n';
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Named periods, worked out in Nepal time. */
export function presets(today = nepalToday()) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  return [
    { key: 'month', label: tt('This month'), from: monthStart, to: today },
    { key: 'today', label: tt('Today'), from: today, to: today },
    { key: '7d', label: tt('Last 7 days'), from: addDays(today, -6), to: today },
    { key: '30d', label: tt('Last 30 days'), from: addDays(today, -29), to: today },
    { key: 'last-month', label: tt('Last month'), from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
    { key: 'year', label: tt('This year'), from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
}

/** The period in the URL (`from`, `to`), this month by default. */
export function usePeriod() {
  const [params, setParams] = useSearchParams();
  const p = presets();
  const from = params.get('from') ?? p[0].from;
  const to = params.get('to') ?? p[0].to;
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  return { from, to, params, set };
}

export function PeriodPicker({ from, to, onChange, children }: { from: string; to: string; onChange: (p: { from: string; to: string }) => void; children?: ReactNode }) {
  const list = presets();
  const current = list.find((x) => x.from === from && x.to === to)?.key ?? 'custom';
  return (
    <form className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => e.preventDefault()}>
      <Field filter label={tt('Period')}>
        {(p) => (
          <Select
            {...p}
            value={current}
            onChange={(e) => {
              const x = list.find((y) => y.key === e.target.value);
              if (x) onChange({ from: x.from, to: x.to });
            }}
          >
            {list.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
            {current === 'custom' && <option value="custom">{tt('Custom dates')}</option>}
          </Select>
        )}
      </Field>
      <Field filter label={tt('From')}>
        {(p) => <Input {...p} type="date" value={from} max={to} onChange={(e) => e.target.value && onChange({ from: e.target.value, to })} />}
      </Field>
      <Field filter label={tt('To')}>
        {(p) => <Input {...p} type="date" value={to} min={from} max={nepalToday()} onChange={(e) => e.target.value && onChange({ from, to: e.target.value })} />}
      </Field>
      {children}
    </form>
  );
}

/** Change against the previous period, as text a screen reader reads sensibly. */
export function Change({ now, before }: { now: number; before: number }) {
  if (!before && !now) return null;
  if (!before) return <span className="text-xs font-semibold text-ink-faint">{tt('new this period')}</span>;
  const pct = Math.round(((now - before) / before) * 100);
  if (!pct) return <span className="text-xs font-semibold text-ink-faint">{tt('same as before')}</span>;
  return (
    <span className={cx('text-xs font-semibold', pct > 0 ? 'text-emerald-700' : 'text-rhodo-700')}>
      {tx('{0} {1}%{2} on the previous period', pct > 0 ? '▲' : '▼', Math.abs(pct), <span className="sr-only">{pct > 0 ? ' up' : ' down'}</span>)}
    </span>
  );
}

export function Tiles({ items, cols = 4 }: { items: { label: string; value: ReactNode; sub?: ReactNode }[]; cols?: 2 | 3 | 4 | 5 }) {
  const grid = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4', 5: 'sm:grid-cols-3 lg:grid-cols-5' }[cols];
  return (
    <dl className={cx('grid grid-cols-2 gap-3', grid)}>
      {items.map((t) => (
        <div key={t.label} className="rounded-xl border border-line bg-white p-3">
          <dt className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t.label}</dt>
          <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink">{t.value}</dd>
          {t.sub && <dd className="mt-0.5">{t.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}
