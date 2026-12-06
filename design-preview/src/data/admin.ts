/** DEMO DATA — administration console. */
import { between, dayLabel, emailOf, person, pick, refCode, rng, series, stamp } from './seed';

export type AdminBooking = {
  ref: string; pnr: string; product: string; route: string; customer: string; email: string; channel: 'Web' | 'App' | 'B2B' | 'API' | 'Storefront';
  agency?: string; status: string; payment: string; amount: number; margin: number; created: string; createdMin: number; travel: string; supplier: string; gateway: string; pax: number;
};

const PRODUCT_ROUTES: Record<string, string[]> = {
  Flight: ['KTM → PKR', 'KTM → BWA', 'KTM → BIR', 'PKR → KTM', 'KTM → BHR', 'KTM → KEP'],
  'Intl flight': ['KTM → DXB', 'KTM → DEL', 'KTM → DOH', 'KTM → KUL', 'KTM → BKK'],
  Bus: ['Kathmandu → Pokhara', 'Kathmandu → Chitwan', 'Pokhara → Lumbini'],
  Hotel: ['Fishtail Lakeside · 2N', 'Thamel Courtyard · 3N', 'Chitwan Jungle Camp · 2N'],
  eSIM: ['Thailand 8 GB', 'UAE 5 GB', 'Asia 20 GB', 'Nepal 10 GB'],
  Tour: ['ABC Trek · 11D', 'Heritage Day', 'Chitwan Weekend'],
  Rental: ['Hiace · 3 days', 'Scorpio · 5 days'],
  Insurance: ['Trekker Plus', 'Intl Standard'],
};
const SUPPLIER: Record<string, string> = { Flight: 'Buddha Air', 'Intl flight': 'Intl flights (aggregator)', Bus: 'Bus mock operator', Hotel: 'Hotel supplier', eSIM: 'Airalo', Tour: 'Tours supplier', Rental: 'Rentals supplier', Insurance: 'Insurer' };
const STATUSES = ['Ticketed', 'Ticketed', 'Ticketed', 'Confirmed', 'Confirmed', 'Payment pending', 'Held', 'Ticketing failed', 'Cancellation requested', 'Refund pending', 'Cancelled', 'Refunded'];
export const AGENCIES_SHORT = ['Himal Treks & Travels', 'Everest Gateway Tours', 'Lumbini Holidays', 'Terai Travel House', 'Kathmandu Corporate Travel'];

export const BOOKINGS: AdminBooking[] = (() => {
  const r = rng(42);
  return Array.from({ length: 148 }, (_, i) => {
    const product = pick(r, ['Flight', 'Flight', 'Flight', 'Intl flight', 'Bus', 'Bus', 'Hotel', 'eSIM', 'eSIM', 'Tour', 'Rental', 'Insurance'] as const);
    const name = person(r);
    const channel = pick(r, ['Web', 'Web', 'App', 'App', 'B2B', 'B2B', 'API', 'Storefront'] as const);
    const amount = product === 'Intl flight' ? between(r, 28000, 140000) : product === 'Hotel' || product === 'Tour' ? between(r, 9000, 98000) : product === 'eSIM' || product === 'Insurance' ? between(r, 900, 7900) : between(r, 1400, 24000);
    const status = i < 6 ? ['Ticketing failed', 'Held', 'Payment pending', 'Cancellation requested', 'Refund pending', 'Ticketing failed'][i] : pick(r, STATUSES);
    const mins = i * 37 + between(r, 2, 30);
    return {
      ref: refCode(r), pnr: refCode(r, '').slice(0, 6), product, route: pick(r, PRODUCT_ROUTES[product]), customer: name, email: emailOf(name), channel,
      agency: channel === 'B2B' || channel === 'Storefront' || channel === 'API' ? pick(r, AGENCIES_SHORT) : undefined,
      status, payment: status === 'Payment pending' || status === 'Held' ? 'Pending' : status === 'Refunded' ? 'Refunded' : 'Paid', amount, margin: Math.round(amount * (0.03 + r() * 0.06)),
      created: stamp(mins), createdMin: mins, travel: dayLabel(between(r, -10, 45)), supplier: SUPPLIER[product], gateway: channel === 'B2B' ? 'Agency wallet' : pick(r, ['eSewa', 'Khalti', 'Fonepay', 'Card (NIC Asia)', 'Bank transfer']), pax: between(r, 1, 4),
    };
  });
})();

export const KPI = {
  gmv: series(5, 30, 2_850_000, 0.3, 0.01),
  gmvPrev: series(9, 30, 2_550_000, 0.3, 0.006),
  bookings: series(6, 30, 410, 0.3, 0.01),
  conversion: series(7, 30, 31, 0.15, 0.004),
  ticketing: series(8, 30, 98, 0.02, 0),
};
export const DAYS30 = Array.from({ length: 30 }, (_, i) => dayLabel(i - 29));

