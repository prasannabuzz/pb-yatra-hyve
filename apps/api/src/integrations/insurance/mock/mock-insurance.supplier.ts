import { createHash } from 'node:crypto';
import { freeLookUntil, insuranceDays, type InsuranceCoverCode, type InsuranceTier, type InsuranceZone, type SupplierMode } from '@yatrahyve/shared';
import { AppError } from '../../../core/errors';
import { recordInProcessCall } from '../../../core/http-client';
import type { HealthCheckResult } from '../../suppliers/types';
import type {
  IInsuranceSupplier,
  InsuranceCancellationQuote,
  InsuranceCancellationResult,
  InsuranceCapabilities,
  SupplierInsuranceCover,
  SupplierInsuranceIssueRequest,
  SupplierInsurancePlan,
  SupplierInsuranceQuote,
  SupplierInsuranceQuoteRequest,
  SupplierPolicyResult,
} from '../types';

/**
 * TEST INSURER — not a real insurer, and nothing it issues is a real policy.
 *
 * No insurer partnership is in place and YatraHyve is not yet authorised to sell insurance (docs/insurance.md), so this
 * supplier quotes three made-up plans (Essential, Standard, Premium) for four zones, with covers, an excess, optional
 * covers (trekking and adventure sports, helicopter rescue) and premiums in rupees derived from the zone, the days and
 * each traveller's age (the same quote gives the same premiums). Plans stop at an age limit. Mode `mock`: Operations
 * shows it as test inventory, every quote and policy carries `testInventory`, and the API refuses to run it in
 * production.
 *
 * Quote keys carry the quote itself, so a restart doesn't lose them; policies live in this process only (shared by
 * every instance of the class), which a real insurer wouldn't do.
 */

const hash = (s: string) => createHash('sha256').update(s).digest();
const n32 = (s: string) => hash(s).readUInt32BE(0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const round10 = (n: number) => Math.round(n / 10) * 10;
const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);

const ASIA = new Set(['NP', 'IN', 'BT', 'BD', 'LK', 'MV', 'PK', 'CN', 'TH', 'MY', 'SG', 'ID', 'VN', 'KH', 'LA', 'MM', 'PH', 'JP', 'KR', 'HK', 'MO', 'TW', 'AE', 'QA', 'SA', 'OM', 'KW', 'BH']);
const AMERICA = new Set(['US', 'CA']);

export function zoneOf(countries: string[]): InsuranceZone {
  if (countries.every((c) => c === 'NP')) return 'NEPAL';
  if (countries.some((c) => AMERICA.has(c))) return 'WORLDWIDE';
  if (countries.every((c) => ASIA.has(c))) return 'ASIA';
  return 'WORLDWIDE_EXCL_US';
}

/** Rupees per traveller per day for an adult on the Essential plan. */
const DAILY: Record<InsuranceZone, number> = { NEPAL: 60, ASIA: 140, WORLDWIDE_EXCL_US: 260, WORLDWIDE: 380 };
const MIN_DAYS = 5;

interface PlanDef {
  code: string;
  name: string;
  tier: InsuranceTier;
  factor: number;
  maxAge: number;
  summary: string;
  /** Limits in US dollars (rupees ×50 within Nepal). */
  limits: Record<InsuranceCoverCode, number | null>;
  excessUsd: number | null;
}

const PLANS: PlanDef[] = [
  {
    code: 'ESSENTIAL',
    name: 'Test Essential',
    tier: 'ESSENTIAL',
    factor: 1,
    maxAge: 85,
    summary: 'Emergency medical cover and the basics, for short and simple trips.',
    limits: { MEDICAL: 30_000, EVACUATION: 30_000, TRIP_CANCELLATION: null, TRIP_INTERRUPTION: null, BAGGAGE_LOSS: 500, BAGGAGE_DELAY: null, FLIGHT_DELAY: null, PASSPORT_LOSS: 150, PERSONAL_ACCIDENT: 10_000, PERSONAL_LIABILITY: 20_000 },
    excessUsd: 100,
  },
  {
    code: 'STANDARD',
    name: 'Test Standard',
    tier: 'STANDARD',
    factor: 1.6,
    maxAge: 80,
    summary: 'Higher medical limits, plus trip cancellation, delays and baggage.',
    limits: { MEDICAL: 100_000, EVACUATION: 100_000, TRIP_CANCELLATION: 2_000, TRIP_INTERRUPTION: 1_000, BAGGAGE_LOSS: 1_000, BAGGAGE_DELAY: 200, FLIGHT_DELAY: 200, PASSPORT_LOSS: 250, PERSONAL_ACCIDENT: 25_000, PERSONAL_LIABILITY: 50_000 },
    excessUsd: 50,
  },
  {
    code: 'PREMIUM',
    name: 'Test Premium',
    tier: 'PREMIUM',
    factor: 2.4,
    maxAge: 75,
    summary: 'The highest limits and no excess.',
    limits: { MEDICAL: 250_000, EVACUATION: 250_000, TRIP_CANCELLATION: 5_000, TRIP_INTERRUPTION: 3_000, BAGGAGE_LOSS: 2_000, BAGGAGE_DELAY: 400, FLIGHT_DELAY: 500, PASSPORT_LOSS: 400, PERSONAL_ACCIDENT: 50_000, PERSONAL_LIABILITY: 100_000 },
    excessUsd: null,
  },
];
const PLAN = new Map(PLANS.map((p) => [p.code, p]));

