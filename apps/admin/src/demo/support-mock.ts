/**
 * DEMO DATA — design preview only (/preview/admin): the support queue (2.4).
 *
 * Invented customer conversations about invented bookings. Replies, notes and changes only alter this
 * in-memory copy; no email is sent and nothing is stored.
 */
import {
  STATUS_LABELS,
  type AdminCustomerSupportTicket,
  type BookingStatus,
  type SupportCategory,
  type SupportMessageView,
  type SupportPriority,
  type SupportStatus,
  type SupportTicketDetail,
  type SupportTicketRow,
} from '@yatrahyve/shared';
import { ApiError } from '../api';

type H = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
const NOW = Date.now();
const HOUR = 3600_000;
const iso = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('demo:action', { detail: msg }));

export interface DemoSupportBooking {
  reference: string;
  status: BookingStatus;
  productType: string;
  totalAmount: number;
  travelDate: string | null;
  route: string | null;
  customer: { id: string; name: string; email: string; phone: string; registered: boolean };
}
export interface DemoSupportContext {
  bookings: () => DemoSupportBooking[];
  staff: { id: string; fullName: string; isActive: boolean; roles: { code: string }[] }[];
  meId: string;
}

interface Ticket {
  id: string;
  reference: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  priority: SupportPriority;
  booking: DemoSupportBooking | null;
  contact: { name: string; email: string; phone: string | null; customerId: string | null };
  assignedTo: string | null;
  createdAt: string;
  lastCustomerMessageAt: string | null;
  lastStaffMessageAt: string | null;
  firstResponseAt: string | null;
  resolvedAt: string | null;
  messages: SupportMessageView[];
}

const SUPPORT_ROLES = ['SUPER_ADMIN', 'OPERATIONS_MANAGER', 'CUSTOMER_SUPPORT', 'BOOKING_EXECUTIVE'];

/** A booking's support requests, for its timeline (3.1). */
export interface DemoBookingTicket {
  reference: string;
  subject: string;
  status: SupportStatus;
  createdAt: string;
  messages: SupportMessageView[];
}

