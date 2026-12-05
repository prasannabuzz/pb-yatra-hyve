/**
 * The wallet in YatraHyve Business (5.5): what the agency sees, online top-ups through eSewa or Khalti, deposit
 * slips for bank transfers, repaying credit, and the agency's invoices and credit notes.
 *
 * Online top-ups are top-up requests with method GATEWAY. They are credited only once the gateway confirms the
 * payment to our server (the browser's return is never trusted): Dr gateway clearing, Cr the agency wallet. The
 * gateway's settlement then moves the money from clearing to the bank, like a booking payment (3.5).
 */
import { randomBytes } from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import { TOPUP_GATEWAYS, type AgencyWalletView, type TopupPurpose } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { db, schema } from '../../db/client';
import type { PaymentInitiation } from '../../integrations/payments/types';
import { storeAgencyFile } from '../identity/agency-onboarding';
import { ACCOUNTS, newRef, notifyWallet, postJournal, walletSpec } from '../ledger/ledger.service';
import { topupViews, walletSummary } from '../ledger/ledger-views';
import { alertSettings, alertsFor, walletFigures } from '../ledger/wallet-alerts';
import { bankInstructionsForAgencies, topupGatewayRows } from '../payments/payment-methods.service';

const T = schema.topupRequests;
type TopupRow = typeof T.$inferSelect;
const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export async function agencyWalletView(ctx: AppContext, agencyId: string): Promise<AgencyWalletView> {
  const [wallet, figures, settings, topups, gateways, bankInstructions] = await Promise.all([
    walletSummary(agencyId),
    walletFigures(agencyId),
    alertSettings(agencyId),
    topupViews({ agencyId, limit: 50 }),
    topupGatewayRows(ctx),
    bankInstructionsForAgencies(),
  ]);
  const alertSettingsView = { lowBalanceBelow: settings.lowBalanceBelow, creditUsePercent: settings.creditUsePercent };
  return {
    wallet,
    creditUsedPercent: figures.creditUsedPercent,
    alerts: alertsFor(figures, alertSettingsView),
    alertSettings: alertSettingsView,
    topups,
    gateways,
    bankInstructions,
  };
}

// ---------------------------------------------------------------- online top-ups

function callbackUrls(ctx: AppContext, gateway: string, merchantReference: string) {
  // The same return address as booking payments; the callback finds the top-up by its reference.
  const base = `${ctx.env.PUBLIC_API_URL}/api/payments/callback/${gateway}/${encodeURIComponent(merchantReference)}`;
  return { successUrl: base, failureUrl: `${base}?result=failure` };
}

export async function startGatewayTopup(
  ctx: AppContext,
  input: { agencyId: string; agencyUserId: string; amount: number; gateway: string; purpose: TopupPurpose },
): Promise<{ topupId: string; reference: string; initiation: PaymentInitiation }> {
  const [agency] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, input.agencyId));
  if (!agency || agency.status !== 'APPROVED') throw new AppError('CONFLICT', 'Only approved agencies can top up');
  const method = (await topupGatewayRows(ctx)).find((g) => g.code === input.gateway);
  if (!method) throw new AppError('PAYMENT_GATEWAY_NOT_CONFIGURED', 'This payment method is not available for top-ups');
  if (method.minAmount != null && input.amount < method.minAmount) throw new AppError('VALIDATION_ERROR', `${method.name} takes payments of at least ${npr(method.minAmount)}`);
  if (method.maxAmount != null && input.amount > method.maxAmount) throw new AppError('VALIDATION_ERROR', `${method.name} takes payments up to ${npr(method.maxAmount)}`);
  // A handful of unfinished online top-ups at a time is plenty; the rest are usually abandoned tabs.
  const [{ open }] = await db()
    .select({ open: sql<number>`count(*)::int` })
    .from(T)
    .where(and(eq(T.agencyId, input.agencyId), eq(T.status, 'UNPAID')));
  if (open >= 5) throw new AppError('CONFLICT', 'You have 5 online top-ups waiting for payment. Finish or wait for those first (unpaid ones close within a day).');

  const reference = newRef('TU');
  const merchantReference = `${reference}-${randomBytes(3).toString('hex').toUpperCase()}`;
  const [t] = await db()
    .insert(T)
    .values({
      reference,
      agencyId: input.agencyId,
      amount: input.amount,
      method: 'GATEWAY',
      gateway: input.gateway,
      merchantReference,
      bankReference: merchantReference,
      status: 'UNPAID',
      purpose: input.purpose,
      requestedByAgencyUser: input.agencyUserId,
    })
    .returning();
  let initiation: PaymentInitiation;
  try {
    initiation = await ctx.payments.get(input.gateway).initiate({
      merchantReference,
      amount: input.amount,
      bookingReference: reference,
      description: `YatraHyve wallet ${input.purpose === 'REPAYMENT' ? 'repayment' : 'top-up'} ${reference}`,
      contact: { name: agency.contactName ?? agency.legalName, email: agency.email, phone: agency.phone ?? agency.contactPhone ?? '' },
      bookingId: null,
      ...callbackUrls(ctx, input.gateway, merchantReference),
    });
  } catch (e) {
    await db().update(T).set({ status: 'FAILED', decisionNote: 'The payment could not be started', updatedAt: new Date() }).where(eq(T.id, t.id));
    throw e;
  }
  if (initiation.gatewayReference) await db().update(T).set({ gatewayReference: initiation.gatewayReference }).where(eq(T.id, t.id));
  return { topupId: t.id, reference, initiation };
}

