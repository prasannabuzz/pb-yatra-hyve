/**
 * DEMO DATA — design preview only (/preview/admin): ledger, agency wallets and top-ups.
 *
 * Invented agencies and journals, posted through the same double-entry rules as the API so the
 * balances add up. Nothing here reaches YatraHyve or a bank. Actions only change this in-memory copy.
 */
import {
  LEDGER_ACCOUNT_INFO,
  type JournalKind,
  type JournalView,
  type LedgerAccountType,
  type LedgerAccountView,
  type LedgerCheckView,
  type TopupStatus,
  type TopupView,
  type WalletStatement,
  type WalletSummary,
} from '@yatrahyve/shared';
import { ApiError } from '../api';

type H = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
const NOW = Date.now();
const DAY = 86400_000;
const iso = (daysAgo: number, h = 11) => new Date(NOW - daysAgo * DAY - (NOW % DAY) + h * 3600_000).toISOString();
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('demo:action', { detail: msg }));
let n = 0;
const ref = (p: string) => `${p}DEMO${String(++n).padStart(4, '0')}`;

const agencies = [
  { id: 'demo-ag-1', code: 'AG00001', name: 'Himal Travels (demo)', status: 'APPROVED' },
  { id: 'demo-ag-2', code: 'AG00002', name: 'Everest Trails (demo)', status: 'APPROVED' },
  { id: 'demo-ag-3', code: 'AG00003', name: 'Lumbini Tours (demo)', status: 'UNDER_REVIEW' },
];
const people = { finance: 'Anjali Shrestha', lead: 'Bikash Karki', owner1: 'Pemba Sherpa', owner2: 'Sunita Gurung' };

const accounts = new Map<string, LedgerAccountView & { raw: number }>();
function account(code: string, type: LedgerAccountType, name: string, agencyId: string | null = null) {
  let a = accounts.get(code);
  if (!a) {
    a = { id: `acc-${code}`, code, type, name, normal: LEDGER_ACCOUNT_INFO[type].normal, balance: 0, agencyId, raw: 0 };
    accounts.set(code, a);
  }
  return a;
}
const A = {
  wallet: (agId: string) => {
    const g = agencies.find((x) => x.id === agId)!;
    return account(`AGENCY_WALLET:${agId}`, 'AGENCY_WALLET', `Wallet — ${g.code} ${g.name}`, agId);
  },
  bank: () => account('BANK', 'BANK', 'Bank (agency deposits)'),
  manual: () => account('MANUAL_ADJUSTMENTS', 'MANUAL_ADJUSTMENTS', 'Manual wallet adjustments'),
  funds: () => account('CUSTOMER_FUNDS', 'CUSTOMER_FUNDS', 'Customer funds held'),
  gateway: (g: string) => account(`GATEWAY_CLEARING:${g}`, 'GATEWAY_CLEARING', `Gateway clearing — ${g}`),
  supplier: () => account('SUPPLIER_PAYABLE:buddha-air', 'SUPPLIER_PAYABLE', 'Supplier payable — buddha-air'),
  revenue: () => account('PLATFORM_REVENUE', 'PLATFORM_REVENUE', 'YatraHyve revenue'),
  refunds: () => account('REFUNDS_PAYABLE', 'REFUNDS_PAYABLE', 'Refunds payable'),
  suspense: () => account('CANCELLATION_SUSPENSE', 'CANCELLATION_SUSPENSE', 'Cancellation suspense (settle with supplier)'),
};

const journals: JournalView[] = [];
function postJ(kind: JournalKind, at: string, description: string, lines: [ReturnType<typeof account>, number, string?][], extra: Partial<JournalView> = {}) {
  const sum = lines.reduce((s, [, amt]) => s + Math.round(amt * 100), 0);
  if (sum !== 0) throw new Error('demo journal does not balance');
  for (const [a, amt] of lines) {
    a.raw = Math.round((a.raw + amt) * 100) / 100;
  }
  const j: JournalView = {
    id: `jn-${n + 1}`,
    reference: ref('JN'),
    kind,
    description,
    bookingReference: null,
    agency: null,
    actorType: 'system',
    actorName: null,
    approvedByName: null,
    createdAt: at,
    amount: lines.filter(([, x]) => x > 0).reduce((s, [, x]) => s + x, 0),
    entries: lines.map(([a, amount, memo]) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount, memo: memo ?? null })).sort((x, y) => y.amount - x.amount),
    ...extra,
  };
  journals.unshift(j);
  return j;
}
const agencyRef = (id: string) => {
  const g = agencies.find((x) => x.id === id)!;
  return { id: g.id, code: g.code, name: g.name };
};

