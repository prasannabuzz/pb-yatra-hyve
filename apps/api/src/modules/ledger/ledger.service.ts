import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { LEDGER_ACCOUNT_INFO, type JournalKind, type LedgerAccountType } from '@yatrahyve/shared';
import type { Db, Tx } from '../../db/client';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { notify, translatable, type Translatable } from '../notifications/notification.service';
import { checkWalletAlerts } from './wallet-alerts';
import { lockWalletChain, walletPosition } from './wallet-position';
import { bookingsMissingInvoices, syncBookingInvoicesSafe } from '../finance/invoices.service';

/**
 * Double-entry ledger. The database guarantees the important parts (migration 0008):
 *  - journals, entries and credit-limit history are append-only;
 *  - every journal's entries sum to zero (deferred constraint trigger, checked at commit);
 *  - an account's cached balance only moves through its entries — a direct UPDATE is rejected.
 * This module decides WHAT to post; amounts are signed (+ debit, − credit) and rounded to paisa.
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newRef = (prefix: string, n = 8) => prefix + Array.from(randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join('');
const paisa = (n: number) => Math.round(n * 100);
const npr = (p: number) => p / 100;

// ---------------------------------------------------------------- accounts

export interface AccountSpec {
  code: string;
  type: LedgerAccountType;
  name: string;
  agencyId?: string | null;
}

export const ACCOUNTS = {
  customerFunds: (): AccountSpec => ({ code: 'CUSTOMER_FUNDS', type: 'CUSTOMER_FUNDS', name: 'Customer funds held' }),
  refundsPayable: (): AccountSpec => ({ code: 'REFUNDS_PAYABLE', type: 'REFUNDS_PAYABLE', name: 'Refunds payable' }),
  platformRevenue: (): AccountSpec => ({ code: 'PLATFORM_REVENUE', type: 'PLATFORM_REVENUE', name: 'YatraHyve revenue' }),
  cancellationSuspense: (): AccountSpec => ({ code: 'CANCELLATION_SUSPENSE', type: 'CANCELLATION_SUSPENSE', name: 'Cancellation suspense (settle with supplier)' }),
  manualAdjustments: (): AccountSpec => ({ code: 'MANUAL_ADJUSTMENTS', type: 'MANUAL_ADJUSTMENTS', name: 'Manual wallet adjustments' }),
  bank: (): AccountSpec => ({ code: 'BANK', type: 'BANK', name: 'Bank account (agency deposits, bank transfers)' }),
  supplierPayable: (supplier: string): AccountSpec => ({ code: `SUPPLIER_PAYABLE:${supplier}`, type: 'SUPPLIER_PAYABLE', name: `Supplier payable — ${supplier}` }),
  gatewayClearing: (gateway: string): AccountSpec => ({ code: `GATEWAY_CLEARING:${gateway}`, type: 'GATEWAY_CLEARING', name: `Gateway clearing — ${gateway}` }),
  gatewayFees: (): AccountSpec => ({ code: 'GATEWAY_FEES', type: 'GATEWAY_FEES', name: 'Payment gateway fees' }),
  promotionalDiscounts: (): AccountSpec => ({ code: 'PROMOTIONAL_DISCOUNTS', type: 'PROMOTIONAL_DISCOUNTS', name: 'Coupon discounts' }),
  fxGainLoss: (): AccountSpec => ({ code: 'FX_GAIN_LOSS', type: 'FX_GAIN_LOSS', name: 'Exchange gain or loss' }),
  agencyWallet: (agencyId: string, label: string): AccountSpec => ({ code: `AGENCY_WALLET:${agencyId}`, type: 'AGENCY_WALLET', name: `Wallet — ${label}`, agencyId }),
};

/** Find or create an account. Creating never touches an existing row (no balance write). */
export async function ensureAccount(tx: Tx | Db, spec: AccountSpec): Promise<string> {
  const [found] = await tx.select({ id: schema.ledgerAccounts.id }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, spec.code));
  if (found) return found.id;
  await tx
    .insert(schema.ledgerAccounts)
    .values({ code: spec.code, type: spec.type, name: spec.name, normalSide: LEDGER_ACCOUNT_INFO[spec.type].normal, agencyId: spec.agencyId ?? null })
    .onConflictDoNothing();
  const [row] = await tx.select({ id: schema.ledgerAccounts.id }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, spec.code));
  return row.id;
}

// ---------------------------------------------------------------- journals

export interface JournalLine {
  account: AccountSpec;
  /** NPR, signed: + debit, − credit. Zero lines are dropped. */
  amount: number;
  memo?: string;
  /** The same movement in a foreign supplier's currency, same sign (6.1). Informational: rupees balance. */
  foreign?: { currency: string; amount: number } | null;
}

export interface JournalInput {
  idempotencyKey: string;
  kind: JournalKind;
  description: string;
  lines: JournalLine[];
  actor: { type: 'staff' | 'agency' | 'system' | 'customer'; id?: string | null };
  approvedBy?: string | null;
  bookingId?: string | null;
  paymentId?: string | null;
  refundId?: string | null;
  agencyId?: string | null;
  topupId?: string | null;
  metadata?: Record<string, unknown>;
}