export const PRODUCT_MIX = [
  { label: 'Domestic flights', value: 44 }, { label: 'International', value: 18 }, { label: 'Bus', value: 14 },
  { label: 'Hotels', value: 11 }, { label: 'eSIM', value: 8 }, { label: 'Tours, rentals, insurance', value: 5 },
];

export const SUPPLIERS = [
  { name: 'Buddha Air', kind: 'Airline · Reservation API V2', status: 'Operational', latency: 420, errors: 0.4, calls: 18420, spark: series(11, 24, 420, 0.4, 0), env: 'Sandbox', creds: 'Valid · rotates in 41 d' },
  { name: 'Intl flights aggregator', kind: 'GDS / NDC aggregator', status: 'Degraded', latency: 1880, errors: 3.9, calls: 6210, spark: series(12, 24, 1500, 0.6, 0.01), env: 'Sandbox', creds: 'Valid' },
  { name: 'Airalo', kind: 'eSIM partner API', status: 'Operational', latency: 610, errors: 0.2, calls: 2210, spark: series(13, 24, 600, 0.3, 0), env: 'Sandbox', creds: 'Valid' },
  { name: 'Bus mock operator', kind: 'IBusSupplier · test double', status: 'Operational', latency: 90, errors: 0, calls: 3920, spark: series(14, 24, 90, 0.2, 0), env: 'Mock', creds: 'Not required' },
  { name: 'Hotel supplier', kind: 'Hotel content & rates', status: 'Operational', latency: 740, errors: 0.9, calls: 4120, spark: series(15, 24, 740, 0.3, 0), env: 'Sandbox', creds: 'Expires in 6 d' },
  { name: 'eSewa', kind: 'Payment gateway', status: 'Operational', latency: 310, errors: 0.3, calls: 1980, spark: series(16, 24, 310, 0.3, 0), env: 'Test', creds: 'Valid' },
  { name: 'Khalti', kind: 'Payment gateway', status: 'Operational', latency: 280, errors: 0.1, calls: 1210, spark: series(17, 24, 280, 0.3, 0), env: 'Test', creds: 'Valid' },
  { name: 'Fonepay', kind: 'Payment gateway · QR', status: 'Down', latency: 0, errors: 100, calls: 0, spark: series(18, 24, 300, 0.8, -0.04), env: 'Test', creds: 'Valid' },
];

export const API_LOG = (() => {
  const r = rng(77);
  return Array.from({ length: 40 }, (_, i) => {
    const sup = pick(r, ['Buddha Air', 'Buddha Air', 'Intl flights aggregator', 'Airalo', 'Hotel supplier', 'eSewa']);
    const op = pick(r, sup === 'Buddha Air' ? ['FlightAvailability', 'Hold', 'IssueTicket', 'TransactionLookup', 'Sectors'] : ['search', 'price', 'book', 'status']);
    const code = r() > 0.88 ? pick(r, [500, 502, 504, 422]) : 200;
    return { id: `log${i}`, at: stamp(i * 3 + 1), sup, op, code, ms: code === 504 ? 30000 : between(r, 80, 2400), ref: r() > 0.5 ? refCode(r) : '—' };
  });
})();

export const CUSTOMERS = (() => {
  const r = rng(91);
  return Array.from({ length: 64 }, (_, i) => {
    const name = person(r);
    const trips = between(r, 0, 18);
    return { id: `c${i}`, name, email: emailOf(name), phone: `98${between(r, 10000000, 99999999)}`, trips, spend: trips * between(r, 4000, 16000), segment: trips > 10 ? 'Frequent' : trips === 0 ? 'Registered, no booking' : trips > 4 ? 'Returning' : 'New', since: dayLabel(-between(r, 20, 700)), verified: r() > 0.2, status: r() > 0.95 ? 'Suspended' : 'Active', market: pick(r, ['Nepal', 'Nepal', 'Nepal', 'India', 'UK', 'Germany']), openTickets: r() > 0.85 ? 1 : 0 };
  });
})();

