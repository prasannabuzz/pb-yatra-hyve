import { NOTIFICATION_EVENTS } from '@yatrahyve/shared';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/db/client';
import { MemoryMessageSender } from '../../src/integrations/notifications/channels';
import { notify } from '../../src/modules/notifications/notification.service';
import { listOutbox } from '../../src/modules/notifications/notification-views';
import { queueTravelReminders } from '../../src/modules/notifications/booking-events';
import { attachJobRunner, backoffMs, enqueueJob, registerJobHandler, runDueJobs } from '../../src/modules/jobs/jobs.service';
import { tickScheduler } from '../../src/modules/jobs/scheduler';
import { insertBookingHeader } from '../../src/modules/bookings/orchestrator';
import { changeAgencyStatus, createAgency } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

let h: Harness;
let ops: Awaited<ReturnType<typeof opsAgent>>;
let support: Awaited<ReturnType<typeof opsAgent>>;
let finance: Awaited<ReturnType<typeof opsAgent>>;

const outboxFor = (recipient: string) => db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.recipient, recipient));
const logFor = (outboxId: string) => db().select().from(schema.notifications).where(eq(schema.notifications.outboxId, outboxId));
const jobsFor = (outboxId: string) =>
  db()
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.kind, 'notification.deliver'), like(schema.jobs.dedupeKey, `outbox:${outboxId}%`)));
const welcome = (email: string, key = randomUUID()) => notify(db(), { event: 'REGISTRATION', to: { email }, vars: { name: 'Sita', email, webUrl: 'http://web.test' }, dedupeKey: `test:${key}` });
const settle = () => new Promise((r) => setTimeout(r, 150));

/** Run with in-process delivery switched off, so the test decides when jobs run. */
async function manually<T>(fn: () => Promise<T>): Promise<T> {
  await settle();
  attachJobRunner(null);
  try {
    return await fn();
  } finally {
    attachJobRunner(h.ctx);
  }
}
const makeDue = (ids: string[]) => db().update(schema.jobs).set({ runAt: new Date(Date.now() - 1000) }).where(inArray(schema.jobs.id, ids));

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'ops.manager@x.test', 'OPERATIONS_MANAGER');
  support = await opsAgent(h.app, h.db, 'support@x.test', 'CUSTOMER_SUPPORT');
  finance = await opsAgent(h.app, h.db, 'finance@x.test', 'FINANCE_MANAGER');
});
afterAll(async () => h.close());

