import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { couponLimitProblems, DEFAULT_COUPON_LIMITS } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { bustCmsCache } from '../../src/modules/cms/cms-cache';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * Coupons in the CMS (4.2): marketing writes a coupon, someone else approves it, publishing makes it usable at
 * checkout, Operations' limits hold, marketing sees usage without bookings or the ledger, promotions advertise
 * only live coupons, and the Offers page lists the ones marketing chose.
 */

const H = { 'X-Requested-With': 'yatrahyve' };
const PASSWORD = 'cms-password-1234';
const DEP = futureDate(20);
const FEE = 400;
const adult = { paxType: 'ADULT', title: 'Mr', firstName: 'Hari', lastName: 'Thapa', gender: 'MALE', nationality: 'NP' };

let h: Harness;
let seq = 0;

async function cmsUser(email: string, role: string) {
  await insertStaff(h.db, email, role, PASSWORD, `${role} user`);
  const agent = supertest.agent(h.app);
  const r = await agent.post('/api/cms/admin/auth/login').set(H).send({ email, password: PASSWORD });
  expect(r.status).toBe(200);
  return {
    agent,
    get: (u: string) => agent.get(`/api/cms/admin${u}`),
    post: (u: string, b: object = {}) => agent.post(`/api/cms/admin${u}`).set(H).send(b),
    patch: (u: string, b: object = {}) => agent.patch(`/api/cms/admin${u}`).set(H).send(b),
    del: (u: string) => agent.delete(`/api/cms/admin${u}`).set(H),
  };
}
type Cms = Awaited<ReturnType<typeof cmsUser>>;

let marketing: Cms, marketing2: Cms, admin: Cms, editor: Cms;
let finance: Awaited<ReturnType<typeof opsAgent>>;

const pub = (u: string) => {
  bustCmsCache();
  return supertest(h.app).get(`/api/cms${u}`);
};

const code = () => `MK${++seq}${randomUUID().slice(0, 5).toUpperCase()}`;
const couponData = (o: Record<string, unknown> = {}) => ({ code: code(), calc: 'FIXED', value: 200, budget: 5000, audience: 'EVERYONE', ...o });

/** Marketing writes and submits; the CMS Administrator approves and publishes. */
async function liveCoupon(data: Record<string, unknown>, title = 'Test coupon') {
  const c = await marketing.post('/entries', { type: 'coupon', title, data });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const id = c.body.entry.id as string;
  expect((await marketing.post(`/entries/${id}/submit`)).status).toBe(200);
  const a = await admin.post(`/entries/${id}/approve`);
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  const p = await admin.post(`/entries/${id}/publish`);
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  return { id, code: c.body.entry.data.code as string };
}