export type PostedJournal = typeof schema.ledgerJournals.$inferSelect;

/**
 * Post a balanced journal. Idempotent: posting the same `idempotencyKey` again returns the existing
 * journal with `created: false` and changes nothing.
 */
export async function postJournal(tx: Tx, input: JournalInput): Promise<{ journal: PostedJournal; created: boolean }> {
  const [existing] = await tx.select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, input.idempotencyKey));
  if (existing) return { journal: existing, created: false };

  const lines = input.lines.map((l) => ({ ...l, p: paisa(l.amount) })).filter((l) => l.p !== 0);
  if (lines.length < 2) throw new AppError('VALIDATION_ERROR', 'A journal needs at least two non-zero lines');
  const sum = lines.reduce((s, l) => s + l.p, 0);
  if (sum !== 0) throw new Error(`Unbalanced journal ${input.idempotencyKey}: off by ${npr(sum)}`);

  const [journal] = await tx
    .insert(schema.ledgerJournals)
    .values({
      reference: newRef('JN'),
      idempotencyKey: input.idempotencyKey,
      kind: input.kind,
      description: input.description.slice(0, 300),
      bookingId: input.bookingId ?? null,
      paymentId: input.paymentId ?? null,
      refundId: input.refundId ?? null,
      agencyId: input.agencyId ?? null,
      topupId: input.topupId ?? null,
      actorType: input.actor.type,
      actorId: input.actor.id ?? null,
      approvedBy: input.approvedBy ?? null,
      metadata: input.metadata ?? null,
    })
    .onConflictDoNothing({ target: schema.ledgerJournals.idempotencyKey })
    .returning();
  if (!journal) {
    // Lost a race with another poster of the same event.
    const [again] = await tx.select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, input.idempotencyKey));
    return { journal: again, created: false };
  }
  for (const l of lines) {
    const accountId = await ensureAccount(tx, l.account);
    const foreign = l.foreign && paisa(l.foreign.amount) !== 0 ? { foreignCurrency: l.foreign.currency, foreignAmount: npr(paisa(l.foreign.amount)) } : {};
    await tx.insert(schema.ledgerEntries).values({ journalId: journal.id, accountId, amount: npr(l.p), memo: l.memo?.slice(0, 200) ?? null, ...foreign });
  }
  // Low-balance and credit alerts (5.5) for every wallet this journal moved.
  for (const agencyId of new Set(lines.filter((l) => l.account.type === 'AGENCY_WALLET' && l.account.agencyId).map((l) => l.account.agencyId!))) {
    await checkWalletAlerts(tx, agencyId);
  }
  return { journal, created: true };
}

// ---------------------------------------------------------------- wallets

async function agencyLabel(tx: Tx | Db, agencyId: string) {
  const [a] = await tx
    .select({ id: schema.agencies.id, code: schema.agencies.code, name: sql<string>`coalesce(${schema.agencies.tradeName}, ${schema.agencies.legalName})`, status: schema.agencies.status })
    .from(schema.agencies)
    .where(eq(schema.agencies.id, agencyId));
  if (!a) throw new AppError('NOT_FOUND', 'Agency not found');
  return a;
}

export async function walletSpec(tx: Tx | Db, agencyId: string): Promise<AccountSpec> {
  const a = await agencyLabel(tx, agencyId);
  return ACCOUNTS.agencyWallet(agencyId, `${a.code} ${a.name}`);
}

export async function creditLimitOf(agencyId: string, d: Tx | Db = db()): Promise<number> {
  const [row] = await d
    .select({ amount: schema.creditLimits.amount })
    .from(schema.creditLimits)
    .where(eq(schema.creditLimits.agencyId, agencyId))
    .orderBy(desc(schema.creditLimits.createdAt), desc(schema.creditLimits.id))
    .limit(1);
  return row?.amount ?? 0;
}

/** Wallet balance in the agency's terms (+ = money held for them). */
export async function walletBalance(agencyId: string, d: Tx | Db = db()): Promise<number> {
  const [acc] = await d.select({ b: schema.ledgerAccounts.cachedBalance }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, `AGENCY_WALLET:${agencyId}`));
  return acc ? -acc.b : 0;
}

/**
 * Take money from an agency wallet for a booking (used by the wallet payment method, 1.7 / Step 5).
 * The wallet row is locked, so two bookings can't both spend the same balance.
 */
export async function debitWalletForBooking(
  tx: Tx,
  input: { agencyId: string; bookingId: string; amount: number; description: string; actor: JournalInput['actor'] },
) {
  if (input.amount <= 0) throw new AppError('VALIDATION_ERROR', 'Amount must be positive');
  const idempotencyKey = `booking:${input.bookingId}:wallet-debit`;
  const [done] = await tx.select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, idempotencyKey));
  if (done) return { journal: done, created: false };
  const wallet = await walletSpec(tx, input.agencyId);
  // Lock this wallet and its parents' (5.6): credit a sub-agent draws also uses its parent's limit.
  await lockWalletChain(tx, input.agencyId);
  const available = paisa((await walletPosition(input.agencyId, tx)).available);
  if (paisa(input.amount) > available) {
    throw new AppError('CONFLICT', `Not enough wallet balance: NPR ${npr(available).toLocaleString('en-IN')} available`, { available: npr(available) });
  }
  return postJournal(tx, {
    idempotencyKey,
    kind: 'WALLET_BOOKING_DEBIT',
    description: input.description,
    agencyId: input.agencyId,
    bookingId: input.bookingId,
    actor: input.actor,
    lines: [
      { account: wallet, amount: input.amount, memo: 'Paid from wallet' },
      { account: ACCOUNTS.customerFunds(), amount: -input.amount },
    ],
  });
}

