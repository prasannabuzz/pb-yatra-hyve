import type { SupportTicketChip } from './support';
/**
 * Finance (3.5): one refund workflow, payment monitoring and reconciliation, gateway settlements, supplier
 * payables, agency receivables, and invoices / credit notes. Money is NPR with two decimals; the helpers
 * here work in paisa to avoid rounding drift.
 */

// ---------------------------------------------------------------- refunds

/**
 * REQUESTED → (approve) PENDING → (pay) PROCESSED, or REQUESTED → (reject) REJECTED.
 * `PENDING` and `PROCESSED` keep their pre-3.5 values: approved and waiting to be paid, and paid.
 */
export const REFUND_STATUSES = ['REQUESTED', 'PENDING', 'PROCESSED', 'REJECTED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  REQUESTED: 'To approve',
  PENDING: 'Approved, to pay',
  PROCESSED: 'Paid',
  REJECTED: 'Rejected',
};

export const REFUND_EVENT_ACTIONS = ['REQUESTED', 'APPROVED', 'REJECTED', 'PAID'] as const;
export type RefundEventAction = (typeof REFUND_EVENT_ACTIONS)[number];

export interface RefundEventView {
  action: RefundEventAction;
  amount: number;
  note: string | null;
  actorType: 'staff' | 'system' | 'customer';
  actorName: string | null;
  at: string;
}

export interface AdminRefundRow {
  id: string;
  bookingReference: string;
  productType: string;
  provider: string;
  customer: string;
  status: RefundStatus;
  amount: number;
  /** What was asked for, when the approver lowered it. */
  requestedAmount: number | null;
  /** Most that can be refunded: the payment's captured amount. */
  maxAmount: number;
  reason: string | null;
  gateway: string | null;
  merchantReference: string | null;
  gatewayReference: string | null;
  requestedBy: { type: 'staff' | 'system' | 'customer'; id: string | null; name: string | null };
  approvedByName: string | null;
  approvedAt: string | null;
  decisionNote: string | null;
  processedAt: string | null;
  createdAt: string;
  /** A payout is waiting for a second person in Approvals. */
  payoutPendingApproval: boolean;
  events: RefundEventView[];
  /** 3.6: support requests about this booking. */
  supportTickets: SupportTicketChip[];
}

export interface RefundCounts {
  REQUESTED: number;
  PENDING: number;
  PROCESSED: number;
  REJECTED: number;
  /** Amount waiting to be approved and to be paid. */
  toApproveAmount: number;
  toPayAmount: number;
}

// ---------------------------------------------------------------- payment monitoring and reconciliation

export interface GatewayMonitorRow {
  gateway: string;
  /** Last 24 hours. */
  initiated: number;
  succeeded: number;
  failed: number;
  pending: number;
  /** succeeded / (succeeded + failed); null when neither. */
  successRate: number | null;
  collected: number;
  /** PENDING for longer than the stuck threshold (gateways only; bank transfers have their own queue). */
  stuck: number;
}

export interface GatewayReconRow {
  gateway: string;
  /** Payments captured in the period (verified amount). */
  captured: { count: number; amount: number };
  /** The ledger's PAYMENT_CAPTURED postings for those payments. */
  ledgerCaptured: number;
  refundsPaid: { count: number; amount: number };
  ledgerRefundsPaid: number;
  /** Gross of settlements posted with a settlement date in the period. */
  settled: number;
  /** Gateway clearing balance now: collected and not yet settled to the bank. */
  clearingBalance: number | null;
  /** Captured payments (any date) not on a posted settlement. */
  unsettled: { count: number; amount: number };
  /** captured − ledgerCaptured and refundsPaid − ledgerRefundsPaid; both should be 0. */
  difference: number;
}

