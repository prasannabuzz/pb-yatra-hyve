import { eq, lt } from 'drizzle-orm';
import type { PricedOffer, SearchResponse } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError, isAppError } from '../../core/errors';
import { logger } from '../../core/logger';
import type { FlightOffer, IAirlineProvider, SearchQuery } from '../../integrations/airlines/types';
import { priceFlightOffer, type PricedResult } from '../pricing/engine';
import { loadRulesFor, type PricingBasis } from '../pricing/pricing.service';
import { applyAgencyMarkup, markupSetFor } from '../b2b/agency-markup.service';
import { consumerSale, type Sale } from '../bookings/orchestrator';

export interface StoredOffer {
  priced: PricedOffer;
  offer: FlightOffer;
  query: SearchQuery;
  /** Rules the shown price came from, so booking charges exactly that (absent on offers stored before 1.4). */
  pricing?: PricingBasis;
}

/** Price one flight offer (or several, summed by the caller) with a fixed set of rules. */
export function priceWith(ctx: AppContext, offer: FlightOffer, q: SearchQuery, basis: PricingBasis): PricedResult {
  const priced = priceFlightOffer(offer, { adults: q.adults, children: q.children }, {
    gstSectors: ctx.env.BUDDHA_AIR_GST_SECTORS,
    rules: basis.rules,
    context: { productType: 'FLIGHT', channel: basis.channel, agencyId: basis.agencyId, supplierCode: offer.provider, origin: offer.origin, destination: offer.destination, at: new Date(basis.pricedAt) },
  });
  // B2B: the agency's own markup on top (5.4), per passenger.
  return applyAgencyMarkup(priced, basis.agencyMarkup, offer.origin, offer.destination);
}

export function toPriced(ctx: AppContext, offer: FlightOffer, q: SearchQuery, offerId: string, expiresAt: Date, basis: PricingBasis): PricedOffer {
  const price = priceWith(ctx, offer, q, basis);
  const conditions = [...offer.conditions];
  if (offer.refundable === false) conditions.push('Non-refundable fare.');
  if (offer.baggage) conditions.push(`Free baggage: ${offer.baggage}`);
  return {
    offerId,
    provider: offer.provider,
    airlineCode: offer.airlineCode,
    airlineName: offer.airlineName,
    flightNumber: offer.flightNumber,
    origin: offer.origin,
    destination: offer.destination,
    departureDate: offer.departureDate,
    departureTime: offer.departureTime,
    arrivalTime: offer.arrivalTime,
    durationMinutes: offer.durationMinutes,
    aircraft: offer.aircraft,
    fareClass: offer.fareClass,
    fareType: offer.fareType,
    seatsAvailable: offer.seatsAvailable,
    refundable: offer.refundable,
    baggage: offer.baggage,
    currency: offer.currency,
    direction: offer.direction,
    breakdown: price.breakdown,
    totalAmount: price.totals.sellingPrice,
    ...(basis.channel === 'B2B'
      ? { agencyCommission: price.totals.agencyCommission, agencyMarkup: price.agencyMarkup ?? 0, customerPrice: round2(price.totals.sellingPrice + (price.agencyMarkup ?? 0)) }
      : {}),
    conditions,
    expiresAt: expiresAt.toISOString(),
  };
}

/** Who the prices are for: the consumer site (B2C) or an agency on YatraHyve Business (its own rules and commission). */
const round2 = (n: number) => Math.round(n * 100) / 100;

export type SearchChannel = Sale;

