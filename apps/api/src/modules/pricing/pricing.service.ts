import type { Request } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type {
  Channel,
  PriceQuoteView,
  PricingRuleDefinition,
  PricingRuleStatus,
  PricingRuleView,
  ProductType,
  FxSnapshot,
} from '@yatrahyve/shared';
import type { Env } from '../../config/env';
import type { Db, Tx } from '../../db/client';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { audit } from '../../core/http';
import { logger } from '../../core/logger';
import { registerApprovalHandler, requestOrExecute } from '../identity/approvals.service';
import type { PricedResult, PricingContext, RuleSnapshot } from './engine';
import { agencyChain } from '../ledger/wallet-position';
import type { AgencyMarkupSet } from '../b2b/agency-markup.service';

type RuleRow = typeof schema.pricingRules.$inferSelect;

export function toSnapshot(r: RuleRow): RuleSnapshot {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    kind: r.kind as RuleSnapshot['kind'],
    calc: r.calc as RuleSnapshot['calc'],
    value: Number(r.value),
    minAmount: r.minAmount,
    maxAmount: r.maxAmount,
    productType: r.productType as ProductType,
    supplierCode: r.supplierCode,
    channel: r.channel as Channel | null,
    agencyId: r.agencyId,
    includeBranch: r.includeBranch,
    paxType: r.paxType as RuleSnapshot['paxType'],
    origin: r.origin,
    destination: r.destination,
    validFrom: r.validFrom?.toISOString() ?? null,
    validTo: r.validTo?.toISOString() ?? null,
    priority: r.priority,
    publishedAt: r.publishedAt?.toISOString() ?? null,
  };
}

/**
 * Rules that could apply to a sale: ACTIVE, right product, and right channel/agency/supplier. An agency rule marked
 * for its branch (7.5) also applies to every sub-agent below that agency: it is kept as a rule for the selling
 * agency, with `branchOf` naming the agency it was set for.
 */
export async function loadRulesFor(ctx: Pick<PricingContext, 'productType' | 'channel' | 'agencyId' | 'supplierCode'>, d: Db | Tx = db()): Promise<RuleSnapshot[]> {
  const rows = await d
    .select()
    .from(schema.pricingRules)
    .where(and(eq(schema.pricingRules.status, 'ACTIVE'), eq(schema.pricingRules.productType, ctx.productType)));
  const above = ctx.agencyId && rows.some((r) => r.includeBranch) ? (await agencyChain(ctx.agencyId, d)).slice(0, -1).map((a) => a.id) : [];
  // 7.6: a sale on an agency's storefront is a consumer sale (B2C) at the agency's B2B price: the B2B rules for that
  // agency, kept as consumer rules so the sale matches them, and never the consumer site's own rules.
  const storefront = ctx.channel === 'B2C' && !!ctx.agencyId;
  const ruleChannel = storefront ? 'B2B' : ctx.channel;
  return rows
    .filter(
      (r) =>
        (!r.channel || r.channel === ruleChannel) &&
        (!r.agencyId || r.agencyId === ctx.agencyId || (r.includeBranch && above.includes(r.agencyId))) &&
        (!r.supplierCode || r.supplierCode === ctx.supplierCode),
    )
    .map((r) => {
      const snap = r.agencyId && r.agencyId !== ctx.agencyId ? { ...toSnapshot(r), agencyId: ctx.agencyId, branchOf: r.agencyId } : toSnapshot(r);
      return storefront && snap.channel === 'B2B' ? { ...snap, channel: 'B2C' as const, storefrontSale: true } : snap;
    });
}

/** What a stored offer / quote remembers so the same rules can price it again later. */
export interface PricingBasis {
  channel: Channel;
  agencyId: string | null;
  /** When the rules were evaluated (sale windows are checked against this). */
  pricedAt: string;
  rules: RuleSnapshot[];
  /** B2B (5.4): the agency's own markup rules and limits when priced. */
  agencyMarkup?: AgencyMarkupSet;
  /** 7.4: priced at a distributor's net rate under this agreement (the rules are then just its margin). */
  distribution?: { agreementId: string; code: string; marginPercent: number };
}

