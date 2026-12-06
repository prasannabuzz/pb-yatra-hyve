import { Router, type Request } from 'express';
import { z } from 'zod';
import { ACCOUNT_TYPES, B2B_BOOKING_FILTER_STAGES, PRODUCT_TYPES, SUBAGENT_GRANTABLE_PERMISSIONS, SUBAGENT_USER_ROLES } from '@yatrahyve/shared';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import { listAgencyBookings } from '../modules/b2b/b2b-bookings.service';
import {
  addSubAgentUser,
  createSubAgent,
  listSubAgents,
  ownSubAgent,
  setSubAgentCreditLimit,
  setSubAgentStatus,
  setSubAgentUserActive,
  subAgentDetail,
  transferWithSubAgent,
  updateSubAgentSettings,
} from '../modules/b2b/sub-agents.service';
import { statementCsv, statementDates, walletStatement } from '../modules/ledger/ledger.service';
import {
  applyTemplate,
  branchReport,
  consolidatedCsv,
  consolidatedStatement,
  createTemplate,
  deleteTemplate,
  listTemplates,
  templateSchema,
  updateTemplate,
} from '../modules/b2b/hierarchy.service';
import { period } from './finance.routes';

/**
 * Sub-agents on YatraHyve Business (5.6), mounted under /api/b2b. Always the signed-in agency's own sub-agents:
 * another agency's sub-agent is "not found". Creating and managing them needs `b2b.subagent.manage`; their bookings
 * and figures can also be read with `b2b.report.view`.
 */
const money = z.coerce.number().min(0).max(100_000_000).multipleOf(0.01);
const text = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const phone = z
  .string()
  .trim()
  .regex(/^[0-9+\-\s]{6,20}$/, 'Enter a valid phone number')
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));
const perms = z.array(z.enum(SUBAGENT_GRANTABLE_PERMISSIONS)).max(SUBAGENT_GRANTABLE_PERMISSIONS.length);
const share = z.coerce.number().min(0).max(100).multipleOf(0.01);
const MAX_STATEMENT_DAYS = 366;

