/**
 * Corporate travel (7.7): trips. Every company booking records a trip: the employees travelling, the cost centre
 * and purpose, and the result of checking the booking against the travel policy.
 *
 * - In policy: the booking is paid and issued as usual.
 * - Outside the policy: the booker gives a reason (with the booking or afterwards), and the trip goes to the
 *   approval chain. Level 1 is the lead employee's department approver when there is one, else the company's first
 *   level; then the company's further levels in order. Anyone listed at a level can decide it, but not the booker.
 *   With no chain set, anyone in the company who can approve trips decides.
 * - A booking can't be paid until its trip is in policy or approved. Declining cancels the unpaid booking.
 */
import { and, desc, eq, inArray, isNull, min, sql } from 'drizzle-orm';
import {
  CABIN_CLASSES,
  CABIN_LABELS,
  PRODUCT_LABELS,
  type CabinClass,
  type OfferingCode,
  type PolicyViolation,
  type ProductType,
  type TripApprovalStatus,
  type TripInput,
  type TripView,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Db, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { env } from '../../config/env';
import { notify } from '../notifications/notification.service';
import { resolveAgencyUser } from '../identity/rbac.service';
import { getBookingById } from '../bookings/booking-view';
import { cancelAnyBooking } from '../bookings/cancellation';
import { nptToday } from '../reports/reports.service';
import { ownCostCentre, ownPolicy, policyRules, settingsRow } from './corporate-setup.service';

const T = schema.corporateTrips;
const TD = schema.corporateTripDecisions;
const E = schema.corporateEmployees;
const U = schema.agencyUsers;
const B = schema.bookings;

const DAY = 86_400_000;
const npr = (n: number) => `NPR ${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const portal = (path: string) => `${env().PUBLIC_BUSINESS_URL.replace(/\/$/, '')}${path}`;

// ---------------------------------------------------------------- before booking

export interface CheckedTrip {
  input: TripInput;
  employees: (typeof E.$inferSelect)[];
}

/**
 * Check what the booker sent with a company booking before the booking is made: the employees are the company's
 * active employees, and the cost centre and purpose are given when the company asks for them.
 */
export async function checkTrip(companyId: string, input: TripInput | undefined): Promise<CheckedTrip> {
  if (!input || !input.employeeIds?.length) throw new AppError('VALIDATION_ERROR', 'Choose the employees who are travelling', { field: 'trip.employeeIds' });
  const ids = [...new Set(input.employeeIds)];
  const rows = await db().select().from(E).where(and(inArray(E.id, ids), eq(E.companyId, companyId)));
  if (rows.length !== ids.length) throw new AppError('VALIDATION_ERROR', 'An employee was not found', { field: 'trip.employeeIds' });
  const inactive = rows.find((e) => !e.active);
  if (inactive) throw new AppError('VALIDATION_ERROR', `${inactive.firstName} ${inactive.lastName} is no longer active`, { field: 'trip.employeeIds' });
  const s = await settingsRow(companyId);
  if (input.costCentreId) {
    const cc = await ownCostCentre(companyId, input.costCentreId);
    if (!cc.active) throw new AppError('VALIDATION_ERROR', 'This cost centre is switched off', { field: 'trip.costCentreId' });
  } else if (s.requireCostCentre && !rows[0]?.costCentreId) throw new AppError('VALIDATION_ERROR', 'Choose a cost centre', { field: 'trip.costCentreId' });
  const purpose = input.purpose?.trim() || null;
  if (s.requirePurpose && !purpose) throw new AppError('VALIDATION_ERROR', 'Choose the purpose of the trip', { field: 'trip.purpose' });
  if (purpose && s.purposes.length && !s.purposes.includes(purpose)) throw new AppError('VALIDATION_ERROR', 'Choose one of the company’s trip purposes', { field: 'trip.purpose' });
  // Keep the order the booker chose: the first employee is the lead traveller.
  const ordered = ids.map((id) => rows.find((r) => r.id === id)!);
  return { input: { ...input, employeeIds: ids, purpose, reason: input.reason?.trim() || null }, employees: ordered };
}

// ---------------------------------------------------------------- the booking's facts

export interface TripFacts {
  productType: ProductType;
  offering: OfferingCode;
  total: number;
  travellers: number;
  travelDate: string | null;
  cabin: CabinClass | null;
  stars: number | null;
  roomNights: number | null;
}

export async function tripFacts(bookingId: string, d: Db | Tx = db()): Promise<TripFacts> {
  const [b] = await d.select().from(B).where(eq(B.id, bookingId));
  if (!b) throw new AppError('NOT_FOUND', 'Booking not found');
  const product = b.productType as ProductType;
  const f: TripFacts = { productType: product, offering: product as OfferingCode, total: b.totalAmount, travellers: Math.max(1, (b.adults ?? 0) + (b.children ?? 0)), travelDate: null, cabin: null, stars: null, roomNights: null };
  if (product === 'FLIGHT') {
    const [order] = await d.select({ cabin: schema.bookingFlightOrders.cabin, slices: schema.bookingFlightOrders.slices }).from(schema.bookingFlightOrders).where(eq(schema.bookingFlightOrders.bookingId, b.id));
    if (order) {
      f.offering = 'FLIGHT_INTERNATIONAL';
      f.cabin = (order.cabin as CabinClass) ?? null;
      const first = (order.slices as { segments?: { departingAt?: string }[]; departureDate?: string }[])?.[0];
      f.travelDate = first?.departureDate ?? first?.segments?.[0]?.departingAt?.slice(0, 10) ?? null;
    } else f.offering = 'FLIGHT_DOMESTIC';
    if (!f.travelDate) {
      const [s] = await d.select({ day: min(schema.bookingSegments.departureDate) }).from(schema.bookingSegments).where(eq(schema.bookingSegments.bookingId, b.id));
      f.travelDate = s?.day ?? null;
    }
  } else if (product === 'HOTEL') {
    const [h] = await d.select().from(schema.bookingHotels).where(eq(schema.bookingHotels.bookingId, b.id));
    if (h) {
      f.travelDate = h.checkIn;
      f.stars = h.stars;
      f.roomNights = Math.max(1, h.nights * Math.max(1, (h.rooms as unknown[])?.length ?? 1));
    }
  } else if (product === 'BUS') {
    const [x] = await d.select({ day: schema.bookingBusTrips.departureDate }).from(schema.bookingBusTrips).where(eq(schema.bookingBusTrips.bookingId, b.id));
    f.travelDate = x?.day ?? null;
  } else if (product === 'TOUR') {
    const [x] = await d.select({ day: schema.bookingTours.departureDate }).from(schema.bookingTours).where(eq(schema.bookingTours.bookingId, b.id));
    f.travelDate = x?.day ?? null;
  } else if (product === 'INSURANCE') {
    const [x] = await d.select({ day: schema.bookingInsurance.startDate }).from(schema.bookingInsurance).where(eq(schema.bookingInsurance.bookingId, b.id));
    f.travelDate = x?.day ?? null;
  } else if (product === 'RENTAL') {
    const [x] = await d.select({ day: schema.bookingRentals.pickupDate }).from(schema.bookingRentals).where(eq(schema.bookingRentals.bookingId, b.id));
    f.travelDate = x?.day ?? null;
  }
  return f;
}

// ---------------------------------------------------------------- the policy check

const daysUntil = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${nptToday()}T00:00:00Z`)) / DAY);

