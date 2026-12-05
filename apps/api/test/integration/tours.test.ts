import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BookingSummary, TourCard, TourDepartureAdmin, TourPackageView, TourQuote } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { getBookingByRef } from '../../src/modules/bookings/booking-view';
import { expireHolds } from '../../src/modules/bookings/orchestrator';
import { createCoupon } from '../../src/modules/pricing/coupons.service';
import { resetTourContent } from '../../src/modules/tours/tours.service';
import { ensureTourSamples } from '../../src/modules/tours/tour-admin.service';
import type { Env } from '../../src/config/env';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 6.5 — Tours and activities: packages and departures managed in Operations, browsing and a party's price (group,
 * child and guide prices), places held while paying and confirmed after payment through the own-inventory supplier,
 * capacity under concurrent bookings, expiry, cancellation under the package's terms, the voucher and email, the
 * Business portal, the CMS's featured tours, coupons and the product switch.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `pw-${randomUUID()}`;
type Ops = Awaited<ReturnType<typeof opsAgent>>;
let h: Harness;
let ops: Ops;
let analyst: Ops;
let portal: ReturnType<typeof supertest.agent>;

const day = (n: number) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;

const contact = (tag = randomUUID().slice(0, 6)) => ({ name: 'Sita Rai', email: `tour-${tag}@example.com`, phone: '9841000000' });
const adult = (first = 'Ram', last = 'Sharma', title = 'Mr') => ({ type: 'ADULT', title, firstName: first, lastName: last });
const child = (first = 'Asha', age: number | null = 8) => ({ type: 'CHILD', title: 'Miss', firstName: first, lastName: 'Sharma', age });

function pkgBody(code: string, extra: Record<string, unknown> = {}) {
  return {
    code,
    slug: code.toLowerCase(),
    title: `Test trek ${code}`,
    category: 'TREK',
    destination: 'Pokhara',
    region: 'Annapurna',
    durationDays: 3,
    durationHours: '',
    difficulty: 'MODERATE',
    summary: 'A short trek for the tests.',
    operatorKind: 'PARTNER',
    operatorName: 'Test Treks Pvt. Ltd.',
    operatorPhone: '061-555000',
    operatorEmail: '',
    meetingPoint: 'Lakeside, Pokhara',
    startTime: '07:00',
    minAge: 6,
    maxTravellers: 8,
    itinerary: [
      { day: 1, title: 'Start', description: 'Walk in.', overnight: 'Tikhedhunga', meals: 'Dinner' },
      { day: 3, title: 'Back', description: 'Walk out.' },
    ],
    inclusions: ['Permits', 'Guide'],
    exclusions: ['Insurance'],
    guideAvailable: true,
    guidePrice: 3000,
    guideNote: 'Private guide',
    cancelFreeDays: 7,
    cancelChargePercent: 40,
    ...extra,
  };
}

const depBody = (inDays: number, extra: Record<string, unknown> = {}) => ({ departureDate: day(inDays), startTime: '07:00', capacity: 6, adultPrice: 10000, childPrice: 6000, groupMinSize: 4, groupAdultPrice: 9000, note: '', ...extra });

/** A published package with departures (days ahead → extra fields). */
async function makeTour(code: string, deps: [number, Record<string, unknown>?][] = [[20]], extra: Record<string, unknown> = {}) {
  const p = await ops.post('/api/admin/tours/packages').send(pkgBody(code, extra));
  expect(p.status, JSON.stringify(p.body)).toBe(201);
  const id = p.body.package.id as string;
  const departures: TourDepartureAdmin[] = [];
  for (const [n, x] of deps) {
    const d = await ops.post(`/api/admin/tours/packages/${id}/departures`).send(depBody(n, x));
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    departures.push(d.body.departure);
  }
  expect((await ops.put(`/api/admin/tours/packages/${id}/status`).send({ status: 'PUBLISHED' })).status).toBe(200);
  return { id, slug: code.toLowerCase(), departures };
}

