import { Router, type Request } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { INVOICE_KINDS, TOPUP_METHODS, TOPUP_PURPOSES } from '@yatrahyve/shared';
import { AppError } from '../core/errors';
import { db, schema } from '../db/client';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { requireAgency } from '../modules/identity/agency-auth';
import { agencyWalletView, attachSlip, isTopupGateway, startGatewayTopup, topupSlip, verifyTopupPayment } from '../modules/b2b/agency-wallet.service';
import { cancelTopup, requestTopup, statementCsv, statementDates, walletStatement } from '../modules/ledger/ledger.service';
import { topupViews } from '../modules/ledger/ledger-views';
import { renderStatementPdf } from '../modules/ledger/statement-pdf';
import { setAlertSettings } from '../modules/ledger/wallet-alerts';
import { getInvoice, listInvoices } from '../modules/finance/invoices.service';
import { renderInvoicePdf } from '../modules/finance/invoice-pdf';
import { period } from './finance.routes';
import { rawFile, sendPrivateFile, uploaded } from './agencies.routes';

/**
 * The wallet on YatraHyve Business (1.5, extended in 5.5), mounted under /api/b2b. Always the signed-in user's
 * own agency. Balance, credit and alerts; top-ups and credit repayments by bank deposit (with a slip) or online
 * through eSewa or Khalti; statements as CSV and PDF; the agency's invoices and credit notes.
 */
const money = z.coerce.number().positive().max(100_000_000).multipleOf(0.01);
const MAX_STATEMENT_DAYS = 366;

