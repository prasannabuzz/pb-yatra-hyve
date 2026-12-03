import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { AppContext } from '../../context';
import { db, schema, type Db, type Tx } from '../../db/client';
import { logger } from '../../core/logger';
import { AppError } from '../../core/errors';

/**
 * Durable job queue (milestone 1.6).
 *
 * - `enqueueJob(tx, …)` inserts a row, normally inside the business transaction that needs the work done.
 * - `runDueJobs(ctx)` claims due rows with `FOR UPDATE SKIP LOCKED`, so several API instances can share the
 *   queue without running a job twice. A claim holds a lease (`locked_until`); if the process dies, the job
 *   becomes due again when the lease runs out.
 * - Failures retry with exponential backoff, then the job is DEAD and shows in Operations → Jobs.
 * Handlers must be idempotent: a job can run again after a crash between the work and the success write.
 */

export const INSTANCE_ID = `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`;
const LEASE_MS = 5 * 60_000;

export type JobHandler<P = unknown> = (payload: P, ctx: AppContext, job: { id: string; attempts: number; maxAttempts: number }) => Promise<unknown>;

interface HandlerDef {
  fn: JobHandler<never>;
  /** Called once the job is DEAD (all attempts used). */
  onDead?: (payload: never, error: string) => Promise<void>;
  label?: (payload: never) => string;
}
const handlers = new Map<string, HandlerDef>();

export function registerJobHandler<P>(kind: string, fn: JobHandler<P>, opts: { onDead?: (payload: P, error: string) => Promise<void>; label?: (payload: P) => string } = {}) {
  handlers.set(kind, { fn: fn as JobHandler<never>, onDead: opts.onDead as HandlerDef['onDead'], label: opts.label as HandlerDef['label'] });
}
export const jobLabel = (kind: string, payload: unknown) => handlers.get(kind)?.label?.(payload as never) ?? null;

/** Retry delay after the n-th failed attempt: 30 s, 1 min, 2 min, 4 min … capped at 1 h. */
export const backoffMs = (attempt: number) => Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 3_600_000);

export async function enqueueJob(
  tx: Tx | Db,
  kind: string,
  payload: Record<string, unknown> = {},
  opts: { runAt?: Date; maxAttempts?: number; dedupeKey?: string } = {},
) {
  const [row] = await tx
    .insert(schema.jobs)
    .values({ kind, payload, runAt: opts.runAt ?? new Date(), maxAttempts: opts.maxAttempts ?? 5, dedupeKey: opts.dedupeKey ?? null })
    .onConflictDoNothing({ target: schema.jobs.dedupeKey })
    .returning({ id: schema.jobs.id });
  kickJobs();
  return row?.id ?? null;
}

// ---------------------------------------------------------------- worker

let attached: AppContext | null = null;
let running = false;
let again = false;
let kickTimer: NodeJS.Timeout | null = null;

/** Lets enqueueJob start delivery straight away in this process (the poller is the safety net). */
export function attachJobRunner(ctx: AppContext | null) {
  attached = ctx;
  if (!ctx && kickTimer) {
    clearTimeout(kickTimer);
    kickTimer = null;
  }
}

/** Run due jobs with whatever runner is attached *now*; a timer set before a detach does nothing. */
function runAttached() {
  const ctx = attached;
  if (ctx) runDueJobs(ctx).catch((e) => logger.error({ err: e }, 'Job run failed'));
}

/** Run due jobs soon, without waiting for the next poll. Debounced; never throws. */
export function kickJobs() {
  if (!attached || kickTimer) return;
  kickTimer = setTimeout(() => {
    kickTimer = null;
    runAttached();
    // Another process' transaction may not have committed yet when we looked; look once more shortly.
    setTimeout(runAttached, 1000).unref();
  }, 25);
  kickTimer.unref();
}

async function claim(limit: number) {
  const now = new Date();
  return db().transaction(async (tx) => {
    const due = await tx
      .select({ id: schema.jobs.id })
      .from(schema.jobs)
      .where(
        or(
          and(eq(schema.jobs.status, 'QUEUED'), lte(schema.jobs.runAt, now)),
          // A worker died holding the lease.
          and(eq(schema.jobs.status, 'RUNNING'), lt(schema.jobs.lockedUntil, now)),
        ),
      )
      .orderBy(asc(schema.jobs.runAt))
      .limit(limit)
      .for('update', { skipLocked: true });
    if (!due.length) return [];
    return tx
      .update(schema.jobs)
      .set({ status: 'RUNNING', attempts: sql`${schema.jobs.attempts} + 1`, lockedBy: INSTANCE_ID, lockedUntil: new Date(now.getTime() + LEASE_MS) })
      .where(inArray(schema.jobs.id, due.map((d) => d.id)))
      .returning();
  });
}

