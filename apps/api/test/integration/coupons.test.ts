import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { BookingSummary, BusSeatLayout, BusTrip, CouponTerms, CouponView } from '@yatrahyve/shared';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';
import { db, schema } from '../../src/db/client';
import { createCoupon } from '../../src/modules/pricing/coupons.service';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';

/**
 * Coupons (4.1): checking a code at checkout, booking with it, limits, what happens to the use as the
 * booking moves on, and where the discount lands (quote, ledger, invoice, refund, Operations).
 */

const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(15);
const NET = 7280; // stub adult net fare KTM-PKR
const FEE = 400; // flight service fee rule below
const BUS_FEE = 100; // per seat (agency B2B bookings can't use coupons: see the unit test)
const adult = { paxType: 'ADULT', title: 'Mr', firstName: 'Hari', lastName: 'Thapa', gender: 'MALE', nationality: 'NP' };

let h: Harness;
let finance: Awaited<ReturnType<typeof opsAgent>>;
let seq = 0;

/** A visitor with their own cookies (booking access, sign-in). */
function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;

const coupon = async (o: Partial<CouponTerms> = {}, status: 'ACTIVE' | 'DRAFT' = 'ACTIVE') => {
  const code = o.code ?? `T${++seq}-${randomUUID().slice(0, 6).toUpperCase()}`;
  const c = await createCoupon(
    {
      code,
      name: `Test ${code}`,
      description: null,
      calc: 'FIXED',
      value: 250,
      maxDiscount: null,
      minSpend: null,
      products: null,
      supplierCodes: null,
      origin: null,
      destination: null,
      audience: 'EVERYONE',
      validFrom: null,
      validTo: null,
      maxUses: null,
      maxUsesPerCustomer: null,
      budget: null,
      ...o,
    },
    null,
    status,
  );
  return c;
};

async function offer(v: Visitor = visitor(), i = 0) {
  const r = await v.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(r.status).toBe(200);
  return r.body.outbound[i] as { offerId: string; totalAmount: number };
}

const bookFlight = (v: Visitor, offerId: string, email: string, couponCode?: string) =>
  v.post('/api/bookings').set('Idempotency-Key', randomUUID()).send({ outboundOfferId: offerId, passengers: [adult], contact: { name: 'Hari Thapa', email, phone: '9841000001' }, couponCode });

const check = (v: Visitor, body: Record<string, unknown>) => v.post('/api/coupons/check').send(body);

