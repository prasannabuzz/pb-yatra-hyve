import { Router, type Request } from 'express';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db/client';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { requirePermission } from '../modules/identity/staff-auth';
import {
  branchReport,
  consolidatedCsv,
  consolidatedStatement,
  createGroup,
  groupSchema,
  listGroups,
  moveSchema,
  moveSubAgent,
  setAgencyGroup,
  updateGroup,
} from '../modules/b2b/hierarchy.service';
import { hierarchyView } from '../modules/b2b/sub-agents.service';
import { period } from './finance.routes';

const MAX_STATEMENT_DAYS = 366;

/**
 * Operations (7.5), mounted under /api/admin: agency groups and the depth each allows, putting a top-level agency in
 * a group, moving a sub-agent to another parent, and an agency's whole branch (report and consolidated statement).
 */
export function adminHierarchyRoutes(): Router {
  const r = Router();
  const view = requirePermission('agency.view');
  const manage = requirePermission('agency.manage');
  const id = (req: Request) => parse(z.string().uuid(), req.params.id);
  const staff = (req: Request) => req.staff!.id;

  r.get(
    '/agency-groups',
    view,
    asyncHandler(async (_req, res) => {
      res.json({ groups: await listGroups() });
    }),
  );
  r.post(
    '/agency-groups',
    manage,
    asyncHandler(async (req, res) => {
      const g = await createGroup(staff(req), parse(groupSchema, req.body));
      await audit(req, 'agency.group.create', { type: 'agency_group', id: g.id }, { after: g });
      res.status(201).json({ group: (await listGroups()).find((x) => x.id === g.id) });
    }),
  );
  r.put(
    '/agency-groups/:id',
    manage,
    asyncHandler(async (req, res) => {
      const out = await updateGroup(staff(req), id(req), parse(groupSchema, req.body));
      await audit(req, 'agency.group.update', { type: 'agency_group', id: out.after.id }, { before: out.before, after: out.after });
      res.json({ group: (await listGroups()).find((x) => x.id === out.after.id) });
    }),
  );

  r.put(
    '/agencies/:id/group',
    manage,
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ groupId: z.string().uuid().nullable() }).strict(), req.body);
      const out = await setAgencyGroup(id(req), b.groupId);
      await audit(req, 'agency.group.assign', { type: 'agency', id: id(req) }, out);
      res.json({ hierarchy: await hierarchyView(id(req)) });
    }),
  );

  r.post(
    '/agencies/:id/move',
    manage,
    asyncHandler(async (req, res) => {
      const out = await moveSubAgent(staff(req), id(req), parse(moveSchema, req.body));
      await audit(req, 'agency.move', { type: 'agency', id: id(req) }, { ...out, reason: (req.body as { reason?: string }).reason });
      res.json({ hierarchy: await hierarchyView(id(req)) });
    }),
  );

  r.get(
    '/agencies/:id/branch',
    view,
    asyncHandler(async (req, res) => {
      await exists(id(req));
      const { from, to } = period(req.query);
      res.json(await branchReport(id(req), from, to));
    }),
  );

  r.get(
    '/agencies/:id/branch/statement',
    requirePermission('agency.view', 'finance.ledger.view'),
    asyncHandler(async (req, res) => {
      const a = await exists(id(req));
      const { from, to } = period(req.query);
      if (to.getTime() - from.getTime() > MAX_STATEMENT_DAYS * 86_400_000) throw new AppError('VALIDATION_ERROR', `A statement can cover up to ${MAX_STATEMENT_DAYS} days`);
      if (req.query.format === 'csv') {
        const s = await consolidatedStatement(a.id, from, to, Number.MAX_SAFE_INTEGER);
        await audit(req, 'agency.branch.statement.export', { type: 'agency', id: a.id }, { from: s.from, to: s.to, agencies: s.agencies.length, entries: s.entries.length });
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="branch-statement-${a.code}-${s.from}-to-${s.to}.csv"`);
        return res.send(consolidatedCsv(`Consolidated statement — ${a.code} ${a.tradeName ?? a.legalName} and its sub-agents`, s));
      }
      res.json({ statement: await consolidatedStatement(a.id, from, to, 500) });
    }),
  );

  return r;
}

async function exists(agencyId: string) {
  const [a] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, agencyId));
  if (!a) throw new AppError('NOT_FOUND', 'Agency not found');
  return a;
}
