/**
 * Customer accounts (milestone 2.1): email and phone verification, profile, password change, saved travellers,
 * and payment and refund history.
 *
 * Verification never blocks booking: guests can book without an account, so an unverified account can too.
 * It proves the customer controls the address, which support relies on before discussing a booking.
 */
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, asc, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import {
  MAX_SAVED_TRAVELLERS,
  paymentMethodName,
  type CustomerPaymentRow,
  type CustomerProfile,
  type CustomerRefundRow,
  type SavedTraveller,
  type SavedTravellerInput,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Db, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import { hashPassword, verifyPassword } from '../auth/auth';
import { notify } from '../notifications/notification.service';

type UserRow = typeof schema.users.$inferSelect;
type Purpose = 'EMAIL' | 'PHONE';

export const CODE_TTL_MIN: Record<Purpose, number> = { EMAIL: 30, PHONE: 10 };
const MAX_ATTEMPTS = 5;
const RESEND_AFTER_MS = 60_000;

export function toProfile(u: UserRow): CustomerProfile {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    phone: u.phone,
    emailVerified: !!u.emailVerifiedAt,
    phoneVerified: !!(u.phone && u.phoneVerifiedAt),
    createdAt: u.createdAt.toISOString(),
  };
}

export async function loadUser(userId: string, d: Db | Tx = db()) {
  const [u] = await d.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!u || !u.isActive) throw new AppError('UNAUTHORIZED', 'Please sign in');
  return u;
}

// ---------------------------------------------------------------- verification codes

/** Can this server deliver a code by this route? */
export function canSend(ctx: AppContext, purpose: Purpose) {
  return purpose === 'EMAIL' ? true : !!ctx.sms?.isConfigured();
}

/**
 * Sends a fresh code to the customer's current email or phone, cancelling older unused ones. Call inside the
 * caller's transaction when it is part of a larger change (registration), so the code and the change commit
 * together.
 */
