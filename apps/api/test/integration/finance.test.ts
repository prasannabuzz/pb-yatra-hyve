import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import type { AdminRefundRow, InvoiceView, ReconciliationView, SettlementView, SupplierPayableRow } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency } from '../../src/modules/identity/agency.service';
import { postAdjustment } from '../../src/modules/ledger/ledger.service';
import { recordSupplierPayment } from '../../src/modules/finance/payables.service';
import { syncBookingInvoices } from '../../src/modules/finance/invoices.service';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

/** 3.5 — refunds (initiate → approve → pay), reconciliation, settlements, payables, receivables, invoices. */

let h: Harness;
type Agent = Awaited<ReturnType<typeof opsAgent>>;
let ops: Agent; // Operations Manager: resolves cancellations (starts refunds)
let fe: Agent; // Finance Executive: pays, imports settlements, prepares supplier payments
let fm: Agent; // Finance Manager: approves
let fm2: Agent; // a second Finance Manager (checker of the first)
let cs: Agent; // Customer Support: read-only

beforeAll(async () => {
  // A VAT-registered seller, so invoices carry VAT.
  h = await createHarness({ COMPANY_LEGAL_NAME: 'YatraHyve Pvt. Ltd.', COMPANY_PAN: '609876543', COMPANY_ADDRESS: 'Kathmandu' });
  ops = await opsAgent(h.app, h.db, 'fin-ops@x.test', 'OPERATIONS_MANAGER');
  fe = await opsAgent(h.app, h.db, 'fin-exec@x.test', 'FINANCE_EXECUTIVE');
  fm = await opsAgent(h.app, h.db, 'fin-mgr@x.test', 'FINANCE_MANAGER');
  fm2 = await opsAgent(h.app, h.db, 'fin-mgr2@x.test', 'FINANCE_MANAGER');
  cs = await opsAgent(h.app, h.db, 'fin-cs@x.test', 'CUSTOMER_SUPPORT');
});
afterAll(async () => h.close());

async function ticketed(email: string) {
  const s = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(35), tripType: 'ONE_WAY', adults: 1, children: 0 });
  const c = await h
    .post('/api/bookings')
    .set('Idempotency-Key', randomUUID())
    .send({ outboundOfferId: s.body.outbound[0].offerId, passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Maya', lastName: 'Shrestha', gender: 'FEMALE', nationality: 'NP' }], contact: { name: 'Maya Shrestha', email, phone: '9851000000' } });
  const b = c.body.booking as { reference: string; totalAmount: number };
  const init = await h.post(`/api/bookings/${b.reference}/payments`).send({ gateway: 'dev' });
  const mref = new URL(init.body.initiation.url).pathname.split('/').pop()!;
  await h.agent.post(`/api/payments/dev/checkout/${mref}`).type('form').send({ outcome: 'SUCCESS' });
  await h.get(`/api/payments/callback/dev/${mref}`);
  await waitFor(async () => (await h.get(`/api/bookings/${b.reference}`)).body.booking, (x) => x.status === 'TICKETED');
  const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, b.reference));
  return { ...b, id: row.id, netFare: row.netFareTotal, merchantReference: mref };
}

async function cancelWithRefund(email: string, refundAmount: number) {
  const b = await ticketed(email);
  await h.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'Plans changed' });
  const r = await ops.post(`/api/admin/bookings/${b.reference}/cancellation`).send({ approve: true, note: 'Cancelled with Buddha Air', refundAmount });
  expect(r.status).toBe(200);
  const list = await fm.get(`/api/admin/refunds?q=${b.reference}`);
  return { b, refund: list.body.refunds[0] as AdminRefundRow };
}

const journals = async (ref: string) => (await fm.get(`/api/admin/finance/journals?booking=${ref}`)).body.journals as { kind: string; amount: number; entries: { accountCode: string; amount: number }[] }[];
const auditRows = (action: string) => db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, action));