async function offerId() {
  const r = await supertest(h.app).post('/api/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(r.status).toBe(200);
  return r.body.outbound[0].offerId as string;
}
const checkCode = async (c: string) => supertest(h.app).post('/api/coupons/check').set(H).send({ code: c, flight: { outboundOfferId: await offerId() } });

beforeAll(async () => {
  h = await createHarness({ CMS_CACHE_SECONDS: '30' });
  await h.get('/api/airports');
  await db().insert(schema.pricingRules).values({ calc: 'FIXED', status: 'ACTIVE', publishedAt: new Date(), priority: 0, name: 'Flight fee', kind: 'SERVICE_FEE', value: FEE, productType: 'FLIGHT' });
  marketing = await cmsUser('mk@cms.test', 'MARKETING_MANAGER');
  marketing2 = await cmsUser('mk2@cms.test', 'MARKETING_MANAGER');
  admin = await cmsUser('admin@cms.test', 'CMS_ADMIN');
  editor = await cmsUser('editor@cms.test', 'CONTENT_EDITOR');
  finance = await opsAgent(h.app, h.db, 'finance@ops.test', 'FINANCE_MANAGER');
});
afterAll(async () => h.close());

describe('coupon workflow in the CMS (4.2)', () => {
  it('goes live only after someone else approves it, and is then usable at checkout', async () => {
    const data = couponData({ value: 250 });
    const c = await marketing.post('/entries', { type: 'coupon', title: 'Dashain 250 off', data: { ...data, code: ` ${data.code.toLowerCase()} ` } });
    expect(c.status).toBe(201);
    expect(c.body.entry.data.code).toBe(data.code); // stored upper-case, trimmed
    const id = c.body.entry.id;

    // A draft never reaches pricing: the code is unknown.
    expect((await checkCode(data.code)).body.error.details.reason).toBe('UNKNOWN');

    // Marketing can't publish (no publish right), and even a publisher must have it approved first.
    expect((await marketing.post(`/entries/${id}/publish`)).status).toBe(403);
    expect((await admin.post(`/entries/${id}/publish`)).status).toBe(403);

    await marketing.post(`/entries/${id}/submit`);
    // Coupons can't be approved by a marketing manager without the approve right…
    expect((await marketing2.post(`/entries/${id}/approve`)).status).toBe(403);
    expect((await admin.post(`/entries/${id}/schedule`, { scheduledAt: new Date(Date.now() + 3_600_000).toISOString() })).status).toBe(403);
    const ok = await admin.post(`/entries/${id}/approve`);
    expect(ok.status).toBe(200);
    expect((await admin.post(`/entries/${id}/schedule`, { scheduledAt: new Date(Date.now() + 3_600_000).toISOString() })).body.error.message).toMatch(/valid from/);
    expect((await admin.post(`/entries/${id}/publish`)).status).toBe(200);

    const [row] = await db().select().from(schema.coupons).where(eq(schema.coupons.code, data.code));
    expect(row).toMatchObject({ status: 'ACTIVE', name: 'Dashain 250 off', calc: 'FIXED', cmsEntryId: id, budget: 5000 });
    expect(Number(row.value)).toBe(250);

    const r = await checkCode(data.code.toLowerCase());
    expect(r.status).toBe(200);
    expect(r.body.coupon).toMatchObject({ code: data.code, discount: 250 });

    const audit = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, id));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['cms.entry.create', 'cms.entry.submit', 'cms.entry.approve', 'cms.entry.publish']));
  });

  it('needs an approver other than the person who wrote or submitted it', async () => {
    const c = await admin.post('/entries', { type: 'coupon', title: 'Admin wrote this', data: couponData() });
    expect(c.status).toBe(201);
    await admin.post(`/entries/${c.body.entry.id}/submit`);
    const r = await admin.post(`/entries/${c.body.entry.id}/approve`);
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/someone other than/);
  });

  it('keeps live terms until a changed coupon is approved again; pauses, resumes and retires with the entry', async () => {
    const { id, code: c } = await liveCoupon(couponData({ value: 150 }));
    // Edit the working copy: back to draft, the live coupon is untouched.
    const e = await marketing.patch(`/entries/${id}`, { data: { ...(await marketing.get(`/entries/${id}`)).body.entry.data, value: 300 } });
    expect(e.status).toBe(200);
    expect(e.body.entry.status).toBe('DRAFT');
    expect((await checkCode(c)).body.coupon.discount).toBe(150);
    // The code can't change once live.
    const renamed = await marketing.patch(`/entries/${id}`, { data: { ...e.body.entry.data, code: code() } });
    expect(renamed.status).toBe(400);
    expect(renamed.body.error.message).toMatch(/can't change/);
    // Approved and republished: the new terms apply.
    await marketing.post(`/entries/${id}/submit`);
    await admin.post(`/entries/${id}/approve`);
    await admin.post(`/entries/${id}/publish`);
    expect((await checkCode(c)).body.coupon.discount).toBe(300);
    const [row] = await db().select().from(schema.coupons).where(eq(schema.coupons.code, c));
    expect(row.version).toBe(2);

    // Deactivating pauses it at once; activating resumes it.
    const off = await marketing.patch(`/entries/${id}`, { isActive: false });
    expect(off.status).toBe(200);
    expect((await checkCode(c)).body.error.details.reason).toBe('INACTIVE');
    await marketing.patch(`/entries/${id}`, { isActive: true });
    expect((await checkCode(c)).status).toBe(200);

    // Unpublishing pauses; archiving retires.
    await admin.post(`/entries/${id}/unpublish`);
    expect((await db().select().from(schema.coupons).where(eq(schema.coupons.code, c)))[0].status).toBe('PAUSED');
    await admin.post(`/entries/${id}/archive`);
    expect((await db().select().from(schema.coupons).where(eq(schema.coupons.code, c)))[0].status).toBe('RETIRED');
    expect((await checkCode(c)).body.error.details.reason).toBe('INACTIVE');
  });

  it('never reuses a code', async () => {
    const { code: c } = await liveCoupon(couponData());
    const again = await marketing.post('/entries', { type: 'coupon', title: 'Copy', data: couponData({ code: c }) });
    expect(again.status).toBe(409);
    const draft = couponData();
    expect((await marketing.post('/entries', { type: 'coupon', title: 'First', data: draft })).status).toBe(201);
    expect((await marketing.post('/entries', { type: 'coupon', title: 'Second', data: { ...draft } })).status).toBe(409);
  });

  it('validates the terms', async () => {
    const bad = async (o: Record<string, unknown>) => (await marketing.post('/entries', { type: 'coupon', title: 'Bad', data: couponData(o) })).status;
    expect(await bad({ code: 'A' })).toBe(400);
    expect(await bad({ calc: 'PERCENT', value: 150 })).toBe(400);
    expect(await bad({ value: 0 })).toBe(400);
    expect(await bad({ validFrom: '2027-01-02T00:00:00Z', validTo: '2027-01-01T00:00:00Z' })).toBe(400);
    expect(await bad({ maxUses: 5, maxUsesPerCustomer: 10 })).toBe(400);
    // Empty form fields mean "no limit".
    const ok = await marketing.post('/entries', { type: 'coupon', title: 'Blanks', data: couponData({ maxDiscount: '', origin: '', validTo: '', maxUses: '' }) });
    expect(ok.status).toBe(201);
    expect(ok.body.entry.data).toMatchObject({ maxDiscount: null, origin: null, validTo: null, maxUses: null, products: null });
  });
});

