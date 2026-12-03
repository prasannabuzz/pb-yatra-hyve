import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../../src/db/client';
import { syncPricing } from '../../src/modules/pricing/pricing.service';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

const DEP = futureDate(15);
const BASE = 7280; // stub adult net fare KTM-PKR, no rules
const adult = { paxType: 'ADULT', title: 'Mr', firstName: 'Hari', lastName: 'Thapa', gender: 'MALE', nationality: 'NP' };

describe('pricing rules in Operations', () => {
  let h: Harness;
  let maker: Awaited<ReturnType<typeof opsAgent>>;
  let checker: Awaited<ReturnType<typeof opsAgent>>;

  const search = async () => {
    const r = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(r.status).toBe(200);
    return r.body.outbound[0] as { offerId: string; totalAmount: number; flightNumber: string };
  };
  const book = (offerId: string, email: string) =>
    h
      .post('/api/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({ outboundOfferId: offerId, passengers: [adult], contact: { name: 'Hari Thapa', email, phone: '9841000001' } });
  const draft = (body: Record<string, unknown>) => maker.post('/api/admin/pricing/rules').send({ calc: 'FIXED', productType: 'FLIGHT', ...body });

  /** Maker requests, checker approves. Returns the rule after the decision. */
  async function decide(ruleId: string, op: 'publish' | 'retire') {
    const req = await maker.post(`/api/admin/pricing/rules/${ruleId}/${op}`).send({ note: 'test' });
    expect(req.status).toBe(202);
    const ok = await checker.post(`/api/admin/approvals/${req.body.approval.id}/approve`).send({});
    expect(ok.status).toBe(200);
    expect(ok.body.approval.status).toBe('APPROVED');
    return (await maker.get(`/api/admin/pricing/rules/${ruleId}`)).body.rule;
  }

  beforeAll(async () => {
    h = await createHarness();
    maker = await opsAgent(h.app, h.db, 'pricing-maker@x.test', 'FINANCE_MANAGER');
    checker = await opsAgent(h.app, h.db, 'pricing-checker@x.test', 'FINANCE_MANAGER');
  });
  afterAll(async () => h.close());
  beforeEach(() => {
    h.stub.state.behaviour.fareBump = 0;
  });

  it('starts with no rules: customers pay the airline net fare', async () => {
    expect((await maker.get('/api/admin/pricing/rules')).body.rules).toEqual([]);
    expect((await search()).totalAmount).toBe(BASE);
  });

  it('validates rules', async () => {
    expect((await draft({ name: 'Bad pct', kind: 'MARKUP', calc: 'PERCENT', value: 150 })).status).toBe(400);
    expect((await draft({ name: 'Agency comm', kind: 'AGENCY_COMMISSION', value: 50, channel: 'B2C' })).status).toBe(400);
    expect((await draft({ name: 'Ghost', kind: 'MARKUP', value: 50, supplierCode: 'no-such-air' })).status).toBe(400);
    expect((await draft({ name: 'Caps', kind: 'MARKUP', calc: 'PERCENT', value: 5, minAmount: 200, maxAmount: 100 })).status).toBe(400);
    expect((await draft({ name: 'Agency on B2C', kind: 'MARKUP', value: 5, agencyCode: 'AG00001' })).status).toBe(400);
  });

  it('enforces pricing permissions', async () => {
    const ops = await opsAgent(h.app, h.db, 'pricing-ops@x.test', 'OPERATIONS_MANAGER');
    expect((await ops.get('/api/admin/pricing/rules')).status).toBe(200);
    expect((await ops.post('/api/admin/pricing/rules').send({ name: 'Nope', kind: 'MARKUP', calc: 'FIXED', value: 1 })).status).toBe(403);
    const support = await opsAgent(h.app, h.db, 'pricing-support@x.test', 'CUSTOMER_SUPPORT');
    expect((await support.get('/api/admin/pricing/rules')).status).toBe(403);
  });

  it('publishes through maker-checker; a pending draft is locked; the maker cannot approve', async () => {
    const d = await draft({ name: 'Consumer service fee', kind: 'SERVICE_FEE', value: 100, channel: 'B2C' });
    expect(d.status).toBe(201);
    expect(d.body.rule).toMatchObject({ status: 'DRAFT', version: 1, pendingApproval: null });
    const id = d.body.rule.id;

    const edited = await maker.put(`/api/admin/pricing/rules/${id}`).send({ name: 'Consumer service fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 120, channel: 'B2C' });
    expect(edited.body.rule).toMatchObject({ value: 120, version: 2 });

    // Preview the draft before asking for approval.
    const prev = await maker.post('/api/admin/pricing/preview').send({ origin: 'KTM', destination: 'PKR', fareCharge: 4000, surcharge: 2000, psc: 500, includeDraftId: id });
    expect(prev.body.preview.totals).toMatchObject({ supplierCost: BASE, serviceFee: 120, sellingPrice: BASE + 120 });

    const req = await maker.post(`/api/admin/pricing/rules/${id}/publish`).send({});
    expect(req.status).toBe(202);
    expect(req.body.rule.pendingApproval).toMatchObject({ op: 'publish' });
    expect((await maker.put(`/api/admin/pricing/rules/${id}`).send({ name: 'Sneaky', kind: 'SERVICE_FEE', calc: 'FIXED', value: 999, channel: 'B2C' })).status).toBe(409);
    expect((await maker.del(`/api/admin/pricing/rules/${id}`)).status).toBe(409);
    expect((await maker.post(`/api/admin/approvals/${req.body.approval.id}/approve`).send({})).status).toBe(403);
    // Still not live.
    expect((await search()).totalAmount).toBe(BASE);

    expect((await checker.post(`/api/admin/approvals/${req.body.approval.id}/approve`).send({})).status).toBe(200);
    const live = (await maker.get(`/api/admin/pricing/rules/${id}`)).body.rule;
    expect(live).toMatchObject({ status: 'ACTIVE', value: 120, publishedByName: expect.any(String), pendingApproval: null });
    expect((await search()).totalAmount).toBe(BASE + 120);
    expect((await maker.put(`/api/admin/pricing/rules/${id}`).send({ name: 'Live edit', kind: 'SERVICE_FEE', calc: 'FIXED', value: 1, channel: 'B2C' })).status).toBe(409);

    const logs = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, id));
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['pricing.rule.create', 'pricing.rule.update', 'pricing.rule.publish']));
  });

  it('a booking stores an immutable quote and charges what the search showed, even if rules change in between', async () => {
    const shown = await search();
    expect(shown.totalAmount).toBe(BASE + 120);

    // A markup goes live after the customer searched…
    const m = await draft({ name: 'Route markup', kind: 'MARKUP', calc: 'PERCENT', value: 2, maxAmount: 100, origin: 'KTM', destination: 'PKR' });
    const markupRule = await decide(m.body.rule.id, 'publish');
    expect(markupRule.status).toBe('ACTIVE');

    // …but they are charged what they were shown.
    const c = await book(shown.offerId, 'quote@example.com');
    expect(c.status).toBe(201);
    expect(c.body.booking.status).toBe('RESERVED');
    expect(c.body.booking.totalAmount).toBe(shown.totalAmount);

    const fin = await maker.get(`/api/admin/bookings/${c.body.booking.reference}`);
    expect(fin.body.internal).toMatchObject({ netFareTotal: BASE, serviceFeeTotal: 120, markupTotal: 0, discountTotal: 0 });
    expect(fin.body.priceQuotes).toHaveLength(1);
    expect(fin.body.priceQuotes[0]).toMatchObject({ reason: 'BOOKING', supplierCost: BASE, serviceFee: 120, sellingPrice: BASE + 120, platformRevenue: 120 });
    expect(fin.body.priceQuotes[0].lines.map((l: { component: string }) => l.component)).toEqual(['SUPPLIER_COST', 'SERVICE_FEE']);

    // New searches include the markup (2% of 7280 = 145.60, capped at 100).
    expect((await search()).totalAmount).toBe(BASE + 120 + 100);

    // Staff without pricing access don't see margin.
    const exec = await opsAgent(h.app, h.db, 'pricing-exec@x.test', 'BOOKING_EXECUTIVE');
    expect((await exec.get(`/api/admin/bookings/${c.body.booking.reference}`)).body.priceQuotes).toBeNull();

    // Quotes are append-only.
    const [q] = await db().select().from(schema.priceQuotes).limit(1);
    await expect(db().execute(sql`update price_quotes set markup = 0 where id = ${q.id}`)).rejects.toThrow();
    await expect(db().execute(sql`delete from price_quote_lines where quote_id = ${q.id}`)).rejects.toThrow();
  });

  it('revalidation re-prices with the booking’s own rules: only the airline change shows as a fare change', async () => {
    const shown = await search(); // service fee 120 + markup 100
    expect(shown.totalAmount).toBe(BASE + 220);
    // Retire the markup after the search; the airline also raises the fare by 1000 (+130 VAT).
    const rules = (await maker.get('/api/admin/pricing/rules?status=ACTIVE')).body.rules as { id: string; kind: string }[];
    await decide(rules.find((r) => r.kind === 'MARKUP')!.id, 'retire');
    h.stub.state.behaviour.fareBump = 1000;

    const c = await book(shown.offerId, 'reval@example.com');
    expect(c.body.reservationError.code).toBe('FARE_CHANGED');
    expect(c.body.reservationError.details).toMatchObject({ previousTotal: BASE + 220, newTotal: BASE + 1130 + 220 });

    const ref = c.body.booking.reference;
    const accepted = await h.post(`/api/bookings/${ref}/reserve`).send({});
    expect(accepted.body.booking).toMatchObject({ status: 'RESERVED', totalAmount: BASE + 1130 + 220 });

    const quotes = (await maker.get(`/api/admin/bookings/${ref}`)).body.priceQuotes;
    expect(quotes.map((q: { reason: string }) => q.reason)).toEqual(['REVALIDATION', 'BOOKING']);
    expect(quotes[0]).toMatchObject({ supplierCost: BASE + 1130, markup: 100, serviceFee: 120 });
  });

  it('duplicates a live rule into a draft and deletes drafts', async () => {
    const live = (await maker.get('/api/admin/pricing/rules?status=ACTIVE')).body.rules[0];
    const copy = await maker.post(`/api/admin/pricing/rules/${live.id}/duplicate`).send({});
    expect(copy.status).toBe(201);
    expect(copy.body.rule).toMatchObject({ status: 'DRAFT', kind: live.kind, value: live.value });
    expect((await maker.del(`/api/admin/pricing/rules/${copy.body.rule.id}`)).status).toBe(200);
    expect((await maker.get(`/api/admin/pricing/rules/${copy.body.rule.id}`)).status).toBe(404);
  });
});

describe('legacy pricing env settings', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness({ FARE_COMMISSION_ADULT_NPR: '100', PLATFORM_SERVICE_FEE_NPR: '150' });
  });
  afterAll(async () => h.close());

  it('become live rules once, with the same prices as before', async () => {
    const rules = await db().select().from(schema.pricingRules);
    expect(rules.map((r) => [r.kind, Number(r.value), r.status]).sort()).toEqual([
      ['SERVICE_FEE', 150, 'ACTIVE'],
      ['SUPPLIER_COMMISSION', 100, 'ACTIVE'],
    ]);
    // Second boot: nothing new.
    expect(await syncPricing(h.env, h.db)).toBe(0);
    expect(await db().select().from(schema.pricingRules)).toHaveLength(2);

    // adult: commission 100 → taxable 5900, VAT 767, net 7167; + 150 fee
    const r = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(r.body.outbound[0].totalAmount).toBe(7167 + 150);
    expect(r.body.outbound[0].breakdown[0]).toMatchObject({ commission: 100, netFare: 7167, serviceFee: 150, markup: 0, discount: 0 });
  });
});