/** Why the booking is outside the policy; empty when it is within it. */
export function evaluatePolicy(rules: ReturnType<typeof policyRules>, f: TripFacts): PolicyViolation[] {
  const out: PolicyViolation[] = [];
  if (!rules.products.includes(f.offering)) out.push({ code: 'PRODUCT', message: `${f.offering === 'FLIGHT_INTERNATIONAL' ? 'International flights' : f.offering === 'FLIGHT_DOMESTIC' ? 'Domestic flights' : PRODUCT_LABELS[f.productType]} are not in the “${rules.name}” policy` });
  if (rules.maxCabin && f.cabin && CABIN_CLASSES.indexOf(f.cabin) > CABIN_CLASSES.indexOf(rules.maxCabin)) {
    out.push({ code: 'CABIN', message: `${CABIN_LABELS[f.cabin]} cabin; the policy allows up to ${CABIN_LABELS[rules.maxCabin]}` });
  }
  if (rules.maxHotelStars && f.stars && f.stars > rules.maxHotelStars) out.push({ code: 'HOTEL_STARS', message: `${f.stars}-star hotel; the policy allows up to ${rules.maxHotelStars} stars` });
  const cap = rules.priceCaps[f.productType as keyof typeof rules.priceCaps];
  if (cap) {
    const each = f.productType === 'HOTEL' ? f.total / (f.roomNights ?? 1) : f.total / f.travellers;
    if (each > cap + 0.005) out.push({ code: 'PRICE_CAP', message: `${npr(Math.round(each))} ${f.productType === 'HOTEL' ? 'a room-night' : 'a traveller'}; the cap is ${npr(cap)}` });
  }
  if (rules.minLeadDays != null && f.travelDate) {
    const days = daysUntil(f.travelDate);
    if (days < rules.minLeadDays) out.push({ code: 'LEAD_TIME', message: `Booked ${Math.max(0, days)} day${days === 1 ? '' : 's'} ahead; the policy asks for ${rules.minLeadDays}` });
  }
  return out;
}

