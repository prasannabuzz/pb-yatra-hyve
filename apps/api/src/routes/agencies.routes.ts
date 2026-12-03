import { Router } from 'express';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { AGENCY_STATUSES, DEFAULT_ROLES } from '@yatrahyve/shared';
import { db, schema } from '../db/client';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { maskValue } from '../core/mask';
import { requirePermission } from '../modules/identity/staff-auth';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../modules/identity/agency.service';
import { TOPUP_METHODS } from '@yatrahyve/shared';
import { cancelTopup, requestTopup, statementCsv, statementDates, walletStatement } from '../modules/ledger/ledger.service';
import { topupViews, walletSummary } from '../modules/ledger/ledger-views';
import { period } from './finance.routes';
import { agencyLogin, agencyPrincipal, clearAgencySession, requireAgency } from '../modules/identity/agency-auth';
import { limiter } from '../core/rate-limit';
import { getBookingByRef, toSummary } from '../modules/bookings/booking-view';
import { payFromWallet } from '../modules/payments/payment.service';
import { methodsForBooking } from '../modules/payments/payment-methods.service';

const uuid = z.string().uuid();
const AGENCY_ROLE_CODES = DEFAULT_ROLES.filter((r) => r.audience === 'AGENCY').map((r) => r.code) as [string, ...string[]];

/** Operations: agency records and their users (mounted under /api/admin/agencies). */
export function agencyAdminRoutes(): Router {
  const r = Router();

  r.get(
    '/',
    requirePermission('agency.view'),
    asyncHandler(async (req, res) => {
      const { status } = parse(z.object({ status: z.enum(AGENCY_STATUSES).optional() }), req.query);
      const rows = await db()
        .select()
        .from(schema.agencies)
        .where(status ? eq(schema.agencies.status, status) : undefined)
        .orderBy(desc(schema.agencies.createdAt))
        .limit(200);
      res.json({ agencies: rows });
    }),
  );

  r.get(
    '/:id',
    requirePermission('agency.view'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const [agency] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, id));
      if (!agency) throw new AppError('NOT_FOUND', 'Agency not found');
      const users = await db()
        .select({ id: schema.agencyUsers.id, email: schema.agencyUsers.email, fullName: schema.agencyUsers.fullName, isActive: schema.agencyUsers.isActive, lastLoginAt: schema.agencyUsers.lastLoginAt })
        .from(schema.agencyUsers)
        .where(eq(schema.agencyUsers.agencyId, id))
        .orderBy(asc(schema.agencyUsers.email));
      const roleLinks = users.length
        ? await db()
            .select({ agencyUserId: schema.agencyUserRoles.agencyUserId, code: schema.roles.code, name: schema.roles.name })
            .from(schema.agencyUserRoles)
            .innerJoin(schema.roles, eq(schema.roles.id, schema.agencyUserRoles.roleId))
            .where(inArray(schema.agencyUserRoles.agencyUserId, users.map((u) => u.id)))
        : [];
      const history = await db().select().from(schema.agencyStatusHistory).where(eq(schema.agencyStatusHistory.agencyId, id)).orderBy(desc(schema.agencyStatusHistory.createdAt));
      const subAgents = await db().select({ id: schema.agencies.id, code: schema.agencies.code, legalName: schema.agencies.legalName, status: schema.agencies.status }).from(schema.agencies).where(eq(schema.agencies.parentAgencyId, id));
      res.json({ agency, users: users.map((u) => ({ ...u, roles: roleLinks.filter((l) => l.agencyUserId === u.id).map(({ code, name }) => ({ code, name })) })), history, subAgents });
    }),
  );

  r.post(
    '/',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({
          legalName: z.string().trim().min(2).max(200),
          tradeName: z.string().trim().max(200).optional(),
          panVatNumber: z.string().trim().regex(/^\d{9}$/, 'PAN/VAT is 9 digits').optional(),
          email: z.string().trim().toLowerCase().email(),
          phone: z.string().trim().max(20).optional(),
          address: z.string().trim().max(500).optional(),
          parentAgencyId: uuid.optional(),
        }),
        req.body,
      );
      const a = await createAgency(body, req.staff!.id);
      await audit(req, 'agency.create', { type: 'agency', id: a.id }, { code: a.code, parent: body.parentAgencyId ?? null });
      res.status(201).json({ agency: a });
    }),
  );

  r.post(
    '/:id/status',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(z.object({ status: z.enum(AGENCY_STATUSES), reason: z.string().trim().min(3).max(500) }), req.body);
      const a = await changeAgencyStatus(id, body.status, req.staff!.id, body.reason);
      await audit(req, 'agency.status', { type: 'agency', id }, { status: body.status });
      res.json({ agency: a });
    }),
  );

  r.post(
    '/:id/users',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(
        z.object({
          email: z.string().trim().toLowerCase().email(),
          fullName: z.string().trim().min(2).max(120),
          phone: z.string().trim().max(20).optional(),
          password: z.string().min(12, 'Use at least 12 characters').max(128),
          roles: z.array(z.enum(AGENCY_ROLE_CODES)).min(1).max(5),
        }),
        req.body,
      );
      const u = await createAgencyUser({ agencyId: id, email: body.email, fullName: body.fullName, phone: body.phone, password: body.password, roleCodes: body.roles });
      await audit(req, 'agency.user.create', { type: 'agency_user', id: u.id }, { agencyId: id, email: maskValue(body.email), roles: body.roles });
      res.status(201).json({ id: u.id });
    }),
  );

  return r;
}

