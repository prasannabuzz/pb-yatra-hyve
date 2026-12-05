import { and, asc, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { PRODUCT_LABELS, creditNoteSplit, fiscalYearOf, invoiceNumber, invoiceSplit, type InvoiceKind, type InvoiceLineView, type InvoiceView, type ProductType } from '@yatrahyve/shared';
import { db, schema, type Tx } from '../../db/client';
import { env } from '../../config/env';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';

/**
 * Invoices and credit notes (3.5).
 *
 * YatraHyve sells the supplier's fare as its agent and adds its own charges (markup, service fee, less
 * discount). An invoice shows both: the fare collected on the supplier's behalf (exempt on our invoice;
 * the airline or operator taxes it), and our charges with VAT included. Without a configured PAN
 * (COMPANY_PAN) we are not VAT-registered, so the rate is 0 and the document is a plain invoice.
 *
 * Issued once per ticketed booking; a credit note per refund paid out of the ticketed payment. Rows are
 * append-only and numbered without gaps per fiscal year (the number is taken in the same transaction).
 */

export function invoiceConfig() {
  const e = env();
  return {
    sellerName: e.COMPANY_LEGAL_NAME,
    sellerPan: e.COMPANY_PAN ?? null,
    sellerAddress: e.COMPANY_ADDRESS ?? null,
    vatRate: e.COMPANY_PAN ? e.INVOICE_VAT_PERCENT : 0,
    fiscalYearStart: e.FISCAL_YEAR_START,
  };
}

const nepalDay = (d: Date) => new Date(d.getTime() + 345 * 60_000).toISOString().slice(0, 10);

async function nextNumber(tx: Tx, kind: InvoiceKind, fy: string) {
  const series = `${kind}:${fy}`;
  const [row] = await tx
    .insert(schema.invoiceSequences)
    .values({ series, lastNumber: 1 })
    .onConflictDoUpdate({ target: schema.invoiceSequences.series, set: { lastNumber: sql`${schema.invoiceSequences.lastNumber} + 1` } })
    .returning({ n: schema.invoiceSequences.lastNumber });
  return invoiceNumber(kind, fy, row.n);
}

/** When invoicing began (the migration's START row). Bookings ticketed earlier get no invoice. */
async function invoicingStart(): Promise<Date | null> {
  const [r] = await db().select({ at: schema.invoiceSequences.createdAt }).from(schema.invoiceSequences).where(eq(schema.invoiceSequences.series, 'START'));
  return r?.at ?? null;
}

/** Issues whatever invoice and credit notes the booking should have and doesn't. Idempotent. */
export async function syncBookingInvoices(bookingId: string): Promise<number> {
  const [b] = await db().select().from(schema.bookings).where(eq(schema.bookings.id, bookingId));
  if (!b) return 0;
  const [t] = await db()
    .select({ at: schema.bookingStatusHistory.createdAt })
    .from(schema.bookingStatusHistory)
    .where(and(eq(schema.bookingStatusHistory.bookingId, b.id), eq(schema.bookingStatusHistory.toStatus, 'TICKETED')))
    .orderBy(asc(schema.bookingStatusHistory.createdAt))
    .limit(1);
  if (!t) return 0;
  const start = await invoicingStart();
  if (!start || t.at < start) return 0;
  let issued = 0;
  const cfg = invoiceConfig();

  let [inv] = await db().select().from(schema.invoices).where(and(eq(schema.invoices.bookingId, b.id), eq(schema.invoices.kind, 'INVOICE')));
  if (!inv) {
    const buyer = b.agencyId
      ? await db().select({ name: schema.agencies.legalName, pan: schema.agencies.panVatNumber }).from(schema.agencies).where(eq(schema.agencies.id, b.agencyId)).then((r) => ({ name: r[0]?.name ?? b.contactName, pan: r[0]?.pan ?? null }))
      : { name: b.contactName, pan: null };
    const [sup] = await db().select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.code, b.provider));
    const split = invoiceSplit({ total: b.totalAmount, netFare: b.netFareTotal }, cfg.vatRate);
    const product = PRODUCT_LABELS[b.productType as ProductType] ?? b.productType;
    const lines: InvoiceLineView[] = [
      ...(split.supplierAmount > 0 ? [{ description: `${product} fare collected on behalf of ${sup?.name ?? b.provider} (booking ${b.reference})`, tax: 'EXEMPT' as const, amount: split.supplierAmount }] : []),
      ...(split.serviceAmount > 0
        ? [
            {
              description: `YatraHyve service charges${b.couponCode && b.couponDiscountTotal > 0 ? `, after coupon ${b.couponCode} (${b.currency} ${b.couponDiscountTotal.toFixed(2)} off)` : ''}${cfg.vatRate ? `, VAT ${cfg.vatRate}% included` : ''}`,
              tax: 'TAXABLE' as const,
              amount: split.serviceAmount,
            },
          ]
        : []),
    ];
    try {
      inv = await db().transaction(async (tx) => {
        const fy = fiscalYearOf(nepalDay(new Date()), cfg.fiscalYearStart);
        const [row] = await tx
          .insert(schema.invoices)
          .values({ number: await nextNumber(tx, 'INVOICE', fy), kind: 'INVOICE', fiscalYear: fy, bookingId: b.id, sellerName: cfg.sellerName, sellerPan: cfg.sellerPan, sellerAddress: cfg.sellerAddress, buyerName: buyer.name, buyerPan: buyer.pan, buyerEmail: b.contactEmail, ...split, vatRate: cfg.vatRate, lines })
          .returning();
        return row;
      });
      issued++;
    } catch (e) {
      // Another process issued it first (unique per booking): use theirs.
      [inv] = await db().select().from(schema.invoices).where(and(eq(schema.invoices.bookingId, b.id), eq(schema.invoices.kind, 'INVOICE')));
      if (!inv) throw e;
    }
  }

  // Credit notes: refunds paid out of the payment the ticket used. A refund of a second (duplicate)
  // payment was never invoiced, so it gets none.
  const [consumed] = await db()
    .select({ id: schema.payments.id })
    .from(schema.payments)
    .where(and(eq(schema.payments.bookingId, b.id), eq(schema.payments.status, 'SUCCESS')))
    .orderBy(asc(schema.payments.verifiedAt))
    .limit(1);
  if (!consumed) return issued;
  const refunds = await db()
    .select()
    .from(schema.refunds)
    .where(and(eq(schema.refunds.bookingId, b.id), eq(schema.refunds.status, 'PROCESSED'), eq(schema.refunds.paymentId, consumed.id)))
    .orderBy(asc(schema.refunds.processedAt));
  if (!refunds.length) return issued;
  const notes = await db().select().from(schema.invoices).where(and(eq(schema.invoices.bookingId, b.id), eq(schema.invoices.kind, 'CREDIT_NOTE')));
  // What earlier credit notes already gave back, so several partial refunds never credit more than invoiced.
  let creditedSupplier = notes.reduce((s, n) => s - n.supplierAmount, 0);
  let creditedService = notes.reduce((s, n) => s - n.serviceAmount, 0);
  for (const r of refunds) {
    if (notes.some((n) => n.refundId === r.id)) continue;
    const left = { supplierAmount: Math.max(0, inv.supplierAmount - creditedSupplier), serviceAmount: Math.max(0, inv.serviceAmount - creditedService) };
    const c = creditNoteSplit(left, r.amount, inv.vatRate);
    if (c.total <= 0) continue;
    const neg = (n: number) => (n === 0 ? 0 : -n);
    const lines: InvoiceLineView[] = [
      ...(c.supplierAmount > 0 ? [{ description: `Refund of fare collected on the supplier's behalf (booking ${b.reference})`, tax: 'EXEMPT' as const, amount: -c.supplierAmount }] : []),
      ...(c.serviceAmount > 0 ? [{ description: `Refund of YatraHyve service charges${inv.vatRate ? `, VAT ${inv.vatRate}% included` : ''}`, tax: 'TAXABLE' as const, amount: -c.serviceAmount }] : []),
    ];
    try {
      await db().transaction(async (tx) => {
        const fy = fiscalYearOf(nepalDay(new Date()), cfg.fiscalYearStart);
        await tx.insert(schema.invoices).values({
          number: await nextNumber(tx, 'CREDIT_NOTE', fy),
          kind: 'CREDIT_NOTE',
          fiscalYear: fy,
          bookingId: b.id,
          refundId: r.id,
          originalInvoiceId: inv.id,
          sellerName: inv.sellerName,
          sellerPan: inv.sellerPan,
          sellerAddress: inv.sellerAddress,
          buyerName: inv.buyerName,
          buyerPan: inv.buyerPan,
          buyerEmail: inv.buyerEmail,
          supplierAmount: neg(c.supplierAmount),
          serviceAmount: neg(c.serviceAmount),
          taxableAmount: neg(c.taxableAmount),
          vatAmount: neg(c.vatAmount),
          vatRate: inv.vatRate,
          total: neg(c.total),
          lines,
        });
      });
      issued++;
      creditedSupplier += c.supplierAmount;
      creditedService += c.serviceAmount;
    } catch (e) {
      logger.warn({ err: e, refundId: r.id }, 'Credit note not issued (already exists?)');
    }
  }
  return issued;
}

