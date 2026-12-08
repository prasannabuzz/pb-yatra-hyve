import {
  FARE_MONEY_KEYS,
  PRICING_RULE_KIND_LABELS,
  type Channel,
  type FareBreakdown,
  type PricingPaxType as PaxType,
  type PriceComponent,
  type PriceQuoteLine,
  type PriceQuoteTotals,
  type PricingRuleDefinition,
  type PricingRuleKind,
  type ProductType,
} from '@yatrahyve/shared';
import type { ProviderFare } from '../../integrations/airlines/types';
import { calculateNetFare, taxRegimeFor, type NetFare } from '../fares/fare-calculator';

/**
 * Pricing engine (pure, deterministic). Given the supplier's fares, a set of rules and the context of
 * the sale, it produces the customer price, the per-component lines and the totals.
 *
 * Per passenger type:
 *   1. SUPPLIER_COMMISSION — airline commission passed on to the passenger. It lowers the taxable fare,
 *      so it goes into the airline's Net Fare formula (Buddha Air §8), giving the supplier cost.
 *   2. MARKUP, SERVICE_FEE — added to the supplier cost.
 *   3. DISCOUNT — taken off, never below the supplier cost (capped at markup + service fee).
 *   4. AGENCY_COMMISSION — B2B only; paid to the agency out of our margin, never more than the margin.
 *      It does not change what the customer pays.
 *
 * Rule choice, per kind and passenger type: among rules that match, the highest priority wins, then the
 * most specific (more scope fields set), then the most recently published, then the lowest id.
 * All arithmetic is in integer paisa.
 */

export interface RuleSnapshot extends PricingRuleDefinition {
  /** 7.5: set when an agency rule applies here because this agency is in that agency's branch. */
  branchOf?: string;
  /** 7.6: an agency's B2B rule applied to a sale on its storefront (kept as a consumer rule). */
  storefrontSale?: boolean;
  id: string;
  publishedAt: string | null;
}

export interface PricingContext {
  productType: ProductType;
  channel: Channel;
  agencyId: string | null;
  supplierCode: string;
  origin: string | null;
  destination: string | null;
  /** When the price is quoted; checked against each rule's sale window. */
  at: Date;
}

export interface PricedResult {
  breakdown: FareBreakdown[];
  lines: PriceQuoteLine[];
  totals: PriceQuoteTotals;
  /** Rules that contributed a line. */
  ruleIds: string[];
  /** B2B (5.4): the agency's own markup, all passengers. Not YatraHyve's money, so not in `totals`. */
  agencyMarkup?: number;
}

const toPaisa = (npr: number) => Math.round(npr * 100);
const toNpr = (paisa: number) => Math.round(paisa) / 100;

const SCOPE_FIELDS = ['supplierCode', 'channel', 'agencyId', 'paxType', 'origin', 'destination'] as const;

/**
 * Whether the sale earns an agency commission: an agency's own sale (B2B), or a sale on its storefront (7.6), which
 * is priced for the consumer (B2C) at the agency's B2B rules.
 */
export const earnsCommission = (ctx: Pick<PricingContext, 'channel' | 'agencyId'>) => ctx.channel === 'B2B' || (ctx.channel === 'B2C' && !!ctx.agencyId);

export function ruleMatches(rule: RuleSnapshot, ctx: PricingContext, paxType: PaxType): boolean {
  if (rule.productType !== ctx.productType) return false;
  if (rule.supplierCode && rule.supplierCode !== ctx.supplierCode) return false;
  if (rule.channel && rule.channel !== ctx.channel) return false;
  if (rule.agencyId && rule.agencyId !== ctx.agencyId) return false;
  if (rule.paxType && rule.paxType !== paxType) return false;
  if (rule.origin && rule.origin !== ctx.origin) return false;
  if (rule.destination && rule.destination !== ctx.destination) return false;
  if (rule.kind === 'AGENCY_COMMISSION' && !earnsCommission(ctx)) return false;
  const t = ctx.at.getTime();
  if (rule.validFrom && t < new Date(rule.validFrom).getTime()) return false;
  if (rule.validTo && t >= new Date(rule.validTo).getTime()) return false;
  return true;
}

const specificity = (r: RuleSnapshot) => SCOPE_FIELDS.reduce((n, f) => n + (r[f] ? 1 : 0), 0);

/** The winning rule of a kind for one passenger type, or null. */
export function selectRule(rules: readonly RuleSnapshot[], kind: PricingRuleKind, ctx: PricingContext, paxType: PaxType): RuleSnapshot | null {
  const candidates = rules.filter((r) => r.kind === kind && ruleMatches(r, ctx, paxType));
  candidates.sort(
    (a, b) =>
      b.priority - a.priority ||
      specificity(b) - specificity(a) ||
      (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '') ||
      a.id.localeCompare(b.id),
  );
  return candidates[0] ?? null;
}

