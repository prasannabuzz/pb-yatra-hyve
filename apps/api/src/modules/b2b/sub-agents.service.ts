import { randomBytes, randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  DEFAULT_SUBAGENT_PERMISSIONS,
  SUBAGENT_GRANTABLE_PERMISSIONS,
  type AgencyHierarchyView,
  type AgencyStatus,
  type Permission,
  type SubAgentDetail,
  type SubAgentList,
  type SubAgentListItem,
  type SubAgentPerformance,
  type SubAgentPermission,
  type SubAgentSettings,
  type SubAgentUserRole,
  type SubAgentUserView,
} from '@yatrahyve/shared';
import type { Db, Tx } from '../../db/client';
import { db, schema } from '../../db/client';
import { env } from '../../config/env';
import { AppError } from '../../core/errors';
import { createAgencyUser, nextAgencyCode } from '../identity/agency.service';
import { notifyWallet, postJournal, walletSpec } from '../ledger/ledger.service';
import { walletSummaries } from '../ledger/ledger-views';
import { checkWalletAlerts } from '../ledger/wallet-alerts';
import { agencyChain, lockWalletChain, walletPosition } from '../ledger/wallet-position';
import { translatable } from '../notifications/notification.service';

/**
 * Sub-agents (5.6). An approved agency creates sub-agents under it; each is an agency of its own with its own users,
 * wallet and bookings, within what the parent allows:
 *  - which portal permissions its users can have (on top of their roles), never more than the parent itself has;
 *  - a credit limit no higher than the parent's own, and whose use also counts against the parent's limit;
 *  - the parent's share of the commission it earns, posted in the ledger when a ticket is issued.
 * Money moves between the two wallets only as ledger transfers (WALLET_TRANSFER journals).
 * How deep the hierarchy may go is AGENCY_HIERARCHY_MAX_DEPTH (1 by default: sub-agents can't have sub-agents).
 */

const A = schema.agencies;
const S = schema.subAgentSettings;
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const nameOf = (a: { tradeName: string | null; legalName: string }) => a.tradeName ?? a.legalName;

export const maxDepth = () => env().AGENCY_HIERARCHY_MAX_DEPTH;

// ---------------------------------------------------------------- what a sub-agent may do

export interface AgencyLimits {
  /** Permissions every user of the agency is limited to; null for a top-level agency (only its roles count). */
  ceiling: Set<Permission> | null;
  /** An agency above this one that can't do business, which shuts this one out too. */
  blockedBy: { code: string; name: string; status: AgencyStatus } | null;
  /** Levels above this agency. */
  depth: number;
}

/** The limits an agency's place in a hierarchy puts on its users. */
export async function agencyLimits(agencyId: string, d: Tx | Db = db()): Promise<AgencyLimits> {
  const chain = await agencyChain(agencyId, d); // top-level first, this agency last
  const depth = Math.max(0, chain.length - 1);
  const ancestors = chain.slice(0, -1);
  let blockedBy: AgencyLimits['blockedBy'] = null;
  const bad = ancestors.find((a) => a.status !== 'APPROVED');
  if (bad) {
    const [row] = await d.select().from(A).where(eq(A.id, bad.id));
    blockedBy = { code: row.code, name: nameOf(row), status: row.status as AgencyStatus };
  }
  let ceiling: Set<Permission> | null = null;
  const subIds = chain.filter((a) => a.parentAgencyId).map((a) => a.id);
  if (subIds.length) {
    const rows = await d.select().from(S).where(inArray(S.agencyId, subIds));
    ceiling = new Set<Permission>(['b2b.access', ...SUBAGENT_GRANTABLE_PERMISSIONS]);
    for (const id of subIds) {
      const allowed = new Set(rows.find((r) => r.agencyId === id)?.allowedPermissions ?? []);
      for (const p of [...ceiling]) if (p !== 'b2b.access' && !allowed.has(p)) ceiling.delete(p);
    }
  }
  return { ceiling, blockedBy, depth };
}

