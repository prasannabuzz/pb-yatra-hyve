import { createHash, randomBytes, randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRODUCT_LIFECYCLES, appliedFxRate, canTransition, type BookingSummary, type ExchangeRatesOverview, type OfferingView, type PricedOffer, type ProductSwitchView, type SupplierPayableRow } from '@yatrahyve/shared';
import { env, setEnv } from '../../src/config/env';
import { db, schema } from '../../src/db/client';
import { convertSupplierPrice, quotingRate } from '../../src/modules/finance/exchange-rates.service';
import { foreignSettlement } from '../../src/modules/finance/payables.service';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { cancelAnyBooking } from '../../src/modules/bookings/cancellation';
import { getBookingByRef } from '../../src/modules/bookings/booking-view';
import { passengerDocumentColumns, passengerDocumentNumber, rotatePassengerDocuments } from '../../src/modules/bookings/travel-documents';
import { issueTickets } from '../../src/modules/tickets/ticketing.service';
import { renderVoucherPdf } from '../../src/modules/tickets/voucher-pdf';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 6.1 — Product foundations: the new product types, exchange rates (maker-checker, stale rates refused, quotes keep
 * the rate), foreign-currency supplier payables and exchange gains or losses, product switches per channel, passports
 * on booking passengers, and the shared voucher.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `pw-${randomUUID()}`;
type Ops = Awaited<ReturnType<typeof opsAgent>>;
let h: Harness;
let maker: Ops;
let checker: Ops;
let ops: Ops;
let supplierMgr: Ops;
let support: Ops;
let portal: ReturnType<typeof supertest.agent>;

async function approve(id: string) {
  const r = await checker.post(`/api/admin/approvals/${id}/approve`).send({});
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.approval.status).toBe('APPROVED');
}

