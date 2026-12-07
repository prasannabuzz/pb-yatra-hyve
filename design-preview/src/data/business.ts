/** DEMO DATA — YatraHyve Business (agency & company portal). Mirrors capabilities in apps/business. */
import { between, dayLabel, emailOf, person, pick, refCode, rng, series, stamp } from './seed';

export const AGENCY = {
  name: 'Himal Treks & Travels Pvt. Ltd.', short: 'Himal Treks', tier: 'Gold', id: 'AG-10482', city: 'Thamel, Kathmandu', pan: '6012•••48', licence: 'DoT 2079/1123',
  wallet: 482350, creditLimit: 500000, creditUsed: 182000, creditDue: 'in 9 days', markup: '2.0%', owner: 'Ramesh Gurung',
};

export type B2BBooking = { ref: string; pnr: string; product: string; route: string; customer: string; travel: string; status: string; net: number; sell: number; commission: number; agent: string; created: string; createdMin: number; subAgent?: string };
export const B_BOOKINGS: B2BBooking[] = (() => {
  const r = rng(303);
  const routes: Record<string, string[]> = { Flight: ['KTM → PKR', 'KTM → BWA', 'KTM → BIR', 'PKR → KTM'], 'Intl flight': ['KTM → DXB', 'KTM → DEL', 'KTM → KUL'], Bus: ['Kathmandu → Pokhara', 'Kathmandu → Chitwan'], Hotel: ['Fishtail Lakeside · 2N', 'Thamel Courtyard · 3N'], eSIM: ['Thailand 8 GB', 'UAE 5 GB'], Tour: ['ABC Trek · 11D'] };
  return Array.from({ length: 64 }, (_, i) => {
    const product = pick(r, ['Flight', 'Flight', 'Flight', 'Intl flight', 'Bus', 'Bus', 'Hotel', 'eSIM', 'Tour'] as const);
    const net = product === 'Intl flight' ? between(r, 26000, 92000) : product === 'Hotel' || product === 'Tour' ? between(r, 9000, 90000) : product === 'eSIM' ? between(r, 900, 5000) : between(r, 1200, 18000);
    const mins = i * 53 + between(r, 2, 40);
    const status = i < 3 ? ['Held', 'Cancellation requested', 'Refund pending'][i] : pick(r, ['Ticketed', 'Ticketed', 'Ticketed', 'Confirmed', 'Confirmed', 'Cancelled', 'Refunded', 'Held']);
    return { ref: refCode(r), pnr: refCode(r, '').slice(0, 6), product, route: pick(r, routes[product]), customer: person(r), travel: dayLabel(between(r, -15, 40)), status, net, sell: Math.round(net * 1.02), commission: Math.round(net * (product === 'Flight' ? 0.038 : product === 'Hotel' ? 0.08 : 0.02)), agent: pick(r, ['Sunita K.', 'Dipesh M.', 'Ramesh G.']), created: stamp(mins), createdMin: mins, subAgent: r() > 0.8 ? pick(r, ['Pokhara branch', 'Lakeside Desk']) : undefined };
  });
})();

export const B_CUSTOMERS = (() => {
  const r = rng(404);
  return Array.from({ length: 28 }, (_, i) => { const n = person(r); return { id: `bc${i}`, name: n, email: emailOf(n), phone: `98${between(r, 10000000, 99999999)}`, trips: between(r, 1, 14), spend: between(r, 8000, 420000), last: dayLabel(-between(r, 1, 200)), type: pick(r, ['Individual', 'Individual', 'Group leader', 'Corporate']) as string, docs: r() > 0.3 }; });
})();