/** Amount of a rule in paisa, given the base it is a percentage of. */
export function ruleAmount(rule: RuleSnapshot | null, basePaisa: number): number {
  if (!rule) return 0;
  let v = rule.calc === 'FIXED' ? toPaisa(rule.value) : Math.round((basePaisa * rule.value) / 100);
  if (rule.minAmount != null) v = Math.max(v, toPaisa(rule.minAmount));
  if (rule.maxAmount != null) v = Math.min(v, toPaisa(rule.maxAmount));
  return Math.max(0, v);
}

const describe = (rule: RuleSnapshot) => `${rule.name} (${rule.calc === 'PERCENT' ? `${rule.value}%` : `NPR ${rule.value}`})`;

export function priceFlightOffer(
  offer: { origin: string; destination: string; fareType: string | null; fares: ProviderFare[]; currency?: string },
  pax: { adults: number; children: number },
  opts: { gstSectors: string[]; rules: readonly RuleSnapshot[]; context: PricingContext },
): PricedResult {
  const isAvt = (offer.fareType ?? '').toUpperCase().includes('AVT');
  // Rule amounts are rupees: on a foreign-currency fare only plain percentages mean anything.
  const rules = !offer.currency || offer.currency === 'NPR' ? opts.rules : opts.rules.filter((r) => r.calc === 'PERCENT' && r.minAmount == null && r.maxAmount == null);
  const groups: PaxGroup[] = [];
  for (const [paxType, count] of [
    ['ADULT', pax.adults],
    ['CHILD', pax.children],
  ] as const) {
    if (count === 0) continue;
    const fare = offer.fares.find((f) => f.paxType === paxType);
    if (!fare) throw new Error(`No ${paxType} fare on offer`);
    groups.push({
      paxType,
      count,
      net: (commissionRule) =>
        calculateNetFare({
          fareCharge: fare.fareCharge,
          surcharge: fare.surcharge,
          psc: fare.psc,
          commission: toNpr(ruleAmount(commissionRule, toPaisa(fare.fareCharge) + toPaisa(fare.surcharge))),
          taxRegime: taxRegimeFor(offer.origin, offer.destination, fare.taxRegime, opts.gstSectors),
          isAvtFare: isAvt,
        }),
    });
  }
  return pricePaxGroups(groups, rules, { ...opts.context, origin: offer.origin, destination: offer.destination });
}

/**
 * International fares (6.3): per passenger type a base fare and the supplier's taxes, already in rupees. The taxes
 * are the airline's own (no Nepali VAT on top); a SUPPLIER_COMMISSION rule applies to the base fare only. The rest
 * (markup, service fee, discount, agency commission) works as for domestic flights.
 */
export function priceAirFares(
  fares: readonly { paxType: 'ADULT' | 'CHILD'; count: number; base: number; taxes: number }[],
  opts: { rules: readonly RuleSnapshot[]; context: PricingContext },
): PricedResult {
  const groups: PaxGroup[] = fares
    .filter((f) => f.count > 0)
    .map((f) => ({
      paxType: f.paxType,
      count: f.count,
      net: (commissionRule) => {
        if (![f.base, f.taxes].every((v) => Number.isFinite(v) && v >= 0)) throw new Error('Fare components must be non-negative numbers');
        const base = toPaisa(f.base);
        const commission = Math.min(ruleAmount(commissionRule, base), base);
        const taxes = toPaisa(f.taxes);
        return { fareCharge: f.base, surcharge: 0, commission: toNpr(commission), vat: 0, gst: 0, psc: f.taxes, netFare: toNpr(base - commission + taxes) };
      },
    }));
  if (!groups.length) throw new Error('Nothing to price');
  return pricePaxGroups(groups, opts.rules, opts.context);
}

interface PaxGroup {
  paxType: 'ADULT' | 'CHILD';
  count: number;
  /** The supplier's net fare per passenger, given the commission rule that applies. */
  net: (commissionRule: RuleSnapshot | null) => NetFare;
}

