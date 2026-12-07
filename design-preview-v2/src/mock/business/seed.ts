/**
 * Business portal demo data: three personas, each its own agency with its own state. All names, PAN numbers,
 * references and amounts are invented (Nepal-based, NPR) and live only in this tab's sessionStorage.
 */
import {
  AGENCY_STAFF_ROLE_HELP,
  OFFERINGS,
  STATUS_LABELS,
  bookingStage,
  statusLabel,
  type AgencyApplicationView,
  type AgencyCustomerDetail,
  type AgencyMarkupRule,
  type ApiClientView,
  type ApiCallView,
  type B2bMoney,
  type BookingStatus,
  type BookingSummary,
  type CorporateInvoiceView,
  type CorporateSettingsView,
  type CostCentreView,
  type DepartmentView,
  type EmployeeView,
  type Permission,
  type ProductType,
  type SavedReportView,
  type StatementLine,
  type StorefrontView,
  type SubAgentTemplateView,
  type TopupView,
  type TravelPolicyView,
  type TripView,
  type WebhookDeliveryView,
  type WebhookEndpointView,
  type AgencyStaffMember,
  type AgencyStaffRole,
} from '@yatrahyve/shared';
import type { AgencyUser } from '@business/api';
import { D, H, iso, rng, uid } from '../store';
import { addDays, breakdown, nepalToday } from '../products';

export type Persona = 'owner' | 'company' | 'applicant';
export const PERSONAS: { key: Persona; label: string; email: string; summary: string }[] = [
  { key: 'owner', label: 'Agency owner', email: 'prakash@himalayanroutes.test', summary: 'Himalayan Routes Travels · approved travel agency with sub-agents, a storefront, API access and a distribution agreement' },
  { key: 'company', label: 'Company account', email: 'sabina@everesthydro.test', summary: 'Everest Hydropower Ltd. · corporate travel with employees, policies, approvals and monthly invoices' },
  { key: 'applicant', label: 'Agency applying', email: 'tenzing@mustangtrails.test', summary: 'Mustang Trails · application not yet approved, so only the application is shown' },
];

const AGENCY_PERMS: Permission[] = ['b2b.access', 'b2b.profile.manage', 'b2b.booking.view', 'b2b.booking.create', 'b2b.booking.cancel', 'b2b.customer.manage', 'b2b.wallet.view', 'b2b.wallet.topup', 'b2b.markup.manage', 'b2b.users.manage', 'b2b.subagent.manage', 'b2b.report.view', 'b2b.api.manage', 'b2b.storefront.manage'];
const COMPANY_PERMS: Permission[] = ['b2b.access', 'b2b.profile.manage', 'b2b.booking.view', 'b2b.booking.create', 'b2b.booking.cancel', 'b2b.wallet.view', 'b2b.wallet.topup', 'b2b.users.manage', 'b2b.report.view', 'b2b.corporate.manage', 'b2b.trip.approve'];

export interface Agency {
  id: string;
  code: string;
  name: string;
  legalName: string;
  status: 'APPROVED' | 'PENDING';
  accountType: 'AGENCY' | 'CORPORATE';
  city: string;
  email: string;
  phone: string;
  pan: string;
}

export interface BizBooking {
  booking: BookingSummary;
  money: B2bMoney;
  bookedBy: { id: string | null; name: string | null };
  agencyCustomerId: string | null;
  invoices: { id: string; number: string; kind: 'INVOICE' | 'CREDIT_NOTE'; issuedAt: string; total: number }[];
  trip: TripView | null;
  /** When a paid booking is issued (ms since epoch). */
  issueAt?: number;
  commissionState?: 'PENDING' | 'PAID' | 'REVERSED' | 'LAPSED';
  commissionPaidAt?: string | null;
}

export interface SubAgent {
  id: string;
  code: string;
  name: string;
  legalName: string;
  status: 'APPROVED' | 'SUSPENDED';
  suspendedByParent: boolean;
  city: string;
  email: string;
  phone: string;
  pan: string;
  contactName: string;
  balance: number;
  creditLimit: number;
  commissionSharePercent: number;
  allowedPermissions: string[];
  templateId: string | null;
  users: { id: string; fullName: string; email: string; phone: string | null; role: string; isActive: boolean; lastLoginAt: string | null; createdAt: string }[];
  creditHistory: { id: string; amount: number; reason: string; setBy: string | null; createdAt: string }[];
  statusHistory: { fromStatus: any; toStatus: any; reason: string | null; by: string; createdAt: string }[];
  perf: { bookings: number; ticketed: number; cancelled: number; sales: number; commission: number };
  createdAt: string;
}

export interface BizState {
  persona: Persona;
  agency: Agency;
  user: AgencyUser;
  language: string;
  bookings: Record<string, BizBooking>;
  customers: Record<string, AgencyCustomerDetail>;
  wallet: { balance: number; creditLimit: number; alerts: { lowBalanceBelow: number | null; creditUsePercent: number | null } };
  lines: StatementLine[];
  topups: TopupView[];
  staff: AgencyStaffMember[];
  markups: AgencyMarkupRule[];
  subAgents: SubAgent[];
  templates: SubAgentTemplateView[];
  clients: ApiClientView[];
  webhooks: Record<string, WebhookEndpointView[]>;
  deliveries: Record<string, WebhookDeliveryView[]>;
  calls: Record<string, ApiCallView[]>;
  storefront: StorefrontView | null;
  reports: SavedReportView[];
  application: AgencyApplicationView;
  corporate: {
    settings: CorporateSettingsView;
    departments: DepartmentView[];
    costCentres: CostCentreView[];
    policies: TravelPolicyView[];
    employees: EmployeeView[];
    invoices: CorporateInvoiceView[];
  } | null;
  seq: number;
}

export const COMMISSION: Record<string, number> = { FLIGHT: 0.03, BUS: 0.04, ESIM: 0.08, HOTEL: 0.07, TOUR: 0.1, INSURANCE: 0.15, RENTAL: 0.06 };
const r0 = Math.round;

export function moneyOf(total: number, product: string, agencyMarkup: number): B2bMoney {
  const commission = r0(total * (COMMISSION[product] ?? 0.03));
  return { total, commission, net: total - commission, currency: 'NPR', agencyMarkup, customerPrice: total + agencyMarkup };
}
export const setStatus = (b: BookingSummary, s: BookingStatus) => ((b.status = s), (b.statusLabel = statusLabel(s, b.productType)), b);
export const stageOf = (b: BookingSummary) => bookingStage(b.status);

