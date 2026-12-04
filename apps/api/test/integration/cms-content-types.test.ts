import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAQ_CATEGORIES } from '@yatrahyve/shared';
import { schema } from '../../src/db/client';
import { bustCmsCache } from '../../src/modules/cms/cms-cache';
import { ensureCmsSeed, upgradeTo43 } from '../../src/modules/cms/cms-seed';
import { createHarness, type Harness } from '../support/harness';
import { insertStaff } from '../support/staff';

/** 4.3: destinations with their own pages, blog posts, FAQs as their own type, seasonal and recommended sections. */

let h: Harness;
const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yatrahyve-media-'));
const PASSWORD = 'cms-password-1234';

type Agent = ReturnType<typeof supertest.agent>;
interface Client {
  agent: Agent;
  get: (u: string) => supertest.Test;
  post: (u: string, b?: object) => supertest.Test;
  patch: (u: string, b?: object) => supertest.Test;
}

async function cmsUser(email: string, role: string): Promise<Client> {
  await insertStaff(h.db, email, role, PASSWORD, `${role} user`);
  const agent = supertest.agent(h.app);
  expect((await agent.post('/api/cms/admin/auth/login').set('X-Requested-With', 'yatrahyve').send({ email, password: PASSWORD })).status).toBe(200);
  return {
    agent,
    get: (u) => agent.get(`/api/cms/admin${u}`),
    post: (u, b = {}) => agent.post(`/api/cms/admin${u}`).set('X-Requested-With', 'yatrahyve').send(b),
    patch: (u, b = {}) => agent.patch(`/api/cms/admin${u}`).set('X-Requested-With', 'yatrahyve').send(b),
  };
}

const pub = (u: string) => {
  bustCmsCache();
  return supertest(h.app).get(`/api/cms${u}`);
};

let admin: Client, editor: Client, marketing: Client;

