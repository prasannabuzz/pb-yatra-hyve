import { randomBytes } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { and, asc, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  HEX_COLOUR,
  OFFERING_CODES,
  RESERVED_SUBDOMAINS,
  STOREFRONT_LOGO_MAX_BYTES,
  STOREFRONT_LOGO_TYPES,
  STOREFRONT_PAGE_SLUGS,
  SUBDOMAIN_PATTERN,
  type OfferingCode,
  type PublicStorefront,
  type StorefrontBookingRow,
  type StorefrontListItem,
  type StorefrontPageSlug,
  type StorefrontSales,
  type StorefrontStatus,
  type StorefrontView,
} from '@yatrahyve/shared';
import { env } from '../../config/env';
import { AppError } from '../../core/errors';
import { db, schema, type Tx } from '../../db/client';
import { forgetStorefrontHosts } from './storefront-host';
import { subdomainUrl } from './storefront-brand';

/**
 * Agency storefronts (7.6): set up by the agency (`b2b.storefront.manage`), sent for review, approved or sent back by
 * Operations (`storefront.manage`), who can also take a live storefront down and put it back. The agency keeps
 * editing its brand, contact details, products and pages while live; Operations can take it down at any time.
 */

const SF = schema.agencyStorefronts;
const A = schema.agencies;
const B = schema.bookings;
type Row = typeof SF.$inferSelect;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- input

const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const storefrontSchema = z
  .object({
    subdomain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(SUBDOMAIN_PATTERN, 'Use 3–40 letters, digits or hyphens (not at the start or end)')
      .refine((s) => !(RESERVED_SUBDOMAINS as readonly string[]).includes(s), 'That address is reserved'),
    customDomain: z
      .string()
      .trim()
      .toLowerCase()
      .transform((s) => s.replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
      .pipe(z.string().regex(HOST, 'Enter a domain such as travel.example.com'))
      .nullish()
      .or(z.literal('').transform(() => null)),
    displayName: z.string().trim().min(2).max(80),
    tagline: z.string().trim().max(160).nullish(),
    primaryColor: z.string().trim().regex(HEX_COLOUR, 'Use a colour such as #0F6B5C'),
    accentColor: z.string().trim().regex(HEX_COLOUR, 'Use a colour such as #F4A300'),
    contactEmail: z.string().trim().toLowerCase().email().max(254),
    contactPhone: z.string().trim().min(6).max(20),
    address: z.string().trim().max(300).nullish(),
    products: z.array(z.enum(OFFERING_CODES as [OfferingCode, ...OfferingCode[]])).max(OFFERING_CODES.length),
    version: z.number().int().optional(),
  })
  .strict();
export type StorefrontInput = z.infer<typeof storefrontSchema>;

export const pageSchema = z
  .object({
    title: z.string().trim().min(2).max(120),
    body: z.string().trim().min(1).max(20_000),
    published: z.boolean(),
  })
  .strict();

export const reviewSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'suspend', 'reinstate']),
    note: z.string().trim().max(1000).nullish(),
  })
  .strict();

// ---------------------------------------------------------------- views

async function pagesOf(storefrontId: string) {
  return db().select().from(schema.storefrontPages).where(eq(schema.storefrontPages.storefrontId, storefrontId)).orderBy(asc(schema.storefrontPages.slug));
}

async function logoVersion(storefrontId: string): Promise<number | null> {
  const [l] = await db().select({ at: schema.storefrontLogos.updatedAt }).from(schema.storefrontLogos).where(eq(schema.storefrontLogos.storefrontId, storefrontId));
  return l ? l.at.getTime() : null;
}
const logoUrl = (id: string, v: number | null) => (v ? `/api/storefront/logo/${id}?v=${v}` : null);

