import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  MAX_TOUR_TRAVELLERS,
  STATUS_LABELS,
  PRODUCT_LIFECYCLES,
  TOUR_CATEGORIES,
  TOUR_DIFFICULTIES,
  TOUR_OPERATOR_KINDS,
  addDays,
  type BookingStatus,
  type TourDepartureAdmin,
  type TourDepartureStatus,
  type TourItineraryDay,
  type TourPackageAdmin,
  type TourPackageInput,
  type TourPackageStatus,
} from '@yatrahyve/shared';
import type { Env } from '../../config/env';
import { db, schema, type Db } from '../../db/client';
import { AppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { nepalToday } from './tours.service';

/**
 * Operations (6.5): tour packages and their departures. A package is edited as a draft, put on sale (PUBLISHED) and
 * archived when it is no longer sold; a departure is opened, closed to new bookings or cancelled. Capacity can't go
 * below the places already sold, prices change new bookings only, and a departure with live bookings can't be cancelled
 * here (Operations cancels or moves its bookings first).
 */

const P = schema.tourPackages;
const D = schema.tourDepartures;
const A = schema.tourAllocations;
const T = schema.bookingTours;

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(max).nullish().transform((v) => v ?? null));
const money = z.coerce.number().positive().max(10_000_000);
const optMoney = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(10_000_000).nullable());
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the form YYYY-MM-DD');

export const tourPackageSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{2,39}$/, 'Use 3–40 capital letters, digits and dashes'),
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and single dashes').max(120),
    title: text(160),
    category: z.enum(TOUR_CATEGORIES),
    destination: text(80),
    region: optText(80),
    country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).default('NP'),
    durationDays: z.coerce.number().int().min(1).max(60),
    durationHours: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(1).max(24).nullable()).default(null),
    difficulty: z.enum(TOUR_DIFFICULTIES).nullable().default(null),
    summary: text(400),
    operatorKind: z.enum(TOUR_OPERATOR_KINDS),
    operatorName: text(120),
    operatorPhone: optText(40),
    operatorEmail: z.preprocess((v) => (v === '' ? null : v), z.string().trim().toLowerCase().email().max(120).nullable()).default(null),
    meetingPoint: text(300),
    startTime: TIME,
    minAge: z.coerce.number().int().min(0).max(80).default(0),
    maxTravellers: z.coerce.number().int().min(1).max(MAX_TOUR_TRAVELLERS).default(MAX_TOUR_TRAVELLERS),
    itinerary: z
      .array(z.object({ day: z.coerce.number().int().min(1).max(60), title: text(120), description: text(1500), overnight: optText(120), meals: optText(120) }).strict())
      .min(1, 'Add at least one itinerary entry')
      .max(60),
    inclusions: z.array(text(200)).max(30).default([]),
    exclusions: z.array(text(200)).max(30).default([]),
    guideAvailable: z.boolean().default(false),
    guidePrice: optMoney.default(null),
    guideNote: optText(300),
    cancelFreeDays: z.coerce.number().int().min(0).max(90),
    cancelChargePercent: z.coerce.number().int().min(0).max(100),
  })
  .strict()
  .refine((p) => !p.guideAvailable || (p.guidePrice ?? 0) > 0, { path: ['guidePrice'], message: 'Set the guide’s price' })
  .refine((p) => !p.durationHours || p.durationDays === 1, { path: ['durationHours'], message: 'An activity of a few hours lasts one day' })
  .refine((p) => p.itinerary.every((d) => d.day <= p.durationDays), { path: ['itinerary'], message: 'An itinerary day is past the end of the tour' });

