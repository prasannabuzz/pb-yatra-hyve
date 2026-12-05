/**
 * Supplier management (3.4): who the supplier is, whether we've verified them, who to call, what
 * commission they agreed to, how we settle with them, and which routes we sell. This sits beside the
 * integration settings (mode, credentials, rate limit, health) in `suppliers.ts`.
 */

export const SUPPLIER_VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'SUSPENDED'] as const;
export type SupplierVerificationStatus = (typeof SUPPLIER_VERIFICATION_STATUSES)[number];
export const SUPPLIER_VERIFICATION_LABELS: Record<SupplierVerificationStatus, string> = {
  PENDING: 'Not verified',
  VERIFIED: 'Verified',
  SUSPENDED: 'Suspended',
};

export const SUPPLIER_CONTACT_ROLES = ['ACCOUNT_MANAGER', 'OPERATIONS', 'FINANCE', 'TECHNICAL', 'ESCALATION'] as const;
export type SupplierContactRole = (typeof SUPPLIER_CONTACT_ROLES)[number];
export const SUPPLIER_CONTACT_ROLE_LABELS: Record<SupplierContactRole, string> = {
  ACCOUNT_MANAGER: 'Account manager',
  OPERATIONS: 'Operations / reservations',
  FINANCE: 'Finance / settlement',
  TECHNICAL: 'Technical / API',
  ESCALATION: 'Escalation',
};

export const SETTLEMENT_MODELS = ['PREPAID_DEPOSIT', 'CREDIT', 'PAY_PER_BOOKING'] as const;
export type SettlementModel = (typeof SETTLEMENT_MODELS)[number];
export const SETTLEMENT_MODEL_LABELS: Record<SettlementModel, string> = {
  PREPAID_DEPOSIT: 'Prepaid deposit (we top up, bookings draw it down)',
  CREDIT: 'Credit (we pay after each cycle)',
  PAY_PER_BOOKING: 'Pay per booking',
};

export const SETTLEMENT_CYCLES = ['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY'] as const;
export type SettlementCycle = (typeof SETTLEMENT_CYCLES)[number];
export const SETTLEMENT_CYCLE_LABELS: Record<SettlementCycle, string> = { DAILY: 'Daily', WEEKLY: 'Weekly', FORTNIGHTLY: 'Fortnightly', MONTHLY: 'Monthly' };

export interface SupplierProfile {
  legalName: string | null;
  tradeName: string | null;
  registrationNumber: string | null;
  taxNumber: string | null;
  country: string;
  address: string | null;
  website: string | null;
  notes: string | null;
  verification: {
    status: SupplierVerificationStatus;
    note: string | null;
    byName: string | null;
    at: string | null;
  };
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface SupplierContact {
  id: string;
  name: string;
  role: SupplierContactRole;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
}

export interface SupplierContactInput {
  name: string;
  role: SupplierContactRole;
  email?: string | null;
  phone?: string | null;
  isPrimary?: boolean;
}

export type AgreementState = 'ACTIVE' | 'UPCOMING' | 'ENDED';

/** A pricing rule that passes on more commission than the agreement gives. */
export interface AgreementMismatch {
  ruleId: string;
  ruleName: string;
  message: string;
}

export interface SupplierAgreement {
  id: string;
  reference: string;
  calc: 'FIXED' | 'PERCENT';
  value: number;
  capPerPax: number | null;
  paxType: 'ADULT' | 'CHILD' | null;
  validFrom: string;
  validTo: string | null;
  notes: string | null;
  state: AgreementState;
  createdByName: string;
  createdAt: string;
  /** Only worked out for active agreements. */
  mismatches: AgreementMismatch[];
}

export interface SupplierAgreementInput {
  reference: string;
  calc: 'FIXED' | 'PERCENT';
  value: number;
  capPerPax?: number | null;
  paxType?: 'ADULT' | 'CHILD' | null;
  validFrom: string;
  validTo?: string | null;
  notes?: string | null;
}

/** An active SUPPLIER_COMMISSION pricing rule for this supplier, shown beside the agreements. */
export interface SupplierCommissionRule {
  id: string;
  name: string;
  calc: 'FIXED' | 'PERCENT';
  value: number;
  maxAmount: number | null;
  paxType: string | null;
}

export interface SettlementTerms {
  model: SettlementModel | null;
  cycle: SettlementCycle | null;
  paymentTermsDays: number | null;
  creditLimit: number | null;
  notes: string | null;
  /** The currency we pay the supplier in (6.1): NPR, or one of FX_CURRENCIES. */
  currency: string;
}

export interface SupplierSettlement {
  terms: SettlementTerms;
  /** What we owe the supplier now, from the ledger (SUPPLIER_PAYABLE account). */
  payable: number;
  /** Net fares on tickets issued in the last 30 days. */
  issued30d: number;
  /** payable / creditLimit when on credit, else null. */
  creditUsed: number | null;
}

export interface SupplierRoute {
  origin: string;
  destination: string;
  originName: string | null;
  destinationName: string | null;
  /** Bookings in the last 30 days. */
  bookings30d: number;
  pause: { id: string; reason: string; byName: string; at: string } | null;
}

export interface SupplierAvailability {
  /** Where the route list comes from: the supplier's own list, or our booking history. */
  source: 'supplier' | 'bookings';
  routes: SupplierRoute[];
  /** Paused routes that aren't in `routes`. */
  otherPauses: SupplierRoute[];
}

export interface SupplierManagementView {
  code: string;
  profile: SupplierProfile;
  contacts: SupplierContact[];
  agreements: SupplierAgreement[];
  commissionRules: SupplierCommissionRule[];
  settlement: SupplierSettlement;
  availability: SupplierAvailability;
}

export const agreementState = (a: { validFrom: string; validTo: string | null }, today: string): AgreementState =>
  a.validFrom > today ? 'UPCOMING' : a.validTo && a.validTo < today ? 'ENDED' : 'ACTIVE';

/**
 * Pricing rules that pass on more commission than an agreement gives, for the passenger types they overlap.
 * Only like-for-like is compared (fixed with fixed, percent with percent, and a fixed rule against a
 * percent agreement's cap).
 */
export function agreementMismatches(a: Pick<SupplierAgreement, 'calc' | 'value' | 'capPerPax' | 'paxType'>, rules: SupplierCommissionRule[]): AgreementMismatch[] {
  const out: AgreementMismatch[] = [];
  const npr = (n: number) => `NPR ${n.toLocaleString('en-IN')}`;
  for (const r of rules) {
    if (a.paxType && r.paxType && r.paxType !== a.paxType) continue;
    if (r.calc === a.calc && r.value > a.value) {
      out.push({ ruleId: r.id, ruleName: r.name, message: a.calc === 'FIXED' ? `passes on ${npr(r.value)} per passenger; the agreement gives ${npr(a.value)}` : `passes on ${r.value}%; the agreement gives ${a.value}%` });
    } else if (a.calc === 'PERCENT' && a.capPerPax != null && r.calc === 'FIXED' && r.value > a.capPerPax) {
      out.push({ ruleId: r.id, ruleName: r.name, message: `passes on ${npr(r.value)} per passenger; the agreement is capped at ${npr(a.capPerPax)}` });
    } else if (a.calc === 'PERCENT' && a.capPerPax != null && r.calc === 'PERCENT' && r.maxAmount != null && r.maxAmount > a.capPerPax) {
      out.push({ ruleId: r.id, ruleName: r.name, message: `caps at ${npr(r.maxAmount)}; the agreement is capped at ${npr(a.capPerPax)}` });
    }
  }
  return out;
}
