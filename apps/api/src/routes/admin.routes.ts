import { adminDistributionRoutes } from './distribution.routes';
import { adminHierarchyRoutes } from './hierarchy.routes';
import { adminStorefrontRoutes } from './storefronts.routes';
import { Router } from 'express';
import { and, asc, desc, eq, gte, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { limiter } from '../core/rate-limit';
import { REFUND_STATUSES, ACCOUNT_REASON_MAX, ACCOUNT_REASON_MIN, BOOKING_STATUSES, CUSTOMER_SEGMENTS, CANCELLATION_STATUSES, CHANNELS, PRODUCT_TYPES, REPORT_EXPORTS, REPORT_GRANULARITIES, REPORT_MAX_DAYS, reportCsv, AUDIT_ACTOR_TYPES, type BookingStatus } from '@yatrahyve/shared';
import { db, schema } from '../db/client';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { maskValue } from '../core/mask';
import { transition } from '../core/state-machine';
import { adminAnalyticsRoutes } from './analytics.routes';
import { clearStaffSession, requirePermission, requireStaff, staffLogin, toPrincipal, type StaffActor } from '../modules/identity/staff-auth';
import { registerApprovalHandler, requestOrExecute } from '../modules/identity/approvals.service';
import { staffAccessRoutes } from './staff-access.routes';
import { supplierRoutes } from './suppliers.routes';
import { adminProductRoutes } from './products.routes';
import { adminMarketRoutes } from './markets.routes';
import { adminApiClientRoutes } from './public-api.routes';
import { adminTourRoutes } from './tours.routes';
import { adminRentalRoutes } from './rentals.routes';
import { adminEsimRoutes } from './esim.routes';
import { pricingRoutes } from './pricing.routes';
import { quotesFor } from '../modules/pricing/pricing.service';
import { syncBookingLedgerSafe } from '../modules/ledger/ledger.service';
import { financeRoutes, period } from './finance.routes';
import { auditCsv, auditPage, type AuditFilter } from '../modules/admin/audit-log.service';
import { supportAdminRoutes } from './support.routes';
import { jobRoutes, notificationRoutes } from './notifications.routes';
import { bankTransferRoutes, paymentMethodRoutes } from './payment-methods.routes';
import { syncAirports } from '../modules/airports/airports.service';
import { getBookingByRef, toSummary } from '../modules/bookings/booking-view';
import { queueRefund } from '../modules/bookings/orchestrator';
import { verifyPayment } from '../modules/payments/payment.service';
import { issueTickets, reconcileIssuance } from '../modules/tickets/ticketing.service';
import { runJobsOnce } from '../modules/jobs/reconciliation.job';
import { bookingRows, bookingsDaily, emailFromCustomerId, paymentStatusCondition, ticketStatusCondition } from '../modules/admin/admin-queries';
import { getCustomer, listCustomers, setCustomerActive } from '../modules/customers/customer-admin.service';
import { addDays, dashboardPerformance, nptToday, salesReport, type ReportQuery } from '../modules/reports/reports.service';
import { notifyRefund } from '../modules/notifications/booking-events';
import { addNote, bookingTimeline, cancellationQueue, listNotes } from '../modules/admin/booking-ops.service';
import { setSeatStatus } from '../modules/buses/bus.service';
import { invoicesForBooking } from '../modules/finance/invoices.service';
import { approveRefund, getRefund, listRefunds, recordRefundPaid, rejectRefund } from '../modules/finance/refunds.service';

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Not a date');

/** Report window: `from`/`to` (Nepal days, inclusive) or `days` back from today; at most REPORT_MAX_DAYS. */
function reportQuery(query: unknown): ReportQuery {
  const q = parse(
    z
      .object({
        from: isoDay.optional(),
        to: isoDay.optional(),
        days: z.coerce.number().int().min(1).max(REPORT_MAX_DAYS).optional(),
        granularity: z.enum(REPORT_GRANULARITIES).optional(),
        product: z.enum(PRODUCT_TYPES).optional(),
        channel: z.enum(CHANNELS).optional(),
      })
      .refine((x) => !(x.days && (x.from || x.to)), 'Use either days or from/to'),
    query,
  );
  const to = q.to ?? nptToday();
  const from = q.from ?? addDays(to, -((q.days ?? 30) - 1));
  const span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  if (span < 1) throw new AppError('VALIDATION_ERROR', '"from" must be on or before "to"');
  if (span > REPORT_MAX_DAYS) throw new AppError('VALIDATION_ERROR', `A report covers at most ${REPORT_MAX_DAYS} days`);
  return { from, to, granularity: q.granularity ?? (span > 120 ? 'month' : span > 45 ? 'week' : 'day'), product: q.product ?? null, channel: q.channel ?? null };
}

const page = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) });

interface RefundProcessPayload {
  refundId: string;
  gatewayReference: string;
}