/** Pay a refund back into an agency wallet instead of a gateway. */
export async function creditWalletForRefund(tx: Tx, input: { agencyId: string; refundId: string; bookingId: string; amount: number; actor: JournalInput['actor'] }) {
  const wallet = await walletSpec(tx, input.agencyId);
  return postJournal(tx, {
    idempotencyKey: `refund:${input.refundId}:paid`,
    kind: 'WALLET_REFUND_CREDIT',
    description: 'Refund credited to wallet',
    agencyId: input.agencyId,
    bookingId: input.bookingId,
    refundId: input.refundId,
    actor: input.actor,
    lines: [
      { account: ACCOUNTS.refundsPayable(), amount: input.amount },
      { account: wallet, amount: -input.amount, memo: 'Refund' },
    ],
  });
}

/** Email the agency about a wallet movement (in the posting transaction). */
export async function notifyWallet(tx: Tx, agencyId: string, input: { what: string | Translatable; amount: number; reference: string; note?: string | null; dedupeKey: string }) {
  const [a] = await tx.select().from(schema.agencies).where(eq(schema.agencies.id, agencyId));
  if (!a) return;
  const balance = await walletBalance(agencyId, tx);
  await notify(tx, {
    event: 'WALLET_TRANSACTION',
    to: { email: a.email, phone: a.phone },
    vars: {
      agencyName: a.tradeName ?? a.legalName,
      agencyCode: a.code,
      what: typeof input.what === 'string' ? translatable(input.what) : input.what,
      amount: `NPR ${input.amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
      balance: `NPR ${balance.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
      reference: input.reference,
      note: input.note ?? '',
    },
    dedupeKey: input.dedupeKey,
    agencyId,
  });
}

export interface AdjustmentPayload {
  /** Generated when requested; makes the adjustment post exactly once. */
  requestId: string;
  agencyId: string;
  /** CREDIT adds money to the wallet, DEBIT takes it away. */
  direction: 'CREDIT' | 'DEBIT';
  amount: number;
  reason: string;
}

export async function postAdjustment(p: AdjustmentPayload, who: { requestedBy: string; approvedBy: string }) {
  return db().transaction(async (tx) => {
    const wallet = await walletSpec(tx, p.agencyId);
    const signed = p.direction === 'CREDIT' ? -p.amount : p.amount; // credit to the wallet = negative entry
    const posted = await postJournal(tx, {
      idempotencyKey: `adjustment:${p.requestId}`,
      kind: 'WALLET_ADJUSTMENT',
      description: `Manual ${p.direction === 'CREDIT' ? 'credit' : 'debit'}: ${p.reason}`,
      agencyId: p.agencyId,
      actor: { type: 'staff', id: who.requestedBy },
      approvedBy: who.approvedBy === who.requestedBy ? null : who.approvedBy,
      metadata: { reason: p.reason, direction: p.direction },
      lines: [
        { account: wallet, amount: signed, memo: p.reason },
        { account: ACCOUNTS.manualAdjustments(), amount: -signed },
      ],
    });
    if (posted.created) {
      await notifyWallet(tx, p.agencyId, { what: p.direction === 'CREDIT' ? 'Manual credit' : 'Manual debit', amount: p.amount, reference: posted.journal.reference, note: p.reason, dedupeKey: `journal:${posted.journal.id}` });
    }
    return posted;
  });
}

export interface CreditLimitPayload {
  agencyId: string;
  amount: number;
  reason: string;
}

export async function setCreditLimit(p: CreditLimitPayload, who: { requestedBy: string; approvedBy: string }) {
  await agencyLabel(db(), p.agencyId);
  const [row] = await db()
    .insert(schema.creditLimits)
    .values({ agencyId: p.agencyId, amount: p.amount, reason: p.reason, requestedBy: who.requestedBy, approvedBy: who.approvedBy === who.requestedBy ? null : who.approvedBy })
    .returning();
  await db().transaction((tx) => checkWalletAlerts(tx, p.agencyId));
  return row;
}

// ---------------------------------------------------------------- top-ups

export async function requestTopup(input: {
  agencyId: string;
  amount: number;
  method: string;
  bankReference: string;
  depositedAt: Date | null;
  note: string | null;
  by: { agencyUserId?: string; staffId?: string };
  purpose?: 'TOPUP' | 'REPAYMENT';
}) {
  const a = await agencyLabel(db(), input.agencyId);
  if (a.status !== 'APPROVED') throw new AppError('CONFLICT', 'Only approved agencies can top up');
  try {
    const [t] = await db()
      .insert(schema.topupRequests)
      .values({
        reference: newRef('TU'),
        agencyId: input.agencyId,
        amount: input.amount,
        method: input.method,
        bankReference: input.bankReference,
        depositedAt: input.depositedAt,
        note: input.note,
        requestedByAgencyUser: input.by.agencyUserId ?? null,
        requestedByStaff: input.by.staffId ?? null,
        purpose: input.purpose ?? 'TOPUP',
      })
      .returning();
    return t;
  } catch (e) {
    if (String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message).match(/topup_requests_deposit_uq|duplicate key/)) {
      throw new AppError('CONFLICT', 'This deposit reference has already been submitted');
    }
    throw e;
  }
}

