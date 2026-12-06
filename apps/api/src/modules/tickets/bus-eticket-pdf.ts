import { pdfBrand } from './pdf-brand';
import PDFDocument from 'pdfkit';
import type { BookingSummary } from '@yatrahyve/shared';

const BRAND = '#0B5D5B';
const INK = '#1C2430';
const MUTED = '#5B6676';
const WARN = '#9A5B00';

const fmtDate = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Bus e-ticket (2.3), generated only from operator-confirmed data (status TICKETED). A ticket from test
 * inventory says so in the header and across the page: it is not valid for travel.
 */
export function renderBusETicket(b: BookingSummary): Promise<Buffer> {
  if (b.status !== 'TICKETED' && b.status !== 'CANCELLATION_REQUESTED') {
    return Promise.reject(new Error('E-ticket is only available for confirmed bookings'));
  }
  const bus = b.bus;
  if (!bus) return Promise.reject(new Error('Not a bus booking'));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${b.storefront?.name ?? 'YatraHyve'} bus ticket ${b.reference}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    const brand = pdfBrand(b, BRAND);
    doc.rect(0, 0, doc.page.width, 92).fill(brand.color);
    doc.fill('#FFFFFF').font('Helvetica-Bold').fontSize(24).text(brand.name, 48, 30, { width: 280, lineBreak: false });
    if (brand.platform) doc.font('Helvetica').fontSize(8).text(brand.platform, 48, 76, { width: 280 });
    doc.font('Helvetica').fontSize(10).text('Bus e-ticket', 48, 60);
    doc.font('Helvetica-Bold').fontSize(10).text(`Booking ${b.reference}`, 340, 34, { width: 207, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(16).text(`PNR ${b.pnr ?? '—'}`, 340, 50, { width: 207, align: 'right' });

    let y = 112;
    if (bus.testInventory) {
      doc.roundedRect(48, y, 499, 34, 6).fill('#FFF4D6');
      doc.fill(WARN).font('Helvetica-Bold').fontSize(10).text('TEST TICKET — NOT VALID FOR TRAVEL', 60, y + 7);
      doc.font('Helvetica').fontSize(8.5).text('Issued from test inventory (mock bus operator). No real seat exists.', 60, y + 20);
      y += 46;
    }
    doc.fill(BRAND).font('Helvetica-Bold').fontSize(11).text('STATUS: SEATS CONFIRMED', 48, y);
    y += 26;

    // Trip
    doc.roundedRect(48, y, 499, 96, 6).lineWidth(0.8).stroke('#D5DCE4');
    doc.fill(INK).font('Helvetica-Bold').fontSize(17).text(bus.originName, 64, y + 14, { width: 170 });
    doc.font('Helvetica').fontSize(10).fill(MUTED).text(`${fmtDate(bus.departureDate)} · ${bus.departureTime}`, 64, y + 38, { width: 170 });
    doc.text('→', 240, y + 18);
    doc.fill(INK).font('Helvetica-Bold').fontSize(17).text(bus.destinationName, 270, y + 14, { width: 140 });
    doc.font('Helvetica').fontSize(10).fill(MUTED).text(`${fmtDate(bus.arrivalDate)} · ${bus.arrivalTime}`, 270, y + 38, { width: 140 });
    doc.fill(INK).font('Helvetica-Bold').fontSize(11).text(bus.operatorName, 400, y + 14, { width: 132, align: 'right' });
    doc.font('Helvetica').fontSize(9).fill(MUTED).text(bus.busType, 400, y + 30, { width: 132, align: 'right' });
    doc.fontSize(9).fill(MUTED).text(`Board: ${bus.boardingPoint.name} at ${bus.boardingPoint.time}`, 64, y + 62, { width: 460 });
    doc.text(`Drop: ${bus.droppingPoint.name} at ${bus.droppingPoint.time}`, 64, y + 76, { width: 460 });
    y += 112;

    // Passengers
    doc.fill(INK).font('Helvetica-Bold').fontSize(13).text('Passengers', 48, y);
    y += 20;
    doc.font('Helvetica-Bold').fontSize(9).fill(MUTED);
    doc.text('NAME', 48, y).text('SEAT', 270, y).text('AGE / GENDER', 330, y).text('TICKET', 430, y);
    y += 14;
    doc.font('Helvetica').fontSize(10).fill(INK);
    for (const p of b.passengers) {
      const seat = bus.seats.find((s) => s.passengerId === p.id);
      doc.text(`${p.title} ${p.firstName} ${p.lastName}`, 48, y, { width: 215 });
      doc.font('Helvetica-Bold').text(seat ? `${seat.seatNumber}${seat.deck === 'UPPER' ? ' (upper)' : ''}` : '—', 270, y);
      doc.font('Helvetica').text(`${seat?.age ?? '—'} / ${p.gender === 'FEMALE' ? 'F' : 'M'}`, 330, y);
      doc.text(seat?.ticketNumber ?? '—', 430, y, { width: 117 });
      y += 18;
    }

    // Fare
    y += 12;
    doc.font('Helvetica-Bold').fontSize(13).text('Fare summary', 48, y);
    y += 20;
    doc.font('Helvetica').fontSize(10);
    for (const f of b.fareBreakdown) {
      doc.text(`Seat × ${f.count}`, 48, y).text(npr(f.totalPerPax * f.count), 347, y, { width: 200, align: 'right' });
      y += 14;
      const fee = Math.round(((f.markup ?? 0) + f.serviceFee) * 100) / 100;
      doc.fill(MUTED).fontSize(8).text(
        `Seat fare ${npr(f.fareCharge)}${f.commission ? ` · Operator discount −${npr(f.commission)}` : ''}${fee ? ` · Service fee ${npr(fee)}` : ''}${f.discount ? ` · YatraHyve discount −${npr(f.discount)}` : ''} (per seat, VAT included by the operator)`,
        48,
        y,
        { width: 499 },
      );
      doc.fill(INK).fontSize(10);
      y += 20;
    }
    doc.font('Helvetica-Bold').text('Total paid', 48, y).text(npr(b.totalAmount), 347, y, { width: 200, align: 'right' });
    y += 28;

    // Cancellation policy
    doc.font('Helvetica-Bold').fontSize(10).text('Cancellation', 48, y);
    y += 14;
    const bands = [...bus.cancellationPolicy].sort((a, c) => c.hoursBeforeDeparture - a.hoursBeforeDeparture);
    doc.font('Helvetica').fontSize(8.5).fill(MUTED);
    const lastCancellable = Math.min(...bands.filter((x) => x.chargePercent < 100).map((x) => x.hoursBeforeDeparture));
    for (const r of bands) {
      doc.text(r.chargePercent >= 100 ? `Less than ${lastCancellable} hours before departure: not cancellable` : `${r.hoursBeforeDeparture}+ hours before departure: operator keeps ${r.chargePercent}% of the seat fare`, 48, y, { width: 499 });
      y += 12;
    }
    doc.text('YatraHyve’s service fee is not refundable. Cancel online from Manage booking.', 48, y, { width: 499 });
    y += 22;

    doc.fill(INK).font('Helvetica-Bold').fontSize(10).text('Contact', 48, y);
    doc.font('Helvetica').fontSize(10).fill(MUTED).text(`${b.contact.name} · ${b.contact.phone} · ${b.contact.email}`, 48, y + 14);
    y += 40;

    // An agency booking: who sold it and how to reach them (5.4).
    if (b.bookedThrough) {
      const a = b.bookedThrough;
      doc.font('Helvetica-Bold').fontSize(10).fill(INK).text('Booked through', 48, y);
      doc.font('Helvetica').fontSize(10).fill(MUTED).text([a.name, a.phone, a.email].filter(Boolean).join(' · '), 48, y + 14);
      y += 36;
    }

    doc.fill(MUTED).fontSize(8).text(
      'Be at your boarding point at least 15 minutes before the time shown, with a photo ID for each passenger. ' +
        'Show this ticket (printed or on your phone) to the conductor. Departure times can change because of road conditions; the operator will contact you on the number above.',
      48,
      y,
      { width: 499 },
    );
    if (bus.testInventory) {
      doc.save().rotate(-30, { origin: [300, 470] }).fill('#E7C35A').opacity(0.18).font('Helvetica-Bold').fontSize(54).text('TEST TICKET', 120, 440).restore();
    }
    doc.opacity(1).fill(MUTED).fontSize(8).text(`Generated ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC`, 48, doc.page.height - 60, { width: 499, align: 'center' });
    doc.end();
  });
}
