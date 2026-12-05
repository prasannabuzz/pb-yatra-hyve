/**
 * DEMO DATA — design preview only (/preview/admin): reconciliation, gateway settlements, supplier
 * payables, agency receivables and invoices (3.5).
 *
 * Invented figures. Nothing here reaches a gateway, a bank or IRD; actions only change this in-memory copy.
 */
import {
  creditNoteSplit,
  invoiceNumber,
  invoiceSplit,
  readSettlementCsv,
  receivableBucketOf,
  RECEIVABLE_BUCKETS,
  type InvoiceView,
  type ReceivableBucket,
  type ReceivableRow,
  type ReconciliationView,
  type SettlementLineView,
  type SettlementView,
  type StatementLine,
  type SupplierPayableRow,
} from '@yatrahyve/shared';
import { ApiError } from '../api';

type H = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
const NOW = Date.now();
const DAY = 86400_000;
const iso = (daysAgo: number, h = 11) => new Date(NOW - daysAgo * DAY - (NOW % DAY) + h * 3600_000).toISOString();
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('demo:action', { detail: msg }));
const r2 = (n: number) => Math.round(n * 100) / 100;
let seq = 0;
const id = (p: string) => `${p}-demo-${++seq}`;
const ME = 'You (demo)';

// ---------------------------------------------------------------- reconciliation

function reconciliation(q: URLSearchParams): ReconciliationView {
  const to = q.get('to') ?? new Date(NOW).toISOString().slice(0, 10);
  const from = q.get('from') ?? new Date(NOW - 29 * DAY).toISOString().slice(0, 10);
  const settledEsewa = settlements.filter((s) => s.status === 'POSTED' && s.gateway === 'esewa').reduce((a, s) => a + s.gross, 0);
  const settledKhalti = settlements.filter((s) => s.status === 'POSTED' && s.gateway === 'khalti').reduce((a, s) => a + s.gross, 0);
  return {
    from: `${from}T00:00:00+05:45`,
    to: new Date(Date.parse(`${to}T00:00:00+05:45`) + DAY).toISOString(),
    monitor: [
      { gateway: 'esewa', initiated: 42, succeeded: 37, failed: 3, pending: 2, successRate: 0.881, collected: 318_450, stuck: 1 },
      { gateway: 'khalti', initiated: 28, succeeded: 26, failed: 2, pending: 0, successRate: 0.929, collected: 221_300, stuck: 0 },
      { gateway: 'bank_transfer', initiated: 4, succeeded: 2, failed: 0, pending: 2, successRate: 0.5, collected: 48_900, stuck: 0 },
    ],
    gateways: [
      { gateway: 'esewa', captured: { count: 214, amount: 1_842_600 }, ledgerCaptured: 1_842_600, refundsPaid: { count: 6, amount: 41_250 }, ledgerRefundsPaid: 41_250, settled: r2(1_640_200 + settledEsewa), clearingBalance: r2(161_150 - settledEsewa), unsettled: { count: 9, amount: 76_300 }, difference: 0 },
      { gateway: 'khalti', captured: { count: 131, amount: 1_096_800 }, ledgerCaptured: 1_092_400, refundsPaid: { count: 2, amount: 9_800 }, ledgerRefundsPaid: 9_800, settled: r2(1_012_000 + settledKhalti), clearingBalance: r2(70_600 - settledKhalti), unsettled: { count: 4, amount: 31_450 }, difference: -4400 },
    ],
    exceptions: [
      { kind: 'CAPTURE_AMOUNT_DIFFERS', gateway: 'khalti', bookingReference: 'YH7KQ2MD', paymentId: 'p-demo-1', refundId: null, merchantReference: 'YH7KQ2MD-1', amount: 8800, ledgerAmount: 4400, at: iso(4), detail: 'Captured NPR 8,800; the ledger has NPR 4,400' },
      { kind: 'STUCK_PENDING', gateway: 'esewa', bookingReference: 'YH3PL9XA', paymentId: 'p-demo-2', refundId: null, merchantReference: 'YH3PL9XA-1', amount: 6120, ledgerAmount: null, at: new Date(NOW - 74 * 60_000).toISOString(), detail: 'Pending for 74 minutes. Check the eSewa merchant portal.' },
      { kind: 'NOT_SETTLED', gateway: 'esewa', bookingReference: 'YH9TR4BC', paymentId: 'p-demo-3', refundId: null, merchantReference: 'YH9TR4BC-1', amount: 11_250, ledgerAmount: 11_250, at: iso(6), detail: 'Paid 6 days ago; no settlement line yet' },
      { kind: 'NOT_SETTLED', gateway: 'khalti', bookingReference: 'YH2WN8EF', paymentId: 'p-demo-4', refundId: null, merchantReference: 'YH2WN8EF-1', amount: 5400, ledgerAmount: 5400, at: iso(5), detail: 'Paid 5 days ago; no settlement line yet' },
    ],
    stuckAfterMinutes: 30,
    settleWithinDays: 3,
    latestCheck: { at: new Date(NOW - 23 * 60_000).toISOString(), ok: true },
  };
}