export async function sendVerificationCode(ctx: AppContext, u: UserRow, purpose: Purpose, tx?: Tx) {
  const target = purpose === 'EMAIL' ? u.email : u.phone;
  if (!target) throw new AppError('VALIDATION_ERROR', 'Add a mobile number to your profile first');
  if (purpose === 'EMAIL' ? u.emailVerifiedAt : u.phoneVerifiedAt) throw new AppError('CONFLICT', purpose === 'EMAIL' ? 'Your email is already verified' : 'Your mobile number is already verified');
  if (!canSend(ctx, purpose)) throw new AppError('PROVIDER_NOT_CONFIGURED', 'We can’t send text messages yet, so mobile numbers can’t be verified for now');

  const run = async (t: Tx) => {
    const [last] = await t
      .select({ createdAt: schema.verificationCodes.createdAt })
      .from(schema.verificationCodes)
      .where(and(eq(schema.verificationCodes.userId, u.id), eq(schema.verificationCodes.purpose, purpose), isNull(schema.verificationCodes.usedAt)))
      .orderBy(desc(schema.verificationCodes.createdAt))
      .limit(1);
    if (last && Date.now() - last.createdAt.getTime() < RESEND_AFTER_MS) {
      throw new AppError('RATE_LIMITED', 'We just sent you a code. Wait a minute before asking for another.');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const minutes = CODE_TTL_MIN[purpose];
    const expiresAt = new Date(Date.now() + minutes * 60_000);
    await t
      .update(schema.verificationCodes)
      .set({ usedAt: new Date() })
      .where(and(eq(schema.verificationCodes.userId, u.id), eq(schema.verificationCodes.purpose, purpose), isNull(schema.verificationCodes.usedAt)));
    const [row] = await t.insert(schema.verificationCodes).values({ userId: u.id, purpose, target, codeHash: await bcrypt.hash(code, 10), expiresAt }).returning({ id: schema.verificationCodes.id });
    await notify(t, {
      event: purpose === 'EMAIL' ? 'EMAIL_VERIFICATION_CODE' : 'PHONE_VERIFICATION_CODE',
      to: purpose === 'EMAIL' ? { email: target } : { phone: target },
      vars: purpose === 'EMAIL' ? { name: u.fullName, code, minutes } : { code, minutes },
      dedupeKey: `verify:${row.id}`,
      userId: u.id,
      expiresAt,
    });
    return { expiresInMinutes: minutes };
  };
  return tx ? run(tx) : db().transaction(run);
}

export async function confirmVerificationCode(userId: string, purpose: Purpose, code: string) {
  const u = await loadUser(userId);
  const target = purpose === 'EMAIL' ? u.email : u.phone;
  const invalid = new AppError('VALIDATION_ERROR', 'That code is incorrect or has expired. Ask for a new one.');
  if (!target) throw invalid;
  const [vc] = await db()
    .select()
    .from(schema.verificationCodes)
    .where(and(eq(schema.verificationCodes.userId, u.id), eq(schema.verificationCodes.purpose, purpose), isNull(schema.verificationCodes.usedAt), gt(schema.verificationCodes.expiresAt, new Date())))
    .orderBy(desc(schema.verificationCodes.createdAt))
    .limit(1);
  // The address changed since the code was sent: the code proves nothing about the new one.
  if (!vc || vc.target !== target || vc.attempts >= MAX_ATTEMPTS) throw invalid;
  if (!(await bcrypt.compare(code, vc.codeHash))) {
    const attempts = vc.attempts + 1;
    await db()
      .update(schema.verificationCodes)
      .set({ attempts, ...(attempts >= MAX_ATTEMPTS ? { usedAt: new Date() } : {}) })
      .where(eq(schema.verificationCodes.id, vc.id));
    throw invalid;
  }
  const now = new Date();
  const saved = await db().transaction(async (tx) => {
    const used = await tx
      .update(schema.verificationCodes)
      .set({ usedAt: now })
      .where(and(eq(schema.verificationCodes.id, vc.id), isNull(schema.verificationCodes.usedAt)))
      .returning({ id: schema.verificationCodes.id });
    if (!used.length) throw invalid;
    const [row] = await tx
      .update(schema.users)
      .set({ ...(purpose === 'EMAIL' ? { emailVerifiedAt: now } : { phoneVerifiedAt: now }), updatedAt: now })
      .where(eq(schema.users.id, u.id))
      .returning();
    return row;
  });
  return toProfile(saved);
}

// ---------------------------------------------------------------- profile & password

/** Same rule as booking contacts: Nepal mobile or an international number. */
export const normalisePhone = (p: string) => p.replace(/[\s-]/g, '');
export const PHONE_RE = /^(\+?977)?9\d{9}$|^\+?\d{8,15}$/;

export async function updateProfile(userId: string, input: { fullName: string; phone: string | null }) {
  const u = await loadUser(userId);
  const phone = input.phone ? normalisePhone(input.phone) : null;
  const phoneChanged = phone !== u.phone;
  const [saved] = await db()
    .update(schema.users)
    .set({ fullName: input.fullName, phone, ...(phoneChanged ? { phoneVerifiedAt: null } : {}), updatedAt: new Date() })
    .where(eq(schema.users.id, u.id))
    .returning();
  return { profile: toProfile(saved), changed: { fullName: input.fullName !== u.fullName, phone: phoneChanged } };
}

/** Ends every other session (token version bump); the caller re-issues this one. */
export async function changePassword(userId: string, current: string, next: string) {
  const u = await loadUser(userId);
  if (!(await verifyPassword(current, u.passwordHash))) throw new AppError('VALIDATION_ERROR', 'Your current password is incorrect');
  if (current === next) throw new AppError('VALIDATION_ERROR', 'Choose a password you haven’t used here before');
  const [saved] = await db()
    .update(schema.users)
    .set({ passwordHash: await hashPassword(next), tokenVersion: sql`${schema.users.tokenVersion} + 1`, updatedAt: new Date() })
    .where(eq(schema.users.id, u.id))
    .returning();
  return saved;
}

// ---------------------------------------------------------------- saved travellers

type TravellerRow = typeof schema.customerTravellers.$inferSelect;
const toTraveller = (t: TravellerRow): SavedTraveller => ({
  id: t.id,
  title: t.title,
  firstName: t.firstName,
  lastName: t.lastName,
  gender: t.gender as SavedTraveller['gender'],
  dateOfBirth: t.dateOfBirth,
  nationality: t.nationality,
  lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
  createdAt: t.createdAt.toISOString(),
});

export async function listTravellers(userId: string) {
  const rows = await db()
    .select()
    .from(schema.customerTravellers)
    .where(eq(schema.customerTravellers.userId, userId))
    .orderBy(sql`${schema.customerTravellers.lastUsedAt} desc nulls last`, asc(schema.customerTravellers.createdAt));
  return rows.map(toTraveller);
}

const sameName = (a: { firstName: string; lastName: string }, b: { firstName: string; lastName: string }) =>
  a.firstName.toLowerCase() === b.firstName.toLowerCase() && a.lastName.toLowerCase() === b.lastName.toLowerCase();

async function assertRoom(userId: string, d: Db | Tx) {
  const [{ n }] = await d.select({ n: count() }).from(schema.customerTravellers).where(eq(schema.customerTravellers.userId, userId));
  if (n >= MAX_SAVED_TRAVELLERS) throw new AppError('VALIDATION_ERROR', `You can save up to ${MAX_SAVED_TRAVELLERS} travellers. Remove one first.`);
}

export async function addTraveller(userId: string, t: SavedTravellerInput) {
  return db().transaction(async (tx) => {
    // Serialise per customer so two quick adds can't both slip under the limit.
    await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).for('update');
    const existing = await tx.select().from(schema.customerTravellers).where(eq(schema.customerTravellers.userId, userId));
    if (existing.some((x) => sameName(x, t) && (x.dateOfBirth ?? null) === (t.dateOfBirth ?? null))) throw new AppError('CONFLICT', `${t.firstName} ${t.lastName} is already saved`);
    await assertRoom(userId, tx);
    const [row] = await tx
      .insert(schema.customerTravellers)
      .values({ userId, title: t.title, firstName: t.firstName, lastName: t.lastName, gender: t.gender, dateOfBirth: t.dateOfBirth ?? null, nationality: t.nationality })
      .returning();
    return toTraveller(row);
  });
}

