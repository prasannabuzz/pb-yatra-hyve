/**
 * Step 4 acceptance (4.6): for every content type the site shows, and for a coupon, the person who writes it
 * creates it, previews it on the real site, can't approve or publish it themself, gets it approved and
 * published by someone else, and the content then appears on the consumer API. Nothing is public before that.
 */
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/db/client';
import { bustCmsCache } from '../../src/modules/cms/cms-cache';
import { ensureCmsSeed } from '../../src/modules/cms/cms-seed';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { insertStaff } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
const PASSWORD = 'cms-password-1234';
let h: Harness;

async function cmsUser(email: string, role: string) {
  await insertStaff(h.db, email, role, PASSWORD, `${role} user`);
  const agent = supertest.agent(h.app);
  expect((await agent.post('/api/cms/admin/auth/login').set(H).send({ email, password: PASSWORD })).status).toBe(200);
  return {
    agent,
    get: (u: string) => agent.get(`/api/cms/admin${u}`),
    post: (u: string, b: object = {}) => agent.post(`/api/cms/admin${u}`).set(H).send(b),
  };
}
type Cms = Awaited<ReturnType<typeof cmsUser>>;

let editor: Cms, manager: Cms, marketing: Cms, admin: Cms;

/** A request to the consumer API, as a visitor (`agent` may carry a preview session). */
type Get = (path: string) => supertest.Test;
const visitor: Get = (p) => {
  bustCmsCache();
  return supertest(h.app).get(`/api/cms${p}`);
};

interface Journey {
  /** Who writes it: a role that may edit this type but can neither approve nor publish. */
  author: () => Cms;
  type: string;
  title: string;
  data: Record<string, unknown>;
  /** Where the customer site shows it (for the preview link). */
  previewPath: (slug: string | null) => string;
  /** True when the consumer API shows this content. */
  shows: (get: Get, slug: string | null) => Promise<boolean>;
}

const titled = (rows: { title?: string; q?: string }[] | undefined, title: string) => !!rows?.some((r) => (r.title ?? r.q) === title);

const JOURNEYS: Journey[] = [
  {
    author: () => editor,
    type: 'destination',
    title: 'Bandipur',
    data: { airportCode: null, region: 'Gandaki', city: 'Bandipur', description: 'A hilltop Newar town', body: '<p>Old bazaar and Himalayan views.</p>' },
    previewPath: (s) => `/destinations/${s}`,
    shows: async (get, s) => (await get(`/destinations/${s}`)).status === 200 && titled((await get('/destinations')).body.destinations, 'Bandipur'),
  },
  {
    author: () => editor,
    type: 'route',
    title: 'Kathmandu to Janakpur',
    data: { product: 'FLIGHT', origin: 'KTM', destination: 'JKR', description: 'Mithila art and temples' },
    previewPath: () => '/',
    shows: async (get) => titled((await get('/routes')).body.routes, 'Kathmandu to Janakpur'),
  },
  {
    author: () => editor,
    type: 'article',
    title: 'A weekend in Bandipur',
    data: { format: 'GUIDE', category: 'Destination Guides', body: '<p>Walk the bazaar at dusk.</p>', author: 'Team' },
    previewPath: (s) => `/inspiration/${s}`,
    shows: async (get, s) => (await get(`/articles/${s}`)).status === 200 && titled((await get('/articles?excludeBlog=1')).body.articles, 'A weekend in Bandipur'),
  },
  {
    author: () => editor,
    type: 'article',
    title: 'How we check every fare',
    data: { format: 'BLOG', category: 'Travel News', body: '<p>Live from the airline, every time.</p>', author: 'Team' },
    previewPath: (s) => `/blog/${s}`,
    shows: async (get, s) => (await get(`/articles/${s}`)).status === 200 && titled((await get('/articles?format=BLOG')).body.articles, 'How we check every fare'),
  },
  {
    author: () => editor,
    type: 'page',
    title: 'Travel insurance',
    data: { body: '<p>What our partners cover.</p>' },
    previewPath: (s) => `/${s}`,
    shows: async (get, s) => (await get(`/pages/${s}`)).status === 200,
  },
  {
    author: () => editor,
    type: 'faq',
    title: 'Can I change my travel date?',
    data: { answer: 'Yes, within the airline’s rules. Fees may apply.', category: 'Changes & refunds', showInHelp: true },
    previewPath: () => '/faqs',
    shows: async (get) => titled(((await get('/faqs')).body.groups ?? []).flatMap((g: { items: unknown[] }) => g.items), 'Can I change my travel date?'),
  },
  {
    author: () => manager,
    type: 'feature',
    title: 'Local support, seven days a week',
    data: { icon: 'Headset', description: 'Real people in Kathmandu.' },
    previewPath: () => '/',
    shows: async (get) => titled((await get('/features')).body.features, 'Local support, seven days a week'),
  },
  {
    author: () => manager,
    type: 'hero',
    title: 'Fly Nepal this winter',
    data: { heading: 'Fly Nepal this winter', highlight: 'Fares you can trust', subheading: 'Live seats from the airline.', showPopularRoutes: true, busSearch: true, defaultProduct: 'flight' },
    previewPath: () => '/',
    // The homepage shows the first live hero; the author puts this one first (below).
    shows: async (get) => (await get('/homepage')).body.hero?.title === 'Fly Nepal this winter',
  },
  {
    author: () => marketing,
    type: 'banner',
    title: 'Winter in the hills',
    data: { description: 'Clear mountain views from November', ctaLabel: 'Explore', ctaHref: '/inspiration' },
    previewPath: () => '/',
    shows: async (get) => titled((await get('/banners')).body.banners, 'Winter in the hills'),
  },
  {
    author: () => marketing,
    type: 'promotion',
    title: 'Book early for Tihar',
    data: { placement: 'HOME_SEASONAL', description: 'Seats go fast in November.', ctaLabel: 'Search flights', ctaHref: '/' },
    previewPath: () => '/',
    shows: async (get) => titled((await get('/promotions?placement=HOME_SEASONAL')).body.promotions, 'Book early for Tihar'),
  },
];

