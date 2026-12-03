import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { receivableBucketOf, RECEIVABLE_BUCKETS, type ReceivableBucket, type ReceivableRow, type ReceivablesView, type SupplierPayableRow } from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { ACCOUNTS, accountStatement, postJournal } from '../ledger/ledger.service';
import { walletSummaries } from '../ledger/ledger-views';

/**
 * Supplier payables and agency receivables (3.5), both read from the ledger.
 *
 * A supplier's payable grows with each ticket issued (Cr SUPPLIER_PAYABLE) and falls when we pay it
 * (SUPPLIER_PAYMENT: Dr SUPPLIER_PAYABLE, Cr BANK). Paying ahead (a prepaid deposit) takes it below zero.
 * An agency owes us when its wallet is below zero (credit in use).
 */

const p2 = (n: number) => Math.round(n * 100) / 100;

export async function supplierPayables(): Promise<SupplierPayableRow[]> {
  const sups = await db()
    .select({
      id: schema.suppliers.id,
      code: schema.suppliers.code,
      name: schema.suppliers.name,
      productType: schema.suppliers.productType,
      model: schema.supplierProfiles.settlementModel,
      cycle: schema.supplierProfiles.settlementCycle,
      days: schema.supplierProfiles.paymentTermsDays,
      limit: schema.supplierProfiles.creditLimit,
    })
    .from(schema.suppliers)
    .leftJoin(schema.supplierProfiles, eq(schema.supplierProfiles.supplierId, schema.suppliers.id))
    .orderBy(asc(schema.suppliers.name));
  const codes = sups.map((s) => `SUPPLIER_PAYABLE:${s.code}`);
  const accounts = codes.length ? await db().select({ id: schema.ledgerAccounts.id, code: schema.ledgerAccounts.code, balance: schema.ledgerAccounts.cachedBalance }).from(schema.ledgerAccounts).where(inArray(schema.ledgerAccounts.code, codes)) : [];
  const since = new Date(Date.now() - 30 * 86400_000);
  const flows = accounts.length
    ? await db()
        .select({
          accountId: schema.ledgerEntries.accountId,
          issued: sql<number>`coalesce(sum(-${schema.ledgerEntries.amount}) filter (where ${schema.ledgerJournals.kind} = 'BOOKING_TICKETED'), 0)::float`,
          paid: sql<number>`coalesce(sum(${schema.ledgerEntries.amount}) filter (where ${schema.ledgerJournals.kind} = 'SUPPLIER_PAYMENT'), 0)::float`,
        })
        .from(schema.ledgerEntries)
        .innerJoin(schema.ledgerJournals, eq(schema.ledgerJournals.id, schema.ledgerEntries.journalId))
        .where(and(inArray(schema.ledgerEntries.accountId, accounts.map((a) => a.id)), gte(schema.ledgerEntries.createdAt, since)))
        .groupBy(schema.ledgerEntries.accountId)
    : [];
  const last = accounts.length
    ? await db()
        .select({ accountId: schema.ledgerEntries.accountId, at: schema.ledgerEntries.createdAt, amount: schema.ledgerEntries.amount, memo: schema.ledgerEntries.memo })
        .from(schema.ledgerEntries)
        .innerJoin(schema.ledgerJournals, eq(schema.ledgerJournals.id, schema.ledgerEntries.journalId))
        .where(and(inArray(schema.ledgerEntries.accountId, accounts.map((a) => a.id)), eq(schema.ledgerJournals.kind, 'SUPPLIER_PAYMENT')))
        .orderBy(desc(schema.ledgerEntries.createdAt))
    : [];
  const pending = await db()
    .select({ id: schema.approvalRequests.entityId, n: sql<number>`count(*)::int` })
    .from(schema.approvalRequests)
    .where(and(eq(schema.approvalRequests.action, 'finance.supplier.pay'), eq(schema.approvalRequests.status, 'PENDING')))
    .groupBy(schema.approvalRequests.entityId);
  return sups.map((s) => {
    const acc = accounts.find((a) => a.code === `SUPPLIER_PAYABLE:${s.code}`);
    const f = acc ? flows.find((x) => x.accountId === acc.id) : undefined;
    const l = acc ? last.find((x) => x.accountId === acc.id) : undefined;
    return {
      code: s.code,
      name: s.name,
      productType: s.productType,
      payable: p2(-(acc?.balance ?? 0)) || 0,
      issued30d: p2(f?.issued ?? 0),
      paid30d: p2(f?.paid ?? 0),
      lastPayment: l ? { at: l.at.toISOString(), amount: l.amount, bankReference: l.memo } : null,
      terms: { model: s.model, cycle: s.cycle, paymentTermsDays: s.days, creditLimit: s.limit },
      pendingApprovals: Number(pending.find((p) => p.id === s.code)?.n ?? 0),
    };
  });
}

export async function supplierPayable(code: string) {
  const row = (await supplierPayables()).find((s) => s.code === code);
  if (!row) throw new AppError('NOT_FOUND', 'Supplier not found');
  return row;
}