// ---------------------------------------------------------------- settlements

const settlements: SettlementView[] = [];
function addSettlement(gateway: string, daysAgo: number, bankReference: string, lines: SettlementLineView[], status: SettlementView['status'], extra: Partial<SettlementView> = {}) {
  const gross = r2(lines.reduce((a, l) => a + l.amount, 0));
  const fees = r2(lines.reduce((a, l) => a + l.fee, 0));
  const s: SettlementView = {
    id: id('gs'),
    reference: `GSDEMO${String(settlements.length + 1).padStart(4, '0')}`,
    gateway,
    settlementDate: iso(daysAgo).slice(0, 10),
    bankReference,
    status,
    gross,
    fees,
    net: r2(gross - fees),
    lineCount: lines.length,
    exceptionCount: lines.filter((l) => l.match !== 'MATCHED').length,
    note: null,
    uploadedByName: 'Anjali Shrestha',
    uploadedAt: iso(daysAgo, 9),
    postedByName: status === 'POSTED' ? 'Bikash Karki' : null,
    postedAt: status === 'POSTED' ? iso(daysAgo, 15) : null,
    journalReference: status === 'POSTED' ? `JNDEMO9${settlements.length}01` : null,
    lines,
    ...extra,
  };
  settlements.unshift(s);
  return s;
}
const line = (rowNumber: number, ref: string, amount: number, fee: number, match: SettlementLineView['match'] = 'MATCHED', expectedAmount: number | null = null): SettlementLineView => ({
  rowNumber,
  merchantReference: `${ref}-1`,
  gatewayReference: null,
  amount,
  fee,
  match,
  expectedAmount: match === 'AMOUNT_MISMATCH' ? expectedAmount : null,
  bookingReference: match === 'NOT_FOUND' ? null : ref,
  kind: amount < 0 ? 'REFUND' : 'PAYMENT',
});
addSettlement('esewa', 9, 'NIBL-ST-88120', [line(2, 'YH4HD2KA', 12_400, 186), line(3, 'YH8MN3PB', 9_850, 147.75), line(4, 'YH1QS7RC', -4_850, 0)], 'POSTED');
addSettlement('khalti', 6, 'NIBL-ST-88341', [line(2, 'YH6XV5TD', 7_300, 109.5), line(3, 'YH5BC1WE', 15_600, 234)], 'POSTED');
addSettlement('esewa', 2, 'NIBL-ST-88562', [line(2, 'YH9TR4BC', 11_250, 168.75), line(3, 'YH3ZZ0ZZ', 4_000, 60, 'NOT_FOUND'), line(4, 'YH7KQ2MD', 8_000, 120, 'AMOUNT_MISMATCH', 8_800)], 'DRAFT', { uploadedByName: 'Anjali Shrestha' });
addSettlement('khalti', 1, 'NIBL-ST-88610', [line(2, 'YH2WN8EF', 5_400, 81), line(3, 'YH0AB4CD', 6_900, 103.5)], 'DRAFT', { uploadedByName: 'Anjali Shrestha' });