const topups: TopupView[] = [];
const creditLimits: Record<string, { id: string; amount: number; reason: string; requestedByName: string | null; approvedByName: string | null; createdAt: string }[]> = {};

function addTopup(agId: string, amount: number, method: TopupView['method'], bankRef: string, daysAgo: number, status: TopupStatus, by: TopupView['requestedBy'], note: string | null = null) {
  const t: TopupView = {
    id: `tu-${topups.length + 1}`,
    reference: ref('TU'),
    agency: agencyRef(agId),
    amount,
    method,
    bankReference: bankRef,
    depositedAt: iso(daysAgo + 1, 0),
    note,
    status,
    requestedBy: by,
    decidedByName: null,
    decidedAt: null,
    decisionNote: null,
    journalReference: null,
    createdAt: iso(daysAgo, 10),
    purpose: 'TOPUP',
    gateway: null,
    gatewayReference: null,
    slip: null,
  };
  topups.unshift(t);
  if (status === 'APPROVED') approveTopup(t, people.finance, iso(daysAgo, 14));
  if (status === 'REJECTED') Object.assign(t, { decidedByName: people.lead, decidedAt: iso(daysAgo, 15), decisionNote: 'Not on the bank statement' });
  return t;
}
function approveTopup(t: TopupView, by: string, at: string) {
  const j = postJ('WALLET_TOPUP', at, `Top-up ${t.reference} (${t.method.toLowerCase().replace('_', ' ')} ${t.bankReference})`, [[A.bank(), t.amount, t.bankReference], [A.wallet(t.agency.id), -t.amount, `Top-up ${t.reference}`]], {
    agency: t.agency,
    actorType: t.requestedBy.type,
    actorName: t.requestedBy.name,
    approvedByName: by,
  });
  Object.assign(t, { status: 'APPROVED', decidedByName: by, decidedAt: at, journalReference: j.reference });
}

// ---- seed history (oldest first)
creditLimits['demo-ag-1'] = [{ id: 'cl-1', amount: 50000, reason: 'Two years of on-time settlement; approved by credit committee', requestedByName: people.finance, approvedByName: people.lead, createdAt: iso(40) }];
addTopup('demo-ag-1', 150000, 'BANK_TRANSFER', 'NIBL-4471902', 38, 'APPROVED', { type: 'agency', name: people.owner1 });
addTopup('demo-ag-2', 60000, 'CHEQUE', 'CHQ-0021877', 30, 'APPROVED', { type: 'staff', name: people.lead });
const ticketSale = (daysAgo: number, bookingRef: string, total: number, net: number, gw: string) => {
  postJ('PAYMENT_CAPTURED', iso(daysAgo, 9), `Payment via ${gw} for ${bookingRef}`, [[A.gateway(gw), total], [A.funds(), -total, bookingRef]], { bookingReference: bookingRef });
  postJ('BOOKING_TICKETED', iso(daysAgo, 9.2), `Ticket issued for ${bookingRef}`, [[A.funds(), total, bookingRef], [A.supplier(), -net, `${bookingRef} net fare`], [A.revenue(), -(total - net), bookingRef]], { bookingReference: bookingRef });
};
ticketSale(21, 'YHK7Q2WD', 7580, 7280, 'esewa');
ticketSale(16, 'YHP3MZ8C', 15160, 14560, 'khalti');
postJ('WALLET_ADJUSTMENT', iso(12), 'Manual debit: Bank charges on cheque deposit CHQ-0021877', [[A.wallet('demo-ag-2'), 250, 'Bank charges on cheque deposit CHQ-0021877'], [A.manual(), -250]], {
  agency: agencyRef('demo-ag-2'),
  actorType: 'staff',
  actorName: people.finance,
  approvedByName: people.lead,
});
ticketSale(9, 'YHT9RB4N', 9980, 9480, 'esewa');
postJ('REFUND_QUEUED', iso(6), 'Refund for YHT9RB4N: Flight cancelled by airline', [[A.suspense(), 9480, 'YHT9RB4N'], [A.refunds(), -9480, 'YHT9RB4N']], { bookingReference: 'YHT9RB4N' });
postJ('REFUND_PAID', iso(5), 'Refund paid out for YHT9RB4N (ESW-RF-88213)', [[A.refunds(), 9480, 'YHT9RB4N'], [A.gateway('esewa'), -9480, 'ESW-RF-88213']], { bookingReference: 'YHT9RB4N', actorType: 'staff', actorName: people.finance });
addTopup('demo-ag-1', 75000, 'BANK_TRANSFER', 'NIBL-4498115', 4, 'APPROVED', { type: 'agency', name: people.owner1 });
addTopup('demo-ag-2', 20000, 'CASH', 'CASH-DEP-0412', 3, 'REJECTED', { type: 'agency', name: people.owner2 });
addTopup('demo-ag-2', 40000, 'BANK_TRANSFER', 'GBIME-7720931', 1, 'PENDING', { type: 'agency', name: people.owner2 }, 'Deposited at the New Road branch');
addTopup('demo-ag-1', 25000, 'CHEQUE', 'CHQ-0033104', 0, 'PENDING', { type: 'staff', name: people.lead });

