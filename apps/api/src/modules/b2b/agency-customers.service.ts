/**
 * Agency customers (5.3): the agency's own customers and the travellers they book for.
 *
 * - They belong to one agency. Every read and write is scoped by `agencyId`, and another agency's customer is a 404.
 * - They are not YatraHyve accounts: they can't sign in, are never matched to consumer accounts by email, and are
 *   never part of YatraHyve marketing (campaigns only reach consenting `users`).
 * - ID and passport numbers are encrypted (AES-256-GCM, AGENCY_DATA_KEY) and bound to the traveller's row; only
 *   the last four characters are kept in clear. Showing a full number is a separate, audited call.
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import {
  MAX_AGENCY_CUSTOMER_TRAVELLERS,
  type AgencyCustomerDetail,
  type AgencyCustomerInput,
  type AgencyCustomerListItem,
  type AgencyCustomerTraveller,
  type AgencyTravellerDocumentType,
  type AgencyTravellerInput,
} from '@yatrahyve/shared';
import { env } from '../../config/env';
import { SecretBox } from '../../core/secret-box';
import { AppError } from '../../core/errors';
import { db, schema, type Tx } from '../../db/client';
import { logger } from '../../core/logger';

const C = schema.agencyCustomers;
const T = schema.agencyCustomerTravellers;
type CustomerRow = typeof C.$inferSelect;
type TravellerRow = typeof T.$inferSelect;

// ---------------------------------------------------------------- encryption

/** Development and tests only: production refuses to start without AGENCY_DATA_KEY (config/env.ts). */
const DEV_KEY = createHash('sha256').update('yatrahyve-dev-only-agency-data-key').digest('hex');
let box: { key: string | undefined; box: SecretBox } | null = null;
function dataBox(): SecretBox {
  const e = env();
  const key = e.AGENCY_DATA_KEY ?? (e.NODE_ENV === 'production' ? undefined : DEV_KEY);
  if (!box || box.key !== key) box = { key, box: new SecretBox(key, e.AGENCY_DATA_KEY_PREVIOUS) };
  return box.box;
}
const docContext = (agencyId: string, travellerId: string) => `agency-traveller-document:${agencyId}:${travellerId}`;

/** Spaces and dashes don't matter in an ID number; letters are kept upper case. */
const normaliseNumber = (n: string) => n.replace(/[\s-]/g, '').toUpperCase();

// ---------------------------------------------------------------- views

const iso = (d: Date | string | null) => (d == null ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString());

function toTraveller(t: TravellerRow): AgencyCustomerTraveller {
  return {
    id: t.id,
    title: t.title,
    firstName: t.firstName,
    lastName: t.lastName,
    gender: t.gender as AgencyCustomerTraveller['gender'],
    dateOfBirth: t.dateOfBirth,
    nationality: t.nationality,
    document: t.documentType
      ? { type: t.documentType as AgencyTravellerDocumentType, last4: t.documentNumberLast4, country: t.documentCountry, expiry: t.documentExpiry }
      : null,
    lastUsedAt: iso(t.lastUsedAt),
  };
}

async function countsFor(ids: string[]) {
  if (!ids.length) return { travellers: new Map<string, number>(), bookings: new Map<string, number>() };
  const [trav, book] = await Promise.all([
    db().select({ id: T.customerId, n: count() }).from(T).where(inArray(T.customerId, ids)).groupBy(T.customerId),
    db()
      .select({ id: schema.bookings.agencyCustomerId, n: count() })
      .from(schema.bookings)
      .where(inArray(schema.bookings.agencyCustomerId, ids))
      .groupBy(schema.bookings.agencyCustomerId),
  ]);
  return { travellers: new Map(trav.map((r) => [r.id, r.n])), bookings: new Map(book.map((r) => [r.id!, r.n])) };
}