export const RECON_EXCEPTION_KINDS = ['CAPTURE_NOT_POSTED', 'CAPTURE_AMOUNT_DIFFERS', 'REFUND_NOT_POSTED', 'STUCK_PENDING', 'NOT_SETTLED'] as const;
export type ReconExceptionKind = (typeof RECON_EXCEPTION_KINDS)[number];
export const RECON_EXCEPTION_LABELS: Record<ReconExceptionKind, string> = {
  CAPTURE_NOT_POSTED: 'Payment not in the ledger',
  CAPTURE_AMOUNT_DIFFERS: 'Ledger amount differs',
  REFUND_NOT_POSTED: 'Refund payout not in the ledger',
  STUCK_PENDING: 'Payment stuck pending',
  NOT_SETTLED: 'Not settled by the gateway',
};

export interface ReconException {
  kind: ReconExceptionKind;
  gateway: string;
  bookingReference: string;
  paymentId: string | null;
  refundId: string | null;
  merchantReference: string | null;
  amount: number;
  ledgerAmount: number | null;
  at: string;
  detail: string;
}

export interface ReconciliationView {
  from: string;
  to: string;
  monitor: GatewayMonitorRow[];
  gateways: GatewayReconRow[];
  exceptions: ReconException[];
  /** Thresholds used, so the UI can explain them. */
  stuckAfterMinutes: number;
  settleWithinDays: number;
  latestCheck: { at: string; ok: boolean } | null;
}

// ---------------------------------------------------------------- gateway settlements

export const SETTLEMENT_STATUSES = ['DRAFT', 'POSTED', 'DISCARDED'] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];
export const SETTLEMENT_LINE_MATCHES = ['MATCHED', 'AMOUNT_MISMATCH', 'NOT_FOUND', 'ALREADY_SETTLED', 'DUPLICATE'] as const;
export type SettlementLineMatch = (typeof SETTLEMENT_LINE_MATCHES)[number];
export const SETTLEMENT_LINE_MATCH_LABELS: Record<SettlementLineMatch, string> = {
  MATCHED: 'Matched',
  AMOUNT_MISMATCH: 'Amount differs',
  NOT_FOUND: 'No such payment',
  ALREADY_SETTLED: 'Already settled',
  DUPLICATE: 'Twice in this file',
};

export interface SettlementLineView {
  rowNumber: number;
  merchantReference: string | null;
  gatewayReference: string | null;
  amount: number;
  fee: number;
  match: SettlementLineMatch;
  /** Our amount for the matched payment or refund (negative for a refund). */
  expectedAmount: number | null;
  /** The booking, or for an agency's online wallet top-up (5.5) the top-up's reference. */
  bookingReference: string | null;
  kind: 'PAYMENT' | 'REFUND' | 'TOPUP' | null;
}

export interface SettlementView {
  id: string;
  reference: string;
  gateway: string;
  settlementDate: string;
  bankReference: string;
  status: SettlementStatus;
  gross: number;
  fees: number;
  net: number;
  lineCount: number;
  /** Lines that aren't MATCHED. A settlement can only be posted when this is 0. */
  exceptionCount: number;
  note: string | null;
  uploadedByName: string;
  uploadedAt: string;
  postedByName: string | null;
  postedAt: string | null;
  journalReference: string | null;
  lines?: SettlementLineView[];
}

/** Column names accepted in a settlement CSV (case and spacing ignored). */
export const SETTLEMENT_COLUMNS = {
  merchantReference: ['merchant_reference', 'merchant reference', 'transaction_uuid', 'purchase_order_id', 'order_id', 'product_id', 'merchant_txn_id'],
  gatewayReference: ['gateway_reference', 'gateway reference', 'ref_id', 'refid', 'pidx', 'transaction_id', 'txn_id', 'reference'],
  amount: ['amount', 'total_amount', 'gross_amount', 'txn_amount'],
  fee: ['fee', 'fees', 'commission', 'service_charge', 'charge'],
} as const;

export interface SettlementCsvRow {
  rowNumber: number;
  merchantReference: string | null;
  gatewayReference: string | null;
  amount: number;
  fee: number;
}

/** RFC 4180-ish: quoted fields, doubled quotes, CRLF or LF. Blank lines are skipped. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const MONEY_RE = /^-?\d+(\.\d{1,2})?$/;

/**
 * Reads a gateway settlement CSV into rows. Needs an amount column and a merchant or gateway reference
 * column; fee is optional. Amounts may use thousands separators; a refund is a negative amount.
 */
