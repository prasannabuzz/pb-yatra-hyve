/**
 * Customer password reset with a 6-digit emailed code.
 * - Never reveals whether an email has an account.
 * - Stores only a bcrypt hash of the code; codes expire after 15 minutes and allow 5 wrong tries.
 * - Requesting a new code invalidates older ones; a code is consumed when the password changes.
 */
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { maskValue } from '../../core/mask';
import { customerEmailIs, hashPassword } from './auth';
import { notify } from '../notifications/notification.service';

export const RESET_CODE_TTL_MIN = 15;
const MAX_ATTEMPTS = 5;
const RESEND_AFTER_MS = 30_000;

export async function requestPasswordReset(ctx: AppContext, email: string): Promise<void> {
  const [u] = await db().select().from(schema.users).where(customerEmailIs(email));
  if (!u || !u.isActive) return;
  const [last] = await db()
    .select()
    .from(schema.passwordResets)
    .where(and(eq(schema.passwordResets.userId, u.id), isNull(schema.passwordResets.usedAt)))
    .orderBy(desc(schema.passwordResets.createdAt))
    .limit(1);
  if (last && Date.now() - last.createdAt.getTime() < RESEND_AFTER_MS) return; // throttle resends silently

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MIN * 60_000);
  await db().transaction(async (tx) => {
    await tx
      .update(schema.passwordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(schema.passwordResets.userId, u.id), isNull(schema.passwordResets.usedAt)));
    const [pr] = await tx.insert(schema.passwordResets).values({ userId: u.id, codeHash: await bcrypt.hash(code, 10), expiresAt }).returning({ id: schema.passwordResets.id });
    // Sensitive: the outbox payload is wiped once delivered or expired, and never shown in Operations.
    await notify(tx, {
      event: 'PASSWORD_RESET_CODE',
      to: { email: u.email, phone: u.phone },
      vars: { code, minutes: RESET_CODE_TTL_MIN },
      dedupeKey: `password-reset:${pr.id}`,
      userId: u.id,
      expiresAt,
    });
  });
  if (!ctx.mailer.isConfigured() && ctx.env.NODE_ENV === 'production') logger.error({ email: maskValue(email) }, 'SMTP not configured: password reset code cannot be delivered');
}

/** Checks the code; counts wrong attempts. Returns the reset row when valid. */
async function checkCode(email: string, code: string) {
  const invalid = new AppError('VALIDATION_ERROR', 'That code is incorrect or has expired. Request a new one.');
  const [u] = await db().select().from(schema.users).where(customerEmailIs(email));
  if (!u || !u.isActive) throw invalid;
  const [pr] = await db()
    .select()
    .from(schema.passwordResets)
    .where(and(eq(schema.passwordResets.userId, u.id), isNull(schema.passwordResets.usedAt), gt(schema.passwordResets.expiresAt, new Date())))
    .orderBy(desc(schema.passwordResets.createdAt))
    .limit(1);
  if (!pr || pr.attempts >= MAX_ATTEMPTS) throw invalid;
  if (!(await bcrypt.compare(code, pr.codeHash))) {
    const attempts = pr.attempts + 1;
    await db()
      .update(schema.passwordResets)
      .set({ attempts, ...(attempts >= MAX_ATTEMPTS ? { usedAt: new Date() } : {}) })
      .where(eq(schema.passwordResets.id, pr.id));
    throw invalid;
  }
  return { user: u, reset: pr };
}

export async function verifyResetCode(email: string, code: string): Promise<void> {
  await checkCode(email, code);
}

export async function resetPassword(email: string, code: string, password: string): Promise<{ id: string; email: string }> {
  const { user, reset } = await checkCode(email, code);
  const hash = await hashPassword(password);
  await db().transaction(async (tx) => {
    const used = await tx
      .update(schema.passwordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(schema.passwordResets.id, reset.id), isNull(schema.passwordResets.usedAt)))
      .returning({ id: schema.passwordResets.id });
    if (!used.length) throw new AppError('VALIDATION_ERROR', 'That code has already been used. Request a new one.');
    // A reset ends every existing session (someone else may have been signed in).
    await tx.update(schema.users).set({ passwordHash: hash, tokenVersion: sql`${schema.users.tokenVersion} + 1`, updatedAt: new Date() }).where(eq(schema.users.id, user.id));
  });
  return { id: user.id, email: user.email };
}
