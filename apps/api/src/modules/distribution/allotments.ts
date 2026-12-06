import { and, eq, gt, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db, schema, type Db, type Tx } from '../../db/client';

/**
 * Allotments (7.4): places on a tour departure, or vehicles a day on a rental fleet, kept back for one distributor
 * while its agreement is in force, until the release date (`release_days` before the departure or pickup). The places
 * are taken from general sale: everyone else sees capacity − sold − what is still kept for others. The distributor
 * itself sees its own unused allotment as available. These helpers are what the own-inventory suppliers count with.
 */

type Q = Db | Tx;
const G = schema.distributionAgreements;
const TA = schema.distributionTourAllotments;
const RA = schema.distributionRentalAllotments;
const TAL = schema.tourAllocations;
const RAL = schema.rentalAllocations;

export const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The Nepal date from which an allotment's unused places are back on general sale. */
export const releaseDateOf = (serviceDate: string, releaseDays: number) => addDays(serviceDate, -releaseDays);

/** An agreement whose net rates and allotments apply today: ACTIVE and within its dates. */
export const agreementInForce = (today = nepalToday()) => and(eq(G.status, 'ACTIVE'), lte(G.validFrom, today), or(isNull(G.validTo), gte(G.validTo, today)));

/** Tour places that count against capacity: confirmed, and held until their hold ends. */
export const liveTourAllocation = (now: Date) => or(eq(TAL.status, 'CONFIRMED'), and(eq(TAL.status, 'HELD'), gt(TAL.heldUntil, now)));

/** Places an agency holds or has confirmed on each departure. */
async function tourUse(q: Q, departureIds: string[], agencyIds: string[], now: Date) {
  const use = new Map<string, number>();
  if (!departureIds.length || !agencyIds.length) return use;
  const rows = await q
    .select({ dep: TAL.departureId, agency: TAL.agencyId, n: sql<number>`coalesce(sum(${TAL.places}), 0)::int` })
    .from(TAL)
    .where(and(inArray(TAL.departureId, departureIds), inArray(TAL.agencyId, agencyIds), liveTourAllocation(now)))
    .groupBy(TAL.departureId, TAL.agencyId);
  for (const r of rows) use.set(`${r.dep}:${r.agency}`, Number(r.n));
  return use;
}

/**
 * Places on each departure still kept for distributors other than `forAgencyId` (all of them for a customer): each
 * unreleased allotment of an agreement in force, less what that distributor has already taken.
 */
export async function protectedTourPlaces(q: Q, departureIds: string[], forAgencyId: string | null, now = new Date()): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!departureIds.length) return out;
  const today = nepalToday();
  const rows = (
    await q
      .select({ dep: TA.departureId, places: TA.places, releaseDays: TA.releaseDays, agency: G.agencyId, date: schema.tourDepartures.departureDate })
      .from(TA)
      .innerJoin(G, eq(G.id, TA.agreementId))
      .innerJoin(schema.tourDepartures, eq(schema.tourDepartures.id, TA.departureId))
      .where(and(inArray(TA.departureId, departureIds), agreementInForce(today), forAgencyId ? ne(G.agencyId, forAgencyId) : undefined))
  ).filter((r) => today < releaseDateOf(r.date, r.releaseDays));
  if (!rows.length) return out;
  const use = await tourUse(q, [...new Set(rows.map((r) => r.dep))], [...new Set(rows.map((r) => r.agency))], now);
  for (const r of rows) out.set(r.dep, (out.get(r.dep) ?? 0) + Math.max(0, r.places - (use.get(`${r.dep}:${r.agency}`) ?? 0)));
  return out;
}

/** Vehicles of a fleet an agency has confirmed on each day of [start, end]. */
async function rentalUseByDay(q: Q, fleetId: string, start: string, end: string, agencyIds: string[] | null) {
  const rows = await q
    .select({ agency: RAL.agencyId, s: RAL.startDate, e: RAL.endDate })
    .from(RAL)
    .where(and(eq(RAL.fleetId, fleetId), eq(RAL.status, 'CONFIRMED'), lte(RAL.startDate, end), gte(RAL.endDate, start), agencyIds ? inArray(RAL.agencyId, agencyIds) : undefined));
  return rows;
}

function eachDay(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Unreleased rental allotments in force that overlap [start, end], for agencies other than `forAgencyId`. */
async function rentalAllotmentsIn(q: Q, fleetId: string, start: string, end: string, forAgencyId: string | null) {
  return q
    .select({ id: RA.id, s: RA.startDate, e: RA.endDate, vehicles: RA.vehicles, releaseDays: RA.releaseDays, agency: G.agencyId })
    .from(RA)
    .innerJoin(G, eq(G.id, RA.agreementId))
    .where(and(eq(RA.fleetId, fleetId), lte(RA.startDate, end), gte(RA.endDate, start), agreementInForce(), forAgencyId ? ne(G.agencyId, forAgencyId) : undefined));
}

/**
 * Vehicles of a fleet kept for other distributors on the busiest day of a trip [start, end]. An allotment is released
 * for a trip once the trip's pickup date is within its release days.
 */
export async function protectedRentalVehicles(q: Q, fleetId: string, start: string, end: string, forAgencyId: string | null): Promise<number> {
  const today = nepalToday();
  const allot = (await rentalAllotmentsIn(q, fleetId, start, end, forAgencyId)).filter((a) => today < releaseDateOf(start, a.releaseDays));
  if (!allot.length) return 0;
  const use = await rentalUseByDay(q, fleetId, start, end, [...new Set(allot.map((a) => a.agency))]);
  let worst = 0;
  for (const day of eachDay(start, end)) {
    let kept = 0;
    for (const a of allot) {
      if (day < a.s || day > a.e) continue;
      const used = use.filter((u) => u.agency === a.agency && u.s <= day && u.e >= day).length;
      kept += Math.max(0, a.vehicles - used);
    }
    worst = Math.max(worst, kept);
  }
  return worst;
}

/** Vehicles of a fleet free for `forAgencyId` (or a customer) on each day of [start, end], for the availability feed. */
export async function rentalFreeByDay(fleetId: string, vehicles: number, start: string, end: string, forAgencyId: string | null): Promise<{ date: string; free: number }[]> {
  const today = nepalToday();
  const [allot, booked] = await Promise.all([rentalAllotmentsIn(db(), fleetId, start, end, forAgencyId), rentalUseByDay(db(), fleetId, start, end, null)]);
  return eachDay(start, end).map((day) => {
    const taken = booked.filter((u) => u.s <= day && u.e >= day).length;
    let kept = 0;
    for (const a of allot) {
      if (day < a.s || day > a.e || today >= releaseDateOf(day, a.releaseDays)) continue;
      kept += Math.max(0, a.vehicles - booked.filter((u) => u.agency === a.agency && u.s <= day && u.e >= day).length);
    }
    return { date: day, free: Math.max(0, vehicles - taken - kept) };
  });
}

/** Places each agency has used of its tour allotments (for the views). */
export async function tourAllotmentUse(departureIds: string[], agencyId: string) {
  return tourUse(db(), departureIds, [agencyId], new Date());
}

/** The most vehicles an agency has confirmed on any one day of [start, end] (for the views). */
export async function rentalAllotmentUse(fleetId: string, start: string, end: string, agencyId: string): Promise<number> {
  const use = await rentalUseByDay(db(), fleetId, start, end, [agencyId]);
  let most = 0;
  for (const day of eachDay(start, end)) most = Math.max(most, use.filter((u) => u.s <= day && u.e >= day).length);
  return most;
}
