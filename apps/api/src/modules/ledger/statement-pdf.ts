import PDFDocument from 'pdfkit';
import type { WalletStatement } from '@yatrahyve/shared';
import { nepalTime, statementDates } from './ledger.service';

const BRAND = '#0B5D5B';
const INK = '#1C2430';
const MUTED = '#5B6676';
const LINE = '#D5DCE3';
const amt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n: number) => (n < 0 ? `−${amt(-n)}` : amt(n));
const nepalDay = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * The agency's wallet statement as a PDF (5.5): the same lines, running balance and totals as the CSV and the
 * portal, drawn from the ledger. Dates and times are Nepal time.
 */
export function renderStatementPdf(s: WalletStatement, generatedAt = new Date()): Promise<Buffer> {
  const period = statementDates(s);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `Wallet statement ${s.agency.code} ${period.from} to ${period.to}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const L = 40;
    const W = doc.page.width - 80;
    const bottom = doc.page.height - 60;

    doc.rect(0, 0, doc.page.width, 76).fill(BRAND);
    doc.fill('#FFFFFF').font('Helvetica-Bold').fontSize(20).text('YatraHyve Business', L, 22);
    doc.font('Helvetica').fontSize(10).text('WALLET STATEMENT', L, 48);
    doc.font('Helvetica-Bold').fontSize(11).text(`${s.agency.name}`, L + W / 2, 24, { width: W / 2, align: 'right' });
    doc.font('Helvetica').fontSize(9).text(`Agency ${s.agency.code}`, L + W / 2, 42, { width: W / 2, align: 'right' });

    let y = 96;
    doc.fill(INK).font('Helvetica').fontSize(10).text(`Period: ${nepalDay(period.from)} to ${nepalDay(period.to)} (Nepal time)`, L, y);
    y += 22;

    // Summary boxes.
    const boxes: [string, number][] = [
      ['Opening balance', s.openingBalance],
      ['Money in', s.totalIn],
      ['Money out', -s.totalOut],
      ['Closing balance', s.closingBalance],
    ];
    const bw = (W - 18) / 4;
    boxes.forEach(([label, v], i) => {
      const x = L + i * (bw + 6);
      doc.roundedRect(x, y, bw, 44, 4).strokeColor(LINE).stroke();
      doc.fill(MUTED).font('Helvetica-Bold').fontSize(7).text(label.toUpperCase(), x + 8, y + 8, { width: bw - 16 });
      doc.fill(INK).font('Helvetica-Bold').fontSize(11).text(`NPR ${signed(v)}`, x + 8, y + 22, { width: bw - 16 });
    });
    y += 62;

    const cols = [
      { label: 'Date', x: L, w: 78 },
      { label: 'Reference', x: L + 80, w: 78 },
      { label: 'Description', x: L + 160, w: W - 160 - 3 * 70 },
      { label: 'In', x: L + W - 210, w: 66, right: true },
      { label: 'Out', x: L + W - 140, w: 66, right: true },
      { label: 'Balance', x: L + W - 70, w: 70, right: true },
    ];
    const header = () => {
      doc.rect(L, y, W, 18).fill('#EEF3F3');
      doc.fill(INK).font('Helvetica-Bold').fontSize(8);
      for (const c of cols) doc.text(c.label, c.x + 3, y + 5, { width: c.w - 6, align: c.right ? 'right' : 'left' });
      y += 22;
    };
    header();
    if (!s.lines.length) {
      doc.fill(MUTED).font('Helvetica').fontSize(9).text('No transactions in this period.', L + 3, y);
      y += 16;
    }
    for (const l of s.lines) {
      const desc = l.bookingReference ? `${l.description} · Booking ${l.bookingReference}` : l.description;
      doc.font('Helvetica').fontSize(8);
      const h = Math.max(doc.heightOfString(desc, { width: cols[2].w - 6 }), 10) + 6;
      if (y + h > bottom) {
        doc.addPage();
        y = 40;
        header();
      }
      doc.fill(INK).font('Helvetica').fontSize(8);
      doc.text(nepalTime(l.date), cols[0].x + 3, y, { width: cols[0].w - 6 });
      doc.font('Courier').fontSize(7.5).text(l.journalReference, cols[1].x + 3, y + 0.5, { width: cols[1].w - 6 });
      doc.font('Helvetica').fontSize(8).text(desc, cols[2].x + 3, y, { width: cols[2].w - 6 });
      doc.text(l.amount > 0 ? amt(l.amount) : '', cols[3].x + 3, y, { width: cols[3].w - 6, align: 'right' });
      doc.text(l.amount < 0 ? amt(-l.amount) : '', cols[4].x + 3, y, { width: cols[4].w - 6, align: 'right' });
      doc.font('Helvetica-Bold').text(signed(l.balance), cols[5].x + 3, y, { width: cols[5].w - 6, align: 'right' });
      y += h;
      doc.moveTo(L, y - 3).lineTo(L + W, y - 3).strokeColor('#EEF1F4').stroke();
    }
    if (y + 40 > bottom) {
      doc.addPage();
      y = 40;
    }
    y += 6;
    doc.fill(INK).font('Helvetica-Bold').fontSize(10).text(`Closing balance: NPR ${signed(s.closingBalance)}`, L, y, { width: W, align: 'right' });
    y += 18;
    doc.fill(MUTED).font('Helvetica').fontSize(8).text('A negative balance is credit in use: the amount you owe YatraHyve.', L, y, { width: W, align: 'right' });

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // Writing in the bottom margin would otherwise start a new page.
      doc.page.margins.bottom = 0;
      doc
        .fill(MUTED)
        .font('Helvetica')
        .fontSize(7.5)
        .text(`Generated ${nepalTime(generatedAt)} Nepal time from the YatraHyve ledger. Amounts in Nepalese rupees. Page ${i - range.start + 1} of ${range.count}`, L, doc.page.height - 40, {
          width: W,
          align: 'center',
          lineBreak: false,
        });
    }
    doc.end();
  });
}