export const tourDepartureSchema = z
  .object({
    departureDate: DATE,
    startTime: TIME,
    capacity: z.coerce.number().int().min(1).max(500),
    adultPrice: money,
    childPrice: optMoney.default(null),
    groupMinSize: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(2).max(MAX_TOUR_TRAVELLERS).nullable()).default(null),
    groupAdultPrice: optMoney.default(null),
    note: optText(300),
  })
  .strict()
  .refine((d) => (d.groupMinSize === null) === (d.groupAdultPrice === null), { path: ['groupAdultPrice'], message: 'Set both the group size and the group price, or neither' })
  .refine((d) => d.groupAdultPrice === null || d.groupAdultPrice < d.adultPrice, { path: ['groupAdultPrice'], message: 'The group price should be below the adult price' });

// ---------------------------------------------------------------- views

const inputOf = (p: typeof P.$inferSelect): TourPackageInput => ({
  code: p.code,
  slug: p.slug,
  title: p.title,
  category: p.category as TourPackageInput['category'],
  destination: p.destination,
  region: p.region,
  country: p.country,
  durationDays: p.durationDays,
  durationHours: p.durationHours,
  difficulty: p.difficulty as TourPackageInput['difficulty'],
  summary: p.summary,
  operatorKind: p.operatorKind as TourPackageInput['operatorKind'],
  operatorName: p.operatorName,
  operatorPhone: p.operatorPhone,
  operatorEmail: p.operatorEmail,
  meetingPoint: p.meetingPoint,
  startTime: p.startTime,
  minAge: p.minAge,
  maxTravellers: p.maxTravellers,
  itinerary: p.itinerary as TourItineraryDay[],
  inclusions: p.inclusions as string[],
  exclusions: p.exclusions as string[],
  guideAvailable: p.guideAvailable,
  guidePrice: p.guidePrice,
  guideNote: p.guideNote,
  cancelFreeDays: p.cancelFreeDays,
  cancelChargePercent: p.cancelChargePercent,
});

async function cmsCodes(): Promise<Set<string>> {
  const rows = await db()
    .select({ code: sql<string>`upper(${schema.cmsEntries.publishedData}->>'packageCode')` })
    .from(schema.cmsEntries)
    .where(and(eq(schema.cmsEntries.type, 'tour'), sql`${schema.cmsEntries.publishedData} is not null`));
  return new Set(rows.map((r) => r.code).filter(Boolean));
}

function adminView(p: typeof P.$inferSelect, upcoming: number, content: Set<string>): TourPackageAdmin {
  return { ...inputOf(p), id: p.id, status: p.status as TourPackageStatus, sample: p.sample, upcomingDepartures: upcoming, hasContent: content.has(p.code), createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString() };
}

export async function listTourPackages(f: { status?: TourPackageStatus }): Promise<TourPackageAdmin[]> {
  const rows = await db()
    .select()
    .from(P)
    .where(f.status ? eq(P.status, f.status) : undefined)
    .orderBy(asc(P.title));
  const [counts, content] = await Promise.all([
    rows.length
      ? db()
          .select({ id: D.packageId, n: sql<number>`count(*)::int` })
          .from(D)
          .where(and(inArray(D.packageId, rows.map((r) => r.id)), gte(D.departureDate, nepalToday()), eq(D.status, 'OPEN')))
          .groupBy(D.packageId)
      : [],
    cmsCodes(),
  ]);
  return rows.map((r) => adminView(r, Number(counts.find((c) => c.id === r.id)?.n ?? 0), content));
}

async function packageRow(id: string) {
  const [p] = /^[0-9a-f-]{36}$/i.test(id) ? await db().select().from(P).where(eq(P.id, id)) : [];
  if (!p) throw new AppError('NOT_FOUND', 'Tour package not found');
  return p;
}