/** Markup, service fee, discount and agency commission on per-passenger net fares (flights, domestic or not). */
function pricePaxGroups(groups: readonly PaxGroup[], rules: readonly RuleSnapshot[], ctx: PricingContext): PricedResult {
  const breakdown: FareBreakdown[] = [];
  const lines: PriceQuoteLine[] = [];
  const used = new Set<string>();
  const t = { supplierCost: 0, markup: 0, serviceFee: 0, discount: 0, sellingPrice: 0, agencyCommission: 0 };

  for (const { paxType, count, net: netOf } of groups) {
    const pick = (k: PricingRuleKind) => selectRule(rules, k, ctx, paxType);
    const line = (component: PriceComponent, perPax: number, rule: RuleSnapshot | null, label?: string) => {
      if (perPax === 0 && component !== 'SUPPLIER_COST') return;
      if (rule) used.add(rule.id);
      lines.push({
        paxType,
        paxCount: count,
        component,
        ruleId: rule?.id ?? null,
        label: label ?? (rule ? describe(rule) : PRICING_RULE_KIND_LABELS[component as PricingRuleKind]),
        amountPerPax: toNpr(perPax),
        amountTotal: toNpr(perPax * count),
      });
    };

    const commissionRule = pick('SUPPLIER_COMMISSION');
    const net = netOf(commissionRule);
    const netP = toPaisa(net.netFare);
    const markupRule = pick('MARKUP');
    const feeRule = pick('SERVICE_FEE');
    const discountRule = pick('DISCOUNT');
    const agencyRule = pick('AGENCY_COMMISSION');
    const markup = ruleAmount(markupRule, netP);
    const fee = ruleAmount(feeRule, netP);
    const discount = Math.min(ruleAmount(discountRule, netP + markup + fee), markup + fee);
    const agencyCommission = earnsCommission(ctx) ? Math.min(ruleAmount(agencyRule, netP), markup + fee - discount) : 0;
    const perPax = netP + markup + fee - discount;

    line('SUPPLIER_COST', netP, null, `${paxType === 'ADULT' ? 'Adult' : 'Child'} net fare (supplier)`);
    line('SUPPLIER_COMMISSION', toPaisa(net.commission), commissionRule);
    line('MARKUP', markup, markupRule);
    line('SERVICE_FEE', fee, feeRule);
    line('DISCOUNT', discount, discountRule);
    line('AGENCY_COMMISSION', agencyCommission, agencyRule);

    breakdown.push({ paxType, count, ...net, markup: toNpr(markup), serviceFee: toNpr(fee), discount: toNpr(discount), totalPerPax: toNpr(perPax) });
    t.supplierCost += netP * count;
    t.markup += markup * count;
    t.serviceFee += fee * count;
    t.discount += discount * count;
    t.agencyCommission += agencyCommission * count;
    t.sellingPrice += perPax * count;
  }
  return { breakdown, lines, totals: finishTotals(t), ruleIds: [...used] };
}

/**
 * Price bus seats (2.2). A bus fare is one gross amount per seat (VAT included by the operator), so the
 * supplier cost is the fare less any SUPPLIER_COMMISSION passed on; then markup, service fee, discount and
 * agency commission work exactly as for flights. Rules match as passenger type ADULT (bus fares don't vary
 * by age). Seats of the same fare are grouped into one breakdown row.
 */
/**
 * Price units sold at a per-unit supplier fare (bus seats; eSIMs in 6.2). Each unit gets the rules for an adult;
 * `unitLabel` names the supplier-cost line.
 */