describe('one refund workflow: initiate → approve → pay', () => {
  it('a started refund waits for Finance, books nothing, and is approved by someone else (optionally for less)', async () => {
    const { b, refund } = await cancelWithRefund('rf-approve@example.com', 5000);
    expect(refund).toMatchObject({ status: 'REQUESTED', amount: 5000, requestedBy: { type: 'staff' }, maxAmount: b.totalAmount, productType: 'FLIGHT' });
    expect(refund.events.map((e) => e.action)).toEqual(['REQUESTED']);
    expect((await journals(b.reference)).some((j) => j.kind === 'REFUND_QUEUED')).toBe(false);
    const counts = (await fm.get('/api/admin/refunds?status=REQUESTED')).body.counts;
    expect(counts.REQUESTED).toBeGreaterThanOrEqual(1);
    expect((await fm.get('/api/admin/dashboard')).body.totals.refundsToApprove).toBeGreaterThanOrEqual(1);

    // Who may decide.
    expect((await cs.post(`/api/admin/refunds/${refund.id}/approve`).send({})).status).toBe(403);
    expect((await fe.post(`/api/admin/refunds/${refund.id}/approve`).send({})).status).toBe(403);
    expect((await fe.post(`/api/admin/refunds/${refund.id}/process`).send({ gatewayReference: 'EARLY-1' })).status).toBe(409);
    // More than asked, or than paid, is refused; extra fields are refused.
    expect((await fm.post(`/api/admin/refunds/${refund.id}/approve`).send({ amount: 5000.01 })).status).toBe(400);
    expect((await fm.post(`/api/admin/refunds/${refund.id}/approve`).send({ amount: 100, status: 'PROCESSED' })).status).toBe(400);

    const ok = await fm.post(`/api/admin/refunds/${refund.id}/approve`).send({ amount: 4500, note: 'Airline kept NPR 500' });
    expect(ok.status).toBe(200);
    expect(ok.body.refund).toMatchObject({ status: 'PENDING', amount: 4500, requestedAmount: 5000, approvedByName: 'FINANCE_MANAGER', decisionNote: 'Airline kept NPR 500' });
    expect((await fm.post(`/api/admin/refunds/${refund.id}/approve`).send({})).status).toBe(409);
    const queued = (await waitFor(() => journals(b.reference), (x) => x.some((j) => j.kind === 'REFUND_QUEUED'))).find((j) => j.kind === 'REFUND_QUEUED')!;
    expect(queued.amount).toBe(4500);
    const [a] = await auditRows('admin.refund.approve');
    expect(a).toMatchObject({ entityId: refund.id, metadata: expect.objectContaining({ amount: 4500, requested: 5000 }) });

    // Pay: the payout maker-checker still applies (refund.process policy).
    const req = await fe.post(`/api/admin/refunds/${refund.id}/process`).send({ gatewayReference: 'RF-GW-1' });
    expect(req.status).toBe(202);
    expect((await fm.get(`/api/admin/refunds/${refund.id}`)).body.refund.payoutPendingApproval).toBe(true);
    expect((await fm.post(`/api/admin/approvals/${req.body.approval.id}/approve`).send({})).status).toBe(200);
    const done = (await fm.get(`/api/admin/refunds/${refund.id}`)).body.refund as AdminRefundRow;
    expect(done).toMatchObject({ status: 'PROCESSED', gatewayReference: 'RF-GW-1', payoutPendingApproval: false });
    expect(done.events.map((e) => [e.action, e.amount])).toEqual([
      ['REQUESTED', 5000],
      ['APPROVED', 4500],
      ['PAID', 4500],
    ]);
    expect((await h.get(`/api/bookings/${b.reference}`)).body.booking.status).toBe('REFUNDED');
  });

  it('the person who started a refund cannot approve it', async () => {
    const root = await opsAgent(h.app, h.db, 'fin-root@x.test', 'SUPER_ADMIN');
    const b = await ticketed('rf-self@example.com');
    await h.post(`/api/bookings/${b.reference}/cancel`).send({ reason: 'Plans changed' });
    expect((await root.post(`/api/admin/bookings/${b.reference}/cancellation`).send({ approve: true, note: 'Cancelled with airline', refundAmount: 1200 })).status).toBe(200);
    const rf = (await root.get(`/api/admin/refunds?q=${b.reference}`)).body.refunds[0] as AdminRefundRow;
    expect((await root.post(`/api/admin/refunds/${rf.id}/approve`).send({})).status).toBe(403);
    expect((await root.post(`/api/admin/refunds/${rf.id}/reject`).send({ reason: 'Not due under the fare rules' })).status).toBe(403);
    expect((await fm.post(`/api/admin/refunds/${rf.id}/approve`).send({})).status).toBe(200);
  });

  it('rejecting a refund needs a reason, books nothing, and puts the booking back', async () => {
    const { b, refund } = await cancelWithRefund('rf-reject@example.com', 3000);
    expect((await h.get(`/api/bookings/${b.reference}`)).body.booking.status).toBe('REFUND_PENDING');
    expect((await fm.post(`/api/admin/refunds/${refund.id}/reject`).send({ reason: 'no' })).status).toBe(400);
    const r = await fm.post(`/api/admin/refunds/${refund.id}/reject`).send({ reason: 'Non-refundable fare; airline refused' });
    expect(r.status).toBe(200);
    expect(r.body.refund).toMatchObject({ status: 'REJECTED', decisionNote: 'Non-refundable fare; airline refused' });
    expect((await h.get(`/api/bookings/${b.reference}`)).body.booking.status).toBe('CANCELLED');
    expect((await fm.post(`/api/admin/refunds/${refund.id}/approve`).send({})).status).toBe(409);
    expect((await fe.post(`/api/admin/refunds/${refund.id}/process`).send({ gatewayReference: 'RF-X' })).status).toBe(409);
    expect((await journals(b.reference)).some((j) => j.kind === 'REFUND_QUEUED')).toBe(false);
    const [a] = (await auditRows('admin.refund.reject')).filter((x) => x.entityId === refund.id);
    expect(a.metadata).toMatchObject({ reason: 'Non-refundable fare; airline refused', bookingStatus: 'CANCELLED' });
  });
});