async function setRate(currency: string, rate: number, extra: Record<string, unknown> = {}) {
  const r = await maker.post('/api/admin/exchange-rates').send({ currency, rate, bufferPercent: 2, source: 'NRB selling rate', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(202);
  await approve(r.body.approval.id);
}

/** A consumer flight booking on the stub airline, not yet paid. */
async function unpaidFlight(email = `c-${randomUUID().slice(0, 6)}@example.com`) {
  const s = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const offer = s.body.outbound[0] as PricedOffer;
  const b = await h
    .post('/api/bookings')
    .set('Idempotency-Key', randomUUID())
    .send({ outboundOfferId: offer.offerId, passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Sharma', gender: 'MALE', nationality: 'NP' }], contact: { name: 'Ram Sharma', email, phone: '9841000000' } });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  return b.body.booking as BookingSummary;
}

async function payAndTicket(ref: string) {
  const init = await h.post(`/api/bookings/${ref}/payments`).send({ gateway: 'dev' });
  expect(init.status, JSON.stringify(init.body)).toBe(200);
  const merchantRef = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  const sim = await h.agent.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome: 'SUCCESS' });
  await h.get(sim.headers.location);
  return waitFor(async () => (await h.get(`/api/bookings/${ref}`)).body.booking as BookingSummary, (b) => b?.status === 'TICKETED');
}

beforeAll(async () => {
  h = await createHarness();
  maker = await opsAgent(h.app, h.db, 'fx.maker@x.test', 'FINANCE_MANAGER');
  checker = await opsAgent(h.app, h.db, 'fx.checker@x.test', 'FINANCE_MANAGER');
  ops = await opsAgent(h.app, h.db, 'ops.manager@x.test', 'OPERATIONS_MANAGER');
  supplierMgr = await opsAgent(h.app, h.db, 'suppliers@x.test', 'SUPPLIER_MANAGER');
  support = await opsAgent(h.app, h.db, 'support@x.test', 'CUSTOMER_SUPPORT');
  const staff = await insertStaff(h.db, 'agencies@x.test', 'AGENCY_MANAGER', 'staff-password-123');
  const a = await createAgency({ legalName: 'Himal Travels Pvt Ltd', email: 'ops@himal.test' }, staff.id);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
  await createAgencyUser({ agencyId: a.id, email: 'owner@himal.test', fullName: 'Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  portal = supertest.agent(h.app);
  expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@himal.test', password: PW })).status).toBe(200);
});
afterAll(async () => h.close());

describe('product types', () => {
  it('gives hotels, rentals and insurance a confirm-on-payment lifecycle and tours a place hold', () => {
    for (const p of ['HOTEL', 'RENTAL', 'INSURANCE'] as const) {
      // Awaiting payment (6.4): the payment window runs from booking, so it expires like a hold.
      expect(PRODUCT_LIFECYCLES[p].holdStatuses).toEqual(['PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', 'PAYMENT_FAILED']);
      expect(canTransition('PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', p)).toBe(true);
      expect(canTransition('PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', p)).toBe(false);
      expect(canTransition('TICKETED', 'CANCELLATION_REQUESTED', p)).toBe(true);
    }
    expect(canTransition('RESERVATION_PENDING', 'RESERVED', 'TOUR')).toBe(true);
    expect(PRODUCT_LIFECYCLES.TOUR.labels.TICKETED).toBe('Tour confirmed');
    expect(PRODUCT_LIFECYCLES.INSURANCE.labels.TICKETED).toBe('Policy issued');
    // eSIM is unchanged: once delivered it can't be cancelled.
    expect(canTransition('TICKETED', 'CANCELLATION_REQUESTED', 'ESIM')).toBe(false);
  });

  it('accepts the new types in the database and never sends them down the flight path', async () => {
    // Every product is built now (6.7): a rental-typed booking goes to the rental path, which refuses it.
    const b = await unpaidFlight();
    const flightCancels = h.stub.state.calls.length;
    const [row] = await db().update(schema.bookings).set({ productType: 'RENTAL' }).where(eq(schema.bookings.reference, b.reference)).returning();
    expect(row.productType).toBe('RENTAL');
    await expect(db().update(schema.bookings).set({ productType: 'CRUISE' }).where(eq(schema.bookings.id, row.id))).rejects.toThrow();
    const r = await getBookingByRef(b.reference);
    await expect(cancelAnyBooking(h.ctx, r, null, { type: 'system' })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    await expect(issueTickets(h.ctx, row.id, { type: 'system' })).rejects.toThrow();
    expect(h.stub.state.calls.length).toBe(flightCancels);
    expect((await h.get(`/api/bookings/${b.reference}/eticket.pdf`)).status).toBeGreaterThanOrEqual(400);
  });
});

describe('exchange rates', () => {
  it('needs a second person, and nothing is quoted before then', async () => {
    await expect(convertSupplierPrice('USD', 100)).rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE' });
    const r = await maker.post('/api/admin/exchange-rates').send({ currency: 'USD', rate: 136.25, bufferPercent: 2, source: 'NRB selling rate' });
    expect(r.status).toBe(202);
    const pending = (await maker.get('/api/admin/exchange-rates')).body as ExchangeRatesOverview;
    expect(pending.pending).toMatchObject([{ currency: 'USD', rate: 136.25 }]);
    expect(pending.current).toHaveLength(0);
    // The maker can't approve their own rate.
    expect((await maker.post(`/api/admin/approvals/${r.body.approval.id}/approve`).send({})).status).toBe(403);
    await approve(r.body.approval.id);
    const o = (await maker.get('/api/admin/exchange-rates')).body as ExchangeRatesOverview;
    expect(o.pending).toHaveLength(0);
    expect(o.current).toMatchObject([{ currency: 'USD', rate: 136.25, bufferPercent: 2, appliedRate: 138.975, state: 'CURRENT', setByName: expect.any(String), approvedByName: expect.any(String) }]);
  });

  it('converts at the rate plus the buffer and keeps the rate it used', async () => {
    const c = await convertSupplierPrice('USD', 100);
    expect(c.npr).toBe(13_897.5);
    expect(c.fx).toMatchObject({ currency: 'USD', supplierAmount: 100, appliedRate: 138.975, rateId: expect.any(String) });
    expect(await convertSupplierPrice('NPR', 4_500)).toEqual({ npr: 4_500, fx: null });
    await expect(convertSupplierPrice('XAU', 1)).rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE' });
  });

  it('asks why for a big change, refuses bad input, and only lets Finance set rates', async () => {
    const big = await maker.post('/api/admin/exchange-rates').send({ currency: 'USD', rate: 150, bufferPercent: 2, source: 'NRB' });
    expect(big.status).toBe(400);
    expect(big.body.error.message).toMatch(/more than 5%/);
    expect((await maker.post('/api/admin/exchange-rates').send({ currency: 'USD', rate: 136, bufferPercent: 11, source: 'NRB' })).status).toBe(400);
    expect((await maker.post('/api/admin/exchange-rates').send({ currency: 'NPR', rate: 1, bufferPercent: 0, source: 'NRB' })).status).toBe(400);
    expect((await support.post('/api/admin/exchange-rates').send({ currency: 'INR', rate: 1.6, bufferPercent: 0, source: 'NRB' })).status).toBe(403);
    expect((await support.get('/api/admin/exchange-rates')).status).toBe(403);
  });

  it('keeps rates as history and refuses to quote with a stale one', async () => {
    const [eur] = await db()
      .insert(schema.exchangeRates)
      .values({ currency: 'EUR', rate: 147.9, bufferPercent: 2, maxAgeDays: 7, source: 'test', effectiveFrom: new Date(Date.now() - 8 * 86_400_000) })
      .returning();
    await expect(db().update(schema.exchangeRates).set({ rate: 1 }).where(eq(schema.exchangeRates.id, eur.id))).rejects.toThrow();
    await expect(db().delete(schema.exchangeRates).where(eq(schema.exchangeRates.id, eur.id))).rejects.toThrow();
    await expect(quotingRate('EUR')).rejects.toMatchObject({ code: 'FX_RATE_UNAVAILABLE', message: expect.stringMatching(/needs updating/) });
    const o = (await maker.get('/api/admin/exchange-rates')).body as ExchangeRatesOverview;
    expect(o.current.find((r) => r.currency === 'EUR')?.state).toBe('STALE');
    const hist = (await maker.get('/api/admin/exchange-rates/USD')).body.history;
    expect(hist).toHaveLength(1);
  });
});

describe('a foreign-currency supplier', () => {
  let ref = '';
  let usd = 0;
  let applied = 0;

  it('is set to its currency only while nothing is owed', async () => {
    const r = await supplierMgr.patch('/api/admin/suppliers/buddha-air/settlement').send({ currency: 'USD' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.management.settlement.terms.currency).toBe('USD');
  });

  it('books the supplier amount in its currency and the rupees at the quote rate', async () => {
    const b = await unpaidFlight();
    ref = b.reference;
    const conv = await quotingRate('USD');
    applied = conv.applied;
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    usd = Math.round((row.netFareTotal / applied) * 100) / 100;
    // What a foreign supplier's quote would have stored (the stub airline prices in rupees).
    await db().update(schema.bookings).set({ supplierCurrency: 'USD', supplierAmount: usd, fxRate: applied, fxRateId: conv.row.id }).where(eq(schema.bookings.id, row.id));
    await expect(db().update(schema.bookings).set({ fxRate: null }).where(eq(schema.bookings.id, row.id))).rejects.toThrow();
    await payAndTicket(ref);
    const [j] = await db().select().from(schema.ledgerJournals).where(and(eq(schema.ledgerJournals.bookingId, row.id), eq(schema.ledgerJournals.kind, 'BOOKING_TICKETED')));
    const lines = await db()
      .select({ code: schema.ledgerAccounts.code, amount: schema.ledgerEntries.amount, fc: schema.ledgerEntries.foreignCurrency, fa: schema.ledgerEntries.foreignAmount })
      .from(schema.ledgerEntries)
      .innerJoin(schema.ledgerAccounts, eq(schema.ledgerAccounts.id, schema.ledgerEntries.accountId))
      .where(eq(schema.ledgerEntries.journalId, j.id));
    expect(lines.find((l) => l.code === 'SUPPLIER_PAYABLE:buddha-air')).toMatchObject({ amount: -row.netFareTotal, fc: 'USD', fa: -usd });
    expect(lines.filter((l) => l.fc).length).toBe(1);
    expect(j.metadata).toMatchObject({ supplierCurrency: 'USD', supplierAmount: usd, fxRate: applied });

    const p = ((await maker.get('/api/admin/finance/payables')).body.suppliers as SupplierPayableRow[]).find((s) => s.code === 'buddha-air')!;
    expect(p.currency).toBe('USD');
    expect(p.foreign!.payable).toBe(usd);
    expect(p.foreign!.bookedRate).toBeCloseTo(row.netFareTotal / usd, 2);
  });

  it('refuses to change the currency while something is owed', async () => {
    const r = await supplierMgr.patch('/api/admin/suppliers/buddha-air/settlement').send({ currency: 'EUR' });
    expect(r.status).toBe(409);
  });

  it('pays in its currency and posts the exchange difference', async () => {
    expect((await maker.post('/api/admin/finance/payables/buddha-air/payments').send({ amount: 100, bankReference: 'NIBL-FX-0', paidOn: futureDate(0) })).status).toBe(400);
    const paidNpr = Math.round(usd * (applied + 1.5) * 100) / 100; // the bank's rate on the day was worse
    const r = await maker.post('/api/admin/finance/payables/buddha-air/payments').send({ amount: paidNpr, foreignAmount: usd, bankReference: 'NIBL-FX-1', paidOn: futureDate(0) });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body.approval.summary).toMatch(/USD/);
    await approve(r.body.approval.id);
    const p = ((await maker.get('/api/admin/finance/payables')).body.suppliers as SupplierPayableRow[]).find((s) => s.code === 'buddha-air')!;
    expect(p.payable).toBe(0);
    expect(p.foreign!.payable).toBe(0);
    const [fx] = await db().select().from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, 'FX_GAIN_LOSS'));
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
    expect(fx.cachedBalance).toBeCloseTo(paidNpr - row.netFareTotal, 2); // a loss
    const [j] = await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.kind, 'SUPPLIER_PAYMENT')).orderBy(desc(schema.ledgerJournals.createdAt)).limit(1);
    expect(j.metadata).toMatchObject({ currency: 'USD', foreignAmount: usd, cleared: row.netFareTotal });
    // Now nothing is owed, the currency can change again.
    expect((await supplierMgr.patch('/api/admin/suppliers/buddha-air/settlement').send({ currency: 'NPR' })).status).toBe(200);
  });

  it('clears part payments at the booked rate and values deposits at the payment rate', () => {
    // Owed USD 100 booked at 130: paying 40 at 135 clears 5,200 and loses 200.
    expect(foreignSettlement({ npr: 13_000, foreign: 100 }, { npr: 5_400, foreign: 40 })).toEqual({ cleared: 5_200, fxLoss: 200 });
    // Paying 120 when 100 is owed: the extra 20 is a deposit at the payment's rate (no difference on it).
    expect(foreignSettlement({ npr: 13_000, foreign: 100 }, { npr: 15_600, foreign: 120 })).toEqual({ cleared: 15_600, fxLoss: 0 });
    // Nothing owed (a deposit): no difference at all.
    expect(foreignSettlement({ npr: 0, foreign: 0 }, { npr: 6_500, foreign: 50 })).toEqual({ cleared: 6_500, fxLoss: 0 });
    // A better rate is a gain.
    expect(foreignSettlement({ npr: 13_000, foreign: 100 }, { npr: 12_800, foreign: 100 })).toEqual({ cleared: 13_000, fxLoss: -200 });
  });
});

describe('product switches', () => {
  it('lists every offering with why it is or is not on sale', async () => {
    const p = (await h.get('/api/products')).body.products as OfferingView[];
    expect(p.map((x) => x.code)).toEqual(['FLIGHT_DOMESTIC', 'BUS', 'FLIGHT_INTERNATIONAL', 'ESIM', 'HOTEL', 'TOUR', 'INSURANCE', 'RENTAL']);
    expect(p.find((x) => x.code === 'BUS')).toMatchObject({ available: true, reasonCode: null });
    expect(p.find((x) => x.code === 'HOTEL')).toMatchObject({ available: true, reasonCode: null });
    expect(p.find((x) => x.code === 'TOUR')).toMatchObject({ available: true, reasonCode: null });
    // Insurance (6.6) is built but off until Operations switches it on; rentals (6.7) are on sale.
    expect(p.find((x) => x.code === 'INSURANCE')).toMatchObject({ available: false, reasonCode: 'SWITCHED_OFF', reason: 'Not offered at the moment.' });
    expect(p.find((x) => x.code === 'RENTAL')).toMatchObject({ available: true, reasonCode: null });
    const portalCat = (await portal.get('/api/b2b/catalog')).body.products as OfferingView[];
    expect(portalCat).toHaveLength(8);
    const views = (await ops.get('/api/admin/products')).body.products as ProductSwitchView[];
    expect(views.find((v) => v.code === 'BUS')!.suppliers).toMatchObject([{ code: 'mock-bus', mode: 'mock' }]);
    expect(views.find((v) => v.code === 'ESIM')).toMatchObject({ built: true, milestone: null });
    expect(views.find((v) => v.code === 'ESIM')!.suppliers).toMatchObject([{ code: 'mock-esim', mode: 'mock' }]);
  });

  it('switches a product off per channel, with a reason, and the API enforces it', async () => {
    expect((await ops.put('/api/admin/products/BUS').send({ B2C: false })).status).toBe(400);
    expect((await maker.put('/api/admin/products/BUS').send({ B2C: false, note: 'Operator strike' })).status).toBe(403);
    const r = await ops.put('/api/admin/products/BUS').send({ B2C: false, note: 'Operator strike' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.product).toMatchObject({ enabled: { B2C: false, B2B: true }, status: { B2C: { available: false, reason: 'SWITCHED_OFF' }, B2B: { available: true } }, note: 'Operator strike' });

    const search = await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(15)}`);
    expect(search.status).toBe(503);
    expect(search.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    const meta = (await h.get('/api/meta')).body;
    expect(meta.products.find((x: OfferingView) => x.code === 'BUS').reasonCode).toBe('SWITCHED_OFF');
    // The portal still sells buses.
    expect(((await portal.get('/api/b2b/catalog')).body.products as OfferingView[]).find((x) => x.code === 'BUS')!.available).toBe(true);
    expect((await portal.get(`/api/b2b/bus/search?origin=KTM&destination=PKR&date=${futureDate(15)}`)).status).toBe(200);

    // Flights off for agencies only.
    expect((await ops.put('/api/admin/products/FLIGHT_DOMESTIC').send({ B2B: false, note: 'Fare dispute' })).status).toBe(200);
    const fs = await portal.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(fs.status).toBe(503);
    expect((await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 })).status).toBe(200);

    const audits = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'product.switch'));
    expect(audits.length).toBe(2);

    // Back on.
    expect((await ops.put('/api/admin/products/BUS').send({ B2C: true })).status).toBe(200);
    expect((await ops.put('/api/admin/products/FLIGHT_DOMESTIC').send({ B2B: true })).status).toBe(200);
    expect((await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(15)}`)).status).toBe(200);
  });

  it('refuses unknown offerings', async () => {
    expect((await ops.put('/api/admin/products/CRUISE').send({ B2C: true })).status).toBe(400);
  });
});

