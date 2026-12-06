/**
 * Notifications (milestone 1.6).
 *
 * Business code records an *event* in the outbox, in the same database transaction as the change it
 * describes. A worker renders the editable template for each channel and delivers it, with retries.
 */
export const NOTIFICATION_CHANNELS = ['EMAIL', 'SMS', 'PUSH', 'WHATSAPP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const NOTIFICATION_CHANNEL_LABELS: Record<NotificationChannel, string> = { EMAIL: 'Email', SMS: 'SMS', PUSH: 'Push', WHATSAPP: 'WhatsApp' };

export const NOTIFICATION_EVENTS = [
  'REGISTRATION',
  'PASSWORD_RESET_CODE',
  'EMAIL_VERIFICATION_CODE',
  'PHONE_VERIFICATION_CODE',
  'BOOKING_CONFIRMED',
  'PAYMENT_CONFIRMED',
  'TICKET_ISSUED',
  'ESIM_DELIVERED',
  'ESIM_DELIVERY_DELAYED',
  'HOTEL_CONFIRMED',
  'TOUR_CONFIRMED',
  'POLICY_ISSUED',
  'RENTAL_CONFIRMED',
  'RENTAL_DRIVER_ASSIGNED',
  'BOOKING_CANCELLED',
  'REFUND_UPDATE',
  'TRAVEL_REMINDER',
  'AGENCY_APPLICATION_RECEIVED',
  'AGENCY_CHANGES_REQUESTED',
  'AGENCY_APPROVED',
  'AGENCY_REJECTED',
  'AGENCY_SUSPENDED',
  'AGENCY_DEACTIVATED',
  'AGENCY_PASSWORD_RESET_CODE',
  'WALLET_TRANSACTION',
  'WALLET_ALERT',
  'SUPPORT_TICKET_RECEIVED',
  'SUPPORT_TICKET_REPLY',
  'MARKETING_CAMPAIGN',
  'TRIP_APPROVAL_REQUESTED',
  'TRIP_APPROVED',
  'TRIP_DECLINED',
  'CORPORATE_INVOICE_ISSUED',
  'SCHEDULED_REPORT',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export interface NotificationEventInfo {
  label: string;
  /** When it is sent. */
  trigger: string;
  audience: 'customer' | 'agency' | 'staff';
  /** Marketing (4.5): only to customers who consented; every message carries an unsubscribe link. */
  marketing?: boolean;
  /** Variables a template may use, with an example value for previews. */
  variables: Record<string, string>;
  /** Contains a secret (a one-time code): the payload is wiped once delivered or expired, and never shown. */
  sensitive?: boolean;
}

const BOOKING_VARS = {
  name: 'Sita Rai',
  reference: 'YHK7Q2WD',
  pnr: 'B7XK2Q',
  itinerary: 'Buddha Air U4 601: KTM → PKR, 2026-12-18 07:30',
  total: 'NPR 7,580',
  manageUrl: 'https://yatrahyve.com/manage?ref=YHK7Q2WD',
};

export const NOTIFICATION_EVENT_INFO: Record<NotificationEvent, NotificationEventInfo> = {
  REGISTRATION: { label: 'Welcome', trigger: 'A customer creates an account', audience: 'customer', variables: { name: 'Sita Rai', email: 'sita@example.com', webUrl: 'https://yatrahyve.com' } },
  PASSWORD_RESET_CODE: { label: 'Password reset code', trigger: 'A customer asks to reset their password', audience: 'customer', variables: { code: '482913', minutes: '15' }, sensitive: true },
  EMAIL_VERIFICATION_CODE: { label: 'Email verification code', trigger: 'A customer registers, or asks to verify their email', audience: 'customer', variables: { name: 'Sita Rai', code: '482913', minutes: '30' }, sensitive: true },
  PHONE_VERIFICATION_CODE: { label: 'Phone verification code', trigger: 'A customer asks to verify their mobile number (needs an SMS provider)', audience: 'customer', variables: { code: '482913', minutes: '10' }, sensitive: true },
  BOOKING_CONFIRMED: { label: 'Booking confirmed (seats held)', trigger: 'The airline confirms the reservation; payment is due', audience: 'customer', variables: { ...BOOKING_VARS, payBy: '2026-12-03 14:45 (Nepal time)' } },
  PAYMENT_CONFIRMED: { label: 'Payment received', trigger: 'A payment is verified with the gateway', audience: 'customer', variables: BOOKING_VARS },
  TICKET_ISSUED: { label: 'E-ticket', trigger: 'Tickets are issued. The e-ticket PDF is attached to emails.', audience: 'customer', variables: BOOKING_VARS },
  ESIM_DELIVERED: {
    label: 'eSIM delivered',
    trigger: 'An eSIM booking is delivered by the supplier. The eSIM details PDF, with its QR code, is attached to emails.',
    audience: 'customer',
    variables: { ...BOOKING_VARS, pnr: 'ORDER-20261218-0042', itinerary: 'Thailand 3 GB · 15 days (Test Siam Mobile), 1 eSIM' },
  },
  ESIM_DELIVERY_DELAYED: {
    label: 'eSIM delivery delayed',
    trigger: 'An eSIM couldn’t be delivered after every automatic attempt; Operations is looking into it',
    audience: 'customer',
    variables: { ...BOOKING_VARS, pnr: '', itinerary: 'Thailand 3 GB · 15 days (Test Siam Mobile), 1 eSIM', refundHours: '24' },
  },
  HOTEL_CONFIRMED: {
    label: 'Hotel confirmed',
    trigger: 'The hotel supplier confirms a paid hotel booking. The hotel voucher PDF is attached to emails.',
    audience: 'customer',
    variables: { ...BOOKING_VARS, pnr: 'HTL-4471902', itinerary: 'Hotel Yak & Yeti, Kathmandu: 2026-12-18 to 2026-12-21 (3 nights), Deluxe Room, Breakfast included, 1 room' },
  },
  TOUR_CONFIRMED: {
    label: 'Tour confirmed',
    trigger: 'A paid tour or activity booking is confirmed on its departure. The tour voucher PDF is attached to emails.',
    audience: 'customer',
    variables: { ...BOOKING_VARS, pnr: 'TR-7Q4K2M', itinerary: 'Sarangkot Sunrise and Old Pokhara (Pokhara): 2026-12-18 at 05:00, 2 adults, 1 child' },
  },
  POLICY_ISSUED: {
    label: 'Insurance policy issued',
    trigger: 'The insurer issues a paid travel insurance policy. The policy schedule PDF is attached to emails.',
    audience: 'customer',
    variables: { ...BOOKING_VARS, pnr: 'TP-48213377', itinerary: 'Standard travel insurance (Insurer name): 2026-12-18 to 2026-12-31 (14 days), Asia, 2 travellers' },
  },
  RENTAL_CONFIRMED: {
    label: 'Rental confirmed',
    trigger: 'The rental company confirms a paid vehicle rental. The rental voucher PDF is attached to emails.',
    audience: 'customer',
    variables: { ...BOOKING_VARS, pnr: 'RN-7Q4K2M', itinerary: 'SUV or jeep with driver (Mahindra Scorpio or similar): Kathmandu airport to Pokhara, 2026-12-18 at 09:00, 3 passengers', driver: 'Driver details will follow before pickup.' },
  },
  RENTAL_DRIVER_ASSIGNED: {
    label: 'Rental driver assigned',
    trigger: 'The rental company or Operations names the driver and vehicle for a confirmed rental',
    audience: 'customer',
    variables: { ...BOOKING_VARS, pnr: 'RN-7Q4K2M', itinerary: 'SUV or jeep with driver: Kathmandu airport to Pokhara, 2026-12-18 at 09:00', driver: 'Ram Thapa, +977 9800000000, vehicle Ba 2 Pa 1234' },
  },
  BOOKING_CANCELLED: { label: 'Booking cancelled', trigger: 'A booking is cancelled', audience: 'customer', variables: BOOKING_VARS },
  REFUND_UPDATE: {
    label: 'Refund update',
    trigger: 'A refund is approved, and again when it is paid out',
    audience: 'customer',
    variables: { ...BOOKING_VARS, refundAmount: 'NPR 5,000', refundStatus: 'approved', refundDetail: 'We will pay it back to your original payment method within 7 working days.' },
  },
  TRAVEL_REMINDER: { label: 'Travel reminder', trigger: 'About 24 hours before the first departure of a ticketed booking', audience: 'customer', variables: { ...BOOKING_VARS, departure: '2026-12-18 07:30 (Nepal time)' } },
  AGENCY_APPLICATION_RECEIVED: { label: 'Agency application received', trigger: 'An agency sends its application for review', audience: 'agency', variables: { agencyName: 'Himal Travels', agencyCode: 'AG00001', portalUrl: 'https://business.yatrahyve.com' } },
  AGENCY_CHANGES_REQUESTED: {
    label: 'Agency application needs changes',
    trigger: 'Operations sends an application back to the agency',
    audience: 'agency',
    variables: { agencyName: 'Himal Travels', agencyCode: 'AG00001', reason: 'Please upload a clearer copy of the PAN certificate.', portalUrl: 'https://business.yatrahyve.com' },
  },
  AGENCY_APPROVED: { label: 'Agency approved', trigger: 'Operations approves an agency, or reactivates it', audience: 'agency', variables: { agencyName: 'Himal Travels', agencyCode: 'AG00001', portalUrl: 'https://business.yatrahyve.com' } },
  AGENCY_REJECTED: { label: 'Agency application declined', trigger: 'Operations rejects an agency application', audience: 'agency', variables: { agencyName: 'Himal Travels', agencyCode: 'AG00001', reason: 'PAN certificate could not be verified', portalUrl: 'https://business.yatrahyve.com' } },
  AGENCY_SUSPENDED: { label: 'Agency suspended', trigger: 'Operations suspends an agency', audience: 'agency', variables: { agencyName: 'Himal Travels', agencyCode: 'AG00001', reason: 'Wallet balance overdue' } },
  TRIP_APPROVAL_REQUESTED: {
    label: 'Trip waiting for approval',
    trigger: 'A company booking is outside its travel policy and reaches an approval level (7.7)',
    audience: 'agency',
    variables: { companyName: 'Annapurna Pvt Ltd', reference: 'YH7Q2K9W', travellers: 'Sita Sharma', product: 'Flight', amount: 'NPR 12,500', violations: 'Booked 2 days ahead; the policy asks for 7', reason: 'Client meeting moved', level: '1', portalUrl: 'https://business.yatrahyve.com/approvals' },
  },
  TRIP_APPROVED: {
    label: 'Trip approved',
    trigger: 'The last approval level approves an out-of-policy company booking (7.7)',
    audience: 'agency',
    variables: { companyName: 'Annapurna Pvt Ltd', reference: 'YH7Q2K9W', travellers: 'Sita Sharma', note: 'OK this once', portalUrl: 'https://business.yatrahyve.com/bookings/YH7Q2K9W' },
  },
  TRIP_DECLINED: {
    label: 'Trip declined',
    trigger: 'An approver declines an out-of-policy company booking (7.7)',
    audience: 'agency',
    variables: { companyName: 'Annapurna Pvt Ltd', reference: 'YH7Q2K9W', travellers: 'Sita Sharma', note: 'Please take the morning flight', portalUrl: 'https://business.yatrahyve.com/bookings/YH7Q2K9W' },
  },
  SCHEDULED_REPORT: {
    label: 'Scheduled report',
    trigger: 'A saved report is due to be emailed (7.8); the CSV is attached',
    audience: 'staff',
    variables: { reportName: 'Weekly funnel', period: '30 Nov 2026 – 6 Dec 2026', rows: '8', appUrl: 'https://ops.yatrahyve.com/analytics' },
  },
  CORPORATE_INVOICE_ISSUED: {
    label: 'Monthly company invoice',
    trigger: 'A company’s monthly invoice is issued (7.7)',
    audience: 'agency',
    variables: { companyName: 'Annapurna Pvt Ltd', number: 'CI-202611-AG00012', period: 'November 2026', total: 'NPR 2,45,000', dueDate: '2026-12-16', portalUrl: 'https://business.yatrahyve.com/company/invoices' },
  },
  AGENCY_DEACTIVATED: { label: 'Agency account closed', trigger: 'Operations makes an agency inactive', audience: 'agency', variables: { agencyName: 'Himal Travels', agencyCode: 'AG00001', reason: 'Closed at the agency’s request' } },
  AGENCY_PASSWORD_RESET_CODE: { label: 'Business password reset code', trigger: 'An agency user asks to reset their YatraHyve Business password', audience: 'agency', variables: { code: '482913', minutes: '15' }, sensitive: true },
  WALLET_TRANSACTION: {
    label: 'Wallet transaction',
    trigger: 'A top-up is credited or rejected, or a manual adjustment is posted',
    audience: 'agency',
    variables: { agencyName: 'Himal Travels', agencyCode: 'AG00001', what: 'Top-up credited', amount: 'NPR 50,000', balance: 'NPR 1,25,000', reference: 'JN7Q2K9WXB', note: 'NIBL-4471902' },
  },
  WALLET_ALERT: {
    label: 'Wallet alert',
    trigger: 'An agency’s available funds fall below its low-balance level, or its credit use reaches its alert level (once each time)',
    audience: 'agency',
    variables: {
      agencyName: 'Himal Travels',
      agencyCode: 'AG00001',
      alert: 'Available funds are below NPR 10,000',
      available: 'NPR 8,450',
      balance: 'NPR −41,550',
      creditLimit: 'NPR 50,000',
      outstanding: 'NPR 41,550',
      portalUrl: 'https://business.yatrahyve.com/wallet',
    },
  },
  SUPPORT_TICKET_RECEIVED: {
    label: 'Support request received',
    trigger: 'A customer opens a support ticket',
    audience: 'customer',
    variables: { name: 'Sita Rai', ticketReference: 'SP7Q2KWX', subject: 'Refund for YHK7Q2WD', bookingReference: 'YHK7Q2WD', ticketUrl: 'https://yatrahyve.com/support/SP7Q2KWX' },
  },
  SUPPORT_TICKET_REPLY: {
    label: 'Support reply',
    trigger: 'Our support team replies to a ticket (internal notes are never sent)',
    audience: 'customer',
    variables: { name: 'Sita Rai', ticketReference: 'SP7Q2KWX', subject: 'Refund for YHK7Q2WD', message: 'We have approved your refund. It will reach your eSewa wallet within 7 working days.', ticketUrl: 'https://yatrahyve.com/support/SP7Q2KWX' },
  },
  MARKETING_CAMPAIGN: {
    label: 'Marketing campaign',
    trigger: 'An approved email campaign is sent from the CMS. Switching this off stops every campaign email.',
    audience: 'customer',
    marketing: true,
    variables: {
      name: 'Sita Rai',
      subject: 'Dashain fares to Pokhara',
      content: 'Fly home for Dashain: seats to Pokhara from NPR 4,500.\n\nBook by 20 October: https://yatrahyve.com/offers',
      unsubscribeUrl: 'https://yatrahyve.com/unsubscribe?t=…',
    },
  },
};

export const OUTBOX_STATUSES = ['PENDING', 'SENT', 'FAILED', 'DEAD', 'SKIPPED', 'CANCELLED'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export interface NotificationTemplateView {
  id: string;
  event: NotificationEvent;
  channel: NotificationChannel;
  locale: string;
  subject: string | null;
  body: string;
  enabled: boolean;
  version: number;
  updatedAt: string;
  updatedByName: string | null;
}

export interface NotificationChannelStatus {
  channel: NotificationChannel;
  configured: boolean;
  provider: string | null;
  /** Why it isn't live, in plain words. */
  note: string | null;
}

export interface OutboxView {
  id: string;
  event: NotificationEvent;
  channel: NotificationChannel;
  /** Masked unless the viewer can see customer details. */
  recipient: string;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
  subject: string | null;
  bookingReference: string | null;
  agencyCode: string | null;
  createdAt: string;
  sentAt: string | null;
  nextAttemptAt: string | null;
  /** One-time code: can't be retried or resent. */
  sensitive: boolean;
}

// ---------------------------------------------------------------- jobs

export const JOB_STATUSES = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export interface JobView {
  id: string;
  kind: string;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAt: string;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** Short description of what it is for, e.g. the outbox message it delivers. */
  label: string | null;
}

export interface ScheduleView {
  name: string;
  label: string;
  description: string;
  intervalSeconds: number;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: 'OK' | 'FAILED' | null;
  lastDurationMs: number | null;
  lastError: string | null;
  lastResult: unknown;
}