describe('invoices and credit notes', () => {
  it('issues one numbered invoice per ticketed booking, and a credit note when a refund is paid', async () => {
    const { b, refund } = await cancelWithRefund('inv@example.com', 2000);
    const detail = (await fm.get(`/api/admin/bookings/${b.reference}`)).body;
    const inv = (detail.invoices as InvoiceView[]).find((i) => i.kind === 'INVOICE')!;
    const service = Math.round((b.totalAmount - b.netFare) * 100) / 100;
    expect(inv).toMatchObject({ kind: 'INVOICE', bookingReference: b.reference, total: b.totalAmount, supplierAmount: b.netFare, serviceAmount: service, vatRate: 13, seller: { name: 'YatraHyve Pvt. Ltd.', pan: '609876543' }, buyer: { name: 'Maya Shrestha', email: 'inv@example.com' } });
    expect(inv.number).toMatch(/^YH\/\d{4}-\d{2}\/\d{6}$/);
    expect(inv.vatAmount).toBe(Math.round((service * 13) / 113 * 100) / 100);
    expect(inv.taxableAmount + inv.vatAmount).toBeCloseTo(inv.serviceAmount, 2);
    expect(inv.lines.map((l) => l.tax)).toEqual(service > 0 ? ['EXEMPT', 'TAXABLE'] : ['EXEMPT']);
    // Idempotent.
    expect(await syncBookingInvoices(b.id)).toBe(0);

    // Numbers are consecutive.
    const other = await ticketed('inv2@example.com');
    const inv2 = (await fm.get(`/api/admin/finance/invoices?q=${other.reference}`)).body.invoices[0] as InvoiceView;
    expect(Number(inv2.number.slice(-6))).toBeGreaterThan(Number(inv.number.slice(-6)));

    // Approve and pay the refund: a credit note follows, the supplier's part first.
    expect((await fm.post(`/api/admin/refunds/${refund.id}/approve`).send({})).status).toBe(200);
    const req = await fe.post(`/api/admin/refunds/${refund.id}/process`).send({ gatewayReference: 'RF-INV-1' });
    await fm.post(`/api/admin/approvals/${req.body.approval.id}/approve`).send({});
    const notes = await waitFor(async () => (await fm.get(`/api/admin/finance/invoices?kind=CREDIT_NOTE&q=${b.reference}`)).body.invoices as InvoiceView[], (x) => x.length === 1);
    const supplierBack = Math.min(2000, b.netFare);
    expect(notes[0]).toMatchObject({ kind: 'CREDIT_NOTE', originalNumber: inv.number, refundId: refund.id, total: -2000, supplierAmount: -supplierBack });
    expect(notes[0].number).toMatch(/^YH-CN\/\d{4}-\d{2}\/\d{6}$/);
    const one = await fm.get(`/api/admin/finance/invoices/${inv.id}`);
    expect(one.body.related.map((x: InvoiceView) => x.kind)).toEqual(['CREDIT_NOTE']);

    // The sales register.
    const csv = await fm.get(`/api/admin/finance/invoices/register.csv?q=${b.reference}`);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(inv.number);
    expect(csv.text).toContain(notes[0].number);
    expect(csv.text.split('\r\n')[0]).toContain('"Taxable value","VAT"');
    expect((await cs.get('/api/admin/finance/invoices')).status).toBe(403);
  });
});