async function toView(row: Row): Promise<StorefrontView> {
  const [a] = await db().select({ id: A.id, code: A.code, legalName: A.legalName, tradeName: A.tradeName, status: A.status }).from(A).where(eq(A.id, row.agencyId));
  const [reviewer] = row.reviewedBy ? await db().select({ name: schema.staffUsers.fullName }).from(schema.staffUsers).where(eq(schema.staffUsers.id, row.reviewedBy)) : [];
  const pages = await pagesOf(row.id);
  return {
    id: row.id,
    agency: { id: a.id, code: a.code, name: a.tradeName || a.legalName, status: a.status },
    status: row.status as StorefrontStatus,
    subdomain: row.subdomain,
    subdomainUrl: subdomainUrl(row.subdomain),
    customDomain: row.customDomain,
    domainVerification: row.customDomain && row.domainToken ? { recordName: `_yatrahyve.${row.customDomain}`, recordValue: row.domainToken, verifiedAt: iso(row.domainVerifiedAt) } : null,
    brand: { displayName: row.displayName, tagline: row.tagline, primaryColor: row.primaryColor, accentColor: row.accentColor, logoUrl: logoUrl(row.id, await logoVersion(row.id)) },
    contact: { email: row.contactEmail, phone: row.contactPhone, address: row.address },
    products: row.products as OfferingCode[],
    pages: pages.map((p) => ({ slug: p.slug as StorefrontPageSlug, title: p.title, body: p.body, published: p.published, updatedAt: p.updatedAt.toISOString() })),
    submittedAt: iso(row.submittedAt),
    reviewedAt: iso(row.reviewedAt),
    reviewedBy: reviewer?.name ?? null,
    reviewNote: row.reviewNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}

async function rowOfAgency(agencyId: string): Promise<Row | null> {
  const [r] = await db().select().from(SF).where(eq(SF.agencyId, agencyId));
  return r ?? null;
}

export async function storefrontOfAgency(agencyId: string): Promise<StorefrontView | null> {
  const r = await rowOfAgency(agencyId);
  return r ? toView(r) : null;
}

export async function storefrontById(id: string): Promise<StorefrontView> {
  const [r] = await db().select().from(SF).where(eq(SF.id, id));
  if (!r) throw new AppError('NOT_FOUND', 'Storefront not found');
  return toView(r);
}

// ---------------------------------------------------------------- the agency's set-up

async function assertCanHaveStorefront(agencyId: string, d: Tx | ReturnType<typeof db> = db()) {
  const [a] = await d.select({ status: A.status, parent: A.parentAgencyId, deletedAt: A.deletedAt }).from(A).where(eq(A.id, agencyId));
  if (!a || a.deletedAt) throw new AppError('NOT_FOUND', 'Agency not found');
  if (a.parent) throw new AppError('FORBIDDEN', 'A sub-agent can’t have its own storefront');
  if (a.status !== 'APPROVED') throw new AppError('FORBIDDEN', 'Only an approved agency can have a storefront');
}

function checkDomain(domain: string | null | undefined) {
  if (!domain) return;
  const base = env().STOREFRONT_BASE_DOMAIN;
  const own = [env().PUBLIC_WEB_URL, env().PUBLIC_ADMIN_URL, env().PUBLIC_CMS_URL, env().PUBLIC_BUSINESS_URL, env().PUBLIC_API_URL].map((u) => new URL(u).hostname);
  if (domain === base || domain.endsWith(`.${base}`) || own.includes(domain) || /(^|\.)yatrahyve\./.test(domain)) {
    throw new AppError('VALIDATION_ERROR', 'Use a domain of your own; your YatraHyve address is set by the subdomain');
  }
}

/** Create the storefront (as a draft) or change it. A changed domain needs verifying again. */
export async function saveStorefront(agencyId: string, userId: string, input: StorefrontInput): Promise<{ before: StorefrontView | null; after: StorefrontView }> {
  await assertCanHaveStorefront(agencyId);
  checkDomain(input.customDomain);
  const current = await rowOfAgency(agencyId);
  const before = current ? await toView(current) : null;
  if (current && input.version !== undefined && input.version !== current.version) throw new AppError('CONFLICT', 'Someone else changed the storefront; reload and try again');
  const taken = await db()
    .select({ id: SF.id, subdomain: SF.subdomain, domain: SF.customDomain })
    .from(SF)
    .where(sql`${SF.agencyId} <> ${agencyId} and (${SF.subdomain} = ${input.subdomain}${input.customDomain ? sql` or ${SF.customDomain} = ${input.customDomain}` : sql``})`);
  if (taken.some((t) => t.subdomain === input.subdomain)) throw new AppError('CONFLICT', 'That address is taken; choose another');
  if (taken.length) throw new AppError('CONFLICT', 'That domain is already used by another storefront');
  const domainChanged = (current?.customDomain ?? null) !== (input.customDomain ?? null);
  const values = {
    subdomain: input.subdomain,
    customDomain: input.customDomain ?? null,
    ...(domainChanged ? { domainToken: input.customDomain ? `yh-${randomBytes(12).toString('hex')}` : null, domainVerifiedAt: null } : {}),
    displayName: input.displayName,
    tagline: input.tagline ?? null,
    primaryColor: input.primaryColor.toUpperCase(),
    accentColor: input.accentColor.toUpperCase(),
    contactEmail: input.contactEmail,
    contactPhone: input.contactPhone,
    address: input.address ?? null,
    products: [...new Set(input.products)],
  };
  let row: Row;
  if (!current) {
    [row] = await db().transaction(async (tx) => {
      const created = await tx.insert(SF).values({ agencyId, ...values }).returning();
      await tx.insert(schema.storefrontStatusHistory).values({ storefrontId: created[0].id, fromStatus: null, toStatus: 'DRAFT', agencyUserId: userId, note: 'Created' });
      return created;
    });
  } else {
    const updated = await db()
      .update(SF)
      .set({ ...values, version: current.version + 1, updatedAt: new Date() })
      .where(and(eq(SF.id, current.id), eq(SF.version, current.version)))
      .returning();
    if (!updated[0]) throw new AppError('CONFLICT', 'Someone else changed the storefront; reload and try again');
    row = updated[0];
  }
  forgetStorefrontHosts();
  return { before, after: await toView(row) };
}

async function setStatus(tx: Tx, row: Row, to: StorefrontStatus, who: { staffId?: string; agencyUserId?: string }, note: string | null, extra: Partial<typeof SF.$inferInsert> = {}) {
  const [r] = await tx
    .update(SF)
    .set({ status: to, version: row.version + 1, updatedAt: new Date(), ...extra })
    .where(and(eq(SF.id, row.id), eq(SF.version, row.version)))
    .returning();
  if (!r) throw new AppError('CONFLICT', 'The storefront changed meanwhile; reload and try again');
  await tx.insert(schema.storefrontStatusHistory).values({ storefrontId: row.id, fromStatus: row.status, toStatus: to, staffId: who.staffId ?? null, agencyUserId: who.agencyUserId ?? null, note });
  return r;
}

/** The agency sends its storefront for review (a draft, or one Operations sent back). */
export async function submitStorefront(agencyId: string, userId: string): Promise<StorefrontView> {
  await assertCanHaveStorefront(agencyId);
  const row = await rowOfAgency(agencyId);
  if (!row) throw new AppError('NOT_FOUND', 'Set up the storefront first');
  if (row.status !== 'DRAFT' && row.status !== 'REJECTED') throw new AppError('INVALID_STATE_TRANSITION', row.status === 'SUBMITTED' ? 'It is already waiting for review' : 'It has already been approved');
  if (!(row.products as string[]).length) throw new AppError('VALIDATION_ERROR', 'Choose at least one product to sell');
  const r = await db().transaction((tx) => setStatus(tx, row, 'SUBMITTED', { agencyUserId: userId }, null, { submittedAt: new Date(), submittedBy: userId }));
  return toView(r);
}

// ---------------------------------------------------------------- logo and pages

const MAGIC: Record<string, (b: Buffer) => boolean> = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
};

