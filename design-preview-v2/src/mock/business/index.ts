/**
 * YatraHyve Business (apps/business) on demo data: the /api/b2b adapter and /api/markets.
 *
 * Every response is typed against @yatrahyve/shared. Bookings, wallet movements, top-ups, sub-agent transfers,
 * API keys and storefront changes happen only in this tab's sessionStorage. Domestic flights and buses use the
 * production demo inventory (apps/web/src/demo/customer-mock.ts); the other products use the V2 catalogue.
 */
import * as customerDemo from '@web/demo/customer-mock';
import {
  B2B_STAGE_LABELS,
  BUILT_IN_MARKUP_LIMITS,
  COMMISSION_STATE_LABELS,
  DEFAULT_SUBAGENT_PERMISSIONS,
  OFFERINGS,
  SUBAGENT_GRANTABLE_PERMISSIONS,
  emptyAgencyMetrics,
  type AgencyAnalytics,
  type AgencyCustomerDetail,
  type AgencyCustomerListItem,
  type AgencyDashboard,
  type AgencyMarginRow,
  type AgencyMarkupProduct,
  type AgencyMetrics,
  type AgencyPricingOverview,
  type AgencyReport,
  type AgencyReportRow,
  type AgencyWalletView,
  type ApiClientView,
  type B2bBookingDetail,
  type B2bBookingListItem,
  type B2bMoney,
  type BookingStage,
  type BookingSummary,
  type BranchReport,
  type CancellationQuote,
  type CommissionReport,
  type CommissionRow,
  type ConsolidatedStatement,
  type CorporateReport,
  type EmployeeView,
  type FunnelCounts,
  type InvoiceView,
  type MarketsResponse,
  type PaymentMethodOption,
  type PriceExplanation,
  type ProductType,
  type StorefrontSales,
  type SubAgentDetail,
  type SubAgentList,
  type SubAgentListItem,
  type SubAgentPerformance,
  type TourAllotmentView,
  type RentalAllotmentView,
  type TripView,
  type WalletSummary,
} from '@yatrahyve/shared';
import { MockError, registerAdapter, type MockRequest, type Route } from '../transport';
import { demoStore, iso, D, uid } from '../store';
import * as P from '../products';
import { COMMISSION, PERSONAS, ROLE_NAMES, STAFF_ROLES, moneyOf, seedState, setStatus, stageOf, type BizBooking, type BizState, type Persona, type SubAgent } from './seed';

/* ------------------------------------------------------------- sessions */

const session = demoStore<{ persona: Persona | null }>('business:session', () => ({ persona: 'owner' }));
const stores = new Map<Persona, ReturnType<typeof demoStore<BizState>>>();
const storeOf = (p: Persona) => {
  if (!stores.has(p)) stores.set(p, demoStore<BizState>(`business:${p}`, () => seedState(p)));
  return stores.get(p)!;
};
/** Signs the demo in as a persona (from the landing page: /preview-v2/business?persona=company). */
export function choosePersona(p: Persona | null) {
  session.get().persona = p;
  session.save();
}
export function resetBusinessDemo() {
  for (const p of PERSONAS) storeOf(p.key).reset();
  session.reset();
}

let current: { st: BizState; save: () => void } | null = null;
function need(): BizState {
  const p = session.get().persona;
  if (!p) throw new MockError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const store = storeOf(p);
  current = { st: store.get(), save: store.save };
  return current.st;
}
const approvedOnly = (s: BizState) => {
  if (s.agency.status !== 'APPROVED') throw new MockError(403, 'FORBIDDEN', 'Your agency is not approved yet.');
  return s;
};

/* -------------------------------------------------------------- helpers */

const r0 = Math.round;
/** Waiting for payment, before a hold expires: RESERVED, or PASSENGER_DETAILS_SUBMITTED for products confirmed on payment. */
const onHold = (b: BookingSummary) => b.status === 'RESERVED' || b.status === 'PASSENGER_DETAILS_SUBMITTED';
const today = () => P.nepalToday();
const inRange = (at: string, from?: string | null, to?: string | null) => (!from || at.slice(0, 10) >= from) && (!to || at.slice(0, 10) <= to);
const paging = <T>(items: T[], q: URLSearchParams, size = 20) => {
  const page = Math.max(1, Number(q.get('page') ?? 1));
  const pageSize = Number(q.get('pageSize') ?? size);
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
};
const agencyRef = (s: BizState) => ({ id: s.agency.id, code: s.agency.code, name: s.agency.name });
const next = (s: BizState) => ++s.seq;
const routeOf = (b: BookingSummary) =>
  b.segments.length
    ? `${b.segments[0].origin}–${b.segments.filter((x) => x.direction === 'OUTBOUND').slice(-1)[0]?.destination ?? b.segments[0].destination}`
    : b.bus
      ? `${b.bus.originName} – ${b.bus.destinationName}`
      : b.hotel
        ? b.hotel.hotelName
        : b.tour
          ? b.tour.title
          : b.esim
            ? `${b.esim.destinationName} eSIM`
            : b.insurance
              ? `${b.insurance.planName} · ${b.insurance.zoneLabel}`
              : b.rental
                ? `${b.rental.trip.pickup.name} – ${b.rental.trip.dropoff.name}`
                : b.productType;
const travelDateOf = (b: BookingSummary) => b.segments[0]?.departureDate ?? b.bus?.departureDate ?? b.hotel?.checkIn ?? b.tour?.departureDate ?? b.insurance?.startDate ?? b.rental?.trip.pickupDate ?? null;

function pricing(s: BizState): P.AgencyPricing {
  const corporate = s.agency.accountType === 'CORPORATE';
  return {
    commissionRate: (p) => (corporate ? 0 : COMMISSION[p] ?? 0.03),
    markup: (product, price, units = 1) => {
      if (corporate) return 0;
      const rule = s.markups.find((m) => m.active && m.appliesTo === 'SELF' && m.productType === product && !m.origin) ?? null;
      if (!rule) return 0;
      return rule.calc === 'FIXED' ? rule.value * units : r0((price * rule.value) / 100);
    },
  };
}

function wallet(s: BizState): WalletSummary {
  const sub = s.subAgents.reduce((n, x) => n + x.creditLimit, 0);
  const outstanding = Math.max(0, -s.wallet.balance);
  return {
    agencyId: s.agency.id,
    agencyCode: s.agency.code,
    agencyName: s.agency.name,
    agencyStatus: s.agency.status,
    currency: 'NPR',
    balance: s.wallet.balance,
    creditLimit: s.wallet.creditLimit,
    available: s.wallet.balance + s.wallet.creditLimit - sub * 0,
    outstanding,
    subAgentCredit: sub,
    parentAgencyId: null,
    pendingTopups: s.topups.filter((t) => t.status === 'PENDING').length,
  };
}
function post(s: BizState, kind: BizState['lines'][number]['kind'], description: string, amount: number, bookingReference: string | null = null) {
  s.wallet.balance += amount;
  const journalReference = `JV-${today().replace(/-/g, '').slice(2)}-${String(next(s)).padStart(4, '0')}`;
  s.lines.push({ date: new Date().toISOString(), journalReference, kind, description, bookingReference, amount, balance: s.wallet.balance });
  return journalReference;
}

/** Moves a paid booking on: issued a few seconds after payment, commission paid into the wallet. */
function refresh(s: BizState, bb: BizBooking) {
  const b = bb.booking;
  if (b.status === 'PAYMENT_SUCCESS' && bb.issueAt && Date.now() > bb.issueAt - 2500) setStatus(b, 'TICKET_ISSUANCE_PENDING');
  if (b.status === 'TICKET_ISSUANCE_PENDING' && bb.issueAt && Date.now() > bb.issueAt) {
    setStatus(b, 'TICKETED');
    b.ticketEmailSent = true;
    if (b.bus) {
      b.pnr = `TB${b.reference.slice(-4)}`;
      b.bus.seats.forEach((x, i) => ((x.status = 'CONFIRMED'), (x.ticketNumber = `TB${b.reference.slice(-4)}${i}`)));
      b.passengers.forEach((p) => (p.tickets = b.bus!.seats.filter((x) => x.passengerId === p.id).map((x) => ({ segmentId: 'bus', ticketNumber: x.ticketNumber, status: 'ISSUED' }))));
    }
    P.issueDetails(b);
    bb.invoices.push({ id: uid(0xb12, next(s)), number: `YH/82-83/${String(5000 + s.seq).padStart(5, '0')}`, kind: 'INVOICE', issuedAt: new Date().toISOString(), total: b.totalAmount });
    if (bb.money.commission) {
      post(s, 'BOOKING_TICKETED', `Commission on ${b.reference}`, bb.money.commission, b.reference);
      bb.commissionState = 'PAID';
      bb.commissionPaidAt = new Date().toISOString();
    }
    if (bb.trip) bb.trip.bookingStatus = 'TICKETED';
  }
  if (onHold(b) && b.holdExpiresAt && Date.parse(b.holdExpiresAt) < Date.now()) {
    setStatus(b, 'EXPIRED');
    bb.commissionState = 'LAPSED';
  }
}
function detail(s: BizState, bb: BizBooking): B2bBookingDetail {
  refresh(s, bb);
  const c = bb.agencyCustomerId ? s.customers[bb.agencyCustomerId] : null;
  return { booking: bb.booking, money: bb.money, bookedBy: bb.bookedBy, agencyCustomer: c ? { id: c.customer.id, fullName: c.customer.fullName } : null, invoices: bb.invoices, trip: bb.trip };
}
function listItem(s: BizState, bb: BizBooking): B2bBookingListItem {
  refresh(s, bb);
  const b = bb.booking;
  const lead = b.passengers[0];
  return { reference: b.reference, productType: b.productType, status: b.status, statusLabel: b.statusLabel, stage: stageOf(b), pnr: b.pnr, route: routeOf(b), travelDate: travelDateOf(b), leadPassenger: lead ? `${lead.firstName} ${lead.lastName}` : null, passengers: b.passengers.length, customer: b.contact, agencyCustomerId: bb.agencyCustomerId, money: bb.money, bookedBy: bb.bookedBy, holdExpiresAt: b.holdExpiresAt, createdAt: b.createdAt };
}
function booking(s: BizState, ref: string) {
  const bb = s.bookings[ref.toUpperCase()];
  if (!bb) throw new MockError(404, 'NOT_FOUND', 'Booking not found');
  return bb;
}
const save = () => current?.save();

/* ------------------------------------------------------------- metrics */