/** Finance verifies the deposit against the bank statement, then the wallet is credited. */
export async function decideTopup(topupId: string, approve: boolean, staffId: string, note: string | null) {
  return db().transaction(async (tx) => {
    const [t] = await tx.select().from(schema.topupRequests).where(eq(schema.topupRequests.id, topupId)).for('update');
    if (!t) throw new AppError('NOT_FOUND', 'Top-up not found');
    if (t.status !== 'PENDING') throw new AppError('CONFLICT', `This top-up is already ${t.status.toLowerCase()}`);
    if (t.requestedByStaff === staffId) throw new AppError('FORBIDDEN', 'You recorded this top-up, so someone else must verify it');
    if (!approve && !note) throw new AppError('VALIDATION_ERROR', 'Give a reason for rejecting');
    let journalId: string | null = null;
    if (approve) {
      const wallet = await walletSpec(tx, t.agencyId);
      const { journal } = await postJournal(tx, {
        idempotencyKey: `topup:${t.id}`,
        kind: 'WALLET_TOPUP',
        description: `${t.purpose === 'REPAYMENT' ? 'Credit repayment' : 'Top-up'} ${t.reference} (${t.method.toLowerCase().replace('_', ' ')} ${t.bankReference})`,
        agencyId: t.agencyId,
        topupId: t.id,
        actor: t.requestedByStaff ? { type: 'staff', id: t.requestedByStaff } : { type: 'agency', id: t.requestedByAgencyUser },
        approvedBy: staffId,
        lines: [
          { account: ACCOUNTS.bank(), amount: t.amount, memo: t.bankReference },
          { account: wallet, amount: -t.amount, memo: `Top-up ${t.reference}` },
        ],
      });
      journalId = journal.id;
    }
    const [done] = await tx
      .update(schema.topupRequests)
      .set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: staffId, decidedAt: new Date(), decisionNote: note, journalId, updatedAt: new Date() })
      .where(and(eq(schema.topupRequests.id, topupId), eq(schema.topupRequests.status, 'PENDING')))
      .returning();
    await notifyWallet(tx, t.agencyId, {
      what: approve ? (t.purpose === 'REPAYMENT' ? 'Repayment credited' : 'Top-up credited') : t.purpose === 'REPAYMENT' ? 'Repayment rejected' : 'Top-up rejected',
      amount: t.amount,
      reference: t.reference,
      note: approve ? `Deposit ${t.bankReference}` : `Deposit ${t.bankReference} was not credited: ${note}`,
      dedupeKey: `topup:${t.id}:${approve ? 'approved' : 'rejected'}`,
    });
    return done;
  });
}

export async function cancelTopup(topupId: string, agencyId: string) {
  const [t] = await db()
    .update(schema.topupRequests)
    .set({ status: 'CANCELLED', updatedAt: new Date() })
    .where(and(eq(schema.topupRequests.id, topupId), eq(schema.topupRequests.agencyId, agencyId), eq(schema.topupRequests.status, 'PENDING')))
    .returning();
  if (!t) throw new AppError('CONFLICT', 'Only a pending top-up can be withdrawn');
  return t;
}

// ---------------------------------------------------------------- statements

export async function walletStatement(agencyId: string, from: Date, to: Date) {
  const a = await agencyLabel(db(), agencyId);
  const [acc] = await db().select({ id: schema.ledgerAccounts.id }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, `AGENCY_WALLET:${agencyId}`));
  const empty = { agency: { id: a.id, code: a.code, name: a.name }, from: from.toISOString(), to: to.toISOString(), openingBalance: 0, closingBalance: 0, totalIn: 0, totalOut: 0, lines: [] };
  if (!acc) return empty;
  return { ...empty, ...(await accountStatement(acc.id, from, to)) };
}

/**
 * Lines of a credit-normal account (wallet, supplier payable) between two instants, with running balance:
 * + money in (the balance grows), − money out.
 */
