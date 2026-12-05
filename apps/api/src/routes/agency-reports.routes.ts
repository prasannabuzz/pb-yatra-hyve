import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AGENCY_REPORT_DIMENSIONS, AGENCY_STAFF_ROLES, type Permission } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import { agencyDashboard, agencyReport, agencyReportCsv, dashboardCsv, reportPeriod } from '../modules/b2b/agency-reports.service';
import { inviteStaff, listStaff, resetStaffPassword, setStaffActive, setStaffRole } from '../modules/b2b/agency-staff.service';

/**
 * The agency's dashboard, reports and staff on YatraHyve Business (5.7), mounted under /api/b2b. Always the
 * signed-in user's own agency (and, for the sub-agent report, its own sub-agents).
 * - Dashboard: `b2b.booking.view` or `b2b.report.view`; money needs `b2b.report.view`, the wallet `b2b.wallet.view`.
 * - Reports: `b2b.report.view`. Staff: `b2b.users.manage`.
 */
const periodQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });
const phone = z
  .string()
  .trim()
  .regex(/^[0-9+\-\s]{6,20}$/, 'Enter a valid phone number')
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));

function sendCsv(res: Response, name: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(csv);
}

export function agencyReportRoutes(): Router {
  const r = Router();
  const me = (req: Request) => ({ agencyId: req.agencyUser!.agency.id, userId: req.agencyUser!.id, code: req.agencyUser!.agency.code });
  const has = (req: Request, p: Permission) => req.agencyUser!.permissions.has(p);
  const period = (req: Request) => reportPeriod(parse(periodQuery, { from: req.query.from || undefined, to: req.query.to || undefined }));

  r.get(
    '/dashboard',
    requireAgency('b2b.booking.view', 'b2b.report.view'),
    asyncHandler(async (req, res) => {
      const p = period(req);
      const d = await agencyDashboard(me(req).agencyId, p, { money: has(req, 'b2b.report.view'), wallet: has(req, 'b2b.wallet.view') });
      if (req.query.format === 'csv') {
        await audit(req, 'b2b.report.export', { type: 'agency', id: me(req).agencyId }, { report: 'dashboard', from: p.from, to: p.to });
        return sendCsv(res, `dashboard-${me(req).code}-${p.from}-to-${p.to}.csv`, dashboardCsv(d));
      }
      res.json(d);
    }),
  );

  r.get(
    '/reports',
    requireAgency('b2b.report.view'),
    asyncHandler(async (req, res) => {
      const by = parse(z.enum(AGENCY_REPORT_DIMENSIONS).default('product'), req.query.by || undefined);
      const p = period(req);
      const report = await agencyReport(me(req).agencyId, by, p);
      if (req.query.format === 'csv') {
        await audit(req, 'b2b.report.export', { type: 'agency', id: me(req).agencyId }, { report: by, from: p.from, to: p.to, rows: report.rows.length });
        return sendCsv(res, `report-${by}-${me(req).code}-${p.from}-to-${p.to}.csv`, agencyReportCsv(report));
      }
      res.json(report);
    }),
  );

  // ---------------------------------------------------------------- staff

  const manage = requireAgency('b2b.users.manage');
  const user = (req: Request) => parse(z.string().uuid(), req.params.userId);

  r.get(
    '/staff',
    manage,
    asyncHandler(async (req, res) => {
      res.json(await listStaff(me(req).agencyId, me(req).userId));
    }),
  );

  r.post(
    '/staff',
    manage,
    limiter(60 * 60_000, 30),
    asyncHandler(async (req, res) => {
      const b = parse(
        z.object({
          fullName: z.string().trim().min(1).max(120),
          email: z.string().trim().toLowerCase().email(),
          phone,
          role: z.enum(AGENCY_STAFF_ROLES),
        }),
        req.body,
      );
      const out = await inviteStaff(me(req).agencyId, me(req).userId, b);
      await audit(req, 'b2b.staff.create', { type: 'agency_user', id: out.member.id }, { role: b.role });
      res.status(201).json(out);
    }),
  );

  r.put(
    '/staff/:userId/role',
    manage,
    asyncHandler(async (req, res) => {
      const { role } = parse(z.object({ role: z.enum(AGENCY_STAFF_ROLES) }), req.body);
      const out = await setStaffRole(me(req).agencyId, me(req).userId, user(req), role);
      await audit(req, 'b2b.staff.role', { type: 'agency_user', id: user(req) }, { before: out.before, after: [role] });
      res.json({ member: out.member });
    }),
  );

  for (const action of ['enable', 'disable'] as const) {
    r.post(
      `/staff/:userId/${action}`,
      manage,
      asyncHandler(async (req, res) => {
        const member = await setStaffActive(me(req).agencyId, me(req).userId, user(req), action === 'enable');
        await audit(req, `b2b.staff.${action}`, { type: 'agency_user', id: user(req) });
        res.json({ member });
      }),
    );
  }

  r.post(
    '/staff/:userId/reset-password',
    manage,
    limiter(60 * 60_000, 30),
    asyncHandler(async (req, res) => {
      const out = await resetStaffPassword(me(req).agencyId, me(req).userId, user(req));
      await audit(req, 'b2b.staff.password_reset', { type: 'agency_user', id: user(req) });
      res.json(out);
    }),
  );

  return r;
}
