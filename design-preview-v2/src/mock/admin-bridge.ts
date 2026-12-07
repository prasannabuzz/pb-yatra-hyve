/**
 * Operations console, V2 only. Production's admin demo transport (apps/admin/src/demo/admin-mock.ts) answers the
 * bookings, finance, support, pricing-rule and staff pages, but it predates the agency network (5.x) and Step 7
 * pages: agencies, agency groups, company accounts, markup limits, markets, tours, rentals, distribution,
 * storefronts, API clients and analytics. Opening those in the console's demo shows "Demo API has no handler".
 *
 * serve.mjs points apps/admin/src/api.ts's import of the demo module at this file, in memory and for the V2 server
 * only. Requests it knows are answered here from the same agencies the V2 Business demo uses (Himalayan Routes,
 * Everest Hydropower, Mustang Trails and the sub-agents), with every change kept in this tab's V2 store; anything
 * else goes to production's demo module unchanged.
 */
import { ApiError } from '@admin/api';
import * as real from '@admin/demo/admin-mock';
import {
  AGENCY_MARKUP_PRODUCTS,
  AGENCY_TRANSITIONS,
  BUILT_IN_MARKUP_LIMITS,
  MARKET_SEEDS,
  RENTAL_CATEGORY_DEFAULTS,
  RENTAL_PLACES,
  SAVED_REPORT_KIND_LABELS,
  type AgencyGroupView,
  type AgencyHierarchyView,
  type AgencyMarkupLimit,
  type AgencyMarkupProduct,
  type AgencyStatus,
  type ApiCallView,
  type ApiClientView,
  type BranchReport,
  type DistributionAgreementView,
  type FunnelCounts,
  type FunnelReport,
  type MarginRow,
  type MarginsReport,
  type MarketAdminView,
  type ProductType,
  type RentalCategory,
  type RentalManifestRow,
  type RentalPartnerAdmin,
  type SavedReportView,
  type StorefrontView,
  type TourDepartureAdmin,
  type TourPackageAdmin,
  type TripView,
} from '@yatrahyve/shared';
import { MockError, registerAdapter, type Route } from './transport';
import { demoStore, iso, D, uid } from './store';
import * as P from './products';
import { seedState, type BizState } from './business/seed';

export const { handleAdminDemo: productionAdminDemo } = real;

/* ------------------------------------------------------------------ world */

type AgencyRow = {
  id: string; code: string; legalName: string; tradeName: string | null; panVatNumber: string | null; email: string; phone: string | null; address: string | null; city: string | null;
  website: string | null; licenceNumber: string | null; contactName: string | null; contactPhone: string | null; status: AgencyStatus; registeredVia: 'SELF' | 'OPS' | 'PARENT';
  submittedAt: string | null; approvedAt: string | null; parentAgencyId: string | null; accountType: 'AGENCY' | 'CORPORATE'; createdAt: string; groupId: string | null;
};
type Doc = { id: string; kind: string; fileName: string; contentType: string; size: number; status: 'PENDING' | 'ACCEPTED' | 'REJECTED'; reason: string | null; createdAt: string; reviewedAt: string | null; reviewedByName: string | null; uploadedBy: 'YatraHyve' | 'Agency' };
type Contract = { id: string; kind: string; title: string; reference: string | null; startsOn: string; endsOn: string | null; notes: string | null; file: { fileName: string; contentType: string; size: number } | null; terminatedAt: string | null; terminatedReason: string | null; createdByName: string | null; createdAt: string };
type User = { id: string; email: string; fullName: string; phone: string | null; isActive: boolean; lastLoginAt: string | null; roles: { code: string; name: string }[] };
type History = { fromStatus: AgencyStatus | null; toStatus: AgencyStatus; reason: string | null; by: string | null; createdAt: string };
type Group = Omit<AgencyGroupView, 'agencies' | 'deepest'>;

interface World {
  agencies: AgencyRow[];
  docs: Record<string, Doc[]>;
  contracts: Record<string, Contract[]>;
  users: Record<string, User[]>;
  history: Record<string, History[]>;
  groups: Group[];
  limits: { defaults: Partial<Record<AgencyMarkupProduct, { minAmount: number; maxAmount: number }>>; overrides: { agencyId: string; productType: AgencyMarkupProduct; minAmount: number; maxAmount: number; updatedAt: string }[] };
  markets: MarketAdminView[];
  packages: TourPackageAdmin[];
  departures: TourDepartureAdmin[];
  partners: RentalPartnerAdmin[];
  drivers: Record<string, { name: string | null; phone: string | null; vehicleNumber: string | null }>;
  agreements: DistributionAgreementView[];
  allotments: Record<string, { tours: any[]; rentals: any[] }>;
  storefronts: (StorefrontView & { history: { from: string | null; to: string; by: string | null; byStaff: boolean; note: string | null; at: string }[] })[];
  clients: (ApiClientView & { agencyId: string })[];
  calls: Record<string, ApiCallView[]>;
  reports: SavedReportView[];
  corporateInvoices: Record<string, any[]>;
  trips: Record<string, TripView[]>;
  subAgentMeta: Record<string, { balance: number; creditLimit: number; commissionSharePercent: number }>;
  owner: { markups: BizState['markups'] };
  seq: number;
}

const STAFF = 'Pratik Maharjan';
const r0 = Math.round;
const today = () => P.nepalToday();

const ROLE = (code: string) => ({ code, name: code === 'AGENCY_ADMIN' ? 'Agency administrator' : code === 'AGENCY_BOOKER' ? 'Booking agent' : code === 'AGENCY_ACCOUNTANT' ? 'Accountant' : 'Travel approver' });

