import express, { Router, type Request, type Response } from 'express';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AGENCY_CONTRACT_KINDS, AGENCY_DOCUMENT_KINDS, AGENCY_FILE_MAX_MB, AGENCY_STATUSES, DEFAULT_ROLES } from '@yatrahyve/shared';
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
import { agencyLogin, agencyPrincipal, clearAgencySession, requireAgency, requireAgencySession, startAgencySession } from '../modules/identity/agency-auth';
import {
  addDocument,
  agencyHistory,
  applicationView,
  approvalBlockers,
  attachContractFile,
  createContract,
  documentView,
  getContract,
  getDocument,
  listContracts,
  readAgencyFile,
  registerAgency,
  removeDocument,
  reviewDocument,
  submitApplication,
  terminateContract,
  updateAgencyDetails,
  updateApplication,
} from '../modules/identity/agency-onboarding';
import { AGENCY_RESET_CODE_TTL_MIN, requestAgencyPasswordReset, resetAgencyPassword, verifyAgencyResetCode } from '../modules/identity/agency-password-reset';
import { limiter } from '../core/rate-limit';
import { getBookingByRef, toSummary } from '../modules/bookings/booking-view';
import { payFromWallet } from '../modules/payments/payment.service';
import { methodsForBooking } from '../modules/payments/payment-methods.service';

const uuid = z.string().uuid();
const AGENCY_ROLE_CODES = DEFAULT_ROLES.filter((r) => r.audience === 'AGENCY').map((r) => r.code) as [string, ...string[]];

// ---------------------------------------------------------------- shared request shapes

const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));
const PHONE = z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number');
/** Agency business details, as the agency enters them and as Operations edits them. */
const details = z.object({
  legalName: z.string().trim().min(2, 'Enter the registered company name').max(200),
  tradeName: opt(200),
  panVatNumber: z.string().trim().regex(/^\d{9}$/, 'PAN/VAT is 9 digits'),
  email: z.string().trim().toLowerCase().email().max(254),
  phone: PHONE,
  address: z.string().trim().min(5, 'Enter the office address').max(500),
  city: z.string().trim().min(2).max(80),
  website: z
    .string()
    .trim()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => !v || /^https?:\/\/[^\s]+\.[^\s]+$/i.test(v), 'Enter a full web address, starting with https://'),
  licenceNumber: opt(60),
  contactName: z.string().trim().min(2, 'Enter the contact person').max(120),
  contactPhone: opt(20),
});
const PASSWORD = z.string().min(12, 'Use at least 12 characters').max(128);
const EMAIL = z.string().trim().toLowerCase().email().max(254);
const OTP = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');

/** Raw file uploads (agency documents, signed contracts): bytes in the body, the name in X-File-Name. */
const rawFile = express.raw({ type: () => true, limit: `${AGENCY_FILE_MAX_MB + 1}mb` });
function uploaded(req: Request) {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError('VALIDATION_ERROR', 'Send the file as the request body');
  const h = req.get('x-file-name');
  let name = 'document';
  try {
    if (h) name = decodeURIComponent(h);
  } catch {
    /* keep the default */
  }
  return { bytes: req.body as Buffer, fileName: name };
}

