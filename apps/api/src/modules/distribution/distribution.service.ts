import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  DISTRIBUTION_MARGIN_MAX,
  DISTRIBUTION_PRODUCTS,
  DISTRIBUTION_RELEASE_DAYS_MAX,
  type DistributionAgreementView,
  type DistributionProduct,
  type DistributionRate,
  type DistributionStatus,
  type RentalAllotmentView,
  type TourAllotmentView,
} from '@yatrahyve/shared';
import { db, schema, type Tx } from '../../db/client';
import { AppError, isUniqueViolation } from '../../core/errors';
import type { RuleSnapshot } from '../pricing/engine';
import type { PricingBasis } from '../pricing/pricing.service';
import { addDays, agreementInForce, nepalToday, protectedTourPlaces, releaseDateOf, rentalAllotmentUse, tourAllotmentUse } from './allotments';

/**
 * Distribution agreements (7.4): which agencies sell YatraHyve's own inventory at net rates, for which products and at
 * what margin, and the places or vehicles kept for them. The net rate replaces the B2B pricing rules (and commission)
 * for the products it covers, on the own-inventory suppliers only.
 */

const G = schema.distributionAgreements;
const TA = schema.distributionTourAllotments;
const RA = schema.distributionRentalAllotments;

/** The own-inventory supplier of each distributed product: the only inventory sold at net rates. */
export const OWN_SUPPLIER: Record<DistributionProduct, string> = { TOUR: 'yatrahyve-tours', RENTAL: 'yatrahyve-rentals' };

type AgreementRow = typeof G.$inferSelect;

export interface DistributionTerms {
  agreementId: string;
  code: string;
  marginPercent: number;
}

/** The agency's agreement in force today for a product, or null. */
export async function distributionFor(agencyId: string, productType: DistributionProduct, d: Tx = db()): Promise<DistributionTerms | null> {
  const [g] = await d
    .select()
    .from(G)
    .where(and(eq(G.agencyId, agencyId), agreementInForce()))
    .limit(1);
  const rate = g ? (g.rates as DistributionRate[]).find((r) => r.productType === productType) : null;
  return g && rate ? { agreementId: g.id, code: g.code, marginPercent: rate.marginPercent } : null;
}

/** The agreement's margin as the one pricing rule: operator price + margin %, nothing else (no fees, no commission). */
export function netRateRule(t: DistributionTerms, productType: DistributionProduct, agencyId: string): RuleSnapshot {
  return {
    id: `dist:${t.agreementId}`,
    name: `Net rate (${t.code})`,
    description: 'Distribution agreement margin',
    kind: 'MARKUP',
    calc: 'PERCENT',
    value: t.marginPercent,
    minAmount: null,
    maxAmount: null,
    productType,
    supplierCode: OWN_SUPPLIER[productType],
    channel: 'B2B',
    agencyId,
    paxType: null,
    origin: null,
    destination: null,
    validFrom: null,
    validTo: null,
    priority: 0,
    publishedAt: null,
  };
}

/**
 * A B2B basis for a distributor on the product's own-inventory supplier gets the net rate in place of the rules. The
 * basis is stored with offers and quotes, so a booking charges the rate it was quoted at.
 */
export async function withDistribution(basis: PricingBasis, productType: DistributionProduct, supplierCode: string): Promise<PricingBasis> {
  if (basis.channel !== 'B2B' || !basis.agencyId || supplierCode !== OWN_SUPPLIER[productType]) return basis;
  const t = await distributionFor(basis.agencyId, productType);
  if (!t) return basis;
  return { ...basis, rules: [netRateRule(t, productType, basis.agencyId)], distribution: t };
}

// ---------------------------------------------------------------- views

const inForceNow = (g: AgreementRow, today = nepalToday()) => g.status === 'ACTIVE' && g.validFrom <= today && (!g.validTo || g.validTo >= today);