export function readSettlementCsv(text: string, maxRows = 5000): { rows: SettlementCsvRow[]; errors: string[] } {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], errors: ['The file has no data rows'] };
  const head = table[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const col = (names: readonly string[]) => head.findIndex((h) => names.map((n) => n.replace(/\s+/g, '_')).includes(h));
  const mi = col(SETTLEMENT_COLUMNS.merchantReference);
  const gi = col(SETTLEMENT_COLUMNS.gatewayReference);
  const ai = col(SETTLEMENT_COLUMNS.amount);
  const fi = col(SETTLEMENT_COLUMNS.fee);
  const errors: string[] = [];
  if (ai < 0) errors.push('No amount column (expected one of: amount, total_amount, gross_amount)');
  if (mi < 0 && gi < 0) errors.push('No reference column (expected merchant_reference or gateway_reference)');
  if (errors.length) return { rows: [], errors };
  if (table.length - 1 > maxRows) return { rows: [], errors: [`At most ${maxRows} rows per file`] };
  const rows: SettlementCsvRow[] = [];
  const num = (raw: string | undefined, row: number, what: string) => {
    const v = (raw ?? '').trim().replace(/,/g, '').replace(/^(NPR|Rs\.?)\s*/i, '');
    if (v === '') return what === 'fee' ? 0 : NaN;
    if (!MONEY_RE.test(v)) {
      errors.push(`Row ${row}: ${what} "${raw}" is not a number`);
      return NaN;
    }
    return Number(v);
  };
  for (let i = 1; i < table.length; i++) {
    const r = table[i];
    const rowNumber = i + 1;
    const ref = (k: number) => (k >= 0 ? (r[k] ?? '').trim() || null : null);
    const merchantReference = ref(mi);
    const gatewayReference = ref(gi);
    if (!merchantReference && !gatewayReference) {
      errors.push(`Row ${rowNumber}: no reference`);
      continue;
    }
    const amount = num(r[ai], rowNumber, 'amount');
    const fee = fi >= 0 ? num(r[fi], rowNumber, 'fee') : 0;
    if (Number.isNaN(amount) || Number.isNaN(fee)) continue;
    if (amount === 0) {
      errors.push(`Row ${rowNumber}: amount is 0`);
      continue;
    }
    rows.push({ rowNumber, merchantReference, gatewayReference, amount, fee: Math.abs(fee) });
  }
  return { rows, errors };
}

// ---------------------------------------------------------------- supplier payables and agency receivables

export interface SupplierPayableRow {
  code: string;
  name: string;
  productType: string;
  /** What we owe now. Negative = we've paid ahead (a deposit with the supplier). */
  payable: number;
  issued30d: number;
  paid30d: number;
  lastPayment: { at: string; amount: number; bankReference: string | null } | null;
  terms: { model: string | null; cycle: string | null; paymentTermsDays: number | null; creditLimit: number | null };
  /** Payments waiting for a second person in Approvals. */
  pendingApprovals: number;
  /** The currency we pay this supplier in (6.1). NPR for most. */
  currency: string;
  /**
   * For a foreign-currency supplier: what we owe in its currency, and the average rupee rate it was booked at.
   * A payment clears the rupee value at that rate; the rest is an exchange gain or loss.
   */
  foreign: { payable: number; bookedRate: number | null } | null;
}

export const RECEIVABLE_BUCKETS = ['0-15', '16-30', '31-60', '61+'] as const;
export type ReceivableBucket = (typeof RECEIVABLE_BUCKETS)[number];

export const receivableBucketOf = (days: number): ReceivableBucket => (days <= 15 ? '0-15' : days <= 30 ? '16-30' : days <= 60 ? '31-60' : '61+');

export interface ReceivableRow {
  agencyId: string;
  agencyCode: string;
  agencyName: string;
  agencyStatus: string;
  outstanding: number;
  creditLimit: number;
  /** outstanding / creditLimit; null without a limit. */
  utilisation: number | null;
  /** When the wallet last went below zero. */
  owingSince: string;
  daysOwing: number;
  bucket: ReceivableBucket;
  lastTopup: { at: string; amount: number } | null;
}

