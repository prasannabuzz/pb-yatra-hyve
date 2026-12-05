import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { INVOICE_KINDS, JOURNAL_KINDS, SETTLEMENT_STATUSES, TOPUP_METHODS, TOPUP_STATUSES } from '@yatrahyve/shared';
import { limiter } from '../core/rate-limit';
import { asyncHandler, audit, parse } from '../core/http';
import { AppError } from '../core/errors';
import { requirePermission } from '../modules/identity/staff-auth';
import { topupSlip } from '../modules/b2b/agency-wallet.service';
import { sendPrivateFile } from './agencies.routes';
import { registerApprovalHandler, requestOrExecute } from '../modules/identity/approvals.service';
import {
  decideTopup,
  postAdjustment,
  requestTopup,
  runLedgerCheck,
  setCreditLimit,
  statementCsv,
  statementCsvOf,
  statementDates,
  walletStatement,
  type AdjustmentPayload,
  type CreditLimitPayload,
} from '../modules/ledger/ledger.service';
import { createSettlement, discardSettlement, getSettlement, listSettlements, postSettlement, reconciliation } from '../modules/finance/reconciliation.service';
import { receivables, recordSupplierPayment, supplierPayable, supplierPayables, supplierStatement, type SupplierPaymentPayload } from '../modules/finance/payables.service';
import { getInvoice, invoiceRegisterCsv, listInvoices } from '../modules/finance/invoices.service';
import { accountViews, creditLimitHistory, journalViews, latestChecks, listJournals, topupViews, walletSummaries, walletSummary } from '../modules/ledger/ledger-views';

const uuid = z.string().uuid();
const amount = z.number().positive().max(100_000_000).multipleOf(0.01);
const reason = z.string().trim().min(5).max(300);
const page = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) });

/** Statement period from ?from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive, Nepal time). Defaults to the last 30 days. */
export function period(q: unknown) {
  const p = parse(z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }), q);
  const to = p.to ? new Date(`${p.to}T00:00:00+05:45`) : new Date(new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10) + 'T00:00:00+05:45');
  const toExclusive = new Date(to.getTime() + 86400_000);
  const from = p.from ? new Date(`${p.from}T00:00:00+05:45`) : new Date(toExclusive.getTime() - 30 * 86400_000);
  if (from >= toExclusive) throw new AppError('VALIDATION_ERROR', '"from" must be before "to"');
  return { from, to: toExclusive };
}

registerApprovalHandler<AdjustmentPayload>('finance.wallet.adjust', async (p, ctx) => {
  const { journal } = await postAdjustment(p, ctx);
  await audit(ctx.req, 'finance.wallet.adjust', { type: 'agency', id: p.agencyId }, { journal: journal.reference, direction: p.direction, amount: p.amount, requestedBy: ctx.requestedBy, approvedBy: ctx.approvedBy });
  return { journalReference: journal.reference };
});

registerApprovalHandler<CreditLimitPayload>('finance.credit.manage', async (p, ctx) => {
  const row = await setCreditLimit(p, ctx);
  await audit(ctx.req, 'finance.credit.set', { type: 'agency', id: p.agencyId }, { amount: p.amount, requestedBy: ctx.requestedBy, approvedBy: ctx.approvedBy });
  return { creditLimitId: row.id, amount: row.amount };
});

registerApprovalHandler<SupplierPaymentPayload>('finance.supplier.pay', async (p, ctx) => {
  const journal = await recordSupplierPayment(p, ctx);
  await audit(ctx.req, 'finance.supplier.pay', { type: 'supplier', id: p.code }, { journal: journal.reference, amount: p.amount, bankReference: p.bankReference, paidOn: p.paidOn, requestedBy: ctx.requestedBy, approvedBy: ctx.approvedBy });
  return { journalReference: journal.reference };
});

const isoDate = z.iso.date();
const gatewayCode = z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,20}$/);
const supplierCode = z.string().regex(/^[a-z0-9-]{2,40}$/);