async function staffNames(ids: (string | null)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map<string, string>();
  const rows = await db().select({ id: schema.staffUsers.id, name: schema.staffUsers.fullName }).from(schema.staffUsers).where(inArray(schema.staffUsers.id, want));
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function views(rows: AgreementRow[]): Promise<DistributionAgreementView[]> {
  if (!rows.length) return [];
  const [agencies, names] = await Promise.all([
    db()
      .select({ id: schema.agencies.id, code: schema.agencies.code, name: schema.agencies.legalName })
      .from(schema.agencies)
      .where(inArray(schema.agencies.id, [...new Set(rows.map((r) => r.agencyId))])),
    staffNames(rows.flatMap((r) => [r.createdBy, r.updatedBy, r.activatedBy])),
  ]);
  return rows.map((g) => ({
    id: g.id,
    code: g.code,
    agency: agencies.find((a) => a.id === g.agencyId) ?? { id: g.agencyId, code: '', name: '' },
    status: g.status as DistributionStatus,
    rates: g.rates as DistributionRate[],
    validFrom: g.validFrom,
    validTo: g.validTo,
    notes: g.notes,
    statusReason: g.statusReason,
    inForce: inForceNow(g),
    createdBy: g.createdBy ? (names.get(g.createdBy) ?? null) : null,
    updatedBy: g.updatedBy ? (names.get(g.updatedBy) ?? null) : null,
    activatedBy: g.activatedBy ? (names.get(g.activatedBy) ?? null) : null,
    activatedAt: g.activatedAt?.toISOString() ?? null,
    version: g.version,
    createdAt: g.createdAt.toISOString(),
    updatedAt: g.updatedAt.toISOString(),
  }));
}

export const agreementView = async (g: AgreementRow) => (await views([g]))[0];

export async function listAgreements(f: { q?: string; status?: string }) {
  const rows = await db()
    .select({ g: G })
    .from(G)
    .innerJoin(schema.agencies, eq(schema.agencies.id, G.agencyId))
    .where(
      and(
        f.status ? eq(G.status, f.status) : undefined,
        f.q ? or(ilike(schema.agencies.legalName, `%${f.q}%`), ilike(schema.agencies.code, `%${f.q}%`), ilike(G.code, `%${f.q}%`)) : undefined,
      ),
    )
    .orderBy(asc(sql`case ${G.status} when 'ACTIVE' then 0 when 'DRAFT' then 1 when 'SUSPENDED' then 2 else 3 end`), desc(G.updatedAt))
    .limit(500);
  return views(rows.map((r) => r.g));
}

export async function agreementRow(id: string): Promise<AgreementRow> {
  const [g] = await db().select().from(G).where(eq(G.id, id));
  if (!g) throw new AppError('NOT_FOUND', 'Agreement not found');
  return g;
}

/** The agency's open agreement (not ENDED), if any. */
export async function agencyAgreement(agencyId: string): Promise<AgreementRow | null> {
  const [g] = await db()
    .select()
    .from(G)
    .where(and(eq(G.agencyId, agencyId), ne(G.status, 'ENDED')))
    .limit(1);
  return g ?? null;
}

// ---------------------------------------------------------------- create, edit, status

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-01-31');
export const agreementSchema = z
  .object({
    rates: z
      .array(z.object({ productType: z.enum(DISTRIBUTION_PRODUCTS), marginPercent: z.number().min(0).max(DISTRIBUTION_MARGIN_MAX).multipleOf(0.01) }).strict())
      .min(1, 'Choose at least one product')
      .max(DISTRIBUTION_PRODUCTS.length)
      .refine((r) => new Set(r.map((x) => x.productType)).size === r.length, 'Each product once'),
    validFrom: dateStr,
    validTo: dateStr.nullish(),
    notes: z.string().trim().max(1000).nullish(),
  })
  .strict()
  .refine((v) => !v.validTo || v.validTo >= v.validFrom, { message: 'The end date must be on or after the start date', path: ['validTo'] });
export const createAgreementSchema = z.object({ agencyId: z.string().uuid() }).and(agreementSchema);
export const updateAgreementSchema = z.object({ version: z.number().int().min(1) }).and(agreementSchema);
export const statusReasonSchema = z.object({ reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(500) }).strict();

const newCode = () => `DA-${randomBytes(3).toString('hex').toUpperCase()}`;

export async function createAgreement(input: z.infer<typeof createAgreementSchema>, staffId: string) {
  const [agency] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, input.agencyId));
  if (!agency) throw new AppError('NOT_FOUND', 'Agency not found');
  if (agency.status !== 'APPROVED') throw new AppError('CONFLICT', 'Only an approved agency can be a distributor');
  if (await agencyAgreement(agency.id)) throw new AppError('CONFLICT', 'This agency already has an agreement. Edit it, or end it first.');
  try {
    const [g] = await db()
      .insert(G)
      .values({ code: newCode(), agencyId: agency.id, rates: input.rates, validFrom: input.validFrom, validTo: input.validTo ?? null, notes: input.notes || null, createdBy: staffId, updatedBy: staffId })
      .returning();
    return g;
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'This agency already has an agreement. Edit it, or end it first.');
    throw e;
  }
}