/** The policies that apply to these employees: each one's own, or the company's default. */
async function policiesFor(companyId: string, employees: (typeof E.$inferSelect)[]) {
  const s = await settingsRow(companyId);
  const ids = [...new Set(employees.map((e) => e.policyId ?? s.defaultPolicyId).filter((x): x is string => !!x))];
  const out = [];
  for (const id of ids) out.push(await ownPolicy(companyId, id).catch(() => null));
  return { leadPolicyId: employees[0]?.policyId ?? s.defaultPolicyId, policies: out.filter((p): p is NonNullable<typeof p> => !!p) };
}

// ---------------------------------------------------------------- approvers

async function approverHolders(companyId: string, except: string | null) {
  const users = await db().select({ id: U.id }).from(U).where(and(eq(U.agencyId, companyId), eq(U.isActive, true), isNull(U.deletedAt)));
  const out: string[] = [];
  for (const u of users) if (u.id !== except && (await resolveAgencyUser(u.id)).permissions.has('b2b.trip.approve')) out.push(u.id);
  return out;
}

/** How many levels a trip goes through, and who decides at a level. The booker never decides their own trip. */
export async function chainFor(trip: typeof T.$inferSelect) {
  const s = await settingsRow(trip.companyId);
  const levels = Math.max(1, s.approvalLevels.length);
  const approversAt = async (level: number): Promise<string[]> => {
    let ids: string[] = [];
    if (level === 1 && trip.employeeIds[0]) {
      const [dep] = await db()
        .select({ approverId: schema.corporateDepartments.approverId })
        .from(E)
        .innerJoin(schema.corporateDepartments, eq(schema.corporateDepartments.id, E.departmentId))
        .where(eq(E.id, trip.employeeIds[0]));
      if (dep?.approverId) ids = [dep.approverId];
    }
    if (!ids.length) ids = s.approvalLevels.find((l) => l.level === level)?.approverIds ?? [];
    const active = ids.length ? (await db().select({ id: U.id }).from(U).where(and(inArray(U.id, ids), eq(U.isActive, true), isNull(U.deletedAt)))).map((r) => r.id) : [];
    const usable = active.filter((id) => id !== trip.bookedBy);
    // Nobody else listed (or no chain at all): anyone in the company who can approve trips decides.
    return usable.length ? usable : approverHolders(trip.companyId, trip.bookedBy);
  };
  return { levels, approversAt };
}