describe('travel documents', () => {
  it('keeps a passport number encrypted, bound to its passenger, and shows only the last four', async () => {
    const b = await unpaidFlight();
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    const doc = passengerDocumentColumns({ type: 'PASSPORT', number: 'PA1234567', country: 'NP', expiry: '2031-04-30' });
    await db().insert(schema.bookingPassengers).values({ ...doc, bookingId: row.id, position: 9, paxType: 'ADULT', title: 'Ms', firstName: 'Sita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' });
    expect(doc.documentNumberEncrypted).not.toContain('1234567');
    const view = (await h.get(`/api/bookings/${b.reference}`)).body.booking as BookingSummary;
    expect(view.passengers.find((p) => p.firstName === 'Sita')!.document).toEqual({ type: 'PASSPORT', last4: '4567', country: 'NP', expiry: '2031-04-30' });
    expect(JSON.stringify(view)).not.toContain('PA1234567');
    expect(await passengerDocumentNumber(doc.id)).toBe('PA1234567');
    // Copied to another passenger, it doesn't open.
    const other = passengerDocumentColumns(null);
    await db().insert(schema.bookingPassengers).values({ ...other, bookingId: row.id, position: 10, paxType: 'ADULT', title: 'Mr', firstName: 'Copy', lastName: 'Cat', gender: 'MALE', nationality: 'NP', documentType: 'PASSPORT', documentNumberEncrypted: doc.documentNumberEncrypted, documentNumberLast4: '4567', documentCountry: 'NP', documentExpiry: '2031-04-30' });
    await expect(passengerDocumentNumber(other.id)).rejects.toThrow();
    await db().delete(schema.bookingPassengers).where(eq(schema.bookingPassengers.id, other.id));

    // Key rotation re-seals under the new key.
    expect(await rotatePassengerDocuments()).toBe(0);
    const old = env();
    const devKey = createHash('sha256').update('yatrahyve-dev-only-agency-data-key').digest('hex');
    setEnv({ ...old, AGENCY_DATA_KEY: randomBytes(32).toString('hex'), AGENCY_DATA_KEY_PREVIOUS: devKey });
    try {
      expect(await rotatePassengerDocuments()).toBe(1);
      expect(await passengerDocumentNumber(doc.id)).toBe('PA1234567');
      expect(await rotatePassengerDocuments()).toBe(0);
    } finally {
      setEnv(old);
    }
  });
});

