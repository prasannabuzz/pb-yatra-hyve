/**
 * Corporate travel (7.7): reports and the monthly invoice.
 *
 * - Reports group a company's trips by employee, department, cost centre or purpose: trips, issued trips, spend
 *   (issued bookings less refunds) and out-of-policy trips. A trip with several employees splits its spend evenly
 *   between them in the employee and department views. Built on the same booking facts as the agency reports.
 * - The monthly invoice lists the company's bookings first issued in the month (Nepal time) and the refunds
 *   processed in it (as minus lines), with the cost-centre breakdown. It is a statement of account for the
 *   company's finance team; each booking's tax invoice stays the VAT document. Issued once per company and month,
 *   by the scheduler early in the next month or on demand by Operations.
 */
import PDFDocument from 'pdfkit';
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  PRODUCT_LABELS,
  toCsv,
  type CorporateInvoiceLine,
  type CorporateInvoiceListItem,
  type CorporateInvoiceView,
  type CorporateReport,
  type CorporateReportGroup,
  type CorporateReportRow,
  type ProductType,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { env } from '../../config/env';
import { notify } from '../notifications/notification.service';
import { addDays, facts, nptToday } from '../reports/reports.service';
import { reportPeriod } from '../b2b/agency-reports.service';
import { settingsRow } from './corporate-setup.service';

const T = schema.corporateTrips;
const E = schema.corporateEmployees;
const I = schema.corporateInvoices;
const A = schema.agencies;
const B = schema.bookings;

const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const startOf = (day: string) => new Date(`${day}T00:00:00+05:45`);

// ---------------------------------------------------------------- reports

const GROUP_LABEL: Record<CorporateReportGroup, string> = { employee: 'Employee', department: 'Department', costCentre: 'Cost centre', purpose: 'Purpose' };

export async function corporateReport(companyId: string, q: { from?: string; to?: string; by: CorporateReportGroup }): Promise<CorporateReport> {
  const p = reportPeriod(q);
  const list = await facts(p.from, p.to, { agencyIds: [companyId] });
  const trips = list.length ? await db().select().from(T).where(inArray(T.bookingId, list.map((f) => f.id))) : [];
  const empIds = [...new Set(trips.flatMap((t) => t.employeeIds))];
  const [emps, ccs] = await Promise.all([
    empIds.length
      ? db()
          .select({ id: E.id, name: sql<string>`${E.firstName} || ' ' || ${E.lastName}`, depId: E.departmentId, dep: schema.corporateDepartments.name })
          .from(E)
          .leftJoin(schema.corporateDepartments, eq(schema.corporateDepartments.id, E.departmentId))
          .where(inArray(E.id, empIds))
      : [],
    db().select().from(schema.corporateCostCentres).where(eq(schema.corporateCostCentres.companyId, companyId)),
  ]);
  const rows = new Map<string, CorporateReportRow>();
  const add = (key: string | null, name: string, share: number, f: (typeof list)[number], outOfPolicy: boolean) => {
    const k = key ?? '∅';
    const r = rows.get(k) ?? { key, name, trips: 0, issued: 0, spend: 0, outOfPolicy: 0 };
    r.trips += share;
    if (f.sold) r.issued += share;
    r.spend += ((f.sold ? f.total : 0) - f.refundAmount) * share;
    if (outOfPolicy) r.outOfPolicy += share;
    rows.set(k, r);
  };
  const totals = { trips: 0, issued: 0, spend: 0, outOfPolicy: 0 };
  for (const f of list) {
    const t = trips.find((x) => x.bookingId === f.id);
    const out = !!t && (t.violations as unknown[]).length > 0;
    totals.trips++;
    if (f.sold) totals.issued++;
    totals.spend += (f.sold ? f.total : 0) - f.refundAmount;
    if (out) totals.outOfPolicy++;
    if (q.by === 'costCentre') {
      const cc = ccs.find((c) => c.id === t?.costCentreId);
      add(cc?.id ?? null, cc ? `${cc.code} · ${cc.name}` : 'No cost centre', 1, f, out);
    } else if (q.by === 'purpose') add(t?.purpose ?? null, t?.purpose ?? 'No purpose', 1, f, out);
    else {
      const ids = t?.employeeIds.length ? t.employeeIds : [null];
      const share = 1 / ids.length;
      for (const id of ids) {
        const e = emps.find((x) => x.id === id);
        if (q.by === 'employee') add(id, e?.name ?? (id ? 'Removed employee' : 'No employee'), share, f, out);
        else add(e?.depId ?? null, e?.dep ?? 'No department', share, f, out);
      }
    }
  }
  const round = (r: CorporateReportRow): CorporateReportRow => ({ ...r, trips: r2(r.trips), issued: r2(r.issued), spend: r2(r.spend), outOfPolicy: r2(r.outOfPolicy) });
  return {
    from: p.from,
    to: p.to,
    by: q.by,
    rows: [...rows.values()].map(round).sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name)),
    totals: { trips: totals.trips, issued: totals.issued, spend: r2(totals.spend), outOfPolicy: totals.outOfPolicy },
  };
}

