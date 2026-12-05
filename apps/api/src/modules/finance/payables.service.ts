import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { receivableBucketOf, RECEIVABLE_BUCKETS, type ReceivableBucket, type ReceivableRow, type ReceivablesView, type SupplierPayableRow } from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { ACCOUNTS, accountStatement, ensureAccount, postJournal, type JournalLine } from '../ledger/ledger.service';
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
      currency: schema.supplierProfiles.settlementCurrency,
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
  // What we owe in each foreign supplier's own currency (6.1): the sum of its payable lines' foreign amounts.
  const foreign = accounts.length
    ? await db()
        .select({ accountId: schema.ledgerEntries.accountId, currency: schema.ledgerEntries.foreignCurrency, amount: sql<number>`coalesce(sum(${schema.ledgerEntries.foreignAmount}), 0)::float` })
        .from(schema.ledgerEntries)
        .where(and(inArray(schema.ledgerEntries.accountId, accounts.map((a) => a.id)), sql`${schema.ledgerEntries.foreignCurrency} is not null`))
        .groupBy(schema.ledgerEntries.accountId, schema.ledgerEntries.foreignCurrency)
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
    const currency = s.currency ?? 'NPR';
    const payable = p2(-(acc?.balance ?? 0)) || 0;
    const owedForeign = currency === 'NPR' ? 0 : p2(-(foreign.find((x) => acc && x.accountId === acc.id && x.currency === currency)?.amount ?? 0)) || 0;
    return {
      code: s.code,
      name: s.name,
      productType: s.productType,
      payable,
      issued30d: p2(f?.issued ?? 0),
      paid30d: p2(f?.paid ?? 0),
      lastPayment: l ? { at: l.at.toISOString(), amount: l.amount, bankReference: l.memo } : null,
      terms: { model: s.model, cycle: s.cycle, paymentTermsDays: s.days, creditLimit: s.limit },
      pendingApprovals: Number(pending.find((p) => p.id === s.code)?.n ?? 0),
      currency,
      foreign: currency === 'NPR' ? null : { payable: owedForeign, bookedRate: owedForeign > 0 && payable > 0 ? Math.round((payable / owedForeign) * 10000) / 10000 : null },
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
  /** Rupees that left our bank. */
  amount: number;
  /** For a foreign-currency supplier (6.1): what the supplier received, in its currency. */
  foreignAmount?: number | null;
  bankReference: string;
  paidOn: string;
  note: string | null;
}

/**
 * How a foreign-currency payment clears the payable (6.1). The payable holds rupees at the rates the bookings
 * were quoted at; paying `foreignAmount` clears that share of the rupee balance (the average booked rate). Paying
 * more than is owed (a deposit) is valued at the payment's own rate. What the bank paid beyond the rupees cleared
 * is an exchange loss; less is a gain.
 */
export function foreignSettlement(owed: { npr: number; foreign: number }, paid: { npr: number; foreign: number }) {
  const covered = owed.foreign > 0 && owed.npr > 0 ? Math.min(paid.foreign, owed.foreign) : 0;
  const fromBalance = covered > 0 ? p2((owed.npr * covered) / owed.foreign) : 0;
  const extra = paid.foreign - covered;
  const atPaymentRate = extra > 0 ? p2((paid.npr * extra) / paid.foreign) : 0;
  const cleared = p2(fromBalance + atPaymentRate);
  return { cleared, fxLoss: p2(paid.npr - cleared) };
}

/** Dr supplier payable, Cr bank. One payment per (supplier, bank reference): a retry can't pay twice. */
export async function recordSupplierPayment(p: SupplierPaymentPayload, who: { requestedBy: string; approvedBy: string }) {
  const s = await supplierPayable(p.code);
  const foreignSupplier = s.currency !== 'NPR';
  if (foreignSupplier && !(p.foreignAmount && p.foreignAmount > 0)) throw new AppError('VALIDATION_ERROR', `${s.name} is paid in ${s.currency}: give the amount in ${s.currency} as well`);
  if (!foreignSupplier && p.foreignAmount) throw new AppError('VALIDATION_ERROR', `${s.name} is paid in rupees`);
  return db().transaction(async (tx) => {
    let lines: JournalLine[] = [
      { account: ACCOUNTS.supplierPayable(p.code), amount: p.amount, memo: p.bankReference },
      { account: ACCOUNTS.bank(), amount: -p.amount, memo: `${s.name} ${p.bankReference}` },
    ];
    let fx: Record<string, unknown> = {};
    if (foreignSupplier) {
      // Read the balance under a lock so two payments can't both clear the same rupees.
      const accId = await ensureAccount(tx, ACCOUNTS.supplierPayable(p.code));
      const [acc] = await tx.select({ balance: schema.ledgerAccounts.cachedBalance }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.id, accId)).for('update');
      const [f] = await tx
        .select({ amount: sql<number>`coalesce(sum(${schema.ledgerEntries.foreignAmount}), 0)::float` })
        .from(schema.ledgerEntries)
        .where(and(eq(schema.ledgerEntries.accountId, accId), eq(schema.ledgerEntries.foreignCurrency, s.currency)));
      const owed = { npr: p2(-acc.balance), foreign: p2(-(f?.amount ?? 0)) };
      const { cleared, fxLoss } = foreignSettlement(owed, { npr: p.amount, foreign: p.foreignAmount! });
      lines = [
        { account: ACCOUNTS.supplierPayable(p.code), amount: cleared, memo: p.bankReference, foreign: { currency: s.currency, amount: p.foreignAmount! } },
        { account: ACCOUNTS.bank(), amount: -p.amount, memo: `${s.name} ${p.bankReference}` },
        { account: ACCOUNTS.fxGainLoss(), amount: fxLoss, memo: `${s.currency} ${p.foreignAmount} to ${s.name}` },
      ];
      fx = { currency: s.currency, foreignAmount: p.foreignAmount, paidRate: Math.round((p.amount / p.foreignAmount!) * 10000) / 10000, cleared, fxLoss };
    }
    const { journal, created } = await postJournal(tx, {
      idempotencyKey: `supplier-payment:${p.code}:${p.bankReference.toUpperCase()}`,
      kind: 'SUPPLIER_PAYMENT',
      description: `Payment to ${s.name}${foreignSupplier ? ` (${s.currency} ${p.foreignAmount})` : ''}, bank ref ${p.bankReference}, paid ${p.paidOn}${p.note ? `: ${p.note}` : ''}`,
      actor: { type: 'staff', id: who.requestedBy },
      approvedBy: who.approvedBy !== who.requestedBy ? who.approvedBy : null,
      metadata: { supplier: p.code, paidOn: p.paidOn, bankReference: p.bankReference, ...fx },
      lines,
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
