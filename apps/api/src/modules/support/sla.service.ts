import { and, asc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  DEFAULT_SLA_TARGETS,
  ESCALATION_LABELS,
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  slaTimers,
  type EscalationLevel,
  type SlaPolicyView,
  type SlaReport,
  type SlaReportMetrics,
  type SlaTargets,
  type SupportCategory,
  type SupportPriority,
  type SupportStatus,
  type SupportTicketChip,
} from '@yatrahyve/shared';
import { db, schema, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import { env } from '../../config/env';
import { logger } from '../../core/logger';

/**
 * Support SLAs and escalation (3.6).
 *
 * The resolution clock runs only while a request is OPEN (waiting for us). `paused_since` records when it
 * last stopped; reopening adds the stopped time to `paused_seconds`. The effective resolution due time is
 * `resolution_due_at + paused_seconds`. Breach flags are set when a timer runs out (by the SLA sweep) or
 * when the request is answered or resolved late, and they are never cleared.
 */

type TicketRow = typeof schema.supportTickets.$inferSelect;
type TicketSet = Partial<typeof schema.supportTickets.$inferInsert>;

// ---------------------------------------------------------------- policies

export async function slaPolicies(): Promise<Record<SupportPriority, SlaTargets>> {
  const rows = await db().select().from(schema.supportSlaPolicies);
  const out = { ...DEFAULT_SLA_TARGETS };
  for (const r of rows) out[r.priority as SupportPriority] = { firstResponseMinutes: r.firstResponseMinutes, resolutionMinutes: r.resolutionMinutes };
  return out;
}

export async function slaPolicyViews(): Promise<SlaPolicyView[]> {
  const rows = await db()
    .select({ p: schema.supportSlaPolicies, name: schema.staffUsers.fullName })
    .from(schema.supportSlaPolicies)
    .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.supportSlaPolicies.updatedBy));
  return [...SUPPORT_PRIORITIES].reverse().map((priority) => {
    const r = rows.find((x) => x.p.priority === priority);
    const d = DEFAULT_SLA_TARGETS[priority];
    return { priority, firstResponseMinutes: r?.p.firstResponseMinutes ?? d.firstResponseMinutes, resolutionMinutes: r?.p.resolutionMinutes ?? d.resolutionMinutes, updatedAt: r?.p.updatedAt?.toISOString() ?? null, updatedByName: r?.name ?? null };
  });
}

/** New targets apply to requests opened (or re-prioritised) from now on. */
export async function updateSlaPolicies(list: ({ priority: SupportPriority } & SlaTargets)[], staffId: string) {
  const seen = new Set<string>();
  for (const p of list) {
    if (seen.has(p.priority)) throw new AppError('VALIDATION_ERROR', `${p.priority} is listed twice`);
    seen.add(p.priority);
    if (p.resolutionMinutes < p.firstResponseMinutes) throw new AppError('VALIDATION_ERROR', `${p.priority}: the resolution target can't be shorter than the first-response target`);
  }
  const before = await slaPolicies();
  const merged = { ...before };
  for (const p of list) merged[p.priority] = { firstResponseMinutes: p.firstResponseMinutes, resolutionMinutes: p.resolutionMinutes };
  // Tighter priorities must not get looser targets than less urgent ones.
  const order: SupportPriority[] = ['URGENT', 'HIGH', 'NORMAL', 'LOW'];
  for (let i = 1; i < order.length; i++) {
    const a = merged[order[i - 1]];
    const b = merged[order[i]];
    if (a.firstResponseMinutes > b.firstResponseMinutes || a.resolutionMinutes > b.resolutionMinutes) throw new AppError('VALIDATION_ERROR', `${order[i - 1]} targets must be no longer than ${order[i]} targets`);
  }
  const now = new Date();
  await db().transaction(async (tx) => {
    for (const p of list) {
      await tx
        .insert(schema.supportSlaPolicies)
        .values({ priority: p.priority, firstResponseMinutes: p.firstResponseMinutes, resolutionMinutes: p.resolutionMinutes, updatedBy: staffId, updatedAt: now })
        .onConflictDoUpdate({ target: schema.supportSlaPolicies.priority, set: { firstResponseMinutes: p.firstResponseMinutes, resolutionMinutes: p.resolutionMinutes, updatedBy: staffId, updatedAt: now } });
    }
  });
  return { before, after: merged };
}