/* ----------------------------------------------------------------- people */

const FIRST = ['Aasha', 'Bikash', 'Sita', 'Ramesh', 'Pooja', 'Sujan', 'Anita', 'Nabin', 'Sunita', 'Dipesh', 'Kabita', 'Rajan', 'Manisha', 'Sagar', 'Rita', 'Kiran', 'Sarita', 'Hari', 'Laxmi', 'Bishal'];
const LAST = ['Gurung', 'Shrestha', 'Tamang', 'Thapa', 'Rai', 'Magar', 'Karki', 'Adhikari', 'Basnet', 'Maharjan', 'Sherpa', 'Limbu', 'Poudel', 'Khadka', 'Bhattarai'];
const FEMALE = new Set(['Aasha', 'Sita', 'Pooja', 'Anita', 'Sunita', 'Kabita', 'Manisha', 'Rita', 'Sarita', 'Laxmi']);

const ROUTES: [string, string, number, string][] = [
  ['KTM', 'PKR', 3650, 'Buddha Air'],
  ['KTM', 'BWA', 4300, 'Yeti Airlines'],
  ['KTM', 'BIR', 5150, 'Shree Airlines'],
  ['KTM', 'BDP', 6300, 'Buddha Air'],
  ['PKR', 'KTM', 3650, 'Yeti Airlines'],
  ['KTM', 'TMI', 4800, 'Tara Air'],
  ['KTM', 'DHI', 8800, 'Buddha Air'],
  ['KTM', 'JKR', 3400, 'Shree Airlines'],
];

function flightBooking(ref: string, r: () => number, created: number, status: BookingStatus, paxN: number, contact: { name: string; email: string; phone: string }, agency: Agency): BookingSummary {
  const [o, d, fare, airline] = ROUTES[Math.floor(r() * ROUTES.length)];
  const travel = addDays(nepalToday(), Math.round((created > 0 ? -created / D : 0) + 3 + r() * 25));
  const per = fare + 450;
  const fb = [breakdown(per, paxN)];
  const pax = Array.from({ length: paxN }, (_, i) => {
    const f = FIRST[Math.floor(r() * FIRST.length)];
    const l = i === 0 ? contact.name.split(' ').slice(-1)[0] : LAST[Math.floor(r() * LAST.length)];
    return { id: `${ref}-P${i}`, paxType: 'ADULT', title: FEMALE.has(f) ? 'Ms' : 'Mr', firstName: f, lastName: l, gender: FEMALE.has(f) ? 'FEMALE' : 'MALE', nationality: 'NP', tickets: [] as { segmentId: string; ticketNumber: string | null; status: string }[] };
  });
  const seg = { id: `${ref}-S0`, direction: 'OUTBOUND' as const, airlineName: airline, flightNumber: `${airline === 'Buddha Air' ? 'U4' : airline === 'Yeti Airlines' ? 'YT' : airline === 'Tara Air' ? 'TB' : 'N9'} ${600 + Math.floor(r() * 90)}`, origin: o, destination: d, departureDate: travel, departureTime: `0${6 + Math.floor(r() * 4)}:${r() > 0.5 ? '15' : '40'}`, arrivalTime: null, fareClass: 'Y' };
  const ticketed = ['TICKETED', 'CANCELLATION_REQUESTED', 'REFUND_PENDING', 'REFUNDED'].includes(status);
  if (ticketed) pax.forEach((p, i) => (p.tickets = [{ segmentId: seg.id, ticketNumber: `9990${String(Math.floor(r() * 1e9)).padStart(9, '0')}${i}`, status: status === 'REFUNDED' ? 'REFUNDED' : 'ISSUED' }]));
  const at = new Date(Date.now() - created).toISOString();
  const total = per * paxN;
  return {
    reference: ref,
    productType: 'FLIGHT',
    channel: 'B2B',
    agency: { code: agency.code, name: agency.name },
    status,
    statusLabel: STATUS_LABELS[status],
    tripType: 'ONE_WAY',
    pnr: status === 'EXPIRED' ? null : ref.slice(2),
    totalAmount: total,
    currency: 'NPR',
    coupon: null,
    holdExpiresAt: status === 'RESERVED' ? new Date(Date.now() + 18 * 60_000).toISOString() : null,
    createdAt: at,
    segments: [seg],
    passengers: pax,
    contact,
    payments: ticketed ? [{ id: `${ref}-PAY1`, gateway: 'wallet', status: 'SUCCESS', amount: total, reference: `WAL-${ref}`, createdAt: at, verifiedAt: at }] : [],
    fareBreakdown: fb,
    cancellation: status === 'CANCELLATION_REQUESTED' ? { status: 'REQUESTED', reason: 'Change of travel plans', createdAt: iso(created / 2) } : status === 'REFUNDED' ? { status: 'APPROVED', reason: 'Customer cancelled', createdAt: iso(created / 2), resolvedAt: iso(created / 3) } : null,
    refund: status === 'REFUNDED' ? { status: 'PROCESSED', amount: r0(total * 0.8), createdAt: iso(created / 2), processedAt: iso(created / 3), method: 'Agency wallet' } : status === 'REFUND_PENDING' ? { status: 'PENDING', amount: r0(total * 0.8), createdAt: iso(created / 2), processedAt: null, method: 'Agency wallet' } : null,
    capabilities: { roundTrip: true, infants: false, holds: true, fareRevalidation: 'research', cancellation: true, refund: true, invoiceDownload: true, flightStatus: true, transactionLookup: true },
    ticketEmailSent: ticketed,
  };
}

/* ------------------------------------------------------------------ seeds */

const STATUS_MIX: BookingStatus[] = ['TICKETED', 'TICKETED', 'TICKETED', 'TICKETED', 'TICKETED', 'TICKETED', 'RESERVED', 'TICKETED', 'CANCELLED', 'TICKETED', 'EXPIRED', 'REFUNDED', 'TICKETED', 'CANCELLATION_REQUESTED', 'TICKETED', 'TICKETED', 'PAYMENT_FAILED', 'TICKETED'];