// ---------------------------------------------------------------- env → seed rules

/**
 * The old env constants (FARE_COMMISSION_*_NPR, PLATFORM_SERVICE_FEE_NPR) become ACTIVE rules the first
 * time the API starts with an empty rules table. After that the env values are ignored (with a warning).
 */
export async function syncPricing(env: Env, d: Db = db()): Promise<number> {
  const seeds: (typeof schema.pricingRules.$inferInsert)[] = [];
  const base = { calc: 'FIXED', productType: 'FLIGHT', status: 'ACTIVE', publishedAt: new Date(), priority: 0 } as const;
  if (env.FARE_COMMISSION_ADULT_NPR > 0) {
    seeds.push({ ...base, name: 'Buddha Air commission passed on (adult)', description: 'Created from FARE_COMMISSION_ADULT_NPR.', kind: 'SUPPLIER_COMMISSION', value: env.FARE_COMMISSION_ADULT_NPR, supplierCode: 'buddha-air', paxType: 'ADULT' });
  }
  if (env.FARE_COMMISSION_CHILD_NPR > 0) {
    seeds.push({ ...base, name: 'Buddha Air commission passed on (child)', description: 'Created from FARE_COMMISSION_CHILD_NPR.', kind: 'SUPPLIER_COMMISSION', value: env.FARE_COMMISSION_CHILD_NPR, supplierCode: 'buddha-air', paxType: 'CHILD' });
  }
  if (env.PLATFORM_SERVICE_FEE_NPR > 0) {
    seeds.push({ ...base, name: 'Service fee', description: 'Created from PLATFORM_SERVICE_FEE_NPR.', kind: 'SERVICE_FEE', value: env.PLATFORM_SERVICE_FEE_NPR });
  }
  return d.transaction(async (tx) => {
    // Several instances may boot at once; only one seeds.
    await tx.execute(sql`select pg_advisory_xact_lock(7140001)`);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.pricingRules);
    if (n > 0) {
      if (seeds.length) logger.warn('FARE_COMMISSION_*_NPR / PLATFORM_SERVICE_FEE_NPR are set but ignored: pricing rules are managed in Operations → Pricing');
      return 0;
    }
    if (seeds.length) {
      await tx.insert(schema.pricingRules).values(seeds);
      logger.info({ rules: seeds.map((s) => s.name) }, 'Created pricing rules from the legacy env settings');
    }
    return seeds.length;
  });
}

// ---------------------------------------------------------------- quotes

export async function recordQuote(
  tx: Tx,
  input: {
    bookingId: string;
    reason: 'BOOKING' | 'REVALIDATION';
    currency: string;
    priced: PricedResult;
    basis: PricingBasis;
    coupon?: { code: string; discount: number } | null;
    /** A foreign-currency supplier's price and the rate that converted it (6.1). */
    fx?: FxSnapshot | null;
  },
) {
  const t = input.priced.totals;
  const [q] = await tx
    .insert(schema.priceQuotes)
    .values({
      bookingId: input.bookingId,
      reason: input.reason,
      channel: input.basis.channel,
      agencyId: input.basis.agencyId,
      currency: input.currency,
      ...t,
      rules: input.basis,
      couponCode: input.coupon?.code ?? null,
      couponDiscount: input.coupon?.discount ?? 0,
      supplierCurrency: input.fx?.currency ?? null,
      supplierAmount: input.fx?.supplierAmount ?? null,
      fxRate: input.fx?.appliedRate ?? null,
      fxRateId: input.fx?.rateId ?? null,
    })
    .returning({ id: schema.priceQuotes.id });
  if (input.priced.lines.length) {
    // A distribution agreement's net-rate rule (7.4) isn't a pricing rule row: its lines carry no rule id.
    await tx.insert(schema.priceQuoteLines).values(input.priced.lines.map((l) => ({ quoteId: q.id, ...l, ruleId: l.ruleId?.startsWith('dist:') ? null : l.ruleId })));
  }
  return q.id;
}

