import type { BookingSummary } from '@yatrahyve/shared';
import { renderVoucherPdf } from './voucher-pdf';

const longDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * The tour voucher (6.5), on the shared voucher layout: the package, the departure and meeting point, the travellers,
 * what is included, the confirmation and the cancellation terms. Sample packages carry the test banner.
 */
export function renderTourVoucher(b: BookingSummary): Promise<Buffer> {
  const t = b.tour;
  if (!t) throw new Error('Not a tour booking');
  const party = `${t.adults} adult${t.adults === 1 ? '' : 's'}${t.children ? `, ${t.children} child${t.children === 1 ? '' : 'ren'}` : ''}`;
  return renderVoucherPdf({
    storefront: b.storefront ?? null,
    productType: 'TOUR',
    reference: b.reference,
    supplierReference: b.pnr,
    supplierName: t.sample ? 'sample tour package' : t.operatorName,
    title: t.title,
    subtitle: `${t.categoryLabel} · ${t.destination} · ${t.durationLabel} · run by ${t.operatorName}${t.operatorPhone ? ` (${t.operatorPhone})` : ''}`,
    details: [
      { label: 'Departure', value: `${longDate(t.departureDate)}, ${t.startTime}` },
      ...(t.endDate !== t.departureDate ? [{ label: 'Ends', value: longDate(t.endDate) }] : []),
      { label: 'Meeting point', value: t.meetingPoint },
      { label: 'Travellers', value: party },
      ...(t.guide ? [{ label: 'Private guide', value: 'Included for your party' }] : []),
      ...(t.inclusions.length ? [{ label: 'Included', value: t.inclusions.join('; ') }] : []),
    ],
    travellers: t.travellers.map((x) => ({ name: x.name, note: x.type === 'CHILD' ? `Child${x.age !== null ? `, aged ${x.age}` : ''}` : 'Adult' })),
    amountPaid: b.totalAmount,
    terms: [...t.cancellation.summary, 'Be at the meeting point 15 minutes before the start time, with this voucher and a photo ID.', 'Changes to names or dates go through our support team.'],
    contact: b.contact,
    bookedThrough: b.bookedThrough ?? null,
    testInventory: t.sample,
  });
}