/** Rates and dates change only while the agreement isn't ACTIVE; a change must be activated again by someone else. */
export async function updateAgreement(id: string, input: z.infer<typeof updateAgreementSchema>, staffId: string) {
  const g = await agreementRow(id);
  if (g.status === 'ACTIVE') throw new AppError('CONFLICT', 'Suspend the agreement before changing its rates or dates; then a colleague activates it again.');
  if (g.status === 'ENDED') throw new AppError('CONFLICT', 'This agreement has ended.');
  if (g.version !== input.version) throw new AppError('CONFLICT', 'Someone else changed this agreement. Reload it and try again.');
  const changes: string[] = [];
  if (JSON.stringify(g.rates) !== JSON.stringify(input.rates)) changes.push('rates');
  if (g.validFrom !== input.validFrom || (g.validTo ?? null) !== (input.validTo ?? null)) changes.push('dates');
  if ((g.notes ?? null) !== (input.notes || null)) changes.push('notes');
  const [u] = await db()
    .update(G)
    .set({ rates: input.rates, validFrom: input.validFrom, validTo: input.validTo ?? null, notes: input.notes || null, updatedBy: staffId, version: g.version + 1, updatedAt: new Date() })
    .where(and(eq(G.id, id), eq(G.version, input.version)))
    .returning();
  if (!u) throw new AppError('CONFLICT', 'Someone else changed this agreement. Reload it and try again.');
  return { row: u, before: g, changes };
}

/** Four eyes: whoever last set the rates can't activate them. */
export async function activateAgreement(id: string, staffId: string) {
  const g = await agreementRow(id);
  if (g.status !== 'DRAFT' && g.status !== 'SUSPENDED') throw new AppError('CONFLICT', g.status === 'ACTIVE' ? 'This agreement is already active.' : 'This agreement has ended.');
  if (g.updatedBy === staffId) throw new AppError('FORBIDDEN', 'A colleague must activate this agreement: you made the last change to it.');
  if (g.validTo && g.validTo < nepalToday()) throw new AppError('CONFLICT', 'This agreement’s end date has passed. Change its dates first.');
  const now = new Date();
  const [u] = await db().update(G).set({ status: 'ACTIVE', statusReason: null, activatedBy: staffId, activatedAt: now, version: g.version + 1, updatedAt: now }).where(eq(G.id, id)).returning();
  return { row: u, before: g };
}

export async function suspendAgreement(id: string, reason: string) {
  const g = await agreementRow(id);
  if (g.status !== 'ACTIVE') throw new AppError('CONFLICT', 'Only an active agreement can be suspended.');
  const [u] = await db().update(G).set({ status: 'SUSPENDED', statusReason: reason, version: g.version + 1, updatedAt: new Date() }).where(eq(G.id, id)).returning();
  return { row: u, before: g };
}

/** Final. Its allotments stop keeping places at once; bookings already made keep their price. */
export async function endAgreement(id: string, reason: string) {
  const g = await agreementRow(id);
  if (g.status === 'ENDED') throw new AppError('CONFLICT', 'This agreement has already ended.');
  const now = new Date();
  const [u] = await db().update(G).set({ status: 'ENDED', statusReason: reason, endedAt: now, version: g.version + 1, updatedAt: now }).where(eq(G.id, id)).returning();
  return { row: u, before: g };
}

// ---------------------------------------------------------------- allotments

const coversProduct = (g: AgreementRow, p: DistributionProduct) => (g.rates as DistributionRate[]).some((r) => r.productType === p);
function openForAllotments(g: AgreementRow, p: DistributionProduct) {
  if (g.status === 'ENDED') throw new AppError('CONFLICT', 'This agreement has ended.');
  if (!coversProduct(g, p)) throw new AppError('VALIDATION_ERROR', `This agreement doesn’t cover ${p === 'TOUR' ? 'tours' : 'rentals'}. Add the product to its rates first.`);
}

