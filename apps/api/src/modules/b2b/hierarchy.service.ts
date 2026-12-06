import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  HIERARCHY_DEPTH_MAX,
  SUBAGENT_GRANTABLE_PERMISSIONS,
  SUBAGENT_USER_ROLES,
  type AgencyGroupView,
  type AgencyStatus,
  type BranchReport,
  type ConsolidatedStatement,
  type SubAgentPerformance,
  type SubAgentPermission,
  type SubAgentTemplateView,
} from '@yatrahyve/shared';
import { db, schema, type Db, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import { walletStatement } from '../ledger/ledger.service';
import { walletSummaries } from '../ledger/ledger-views';
import { checkWalletAlerts } from '../ledger/wallet-alerts';
import { agencyChain, lockWalletChain, walletPosition } from '../ledger/wallet-position';
import { branchHeight, branchOf, checkAllowed, grantableBy, maxDepthFor, ownSubAgent, performance, settingsOf } from './sub-agents.service';

/**
 * Advanced agency hierarchies (7.5).
 *  - Agency groups: Operations sets how many levels of sub-agents each group's hierarchies may have.
 *  - Moving a sub-agent to another parent (Operations), keeping its wallet, bookings and users.
 *  - Permission templates: a parent's named sets of what its sub-agents may do, and what each role keeps there.
 *  - Branch reports and consolidated statements for an agency and everything below it.
 * Branch-wide pricing rules and markups are in the pricing and markup services.
 */

const A = schema.agencies;
const G = schema.agencyGroups;
const S = schema.subAgentSettings;
const T = schema.subAgentTemplates;
const nameOf = (a: { tradeName: string | null; legalName: string }) => a.tradeName ?? a.legalName;
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;

// ---------------------------------------------------------------- agency groups

export const groupSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/, 'Use 2–20 letters, digits, - or _'),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).nullish(),
    maxDepth: z.number().int().min(0).max(HIERARCHY_DEPTH_MAX),
  })
  .strict();

/** The deepest hierarchy (levels below the top) among these top-level agencies. */
async function deepestOf(topIds: string[], d: Tx | Db = db()): Promise<number> {
  let deepest = 0;
  for (const id of topIds) deepest = Math.max(deepest, await branchHeight(id, d));
  return deepest;
}

async function topsInGroup(groupId: string, d: Tx | Db = db()) {
  return (await d.select({ id: A.id }).from(A).where(and(eq(A.groupId, groupId), isNull(A.parentAgencyId), isNull(A.deletedAt)))).map((r) => r.id);
}

export async function listGroups(): Promise<AgencyGroupView[]> {
  const rows = await db().select().from(G).orderBy(asc(G.name));
  const out: AgencyGroupView[] = [];
  for (const g of rows) {
    const tops = await topsInGroup(g.id);
    out.push({ id: g.id, code: g.code, name: g.name, description: g.description, maxDepth: g.maxDepth, agencies: tops.length, deepest: await deepestOf(tops), updatedAt: g.updatedAt.toISOString() });
  }
  return out;
}

const dupGroup = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  if (err?.code === '23505' || err?.cause?.code === '23505') throw new AppError('CONFLICT', 'A group with this code already exists');
  throw e;
};

export async function createGroup(staffId: string, input: z.infer<typeof groupSchema>) {
  try {
    const [g] = await db()
      .insert(G)
      .values({ ...input, description: input.description ?? null, createdBy: staffId, updatedBy: staffId })
      .returning();
    return g;
  } catch (e) {
    return dupGroup(e);
  }
}

/** Change a group. Its depth can't go below the deepest hierarchy already in it. */
export async function updateGroup(staffId: string, id: string, input: z.infer<typeof groupSchema>) {
  return db().transaction(async (tx) => {
    const [before] = await tx.select().from(G).where(eq(G.id, id)).for('update');
    if (!before) throw new AppError('NOT_FOUND', 'Group not found');
    if (input.maxDepth < before.maxDepth) {
      const deepest = await deepestOf(await topsInGroup(id, tx), tx);
      if (input.maxDepth < deepest) throw new AppError('CONFLICT', `An agency in this group already has sub-agents ${deepest} level${deepest === 1 ? '' : 's'} deep. Move them first.`, { deepest });
    }
    try {
      const [after] = await tx
        .update(G)
        .set({ ...input, description: input.description ?? null, updatedBy: staffId, updatedAt: new Date() })
        .where(eq(G.id, id))
        .returning();
      return { before, after };
    } catch (e) {
      return dupGroup(e);
    }
  });
}