async function pay(v: Visitor, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

const redemption = async (reference: string) => {
  const [b] = await db().select({ id: schema.bookings.id }).from(schema.bookings).where(eq(schema.bookings.reference, reference));
  const [r] = await db().select().from(schema.couponRedemptions).where(eq(schema.couponRedemptions.bookingId, b.id));
  return r;
};

const email = () => `c${++seq}-${randomUUID().slice(0, 6)}@example.com`;

beforeAll(async () => {
  h = await createHarness();
  const live = { calc: 'FIXED', status: 'ACTIVE', publishedAt: new Date(), priority: 0 } as const;
  await db()
    .insert(schema.pricingRules)
    .values([
      { ...live, name: 'Flight fee', kind: 'SERVICE_FEE', value: FEE, productType: 'FLIGHT' },
      { ...live, name: 'Bus fee', kind: 'SERVICE_FEE', value: BUS_FEE, productType: 'BUS' },
    ]);
  finance = await opsAgent(h.app, h.db, 'coupons-finance@x.test', 'FINANCE_MANAGER');
});
afterAll(async () => h.close());
beforeEach(() => {
  h.stub.state.behaviour.fareBump = 0;
  MockBusSupplier.reset();
});

describe('coupon check at checkout (4.1)', () => {
  it('previews the discount and refuses codes that do not apply, with a reason', async () => {
    const v = visitor();
    const o = await offer(v);
    expect(o.totalAmount).toBe(NET + FEE);

    const pct = await coupon({ calc: 'PERCENT', value: 10, maxDiscount: 300 });
    const ok = await check(v, { code: pct.code.toLowerCase(), flight: { outboundOfferId: o.offerId } });
    expect(ok.status).toBe(200);
    expect(ok.body.coupon).toMatchObject({ code: pct.code, priceBefore: NET + FEE, discount: 300, priceAfter: NET + FEE - 300, currency: 'NPR' });

    // Only our own charges can be discounted: 1000 off becomes the 400 fee.
    const big = await coupon({ value: 1000 });
    expect((await check(v, { code: big.code, flight: { outboundOfferId: o.offerId } })).body.coupon.discount).toBe(FEE);

    const refused = async (code: string, reason: string, extra: Record<string, unknown> = {}) => {
      const r = await check(v, { code, flight: { outboundOfferId: o.offerId }, ...extra });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('COUPON_NOT_VALID');
      expect(r.body.error.details.reason).toBe(reason);
      expect(r.body.error.message.length).toBeGreaterThan(5);
    };
    await refused('NOSUCHCODE', 'UNKNOWN');
    await refused('!!', 'UNKNOWN');
    // A draft has never been offered: it looks unknown.
    await refused((await coupon({}, 'DRAFT')).code, 'UNKNOWN');
    await refused((await coupon({ products: ['BUS'] })).code, 'PRODUCT');
    await refused((await coupon({ supplierCodes: ['yeti-airlines'] })).code, 'SUPPLIER');
    await refused((await coupon({ origin: 'PKR', destination: 'KTM' })).code, 'ROUTE');
    await refused((await coupon({ minSpend: 10_000 })).code, 'MIN_SPEND');
    await refused((await coupon({ validFrom: new Date(Date.now() + 86400_000).toISOString() })).code, 'NOT_STARTED');
    await refused((await coupon({ validFrom: new Date(Date.now() - 2 * 86400_000).toISOString(), validTo: new Date(Date.now() - 86400_000).toISOString() })).code, 'ENDED');
    await refused((await coupon({ audience: 'SIGNED_IN' })).code, 'SIGN_IN');
    const paused = await coupon();
    await db().update(schema.coupons).set({ status: 'PAUSED' }).where(eq(schema.coupons.id, paused.id));
    await refused(paused.code, 'INACTIVE');

    // Needs a trip.
    expect((await v.post('/api/coupons/check').send({ code: pct.code })).status).toBe(400);
  });

  it('checks bus seats too', async () => {
    const v = visitor();
    const s = await v.get(`/api/bus/search?origin=KTM&destination=PKR&date=${DEP}`);
    const trip = s.body.trips[0] as BusTrip;
    const layout = (await v.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
    const seats = layout.seats.filter((x) => x.status === 'AVAILABLE' && !x.womenOnly).slice(0, 2);
    const c = await coupon({ products: ['BUS'], value: 150 });
    const r = await check(v, { code: c.code, bus: { tripId: trip.tripId, seatNumbers: seats.map((x) => x.number) } });
    expect(r.status).toBe(200);
    const before = seats.reduce((n, x) => n + x.fare, 0);
    expect(r.body.coupon).toMatchObject({ priceBefore: before, discount: 150, priceAfter: before - 150 });
  });
});

describe('booking with a coupon (4.1)', () => {
  it('takes the discount off, records it on the quote and redeems it when paid; the ledger and invoice show it', async () => {
    const v = visitor();
    const o = await offer(v);
    const c = await coupon({ value: 250 });
    const r = await bookFlight(v, o.offerId, email(), c.code);
    expect(r.status).toBe(201);
    const b = r.body.booking as BookingSummary;
    expect(b.status).toBe('RESERVED');
    expect(b.totalAmount).toBe(NET + FEE - 250);
    expect(b.coupon).toEqual({ code: c.code, discount: 250 });
    expect((await redemption(b.reference)).status).toBe('RESERVED');

    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    expect(row).toMatchObject({ couponCode: c.code, couponDiscountTotal: 250, discountTotal: 250, netFareTotal: NET, serviceFeeTotal: FEE });
    const [q] = await db().select().from(schema.priceQuotes).where(eq(schema.priceQuotes.bookingId, row.id));
    expect(q).toMatchObject({ couponCode: c.code, couponDiscount: 250, discount: 250, sellingPrice: NET + FEE - 250, platformRevenue: FEE - 250 });

    await pay(v, b.reference);
    await waitFor(async () => (await v.get(`/api/bookings/${b.reference}`)).body.booking.status, (s) => s === 'TICKETED');
    const used = await redemption(b.reference);
    expect(used.status).toBe('REDEEMED');
    expect(used.redeemedAt).toBeTruthy();

    // Ticketed journal: customer funds = supplier net + revenue (before coupon) − coupon discounts.
    const journal = await waitFor(
      async () => (await db().select().from(schema.ledgerJournals).where(and(eq(schema.ledgerJournals.bookingId, row.id), eq(schema.ledgerJournals.kind, 'BOOKING_TICKETED'))))[0],
      (j) => !!j,
    );
    const lines = await db()
      .select({ code: schema.ledgerAccounts.code, amount: schema.ledgerEntries.amount })
      .from(schema.ledgerEntries)
      .innerJoin(schema.ledgerAccounts, eq(schema.ledgerAccounts.id, schema.ledgerEntries.accountId))
      .where(eq(schema.ledgerEntries.journalId, journal.id));
    const by = Object.fromEntries(lines.map((l) => [l.code, l.amount]));
    expect(by.CUSTOMER_FUNDS).toBe(NET + FEE - 250);
    expect(by.PROMOTIONAL_DISCOUNTS).toBe(250);
    expect(by.PLATFORM_REVENUE).toBe(-FEE);
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBeCloseTo(0, 2);

    const inv = await waitFor(async () => (await db().select().from(schema.invoices).where(and(eq(schema.invoices.bookingId, row.id), eq(schema.invoices.kind, 'INVOICE'))))[0], (x) => !!x);
    expect(inv.total).toBe(NET + FEE - 250);
    expect(inv.supplierAmount).toBe(NET);
    expect(inv.serviceAmount).toBe(FEE - 250);
    expect(JSON.stringify(inv.lines)).toContain(`after coupon ${c.code}`);
  });

  it('refuses the booking when the code no longer applies, and books nothing', async () => {
    const v = visitor();
    const o = await offer(v);
    const c = await coupon({ products: ['BUS'] });
    const r = await bookFlight(v, o.offerId, email(), c.code);
    expect(r.status).toBe(422);
    expect(r.body.error.details.reason).toBe('PRODUCT');
    expect(await db().select().from(schema.couponRedemptions).where(eq(schema.couponRedemptions.couponId, c.id))).toEqual([]);
  });

  it('counts uses: the last use is held by an unpaid booking and comes back when that booking is cancelled', async () => {
    const c = await coupon({ maxUses: 1 });
    const v1 = visitor();
    const first = (await bookFlight(v1, (await offer(v1)).offerId, email(), c.code)).body.booking as BookingSummary;
    expect(first.coupon?.code).toBe(c.code);

    const v2 = visitor();
    const o2 = await offer(v2);
    const second = await bookFlight(v2, o2.offerId, email(), c.code);
    expect(second.status).toBe(422);
    expect(second.body.error.details.reason).toBe('USED_UP');
    expect((await check(v2, { code: c.code, flight: { outboundOfferId: o2.offerId } })).body.error.details.reason).toBe('USED_UP');

    const cancel = await v1.post(`/api/bookings/${first.reference}/cancel`).send({ reason: 'Changed my mind' });
    expect(cancel.status).toBe(200);
    expect((await redemption(first.reference)).status).toBe('RELEASED');

    const again = await bookFlight(v2, o2.offerId, email(), c.code);
    expect(again.status).toBe(201);
    expect(again.body.booking.coupon.code).toBe(c.code);
  });

  it('two bookings racing for the last use: exactly one gets it', async () => {
    const c = await coupon({ maxUses: 1 });
    const [va, vb] = [visitor(), visitor()];
    const [oa, ob] = [await offer(va), await offer(vb)];
    const rs = await Promise.all([bookFlight(va, oa.offerId, email(), c.code), bookFlight(vb, ob.offerId, email(), c.code)]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 422]);
    const live = await db().select().from(schema.couponRedemptions).where(eq(schema.couponRedemptions.couponId, c.id));
    expect(live).toHaveLength(1);
  });

  it('limits uses per customer by contact email for guests', async () => {
    const c = await coupon({ maxUsesPerCustomer: 1 });
    const who = email();
    const v = visitor();
    expect((await bookFlight(v, (await offer(v)).offerId, who, c.code)).status).toBe(201);
    const v2 = visitor();
    // Another flight: the same email can't hold two bookings on one flight anyway.
    const o = await offer(v2, 1);
    // The checkout preview knows the email once it's entered.
    expect((await check(v2, { code: c.code, email: who.toUpperCase(), flight: { outboundOfferId: o.offerId } })).body.error.details.reason).toBe('CUSTOMER_LIMIT');
    const r = await bookFlight(v2, o.offerId, who.toUpperCase(), c.code);
    expect(r.status).toBe(422);
    expect(r.body.error.details.reason).toBe('CUSTOMER_LIMIT');
    expect((await bookFlight(v2, o.offerId, email(), c.code)).status).toBe(201);
  });

  it('stops at the budget, giving what is left of it to the last booking', async () => {
    const c = await coupon({ value: 300, budget: 500 });
    const v = visitor();
    expect((await bookFlight(v, (await offer(v)).offerId, email(), c.code)).body.booking.coupon.discount).toBe(300);
    const v2 = visitor();
    expect((await bookFlight(v2, (await offer(v2)).offerId, email(), c.code)).body.booking.coupon.discount).toBe(200);
    const v3 = visitor();
    const r = await bookFlight(v3, (await offer(v3)).offerId, email(), c.code);
    expect(r.status).toBe(422);
    expect(r.body.error.details.reason).toBe('USED_UP');
  });

  it('first-booking codes need a signed-in customer without an earlier paid booking', async () => {
    const c = await coupon({ audience: 'FIRST_BOOKING', maxUsesPerCustomer: 5 });
    const v = visitor();
    const who = email();
    const reg = await v.post('/api/auth/register').send({ email: who, password: 'customer-password-1', fullName: 'Sita Rai' });
    expect(reg.status).toBe(201);
    const first = (await bookFlight(v, (await offer(v)).offerId, who, c.code)).body.booking as BookingSummary;
    expect(first.coupon?.code).toBe(c.code);
    await pay(v, first.reference);
    await waitFor(async () => (await v.get(`/api/bookings/${first.reference}`)).body.booking.status, (s) => s === 'TICKETED');
    const r = await bookFlight(v, (await offer(v)).offerId, who, c.code);
    expect(r.status).toBe(422);
    expect(r.body.error.details.reason).toBe('FIRST_BOOKING');
  });

  it('a fare change keeps the coupon on the terms it was booked with', async () => {
    const v = visitor();
    const o = await offer(v);
    const c = await coupon({ value: 250 });
    h.stub.state.behaviour.fareBump = 1000;
    const r = await bookFlight(v, o.offerId, email(), c.code);
    expect(r.status).toBe(201);
    expect(r.body.reservationError.code).toBe('FARE_CHANGED');
    const b = r.body.booking as BookingSummary;
    expect(b.coupon).toEqual({ code: c.code, discount: 250 });
    expect(b.totalAmount).toBe(r.body.reservationError.details.newTotal);
    expect(r.body.reservationError.details.newTotal - r.body.reservationError.details.previousTotal).toBe(1130);
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    const quotes = await db().select().from(schema.priceQuotes).where(eq(schema.priceQuotes.bookingId, row.id));
    expect(quotes.map((q) => q.couponDiscount)).toEqual([250, 250]);
    expect((await redemption(b.reference)).status).toBe('RESERVED');
  });

  it('bus: a paid ticket keeps its coupon when cancelled, and the refund never keeps more fee than was paid', async () => {
    const v = visitor();
    const trip = (await v.get(`/api/bus/search?origin=KTM&destination=PKR&date=${DEP}`)).body.trips[0] as BusTrip;
    const layout = (await v.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
    const seat = layout.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
    const c = await coupon({ products: ['BUS'], value: 60 });
    const created = await v
      .post('/api/bus/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({
        tripId: trip.tripId,
        boardingPointId: trip.boardingPoints[0].id,
        droppingPointId: trip.droppingPoints.at(-1)!.id,
        passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Hari', lastName: 'Karki', gender: 'MALE', age: 40 }],
        contact: { name: 'Hari Karki', email: email(), phone: '9841000000' },
        couponCode: c.code,
      });
    expect(created.status).toBe(201);
    const b = created.body.booking as BookingSummary;
    expect(b.coupon).toEqual({ code: c.code, discount: 60 });
    // Layout fares already include our fee.
    expect(b.totalAmount).toBe(seat.fare - 60);

    await pay(v, b.reference);
    await waitFor(async () => (await v.get(`/api/bookings/${b.reference}`)).body.booking.status, (s) => s === 'TICKETED');
    const q = (await v.get(`/api/bookings/${b.reference}/cancellation`)).body.quote;
    // The customer paid 40 of the 100 fee; only that is kept.
    expect(q.serviceFee).toBe(40);
    expect(q.refundAmount).toBeCloseTo(b.totalAmount - 40 - q.operatorCharge, 2);
    const cancelled = await v.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'Plans changed' });
    expect(cancelled.status).toBe(200);
    expect((await redemption(b.reference)).status).toBe('REDEEMED');
  });

});