/** A user's permissions once the agency's limits apply. */
export function limitPermissions(perms: Set<Permission>, l: AgencyLimits): Set<Permission> {
  const out = new Set([...perms].filter((p) => !l.ceiling || l.ceiling.has(p)));
  if (l.depth >= maxDepth()) out.delete('b2b.subagent.manage');
  return out;
}

/** What a parent can allow its sub-agents: what it can do itself, and no sub-agents below the deepest level. */
async function grantableBy(parentId: string): Promise<SubAgentPermission[]> {
  const l = await agencyLimits(parentId);
  return SUBAGENT_GRANTABLE_PERMISSIONS.filter((p) => (!l.ceiling || l.ceiling.has(p)) && (p !== 'b2b.subagent.manage' || l.depth + 2 <= maxDepth()));
}

function checkAllowed(allowed: readonly string[], grantable: readonly SubAgentPermission[]) {
  const bad = allowed.filter((p) => !(grantable as readonly string[]).includes(p));
  if (bad.length) throw new AppError('VALIDATION_ERROR', `You can't allow a sub-agent: ${bad.join(', ')}`);
}

// ---------------------------------------------------------------- creating

export interface NewSubAgent {
  legalName: string;
  tradeName?: string | null;
  panVatNumber?: string | null;
  email: string;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  user: { fullName: string; email: string; phone?: string | null };
  allowedPermissions?: SubAgentPermission[];
  commissionSharePercent?: number;
}

/** A one-time password the creator passes on; the user replaces it with *Forgot password*. */
export const tempPassword = () => randomBytes(12).toString('base64url');

/** Can this agency have sub-agents (one more level below it)? */
export async function canHaveSubAgents(agencyId: string, d: Tx | Db = db()) {
  const chain = await agencyChain(agencyId, d);
  return chain.length <= maxDepth();
}

/**
 * The parent creates a sub-agent and its first user (an Agency Admin, limited to what the parent allows). The
 * sub-agent can do business at once: the parent vouches for it, and Operations can suspend it. Returns the user's
 * temporary password, shown once for the parent to pass on.
 */
export async function createSubAgent(parent: { agencyId: string; userId: string }, input: NewSubAgent) {
  const [p] = await db().select().from(A).where(eq(A.id, parent.agencyId));
  if (!p || p.status !== 'APPROVED') throw new AppError('FORBIDDEN', 'Only an approved agency can create sub-agents');
  if (!(await canHaveSubAgents(parent.agencyId))) throw new AppError('FORBIDDEN', 'Sub-agents can’t have sub-agents of their own');
  const grantable = await grantableBy(parent.agencyId);
  const allowed = input.allowedPermissions ?? DEFAULT_SUBAGENT_PERMISSIONS.filter((x) => grantable.includes(x));
  checkAllowed(allowed, grantable);
  const password = tempPassword();
  const out = await db().transaction(async (tx) => {
    const d = tx as unknown as Db;
    const code = await nextAgencyCode(d);
    const [a] = await tx
      .insert(A)
      .values({
        code,
        legalName: input.legalName,
        tradeName: input.tradeName ?? null,
        panVatNumber: input.panVatNumber ?? null,
        email: input.email.toLowerCase(),
        phone: input.phone ?? null,
        address: input.address ?? null,
        city: input.city ?? null,
        contactName: input.contactName ?? null,
        contactPhone: input.contactPhone ?? null,
        registeredVia: 'PARENT',
        parentAgencyId: parent.agencyId,
        status: 'APPROVED',
        approvedAt: new Date(),
      })
      .returning();
    await tx.insert(schema.agencyStatusHistory).values({ agencyId: a.id, fromStatus: null, toStatus: 'APPROVED', agencyUserId: parent.userId, reason: `Created as a sub-agent of ${p.code}` });
    await tx.insert(S).values({ agencyId: a.id, allowedPermissions: [...allowed], commissionSharePercent: input.commissionSharePercent ?? 0, updatedByAgencyUser: parent.userId });
    const u = await createAgencyUser({ agencyId: a.id, email: input.user.email, fullName: input.user.fullName, phone: input.user.phone ?? null, password, roleCodes: ['AGENCY_ADMIN'] }, d);
    return { agency: a, userId: u.id };
  });
  return { agency: out.agency, user: (await usersOf(out.agency.id)).find((x) => x.id === out.userId)!, temporaryPassword: password };
}

