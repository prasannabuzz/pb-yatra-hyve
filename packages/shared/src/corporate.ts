/**
 * Corporate travel management (7.7). A company is an account type in YatraHyve Business, not a separate app: an
 * agency record with `accountType = CORPORATE`, its own users, wallet, credit and bookings. A company is served by
 * YatraHyve directly (created by Operations) or by a travel agency, as that agency's sub-account.
 *
 * Employees are the travellers, with their profiles and documents. Travel policies say what they may book; a booking
 * outside the policy needs approval, level by level, before it can be paid. Each trip records the cost centre and
 * purpose. The company books on credit and gets a monthly invoice and statement, with reports per employee,
 * department and cost centre.
 */
import type { OfferingCode } from './products';
import type { Permission } from './permissions';
import type { ProductType } from './booking-status';
import type { CabinClass } from './intl-flights';

export const ACCOUNT_TYPES = ['AGENCY', 'CORPORATE'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = { AGENCY: 'Travel agency', CORPORATE: 'Company' };

/** Portal permissions only a travel agency has, and only a company has. */
export const AGENCY_ONLY_PERMISSIONS = ['b2b.customer.manage', 'b2b.markup.manage', 'b2b.subagent.manage', 'b2b.api.manage', 'b2b.storefront.manage'] as const satisfies readonly Permission[];
export const CORPORATE_ONLY_PERMISSIONS = ['b2b.corporate.manage', 'b2b.trip.approve'] as const satisfies readonly Permission[];

/** Products a price cap can be set for. Hotels are capped per room-night, everything else per traveller. */
export const POLICY_CAP_PRODUCTS = ['FLIGHT', 'BUS', 'HOTEL', 'TOUR', 'INSURANCE', 'RENTAL', 'ESIM'] as const satisfies readonly ProductType[];
export type PolicyCapProduct = (typeof POLICY_CAP_PRODUCTS)[number];

export interface TravelPolicyInput {
  name: string;
  description?: string | null;
  /** What employees on this policy may book. */
  products: OfferingCode[];
  /** Highest cabin on international flights (domestic flights have one cabin). Null: any. */
  maxCabin?: CabinClass | null;
  /** Highest hotel star rating. Null: any. */
  maxHotelStars?: number | null;
  /** Price caps in rupees: per traveller, hotels per room-night. Missing: no cap. */
  priceCaps?: Partial<Record<PolicyCapProduct, number>>;
  /** Book at least this many days before travel. Null: no minimum. */
  minLeadDays?: number | null;
}

export interface TravelPolicyView extends Required<Omit<TravelPolicyInput, 'description'>> {
  id: string;
  description: string | null;
  isDefault: boolean;
  employees: number;
  updatedAt: string;
}

/** Why a booking is outside its policy, in words for the booker and the approver. */
export interface PolicyViolation {
  code: 'PRODUCT' | 'CABIN' | 'HOTEL_STARS' | 'PRICE_CAP' | 'LEAD_TIME';
  message: string;
}

export interface DepartmentView {
  id: string;
  name: string;
  /** Who approves this department's out-of-policy trips at the first level, instead of the company's first level. */
  approver: { id: string; name: string } | null;
  employees: number;
}

export interface CostCentreView {
  id: string;
  code: string;
  name: string;
  active: boolean;
}

export const EMPLOYEE_DOCUMENT_TYPES = ['PASSPORT', 'CITIZENSHIP', 'NATIONAL_ID'] as const;
export type EmployeeDocumentType = (typeof EMPLOYEE_DOCUMENT_TYPES)[number];

export interface EmployeeInput {
  employeeCode?: string | null;
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  dateOfBirth?: string | null;
  nationality: string;
  email?: string | null;
  phone?: string | null;
  departmentId?: string | null;
  costCentreId?: string | null;
  /** Null: the company's default policy. */
  policyId?: string | null;
  documentType?: EmployeeDocumentType | null;
  /** Write-only: stored encrypted, shown as its last four characters. */
  documentNumber?: string | null;
  documentCountry?: string | null;
  documentExpiry?: string | null;
  active?: boolean;
}

export interface EmployeeView {
  id: string;
  employeeCode: string | null;
  title: string;
  firstName: string;
  lastName: string;
  fullName: string;
  gender: 'MALE' | 'FEMALE';
  dateOfBirth: string | null;
  nationality: string;
  email: string | null;
  phone: string | null;
  department: { id: string; name: string } | null;
  costCentre: { id: string; code: string; name: string } | null;
  /** The policy that applies (its own, or the company's default). */
  policy: { id: string; name: string; own: boolean } | null;
  document: { type: EmployeeDocumentType; last4: string; country: string | null; expiry: string | null } | null;
  active: boolean;
  lastTravelledAt: string | null;
}

export interface CorporateSettingsView {
  /** Trip purposes bookers choose from. */
  purposes: string[];
  requirePurpose: boolean;
  requireCostCentre: boolean;
  defaultPolicyId: string | null;
  /** The approval chain: level 1 first. Anyone listed at a level can approve it. */
  approvalLevels: { level: number; approvers: { id: string; name: string }[] }[];
  /** Days after the invoice date that payment is due. */
  paymentTermsDays: number;
}

export const TRIP_APPROVAL_STATUSES = ['IN_POLICY', 'REASON_NEEDED', 'PENDING', 'APPROVED', 'DECLINED'] as const;
export type TripApprovalStatus = (typeof TRIP_APPROVAL_STATUSES)[number];
export const TRIP_APPROVAL_LABEL: Record<TripApprovalStatus, string> = {
  IN_POLICY: 'In policy',
  REASON_NEEDED: 'Reason needed',
  PENDING: 'Waiting for approval',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
};

/** What the booker sends with a company booking. */
export interface TripInput {
  employeeIds: string[];
  costCentreId?: string | null;
  purpose?: string | null;
  /** Why the trip is outside the policy, when it is. */
  reason?: string | null;
}

export interface TripView {
  bookingId: string;
  reference: string;
  productType: string;
  bookingStatus: string;
  totalAmount: number;
  travelDate: string | null;
  employees: { id: string; name: string; department: string | null }[];
  costCentre: { id: string; code: string; name: string } | null;
  purpose: string | null;
  policy: { id: string; name: string } | null;
  violations: PolicyViolation[];
  status: TripApprovalStatus;
  reason: string | null;
  /** The level waiting for a decision, and who can make it. */
  awaiting: { level: number; approvers: { id: string; name: string }[] } | null;
  decisions: { level: number; approved: boolean; by: string; note: string | null; at: string }[];
  bookedBy: string | null;
  createdAt: string;
}

export const CORPORATE_REPORT_GROUPS = ['employee', 'department', 'costCentre', 'purpose'] as const;
export type CorporateReportGroup = (typeof CORPORATE_REPORT_GROUPS)[number];

export interface CorporateReportRow {
  key: string | null;
  name: string;
  trips: number;
  issued: number;
  /** What issued trips cost, less refunds. */
  spend: number;
  outOfPolicy: number;
}

export interface CorporateReport {
  from: string;
  to: string;
  by: CorporateReportGroup;
  rows: CorporateReportRow[];
  totals: Omit<CorporateReportRow, 'key' | 'name'>;
}

export interface CorporateInvoiceLine {
  date: string;
  reference: string;
  productType: string;
  description: string;
  travellers: string;
  department: string | null;
  costCentre: string | null;
  purpose: string | null;
  amount: number;
}

export interface CorporateInvoiceView {
  id: string;
  number: string;
  period: string;
  issuedAt: string;
  dueDate: string;
  total: number;
  lines: CorporateInvoiceLine[];
  byCostCentre: { costCentre: string; amount: number }[];
}

export interface CorporateInvoiceListItem {
  id: string;
  number: string;
  period: string;
  issuedAt: string;
  dueDate: string;
  total: number;
  lineCount: number;
}
