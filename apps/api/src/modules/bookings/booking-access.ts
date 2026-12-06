import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from '../../core/errors';
import { parse } from '../../core/http';
import { currentStorefront } from '../../core/locale';
import { readBookingAccess } from '../auth/auth';
import { getBookingByRef, type BookingRow } from './booking-view';

export const BOOKING_REF = z.string().trim().toUpperCase().regex(/^(EY|YH)[A-Z0-9]{6}$/, 'Invalid booking reference');

/** Customer may access a booking if they own it or hold a guest access grant. */
export async function authorizedBooking(req: Request, reference: string): Promise<BookingRow> {
  const ref = parse(BOOKING_REF, reference);
  const b = await getBookingByRef(ref);
  const owns = req.customer && b.userId === req.customer.sub;
  const guest = readBookingAccess(req).includes(b.reference);
  if (!owns && !guest) throw new AppError('NOT_FOUND', 'Booking not found');
  if (!onThisSite(b)) throw new AppError('NOT_FOUND', 'Booking not found');
  return b;
}

/** 7.6: a storefront's bookings are seen on that storefront only, and YatraHyve's own on its own site only. */
export const onThisSite = (b: Pick<BookingRow, 'storefrontId'>) => (b.storefrontId ?? null) === (currentStorefront()?.id ?? null);