/** Operations → Finance (mounted under /api/admin/finance). */
export function financeRoutes(): Router {
  const r = Router();
  const view = requirePermission('finance.ledger.view');

  r.get('/accounts', view, asyncHandler(async (_req, res) => res.json({ accounts: await accountViews(), checks: await latestChecks(1) })));

  r.get(
    '/journals',
    view,
    asyncHandler(async (req, res) => {
      const q = parse(page.extend({ kind: z.enum(JOURNAL_KINDS).optional(), agencyId: uuid.optional(), booking: z.string().trim().max(12).optional() }), req.query);
      res.json(await listJournals({ kind: q.kind, agencyId: q.agencyId, bookingRef: q.booking, page: q.page, pageSize: q.pageSize }));
    }),
  );

  r.get(
    '/journals/:id',
    view,
    asyncHandler(async (req, res) => {
      const [j] = await journalViews([parse(uuid, req.params.id)]);
      if (!j) throw new AppError('NOT_FOUND', 'Journal not found');
      res.json({ journal: j });
    }),
  );

  r.get('/wallets', view, asyncHandler(async (_req, res) => res.json({ wallets: await walletSummaries() })));

  r.get(
    '/wallets/:agencyId',
    view,
    asyncHandler(async (req, res) => {
      const agencyId = parse(uuid, req.params.agencyId);
      const [wallet, limits, topups] = await Promise.all([walletSummary(agencyId), creditLimitHistory(agencyId), topupViews({ agencyId, limit: 20 })]);
      res.json({ wallet, creditLimits: limits, topups });
    }),
  );

  r.get(
    '/wallets/:agencyId/statement',
    view,
    asyncHandler(async (req, res) => {
      const agencyId = parse(uuid, req.params.agencyId);
      const { from, to } = period(req.query);
      const s = await walletStatement(agencyId, from, to);
      await audit(req, 'finance.statement.view', { type: 'agency', id: agencyId }, { from, to, format: req.query.format === 'csv' ? 'csv' : 'json' });
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="statement-${s.agency.code}-${statementDates(s).from}-to-${statementDates(s).to}.csv"`);
        return res.send(statementCsv(s));
      }
      res.json({ statement: s });
    }),
  );

  /** Manual credit/debit. Maker-checker via the finance.wallet.adjust policy. */
  r.post(
    '/wallets/:agencyId/adjustments',
    requirePermission('finance.wallet.adjust'),
    asyncHandler(async (req, res) => {
      const agencyId = parse(uuid, req.params.agencyId);
      const b = parse(z.object({ direction: z.enum(['CREDIT', 'DEBIT']), amount, reason }).strict(), req.body);
      const w = await walletSummary(agencyId);
      const out = await requestOrExecute(req, 'finance.wallet.adjust', {
        payload: { requestId: randomUUID(), agencyId, ...b } satisfies AdjustmentPayload,
        amount: b.amount,
        entity: { type: 'agency_wallet', id: agencyId },
        summary: `${b.direction === 'CREDIT' ? 'Credit' : 'Debit'} NPR ${b.amount.toLocaleString('en-IN')} ${b.direction === 'CREDIT' ? 'to' : 'from'} ${w.agencyCode} ${w.agencyName} wallet: ${b.reason}`,
        note: b.reason,
      });
      if (out.status === 'PENDING_APPROVAL') return res.status(202).json({ status: out.status, approval: out.approval });
      res.json({ status: out.status, result: out.result, wallet: await walletSummary(agencyId) });
    }),
  );

  /** Change the credit limit. Maker-checker via the finance.credit.manage policy. */
  r.post(
    '/wallets/:agencyId/credit-limit',
    requirePermission('finance.credit.manage'),
    asyncHandler(async (req, res) => {
      const agencyId = parse(uuid, req.params.agencyId);
      const b = parse(z.object({ amount: z.number().min(0).max(100_000_000).multipleOf(0.01), reason }).strict(), req.body);
      const w = await walletSummary(agencyId);
      const out = await requestOrExecute(req, 'finance.credit.manage', {
        payload: { agencyId, ...b } satisfies CreditLimitPayload,
        amount: b.amount,
        entity: { type: 'agency_credit', id: agencyId },
        summary: `Set ${w.agencyCode} ${w.agencyName} credit limit from NPR ${w.creditLimit.toLocaleString('en-IN')} to NPR ${b.amount.toLocaleString('en-IN')}: ${b.reason}`,
        note: b.reason,
      });
      if (out.status === 'PENDING_APPROVAL') return res.status(202).json({ status: out.status, approval: out.approval });
      res.json({ status: out.status, wallet: await walletSummary(agencyId) });
    }),
  );

  r.get(
    '/topups',
    requirePermission('finance.ledger.view', 'finance.topup.verify'),
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ status: z.enum(TOPUP_STATUSES).optional() }), req.query);
      res.json({ topups: await topupViews({ status: q.status }) });
    }),
  );

  /** The deposit slip the agency attached (5.5), to check against the bank statement. */
  r.get(
    '/topups/:id/slip',
    requirePermission('finance.ledger.view', 'finance.topup.verify'),
    asyncHandler(async (req, res) => {
      const slip = await topupSlip(parse(uuid, req.params.id), null);
      await audit(req, 'finance.topup.slip.view', { type: 'topup', id: String(req.params.id) }, { agencyId: slip.agencyId });
      await sendPrivateFile(req, res, slip);
    }),
  );

  /** Record a deposit on the agency's behalf. A different person must verify it. */
  r.post(
    '/topups',
    requirePermission('finance.topup.verify'),
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            agencyId: uuid,
            amount,
            method: z.enum(TOPUP_METHODS),
            bankReference: z.string().trim().min(3).max(80),
            depositedAt: z.iso.date().optional(),
            note: z.string().trim().max(500).optional(),
          })
          .strict(),
        req.body,
      );
      const t = await requestTopup({ ...b, depositedAt: b.depositedAt ? new Date(`${b.depositedAt}T00:00:00+05:45`) : null, note: b.note ?? null, by: { staffId: req.staff!.id } });
      await audit(req, 'finance.topup.record', { type: 'topup', id: t.id }, { amount: t.amount, agencyId: t.agencyId });
      res.status(201).json({ topup: (await topupViews({ agencyId: t.agencyId, limit: 50 })).find((x) => x.id === t.id) });
    }),
  );

  for (const op of ['approve', 'reject'] as const) {
    r.post(
      `/topups/:id/${op}`,
      requirePermission('finance.topup.verify'),
      asyncHandler(async (req, res) => {
        const id = parse(uuid, req.params.id);
        const b = parse(z.object({ note: z.string().trim().max(500).optional() }), req.body ?? {});
        const t = await decideTopup(id, op === 'approve', req.staff!.id, b.note ?? null);
        await audit(req, `finance.topup.${op}`, { type: 'topup', id }, { amount: t.amount, agencyId: t.agencyId });
        res.json({ topup: (await topupViews({ agencyId: t.agencyId, limit: 50 })).find((x) => x.id === id), wallet: await walletSummary(t.agencyId) });
      }),
    );
  }

  // ---------------------------------------------------------------- 3.5: reconciliation
  r.get(
    '/reconciliation',
    requirePermission('finance.ledger.view', 'payment.view'),
    asyncHandler(async (req, res) => {
      const { from, to } = period(req.query);
      res.json({ reconciliation: await reconciliation(from, to) });
    }),
  );

  r.get(
    '/settlements',
    requirePermission('finance.ledger.view', 'finance.settlement.manage'),
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ gateway: gatewayCode.optional(), status: z.enum(SETTLEMENT_STATUSES).optional() }), req.query);
      res.json({ settlements: await listSettlements(q) });
    }),
  );

  r.get(
    '/settlements/:id',
    requirePermission('finance.ledger.view', 'finance.settlement.manage'),
    asyncHandler(async (req, res) => res.json({ settlement: await getSettlement(parse(uuid, req.params.id)) })),
  );

  const settlementLimiter = limiter(60_000, 10);
  /** Import a gateway settlement statement (CSV text). Matched against our payments; nothing is posted yet. */
  r.post(
    '/settlements',
    requirePermission('finance.settlement.manage'),
    settlementLimiter,
    asyncHandler(async (req, res) => {
      const b = parse(
        z
          .object({
            gateway: gatewayCode,
            settlementDate: isoDate,
            bankReference: z.string().trim().min(3).max(100),
            csv: z.string().min(10).max(1_900_000),
            note: z.string().trim().max(500).optional(),
          })
          .strict(),
        req.body,
      );
      if (b.settlementDate > new Date(Date.now() + 345 * 60_000).toISOString().slice(0, 10)) throw new AppError('VALIDATION_ERROR', 'The settlement date is in the future');
      const id = await createSettlement({ ...b, note: b.note || null, staffId: req.staff!.id });
      const settlement = await getSettlement(id);
      await audit(req, 'finance.settlement.import', { type: 'gateway_settlement', id }, { gateway: b.gateway, bankReference: b.bankReference, lines: settlement.lineCount, exceptions: settlement.exceptionCount, gross: settlement.gross });
      res.status(201).json({ settlement });
    }),
  );

  /** Post to the ledger: someone other than the importer, every line matched. */
  r.post(
    '/settlements/:id/post',
    requirePermission('finance.settlement.manage'),
    settlementLimiter,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const out = await postSettlement(id, req.staff!.id);
      await audit(req, 'finance.settlement.post', { type: 'gateway_settlement', id }, out);
      res.json({ settlement: await getSettlement(id) });
    }),
  );

  r.post(
    '/settlements/:id/discard',
    requirePermission('finance.settlement.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const b = parse(z.object({ reason }).strict(), req.body);
      await discardSettlement(id, req.staff!.id, b.reason);
      await audit(req, 'finance.settlement.discard', { type: 'gateway_settlement', id }, { reason: b.reason });
      res.json({ settlement: await getSettlement(id) });
    }),
  );

  // ---------------------------------------------------------------- 3.5: payables and receivables
  r.get('/payables', view, asyncHandler(async (_req, res) => res.json({ suppliers: await supplierPayables() })));

  r.get(
    '/payables/:code/statement',
    view,
    asyncHandler(async (req, res) => {
      const code = parse(supplierCode, req.params.code);
      const { from, to } = period(req.query);
      const s = await supplierStatement(code, from, to);
      await audit(req, 'finance.statement.view', { type: 'supplier', id: code }, { from, to, format: req.query.format === 'csv' ? 'csv' : 'json' });
      if (req.query.format === 'csv') {
        const d = statementDates(s);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="supplier-${code}-${d.from}-to-${d.to}.csv"`);
        return res.send(statementCsvOf(`Supplier statement — ${s.supplier.name}`, s, { in: 'Owed (NPR)', out: 'Paid (NPR)' }));
      }
      res.json({ statement: s });
    }),
  );

  /** Record a payment made to a supplier from our bank. Maker-checker via finance.supplier.pay. */
  r.post(
    '/payables/:code/payments',
    requirePermission('finance.supplier.pay'),
    asyncHandler(async (req, res) => {
      const code = parse(supplierCode, req.params.code);
      const b = parse(
        z.object({ amount, foreignAmount: z.number().positive().max(100_000_000).multipleOf(0.01).optional(), bankReference: z.string().trim().min(3).max(100), paidOn: isoDate, note: z.string().trim().max(300).optional() }).strict(),
        req.body,
      );
      if (b.paidOn > new Date(Date.now() + 345 * 60_000).toISOString().slice(0, 10)) throw new AppError('VALIDATION_ERROR', 'The payment date is in the future');
      const s = await supplierPayable(code);
      // Checked here too, so a payment that can't be posted never waits in Approvals (6.1).
      if (s.foreign && !b.foreignAmount) throw new AppError('VALIDATION_ERROR', `${s.name} is paid in ${s.currency}: give the amount in ${s.currency} as well`);
      if (!s.foreign && b.foreignAmount) throw new AppError('VALIDATION_ERROR', `${s.name} is paid in rupees`);
      const out = await requestOrExecute(req, 'finance.supplier.pay', {
        payload: { code, amount: b.amount, foreignAmount: b.foreignAmount ?? null, bankReference: b.bankReference, paidOn: b.paidOn, note: b.note || null } satisfies SupplierPaymentPayload,
        amount: b.amount,
        entity: { type: 'supplier', id: code },
        summary: s.foreign
          ? `Pay ${s.name} ${s.currency} ${(b.foreignAmount ?? 0).toLocaleString('en-IN')} = NPR ${b.amount.toLocaleString('en-IN')} (bank ref ${b.bankReference}, ${b.paidOn}). Owed now: ${s.currency} ${s.foreign.payable.toLocaleString('en-IN')}`
          : `Pay ${s.name} NPR ${b.amount.toLocaleString('en-IN')} (bank ref ${b.bankReference}, ${b.paidOn}). Owed now: NPR ${s.payable.toLocaleString('en-IN')}`,
        note: b.note ?? null,
      });
      if (out.status === 'PENDING_APPROVAL') return res.status(202).json({ status: out.status, approval: out.approval });
      res.json({ status: out.status, result: out.result, supplier: await supplierPayable(code) });
    }),
  );

  r.get('/receivables', view, asyncHandler(async (_req, res) => res.json({ receivables: await receivables() })));

  // ---------------------------------------------------------------- 3.5: invoices
  const invoiceQuery = (q: unknown) => {
    const p = parse(page.extend({ kind: z.enum(INVOICE_KINDS).optional(), q: z.string().trim().max(80).optional() }), q);
    return { ...p, ...period(q) };
  };
  r.get('/invoices', view, asyncHandler(async (req, res) => res.json(await listInvoices(invoiceQuery(req.query)))));
  r.get(
    '/invoices/register.csv',
    view,
    asyncHandler(async (req, res) => {
      const f = invoiceQuery(req.query);
      const d = statementDates({ from: f.from.toISOString(), to: f.to.toISOString() });
      await audit(req, 'finance.invoice.export', { type: 'invoice_register', id: `${d.from}..${d.to}` }, { kind: f.kind ?? null });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="sales-register-${d.from}-to-${d.to}.csv"`);
      res.send(await invoiceRegisterCsv(f));
    }),
  );
  r.get('/invoices/:id', view, asyncHandler(async (req, res) => res.json(await getInvoice(parse(uuid, req.params.id)))));

  r.get('/checks', view, asyncHandler(async (_req, res) => res.json({ checks: await latestChecks(20) })));
  r.post(
    '/checks',
    view,
    asyncHandler(async (req, res) => {
      const check = await runLedgerCheck();
      await audit(req, 'finance.ledger.check', undefined, { ok: check.ok, posted: check.posted });
      res.json({ check: (await latestChecks(1))[0] });
    }),
  );

  return r;
}
