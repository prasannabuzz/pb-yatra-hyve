import { Router, type Request } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { SUPPORT_CATEGORIES, SUPPORT_MESSAGE_MAX, SUPPORT_PRIORITIES, SUPPORT_STATUSES, SUPPORT_SUBJECT_MAX } from '@yatrahyve/shared';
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
  createTicket,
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
  if (!owns && !granted) throw new AppError('NOT_FOUND', 'Support request not found');
  return t;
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
      res.json({ tickets: await listCustomerTickets({ userId: req.customer?.sub ?? null, references: readSupportAccess(req), bookingId: b?.id ?? null }) });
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
        }),
        req.query,
      );
      let bookingId: string | undefined;
      if (q.booking) {
        const [b] = await db().select({ id: schema.bookings.id }).from(schema.bookings).where(eq(schema.bookings.reference, q.booking));
        if (!b) return res.json({ rows: [], total: 0, counts: {}, page: q.page, pageSize: q.pageSize });
        bookingId = b.id;
      }
      const out = await queue({ ...q, q: q.q || undefined, bookingId, status: q.status ?? (bookingId ? undefined : 'ACTIVE') }, req.staff!.id);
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