/** Latest quote of a booking (the one its current price came from). */
export async function currentQuoteBasis(bookingId: string): Promise<PricingBasis | null> {
  const [q] = await db()
    .select({ rules: schema.priceQuotes.rules })
    .from(schema.priceQuotes)
    .where(eq(schema.priceQuotes.bookingId, bookingId))
    .orderBy(desc(schema.priceQuotes.createdAt))
    .limit(1);
  return (q?.rules as PricingBasis | undefined) ?? null;
}

export async function quotesFor(bookingId: string): Promise<PriceQuoteView[]> {
  const quotes = await db().select().from(schema.priceQuotes).where(eq(schema.priceQuotes.bookingId, bookingId)).orderBy(desc(schema.priceQuotes.createdAt));
  if (!quotes.length) return [];
  const lines = await db()
    .select()
    .from(schema.priceQuoteLines)
    .where(inArray(schema.priceQuoteLines.quoteId, quotes.map((q) => q.id)))
    .orderBy(asc(schema.priceQuoteLines.paxType));
  return quotes.map((q) => ({
    id: q.id,
    reason: q.reason as PriceQuoteView['reason'],
    channel: q.channel as Channel,
    currency: q.currency,
    createdAt: q.createdAt.toISOString(),
    supplierCost: q.supplierCost,
    markup: q.markup,
    serviceFee: q.serviceFee,
    discount: q.discount,
    sellingPrice: q.sellingPrice,
    agencyCommission: q.agencyCommission,
    platformRevenue: q.platformRevenue,
    coupon: q.couponCode ? { code: q.couponCode, discount: q.couponDiscount } : null,
    lines: lines
      .filter((l) => l.quoteId === q.id)
      .map((l) => ({
        paxType: l.paxType as 'ADULT' | 'CHILD',
        paxCount: l.paxCount,
        component: l.component as PriceQuoteView['lines'][number]['component'],
        ruleId: l.ruleId,
        label: l.label,
        amountPerPax: l.amountPerPax,
        amountTotal: l.amountTotal,
      })),
  }));
}

// ---------------------------------------------------------------- rules in Operations

export type RuleInput = PricingRuleDefinition;

function toColumns(i: RuleInput) {
  return {
    ...i,
    validFrom: i.validFrom ? new Date(i.validFrom) : null,
    validTo: i.validTo ? new Date(i.validTo) : null,
  };
}

/** Business checks the DB constraints don't cover, with friendly messages. */
export function checkRule(i: RuleInput) {
  if (i.calc === 'PERCENT' && i.value > 100) throw new AppError('VALIDATION_ERROR', 'A percentage cannot be more than 100');
  if (i.minAmount != null && i.maxAmount != null && i.maxAmount < i.minAmount) throw new AppError('VALIDATION_ERROR', 'The maximum must not be below the minimum');
  if (i.validFrom && i.validTo && new Date(i.validTo) <= new Date(i.validFrom)) throw new AppError('VALIDATION_ERROR', '"Valid to" must be after "valid from"');
  if (i.agencyId && i.channel !== 'B2B') throw new AppError('VALIDATION_ERROR', 'An agency-specific rule must be for the B2B channel');
  if (i.includeBranch && !i.agencyId) throw new AppError('VALIDATION_ERROR', 'Only a rule for one agency can also apply to its sub-agents');
  if (i.kind === 'AGENCY_COMMISSION' && i.channel !== 'B2B') throw new AppError('VALIDATION_ERROR', 'Agency commission only applies to the B2B channel');
  if (i.kind === 'SUPPLIER_COMMISSION' && i.productType !== 'FLIGHT') throw new AppError('VALIDATION_ERROR', 'Airline commission only applies to flights');
}

async function pendingFor(ruleIds: string[]) {
  if (!ruleIds.length) return new Map<string, PricingRuleView['pendingApproval']>();
  const rows = await db()
    .select({
      id: schema.approvalRequests.id,
      entityId: schema.approvalRequests.entityId,
      payload: schema.approvalRequests.payload,
      requestedByName: sql<string | null>`(select full_name from staff_users where id = ${schema.approvalRequests.requestedBy})`,
    })
    .from(schema.approvalRequests)
    .where(
      and(
        eq(schema.approvalRequests.action, 'pricing.rule.publish'),
        eq(schema.approvalRequests.entityType, 'pricing_rule'),
        eq(schema.approvalRequests.status, 'PENDING'),
        inArray(schema.approvalRequests.entityId, ruleIds),
      ),
    );
  return new Map(rows.map((r) => [r.entityId!, { id: r.id, op: (r.payload as RuleDecisionPayload).op, requestedByName: r.requestedByName }]));
}

