import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import {
  LEDGER_ACCOUNT_INFO,
  type JournalKind,
  type JournalView,
  type LedgerAccountType,
  type LedgerAccountView,
  type LedgerCheckView,
  type TopupMethod,
  type TopupPurpose,
  type TopupStatus,
  type TopupView,
  type WalletSummary,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { walletPosition, walletPositions } from './wallet-position';

const agencyName = sql<string>`coalesce(${schema.agencies.tradeName}, ${schema.agencies.legalName})`;
const staffName = (col: SQL | unknown) => sql<string | null>`(select full_name from staff_users where id = ${col})`;

/** Trial balance: every account with its balance in its normal direction. */
export async function accountViews(): Promise<LedgerAccountView[]> {
  const rows = await db().select().from(schema.ledgerAccounts).orderBy(schema.ledgerAccounts.type, schema.ledgerAccounts.code);
  return rows.map((a) => ({
    id: a.id,
    code: a.code,
    type: a.type as LedgerAccountType,
    name: a.name,
    normal: a.normalSide as 'DEBIT' | 'CREDIT',
    balance: a.normalSide === 'CREDIT' ? -a.cachedBalance || 0 : a.cachedBalance,
    agencyId: a.agencyId,
  }));
}

export async function walletSummaries(agencyId?: string): Promise<WalletSummary[]> {
  const latestLimit = sql<number>`coalesce((select amount from credit_limits c where c.agency_id = agencies.id order by c.created_at desc, c.id desc limit 1), 0)::float`;
  const cached = sql<number>`coalesce((select cached_balance from ledger_accounts l where l.type = 'AGENCY_WALLET' and l.agency_id = agencies.id), 0)::float`;
  const pending = sql<number>`(select count(*) from topup_requests t where t.agency_id = agencies.id and t.status = 'PENDING')::int`;
  const rows = await db()
    .select({ id: schema.agencies.id, code: schema.agencies.code, name: agencyName, status: schema.agencies.status, limit: latestLimit, cached, pending })
    .from(schema.agencies)
    .where(and(isNull(schema.agencies.deletedAt), agencyId ? eq(schema.agencies.id, agencyId) : undefined))
    .orderBy(schema.agencies.code);
  // Available funds depend on the agency's hierarchy (5.6).
  const positions = agencyId ? new Map([[agencyId, await walletPosition(agencyId)]]) : await walletPositions();
  return rows.map((r) => {
    const balance = Math.round(-r.cached * 100) / 100 || 0;
    const pos = positions.get(r.id);
    return {
      agencyId: r.id,
      agencyCode: r.code,
      agencyName: r.name,
      agencyStatus: r.status,
      currency: 'NPR',
      balance,
      creditLimit: r.limit,
      available: pos?.available ?? Math.round((balance + r.limit) * 100) / 100,
      outstanding: balance < 0 ? -balance : 0,
      subAgentCredit: pos?.subAgentCredit ?? 0,
      parentAgencyId: pos?.parentAgencyId ?? null,
      pendingTopups: r.pending,
    };
  });
}

export async function walletSummary(agencyId: string): Promise<WalletSummary> {
  const [s] = await walletSummaries(agencyId);
  if (!s) throw new AppError('NOT_FOUND', 'Agency not found');
  return s;
}

export async function creditLimitHistory(agencyId: string) {
  return db()
    .select({
      id: schema.creditLimits.id,
      amount: schema.creditLimits.amount,
      reason: schema.creditLimits.reason,
      requestedByName: sql<string | null>`coalesce(${staffName(schema.creditLimits.requestedBy)}, (select full_name || ' (parent agency)' from agency_users where id = ${schema.creditLimits.setByAgencyUser}))`,
      approvedByName: staffName(schema.creditLimits.approvedBy),
      createdAt: schema.creditLimits.createdAt,
    })
    .from(schema.creditLimits)
    .where(eq(schema.creditLimits.agencyId, agencyId))
    .orderBy(desc(schema.creditLimits.createdAt))
    .limit(50);
}

export async function listJournals(f: { kind?: JournalKind; agencyId?: string; bookingRef?: string; page: number; pageSize: number }) {
  const where: SQL[] = [];
  if (f.kind) where.push(eq(schema.ledgerJournals.kind, f.kind));
  if (f.agencyId) where.push(eq(schema.ledgerJournals.agencyId, f.agencyId));
  if (f.bookingRef) where.push(eq(schema.bookings.reference, f.bookingRef.toUpperCase()));
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db()
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.ledgerJournals)
    .leftJoin(schema.bookings, eq(schema.bookings.id, schema.ledgerJournals.bookingId))
    .where(cond);
  const ids = await db()
    .select({ id: schema.ledgerJournals.id })
    .from(schema.ledgerJournals)
    .leftJoin(schema.bookings, eq(schema.bookings.id, schema.ledgerJournals.bookingId))
    .where(cond)
    .orderBy(desc(schema.ledgerJournals.createdAt), desc(schema.ledgerJournals.reference))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);
  return { total, journals: await journalViews(ids.map((i) => i.id)) };
}

