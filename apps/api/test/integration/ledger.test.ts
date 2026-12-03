import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { ACCOUNTS, debitWalletForBooking, postJournal, runLedgerCheck, syncBookingLedger } from '../../src/modules/ledger/ledger.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
const PW = 'agency-password-1';

let h: Harness;
let maker: Awaited<ReturnType<typeof opsAgent>>;
let checker: Awaited<ReturnType<typeof opsAgent>>;
let viewer: Awaited<ReturnType<typeof opsAgent>>;
let agencyId: string;
let otherAgencyId: string;
let portal: ReturnType<typeof supertest.agent>;

const pPost = (u: string) => portal.post(u).set(H);
const wallet = async (id = agencyId) => (await maker.get(`/api/admin/finance/wallets/${id}`)).body.wallet;
const journalsFor = async (ref: string) => (await maker.get(`/api/admin/finance/journals?booking=${ref}`)).body.journals as { kind: string; amount: number; entries: { accountCode: string; amount: number }[] }[];
const entry = (j: { entries: { accountCode: string; amount: number }[] }, code: string) => j.entries.find((e) => e.accountCode === code)?.amount;

async function approve(approvalId: string) {
  const ok = await checker.post(`/api/admin/approvals/${approvalId}/approve`).send({});
  expect(ok.status).toBe(200);
  expect(ok.body.approval.status).toBe('APPROVED');
}

beforeAll(async () => {
  h = await createHarness();
  maker = await opsAgent(h.app, h.db, 'fin.maker@x.test', 'FINANCE_MANAGER');
  checker = await opsAgent(h.app, h.db, 'fin.checker@x.test', 'FINANCE_MANAGER');
  viewer = await opsAgent(h.app, h.db, 'support@x.test', 'CUSTOMER_SUPPORT');
  const staff = await insertStaff(h.db, 'agencies@x.test', 'AGENCY_MANAGER', 'staff-password-123');
  for (const [name, email] of [
    ['Himal Travels Pvt Ltd', 'ops@himal.test'],
    ['Other Travels Pvt Ltd', 'ops@other.test'],
  ]) {
    const a = await createAgency({ legalName: name, email }, staff.id);
    await changeAgencyStatus(a.id, 'UNDER_REVIEW', staff.id, 'Docs');
    await changeAgencyStatus(a.id, 'APPROVED', staff.id, 'KYC');
    if (!agencyId) agencyId = a.id;
    else otherAgencyId = a.id;
  }
  await createAgencyUser({ agencyId, email: 'owner@himal.test', fullName: 'Owner', password: PW, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId, email: 'booker@himal.test', fullName: 'Booker', password: PW, roleCodes: ['AGENCY_BOOKER'] });
  portal = supertest.agent(h.app);
  expect((await portal.post('/api/b2b/auth/login').set(H).send({ email: 'owner@himal.test', password: PW })).status).toBe(200);
});
afterAll(async () => h.close());

