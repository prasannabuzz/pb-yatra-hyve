import type { Request } from 'express';
import { and, desc, eq, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import { statusLabel, type EsimOrderRow, type EsimPackageAdminRow, type EsimPackageKind, type EsimSyncRunView, type ProductType } from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { audit } from '../../core/http';
import { consumerPrices } from './esim.service';

/** Operations (6.2): the synced eSIM catalogue, sync history and eSIM order follow-up. */

const P = schema.esimPackages;
const PAGE = 50;

export async function adminPackages(f: { q?: string; supplier?: string; state?: 'ON_SALE' | 'HIDDEN' | 'INACTIVE'; page: number }) {
  const where: SQL[] = [];
  if (f.supplier) where.push(eq(P.supplier, f.supplier));
  if (f.state === 'ON_SALE') where.push(eq(P.active, true), eq(P.hidden, false));
  if (f.state === 'HIDDEN') where.push(eq(P.hidden, true));
  if (f.state === 'INACTIVE') where.push(eq(P.active, false));
  if (f.q) {
    const like = `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(P.title, like), ilike(P.destinationName, like), ilike(P.supplierPackageId, like), eq(P.destination, f.q.toUpperCase()))!);
  }
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(P).where(cond);
  const rows = await db()
    .select()
    .from(P)
    .where(cond)
    .orderBy(P.destinationName, P.supplierPrice)
    .limit(PAGE)
    .offset((f.page - 1) * PAGE);
  const prices = await consumerPrices(rows);
  const items: EsimPackageAdminRow[] = rows.map((r) => ({
    id: r.id,
    supplier: r.supplier,
    supplierPackageId: r.supplierPackageId,
    title: r.title,
    kind: r.kind as EsimPackageKind,
    destination: r.destination,
    destinationName: r.destinationName,
    countries: r.countries as string[],
    dataLabel: r.dataLabel,
    validityDays: r.validityDays,
    supplierCurrency: r.supplierCurrency,
    supplierPrice: r.supplierPrice,
    retailPrice: r.retailPrice,
    consumerPrice: prices.get(r.id) ?? null,
    active: r.active,
    hidden: r.hidden,
    hiddenReason: r.hiddenReason,
    syncedAt: r.syncedAt.toISOString(),
  }));
  const [counts] = await db()
    .select({
      onSale: sql<number>`count(*) filter (where ${P.active} and not ${P.hidden})::int`,
      hidden: sql<number>`count(*) filter (where ${P.hidden})::int`,
      inactive: sql<number>`count(*) filter (where not ${P.active})::int`,
    })
    .from(P);
  return { items, total, page: f.page, pageSize: PAGE, counts };
}

/** Hide a package from sale (with a reason) or put it back. Bookings already made are unaffected. */
export async function setPackageHidden(req: Request, id: string, hidden: boolean, reason: string | null) {
  const [row] = /^[0-9a-f-]{36}$/i.test(id) ? await db().select().from(P).where(eq(P.id, id)) : [];
  if (!row) throw new AppError('NOT_FOUND', 'Package not found');
  if (hidden && !reason) throw new AppError('VALIDATION_ERROR', 'Say why the package is hidden');
  if (row.hidden === hidden) return row;
  const [updated] = await db()
    .update(P)
    .set(hidden ? { hidden: true, hiddenReason: reason, hiddenBy: req.staff!.id, hiddenAt: new Date(), updatedAt: new Date() } : { hidden: false, hiddenReason: null, hiddenBy: null, hiddenAt: null, updatedAt: new Date() })
    .where(eq(P.id, id))
    .returning();
  await audit(req, hidden ? 'esim.package.hide' : 'esim.package.show', { type: 'esim_package', id }, { package: row.supplierPackageId, supplier: row.supplier, reason });
  return updated;
}

export async function syncRuns(limit = 20): Promise<EsimSyncRunView[]> {
  const R = schema.esimSyncRuns;
  const rows = await db()
    .select({ r: R, by: sql<string | null>`(select full_name from staff_users where id = "esim_sync_runs"."triggered_by")` })
    .from(R)
    .orderBy(desc(R.startedAt))
    .limit(limit);
  return rows.map(({ r, by }) => ({
    id: r.id,
    supplier: r.supplier,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    status: r.status as EsimSyncRunView['status'],
    added: r.added,
    updated: r.updated,
    removed: r.removed,
    priceChanges: r.priceChanges,
    error: r.error,
    triggeredBy: by,
  }));
}

/** eSIM bookings that are paid: waiting for delivery, failed, or delivered. */
export async function esimOrders(f: { delivery?: 'PENDING' | 'FAILED' | 'DELIVERED'; page: number }) {
  const B = schema.bookings;
  const E = schema.bookingEsims;
  const paid = inArray(B.status, ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETING_FAILED', 'TICKETED', 'REFUND_PENDING', 'REFUNDED']);
  const where: SQL[] = [eq(B.productType, 'ESIM'), paid];
  if (f.delivery === 'DELIVERED') where.push(isNotNull(E.deliveredAt));
  if (f.delivery === 'FAILED') where.push(isNull(E.deliveredAt), isNotNull(E.failedAt));
  if (f.delivery === 'PENDING') where.push(isNull(E.deliveredAt), isNull(E.failedAt), inArray(B.status, ['PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING']));
  const cond = and(...where);
  const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(B).innerJoin(E, eq(E.bookingId, B.id)).where(cond);
  const rows = await db()
    .select({ b: B, e: E, agencyName: sql<string | null>`(select coalesce(trade_name, legal_name) from agencies where id = "bookings"."agency_id")` })
    .from(B)
    .innerJoin(E, eq(E.bookingId, B.id))
    .where(cond)
    .orderBy(desc(B.createdAt))
    .limit(PAGE)
    .offset((f.page - 1) * PAGE);
  const items: EsimOrderRow[] = rows.map(({ b, e, agencyName }) => ({
    reference: b.reference,
    channel: b.channel,
    agencyName,
    status: b.status,
    statusLabel: statusLabel(b.status as never, b.productType as ProductType),
    packageTitle: e.packageTitle,
    destinationName: e.destinationName,
    quantity: e.quantity,
    totalAmount: b.totalAmount,
    delivery: e.deliveredAt ? 'DELIVERED' : e.failedAt ? 'FAILED' : 'PENDING',
    deliveryAttempts: e.deliveryAttempts,
    lastError: b.lastError,
    createdAt: b.createdAt.toISOString(),
    deliveredAt: e.deliveredAt?.toISOString() ?? null,
    testInventory: Boolean((e.packageSnapshot as { testInventory?: boolean }).testInventory),
  }));
  return { items, total, page: f.page, pageSize: PAGE };
}
