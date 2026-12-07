import type { CSSProperties } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Briefcase, LayoutDashboard, Monitor, PenSquare, ShoppingBag, Smartphone, Tablet } from 'lucide-react';
import { cx, DemoBadge } from './ui';

export const APPS = [
  { key: 'customer', name: 'Customer', full: 'YatraHyve Web', Icon: ShoppingBag, base: '/preview/customer', dot: '#F4B43C' },
  { key: 'admin', name: 'Admin', full: 'YatraHyve Administration', Icon: LayoutDashboard, base: '/preview/admin', dot: '#3AA29A' },
  { key: 'cms', name: 'CMS', full: 'YatraHyve Studio', Icon: PenSquare, base: '/preview/cms', dot: '#8C86E5' },
  { key: 'business', name: 'Business', full: 'YatraHyve Business', Icon: Briefcase, base: '/preview/business', dot: '#6DBDB6' },
] as const;
export type AppKey = (typeof APPS)[number]['key'];

export const inFrame = () => { try { return window.self !== window.top; } catch { return true; } };
/** Height of the review bar, for sticky app headers: `top-[var(--chrome)]`. Zero inside device frames. */
export const chromeVar = () => ({ '--chrome': inFrame() ? '0px' : '44px' }) as CSSProperties;

/** Persistent review chrome above every preview app: switch products, change viewport, return to the hub. */
export function PreviewBar({ current }: { current: AppKey }) {
  const loc = useLocation();
  if (inFrame()) return null;
  const path = loc.pathname + loc.search;
  return (
    <div className="sticky top-0 z-[60] border-b border-white/10 bg-[#070B10] text-white">
      <div className="flex h-11 items-center gap-2 px-2 sm:gap-3 sm:px-4">
        <Link to="/design-preview" className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-white/70 hover:bg-white/10 hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Design review</span>
        </Link>
        <span className="h-5 w-px bg-white/15" />
        <nav aria-label="Switch preview application" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto scrollbar-none">
          {APPS.map((a) => (
            <Link key={a.key} to={a.base} aria-current={a.key === current ? 'page' : undefined}
              className={cx('flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors', a.key === current ? 'bg-white/12 text-white' : 'text-white/55 hover:bg-white/5 hover:text-white')}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: a.dot }} />
              {a.name}
            </Link>
          ))}
        </nav>
        <div className="hidden items-center gap-0.5 rounded-lg bg-white/5 p-0.5 md:flex" aria-label="Open in a device frame">
          {([['desktop', Monitor], ['tablet', Tablet], ['mobile', Smartphone]] as const).map(([d, Icon]) => (
            <Link key={d} to={`/design-preview/device?d=${d}&src=${encodeURIComponent(path)}`} title={`View at ${d} size`} aria-label={`View at ${d} size`} className="rounded-md p-1.5 text-white/55 hover:bg-white/10 hover:text-white">
              <Icon className="h-3.5 w-3.5" />
            </Link>
          ))}
        </div>
        <span className="hidden sm:inline-flex"><DemoBadge dark>Demo data · no live APIs</DemoBadge></span>
        <span className="inline-flex sm:hidden"><DemoBadge dark>Demo</DemoBadge></span>
      </div>
    </div>
  );
}