describe('reconciliation and gateway settlements', () => {
  it('payments agree with the ledger; stuck and unsettled payments are flagged', async () => {
    const b = await ticketed('rec1@example.com');
    const rec = (await fm.get('/api/admin/finance/reconciliation')).body.reconciliation as ReconciliationView;
    const dev = rec.gateways.find((g) => g.gateway === 'dev')!;
    expect(dev.captured.amount).toBeGreaterThanOrEqual(b.totalAmount);
    expect(dev.ledgerCaptured).toBe(dev.captured.amount);
    expect(dev.difference).toBe(0);
    expect(dev.unsettled.count).toBeGreaterThanOrEqual(1);
    expect(rec.monitor.find((m) => m.gateway === 'dev')).toMatchObject({ succeeded: expect.any(Number) });

    // A pending payment from 2 hours ago is stuck; a payment captured 5 days ago and never settled is flagged.
    const [p] = await db().select().from(schema.payments).where(eq(schema.payments.merchantReference, b.merchantReference));
    await db().insert(schema.payments).values({ bookingId: p.bookingId, gateway: 'dev', merchantReference: `STUCK-${randomUUID().slice(0, 8)}`, status: 'PENDING', amount: 1234, createdAt: new Date(Date.now() - 2 * 3600_000) });
    await db().update(schema.payments).set({ verifiedAt: new Date(Date.now() - 5 * 86400_000) }).where(eq(schema.payments.id, p.id));
    const later = (await fm.get('/api/admin/finance/reconciliation?' + new URLSearchParams({ from: new Date(Date.now() - 10 * 86400_000).toISOString().slice(0, 10) }))).body.reconciliation as ReconciliationView;
    expect(later.exceptions.some((e) => e.kind === 'STUCK_PENDING' && e.amount === 1234)).toBe(true);
    expect(later.exceptions.some((e) => e.kind === 'NOT_SETTLED' && e.paymentId === p.id)).toBe(true);
    expect((await cs.get('/api/admin/finance/reconciliation')).status).toBe(200); // payment.view is enough to read
  });

  it('imports a settlement file, refuses to post it with unmatched lines, and posts a clean one (by someone else)', async () => {
    const a = await ticketed('set1@example.com');
    const b = await ticketed('set2@example.com');
    const day = new Date(Date.now() + 345 * 60_000).toISOString().slice(0, 10);
    const clearing = async () => (await db().select().from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, 'GATEWAY_CLEARING:dev')))[0].cachedBalance;

    // Bad input.
    expect((await fe.post('/api/admin/finance/settlements').send({ gateway: 'dev', settlementDate: day, bankReference: 'NIC-1', csv: 'foo,bar\n1,2\n' })).status).toBe(400);
    expect((await fe.post('/api/admin/finance/settlements').send({ gateway: 'bank_transfer', settlementDate: day, bankReference: 'NIC-1', csv: `merchant_reference,amount\n${a.merchantReference},${a.totalAmount}\n` })).status).toBe(400);
    expect((await cs.post('/api/admin/finance/settlements').send({ gateway: 'dev', settlementDate: day, bankReference: 'NIC-1', csv: 'x' })).status).toBe(403);

    // One wrong amount and one unknown reference.
    const messy = `Merchant Reference,Amount,Fee\n"${a.merchantReference}","${(a.totalAmount + 1).toLocaleString('en-IN')}",10\n${b.merchantReference},${b.totalAmount},12.5\nNOPE-123,500,0\n`;
    const draft = await fe.post('/api/admin/finance/settlements').send({ gateway: 'dev', settlementDate: day, bankReference: 'NIC-100', csv: messy });
    expect(draft.status).toBe(201);
    const d = draft.body.settlement as SettlementView;
    expect(d).toMatchObject({ status: 'DRAFT', lineCount: 3, exceptionCount: 2, fees: 22.5 });
    expect(d.lines!.map((l) => l.match).sort()).toEqual(['AMOUNT_MISMATCH', 'MATCHED', 'NOT_FOUND']);
    expect((await fm.post(`/api/admin/finance/settlements/${d.id}/post`).send({})).status).toBe(409);
    expect((await fe.post(`/api/admin/finance/settlements/${d.id}/discard`).send({ reason: 'Wrong file from the gateway' })).status).toBe(200);

    // The corrected file. The same bank reference is free again after the discard.
    const before = await clearing();
    const clean = `merchant_reference,amount,fee\n${a.merchantReference},${a.totalAmount},10\n${b.merchantReference},${b.totalAmount},12.50\n`;
    const ok = await fe.post('/api/admin/finance/settlements').send({ gateway: 'dev', settlementDate: day, bankReference: 'NIC-100', csv: clean, note: 'Daily settlement' });
    expect(ok.status).toBe(201);
    const s = ok.body.settlement as SettlementView;
    const gross = Math.round((a.totalAmount + b.totalAmount) * 100) / 100;
    expect(s).toMatchObject({ exceptionCount: 0, gross, fees: 22.5, net: Math.round((gross - 22.5) * 100) / 100 });
    expect((await fe.post('/api/admin/finance/settlements').send({ gateway: 'dev', settlementDate: day, bankReference: 'NIC-100', csv: clean })).status).toBe(409);
    // The importer can't post their own import.
    expect((await fe.post(`/api/admin/finance/settlements/${s.id}/post`).send({})).status).toBe(403);
    const posted = await fm.post(`/api/admin/finance/settlements/${s.id}/post`).send({});
    expect(posted.status).toBe(200);
    expect(posted.body.settlement).toMatchObject({ status: 'POSTED', postedByName: 'FINANCE_MANAGER', journalReference: expect.stringMatching(/^JN/) });
    expect(Math.round(((await clearing()) - before) * 100) / 100).toBe(-gross);
    const [j] = await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `settlement:${s.id}`));
    const entries = await db().select({ amount: schema.ledgerEntries.amount, code: schema.ledgerAccounts.code }).from(schema.ledgerEntries).innerJoin(schema.ledgerAccounts, eq(schema.ledgerAccounts.id, schema.ledgerEntries.accountId)).where(eq(schema.ledgerEntries.journalId, j.id));
    expect(Object.fromEntries(entries.map((e) => [e.code, e.amount]))).toEqual({ BANK: s.net, GATEWAY_FEES: 22.5, 'GATEWAY_CLEARING:dev': -gross });
    expect((await fm.post(`/api/admin/finance/settlements/${s.id}/post`).send({})).status).toBe(409);

    // Those payments are settled: a second import finds them already settled, and reconciliation no longer lists them.
    const again = await fe.post('/api/admin/finance/settlements').send({ gateway: 'dev', settlementDate: day, bankReference: 'NIC-101', csv: clean });
    expect((again.body.settlement as SettlementView).lines!.every((l) => l.match === 'ALREADY_SETTLED')).toBe(true);
    const rec = (await fm.get('/api/admin/finance/reconciliation')).body.reconciliation as ReconciliationView;
    expect(rec.gateways.find((g) => g.gateway === 'dev')!.settled).toBeGreaterThanOrEqual(gross);
    expect(rec.exceptions.some((e) => e.kind === 'NOT_SETTLED' && e.merchantReference === a.merchantReference)).toBe(false);
    expect((await auditRows('finance.settlement.post')).length).toBe(1);
  });
});