describe('outbox', () => {
  it('is written with the business change and rolled back with it', async () => {
    await expect(
      db().transaction(async (tx) => {
        await notify(tx, { event: 'REGISTRATION', to: { email: 'rollback@x.test' }, vars: { name: 'R' }, dedupeKey: 'test:rollback' });
        throw new Error('business step failed');
      }),
    ).rejects.toThrow('business step failed');
    await settle();
    expect(await outboxFor('rollback@x.test')).toEqual([]);
    expect(h.mailer.sent.filter((m) => m.to === 'rollback@x.test')).toEqual([]);

    await db().transaction((tx) => notify(tx, { event: 'REGISTRATION', to: { email: 'commit@x.test' }, vars: { name: 'C', email: 'commit@x.test', webUrl: 'http://web.test' }, dedupeKey: 'test:commit' }));
    const mail = await waitFor(async () => h.mailer.sent.filter((m) => m.to === 'commit@x.test'), (x) => x.length === 1);
    expect(mail[0].subject).toBe('Welcome to YatraHyve, C');
    expect(mail[0].html).toContain('commit@x.test');
    const [o] = await outboxFor('commit@x.test');
    expect(o).toMatchObject({ status: 'SENT', attempts: 1, subject: 'Welcome to YatraHyve, C', templateVersion: 1 });
    expect((await logFor(o.id)).map((l) => l.status)).toEqual(['SENT']);
  });

  it('sends one message per dedupe key, and skips channels without a recipient', async () => {
    const key = randomUUID();
    expect(await welcome('dedupe@x.test', key)).toHaveLength(1);
    expect(await welcome('dedupe@x.test', key)).toHaveLength(0);
    // No phone: an SMS template, even if on, has no one to go to.
    expect(await notify(db(), { event: 'PAYMENT_CONFIRMED', to: { email: null, phone: null }, vars: {}, dedupeKey: `test:${randomUUID()}` })).toEqual([]);
    await waitFor(async () => h.mailer.sent.filter((m) => m.to === 'dedupe@x.test'), (x) => x.length === 1);
    await settle();
    expect(h.mailer.sent.filter((m) => m.to === 'dedupe@x.test')).toHaveLength(1);
  });

  it('escapes values in the email HTML', async () => {
    await notify(db(), { event: 'REGISTRATION', to: { email: 'xss@x.test' }, vars: { name: '<script>alert(1)</script>', email: 'xss@x.test', webUrl: 'http://web.test' }, dedupeKey: `test:${randomUUID()}` });
    const [m] = await waitFor(async () => h.mailer.sent.filter((x) => x.to === 'xss@x.test'), (x) => x.length === 1);
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
  });

  it('retries failed deliveries with backoff, then gives up (DEAD) and can be retried from Operations', async () => {
    const realSend = h.mailer.send.bind(h.mailer);
    let failing = true;
    h.mailer.send = async (m) => {
      if (failing && m.to === 'flaky@x.test') throw new Error('SMTP 451 try later');
      return realSend(m);
    };
    try {
      await manually(async () => {
        const [id] = await welcome('flaky@x.test');
        await runDueJobs(h.ctx);
        let [o] = await outboxFor('flaky@x.test');
        expect(o).toMatchObject({ status: 'FAILED', attempts: 1, lastError: 'SMTP 451 try later' });
        let [job] = await jobsFor(id);
        expect(job).toMatchObject({ status: 'QUEUED', attempts: 1, lastError: 'SMTP 451 try later' });
        expect(job.runAt.getTime()).toBeGreaterThan(Date.now() + backoffMs(1) - 5000);

        const listed = await ops.get('/api/admin/notifications/outbox?status=FAILED');
        expect(listed.status).toBe(200);
        expect(listed.body.items.find((x: { id: string }) => x.id === id)).toMatchObject({ recipient: 'flaky@x.test', attempts: 1 });
        expect(listed.body.items.find((x: { id: string }) => x.id === id).nextAttemptAt).toBeTruthy();

        // Use up the remaining attempts.
        for (let i = 2; i <= job.maxAttempts; i++) {
          await makeDue([job.id]);
          await runDueJobs(h.ctx);
        }
        [job] = await jobsFor(id);
        [o] = await outboxFor('flaky@x.test');
        expect(job).toMatchObject({ status: 'DEAD', attempts: 6 });
        expect(o).toMatchObject({ status: 'DEAD', attempts: 6 });
        expect((await logFor(id)).filter((l) => l.status === 'FAILED')).toHaveLength(6);

        failing = false;
        expect((await support.post(`/api/admin/notifications/outbox/${id}/retry`).send({})).status).toBe(403);
        expect((await ops.post(`/api/admin/notifications/outbox/${id}/retry`).send({})).status).toBe(200);
        await runDueJobs(h.ctx);
        [o] = await outboxFor('flaky@x.test');
        expect(o.status).toBe('SENT');
        expect((await ops.post(`/api/admin/notifications/outbox/${id}/retry`).send({})).status).toBe(409);
      });
    } finally {
      h.mailer.send = realSend;
    }
  });

  it('skips channels with no provider, and delivers once one is connected', async () => {
    const page = await ops.get('/api/admin/notifications');
    expect(page.status).toBe(200);
    expect(page.body.channels.find((c: { channel: string }) => c.channel === 'SMS')).toMatchObject({ configured: false });
    expect(page.body.channels.find((c: { channel: string }) => c.channel === 'EMAIL')).toMatchObject({ configured: true });
    const sms = page.body.templates.find((t: { event: string; channel: string }) => t.event === 'PAYMENT_CONFIRMED' && t.channel === 'SMS');
    expect(sms.enabled).toBe(false);
    const on = await ops.put(`/api/admin/notifications/templates/${sms.id}`).send({ body: sms.body, enabled: true, version: sms.version });
    expect(on.status).toBe(200);
    expect(on.body.template).toMatchObject({ enabled: true, version: sms.version + 1, updatedByName: 'OPERATIONS_MANAGER' });

    const ids = await notify(db(), { event: 'PAYMENT_CONFIRMED', to: { email: 'pay@x.test', phone: '9841000001' }, vars: { reference: 'YHTEST01', total: 'NPR 1,000' }, dedupeKey: `test:${randomUUID()}` });
    expect(ids).toHaveLength(2);
    const smsRow = await waitFor(async () => (await outboxFor('9841000001'))[0], (o) => o?.status === 'SKIPPED');
    expect(smsRow.lastError).toContain('SMS is not configured');
    expect((await logFor(smsRow.id)).map((l) => l.status)).toEqual(['NOT_CONFIGURED']);

    const sender = new MemoryMessageSender('test-sms');
    h.ctx.sms = sender;
    try {
      expect((await ops.get('/api/admin/notifications')).body.channels.find((c: { channel: string }) => c.channel === 'SMS')).toMatchObject({ configured: true, provider: 'test-sms' });
      expect((await ops.post(`/api/admin/notifications/outbox/${smsRow.id}/retry`).send({})).status).toBe(200);
      await waitFor(async () => sender.sent, (s) => s.length === 1);
      expect(sender.sent[0]).toEqual({ to: '9841000001', text: 'YatraHyve: payment of NPR 1,000 received for YHTEST01. Your e-ticket follows by email.' });
    } finally {
      h.ctx.sms = undefined;
      await ops.put(`/api/admin/notifications/templates/${sms.id}`).send({ body: sms.body, enabled: false, version: sms.version + 1 });
    }
  });
});

