/**
 * DEMO DATA — design preview only (/preview/admin): payment methods and bank transfers.
 *
 * Invented settings and transfers. Account numbers are placeholders. Actions only change this in-memory copy.
 */
import { PAYMENT_METHOD_INFO, type BankTransferView, type PaymentMethodConfigView } from '@yatrahyve/shared';
import { ApiError } from '../api';

type H = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
const NOW = Date.now();
const MIN = 60_000;
const iso = (mins: number) => new Date(NOW + mins * MIN).toISOString();
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('demo:action', { detail: msg }));

const CONFIGURED: Record<string, boolean> = { esewa: true, khalti: true, fonepay: false, connectips: false, bank_transfer: true, wallet: true, dev: true };
const ROWS: [string, 'B2C' | 'B2B', boolean, number, Partial<PaymentMethodConfigView>?][] = [
  ['esewa', 'B2C', true, 10],
  ['khalti', 'B2C', true, 20],
  ['fonepay', 'B2C', false, 30],
  ['connectips', 'B2C', false, 40],
  ['bank_transfer', 'B2C', true, 80, { minHoldMinutes: 240, minAmount: 5000, instructions: 'Pay to: YatraHyve (demo account)\nBank: Example Bank Ltd, Kathmandu\nAccount no.: 0000-DEMO-0000' }],
  ['dev', 'B2C', false, 90],
  ['wallet', 'B2B', true, 10],
];

const methods: PaymentMethodConfigView[] = ROWS.map(([code, channel, enabled, sortOrder, extra], i) => {
  const m: PaymentMethodConfigView = {
    id: `demo-pm-${i + 1}`,
    method: code,
    name: PAYMENT_METHOD_INFO[code].name,
    kind: PAYMENT_METHOD_INFO[code].kind,
    channel,
    enabled,
    sortOrder,
    label: null,
    minAmount: null,
    maxAmount: null,
    minHoldMinutes: null,
    instructions: null,
    version: 1,
    updatedAt: iso(-60 * 24 * 3),
    updatedByName: i === 4 ? 'Anita Shrestha' : null,
    configured: CONFIGURED[code],
    environment: CONFIGURED[code] ? (code === 'dev' ? 'development' : 'sandbox') : null,
    live: false,
    about: PAYMENT_METHOD_INFO[code].about,
    ...extra,
  };
  return refresh(m);
});
function refresh(m: PaymentMethodConfigView) {
  m.live = m.enabled && m.configured && (m.kind !== 'bank_transfer' || !!m.instructions?.trim());
  return m;
}

const transfers: BankTransferView[] = [
  { paymentId: 'demo-bt-1', status: 'PENDING', reference: 'YH7Q2KD9-4F8A1C', amount: 14560, bookingReference: 'YH7Q2KD9', bookingStatus: 'PAYMENT_PENDING', customer: 'Sabina Gurung', holdExpiresAt: iso(190), reportedReference: 'EBL-20261203-55120', reportedDepositDate: iso(-90).slice(0, 10), reportedNote: 'Paid from mobile banking', reportedAt: iso(-85), verifiedAmount: null, failureReason: null, decidedByName: null, createdAt: iso(-110), verifiedAt: null },
  { paymentId: 'demo-bt-2', status: 'PENDING', reference: 'YHM3PX7T-91B0DE', amount: 7280, bookingReference: 'YHM3PX7T', bookingStatus: 'PAYMENT_PENDING', customer: 'Rajesh Adhikari', holdExpiresAt: iso(22), reportedReference: 'NIC 7781203', reportedDepositDate: iso(0).slice(0, 10), reportedNote: null, reportedAt: iso(-12), verifiedAmount: null, failureReason: null, decidedByName: null, createdAt: iso(-200), verifiedAt: null },
  { paymentId: 'demo-bt-3', status: 'PENDING', reference: 'YHC8RW2N-2A77F0', amount: 21840, bookingReference: 'YHC8RW2N', bookingStatus: 'PAYMENT_PENDING', customer: 'Mina Tamang', holdExpiresAt: iso(300), reportedReference: null, reportedDepositDate: null, reportedNote: null, reportedAt: null, verifiedAmount: null, failureReason: null, decidedByName: null, createdAt: iso(-20), verifiedAt: null },
  { paymentId: 'demo-bt-4', status: 'CANCELLED', reference: 'YHT5LQ8B-0C3D11', amount: 9100, bookingReference: 'YHT5LQ8B', bookingStatus: 'EXPIRED', customer: 'Bikash Rai', holdExpiresAt: iso(-60), reportedReference: 'GBL-998120', reportedDepositDate: iso(-300).slice(0, 10), reportedNote: null, reportedAt: iso(-280), verifiedAmount: null, failureReason: 'The seat hold ended before the transfer was confirmed', decidedByName: null, createdAt: iso(-400), verifiedAt: null },
  { paymentId: 'demo-bt-5', status: 'SUCCESS', reference: 'YHA2VN6K-7E5B90', amount: 12740, bookingReference: 'YHA2VN6K', bookingStatus: 'TICKETED', customer: 'Pooja Karki', holdExpiresAt: null, reportedReference: 'EBL-20261202-11873', reportedDepositDate: iso(-1440).slice(0, 10), reportedNote: null, reportedAt: iso(-1430), verifiedAmount: 12740, failureReason: null, decidedByName: 'Anita Shrestha', createdAt: iso(-1500), verifiedAt: iso(-1380) },
  { paymentId: 'demo-bt-6', status: 'FAILED', reference: 'YHK9DS3M-5F2C08', amount: 6650, bookingReference: 'YHK9DS3M', bookingStatus: 'PAYMENT_FAILED', customer: 'Suman Thapa', holdExpiresAt: iso(-900), reportedReference: 'ABC123', reportedDepositDate: null, reportedNote: null, reportedAt: iso(-1000), verifiedAmount: null, failureReason: 'No matching deposit on the statement', decidedByName: 'Anita Shrestha', createdAt: iso(-1100), verifiedAt: iso(-950) },
];