export const logoSchema = z.object({ contentType: z.enum(STOREFRONT_LOGO_TYPES), data: z.string().min(8).max(Math.ceil((STOREFRONT_LOGO_MAX_BYTES * 4) / 3) + 8) }).strict();

export async function setLogo(agencyId: string, input: z.infer<typeof logoSchema>) {
  const row = await rowOfAgency(agencyId);
  if (!row) throw new AppError('NOT_FOUND', 'Set up the storefront first');
  const bytes = Buffer.from(input.data, 'base64');
  if (bytes.length > STOREFRONT_LOGO_MAX_BYTES) throw new AppError('VALIDATION_ERROR', `The logo can be up to ${Math.round(STOREFRONT_LOGO_MAX_BYTES / 1024)} KB`);
  if (!MAGIC[input.contentType](bytes)) throw new AppError('VALIDATION_ERROR', 'That file is not a PNG, JPEG or WebP image');
  await db()
    .insert(schema.storefrontLogos)
    .values({ storefrontId: row.id, contentType: input.contentType, data: bytes.toString('base64') })
    .onConflictDoUpdate({ target: schema.storefrontLogos.storefrontId, set: { contentType: input.contentType, data: bytes.toString('base64'), updatedAt: new Date() } });
  return toView(row);
}

export async function removeLogo(agencyId: string) {
  const row = await rowOfAgency(agencyId);
  if (!row) throw new AppError('NOT_FOUND', 'Set up the storefront first');
  await db().delete(schema.storefrontLogos).where(eq(schema.storefrontLogos.storefrontId, row.id));
  return toView(row);
}