const NOTES: Partial<Record<InsuranceCoverCode, string>> = {
  MEDICAL: 'Hospital, doctor and medicines after an accident or sudden illness. Pre-existing conditions are not covered.',
  EVACUATION: 'Transport to the nearest suitable hospital, or home.',
  TRIP_CANCELLATION: 'Non-refundable costs if you must cancel for a covered reason.',
  BAGGAGE_DELAY: 'Essentials bought after 12 hours without your bags.',
  FLIGHT_DELAY: 'After 6 hours of delay.',
};

function ageFactor(age: number) {
  if (age < 18) return 0.6;
  if (age < 60) return 1;
  if (age < 70) return 1.6;
  if (age < 80) return 2.4;
  return 3.2;
}

interface QuoteSpec {
  p: string;
  z: InsuranceZone;
  s: string;
  e: string;
  a: number[];
  c: string[];
}
const encodeKey = (q: QuoteSpec) => `MI1.${Buffer.from(JSON.stringify(q)).toString('base64url')}`;
function decodeKey(key: string): QuoteSpec | null {
  if (!key.startsWith('MI1.')) return null;
  try {
    return JSON.parse(Buffer.from(key.slice(4), 'base64url').toString()) as QuoteSpec;
  } catch {
    return null;
  }
}

/** The plan for a quote spec now (null = not offered). `bump`: the test increase per traveller, in rupees. */
function buildPlan(spec: QuoteSpec, bump = 0, at = Date.now()): SupplierInsurancePlan | null {
  const def = PLAN.get(spec.p);
  if (!def || spec.a.some((a) => a > def.maxAge)) return null;
  const days = insuranceDays(spec.s, spec.e);
  const billed = Math.max(days, MIN_DAYS);
  const nepal = spec.z === 'NEPAL';
  const currency = nepal ? 'NPR' : 'USD';
  const lim = (v: number | null) => (v === null ? null : nepal ? v * 50 : v);
  const premiums = spec.a.map((age) => round10(DAILY[spec.z] * def.factor * billed * ageFactor(age)) + bump);
  const covers: SupplierInsuranceCover[] = (Object.keys(def.limits) as InsuranceCoverCode[]).map((code) => ({ code, limit: lim(def.limits[code]), currency, note: NOTES[code] ?? null }));
  const options = [
    {
      code: 'ADVENTURE',
      label: 'Trekking and adventure sports',
      description: 'Trekking up to 6,000 m, rafting, paragliding, bungee and canyoning, which the plan otherwise excludes.',
      premiums: premiums.map((p) => round10(p * 0.35)),
    },
    ...(spec.z === 'NEPAL' || spec.z === 'ASIA'
      ? [
          {
            code: 'HELI_RESCUE',
            label: 'Helicopter rescue',
            description: `Rescue by helicopter from altitude or remote areas, up to ${nepal ? 'NPR 1,000,000' : 'USD 10,000'} per person.`,
            premiums: spec.a.map(() => round10(1_500 + 25 * Math.min(days, 30))),
          },
        ]
      : []),
  ];
  return {
    quoteKey: encodeKey(spec),
    expiresAt: new Date(at + 30 * 60_000),
    planCode: def.code,
    name: def.name,
    tier: def.tier,
    summary: def.summary,
    covers,
    excess: def.excessUsd === null ? null : { amount: lim(def.excessUsd)!, currency },
    options,
    premiums,
    total: r2(premiums.reduce((a, b) => a + b, 0)),
    currency: 'NPR',
    freeLookDays: 15,
    wordingUrl: null,
  };
}

