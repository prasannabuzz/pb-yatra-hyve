import type { BookingStatus, CancellationQuote } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { cancelBusBooking, quoteBusCancellation } from '../buses/bus.service';
import { cancelEsimBooking } from '../esim/esim.service';
import { isIntlBooking, quoteIntlCancellation } from '../intl-flights/intl-flights.service';
import { cancelHotelBooking, quoteHotelCancellation } from '../hotels/hotels.service';
import { cancelTourBooking, quoteTourCancellation } from '../tours/tours.service';
import { cancelInsuranceBooking, quoteInsuranceCancellation } from '../insurance/insurance.service';
import { cancelRentalBooking, quoteRentalCancellation } from '../rentals/rentals.service';
import { cancelBooking } from './booking.service';
import type { BookingRow } from './booking-view';
import type { Actor } from '../../core/state-machine';
import { productNotSupported } from '../../core/errors';

const UNPAID: BookingStatus[] = ['PASSENGER_DETAILS_SUBMITTED', 'RESERVED', 'PAYMENT_FAILED'];
const empty = { chargePercent: null, operatorCharge: 0, serviceFee: 0, refundAmount: 0 };

/** What cancelling this booking now would do, for any product (shown before the customer confirms). */
export async function quoteCancellation(ctx: AppContext, b: BookingRow): Promise<CancellationQuote> {
  const status = b.status as BookingStatus;
  if (UNPAID.includes(status)) return { mode: 'FREE', reason: null, ...empty };
  if (b.productType === 'ESIM') return { mode: 'NONE', reason: 'An eSIM can’t be cancelled once it has been paid for: it can be installed only once and can’t be taken back. If it doesn’t work, contact support.', ...empty };
  if (status !== 'TICKETED') return { mode: 'NONE', reason: 'This booking can’t be cancelled online in its current state. Please contact support.', ...empty };
  if (b.productType === 'BUS') {
    const q = await quoteBusCancellation(ctx, b);
    if (q.cancellable) return { mode: 'INSTANT', reason: null, chargePercent: q.chargePercent, operatorCharge: q.operatorCharge, serviceFee: q.serviceFee, refundAmount: q.refundAmount };
    if (q.reason === 'This operator cancels through our support team.') return { mode: 'REQUEST', reason: q.reason, ...empty };
    return { mode: 'NONE', reason: q.reason, ...empty };
  }
  // Hotels (6.4): the supplier quotes its charge under the rate's policy.
  if (b.productType === 'HOTEL') return quoteHotelCancellation(ctx, b);
  // Tours (6.5): the package's terms (free until N days before, then a share of the tour price).
  if (b.productType === 'TOUR') return quoteTourCancellation(b);
  // Insurance (6.6): the insurer's free-look period.
  if (b.productType === 'INSURANCE') return quoteInsuranceCancellation(ctx, b);
  // Rentals (6.7): the rental company's terms, free until some hours before pickup.
  if (b.productType === 'RENTAL') return quoteRentalCancellation(ctx, b);
  // International flights (6.3): the supplier quotes the void or refund.
  if (isIntlBooking(ctx, b)) return quoteIntlCancellation(ctx, b);
  // Domestic flights: no airline cancellation API; Operations handles the request under the fare rules.
  return { mode: 'REQUEST', reason: null, ...empty };
}

/** Customer cancellation, dispatched to the product. */
export async function cancelAnyBooking(ctx: AppContext, b: BookingRow, reason: string | null, actor: Actor) {
  if (b.productType === 'BUS') return cancelBusBooking(ctx, b.reference, reason, actor);
  if (b.productType === 'FLIGHT') return cancelBooking(ctx, b.reference, reason, actor);
  if (b.productType === 'ESIM') return cancelEsimBooking(b.reference, reason, actor);
  if (b.productType === 'HOTEL') return cancelHotelBooking(ctx, b.reference, reason, actor);
  if (b.productType === 'TOUR') return cancelTourBooking(ctx, b.reference, reason, actor);
  if (b.productType === 'INSURANCE') return cancelInsuranceBooking(ctx, b.reference, reason, actor);
  if (b.productType === 'RENTAL') return cancelRentalBooking(ctx, b.reference, reason, actor);
  throw productNotSupported(b.productType, 'Cancelling online');
}
