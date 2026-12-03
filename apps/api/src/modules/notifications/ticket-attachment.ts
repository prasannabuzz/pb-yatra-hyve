import { getBookingById, toSummary } from '../bookings/booking-view';
import { renderETicket } from '../tickets/eticket-pdf';
import { registerAttachments } from './notification.service';

/** The e-ticket PDF goes with every TICKET_ISSUED email, rendered fresh at delivery time. */
registerAttachments('TICKET_ISSUED', async (ctx, o) => {
  if (!o.bookingId) return undefined;
  const b = await toSummary(ctx, await getBookingById(o.bookingId));
  return [{ filename: `YatraHyve-${b.reference}.pdf`, content: await renderETicket(b), contentType: 'application/pdf' }];
});