const issuedStatuses = ['TICKETED', 'CANCELLATION_REQUESTED', 'REFUND_PENDING', 'REFUNDED'];
function metricsOf(list: BizBooking[]): AgencyMetrics {
  const m = emptyAgencyMetrics();
  for (const bb of list) {
    const b = bb.booking;
    m.bookings += 1;
    if (issuedStatuses.includes(b.status)) {
      m.ticketed += 1;
      m.passengers += b.passengers.length;
      m.sales += bb.money.total;
      m.commission += bb.commissionState === 'PAID' ? bb.money.commission : 0;
      m.markup += bb.money.agencyMarkup;
    }
    if (['CANCELLED', 'REFUNDED', 'REFUND_PENDING', 'CANCELLATION_REQUESTED'].includes(b.status)) m.cancellations += 1;
    if (b.refund) {
      m.refunds += 1;
      m.refundAmount += b.refund.amount;
    }
  }
  return m;
}
function periodOf(q: URLSearchParams) {
  const to = q.get('to') || today();
  const from = q.get('from') || P.addDays(to, -29);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / D) + 1;
  const granularity = (q.get('granularity') as 'day' | 'week' | 'month') || (days > 92 ? 'month' : days > 31 ? 'week' : 'day');
  return { from, to, days, granularity };
}
const inPeriod = (s: BizState, from: string, to: string) => Object.values(s.bookings).filter((bb) => inRange(bb.booking.createdAt, from, to));
const PRODUCT_LABEL: Record<string, string> = { FLIGHT: 'Flights', BUS: 'Buses', ESIM: 'eSIM', HOTEL: 'Hotels', TOUR: 'Tours', INSURANCE: 'Insurance', RENTAL: 'Rentals' };
function rowsBy(list: BizBooking[], key: (bb: BizBooking) => [string, string]): AgencyReportRow[] {
  const groups = new Map<string, { label: string; items: BizBooking[] }>();
  for (const bb of list) {
    const [k, label] = key(bb);
    if (!groups.has(k)) groups.set(k, { label, items: [] });
    groups.get(k)!.items.push(bb);
  }
  return [...groups].map(([k, g]) => ({ key: k, label: g.label, ...metricsOf(g.items) })).sort((a, b) => b.sales - a.sales);
}
function series(list: BizBooking[], from: string, to: string, granularity: 'day' | 'week' | 'month') {
  const out: (AgencyMetrics & { bucket: string; label: string })[] = [];
  const keyOf = (d: string) => (granularity === 'month' ? d.slice(0, 7) : granularity === 'week' ? P.addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7)) : d);
  for (let d = from; d <= to; d = P.addDays(d, 1)) {
    const k = keyOf(d);
    if (out.some((x) => x.bucket === k)) continue;
    const items = list.filter((bb) => keyOf(bb.booking.createdAt.slice(0, 10)) === k);
    out.push({ bucket: k, label: new Date(`${k.length === 7 ? `${k}-01` : k}T00:00:00Z`).toLocaleDateString('en-GB', granularity === 'month' ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }), ...metricsOf(items) });
  }
  return out;
}
const perf = (m: AgencyMetrics, share = 0): SubAgentPerformance => ({ bookings: m.bookings, ticketed: m.ticketed, cancelled: m.cancellations, sales: m.sales, commission: m.commission, parentShare: r0(m.commission * share) });
const subPerf = (x: SubAgent): SubAgentPerformance => ({ ...x.perf, parentShare: r0((x.perf.commission * (100 - x.commissionSharePercent)) / 100) });
function subWallet(s: BizState, x: SubAgent): WalletSummary {
  return { agencyId: x.id, agencyCode: x.code, agencyName: x.name, agencyStatus: x.status, currency: 'NPR', balance: x.balance, creditLimit: x.creditLimit, available: x.balance + x.creditLimit, outstanding: Math.max(0, -x.balance), subAgentCredit: 0, parentAgencyId: s.agency.id, pendingTopups: 0 };
}
function subItem(s: BizState, x: SubAgent): SubAgentListItem {
  return { id: x.id, code: x.code, name: x.name, legalName: x.legalName, status: x.status, suspendedByParent: x.suspendedByParent, city: x.city, email: x.email, users: x.users.length, wallet: subWallet(s, x), commissionSharePercent: x.commissionSharePercent, performance: subPerf(x), createdAt: x.createdAt };
}
const roleName: Record<string, string> = { AGENCY_ADMIN: 'Agency administrator', AGENCY_BOOKER: 'Booking agent', AGENCY_ACCOUNTANT: 'Accountant' };
function subDetail(s: BizState, id: string): SubAgentDetail {
  const x = s.subAgents.find((a) => a.id === id);
  if (!x) throw new MockError(404, 'NOT_FOUND', 'Sub-agent not found');
  const months = [0, 1, 2, 3, 4, 5].map((i) => {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - i);
    const f = [0.22, 0.2, 0.18, 0.16, 0.14, 0.1][i];
    return { month: d.toISOString().slice(0, 7), performance: { bookings: r0(x.perf.bookings * f), ticketed: r0(x.perf.ticketed * f), cancelled: r0(x.perf.cancelled * f), sales: r0(x.perf.sales * f), commission: r0(x.perf.commission * f), parentShare: r0(((x.perf.commission * f) * (100 - x.commissionSharePercent)) / 100) } };
  });
  return {
    subAgent: { ...subItem(s, x), panVatNumber: x.pan, phone: x.phone, address: `${x.city}, Nepal`, contactName: x.contactName, contactPhone: '9846000000' },
    settings: { allowedPermissions: x.allowedPermissions as SubAgentDetail['settings']['allowedPermissions'], commissionSharePercent: x.commissionSharePercent, templateId: x.templateId },
    grantable: [...SUBAGENT_GRANTABLE_PERMISSIONS],
    users: x.users.map((u) => ({ id: u.id, fullName: u.fullName, email: u.email, phone: u.phone, roles: [{ code: u.role, name: roleName[u.role] ?? u.role }], isActive: u.isActive, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt })),
    creditHistory: x.creditHistory,
    statusHistory: x.statusHistory,
    months,
    parentAvailable: wallet(s).available,
    parentCreditLimit: s.wallet.creditLimit,
  };
}

/* ----------------------------------------------------- booking creation */

const CUSTOMER_KEY = 'yatrahyve.demo.customer.v2';
/** Domestic flights and buses come from the production demo inventory; take the booking out of its customer list. */
async function viaCustomerDemo<T>(method: string, url: string, body?: unknown): Promise<T> {
  try {
    return await customerDemo.handleDemoRequest<T>(method, url, body);
  } catch (e: any) {
    if (e && typeof e.status === 'number') throw new MockError(e.status, e.code ?? 'ERROR', e.message, e.details);
    throw e;
  }
}
function takeFromCustomerDemo(ref: string) {
  try {
    const st = JSON.parse(sessionStorage.getItem(CUSTOMER_KEY) ?? '{}');
    if (st.bookings) delete st.bookings[ref];
    if (st.recent) st.recent = st.recent.filter((r: string) => r !== ref);
    sessionStorage.setItem(CUSTOMER_KEY, JSON.stringify(st));
  } catch {
    /* nothing to tidy */
  }
}
const flightOffer = (id: string | null | undefined) => {
  if (!id) return null;
  const st = JSON.parse(sessionStorage.getItem(CUSTOMER_KEY) ?? '{}');
  return (st.offers?.[id] ?? null) as { totalAmount: number; adults?: number; breakdown: { count: number }[]; origin: string; destination: string } | null;
};

function attachCustomer(s: BizState, body: any, b: BookingSummary): string | null {
  if (body.customerId && s.customers[body.customerId]) {
    const c = s.customers[body.customerId];
    if (body.saveTravellers) addTravellers(c, b);
    return c.customer.id;
  }
  if (body.saveCustomer) {
    const id = uid(0xc0, 100 + next(s));
    s.customers[id] = { customer: { id, fullName: b.contact.name, email: b.contact.email, phone: b.contact.phone, travellers: 0, bookings: 0, lastBookedAt: null, createdAt: new Date().toISOString(), address: null, notes: null, createdBy: { id: s.user.id, name: s.user.fullName }, updatedAt: new Date().toISOString() }, travellers: [] };
    if (body.saveTravellers) addTravellers(s.customers[id], b);
    return id;
  }
  return null;
}
function addTravellers(c: AgencyCustomerDetail, b: BookingSummary) {
  for (const p of b.passengers) {
    if (c.travellers.some((t) => t.firstName === p.firstName && t.lastName === p.lastName)) continue;
    c.travellers.push({ id: uid(0xc1, 9000 + c.travellers.length + Math.floor(Math.random() * 999)), title: p.title, firstName: p.firstName, lastName: p.lastName, gender: p.gender === 'FEMALE' ? 'FEMALE' : 'MALE', dateOfBirth: null, nationality: p.nationality, document: null, lastUsedAt: new Date().toISOString() });
  }
  c.customer.travellers = c.travellers.length;
}

function tripFor(s: BizState, b: BookingSummary, input: any): TripView | null {
  if (s.agency.accountType !== 'CORPORATE' || !s.corporate) return null;
  const c = s.corporate;
  const employees = (input?.employeeIds ?? []).map((id: string) => c.employees.find((e) => e.id === id)).filter(Boolean) as EmployeeView[];
  if (!employees.length) throw new MockError(400, 'VALIDATION_ERROR', 'Choose the employees who are travelling.');
  const policy = c.policies.find((p) => p.id === employees[0].policy?.id) ?? c.policies.find((p) => p.isDefault) ?? null;
  const violations: TripView['violations'] = [];
  const travel = travelDateOf(b);
  if (policy?.minLeadDays && travel && Math.round((Date.parse(travel) - Date.parse(today())) / D) < policy.minLeadDays) violations.push({ code: 'LEAD_TIME', message: `Booked less than ${policy.minLeadDays} days before travel.` });
  const cap = policy?.priceCaps?.[b.productType as keyof typeof policy.priceCaps];
  if (cap && b.totalAmount / Math.max(1, b.passengers.length) > cap) violations.push({ code: 'PRICE_CAP', message: `Over the NPR ${cap.toLocaleString('en')} cap for ${PRODUCT_LABEL[b.productType]?.toLowerCase() ?? 'this product'}.` });
  const reason = input?.reason?.trim() || null;
  const status: TripView['status'] = violations.length ? (reason ? 'PENDING' : 'REASON_NEEDED') : 'IN_POLICY';
  const cc = c.costCentres.find((x) => x.id === input?.costCentreId) ?? null;
  return {
    bookingId: uid(0xc9, 500 + next(s)),
    reference: b.reference,
    productType: b.productType,
    bookingStatus: b.status,
    totalAmount: b.totalAmount,
    travelDate: travel,
    employees: employees.map((e) => ({ id: e.id, name: e.fullName, department: e.department?.name ?? null })),
    costCentre: cc ? { id: cc.id, code: cc.code, name: cc.name } : null,
    purpose: input?.purpose ?? null,
    policy: policy ? { id: policy.id, name: policy.name } : null,
    violations,
    status,
    reason,
    awaiting: status === 'PENDING' ? { level: 1, approvers: c.settings.approvalLevels[0]?.approvers ?? [] } : null,
    decisions: [],
    bookedBy: s.user.fullName,
    createdAt: b.createdAt,
  };
}

function addBooking(s: BizState, b: BookingSummary, body: any, product: string, units: number) {
  b.channel = 'B2B';
  b.agency = { code: s.agency.code, name: s.agency.name };
  setStatus(b, b.status);
  const markup = pricing(s).markup(product, b.totalAmount, units);
  const money: B2bMoney = s.agency.accountType === 'CORPORATE' ? { ...moneyOf(b.totalAmount, b.productType, 0), commission: 0, net: b.totalAmount } : moneyOf(b.totalAmount, b.productType, markup);
  if (markup) b.fareBreakdown = b.fareBreakdown.map((f) => ({ ...f, agencyMarkup: r0(markup / Math.max(1, units)) }));
  const bb: BizBooking = { booking: b, money, bookedBy: { id: s.user.id, name: s.user.fullName }, agencyCustomerId: attachCustomer(s, body, b), invoices: [], trip: null, commissionState: 'PENDING', commissionPaidAt: null };
  bb.trip = tripFor(s, b, body.trip);
  s.bookings[b.reference] = bb;
  save();
  return bb;
}
const created = (bb: BizBooking) => ({ booking: { reference: bb.booking.reference }, reservationError: null });

/* --------------------------------------------------------------- routes */

type Q = MockRequest;
const R = (method: string, re: RegExp, h: (s: BizState, req: Q, m: RegExpMatchArray) => unknown): Route => [
  method,
  re,
  async (req, m) => {
    const s = need();
    const out = await h(s, req, m);
    save();
    return out;
  },
];
const PUBLIC = (method: string, re: RegExp, h: (req: Q, m: RegExpMatchArray) => unknown): Route => [method, re, (req, m) => h(req, m)];

