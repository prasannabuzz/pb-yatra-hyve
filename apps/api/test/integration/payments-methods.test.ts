import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createVerify, generateKeyPairSync, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/db/client';
import { loadEnv } from '../../src/config/env';
import { FonepayGateway, fonepayDv } from '../../src/integrations/payments/fonepay.gateway';
import { ConnectIpsGateway } from '../../src/integrations/payments/connectips.gateway';
import { createBooking, reserveBooking } from '../../src/modules/bookings/booking.service';
import { expireHolds, queueRefund } from '../../src/modules/bookings/orchestrator';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { decideTopup, requestTopup, runLedgerCheck, syncBookingLedger } from '../../src/modules/ledger/ledger.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;
let finance: Awaited<ReturnType<typeof opsAgent>>;
let financeExec: Awaited<ReturnType<typeof opsAgent>>;
let support: Awaited<ReturnType<typeof opsAgent>>;

type Method = { id: string; method: string; channel: string; enabled: boolean; version: number; live: boolean; configured: boolean; instructions: string | null; minHoldMinutes: number | null; sortOrder: number; label: string | null; minAmount: number | null; maxAmount: number | null };
const methods = async () => (await finance.get('/api/admin/payment-methods')).body.methods as Method[];
const method = async (code: string, channel = 'B2C') => (await methods()).find((m) => m.method === code && m.channel === channel)!;
async function setMethod(code: string, patch: Partial<Method>, channel = 'B2C') {
  const m = await method(code, channel);
  const body = { enabled: m.enabled, sortOrder: m.sortOrder, label: m.label, minAmount: m.minAmount, maxAmount: m.maxAmount, minHoldMinutes: m.minHoldMinutes, instructions: m.instructions, version: m.version, ...patch };
  return finance.put(`/api/admin/payment-methods/${m.id}`).send(body);
}

const BANK = 'Pay to: YatraHyve Pvt Ltd\nBank: Example Bank Ltd, Kathmandu\nAccount: 0000-TEST-ONLY';

async function reservedBooking(email: string) {
  const s = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(30), tripType: 'ONE_WAY', adults: 1, children: 0 });
  const c = await h
    .post('/api/bookings')
    .set('Idempotency-Key', randomUUID())
    .send({
      outboundOfferId: s.body.outbound[0].offerId,
      passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Sita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' }],
      contact: { name: 'Sita Rai', email, phone: '9851000000' },
    });
  expect(c.body.booking.status).toBe('RESERVED');
  return c.body.booking as { reference: string; totalAmount: number; id: string };
}
const summary = async (ref: string) => (await h.get(`/api/bookings/${ref}`)).body.booking;

beforeAll(async () => {
  h = await createHarness();
  finance = await opsAgent(h.app, h.db, 'fin.manager@x.test', 'FINANCE_MANAGER');
  financeExec = await opsAgent(h.app, h.db, 'fin.exec@x.test', 'FINANCE_EXECUTIVE');
  support = await opsAgent(h.app, h.db, 'support@x.test', 'CUSTOMER_SUPPORT');
});
afterAll(async () => h.close());