/** Marks the refund paid out and closes the booking. Runs directly, or after approval. */
registerApprovalHandler<RefundProcessPayload>('refund.process', async (p, { req, requestedBy, approvedBy }) => {
  await db().transaction(async (tx) => {
    const [done] = await tx
      .update(schema.refunds)
      .set({ status: 'PROCESSED', gatewayReference: p.gatewayReference, processedBy: requestedBy, processedAt: new Date() })
      .where(and(eq(schema.refunds.id, p.refundId), eq(schema.refunds.status, 'PENDING')))
      .returning();
    if (!done) throw new AppError('CONFLICT', 'Refund is no longer waiting to be paid');
    await recordRefundPaid(tx, done.id, done.amount, p.gatewayReference, requestedBy);
    const [b] = await tx.select().from(schema.bookings).where(eq(schema.bookings.id, done.bookingId));
    if (b.status === 'REFUND_PENDING') {
      await transition(tx, b.id, 'REFUND_PENDING', 'REFUNDED', { type: 'admin', id: approvedBy }, `Refund processed (${p.gatewayReference})`);
    }
    await notifyRefund(tx, done.id, 'paid');
    return done.bookingId;
  }).then(syncBookingLedgerSafe);
  await audit(req, 'admin.refund.process', { type: 'refund', id: p.refundId }, { gatewayReference: p.gatewayReference, requestedBy, approvedBy });
  return { refundId: p.refundId };
});

/** What the Operations app receives about the signed-in person. `role` = primary role, for display. */
function opsPrincipal(a: StaffActor) {
  return { ...toPrincipal(a), role: a.roles[0]?.code ?? null };
}