describe('database guarantees', () => {
  it('rejects direct balance edits, unbalanced journals and changes to posted entries', async () => {
    const { journal } = await db().transaction((tx) =>
      postJournal(tx, { idempotencyKey: `test:${randomUUID()}`, kind: 'WALLET_ADJUSTMENT', description: 'probe', actor: { type: 'system' }, lines: [{ account: ACCOUNTS.bank(), amount: 10 }, { account: ACCOUNTS.manualAdjustments(), amount: -10 }] }),
    );
    const [bank] = await db().select().from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, 'BANK'));
    expect(bank.cachedBalance).toBe(10);
    // The cached balance only moves through entries.
    await expect(db().update(schema.ledgerAccounts).set({ cachedBalance: 999 }).where(eq(schema.ledgerAccounts.id, bank.id))).rejects.toThrow();
    await expect(db().delete(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.id, bank.id))).rejects.toThrow();
    // Posted entries and journals are append-only.
    await expect(db().update(schema.ledgerEntries).set({ amount: 11 }).where(eq(schema.ledgerEntries.journalId, journal.id))).rejects.toThrow();
    await expect(db().delete(schema.ledgerEntries).where(eq(schema.ledgerEntries.journalId, journal.id))).rejects.toThrow();
    await expect(db().update(schema.ledgerJournals).set({ description: 'edited' }).where(eq(schema.ledgerJournals.id, journal.id))).rejects.toThrow();
    // A journal that doesn't balance can't commit, even when written by hand.
    await expect(
      db().transaction(async (tx) => {
        const [j] = await tx.insert(schema.ledgerJournals).values({ reference: 'JNBAD0001', idempotencyKey: `bad:${randomUUID()}`, kind: 'WALLET_ADJUSTMENT', description: 'bad', actorType: 'system' }).returning();
        await tx.insert(schema.ledgerEntries).values({ journalId: j.id, accountId: bank.id, amount: 5 });
      }),
    ).rejects.toThrow();
    expect((await db().select().from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.id, bank.id)))[0].cachedBalance).toBe(10);
  });

  it('posts each event once (idempotency key) and refuses unbalanced input', async () => {
    const key = `test:${randomUUID()}`;
    const input = { idempotencyKey: key, kind: 'WALLET_ADJUSTMENT' as const, description: 'once', actor: { type: 'system' as const }, lines: [{ account: ACCOUNTS.bank(), amount: 1 }, { account: ACCOUNTS.manualAdjustments(), amount: -1 }] };
    const a = await db().transaction((tx) => postJournal(tx, input));
    const b = await db().transaction((tx) => postJournal(tx, input));
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.journal.id).toBe(a.journal.id);
    await expect(db().transaction((tx) => postJournal(tx, { ...input, idempotencyKey: `x:${randomUUID()}`, lines: [{ account: ACCOUNTS.bank(), amount: 1 }, { account: ACCOUNTS.manualAdjustments(), amount: -0.99 }] }))).rejects.toThrow(/Unbalanced/);
  });
});