describe('payment method settings', () => {
  it('lists every method per channel with what this server can actually use', async () => {
    const all = await methods();
    expect(all.map((m) => `${m.channel}:${m.method}`)).toEqual(expect.arrayContaining(['B2C:esewa', 'B2C:khalti', 'B2C:fonepay', 'B2C:connectips', 'B2C:bank_transfer', 'B2C:dev', 'B2B:wallet']));
    expect(await method('esewa')).toMatchObject({ enabled: true, configured: true, live: true });
    // Registered but no credentials in this environment: shown, never offered.
    expect(await method('fonepay')).toMatchObject({ configured: false, live: false });
    expect(await method('bank_transfer')).toMatchObject({ enabled: false, live: false, minHoldMinutes: 240 });
    expect(await method('wallet', 'B2B')).toMatchObject({ enabled: true, live: true });
    expect((await support.get('/api/admin/payment-methods')).status).toBe(200);
    expect((await support.put(`/api/admin/payment-methods/${(await method('esewa')).id}`).send({})).status).toBe(403);
  });

  it('customers only see live methods, in the configured order', async () => {
    const meta = await h.get('/api/meta');
    expect(meta.body.paymentMethods.map((m: { code: string }) => m.code)).toEqual(['esewa', 'dev']);
    expect((await setMethod('esewa', { label: 'eSewa wallet', sortOrder: 95 })).status).toBe(200);
    expect((await h.get('/api/meta')).body.paymentMethods.map((m: { code: string; name: string }) => `${m.code}:${m.name}`)).toEqual(['dev:Test payment', 'esewa:eSewa wallet']);
    await setMethod('esewa', { label: null, sortOrder: 10 });
  });

  it('turning a method off stops new payments with it', async () => {
    const b = await reservedBooking('off@x.test');
    expect((await setMethod('esewa', { enabled: false })).status).toBe(200);
    const r = await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'esewa' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('PAYMENT_GATEWAY_NOT_CONFIGURED');
    expect((await h.get(`/api/bookings/${b.reference}/payment-methods`)).body.methods.map((m: { code: string }) => m.code)).toEqual(['dev']);
    await setMethod('esewa', { enabled: true });
  });

  it('validates edits, refuses stale ones and audits', async () => {
    expect((await setMethod('bank_transfer', { enabled: true, instructions: null })).status).toBe(400);
    expect((await setMethod('esewa', { minAmount: 500, maxAmount: 100 })).status).toBe(400);
    const m = await method('khalti');
    expect((await setMethod('khalti', { sortOrder: 21 })).status).toBe(200);
    expect((await finance.put(`/api/admin/payment-methods/${m.id}`).send({ ...m, sortOrder: 22, version: m.version })).status).toBe(409);
    const audits = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'payment.method.update'));
    expect(audits.length).toBeGreaterThan(0);
  });

  it('applies amount limits per booking', async () => {
    const b = await reservedBooking('limits@x.test');
    await setMethod('dev', { maxAmount: 100 });
    const list = (await h.get(`/api/bookings/${b.reference}/payment-methods`)).body.methods;
    expect(list.find((x: { code: string }) => x.code === 'dev')).toMatchObject({ available: false, reason: 'Only for payments up to NPR 100' });
    expect((await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'dev' })).body.error.message).toBe('Only for payments up to NPR 100');
    await setMethod('dev', { maxAmount: null });
  });
});