export async function logoOf(storefrontId: string): Promise<{ contentType: string; bytes: Buffer } | null> {
  const [l] = await db().select().from(schema.storefrontLogos).where(eq(schema.storefrontLogos.storefrontId, storefrontId));
  return l ? { contentType: l.contentType, bytes: Buffer.from(l.data, 'base64') } : null;
}

export const PAGE_SLUG = z.enum(STOREFRONT_PAGE_SLUGS);

export async function savePage(agencyId: string, userId: string, slug: StorefrontPageSlug, input: z.infer<typeof pageSchema>) {
  const row = await rowOfAgency(agencyId);
  if (!row) throw new AppError('NOT_FOUND', 'Set up the storefront first');
  await db()
    .insert(schema.storefrontPages)
    .values({ storefrontId: row.id, slug, ...input, updatedByAgencyUser: userId })
    .onConflictDoUpdate({ target: [schema.storefrontPages.storefrontId, schema.storefrontPages.slug], set: { ...input, updatedByAgencyUser: userId, updatedAt: new Date() } });
  return toView(row);
}

export async function deletePage(agencyId: string, slug: StorefrontPageSlug) {
  const row = await rowOfAgency(agencyId);
  if (!row) throw new AppError('NOT_FOUND', 'Set up the storefront first');
  await db().delete(schema.storefrontPages).where(and(eq(schema.storefrontPages.storefrontId, row.id), eq(schema.storefrontPages.slug, slug)));
  return toView(row);
}

// ---------------------------------------------------------------- the agency's own domain

type TxtResolver = (name: string) => Promise<string[][]>;
let resolveTxt: TxtResolver = (name) => dns.resolveTxt(name);
/** Tests: answer DNS TXT lookups without the network. */
export const setTxtResolver = (r: TxtResolver | null) => {
  resolveTxt = r ?? ((name) => dns.resolveTxt(name));
};

/** Look up `_yatrahyve.<domain>` and mark the domain verified when its TXT record holds the token. */
export async function verifyDomain(agencyId: string): Promise<StorefrontView> {
  const row = await rowOfAgency(agencyId);
  if (!row?.customDomain || !row.domainToken) throw new AppError('VALIDATION_ERROR', 'Add your own domain first');
  if (row.domainVerifiedAt) return toView(row);
  let records: string[][] = [];
  try {
    records = await resolveTxt(`_yatrahyve.${row.customDomain}`);
  } catch {
    records = [];
  }
  const found = records.some((parts) => parts.join('').trim() === row.domainToken);
  if (!found) throw new AppError('VALIDATION_ERROR', `We couldn’t find the TXT record _yatrahyve.${row.customDomain} with the value shown yet. DNS changes can take a while; try again later.`);
  const [r] = await db().update(SF).set({ domainVerifiedAt: new Date(), updatedAt: new Date() }).where(eq(SF.id, row.id)).returning();
  forgetStorefrontHosts();
  return toView(r);
}

