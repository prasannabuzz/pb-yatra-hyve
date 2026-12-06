import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgencyAnalytics, FunnelReport, MarginsReport, PricedOffer, SavedReportView, SupplierAnalyticsRow } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { nextRunAfter, runDueReports } from '../../src/modules/analytics/saved-reports.service';
import { pruneAnalyticsEvents } from '../../src/modules/analytics/collect';
import { nptToday } from '../../src/modules/reports/reports.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 7.8 — Advanced analytics: anonymous first-party funnel events (consent respected, nothing personal), the funnel
 * by product, route and channel, supplier performance, margins, agency performance, an agency's own funnel and
 * earnings, and saved reports emailed as CSV on a schedule to people in the same organisation.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PASSWORD = `pw-${randomUUID()}`;
const DEP = futureDate(12);
const visit = () => randomUUID().replace(/-/g, '');
type Agent = ReturnType<typeof supertest.agent>;
type Ops = Awaited<ReturnType<typeof opsAgent>>;

let h: Harness;
let analyst: Ops; // Operations Manager: report.view
let support: Ops; // Customer Support: no report.view
let staffId: string;
let agencyId: string;
let otherAgencyId: string;
let agency: Agent;
let booker: Agent;
let other: Agent;
const today = () => nptToday();

const events = async (visitId: string) => db().select().from(schema.analyticsEvents).where(eq(schema.analyticsEvents.visitId, visitId));
const stagesOf = async (visitId: string) => (await events(visitId)).map((e) => e.stage).sort();

async function search(agent: { post: (u: string) => supertest.Test }, prefix: string, v?: string, extra: Record<string, string> = {}) {
  const req = agent.post(`${prefix}/flights/search`).set(H).set(extra);
  if (v) req.set('X-YatraHyve-Visit', v);
  const s = await req.send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return s.body.outbound as PricedOffer[];
}
let paxIdx = 0;
const PAX = ['Sita', 'Gita', 'Mina', 'Rita', 'Tika', 'Nima', 'Puja', 'Asha'];
function passenger() {
  const first = PAX[paxIdx++ % PAX.length];
  return { passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: first, lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' }], contact: { name: `${first} Rai`, email: `${first.toLowerCase()}@example.com`, phone: '9851000000' } };
}

async function approvedAgency(name: string, email: string) {
  const a = await createAgency({ legalName: name, email, phone: '014000000' }, staffId);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staffId, 'KYC');
  const t = await requestTopup({ agencyId: a.id, amount: 200_000, method: 'BANK_TRANSFER', bankReference: `R-${randomUUID().slice(0, 8)}`, depositedAt: null, note: null, by: { staffId } });
  await decideTopup(t.id, true, (await insertStaff(h.db, `fin-${randomUUID().slice(0, 6)}@x.test`, 'FINANCE_MANAGER', PASSWORD)).id, 'received');
  return a.id;
}
async function signIn(email: string) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password: PASSWORD });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return a;
}

