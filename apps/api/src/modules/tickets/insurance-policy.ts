import type { BookingSummary } from '@yatrahyve/shared';
import { renderVoucherPdf } from './voucher-pdf';

const longDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const money = (amount: number, currency: string) => `${currency} ${amount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/**
 * The policy schedule (6.6), on the shared voucher layout: the insurer and policy number, the period and where it
 * covers, the travellers, each cover with its limit, the excess, the options chosen and the free-look terms. A policy
 * from the test insurer carries the test banner (it is not a real policy). The insurer's own certificate, when it
 * publishes one, is linked from the booking.
 */
export function renderPolicySchedule(b: BookingSummary): Promise<Buffer> {
  const p = b.insurance;
  if (!p) throw new Error('Not an insurance booking');
  return renderVoucherPdf({
    storefront: b.storefront ?? null,
    productType: 'INSURANCE',
    reference: b.reference,
    supplierReference: p.policyNumber,
    supplierName: p.insurerName,
    title: `${p.planName} travel insurance`,
    subtitle: `${p.zoneLabel} · ${p.countries.map((c) => c.name).join(', ')} · insured by ${p.insurerName}`,
    details: [
      { label: 'Period of cover', value: `${longDate(p.startDate)} to ${longDate(p.endDate)} (${p.days} day${p.days === 1 ? '' : 's'})` },
      ...p.covers.filter((c) => c.limit !== null).map((c) => ({ label: c.label, value: `up to ${money(c.limit!, c.currency)}` })),
      { label: 'Excess', value: p.excess ? `${money(p.excess.amount, p.excess.currency)} per claim` : 'None' },
      ...(p.options.length ? [{ label: 'Options', value: p.options.map((o) => o.label).join('; ') }] : []),
      ...(p.linkedBooking ? [{ label: 'Trip', value: `${p.linkedBooking.label} (booking ${p.linkedBooking.reference})` }] : []),
    ],
    travellers: p.travellers.map((t) => ({ name: t.name, note: `Born ${longDate(t.dateOfBirth)}${t.passportLast4 ? `, passport ending ${t.passportLast4}` : ''}` })),
    amountPaid: b.totalAmount,
    terms: [
      ...p.cancellation,
      'Pre-existing medical conditions are not covered. The insurer’s policy wording decides every claim.',
      'In a medical emergency, call the insurer’s assistance line before paying where you can, and keep every receipt.',
    ],
    contact: b.contact,
    bookedThrough: b.bookedThrough ?? null,
    testInventory: p.testInventory,
  });
}