export async function journalViews(ids: string[]): Promise<JournalView[]> {
  if (!ids.length) return [];
  const js = await db()
    .select({
      j: schema.ledgerJournals,
      bookingRef: schema.bookings.reference,
      agencyCode: schema.agencies.code,
      agencyName,
      actorName: sql<string | null>`case when ${schema.ledgerJournals.actorType} = 'staff' then (select full_name from staff_users where id = ${schema.ledgerJournals.actorId}) when ${schema.ledgerJournals.actorType} = 'agency' then (select full_name from agency_users where id = ${schema.ledgerJournals.actorId}) else null end`,
      approvedByName: staffName(schema.ledgerJournals.approvedBy),
    })
    .from(schema.ledgerJournals)
    .leftJoin(schema.bookings, eq(schema.bookings.id, schema.ledgerJournals.bookingId))
    .leftJoin(schema.agencies, eq(schema.agencies.id, schema.ledgerJournals.agencyId))
    .where(inArray(schema.ledgerJournals.id, ids));
  const entries = await db()
    .select({ e: schema.ledgerEntries, code: schema.ledgerAccounts.code, name: schema.ledgerAccounts.name })
    .from(schema.ledgerEntries)
    .innerJoin(schema.ledgerAccounts, eq(schema.ledgerAccounts.id, schema.ledgerEntries.accountId))
    .where(inArray(schema.ledgerEntries.journalId, ids));
  const order = new Map(ids.map((id, i) => [id, i]));
  return js
    .sort((a, b) => order.get(a.j.id)! - order.get(b.j.id)!)
    .map(({ j, bookingRef, agencyCode, agencyName: an, actorName, approvedByName }) => {
      const mine = entries.filter((e) => e.e.journalId === j.id).sort((a, b) => b.e.amount - a.e.amount);
      return {
        id: j.id,
        reference: j.reference,
        kind: j.kind as JournalKind,
        description: j.description,
        bookingReference: bookingRef,
        agency: agencyCode && j.agencyId ? { id: j.agencyId, code: agencyCode, name: an } : null,
        actorType: j.actorType,
        actorName,
        approvedByName,
        createdAt: j.createdAt.toISOString(),
        amount: Math.round(mine.filter((e) => e.e.amount > 0).reduce((s, e) => s + e.e.amount * 100, 0)) / 100,
        entries: mine.map((e) => ({ accountId: e.e.accountId, accountCode: e.code, accountName: e.name, amount: e.e.amount, memo: e.e.memo })),
      };
    });
}

export async function topupViews(f: { status?: TopupStatus; agencyId?: string; limit?: number }): Promise<TopupView[]> {
  const where: SQL[] = [];
  if (f.status) where.push(eq(schema.topupRequests.status, f.status));
  if (f.agencyId) where.push(eq(schema.topupRequests.agencyId, f.agencyId));
  const rows = await db()
    .select({
      t: schema.topupRequests,
      agencyCode: schema.agencies.code,
      agencyName,
      agencyUserName: sql<string | null>`(select full_name from agency_users where id = ${schema.topupRequests.requestedByAgencyUser})`,
      staffRequester: staffName(schema.topupRequests.requestedByStaff),
      decidedByName: staffName(schema.topupRequests.decidedBy),
      journalRef: sql<string | null>`(select reference from ledger_journals where id = ${schema.topupRequests.journalId})`,
    })
    .from(schema.topupRequests)
    .innerJoin(schema.agencies, eq(schema.agencies.id, schema.topupRequests.agencyId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.topupRequests.createdAt))
    .limit(f.limit ?? 200);
  return rows.map(({ t, agencyCode, agencyName: an, agencyUserName, staffRequester, decidedByName, journalRef }) => ({
    id: t.id,
    reference: t.reference,
    agency: { id: t.agencyId, code: agencyCode, name: an },
    amount: t.amount,
    method: t.method as TopupMethod,
    bankReference: t.bankReference,
    depositedAt: t.depositedAt?.toISOString() ?? null,
    note: t.note,
    status: t.status as TopupStatus,
    requestedBy: t.requestedByStaff ? { type: 'staff', name: staffRequester } : { type: 'agency', name: agencyUserName },
    decidedByName,
    decidedAt: t.decidedAt?.toISOString() ?? null,
    decisionNote: t.decisionNote,
    journalReference: journalRef,
    createdAt: t.createdAt.toISOString(),
    purpose: t.purpose as TopupPurpose,
    gateway: t.gateway,
    gatewayReference: t.gatewayReference,
    slip: t.slipStorageKey ? { fileName: t.slipFileName ?? 'deposit-slip', contentType: t.slipContentType ?? 'application/octet-stream', size: t.slipSize ?? 0 } : null,
  }));
}

export async function latestChecks(limit = 10): Promise<LedgerCheckView[]> {
  const rows = await db().select().from(schema.ledgerChecks).orderBy(desc(schema.ledgerChecks.ranAt)).limit(limit);
  return rows.map((r) => ({
    id: r.id,
    ranAt: r.ranAt.toISOString(),
    ok: r.ok,
    accountsChecked: r.accountsChecked,
    mismatches: r.mismatches as LedgerCheckView['mismatches'],
    unbalancedJournals: r.unbalancedJournals,
    posted: r.posted,
  }));
}

export const ACCOUNT_TYPE_ORDER = Object.keys(LEDGER_ACCOUNT_INFO);