describe('limits Operations sets (4.2)', () => {
  it('are checked on approval and publishing, and only pricing.manage can change them', async () => {
    const shared = couponLimitProblems({ calc: 'PERCENT', value: 30, maxDiscount: null, budget: null }, DEFAULT_COUPON_LIMITS);
    expect(shared).toHaveLength(3);

    expect((await finance.get('/api/admin/pricing/coupon-limits')).body.limits).toMatchObject({ maxPercent: 20, maxDiscountPerBooking: 1000, maxBudget: 100000 });
    // Marketing has no Operations access at all.
    expect([401, 403]).toContain((await marketing.agent.get('/api/admin/pricing/coupon-limits')).status);
    const support = await opsAgent(h.app, h.db, 'support@ops.test', 'CUSTOMER_SUPPORT');
    expect((await support.put('/api/admin/pricing/coupon-limits').send({ maxPercent: 50, maxDiscountPerBooking: null, maxBudget: null })).status).toBe(403);

    const set = await finance.put('/api/admin/pricing/coupon-limits').send({ maxPercent: 15, maxDiscountPerBooking: 500, maxBudget: 20000 });
    expect(set.status).toBe(200);
    expect(set.body.limits).toMatchObject({ maxPercent: 15, maxDiscountPerBooking: 500, maxBudget: 20000, updatedByName: expect.any(String) });
    const [a] = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'pricing.coupon_limits.update'));
    expect(a.metadata).toMatchObject({ after: { maxPercent: 15 } });
    expect((await marketing.get('/coupons/limits')).body.limits.maxPercent).toBe(15);

    // Saving a draft outside the limits is fine; approval refuses it with every problem named.
    const c = await marketing.post('/entries', { type: 'coupon', title: 'Too generous', data: couponData({ calc: 'PERCENT', value: 25, maxDiscount: null, budget: 50000 }) });
    expect(c.status).toBe(201);
    await marketing.post(`/entries/${c.body.entry.id}/submit`);
    const r = await admin.post(`/entries/${c.body.entry.id}/approve`);
    expect(r.status).toBe(400);
    expect(r.body.error.details.problems).toHaveLength(3);

    // Within the limits it goes through.
    await liveCoupon(couponData({ calc: 'PERCENT', value: 15, maxDiscount: 500, budget: 20000 }));

    // Tightened after approval: publishing checks again.
    const late = await marketing.post('/entries', { type: 'coupon', title: 'Approved then tightened', data: couponData({ value: 400, budget: 10000 }) });
    await marketing.post(`/entries/${late.body.entry.id}/submit`);
    expect((await admin.post(`/entries/${late.body.entry.id}/approve`)).status).toBe(200);
    await finance.put('/api/admin/pricing/coupon-limits').send({ maxPercent: 15, maxDiscountPerBooking: 300, maxBudget: 20000 });
    expect((await admin.post(`/entries/${late.body.entry.id}/publish`)).status).toBe(400);

    await finance.put('/api/admin/pricing/coupon-limits').send({ maxPercent: 20, maxDiscountPerBooking: 1000, maxBudget: 100000 });
  });
});

