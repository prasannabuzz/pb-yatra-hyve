import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { templateProblem } from '@yatrahyve/shared';
import { schema } from '../../src/db/client';
import { ensureCmsSeed } from '../../src/modules/cms/cms-seed';
import { deliverOutbox, notify } from '../../src/modules/notifications/notification.service';
import { unsubscribeToken } from '../../src/modules/marketing/consent.service';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff } from '../support/staff';

/** 4.5: marketing consent, unsubscribe, the suppression list and email campaigns sent through the outbox. */

let h: Harness;
const PASSWORD = 'cms-password-1234';

type Agent = ReturnType<typeof supertest.agent>;
interface Client {
  agent: Agent;
  get: (u: string) => supertest.Test;
  post: (u: string, b?: object) => supertest.Test;
  patch: (u: string, b?: object) => supertest.Test;
  del: (u: string) => supertest.Test;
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
    del: (u) => agent.delete(`/api/cms/admin${u}`).set('X-Requested-With', 'yatrahyve'),
  };
}

/** Register a customer; returns their signed-in agent and id. */
async function customer(email: string, marketingConsent?: boolean) {
  const agent = supertest.agent(h.app);
  const r = await agent.post('/api/auth/register').set('X-Requested-With', 'yatrahyve').send({ email, password: 'customer-pass-1234', fullName: `Customer ${email.split('@')[0]}`, ...(marketingConsent === undefined ? {} : { marketingConsent }) });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { agent, id: r.body.user.id as string, put: (b: object) => agent.put('/api/me/marketing').set('X-Requested-With', 'yatrahyve').send(b) };
}

const consentLog = (userId: string) => h.db.select().from(schema.marketingConsentLog).where(eq(schema.marketingConsentLog.userId, userId));
const suppressed = async (email: string) => (await h.db.select().from(schema.marketingSuppressions).where(eq(schema.marketingSuppressions.email, email)))[0] ?? null;
const campaignMail = (to: string) => h.mailer.sent.filter((m) => m.to === to && m.headers?.['List-Unsubscribe']);

let admin: Client, marketing: Client, editor: Client;
const DATA = { subject: 'Dashain fares to Pokhara', body: 'Fly home for Dashain.\n\nSeats to Pokhara from NPR 4,500 <b>this week</b>.', ctaLabel: 'See offers', ctaUrl: '/offers', audience: 'ALL' };

async function approved(title: string, data: object = DATA) {
  const c = await marketing.post('/entries', { type: 'campaign', title, data });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const id = c.body.entry.id as string;
  expect((await marketing.post(`/entries/${id}/submit`)).status).toBe(200);
  expect((await admin.post(`/entries/${id}/approve`)).status).toBe(200);
  return id;
}

beforeAll(async () => {
  h = await createHarness({ CAMPAIGN_BATCH_SIZE: '2', CAMPAIGN_BATCH_SECONDS: '0' });
  await ensureCmsSeed(h.db, h.env);
  admin = await cmsUser('admin@mkt.test', 'CMS_ADMIN');
  marketing = await cmsUser('marketing@mkt.test', 'MARKETING_MANAGER');
  editor = await cmsUser('editor@mkt.test', 'CONTENT_EDITOR');
});

afterAll(async () => {
  await h.close();
});