describe('bank transfer', () => {
  it('is offered only when the seat hold leaves finance time to confirm', async () => {
    expect((await setMethod('bank_transfer', { enabled: true, instructions: BANK })).status).toBe(200);
    const b = await reservedBooking('slow@x.test'); // stub holds for 15 minutes; default needs 4 hours
    const opt = (await h.get(`/api/bookings/${b.reference}/payment-methods`)).body.methods.find((x: { code: string }) => x.code === 'bank_transfer');
    expect(opt).toMatchObject({ available: false });
    expect(opt.reason).toContain('4 hours');
    expect((await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'bank_transfer' })).status).toBe(400);
  });

  it('shows instructions, takes the payer’s report, and pays the booking once finance confirms', async () => {
    await setMethod('bank_transfer', { minHoldMinutes: 5 });
    const b = await reservedBooking('bank@x.test');
    const init = await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'bank_transfer' });
    expect(init.status).toBe(200);
    expect(init.body.initiation).toMatchObject({ kind: 'instructions', instructions: BANK, amount: b.totalAmount });
    const payRef = init.body.initiation.reference as string;
    let s = await summary(b.reference);
    expect(s.status).toBe('PAYMENT_PENDING');
    const pay = s.payments.find((p: { gateway: string }) => p.gateway === 'bank_transfer');
    expect(pay.bankTransfer).toMatchObject({ instructions: BANK, reference: payRef, reportedReference: null });

    // Re-verifying never settles a bank transfer.
    expect((await summary((await h.post(`/api/bookings/${b.reference}/payments/verify`).send({})).body.booking.reference)).status).toBe('PAYMENT_PENDING');

    expect((await h.post(`/api/bookings/${b.reference}/payments/${pay.id}/bank-deposit`).send({ bankReference: '<script>' })).status).toBe(400);
    const rep = await h.post(`/api/bookings/${b.reference}/payments/${pay.id}/bank-deposit`).send({ bankReference: 'EBL-778812', depositDate: new Date().toISOString().slice(0, 10) });
    expect(rep.status).toBe(200);
    expect(rep.body.booking.payments.find((p: { id: string }) => p.id === pay.id).bankTransfer).toMatchObject({ reportedReference: 'EBL-778812' });
    // Switching to another method after reporting a transfer is refused (they'd pay twice).
    expect((await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'dev' })).status).toBe(409);

    const queue = await financeExec.get('/api/admin/bank-transfers');
    expect(queue.body.transfers[0]).toMatchObject({ paymentId: pay.id, reportedReference: 'EBL-778812', bookingReference: b.reference, amount: b.totalAmount });
    expect((await finance.get('/api/admin/dashboard')).body.totals.pendingBankTransfers).toBe(1);

    expect((await support.post(`/api/admin/bank-transfers/${pay.id}/confirm`).send({ amountReceived: b.totalAmount, bankReference: 'EBL-778812' })).status).toBe(403);
    const short = await financeExec.post(`/api/admin/bank-transfers/${pay.id}/confirm`).send({ amountReceived: b.totalAmount - 100, bankReference: 'EBL-778812' });
    expect(short.status).toBe(400);
    const ok = await financeExec.post(`/api/admin/bank-transfers/${pay.id}/confirm`).send({ amountReceived: b.totalAmount, bankReference: 'EBL-778812' });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('SUCCESS');
    s = await waitFor(() => summary(b.reference), (x) => x.status === 'TICKETED');
    expect(s.payments.find((p: { id: string }) => p.id === pay.id)).toMatchObject({ status: 'SUCCESS' });
    expect((await financeExec.post(`/api/admin/bank-transfers/${pay.id}/confirm`).send({ amountReceived: b.totalAmount, bankReference: 'EBL-778812' })).status).toBe(409);

    // Ledger: the money is in the bank account, not a gateway clearing account.
    const [j] = await db().select().from(schema.ledgerJournals).where(and(eq(schema.ledgerJournals.paymentId, pay.id), eq(schema.ledgerJournals.kind, 'PAYMENT_CAPTURED')));
    const entries = await db().select({ e: schema.ledgerEntries, code: schema.ledgerAccounts.code }).from(schema.ledgerEntries).innerJoin(schema.ledgerAccounts, eq(schema.ledgerAccounts.id, schema.ledgerEntries.accountId)).where(eq(schema.ledgerEntries.journalId, j.id));
    expect(entries.find((x) => x.code === 'BANK')?.e.amount).toBe(b.totalAmount);
    const audits = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'payment.bank.confirm'));
    expect(audits).toHaveLength(1);
    expect((await runLedgerCheck()).ok).toBe(true);
  });

  it('one bank reference can only be claimed once', async () => {
    const b = await reservedBooking('dup@x.test');
    const init = await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'bank_transfer' });
    expect(init.status).toBe(200);
    const id = (await summary(b.reference)).payments[0].id;
    const r = await h.post(`/api/bookings/${b.reference}/payments/${id}/bank-deposit`).send({ bankReference: 'EBL-778812' });
    expect(r.status).toBe(409);
  });

  it('rejecting a transfer lets the payer choose again, and refunds money that did arrive', async () => {
    const b = await reservedBooking('reject@x.test');
    await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'bank_transfer' });
    const id = (await summary(b.reference)).payments[0].id;
    await h.post(`/api/bookings/${b.reference}/payments/${id}/bank-deposit`).send({ bankReference: 'NIC-5521' });
    expect((await financeExec.post(`/api/admin/bank-transfers/${id}/reject`).send({ reason: 'x' })).status).toBe(400);
    const rj = await financeExec.post(`/api/admin/bank-transfers/${id}/reject`).send({ reason: 'Only part of the amount arrived', receivedAmount: 1000 });
    expect(rj.status).toBe(200);
    expect(rj.body.status).toBe('REFUNDED');
    const s = await summary(b.reference);
    expect(s.status).toBe('PAYMENT_FAILED');
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.paymentId, id));
    expect(refund).toMatchObject({ status: 'REQUESTED', amount: 1000 });
    await waitFor(async () => h.mailer.sent.filter((m) => m.to === 'reject@x.test' && m.subject.startsWith('Refund approved')), (x) => x.length === 1);
    // Can pay another way now.
    expect((await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'dev' })).status).toBe(200);
  });

  it('a transfer still open when the hold ends is cancelled; if the money arrives later it is refunded', async () => {
    const b = await reservedBooking('late@x.test');
    await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'bank_transfer' });
    const id = (await summary(b.reference)).payments[0].id;
    await h.post(`/api/bookings/${b.reference}/payments/${id}/bank-deposit`).send({ bankReference: 'GBL-1001' });
    await db().update(schema.bookings).set({ holdExpiresAt: new Date(Date.now() - 20 * 60_000) }).where(eq(schema.bookings.reference, b.reference));
    await expireHolds();
    expect((await summary(b.reference)).status).toBe('EXPIRED');
    expect((await db().select().from(schema.payments).where(eq(schema.payments.id, id)))[0]).toMatchObject({ status: 'CANCELLED' });
    expect((await financeExec.get('/api/admin/bank-transfers?status=LATE')).body.transfers.map((t: { paymentId: string }) => t.paymentId)).toContain(id);

    const ok = await financeExec.post(`/api/admin/bank-transfers/${id}/confirm`).send({ amountReceived: b.totalAmount, bankReference: 'GBL-1001' });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('REFUNDED');
    expect((await summary(b.reference)).status).toBe('EXPIRED');
    const [refund] = await db().select().from(schema.refunds).where(eq(schema.refunds.paymentId, id));
    expect(refund).toMatchObject({ status: 'REQUESTED', amount: b.totalAmount });
    expect((await runLedgerCheck()).ok).toBe(true);
  });
});