describe('templates', () => {
  const template = async (event: string, channel = 'EMAIL') =>
    ((await ops.get('/api/admin/notifications')).body.templates as { id: string; event: string; channel: string; subject: string; body: string; enabled: boolean; version: number }[]).find((t) => t.event === event && t.channel === channel)!;

  it('lists every event with its variables, and a template per event', async () => {
    const r = await support.get('/api/admin/notifications');
    expect(r.status).toBe(200);
    expect(r.body.events).toHaveLength(NOTIFICATION_EVENTS.length);
    // Every event has a template; all but the SMS-only phone code have an email one.
    for (const e of r.body.events) {
      const channels = r.body.templates.filter((t: { event: string }) => t.event === e.event).map((t: { channel: string }) => t.channel);
      expect(channels).toContain(e.event === 'PHONE_VERIFICATION_CODE' ? 'SMS' : 'EMAIL');
    }
    expect((await finance.get('/api/admin/notifications')).status).toBe(403);
  });

  it('validates variables and subjects, and refuses stale edits', async () => {
    const t = await template('BOOKING_CANCELLED');
    const bad = await ops.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: t.subject, body: 'Hello {{customerName}}', enabled: true, version: t.version });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toContain('{{customerName}}');
    expect((await ops.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: t.subject, body: 'Hello {{name', enabled: true, version: t.version })).status).toBe(400);
    expect((await ops.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: '', body: t.body, enabled: true, version: t.version })).status).toBe(400);
    expect((await support.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: t.subject, body: t.body, enabled: true, version: t.version })).status).toBe(403);

    const ok = await ops.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: 'Cancelled: {{reference}}', body: 'Namaste {{name}}, {{reference}} is cancelled.', enabled: true, version: t.version });
    expect(ok.status).toBe(200);
    const stale = await ops.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: 'x {{reference}}', body: 'y', enabled: true, version: t.version });
    expect(stale.status).toBe(409);
    expect((await template('BOOKING_CANCELLED')).subject).toBe('Cancelled: {{reference}}');
    const audits = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'notification.template.update'));
    expect(audits.some((a) => a.entityId === t.id)).toBe(true);
  });

  it('previews drafts with sample values', async () => {
    const t = await template('TICKET_ISSUED');
    const p = await support.post(`/api/admin/notifications/templates/${t.id}/preview`).send({ subject: 'PNR {{pnr}}', body: 'Hi {{name}}\n\n<b>{{reference}}</b>' });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ subject: 'PNR B7XK2Q', text: 'Hi Sita Rai\n\n<b>YHK7Q2WD</b>' });
    expect(p.body.html).toContain('&lt;b&gt;YHK7Q2WD&lt;/b&gt;');
    expect((await support.post(`/api/admin/notifications/templates/${t.id}/preview`).send({ body: '{{nope}}' })).status).toBe(400);
  });

  it('keeps the password reset email switched on', async () => {
    const t = await template('PASSWORD_RESET_CODE');
    expect((await ops.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: t.subject, body: t.body, enabled: false, version: t.version })).status).toBe(400);
  });

  it('switching a template off stops queued messages', async () => {
    const t = await template('REGISTRATION');
    await manually(async () => {
      const [id] = await welcome('off@x.test');
      expect((await ops.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: t.subject, body: t.body, enabled: false, version: t.version })).status).toBe(200);
      await runDueJobs(h.ctx);
      expect((await outboxFor('off@x.test'))[0]).toMatchObject({ id, status: 'SKIPPED', lastError: 'Template is switched off' });
      // And new events don't queue anything while it's off.
      expect(await welcome('off2@x.test')).toEqual([]);
    });
    await ops.put(`/api/admin/notifications/templates/${t.id}`).send({ subject: t.subject, body: t.body, enabled: true, version: t.version + 1 });
  });
});