/** Places sold (confirmed) and on hold per departure, and its live bookings. */
async function usage(departureIds: string[]) {
  const now = new Date();
  if (!departureIds.length) return new Map<string, { confirmed: number; held: number; bookings: number }>();
  const [alloc, books] = await Promise.all([
    db()
      .select({ id: A.departureId, status: A.status, n: sql<number>`coalesce(sum(${A.places}), 0)::int` })
      .from(A)
      .where(and(inArray(A.departureId, departureIds), sql`(${A.status} = 'CONFIRMED' or (${A.status} = 'HELD' and ${A.heldUntil} > ${now}))`))
      .groupBy(A.departureId, A.status),
    db()
      .select({ id: T.departureId, n: sql<number>`count(*)::int` })
      .from(T)
      .innerJoin(schema.bookings, eq(schema.bookings.id, T.bookingId))
      .where(and(inArray(T.departureId, departureIds), inArray(schema.bookings.status, [...PRODUCT_LIFECYCLES.TOUR.activeStatuses, 'TICKETED', 'CANCELLATION_REQUESTED', 'TICKETING_FAILED'])))
      .groupBy(T.departureId),
  ]);
  const out = new Map<string, { confirmed: number; held: number; bookings: number }>();
  for (const id of departureIds) {
    out.set(id, {
      confirmed: Number(alloc.find((a) => a.id === id && a.status === 'CONFIRMED')?.n ?? 0),
      held: Number(alloc.find((a) => a.id === id && a.status === 'HELD')?.n ?? 0),
      bookings: Number(books.find((b) => b.id === id)?.n ?? 0),
    });
  }
  return out;
}

function departureAdmin(d: typeof D.$inferSelect, u: { confirmed: number; held: number; bookings: number }): TourDepartureAdmin {
  return {
    id: d.id,
    packageId: d.packageId,
    departureDate: d.departureDate,
    startTime: d.startTime,
    capacity: d.capacity,
    adultPrice: d.adultPrice,
    childPrice: d.childPrice,
    groupMinSize: d.groupMinSize,
    groupAdultPrice: d.groupAdultPrice,
    note: d.note,
    status: d.status as TourDepartureStatus,
    confirmed: u.confirmed,
    held: u.held,
    placesLeft: Math.max(0, d.capacity - u.confirmed - u.held),
    bookings: u.bookings,
  };
}

/** A package with its departures (upcoming by default; `past` adds the last 90 days). */
export async function getTourPackage(id: string, opts: { past?: boolean } = {}) {
  const p = await packageRow(id);
  const from = opts.past ? addDays(nepalToday(), -90) : nepalToday();
  const deps = await db()
    .select()
    .from(D)
    .where(and(eq(D.packageId, p.id), gte(D.departureDate, from)))
    .orderBy(asc(D.departureDate), asc(D.startTime));
  const u = await usage(deps.map((d) => d.id));
  const content = await cmsCodes();
  return { package: adminView(p, deps.filter((d) => d.status === 'OPEN').length, content), departures: deps.map((d) => departureAdmin(d, u.get(d.id)!)) };
}

const conflict = (e: unknown) => {
  if (isUniqueViolation(e)) {
    const m = String((e as Error).message ?? '') + String((e as { cause?: Error }).cause?.message ?? '');
    throw new AppError('CONFLICT', /slug/.test(m) ? 'Another package already uses this web address (slug).' : /slot/.test(m) ? 'This package already has a departure at that date and time.' : 'Another package already uses this code.');
  }
  throw e;
};

export async function createTourPackage(input: z.infer<typeof tourPackageSchema>, staffId: string) {
  try {
    const [p] = await db().insert(P).values({ ...input, status: 'DRAFT', createdBy: staffId, updatedBy: staffId }).returning();
    return getTourPackage(p.id);
  } catch (e) {
    return conflict(e);
  }
}

export async function updateTourPackage(id: string, input: z.infer<typeof tourPackageSchema>, staffId: string) {
  const p = await packageRow(id);
  if (p.code !== input.code && (await db().select({ n: sql<number>`count(*)::int` }).from(T).where(eq(T.packageId, p.id)))[0].n > 0) {
    throw new AppError('CONFLICT', 'The code of a package with bookings can’t change (the CMS page and vouchers refer to it).');
  }
  try {
    await db().update(P).set({ ...input, updatedBy: staffId, updatedAt: new Date() }).where(eq(P.id, p.id));
  } catch (e) {
    conflict(e);
  }
  return getTourPackage(p.id);
}