/** Private files go out with no caching, no sniffing and no scripts, inline (for review) or as a download. */
async function sendPrivateFile(req: Request, res: Response, f: { storageKey: string; contentType: string; fileName: string }) {
  const bytes = await readAgencyFile(f.storageKey);
  res.setHeader('Content-Type', f.contentType);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  const disposition = req.query.download ? 'attachment' : 'inline';
  res.setHeader('Content-Disposition', `${disposition}; filename="${f.fileName.replace(/[^\w.() -]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
  res.send(bytes);
}

/** Operations: agencies, their documents, status, users and contracts (mounted under /api/admin/agencies). */
export function agencyAdminRoutes(): Router {
  const r = Router();

  r.get(
    '/',
    requirePermission('agency.view'),
    asyncHandler(async (req, res) => {
      const q = parse(
        z.object({
          status: z.enum(AGENCY_STATUSES).optional(),
          q: z.string().trim().max(80).optional(),
          via: z.enum(['SELF', 'OPS']).optional(),
          page: z.coerce.number().int().min(1).default(1),
        }),
        req.query,
      );
      const A = schema.agencies;
      const term = q.q ? `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
      const where = and(
        isNull(A.deletedAt),
        q.status ? eq(A.status, q.status) : undefined,
        q.via ? eq(A.registeredVia, q.via) : undefined,
        term ? or(ilike(A.code, term), ilike(A.legalName, term), ilike(A.tradeName, term), ilike(A.email, term), ilike(A.panVatNumber, term), ilike(A.city, term)) : undefined,
      );
      const PAGE = 50;
      const rows = await db()
        .select({
          a: A,
          // Literal column names: Drizzle renders ${schema.x.col} unqualified inside a raw subquery.
          docsWaiting: sql<number>`(select count(*)::int from agency_documents d where d.agency_id = "agencies"."id" and d.status = 'PENDING' and d.deleted_at is null)`,
          parentCode: sql<string | null>`(select p.code from agencies p where p.id = "agencies"."parent_agency_id")`,
        })
        .from(A)
        .where(where)
        // Applications waiting for a decision come first, oldest first; then everything else, newest first.
        .orderBy(sql`case when ${A.status} = 'UNDER_REVIEW' then 0 else 1 end`, sql`case when ${A.status} = 'UNDER_REVIEW' then ${A.submittedAt} end asc`, desc(A.createdAt))
        .limit(PAGE)
        .offset((q.page - 1) * PAGE);
      const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(A).where(where);
      const counts = await db()
        .select({ status: A.status, n: sql<number>`count(*)::int` })
        .from(A)
        .where(isNull(A.deletedAt))
        .groupBy(A.status);
      res.json({
        total,
        page: q.page,
        pageSize: PAGE,
        counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
        agencies: rows.map(({ a, docsWaiting, parentCode }) => ({ ...a, docsWaiting, parentCode })),
      });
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
        .select({ id: schema.agencyUsers.id, email: schema.agencyUsers.email, fullName: schema.agencyUsers.fullName, phone: schema.agencyUsers.phone, isActive: schema.agencyUsers.isActive, lastLoginAt: schema.agencyUsers.lastLoginAt, createdAt: schema.agencyUsers.createdAt })
        .from(schema.agencyUsers)
        .where(and(eq(schema.agencyUsers.agencyId, id), isNull(schema.agencyUsers.deletedAt)))
        .orderBy(asc(schema.agencyUsers.email));
      const roleLinks = users.length
        ? await db()
            .select({ agencyUserId: schema.agencyUserRoles.agencyUserId, code: schema.roles.code, name: schema.roles.name })
            .from(schema.agencyUserRoles)
            .innerJoin(schema.roles, eq(schema.roles.id, schema.agencyUserRoles.roleId))
            .where(inArray(schema.agencyUserRoles.agencyUserId, users.map((u) => u.id)))
        : [];
      const subAgents = await db().select({ id: schema.agencies.id, code: schema.agencies.code, legalName: schema.agencies.legalName, status: schema.agencies.status }).from(schema.agencies).where(eq(schema.agencies.parentAgencyId, id));
      const docs = await db()
        .select({ d: schema.agencyDocuments, reviewer: schema.staffUsers.fullName })
        .from(schema.agencyDocuments)
        .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.agencyDocuments.reviewedBy))
        .where(and(eq(schema.agencyDocuments.agencyId, id), isNull(schema.agencyDocuments.deletedAt)))
        .orderBy(asc(schema.agencyDocuments.createdAt));
      res.json({
        agency,
        users: users.map((u) => ({ ...u, roles: roleLinks.filter((l) => l.agencyUserId === u.id).map(({ code, name }) => ({ code, name })) })),
        history: await agencyHistory(id, true),
        subAgents,
        documents: docs.map(({ d, reviewer }) => ({ ...documentView(d), reviewedByName: reviewer, uploadedBy: d.uploadedByStaffId ? 'YatraHyve' : 'Agency' })),
        contracts: await listContracts(id),
        approvalBlockers: await approvalBlockers(id),
      });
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
          city: z.string().trim().max(80).optional(),
          contactName: z.string().trim().max(120).optional(),
          parentAgencyId: uuid.optional(),
        }),
        req.body,
      );
      const a = await createAgency({ ...body, registeredVia: 'OPS' }, req.staff!.id);
      await audit(req, 'agency.create', { type: 'agency', id: a.id }, { code: a.code, parent: body.parentAgencyId ?? null });
      res.status(201).json({ agency: a });
    }),
  );

  r.patch(
    '/:id',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(details.partial().strict(), req.body);
      if (!Object.keys(body).length) throw new AppError('VALIDATION_ERROR', 'Nothing to change');
      const a = await updateAgencyDetails(id, body);
      await audit(req, 'agency.update', { type: 'agency', id }, { fields: Object.keys(body) });
      res.json({ agency: a });
    }),
  );

  r.post(
    '/:id/status',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(z.object({ status: z.enum(AGENCY_STATUSES), reason: z.string().trim().min(3, 'Give a reason: the agency sees it').max(1000) }), req.body);
      if (body.status === 'APPROVED') {
        const blockers = await approvalBlockers(id);
        if (blockers.length) throw new AppError('CONFLICT', `This agency can’t be approved yet. ${blockers.join(' ')}`, { blockers });
      }
      const a = await changeAgencyStatus(id, body.status, req.staff!.id, body.reason);
      await audit(req, 'agency.status', { type: 'agency', id }, { status: body.status, reason: body.reason });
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
          password: PASSWORD,
          roles: z.array(z.enum(AGENCY_ROLE_CODES)).min(1).max(5),
        }),
        req.body,
      );
      const u = await createAgencyUser({ agencyId: id, email: body.email, fullName: body.fullName, phone: body.phone, password: body.password, roleCodes: body.roles });
      await audit(req, 'agency.user.create', { type: 'agency_user', id: u.id }, { agencyId: id, email: maskValue(body.email), roles: body.roles });
      res.status(201).json({ id: u.id });
    }),
  );

  // ---------------- documents

  r.post(
    '/:id/documents',
    requirePermission('agency.manage'),
    rawFile,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const { kind } = parse(z.object({ kind: z.enum(AGENCY_DOCUMENT_KINDS) }), req.query);
      const d = await addDocument({ agencyId: id, kind, ...uploaded(req), by: { staffId: req.staff!.id } });
      await audit(req, 'agency.document.upload', { type: 'agency_document', id: d.id }, { agencyId: id, kind, size: d.size });
      res.status(201).json({ document: documentView(d) });
    }),
  );

  r.get(
    '/:id/documents/:docId/file',
    requirePermission('agency.view'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const d = await getDocument(id, parse(uuid, req.params.docId));
      // Opening an agency's KYC document is itself recorded.
      await audit(req, 'agency.document.view', { type: 'agency_document', id: d.id }, { agencyId: id, kind: d.kind });
      await sendPrivateFile(req, res, d);
    }),
  );

  r.post(
    '/:id/documents/:docId/review',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(z.object({ decision: z.enum(['ACCEPTED', 'REJECTED']), reason: z.string().trim().max(500).optional() }), req.body);
      const d = await reviewDocument(id, parse(uuid, req.params.docId), body.decision, body.reason || null, req.staff!.id);
      await audit(req, 'agency.document.review', { type: 'agency_document', id: d.id }, { agencyId: id, kind: d.kind, decision: body.decision, reason: body.reason ?? null });
      res.json({ document: documentView(d) });
    }),
  );

  // ---------------- contracts and agreements

  r.post(
    '/:id/contracts',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(
        z
          .object({
            kind: z.enum(AGENCY_CONTRACT_KINDS),
            title: z.string().trim().min(3).max(200),
            reference: opt(80),
            startsOn: z.iso.date(),
            endsOn: z.iso.date().optional().nullable(),
            notes: opt(2000),
          })
          .strict(),
        req.body,
      );
      const c = await createContract(id, body, req.staff!.id);
      await audit(req, 'agency.contract.create', { type: 'agency_contract', id: c.id }, { agencyId: id, kind: c.kind, startsOn: c.startsOn, endsOn: c.endsOn });
      res.status(201).json({ contract: (await listContracts(id)).find((x) => x.id === c.id) });
    }),
  );

  r.post(
    '/:id/contracts/:contractId/file',
    requirePermission('agency.manage'),
    rawFile,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const f = uploaded(req);
      const c = await attachContractFile(id, parse(uuid, req.params.contractId), f.bytes, f.fileName);
      await audit(req, 'agency.contract.file', { type: 'agency_contract', id: c.id }, { agencyId: id, size: c.size });
      res.json({ contract: (await listContracts(id)).find((x) => x.id === c.id) });
    }),
  );

  r.get(
    '/:id/contracts/:contractId/file',
    requirePermission('agency.view'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const c = await getContract(id, parse(uuid, req.params.contractId));
      if (!c.storageKey) throw new AppError('NOT_FOUND', 'No signed copy has been attached');
      await audit(req, 'agency.contract.view', { type: 'agency_contract', id: c.id }, { agencyId: id });
      await sendPrivateFile(req, res, { storageKey: c.storageKey, contentType: c.contentType!, fileName: c.fileName! });
    }),
  );

  r.post(
    '/:id/contracts/:contractId/terminate',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
      const c = await terminateContract(id, parse(uuid, req.params.contractId), reason);
      await audit(req, 'agency.contract.terminate', { type: 'agency_contract', id: c.id }, { agencyId: id, reason });
      res.json({ contract: (await listContracts(id)).find((x) => x.id === c.id) });
    }),
  );

  return r;
}