async function tellApprovers(ctx: AppContext | null, trip: typeof T.$inferSelect) {
  if (trip.status !== 'PENDING' || !trip.currentLevel) return;
  const { approversAt } = await chainFor(trip);
  const ids = await approversAt(trip.currentLevel);
  if (!ids.length) return;
  const [b] = await db().select().from(B).where(eq(B.id, trip.bookingId));
  const [company] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, trip.companyId));
  const people = await travellerNames(trip.employeeIds);
  const users = await db().select({ id: U.id, email: U.email, language: U.language }).from(U).where(inArray(U.id, ids));
  for (const u of users) {
    await notify(db(), {
      event: 'TRIP_APPROVAL_REQUESTED',
      to: { email: u.email },
      vars: {
        companyName: company.tradeName ?? company.legalName,
        reference: b.reference,
        travellers: people.join(', '),
        product: PRODUCT_LABELS[b.productType as ProductType] ?? b.productType,
        amount: npr(b.totalAmount),
        violations: trip.violations.map((v) => v.message).join('; '),
        reason: trip.reason ?? '—',
        level: String(trip.currentLevel),
        portalUrl: portal('/approvals'),
      },
      dedupeKey: `trip:${trip.bookingId}:level:${trip.currentLevel}:${u.id}`,
      agencyId: trip.companyId,
      locale: u.language,
    });
  }
  void ctx;
}

async function travellerNames(ids: string[]) {
  if (!ids.length) return [];
  const rows = await db().select({ id: E.id, first: E.firstName, last: E.lastName }).from(E).where(inArray(E.id, ids));
  return ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean).map((r) => `${r!.first} ${r!.last}`);
}

// ---------------------------------------------------------------- recording

/**
 * Record the trip for a company booking just made, check it against the policy and start the approval when it is
 * outside it. A repeated request (same idempotency key, same booking) changes nothing.
 */
export async function recordTrip(ctx: AppContext | null, companyId: string, bookingId: string, bookedBy: string, checked: CheckedTrip): Promise<void> {
  const [existing] = await db().select({ id: T.bookingId }).from(T).where(eq(T.bookingId, bookingId));
  if (existing) return;
  const facts = await tripFacts(bookingId);
  const { leadPolicyId, policies } = await policiesFor(companyId, checked.employees);
  const seen = new Set<string>();
  const violations: PolicyViolation[] = [];
  for (const p of policies) for (const v of evaluatePolicy(policyRules(p), facts)) if (!seen.has(v.message)) seen.add(v.message), violations.push(v);
  const reason = checked.input.reason ?? null;
  const status: TripApprovalStatus = !violations.length ? 'IN_POLICY' : reason ? 'PENDING' : 'REASON_NEEDED';
  const costCentreId = checked.input.costCentreId ?? checked.employees[0]?.costCentreId ?? null;
  const [trip] = await db()
    .insert(T)
    .values({
      bookingId,
      companyId,
      employeeIds: checked.employees.map((e) => e.id),
      costCentreId,
      purpose: checked.input.purpose ?? null,
      policyId: leadPolicyId,
      travelDate: facts.travelDate,
      violations,
      status,
      reason,
      currentLevel: status === 'PENDING' ? 1 : null,
      bookedBy,
    })
    .onConflictDoNothing()
    .returning();
  if (!trip) return;
  await db().update(E).set({ lastTravelledAt: new Date() }).where(inArray(E.id, trip.employeeIds));
  await tellApprovers(ctx, trip);
}

/** The booker explains why an out-of-policy trip is needed; it then goes for approval. */
export async function giveReason(companyId: string, bookingId: string, userId: string, reason: string) {
  const [trip] = await db()
    .update(T)
    .set({ reason, status: 'PENDING', currentLevel: 1, updatedAt: new Date() })
    .where(and(eq(T.bookingId, bookingId), eq(T.companyId, companyId), eq(T.status, 'REASON_NEEDED')))
    .returning();
  if (!trip) throw new AppError('CONFLICT', 'This trip doesn’t need a reason now');
  void userId;
  await tellApprovers(null, trip);
}

// ---------------------------------------------------------------- deciding