function toListItem(c: CustomerRow, counts: Awaited<ReturnType<typeof countsFor>>): AgencyCustomerListItem {
  return {
    id: c.id,
    fullName: c.fullName,
    email: c.email,
    phone: c.phone,
    travellers: counts.travellers.get(c.id) ?? 0,
    bookings: counts.bookings.get(c.id) ?? 0,
    lastBookedAt: iso(c.lastBookedAt),
    createdAt: c.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------- customers

export const CUSTOMER_SORTS = ['recent', 'name', 'created'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

/** Name, email or phone (partial; phone ignoring spaces and dashes), or a traveller's name. */
function searchWhere(agencyId: string, q?: string): SQL {
  const base = eq(C.agencyId, agencyId);
  const term = q?.trim();
  if (!term) return base;
  const like = `%${term.replace(/[%_\\]/g, '')}%`;
  const digits = term.replace(/\D/g, '');
  return and(
    base,
    or(
      ilike(C.fullName, like),
      ilike(C.email, like),
      ilike(C.phone, like),
      ...(digits.length >= 5 ? [sql`regexp_replace(coalesce(${C.phone}, ''), '\\D', '', 'g') like ${`%${digits}%`}`] : []),
      sql`exists (select 1 from agency_customer_travellers tq where tq.customer_id = agency_customers.id
                    and (tq.first_name || ' ' || tq.last_name) ilike ${like})`,
    ),
  )!;
}

const ORDER: Record<CustomerSort, SQL[]> = {
  recent: [sql`${C.lastBookedAt} desc nulls last`, desc(C.createdAt)],
  name: [asc(sql`lower(${C.fullName})`), asc(C.id)],
  created: [desc(C.createdAt), desc(C.id)],
};

export async function listAgencyCustomers(f: { agencyId: string; q?: string; sort?: CustomerSort; page: number; pageSize: number }) {
  const where = searchWhere(f.agencyId, f.q);
  const [{ total }] = await db().select({ total: count() }).from(C).where(where);
  const rows = await db()
    .select()
    .from(C)
    .where(where)
    .orderBy(...ORDER[f.sort ?? 'recent'])
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);
  const counts = await countsFor(rows.map((r) => r.id));
  return { items: rows.map((r) => toListItem(r, counts)), total, page: f.page, pageSize: f.pageSize };
}

async function customerRow(agencyId: string, id: string, d: Tx | ReturnType<typeof db> = db()): Promise<CustomerRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError('NOT_FOUND', 'Customer not found');
  const [row] = await d.select().from(C).where(and(eq(C.id, id), eq(C.agencyId, agencyId)));
  if (!row) throw new AppError('NOT_FOUND', 'Customer not found');
  return row;
}

export async function getAgencyCustomer(agencyId: string, id: string): Promise<AgencyCustomerDetail> {
  const c = await customerRow(agencyId, id);
  const [travellers, counts, creator] = await Promise.all([
    db().select().from(T).where(eq(T.customerId, c.id)).orderBy(sql`${T.lastUsedAt} desc nulls last`, asc(T.createdAt)),
    countsFor([c.id]),
    c.createdBy ? db().select({ name: schema.agencyUsers.fullName }).from(schema.agencyUsers).where(eq(schema.agencyUsers.id, c.createdBy)) : [],
  ]);
  return {
    customer: {
      ...toListItem(c, counts),
      address: c.address,
      notes: c.notes,
      createdBy: { id: c.createdBy, name: creator[0]?.name ?? null },
      updatedAt: c.updatedAt.toISOString(),
    },
    travellers: travellers.map(toTraveller),
  };
}

const clean = (v: string | null | undefined) => (v == null || v.trim() === '' ? null : v.trim());

async function assertEmailFree(agencyId: string, email: string | null, exceptId?: string) {
  if (!email) return;
  const [dup] = await db()
    .select({ id: C.id, name: C.fullName })
    .from(C)
    .where(and(eq(C.agencyId, agencyId), sql`lower(${C.email}) = ${email.toLowerCase()}`, ...(exceptId ? [sql`${C.id} <> ${exceptId}`] : [])))
    .limit(1);
  if (dup) throw new AppError('CONFLICT', `${dup.name} already has this email address.`, { customerId: dup.id });
}

export async function createAgencyCustomer(agencyId: string, agencyUserId: string, input: AgencyCustomerInput) {
  const email = clean(input.email)?.toLowerCase() ?? null;
  await assertEmailFree(agencyId, email);
  const [row] = await db()
    .insert(C)
    .values({ agencyId, fullName: input.fullName.trim(), email, phone: clean(input.phone), address: clean(input.address), notes: clean(input.notes), createdBy: agencyUserId })
    .returning();
  return row;
}

export async function updateAgencyCustomer(agencyId: string, id: string, input: AgencyCustomerInput) {
  await customerRow(agencyId, id);
  const email = clean(input.email)?.toLowerCase() ?? null;
  await assertEmailFree(agencyId, email, id);
  const [row] = await db()
    .update(C)
    .set({ fullName: input.fullName.trim(), email, phone: clean(input.phone), address: clean(input.address), notes: clean(input.notes), updatedAt: new Date() })
    .where(and(eq(C.id, id), eq(C.agencyId, agencyId)))
    .returning();
  return row;
}

/**
 * Delete a customer and their saved travellers (and with them the encrypted ID numbers). Their bookings stay,
 * since they are the agency's and YatraHyve's records, but no longer point at the customer.
 */
export async function deleteAgencyCustomer(agencyId: string, id: string) {
  const c = await customerRow(agencyId, id);
  await db().delete(C).where(and(eq(C.id, c.id), eq(C.agencyId, agencyId)));
  return c;
}

// ---------------------------------------------------------------- travellers

function documentColumns(agencyId: string, travellerId: string, input: AgencyTravellerInput, existing?: TravellerRow) {
  if (input.document === undefined) return {};
  if (input.document === null)
    return { documentType: null, documentNumberEncrypted: null, documentNumberLast4: null, documentCountry: null, documentExpiry: null };
  const d = input.document;
  const number = d.number ? normaliseNumber(d.number) : null;
  let sealed: { documentNumberEncrypted: string | null; documentNumberLast4: string | null };
  if (number) sealed = { documentNumberEncrypted: dataBox().seal(number, docContext(agencyId, travellerId)).encrypted, documentNumberLast4: number.slice(-4) };
  // A blank number keeps the stored one (the form never receives it back).
  else sealed = { documentNumberEncrypted: existing?.documentNumberEncrypted ?? null, documentNumberLast4: existing?.documentNumberLast4 ?? null };
  return { documentType: d.type, ...sealed, documentCountry: clean(d.country)?.toUpperCase() ?? null, documentExpiry: clean(d.expiry) };
}

const sameTraveller = (a: { firstName: string; lastName: string; dateOfBirth?: string | null }, b: { firstName: string; lastName: string; dateOfBirth?: string | null }) =>
  a.firstName.toLowerCase() === b.firstName.toLowerCase() && a.lastName.toLowerCase() === b.lastName.toLowerCase() && (a.dateOfBirth ?? null) === (b.dateOfBirth ?? null);

export async function addAgencyTraveller(agencyId: string, customerId: string, input: AgencyTravellerInput) {
  return db().transaction(async (tx) => {
    // Serialise per customer so two quick adds can't both slip under the limit.
    const [c] = await tx.select().from(C).where(and(eq(C.id, customerId), eq(C.agencyId, agencyId))).for('update');
    if (!c) throw new AppError('NOT_FOUND', 'Customer not found');
    const existing = await tx.select().from(T).where(eq(T.customerId, customerId));
    if (existing.some((x) => sameTraveller(x, input))) throw new AppError('CONFLICT', `${input.firstName} ${input.lastName} is already saved for this customer`);
    if (existing.length >= MAX_AGENCY_CUSTOMER_TRAVELLERS)
      throw new AppError('VALIDATION_ERROR', `A customer can have up to ${MAX_AGENCY_CUSTOMER_TRAVELLERS} travellers. Remove one first.`);
    const id = randomUUID();
    const [row] = await tx
      .insert(T)
      .values({
        id,
        customerId,
        agencyId,
        title: input.title,
        firstName: input.firstName,
        lastName: input.lastName,
        gender: input.gender,
        dateOfBirth: input.dateOfBirth ?? null,
        nationality: input.nationality,
        ...documentColumns(agencyId, id, input),
      })
      .returning();
    return toTraveller(row);
  });
}

async function travellerRow(agencyId: string, customerId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError('NOT_FOUND', 'Traveller not found');
  const [row] = await db()
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.customerId, customerId), eq(T.agencyId, agencyId)));
  if (!row) throw new AppError('NOT_FOUND', 'Traveller not found');
  return row;
}