describe('agency wallet', () => {
  let agencyId: string;
  let portal: ReturnType<typeof supertest.agent>;
  let agencyUserId: string;

  let n = 0;
  async function agencyBooking() {
    n += 1;
    const s = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(22), tripType: 'ONE_WAY', adults: 1, children: 0 });
    const b = await createBooking(
      h.ctx,
      {
        outboundOfferId: s.body.outbound[0].offerId,
        passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Hari', lastName: 'Thapa', gender: 'MALE', nationality: 'NP' }],
        contact: { name: 'Hari Thapa', email: `hari${n}@x.test`, phone: '9851000002' },
        idempotencyKey: randomUUID(),
        owner: { channel: 'B2B', agencyId, agencyUserId },
      },
      { type: 'agency', id: agencyUserId },
    );
    const r = await reserveBooking(h.ctx, b.id, { type: 'agency', id: agencyUserId });
    expect(r.status).toBe('RESERVED');
    return r;
  }

  beforeAll(async () => {
    const staff = await insertStaff(h.db, 'agencies@x.test', ['AGENCY_MANAGER', 'FINANCE_MANAGER'], 'staff-password-123');
    const verifier = await insertStaff(h.db, 'verifier@x.test', 'FINANCE_MANAGER', 'staff-password-123');
    const a = await createAgency({ legalName: 'Wallet Travels Pvt Ltd', email: 'owner@wallet.test' }, staff.id);
    agencyId = a.id;
    await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
    await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
    agencyUserId = (await createAgencyUser({ agencyId, email: 'owner@wallet.test', fullName: 'Owner', password: 'agency-password-1', roleCodes: ['AGENCY_ADMIN'] })).id;
    const t = await requestTopup({ agencyId, amount: 6000, method: 'BANK_TRANSFER', bankReference: 'WALLET-1', depositedAt: null, note: null, by: { staffId: staff.id } });
    await decideTopup(t.id, true, verifier.id, null);
    portal = supertest.agent(h.app);
    expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@wallet.test', password: 'agency-password-1' })).status).toBe(200);
  });

  it('refuses when the wallet can’t cover the booking', async () => {
    const b = await agencyBooking(); // NPR 7,280 > NPR 6,000
    const opts = (await portal.get(`/api/b2b/bookings/${b.reference}/payment-methods`)).body.methods;
    expect(opts).toEqual([expect.objectContaining({ code: 'wallet', available: false, reason: expect.stringContaining('NPR 6,000') })]);
    const r = await portal.post(`/api/b2b/bookings/${b.reference}/pay`).set(H).send({ method: 'wallet' });
    expect(r.status).toBe(400);
    expect((await db().select().from(schema.payments).where(eq(schema.payments.bookingId, b.id)))).toEqual([]);
  });

  it('pays from wallet in one step and tickets; the ledger debits the wallet once', async () => {
    const t = await requestTopup({ agencyId, amount: 10000, method: 'BANK_TRANSFER', bankReference: 'WALLET-2', depositedAt: null, note: null, by: { agencyUserId } });
    const verifier = await insertStaff(h.db, 'verifier2@x.test', 'FINANCE_MANAGER', 'staff-password-123');
    await decideTopup(t.id, true, verifier.id, null);
    const b = await agencyBooking();
    // Customers can't use the wallet, and nobody can pay another agency's booking.
    expect((await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'wallet' })).status).toBeGreaterThanOrEqual(400);
    const r = await portal.post(`/api/b2b/bookings/${b.reference}/pay`).set(H).send({ method: 'wallet' });
    expect(r.status).toBe(200);
    expect(r.body.payment).toMatchObject({ status: 'SUCCESS', amount: b.totalAmount, walletJournal: expect.stringMatching(/^JN/) });
    expect((await portal.post(`/api/b2b/bookings/${b.reference}/pay`).set(H).send({ method: 'wallet' })).status).toBe(409);
    await waitFor(async () => (await db().select().from(schema.bookings).where(eq(schema.bookings.id, b.id)))[0], (x) => x.status === 'TICKETED');
    await syncBookingLedger(b.id);
    const kinds = (await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.bookingId, b.id))).map((j) => j.kind).sort();
    expect(kinds).toEqual(['BOOKING_TICKETED', 'WALLET_BOOKING_DEBIT']);
    const w = (await portal.get('/api/b2b/wallet')).body.wallet;
    expect(w.balance).toBeCloseTo(16000 - b.totalAmount + (b.agencyCommissionTotal ?? 0), 2);
    await waitFor(async () => h.mailer.sent.filter((m) => m.to === 'owner@wallet.test' && m.subject.startsWith(`Booking ${b.reference} paid`)), (x) => x.length === 1);
    expect((await runLedgerCheck()).ok).toBe(true);

    // A refund of a wallet payment goes back to the wallet.
    const [pay] = await db().select().from(schema.payments).where(eq(schema.payments.bookingId, b.id));
    const rf = await db().transaction((tx) => queueRefund(tx, { bookingId: b.id, payment: pay, amount: 1000, reason: 'Test refund', actor: { type: 'system' } }));
    await db().update(schema.refunds).set({ status: 'PROCESSED', gatewayReference: 'WALLET', processedAt: new Date() }).where(eq(schema.refunds.id, rf.id));
    await syncBookingLedger(b.id);
    const after = (await portal.get('/api/b2b/wallet')).body.wallet;
    expect(after.balance).toBeCloseTo(w.balance + 1000, 2);
    expect((await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.refundId, rf.id))).map((j) => j.kind).sort()).toEqual(['REFUND_QUEUED', 'WALLET_REFUND_CREDIT']);
    expect((await runLedgerCheck()).ok).toBe(true);
  });

  it('other agencies can’t see or pay the booking', async () => {
    const b = await agencyBooking();
    const staff = await insertStaff(h.db, 'agencies2@x.test', 'AGENCY_MANAGER', 'staff-password-123');
    const other = await createAgency({ legalName: 'Other Travels Pvt Ltd', email: 'owner@other.test' }, staff.id);
    await changeAgencyStatus(other.id, 'UNDER_REVIEW', staff.id, 'Docs');
    await changeAgencyStatus(other.id, 'APPROVED', staff.id, 'KYC');
    await createAgencyUser({ agencyId: other.id, email: 'owner@other.test', fullName: 'Other', password: 'agency-password-1', roleCodes: ['AGENCY_ADMIN'] });
    const p2 = supertest.agent(h.app);
    await p2.post('/api/b2b/auth/login').set(H).send({ email: 'owner@other.test', password: 'agency-password-1' });
    expect((await p2.post(`/api/b2b/bookings/${b.reference}/pay`).set(H).send({ method: 'wallet' })).status).toBe(404);
    expect((await p2.get(`/api/b2b/bookings/${b.reference}/payment-methods`)).status).toBe(404);
  });
});