export async function decideTrip(ctx: AppContext, companyId: string, bookingId: string, userId: string, approved: boolean, note: string | null) {
  const [trip] = await db().select().from(T).where(and(eq(T.bookingId, bookingId), eq(T.companyId, companyId)));
  if (!trip) throw new AppError('NOT_FOUND', 'Trip not found');
  if (trip.status !== 'PENDING' || !trip.currentLevel) throw new AppError('CONFLICT', 'This trip isn’t waiting for approval');
  if (trip.bookedBy === userId) throw new AppError('FORBIDDEN', 'You can’t approve a trip you booked');
  const level = trip.currentLevel;
  const { levels, approversAt } = await chainFor(trip);
  if (!(await approversAt(level)).includes(userId)) throw new AppError('FORBIDDEN', `You aren’t an approver at level ${level} for this trip`);
  if (!approved && !note) throw new AppError('VALIDATION_ERROR', 'Say why the trip is declined', { field: 'note' });
  const next: Partial<typeof T.$inferInsert> = !approved ? { status: 'DECLINED', currentLevel: null } : level >= levels ? { status: 'APPROVED', currentLevel: null } : { currentLevel: level + 1 };
  // Compare-and-set on the level, so two approvers deciding at once can't both move it.
  const result = await db().transaction(async (tx) => {
    const [updated] = await tx
      .update(T)
      .set({ ...next, updatedAt: new Date() })
      .where(and(eq(T.bookingId, bookingId), eq(T.status, 'PENDING'), eq(T.currentLevel, level)))
      .returning();
    if (!updated) throw new AppError('CONFLICT', 'Someone decided this trip meanwhile; reload it');
    await tx.insert(TD).values({ bookingId, level, approved, decidedBy: userId, note });
    return updated;
  });

  if (result.status === 'PENDING') {
    await tellApprovers(ctx, result);
    return result;
  }
  if (result.status === 'DECLINED') {
    // The unpaid booking is cancelled (holds released). A paid one can't be: approval comes before payment.
    try {
      const b = await getBookingById(bookingId);
      await cancelAnyBooking(ctx, b, `Declined by the company approver${note ? `: ${note}` : ''}`, { type: 'agency', id: userId });
    } catch (e) {
      logger.warn({ err: e, bookingId }, 'Could not cancel a declined company booking');
    }
  }
  await tellBooker(result, note);
  return result;
}

async function tellBooker(trip: typeof T.$inferSelect, note: string | null) {
  if (!trip.bookedBy) return;
  const [u] = await db().select({ email: U.email, language: U.language }).from(U).where(eq(U.id, trip.bookedBy));
  const [b] = await db().select({ reference: B.reference }).from(B).where(eq(B.id, trip.bookingId));
  const [company] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, trip.companyId));
  if (!u || !b) return;
  await notify(db(), {
    event: trip.status === 'APPROVED' ? 'TRIP_APPROVED' : 'TRIP_DECLINED',
    to: { email: u.email },
    vars: { companyName: company.tradeName ?? company.legalName, reference: b.reference, travellers: (await travellerNames(trip.employeeIds)).join(', '), note: note ?? '—', portalUrl: portal(`/bookings/${b.reference}`) },
    dedupeKey: `trip:${trip.bookingId}:${trip.status}`,
    agencyId: trip.companyId,
    bookingId: trip.bookingId,
    locale: u.language,
  });
}

// ---------------------------------------------------------------- paying

/** A company booking can be paid only once its trip is in policy or approved. */
export async function assertTripPayable(bookingId: string) {
  const [trip] = await db().select({ status: T.status }).from(T).where(eq(T.bookingId, bookingId));
  if (!trip) return;
  const s = trip.status as TripApprovalStatus;
  if (s === 'IN_POLICY' || s === 'APPROVED') return;
  const why: Record<string, string> = {
    REASON_NEEDED: 'This trip is outside the travel policy. Give a reason so it can go for approval.',
    PENDING: 'This trip is waiting for approval. It can be paid once it is approved.',
    DECLINED: 'This trip was declined, so it can’t be paid.',
  };
  throw new AppError('CONFLICT', why[s], { tripStatus: s });
}

// ---------------------------------------------------------------- views

