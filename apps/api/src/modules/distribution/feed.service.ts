import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { RENTAL_PLACES, type DistributionProduct, type DistributionSalesRow } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { tourBySlug } from '../tours/tours.service';
import { addDays, nepalToday, rentalFreeByDay } from './allotments';
import { agencyAgreement, agreementView, allotmentsOf, distributionFor, type DistributionTerms } from './distribution.service';

/**
 * What a distributor reads (7.4): its agreement and allotments, and feeds of the inventory it may sell, priced at its
 * net rates with the availability it sees (its own allotments included, other distributors' left out). Bookings are
 * then made with the normal tour and rental calls, which price and count the same way.
 */

async function terms(agencyId: string, product: DistributionProduct): Promise<DistributionTerms> {
  const t = await distributionFor(agencyId, product);
  if (!t && product === 'TOUR') throw new AppError('FORBIDDEN', 'Your agency doesn’t have a distribution agreement in force for tours. Contact YatraHyve.');
  if (!t) throw new AppError('FORBIDDEN', 'Your agency doesn’t have a distribution agreement in force for vehicle rentals. Contact YatraHyve.');
  return t;
}

/** The agency's agreement (or null) with its allotments, as the distributor sees it. */
export async function distributorOverview(agencyId: string) {
  const g = await agencyAgreement(agencyId);
  if (!g) return { agreement: null, allotments: { tours: [], rentals: [] } };
  const v = await agreementView(g);
  return {
    // The distributor sees its own terms, not who at YatraHyve set them.
    agreement: { code: v.code, status: v.status, inForce: v.inForce, rates: v.rates, validFrom: v.validFrom, validTo: v.validTo, statusReason: v.statusReason },
    allotments: await allotmentsOf(g),
  };
}

export const tourFeedSchema = z.object({ updatedSince: z.iso.datetime({ offset: true }).optional() }).strict();

/**
 * Every tour on sale with its content, itinerary, terms and upcoming departures at the distributor's net prices, with
 * the places it can book and its allotment on each. `updatedSince` keeps the packages whose package or departures
 * changed since then.
 */
export async function tourFeed(ctx: AppContext, agencyId: string, f: z.infer<typeof tourFeedSchema>) {
  const t = await terms(agencyId, 'TOUR');
  const P = schema.tourPackages;
  const D = schema.tourDepartures;
  let pkgs = await db().select({ id: P.id, slug: P.slug, updatedAt: P.updatedAt }).from(P).where(eq(P.status, 'PUBLISHED')).orderBy(asc(P.title));
  const latestDep = pkgs.length
    ? await db()
        .select({ id: D.packageId, at: sql<string>`max(${D.updatedAt})` })
        .from(D)
        .where(inArray(D.packageId, pkgs.map((p) => p.id)))
        .groupBy(D.packageId)
    : [];
  const changedAt = (p: (typeof pkgs)[number]) => {
    const d = latestDep.find((x) => x.id === p.id)?.at;
    return d && new Date(d) > p.updatedAt ? new Date(d) : p.updatedAt;
  };
  if (f.updatedSince) {
    const since = new Date(f.updatedSince);
    pkgs = pkgs.filter((p) => changedAt(p) > since);
  }
  const allot = await db()
    .select({ dep: schema.distributionTourAllotments.departureId, places: schema.distributionTourAllotments.places, releaseDays: schema.distributionTourAllotments.releaseDays })
    .from(schema.distributionTourAllotments)
    .where(eq(schema.distributionTourAllotments.agreementId, t.agreementId));
  const owner = { channel: 'B2B' as const, agencyId };
  const packages = [];
  for (const p of pkgs) {
    const v = await tourBySlug(ctx, p.slug, owner);
    packages.push({
      ...v,
      updatedAt: changedAt(p).toISOString(),
      departureList: v.departureList.map((d) => {
        const a = allot.find((x) => x.dep === d.id);
        return { ...d, allotment: a ? { places: a.places, releaseDate: addDays(d.date, -a.releaseDays) } : null };
      }),
    });
  }
  return { agreement: { code: t.code, marginPercent: t.marginPercent }, currency: 'NPR', generatedAt: new Date().toISOString(), packages };
}

export const rentalFeedSchema = z
  .object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })
  .strict();

const net = (amount: number, margin: number) => Math.round(amount * (100 + margin)) / 100;

/**
 * The managed rental fleets: each partner's places, driver terms, inclusions and cancellation terms, each vehicle
 * category's net rate card, and the vehicles free for the distributor on each day from `from` to `to` (at most 62
 * days; tomorrow and the next 30 by default). The rate card is a guide: the search and quote give the binding price.
 */