describe('gateway return without our reference in the path', () => {
  it('sends the payer to Manage booking when the gateway gives no usable reference', async () => {
    const r = await h.get('/api/payments/callback/connectips?TXNID=%3Cbad%3E');
    expect(r.status).toBe(303);
    expect(r.headers.location).toMatch(/\/manage\?payment=error$/);
    expect((await h.get('/api/payments/callback/nope')).headers.location).toMatch(/payment=error$/);
  });
});

// ---------------------------------------------------------------- gateway adapters (against local stubs)

function stub(handler: (req: IncomingMessage, body: string, res: ServerResponse) => void) {
  return new Promise<{ server: Server; url: string; calls: { url: string; body: string; headers: IncomingMessage['headers'] }[] }>((resolve) => {
    const calls: { url: string; body: string; headers: IncomingMessage['headers'] }[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        calls.push({ url: req.url ?? '', body, headers: req.headers });
        handler(req, body, res);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls }));
  });
}

describe('Fonepay adapter (spec-built, not certified)', () => {
  const env = () => loadEnv({ ...process.env, NODE_ENV: 'test', DATABASE_URL: 'pglite:memory', FONEPAY_MERCHANT_CODE: 'NBQM', FONEPAY_SECRET_KEY: 'test-fonepay-secret', SUPPLIER_CREDENTIALS_KEY: '0123456789abcdef'.repeat(4) });

  it('signs the redirect, validates the return signature, and verifies server-side', async () => {
    let answer = '<response><amount>7280.0</amount><response_code>successful</response_code><success>true</success><txnAmount>7280.0</txnAmount><message>Transaction Successful</message></response>';
    const s = await stub((_req, _b, res) => {
      res.setHeader('Content-Type', 'application/xml');
      res.end(answer);
    });
    try {
      const g = new FonepayGateway(env(), { baseUrl: s.url, now: () => new Date('2026-12-03T06:00:00Z') });
      expect(g.isConfigured()).toBe(true);
      const i = await g.initiate({ merchantReference: 'YHTEST01-AB12CD', amount: 7280, bookingReference: 'YHTEST01', contact: { name: 'A', email: 'a@x.test', phone: '9800000000' }, successUrl: 'http://api.test/cb', failureUrl: 'http://api.test/cb?f=1', bookingId: randomUUID() });
      expect(i.kind).toBe('redirect');
      const u = new URL((i as { url: string }).url);
      expect(Object.fromEntries(u.searchParams)).toMatchObject({ PID: 'NBQM', MD: 'P', PRN: 'YHTEST01-AB12CD', AMT: '7280', CRN: 'NPR', DT: '12/03/2026', RU: 'http://api.test/cb' });
      const p = Object.fromEntries(u.searchParams);
      expect(p.DV).toBe(fonepayDv('test-fonepay-secret', [p.PID, p.MD, p.PRN, p.AMT, p.CRN, p.DT, p.R1, p.R2, p.RU]));

      const ret = { PRN: 'YHTEST01-AB12CD', PID: 'NBQM', PS: 'true', RC: 'successful', UID: '554412', BC: 'NIBL', INI: '98', P_AMT: '7280', R_AMT: '7280' };
      const DV = fonepayDv('test-fonepay-secret', Object.values(ret));
      expect(g.parseCallback({ ...ret, DV })).toMatchObject({ signatureValid: true, gatewayReference: '554412|NIBL' });
      expect(g.parseCallback({ ...ret, PS: 'false', DV }).signatureValid).toBe(false);
      expect(g.referenceFromCallback({ PRN: 'YHTEST01-AB12CD' })).toBe('YHTEST01-AB12CD');

      expect(await g.verify({ merchantReference: 'YHTEST01-AB12CD', gatewayReference: null, amount: 7280, bookingId: randomUUID() })).toMatchObject({ status: 'PENDING' });
      const ok = await g.verify({ merchantReference: 'YHTEST01-AB12CD', gatewayReference: '554412|NIBL', amount: 7280, bookingId: randomUUID() });
      expect(ok).toMatchObject({ status: 'SUCCESS', amount: 7280 });
      const q = Object.fromEntries(new URL(s.calls[0].url, s.url).searchParams);
      expect(q).toMatchObject({ PRN: 'YHTEST01-AB12CD', PID: 'NBQM', BID: 'NIBL', UID: '554412', AMT: '7280' });
      expect(q.DV).toBe(fonepayDv('test-fonepay-secret', ['NBQM', '7280', 'YHTEST01-AB12CD', 'NIBL', '554412']));
      answer = '<response><response_code>failed</response_code><success>false</success><message>Invalid</message></response>';
      expect((await g.verify({ merchantReference: 'YHTEST01-AB12CD', gatewayReference: '554412|NIBL', amount: 7280, bookingId: randomUUID() })).status).toBe('FAILED');
    } finally {
      s.server.close();
    }
  });
});