export async function tripViews(companyId: string, trips: (typeof T.$inferSelect)[], viewerId?: string): Promise<TripView[]> {
  if (!trips.length) return [];
  const ids = trips.map((t) => t.bookingId);
  const empIds = [...new Set(trips.flatMap((t) => t.employeeIds))];
  const [bookings, emps, ccs, pols, decisions] = await Promise.all([
    db().select().from(B).where(inArray(B.id, ids)),
    empIds.length
      ? db()
          .select({ id: E.id, first: E.firstName, last: E.lastName, dep: schema.corporateDepartments.name })
          .from(E)
          .leftJoin(schema.corporateDepartments, eq(schema.corporateDepartments.id, E.departmentId))
          .where(inArray(E.id, empIds))
      : [],
    db().select().from(schema.corporateCostCentres).where(eq(schema.corporateCostCentres.companyId, companyId)),
    db().select({ id: schema.corporatePolicies.id, name: schema.corporatePolicies.name }).from(schema.corporatePolicies).where(eq(schema.corporatePolicies.companyId, companyId)),
    db().select({ d: TD, by: U.fullName }).from(TD).innerJoin(U, eq(U.id, TD.decidedBy)).where(inArray(TD.bookingId, ids)).orderBy(TD.createdAt),
  ]);
  const userIds = [...new Set(trips.map((t) => t.bookedBy).filter((x): x is string => !!x))];
  const bookers = userIds.length ? await db().select({ id: U.id, name: U.fullName }).from(U).where(inArray(U.id, userIds)) : [];
  const out: TripView[] = [];
  for (const t of trips) {
    const b = bookings.find((x) => x.id === t.bookingId)!;
    const cc = ccs.find((c) => c.id === t.costCentreId);
    const pol = pols.find((p) => p.id === t.policyId);
    let awaiting: TripView['awaiting'] = null;
    if (t.status === 'PENDING' && t.currentLevel) {
      const ap = await (await chainFor(t)).approversAt(t.currentLevel);
      const names = ap.length ? await db().select({ id: U.id, name: U.fullName }).from(U).where(inArray(U.id, ap)) : [];
      awaiting = { level: t.currentLevel, approvers: names };
    }
    out.push({
      bookingId: t.bookingId,
      reference: b.reference,
      productType: b.productType,
      bookingStatus: b.status,
      totalAmount: b.totalAmount,
      travelDate: t.travelDate,
      employees: t.employeeIds.map((id) => {
        const e = emps.find((x) => x.id === id);
        return { id, name: e ? `${e.first} ${e.last}` : 'Removed employee', department: e?.dep ?? null };
      }),
      costCentre: cc ? { id: cc.id, code: cc.code, name: cc.name } : null,
      purpose: t.purpose,
      policy: pol ?? null,
      violations: t.violations as PolicyViolation[],
      status: t.status as TripApprovalStatus,
      reason: t.reason,
      awaiting,
      decisions: decisions.filter((d) => d.d.bookingId === t.bookingId).map((d) => ({ level: d.d.level, approved: d.d.approved, by: d.by, note: d.d.note, at: d.d.createdAt.toISOString() })),
      bookedBy: bookers.find((x) => x.id === t.bookedBy)?.name ?? null,
      createdAt: t.createdAt.toISOString(),
    });
  }
  void viewerId;
  return out;
}

export async function tripForBooking(companyId: string | null, bookingId: string): Promise<TripView | null> {
  if (!companyId) return null;
  const [t] = await db().select().from(T).where(and(eq(T.bookingId, bookingId), eq(T.companyId, companyId)));
  return t ? (await tripViews(companyId, [t]))[0] : null;
}

export async function listTrips(companyId: string, f: { status?: TripApprovalStatus; awaitingMe?: string; page?: number }) {
  const PAGE = 50;
  const where = and(eq(T.companyId, companyId), f.status ? eq(T.status, f.status) : f.awaitingMe ? eq(T.status, 'PENDING') : undefined);
  let rows = await db()
    .select()
    .from(T)
    .where(where)
    .orderBy(desc(T.createdAt))
    .limit(f.awaitingMe ? 500 : PAGE)
    .offset(f.awaitingMe ? 0 : ((f.page ?? 1) - 1) * PAGE);
  if (f.awaitingMe) {
    const mine = [];
    for (const t of rows) if (t.currentLevel && t.bookedBy !== f.awaitingMe && (await (await chainFor(t)).approversAt(t.currentLevel)).includes(f.awaitingMe)) mine.push(t);
    rows = mine;
  }
  const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(T).where(where);
  const counts = await db().select({ status: T.status, n: sql<number>`count(*)::int` }).from(T).where(eq(T.companyId, companyId)).groupBy(T.status);
  return { trips: await tripViews(companyId, rows), total: f.awaitingMe ? rows.length : total, page: f.page ?? 1, pageSize: PAGE, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
}
