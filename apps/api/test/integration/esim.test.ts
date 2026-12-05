import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BookingSummary, EsimDestination, EsimOrderRow, EsimPackageAdminRow, EsimPackageView, EsimSearchResponse } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { MockEsimSupplier, MOCK_ESIM_PACKAGES } from '../../src/integrations/esim/mock/mock-esim.supplier';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup } from '../../src/modules/ledger/ledger.service';
import { runDueJobs } from '../../src/modules/jobs/jobs.service';
import { getBookingByRef } from '../../src/modules/bookings/booking-view';
import { refundUndeliveredEsims, syncEsimCatalogues } from '../../src/modules/esim/esim.service';
import { createCoupon } from '../../src/modules/pricing/coupons.service';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 6.2 — Travel eSIM: catalogue sync, search by destination at Finance's exchange rate, booking and payment, delivery
 * as a job with retries, delivery failures going to Operations and refunded if not fixed, Operations' package and
 * order screens, the Business portal, and the activation details shown only to the customer and the agency.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `pw-${randomUUID()}`;
const USD = 135;
type Ops = Awaited<ReturnType<typeof opsAgent>>;
let h: Harness;
let ops: Ops;
let suppliers: Ops;
let support: Ops;
let portal: ReturnType<typeof supertest.agent>;
let agencyId: string;

function visitor() {
  const a = supertest.agent(h.app);
  return { a, get: (u: string) => a.get(u), post: (u: string) => a.post(u).set(H) };
}
type Visitor = ReturnType<typeof visitor>;

const contact = () => ({ name: 'Sita Rai', email: `esim-${randomUUID().slice(0, 6)}@example.com`, phone: '9841000000' });

async function thailand(v: Visitor = visitor()) {
  const r = await v.get('/api/esim/packages?destination=TH');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as EsimSearchResponse;
}

