import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BookingSummary, InsurancePlanView, InsuranceQuoteResponse, InsuranceTripPrefill, ProductSwitchView } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { MockInsuranceSupplier } from '../../src/integrations/insurance/mock/mock-insurance.supplier';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { getBookingByRef } from '../../src/modules/bookings/booking-view';
import { expireHolds } from '../../src/modules/bookings/orchestrator';
import { reconcileIssuance } from '../../src/modules/tickets/ticketing.service';
import { createCoupon } from '../../src/modules/pricing/coupons.service';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 6.6 — Travel insurance through the insurer contract and its test insurer: switched off until Operations switches it
 * on with the authorisation, quotes by countries, dates and ages (zones, age limits, options), the quote check, travellers
 * with dates of birth and passports, payment then issue (with lookups on unclear answers), the policy schedule and its
 * email, free-look cancellation, the add-on from a tour, the Business portal, coupons and masking.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `pw-${randomUUID()}`;
type Ops = Awaited<ReturnType<typeof opsAgent>>;
let h: Harness;
let ops: Ops;
let portal: ReturnType<typeof supertest.agent>;
let agencyId: string;
let defaultQuote: { status: number; code: string };
let defaultSwitch: ProductSwitchView;

const day = (n: number) => new Date(Date.now() + 5.75 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const START = day(20);
const END = day(33);
/** A date of birth that makes someone `age` on START. */
const bornAged = (age: number, on = START) => {
  const [y, m, d] = on.split('-').map(Number);
  return new Date(Date.UTC(y - age, m - 1, d - 10)).toISOString().slice(0, 10);
};

function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;

const trip = (extra: Record<string, unknown> = {}) => ({ countries: ['TH'], startDate: START, endDate: END, ages: [34, 8], ...extra });
const contact = (tag = randomUUID().slice(0, 6)) => ({ name: 'Sita Rai', email: `ins-${tag}@example.com`, phone: '9841000000' });
const passport = (n = 'PA1234567') => ({ type: 'PASSPORT', number: n, country: 'NP', expiry: day(800) });
const person = (first: string, age: number, title = 'Mr', doc: unknown = passport(`P${first.toUpperCase().slice(0, 3)}12345`), on = START) => ({ title, firstName: first, lastName: 'Sharma', dateOfBirth: bornAged(age, on), nationality: 'NP', document: doc });
const family = () => [person('Ram', 34), person('Asha', 8, 'Miss')];

async function quote(v: Visitor, body: Record<string, unknown> = {}) {
  const r = await v.post('/api/insurance/quote').send(trip(body));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as InsuranceQuoteResponse;
}
const planOf = (q: InsuranceQuoteResponse, tier: string) => q.plans.find((p) => p.tier === tier)!;

async function book(v: Visitor, plan: InsurancePlanView, travellers: unknown[] = family(), extra: Record<string, unknown> = {}) {
  return v.post('/api/insurance/bookings').set('Idempotency-Key', randomUUID()).send({ offerId: plan.offerId, options: [], travellers, declaration: true, contact: contact(), ...extra });
}

async function pay(v: Visitor, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

const status = async (v: Visitor, ref: string) => (await v.get(`/api/bookings/${ref}`)).body.booking as BookingSummary;
const policyRow = async (ref: string) => {
  const b = await getBookingByRef(ref);
  const [p] = await db().select().from(schema.bookingInsurance).where(eq(schema.bookingInsurance.bookingId, b.id));
  return p;
};

/** An issued policy on the Standard plan (trip overrides in `body`). */
async function issued(body: Record<string, unknown> = {}, travellers: unknown[] = family()) {
  const v = visitor();
  const q = await quote(v, body);
  const plan = planOf(q, 'STANDARD');
  const r = await book(v, plan, travellers);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  await pay(v, ref);
  const done = await waitFor(() => status(v, ref), (x) => x.status === 'TICKETED');
  return { v, ref, plan, booking: done };
}

beforeAll(async () => {
  h = await createHarness();
  ops = await opsAgent(h.app, h.db, 'ins.ops@x.test', 'OPERATIONS_MANAGER');
  // Off until Operations switches it on, naming the authorisation.
  const off = await visitor().post('/api/insurance/quote').send(trip());
  defaultQuote = { status: off.status, code: off.body.error?.code };
  defaultSwitch = ((await ops.get('/api/admin/products')).body.products as ProductSwitchView[]).find((p) => p.code === 'INSURANCE')!;
  const noNote = await ops.put('/api/admin/products/INSURANCE').send({ B2C: true, B2B: true });
  expect(noNote.status).toBe(400);
  expect(noNote.body.error.message).toMatch(/authorisation/);
  const on = await ops.put('/api/admin/products/INSURANCE').send({ B2C: true, B2B: true, note: 'Test environment: insurer agency agreement TEST-001' });
  expect(on.status, JSON.stringify(on.body)).toBe(200);

  const staff = await insertStaff(h.db, 'ins.staff@x.test', 'AGENCY_MANAGER', PW);
  const a = await createAgency({ legalName: 'Cover Travels Pvt Ltd', email: 'owner@cover.test' }, staff.id);
  agencyId = a.id;
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email: 'owner@cover.test', fullName: 'Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  const t = await requestTopup({ agencyId: a.id, amount: 1_000_000, method: 'BANK_TRANSFER', bankReference: 'COVER-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  const fin = await insertStaff(h.db, 'ins.fin@x.test', 'FINANCE_MANAGER', PW);
  await decideTopup(t.id, true, fin.id, 'received');
  portal = supertest.agent(h.app);
  expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@cover.test', password: PW })).status).toBe(200);
});
afterAll(async () => h.close());
beforeEach(() => MockInsuranceSupplier.reset());

describe('the product switch (6.6)', () => {
  it('is off until switched on with the authorisation, which is audited', async () => {
    expect(defaultQuote).toEqual({ status: 503, code: 'PRODUCT_UNAVAILABLE' });
    expect(defaultSwitch.enabled).toEqual({ B2C: false, B2B: false });
    expect(defaultSwitch.status.B2C).toEqual({ available: false, reason: 'SWITCHED_OFF' });
    expect(defaultSwitch.switchOnNote).toMatch(/authorisation/);
    expect(defaultSwitch.suppliers).toEqual([{ code: 'mock-insurance', name: 'Test insurer (mock)', mode: 'mock' }]);
    const view = ((await ops.get('/api/admin/products')).body.products as ProductSwitchView[]).find((p) => p.code === 'INSURANCE')!;
    expect(view.enabled).toEqual({ B2C: true, B2B: true });
    expect(view.note).toMatch(/TEST-001/);
    const [log] = await db().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'product.switch'), eq(schema.auditLogs.entityId, 'INSURANCE')));
    expect(log).toBeTruthy();
    const catalog = (await portal.get('/api/b2b/catalog')).body.products.find((p: { code: string }) => p.code === 'INSURANCE');
    expect(catalog).toMatchObject({ available: true });
  });
});