/** Put a top-level agency in a group (or none: the platform default). Its hierarchy must fit the new depth. */
export async function setAgencyGroup(agencyId: string, groupId: string | null) {
  const [a] = await db().select().from(A).where(eq(A.id, agencyId));
  if (!a) throw new AppError('NOT_FOUND', 'Agency not found');
  if (a.parentAgencyId) throw new AppError('VALIDATION_ERROR', 'A sub-agent follows the group of the agency at the top of its hierarchy');
  if (groupId) {
    const [g] = await db().select().from(G).where(eq(G.id, groupId));
    if (!g) throw new AppError('NOT_FOUND', 'Group not found');
  }
  const before = a.groupId;
  await db().update(A).set({ groupId, updatedAt: new Date() }).where(eq(A.id, agencyId));
  const allowed = await maxDepthFor(agencyId);
  const height = await branchHeight(agencyId);
  if (height > allowed) {
    await db().update(A).set({ groupId: before }).where(eq(A.id, agencyId));
    throw new AppError('CONFLICT', `This agency already has sub-agents ${height} level${height === 1 ? '' : 's'} deep; that group allows ${allowed}.`, { height, allowed });
  }
  return { before, after: groupId };
}

// ---------------------------------------------------------------- moving a sub-agent

export const moveSchema = z.object({ parentAgencyId: z.string().uuid().nullable(), reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(500) }).strict();

/**
 * Operations moves a sub-agent (with everything below it) under another parent, or makes it a top-level agency. Its
 * wallet, bookings, users and statements stay its own. What it may do is cut to what the new parent can allow, the
 * new parent takes no commission share until it sets one, and a template of the old parent no longer applies.
 * Refused if the new parent is in its own branch or can't do business, if the branch would be deeper than the new
 * hierarchy allows, or if its credit doesn't fit within the new parent's.
 */