function seedBookings(s: BizState, staffNames: { id: string; name: string }[], n: number, seed: number) {
  const r = rng(seed);
  const customers = Object.values(s.customers);
  for (let i = 0; i < n; i++) {
    const ref = `YHB${(seed % 97).toString(36).toUpperCase()}${String(1000 + i * 7).slice(-4)}${'KQXZMT'[i % 6]}`;
    const created = i < 3 ? (i + 1) * 3 * H : (i * 1.7 + r() * 2) * D;
    const status = STATUS_MIX[i % STATUS_MIX.length];
    const cust = customers.length && r() > 0.35 ? customers[Math.floor(r() * customers.length)] : null;
    const contact = cust ? { name: cust.customer.fullName, email: cust.customer.email ?? 'bookings@example.test', phone: cust.customer.phone ?? '9800000000' } : { name: `${FIRST[i % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`, email: `traveller${i}@example.test`, phone: `98${String(41000000 + i * 3371).slice(0, 8)}` };
    const b = flightBooking(ref, r, created, status, 1 + Math.floor(r() * 3), contact, s.agency);
    const markup = s.agency.accountType === 'CORPORATE' ? 0 : 300 * b.passengers.length;
    const money = s.agency.accountType === 'CORPORATE' ? { ...moneyOf(b.totalAmount, 'FLIGHT', 0), commission: 0, net: b.totalAmount } : moneyOf(b.totalAmount, 'FLIGHT', markup);
    const by = staffNames[i % staffNames.length];
    const issued = b.status === 'TICKETED' || b.status === 'CANCELLATION_REQUESTED' || b.status === 'REFUNDED';
    s.bookings[ref] = {
      booking: b,
      money: b.status === 'REFUNDED' ? { ...money, commissionReversed: true } : money,
      bookedBy: by,
      agencyCustomerId: cust?.customer.id ?? null,
      invoices: issued ? [{ id: uid(0xb10, i), number: `YH/82-83/${String(4100 + i).padStart(5, '0')}`, kind: 'INVOICE', issuedAt: b.createdAt, total: b.totalAmount }, ...(b.status === 'REFUNDED' ? [{ id: uid(0xb11, i), number: `YH/82-83/CN${String(210 + i).padStart(4, '0')}`, kind: 'CREDIT_NOTE' as const, issuedAt: iso(created / 3), total: -(b.refund?.amount ?? 0) }] : [])] : [],
      trip: null,
      commissionState: b.status === 'TICKETED' || b.status === 'CANCELLATION_REQUESTED' ? 'PAID' : b.status === 'REFUNDED' ? 'REVERSED' : b.status === 'RESERVED' ? 'PENDING' : 'LAPSED',
      commissionPaidAt: issued ? b.createdAt : null,
    };
    if (cust && issued) {
      cust.customer.bookings += 1;
      cust.customer.lastBookedAt = cust.customer.lastBookedAt && cust.customer.lastBookedAt > b.createdAt ? cust.customer.lastBookedAt : b.createdAt;
    }
  }
}

function seedCustomers(s: BizState) {
  const people: [string, string, string, string][] = [
    ['Aasha Gurung', 'aasha.gurung@example.test', '9841234567', 'Lakeside-6, Pokhara'],
    ['Ramesh Shrestha', 'ramesh.shrestha@example.test', '9851023344', 'Baneshwor, Kathmandu'],
    ['Sunita Tamang', 'sunita.t@example.test', '9803344556', 'Boudha, Kathmandu'],
    ['Dipesh Karki', 'dipesh.karki@example.test', '9812233445', 'Biratnagar-4'],
    ['Pooja Maharjan', 'pooja.m@example.test', '9860011223', 'Patan, Lalitpur'],
    ['Nima Sherpa', 'nima.sherpa@example.test', '9842211002', 'Namche Bazaar, Solukhumbu'],
    ['Kabita Rai', null as unknown as string, '9817001122', 'Dharan-8'],
    ['Bishal Adhikari', 'bishal.a@example.test', '9849988776', 'Bharatpur, Chitwan'],
  ];
  people.forEach(([fullName, email, phone, address], i) => {
    const id = uid(0xc0, i + 1);
    const [first, last] = fullName.split(' ');
    const female = FEMALE.has(first) || first === 'Nima' ? first !== 'Nima' : false;
    s.customers[id] = {
      customer: { id, fullName, email: email ?? null, phone, travellers: i % 3 === 0 ? 3 : 1, bookings: 0, lastBookedAt: null, createdAt: iso((40 + i * 9) * D), address, notes: i === 0 ? 'Prefers morning flights. Usually travels with family.' : null, createdBy: { id: s.user.id, name: s.user.fullName }, updatedAt: iso((5 + i) * D) },
      travellers: [
        { id: uid(0xc1, i * 10 + 1), title: female ? 'Ms' : 'Mr', firstName: first, lastName: last, gender: female ? 'FEMALE' : 'MALE', dateOfBirth: `19${80 + (i % 15)}-0${1 + (i % 9)}-1${i % 9}`, nationality: 'NP', document: { type: 'CITIZENSHIP', last4: String(4410 + i * 37).slice(-4), country: 'NP', expiry: null }, lastUsedAt: iso((3 + i) * D) },
        ...(i % 3 === 0
          ? [
              { id: uid(0xc1, i * 10 + 2), title: 'Mrs', firstName: 'Sita', lastName: last, gender: 'FEMALE' as const, dateOfBirth: '1986-04-12', nationality: 'NP', document: { type: 'PASSPORT' as const, last4: '7721', country: 'NP', expiry: '2031-03-01' }, lastUsedAt: iso(10 * D) },
              { id: uid(0xc1, i * 10 + 3), title: 'Mstr', firstName: 'Aarav', lastName: last, gender: 'MALE' as const, dateOfBirth: '2016-09-30', nationality: 'NP', document: null, lastUsedAt: null },
            ]
          : []),
      ],
    };
  });
}

function staffMember(id: string, fullName: string, email: string, role: string, you: boolean, extra: Partial<AgencyStaffMember> = {}): AgencyStaffMember {
  const names: Record<string, string> = { AGENCY_ADMIN: 'Agency administrator', AGENCY_BOOKER: 'Booking agent', AGENCY_ACCOUNTANT: 'Accountant', TRAVEL_APPROVER: 'Travel approver' };
  return { id, fullName, email, phone: '98' + String(4e7 + id.length * 1234567).slice(0, 8), roles: [{ code: role, name: names[role] }], isActive: true, lastLoginAt: you ? iso(5 * 60_000) : iso(2 * D), createdAt: iso(120 * D), you, lockedUntil: null, ...extra };
}
export const STAFF_ROLES = (company: boolean) =>
  (['AGENCY_ADMIN', 'AGENCY_BOOKER', 'AGENCY_ACCOUNTANT', ...(company ? ['TRAVEL_APPROVER'] : [])] as AgencyStaffRole[]).map((code) => ({ code, name: ROLE_NAMES[code], help: AGENCY_STAFF_ROLE_HELP[code] }));
