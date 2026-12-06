/**
 * Agency pricing on YatraHyve Business (5.4): the commission rules that apply to an agency, its own markups and
 * limits, a price explained line by line, and commission tracking per booking and per month.
 *
 * Commission states, per booking (from the bookings and the ledger, never stored separately):
 * - PENDING: booked, not issued yet. Nothing is in the wallet.
 * - PAID: the ticket was issued; the commission was credited to the wallet (`BOOKING_TICKETED` journal).
 * - REVERSED: the issued ticket was refunded; the commission was taken back (`COMMISSION_REVERSED` journal).
 * - LAPSED: the booking ended without a ticket (cancelled, expired, failed). It was never earned.
 */
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, or, type SQL } from 'drizzle-orm';
import {
  bookingStage,
  statusLabel,
  COMMISSION_STATE_LABELS,
  type AgencyCommissionView,
  type AgencyPricingOverview,
  type BookingStatus,
  type CommissionMonth,
  type CommissionReport,
  type CommissionRow,
  type CommissionState,
  type PriceExplainLine,
  type PriceExplanation,
  type PricingCalc,
  type ProductType,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { outboundRoute } from '../bookings/route-label';
import { agencyChain } from '../ledger/wallet-position';
import type { PricedResult } from '../pricing/engine';
import { branchMarkupsFor, effectiveLimits, listAgencyMarkups } from './agency-markup.service';
import { hotelLabels } from '../hotels/hotels.service';
import { tourLabels } from '../tours/tours.service';

const R = schema.pricingRules;
const B = schema.bookings;
const J = schema.ledgerJournals;

const toP = (n: number) => Math.round(n * 100);
const fromP = (p: number) => Math.round(p) / 100;
const NPT = 5.75 * 3600_000;
const nepalMonth = (d: Date) => new Date(d.getTime() + NPT).toISOString().slice(0, 7);
const nprText = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------- overview

/** YatraHyve's live commission rules for this agency: its own and those for every agency. */
export async function agencyCommissionRules(agencyId: string): Promise<AgencyCommissionView[]> {
  const now = new Date();
  // 7.5: rules set for an agency above this one, for its whole branch, apply here too.
  const above = (await agencyChain(agencyId)).slice(0, -1).map((a) => a.id);
  const rows = await db()
    .select()
    .from(R)
    .where(
      and(
        eq(R.status, 'ACTIVE'),
        eq(R.kind, 'AGENCY_COMMISSION'),
        or(isNull(R.channel), eq(R.channel, 'B2B')),
        or(isNull(R.agencyId), eq(R.agencyId, agencyId), above.length ? and(eq(R.includeBranch, true), inArray(R.agencyId, above)) : undefined),
        or(isNull(R.validTo), gt(R.validTo, now)),
      ),
    )
    .orderBy(asc(R.productType), desc(R.priority), asc(R.origin), asc(R.destination));
  return rows.map((r) => ({
    productType: r.productType,
    origin: r.origin,
    destination: r.destination,
    paxType: r.paxType,
    calc: r.calc as PricingCalc,
    value: r.value,
    minAmount: r.minAmount,
    maxAmount: r.maxAmount,
    scope: r.agencyId ? 'AGENCY' : 'ALL_AGENCIES',
    validTo: r.validTo?.toISOString() ?? null,
  }));
}

export async function agencyPricingOverview(agencyId: string): Promise<AgencyPricingOverview> {
  const [commissions, markups, limits, branchMarkups] = await Promise.all([agencyCommissionRules(agencyId), listAgencyMarkups(agencyId), effectiveLimits(agencyId), branchMarkupsFor(agencyId)]);
  return { commissions, markups, limits, branchMarkups };
}

// ---------------------------------------------------------------- explained price

/**
 * A price explained line by line, for all passengers or seats: the supplier's net fare, YatraHyve's markup and
 * fees, the agency's price, its commission and net cost, its own markup, and what its customer pays.
 * YatraHyve's internal rule names aren't shown.
 */
export function explainPrice(p: PricedResult, title: string, detail: string, unit: 'passenger' | 'seat'): PriceExplanation {
  const t = p.totals;
  const units = p.breakdown.reduce((s, b) => s + b.count, 0);
  const markup = p.agencyMarkup ?? 0;
  const per = (n: number) => (units > 1 ? `${nprText(fromP(toP(n) / units))} per ${unit}` : undefined);
  const lines: PriceExplainLine[] = [
    { kind: 'SUPPLIER', label: unit === 'seat' ? 'Operator’s net seat fare' : 'Airline’s net fare (taxes included)', amount: t.supplierCost, note: per(t.supplierCost) },
  ];
  if (t.markup) lines.push({ kind: 'YATRAHYVE', label: 'YatraHyve markup', amount: t.markup });
  if (t.serviceFee) lines.push({ kind: 'YATRAHYVE', label: 'YatraHyve service fee', amount: t.serviceFee });
  if (t.discount) lines.push({ kind: 'YATRAHYVE', label: 'YatraHyve discount', amount: -t.discount });
  lines.push({ kind: 'SUBTOTAL', label: 'Your price: paid from your wallet', amount: t.sellingPrice, note: per(t.sellingPrice) });
  lines.push({
    kind: 'COMMISSION',
    label: 'Your commission',
    amount: -t.agencyCommission,
    note: t.agencyCommission ? 'Credited to your wallet when the ticket is issued; taken back if it is refunded.' : 'No commission rule applies to this.',
  });
  lines.push({ kind: 'NET', label: 'Your net cost', amount: fromP(toP(t.sellingPrice) - toP(t.agencyCommission)) });
  lines.push({ kind: 'MARKUP', label: 'Your markup', amount: markup, note: markup ? `Yours: your customer pays it to you. ${per(markup) ?? ''}`.trim() : 'You have no markup for this.' });
  const customer = fromP(toP(t.sellingPrice) + toP(markup));
  lines.push({ kind: 'CUSTOMER', label: 'Your customer pays', amount: customer, note: `You earn ${nprText(fromP(toP(t.agencyCommission) + toP(markup)))} (commission + markup).` });
  return { title, detail, lines };
}

// ---------------------------------------------------------------- commission tracking

export interface CommissionFilter {
  agencyId: string;
  from?: Date;
  to?: Date;
  state?: CommissionState;
  page: number;
  pageSize: number;
}

function stateOf(b: { status: string }, paidAt: Date | null, reversedAt: Date | null): CommissionState {
  if (reversedAt) return 'REVERSED';
  if (paidAt) return 'PAID';
  const status = b.status as BookingStatus;
  return bookingStage(status) === 'closed' || status === 'REFUND_PENDING' ? 'LAPSED' : 'PENDING';
}

async function bookingRows(f: CommissionFilter) {
  const where: SQL[] = [eq(B.channel, 'B2B'), eq(B.agencyId, f.agencyId), gt(B.agencyCommissionTotal, 0)];
  if (f.from) where.push(gte(B.createdAt, f.from));
  if (f.to) where.push(lt(B.createdAt, f.to));
  const rows = await db()
    .select({ id: B.id, reference: B.reference, productType: B.productType, status: B.status, createdAt: B.createdAt, contactName: B.contactName, commission: B.agencyCommissionTotal, agencyMarkup: B.agencyMarkupTotal, tripType: B.tripType })
    .from(B)
    .where(and(...where))
    .orderBy(desc(B.createdAt), desc(B.id));
  const ids = rows.map((r) => r.id);
  const journals = ids.length
    ? await db()
        .select({ bookingId: J.bookingId, kind: J.kind, createdAt: J.createdAt })
        .from(J)
        .where(and(inArray(J.bookingId, ids), inArray(J.kind, ['BOOKING_TICKETED', 'COMMISSION_REVERSED'])))
    : [];
  const at = (id: string, kind: string) => journals.find((j) => j.bookingId === id && j.kind === kind)?.createdAt ?? null;
  return rows.map((r) => {
    const paidAt = at(r.id, 'BOOKING_TICKETED');
    const reversedAt = at(r.id, 'COMMISSION_REVERSED');
    return { ...r, paidAt, reversedAt, state: stateOf(r, paidAt, reversedAt) };
  });
}

async function routes(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const [segs, trips, esims] = await Promise.all([
    db()
      .select({ bookingId: schema.bookingSegments.bookingId, origin: schema.bookingSegments.origin, destination: schema.bookingSegments.destination, direction: schema.bookingSegments.direction, segmentIndex: schema.bookingSegments.segmentIndex })
      .from(schema.bookingSegments)
      .where(inArray(schema.bookingSegments.bookingId, ids)),
    db()
      .select({ bookingId: schema.bookingBusTrips.bookingId, origin: schema.bookingBusTrips.originName, destination: schema.bookingBusTrips.destinationName })
      .from(schema.bookingBusTrips)
      .where(inArray(schema.bookingBusTrips.bookingId, ids)),
    db().select({ bookingId: schema.bookingEsims.bookingId, destination: schema.bookingEsims.destinationName }).from(schema.bookingEsims).where(inArray(schema.bookingEsims.bookingId, ids)),
  ]);
  const out = new Map<string, string>();
  for (const e of esims) out.set(e.bookingId, `eSIM · ${e.destination}`);
  for (const [id, h] of await hotelLabels(ids)) out.set(id, h.label);
  for (const [id, t] of await tourLabels(ids)) out.set(id, t.label);
  for (const t of trips) out.set(t.bookingId, `${t.origin} → ${t.destination}`);
  for (const id of new Set(segs.map((s) => s.bookingId))) {
    const r = outboundRoute(segs.filter((s) => s.bookingId === id));
    if (r) out.set(id, `${r.origin} → ${r.destination}`);
  }
  return out;
}

/**
 * Commission per booking (booked in the period) and per month (when it was paid or taken back, Nepal time).
 * The agency's markup is shown alongside: it is the agency's own money, collected from its customer.
 */
export async function commissionReport(f: CommissionFilter): Promise<CommissionReport> {
  const all = await bookingRows(f);
  const filtered = f.state ? all.filter((r) => r.state === f.state) : all;
  const sum = (rows: typeof all, pick: (r: (typeof all)[number]) => number) => fromP(rows.reduce((s, r) => s + toP(pick(r)), 0));
  const paidRows = all.filter((r) => r.state === 'PAID' || r.state === 'REVERSED');
  const summary = {
    pending: sum(all.filter((r) => r.state === 'PENDING'), (r) => r.commission),
    paid: sum(paidRows, (r) => r.commission),
    reversed: sum(all.filter((r) => r.state === 'REVERSED'), (r) => r.commission),
    net: sum(all.filter((r) => r.state === 'PAID'), (r) => r.commission),
    agencyMarkup: sum(all.filter((r) => r.state === 'PAID'), (r) => r.agencyMarkup),
  };

  // Per month: by when the money moved, not when the booking was made.
  const months = new Map<string, CommissionMonth>();
  const month = (m: string) => {
    let x = months.get(m);
    if (!x) months.set(m, (x = { month: m, paid: 0, reversed: 0, net: 0, bookings: 0 }));
    return x;
  };
  for (const r of all) {
    if (r.paidAt) {
      const m = month(nepalMonth(r.paidAt));
      m.paid = fromP(toP(m.paid) + toP(r.commission));
      m.bookings += 1;
    }
    if (r.reversedAt) {
      const m = month(nepalMonth(r.reversedAt));
      m.reversed = fromP(toP(m.reversed) + toP(r.commission));
    }
  }
  for (const m of months.values()) m.net = fromP(toP(m.paid) - toP(m.reversed));

  const pageRows = filtered.slice((f.page - 1) * f.pageSize, f.page * f.pageSize);
  const routeOf = await routes(pageRows.map((r) => r.id));
  const items: CommissionRow[] = pageRows.map((r) => toRow(r, routeOf.get(r.id) ?? ''));
  return {
    summary,
    months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    items,
    total: filtered.length,
    page: f.page,
    pageSize: f.pageSize,
  };
}

function toRow(r: Awaited<ReturnType<typeof bookingRows>>[number], route: string): CommissionRow {
  const product = r.productType as ProductType;
  return {
    reference: r.reference,
    productType: product,
    route: route + (r.tripType === 'ROUND_TRIP' && route ? ' (return)' : ''),
    bookedAt: r.createdAt.toISOString(),
    status: r.status,
    statusLabel: statusLabel(r.status as BookingStatus, product),
    customerName: r.contactName,
    commission: r.commission,
    state: r.state,
    paidAt: r.paidAt?.toISOString() ?? null,
    reversedAt: r.reversedAt?.toISOString() ?? null,
    agencyMarkup: r.agencyMarkup,
  };
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};
const nepalTime = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + NPT).toISOString().slice(0, 16).replace('T', ' ') : '');

export async function commissionCsv(f: Omit<CommissionFilter, 'page' | 'pageSize'>): Promise<{ csv: string; count: number }> {
  const all = await bookingRows({ ...f, page: 1, pageSize: 1 });
  const rows = f.state ? all.filter((r) => r.state === f.state) : all;
  const routeOf = await routes(rows.map((r) => r.id));
  const head = ['Reference', 'Product', 'Route', 'Booked (NPT)', 'Booking status', 'Customer', 'Commission (NPR)', 'Commission', 'Paid (NPT)', 'Taken back (NPT)', 'Your markup (NPR)'];
  const lines = rows.map((r) => {
    const x = toRow(r, routeOf.get(r.id) ?? '');
    return [x.reference, x.productType, x.route, nepalTime(x.bookedAt), x.statusLabel, x.customerName, x.commission, COMMISSION_STATE_LABELS[x.state], nepalTime(x.paidAt), nepalTime(x.reversedAt), x.agencyMarkup].map(csvCell).join(',');
  });
  return { csv: [head.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n', count: rows.length };
}