export function adminRoutes(): Router {
  const r = Router();
  const loginLimiter = limiter(15 * 60_000, 10);

  // ---------------- auth (shared staff identity; this app needs ops.access)
  r.post(
    '/auth/login',
    loginLimiter,
    asyncHandler(async (req, res) => {
      const actor = await staffLogin(req, res, 'ops');
      res.json({ admin: opsPrincipal(actor) });
    }),
  );

  r.post('/auth/logout', (_req, res) => {
    clearStaffSession(res, 'ops');
    res.json({ ok: true });
  });

  // Everything below requires an Operations session.
  r.use(requireStaff('ops'));

  r.get('/auth/me', (req, res) => {
    res.json({ admin: opsPrincipal(req.staff!) });
  });

  // Staff accounts, roles & permissions, approval policies and the approvals queue.
  r.use(staffAccessRoutes());
  r.use('/suppliers', supplierRoutes());
  r.use('/pricing', pricingRoutes());
  r.use('/finance', financeRoutes());
  r.use(adminProductRoutes());
  r.use(adminMarketRoutes());
  r.use(adminApiClientRoutes());
  r.use(adminDistributionRoutes());
  r.use(adminHierarchyRoutes());
  r.use(adminStorefrontRoutes());
  r.use(adminTourRoutes());
  r.use(adminRentalRoutes());
  r.use(adminEsimRoutes());
  r.use('/notifications', notificationRoutes());
  r.use('/payment-methods', paymentMethodRoutes());
  r.use('/bank-transfers', bankTransferRoutes());
  r.use('/jobs', jobRoutes());
  r.use('/support', supportAdminRoutes());
  r.use('/analytics', adminAnalyticsRoutes());

  // ---------------- dashboard
  r.get(
    '/dashboard',
    requirePermission('dashboard.view'),
    asyncHandler(async (req, res) => {
      const startOfDay = new Date(new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10) + 'T00:00:00+05:45');
      const d30 = new Date(Date.now() - 30 * 86400_000);
      const byStatus = await db()
        .select({ status: schema.bookings.status, count: sql<number>`count(*)::int` })
        .from(schema.bookings)
        .groupBy(schema.bookings.status);
      const counts = Object.fromEntries(byStatus.map((s) => [s.status, s.count])) as Record<string, number>;
      const total = byStatus.reduce((s, x) => s + x.count, 0);
      const [today] = await db()
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.bookings)
        .where(gte(schema.bookings.createdAt, startOfDay));
      const revenue = async (since: Date) =>
        (
          await db()
            .select({
              gross: sql<number>`coalesce(sum(${schema.payments.verifiedAmount}),0)::float`,
              count: sql<number>`count(*)::int`,
            })
            .from(schema.payments)
            .where(and(eq(schema.payments.status, 'SUCCESS'), gte(schema.payments.verifiedAt, since)))
        )[0];
      const [netOwed] = await db()
        .select({
          net: sql<number>`coalesce(sum(${schema.bookings.netFareTotal}),0)::float`,
          fees: sql<number>`coalesce(sum(${schema.bookings.serviceFeeTotal}),0)::float`,
          revenue: sql<number>`coalesce(sum(${schema.bookings.markupTotal} + ${schema.bookings.serviceFeeTotal} - ${schema.bookings.discountTotal} - ${schema.bookings.agencyCommissionTotal}),0)::float`,
        })
        .from(schema.bookings)
        .where(and(eq(schema.bookings.status, 'TICKETED'), gte(schema.bookings.createdAt, d30)));
      const [pendingPayments] = await db()
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.payments)
        .where(eq(schema.payments.status, 'PENDING'));
      const [pendingTopups] = await db()
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.topupRequests)
        .where(eq(schema.topupRequests.status, 'PENDING'));
      const [refundsToApprove] = await db().select({ count: sql<number>`count(*)::int` }).from(schema.refunds).where(eq(schema.refunds.status, 'REQUESTED'));
      // Support tickets waiting for us (2.4).
      const [openSupport] = await db().select({ count: sql<number>`count(*)::int` }).from(schema.supportTickets).where(eq(schema.supportTickets.status, 'OPEN'));
      const [escalatedSupport] = await db()
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.supportTickets)
        .where(sql`${schema.supportTickets.escalationLevel} > 0 and ${schema.supportTickets.status} in ('OPEN','PENDING_CUSTOMER')`);
      // Bank transfers the payer has reported and finance hasn't confirmed yet (1.7).
      const [pendingBankTransfers] = await db()
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.payments)
        .where(and(eq(schema.payments.gateway, 'bank_transfer'), eq(schema.payments.status, 'PENDING'), sql`${schema.payments.depositReportedAt} is not null`));
      const [apiFailures] = await db()
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.apiTransactions)
        .where(and(sql`${schema.apiTransactions.outcome} <> 'SUCCESS'`, gte(schema.apiTransactions.createdAt, new Date(Date.now() - 86400_000))));
      const daily = await db()
        .select({
          day: sql<string>`to_char(${schema.payments.verifiedAt} at time zone 'Asia/Kathmandu', 'YYYY-MM-DD')`,
          amount: sql<number>`sum(${schema.payments.verifiedAmount})::float`,
          count: sql<number>`count(*)::int`,
        })
        .from(schema.payments)
        .where(and(eq(schema.payments.status, 'SUCCESS'), gte(schema.payments.verifiedAt, new Date(Date.now() - 14 * 86400_000))))
        .groupBy(sql`1`)
        .orderBy(sql`1`);
      const sum = (...k: BookingStatus[]) => k.reduce((s, x) => s + (counts[x] ?? 0), 0);
      res.json({
        totals: {
          bookings: total,
          today: today.count,
          pendingReservations: sum('PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING'),
          confirmedReservations: sum('RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'),
          paidAwaitingTicket: sum('PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'),
          ticketed: sum('TICKETED'),
          failed: sum('FAILED', 'TICKETING_FAILED'),
          needsAttention: sum('TICKETING_FAILED', 'CANCELLATION_REQUESTED', 'REFUND_PENDING'),
          pendingPayments: pendingPayments.count,
          pendingTopups: pendingTopups.count,
          refundsToApprove: refundsToApprove.count,
          pendingBankTransfers: pendingBankTransfers.count,
          openSupportTickets: openSupport.count,
          escalatedSupportTickets: escalatedSupport.count,
          openCancellations: sum('CANCELLATION_REQUESTED'),
          apiFailures24h: apiFailures.count,
          cancelled: sum('CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'),
        },
        byStatus: counts,
        revenue: {
          today: await revenue(startOfDay),
          last30Days: await revenue(d30),
          ticketedNetFare30d: netOwed.net,
          serviceFees30d: netOwed.fees,
          /** Markup + service fees − discounts − agency commission on ticketed bookings. */
          platformRevenue30d: netOwed.revenue,
          daily,
        },
        bookingsDaily: await bookingsDaily(30),
        // 3.2: sales performance (GBV, revenue, commissions, products, suppliers). Financial, so report.view only.
        performance: req.staff!.permissions.has('report.view') ? await dashboardPerformance() : null,
      });
    }),
  );

  // ---------------- bookings
  r.get(
    '/bookings',
    requirePermission('booking.view'),
    asyncHandler(async (req, res) => {
      const q = parse(
        page.extend({
          q: z.string().trim().max(80).optional(),
          /** One status or a comma-separated list. */
          status: z
            .string()
            .optional()
            .transform((v) => (v ? v.split(',').filter(Boolean) : []))
            .pipe(z.array(z.enum(BOOKING_STATUSES)).max(BOOKING_STATUSES.length)),
          travelDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          departFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          paymentStatus: z.enum(['SUCCESS', 'PENDING', 'FAILED', 'CANCELLED', 'REFUNDED', 'NONE']).optional(),
          ticketStatus: z.enum(['ISSUED', 'PENDING', 'FAILED', 'VOID', 'NONE']).optional(),
          sort: z.enum(['created', 'departure']).default('created'),
          product: z.enum(PRODUCT_TYPES).optional(),
          channel: z.enum(CHANNELS).optional(),
          agencyId: z.string().uuid().optional(),
        }),
        req.query,
      );
      const where: SQL[] = [];
      if (q.status.length) where.push(inArray(schema.bookings.status, q.status));
      if (q.product) where.push(eq(schema.bookings.productType, q.product));
      if (q.channel) where.push(eq(schema.bookings.channel, q.channel));
      if (q.agencyId) where.push(eq(schema.bookings.agencyId, q.agencyId));
      // Travel dates cover every product: flight segments and bus trips.
      const segmentsWhere = (c: SQL) => inArray(schema.bookings.id, db().select({ id: schema.bookingSegments.bookingId }).from(schema.bookingSegments).where(c));
      const busWhere = (c: SQL) => inArray(schema.bookings.id, db().select({ id: schema.bookingBusTrips.bookingId }).from(schema.bookingBusTrips).where(c));
      if (q.travelDate) where.push(or(segmentsWhere(eq(schema.bookingSegments.departureDate, q.travelDate)), busWhere(eq(schema.bookingBusTrips.departureDate, q.travelDate)))!);
      if (q.departFrom) where.push(or(segmentsWhere(and(eq(schema.bookingSegments.direction, 'OUTBOUND'), gte(schema.bookingSegments.departureDate, q.departFrom))!), busWhere(gte(schema.bookingBusTrips.departureDate, q.departFrom)))!);
      if (q.paymentStatus) where.push(paymentStatusCondition(q.paymentStatus));
      if (q.ticketStatus) where.push(ticketStatusCondition(q.ticketStatus));
      if (q.q) {
        const term = q.q.toUpperCase();
        const like = `%${q.q.replace(/[%_]/g, '')}%`;
        where.push(
          or(
            eq(schema.bookings.reference, term),
            eq(schema.bookings.pnr, term),
            ilike(schema.bookings.contactEmail, like),
            ilike(schema.bookings.contactName, like),
            inArray(
              schema.bookings.id,
              db()
                .select({ id: schema.bookingPassengers.bookingId })
                .from(schema.bookingPassengers)
                .where(or(ilike(schema.bookingPassengers.firstName, like), ilike(schema.bookingPassengers.lastName, like), ilike(sql`${schema.bookingPassengers.firstName} || ' ' || ${schema.bookingPassengers.lastName}`, like))),
            ),
            inArray(schema.bookings.id, db().select({ id: schema.tickets.bookingId }).from(schema.tickets).where(eq(schema.tickets.ticketNumber, term))),
          )!,
        );
      }
      const cond = where.length ? and(...where) : undefined;
      const [{ count }] = await db().select({ count: sql<number>`count(*)::int` }).from(schema.bookings).where(cond);
      const bookings = await bookingRows({ where: cond, orderBy: q.sort, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
      res.json({ total: count, page: q.page, pageSize: q.pageSize, bookings });
    }),
  );

  r.get(
    '/bookings/:ref',
    requirePermission('booking.view'),
    asyncHandler(async (req, res) => {
      const b = await getBookingByRef(String(req.params.ref));
      const [history, apiCalls, paymentEvents, reservations, notifications, cancellations, refunds] = await Promise.all([
        db().select().from(schema.bookingStatusHistory).where(eq(schema.bookingStatusHistory.bookingId, b.id)).orderBy(asc(schema.bookingStatusHistory.createdAt)),
        db().select().from(schema.apiTransactions).where(eq(schema.apiTransactions.bookingId, b.id)).orderBy(desc(schema.apiTransactions.createdAt)).limit(100),
        db()
          .select({ e: schema.paymentEvents })
          .from(schema.paymentEvents)
          .innerJoin(schema.payments, eq(schema.payments.id, schema.paymentEvents.paymentId))
          .where(eq(schema.payments.bookingId, b.id))
          .orderBy(asc(schema.paymentEvents.createdAt)),
        db().select().from(schema.reservations).where(eq(schema.reservations.bookingId, b.id)),
        db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.bookingId, b.id)).orderBy(asc(schema.notificationOutbox.createdAt)),
        db().select().from(schema.cancellations).where(eq(schema.cancellations.bookingId, b.id)),
        db().select().from(schema.refunds).where(eq(schema.refunds.bookingId, b.id)),
      ]);
      const [payments, notes] = await Promise.all([db().select().from(schema.payments).where(eq(schema.payments.bookingId, b.id)).orderBy(desc(schema.payments.createdAt)), listNotes(b.id)]);
      const timeline = await bookingTimeline({ booking: b, history, payments, paymentEvents: paymentEvents.map((x) => x.e), notifications, notes, cancellations, refunds });
      await audit(req, 'admin.booking.view', { type: 'booking', id: b.id });
      res.json({
        booking: await toSummary(req.ctx, b),
        internal: {
          id: b.id,
          provider: b.provider,
          providerTransactionId: b.providerTransactionId,
          netFareTotal: b.netFareTotal,
          markupTotal: b.markupTotal,
          serviceFeeTotal: b.serviceFeeTotal,
          discountTotal: b.discountTotal,
          agencyCommissionTotal: b.agencyCommissionTotal,
          agencyMarkupTotal: b.agencyMarkupTotal,
          ticketingAttempts: b.ticketingAttempts,
          reconcileAttempts: b.reconcileAttempts,
          lastError: b.lastError,
          updatedAt: b.updatedAt,
        },
        history,
        payments: payments.map((p) => ({ ...p, events: paymentEvents.filter((x) => x.e.paymentId === p.id).map((x) => x.e) })),
        reservations,
        apiCalls,
        // Messages about this booking (1.6 outbox). Recipient is the booking contact, already shown above.
        notifications: notifications.map((n) => ({ id: n.id, template: n.event, event: n.event, channel: n.channel, status: n.status, recipient: n.recipient, attempts: n.attempts, createdAt: n.createdAt, sentAt: n.sentAt, error: n.lastError, sensitive: n.sensitive })),
        cancellations,
        refunds,
        // Invoices show the supplier's net fare (margin), so finance only; null means "not allowed".
        invoices: req.staff!.permissions.has('finance.ledger.view') ? await invoicesForBooking(b.id) : null,
        notes,
        timeline,
        // Price quotes show margin, so they need pricing access; null means "not allowed", [] means "none".
        priceQuotes: req.staff!.permissions.has('pricing.view') || req.staff!.permissions.has('pricing.manage') ? await quotesFor(b.id) : null,
      });
    }),
  );

  r.post(
    '/bookings/:ref/reconcile',
    requirePermission('booking.reconcile'),
    asyncHandler(async (req, res) => {
      const b = await getBookingByRef(String(req.params.ref));
      const actor = { type: 'admin' as const, id: req.staff!.id };
      const pending = await db().select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'PENDING')));
      for (const p of pending) await verifyPayment(req.ctx, p.id, actor);
      const status = await reconcileIssuance(req.ctx, b.id, actor);
      await audit(req, 'admin.booking.reconcile', { type: 'booking', id: b.id }, { status });
      res.json({ booking: await toSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  r.post(
    '/bookings/:ref/retry-ticketing',
    requirePermission('booking.ticketing.retry'),
    asyncHandler(async (req, res) => {
      const b = await getBookingByRef(String(req.params.ref));
      if (b.status !== 'TICKETING_FAILED') throw new AppError('INVALID_STATE_TRANSITION', 'Only failed ticketing can be retried');
      await issueTickets(req.ctx, b.id, { type: 'admin', id: req.staff!.id });
      await audit(req, 'admin.booking.retry_ticketing', { type: 'booking', id: b.id });
      res.json({ booking: await toSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  /** Ticketing failed and won't be retried → refund the customer. */
  r.post(
    '/bookings/:ref/start-refund',
    requirePermission('refund.initiate'),
    asyncHandler(async (req, res) => {
      const b = await getBookingByRef(String(req.params.ref));
      const { amount, reason } = parse(z.object({ amount: z.number().positive().optional(), reason: z.string().trim().min(3).max(500) }), req.body);
      const [paid] = await db().select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')));
      if (!paid) throw new AppError('CONFLICT', 'No successful payment to refund');
      const refundAmount = amount ?? paid.verifiedAmount ?? paid.amount;
      if (refundAmount > (paid.verifiedAmount ?? paid.amount)) throw new AppError('VALIDATION_ERROR', 'Refund cannot exceed amount paid');
      await db().transaction(async (tx) => {
        await queueRefund(tx, { bookingId: b.id, payment: paid, amount: refundAmount, reason, actor: { type: 'admin', id: req.staff!.id }, from: ['TICKETING_FAILED', 'CANCELLED', 'EXPIRED'] });
      });
      await syncBookingLedgerSafe(b.id);
      await audit(req, 'admin.refund.start', { type: 'booking', id: b.id }, { amount: refundAmount });
      res.json({ booking: await toSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  /** Internal notes: staff-only, append-only, audited. */
  r.post(
    '/bookings/:ref/notes',
    requirePermission('booking.note.add'),
    limiter(60_000, 30),
    asyncHandler(async (req, res) => {
      const b = await getBookingByRef(String(req.params.ref));
      const { body } = parse(z.object({ body: z.string().trim().min(2, 'Write a note of at least 2 characters').max(2000) }), req.body);
      const note = await addNote(b.id, req.staff!, body);
      await audit(req, 'admin.booking.note', { type: 'booking', id: b.id }, { noteId: note.id, length: body.length });
      res.status(201).json({ note });
    }),
  );

  /** Cancellation requests across every product, with the open ones soonest-departure first. */
  r.get(
    '/cancellations',
    requirePermission('booking.view'),
    asyncHandler(async (req, res) => {
      const q = parse(page.extend({ status: z.enum(CANCELLATION_STATUSES).default('REQUESTED'), product: z.enum(PRODUCT_TYPES).optional() }), req.query);
      res.json(await cancellationQueue(q));
    }),
  );

  /** Resolve a customer cancellation request after handling it offline with the airline or bus operator. */
  r.post(
    '/bookings/:ref/cancellation',
    requirePermission('booking.cancellation.resolve'),
    asyncHandler(async (req, res) => {
      const b = await getBookingByRef(String(req.params.ref));
      const body = parse(
        z.object({ approve: z.boolean(), note: z.string().trim().min(3).max(1000), refundAmount: z.number().min(0).optional() }),
        req.body,
      );
      const [open] = await db().select().from(schema.cancellations).where(and(eq(schema.cancellations.bookingId, b.id), eq(schema.cancellations.status, 'REQUESTED')));
      if (!open) throw new AppError('CONFLICT', 'No open cancellation request');
      const actor = { type: 'admin' as const, id: req.staff!.id };
      await db().transaction(async (tx) => {
        await tx
          .update(schema.cancellations)
          .set({ status: body.approve ? 'APPROVED' : 'REJECTED', resolutionNote: body.note, resolvedBy: req.staff!.id, resolvedAt: new Date() })
          .where(eq(schema.cancellations.id, open.id));
        if (!body.approve) {
          await transition(tx, b.id, 'CANCELLATION_REQUESTED', 'TICKETED', actor, `Cancellation rejected: ${body.note}`);
          return;
        }
        const supplier = b.productType === 'BUS' ? 'operator' : 'airline';
        await transition(tx, b.id, 'CANCELLATION_REQUESTED', 'CANCELLED', actor, `Cancelled with the ${supplier}: ${body.note}`);
        await tx.update(schema.tickets).set({ status: 'VOID' }).where(eq(schema.tickets.bookingId, b.id));
        if (b.productType === 'BUS') await setSeatStatus(b.id, ['CONFIRMED'], 'CANCELLED', tx);
        if (body.refundAmount && body.refundAmount > 0) {
          const [paid] = await tx.select().from(schema.payments).where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')));
          if (!paid || body.refundAmount > (paid.verifiedAmount ?? paid.amount)) throw new AppError('VALIDATION_ERROR', 'Refund exceeds amount paid');
          await queueRefund(tx, { bookingId: b.id, payment: paid, amount: body.refundAmount, reason: 'Customer cancellation', actor, from: 'CANCELLED', transitionReason: 'Refund due after cancellation' });
        }
      });
      await syncBookingLedgerSafe(b.id);
      await audit(req, 'admin.cancellation.resolve', { type: 'booking', id: b.id }, { approve: body.approve, product: b.productType, refundAmount: body.refundAmount ?? 0 });
      res.json({ booking: await toSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  // ---------------- refunds (finance)
  r.get(
    '/refunds',
    requirePermission('payment.view'),
    asyncHandler(async (req, res) => {
      const q = parse(page.extend({ status: z.enum(REFUND_STATUSES).optional(), q: z.string().trim().max(80).optional() }), req.query);
      res.json(await listRefunds(q));
    }),
  );

  r.get(
    '/refunds/:id',
    requirePermission('payment.view'),
    asyncHandler(async (req, res) => res.json({ refund: await getRefund(parse(z.string().uuid(), req.params.id)) })),
  );

  /** Approve a requested refund (3.5). Not the person who started it. May lower the amount. */
  const refundDecisionLimiter = limiter(60_000, 30);
  r.post(
    '/refunds/:id/approve',
    requirePermission('refund.approve'),
    refundDecisionLimiter,
    asyncHandler(async (req, res) => {
      const id = parse(z.string().uuid(), req.params.id);
      const body = parse(z.object({ amount: z.number().positive().max(10_000_000).multipleOf(0.01).optional(), note: z.string().trim().max(500).optional() }).strict(), req.body);
      const out = await approveRefund(id, req.staff!.id, { amount: body.amount, note: body.note || null });
      await audit(req, 'admin.refund.approve', { type: 'refund', id }, { amount: out.amount, requested: out.requested, note: body.note || null });
      res.json({ refund: await getRefund(id) });
    }),
  );

  r.post(
    '/refunds/:id/reject',
    requirePermission('refund.approve'),
    refundDecisionLimiter,
    asyncHandler(async (req, res) => {
      const id = parse(z.string().uuid(), req.params.id);
      const body = parse(z.object({ reason: z.string().trim().min(5, 'Say why (at least 5 characters)').max(500) }).strict(), req.body);
      const out = await rejectRefund(id, req.staff!.id, body.reason);
      await audit(req, 'admin.refund.reject', { type: 'refund', id }, { reason: body.reason, bookingStatus: out.restored });
      res.json({ refund: await getRefund(id) });
    }),
  );

  /**
   * Record that a refund was paid out at the gateway. Maker-checker: with the refund.process approval
   * policy on, this creates an approval request and a second person with refund.process +
   * approval.decide completes it (see approvals routes).
   */
  r.post(
    '/refunds/:id/process',
    requirePermission('refund.process'),
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ gatewayReference: z.string().trim().min(3).max(100), note: z.string().trim().max(500).optional() }), req.body);
      const id = parse(z.string().uuid(), req.params.id);
      const [rf] = await db()
        .select({ refund: schema.refunds, reference: schema.bookings.reference })
        .from(schema.refunds)
        .innerJoin(schema.bookings, eq(schema.bookings.id, schema.refunds.bookingId))
        .where(eq(schema.refunds.id, id));
      if (!rf) throw new AppError('NOT_FOUND', 'Refund not found');
      if (rf.refund.status === 'REQUESTED') throw new AppError('CONFLICT', 'Approve this refund before paying it out');
      if (rf.refund.status !== 'PENDING') throw new AppError('CONFLICT', 'Refund is not waiting to be paid');
      const out = await requestOrExecute(req, 'refund.process', {
        payload: { refundId: id, gatewayReference: body.gatewayReference } satisfies RefundProcessPayload,
        amount: rf.refund.amount,
        entity: { type: 'refund', id },
        summary: `Refund NPR ${rf.refund.amount.toLocaleString('en-IN')} for ${rf.reference} (gateway ref ${body.gatewayReference})`,
        note: body.note ?? null,
      });
      if (out.status === 'PENDING_APPROVAL') return res.status(202).json({ status: out.status, approval: out.approval });
      res.json({ ok: true, status: out.status });
    }),
  );

  // ---------------- payments
  r.get(
    '/payments',
    requirePermission('payment.view'),
    asyncHandler(async (req, res) => {
      const q = parse(
        page.extend({
          status: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED']).optional(),
          gateway: z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,20}$/).optional(),
          q: z.string().trim().max(80).optional(),
        }),
        req.query,
      );
      const where: SQL[] = [];
      if (q.status) where.push(eq(schema.payments.status, q.status));
      if (q.gateway) where.push(eq(schema.payments.gateway, q.gateway));
      if (q.q) {
        const like = `%${q.q.replace(/[%_]/g, '')}%`;
        where.push(
          or(
            eq(schema.bookings.reference, q.q.toUpperCase()),
            ilike(schema.payments.merchantReference, like),
            ilike(schema.payments.gatewayReference, like),
            ilike(schema.bookings.contactName, like),
            ilike(schema.bookings.contactEmail, like),
          )!,
        );
      }
      const cond = where.length ? and(...where) : undefined;
      const [{ count }] = await db()
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.payments)
        .innerJoin(schema.bookings, eq(schema.bookings.id, schema.payments.bookingId))
        .where(cond);
      const rows = await db()
        .select({ payment: schema.payments, reference: schema.bookings.reference, customer: schema.bookings.contactName })
        .from(schema.payments)
        .innerJoin(schema.bookings, eq(schema.bookings.id, schema.payments.bookingId))
        .where(cond)
        .orderBy(desc(schema.payments.createdAt))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize);
      const refunds = rows.length
        ? await db()
            .select({ paymentId: schema.refunds.paymentId, status: schema.refunds.status, amount: schema.refunds.amount, createdAt: schema.refunds.createdAt })
            .from(schema.refunds)
            .where(inArray(schema.refunds.paymentId, rows.map((x) => x.payment.id)))
            .orderBy(desc(schema.refunds.createdAt))
        : [];
      res.json({
        total: count,
        payments: rows.map((x) => {
          const rf = refunds.find((r) => r.paymentId === x.payment.id);
          return { ...x, refund: rf ? { status: rf.status, amount: rf.amount } : null };
        }),
      });
    }),
  );

  // ---------------- customers
  r.get(
    '/customers',
    requirePermission('customer.view'),
    asyncHandler(async (req, res) => {
      const q = parse(page.extend({ q: z.string().trim().max(80).optional(), segment: z.enum(CUSTOMER_SEGMENTS).optional() }), req.query);
      res.json(await listCustomers(q));
    }),
  );

  r.get(
    '/customers/:id',
    requirePermission('customer.view'),
    asyncHandler(async (req, res) => {
      const email = emailFromCustomerId(String(req.params.id));
      const out = email ? await getCustomer(email) : null;
      if (!out) throw new AppError('NOT_FOUND', 'Customer not found');
      await audit(req, 'admin.customer.view', { type: 'customer', id: String(req.params.id).slice(0, 60) });
      res.json(out);
    }),
  );

  /**
   * Deactivate or reactivate a registered customer's account. Deactivating blocks sign-in and ends every
   * session; bookings are untouched. A reason is required, and both are audited.
   */
  for (const [action, active] of [['deactivate', false], ['reactivate', true]] as const) {
    r.post(
      `/customers/:id/${action}`,
      requirePermission('customer.manage'),
      limiter(60_000, 20),
      asyncHandler(async (req, res) => {
        const email = emailFromCustomerId(String(req.params.id));
        if (!email) throw new AppError('NOT_FOUND', 'Customer not found');
        const { reason } = parse(
          z.object({ reason: z.string().trim().min(ACCOUNT_REASON_MIN, `Give a reason of at least ${ACCOUNT_REASON_MIN} characters`).max(ACCOUNT_REASON_MAX) }),
          req.body,
        );
        const { userId } = await setCustomerActive(email, active, reason, req.staff!.id);
        await audit(req, `admin.customer.${action}`, { type: 'user', id: userId }, { reason });
        res.json(await getCustomer(email));
      }),
    );
  }

  // ---------------- reports
  r.get(
    '/reports',
    requirePermission('report.view'),
    asyncHandler(async (req, res) => {
      res.json(await salesReport(reportQuery(req.query)));
    }),
  );

  /** One report table as CSV. Exports leave the system, so each one is audited. */
  r.get(
    '/reports/export',
    requirePermission('report.view'),
    asyncHandler(async (req, res) => {
      const { view } = parse(z.object({ view: z.enum(REPORT_EXPORTS) }), { view: req.query.view });
      const q = reportQuery(req.query);
      const csv = reportCsv(await salesReport(q), view);
      await audit(req, 'admin.report.export', { type: 'report', id: view }, { from: q.from, to: q.to, granularity: q.granularity, product: q.product ?? null, channel: q.channel ?? null });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="yatrahyve-${view}-${q.from}-to-${q.to}.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(csv);
    }),
  );

  // ---------------- integration monitoring
  r.get(
    '/api-logs',
    requirePermission('integration.logs.view'),
    asyncHandler(async (req, res) => {
      const q = parse(
        page.extend({
          provider: z.string().max(40).optional(),
          operation: z.string().max(40).optional(),
          outcome: z.enum(['SUCCESS', 'HTTP_ERROR', 'TIMEOUT', 'NETWORK_ERROR', 'INVALID_RESPONSE', 'AUTH_FAILED', 'CIRCUIT_OPEN', 'RATE_LIMITED', 'FAILED']).optional(),
        }),
        req.query,
      );
      const where: SQL[] = [];
      if (q.provider) where.push(eq(schema.apiTransactions.provider, q.provider));
      if (q.operation) where.push(eq(schema.apiTransactions.operation, q.operation));
      if (q.outcome === 'FAILED') where.push(sql`${schema.apiTransactions.outcome} <> 'SUCCESS'`);
      else if (q.outcome) where.push(eq(schema.apiTransactions.outcome, q.outcome));
      const cond = where.length ? and(...where) : undefined;
      const [{ count }] = await db().select({ count: sql<number>`count(*)::int` }).from(schema.apiTransactions).where(cond);
      const rows = await db()
        .select()
        .from(schema.apiTransactions)
        .where(cond)
        .orderBy(desc(schema.apiTransactions.createdAt))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize);
      const summary = await db()
        .select({
          provider: schema.apiTransactions.provider,
          operation: schema.apiTransactions.operation,
          outcome: schema.apiTransactions.outcome,
          count: sql<number>`count(*)::int`,
          avgMs: sql<number>`coalesce(avg(${schema.apiTransactions.durationMs}),0)::int`,
        })
        .from(schema.apiTransactions)
        .where(gte(schema.apiTransactions.createdAt, new Date(Date.now() - 86400_000)))
        .groupBy(schema.apiTransactions.provider, schema.apiTransactions.operation, schema.apiTransactions.outcome);
      res.json({ total: count, logs: rows, summary24h: summary });
    }),
  );

  // ---------------- audit log (3.7)
  const auditQuery = z.object({
    area: z.string().regex(/^[a-z_]{2,30}$/).optional(),
    action: z.string().trim().regex(/^[a-z0-9_.]{2,60}$/).optional(),
    actorType: z.enum(AUDIT_ACTOR_TYPES).optional(),
    actorId: z.string().trim().max(60).optional(),
    entityType: z.string().trim().regex(/^[a-z_]{2,40}$/).optional(),
    entityId: z.string().trim().max(60).optional(),
    q: z.string().trim().max(80).optional(),
  });
  const auditFilter = (query: unknown): AuditFilter => {
    const p = period(query);
    const f = parse(auditQuery, query);
    if ((p.to.getTime() - p.from.getTime()) / 86400_000 > 366) throw new AppError('VALIDATION_ERROR', 'Choose at most 366 days');
    return { ...p, ...f, q: f.q || undefined };
  };
  const day = (d: Date) => new Date(d.getTime() + 5.75 * 3600_000).toISOString().slice(0, 10);

  r.get(
    '/audit-logs',
    requirePermission('audit.view'),
    asyncHandler(async (req, res) => {
      const f = auditFilter(req.query);
      const q = parse(page, req.query);
      res.json({ from: day(f.from), to: day(new Date(f.to.getTime() - 1)), ...(await auditPage(f, q.page, q.pageSize)) });
    }),
  );

  r.get(
    '/audit-logs/export',
    requirePermission('audit.view'),
    limiter(10 * 60_000, 20),
    asyncHandler(async (req, res) => {
      const f = auditFilter(req.query);
      const out = await auditCsv(f);
      const from = day(f.from);
      const to = day(new Date(f.to.getTime() - 1));
      // Exporting the trail is itself on the trail.
      await audit(req, 'audit.export', undefined, { from, to, area: f.area ?? null, action: f.action ?? null, actorType: f.actorType ?? null, actorId: f.actorId ?? null, entityType: f.entityType ?? null, entityId: f.entityId ?? null, q: f.q ?? null, rows: out.rows, truncated: out.truncated });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="yatrahyve-audit-${from}-to-${to}.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Export-Rows', String(out.rows));
      res.setHeader('X-Export-Truncated', String(out.truncated));
      res.send(out.csv);
    }),
  );

  // ---------------- system
  r.get('/system', requirePermission('system.view'), (req, res) => {
    const ctx = req.ctx;
    res.json({
      nodeEnv: ctx.env.NODE_ENV,
      airlines: ctx.airlines.all().map((p) => ({ code: p.code, name: p.airlineName, configured: p.isConfigured(), enabled: ctx.airlines.isEnabled(p.code), environment: p.environment(), mode: p.mode(), capabilities: p.capabilities })),
      paymentGateways: ctx.payments.all().map((g) => ({ code: g.code, name: g.displayName, configured: g.isConfigured(), environment: g.environment() })),
      email: { configured: ctx.mailer.isConfigured() },
      jobs: { enabled: ctx.env.JOBS_ENABLED, intervalSeconds: ctx.env.JOBS_INTERVAL_SECONDS },
      pricing: {
        // Markup, fees, discounts and commissions are pricing rules (Operations → Pricing) since 1.4.
        gstSectors: ctx.env.BUDDHA_AIR_GST_SECTORS,
      },
    });
  });

  r.post(
    '/system/sync-airports',
    requirePermission('system.operate'),
    asyncHandler(async (req, res) => {
      const out = await syncAirports(req.ctx);
      await audit(req, 'admin.airports.sync', undefined, out);
      res.json(out);
    }),
  );

  r.post(
    '/system/run-jobs',
    requirePermission('system.operate'),
    asyncHandler(async (req, res) => {
      const out = await runJobsOnce(req.ctx);
      await audit(req, 'admin.jobs.run', undefined, out);
      res.json(out);
    }),
  );

  return r;
}