export const demoPendingBankTransfers = () => transfers.filter((t) => t.status === 'PENDING' && t.reportedReference).length;

const find = (id: string) => {
  const t = transfers.find((x) => x.paymentId === id);
  if (!t) throw new ApiError(404, 'NOT_FOUND', 'Bank transfer not found');
  return t;
};

export const paymentDemoRoutes: [string, RegExp, H][] = [
  ['GET', /^\/payment-methods$/, () => ({ methods: [...methods].sort((a, b) => a.channel.localeCompare(b.channel) || a.sortOrder - b.sortOrder) })],
  [
    'PUT',
    /^\/payment-methods\/([\w-]+)$/,
    (m, _q, b) => {
      const row = methods.find((x) => x.id === m[1]);
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Payment method not found');
      if (b.version !== row.version) throw new ApiError(409, 'CONFLICT', 'Someone else changed this payment method while you were editing. Reload to see their version.');
      if (b.minAmount != null && b.maxAmount != null && b.maxAmount < b.minAmount) throw new ApiError(400, 'VALIDATION_ERROR', 'The maximum must be at least the minimum');
      if (b.enabled && row.kind === 'bank_transfer' && !b.instructions?.trim()) throw new ApiError(400, 'VALIDATION_ERROR', 'Add the bank account details customers should pay into before turning bank transfer on');
      Object.assign(row, { enabled: b.enabled, sortOrder: b.sortOrder, label: b.label, minAmount: b.minAmount, maxAmount: b.maxAmount, minHoldMinutes: b.minHoldMinutes, instructions: row.kind === 'bank_transfer' ? b.instructions : null, version: row.version + 1, updatedAt: new Date().toISOString(), updatedByName: 'You (demo)' });
      refresh(row);
      toast('Saved in the demo only');
      return { method: row };
    },
  ],
  [
    'GET',
    /^\/bank-transfers$/,
    (_m, q) => {
      const s = q.get('status') ?? 'OPEN';
      const rows = s === 'OPEN' ? transfers.filter((t) => t.status === 'PENDING') : s === 'LATE' ? transfers.filter((t) => t.status === 'CANCELLED' && t.reportedReference) : transfers.filter((t) => t.status === s);
      return { transfers: rows.sort((a, b) => Number(!a.reportedAt) - Number(!b.reportedAt) || b.createdAt.localeCompare(a.createdAt)) };
    },
  ],
  [
    'POST',
    /^\/bank-transfers\/([\w-]+)\/confirm$/,
    (m, _q, b) => {
      const t = find(m[1]);
      if (t.status !== 'PENDING' && t.status !== 'CANCELLED') throw new ApiError(409, 'CONFLICT', `This transfer is already ${t.status.toLowerCase()}`);
      if (b.amountReceived < t.amount) throw new ApiError(400, 'VALIDATION_ERROR', `NPR ${b.amountReceived} is less than the NPR ${t.amount} due. Reject it and record what arrived so it is refunded.`);
      const late = t.status === 'CANCELLED';
      Object.assign(t, { status: late ? 'REFUNDED' : 'SUCCESS', verifiedAmount: b.amountReceived, reportedReference: b.bankReference, decidedByName: 'You (demo)', verifiedAt: new Date().toISOString(), bookingStatus: late ? t.bookingStatus : 'PAYMENT_SUCCESS' });
      toast('Demo only: no booking was changed');
      return { status: t.status, failureReason: null };
    },
  ],
  [
    'POST',
    /^\/bank-transfers\/([\w-]+)\/reject$/,
    (m, _q, b) => {
      const t = find(m[1]);
      if (t.status !== 'PENDING') throw new ApiError(409, 'CONFLICT', 'This transfer is no longer open');
      Object.assign(t, { status: b.receivedAmount ? 'REFUNDED' : 'FAILED', failureReason: b.reason, verifiedAmount: b.receivedAmount ?? null, decidedByName: 'You (demo)', verifiedAt: new Date().toISOString() });
      toast('Demo only: nothing was sent to the customer');
      return { status: t.status };
    },
  ],
];