export async function supplierStatement(code: string, from: Date, to: Date) {
  const s = await supplierPayable(code);
  const [acc] = await db().select({ id: schema.ledgerAccounts.id }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, `SUPPLIER_PAYABLE:${code}`));
  const body = acc ? await accountStatement(acc.id, from, to) : { openingBalance: 0, closingBalance: 0, totalIn: 0, totalOut: 0, lines: [] };
  return { supplier: { code: s.code, name: s.name }, from: from.toISOString(), to: to.toISOString(), ...body };
}

export interface SupplierPaymentPayload {
  code: string;
  amount: number;
  bankReference: string;
  paidOn: string;
  note: string | null;
}

/** Dr supplier payable, Cr bank. One payment per (supplier, bank reference): a retry can't pay twice. */
export async function recordSupplierPayment(p: SupplierPaymentPayload, who: { requestedBy: string; approvedBy: string }) {
  const s = await supplierPayable(p.code);
  return db().transaction(async (tx) => {
    const { journal, created } = await postJournal(tx, {
      idempotencyKey: `supplier-payment:${p.code}:${p.bankReference.toUpperCase()}`,
      kind: 'SUPPLIER_PAYMENT',
      description: `Payment to ${s.name}, bank ref ${p.bankReference}, paid ${p.paidOn}${p.note ? `: ${p.note}` : ''}`,
      actor: { type: 'staff', id: who.requestedBy },
      approvedBy: who.approvedBy !== who.requestedBy ? who.approvedBy : null,
      metadata: { supplier: p.code, paidOn: p.paidOn, bankReference: p.bankReference },
      lines: [
        { account: ACCOUNTS.supplierPayable(p.code), amount: p.amount, memo: p.bankReference },
        { account: ACCOUNTS.bank(), amount: -p.amount, memo: `${s.name} ${p.bankReference}` },
      ],
    });
    if (!created) throw new AppError('CONFLICT', `A payment to ${s.name} with bank reference ${p.bankReference} is already recorded (${journal.reference})`);
    return journal;
  });
}

export async function receivables(): Promise<ReceivablesView> {
  const owing = (await walletSummaries()).filter((w) => w.outstanding > 0);
  const now = Date.now();
  const rows: ReceivableRow[] = [];
  for (const w of owing) {
    const [acc] = await db().select({ id: schema.ledgerAccounts.id }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, `AGENCY_WALLET:${w.agencyId}`));
    if (!acc) continue;
    // Walk the wallet's history to find when it last went from ≥ 0 to below zero.
    const entries = await db().select({ at: schema.ledgerEntries.createdAt, amount: schema.ledgerEntries.amount }).from(schema.ledgerEntries).where(eq(schema.ledgerEntries.accountId, acc.id)).orderBy(asc(schema.ledgerEntries.createdAt), asc(schema.ledgerEntries.id));
    let bal = 0;
    let since: Date | null = null;
    for (const e of entries) {
      // Paisa, credit-normal: the wallet balance is minus the sum of its entries.
      const before = bal;
      bal = before - Math.round(e.amount * 100);
      if (before >= 0 && bal < 0) since = e.at;
      if (bal >= 0) since = null;
    }
    const owingSince = since ?? entries.at(-1)?.at ?? new Date();
    const [topup] = await db()
      .select({ at: schema.topupRequests.decidedAt, amount: schema.topupRequests.amount })
      .from(schema.topupRequests)
      .where(and(eq(schema.topupRequests.agencyId, w.agencyId), eq(schema.topupRequests.status, 'APPROVED')))
      .orderBy(desc(schema.topupRequests.decidedAt))
      .limit(1);
    const days = Math.max(0, Math.floor((now - owingSince.getTime()) / 86400_000));
    rows.push({
      agencyId: w.agencyId,
      agencyCode: w.agencyCode,
      agencyName: w.agencyName,
      agencyStatus: w.agencyStatus,
      outstanding: w.outstanding,
      creditLimit: w.creditLimit,
      utilisation: w.creditLimit > 0 ? Math.round((w.outstanding / w.creditLimit) * 1000) / 1000 : null,
      owingSince: owingSince.toISOString(),
      daysOwing: days,
      bucket: receivableBucketOf(days),
      lastTopup: topup?.at ? { at: topup.at.toISOString(), amount: topup.amount } : null,
    });
  }
  rows.sort((a, b) => b.daysOwing - a.daysOwing || b.outstanding - a.outstanding);
  const byBucket = Object.fromEntries(RECEIVABLE_BUCKETS.map((k) => [k, p2(rows.filter((r) => r.bucket === k).reduce((s, r) => s + r.outstanding, 0))])) as Record<ReceivableBucket, number>;
  return { rows, totals: { outstanding: p2(rows.reduce((s, r) => s + r.outstanding, 0)), agencies: rows.length, byBucket } };
}