export async function moveSubAgent(staffId: string, subId: string, input: z.infer<typeof moveSchema>) {
  const [sub] = await db().select().from(A).where(and(eq(A.id, subId), isNull(A.deletedAt)));
  if (!sub) throw new AppError('NOT_FOUND', 'Agency not found');
  if (!sub.parentAgencyId) throw new AppError('VALIDATION_ERROR', 'Only a sub-agent can be moved');
  const to = input.parentAgencyId;
  if (to === sub.parentAgencyId) throw new AppError('VALIDATION_ERROR', 'It is already under that agency');
  const branch = await branchOf(subId);
  const height = Math.max(0, ...branch.map((b) => b.level));
  let target: typeof sub | undefined;
  if (to) {
    [target] = await db().select().from(A).where(and(eq(A.id, to), isNull(A.deletedAt)));
    if (!target) throw new AppError('NOT_FOUND', 'New parent not found');
    if (branch.some((b) => b.id === to)) throw new AppError('VALIDATION_ERROR', 'An agency can’t be moved under one of its own sub-agents');
    if (target.status !== 'APPROVED') throw new AppError('CONFLICT', 'The new parent must be an approved agency');
    const chain = await agencyChain(to);
    const allowed = await maxDepthFor(chain[0].id);
    // The new parent sits `chain.length - 1` levels down; the sub-agent goes one below it, its branch below that.
    if (chain.length + height > allowed) throw new AppError('CONFLICT', `That hierarchy allows ${allowed} level${allowed === 1 ? '' : 's'} of sub-agents; this one would reach ${chain.length + height}.`, { allowed, would: chain.length + height });
  } else {
    const allowed = await maxDepthFor(subId);
    if (height > allowed) throw new AppError('CONFLICT', `As a top-level agency its branch would be ${height} level${height === 1 ? '' : 's'} deep; its group allows ${allowed}.`, { allowed, would: height });
  }
  const [oldParent] = await db().select().from(A).where(eq(A.id, sub.parentAgencyId));
  const grantable = to ? await grantableBy(to) : [];
  return db().transaction(async (tx) => {
    // Lock both chains, so no booking can use credit while the branch changes hands.
    await lockWalletChain(tx, subId);
    if (to) await lockWalletChain(tx, to);
    const pos = await walletPosition(subId, tx);
    if (to) {
      const np = await walletPosition(to, tx);
      if (pos.creditLimit > np.creditLimit) throw new AppError('CONFLICT', `Its credit limit (NPR ${pos.creditLimit.toLocaleString('en-IN')}) is above the new parent’s (NPR ${np.creditLimit.toLocaleString('en-IN')}). Lower it first.`, { creditLimit: pos.creditLimit, parentLimit: np.creditLimit });
      const used = Math.max(0, -pos.balance) + pos.subAgentCredit;
      const room = Math.max(0, np.available - Math.max(0, np.balance));
      if (used > room) throw new AppError('CONFLICT', `The branch is using NPR ${used.toLocaleString('en-IN')} of credit; the new parent has NPR ${room.toLocaleString('en-IN')} of credit free.`, { used, room });
    }
    const [moved] = await tx.update(A).set({ parentAgencyId: to, updatedAt: new Date() }).where(and(eq(A.id, subId), eq(A.parentAgencyId, sub.parentAgencyId!))).returning();
    if (!moved) throw new AppError('CONFLICT', 'The agency changed meanwhile; reload and retry');
    const before = await settingsOf(subId, tx);
    let after = before;
    if (to) {
      after = { allowedPermissions: before.allowedPermissions.filter((p) => grantable.includes(p)), commissionSharePercent: 0, templateId: null, rolePermissions: before.rolePermissions };
      await tx
        .insert(S)
        .values({ agencyId: subId, allowedPermissions: after.allowedPermissions, commissionSharePercent: 0, templateId: null, rolePermissions: after.rolePermissions ?? {} })
        .onConflictDoUpdate({ target: S.agencyId, set: { allowedPermissions: after.allowedPermissions, commissionSharePercent: 0, templateId: null, updatedByAgencyUser: null, updatedAt: new Date() } });
    } else {
      // A top-level agency answers to no parent: its allowances no longer apply.
      await tx.delete(S).where(eq(S.agencyId, subId));
    }
    const reason = `Moved from ${oldParent?.code ?? '—'} to ${target?.code ?? 'top level'}: ${input.reason}`;
    await tx.insert(schema.agencyStatusHistory).values({ agencyId: subId, fromStatus: sub.status, toStatus: sub.status, actorId: staffId, reason });
    // Its users' permissions are worked out per request, so they change at once; end sessions anyway so the
    // portal reloads what they may do.
    await tx.update(schema.agencyUsers).set({ tokenVersion: sql`${schema.agencyUsers.tokenVersion} + 1` }).where(eq(schema.agencyUsers.agencyId, subId));
    for (const id of [oldParent?.id, to].filter(Boolean) as string[]) await checkWalletAlerts(tx, id);
    return { from: oldParent ? { id: oldParent.id, code: oldParent.code } : null, to: target ? { id: target.id, code: target.code } : null, settingsBefore: before, settingsAfter: after };
  });
}

// ---------------------------------------------------------------- permission templates

const perm = z.enum(SUBAGENT_GRANTABLE_PERMISSIONS);
export const templateSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(500).nullish(),
    allowedPermissions: z.array(perm).max(SUBAGENT_GRANTABLE_PERMISSIONS.length),
    rolePermissions: z.partialRecord(z.enum(SUBAGENT_USER_ROLES), z.array(perm).max(SUBAGENT_GRANTABLE_PERMISSIONS.length)).optional(),
  })
  .strict();
type TemplateInput = z.infer<typeof templateSchema>;

export const MAX_TEMPLATES = 30;