describe('quotes (6.6)', () => {
  it('quotes three plans for Asia with covers, options and a premium per traveller', async () => {
    const v = visitor();
    const c = await v.get('/api/insurance/countries');
    expect(c.status).toBe(200);
    expect(c.body.countries[0]).toEqual({ code: 'NP', name: 'Nepal' });
    expect(c.body.countries.find((x: { code: string }) => x.code === 'TH')).toEqual({ code: 'TH', name: 'Thailand' });

    const q = await quote(v);
    expect(q).toMatchObject({ zone: 'ASIA', zoneLabel: 'Asia', days: 14, countries: [{ code: 'TH', name: 'Thailand' }] });
    expect(q.plans.map((p) => p.tier)).toEqual(['ESSENTIAL', 'STANDARD', 'PREMIUM']);
    const std = planOf(q, 'STANDARD');
    expect(std).toMatchObject({ supplier: 'mock-insurance', testInventory: true, freeLookDays: 15, excess: { amount: 50, currency: 'USD' } });
    expect(std.insurerName).toMatch(/not a real insurer/);
    expect(std.covers.find((x) => x.code === 'MEDICAL')).toMatchObject({ label: 'Emergency medical expenses', limit: 100_000, currency: 'USD' });
    expect(planOf(q, 'ESSENTIAL').covers.find((x) => x.code === 'TRIP_CANCELLATION')!.limit).toBeNull();
    expect(std.breakdown.length).toBeGreaterThan(0);
    // Each plan costs more than the one below it.
    expect(planOf(q, 'ESSENTIAL').price).toBeLessThan(std.price);
    expect(std.price).toBeLessThan(planOf(q, 'PREMIUM').price);
    expect(std.options.map((o) => o.code)).toEqual(['ADVENTURE', 'HELI_RESCUE']);
    expect(std.options.every((o) => o.price > 0)).toBe(true);
    expect(std.agencyCommission).toBeUndefined();

    // A plan's price with options is the plan plus the options.
    const priced = await v.post(`/api/insurance/offers/${std.offerId}/price`).send({ options: ['ADVENTURE', 'HELI_RESCUE'] });
    expect(priced.status, JSON.stringify(priced.body)).toBe(200);
    expect(priced.body.price.price).toBeCloseTo(std.price + std.options[0].price + std.options[1].price, 2);
    expect((await v.post(`/api/insurance/offers/${std.offerId}/price`).send({ options: ['GADGETS'] })).status).toBe(400);
    // The quoted plan comes back for a reloaded checkout.
    const again = await v.get(`/api/insurance/offers/${std.offerId}`);
    expect(again.body).toMatchObject({ zone: 'ASIA', days: 14, plan: { offerId: std.offerId } });
  });

  it('picks the zone from the countries, and stops plans at their age limit', async () => {
    const v = visitor();
    const us = await quote(v, { countries: ['US', 'GB'] });
    expect(us.zone).toBe('WORLDWIDE');
    expect(planOf(us, 'STANDARD').options.map((o) => o.code)).toEqual(['ADVENTURE']);
    expect((await quote(v, { countries: ['GB'] })).zone).toBe('WORLDWIDE_EXCL_US');
    const np = await quote(v, { countries: ['NP'] });
    expect(np.zone).toBe('NEPAL');
    expect(planOf(np, 'ESSENTIAL').covers.find((c) => c.code === 'MEDICAL')).toMatchObject({ limit: 1_500_000, currency: 'NPR' });
    // Worldwide costs more than Asia for the same trip.
    expect(planOf(us, 'STANDARD').price).toBeGreaterThan(planOf(await quote(v), 'STANDARD').price);

    const older = await quote(v, { ages: [78] });
    expect(older.plans.map((p) => p.tier)).toEqual(['ESSENTIAL', 'STANDARD']);
    expect(older.notOffered).toEqual([{ planName: 'Test Premium', reason: 'Travellers must be 75 or younger.' }]);
  });

  it('refuses bad trips and reports an insurer outage', async () => {
    const v = visitor();
    for (const [body, msg] of [
      [{ startDate: day(-1) }, /past/],
      [{ endDate: day(19) }, /on or after the start/],
      [{ endDate: day(220) }, /at most 180 days/],
      [{ countries: ['ZZ'] }, /Unknown country/],
      [{ ages: [90] }, /older than 85/],
      [{ ages: [] }, /at least one traveller/],
    ] as const) {
      const r = await v.post('/api/insurance/quote').send(trip(body));
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.error.message).toMatch(msg);
    }
    MockInsuranceSupplier.inject({ quote: 'ERROR' });
    expect((await v.post('/api/insurance/quote').send(trip())).status).toBe(502);
  });
});