export function agencyWalletRoutes(): Router {
  const r = Router();
  const agencyOf = (req: Request) => req.agencyUser!.agency.id;
  const view = requireAgency('b2b.wallet.view');
  const topup = requireAgency('b2b.wallet.topup');
  const docs = requireAgency('b2b.wallet.view', 'b2b.report.view');
  const onlineLimiter = limiter(60_000, 10);
  const id = (req: Request) => parse(z.string().uuid(), req.params.id);

  r.get(
    '/wallet',
    view,
    asyncHandler(async (req, res) => {
      res.json(await agencyWalletView(req.ctx, agencyOf(req)));
    }),
  );

  /** Transactions with their references and running balance. `format=csv` or `pdf` downloads it. */
  r.get(
    '/wallet/statement',
    view,
    asyncHandler(async (req, res) => {
      const { from, to } = period(req.query);
      if (to.getTime() - from.getTime() > MAX_STATEMENT_DAYS * 86_400_000) throw new AppError('VALIDATION_ERROR', `A statement can cover up to ${MAX_STATEMENT_DAYS} days`);
      const s = await walletStatement(agencyOf(req), from, to);
      const format = req.query.format;
      if (format === 'csv' || format === 'pdf') {
        const p = statementDates(s);
        await audit(req, 'b2b.statement.export', { type: 'agency', id: agencyOf(req) }, { format, from: p.from, to: p.to, lines: s.lines.length });
        res.setHeader('Cache-Control', 'private, no-store');
        const name = `statement-${s.agency.code}-${p.from}-to-${p.to}`;
        if (format === 'csv') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
          return res.send(statementCsv(s));
        }
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
        return res.send(await renderStatementPdf(s));
      }
      res.json({ statement: s });
    }),
  );

  /** A deposit the agency has made (bank transfer, cheque, cash) for Finance to verify. Attach the slip next. */
  r.post(
    '/wallet/topups',
    topup,
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            amount: money,
            method: z.enum(TOPUP_METHODS),
            bankReference: z.string().trim().min(3).max(80),
            depositedAt: z.iso.date().optional(),
            note: z.string().trim().max(500).optional(),
            purpose: z.enum(TOPUP_PURPOSES).default('TOPUP'),
          })
          .strict(),
        req.body,
      );
      const agencyId = agencyOf(req);
      const t = await requestTopup({ ...b, agencyId, depositedAt: b.depositedAt ? new Date(`${b.depositedAt}T00:00:00+05:45`) : null, note: b.note ?? null, by: { agencyUserId: req.agencyUser!.id } });
      await audit(req, 'b2b.topup.request', { type: 'topup', id: t.id }, { amount: t.amount, purpose: t.purpose });
      res.status(201).json({ topup: (await topupViews({ agencyId, limit: 50 })).find((x) => x.id === t.id) });
    }),
  );

  /** Top up (or repay) online: returns where to send the browser; the wallet is credited once the gateway confirms. */
  r.post(
    '/wallet/topups/online',
    topup,
    onlineLimiter,
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ amount: money, gateway: z.string().refine(isTopupGateway, 'Choose eSewa or Khalti'), purpose: z.enum(TOPUP_PURPOSES).default('TOPUP') }).strict(), req.body);
      const out = await startGatewayTopup(req.ctx, { agencyId: agencyOf(req), agencyUserId: req.agencyUser!.id, amount: b.amount, gateway: b.gateway, purpose: b.purpose });
      await audit(req, 'b2b.topup.online', { type: 'topup', id: out.topupId }, { amount: b.amount, gateway: b.gateway, purpose: b.purpose });
      res.status(201).json({ reference: out.reference, initiation: out.initiation });
    }),
  );

  /** Ask the gateway again about an online top-up (the portal does this on return, and on "Check payment"). */
  r.post(
    '/wallet/topups/:id/verify',
    topup,
    asyncHandler(async (req, res) => {
      const agencyId = agencyOf(req);
      const tid = id(req);
      const mine = (await topupViews({ agencyId, limit: 200 })).find((x) => x.id === tid);
      if (!mine) throw new AppError('NOT_FOUND', 'Top-up not found');
      await verifyTopupPayment(req.ctx, tid);
      res.json({ topup: (await topupViews({ agencyId, limit: 200 })).find((x) => x.id === tid) });
    }),
  );

  r.post(
    '/wallet/topups/:id/slip',
    topup,
    rawFile,
    asyncHandler(async (req, res) => {
      const f = uploaded(req);
      const t = await attachSlip(agencyOf(req), id(req), f.bytes, f.fileName);
      await audit(req, 'b2b.topup.slip', { type: 'topup', id: t.id }, { size: t.slipSize });
      res.json({ topup: (await topupViews({ agencyId: agencyOf(req), limit: 200 })).find((x) => x.id === t.id) });
    }),
  );
  r.get(
    '/wallet/topups/:id/slip',
    view,
    asyncHandler(async (req, res) => {
      await sendPrivateFile(req, res, await topupSlip(id(req), agencyOf(req)));
    }),
  );

  r.post(
    '/wallet/topups/:id/cancel',
    topup,
    asyncHandler(async (req, res) => {
      const t = await cancelTopup(id(req), agencyOf(req));
      await audit(req, 'b2b.topup.cancel', { type: 'topup', id: t.id });
      res.json({ ok: true });
    }),
  );

  /** Low-balance and credit alert levels; null switches one off. */
  r.put(
    '/wallet/alerts',
    topup,
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            lowBalanceBelow: z.coerce.number().min(0).max(100_000_000).multipleOf(0.01).nullable(),
            creditUsePercent: z.coerce.number().int().min(1).max(100).nullable(),
          })
          .strict(),
        req.body,
      );
      const s = await setAlertSettings(agencyOf(req), b, req.agencyUser!.id);
      await audit(req, 'b2b.wallet.alerts', { type: 'agency', id: agencyOf(req) }, b);
      res.json({ alertSettings: { lowBalanceBelow: s.lowBalanceBelow, creditUsePercent: s.creditUsePercent } });
    }),
  );

  // ---------------- invoices and credit notes for the agency's bookings
  r.get(
    '/invoices',
    docs,
    asyncHandler(async (req, res) => {
      const q = parse(
        z.object({
          kind: z.enum(INVOICE_KINDS).optional(),
          q: z.string().trim().max(60).optional(),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
        }),
        { kind: req.query.kind || undefined, q: req.query.q || undefined, page: req.query.page },
      );
      const { from, to } = period({ from: req.query.from || '2020-01-01', to: req.query.to || undefined });
      const out = await listInvoices({ agencyId: agencyOf(req), from, to, kind: q.kind, q: q.q, page: q.page, pageSize: 25 });
      res.json({ invoices: out.invoices, total: out.total, page: q.page, pageSize: 25, sums: { total: out.sums.total } });
    }),
  );
  r.get(
    '/invoices/:id/pdf',
    docs,
    asyncHandler(async (req, res) => {
      const { invoice } = await getInvoice(id(req)).catch(() => ({ invoice: null }));
      const [b] = invoice ? await db().select({ agencyId: schema.bookings.agencyId }).from(schema.bookings).where(eq(schema.bookings.reference, invoice.bookingReference)) : [];
      if (!invoice || b?.agencyId !== agencyOf(req)) throw new AppError('NOT_FOUND', 'Invoice not found');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${invoice.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(await renderInvoicePdf(invoice));
    }),
  );

  return r;
}