const routes: Route[] = [
  /* auth */
  R('GET', /^\/auth\/me$/, (s) => ({ user: { ...s.user, language: s.language } })),
  PUBLIC('POST', /^\/auth\/login$/, (req) => {
    const email = String(req.body.email ?? '').trim().toLowerCase();
    if (!email || !req.body.password) throw new MockError(400, 'VALIDATION_ERROR', 'Enter your email and password.');
    const p = PERSONAS.find((x) => x.email === email) ?? PERSONAS.find((x) => email.includes(x.key === 'company' ? 'hydro' : x.key === 'applicant' ? 'mustang' : '@')) ?? PERSONAS[0];
    choosePersona(p.key);
    return { user: need().user };
  }),
  PUBLIC('POST', /^\/auth\/logout$/, () => (choosePersona(null), {})),
  PUBLIC('POST', /^\/auth\/password\/forgot$/, () => ({ ok: true, expiresInMinutes: 15 })),
  PUBLIC('POST', /^\/auth\/password\/reset$/, (req) => {
    if (String(req.body.code) !== customerDemo.DEMO_OTP) throw new MockError(400, 'VALIDATION_ERROR', `That code is incorrect or has expired. Demo code: ${customerDemo.DEMO_OTP}`);
    return { ok: true };
  }),
  PUBLIC('POST', /^\/register$/, () => {
    storeOf('applicant').reset();
    choosePersona('applicant');
    return { user: need().user };
  }),
  R('PUT', /^\/auth\/me\/language$/, (s, req) => ((s.language = req.body.language ?? 'en'), { ok: true })),

  /* application / agency profile */
  R('GET', /^\/application$/, (s) => ({ application: s.application })),
  R('PATCH', /^\/application$/, (s, req) => {
    Object.assign(s.application.agency, req.body);
    return { application: s.application };
  }),
  R('POST', /^\/application\/documents$/, (s, req) => {
    const kind = req.query.get('kind') as any;
    const name = decodeURIComponent(req.headers.get('X-File-Name') ?? 'document.pdf');
    const size = req.raw instanceof Blob ? req.raw.size : 120_000;
    s.application.documents.push({ id: uid(0xd0, 100 + next(s)), kind, fileName: name, contentType: req.raw instanceof Blob ? req.raw.type : 'application/pdf', size, status: 'PENDING', reason: null, createdAt: new Date().toISOString(), reviewedAt: null });
    s.application.missing = s.application.missing.filter((k) => k !== kind);
    return { application: s.application };
  }),
  R('DELETE', /^\/application\/documents\/([\w-]+)$/, (s, _r, m) => {
    s.application.documents = s.application.documents.filter((d) => d.id !== m[1]);
    return { application: s.application };
  }),
  R('POST', /^\/application\/submit$/, (s) => {
    if (s.application.missing.length) throw new MockError(422, 'VALIDATION_ERROR', 'Upload the required documents first.');
    s.application.agency.status = 'UNDER_REVIEW';
    s.application.agency.submittedAt = new Date().toISOString();
    s.application.editable = false;
    s.application.history.push({ fromStatus: 'PENDING', toStatus: 'UNDER_REVIEW', reason: null, by: s.user.fullName, createdAt: new Date().toISOString() });
    s.user.agency.status = 'UNDER_REVIEW';
    return { application: s.application };
  }),

  /* catalogue and searches */
  R('GET', /^\/catalog$/, (s) => ({ products: OFFERINGS.map((o) => ({ code: o.code, productType: o.productType, label: o.label, available: true, reasonCode: null, reason: null })).filter((o) => s.agency.accountType !== 'CORPORATE' || s.corporate!.policies.some((p) => p.products.includes(o.code))) })),
  R('GET', /^\/airports$/, () => viaCustomerDemo('GET', '/airports')),
  R('POST', /^\/flights\/search$/, async (s, req) => {
    // As the B2B search does: each fare carries the agency's commission, its own markup and the customer price.
    const r = await viaCustomerDemo<{ outbound: any[]; inbound: any[] }>('POST', '/flights/search', req.body);
    const pr = pricing(s);
    for (const o of [...r.outbound, ...r.inbound]) {
      const pax = o.breakdown.reduce((n: number, b: { count: number }) => n + b.count, 0);
      o.agencyCommission = r0(o.totalAmount * pr.commissionRate('FLIGHT'));
      o.agencyMarkup = pr.markup('FLIGHT', o.totalAmount, pax);
      o.customerPrice = o.totalAmount + o.agencyMarkup;
    }
    return r;
  }),
  R('POST', /^\/flights\/quote$/, (s, req) => {
    const offers = [flightOffer(req.body.outboundOfferId), flightOffer(req.body.inboundOfferId)].filter(Boolean) as NonNullable<ReturnType<typeof flightOffer>>[];
    if (!offers.length) throw new MockError(409, 'OFFER_EXPIRED', 'This fare has expired. Please search again for current prices.');
    const total = offers.reduce((n, o) => n + o.totalAmount, 0);
    const pax = offers[0].breakdown.reduce((n, x) => n + x.count, 0);
    return { quote: s.agency.accountType === 'CORPORATE' ? { ...moneyOf(total, 'FLIGHT', 0), commission: 0, net: total } : moneyOf(total, 'FLIGHT', pricing(s).markup('FLIGHT', total, pax)) };
  }),
  R('POST', /^\/flights\/bookings$/, async (s, req) => {
    const r = await viaCustomerDemo<{ booking: BookingSummary }>('POST', '/bookings', req.body);
    takeFromCustomerDemo(r.booking.reference);
    return created(addBooking(s, r.booking, req.body, 'FLIGHT', r.booking.passengers.length));
  }),
  R('GET', /^\/bus\/cities$/, () => viaCustomerDemo('GET', '/bus/cities')),
  R('GET', /^\/bus\/search$/, async (s, req) => {
    const r = await viaCustomerDemo<{ trips: any[] }>('GET', `/bus/search?${req.query}`);
    const pr = pricing(s);
    for (const t of r.trips) {
      t.agencyCommissionFrom = r0(t.fareFrom * pr.commissionRate('BUS'));
      t.agencyMarkupFrom = pr.markup('BUS', t.fareFrom, 1);
    }
    return r;
  }),
  R('GET', /^\/bus\/trips\/([\w-]+)\/seats$/, async (s, _r, m) => {
    const r = await viaCustomerDemo<{ seats: any[] }>('GET', `/bus/trips/${m[1]}/seats`);
    for (const x of r.seats) x.agencyMarkup = pricing(s).markup('BUS', x.fare, 1);
    return r;
  }),
  R('POST', /^\/bus\/quote$/, async (s, req) => {
    const layout = await viaCustomerDemo<{ seats: { number: string; fare: number }[] }>('GET', `/bus/trips/${req.body.tripId}/seats`);
    const total = (req.body.seatNumbers ?? []).reduce((n: number, x: string) => n + (layout.seats.find((y) => y.number === x)?.fare ?? 0), 0);
    return { quote: moneyOf(total, 'BUS', pricing(s).markup('BUS', total, (req.body.seatNumbers ?? []).length)) };
  }),
  R('POST', /^\/bus\/bookings$/, async (s, req) => {
    const r = await viaCustomerDemo<{ booking: BookingSummary }>('POST', '/bus/bookings', req.body);
    takeFromCustomerDemo(r.booking.reference);
    return created(addBooking(s, r.booking, req.body, 'BUS', r.booking.passengers.length));
  }),
  R('GET', /^\/intl-flights\/places$/, () => P.intlPlaces()),
  R('POST', /^\/intl-flights\/search$/, (s, req) => P.intlSearch(products, req.body, pricing(s))),
  R('POST', /^\/intl-flights\/offers\/([^/]+)\/price$/, (_s, _r, m) => P.intlPrice(products, decodeURIComponent(m[1]))),
  R('POST', /^\/intl-flights\/bookings$/, (s, req) => {
    const b = P.bookIntl(products, req.body);
    return created(addBooking(s, b, req.body, 'FLIGHT', b.passengers.length));
  }),
  R('GET', /^\/esim\/destinations$/, () => P.esimDestinations()),
  R('GET', /^\/esim\/packages$/, (s, req) => P.esimSearch(req.query.get('destination') ?? '', pricing(s))),
  R('POST', /^\/esim\/quote$/, (s, req) => {
    const p = P.esimPackage(req.body.packageId);
    const total = p.price * Math.max(1, Number(req.body.quantity) || 1);
    return { quote: moneyOf(total, 'ESIM', pricing(s).markup('ESIM', total, req.body.quantity)) };
  }),
  R('POST', /^\/esim\/bookings$/, (s, req) => created(addBooking(s, P.bookEsim(req.body), req.body, 'ESIM', Number(req.body.quantity) || 1))),
  R('GET', /^\/hotels\/destinations$/, () => P.hotelDestinations()),
  R('POST', /^\/hotels\/search$/, (s, req) => P.hotelSearch(req.body, pricing(s))),
  R('POST', /^\/hotels\/rates\/([^/]+)\/check$/, (_s, _r, m) => P.hotelCheck(products, decodeURIComponent(m[1]))),
  R('POST', /^\/hotels\/([^/]+)\/rates$/, (s, req, m) => P.hotelRates(products, decodeURIComponent(m[1]), req.body, pricing(s))),
  R('POST', /^\/hotels\/bookings$/, (s, req) => {
    const b = P.bookHotel(products, req.body);
    return created(addBooking(s, b, req.body, 'HOTEL', b.hotel?.rooms.length ?? 1));
  }),
  R('GET', /^\/tours$/, (s, req) => P.toursList(Object.fromEntries(req.query), pricing(s))),
  R('POST', /^\/tours\/quote$/, (s, req) => ({ quote: P.tourQuote(req.body, pricing(s)) })),
  R('POST', /^\/tours\/bookings$/, (s, req) => {
    const b = P.bookTour(req.body);
    return created(addBooking(s, b, req.body, 'TOUR', b.passengers.length));
  }),
  R('GET', /^\/tours\/([^/]+)$/, (s, _r, m) => P.tourBySlug(decodeURIComponent(m[1]), pricing(s))),
  R('GET', /^\/insurance\/countries$/, () => P.insuranceCountries()),
  R('POST', /^\/insurance\/quote$/, (s, req) => P.insuranceQuote(products, req.body, pricing(s))),
  R('POST', /^\/insurance\/offers\/([^/]+)\/price$/, (s, req, m) => P.insurancePrice(products, decodeURIComponent(m[1]), req.body.options ?? [], pricing(s))),
  R('GET', /^\/insurance\/trip\/([^/]+)$/, (s, _r, m) => {
    const bb = s.bookings[decodeURIComponent(m[1]).toUpperCase()];
    if (!bb || bb.booking.productType !== 'FLIGHT') return { trip: null };
    const b = bb.booking;
    const start = travelDateOf(b) ?? today();
    return { trip: { reference: b.reference, productType: 'FLIGHT', label: `Flight ${routeOf(b)}`, countries: b.intlFlight ? [] : ['NP'], startDate: start, endDate: P.addDays(start, 6), travellers: b.passengers.map((p) => ({ title: p.title, firstName: p.firstName, lastName: p.lastName, dateOfBirth: null, age: null })), existingPolicies: [] } };
  }),
  R('POST', /^\/insurance\/bookings$/, (s, req) => {
    const b = P.bookInsurance(products, req.body);
    return created(addBooking(s, b, req.body, 'INSURANCE', b.passengers.length));
  }),
  R('POST', /^\/rentals\/search$/, (s, req) => P.rentalSearch(products, req.body, pricing(s))),
  R('POST', /^\/rentals\/offers\/([^/]+)\/check$/, (_s, _r, m) => P.rentalCheck(products, decodeURIComponent(m[1]))),
  R('POST', /^\/rentals\/bookings$/, (s, req) => created(addBooking(s, P.bookRental(products, req.body), req.body, 'RENTAL', 1))),

  /* bookings */
  R('GET', /^\/bookings$/, (s, req) => {
    const q = req.query;
    const text = (q.get('q') ?? '').trim().toUpperCase();
    let all = Object.values(s.bookings).map((bb) => listItem(s, bb));
    all = all.filter((b) => (!q.get('customer') || b.agencyCustomerId === q.get('customer')) && (!q.get('product') || b.productType === q.get('product')) && (!q.get('bookedBy') || b.bookedBy.id === q.get('bookedBy')) && inRange(b.createdAt, q.get('from'), q.get('to')) && (!text || `${b.reference} ${b.pnr ?? ''} ${b.leadPassenger ?? ''} ${b.customer.name} ${b.route}`.toUpperCase().includes(text)));
    const stages = Object.fromEntries((Object.keys(B2B_STAGE_LABELS) as BookingStage[]).map((k) => [k, all.filter((b) => b.stage === k).length])) as Record<BookingStage, number>;
    const stage = q.get('stage');
    const list = all.filter((b) => !stage || b.stage === stage).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const bookers = s.staff.filter((m) => m.roles.some((r) => r.code !== 'AGENCY_ACCOUNTANT')).map((m) => ({ id: m.id, name: m.fullName }));
    return { ...paging(list, q), stages, bookers };
  }),
  R('GET', /^\/bookings\/(\w+)$/, (s, _r, m) => detail(s, booking(s, m[1]))),
  R('GET', /^\/bookings\/(\w+)\/payment-methods$/, (s, _r, m): { methods: PaymentMethodOption[] } => {
    const bb = booking(s, m[1]);
    const w = wallet(s);
    const enough = w.available >= bb.money.total;
    return {
      methods: [
        { code: 'wallet', name: s.agency.accountType === 'CORPORATE' ? 'Company account (billed monthly)' : 'Agency wallet', kind: 'wallet', environment: 'demo', available: enough, reason: enough ? null : 'Not enough in the wallet. Top up first.' },
        { code: 'esewa', name: 'eSewa', kind: 'gateway', environment: 'demo', available: true, reason: null },
        { code: 'khalti', name: 'Khalti', kind: 'gateway', environment: 'demo', available: true, reason: null },
      ],
    };
  }),
  R('POST', /^\/bookings\/(\w+)\/pay$/, (s, req, m) => {
    const bb = booking(s, m[1]);
    refresh(s, bb);
    const b = bb.booking;
    if (!['RESERVED', 'PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_FAILED'].includes(b.status)) throw new MockError(409, 'INVALID_STATE_TRANSITION', 'This booking cannot be paid now.');
    if (bb.trip && !['IN_POLICY', 'APPROVED'].includes(bb.trip.status)) throw new MockError(409, 'TRIP_NOT_APPROVED', bb.trip.status === 'REASON_NEEDED' ? 'This trip is out of policy. Give a reason so it can go for approval.' : 'This trip is waiting for approval.');
    const method = req.body.method ?? 'wallet';
    if (method === 'wallet' && wallet(s).available < bb.money.total) throw new MockError(409, 'INSUFFICIENT_FUNDS', 'Not enough in the wallet. Top up first.');
    const journal = method === 'wallet' ? post(s, 'WALLET_BOOKING_DEBIT', `Booking ${b.reference} (${routeOf(b)})`, -bb.money.total, b.reference) : null;
    b.payments.unshift({ id: `${b.reference}-PAY${b.payments.length + 1}`, gateway: method, status: 'SUCCESS', amount: bb.money.total, reference: journal ?? `DEMO-${b.reference}`, createdAt: new Date().toISOString(), verifiedAt: new Date().toISOString() });
    setStatus(b, 'PAYMENT_SUCCESS');
    b.holdExpiresAt = null;
    bb.issueAt = Date.now() + 6000;
    const initiation = method === 'wallet' ? null : { kind: 'redirect' as const, url: `/preview-v2/business/bookings/${b.reference}?payment=success` };
    return { detail: detail(s, bb), initiation };
  }),
  R('POST', /^\/bookings\/(\w+)\/payments\/verify$/, (s, _r, m) => detail(s, booking(s, m[1]))),
  R('GET', /^\/bookings\/(\w+)\/cancellation$/, (s, _r, m): { quote: CancellationQuote } => {
    const bb = booking(s, m[1]);
    const b = bb.booking;
    if (['RESERVED', 'PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_FAILED'].includes(b.status)) return { quote: { mode: 'FREE', reason: null, chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 } };
    if (b.status !== 'TICKETED') return { quote: { mode: 'NONE', reason: 'This booking can’t be cancelled online now.', chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 } };
    if (b.productType === 'FLIGHT' && !b.intlFlight) return { quote: { mode: 'REQUEST', reason: null, chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 } };
    const charge = r0(bb.money.total * 0.1);
    return { quote: { mode: 'INSTANT', reason: null, chargePercent: 10, operatorCharge: charge, serviceFee: 0, refundAmount: bb.money.total - charge } };
  }),
  R('POST', /^\/bookings\/(\w+)\/cancel$/, (s, req, m) => {
    const bb = booking(s, m[1]);
    const b = bb.booking;
    const now = new Date().toISOString();
    if (['RESERVED', 'PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_FAILED'].includes(b.status)) {
      setStatus(b, 'CANCELLED');
      b.holdExpiresAt = null;
      bb.commissionState = 'LAPSED';
    } else if (b.status === 'TICKETED' && b.productType === 'FLIGHT' && !b.intlFlight) {
      setStatus(b, 'CANCELLATION_REQUESTED');
      b.cancellation = { status: 'REQUESTED', reason: req.body.reason || null, createdAt: now };
    } else if (b.status === 'TICKETED') {
      const refund = bb.money.total - r0(bb.money.total * 0.1);
      setStatus(b, 'REFUNDED');
      b.cancellation = { status: 'APPROVED', reason: req.body.reason || null, createdAt: now, resolvedAt: now };
      b.refund = { status: 'PROCESSED', amount: refund, createdAt: now, processedAt: now, method: 'Agency wallet' };
      post(s, 'WALLET_REFUND_CREDIT', `Refund for ${b.reference}`, refund, b.reference);
      if (bb.commissionState === 'PAID' && bb.money.commission) {
        post(s, 'COMMISSION_REVERSED', `Commission taken back on ${b.reference}`, -bb.money.commission, b.reference);
        bb.commissionState = 'REVERSED';
        bb.money = { ...bb.money, commissionReversed: true };
      }
      bb.invoices.push({ id: uid(0xb13, next(s)), number: `YH/82-83/CN${String(300 + s.seq).padStart(4, '0')}`, kind: 'CREDIT_NOTE', issuedAt: now, total: -refund });
    } else throw new MockError(409, 'INVALID_STATE_TRANSITION', 'This booking can’t be cancelled now.');
    if (bb.trip) bb.trip.bookingStatus = b.status;
    return detail(s, bb);
  }),

  /* customers */
  R('GET', /^\/customers$/, (s, req) => {
    const q = (req.query.get('q') ?? '').toLowerCase();
    const sort = req.query.get('sort') ?? 'recent';
    const items: AgencyCustomerListItem[] = Object.values(s.customers)
      .map((c) => ({ id: c.customer.id, fullName: c.customer.fullName, email: c.customer.email, phone: c.customer.phone, travellers: c.travellers.length, bookings: c.customer.bookings, lastBookedAt: c.customer.lastBookedAt, createdAt: c.customer.createdAt }))
      .filter((c) => !q || `${c.fullName} ${c.email ?? ''} ${c.phone ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => (sort === 'name' ? a.fullName.localeCompare(b.fullName) : (b.lastBookedAt ?? b.createdAt).localeCompare(a.lastBookedAt ?? a.createdAt)));
    return paging(items, req.query);
  }),
  R('POST', /^\/customers$/, (s, req) => {
    const id = uid(0xc0, 200 + next(s));
    const now = new Date().toISOString();
    s.customers[id] = { customer: { id, fullName: req.body.fullName, email: req.body.email ?? null, phone: req.body.phone ?? null, travellers: 0, bookings: 0, lastBookedAt: null, createdAt: now, address: req.body.address ?? null, notes: req.body.notes ?? null, createdBy: { id: s.user.id, name: s.user.fullName }, updatedAt: now }, travellers: [] };
    return s.customers[id];
  }),
  R('GET', /^\/customers\/([\w-]+)$/, (s, _r, m) => customer(s, m[1])),
  R('PATCH', /^\/customers\/([\w-]+)$/, (s, req, m) => {
    const c = customer(s, m[1]);
    Object.assign(c.customer, req.body, { updatedAt: new Date().toISOString() });
    return c;
  }),
  R('DELETE', /^\/customers\/([\w-]+)$/, (s, _r, m) => (customer(s, m[1]), delete s.customers[m[1]], { ok: true })),
  R('POST', /^\/customers\/([\w-]+)\/travellers$/, (s, req, m) => {
    const c = customer(s, m[1]);
    c.travellers.push(traveller(uid(0xc1, 5000 + next(s)), req.body, null));
    c.customer.travellers = c.travellers.length;
    return c;
  }),
  R('PATCH', /^\/customers\/([\w-]+)\/travellers\/([\w-]+)$/, (s, req, m) => {
    const c = customer(s, m[1]);
    const i = c.travellers.findIndex((t) => t.id === m[2]);
    if (i < 0) throw new MockError(404, 'NOT_FOUND', 'Traveller not found');
    c.travellers[i] = traveller(m[2], req.body, c.travellers[i]);
    return c;
  }),
  R('DELETE', /^\/customers\/([\w-]+)\/travellers\/([\w-]+)$/, (s, _r, m) => {
    const c = customer(s, m[1]);
    c.travellers = c.travellers.filter((t) => t.id !== m[2]);
    c.customer.travellers = c.travellers.length;
    return c;
  }),
  R('POST', /^\/customers\/([\w-]+)\/travellers\/([\w-]+)\/document$/, (s, _r, m) => {
    const t = customer(s, m[1]).travellers.find((x) => x.id === m[2]);
    return { document: { number: t?.document ? `DEMO-${'X'.repeat(4)}${t.document.last4}` : '' } };
  }),

  /* pricing and commissions */
  R('GET', /^\/pricing$/, (s): AgencyPricingOverview & { outsideLimits: string[] } => ({
    commissions: Object.entries(COMMISSION).map(([productType, v], i) => ({ productType, origin: null, destination: null, paxType: null, calc: 'PERCENT', value: v * 100, minAmount: null, maxAmount: i === 0 ? 500 : null, scope: i === 1 ? 'AGENCY' : 'ALL_AGENCIES', validTo: i === 3 ? P.addDays(today(), 60) : null })),
    markups: s.markups,
    limits: (Object.keys(BUILT_IN_MARKUP_LIMITS) as AgencyMarkupProduct[]).map((p) => ({ productType: p, ...BUILT_IN_MARKUP_LIMITS[p], source: p === 'FLIGHT' ? 'AGENCY' : 'DEFAULT' })),
    branchMarkups: [],
    outsideLimits: [],
  })),
  R('POST', /^\/pricing\/markups$/, (s, req) => {
    s.markups.push({ id: uid(0xf0, 100 + next(s)), productType: req.body.productType, origin: req.body.origin ?? null, destination: req.body.destination ?? null, calc: req.body.calc, value: Number(req.body.value), active: req.body.active ?? true, appliesTo: req.body.appliesTo ?? 'SELF', updatedByName: s.user.fullName, updatedAt: new Date().toISOString() });
    return { ok: true };
  }),
  R('PATCH', /^\/pricing\/markups\/([\w-]+)$/, (s, req, m) => {
    const x = s.markups.find((y) => y.id === m[1]);
    if (!x) throw new MockError(404, 'NOT_FOUND', 'Markup not found');
    Object.assign(x, req.body, { updatedByName: s.user.fullName, updatedAt: new Date().toISOString() });
    return { ok: true };
  }),
  R('DELETE', /^\/pricing\/markups\/([\w-]+)$/, (s, _r, m) => ((s.markups = s.markups.filter((y) => y.id !== m[1])), { ok: true })),
  R('POST', /^\/pricing\/check$/, async (s, req): Promise<{ results: PriceExplanation[]; warnings: string[] }> => {
    const body = req.body;
    const search = await viaCustomerDemo<{ outbound: { flightNumber: string; departureTime: string | null; totalAmount: number; airlineName: string }[] }>('POST', '/flights/search', { origin: body.origin ?? 'KTM', destination: body.destination ?? 'PKR', departureDate: body.date ?? body.departureDate ?? P.addDays(today(), 7), tripType: 'ONE_WAY', nationality: body.nationality ?? 'NP', adults: body.adults ?? 1, children: 0 });
    const n = Number(body.adults ?? 1);
    const results = search.outbound.slice(0, 3).map((o) => {
      const markup = pricing(s).markup('FLIGHT', o.totalAmount, n);
      const commission = r0(o.totalAmount * COMMISSION.FLIGHT);
      return { title: `${o.airlineName} ${o.flightNumber}`, detail: `${o.flightNumber} · ${o.departureTime ?? ''} · ${n} adult${n === 1 ? '' : 's'}`, lines: [{ kind: 'SUPPLIER' as const, label: 'Airline fare and taxes', amount: r0(o.totalAmount * 0.9) }, { kind: 'YATRAHYVE' as const, label: 'YatraHyve markup and service fee', amount: o.totalAmount - r0(o.totalAmount * 0.9) }, { kind: 'SUBTOTAL' as const, label: 'Your YatraHyve price', amount: o.totalAmount }, { kind: 'COMMISSION' as const, label: 'Your commission (paid when issued)', amount: -commission }, { kind: 'NET' as const, label: 'Your net cost', amount: o.totalAmount - commission }, { kind: 'MARKUP' as const, label: 'Your markup', amount: markup }, { kind: 'CUSTOMER' as const, label: 'Your customer pays', amount: o.totalAmount + markup }] };
    });
    return { results, warnings: [] };
  }),
  R('GET', /^\/commissions$/, (s, req): CommissionReport => {
    const q = req.query;
    const rows: CommissionRow[] = Object.values(s.bookings)
      .filter((bb) => inRange(bb.booking.createdAt, q.get('from'), q.get('to')))
      .map((bb) => ({ reference: bb.booking.reference, productType: bb.booking.productType, route: routeOf(bb.booking), bookedAt: bb.booking.createdAt, status: bb.booking.status, statusLabel: bb.booking.statusLabel, customerName: bb.booking.contact.name, commission: bb.money.commission, state: bb.commissionState ?? 'PENDING', paidAt: bb.commissionPaidAt ?? null, reversedAt: bb.commissionState === 'REVERSED' ? bb.booking.refund?.processedAt ?? null : null, agencyMarkup: bb.money.agencyMarkup }))
      .sort((a, b) => b.bookedAt.localeCompare(a.bookedAt));
    const filtered = rows.filter((r) => !q.get('state') || r.state === q.get('state'));
    const sum = (st: string) => rows.filter((r) => r.state === st).reduce((n, r) => n + r.commission, 0);
    const months = [...new Set(rows.map((r) => r.bookedAt.slice(0, 7)))].sort().reverse().map((month) => {
      const m = rows.filter((r) => r.bookedAt.startsWith(month));
      const paid = m.filter((r) => r.state === 'PAID' || r.state === 'REVERSED').reduce((n, r) => n + r.commission, 0);
      const reversed = m.filter((r) => r.state === 'REVERSED').reduce((n, r) => n + r.commission, 0);
      return { month, paid, reversed, net: paid - reversed, bookings: m.length };
    });
    const pg = paging(filtered, q, 25);
    void COMMISSION_STATE_LABELS;
    return { summary: { pending: sum('PENDING'), paid: sum('PAID') + sum('REVERSED'), reversed: sum('REVERSED'), net: sum('PAID'), agencyMarkup: rows.filter((r) => r.state === 'PAID').reduce((n, r) => n + r.agencyMarkup, 0) }, months, ...pg };
  }),

  /* dashboard, reports, analytics */
  R('GET', /^\/dashboard$/, (s, req): AgencyDashboard => {
    const p = periodOf(req.query);
    const list = inPeriod(s, p.from, p.to);
    const prevTo = P.addDays(p.from, -1);
    const prev = inPeriod(s, P.addDays(prevTo, -(p.days - 1)), prevTo);
    const all = Object.values(s.bookings);
    all.forEach((bb) => refresh(s, bb));
    const st = (fn: (b: BookingSummary) => boolean) => all.filter((bb) => fn(bb.booking)).length;
    const w = wallet(s);
    return {
      period: p,
      showMoney: true,
      today: metricsOf(all.filter((bb) => bb.booking.createdAt.slice(0, 10) === today())),
      month: metricsOf(all.filter((bb) => bb.booking.createdAt.slice(0, 7) === today().slice(0, 7))),
      totals: metricsOf(list),
      previous: metricsOf(prev),
      stages: { pending: st((b) => ['RESERVED', 'PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'].includes(b.status)), ticketed: st((b) => b.status === 'TICKETED'), attention: st((b) => ['PAYMENT_FAILED', 'TICKETING_FAILED', 'CANCELLATION_REQUESTED'].includes(b.status)), cancelled: st((b) => ['CANCELLED', 'REFUNDED', 'REFUND_PENDING'].includes(b.status)), lapsed: st((b) => b.status === 'EXPIRED') },
      refunds: ([{ status: 'PROCESSED' as const, count: all.filter((bb) => bb.booking.refund?.status === 'PROCESSED').length, amount: all.reduce((n, bb) => n + (bb.booking.refund?.status === 'PROCESSED' ? bb.booking.refund.amount : 0), 0) }, { status: 'PENDING' as const, count: all.filter((bb) => bb.booking.refund?.status === 'PENDING').length, amount: all.reduce((n, bb) => n + (bb.booking.refund?.status === 'PENDING' ? bb.booking.refund.amount : 0), 0) }]).filter((x) => x.count),
      series: series(list, p.from, p.to, p.granularity),
      products: rowsBy(list, (bb) => [bb.booking.productType, PRODUCT_LABEL[bb.booking.productType] ?? bb.booking.productType]),
      wallet: w,
      recentTransactions: s.lines.slice(-6).reverse(),
      hasSubAgents: s.subAgents.length > 0,
    };
  }),
  R('GET', /^\/reports$/, (s, req): AgencyReport => {
    const p = periodOf(req.query);
    const by = (req.query.get('by') ?? 'product') as AgencyReport['by'];
    const list = inPeriod(s, p.from, p.to);
    const rows =
      by === 'subagent'
        ? s.subAgents.map((x) => ({ key: x.id, label: x.name, ...emptyAgencyMetrics(), bookings: x.perf.bookings, ticketed: x.perf.ticketed, sales: x.perf.sales, commission: x.perf.commission, cancellations: x.perf.cancelled, passengers: r0(x.perf.ticketed * 1.6), parentShare: subPerf(x).parentShare }))
        : rowsBy(list, (bb) => (by === 'route' ? [routeOf(bb.booking), routeOf(bb.booking)] : by === 'staff' ? [bb.bookedBy.id ?? '-', bb.bookedBy.name ?? '—'] : [bb.booking.productType, PRODUCT_LABEL[bb.booking.productType] ?? bb.booking.productType]));
    return { period: p, by, rows, totals: metricsOf(list) };
  }),
  R('GET', /^\/analytics$/, (s, req): AgencyAnalytics => {
    const p = periodOf(req.query);
    const list = inPeriod(s, p.from, p.to).filter((bb) => issuedStatuses.includes(bb.booking.status));
    const funnel = (visits: number, booked: number): FunnelCounts => {
      const search = r0(visits * 0.82);
      const results = r0(search * 0.93);
      const offer = r0(results * 0.46);
      const checkout = r0(offer * 0.58);
      const payment = Math.max(booked, r0(checkout * 0.71));
      return { visits, search, results, offer, checkout, payment, booked, abandoned: checkout - booked, conversion: visits ? booked / visits : null, abandonRate: checkout ? (checkout - booked) / checkout : null };
    };
    const byProduct = (['FLIGHT', 'BUS', 'HOTEL', 'ESIM', 'TOUR'] as ProductType[]).map((k, i) => ({ key: k, label: PRODUCT_LABEL[k], ...funnel([620, 280, 140, 90, 60][i], list.filter((bb) => bb.booking.productType === k).length || [18, 7, 3, 2, 1][i]) }));
    const sum = (k: keyof FunnelCounts) => byProduct.reduce((n, x) => n + ((x[k] as number) ?? 0), 0);
    const totals = funnel(sum('visits'), sum('booked'));
    const routes = [['KTM–PKR', 210], ['KTM–BWA', 120], ['KTM–BIR', 96], ['Kathmandu – Pokhara', 140], ['PKR–KTM', 88]].map(([k, v], i) => ({ key: String(k), label: String(k), product: (i === 3 ? 'BUS' : 'FLIGHT') as ProductType, ...funnel(Number(v), Math.max(1, r0(Number(v) * 0.035))) }));
    const margin = (key: string, label: string, items: typeof list): AgencyMarginRow => {
      const sales = items.reduce((n, bb) => n + bb.money.total, 0);
      const commission = items.reduce((n, bb) => n + bb.money.commission, 0);
      const markup = items.reduce((n, bb) => n + bb.money.agencyMarkup, 0);
      return { key, label, sold: items.length, sales, commission, markup, earnings: commission + markup, margin: sales ? (commission + markup) / sales : null };
    };
    const products = [...new Set(list.map((bb) => bb.booking.productType))].map((k) => margin(k, PRODUCT_LABEL[k] ?? k, list.filter((bb) => bb.booking.productType === k)));
    return { period: { from: p.from, to: p.to, days: p.days }, funnel: { totals, products: byProduct, routes }, margins: { totals: margin('all', 'All products', list), products } };
  }),
  R('GET', /^\/analytics\/reports$/, (s) => ({ reports: s.reports, recipients: s.staff.filter((m) => m.isActive).map((m) => ({ email: m.email, name: m.fullName })) })),
  R('POST', /^\/analytics\/reports$/, (s, req) => {
    s.reports.push({ id: uid(0xf8, 100 + next(s)), filters: {}, ...req.body, createdBy: s.user.fullName, nextRunAt: req.body.schedule === 'NONE' ? null : P.addDays(today(), 1) + 'T01:00:00.000Z', lastRunAt: null, lastStatus: null, lastError: null, createdAt: new Date().toISOString() });
    return { ok: true };
  }),
  R('PUT', /^\/analytics\/reports\/([\w-]+)$/, (s, req, m) => (Object.assign(s.reports.find((r) => r.id === m[1]) ?? {}, req.body), { ok: true })),
  R('DELETE', /^\/analytics\/reports\/([\w-]+)$/, (s, _r, m) => ((s.reports = s.reports.filter((r) => r.id !== m[1])), { ok: true })),
  R('POST', /^\/analytics\/reports\/([\w-]+)\/send$/, (s, _r, m) => {
    const r = s.reports.find((x) => x.id === m[1]);
    if (r) Object.assign(r, { lastRunAt: new Date().toISOString(), lastStatus: 'SENT (demo: no email sent)' });
    return { ok: true };
  }),

  /* wallet */
  R('GET', /^\/wallet$/, (s): AgencyWalletView => {
    const w = wallet(s);
    const used = s.wallet.creditLimit ? Math.min(100, Math.max(0, r0((Math.max(0, -w.balance) / s.wallet.creditLimit) * 100))) : null;
    const alerts: AgencyWalletView['alerts'] = [];
    if (s.wallet.alerts.lowBalanceBelow != null && w.available < s.wallet.alerts.lowBalanceBelow) alerts.push({ kind: 'LOW_BALANCE', message: `Available funds are below NPR ${s.wallet.alerts.lowBalanceBelow.toLocaleString('en')}.` });
    if (used != null && s.wallet.alerts.creditUsePercent != null && used >= s.wallet.alerts.creditUsePercent) alerts.push({ kind: 'CREDIT_USE', message: `${used}% of your credit limit is in use.` });
    return {
      wallet: w,
      creditUsedPercent: used,
      alerts,
      alertSettings: s.wallet.alerts,
      topups: [...s.topups].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      gateways: [{ code: 'esewa', name: 'eSewa', minAmount: 1000, maxAmount: 500_000 }, { code: 'khalti', name: 'Khalti', minAmount: 1000, maxAmount: 200_000 }],
      bankInstructions: 'Pay into: YatraHyve Pvt. Ltd. · Nabil Bank, Durbar Marg branch · A/c 0101 0172 0000 1 (demo account). Put your agency code in the remarks.',
    };
  }),
  R('PUT', /^\/wallet\/alerts$/, (s, req) => ((s.wallet.alerts = { lowBalanceBelow: req.body.lowBalanceBelow ?? null, creditUsePercent: req.body.creditUsePercent ?? null }), { ok: true })),
  R('POST', /^\/wallet\/topups$/, (s, req) => {
    const t = topup(s, { amount: Number(req.body.amount), method: req.body.method, bankReference: req.body.bankReference ?? '', depositedAt: req.body.depositedAt ?? null, note: req.body.note ?? null, purpose: req.body.purpose ?? 'TOPUP' });
    return { topup: t };
  }),
  R('POST', /^\/wallet\/topups\/online$/, (s, req) => {
    const t = topup(s, { amount: Number(req.body.amount), method: 'GATEWAY', bankReference: '', depositedAt: null, note: null, purpose: req.body.purpose ?? 'TOPUP', gateway: req.body.gateway });
    t.status = 'APPROVED';
    t.decidedAt = new Date().toISOString();
    t.gatewayReference = `${String(req.body.gateway).toUpperCase()}-DEMO-${t.reference.slice(3)}`;
    t.journalReference = post(s, 'WALLET_TOPUP', `Top-up ${t.reference} (online, demo)`, t.amount);
    return { reference: t.reference, initiation: { kind: 'redirect', url: `/preview-v2/business/wallet?topup=${t.reference}&result=success` } };
  }),
  R('POST', /^\/wallet\/topups\/([\w-]+)\/slip$/, (s, req, m) => {
    const t = s.topups.find((x) => x.id === m[1]);
    if (!t) throw new MockError(404, 'NOT_FOUND', 'Top-up not found');
    t.slip = { fileName: decodeURIComponent(req.headers.get('X-File-Name') ?? 'slip.jpg'), contentType: req.raw instanceof Blob ? req.raw.type : 'image/jpeg', size: req.raw instanceof Blob ? req.raw.size : 100_000 };
    return { topup: t };
  }),
  R('POST', /^\/wallet\/topups\/([\w-]+)\/cancel$/, (s, _r, m) => {
    const t = s.topups.find((x) => x.id === m[1]);
    if (!t || t.status !== 'PENDING') throw new MockError(409, 'CONFLICT', 'Only a top-up being verified can be withdrawn.');
    t.status = 'CANCELLED';
    return { topup: t };
  }),
  R('POST', /^\/wallet\/topups\/([\w-]+)\/verify$/, (s, _r, m) => ({ topup: s.topups.find((x) => x.id === m[1] || x.reference === m[1]) })),
  R('GET', /^\/wallet\/statement$/, (s, req) => {
    const from = req.query.get('from') ?? P.addDays(today(), -30);
    const to = req.query.get('to') ?? today();
    const before = s.lines.filter((l) => l.date.slice(0, 10) < from);
    const lines = s.lines.filter((l) => inRange(l.date, from, to));
    const opening = before.length ? before[before.length - 1].balance : lines.length ? lines[0].balance - lines[0].amount : s.wallet.balance;
    return { statement: { agency: agencyRef(s), from, to, openingBalance: opening, closingBalance: lines.length ? lines[lines.length - 1].balance : opening, totalIn: lines.filter((l) => l.amount > 0).reduce((n, l) => n + l.amount, 0), totalOut: -lines.filter((l) => l.amount < 0).reduce((n, l) => n + l.amount, 0), lines } };
  }),
  R('GET', /^\/invoices$/, (s, req) => {
    const q = req.query;
    const text = (q.get('q') ?? '').toUpperCase();
    const list: InvoiceView[] = Object.values(s.bookings)
      .flatMap((bb) => bb.invoices.map((inv) => ({ inv, bb })))
      .filter(({ inv, bb }) => (!q.get('kind') || inv.kind === q.get('kind')) && inRange(inv.issuedAt, q.get('from'), q.get('to')) && (!text || `${inv.number} ${bb.booking.reference}`.toUpperCase().includes(text)))
      .sort((a, b) => b.inv.issuedAt.localeCompare(a.inv.issuedAt))
      .map(({ inv, bb }) => {
        const service = r0(Math.abs(inv.total) * 0.06) * Math.sign(inv.total);
        const vat = r0((service * 13) / 113);
        return { id: inv.id, number: inv.number, kind: inv.kind, fiscalYear: '2082/83', issuedAt: inv.issuedAt, bookingReference: bb.booking.reference, productType: bb.booking.productType, originalNumber: inv.kind === 'CREDIT_NOTE' ? bb.invoices[0]?.number ?? null : null, refundId: null, seller: { name: 'YatraHyve Pvt. Ltd.', pan: '610000001', address: 'Kathmandu, Nepal' }, buyer: { name: s.agency.legalName, pan: s.agency.pan, email: s.agency.email }, supplierAmount: inv.total - service, serviceAmount: service, taxableAmount: service - vat, vatAmount: vat, vatRate: 13, total: inv.total, lines: [{ description: `${PRODUCT_LABEL[bb.booking.productType] ?? 'Travel'} ${routeOf(bb.booking)} (collected for the supplier)`, tax: 'EXEMPT', amount: inv.total - service }, { description: 'YatraHyve service fee', tax: 'TAXABLE', amount: service }] };
      });
    const pg = paging(list, q);
    return { invoices: pg.items, total: pg.total, page: pg.page, pageSize: pg.pageSize };
  }),

  /* staff */
  R('GET', /^\/staff$/, (s) => ({ staff: s.staff, roles: STAFF_ROLES(s.agency.accountType === 'CORPORATE') })),
  R('POST', /^\/staff$/, (s, req) => {
    const role = req.body.role ?? 'AGENCY_BOOKER';
    const member = { id: uid(0xa1, 100 + next(s)), fullName: req.body.fullName, email: req.body.email, phone: req.body.phone ?? null, roles: [{ code: role, name: ROLE_NAMES[role as keyof typeof ROLE_NAMES] ?? role }], isActive: true, lastLoginAt: null, createdAt: new Date().toISOString(), you: false, lockedUntil: null };
    s.staff.push(member);
    return { member, temporaryPassword: 'Demo-Pass-2468' };
  }),
  R('PUT', /^\/staff\/([\w-]+)\/role$/, (s, req, m) => {
    const x = staff(s, m[1]);
    x.roles = [{ code: req.body.role, name: ROLE_NAMES[req.body.role as keyof typeof ROLE_NAMES] ?? req.body.role }];
    return { member: x };
  }),
  R('POST', /^\/staff\/([\w-]+)\/(enable|disable)$/, (s, _r, m) => {
    const x = staff(s, m[1]);
    if (x.you) throw new MockError(409, 'CONFLICT', 'You can’t disable your own account.');
    x.isActive = m[2] === 'enable';
    return { member: x };
  }),
  R('POST', /^\/staff\/([\w-]+)\/reset-password$/, (s, _r, m) => ({ member: staff(s, m[1]), temporaryPassword: 'Demo-Reset-1357' })),

  /* sub-agents and branch */
  R('GET', /^\/subagents$/, (s): SubAgentList => {
    const items = s.subAgents.map((x) => subItem(s, x));
    const totals = items.reduce((t, x) => ({ bookings: t.bookings + x.performance.bookings, ticketed: t.ticketed + x.performance.ticketed, cancelled: t.cancelled + x.performance.cancelled, sales: t.sales + x.performance.sales, commission: t.commission + x.performance.commission, parentShare: t.parentShare + x.performance.parentShare }), perf(emptyAgencyMetrics()));
    return { subAgents: items, from: P.addDays(today(), -29), to: today(), totals, canCreate: true, parentCreditLimit: s.wallet.creditLimit };
  }),
  R('POST', /^\/subagents$/, (s, req) => {
    const i = 10 + next(s);
    const x: SubAgent = { id: uid(0xa8, i), code: `AG00${400 + i}`, name: req.body.tradeName || req.body.legalName, legalName: req.body.legalName, status: 'APPROVED', suspendedByParent: false, city: req.body.city ?? '', email: req.body.email, phone: req.body.phone ?? '', pan: req.body.panVatNumber ?? '', contactName: req.body.user?.fullName ?? '', balance: 0, creditLimit: 0, commissionSharePercent: Number(req.body.commissionSharePercent ?? 50), allowedPermissions: [...DEFAULT_SUBAGENT_PERMISSIONS], templateId: null, users: [{ id: uid(0xa7, i * 10), fullName: req.body.user?.fullName ?? '', email: req.body.user?.email ?? '', phone: null, role: 'AGENCY_ADMIN', isActive: true, lastLoginAt: null, createdAt: new Date().toISOString() }], creditHistory: [], statusHistory: [{ fromStatus: null, toStatus: 'APPROVED', reason: null, by: s.user.fullName, createdAt: new Date().toISOString() }], perf: { bookings: 0, ticketed: 0, cancelled: 0, sales: 0, commission: 0 }, createdAt: new Date().toISOString() };
    s.subAgents.push(x);
    return { subAgent: { id: x.id, name: x.name }, user: { email: x.users[0].email }, temporaryPassword: 'Demo-Sub-8642' };
  }),
  R('GET', /^\/subagents\/([\w-]+)$/, (s, _r, m) => subDetail(s, m[1])),
  R('POST', /^\/subagents\/([\w-]+)\/status$/, (s, req, m) => {
    const x = subAgent(s, m[1]);
    x.statusHistory.push({ fromStatus: x.status, toStatus: req.body.status, reason: req.body.reason ?? null, by: s.user.fullName, createdAt: new Date().toISOString() });
    x.status = req.body.status;
    x.suspendedByParent = req.body.status === 'SUSPENDED';
    return subDetail(s, x.id);
  }),
  R('POST', /^\/subagents\/([\w-]+)\/transfers$/, (s, req, m) => {
    const x = subAgent(s, m[1]);
    const n = Number(req.body.amount);
    const give = req.body.direction === 'ALLOCATE';
    if (give && wallet(s).available < n) throw new MockError(409, 'INSUFFICIENT_FUNDS', 'Not enough available in your wallet.');
    if (!give && x.balance < n) throw new MockError(409, 'INSUFFICIENT_FUNDS', `${x.name} does not have that much to take back.`);
    x.balance += give ? n : -n;
    const journalReference = post(s, 'WALLET_TRANSFER', `${give ? 'Moved to' : 'Taken back from'} ${x.name}`, give ? -n : n);
    return { ...subDetail(s, x.id), journalReference };
  }),
  R('PUT', /^\/subagents\/([\w-]+)\/credit-limit$/, (s, req, m) => {
    const x = subAgent(s, m[1]);
    x.creditLimit = Number(req.body.amount);
    x.creditHistory.unshift({ id: uid(0xa6, 100 + next(s)), amount: x.creditLimit, reason: req.body.reason ?? '', setBy: s.user.fullName, createdAt: new Date().toISOString() });
    return subDetail(s, x.id);
  }),
  R('PUT', /^\/subagents\/([\w-]+)\/settings$/, (s, req, m) => {
    const x = subAgent(s, m[1]);
    const t = req.body.templateId ? s.templates.find((y) => y.id === req.body.templateId) : null;
    x.templateId = t?.id ?? null;
    x.allowedPermissions = t ? t.allowedPermissions : req.body.allowedPermissions ?? x.allowedPermissions;
    x.commissionSharePercent = Number(req.body.commissionSharePercent ?? x.commissionSharePercent);
    return subDetail(s, x.id);
  }),
  R('POST', /^\/subagents\/([\w-]+)\/users$/, (s, req, m) => {
    const x = subAgent(s, m[1]);
    x.users.push({ id: uid(0xa7, 900 + next(s)), fullName: req.body.fullName, email: req.body.email, phone: req.body.phone ?? null, role: req.body.role ?? 'AGENCY_BOOKER', isActive: true, lastLoginAt: null, createdAt: new Date().toISOString() });
    return { user: { email: req.body.email }, temporaryPassword: 'Demo-Sub-1357' };
  }),
  R('POST', /^\/subagents\/([\w-]+)\/users\/([\w-]+)\/(enable|disable)$/, (s, _r, m) => {
    const u = subAgent(s, m[1]).users.find((y) => y.id === m[2]);
    if (u) u.isActive = m[3] === 'enable';
    return subDetail(s, m[1]);
  }),
  R('GET', /^\/subagents\/([\w-]+)\/bookings$/, (s, req, m) => {
    const x = subAgent(s, m[1]);
    const items = Object.values(s.bookings)
      .slice(0, Math.min(8, x.perf.bookings))
      .map((bb) => ({ ...listItem(s, bb), reference: `${bb.booking.reference.slice(0, -1)}S`, bookedBy: { id: x.users[0].id, name: x.users[0].fullName } }));
    return paging(items, req.query);
  }),
  R('GET', /^\/subagent-templates$/, (s) => ({ templates: s.templates.map((t) => ({ ...t, subAgents: s.subAgents.filter((x) => x.templateId === t.id).length })) })),
  R('POST', /^\/subagent-templates$/, (s, req) => (s.templates.push({ id: uid(0xf1, 100 + next(s)), name: req.body.name, description: req.body.description ?? null, allowedPermissions: req.body.allowedPermissions ?? [], rolePermissions: req.body.rolePermissions ?? {}, subAgents: 0, updatedAt: new Date().toISOString() }), { ok: true })),
  R('PUT', /^\/subagent-templates\/([\w-]+)$/, (s, req, m) => (Object.assign(s.templates.find((t) => t.id === m[1]) ?? {}, req.body, { updatedAt: new Date().toISOString() }), { ok: true })),
  R('DELETE', /^\/subagent-templates\/([\w-]+)$/, (s, _r, m) => ((s.templates = s.templates.filter((t) => t.id !== m[1])), { ok: true })),
  R('GET', /^\/branch$/, (s, req): BranchReport => {
    const p = periodOf(req.query);
    const rows = s.subAgents.map((x) => ({ id: x.id, code: x.code, name: x.name, status: x.status, level: 1, parent: { id: s.agency.id, code: s.agency.code }, balance: x.balance, creditLimit: x.creditLimit, performance: subPerf(x) }));
    const add = (a: SubAgentPerformance, b: SubAgentPerformance) => ({ bookings: a.bookings + b.bookings, ticketed: a.ticketed + b.ticketed, cancelled: a.cancelled + b.cancelled, sales: a.sales + b.sales, commission: a.commission + b.commission, parentShare: a.parentShare + b.parentShare });
    const branchTotals = rows.reduce((t, r) => add(t, r.performance), perf(emptyAgencyMetrics()));
    return { from: p.from, to: p.to, rows, branchTotals, totals: add(branchTotals, perf(metricsOf(inPeriod(s, p.from, p.to)))) };
  }),
  R('GET', /^\/branch\/statement$/, (s, req): { statement: ConsolidatedStatement } => {
    const from = req.query.get('from') ?? P.addDays(today(), -30);
    const to = req.query.get('to') ?? today();
    const own = s.lines.filter((l) => inRange(l.date, from, to));
    const credits = own.filter((l) => l.amount > 0).reduce((n, l) => n + l.amount, 0);
    const debits = -own.filter((l) => l.amount < 0).reduce((n, l) => n + l.amount, 0);
    const agencies = [{ id: s.agency.id, code: s.agency.code, name: s.agency.name, level: 0, opening: s.wallet.balance - credits + debits, credits, debits, closing: s.wallet.balance }, ...s.subAgents.map((x, i) => ({ id: x.id, code: x.code, name: x.name, level: 1, opening: x.balance - 5000 * (i + 1), credits: 15_000 * (i + 1), debits: 10_000 * (i + 1), closing: x.balance }))];
    const sum = (k: 'opening' | 'credits' | 'debits' | 'closing') => agencies.reduce((n, a) => n + a[k], 0);
    return { statement: { from, to, agencies, combined: { opening: sum('opening'), credits: sum('credits'), debits: sum('debits'), closing: sum('closing'), internal: 25_000 }, entries: own.slice(-40).map((l) => ({ at: l.date, agencyCode: s.agency.code, reference: l.journalReference, kind: l.kind, description: l.description, amount: l.amount, internal: l.kind === 'WALLET_TRANSFER' })), truncated: false } };
  }),

  /* developers */
  R('GET', /^\/developers\/clients$/, (s) => ({ clients: s.clients, docsUrl: '/preview-v2/business/developers#docs' })),
  R('POST', /^\/developers\/clients$/, (s, req) => {
    const id = uid(0xf2, 100 + next(s));
    const key = { id: uid(0xf3, 100 + s.seq), prefix: `yh_${req.body.environment === 'LIVE' ? 'live' : 'test'}_${id.slice(-4)}`, last4: 'D3m0', createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null };
    const client: ApiClientView = { id, name: req.body.name, environment: req.body.environment ?? 'SANDBOX', status: 'ACTIVE', scopes: req.body.scopes ?? ['search', 'read'], ipAllowlist: req.body.ipAllowlist ?? [], rateLimitPerMinute: req.body.rateLimitPerMinute ?? 60, actingUser: { id: s.user.id, name: s.user.fullName }, suspendedReason: null, suspendedAt: null, lastUsedAt: null, createdAt: new Date().toISOString(), keys: [key] };
    s.clients.push(client);
    s.webhooks[id] = [];
    s.deliveries[id] = [];
    s.calls[id] = [];
    return { client, secret: { key, secret: `${key.prefix}_DEMO-ONLY-NOT-A-REAL-KEY` } };
  }),
  R('PUT', /^\/developers\/clients\/([\w-]+)$/, (s, req, m) => ({ client: Object.assign(client(s, m[1]), req.body) })),
  R('POST', /^\/developers\/clients\/([\w-]+)\/revoke$/, (s, _r, m) => ((client(s, m[1]).status = 'REVOKED'), { ok: true })),
  R('POST', /^\/developers\/clients\/([\w-]+)\/keys$/, (s, _r, m) => {
    const c = client(s, m[1]);
    const key = { id: uid(0xf3, 200 + next(s)), prefix: c.keys[0]?.prefix ?? 'yh_test_demo', last4: 'N3w1', createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null };
    c.keys.push(key);
    return { key, secret: `${key.prefix}_DEMO-ONLY-NOT-A-REAL-KEY` };
  }),
  R('POST', /^\/developers\/clients\/([\w-]+)\/keys\/([\w-]+)\/revoke$/, (s, _r, m) => {
    const k = client(s, m[1]).keys.find((x) => x.id === m[2]);
    if (k) k.revokedAt = new Date().toISOString();
    return { ok: true };
  }),
  R('GET', /^\/developers\/clients\/([\w-]+)\/calls$/, (s, req, m) => paging((s.calls[m[1]] ?? []).filter((c) => req.query.get('failed') !== 'true' || c.status >= 400), req.query, 20)),
  R('GET', /^\/developers\/clients\/([\w-]+)\/webhooks$/, (s, _r, m) => ({ webhooks: s.webhooks[m[1]] ?? [] })),
  R('POST', /^\/developers\/clients\/([\w-]+)\/webhooks$/, (s, req, m) => {
    (s.webhooks[m[1]] ??= []).push({ id: uid(0xf4, 100 + next(s)), url: req.body.url, events: req.body.events ?? [], active: true, createdAt: new Date().toISOString() });
    return { secret: 'whsec_DEMO-ONLY-NOT-A-REAL-SECRET' };
  }),
  R('PUT', /^\/developers\/clients\/([\w-]+)\/webhooks\/([\w-]+)$/, (s, req, m) => (Object.assign((s.webhooks[m[1]] ?? []).find((w) => w.id === m[2]) ?? {}, req.body), { ok: true })),
  R('POST', /^\/developers\/clients\/([\w-]+)\/webhooks\/([\w-]+)\/delete$/, (s, _r, m) => ((s.webhooks[m[1]] = (s.webhooks[m[1]] ?? []).filter((w) => w.id !== m[2])), { ok: true })),
  R('POST', /^\/developers\/clients\/([\w-]+)\/webhooks\/([\w-]+)\/secret$/, () => ({ secret: 'whsec_DEMO-ONLY-ROTATED' })),
  R('POST', /^\/developers\/clients\/([\w-]+)\/webhooks\/([\w-]+)\/test$/, (s, _r, m) => {
    (s.deliveries[m[1]] ??= []).unshift({ id: uid(0xf5, 500 + next(s)), eventId: `evt_test_${s.seq}`, eventType: 'booking.confirmed', bookingReference: null, status: 'DELIVERED', attempts: 1, lastStatusCode: 200, lastError: null, lastAttemptAt: new Date().toISOString(), deliveredAt: new Date().toISOString(), createdAt: new Date().toISOString() });
    return { ok: true };
  }),
  R('GET', /^\/developers\/clients\/([\w-]+)\/deliveries$/, (s, req, m) => paging(s.deliveries[m[1]] ?? [], req.query, 20)),
  R('POST', /^\/developers\/clients\/([\w-]+)\/deliveries\/([\w-]+)\/retry$/, (s, _r, m) => {
    const d = (s.deliveries[m[1]] ?? []).find((x) => x.id === m[2]);
    if (d) Object.assign(d, { status: 'DELIVERED', attempts: d.attempts + 1, lastStatusCode: 200, lastError: null, lastAttemptAt: new Date().toISOString(), deliveredAt: new Date().toISOString() });
    return { ok: true };
  }),

  /* storefront */
  R('GET', /^\/storefront$/, (s) => ({ storefront: s.storefront, baseDomain: 'shops.yatrahyve.test' })),
  R('PUT', /^\/storefront$/, (s, req) => {
    const b = req.body;
    const now = new Date().toISOString();
    const prev = s.storefront;
    s.storefront = {
      id: prev?.id ?? uid(0xf7, 2),
      agency: { ...agencyRef(s), status: s.agency.status },
      status: prev?.status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT',
      subdomain: b.subdomain,
      subdomainUrl: `https://${b.subdomain}.shops.yatrahyve.test`,
      customDomain: b.customDomain ?? null,
      domainVerification: b.customDomain ? (prev && prev.customDomain === b.customDomain ? prev.domainVerification : { recordName: `_yatrahyve.${b.customDomain}`, recordValue: `yh-verify=${s.seq}a7c9`, verifiedAt: null }) : null,
      brand: { displayName: b.displayName, tagline: b.tagline ?? null, primaryColor: b.primaryColor, accentColor: b.accentColor, logoUrl: prev?.brand.logoUrl ?? null },
      contact: { email: b.contactEmail, phone: b.contactPhone, address: b.address ?? null },
      products: b.products ?? [],
      pages: prev?.pages ?? [],
      submittedAt: prev?.submittedAt ?? null,
      reviewedAt: prev?.reviewedAt ?? null,
      reviewedBy: prev?.reviewedBy ?? null,
      reviewNote: prev?.reviewNote ?? null,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      version: (prev?.version ?? 0) + 1,
    };
    return { storefront: s.storefront };
  }),
  R('PUT', /^\/storefront\/logo$/, (s, req) => {
    const sf = storefront(s);
    sf.brand.logoUrl = req.raw instanceof Blob ? URL.createObjectURL(req.raw) : null;
    return { storefront: sf };
  }),
  R('DELETE', /^\/storefront\/logo$/, (s) => ((storefront(s).brand.logoUrl = null), { storefront: storefront(s) })),
  R('PUT', /^\/storefront\/pages\/(\w+)$/, (s, req, m) => {
    const sf = storefront(s);
    const page = { slug: m[1] as any, title: req.body.title, body: req.body.body, published: !!req.body.published, updatedAt: new Date().toISOString() };
    sf.pages = [...sf.pages.filter((x) => x.slug !== m[1]), page];
    return { storefront: sf };
  }),
  R('DELETE', /^\/storefront\/pages\/(\w+)$/, (s, _r, m) => {
    const sf = storefront(s);
    sf.pages = sf.pages.filter((x) => x.slug !== m[1]);
    return { storefront: sf };
  }),
  R('POST', /^\/storefront\/domain\/verify$/, (s) => {
    const sf = storefront(s);
    if (sf.domainVerification) sf.domainVerification.verifiedAt = new Date().toISOString();
    return { storefront: sf };
  }),
  R('POST', /^\/storefront\/submit$/, (s) => {
    const sf = storefront(s);
    sf.status = 'SUBMITTED';
    sf.submittedAt = new Date().toISOString();
    return { storefront: sf };
  }),
  R('GET', /^\/storefront\/sales$/, (s): StorefrontSales => {
    const rows = Object.values(s.bookings)
      .filter((bb, i) => i % 3 === 0 && issuedStatuses.includes(bb.booking.status))
      .map((bb) => ({ id: uid(0xfb, Number.parseInt(bb.booking.reference.slice(-4), 36) % 100000), reference: bb.booking.reference, productType: bb.booking.productType, status: bb.booking.status, createdAt: bb.booking.createdAt, contactName: bb.booking.contact.name, totalAmount: bb.money.customerPrice, agencyMarkup: bb.money.agencyMarkup, commission: bb.money.commission, earnings: bb.money.agencyMarkup + bb.money.commission, credited: bb.booking.status === 'TICKETED' }));
    return { from: P.addDays(today(), -29), to: today(), bookings: rows.length, issued: rows.filter((r) => r.credited).length, cancelled: rows.filter((r) => !r.credited).length, sales: rows.reduce((n, r) => n + r.totalAmount, 0), earnings: rows.reduce((n, r) => n + r.earnings, 0), rows };
  }),

  /* distribution */
  R('GET', /^\/distribution$/, () => {
    const t = P.toursList({}).tours;
    const tours: TourAllotmentView[] = t.slice(0, 3).flatMap((tour, i) => {
      const dep = P.tourBySlug(tour.slug).tour.departureList[i];
      const releaseDate = P.addDays(dep.date, -14);
      return [{ id: uid(0xfc, i + 1), departureId: dep.id, packageCode: tour.code, packageTitle: tour.title, departureDate: dep.date, startTime: dep.startTime, places: 6 - i, used: i, releaseDays: 14, releaseDate, released: releaseDate < today() }];
    });
    const rentals: RentalAllotmentView[] = [{ id: uid(0xfd, 1), fleetId: uid(0xfe, 1), partnerName: 'Himalayan Jeeps (demo)', category: 'SUV', vehicle: 'Mahindra Scorpio or similar', startDate: P.addDays(today(), 10), endDate: P.addDays(today(), 40), vehicles: 2, used: 1, releaseDays: 7 }];
    return { agreement: { code: 'DA-2082-014', status: 'ACTIVE' as const, inForce: true, rates: [{ productType: 'TOUR' as const, marginPercent: 12 }, { productType: 'RENTAL' as const, marginPercent: 8 }], validFrom: P.addDays(today(), -120), validTo: P.addDays(today(), 245), statusReason: null }, allotments: { tours, rentals } };
  }),

  /* corporate */
  R('GET', /^\/corporate\/overview$/, (s) => {
    const c = corp(s);
    return { settings: c.settings, departments: c.departments.map((d) => ({ ...d, employees: c.employees.filter((e) => e.department?.id === d.id).length })), costCentres: c.costCentres, policies: c.policies.map((p) => ({ ...p, employees: c.employees.filter((e) => e.policy?.id === p.id).length })) };
  }),
  R('GET', /^\/corporate\/settings$/, (s) => ({ approvers: s.staff.filter((m) => m.isActive && m.roles.some((r) => r.code === 'TRAVEL_APPROVER' || r.code === 'AGENCY_ADMIN')).map((m) => ({ id: m.id, name: m.fullName, email: m.email })) })),
  R('PUT', /^\/corporate\/settings$/, (s, req) => {
    const c = corp(s);
    const levels: string[][] = req.body.approvalLevels ?? [];
    c.settings = { purposes: req.body.purposes ?? c.settings.purposes, requirePurpose: !!req.body.requirePurpose, requireCostCentre: !!req.body.requireCostCentre, defaultPolicyId: req.body.defaultPolicyId ?? null, paymentTermsDays: Number(req.body.paymentTermsDays ?? 30), approvalLevels: levels.map((ids, i) => ({ level: i + 1, approvers: ids.map((id) => ({ id, name: s.staff.find((m) => m.id === id)?.fullName ?? id })) })) };
    return { settings: c.settings };
  }),
  R('POST', /^\/corporate\/departments$/, (s, req) => {
    const a = s.staff.find((m) => m.id === req.body.approverId);
    corp(s).departments.push({ id: uid(0xc5, 100 + next(s)), name: req.body.name, approver: a ? { id: a.id, name: a.fullName } : null, employees: 0 });
    return { ok: true };
  }),
  R('PUT', /^\/corporate\/departments\/([\w-]+)$/, (s, req, m) => {
    const d = corp(s).departments.find((x) => x.id === m[1]);
    const a = s.staff.find((x) => x.id === req.body.approverId);
    if (d) Object.assign(d, { name: req.body.name ?? d.name, approver: a ? { id: a.id, name: a.fullName } : null });
    return { ok: true };
  }),
  R('DELETE', /^\/corporate\/departments\/([\w-]+)$/, (s, _r, m) => ((corp(s).departments = corp(s).departments.filter((x) => x.id !== m[1])), { ok: true })),
  R('POST', /^\/corporate\/cost-centres$/, (s, req) => (corp(s).costCentres.push({ id: uid(0xc6, 100 + next(s)), code: req.body.code, name: req.body.name, active: true }), { ok: true })),
  R('PUT', /^\/corporate\/cost-centres\/([\w-]+)$/, (s, req, m) => (Object.assign(corp(s).costCentres.find((x) => x.id === m[1]) ?? {}, req.body), { ok: true })),
  R('GET', /^\/corporate\/policies$/, (s) => ({ policies: corp(s).policies })),
  R('POST', /^\/corporate\/policies$/, (s, req) => {
    const policy = { id: uid(0xc7, 100 + next(s)), name: req.body.name, description: req.body.description ?? null, isDefault: false, products: req.body.products ?? [], maxCabin: req.body.maxCabin ?? null, maxHotelStars: req.body.maxHotelStars ?? null, priceCaps: req.body.priceCaps ?? {}, minLeadDays: req.body.minLeadDays ?? null, employees: 0, updatedAt: new Date().toISOString() };
    corp(s).policies.push(policy);
    return { policy };
  }),
  R('PUT', /^\/corporate\/policies\/([\w-]+)$/, (s, req, m) => {
    const p = corp(s).policies.find((x) => x.id === m[1]);
    if (!p) throw new MockError(404, 'NOT_FOUND', 'Policy not found');
    Object.assign(p, req.body, { updatedAt: new Date().toISOString() });
    return { policy: p };
  }),
  R('DELETE', /^\/corporate\/policies\/([\w-]+)$/, (s, _r, m) => {
    const c = corp(s);
    if (c.policies.find((x) => x.id === m[1])?.isDefault) throw new MockError(409, 'CONFLICT', 'The default policy can’t be deleted.');
    c.policies = c.policies.filter((x) => x.id !== m[1]);
    return { ok: true };
  }),
  R('GET', /^\/corporate\/employees$/, (s, req) => {
    const q = (req.query.get('q') ?? '').toLowerCase();
    const active = req.query.get('active');
    const dept = req.query.get('department');
    return { employees: corp(s).employees.filter((e) => (!q || `${e.fullName} ${e.employeeCode ?? ''} ${e.email ?? ''}`.toLowerCase().includes(q)) && (active == null || String(e.active) === active) && (!dept || e.department?.id === dept)) };
  }),
  R('POST', /^\/corporate\/employees$/, (s, req) => ({ employee: saveEmployee(s, null, req.body) })),
  R('PUT', /^\/corporate\/employees\/([\w-]+)$/, (s, req, m) => ({ employee: saveEmployee(s, m[1], req.body) })),
  R('POST', /^\/corporate\/employees\/([\w-]+)\/document$/, (s, _r, m) => {
    const e = corp(s).employees.find((x) => x.id === m[1]);
    return { document: { number: e?.document ? `DEMO-XXXX${e.document.last4}` : '' } };
  }),
  R('GET', /^\/corporate\/trips$/, (s, req) => {
    const q = req.query;
    const text = (q.get('q') ?? '').toUpperCase();
    const mine = q.get('approvals') === 'true' || q.get('awaiting') === 'me';
    const all = Object.values(s.bookings)
      .filter((bb) => bb.trip)
      .map((bb) => (refresh(s, bb), bb.trip!))
      .filter((t) => (!text || `${t.reference} ${t.employees.map((e) => e.name).join(' ')} ${t.purpose ?? ''}`.toUpperCase().includes(text)) && inRange(t.createdAt, q.get('from'), q.get('to')) && (!mine || (t.status === 'PENDING' && !!t.awaiting?.approvers.some((a) => a.id === s.user.id))))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const counts: Partial<Record<TripView['status'], number>> = {};
    all.forEach((t) => (counts[t.status] = (counts[t.status] ?? 0) + 1));
    const list = all.filter((t) => !q.get('status') || t.status === q.get('status'));
    const pg = paging(list, q);
    return { trips: pg.items, total: pg.total, page: pg.page, pageSize: pg.pageSize, counts };
  }),
  R('POST', /^\/corporate\/trips\/(\w+)\/reason$/, (s, req, m) => {
    const bb = booking(s, m[1]);
    const t = bb.trip;
    if (!t) throw new MockError(404, 'NOT_FOUND', 'Trip not found');
    t.reason = req.body.reason;
    t.status = 'PENDING';
    t.awaiting = { level: 1, approvers: corp(s).settings.approvalLevels[0]?.approvers ?? [] };
    return { trip: t };
  }),
  R('POST', /^\/corporate\/trips\/(\w+)\/decision$/, (s, req, m) => {
    const bb = booking(s, m[1]);
    const t = bb.trip;
    if (!t || t.status !== 'PENDING' || !t.awaiting) throw new MockError(409, 'CONFLICT', 'This trip is not waiting for approval.');
    if (!t.awaiting.approvers.some((a) => a.id === s.user.id)) throw new MockError(403, 'FORBIDDEN', 'This trip is waiting for another approver.');
    t.decisions.push({ level: t.awaiting.level, approved: !!req.body.approved, by: s.user.fullName, note: req.body.note ?? null, at: new Date().toISOString() });
    if (!req.body.approved) {
      t.status = 'DECLINED';
      t.awaiting = null;
      setStatus(bb.booking, 'CANCELLED');
      bb.booking.holdExpiresAt = null;
      t.bookingStatus = 'CANCELLED';
    } else {
      const nextLevel = corp(s).settings.approvalLevels.find((l) => l.level === t.awaiting!.level + 1);
      if (nextLevel) t.awaiting = { level: nextLevel.level, approvers: nextLevel.approvers };
      else {
        t.status = 'APPROVED';
        t.awaiting = null;
        if (onHold(bb.booking)) bb.booking.holdExpiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
      }
    }
    return { trip: t };
  }),
  R('GET', /^\/corporate\/reports$/, (s, req): { report: CorporateReport } => {
    const p = periodOf(req.query);
    const by = (req.query.get('by') ?? 'employee') as CorporateReport['by'];
    const trips = Object.values(s.bookings).filter((bb) => bb.trip && inRange(bb.booking.createdAt, p.from, p.to));
    const groups = new Map<string, { name: string; rows: BizBooking[] }>();
    for (const bb of trips) {
      const t = bb.trip!;
      const [k, name] = by === 'department' ? [t.employees[0]?.department ?? '-', t.employees[0]?.department ?? 'No department'] : by === 'costCentre' ? [t.costCentre?.id ?? '-', t.costCentre ? `${t.costCentre.code} ${t.costCentre.name}` : 'No cost centre'] : by === 'purpose' ? [t.purpose ?? '-', t.purpose ?? 'No purpose'] : [t.employees[0]?.id ?? '-', t.employees[0]?.name ?? '—'];
      if (!groups.has(k)) groups.set(k, { name, rows: [] });
      groups.get(k)!.rows.push(bb);
    }
    const row = (items: BizBooking[]) => ({ trips: items.length, issued: items.filter((x) => issuedStatuses.includes(x.booking.status)).length, spend: items.filter((x) => issuedStatuses.includes(x.booking.status)).reduce((n, x) => n + x.booking.totalAmount, 0), outOfPolicy: items.filter((x) => x.trip!.violations.length).length });
    return { report: { from: p.from, to: p.to, by, rows: [...groups].map(([key, g]) => ({ key: key === '-' ? null : key, name: g.name, ...row(g.rows) })).sort((a, b) => b.spend - a.spend), totals: row(trips) } };
  }),
  R('GET', /^\/corporate\/invoices$/, (s) => ({ invoices: corp(s).invoices.map((i) => ({ id: i.id, number: i.number, period: i.period, issuedAt: i.issuedAt, dueDate: i.dueDate, total: i.total, lineCount: i.lines.length })) })),
  R('GET', /^\/corporate\/invoices\/([\w-]+)$/, (s, _r, m) => {
    const inv = corp(s).invoices.find((i) => i.id === m[1]);
    if (!inv) throw new MockError(404, 'NOT_FOUND', 'Invoice not found');
    return { invoice: inv };
  }),
];