export const tourAllotmentSchema = z
  .object({ departureId: z.string().uuid(), places: z.number().int().min(1).max(500), releaseDays: z.number().int().min(0).max(DISTRIBUTION_RELEASE_DAYS_MAX) })
  .strict();
export const rentalAllotmentSchema = z
  .object({
    fleetId: z.string().uuid(),
    startDate: dateStr,
    endDate: dateStr,
    vehicles: z.number().int().min(1).max(200),
    releaseDays: z.number().int().min(0).max(DISTRIBUTION_RELEASE_DAYS_MAX),
  })
  .strict()
  .refine((v) => v.endDate >= v.startDate, { message: 'The last day must be on or after the first', path: ['endDate'] })
  .refine((v) => v.endDate <= addDays(v.startDate, 365), { message: 'An allotment covers at most a year', path: ['endDate'] });

/**
 * Places an allotment can keep on a departure: capacity, less what is sold or held to anyone but this distributor,
 * less what other distributors' allotments still keep. The distributor's own sales come out of its allotment.
 */
async function tourRoomFor(tx: Tx, departureId: string, agencyId: string) {
  const [dep] = await tx.select().from(schema.tourDepartures).where(eq(schema.tourDepartures.id, departureId)).for('update');
  if (!dep) throw new AppError('NOT_FOUND', 'Departure not found');
  const now = new Date();
  const [others] = await tx
    .select({ n: sql<number>`coalesce(sum(${schema.tourAllocations.places}), 0)::int` })
    .from(schema.tourAllocations)
    .where(
      and(
        eq(schema.tourAllocations.departureId, departureId),
        or(isNull(schema.tourAllocations.agencyId), ne(schema.tourAllocations.agencyId, agencyId)),
        or(eq(schema.tourAllocations.status, 'CONFIRMED'), and(eq(schema.tourAllocations.status, 'HELD'), sql`${schema.tourAllocations.heldUntil} > ${now}`)),
      ),
    );
  const kept = (await protectedTourPlaces(tx, [departureId], agencyId, now)).get(departureId) ?? 0;
  return { dep, room: Math.max(0, dep.capacity - Number(others?.n ?? 0) - kept) };
}

export async function addTourAllotment(agreementId: string, input: z.infer<typeof tourAllotmentSchema>, staffId: string) {
  const g = await agreementRow(agreementId);
  openForAllotments(g, 'TOUR');
  return db().transaction(async (tx) => {
    const { dep, room } = await tourRoomFor(tx, input.departureId, g.agencyId);
    if (dep.status !== 'OPEN') throw new AppError('CONFLICT', 'This departure isn’t open for sale.');
    if (dep.departureDate <= nepalToday()) throw new AppError('VALIDATION_ERROR', 'This departure has already left.');
    if (input.places > room) throw new AppError('CONFLICT', `Only ${room} place${room === 1 ? '' : 's'} can be kept on this departure.`, { room });
    try {
      const [a] = await tx.insert(TA).values({ agreementId, departureId: dep.id, places: input.places, releaseDays: input.releaseDays, createdBy: staffId }).returning();
      return a;
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 'This agreement already has an allotment on this departure. Change that one.');
      throw e;
    }
  });
}

export async function updateTourAllotment(agreementId: string, id: string, input: { places: number; releaseDays: number }) {
  const g = await agreementRow(agreementId);
  openForAllotments(g, 'TOUR');
  return db().transaction(async (tx) => {
    const [a] = await tx.select().from(TA).where(and(eq(TA.id, id), eq(TA.agreementId, agreementId)));
    if (!a) throw new AppError('NOT_FOUND', 'Allotment not found');
    const { room } = await tourRoomFor(tx, a.departureId, g.agencyId);
    if (input.places > room) throw new AppError('CONFLICT', `Only ${room} place${room === 1 ? '' : 's'} can be kept on this departure.`, { room });
    const [u] = await tx.update(TA).set({ places: input.places, releaseDays: input.releaseDays, updatedAt: new Date() }).where(eq(TA.id, id)).returning();
    return { row: u, before: a };
  });
}

export async function removeTourAllotment(agreementId: string, id: string) {
  const [a] = await db()
    .delete(TA)
    .where(and(eq(TA.id, id), eq(TA.agreementId, agreementId)))
    .returning();
  if (!a) throw new AppError('NOT_FOUND', 'Allotment not found');
  return a;
}

