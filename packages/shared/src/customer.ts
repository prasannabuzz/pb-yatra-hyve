/**
 * Customer accounts (milestone 2.1): profile, verification, saved travellers, payment history.
 */
export interface CustomerProfile {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  createdAt: string;
}

export const TRAVELLER_TITLES = ['Mr', 'Mrs', 'Ms', 'Miss', 'Mstr'] as const;
export const MAX_SAVED_TRAVELLERS = 20;

/** Someone the customer books for often (themself, family). Filled into checkout forms. */
export interface SavedTraveller {
  id: string;
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  /** YYYY-MM-DD. Needed for children; optional for adults. */
  dateOfBirth: string | null;
  /** ISO 3166-1 alpha-2. */
  nationality: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface SavedTravellerInput {
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  dateOfBirth?: string | null;
  nationality: string;
}

/** Account → Payments & refunds. */
export interface CustomerPaymentRow {
  id: string;
  bookingReference: string;
  productType: string;
  method: string;
  methodName: string;
  amount: number;
  status: string;
  createdAt: string;
  verifiedAt: string | null;
}

export interface CustomerRefundRow {
  id: string;
  bookingReference: string;
  productType: string;
  amount: number;
  /** PENDING (approved, not yet paid), PROCESSED (paid), … */
  status: string;
  reason: string | null;
  /** Where the money goes back to. */
  methodName: string;
  createdAt: string;
  processedAt: string | null;
}