async function runOne(ctx: AppContext, job: typeof schema.jobs.$inferSelect) {
  const h = handlers.get(job.kind);
  const mine = and(eq(schema.jobs.id, job.id), eq(schema.jobs.status, 'RUNNING'), eq(schema.jobs.lockedBy, INSTANCE_ID));
  try {
    if (!h) throw new Error(`No handler registered for job kind "${job.kind}"`);
    await h.fn(job.payload as never, ctx, { id: job.id, attempts: job.attempts, maxAttempts: job.maxAttempts });
    await db().update(schema.jobs).set({ status: 'SUCCEEDED', finishedAt: new Date(), lockedBy: null, lockedUntil: null, lastError: null }).where(mine);
    return 'ok' as const;
  } catch (e) {
    const msg = ((e as Error).message ?? String(e)).slice(0, 2000);
    const dead = job.attempts >= job.maxAttempts;
    await db()
      .update(schema.jobs)
      .set(dead ? { status: 'DEAD', finishedAt: new Date(), lastError: msg, lockedBy: null, lockedUntil: null } : { status: 'QUEUED', runAt: new Date(Date.now() + backoffMs(job.attempts)), lastError: msg, lockedBy: null, lockedUntil: null })
      .where(mine);
    if (dead) {
      logger.error({ jobId: job.id, kind: job.kind, err: msg }, 'Job failed permanently');
      await h?.onDead?.(job.payload as never, msg).catch((err) => logger.error({ err, jobId: job.id }, 'Job onDead hook failed'));
    } else {
      logger.warn({ jobId: job.id, kind: job.kind, attempt: job.attempts, err: msg }, 'Job failed; will retry');
    }
    return dead ? ('dead' as const) : ('retry' as const);
  }
}

/** Claim and run every due job (in batches). Returns counts. Concurrent calls in one process coalesce. */
export async function runDueJobs(ctx: AppContext, opts: { batch?: number; maxBatches?: number } = {}) {
  const out = { ran: 0, failed: 0, dead: 0 };
  if (running) {
    again = true;
    return out;
  }
  running = true;
  try {
    let batches = 0;
    do {
      again = false;
      const claimed = await claim(opts.batch ?? 20);
      for (const job of claimed) {
        const r = await runOne(ctx, job);
        out.ran++;
        if (r === 'retry') out.failed++;
        if (r === 'dead') out.dead++;
      }
      if (claimed.length === (opts.batch ?? 20)) again = true;
    } while (again && ++batches < (opts.maxBatches ?? 10));
    return out;
  } finally {
    running = false;
  }
}

// ---------------------------------------------------------------- operations

export async function retryJob(id: string) {
  const [j] = await db()
    .update(schema.jobs)
    .set({ status: 'QUEUED', runAt: new Date(), attempts: 0, finishedAt: null })
    .where(and(eq(schema.jobs.id, id), inArray(schema.jobs.status, ['DEAD', 'CANCELLED'])))
    .returning();
  if (!j) throw new AppError('CONFLICT', 'Only a failed or cancelled job can be retried');
  kickJobs();
  return j;
}

export async function cancelJob(id: string) {
  const [j] = await db()
    .update(schema.jobs)
    .set({ status: 'CANCELLED', finishedAt: new Date() })
    .where(and(eq(schema.jobs.id, id), eq(schema.jobs.status, 'QUEUED')))
    .returning();
  if (!j) throw new AppError('CONFLICT', 'Only a queued job can be cancelled');
  return j;
}

/** Delete finished jobs older than `days`. DEAD jobs are kept until someone deals with them. */
export async function pruneJobs(days = 14) {
  const rows = await db()
    .delete(schema.jobs)
    .where(and(inArray(schema.jobs.status, ['SUCCEEDED', 'CANCELLED']), lt(schema.jobs.finishedAt, new Date(Date.now() - days * 86400_000))))
    .returning({ id: schema.jobs.id });
  return rows.length;
}

/** Queue view for Operations → Jobs. Newest first; RUNNING rows show who holds the lease. */
export async function listJobs(f: { status?: string; kind?: string; page: number; pageSize: number }) {
  const where = and(f.status ? eq(schema.jobs.status, f.status) : undefined, f.kind ? eq(schema.jobs.kind, f.kind) : undefined);
  const [rows, [{ n }], counts] = await Promise.all([
    db().select().from(schema.jobs).where(where).orderBy(sql`${schema.jobs.createdAt} desc`).limit(f.pageSize).offset((f.page - 1) * f.pageSize),
    db().select({ n: sql<number>`count(*)::int` }).from(schema.jobs).where(where),
    db().select({ status: schema.jobs.status, n: sql<number>`count(*)::int` }).from(schema.jobs).groupBy(schema.jobs.status),
  ]);
  return {
    total: n,
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>,
    items: rows.map((j) => ({
      id: j.id,
      kind: j.kind,
      status: j.status as 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'DEAD' | 'CANCELLED',
      attempts: j.attempts,
      maxAttempts: j.maxAttempts,
      runAt: j.runAt.toISOString(),
      lastError: j.lastError,
      createdAt: j.createdAt.toISOString(),
      finishedAt: j.finishedAt?.toISOString() ?? null,
      label: jobLabel(j.kind, j.payload),
    })),
  };
}
