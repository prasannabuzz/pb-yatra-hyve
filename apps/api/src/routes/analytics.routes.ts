/**
 * Advanced analytics (7.8):
 * - `/api/analytics/offer`: the consumer site reports choosing a flight (the one funnel step the server can't see);
 * - `/api/admin/analytics/*` (Operations, `report.view`): funnel, suppliers, margins, agencies, CSV, saved reports;
 * - `/api/b2b/analytics/*` (`b2b.report.view`): the agency's own funnel and earnings, CSV, saved reports.
 * See docs/analytics.md.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  AGENCY_REPORT_KINDS,
  ANALYTICS_CHANNELS,
  PRODUCT_TYPES,
  REPORT_SCHEDULES,
  REPORT_WINDOWS,
  SAVED_REPORT_KINDS,
  STAFF_REPORT_KINDS,
  type SavedReportKind,
} from '@yatrahyve/shared';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import { requirePermission } from '../modules/identity/staff-auth';
import { recordEvent, visitOf } from '../modules/analytics/collect';
import { agencyAnalytics, agencyPerformance, analyticsPeriod, funnelReport, marginsReport, supplierAnalytics } from '../modules/analytics/analytics.service';
import { allowedRecipients, analyticsCsv, deleteReport, listSavedReports, saveReport, savedReportCsv, sendReportNow, type Owner } from '../modules/analytics/saved-reports.service';
import { db, schema } from '../db/client';
import { eq } from 'drizzle-orm';

const product = z.enum(PRODUCT_TYPES).optional();
const channel = z.enum(ANALYTICS_CHANNELS).optional();
const filters = (q: Request['query']) => parse(z.object({ product, channel }), { product: q.product || undefined, channel: q.channel || undefined });
const reportBody = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(SAVED_REPORT_KINDS),
  window: z.enum(REPORT_WINDOWS),
  filters: z.object({ product: z.enum(PRODUCT_TYPES).nullish(), channel: z.enum(ANALYTICS_CHANNELS).nullish() }).optional(),
  schedule: z.enum(REPORT_SCHEDULES),
  recipients: z.array(z.string().trim().email().max(254)).max(20),
});

function sendCsv(res: Response, filename: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(csv);
}

/** Saved reports, shared by Operations and the Business portal. */
function savedReportRoutes(r: Router, ownerOf: (req: Request) => Owner, audience: string) {
  const id = (req: Request) => String(req.params.id);
  r.get('/reports', asyncHandler(async (req, res) => {
    const o = ownerOf(req);
    res.json({ reports: await listSavedReports(o), recipients: await allowedRecipients(o.kind === 'STAFF' ? { kind: 'STAFF' } : { kind: 'AGENCY', agencyId: o.agencyId }) });
  }));
  r.post('/reports', asyncHandler(async (req, res) => {
    const out = await saveReport(ownerOf(req), null, parse(reportBody, req.body));
    await audit(req, `${audience}.saved_report.create`, { type: 'saved_report', id: out.id }, { kind: out.kind, schedule: out.schedule, recipients: out.recipients.length });
    res.status(201).json({ report: out });
  }));
  r.put('/reports/:id', asyncHandler(async (req, res) => {
    const out = await saveReport(ownerOf(req), id(req), parse(reportBody, req.body));
    await audit(req, `${audience}.saved_report.update`, { type: 'saved_report', id: out.id }, { kind: out.kind, schedule: out.schedule, recipients: out.recipients.length });
    res.json({ report: out });
  }));
  r.delete('/reports/:id', asyncHandler(async (req, res) => {
    await deleteReport(ownerOf(req), id(req));
    await audit(req, `${audience}.saved_report.delete`, { type: 'saved_report', id: id(req) });
    res.json({ ok: true });
  }));
  r.get('/reports/:id/csv', asyncHandler(async (req, res) => {
    const out = await savedReportCsv(ownerOf(req), id(req));
    await audit(req, `${audience}.saved_report.export`, { type: 'saved_report', id: id(req) }, { rows: out.rows });
    sendCsv(res, out.filename, out.csv);
  }));
  r.post('/reports/:id/send', limiter(60_000, 5), asyncHandler(async (req, res) => {
    const out = await sendReportNow(ownerOf(req), id(req));
    await audit(req, `${audience}.saved_report.send`, { type: 'saved_report', id: id(req) }, out);
    res.json(out);
  }));
}