function seedWorld(): World {
  const owner = seedState('owner');
  const company = seedState('company');
  const applicant = seedState('applicant');
  const agencies: AgencyRow[] = [];
  const docs: World['docs'] = {};
  const users: World['users'] = {};
  const history: World['history'] = {};
  const contracts: World['contracts'] = {};
  const groupId = uid(0x6a, 1);

  const fromBiz = (s: BizState, via: AgencyRow['registeredVia'], g: string | null): AgencyRow => {
    const a = s.application.agency as any;
    return { ...a, registeredVia: via, parentAgencyId: null, accountType: s.agency.accountType, groupId: g };
  };
  for (const [s, via, g] of [[owner, 'SELF', groupId], [company, 'OPS', null], [applicant, 'SELF', null]] as const) {
    const row = fromBiz(s, via, g);
    agencies.push(row);
    docs[row.id] = s.application.documents.map((d) => ({ ...d, reviewedByName: d.reviewedAt ? 'Anjali Shrestha' : null, uploadedBy: 'Agency' as const }));
    users[row.id] = s.staff.map((m) => ({ id: m.id, email: m.email, fullName: m.fullName, phone: m.phone, isActive: m.isActive, lastLoginAt: m.lastLoginAt, roles: m.roles.map((r) => ROLE(r.code)) }));
    history[row.id] = s.application.history.map((h) => ({ ...h, by: h.by === 'YatraHyve' ? 'Anjali Shrestha' : h.by }));
  }
  const ownerId = owner.agency.id;
  const subAgentMeta: World['subAgentMeta'] = {};
  owner.subAgents.forEach((x) => {
    agencies.push({ id: x.id, code: x.code, legalName: x.legalName, tradeName: x.name, panVatNumber: x.pan, email: x.email, phone: x.phone, address: null, city: x.city, website: null, licenceNumber: null, contactName: x.contactName, contactPhone: x.phone, status: x.status, registeredVia: 'PARENT', submittedAt: x.createdAt, approvedAt: x.createdAt, parentAgencyId: ownerId, accountType: 'AGENCY', createdAt: x.createdAt, groupId: null });
    users[x.id] = x.users.map((u) => ({ id: u.id, email: u.email, fullName: u.fullName, phone: u.phone, isActive: u.isActive, lastLoginAt: u.lastLoginAt, roles: [ROLE(u.role === 'ADMIN' ? 'AGENCY_ADMIN' : 'AGENCY_BOOKER')] }));
    history[x.id] = x.statusHistory.map((h) => ({ ...h, by: h.by }));
    docs[x.id] = [];
    subAgentMeta[x.id] = { balance: x.balance, creditLimit: x.creditLimit, commissionSharePercent: x.commissionSharePercent };
  });

  // Other agencies Operations sees: a queue of applications to review, and agencies in each status.
  const extra: [string, string, string, AgencyStatus, number, string | null][] = [
    ['AG00191', 'Gorkha Ticketing Centre', 'Gorkha', 'UNDER_REVIEW', 2, 'DOT/TA/2081/2290'],
    ['AG00193', 'Janakpur Yatra Sewa', 'Janakpur', 'UNDER_REVIEW', 1, null],
    ['AG00064', 'Lumbini Holidays', 'Bhairahawa', 'APPROVED', 260, 'DOT/TA/2076/0912'],
    ['AG00102', 'Sagarmatha Corporate Travels', 'Kathmandu', 'APPROVED', 180, 'DOT/TA/2078/1440'],
    ['AG00177', 'Ilam Tea Country Tours', 'Ilam', 'REJECTED', 30, null],
    ['AG00051', 'Bhaktapur Travel House', 'Bhaktapur', 'SUSPENDED', 300, 'DOT/TA/2075/0301'],
    ['AG00012', 'Annapurna Air Services', 'Pokhara', 'INACTIVE', 700, 'DOT/TA/2070/0077'],
  ];
  extra.forEach(([code, name, city, status, ago, licence], i) => {
    const id = uid(0xa9, 20 + i);
    const slug = name.toLowerCase().split(' ')[0];
    const submitted = status === 'PENDING' ? null : iso(ago * D);
    agencies.push({ id, code, legalName: `${name} Pvt. Ltd.`, tradeName: name, panVatNumber: String(600_100_200 + i * 7919), email: `info@${slug}travel.test`, phone: `0${21 + i}-5${String(40_000 + i * 731).slice(0, 5)}`, address: `Main Road, ${city}`, city, website: null, licenceNumber: licence, contactName: ['Rabin Shah', 'Sunita Yadav', 'Mohan Pandey', 'Nirmala Thapa', 'Pemba Lama', 'Ram Prasad Suwal', 'Sushil Gurung'][i], contactPhone: `98${41_000_000 + i * 1_234_567}`.slice(0, 10), status, registeredVia: i === 3 ? 'OPS' : 'SELF', submittedAt: submitted, approvedAt: ['APPROVED', 'SUSPENDED', 'INACTIVE'].includes(status) ? iso((ago - 4) * D) : null, parentAgencyId: null, accountType: 'AGENCY', createdAt: iso((ago + 2) * D), groupId: i === 2 ? groupId : null });
    const pendingDocs = status === 'UNDER_REVIEW';
    docs[id] = [
      { id: uid(0xd1, i * 10 + 1), kind: 'REGISTRATION_CERTIFICATE', fileName: 'company-registration.pdf', contentType: 'application/pdf', size: 402_118 + i * 1000, status: pendingDocs ? 'PENDING' : status === 'REJECTED' ? 'REJECTED' : 'ACCEPTED', reason: status === 'REJECTED' ? 'The registration number does not match the PAN certificate.' : null, createdAt: iso((ago + 1) * D), reviewedAt: pendingDocs ? null : iso(ago * D), reviewedByName: pendingDocs ? null : 'Anjali Shrestha', uploadedBy: 'Agency' },
      ...(i === 1 ? [] : [{ id: uid(0xd1, i * 10 + 2), kind: 'PAN_VAT_CERTIFICATE', fileName: 'pan-vat.jpg', contentType: 'image/jpeg', size: 811_220, status: pendingDocs ? ('PENDING' as const) : ('ACCEPTED' as const), reason: null, createdAt: iso((ago + 1) * D), reviewedAt: pendingDocs ? null : iso(ago * D), reviewedByName: pendingDocs ? null : 'Anjali Shrestha', uploadedBy: 'Agency' as const }]),
    ];
    users[id] = [{ id: uid(0xa2, 100 + i), email: `admin@${slug}travel.test`, fullName: agencies[agencies.length - 1].contactName!, phone: agencies[agencies.length - 1].contactPhone, isActive: !['SUSPENDED', 'INACTIVE'].includes(status), lastLoginAt: status === 'APPROVED' ? iso((i + 1) * 3600_000 * 5) : null, roles: [ROLE('AGENCY_ADMIN')] }];
    const h: History[] = [{ fromStatus: 'PENDING', toStatus: 'UNDER_REVIEW', reason: null, by: agencies[agencies.length - 1].contactName, createdAt: iso(ago * D) }];
    if (status === 'REJECTED') h.push({ fromStatus: 'UNDER_REVIEW', toStatus: 'REJECTED', reason: 'The registration certificate and PAN details do not match. Upload matching documents and apply again.', by: 'Anjali Shrestha', createdAt: iso((ago - 3) * D) });
    if (['APPROVED', 'SUSPENDED', 'INACTIVE'].includes(status)) h.push({ fromStatus: 'UNDER_REVIEW', toStatus: 'APPROVED', reason: null, by: 'Anjali Shrestha', createdAt: iso((ago - 4) * D) });
    if (status === 'SUSPENDED') h.push({ fromStatus: 'APPROVED', toStatus: 'SUSPENDED', reason: 'Wallet overdrawn beyond the credit limit for 45 days.', by: STAFF, createdAt: iso(12 * D) });
    if (status === 'INACTIVE') h.push({ fromStatus: 'APPROVED', toStatus: 'INACTIVE', reason: 'Closed at the agency’s request.', by: STAFF, createdAt: iso(90 * D) });
    history[id] = h;
  });

  for (const a of agencies) {
    contracts[a.id] =
      a.status === 'APPROVED' && a.registeredVia !== 'PARENT'
        ? [
            { id: uid(0xc7, agencies.indexOf(a) * 10 + 1), kind: a.accountType === 'CORPORATE' ? 'SERVICE_AGREEMENT' : 'COMMISSION_AGREEMENT', title: a.accountType === 'CORPORATE' ? 'Corporate travel services agreement' : 'B2B commission agreement 2082/83', reference: `YH-AGR-${a.code.slice(-3)}`, startsOn: P.addDays(today(), -200), endsOn: P.addDays(today(), 165), notes: null, file: { fileName: 'signed-agreement.pdf', contentType: 'application/pdf', size: 655_002 }, terminatedAt: null, terminatedReason: null, createdByName: 'Anjali Shrestha', createdAt: iso(200 * D) },
            ...(a.id === ownerId ? [{ id: uid(0xc7, 999), kind: 'CREDIT_AGREEMENT', title: 'Credit facility NPR 2,00,000', reference: 'YH-CR-027', startsOn: P.addDays(today(), 20), endsOn: null, notes: 'Starts once the bank guarantee is received.', file: null, terminatedAt: null, terminatedReason: null, createdByName: STAFF, createdAt: iso(2 * D) }] : []),
          ]
        : [];
  }

  // Tours (the same catalogue the customer site and Business sell) and their departures.
  const packages: TourPackageAdmin[] = [];
  const departures: TourDepartureAdmin[] = [];
  P.TOURS.forEach((t, i) => {
    const id = uid(0x70, i + 1);
    packages.push({
      id, code: t.code, slug: t.slug, title: t.title, category: t.category, destination: t.destination, region: t.region, country: 'NP', durationDays: t.days, durationHours: t.hours, difficulty: t.difficulty as any, summary: t.summary,
      operatorKind: t.operator.startsWith('YatraHyve') ? 'OWN' : 'PARTNER', operatorName: t.operator, operatorPhone: '01-4412345', operatorEmail: `ops@${t.operator.toLowerCase().replace(/[^a-z]/g, '')}.test`, meetingPoint: t.meeting, startTime: t.hours ? '08:00' : '07:00',
      minAge: t.category === 'TREK' ? 12 : 5, maxTravellers: t.category === 'TREK' ? 12 : 16,
      itinerary: t.itinerary.map(([title, overnight], d) => ({ day: d + 1, title, description: title, overnight: overnight === '—' ? null : overnight, meals: t.days > 1 ? 'Breakfast, lunch, dinner' : null })),
      inclusions: ['Licensed guide', 'Permits and entry fees', 'Transport as in the itinerary'], exclusions: ['Travel insurance', 'Tips', 'Personal expenses'],
      guideAvailable: t.days === 1, guidePrice: t.days === 1 ? 1500 : null, guideNote: null, cancelFreeDays: t.category === 'TREK' ? 14 : 2, cancelChargePercent: 50,
      status: i === 5 ? 'DRAFT' : 'PUBLISHED', sample: true, upcomingDepartures: 6, hasContent: i < 4, createdAt: iso((300 - i * 20) * D), updatedAt: iso((10 + i) * D),
    });
    P.departures(t).forEach((d, j) => {
      const booked = d.capacity - d.placesLeft;
      departures.push({ id: d.id, packageId: id, departureDate: d.date, startTime: d.startTime, capacity: d.capacity, adultPrice: d.adultPrice, childPrice: d.childPrice, groupMinSize: d.groupMinSize, groupAdultPrice: d.groupAdultPrice, note: j === 1 ? 'Almost full' : null, status: 'OPEN', confirmed: Math.max(0, booked - 1), held: booked ? 1 : 0, placesLeft: d.placesLeft, bookings: Math.ceil(booked / 2) });
    });
  });

  // Rental partners and their fleet (the partners the V2 rentals search prices from).
  const partnerOf: Record<string, RentalCategory[]> = {};
  for (const c of Object.keys(P.RENTAL_RATES) as RentalCategory[]) (partnerOf[P.RENTAL_RATES[c].partner] ??= []).push(c);
  const partners: RentalPartnerAdmin[] = Object.entries(partnerOf).map(([name, cats], i) => ({
    id: uid(0x7c, i + 1), code: ['KCC', 'HJP', 'VTT'][i] ?? `P${i}`, name, phone: `01-44${String(10_000 + i * 4321).slice(0, 5)}`, email: `dispatch@${name.toLowerCase().split(' ')[0]}.test`,
    places: RENTAL_PLACES.slice(0, 6 + i).map((p) => p.code), driverHoursPerDay: 10, driverNote: i === 1 ? 'Drivers speak Nepali, English and Hindi.' : null,
    inclusions: ['Driver', 'Fuel', 'Tolls and parking'], exclusions: ['National park entry fees', 'Tips'], cancelFreeHours: 24, cancelChargePercent: 50,
    status: 'ACTIVE', sample: true, upcomingBookings: 3 + i, updatedAt: iso((5 + i) * D),
    fleet: cats.map((c, j) => ({ id: uid(0x7d, i * 10 + j + 1), category: c, vehicle: RENTAL_CATEGORY_DEFAULTS[c].vehicle, seats: RENTAL_CATEGORY_DEFAULTS[c].seats, bags: RENTAL_CATEGORY_DEFAULTS[c].bags, airCon: true, vehicles: 4 - j, dayRate: P.RENTAL_RATES[c].day, kmPerDay: 200, extraKmRate: P.RENTAL_RATES[c].km, perKmRate: P.RENTAL_RATES[c].km, minTransferFare: P.RENTAL_RATES[c].min, nightAllowance: 1500, active: true, upcoming: 2 + j })),
  }));
  partners.push({ ...structuredClone(partners[0]), id: uid(0x7c, 9), code: 'CHT', name: 'Chitwan Safari Cars (demo)', status: 'INACTIVE', upcomingBookings: 0, fleet: [] });

  // Distribution agreements.
  const agreementAgency = (a: AgencyRow) => ({ id: a.id, code: a.code, name: a.tradeName ?? a.legalName });
  const lumbini = agencies.find((a) => a.code === 'AG00064')!;
  const bhaktapur = agencies.find((a) => a.code === 'AG00051')!;
  const agreements: DistributionAgreementView[] = [
    { id: uid(0xda, 14), code: 'DA-2082-014', agency: agreementAgency(agencies[0]), status: 'ACTIVE', rates: [{ productType: 'TOUR', marginPercent: 12 }, { productType: 'RENTAL', marginPercent: 8 }], validFrom: P.addDays(today(), -120), validTo: P.addDays(today(), 245), notes: 'Tours and rentals for Himalayan Routes’ walk-in and storefront customers.', statusReason: null, inForce: true, createdBy: STAFF, updatedBy: STAFF, activatedBy: 'Anjali Shrestha', activatedAt: iso(118 * D), version: 3, createdAt: iso(125 * D), updatedAt: iso(40 * D) },
    { id: uid(0xda, 19), code: 'DA-2082-019', agency: agreementAgency(lumbini), status: 'DRAFT', rates: [{ productType: 'TOUR', marginPercent: 10 }], validFrom: P.addDays(today(), 7), validTo: null, notes: 'Lumbini pilgrimage tours only, to start with.', statusReason: null, inForce: false, createdBy: 'Anjali Shrestha', updatedBy: 'Anjali Shrestha', activatedBy: null, activatedAt: null, version: 1, createdAt: iso(2 * D), updatedAt: iso(2 * D) },
    { id: uid(0xda, 7), code: 'DA-2081-007', agency: agreementAgency(bhaktapur), status: 'SUSPENDED', rates: [{ productType: 'TOUR', marginPercent: 9 }, { productType: 'RENTAL', marginPercent: 6 }], validFrom: P.addDays(today(), -380), validTo: P.addDays(today(), -15 + 365), notes: null, statusReason: 'The agency is suspended.', inForce: false, createdBy: STAFF, updatedBy: STAFF, activatedBy: 'Anjali Shrestha', activatedAt: iso(379 * D), version: 4, createdAt: iso(385 * D), updatedAt: iso(12 * D) },
  ];
  const allotments: World['allotments'] = {};
  const tourAllot = (k: number, places: number, used: number) => {
    const d = departures[k];
    const p = packages.find((x) => x.id === d.packageId)!;
    const releaseDate = P.addDays(d.departureDate, -14);
    return { id: uid(0xfc, k + 1), departureId: d.id, packageCode: p.code, packageTitle: p.title, departureDate: d.departureDate, startTime: d.startTime, places, used, releaseDays: 14, releaseDate, released: releaseDate < today() };
  };
  const fleetAllot = (pi: number, fi: number, vehicles: number, used: number) => {
    const p = partners[pi];
    const f = p.fleet[fi];
    return { id: uid(0xfd, pi * 10 + fi + 1), fleetId: f.id, partnerName: p.name, category: f.category, vehicle: f.vehicle, startDate: P.addDays(today(), 10), endDate: P.addDays(today(), 40), vehicles, used, releaseDays: 7 };
  };
  allotments[agreements[0].id] = { tours: [tourAllot(2, 6, 2), tourAllot(9, 4, 0), tourAllot(13, 8, 3)], rentals: [fleetAllot(1, 0, 2, 1)] };
  allotments[agreements[1].id] = { tours: [], rentals: [] };
  allotments[agreements[2].id] = { tours: [], rentals: [] };

  // Storefronts: Himalayan Routes' live one, and one waiting for review.
  const live = owner.storefront!;
  const lakeside = owner.subAgents[0];
  const storefronts: World['storefronts'] = [
    { ...live, history: [{ from: null, to: 'DRAFT', by: 'Prakash Adhikari', byStaff: false, note: null, at: iso(90 * D) }, { from: 'DRAFT', to: 'SUBMITTED', by: 'Prakash Adhikari', byStaff: false, note: null, at: iso(85 * D) }, { from: 'SUBMITTED', to: 'ACTIVE', by: 'Anjali Shrestha', byStaff: true, note: 'Brand and pages checked.', at: iso(83 * D) }] },
    {
      ...structuredClone(live), id: uid(0x5f, 2), agency: { id: lakeside.id, code: lakeside.code, name: lakeside.name, status: 'APPROVED' }, status: 'SUBMITTED', subdomain: 'pokharalakeside', subdomainUrl: 'https://pokharalakeside.shops.yatrahyve.test', customDomain: null, domainVerification: null,
      brand: { ...live.brand, displayName: 'Pokhara Lakeside Tours', primaryColor: '#0B6E99', tagline: 'Treks, paragliding and boat rides from Lakeside.' } as any,
      contact: { ...live.contact, email: lakeside.email, phone: lakeside.phone } as any, products: ['TOURS', 'RENTALS', 'FLIGHTS'] as any,
      submittedAt: iso(1 * D), reviewedAt: null, reviewedBy: null, reviewNote: null, createdAt: iso(6 * D), updatedAt: iso(1 * D), version: 4,
      history: [{ from: null, to: 'DRAFT', by: lakeside.contactName, byStaff: false, note: null, at: iso(6 * D) }, { from: 'DRAFT', to: 'SUBMITTED', by: lakeside.contactName, byStaff: false, note: null, at: iso(1 * D) }],
    },
  ];

  // API clients (Himalayan Routes' own, as Operations sees them).
  const clients = owner.clients.map((c) => ({ ...c, agencyId: ownerId }));
  const calls: World['calls'] = { ...owner.calls };

  const reports: SavedReportView[] = [
    { id: uid(0x5e, 1), name: 'Weekly funnel by product', kind: 'funnel.products', window: 'last7', filters: {}, schedule: 'WEEKLY', recipients: ['ops.lead@yatrahyve.test', 'pratik@yatrahyve.test'], createdBy: STAFF, nextRunAt: iso(-3 * D), lastRunAt: iso(4 * D), lastStatus: 'SENT', lastError: null, createdAt: iso(60 * D) },
    { id: uid(0x5e, 2), name: 'Monthly margins by agency', kind: 'margins.agencies', window: 'lastMonth', filters: {}, schedule: 'MONTHLY', recipients: ['finance@yatrahyve.test'], createdBy: 'Anjali Shrestha', nextRunAt: iso(-20 * D), lastRunAt: iso(10 * D), lastStatus: 'SENT', lastError: null, createdAt: iso(120 * D) },
    { id: uid(0x5e, 3), name: 'Supplier health (flights)', kind: 'suppliers', window: 'yesterday', filters: { product: 'FLIGHT' }, schedule: 'DAILY', recipients: ['pratik@yatrahyve.test'], createdBy: STAFF, nextRunAt: iso(-0.4 * D), lastRunAt: iso(0.6 * D), lastStatus: 'FAILED', lastError: 'The mail server refused one recipient.', createdAt: iso(30 * D) },
  ];

  const corp = company.corporate!;
  const corporateInvoices = { [company.agency.id]: corp.invoices.map((i) => ({ id: i.id, number: i.number, period: i.period, issuedAt: i.issuedAt, dueDate: i.dueDate, total: i.total, lineCount: i.lines.length })) };
  const trips = { [company.agency.id]: Object.values(company.bookings).map((bb) => bb.trip).filter((t): t is TripView => !!t) };

  const markets: MarketAdminView[] = MARKET_SEEDS.map((m, i) => ({ ...m, active: m.active || m.code === 'IN', sortOrder: i, updatedAt: iso((40 - i) * D), updatedByName: i < 2 ? STAFF : null, currenciesWithoutRate: m.currencies.filter((c) => c === 'CNY') as any }));

  return {
    agencies, docs, contracts, users, history,
    groups: [{ id: groupId, code: 'NET-STD', name: 'Standard agency networks', description: 'Agencies that may build a two-level branch of sub-agents.', maxDepth: 2, updatedAt: iso(50 * D) }, { id: uid(0x6a, 2), code: 'NET-FLAT', name: 'Single-level networks', description: 'Sub-agents may not create their own sub-agents.', maxDepth: 1, updatedAt: iso(150 * D) }],
    limits: { defaults: { FLIGHT: { minAmount: 0, maxAmount: 1500 }, HOTEL: { minAmount: 0, maxAmount: 2500 } }, overrides: [{ agencyId: ownerId, productType: 'FLIGHT', minAmount: 0, maxAmount: 2500, updatedAt: iso(30 * D) }] },
    markets, packages, departures, partners, drivers: {}, agreements, allotments, storefronts, clients, calls, reports, corporateInvoices, trips, subAgentMeta,
    owner: { markups: owner.markups },
    seq: 100,
  };
}