/** Due times for a request opened at `createdAt`. Staff-opened requests have no first-response target. */
export function dueTimes(createdAt: Date, t: SlaTargets, staffOpened = false) {
  return {
    firstResponseDueAt: staffOpened ? null : new Date(createdAt.getTime() + t.firstResponseMinutes * 60_000),
    resolutionDueAt: new Date(createdAt.getTime() + t.resolutionMinutes * 60_000),
  };
}

// ---------------------------------------------------------------- status changes

/**
 * Columns to set when a request moves to `to`. Every status change goes through here so the clocks stay
 * right. Returns {} for a no-op.
 */
export function statusChange(t: TicketRow, to: SupportStatus, now = new Date()): TicketSet {
  if (to === t.status) return {};
  const set: TicketSet = { status: to, updatedAt: now };
  if (t.status === 'OPEN') {
    // The clock stops. Resolving late is a breach.
    set.pausedSince = now;
    if ((to === 'RESOLVED' || to === 'CLOSED') && t.resolutionDueAt && now.getTime() > t.resolutionDueAt.getTime() + t.pausedSeconds * 1000) set.resolutionBreached = true;
  } else if (to === 'OPEN') {
    // The clock restarts; the stopped time doesn't count.
    const stopped = t.pausedSince ? Math.max(0, Math.round((now.getTime() - t.pausedSince.getTime()) / 1000)) : 0;
    set.pausedSeconds = t.pausedSeconds + stopped;
    set.pausedSince = null;
    if (t.status === 'RESOLVED') set.reopenCount = t.reopenCount + 1;
  } else if (t.status === 'PENDING_CUSTOMER' && (to === 'RESOLVED' || to === 'CLOSED')) {
    // The clock stopped when we replied; it was late if it had already run out then.
    const stoppedAt = t.pausedSince ?? now;
    if (t.resolutionDueAt && stoppedAt.getTime() > t.resolutionDueAt.getTime() + t.pausedSeconds * 1000) set.resolutionBreached = true;
  }
  if (to === 'RESOLVED') set.resolvedAt = now;
  else if (to === 'CLOSED') set.resolvedAt = t.resolvedAt ?? now;
  else set.resolvedAt = null;
  if (to === 'CLOSED') set.closedAt = now;
  return set;
}

/** The first public staff reply: was it on time? */
export function firstResponse(t: TicketRow, now = new Date()): TicketSet {
  if (t.firstResponseAt) return {};
  return { firstResponseAt: now, firstResponseBreached: t.firstResponseBreached || (!!t.firstResponseDueAt && now > t.firstResponseDueAt) };
}

/** Priority changed: due times follow the new targets, measured from when the request was opened. */
export async function priorityDueTimes(t: TicketRow, priority: SupportPriority): Promise<TicketSet> {
  const targets = (await slaPolicies())[priority];
  const d = dueTimes(t.createdAt, targets, !!t.openedBy);
  return { firstResponseDueAt: t.firstResponseAt ? t.firstResponseDueAt : d.firstResponseDueAt, resolutionDueAt: d.resolutionDueAt };
}

export function timersOf(t: TicketRow, targets: SlaTargets, now = Date.now()) {
  return slaTimers(
    {
      status: t.status as SupportStatus,
      createdAt: t.createdAt,
      firstResponseAt: t.firstResponseAt,
      firstResponseDueAt: t.firstResponseDueAt,
      resolutionDueAt: t.resolutionDueAt,
      pausedSeconds: t.pausedSeconds,
      pausedSince: t.pausedSince,
      resolvedAt: t.resolvedAt,
      firstResponseBreached: t.firstResponseBreached,
      resolutionBreached: t.resolutionBreached,
    },
    targets,
    now,
  );
}