async function book(v: Visitor, departureId: string, travellers: unknown[] = [adult()], extra: Record<string, unknown> = {}) {
  return v.post('/api/tours/bookings').set('Idempotency-Key', randomUUID()).send({ departureId, travellers, contact: contact(), ...extra });
}

async function pay(v: Visitor, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

const status = async (v: Visitor, ref: string) => (await v.get(`/api/bookings/${ref}`)).body.booking as BookingSummary;
const placesLeft = async (slug: string, depId: string) => ((await visitor().get(`/api/tours/${slug}`)).body.tour as TourPackageView).departureList.find((d) => d.id === depId)!.placesLeft;

async function confirmed(depId: string, travellers: unknown[] = [adult()]) {
  const v = visitor();
  const r = await book(v, depId, travellers);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  await pay(v, ref);
  const done = await waitFor(() => status(v, ref), (x) => x.status === 'TICKETED');
  return { v, ref, booking: done };
}

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'tour.ops@x.test', 'OPERATIONS_MANAGER');
  analyst = await opsAgent(h.app, h.db, 'tour.analyst@x.test', 'REPORTING_ANALYST');
  const staff = await insertStaff(h.db, 'tour.staff@x.test', 'AGENCY_MANAGER', PW);
  const a = await createAgency({ legalName: 'Tour Travels Pvt Ltd', email: 'owner@tour.test' }, staff.id);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email: 'owner@tour.test', fullName: 'Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  const t = await requestTopup({ agencyId: a.id, amount: 2_000_000, method: 'BANK_TRANSFER', bankReference: 'TOUR-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  const fin = await insertStaff(h.db, 'tour.fin@x.test', 'FINANCE_MANAGER', PW);
  await decideTopup(t.id, true, fin.id, 'received');
  portal = supertest.agent(h.app);
  expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@tour.test', password: PW })).status).toBe(200);
});
afterAll(async () => h.close());

describe('Operations: packages and departures (6.5)', () => {
  it('creates, validates, publishes and lists packages; only tour managers change them', async () => {
    const bad = await ops.post('/api/admin/tours/packages').send(pkgBody('BAD-1', { guidePrice: '', itinerary: [{ day: 9, title: 'x', description: 'y' }] }));
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/guide’s price|past the end/);
    expect((await analyst.post('/api/admin/tours/packages').send(pkgBody('NOPE-1'))).status).toBe(403);

    const p = await ops.post('/api/admin/tours/packages').send(pkgBody('OPS-TREK'));
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body.package).toMatchObject({ status: 'DRAFT', sample: false, hasContent: false, code: 'OPS-TREK', durationHours: null, operatorEmail: null });
    expect((await ops.post('/api/admin/tours/packages').send(pkgBody('OPS-TREK'))).status).toBe(409);

    // A draft isn't on sale.
    expect((await visitor().get('/api/tours/ops-trek')).status).toBe(404);
    const past = await ops.post(`/api/admin/tours/packages/${p.body.package.id}/departures`).send(depBody(0));
    expect(past.status).toBe(400);
    const halfGroup = await ops.post(`/api/admin/tours/packages/${p.body.package.id}/departures`).send(depBody(10, { groupAdultPrice: '' }));
    expect(halfGroup.status).toBe(400);
    const d = await ops.post(`/api/admin/tours/packages/${p.body.package.id}/departures`).send(depBody(10));
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body.departure).toMatchObject({ capacity: 6, placesLeft: 6, confirmed: 0, held: 0, status: 'OPEN' });
    expect((await ops.post(`/api/admin/tours/packages/${p.body.package.id}/departures`).send(depBody(10))).status).toBe(409);

    expect((await ops.put(`/api/admin/tours/packages/${p.body.package.id}/status`).send({ status: 'PUBLISHED' })).status).toBe(200);
    const list = await ops.get('/api/admin/tours/packages?status=PUBLISHED');
    expect(list.body.packages.find((x: { code: string }) => x.code === 'OPS-TREK')).toMatchObject({ upcomingDepartures: 1 });
    expect((await visitor().get('/api/tours/ops-trek')).status).toBe(200);
  });
});

