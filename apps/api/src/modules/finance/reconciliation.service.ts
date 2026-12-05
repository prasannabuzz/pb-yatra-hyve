import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import {
  readSettlementCsv,
  type GatewayMonitorRow,
  type GatewayReconRow,
  type ReconException,
  type ReconciliationView,
  type SettlementLineMatch,
  type SettlementLineView,
  type SettlementStatus,
  type SettlementView,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { env } from '../../config/env';
import { AppError, isUniqueViolation } from '../../core/errors';
import { ACCOUNTS, newRef, postJournal } from '../ledger/ledger.service';

/**
 * Payment monitoring and reconciliation (3.5).
 *
 * Three views of the same money:
 *  1. payments and refunds in our tables,
 *  2. the ledger's postings for them (PAYMENT_CAPTURED, REFUND_PAID),
 *  3. the gateway's own settlement statement, imported as CSV and posted to the bank.
 * 1 vs 2 is checked here and should always agree (the ledger is derived from 1); 1 vs 3 is what catches
 * a payment the gateway never paid us, or a fee we didn't expect.
 */

/** Gateways that settle to our bank in batches. Bank transfers land in the bank directly; wallet payments never leave the ledger. */
const SETTLES_IN_BATCHES = (gw: string) => gw !== 'bank_transfer' && gw !== 'wallet';
const p2 = (n: number) => Math.round(n * 100) / 100;
const rowsOf = <T>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[]));
/** Raw queries may return timestamps as strings; give every row a real Date. */
const withDates = <T extends { at: unknown }>(rows: T[]) => rows.map((x) => ({ ...x, at: new Date(x.at as string) }));

