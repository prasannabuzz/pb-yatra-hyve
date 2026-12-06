import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  PRODUCT_LIFECYCLES,
  RENTAL_CATEGORIES,
  RENTAL_CATEGORY_DEFAULTS,
  RENTAL_PARTNER_STATUSES,
  STATUS_LABELS,
  addDays,
  rentalPlace,
  type BookingStatus,
  type RentalCategory,
  type RentalFleetAdmin,
  type RentalKind,
  type RentalManifestRow,
  type RentalPartnerAdmin,
  type RentalPartnerStatus,
} from '@yatrahyve/shared';
import type { Env } from '../../config/env';
import { db, schema, type Db } from '../../db/client';
import { AppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { notifyRentalDriver } from '../notifications/booking-events';

/**
 * Operations (6.7): rental partners without an API, their fleets by vehicle category with rates, the manifest of
 * upcoming rentals, and the driver assignment. A fleet with upcoming bookings can't be removed or cut below them (set
 * it inactive to stop new bookings); rates change new bookings only.
 */

const P = schema.rentalPartners;
const F = schema.rentalFleet;
const A = schema.rentalAllocations;
const R = schema.bookingRentals;

const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(max).nullish().transform((v) => v ?? null));
const money = z.coerce.number().positive().max(1_000_000);
const lines = z.array(z.string().trim().min(1).max(160)).max(12);

export const rentalFleetSchema = z
  .object({
    category: z.enum(RENTAL_CATEGORIES),
    vehicle: text(120),
    seats: z.coerce.number().int().min(1).max(50),
    bags: z.coerce.number().int().min(0).max(60),
    airCon: z.boolean().default(true),
    vehicles: z.coerce.number().int().min(0).max(200),
    dayRate: money,
    kmPerDay: z.coerce.number().int().min(0).max(1000),
    extraKmRate: z.coerce.number().min(0).max(10_000),
    perKmRate: money,
    minTransferFare: money,
    nightAllowance: z.coerce.number().min(0).max(100_000).default(0),
    active: z.boolean().default(true),
  })
  .strict();

export const rentalPartnerSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{2,39}$/, 'Use 3–40 capital letters, digits and dashes'),
    name: text(120),
    phone: optText(40),
    email: z.preprocess((v) => (v === '' ? null : v), z.string().trim().toLowerCase().email().max(120).nullable()).default(null),
    places: z
      .array(z.string().trim().toUpperCase())
      .min(1, 'Choose where the partner picks up from')
      .max(20)
      .refine((a) => a.every((c) => !!rentalPlace(c)), 'Choose places from the list')
      .transform((a) => [...new Set(a)]),
    driverHoursPerDay: z.coerce.number().int().min(4).max(16).default(10),
    driverNote: optText(300),
    inclusions: lines,
    exclusions: lines,
    cancelFreeHours: z.coerce.number().int().min(0).max(720),
    cancelChargePercent: z.coerce.number().int().min(0).max(100),
    fleet: z
      .array(rentalFleetSchema)
      .max(RENTAL_CATEGORIES.length)
      .refine((f) => new Set(f.map((x) => x.category)).size === f.length, 'One row per vehicle category'),
  })
  .strict();
export type RentalPartnerIn = z.infer<typeof rentalPartnerSchema>;