/** Submit, approve and publish as the CMS admin. */
async function goLive(id: string) {
  await admin.post(`/entries/${id}/submit`);
  expect((await admin.post(`/entries/${id}/approve`)).status).toBe(200);
  const r = await admin.post(`/entries/${id}/publish`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.entry;
}

beforeAll(async () => {
  h = await createHarness({ MEDIA_STORAGE_DIR: mediaDir });
  await ensureCmsSeed(h.db, h.env);
  await h.get('/api/airports');
  admin = await cmsUser('admin@types.test', 'CMS_ADMIN');
  editor = await cmsUser('editor@types.test', 'CONTENT_EDITOR');
  marketing = await cmsUser('marketing@types.test', 'MARKETING_MANAGER');
});

afterAll(async () => {
  await h.close();
  fs.rmSync(mediaDir, { recursive: true, force: true });
});

describe('destinations', () => {
  it('seeds a page for every launch destination, with its guides and flight routes', async () => {
    const list = await pub('/destinations');
    expect(list.status).toBe(200);
    expect(list.body.destinations.map((d: any) => d.slug)).toEqual(['pokhara', 'bhairahawa', 'bharatpur', 'biratnagar', 'tumlingtar', 'janakpur']);
    const page = await pub('/destinations/pokhara');
    expect(page.status).toBe(200);
    expect(page.body.destination).toMatchObject({ title: 'Pokhara', data: { country: 'Nepal', airportCode: 'PKR' } });
    expect(page.body.guides.map((a: any) => a.slug)).toEqual(['sunrise-over-the-annapurnas']);
    expect(page.body.guides[0].data).toMatchObject({ body: '', format: 'GUIDE' });
    expect(page.body.routes.map((r: any) => `${r.data.origin}-${r.data.destination}`)).toEqual(['KTM-PKR']);
    expect(page.body.more).toHaveLength(3);
    expect(page.body.more.map((d: any) => d.slug)).not.toContain('pokhara');
    // Drafts (Nepalgunj, Bhadrapur at launch) and unknown slugs have no page.
    expect((await pub('/destinations/nepalgunj')).status).toBe(404);
    expect((await pub('/destinations/atlantis')).status).toBe(404);
  });

  it('saves the full destination: place, page text, gallery, popularity and SEO', async () => {
    const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#23573A' } }).png().toBuffer();
    const up = await editor.agent.post('/api/cms/admin/media?alt=Rhino%20at%20dawn&folder=destinations').set('X-Requested-With', 'yatrahyve').set('X-File-Name', 'rhino.png').set('Content-Type', 'image/png').send(png);
    expect(up.status).toBe(201);
    const c = await editor.post('/entries', {
      type: 'destination',
      title: 'Chitwan',
      data: {
        airportCode: 'BHR',
        region: 'Bagmati',
        city: 'Sauraha',
        description: 'Rhinos, river safaris and Tharu villages',
        body: '<p>Jungle walks at dawn.</p><script>alert(1)</script>',
        gallery: [{ imageId: up.body.media.id, caption: 'Rhino at dawn' }],
        popularity: 90,
        seo: { title: 'Chitwan National Park travel guide' },
      },
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body.entry.slug).toBe('chitwan');
    expect(c.body.entry.data).toMatchObject({ country: 'Nepal', city: 'Sauraha', popularity: 90, body: '<p>Jungle walks at dawn.</p>' });
    expect((await pub('/destinations/chitwan')).status).toBe(404); // a draft is never public
    await goLive(c.body.entry.id);

    const page = await pub('/destinations/chitwan');
    expect(page.body.destination.data.gallery).toEqual([{ image: expect.objectContaining({ id: up.body.media.id, alt: 'Rhino at dawn' }), caption: 'Rhino at dawn' }]);
    // Most popular first after the featured one; lists leave out the page text and gallery.
    const list = (await pub('/destinations')).body.destinations;
    expect(list.slice(0, 2).map((d: any) => d.slug)).toEqual(['pokhara', 'chitwan']);
    expect(list[1].data).toMatchObject({ body: '', gallery: [] });
    expect((await pub('/homepage')).body.destinations[1].slug).toBe('chitwan');
  });

  it('refuses bad destination data and duplicate URLs', async () => {
    const bad = await editor.post('/entries', { type: 'destination', title: 'Rara', data: { popularity: 150, gallery: Array.from({ length: 13 }, () => ({ imageId: '00000000-0000-4000-8000-000000000000' })) } });
    expect(bad.status).toBe(400);
    expect((await editor.post('/entries', { type: 'destination', title: 'Pokhara again', slug: 'pokhara', data: {} })).status).toBe(409);
    // /destinations belongs to the site, so a page can't take it.
    expect((await editor.post('/entries', { type: 'page', title: 'Destinations', slug: 'destinations', data: { body: '<p>x</p>' } })).status).toBe(400);
  });

  it('is listed in the SEO overview and the sitemap', async () => {
    const seo = (await admin.get('/seo')).body.items;
    expect(seo.some((i: any) => i.type === 'destination' && i.slug === 'chitwan')).toBe(true);
    const map = await supertest(h.app).get('/api/cms/sitemap.xml');
    expect(map.text).toContain('/destinations</loc>');
    expect(map.text).toContain('/destinations/chitwan</loc>');
    expect(map.text).not.toContain('/destinations/nepalgunj</loc>');
  });
});

describe('blog posts alongside guides and articles', () => {
  it('lists blog posts on their own and keeps them off /inspiration', async () => {
    const c = await editor.post('/entries', { type: 'article', title: 'Behind the scenes at YatraHyve', data: { format: 'BLOG', category: 'Travel News', body: '<p>How we check fares.</p>', author: 'Team' } });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body.entry.data.format).toBe('BLOG');
    await goLive(c.body.entry.id);

    const blog = await pub('/articles?format=BLOG');
    expect(blog.body.articles.map((a: any) => a.slug)).toEqual(['behind-the-scenes-at-yatrahyve']);
    const inspiration = await pub('/articles?excludeBlog=1');
    expect(inspiration.body.articles.map((a: any) => a.slug)).not.toContain('behind-the-scenes-at-yatrahyve');
    expect(inspiration.body.total).toBe(4);
    // Articles saved before 4.3 have no format: guide categories read as guides, the rest as articles.
    const formats = Object.fromEntries(inspiration.body.articles.map((a: any) => [a.slug, a.data.format]));
    expect(formats['sunrise-over-the-annapurnas']).toBe('GUIDE');
    expect(Object.values(formats)).toContain('ARTICLE');
    expect((await pub('/articles/behind-the-scenes-at-yatrahyve')).body.article.data.format).toBe('BLOG');
    expect((await pub('/articles?format=VLOG')).status).toBe(400);

    const map = await supertest(h.app).get('/api/cms/sitemap.xml');
    expect(map.text).toContain('/blog</loc>');
    expect(map.text).toContain('/blog/behind-the-scenes-at-yatrahyve</loc>');
    expect(map.text).not.toContain('/inspiration/behind-the-scenes-at-yatrahyve');
  });
});

describe('FAQs', () => {
  it('serves the launch FAQs grouped by category, and the Help centre subset', async () => {
    const all = await pub('/faqs');
    expect(all.body.total).toBe(6);
    const order = all.body.groups.map((g: any) => g.category);
    expect(order).toEqual([...order].sort((a, b) => FAQ_CATEGORIES.indexOf(a) - FAQ_CATEGORIES.indexOf(b)));
    expect(all.body.groups.find((g: any) => g.category === 'Tickets & check-in').items.map((f: any) => f.q)).toEqual(['What ID do I need at the airport?', 'When should I reach the airport?']);
    expect((await pub('/faqs?help=1')).body.total).toBe(6);
  });

  it('lets page editors manage FAQs, validates them, and keeps drafts private', async () => {
    expect((await marketing.post('/entries', { type: 'faq', title: 'Can I pay by card?', data: { answer: 'Yes', category: 'Payments' } })).status).toBe(403);
    expect((await editor.post('/entries', { type: 'faq', title: 'Can I pay by card?', data: { answer: '', category: 'Payments' } })).status).toBe(400);
    expect((await editor.post('/entries', { type: 'faq', title: 'Can I pay by card?', data: { answer: 'Yes', category: 'Billing' } })).status).toBe(400);
    const c = await editor.post('/entries', { type: 'faq', title: 'Which payment methods can I use?', data: { answer: '<b>Cards</b> and wallets shown at checkout.', category: 'Payments' } });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body.entry.slug).toBeNull();
    expect(c.body.entry.data).toEqual({ answer: 'Cards and wallets shown at checkout.', category: 'Payments', showInHelp: false });
    expect((await pub('/faqs')).body.total).toBe(6);
    await goLive(c.body.entry.id);
    const all = await pub('/faqs');
    expect(all.body.groups.find((g: any) => g.category === 'Payments').items).toEqual([expect.objectContaining({ q: 'Which payment methods can I use?', showInHelp: false })]);
    // Not marked for the Help centre, so only on the FAQs page.
    expect((await pub('/faqs?help=1')).body.total).toBe(6);
  });
});