export async function reconciliation(from: Date, to: Date): Promise<ReconciliationView> {
  const e = env();
  const stuckBefore = new Date(Date.now() - e.PAYMENT_STUCK_MINUTES * 60_000);
  const settleBefore = new Date(Date.now() - e.GATEWAY_SETTLE_DAYS * 86400_000);

  // ---- monitor: last 24 hours by gateway
  const since = new Date(Date.now() - 86400_000);
  const mon = await db()
    .select({
      gateway: schema.payments.gateway,
      initiated: sql<number>`count(*)::int`,
      succeeded: sql<number>`count(*) filter (where ${schema.payments.status} in ('SUCCESS','REFUNDED'))::int`,
      failed: sql<number>`count(*) filter (where ${schema.payments.status} = 'FAILED')::int`,
      pending: sql<number>`count(*) filter (where ${schema.payments.status} = 'PENDING')::int`,
      collected: sql<number>`coalesce(sum(${schema.payments.verifiedAmount}) filter (where ${schema.payments.status} in ('SUCCESS','REFUNDED')), 0)::float`,
    })
    .from(schema.payments)
    .where(gte(schema.payments.createdAt, since))
    .groupBy(schema.payments.gateway);
  const stuck = await db()
    .select({ gateway: schema.payments.gateway, n: sql<number>`count(*)::int` })
    .from(schema.payments)
    .where(and(eq(schema.payments.status, 'PENDING'), lt(schema.payments.createdAt, stuckBefore), sql`${schema.payments.gateway} not in ('bank_transfer','wallet')`))
    .groupBy(schema.payments.gateway);
  const monitor: GatewayMonitorRow[] = mon.map((m) => ({
    gateway: m.gateway,
    initiated: m.initiated,
    succeeded: m.succeeded,
    failed: m.failed,
    pending: m.pending,
    successRate: m.succeeded + m.failed ? m.succeeded / (m.succeeded + m.failed) : null,
    collected: m.collected,
    stuck: stuck.find((s) => s.gateway === m.gateway)?.n ?? 0,
  }));
  for (const s of stuck) if (!monitor.some((m) => m.gateway === s.gateway)) monitor.push({ gateway: s.gateway, initiated: 0, succeeded: 0, failed: 0, pending: 0, successRate: null, collected: 0, stuck: s.n });

  // ---- payments vs ledger, period by verification time
  const caps = withDates(rowsOf<{ gateway: string; id: string; ref: string; mref: string; amount: number; at: Date; ledger: number | null }>(
    await db().execute(sql`
      select p.gateway, p.id, b.reference as ref, p.merchant_reference as mref, p.verified_amount::float as amount, p.verified_at as at,
        (select sum(e.amount)::float from ledger_journals j join ledger_entries e on e.journal_id = j.id
           where j.idempotency_key = 'payment:' || p.id || ':captured' and e.amount > 0) as ledger
      from payments p join bookings b on b.id = p.booking_id
      where p.status in ('SUCCESS','REFUNDED') and p.verified_amount > 0 and p.gateway <> 'wallet'
        and p.verified_at >= ${from} and p.verified_at < ${to}`),
  ));
  const paidRefunds = withDates(rowsOf<{ gateway: string; id: string; ref: string; mref: string | null; amount: number; at: Date; ledger: number | null }>(
    await db().execute(sql`
      select coalesce(p.gateway, 'unknown') as gateway, r.id, b.reference as ref, p.merchant_reference as mref, r.amount::float as amount, r.processed_at as at,
        (select sum(e.amount)::float from ledger_journals j join ledger_entries e on e.journal_id = j.id
           where j.idempotency_key = 'refund:' || r.id || ':paid' and e.amount > 0) as ledger
      from refunds r join bookings b on b.id = r.booking_id left join payments p on p.id = r.payment_id
      where r.status = 'PROCESSED' and coalesce(p.gateway, '') <> 'wallet' and r.processed_at >= ${from} and r.processed_at < ${to}`),
  ));
  const settledRows = await db()
    .select({ gateway: schema.gatewaySettlements.gateway, gross: sql<number>`coalesce(sum(${schema.gatewaySettlements.gross}), 0)::float` })
    .from(schema.gatewaySettlements)
    .where(and(eq(schema.gatewaySettlements.status, 'POSTED'), gte(schema.gatewaySettlements.settlementDate, isoDay(from)), lt(schema.gatewaySettlements.settlementDate, isoDay(to, true))))
    .groupBy(schema.gatewaySettlements.gateway);
  const clearing = await db()
    .select({ code: schema.ledgerAccounts.code, balance: schema.ledgerAccounts.cachedBalance })
    .from(schema.ledgerAccounts)
    .where(eq(schema.ledgerAccounts.type, 'GATEWAY_CLEARING'));
  // Captured payments (any date) that no posted settlement has covered yet.
  const unsettled = withDates(rowsOf<{ gateway: string; id: string; ref: string; mref: string; amount: number; at: Date }>(
    await db().execute(sql`
      select p.gateway, p.id, b.reference as ref, p.merchant_reference as mref, p.verified_amount::float as amount, p.verified_at as at
      from payments p join bookings b on b.id = p.booking_id
      where p.status in ('SUCCESS','REFUNDED') and p.verified_amount > 0 and p.gateway not in ('wallet','bank_transfer')
        and not exists (select 1 from gateway_settlement_lines l join gateway_settlements s on s.id = l.settlement_id
                        where l.payment_id = p.id and l.match = 'MATCHED' and s.status = 'POSTED')`),
  ));

  const gateways = [...new Set([...caps.map((c) => c.gateway), ...paidRefunds.map((r) => r.gateway), ...settledRows.map((s) => s.gateway), ...unsettled.map((u) => u.gateway), ...monitor.map((m) => m.gateway)])].filter((g) => g !== 'wallet').sort();
  const sum = <T extends { amount: number }>(xs: T[]) => p2(xs.reduce((s, x) => s + x.amount, 0));
  const rows: GatewayReconRow[] = gateways.map((g) => {
    const c = caps.filter((x) => x.gateway === g);
    const r = paidRefunds.filter((x) => x.gateway === g);
    const ledgerCaptured = p2(c.reduce((s, x) => s + (x.ledger ?? 0), 0));
    const ledgerRefundsPaid = p2(r.reduce((s, x) => s + (x.ledger ?? 0), 0));
    const u = unsettled.filter((x) => x.gateway === g);
    const acc = clearing.find((a) => a.code === `GATEWAY_CLEARING:${g}`);
    return {
      gateway: g,
      captured: { count: c.length, amount: sum(c) },
      ledgerCaptured,
      refundsPaid: { count: r.length, amount: sum(r) },
      ledgerRefundsPaid,
      settled: settledRows.find((s) => s.gateway === g)?.gross ?? 0,
      clearingBalance: SETTLES_IN_BATCHES(g) ? (acc?.balance ?? 0) : null,
      unsettled: SETTLES_IN_BATCHES(g) ? { count: u.length, amount: sum(u) } : { count: 0, amount: 0 },
      difference: p2(sum(c) - ledgerCaptured + (sum(r) - ledgerRefundsPaid)),
    };
  });

  // ---- exceptions
  const exceptions: ReconException[] = [];
  for (const c of caps) {
    if (c.ledger == null) exceptions.push({ kind: 'CAPTURE_NOT_POSTED', gateway: c.gateway, bookingReference: c.ref, paymentId: c.id, refundId: null, merchantReference: c.mref, amount: c.amount, ledgerAmount: null, at: c.at.toISOString(), detail: 'Captured, but no PAYMENT_CAPTURED journal. The hourly ledger check posts missing journals; run it from Ledger if this stays.' });
    else if (p2(c.ledger) !== p2(c.amount)) exceptions.push({ kind: 'CAPTURE_AMOUNT_DIFFERS', gateway: c.gateway, bookingReference: c.ref, paymentId: c.id, refundId: null, merchantReference: c.mref, amount: c.amount, ledgerAmount: c.ledger, at: c.at.toISOString(), detail: 'The ledger posted a different amount from the verified payment.' });
  }
  for (const r of paidRefunds) if (r.ledger == null) exceptions.push({ kind: 'REFUND_NOT_POSTED', gateway: r.gateway, bookingReference: r.ref, paymentId: null, refundId: r.id, merchantReference: r.mref, amount: r.amount, ledgerAmount: null, at: r.at.toISOString(), detail: 'Paid out, but no REFUND_PAID journal yet.' });
  const stuckRows = await db()
    .select({ p: schema.payments, ref: schema.bookings.reference })
    .from(schema.payments)
    .innerJoin(schema.bookings, eq(schema.bookings.id, schema.payments.bookingId))
    .where(and(eq(schema.payments.status, 'PENDING'), lt(schema.payments.createdAt, stuckBefore), gte(schema.payments.createdAt, new Date(Date.now() - 7 * 86400_000)), sql`${schema.payments.gateway} not in ('bank_transfer','wallet')`))
    .orderBy(desc(schema.payments.createdAt))
    .limit(50);
  for (const { p, ref } of stuckRows)
    exceptions.push({ kind: 'STUCK_PENDING', gateway: p.gateway, bookingReference: ref, paymentId: p.id, refundId: null, merchantReference: p.merchantReference, amount: p.amount, ledgerAmount: null, at: p.createdAt.toISOString(), detail: `Still pending after ${e.PAYMENT_STUCK_MINUTES} minutes (${p.verificationAttempts} verification attempts). Check it in the gateway's merchant portal; Reconcile on the booking verifies it again.` });
  for (const u of unsettled.filter((x) => x.at < settleBefore).sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, 100))
    exceptions.push({ kind: 'NOT_SETTLED', gateway: u.gateway, bookingReference: u.ref, paymentId: u.id, refundId: null, merchantReference: u.mref, amount: u.amount, ledgerAmount: null, at: u.at.toISOString(), detail: `Captured more than ${e.GATEWAY_SETTLE_DAYS} days ago and not on any posted settlement. Import the gateway's settlement statement, or ask the gateway.` });

  const [chk] = await db().select({ at: schema.ledgerChecks.ranAt, ok: schema.ledgerChecks.ok }).from(schema.ledgerChecks).orderBy(desc(schema.ledgerChecks.ranAt)).limit(1);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    monitor: monitor.sort((a, b) => a.gateway.localeCompare(b.gateway)),
    gateways: rows,
    exceptions,
    stuckAfterMinutes: e.PAYMENT_STUCK_MINUTES,
    settleWithinDays: e.GATEWAY_SETTLE_DAYS,
    latestCheck: chk ? { at: chk.at.toISOString(), ok: chk.ok } : null,
  };
}

