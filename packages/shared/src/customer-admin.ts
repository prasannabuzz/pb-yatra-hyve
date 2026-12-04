/**
 * Customer management for Operations (3.3): who a customer is, whether their account is verified and
 * active, and their bookings, payments, refunds and support history.
 *
 * A "customer" is everyone who has booked (grouped by contact email, case-insensitive) plus registered
 * accounts that haven't booked yet. Guests have no account, so they have no verification or account status.
 */

/** ACTIVE / DEACTIVATED for registered accounts; GUEST for people who booked without one. */
export const CUSTOMER_ACCOUNT_STATUSES = ['ACTIVE', 'DEACTIVATED', 'GUEST'] as const;
export type CustomerAccountStatus = (typeof CUSTOMER_ACCOUNT_STATUSES)[number];

export const CUSTOMER_SEGMENTS = ['registered', 'guest', 'frequent', 'unverified', 'deactivated'] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];

/** Shortest reason staff must give for deactivating or reactivating an account. */
export const ACCOUNT_REASON_MIN = 5;
export const ACCOUNT_REASON_MAX = 500;

export interface AdminCustomerRow {
  /** URL-safe base64 of the lower-cased email. */
  id: string;
  name: string;
  email: string;
  phone: string;
  registered: boolean;
  accountStatus: CustomerAccountStatus;
  /** null for guests. */
  emailVerified: boolean | null;
  phoneVerified: boolean | null;
  createdAt: string | null;
  bookings: number;
  ticketed: number;
  totalSpent: number;
  lastBookingAt: string | null;
  favouriteRoute: string | null;
  openSupportTickets: number;
}

export interface CustomerAccountEvent {
  id: string;
  action: 'DEACTIVATE' | 'REACTIVATE';
  reason: string;
  staffName: string;
  createdAt: string;
}

export interface CustomerAccountInfo {
  userId: string;
  isActive: boolean;
  emailVerifiedAt: string | null;
  phoneVerifiedAt: string | null;
  lastLoginAt: string | null;
  registeredAt: string;
  /** Newest first. */
  events: CustomerAccountEvent[];
  /** 4.5: marketing email consent, the suppression list entry if any, and every consent change (newest first). */
  marketing?: {
    consent: boolean;
    suppressed: string | null;
    log: { granted: boolean; source: string; wording: string | null; createdAt: string }[];
  };
}

export interface AdminCustomerPayment {
  id: string;
  bookingReference: string;
  productType: string;
  gateway: string;
  status: string;
  amount: number;
  failureReason: string | null;
  createdAt: string;
  verifiedAt: string | null;
}

export interface AdminCustomerRefund {
  id: string;
  bookingReference: string;
  productType: string;
  status: string;
  amount: number;
  reason: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface AdminCustomerSupportTicket {
  id: string;
  reference: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  bookingReference: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface CustomerActivity {
  at: string;
  type: 'booking' | 'payment' | 'ticket' | 'cancel' | 'refund' | 'support' | 'account';
  text: string;
}