export async function setTourPackageStatus(id: string, status: TourPackageStatus, staffId: string) {
  const p = await packageRow(id);
  await db().update(P).set({ status, updatedBy: staffId, updatedAt: new Date() }).where(eq(P.id, p.id));
  return getTourPackage(p.id);
}

function checkDate(date: string) {
  if (date <= nepalToday()) throw new AppError('VALIDATION_ERROR', 'A departure must be after today.');
}

export async function createDeparture(packageId: string, input: z.infer<typeof tourDepartureSchema>) {
  const p = await packageRow(packageId);
  checkDate(input.departureDate);
  try {
    const [d] = await db().insert(D).values({ ...input, packageId: p.id, status: 'OPEN' }).returning();
    return departureAdmin(d, (await usage([d.id])).get(d.id)!);
  } catch (e) {
    return conflict(e);
  }
}

async function departureRow(id: string) {
  const [d] = /^[0-9a-f-]{36}$/i.test(id) ? await db().select().from(D).where(eq(D.id, id)) : [];
  if (!d) throw new AppError('NOT_FOUND', 'Departure not found');
  return d;
}

/** Changing a departure: prices apply to new bookings; capacity can't go below the places taken. */
export async function updateDeparture(id: string, input: z.infer<typeof tourDepartureSchema>) {
  const d = await departureRow(id);
  const u = (await usage([d.id])).get(d.id)!;
  if (input.capacity < u.confirmed + u.held) throw new AppError('VALIDATION_ERROR', `${u.confirmed + u.held} places are already sold or on hold: capacity can’t be lower.`, { field: 'capacity' });
  if ((input.departureDate !== d.departureDate || input.startTime !== d.startTime) && u.bookings > 0) {
    throw new AppError('CONFLICT', 'This departure has bookings: its date and time can’t change. Add a new departure and move the bookings through support.');
  }
  if (input.departureDate !== d.departureDate) checkDate(input.departureDate);
  try {
    await db().update(D).set({ ...input, updatedAt: new Date() }).where(eq(D.id, d.id));
  } catch (e) {
    conflict(e);
  }
  return departureAdmin((await departureRow(d.id)), u);
}

export async function setDepartureStatus(id: string, status: TourDepartureStatus) {
  const d = await departureRow(id);
  const u = (await usage([d.id])).get(d.id)!;
  if (status === 'CANCELLED' && u.bookings > 0) throw new AppError('CONFLICT', `This departure has ${u.bookings} live booking${u.bookings === 1 ? '' : 's'}: cancel or move them first (each customer is refunded in full).`);
  await db().update(D).set({ status, updatedAt: new Date() }).where(eq(D.id, d.id));
  return departureAdmin({ ...d, status }, u);
}

/** The departure's manifest: every booking on it with its travellers, for the operator and the guide. */
export async function departureManifest(id: string) {
  const d = await departureRow(id);
  const rows = await db()
    .select({ b: schema.bookings, t: T })
    .from(T)
    .innerJoin(schema.bookings, eq(schema.bookings.id, T.bookingId))
    .where(eq(T.departureId, d.id))
    .orderBy(desc(schema.bookings.createdAt));
  const ids = rows.map((r) => r.b.id);
  const pax = ids.length ? await db().select().from(schema.bookingPassengers).where(inArray(schema.bookingPassengers.bookingId, ids)).orderBy(asc(schema.bookingPassengers.position)) : [];
  return {
    departure: departureAdmin(d, (await usage([d.id])).get(d.id)!),
    bookings: rows.map(({ b, t }) => {
      const extra = t.travellers as { type: string; age: number | null }[];
      return {
        reference: b.reference,
        status: b.status,
        statusLabel: PRODUCT_LIFECYCLES.TOUR.labels[b.status as BookingStatus] ?? STATUS_LABELS[b.status as BookingStatus] ?? b.status,
        channel: b.channel,
        contact: { name: b.contactName, email: b.contactEmail, phone: b.contactPhone },
        guide: t.guide,
        confirmation: t.confirmation,
        travellers: pax
          .filter((p) => p.bookingId === b.id)
          .map((p, i) => ({ name: `${p.title} ${p.firstName} ${p.lastName}`, type: p.paxType, age: extra[i]?.age ?? null, nationality: p.nationality })),
      };
    }),
  };
}

