import { pdfBrand } from './pdf-brand';
import PDFDocument from 'pdfkit';
import { PRODUCT_DOCUMENT_LABELS, type ProductType } from '@yatrahyve/shared';

const BRAND = '#0B5D5B';
const INK = '#1C2430';
const MUTED = '#5B6676';
const WARN = '#9A5B00';
const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * What a product's voucher shows (6.1): hotels, tours, rentals, insurance and eSIM build one from supplier-confirmed
 * data. The layout is shared so every product's document looks the same and carries the same safeguards.
 */
export interface VoucherInput {
  productType: ProductType;
  reference: string;
  /** The supplier's confirmation number, policy number or order id. */
  supplierReference: string | null;
  supplierName: string;
  /** e.g. hotel name and city, tour name, policy cover. */
  title: string;
  subtitle?: string | null;
  /** Label/value pairs: dates, room, pickup point, cover limits… */
  details: { label: string; value: string }[];
  travellers: { name: string; note?: string | null }[];
  /** What the customer paid. Agency bookings show the agency's customer price instead, or nothing. */
  amountPaid: number | null;
  /** Terms the supplier set: cancellation, inclusions, how to use an eSIM… */
  terms: string[];
  contact: { name: string; phone: string; email: string };
  bookedThrough?: { name: string; phone: string | null; email: string | null } | null;
  /** 7.6: a storefront booking's brand. */
  storefront?: { name: string; color: string } | null;
  /** From a test supplier: marked across the page as not valid. */
  testInventory: boolean;
}

export function renderVoucherPdf(v: VoucherInput): Promise<Buffer> {
  const label = PRODUCT_DOCUMENT_LABELS[v.productType];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${v.storefront?.name ?? 'YatraHyve'} ${label.toLowerCase()} ${v.reference}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const brand = pdfBrand(v, BRAND);
    doc.rect(0, 0, doc.page.width, 92).fill(brand.color);
    doc.fill('#FFFFFF').font('Helvetica-Bold').fontSize(24).text(brand.name, 48, 30, { width: 280, lineBreak: false });
    if (brand.platform) doc.font('Helvetica').fontSize(8).text(brand.platform, 48, 76, { width: 280 });
    doc.font('Helvetica').fontSize(10).text(label, 48, 60);
    doc.font('Helvetica-Bold').fontSize(10).text(`Booking ${v.reference}`, 300, 34, { width: 247, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(14).text(v.supplierReference ? `Ref ${v.supplierReference}` : 'Ref —', 300, 50, { width: 247, align: 'right' });

    let y = 112;
    if (v.testInventory) {
      doc.roundedRect(48, y, 499, 34, 6).fill('#FFF4D6');
      doc.fill(WARN).font('Helvetica-Bold').fontSize(10).text(`TEST ${label.toUpperCase()} — NOT VALID`, 60, y + 7);
      doc.font('Helvetica').fontSize(8.5).text(`Issued from test inventory (${v.supplierName}). Nothing real was booked.`, 60, y + 20);
      y += 46;
    }

    doc.fill(INK).font('Helvetica-Bold').fontSize(17).text(v.title, 48, y, { width: 499 });
    y = doc.y + 2;
    if (v.subtitle) {
      doc.font('Helvetica').fontSize(10).fill(MUTED).text(v.subtitle, 48, y, { width: 499 });
      y = doc.y;
    }
    doc.font('Helvetica').fontSize(9).fill(MUTED).text(`Supplier: ${v.supplierName}`, 48, y + 4, { width: 499 });
    y = doc.y + 14;

    for (const d of v.details) {
      doc.font('Helvetica-Bold').fontSize(9).fill(MUTED).text(d.label.toUpperCase(), 48, y, { width: 150 });
      doc.font('Helvetica').fontSize(10).fill(INK).text(d.value, 200, y, { width: 347 });
      y = Math.max(doc.y, y + 14) + 4;
    }

    y += 10;
    doc.fill(INK).font('Helvetica-Bold').fontSize(13).text('Travellers', 48, y);
    y += 20;
    doc.font('Helvetica').fontSize(10);
    for (const t of v.travellers) {
      doc.fill(INK).text(t.name, 48, y, { width: 260 });
      if (t.note) doc.fill(MUTED).text(t.note, 310, y, { width: 237 });
      y += 16;
    }

    if (v.amountPaid != null) {
      y += 10;
      doc.fill(INK).font('Helvetica-Bold').fontSize(11).text('Total paid', 48, y).text(npr(v.amountPaid), 347, y, { width: 200, align: 'right' });
      y += 20;
    }

    if (v.terms.length) {
      y += 8;
      doc.fill(INK).font('Helvetica-Bold').fontSize(10).text('Terms', 48, y);
      y += 14;
      doc.font('Helvetica').fontSize(8.5).fill(MUTED);
      for (const t of v.terms) {
        doc.text(`• ${t}`, 48, y, { width: 499 });
        y = doc.y + 3;
      }
    }

    y += 12;
    doc.fill(INK).font('Helvetica-Bold').fontSize(10).text('Contact', 48, y);
    doc.font('Helvetica').fontSize(10).fill(MUTED).text(`${v.contact.name} · ${v.contact.phone} · ${v.contact.email}`, 48, y + 14);
    y += 36;
    if (v.bookedThrough) {
      const a = v.bookedThrough;
      doc.font('Helvetica-Bold').fontSize(10).fill(INK).text('Booked through', 48, y);
      doc.font('Helvetica').fontSize(10).fill(MUTED).text([a.name, a.phone, a.email].filter(Boolean).join(' · '), 48, y + 14);
    }

    if (v.testInventory) {
      doc.save().rotate(-35, { origin: [300, 420] }).fill('#9A5B00').opacity(0.08).font('Helvetica-Bold').fontSize(64).text('TEST — NOT VALID', 40, 400).restore();
    }
    doc.end();
  });
}