describe('coupons in Operations (4.1)', () => {
  it('lists coupons with their usage and each booking that used one; exports are audited', async () => {
    const c = await coupon({ value: 100, code: `OPS-${++seq}` });
    const v = visitor();
    const b = (await bookFlight(v, (await offer(v)).offerId, email(), c.code)).body.booking as BookingSummary;
    await pay(v, b.reference);
    await waitFor(async () => (await v.get(`/api/bookings/${b.reference}`)).body.booking.status, (s) => s === 'TICKETED');

    const list = await finance.get(`/api/admin/pricing/coupons?q=${c.code}`);
    expect(list.status).toBe(200);
    const view = (list.body.coupons as CouponView[]).find((x) => x.code === c.code)!;
    expect(view.usage).toMatchObject({ redeemed: 1, reserved: 0, discountGiven: 100 });

    const one = await finance.get(`/api/admin/pricing/coupons/${c.id}`);
    expect(one.body.redemptions).toHaveLength(1);
    expect(one.body.redemptions[0]).toMatchObject({ bookingReference: b.reference, status: 'REDEEMED', discount: 100, productType: 'FLIGHT' });

    const csv = await finance.get(`/api/admin/pricing/coupons/${c.id}?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain(b.reference);
    const [logged] = await db().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'pricing.coupon.export'), eq(schema.auditLogs.entityId, c.id)));
    expect(logged).toBeTruthy();

    // The booking shows the coupon to staff.
    const detail = await finance.get(`/api/admin/bookings/${b.reference}`);
    expect(detail.body.booking.coupon).toEqual({ code: c.code, discount: 100 });
  });

  it('needs pricing.view', async () => {
    const support = await opsAgent(h.app, h.db, 'coupons-support@x.test', 'CUSTOMER_SUPPORT');
    expect((await support.get('/api/admin/pricing/coupons')).status).toBe(403);
  });
});
