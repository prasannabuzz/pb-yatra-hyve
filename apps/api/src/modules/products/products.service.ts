import type { Request } from 'express';
import { eq, sql } from 'drizzle-orm';
import {
  OFFERING_REASON_TEXT,
  OFFERINGS,
  offeringDefaultOn,
  offeringOf,
  offeringSwitchOnNote,
  type Channel,
  type OfferingCode,
  type OfferingUnavailableReason,
  type OfferingView,
  type ProductSwitchView,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { audit } from '../../core/http';
import { currentStorefront } from '../../core/locale';
import type { SupplierAdapter } from '../../integrations/suppliers/types';

/**
 * Products and their switches (6.1). An offering is sold on a channel when it is built (packages/shared
 * OFFERINGS), Operations has it switched on for that channel, and a supplier that can serve it is open for
 * bookings. The consumer site and the Business portal read `catalog()`; search and booking routes call
 * `assertOffering()` so a switched-off product can't be booked by calling the API directly.
 */

const S = schema.productSwitches;

/**
 * Suppliers open for new bookings that serve an offering. Product milestones add theirs here. Domestic flights are
 * the domestic airlines; international flights the offer-and-order suppliers (6.3).
 */
function suppliersFor(ctx: AppContext, code: OfferingCode): SupplierAdapter[] {
  switch (code) {
    case 'FLIGHT_DOMESTIC':
      return ctx.airlines.configured();
    case 'BUS':
      return ctx.buses.configured();
    case 'ESIM':
      return ctx.esims.configured();
    case 'FLIGHT_INTERNATIONAL':
      return ctx.intlFlights.configured();
    case 'HOTEL':
      return ctx.hotels.configured();
    case 'TOUR':
      return ctx.tours.configured();
    case 'INSURANCE':
      return ctx.insurers.configured();
    case 'RENTAL':
      return ctx.rentals.configured();
    default:
      return [];
  }
}

type Switches = Map<string, { b2c: boolean; b2b: boolean }>;
async function loadSwitches(): Promise<Switches> {
  const rows = await db().select({ offering: S.offering, b2c: S.b2cEnabled, b2b: S.b2bEnabled }).from(S);
  return new Map(rows.map((r) => [r.offering, { b2c: r.b2c, b2b: r.b2b }]));
}
const switchedOn = (sw: Switches, code: OfferingCode, channel: Channel) => {
  const r = sw.get(code);
  if (!r) return offeringDefaultOn(code);
  return channel === 'B2C' ? r.b2c : r.b2b;
};

function reasonFor(ctx: AppContext, sw: Switches, code: OfferingCode, channel: Channel, sold?: readonly string[] | null): OfferingUnavailableReason | null {
  if (!offeringOf(code).built) return 'NOT_BUILT';
  if (!switchedOn(sw, code, channel)) return 'SWITCHED_OFF';
  if (sold && !sold.includes(code)) return 'SWITCHED_OFF';
  if (!suppliersFor(ctx, code).length) return 'NO_SUPPLIER';
  return null;
}

/**
 * 7.6: on an agency's storefront the consumer site sells what the storefront sells, of what agencies may sell (the
 * B2B switch: storefront sales are at the agency's B2B prices). Elsewhere: the channel as asked.
 */
async function siteChannel(channel: Channel): Promise<{ channel: Channel; sold: string[] | null }> {
  const sf = channel === 'B2C' ? currentStorefront() : null;
  if (!sf) return { channel, sold: null };
  const [row] = await db().select({ products: schema.agencyStorefronts.products }).from(schema.agencyStorefronts).where(eq(schema.agencyStorefronts.id, sf.id));
  return { channel: 'B2B', sold: row?.products ?? [] };
}

/** Every offering as a channel sees it. */
export async function catalog(ctx: AppContext, asked: Channel): Promise<OfferingView[]> {
  const sw = await loadSwitches();
  const { channel, sold } = await siteChannel(asked);
  return OFFERINGS.map((o) => {
    const reasonCode = reasonFor(ctx, sw, o.code, channel, sold);
    return { code: o.code, productType: o.productType, label: o.label, available: !reasonCode, reasonCode, reason: reasonCode ? OFFERING_REASON_TEXT[reasonCode] : null };
  });
}

/** Refuse a search or booking for an offering that isn't sold on this channel right now. */
export async function assertOffering(ctx: AppContext, code: OfferingCode, asked: Channel): Promise<void> {
  const { channel, sold } = await siteChannel(asked);
  const reasonCode = reasonFor(ctx, await loadSwitches(), code, channel, sold);
  if (reasonCode === 'SWITCHED_OFF') throw new AppError('PRODUCT_UNAVAILABLE', `${offeringOf(code).label} are not offered at the moment.`);
  if (reasonCode === 'NOT_BUILT') throw new AppError('PRODUCT_UNAVAILABLE', `${offeringOf(code).label} are coming soon.`);
  // NO_SUPPLIER is left to the product module, which already explains it (PROVIDER_NOT_CONFIGURED).
}

/** Express middleware form of `assertOffering`. */
export const requireOffering = (code: OfferingCode, channel: Channel) => (req: Request, _res: unknown, next: (e?: unknown) => void) => {
  assertOffering(req.ctx, code, channel).then(() => next(), next);
};

// ---------------------------------------------------------------- Operations

export async function productSwitchViews(ctx: AppContext): Promise<ProductSwitchView[]> {
  const rows = await db()
    .select({ row: S, byName: sql<string | null>`(select full_name from staff_users where id = "product_switches"."updated_by")` })
    .from(S);
  const sw: Switches = new Map(rows.map((r) => [r.row.offering, { b2c: r.row.b2cEnabled, b2b: r.row.b2bEnabled }]));
  return OFFERINGS.map((o) => {
    const r = rows.find((x) => x.row.offering === o.code);
    const b2c = reasonFor(ctx, sw, o.code, 'B2C');
    const b2b = reasonFor(ctx, sw, o.code, 'B2B');
    return {
      code: o.code,
      productType: o.productType,
      label: o.label,
      built: o.built,
      milestone: o.milestone,
      switchOnNote: offeringSwitchOnNote(o.code),
      enabled: { B2C: switchedOn(sw, o.code, 'B2C'), B2B: switchedOn(sw, o.code, 'B2B') },
      suppliers: suppliersFor(ctx, o.code).map((a) => ({ code: a.code, name: a.name, mode: a.mode() })),
      status: { B2C: { available: !b2c, reason: b2c }, B2B: { available: !b2b, reason: b2b } },
      note: r?.row.note ?? null,
      updatedAt: r?.row.updatedAt.toISOString() ?? null,
      updatedByName: r?.byName ?? null,
    };
  });
}

/** Switch an offering on or off per channel. Existing bookings are unaffected: they are still serviced. */
export async function setProductSwitch(req: Request, code: OfferingCode, input: { B2C?: boolean; B2B?: boolean; note: string | null }) {
  const [before] = await db().select().from(S).where(eq(S.offering, code));
  const def = offeringDefaultOn(code);
  const was = { b2c: before?.b2cEnabled ?? def, b2b: before?.b2bEnabled ?? def };
  const next = { b2cEnabled: input.B2C ?? was.b2c, b2bEnabled: input.B2B ?? was.b2b };
  const turningOff = (was.b2c && !next.b2cEnabled) || (was.b2b && !next.b2bEnabled);
  const turningOn = (!was.b2c && next.b2cEnabled) || (!was.b2b && next.b2bEnabled);
  if (turningOff && !input.note) throw new AppError('VALIDATION_ERROR', 'Say why you are switching it off (customers and agencies see that it is unavailable)');
  // Insurance (6.6): switching it on records why YatraHyve may sell it.
  const onNote = offeringSwitchOnNote(code);
  if (turningOn && onNote && (input.note ?? '').trim().length < 10) throw new AppError('VALIDATION_ERROR', onNote);
  await db()
    .insert(S)
    .values({ offering: code, ...next, note: input.note, updatedBy: req.staff!.id })
    .onConflictDoUpdate({ target: S.offering, set: { ...next, note: input.note, updatedBy: req.staff!.id, updatedAt: new Date() } });
  await audit(req, 'product.switch', { type: 'offering', id: code }, {
    before: { B2C: was.b2c, B2B: was.b2b },
    after: { B2C: next.b2cEnabled, B2B: next.b2bEnabled },
    note: input.note,
  });
  return (await productSwitchViews(req.ctx)).find((v) => v.code === code)!;
}