// ---------------------------------------------------------------- sample packages (never in production)

const SAMPLES: (TourPackageInput & { departures: { inDays: number; capacity: number; adult: number; child: number | null; group?: [number, number] }[] })[] = [
  {
    code: 'SAMPLE-SARANGKOT',
    slug: 'sample-sarangkot-sunrise-pokhara',
    title: 'Sarangkot Sunrise and Old Pokhara (sample)',
    category: 'EXPERIENCE',
    destination: 'Pokhara',
    region: 'Gandaki',
    country: 'NP',
    durationDays: 1,
    durationHours: 6,
    difficulty: 'EASY',
    summary: 'Sunrise over the Annapurnas from Sarangkot, then a walk through the old bazaar. Sample package for testing.',
    operatorKind: 'OWN',
    operatorName: 'YatraHyve Experiences',
    operatorPhone: null,
    operatorEmail: null,
    meetingPoint: 'Lakeside, Pokhara (hotel pick-up within Lakeside)',
    startTime: '04:45',
    minAge: 5,
    maxTravellers: 8,
    itinerary: [{ day: 1, title: 'Sunrise and bazaar', description: 'Drive to Sarangkot for sunrise, breakfast with a view, then a guided walk in old Pokhara.', overnight: null, meals: 'Breakfast' }],
    inclusions: ['Hotel pick-up and drop-off in Lakeside', 'Breakfast', 'English-speaking host'],
    exclusions: ['Personal expenses', 'Tips'],
    guideAvailable: false,
    guidePrice: null,
    guideNote: null,
    cancelFreeDays: 1,
    cancelChargePercent: 100,
    departures: [3, 5, 8, 12].map((d) => ({ inDays: d, capacity: 8, adult: 2800, child: 1800 })),
  },
  {
    code: 'SAMPLE-POONHILL',
    slug: 'sample-ghorepani-poon-hill-trek',
    title: 'Ghorepani Poon Hill Trek, 4 days (sample)',
    category: 'TREK',
    destination: 'Pokhara',
    region: 'Annapurna',
    country: 'NP',
    durationDays: 4,
    durationHours: null,
    difficulty: 'MODERATE',
    summary: 'A short Annapurna trek through rhododendron forest to the Poon Hill viewpoint. Sample package for testing.',
    operatorKind: 'PARTNER',
    operatorName: 'Sample Treks Pvt. Ltd.',
    operatorPhone: null,
    operatorEmail: null,
    meetingPoint: 'Nayapul trailhead (transfer from Pokhara included)',
    startTime: '07:00',
    minAge: 10,
    maxTravellers: 10,
    itinerary: [
      { day: 1, title: 'Pokhara to Tikhedhunga', description: 'Drive to Nayapul and walk to Tikhedhunga.', overnight: 'Tikhedhunga', meals: 'Lunch, dinner' },
      { day: 2, title: 'To Ghorepani', description: 'Climb the stone steps to Ulleri and on to Ghorepani.', overnight: 'Ghorepani', meals: 'Breakfast, lunch, dinner' },
      { day: 3, title: 'Poon Hill and Tadapani', description: 'Pre-dawn hike to Poon Hill, then through forest to Tadapani.', overnight: 'Tadapani', meals: 'Breakfast, lunch, dinner' },
      { day: 4, title: 'Back to Pokhara', description: 'Descend to Ghandruk and drive back to Pokhara.', overnight: null, meals: 'Breakfast, lunch' },
    ],
    inclusions: ['Trekking permits (ACAP, TIMS)', 'Teahouse lodging', 'All meals on the trek', 'Licensed trekking guide', 'Transfers from Pokhara'],
    exclusions: ['Travel insurance', 'Drinks and hot showers', 'Tips'],
    guideAvailable: true,
    guidePrice: 4500,
    guideNote: 'A private guide for your party only.',
    cancelFreeDays: 7,
    cancelChargePercent: 30,
    departures: [6, 13, 20, 27].map((d) => ({ inDays: d, capacity: 12, adult: 24500, child: 18000, group: [4, 22000] as [number, number] })),
  },
  {
    code: 'SAMPLE-CHITWAN',
    slug: 'sample-chitwan-jungle-safari',
    title: 'Chitwan Jungle Safari, 3 days (sample)',
    category: 'TOUR',
    destination: 'Chitwan',
    region: 'Bagmati',
    country: 'NP',
    durationDays: 3,
    durationHours: null,
    difficulty: 'EASY',
    summary: 'Jeep safari, canoe ride and a Tharu village visit in Chitwan National Park. Sample package for testing.',
    operatorKind: 'OWN',
    operatorName: 'YatraHyve Tours',
    operatorPhone: null,
    operatorEmail: null,
    meetingPoint: 'Sauraha bus park, Chitwan',
    startTime: '12:00',
    minAge: 0,
    maxTravellers: 12,
    itinerary: [
      { day: 1, title: 'Arrive in Sauraha', description: 'Check in, Tharu village walk and sunset by the Rapti river.', overnight: 'Sauraha', meals: 'Lunch, dinner' },
      { day: 2, title: 'Safari day', description: 'Canoe ride and half-day jeep safari in the national park.', overnight: 'Sauraha', meals: 'Breakfast, lunch, dinner' },
      { day: 3, title: 'Bird walk and departure', description: 'Early bird walk, breakfast and departure.', overnight: null, meals: 'Breakfast' },
    ],
    inclusions: ['2 nights in a lodge', 'All meals', 'Park fees', 'Jeep safari and canoe ride', 'Naturalist guide'],
    exclusions: ['Transport to Sauraha', 'Drinks', 'Tips'],
    guideAvailable: false,
    guidePrice: null,
    guideNote: null,
    cancelFreeDays: 3,
    cancelChargePercent: 50,
    departures: [4, 11, 18].map((d) => ({ inDays: d, capacity: 16, adult: 16500, child: 9500 })),
  },
];

