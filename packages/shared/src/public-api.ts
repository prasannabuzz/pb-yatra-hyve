/**
 * The public booking API (7.3): what an agency's API client may do, the events it can be sent, and the shapes
 * the Business portal and Operations show.
 */

/** What a client may do. Each scope also needs the acting agency user to hold the matching permission. */
export const API_SCOPES = ['search', 'book', 'pay', 'read', 'cancel'] as const;
export type ApiScope = (typeof API_SCOPES)[number];
export const API_SCOPE_LABELS: Record<ApiScope, string> = {
  search: 'Search, offers and quotes',
  book: 'Create bookings',
  pay: 'Pay from the wallet',
  read: 'Read bookings and documents',
  cancel: 'Cancellation quotes and cancelling',
};

export const API_ENVIRONMENTS = ['LIVE', 'SANDBOX'] as const;
export type ApiEnvironment = (typeof API_ENVIRONMENTS)[number];

export const API_CLIENT_STATUSES = ['ACTIVE', 'SUSPENDED', 'REVOKED'] as const;
export type ApiClientStatus = (typeof API_CLIENT_STATUSES)[number];

export const WEBHOOK_EVENTS = ['booking.confirmed', 'booking.failed', 'booking.cancelled', 'booking.refunded'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const WEBHOOK_EVENT_LABELS: Record<WebhookEvent, string> = {
  'booking.confirmed': 'Booking confirmed (ticketed or issued)',
  'booking.failed': 'Booking failed or expired',
  'booking.cancelled': 'Booking cancelled',
  'booking.refunded': 'Booking refunded',
};

export const API_RATE_LIMIT_MAX = 600;
export const API_MAX_KEYS_PER_CLIENT = 2;
export const API_MAX_WEBHOOKS_PER_CLIENT = 5;
/** Attempts per webhook delivery before it is given up (with the job queue's backoff: about 2 hours in all). */
export const WEBHOOK_MAX_ATTEMPTS = 8;

export interface ApiKeyView {
  id: string;
  prefix: string;
  last4: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface ApiClientView {
  id: string;
  name: string;
  environment: ApiEnvironment;
  status: ApiClientStatus;
  scopes: ApiScope[];
  ipAllowlist: string[];
  rateLimitPerMinute: number;
  actingUser: { id: string; name: string };
  suspendedReason: string | null;
  suspendedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  keys: ApiKeyView[];
}

export interface WebhookEndpointView {
  id: string;
  url: string;
  events: WebhookEvent[];
  active: boolean;
  createdAt: string;
}

export interface WebhookDeliveryView {
  id: string;
  eventId: string;
  eventType: string;
  bookingReference: string | null;
  status: 'PENDING' | 'DELIVERED' | 'FAILED';
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  lastAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface ApiCallView {
  id: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  ip: string | null;
  errorCode: string | null;
  bookingReference: string | null;
  createdAt: string;
}

/** A just-created key: the secret is shown once and never again. */
export interface ApiKeySecret {
  key: ApiKeyView;
  secret: string;
}