/** Upcoming confirmed vehicles per fleet (ending today or later). */
async function upcomingByFleet(fleetIds: string[]): Promise<Map<string, number>> {
  if (!fleetIds.length) return new Map();
  const rows = await db()
    .select({ id: A.fleetId, n: sql<number>`count(*)::int` })
    .from(A)
    .where(and(inArray(A.fleetId, fleetIds), eq(A.status, 'CONFIRMED'), gte(A.endDate, nepalToday())))
    .groupBy(A.fleetId);
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

function partnerAdmin(p: typeof P.$inferSelect, fleet: (typeof F.$inferSelect)[], upcoming: Map<string, number>): RentalPartnerAdmin {
  const rows: RentalFleetAdmin[] = fleet
    .filter((f) => f.partnerId === p.id)
    .sort((a, b) => RENTAL_CATEGORIES.indexOf(a.category as RentalCategory) - RENTAL_CATEGORIES.indexOf(b.category as RentalCategory))
    .map((f) => ({
      id: f.id,
      category: f.category as RentalCategory,
      vehicle: f.vehicle,
      seats: f.seats,
      bags: f.bags,
      airCon: f.airCon,
      vehicles: f.vehicles,
      dayRate: f.dayRate,
      kmPerDay: f.kmPerDay,
      extraKmRate: f.extraKmRate,
      perKmRate: f.perKmRate,
      minTransferFare: f.minTransferFare,
      nightAllowance: f.nightAllowance,
      active: f.active,
      upcoming: upcoming.get(f.id) ?? 0,
    }));
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    phone: p.phone,
    email: p.email,
    places: p.places as string[],
    driverHoursPerDay: p.driverHoursPerDay,
    driverNote: p.driverNote,
    inclusions: p.inclusions as string[],
    exclusions: p.exclusions as string[],
    cancelFreeHours: p.cancelFreeHours,
    cancelChargePercent: p.cancelChargePercent,
    status: p.status as RentalPartnerStatus,
    sample: p.sample,
    fleet: rows,
    upcomingBookings: rows.reduce((n, f) => n + f.upcoming, 0),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export async function listRentalPartners(): Promise<RentalPartnerAdmin[]> {
  const partners = await db().select().from(P).orderBy(asc(P.name));
  const fleet = partners.length ? await db().select().from(F).where(inArray(F.partnerId, partners.map((p) => p.id))) : [];
  const upcoming = await upcomingByFleet(fleet.map((f) => f.id));
  return partners.map((p) => partnerAdmin(p, fleet, upcoming));
}

export async function getRentalPartner(id: string): Promise<RentalPartnerAdmin> {
  const [p] = /^[0-9a-f-]{36}$/i.test(id) ? await db().select().from(P).where(eq(P.id, id)) : [];
  if (!p) throw new AppError('NOT_FOUND', 'Rental partner not found');
  const fleet = await db().select().from(F).where(eq(F.partnerId, p.id));
  return partnerAdmin(p, fleet, await upcomingByFleet(fleet.map((f) => f.id)));
}

const partnerColumns = (i: RentalPartnerIn) => ({
  code: i.code,
  name: i.name,
  phone: i.phone,
  email: i.email,
  places: i.places,
  driverHoursPerDay: i.driverHoursPerDay,
  driverNote: i.driverNote,
  inclusions: i.inclusions,
  exclusions: i.exclusions,
  cancelFreeHours: i.cancelFreeHours,
  cancelChargePercent: i.cancelChargePercent,
});
const fleetColumns = (f: z.infer<typeof rentalFleetSchema>) => ({ ...f });

function checkFleet(i: RentalPartnerIn) {
  for (const f of i.fleet) {
    if (f.seats > RENTAL_CATEGORY_DEFAULTS[f.category].seats * 2) throw new AppError('VALIDATION_ERROR', `${f.vehicle}: too many seats for this category.`);
  }
}

export async function createRentalPartner(input: RentalPartnerIn, staffId: string): Promise<RentalPartnerAdmin> {
  checkFleet(input);
  try {
    const id = await db().transaction(async (tx) => {
      const [p] = await tx.insert(P).values({ ...partnerColumns(input), status: 'ACTIVE', createdBy: staffId, updatedBy: staffId }).returning({ id: P.id });
      for (const f of input.fleet) await tx.insert(F).values({ partnerId: p.id, ...fleetColumns(f) });
      return p.id;
    });
    return getRentalPartner(id);
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError('CONFLICT', `A partner with code ${input.code} already exists.`);
    throw e;
  }
}

/**
 * Update a partner and its fleet. A category left out is removed, or, when it has upcoming bookings, refused (set it
 * inactive instead). The number of vehicles can't go below the vehicles booked on any upcoming day.
 */
export async function updateRentalPartner(id: string, input: RentalPartnerIn, staffId: string): Promise<RentalPartnerAdmin> {
  checkFleet(input);
  const current = await getRentalPartner(id);
  for (const f of current.fleet) {
    const next = input.fleet.find((x) => x.category === f.category);
    if (!next && f.upcoming > 0) throw new AppError('CONFLICT', `${f.vehicle} has ${f.upcoming} upcoming booking${f.upcoming === 1 ? '' : 's'}: set it inactive instead of removing it.`);
    if (next && next.vehicles < f.vehicles && f.upcoming > 0) {
      const [peak] = await db()
        .select({ n: sql<number>`coalesce(max(c), 0)::int` })
        .from(sql`(select d::date as day, count(*) as c from ${A}, generate_series(${A.startDate}, ${A.endDate}, interval '1 day') d where ${A.fleetId} = ${f.id} and ${A.status} = 'CONFIRMED' and ${A.endDate} >= ${nepalToday()} group by d) x`);
      if (next.vehicles < Number(peak?.n ?? 0)) throw new AppError('CONFLICT', `${f.vehicle}: ${peak.n} vehicles are already booked on one day; keep at least that many.`);
    }
  }
  try {
    await db().transaction(async (tx) => {
      await tx.update(P).set({ ...partnerColumns(input), updatedBy: staffId, updatedAt: new Date() }).where(eq(P.id, id));
      for (const f of input.fleet) {
        const existing = current.fleet.find((x) => x.category === f.category);
        if (existing) await tx.update(F).set({ ...fleetColumns(f), updatedAt: new Date() }).where(eq(F.id, existing.id));
        else await tx.insert(F).values({ partnerId: id, ...fleetColumns(f) });
      }
      for (const f of current.fleet) {
        if (input.fleet.some((x) => x.category === f.category)) continue;
        const [used] = await tx.select({ n: sql<number>`count(*)::int` }).from(A).where(eq(A.fleetId, f.id));
        // Past bookings keep their fleet row: it is only taken off sale.
        if (Number(used?.n ?? 0) > 0) await tx.update(F).set({ active: false, updatedAt: new Date() }).where(eq(F.id, f.id));
        else await tx.delete(F).where(eq(F.id, f.id));
      }
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError('CONFLICT', `A partner with code ${input.code} already exists.`);
    throw e;
  }
  return getRentalPartner(id);
}

export async function setRentalPartnerStatus(id: string, status: RentalPartnerStatus, staffId: string): Promise<RentalPartnerAdmin> {
  const p = await getRentalPartner(id);
  await db().update(P).set({ status, updatedBy: staffId, updatedAt: new Date() }).where(eq(P.id, p.id));
  return { ...p, status };
}

export const rentalPartnerStatusSchema = z.object({ status: z.enum(RENTAL_PARTNER_STATUSES) }).strict();

// ---------------------------------------------------------------- manifest and drivers

export const rentalManifestSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    partner: z.string().trim().max(120).optional(),
  })
  .strict();

/** Rentals picking up between two days (default: today and the next 7), with their passengers and drivers. */
export async function rentalManifest(f: z.infer<typeof rentalManifestSchema>): Promise<{ from: string; to: string; rows: RentalManifestRow[] }> {
  const from = f.from ?? nepalToday();
  const to = f.to ?? addDays(from, 7);
  if (to < from) throw new AppError('VALIDATION_ERROR', 'The end date is before the start date');
  const live = ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED', 'TICKETING_FAILED', 'CANCELLATION_REQUESTED'];
  const rows = await db()
    .select({ b: schema.bookings, r: R })
    .from(R)
    .innerJoin(schema.bookings, eq(schema.bookings.id, R.bookingId))
    .where(and(gte(R.pickupDate, from), lte(R.pickupDate, to), inArray(schema.bookings.status, live), f.partner ? eq(R.partnerName, f.partner) : undefined))
    .orderBy(asc(R.pickupDate), asc(R.pickupTime));
  const ids = rows.map((x) => x.b.id);
  const leads = ids.length ? await db().select().from(schema.bookingPassengers).where(and(inArray(schema.bookingPassengers.bookingId, ids), eq(schema.bookingPassengers.position, 0))) : [];
  const name = (c: string) => rentalPlace(c)?.name ?? c;
  return {
    from,
    to,
    rows: rows.map(({ b, r }) => {
      const lead = leads.find((p) => p.bookingId === b.id);
      return {
        reference: b.reference,
        partnerName: r.partnerName,
        vehicle: r.vehicle,
        pickupAddress: r.pickupAddress,
        flightNumber: r.flightNumber,
        sample: r.sample,
        testInventory: r.testInventory,
        status: b.status,
        statusLabel: PRODUCT_LIFECYCLES.RENTAL.labels[b.status as BookingStatus] ?? STATUS_LABELS[b.status as BookingStatus] ?? b.status,
        category: r.category as RentalCategory,
        kind: r.kind as RentalKind,
        pickupDate: r.pickupDate,
        pickupTime: r.pickupTime,
        endDate: r.endDate,
        pickup: name(r.pickup),
        dropoff: name(r.dropoff),
        leadTraveller: lead ? `${lead.title} ${lead.firstName} ${lead.lastName}` : b.contactName,
        phone: b.contactPhone,
        passengers: r.passengers,
        driver: r.driverName || r.driverPhone || r.vehicleNumber ? { name: r.driverName, phone: r.driverPhone, vehicleNumber: r.vehicleNumber } : null,
      };
    }),
  };
}

export const rentalDriverSchema = z
  .object({
    name: text(120),
    phone: z
      .string()
      .trim()
      .transform((s) => s.replace(/[\s-]/g, ''))
      .refine((s) => /^\+?\d{7,15}$/.test(s), 'Use a phone number such as +9779800000000'),
    vehicleNumber: z.string().trim().toUpperCase().min(2).max(40),
    /** Tell the customer by email (and SMS when connected). */
    notify: z.boolean().default(true),
  })
  .strict();

/**
 * Record the driver and vehicle the rental company is sending (a partner without an API tells Operations). The
 * customer is told, and the voucher shows them. Allowed while the rental is confirmed and the pickup day hasn't passed.
 */
export async function assignRentalDriver(reference: string, input: z.infer<typeof rentalDriverSchema>, staffId: string) {
  const [row] = await db().select({ b: schema.bookings, r: R }).from(R).innerJoin(schema.bookings, eq(schema.bookings.id, R.bookingId)).where(eq(schema.bookings.reference, reference.toUpperCase()));
  if (!row) throw new AppError('NOT_FOUND', 'Rental booking not found');
  const { b, r } = row;
  if (b.status !== 'TICKETED') throw new AppError('CONFLICT', 'A driver can be assigned only to a confirmed rental.');
  if (r.endDate < nepalToday()) throw new AppError('CONFLICT', 'This rental has already ended.');
  const at = new Date();
  await db().transaction(async (tx) => {
    await tx.update(R).set({ driverName: input.name, driverPhone: input.phone, vehicleNumber: input.vehicleNumber, driverAssignedAt: at, updatedAt: at }).where(eq(R.bookingId, b.id));
    // The own-fleet ledger keeps the driver too (a partner on our managed fleets).
    await tx.update(A).set({ driverName: input.name, driverPhone: input.phone, vehicleNumber: input.vehicleNumber, updatedAt: at }).where(eq(A.reference, b.providerTransactionId));
    // On the booking timeline, as a staff note (append-only).
    await tx.insert(schema.bookingNotes).values({ bookingId: b.id, staffId, body: `Driver assigned: ${input.name}, vehicle ${input.vehicleNumber}${r.driverName ? ` (was ${r.driverName})` : ''}${input.notify ? '. Customer told.' : '. Customer not told.'}` });
    if (input.notify) await notifyRentalDriver(tx, b.id, at);
  });
  return { reference: b.reference, driver: { name: input.name, phone: input.phone, vehicleNumber: input.vehicleNumber }, notified: input.notify };
}

// ---------------------------------------------------------------- sample data

const SAMPLE_INCLUSIONS = ['Vehicle and driver', 'Fuel', 'Driver’s food and lodging on overnight trips'];
const SAMPLE_EXCLUSIONS = ['Parking and entry fees', 'Highway and city tolls', 'National park and conservation area vehicle permits'];
const SAMPLES: (RentalPartnerIn & { fleet: z.infer<typeof rentalFleetSchema>[] })[] = [
  {
    code: 'SAMPLE-VALLEY',
    name: 'Sample Valley Cabs',
    phone: null,
    email: null,
    places: ['KTM-CITY', 'KTM-AIRPORT', 'BHAKTAPUR'],
    driverHoursPerDay: 10,
    driverNote: 'Sample partner: no real vehicle is sent.',
    inclusions: SAMPLE_INCLUSIONS,
    exclusions: SAMPLE_EXCLUSIONS,
    cancelFreeHours: 24,
    cancelChargePercent: 50,
    fleet: [
      { category: 'SEDAN', vehicle: 'Toyota Corolla or similar', seats: 3, bags: 2, airCon: true, vehicles: 4, dayRate: 4200, kmPerDay: 150, extraKmRate: 30, perKmRate: 42, minTransferFare: 1000, nightAllowance: 1000, active: true },
      { category: 'SUV', vehicle: 'Mahindra Scorpio or similar', seats: 6, bags: 4, airCon: true, vehicles: 3, dayRate: 7000, kmPerDay: 150, extraKmRate: 45, perKmRate: 60, minTransferFare: 1800, nightAllowance: 1000, active: true },
      { category: 'VAN', vehicle: 'Toyota Hiace or similar', seats: 10, bags: 8, airCon: true, vehicles: 2, dayRate: 8500, kmPerDay: 150, extraKmRate: 55, perKmRate: 75, minTransferFare: 2300, nightAllowance: 1200, active: true },
    ],
  },
  {
    code: 'SAMPLE-LAKESIDE',
    name: 'Sample Lakeside Rides',
    phone: null,
    email: null,
    places: ['PKR-CITY', 'PKR-AIRPORT'],
    driverHoursPerDay: 10,
    driverNote: 'Sample partner: no real vehicle is sent.',
    inclusions: SAMPLE_INCLUSIONS,
    exclusions: SAMPLE_EXCLUSIONS,
    cancelFreeHours: 48,
    cancelChargePercent: 30,
    fleet: [
      { category: 'SEDAN', vehicle: 'Hyundai i20 or similar', seats: 3, bags: 2, airCon: true, vehicles: 3, dayRate: 4000, kmPerDay: 150, extraKmRate: 30, perKmRate: 40, minTransferFare: 900, nightAllowance: 1000, active: true },
      { category: 'MINIBUS', vehicle: 'Toyota Coaster or similar', seats: 20, bags: 15, airCon: true, vehicles: 1, dayRate: 13500, kmPerDay: 150, extraKmRate: 80, perKmRate: 115, minTransferFare: 3800, nightAllowance: 1500, active: true },
    ],
  },
];

/**
 * Sample partners and fleets on an empty database outside production (`RENTALS_SAMPLE_DATA`). They are marked as
 * samples everywhere they appear (and on the voucher), so a test booking is never mistaken for a real vehicle.
 */
export async function ensureRentalSamples(env: Env, d: Db = db()): Promise<number> {
  if (env.NODE_ENV === 'production' || !env.RENTALS_SAMPLE_DATA) return 0;
  const [{ n }] = await d.select({ n: sql<number>`count(*)::int` }).from(P);
  if (Number(n) > 0) return 0;
  for (const s of SAMPLES) {
    const { fleet, ...partner } = s;
    const [p] = await d.insert(P).values({ ...partnerColumns({ ...partner, fleet }), status: 'ACTIVE', sample: true }).returning({ id: P.id });
    for (const f of fleet) await d.insert(F).values({ partnerId: p.id, ...fleetColumns(f) });
  }
  logger.info({ partners: SAMPLES.length }, 'Sample rental partners created (not production)');
  return SAMPLES.length;
}