/** YatraHyve Business sign-in (mounted at /api/b2b). The portal itself arrives in Step 5. */
export function b2bAuthRoutes(): Router {
  const r = Router();
  r.post(
    '/auth/login',
    limiter(15 * 60_000, 10),
    asyncHandler(async (req, res) => {
      res.json({ user: agencyPrincipal(await agencyLogin(req, res)) });
    }),
  );
  r.post('/auth/logout', (_req, res) => {
    clearAgencySession(res);
    res.json({ ok: true });
  });
  r.get('/auth/me', requireAgency(), (req, res) => {
    res.json({ user: agencyPrincipal(req.agencyUser!) });
  });

  // ---------------- booking payment (1.7). Agency bookings only; wallet is the method offered today.
  const ownBooking = async (req: { agencyUser?: { agency: { id: string } } }, ref: string) => {
    const b = await getBookingByRef(parse(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,12}$/), ref));
    if (b.agencyId !== req.agencyUser!.agency.id) throw new AppError('NOT_FOUND', 'Booking not found');
    return b;
  };
  r.get(
    '/bookings/:ref/payment-methods',
    requireAgency('b2b.booking.view'),
    asyncHandler(async (req, res) => {
      const b = await ownBooking(req, String(req.params.ref));
      res.json({ methods: await methodsForBooking(req.ctx, b) });
    }),
  );
  r.post(
    '/bookings/:ref/pay',
    requireAgency('b2b.booking.create'),
    asyncHandler(async (req, res) => {
      const b = await ownBooking(req, String(req.params.ref));
      const { method } = parse(z.object({ method: z.literal('wallet') }), req.body);
      const p = await payFromWallet(req.ctx, b.reference, { agencyId: req.agencyUser!.agency.id, agencyUserId: req.agencyUser!.id });
      res.json({ payment: { id: p.id, method, status: p.status, amount: p.amount, walletJournal: p.gatewayReference }, booking: await toSummary(req.ctx, await getBookingByRef(b.reference)) });
    }),
  );

  // ---------------- wallet (1.5). Always scoped to the signed-in user's own agency.
  r.get(
    '/wallet',
    requireAgency('b2b.wallet.view'),
    asyncHandler(async (req, res) => {
      const agencyId = req.agencyUser!.agency.id;
      res.json({ wallet: await walletSummary(agencyId), topups: await topupViews({ agencyId, limit: 20 }) });
    }),
  );
  r.get(
    '/wallet/statement',
    requireAgency('b2b.wallet.view'),
    asyncHandler(async (req, res) => {
      const { from, to } = period(req.query);
      const s = await walletStatement(req.agencyUser!.agency.id, from, to);
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="statement-${s.agency.code}-${statementDates(s).from}-to-${statementDates(s).to}.csv"`);
        return res.send(statementCsv(s));
      }
      res.json({ statement: s });
    }),
  );
  r.post(
    '/wallet/topups',
    requireAgency('b2b.wallet.topup'),
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            amount: z.number().positive().max(100_000_000).multipleOf(0.01),
            method: z.enum(TOPUP_METHODS),
            bankReference: z.string().trim().min(3).max(80),
            depositedAt: z.iso.date().optional(),
            note: z.string().trim().max(500).optional(),
          })
          .strict(),
        req.body,
      );
      const agencyId = req.agencyUser!.agency.id;
      const t = await requestTopup({ ...b, agencyId, depositedAt: b.depositedAt ? new Date(`${b.depositedAt}T00:00:00+05:45`) : null, note: b.note ?? null, by: { agencyUserId: req.agencyUser!.id } });
      await audit(req, 'b2b.topup.request', { type: 'topup', id: t.id }, { amount: t.amount });
      res.status(201).json({ topup: (await topupViews({ agencyId, limit: 50 })).find((x) => x.id === t.id) });
    }),
  );
  r.post(
    '/wallet/topups/:id/cancel',
    requireAgency('b2b.wallet.topup'),
    asyncHandler(async (req, res) => {
      const t = await cancelTopup(parse(z.string().uuid(), req.params.id), req.agencyUser!.agency.id);
      await audit(req, 'b2b.topup.cancel', { type: 'topup', id: t.id });
      res.json({ ok: true });
    }),
  );
  return r;
}
