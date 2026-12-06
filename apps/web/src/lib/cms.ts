import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ArticleFormat, FaqCategory, FooterData, PublicDestinationPage, PublicEntry, PublicFaq, PublicHomepage, PublicOffer, PublicSite } from '@yatrahyve/shared';
import { STATIC_PAGE_SEO, fullTitle } from '@yatrahyve/shared';
import { siteTitle, storefront } from './storefront';
import { isDemo } from './mode';

import { currentLocale, languages, localePath, pathInLocale, tt } from './i18n';
/**
 * Website content from the YatraHyve CMS (/api/cms). Only published content is
 * served, unless this browser holds a CMS preview session. Flight data never
 * comes from here.
 */

export class CmsError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function cmsGet<T>(path: string): Promise<T> {
  if (isDemo()) {
    const { demoCms } = await import('./cms-fallback');
    return demoCms<T>(path);
  }
  let res: Response;
  try {
    // 7.1: published content in the page's language (English where it has no translation). A query parameter, not a
    // header, so each language is cached under its own URL.
    const lang = currentLocale();
    res = await fetch(`/api/cms${path}${lang === 'en' ? '' : `${path.includes('?') ? '&' : '?'}lang=${lang}`}`, { credentials: 'include' });
  } catch {
    throw new CmsError(0, 'We could not reach YatraHyve.');
  }
  const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new CmsError(res.status, json?.error?.message ?? 'Content unavailable');
  return json as T;
}

export const cms = {
  site: () => cmsGet<PublicSite>('/site'),
  homepage: () => cmsGet<PublicHomepage>('/homepage'),
  offers: () => cmsGet<{ offers: PublicOffer[] }>('/offers'),
  promotions: (placement: string) => cmsGet<{ promotions: PublicEntry<'promotion'>[] }>(`/promotions?placement=${placement}`),
  destinations: () => cmsGet<{ destinations: PublicEntry<'destination'>[] }>('/destinations'),
  destination: (slug: string) => cmsGet<PublicDestinationPage>(`/destinations/${encodeURIComponent(slug)}`),
  faqs: (q: { help?: boolean } = {}) => cmsGet<{ total: number; groups: { category: FaqCategory; items: PublicFaq[] }[] }>(`/faqs${q.help ? '?help=1' : ''}`),
  articles: (q: { category?: string; format?: ArticleFormat; excludeBlog?: boolean; page?: number } = {}) =>
    cmsGet<{ total: number; page: number; pageSize: number; categories: string[]; articles: PublicEntry<'article'>[] }>(`/articles?${new URLSearchParams(Object.entries(q).filter(([, v]) => v != null && v !== false).map(([k, v]) => [k, String(v)]))}`),
  article: (slug: string) => cmsGet<{ article: PublicEntry<'article'>; related: PublicEntry<'article'>[] }>(`/articles/${encodeURIComponent(slug)}`),
  page: (slug: string) => cmsGet<{ page: PublicEntry<'page'> }>(`/pages/${encodeURIComponent(slug)}`),
  startPreview: async (token: string) => {
    const r = await fetch('/api/cms/preview/session', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'yatrahyve' }, body: JSON.stringify({ token }) });
    if (!r.ok) throw new CmsError(r.status, (await r.json().catch(() => null))?.error?.message ?? 'Preview link is invalid');
  },
  endPreview: () => fetch('/api/cms/preview/session', { method: 'DELETE', credentials: 'include', headers: { 'X-Requested-With': 'yatrahyve' } }),
};

/** Fetch hook with loading/error state. */
export function useCms<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: CmsError | null; loading: boolean } {
  const [state, setState] = useState<{ data: T | null; error: CmsError | null; loading: boolean }>({ data: null, error: null, loading: true });
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    load()
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((error) => live && setState({ data: null, error: error instanceof CmsError ? error : new CmsError(0, String(error)), loading: false }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

// ------------------------------------------------------------------ site context (nav, footer, SEO defaults)

interface SiteState {
  site: PublicSite | null;
  /** True when the CMS couldn't be reached and built-in defaults are shown. */
  offline: boolean;
}
const SiteCtx = createContext<SiteState>({ site: null, offline: false });

export function SiteProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SiteState>({ site: null, offline: false });
  useEffect(() => {
    cms
      .site()
      .then((site) => setState({ site, offline: false }))
      .catch(async () => {
        // Keep the site navigable if the CMS API is unreachable.
        const { fallbackSite } = await import('./cms-fallback');
        setState({ site: fallbackSite(), offline: true });
      });
  }, []);
  return createElement(SiteCtx.Provider, { value: state }, children);
}

export const useSite = () => useContext(SiteCtx);

/** Contact details from the CMS footer, with the legacy constants as a last resort. */
export function useContact(): Required<FooterData['contact']> {
  const { site } = useSite();
  // 7.6: on an agency's storefront, the agency's own contact details.
  const sf = storefront();
  if (sf) return { phoneDisplay: sf.contact.phone, phoneHref: `tel:${sf.contact.phone.replace(/[^\d+]/g, '')}`, mobileDisplay: '', email: sf.contact.email, hours: '' };
  const c = site?.footer?.contact ?? {};
  return {
    phoneDisplay: c.phoneDisplay || '',
    phoneHref: c.phoneHref || '',
    mobileDisplay: c.mobileDisplay || '',
    email: c.email || '',
    hours: c.hours || '',
  };
}

// ------------------------------------------------------------------ SEO

interface SeoInput {
  title?: string | null;
  description?: string | null;
  canonical?: string | null;
  ogTitle?: string | null;
  ogDescription?: string | null;
  ogImage?: string | null;
  index?: boolean;
  follow?: boolean;
  ogType?: 'website' | 'article';
}

function setMeta(attr: 'name' | 'property', key: string, value: string | null) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!value) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = value;
}