export async function updateTraveller(userId: string, id: string, t: SavedTravellerInput) {
  const [row] = await db()
    .update(schema.customerTravellers)
    .set({ title: t.title, firstName: t.firstName, lastName: t.lastName, gender: t.gender, dateOfBirth: t.dateOfBirth ?? null, nationality: t.nationality, updatedAt: new Date() })
    .where(and(eq(schema.customerTravellers.id, id), eq(schema.customerTravellers.userId, userId)))
    .returning();
  if (!row) throw new AppError('NOT_FOUND', 'Traveller not found');
  return toTraveller(row);
}

export async function deleteTraveller(userId: string, id: string) {
  const r = await db()
    .delete(schema.customerTravellers)
    .where(and(eq(schema.customerTravellers.id, id), eq(schema.customerTravellers.userId, userId)))
    .returning({ id: schema.customerTravellers.id });
  if (!r.length) throw new AppError('NOT_FOUND', 'Traveller not found');
}

/**
 * After a signed-in customer books: remember the passengers they asked to save (matched by name and date of
 * birth; an existing match is refreshed). Never fails the booking: past the limit, the rest are skipped.
 */
export async function rememberTravellers(userId: string, passengers: SavedTravellerInput[]) {
  const now = new Date();
  let saved = 0;
  await db().transaction(async (tx) => {
    await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).for('update');
    const existing = await tx.select().from(schema.customerTravellers).where(eq(schema.customerTravellers.userId, userId));
    let total = existing.length;
    for (const p of passengers) {
      const match = existing.find((x) => sameName(x, p) && (!x.dateOfBirth || !p.dateOfBirth || x.dateOfBirth === p.dateOfBirth));
      if (match) {
        await tx
          .update(schema.customerTravellers)
          .set({ title: p.title, gender: p.gender, nationality: p.nationality, dateOfBirth: p.dateOfBirth ?? match.dateOfBirth, lastUsedAt: now, updatedAt: now })
          .where(eq(schema.customerTravellers.id, match.id));
        saved++;
      } else if (total < MAX_SAVED_TRAVELLERS) {
        await tx.insert(schema.customerTravellers).values({ userId, title: p.title, firstName: p.firstName, lastName: p.lastName, gender: p.gender, dateOfBirth: p.dateOfBirth ?? null, nationality: p.nationality, lastUsedAt: now });
        total++;
        saved++;
      }
    }
  });
  return saved;
}

// ---------------------------------------------------------------- payment & refund history

export async function paymentHistory(userId: string): Promise<{ payments: CustomerPaymentRow[]; refunds: CustomerRefundRow[] }> {
  const bookings = await db()
    .select({ id: schema.bookings.id, reference: schema.bookings.reference, productType: schema.bookings.productType })
    .from(schema.bookings)
    .where(eq(schema.bookings.userId, userId))
    .orderBy(desc(schema.bookings.createdAt))
    .limit(200);
  if (!bookings.length) return { payments: [], refunds: [] };
  const byId = new Map(bookings.map((b) => [b.id, b]));
  const ids = bookings.map((b) => b.id);
  const pays = await db().select().from(schema.payments).where(inArray(schema.payments.bookingId, ids)).orderBy(desc(schema.payments.createdAt));
  const refs = await db().select().from(schema.refunds).where(inArray(schema.refunds.bookingId, ids)).orderBy(desc(schema.refunds.createdAt));
  const payById = new Map(pays.map((p) => [p.id, p]));
  return {
    // Abandoned attempts (never paid, then replaced) are noise for a customer; keep what money moved or may move.
    payments: pays
      .filter((p) => p.status !== 'CANCELLED' || !!p.depositReportedAt)
      .map((p) => ({
        id: p.id,
        bookingReference: byId.get(p.bookingId)!.reference,
        productType: byId.get(p.bookingId)!.productType,
        method: p.gateway,
        methodName: paymentMethodName(p.gateway),
        amount: p.amount,
        status: p.status,
        createdAt: p.createdAt.toISOString(),
        verifiedAt: p.verifiedAt?.toISOString() ?? null,
      })),
    refunds: refs.map((r) => {
      const p = r.paymentId ? payById.get(r.paymentId) : undefined;
      return {
        id: r.id,
        bookingReference: byId.get(r.bookingId)!.reference,
        productType: byId.get(r.bookingId)!.productType,
        amount: r.amount,
        status: r.status,
        reason: r.reason,
        methodName: p ? paymentMethodName(p.gateway) : 'Original payment method',
        createdAt: r.createdAt.toISOString(),
        processedAt: r.processedAt?.toISOString() ?? null,
      };
    }),
  };
}