describe('what marketing sees (4.2)', () => {
  it('shows usage counts and discount totals, with no bookings or customers', async () => {
    const { id, code: c } = await liveCoupon(couponData({ value: 100, maxUses: 10 }));
    const book = await supertest(h.app)
      .post('/api/bookings')
      .set(H)
      .set('Idempotency-Key', randomUUID())
      .send({ outboundOfferId: await offerId(), passengers: [adult], contact: { name: 'Hari Thapa', email: `u${seq}@example.com`, phone: '9841000001' }, couponCode: c });
    expect(book.status, JSON.stringify(book.body)).toBe(201);

    const u = await marketing.get(`/entries/${id}/coupon-usage`);
    expect(u.status).toBe(200);
    expect(u.body.usage).toEqual({ code: c, status: 'ACTIVE', usage: { reserved: 1, redeemed: 0, released: 0, discountGiven: 0, discountReserved: 100 }, maxUses: 10, budget: 5000, budgetLeft: 4900 });
    expect(JSON.stringify(u.body)).not.toMatch(/Hari|example\.com|reference/);

    // Content editors without the coupons area don't see coupon entries at all.
    expect((await editor.get('/entries?type=coupon')).body.entries).toEqual([]);
    expect((await editor.get(`/entries/${id}`)).status).toBe(404);
    expect((await editor.get(`/entries/${id}/coupon-usage`)).status).toBe(404);
    expect((await editor.get('/coupons/linkable')).status).toBe(403);
    expect((await editor.post('/entries', { type: 'coupon', title: 'Nope', data: couponData() })).status).toBe(403);
  });
});

describe('promotions and the Offers page (4.2)', () => {
  it('a promotion that advertises a discount links a live coupon, and hides when the coupon stops', async () => {
    const draft = await marketing.post('/entries', { type: 'coupon', title: 'Not live yet', data: couponData() });
    const notLive = draft.body.entry.data.code;
    const { id: cid, code: c } = await liveCoupon(couponData({ calc: 'PERCENT', value: 10, maxDiscount: 300, showOnOffersPage: true }), 'Tihar 10%');

    const linkable = (await marketing.get('/coupons/linkable')).body.coupons;
    expect(linkable.find((x: any) => x.code === c)).toMatchObject({ live: true, status: 'ACTIVE', name: 'Tihar 10%' });
    expect(linkable.find((x: any) => x.code === notLive)).toMatchObject({ live: false, status: 'NOT_PUBLISHED' });

    // Discount wording with no coupon, or with one that isn't live, can't be approved.
    const promo = async (data: Record<string, unknown>) => {
      const p = await marketing.post('/entries', { type: 'promotion', title: '10% off for Tihar', data: { placement: 'HOME_STRIP', ...data } });
      expect(p.status).toBe(201);
      await marketing.post(`/entries/${p.body.entry.id}/submit`);
      return { id: p.body.entry.id as string, approve: await admin.post(`/entries/${p.body.entry.id}/approve`) };
    };
    expect((await promo({})).approve.body.error.message).toMatch(/Link the coupon/);
    expect((await promo({ couponCode: notLive })).approve.body.error.message).toMatch(/isn't live/);
    const good = await promo({ couponCode: c.toLowerCase(), description: 'Use the code at checkout' });
    expect(good.approve.status).toBe(200);
    expect((await admin.post(`/entries/${good.id}/publish`)).status).toBe(200);

    let strip = (await pub('/promotions?placement=HOME_STRIP')).body.promotions;
    expect(strip.find((p: any) => p.id === good.id).data.coupon).toMatchObject({ code: c, calc: 'PERCENT', value: 10, maxDiscount: 300 });
    const offers = (await pub('/offers')).body.offers;
    expect(offers.find((o: any) => o.code === c)).toMatchObject({ name: 'Tihar 10%', value: 10 });
    expect(JSON.stringify(offers)).not.toMatch(/usage|budget|maxUses"/);

    // Pause the coupon: the promotion disappears rather than advertise a code that won't work.
    await marketing.patch(`/entries/${cid}`, { isActive: false });
    strip = (await pub('/promotions?placement=HOME_STRIP')).body.promotions;
    expect(strip.find((p: any) => p.id === good.id)).toBeUndefined();
    expect((await pub('/offers')).body.offers.find((o: any) => o.code === c)).toBeUndefined();
    await marketing.patch(`/entries/${cid}`, { isActive: true });
  });

  it('lists only coupons marketing chose, that have started and have uses left', async () => {
    const hidden = await liveCoupon(couponData({ showOnOffersPage: false }));
    const later = await liveCoupon(couponData({ showOnOffersPage: true, validFrom: new Date(Date.now() + 86_400_000).toISOString() }));
    const listed = await liveCoupon(couponData({ showOnOffersPage: true, validTo: new Date(Date.now() + 86_400_000).toISOString() }));
    const codes = (await pub('/offers')).body.offers.map((o: any) => o.code);
    expect(codes).toContain(listed.code);
    expect(codes).not.toContain(hidden.code);
    expect(codes).not.toContain(later.code);
    expect(codes[0]).toBe(listed.code); // soonest-ending first
    const sitemap = await supertest(h.app).get('/api/cms/sitemap.xml');
    expect(sitemap.text).toMatch(/\/offers</);
  });
});
