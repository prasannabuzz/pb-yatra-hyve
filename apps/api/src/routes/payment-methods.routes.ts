import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { BankTransferView } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { db, schema } from '../db/client';
import { requirePermission } from '../modules/identity/staff-auth';
import { configViews, updateConfig } from '../modules/payments/payment-methods.service';
import { confirmBankTransfer, rejectBankTransfer } from '../modules/payments/payment.service';

const uuid = z.string().uuid();
const money = z.number().min(0).max(100_000_000).multipleOf(0.01);

/** Operations → Payment methods (mounted under /api/admin/payment-methods). */
export function paymentMethodRoutes(): Router {
  const r = Router();
  r.get(
    '/',
    requirePermission('payment.view', 'payment.config.manage'),
    asyncHandler(async (req, res) => res.json({ methods: await configViews(req.ctx) })),
  );
  r.put(
    '/:id',
    requirePermission('payment.config.manage'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const u = parse(
        z.object({
          enabled: z.boolean(),
          sortOrder: z.number().int().min(0).max(1000),
          label: z.string().trim().max(60).nullable(),
          minAmount: money.nullable(),
          maxAmount: money.nullable(),
          minHoldMinutes: z.number().int().min(0).max(10080).nullable(),
          instructions: z.string().trim().max(2000).nullable(),
          version: z.number().int().min(1),
        }),
        req.body,
      );
      const { before, after } = await updateConfig(req.ctx, id, u, req.staff!.id);
      const changed = (['enabled', 'sortOrder', 'label', 'minAmount', 'maxAmount', 'minHoldMinutes', 'instructions'] as const).filter((k) => before[k] !== after[k]);
      await audit(req, 'payment.method.update', { type: 'payment_method', id }, { method: after.gateway, channel: after.channel, enabled: after.enabled, version: after.version, changed });
      res.json({ method: (await configViews(req.ctx)).find((m) => m.id === id) });
    }),
  );
  return r;
}

const decider = alias(schema.staffUsers, 'decider');

export async function bankTransferViews(f: { status?: string; reported?: boolean; limit?: number }): Promise<BankTransferView[]> {
  const where: SQL[] = [eq(schema.payments.gateway, 'bank_transfer')];
  if (f.status === 'OPEN') where.push(inArray(schema.payments.status, ['PENDING']));
  else if (f.status === 'LATE') where.push(and(eq(schema.payments.status, 'CANCELLED'), isNotNull(schema.payments.depositReportedAt))!);
  else if (f.status) where.push(eq(schema.payments.status, f.status));
  if (f.reported) where.push(isNotNull(schema.payments.depositReportedAt));
  const rows = await db()
    .select({ p: schema.payments, b: schema.bookings, by: decider.fullName })
    .from(schema.payments)
    .innerJoin(schema.bookings, eq(schema.bookings.id, schema.payments.bookingId))
    .leftJoin(decider, eq(decider.id, schema.payments.decidedBy))
    .where(and(...where))
    // Reported transfers first (finance can act on them), then oldest first.
    .orderBy(sql`${schema.payments.depositReportedAt} is null`, desc(schema.payments.createdAt))
    .limit(f.limit ?? 200);
  return rows.map(({ p, b, by }) => ({
    paymentId: p.id,
    status: p.status as BankTransferView['status'],
    reference: p.merchantReference,
    amount: p.amount,
    bookingReference: b.reference,
    bookingStatus: b.status,
    customer: b.contactName,
    holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
    reportedReference: p.depositReportedAt ? p.gatewayReference : null,
    reportedDepositDate: p.depositDate,
    reportedNote: p.depositNote,
    reportedAt: p.depositReportedAt?.toISOString() ?? null,
    verifiedAmount: p.verifiedAmount,
    failureReason: p.failureReason,
    decidedByName: by ?? null,
    createdAt: p.createdAt.toISOString(),
    verifiedAt: p.verifiedAt?.toISOString() ?? null,
  }));
}

/** Operations → Bank transfers (mounted under /api/admin/bank-transfers). */
export function bankTransferRoutes(): Router {
  const r = Router();
  r.get(
    '/',
    requirePermission('payment.view', 'payment.bank.verify'),
    asyncHandler(async (req, res) => {
      const f = parse(z.object({ status: z.enum(['OPEN', 'LATE', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED']).default('OPEN') }), req.query);
      res.json({ transfers: await bankTransferViews({ status: f.status }) });
    }),
  );
  r.post(
    '/:paymentId/confirm',
    requirePermission('payment.bank.verify'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.paymentId);
      const b = parse(z.object({ amountReceived: money.positive(), bankReference: z.string().trim().min(4).max(80) }), req.body);
      const p = await confirmBankTransfer(req.ctx, id, b, req.staff!.id);
      await audit(req, 'payment.bank.confirm', { type: 'payment', id }, { amountReceived: b.amountReceived, bankReference: b.bankReference, result: p.status });
      res.json({ status: p.status, failureReason: p.failureReason });
    }),
  );
  r.post(
    '/:paymentId/reject',
    requirePermission('payment.bank.verify'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.paymentId);
      const b = parse(
        z.object({ reason: z.string().trim().min(5).max(300), receivedAmount: money.positive().nullable().optional(), bankReference: z.string().trim().min(4).max(80).nullable().optional() }),
        req.body,
      );
      const p = await rejectBankTransfer(id, { reason: b.reason, receivedAmount: b.receivedAmount ?? null, bankReference: b.bankReference ?? null }, req.staff!.id);
      await audit(req, 'payment.bank.reject', { type: 'payment', id }, { reason: b.reason, receivedAmount: b.receivedAmount ?? null, result: p.status });
      res.json({ status: p.status });
    }),
  );
  return r;
}