const settlementOf = (sid: string) => {
  const s = settlements.find((x) => x.id === sid);
  if (!s) throw new ApiError(404, 'NOT_FOUND', 'Settlement not found');
  return s;
};

// ---------------------------------------------------------------- payables and receivables

const suppliers: (SupplierPayableRow & { statement: StatementLine[] })[] = [
  { code: 'buddha-air', name: 'Buddha Air', productType: 'FLIGHT', payable: 1_284_600, issued30d: 2_412_800, paid30d: 2_000_000, lastPayment: { at: iso(8), amount: 1_000_000, bankReference: 'NIBL-OUT-5521' }, terms: { model: 'POSTPAID', cycle: 'WEEKLY', paymentTermsDays: 7, creditLimit: 3_000_000 }, pendingApprovals: 1, currency: 'NPR', foreign: null, statement: [] },
  { code: 'yeti-bus', name: 'Yeti Bus Sewa (demo)', productType: 'BUS', payable: 86_400, issued30d: 142_900, paid30d: 120_000, lastPayment: { at: iso(12), amount: 120_000, bankReference: 'NIBL-OUT-5498' }, terms: { model: 'POSTPAID', cycle: 'MONTHLY', paymentTermsDays: 15, creditLimit: null }, pendingApprovals: 0, currency: 'NPR', foreign: null, statement: [] },
  { code: 'shree-air', name: 'Shree Airlines (demo)', productType: 'FLIGHT', payable: -150_000, issued30d: 0, paid30d: 150_000, lastPayment: { at: iso(3), amount: 150_000, bankReference: 'NIBL-OUT-5560' }, terms: { model: 'PREPAID', cycle: null, paymentTermsDays: null, creditLimit: null }, pendingApprovals: 0, currency: 'NPR', foreign: null, statement: [] },
];
for (const s of suppliers) {
  let bal = r2(s.payable - s.issued30d + s.paid30d);
  const moves: [number, string, number][] = [
    [26, 'Tickets issued (week 1)', r2(s.issued30d * 0.3)],
    [19, 'Tickets issued (week 2)', r2(s.issued30d * 0.25)],
    [12, `Payment, bank ref ${s.lastPayment?.bankReference ?? '—'}`, -r2(s.paid30d * 0.4)],
    [8, 'Tickets issued (week 3)', r2(s.issued30d * 0.25)],
    [s.lastPayment ? Math.round((NOW - Date.parse(s.lastPayment.at)) / DAY) : 5, 'Payment to supplier', -r2(s.paid30d * 0.6)],
    [2, 'Tickets issued (week 4)', r2(s.issued30d - r2(s.issued30d * 0.3) - r2(s.issued30d * 0.25) - r2(s.issued30d * 0.25))],
  ];
  s.statement = moves
    .filter(([, , a]) => a !== 0)
    .sort((a, b) => b[0] - a[0])
    .map(([days, description, amount], i) => {
      bal = r2(bal + amount);
      return { date: iso(days), journalReference: `JNDEMO7${i}${s.code.length}`, kind: amount < 0 ? 'SUPPLIER_PAYMENT' : 'BOOKING_TICKETED', description, bookingReference: null, amount, balance: bal } as StatementLine;
    });
}
const supplierOf = (code: string) => {
  const s = suppliers.find((x) => x.code === code);
  if (!s) throw new ApiError(404, 'NOT_FOUND', 'Supplier not found');
  return s;
};