export const corporateReportCsv = (r: CorporateReport) =>
  toCsv(
    [GROUP_LABEL[r.by], 'Trips', 'Issued', 'Spend (NPR)', 'Out of policy'],
    [...r.rows.map((x) => [x.name, x.trips, x.issued, x.spend, x.outOfPolicy]), ['Total', r.totals.trips, r.totals.issued, r.totals.spend, r.totals.outOfPolicy]],
  );

// ---------------------------------------------------------------- monthly invoices

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const nextMonth = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
export const previousPeriod = (today = nptToday()) => {
  const [y, m] = today.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};
export const periodLabel = (period: string) => new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The month's lines: bookings first issued in it, and refunds processed in it (minus). */
export async function invoiceLines(companyId: string, period: string): Promise<CorporateInvoiceLine[]> {
  const from = startOf(`${period}-01`);
  const to = startOf(`${nextMonth(period)}-01`);
  const issued = await db()
    .select({ bookingId: schema.bookingStatusHistory.bookingId, at: sql<Date>`min(${schema.bookingStatusHistory.createdAt})` })
    .from(schema.bookingStatusHistory)
    .innerJoin(B, eq(B.id, schema.bookingStatusHistory.bookingId))
    .where(and(eq(B.agencyId, companyId), eq(B.channel, 'B2B'), eq(schema.bookingStatusHistory.toStatus, 'TICKETED')))
    .groupBy(schema.bookingStatusHistory.bookingId)
    .having(sql`min(${schema.bookingStatusHistory.createdAt}) >= ${from} and min(${schema.bookingStatusHistory.createdAt}) < ${to}`);
  const refunds = await db()
    .select({ bookingId: schema.refunds.bookingId, amount: schema.refunds.amount, at: schema.refunds.processedAt })
    .from(schema.refunds)
    .innerJoin(B, eq(B.id, schema.refunds.bookingId))
    .where(and(eq(B.agencyId, companyId), eq(schema.refunds.status, 'PROCESSED'), gte(schema.refunds.processedAt, from), lt(schema.refunds.processedAt, to)));
  const ids = [...new Set([...issued.map((i) => i.bookingId), ...refunds.map((r) => r.bookingId)])];
  if (!ids.length) return [];
  const [bookings, trips] = await Promise.all([db().select().from(B).where(inArray(B.id, ids)), db().select().from(T).where(inArray(T.bookingId, ids))]);
  const empIds = [...new Set(trips.flatMap((t) => t.employeeIds))];
  const [emps, ccs] = await Promise.all([
    empIds.length
      ? db()
          .select({ id: E.id, name: sql<string>`${E.firstName} || ' ' || ${E.lastName}`, dep: schema.corporateDepartments.name })
          .from(E)
          .leftJoin(schema.corporateDepartments, eq(schema.corporateDepartments.id, E.departmentId))
          .where(inArray(E.id, empIds))
      : [],
    db().select().from(schema.corporateCostCentres).where(eq(schema.corporateCostCentres.companyId, companyId)),
  ]);
  const day = (d: Date) => new Date(new Date(d).getTime() + 5.75 * 3600_000).toISOString().slice(0, 10);
  const line = (bookingId: string, at: Date, amount: number, refund: boolean): CorporateInvoiceLine => {
    const b = bookings.find((x) => x.id === bookingId)!;
    const t = trips.find((x) => x.bookingId === bookingId);
    const people = (t?.employeeIds ?? []).map((id) => emps.find((e) => e.id === id));
    const cc = ccs.find((c) => c.id === t?.costCentreId);
    const label = PRODUCT_LABELS[b.productType as ProductType] ?? b.productType;
    return {
      date: day(at),
      reference: b.reference,
      productType: b.productType,
      description: refund ? `Refund: ${label}` : `${label}${t?.travelDate ? `, travel ${t.travelDate}` : ''}`,
      travellers: people.map((p) => p?.name ?? 'Removed employee').join(', ') || b.contactName,
      department: people[0]?.dep ?? null,
      costCentre: cc ? `${cc.code} · ${cc.name}` : null,
      purpose: t?.purpose ?? null,
      amount: refund ? -amount : amount,
    };
  };
  return [...issued.map((i) => line(i.bookingId, i.at, bookings.find((b) => b.id === i.bookingId)!.totalAmount, false)), ...refunds.map((r) => line(r.bookingId, r.at!, r.amount, true))].sort(
    (a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference),
  );
}

