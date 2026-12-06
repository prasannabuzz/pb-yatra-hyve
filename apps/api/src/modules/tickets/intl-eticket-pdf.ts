import { pdfBrand } from './pdf-brand';
import PDFDocument from 'pdfkit';
import { CABIN_LABELS, formatDuration, type BookingSummary } from '@yatrahyve/shared';

const BRAND = '#0B5D5B';
const INK = '#1C2430';
const MUTED = '#5B6676';
const WARN = '#9A5B00';
const LINE = '#D5DCE4';

const fmtDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fee = (f: { serviceFee: number; markup?: number }) => Math.round(((f.markup ?? 0) + f.serviceFee) * 100) / 100;

/**
 * International e-ticket and itinerary receipt (6.3): every flight with local times, connections, the travellers with
 * their ticket numbers and passport (last four characters only), baggage and fare rules. Built only from a ticketed
 * booking. Test-supplier tickets carry a banner and a watermark.
 */
export function renderIntlETicket(b: BookingSummary): Promise<Buffer> {
  const f = b.intlFlight;
  if (!f) return Promise.reject(new Error('Not an international booking'));
  if (b.status !== 'TICKETED' && b.status !== 'CANCELLATION_REQUESTED') return Promise.reject(new Error('E-ticket is only available for ticketed bookings'));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${b.storefront?.name ?? 'YatraHyve'} e-ticket ${b.reference}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const bottom = () => doc.page.height - 80;
    const room = (y: number, need: number) => {
      if (y + need <= bottom()) return y;
      doc.addPage();
      watermark();
      return 48;
    };
    const watermark = () => {
      if (f.testInventory) doc.save().rotate(-35, { origin: [300, 420] }).fill(WARN).opacity(0.08).font('Helvetica-Bold').fontSize(60).text('TEST — NOT VALID', 40, 400).restore();
    };

    const brand = pdfBrand(b, BRAND);
    doc.rect(0, 0, doc.page.width, 92).fill(brand.color);
    doc.fill('#FFFFFF').font('Helvetica-Bold').fontSize(24).text(brand.name, 48, 30, { width: 280, lineBreak: false });
    if (brand.platform) doc.font('Helvetica').fontSize(8).text(brand.platform, 48, 76, { width: 280 });
    doc.font('Helvetica').fontSize(10).text('Electronic Ticket / Itinerary Receipt', 48, 60);
    doc.font('Helvetica-Bold').fontSize(10).text(`Booking ${b.reference}`, 300, 34, { width: 247, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(16).text(`Airline ref ${b.pnr ?? '—'}`, 300, 50, { width: 247, align: 'right' });
    watermark();

    let y = 112;
    if (f.testInventory) {
      doc.roundedRect(48, y, 499, 34, 6).fill('#FFF4D6');
      doc.fill(WARN).font('Helvetica-Bold').fontSize(10).text('TEST TICKET — NOT VALID FOR TRAVEL', 60, y + 7);
      doc.font('Helvetica').fontSize(8.5).text('Issued from a test supplier. No seat was booked with any airline.', 60, y + 20);
      y += 46;
    }
    doc.fill(BRAND).font('Helvetica-Bold').fontSize(11).text(b.status === 'TICKETED' ? 'STATUS: TICKETS ISSUED' : 'STATUS: CANCELLATION REQUESTED', 48, y);
    doc.fill(MUTED).font('Helvetica').fontSize(9).text(`Issued by ${f.validatingCarrierName} · ${f.fareBrand} · ${CABIN_LABELS[f.cabin]}`, 48, y + 15);
    y += 38;

    f.slices.forEach((s, si) => {
      y = room(y, 60);
      doc.fill(INK).font('Helvetica-Bold').fontSize(13).text(`${si === 0 ? 'Departure' : 'Return'} · ${s.origin} → ${s.destination}`, 48, y);
      doc.fill(MUTED).font('Helvetica').fontSize(9).text(`${fmtDate(s.departureDate)} · ${formatDuration(s.durationMinutes)} · ${s.stops === 0 ? 'Direct' : `${s.stops} stop${s.stops > 1 ? 's' : ''}`}`, 300, y + 3, { width: 247, align: 'right' });
      y += 22;
      s.segments.forEach((g, gi) => {
        y = room(y, 74);
        doc.roundedRect(48, y, 499, 62, 6).lineWidth(0.8).stroke(LINE);
        doc.font('Helvetica-Bold').fontSize(16).fill(INK).text(g.origin, 62, y + 10);
        doc.font('Helvetica').fontSize(9).fill(MUTED).text(`${g.departureTime} · ${fmtDate(g.departureDate)}`, 62, y + 32);
        doc.text(g.originName ?? '', 62, y + 44, { width: 120 });
        doc.font('Helvetica-Bold').fontSize(16).fill(INK).text(g.destination, 200, y + 10);
        doc.font('Helvetica').fontSize(9).fill(MUTED).text(`${g.arrivalTime} · ${fmtDate(g.arrivalDate)}`, 200, y + 32);
        doc.text(g.destinationName ?? '', 200, y + 44, { width: 120 });
        doc.font('Helvetica-Bold').fontSize(11).fill(INK).text(`${g.marketingCarrierName} ${g.flightNumber}`, 330, y + 10, { width: 205, align: 'right' });
        doc.font('Helvetica').fontSize(9).fill(MUTED).text(`${formatDuration(g.durationMinutes)} · ${CABIN_LABELS[g.cabin]}${g.fareBasis ? ` · ${g.fareBasis}` : ''}`, 330, y + 28, { width: 205, align: 'right' });
        if (g.operatingCarrierName) doc.text(`Operated by ${g.operatingCarrierName}`, 330, y + 42, { width: 205, align: 'right' });
        y += 68;
        const l = s.layovers[gi];
        if (l) {
          doc.fill(WARN).font('Helvetica').fontSize(9).text(`Connection in ${l.airport}: ${formatDuration(l.minutes)}${l.changeOfAirport ? ' — change of airport' : ''}`, 62, y);
          y += 16;
        }
      });
      y += 6;
    });

    y = room(y, 40 + b.passengers.length * 18);
    doc.fill(INK).font('Helvetica-Bold').fontSize(13).text('Travellers', 48, y);
    y += 20;
    doc.font('Helvetica-Bold').fontSize(8.5).fill(MUTED).text('NAME', 48, y).text('PASSPORT', 250, y).text('TICKET NUMBER', 390, y);
    y += 13;
    doc.font('Helvetica').fontSize(10).fill(INK);
    for (const p of b.passengers) {
      const ticket = [...new Set(p.tickets.map((t) => t.ticketNumber).filter(Boolean))].join(', ') || '—';
      doc.text(`${p.title} ${p.firstName} ${p.lastName} (${p.paxType === 'CHILD' ? 'child' : 'adult'})`, 48, y, { width: 196 });
      doc.text(p.document ? `${p.document.country} ••••${p.document.last4} · exp ${p.document.expiry}` : '—', 250, y, { width: 135 });
      doc.text(ticket, 390, y, { width: 157 });
      y += 18;
    }

    y = room(y + 8, 70);
    doc.fill(INK).font('Helvetica-Bold').fontSize(13).text('Baggage and fare rules', 48, y);
    y += 18;
    doc.font('Helvetica').fontSize(9.5).fill(INK).text(`Cabin bag: ${f.baggage.cabin ?? 'none included'} · Checked bag: ${f.baggage.checked ?? 'none included'} (per traveller)`, 48, y, { width: 499 });
    y = doc.y + 4;
    for (const line of f.conditions.summary) {
      doc.fill(MUTED).fontSize(8.5).text(`• ${line}`, 48, y, { width: 499 });
      y = doc.y + 2;
    }

    y = room(y + 10, 60 + b.fareBreakdown.length * 30);
    doc.fill(INK).font('Helvetica-Bold').fontSize(13).text('Fare summary', 48, y);
    y += 18;
    doc.font('Helvetica').fontSize(10);
    for (const x of b.fareBreakdown) {
      doc.fill(INK).text(`${x.paxType === 'ADULT' ? 'Adult' : 'Child'} × ${x.count}`, 48, y).text(npr(x.totalPerPax * x.count), 347, y, { width: 200, align: 'right' });
      y += 14;
      doc.fill(MUTED).fontSize(8).text(`Fare ${npr(x.fareCharge)} · Taxes ${npr(x.psc)}${fee(x) ? ` · Service fee ${npr(fee(x))}` : ''}${x.discount ? ` · Discount −${npr(x.discount)}` : ''} (per traveller)`, 48, y, { width: 499 });
      doc.fontSize(10);
      y += 18;
    }
    if (b.coupon) {
      doc.fill(INK).text(`Coupon ${b.coupon.code}`, 48, y).text(`−${npr(b.coupon.discount)}`, 347, y, { width: 200, align: 'right' });
      y += 16;
    }
    doc.fill(INK).font('Helvetica-Bold').text('Total paid', 48, y).text(npr(b.totalAmount), 347, y, { width: 200, align: 'right' });
    y += 28;

    y = room(y, 90);
    doc.font('Helvetica-Bold').fontSize(10).text('Contact', 48, y);
    doc.font('Helvetica').fontSize(10).fill(MUTED).text(`${b.contact.name} · ${b.contact.phone} · ${b.contact.email}`, 48, y + 14);
    y += 36;
    if (b.bookedThrough) {
      const a = b.bookedThrough;
      doc.font('Helvetica-Bold').fontSize(10).fill(INK).text('Booked through', 48, y);
      doc.font('Helvetica').fontSize(10).fill(MUTED).text([a.name, a.phone, a.email].filter(Boolean).join(' · '), 48, y + 14);
      y += 36;
    }
    doc.fill(MUTED).fontSize(8).text(
      'Times are local at each airport. Check in at least 3 hours before an international departure with this receipt and the passport named above. ' +
        'You are responsible for visas, transit visas and entry rules of every country on the trip. Schedules can change; check with the airline before you travel. ' +
        (b.bookedThrough ? `For changes or cancellations contact ${b.bookedThrough.name}.` : 'Changes and cancellations follow the fare rules above; manage the booking on yatrahyve or contact our support team.'),
      48,
      y,
      { width: 499 },
    );
    doc.text(`Generated ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC`, 48, doc.page.height - 60, { width: 499, align: 'center' });
    doc.end();
  });
}