export type Txn = { id: string; at: string; kind: 'Booking' | 'Top-up' | 'Refund' | 'Commission' | 'Adjustment' | 'Credit repayment'; ref: string; amount: number; balance: number; status: string };
export const TXNS: Txn[] = (() => {
  const r = rng(505);
  let bal = AGENCY.wallet;
  return Array.from({ length: 40 }, (_, i) => {
    const kind = i === 4 || i === 17 ? 'Top-up' : i % 7 === 3 ? 'Commission' : i % 9 === 5 ? 'Refund' : i === 22 ? 'Adjustment' : 'Booking';
    const amount = kind === 'Top-up' ? 200000 : kind === 'Commission' ? between(r, 400, 6000) : kind === 'Refund' ? between(r, 2000, 14000) : kind === 'Adjustment' ? -1500 : -between(r, 1800, 48000);
    const row: Txn = { id: `WT-${88120 - i}`, at: stamp(i * 140 + 7), kind, ref: kind === 'Top-up' ? `BANK-${between(r, 10000, 99999)}` : refCode(r), amount, balance: bal, status: i === 0 ? 'Pending' : 'Settled' };
    bal -= amount;
    return row;
  });
})();

export const INVOICES = [
  { no: 'INV-2026-11', period: 'November 2026', amount: 1_842_300, due: '15 Dec', status: 'Due' },
  { no: 'INV-2026-10', period: 'October 2026', amount: 2_104_900, due: '15 Nov', status: 'Paid' },
  { no: 'INV-2026-09', period: 'September 2026', amount: 1_496_200, due: '15 Oct', status: 'Paid' },
  { no: 'INV-2026-08', period: 'August 2026', amount: 988_400, due: '15 Sep', status: 'Paid' },
  { no: 'CN-2026-031', period: 'Credit note · refund YHQ2LM8C', amount: -14_200, due: '—', status: 'Issued' },
];

export const STAFF_B = [
  { name: 'Ramesh Gurung', email: 'ramesh@himaltreks.test', role: 'Owner', last: 'now', status: 'Active' },
  { name: 'Sunita Karki', email: 'sunita@himaltreks.test', role: 'Booking agent', last: '8 min ago', status: 'Active' },
  { name: 'Dipesh Maharjan', email: 'dipesh@himaltreks.test', role: 'Booking agent', last: '1 h ago', status: 'Active' },
  { name: 'Anjali Thapa', email: 'anjali@himaltreks.test', role: 'Accountant', last: 'Yesterday', status: 'Active' },
  { name: 'Kiran Lama', email: 'kiran@himaltreks.test', role: 'Booking agent', last: '—', status: 'Invited' },
];

export const SUB_AGENTS = [
  { name: 'Pokhara branch', city: 'Pokhara', kind: 'Branch', credit: 100000, used: 42000, gmv: 820000, markup: '+1.0%', status: 'Active' },
  { name: 'Lakeside Desk', city: 'Pokhara', kind: 'Sub-agent', credit: 50000, used: 48500, gmv: 410000, markup: '+1.5%', status: 'Active' },
  { name: 'Chitwan Safari Counter', city: 'Sauraha', kind: 'Sub-agent', credit: 30000, used: 0, gmv: 0, markup: '+1.5%', status: 'Invited' },
];

export const SALES30 = series(808, 30, 160000, 0.35, 0.01);
export const COMM30 = SALES30.map((s) => Math.round(s * 0.031));
export const DAYS = Array.from({ length: 30 }, (_, i) => dayLabel(i - 29));

export const APPROVALS = [
  { id: 'TR-2210', traveller: 'Bibek Adhikari', dept: 'Sales', trip: 'KTM → DXB · 12–15 Jan', cost: 96400, policy: 'Over cap by NPR 16,400 (Economy cap 80,000)', reason: 'Client meeting moved; only later flights left', level: 'Department', age: '3 h' },
  { id: 'TR-2208', traveller: 'Sophie Carter', dept: 'Engineering', trip: 'Hotel Patan Durbar Inn · 3 nights', cost: 41700, policy: '4★ above policy (3★)', reason: 'Conference venue hotel', level: 'Company', age: '1 d' },
  { id: 'TR-2207', traveller: 'Nisha Pradhan', dept: 'Finance', trip: 'KTM → BWA · tomorrow', cost: 6210, policy: 'Booked inside 3-day lead time', reason: 'Audit visit added late', level: 'Department', age: '5 h' },
];