beforeAll(async () => {
  h = await createHarness();
  analyst = await opsAgent(h.app, h.db, 'analyst@yatrahyve.test', 'OPERATIONS_MANAGER');
  support = await opsAgent(h.app, h.db, 'desk@yatrahyve.test', 'CUSTOMER_SUPPORT');
  staffId = (await insertStaff(h.db, 'an-staff@x.test', 'OPERATIONS_MANAGER', PASSWORD)).id;
  agencyId = await approvedAgency('Himal Treks Pvt Ltd', 'owner@himal-an.test');
  otherAgencyId = await approvedAgency('Lumbini Travels Pvt Ltd', 'owner@lumbini-an.test');
  await createAgencyUser({ agencyId, email: 'owner@himal-an.test', fullName: 'Himal Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId, email: 'desk@himal-an.test', fullName: 'Himal Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  await createAgencyUser({ agencyId: otherAgencyId, email: 'owner@lumbini-an.test', fullName: 'Lumbini Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  agency = await signIn('owner@himal-an.test');
  booker = await signIn('desk@himal-an.test');
  other = await signIn('owner@lumbini-an.test');
});
afterAll(async () => h.close());

describe('funnel events', () => {
  let paidVisit: string;

  it('records a visit’s steps from search to paid, with the route and nothing personal', async () => {
    paidVisit = visit();
    const v = paidVisit;
    const offers = await search(h, '/api', v);
    expect((await h.post('/api/analytics/offer').set('X-YatraHyve-Visit', v).send({ product: 'FLIGHT', route: 'KTM-PKR' })).status).toBe(204);
    const c = await h.post('/api/bookings').set('X-YatraHyve-Visit', v).set('Idempotency-Key', randomUUID()).send({ outboundOfferId: offers[0].offerId, ...passenger() });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const ref = c.body.booking.reference as string;
    const init = await h.post(`/api/bookings/${ref}/payments`).set('X-YatraHyve-Visit', v).send({ gateway: 'dev' });
    expect(init.status, JSON.stringify(init.body)).toBe(200);
    const mref = new URL(init.body.initiation.url).pathname.split('/').pop();
    await h.agent.post(`/api/payments/dev/checkout/${mref}`).type('form').send({ outcome: 'SUCCESS' });
    await h.get(`/api/payments/callback/dev/${mref}`);
    await h.post(`/api/bookings/${ref}/payments/verify`).set('X-YatraHyve-Visit', v).send({});
    const stages = await waitFor(() => stagesOf(v), (s) => s.length >= 5);
    expect(stages).toEqual(['BOOKED', 'CHECKOUT', 'OFFER', 'PAYMENT', 'SEARCH']);
    const rows = await events(v);
    const s = rows.find((e) => e.stage === 'SEARCH')!;
    expect(s).toMatchObject({ channel: 'WEB', product: 'FLIGHT', route: 'KTM-PKR', agencyId: null, storefrontId: null });
    expect(s.results).toBeGreaterThan(0);
    expect(rows.find((e) => e.stage === 'BOOKED')!.amount).toBe(c.body.booking.totalAmount);
    // Only the visit id, never a user, booking, IP or user agent.
    expect(Object.keys(schema.analyticsEvents)).not.toEqual(expect.arrayContaining(['userId']));
    expect(JSON.stringify(rows)).not.toContain(ref);
    expect(JSON.stringify(rows)).not.toContain('example.com');
  });

  it('records nothing without a visit id, when the browser asks not to be tracked, or for a customer without marketing consent', async () => {
    await search(h, '/api');
    const gpc = visit();
    await search(h, '/api', gpc, { 'Sec-GPC': '1' });
    const dnt = visit();
    await search(h, '/api', dnt, { DNT: '1' });
    const bad = 'not-a-visit-id';
    await search(h, '/api', bad);

    const cust = supertest.agent(h.app);
    const reg = await cust.post('/api/auth/register').set(H).send({ email: `an-${randomUUID().slice(0, 6)}@example.com`, password: PASSWORD, fullName: 'Asha Rai', marketingConsent: false });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const noConsent = visit();
    await search(cust, '/api', noConsent);
    expect((await cust.post('/api/analytics/offer').set(H).set('X-YatraHyve-Visit', noConsent).send({ product: 'FLIGHT' })).status).toBe(204);
    expect((await cust.put('/api/me/marketing').set(H).send({ marketingConsent: true })).status).toBe(200);
    const consent = visit();
    await search(cust, '/api', consent);

    await waitFor(() => stagesOf(consent), (s) => s.length === 1);
    await new Promise((r) => setTimeout(r, 150));
    for (const v of [gpc, dnt, noConsent]) expect(await events(v)).toHaveLength(0);
    const [{ n }] = ((await db().execute(sql`select count(*)::int as n from analytics_events where length(visit_id) <> 32`)) as unknown as { rows: { n: number }[] }).rows;
    expect(n).toBe(0);
  });

  it('counts a visit that gave details but didn’t pay as abandoned', async () => {
    const v = visit();
    const offers = await search(h, '/api', v);
    await h.post('/api/bookings').set('X-YatraHyve-Visit', v).set('Idempotency-Key', randomUUID()).send({ outboundOfferId: offers[0].offerId, ...passenger() });
    await waitFor(() => stagesOf(v), (s) => s.includes('CHECKOUT'));

    const r = await analyst.get(`/api/admin/analytics/funnel?from=${today()}&to=${today()}&product=FLIGHT`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const f = r.body as FunnelReport;
    expect(f.totals.search).toBeGreaterThanOrEqual(3);
    expect(f.totals.checkout).toBeGreaterThanOrEqual(2);
    expect(f.totals.booked).toBe(1);
    expect(f.totals.abandoned).toBe(f.totals.checkout - f.totals.booked);
    expect(f.totals.conversion).toBeCloseTo(f.totals.booked / f.totals.search, 3);
    expect(f.products.map((p) => p.key)).toEqual(['FLIGHT']);
    expect(f.routes[0]).toMatchObject({ label: 'KTM-PKR', product: 'FLIGHT' });
    expect(f.channels.map((c) => c.key)).toContain('WEB');
    expect(f.series.at(-1)).toMatchObject({ day: today() });
  });

  it('records Business portal visits for the agency, pays from the wallet as payment and paid, and shows the agency only its own', async () => {
    const v = visit();
    const offers = await search(agency, '/api/b2b', v);
    expect((await agency.post('/api/b2b/flights/quote').set(H).set('X-YatraHyve-Visit', v).send({ outboundOfferId: offers[0].offerId })).status).toBeLessThan(500);
    const c = await agency.post('/api/b2b/flights/bookings').set(H).set('X-YatraHyve-Visit', v).set('Idempotency-Key', randomUUID()).send({ outboundOfferId: offers[0].offerId, ...passenger() });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const ref = c.body.booking?.reference ?? c.body.detail?.booking?.reference;
    const pay = await agency.post(`/api/b2b/bookings/${ref}/pay`).set(H).set('X-YatraHyve-Visit', v).send({ method: 'wallet' });
    expect(pay.status, JSON.stringify(pay.body)).toBe(200);
    await waitFor(async () => (await agency.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (x) => x === 'TICKETED');
    const stages = await waitFor(() => stagesOf(v), (s) => s.includes('BOOKED'));
    expect(stages).toEqual(expect.arrayContaining(['SEARCH', 'CHECKOUT', 'PAYMENT', 'BOOKED']));
    expect(new Set((await events(v)).map((e) => `${e.channel}:${e.agencyId}`))).toEqual(new Set([`B2B:${agencyId}`]));

    // Another agency's portal visit.
    await search(other, '/api/b2b', visit());

    const mine = (await agency.get(`/api/b2b/analytics?from=${today()}&to=${today()}`)).body as AgencyAnalytics;
    expect(mine.funnel.totals).toMatchObject({ search: 1, booked: 1 });
    expect(mine.margins.totals.sold).toBe(1);
    expect(mine.margins.totals.earnings).toBeCloseTo(mine.margins.totals.commission + mine.margins.totals.markup, 2);
    expect(JSON.stringify(mine)).not.toMatch(/netRevenue|supplierCost/);
    const theirs = (await other.get(`/api/b2b/analytics?from=${today()}&to=${today()}`)).body as AgencyAnalytics;
    expect(theirs.funnel.totals).toMatchObject({ search: 1, booked: 0 });
    // The booking agent has no reports.
    expect((await booker.get('/api/b2b/analytics')).status).toBe(403);

    const perf = (await analyst.get(`/api/admin/analytics/agencies?from=${today()}&to=${today()}`)).body.agencies as { agencyId: string; portalSearches: number; portalBooked: number; sold: number }[];
    expect(perf.find((a) => a.agencyId === agencyId)).toMatchObject({ portalSearches: 1, portalBooked: 1, sold: 1 });
    expect(perf.find((a) => a.agencyId === otherAgencyId)).toMatchObject({ portalSearches: 1, sold: 0 });

    const ch = (await analyst.get(`/api/admin/analytics/funnel?from=${today()}&to=${today()}&channel=B2B`)).body as FunnelReport;
    expect(ch.channels.map((c) => c.key)).toEqual(['B2B']);
    expect(ch.totals.search).toBe(2);
  });

  it('deletes events past the retention period', async () => {
    const v = visit();
    await db().insert(schema.analyticsEvents).values({ visitId: v, channel: 'WEB', stage: 'SEARCH', product: 'BUS', occurredAt: new Date(Date.now() - 400 * 86_400_000) });
    expect((await pruneAnalyticsEvents()).deleted).toBeGreaterThanOrEqual(1);
    expect(await events(v)).toHaveLength(0);
    expect(await events(paidVisit)).not.toHaveLength(0);
  });
});

describe('suppliers, margins and agencies', () => {
  it('reports supplier failures by outcome, response times, refusals, confirmation time and refund delays', async () => {
    const T = schema.apiTransactions;
    const now = Date.now();
    const [b] = await db().select({ id: schema.bookings.id, provider: schema.bookings.provider }).from(schema.bookings).where(eq(schema.bookings.channel, 'B2C')).limit(1);
    await db()
      .insert(T)
      .values([
        ...[100, 200, 300, 400].map((ms) => ({ provider: b.provider, operation: 'analytics-probe', method: 'POST', url: 'http://stub/x', outcome: 'SUCCESS', durationMs: ms })),
        { provider: b.provider, operation: 'analytics-probe', method: 'POST', url: 'http://stub/x', outcome: 'TIMEOUT', durationMs: 1500 },
      ]);
    // A refund raised two hours before it was paid, on a booking issued today.
    await db().insert(schema.refunds).values({ bookingId: b.id, status: 'PROCESSED', amount: 100, createdAt: new Date(now - 2 * 3600_000), processedAt: new Date(now) });
    await db().insert(schema.refunds).values({ bookingId: b.id, status: 'REQUESTED', amount: 50, createdAt: new Date(now - 5 * 3600_000) });

    const r = await analyst.get(`/api/admin/analytics/suppliers?from=${today()}&to=${today()}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const s = (r.body.suppliers as SupplierAnalyticsRow[]).find((x) => x.provider === b.provider)!;
    expect(s).toBeTruthy();
    expect(s.calls).toBeGreaterThanOrEqual(5);
    expect(s.failuresByOutcome.TIMEOUT).toBeGreaterThanOrEqual(1);
    expect(s.failureRate).toBeGreaterThan(0);
    expect(s.p95Ms).toBeGreaterThanOrEqual(s.p50Ms!);
    const probe = s.operations.find((o) => o.operation === 'analytics-probe')!;
    expect(probe).toMatchObject({ calls: 5, failures: 1, failureRate: 0.2, p50Ms: 300 });
    expect(s.bookings).toBeGreaterThanOrEqual(3);
    expect(s.confirmP50Seconds).not.toBeNull();
    expect(s.refunds).toBe(2);
    expect(s.refundsPending).toBe(1);
    expect(s.refundP50Hours).toBeCloseTo(2, 1);
    expect(s.oldestPendingRefundHours).toBeGreaterThanOrEqual(4.9);

    const csv = await analyst.get(`/api/admin/analytics/export?kind=suppliers.operations&from=${today()}&to=${today()}`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split(/\r?\n/)[0]).toBe('supplier,operation,calls,failed,failure_rate,p50_ms,p95_ms');
    expect(csv.text).toContain('analytics-probe,5,1,0.2,300');
    const [log] = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'admin.analytics.export'));
    expect(log).toBeTruthy();
  });

  it('gives margins by product, supplier and agency that agree with the sales report', async () => {
    const q = `from=${today()}&to=${today()}`;
    const m = (await analyst.get(`/api/admin/analytics/margins?${q}`)).body as MarginsReport;
    const sales = (await analyst.get(`/api/admin/reports?${q}`)).body;
    expect(m.totals.netRevenue).toBeCloseTo(sales.totals.netRevenue, 2);
    expect(m.totals.gbv).toBeCloseTo(sales.totals.gbv, 2);
    expect(m.products.reduce((n, p) => n + p.netRevenue, 0)).toBeCloseTo(m.totals.netRevenue, 2);
    expect(m.suppliers.reduce((n, p) => n + p.gbv, 0)).toBeCloseTo(m.totals.gbv, 2);
    expect(m.agencies.find((a) => a.key === agencyId)).toMatchObject({ sold: 1 });
    expect(m.totals.margin).toBeCloseTo(m.totals.netRevenue / m.totals.gbv, 3);
  });

  it('keeps analytics to people with report.view', async () => {
    for (const p of ['funnel', 'suppliers', 'margins', 'agencies', 'reports']) expect((await support.get(`/api/admin/analytics/${p}`)).status).toBe(403);
    expect((await analyst.get('/api/admin/analytics/funnel?from=2026-01-10&to=2026-01-01')).status).toBe(400);
    expect((await analyst.get('/api/admin/analytics/export?kind=agency.margins')).status).toBe(400);
  });
});

describe('saved and scheduled reports', () => {
  let weekly: SavedReportView;

  it('works out the next run at 06:00 Nepal time', () => {
    const at = new Date('2026-12-06T10:00:00Z'); // Sunday 15:45 in Nepal
    expect(nextRunAfter('DAILY', at)!.toISOString()).toBe('2026-12-07T00:15:00.000Z');
    expect(nextRunAfter('WEEKLY', at)!.toISOString()).toBe('2026-12-07T00:15:00.000Z'); // Monday
    expect(nextRunAfter('MONTHLY', at)!.toISOString()).toBe('2027-01-01T00:15:00.000Z'); // 06:00 on 1 January in Nepal
    expect(nextRunAfter('NONE', at)).toBeNull();
  });

  it('saves a report for staff who can view reports only, and downloads it', async () => {
    const list = (await analyst.get('/api/admin/analytics/reports')).body;
    const emails = list.recipients.map((r: { email: string }) => r.email);
    expect(emails).toContain('analyst@yatrahyve.test');
    expect(emails).not.toContain('desk@yatrahyve.test');
    const base = { name: 'Weekly funnel', kind: 'funnel.products', window: 'last7', schedule: 'WEEKLY', filters: { product: 'FLIGHT' } };
    expect((await analyst.post('/api/admin/analytics/reports').send({ ...base, recipients: ['desk@yatrahyve.test'] })).status).toBe(400);
    expect((await analyst.post('/api/admin/analytics/reports').send({ ...base, recipients: ['someone@gmail.test'] })).status).toBe(400);
    expect((await analyst.post('/api/admin/analytics/reports').send({ ...base, recipients: [] })).status).toBe(400);
    expect((await analyst.post('/api/admin/analytics/reports').send({ ...base, kind: 'agency.margins', recipients: ['analyst@yatrahyve.test'] })).status).toBe(400);
    const r = await analyst.post('/api/admin/analytics/reports').send({ ...base, recipients: ['Analyst@yatrahyve.test'] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    weekly = r.body.report;
    expect(weekly).toMatchObject({ recipients: ['analyst@yatrahyve.test'], schedule: 'WEEKLY', filters: { product: 'FLIGHT' } });
    expect(new Date(weekly.nextRunAt!).getTime()).toBeGreaterThan(Date.now());

    const csv = await analyst.get(`/api/admin/analytics/reports/${weekly.id}/csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-disposition']).toMatch(/weekly-funnel-\d{4}-\d{2}-\d{2}-to-/);
    expect(csv.text.split(/\r?\n/)[0]).toBe('product,label,visits,searched,saw_results,chose_option,gave_details,started_payment,paid,abandoned,conversion,abandon_rate');
    expect((await support.get(`/api/admin/analytics/reports/${weekly.id}/csv`)).status).toBe(403);
  });

  it('emails due reports once, with the CSV attached, and moves the next run', async () => {
    const before = h.mailer.sent.length;
    await db().update(schema.savedReports).set({ nextRunAt: new Date(Date.now() - 60_000) }).where(eq(schema.savedReports.id, weekly.id));
    const run = await runDueReports();
    expect(run).toMatchObject({ due: 1, sent: 1, failed: 0 });
    expect((await runDueReports()).due).toBe(0);
    const mail = await waitFor(async () => h.mailer.sent.slice(before).find((m) => m.to === 'analyst@yatrahyve.test'), (m) => !!m);
    expect(mail!.subject).toContain('Weekly funnel');
    expect(mail!.attachments?.[0]).toMatchObject({ contentType: 'text/csv' });
    expect(String(mail!.attachments![0].content)).toContain('product,label,visits');
    const [row] = await db().select().from(schema.savedReports).where(eq(schema.savedReports.id, weekly.id));
    expect(row.lastStatus).toBe('SENT');
    expect(row.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('lets an agency save its own reports, sent only to its own users who can view reports', async () => {
    const list = (await agency.get('/api/b2b/analytics/reports')).body;
    expect(list.recipients.map((r: { email: string }) => r.email)).toEqual(['owner@himal-an.test']);
    const base = { name: 'Our earnings', kind: 'agency.margins', window: 'lastMonth', schedule: 'MONTHLY' };
    expect((await agency.post('/api/b2b/analytics/reports').set(H).send({ ...base, recipients: ['owner@lumbini-an.test'] })).status).toBe(400);
    expect((await agency.post('/api/b2b/analytics/reports').set(H).send({ ...base, recipients: ['desk@himal-an.test'] })).status).toBe(400);
    expect((await agency.post('/api/b2b/analytics/reports').set(H).send({ ...base, kind: 'margins.agencies', recipients: ['owner@himal-an.test'] })).status).toBe(400);
    const r = await agency.post('/api/b2b/analytics/reports').set(H).send({ ...base, recipients: ['owner@himal-an.test'] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.report.id;
    const csv = await agency.get(`/api/b2b/analytics/reports/${id}/csv`);
    expect(csv.text.split(/\r?\n/)[0]).toBe('product,label,sold,sales,commission,markup,earnings,margin');
    // Not visible to another agency or to Operations' list.
    expect((await other.get(`/api/b2b/analytics/reports/${id}/csv`)).status).toBe(404);
    expect((await other.get('/api/b2b/analytics/reports')).body.reports).toHaveLength(0);
    expect((await analyst.get('/api/admin/analytics/reports')).body.reports.map((x: { id: string }) => x.id)).not.toContain(id);
    const sent = await agency.post(`/api/b2b/analytics/reports/${id}/send`).set(H).send({});
    expect(sent.body).toEqual({ sent: 1 });
    expect((await agency.delete(`/api/b2b/analytics/reports/${id}`).set(H)).status).toBe(200);
    expect((await agency.get('/api/b2b/analytics/reports')).body.reports).toHaveLength(0);
  });
});
