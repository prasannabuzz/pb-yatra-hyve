/**
 * Agency onboarding (5.1): what an agency sends with its application, what Operations checks, and the
 * contracts YatraHyve keeps with an approved agency.
 */
import type { AgencyStatus } from './permissions';

export const AGENCY_STATUS_LABELS: Record<AgencyStatus, string> = {
  PENDING: 'Application in progress',
  UNDER_REVIEW: 'Under review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended',
  INACTIVE: 'Inactive',
};

export const AGENCY_DOCUMENT_KINDS = ['REGISTRATION_CERTIFICATE', 'PAN_VAT_CERTIFICATE', 'TOURISM_LICENCE', 'IATA_CERTIFICATE', 'OWNER_ID', 'OTHER'] as const;
export type AgencyDocumentKind = (typeof AGENCY_DOCUMENT_KINDS)[number];
export const AGENCY_DOCUMENT_LABELS: Record<AgencyDocumentKind, string> = {
  REGISTRATION_CERTIFICATE: 'Company registration certificate',
  PAN_VAT_CERTIFICATE: 'PAN/VAT registration certificate',
  TOURISM_LICENCE: 'Tourism or travel agency licence',
  IATA_CERTIFICATE: 'IATA accreditation',
  OWNER_ID: 'Owner or director’s ID',
  OTHER: 'Other document',
};
/** An application can't be sent, and an agency can't be approved, without these (accepted, for approval). */
export const REQUIRED_AGENCY_DOCUMENTS: readonly AgencyDocumentKind[] = ['REGISTRATION_CERTIFICATE', 'PAN_VAT_CERTIFICATE'];

export const AGENCY_DOCUMENT_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED'] as const;
export type AgencyDocumentStatus = (typeof AGENCY_DOCUMENT_STATUSES)[number];
export const AGENCY_DOCUMENT_STATUS_LABELS: Record<AgencyDocumentStatus, string> = { PENDING: 'Waiting for review', ACCEPTED: 'Accepted', REJECTED: 'Not accepted' };

/** Files agencies and Operations may upload: checked by their content, not their name. */
export const AGENCY_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const AGENCY_FILE_MAX_MB = 10;
/** Most documents an agency can have on file at once (excluding removed ones). */
export const AGENCY_DOCUMENT_LIMIT = 20;

export const AGENCY_CONTRACT_KINDS = ['COMMISSION_AGREEMENT', 'SERVICE_AGREEMENT', 'CREDIT_AGREEMENT', 'NDA', 'OTHER'] as const;
export type AgencyContractKind = (typeof AGENCY_CONTRACT_KINDS)[number];
export const AGENCY_CONTRACT_LABELS: Record<AgencyContractKind, string> = {
  COMMISSION_AGREEMENT: 'Commission agreement',
  SERVICE_AGREEMENT: 'Service agreement',
  CREDIT_AGREEMENT: 'Credit agreement',
  NDA: 'Non-disclosure agreement',
  OTHER: 'Other agreement',
};
export type AgencyContractState = 'UPCOMING' | 'ACTIVE' | 'EXPIRED' | 'TERMINATED';
export const AGENCY_CONTRACT_STATE_LABELS: Record<AgencyContractState, string> = { UPCOMING: 'Not started', ACTIVE: 'In force', EXPIRED: 'Expired', TERMINATED: 'Ended early' };

/** Statuses in which the agency may change its own application. */
export const AGENCY_EDITABLE_STATUSES: readonly AgencyStatus[] = ['PENDING', 'REJECTED'];

export interface AgencyDocumentView {
  id: string;
  kind: AgencyDocumentKind;
  fileName: string;
  contentType: string;
  size: number;
  status: AgencyDocumentStatus;
  reason: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface AgencyHistoryView {
  fromStatus: AgencyStatus | null;
  toStatus: AgencyStatus;
  reason: string | null;
  /** "YatraHyve" for staff changes when shown to the agency; the staff member's name in Operations. */
  by: string | null;
  createdAt: string;
}

/** What the agency sees of its own application in YatraHyve Business. */
export interface AgencyApplicationView {
  agency: {
    id: string;
    code: string;
    legalName: string;
    tradeName: string | null;
    panVatNumber: string | null;
    email: string;
    phone: string | null;
    address: string | null;
    city: string | null;
    website: string | null;
    licenceNumber: string | null;
    contactName: string | null;
    contactPhone: string | null;
    status: AgencyStatus;
    submittedAt: string | null;
    approvedAt: string | null;
    createdAt: string;
  };
  documents: AgencyDocumentView[];
  history: AgencyHistoryView[];
  /** Whether the agency can edit details and documents now. */
  editable: boolean;
  /** Required documents that are missing (or not accepted), so the application can't be sent yet. */
  missing: AgencyDocumentKind[];
  /** The latest reason Operations gave for asking for changes, rejecting or suspending. */
  lastMessage: string | null;
}