// ---------------------------------------------------------------- escalation

/** Change the escalation level and record why. Manual changes also leave an internal note in the thread. */
export async function setEscalation(tx: Tx, t: TicketRow, to: EscalationLevel, reason: string, staff: { id: string; name: string } | null, now = new Date()) {
  if (to === t.escalationLevel) return false;
  await tx.insert(schema.supportEscalations).values({ ticketId: t.id, fromLevel: t.escalationLevel, toLevel: to, reason, staffId: staff?.id ?? null, createdAt: now });
  await tx
    .update(schema.supportTickets)
    .set({ escalationLevel: to, escalatedAt: to > 0 ? now : null, updatedAt: now })
    .where(eq(schema.supportTickets.id, t.id));
  if (staff)
    await tx.insert(schema.supportTicketMessages).values({
      ticketId: t.id,
      authorType: 'STAFF',
      staffId: staff.id,
      internal: true,
      body: `${staff.name}: ${to > t.escalationLevel ? 'escalated' : 'de-escalated'} to ${ESCALATION_LABELS[to]} — ${reason}`,
    });
  return true;
}

export async function escalationHistory(ticketId: string) {
  const rows = await db()
    .select({ e: schema.supportEscalations, name: schema.staffUsers.fullName })
    .from(schema.supportEscalations)
    .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.supportEscalations.staffId))
    .where(eq(schema.supportEscalations.ticketId, ticketId))
    .orderBy(asc(schema.supportEscalations.createdAt));
  return rows.map(({ e, name }) => ({ fromLevel: e.fromLevel as EscalationLevel, toLevel: e.toLevel as EscalationLevel, reason: e.reason, actorName: e.staffId ? (name ?? 'Staff') : 'SLA check', automatic: !e.staffId, at: e.createdAt.toISOString() }));
}

const fmtMinutes = (m: number) => (m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `${m / 60} h` : `${m} min`);

/**
 * The SLA sweep (every SUPPORT_SLA_INTERVAL_SECONDS):
 * 1. a missed first response → flagged, escalated to Team lead;
 * 2. a missed resolution (still OPEN) → flagged, escalated to Team lead;
 * 3. still OPEN after the resolution target plus half again → escalated to Operations manager;
 * 4. RESOLVED with no reply for SUPPORT_AUTO_CLOSE_DAYS → CLOSED, with a message to the customer.
 */
