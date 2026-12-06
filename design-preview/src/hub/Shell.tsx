import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { cx, DemoBadge, LogoMark } from '../ds/ui';

const NAV = [['/design-preview', 'Applications'], ['/design-preview/compare', 'Compare'], ['/design-preview/device', 'Devices'], ['/design-preview/system', 'Design system'], ['/design-preview/coverage', 'Coverage']] as const;

/** Frame for the review hub pages: a quiet, neutral shell so the four products are what you look at. */
export function HubShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen bg-[#F3F1EC] text-ink">
      <header className="sticky top-0 z-40 border-b border-black/5 bg-[#F3F1EC]/90 backdrop-blur">
        <div className={cx('mx-auto flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 sm:px-6 md:h-14 md:flex-nowrap md:py-0', wide ? 'max-w-[1600px]' : 'max-w-7xl')}>
          <NavLink to="/design-preview" className="flex items-center gap-2"><LogoMark className="h-7 w-7" /><span className="font-bold">YatraHyve</span><span className="hidden text-sm text-ink-faint sm:inline">Design review</span></NavLink>
          <nav className="order-last -mx-1 flex w-full min-w-0 gap-0.5 md:order-none md:ml-2 md:w-auto md:flex-1 overflow-x-auto scrollbar-none" aria-label="Review hub">
            {NAV.map(([to, l]) => <NavLink key={to} to={to} end className={({ isActive }) => cx('whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium', isActive ? 'bg-ink text-white' : 'text-ink-soft hover:bg-black/5')}>{l}</NavLink>)}
          </nav>
          <span className="ml-auto md:ml-0"><DemoBadge /></span>
        </div>
      </header>
      <main className={cx('mx-auto px-4 pb-20 pt-8 sm:px-6', wide ? 'max-w-[1600px]' : 'max-w-7xl')}>{children}</main>
      <footer className="border-t border-black/5 py-6 text-center text-xs text-ink-faint">Design preview only · mock data · no production API, payment, booking or wallet is ever called</footer>
    </div>
  );
}

export function HubTitle({ eyebrow, title, sub, actions }: { eyebrow?: string; title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">{eyebrow && <p className="text-xs font-bold uppercase tracking-[0.18em] text-ink-faint">{eyebrow}</p>}<h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>{sub && <p className="mt-2 text-ink-soft">{sub}</p>}</div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}
