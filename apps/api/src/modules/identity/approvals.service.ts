import type { Request } from 'express';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { APPROVAL_ACTIONS, type ApprovalAction, type ApprovalStatus } from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { audit } from '../../core/http';
import { logger } from '../../core/logger';

/**
 * Maker-checker for sensitive actions.
 *
 * A route calls `requestOrExecute`. If the action's policy is on (and the amount reaches the
 * threshold) nothing happens yet: an approval request is stored with the validated payload.
 * Another staff member who holds the action's permission AND `approval.decide` approves it, and
 * only then does the registered handler run. The requester can never approve their own request.
 */

const DEFAULT_TTL_HOURS = 72;

export interface ApprovalContext {
  req: Request;
  /** Who asked (maker). */
  requestedBy: string;
  /** Who approved (checker); equals requestedBy when no approval was needed. */
  approvedBy: string;
}
type Handler = (payload: any, ctx: ApprovalContext) => Promise<unknown>;
const handlers = new Map<ApprovalAction, Handler>();

/** Register the code that performs an action once approved. Same handler runs for direct execution. */
export function registerApprovalHandler<P>(action: ApprovalAction, fn: (payload: P, ctx: ApprovalContext) => Promise<unknown>) {
  handlers.set(action, fn as Handler);
}

export async function policyFor(action: ApprovalAction) {
  const [p] = await db().select().from(schema.approvalPolicies).where(eq(schema.approvalPolicies.action, action));
  return p ?? { action, enabled: APPROVAL_ACTIONS[action].defaultEnabled, minAmount: null };
}

export type RequestOutcome =
  | { status: 'EXECUTED'; result: unknown }
  | { status: 'PENDING_APPROVAL'; approval: typeof schema.approvalRequests.$inferSelect };

export async function requestOrExecute<P extends object>(
  req: Request,
  action: ApprovalAction,
  input: { payload: P; amount?: number | null; entity?: { type: string; id: string }; summary: string; note?: string | null },
): Promise<RequestOutcome> {
  const handler = handlers.get(action);
  if (!handler) throw new Error(`No approval handler registered for ${action}`);
  const staffId = req.staff!.id;
  const policy = await policyFor(action);
  const needs = policy.enabled && (policy.minAmount == null || (input.amount ?? 0) >= policy.minAmount);
  if (!needs) {
    const result = await handler(input.payload, { req, requestedBy: staffId, approvedBy: staffId });
    return { status: 'EXECUTED', result };
  }
  await expireStale();
  try {
    const [approval] = await db()
      .insert(schema.approvalRequests)
      .values({
        action,
        status: 'PENDING',
        payload: input.payload,
        amount: input.amount ?? null,
        entityType: input.entity?.type ?? null,
        entityId: input.entity?.id ?? null,
        summary: input.summary.slice(0, 300),
        requestedBy: staffId,
        requestNote: input.note ?? null,
        expiresAt: new Date(Date.now() + DEFAULT_TTL_HOURS * 3600_000),
      })
      .returning();
    await audit(req, 'approval.request', { type: 'approval', id: approval.id }, { action, entity: input.entity, amount: input.amount ?? null });
    return { status: 'PENDING_APPROVAL', approval };
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new AppError('CONFLICT', 'This is already waiting for approval');
    }
    throw e;
  }
}

/** Approve (runs the action) or reject a pending request. */
export async function decide(req: Request, id: string, approve: boolean, note: string | null) {
  const actor = req.staff!;
  await expireStale();
  const [r] = await db().select().from(schema.approvalRequests).where(eq(schema.approvalRequests.id, id));
  if (!r) throw new AppError('NOT_FOUND', 'Approval request not found');
  if (r.status !== 'PENDING') throw new AppError('CONFLICT', `This request is already ${r.status.toLowerCase()}`);
  if (r.requestedBy === actor.id) throw new AppError('FORBIDDEN', 'You cannot approve or reject your own request');
  const def = APPROVAL_ACTIONS[r.action as ApprovalAction];
  if (!def) throw new AppError('CONFLICT', 'Unknown action');
  if (!actor.permissions.has('approval.decide') || !actor.permissions.has(def.permission)) {
    throw new AppError('FORBIDDEN', `Approving this needs both "approval.decide" and "${def.permission}"`);
  }
  if (!approve && !note) throw new AppError('VALIDATION_ERROR', 'Give a reason for rejecting');

  // Claim the request: exactly one decider wins.
  const [claimed] = await db()
    .update(schema.approvalRequests)
    .set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: actor.id, decidedAt: new Date(), decisionNote: note })
    .where(and(eq(schema.approvalRequests.id, id), eq(schema.approvalRequests.status, 'PENDING')))
    .returning();
  if (!claimed) throw new AppError('CONFLICT', 'Someone else decided this request first');
  await audit(req, approve ? 'approval.approve' : 'approval.reject', { type: 'approval', id }, { action: r.action, entityId: r.entityId });
  if (!approve) return claimed;

  try {
    const result = await handlers.get(r.action as ApprovalAction)!(r.payload, { req, requestedBy: r.requestedBy, approvedBy: actor.id });
    const [done] = await db().update(schema.approvalRequests).set({ result: (result ?? null) as never }).where(eq(schema.approvalRequests.id, id)).returning();
    return done;
  } catch (e) {
    const message = e instanceof AppError ? e.message : 'The action failed after approval';
    logger.error({ err: e, approvalId: id }, 'Approved action failed');
    const [failed] = await db().update(schema.approvalRequests).set({ status: 'FAILED', result: { error: message } }).where(eq(schema.approvalRequests.id, id)).returning();
    return failed;
  }
}

function isUniqueViolation(e: unknown): boolean {
  for (let x: any = e, i = 0; x && i < 4; x = x.cause, i++) {
    if (x.code === '23505' || /duplicate key|unique constraint/i.test(String(x.message ?? ''))) return true;
  }
  return false;
}

export async function cancelRequest(req: Request, id: string) {
  const [r] = await db()
    .update(schema.approvalRequests)
    .set({ status: 'CANCELLED', decidedBy: req.staff!.id, decidedAt: new Date() })
    .where(and(eq(schema.approvalRequests.id, id), eq(schema.approvalRequests.status, 'PENDING'), eq(schema.approvalRequests.requestedBy, req.staff!.id)))
    .returning();
  if (!r) throw new AppError('CONFLICT', 'Only your own pending requests can be withdrawn');
  await audit(req, 'approval.cancel', { type: 'approval', id });
  return r;
}

export async function expireStale() {
  await db()
    .update(schema.approvalRequests)
    .set({ status: 'EXPIRED' })
    .where(and(eq(schema.approvalRequests.status, 'PENDING'), lt(schema.approvalRequests.expiresAt, new Date())));
}

export async function listApprovals(status: ApprovalStatus | 'ALL', limit = 100) {
  await expireStale();
  const requester = sql<string>`(select full_name from staff_users where id = ${schema.approvalRequests.requestedBy})`;
  const decider = sql<string | null>`(select full_name from staff_users where id = ${schema.approvalRequests.decidedBy})`;
  return db()
    .select({ approval: schema.approvalRequests, requestedByName: requester, decidedByName: decider })
    .from(schema.approvalRequests)
    .where(status === 'ALL' ? undefined : eq(schema.approvalRequests.status, status))
    .orderBy(desc(schema.approvalRequests.createdAt))
    .limit(limit);
}
