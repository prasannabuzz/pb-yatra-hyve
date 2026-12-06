import { BOARD_LABELS, type BookingSummary } from '@yatrahyve/shared';
import { renderVoucherPdf } from './voucher-pdf';

const longDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const country = (c: string) => {
  try {
    return regionNames?.of(c) ?? c;
  } catch {
    return c;
  }
};

/**
 * The hotel voucher (6.4), on the shared voucher layout: the hotel, the stay, the rooms with their lead guests, the
 * supplier's and the hotel's references, and the cancellation terms. Agency bookings show the agency's customer price.
 */
export function renderHotelVoucher(b: BookingSummary): Promise<Buffer> {
  const h = b.hotel;
  if (!h) throw new Error('Not a hotel booking');
  const guests = h.rooms.map((r) => r.adults + r.childAges.length);
  return renderVoucherPdf({
    storefront: b.storefront ?? null,
    productType: 'HOTEL',
    reference: b.reference,
    supplierReference: h.hotelConfirmation ?? h.supplierReference,
    supplierName: h.testInventory ? 'Test hotels (mock)' : h.supplier,
    title: h.hotelName,
    subtitle: `${h.stars ? `${h.stars}-star · ` : ''}${h.address}, ${h.city}, ${country(h.country)}${h.phone ? ` · ${h.phone}` : ''}`,
    details: [
      { label: 'Check-in', value: `${longDate(h.checkIn)}, from ${h.checkInFrom}` },
      { label: 'Check-out', value: `${longDate(h.checkOut)}, until ${h.checkOutUntil}` },
      { label: 'Stay', value: `${h.nights} night${h.nights === 1 ? '' : 's'}` },
      { label: 'Room', value: `${h.rooms.length} × ${h.roomName}${h.beds ? ` (${h.beds})` : ''}` },
      { label: 'Meals', value: BOARD_LABELS[h.board] ?? h.boardLabel },
      { label: 'Guests', value: `${guests.reduce((a, n) => a + n, 0)} (${h.rooms.map((r, i) => `room ${i + 1}: ${r.adults} adult${r.adults === 1 ? '' : 's'}${r.childAges.length ? `, ${r.childAges.length} child${r.childAges.length === 1 ? '' : 'ren'} aged ${r.childAges.join(', ')}` : ''}`).join('; ')})` },
      ...(h.supplierReference ? [{ label: 'Supplier booking', value: h.supplierReference }] : []),
      ...(h.payAtHotel ? [{ label: 'Pay at the hotel', value: `${h.payAtHotel.currency} ${h.payAtHotel.amount} in local taxes, collected at check-in` }] : []),
      ...(h.specialRequests ? [{ label: 'Requests', value: `${h.specialRequests} (subject to availability)` }] : []),
    ],
    travellers: h.rooms.map((r, i) => ({ name: r.leadGuest, note: `Lead guest, room ${i + 1}` })),
    amountPaid: b.totalAmount,
    terms: [...h.cancellation.summary, 'Show this voucher and a photo ID (a passport for foreign guests) at check-in.', 'Extras (minibar, laundry, room service) are paid to the hotel.'],
    contact: b.contact,
    bookedThrough: b.bookedThrough ?? null,
    testInventory: h.testInventory,
  });
}