export function publicAnalyticsRoutes(): Router {
  const r = Router();
  /** The consumer site has chosen a flight: the server sees no request for that step. 204 whether recorded or not. */
  r.post('/analytics/offer', limiter(60_000, 60), asyncHandler(async (req, res) => {
    const body = parse(z.object({ product: z.enum(PRODUCT_TYPES), route: z.string().trim().max(40).regex(/^[A-Za-z0-9+-]*$/).optional() }), req.body);
    const visit = visitOf(req);
    let allowed = !!visit;
    if (visit && req.customer) {
      const [u] = await db().select({ ok: schema.users.marketingConsent }).from(schema.users).where(eq(schema.users.id, req.customer.sub));
      allowed = !!u?.ok;
    }
    if (visit && allowed && visit.channel !== 'B2B') await recordEvent({ ...visit, stage: 'OFFER', product: body.product, route: body.route?.toUpperCase() || null });
    res.status(204).end();
  }));
  return r;
}

export function adminAnalyticsRoutes(): Router {
  const r = Router();
  r.use(requirePermission('report.view'));
  r.get('/funnel', asyncHandler(async (req, res) => res.json(await funnelReport(analyticsPeriod(req.query), filters(req.query)))));
  r.get('/suppliers', asyncHandler(async (req, res) => res.json({ period: analyticsPeriod(req.query), suppliers: await supplierAnalytics(analyticsPeriod(req.query), filters(req.query).product) })));
  r.get('/margins', asyncHandler(async (req, res) => res.json(await marginsReport(analyticsPeriod(req.query), filters(req.query).product))));
  r.get('/agencies', asyncHandler(async (req, res) => {
    const p = analyticsPeriod(req.query);
    res.json({ period: p, agencies: await agencyPerformance(p) });
  }));
  /** One table as CSV. Exports leave the system, so each is audited. */
  r.get('/export', asyncHandler(async (req, res) => {
    const kind = parse(z.object({ kind: z.enum(SAVED_REPORT_KINDS) }), { kind: req.query.kind }).kind as SavedReportKind;
    if (!STAFF_REPORT_KINDS.includes(kind)) throw new AppError('VALIDATION_ERROR', 'Unknown report');
    const p = analyticsPeriod(req.query);
    const f = filters(req.query);
    const out = await analyticsCsv(kind, p, f);
    await audit(req, 'admin.analytics.export', { type: 'report', id: kind }, { from: p.from, to: p.to, ...f, rows: out.rows });
    sendCsv(res, `yatrahyve-${kind.replace('.', '-')}-${p.from}-to-${p.to}.csv`, out.csv);
  }));
  savedReportRoutes(r, (req) => ({ kind: 'STAFF', staffId: req.staff!.id }), 'admin');
  return r;
}

export function b2bAnalyticsRoutes(): Router {
  const r = Router();
  r.use('/analytics', requireAgency('b2b.report.view'));
  const owner = (req: Request): Owner => ({ kind: 'AGENCY', agencyId: req.agencyUser!.agency.id, agencyUserId: req.agencyUser!.id });
  r.get('/analytics', asyncHandler(async (req, res) => res.json(await agencyAnalytics(req.agencyUser!.agency.id, analyticsPeriod(req.query)))));
  r.get('/analytics/export', asyncHandler(async (req, res) => {
    const kind = parse(z.object({ kind: z.enum(SAVED_REPORT_KINDS) }), { kind: req.query.kind }).kind as SavedReportKind;
    if (!AGENCY_REPORT_KINDS.includes(kind)) throw new AppError('VALIDATION_ERROR', 'Unknown report');
    const p = analyticsPeriod(req.query);
    const out = await analyticsCsv(kind, p, {}, req.agencyUser!.agency.id);
    await audit(req, 'b2b.analytics.export', { type: 'report', id: kind }, { from: p.from, to: p.to, rows: out.rows });
    sendCsv(res, `${kind.replace('.', '-')}-${p.from}-to-${p.to}.csv`, out.csv);
  }));
  const sub = Router();
  savedReportRoutes(sub, owner, 'b2b');
  r.use('/analytics', sub);
  return r;
}
