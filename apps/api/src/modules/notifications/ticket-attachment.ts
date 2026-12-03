import { getBookingById, toSummary } from '../bookings/booking-view';
import { renderETicket } from '../tickets/eticket-pdf';
import { registerAttachments } from './notification.service';

/** The e-ticket PDF goes with every TICKET_ISSUED email, rendered fresh at delivery time. */
registerAttachments('TICKET_ISSUED', async (ctx, o) => {
  if (!o.bookingId) return undefined;
  const row = await getBookingById(o.bookingId);
  // The flight e-ticket layout only. Bus tickets get their own PDF with the bus booking flow (2.3).
  if (row.productType !== 'FLIGHT') return undefined;
  const b = await toSummary(ctx, row);
  return [{ filename: `YatraHyve-${b.reference}.pdf`, content: await renderETicket(b), contentType: 'application/pdf' }];
});
