import type { SupportTicketChip } from './support';
/**
 * Operations views of a booking (3.1): the unified timeline, internal notes and the cancellation queue.
 * Shared by the API and the Operations app.
 */
import type { ProductType } from './booking-status';

export const TIMELINE_KINDS = ['status', 'payment', 'message', 'note', 'cancellation', 'refund', 'support'] as const;
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

export const TIMELINE_KIND_LABELS: Record<TimelineKind, string> = {
  status: 'Status',
  payment: 'Payments',
  message: 'Messages',
  note: 'Notes',
  cancellation: 'Cancellation',
  refund: 'Refunds',
  support: 'Support',
};

/** One line in a booking's timeline, newest last. `actor` is a staff name, "Customer" or "System". */
export interface TimelineEvent {
  id: string;
  at: string;
  kind: TimelineKind;
  title: string;
  detail: string | null;
  actor: string | null;
  /** A status the UI can colour (e.g. the booking status reached, or a payment/refund/message status). */
  status: string | null;
  /** For support events: the ticket reference to link to. */
  ref?: string | null;
}

export interface BookingNote {
  id: string;
  body: string;
  staffId: string;
  staffName: string;
  createdAt: string;
}

/** Product-neutral travel line for lists and queues. `carrier` is the airline or the bus operator. */
export interface TravelLine {
  origin: string;
  originName: string | null;
  destination: string;
  destinationName: string | null;
  departureDate: string;
  departureTime: string | null;
  carrier: string | null;
  /** Flight number, or the bus type. */
  detail: string | null;
  roundTrip: boolean;
  /** Hotels (6.4): the stay instead of a route (`departureDate` is the check-in). */
  stay?: { hotel: string; city: string; nights: number } | null;
  /** Tours (6.5): the package instead of a route (`departureDate` is the departure). */
  tour?: { title: string; destination: string; travellers: number } | null;
  /** Insurance (6.6): the policy instead of a route (`departureDate` is the start of cover). */
  insurance?: { plan: string; zone: string; travellers: number; endDate: string } | null;
  /** Rentals (6.7): the vehicle and route instead of a flight route (`departureDate` is the pickup day). */
  rental?: { vehicle: string; kind: string; pickup: string; dropoff: string; endDate: string } | null;
}

export const CANCELLATION_STATUSES = ['REQUESTED', 'APPROVED', 'REJECTED'] as const;
export type CancellationStatus = (typeof CANCELLATION_STATUSES)[number];

/** A row of the cross-product cancellation queue. */
export interface CancellationQueueRow {
  id: string;
  status: CancellationStatus;
  reason: string | null;
  requestedBy: string;
  requestedAt: string;
  resolvedAt: string | null;
  resolvedByName: string | null;
  resolutionNote: string | null;
  booking: {
    reference: string;
    productType: ProductType;
    status: string;
    pnr: string | null;
    contactName: string;
    totalAmount: number;
    provider: string;
  };
  travel: TravelLine | null;
  /** Hours from now until departure (negative once travelled); null when unknown. */
  hoursToDeparture: number | null;
  /** 3.6: support requests about this booking. */
  supportTickets: SupportTicketChip[];
}

const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) < 5000;

/**
 * Fold lines that say the same thing twice: a cancellation's status changes (its own line already says
 * "requested" / "approved"), and a support request's opening message (it is the request itself).
 */
export function dedupeTimeline(events: TimelineEvent[]): TimelineEvent[] {
  const cancel = events.filter((e) => e.kind === 'cancellation');
  const opened = events.filter((e) => e.id.startsWith('t:'));
  return events
    .filter((e) => !(e.kind === 'status' && (e.status === 'CANCELLATION_REQUESTED' || e.status === 'CANCELLED') && cancel.some((c) => near(c.at, e.at))))
    .filter((e) => !(e.id.startsWith('tm:') && e.actor === 'Customer' && opened.some((t) => t.ref === e.ref && near(t.at, e.at))))
    .sort((x, y) => x.at.localeCompare(y.at) || x.id.localeCompare(y.id));
}