// ---------------------------------------------------------------- state (tests can inject faults)

export interface MockInsuranceFaults {
  quote?: 'ERROR';
  /** From now on (until reset) every traveller's premium is this many rupees higher. */
  priceIncrease?: number;
  /** Next issue: TIMEOUT issues it but answers with a timeout; FAILED refuses; PENDING issues on the next lookup. */
  issue?: 'TIMEOUT' | 'FAILED' | 'PENDING';
  cancel?: 'FAILED';
}

interface Policy {
  number: string;
  reference: string;
  spec: QuoteSpec;
  options: string[];
  total: number;
  status: 'ISSUED' | 'PENDING' | 'CANCELLED';
  issuedAt: Date;
  freeLookDays: number;
}
const state = { policies: new Map<string, Policy>(), faults: {} as MockInsuranceFaults };

const resultOf = (p: Policy, message: string | null = null): SupplierPolicyResult => ({
  status: p.status,
  policyNumber: p.status === 'PENDING' ? null : p.number,
  certificateUrl: null,
  issuedAt: p.status === 'PENDING' ? null : p.issuedAt,
  total: p.total,
  currency: 'NPR',
  message,
});

/** A referred policy is issued the next time anyone looks. */
function settle(p: Policy) {
  if (p.status === 'PENDING') p.status = 'ISSUED';
  return p;
}

export class MockInsuranceSupplier implements IInsuranceSupplier {
  readonly code = 'mock-insurance';
  readonly name = 'Test insurer (mock)';
  readonly insurerName = 'Test Insurer (not a real insurer)';
  readonly productType = 'INSURANCE' as const;
  readonly capabilities: InsuranceCapabilities = { policyLookup: true, cancellation: true };

  /** Tests: forget policies and faults. */
  static reset() {
    state.policies.clear();
    state.faults = {};
  }
  static inject(f: MockInsuranceFaults) {
    state.faults = { ...state.faults, ...f };
  }

  mode(): SupplierMode {
    return 'mock';
  }
  isConfigured(): boolean {
    return true;
  }