/** YatraHyve Business (mounted at /api/b2b): sign-in, registration, the agency's application, and business features. */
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
  // Agencies still applying can sign in: they see their application, and nothing else.
  r.get('/auth/me', requireAgencySession(), (req, res) => {
    res.json({ user: agencyPrincipal(req.agencyUser!) });
  });

  // ---------------- password reset (5.1). Always answers the same way, whether or not the email has an account.
  const resetLimiter = limiter(15 * 60_000, 10);
  r.post(
    '/auth/password/forgot',
    resetLimiter,
    asyncHandler(async (req, res) => {
      const { email } = parse(z.object({ email: EMAIL }), req.body);
      await requestAgencyPasswordReset(req.ctx, email);
      res.json({ ok: true, expiresInMinutes: AGENCY_RESET_CODE_TTL_MIN });
    }),
  );
  r.post(
    '/auth/password/verify',
    resetLimiter,
    asyncHandler(async (req, res) => {
      const { email, code } = parse(z.object({ email: EMAIL, code: OTP }), req.body);
      await verifyAgencyResetCode(email, code);
      res.json({ ok: true });
    }),
  );
  r.post(
    '/auth/password/reset',
    resetLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ email: EMAIL, code: OTP, password: PASSWORD }), req.body);
      const u = await resetAgencyPassword(body.email, body.code, body.password);
      await audit(req, 'b2b.password_reset', { type: 'agency_user', id: u.id }, { agencyId: u.agencyId });
      res.json({ ok: true });
    }),
  );

  // ---------------- registration (5.1)
  r.post(
    '/register',
    limiter(60 * 60_000, 10),
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({
          agency: details,
          user: z.object({ fullName: z.string().trim().min(2, 'Enter your name').max(120), email: EMAIL, phone: PHONE.optional().nullable(), password: PASSWORD }),
          acceptTerms: z.literal(true, 'Confirm the declaration to register'),
        }),
        req.body,
      );
      const { agency, userId } = await registerAgency({ agency: body.agency, user: body.user });
      const actor = await startAgencySession(req, res, userId);
      await audit(req, 'b2b.register', { type: 'agency', id: agency.id }, { code: agency.code, email: maskValue(body.user.email) });
      res.status(201).json({ user: agencyPrincipal(actor), application: await applicationView(agency.id) });
    }),
  );

  // ---------------- the agency's application (5.1). Open to every signed-in user of the agency; changes need b2b.profile.manage.
  const mine = (req: Request) => req.agencyUser!.agency.id;
  r.get(
    '/application',
    requireAgencySession(),
    asyncHandler(async (req, res) => {
      res.json({ application: await applicationView(mine(req)) });
    }),
  );
  r.patch(
    '/application',
    requireAgencySession('b2b.profile.manage'),
    asyncHandler(async (req, res) => {
      const body = parse(details.partial().strict(), req.body);
      if (!Object.keys(body).length) throw new AppError('VALIDATION_ERROR', 'Nothing to change');
      await updateApplication(mine(req), body);
      await audit(req, 'b2b.application.update', { type: 'agency', id: mine(req) }, { fields: Object.keys(body) });
      res.json({ application: await applicationView(mine(req)) });
    }),
  );
  r.post(
    '/application/documents',
    requireAgencySession('b2b.profile.manage'),
    limiter(60 * 60_000, 60),
    rawFile,
    asyncHandler(async (req, res) => {
      const { kind } = parse(z.object({ kind: z.enum(AGENCY_DOCUMENT_KINDS) }), req.query);
      const d = await addDocument({ agencyId: mine(req), kind, ...uploaded(req), by: { agencyUserId: req.agencyUser!.id } });
      await audit(req, 'b2b.document.upload', { type: 'agency_document', id: d.id }, { kind, size: d.size });
      res.status(201).json({ document: documentView(d), application: await applicationView(mine(req)) });
    }),
  );
  r.get(
    '/application/documents/:id/file',
    requireAgencySession(),
    asyncHandler(async (req, res) => {
      const d = await getDocument(mine(req), parse(uuid, req.params.id));
      await sendPrivateFile(req, res, d);
    }),
  );
  r.delete(
    '/application/documents/:id',
    requireAgencySession('b2b.profile.manage'),
    asyncHandler(async (req, res) => {
      const d = await removeDocument(mine(req), parse(uuid, req.params.id));
      await audit(req, 'b2b.document.remove', { type: 'agency_document', id: d.id }, { kind: d.kind });
      res.json({ application: await applicationView(mine(req)) });
    }),
  );
  r.post(
    '/application/submit',
    requireAgencySession('b2b.profile.manage'),
    asyncHandler(async (req, res) => {
      const { note } = parse(z.object({ note: z.string().trim().max(1000).optional() }), req.body ?? {});
      await submitApplication(mine(req), req.agencyUser!.id, note || null);
      await audit(req, 'b2b.application.submit', { type: 'agency', id: mine(req) });
      res.json({ application: await applicationView(mine(req)) });
    }),
  );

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