/** The sub-agent, if it is this parent's own; otherwise not found (another agency's sub-agents don't exist for it). */
export async function ownSubAgent(parentId: string, subId: string) {
  const [a] = await db().select().from(A).where(and(eq(A.id, subId), eq(A.parentAgencyId, parentId), isNull(A.deletedAt)));
  if (!a) throw new AppError('NOT_FOUND', 'Sub-agent not found');
  return a;
}

export async function settingsOf(agencyId: string, d: Tx | Db = db()): Promise<SubAgentSettings> {
  const [s] = await d.select().from(S).where(eq(S.agencyId, agencyId));
  return { allowedPermissions: (s?.allowedPermissions ?? []) as SubAgentPermission[], commissionSharePercent: s?.commissionSharePercent ?? 0 };
}

export async function updateSubAgentSettings(parent: { agencyId: string; userId: string }, subId: string, patch: Partial<SubAgentSettings>) {
  await ownSubAgent(parent.agencyId, subId);
  const cur = await settingsOf(subId);
  const next = { ...cur, ...patch };
  if (patch.allowedPermissions) checkAllowed(patch.allowedPermissions, await grantableBy(parent.agencyId));
  await db()
    .insert(S)
    .values({ agencyId: subId, allowedPermissions: next.allowedPermissions, commissionSharePercent: next.commissionSharePercent, updatedByAgencyUser: parent.userId })
    .onConflictDoUpdate({ target: S.agencyId, set: { allowedPermissions: next.allowedPermissions, commissionSharePercent: next.commissionSharePercent, updatedByAgencyUser: parent.userId, updatedAt: new Date() } });
  return { before: cur, after: next };
}

// ---------------------------------------------------------------- status

/** Was the sub-agent's current suspension the parent's doing (so the parent may lift it)? */
async function suspendedByParent(agencyId: string): Promise<boolean> {
  const [h] = await db()
    .select({ to: schema.agencyStatusHistory.toStatus, byAgency: schema.agencyStatusHistory.agencyUserId })
    .from(schema.agencyStatusHistory)
    .where(eq(schema.agencyStatusHistory.agencyId, agencyId))
    .orderBy(desc(schema.agencyStatusHistory.createdAt), desc(schema.agencyStatusHistory.id))
    .limit(1);
  return h?.to === 'SUSPENDED' && !!h.byAgency;
}

/**
 * The parent suspends its sub-agent, or reactivates one it suspended. A suspension by YatraHyve, and closing an
 * agency, stay with Operations.
 */
export async function setSubAgentStatus(parent: { agencyId: string; userId: string }, subId: string, to: 'SUSPENDED' | 'APPROVED', reason: string) {
  const a = await ownSubAgent(parent.agencyId, subId);
  const from = a.status as AgencyStatus;
  if (to === 'SUSPENDED' && from !== 'APPROVED') throw new AppError('CONFLICT', 'Only an active sub-agent can be suspended');
  if (to === 'APPROVED') {
    if (from !== 'SUSPENDED') throw new AppError('CONFLICT', 'Only a suspended sub-agent can be reactivated');
    if (!(await suspendedByParent(subId))) throw new AppError('FORBIDDEN', 'YatraHyve suspended this sub-agent. Contact YatraHyve to reactivate it.');
  }
  return db().transaction(async (tx) => {
    const [u] = await tx.update(A).set({ status: to, updatedAt: new Date() }).where(and(eq(A.id, subId), eq(A.status, from))).returning();
    if (!u) throw new AppError('CONFLICT', 'The sub-agent’s status changed meanwhile; reload and retry');
    await tx.insert(schema.agencyStatusHistory).values({ agencyId: subId, fromStatus: from, toStatus: to, agencyUserId: parent.userId, reason });
    // A suspension ends the sub-agent's sessions at once.
    if (to === 'SUSPENDED') await tx.update(schema.agencyUsers).set({ tokenVersion: sql`${schema.agencyUsers.tokenVersion} + 1` }).where(eq(schema.agencyUsers.agencyId, subId));
    return u;
  });
}