const byCostCentre = (lines: CorporateInvoiceLine[]) => {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.costCentre ?? 'No cost centre', (m.get(l.costCentre ?? 'No cost centre') ?? 0) + l.amount);
  return [...m.entries()].map(([costCentre, amount]) => ({ costCentre, amount: r2(amount) })).sort((a, b) => b.amount - a.amount);
};

type InvoiceRow = typeof I.$inferSelect;
const view = (i: InvoiceRow): CorporateInvoiceView => {
  const lines = i.lines as CorporateInvoiceLine[];
  return { id: i.id, number: i.number, period: i.period, issuedAt: i.issuedAt.toISOString(), dueDate: i.dueDate, total: i.total, lines, byCostCentre: byCostCentre(lines) };
};

/**
 * Issue the company's invoice for a finished month. Once per company and month: a second call returns the one
 * already issued (`created: false`).
 */
export async function issueCorporateInvoice(companyId: string, period: string, staffId: string | null): Promise<{ invoice: CorporateInvoiceView; created: boolean }> {
  if (!PERIOD.test(period)) throw new AppError('VALIDATION_ERROR', 'The month is YYYY-MM');
  if (period >= nptToday().slice(0, 7)) throw new AppError('VALIDATION_ERROR', 'A month is invoiced once it has ended');
  const [company] = await db().select().from(A).where(eq(A.id, companyId));
  if (!company || company.accountType !== 'CORPORATE') throw new AppError('NOT_FOUND', 'Company not found');
  const [existing] = await db().select().from(I).where(and(eq(I.companyId, companyId), eq(I.period, period)));
  if (existing) return { invoice: view(existing), created: false };
  const lines = await invoiceLines(companyId, period);
  const s = await settingsRow(companyId);
  const today = nptToday();
  const [row] = await db()
    .insert(I)
    .values({ companyId, period, number: `CI-${period.replace('-', '')}-${company.code}`, dueDate: addDays(today, s.paymentTermsDays), total: r2(lines.reduce((n, l) => n + l.amount, 0)), lines, createdBy: staffId })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    const [again] = await db().select().from(I).where(and(eq(I.companyId, companyId), eq(I.period, period)));
    return { invoice: view(again), created: false };
  }
  await notify(db(), {
    event: 'CORPORATE_INVOICE_ISSUED',
    to: { email: company.email },
    vars: {
      companyName: company.tradeName ?? company.legalName,
      number: row.number,
      period: periodLabel(period),
      total: `NPR ${row.total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
      dueDate: row.dueDate,
      portalUrl: `${env().PUBLIC_BUSINESS_URL.replace(/\/$/, '')}/company/invoices`,
    },
    dedupeKey: `corporate-invoice:${row.id}`,
    agencyId: companyId,
  });
  return { invoice: view(row), created: true };
}

/** Scheduler: last month's invoice for every approved company that doesn't have one yet. */
export async function issueDueCorporateInvoices() {
  const period = previousPeriod();
  const companies = await db()
    .select({ id: A.id })
    .from(A)
    .where(and(eq(A.accountType, 'CORPORATE'), eq(A.status, 'APPROVED'), isNull(A.deletedAt), sql`not exists (select 1 from corporate_invoices i where i.company_id = "agencies"."id" and i.period = ${period})`));
  let issued = 0;
  for (const c of companies) {
    try {
      /* A month with nothing issued or refunded gets no invoice (and no email); Operations can still issue one. */
      if (!(await invoiceLines(c.id, period)).length) continue;
      if ((await issueCorporateInvoice(c.id, period, null)).created) issued++;
    } catch (e) {
      logger.error({ err: e, companyId: c.id, period }, 'Could not issue a company invoice');
    }
  }
  return { period, issued };
}

export async function listCorporateInvoices(companyId: string): Promise<CorporateInvoiceListItem[]> {
  const rows = await db().select().from(I).where(eq(I.companyId, companyId)).orderBy(desc(I.period));
  return rows.map((i) => ({ id: i.id, number: i.number, period: i.period, issuedAt: i.issuedAt.toISOString(), dueDate: i.dueDate, total: i.total, lineCount: (i.lines as unknown[]).length }));
}

/** Every company's invoices, for Operations. */
export async function allCorporateInvoices(f: { period?: string; companyId?: string }) {
  const rows = await db()
    .select({ i: I, code: A.code, name: sql<string>`coalesce(${A.tradeName}, ${A.legalName})` })
    .from(I)
    .innerJoin(A, eq(A.id, I.companyId))
    .where(and(f.period ? eq(I.period, f.period) : undefined, f.companyId ? eq(I.companyId, f.companyId) : undefined))
    .orderBy(desc(I.period), asc(A.code))
    .limit(500);
  return rows.map(({ i, code, name }) => ({ id: i.id, number: i.number, period: i.period, issuedAt: i.issuedAt.toISOString(), dueDate: i.dueDate, total: i.total, lineCount: (i.lines as unknown[]).length, company: { id: i.companyId, code, name } }));
}

export async function getCorporateInvoice(id: string, companyId?: string) {
  const [row] = await db()
    .select()
    .from(I)
    .where(and(eq(I.id, id), companyId ? eq(I.companyId, companyId) : undefined));
  if (!row) throw new AppError('NOT_FOUND', 'Invoice not found');
  const [company] = await db().select().from(A).where(eq(A.id, row.companyId));
  const [parent] = company.parentAgencyId ? await db().select().from(A).where(eq(A.id, company.parentAgencyId)) : [];
  return { invoice: view(row), company: { code: company.code, name: company.tradeName ?? company.legalName, legalName: company.legalName, panVatNumber: company.panVatNumber, address: company.address, managedBy: parent ? (parent.tradeName ?? parent.legalName) : null } };
}

export const corporateInvoiceCsv = (i: CorporateInvoiceView) =>
  toCsv(
    ['Date', 'Reference', 'Product', 'Description', 'Travellers', 'Department', 'Cost centre', 'Purpose', 'Amount (NPR)'],
    [...i.lines.map((l) => [l.date, l.reference, l.productType, l.description, l.travellers, l.department, l.costCentre, l.purpose, l.amount]), ['', '', '', '', '', '', '', 'Total', i.total]],
  );

// ---------------------------------------------------------------- PDF

const BRAND = '#0B5D5B';
const INK = '#1C2430';
const MUTED = '#5B6676';
const LINE = '#D5DCE3';
const amt = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function renderCorporateInvoicePdf(d: Awaited<ReturnType<typeof getCorporateInvoice>>): Promise<Buffer> {
  const { invoice: inv, company } = d;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true, info: { Title: `Invoice ${inv.number}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const L = 36;
    const W = doc.page.width - 72;
    const bottom = doc.page.height - 50;

    doc.rect(0, 0, doc.page.width, 70).fill(BRAND);
    doc.fill('#FFFFFF').font('Helvetica-Bold').fontSize(18).text('YatraHyve Business', L, 20);
    doc.font('Helvetica').fontSize(9).text('MONTHLY INVOICE (STATEMENT OF ACCOUNT)', L, 44);
    doc.font('Helvetica-Bold').fontSize(11).text(company.name, L + W / 2, 20, { width: W / 2, align: 'right' });
    doc.font('Helvetica').fontSize(9).text(`Account ${company.code}${company.panVatNumber ? ` · PAN/VAT ${company.panVatNumber}` : ''}`, L + W / 2, 38, { width: W / 2, align: 'right' });

    let y = 86;
    doc.fill(INK).font('Helvetica').fontSize(10);
    doc.text(`Invoice ${inv.number}   ·   ${periodLabel(inv.period)}   ·   Issued ${inv.issuedAt.slice(0, 10)}   ·   Due ${inv.dueDate}`, L, y);
    y += 14;
    if (company.managedBy) {
      doc.fill(MUTED).fontSize(9).text(`Travel managed by ${company.managedBy}`, L, y);
      y += 14;
    }
    doc.fill(MUTED).fontSize(8).text('Each booking also has its own tax invoice in YatraHyve Business. Amounts in Nepalese rupees.', L, y);
    y += 20;

    const cols = [
      { label: 'Date', w: 62 },
      { label: 'Reference', w: 70 },
      { label: 'Description', w: 150 },
      { label: 'Travellers', w: 150 },
      { label: 'Department', w: 80 },
      { label: 'Cost centre', w: 100 },
      { label: 'Purpose', w: 70 },
      { label: 'Amount', w: W - 682, right: true },
    ];
    const header = () => {
      doc.rect(L, y, W, 16).fill('#EEF3F3');
      doc.fill(INK).font('Helvetica-Bold').fontSize(8);
      let x = L;
      for (const c of cols) {
        doc.text(c.label, x + 3, y + 4, { width: c.w - 6, align: c.right ? 'right' : 'left' });
        x += c.w;
      }
      y += 20;
    };
    header();
    if (!inv.lines.length) {
      doc.fill(MUTED).font('Helvetica').fontSize(9).text('No bookings issued or refunded in this month.', L + 3, y);
      y += 16;
    }
    for (const l of inv.lines) {
      const cells = [l.date, l.reference, l.description, l.travellers, l.department ?? '', l.costCentre ?? '', l.purpose ?? '', amt(l.amount)];
      doc.font('Helvetica').fontSize(8);
      const h = Math.max(...cells.map((c, i) => doc.heightOfString(c, { width: cols[i].w - 6 })), 10) + 6;
      if (y + h > bottom) {
        doc.addPage();
        y = 36;
        header();
      }
      let x = L;
      doc.fill(INK);
      cells.forEach((c, i) => {
        doc.text(c, x + 3, y, { width: cols[i].w - 6, align: cols[i].right ? 'right' : 'left' });
        x += cols[i].w;
      });
      y += h;
      doc.moveTo(L, y - 3).lineTo(L + W, y - 3).strokeColor(LINE).lineWidth(0.5).stroke();
    }
    y += 6;
    if (y + 40 + inv.byCostCentre.length * 14 > bottom) {
      doc.addPage();
      y = 36;
    }
    doc.fill(INK).font('Helvetica-Bold').fontSize(11).text(`Total due: NPR ${amt(inv.total)}`, L, y, { width: W, align: 'right' });
    y += 24;
    doc.font('Helvetica-Bold').fontSize(9).text('By cost centre', L, y);
    y += 14;
    doc.font('Helvetica').fontSize(9);
    for (const c of inv.byCostCentre) {
      doc.text(c.costCentre, L, y, { width: 300 });
      doc.text(`NPR ${amt(c.amount)}`, L + 300, y, { width: 120, align: 'right' });
      y += 14;
    }
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc.fill(MUTED).font('Helvetica').fontSize(7).text(`${inv.number} · page ${i + 1} of ${range.count}`, L, doc.page.height - 30, { width: W, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