function cleanTemplate(input: TemplateInput, grantable: SubAgentPermission[]) {
  checkAllowed(input.allowedPermissions, grantable);
  const allowed = [...new Set(input.allowedPermissions)];
  const roles: Record<string, string[]> = {};
  for (const [role, ps] of Object.entries(input.rolePermissions ?? {})) {
    if (!ps) continue;
    const outside = ps.filter((p) => !allowed.includes(p));
    if (outside.length) throw new AppError('VALIDATION_ERROR', `A role can only keep what the sub-agent may do: ${outside.join(', ')}`, { role });
    roles[role] = [...new Set(ps)];
  }
  return { allowedPermissions: allowed, rolePermissions: roles };
}

function templateView(t: typeof T.$inferSelect, n: number): SubAgentTemplateView {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    allowedPermissions: t.allowedPermissions as SubAgentPermission[],
    rolePermissions: t.rolePermissions as SubAgentTemplateView['rolePermissions'],
    subAgents: n,
    updatedAt: t.updatedAt.toISOString(),
  };
}

export async function listTemplates(parentId: string): Promise<SubAgentTemplateView[]> {
  const rows = await db().select().from(T).where(eq(T.agencyId, parentId)).orderBy(asc(T.name));
  const counts = rows.length
    ? await db()
        .select({ id: S.templateId, n: count() })
        .from(S)
        .innerJoin(A, eq(A.id, S.agencyId))
        .where(and(inArray(S.templateId, rows.map((r) => r.id)), eq(A.parentAgencyId, parentId), isNull(A.deletedAt)))
        .groupBy(S.templateId)
    : [];
  return rows.map((t) => templateView(t, counts.find((c) => c.id === t.id)?.n ?? 0));
}

async function ownTemplate(parentId: string, id: string, d: Tx | Db = db()) {
  const [t] = await d.select().from(T).where(and(eq(T.id, id), eq(T.agencyId, parentId)));
  if (!t) throw new AppError('NOT_FOUND', 'Template not found');
  return t;
}

const dupTemplate = (e: unknown): never => {
  const err = e as { code?: string; cause?: { code?: string } };
  if (err?.code === '23505' || err?.cause?.code === '23505') throw new AppError('CONFLICT', 'You already have a template with this name');
  throw e;
};

export async function createTemplate(parent: { agencyId: string; userId: string }, input: TemplateInput) {
  const clean = cleanTemplate(input, await grantableBy(parent.agencyId));
  const [{ n }] = await db().select({ n: count() }).from(T).where(eq(T.agencyId, parent.agencyId));
  if (n >= MAX_TEMPLATES) throw new AppError('VALIDATION_ERROR', `You can have up to ${MAX_TEMPLATES} templates`);
  try {
    const [t] = await db()
      .insert(T)
      .values({ agencyId: parent.agencyId, name: input.name, description: input.description ?? null, ...clean, updatedByAgencyUser: parent.userId })
      .returning();
    return templateView(t, 0);
  } catch (e) {
    return dupTemplate(e);
  }
}

/** Change a template; every sub-agent following it follows the change at once. */
export async function updateTemplate(parent: { agencyId: string; userId: string }, id: string, input: TemplateInput) {
  const clean = cleanTemplate(input, await grantableBy(parent.agencyId));
  return db().transaction(async (tx) => {
    const before = await ownTemplate(parent.agencyId, id, tx);
    let after: typeof before;
    try {
      [after] = await tx
        .update(T)
        .set({ name: input.name, description: input.description ?? null, ...clean, updatedByAgencyUser: parent.userId, updatedAt: new Date() })
        .where(eq(T.id, id))
        .returning();
    } catch (e) {
      return dupTemplate(e);
    }
    const linked = await tx
      .update(S)
      .set({ allowedPermissions: clean.allowedPermissions, rolePermissions: clean.rolePermissions, updatedByAgencyUser: parent.userId, updatedAt: new Date() })
      .where(and(eq(S.templateId, id), inArray(S.agencyId, tx.select({ id: A.id }).from(A).where(eq(A.parentAgencyId, parent.agencyId)))))
      .returning({ id: S.agencyId });
    return { before: templateView(before, linked.length), after: templateView(after, linked.length), subAgents: linked.map((l) => l.id) };
  });
}