// ---------------------------------------------------------------- users

export async function usersOf(agencyId: string): Promise<SubAgentUserView[]> {
  const U = schema.agencyUsers;
  const users = await db().select().from(U).where(and(eq(U.agencyId, agencyId), isNull(U.deletedAt))).orderBy(asc(U.createdAt));
  const roles = users.length
    ? await db()
        .select({ userId: schema.agencyUserRoles.agencyUserId, code: schema.roles.code, name: schema.roles.name })
        .from(schema.agencyUserRoles)
        .innerJoin(schema.roles, eq(schema.roles.id, schema.agencyUserRoles.roleId))
        .where(inArray(schema.agencyUserRoles.agencyUserId, users.map((u) => u.id)))
    : [];
  return users.map((u) => ({
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    phone: u.phone,
    roles: roles.filter((r) => r.userId === u.id).map(({ code, name }) => ({ code, name })),
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  }));
}

export async function addSubAgentUser(parentId: string, subId: string, input: { fullName: string; email: string; phone?: string | null; role: SubAgentUserRole }) {
  await ownSubAgent(parentId, subId);
  const password = tempPassword();
  const u = await createAgencyUser({ agencyId: subId, email: input.email, fullName: input.fullName, phone: input.phone ?? null, password, roleCodes: [input.role] });
  return { user: (await usersOf(subId)).find((x) => x.id === u.id)!, temporaryPassword: password };
}

/** Turn a sub-agent user's access off (their sessions end) or back on. */
export async function setSubAgentUserActive(parentId: string, subId: string, userId: string, active: boolean) {
  await ownSubAgent(parentId, subId);
  const U = schema.agencyUsers;
  const [u] = await db()
    .update(U)
    .set({ isActive: active, updatedAt: new Date(), ...(active ? { failedLogins: 0, lockedUntil: null } : { tokenVersion: sql`${U.tokenVersion} + 1` }) })
    .where(and(eq(U.id, userId), eq(U.agencyId, subId), isNull(U.deletedAt)))
    .returning();
  if (!u) throw new AppError('NOT_FOUND', 'User not found');
  return (await usersOf(subId)).find((x) => x.id === u.id)!;
}

// ---------------------------------------------------------------- money

/**
 * Move money between the parent's wallet and its sub-agent's: ALLOCATE gives the sub-agent funds (up to what the
 * parent can spend), RECLAIM takes back money the sub-agent holds (never its credit). One balanced journal; both
 * wallets are locked, so a booking can't spend the same money meanwhile.
 */
export async function transferWithSubAgent(
  parent: { agencyId: string; userId: string },
  subId: string,
  input: { direction: 'ALLOCATE' | 'RECLAIM'; amount: number; note: string | null; requestId?: string },
) {
  const sub = await ownSubAgent(parent.agencyId, subId);
  if (sub.status !== 'APPROVED' && input.direction === 'ALLOCATE') throw new AppError('CONFLICT', 'Funds can be moved to an active sub-agent only');
  return db().transaction(async (tx) => {
    await lockWalletChain(tx, subId); // the sub-agent and every agency above it, parent included
    if (input.direction === 'ALLOCATE') {
      const pos = await walletPosition(parent.agencyId, tx);
      if (input.amount > pos.available) throw new AppError('CONFLICT', `You have NPR ${pos.available.toLocaleString('en-IN')} available to move`, { available: pos.available });
    } else {
      const pos = await walletPosition(subId, tx);
      const held = Math.max(0, pos.balance);
      if (input.amount > held) throw new AppError('CONFLICT', `The sub-agent holds NPR ${held.toLocaleString('en-IN')}; only money it holds can be taken back`, { held });
    }
    const [parentWallet, subWallet] = [await walletSpec(tx, parent.agencyId), await walletSpec(tx, subId)];
    const toSub = input.direction === 'ALLOCATE';
    const [p] = await tx.select({ code: A.code }).from(A).where(eq(A.id, parent.agencyId));
    const posted = await postJournal(tx, {
      idempotencyKey: `transfer:${input.requestId ?? randomUUID()}`,
      kind: 'WALLET_TRANSFER',
      description: toSub ? `Funds from ${p.code} to sub-agent ${sub.code}` : `Funds returned by sub-agent ${sub.code} to ${p.code}`,
      agencyId: subId,
      actor: { type: 'agency', id: parent.userId },
      metadata: { parentAgencyId: parent.agencyId, direction: input.direction, note: input.note },
      lines: [
        // Debit the wallet the money leaves (its balance falls), credit the one it reaches.
        { account: toSub ? parentWallet : subWallet, amount: input.amount, memo: input.note ?? (toSub ? `To ${sub.code}` : `To ${p.code}`) },
        { account: toSub ? subWallet : parentWallet, amount: -input.amount, memo: input.note ?? (toSub ? `From ${p.code}` : `From ${sub.code}`) },
      ],
    });
    if (posted.created) {
      await notifyWallet(tx, subId, {
        what: toSub ? translatable('Funds from {0}', p.code) : translatable('Funds taken back by {0}', p.code),
        amount: input.amount,
        reference: posted.journal.reference,
        note: input.note,
        dedupeKey: `journal:${posted.journal.id}`,
      });
    }
    return posted;
  });
}