describe('one-time codes', () => {
  it('wipes the code once delivered and never resends it', async () => {
    await h.post('/api/auth/register').send({ email: 'otp@x.test', password: 'customer-password-1', fullName: 'Otp Person' });
    expect((await h.post('/api/auth/password/forgot').send({ email: 'otp@x.test' })).status).toBe(200);
    const o = (await waitFor(async () => (await outboxFor('otp@x.test')).find((x) => x.event === 'PASSWORD_RESET_CODE'), (x) => x?.status === 'SENT'))!;
    expect(o).toMatchObject({ sensitive: true, subject: null, payload: { wiped: true } });
    expect(o.expiresAt).toBeTruthy();
    const mail = h.mailer.sent.find((m) => m.to === 'otp@x.test' && m.subject.includes('password reset code'))!;
    expect(mail.text).toMatch(/\b\d{6}\b/);
    expect((await ops.post(`/api/admin/notifications/outbox/${o.id}/retry`).send({})).status).toBe(409);
    expect((await ops.post(`/api/admin/notifications/outbox/${o.id}/resend`).send({})).status).toBe(409);
  });

  it('skips an expired code instead of sending it late', async () => {
    await manually(async () => {
      const [id] = await notify(db(), { event: 'PASSWORD_RESET_CODE', to: { email: 'late@x.test' }, vars: { code: '123456', minutes: 15 }, dedupeKey: `test:${randomUUID()}`, expiresAt: new Date(Date.now() - 1000) });
      await runDueJobs(h.ctx);
      expect((await outboxFor('late@x.test'))[0]).toMatchObject({ id, status: 'SKIPPED', payload: { wiped: true } });
      expect(h.mailer.sent.filter((m) => m.to === 'late@x.test')).toEqual([]);
    });
  });
});

describe('outbox in Operations', () => {
  it('masks recipients for viewers without customer access, and finds by recipient for those with it', async () => {
    await welcome('mask.me@x.test');
    await waitFor(async () => (await outboxFor('mask.me@x.test'))[0], (o) => o?.status === 'SENT');
    const masked = await listOutbox({ q: 'mask.me@x.test', page: 1, pageSize: 10 }, { showRecipients: false });
    expect(masked.total).toBe(0); // recipient search needs customer access
    const all = await listOutbox({ event: 'REGISTRATION', page: 1, pageSize: 100 }, { showRecipients: false });
    expect(all.items.some((x) => x.recipient === 'm***@x.test')).toBe(true);
    expect(all.items.some((x) => x.recipient === 'mask.me@x.test')).toBe(false);
    const found = await support.get('/api/admin/notifications/outbox?q=MASK.ME@x.test');
    expect(found.body.items).toHaveLength(1);
    expect(found.body.items[0].recipient).toBe('mask.me@x.test');
  });

  it('resends a delivered message as a new one', async () => {
    const [id] = await welcome('resend@x.test');
    await waitFor(async () => (await outboxFor('resend@x.test'))[0], (o) => o?.status === 'SENT');
    expect((await support.post(`/api/admin/notifications/outbox/${id}/resend`).send({})).status).toBe(403);
    const r = await ops.post(`/api/admin/notifications/outbox/${id}/resend`).send({});
    expect(r.status).toBe(200);
    expect(r.body.id).not.toBe(id);
    await waitFor(async () => h.mailer.sent.filter((m) => m.to === 'resend@x.test'), (x) => x.length === 2);
  });
});

