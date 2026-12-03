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
  /** 3.6 */
  escalationLevel: EscalationLevel;
  sla: { firstResponse: SlaTimer; resolution: SlaTimer };
}

export interface SupportTicketDetail extends SupportTicketRow {
  contactPhone: string | null;
  customerId: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  escalations: EscalationEventView[];
  links: SupportLinks;
  /** Set when staff opened the request (e.g. from a cancellation or refund). */
  openedByStaff: string | null;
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

// ================================================================ 3.6: SLAs, escalation, links

/**
 * SLA targets per priority, in minutes of calendar time (24/7; business hours aren't modelled).
 * - First response: from creation to the first public staff reply.
 * - Resolution: from creation to RESOLVED/CLOSED, counting only time spent OPEN (waiting for us). Time
 *   waiting for the customer, or resolved before the customer reopened it, doesn't count.
 */
export interface SlaTargets {
  firstResponseMinutes: number;
  resolutionMinutes: number;
}
export const DEFAULT_SLA_TARGETS: Record<SupportPriority, SlaTargets> = {
  URGENT: { firstResponseMinutes: 30, resolutionMinutes: 4 * 60 },
  HIGH: { firstResponseMinutes: 2 * 60, resolutionMinutes: 12 * 60 },
  NORMAL: { firstResponseMinutes: 8 * 60, resolutionMinutes: 48 * 60 },
  LOW: { firstResponseMinutes: 24 * 60, resolutionMinutes: 96 * 60 },
};
export interface SlaPolicyView extends SlaTargets {
  priority: SupportPriority;
  updatedAt: string | null;
  updatedByName: string | null;
}

/** Share of a target left at which a timer turns "at risk". */
export const SLA_AT_RISK_SHARE = 0.25;

export const SLA_STATES = ['ON_TRACK', 'AT_RISK', 'BREACHED', 'MET', 'MISSED', 'PAUSED', 'NOT_APPLICABLE'] as const;
export type SlaState = (typeof SLA_STATES)[number];
export const SLA_STATE_LABELS: Record<SlaState, string> = {
  ON_TRACK: 'On track',
  AT_RISK: 'Due soon',
  BREACHED: 'Overdue',
  MET: 'Met',
  MISSED: 'Missed',
  PAUSED: 'Paused (waiting for customer)',
  NOT_APPLICABLE: 'Not applicable',
};

export interface SlaTimer {
  state: SlaState;
  /** When it is (or was) due. Null while paused. */
  dueAt: string | null;
  /** Minutes left (negative = overdue); null when stopped or paused. */
  minutesLeft: number | null;
}

/** The SLA facts kept on a ticket. */
export interface SlaFacts {
  status: SupportStatus;
  createdAt: string | Date;
  firstResponseAt: string | Date | null;
  firstResponseDueAt: string | Date | null;
  /** Due time if the ticket had never been paused. */
  resolutionDueAt: string | Date | null;
  pausedSeconds: number;
  /** When the clock last stopped. The resolution clock runs only while OPEN, so this is null only then. */
  pausedSince: string | Date | null;
  resolvedAt: string | Date | null;
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
}

const ms = (v: string | Date | null) => (v == null ? null : typeof v === 'string' ? Date.parse(v) : v.getTime());

function running(dueMs: number, targetMs: number, now: number): SlaTimer {
  const left = dueMs - now;
  return { state: left < 0 ? 'BREACHED' : left <= targetMs * SLA_AT_RISK_SHARE ? 'AT_RISK' : 'ON_TRACK', dueAt: new Date(dueMs).toISOString(), minutesLeft: Math.floor(left / 60_000) };
}

/** Effective resolution due time: the base plus every paused second (null while paused). */
export function resolutionDueMs(f: SlaFacts): number | null {
  const base = ms(f.resolutionDueAt);
  if (base == null || f.pausedSince) return null;
  return base + f.pausedSeconds * 1000;
}

export function slaTimers(f: SlaFacts, targets: SlaTargets, now = Date.now()): { firstResponse: SlaTimer; resolution: SlaTimer } {
  const frDue = ms(f.firstResponseDueAt);
  let firstResponse: SlaTimer;
  if (frDue == null) firstResponse = { state: 'NOT_APPLICABLE', dueAt: null, minutesLeft: null };
  else if (f.firstResponseAt) firstResponse = { state: f.firstResponseBreached ? 'MISSED' : 'MET', dueAt: new Date(frDue).toISOString(), minutesLeft: null };
  else if (f.status === 'RESOLVED' || f.status === 'CLOSED') firstResponse = { state: 'NOT_APPLICABLE', dueAt: new Date(frDue).toISOString(), minutesLeft: null };
  else firstResponse = running(frDue, targets.firstResponseMinutes * 60_000, now);

  let resolution: SlaTimer;
  const base = ms(f.resolutionDueAt);
  if (base == null) resolution = { state: 'NOT_APPLICABLE', dueAt: null, minutesLeft: null };
  else if (f.status === 'RESOLVED' || f.status === 'CLOSED') resolution = { state: f.resolutionBreached ? 'MISSED' : 'MET', dueAt: new Date(base + f.pausedSeconds * 1000).toISOString(), minutesLeft: null };
  else if (f.pausedSince) resolution = { state: 'PAUSED', dueAt: null, minutesLeft: null };
  else resolution = running(base + f.pausedSeconds * 1000, targets.resolutionMinutes * 60_000, now);
  return { firstResponse, resolution };
}

/** 0 = front line (default), 1 = team lead, 2 = Operations manager. */
export const ESCALATION_LEVELS = [0, 1, 2] as const;
export type EscalationLevel = (typeof ESCALATION_LEVELS)[number];
export const ESCALATION_LABELS: Record<EscalationLevel, string> = { 0: 'Front line', 1: 'Team lead', 2: 'Operations manager' };

export interface EscalationEventView {
  fromLevel: EscalationLevel;
  toLevel: EscalationLevel;
  reason: string;
  actorName: string;
  automatic: boolean;
  at: string;
}

/** What a ticket is linked to (3.6): the cancellation or refund it is about. */
export interface SupportLinks {
  cancellation: { id: string; status: string; reason: string | null; requestedAt: string } | null;
  refund: { id: string; status: string; amount: number; requestedAt: string } | null;
}

/** A compact reference to a ticket, shown on cancellations and refunds. */
export interface SupportTicketChip {
  reference: string;
  status: SupportStatus;
  escalationLevel: EscalationLevel;
}

export interface SlaReportMetrics {
  created: number;
  responded: number;
  firstResponseMet: number;
  /** Met ÷ tickets whose first-response clock has finished (responded, or overdue without a reply). */
  firstResponseRate: number | null;
  medianFirstResponseMinutes: number | null;
  resolved: number;
  resolutionMet: number;
  resolutionRate: number | null;
  /** Excludes time waiting for the customer. */
  medianResolutionMinutes: number | null;
  escalated: number;
}

export interface SlaReport {
  from: string;
  to: string;
  policies: SlaPolicyView[];
  totals: SlaReportMetrics & { autoClosed: number; reopened: number };
  byPriority: (SlaReportMetrics & { priority: SupportPriority })[];
  byCategory: (SlaReportMetrics & { category: SupportCategory })[];
  byAgent: (SlaReportMetrics & { staffId: string | null; name: string })[];
  /** Right now, across every open ticket. */
  now: { open: number; firstResponseOverdue: number; resolutionOverdue: number; atRisk: number; paused: number; byLevel: Record<EscalationLevel, number> };
  autoCloseDays: number;
}