describe('homepage sections', () => {
  it('has seasonal campaign and recommended trips sections', async () => {
    const home = (await pub('/homepage')).body;
    expect(home.layout.sections.map((s: any) => s.key)).toEqual(expect.arrayContaining(['seasonal', 'recommended']));
  });

  it('shows a seasonal campaign and recommended routes', async () => {
    const p = await marketing.post('/entries', { type: 'promotion', title: 'Fly home for Dashain', data: { placement: 'HOME_SEASONAL', description: 'Seats go fast in October. Book early.', ctaLabel: 'Search flights', ctaHref: '/' } });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    await goLive(p.body.entry.id);
    const route = (await admin.get('/entries?type=route')).body.entries.find((e: any) => e.data.origin === 'KTM' && e.data.destination === 'PKR' && e.data.product === 'FLIGHT');
    const u = await admin.patch(`/entries/${route.id}`, { data: { ...route.data, recommended: true, badge: 'Festival pick' }, version: route.version });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    await goLive(route.id);

    const home = (await pub('/homepage')).body;
    expect(home.promotions.find((x: any) => x.data.placement === 'HOME_SEASONAL')?.title).toBe('Fly home for Dashain');
    expect(home.routes.filter((r: any) => r.data.recommended).map((r: any) => r.data.badge)).toEqual(['Festival pick']);
    const now = (await admin.get(`/entries/${route.id}`)).body.entry;
    expect((await admin.patch(`/entries/${route.id}`, { data: { ...route.data, recommended: true, badge: 'x'.repeat(31) }, version: now.version })).status).toBe(400);
  });
});