const checks: LedgerCheckView[] = [{ id: 'chk-1', ranAt: new Date(NOW - 23 * 60_000).toISOString(), ok: true, accountsChecked: 0, mismatches: [], unbalancedJournals: 0, posted: 0 }];

// ---- views
function accountViews(): LedgerAccountView[] {
  return [...accounts.values()].map(({ raw, ...a }) => ({ ...a, balance: a.normal === 'CREDIT' ? -raw || 0 : raw }));
}
function wallet(agId: string): WalletSummary {
  const g = agencies.find((x) => x.id === agId);
  if (!g) throw new ApiError(404, 'NOT_FOUND', 'Agency not found');
  const balance = -(accounts.get(`AGENCY_WALLET:${agId}`)?.raw ?? 0) || 0;
  const creditLimit = creditLimits[agId]?.[0]?.amount ?? 0;
  return {
    agencyId: g.id,
    agencyCode: g.code,
    agencyName: g.name,
    agencyStatus: g.status,
    currency: 'NPR',
    balance,
    creditLimit,
    available: balance + creditLimit,
    outstanding: balance < 0 ? -balance : 0,
    subAgentCredit: 0,
    parentAgencyId: null,
    pendingTopups: topups.filter((t) => t.agency.id === agId && t.status === 'PENDING').length,
  };
}
function statement(agId: string, q: URLSearchParams): WalletStatement {
  const w = wallet(agId);
  const from = q.get('from') ? Date.parse(`${q.get('from')}T00:00:00+05:45`) : NOW - 30 * DAY;
  const to = q.get('to') ? Date.parse(`${q.get('to')}T00:00:00+05:45`) + DAY : NOW + DAY;
  const code = `AGENCY_WALLET:${agId}`;
  const mine = [...journals].reverse().filter((j) => j.entries.some((e) => e.accountCode === code));
  const amt = (j: JournalView) => -j.entries.filter((e) => e.accountCode === code).reduce((s, e) => s + e.amount, 0);
  let bal = mine.filter((j) => Date.parse(j.createdAt) < from).reduce((s, j) => s + amt(j), 0);
  const opening = bal;
  const lines = mine
    .filter((j) => Date.parse(j.createdAt) >= from && Date.parse(j.createdAt) < to)
    .map((j) => {
      bal += amt(j);
      return { date: j.createdAt, journalReference: j.reference, kind: j.kind, description: j.description, bookingReference: j.bookingReference, amount: amt(j), balance: bal };
    });
  return {
    agency: { id: w.agencyId, code: w.agencyCode, name: w.agencyName },
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    openingBalance: opening,
    closingBalance: bal,
    totalIn: lines.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0),
    totalOut: -lines.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0),
    lines,
  };
}