describe('agency wallet', () => {
  it('top-up: agency requests, finance verifies, wallet is credited', async () => {
    expect(await wallet()).toMatchObject({ balance: 0, creditLimit: 0, available: 0, outstanding: 0 });
    const r = await pPost('/api/b2b/wallet/topups').send({ amount: 25000, method: 'BANK_TRANSFER', bankReference: 'NIBL-778812', depositedAt: '2026-11-30' });
    expect(r.status).toBe(201);
    expect(r.body.topup).toMatchObject({ status: 'PENDING', amount: 25000, requestedBy: { type: 'agency', name: 'Owner' } });
    // Same deposit reference can't be claimed twice.
    expect((await pPost('/api/b2b/wallet/topups').send({ amount: 25000, method: 'BANK_TRANSFER', bankReference: 'NIBL-778812' })).status).toBe(409);
    expect((await viewer.post(`/api/admin/finance/topups/${r.body.topup.id}/approve`).send({})).status).toBe(403);
    expect((await maker.get('/api/admin/finance/topups?status=PENDING')).body.topups.map((t: { id: string }) => t.id)).toContain(r.body.topup.id);

    const ok = await maker.post(`/api/admin/finance/topups/${r.body.topup.id}/approve`).send({ note: 'On NIBL statement' });
    expect(ok.status).toBe(200);
    expect(ok.body.topup).toMatchObject({ status: 'APPROVED', journalReference: expect.stringMatching(/^JN/) });
    expect(ok.body.wallet).toMatchObject({ balance: 25000, available: 25000 });
    expect((await maker.post(`/api/admin/finance/topups/${r.body.topup.id}/approve`).send({})).status).toBe(409);

    const mine = await portal.get('/api/b2b/wallet');
    expect(mine.body.wallet.balance).toBe(25000);
  });

  it('top-up recorded by staff needs a second person; rejection needs a reason; agency can withdraw', async () => {
    const r = await maker.post('/api/admin/finance/topups').send({ agencyId, amount: 5000, method: 'CHEQUE', bankReference: 'CHQ-001' });
    expect(r.status).toBe(201);
    expect((await maker.post(`/api/admin/finance/topups/${r.body.topup.id}/approve`).send({})).status).toBe(403);
    expect((await checker.post(`/api/admin/finance/topups/${r.body.topup.id}/reject`).send({})).status).toBe(400);
    expect((await checker.post(`/api/admin/finance/topups/${r.body.topup.id}/reject`).send({ note: 'Cheque bounced' })).body.topup.status).toBe('REJECTED');
    // A rejected reference may be submitted again.
    const again = await pPost('/api/b2b/wallet/topups').send({ amount: 5000, method: 'CHEQUE', bankReference: 'CHQ-001' });
    expect(again.status).toBe(201);
    expect((await pPost(`/api/b2b/wallet/topups/${again.body.topup.id}/cancel`).send({})).status).toBe(200);
    expect((await pPost(`/api/b2b/wallet/topups/${again.body.topup.id}/cancel`).send({})).status).toBe(409);
    expect((await wallet()).balance).toBe(25000);
  });

  it('agency users only see their own wallet, and need the wallet permissions', async () => {
    const booker = supertest.agent(h.app);
    await booker.post('/api/b2b/auth/login').set(H).send({ email: 'booker@himal.test', password: PW });
    expect((await booker.get('/api/b2b/wallet')).status).toBe(403);
    expect((await booker.post('/api/b2b/wallet/topups').set(H).send({ amount: 1, method: 'CASH', bankReference: 'CASH-1' })).status).toBe(403);
    // No way to name another agency: the portal route is always the caller's own agency.
    expect((await pPost('/api/b2b/wallet/topups').send({ agencyId: otherAgencyId, amount: 1, method: 'CASH', bankReference: 'CASH-2' })).status).toBe(400);
    expect((await viewer.get('/api/admin/finance/wallets')).status).toBe(403);
  });

  it('manual adjustment goes through maker-checker and posts exactly once', async () => {
    expect((await maker.post(`/api/admin/finance/wallets/${agencyId}/adjustments`).send({ direction: 'CREDIT', amount: 100, reason: 'no' })).status).toBe(400);
    const r = await maker.post(`/api/admin/finance/wallets/${agencyId}/adjustments`).send({ direction: 'DEBIT', amount: 1500, reason: 'Bank charges on deposit' });
    expect(r.status).toBe(202);
    expect(r.body.approval).toMatchObject({ action: 'finance.wallet.adjust', status: 'PENDING', amount: 1500 });
    expect((await wallet()).balance).toBe(25000);
    expect((await maker.post(`/api/admin/approvals/${r.body.approval.id}/approve`).send({})).status).toBe(403); // not yourself
    await approve(r.body.approval.id);
    expect((await wallet()).balance).toBe(23500);
    const j = (await maker.get(`/api/admin/finance/journals?kind=WALLET_ADJUSTMENT&agencyId=${agencyId}`)).body.journals;
    expect(j).toHaveLength(1);
    expect(j[0]).toMatchObject({ amount: 1500, actorName: expect.any(String), approvedByName: expect.any(String) });
  });

  it('credit limit through maker-checker; spending beyond balance uses credit; outstanding shows what is owed', async () => {
    const r = await maker.post(`/api/admin/finance/wallets/${agencyId}/credit-limit`).send({ amount: 10000, reason: 'Approved by credit committee' });
    expect(r.status).toBe(202);
    await approve(r.body.approval.id);
    expect(await wallet()).toMatchObject({ balance: 23500, creditLimit: 10000, available: 33500, outstanding: 0 });

    const [bk] = await db()
      .insert(schema.bookings)
      .values({ reference: 'YHWALLET', idempotencyKey: randomUUID(), provider: 'X', providerTransactionId: randomUUID().slice(0, 24), status: 'PASSENGER_DETAILS_SUBMITTED', productType: 'BUS', channel: 'B2B', agencyId, contactName: 'a', contactEmail: 'a@x.test', contactPhone: '1', netFareTotal: 30000, serviceFeeTotal: 0, totalAmount: 30000, fareBreakdown: [] })
      .returning();
    const bookingId = bk.id;
    // More than available is refused and nothing posts.
    await expect(db().transaction((tx) => debitWalletForBooking(tx, { agencyId, bookingId, amount: 33500.01, description: 'too much', actor: { type: 'system' } }))).rejects.toThrow(/Not enough wallet balance/);
    const first = await db().transaction((tx) => debitWalletForBooking(tx, { agencyId, bookingId, amount: 30000, description: 'Booking on credit', actor: { type: 'system' } }));
    const repeat = await db().transaction((tx) => debitWalletForBooking(tx, { agencyId, bookingId, amount: 30000, description: 'Booking on credit', actor: { type: 'system' } }));
    expect(first.created).toBe(true);
    expect(repeat.created).toBe(false);
    expect(await wallet()).toMatchObject({ balance: -6500, available: 3500, outstanding: 6500 });
    const hist = (await maker.get(`/api/admin/finance/wallets/${agencyId}`)).body.creditLimits;
    expect(hist[0]).toMatchObject({ amount: 10000, requestedByName: expect.any(String), approvedByName: expect.any(String) });
  });

  it('statement: opening balance, running balance and CSV', async () => {
    const today = new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
    const s = (await maker.get(`/api/admin/finance/wallets/${agencyId}/statement?to=${today}`)).body.statement;
    expect(s).toMatchObject({ openingBalance: 0, closingBalance: -6500, totalIn: 25000, totalOut: 31500 });
    expect(s.lines.map((l: { kind: string }) => l.kind)).toEqual(['WALLET_TOPUP', 'WALLET_ADJUSTMENT', 'WALLET_BOOKING_DEBIT']);
    expect(s.lines.at(-1).balance).toBe(-6500);

    // A period starting tomorrow opens with everything so far.
    const tomorrow = new Date(Date.now() + 5.75 * 3600_000 + 86400_000).toISOString().slice(0, 10);
    const later = (await maker.get(`/api/admin/finance/wallets/${agencyId}/statement?from=${tomorrow}&to=${tomorrow}`)).body.statement;
    expect(later).toMatchObject({ openingBalance: -6500, closingBalance: -6500, lines: [] });
    expect((await maker.get(`/api/admin/finance/wallets/${agencyId}/statement?from=${tomorrow}&to=${today}`)).status).toBe(400);

    const csv = await portal.get('/api/b2b/wallet/statement?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('NIBL-778812');
    expect(csv.text).toContain('"Date (Nepal time)"');
    expect(csv.headers['content-disposition']).toMatch(/statement-AG\d{5}-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv/);
    expect(csv.text.split('\n').length).toBeGreaterThan(4);
  });
});

describe('booking postings', () => {
  async function paidTicketedBooking(email: string) {
    const s = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(30), tripType: 'ONE_WAY', adults: 1, children: 0 });
    const c = await h
      .post('/api/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Sita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' }], contact: { name: 'Sita Rai', email, phone: '9851000000' } });
    const b = c.body.booking as { reference: string; totalAmount: number };
    const init = await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'dev' });
    const mref = new URL(init.body.initiation.url).pathname.split('/').pop();
    await h.agent.post(`/api/payments/dev/checkout/${mref}`).type('form').send({ outcome: 'SUCCESS' });
    await h.get(`/api/payments/callback/dev/${mref}`);
    await waitFor(async () => (await h.get(`/api/bookings/${b.reference}`)).body.booking, (x) => x.status === 'TICKETED');
    return b;
  }

  it('payment and ticketing post to customer funds, supplier payable and revenue', async () => {
    const b = await paidTicketedBooking('ledger1@example.com');
    const js = await waitFor(() => journalsFor(b.reference), (x) => x.length >= 2);
    const paid = js.find((j) => j.kind === 'PAYMENT_CAPTURED')!;
    const tkt = js.find((j) => j.kind === 'BOOKING_TICKETED')!;
    expect(paid.amount).toBe(b.totalAmount);
    expect(entry(paid, 'GATEWAY_CLEARING:dev')).toBe(b.totalAmount);
    expect(entry(paid, 'CUSTOMER_FUNDS')).toBe(-b.totalAmount);
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    expect(entry(tkt, 'CUSTOMER_FUNDS')).toBe(b.totalAmount);
    expect(entry(tkt, `SUPPLIER_PAYABLE:${row.provider}`)).toBe(-row.netFareTotal);
    const revenue = Math.round((row.totalAmount - row.netFareTotal) * 100) / 100;
    expect(entry(tkt, 'PLATFORM_REVENUE') ?? 0).toBe(revenue ? -revenue : 0);
    // Running it again posts nothing new.
    expect(await syncBookingLedger(row.id)).toBe(0);
  });

  it('refund approved then paid out moves through refunds payable', async () => {
    const ops = await opsAgent(h.app, h.db, 'ops@x.test', 'OPERATIONS_MANAGER');
    const b = await paidTicketedBooking('ledger2@example.com');
    await h.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'Change of plans' });
    expect((await ops.post(`/api/admin/bookings/${b.reference}/cancellation`).send({ approve: true, note: 'Cancelled with airline', refundAmount: 5000 })).status).toBe(200);
    const rf = (await maker.get('/api/admin/refunds')).body.refunds.find((x: { bookingReference: string }) => x.bookingReference === b.reference);
    // Nothing reaches the ledger until Finance approves (3.5).
    expect((await journalsFor(b.reference)).some((j) => j.kind === 'REFUND_QUEUED')).toBe(false);
    const fm = await opsAgent(h.app, h.db, 'refund.approver@x.test', 'FINANCE_MANAGER');
    expect((await fm.post(`/api/admin/refunds/${rf.id}/approve`).send({ note: 'Airline confirmed' })).status).toBe(200);
    const queued = (await waitFor(() => journalsFor(b.reference), (x) => x.some((j) => j.kind === 'REFUND_QUEUED'))).find((j) => j.kind === 'REFUND_QUEUED')!;
    expect(entry(queued, 'CANCELLATION_SUSPENSE')).toBe(5000);
    expect(entry(queued, 'REFUNDS_PAYABLE')).toBe(-5000);

    const req = await maker.post(`/api/admin/refunds/${rf.id}/process`).send({ gatewayReference: 'RFND-9' });
    await approve(req.body.approval.id);
    const paid = (await waitFor(() => journalsFor(b.reference), (x) => x.some((j) => j.kind === 'REFUND_PAID'))).find((j) => j.kind === 'REFUND_PAID')!;
    expect(entry(paid, 'REFUNDS_PAYABLE')).toBe(5000);
    expect(entry(paid, 'GATEWAY_CLEARING:dev')).toBe(-5000);
  });

  it('ledger check backfills missing booking journals and reports a balanced ledger', async () => {
    const b = await paidTicketedBooking('ledger3@example.com');
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
    await waitFor(() => journalsFor(b.reference), (x) => x.length >= 2);
    // Simulate a posting that never happened: a booking with a TICKETED history row but no journals.
    const [other] = await db()
      .insert(schema.bookings)
      .values({ ...row, id: randomUUID(), reference: 'YHBACKFL', idempotencyKey: randomUUID(), providerTransactionId: randomUUID().slice(0, 24), createdAt: new Date(), updatedAt: new Date() })
      .returning();
    await db().insert(schema.bookingStatusHistory).values({ bookingId: other.id, fromStatus: 'PAYMENT_VERIFIED', toStatus: 'TICKETED', actorType: 'system' });

    const r = await maker.post('/api/admin/finance/checks').send({});
    expect(r.status).toBe(200);
    expect(r.body.check).toMatchObject({ ok: true, mismatches: [], unbalancedJournals: 0 });
    expect(r.body.check.posted).toBeGreaterThanOrEqual(1);
    expect((await journalsFor('YHBACKFL')).map((j) => j.kind)).toEqual(['BOOKING_TICKETED']);
    expect((await runLedgerCheck()).posted).toBe(0);

    // Trial balance sums to zero.
    const [{ total }] = await db().select({ total: sql<number>`coalesce(sum(cached_balance), 0)::float` }).from(schema.ledgerAccounts);
    expect(Math.round(total * 100)).toBe(0);
    const accounts = (await maker.get('/api/admin/finance/accounts')).body;
    expect(accounts.checks[0].ok).toBe(true);
    expect(accounts.accounts.find((a: { code: string }) => a.code === `AGENCY_WALLET:${agencyId}`).balance).toBe(-6500);
  });
});