export const ROLE_NAMES: Record<AgencyStaffRole, string> = { AGENCY_ADMIN: 'Agency administrator', AGENCY_BOOKER: 'Booking agent', AGENCY_ACCOUNTANT: 'Accountant', TRAVEL_APPROVER: 'Travel approver' };

function statementLines(s: BizState) {
  const lines: StatementLine[] = [];
  let bal = s.wallet.balance - 0;
  const items = Object.values(s.bookings)
    .filter((b) => b.booking.payments.length)
    .sort((a, b) => b.booking.createdAt.localeCompare(a.booking.createdAt));
  // newest first while walking back; reversed at the end
  for (const b of items) {
    const at = b.booking.createdAt;
    if (b.money.commission && b.commissionState !== 'LAPSED') {
      lines.push({ date: at, journalReference: `JV-${b.booking.reference}-C`, kind: 'BOOKING_TICKETED', description: `Commission on ${b.booking.reference}`, bookingReference: b.booking.reference, amount: b.money.commission, balance: bal });
      bal -= b.money.commission;
    }
    lines.push({ date: at, journalReference: `JV-${b.booking.reference}`, kind: 'WALLET_BOOKING_DEBIT', description: `Booking ${b.booking.reference} (${b.booking.segments[0]?.origin ?? ''}–${b.booking.segments[0]?.destination ?? ''})`, bookingReference: b.booking.reference, amount: -b.money.total, balance: bal });
    bal += b.money.total;
  }
  for (const t of s.topups.filter((x) => x.status === 'APPROVED')) {
    lines.push({ date: t.decidedAt ?? t.createdAt, journalReference: t.journalReference ?? `JV-${t.reference}`, kind: 'WALLET_TOPUP', description: `Top-up ${t.reference} (${t.method === 'GATEWAY' ? 'online' : 'bank transfer'})`, bookingReference: null, amount: t.amount, balance: bal });
    bal -= t.amount;
  }
  lines.sort((a, b) => a.date.localeCompare(b.date));
  // recompute running balances oldest → newest so they always add up
  let run = s.wallet.balance - lines.reduce((n, l) => n + l.amount, 0);
  for (const l of lines) l.balance = run += l.amount;
  s.lines = lines;
}

