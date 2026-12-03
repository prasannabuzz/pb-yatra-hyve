import { Router, type Request } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ESCALATION_LABELS, SUPPORT_CATEGORIES, SUPPORT_MESSAGE_MAX, SUPPORT_PRIORITIES, SUPPORT_STATUSES, SUPPORT_SUBJECT_MAX, type EscalationLevel } from '@yatrahyve/shared';
import { period } from './finance.routes';
import { slaPolicyViews, slaReport, updateSlaPolicies } from '../modules/support/sla.service';
import { limiter } from '../core/rate-limit';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { db, schema } from '../db/client';
import { grantSupportAccess, readSupportAccess } from '../modules/auth/auth';
import { authorizedBooking } from '../modules/bookings/booking-access';
import { requirePermission } from '../modules/identity/staff-auth';
import {
  addCustomerMessage,
  addStaffMessage,
  assignableStaff,
  createStaffTicket,
  createTicket,
  escalateTicket,
  customerResolve,
  customerTicketView,
  getTicketByRef,
  listCustomerTickets,
  queue,
  staffTicketDetail,
  TICKET_REF,
  updateTicket,
} from '../modules/support/support.service';

const REF = z.string().trim().toUpperCase().regex(TICKET_REF, 'Invalid support reference');
const message = z.string().trim().min(2, 'Please write a message').max(SUPPORT_MESSAGE_MAX);
const contact = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(254),
  phone: z.string().trim().max(20).nullish(),
});

const createSchema = z.object({
  category: z.enum(SUPPORT_CATEGORIES),
  subject: z.string().trim().min(3).max(SUPPORT_SUBJECT_MAX),
  message,
  bookingReference: z.string().trim().toUpperCase().nullish(),
  /** Needed only for a guest asking about no particular booking. */
  contact: contact.nullish(),
});

/** The customer may see a ticket they own (signed in) or that was granted to this browser. */
async function authorizedTicket(req: Request, reference: string) {
  const ref = parse(REF, reference);
  const t = await getTicketByRef(ref);
  const owns = !!req.customer && t.userId === req.customer.sub;
  const granted = readSupportAccess(req).includes(t.reference);
  if (owns || granted) return t;
  // 3.6: a request staff opened about a booking was sent to the booking's contact, so whoever can open
  // the booking can read it.
  if (t.openedBy && t.bookingId) {
    const [b] = await db().select({ reference: schema.bookings.reference }).from(schema.bookings).where(eq(schema.bookings.id, t.bookingId));
    const ok = b ? await authorizedBooking(req, b.reference).then(() => true, () => false) : false;
    if (ok) return t;
  }
  throw new AppError('NOT_FOUND', 'Support request not found');
}

/** Customer side: `/api/support/...`. */
export function supportRoutes(): Router {
  const r = Router();
  const writeLimiter = limiter(10 * 60_000, 10);

  r.post(
    '/support/tickets',
    writeLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(createSchema, req.body);
      const booking = body.bookingReference ? await authorizedBooking(req, body.bookingReference) : null;
      let who = body.contact ?? null;
      if (req.customer) {
        const [u] = await db().select().from(schema.users).where(eq(schema.users.id, req.customer.sub));
        who = { name: u.fullName, email: u.email, phone: u.phone };
      } else if (booking) {
        who = { name: booking.contactName, email: booking.contactEmail, phone: booking.contactPhone };
      }
      if (!who) throw new AppError('VALIDATION_ERROR', 'Tell us your name and email so we can reply');
      const ticket = await createTicket({
        category: body.category,
        subject: body.subject,
        message: body.message,
        booking: booking && { id: booking.id, reference: booking.reference, contactName: booking.contactName, contactEmail: booking.contactEmail, contactPhone: booking.contactPhone },
        userId: req.customer?.sub ?? null,
        contact: { name: who.name, email: who.email, phone: who.phone ?? null },
      });
      grantSupportAccess(req, res, ticket.reference);
      await audit(req, 'support.ticket.create', { type: 'support_ticket', id: ticket.id }, { category: ticket.category, booking: booking?.reference ?? null });
      res.status(201).json({ ticket: await customerTicketView(ticket) });
    }),
  );

  r.get(
    '/support/tickets',
    asyncHandler(async (req, res) => {
      const { booking } = parse(z.object({ booking: z.string().optional() }), req.query);
      const b = booking ? await authorizedBooking(req, booking) : null;
      res.json({ tickets: await listCustomerTickets({ userId: req.customer?.sub ?? null, references: readSupportAccess(req), bookingId: b?.id ?? null, staffOpenedOnBooking: !!b }) });
    }),
  );

  r.post(
    '/support/tickets/lookup',
    limiter(15 * 60_000, 10),
    asyncHandler(async (req, res) => {
      const { reference, email } = parse(z.object({ reference: REF, email: z.string().trim().toLowerCase().email() }), req.body);
      const [t] = await db()
        .select()
        .from(schema.supportTickets)
        .where(and(eq(schema.supportTickets.reference, reference), eq(schema.supportTickets.contactEmail, email)));
      if (!t) throw new AppError('NOT_FOUND', 'No support request matches that reference and email');
      grantSupportAccess(req, res, t.reference);
      res.json({ ticket: await customerTicketView(t) });
    }),
  );

  r.get(
    '/support/tickets/:ref',
    asyncHandler(async (req, res) => {
      res.json({ ticket: await customerTicketView(await authorizedTicket(req, String(req.params.ref))) });
    }),
  );

  r.post(
    '/support/tickets/:ref/messages',
    writeLimiter,
    asyncHandler(async (req, res) => {
      const t = await authorizedTicket(req, String(req.params.ref));
      const body = parse(z.object({ message }), req.body);
      await addCustomerMessage(t, body.message);
      res.json({ ticket: await customerTicketView(await getTicketByRef(t.reference)) });
    }),
  );

  r.post(
    '/support/tickets/:ref/resolve',
    asyncHandler(async (req, res) => {
      const t = await authorizedTicket(req, String(req.params.ref));
      await customerResolve(t);
      res.json({ ticket: await customerTicketView(await getTicketByRef(t.reference)) });
    }),
  );

  return r;
}

