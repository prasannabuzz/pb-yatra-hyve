import { getBookingById, toCustomerSummary } from '../bookings/booking-view';
import { renderETicket } from '../tickets/eticket-pdf';
import { renderBusETicket } from '../tickets/bus-eticket-pdf';
import { registerAttachments } from './notification.service';

/** The e-ticket PDF goes with every TICKET_ISSUED email, rendered fresh at delivery time. */
registerAttachments('TICKET_ISSUED', async (ctx, o) => {
  if (!o.bookingId) return undefined;
  const row = await getBookingById(o.bookingId);
  // Flights and buses attach their e-ticket; other products attach their voucher once built.
  if (row.productType !== 'FLIGHT' && row.productType !== 'BUS') return undefined;
  const b = await toCustomerSummary(ctx, row);
  const content = await (row.productType === 'BUS' ? renderBusETicket(b) : renderETicket(b));
  return [{ filename: `YatraHyve-${b.reference}.pdf`, content, contentType: 'application/pdf' }];
});