export function seedState(persona: Persona): BizState {
  const company = persona === 'company';
  const applying = persona === 'applicant';
  const agency: Agency = company
    ? { id: uid(0xa9, 2), code: 'AG00142', name: 'Everest Hydropower', legalName: 'Everest Hydropower Ltd.', status: 'APPROVED', accountType: 'CORPORATE', city: 'Kathmandu', email: 'travel@everesthydro.test', phone: '01-4412233', pan: '609874512' }
    : applying
      ? { id: uid(0xa9, 3), code: 'AG00188', name: 'Mustang Trails', legalName: 'Mustang Trails Pvt. Ltd.', status: 'PENDING', accountType: 'AGENCY', city: 'Jomsom', email: 'hello@mustangtrails.test', phone: '069-440123', pan: '' }
      : { id: uid(0xa9, 1), code: 'AG00027', name: 'Himalayan Routes Travels', legalName: 'Himalayan Routes Travels Pvt. Ltd.', status: 'APPROVED', accountType: 'AGENCY', city: 'Kathmandu', email: 'accounts@himalayanroutes.test', phone: '01-4701122', pan: '301245678' };
  const p = PERSONAS.find((x) => x.key === persona)!;
  const userName = company ? 'Sabina Koirala' : applying ? 'Tenzing Gurung' : 'Prakash Adhikari';
  const user: AgencyUser = {
    id: uid(0xa1, persona === 'owner' ? 1 : company ? 2 : 3),
    email: p.email,
    fullName: userName,
    language: 'en',
    distributor: persona === 'owner',
    roles: company ? [{ code: 'AGENCY_ADMIN', name: 'Agency administrator' }, { code: 'TRAVEL_APPROVER', name: 'Travel approver' }] : [{ code: 'AGENCY_ADMIN', name: 'Agency administrator' }],
    permissions: company ? COMPANY_PERMS : applying ? ['b2b.access', 'b2b.profile.manage'] : AGENCY_PERMS,
    agency: { id: agency.id, code: agency.code, name: agency.name, status: agency.status, parentAgencyId: null, accountType: agency.accountType },
  };
  const s: BizState = {
    persona,
    agency,
    user,
    language: 'en',
    bookings: {},
    customers: {},
    wallet: company ? { balance: 185_000, creditLimit: 500_000, alerts: { lowBalanceBelow: 50_000, creditUsePercent: 80 } } : { balance: 248_650, creditLimit: 300_000, alerts: { lowBalanceBelow: 25_000, creditUsePercent: 80 } },
    lines: [],
    topups: [],
    staff: [],
    markups: [],
    subAgents: [],
    templates: [],
    clients: [],
    webhooks: {},
    deliveries: {},
    calls: {},
    storefront: null,
    reports: [],
    application: null as unknown as AgencyApplicationView,
    corporate: null,
    seq: 1,
  };

  s.application = {
    agency: { id: agency.id, code: agency.code, legalName: agency.legalName, tradeName: agency.name, panVatNumber: agency.pan || null, email: agency.email, phone: agency.phone, address: applying ? 'Jomsom-4, Mustang' : company ? 'Hattisar, Kathmandu' : 'Thamel Marg, Kathmandu-26', city: agency.city, website: applying ? null : `https://www.${company ? 'everesthydro' : 'himalayanroutes'}.test`, licenceNumber: company ? null : applying ? null : 'DOT/TA/2071/1184', contactName: userName, contactPhone: '9851000000', status: agency.status, submittedAt: applying ? null : iso(400 * D), approvedAt: applying ? null : iso(395 * D), createdAt: iso((applying ? 2 : 402) * D) },
    documents: applying
      ? [{ id: uid(0xd0, 1), kind: 'REGISTRATION_CERTIFICATE', fileName: 'company-registration.pdf', contentType: 'application/pdf', size: 482_113, status: 'PENDING', reason: null, createdAt: iso(1 * D), reviewedAt: null }]
      : [
          { id: uid(0xd0, 1), kind: 'REGISTRATION_CERTIFICATE', fileName: 'company-registration.pdf', contentType: 'application/pdf', size: 482_113, status: 'ACCEPTED', reason: null, createdAt: iso(401 * D), reviewedAt: iso(396 * D) },
          { id: uid(0xd0, 2), kind: 'PAN_VAT_CERTIFICATE', fileName: 'pan-certificate.pdf', contentType: 'application/pdf', size: 210_552, status: 'ACCEPTED', reason: null, createdAt: iso(401 * D), reviewedAt: iso(396 * D) },
          ...(company ? [] : [{ id: uid(0xd0, 3), kind: 'TOURISM_LICENCE' as const, fileName: 'tourism-licence.jpg', contentType: 'image/jpeg', size: 1_204_882, status: 'ACCEPTED' as const, reason: null, createdAt: iso(401 * D), reviewedAt: iso(396 * D) }]),
        ],
    history: applying ? [{ fromStatus: null, toStatus: 'PENDING', reason: null, by: userName, createdAt: iso(2 * D) }] : [{ fromStatus: null, toStatus: 'PENDING', reason: null, by: userName, createdAt: iso(402 * D) }, { fromStatus: 'PENDING', toStatus: 'UNDER_REVIEW', reason: null, by: userName, createdAt: iso(400 * D) }, { fromStatus: 'UNDER_REVIEW', toStatus: 'APPROVED', reason: 'Documents verified.', by: 'Anil Shrestha (YatraHyve Operations)', createdAt: iso(395 * D) }],
    editable: applying,
    missing: applying ? ['PAN_VAT_CERTIFICATE'] : [],
    lastMessage: applying ? null : 'Welcome aboard: your agency is approved.',
  };
  if (applying) return s;

  s.staff = company
    ? [
        staffMember(user.id, userName, p.email, 'AGENCY_ADMIN', true, { roles: user.roles }),
        staffMember(uid(0xa1, 21), 'Rajan Bhattarai', 'rajan@everesthydro.test', 'TRAVEL_APPROVER', false),
        staffMember(uid(0xa1, 22), 'Manisha Thapa', 'manisha@everesthydro.test', 'AGENCY_BOOKER', false),
        staffMember(uid(0xa1, 23), 'Hari Poudel', 'hari@everesthydro.test', 'AGENCY_ACCOUNTANT', false),
      ]
    : [
        staffMember(user.id, userName, p.email, 'AGENCY_ADMIN', true),
        staffMember(uid(0xa1, 11), 'Sujan Maharjan', 'sujan@himalayanroutes.test', 'AGENCY_BOOKER', false),
        staffMember(uid(0xa1, 12), 'Anita Basnet', 'anita@himalayanroutes.test', 'AGENCY_BOOKER', false),
        staffMember(uid(0xa1, 13), 'Kiran Khadka', 'kiran@himalayanroutes.test', 'AGENCY_ACCOUNTANT', false),
        staffMember(uid(0xa1, 14), 'Sagar Limbu', 'sagar@himalayanroutes.test', 'AGENCY_BOOKER', false, { isActive: false, lastLoginAt: iso(60 * D) }),
      ];
  const bookers = s.staff.filter((m) => m.isActive && m.roles[0].code !== 'AGENCY_ACCOUNTANT').map((m) => ({ id: m.id, name: m.fullName }));
  if (!company) seedCustomers(s);
  seedBookings(s, bookers, company ? 14 : 26, company ? 7 : 3);

  s.topups = [
    { id: uid(0xe0, 1), reference: 'TU-24A7Q', agency: { id: agency.id, code: agency.code, name: agency.name }, amount: 150_000, method: 'BANK_TRANSFER', bankReference: 'NABIL-882134', depositedAt: iso(20 * D), note: null, status: 'APPROVED', requestedBy: { type: 'agency', name: 'Kiran Khadka' }, decidedByName: 'Finance team', decidedAt: iso(19 * D), decisionNote: null, journalReference: 'JV-TU-24A7Q', createdAt: iso(20 * D), purpose: 'TOPUP', gateway: null, gatewayReference: null, slip: { fileName: 'nabil-deposit.jpg', contentType: 'image/jpeg', size: 312_000 } },
    { id: uid(0xe0, 2), reference: 'TU-25K9M', agency: { id: agency.id, code: agency.code, name: agency.name }, amount: 50_000, method: 'GATEWAY', bankReference: '', depositedAt: null, note: null, status: 'APPROVED', requestedBy: { type: 'agency', name: userName }, decidedByName: null, decidedAt: iso(8 * D), decisionNote: null, journalReference: 'JV-TU-25K9M', createdAt: iso(8 * D), purpose: 'TOPUP', gateway: 'esewa', gatewayReference: 'ESW-0012988', slip: null },
    { id: uid(0xe0, 3), reference: 'TU-26P3D', agency: { id: agency.id, code: agency.code, name: agency.name }, amount: 75_000, method: 'BANK_TRANSFER', bankReference: 'GBIME-551902', depositedAt: iso(1 * D), note: 'Deposited at the New Road branch.', status: 'PENDING', requestedBy: { type: 'agency', name: 'Kiran Khadka' }, decidedByName: null, decidedAt: null, decisionNote: null, journalReference: null, createdAt: iso(1 * D), purpose: 'TOPUP', gateway: null, gatewayReference: null, slip: null },
  ];
  statementLines(s);

  if (company) {
    s.corporate = seedCorporate(s);
    return s;
  }

  s.markups = [
    { id: uid(0xf0, 1), productType: 'FLIGHT', origin: null, destination: null, calc: 'FIXED', value: 300, active: true, appliesTo: 'SELF', updatedByName: userName, updatedAt: iso(30 * D) },
    { id: uid(0xf0, 2), productType: 'FLIGHT', origin: 'KTM', destination: 'PKR', calc: 'FIXED', value: 250, active: true, appliesTo: 'SELF', updatedByName: userName, updatedAt: iso(12 * D) },
    { id: uid(0xf0, 3), productType: 'BUS', origin: null, destination: null, calc: 'FIXED', value: 100, active: true, appliesTo: 'SELF', updatedByName: userName, updatedAt: iso(30 * D) },
    { id: uid(0xf0, 4), productType: 'HOTEL', origin: null, destination: null, calc: 'PERCENT', value: 5, active: true, appliesTo: 'SELF', updatedByName: userName, updatedAt: iso(9 * D) },
    { id: uid(0xf0, 5), productType: 'TOUR', origin: null, destination: null, calc: 'PERCENT', value: 4, active: false, appliesTo: 'SELF', updatedByName: userName, updatedAt: iso(4 * D) },
    { id: uid(0xf0, 6), productType: 'FLIGHT', origin: null, destination: null, calc: 'FIXED', value: 150, active: true, appliesTo: 'BRANCH', updatedByName: userName, updatedAt: iso(20 * D) },
  ];

  s.templates = [
    { id: uid(0xf1, 1), name: 'Booking counter', description: 'Books and cancels for walk-in customers; no wallet top-ups of its own.', allowedPermissions: ['b2b.booking.view', 'b2b.booking.create', 'b2b.booking.cancel', 'b2b.customer.manage', 'b2b.wallet.view', 'b2b.report.view'], rolePermissions: {}, subAgents: 2, updatedAt: iso(40 * D) },
    { id: uid(0xf1, 2), name: 'Full branch', description: 'Everything a sub-agent may have, including its own sub-agents.', allowedPermissions: ['b2b.profile.manage', 'b2b.booking.view', 'b2b.booking.create', 'b2b.booking.cancel', 'b2b.customer.manage', 'b2b.wallet.view', 'b2b.wallet.topup', 'b2b.markup.manage', 'b2b.report.view', 'b2b.users.manage', 'b2b.subagent.manage'], rolePermissions: {}, subAgents: 1, updatedAt: iso(55 * D) },
  ];
  const sub = (i: number, name: string, city: string, contact: string, bal: number, limit: number, share: number, perf: SubAgent['perf'], status: SubAgent['status'] = 'APPROVED'): SubAgent => ({
    id: uid(0xa8, i),
    code: `AG00${300 + i}`,
    name,
    legalName: `${name} Pvt. Ltd.`,
    status,
    suspendedByParent: status === 'SUSPENDED',
    city,
    email: `${name.split(' ')[0].toLowerCase()}@example.test`,
    phone: `0${61 + i}-52${i}${i}${i}${i}`,
    pan: `60${i}12${i}45${i}`,
    contactName: contact,
    balance: bal,
    creditLimit: limit,
    commissionSharePercent: share,
    allowedPermissions: i === 3 ? s.templates[1].allowedPermissions : s.templates[0].allowedPermissions,
    templateId: i === 3 ? s.templates[1].id : s.templates[0].id,
    users: [
      { id: uid(0xa7, i * 10 + 1), fullName: contact, email: `${contact.split(' ')[0].toLowerCase()}@${name.split(' ')[0].toLowerCase()}.test`, phone: '9846000000', role: 'AGENCY_ADMIN', isActive: true, lastLoginAt: iso((i + 1) * H), createdAt: iso((90 + i * 10) * D) },
      { id: uid(0xa7, i * 10 + 2), fullName: `${FIRST[i + 4]} ${LAST[i + 2]}`, email: `counter@${name.split(' ')[0].toLowerCase()}.test`, phone: null, role: 'AGENCY_BOOKER', isActive: i !== 2, lastLoginAt: iso((i + 2) * D), createdAt: iso((60 + i * 10) * D) },
    ],
    creditHistory: [{ id: uid(0xa6, i), amount: limit, reason: 'Opening credit for the season', setBy: userName, createdAt: iso((80 + i) * D) }],
    statusHistory: [{ fromStatus: null, toStatus: 'APPROVED', reason: null, by: userName, createdAt: iso((90 + i * 10) * D) }, ...(status === 'SUSPENDED' ? [{ fromStatus: 'APPROVED', toStatus: 'SUSPENDED', reason: 'Outstanding balance over 30 days.', by: userName, createdAt: iso(6 * D) }] : [])],
    perf,
    createdAt: iso((90 + i * 10) * D),
  });
  s.subAgents = [
    sub(1, 'Pokhara Lakeside Tours', 'Pokhara', 'Hari Gurung', 42_300, 60_000, 50, { bookings: 38, ticketed: 33, cancelled: 3, sales: 214_800, commission: 6_440 }),
    sub(2, 'Chitwan Safari Booking Centre', 'Bharatpur', 'Laxmi Mahato', -12_850, 40_000, 40, { bookings: 21, ticketed: 17, cancelled: 2, sales: 98_400, commission: 2_950 }),
    sub(3, 'Biratnagar Air Ticketing', 'Biratnagar', 'Rajan Rai', 8_150, 25_000, 60, { bookings: 12, ticketed: 9, cancelled: 1, sales: 61_800, commission: 1_850 }, 'SUSPENDED'),
  ];

  s.clients = [
    {
      id: uid(0xf2, 1),
      name: 'Himalayan Routes website',
      environment: 'LIVE',
      status: 'ACTIVE',
      scopes: ['search', 'book', 'pay', 'read', 'cancel'],
      ipAllowlist: ['103.10.28.14'],
      rateLimitPerMinute: 300,
      actingUser: { id: user.id, name: userName },
      suspendedReason: null,
      suspendedAt: null,
      lastUsedAt: iso(14 * 60_000),
      createdAt: iso(70 * D),
      keys: [{ id: uid(0xf3, 1), prefix: 'yh_live_7Hq2', last4: 'x9Ka', createdAt: iso(70 * D), lastUsedAt: iso(14 * 60_000), revokedAt: null }],
    },
    {
      id: uid(0xf2, 2),
      name: 'Mobile app (sandbox)',
      environment: 'SANDBOX',
      status: 'ACTIVE',
      scopes: ['search', 'read'],
      ipAllowlist: [],
      rateLimitPerMinute: 60,
      actingUser: { id: user.id, name: userName },
      suspendedReason: null,
      suspendedAt: null,
      lastUsedAt: iso(3 * D),
      createdAt: iso(15 * D),
      keys: [{ id: uid(0xf3, 2), prefix: 'yh_test_P0aM', last4: 'R2bD', createdAt: iso(15 * D), lastUsedAt: iso(3 * D), revokedAt: null }],
    },
  ];
  const refs = Object.keys(s.bookings);
  for (const c of s.clients) {
    s.webhooks[c.id] = c.environment === 'LIVE' ? [{ id: uid(0xf4, 1), url: 'https://www.himalayanroutes.test/hooks/yatrahyve', events: ['booking.confirmed', 'booking.cancelled', 'booking.refunded'], active: true, createdAt: iso(60 * D) }] : [];
    s.deliveries[c.id] = c.environment === 'LIVE' ? Array.from({ length: 9 }, (_, i) => ({ id: uid(0xf5, i), eventId: `evt_${(9000 + i).toString(36)}`, eventType: i % 4 === 3 ? 'booking.cancelled' : 'booking.confirmed', bookingReference: refs[i] ?? null, status: i === 2 ? ('FAILED' as const) : ('DELIVERED' as const), attempts: i === 2 ? 8 : 1, lastStatusCode: i === 2 ? 502 : 200, lastError: i === 2 ? 'Bad gateway from your server' : null, lastAttemptAt: iso((i + 1) * 5 * H), deliveredAt: i === 2 ? null : iso((i + 1) * 5 * H), createdAt: iso((i + 1) * 5 * H) })) : [];
    s.calls[c.id] = Array.from({ length: 34 }, (_, i) => {
      const fail = i % 9 === 4;
      const ops = ['POST /v1/flights/search', 'POST /v1/flights/quote', 'POST /v1/bookings', 'POST /v1/bookings/{ref}/pay', 'GET /v1/bookings/{ref}'];
      const [method, path] = ops[i % ops.length].split(' ');
      return { id: uid(0xf6, c.environment === 'LIVE' ? i : 100 + i), method, path: path.replace('{ref}', refs[i % refs.length] ?? 'YHB0000'), status: fail ? 422 : 200, durationMs: 120 + ((i * 37) % 900), ip: '103.10.28.14', errorCode: fail ? 'VALIDATION_ERROR' : null, bookingReference: path.includes('{ref}') ? refs[i % refs.length] ?? null : null, createdAt: iso(i * 47 * 60_000) };
    });
  }

  s.storefront = {
    id: uid(0xf7, 1),
    agency: { id: agency.id, code: agency.code, name: agency.name, status: agency.status },
    status: 'ACTIVE',
    subdomain: 'himalayanroutes',
    subdomainUrl: 'https://himalayanroutes.shops.yatrahyve.test',
    customDomain: 'book.himalayanroutes.test',
    domainVerification: { recordName: '_yatrahyve.book.himalayanroutes.test', recordValue: 'yh-verify=7d1c2a90e5', verifiedAt: iso(30 * D) },
    brand: { displayName: 'Himalayan Routes', tagline: 'Flights, buses and treks across Nepal', primaryColor: '#0B5D5B', accentColor: '#F4B43C', logoUrl: null },
    contact: { email: 'book@himalayanroutes.test', phone: '+977 1-4701122', address: 'Thamel Marg, Kathmandu-26' },
    products: ['FLIGHT_DOMESTIC', 'BUS', 'HOTEL', 'TOUR', 'ESIM'],
    pages: [
      { slug: 'about', title: 'About Himalayan Routes', body: 'We have planned journeys across Nepal since 2011. (Demo text.)', published: true, updatedAt: iso(30 * D) },
      { slug: 'contact', title: 'Contact us', body: 'Visit us in Thamel or call +977 1-4701122. (Demo text.)', published: true, updatedAt: iso(30 * D) },
      { slug: 'terms', title: 'Terms of sale', body: 'Bookings are subject to the supplier’s fare rules. (Demo text.)', published: true, updatedAt: iso(30 * D) },
    ],
    submittedAt: iso(35 * D),
    reviewedAt: iso(33 * D),
    reviewedBy: 'Operations team',
    reviewNote: null,
    createdAt: iso(40 * D),
    updatedAt: iso(30 * D),
    version: 3,
  };

  s.reports = [
    { id: uid(0xf8, 1), name: 'Weekly booking funnel', kind: 'agency.funnel', window: 'last7', filters: {}, schedule: 'WEEKLY', recipients: [p.email, 'kiran@himalayanroutes.test'], createdBy: userName, nextRunAt: iso(-3 * D), lastRunAt: iso(4 * D), lastStatus: 'SENT', lastError: null, createdAt: iso(50 * D) },
    { id: uid(0xf8, 2), name: 'Monthly earnings by product', kind: 'agency.margins', window: 'lastMonth', filters: {}, schedule: 'MONTHLY', recipients: [p.email], createdBy: userName, nextRunAt: iso(-20 * D), lastRunAt: iso(10 * D), lastStatus: 'SENT', lastError: null, createdAt: iso(80 * D) },
  ];
  return s;
}