export async function searchFlights(
  ctx: AppContext,
  q: SearchQuery & { infants?: number },
  userId?: string | null,
  sale: SearchChannel = consumerSale(),
): Promise<SearchResponse> {
  const providers = ctx.airlines.configured();
  if (providers.length === 0) {
    throw new AppError('PROVIDER_NOT_CONFIGURED', 'No airline is connected yet. Flight search is unavailable.');
  }
  const started = Date.now();
  const [search] = await db()
    .insert(schema.flightSearches)
    .values({
      userId: userId ?? null,
      origin: q.origin,
      destination: q.destination,
      departureDate: q.departureDate,
      returnDate: q.returnDate ?? null,
      tripType: q.tripType,
      nationality: q.nationality,
      adults: q.adults,
      children: q.children,
    })
    .returning({ id: schema.flightSearches.id });

  const eligible: IAirlineProvider[] = providers.filter(
    (p) =>
      (q.tripType !== 'ROUND_TRIP' || p.capabilities.roundTrip) &&
      (!q.infants || p.capabilities.infants) &&
      // Routes Operations paused for this airline (3.4); a return trip needs both directions open.
      !ctx.airlines.routePaused(p.code, q.origin, q.destination) &&
      (q.tripType !== 'ROUND_TRIP' || !ctx.airlines.routePaused(p.code, q.destination, q.origin)),
  );
  const warnings: string[] = [];
  if (q.infants && eligible.length < providers.length) {
    warnings.push('Infant bookings are not supported online by some airlines. Please contact us to add an infant.');
  }
  const providerErrors: SearchResponse['providerErrors'] = [];
  const expiresAt = new Date(Date.now() + ctx.env.SEARCH_OFFER_TTL_MINUTES * 60_000);
  const outbound: PricedOffer[] = [];
  const inbound: PricedOffer[] = [];

  const pricedAt = new Date().toISOString();
  await Promise.all(
    eligible.map(async (p) => {
      try {
        const basis: PricingBasis = { ...sale, pricedAt, rules: await loadRulesFor({ productType: 'FLIGHT', ...sale, supplierCode: p.code }), agencyMarkup: await markupSetFor(sale, 'FLIGHT') };
        const res = await p.search(q);
        warnings.push(...res.warnings);
        // Agency markups and wallets are in rupees, so agency and storefront sales get NPR fares only.
        const sellable = sale.channel === 'B2C' && !sale.agencyId ? res.offers : res.offers.filter((o) => o.currency === 'NPR');
        if (sellable.length < res.offers.length) warnings.push('Fares quoted in US dollars can’t be sold here yet.');
        for (const offer of sellable) {
          const [row] = await db()
            .insert(schema.searchOffers)
            .values({
              searchId: search.id,
              provider: p.code,
              providerOfferId: offer.providerOfferId,
              direction: offer.direction,
              offer: {},
              expiresAt,
            })
            .returning({ id: schema.searchOffers.id });
          let priced: PricedOffer;
          try {
            priced = toPriced(ctx, offer, q, row.id, expiresAt, basis);
          } catch (e) {
            logger.warn({ err: e, flight: offer.flightNumber }, 'Offer could not be priced; dropped');
            await db().delete(schema.searchOffers).where(eq(schema.searchOffers.id, row.id));
            continue;
          }
          const stored: StoredOffer = { priced, offer, query: q, pricing: basis };
          await db().update(schema.searchOffers).set({ offer: stored }).where(eq(schema.searchOffers.id, row.id));
          (offer.direction === 'OUTBOUND' ? outbound : inbound).push(priced);
        }
      } catch (e) {
        const code = isAppError(e) ? e.code : 'INTERNAL_ERROR';
        const message = isAppError(e) ? e.message : 'Unexpected error';
        if (!isAppError(e)) logger.error({ err: e, provider: p.code }, 'Search failed');
        providerErrors.push({ provider: p.code, code, message });
      }
    }),
  );

  const byTime = (a: PricedOffer, b: PricedOffer) =>
    (a.departureTime ?? '99:99').localeCompare(b.departureTime ?? '99:99') || a.totalAmount - b.totalAmount;
  outbound.sort(byTime);
  inbound.sort(byTime);

  await db()
    .update(schema.flightSearches)
    .set({
      resultCount: outbound.length + inbound.length,
      durationMs: Date.now() - started,
      errorCode: providerErrors[0]?.code ?? null,
    })
    .where(eq(schema.flightSearches.id, search.id));

  // Every provider failed → surface as an error rather than an empty result.
  if (providerErrors.length === eligible.length && eligible.length > 0) {
    const first = providerErrors[0];
    throw new AppError(first.code as never, first.message);
  }
  return { searchId: search.id, tripType: q.tripType, outbound, inbound, warnings: [...new Set(warnings)], providerErrors };
}

export async function getStoredOffer(offerId: string): Promise<StoredOffer & { searchId: string; provider: string }> {
  const [row] = await db().select().from(schema.searchOffers).where(eq(schema.searchOffers.id, offerId));
  // An international offer (6.3) is booked through its own routes.
  if (!row || (row.offer as { kind?: string }).kind === 'INTL') throw new AppError('OFFER_EXPIRED', 'This flight option is no longer available. Please search again.');
  if (row.expiresAt.getTime() < Date.now()) {
    throw new AppError('OFFER_EXPIRED', 'Prices may have changed since you searched. Please search again.');
  }
  return { ...(row.offer as StoredOffer), searchId: row.searchId, provider: row.provider };
}

export async function purgeExpiredOffers(): Promise<number> {
  const deleted = await db()
    .delete(schema.searchOffers)
    .where(lt(schema.searchOffers.expiresAt, new Date(Date.now() - 60 * 60_000)))
    .returning({ id: schema.searchOffers.id });
  return deleted.length;
}