export async function runSlaSweep(now = new Date()) {
  const T = schema.supportTickets;
  const policies = await slaPolicies();
  const out = { firstResponseBreaches: 0, resolutionBreaches: 0, escalated: 0, autoClosed: 0 };

  const frLate = await db()
    .select()
    .from(T)
    .where(and(eq(T.status, 'OPEN'), isNull(T.firstResponseAt), eq(T.firstResponseBreached, false), lt(T.firstResponseDueAt, now)))
    .limit(500);
  for (const t of frLate) {
    await db().transaction(async (tx) => {
      await tx.update(T).set({ firstResponseBreached: true }).where(eq(T.id, t.id));
      out.firstResponseBreaches++;
      if (t.escalationLevel < 1 && (await setEscalation(tx, t, 1, `No first reply within ${fmtMinutes(policies[t.priority as SupportPriority].firstResponseMinutes)} (${t.priority})`, null, now))) out.escalated++;
    });
  }

  const effectiveDue = sql`${T.resolutionDueAt} + make_interval(secs => ${T.pausedSeconds})`;
  const resLate = await db()
    .select()
    .from(T)
    .where(and(eq(T.status, 'OPEN'), eq(T.resolutionBreached, false), sql`${effectiveDue} < ${now}`))
    .limit(500);
  for (const t of resLate) {
    const [fresh] = await db().select().from(T).where(eq(T.id, t.id));
    await db().transaction(async (tx) => {
      await tx.update(T).set({ resolutionBreached: true }).where(eq(T.id, t.id));
      out.resolutionBreaches++;
      if (fresh.escalationLevel < 1 && (await setEscalation(tx, fresh, 1, `Not resolved within ${fmtMinutes(policies[t.priority as SupportPriority].resolutionMinutes)} (${t.priority})`, null, now))) out.escalated++;
    });
  }

  const veryLate = await db().select().from(T).where(and(eq(T.status, 'OPEN'), eq(T.resolutionBreached, true), lt(T.escalationLevel, 2))).limit(500);
  for (const t of veryLate) {
    const target = policies[t.priority as SupportPriority].resolutionMinutes;
    const due = t.resolutionDueAt!.getTime() + t.pausedSeconds * 1000;
    if (now.getTime() <= due + target * 30_000) continue;
    await db().transaction(async (tx) => {
      if (await setEscalation(tx, t, 2, `Still open ${fmtMinutes(Math.round(target / 2))} after the resolution target (${t.priority})`, null, now)) out.escalated++;
    });
  }

  const days = env().SUPPORT_AUTO_CLOSE_DAYS;
  if (days > 0) {
    const cutoff = new Date(now.getTime() - days * 86400_000);
    const stale = await db().select().from(T).where(and(eq(T.status, 'RESOLVED'), lt(T.resolvedAt, cutoff))).limit(500);
    for (const t of stale) {
      await db().transaction(async (tx) => {
        const n = await tx
          .update(T)
          .set({ ...statusChange(t, 'CLOSED', now), autoClosed: true })
          .where(and(eq(T.id, t.id), eq(T.status, 'RESOLVED')))
          .returning({ id: T.id });
        if (!n.length) return;
        await tx.insert(schema.supportTicketMessages).values({ ticketId: t.id, authorType: 'SYSTEM', body: `Closed automatically: resolved ${days} day${days === 1 ? '' : 's'} ago with no further reply. If you still need help, please open a new request.`, createdAt: now });
        out.autoClosed++;
      });
    }
  }
  if (out.firstResponseBreaches || out.resolutionBreaches || out.autoClosed) logger.info(out, 'support SLA sweep');
  return out;
}

// ---------------------------------------------------------------- links shown on cancellations and refunds

export async function ticketChips(bookingIds: string[]): Promise<Map<string, SupportTicketChip[]>> {
  const ids = [...new Set(bookingIds)];
  const map = new Map<string, SupportTicketChip[]>();
  if (!ids.length) return map;
  const rows = await db()
    .select({ bookingId: schema.supportTickets.bookingId, reference: schema.supportTickets.reference, status: schema.supportTickets.status, level: schema.supportTickets.escalationLevel })
    .from(schema.supportTickets)
    .where(inArray(schema.supportTickets.bookingId, ids))
    .orderBy(asc(schema.supportTickets.createdAt));
  for (const r of rows) {
    const list = map.get(r.bookingId!) ?? [];
    list.push({ reference: r.reference, status: r.status as SupportStatus, escalationLevel: r.level as EscalationLevel });
    map.set(r.bookingId!, list);
  }
  return map;
}

// ---------------------------------------------------------------- reporting

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};
const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : null);

function metrics(rows: TicketRow[], escalatedIds: Set<string>, now: number): SlaReportMetrics {
  const withTarget = rows.filter((t) => t.firstResponseDueAt);
  const responded = withTarget.filter((t) => t.firstResponseAt);
  const frOverdue = withTarget.filter((t) => !t.firstResponseAt && t.status === 'OPEN' && t.firstResponseDueAt!.getTime() < now);
  const frMet = responded.filter((t) => !t.firstResponseBreached);
  const resolved = rows.filter((t) => t.status === 'RESOLVED' || t.status === 'CLOSED');
  const resOverdue = rows.filter((t) => t.status === 'OPEN' && t.resolutionDueAt && t.resolutionDueAt.getTime() + t.pausedSeconds * 1000 < now);
  const resMet = resolved.filter((t) => !t.resolutionBreached);
  return {
    created: rows.length,
    responded: responded.length,
    firstResponseMet: frMet.length,
    firstResponseRate: rate(frMet.length, responded.length + frOverdue.length),
    medianFirstResponseMinutes: median(responded.map((t) => (t.firstResponseAt!.getTime() - t.createdAt.getTime()) / 60_000)),
    resolved: resolved.length,
    resolutionMet: resMet.length,
    resolutionRate: rate(resMet.length, resolved.length + resOverdue.length),
    medianResolutionMinutes: median(resolved.map((t) => ((t.pausedSince ?? t.resolvedAt ?? new Date(now)).getTime() - t.createdAt.getTime() - t.pausedSeconds * 1000) / 60_000).map((m) => Math.max(0, m))),
    escalated: rows.filter((t) => escalatedIds.has(t.id)).length,
  };
}