export interface ReceivablesView {
  rows: ReceivableRow[];
  totals: { outstanding: number; agencies: number; byBucket: Record<ReceivableBucket, number> };
}

// ---------------------------------------------------------------- invoices

export const INVOICE_KINDS = ['INVOICE', 'CREDIT_NOTE'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

export interface InvoiceLineView {
  description: string;
  /** VAT treatment of this line on OUR invoice. */
  tax: 'EXEMPT' | 'TAXABLE';
  /** Inclusive of VAT for a taxable line. Negative on a credit note. */
  amount: number;
}

export interface InvoiceView {
  id: string;
  number: string;
  kind: InvoiceKind;
  fiscalYear: string;
  issuedAt: string;
  bookingReference: string;
  productType: string;
  /** For a credit note: the invoice it corrects. */
  originalNumber: string | null;
  refundId: string | null;
  seller: { name: string; pan: string | null; address: string | null };
  buyer: { name: string; pan: string | null; email: string | null };
  /** Fare collected on the supplier's behalf (not our supply). */
  supplierAmount: number;
  /** Our own charges, VAT inclusive. */
  serviceAmount: number;
  taxableAmount: number;
  vatAmount: number;
  vatRate: number;
  total: number;
  lines: InvoiceLineView[];
}

const toP = (n: number) => Math.round(n * 100);
const fromP = (p: number) => p / 100;

/** Splits a VAT-inclusive amount: VAT = amount × rate / (100 + rate), rounded to the paisa. */
export function vatInclusive(amount: number, ratePercent: number): { taxable: number; vat: number } {
  const p = toP(amount);
  const vat = ratePercent > 0 ? Math.round((p * ratePercent) / (100 + ratePercent)) : 0;
  return { taxable: fromP(p - vat), vat: fromP(vat) };
}

/**
 * What an invoice for a ticketed booking contains: the supplier's net fare (collected on its behalf, exempt
 * on our invoice) and our charges (total − net fare), VAT inclusive.
 */
export function invoiceSplit(b: { total: number; netFare: number }, ratePercent: number) {
  const totalP = toP(b.total);
  const supplierP = Math.min(totalP, Math.max(0, toP(b.netFare)));
  const service = fromP(totalP - supplierP);
  const { taxable, vat } = vatInclusive(service, ratePercent);
  return { supplierAmount: fromP(supplierP), serviceAmount: service, taxableAmount: taxable, vatAmount: vat, total: fromP(totalP) };
}

/**
 * A credit note for a refund: the refund gives back the supplier's part first, then our charges. Returns
 * positive amounts (stored negated on the credit note).
 */
export function creditNoteSplit(invoice: { supplierAmount: number; serviceAmount: number }, refund: number, ratePercent: number) {
  const refundP = Math.min(toP(refund), toP(invoice.supplierAmount) + toP(invoice.serviceAmount));
  const supplierP = Math.min(refundP, toP(invoice.supplierAmount));
  const service = fromP(refundP - supplierP);
  const { taxable, vat } = vatInclusive(service, ratePercent);
  return { supplierAmount: fromP(supplierP), serviceAmount: service, taxableAmount: taxable, vatAmount: vat, total: fromP(refundP) };
}

/**
 * Fiscal year label for a Nepal-time date, e.g. "2026-27" when the year starts on 16 July. The start is
 * configurable because 1 Shrawan moves between 16 and 17 July.
 */
export function fiscalYearOf(nepalDate: string, startMonthDay = '07-16'): string {
  const [y, md] = [Number(nepalDate.slice(0, 4)), nepalDate.slice(5, 10)];
  const start = md >= startMonthDay ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export const invoiceNumber = (kind: InvoiceKind, fiscalYear: string, n: number) => `${kind === 'INVOICE' ? 'YH' : 'YH-CN'}/${fiscalYear}/${String(n).padStart(6, '0')}`;