export const AGENCIES = [
  { id: 'ag1', name: 'Himal Treks & Travels Pvt. Ltd.', city: 'Kathmandu', tier: 'Gold', status: 'Approved', wallet: 482350, credit: 500000, used: 182000, gmv30: 4_820_000, subAgents: 6, staff: 14, kyc: 'Verified', since: 'Mar 2025' },
  { id: 'ag2', name: 'Everest Gateway Tours', city: 'Pokhara', tier: 'Silver', status: 'Approved', wallet: 126900, credit: 200000, used: 41000, gmv30: 1_910_000, subAgents: 2, staff: 6, kyc: 'Verified', since: 'Jun 2025' },
  { id: 'ag3', name: 'Lumbini Holidays', city: 'Bhairahawa', tier: 'Silver', status: 'Approved', wallet: 18400, credit: 150000, used: 149000, gmv30: 1_220_000, subAgents: 0, staff: 4, kyc: 'Verified', since: 'Aug 2025' },
  { id: 'ag4', name: 'Terai Travel House', city: 'Biratnagar', tier: 'Bronze', status: 'Pending verification', wallet: 0, credit: 0, used: 0, gmv30: 0, subAgents: 0, staff: 1, kyc: 'Documents submitted', since: '2 days ago' },
  { id: 'ag5', name: 'Kathmandu Corporate Travel', city: 'Kathmandu', tier: 'Company', status: 'Approved', wallet: 0, credit: 1_000_000, used: 412000, gmv30: 3_140_000, subAgents: 0, staff: 32, kyc: 'Verified', since: 'Jan 2026' },
  { id: 'ag6', name: 'Mustang Horizon Adventures', city: 'Pokhara', tier: 'Bronze', status: 'Changes requested', wallet: 0, credit: 0, used: 0, gmv30: 0, subAgents: 0, staff: 1, kyc: 'PAN certificate unreadable', since: '5 days ago' },
  { id: 'ag7', name: 'Sagarmatha Air Tickets', city: 'Kathmandu', tier: 'Silver', status: 'Suspended', wallet: 2300, credit: 100000, used: 100000, gmv30: 210_000, subAgents: 0, staff: 3, kyc: 'Verified', since: 'Feb 2025' },
];

export const REFUNDS = (() => {
  const r = rng(55);
  const stages = ['Requested', 'Supplier confirmed', 'Approved', 'Paid out'] as const;
  return Array.from({ length: 18 }, (_, i) => {
    const b = BOOKINGS[i * 3 + 2];
    const stage = stages[i % 4];
    return { id: `RF-${3100 + i}`, ref: b.ref, customer: b.customer, product: b.product, amount: Math.round(b.amount * 0.82), stage, age: between(r, 1, 96), sla: between(r, 24, 72), reason: pick(r, ['Change of plans', 'Flight cancelled by airline', 'Illness', 'Duplicate booking', 'Schedule change']), gateway: b.gateway };
  });
})();

export const PAYMENTS = BOOKINGS.slice(0, 80).map((b, i) => ({
  id: `TXN${(908112 + i * 7).toString()}`, ref: b.ref, gateway: b.gateway, amount: b.amount, status: i % 17 === 3 ? 'Failed' : i % 11 === 4 ? 'Pending' : b.payment === 'Refunded' ? 'Refunded' : 'Settled', at: b.created, fee: Math.round(b.amount * (b.gateway === 'Agency wallet' ? 0 : 0.015)), recon: i % 9 === 5 ? 'Mismatch' : i % 4 === 0 ? 'Unmatched' : 'Matched',
}));

export const COMMISSION_RULES = [
  { id: 'cr1', product: 'Domestic flights', scope: 'All agencies', basis: 'Net fare', type: 'Percent', value: '3.0%', cap: 'NPR 600 / ticket', status: 'Active', updated: '12 Nov' },
  { id: 'cr2', product: 'Domestic flights', scope: 'Gold tier', basis: 'Net fare', type: 'Percent', value: '3.8%', cap: 'NPR 800 / ticket', status: 'Active', updated: '12 Nov' },
  { id: 'cr3', product: 'International flights', scope: 'All agencies', basis: 'Base fare', type: 'Percent', value: '1.5%', cap: '—', status: 'Active', updated: '02 Oct' },
  { id: 'cr4', product: 'Bus', scope: 'All agencies', basis: 'Seat price', type: 'Fixed', value: 'NPR 60 / seat', cap: '—', status: 'Active', updated: '20 Sep' },
  { id: 'cr5', product: 'Hotels', scope: 'All agencies', basis: 'Room total', type: 'Percent', value: '8.0%', cap: '—', status: 'Scheduled', updated: 'Starts 1 Jan' },
  { id: 'cr6', product: 'eSIM', scope: 'Storefronts', basis: 'Retail price', type: 'Percent', value: '10.0%', cap: '—', status: 'Active', updated: '04 Aug' },
  { id: 'cr7', product: 'Tours', scope: 'All agencies', basis: 'Package price', type: 'Percent', value: '7.5%', cap: '—', status: 'Pending approval', updated: 'Proposed by R. Karki' },
];

