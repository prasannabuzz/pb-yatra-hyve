/**
 * YatraHyve Business password reset (5.1), the same rules as the customer one (modules/auth/password-reset.ts):
 * - never reveals whether an email has an account;
 * - stores only a bcrypt hash of a 6-digit code; codes expire after 15 minutes and allow 5 wrong tries;
 * - a new code invalidates older ones; resetting ends every session and lifts a sign-in lock.
 */
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { maskValue } from '../../core/mask';
import { hashPassword } from '../auth/auth';
import { notify } from '../notifications/notification.service';

export const AGENCY_RESET_CODE_TTL_MIN = 15;
const MAX_ATTEMPTS = 5;
const RESEND_AFTER_MS = 30_000;
const T = schema.agencyPasswordResets;

async function activeUser(email: string) {
  const [u] = await db().select().from(schema.agencyUsers).where(eq(schema.agencyUsers.email, email));
  return u && u.isActive && !u.deletedAt ? u : null;
}

export async function requestAgencyPasswordReset(ctx: AppContext, email: string): Promise<void> {
  const u = await activeUser(email);
  if (!u) return;
  const [last] = await db().select().from(T).where(and(eq(T.agencyUserId, u.id), isNull(T.usedAt))).orderBy(desc(T.createdAt)).limit(1);
  if (last && Date.now() - last.createdAt.getTime() < RESEND_AFTER_MS) return; // throttle resends silently

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(Date.now() + AGENCY_RESET_CODE_TTL_MIN * 60_000);
  await db().transaction(async (tx) => {
    await tx.update(T).set({ usedAt: new Date() }).where(and(eq(T.agencyUserId, u.id), isNull(T.usedAt)));
    const [pr] = await tx.insert(T).values({ agencyUserId: u.id, codeHash: await bcrypt.hash(code, 10), expiresAt }).returning({ id: T.id });
    // Sensitive: the outbox payload is wiped once delivered or expired, and never shown in Operations.
    await notify(tx, {
      event: 'AGENCY_PASSWORD_RESET_CODE',
      to: { email: u.email, phone: u.phone },
      vars: { code, minutes: AGENCY_RESET_CODE_TTL_MIN },
      dedupeKey: `agency-password-reset:${pr.id}`,
      agencyId: u.agencyId,
      expiresAt,
    });
  });
  if (!ctx.mailer.isConfigured() && ctx.env.NODE_ENV === 'production') logger.error({ email: maskValue(email) }, 'SMTP not configured: agency password reset code cannot be delivered');
}

async function checkCode(email: string, code: string) {
  const invalid = new AppError('VALIDATION_ERROR', 'That code is incorrect or has expired. Request a new one.');
  const u = await activeUser(email);
  if (!u) throw invalid;
  const [pr] = await db()
    .select()
    .from(T)
    .where(and(eq(T.agencyUserId, u.id), isNull(T.usedAt), gt(T.expiresAt, new Date())))
    .orderBy(desc(T.createdAt))
    .limit(1);
  if (!pr || pr.attempts >= MAX_ATTEMPTS) throw invalid;
  if (!(await bcrypt.compare(code, pr.codeHash))) {
    const attempts = pr.attempts + 1;
    await db()
      .update(T)
      .set({ attempts, ...(attempts >= MAX_ATTEMPTS ? { usedAt: new Date() } : {}) })
      .where(eq(T.id, pr.id));
    throw invalid;
  }
  return { user: u, reset: pr };
}

export async function verifyAgencyResetCode(email: string, code: string): Promise<void> {
  await checkCode(email, code);
}

export async function resetAgencyPassword(email: string, code: string, password: string) {
  const { user, reset } = await checkCode(email, code);
  const hash = await hashPassword(password);
  await db().transaction(async (tx) => {
    const used = await tx.update(T).set({ usedAt: new Date() }).where(and(eq(T.id, reset.id), isNull(T.usedAt))).returning({ id: T.id });
    if (!used.length) throw new AppError('VALIDATION_ERROR', 'That code has already been used. Request a new one.');
    await tx
      .update(schema.agencyUsers)
      .set({ passwordHash: hash, tokenVersion: sql`${schema.agencyUsers.tokenVersion} + 1`, failedLogins: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(schema.agencyUsers.id, user.id));
  });
  return { id: user.id, agencyId: user.agencyId };
}