/**
 * Sample packages, on sale, on an empty database outside production (`TOURS_SAMPLE_DATA`). They are marked as samples
 * everywhere they appear (and on the voucher), so a test booking is never mistaken for a real trip.
 */
export async function ensureTourSamples(env: Env, d: Db = db()): Promise<number> {
  if (env.NODE_ENV === 'production' || !env.TOURS_SAMPLE_DATA) return 0;
  const [{ n }] = await d.select({ n: sql<number>`count(*)::int` }).from(P);
  if (Number(n) > 0) return 0;
  const today = nepalToday();
  for (const s of SAMPLES) {
    const { departures, ...pkg } = s;
    const [p] = await d.insert(P).values({ ...pkg, status: 'PUBLISHED', sample: true }).returning();
    for (const x of departures) {
      await d.insert(D).values({
        packageId: p.id,
        departureDate: addDays(today, x.inDays),
        startTime: pkg.startTime,
        capacity: x.capacity,
        adultPrice: x.adult,
        childPrice: x.child,
        groupMinSize: x.group?.[0] ?? null,
        groupAdultPrice: x.group?.[1] ?? null,
        status: 'OPEN',
      });
    }
  }
  logger.info({ packages: SAMPLES.length }, 'Sample tour packages created (not production)');
  return SAMPLES.length;
}