export async function updateAgencyTraveller(agencyId: string, customerId: string, id: string, input: AgencyTravellerInput) {
  const t = await travellerRow(agencyId, customerId, id);
  const others = await db().select().from(T).where(and(eq(T.customerId, customerId), sql`${T.id} <> ${id}`));
  if (others.some((x) => sameTraveller(x, input))) throw new AppError('CONFLICT', `${input.firstName} ${input.lastName} is already saved for this customer`);
  const [row] = await db()
    .update(T)
    .set({
      title: input.title,
      firstName: input.firstName,
      lastName: input.lastName,
      gender: input.gender,
      dateOfBirth: input.dateOfBirth ?? null,
      nationality: input.nationality,
      ...documentColumns(agencyId, id, input, t),
      updatedAt: new Date(),
    })
    .where(eq(T.id, t.id))
    .returning();
  return toTraveller(row);
}

export async function deleteAgencyTraveller(agencyId: string, customerId: string, id: string) {
  const t = await travellerRow(agencyId, customerId, id);
  await db().delete(T).where(eq(T.id, t.id));
}

/**
 * Key rotation (run at boot): re-encrypt every ID number not sealed with the current AGENCY_DATA_KEY, using
 * AGENCY_DATA_KEY_PREVIOUS to open it. Numbers that open with neither key are left alone and logged.
 */