export async function syncBookingInvoicesSafe(bookingId: string) {
  try {
    await syncBookingInvoices(bookingId);
  } catch (e) {
    logger.error({ err: e, bookingId }, 'Invoice issue failed; the ledger check will retry');
  }
}

/** Bookings ticketed since invoicing began with no invoice, or a paid refund with no credit note. */
export async function bookingsMissingInvoices(): Promise<string[]> {
  const rows = await db().execute<{ id: string }>(sql`
    select distinct x.id from (
      select h.booking_id as id from booking_status_history h
        where h.to_status = 'TICKETED'
          and h.created_at >= (select created_at from invoice_sequences where series = 'START')
          and not exists (select 1 from invoices i where i.booking_id = h.booking_id and i.kind = 'INVOICE')
      union
      select r.booking_id as id from refunds r
        where r.status = 'PROCESSED'
          and exists (select 1 from invoices i where i.booking_id = r.booking_id and i.kind = 'INVOICE')
          and not exists (select 1 from invoices i where i.refund_id = r.id)
          and r.payment_id = (select p.id from payments p where p.booking_id = r.booking_id and p.status = 'SUCCESS' order by p.verified_at asc limit 1)
    ) x`);
  return ((rows as unknown as { rows?: { id: string }[] }).rows ?? (rows as unknown as { id: string }[])).map((r) => r.id);
}