/** The parent sets its sub-agent's credit limit, never above its own. Use is also capped by the parent's limit. */
export async function setSubAgentCreditLimit(parent: { agencyId: string; userId: string }, subId: string, amount: number, reason: string) {
  await ownSubAgent(parent.agencyId, subId);
  const own = (await walletPosition(parent.agencyId)).creditLimit;
  if (amount > own) throw new AppError('VALIDATION_ERROR', `A sub-agent’s credit limit can’t be above your own (NPR ${own.toLocaleString('en-IN')})`);
  const [row] = await db().insert(schema.creditLimits).values({ agencyId: subId, amount, reason, setByAgencyUser: parent.userId }).returning();
  await db().transaction(async (tx) => {
    await checkWalletAlerts(tx, subId);
    await checkWalletAlerts(tx, parent.agencyId);
  });
  return row;
}

// ---------------------------------------------------------------- performance

const ZERO: SubAgentPerformance = { bookings: 0, ticketed: 0, cancelled: 0, sales: 0, commission: 0, parentShare: 0 };
const CANCELLED = ['CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'];

/** Bookings made in [from, to) by these agencies, and the commission shared to their parent in that time. */
export async function performance(agencyIds: string[], from: Date, to: Date): Promise<Map<string, SubAgentPerformance>> {
  const out = new Map(agencyIds.map((id) => [id, { ...ZERO }]));
  if (!agencyIds.length) return out;
  const B = schema.bookings;
  const rows = await db()
    .select({
      agencyId: B.agencyId,
      bookings: count(),
      ticketed: sql<number>`count(*) filter (where ${B.status} = 'TICKETED')::int`,
      cancelled: sql<number>`count(*) filter (where ${B.status} in (${sql.join(CANCELLED.map((s) => sql`${s}`), sql`, `)}))::int`,
      sales: sql<number>`coalesce(sum(${B.totalAmount}) filter (where ${B.status} = 'TICKETED'), 0)::float`,
      commission: sql<number>`coalesce(sum(${B.agencyCommissionTotal}) filter (where ${B.status} = 'TICKETED'), 0)::float`,
    })
    .from(B)
    .where(and(eq(B.channel, 'B2B'), inArray(B.agencyId, agencyIds), sql`${B.createdAt} >= ${from}`, sql`${B.createdAt} < ${to}`))
    .groupBy(B.agencyId);
  for (const r of rows) Object.assign(out.get(r.agencyId!)!, { bookings: r.bookings, ticketed: r.ticketed, cancelled: r.cancelled, sales: r2(r.sales), commission: r2(r.commission) });
  const J = schema.ledgerJournals;
  const shares = await db()
    .select({
      agencyId: J.agencyId,
      share: sql<number>`coalesce(sum(case when ${J.kind} = 'COMMISSION_SHARE' then 1 else -1 end * (${J.metadata}->>'parentShare')::numeric), 0)::float`,
    })
    .from(J)
    .where(and(inArray(J.kind, ['COMMISSION_SHARE', 'COMMISSION_SHARE_REVERSED']), inArray(J.agencyId, agencyIds), sql`${J.createdAt} >= ${from}`, sql`${J.createdAt} < ${to}`))
    .groupBy(J.agencyId);
  for (const s of shares) out.get(s.agencyId!)!.parentShare = r2(s.share);
  return out;
}