const page = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) });

/** Operations side: mounted at `/api/admin/support`. */
export function supportAdminRoutes(): Router {
  const r = Router();
  const staffCreateLimiter = limiter(10 * 60_000, 30);

  r.get(
    '/tickets',
    requirePermission('support.ticket.view'),
    asyncHandler(async (req, res) => {
      const q = parse(
        page.extend({
          status: z.enum([...SUPPORT_STATUSES, 'ACTIVE']).optional(),
          assigned: z.enum(['me', 'unassigned', 'any']).default('any'),
          category: z.enum(SUPPORT_CATEGORIES).optional(),
          priority: z.enum(SUPPORT_PRIORITIES).optional(),
          q: z.string().trim().max(80).optional(),
          booking: z.string().trim().toUpperCase().optional(),
          escalated: z.enum(['1', 'true']).optional(),
          overdue: z.enum(['1', 'true']).optional(),
        }),
        req.query,
      );
      let bookingId: string | undefined;
      if (q.booking) {
        const [b] = await db().select({ id: schema.bookings.id }).from(schema.bookings).where(eq(schema.bookings.reference, q.booking));
        if (!b) return res.json({ rows: [], total: 0, counts: {}, page: q.page, pageSize: q.pageSize });
        bookingId = b.id;
      }
      const flagged = !!q.escalated || !!q.overdue;
      const out = await queue({ ...q, q: q.q || undefined, bookingId, escalated: !!q.escalated, overdue: !!q.overdue, status: q.status ?? (bookingId || flagged ? undefined : 'ACTIVE') }, req.staff!.id);
      res.json({ ...out, page: q.page, pageSize: q.pageSize });
    }),
  );

  r.get(
    '/staff',
    requirePermission('support.ticket.view'),
    asyncHandler(async (_req, res) => {
      res.json({ staff: await assignableStaff() });
    }),
  );

  r.get(
    '/tickets/:ref',
    requirePermission('support.ticket.view'),
    asyncHandler(async (req, res) => {
      const t = await getTicketByRef(parse(REF, req.params.ref));
      res.json({ ticket: await staffTicketDetail(t) });
    }),
  );

  r.post(
    '/tickets/:ref/messages',
    requirePermission('support.ticket.manage'),
    asyncHandler(async (req, res) => {
      const t = await getTicketByRef(parse(REF, req.params.ref));
      const body = parse(z.object({ body: message, internal: z.boolean().default(false), status: z.enum(['PENDING_CUSTOMER', 'RESOLVED', 'CLOSED']).optional() }), req.body);
      await addStaffMessage(t, req.staff!.id, body);
      await audit(req, body.internal ? 'support.ticket.note' : 'support.ticket.reply', { type: 'support_ticket', id: t.id }, { status: body.internal ? null : (body.status ?? 'PENDING_CUSTOMER') });
      res.json({ ticket: await staffTicketDetail(await getTicketByRef(t.reference)) });
    }),
  );

  /** 3.6: staff open a request to write to the customer, e.g. from a cancellation or refund. */
  r.post(
    '/tickets',
    requirePermission('support.ticket.manage'),
    staffCreateLimiter,
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            bookingReference: z.string().trim().toUpperCase().min(4).max(12),
            category: z.enum(SUPPORT_CATEGORIES),
            subject: z.string().trim().min(3).max(SUPPORT_SUBJECT_MAX),
            message,
            cancellationId: z.string().uuid().optional(),
            refundId: z.string().uuid().optional(),
          })
          .strict(),
        req.body,
      );
      const [bk] = await db().select().from(schema.bookings).where(eq(schema.bookings.reference, b.bookingReference));
      if (!bk) throw new AppError('NOT_FOUND', 'Booking not found');
      if (b.cancellationId) {
        const [c] = await db().select({ id: schema.cancellations.id }).from(schema.cancellations).where(and(eq(schema.cancellations.id, b.cancellationId), eq(schema.cancellations.bookingId, bk.id)));
        if (!c) throw new AppError('VALIDATION_ERROR', 'That cancellation is not for this booking');
      }
      if (b.refundId) {
        const [rf] = await db().select({ id: schema.refunds.id }).from(schema.refunds).where(and(eq(schema.refunds.id, b.refundId), eq(schema.refunds.bookingId, bk.id)));
        if (!rf) throw new AppError('VALIDATION_ERROR', 'That refund is not for this booking');
      }
      const t = await createStaffTicket(
        { booking: { id: bk.id, reference: bk.reference, userId: bk.userId, contactName: bk.contactName, contactEmail: bk.contactEmail, contactPhone: bk.contactPhone }, category: b.category, subject: b.subject, message: b.message, cancellationId: b.cancellationId ?? null, refundId: b.refundId ?? null },
        req.staff!.id,
      );
      await audit(req, 'support.ticket.open', { type: 'support_ticket', id: t.id }, { booking: bk.reference, category: b.category, cancellationId: b.cancellationId ?? null, refundId: b.refundId ?? null });
      res.status(201).json({ ticket: await staffTicketDetail(t) });
    }),
  );

  /** 3.6: raise (support.ticket.manage) or lower (support.supervise) the escalation level. */
  r.post(
    '/tickets/:ref/escalate',
    requirePermission('support.ticket.manage', 'support.supervise'),
    asyncHandler(async (req, res) => {
      const t = await getTicketByRef(parse(REF, req.params.ref));
      const b = parse(z.object({ level: z.union([z.literal(0), z.literal(1), z.literal(2)]), reason: z.string().trim().min(5, 'Say why (at least 5 characters)').max(500) }).strict(), req.body);
      const perms = req.staff!.permissions;
      if (b.level > t.escalationLevel && !perms.has('support.ticket.manage')) throw new AppError('FORBIDDEN', 'You need support.ticket.manage to escalate');
      if (b.level < t.escalationLevel && !perms.has('support.supervise')) throw new AppError('FORBIDDEN', 'Only a supervisor can lower an escalation');
      await escalateTicket(t, b.level as EscalationLevel, b.reason, { id: req.staff!.id, name: req.staff!.fullName });
      await audit(req, 'support.ticket.escalate', { type: 'support_ticket', id: t.id }, { from: t.escalationLevel, to: b.level, toLabel: ESCALATION_LABELS[b.level as EscalationLevel], reason: b.reason });
      res.json({ ticket: await staffTicketDetail(await getTicketByRef(t.reference)) });
    }),
  );

  r.get('/sla', requirePermission('support.ticket.view', 'support.supervise'), asyncHandler(async (_req, res) => res.json({ policies: await slaPolicyViews() })));

  r.put(
    '/sla',
    requirePermission('support.supervise'),
    asyncHandler(async (req, res) => {
      const minutes = (lo: number, hi: number) => z.number().int().min(lo).max(hi);
      const b = parse(
        z.object({ policies: z.array(z.object({ priority: z.enum(SUPPORT_PRIORITIES), firstResponseMinutes: minutes(5, 20160), resolutionMinutes: minutes(15, 43200) }).strict()).min(1).max(4) }).strict(),
        req.body,
      );
      const out = await updateSlaPolicies(b.policies, req.staff!.id);
      await audit(req, 'support.sla.update', { type: 'support_sla', id: 'policies' }, out);
      res.json({ policies: await slaPolicyViews() });
    }),
  );

  r.get(
    '/sla-report',
    requirePermission('support.ticket.view', 'report.view'),
    asyncHandler(async (req, res) => {
      const { from, to } = period(req.query);
      res.json({ report: await slaReport(from, to) });
    }),
  );

  r.patch(
    '/tickets/:ref',
    requirePermission('support.ticket.manage'),
    asyncHandler(async (req, res) => {
      const t = await getTicketByRef(parse(REF, req.params.ref));
      const body = parse(
        z
          .object({ status: z.enum(SUPPORT_STATUSES).optional(), priority: z.enum(SUPPORT_PRIORITIES).optional(), assignedTo: z.string().uuid().nullable().optional() })
          .refine((v) => v.status !== undefined || v.priority !== undefined || v.assignedTo !== undefined, 'Nothing to change'),
        req.body,
      );
      await updateTicket(t, req.staff!.id, req.staff!.fullName, body);
      await audit(req, 'support.ticket.update', { type: 'support_ticket', id: t.id }, body);
      res.json({ ticket: await staffTicketDetail(await getTicketByRef(t.reference)) });
    }),
  );

  return r;
}