// ---------------------------------------------------------------- Operations

export async function listStorefronts(filter: { status?: StorefrontStatus } = {}): Promise<StorefrontListItem[]> {
  const rows = await db()
    .select({ sf: SF, code: A.code, legalName: A.legalName, tradeName: A.tradeName })
    .from(SF)
    .innerJoin(A, eq(A.id, SF.agencyId))
    .where(filter.status ? eq(SF.status, filter.status) : undefined)
    .orderBy(sql`case ${SF.status} when 'SUBMITTED' then 0 when 'ACTIVE' then 1 else 2 end`, desc(SF.updatedAt))
    .limit(500);
  return rows.map(({ sf, code, legalName, tradeName }) => ({
    id: sf.id,
    agency: { id: sf.agencyId, code, name: tradeName || legalName },
    displayName: sf.displayName,
    status: sf.status as StorefrontStatus,
    subdomain: sf.subdomain,
    customDomain: sf.customDomain,
    domainVerified: !!sf.domainVerifiedAt,
    submittedAt: iso(sf.submittedAt),
    updatedAt: sf.updatedAt.toISOString(),
  }));
}

const TRANSITIONS: Record<z.infer<typeof reviewSchema>['action'], { from: StorefrontStatus[]; to: StorefrontStatus; needsNote: boolean }> = {
  approve: { from: ['SUBMITTED'], to: 'ACTIVE', needsNote: false },
  reject: { from: ['SUBMITTED'], to: 'REJECTED', needsNote: true },
  suspend: { from: ['ACTIVE'], to: 'SUSPENDED', needsNote: true },
  reinstate: { from: ['SUSPENDED'], to: 'ACTIVE', needsNote: false },
};

/** Approve, send back, take down or put back a storefront. Taking it down needs a reason the agency sees. */
export async function reviewStorefront(staffId: string, id: string, input: z.infer<typeof reviewSchema>) {
  const [row] = await db().select().from(SF).where(eq(SF.id, id));
  if (!row) throw new AppError('NOT_FOUND', 'Storefront not found');
  const t = TRANSITIONS[input.action];
  if (!t.from.includes(row.status as StorefrontStatus)) throw new AppError('INVALID_STATE_TRANSITION', `A storefront that is ${row.status.toLowerCase()} can’t be ${input.action === 'approve' ? 'approved' : input.action === 'reject' ? 'sent back' : input.action === 'suspend' ? 'taken down' : 'put back'}`);
  const note = input.note?.trim() || null;
  if (t.needsNote && (!note || note.length < 5)) throw new AppError('VALIDATION_ERROR', 'Give a reason the agency will see (at least 5 characters)');
  if (t.to === 'ACTIVE') await assertCanHaveStorefront(row.agencyId);
  const before = await toView(row);
  const r = await db().transaction((tx) => setStatus(tx, row, t.to, { staffId }, note, { reviewedAt: new Date(), reviewedBy: staffId, reviewNote: note }));
  forgetStorefrontHosts();
  return { before, after: await toView(r) };
}

export async function storefrontHistory(id: string) {
  const H = schema.storefrontStatusHistory;
  const rows = await db()
    .select({ h: H, staff: schema.staffUsers.fullName, user: schema.agencyUsers.fullName })
    .from(H)
    .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, H.staffId))
    .leftJoin(schema.agencyUsers, eq(schema.agencyUsers.id, H.agencyUserId))
    .where(eq(H.storefrontId, id))
    .orderBy(desc(H.createdAt));
  return rows.map(({ h, staff, user }) => ({ from: h.fromStatus, to: h.toStatus, by: staff ?? user ?? null, byStaff: !!staff, note: h.note, at: h.createdAt.toISOString() }));
}

