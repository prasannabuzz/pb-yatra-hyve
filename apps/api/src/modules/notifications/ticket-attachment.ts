import { getBookingById, toCustomerSummary } from '../bookings/booking-view';
import { renderETicket } from '../tickets/eticket-pdf';
import { renderBusETicket } from '../tickets/bus-eticket-pdf';
import { renderEsimPdf } from '../tickets/esim-pdf';
import { renderIntlETicket } from '../tickets/intl-eticket-pdf';
import { renderHotelVoucher } from '../tickets/hotel-voucher';
import { renderTourVoucher } from '../tickets/tour-voucher';
import { renderPolicySchedule } from '../tickets/insurance-policy';
import { renderRentalVoucher } from '../tickets/rental-voucher';
import { registerAttachments } from './notification.service';

/** The e-ticket PDF goes with every TICKET_ISSUED email, rendered fresh at delivery time. */
registerAttachments('TICKET_ISSUED', async (ctx, o) => {
  if (!o.bookingId) return undefined;
  const row = await getBookingById(o.bookingId);
  // Flights and buses attach their e-ticket; other products attach their own document.
  if (row.productType !== 'FLIGHT' && row.productType !== 'BUS') return undefined;
  const b = await toCustomerSummary(ctx, row);
  const content = await (row.productType === 'BUS' ? renderBusETicket(b) : b.intlFlight ? renderIntlETicket(b) : renderETicket(b));
  return [{ filename: `YatraHyve-${b.reference}.pdf`, content, contentType: 'application/pdf' }];
});

/** eSIM (6.2): the eSIM details PDF, with the QR code, goes with the "eSIM delivered" email. */
registerAttachments('ESIM_DELIVERED', async (ctx, o) => {
  if (!o.bookingId) return undefined;
  const row = await getBookingById(o.bookingId);
  if (row.productType !== 'ESIM') return undefined;
  const b = await toCustomerSummary(ctx, row);
  return [{ filename: `YatraHyve-eSIM-${b.reference}.pdf`, content: await renderEsimPdf(b), contentType: 'application/pdf' }];
});

/** Hotels (6.4): the hotel voucher goes with the "hotel confirmed" email. */
registerAttachments('HOTEL_CONFIRMED', async (ctx, o) => {
  if (!o.bookingId) return undefined;
  const row = await getBookingById(o.bookingId);
  if (row.productType !== 'HOTEL') return undefined;
  const b = await toCustomerSummary(ctx, row);
  return [{ filename: `YatraHyve-Hotel-${b.reference}.pdf`, content: await renderHotelVoucher(b), contentType: 'application/pdf' }];
});

/** Tours (6.5): the tour voucher goes with the "tour confirmed" email. */
registerAttachments('TOUR_CONFIRMED', async (ctx, o) => {
  if (!o.bookingId) return undefined;
  const row = await getBookingById(o.bookingId);
  if (row.productType !== 'TOUR') return undefined;
  const b = await toCustomerSummary(ctx, row);
  return [{ filename: `YatraHyve-Tour-${b.reference}.pdf`, content: await renderTourVoucher(b), contentType: 'application/pdf' }];
});

/** Insurance (6.6): the policy schedule goes with the "policy issued" email. */
registerAttachments('POLICY_ISSUED', async (ctx, o) => {
  if (!o.bookingId) return undefined;
  const row = await getBookingById(o.bookingId);
  if (row.productType !== 'INSURANCE') return undefined;
  const b = await toCustomerSummary(ctx, row);
  return [{ filename: `YatraHyve-Insurance-${b.reference}.pdf`, content: await renderPolicySchedule(b), contentType: 'application/pdf' }];
});

/** Rentals (6.7): the rental voucher goes with the "rental confirmed" email, and again when the driver is named. */
for (const event of ['RENTAL_CONFIRMED', 'RENTAL_DRIVER_ASSIGNED'] as const) {
  registerAttachments(event, async (ctx, o) => {
    if (!o.bookingId) return undefined;
    const row = await getBookingById(o.bookingId);
    if (row.productType !== 'RENTAL') return undefined;
    const b = await toCustomerSummary(ctx, row);
    return [{ filename: `YatraHyve-Rental-${b.reference}.pdf`, content: await renderRentalVoucher(b), contentType: 'application/pdf' }];
  });
}