export async function rotateAgencyTravellerDocuments(): Promise<number> {
  const b = dataBox();
  const current = b.currentKeyId;
  if (!current) return 0;
  const rows = await db()
    .select({ id: T.id, agencyId: T.agencyId, sealed: T.documentNumberEncrypted })
    .from(T)
    .where(sql`${T.documentNumberEncrypted} is not null and split_part(${T.documentNumberEncrypted}, '.', 2) <> ${current}`);
  let done = 0;
  for (const r of rows) {
    try {
      const plain = b.open(r.sealed!, docContext(r.agencyId, r.id));
      await db().update(T).set({ documentNumberEncrypted: b.seal(plain, docContext(r.agencyId, r.id)).encrypted }).where(eq(T.id, r.id));
      done++;
    } catch (e) {
      logger.error({ err: e, travellerId: r.id }, 'Could not re-encrypt an agency traveller ID number (is AGENCY_DATA_KEY_PREVIOUS set?)');
    }
  }
  if (done) logger.info({ count: done }, 'Re-encrypted agency traveller ID numbers with the current key');
  return done;
}

/** The full ID number, for the agency user who asks (the route audits it). */
export async function revealTravellerDocument(agencyId: string, customerId: string, id: string) {
  const t = await travellerRow(agencyId, customerId, id);
  if (!t.documentType || !t.documentNumberEncrypted) throw new AppError('NOT_FOUND', 'No ID number is saved for this traveller');
  return { type: t.documentType as AgencyTravellerDocumentType, number: dataBox().open(t.documentNumberEncrypted, docContext(agencyId, t.id)) };
}