/** Is this merchant reference one of ours for a top-up? (Booking payments use the booking's reference.) */
export async function topupByMerchantReference(merchantReference: string) {
  const [t] = await db().select().from(T).where(eq(T.merchantReference, merchantReference));
  return t ?? null;
}

/** The gateway's return: record its reference, then ask the gateway itself. */
export async function handleTopupCallback(ctx: AppContext, t: TopupRow, gatewayCode: string, query: Record<string, unknown>) {
  if (t.gateway !== gatewayCode) throw new AppError('NOT_FOUND', 'Payment not found');
  const cb = ctx.payments.getAny(gatewayCode).parseCallback(query);
  if (cb.signatureValid === false) logger.warn({ topupId: t.id }, 'Top-up callback signature invalid — ignoring claims');
  else if (cb.gatewayReference && !t.gatewayReference) await db().update(T).set({ gatewayReference: cb.gatewayReference }).where(eq(T.id, t.id));
  return verifyTopupPayment(ctx, t.id);
}

/**
 * Server-to-server check with the gateway; the only thing that credits a wallet. Idempotent: a top-up already
 * credited or failed is returned as it is, and the journal's key means it can never be credited twice.
 */
export async function verifyTopupPayment(ctx: AppContext, topupId: string): Promise<TopupRow> {
  const [t] = await db().select().from(T).where(eq(T.id, topupId));
  if (!t) throw new AppError('NOT_FOUND', 'Top-up not found');
  if (t.method !== 'GATEWAY' || t.status !== 'UNPAID') return t;
  let result;
  try {
    result = await ctx.payments.getAny(t.gateway!).verify({ merchantReference: t.merchantReference!, gatewayReference: t.gatewayReference, amount: t.amount, bookingId: null });
  } catch (e) {
    await db().update(T).set({ verificationAttempts: t.verificationAttempts + 1, updatedAt: new Date() }).where(eq(T.id, t.id));
    logger.warn({ err: e, topupId: t.id }, 'Top-up verification failed; will retry');
    return { ...t, verificationAttempts: t.verificationAttempts + 1 };
  }
  if (result.status === 'PENDING') {
    const [u] = await db().update(T).set({ verificationAttempts: t.verificationAttempts + 1, updatedAt: new Date() }).where(eq(T.id, t.id)).returning();
    return u;
  }
  if (result.status === 'FAILED') {
    const [u] = await db()
      .update(T)
      .set({ status: 'FAILED', decisionNote: result.message ? `Not paid (${result.message})` : 'Not paid', verifiedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(T.id, t.id), eq(T.status, 'UNPAID')))
      .returning();
    return u ?? t;
  }
  // Paid. Credit what the gateway says it received: that is the money we hold for the agency.
  const received = result.amount ?? 0;
  if (received <= 0) {
    logger.error({ topupId: t.id, result }, 'Gateway confirmed a top-up without an amount');
    return t;
  }
  return db().transaction(async (tx) => {
    const [locked] = await tx.select().from(T).where(eq(T.id, t.id)).for('update');
    if (locked.status !== 'UNPAID') return locked;
    const differs = Math.round(received * 100) !== Math.round(t.amount * 100);
    if (differs) logger.error({ topupId: t.id, expected: t.amount, received }, 'Top-up amount differs from the request; crediting what was received');
    const wallet = await walletSpec(tx, t.agencyId);
    const what = t.purpose === 'REPAYMENT' ? 'Credit repayment' : 'Top-up';
    const { journal } = await postJournal(tx, {
      idempotencyKey: `topup:${t.id}`,
      kind: 'WALLET_TOPUP',
      description: `${what} ${t.reference} (${t.gateway} ${result.gatewayReference ?? t.merchantReference})`,
      agencyId: t.agencyId,
      topupId: t.id,
      actor: { type: 'agency', id: t.requestedByAgencyUser },
      metadata: { gateway: t.gateway, merchantReference: t.merchantReference, gatewayReference: result.gatewayReference, requested: t.amount, received },
      lines: [
        { account: ACCOUNTS.gatewayClearing(t.gateway!), amount: received, memo: t.merchantReference! },
        { account: wallet, amount: -received, memo: `${what} ${t.reference}` },
      ],
    });
    const [done] = await tx
      .update(T)
      .set({
        status: 'APPROVED',
        verifiedAmount: received,
        gatewayReference: result.gatewayReference ?? t.gatewayReference,
        verifiedAt: new Date(),
        decidedAt: new Date(),
        decisionNote: differs ? `The gateway confirmed ${npr(received)}, not the ${npr(t.amount)} requested; ${npr(received)} was credited.` : null,
        journalId: journal.id,
        updatedAt: new Date(),
      })
      .where(eq(T.id, t.id))
      .returning();
    await notifyWallet(tx, t.agencyId, {
      what: t.purpose === 'REPAYMENT' ? 'Repayment credited' : 'Top-up credited',
      amount: received,
      reference: t.reference,
      note: `Paid online (${t.gateway})`,
      dedupeKey: `topup:${t.id}:approved`,
    });
    return done;
  });
}

