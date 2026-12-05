import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { passportProblem, type TravelDocumentView } from '@yatrahyve/shared';
import { db, schema, type Db, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { personalDataBox } from '../../core/personal-data';

/**
 * Travel documents on booking passengers (6.1): passports for international flights, insurance and other products
 * whose supplier needs them. The number is encrypted and bound to the passenger row; only its last four characters
 * are kept in clear and shown. Suppliers get the full number at fulfilment through `passengerDocumentNumber`.
 */

const P = schema.bookingPassengers;
const context = (passengerId: string) => `booking-passenger-document:${passengerId}`;
const normalise = (n: string) => n.replace(/[\s-]/g, '').toUpperCase();

export const travelDocumentSchema = z
  .object({
    type: z.literal('PASSPORT'),
    number: z
      .string()
      .trim()
      .transform(normalise)
      .pipe(z.string().regex(/^[A-Z0-9]{5,20}$/, 'Enter the passport number as printed (letters and digits)')),
    country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use the 2-letter code of the issuing country'),
    expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the form YYYY-MM-DD'),
  })
  .strict();
export type TravelDocumentInput = z.infer<typeof travelDocumentSchema>;

/**
 * Check a passport against the trip: valid after the last travel date, plus `months` where the destination asks.
 * Throws a validation error naming the traveller.
 */
export function assertPassportValid(doc: TravelDocumentInput, lastTravelDate: string, who: string, months = 6) {
  const problem = passportProblem(doc.expiry, lastTravelDate, months);
  if (problem) throw new AppError('VALIDATION_ERROR', `${who}: ${problem}`);
}

/**
 * A passenger id and the columns for its document, to insert with the passenger row. The id must be the row's id
 * (the ciphertext is bound to it), so pass `id` into the insert.
 */
export function passengerDocumentColumns(doc: TravelDocumentInput | null | undefined, id: string = randomUUID()) {
  if (!doc) return { id };
  return {
    id,
    documentType: doc.type,
    documentNumberEncrypted: personalDataBox().seal(doc.number, context(id)).encrypted,
    documentNumberLast4: doc.number.slice(-4),
    documentCountry: doc.country,
    documentExpiry: doc.expiry,
  };
}

/** What a booking view shows: never the number itself. */
export function documentView(p: Pick<typeof P.$inferSelect, 'documentType' | 'documentNumberLast4' | 'documentCountry' | 'documentExpiry'>): TravelDocumentView | null {
  if (p.documentType !== 'PASSPORT' || !p.documentNumberLast4 || !p.documentCountry || !p.documentExpiry) return null;
  return { type: 'PASSPORT', last4: p.documentNumberLast4, country: p.documentCountry, expiry: p.documentExpiry };
}

/** The full number, for a supplier adapter at fulfilment. Not exposed by any route. */
export async function passengerDocumentNumber(passengerId: string, d: Db | Tx = db()): Promise<string | null> {
  const [p] = await d.select({ sealed: P.documentNumberEncrypted }).from(P).where(eq(P.id, passengerId));
  return p?.sealed ? personalDataBox().open(p.sealed, context(passengerId)) : null;
}

/** Key rotation (run at boot), like agency travellers': re-seal numbers not under the current key. */
export async function rotatePassengerDocuments(): Promise<number> {
  const b = personalDataBox();
  const current = b.currentKeyId;
  if (!current) return 0;
  const rows = await db()
    .select({ id: P.id, sealed: P.documentNumberEncrypted })
    .from(P)
    .where(sql`${P.documentNumberEncrypted} is not null and split_part(${P.documentNumberEncrypted}, '.', 2) <> ${current}`);
  let done = 0;
  for (const r of rows) {
    try {
      const plain = b.open(r.sealed!, context(r.id));
      await db().update(P).set({ documentNumberEncrypted: b.seal(plain, context(r.id)).encrypted }).where(eq(P.id, r.id));
      done++;
    } catch (e) {
      logger.error({ err: e, passengerId: r.id }, 'Could not re-encrypt a passenger passport number (is AGENCY_DATA_KEY_PREVIOUS set?)');
    }
  }
  if (done) logger.info({ count: done }, 'Re-encrypted passenger passport numbers with the current key');
  return done;
}