const notSaved = (what: string) => () => {
  toast(`Demo: ${what} would be sent for approval. Nothing is saved in the preview.`);
  return { status: 'PENDING_APPROVAL', approval: { id: 'demo', status: 'PENDING' } };
};

export const financeDemoRoutes: [string, RegExp, H][] = [
  ['GET', /^\/finance\/accounts$/, () => ({ accounts: accountViews(), checks: checks.slice(0, 1).map((c) => ({ ...c, accountsChecked: accounts.size })) })],
  [
    'GET',
    /^\/finance\/journals$/,
    (_m, q) => {
      const kind = q.get('kind');
      const ag = q.get('agencyId');
      const bk = (q.get('booking') ?? '').toUpperCase();
      const list = journals.filter((j) => (!kind || j.kind === kind) && (!ag || j.agency?.id === ag || j.entries.some((e) => e.accountCode === `AGENCY_WALLET:${ag}`)) && (!bk || j.bookingReference === bk));
      const page = Number(q.get('page') ?? 1);
      const size = Number(q.get('pageSize') ?? 25);
      return { total: list.length, journals: list.slice((page - 1) * size, page * size) };
    },
  ],
  ['GET', /^\/finance\/journals\/([\w-]+)$/, (m) => ({ journal: journals.find((j) => j.id === m[1]) })],
  ['GET', /^\/finance\/wallets$/, () => ({ wallets: agencies.map((a) => wallet(a.id)) })],
  ['GET', /^\/finance\/wallets\/([\w-]+)$/, (m) => ({ wallet: wallet(m[1]), creditLimits: creditLimits[m[1]] ?? [], topups: topups.filter((t) => t.agency.id === m[1]) })],
  ['GET', /^\/finance\/wallets\/([\w-]+)\/statement$/, (m, q) => ({ statement: statement(m[1], q) })],
  ['POST', /^\/finance\/wallets\/[\w-]+\/adjustments$/, notSaved('the adjustment')],
  ['POST', /^\/finance\/wallets\/[\w-]+\/credit-limit$/, notSaved('the credit limit change')],
  ['GET', /^\/finance\/topups$/, (_m, q) => ({ topups: topups.filter((t) => !q.get('status') || t.status === q.get('status')) })],
  [
    'POST',
    /^\/finance\/topups$/,
    (_m, _q, b) => {
      const t = addTopup(b.agencyId, b.amount, b.method, b.bankReference, 0, 'PENDING', { type: 'staff', name: 'You (demo)' }, b.note ?? null);
      toast('Demo: deposit recorded in the preview copy only.');
      return { topup: t };
    },
  ],
  [
    'POST',
    /^\/finance\/topups\/([\w-]+)\/(approve|reject)$/,
    (m, _q, b) => {
      const t = topups.find((x) => x.id === m[1]);
      if (!t || t.status !== 'PENDING') throw new ApiError(409, 'CONFLICT', 'This top-up is no longer pending');
      if (t.requestedBy.name === 'You (demo)') throw new ApiError(403, 'FORBIDDEN', 'You recorded this top-up, so someone else must verify it');
      if (m[2] === 'approve') approveTopup(t, 'You (demo)', new Date().toISOString());
      else Object.assign(t, { status: 'REJECTED', decidedByName: 'You (demo)', decidedAt: new Date().toISOString(), decisionNote: b.note ?? null });
      toast(`Demo: top-up ${m[2] === 'approve' ? 'credited' : 'rejected'} in the preview copy only.`);
      return { topup: t, wallet: wallet(t.agency.id) };
    },
  ],
  ['GET', /^\/finance\/checks$/, () => ({ checks })],
  [
    'POST',
    /^\/finance\/checks$/,
    () => {
      const c: LedgerCheckView = { id: `chk-${checks.length + 1}`, ranAt: new Date().toISOString(), ok: true, accountsChecked: accounts.size, mismatches: [], unbalancedJournals: 0, posted: 0 };
      checks.unshift(c);
      return { check: c };
    },
  ],
];

export const demoPendingTopups = () => topups.filter((t) => t.status === 'PENDING').length;