export async function rentalFeed(agencyId: string, f: z.infer<typeof rentalFeedSchema>) {
  const t = await terms(agencyId, 'RENTAL');
  const from = f.from ?? addDays(nepalToday(), 1);
  const to = f.to ?? addDays(from, 30);
  if (to < from) throw new AppError('VALIDATION_ERROR', 'The end date must be on or after the start date');
  if (to > addDays(from, 61)) throw new AppError('VALIDATION_ERROR', 'Ask for at most 62 days at a time');
  const P = schema.rentalPartners;
  const F = schema.rentalFleet;
  const rows = await db()
    .select({ f: F, p: P })
    .from(F)
    .innerJoin(P, eq(P.id, F.partnerId))
    .where(and(eq(P.status, 'ACTIVE'), eq(F.active, true), gte(F.vehicles, 1)))
    .orderBy(asc(P.name), asc(F.category));
  const m = t.marginPercent;
  const partners = new Map<string, Record<string, unknown> & { fleet: unknown[] }>();
  for (const { f: fl, p } of rows) {
    if (!partners.has(p.id)) {
      partners.set(p.id, {
        code: p.code,
        name: p.name,
        sample: p.sample,
        places: (p.places as string[]).map((c) => ({ code: c, name: RENTAL_PLACES.find((x) => x.code === c)?.name ?? c })),
        driverHoursPerDay: p.driverHoursPerDay,
        driverNote: p.driverNote,
        inclusions: p.inclusions,
        exclusions: p.exclusions,
        cancellation: { freeHoursBeforePickup: p.cancelFreeHours, chargePercent: p.cancelChargePercent },
        fleet: [],
      });
    }
    partners.get(p.id)!.fleet.push({
      fleetId: fl.id,
      category: fl.category,
      vehicle: fl.vehicle,
      seats: fl.seats,
      bags: fl.bags,
      airCon: fl.airCon,
      netRates: {
        dayRate: net(fl.dayRate, m),
        kmPerDay: fl.kmPerDay,
        perKmRate: net(fl.perKmRate, m),
        minTransferFare: net(fl.minTransferFare, m),
        nightAllowance: net(fl.nightAllowance, m),
        extraKmRateToDriver: fl.extraKmRate,
      },
      availability: await rentalFreeByDay(fl.id, fl.vehicles, from, to, agencyId),
    });
  }
  return { agreement: { code: t.code, marginPercent: m }, currency: 'NPR', from, to, generatedAt: new Date().toISOString(), partners: [...partners.values()] };
}

// ---------------------------------------------------------------- Operations: sales per distributor

export const salesSchema = z
  .object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
  .strict()
  .refine((v) => v.to >= v.from, { message: 'The end date must be on or after the start date', path: ['to'] });

const CANCELLED = ['CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'];

/**
 * Bookings made under each agreement, by product, booked between two Nepal dates: how many, how many stand confirmed
 * and how many were cancelled, and for the confirmed ones what the distributor paid, what the operators get and
 * YatraHyve's margin.
 */
export async function distributionSales(f: z.infer<typeof salesSchema>): Promise<DistributionSalesRow[]> {
  const B = schema.bookings;
  const G = schema.distributionAgreements;
  const start = new Date(`${f.from}T00:00:00+05:45`);
  const end = new Date(`${addDays(f.to, 1)}T00:00:00+05:45`);
  const confirmed = sql`${B.status} = 'TICKETED'`;
  const rows = await db()
    .select({
      agreementId: G.id,
      code: G.code,
      agencyId: schema.agencies.id,
      agencyCode: schema.agencies.code,
      agencyName: schema.agencies.legalName,
      productType: B.productType,
      bookings: sql<number>`count(*)::int`,
      confirmed: sql<number>`count(*) filter (where ${confirmed})::int`,
      cancelled: sql<number>`count(*) filter (where ${inArray(B.status, CANCELLED)})::int`,
      netSales: sql<string>`coalesce(sum(${B.totalAmount}) filter (where ${confirmed}), 0)`,
      operatorCost: sql<string>`coalesce(sum(${B.netFareTotal}) filter (where ${confirmed}), 0)`,
      units: sql<number>`coalesce(sum(case when ${B.productType} = 'RENTAL' then 1 else ${B.adults} + ${B.children} end) filter (where ${confirmed}), 0)::int`,
    })
    .from(B)
    .innerJoin(G, eq(G.id, B.distributionAgreementId))
    .innerJoin(schema.agencies, eq(schema.agencies.id, G.agencyId))
    .where(and(gte(B.createdAt, start), sql`${B.createdAt} < ${end}`))
    .groupBy(G.id, G.code, schema.agencies.id, schema.agencies.code, schema.agencies.legalName, B.productType)
    .orderBy(asc(schema.agencies.legalName), asc(B.productType));
  return rows.map((r) => {
    const netSales = Number(r.netSales);
    const operatorCost = Number(r.operatorCost);
    return {
      agreementId: r.agreementId,
      code: r.code,
      agency: { id: r.agencyId, code: r.agencyCode, name: r.agencyName },
      productType: r.productType as DistributionProduct,
      bookings: r.bookings,
      confirmed: r.confirmed,
      cancelled: r.cancelled,
      netSales,
      operatorCost,
      margin: Math.round((netSales - operatorCost) * 100) / 100,
      travellersOrVehicles: r.units,
    };
  });
}