async function book(v: Visitor, pkg: EsimPackageView, extra: Record<string, unknown> = {}) {
  const r = await v.post('/api/esim/bookings').set('Idempotency-Key', randomUUID()).send({ packageId: pkg.id, quantity: 1, contact: contact(), ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.booking as BookingSummary;
}

async function pay(v: Visitor, ref: string) {
  const init = await v.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await v.a.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await v.get(sim.headers.location);
}

const status = async (v: Visitor, ref: string) => (await v.get(`/api/bookings/${ref}`)).body.booking as BookingSummary;
const deliveryJobs = async (bookingId: string) =>
  (await db().select().from(schema.jobs).where(eq(schema.jobs.kind, 'esim.deliver'))).filter((j) => (j.payload as { bookingId: string }).bookingId === bookingId);

/** Run the queued delivery jobs for a booking until none is due (backoff skipped). */
async function drainDelivery(bookingId: string, max = 10) {
  for (let i = 0; i < max; i++) {
    const live = (await deliveryJobs(bookingId)).filter((j) => j.status === 'QUEUED');
    if (!live.length) return;
    await db().update(schema.jobs).set({ runAt: new Date(Date.now() - 1000) }).where(inArray(schema.jobs.id, live.map((j) => j.id)));
    await runDueJobs(h.ctx);
  }
}

beforeAll(async () => {
  h = await createHarness({ ESIM_DELIVERY_ATTEMPTS: '3' });
  ops = await opsAgent(h.app, h.db, 'esim.ops@x.test', 'OPERATIONS_MANAGER');
  suppliers = await opsAgent(h.app, h.db, 'esim.suppliers@x.test', 'SUPPLIER_MANAGER');
  support = await opsAgent(h.app, h.db, 'esim.support@x.test', 'CUSTOMER_SUPPORT');
  // A US dollar rate, approved (6.1).
  const staff = await insertStaff(h.db, 'esim.staff@x.test', 'AGENCY_MANAGER', PW);
  await db().insert(schema.exchangeRates).values({ currency: 'USD', rate: USD, bufferPercent: 0, maxAgeDays: 30, source: 'test', effectiveFrom: new Date(Date.now() - 60_000), setBy: staff.id, approvedBy: staff.id });

  const a = await createAgency({ legalName: 'Esim Travels Pvt Ltd', email: 'owner@esim.test' }, staff.id);
  agencyId = a.id;
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email: 'owner@esim.test', fullName: 'Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  const t = await requestTopup({ agencyId: a.id, amount: 50_000, method: 'BANK_TRANSFER', bankReference: 'ESIM-1', depositedAt: null, note: null, by: { staffId: staff.id } });
  const fin = await insertStaff(h.db, 'esim.fin@x.test', 'FINANCE_MANAGER', PW);
  await decideTopup(t.id, true, fin.id, 'received');
  portal = supertest.agent(h.app);
  expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@esim.test', password: PW })).status).toBe(200);

  const sync = await syncEsimCatalogues(h.ctx);
  expect(sync).toMatchObject([{ supplier: 'mock-esim', ok: true, added: MOCK_ESIM_PACKAGES.length }]);
});
afterAll(async () => h.close());
afterEach(() => vi.restoreAllMocks());

describe('catalogue and search (6.2)', () => {
  it('lists destinations and compares a country’s packages, priced in rupees at Finance’s rate', async () => {
    const d = (await h.get('/api/esim/destinations')).body.destinations as EsimDestination[];
    expect(d.find((x) => x.code === 'TH')).toMatchObject({ name: 'Thailand', kind: 'LOCAL' });
    expect(d.find((x) => x.code === 'asia')).toMatchObject({ kind: 'REGIONAL' });
    expect(d.every((x) => x.priceFrom > 0 && x.packages > 0)).toBe(true);

    const s = await thailand();
    expect(s.destination?.code).toBe('TH');
    expect(s.syncedAt).toBeTruthy();
    // Thailand's own packages and the regional / global ones that cover it.
    expect(s.packages.some((p) => p.kind === 'LOCAL')).toBe(true);
    expect(s.packages.some((p) => p.kind !== 'LOCAL' && p.countries.includes('TH'))).toBe(true);
    const p = s.packages[0];
    expect(p).toMatchObject({ supplier: 'mock-esim', testInventory: true });
    const src = MOCK_ESIM_PACKAGES.find((x) => p.title === x.title)!;
    // At least the supplier's net price in rupees.
    expect(p.price).toBeGreaterThanOrEqual(Math.floor(src.price * USD));
    expect((await h.get(`/api/esim/packages/${p.id}`)).body.package.id).toBe(p.id);

    expect((await h.get('/api/esim/packages')).status).toBe(400);
    expect((await h.get('/api/esim/packages?destination=ZZ')).body.packages).toEqual([]);
    expect((await h.get(`/api/esim/packages/${randomUUID()}`)).status).toBe(404);
  });

  it('Operations hides a package with a reason; the sync keeps it hidden and takes away what the supplier drops', async () => {
    const list = await suppliers.get('/api/admin/esim/packages?q=TH&state=ON_SALE');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const row = (list.body.items as EsimPackageAdminRow[])[0];
    expect(row.consumerPrice).toBeGreaterThan(0);
    expect(row.supplierCurrency).toBe('USD');

    expect((await suppliers.put(`/api/admin/esim/packages/${row.id}/visibility`).send({ hidden: true })).status).toBe(400);
    expect((await ops.put(`/api/admin/esim/packages/${row.id}/visibility`).send({ hidden: true, reason: 'x' })).status).toBe(403);
    expect((await suppliers.put(`/api/admin/esim/packages/${row.id}/visibility`).send({ hidden: true, reason: 'Network outage' })).status).toBe(200);
    expect((await thailand()).packages.some((p) => p.id === row.id)).toBe(false);
    expect((await h.get(`/api/esim/packages/${row.id}`)).status).toBe(410);

    // The supplier stops offering another package.
    const gone = MOCK_ESIM_PACKAGES.find((x) => x.destination === 'JP')!;
    const listSpy = vi.spyOn(MockEsimSupplier.prototype, 'listPackages').mockResolvedValue({ packages: MOCK_ESIM_PACKAGES.filter((x) => x !== gone), droppedItems: 0, warnings: [] });
    const sync = await suppliers.post('/api/admin/esim/sync').send({});
    expect(sync.status, JSON.stringify(sync.body)).toBe(200);
    expect(sync.body.results[0]).toMatchObject({ ok: true, removed: 1 });
    expect(sync.body.runs[0]).toMatchObject({ status: 'OK', removed: 1, triggeredBy: expect.any(String) });
    // An empty catalogue is refused rather than taking everything off sale.
    listSpy.mockResolvedValue({ packages: [], droppedItems: 0, warnings: [] });
    const empty = await suppliers.post('/api/admin/esim/sync').send({});
    expect(empty.body.results[0].ok).toBe(false);
    listSpy.mockRestore();

    const inactive = (await suppliers.get('/api/admin/esim/packages?state=INACTIVE')).body.items as EsimPackageAdminRow[];
    expect(inactive.map((x) => x.supplierPackageId)).toEqual([gone.packageId]);
    expect((await suppliers.get('/api/admin/esim/packages?state=HIDDEN')).body.items).toMatchObject([{ id: row.id, hidden: true, hiddenReason: 'Network outage' }]);

    // Back on sale, and the dropped package returns with the next full sync.
    expect((await suppliers.put(`/api/admin/esim/packages/${row.id}/visibility`).send({ hidden: false })).status).toBe(200);
    await syncEsimCatalogues(h.ctx);
    expect((await suppliers.get('/api/admin/esim/packages?state=INACTIVE')).body.items).toEqual([]);
    expect((await thailand()).packages.some((p) => p.id === row.id)).toBe(true);

    const audits = await db().select().from(schema.auditLogs).where(inArray(schema.auditLogs.action, ['esim.package.hide', 'esim.package.show', 'esim.sync']));
    expect(audits.map((a) => a.action).sort()).toEqual(['esim.package.hide', 'esim.package.show', 'esim.sync', 'esim.sync']);
  });
});

describe('booking and delivery (6.2)', () => {
  it('books, pays, delivers through the job, emails the QR and shows it to the customer only', async () => {
    const v = visitor();
    const pkg = (await thailand(v)).packages[0];
    const noKey = await v.post('/api/esim/bookings').send({ packageId: pkg.id, quantity: 1, contact: contact() });
    expect(noKey.status).toBe(400);
    expect((await v.post('/api/esim/bookings').set('Idempotency-Key', randomUUID()).send({ packageId: pkg.id, quantity: 6, contact: contact() })).status).toBe(400);

    const b = await book(v, pkg, { quantity: 2 });
    expect(b).toMatchObject({ productType: 'ESIM', status: 'PASSENGER_DETAILS_SUBMITTED' });
    expect(b.totalAmount).toBeCloseTo(pkg.price * 2, 2);
    expect(b.esim).toMatchObject({ quantity: 2, delivery: 'PENDING', sims: [], testInventory: true });
    expect(b.holdExpiresAt).toBeTruthy();
    // The rate is kept with the booking.
    const row = await getBookingByRef(b.reference);
    expect(row).toMatchObject({ supplierCurrency: 'USD', fxRate: USD });
    expect(row.supplierAmount).toBeCloseTo(MOCK_ESIM_PACKAGES.find((x) => x.title === pkg.title)!.price * 2, 4);
    expect((await visitor().get(`/api/bookings/${b.reference}`)).status).toBe(404);

    await pay(v, b.reference);
    const done = await waitFor(() => status(v, b.reference), (x) => x.status === 'TICKETED');
    expect(done.statusLabel).toBeTruthy();
    expect(done.esim!.delivery).toBe('DELIVERED');
    expect(done.esim!.sims).toHaveLength(2);
    const sim = done.esim!.sims[0];
    expect(sim.qrCodeData).toMatch(/^LPA:1\$smdp\.test-esim\.invalid\$TEST-/);
    expect(sim.qrCodeImage).toMatch(/^data:image\/png;base64,/);
    expect(sim.smdpAddress).toBe('smdp.test-esim.invalid');
    expect(done.esim!.installation?.qrSteps.length).toBeGreaterThan(0);

    // The activation code is stored encrypted, not in clear.
    const [stored] = await db().select().from(schema.bookingEsimSims).where(eq(schema.bookingEsimSims.bookingId, row.id)).limit(1);
    expect(JSON.stringify(stored)).not.toContain(sim.activationCode!);

    // Email with the eSIM PDF; no "payment received" email in between.
    const mail = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(b.reference) && /eSIM is ready/.test(m.subject)), (m) => !!m);
    expect(mail?.attachments?.[0]).toMatchObject({ contentType: 'application/pdf', filename: `YatraHyve-eSIM-${b.reference}.pdf` });
    const pdf = await v.get(`/api/bookings/${b.reference}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');

    // Operations sees the ICCIDs, never the activation code.
    const opsView = await support.get(`/api/admin/bookings/${b.reference}`);
    expect(opsView.status).toBe(200);
    expect(JSON.stringify(opsView.body)).not.toContain(sim.activationCode!);
    expect(opsView.body.booking.esim.sims[0]).toMatchObject({ iccid: sim.iccid, qrCodeData: null, activationCode: null });
    const usage = await support.get(`/api/admin/bookings/${b.reference}/esim/usage/${sim.iccid}`);
    expect(usage.body.usage).toMatchObject({ iccid: sim.iccid, status: 'NOT_ACTIVE' });

    // Delivered eSIMs can't be cancelled.
    const q = (await v.get(`/api/bookings/${b.reference}/cancellation`)).body.quote;
    expect(q.mode).toBe('NONE');
    expect((await v.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'x' })).status).toBeGreaterThanOrEqual(400);

    const orders = (await ops.get('/api/admin/esim/orders?delivery=DELIVERED')).body.items as EsimOrderRow[];
    expect(orders.find((o) => o.reference === b.reference)).toMatchObject({ quantity: 2, delivery: 'DELIVERED', deliveryAttempts: 1, testInventory: true });
  });

  it('cancels at once before payment', async () => {
    const v = visitor();
    const b = await book(v, (await thailand(v)).packages[0]);
    const c = await v.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'Changed my mind' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.booking.status).toBe('CANCELLED');
  });

  it('retries while the supplier is busy, then goes to Operations, whose retry delivers it', async () => {
    const v = visitor();
    const b = await book(v, (await thailand(v)).packages[1]);
    const real = MockEsimSupplier.prototype.order;
    const spy = vi.spyOn(MockEsimSupplier.prototype, 'order').mockResolvedValue({ outcome: 'PENDING', orderId: null, orderCode: null, sims: [], installation: null, charged: null, currency: null, message: 'Supplier busy' });
    await pay(v, b.reference);
    const row = await getBookingByRef(b.reference);
    await waitFor(() => deliveryJobs(row.id), (j) => j.length === 1);
    await drainDelivery(row.id);
    expect(spy).toHaveBeenCalledTimes(3);
    const failed = await status(v, b.reference);
    expect(failed.status).toBe('TICKETING_FAILED');
    expect(failed.esim).toMatchObject({ delivery: 'FAILED', deliveryAttempts: 3 });
    const delayed = await waitFor(async () => h.mailer.sent.find((m) => m.subject.includes(b.reference) && m.text?.includes('24')), (m) => !!m);
    expect(delayed).toBeTruthy();
    expect((await ops.get('/api/admin/esim/orders?delivery=FAILED')).body.items.map((o: EsimOrderRow) => o.reference)).toContain(b.reference);

    spy.mockImplementation(real);
    const retry = await ops.post(`/api/admin/bookings/${b.reference}/retry-ticketing`).send({});
    expect(retry.status, JSON.stringify(retry.body)).toBe(200);
    await drainDelivery(row.id);
    const ok = await waitFor(() => status(v, b.reference), (x) => x.status === 'TICKETED');
    expect(ok.esim!.delivery).toBe('DELIVERED');
    expect(ok.esim!.supplierOrderReference).toMatch(/^TEST-/);
    // A fresh order reference per Operations retry.
    const refs = (await deliveryJobs(row.id)).map((j) => (j.payload as { reference: string }).reference).sort();
    expect(refs).toEqual([expect.stringMatching(/-1$/), expect.stringMatching(/-2$/)]);
  });

  it('a permanent refusal stops at once; not fixed in time it is refunded — unless the supplier delivered late', async () => {
    const v = visitor();
    const pkgs = (await thailand(v)).packages;
    const spy = vi.spyOn(MockEsimSupplier.prototype, 'order').mockResolvedValue({ outcome: 'FAILED', retryable: false, orderId: null, orderCode: null, sims: [], installation: null, charged: null, currency: null, message: 'Package out of stock' });
    const a = await book(v, pkgs[0]);
    await pay(v, a.reference);
    const aRow = await getBookingByRef(a.reference);
    await waitFor(() => deliveryJobs(aRow.id), (j) => j.length === 1);
    await drainDelivery(aRow.id);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await status(v, a.reference)).status).toBe('TICKETING_FAILED');
    expect((await getBookingByRef(a.reference)).lastError).toMatch(/out of stock/);

    // Not yet past the window: nothing happens.
    expect(await refundUndeliveredEsims(h.ctx)).toEqual({ refunded: 0, delivered: 0 });
    const later = new Date(Date.now() + (h.env.ESIM_AUTO_REFUND_HOURS + 1) * 3600_000);
    // The supplier actually delivered a second one late (seen by the lookup).
    const b = await book(v, pkgs[0]);
    await pay(v, b.reference);
    const bRow = await getBookingByRef(b.reference);
    await waitFor(() => deliveryJobs(bRow.id), (j) => j.length === 1);
    await drainDelivery(bRow.id);
    spy.mockRestore();
    const lookup = vi.spyOn(MockEsimSupplier.prototype, 'lookupOrder').mockImplementation(async (ref, id) => {
      if (id !== bRow.id) return null;
      return new MockEsimSupplier().order({ bookingId: id, packageId: MOCK_ESIM_PACKAGES.find((x) => x.title === pkgs[0].title)!.packageId, quantity: 1, reference: ref });
    });
    expect(await refundUndeliveredEsims(h.ctx, later)).toEqual({ refunded: 1, delivered: 1 });
    lookup.mockRestore();
    expect((await status(v, a.reference)).status).toBe('REFUND_PENDING');
    expect((await status(v, b.reference)).status).toBe('TICKETED');
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, aRow.id));
    expect(refund).toMatchObject({ amount: a.totalAmount });
  });

  it('takes a coupon, and stops selling when the product is switched off', async () => {
    // A coupon only gives away our margin: put one on eSIMs.
    await db().insert(schema.pricingRules).values({ name: 'eSIM service fee', kind: 'SERVICE_FEE', calc: 'FIXED', value: 300, productType: 'ESIM', channel: 'B2C', status: 'ACTIVE', publishedAt: new Date() });
    const code = `ESIM-${randomUUID().slice(0, 6).toUpperCase()}`;
    await createCoupon(
      { code, name: 'eSIM 100 off', description: null, calc: 'FIXED', value: 100, maxDiscount: null, minSpend: null, products: ['ESIM'], supplierCodes: null, origin: null, destination: null, audience: 'EVERYONE', validFrom: null, validTo: null, maxUses: null, maxUsesPerCustomer: null, budget: null },
      null,
      'ACTIVE',
    );
    const v = visitor();
    const pkg = (await thailand(v)).packages[0];
    const check = await v.post('/api/coupons/check').send({ code, esim: { packageId: pkg.id, quantity: 1 } });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body.coupon).toMatchObject({ discount: 100 });
    const b = await book(v, pkg, { couponCode: code });
    expect(b.totalAmount).toBeCloseTo(pkg.price - 100, 2);

    expect((await ops.put('/api/admin/products/ESIM').send({ B2C: false, note: 'Supplier review' })).status).toBe(200);
    const off = await h.get('/api/esim/packages?destination=TH');
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await ops.put('/api/admin/products/ESIM').send({ B2C: true, note: 'Back' })).status).toBe(200);
  });
});

describe('Business portal (6.2)', () => {
  it('quotes and books for a customer, pays from the wallet, and sees the QR code', async () => {
    const s = await portal.get('/api/b2b/esim/packages?destination=TH');
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const pkg = s.body.packages[0] as EsimPackageView;
    const q = await portal.post('/api/b2b/esim/quote').set(H).send({ packageId: pkg.id, quantity: 2 });
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    expect((await portal.post('/api/b2b/esim/quote').set(H).send({ packageId: pkg.id, quantity: 6 })).status).toBe(400);

    const r = await portal.post('/api/b2b/esim/bookings').set(H).set('Idempotency-Key', randomUUID()).send({ packageId: pkg.id, quantity: 2, contact: contact() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = r.body.booking.reference as string;
    const paid = await portal.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const done = await waitFor(async () => (await portal.get(`/api/b2b/bookings/${ref}`)).body.booking as BookingSummary, (b) => b.status === 'TICKETED');
    expect(done.esim!.sims[0].qrCodeData).toMatch(/^LPA:1\$/);
    const row = await getBookingByRef(ref);
    expect(row.agencyId).toBe(agencyId);

    // The ledger carries the supplier's dollar amount.
    const entries = await db()
      .select({ id: schema.ledgerEntries.id })
      .from(schema.ledgerEntries)
      .innerJoin(schema.ledgerJournals, eq(schema.ledgerJournals.id, schema.ledgerEntries.journalId))
      .where(and(eq(schema.ledgerJournals.bookingId, row.id), eq(schema.ledgerEntries.foreignCurrency, 'USD')));
    expect(entries.length).toBeGreaterThan(0);
  });
});

describe('Airalo adapter (6.2, mocked HTTP; not yet checked against the sandbox)', () => {
  const cfg = { enabled: true, mode: 'sandbox' as const, baseUrl: 'https://airalo.test', clientId: 'id', clientSecret: 'airalo-test-secret-value', timeoutMs: 2000, orderTimeoutMs: 2000 };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const pkg = (id: string) => ({ id, type: 'sim', amount: 1024, day: 7, prices: { net_price: { USD: 4 } } });
  const sim = { iccid: '8934000000000000999', lpa: 'lpa.airalo.com', matching_id: 'ABC', qrcode: 'LPA:1$lpa.airalo.com$ABC' };

  it('gets a token once, pages the catalogue, orders, and looks orders up by exact reference', async () => {
    const { AiraloEsimSupplier } = await import('../../src/integrations/esim/airalo/airalo.provider');
    const calls: { url: string; method: string; body: string | null; auth: string | null }[] = [];
    let tokenCalls = 0;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      calls.push({ url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? init.body : init.body ? String(init.body) : null, auth: headers.get('authorization') });
      const u = new URL(url);
      if (u.pathname === '/v2/token') {
        tokenCalls++;
        return json(200, { data: { access_token: `tok-${tokenCalls}`, expires_in: 86400 } });
      }
      if (u.pathname === '/v2/packages') {
        const page = Number(u.searchParams.get('page') ?? '1');
        return json(200, { data: [{ slug: 'thailand', country_code: 'TH', title: 'Thailand', operators: [{ title: 'Dtac', packages: [pkg(`th-${page}`)] }] }], meta: { current_page: page, last_page: 2 } });
      }
      if (u.pathname === '/v2/orders' && init.method === 'POST') return json(200, { data: { id: 1, code: 'ORD-1', price: 4, currency: 'USD', sims: [sim] } });
      if (u.pathname === '/v2/orders') return json(200, { data: [{ id: 2, code: 'ORD-2', description: 'YH-X-10', quantity: 1, status: { slug: 'completed' }, sims: [sim] }, { id: 3, code: 'ORD-3', description: 'YH-X-1', quantity: 1, status: { slug: 'completed' }, sims: [sim] }] });
      if (u.pathname.endsWith('/instructions')) return json(200, { data: { instructions: { ios: [{ installation_via_qr_code: { steps: { '1': 'Scan' } } }] } } });
      return json(404, {});
    });
    try {
      const a = new AiraloEsimSupplier(cfg);
      expect(a.isConfigured()).toBe(true);
      const c = await a.listPackages();
      expect(c.packages.map((p) => p.packageId)).toEqual(['th-1', 'th-2']);
      const o = await a.order({ bookingId: randomUUID(), packageId: 'th-1', quantity: 1, reference: 'YH-X-1' });
      expect(o).toMatchObject({ outcome: 'DELIVERED', orderCode: 'ORD-1', installation: { qrSteps: ['Scan'] } });
      expect(JSON.parse(calls.find((x) => x.method === 'POST' && x.url.endsWith('/v2/orders'))!.body!)).toEqual({ quantity: 1, package_id: 'th-1', type: 'sim', description: 'YH-X-1' });
      // The description filter matches loosely ("YH-X-1" also finds "YH-X-10"): only the exact one counts.
      expect((await a.lookupOrder('YH-X-1', randomUUID()))?.orderCode).toBe('ORD-3');
      expect(await a.lookupOrder('YH-X-2', randomUUID())).toBeNull();
      expect(tokenCalls).toBe(1);
      expect(calls.filter((x) => !x.url.endsWith('/v2/token')).every((x) => x.auth === 'Bearer tok-1')).toBe(true);
      // The client secret and activation codes never reach the supplier call log in clear.
      const logged = JSON.stringify(await db().select().from(schema.apiTransactions).where(eq(schema.apiTransactions.provider, 'airalo')));
      expect(logged).not.toContain('airalo-test-secret-value');
      expect(logged).not.toContain('tok-1');
      expect(logged).not.toContain('$ABC');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('treats a timeout or throttled order as pending (look it up, never order twice blindly)', async () => {
    const { AiraloEsimSupplier } = await import('../../src/integrations/esim/airalo/airalo.provider');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/v2/token')) return json(200, { data: { access_token: 't', expires_in: 86400 } });
      if (init.body && String(init.body).includes('throttle')) return json(422, { data: { code: 83 }, meta: { message: 'Same parameters within 1 second' } });
      return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    });
    try {
      const a = new AiraloEsimSupplier({ ...cfg, orderTimeoutMs: 100 });
      expect((await a.order({ bookingId: randomUUID(), packageId: 'p', quantity: 1, reference: 'slow' })).outcome).toBe('PENDING');
      expect((await a.order({ bookingId: randomUUID(), packageId: 'p', quantity: 1, reference: 'throttle' })).outcome).toBe('PENDING');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