// ---------------------------------------------------------------- the consumer site

export async function publicStorefront(id: string): Promise<PublicStorefront | null> {
  const [r] = await db().select({ sf: SF, legalName: A.legalName, licence: A.licenceNumber, pan: A.panVatNumber }).from(SF).innerJoin(A, eq(A.id, SF.agencyId)).where(eq(SF.id, id));
  if (!r) return null;
  const pages = (await pagesOf(id)).filter((p) => p.published);
  return {
    id,
    brand: { displayName: r.sf.displayName, tagline: r.sf.tagline, primaryColor: r.sf.primaryColor, accentColor: r.sf.accentColor, logoUrl: logoUrl(id, await logoVersion(id)) },
    contact: { email: r.sf.contactEmail, phone: r.sf.contactPhone, address: r.sf.address },
    products: r.sf.products as OfferingCode[],
    pages: pages.map((p) => ({ slug: p.slug as StorefrontPageSlug, title: p.title })),
    operator: { legalName: r.legalName, licenceNumber: r.licence, panVatNumber: r.pan },
  };
}

export async function publicPage(id: string, slug: StorefrontPageSlug) {
  const [p] = await db()
    .select()
    .from(schema.storefrontPages)
    .where(and(eq(schema.storefrontPages.storefrontId, id), eq(schema.storefrontPages.slug, slug), eq(schema.storefrontPages.published, true)));
  if (!p) throw new AppError('NOT_FOUND', 'Page not found');
  return { slug, title: p.title, body: p.body, updatedAt: p.updatedAt.toISOString() };
}

// ---------------------------------------------------------------- sales

const ISSUED = sql`exists (select 1 from ledger_journals j where j.idempotency_key = 'booking:' || ${B.id} || ':ticketed')`;
const REVERSED = sql`exists (select 1 from ledger_journals j where j.idempotency_key = 'booking:' || ${B.id} || ':commission-reversed')`;

/** A storefront's bookings in [from, to) by booking date, with what the agency earns on each. */
export async function storefrontSales(storefrontId: string, from: Date, to: Date, limit = 500): Promise<StorefrontSales> {
  const rows = await db()
    .select({
      id: B.id,
      reference: B.reference,
      productType: B.productType,
      status: B.status,
      createdAt: B.createdAt,
      contactName: B.contactName,
      totalAmount: B.totalAmount,
      agencyMarkup: B.agencyMarkupTotal,
      commission: B.agencyCommissionTotal,
      issued: sql<boolean>`${ISSUED}`,
      reversed: sql<boolean>`${REVERSED}`,
    })
    .from(B)
    .where(and(eq(B.storefrontId, storefrontId), gte(B.createdAt, from), lt(B.createdAt, to)))
    .orderBy(desc(B.createdAt));
  const out: StorefrontBookingRow[] = rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    productType: r.productType,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    contactName: r.contactName,
    totalAmount: r.totalAmount,
    agencyMarkup: r.agencyMarkup,
    commission: r.commission,
    earnings: r2(r.agencyMarkup + r.commission),
    credited: !!r.issued && !r.reversed,
  }));
  const credited = out.filter((r) => r.credited);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    bookings: out.length,
    issued: rows.filter((r) => r.issued).length,
    cancelled: rows.filter((r) => ['CANCELLED', 'REFUNDED', 'REFUND_PENDING'].includes(r.status)).length,
    sales: r2(credited.reduce((t, r) => t + r.totalAmount, 0)),
    earnings: r2(credited.reduce((t, r) => t + r.earnings, 0)),
    rows: out.slice(0, limit),
  };
}

export async function storefrontIdOfAgency(agencyId: string): Promise<string | null> {
  const [r] = await db().select({ id: SF.id }).from(SF).where(eq(SF.agencyId, agencyId));
  return r?.id ?? null;
}