describe('booking, payment and issue (6.6)', () => {
  it('books a family policy with an option, issues it after payment, with the schedule and its email', async () => {
    const v = visitor();
    const q = await quote(v);
    const plan = planOf(q, 'STANDARD');
    const opt = plan.options.find((o) => o.code === 'ADVENTURE')!;

    // Dates of birth must give the quoted ages; passports are needed abroad; the declaration is required.
    const wrongAge = await book(v, plan, [person('Ram', 40), person('Asha', 8, 'Miss')]);
    expect(wrongAge.status).toBe(400);
    expect(wrongAge.body.error.details.issues[0].path).toBe('travellers.0.dateOfBirth');
    expect(wrongAge.body.error.message).toMatch(/quote was for age 34/);
    const noPassport = await book(v, plan, [person('Ram', 34), person('Asha', 8, 'Miss', null)]);
    expect(noPassport.body.error.details.issues[0].path).toBe('travellers.1.document');
    const expiring = await book(v, plan, [person('Ram', 34, 'Mr', { ...passport(), expiry: day(25) }), person('Asha', 8, 'Miss')]);
    expect(expiring.status).toBe(400);
    expect(expiring.body.error.message).toMatch(/expires before the end of the trip/);
    const noDecl = await book(v, plan, family(), { declaration: false });
    expect(noDecl.status).toBe(400);

    const r = await book(v, plan, family(), { options: ['ADVENTURE'] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const b = r.body.booking as BookingSummary;
    expect(b).toMatchObject({ productType: 'INSURANCE', status: 'PASSENGER_DETAILS_SUBMITTED' });
    expect(b.totalAmount).toBeCloseTo(plan.price + opt.price, 2);
    expect(b.statusLabel).toBe('Awaiting payment');
    expect(b.insurance).toMatchObject({ planName: 'Test Standard', zone: 'ASIA', startDate: START, endDate: END, days: 14, policyNumber: null, freeLookUntil: null, options: [{ code: 'ADVENTURE', label: 'Trekking and adventure sports' }] });
    expect(b.insurance!.travellers).toEqual([
      { name: 'Mr RAM SHARMA', dateOfBirth: bornAged(34), age: 34, passportLast4: '2345' },
      { name: 'Miss ASHA SHARMA', dateOfBirth: bornAged(8), age: 8, passportLast4: '2345' },
    ]);
    const row = await getBookingByRef(b.reference);
    expect(row).toMatchObject({ adults: 1, children: 1 });
    // The passport number is stored encrypted, never in clear.
    const pax = await db().select().from(schema.bookingPassengers).where(eq(schema.bookingPassengers.bookingId, row.id));
    expect(JSON.stringify(pax)).not.toContain('PRAM12345');
    expect((await v.get(`/api/bookings/${b.reference}/eticket.pdf`)).status).toBe(409);

    // The same trip can't be insured twice by the same contact.
    const again = await v.post('/api/insurance/bookings').set('Idempotency-Key', randomUUID()).send({ offerId: plan.offerId, options: [], travellers: family(), declaration: true, contact: { name: 'Sita Rai', email: row.contactEmail, phone: '9841000000' } });
    expect(again.status).toBe(409);
    expect(again.body.error.details.reference).toBe(b.reference);

    await pay(v, b.reference);
    const done = await waitFor(() => status(v, b.reference), (x) => x.status === 'TICKETED');
    expect(done.statusLabel).toBe('Policy issued');
    expect(done.insurance!.policyNumber).toMatch(/^TP-\d{8}$/);
    expect(done.pnr).toBe(done.insurance!.policyNumber);
    expect(done.insurance!.freeLookUntil).toBe(day(14));
    expect(done.insurance!.cancellation[0]).toMatch(/Free-look period: cancel until/);

    const pdf = await v.get(`/api/bookings/${b.reference}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(b.reference) && m.subject.includes('insurance policy')), (m) => !!m);
    expect(mail?.attachments?.[0]).toMatchObject({ contentType: 'application/pdf', filename: `YatraHyve-Insurance-${b.reference}.pdf` });
    expect(JSON.stringify(mail)).toContain('(14 days), Asia, 2 travellers');

    // Operations lists the policy by plan and start of cover.
    const list = await ops.get(`/api/admin/bookings?q=${b.reference}`);
    const item = list.body.bookings.find((x: { reference: string }) => x.reference === b.reference);
    expect(item.travel).toMatchObject({ departureDate: START, insurance: { plan: 'Test Standard', zone: 'Asia', travellers: 2, endDate: END } });
  });

  it('a premium change at booking returns FARE_CHANGED; booking again takes the new price', async () => {
    const v = visitor();
    const plan = planOf(await quote(v, { countries: ['IN'] }), 'ESSENTIAL');
    MockInsuranceSupplier.inject({ priceIncrease: 100 });
    const r = await book(v, plan);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('FARE_CHANGED');
    expect(r.body.error.details.newTotal - plan.price).toBeCloseTo(200, 0);
    const ok = await book(v, plan);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.booking.totalAmount).toBeCloseTo(r.body.error.details.newTotal, 2);
    await pay(v, ok.body.booking.reference);
    await waitFor(() => status(v, ok.body.booking.reference), (x) => x.status === 'TICKETED');
  });

  it('an unclear answer is found by our reference; a referral waits for reconciliation; a refusal fails', async () => {
    const v = visitor();
    const plans = (await quote(v, { countries: ['MY'], ages: [40] })).plans;
    const one = [person('Hari', 40)];

    const r1 = await book(v, plans[0], one);
    MockInsuranceSupplier.inject({ issue: 'TIMEOUT' });
    await pay(v, r1.body.booking.reference);
    await waitFor(() => status(v, r1.body.booking.reference), (x) => x.status === 'TICKETED');

    const r2 = await book(v, plans[1], [person('Gita', 40, 'Mrs')], { contact: contact() });
    const ref2 = r2.body.booking.reference as string;
    MockInsuranceSupplier.inject({ issue: 'PENDING' });
    await pay(v, ref2);
    const stuck = await waitFor(() => getBookingByRef(ref2), (x) => x.status === 'TICKET_ISSUANCE_PENDING' && !!x.lastError);
    expect(stuck.lastError).toMatch(/underwriter/);
    expect(await reconcileIssuance(h.ctx, stuck.id)).toBe('TICKETED');

    const r3 = await book(v, plans[2], [person('Bina', 40, 'Ms')]);
    const ref3 = r3.body.booking.reference as string;
    MockInsuranceSupplier.inject({ issue: 'FAILED' });
    await pay(v, ref3);
    const failed = await waitFor(() => getBookingByRef(ref3), (x) => x.status === 'TICKETING_FAILED');
    expect(failed.lastError).toMatch(/declined/);
  });

  it('an unpaid booking can be cancelled, and lapses when its payment window ends', async () => {
    const v = visitor();
    const plans = (await quote(v, { countries: ['NP'], ages: [30] })).plans;
    const r = await book(v, plans[0], [person('Mohan', 30, 'Mr', null)]);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference as string;
    expect((await v.get(`/api/bookings/${ref}/cancellation`)).body.quote.mode).toBe('FREE');
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Changed plans' })).status).toBe(200);
    expect((await status(v, ref)).status).toBe('CANCELLED');

    const late = await book(v, plans[1], [person('Mohan', 30, 'Mr', null)]);
    const row = await getBookingByRef(late.body.booking.reference);
    await db().update(schema.bookings).set({ holdExpiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.bookings.id, row.id));
    await expireHolds();
    const after = await status(v, row.reference);
    expect(after.status).toBe('EXPIRED');
    expect(after.statusLabel).toBe('Payment window expired');
  });
});

describe('free-look cancellation (6.6)', () => {
  it('in the free-look period: the premium back, less our service fee', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Insurance service fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 150, productType: 'INSURANCE', channel: 'B2C', supplierCode: 'mock-insurance', status: 'ACTIVE', publishedAt: new Date() });
    const { v, ref, booking } = await issued({ countries: ['SG'] });
    // Two travellers: the fee applies once per traveller.
    const q = (await v.get(`/api/bookings/${ref}/cancellation`)).body.quote;
    expect(q).toMatchObject({ mode: 'INSTANT', operatorCharge: 0, serviceFee: 300 });
    expect(q.reason).toMatch(/Free-look/);
    expect(q.refundAmount).toBeCloseTo(booking.totalAmount - 300, 2);
    const c = await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'Trip called off' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(['CANCELLED', 'REFUND_PENDING']).toContain((await status(v, ref)).status);
    const row = await getBookingByRef(ref);
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, row.id));
    expect(refund.amount).toBeCloseTo(booking.totalAmount - 300, 2);
    const p = await policyRow(ref);
    expect(p.cancellationReference).toMatch(/^PCX-/);
    expect(p.supplierRefund).toBe(p.supplierTotal);
    expect((await status(v, ref)).insurance!.cancelledAt).toBeTruthy();
  });

  it('once cover has started it can’t be cancelled; a refusal by the insurer leaves the policy in force', async () => {
    const started = await issued({ countries: ['NP'], startDate: day(0), endDate: day(5), ages: [30] }, [person('Kiran', 30, 'Mr', null, day(0))]);
    expect(started.booking.insurance!.freeLookUntil).toBeNull();
    const q = (await started.v.get(`/api/bookings/${started.ref}/cancellation`)).body.quote;
    expect(q.mode).toBe('NONE');
    expect(q.reason).toMatch(/free-look period is over/);
    expect((await started.v.post(`/api/bookings/${started.ref}/cancel`).send({ reason: 'x' })).status).toBe(409);

    const { v, ref } = await issued({ countries: ['JP'] });
    MockInsuranceSupplier.inject({ cancel: 'FAILED' });
    expect((await v.post(`/api/bookings/${ref}/cancel`).send({ reason: 'x' })).status).toBe(422);
    expect((await status(v, ref)).status).toBe('TICKETED');
  });
});

describe('the add-on, the portal, coupons and logs (6.6)', () => {
  it('insures a tour from its booking: the trip and travellers are prefilled, and the policy links back', async () => {
    const p = await ops.post('/api/admin/tours/packages').send({
      code: 'INS-TREK',
      slug: 'ins-trek',
      title: 'Insured trek',
      category: 'TREK',
      destination: 'Pokhara',
      region: 'Annapurna',
      durationDays: 4,
      durationHours: '',
      difficulty: 'MODERATE',
      summary: 'A trek for the insurance tests.',
      operatorKind: 'OWN',
      operatorName: 'YatraHyve',
      operatorPhone: '',
      operatorEmail: '',
      meetingPoint: 'Lakeside',
      startTime: '07:00',
      minAge: 6,
      maxTravellers: 8,
      itinerary: [{ day: 1, title: 'Start', description: 'Walk.' }],
      inclusions: [],
      exclusions: [],
      guideAvailable: false,
      guidePrice: null,
      guideNote: '',
      cancelFreeDays: 7,
      cancelChargePercent: 30,
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const dep = await ops.post(`/api/admin/tours/packages/${p.body.package.id}/departures`).send({ departureDate: START, startTime: '07:00', capacity: 6, adultPrice: 8000, childPrice: 5000, groupMinSize: null, groupAdultPrice: null, note: '' });
    expect(dep.status, JSON.stringify(dep.body)).toBe(201);
    expect((await ops.put(`/api/admin/tours/packages/${p.body.package.id}/status`).send({ status: 'PUBLISHED' })).status).toBe(200);

    const v = visitor();
    const t = await v.post('/api/tours/bookings').set('Idempotency-Key', randomUUID()).send({
      departureId: dep.body.departure.id,
      travellers: [
        { type: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Sharma' },
        { type: 'CHILD', title: 'Miss', firstName: 'Asha', lastName: 'Sharma', age: 8 },
      ],
      contact: contact(),
    });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    const tourRef = t.body.booking.reference as string;

    // Another browser can't read the trip.
    expect((await visitor().get(`/api/insurance/trip/${tourRef}`)).status).toBe(404);
    const pre = await v.get(`/api/insurance/trip/${tourRef}`);
    expect(pre.status, JSON.stringify(pre.body)).toBe(200);
    const trip0 = pre.body.trip as InsuranceTripPrefill;
    expect(trip0).toMatchObject({ reference: tourRef, productType: 'TOUR', countries: ['NP'], startDate: START, existingPolicies: [] });
    expect(trip0.endDate > START).toBe(true);
    expect(trip0.travellers).toEqual([
      { title: 'Mr', firstName: 'RAM', lastName: 'SHARMA', dateOfBirth: null, age: null },
      { title: 'Miss', firstName: 'ASHA', lastName: 'SHARMA', dateOfBirth: null, age: 8 },
    ]);

    const q = await quote(v, { countries: trip0.countries, startDate: trip0.startDate, endDate: trip0.endDate, ages: [34, 8] });
    expect(q.zone).toBe('NEPAL');
    const plan = planOf(q, 'ESSENTIAL');
    const r = await book(v, plan, [person('Ram', 34, 'Mr', null), person('Asha', 8, 'Miss', null)], { options: ['HELI_RESCUE'], linkedReference: tourRef });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.booking.insurance.linkedBooking).toMatchObject({ reference: tourRef, productType: 'TOUR', label: 'Tour: Insured trek, Pokhara' });
    expect((await v.get(`/api/insurance/trip/${tourRef}`)).body.trip.existingPolicies).toEqual([r.body.booking.reference]);

    // A booking that isn't a flight or tour can't be linked; nor one this browser can't see.
    const other = await book(v, planOf(await quote(v, { countries: ['NP'], ages: [50] }), 'STANDARD'), [person('Om', 50, 'Mr', null)], { linkedReference: r.body.booking.reference });
    expect(other.status).toBe(400);
    const stranger = visitor();
    const sp = planOf(await quote(stranger, { countries: ['NP'], ages: [51] }), 'STANDARD');
    expect((await book(stranger, sp, [person('Om', 51, 'Mr', null)], { linkedReference: tourRef })).status).toBe(404);
  });

  it('the Business portal quotes with commission, books from the wallet and lists the policy', async () => {
    await db().insert(schema.pricingRules).values({ name: 'Insurance B2B markup', kind: 'MARKUP', calc: 'PERCENT', value: 20, productType: 'INSURANCE', channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() });
    await db().insert(schema.pricingRules).values({ name: 'Insurance agency commission', kind: 'AGENCY_COMMISSION', calc: 'PERCENT', value: 10, productType: 'INSURANCE', channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() });
    const q = await portal.post('/api/b2b/insurance/quote').set(H).send(trip({ countries: ['AE'], ages: [45] }));
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    const plan = planOf(q.body as InsuranceQuoteResponse, 'PREMIUM');
    expect(plan.agencyCommission).toBeGreaterThan(0);
    const priced = await portal.post(`/api/b2b/insurance/offers/${plan.offerId}/price`).set(H).send({ options: ['ADVENTURE'] });
    expect(priced.body.price.agencyCommission).toBeGreaterThan(plan.agencyCommission!);
    const r = await portal
      .post('/api/b2b/insurance/bookings')
      .set(H)
      .set('Idempotency-Key', randomUUID())
      .send({ offerId: plan.offerId, options: ['ADVENTURE'], travellers: [person('Hari', 45)], declaration: true, contact: contact() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference as string;
    const paid = await portal.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const done = await waitFor(async () => (await portal.get(`/api/b2b/bookings/${ref}`)).body.booking as BookingSummary, (b) => b.status === 'TICKETED');
    expect(done.insurance?.planName).toBe('Test Premium');
    expect((await getBookingByRef(ref)).agencyId).toBe(agencyId);
    const list = await portal.get('/api/b2b/bookings');
    const item = list.body.items.find((x: { reference: string }) => x.reference === ref);
    expect(item.route).toBe('Insurance · Test Premium, Asia');
    expect(item.travelDate).toBe(START);
  });

  it('takes a coupon for insurance', async () => {
    const code = `COVER-${randomUUID().slice(0, 6).toUpperCase()}`;
    await createCoupon(
      { code, name: 'Cover 100 off', description: null, calc: 'FIXED', value: 100, maxDiscount: null, minSpend: null, products: ['INSURANCE'], supplierCodes: null, origin: null, destination: null, audience: 'EVERYONE', validFrom: null, validTo: null, maxUses: null, maxUsesPerCustomer: null, budget: null },
      null,
      'ACTIVE',
    );
    const v = visitor();
    const plan = planOf(await quote(v, { countries: ['VN'] }), 'ESSENTIAL');
    const check = await v.post('/api/coupons/check').send({ code, insurance: { offerId: plan.offerId, options: [] } });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body.coupon).toMatchObject({ discount: 100 });
    const r = await book(v, plan, family(), { couponCode: code });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.booking.totalAmount).toBeCloseTo(plan.price - 100, 2);
  });

  it('masks names, dates of birth, passports and contact details in the insurer log', async () => {
    await issued({ countries: ['KH'] }, [person('Bikash', 34, 'Mr', passport('PX9988776')), person('Asha', 8, 'Miss')]);
    const logged = JSON.stringify(await db().select().from(schema.apiTransactions).where(and(eq(schema.apiTransactions.provider, 'mock-insurance'), eq(schema.apiTransactions.operation, 'issue'))));
    expect(logged.length).toBeGreaterThan(10);
    expect(logged).not.toContain('BIKASH');
    expect(logged).not.toContain('PX9988776');
    expect(logged).not.toContain(bornAged(34));
    expect(logged).not.toMatch(/ins-[0-9a-f]{6}@/);
  });

  it('stops selling when switched off again', async () => {
    expect((await ops.put('/api/admin/products/INSURANCE').send({ B2C: false, note: 'Agreement suspended' })).status).toBe(200);
    const off = await visitor().post('/api/insurance/quote').send(trip());
    expect(off.status).toBe(503);
    expect((await portal.post('/api/b2b/insurance/quote').set(H).send(trip())).status).toBe(200);
    // Switching back on needs the authorisation again.
    expect((await ops.put('/api/admin/products/INSURANCE').send({ B2C: true, note: 'ok' })).status).toBe(400);
    expect((await ops.put('/api/admin/products/INSURANCE').send({ B2C: true, note: 'Agreement TEST-001 renewed' })).status).toBe(200);
  });
});