/** Nepal-time day of a statement boundary; `exclusiveEnd` turns the exclusive `to` instant into an exclusive day. */
function isoDay(d: Date, exclusiveEnd = false) {
  const t = new Date(d.getTime() + 345 * 60_000 - (exclusiveEnd ? 1 : 0)).toISOString().slice(0, 10);
  if (!exclusiveEnd) return t;
  return new Date(Date.parse(`${t}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- settlements

export async function createSettlement(input: { gateway: string; settlementDate: string; bankReference: string; csv: string; note: string | null; staffId: string }) {
  if (!SETTLES_IN_BATCHES(input.gateway)) throw new AppError('VALIDATION_ERROR', 'Bank transfers and wallet payments have no gateway settlement');
  const known = [
    ...(await db().select({ g: schema.payments.gateway }).from(schema.payments).where(eq(schema.payments.gateway, input.gateway)).limit(1)),
    ...(await db().select({ g: schema.topupRequests.gateway }).from(schema.topupRequests).where(eq(schema.topupRequests.gateway, input.gateway)).limit(1)),
  ];
  if (!known.length) throw new AppError('VALIDATION_ERROR', `No payments have been taken through "${input.gateway}"`);
  const parsed = readSettlementCsv(input.csv);
  if (parsed.errors.length) throw new AppError('VALIDATION_ERROR', `The file can't be read: ${parsed.errors.slice(0, 5).join('; ')}${parsed.errors.length > 5 ? ` (and ${parsed.errors.length - 5} more)` : ''}`, { errors: parsed.errors.slice(0, 50) });
  if (!parsed.rows.length) throw new AppError('VALIDATION_ERROR', 'The file has no rows to import');

  // Candidates: this gateway's captured payments and paid refunds.
  const refs = parsed.rows.flatMap((r) => [r.merchantReference, r.gatewayReference]).filter((v): v is string => !!v);
  const pays = await db()
    .select({ id: schema.payments.id, mref: schema.payments.merchantReference, gref: schema.payments.gatewayReference, amount: schema.payments.verifiedAmount, status: schema.payments.status })
    .from(schema.payments)
    .where(and(eq(schema.payments.gateway, input.gateway), sql`(${schema.payments.merchantReference} in ${refs} or ${schema.payments.gatewayReference} in ${refs})`));
  const refunds = await db()
    .select({ id: schema.refunds.id, gref: schema.refunds.gatewayReference, amount: schema.refunds.amount, status: schema.refunds.status, paymentId: schema.refunds.paymentId })
    .from(schema.refunds)
    .innerJoin(schema.payments, eq(schema.payments.id, schema.refunds.paymentId))
    .where(and(eq(schema.payments.gateway, input.gateway), inArray(schema.refunds.gatewayReference, refs)));
  // Agencies' online wallet top-ups (5.5) through this gateway, credited once the gateway confirmed them.
  const topups = await db()
    .select({ id: schema.topupRequests.id, mref: schema.topupRequests.merchantReference, gref: schema.topupRequests.gatewayReference, amount: schema.topupRequests.verifiedAmount, status: schema.topupRequests.status })
    .from(schema.topupRequests)
    .where(and(eq(schema.topupRequests.gateway, input.gateway), sql`(${schema.topupRequests.merchantReference} in ${refs} or ${schema.topupRequests.gatewayReference} in ${refs})`));
  const settledIds = new Set(
    (
      await db()
        .select({ p: schema.gatewaySettlementLines.paymentId, r: schema.gatewaySettlementLines.refundId, t: schema.gatewaySettlementLines.topupId })
        .from(schema.gatewaySettlementLines)
        .innerJoin(schema.gatewaySettlements, eq(schema.gatewaySettlements.id, schema.gatewaySettlementLines.settlementId))
        .where(and(eq(schema.gatewaySettlements.status, 'POSTED'), eq(schema.gatewaySettlementLines.match, 'MATCHED')))
    ).flatMap((x) => [x.p, x.r, x.t].filter((v): v is string => !!v)),
  );

  const seen = new Set<string>();
  const lines = parsed.rows.map((row) => {
    let match: SettlementLineMatch = 'NOT_FOUND';
    let paymentId: string | null = null;
    let refundId: string | null = null;
    let topupId: string | null = null;
    let expected: number | null = null;
    if (row.amount > 0) {
      const p = pays.find((x) => (row.merchantReference && x.mref === row.merchantReference) || (row.gatewayReference && x.gref === row.gatewayReference));
      const t = p ? undefined : topups.find((x) => (row.merchantReference && x.mref === row.merchantReference) || (row.gatewayReference && x.gref === row.gatewayReference));
      if (p && (p.status === 'SUCCESS' || p.status === 'REFUNDED') && p.amount != null) {
        paymentId = p.id;
        expected = p.amount;
        match = seen.has(p.id) ? 'DUPLICATE' : settledIds.has(p.id) ? 'ALREADY_SETTLED' : Math.round(p.amount * 100) === Math.round(row.amount * 100) ? 'MATCHED' : 'AMOUNT_MISMATCH';
        seen.add(p.id);
      } else if (t && t.status === 'APPROVED' && t.amount != null) {
        topupId = t.id;
        expected = t.amount;
        match = seen.has(t.id) ? 'DUPLICATE' : settledIds.has(t.id) ? 'ALREADY_SETTLED' : Math.round(t.amount * 100) === Math.round(row.amount * 100) ? 'MATCHED' : 'AMOUNT_MISMATCH';
        seen.add(t.id);
      }
    } else {
      // A negative line is a refund the gateway took back out of this settlement.
      const r = refunds.find((x) => x.status === 'PROCESSED' && ((row.gatewayReference && x.gref === row.gatewayReference) || (row.merchantReference && x.gref === row.merchantReference)));
      if (r) {
        refundId = r.id;
        expected = -r.amount;
        match = seen.has(r.id) ? 'DUPLICATE' : settledIds.has(r.id) ? 'ALREADY_SETTLED' : Math.round(r.amount * 100) === Math.round(-row.amount * 100) ? 'MATCHED' : 'AMOUNT_MISMATCH';
        seen.add(r.id);
      }
    }
    return { ...row, match, paymentId, refundId, topupId, expected };
  });
  const gross = p2(lines.reduce((s, l) => s + l.amount, 0));
  const fees = p2(lines.reduce((s, l) => s + l.fee, 0));
  try {
    return await db().transaction(async (tx) => {
      const [st] = await tx
        .insert(schema.gatewaySettlements)
        .values({ reference: newRef('GS'), gateway: input.gateway, settlementDate: input.settlementDate, bankReference: input.bankReference, gross, fees, net: p2(gross - fees), note: input.note, uploadedBy: input.staffId })
        .returning();
      for (let i = 0; i < lines.length; i += 500) {
        await tx.insert(schema.gatewaySettlementLines).values(
          lines.slice(i, i + 500).map((l) => ({ settlementId: st.id, rowNumber: l.rowNumber, merchantReference: l.merchantReference, gatewayReference: l.gatewayReference, amount: l.amount, fee: l.fee, match: l.match, paymentId: l.paymentId, refundId: l.refundId, topupId: l.topupId, expectedAmount: l.expected })),
        );
      }
      return st.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError('CONFLICT', `A ${input.gateway} settlement with bank reference ${input.bankReference} is already recorded`);
    throw e;
  }
}

/** Posts a fully matched settlement: Dr bank (net), Dr gateway fees, Cr gateway clearing (gross). */
export async function postSettlement(id: string, staffId: string) {
  return db().transaction(async (tx) => {
    const [st] = await tx.select().from(schema.gatewaySettlements).where(eq(schema.gatewaySettlements.id, id)).for('update');
    if (!st) throw new AppError('NOT_FOUND', 'Settlement not found');
    if (st.status !== 'DRAFT') throw new AppError('CONFLICT', `This settlement is already ${st.status.toLowerCase()}`);
    if (st.uploadedBy === staffId) throw new AppError('FORBIDDEN', 'Someone other than the person who imported it must post a settlement');
    const lines = await tx.select().from(schema.gatewaySettlementLines).where(eq(schema.gatewaySettlementLines.settlementId, id));
    const bad = lines.filter((l) => l.match !== 'MATCHED');
    if (bad.length) throw new AppError('CONFLICT', `${bad.length} line${bad.length === 1 ? '' : 's'} didn't match. Resolve them with the gateway, discard this import and import a corrected file.`);
    // A payment may have been settled by another import since this one was matched.
    const ids = lines.flatMap((l) => [l.paymentId, l.refundId, l.topupId]).filter((v): v is string => !!v);
    const clash = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.gatewaySettlementLines)
      .innerJoin(schema.gatewaySettlements, eq(schema.gatewaySettlements.id, schema.gatewaySettlementLines.settlementId))
      .where(and(eq(schema.gatewaySettlements.status, 'POSTED'), eq(schema.gatewaySettlementLines.match, 'MATCHED'), sql`(${schema.gatewaySettlementLines.paymentId} in ${ids} or ${schema.gatewaySettlementLines.refundId} in ${ids} or ${schema.gatewaySettlementLines.topupId} in ${ids})`));
    if (Number(clash[0].n) > 0) throw new AppError('CONFLICT', 'Some of these payments were settled by another import since this one was checked. Discard it and import again.');
    const { journal } = await postJournal(tx, {
      idempotencyKey: `settlement:${st.id}`,
      kind: 'GATEWAY_SETTLEMENT',
      description: `${st.gateway} settlement ${st.reference} (bank ref ${st.bankReference})`,
      actor: { type: 'staff', id: st.uploadedBy },
      approvedBy: staffId,
      metadata: { settlementId: st.id, gateway: st.gateway, lines: lines.length, gross: st.gross, fees: st.fees },
      lines: [
        { account: ACCOUNTS.bank(), amount: st.net, memo: st.bankReference },
        { account: ACCOUNTS.gatewayFees(), amount: st.fees, memo: st.reference },
        { account: ACCOUNTS.gatewayClearing(st.gateway), amount: -st.gross, memo: st.reference },
      ],
    });
    await tx.update(schema.gatewaySettlements).set({ status: 'POSTED', postedBy: staffId, postedAt: new Date(), journalId: journal.id }).where(eq(schema.gatewaySettlements.id, id));
    return { journalReference: journal.reference, gross: st.gross, net: st.net, fees: st.fees, gateway: st.gateway };
  });
}

export async function discardSettlement(id: string, staffId: string, reason: string) {
  const [st] = await db().select().from(schema.gatewaySettlements).where(eq(schema.gatewaySettlements.id, id));
  if (!st) throw new AppError('NOT_FOUND', 'Settlement not found');
  if (st.status !== 'DRAFT') throw new AppError('CONFLICT', `A ${st.status.toLowerCase()} settlement can't be discarded`);
  await db()
    .update(schema.gatewaySettlements)
    .set({ status: 'DISCARDED', note: [st.note, `Discarded: ${reason}`].filter(Boolean).join('\n'), postedBy: staffId, postedAt: new Date() })
    .where(eq(schema.gatewaySettlements.id, id));
}

export async function listSettlements(f: { gateway?: string; status?: SettlementStatus; limit?: number }) {
  const where = [f.gateway ? eq(schema.gatewaySettlements.gateway, f.gateway) : undefined, f.status ? eq(schema.gatewaySettlements.status, f.status) : undefined].filter(Boolean);
  const rows = await db()
    .select()
    .from(schema.gatewaySettlements)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.gatewaySettlements.createdAt))
    .limit(f.limit ?? 100);
  return toViews(rows, false);
}

export async function getSettlement(id: string) {
  const [st] = await db().select().from(schema.gatewaySettlements).where(eq(schema.gatewaySettlements.id, id));
  if (!st) throw new AppError('NOT_FOUND', 'Settlement not found');
  return (await toViews([st], true))[0];
}

async function toViews(rows: (typeof schema.gatewaySettlements.$inferSelect)[], withLines: boolean): Promise<SettlementView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const counts = await db()
    .select({ id: schema.gatewaySettlementLines.settlementId, n: sql<number>`count(*)::int`, bad: sql<number>`count(*) filter (where ${schema.gatewaySettlementLines.match} <> 'MATCHED')::int` })
    .from(schema.gatewaySettlementLines)
    .where(inArray(schema.gatewaySettlementLines.settlementId, ids))
    .groupBy(schema.gatewaySettlementLines.settlementId);
  const staffIds = [...new Set(rows.flatMap((r) => [r.uploadedBy, r.postedBy]).filter((v): v is string => !!v))];
  const staff = await db().select({ id: schema.staffUsers.id, name: schema.staffUsers.fullName }).from(schema.staffUsers).where(inArray(schema.staffUsers.id, staffIds));
  const journals = rows.some((r) => r.journalId)
    ? await db().select({ id: schema.ledgerJournals.id, ref: schema.ledgerJournals.reference }).from(schema.ledgerJournals).where(inArray(schema.ledgerJournals.id, rows.map((r) => r.journalId).filter((v): v is string => !!v)))
    : [];
  const name = (id: string | null) => (id ? (staff.find((s) => s.id === id)?.name ?? 'Staff') : null);
  const out: SettlementView[] = [];
  for (const r of rows) {
    const c = counts.find((x) => x.id === r.id);
    const v: SettlementView = {
      id: r.id,
      reference: r.reference,
      gateway: r.gateway,
      settlementDate: r.settlementDate,
      bankReference: r.bankReference,
      status: r.status as SettlementStatus,
      gross: r.gross,
      fees: r.fees,
      net: r.net,
      lineCount: Number(c?.n ?? 0),
      exceptionCount: Number(c?.bad ?? 0),
      note: r.note,
      uploadedByName: name(r.uploadedBy) ?? 'Staff',
      uploadedAt: r.createdAt.toISOString(),
      postedByName: r.status === 'POSTED' ? name(r.postedBy) : null,
      postedAt: r.status === 'POSTED' ? (r.postedAt?.toISOString() ?? null) : null,
      journalReference: journals.find((j) => j.id === r.journalId)?.ref ?? null,
    };
    if (withLines) {
      const lines = await db()
        .select({ l: schema.gatewaySettlementLines, pref: sql<string | null>`(select b.reference from payments p join bookings b on b.id = p.booking_id where p.id = gateway_settlement_lines.payment_id)`, rref: sql<string | null>`(select b.reference from refunds x join bookings b on b.id = x.booking_id where x.id = gateway_settlement_lines.refund_id)`, tref: sql<string | null>`(select t.reference from topup_requests t where t.id = gateway_settlement_lines.topup_id)` })
        .from(schema.gatewaySettlementLines)
        .where(eq(schema.gatewaySettlementLines.settlementId, r.id))
        .orderBy(sql`case when ${schema.gatewaySettlementLines.match} = 'MATCHED' then 1 else 0 end`, schema.gatewaySettlementLines.rowNumber);
      v.lines = lines.map(({ l, pref, rref, tref }): SettlementLineView => ({
        rowNumber: l.rowNumber,
        merchantReference: l.merchantReference,
        gatewayReference: l.gatewayReference,
        amount: l.amount,
        fee: l.fee,
        match: l.match as SettlementLineMatch,
        expectedAmount: l.expectedAmount,
        bookingReference: pref ?? rref ?? tref,
        kind: l.paymentId ? 'PAYMENT' : l.refundId ? 'REFUND' : l.topupId ? 'TOPUP' : null,
      }));
    }
    out.push(v);
  }
  return out;
}
