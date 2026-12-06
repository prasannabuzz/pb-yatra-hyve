import type { SupplierAdapter } from '../suppliers/types';

/**
 * Tour supplier contract (6.5). Places on a departure are held while the customer pays, confirmed after payment and
 * released or cancelled otherwise, all keyed by our booking reference so a repeated call never takes places twice.
 *
 * Today the only supplier is YatraHyve's own inventory (`yatrahyve-tours`): packages and departures managed in
 * Operations, places counted in `tour_allocations`, confirmed at once while the departure has room. A partner operator
 * that must confirm each booking itself would answer `confirm` with PENDING (on request) and be looked up with `find`.
 */

export interface TourCapabilities {
  /** Confirmed at once while places remain (otherwise the operator confirms each booking: on request). */
  instantConfirmation: boolean;
  cancellation: boolean;
}

export type TourHoldResult =
  | { status: 'HELD'; reference: string; heldUntil: Date; placesLeft: number }
  | { status: 'SOLD_OUT'; placesLeft: number; message: string }
  | { status: 'CLOSED'; message: string };

export type TourConfirmResult =
  | { status: 'CONFIRMED'; confirmation: string; confirmedAt: Date }
  | { status: 'PENDING'; message: string }
  | { status: 'FAILED'; message: string };

export interface TourAllocationView {
  reference: string;
  departureId: string;
  places: number;
  status: 'HELD' | 'CONFIRMED' | 'RELEASED' | 'CANCELLED';
  heldUntil: Date | null;
  confirmation: string | null;
}

export interface ITourSupplier extends SupplierAdapter {
  readonly capabilities: TourCapabilities;
  /** Places left on each departure (held places count until their hold ends). */
  /** Places left per departure for this agency (null: a customer); places kept for other distributors don't count (7.4). */
  placesLeft(departureIds: string[], agencyId?: string | null): Promise<Map<string, number>>;
  hold(input: { departureId: string; reference: string; places: number; holdMinutes: number; agencyId?: string | null }): Promise<TourHoldResult>;
  /** Confirm held places. A hold that has lapsed is confirmed if the departure still has room. */
  confirm(reference: string): Promise<TourConfirmResult>;
  /** Give held places back (an unpaid booking cancelled). */
  release(reference: string): Promise<void>;
  find(reference: string): Promise<TourAllocationView | null>;
  /** Cancel confirmed places: they go back on sale. */
  cancel(reference: string): Promise<{ status: 'CANCELLED' } | { status: 'FAILED'; message: string }>;
}