describe('consent', () => {
  it('is off unless the customer ticks the box at registration, and is logged with the wording when they do', async () => {
    const no = await customer('no@mkt.test');
    expect((await no.agent.get('/api/me/marketing')).body).toMatchObject({ marketingConsent: false, consentedAt: null, wording: expect.stringContaining('unsubscribe') });
    expect(await consentLog(no.id)).toEqual([]);
    expect(await suppressed('no@mkt.test')).toBeNull(); // not ticking the box isn't an unsubscribe

    const yes = await customer('yes@mkt.test', true);
    expect((await yes.agent.get('/api/me/marketing')).body.marketingConsent).toBe(true);
    expect(await consentLog(yes.id)).toEqual([expect.objectContaining({ granted: true, source: 'REGISTRATION', wording: '2026-12' })]);
  });

  it('can be changed in the account, and opting out suppresses the address until the customer opts in again', async () => {
    const c = await customer('account@mkt.test');
    expect((await c.agent.put('/api/me/marketing').send({ marketingConsent: true })).status).toBe(403); // CSRF header required
    expect((await c.put({ marketingConsent: true })).body.marketingConsent).toBe(true);
    expect((await c.put({ marketingConsent: true })).status).toBe(200); // no change, no new log row
    expect((await c.put({ marketingConsent: false })).body.marketingConsent).toBe(false);
    expect(await suppressed('account@mkt.test')).toMatchObject({ reason: 'UNSUBSCRIBED' });
    expect((await c.put({ marketingConsent: true })).body.marketingConsent).toBe(true);
    expect(await suppressed('account@mkt.test')).toBeNull();
    expect((await consentLog(c.id)).map((l) => [l.granted, l.source])).toEqual([
      [true, 'ACCOUNT'],
      [false, 'ACCOUNT'],
      [true, 'ACCOUNT'],
    ]);
    const audits = await h.db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.entityId, c.id), eq(schema.auditLogs.action, 'customer.marketing.opt_out')));
    expect(audits).toHaveLength(1);
    expect((await supertest(h.app).get('/api/me/marketing')).status).toBe(401);
  });

  it('only lifts the customer’s own unsubscribe, never a block staff or a bounce put there', async () => {
    const c = await customer('blocked@mkt.test');
    expect((await marketing.post('/marketing/suppressions', { email: 'Blocked@mkt.test', reason: 'BOUNCED' })).status).toBe(201);
    await c.put({ marketingConsent: true });
    expect(await suppressed('blocked@mkt.test')).toMatchObject({ reason: 'BOUNCED' });
  });
});

describe('suppression list', () => {
  it('is managed by marketing, audited, and won’t undo a customer’s unsubscribe', async () => {
    expect((await editor.get('/marketing/suppressions')).status).toBe(403);
    expect((await editor.post('/marketing/suppressions', { email: 'x@mkt.test' })).status).toBe(403);
    expect((await marketing.post('/marketing/suppressions', { email: 'manual@mkt.test', note: 'Asked by phone' })).status).toBe(201);
    expect((await marketing.post('/marketing/suppressions', { email: 'manual@mkt.test' })).status).toBe(409);
    const list = (await marketing.get('/marketing/suppressions?q=manual')).body;
    expect(list).toMatchObject({ total: 1, items: [{ email: 'manual@mkt.test', reason: 'MANUAL', note: 'Asked by phone', createdByName: expect.any(String) }] });
    expect((await marketing.del('/marketing/suppressions/manual@mkt.test')).status).toBe(200);
    // account@mkt.test opted out and back in above; make an unsubscribed one.
    const c = await customer('gone@mkt.test', true);
    await c.put({ marketingConsent: false });
    expect((await marketing.del('/marketing/suppressions/gone@mkt.test')).status).toBe(403);
    const audits = await h.db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'cms.marketing.suppression.add'));
    expect(audits.length).toBeGreaterThanOrEqual(2);
  });
});