/* ------------------------------------------------------------- lookups */

function customer(s: BizState, id: string) {
  const c = s.customers[id];
  if (!c) throw new MockError(404, 'NOT_FOUND', 'Customer not found');
  return c;
}
function traveller(id: string, body: any, prev: AgencyCustomerDetail['travellers'][number] | null): AgencyCustomerDetail['travellers'][number] {
  const doc = body.document === undefined ? prev?.document ?? null : body.document === null ? null : { type: body.document.type, last4: body.document.number ? String(body.document.number).slice(-4) : prev?.document?.last4 ?? null, country: body.document.country ?? null, expiry: body.document.expiry ?? null };
  return { id, title: body.title, firstName: body.firstName, lastName: body.lastName, gender: body.gender, dateOfBirth: body.dateOfBirth ?? null, nationality: body.nationality ?? 'NP', document: doc, lastUsedAt: prev?.lastUsedAt ?? null };
}
function staff(s: BizState, id: string) {
  const x = s.staff.find((m) => m.id === id);
  if (!x) throw new MockError(404, 'NOT_FOUND', 'Staff member not found');
  return x;
}
function subAgent(s: BizState, id: string) {
  const x = s.subAgents.find((a) => a.id === id);
  if (!x) throw new MockError(404, 'NOT_FOUND', 'Sub-agent not found');
  return x;
}
function client(s: BizState, id: string) {
  const x = s.clients.find((c) => c.id === id);
  if (!x) throw new MockError(404, 'NOT_FOUND', 'API client not found');
  return x;
}
function storefront(s: BizState) {
  if (!s.storefront) throw new MockError(409, 'CONFLICT', 'Save your storefront first.');
  return s.storefront;
}
function corp(s: BizState) {
  approvedOnly(s);
  if (!s.corporate) throw new MockError(403, 'FORBIDDEN', 'Only company accounts have corporate travel.');
  return s.corporate;
}
function topup(s: BizState, x: { amount: number; method: any; bankReference: string; depositedAt: string | null; note: string | null; purpose: any; gateway?: string }) {
  if (!(x.amount > 0)) throw new MockError(400, 'VALIDATION_ERROR', 'Enter an amount.');
  const t = { id: uid(0xe0, 100 + next(s)), reference: `TU-${(Date.now() % 1e6).toString(36).toUpperCase()}`, agency: agencyRef(s), amount: x.amount, method: x.method, bankReference: x.bankReference, depositedAt: x.depositedAt, note: x.note, status: 'PENDING' as const, requestedBy: { type: 'agency' as const, name: s.user.fullName }, decidedByName: null, decidedAt: null, decisionNote: null, journalReference: null, createdAt: new Date().toISOString(), purpose: x.purpose, gateway: x.gateway ?? null, gatewayReference: null, slip: null };
  s.topups.unshift(t as any);
  return s.topups[0];
}
function saveEmployee(s: BizState, id: string | null, b: any): EmployeeView {
  const c = corp(s);
  const d = c.departments.find((x) => x.id === b.departmentId);
  const cc = c.costCentres.find((x) => x.id === b.costCentreId);
  const p = c.policies.find((x) => x.id === b.policyId);
  const prev = id ? c.employees.find((e) => e.id === id) : null;
  const e: EmployeeView = {
    id: id ?? uid(0xc8, 100 + next(s)),
    employeeCode: b.employeeCode ?? null,
    title: b.title,
    firstName: b.firstName,
    lastName: b.lastName,
    fullName: `${b.firstName} ${b.lastName}`,
    gender: b.gender,
    dateOfBirth: b.dateOfBirth ?? null,
    nationality: b.nationality ?? 'NP',
    email: b.email ?? null,
    phone: b.phone ?? null,
    department: d ? { id: d.id, name: d.name } : null,
    costCentre: cc ? { id: cc.id, code: cc.code, name: cc.name } : null,
    policy: p ? { id: p.id, name: p.name, own: true } : null,
    document: b.documentType ? { type: b.documentType, last4: b.documentNumber ? String(b.documentNumber).slice(-4) : prev?.document?.last4 ?? '0000', country: b.documentCountry ?? null, expiry: b.documentExpiry ?? null } : null,
    active: b.active ?? true,
    lastTravelledAt: prev?.lastTravelledAt ?? null,
  };
  if (prev) c.employees[c.employees.indexOf(prev)] = e;
  else c.employees.push(e);
  return e;
}

/* -------------------------------------------------------------- install */

const products = P.productStore('business');

const MARKETS: MarketsResponse = {
  defaultMarket: 'NP',
  markets: [],
  rates: [
    { currency: 'USD', nprPerUnit: 136.42, asOf: iso(6 * 3600_000) } as MarketsResponse['rates'][number],
    { currency: 'INR', nprPerUnit: 1.6, asOf: iso(6 * 3600_000) } as MarketsResponse['rates'][number],
  ],
};

export function installBusinessMock() {
  registerAdapter('Business', '/api/b2b', routes);
  registerAdapter('Markets', '/api/markets', [['GET', /^\/$/, () => MARKETS]]);
}