/**
 * Vehicles a day a new rental allotment can take: on the busiest day of its range, the fleet less what is booked by
 * anyone but this distributor and what other distributors' allotments keep.
 */
async function rentalRoomFor(tx: Tx, fleetId: string, start: string, end: string, agencyId: string, exceptId: string | null) {
  const [f] = await tx.select().from(schema.rentalFleet).where(eq(schema.rentalFleet.id, fleetId)).for('update');
  if (!f) throw new AppError('NOT_FOUND', 'Vehicle category not found');
  const [booked, kept] = await Promise.all([
    tx
      .select({ s: schema.rentalAllocations.startDate, e: schema.rentalAllocations.endDate })
      .from(schema.rentalAllocations)
      .where(
        and(
          eq(schema.rentalAllocations.fleetId, fleetId),
          eq(schema.rentalAllocations.status, 'CONFIRMED'),
          lte(schema.rentalAllocations.startDate, end),
          gte(schema.rentalAllocations.endDate, start),
          or(isNull(schema.rentalAllocations.agencyId), ne(schema.rentalAllocations.agencyId, agencyId)),
        ),
      ),
    tx
      .select({ id: RA.id, s: RA.startDate, e: RA.endDate, vehicles: RA.vehicles })
      .from(RA)
      .innerJoin(G, eq(G.id, RA.agreementId))
      .where(and(eq(RA.fleetId, fleetId), lte(RA.startDate, end), gte(RA.endDate, start), ne(G.status, 'ENDED'))),
  ]);
  let worst = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const used = booked.filter((b) => b.s <= d && b.e >= d).length;
    // Other agreements' allotments (and this agreement's others) count in full: they may still be used.
    const others = kept.filter((k) => k.id !== exceptId && k.s <= d && k.e >= d).reduce((n, k) => n + k.vehicles, 0);
    worst = Math.max(worst, used + others);
  }
  return { f, room: Math.max(0, f.vehicles - worst) };
}

export async function addRentalAllotment(agreementId: string, input: z.infer<typeof rentalAllotmentSchema>, staffId: string) {
  const g = await agreementRow(agreementId);
  openForAllotments(g, 'RENTAL');
  if (input.endDate < nepalToday()) throw new AppError('VALIDATION_ERROR', 'These dates have passed.');
  return db().transaction(async (tx) => {
    const { f, room } = await rentalRoomFor(tx, input.fleetId, input.startDate, input.endDate, g.agencyId, null);
    const [p] = await tx.select().from(schema.rentalPartners).where(eq(schema.rentalPartners.id, f.partnerId));
    if (!f.active || p?.status !== 'ACTIVE') throw new AppError('CONFLICT', 'This vehicle category isn’t on sale.');
    if (input.vehicles > room) throw new AppError('CONFLICT', `Only ${room} vehicle${room === 1 ? '' : 's'} a day can be kept on these dates.`, { room });
    const [a] = await tx.insert(RA).values({ agreementId, fleetId: f.id, startDate: input.startDate, endDate: input.endDate, vehicles: input.vehicles, releaseDays: input.releaseDays, createdBy: staffId }).returning();
    return a;
  });
}

export async function updateRentalAllotment(agreementId: string, id: string, input: { vehicles: number; releaseDays: number }) {
  const g = await agreementRow(agreementId);
  openForAllotments(g, 'RENTAL');
  return db().transaction(async (tx) => {
    const [a] = await tx.select().from(RA).where(and(eq(RA.id, id), eq(RA.agreementId, agreementId)));
    if (!a) throw new AppError('NOT_FOUND', 'Allotment not found');
    const { room } = await rentalRoomFor(tx, a.fleetId, a.startDate, a.endDate, g.agencyId, a.id);
    if (input.vehicles > room) throw new AppError('CONFLICT', `Only ${room} vehicle${room === 1 ? '' : 's'} a day can be kept on these dates.`, { room });
    const [u] = await tx.update(RA).set({ vehicles: input.vehicles, releaseDays: input.releaseDays, updatedAt: new Date() }).where(eq(RA.id, id)).returning();
    return { row: u, before: a };
  });
}