describe('campaigns', () => {
  let entryId: string;

  it('belongs to marketing, validates its content and previews the email', async () => {
    expect((await editor.post('/entries', { type: 'campaign', title: 'Nope', data: DATA })).status).toBe(403);
    expect((await marketing.post('/entries', { type: 'campaign', title: 'Bad', data: { ...DATA, ctaUrl: 'javascript:alert(1)' } })).status).toBe(400);
    expect((await marketing.post('/entries', { type: 'campaign', title: 'Bad', data: { ...DATA, subject: '' } })).status).toBe(400);
    const p = await marketing.post('/campaigns/preview', { data: DATA });
    expect(p.status).toBe(200);
    expect(p.body.subject).toBe('Dashain fares to Pokhara');
    expect(p.body.text).toContain('Namaste Sita Rai');
    expect(p.body.text).toContain('See offers: http://web.test/offers');
    expect(p.body.text).not.toContain('<b>'); // tags stripped on save/preview
    expect(p.body.html).toContain('agreed to offers and news');
    // yes, account, blocked-but-bounced (suppressed) → yes and account count; blocked doesn't.
    expect((await marketing.get('/campaigns/audience?audience=ALL')).body.count).toBe(2);
    expect((await marketing.get('/campaigns/audience?audience=BOOKED')).body.count).toBe(0);
  });

  it('can’t be sent without approval, then goes once to consenting customers in batches, with one-click unsubscribe', async () => {
    // Two more consenting customers: four recipients, sent two per batch.
    await customer('c1@mkt.test', true);
    await customer('c2@mkt.test', true);
    const draft = await marketing.post('/entries', { type: 'campaign', title: 'Dashain', data: DATA });
    entryId = draft.body.entry.id;
    expect((await admin.post(`/entries/${entryId}/publish`)).status).toBe(403); // not approved, even for an approver
    await marketing.post(`/entries/${entryId}/submit`);
    const self = await marketing.post(`/entries/${entryId}/approve`);
    expect(self.status).toBe(403); // the author can't approve their own campaign
    expect((await admin.post(`/entries/${entryId}/approve`)).status).toBe(200);
    const sent = await admin.post(`/entries/${entryId}/publish`);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);

    const to = ['yes@mkt.test', 'account@mkt.test', 'c1@mkt.test', 'c2@mkt.test'];
    await waitFor(async () => to.flatMap(campaignMail), (x) => x.length === 4);
    for (const skip of ['no@mkt.test', 'blocked@mkt.test', 'gone@mkt.test']) expect(campaignMail(skip), skip).toEqual([]);

    const [m] = campaignMail('c1@mkt.test');
    expect(m!.subject).toBe('Dashain fares to Pokhara');
    expect(m!.text).toContain('Namaste Customer c1');
    expect(m!.text).toMatch(/Unsubscribe: http:\/\/web\.test\/unsubscribe\?t=/);
    expect(m!.headers).toEqual({ 'List-Unsubscribe': expect.stringMatching(/^<http:\/\/api\.test\/api\/marketing\/unsubscribe\?t=.+>$/), 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });

    const view = await waitFor(async () => (await marketing.get(`/entries/${entryId}/campaign`)).body.send, (v) => v?.sent === 4);
    expect(view).toMatchObject({ status: 'DONE', audience: 'ALL', recipients: 4, sent: 4, pending: 0, failed: 0, skipped: 0, unsubscribed: 0 });
    const batches = await h.db.select().from(schema.jobs).where(eq(schema.jobs.kind, 'campaign.batch'));
    expect(batches.length).toBe(2); // four recipients, two per batch
  });

  it('is sent once: no edits, no second send', async () => {
    const e = (await marketing.get(`/entries/${entryId}`)).body.entry;
    expect((await marketing.patch(`/entries/${entryId}`, { data: { ...DATA, subject: 'Changed' }, version: e.version })).status).toBe(409);
    expect((await admin.post(`/entries/${entryId}/unpublish`)).status).toBe(200);
    await marketing.post(`/entries/${entryId}/submit`).catch(() => undefined);
    const again = await admin.post(`/entries/${entryId}/publish`);
    expect(again.status).not.toBe(200);
  });

  it('unsubscribes in one click from the email app, counted against the campaign', async () => {
    const header = campaignMail('c2@mkt.test')[0]!.headers!['List-Unsubscribe']!;
    const url = new URL(header.slice(1, -1));
    const t = url.searchParams.get('t')!;
    // Reading the link changes nothing (link scanners).
    expect((await supertest(h.app).get('/api/marketing/unsubscribe').query({ t })).body).toEqual({ email: 'c2•@mkt.test', subscribed: true });
    // RFC 8058: a form-encoded POST without our CSRF header.
    const r = await supertest(h.app).post(`/api/marketing/unsubscribe?t=${encodeURIComponent(t)}`).type('form').send('List-Unsubscribe=One-Click');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await supertest(h.app).get('/api/marketing/unsubscribe').query({ t })).body.subscribed).toBe(false);
    expect(await suppressed('c2@mkt.test')).toMatchObject({ reason: 'UNSUBSCRIBED' });
    const [u] = await h.db.select().from(schema.users).where(eq(schema.users.email, 'c2@mkt.test'));
    expect((await consentLog(u!.id)).at(-1)).toMatchObject({ granted: false, source: 'ONE_CLICK', campaignId: expect.any(String) });
    expect((await marketing.get(`/entries/${entryId}/campaign`)).body.send.unsubscribed).toBe(1);
    // The page's button does the same; doing it twice is fine.
    expect((await supertest(h.app).post('/api/marketing/unsubscribe').set('X-Requested-With', 'yatrahyve').send({ t })).status).toBe(200);
    // Tampered or made-up tokens are refused.
    expect((await supertest(h.app).get('/api/marketing/unsubscribe').query({ t: `${t.slice(0, -2)}xx` })).status).toBe(400);
    expect((await supertest(h.app).get('/api/marketing/unsubscribe').query({ t: unsubscribeToken(u!.id, null).replace(/\.[^.]+$/, '.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA') })).status).toBe(400);
  });

  it('skips a queued message if the customer unsubscribed before it went out', async () => {
    const [u] = await h.db.select().from(schema.users).where(eq(schema.users.email, 'c2@mkt.test'));
    const [id] = await notify(h.db, { event: 'MARKETING_CAMPAIGN', to: { email: 'c2@mkt.test' }, vars: { name: 'x', subject: 's', content: 'c', unsubscribeUrl: 'u' }, dedupeKey: 'test:late', userId: u!.id });
    // Already delivered by the immediate job runner, or deliver now: either way it was skipped.
    await deliverOutbox(h.ctx, id!);
    const [o] = await h.db.select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.id, id!));
    expect(o).toMatchObject({ status: 'SKIPPED', lastError: 'Unsubscribed' });
  });

  it('stops what hasn’t gone out when a sending campaign is unpublished', async () => {
    await customer('late1@mkt.test', true);
    const realSend = h.mailer.send.bind(h.mailer);
    let held = 0;
    // The mail server refuses this campaign's messages, so they sit in the outbox retrying.
    h.mailer.send = async (m) => {
      if (m.headers?.['List-Unsubscribe'] && m.subject === 'Tihar offer') {
        held++;
        throw new Error('SMTP busy');
      }
      return realSend(m);
    };
    const tihar = { ...DATA, subject: 'Tihar offer' };
    const id2 = await approved('Tihar 2', tihar);
    expect((await admin.post(`/entries/${id2}/publish`)).status).toBe(200);
    await waitFor(async () => held, (n) => n >= 1);
    expect((await admin.post(`/entries/${id2}/unpublish`)).status).toBe(200);
    h.mailer.send = realSend;
    const view = (await marketing.get(`/entries/${id2}/campaign`)).body.send;
    expect(view.status).toBe('CANCELLED');
    // Retries of the failed messages are now skipped as cancelled.
    const outbox = await h.db.select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.event, 'MARKETING_CAMPAIGN'));
    for (const o of outbox.filter((x) => (x.payload as { subject?: string }).subject === 'Tihar offer' && x.status !== 'SENT')) {
      await deliverOutbox(h.ctx, o.id, { attempts: 1, maxAttempts: 6 });
      const [after] = await h.db.select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.id, o.id));
      expect(after!.status).toBe('SKIPPED');
      expect(after!.lastError).toBe('Campaign cancelled');
    }
    expect(campaignMail('late1@mkt.test').filter((m) => m.subject === 'Tihar offer')).toEqual([]);
  });

  it('keeps the unsubscribe link in the template Operations edits', () => {
    expect(templateProblem('MARKETING_CAMPAIGN', 'EMAIL', '{{subject}}', 'Hello {{name}}\n\n{{content}}')).toMatch(/unsubscribeUrl/);
    expect(templateProblem('MARKETING_CAMPAIGN', 'EMAIL', '{{subject}}', '{{content}}\n\nUnsubscribe: {{unsubscribeUrl}}')).toBeNull();
  });

  it('shows consent and its history to Operations', async () => {
    const [u] = await h.db.select().from(schema.users).where(eq(schema.users.email, 'c2@mkt.test'));
    const { getCustomer } = await import('../../src/modules/customers/customer-admin.service');
    const detail = await getCustomer('c2@mkt.test');
    expect(detail?.account?.marketing).toMatchObject({ consent: false, suppressed: 'UNSUBSCRIBED', log: [{ granted: false, source: 'ONE_CLICK' }, { granted: true, source: 'REGISTRATION' }] });
    expect(u).toBeTruthy();
  });
});