describe('connectIPS adapter (spec-built, not certified)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const source = (extra: Record<string, string> = {}) => ({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite:memory',
      CONNECTIPS_MERCHANT_ID: '1234',
      CONNECTIPS_APP_ID: 'MER-1234-APP-1',
      CONNECTIPS_APP_NAME: 'YatraHyve',
      CONNECTIPS_APP_PASSWORD: 'test-app-password',
      CONNECTIPS_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      SUPPLIER_CREDENTIALS_KEY: '0123456789abcdef'.repeat(4),
      ...extra,
    });
  const env = () => loadEnv(source());
  const verifies = (message: string, token: string) => createVerify('RSA-SHA256').update(message).verify(publicKey, token, 'base64');

  it('signs the payment form and the validation request', async () => {
    let status = 'SUCCESS';
    const s = await stub((_req, body, res) => {
      const j = JSON.parse(body);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ merchantId: j.merchantId, appId: j.appId, referenceId: j.referenceId, txnAmt: j.txnAmt, status, statusDesc: status === 'SUCCESS' ? 'TRANSACTION SUCCESSFUL' : 'TRANSACTION FAILED' }));
    });
    try {
      const g = new ConnectIpsGateway(env(), { validateUrl: `${s.url}/validatetxn`, now: () => new Date('2026-12-03T06:00:00Z') });
      expect(g.isConfigured()).toBe(true);
      const i = (await g.initiate({ merchantReference: 'YHTEST02-AB12CD', amount: 7280.5, bookingReference: 'YHTEST02', contact: { name: 'A', email: 'a@x.test', phone: '9800000000' }, successUrl: 'x', failureUrl: 'y', bookingId: randomUUID() })) as { kind: string; fields: Record<string, string> };
      expect(i.kind).toBe('form');
      expect(i.fields).toMatchObject({ MERCHANTID: '1234', APPID: 'MER-1234-APP-1', TXNID: 'YHTEST02-AB12CD', TXNDATE: '03-12-2026', TXNCRNCY: 'NPR', TXNAMT: '728050', REFERENCEID: 'YHTEST02' });
      const f = i.fields;
      const msg = `MERCHANTID=${f.MERCHANTID},APPID=${f.APPID},APPNAME=${f.APPNAME},TXNID=${f.TXNID},TXNDATE=${f.TXNDATE},TXNCRNCY=NPR,TXNAMT=${f.TXNAMT},REFERENCEID=${f.REFERENCEID},REMARKS=${f.REMARKS},PARTICULARS=${f.PARTICULARS},TOKEN=TOKEN`;
      expect(verifies(msg, f.TOKEN)).toBe(true);
      expect(g.referenceFromCallback({ TXNID: 'YHTEST02-AB12CD' })).toBe('YHTEST02-AB12CD');

      const ok = await g.verify({ merchantReference: 'YHTEST02-AB12CD', gatewayReference: null, amount: 7280.5, bookingId: randomUUID() });
      expect(ok).toMatchObject({ status: 'SUCCESS', amount: 7280.5 });
      const call = JSON.parse(s.calls[0].body);
      expect(call).toMatchObject({ merchantId: 1234, appId: 'MER-1234-APP-1', referenceId: 'YHTEST02-AB12CD', txnAmt: '728050' });
      expect(verifies('MERCHANTID=1234,APPID=MER-1234-APP-1,REFERENCEID=YHTEST02-AB12CD,TXNAMT=728050', call.token)).toBe(true);
      expect(s.calls[0].headers.authorization).toBe(`Basic ${Buffer.from('MER-1234-APP-1:test-app-password').toString('base64')}`);
      status = 'FAILED';
      expect((await g.verify({ merchantReference: 'YHTEST02-AB12CD', gatewayReference: null, amount: 7280.5, bookingId: randomUUID() })).status).toBe('FAILED');
      status = 'ERROR';
      expect((await g.verify({ merchantReference: 'YHTEST02-AB12CD', gatewayReference: null, amount: 7280.5, bookingId: randomUUID() })).status).toBe('PENDING');
    } finally {
      s.server.close();
    }
  });

  it('is not configured with an unreadable key', () => {
    const g = new ConnectIpsGateway(loadEnv(source({ CONNECTIPS_PRIVATE_KEY: 'not-a-key' })));
    expect(g.isConfigured()).toBe(false);
  });
});
