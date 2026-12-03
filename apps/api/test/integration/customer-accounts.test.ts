import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/db/client';
import { MemoryMessageSender } from '../../src/integrations/notifications/channels';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;

/** A signed-in customer with its own cookie jar. */
async function customer(email: string, extra: Record<string, unknown> = {}) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/auth/register').set(H).send({ email, password: 'customer-password-1', fullName: 'Sita Rai', ...extra });
  expect(r.status).toBe(201);
  return {
    a,
    get: (u: string) => a.get(u),
    post: (u: string) => a.post(u).set(H),
    put: (u: string) => a.put(u).set(H),
    patch: (u: string) => a.patch(u).set(H),
    del: (u: string) => a.delete(u).set(H),
  };
}

const codeFrom = (text: string) => text.match(/\b(\d{6})\b/)![1];
const verificationMails = (to: string) => h.mailer.sent.filter((m) => m.to === to && m.subject.includes('verification code'));

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => h.close());

describe('email verification', () => {
  it('emails a code on registration; the right code verifies, wrong ones count', async () => {
    const c = await customer('verify@x.test');
    const mail = (await waitFor(async () => verificationMails('verify@x.test'), (m) => m.length === 1))[0];
    expect((await c.get('/api/auth/me')).body.user).toMatchObject({ email: 'verify@x.test', emailVerified: false, phoneVerified: false });
    const code = codeFrom(mail.text);
    const wrong = code === '000000' ? '111111' : '000000';
    expect((await c.post('/api/me/verify/email').send({ code: wrong })).status).toBe(400);
    const ok = await c.post('/api/me/verify/email').send({ code });
    expect(ok.status).toBe(200);
    expect(ok.body.profile.emailVerified).toBe(true);
    expect((await c.post('/api/me/verify/email').send({ code })).status).toBe(400); // used
    expect((await c.post('/api/me/verify/email/send').send({})).status).toBe(409); // already verified
    // The code is sensitive: wiped from the outbox once sent.
    const [o] = await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.recipient, 'verify@x.test'));
    expect(await waitFor(async () => (await db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.event, 'EMAIL_VERIFICATION_CODE'))).find((x) => x.recipient === 'verify@x.test'), (x) => x?.status === 'SENT')).toMatchObject({ sensitive: true, payload: { wiped: true } });
    expect(o).toBeTruthy();
  });

  it('throttles resends and locks a code after five wrong tries', async () => {
    const c = await customer('throttle@x.test');
    await waitFor(async () => verificationMails('throttle@x.test'), (m) => m.length === 1);
    expect((await c.post('/api/me/verify/email/send').send({})).status).toBe(429);
    for (let i = 0; i < 5; i++) await c.post('/api/me/verify/email').send({ code: '999999' === codeFrom(verificationMails('throttle@x.test')[0].text) ? '888888' : '999999' });
    const real = codeFrom(verificationMails('throttle@x.test')[0].text);
    expect((await c.post('/api/me/verify/email').send({ code: real })).status).toBe(400);
    // A minute later a new code works.
    await db().update(schema.verificationCodes).set({ createdAt: new Date(Date.now() - 120_000) });
    expect((await c.post('/api/me/verify/email/send').send({})).status).toBe(200);
    const mails = await waitFor(async () => verificationMails('throttle@x.test'), (m) => m.length === 2);
    expect((await c.post('/api/me/verify/email').send({ code: codeFrom(mails[1].text) })).body.profile.emailVerified).toBe(true);
  });

  it('needs a session', async () => {
    expect((await h.post('/api/me/verify/email/send').send({})).status).toBe(401);
    expect((await h.get('/api/me/profile')).status).toBe(401);
  });
});

describe('phone verification', () => {
  it('says plainly that SMS isn’t connected, and works once a provider is', async () => {
    const c = await customer('phone@x.test');
    expect((await c.get('/api/me/profile')).body).toMatchObject({ canVerifyPhone: false, profile: { phone: null } });
    expect((await c.post('/api/me/verify/phone/send').send({})).status).toBe(400); // no number yet
    expect((await c.patch('/api/me/profile').send({ fullName: 'Sita Rai', phone: '985-100 0001' })).body.profile.phone).toBe('9851000001');
    const off = await c.post('/api/me/verify/phone/send').send({});
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('PROVIDER_NOT_CONFIGURED');

    const sms = new MemoryMessageSender('test-sms');
    h.ctx.sms = sms;
    try {
      expect((await c.get('/api/me/profile')).body.canVerifyPhone).toBe(true);
      expect((await c.post('/api/me/verify/phone/send').send({})).status).toBe(200);
      const [msg] = await waitFor(async () => sms.sent, (s) => s.length === 1);
      expect(msg.to).toBe('9851000001');
      const code = codeFrom(msg.text);
      // Changing the number after the code was sent: the code no longer proves anything.
      await c.patch('/api/me/profile').send({ fullName: 'Sita Rai', phone: '9851000002' });
      expect((await c.post('/api/me/verify/phone').send({ code })).status).toBe(400);
      await db().update(schema.verificationCodes).set({ createdAt: new Date(Date.now() - 120_000) });
      await c.post('/api/me/verify/phone/send').send({});
      const second = await waitFor(async () => sms.sent, (s) => s.length === 2);
      expect((await c.post('/api/me/verify/phone').send({ code: codeFrom(second[1].text) })).body.profile).toMatchObject({ phone: '9851000002', phoneVerified: true });
      // A new number needs verifying again.
      expect((await c.patch('/api/me/profile').send({ fullName: 'Sita Rai', phone: '9851000003' })).body.profile.phoneVerified).toBe(false);
    } finally {
      h.ctx.sms = undefined;
    }
  });
});