export async function accountStatement(accountId: string, from: Date, to: Date) {
  const acc = { id: accountId };
  const [{ before }] = await db()
    .select({ before: sql<number>`coalesce(sum(${schema.ledgerEntries.amount}), 0)::float` })
    .from(schema.ledgerEntries)
    .where(and(eq(schema.ledgerEntries.accountId, acc.id), lt(schema.ledgerEntries.createdAt, from)));
  const rows = await db()
    .select({ e: schema.ledgerEntries, j: schema.ledgerJournals, ref: schema.bookings.reference })
    .from(schema.ledgerEntries)
    .innerJoin(schema.ledgerJournals, eq(schema.ledgerJournals.id, schema.ledgerEntries.journalId))
    .leftJoin(schema.bookings, eq(schema.bookings.id, schema.ledgerJournals.bookingId))
    .where(and(eq(schema.ledgerEntries.accountId, acc.id), gte(schema.ledgerEntries.createdAt, from), lt(schema.ledgerEntries.createdAt, to)))
    .orderBy(asc(schema.ledgerEntries.createdAt), asc(schema.ledgerJournals.reference));
  let running = paisa(-before);
  let tin = 0;
  let tout = 0;
  const lines = rows.map(({ e, j, ref }) => {
    const amt = -paisa(e.amount);
    running += amt;
    if (amt > 0) tin += amt;
    else tout -= amt;
    return { date: e.createdAt.toISOString(), journalReference: j.reference, kind: j.kind as JournalKind, description: j.description, bookingReference: ref, amount: npr(amt), balance: npr(running) };
  });
  return { openingBalance: npr(paisa(-before)), closingBalance: npr(running), totalIn: npr(tin), totalOut: npr(tout), lines };
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  // Neutralise spreadsheet formulas and quote everything.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** Nepal time (UTC+05:45) as "YYYY-MM-DD HH:mm", or just the date. */
export const nepalTime = (iso: string | Date, dateOnly = false) => {
  const t = new Date(new Date(iso).getTime() + 345 * 60_000).toISOString();
  return dateOnly ? t.slice(0, 10) : `${t.slice(0, 10)} ${t.slice(11, 16)}`;
};
/** The statement period as inclusive Nepal dates. */
export const statementDates = (s: { from: string; to: string }) => ({ from: nepalTime(s.from, true), to: nepalTime(new Date(new Date(s.to).getTime() - 1), true) });

export function statementCsv(s: Awaited<ReturnType<typeof walletStatement>>): string {
  return statementCsvOf(`Wallet statement — ${s.agency.code} ${s.agency.name}`, s);
}

type StatementLike = { from: string; to: string; openingBalance: number; closingBalance: number; lines: { date: string; journalReference: string; kind: string; description: string; bookingReference: string | null; amount: number; balance: number }[] };

export function statementCsvOf(title: string, s: StatementLike, labels = { in: 'In (NPR)', out: 'Out (NPR)' }): string {
  const p = statementDates(s);
  const head = ['Date (Nepal time)', 'Reference', 'Type', 'Description', 'Booking', labels.in, labels.out, 'Balance (NPR)'];
  const out = [
    [title],
    [`Period`, p.from, p.to],
    [`Opening balance`, s.openingBalance.toFixed(2)],
    [],
    head,
    ...s.lines.map((l) => [nepalTime(l.date), l.journalReference, l.kind, l.description, l.bookingReference ?? '', l.amount > 0 ? l.amount.toFixed(2) : '', l.amount < 0 ? (-l.amount).toFixed(2) : '', l.balance.toFixed(2)]),
    [],
    [`Closing balance`, s.closingBalance.toFixed(2)],
  ];
  return out.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- booking postings

/**
 * Post every ledger journal a booking's history implies and that is missing. Idempotent and safe to run
 * any number of times; it is called right after each money event commits, and by the reconciliation job
 * to repair anything a crash left behind.
 *
 *   payment captured   Dr gateway clearing           Cr customer funds
 *   ticket issued      Dr customer funds (total)     Cr supplier payable (net) · Cr revenue · Cr agency wallet (commission, B2B)
 *                      Dr coupon discounts (a coupon's part, 4.1; revenue is then credited before the coupon)
 *   refund approved    Dr customer funds, or cancellation suspense when the ticket was already issued · Cr refunds payable
 *   commission back    Dr agency wallet (the commission credited at ticketing) · Cr revenue: once, when the first
 *                      refund of an issued B2B ticket is approved (5.2). The sale is undone, so the commission is too.
 *   refund paid out    Dr refunds payable            Cr gateway clearing
 */
/** Where money from a payment method lands. */
const receivingAccount = (gateway: string): AccountSpec => (gateway === 'bank_transfer' ? ACCOUNTS.bank() : ACCOUNTS.gatewayClearing(gateway));

export async function syncBookingLedger(bookingId: string): Promise<number> {
  const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.id, bookingId));
  if (!b) return 0;
  let posted = 0;
  const post = async (input: JournalInput) => {
    const r = await db().transaction((tx) => postJournal(tx, input));
    if (r.created) posted++;
  };
  const system = { type: 'system' as const };

  const pays = await db()
    .select()
    .from(schema.payments)
    .where(and(eq(schema.payments.bookingId, b.id), inArray(schema.payments.status, ['SUCCESS', 'REFUNDED'])));
  for (const p of pays) {
    if (p.verifiedAmount == null || p.verifiedAmount <= 0) continue;
    // A wallet payment's money moved in the wallet debit journal posted with the payment (1.7).
    if (p.gateway === 'wallet') continue;
    await post({
      idempotencyKey: `payment:${p.id}:captured`,
      kind: 'PAYMENT_CAPTURED',
      description: `Payment ${p.merchantReference} via ${p.gateway} for ${b.reference}`,
      bookingId: b.id,
      paymentId: p.id,
      agencyId: b.agencyId,
      actor: system,
      lines: [
        { account: receivingAccount(p.gateway), amount: p.verifiedAmount, memo: p.gateway === 'bank_transfer' ? (p.gatewayReference ?? undefined) : undefined },
        { account: ACCOUNTS.customerFunds(), amount: -p.verifiedAmount, memo: b.reference },
      ],
    });
  }

  const [ticketed] = await db()
    .select({ at: schema.bookingStatusHistory.createdAt })
    .from(schema.bookingStatusHistory)
    .where(and(eq(schema.bookingStatusHistory.bookingId, b.id), eq(schema.bookingStatusHistory.toStatus, 'TICKETED')))
    .limit(1);
  // Who earns on the sale: the agency on its own (B2B) booking, or the storefront's agency (7.6), which also earns the
  // markup its customer paid YatraHyve with the price. Both are credited to its wallet when the ticket is issued.
  const storefrontAgency = b.channel === 'B2B2C' && b.storefrontId ? await storefrontAgencyOf(b.storefrontId) : null;
  const earnerId = b.channel === 'B2B' && b.agencyId ? b.agencyId : storefrontAgency;
  const commissionP = earnerId ? paisa(b.agencyCommissionTotal) : 0;
  const markupP = storefrontAgency ? paisa(b.agencyMarkupTotal) : 0;
  const earnedP = commissionP + markupP;
  if (ticketed) {
    const totalP = paisa(b.totalAmount);
    const netP = paisa(b.netFareTotal);
    const couponP = paisa(b.couponDiscountTotal);
    const revenueP = totalP + couponP - netP - earnedP;
    const lines: JournalLine[] = [
      { account: ACCOUNTS.customerFunds(), amount: npr(totalP), memo: b.reference },
      ...(couponP > 0 ? [{ account: ACCOUNTS.promotionalDiscounts(), amount: npr(couponP), memo: `Coupon ${b.couponCode ?? ''} ${b.reference}`.replace('  ', ' ') }] : []),
      {
        account: ACCOUNTS.supplierPayable(b.provider),
        amount: -npr(netP),
        memo: `${b.reference} net fare`,
        // A foreign-currency supplier (6.1): we owe its own amount; the rupees are at the quote's rate.
        foreign: b.supplierCurrency && b.supplierAmount != null ? { currency: b.supplierCurrency, amount: -b.supplierAmount } : null,
      },
      { account: ACCOUNTS.platformRevenue(), amount: -npr(revenueP), memo: b.reference },
    ];
    if (earnedP > 0) lines.push({ account: await walletSpec(db(), earnerId!), amount: -npr(earnedP), memo: storefrontAgency ? `Storefront earnings ${b.reference}` : `Commission ${b.reference}` });
    // A sub-agent's parent takes its share of the commission in the same transaction (5.6), at the share in force
    // when the ticket is issued. Never posted later for a ticket journal that already exists. (Not on storefront sales.)
    const share = commissionP > 0 && !storefrontAgency ? await parentShareOf(b.agencyId!, commissionP) : null;
    const r = await db().transaction(async (tx) => {
      const t = await postJournal(tx, {
        idempotencyKey: `booking:${b.id}:ticketed`,
        kind: 'BOOKING_TICKETED',
        description: `Ticket issued for ${b.reference}`,
        bookingId: b.id,
        agencyId: earnerId ?? b.agencyId,
        actor: system,
        metadata: {
          netFare: npr(netP),
          revenue: npr(revenueP),
          agencyCommission: npr(commissionP),
          ...(storefrontAgency ? { storefrontId: b.storefrontId, agencyMarkup: npr(markupP) } : {}),
          ...(couponP > 0 ? { coupon: b.couponCode, couponDiscount: npr(couponP) } : {}),
          ...(b.supplierCurrency ? { supplierCurrency: b.supplierCurrency, supplierAmount: b.supplierAmount, fxRate: b.fxRate } : {}),
        },
        lines,
      });
      if (t.created && share) {
        await postJournal(tx, {
          idempotencyKey: `booking:${b.id}:commission-share`,
          kind: 'COMMISSION_SHARE',
          description: `Commission share for ${b.reference}: ${share.percent}% to ${share.parentCode}`,
          bookingId: b.id,
          agencyId: b.agencyId,
          actor: system,
          metadata: { parentAgencyId: share.parentId, percent: share.percent, parentShare: npr(share.p), agencyCommission: npr(commissionP) },
          lines: [
            { account: await walletSpec(tx, b.agencyId!), amount: npr(share.p), memo: `Commission share ${b.reference}` },
            { account: await walletSpec(tx, share.parentId), amount: -npr(share.p), memo: `Commission share ${b.reference} (${share.agencyCode})` },
          ],
        });
      }
      return t;
    });
    if (r.created) posted++;
  }

  // The payment the ticket consumed. Refunds of OTHER payments (duplicates) come straight from customer funds.
  const consumed = ticketed ? pays.find((p) => p.status === 'SUCCESS')?.id : undefined;
  const refunds = await db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, b.id)).orderBy(asc(schema.refunds.createdAt));
  for (const r of refunds) {
    // Only approved refunds reach the ledger (3.5): REQUESTED is still waiting for Finance.
    if (r.status === 'REJECTED' || r.status === 'REQUESTED') continue;
    const fromTicket = !!consumed && r.paymentId === consumed;
    await post({
      idempotencyKey: `refund:${r.id}:queued`,
      kind: 'REFUND_QUEUED',
      description: `Refund for ${b.reference}${r.reason ? `: ${r.reason}` : ''}`,
      bookingId: b.id,
      refundId: r.id,
      paymentId: r.paymentId,
      agencyId: b.agencyId,
      actor: system,
      lines: [
        { account: fromTicket ? ACCOUNTS.cancellationSuspense() : ACCOUNTS.customerFunds(), amount: r.amount, memo: b.reference },
        { account: ACCOUNTS.refundsPayable(), amount: -r.amount, memo: b.reference },
      ],
    });
    // Refunding an issued agency ticket takes back the commission it earned, once per booking, whatever the
    // refund amount: a cancellation with charges still undoes the sale. Posted with the first approved refund.
    if (fromTicket && earnedP > 0) {
      const rev = await db().transaction(async (tx) => {
        const c = await postJournal(tx, {
          idempotencyKey: `booking:${b.id}:commission-reversed`,
          kind: 'COMMISSION_REVERSED',
          description: storefrontAgency ? `Storefront earnings reversed for ${b.reference} (refunded)` : `Commission reversed for ${b.reference} (refunded)`,
          bookingId: b.id,
          refundId: r.id,
          agencyId: earnerId,
          actor: system,
          metadata: { agencyCommission: npr(commissionP), ...(storefrontAgency ? { storefrontId: b.storefrontId, agencyMarkup: npr(markupP) } : {}) },
          lines: [
            { account: await walletSpec(tx, earnerId!), amount: npr(earnedP), memo: storefrontAgency ? `Storefront earnings reversed ${b.reference}` : `Commission reversed ${b.reference}` },
            { account: ACCOUNTS.platformRevenue(), amount: -npr(earnedP), memo: b.reference },
          ],
        });
        // The parent gives back the share it took (5.6), so the sub-agent ends where it started.
        const [shared] = c.created ? await tx.select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${b.id}:commission-share`)) : [];
        const m = shared?.metadata as { parentAgencyId?: string; parentShare?: number; percent?: number } | null | undefined;
        if (m?.parentAgencyId && m.parentShare) {
          await postJournal(tx, {
            idempotencyKey: `booking:${b.id}:commission-share-reversed`,
            kind: 'COMMISSION_SHARE_REVERSED',
            description: `Commission share reversed for ${b.reference} (refunded)`,
            bookingId: b.id,
            refundId: r.id,
            agencyId: b.agencyId,
            actor: system,
            metadata: { parentAgencyId: m.parentAgencyId, percent: m.percent, parentShare: m.parentShare },
            lines: [
              { account: await walletSpec(tx, m.parentAgencyId), amount: m.parentShare, memo: `Commission share reversed ${b.reference}` },
              { account: await walletSpec(tx, b.agencyId!), amount: -m.parentShare, memo: `Commission share returned ${b.reference}` },
            ],
          });
        }
        return c;
      });
      if (rev.created) posted++;
    }
    if (r.status === 'PROCESSED') {
      const gw = pays.find((p) => p.id === r.paymentId)?.gateway ?? 'unknown';
      const toWallet = gw === 'wallet' && !!b.agencyId;
      await post({
        idempotencyKey: `refund:${r.id}:paid`,
        kind: toWallet ? 'WALLET_REFUND_CREDIT' : 'REFUND_PAID',
        description: `Refund paid out for ${b.reference}${r.gatewayReference ? ` (${r.gatewayReference})` : ''}`,
        bookingId: b.id,
        refundId: r.id,
        paymentId: r.paymentId,
        agencyId: b.agencyId,
        actor: r.processedBy ? { type: 'staff', id: r.processedBy } : system,
        lines: [
          { account: ACCOUNTS.refundsPayable(), amount: r.amount, memo: b.reference },
          // Wallet payments are refunded to the wallet; bank transfers from the bank account; gateways via clearing.
          { account: toWallet ? await walletSpec(db(), b.agencyId!) : receivingAccount(gw), amount: -r.amount, memo: toWallet ? 'Refund' : (r.gatewayReference ?? undefined) },
        ],
      });
    }
  }
  return posted;
}

/** The agency a storefront belongs to (7.6). */
async function storefrontAgencyOf(storefrontId: string): Promise<string | null> {
  const [sf] = await db().select({ agencyId: schema.agencyStorefronts.agencyId }).from(schema.agencyStorefronts).where(eq(schema.agencyStorefronts.id, storefrontId));
  return sf?.agencyId ?? null;
}

/** The parent's share of a sub-agent's commission (paisa), or null when there is none. */
async function parentShareOf(agencyId: string, commissionP: number) {
  const [a] = await db()
    .select({ code: schema.agencies.code, parentId: schema.agencies.parentAgencyId, percent: schema.subAgentSettings.commissionSharePercent })
    .from(schema.agencies)
    .leftJoin(schema.subAgentSettings, eq(schema.subAgentSettings.agencyId, schema.agencies.id))
    .where(eq(schema.agencies.id, agencyId));
  if (!a?.parentId || !a.percent) return null;
  const p = Math.round((commissionP * a.percent) / 100);
  if (p <= 0) return null;
  const [parent] = await db().select({ code: schema.agencies.code }).from(schema.agencies).where(eq(schema.agencies.id, a.parentId));
  return { parentId: a.parentId, parentCode: parent?.code ?? '', agencyCode: a.code, percent: a.percent, p };
}

/** Never throws: a ledger problem must not break a booking. The reconciliation job repairs gaps. */
export async function syncBookingLedgerSafe(bookingId: string): Promise<void> {
  try {
    await syncBookingLedger(bookingId);
  } catch (e) {
    logger.error({ err: e, bookingId }, 'Ledger posting failed; the reconciliation job will retry');
  }
  // Invoices and credit notes follow the same events (3.5).
  await syncBookingInvoicesSafe(bookingId);
}

// ---------------------------------------------------------------- reconciliation

/** Bookings whose money events have no journal yet. */
async function bookingsMissingJournals(): Promise<string[]> {
  const rows = await db().execute<{ id: string }>(sql`
    select distinct booking_id as id from (
      select p.booking_id from payments p
        where p.status in ('SUCCESS','REFUNDED') and p.verified_amount > 0
          and not exists (select 1 from ledger_journals j where j.idempotency_key = 'payment:' || p.id || ':captured')
      union
      select h.booking_id from booking_status_history h
        where h.to_status = 'TICKETED'
          and not exists (select 1 from ledger_journals j where j.idempotency_key = 'booking:' || h.booking_id || ':ticketed')
      union
      select r.booking_id from refunds r
        where r.status in ('PENDING','PROCESSED')
          and (not exists (select 1 from ledger_journals j where j.idempotency_key = 'refund:' || r.id || ':queued')
               or (r.status = 'PROCESSED' and not exists (select 1 from ledger_journals j where j.idempotency_key = 'refund:' || r.id || ':paid')))
      union
      select b.id from bookings b
        where ((b.channel = 'B2B' and b.agency_id is not null and b.agency_commission_total > 0)
               or (b.channel = 'B2B2C' and b.agency_commission_total + b.agency_markup_total > 0))
          and exists (select 1 from ledger_journals j where j.idempotency_key = 'booking:' || b.id || ':ticketed')
          and exists (select 1 from ledger_journals j where j.kind = 'REFUND_QUEUED' and j.booking_id = b.id
                        and exists (select 1 from ledger_entries e join ledger_accounts a on a.id = e.account_id
                                    where e.journal_id = j.id and a.type = 'CANCELLATION_SUSPENSE'))
          and not exists (select 1 from ledger_journals j where j.idempotency_key = 'booking:' || b.id || ':commission-reversed')
    ) x`);
  return ((rows as unknown as { rows?: { id: string }[] }).rows ?? (rows as unknown as { id: string }[])).map((r) => r.id);
}

/**
 * Verify the ledger: post missing booking journals, then compare every account's cached balance with
 * the sum of its entries and look for unbalanced journals. The result is stored and shown in Operations.
 */
export async function runLedgerCheck() {
  let posted = 0;
  for (const id of await bookingsMissingJournals()) {
    try {
      posted += await syncBookingLedger(id);
    } catch (e) {
      logger.error({ err: e, bookingId: id }, 'Ledger backfill failed for booking');
    }
  }
  for (const id of await bookingsMissingInvoices()) await syncBookingInvoicesSafe(id);
  const accounts = await db()
    .select({
      code: schema.ledgerAccounts.code,
      cached: schema.ledgerAccounts.cachedBalance,
      computed: sql<number>`coalesce((select sum(e.amount) from ledger_entries e where e.account_id = ledger_accounts.id), 0)::float`,
    })
    .from(schema.ledgerAccounts);
  const mismatches = accounts.filter((a) => paisa(a.cached) !== paisa(a.computed)).map((a) => ({ code: a.code, cached: a.cached, computed: a.computed }));
  const [{ n }] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(sql`(select journal_id from ledger_entries group by journal_id having sum(amount) <> 0) u`);
  const ok = mismatches.length === 0 && n === 0;
  if (!ok) logger.error({ mismatches, unbalancedJournals: n }, 'LEDGER CHECK FAILED');
  const [row] = await db()
    .insert(schema.ledgerChecks)
    .values({ ok, accountsChecked: accounts.length, mismatches, unbalancedJournals: n, posted })
    .returning();
  // Keep 90 days of results.
  await db().delete(schema.ledgerChecks).where(lt(schema.ledgerChecks.ranAt, new Date(Date.now() - 90 * 86400_000)));
  return row;
}