describe('vouchers', () => {
  it('renders a voucher, marked when it comes from test inventory', async () => {
    const base = {
      productType: 'HOTEL' as const,
      reference: 'YHTEST01',
      supplierReference: 'HB-778812',
      supplierName: 'Test hotel supplier (mock)',
      title: 'Hotel Yak & Yeti, Kathmandu',
      subtitle: 'Deluxe room · breakfast included',
      details: [
        { label: 'Check-in', value: 'Fri 12 Feb 2027, from 14:00' },
        { label: 'Check-out', value: 'Sun 14 Feb 2027, by 12:00' },
      ],
      travellers: [{ name: 'Ms Sita Rai', note: 'Lead guest' }],
      amountPaid: 18_500,
      terms: ['Free cancellation until 10 Feb 2027, 18:00 Nepal time.'],
      contact: { name: 'Sita Rai', phone: '9841000000', email: 'sita@example.com' },
    };
    const live = await renderVoucherPdf({ ...base, testInventory: false });
    const test = await renderVoucherPdf({ ...base, testInventory: true });
    expect(live.subarray(0, 5).toString()).toBe('%PDF-');
    expect(test.length).toBeGreaterThan(live.length);
  });
});

it('applies the buffer consistently in shared code', () => {
  expect(appliedFxRate(136.25, 2)).toBe(138.975);
  expect(appliedFxRate(1.6015, 0)).toBe(1.6015);
});