const receivableRows: ReceivableRow[] = [
  { agencyId: 'demo-ag-2', agencyCode: 'AG00002', agencyName: 'Everest Trails (demo)', agencyStatus: 'APPROVED', outstanding: 64_200, creditLimit: 150_000, utilisation: 0.428, owingSince: iso(74), daysOwing: 74, bucket: '61+', lastTopup: { at: iso(80), amount: 50_000 } },
  { agencyId: 'demo-ag-1', agencyCode: 'AG00001', agencyName: 'Himal Travels (demo)', agencyStatus: 'APPROVED', outstanding: 18_750, creditLimit: 100_000, utilisation: 0.188, owingSince: iso(21), daysOwing: 21, bucket: '16-30', lastTopup: { at: iso(23), amount: 75_000 } },
  { agencyId: 'demo-ag-3', agencyCode: 'AG00003', agencyName: 'Lumbini Tours (demo)', agencyStatus: 'UNDER_REVIEW', outstanding: 4_300, creditLimit: 25_000, utilisation: 0.172, owingSince: iso(4), daysOwing: 4, bucket: '0-15', lastTopup: null },
];
const receivables = () => {
  const byBucket = Object.fromEntries(RECEIVABLE_BUCKETS.map((b) => [b, r2(receivableRows.filter((r) => r.bucket === b).reduce((a, r) => a + r.outstanding, 0))])) as Record<ReceivableBucket, number>;
  return { rows: receivableRows.map((r) => ({ ...r, bucket: receivableBucketOf(r.daysOwing) })), totals: { outstanding: r2(receivableRows.reduce((a, r) => a + r.outstanding, 0)), agencies: receivableRows.length, byBucket } };
};

// ---------------------------------------------------------------- invoices

const SELLER = { name: 'YatraHyve Pvt. Ltd. (demo)', pan: '609876543', address: 'Kathmandu' };
const invoices: InvoiceView[] = [];
const buyers = [
  { name: 'Sita Thapa', pan: null, email: 's***@example.com' },
  { name: 'Himal Travels Pvt. Ltd. (demo)', pan: '601234567', email: 'a***@example.com' },
  { name: 'Ramesh Adhikari', pan: null, email: 'r***@example.com' },
  { name: 'Everest Trails (demo)', pan: '602345678', email: 'o***@example.com' },
];
const BOOKING_REFS = ['YH4HD2KA', 'YH8MN3PB', 'YH6XV5TD', 'YH5BC1WE', 'YH9TR4BC', 'YH2WN8EF', 'YH0AB4CD', 'YH1QS7RC', 'YH3KD8LM', 'YH7RT2NP', 'YH5JH6QR', 'YH8PL1ST'];
BOOKING_REFS.forEach((ref, i) => {
  const net = 4200 + ((i * 1370) % 9000);
  const split = invoiceSplit({ total: r2(net + 250 + (i % 3) * 50), netFare: net }, 13);
  const bus = i % 4 === 3;
  invoices.push({
    id: id('inv'),
    number: invoiceNumber('INVOICE', '2026-27', i + 1),
    kind: 'INVOICE',
    fiscalYear: '2026-27',
    issuedAt: iso(28 - i * 2, 10),
    bookingReference: ref,
    productType: bus ? 'BUS' : 'FLIGHT',
    originalNumber: null,
    refundId: null,
    seller: SELLER,
    buyer: buyers[i % buyers.length],
    ...split,
    vatRate: 13,
    lines: [
      { description: `${bus ? 'Bus fare collected for Yeti Bus Sewa' : 'Air fare collected for Buddha Air'} (${ref})`, tax: 'EXEMPT', amount: split.supplierAmount },
      { description: 'YatraHyve service charge', tax: 'TAXABLE', amount: split.serviceAmount },
    ],
  });
});
{
  const orig = invoices.find((i) => i.bookingReference === 'YH1QS7RC')!;
  const cn = creditNoteSplit(orig, 4850, 13);
  invoices.push({
    ...orig,
    id: id('inv'),
    number: invoiceNumber('CREDIT_NOTE', '2026-27', 1),
    kind: 'CREDIT_NOTE',
    issuedAt: iso(9, 14),
    originalNumber: orig.number,
    refundId: 'rf-demo-1',
    supplierAmount: -cn.supplierAmount,
    serviceAmount: -cn.serviceAmount,
    taxableAmount: -cn.taxableAmount,
    vatAmount: -cn.vatAmount,
    total: -cn.total,
    lines: [{ description: `Refund of fare (${orig.bookingReference})`, tax: 'EXEMPT', amount: -cn.supplierAmount }, ...(cn.serviceAmount ? [{ description: 'Refund of service charge', tax: 'TAXABLE' as const, amount: -cn.serviceAmount }] : [])],
  });
}