/** Reconciliation: re-ask the gateway about unfinished online top-ups; close ones never paid after a day. */
export async function reconcileTopups(ctx: AppContext, olderThanMs = 2 * 60_000): Promise<number> {
  const rows = await db()
    .select()
    .from(T)
    .where(and(eq(T.status, 'UNPAID'), lt(T.createdAt, new Date(Date.now() - olderThanMs))));
  let changed = 0;
  for (const t of rows) {
    const after = await verifyTopupPayment(ctx, t.id).catch((e) => {
      logger.warn({ err: e, topupId: t.id }, 'Top-up reconciliation failed');
      return t;
    });
    if (after.status !== 'UNPAID') changed++;
    else if (t.createdAt.getTime() < Date.now() - 24 * 3600_000) {
      await db().update(T).set({ status: 'FAILED', decisionNote: 'No payment received within a day', updatedAt: new Date() }).where(and(eq(T.id, t.id), eq(T.status, 'UNPAID')));
      changed++;
    }
  }
  return changed;
}

// ---------------------------------------------------------------- deposit slips

/** The agency attaches its deposit slip to a top-up Finance hasn't decided yet. Replaces any earlier one. */
export async function attachSlip(agencyId: string, topupId: string, bytes: Buffer, fileName: string) {
  const [t] = await db().select().from(T).where(and(eq(T.id, topupId), eq(T.agencyId, agencyId)));
  if (!t) throw new AppError('NOT_FOUND', 'Top-up not found');
  if (t.method === 'GATEWAY') throw new AppError('VALIDATION_ERROR', 'Online top-ups don’t need a deposit slip');
  if (t.status !== 'PENDING') throw new AppError('CONFLICT', 'A slip can be added only while the top-up is being verified');
  const f = await storeAgencyFile(agencyId, 'slips', bytes, fileName);
  const [u] = await db()
    .update(T)
    .set({ slipStorageKey: f.storageKey, slipContentType: f.contentType, slipFileName: f.fileName, slipSize: f.size, updatedAt: new Date() })
    .where(and(eq(T.id, topupId), eq(T.status, 'PENDING')))
    .returning();
  if (!u) throw new AppError('CONFLICT', 'A slip can be added only while the top-up is being verified');
  return u;
}

/** The slip of a top-up (for its agency, or for Finance when `agencyId` is null). */
export async function topupSlip(topupId: string, agencyId: string | null) {
  const [t] = await db().select().from(T).where(agencyId ? and(eq(T.id, topupId), eq(T.agencyId, agencyId)) : eq(T.id, topupId));
  if (!t || !t.slipStorageKey) throw new AppError('NOT_FOUND', 'No deposit slip');
  return { storageKey: t.slipStorageKey, contentType: t.slipContentType!, fileName: t.slipFileName ?? 'deposit-slip', reference: t.reference, agencyId: t.agencyId };
}

export const isTopupGateway = (code: string) => (TOPUP_GATEWAYS as readonly string[]).includes(code);
