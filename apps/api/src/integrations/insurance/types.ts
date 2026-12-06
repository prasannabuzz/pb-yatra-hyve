import type { InsuranceCoverCode, InsuranceTier, InsuranceZone } from '@yatrahyve/shared';
import type { SupplierAdapter } from '../suppliers/types';

/**
 * Insurer contract (6.6). It follows what travel insurers expose to agents: a quote for a single trip (countries,
 * dates, the travellers' ages, residence) returns plans with their covers, limits, excess, optional covers and a
 * premium per traveller under a quote key with an expiry; a policy is issued from the quote key with the travellers'
 * names, dates of birth and passports, and can be looked up by the insurer's policy number or by our reference; a
 * policy can be cancelled during the insurer's free-look period for a refund of the premium. Amounts are in the
 * insurer's currency.
 *
 * No live adapter exists yet: no insurer partnership is in place and YatraHyve must be authorised to sell insurance
 * (docs/insurance.md). The test insurer (`mock-insurance`) implements this contract.
 */

export interface InsuranceCapabilities {
  /** Policies can be found by our reference (`findPolicy`), so a timed-out issue is never repeated blindly. */
  policyLookup: boolean;
  /** Cancellation through the API during the free-look period (otherwise Operations handles it with the insurer). */
  cancellation: boolean;
}

export interface SupplierInsuranceQuoteRequest {
  countries: string[];
  startDate: string;
  endDate: string;
  /** Age of each traveller on the start date. */
  travellers: { age: number }[];
  /** Country of residence (ISO). */
  residence: string;
}

export interface SupplierInsuranceCover {
  code: InsuranceCoverCode;
  /** null = not covered. */
  limit: number | null;
  currency: string;
  note: string | null;
}

export interface SupplierInsuranceOption {
  code: string;
  label: string;
  description: string;
  /** Per traveller, in the quote's order, in `currency`. */
  premiums: number[];
}

export interface SupplierInsurancePlan {
  /** Identifies the plan and the quote: what `issue` is called with. */
  quoteKey: string;
  /** The quote can be issued until then. */
  expiresAt: Date;
  planCode: string;
  name: string;
  tier: InsuranceTier;
  summary: string;
  covers: SupplierInsuranceCover[];
  excess: { amount: number; currency: string } | null;
  options: SupplierInsuranceOption[];
  /** Per traveller, in the quote's order (they add up to `total`). */
  premiums: number[];
  total: number;
  currency: string;
  freeLookDays: number;
  wordingUrl: string | null;
}

export interface SupplierInsuranceQuote {
  zone: InsuranceZone;
  plans: SupplierInsurancePlan[];
  /** Plans the insurer won't offer for these travellers, with why (an age limit). */
  notOffered: { planName: string; reason: string }[];
  warnings: string[];
}

export interface SupplierInsuranceIssueRequest {
  bookingId: string;
  quoteKey: string;
  /** Option codes chosen. */
  options: string[];
  /** Our reference: the insurer stores it, and `findPolicy` finds the policy by it. */
  reference: string;
  holder: { name: string; email: string; phone: string };
  travellers: { title: string; firstName: string; lastName: string; dateOfBirth: string; passportNumber: string | null; passportCountry: string | null }[];
  /** What we expect to pay (quote currency): the insurer refuses if it differs. */
  expectedTotal: number;
  currency: string;
}

/**
 * A policy's state. ISSUED: in force (only on the insurer's explicit answer). PENDING: no clear answer yet (referred
 * to an underwriter, a timeout): look it up, never issue again blindly. FAILED: refused. PRICE_CHANGED: the premium
 * moved (nothing issued). CANCELLED: cancelled.
 */
export interface SupplierPolicyResult {
  status: 'ISSUED' | 'PENDING' | 'FAILED' | 'PRICE_CHANGED' | 'CANCELLED';
  policyNumber: string | null;
  certificateUrl: string | null;
  issuedAt: Date | null;
  total: number | null;
  currency: string | null;
  message: string | null;
}

export type InsuranceCancellationQuote = { allowed: true; refund: number; currency: string } | { allowed: false; reason: string };

export interface InsuranceCancellationResult {
  status: 'CANCELLED' | 'PENDING' | 'FAILED';
  refund: number;
  currency: string;
  cancellationReference: string | null;
  message: string | null;
}

export interface IInsuranceSupplier extends SupplierAdapter {
  readonly productType: 'INSURANCE';
  readonly capabilities: InsuranceCapabilities;
  /** The insurer's name, as printed on the policy. */
  readonly insurerName: string;
  quote(q: SupplierInsuranceQuoteRequest): Promise<SupplierInsuranceQuote>;
  /** The plan as it stands now for this quote key, or null when it can't be issued any more. */
  checkQuote(quoteKey: string): Promise<SupplierInsurancePlan | null>;
  issue(r: SupplierInsuranceIssueRequest): Promise<SupplierPolicyResult>;
  /** null when the insurer has no such policy. */
  getPolicy(policyNumber: string): Promise<SupplierPolicyResult | null>;
  /** null when no policy carries our reference. */
  findPolicy(reference: string): Promise<SupplierPolicyResult | null>;
  quoteCancellation(policyNumber: string): Promise<InsuranceCancellationQuote>;
  cancel(policyNumber: string): Promise<InsuranceCancellationResult>;
}
