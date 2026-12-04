import PDFDocument from 'pdfkit';
import type { InvoiceView } from '@yatrahyve/shared';

const BRAND = '#0B5D5B';
const INK = '#1C2430';
const MUTED = '#5B6676';
const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const nepalDate = (iso: string) =>
  new Date(new Date(iso).getTime() + 5.75 * 3600_000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Printable tax invoice or credit note (5.2), drawn only from the stored invoice row: the same numbers as
 * Finance → Invoices and the sales register. The fare collected for the supplier is shown apart from our
 * own (VAT-inclusive) charges.
 */
export function renderInvoicePdf(inv: InvoiceView): Promise<Buffer> {
  // Without a VAT registration the rate is 0 and the document is a plain invoice (see invoices.service).
  const title = inv.kind === 'CREDIT_NOTE' ? 'Credit note' : inv.vatRate > 0 ? 'Tax invoice' : 'Invoice';
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${title} ${inv.number}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const W = doc.page.width - 96;

    doc.rect(0, 0, doc.page.width, 84).fill(BRAND);
    doc.fill('#FFFFFF').font('Helvetica-Bold').fontSize(22).text('YatraHyve', 48, 26);
    doc.font('Helvetica').fontSize(10).text(title.toUpperCase(), 48, 54);
    doc.font('Helvetica-Bold').fontSize(12).text(inv.number, 300, 30, { width: W - 252, align: 'right' });
    doc.font('Helvetica').fontSize(9).text(`Issued ${nepalDate(inv.issuedAt)} · FY ${inv.fiscalYear}`, 300, 48, { width: W - 252, align: 'right' });

    let y = 108;
    const block = (x: number, heading: string, lines: (string | null)[]) => {
      doc.fill(MUTED).font('Helvetica-Bold').fontSize(8).text(heading.toUpperCase(), x, y);
      let yy = y + 13;
      for (const l of lines.filter(Boolean) as string[]) {
        doc.fill(INK).font('Helvetica').fontSize(10).text(l, x, yy, { width: W / 2 - 12 });
        yy = doc.y + 2;
      }
      return yy;
    };
    const left = block(48, 'Seller', [inv.seller.name, inv.seller.pan ? `PAN/VAT ${inv.seller.pan}` : null, inv.seller.address]);
    const right = block(48 + W / 2, 'Billed to', [inv.buyer.name, inv.buyer.pan ? `PAN/VAT ${inv.buyer.pan}` : null, inv.buyer.email]);
    y = Math.max(left, right) + 14;

    doc.fill(INK).font('Helvetica').fontSize(10).text(`Booking ${inv.bookingReference}${inv.originalNumber ? ` · corrects invoice ${inv.originalNumber}` : ''}`, 48, y);
    y += 24;

    doc.rect(48, y, W, 20).fill('#EEF3F3');
    doc.fill(INK).font('Helvetica-Bold').fontSize(9).text('Description', 56, y + 6).text('VAT', 48 + W - 190, y + 6, { width: 60 }).text('Amount', 48 + W - 120, y + 6, { width: 112, align: 'right' });
    y += 26;
    for (const l of inv.lines) {
      doc.font('Helvetica').fontSize(10).fill(INK).text(l.description, 56, y, { width: W - 210 });
      const rowEnd = doc.y;
      doc.fill(MUTED).fontSize(9).text(l.tax === 'TAXABLE' ? (inv.vatRate > 0 ? `${inv.vatRate}% incl.` : '—') : 'Exempt', 48 + W - 190, y, { width: 60 });
      doc.fill(INK).fontSize(10).text(npr(l.amount), 48 + W - 120, y, { width: 112, align: 'right' });
      y = Math.max(rowEnd, doc.y) + 6;
    }
    doc.moveTo(48, y).lineTo(48 + W, y).strokeColor('#D5DCE3').stroke();
    y += 10;
    const total = (label: string, v: number, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10).fill(bold ? INK : MUTED).text(label, 48 + W - 330, y, { width: 200, align: 'right' });
      doc.fill(INK).text(npr(v), 48 + W - 120, y, { width: 112, align: 'right' });
      y += bold ? 20 : 16;
    };
    total('Fare collected for the supplier (exempt)', inv.supplierAmount);
    total('Our charges, taxable value', inv.taxableAmount);
    if (inv.vatRate > 0) total(`VAT ${inv.vatRate}%`, inv.vatAmount);
    total(inv.kind === 'CREDIT_NOTE' ? 'Total credited' : 'Total', inv.total, true);

    doc.fill(MUTED).font('Helvetica').fontSize(8).text('Computer-generated document. Amounts in Nepalese rupees.', 48, doc.page.height - 72, { width: W, align: 'center' });
    doc.end();
  });
}