function invoiceFilter(q: URLSearchParams) {
  const from = q.get('from') ?? '0000';
  const to = q.get('to') ?? '9999';
  const kind = q.get('kind');
  const term = (q.get('q') ?? '').toLowerCase();
  return invoices
    .filter((i) => i.issuedAt.slice(0, 10) >= from && i.issuedAt.slice(0, 10) <= to)
    .filter((i) => !kind || i.kind === kind)
    .filter((i) => !term || i.number.toLowerCase().includes(term) || i.bookingReference.toLowerCase() === term || i.buyer.name.toLowerCase().includes(term) || i.buyer.pan === term)
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// ---------------------------------------------------------------- routes

export const financeOpsDemoRoutes: [string, RegExp, H][] = [
  ['GET', /^\/finance\/reconciliation$/, (_m, q) => ({ reconciliation: reconciliation(q) })],
  ['GET', /^\/finance\/settlements$/, () => ({ settlements: settlements.map(({ lines: _l, ...s }) => s) })],
  ['GET', /^\/finance\/settlements\/([\w-]+)$/, (m) => ({ settlement: settlementOf(m[1]) })],
  [
    'POST',
    /^\/finance\/settlements$/,
    (_m, _q, b) => {
      if (settlements.some((s) => s.status !== 'DISCARDED' && s.gateway === b.gateway && s.bankReference.toUpperCase() === String(b.bankReference).toUpperCase())) throw new ApiError(409, 'CONFLICT', `A ${b.gateway} settlement with bank reference ${b.bankReference} is already recorded`);
      const { rows, errors } = readSettlementCsv(b.csv);
      if (!rows.length) throw new ApiError(400, 'VALIDATION_ERROR', errors[0] ?? 'No rows');
      const known = new Set(invoices.map((i) => i.bookingReference));
      const lines: SettlementLineView[] = rows.map((r) => {
        const ref = (r.merchantReference ?? r.gatewayReference ?? '').replace(/-\d+$/, '').toUpperCase();
        const found = known.has(ref);
        return { rowNumber: r.rowNumber, merchantReference: r.merchantReference, gatewayReference: r.gatewayReference, amount: r.amount, fee: r.fee, match: found ? 'MATCHED' : 'NOT_FOUND', expectedAmount: null, bookingReference: found ? ref : null, kind: r.amount < 0 ? 'REFUND' : 'PAYMENT' };
      });
      const s = addSettlement(b.gateway, 0, b.bankReference, lines, 'DRAFT', { settlementDate: b.settlementDate, note: b.note ?? null, uploadedByName: ME, uploadedAt: new Date().toISOString() });
      toast('Demo: settlement imported into this preview copy only. In the demo, references match the invented bookings (e.g. YH4HD2KA-1).');
      return { settlement: s };
    },
  ],
  [
    'POST',
    /^\/finance\/settlements\/([\w-]+)\/(post|discard)$/,
    (m, _q, b) => {
      const s = settlementOf(m[1]);
      if (s.status !== 'DRAFT') throw new ApiError(409, 'CONFLICT', 'Only a draft can be posted or discarded');
      if (m[2] === 'post') {
        if (s.exceptionCount) throw new ApiError(409, 'CONFLICT', `${s.exceptionCount} line(s) did not match`);
        if (s.uploadedByName === ME) throw new ApiError(403, 'FORBIDDEN', 'Someone other than the importer posts a settlement');
        Object.assign(s, { status: 'POSTED', postedByName: ME, postedAt: new Date().toISOString(), journalReference: `JNDEMO${Date.now() % 100000}` });
        toast('Demo: settlement posted in this preview copy only. No ledger was changed.');
      } else {
        Object.assign(s, { status: 'DISCARDED', note: b.reason });
        toast('Demo: settlement discarded in this preview copy only.');
      }
      return { settlement: s };
    },
  ],
  ['GET', /^\/finance\/payables$/, () => ({ suppliers: suppliers.map(({ statement: _s, ...r }) => r) })],
  [
    'GET',
    /^\/finance\/payables\/([\w-]+)\/statement$/,
    (m, q) => {
      const s = supplierOf(m[1]);
      const from = q.get('from') ?? '0000';
      const to = q.get('to') ?? '9999';
      const lines = s.statement.filter((l) => l.date.slice(0, 10) >= from && l.date.slice(0, 10) <= to);
      const before = s.statement.filter((l) => l.date.slice(0, 10) < from);
      const openingBalance = before.length ? before[before.length - 1].balance : r2((s.statement[0]?.balance ?? 0) - (s.statement[0]?.amount ?? 0));
      const body = {
        supplier: { code: s.code, name: s.name },
        from,
        to,
        openingBalance,
        closingBalance: lines.length ? lines[lines.length - 1].balance : openingBalance,
        totalIn: r2(lines.filter((l) => l.amount > 0).reduce((a, l) => a + l.amount, 0)),
        totalOut: r2(-lines.filter((l) => l.amount < 0).reduce((a, l) => a + l.amount, 0)),
        lines,
      };
      if (q.get('format') === 'csv')
        return { csv: ['Date,Journal,Description,Amount (NPR),Owed (NPR)', ...lines.map((l) => [l.date.slice(0, 10), l.journalReference, l.description, l.amount, l.balance].map(csvCell).join(','))].join('\n'), filename: `supplier-${s.code}-${from}-to-${to}.csv` };
      return { statement: body };
    },
  ],
  [
    'POST',
    /^\/finance\/payables\/([\w-]+)\/payments$/,
    (m) => {
      const s = supplierOf(m[1]);
      s.pendingApprovals++;
      toast('Demo: payment sent for approval in this preview copy only. No bank was involved.');
      return { status: 'PENDING_APPROVAL', approval: { id: id('ap') } };
    },
  ],
  ['GET', /^\/finance\/receivables$/, () => ({ receivables: receivables() })],
  [
    'GET',
    /^\/finance\/invoices$/,
    (_m, q) => {
      const all = invoiceFilter(q);
      const page = Number(q.get('page') ?? 1);
      const size = Number(q.get('pageSize') ?? 25);
      const sum = (k: 'total' | 'supplierAmount' | 'taxableAmount' | 'vatAmount') => r2(all.reduce((a, i) => a + i[k], 0));
      return { total: all.length, sums: { total: sum('total'), supplierAmount: sum('supplierAmount'), taxableAmount: sum('taxableAmount'), vatAmount: sum('vatAmount') }, invoices: all.slice((page - 1) * size, page * size), config: { sellerName: SELLER.name, sellerPan: SELLER.pan, vatRate: 13 } };
    },
  ],
  [
    'GET',
    /^\/finance\/invoices\/register\.csv$/,
    (_m, q) => {
      const rows = invoiceFilter(q).reverse();
      const head = 'Number,Kind,Fiscal year,Issued,Booking,Buyer,Buyer PAN,Exempt (NPR),Taxable (NPR),VAT (NPR),Total (NPR),Against';
      return { csv: [head, ...rows.map((i) => [i.number, i.kind, i.fiscalYear, i.issuedAt.slice(0, 10), i.bookingReference, i.buyer.name, i.buyer.pan, i.supplierAmount, i.taxableAmount, i.vatAmount, i.total, i.originalNumber].map(csvCell).join(','))].join('\n'), filename: `sales-register-${q.get('from')}-to-${q.get('to')}.csv` };
    },
  ],
  [
    'GET',
    /^\/finance\/invoices\/([\w-]+)$/,
    (m) => {
      const inv = invoices.find((i) => i.id === m[1]);
      if (!inv) throw new ApiError(404, 'NOT_FOUND', 'Invoice not found');
      return { invoice: inv, related: invoices.filter((i) => i.bookingReference === inv.bookingReference && i.id !== inv.id) };
    },
  ],
];

/** For booking detail in the demo. */
export const demoInvoicesFor = (bookingRef: string) => invoices.filter((i) => i.bookingReference === bookingRef);
