import { and, eq, sql } from 'drizzle-orm';
import { chosenLocale } from '../../core/locale';
import { AGENCY_TRANSITIONS, DEFAULT_SUBAGENT_PERMISSIONS, type AccountType, type AgencyStatus } from '@yatrahyve/shared';
import { canHaveSubAgents } from '../b2b/sub-agents.service';
import type { Db } from '../../db/client';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { hashPassword } from '../auth/auth';
import { roleIdsByCode } from './staff.service';
import { notify } from '../notifications/notification.service';
import { env } from '../../config/env';

/**
 * Agency foundation used by identity: create an agency, move it through its statuses, add users.
 * Self-registration, documents and contracts are in agency-onboarding.ts (5.1).
 */

export interface NewAgency {
  legalName: string;
  tradeName?: string | null;
  panVatNumber?: string | null;
  email: string;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  website?: string | null;
  licenceNumber?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  parentAgencyId?: string | null;
  registeredVia?: 'SELF' | 'OPS' | 'PARENT';
  /** 7.7: a travel agency (default) or a company account. */
  accountType?: AccountType;
}

export async function nextAgencyCode(d: Db): Promise<string> {
  const [{ n }] = await d.select({ n: sql<number>`count(*)::int` }).from(schema.agencies);
  for (let i = n + 1; ; i++) {
    const code = `AG${String(i).padStart(5, '0')}`;
    const [exists] = await d.select({ id: schema.agencies.id }).from(schema.agencies).where(eq(schema.agencies.code, code));
    if (!exists) return code;
  }
}

export async function createAgency(input: NewAgency, actorId: string | null, d: Db = db()) {
  if (input.parentAgencyId) {
    const [parent] = await d.select().from(schema.agencies).where(eq(schema.agencies.id, input.parentAgencyId));
    if (!parent || parent.status !== 'APPROVED') throw new AppError('VALIDATION_ERROR', 'Parent agency must exist and be approved');
    if (!(await canHaveSubAgents(input.parentAgencyId, d))) throw new AppError('VALIDATION_ERROR', 'The parent agency is already at the deepest level its group allows');
  }
  return d.transaction(async (tx) => {
    const code = await nextAgencyCode(tx as unknown as Db);
    const [a] = await tx
      .insert(schema.agencies)
      .values({ ...input, email: input.email.toLowerCase(), code, status: 'PENDING' })
      .returning();
    await tx.insert(schema.agencyStatusHistory).values({ agencyId: a.id, fromStatus: null, toStatus: 'PENDING', actorId, reason: input.registeredVia === 'SELF' ? 'Registered on YatraHyve Business' : 'Created' });
    // A sub-agent Operations creates gets the default allowances (5.6); its parent can change them.
    if (input.parentAgencyId) await tx.insert(schema.subAgentSettings).values({ agencyId: a.id, allowedPermissions: [...DEFAULT_SUBAGENT_PERMISSIONS] });
    return a;
  });
}

/** Compare-and-set status change along AGENCY_TRANSITIONS, with history. */
export async function changeAgencyStatus(agencyId: string, to: AgencyStatus, actorId: string, reason: string) {
  return db().transaction(async (tx) => {
    const [a] = await tx.select().from(schema.agencies).where(eq(schema.agencies.id, agencyId));
    if (!a) throw new AppError('NOT_FOUND', 'Agency not found');
    const from = a.status as AgencyStatus;
    if (!AGENCY_TRANSITIONS[from].includes(to)) throw new AppError('INVALID_STATE_TRANSITION', `An agency can't go from ${from} to ${to}`);
    const [updated] = await tx
      .update(schema.agencies)
      .set({ status: to, updatedAt: new Date(), ...(to === 'APPROVED' && !a.approvedAt ? { approvedAt: new Date(), approvedBy: actorId } : {}) })
      .where(and(eq(schema.agencies.id, agencyId), eq(schema.agencies.status, from)))
      .returning();
    if (!updated) throw new AppError('CONFLICT', 'Agency status changed meanwhile; reload and retry');
    await tx.insert(schema.agencyStatusHistory).values({ agencyId, fromStatus: from, toStatus: to, actorId, reason });
    // The agency hears about every decision. Reactivating a suspended or closed agency is announced as an approval.
    const event = ({ APPROVED: 'AGENCY_APPROVED', REJECTED: 'AGENCY_REJECTED', PENDING: 'AGENCY_CHANGES_REQUESTED', SUSPENDED: 'AGENCY_SUSPENDED', INACTIVE: 'AGENCY_DEACTIVATED' } as const)[to as Exclude<AgencyStatus, 'UNDER_REVIEW'>];
    if (event) {
      await notify(tx, {
        event,
        to: { email: updated.email, phone: updated.phone },
        vars: { agencyName: updated.tradeName ?? updated.legalName, agencyCode: updated.code, portalUrl: env().PUBLIC_BUSINESS_URL.replace(/\/$/, ''), reason },
        // One per status change, so a re-approval after suspension is announced too.
        dedupeKey: `agency:${agencyId}:${to}:${Date.now()}`,
        agencyId,
      });
    }
    return updated;
  });
}

export async function createAgencyUser(
  input: { agencyId: string; email: string; fullName: string; phone?: string | null; password: string; roleCodes: string[] },
  d: Db = db(),
) {
  const email = input.email.trim().toLowerCase();
  return d.transaction(async (tx) => {
    const [agency] = await tx.select().from(schema.agencies).where(eq(schema.agencies.id, input.agencyId));
    if (!agency || agency.deletedAt) throw new AppError('NOT_FOUND', 'Agency not found');
    const [exists] = await tx.select({ id: schema.agencyUsers.id }).from(schema.agencyUsers).where(eq(schema.agencyUsers.email, email));
    if (exists) throw new AppError('CONFLICT', 'A YatraHyve Business account with this email already exists. Sign in, or use a different email.');
    const roleIds = await roleIdsByCode(tx, input.roleCodes, 'AGENCY');
    const [u] = await tx
      .insert(schema.agencyUsers)
      /* 7.1: someone signing up (or added by a colleague) in the portal starts in the portal's language. */
      .values({ agencyId: input.agencyId, email, fullName: input.fullName, phone: input.phone ?? null, passwordHash: await hashPassword(input.password), language: chosenLocale() ?? 'en' })
      .returning({ id: schema.agencyUsers.id });
    if (roleIds.length) await tx.insert(schema.agencyUserRoles).values(roleIds.map((roleId) => ({ agencyUserId: u.id, roleId })));
    return u;
  });
}