describe('profile and password', () => {
  it('updates the name and phone, validates, and audits', async () => {
    const c = await customer('profile@x.test');
    expect((await c.patch('/api/me/profile').send({ fullName: 'S', phone: null })).status).toBe(400);
    expect((await c.patch('/api/me/profile').send({ fullName: 'Sita Rai', phone: '12' })).status).toBe(400);
    const r = await c.patch('/api/me/profile').send({ fullName: 'Sita Kumari Rai', phone: '+9779851000009' });
    expect(r.body.profile).toMatchObject({ fullName: 'Sita Kumari Rai', phone: '+9779851000009', email: 'profile@x.test' });
    const audits = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'customer.profile.update'));
    expect(audits.at(-1)?.metadata).toMatchObject({ fields: ['fullName', 'phone'] });
  });

  it('changing the password keeps this device signed in and signs out the others', async () => {
    const c = await customer('pw@x.test');
    const other = supertest.agent(h.app);
    await other.post('/api/auth/login').set(H).send({ email: 'pw@x.test', password: 'customer-password-1' });
    expect((await other.get('/api/me/profile')).status).toBe(200);
    expect((await c.post('/api/me/password').send({ currentPassword: 'wrong-password-1', newPassword: 'another-password-2' })).status).toBe(400);
    expect((await c.post('/api/me/password').send({ currentPassword: 'customer-password-1', newPassword: 'short' })).status).toBe(400);
    expect((await c.post('/api/me/password').send({ currentPassword: 'customer-password-1', newPassword: 'another-password-2' })).status).toBe(200);
    expect((await c.get('/api/me/profile')).status).toBe(200);
    expect((await other.get('/api/me/profile')).status).toBe(401);
    expect((await other.get('/api/auth/me')).body.user).toBeNull();
    expect((await supertest(h.app).post('/api/auth/login').set(H).send({ email: 'pw@x.test', password: 'customer-password-1' })).status).toBe(401);
    expect((await supertest(h.app).post('/api/auth/login').set(H).send({ email: 'pw@x.test', password: 'another-password-2' })).status).toBe(200);
  });

  it('a deactivated account loses its session straight away', async () => {
    const c = await customer('gone@x.test');
    await db().update(schema.users).set({ isActive: false }).where(eq(schema.users.email, 'gone@x.test'));
    expect((await c.get('/api/me/profile')).status).toBe(401);
  });

  it('a password reset ends existing sessions', async () => {
    const c = await customer('reset2@x.test');
    await h.post('/api/auth/password/forgot').send({ email: 'reset2@x.test' });
    const mail = await waitFor(async () => h.mailer.sent.filter((m) => m.to === 'reset2@x.test' && m.subject.includes('password reset')), (m) => m.length === 1);
    expect((await h.post('/api/auth/password/reset').send({ email: 'reset2@x.test', code: codeFrom(mail[0].text), password: 'brand-new-password' })).status).toBe(200);
    expect((await c.get('/api/me/profile')).status).toBe(401);
  });
});

