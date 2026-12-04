/**
 * Built-in content: the CMS launch content rendered locally. Used (1) in the
 * design preview (/preview/customer), which never reaches the API, and (2) for
 * navigation/footer only, when the CMS API can't be reached at all.
 */
import { FAQ_CATEGORIES, LAUNCH_CONTENT, articleFormat, type CmsType, type HomepageData, type PublicEntry, type PublicHomepage, type PublicOffer, type PublicSite } from '@yatrahyve/shared';
import { CmsError } from './cms';

const now = new Date().toISOString();

function entries<T extends CmsType>(type: T): PublicEntry<T>[] {
  return LAUNCH_CONTENT.filter((s) => s.type === type && s.publish !== false).map((s, i) => {
    const data: Record<string, any> = {};
    for (const [k, v] of Object.entries(s.data)) {
      if (/ImageId$|^imageId$/.test(k)) data[k === 'imageId' ? 'image' : k.replace(/Id$/, '')] = null;
      else data[k] = v;
    }
    return { id: `launch-${type}-${i}`, type, slug: s.slug ?? null, title: s.title, displayOrder: s.order ?? i, publishedAt: now, updatedAt: now, startsAt: null, endsAt: null, data } as PublicEntry<T>;
  });
}

export function fallbackSite(): PublicSite {
  return {
    navigation: (entries('navigation')[0]?.data.items ?? []) as PublicSite['navigation'],
    footer: (entries('footer')[0]?.data ?? null) as PublicSite['footer'],
    settings: { siteName: 'YatraHyve', titleTemplate: '%s · YatraHyve', defaultDescription: 'Book domestic flights in Nepal with transparent fares.', defaultOgImage: null, allowIndexing: true, twitterSite: '' },
    announcements: [],
    preview: false,
  };
}

function homepage(): PublicHomepage {
  const articles = entries('article').map((a) => ({ ...a, data: { ...a.data, body: '' } }));
  return {
    layout: entries('homepage')[0].data as HomepageData,
    hero: entries('hero')[0] ?? null,
    banners: [],
    destinations: entries('destination'),
    routes: entries('route'),
    articles,
    features: entries('feature'),
    promotions: [],
    preview: false,
  };
}

/** DEMO DATA: one invented campaign advertising a demo code, so the preview shows how a linked coupon looks. */
function demoPromotion(coupon: PublicOffer): PublicEntry<'promotion'> {
  return {
    id: 'demo-promo-1',
    type: 'promotion',
    slug: null,
    title: 'Demo: 10% off your next flight',
    displayOrder: 0,
    publishedAt: now,
    updatedAt: now,
    startsAt: null,
    endsAt: null,
    data: { placement: 'HOME_STRIP', priority: 10, description: 'Invented demo campaign. Real campaigns come from the CMS.', ctaLabel: 'See offers', ctaHref: '/offers', couponCode: coupon.code, coupon },
  } as PublicEntry<'promotion'>;
}

/** The design preview's stand-in for /api/cms. */
export async function demoCms<T>(path: string): Promise<T> {
  const p = path.split('?')[0];
  if (p === '/site') return fallbackSite() as T;
  if (p === '/homepage') {
    const { DEMO_OFFERS } = await import('../demo/offers-mock');
    return { ...homepage(), promotions: [demoPromotion(DEMO_OFFERS[0])] } as T;
  }
  if (p === '/promotions') return { promotions: [] } as T;
  if (p === '/offers') return { offers: (await import('../demo/offers-mock')).DEMO_OFFERS } as T;
  if (p === '/articles') {
    const q = new URLSearchParams(path.split('?')[1] ?? '');
    const format = q.get('format');
    const all = homepage().articles.filter((a) => (format ? articleFormat(a.data) === format : !q.get('excludeBlog') || articleFormat(a.data) !== 'BLOG'));
    const articles = q.get('category') ? all.filter((a) => a.data.category === q.get('category')) : all;
    return { total: articles.length, page: 1, pageSize: 12, categories: [...new Set(all.map((a) => a.data.category))], articles } as T;
  }
  if (p === '/destinations') return { destinations: homepage().destinations } as T;
  const dest = p.match(/^\/destinations\/(.+)$/);
  if (dest) {
    const all = homepage().destinations;
    const destination = all.find((d) => d.slug === dest[1]);
    if (!destination) throw new CmsError(404, 'Destination not found');
    const code = destination.data.airportCode;
    return {
      destination,
      guides: code ? homepage().articles.filter((a) => a.data.destinationCode === code) : [],
      routes: code ? entries('route').filter((r) => r.data.product !== 'BUS' && r.data.destination === code) : [],
      more: all.filter((d) => d.id !== destination.id).slice(0, 3),
    } as T;
  }
  if (p === '/faqs') {
    const help = path.includes('help=');
    const faqs = entries('faq')
      .map((f) => ({ id: f.id, q: f.title, a: f.data.answer, category: f.data.category, showInHelp: !!f.data.showInHelp }))
      .filter((f) => !help || f.showInHelp);
    const groups = FAQ_CATEGORIES.map((category) => ({ category, items: faqs.filter((f) => f.category === category) })).filter((g) => g.items.length);
    return { total: faqs.length, groups } as T;
  }
  const art = p.match(/^\/articles\/(.+)$/);
  if (art) {
    const article = entries('article').find((a) => a.slug === art[1]);
    if (!article) throw new CmsError(404, 'Article not found');
    return { article, related: homepage().articles.filter((a) => a.slug !== art[1]).slice(0, 3) } as T;
  }
  const page = p.match(/^\/pages\/(.+)$/);
  if (page) {
    const found = entries('page').find((x) => x.slug === page[1]);
    if (!found) throw new CmsError(404, 'Page not found');
    return { page: found } as T;
  }
  throw new CmsError(404, 'Not found');
}