describe('job queue', () => {
  const ran: string[] = [];
  registerJobHandler<{ tag: string; fail?: boolean }>('test.echo', async (p) => {
    ran.push(p.tag);
    if (p.fail) throw new Error(`boom ${p.tag}`);
  }, { label: (p) => `Echo ${p.tag}` });

  it('runs each job once, even when workers overlap', async () => {
    await manually(async () => {
      for (let i = 0; i < 5; i++) await enqueueJob(db(), 'test.echo', { tag: `once-${i}` });
      const [a, b] = await Promise.all([runDueJobs(h.ctx), runDueJobs(h.ctx)]);
      expect(a.ran + b.ran).toBeGreaterThanOrEqual(5);
      expect(ran.filter((t) => t.startsWith('once-')).sort()).toEqual(['once-0', 'once-1', 'once-2', 'once-3', 'once-4']);
    });
  });

  it('picks up a job whose worker died holding the lease', async () => {
    await manually(async () => {
      const [j] = await db()
        .insert(schema.jobs)
        .values({ kind: 'test.echo', payload: { tag: 'orphan' }, status: 'RUNNING', attempts: 1, lockedBy: 'dead-host:1', lockedUntil: new Date(Date.now() - 1000) })
        .returning();
      const [live] = await db()
        .insert(schema.jobs)
        .values({ kind: 'test.echo', payload: { tag: 'leased' }, status: 'RUNNING', attempts: 1, lockedBy: 'other-host:1', lockedUntil: new Date(Date.now() + 60_000) })
        .returning();
      await runDueJobs(h.ctx);
      expect(ran).toContain('orphan');
      expect(ran).not.toContain('leased');
      expect((await db().select().from(schema.jobs).where(eq(schema.jobs.id, j.id)))[0]).toMatchObject({ status: 'SUCCEEDED', attempts: 2 });
      await db().delete(schema.jobs).where(eq(schema.jobs.id, live.id));
    });
  });

  it('shows failed jobs in Operations, with retry and cancel', async () => {
    await manually(async () => {
      const id = (await enqueueJob(db(), 'test.echo', { tag: 'doomed', fail: true }, { maxAttempts: 1 }))!;
      const later = (await enqueueJob(db(), 'test.echo', { tag: 'later' }, { runAt: new Date(Date.now() + 3600_000) }))!;
      await runDueJobs(h.ctx);
      const list = await ops.get('/api/admin/jobs?status=DEAD');
      expect(list.status).toBe(200);
      expect(list.body.items.find((x: { id: string }) => x.id === id)).toMatchObject({ status: 'DEAD', attempts: 1, lastError: 'boom doomed', label: 'Echo doomed' });
      expect(list.body.counts.DEAD).toBeGreaterThanOrEqual(1);
      expect(list.body.workerEnabled).toBe(false);

      expect((await support.post(`/api/admin/jobs/${id}/retry`).send({})).status).toBe(403);
      expect((await ops.post(`/api/admin/jobs/${id}/retry`).send({})).status).toBe(200);
      expect((await db().select().from(schema.jobs).where(eq(schema.jobs.id, id)))[0]).toMatchObject({ status: 'QUEUED', attempts: 0 });
      expect((await ops.post(`/api/admin/jobs/${id}/retry`).send({})).status).toBe(409);

      expect((await ops.post(`/api/admin/jobs/${later}/cancel`).send({})).status).toBe(200);
      expect((await ops.post(`/api/admin/jobs/${later}/cancel`).send({})).status).toBe(409);
      await runDueJobs(h.ctx);
      expect(ran).not.toContain('later');
    });
  });
});

describe('scheduler', () => {
  const schedule = async (name: string) => (await db().select().from(schema.jobSchedules).where(eq(schema.jobSchedules.name, name)))[0];

  it('runs a due task once and moves it to its next slot', async () => {
    // Only housekeeping is due.
    await db().update(schema.jobSchedules).set({ nextRunAt: new Date(Date.now() + 3600_000) });
    await db().update(schema.jobSchedules).set({ nextRunAt: new Date(Date.now() - 1000) }).where(eq(schema.jobSchedules.name, 'maintenance.housekeeping'));
    await Promise.all([tickScheduler(h.ctx), tickScheduler(h.ctx)]);
    const s = await schedule('maintenance.housekeeping');
    expect(s.lastStatus).toBe('OK');
    expect(s.nextRunAt.getTime()).toBeGreaterThan(Date.now() + 3500_000);
    const first = s.lastRunAt!.getTime();
    await tickScheduler(h.ctx);
    expect((await schedule('maintenance.housekeeping')).lastRunAt!.getTime()).toBe(first);
    expect((await schedule('bookings.reconcile')).lastRunAt).toBeNull();
  });

  it('can be paused, resumed and run on demand from Operations', async () => {
    const list = await ops.get('/api/admin/jobs');
    expect(list.body.schedules.map((s: { name: string }) => s.name)).toEqual(
      expect.arrayContaining(['bookings.reconcile', 'cms.publish-scheduled', 'ledger.check', 'notifications.travel-reminders', 'maintenance.housekeeping']),
    );
    expect((await support.patch('/api/admin/jobs/schedules/ledger.check').send({ enabled: false })).status).toBe(403);
    const paused = await ops.patch('/api/admin/jobs/schedules/ledger.check').send({ enabled: false });
    expect(paused.body.schedule.enabled).toBe(false);
    await db().update(schema.jobSchedules).set({ nextRunAt: new Date(Date.now() - 1000) }).where(eq(schema.jobSchedules.name, 'ledger.check'));
    await tickScheduler(h.ctx);
    expect((await schedule('ledger.check')).lastRunAt).toBeNull();

    const run = await ops.post('/api/admin/jobs/schedules/ledger.check/run').send({});
    expect(run.status).toBe(200);
    expect(run.body).toMatchObject({ ok: true, result: { ok: true } });
    expect((await schedule('ledger.check')).lastStatus).toBe('OK');
    expect((await ops.post('/api/admin/jobs/schedules/nope/run').send({})).status).toBe(404);
    expect((await ops.patch('/api/admin/jobs/schedules/ledger.check').send({ enabled: true })).body.schedule.enabled).toBe(true);
  });
});

