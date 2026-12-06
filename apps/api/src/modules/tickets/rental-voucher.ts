import type { BookingSummary } from '@yatrahyve/shared';
import { renderVoucherPdf } from './voucher-pdf';

const longDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * The rental voucher (6.7), on the shared voucher layout: the vehicle and rental company, the trip, the pickup
 * address, the driver once named, what is included and what is paid on the spot, the confirmation and the
 * cancellation terms. Test and sample inventory carry the test banner.
 */
export function renderRentalVoucher(b: BookingSummary): Promise<Buffer> {
  const r = b.rental;
  if (!r) throw new Error('Not a rental booking');
  const t = r.trip;
  const driver = r.driver ? [r.driver.name, r.driver.phone, r.driver.vehicleNumber ? `vehicle ${r.driver.vehicleNumber}` : null].filter(Boolean).join(', ') : 'Shared before pickup';
  return renderVoucherPdf({
    storefront: b.storefront ?? null,
    productType: 'RENTAL',
    reference: b.reference,
    supplierReference: b.pnr,
    supplierName: r.testInventory ? r.partnerName : r.sample ? 'sample rental partner' : r.partnerName,
    title: `${r.categoryLabel} with driver: ${t.pickup.name} → ${t.dropoff.name}`,
    subtitle: `${t.kindLabel} · ${r.vehicle} · ${r.seats} seats · ${r.partnerName}${r.partnerPhone ? ` (${r.partnerPhone})` : ''}`,
    details: [
      { label: 'Pickup', value: `${longDate(t.pickupDate)}, ${t.pickupTime}` },
      ...(t.kind === 'HIRE' ? [{ label: 'Last day', value: `${longDate(t.endDate)} (${t.days} day${t.days === 1 ? '' : 's'})` }] : []),
      { label: 'Pickup address', value: r.pickupAddress },
      ...(r.flightNumber ? [{ label: 'Arriving flight', value: r.flightNumber }] : []),
      ...(r.dropoffAddress ? [{ label: 'Drop-off address', value: r.dropoffAddress }] : []),
      { label: 'Passengers', value: `${t.passengers}, ${t.bags} bag${t.bags === 1 ? '' : 's'}` },
      { label: 'Driver', value: driver },
      ...(r.inclusions.length ? [{ label: 'Included', value: r.inclusions.join('; ') }] : []),
      ...(r.exclusions.length ? [{ label: 'Not included', value: r.exclusions.join('; ') }] : []),
      ...(r.notes ? [{ label: 'Notes for the driver', value: r.notes }] : []),
    ],
    travellers: [{ name: r.leadTraveller, note: 'Lead passenger' }],
    amountPaid: b.totalAmount,
    terms: [
      ...r.cancellation.summary,
      `The driver drives up to ${r.driverTerms.hoursPerDay} hours a day${t.kind === 'HIRE' && r.kmPerDay ? ` and ${r.kmPerDay} km a day are included` : ''}.`,
      'Show this voucher to the driver at pickup. Changes to the time or address go through our support team.',
    ],
    contact: b.contact,
    bookedThrough: b.bookedThrough ?? null,
    testInventory: r.testInventory || r.sample,
  });
}