/* -------------------------------------------------------------- corporate */

function seedCorporate(s: BizState): NonNullable<BizState['corporate']> {
  const approver = { id: s.staff[1].id, name: s.staff[1].fullName };
  const me = { id: s.user.id, name: s.user.fullName };
  const departments: DepartmentView[] = [
    { id: uid(0xc5, 1), name: 'Engineering', approver, employees: 4 },
    { id: uid(0xc5, 2), name: 'Site Operations', approver, employees: 3 },
    { id: uid(0xc5, 3), name: 'Finance & Admin', approver: me, employees: 2 },
  ];
  const costCentres: CostCentreView[] = [
    { id: uid(0xc6, 1), code: 'CC-100', name: 'Head office', active: true },
    { id: uid(0xc6, 2), code: 'CC-210', name: 'Upper Tamakoshi site', active: true },
    { id: uid(0xc6, 3), code: 'CC-220', name: 'Arun III survey', active: true },
    { id: uid(0xc6, 4), code: 'CC-900', name: 'Training', active: false },
  ];
  const policies: TravelPolicyView[] = [
    { id: uid(0xc7, 1), name: 'Standard staff travel', description: 'Domestic flights and buses, hotels up to 3 stars, booked at least 3 days ahead.', isDefault: true, products: ['FLIGHT_DOMESTIC', 'BUS', 'HOTEL', 'INSURANCE'], maxCabin: 'ECONOMY', maxHotelStars: 3, priceCaps: { FLIGHT: 12_000, HOTEL: 7_000 }, minLeadDays: 3, employees: 6, updatedAt: iso(40 * D) },
    { id: uid(0xc7, 2), name: 'Senior management', description: 'All products, business class abroad, 5-star hotels.', isDefault: false, products: OFFERINGS.map((o) => o.code), maxCabin: 'BUSINESS', maxHotelStars: 5, priceCaps: {}, minLeadDays: null, employees: 2, updatedAt: iso(70 * D) },
  ];
  const people: [string, string, string, number, number, number][] = [
    ['Ms', 'Sabina', 'Koirala', 2, 0, 1],
    ['Mr', 'Rajan', 'Bhattarai', 0, 0, 1],
    ['Mr', 'Nabin', 'Shrestha', 0, 1, 0],
    ['Ms', 'Anita', 'Magar', 0, 1, 0],
    ['Mr', 'Dipesh', 'Rai', 1, 1, 0],
    ['Mr', 'Sagar', 'Tamang', 1, 2, 0],
    ['Ms', 'Kabita', 'Gurung', 0, 2, 0],
    ['Mr', 'Hari', 'Poudel', 2, 0, 0],
    ['Ms', 'Rita', 'Sherpa', 1, 1, 0],
  ];
  const employees: EmployeeView[] = people.map(([title, firstName, lastName, d, c, pol], i) => ({
    id: uid(0xc8, i + 1),
    employeeCode: `EHP-${String(1040 + i * 3)}`,
    title,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`,
    gender: title === 'Mr' ? 'MALE' : 'FEMALE',
    dateOfBirth: `19${78 + i}-0${1 + (i % 9)}-1${i}`,
    nationality: 'NP',
    email: `${firstName.toLowerCase()}@everesthydro.test`,
    phone: `98510${String(10000 + i * 731).slice(0, 5)}`,
    department: { id: departments[d].id, name: departments[d].name },
    costCentre: { id: costCentres[c].id, code: costCentres[c].code, name: costCentres[c].name },
    policy: { id: policies[pol].id, name: policies[pol].name, own: pol === 1 },
    document: i % 3 === 2 ? null : { type: i % 2 ? 'PASSPORT' : 'CITIZENSHIP', last4: String(3100 + i * 77).slice(-4), country: 'NP', expiry: i % 2 ? '2030-06-30' : null },
    active: i !== 8,
    lastTravelledAt: i < 6 ? iso((i + 2) * 4 * D) : null,
  }));
  const settings: CorporateSettingsView = {
    purposes: ['Site visit', 'Client meeting', 'Training', 'Conference', 'Board meeting'],
    requirePurpose: true,
    requireCostCentre: true,
    defaultPolicyId: policies[0].id,
    approvalLevels: [
      { level: 1, approvers: [approver, me] },
      { level: 2, approvers: [me] },
    ],
    paymentTermsDays: 30,
  };
  // Trips on the company's bookings.
  const list = Object.values(s.bookings).sort((a, b) => b.booking.createdAt.localeCompare(a.booking.createdAt));
  list.forEach((b, i) => {
    const e = employees[i % 7];
    const out = i % 4 === 1;
    const status = b.booking.status === 'RESERVED' ? (i % 2 ? 'PENDING' : 'REASON_NEEDED') : out ? (b.booking.status === 'CANCELLED' ? 'DECLINED' : 'APPROVED') : 'IN_POLICY';
    const violations = out || status === 'PENDING' || status === 'REASON_NEEDED' ? [{ code: 'LEAD_TIME' as const, message: 'Booked 1 day before travel; the policy asks for 3 days.' }, ...(i % 3 === 0 ? [{ code: 'PRICE_CAP' as const, message: 'Over the NPR 12,000 cap for flights.' }] : [])] : [];
    b.trip = {
      bookingId: uid(0xc9, i),
      reference: b.booking.reference,
      productType: b.booking.productType,
      bookingStatus: b.booking.status,
      totalAmount: b.booking.totalAmount,
      travelDate: b.booking.segments[0]?.departureDate ?? null,
      employees: [{ id: e.id, name: e.fullName, department: e.department?.name ?? null }],
      costCentre: e.costCentre,
      purpose: settings.purposes[i % settings.purposes.length],
      policy: e.policy ? { id: e.policy.id, name: e.policy.name } : null,
      violations,
      status,
      reason: status === 'REASON_NEEDED' ? null : violations.length ? 'Site emergency at Upper Tamakoshi; had to travel the next morning.' : null,
      awaiting: status === 'PENDING' ? { level: 1, approvers: settings.approvalLevels[0].approvers } : null,
      decisions: status === 'APPROVED' ? [{ level: 1, approved: true, by: approver.name, note: null, at: iso((i + 1) * D) }, { level: 2, approved: true, by: me.name, note: 'Fine this once.', at: iso((i + 0.5) * D) }] : status === 'DECLINED' ? [{ level: 1, approved: false, by: approver.name, note: 'Please travel by bus for this one.', at: iso((i + 1) * D) }] : [],
      bookedBy: b.bookedBy.name,
      createdAt: b.booking.createdAt,
    };
    b.booking.passengers[0].firstName = e.firstName;
    b.booking.passengers[0].lastName = e.lastName;
    b.booking.passengers[0].title = e.title;
    b.booking.contact = { name: e.fullName, email: e.email ?? 'travel@everesthydro.test', phone: e.phone ?? '9851000000' };
  });
  const months = [1, 2, 3].map((m) => {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - m);
    return d.toISOString().slice(0, 7);
  });
  const invoices: CorporateInvoiceView[] = months.map((period, i) => {
    const lines = list.slice(i * 3, i * 3 + 5).map((b) => ({ date: `${period}-${String(5 + (hashNum(b.booking.reference) % 20)).padStart(2, '0')}`, reference: b.booking.reference, productType: b.booking.productType, description: `Flight ${b.booking.segments[0]?.origin}–${b.booking.segments[0]?.destination}`, travellers: b.booking.passengers.map((x) => `${x.firstName} ${x.lastName}`).join(', '), department: b.trip?.employees[0]?.department ?? null, costCentre: b.trip?.costCentre?.name ?? null, purpose: b.trip?.purpose ?? null, amount: b.booking.totalAmount }));
    const total = lines.reduce((n, l) => n + l.amount, 0);
    const byCc = new Map<string, number>();
    lines.forEach((l) => byCc.set(l.costCentre ?? 'No cost centre', (byCc.get(l.costCentre ?? 'No cost centre') ?? 0) + l.amount));
    const issued = `${addDays(`${period}-01`, 32).slice(0, 7)}-01`;
    return { id: uid(0xca, i + 1), number: `EHP/CI/${period.replace('-', '')}`, period, issuedAt: `${issued}T03:15:00.000Z`, dueDate: addDays(issued, 30), total, lines, byCostCentre: [...byCc].map(([costCentre, amount]) => ({ costCentre, amount })) };
  });
  return { settings, departments, costCentres, policies, employees, invoices };
}
const hashNum = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

export const PRODUCT_OF: Record<string, ProductType> = { FLIGHT_DOMESTIC: 'FLIGHT', FLIGHT_INTERNATIONAL: 'FLIGHT' };