// ---------------------------------------------------------------- read

type Row = typeof schema.invoices.$inferSelect;

async function toViews(rows: Row[]): Promise<InvoiceView[]> {
  if (!rows.length) return [];
  const bookings = await db()
    .select({ id: schema.bookings.id, reference: schema.bookings.reference, productType: schema.bookings.productType })
    .from(schema.bookings)
    .where(inArray(schema.bookings.id, [...new Set(rows.map((r) => r.bookingId))]));
  const origIds = rows.map((r) => r.originalInvoiceId).filter((v): v is string => !!v);
  const originals = origIds.length ? await db().select({ id: schema.invoices.id, number: schema.invoices.number }).from(schema.invoices).where(inArray(schema.invoices.id, origIds)) : [];
  return rows.map((r) => {
    const b = bookings.find((x) => x.id === r.bookingId);
    return {
      id: r.id,
      number: r.number,
      kind: r.kind as InvoiceKind,
      fiscalYear: r.fiscalYear,
      issuedAt: r.issuedAt.toISOString(),
      bookingReference: b?.reference ?? '',
      productType: b?.productType ?? '',
      originalNumber: originals.find((o) => o.id === r.originalInvoiceId)?.number ?? null,
      refundId: r.refundId,
      seller: { name: r.sellerName, pan: r.sellerPan, address: r.sellerAddress },
      buyer: { name: r.buyerName, pan: r.buyerPan, email: r.buyerEmail },
      supplierAmount: r.supplierAmount,
      serviceAmount: r.serviceAmount,
      taxableAmount: r.taxableAmount,
      vatAmount: r.vatAmount,
      vatRate: r.vatRate,
      total: r.total,
      lines: r.lines as InvoiceLineView[],
    };
  });
}

export interface InvoiceFilter {
  from: Date;
  to: Date;
  kind?: InvoiceKind;
  q?: string;
  /** 5.5: one agency's invoices and credit notes (its bookings), for the Business portal. */
  agencyId?: string;
}