/** SLA performance of requests opened in [from, to), plus the state of the open queue right now. */
export async function slaReport(from: Date, to: Date): Promise<SlaReport> {
  const T = schema.supportTickets;
  const now = Date.now();
  const rows = await db().select().from(T).where(and(gte(T.createdAt, from), lt(T.createdAt, to)));
  const ids = rows.map((r) => r.id);
  const esc = ids.length ? await db().selectDistinct({ id: schema.supportEscalations.ticketId }).from(schema.supportEscalations).where(and(inArray(schema.supportEscalations.ticketId, ids), sql`${schema.supportEscalations.toLevel} > ${schema.supportEscalations.fromLevel}`)) : [];
  const escalated = new Set(esc.map((e) => e.id));
  const staffIds = [...new Set(rows.map((r) => r.assignedTo).filter((x): x is string => !!x))];
  const staff = staffIds.length ? await db().select({ id: schema.staffUsers.id, name: schema.staffUsers.fullName }).from(schema.staffUsers).where(inArray(schema.staffUsers.id, staffIds)) : [];

  const open = await db().select().from(T).where(inArray(T.status, ['OPEN', 'PENDING_CUSTOMER']));
  const policies = await slaPolicies();
  const nowState = { open: open.length, firstResponseOverdue: 0, resolutionOverdue: 0, atRisk: 0, paused: 0, byLevel: { 0: 0, 1: 0, 2: 0 } as Record<EscalationLevel, number> };
  for (const t of open) {
    const s = timersOf(t, policies[t.priority as SupportPriority], now);
    if (s.firstResponse.state === 'BREACHED') nowState.firstResponseOverdue++;
    if (s.resolution.state === 'BREACHED') nowState.resolutionOverdue++;
    if (s.firstResponse.state === 'AT_RISK' || s.resolution.state === 'AT_RISK') nowState.atRisk++;
    if (s.resolution.state === 'PAUSED') nowState.paused++;
    nowState.byLevel[t.escalationLevel as EscalationLevel]++;
  }

  const agents = new Map<string | null, TicketRow[]>();
  for (const r of rows) agents.set(r.assignedTo, [...(agents.get(r.assignedTo) ?? []), r]);

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    policies: await slaPolicyViews(),
    totals: { ...metrics(rows, escalated, now), autoClosed: rows.filter((r) => r.autoClosed).length, reopened: rows.filter((r) => r.reopenCount > 0).length },
    byPriority: [...SUPPORT_PRIORITIES].reverse().map((priority) => ({ priority, ...metrics(rows.filter((r) => r.priority === priority), escalated, now) })),
    byCategory: SUPPORT_CATEGORIES.map((category: SupportCategory) => ({ category, ...metrics(rows.filter((r) => r.category === category), escalated, now) })).filter((c) => c.created > 0),
    byAgent: [...agents.entries()]
      .map(([id, list]) => ({ staffId: id, name: id ? (staff.find((s) => s.id === id)?.name ?? 'Staff') : 'Unassigned', ...metrics(list, escalated, now) }))
      .sort((a, b) => b.created - a.created),
    now: nowState,
    autoCloseDays: env().SUPPORT_AUTO_CLOSE_DAYS,
  };
}