describe('supplier payables and agency receivables', () => {
  it('a ticket adds to what we owe the supplier; a recorded payment needs a second person and reduces it', async () => {
    const b = await ticketed('pay1@example.com');
    const owed = async () => ((await fm.get('/api/admin/finance/payables')).body.suppliers as SupplierPayableRow[]).find((s) => s.code === 'buddha-air')!;
    const before = await owed();
    expect(before.payable).toBeGreaterThanOrEqual(b.netFare);
    expect(before.issued30d).toBeGreaterThanOrEqual(b.netFare);

    expect((await cs.post('/api/admin/finance/payables/buddha-air/payments').send({ amount: 1000, bankReference: 'NABIL-1', paidOn: '2026-12-01' })).status).toBe(403);
    expect((await fe.post('/api/admin/finance/payables/buddha-air/payments').send({ amount: 1000, bankReference: 'NABIL-1', paidOn: '2999-01-01' })).status).toBe(400);
    const req = await fe.post('/api/admin/finance/payables/buddha-air/payments').send({ amount: 1000, bankReference: 'NABIL-1', paidOn: '2026-12-01', note: 'Weekly top-up' });
    expect(req.status).toBe(202);
    expect((await owed()).pendingApprovals).toBe(1);
    expect((await fe.post(`/api/admin/approvals/${req.body.approval.id}/approve`).send({})).status).toBe(403); // not their own
    expect((await fm.post(`/api/admin/approvals/${req.body.approval.id}/approve`).send({})).status).toBe(200);
    const after = await owed();
    expect(Math.round((before.payable - after.payable) * 100) / 100).toBe(1000);
    expect(after).toMatchObject({ pendingApprovals: 0, lastPayment: { amount: 1000, bankReference: 'NABIL-1' } });

    // The same bank reference can't be recorded twice.
    await expect(recordSupplierPayment({ code: 'buddha-air', amount: 1000, bankReference: 'nabil-1', paidOn: '2026-12-01', note: null }, { requestedBy: (await insertStaff(h.db, 'x@x.test', 'FINANCE_MANAGER', 'pw-123456789')).id, approvedBy: 'x' })).rejects.toThrow(/already recorded/);

    const st = await fm.get('/api/admin/finance/payables/buddha-air/statement');
    expect(st.body.statement.lines.some((l: { kind: string; amount: number }) => l.kind === 'SUPPLIER_PAYMENT' && l.amount === -1000)).toBe(true);
    expect(st.body.statement.closingBalance).toBe(after.payable);
    const csv = await fm.get('/api/admin/finance/payables/buddha-air/statement?format=csv');
    expect(csv.text).toContain('Supplier statement');
    expect(csv.text).toContain('"Paid (NPR)"');
  });

  it('lists agencies that owe us, with how long they have owed', async () => {
    const staff = await insertStaff(h.db, 'agency-desk@x.test', 'AGENCY_MANAGER', 'staff-password-123');
    const ag = await createAgency({ legalName: 'Owing Travels Pvt Ltd', email: 'ops@owing.test' }, staff.id);
    await changeAgencyStatus(ag.id, 'UNDER_REVIEW', staff.id, 'Docs');
    await changeAgencyStatus(ag.id, 'APPROVED', staff.id, 'KYC');
    await postAdjustment({ requestId: randomUUID(), agencyId: ag.id, direction: 'DEBIT', amount: 7500, reason: 'Unpaid invoice from before go-live' }, { requestedBy: staff.id, approvedBy: staff.id });
    const r = (await fm.get('/api/admin/finance/receivables')).body.receivables;
    const row = r.rows.find((x: { agencyId: string }) => x.agencyId === ag.id);
    expect(row).toMatchObject({ outstanding: 7500, daysOwing: 0, bucket: '0-15', lastTopup: null });
    expect(r.totals.byBucket['0-15']).toBeGreaterThanOrEqual(7500);
  });
});