export const COUPONS = [
  { code: 'DASHAIN12', name: 'Dashain domestic fares', product: 'Domestic flights', discount: '12% of base', used: 1284, limit: 5000, budget: 1_800_000, spent: 742_000, ends: '3 days', status: 'Active' },
  { code: 'JUNGLE2K', name: 'Chitwan bus + stay', product: 'Bus + Hotel', discount: 'NPR 2,000', used: 212, limit: 1000, budget: 2_000_000, spent: 424_000, ends: '30 Dec', status: 'Active' },
  { code: 'HELLO20', name: 'First eSIM', product: 'eSIM', discount: '20%', used: 940, limit: 0, budget: 600_000, spent: 351_000, ends: '—', status: 'Active' },
  { code: 'TIHAR10', name: 'Tihar flights', product: 'Domestic flights', discount: '10% of base', used: 3020, limit: 3000, budget: 1_200_000, spent: 1_200_000, ends: 'Ended', status: 'Expired' },
  { code: 'NEWYEAR26', name: 'New Year getaways', product: 'Hotels', discount: '15%', used: 0, limit: 2000, budget: 900_000, spent: 0, ends: 'Starts 25 Dec', status: 'Scheduled' },
];

export const STAFF = [
  { name: 'Prasanna Bajracharya', email: 'super.admin@yatrahyve.test', role: 'Super Admin', last: 'now', mfa: true, status: 'Active' },
  { name: 'Rachana Karki', email: 'rachana.k@yatrahyve.test', role: 'Operations Manager', last: '12 min ago', mfa: true, status: 'Active' },
  { name: 'Bikash Thapa', email: 'bikash.t@yatrahyve.test', role: 'Operations Agent', last: '1 h ago', mfa: true, status: 'Active' },
  { name: 'Smriti Joshi', email: 'smriti.j@yatrahyve.test', role: 'Finance', last: '3 h ago', mfa: true, status: 'Active' },
  { name: 'Nabin Rai', email: 'nabin.r@yatrahyve.test', role: 'Support Agent', last: 'Yesterday', mfa: false, status: 'Active' },
  { name: 'Elena Dubois', email: 'elena.d@yatrahyve.test', role: 'Read-only Auditor', last: '—', mfa: false, status: 'Invited' },
];

export const PERMISSIONS = [
  ['Bookings', ['View', 'Operate', 'Cancel']], ['Payments', ['View', 'Verify bank transfer']], ['Refunds', ['Process', 'Approve']],
  ['Pricing', ['View', 'Manage markups', 'Manage coupons']], ['Agencies', ['View', 'Approve', 'Adjust wallet', 'Manage credit']],
  ['Suppliers', ['View', 'Manage credentials', 'View API logs']], ['Reports', ['View', 'Export']], ['Access', ['Manage staff', 'Manage roles']], ['System', ['View', 'Operate jobs', 'Configure']],
] as const;
export const ROLES = ['Super Admin', 'Operations Manager', 'Operations Agent', 'Finance', 'Support Agent', 'Read-only Auditor'] as const;

export const AUDIT = (() => {
  const r = rng(13);
  const acts = [
    ['Rachana Karki', 'Retried ticket issuance', 'booking'], ['Smriti Joshi', 'Approved refund RF-3104', 'refund'], ['Prasanna Bajracharya', 'Changed role of Nabin Rai', 'access'],
    ['Bikash Thapa', 'Resent e-ticket', 'booking'], ['Smriti Joshi', 'Verified agency top-up NPR 200,000', 'finance'], ['Rachana Karki', 'Approved agency Everest Gateway Tours', 'agency'],
    ['System', 'Hold expired · seats released', 'job'], ['Prasanna Bajracharya', 'Rotated Buddha Air credentials', 'supplier'], ['Smriti Joshi', 'Changed markup Domestic flights 2.5% → 3%', 'pricing'],
  ];
  return Array.from({ length: 30 }, (_, i) => { const [who, what, area] = pick(r, acts); return { id: `a${i}`, who, what, area, at: stamp(i * 23 + 4), ip: `10.0.${between(r, 1, 9)}.${between(r, 2, 250)}` }; });
})();

export const ALERTS = [
  { n: 2, t: 'bookings failed ticketing and need a retry', to: '/bookings?status=Ticketing failed', tone: 'danger' as const },
  { n: 4, t: 'refunds waiting for finance approval', to: '/refunds', tone: 'warning' as const },
  { n: 1, t: 'agency awaiting verification', to: '/agencies', tone: 'warning' as const },
  { n: 1, t: 'payment gateway down (Fonepay)', to: '/suppliers', tone: 'danger' as const },
];