function invoiceWhere(f: InvoiceFilter) {
  const where: SQL[] = [gte(schema.invoices.issuedAt, f.from), lt(schema.invoices.issuedAt, f.to)];
  if (f.kind) where.push(eq(schema.invoices.kind, f.kind));
  if (f.agencyId) where.push(eq(schema.bookings.agencyId, f.agencyId));
  if (f.q) {
    const like = `%${f.q.replace(/[%_]/g, '')}%`;
    where.push(or(ilike(schema.invoices.number, like), eq(schema.bookings.reference, f.q.toUpperCase()), ilike(schema.invoices.buyerName, like), eq(schema.invoices.buyerPan, f.q))!);
  }
  return and(...where);
}

export async function listInvoices(f: InvoiceFilter & { page: number; pageSize: number }) {
  const cond = invoiceWhere(f);
  const base = db().select({ i: schema.invoices }).from(schema.invoices).innerJoin(schema.bookings, eq(schema.bookings.id, schema.invoices.bookingId));
  const [totals] = await db()
    .select({
      count: sql<number>`count(*)::int`,
      total: sql<number>`coalesce(sum(${schema.invoices.total}), 0)::float`,
      supplier: sql<number>`coalesce(sum(${schema.invoices.supplierAmount}), 0)::float`,
      taxable: sql<number>`coalesce(sum(${schema.invoices.taxableAmount}), 0)::float`,
      vat: sql<number>`coalesce(sum(${schema.invoices.vatAmount}), 0)::float`,
    })
    .from(schema.invoices)
    .innerJoin(schema.bookings, eq(schema.bookings.id, schema.invoices.bookingId))
    .where(cond);
  const rows = await base.where(cond).orderBy(desc(schema.invoices.issuedAt), desc(schema.invoices.number)).limit(f.pageSize).offset((f.page - 1) * f.pageSize);
  return {
    total: Number(totals.count),
    sums: { total: totals.total, supplierAmount: totals.supplier, taxableAmount: totals.taxable, vatAmount: totals.vat },
    invoices: await toViews(rows.map((r) => r.i)),
    config: (({ sellerName, sellerPan, vatRate }) => ({ sellerName, sellerPan, vatRate }))(invoiceConfig()),
  };
}

export async function getInvoice(id: string) {
  const [r] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, id));
  if (!r) throw new AppError('NOT_FOUND', 'Invoice not found');
  const [view] = await toViews([r]);
  const related = await toViews(
    await db()
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.bookingId, r.bookingId), sql`${schema.invoices.id} <> ${id}`))
      .orderBy(asc(schema.invoices.issuedAt)),
  );
  return { invoice: view, related };
}

export async function invoicesForBooking(bookingId: string) {
  return toViews(await db().select().from(schema.invoices).where(eq(schema.invoices.bookingId, bookingId)).orderBy(asc(schema.invoices.issuedAt)));
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** The sales (VAT) register: one line per invoice and credit note, Nepal-time dates. */
export async function invoiceRegisterCsv(f: InvoiceFilter): Promise<string> {
  const rows = await db()
    .select({ i: schema.invoices, ref: schema.bookings.reference })
    .from(schema.invoices)
    .innerJoin(schema.bookings, eq(schema.bookings.id, schema.invoices.bookingId))
    .where(invoiceWhere(f))
    .orderBy(asc(schema.invoices.issuedAt), asc(schema.invoices.number));
  const head = ['Date (NPT)', 'Number', 'Type', 'Original invoice', 'Booking', 'Buyer', 'Buyer PAN', 'Collected for supplier (exempt)', 'Taxable value', 'VAT', 'VAT rate %', 'Total'];
  const originals = new Map(rows.map((r) => [r.i.id, r.i.number]));
  const lines = rows.map(({ i, ref }) =>
    [nepalDay(i.issuedAt), i.number, i.kind === 'INVOICE' ? 'Invoice' : 'Credit note', i.originalInvoiceId ? (originals.get(i.originalInvoiceId) ?? '') : '', ref, i.buyerName, i.buyerPan ?? '', i.supplierAmount.toFixed(2), i.taxableAmount.toFixed(2), i.vatAmount.toFixed(2), i.vatRate, i.total.toFixed(2)].map(csvCell).join(','),
  );
  return [head.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n';
}