/** Delete a template. Sub-agents that followed it keep what they had, as their own settings. */
export async function deleteTemplate(parentId: string, id: string) {
  const t = await ownTemplate(parentId, id);
  await db().delete(T).where(eq(T.id, id)); // settings.template_id is set to null by the foreign key
  return templateView(t, 0);
}

/**
 * Make a sub-agent follow a template (its allowed permissions and role limits become the template's), or stop
 * following one (`null`: it keeps what it has, and role limits are cleared).
 */
export async function applyTemplate(parent: { agencyId: string; userId: string }, subId: string, templateId: string | null) {
  await ownSubAgent(parent.agencyId, subId);
  const before = await settingsOf(subId);
  let next: { allowedPermissions: string[]; rolePermissions: Record<string, string[]>; templateId: string | null };
  if (templateId) {
    const t = await ownTemplate(parent.agencyId, templateId);
    const grantable = await grantableBy(parent.agencyId);
    // A template can hold what the parent could once allow but no longer can: pass on only what it still can.
    const allowed = (t.allowedPermissions as SubAgentPermission[]).filter((p) => grantable.includes(p));
    const roles = Object.fromEntries(Object.entries(t.rolePermissions).map(([r, ps]) => [r, ps.filter((p) => allowed.includes(p as SubAgentPermission))]));
    next = { allowedPermissions: allowed, rolePermissions: roles, templateId };
  } else {
    next = { allowedPermissions: before.allowedPermissions, rolePermissions: {}, templateId: null };
  }
  await db()
    .insert(S)
    .values({ agencyId: subId, ...next, commissionSharePercent: before.commissionSharePercent, updatedByAgencyUser: parent.userId })
    .onConflictDoUpdate({ target: S.agencyId, set: { ...next, updatedByAgencyUser: parent.userId, updatedAt: new Date() } });
  return { before, after: await settingsOf(subId) };
}

// ---------------------------------------------------------------- branch reports and statements

const ZERO: SubAgentPerformance = { bookings: 0, ticketed: 0, cancelled: 0, sales: 0, commission: 0, parentShare: 0 };
const add = (a: SubAgentPerformance, b: SubAgentPerformance): SubAgentPerformance => ({
  bookings: a.bookings + b.bookings,
  ticketed: a.ticketed + b.ticketed,
  cancelled: a.cancelled + b.cancelled,
  sales: r2(a.sales + b.sales),
  commission: r2(a.commission + b.commission),
  parentShare: r2(a.parentShare + b.parentShare),
});
const nepalDate = (d: Date) => new Date(d.getTime() + 345 * 60_000).toISOString().slice(0, 10);

/** An agency and every sub-agent below it, at any level, with wallets and figures for bookings made in [from, to). */
export async function branchReport(agencyId: string, from: Date, to: Date): Promise<BranchReport> {
  const branch = await branchOf(agencyId);
  const ids = branch.map((b) => b.id);
  const [rows, wallets, perf] = await Promise.all([db().select().from(A).where(inArray(A.id, ids)), walletSummaries(), performance(ids, from, to)]);
  const codeOf = new Map(rows.map((r) => [r.id, r.code]));
  const out = branch.map((b) => {
    const a = rows.find((r) => r.id === b.id)!;
    const w = wallets.find((x) => x.agencyId === b.id);
    return {
      id: a.id,
      code: a.code,
      name: nameOf(a),
      status: a.status as AgencyStatus,
      level: b.level,
      parent: b.level > 0 && b.parentAgencyId ? { id: b.parentAgencyId, code: codeOf.get(b.parentAgencyId) ?? '' } : null,
      balance: w?.balance ?? 0,
      creditLimit: w?.creditLimit ?? 0,
      performance: perf.get(b.id) ?? { ...ZERO },
    };
  });
  const branchTotals = out.filter((r) => r.level > 0).reduce((t, r) => add(t, r.performance), { ...ZERO });
  return { from: nepalDate(from), to: nepalDate(new Date(to.getTime() - 1)), rows: out, branchTotals, totals: add(branchTotals, out[0]?.performance ?? ZERO) };
}

