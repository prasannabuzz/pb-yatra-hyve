import { pdfBrand } from './pdf-brand';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { BookingSummary } from '@yatrahyve/shared';

const BRAND = '#0B5D5B';
const INK = '#1C2430';
const MUTED = '#5B6676';
const WARN = '#9A5B00';

const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const country = (c: string) => {
  try {
    return regionNames?.of(c) ?? c;
  } catch {
    return c;
  }
};

/**
 * eSIM details (6.2): one page per eSIM with its QR code, the manual-install codes and the steps. Built only from a
 * summary with the activation details revealed (the customer's or the agency's view). Test eSIMs are marked.
 */
export async function renderEsimPdf(b: BookingSummary): Promise<Buffer> {
  const e = b.esim;
  if (!e || e.delivery !== 'DELIVERED' || !e.sims.length) throw new Error('eSIM not delivered');
  const qrs = await Promise.all(e.sims.map((s) => (s.qrCodeData ? QRCode.toBuffer(s.qrCodeData, { errorCorrectionLevel: 'M', margin: 1, width: 360 }) : null)));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${b.storefront?.name ?? 'YatraHyve'} eSIM ${b.reference}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    e.sims.forEach((sim, i) => {
      if (i > 0) doc.addPage();
      const brand = pdfBrand(b, BRAND);
      doc.rect(0, 0, doc.page.width, 92).fill(brand.color);
      doc.fill('#FFFFFF').font('Helvetica-Bold').fontSize(24).text(brand.name, 48, 30, { width: 280, lineBreak: false });
      if (brand.platform) doc.font('Helvetica').fontSize(8).text(brand.platform, 48, 76, { width: 280 });
      doc.font('Helvetica').fontSize(10).text('Travel eSIM', 48, 60);
      doc.font('Helvetica-Bold').fontSize(10).text(`Booking ${b.reference}`, 300, 34, { width: 247, align: 'right' });
      doc.font('Helvetica').fontSize(10).text(e.sims.length > 1 ? `eSIM ${i + 1} of ${e.sims.length}` : 'eSIM', 300, 52, { width: 247, align: 'right' });

      let y = 112;
      if (e.testInventory) {
        doc.roundedRect(48, y, 499, 34, 6).fill('#FFF4D6');
        doc.fill(WARN).font('Helvetica-Bold').fontSize(10).text('TEST eSIM — CANNOT BE INSTALLED', 60, y + 7);
        doc.font('Helvetica').fontSize(8.5).text('Issued from test inventory. Nothing real was bought; the code points nowhere.', 60, y + 20);
        y += 46;
      }
      doc.fill(INK).font('Helvetica-Bold').fontSize(17).text(e.packageTitle, 48, y, { width: 499 });
      y = doc.y + 2;
      const where = e.countries.length > 1 ? `${e.destinationName}: ${e.countries.map(country).join(', ')}` : e.destinationName;
      doc.font('Helvetica').fontSize(10).fill(MUTED).text(`${e.dataLabel} · ${e.validityDays} days · ${e.operatorName}`, 48, y, { width: 499 });
      doc.text(`Works in ${where}`, 48, doc.y + 2, { width: 499 });
      y = doc.y + 16;

      const qr = qrs[i];
      if (qr) doc.image(qr, 48, y, { width: 180 });
      const x = 250;
      doc.fill(INK).font('Helvetica-Bold').fontSize(11).text('Scan to install', x, y);
      doc.font('Helvetica').fontSize(9).fill(MUTED).text('Settings › Mobile data › Add eSIM › Use QR code. Use Wi-Fi, and install before you travel.', x, doc.y + 4, { width: 297 });
      let ky = doc.y + 12;
      const kv = (k: string, v: string | null) => {
        if (!v) return;
        doc.font('Helvetica-Bold').fontSize(8).fill(MUTED).text(k.toUpperCase(), x, ky, { width: 297 });
        doc.font('Courier').fontSize(9.5).fill(INK).text(v, x, doc.y + 1, { width: 297 });
        ky = doc.y + 8;
      };
      kv('ICCID', sim.iccid);
      kv('SM-DP+ address', sim.smdpAddress);
      kv('Activation code', sim.activationCode);
      y = Math.max(y + 190, ky) + 8;

      const section = (title: string, steps: string[]) => {
        if (!steps.length) return;
        doc.fill(INK).font('Helvetica-Bold').fontSize(11).text(title, 48, y);
        y = doc.y + 4;
        doc.font('Helvetica').fontSize(9).fill(MUTED);
        steps.forEach((s, n) => {
          doc.text(`${n + 1}. ${s}`, 56, y, { width: 491 });
          y = doc.y + 3;
        });
        y += 8;
      };
      const ins = e.installation;
      section('Install with the QR code', ins?.qrSteps ?? []);
      section('Or enter the details by hand', ins?.manualSteps ?? []);
      section('When you arrive', [...(ins?.networkSteps ?? []), ...(ins?.apn ? [`If asked for an APN, use: ${ins.apn}`] : [])]);

      doc.font('Helvetica-Bold').fontSize(9).fill(INK).text('Keep this safe.', 48, y, { continued: true }).font('Helvetica').fill(MUTED).text(' Anyone with this code can install the eSIM, and it can be installed only once: don’t delete it from your phone.', { width: 499 });
      if (b.bookedThrough) {
        const a = b.bookedThrough;
        doc.font('Helvetica-Bold').fontSize(9).fill(INK).text('Booked through ', 48, doc.y + 10, { continued: true }).font('Helvetica').fill(MUTED).text([a.name, a.phone, a.email].filter(Boolean).join(' · '));
      }
      if (e.testInventory) {
        doc.save().rotate(-35, { origin: [300, 420] }).fill(WARN).opacity(0.08).font('Helvetica-Bold').fontSize(64).text('TEST — NOT VALID', 40, 400).restore();
      }
    });
    doc.end();
  });
}