describe('event messages', () => {
  it('sends a travel reminder once, about a day before departure', async () => {
    const b = await db().transaction((tx) =>
      insertBookingHeader(
        tx,
        { productType: 'BUS', owner: { channel: 'B2C' }, idempotencyKey: randomUUID(), provider: 'TEST_BUS', contactName: 'Hari Thapa', contactEmail: 'traveller@x.test', contactPhone: '9841000002', netFareTotal: 1000, serviceFeeTotal: 50, totalAmount: 1050, fareBreakdown: [] },
        { type: 'system' },
      ),
    );
    const local = new Date(Date.now() + 24 * 3600_000 + 345 * 60_000).toISOString();
    await db().update(schema.bookings).set({ status: 'TICKETED', pnr: 'PNR123' }).where(eq(schema.bookings.id, b.id));
    await db().insert(schema.bookingSegments).values({
      bookingId: b.id,
      direction: 'OUTBOUND',
      providerOfferId: 'x',
      airlineCode: 'U4',
      airlineName: 'Buddha Air',
      flightNumber: 'U4 601',
      origin: 'KTM',
      destination: 'PKR',
      departureDate: local.slice(0, 10),
      departureTime: local.slice(11, 16),
      offerSnapshot: {},
    } as never);
    expect((await queueTravelReminders()).queued).toBe(1);
    expect((await queueTravelReminders()).queued).toBe(0);
    const [m] = await waitFor(async () => h.mailer.sent.filter((x) => x.to === 'traveller@x.test'), (x) => x.length === 1);
    expect(m.subject).toBe(`See you tomorrow: ${b.reference}`);
    expect(m.text).toContain('PNR: PNR123');
    expect(m.text).toContain('Buddha Air U4 601: KTM → PKR');
  });

  it('emails agencies when approved and when their wallet changes', async () => {
    const staff = await insertStaff(h.db, 'agencies@x.test', ['AGENCY_MANAGER', 'FINANCE_MANAGER'], 'staff-password-123');
    const a = await createAgency({ legalName: 'Notify Travels Pvt Ltd', email: 'owner@notify.test' }, staff.id);
    await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
    await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
    const [approved] = await waitFor(async () => h.mailer.sent.filter((m) => m.to === 'owner@notify.test'), (x) => x.length === 1);
    expect(approved.subject).toBe('Notify Travels Pvt Ltd is approved on YatraHyve Business');

    const t = await requestTopup({ agencyId: a.id, amount: 25000, method: 'BANK_TRANSFER', bankReference: 'NIBL-1', depositedAt: null, note: null, by: { staffId: staff.id } });
    const verifier = await insertStaff(h.db, 'verifier@x.test', 'FINANCE_MANAGER', 'staff-password-123');
    await decideTopup(t.id, true, verifier.id, null);
    const mails = await waitFor(async () => h.mailer.sent.filter((m) => m.to === 'owner@notify.test'), (x) => x.length === 2);
    expect(mails[1].subject).toMatch(/^Top-up credited: NPR 25,000/);
    expect(mails[1].text).toContain('Balance now: NPR 25,000');
  });
});