describe('upgrade of content saved before 4.3', () => {
  let old: Harness;
  afterAll(async () => old?.close());

  it('gives destinations URLs and turns the FAQs page questions into FAQ entries, once', async () => {
    old = await createHarness();
    const e = schema.cmsEntries;
    const dest = { airportCode: 'PKR', region: 'Gandaki', description: 'Lakes', imageId: null, featured: true };
    await old.db.insert(e).values([
      { type: 'destination', title: 'Pokhara', status: 'PUBLISHED', data: dest, publishedData: dest, publishedTitle: 'Pokhara', publishedAt: new Date() },
      { type: 'destination', title: 'Pokhara', status: 'DRAFT', data: dest },
    ]);
    const faqs = { body: '<p>FAQ</p>', imageId: null, faqItems: [{ q: 'Is it safe?', a: 'Yes.' }, { q: 'Can I change dates?', a: 'Ask us.' }] };
    await old.db.insert(e).values({ type: 'page', slug: 'faqs', publishedSlug: 'faqs', title: 'FAQs', status: 'PUBLISHED', data: faqs, publishedData: faqs, publishedTitle: 'FAQs', publishedAt: new Date() });

    await upgradeTo43(old.db);
    const ds = await old.db.select().from(e).where(eq(e.type, 'destination'));
    expect(ds.map((d) => d.slug).sort()).toEqual(['pokhara', 'pokhara-2']);
    expect(ds.find((d) => d.status === 'PUBLISHED')?.publishedSlug).toBe('pokhara');
    expect(ds.find((d) => d.status === 'DRAFT')?.publishedSlug).toBeNull();
    const made = await old.db.select().from(e).where(eq(e.type, 'faq'));
    expect(made.map((f) => [f.title, f.status, f.displayOrder, (f.publishedData as any)?.category])).toEqual([
      ['Is it safe?', 'PUBLISHED', 0, 'General'],
      ['Can I change dates?', 'PUBLISHED', 1, 'General'],
    ]);
    const [page] = await old.db.select().from(e).where(and(eq(e.type, 'page'), eq(e.slug, 'faqs')));
    expect(page.publishedData).toMatchObject({ faqItems: [], showFaqLibrary: true, body: '<p>FAQ</p>' });
    const history = await old.db.select().from(schema.cmsEntryVersions).where(eq(schema.cmsEntryVersions.entryId, page.id));
    expect(history.map((v) => v.note)).toEqual([expect.stringMatching(/Upgrade 4\.3/)]);

    // Once only: running again changes nothing.
    await old.db.update(e).set({ slug: null }).where(eq(e.id, ds[0].id));
    await upgradeTo43(old.db);
    expect((await old.db.select().from(e).where(eq(e.id, ds[0].id)))[0].slug).toBeNull();
    expect(await old.db.select().from(e).where(eq(e.type, 'faq'))).toHaveLength(2);
  });
});