describe('browse, price and book (6.5)', () => {
  it('lists packages with their from-price and shows a package with departures, terms and guide', async () => {
    await makeTour('BROWSE-1', [[15], [25, { adultPrice: 8000, groupMinSize: '', groupAdultPrice: '' }]]);
    const v = visitor();
    const l = await v.get('/api/tours?category=TREK');
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    const c = (l.body.tours as TourCard[]).find((x) => x.code === 'BROWSE-1')!;
    expect(c).toMatchObject({ fromPrice: 8000, nextDeparture: day(15), departures: 2, sample: false, durationLabel: '3 days', categoryLabel: 'Trek' });
    expect(c.agencyCommissionFrom).toBeUndefined();
    expect(l.body.destinations).toContain('Pokhara');
    expect((await v.get('/api/tours?category=EXPERIENCE')).body.tours.find((x: TourCard) => x.code === 'BROWSE-1')).toBeUndefined();
    expect((await v.get('/api/tours?q=browse-1')).body.tours).toHaveLength(1);

    const t = (await v.get('/api/tours/browse-1')).body.tour as TourPackageView;
    expect(t.departureList).toHaveLength(2);
    expect(t.departureList[0]).toMatchObject({ date: day(15), endDate: day(17), placesLeft: 6, bookable: true, adultPrice: 10000, childPrice: 6000, groupMinSize: 4, groupAdultPrice: 9000 });
    expect(t.guide).toEqual({ available: true, price: 3000, note: 'Private guide' });
    expect(t.cancellation.summary[0]).toMatch(/Free cancellation until 7 days before departure/);
    expect(t.cancellation.summary[1]).toMatch(/keeps 40%/);
    expect(t.content).toBeNull();
  });

  it('prices a party: group price from the group size, children and a private guide, with pricing rules', async () => {
    const { departures } = await makeTour('PRICE-1');
    const v = visitor();
    const q1 = (await v.post('/api/tours/quote').send({ departureId: departures[0].id, adults: 2, children: 1 })).body.quote as TourQuote;
    expect(q1).toMatchObject({ adultPrice: 10000, childPrice: 6000, groupPriceApplied: false, total: 26000, placesLeft: 6 });
    const q2 = (await v.post('/api/tours/quote').send({ departureId: departures[0].id, adults: 3, children: 1, guide: true })).body.quote as TourQuote;
    expect(q2).toMatchObject({ adultPrice: 9000, groupPriceApplied: true, guidePrice: 3000, total: 27000 + 6000 + 3000 });
    expect(q2.breakdown.map((b) => b.label)).toEqual(['Adults (group price from 4)', 'Children (under 12)', 'Private guide']);
    expect((await v.post('/api/tours/quote').send({ departureId: departures[0].id, adults: 9, children: 0 })).status).toBe(400);

    // A service fee rule on tours applies to every traveller.
    const [rule] = await db().insert(schema.pricingRules).values({ name: 'Tour fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 150, productType: 'TOUR', channel: 'B2C', status: 'ACTIVE', publishedAt: new Date() }).returning();
    const q3 = (await v.post('/api/tours/quote').send({ departureId: departures[0].id, adults: 2, children: 0 })).body.quote as TourQuote;
    expect(q3.total).toBe(20300);
    await db().delete(schema.pricingRules).where(eq(schema.pricingRules.id, rule.id));
  });

  it('holds places, confirms after payment with the voucher and email, and lists the tour in Operations', async () => {
    const { departures, slug } = await makeTour('BOOK-1');
    const dep = departures[0];
    const v = visitor();
    // Travellers: a child needs an age under 12 and at least the minimum age.
    const noAge = await book(v, dep.id, [adult(), child('Asha', null)]);
    expect(noAge.status).toBe(400);
    expect(noAge.body.error.details.issues[0].path).toBe('travellers.1.age');
    expect((await book(v, dep.id, [adult(), child('Asha', 4)])).body.error.message).toMatch(/minimum age for this tour is 6/);
    expect((await book(v, dep.id, [adult(), child('Asha', 13)])).status).toBe(400);
    expect((await book(v, dep.id, [child('Asha', 8)])).body.error.message).toMatch(/one adult/);

    const r = await book(v, dep.id, [adult(), adult('Gita', 'Sharma', 'Mrs'), child()], { guide: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const b = r.body.booking as BookingSummary;
    expect(b).toMatchObject({ productType: 'TOUR', status: 'RESERVED', totalAmount: 29000 });
    expect(b.statusLabel).toBe('Places on hold — awaiting payment');
    expect(b.holdExpiresAt).toBeTruthy();
    expect(b.tour).toMatchObject({ title: 'Test trek BOOK-1', adults: 2, children: 1, guide: true, departureDate: day(20), endDate: day(22), sample: false, operatorName: 'Test Treks Pvt. Ltd.' });
    expect(b.tour!.travellers).toEqual([
      { name: 'Mr RAM SHARMA', type: 'ADULT', age: null },
      { name: 'Mrs GITA SHARMA', type: 'ADULT', age: null },
      { name: 'Miss ASHA SHARMA', type: 'CHILD', age: 8 },
    ]);
    expect(await placesLeft(slug, dep.id)).toBe(3);
    expect((await v.get(`/api/bookings/${b.reference}/eticket.pdf`)).status).toBe(409);

    await pay(v, b.reference);
    const done = await waitFor(() => status(v, b.reference), (x) => x.status === 'TICKETED');
    expect(done.statusLabel).toBe('Tour confirmed');
    expect(done.pnr).toMatch(/^TR-[0-9A-F]{6}$/);
    expect(done.tour!.confirmedAt).toBeTruthy();
    expect(await placesLeft(slug, dep.id)).toBe(3);
    const pdf = await v.get(`/api/bookings/${b.reference}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(b.reference) && m.subject.includes('tour is confirmed')), (m) => !!m);
    expect(mail?.attachments?.[0]).toMatchObject({ contentType: 'application/pdf', filename: `YatraHyve-Tour-${b.reference}.pdf` });
    expect(JSON.stringify(mail)).toContain('Meet at: Lakeside, Pokhara');

    const list = await ops.get(`/api/admin/bookings?q=${b.reference}`);
    expect(list.body.bookings.find((x: { reference: string }) => x.reference === b.reference).travel).toMatchObject({ departureDate: day(20), tour: { title: 'Test trek BOOK-1', destination: 'Pokhara', travellers: 3 } });
    const pkgs = await ops.get(`/api/admin/tours/packages/${dep.packageId}`);
    expect(pkgs.body.departures[0]).toMatchObject({ confirmed: 3, held: 0, placesLeft: 3, bookings: 1 });
    const manifest = await ops.get(`/api/admin/tours/departures/${dep.id}/manifest`);
    expect(manifest.body.bookings[0]).toMatchObject({ reference: b.reference, guide: true, confirmation: done.pnr });
    expect(manifest.body.bookings[0].travellers[2]).toMatchObject({ name: 'Miss ASHA SHARMA', type: 'CHILD', age: 8 });
    // Capacity can't drop below the places sold; a departure with bookings can't be cancelled.
    expect((await ops.put(`/api/admin/tours/departures/${dep.id}`).send(depBody(20, { capacity: 2 }))).status).toBe(400);
    expect((await ops.put(`/api/admin/tours/departures/${dep.id}`).send(depBody(21))).status).toBe(409);
    expect((await ops.put(`/api/admin/tours/departures/${dep.id}/status`).send({ status: 'CANCELLED' })).status).toBe(409);
    expect((await ops.put(`/api/admin/tours/departures/${dep.id}`).send(depBody(20, { capacity: 10, adultPrice: 11000 }))).status).toBe(200);
    expect(await placesLeft(slug, dep.id)).toBe(7);
  });

  it('never sells more places than the departure has, even when bookings race', async () => {
    const { departures, slug } = await makeTour('RACE-1', [[30, { capacity: 3 }]]);
    const dep = departures[0];
    const tries = await Promise.all([0, 1, 2, 3].map((i) => book(visitor(), dep.id, [adult(`Ram${'abcd'[i]}`), adult(`Hari${'abcd'[i]}`)])));
    const ok = tries.filter((t) => t.status === 201);
    expect(ok).toHaveLength(1);
    expect(tries.filter((t) => t.status === 409).every((t) => t.body.error.code === 'SEAT_UNAVAILABLE')).toBe(true);
    expect(await placesLeft(slug, dep.id)).toBe(1);
    const last = await book(visitor(), dep.id, [adult('Solo')]);
    expect(last.status).toBe(201);
    const full = await book(visitor(), dep.id, [adult('Late')]);
    expect(full.status).toBe(409);
    expect(full.body.error.message).toMatch(/full/);
    const card = (await visitor().get('/api/tours')).body.tours.find((x: TourCard) => x.code === 'RACE-1');
    expect(card.fromPrice).toBeNull();
  });

  it('releases places when an unpaid booking is cancelled or its hold lapses; a late payment then fails on a full departure', async () => {
    const { departures, slug } = await makeTour('HOLD-1', [[40, { capacity: 2 }]]);
    const dep = departures[0];
    const v = visitor();
    const a = await book(v, dep.id, [adult()]);
    expect(await placesLeft(slug, dep.id)).toBe(1);
    expect((await v.get(`/api/bookings/${a.body.booking.reference}/cancellation`)).body.quote.mode).toBe('FREE');
    expect((await v.post(`/api/bookings/${a.body.booking.reference}/cancel`).send({ reason: 'Changed plans' })).status).toBe(200);
    expect(await placesLeft(slug, dep.id)).toBe(2);

    const w = visitor();
    const late = await book(w, dep.id, [adult('Late'), adult('Later')]);
    const ref = late.body.booking.reference as string;
    const row = await getBookingByRef(ref);
    await db().update(schema.bookings).set({ holdExpiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.bookings.id, row.id));
    await db().update(schema.tourAllocations).set({ heldUntil: new Date(Date.now() - 60_000) }).where(eq(schema.tourAllocations.reference, row.providerTransactionId));
    expect(await expireHolds()).toBeGreaterThan(0);
    expect((await getBookingByRef(ref)).status).toBe('EXPIRED');
    const [alloc] = await db().select().from(schema.tourAllocations).where(eq(schema.tourAllocations.reference, row.providerTransactionId));
    expect(alloc.status).toBe('RELEASED');
    expect(await placesLeft(slug, dep.id)).toBe(2);

    // Someone else takes the places; the late payment can't be confirmed, so Operations refunds it.
    await confirmed(dep.id, [adult('Fast'), adult('Faster')]);
    await db().update(schema.bookings).set({ status: 'RESERVED', holdExpiresAt: new Date(Date.now() + 600_000) }).where(eq(schema.bookings.id, row.id));
    await pay(w, ref);
    const failed = await waitFor(() => getBookingByRef(ref), (x) => x.status === 'TICKETING_FAILED');
    expect(failed.lastError).toMatch(/hold ended before payment/);
  });
});

describe('cancellation (6.5)', () => {
  it('free until N days before departure: refund all but the service fee', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Tour fee (cancel)', kind: 'SERVICE_FEE', calc: 'FIXED', value: 200, productType: 'TOUR', channel: 'B2C', supplierCode: 'yatrahyve-tours', status: 'ACTIVE', publishedAt: new Date() });
    const { departures, slug } = await makeTour('CXL-FREE', [[20]]);
    const { v, ref, booking } = await confirmed(departures[0].id, [adult(), adult('Gita', 'Sharma', 'Mrs')]);
    expect(booking.totalAmount).toBe(20400);
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q).toMatchObject({ mode: 'INSTANT', operatorCharge: 0, serviceFee: 400, refundAmount: 20000 });
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Trip postponed' })).status).toBe(200);
    const after = await status(v, ref);
    expect(['CANCELLED', 'REFUND_PENDING']).toContain(after.status);
    expect(after.tour!.cancelledAt).toBeTruthy();
    expect(await placesLeft(slug, departures[0].id)).toBe(6);
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, (await getBookingByRef(ref)).id));
    expect(refund.amount).toBe(20000);
  });

  it('within the charge period the operator keeps its share; on the departure date nothing can be cancelled', async () => {
    const { departures } = await makeTour('CXL-LATE', [[3], [5]]);
    const { v, ref } = await confirmed(departures[0].id, [adult()]);
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q).toMatchObject({ mode: 'INSTANT', chargePercent: 40, operatorCharge: 4000 });
    expect(q.refundAmount).toBe(10200 - 200 - 4000);
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Ill' })).status).toBe(200);

    const other = await confirmed(departures[1].id, [adult('Bikash', 'Gurung')]);
    const b = await getBookingByRef(other.ref);
    await db().update(schema.bookingTours).set({ departureDate: day(0) }).where(eq(schema.bookingTours.bookingId, b.id));
    const none = (await other.v.get(`/api/bookings/${other.ref}/cancellation`)).body.quote;
    expect(none.mode).toBe('NONE');
    expect((await other.v.post(`/api/bookings/${other.ref}/cancel`).send({ reason: 'x' })).status).toBe(409);
  });
});

describe('portal, CMS, coupons and switches (6.5)', () => {
  it('the Business portal browses with commission and books from the wallet', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Tour agency commission', kind: 'AGENCY_COMMISSION', calc: 'PERCENT', value: 5, productType: 'TOUR', channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() });
    await db().insert(schema.pricingRules).values({ name: 'Tour B2B markup', kind: 'MARKUP', calc: 'PERCENT', value: 10, productType: 'TOUR', channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() });
    const { departures, slug } = await makeTour('B2B-1');
    const l = await portal.get('/api/b2b/tours').set(H);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    expect(l.body.tours.find((x: TourCard) => x.code === 'B2B-1').agencyCommissionFrom).toBeGreaterThan(0);
    const t = (await portal.get(`/api/b2b/tours/${slug}`).set(H)).body.tour as TourPackageView;
    expect(t.departureList[0].agencyCommissionPerAdult).toBeGreaterThan(0);
    const q = (await portal.post('/api/b2b/tours/quote').set(H).send({ departureId: departures[0].id, adults: 2, children: 0 })).body.quote as TourQuote;
    expect(q.agencyCommission).toBeGreaterThan(0);
    expect(q.customerPrice).toBe(q.total);
    const r = await portal.post('/api/b2b/tours/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ departureId: departures[0].id, travellers: [adult('Hari', 'Thapa'), adult('Maya', 'Thapa', 'Mrs')], contact: contact() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference as string;
    const paid = await portal.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const done = await waitFor(async () => (await portal.get(`/api/b2b/bookings/${ref}`)).body.booking as BookingSummary, (b) => b.status === 'TICKETED');
    expect(done.tour?.title).toBe('Test trek B2B-1');
    const item = (await portal.get('/api/b2b/bookings')).body.items.find((x: { reference: string }) => x.reference === ref);
    expect(item).toMatchObject({ route: 'Test trek B2B-1, Pokhara', travelDate: day(20) });
  });

  it('the CMS adds text and photos and features tours on the homepage', async () => {
    await makeTour('CMS-1');
    const data = { packageCode: 'CMS-1', description: 'Sunrise over the Annapurnas.', body: '<p>Long text</p>', highlights: ['Poon Hill sunrise'], imageId: null, gallery: [], featured: true, popularity: 50 };
    await db().insert(schema.cmsEntries).values({ type: 'tour', title: 'CMS-1 page', status: 'PUBLISHED', data, publishedData: data, publishedTitle: 'CMS-1 page', publishedAt: new Date() });
    resetTourContent();
    const f = await visitor().get('/api/tours/featured');
    expect(f.status).toBe(200);
    expect(f.body.tours.map((x: TourCard) => x.code)).toEqual(['CMS-1']);
    expect(f.body.tours[0]).toMatchObject({ summary: 'Sunrise over the Annapurnas.', featured: true });
    const t = (await visitor().get('/api/tours/cms-1')).body.tour as TourPackageView;
    expect(t.content).toMatchObject({ highlights: ['Poon Hill sunrise'], body: '<p>Long text</p>' });
    const home = await visitor().get('/api/cms/homepage');
    expect(home.body.layout.sections.map((s: { key: string }) => s.key)).toContain('tours');
    const pkgs = await ops.get('/api/admin/tours/packages');
    expect(pkgs.body.packages.find((x: { code: string }) => x.code === 'CMS-1').hasContent).toBe(true);
  });

  it('takes a coupon for tours', async () => {
    const { departures } = await makeTour('COUPON-1');
    const code = `TREK-${randomUUID().slice(0, 6).toUpperCase()}`;
    await createCoupon(
      { code, name: 'Trek 150 off', description: null, calc: 'FIXED', value: 150, maxDiscount: null, minSpend: null, products: ['TOUR'], supplierCodes: null, origin: null, destination: null, audience: 'EVERYONE', validFrom: null, validTo: null, maxUses: null, maxUsesPerCustomer: null, budget: null },
      null,
      'ACTIVE',
    );
    await db().insert(schema.pricingRules).values({ name: 'Tour fee for coupon', kind: 'SERVICE_FEE', calc: 'FIXED', value: 600, productType: 'TOUR', channel: 'B2C', status: 'ACTIVE', publishedAt: new Date() });
    const v = visitor();
    const check = await v.post('/api/coupons/check').send({ code, tour: { departureId: departures[0].id, adults: 1 } });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body.coupon).toMatchObject({ discount: 150 });
    const r = await book(v, departures[0].id, [adult()], { couponCode: code });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await getBookingByRef(r.body.booking.reference)).couponCode).toBe(code);
  });

  it('stops selling when switched off; sample packages exist only outside production', async () => {
    expect((await ops.put('/api/admin/products/TOUR').send({ B2C: false, note: 'Season closed' })).status).toBe(200);
    const off = await visitor().get('/api/tours');
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await visitor().get('/api/tours/featured')).body.tours).toEqual([]);
    expect((await portal.get('/api/b2b/tours').set(H)).status).toBe(200);
    expect((await ops.put('/api/admin/products/TOUR').send({ B2C: true, note: 'Open' })).status).toBe(200);

    // The database already has packages, so no samples are added; production never adds them.
    expect(await ensureTourSamples({ NODE_ENV: 'test', TOURS_SAMPLE_DATA: true } as Env)).toBe(0);
    await db().delete(schema.tourAllocations);
    await db().delete(schema.bookingTours);
    await db().delete(schema.tourPackages);
    expect(await ensureTourSamples({ NODE_ENV: 'production', TOURS_SAMPLE_DATA: true } as Env)).toBe(0);
    expect(await ensureTourSamples({ NODE_ENV: 'test', TOURS_SAMPLE_DATA: false } as Env)).toBe(0);
    expect(await ensureTourSamples({ NODE_ENV: 'test', TOURS_SAMPLE_DATA: true } as Env)).toBe(3);
    const samples = (await visitor().get('/api/tours')).body.tours as TourCard[];
    expect(samples).toHaveLength(3);
    expect(samples.every((t) => t.sample && /\(sample\)/.test(t.title) && t.fromPrice !== null)).toBe(true);
  });
});
