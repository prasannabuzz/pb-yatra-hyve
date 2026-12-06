import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '../../src/db/client';
import { bustCmsCache } from '../../src/modules/cms/cms-cache';
import { ensureCmsSeed } from '../../src/modules/cms/cms-seed';
import { createHarness, type Harness } from '../support/harness';
import { insertStaff } from '../support/staff';

/** 4.4: server-rendered meta tags and JSON-LD, robots.txt, the sitemap and the SEO overview. */

let h: Harness;
const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yatrahyve-media-'));
const PASSWORD = 'cms-password-1234';
const BASE = 'http://web.test';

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

const head = async (p: string) => {
  const r = await supertest(h.app).get('/api/cms/head').query({ path: p });
  expect(r.status).toBe(200);
  return r.text;
};
const meta = async (p: string) => (await supertest(h.app).get('/api/cms/head').query({ path: p, format: 'json' })).body.meta;
const ld = (html: string) => [...html.matchAll(/<script type="application\/ld\+json" data-seo-ld>(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));
const types = (html: string) => ld(html).map((x) => x['@type']);

let admin: Client, editor: Client, seoManager: Client;

async function goLive(id: string) {
  await admin.post(`/entries/${id}/submit`);
  expect((await admin.post(`/entries/${id}/approve`)).status).toBe(200);
  const r = await admin.post(`/entries/${id}/publish`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  bustCmsCache();
  return r.body.entry;
}

beforeAll(async () => {
  h = await createHarness({ MEDIA_STORAGE_DIR: mediaDir });
  await ensureCmsSeed(h.db, h.env);
  await h.get('/api/airports');
  admin = await cmsUser('admin@seo.test', 'CMS_ADMIN');
  editor = await cmsUser('editor@seo.test', 'CONTENT_EDITOR');
  seoManager = await cmsUser('seo@seo.test', 'SEO_MANAGER');
});

afterAll(async () => {
  await h.close();
  fs.rmSync(mediaDir, { recursive: true, force: true });
});

describe('server-rendered meta tags', () => {
  it('gives the homepage its title, canonical URL, Open Graph tags and Organization + WebSite data', async () => {
    const html = await head('/');
    expect(html).toContain('<title>YatraHyve — Flights across Nepal</title>');
    expect(html).toContain(`<link rel="canonical" href="${BASE}/" />`);
    expect(html).toContain('<meta property="og:type" content="website" />');
    expect(html).toContain(`<meta property="og:url" content="${BASE}/" />`);
    expect(html).toMatch(/<meta name="description" content="[^"]{20,}" \/>/);
    expect(html).not.toContain('name="robots"');
    expect(types(html)).toEqual(['TravelAgency', 'WebSite']);
    expect(ld(html)[0]).toMatchObject({ '@context': 'https://schema.org', name: expect.any(String), url: `${BASE}/` });
  });

  it('describes a destination page as a TouristDestination with breadcrumbs', async () => {
    const html = await head('/destinations/pokhara/');
    expect(html).toMatch(/<title>Pokhara[^<]*<\/title>/);
    expect(html).toContain(`<link rel="canonical" href="${BASE}/destinations/pokhara" />`);
    const [place, crumbs] = ld(html);
    expect(place).toMatchObject({ '@type': 'TouristDestination', name: 'Pokhara', url: `${BASE}/destinations/pokhara`, address: { addressCountry: 'Nepal', addressLocality: 'Pokhara' } });
    expect(crumbs.itemListElement.map((i: any) => [i.position, i.name, i.item])).toEqual([
      [1, 'Home', `${BASE}/`],
      [2, 'Destinations', `${BASE}/destinations`],
      [3, 'Pokhara', `${BASE}/destinations/pokhara`],
    ]);
  });

  it('marks up articles, with the canonical URL under the right section', async () => {
    // A guide opened under /blog/ is still canonical under /inspiration/.
    const html = await head('/blog/sunrise-over-the-annapurnas');
    expect(html).toContain(`<link rel="canonical" href="${BASE}/inspiration/sunrise-over-the-annapurnas" />`);
    expect(html).toContain('<meta property="og:type" content="article" />');
    const [article, crumbs] = ld(html);
    expect(article).toMatchObject({ '@type': 'Article', mainEntityOfPage: `${BASE}/inspiration/sunrise-over-the-annapurnas`, publisher: { '@id': `${BASE}/#organization` } });
    expect(article.headline).toBeTruthy();
    expect(crumbs.itemListElement[1]).toMatchObject({ name: 'Travel inspiration', item: `${BASE}/inspiration` });
  });

  it('turns the FAQ library and the Help centre into FAQPage data', async () => {
    const faqs = ld(await head('/faqs'));
    expect(faqs.map((x) => x['@type'])).toEqual(['FAQPage', 'BreadcrumbList']);
    expect(faqs[0].mainEntity.length).toBeGreaterThanOrEqual(6);
    expect(faqs[0].mainEntity[0]).toMatchObject({ '@type': 'Question', name: expect.any(String), acceptedAnswer: { '@type': 'Answer', text: expect.any(String) } });
    expect(types(await head('/help'))).toEqual(['FAQPage']);
  });

  it('keeps private pages, search results and unknown or unpublished addresses out of search engines', async () => {
    for (const p of ['/checkout', '/booking/ABC123', '/account', '/cms-preview']) {
      const html = await head(p);
      expect(html, p).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(ld(html), p).toEqual([]);
    }
    expect(await head('/flights?origin=KTM&destination=PKR')).toContain('<meta name="robots" content="noindex, follow" />');
    for (const p of ['/no-such-page', '/destinations/nepalgunj', '/inspiration/nope', '/a/b/c']) {
      const m = await meta(p);
      expect(m, p).toMatchObject({ title: 'Page not found · YatraHyve', robots: 'noindex, follow', notFound: true });
    }
    // Paths that can't be pages at all are answered, never an error.
    expect((await supertest(h.app).get('/api/cms/head').query({ path: '/%E0%A4%A' })).status).toBe(200);
  });

  it('uses the entry’s own SEO fields, and escapes everything it writes', async () => {
    const png = await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#0B5D5B' } }).png().toBuffer();
    const up = await editor.agent.post('/api/cms/admin/media?alt=Share&folder=pages').set('X-Requested-With', 'yatrahyve').set('X-File-Name', 'share.png').set('Content-Type', 'image/png').send(png);
    expect(up.status).toBe(201);
    const c = await editor.post('/entries', {
      type: 'page',
      title: 'Fares & "deals" </script><b>',
      slug: 'fares-and-deals',
      data: { body: '<p>Fares</p>', imageId: up.body.media.id, faqItems: [{ q: 'Is it </script> safe?', a: 'Yes <b>it</b> is.' }], seo: { description: 'Domestic fares across Nepal, every tax shown up front, with no booking fee added at the end.', ogImageId: up.body.media.id } },
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(await meta('/fares-and-deals')).toMatchObject({ notFound: true }); // drafts never show
    await goLive(c.body.entry.id);
    const html = await head('/fares-and-deals');
    // Titles are plain text (tags are stripped on save); what's left is escaped.
    expect(html).toContain('<title>Fares &amp; &quot;deals&quot; · YatraHyve</title>');
    expect(html).toContain('content="Domestic fares across Nepal, every tax shown up front, with no booking fee added at the end."');
    expect(html).toMatch(new RegExp(`<meta property="og:image" content="${BASE}/api/cms/media/file/[^"]+\\.webp" />`));
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    // Only the closing tags the renderer wrote itself.
    expect(html.match(/<\/script>/g)).toHaveLength(ld(html).length);
    expect(ld(html)[0].mainEntity[0]).toMatchObject({ name: expect.stringMatching(/^Is it .*safe\?$/), acceptedAnswer: { text: 'Yes it is.' } });
  });
});

describe('robots.txt and site SEO settings', () => {
  it('keeps crawlers out of private pages and points them at the sitemap', async () => {
    const r = await supertest(h.app).get('/api/cms/robots.txt');
    expect(r.status).toBe(200);
    expect(r.type).toBe('text/plain');
    expect(r.text).toContain('User-agent: *\nDisallow: /checkout\n');
    expect(r.text).toContain('Disallow: /booking/');
    expect(r.text).not.toMatch(/^Disallow: \/$/m);
    expect(r.text).toContain(`Sitemap: ${BASE}/sitemap.xml`);
  });

  it('lets SEO managers add rules and handles, and refuses anything else', async () => {
    expect((await editor.get('/seo/settings')).status).toBe(403);
    expect((await editor.patch('/seo/settings', { robotsExtra: 'Disallow: /x' })).status).toBe(403);
    expect((await seoManager.patch('/seo/settings', { robotsExtra: '<html>oops</html>' })).status).toBe(400);
    expect((await seoManager.patch('/seo/settings', { twitterSite: 'not a handle' })).status).toBe(400);
    const ok = await seoManager.patch('/seo/settings', { robotsExtra: '# Slow down the busy bot\nUser-agent: BusyBot\nCrawl-delay: 10', twitterSite: '@yatrahyve' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.robotsTxt).toContain('User-agent: BusyBot\nCrawl-delay: 10');
    expect((await supertest(h.app).get('/api/cms/robots.txt')).text).toContain('User-agent: BusyBot');
    expect(await head('/')).toContain('<meta name="twitter:site" content="@yatrahyve" />');
    const [log] = await h.db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'cms.seo.settings.update')));
    expect(log?.metadata).toMatchObject({ changed: ['robotsExtra', 'twitterSite'] });
  });

  it('closes the whole site to search engines when indexing is off', async () => {
    expect((await seoManager.patch('/seo/settings', { allowIndexing: false })).status).toBe(200);
    expect((await supertest(h.app).get('/api/cms/robots.txt')).text).toMatch(/^Disallow: \/$/m);
    const html = await head('/destinations/pokhara');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(ld(html)).toEqual([]);
    expect((await supertest(h.app).get('/api/cms/sitemap.xml')).text).not.toContain('<url>');
    expect((await supertest(h.app).get('/api/cms/site')).body.settings).toMatchObject({ allowIndexing: false, twitterSite: '@yatrahyve' });
    expect((await (await seoManager.get('/seo')).body.site.checks).join(' ')).toMatch(/closed to search engines/);

    expect((await seoManager.patch('/seo/settings', { allowIndexing: true })).status).toBe(200);
    bustCmsCache();
    expect((await supertest(h.app).get('/api/cms/sitemap.xml')).text).toContain('<url>');
  });
});

describe('sitemap', () => {
  it('lists destinations, articles, pages and their images, and leaves out entries pointing elsewhere', async () => {
    bustCmsCache();
    const map = (await supertest(h.app).get('/api/cms/sitemap.xml')).text;
    expect(map).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(map).toContain(`<loc>${BASE}/destinations/pokhara</loc>`);
    expect(map).toContain(`<loc>${BASE}/inspiration/sunrise-over-the-annapurnas</loc>`);
    expect(map).toContain(`<loc>${BASE}/help</loc>`);
    expect(map).toMatch(new RegExp(`<loc>${BASE}/fares-and-deals</loc><lastmod>[\\d-]+</lastmod><priority>0.5</priority>(<xhtml:link [^>]+/>)*<image:image><image:loc>${BASE}/api/cms/media/file/`));
    const page = (await admin.get('/seo')).body.items.find((i: any) => i.slug === 'privacy-policy');
    expect((await admin.patch(`/seo/${page.id}`, { seo: { ...page.seo, canonicalUrl: '/terms-and-conditions' }, version: page.version })).status).toBe(200);
    await goLive(page.id);
    expect((await supertest(h.app).get('/api/cms/sitemap.xml')).text).not.toContain('/privacy-policy<');
    expect(await head('/privacy-policy')).toContain(`<link rel="canonical" href="${BASE}/terms-and-conditions" />`);
  });
});

describe('SEO overview', () => {
  it('flags what each page is missing and what the site is missing', async () => {
    const r = await seoManager.get('/seo');
    expect(r.status).toBe(200);
    const items = r.body.items as any[];
    expect(new Set(items.map((i) => i.type))).toEqual(new Set(['page', 'article', 'destination', 'homepage']));
    const privacy = items.find((i) => i.slug === 'privacy-policy');
    expect(privacy.path).toBe('/privacy-policy');
    expect(privacy.issues).toContain('Canonical points elsewhere');
    const fares = items.find((i) => i.slug === 'fares-and-deals');
    expect(fares.issues).not.toContain('No social image');
    expect(fares.issues).not.toContain('No meta description');
    expect(r.body.site.checks.join(' ')).toMatch(/No default social sharing image/);
    expect(r.body.site.checks.join(' ')).toMatch(/isn't https/);
  });

  it('spots duplicate titles and descriptions', async () => {
    const make = async (slug: string) =>
      (await editor.post('/entries', { type: 'page', title: `Twin ${slug}`, slug, data: { body: '<p>x</p>', seo: { title: 'Same title for both', description: 'Same description for both pages, long enough to pass the length check.' } } })).body.entry;
    await make('twin-one');
    await make('twin-two');
    const items = (await seoManager.get('/seo')).body.items as any[];
    for (const slug of ['twin-one', 'twin-two']) expect(items.find((i) => i.slug === slug).issues).toEqual(expect.arrayContaining(['Duplicate title', 'Duplicate description']));
  });
});