describe('immutable history', () => {
  it('refund history, invoices, settlement lines and posted settlements cannot be edited or deleted', async () => {
    const [ev] = await db().select().from(schema.refundEvents).limit(1);
    await expect(db().update(schema.refundEvents).set({ note: 'edited' }).where(eq(schema.refundEvents.id, ev.id))).rejects.toThrow();
    await expect(db().delete(schema.refundEvents).where(eq(schema.refundEvents.id, ev.id))).rejects.toThrow();

    const [inv] = await db().select().from(schema.invoices).limit(1);
    await expect(db().update(schema.invoices).set({ buyerName: 'Someone else' }).where(eq(schema.invoices.id, inv.id))).rejects.toThrow();
    await expect(db().delete(schema.invoices).where(eq(schema.invoices.id, inv.id))).rejects.toThrow();
    // Totals must add up even for a hand-written row.
    await expect(
      db().insert(schema.invoices).values({ ...inv, id: randomUUID(), number: 'HAND/1', kind: 'CREDIT_NOTE', total: 1, supplierAmount: 5, serviceAmount: 0, taxableAmount: 0, vatAmount: 0, refundId: null, originalInvoiceId: null }),
    ).rejects.toThrow();

    const [line] = await db().select().from(schema.gatewaySettlementLines).limit(1);
    await expect(db().update(schema.gatewaySettlementLines).set({ match: 'MATCHED' }).where(eq(schema.gatewaySettlementLines.id, line.id))).rejects.toThrow();
    const [posted] = await db().select().from(schema.gatewaySettlements).where(eq(schema.gatewaySettlements.status, 'POSTED')).limit(1);
    await expect(db().update(schema.gatewaySettlements).set({ status: 'DISCARDED' }).where(eq(schema.gatewaySettlements.id, posted.id))).rejects.toThrow();
    await expect(db().delete(schema.gatewaySettlements).where(eq(schema.gatewaySettlements.id, posted.id))).rejects.toThrow();

    // And the ledger still balances after everything above.
    const check = await fm.post('/api/admin/finance/checks').send({});
    expect(check.body.check ?? check.body).toMatchObject({ ok: true });
    const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.refunds).where(and(eq(schema.refunds.status, 'PENDING'), sql`approved_by is null`));
    expect(Number(n)).toBe(0); // every approved refund since 3.5 records its approver
  });
});