export async function removeRentalAllotment(agreementId: string, id: string) {
  const [a] = await db()
    .delete(RA)
    .where(and(eq(RA.id, id), eq(RA.agreementId, agreementId)))
    .returning();
  if (!a) throw new AppError('NOT_FOUND', 'Allotment not found');
  return a;
}

/** An agreement's allotments with what the distributor has used of each. Past departures and ranges are left out. */
export async function allotmentsOf(g: AgreementRow): Promise<{ tours: TourAllotmentView[]; rentals: RentalAllotmentView[] }> {
  const today = nepalToday();
  const [tours, rentals] = await Promise.all([
    db()
      .select({ a: TA, d: schema.tourDepartures, p: { code: schema.tourPackages.code, title: schema.tourPackages.title } })
      .from(TA)
      .innerJoin(schema.tourDepartures, eq(schema.tourDepartures.id, TA.departureId))
      .innerJoin(schema.tourPackages, eq(schema.tourPackages.id, schema.tourDepartures.packageId))
      .where(and(eq(TA.agreementId, g.id), gte(schema.tourDepartures.departureDate, today)))
      .orderBy(asc(schema.tourDepartures.departureDate)),
    db()
      .select({ a: RA, f: schema.rentalFleet, partner: schema.rentalPartners.name })
      .from(RA)
      .innerJoin(schema.rentalFleet, eq(schema.rentalFleet.id, RA.fleetId))
      .innerJoin(schema.rentalPartners, eq(schema.rentalPartners.id, schema.rentalFleet.partnerId))
      .where(and(eq(RA.agreementId, g.id), gte(RA.endDate, today)))
      .orderBy(asc(RA.startDate)),
  ]);
  const use = await tourAllotmentUse(
    tours.map((t) => t.d.id),
    g.agencyId,
  );
  return {
    tours: tours.map(({ a, d, p }) => {
      const releaseDate = releaseDateOf(d.departureDate, a.releaseDays);
      return {
        id: a.id,
        departureId: d.id,
        packageCode: p.code,
        packageTitle: p.title,
        departureDate: d.departureDate,
        startTime: d.startTime,
        places: a.places,
        used: use.get(`${d.id}:${g.agencyId}`) ?? 0,
        releaseDays: a.releaseDays,
        releaseDate,
        released: today >= releaseDate,
      };
    }),
    rentals: await Promise.all(
      rentals.map(async ({ a, f, partner }) => ({
        id: a.id,
        fleetId: f.id,
        partnerName: partner,
        category: f.category,
        vehicle: f.vehicle,
        startDate: a.startDate,
        endDate: a.endDate,
        vehicles: a.vehicles,
        used: await rentalAllotmentUse(f.id, a.startDate, a.endDate, g.agencyId),
        releaseDays: a.releaseDays,
      })),
    ),
  };
}

/** What can be kept for a distributor: upcoming open departures and fleets on sale (Operations' pickers). */
export async function distributableInventory() {
  const today = nepalToday();
  const [departures, fleets] = await Promise.all([
    db()
      .select({ id: schema.tourDepartures.id, date: schema.tourDepartures.departureDate, startTime: schema.tourDepartures.startTime, capacity: schema.tourDepartures.capacity, code: schema.tourPackages.code, title: schema.tourPackages.title })
      .from(schema.tourDepartures)
      .innerJoin(schema.tourPackages, eq(schema.tourPackages.id, schema.tourDepartures.packageId))
      .where(and(eq(schema.tourDepartures.status, 'OPEN'), eq(schema.tourPackages.status, 'PUBLISHED'), sql`${schema.tourDepartures.departureDate} > ${today}`))
      .orderBy(asc(schema.tourDepartures.departureDate), asc(schema.tourPackages.title))
      .limit(500),
    db()
      .select({ id: schema.rentalFleet.id, category: schema.rentalFleet.category, vehicle: schema.rentalFleet.vehicle, vehicles: schema.rentalFleet.vehicles, partner: schema.rentalPartners.name })
      .from(schema.rentalFleet)
      .innerJoin(schema.rentalPartners, eq(schema.rentalPartners.id, schema.rentalFleet.partnerId))
      .where(and(eq(schema.rentalFleet.active, true), eq(schema.rentalPartners.status, 'ACTIVE')))
      .orderBy(asc(schema.rentalPartners.name), asc(schema.rentalFleet.category)),
  ]);
  return { departures, fleets };
}
