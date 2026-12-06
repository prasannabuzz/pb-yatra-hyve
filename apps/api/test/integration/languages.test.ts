/**
 * 7.1 Languages: the language a request asks for, stored on bookings, customers and agency users, and used for
 * their emails; translated API errors (never for Operations); CMS content per language; hreflang and the sitemap.
 */
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '../../src/db/client';
import { bustCmsCache } from '../../src/modules/cms/cms-cache';
import { ensureCmsSeed } from '../../src/modules/cms/cms-seed';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
const NE = { ...H, 'X-YatraHyve-Lang': 'ne' };
const DEVANAGARI = /[ऀ-ॿ]/;
let h: Harness;

beforeAll(async () => {
  h = await createHarness({ PUBLIC_BUSINESS_URL: 'http://business.test' });
  await ensureCmsSeed(h.db, h.env);
});
afterAll(async () => h.close());

const mailsTo = (to: string) => h.mailer.sent.filter((m) => m.to === to);

describe('the request language', () => {
  it('translates API errors only when the site asks for a language', async () => {
    const en = await supertest(h.app).post('/api/flights/search').set(H).send({});
    expect(en.status).toBe(400);
    expect(en.body.error.message).toMatch(/^origin: Invalid input/);
    const ne = await supertest(h.app).post('/api/flights/search').set(NE).send({});
    expect(ne.body.error.message).toMatch(DEVANAGARI);
    // A browser asking for Nepali through Accept-Language (Operations, the CMS) still gets English.
    const al = await supertest(h.app).post('/api/flights/search').set(H).set('Accept-Language', 'ne-NP,ne;q=0.9').send({});
    expect(al.body.error.message).toBe(en.body.error.message);
  });
});