async function previewAgent(author: Cms, path: string) {
  const t = await author.post('/preview/token', { path });
  expect(t.status, JSON.stringify(t.body)).toBe(200);
  const agent = supertest.agent(h.app);
  expect((await agent.post('/api/cms/preview/session').set(H).send({ token: t.body.token })).status).toBe(200);
  return (p: string) => agent.get(`/api/cms${p}`);
}

const auditActions = async (entryId: string) =>
  (await db().select({ action: schema.auditLogs.action, actorId: schema.auditLogs.actorId }).from(schema.auditLogs).where(and(eq(schema.auditLogs.entityType, 'cms_entry'), eq(schema.auditLogs.entityId, entryId)))).map((a) => a.action);

beforeAll(async () => {
  h = await createHarness({ CMS_CACHE_SECONDS: '30' });
  await ensureCmsSeed(h.db, h.env);
  await h.get('/api/airports'); // the stub airline's airports, for routes
  editor = await cmsUser('editor@accept.test', 'CONTENT_EDITOR');
  manager = await cmsUser('manager@accept.test', 'CONTENT_MANAGER');
  marketing = await cmsUser('marketing@accept.test', 'MARKETING_MANAGER');
  admin = await cmsUser('admin@accept.test', 'CMS_ADMIN');
});

afterAll(async () => {
  await h.close();
});

describe('Step 4 acceptance: write, preview, approve, publish, live', () => {
  it.each(JOURNEYS.map((j) => [`${j.type}: ${j.title}`, j] as const))('%s', async (_name, j) => {
    const author = j.author();
    // 1. The author creates it. Nobody else can see it yet.
    const c = await author.post('/entries', { type: j.type, title: j.title, data: j.data });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const { id, slug } = c.body.entry as { id: string; slug: string | null };
    if (j.type === 'hero') {
      const heroes = (await author.get('/entries?type=hero')).body.entries.map((e: { id: string }) => e.id);
      expect((await author.post('/entries/reorder', { type: 'hero', ids: [id, ...heroes.filter((x: string) => x !== id)] })).status).toBe(200);
    }
    expect(await j.shows(visitor, slug)).toBe(false);

    // 2. They preview it on the real site: the draft shows for them only.
    const preview = await previewAgent(author, j.previewPath(slug));
    expect(await j.shows(preview, slug)).toBe(true);
    expect(await j.shows(visitor, slug)).toBe(false);

    // 3. They can't publish or approve it themself; they submit it for review.
    expect((await author.post(`/entries/${id}/publish`)).status).toBe(403);
    expect((await author.post(`/entries/${id}/submit`)).status).toBe(200);
    expect((await author.post(`/entries/${id}/approve`)).status).toBe(403);
    expect(await j.shows(visitor, slug)).toBe(false);

    // 4. Someone else approves and publishes it.
    expect((await admin.post(`/entries/${id}/approve`)).status).toBe(200);
    const p = await admin.post(`/entries/${id}/publish`);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.entry).toMatchObject({ status: 'PUBLISHED', liveState: 'live' });

    // 5. It is on the consumer API, and every step is in the audit trail.
    expect(await j.shows(visitor, slug)).toBe(true);
    expect(await auditActions(id)).toEqual(expect.arrayContaining(['cms.entry.create', 'cms.entry.submit', 'cms.entry.approve', 'cms.entry.publish']));
  });

  it('a coupon: marketing writes it, someone else approves and publishes it, then it works at checkout', async () => {
    await db().insert(schema.pricingRules).values({ calc: 'FIXED', status: 'ACTIVE', publishedAt: new Date(), priority: 0, name: 'Flight fee', kind: 'SERVICE_FEE', value: 400, productType: 'FLIGHT' });
    const search = await supertest(h.app).post('/api/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(search.status).toBe(200);
    const check = (code: string) => supertest(h.app).post('/api/coupons/check').set(H).send({ code, flight: { outboundOfferId: search.body.outbound[0].offerId } });

    const code = `ACCEPT${randomUUID().slice(0, 4).toUpperCase()}`;
    const c = await marketing.post('/entries', { type: 'coupon', title: 'Winter NPR 200 off', data: { code, calc: 'FIXED', value: 200, budget: 5000, audience: 'EVERYONE', showOnOffersPage: true } });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const id = c.body.entry.id as string;
    const usable = async () => {
      const r = await check(code);
      return r.status === 200 && r.body.coupon?.code === code;
    };
    expect(await usable()).toBe(false);

    expect((await marketing.post(`/entries/${id}/publish`)).status).toBe(403);
    expect((await marketing.post(`/entries/${id}/submit`)).status).toBe(200);
    expect((await marketing.post(`/entries/${id}/approve`)).status).toBe(403); // not their own
    expect(await usable()).toBe(false);
    expect((await admin.post(`/entries/${id}/approve`)).status).toBe(200);
    expect((await admin.post(`/entries/${id}/publish`)).status).toBe(200);

    const ok = await check(code);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.coupon).toMatchObject({ code, discount: 200, priceAfter: ok.body.coupon.priceBefore - 200 });
    expect((await visitor('/offers')).body.offers.map((o: { code: string }) => o.code)).toContain(code);
    expect(await auditActions(id)).toEqual(expect.arrayContaining(['cms.entry.create', 'cms.entry.submit', 'cms.entry.approve', 'cms.entry.publish']));
  });
});