const add = (a: SubAgentPerformance, b: SubAgentPerformance): SubAgentPerformance => ({
  bookings: a.bookings + b.bookings,
  ticketed: a.ticketed + b.ticketed,
  cancelled: a.cancelled + b.cancelled,
  sales: r2(a.sales + b.sales),
  commission: r2(a.commission + b.commission),
  parentShare: r2(a.parentShare + b.parentShare),
});

/** Midnight Nepal time at the start of the month `offset` months from the one containing `at`. */
function nepalMonthStart(at: Date, offset = 0): Date {
  const npt = new Date(at.getTime() + 345 * 60_000);
  const y = npt.getUTCFullYear();
  const m = npt.getUTCMonth() + offset;
  return new Date(Date.UTC(y, m, 1) - 345 * 60_000);
}
const nepalDate = (d: Date) => new Date(d.getTime() + 345 * 60_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- views

async function listItems(parentId: string, from: Date, to: Date, only?: string): Promise<SubAgentListItem[]> {
  const subs = await db()
    .select()
    .from(A)
    .where(and(eq(A.parentAgencyId, parentId), isNull(A.deletedAt), only ? eq(A.id, only) : undefined))
    .orderBy(asc(A.code));
  if (!subs.length) return [];
  const ids = subs.map((s) => s.id);
  const [wallets, perf, settings, users, suspended] = await Promise.all([
    walletSummaries(),
    performance(ids, from, to),
    db().select().from(S).where(inArray(S.agencyId, ids)),
    db()
      .select({ agencyId: schema.agencyUsers.agencyId, n: count() })
      .from(schema.agencyUsers)
      .where(and(inArray(schema.agencyUsers.agencyId, ids), isNull(schema.agencyUsers.deletedAt)))
      .groupBy(schema.agencyUsers.agencyId),
    Promise.all(subs.map((s) => (s.status === 'SUSPENDED' ? suspendedByParent(s.id) : Promise.resolve(false)))),
  ]);
  return subs.map((s, i) => ({
    id: s.id,
    code: s.code,
    name: nameOf(s),
    legalName: s.legalName,
    status: s.status as AgencyStatus,
    suspendedByParent: suspended[i],
    city: s.city,
    email: s.email,
    users: users.find((u) => u.agencyId === s.id)?.n ?? 0,
    wallet: wallets.find((w) => w.agencyId === s.id)!,
    commissionSharePercent: settings.find((x) => x.agencyId === s.id)?.commissionSharePercent ?? 0,
    performance: perf.get(s.id)!,
    createdAt: s.createdAt.toISOString(),
  }));
}

/** The parent's sub-agents with their wallets and their figures for [from, to) (default: this month, Nepal time). */
export async function listSubAgents(parentId: string, period?: { from: Date; to: Date }): Promise<SubAgentList> {
  const from = period?.from ?? nepalMonthStart(new Date());
  const to = period?.to ?? nepalMonthStart(new Date(), 1);
  const items = await listItems(parentId, from, to);
  return {
    subAgents: items,
    from: nepalDate(from),
    to: nepalDate(new Date(to.getTime() - 1)),
    totals: items.reduce((t, s) => add(t, s.performance), { ...ZERO }),
    canCreate: await canHaveSubAgents(parentId),
    parentCreditLimit: (await walletPosition(parentId)).creditLimit,
  };
}

export async function subAgentDetail(parentId: string, subId: string): Promise<SubAgentDetail> {
  const a = await ownSubAgent(parentId, subId);
  const now = new Date();
  const [[item], settings, grantable, users, credit, history, parentPos] = await Promise.all([
    listItems(parentId, nepalMonthStart(now), nepalMonthStart(now, 1), subId),
    settingsOf(subId),
    grantableBy(parentId),
    usersOf(subId),
    db()
      .select({
        id: schema.creditLimits.id,
        amount: schema.creditLimits.amount,
        reason: schema.creditLimits.reason,
        setBy: sql<string | null>`coalesce((select full_name from agency_users where id = ${schema.creditLimits.setByAgencyUser}), case when ${schema.creditLimits.requestedBy} is not null then 'YatraHyve' end)`,
        createdAt: schema.creditLimits.createdAt,
      })
      .from(schema.creditLimits)
      .where(eq(schema.creditLimits.agencyId, subId))
      .orderBy(desc(schema.creditLimits.createdAt))
      .limit(20),
    db()
      .select({
        fromStatus: schema.agencyStatusHistory.fromStatus,
        toStatus: schema.agencyStatusHistory.toStatus,
        reason: schema.agencyStatusHistory.reason,
        by: sql<string>`coalesce((select full_name from agency_users where id = ${schema.agencyStatusHistory.agencyUserId}), 'YatraHyve')`,
        createdAt: schema.agencyStatusHistory.createdAt,
      })
      .from(schema.agencyStatusHistory)
      .where(eq(schema.agencyStatusHistory.agencyId, subId))
      .orderBy(desc(schema.agencyStatusHistory.createdAt))
      .limit(20),
    walletPosition(parentId),
  ]);
  const months = [];
  for (let i = -5; i <= 0; i++) {
    const from = nepalMonthStart(now, i);
    const perf = (await performance([subId], from, nepalMonthStart(now, i + 1))).get(subId)!;
    months.push({ month: nepalDate(from).slice(0, 7), performance: perf });
  }
  return {
    subAgent: { ...item, panVatNumber: a.panVatNumber, phone: a.phone, address: a.address, contactName: a.contactName, contactPhone: a.contactPhone },
    settings,
    grantable,
    users,
    creditHistory: credit.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
    statusHistory: history.map((h) => ({ ...h, fromStatus: h.fromStatus as AgencyStatus | null, toStatus: h.toStatus as AgencyStatus, createdAt: h.createdAt.toISOString() })),
    months,
    parentAvailable: parentPos.available,
    parentCreditLimit: parentPos.creditLimit,
  };
}

/** Operations: where an agency sits in a hierarchy. */
export async function hierarchyView(agencyId: string): Promise<AgencyHierarchyView> {
  const [a] = await db().select().from(A).where(eq(A.id, agencyId));
  if (!a) throw new AppError('NOT_FOUND', 'Agency not found');
  const [parent] = a.parentAgencyId ? await db().select().from(A).where(eq(A.id, a.parentAgencyId)) : [];
  const subs = await db().select().from(A).where(and(eq(A.parentAgencyId, agencyId), isNull(A.deletedAt))).orderBy(asc(A.code));
  const [wallets, settings] = await Promise.all([walletSummaries(), subs.length ? db().select().from(S).where(inArray(S.agencyId, subs.map((s) => s.id))) : Promise.resolve([])]);
  return {
    parent: parent ? { id: parent.id, code: parent.code, name: nameOf(parent), status: parent.status as AgencyStatus } : null,
    depth: (await agencyChain(agencyId)).length - 1,
    maxDepth: maxDepth(),
    settings: a.parentAgencyId ? await settingsOf(agencyId) : null,
    subAgents: subs.map((s) => {
      const w = wallets.find((x) => x.agencyId === s.id);
      return {
        id: s.id,
        code: s.code,
        name: nameOf(s),
        status: s.status as AgencyStatus,
        balance: w?.balance ?? 0,
        creditLimit: w?.creditLimit ?? 0,
        outstanding: w?.outstanding ?? 0,
        commissionSharePercent: settings.find((x) => x.agencyId === s.id)?.commissionSharePercent ?? 0,
      };
    }),
  };
}