export const STATEMENT_ENTRY_LIMIT = 2000;

/**
 * Every wallet in an agency's branch over [from, to): each agency's opening, money in and out, and closing, all of
 * them together, and their entries side by side. A journal that touches two wallets of the branch (a transfer, a
 * commission share) is internal: it moves money within the branch, so it cancels out in the combined figures.
 */
export async function consolidatedStatement(agencyId: string, from: Date, to: Date, limit = STATEMENT_ENTRY_LIMIT): Promise<ConsolidatedStatement> {
  const branch = await branchOf(agencyId);
  const statements = [];
  for (const b of branch) statements.push({ b, s: await walletStatement(b.id, from, to) });
  const seen = new Map<string, number>();
  for (const { s } of statements) for (const l of s.lines) seen.set(l.journalReference, (seen.get(l.journalReference) ?? 0) + 1);
  const p = (n: number) => Math.round(n * 100);
  const agencies = statements.map(({ b, s }) => ({
    id: s.agency.id,
    code: s.agency.code,
    name: s.agency.name,
    level: b.level,
    opening: s.openingBalance,
    credits: s.totalIn,
    debits: s.totalOut,
    closing: s.closingBalance,
  }));
  const entries = statements
    .flatMap(({ s }) =>
      s.lines.map((l) => ({
        at: l.date,
        agencyCode: s.agency.code,
        reference: l.journalReference,
        kind: l.kind,
        description: l.description,
        amount: l.amount,
        internal: (seen.get(l.journalReference) ?? 0) > 1,
      })),
    )
    .sort((a, b) => a.at.localeCompare(b.at) || a.reference.localeCompare(b.reference) || a.agencyCode.localeCompare(b.agencyCode));
  const sum = (f: (x: (typeof agencies)[number]) => number) => agencies.reduce((t, x) => t + p(f(x)), 0) / 100;
  const internal = entries.filter((e) => e.internal && e.amount > 0).reduce((t, e) => t + p(e.amount), 0) / 100;
  return {
    from: nepalDate(from),
    to: nepalDate(new Date(to.getTime() - 1)),
    agencies,
    // Internal moves appear once as money in and once as money out: leave both out of the combined flows.
    combined: { opening: sum((x) => x.opening), credits: r2(sum((x) => x.credits) - internal), debits: r2(sum((x) => x.debits) - internal), closing: sum((x) => x.closing), internal },
    entries: entries.slice(0, limit),
    truncated: entries.length > limit,
  };
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};
const nepalTime = (iso: string) => {
  const t = new Date(new Date(iso).getTime() + 345 * 60_000).toISOString();
  return `${t.slice(0, 10)} ${t.slice(11, 16)}`;
};

export function consolidatedCsv(title: string, s: ConsolidatedStatement): string {
  const rows: unknown[][] = [
    [title],
    ['Period', s.from, s.to],
    [],
    ['Agency', 'Name', 'Level', 'Opening (NPR)', 'In (NPR)', 'Out (NPR)', 'Closing (NPR)'],
    ...s.agencies.map((a) => [a.code, a.name, a.level, a.opening.toFixed(2), a.credits.toFixed(2), a.debits.toFixed(2), a.closing.toFixed(2)]),
    ['All wallets', '', '', s.combined.opening.toFixed(2), s.combined.credits.toFixed(2), s.combined.debits.toFixed(2), s.combined.closing.toFixed(2)],
    ['Moved within the branch', '', '', '', s.combined.internal.toFixed(2)],
    [],
    ['Date (Nepal time)', 'Agency', 'Reference', 'Type', 'Description', 'In (NPR)', 'Out (NPR)', 'Within the branch'],
    ...s.entries.map((e) => [nepalTime(e.at), e.agencyCode, e.reference, e.kind, e.description, e.amount > 0 ? e.amount.toFixed(2) : '', e.amount < 0 ? (-e.amount).toFixed(2) : '', e.internal ? 'yes' : '']),
  ];
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
