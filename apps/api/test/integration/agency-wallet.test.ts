import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgencyWalletView, InvoiceView, PricedOffer, SettlementView, TopupView, WalletStatement } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { setAgencyFiles } from '../../src/modules/identity/agency-onboarding';
import type { IMediaStorage } from '../../src/modules/cms/cms-media';
import { decideTopup, requestTopup, runLedgerCheck, setCreditLimit } from '../../src/modules/ledger/ledger.service';
import { reconcileTopups } from '../../src/modules/b2b/agency-wallet.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/**
 * 5.5 — The wallet in YatraHyve Business: balance, credit and alerts; top-ups and repayments by bank deposit
 * with a slip, or online (credited only once the gateway confirms it to the server); statements as CSV and PDF;
 * the agency's invoices and credit notes.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(24);
const PASSWORD = `pw-${randomUUID()}`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

class MemoryFiles implements IMediaStorage {
  files = new Map<string, Buffer>();
  async put(k: string, b: Buffer) {
    this.files.set(k, b);
  }
  async get(k: string) {
    return this.files.get(k) ?? null;
  }
  async remove(k: string) {
    this.files.delete(k);
  }
}

let h: Harness;
let agencyId: string;
let otherAgencyId: string;
let staffId: string;
let approverId: string;
let admin: ReturnType<typeof supertest.agent>; // Agency Admin
let booker: ReturnType<typeof supertest.agent>; // Booking Agent: no wallet permissions
let accountant: ReturnType<typeof supertest.agent>; // Accountant
let other: ReturnType<typeof supertest.agent>; // another agency's admin
let finance: Awaited<ReturnType<typeof opsAgent>>;
const files = new MemoryFiles();

async function signIn(email: string) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password: PASSWORD });
  expect(r.status).toBe(200);
  return a;
}
async function approvedAgency(name: string, email: string) {
  const a = await createAgency({ legalName: name, email, phone: '014000000' }, staffId);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staffId, 'KYC');
  return a.id;
}
const walletOf = async (agent = admin) => (await agent.get('/api/b2b/wallet')).body as AgencyWalletView;
const fund = async (id: string, amount: number, ref: string) => {
  const t = await requestTopup({ agencyId: id, amount, method: 'BANK_TRANSFER', bankReference: ref, depositedAt: null, note: null, by: { staffId } });
  await decideTopup(t.id, true, approverId, 'received');
};
const setDev = (enabled: boolean) =>
  db().update(schema.paymentGatewayConfigs).set({ enabled }).where(and(eq(schema.paymentGatewayConfigs.channel, 'B2B'), eq(schema.paymentGatewayConfigs.gateway, 'dev')));
const alertEmails = async () => (await db().select().from(schema.notificationOutbox).where(and(eq(schema.notificationOutbox.agencyId, agencyId), eq(schema.notificationOutbox.event, 'WALLET_ALERT')))).length;

async function ticketedFlight(tag: string) {
  const s = await booker.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const offer = s.body.outbound[0] as PricedOffer;
  const r = await booker
    .post('/api/b2b/flights/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({
      outboundOfferId: offer.offerId,
      passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Bikash', lastName: 'Gurung', gender: 'MALE', nationality: 'NP' }],
      contact: { name: 'Bikash Gurung', email: `wallet-${tag}@example.com`, phone: '9841000099' },
    });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = r.body.booking.reference as string;
  expect((await booker.post(`/api/b2b/bookings/${ref}/pay`).set(H).send({ method: 'wallet' })).status).toBe(200);
  await waitFor(async () => (await booker.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (x) => x === 'TICKETED');
  return { ref, total: offer.totalAmount };
}

/** Start an online top-up and finish it at the development gateway; returns where the gateway sent the browser. */
async function payOnline(amount: number, outcome: 'SUCCESS' | 'FAILED', purpose: 'TOPUP' | 'REPAYMENT' = 'TOPUP') {
  const start = await admin.post('/api/b2b/wallet/topups/online').set(H).send({ amount, gateway: 'dev', purpose });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const merchantRef = new URL(start.body.initiation.url).pathname.split('/').pop()!;
  const sim = await h.agent.post(`/api/payments/dev/checkout/${merchantRef}`).type('form').send({ outcome });
  const cb = await h.get(sim.headers.location);
  expect(cb.status).toBe(303);
  return { reference: start.body.reference as string, merchantRef, location: cb.headers.location as string };
}