/** 7.1: the page in each language the site offers (hreflang), English as x-default. None for pages kept out of search. */
function setAlternates(canonical: string | null) {
  document.head.querySelectorAll('link[data-seo-alt]').forEach((el) => el.remove());
  if (!canonical || languages.length < 2) return;
  const url = new URL(canonical);
  if (url.origin !== window.location.origin) return;
  const at = (code: (typeof languages)[number]['code']) => new URL(pathInLocale(code, { pathname: url.pathname, search: '', hash: '' }), url.origin).toString();
  for (const [hreflang, href] of [...languages.map((l) => [l.code, at(l.code)] as const), ['x-default', at('en')] as const]) {
    const el = document.createElement('link');
    el.rel = 'alternate';
    el.hreflang = hreflang;
    el.href = href;
    el.dataset.seoAlt = '';
    document.head.appendChild(el);
  }
}

function setCanonical(href: string | null) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!href) return el?.remove();
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  el.href = new URL(href, window.location.origin).toString();
}

/** The page the server rendered the head for (4.4). Its JSON-LD describes that page only. */
const servedPath = typeof window !== 'undefined' ? window.location.pathname : '/';

/**
 * Apply CMS SEO metadata to the document (title, description, Open Graph, robots, canonical). The server puts the
 * same tags in the HTML (4.4); this keeps them right as visitors move around without reloading.
 */
export function useSeo(seo: SeoInput | null) {
  const { site } = useSite();
  const key = JSON.stringify(seo);
  useEffect(() => {
    if (!seo) return;
    const s = site?.settings;
    const title = siteTitle(fullTitle(seo.title, s));
    document.title = title;
    const desc = seo.description || s?.defaultDescription || null;
    // The canonical is this language's page; a CMS canonical path is put in the current language too.
    const canonical = new URL(seo.canonical ? localePath(seo.canonical) : window.location.pathname, window.location.origin).toString();
    setMeta('name', 'description', desc);
    setMeta('property', 'og:title', seo.ogTitle || title);
    setMeta('property', 'og:description', seo.ogDescription || desc);
    const img = seo.ogImage || s?.defaultOgImage?.url || null;
    setMeta('property', 'og:image', img ? new URL(img, window.location.origin).toString() : null);
    setMeta('property', 'og:type', seo.ogType ?? 'website');
    setMeta('property', 'og:url', canonical);
    setMeta('name', 'twitter:card', img ? 'summary_large_image' : 'summary');
    setMeta('name', 'twitter:site', s?.twitterSite || null);
    const open = s?.allowIndexing !== false;
    const robots = [seo.index === false || !open ? 'noindex' : 'index', seo.follow === false || !open ? 'nofollow' : 'follow'].join(', ');
    setMeta('name', 'robots', robots === 'index, follow' ? null : robots);
    setCanonical(canonical);
    setAlternates(robots.startsWith('noindex') ? null : canonical);
    // Structured data from the server describes the page it served, not the one shown now.
    if (window.location.pathname !== servedPath) document.head.querySelectorAll('script[data-seo-ld]').forEach((el) => el.remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, site]);
}

/** A fixed page's SEO from the table the server shares (4.4). */
export const staticSeo = (path: keyof typeof STATIC_PAGE_SEO | string) => {
  const p = STATIC_PAGE_SEO[path];
  // Titles and descriptions come from a shared table; the catalogue translates them (extract.ts lists them).
  return p ? { title: p.title ? tt(p.title) : p.title, description: p.description ? tt(p.description) : null, index: p.index !== false } : null;
};

/** Map an entry's CMS SEO fields onto useSeo input. */
export const seoOf = (title: string, data: { seo?: any; excerpt?: string; image?: { url: string } | null }) => ({
  title: data.seo?.title || title,
  description: data.seo?.description || data.excerpt || null,
  canonical: data.seo?.canonicalUrl || null,
  ogTitle: data.seo?.ogTitle || null,
  ogDescription: data.seo?.ogDescription || null,
  ogImage: data.seo?.ogImage?.url || data.image?.url || null,
  index: data.seo?.robotsIndex !== false,
  follow: data.seo?.robotsFollow !== false,
});