// ---------------------------------------------------------------- CSV

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  // Neutralise spreadsheet formulas and quote everything.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};
const nepalDate = (d: Date | null) => (d ? new Date(d.getTime() + 5.75 * 3600_000).toISOString().slice(0, 10) : '');

/** Every customer matching the search, with contacts and counts. ID numbers are never exported. */
export async function exportAgencyCustomersCsv(agencyId: string, q?: string, sort?: CustomerSort) {
  const rows = await db()
    .select()
    .from(C)
    .where(searchWhere(agencyId, q))
    .orderBy(...ORDER[sort ?? 'name'])
    .limit(20_000);
  const counts = await countsFor(rows.map((r) => r.id));
  const head = ['Name', 'Email', 'Phone', 'Address', 'Travellers', 'Bookings', 'Last booked', 'Added', 'Notes'];
  const lines = rows.map((c) =>
    [c.fullName, c.email, c.phone, c.address, counts.travellers.get(c.id) ?? 0, counts.bookings.get(c.id) ?? 0, nepalDate(c.lastBookedAt), nepalDate(c.createdAt), c.notes].map(csvCell).join(','),
  );
  return { csv: [head.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n', count: rows.length };
}

// ---------------------------------------------------------------- at booking

/**
 * The customer a booking is for. An id must be one of the agency's customers. Without one, `save` adds the
 * booking's contact as a customer, or reuses the one with the same email, so retrying a booking never adds a
 * second customer.
 */
export async function resolveBookingCustomer(
  agencyId: string,
  agencyUserId: string,
  input: { customerId?: string | null; saveCustomer?: boolean; contact: { name: string; email: string; phone: string } },
): Promise<{ id: string; created: boolean } | null> {
  if (input.customerId) return { id: (await customerRow(agencyId, input.customerId)).id, created: false };
  if (!input.saveCustomer) return null;
  const email = input.contact.email.toLowerCase();
  const [same] = await db()
    .select({ id: C.id })
    .from(C)
    .where(and(eq(C.agencyId, agencyId), sql`lower(${C.email}) = ${email}`))
    .limit(1);
  if (same) return { id: same.id, created: false };
  const row = await createAgencyCustomer(agencyId, agencyUserId, { fullName: input.contact.name, email, phone: input.contact.phone });
  return { id: row.id, created: true };
}

type BookedPassenger = { title: string; firstName: string; lastName: string; gender: 'MALE' | 'FEMALE'; nationality: string; dateOfBirth?: string | null };

/**
 * After an agency books for a saved customer: note when they last booked and, if asked, save the passengers
 * as the customer's travellers (matched by name and date of birth; a match is marked as used). Never fails the
 * booking: past the limit, the rest are skipped.
 */
export async function afterCustomerBooking(agencyId: string, customerId: string, passengers: BookedPassenger[], saveTravellers: boolean) {
  try {
    const now = new Date();
    await db().update(C).set({ lastBookedAt: now }).where(and(eq(C.id, customerId), eq(C.agencyId, agencyId)));
    const existing = await db().select().from(T).where(eq(T.customerId, customerId));
    for (const p of passengers) {
      const match = existing.find((x) => sameTraveller(x, p) || (!p.dateOfBirth && sameTraveller({ ...x, dateOfBirth: null }, p)));
      if (match) {
        await db().update(T).set({ lastUsedAt: now }).where(eq(T.id, match.id));
        continue;
      }
      if (!saveTravellers) continue;
      if (existing.length >= MAX_AGENCY_CUSTOMER_TRAVELLERS) break;
      const [row] = await db()
        .insert(T)
        .values({ customerId, agencyId, title: p.title, firstName: p.firstName, lastName: p.lastName, gender: p.gender, dateOfBirth: p.dateOfBirth ?? null, nationality: p.nationality, lastUsedAt: now })
        .returning();
      existing.push(row);
    }
  } catch (e) {
    logger.error({ err: e, customerId }, 'Saving agency customer travellers after booking failed');
  }
}