beforeAll(async () => {
  h = await createHarness({ PUBLIC_BUSINESS_URL: 'http://business.test' });
  setAgencyFiles(files);
  staffId = (await insertStaff(h.db, 'wp-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD)).id;
  approverId = (await insertStaff(h.db, 'wp-fin@x.test', 'FINANCE_MANAGER', PASSWORD)).id;
  agencyId = await approvedAgency('Himal Wallet Travels Pvt Ltd', 'owner@himalwallet.test');
  await createAgencyUser({ agencyId, email: 'owner@himalwallet.test', fullName: 'Hari Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId, email: 'booker@himalwallet.test', fullName: 'Bina Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  await createAgencyUser({ agencyId, email: 'accounts@himalwallet.test', fullName: 'Kamal Accounts', password: PASSWORD, roleCodes: ['AGENCY_ACCOUNTANT'] });
  otherAgencyId = await approvedAgency('Mustang Other Tours Pvt Ltd', 'owner@mustangother.test');
  await createAgencyUser({ agencyId: otherAgencyId, email: 'owner@mustangother.test', fullName: 'Mina Other', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  admin = await signIn('owner@himalwallet.test');
  booker = await signIn('booker@himalwallet.test');
  accountant = await signIn('accounts@himalwallet.test');
  other = await signIn('owner@mustangother.test');
  finance = await opsAgent(h.app, h.db, 'wp-finance@x.test', 'FINANCE_MANAGER');
});
afterAll(async () => {
  setAgencyFiles(null);
  await h.close();
});

describe('the wallet in YatraHyve Business (5.5)', () => {
  it('shows balance, available funds, credit limit and outstanding, to those allowed to see them', async () => {
    await fund(agencyId, 20_000, 'WP-OPEN-1');
    await setCreditLimit({ agencyId, amount: 50_000, reason: 'Agreed terms' }, { requestedBy: staffId, approvedBy: approverId });
    const v = await walletOf();
    expect(v.wallet).toMatchObject({ balance: 20_000, creditLimit: 50_000, available: 70_000, outstanding: 0 });
    expect(v.creditUsedPercent).toBe(0);
    expect(v.alertSettings).toEqual({ lowBalanceBelow: null, creditUsePercent: 80 });
    expect(v.alerts).toEqual([]);
    expect(v.gateways).toEqual([]); // nothing live for agencies until Finance switches it on
    expect((await walletOf(accountant)).wallet.balance).toBe(20_000);
    expect((await booker.get('/api/b2b/wallet')).status).toBe(403);
    expect((await walletOf(other)).wallet).toMatchObject({ agencyId: otherAgencyId, balance: 0 });
    expect((await supertest(h.app).get('/api/b2b/wallet')).status).toBe(401);
  });

  it('takes a bank deposit with its slip, for Finance to verify; a repayment is recorded as one', async () => {
    const r = await accountant.post('/api/b2b/wallet/topups').set(H).send({ amount: 15_000, method: 'BANK_TRANSFER', bankReference: 'NIBL-778812', depositedAt: futureDate(-1), purpose: 'REPAYMENT' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const t = r.body.topup as TopupView;
    expect(t).toMatchObject({ status: 'PENDING', purpose: 'REPAYMENT', slip: null, method: 'BANK_TRANSFER' });
    expect((await booker.post('/api/b2b/wallet/topups').set(H).send({ amount: 1000, method: 'BANK_TRANSFER', bankReference: 'X-1234' })).status).toBe(403);
    // Online top-ups go through their own route.
    expect((await admin.post('/api/b2b/wallet/topups').set(H).send({ amount: 1000, method: 'GATEWAY', bankReference: 'X-1234' })).status).toBe(400);

    const slipUrl = `/api/b2b/wallet/topups/${t.id}/slip`;
    expect((await accountant.post(slipUrl).set(H).set('Content-Type', 'text/plain').set('X-File-Name', 'slip.txt').send('not a pdf')).status).toBe(400);
    expect((await other.post(slipUrl).set(H).set('Content-Type', 'application/pdf').set('X-File-Name', 'slip.pdf').send(PDF)).status).toBe(404);
    const up = await accountant.post(slipUrl).set(H).set('Content-Type', 'application/pdf').set('X-File-Name', encodeURIComponent('NIBL slip.pdf')).send(PDF);
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.topup.slip).toEqual({ fileName: 'NIBL slip.pdf', contentType: 'application/pdf', size: PDF.length });
    expect([...files.files.keys()].some((k) => k.startsWith(`${agencyId}/slips/`))).toBe(true);
    const mine = await accountant.get(slipUrl);
    expect(mine.status).toBe(200);
    expect(mine.headers['cache-control']).toBe('private, no-store');
    expect((await other.get(slipUrl)).status).toBe(404);

    // Finance sees the slip and verifies the deposit.
    const queue = (await finance.agent.get('/api/admin/finance/topups?status=PENDING')).body.topups as TopupView[];
    expect(queue.find((x) => x.id === t.id)?.slip?.fileName).toBe('NIBL slip.pdf');
    const seen = await finance.agent.get(`/api/admin/finance/topups/${t.id}/slip`);
    expect(seen.status).toBe(200);
    expect(Buffer.from(seen.body).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await finance.post(`/api/admin/finance/topups/${t.id}/approve`).send({})).status).toBe(200);
    expect((await walletOf()).wallet.balance).toBe(35_000);
    // Decided: the slip can no longer be replaced.
    expect((await accountant.post(slipUrl).set(H).set('Content-Type', 'application/pdf').set('X-File-Name', 'again.pdf').send(PDF)).status).toBe(409);
    const [j] = await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.topupId, t.id));
    expect(j.description).toMatch(/^Credit repayment /);
    const actions = (await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, t.id))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['b2b.topup.request', 'b2b.topup.slip', 'finance.topup.slip.view', 'finance.topup.approve']));
  });

  it('tops up online: credited only once the gateway confirms it, back to the portal, and matched on the settlement', async () => {
    // Not live for agencies yet.
    expect((await admin.post('/api/b2b/wallet/topups/online').set(H).send({ amount: 5000, gateway: 'dev' })).status).toBe(503);
    expect((await admin.post('/api/b2b/wallet/topups/online').set(H).send({ amount: 5000, gateway: 'connectips' })).status).toBe(400);
    await setDev(true);
    try {
      expect((await walletOf()).gateways.map((g) => g.code)).toEqual(['dev']);
      expect((await booker.post('/api/b2b/wallet/topups/online').set(H).send({ amount: 5000, gateway: 'dev' })).status).toBe(403);
      const before = (await walletOf()).wallet.balance;

      // Started but not paid: nothing credited, and the browser's word counts for nothing.
      const started = await admin.post('/api/b2b/wallet/topups/online').set(H).send({ amount: 5000, gateway: 'dev' });
      expect(started.status).toBe(201);
      const pendingRef = new URL(started.body.initiation.url).pathname.split('/').pop()!;
      const early = await h.get(`/api/payments/callback/dev/${pendingRef}?status=COMPLETE`);
      expect(early.headers.location).toBe(`http://business.test/wallet?topup=${started.body.reference}&result=pending`);
      expect((await walletOf()).wallet.balance).toBe(before);

      // Paid.
      const ok = await payOnline(12_500, 'SUCCESS');
      expect(ok.location).toBe(`http://business.test/wallet?topup=${ok.reference}&result=credited`);
      const v = await walletOf();
      expect(v.wallet.balance).toBe(before + 12_500);
      const t = v.topups.find((x) => x.reference === ok.reference)!;
      expect(t).toMatchObject({ method: 'GATEWAY', gateway: 'dev', status: 'APPROVED', purpose: 'TOPUP', amount: 12_500 });
      expect(t.journalReference).toMatch(/^JN/);
      const [row] = await db().select().from(schema.topupRequests).where(eq(schema.topupRequests.reference, ok.reference));
      const entries = await db()
        .select({ code: schema.ledgerAccounts.code, amount: schema.ledgerEntries.amount })
        .from(schema.ledgerEntries)
        .innerJoin(schema.ledgerAccounts, eq(schema.ledgerAccounts.id, schema.ledgerEntries.accountId))
        .where(eq(schema.ledgerEntries.journalId, row.journalId!));
      expect(entries).toEqual(expect.arrayContaining([{ code: 'GATEWAY_CLEARING:dev', amount: 12_500 }, { code: `AGENCY_WALLET:${agencyId}`, amount: -12_500 }]));
      // The return again, or a verify: never credited twice.
      await h.get(`/api/payments/callback/dev/${ok.merchantRef}`);
      expect((await admin.post(`/api/b2b/wallet/topups/${t.id}/verify`).set(H).send({})).body.topup.status).toBe('APPROVED');
      expect((await walletOf()).wallet.balance).toBe(before + 12_500);
      expect((await other.post(`/api/b2b/wallet/topups/${t.id}/verify`).set(H).send({})).status).toBe(404);
      // Finance can't "verify" an online top-up by hand.
      expect((await finance.post(`/api/admin/finance/topups/${t.id}/approve`).send({})).status).toBe(409);

      // Failed at the gateway.
      const bad = await payOnline(3000, 'FAILED');
      expect(bad.location).toBe(`http://business.test/wallet?topup=${bad.reference}&result=failed`);
      expect((await walletOf()).topups.find((x) => x.reference === bad.reference)?.status).toBe('FAILED');

      // The unpaid one closes after a day.
      await db().update(schema.topupRequests).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(schema.topupRequests.reference, started.body.reference));
      expect(await reconcileTopups(h.ctx)).toBeGreaterThanOrEqual(1);
      expect((await walletOf()).topups.find((x) => x.reference === started.body.reference)?.status).toBe('FAILED');
      expect((await walletOf()).wallet.balance).toBe(before + 12_500);

      // The gateway's settlement matches the top-up and moves it from clearing to the bank.
      const day = futureDate(0);
      const csv = `merchant_reference,amount,fee\n${ok.merchantRef},12500,25\n`;
      const fe = await opsAgent(h.app, h.db, 'wp-fe@x.test', 'FINANCE_EXECUTIVE');
      const draft = await fe.post('/api/admin/finance/settlements').send({ gateway: 'dev', settlementDate: day, bankReference: 'NIC-TOPUP-1', csv });
      expect(draft.status, JSON.stringify(draft.body)).toBe(201);
      const s = draft.body.settlement as SettlementView;
      expect(s.exceptionCount).toBe(0);
      const full = (await fe.agent.get(`/api/admin/finance/settlements/${s.id}`)).body.settlement as SettlementView;
      expect(full.lines![0]).toMatchObject({ match: 'MATCHED', kind: 'TOPUP', bookingReference: ok.reference });
      expect((await finance.post(`/api/admin/finance/settlements/${s.id}/post`).send({})).status).toBe(200);
      const again = await fe.post('/api/admin/finance/settlements').send({ gateway: 'dev', settlementDate: day, bankReference: 'NIC-TOPUP-2', csv });
      expect((again.body.settlement as SettlementView).exceptionCount).toBe(1); // already settled
      expect((await runLedgerCheck()).ok).toBe(true);
    } finally {
      await setDev(false);
    }
  });

  it('gives statements with references and running balance, as CSV and PDF', async () => {
    const r = await accountant.get('/api/b2b/wallet/statement');
    expect(r.status).toBe(200);
    const s = r.body.statement as WalletStatement;
    expect(s.lines.length).toBeGreaterThanOrEqual(3);
    for (const l of s.lines) expect(l.journalReference).toMatch(/^JN/);
    expect(s.closingBalance).toBe((await walletOf()).wallet.balance);
    expect(s.lines.at(-1)!.balance).toBe(s.closingBalance);

    const csv = await accountant.get('/api/b2b/wallet/statement?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['cache-control']).toBe('private, no-store');
    expect(csv.text).toContain(s.lines[0].journalReference);
    const pdf = await accountant.get('/api/b2b/wallet/statement?format=pdf').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/attachment; filename="statement-.+\.pdf"/);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await accountant.get('/api/b2b/wallet/statement?from=2024-01-01&to=2026-01-31')).status).toBe(400);
    expect((await booker.get('/api/b2b/wallet/statement')).status).toBe(403);
    const exports = (await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'b2b.statement.export'))).map((a) => (a.metadata as { format: string }).format);
    expect(exports).toEqual(expect.arrayContaining(['csv', 'pdf']));
  });

  it('lists the agency’s invoices and credit notes, and only its own', async () => {
    const { ref } = await ticketedFlight('inv');
    const r = await accountant.get('/api/b2b/invoices');
    expect(r.status).toBe(200);
    const list = r.body.invoices as InvoiceView[];
    const inv = list.find((i) => i.bookingReference === ref)!;
    expect(inv).toMatchObject({ kind: 'INVOICE' });
    expect((await accountant.get(`/api/b2b/invoices?q=${ref}`)).body.invoices.map((i: InvoiceView) => i.id)).toEqual([inv.id]);
    expect((await accountant.get('/api/b2b/invoices?kind=CREDIT_NOTE')).body.invoices).toEqual([]);
    const pdf = await accountant.get(`/api/b2b/invoices/${inv.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((await other.get('/api/b2b/invoices')).body.invoices).toEqual([]);
    expect((await other.get(`/api/b2b/invoices/${inv.id}/pdf`)).status).toBe(404);
    expect((await booker.get('/api/b2b/invoices')).status).toBe(403);
  });

  it('alerts once on low balance and on credit use, and again only after the wallet recovers', async () => {
    expect((await booker.put('/api/b2b/wallet/alerts').set(H).send({ lowBalanceBelow: 1000, creditUsePercent: 50 })).status).toBe(403);
    expect((await admin.put('/api/b2b/wallet/alerts').set(H).send({ lowBalanceBelow: -5, creditUsePercent: 50 })).status).toBe(400);
    expect((await admin.put('/api/b2b/wallet/alerts').set(H).send({ lowBalanceBelow: 1000, creditUsePercent: 101 })).status).toBe(400);
    const now = (await walletOf()).wallet;
    // Low balance: alert when available drops below (what's available now − 1,000).
    const level = Math.floor(now.available - 1000);
    const set = await admin.put('/api/b2b/wallet/alerts').set(H).send({ lowBalanceBelow: level, creditUsePercent: null });
    expect(set.status).toBe(200);
    expect(set.body.alertSettings).toEqual({ lowBalanceBelow: level, creditUsePercent: null });
    expect(await alertEmails()).toBe(0);

    await ticketedFlight('low1'); // spends more than 1,000
    const v = await walletOf();
    expect(v.alerts.map((a) => a.kind)).toEqual(['LOW_BALANCE']);
    expect(await alertEmails()).toBe(1);
    await ticketedFlight('low2'); // still below: no second email
    expect(await alertEmails()).toBe(1);

    // Back above the level re-arms it; dropping again alerts again.
    await fund(agencyId, 50_000, 'WP-REARM-1');
    expect((await walletOf()).alerts).toEqual([]);
    await setCreditLimit({ agencyId, amount: 0, reason: 'Review' }, { requestedBy: staffId, approvedBy: approverId });
    expect(await alertEmails()).toBe(2); // the limit change took available below the level
    const [mail] = await db().select().from(schema.notificationOutbox).where(and(eq(schema.notificationOutbox.agencyId, agencyId), eq(schema.notificationOutbox.event, 'WALLET_ALERT')));
    expect(mail.recipient).toBe('owner@himalwallet.test');
    expect(mail.payload).toMatchObject({ agencyCode: expect.any(String), portalUrl: 'http://business.test/wallet' });

    // Credit use: spend into credit past 50% of the limit.
    await admin.put('/api/b2b/wallet/alerts').set(H).send({ lowBalanceBelow: null, creditUsePercent: 50 });
    const bal = (await walletOf()).wallet.balance;
    const debitTo = (target: number) =>
      db().transaction(async (tx) => {
        const { postJournal, walletSpec, ACCOUNTS } = await import('../../src/modules/ledger/ledger.service');
        await postJournal(tx, {
          idempotencyKey: `test:${randomUUID()}`,
          kind: 'WALLET_ADJUSTMENT',
          description: 'Test debit',
          agencyId,
          actor: { type: 'system' },
          lines: [
            { account: await walletSpec(tx, agencyId), amount: bal - target },
            { account: ACCOUNTS.manualAdjustments(), amount: target - bal },
          ],
        });
      });
    await setCreditLimit({ agencyId, amount: 10_000, reason: 'Agreed terms' }, { requestedBy: staffId, approvedBy: approverId });
    const sent = await alertEmails();
    await debitTo(-6000); // 60% of 10,000 in use
    const w = await walletOf();
    expect(w.creditUsedPercent).toBe(60);
    expect(w.wallet.outstanding).toBe(6000);
    expect(w.alerts.map((a) => a.kind)).toEqual(['CREDIT_USE']);
    expect(await alertEmails()).toBe(sent + 1);

    // Repay online: the repayment clears the alert.
    await setDev(true);
    try {
      const paid = await payOnline(6000, 'SUCCESS', 'REPAYMENT');
      const after = await walletOf();
      expect(after.wallet.outstanding).toBe(0);
      expect(after.alerts).toEqual([]);
      expect(after.topups.find((t) => t.reference === paid.reference)?.purpose).toBe('REPAYMENT');
    } finally {
      await setDev(false);
    }
    expect((await runLedgerCheck()).ok).toBe(true);
  });
});