const store = demoStore<World>('admin:network', seedWorld);
export const resetAdminNetwork = () => store.reset();

/* ---------------------------------------------------------------- helpers */

const agency = (w: World, id: string) => {
  const a = w.agencies.find((x) => x.id === id);
  if (!a) throw new MockError(404, 'NOT_FOUND', 'Agency not found');
  return a;
};
const nameOf = (a: AgencyRow) => a.tradeName ?? a.legalName;
const ref = (a: AgencyRow) => ({ id: a.id, code: a.code, name: nameOf(a) });
const top = (w: World, a: AgencyRow): AgencyRow => (a.parentAgencyId ? top(w, agency(w, a.parentAgencyId)) : a);
const children = (w: World, id: string) => w.agencies.filter((x) => x.parentAgencyId === id);
const depthOf = (w: World, a: AgencyRow): number => (a.parentAgencyId ? 1 + depthOf(w, agency(w, a.parentAgencyId)) : 0);
const heightOf = (w: World, id: string): number => Math.max(0, ...children(w, id).map((c) => 1 + heightOf(w, c.id)));
const csv = (rows: (string | number | null)[][], filename: string) => ({ csv: rows.map((r) => r.map((c) => (c === null ? '' : /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',')).join('\n'), filename });
const next = (w: World) => ++w.seq;

function hierarchy(w: World, a: AgencyRow): AgencyHierarchyView {
  const t = top(w, a);
  const g = w.groups.find((x) => x.id === t.groupId) ?? null;
  const parent = a.parentAgencyId ? agency(w, a.parentAgencyId) : null;
  return {
    parent: parent ? { id: parent.id, code: parent.code, name: nameOf(parent), status: parent.status } : null,
    depth: depthOf(w, a),
    maxDepth: g?.maxDepth ?? 2,
    group: g ? { id: g.id, code: g.code, name: g.name, maxDepth: g.maxDepth } : null,
    branchHeight: heightOf(w, a.id),
    settings: a.parentAgencyId ? { allowedPermissions: ['b2b.booking.create', 'b2b.booking.view', 'b2b.wallet.view'] as any, commissionSharePercent: w.subAgentMeta[a.id]?.commissionSharePercent ?? 60 } : null,
    subAgents: children(w, a.id).map((c) => ({ id: c.id, code: c.code, name: nameOf(c), status: c.status, balance: w.subAgentMeta[c.id]?.balance ?? 0, creditLimit: w.subAgentMeta[c.id]?.creditLimit ?? 0, outstanding: Math.max(0, -(w.subAgentMeta[c.id]?.balance ?? 0)), commissionSharePercent: w.subAgentMeta[c.id]?.commissionSharePercent ?? 60 })),
  };
}

function blockers(w: World, a: AgencyRow): string[] {
  if (a.status !== 'UNDER_REVIEW') return [];
  const docs = w.docs[a.id] ?? [];
  const out: string[] = [];
  for (const [kind, label] of [['REGISTRATION_CERTIFICATE', 'Company registration certificate'], ['PAN_VAT_CERTIFICATE', 'PAN/VAT certificate']] as const) {
    if (!docs.some((d) => d.kind === kind && d.status === 'ACCEPTED')) out.push(`${label} has not been accepted yet.`);
  }
  if (!a.panVatNumber) out.push('The PAN/VAT number is missing.');
  return out;
}

function contractState(c: Contract) {
  if (c.terminatedAt) return 'TERMINATED';
  if (c.startsOn > today()) return 'UPCOMING';
  if (c.endsOn && c.endsOn < today()) return 'EXPIRED';
  return 'ACTIVE';
}
const contractView = (c: Contract) => ({ ...c, state: contractState(c) });

function limitsFor(w: World, agencyId: string | null): AgencyMarkupLimit[] {
  return AGENCY_MARKUP_PRODUCTS.map((p) => {
    const own = agencyId ? w.limits.overrides.find((o) => o.agencyId === agencyId && o.productType === p) : null;
    if (own) return { productType: p, minAmount: own.minAmount, maxAmount: own.maxAmount, source: 'AGENCY' as const };
    const d = w.limits.defaults[p];
    return d ? { productType: p, ...d, source: 'DEFAULT' as const } : { productType: p, ...BUILT_IN_MARKUP_LIMITS[p], source: 'BUILT_IN' as const };
  });
}
const limitsView = (w: World) => ({ defaults: limitsFor(w, null), overrides: w.limits.overrides.map((o) => ({ ...o, agencyName: nameOf(agency(w, o.agencyId)) })) });

function pkgView(w: World, id: string, past = false) {
  const p = w.packages.find((x) => x.id === id);
  if (!p) throw new MockError(404, 'NOT_FOUND', 'Tour not found');
  const deps = w.departures.filter((d) => d.packageId === id && (past || d.departureDate >= today()));
  return { package: { ...p, upcomingDepartures: deps.filter((d) => d.status === 'OPEN').length }, departures: deps };
}

/* ------------------------------------------------------------- analytics */

const PRODUCTS: [ProductType, string, number][] = [
  ['FLIGHT', 'Domestic flights', 1],
  ['BUS', 'Buses', 0.55],
  ['HOTEL', 'Hotels', 0.32],
  ['ESIM', 'Travel eSIM', 0.18],
  ['TOUR', 'Tours and activities', 0.12],
  ['INSURANCE', 'Travel insurance', 0.09],
  ['RENTAL', 'Vehicle rentals', 0.06],
];
const days = (q: URLSearchParams) => {
  const r = q.get('range') ?? '30d';
  const n = r === '7d' ? 7 : r === '90d' ? 90 : r === 'today' ? 1 : 30;
  const to = q.get('to') ?? today();
  return { from: q.get('from') ?? P.addDays(to, -(n - 1)), to, days: n };
};
function funnel(visits: number, k = 1): FunnelCounts {
  const search = r0(visits * 0.74);
  const results = r0(search * 0.93);
  const offer = r0(results * 0.41 * k);
  const checkout = r0(offer * 0.46);
  const payment = r0(checkout * 0.71);
  const booked = r0(payment * 0.88);
  const abandoned = checkout - booked;
  return { visits, search, results, offer, checkout, payment, booked, abandoned, conversion: search ? booked / search : null, abandonRate: checkout ? abandoned / checkout : null };
}
const sumF = (rows: FunnelCounts[]): FunnelCounts => {
  const t = rows.reduce((a, r) => ({ visits: a.visits + r.visits, search: a.search + r.search, results: a.results + r.results, offer: a.offer + r.offer, checkout: a.checkout + r.checkout, payment: a.payment + r.payment, booked: a.booked + r.booked, abandoned: a.abandoned + r.abandoned }), { visits: 0, search: 0, results: 0, offer: 0, checkout: 0, payment: 0, booked: 0, abandoned: 0 });
  return { ...t, conversion: t.search ? t.booked / t.search : null, abandonRate: t.checkout ? t.abandoned / t.checkout : null };
};
function funnelReport(q: URLSearchParams): FunnelReport {
  const period = days(q);
  const product = (q.get('product') || null) as ProductType | null;
  const channel = (q.get('channel') || null) as any;
  const scale = (period.days / 30) * (channel === 'B2B' ? 0.22 : channel === 'B2B2C' ? 0.08 : channel === 'WEB' ? 0.7 : 1);
  const products = PRODUCTS.filter(([p]) => !product || p === product).map(([key, label, w], i) => ({ key, label, ...funnel(r0(4200 * w * scale), 1 - i * 0.04) }));
  const totals = sumF(products);
  const channels = ([['WEB', 'Website', 0.7], ['B2B2C', 'Agency storefronts', 0.08], ['B2B', 'YatraHyve Business', 0.22]] as const).filter(([c]) => !channel || c === channel).map(([key, label, w]) => ({ key, label, ...funnel(r0(totals.visits * w * (channel ? 1 / w : 1)), key === 'B2B' ? 1.6 : 1) }));
  const routes = ([['KTM–PKR', 'Kathmandu → Pokhara', 'FLIGHT', 0.3], ['KTM–BWA', 'Kathmandu → Bhairahawa', 'FLIGHT', 0.16], ['KTM–BIR', 'Kathmandu → Biratnagar', 'FLIGHT', 0.14], ['KTM–PKR bus', 'Kathmandu → Pokhara (bus)', 'BUS', 0.2], ['KTM–CHT', 'Kathmandu → Chitwan (bus)', 'BUS', 0.11], ['KTM–BDP', 'Kathmandu → Bhadrapur', 'FLIGHT', 0.07]] as const)
    .filter(([, , p]) => !product || p === product)
    .map(([key, label, p, w]) => ({ key, label, product: p as ProductType, ...funnel(r0(totals.visits * w)) }));
  const series = Array.from({ length: Math.min(period.days, 90) }, (_, i) => {
    const day = P.addDays(period.from, i);
    const wave = 1 + 0.25 * Math.sin(i / 2.3) + (new Date(day).getUTCDay() === 6 ? -0.3 : 0);
    const search = r0((totals.search / period.days) * wave);
    return { day, search, booked: r0(search * (totals.conversion ?? 0.08)) };
  });
  return { period, filters: { product, channel }, totals, products, channels, routes, series };
}
const SUPPLIERS: [string, string, ProductType, number, number][] = [
  ['buddha', 'Buddha Air', 'FLIGHT', 0.012, 820],
  ['yeti', 'Yeti Airlines', 'FLIGHT', 0.021, 1150],
  ['shree', 'Shree Airlines', 'FLIGHT', 0.034, 1420],
  ['tara', 'Tara Air', 'FLIGHT', 0.06, 1900],
  ['bussewa', 'Bus Sewa (demo)', 'BUS', 0.018, 640],
  ['hotelbeds-demo', 'Hotel supplier (demo)', 'HOTEL', 0.027, 2100],
  ['esim-demo', 'Travel eSIM supplier (demo)', 'ESIM', 0.008, 520],
  ['himalayan-gi', 'Himalayan General Insurance (demo)', 'INSURANCE', 0.004, 380],
];
function supplierRows(q: URLSearchParams) {
  const period = days(q);
  const product = q.get('product');
  return SUPPLIERS.filter(([, , p]) => !product || p === product).map(([provider, name, productType, fail, p50], i) => {
    const calls = r0((period.days / 30) * (9000 - i * 900));
    const failures = r0(calls * fail);
    const bookings = r0(calls * 0.05);
    const refusals = r0(bookings * fail * 2);
    const refunds = r0(bookings * 0.03);
    const ops = ['search', 'price', 'book', 'issue'].map((operation, j) => {
      const c = r0(calls * [0.7, 0.18, 0.07, 0.05][j]);
      const f = r0(c * fail * (j + 1) * 0.6);
      return { operation, calls: c, failures: f, failureRate: c ? f / c : null, p50Ms: p50 + j * 200, p95Ms: (p50 + j * 200) * 3 };
    });
    return { provider, name, productType, calls, failures, failureRate: calls ? failures / calls : null, failuresByOutcome: { TIMEOUT: r0(failures * 0.5), ERROR: r0(failures * 0.35), REFUSED: failures - r0(failures * 0.5) - r0(failures * 0.35) }, p50Ms: p50, p95Ms: p50 * 3, operations: ops, bookings, refusals, refusalRate: bookings ? refusals / bookings : null, confirmP50Seconds: 40 + i * 25, confirmP90Seconds: 180 + i * 90, refunds, refundsPending: r0(refunds * 0.2), refundP50Hours: 30 + i * 4, refundP90Hours: 96 + i * 10, oldestPendingRefundHours: refunds ? 60 + i * 12 : null };
  });
}
const margin = (key: string, label: string, gbv: number, costShare: number, commission: number): MarginRow => {
  const supplierCost = r0(gbv * costShare);
  const refundAmount = r0(gbv * 0.02);
  const netRevenue = gbv - supplierCost - commission - refundAmount;
  return { key, label, sold: r0(gbv / 5200), gbv, supplierCost, netRevenue, agencyCommission: commission, refundAmount, margin: gbv ? netRevenue / gbv : null };
};
function marginsReport(w: World, q: URLSearchParams): MarginsReport {
  const period = days(q);
  const product = q.get('product');
  const f = period.days / 30;
  const products = PRODUCTS.filter(([p]) => !product || p === product).map(([p, label, wt]) => margin(p, label, r0(6_800_000 * wt * f), p === 'FLIGHT' ? 0.9 : p === 'HOTEL' ? 0.82 : 0.78, r0(6_800_000 * wt * f * 0.025)));
  const add = (rows: MarginRow[]): MarginRow => margin('ALL', 'All products', rows.reduce((n, r) => n + r.gbv, 0), 0, 0);
  const totalsBase = add(products);
  const supplierCost = products.reduce((n, r) => n + r.supplierCost, 0);
  const agencyCommission = products.reduce((n, r) => n + r.agencyCommission, 0);
  const refundAmount = products.reduce((n, r) => n + r.refundAmount, 0);
  const netRevenue = totalsBase.gbv - supplierCost - agencyCommission - refundAmount;
  const totals = { ...totalsBase, sold: products.reduce((n, r) => n + r.sold, 0), supplierCost, agencyCommission, refundAmount, netRevenue, margin: totalsBase.gbv ? netRevenue / totalsBase.gbv : null };
  const suppliers = SUPPLIERS.filter(([, , p]) => !product || p === product).map(([key, label, p], i) => ({ ...margin(key, label, r0((1_900_000 - i * 180_000) * f), p === 'FLIGHT' ? 0.9 : 0.8, r0((1_900_000 - i * 180_000) * f * 0.02)), productType: p }));
  const agencies = w.agencies.filter((a) => a.status === 'APPROVED').map((a, i) => ({ ...margin(a.id, nameOf(a), r0((1_400_000 / (i + 1)) * f), 0.86, a.accountType === 'CORPORATE' ? 0 : r0((1_400_000 / (i + 1)) * f * 0.035)), agencyCode: a.code }));
  return { period, totals, products, suppliers, agencies };
}
function agencyPerformance(w: World, q: URLSearchParams) {
  const period = days(q);
  const f = period.days / 30;
  return w.agencies
    .filter((a) => ['APPROVED', 'SUSPENDED'].includes(a.status))
    .map((a, i) => {
      const bookings = r0((140 / (i + 1)) * f) + 2;
      const sold = r0(bookings * 0.86);
      const gbv = sold * (a.accountType === 'CORPORATE' ? 9800 : 5600);
      const commission = a.accountType === 'CORPORATE' ? 0 : r0(gbv * 0.035);
      const searches = bookings * 9;
      return { agencyId: a.id, agencyCode: a.code, name: nameOf(a), accountType: a.accountType, bookings, sold, gbv, netRevenue: r0(gbv * 0.07), margin: 0.07, commission, conversion: sold / searches, cancellationRate: 0.06 + (i % 3) * 0.02, refundRate: 0.03, averageSale: r0(gbv / Math.max(1, sold)), portalSearches: searches, portalBooked: sold, lastBookingAt: a.status === 'APPROVED' ? iso((i + 1) * 5 * 3600_000) : iso(13 * D) };
    });
}

/* ------------------------------------------------------------------ routes */

type H = (w: World, m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
const routes: [string, RegExp, H][] = [
  /* agencies (5.1) */
  ['GET', /^\/agencies$/, (w, _m, q) => {
    const status = q.get('status');
    const via = q.get('via');
    const type = q.get('type');
    const term = (q.get('q') ?? '').toLowerCase();
    const page = Number(q.get('page') ?? 1);
    let list = w.agencies.filter((a) => (!status || a.status === status) && (!via || a.registeredVia === via) && (!type || a.accountType === type) && (!term || [a.code, a.legalName, a.tradeName, a.email, a.panVatNumber, a.city].some((v) => v?.toLowerCase().includes(term))));
    list = [...list.filter((a) => a.status === 'UNDER_REVIEW').sort((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? '')), ...list.filter((a) => a.status !== 'UNDER_REVIEW').sort((a, b) => b.createdAt.localeCompare(a.createdAt))];
    const counts: Record<string, number> = {};
    for (const a of w.agencies) counts[a.status] = (counts[a.status] ?? 0) + 1;
    return { total: list.length, page, pageSize: 50, counts, agencies: list.slice((page - 1) * 50, page * 50).map((a) => ({ ...a, docsWaiting: (w.docs[a.id] ?? []).filter((d) => d.status === 'PENDING').length, parentCode: a.parentAgencyId ? agency(w, a.parentAgencyId).code : null })) };
  }],
  ['POST', /^\/agencies$/, (w, _m, _q, b) => {
    const n = next(w);
    const a: AgencyRow = { id: uid(0xa9, 500 + n), code: `AG00${200 + n}`, legalName: b.legalName, tradeName: b.tradeName || null, panVatNumber: b.panVatNumber || null, email: b.email, phone: b.phone || null, address: b.address || null, city: b.city || null, website: b.website || null, licenceNumber: b.licenceNumber || null, contactName: b.contactName || b.admin?.fullName || null, contactPhone: b.contactPhone || null, status: 'APPROVED', registeredVia: 'OPS', submittedAt: new Date().toISOString(), approvedAt: new Date().toISOString(), parentAgencyId: null, accountType: b.accountType ?? 'AGENCY', createdAt: new Date().toISOString(), groupId: null };
    w.agencies.push(a);
    w.docs[a.id] = [];
    w.contracts[a.id] = [];
    w.users[a.id] = b.admin ? [{ id: uid(0xa2, 500 + n), email: b.admin.email, fullName: b.admin.fullName, phone: b.admin.phone ?? null, isActive: true, lastLoginAt: null, roles: [ROLE('AGENCY_ADMIN')] }] : [];
    w.history[a.id] = [{ fromStatus: null, toStatus: 'APPROVED', reason: 'Added by Operations', by: STAFF, createdAt: a.createdAt }];
    if (a.accountType === 'CORPORATE') (w.corporateInvoices[a.id] = []), (w.trips[a.id] = []);
    return { agency: a };
  }],
  ['GET', /^\/agencies\/([\w-]+)$/, (w, m) => {
    const a = agency(w, m[1]);
    return {
      agency: { ...a, parentCode: a.parentAgencyId ? agency(w, a.parentAgencyId).code : null },
      users: w.users[a.id] ?? [],
      history: w.history[a.id] ?? [],
      subAgents: children(w, a.id).map((c) => ({ id: c.id, code: c.code, legalName: c.legalName, status: c.status })),
      hierarchy: hierarchy(w, a),
      documents: w.docs[a.id] ?? [],
      contracts: (w.contracts[a.id] ?? []).map(contractView),
      approvalBlockers: blockers(w, a),
    };
  }],
  ['PATCH', /^\/agencies\/([\w-]+)$/, (w, m, _q, b) => {
    const a = agency(w, m[1]);
    Object.assign(a, b);
    return { agency: a };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/status$/, (w, m, _q, b) => {
    const a = agency(w, m[1]);
    const to = b.status as AgencyStatus;
    if (!AGENCY_TRANSITIONS[a.status].includes(to)) throw new MockError(409, 'CONFLICT', 'That change is not possible from the agency’s current status.');
    if (to === 'APPROVED' && blockers(w, a).length) throw new MockError(422, 'VALIDATION_ERROR', blockers(w, a).join(' '));
    w.history[a.id] = [...(w.history[a.id] ?? []), { fromStatus: a.status, toStatus: to, reason: b.reason || null, by: STAFF, createdAt: new Date().toISOString() }];
    a.status = to;
    if (to === 'APPROVED') a.approvedAt = new Date().toISOString();
    return { agency: a };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/users$/, (w, m, _q, b) => {
    const a = agency(w, m[1]);
    const u: User = { id: uid(0xa2, 900 + next(w)), email: b.email, fullName: b.fullName, phone: b.phone ?? null, isActive: true, lastLoginAt: null, roles: (b.roles ?? ['AGENCY_BOOKER']).map(ROLE) };
    w.users[a.id] = [...(w.users[a.id] ?? []), u];
    return { id: u.id };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/documents\/([\w-]+)\/review$/, (w, m, _q, b) => {
    const d = (w.docs[m[1]] ?? []).find((x) => x.id === m[2]);
    if (!d) throw new MockError(404, 'NOT_FOUND', 'Document not found');
    Object.assign(d, { status: b.decision === 'ACCEPT' || b.decision === 'ACCEPTED' ? 'ACCEPTED' : 'REJECTED', reason: b.reason || null, reviewedAt: new Date().toISOString(), reviewedByName: STAFF });
    return { document: d };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/documents$/, (w, m, q, b) => {
    const file = b instanceof Blob ? b : null;
    const d: Doc = { id: uid(0xd2, next(w)), kind: q.get('kind') ?? 'OTHER', fileName: (b as any)?.__name ?? 'document.pdf', contentType: file?.type || 'application/pdf', size: file?.size ?? 120_000, status: 'ACCEPTED', reason: null, createdAt: new Date().toISOString(), reviewedAt: new Date().toISOString(), reviewedByName: STAFF, uploadedBy: 'YatraHyve' };
    w.docs[m[1]] = [...(w.docs[m[1]] ?? []), d];
    return { document: d };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/contracts$/, (w, m, _q, b) => {
    const c: Contract = { id: uid(0xc7, 2000 + next(w)), kind: b.kind, title: b.title, reference: b.reference ?? null, startsOn: b.startsOn, endsOn: b.endsOn ?? null, notes: b.notes ?? null, file: null, terminatedAt: null, terminatedReason: null, createdByName: STAFF, createdAt: new Date().toISOString() };
    w.contracts[m[1]] = [...(w.contracts[m[1]] ?? []), c];
    return { contract: contractView(c) };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/contracts\/([\w-]+)\/file$/, (w, m, _q, b) => {
    const c = (w.contracts[m[1]] ?? []).find((x) => x.id === m[2]);
    if (!c) throw new MockError(404, 'NOT_FOUND', 'Contract not found');
    c.file = { fileName: (b as any)?.__name ?? 'signed-contract.pdf', contentType: (b as Blob)?.type || 'application/pdf', size: (b as Blob)?.size ?? 300_000 };
    return { contract: contractView(c) };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/contracts\/([\w-]+)\/terminate$/, (w, m, _q, b) => {
    const c = (w.contracts[m[1]] ?? []).find((x) => x.id === m[2]);
    if (!c) throw new MockError(404, 'NOT_FOUND', 'Contract not found');
    Object.assign(c, { terminatedAt: new Date().toISOString(), terminatedReason: b.reason });
    return { contract: contractView(c) };
  }],

  /* hierarchy (5.6, 7.5) */
  ['GET', /^\/agency-groups$/, (w) => ({ groups: groupsView(w) })],
  ['POST', /^\/agency-groups$/, (w, _m, _q, b) => {
    const g: Group = { id: uid(0x6a, next(w)), code: b.code, name: b.name, description: b.description ?? null, maxDepth: b.maxDepth, updatedAt: new Date().toISOString() };
    w.groups.push(g);
    return { group: groupsView(w).find((x) => x.id === g.id) };
  }],
  ['PUT', /^\/agency-groups\/([\w-]+)$/, (w, m, _q, b) => {
    const g = w.groups.find((x) => x.id === m[1]);
    if (!g) throw new MockError(404, 'NOT_FOUND', 'Group not found');
    Object.assign(g, { code: b.code ?? g.code, name: b.name ?? g.name, description: b.description ?? null, maxDepth: b.maxDepth ?? g.maxDepth, updatedAt: new Date().toISOString() });
    return { group: groupsView(w).find((x) => x.id === g.id) };
  }],
  ['PUT', /^\/agencies\/([\w-]+)\/group$/, (w, m, _q, b) => {
    const a = agency(w, m[1]);
    a.groupId = b.groupId;
    return { hierarchy: hierarchy(w, a) };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/move$/, (w, m, _q, b) => {
    const a = agency(w, m[1]);
    a.parentAgencyId = b.parentAgencyId;
    a.registeredVia = b.parentAgencyId ? 'PARENT' : a.registeredVia === 'PARENT' ? 'OPS' : a.registeredVia;
    if (b.parentAgencyId) w.subAgentMeta[a.id] ??= { balance: 0, creditLimit: 0, commissionSharePercent: 60 };
    return { hierarchy: hierarchy(w, a) };
  }],
  ['GET', /^\/agencies\/([\w-]+)\/branch$/, (w, m, q): BranchReport => {
    const a = agency(w, m[1]);
    const from = q.get('from') ?? P.addDays(today(), -29);
    const to = q.get('to') ?? today();
    const perfOf = (i: number) => ({ bookings: 24 - i * 6, ticketed: 21 - i * 5, cancelled: 1 + i, sales: (24 - i * 6) * 5400, commission: r0((24 - i * 6) * 5400 * 0.03), parentShare: r0((24 - i * 6) * 5400 * 0.03 * 0.4) });
    const rows = children(w, a.id).map((c, i) => ({ id: c.id, code: c.code, name: nameOf(c), status: c.status, level: 1, parent: { id: a.id, code: a.code }, balance: w.subAgentMeta[c.id]?.balance ?? 0, creditLimit: w.subAgentMeta[c.id]?.creditLimit ?? 0, performance: c.status === 'SUSPENDED' ? { bookings: 0, ticketed: 0, cancelled: 0, sales: 0, commission: 0, parentShare: 0 } : perfOf(i) }));
    const add = (x: any, y: any) => ({ bookings: x.bookings + y.bookings, ticketed: x.ticketed + y.ticketed, cancelled: x.cancelled + y.cancelled, sales: x.sales + y.sales, commission: x.commission + y.commission, parentShare: x.parentShare + y.parentShare });
    const zero = { bookings: 0, ticketed: 0, cancelled: 0, sales: 0, commission: 0, parentShare: 0 };
    const branchTotals = rows.reduce((t, r) => add(t, r.performance), zero);
    return { from, to, rows, branchTotals, totals: add(branchTotals, { bookings: 62, ticketed: 55, cancelled: 3, sales: 348_200, commission: 10_446, parentShare: 0 }) } as BranchReport;
  }],
  ['GET', /^\/agencies\/([\w-]+)\/branch\/statement$/, (w, m, q) => {
    const a = agency(w, m[1]);
    const from = q.get('from') ?? P.addDays(today(), -29);
    const to = q.get('to') ?? today();
    const list = [a, ...children(w, a.id)];
    const agencies = list.map((x, i) => {
      const closing = i === 0 ? 182_450 : w.subAgentMeta[x.id]?.balance ?? 0;
      const credits = i === 0 ? 250_000 : 15_000 * i;
      const debits = i === 0 ? 214_800 : 11_200 * i;
      return { id: x.id, code: x.code, name: nameOf(x), level: i === 0 ? 0 : 1, opening: closing - credits + debits, credits, debits, closing };
    });
    const sum = (k: 'opening' | 'credits' | 'debits' | 'closing') => agencies.reduce((n, x) => n + x[k], 0);
    const entries = agencies.flatMap((x, i) => [
      { at: iso((3 + i) * D), agencyCode: x.code, reference: `JV-${x.code}-${101 + i}`, kind: 'BOOKING_DEBIT', description: 'Flight booking KTM → PKR', amount: -7300, internal: false },
      { at: iso((6 + i) * D), agencyCode: x.code, reference: `JV-${x.code}-${88 + i}`, kind: i === 0 ? 'TOPUP' : 'WALLET_TRANSFER', description: i === 0 ? 'Wallet top-up (bank transfer)' : `Transfer from ${a.code}`, amount: i === 0 ? 150_000 : 15_000, internal: i !== 0 },
    ]);
    const statement = { from, to, agencies, combined: { opening: sum('opening'), credits: sum('credits'), debits: sum('debits'), closing: sum('closing'), internal: 30_000 }, entries, truncated: false };
    if (q.get('format') === 'csv') return csv([['Date', 'Agency', 'Reference', 'Kind', 'Description', 'Amount', 'Internal'], ...entries.map((e) => [e.at.slice(0, 10), e.agencyCode, e.reference, e.kind, e.description, e.amount, e.internal ? 'yes' : 'no'])], `branch-statement-${a.code}-${from}-to-${to}.csv`);
    return { statement };
  }],

  /* company accounts (7.7) */
  ['GET', /^\/agencies\/([\w-]+)\/corporate$/, (w, m) => {
    const a = agency(w, m[1]);
    if (a.accountType !== 'CORPORATE') throw new MockError(404, 'NOT_FOUND', 'Not a company account');
    const d = new Date();
    const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    return { employees: a.code === 'AG00142' ? 9 : 0, invoices: w.corporateInvoices[a.id] ?? [], trips: (w.trips[a.id] ?? []).slice(0, 20), previousPeriod: prev };
  }],
  ['POST', /^\/agencies\/([\w-]+)\/corporate\/invoices$/, (w, m, _q, b) => {
    const list = (w.corporateInvoices[m[1]] ??= []);
    const found = list.find((i) => i.period === b.period);
    if (found) return { created: false, invoice: found };
    const invoice = { id: uid(0xc9, next(w)), number: `YH/CI/${b.period.replace('-', '')}/${String(list.length + 4).padStart(3, '0')}`, period: b.period, issuedAt: new Date().toISOString(), dueDate: P.addDays(today(), 30), total: 0, lineCount: 0 };
    list.unshift(invoice);
    return { created: true, invoice };
  }],

  /* agency markup limits (5.4) */
  ['GET', /^\/pricing\/markup-limits$/, (w) => limitsView(w)],
  ['PUT', /^\/pricing\/markup-limits$/, (w, _m, _q, b) => {
    const p = b.productType as AgencyMarkupProduct;
    if (b.limit && b.limit.minAmount > b.limit.maxAmount) throw new MockError(422, 'VALIDATION_ERROR', 'The lowest markup cannot be more than the highest.');
    if (b.agencyId) {
      w.limits.overrides = w.limits.overrides.filter((o) => !(o.agencyId === b.agencyId && o.productType === p));
      if (b.limit) w.limits.overrides.push({ agencyId: b.agencyId, productType: p, ...b.limit, updatedAt: new Date().toISOString() });
    } else if (b.limit) w.limits.defaults[p] = b.limit;
    else delete w.limits.defaults[p];
    return { limit: limitsFor(w, b.agencyId ?? null).find((l) => l.productType === p), ...limitsView(w) };
  }],
  ['GET', /^\/pricing\/agencies\/([\w-]+)\/markups$/, (w, m) => {
    const markups = m[1] === w.agencies[0].id ? w.owner.markups : [];
    const limits = limitsFor(w, m[1]);
    const outsideLimits = markups.filter((x) => x.calc === 'FIXED' && x.active && (x.value > (limits.find((l) => l.productType === x.productType)?.maxAmount ?? Infinity))).map((x) => x.id);
    return { markups, limits, outsideLimits };
  }],

  /* markets (7.2) */
  ['GET', /^\/markets$/, (w) => ({ markets: w.markets })],
  ['POST', /^\/markets$/, (w, _m, _q, b) => {
    if (w.markets.some((x) => x.code === b.code)) throw new MockError(409, 'CONFLICT', 'That market already exists.');
    const market: MarketAdminView = { ...b, isDefault: false, sortOrder: w.markets.length, updatedAt: new Date().toISOString(), updatedByName: STAFF, currenciesWithoutRate: [] };
    w.markets.push(market);
    return { market };
  }],
  ['PUT', /^\/markets\/([A-Z]{2})$/, (w, m, _q, b) => {
    const market = w.markets.find((x) => x.code === m[1]);
    if (!market) throw new MockError(404, 'NOT_FOUND', 'Market not found');
    if (b.expectedUpdatedAt && b.expectedUpdatedAt !== market.updatedAt) throw new MockError(409, 'CONFLICT', 'Someone else changed this market. Reload and try again.');
    const { expectedUpdatedAt: _x, ...rest } = b;
    if (market.isDefault && rest.active === false) throw new MockError(422, 'VALIDATION_ERROR', 'The default market cannot be switched off.');
    Object.assign(market, rest, { updatedAt: new Date().toISOString(), updatedByName: STAFF });
    return { market };
  }],

  /* tours (6.x) */
  ['GET', /^\/tours\/packages$/, (w, _m, q) => ({ packages: w.packages.filter((p) => !q.get('status') || p.status === q.get('status')).map((p) => pkgView(w, p.id).package) })],
  ['POST', /^\/tours\/packages$/, (w, _m, _q, b) => {
    const p: TourPackageAdmin = { ...b, id: uid(0x70, 100 + next(w)), status: 'DRAFT', sample: true, upcomingDepartures: 0, hasContent: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    w.packages.push(p);
    return pkgView(w, p.id);
  }],
  ['GET', /^\/tours\/packages\/([\w-]+)$/, (w, m, q) => pkgView(w, m[1], q.get('past') === '1')],
  ['PUT', /^\/tours\/packages\/([\w-]+)$/, (w, m, _q, b) => {
    const p = pkgView(w, m[1]).package;
    Object.assign(w.packages.find((x) => x.id === p.id)!, b, { updatedAt: new Date().toISOString() });
    return pkgView(w, m[1]);
  }],
  ['PUT', /^\/tours\/packages\/([\w-]+)\/status$/, (w, m, _q, b) => {
    const p = w.packages.find((x) => x.id === m[1]);
    if (!p) throw new MockError(404, 'NOT_FOUND', 'Tour not found');
    p.status = b.status;
    return pkgView(w, m[1]);
  }],
  ['POST', /^\/tours\/packages\/([\w-]+)\/departures$/, (w, m, _q, b) => {
    const d: TourDepartureAdmin = { ...b, id: `${m[1].slice(-4)}-N${next(w)}`, packageId: m[1], status: 'OPEN', confirmed: 0, held: 0, placesLeft: b.capacity, bookings: 0 };
    w.departures.push(d);
    return { departure: d };
  }],
  ['PUT', /^\/tours\/departures\/([\w-]+)\/status$/, (w, m, _q, b) => {
    const d = w.departures.find((x) => x.id === m[1]);
    if (!d) throw new MockError(404, 'NOT_FOUND', 'Departure not found');
    d.status = b.status;
    return { departure: d };
  }],
  ['PUT', /^\/tours\/departures\/([\w-]+)$/, (w, m, _q, b) => {
    const d = w.departures.find((x) => x.id === m[1]);
    if (!d) throw new MockError(404, 'NOT_FOUND', 'Departure not found');
    Object.assign(d, b, { placesLeft: b.capacity - d.confirmed - d.held });
    return { departure: d };
  }],
  ['GET', /^\/tours\/departures\/([\w-]+)\/manifest$/, (w, m) => {
    const d = w.departures.find((x) => x.id === m[1]);
    if (!d) throw new MockError(404, 'NOT_FOUND', 'Departure not found');
    const names = [['Aasha Gurung', 'aasha.gurung@example.test', '9841234501'], ['Bikash Shrestha', 'bikash.s@example.test', '9851023344'], ['Emma Clarke', 'emma.clarke@example.test', '+44 7700 900123'], ['Ramesh Thapa', 'ramesh.thapa@example.test', '9802211456']];
    const bookings = Array.from({ length: d.bookings }, (_, i) => {
      const [name, email, phone] = names[i % names.length];
      return { reference: `YHT${(d.id.length * 7919 + i * 131).toString(36).toUpperCase().padStart(5, '0').slice(-5)}`, status: i === 0 && d.held ? 'PAYMENT_PENDING' : 'TICKETED', statusLabel: i === 0 && d.held ? 'Awaiting payment' : 'Booking confirmed', channel: i % 3 === 2 ? 'B2B' : 'WEB', contact: { name, email, phone }, guide: i % 2 === 0, confirmation: i === 0 && d.held ? null : `TOUR-${4100 + i}`, travellers: [{ name, type: 'ADULT', age: 30 + i, nationality: name === 'Emma Clarke' ? 'GB' : 'NP' }, ...(i % 2 ? [{ name: `${name.split(' ')[0]}’s companion`, type: 'ADULT', age: 28, nationality: 'NP' }] : [])] };
    });
    return { departure: d, bookings };
  }],

  /* rentals (6.x) */
  ['GET', /^\/rentals\/partners$/, (w) => ({ partners: w.partners, places: RENTAL_PLACES })],
  ['POST', /^\/rentals\/partners$/, (w, _m, _q, b) => {
    const id = uid(0x7c, 100 + next(w));
    const partner: RentalPartnerAdmin = { ...b, id, status: 'ACTIVE', sample: true, upcomingBookings: 0, updatedAt: new Date().toISOString(), fleet: (b.fleet ?? []).map((f: any, i: number) => ({ ...f, id: `${id}-F${i}`, upcoming: 0 })) };
    w.partners.push(partner);
    return { partner };
  }],
  ['GET', /^\/rentals\/partners\/([\w-]+)$/, (w, m) => ({ partner: w.partners.find((p) => p.id === m[1]), places: RENTAL_PLACES })],
  ['PUT', /^\/rentals\/partners\/([\w-]+)\/status$/, (w, m, _q, b) => {
    const partner = w.partners.find((p) => p.id === m[1]);
    if (!partner) throw new MockError(404, 'NOT_FOUND', 'Partner not found');
    partner.status = b.status;
    return { partner };
  }],
  ['PUT', /^\/rentals\/partners\/([\w-]+)$/, (w, m, _q, b) => {
    const partner = w.partners.find((p) => p.id === m[1]);
    if (!partner) throw new MockError(404, 'NOT_FOUND', 'Partner not found');
    Object.assign(partner, b, { fleet: (b.fleet ?? partner.fleet).map((f: any, i: number) => ({ ...f, id: partner.fleet[i]?.id ?? `${partner.id}-F${i}`, upcoming: partner.fleet[i]?.upcoming ?? 0 })), updatedAt: new Date().toISOString() });
    return { partner };
  }],
  ['GET', /^\/rentals\/manifest$/, (w, _m, q) => {
    const from = q.get('from') ?? today();
    const to = q.get('to') ?? P.addDays(today(), 14);
    const people = [['Sujan Karki', '9841098765'], ['Laxmi Tamang', '9803344556'], ['David Müller', '+49 151 2345 6789'], ['Kabita Rai', '9818765432'], ['Hari Poudel', '9856012345']];
    const trips = [['KTM-AIRPORT', 'Tribhuvan International Airport', 'THAMEL', 'Thamel, Kathmandu', 'TRANSFER', 'SEDAN', 'QR 652'], ['KTM', 'Kathmandu', 'PKR', 'Pokhara', 'HIRE', 'SUV', null], ['PKR-AIRPORT', 'Pokhara Airport', 'PKR-LAKESIDE', 'Lakeside, Pokhara', 'TRANSFER', 'VAN', 'U4 603'], ['KTM', 'Kathmandu', 'CHITWAN', 'Sauraha, Chitwan', 'HIRE', 'SUV', null], ['KTM', 'Kathmandu', 'NAGARKOT', 'Nagarkot', 'HIRE', 'MINIBUS', null]] as const;
    const rows: RentalManifestRow[] = trips.map((t, i) => {
      const reference = `YHR${(7741 + i * 389).toString(36).toUpperCase()}`;
      const pickupDate = P.addDays(today(), i * 2 + 1);
      const category = t[5] as RentalCategory;
      return { reference, partnerName: P.RENTAL_RATES[category].partner, vehicle: RENTAL_CATEGORY_DEFAULTS[category].vehicle, pickupAddress: t[1], flightNumber: t[6], sample: true, testInventory: true, status: i === 4 ? 'PAYMENT_PENDING' : 'TICKETED', statusLabel: i === 4 ? 'Awaiting payment' : 'Vehicle confirmed', category, kind: t[4], pickupDate, pickupTime: ['09:30', '07:00', '14:15', '06:30', '08:00'][i], endDate: t[4] === 'HIRE' ? P.addDays(pickupDate, 2 + (i % 2)) : pickupDate, pickup: t[1], dropoff: t[3], leadTraveller: people[i][0], phone: people[i][1], passengers: [2, 4, 6, 3, 12][i], driver: w.drivers[reference] ?? (i === 0 ? { name: 'Shyam Bahadur Lama', phone: '9841556677', vehicleNumber: 'Ba 3 Cha 4521' } : null) };
    });
    return { rows: rows.filter((r) => r.pickupDate >= from && r.pickupDate <= to) };
  }],
  ['PUT', /^\/rentals\/bookings\/(\w+)\/driver$/, (w, m, _q, b) => {
    w.drivers[m[1]] = { name: b.name || null, phone: b.phone || null, vehicleNumber: b.vehicleNumber || null };
    return { driver: w.drivers[m[1]] };
  }],

  /* distribution (7.6) */
  ['GET', /^\/distribution\/agreements$/, (w, _m, q) => ({ agreements: w.agreements.filter((a) => (!q.get('status') || a.status === q.get('status')) && (!q.get('q') || `${a.code} ${a.agency.name} ${a.agency.code}`.toLowerCase().includes(q.get('q')!.toLowerCase()))) })],
  ['GET', /^\/distribution\/inventory$/, (w) => ({
    departures: w.departures.filter((d) => d.status === 'OPEN').slice(0, 24).map((d) => {
      const p = w.packages.find((x) => x.id === d.packageId)!;
      return { id: d.id, date: d.departureDate, startTime: d.startTime, capacity: d.capacity, code: p.code, title: p.title };
    }),
    fleets: w.partners.filter((p) => p.status === 'ACTIVE').flatMap((p) => p.fleet.map((f) => ({ id: f.id, category: f.category, vehicle: f.vehicle, vehicles: f.vehicles, partner: p.name }))),
  })],
  ['GET', /^\/distribution\/sales$/, (w, _m, q) => {
    const from = q.get('from') ?? P.addDays(today(), -29);
    const to = q.get('to') ?? today();
    const rows = w.agreements.filter((a) => a.activatedAt).flatMap((a, i) =>
      a.rates.map((r, j) => {
        const bookings = (a.status === 'ACTIVE' ? 14 : 3) - j * 5 - i;
        const netSales = bookings * (r.productType === 'TOUR' ? 21_400 : 14_800);
        const operatorCost = r0(netSales / (1 + r.marginPercent / 100));
        return { agreementId: a.id, code: a.code, agency: a.agency, productType: r.productType, bookings, confirmed: bookings - 1, cancelled: 1, netSales, operatorCost, margin: netSales - operatorCost, travellersOrVehicles: r.productType === 'TOUR' ? bookings * 2 : bookings };
      }),
    );
    if (q.get('format') === 'csv') return csv([['Agreement', 'Agency', 'Product', 'Bookings', 'Confirmed', 'Cancelled', 'Net sales', 'Operator cost', 'Margin'], ...rows.map((r) => [r.code, `${r.agency.code} ${r.agency.name}`, r.productType, r.bookings, r.confirmed, r.cancelled, r.netSales, r.operatorCost, r.margin])], `distribution-sales-${from}-to-${to}.csv`);
    return { from, to, rows };
  }],
  ['POST', /^\/distribution\/agreements$/, (w, _m, _q, b) => {
    const a = agency(w, b.agencyId);
    if (w.agreements.some((x) => x.agency.id === a.id && ['DRAFT', 'ACTIVE', 'SUSPENDED'].includes(x.status))) throw new MockError(409, 'CONFLICT', 'This agency already has an agreement.');
    const n = next(w);
    const g: DistributionAgreementView = { id: uid(0xda, 100 + n), code: `DA-2082-${String(20 + n).padStart(3, '0')}`, agency: ref(a), status: 'DRAFT', rates: b.rates, validFrom: b.validFrom, validTo: b.validTo ?? null, notes: b.notes ?? null, statusReason: null, inForce: false, createdBy: STAFF, updatedBy: STAFF, activatedBy: null, activatedAt: null, version: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    w.agreements.unshift(g);
    w.allotments[g.id] = { tours: [], rentals: [] };
    return { agreement: g };
  }],
  ['GET', /^\/distribution\/agreements\/([\w-]+)$/, (w, m) => ({ agreement: agreement(w, m[1]), allotments: w.allotments[m[1]] ?? { tours: [], rentals: [] } })],
  ['PUT', /^\/distribution\/agreements\/([\w-]+)$/, (w, m, _q, b) => {
    const g = agreement(w, m[1]);
    if (b.version !== undefined && b.version !== g.version) throw new MockError(409, 'CONFLICT', 'Someone else changed this agreement. Reload and try again.');
    Object.assign(g, { rates: b.rates ?? g.rates, validFrom: b.validFrom ?? g.validFrom, validTo: b.validTo ?? null, notes: b.notes ?? null, updatedBy: STAFF, updatedAt: new Date().toISOString(), version: g.version + 1 });
    return { agreement: g };
  }],
  ['POST', /^\/distribution\/agreements\/([\w-]+)\/(activate|suspend|end)$/, (w, m, _q, b) => {
    const g = agreement(w, m[1]);
    if (m[2] === 'activate') {
      if (g.createdBy === STAFF && g.updatedBy === STAFF) throw new MockError(403, 'FOUR_EYES', 'Someone other than the person who last changed it must activate the agreement.');
      Object.assign(g, { status: 'ACTIVE', inForce: g.validFrom <= today(), activatedBy: STAFF, activatedAt: new Date().toISOString(), statusReason: null });
    } else Object.assign(g, { status: m[2] === 'suspend' ? 'SUSPENDED' : 'ENDED', inForce: false, statusReason: b.reason ?? null });
    g.updatedAt = new Date().toISOString();
    return { agreement: g };
  }],
  ['POST', /^\/distribution\/agreements\/([\w-]+)\/allotments\/tours$/, (w, m, _q, b) => {
    const d = w.departures.find((x) => x.id === b.departureId);
    if (!d) throw new MockError(404, 'NOT_FOUND', 'Departure not found');
    const p = w.packages.find((x) => x.id === d.packageId)!;
    const releaseDate = P.addDays(d.departureDate, -Number(b.releaseDays));
    (w.allotments[m[1]] ??= { tours: [], rentals: [] }).tours.push({ id: uid(0xfc, 100 + next(w)), departureId: d.id, packageCode: p.code, packageTitle: p.title, departureDate: d.departureDate, startTime: d.startTime, places: b.places, used: 0, releaseDays: b.releaseDays, releaseDate, released: releaseDate < today() });
    return { allotments: w.allotments[m[1]] };
  }],
  ['POST', /^\/distribution\/agreements\/([\w-]+)\/allotments\/rentals$/, (w, m, _q, b) => {
    const p = w.partners.find((x) => x.fleet.some((f) => f.id === b.fleetId));
    const f = p?.fleet.find((x) => x.id === b.fleetId);
    if (!p || !f) throw new MockError(404, 'NOT_FOUND', 'Vehicle type not found');
    (w.allotments[m[1]] ??= { tours: [], rentals: [] }).rentals.push({ id: uid(0xfd, 100 + next(w)), fleetId: f.id, partnerName: p.name, category: f.category, vehicle: f.vehicle, startDate: b.startDate, endDate: b.endDate, vehicles: b.vehicles, used: 0, releaseDays: b.releaseDays });
    return { allotments: w.allotments[m[1]] };
  }],
  ['POST', /^\/distribution\/agreements\/([\w-]+)\/allotments\/(tours|rentals)\/([\w-]+)\/delete$/, (w, m) => {
    const a = (w.allotments[m[1]] ??= { tours: [], rentals: [] });
    a[m[2] as 'tours' | 'rentals'] = a[m[2] as 'tours' | 'rentals'].filter((x: any) => x.id !== m[3]);
    return { allotments: a };
  }],
  ['PUT', /^\/distribution\/agreements\/([\w-]+)\/allotments\/(tours|rentals)\/([\w-]+)$/, (w, m, _q, b) => {
    const a = (w.allotments[m[1]] ??= { tours: [], rentals: [] });
    const x = a[m[2] as 'tours' | 'rentals'].find((y: any) => y.id === m[3]);
    if (x) Object.assign(x, b);
    return { allotments: a };
  }],

  /* storefronts (7.6) */
  ['GET', /^\/storefronts$/, (w, _m, q) => ({ storefronts: w.storefronts.filter((s) => !q.get('status') || s.status === q.get('status')).map((s) => ({ id: s.id, agency: { id: s.agency.id, code: s.agency.code, name: s.agency.name }, displayName: (s.brand as any).displayName ?? s.agency.name, status: s.status, subdomain: s.subdomain, customDomain: s.customDomain, domainVerified: !!s.domainVerification?.verifiedAt, submittedAt: s.submittedAt, updatedAt: s.updatedAt })) })],
  ['GET', /^\/storefronts\/([\w-]+)$/, (w, m) => {
    const { history, ...storefront } = shop(w, m[1]);
    return { storefront, history };
  }],
  ['POST', /^\/storefronts\/([\w-]+)\/review$/, (w, m, _q, b) => {
    const s = shop(w, m[1]);
    const to = ({ approve: 'ACTIVE', reject: 'REJECTED', suspend: 'SUSPENDED', reinstate: 'ACTIVE' } as Record<string, StorefrontView['status']>)[b.action];
    if (!to) throw new MockError(422, 'VALIDATION_ERROR', 'Unknown review action');
    s.history.push({ from: s.status, to, by: STAFF, byStaff: true, note: b.note ?? null, at: new Date().toISOString() });
    Object.assign(s, { status: to, reviewedAt: new Date().toISOString(), reviewedBy: STAFF, reviewNote: b.note ?? null });
    const { history, ...storefront } = s;
    return { storefront, history };
  }],
  ['GET', /^\/storefronts\/([\w-]+)\/sales$/, (w, m, q) => {
    const s = shop(w, m[1]);
    const live = s.status === 'ACTIVE';
    const rows = live
      ? [['YHS7KQ2', 'TOUR', 'Kabita Rai', 18_900, 1200], ['YHS8M1D', 'FLIGHT', 'Nabin Thapa', 7300, 300], ['YHS9P0A', 'HOTEL', 'Emma Clarke', 13_800, 800], ['YHSA4XR', 'RENTAL', 'Sujan Karki', 9800, 500], ['YHSB2LT', 'FLIGHT', 'Pooja Shrestha', 4300, 300]].map(([reference, productType, contactName, total, markup], i) => {
          const commission = r0(Number(total) * 0.04);
          return { id: uid(0xfb, i + 1), reference: String(reference), productType: String(productType), status: i === 4 ? 'CANCELLED' : 'TICKETED', createdAt: iso((i * 4 + 1) * D), contactName: String(contactName), totalAmount: Number(total) + Number(markup), agencyMarkup: Number(markup), commission, earnings: Number(markup) + commission, credited: i !== 4 };
        })
      : [];
    if (q.get('format') === 'csv') return csv([['Reference', 'Product', 'Status', 'Booked', 'Customer', 'Paid', 'Markup', 'Commission', 'Earnings', 'Credited'], ...rows.map((x) => [x.reference, x.productType, x.status, x.createdAt, x.contactName, x.totalAmount, x.agencyMarkup, x.commission, x.earnings, x.credited ? 'yes' : 'no'])], `storefront-sales-${P.addDays(today(), -29)}.csv`);
    return { from: P.addDays(today(), -29), to: today(), bookings: rows.length, issued: rows.filter((r) => r.credited).length, cancelled: rows.filter((r) => !r.credited).length, sales: rows.reduce((n, r) => n + r.totalAmount, 0), earnings: rows.filter((r) => r.credited).reduce((n, r) => n + r.earnings, 0), rows };
  }],

  /* API clients (7.4) */
  ['GET', /^\/api-clients$/, (w, _m, q) => ({
    clients: w.clients
      .filter((c) => (!q.get('status') || c.status === q.get('status')) && (!q.get('q') || `${c.name} ${agency(w, c.agencyId).code} ${nameOf(agency(w, c.agencyId))}`.toLowerCase().includes(q.get('q')!.toLowerCase())))
      .map(({ agencyId, ...c }) => ({ ...c, agency: ref(agency(w, agencyId)), callsLast24h: (w.calls[c.id] ?? []).filter((x) => Date.now() - Date.parse(x.createdAt) < D).length })),
  })],
  ['GET', /^\/api-clients\/([\w-]+)\/calls$/, (w, m, q) => {
    const items = (w.calls[m[1]] ?? []).filter((c) => q.get('failed') !== 'true' || c.status >= 400);
    const page = Number(q.get('page') ?? 1);
    return { items: items.slice((page - 1) * 20, page * 20), total: items.length, page, pageSize: 20 };
  }],
  ['POST', /^\/api-clients\/([\w-]+)\/(suspend|reinstate)$/, (w, m, _q, b) => {
    const c = w.clients.find((x) => x.id === m[1]);
    if (!c) throw new MockError(404, 'NOT_FOUND', 'API client not found');
    if (m[2] === 'suspend') Object.assign(c, { status: 'SUSPENDED', suspendedReason: b.reason, suspendedAt: new Date().toISOString() });
    else Object.assign(c, { status: 'ACTIVE', suspendedReason: null, suspendedAt: null });
    const { agencyId: _a, ...client } = c;
    return { client };
  }],

  /* analytics (7.8) */
  ['GET', /^\/analytics\/funnel$/, (_w, _m, q) => funnelReport(q)],
  ['GET', /^\/analytics\/suppliers$/, (_w, _m, q) => ({ period: days(q), suppliers: supplierRows(q) })],
  ['GET', /^\/analytics\/margins$/, (w, _m, q) => marginsReport(w, q)],
  ['GET', /^\/analytics\/agencies$/, (w, _m, q) => ({ period: days(q), agencies: agencyPerformance(w, q) })],
  ['GET', /^\/analytics\/export$/, (w, _m, q) => exportCsv(w, q.get('kind') ?? 'funnel.products', q)],
  ['GET', /^\/analytics\/reports$/, (w) => ({ reports: w.reports, recipients: [{ email: 'pratik@yatrahyve.test', name: STAFF }, { email: 'anjali@yatrahyve.test', name: 'Anjali Shrestha' }, { email: 'ops.lead@yatrahyve.test', name: 'Operations lead' }, { email: 'finance@yatrahyve.test', name: 'Finance team' }] })],
  ['POST', /^\/analytics\/reports$/, (w, _m, _q, b) => {
    const r: SavedReportView = { ...b, filters: b.filters ?? {}, id: uid(0x5e, 100 + next(w)), createdBy: STAFF, nextRunAt: b.schedule === 'NONE' ? null : iso(-1 * D), lastRunAt: null, lastStatus: null, lastError: null, createdAt: new Date().toISOString() };
    w.reports.push(r);
    return { report: r };
  }],
  ['PUT', /^\/analytics\/reports\/([\w-]+)$/, (w, m, _q, b) => {
    const r = w.reports.find((x) => x.id === m[1]);
    if (!r) throw new MockError(404, 'NOT_FOUND', 'Report not found');
    Object.assign(r, b, { nextRunAt: b.schedule === 'NONE' ? null : r.nextRunAt ?? iso(-1 * D) });
    return { report: r };
  }],
  ['DELETE', /^\/analytics\/reports\/([\w-]+)$/, (w, m) => ((w.reports = w.reports.filter((x) => x.id !== m[1])), { ok: true })],
  ['GET', /^\/analytics\/reports\/([\w-]+)\/csv$/, (w, m) => {
    const r = w.reports.find((x) => x.id === m[1]);
    if (!r) throw new MockError(404, 'NOT_FOUND', 'Report not found');
    return { ...exportCsv(w, r.kind, new URLSearchParams(r.filters.product ? { product: r.filters.product } : {})), filename: `${r.name}.csv` };
  }],
  ['POST', /^\/analytics\/reports\/([\w-]+)\/send$/, (w, m) => {
    const r = w.reports.find((x) => x.id === m[1]);
    if (!r) throw new MockError(404, 'NOT_FOUND', 'Report not found');
    Object.assign(r, { lastRunAt: new Date().toISOString(), lastStatus: 'SENT', lastError: null });
    return { ok: true, sentTo: r.recipients.length, demo: 'Not emailed: the design preview sends nothing.' };
  }],
];

function groupsView(w: World): AgencyGroupView[] {
  return w.groups.map((g) => {
    const tops = w.agencies.filter((a) => !a.parentAgencyId && a.groupId === g.id);
    return { ...g, agencies: tops.length, deepest: Math.max(0, ...tops.map((a) => heightOf(w, a.id))) };
  });
}
function agreement(w: World, id: string) {
  const g = w.agreements.find((x) => x.id === id);
  if (!g) throw new MockError(404, 'NOT_FOUND', 'Agreement not found');
  return g;
}
function shop(w: World, id: string) {
  const s = w.storefronts.find((x) => x.id === id);
  if (!s) throw new MockError(404, 'NOT_FOUND', 'Storefront not found');
  return s;
}
function exportCsv(w: World, kind: string, q: URLSearchParams) {
  const label = (SAVED_REPORT_KIND_LABELS as Record<string, string>)[kind] ?? kind;
  const file = `yatrahyve-${kind}.csv`;
  if (kind.startsWith('funnel')) {
    const f = funnelReport(q);
    const rows = kind === 'funnel.channels' ? f.channels : kind === 'funnel.routes' ? f.routes : f.products;
    return csv([[label], ['Row', 'Visits', 'Searches', 'Results', 'Offer', 'Checkout', 'Payment', 'Booked', 'Conversion'], ...rows.map((r) => [r.label, r.visits, r.search, r.results, r.offer, r.checkout, r.payment, r.booked, r.conversion === null ? null : (r.conversion * 100).toFixed(1) + '%'])], file);
  }
  if (kind.startsWith('suppliers')) return csv([[label], ['Supplier', 'Product', 'Calls', 'Failures', 'p50 ms', 'p95 ms', 'Bookings', 'Refusals'], ...supplierRows(q).map((r) => [r.name, r.productType, r.calls, r.failures, r.p50Ms, r.p95Ms, r.bookings, r.refusals])], file);
  if (kind.startsWith('margins')) {
    const m = marginsReport(w, q);
    const rows = kind === 'margins.suppliers' ? m.suppliers : kind === 'margins.agencies' ? m.agencies : m.products;
    return csv([[label], ['Row', 'Sold', 'GBV', 'Supplier cost', 'Agency commission', 'Refunds', 'Net revenue'], ...rows.map((r) => [r.label, r.sold, r.gbv, r.supplierCost, r.agencyCommission, r.refundAmount, r.netRevenue])], file);
  }
  return csv([[label], ['Agency', 'Code', 'Bookings', 'Sold', 'GBV', 'Commission'], ...agencyPerformance(w, q).map((r) => [r.name, r.agencyCode, r.bookings, r.sold, r.gbv, r.commission])], file);
}

/* ------------------------------------------------------------- entry points */

function local<T>(method: string, url: string, body: unknown): { hit: true; value: T } | { hit: false } {
  const [path, qs = ''] = url.split('?');
  for (const [m, re, h] of routes) {
    const match = m === method ? path.match(re) : null;
    if (!match) continue;
    const w = store.get();
    try {
      const out = h(w, match, new URLSearchParams(qs), body ?? {});
      store.save();
      return { hit: true, value: structuredClone(out) as T };
    } catch (e) {
      if (e instanceof MockError) throw new ApiError(e.status, e.code, e.message);
      throw e;
    }
  }
  return { hit: false };
}

/** The console's demo transport, as apps/admin/src/api.ts calls it. */
export async function handleAdminDemo<T>(method: string, url: string, body?: unknown): Promise<T> {
  const out = local<T>(method, url, body);
  if (out.hit) {
    await new Promise((r) => setTimeout(r, 160 + Math.random() * 180));
    return out.value;
  }
  return real.handleAdminDemo<T>(method, url, body);
}

/**
 * Raw uploads from the console (agency documents, signed contracts) use fetch('/api/admin/...') directly rather
 * than api(). The transport hands them here; nothing leaves the page.
 */
export function installAdminUploads() {
  registerAdapter('Operations uploads', '/api/admin', [
    [
      'POST',
      /^\/agencies\/[\w-]+\/(documents|contracts\/[\w-]+\/file)$/,
      async (req) => {
        const name = decodeURIComponent(req.headers.get('X-File-Name') ?? 'document.pdf');
        const blob = req.raw instanceof Blob ? req.raw : new Blob([]);
        Object.defineProperty(blob, '__name', { value: name });
        const url = `${req.path}?${req.query}`;
        const out = local<unknown>('POST', url, blob);
        if (!out.hit) throw new MockError(404, 'NOT_IN_PREVIEW', 'This upload has no demo handler.');
        return out.value;
      },
    ],
  ] as Route[]);
}
