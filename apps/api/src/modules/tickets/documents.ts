import type { BookingSummary } from '@yatrahyve/shared';
import { AppError, productNotSupported } from '../../core/errors';
import type { BookingRow } from '../bookings/booking-view';
import { renderBusETicket } from './bus-eticket-pdf';
import { renderEsimPdf } from './esim-pdf';
import { renderETicket } from './eticket-pdf';
import { renderIntlETicket } from './intl-eticket-pdf';
import { renderHotelVoucher } from './hotel-voucher';
import { renderTourVoucher } from './tour-voucher';
import { renderPolicySchedule } from './insurance-policy';
import { renderRentalVoucher } from './rental-voucher';

/** The booking's travel document (e-ticket, eSIM details), once it exists. Explicit per product (6.1). */
export async function renderTravelDocument(b: BookingRow, summary: BookingSummary): Promise<{ pdf: Buffer; filename: string }> {
  if (b.status !== 'TICKETED' && b.status !== 'CANCELLATION_REQUESTED') {
    throw new AppError(
      'CONFLICT',
      b.productType === 'ESIM'
        ? 'The eSIM details are available once your eSIM has been delivered.'
        : b.productType === 'HOTEL'
          ? 'The hotel voucher is available once the hotel has confirmed your stay.'
          : b.productType === 'TOUR'
            ? 'The tour voucher is available once your places are confirmed.'
          : b.productType === 'INSURANCE'
            ? 'The policy schedule is available once the insurer has issued your policy.'
          : b.productType === 'RENTAL'
            ? 'The rental voucher is available once the rental company has confirmed your vehicle.'
          : b.productType === 'BUS'
          ? 'The e-ticket is available once the operator has confirmed the seats.'
          : 'The e-ticket is available once the airline has issued the ticket.',
    );
  }
  if (b.productType === 'ESIM') return { pdf: await renderEsimPdf(summary), filename: `YatraHyve-eSIM-${b.reference}.pdf` };
  if (b.productType === 'HOTEL') return { pdf: await renderHotelVoucher(summary), filename: `YatraHyve-Hotel-${b.reference}.pdf` };
  if (b.productType === 'TOUR') return { pdf: await renderTourVoucher(summary), filename: `YatraHyve-Tour-${b.reference}.pdf` };
  if (b.productType === 'INSURANCE') return { pdf: await renderPolicySchedule(summary), filename: `YatraHyve-Insurance-${b.reference}.pdf` };
  if (b.productType === 'RENTAL') return { pdf: await renderRentalVoucher(summary), filename: `YatraHyve-Rental-${b.reference}.pdf` };
  if (b.productType === 'BUS') return { pdf: await renderBusETicket(summary), filename: `YatraHyve-${b.reference}.pdf` };
  if (b.productType === 'FLIGHT' && summary.intlFlight) return { pdf: await renderIntlETicket(summary), filename: `YatraHyve-${b.reference}.pdf` };
  if (b.productType === 'FLIGHT') return { pdf: await renderETicket(summary), filename: `YatraHyve-${b.reference}.pdf` };
  throw productNotSupported(b.productType, 'A travel document');
}
