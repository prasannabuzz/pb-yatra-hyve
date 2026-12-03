import { and, eq, lte } from 'drizzle-orm';
import type { ScheduleView } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Db } from '../../db/client';
import { logger } from '../../core/logger';
import { AppError } from '../../core/errors';

/**
 * Recurring tasks (milestone 1.6). Each task's state lives in `job_schedules`. Every instance ticks, but a
 * due task runs on exactly one of them: the instance that moves `next_run_at` forward (compare-and-set)
 * owns that run. Operations can see the last result, run a task now, or pause it.
 */
export interface ScheduleDef {
  name: string;
  label: string;
  description: string;
  intervalSeconds: (ctx: AppContext) => number;
  run: (ctx: AppContext) => Promise<unknown>;
}

const defs = new Map<string, ScheduleDef>();
export function registerSchedule(def: ScheduleDef) {
  defs.set(def.name, def);
}
export const scheduleDefs = () => [...defs.values()];

/** Create a row for every registered task that doesn't have one. Never changes existing rows. */
export async function syncSchedules(d: Db = db()) {
  for (const def of defs.values()) await d.insert(schema.jobSchedules).values({ name: def.name }).onConflictDoNothing();
}

const inFlight = new Set<string>();

async function execute(ctx: AppContext, def: ScheduleDef) {
  inFlight.add(def.name);
  const started = Date.now();
  try {
    const result = await def.run(ctx);
    await db()
      .update(schema.jobSchedules)
      .set({ lastRunAt: new Date(started), lastStatus: 'OK', lastDurationMs: Date.now() - started, lastError: null, lastResult: (result ?? null) as never })
      .where(eq(schema.jobSchedules.name, def.name));
    return { ok: true as const, result };
  } catch (e) {
    const msg = ((e as Error).message ?? String(e)).slice(0, 2000);
    logger.error({ err: e, task: def.name }, 'Scheduled task failed');
    await db()
      .update(schema.jobSchedules)
      .set({ lastRunAt: new Date(started), lastStatus: 'FAILED', lastDurationMs: Date.now() - started, lastError: msg })
      .where(eq(schema.jobSchedules.name, def.name));
    return { ok: false as const, error: msg };
  } finally {
    inFlight.delete(def.name);
  }
}

/** Run every due task this instance manages to claim. */
export async function tickScheduler(ctx: AppContext) {
  const now = new Date();
  const due = await db()
    .select()
    .from(schema.jobSchedules)
    .where(and(eq(schema.jobSchedules.enabled, true), lte(schema.jobSchedules.nextRunAt, now)));
  for (const row of due) {
    const def = defs.get(row.name);
    if (!def || inFlight.has(def.name)) continue;
    const [claimed] = await db()
      .update(schema.jobSchedules)
      .set({ nextRunAt: new Date(now.getTime() + def.intervalSeconds(ctx) * 1000) })
      .where(and(eq(schema.jobSchedules.name, row.name), eq(schema.jobSchedules.enabled, true), lte(schema.jobSchedules.nextRunAt, now)))
      .returning({ name: schema.jobSchedules.name });
    if (!claimed) continue; // another instance took it
    await execute(ctx, def);
  }
}

export async function runScheduleNow(ctx: AppContext, name: string) {
  const def = defs.get(name);
  if (!def) throw new AppError('NOT_FOUND', 'Unknown task');
  if (inFlight.has(name)) throw new AppError('CONFLICT', 'This task is already running');
  await db()
    .update(schema.jobSchedules)
    .set({ nextRunAt: new Date(Date.now() + def.intervalSeconds(ctx) * 1000) })
    .where(eq(schema.jobSchedules.name, name));
  return execute(ctx, def);
}

export async function setScheduleEnabled(name: string, enabled: boolean, staffId: string) {
  if (!defs.has(name)) throw new AppError('NOT_FOUND', 'Unknown task');
  await db()
    .update(schema.jobSchedules)
    .set({ enabled, updatedBy: staffId, updatedAt: new Date(), ...(enabled ? { nextRunAt: new Date() } : {}) })
    .where(eq(schema.jobSchedules.name, name));
}

export async function scheduleViews(ctx: AppContext): Promise<ScheduleView[]> {
  const rows = new Map((await db().select().from(schema.jobSchedules)).map((r) => [r.name, r]));
  return scheduleDefs().map((d) => {
    const r = rows.get(d.name);
    return {
      name: d.name,
      label: d.label,
      description: d.description,
      intervalSeconds: d.intervalSeconds(ctx),
      enabled: r?.enabled ?? true,
      nextRunAt: r?.nextRunAt.toISOString() ?? null,
      lastRunAt: r?.lastRunAt?.toISOString() ?? null,
      lastStatus: (r?.lastStatus as ScheduleView['lastStatus']) ?? null,
      lastDurationMs: r?.lastDurationMs ?? null,
      lastError: r?.lastError ?? null,
      lastResult: r?.lastResult ?? null,
    };
  });
}