export function subAgentRoutes(): Router {
  const r = Router();
  const manage = requireAgency('b2b.subagent.manage');
  const read = requireAgency('b2b.subagent.manage', 'b2b.report.view');
  const createLimiter = limiter(60 * 60_000, 20);
  const me = (req: Request) => ({ agencyId: req.agencyUser!.agency.id, userId: req.agencyUser!.id });
  const sub = (req: Request) => parse(z.string().uuid(), req.params.id);

  r.get(
    '/subagents',
    read,
    asyncHandler(async (req, res) => {
      const p = req.query.from || req.query.to ? period(req.query) : undefined;
      res.json(await listSubAgents(me(req).agencyId, p));
    }),
  );

  r.post(
    '/subagents',
    manage,
    createLimiter,
    asyncHandler(async (req, res) => {
      const b = parse(
        z.object({
          legalName: text(200),
          tradeName: optional(200),
          panVatNumber: z
            .string()
            .trim()
            .regex(/^\d{9}$/, 'PAN/VAT is 9 digits')
            .optional()
            .nullable()
            .or(z.literal('').transform(() => null)),
          email: z.string().trim().toLowerCase().email(),
          phone,
          address: optional(300),
          city: optional(80),
          contactName: optional(120),
          contactPhone: phone,
          user: z.object({ fullName: text(120), email: z.string().trim().toLowerCase().email(), phone }),
          allowedPermissions: perms.optional(),
          commissionSharePercent: share.optional(),
          templateId: z.string().uuid().nullish(),
          accountType: z.enum(ACCOUNT_TYPES).optional(),
        }),
        req.body,
      );
      const { templateId, ...input } = b;
      if (templateId && !(await listTemplates(me(req).agencyId)).some((t) => t.id === templateId)) throw new AppError('NOT_FOUND', 'Template not found');
      const out = await createSubAgent(me(req), input);
      if (templateId) await applyTemplate(me(req), out.agency.id, templateId);
      await audit(req, 'b2b.subagent.create', { type: 'agency', id: out.agency.id }, { code: out.agency.code, parent: me(req).agencyId, user: out.user.id, share: b.commissionSharePercent ?? 0, accountType: out.agency.accountType });
      res.status(201).json({ subAgent: (await subAgentDetail(me(req).agencyId, out.agency.id)).subAgent, user: out.user, temporaryPassword: out.temporaryPassword });
    }),
  );

  r.get(
    '/subagents/:id',
    read,
    asyncHandler(async (req, res) => {
      res.json(await subAgentDetail(me(req).agencyId, sub(req)));
    }),
  );

  /** What the sub-agent's users may do, and the parent's share of its commission. */
  r.put(
    '/subagents/:id/settings',
    manage,
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ allowedPermissions: perms.optional(), commissionSharePercent: share.optional(), templateId: z.string().uuid().nullish() }).strict(), req.body);
      const { templateId, ...patch } = b;
      if (templateId !== undefined && patch.allowedPermissions) throw new AppError('VALIDATION_ERROR', 'Choose a template or permissions, not both');
      const out = await updateSubAgentSettings(me(req), sub(req), patch);
      await audit(req, 'b2b.subagent.settings', { type: 'agency', id: sub(req) }, { before: out.before, after: out.after });
      if (templateId !== undefined) {
        const t = await applyTemplate(me(req), sub(req), templateId);
        await audit(req, 'b2b.subagent.template.apply', { type: 'agency', id: sub(req) }, { templateId, before: t.before, after: t.after });
      }
      res.json(await subAgentDetail(me(req).agencyId, sub(req)));
    }),
  );

  r.post(
    '/subagents/:id/status',
    manage,
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ status: z.enum(['SUSPENDED', 'APPROVED']), reason: text(500) }), req.body);
      await setSubAgentStatus(me(req), sub(req), b.status, b.reason);
      await audit(req, b.status === 'SUSPENDED' ? 'b2b.subagent.suspend' : 'b2b.subagent.reactivate', { type: 'agency', id: sub(req) }, { reason: b.reason });
      res.json(await subAgentDetail(me(req).agencyId, sub(req)));
    }),
  );

  r.post(
    '/subagents/:id/users',
    manage,
    createLimiter,
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ fullName: text(120), email: z.string().trim().toLowerCase().email(), phone, role: z.enum(SUBAGENT_USER_ROLES) }), req.body);
      const out = await addSubAgentUser(me(req).agencyId, sub(req), b);
      await audit(req, 'b2b.subagent.user.create', { type: 'agency', id: sub(req) }, { user: out.user.id, role: b.role });
      res.status(201).json(out);
    }),
  );

  for (const action of ['enable', 'disable'] as const) {
    r.post(
      `/subagents/:id/users/:userId/${action}`,
      manage,
      asyncHandler(async (req, res) => {
        const userId = parse(z.string().uuid(), req.params.userId);
        const user = await setSubAgentUserActive(me(req).agencyId, sub(req), userId, action === 'enable');
        await audit(req, `b2b.subagent.user.${action}`, { type: 'agency', id: sub(req) }, { user: userId });
        res.json({ user });
      }),
    );
  }

  /** Give the sub-agent funds from the parent's wallet, or take back money it holds. */
  r.post(
    '/subagents/:id/transfers',
    manage,
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ direction: z.enum(['ALLOCATE', 'RECLAIM']), amount: money.refine((n) => n > 0, 'Enter an amount'), note: optional(200) }), req.body);
      const key = req.get('Idempotency-Key');
      const requestId = key ? parse(z.string().min(8).max(100), key) : undefined;
      const { journal, created } = await transferWithSubAgent(me(req), sub(req), { ...b, requestId: requestId ? `${me(req).agencyId}:${requestId}` : undefined });
      if (created) await audit(req, 'b2b.subagent.transfer', { type: 'agency', id: sub(req) }, { direction: b.direction, amount: b.amount, journal: journal.reference });
      res.status(created ? 201 : 200).json({ journalReference: journal.reference, ...(await subAgentDetail(me(req).agencyId, sub(req))) });
    }),
  );

  r.put(
    '/subagents/:id/credit-limit',
    manage,
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ amount: money, reason: text(300) }), req.body);
      await setSubAgentCreditLimit(me(req), sub(req), b.amount, b.reason);
      await audit(req, 'b2b.subagent.credit', { type: 'agency', id: sub(req) }, { amount: b.amount, reason: b.reason });
      res.json(await subAgentDetail(me(req).agencyId, sub(req)));
    }),
  );

  r.get(
    '/subagents/:id/statement',
    read,
    asyncHandler(async (req, res) => {
      await ownSubAgent(me(req).agencyId, sub(req));
      const { from, to } = period(req.query);
      if (to.getTime() - from.getTime() > MAX_STATEMENT_DAYS * 86_400_000) throw new AppError('VALIDATION_ERROR', `A statement can cover up to ${MAX_STATEMENT_DAYS} days`);
      const s = await walletStatement(sub(req), from, to);
      if (req.query.format === 'csv') {
        const p = statementDates(s);
        await audit(req, 'b2b.subagent.statement.export', { type: 'agency', id: sub(req) }, { from: p.from, to: p.to, lines: s.lines.length });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Content-Disposition', `attachment; filename="statement-${s.agency.code}-${p.from}-to-${p.to}.csv"`);
        res.send(statementCsv(s));
        return;
      }
      res.json(s);
    }),
  );

  /** The sub-agent's booking history (read-only for the parent). */
  r.get(
    '/subagents/:id/bookings',
    read,
    asyncHandler(async (req, res) => {
      await ownSubAgent(me(req).agencyId, sub(req));
      const q = parse(
        z.object({
          stage: z.enum(B2B_BOOKING_FILTER_STAGES).optional(),
          product: z.enum(PRODUCT_TYPES).optional(),
          q: z.string().trim().max(80).optional(),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
        }),
        { stage: req.query.stage || undefined, product: req.query.product || undefined, q: req.query.q || undefined, page: req.query.page },
      );
      const p = req.query.from || req.query.to ? period(req.query) : undefined;
      res.json(await listAgencyBookings({ agencyId: sub(req), ...q, from: p?.from, to: p?.to, pageSize: 20 }));
    }),
  );

  // ---------------------------------------------------------------- 7.5: permission templates

  r.get(
    '/subagent-templates',
    read,
    asyncHandler(async (req, res) => {
      res.json({ templates: await listTemplates(me(req).agencyId) });
    }),
  );
  r.post(
    '/subagent-templates',
    manage,
    asyncHandler(async (req, res) => {
      const t = await createTemplate(me(req), parse(templateSchema, req.body));
      await audit(req, 'b2b.subagent.template.create', { type: 'sub_agent_template', id: t.id }, { after: t });
      res.status(201).json({ template: t });
    }),
  );
  r.put(
    '/subagent-templates/:id',
    manage,
    asyncHandler(async (req, res) => {
      const out = await updateTemplate(me(req), sub(req), parse(templateSchema, req.body));
      await audit(req, 'b2b.subagent.template.update', { type: 'sub_agent_template', id: out.after.id }, { before: out.before, after: out.after, subAgents: out.subAgents });
      res.json({ template: out.after });
    }),
  );
  r.delete(
    '/subagent-templates/:id',
    manage,
    asyncHandler(async (req, res) => {
      const t = await deleteTemplate(me(req).agencyId, sub(req));
      await audit(req, 'b2b.subagent.template.delete', { type: 'sub_agent_template', id: t.id }, { before: t });
      res.status(204).end();
    }),
  );

  // ---------------------------------------------------------------- 7.5: the whole branch

  /** The agency and every sub-agent below it, at all levels, with wallets and figures for a period. */
  r.get(
    '/branch',
    read,
    asyncHandler(async (req, res) => {
      const p = req.query.from || req.query.to ? period(req.query) : undefined;
      const now = new Date();
      const npt = new Date(now.getTime() + 345 * 60_000);
      const from = p?.from ?? new Date(Date.UTC(npt.getUTCFullYear(), npt.getUTCMonth(), 1) - 345 * 60_000);
      const to = p?.to ?? new Date(Date.UTC(npt.getUTCFullYear(), npt.getUTCMonth() + 1, 1) - 345 * 60_000);
      res.json(await branchReport(me(req).agencyId, from, to));
    }),
  );

  /** Every wallet in the branch over a period, together; CSV with every entry. */
  r.get(
    '/branch/statement',
    requireAgency('b2b.subagent.manage', 'b2b.report.view', 'b2b.wallet.view'),
    asyncHandler(async (req, res) => {
      const { from, to } = period(req.query);
      if (to.getTime() - from.getTime() > MAX_STATEMENT_DAYS * 86_400_000) throw new AppError('VALIDATION_ERROR', `A statement can cover up to ${MAX_STATEMENT_DAYS} days`);
      if (req.query.format === 'csv') {
        const s = await consolidatedStatement(me(req).agencyId, from, to, Number.MAX_SAFE_INTEGER);
        await audit(req, 'b2b.branch.statement.export', { type: 'agency', id: me(req).agencyId }, { from: s.from, to: s.to, agencies: s.agencies.length, entries: s.entries.length });
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="branch-statement-${req.agencyUser!.agency.code}-${s.from}-to-${s.to}.csv"`);
        return res.send(consolidatedCsv(`Consolidated statement — ${req.agencyUser!.agency.code} ${req.agencyUser!.agency.name} and its sub-agents`, s));
      }
      res.json({ statement: await consolidatedStatement(me(req).agencyId, from, to, 500) });
    }),
  );

  return r;
}
