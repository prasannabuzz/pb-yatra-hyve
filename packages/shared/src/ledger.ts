/**
 * Double-entry ledger (milestone 1.5).
 *
 * Every money movement is a journal whose entries sum to zero. Entry amounts are signed: positive =
 * debit, negative = credit. An account's balance is the sum of its entries; for credit-normal accounts
 * (liabilities, revenue) we show it negated, so a wallet holding NPR 1,000 shows +1,000.
 */
export const LEDGER_ACCOUNT_TYPES = [
  'AGENCY_WALLET',
  'CUSTOMER_FUNDS',
  'REFUNDS_PAYABLE',
  'SUPPLIER_PAYABLE',
  'PLATFORM_REVENUE',
  'GATEWAY_CLEARING',
  'BANK',
  'CANCELLATION_SUSPENSE',
  'MANUAL_ADJUSTMENTS',
  'GATEWAY_FEES',
  'PROMOTIONAL_DISCOUNTS',
] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];

export const LEDGER_ACCOUNT_INFO: Record<LedgerAccountType, { label: string; normal: 'DEBIT' | 'CREDIT'; help: string }> = {
  AGENCY_WALLET: { label: 'Agency wallet', normal: 'CREDIT', help: 'What we hold for an agency. Negative means the agency is using credit.' },
  CUSTOMER_FUNDS: { label: 'Customer funds held', normal: 'CREDIT', help: 'Paid by customers for bookings not yet ticketed or refunded.' },
  REFUNDS_PAYABLE: { label: 'Refunds payable', normal: 'CREDIT', help: 'Refunds approved but not yet paid out.' },
  SUPPLIER_PAYABLE: { label: 'Supplier payable', normal: 'CREDIT', help: 'Net fares owed to a supplier for issued tickets.' },
  PLATFORM_REVENUE: { label: 'YatraHyve revenue', normal: 'CREDIT', help: 'Markup + service fees − discount rules − agency commission on issued tickets. Coupons are booked separately, under Coupon discounts.' },
  GATEWAY_CLEARING: { label: 'Gateway clearing', normal: 'DEBIT', help: 'Money a payment gateway has collected for us and not yet settled.' },
  BANK: { label: 'Bank', normal: 'DEBIT', help: 'Our bank account: agency deposits, customer bank transfers and gateway settlements in; supplier payments out.' },
  CANCELLATION_SUSPENSE: { label: 'Cancellation suspense', normal: 'DEBIT', help: 'Refunds on issued tickets, to be settled with the supplier.' },
  MANUAL_ADJUSTMENTS: { label: 'Manual adjustments', normal: 'DEBIT', help: 'Approved manual wallet corrections.' },
  GATEWAY_FEES: { label: 'Gateway fees', normal: 'DEBIT', help: 'Fees a payment gateway kept from a settlement (an expense).' },
  PROMOTIONAL_DISCOUNTS: { label: 'Coupon discounts', normal: 'DEBIT', help: 'What coupon codes took off issued tickets (a marketing cost, set against revenue).' },
};

export const JOURNAL_KINDS = [
  'WALLET_TOPUP',
  'WALLET_ADJUSTMENT',
  'WALLET_BOOKING_DEBIT',
  'WALLET_REFUND_CREDIT',
  'PAYMENT_CAPTURED',
  'BOOKING_TICKETED',
  'COMMISSION_REVERSED',
  'REFUND_QUEUED',
  'REFUND_PAID',
  'GATEWAY_SETTLEMENT',
  'SUPPLIER_PAYMENT',
] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

export const JOURNAL_KIND_LABELS: Record<JournalKind, string> = {
  WALLET_TOPUP: 'Wallet top-up',
  WALLET_ADJUSTMENT: 'Manual adjustment',
  WALLET_BOOKING_DEBIT: 'Booking paid from wallet',
  WALLET_REFUND_CREDIT: 'Refund to wallet',
  PAYMENT_CAPTURED: 'Payment received',
  BOOKING_TICKETED: 'Ticket issued',
  COMMISSION_REVERSED: 'Commission reversed',
  REFUND_QUEUED: 'Refund approved',
  REFUND_PAID: 'Refund paid out',
  GATEWAY_SETTLEMENT: 'Gateway settled to bank',
  SUPPLIER_PAYMENT: 'Payment to supplier',
};

export interface LedgerAccountView {
  id: string;
  code: string;
  type: LedgerAccountType;
  name: string;
  normal: 'DEBIT' | 'CREDIT';
  /** In the account's normal direction (a wallet with money in it is positive). */
  balance: number;
  agencyId: string | null;
}

export interface JournalEntryView {
  accountId: string;
  accountCode: string;
  accountName: string;
  /** Signed: + debit, − credit. */
  amount: number;
  memo: string | null;
}

export interface JournalView {
  id: string;
  reference: string;
  kind: JournalKind;
  description: string;
  bookingReference: string | null;
  agency: { id: string; code: string; name: string } | null;
  actorType: string;
  actorName: string | null;
  approvedByName: string | null;
  createdAt: string;
  /** Sum of debits (= sum of credits). */
  amount: number;
  entries: JournalEntryView[];
}

export interface WalletSummary {
  agencyId: string;
  agencyCode: string;
  agencyName: string;
  agencyStatus: string;
  currency: string;
  /** Money held for the agency. Negative = drawn on credit. */
  balance: number;
  creditLimit: number;
  /** balance + credit limit: what the agency can spend now. */
  available: number;
  /** Credit in use (what the agency owes us). */
  outstanding: number;
  pendingTopups: number;
}

export interface StatementLine {
  date: string;
  journalReference: string;
  kind: JournalKind;
  description: string;
  bookingReference: string | null;
  /** + money in, − money out (from the agency's point of view). */
  amount: number;
  balance: number;
}

export interface WalletStatement {
  agency: { id: string; code: string; name: string };
  from: string;
  to: string;
  openingBalance: number;
  closingBalance: number;
  totalIn: number;
  totalOut: number;
  lines: StatementLine[];
}

export const TOPUP_METHODS = ['BANK_TRANSFER', 'CHEQUE', 'CASH', 'OTHER'] as const;
export type TopupMethod = (typeof TOPUP_METHODS)[number];
export const TOPUP_METHOD_LABELS: Record<TopupMethod, string> = { BANK_TRANSFER: 'Bank transfer', CHEQUE: 'Cheque', CASH: 'Cash deposit', OTHER: 'Other' };
export const TOPUP_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type TopupStatus = (typeof TOPUP_STATUSES)[number];

export interface TopupView {
  id: string;
  reference: string;
  agency: { id: string; code: string; name: string };
  amount: number;
  method: TopupMethod;
  bankReference: string;
  depositedAt: string | null;
  note: string | null;
  status: TopupStatus;
  requestedBy: { type: 'agency' | 'staff'; name: string | null };
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  journalReference: string | null;
  createdAt: string;
}

export interface LedgerCheckView {
  id: string;
  ranAt: string;
  ok: boolean;
  accountsChecked: number;
  /** Accounts whose cached balance differs from the sum of their entries. */
  mismatches: { code: string; cached: number; computed: number }[];
  unbalancedJournals: number;
  /** Booking journals that were missing and have now been posted. */
  posted: number;
}