describe('saved travellers', () => {
  const sita = { title: 'Ms', firstName: 'Sita', lastName: 'Rai', gender: 'FEMALE', dateOfBirth: '1990-04-12', nationality: 'np' };

  it('adds, lists, edits and removes, only for the owner', async () => {
    const c = await customer('trav@x.test');
    const added = await c.post('/api/me/travellers').send(sita);
    expect(added.status).toBe(201);
    expect(added.body.traveller).toMatchObject({ firstName: 'Sita', nationality: 'NP', dateOfBirth: '1990-04-12' });
    expect((await c.post('/api/me/travellers').send({ ...sita, firstName: 'sita', lastName: 'RAI' })).status).toBe(409);
    expect((await c.post('/api/me/travellers').send({ ...sita, firstName: 'Sita2' })).status).toBe(400); // not letters
    expect((await c.post('/api/me/travellers').send({ ...sita, dateOfBirth: futureDate(3) })).status).toBe(400);
    const id = added.body.traveller.id;
    expect((await c.put(`/api/me/travellers/${id}`).send({ ...sita, title: 'Mrs' })).body.traveller.title).toBe('Mrs');

    const stranger = await customer('stranger@x.test');
    expect((await stranger.get('/api/me/travellers')).body.travellers).toEqual([]);
    expect((await stranger.put(`/api/me/travellers/${id}`).send(sita)).status).toBe(404);
    expect((await stranger.del(`/api/me/travellers/${id}`)).status).toBe(404);

    expect((await c.del(`/api/me/travellers/${id}`)).status).toBe(200);
    expect((await c.get('/api/me/travellers')).body.travellers).toEqual([]);
  });

  it('stops at 20', async () => {
    const c = await customer('many@x.test');
    const names = 'Aa Bb Cc Dd Ee Ff Gg Hh Ii Jj Kk Ll Mm Nn Oo Pp Qq Rr Ss Tt Uu'.split(' ');
    for (const n of names.slice(0, 20)) expect((await c.post('/api/me/travellers').send({ ...sita, firstName: n })).status).toBe(201);
    expect((await c.post('/api/me/travellers').send({ ...sita, firstName: names[20] })).body.error.message).toContain('up to 20');
  });

  it('remembers passengers from a booking when asked, refreshing a match instead of duplicating', async () => {
    const c = await customer('book@x.test');
    await c.post('/api/me/travellers').send({ ...sita, dateOfBirth: null });
    const s = await c.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(25), tripType: 'ONE_WAY', adults: 2, children: 0 });
    const r = await c
      .post('/api/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({
        outboundOfferId: s.body.outbound[0].offerId,
        passengers: [
          { paxType: 'ADULT', title: 'Mrs', firstName: 'Sita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP', dateOfBirth: '1990-04-12' },
          { paxType: 'ADULT', title: 'Mr', firstName: 'Hari', lastName: 'Rai', gender: 'MALE', nationality: 'NP' },
        ],
        contact: { name: 'Sita Rai', email: 'book@x.test', phone: '9851000000' },
        saveTravellers: true,
      });
    expect(r.status).toBe(201);
    const list = (await c.get('/api/me/travellers')).body.travellers;
    expect(list).toHaveLength(2);
    expect(list.find((t: { firstName: string }) => t.firstName === 'Sita')).toMatchObject({ title: 'Mrs', dateOfBirth: '1990-04-12', lastUsedAt: expect.any(String) });
    expect(list.map((t: { firstName: string }) => t.firstName).sort()).toEqual(['Hari', 'Sita']);
  });

  it('guests and opt-outs save nothing', async () => {
    const c = await customer('nosave@x.test');
    const s = await c.post('/api/flights/search').send({ origin: 'KTM', destination: 'BWA', departureDate: futureDate(26), tripType: 'ONE_WAY', adults: 1, children: 0 });
    await c
      .post('/api/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Thapa', gender: 'MALE', nationality: 'NP' }], contact: { name: 'Ram Thapa', email: 'nosave@x.test', phone: '9851000000' } });
    expect((await c.get('/api/me/travellers')).body.travellers).toEqual([]);
  });
});

describe('payments and refunds history', () => {
  it('lists the customer’s own payments and refunds only', async () => {
    const c = await customer('history@x.test');
    expect((await c.get('/api/me/payments')).body).toEqual({ payments: [], refunds: [] });
    const s = await c.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(27), tripType: 'ONE_WAY', adults: 1, children: 0 });
    const b = (
      await c
        .post('/api/bookings')
        .set('Idempotency-Key', randomUUID())
        .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Gita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' }], contact: { name: 'Gita Rai', email: 'history@x.test', phone: '9851000000' } })
    ).body.booking;
    const [booking] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    const [pay] = await db().insert(schema.payments).values({ bookingId: booking.id, gateway: 'esewa', merchantReference: `${b.reference}-HIST01`, amount: b.totalAmount, status: 'SUCCESS', verifiedAt: new Date() }).returning();
    await db().insert(schema.refunds).values({ bookingId: booking.id, paymentId: pay.id, status: 'PENDING', amount: 1000, reason: 'Flight cancelled by airline' });
    const r = (await c.get('/api/me/payments')).body;
    expect(r.payments).toEqual([expect.objectContaining({ bookingReference: b.reference, methodName: 'eSewa', amount: b.totalAmount, status: 'SUCCESS', productType: 'FLIGHT' })]);
    expect(r.refunds).toEqual([expect.objectContaining({ bookingReference: b.reference, amount: 1000, status: 'PENDING', methodName: 'eSewa', reason: 'Flight cancelled by airline' })]);

    const other = await customer('history2@x.test');
    expect((await other.get('/api/me/payments')).body).toEqual({ payments: [], refunds: [] });
  });
});
