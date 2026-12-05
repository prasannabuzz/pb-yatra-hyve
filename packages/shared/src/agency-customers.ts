/**
 * Agency customers (5.3): the agency's own customers and the travellers they book for. They belong to the
 * agency, are not YatraHyve accounts, and are never used for YatraHyve marketing.
 */

export const AGENCY_TRAVELLER_DOCUMENT_TYPES = ['PASSPORT', 'CITIZENSHIP', 'NATIONAL_ID', 'DRIVING_LICENCE', 'OTHER'] as const;
export type AgencyTravellerDocumentType = (typeof AGENCY_TRAVELLER_DOCUMENT_TYPES)[number];
export const AGENCY_TRAVELLER_DOCUMENT_LABELS: Record<AgencyTravellerDocumentType, string> = {
  PASSPORT: 'Passport',
  CITIZENSHIP: 'Citizenship certificate',
  NATIONAL_ID: 'National ID card',
  DRIVING_LICENCE: 'Driving licence',
  OTHER: 'Other ID',
};

/** Most travellers one customer can have saved. */
export const MAX_AGENCY_CUSTOMER_TRAVELLERS = 30;

export interface AgencyCustomerListItem {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  travellers: number;
  bookings: number;
  lastBookedAt: string | null;
  createdAt: string;
}

/** An ID document as shown: the number itself is encrypted and only its last four characters are returned. */
export interface AgencyTravellerDocument {
  type: AgencyTravellerDocumentType;
  last4: string | null;
  country: string | null;
  expiry: string | null;
}

export interface AgencyCustomerTraveller {
  id: string;
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  /** YYYY-MM-DD. Needed for children on flights; buses use the age worked out from it. */
  dateOfBirth: string | null;
  nationality: string;
  document: AgencyTravellerDocument | null;
  lastUsedAt: string | null;
}

export interface AgencyCustomerDetail {
  customer: AgencyCustomerListItem & {
    address: string | null;
    notes: string | null;
    createdBy: { id: string | null; name: string | null };
    updatedAt: string;
  };
  travellers: AgencyCustomerTraveller[];
}

export interface AgencyCustomerInput {
  fullName: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
}

export interface AgencyTravellerInput {
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  dateOfBirth?: string | null;
  nationality: string;
  /** Leave `document` out to keep what is stored; `null` removes it. A blank `number` keeps the stored number. */
  document?: { type: AgencyTravellerDocumentType; number?: string | null; country?: string | null; expiry?: string | null } | null;
}