describe('customer bookings', () => {
  const book = async (headers: Record<string, string>, email: string) => {
    const s = await supertest(h.app).post('/api/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 });
    const r = await supertest(h.app)
      .post('/api/bookings')
      .set(headers)
      .set('Idempotency-Key', randomUUID())
      .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Sharma', gender: 'MALE', nationality: 'NP' }], contact: { name: 'Ram Sharma', email, phone: '9841000000' } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.booking.reference as string;
  };
  const heldMail = (email: string, ref: string) => waitFor(async () => mailsTo(email).find((m) => m.subject.includes(ref)), (m) => !!m);

  it('stores the booking’s language and emails the customer in it, with Nepali links', async () => {
    const ref = await book(NE, 'nepali@x.test');
    const [b] = await h.db.select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    expect(b.locale).toBe('ne');
    const mail = (await heldMail('nepali@x.test', ref))!;
    expect(mail.subject).toMatch(DEVANAGARI);
    expect(mail.text).toContain(`http://web.test/ne/manage?ref=${ref}`);
    expect(mail.html).toContain('lang="ne"');

    const enRef = await book(H, 'english@x.test');
    const enMail = (await heldMail('english@x.test', enRef))!;
    expect(enMail.subject).not.toMatch(DEVANAGARI);
    expect(enMail.text).toContain(`http://web.test/manage?ref=${enRef}`);
  });

  it('sends the English message when the translation is switched off, and nothing when English is off', async () => {
    const T = schema.notificationTemplates;
    const where = (locale: string) => and(eq(T.event, 'BOOKING_CONFIRMED'), eq(T.channel, 'EMAIL'), eq(T.locale, locale));
    await h.db.update(T).set({ enabled: false }).where(where('ne'));
    const ref = await book(NE, 'fallback@x.test');
    const mail = (await heldMail('fallback@x.test', ref))!;
    // All English: the template, the texts written in code (the time) and the links.
    expect(mail.subject + mail.text).not.toMatch(DEVANAGARI);
    expect(mail.subject).toContain('(Nepal time)');
    expect(mail.text).toContain(`http://web.test/manage?ref=${ref}`);

    await h.db.update(T).set({ enabled: true }).where(where('ne'));
    await h.db.update(T).set({ enabled: false }).where(where('en'));
    const off = await book(NE, 'off@x.test');
    await new Promise((r) => setTimeout(r, 300));
    expect(mailsTo('off@x.test').filter((m) => m.subject.includes(off))).toEqual([]);
    await h.db.update(T).set({ enabled: true }).where(where('en'));
  });
});

describe('customer accounts', () => {
  it('registers in the site’s language and follows the language the customer later uses', async () => {
    const a = supertest.agent(h.app);
    expect((await a.post('/api/auth/register').set(NE).send({ email: 'sita@x.test', password: 'customer-password-1', fullName: 'Sita Rai' })).status).toBe(201);
    const code = await waitFor(async () => mailsTo('sita@x.test'), (m) => m.length === 1);
    expect(code[0].subject).toMatch(DEVANAGARI);
    const lang = async () => (await h.db.select({ l: schema.users.language }).from(schema.users).where(eq(schema.users.email, 'sita@x.test')))[0].l;
    expect(await lang()).toBe('ne');
    // Operations and jobs send no language: nothing changes.
    await a.get('/api/auth/me').set(H);
    expect(await lang()).toBe('ne');
    await a.get('/api/auth/me').set({ ...H, 'X-YatraHyve-Lang': 'en' });
    expect(await lang()).toBe('en');
  });
});

describe('agency users', () => {
  it('keep their own language, change it from the portal, and get account emails in it', async () => {
    const p = supertest.agent(h.app);
    const reg = await p
      .post('/api/b2b/register')
      .set(NE)
      .send({
        agency: { legalName: 'Himal Treks Pvt. Ltd.', tradeName: 'Himal Treks', panVatNumber: '609999999', email: 'office@himal.test', phone: '+977 1 4410000', address: 'Thamel', city: 'Kathmandu', contactName: 'Pasang Sherpa' },
        user: { fullName: 'Pasang Sherpa', email: 'owner@himal.test', password: 'agency-password-1234' },
        acceptTerms: true,
      });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const me = await p.get('/api/b2b/auth/me');
    expect(me.body.user.language).toBe('ne');

    // A reset requested with no page language still follows the user's.
    expect((await supertest(h.app).post('/api/b2b/auth/password/forgot').set(H).send({ email: 'owner@himal.test' })).status).toBe(200);
    const reset = await waitFor(async () => mailsTo('owner@himal.test').filter((m) => /\b\d{6}\b/.test(m.subject + m.text)), (m) => m.length >= 1);
    expect(reset.at(-1)!.subject).toMatch(DEVANAGARI);

    expect((await p.put('/api/b2b/auth/me/language').set(H).send({ language: 'fr' })).status).toBe(400);
    const set = await p.put('/api/b2b/auth/me/language').set(H).send({ language: 'en' });
    expect(set.status).toBe(200);
    expect(set.body.user.language).toBe('en');
    expect((await h.db.select().from(schema.agencyUsers).where(eq(schema.agencyUsers.email, 'owner@himal.test')))[0].language).toBe('en');
    expect((await supertest(h.app).put('/api/b2b/auth/me/language').set(H).send({ language: 'ne' })).status).toBe(401);
  });
});

describe('CMS content per language', () => {
  const PW = 'cms-password-1234';
  let cms: ReturnType<typeof supertest.agent>;
  const post = (u: string, b: object = {}) => cms.post(`/api/cms/admin${u}`).set(H).send(b);
  const patch = (u: string, b: object) => cms.patch(`/api/cms/admin${u}`).set(H).send(b);

  beforeAll(async () => {
    await insertStaff(h.db, 'admin@lang.test', 'CMS_ADMIN', PW, 'CMS admin');
    cms = supertest.agent(h.app);
    expect((await cms.post('/api/cms/admin/auth/login').set(H).send({ email: 'admin@lang.test', password: PW })).status).toBe(200);
  });

  it('saves translations clean and sparse, publishes them, and falls back to English field by field', async () => {
    const c = await post('/entries', { type: 'page', title: 'Baggage rules', slug: 'baggage-rules', data: { body: '<p>Bags</p>', seo: { description: 'What you can bring on domestic flights in Nepal, cabin and checked.' } } });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const id = c.body.entry.id;
    expect((await patch(`/entries/${id}`, { translations: { fr: { title: 'Bagages' } } })).status).toBe(400);
    const u = await patch(`/entries/${id}`, { translations: { ne: { title: 'झोलाका नियम', data: { body: '<p>झोला</p><script>alert(1)</script>' } } } });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    expect(u.body.entry.translations.ne).toEqual({ title: 'झोलाका नियम', data: { body: '<p>झोला</p>' } });

    // Not live until published.
    expect((await supertest(h.app).get('/api/cms/pages/baggage-rules?lang=ne')).status).toBe(404);
    await post(`/entries/${id}/submit`);
    expect((await post(`/entries/${id}/approve`)).status).toBe(200);
    expect((await post(`/entries/${id}/publish`)).status).toBe(200);
    bustCmsCache();

    const ne = (await supertest(h.app).get('/api/cms/pages/baggage-rules?lang=ne')).body.page;
    expect(ne.title).toBe('झोलाका नियम');
    expect(ne.data.body).toBe('<p>झोला</p>');
    expect(ne.data.seo.description).toMatch(/^What you can bring/); // not translated: English
    const en = (await supertest(h.app).get('/api/cms/pages/baggage-rules')).body.page;
    expect(en.title).toBe('Baggage rules');
    expect(en.data.body).toBe('<p>Bags</p>');
  });

  it('gives each language its own canonical page, alternates and sitemap entries', async () => {
    const head = (await supertest(h.app).get('/api/cms/head').query({ path: '/ne/baggage-rules' })).text;
    expect(head).toContain('<title>झोलाका नियम · YatraHyve</title>');
    expect(head).toContain('<link rel="canonical" href="http://web.test/ne/baggage-rules" />');
    expect(head).toContain('hreflang="en" href="http://web.test/baggage-rules"');
    expect(head).toContain('hreflang="ne" href="http://web.test/ne/baggage-rules"');
    expect(head).toContain('hreflang="x-default" href="http://web.test/baggage-rules"');

    const map = (await supertest(h.app).get('/api/cms/sitemap.xml')).text;
    expect(map).toContain('<loc>http://web.test/ne/baggage-rules</loc>');
    expect(map).toContain('<loc>http://web.test/baggage-rules</loc>');
    const robots = (await supertest(h.app).get('/api/cms/robots.txt')).text;
    expect(robots).toContain('Disallow: /ne/checkout');
  });
});
