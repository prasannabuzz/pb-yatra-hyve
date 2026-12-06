import type { PublicStorefront } from '@yatrahyve/shared';
import { isDemo } from './mode';

/**
 * White-label storefronts (7.6). When the site is opened at an agency's storefront address (its subdomain or its own
 * domain), the API says which storefront the host serves. It is read once at start, before any screen renders, so
 * the brand, products and contact details are the agency's from the first paint. On YatraHyve's own site it is null.
 */
let current: PublicStorefront | null = null;
let unavailable = false;

export async function initStorefront(): Promise<void> {
  if (isDemo()) return;
  try {
    const res = await fetch('/api/storefront', { credentials: 'include', headers: { 'X-Requested-With': 'yatrahyve' } });
    if (!res.ok) return;
    const body = (await res.json()) as { storefront: PublicStorefront | null; unavailable: boolean };
    current = body.storefront;
    unavailable = body.unavailable;
  } catch {
    /* The API is unreachable: the site shows its own error states. */
  }
  if (current) applyBrand(current);
}

/** The storefront this site is serving, or null on YatraHyve's own site. */
export const storefront = (): PublicStorefront | null => current;
/** The address belongs to a storefront that isn't live (waiting for review or taken down). */
export const storefrontUnavailable = (): boolean => unavailable;

/** Put the agency's name in place of YatraHyve's in a page title. */
export function siteTitle(title: string): string {
  return current ? title.replace(/YatraHyve/g, current.brand.displayName) : title;
}

/**
 * The agency's colours replace the brand and accent scales the whole site is styled with (Tailwind reads them as CSS
 * variables), mixed towards white and black from the colour the agency chose.
 */
function applyBrand(sf: PublicStorefront) {
  const root = document.documentElement.style;
  const scale = (name: string, base: string) => {
    const steps: [number, string][] = [
      [50, `color-mix(in oklab, ${base} 8%, white)`],
      [100, `color-mix(in oklab, ${base} 18%, white)`],
      [200, `color-mix(in oklab, ${base} 35%, white)`],
      [300, `color-mix(in oklab, ${base} 55%, white)`],
      [400, `color-mix(in oklab, ${base} 78%, white)`],
      [500, `color-mix(in oklab, ${base} 92%, white)`],
      [600, `color-mix(in oklab, ${base} 88%, black)`],
      [700, base],
      [800, `color-mix(in oklab, ${base} 78%, black)`],
      [900, `color-mix(in oklab, ${base} 55%, black)`],
      [950, `color-mix(in oklab, ${base} 38%, black)`],
    ];
    for (const [n, v] of steps) root.setProperty(`--color-${name}-${n}`, v);
  };
  scale('brand', sf.brand.primaryColor);
  // The accent sits at the middle of its scale (buttons and highlights use 300–500).
  const accent = sf.brand.accentColor;
  const accentSteps: [number, string][] = [
    [50, `color-mix(in oklab, ${accent} 10%, white)`],
    [100, `color-mix(in oklab, ${accent} 22%, white)`],
    [200, `color-mix(in oklab, ${accent} 45%, white)`],
    [300, `color-mix(in oklab, ${accent} 75%, white)`],
    [400, accent],
    [500, `color-mix(in oklab, ${accent} 88%, black)`],
    [600, `color-mix(in oklab, ${accent} 75%, black)`],
    [700, `color-mix(in oklab, ${accent} 58%, black)`],
  ];
  for (const [n, v] of accentSteps) root.setProperty(`--color-marigold-${n}`, v);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', sf.brand.primaryColor);
  if (sf.brand.logoUrl) {
    let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!icon) {
      icon = document.createElement('link');
      icon.rel = 'icon';
      document.head.appendChild(icon);
    }
    icon.href = sf.brand.logoUrl;
  }
  document.title = sf.brand.displayName;
}
