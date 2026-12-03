/**
 * DEMO DATA — design preview only (/preview/admin): the support queue (2.4).
 *
 * Invented customer conversations about invented bookings. Replies, notes and changes only alter this
 * in-memory copy; no email is sent and nothing is stored.
 */
import {
  DEFAULT_SLA_TARGETS,
  ESCALATION_LABELS,
  STATUS_LABELS,
  SUPPORT_PRIORITIES,
  slaTimers,
  type AdminCustomerSupportTicket,
  type EscalationEventView,
  type EscalationLevel,
  type SlaPolicyView,
  type SlaReport,
  type SlaReportMetrics,
  type SlaTargets,
  type SupportLinks,
  type SupportTicketChip,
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
  cancellation: { id: string; status: string; reason: string | null; createdAt: string } | null;
  refund: { id: string; status: string; amount: number; createdAt: string } | null;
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
  // SLA and escalation (3.6)
  pausedSeconds: number;
  pausedSince: string | null;
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
  escalationLevel: EscalationLevel;
  escalations: EscalationEventView[];
  closedAt: string | null;
  autoClosed: boolean;
  reopenCount: number;
  openedBy: string | null;
  link: 'cancellation' | 'refund' | null;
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

export function supportDemo(ctx: DemoSupportContext): {
  routes: [string, RegExp, H][];
  openCount: () => number;
  escalatedCount: () => number;
  chips: (reference: string, kind: 'cancellation' | 'refund') => SupportTicketChip[];
  forBooking: (reference: string) => DemoBookingTicket[];
  refs: () => { id: string; reference: string }[];
  forCustomer: (email: string) => AdminCustomerSupportTicket[];
} {
  const policies: Record<SupportPriority, SlaPolicyView> = Object.fromEntries(
    SUPPORT_PRIORITIES.map((p) => [p, { priority: p, ...DEFAULT_SLA_TARGETS[p], updatedAt: null, updatedByName: null }]),
  ) as Record<SupportPriority, SlaPolicyView>;
  const targets = (p: SupportPriority): SlaTargets => policies[p];
  /** Tightest first, as the API lists them. */
  const ORDER = [...SUPPORT_PRIORITIES].reverse();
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
    const mk = (i: number, booking: DemoSupportBooking | null, t: Pick<Ticket, 'category' | 'subject' | 'status' | 'priority' | 'assignedTo' | 'createdAt' | 'messages'> & Partial<Ticket>, guest?: Ticket['contact']): Ticket => {
      const cust = t.messages.filter((m) => m.author === 'CUSTOMER');
      const staff = t.messages.filter((m) => m.author === 'STAFF' && !m.internal);
      const firstResponseAt = staff[0]?.createdAt ?? null;
      const tg = targets(t.priority);
      const done = t.status === 'RESOLVED' || t.status === 'CLOSED';
      const lastAt = t.messages.at(-1)!.createdAt;
      return {
        pausedSeconds: 0,
        pausedSince: t.status === 'OPEN' ? null : (staff.at(-1)?.createdAt ?? lastAt),
        firstResponseBreached: !!firstResponseAt && Date.parse(firstResponseAt) - Date.parse(t.createdAt) > tg.firstResponseMinutes * 60_000,
        resolutionBreached: false,
        escalationLevel: 0,
        escalations: [],
        closedAt: t.status === 'CLOSED' ? lastAt : null,
        autoClosed: false,
        reopenCount: 0,
        openedBy: null,
        link: null,
        ...t,
        id: `demo-ticket-${i}`,
        reference: ['SP4QX7KA', 'SP8RT2MD', 'SP3KW9PB', 'SP6NV4HC', 'SP2JD8LE', 'SP7YB5GF'][i - 1],
        booking,
        contact: guest ?? { name: booking!.customer.name, email: booking!.customer.email, phone: booking!.customer.phone, customerId: booking!.customer.registered ? booking!.customer.id : null },
        lastCustomerMessageAt: cust.at(-1)?.createdAt ?? null,
        lastStaffMessageAt: staff.at(-1)?.createdAt ?? null,
        firstResponseAt,
        resolvedAt: done ? lastAt : null,
      };
    };
    return [
      mk(1, find(['TICKETED']), {
        category: 'BOOKING_CHANGE', subject: 'Wrong spelling of surname on e-ticket', status: 'OPEN', priority: 'URGENT', assignedTo: null, createdAt: iso(1.5),
        firstResponseBreached: true, escalationLevel: 1,
        escalations: [{ fromLevel: 0, toLevel: 1, reason: 'No first response within 30 minutes', actorName: 'SLA check', automatic: true, at: iso(1) }],
        messages: [msg('CUSTOMER', 'My surname is printed “Shresta” instead of “Shrestha”. We fly tomorrow morning. Will the airline let me board?', 1.5)],
      }),
      mk(2, find(['REFUND_PENDING']), {
        category: 'REFUND', subject: 'When will I get my refund?', status: 'OPEN', priority: 'NORMAL', assignedTo: support?.id ?? null, createdAt: iso(30),
        pausedSeconds: 23 * 3600, escalationLevel: 1, link: 'refund',
        escalations: [{ fromLevel: 0, toLevel: 1, reason: 'Customer chasing; refund waiting for approval for 6 days', actorName: lead?.fullName ?? 'Staff', automatic: false, at: iso(2.6) }],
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
        category: 'CANCELLATION', subject: 'Please cancel my return flight only', status: 'OPEN', priority: 'NORMAL', assignedTo: null, createdAt: iso(6), link: 'cancellation',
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
    escalationLevel: t.escalationLevel,
    sla: slaTimers(facts(t), targets(t.priority)),
  });
  const detail = (t: Ticket): SupportTicketDetail => ({
    ...row(t),
    contactPhone: t.contact.phone,
    customerId: t.contact.customerId,
    resolvedAt: t.resolvedAt,
    closedAt: t.closedAt,
    escalations: t.escalations,
    links: linksOf(t),
    openedByStaff: t.openedBy ? staffName(t.openedBy) : null,
    messages: t.messages,
    booking: t.booking && { reference: t.booking.reference, status: t.booking.status, statusLabel: STATUS_LABELS[t.booking.status], productType: t.booking.productType, totalAmount: t.booking.totalAmount, travelDate: t.booking.travelDate, route: t.booking.route },
  });
  function facts(t: Ticket) {
    const tg = targets(t.priority);
    const created = Date.parse(t.createdAt);
    return {
      ...t,
      firstResponseDueAt: t.openedBy ? null : new Date(created + tg.firstResponseMinutes * 60_000).toISOString(),
      resolutionDueAt: new Date(created + tg.resolutionMinutes * 60_000).toISOString(),
    };
  }
  function linksOf(t: Ticket): SupportLinks {
    const c = t.link && t.booking?.cancellation;
    const r = t.link && t.booking?.refund;
    return {
      cancellation: c ? { id: c.id, status: c.status, reason: c.reason, requestedAt: c.createdAt } : null,
      refund: r ? { id: r.id, status: r.status, amount: r.amount, requestedAt: r.createdAt } : null,
    };
  }
  /** Same clock rules as the API's statusChange (3.6), on the in-memory copy. */
  function setStatus(t: Ticket, to: SupportStatus) {
    if (to === t.status) return;
    const now = new Date().toISOString();
    if (t.status === 'OPEN') {
      t.pausedSince = now;
      const due = Date.parse(facts(t).resolutionDueAt) + t.pausedSeconds * 1000;
      if ((to === 'RESOLVED' || to === 'CLOSED') && Date.now() > due) t.resolutionBreached = true;
    } else if (to === 'OPEN' && t.pausedSince) {
      t.pausedSeconds += Math.round((Date.now() - Date.parse(t.pausedSince)) / 1000);
      t.pausedSince = null;
      if (t.status === 'RESOLVED') t.reopenCount += 1;
    }
    if (to === 'RESOLVED') t.resolvedAt = now;
    else if (to === 'CLOSED') { t.resolvedAt ??= now; t.closedAt = now; }
    else t.resolvedAt = null;
    t.status = to;
  }
  const active = (t: Ticket) => t.status === 'OPEN' || t.status === 'PENDING_CUSTOMER';
  const overdue = (t: Ticket) => {
    const s = slaTimers(facts(t), targets(t.priority));
    return active(t) && (s.firstResponse.state === 'BREACHED' || s.resolution.state === 'BREACHED');
  };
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
        const flag = (k: string) => q.get(k) === '1' || q.get(k) === 'true';
        const status = q.get('status') ?? (booking || flag('escalated') || flag('overdue') ? null : 'ACTIVE');
        const term = q.get('q')?.toLowerCase();
        const list = all()
          .filter((t) => !status || (status === 'ACTIVE' ? t.status === 'OPEN' || t.status === 'PENDING_CUSTOMER' : t.status === status))
          .filter((t) => q.get('assigned') !== 'me' || t.assignedTo === ctx.meId)
          .filter((t) => q.get('assigned') !== 'unassigned' || !t.assignedTo)
          .filter((t) => !q.get('category') || t.category === q.get('category'))
          .filter((t) => !q.get('priority') || t.priority === q.get('priority'))
          .filter((t) => !booking || t.booking?.reference === booking)
          .filter((t) => !flag('escalated') || (t.escalationLevel > 0 && active(t)))
          .filter((t) => !flag('overdue') || overdue(t))
          .filter((t) => !term || [t.reference, t.subject, t.contact.email, t.contact.name, t.booking?.reference ?? ''].some((x) => x.toLowerCase().includes(term)))
          .sort((a, b) => b.escalationLevel - a.escalationLevel || PRIO[a.priority] - PRIO[b.priority] || Number(b.status === 'OPEN') - Number(a.status === 'OPEN') || (a.lastCustomerMessageAt ?? '').localeCompare(b.lastCustomerMessageAt ?? ''));
        const page = Math.max(1, Number(q.get('page') ?? 1));
        const pageSize = Math.min(100, Number(q.get('pageSize') ?? 25));
        const counts: Record<string, number> = {};
        for (const t of all()) counts[t.status] = (counts[t.status] ?? 0) + 1;
        counts.mine = all().filter((t) => t.assignedTo === ctx.meId && (t.status === 'OPEN' || t.status === 'PENDING_CUSTOMER')).length;
        counts.unassigned = all().filter((t) => !t.assignedTo && t.status === 'OPEN').length;
        counts.escalated = all().filter((t) => t.escalationLevel > 0 && active(t)).length;
        counts.overdue = all().filter(overdue).length;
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
          t.lastStaffMessageAt = new Date().toISOString();
          if (!t.firstResponseAt) {
            t.firstResponseAt = t.lastStaffMessageAt;
            const due = facts(t).firstResponseDueAt;
            t.firstResponseBreached = !!due && Date.now() > Date.parse(due);
          }
          setStatus(t, b.status ?? 'PENDING_CUSTOMER');
          t.assignedTo ??= ctx.meId;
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
          setStatus(t, b.status);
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
    [
      'POST',
      /^\/support\/tickets\/(\w+)\/escalate$/,
      (m, _q, b: { level: EscalationLevel; reason: string }) => {
        const t = byRef(m[1]);
        if (t.status === 'CLOSED') throw new ApiError(409, 'CONFLICT', 'This request is closed.');
        if (b.level === t.escalationLevel) throw new ApiError(409, 'CONFLICT', `Already at ${ESCALATION_LABELS[b.level]}.`);
        if ((b.reason ?? '').trim().length < 5) throw new ApiError(400, 'VALIDATION_ERROR', 'Say why, in a few words');
        t.escalations.unshift({ fromLevel: t.escalationLevel, toLevel: b.level, reason: b.reason.trim(), actorName: staffName(ctx.meId), automatic: false, at: new Date().toISOString() });
        note(t, `${staffName(ctx.meId)}: ${b.level > t.escalationLevel ? 'escalated' : 'lowered'} to ${ESCALATION_LABELS[b.level]}: ${b.reason.trim()}`);
        t.escalationLevel = b.level;
        return { ticket: detail(t) };
      },
    ],
    [
      'POST',
      /^\/support\/tickets$/,
      (_m, _q, b: { bookingReference: string; category: SupportCategory; subject: string; message: string; cancellationId?: string; refundId?: string }) => {
        const booking = ctx.bookings().find((x) => x.reference === b.bookingReference?.toUpperCase());
        if (!booking) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
        if (!b.subject?.trim() || !b.message?.trim()) throw new ApiError(400, 'VALIDATION_ERROR', 'Write a subject and a message');
        const now = new Date().toISOString();
        const t: Ticket = {
          id: `demo-ticket-${all().length + 1}`,
          reference: `SP${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
          category: b.category,
          subject: b.subject.trim(),
          status: 'PENDING_CUSTOMER',
          priority: 'NORMAL',
          booking,
          contact: { name: booking.customer.name, email: booking.customer.email, phone: booking.customer.phone, customerId: booking.customer.registered ? booking.customer.id : null },
          assignedTo: ctx.meId,
          createdAt: now,
          lastCustomerMessageAt: null,
          lastStaffMessageAt: now,
          firstResponseAt: now,
          resolvedAt: null,
          messages: [{ ...msg('STAFF', b.message.trim(), 0, ctx.meId) }],
          pausedSeconds: 0,
          pausedSince: now,
          firstResponseBreached: false,
          resolutionBreached: false,
          escalationLevel: 0,
          escalations: [],
          closedAt: null,
          autoClosed: false,
          reopenCount: 0,
          openedBy: ctx.meId,
          link: b.refundId ? 'refund' : b.cancellationId ? 'cancellation' : null,
        };
        all().unshift(t);
        toast('Demo: request opened here only. No email was sent.');
        return { ticket: detail(t) };
      },
    ],
    ['GET', /^\/support\/sla$/, () => ({ policies: ORDER.map((p) => policies[p]) })],
    [
      'PUT',
      /^\/support\/sla$/,
      (_m, _q, b: { policies: (SlaTargets & { priority: SupportPriority })[] }) => {
        for (const p of b.policies) {
          if (p.resolutionMinutes < p.firstResponseMinutes) throw new ApiError(400, 'VALIDATION_ERROR', `${p.priority}: resolution can’t be shorter than first response`);
        }
        const merged = ORDER.map((pr) => ({ ...policies[pr], ...b.policies.find((x) => x.priority === pr) }));
        for (let i = 1; i < merged.length; i++) {
          if (merged[i].firstResponseMinutes < merged[i - 1].firstResponseMinutes || merged[i].resolutionMinutes < merged[i - 1].resolutionMinutes)
            throw new ApiError(400, 'VALIDATION_ERROR', `${merged[i].priority} targets can’t be tighter than ${merged[i - 1].priority}`);
        }
        const at = new Date().toISOString();
        for (const p of merged) policies[p.priority] = { ...p, updatedAt: at, updatedByName: staffName(ctx.meId) };
        toast('Demo: targets changed here only.');
        return { policies: ORDER.map((p) => policies[p]) };
      },
    ],
    ['GET', /^\/support\/sla-report$/, (_m, q) => ({ report: report(q) })],
  ];

  function report(q: URLSearchParams): SlaReport {
    const to = q.get('to') ?? new Date().toISOString().slice(0, 10);
    const from = q.get('from') ?? new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
    const median = (xs: number[]) => {
      if (!xs.length) return null;
      const s = [...xs].sort((a, b) => a - b);
      const mid = s.length >> 1;
      return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
    };
    const metrics = (list: Ticket[]): SlaReportMetrics => {
      const responded = list.filter((t) => t.firstResponseAt && !t.openedBy);
      const frDone = list.filter((t) => !t.openedBy && (t.firstResponseAt || t.firstResponseBreached));
      const resolved = list.filter((t) => t.resolvedAt);
      return {
        created: list.length,
        responded: responded.length,
        firstResponseMet: responded.filter((t) => !t.firstResponseBreached).length,
        firstResponseRate: frDone.length ? responded.filter((t) => !t.firstResponseBreached).length / frDone.length : null,
        medianFirstResponseMinutes: median(responded.map((t) => (Date.parse(t.firstResponseAt!) - Date.parse(t.createdAt)) / 60_000)),
        resolved: resolved.length,
        resolutionMet: resolved.filter((t) => !t.resolutionBreached).length,
        resolutionRate: resolved.length ? resolved.filter((t) => !t.resolutionBreached).length / resolved.length : null,
        medianResolutionMinutes: median(resolved.map((t) => (Date.parse(t.resolvedAt!) - Date.parse(t.createdAt)) / 60_000 - t.pausedSeconds / 60)),
        escalated: list.filter((t) => t.escalationLevel > 0 || t.escalations.length).length,
      };
    };
    const list = all();
    const open = list.filter(active);
    const timers = open.map((t) => slaTimers(facts(t), targets(t.priority)));
    const agents = new Map<string | null, Ticket[]>();
    for (const t of list) agents.set(t.assignedTo, [...(agents.get(t.assignedTo) ?? []), t]);
    return {
      from,
      to,
      policies: ORDER.map((p) => policies[p]),
      totals: { ...metrics(list), autoClosed: list.filter((t) => t.autoClosed).length, reopened: list.filter((t) => t.reopenCount > 0).length },
      byPriority: ORDER.map((priority) => ({ priority, ...metrics(list.filter((t) => t.priority === priority)) })).filter((r) => r.created),
      byCategory: [...new Set(list.map((t) => t.category))].map((category) => ({ category, ...metrics(list.filter((t) => t.category === category)) })),
      byAgent: [...agents].map(([staffId, ts]) => ({ staffId, name: staffId ? staffName(staffId) : 'Unassigned', ...metrics(ts) })),
      now: {
        open: open.length,
        firstResponseOverdue: timers.filter((s) => s.firstResponse.state === 'BREACHED').length,
        resolutionOverdue: timers.filter((s) => s.resolution.state === 'BREACHED').length,
        atRisk: timers.filter((s) => s.firstResponse.state === 'AT_RISK' || s.resolution.state === 'AT_RISK').length,
        paused: timers.filter((s) => s.resolution.state === 'PAUSED').length,
        byLevel: { 0: open.filter((t) => t.escalationLevel === 0).length, 1: open.filter((t) => t.escalationLevel === 1).length, 2: open.filter((t) => t.escalationLevel === 2).length },
      },
      autoCloseDays: 7,
    };
  }
  return {
    routes,
    openCount: () => all().filter((t) => t.status === 'OPEN').length,
    escalatedCount: () => all().filter((t) => t.escalationLevel > 0 && active(t)).length,
    chips: (reference, kind) =>
      all()
        .filter((t) => t.booking?.reference === reference && (t.link === kind || (kind === 'refund' && t.category === 'REFUND') || (kind === 'cancellation' && t.category === 'CANCELLATION')))
        .map((t) => ({ reference: t.reference, status: t.status, escalationLevel: t.escalationLevel })),
    refs: () => all().map((t) => ({ id: t.id, reference: t.reference })),
    forBooking: (reference) => all().filter((t) => t.booking?.reference === reference).map((t) => ({ reference: t.reference, subject: t.subject, status: t.status, createdAt: t.createdAt, messages: t.messages })),
    /** A customer's support requests (3.3), newest first. */
    forCustomer: (email) =>
      all()
        .filter((t) => t.contact.email.toLowerCase() === email.toLowerCase())
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((t) => ({ id: t.id, reference: t.reference, subject: t.subject, category: t.category, status: t.status, priority: t.priority, bookingReference: t.booking?.reference ?? null, createdAt: t.createdAt, resolvedAt: t.resolvedAt })),
  };
}