  private async call<T>(operation: string, request: unknown, fn: () => T, bookingId?: string): Promise<T> {
    const t0 = Date.now();
    try {
      const out = fn();
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: operation === 'quote' ? { plans: (out as SupplierInsuranceQuote).plans.length } : out, durationMs: Date.now() - t0 });
      return out;
    } catch (e) {
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: null, durationMs: Date.now() - t0, error: e as Error });
      throw e;
    }
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return { ok: true, latencyMs: 0, message: 'Test insurer: made-up plans; no real policy is issued' };
  }

  async quote(q: SupplierInsuranceQuoteRequest): Promise<SupplierInsuranceQuote> {
    return this.call('quote', q, () => {
      if (state.faults.quote) {
        delete state.faults.quote;
        throw new AppError('PROVIDER_UNAVAILABLE', 'Test insurer: simulated outage during the quote');
      }
      const zone = zoneOf(q.countries);
      const ages = q.travellers.map((t) => t.age);
      const plans: SupplierInsurancePlan[] = [];
      const notOffered: SupplierInsuranceQuote['notOffered'] = [];
      for (const def of PLANS) {
        const plan = buildPlan({ p: def.code, z: zone, s: q.startDate, e: q.endDate, a: ages, c: q.countries }, state.faults.priceIncrease ?? 0);
        if (plan) plans.push(plan);
        else notOffered.push({ planName: def.name, reason: `Travellers must be ${def.maxAge} or younger.` });
      }
      return { zone, plans, notOffered, warnings: [] };
    });
  }

  async checkQuote(quoteKey: string): Promise<SupplierInsurancePlan | null> {
    return this.call('checkQuote', { quoteKey }, () => {
      const spec = decodeKey(quoteKey);
      if (!spec || spec.s < nepalToday()) return null;
      return buildPlan(spec, state.faults.priceIncrease ?? 0);
    });
  }

  async issue(r: SupplierInsuranceIssueRequest): Promise<SupplierPolicyResult> {
    return this.call(
      'issue',
      r,
      (): SupplierPolicyResult => {
        const existing = [...state.policies.values()].find((p) => p.reference === r.reference && p.status !== 'CANCELLED');
        if (existing) return resultOf(settle(existing));
        const spec = decodeKey(r.quoteKey);
        const plan = spec ? buildPlan(spec, state.faults.priceIncrease ?? 0) : null;
        const fault = state.faults.issue;
        delete state.faults.issue;
        const refuse = (message: string): SupplierPolicyResult => ({ status: 'FAILED', policyNumber: null, certificateUrl: null, issuedAt: null, total: null, currency: null, message });
        if (!spec || !plan || fault === 'FAILED') return refuse('The insurer declined to issue this policy.');
        if (spec.s < nepalToday()) return refuse('Cover can’t start in the past.');
        if (r.travellers.length !== spec.a.length) throw new AppError('VALIDATION_ERROR', 'Test insurer: the travellers don’t match the quote');
        const unknown = r.options.filter((o) => !plan.options.some((x) => x.code === o));
        if (unknown.length) return refuse(`Option not available on this plan: ${unknown.join(', ')}`);
        const total = r2(plan.total + plan.options.filter((o) => r.options.includes(o.code)).reduce((s, o) => s + o.premiums.reduce((a, b) => a + b, 0), 0));
        if (r.currency !== plan.currency || Math.abs(total - r.expectedTotal) > 0.009) {
          return { status: 'PRICE_CHANGED', policyNumber: null, certificateUrl: null, issuedAt: null, total, currency: plan.currency, message: `The premium is now ${plan.currency} ${total}.` };
        }
        const number = `TP-${(n32(`${r.reference}:${Date.now()}`) % 90_000_000) + 10_000_000}`;
        const p: Policy = { number, reference: r.reference, spec, options: r.options, total, status: fault === 'PENDING' ? 'PENDING' : 'ISSUED', issuedAt: new Date(), freeLookDays: plan.freeLookDays };
        state.policies.set(number, p);
        if (fault === 'TIMEOUT') throw new AppError('PROVIDER_TIMEOUT', 'Test insurer: the policy was issued but the answer timed out');
        return resultOf(p, fault === 'PENDING' ? 'Referred to an underwriter: not issued yet' : null);
      },
      r.bookingId,
    );
  }

  async getPolicy(policyNumber: string): Promise<SupplierPolicyResult | null> {
    const p = state.policies.get(policyNumber);
    return p ? resultOf(settle(p)) : null;
  }

  async findPolicy(reference: string): Promise<SupplierPolicyResult | null> {
    const p = [...state.policies.values()].find((x) => x.reference === reference);
    return p ? resultOf(settle(p)) : null;
  }

  private freeLook(p: Policy): string | null {
    const issued = new Date(p.issuedAt.getTime() + 5.75 * 3600_000).toISOString().slice(0, 10);
    return freeLookUntil(issued, p.spec.s, p.freeLookDays);
  }

  async quoteCancellation(policyNumber: string): Promise<InsuranceCancellationQuote> {
    return this.call('quoteCancellation', { policyNumber }, (): InsuranceCancellationQuote => {
      const p = state.policies.get(policyNumber);
      if (!p) return { allowed: false, reason: 'The insurer has no such policy.' };
      if (p.status === 'CANCELLED') return { allowed: false, reason: 'This policy is already cancelled.' };
      const until = this.freeLook(p);
      if (!until || nepalToday() > until) return { allowed: false, reason: 'The free-look period is over, or the trip has started: the policy can no longer be cancelled.' };
      return { allowed: true, refund: p.total, currency: 'NPR' };
    });
  }

  async cancel(policyNumber: string): Promise<InsuranceCancellationResult> {
    return this.call('cancel', { policyNumber }, (): InsuranceCancellationResult => {
      const p = state.policies.get(policyNumber);
      if (state.faults.cancel) {
        delete state.faults.cancel;
        return { status: 'FAILED', refund: 0, currency: 'NPR', cancellationReference: null, message: 'Test insurer: the cancellation was refused' };
      }
      const until = p ? this.freeLook(p) : null;
      if (!p || p.status === 'CANCELLED' || !until || nepalToday() > until) return { status: 'FAILED', refund: 0, currency: 'NPR', cancellationReference: null, message: 'This policy can no longer be cancelled' };
      p.status = 'CANCELLED';
      return { status: 'CANCELLED', refund: p.total, currency: 'NPR', cancellationReference: `PCX-${n32(`cxl:${p.number}`) % 1_000_000}`, message: null };
    });
  }
}