export function priceBusSeats(
  seatFares: readonly number[],
  opts: { rules: readonly RuleSnapshot[]; context: PricingContext; unitLabel?: (fare: number) => string },
): PricedResult & { perSeat: number[] } {
  if (!seatFares.length) throw new Error('Nothing to price');
  const ctx = opts.context;
  const pick = (k: PricingRuleKind) => selectRule(opts.rules, k, ctx, 'ADULT');
  const rules = {
    commission: pick('SUPPLIER_COMMISSION'),
    markup: pick('MARKUP'),
    fee: pick('SERVICE_FEE'),
    discount: pick('DISCOUNT'),
    agency: pick('AGENCY_COMMISSION'),
  };
  const priceOne = (fare: number) => {
    const gross = toPaisa(fare);
    const commission = Math.min(ruleAmount(rules.commission, gross), gross);
    const net = gross - commission;
    const markup = ruleAmount(rules.markup, net);
    const fee = ruleAmount(rules.fee, net);
    const discount = Math.min(ruleAmount(rules.discount, net + markup + fee), markup + fee);
    const agency = earnsCommission(ctx) ? Math.min(ruleAmount(rules.agency, net), markup + fee - discount) : 0;
    return { gross, commission, net, markup, fee, discount, agency, total: net + markup + fee - discount };
  };
  const groups = new Map<number, number>();
  for (const f of seatFares) groups.set(f, (groups.get(f) ?? 0) + 1);
  const breakdown: FareBreakdown[] = [];
  const lines: PriceQuoteLine[] = [];
  const used = new Set<string>();
  const t = { supplierCost: 0, markup: 0, serviceFee: 0, discount: 0, sellingPrice: 0, agencyCommission: 0 };
  for (const [fare, count] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const p = priceOne(fare);
    const line = (component: PriceComponent, perSeat: number, rule: RuleSnapshot | null, label?: string) => {
      if (perSeat === 0 && component !== 'SUPPLIER_COST') return;
      if (rule) used.add(rule.id);
      lines.push({
        paxType: 'ADULT',
        paxCount: count,
        component,
        ruleId: rule?.id ?? null,
        label: label ?? (rule ? describe(rule) : PRICING_RULE_KIND_LABELS[component as PricingRuleKind]),
        amountPerPax: toNpr(perSeat),
        amountTotal: toNpr(perSeat * count),
      });
    };
    line('SUPPLIER_COST', p.net, null, opts.unitLabel?.(fare) ?? `Seat net fare (operator), NPR ${fare} seat`);
    line('SUPPLIER_COMMISSION', p.commission, rules.commission);
    line('MARKUP', p.markup, rules.markup);
    line('SERVICE_FEE', p.fee, rules.fee);
    line('DISCOUNT', p.discount, rules.discount);
    line('AGENCY_COMMISSION', p.agency, rules.agency);
    breakdown.push({
      paxType: 'ADULT',
      count,
      fareCharge: fare,
      surcharge: 0,
      commission: toNpr(p.commission),
      vat: 0,
      gst: 0,
      psc: 0,
      netFare: toNpr(p.net),
      markup: toNpr(p.markup),
      serviceFee: toNpr(p.fee),
      discount: toNpr(p.discount),
      totalPerPax: toNpr(p.total),
    });
    t.supplierCost += p.net * count;
    t.markup += p.markup * count;
    t.serviceFee += p.fee * count;
    t.discount += p.discount * count;
    t.agencyCommission += p.agency * count;
    t.sellingPrice += p.total * count;
  }
  return { breakdown, lines, totals: finishTotals(t), ruleIds: [...used], perSeat: seatFares.map((f) => toNpr(priceOne(f).total)) };
}

function finishTotals(p: Omit<PriceQuoteTotals, 'platformRevenue'>): PriceQuoteTotals {
  return {
    supplierCost: toNpr(p.supplierCost),
    markup: toNpr(p.markup),
    serviceFee: toNpr(p.serviceFee),
    discount: toNpr(p.discount),
    sellingPrice: toNpr(p.sellingPrice),
    agencyCommission: toNpr(p.agencyCommission),
    platformRevenue: toNpr(p.markup + p.serviceFee - p.discount - p.agencyCommission),
  };
}

/** Combine several priced segments (e.g. outbound + return) into one booking price. */
export function combinePriced(parts: PricedResult[]): PricedResult {
  const breakdown = new Map<string, FareBreakdown>();
  const lines = new Map<string, PriceQuoteLine>();
  const sum = { supplierCost: 0, markup: 0, serviceFee: 0, discount: 0, sellingPrice: 0, agencyCommission: 0 };
  const used = new Set<string>();
  let agencyMarkup: number | null = null;
  for (const p of parts) {
    for (const b of p.breakdown) {
      const m = breakdown.get(b.paxType);
      if (!m) breakdown.set(b.paxType, { ...b });
      else {
        for (const k of FARE_MONEY_KEYS) m[k] = toNpr(toPaisa(m[k]) + toPaisa(b[k]));
        if (m.agencyMarkup != null || b.agencyMarkup != null) m.agencyMarkup = toNpr(toPaisa(m.agencyMarkup ?? 0) + toPaisa(b.agencyMarkup ?? 0));
      }
    }
    if (p.agencyMarkup != null) agencyMarkup = (agencyMarkup ?? 0) + toPaisa(p.agencyMarkup);
    for (const l of p.lines) {
      const key = `${l.paxType}|${l.component}|${l.ruleId ?? ''}`;
      const m = lines.get(key);
      if (!m) lines.set(key, { ...l });
      else {
        m.amountPerPax = toNpr(toPaisa(m.amountPerPax) + toPaisa(l.amountPerPax));
        m.amountTotal = toNpr(toPaisa(m.amountTotal) + toPaisa(l.amountTotal));
      }
    }
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += toPaisa(p.totals[k]);
    p.ruleIds.forEach((id) => used.add(id));
  }
  return { breakdown: [...breakdown.values()], lines: [...lines.values()], totals: finishTotals(sum), ruleIds: [...used], ...(agencyMarkup != null ? { agencyMarkup: toNpr(agencyMarkup) } : {}) };
}