export async function listRules(filter: { status?: PricingRuleStatus; productType?: ProductType; agencyId?: string } = {}): Promise<PricingRuleView[]> {
  const where = [];
  if (filter.agencyId) where.push(eq(schema.pricingRules.agencyId, filter.agencyId));
  if (filter.status) where.push(eq(schema.pricingRules.status, filter.status));
  if (filter.productType) where.push(eq(schema.pricingRules.productType, filter.productType));
  const staffName = (col: typeof schema.pricingRules.createdBy | typeof schema.pricingRules.publishedBy) => sql<string | null>`(select full_name from staff_users where id = ${col})`;
  const rows = await db()
    .select({
      rule: schema.pricingRules,
      agencyCode: schema.agencies.code,
      agencyName: sql<string | null>`coalesce(${schema.agencies.tradeName}, ${schema.agencies.legalName})`,
      createdByName: staffName(schema.pricingRules.createdBy),
      publishedByName: staffName(schema.pricingRules.publishedBy),
    })
    .from(schema.pricingRules)
    .leftJoin(schema.agencies, eq(schema.agencies.id, schema.pricingRules.agencyId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(
      sql`case ${schema.pricingRules.status} when 'ACTIVE' then 0 when 'DRAFT' then 1 else 2 end`,
      asc(schema.pricingRules.kind),
      desc(schema.pricingRules.priority),
      desc(schema.pricingRules.updatedAt),
    );
  const pending = await pendingFor(rows.map((r) => r.rule.id));
  return rows.map(({ rule, agencyCode, agencyName, createdByName, publishedByName }) => {
    const s = toSnapshot(rule);
    return {
      ...s,
      status: rule.status as PricingRuleStatus,
      version: rule.version,
      agency: agencyCode ? { code: agencyCode, name: agencyName ?? agencyCode } : null,
      createdByName,
      publishedByName,
      retiredAt: rule.retiredAt?.toISOString() ?? null,
      updatedAt: rule.updatedAt.toISOString(),
      pendingApproval: pending.get(rule.id) ?? null,
    };
  });
}

export async function getRuleView(id: string): Promise<PricingRuleView> {
  const all = await listRules();
  const r = all.find((x) => x.id === id);
  if (!r) throw new AppError('NOT_FOUND', 'Pricing rule not found');
  return r;
}

async function ruleRow(id: string, d: Db | Tx = db()) {
  const [r] = await d.select().from(schema.pricingRules).where(eq(schema.pricingRules.id, id));
  if (!r) throw new AppError('NOT_FOUND', 'Pricing rule not found');
  return r;
}

async function assertEditableDraft(r: RuleRow) {
  if (r.status !== 'DRAFT') throw new AppError('CONFLICT', 'Only drafts can be changed. Duplicate a live rule to change it.');
  const p = await pendingFor([r.id]);
  if (p.size) throw new AppError('CONFLICT', 'This draft is waiting for approval. Withdraw the request to change it.');
}

export async function createRule(req: Request, input: RuleInput) {
  checkRule(input);
  const [r] = await db()
    .insert(schema.pricingRules)
    .values({ ...toColumns(input), status: 'DRAFT', createdBy: req.staff!.id, updatedBy: req.staff!.id })
    .returning();
  await audit(req, 'pricing.rule.create', { type: 'pricing_rule', id: r.id }, { name: r.name, kind: r.kind });
  return getRuleView(r.id);
}

export async function updateRule(req: Request, id: string, input: RuleInput) {
  checkRule(input);
  const r = await ruleRow(id);
  await assertEditableDraft(r);
  const [u] = await db()
    .update(schema.pricingRules)
    .set({ ...toColumns(input), version: r.version + 1, updatedBy: req.staff!.id, updatedAt: new Date() })
    .where(and(eq(schema.pricingRules.id, id), eq(schema.pricingRules.version, r.version)))
    .returning({ id: schema.pricingRules.id });
  if (!u) throw new AppError('CONFLICT', 'Someone else changed this draft. Reload and try again.');
  await audit(req, 'pricing.rule.update', { type: 'pricing_rule', id }, { name: input.name, version: r.version + 1 });
  return getRuleView(id);
}

export async function deleteDraft(req: Request, id: string) {
  const r = await ruleRow(id);
  await assertEditableDraft(r);
  await db().delete(schema.pricingRules).where(and(eq(schema.pricingRules.id, id), eq(schema.pricingRules.status, 'DRAFT')));
  await audit(req, 'pricing.rule.delete', { type: 'pricing_rule', id }, { name: r.name });
}

/** Copy any rule into a new draft, e.g. to change a live rule (publish the copy, retire the original). */
export async function duplicateRule(req: Request, id: string) {
  const r = await ruleRow(id);
  const def = toSnapshot(r);
  const { id: _id, publishedAt: _p, ...rest } = def;
  return createRule(req, { ...rest, name: `${r.name} (copy)`.slice(0, 120) });
}

// ---------------------------------------------------------------- publish / retire (maker-checker)

export interface RuleDecisionPayload {
  ruleId: string;
  op: 'publish' | 'retire';
  /** The draft version the request was made on; an approval for an older version is refused. */
  version: number;
}

export async function requestRuleDecision(req: Request, id: string, op: 'publish' | 'retire', note: string | null) {
  const r = await ruleRow(id);
  if (op === 'publish' && r.status !== 'DRAFT') throw new AppError('CONFLICT', 'Only a draft can be published');
  if (op === 'retire' && r.status !== 'ACTIVE') throw new AppError('CONFLICT', 'Only a live rule can be retired');
  const def = toSnapshot(r);
  const amount = def.calc === 'PERCENT' ? `${def.value}%` : `NPR ${def.value}`;
  return requestOrExecute(req, 'pricing.rule.publish', {
    payload: { ruleId: id, op, version: r.version } satisfies RuleDecisionPayload,
    entity: { type: 'pricing_rule', id },
    summary: `${op === 'publish' ? 'Publish' : 'Retire'} pricing rule "${r.name}" (${r.kind.toLowerCase().replace('_', ' ')} ${amount})`,
    note,
  });
}

registerApprovalHandler<RuleDecisionPayload>('pricing.rule.publish', async (p, ctx) => {
  const name = await db().transaction(async (tx) => {
    const [r] = await tx.select().from(schema.pricingRules).where(eq(schema.pricingRules.id, p.ruleId)).for('update');
    if (!r) throw new AppError('NOT_FOUND', 'Pricing rule not found');
    if (r.version !== p.version) throw new AppError('CONFLICT', 'The rule changed after this was requested. Request approval again.');
    const now = new Date();
    if (p.op === 'publish') {
      if (r.status !== 'DRAFT') throw new AppError('CONFLICT', 'The rule is no longer a draft');
      await tx.update(schema.pricingRules).set({ status: 'ACTIVE', publishedBy: ctx.approvedBy, publishedAt: now, updatedAt: now }).where(eq(schema.pricingRules.id, r.id));
    } else {
      if (r.status !== 'ACTIVE') throw new AppError('CONFLICT', 'The rule is not live');
      await tx.update(schema.pricingRules).set({ status: 'RETIRED', retiredAt: now, updatedAt: now }).where(eq(schema.pricingRules.id, r.id));
    }
    return r.name;
  });
  await audit(ctx.req, p.op === 'publish' ? 'pricing.rule.publish' : 'pricing.rule.retire', { type: 'pricing_rule', id: p.ruleId }, {
    name,
    requestedBy: ctx.requestedBy,
    approvedBy: ctx.approvedBy,
  });
  return { ruleId: p.ruleId, status: p.op === 'publish' ? 'ACTIVE' : 'RETIRED' };
});
