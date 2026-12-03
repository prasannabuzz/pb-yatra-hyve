/**
 * Customer support (Step 2.4). A support ticket is a conversation between a customer and Operations,
 * usually about one booking. Customers see only public messages; staff can also leave internal notes.
 */

export const SUPPORT_CATEGORIES = ['CANCELLATION', 'REFUND', 'BOOKING_CHANGE', 'PAYMENT', 'TICKET', 'OTHER'] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, string> = {
  CANCELLATION: 'Cancelling a booking',
  REFUND: 'A refund',
  BOOKING_CHANGE: 'Changing a booking (name, date)',
  PAYMENT: 'A payment',
  TICKET: 'My e-ticket',
  OTHER: 'Something else',
};

/**
 * - OPEN: waiting for us (new, or the customer replied).
 * - PENDING_CUSTOMER: we replied and are waiting for the customer.
 * - RESOLVED: answered; the customer can still reply, which reopens it.
 * - CLOSED: final; a new question needs a new ticket.
 */
export const SUPPORT_STATUSES = ['OPEN', 'PENDING_CUSTOMER', 'RESOLVED', 'CLOSED'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];
export const SUPPORT_STATUS_LABELS: Record<SupportStatus, string> = {
  OPEN: 'Waiting for YatraHyve',
  PENDING_CUSTOMER: 'Waiting for your reply',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};
/** Operations wording for the same statuses. */
export const SUPPORT_STATUS_STAFF_LABELS: Record<SupportStatus, string> = {
  OPEN: 'Open',
  PENDING_CUSTOMER: 'Awaiting customer',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};

export const SUPPORT_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];

export const SUPPORT_MESSAGE_MAX = 4000;
export const SUPPORT_SUBJECT_MAX = 140;

export interface SupportMessageView {
  id: string;
  author: 'CUSTOMER' | 'STAFF' | 'SYSTEM';
  /** Staff: the agent's name (Operations only); customers see "YatraHyve support". */
  authorName: string;
  body: string;
  /** Internal notes never reach the customer API. */
  internal: boolean;
  createdAt: string;
}

/** What a customer sees. */
export interface SupportTicketView {
  reference: string;
  category: SupportCategory;
  categoryLabel: string;
  subject: string;
  status: SupportStatus;
  statusLabel: string;
  bookingReference: string | null;
  contactEmail: string;
  createdAt: string;
  updatedAt: string;
  /** Whether the customer can still reply (not CLOSED). */
  canReply: boolean;
  messages: SupportMessageView[];
}

export type SupportTicketListItem = Omit<SupportTicketView, 'messages'> & { lastMessageAt: string; lastMessageFrom: 'CUSTOMER' | 'STAFF' | 'SYSTEM' };

/** What Operations sees in the queue. */
export interface SupportTicketRow {
  id: string;
  reference: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  priority: SupportPriority;
  bookingReference: string | null;
  productType: string | null;
  contactName: string;
  contactEmail: string;
  assignedTo: { id: string; name: string } | null;
  createdAt: string;
  /** When the customer last wrote (what the agent is answering). */
  lastCustomerMessageAt: string | null;
  lastStaffMessageAt: string | null;
  firstResponseAt: string | null;
  messageCount: number;
}

export interface SupportTicketDetail extends SupportTicketRow {
  contactPhone: string | null;
  customerId: string | null;
  resolvedAt: string | null;
  messages: SupportMessageView[];
  booking: { reference: string; status: string; statusLabel: string; productType: string; totalAmount: number; travelDate: string | null; route: string | null } | null;
}

/**
 * Live chat (2.4): an integration point only. No chat provider is connected, so `/api/meta` reports
 * `liveChat: null` and the web app shows no chat button. A provider adapter fills this in later.
 */
export interface LiveChatConfig {
  provider: string;
  /** Shown next to the button, e.g. "Online 8am–8pm". */
  hours: string | null;
}