export function supportDemo(ctx: DemoSupportContext): { routes: [string, RegExp, H][]; openCount: () => number; forBooking: (reference: string) => DemoBookingTicket[]; forCustomer: (email: string) => AdminCustomerSupportTicket[] } {
  const staffName = (id: string | null) => ctx.staff.find((s) => s.id === id)?.fullName ?? 'Staff';
  const assignable = () => ctx.staff.filter((s) => s.isActive && s.roles.some((r) => SUPPORT_ROLES.includes(r.code)));
  let n = 0;
  const msg = (author: SupportMessageView['author'], body: string, hoursAgo: number, staffId: string | null = null, internal = false): SupportMessageView => ({
    id: `demo-msg-${++n}`,
    author,
    authorName: author === 'STAFF' ? staffName(staffId) : author === 'SYSTEM' ? 'YatraHyve' : 'Customer',
    body,
    internal,
    createdAt: iso(hoursAgo),
  });

  let tickets: Ticket[] | null = null;
  const all = () => (tickets ??= seed());

  function seed(): Ticket[] {
    const bs = ctx.bookings();
    // The seeded requests talk about flights, so they go on flight bookings.
    const flights = bs.filter((b) => b.productType !== 'BUS');
    const find = (statuses: BookingStatus[], skip = 0) => flights.filter((b) => statuses.includes(b.status))[skip] ?? flights[skip] ?? null;
    const [lead, ops, , , support] = ctx.staff;
    const mk = (i: number, booking: DemoSupportBooking | null, t: Omit<Ticket, 'id' | 'reference' | 'booking' | 'contact' | 'lastCustomerMessageAt' | 'lastStaffMessageAt' | 'firstResponseAt' | 'resolvedAt'>, guest?: Ticket['contact']): Ticket => {
      const cust = t.messages.filter((m) => m.author === 'CUSTOMER');
      const staff = t.messages.filter((m) => m.author === 'STAFF' && !m.internal);
      return {
        ...t,
        id: `demo-ticket-${i}`,
        reference: ['SP4QX7KA', 'SP8RT2MD', 'SP3KW9PB', 'SP6NV4HC', 'SP2JD8LE', 'SP7YB5GF'][i - 1],
        booking,
        contact: guest ?? { name: booking!.customer.name, email: booking!.customer.email, phone: booking!.customer.phone, customerId: booking!.customer.registered ? booking!.customer.id : null },
        lastCustomerMessageAt: cust.at(-1)?.createdAt ?? null,
        lastStaffMessageAt: staff.at(-1)?.createdAt ?? null,
        firstResponseAt: staff[0]?.createdAt ?? null,
        resolvedAt: t.status === 'RESOLVED' || t.status === 'CLOSED' ? t.messages.at(-1)!.createdAt : null,
      };
    };
    return [
      mk(1, find(['TICKETED']), {
        category: 'BOOKING_CHANGE', subject: 'Wrong spelling of surname on e-ticket', status: 'OPEN', priority: 'URGENT', assignedTo: null, createdAt: iso(1.5),
        messages: [msg('CUSTOMER', 'My surname is printed “Shresta” instead of “Shrestha”. We fly tomorrow morning. Will the airline let me board?', 1.5)],
      }),
      mk(2, find(['REFUND_PENDING']), {
        category: 'REFUND', subject: 'When will I get my refund?', status: 'OPEN', priority: 'NORMAL', assignedTo: support?.id ?? null, createdAt: iso(30),
        messages: [
          msg('CUSTOMER', 'I cancelled last week and the booking says refund pending. How long does it take to reach my eSewa?', 30),
          msg('STAFF', 'Namaste, the airline has confirmed the cancellation and our finance team is processing your refund. It usually reaches eSewa within 7 working days.', 26, support?.id),
          msg('CUSTOMER', 'It has been 6 days now. Can you check again please?', 3),
          msg('STAFF', 'Checked with finance: refund batch goes out Thursday.', 2.5, ops?.id, true),
        ],
      }),
      mk(3, find(['PAYMENT_FAILED', 'TICKETING_FAILED']), {
        category: 'PAYMENT', subject: 'Money deducted but no ticket', status: 'PENDING_CUSTOMER', priority: 'HIGH', assignedTo: ops?.id ?? null, createdAt: iso(20),
        messages: [
          msg('CUSTOMER', 'Khalti shows NPR 4,300 debited but the booking says payment failed.', 20),
          msg('STAFF', 'Sorry about this. Could you send the Khalti transaction ID shown in your statement so we can match it?', 18, ops?.id),
        ],
      }),
      mk(4, find(['CANCELLATION_REQUESTED']), {
        category: 'CANCELLATION', subject: 'Please cancel my return flight only', status: 'OPEN', priority: 'NORMAL', assignedTo: null, createdAt: iso(6),
        messages: [msg('CUSTOMER', 'Plans changed. Is it possible to cancel just the return leg and keep the outbound?', 6)],
      }),
      mk(5, find(['TICKETED'], 3), {
        category: 'TICKET', subject: 'Didn’t receive my e-ticket email', status: 'RESOLVED', priority: 'LOW', assignedTo: lead?.id ?? null, createdAt: iso(50),
        messages: [
          msg('CUSTOMER', 'I paid but the e-ticket email never arrived.', 50),
          msg('STAFF', 'We have resent it, please also check your spam folder. You can always download it from the booking page too.', 47, lead?.id),
          msg('SYSTEM', 'The customer marked this request as answered.', 45),
        ],
      }),
      mk(6, null, {
        category: 'OTHER', subject: 'Do you sell tickets for Tara Air?', status: 'CLOSED', priority: 'LOW', assignedTo: support?.id ?? null, createdAt: iso(120),
        messages: [
          msg('CUSTOMER', 'Do you sell Tara Air tickets to Lukla?', 120),
          msg('STAFF', 'Not yet: we currently sell Buddha Air flights and selected buses. We’ll announce new airlines on our site.', 110, support?.id),
        ],
      }, { name: 'Rohan Basnet', email: 'rohan.b@example.test', phone: null, customerId: null }),
    ];
  }

  const row = (t: Ticket): SupportTicketRow => ({
    id: t.id,
    reference: t.reference,
    category: t.category,
    subject: t.subject,
    status: t.status,
    priority: t.priority,
    bookingReference: t.booking?.reference ?? null,
    productType: t.booking?.productType ?? null,
    contactName: t.contact.name,
    contactEmail: t.contact.email,
    assignedTo: t.assignedTo ? { id: t.assignedTo, name: staffName(t.assignedTo) } : null,
    createdAt: t.createdAt,
    lastCustomerMessageAt: t.lastCustomerMessageAt,
    lastStaffMessageAt: t.lastStaffMessageAt,
    firstResponseAt: t.firstResponseAt,
    messageCount: t.messages.length,
  });
  const detail = (t: Ticket): SupportTicketDetail => ({
    ...row(t),
    contactPhone: t.contact.phone,
    customerId: t.contact.customerId,
    resolvedAt: t.resolvedAt,
    messages: t.messages,
    booking: t.booking && { reference: t.booking.reference, status: t.booking.status, statusLabel: STATUS_LABELS[t.booking.status], productType: t.booking.productType, totalAmount: t.booking.totalAmount, travelDate: t.booking.travelDate, route: t.booking.route },
  });
  const byRef = (ref: string) => all().find((t) => t.reference === ref.toUpperCase()) ?? (() => { throw new ApiError(404, 'NOT_FOUND', 'Support request not found'); })();
  const PRIO: Record<SupportPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
  const note = (t: Ticket, body: string) => t.messages.push({ ...msg('STAFF', body, 0, ctx.meId, true) });

  const routes: [string, RegExp, H][] = [
    ['GET', /^\/support\/staff$/, () => ({ staff: assignable().map((s) => ({ id: s.id, name: s.fullName })) })],
    [
      'GET',
      /^\/support\/tickets$/,
      (_m, q) => {
        const booking = q.get('booking')?.toUpperCase();
        const status = q.get('status') ?? (booking ? null : 'ACTIVE');
        const term = q.get('q')?.toLowerCase();
        const list = all()
          .filter((t) => !status || (status === 'ACTIVE' ? t.status === 'OPEN' || t.status === 'PENDING_CUSTOMER' : t.status === status))
          .filter((t) => q.get('assigned') !== 'me' || t.assignedTo === ctx.meId)
          .filter((t) => q.get('assigned') !== 'unassigned' || !t.assignedTo)
          .filter((t) => !q.get('category') || t.category === q.get('category'))
          .filter((t) => !q.get('priority') || t.priority === q.get('priority'))
          .filter((t) => !booking || t.booking?.reference === booking)
          .filter((t) => !term || [t.reference, t.subject, t.contact.email, t.contact.name, t.booking?.reference ?? ''].some((x) => x.toLowerCase().includes(term)))
          .sort((a, b) => PRIO[a.priority] - PRIO[b.priority] || Number(b.status === 'OPEN') - Number(a.status === 'OPEN') || (a.lastCustomerMessageAt ?? '').localeCompare(b.lastCustomerMessageAt ?? ''));
        const page = Math.max(1, Number(q.get('page') ?? 1));
        const pageSize = Math.min(100, Number(q.get('pageSize') ?? 25));
        const counts: Record<string, number> = {};
        for (const t of all()) counts[t.status] = (counts[t.status] ?? 0) + 1;
        counts.mine = all().filter((t) => t.assignedTo === ctx.meId && (t.status === 'OPEN' || t.status === 'PENDING_CUSTOMER')).length;
        counts.unassigned = all().filter((t) => !t.assignedTo && t.status === 'OPEN').length;
        return { rows: list.slice((page - 1) * pageSize, page * pageSize).map(row), total: list.length, counts, page, pageSize };
      },
    ],
    ['GET', /^\/support\/tickets\/(\w+)$/, (m) => ({ ticket: detail(byRef(m[1])) })],
    [
      'POST',
      /^\/support\/tickets\/(\w+)\/messages$/,
      (m, _q, b: { body: string; internal?: boolean; status?: SupportStatus }) => {
        const t = byRef(m[1]);
        if (!b.body?.trim()) throw new ApiError(400, 'VALIDATION_ERROR', 'Write a message');
        if (b.internal) {
          t.messages.push(msg('STAFF', b.body.trim(), 0, ctx.meId, true));
        } else {
          if (t.status === 'CLOSED') throw new ApiError(409, 'CONFLICT', 'This request is closed; add an internal note instead.');
          t.messages.push(msg('STAFF', b.body.trim(), 0, ctx.meId));
          t.status = b.status ?? 'PENDING_CUSTOMER';
          t.lastStaffMessageAt = new Date().toISOString();
          t.firstResponseAt ??= t.lastStaffMessageAt;
          t.assignedTo ??= ctx.meId;
          t.resolvedAt = t.status === 'RESOLVED' || t.status === 'CLOSED' ? t.lastStaffMessageAt : null;
          toast('Demo: reply saved here only. No email was sent.');
        }
        return { ticket: detail(t) };
      },
    ],
    [
      'PATCH',
      /^\/support\/tickets\/(\w+)$/,
      (m, _q, b: { status?: SupportStatus; priority?: SupportPriority; assignedTo?: string | null }) => {
        const t = byRef(m[1]);
        const changes: string[] = [];
        if (b.status && b.status !== t.status) {
          if (t.status === 'CLOSED') throw new ApiError(409, 'CONFLICT', 'A closed request can’t be reopened. Ask the customer to open a new one.');
          changes.push(`status ${t.status} → ${b.status}`);
          t.status = b.status;
          t.resolvedAt = b.status === 'RESOLVED' || b.status === 'CLOSED' ? new Date().toISOString() : null;
        }
        if (b.priority && b.priority !== t.priority) {
          changes.push(`priority ${t.priority} → ${b.priority}`);
          t.priority = b.priority;
        }
        if (b.assignedTo !== undefined && b.assignedTo !== t.assignedTo) {
          changes.push(b.assignedTo ? `assigned to ${staffName(b.assignedTo)}` : 'unassigned');
          t.assignedTo = b.assignedTo;
        }
        if (changes.length) note(t, `${staffName(ctx.meId)}: ${changes.join('; ')}`);
        return { ticket: detail(t) };
      },
    ],
  ];
  return {
    routes,
    openCount: () => all().filter((t) => t.status === 'OPEN').length,
    forBooking: (reference) => all().filter((t) => t.booking?.reference === reference).map((t) => ({ reference: t.reference, subject: t.subject, status: t.status, createdAt: t.createdAt, messages: t.messages })),
    /** A customer's support requests (3.3), newest first. */
    forCustomer: (email) =>
      all()
        .filter((t) => t.contact.email.toLowerCase() === email.toLowerCase())
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((t) => ({ id: t.id, reference: t.reference, subject: t.subject, category: t.category, status: t.status, priority: t.priority, bookingReference: t.booking?.reference ?? null, createdAt: t.createdAt, resolvedAt: t.resolvedAt })),
  };
}

