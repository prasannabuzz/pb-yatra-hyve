/**
 * Agency onboarding (5.1): self-registration on YatraHyve Business, the application the agency fills in,
 * its documents (kept in private storage), Operations' review, and contracts with approved agencies.
 *
 *   register ─► PENDING ─(agency sends it)─► UNDER_REVIEW ─(Operations)─► APPROVED
 *                  ▲                              │  │
 *                  └──── asks for changes ────────┘  └─► REJECTED ─(agency fixes and sends again)─► UNDER_REVIEW
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  AGENCY_DOCUMENT_LIMIT,
  AGENCY_EDITABLE_STATUSES,
  AGENCY_FILE_MAX_MB,
  REQUIRED_AGENCY_DOCUMENTS,
  type AgencyApplicationView,
  type AgencyContractKind,
  type AgencyContractState,
  type AgencyDocumentKind,
  type AgencyDocumentView,
  type AgencyHistoryView,
  type AgencyStatus,
} from '@yatrahyve/shared';
import { env } from '../../config/env';
import type { Db } from '../../db/client';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { LocalDiskStorage, type IMediaStorage } from '../cms/cms-media';
import { notify } from '../notifications/notification.service';
import { createAgency, createAgencyUser, type NewAgency } from './agency.service';

// ------------------------------------------------------------------ private file storage

let storage: IMediaStorage | null = null;
/** Agency documents and signed contracts. A separate root from the public media library, and never served by it. */
export function agencyFiles(): IMediaStorage {
  storage ??= new LocalDiskStorage(path.resolve(process.cwd(), env().AGENCY_DOCS_DIR));
  return storage;
}
/** Tests (null: back to the directory in the current env). */
export function setAgencyFiles(s: IMediaStorage | null) {
  storage = s;
}

const FILE_SIGNATURES: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: 'application/pdf', ext: 'pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
];

/** Checks the bytes (not the name or the declared type) and stores them under a server-generated key. */
export async function storeAgencyFile(agencyId: string, folder: 'documents' | 'contracts' | 'slips', bytes: Buffer, fileName: string) {
  if (!bytes.length) throw new AppError('VALIDATION_ERROR', 'The file is empty');
  if (bytes.length > AGENCY_FILE_MAX_MB * 1024 * 1024) throw new AppError('VALIDATION_ERROR', `Files can be up to ${AGENCY_FILE_MAX_MB} MB`);
  const sig = FILE_SIGNATURES.find((s) => s.test(bytes));
  if (!sig) throw new AppError('VALIDATION_ERROR', 'Upload a PDF, JPEG or PNG file');
  const key = `${agencyId}/${folder}/${randomUUID()}.${sig.ext}`;
  await agencyFiles().put(key, bytes);
  const clean = fileName.replace(/[\u0000-\u001f"\\/]/g, '').trim().slice(0, 200) || `document.${sig.ext}`;
  return { storageKey: key, contentType: sig.mime, size: bytes.length, fileName: clean };
}

export async function readAgencyFile(key: string) {
  const bytes = await agencyFiles().get(key);
  if (!bytes) throw new AppError('NOT_FOUND', 'The file is missing from storage');
  return bytes;
}

// ------------------------------------------------------------------ views

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const documentView = (d: typeof schema.agencyDocuments.$inferSelect): AgencyDocumentView => ({
  id: d.id,
  kind: d.kind as AgencyDocumentKind,
  fileName: d.fileName,
  contentType: d.contentType,
  size: d.size,
  status: d.status as AgencyDocumentView['status'],
  reason: d.reason,
  createdAt: d.createdAt.toISOString(),
  reviewedAt: iso(d.reviewedAt),
});

export async function liveDocuments(agencyId: string) {
  return db()
    .select()
    .from(schema.agencyDocuments)
    .where(and(eq(schema.agencyDocuments.agencyId, agencyId), isNull(schema.agencyDocuments.deletedAt)))
    .orderBy(asc(schema.agencyDocuments.createdAt));
}

/**
 * Required documents that stop the next step. For sending the application, a required document must be
 * on file and not turned down; for approval, it must be accepted.
 */
export function missingDocuments(docs: { kind: string; status: string }[], forApproval: boolean): AgencyDocumentKind[] {
  return REQUIRED_AGENCY_DOCUMENTS.filter((k) => !docs.some((d) => d.kind === k && (forApproval ? d.status === 'ACCEPTED' : d.status !== 'REJECTED')));
}

/** Status history. Staff names are shown to Operations only; the agency sees "YatraHyve". */
export async function agencyHistory(agencyId: string, forStaff: boolean): Promise<AgencyHistoryView[]> {
  const rows = await db()
    .select({ h: schema.agencyStatusHistory, staffName: schema.staffUsers.fullName, userName: schema.agencyUsers.fullName })
    .from(schema.agencyStatusHistory)
    .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.agencyStatusHistory.actorId))
    .leftJoin(schema.agencyUsers, eq(schema.agencyUsers.id, schema.agencyStatusHistory.agencyUserId))
    .where(eq(schema.agencyStatusHistory.agencyId, agencyId))
    .orderBy(desc(schema.agencyStatusHistory.createdAt), desc(schema.agencyStatusHistory.id));
  return rows.map(({ h, staffName, userName }) => ({
    fromStatus: h.fromStatus as AgencyStatus | null,
    toStatus: h.toStatus as AgencyStatus,
    reason: h.reason,
    by: userName ?? (h.actorId ? (forStaff ? staffName : 'YatraHyve') : null),
    createdAt: h.createdAt.toISOString(),
  }));
}

async function getAgency(agencyId: string) {
  const [a] = await db().select().from(schema.agencies).where(and(eq(schema.agencies.id, agencyId), isNull(schema.agencies.deletedAt)));
  if (!a) throw new AppError('NOT_FOUND', 'Agency not found');
  return a;
}

export async function applicationView(agencyId: string): Promise<AgencyApplicationView> {
  const a = await getAgency(agencyId);
  const docs = await liveDocuments(agencyId);
  const history = await agencyHistory(agencyId, false);
  const status = a.status as AgencyStatus;
  // What Operations last said, while it still applies: changes asked for, a rejection or a suspension.
  const latest = history[0];
  const lastMessage = latest && latest.by === 'YatraHyve' && latest.toStatus === status && ['PENDING', 'REJECTED', 'SUSPENDED'].includes(status) ? latest.reason : null;
  return {
    agency: {
      id: a.id,
      code: a.code,
      legalName: a.legalName,
      tradeName: a.tradeName,
      panVatNumber: a.panVatNumber,
      email: a.email,
      phone: a.phone,
      address: a.address,
      city: a.city,
      website: a.website,
      licenceNumber: a.licenceNumber,
      contactName: a.contactName,
      contactPhone: a.contactPhone,
      status,
      submittedAt: iso(a.submittedAt),
      approvedAt: iso(a.approvedAt),
      createdAt: a.createdAt.toISOString(),
    },
    documents: docs.map(documentView),
    history,
    editable: AGENCY_EDITABLE_STATUSES.includes(status),
    missing: missingDocuments(docs, false),
    lastMessage,
  };
}

// ------------------------------------------------------------------ registration

export interface AgencyDetails {
  legalName: string;
  tradeName?: string | null;
  panVatNumber: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  website?: string | null;
  licenceNumber?: string | null;
  contactName: string;
  contactPhone?: string | null;
}

/** An agency already on YatraHyve with this PAN/VAT (rejected and closed ones don't count). */
async function panTaken(pan: string, exceptId?: string) {
  const [x] = await db()
    .select({ id: schema.agencies.id })
    .from(schema.agencies)
    .where(and(eq(schema.agencies.panVatNumber, pan), isNull(schema.agencies.deletedAt), sql`status NOT IN ('REJECTED', 'INACTIVE')`, exceptId ? ne(schema.agencies.id, exceptId) : undefined));
  return !!x;
}

/** Public registration: a PENDING agency and its first Agency Admin, in one transaction. */
export async function registerAgency(input: { agency: AgencyDetails; user: { fullName: string; email: string; phone?: string | null; password: string } }) {
  if (await panTaken(input.agency.panVatNumber)) throw new AppError('CONFLICT', 'An agency with this PAN/VAT number is already registered. Sign in, or contact us if you think this is a mistake.');
  return db().transaction(async (tx) => {
    const d = tx as unknown as Db;
    const agency = await createAgency({ ...(input.agency as NewAgency), registeredVia: 'SELF' }, null, d);
    const user = await createAgencyUser({ agencyId: agency.id, email: input.user.email, fullName: input.user.fullName, phone: input.user.phone ?? null, password: input.user.password, roleCodes: ['AGENCY_ADMIN'] }, d);
    return { agency, userId: user.id };
  });
}

function assertEditable(status: string) {
  if (!AGENCY_EDITABLE_STATUSES.includes(status as AgencyStatus)) {
    throw new AppError('CONFLICT', status === 'UNDER_REVIEW' ? 'Your application is being reviewed, so it can’t be changed right now.' : 'Your agency’s details are managed by YatraHyve now. Contact us to change them.');
  }
}

/** The agency edits its details (while its application is open). */
export async function updateApplication(agencyId: string, patch: Partial<AgencyDetails>) {
  const a = await getAgency(agencyId);
  assertEditable(a.status);
  if (patch.panVatNumber && patch.panVatNumber !== a.panVatNumber && (await panTaken(patch.panVatNumber, agencyId))) throw new AppError('CONFLICT', 'An agency with this PAN/VAT number is already registered.');
  const [u] = await db()
    .update(schema.agencies)
    .set({ ...patch, ...(patch.email ? { email: patch.email.toLowerCase() } : {}), updatedAt: new Date() })
    .where(and(eq(schema.agencies.id, agencyId), inArray(schema.agencies.status, [...AGENCY_EDITABLE_STATUSES])))
    .returning();
  if (!u) throw new AppError('CONFLICT', 'Your application changed meanwhile. Reload and try again.');
  return u;
}

/** Staff edit an agency's details at any status (audited by the route). */
export async function updateAgencyDetails(agencyId: string, patch: Partial<AgencyDetails>) {
  await getAgency(agencyId);
  if (patch.panVatNumber && (await panTaken(patch.panVatNumber, agencyId))) throw new AppError('CONFLICT', 'Another agency already has this PAN/VAT number.');
  const [u] = await db()
    .update(schema.agencies)
    .set({ ...patch, ...(patch.email ? { email: patch.email.toLowerCase() } : {}), updatedAt: new Date() })
    .where(eq(schema.agencies.id, agencyId))
    .returning();
  return u;
}

// ------------------------------------------------------------------ documents

export async function addDocument(input: { agencyId: string; kind: AgencyDocumentKind; bytes: Buffer; fileName: string; by: { agencyUserId: string } | { staffId: string } }) {
  const a = await getAgency(input.agencyId);
  if ('agencyUserId' in input.by) assertEditable(a.status);
  const [{ n }] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.agencyDocuments)
    .where(and(eq(schema.agencyDocuments.agencyId, input.agencyId), isNull(schema.agencyDocuments.deletedAt)));
  if (n >= AGENCY_DOCUMENT_LIMIT) throw new AppError('VALIDATION_ERROR', `An agency can have up to ${AGENCY_DOCUMENT_LIMIT} documents on file. Remove one first.`);
  const f = await storeAgencyFile(input.agencyId, 'documents', input.bytes, input.fileName);
  const [d] = await db()
    .insert(schema.agencyDocuments)
    .values({
      agencyId: input.agencyId,
      kind: input.kind,
      ...f,
      uploadedByUserId: 'agencyUserId' in input.by ? input.by.agencyUserId : null,
      uploadedByStaffId: 'staffId' in input.by ? input.by.staffId : null,
    })
    .returning();
  return d;
}

export async function getDocument(agencyId: string, docId: string) {
  const [d] = await db()
    .select()
    .from(schema.agencyDocuments)
    .where(and(eq(schema.agencyDocuments.id, docId), eq(schema.agencyDocuments.agencyId, agencyId), isNull(schema.agencyDocuments.deletedAt)));
  if (!d) throw new AppError('NOT_FOUND', 'Document not found');
  return d;
}

/** The agency removes a document it uploaded, while its application is open. Accepted documents stay. */
export async function removeDocument(agencyId: string, docId: string) {
  const a = await getAgency(agencyId);
  assertEditable(a.status);
  const d = await getDocument(agencyId, docId);
  if (d.status === 'ACCEPTED') throw new AppError('CONFLICT', 'YatraHyve has accepted this document, so it can’t be removed.');
  // The row is kept (soft delete) for the audit trail; the bytes go.
  await db().update(schema.agencyDocuments).set({ deletedAt: new Date() }).where(eq(schema.agencyDocuments.id, d.id));
  await agencyFiles().remove(d.storageKey);
  return d;
}

export async function reviewDocument(agencyId: string, docId: string, decision: 'ACCEPTED' | 'REJECTED', reason: string | null, staffId: string) {
  const d = await getDocument(agencyId, docId);
  if (decision === 'REJECTED' && !reason) throw new AppError('VALIDATION_ERROR', 'Say why the document isn’t accepted. The agency sees this.');
  const [u] = await db()
    .update(schema.agencyDocuments)
    .set({ status: decision, reason: decision === 'REJECTED' ? reason : null, reviewedBy: staffId, reviewedAt: new Date() })
    .where(eq(schema.agencyDocuments.id, d.id))
    .returning();
  return u;
}

// ------------------------------------------------------------------ sending the application

const portalUrl = () => env().PUBLIC_BUSINESS_URL.replace(/\/$/, '');

/** The agency sends its application (or sends it again after changes or a rejection). */
export async function submitApplication(agencyId: string, agencyUserId: string, note: string | null) {
  const a = await getAgency(agencyId);
  assertEditable(a.status);
  if (!a.panVatNumber) throw new AppError('VALIDATION_ERROR', 'Add your PAN/VAT number first.');
  const missing = missingDocuments(await liveDocuments(agencyId), false);
  if (missing.length) throw new AppError('VALIDATION_ERROR', 'Upload the required documents before you send the application.', { missing });
  return db().transaction(async (tx) => {
    const [u] = await tx
      .update(schema.agencies)
      .set({ status: 'UNDER_REVIEW', submittedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(schema.agencies.id, agencyId), eq(schema.agencies.status, a.status)))
      .returning();
    if (!u) throw new AppError('CONFLICT', 'Your application changed meanwhile. Reload and try again.');
    await tx.insert(schema.agencyStatusHistory).values({ agencyId, fromStatus: a.status, toStatus: 'UNDER_REVIEW', agencyUserId, reason: note || 'Application sent' });
    await notify(tx, {
      event: 'AGENCY_APPLICATION_RECEIVED',
      to: { email: u.email, phone: u.phone },
      vars: { agencyName: u.tradeName ?? u.legalName, agencyCode: u.code, portalUrl: portalUrl() },
      dedupeKey: `agency:${agencyId}:submitted:${Date.now()}`,
      agencyId,
    });
    return u;
  });
}

/** What stops Operations approving an agency for the first time. Re-approving after a suspension skips this. */
export async function approvalBlockers(agencyId: string): Promise<string[]> {
  const a = await getAgency(agencyId);
  if (a.approvedAt) return [];
  const out: string[] = [];
  if (!a.panVatNumber) out.push('The PAN/VAT number is missing.');
  const missing = missingDocuments(await liveDocuments(agencyId), true);
  if (missing.length) out.push(`These documents must be accepted first: ${missing.map((k) => k.toLowerCase().replace(/_/g, ' ')).join(', ')}.`);
  return out;
}

// ------------------------------------------------------------------ contracts

export function contractState(c: { startsOn: string; endsOn: string | null; terminatedAt: Date | null }, today = new Date().toISOString().slice(0, 10)): AgencyContractState {
  if (c.terminatedAt) return 'TERMINATED';
  if (c.startsOn > today) return 'UPCOMING';
  if (c.endsOn && c.endsOn < today) return 'EXPIRED';
  return 'ACTIVE';
}

export async function listContracts(agencyId: string) {
  const rows = await db()
    .select({ c: schema.agencyContracts, by: schema.staffUsers.fullName })
    .from(schema.agencyContracts)
    .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.agencyContracts.createdBy))
    .where(eq(schema.agencyContracts.agencyId, agencyId))
    .orderBy(desc(schema.agencyContracts.startsOn), desc(schema.agencyContracts.createdAt));
  return rows.map(({ c, by }) => ({
    id: c.id,
    kind: c.kind as AgencyContractKind,
    title: c.title,
    reference: c.reference,
    startsOn: c.startsOn,
    endsOn: c.endsOn,
    notes: c.notes,
    file: c.storageKey ? { fileName: c.fileName!, contentType: c.contentType!, size: c.size! } : null,
    state: contractState(c),
    terminatedAt: iso(c.terminatedAt),
    terminatedReason: c.terminatedReason,
    createdByName: by,
    createdAt: c.createdAt.toISOString(),
  }));
}

export async function getContract(agencyId: string, id: string) {
  const [c] = await db().select().from(schema.agencyContracts).where(and(eq(schema.agencyContracts.id, id), eq(schema.agencyContracts.agencyId, agencyId)));
  if (!c) throw new AppError('NOT_FOUND', 'Contract not found');
  return c;
}

export async function createContract(agencyId: string, input: { kind: AgencyContractKind; title: string; reference?: string | null; startsOn: string; endsOn?: string | null; notes?: string | null }, staffId: string) {
  await getAgency(agencyId);
  if (input.endsOn && input.endsOn < input.startsOn) throw new AppError('VALIDATION_ERROR', 'The end date must be on or after the start date');
  const [c] = await db()
    .insert(schema.agencyContracts)
    .values({ agencyId, kind: input.kind, title: input.title, reference: input.reference ?? null, startsOn: input.startsOn, endsOn: input.endsOn ?? null, notes: input.notes ?? null, createdBy: staffId })
    .returning();
  return c;
}

/** Attach (or replace) the signed copy. */
export async function attachContractFile(agencyId: string, id: string, bytes: Buffer, fileName: string) {
  const c = await getContract(agencyId, id);
  if (c.terminatedAt) throw new AppError('CONFLICT', 'This agreement has ended');
  const f = await storeAgencyFile(agencyId, 'contracts', bytes, fileName);
  const [u] = await db().update(schema.agencyContracts).set({ ...f, updatedAt: new Date() }).where(eq(schema.agencyContracts.id, id)).returning();
  // The replaced copy stays on disk: a signed contract is a record we keep.
  return u;
}

export async function terminateContract(agencyId: string, id: string, reason: string) {
  const c = await getContract(agencyId, id);
  if (c.terminatedAt) throw new AppError('CONFLICT', 'This agreement has already ended');
  const [u] = await db()
    .update(schema.agencyContracts)
    .set({ terminatedAt: new Date(), terminatedReason: reason, updatedAt: new Date() })
    .where(and(eq(schema.agencyContracts.id, id), isNull(schema.agencyContracts.terminatedAt)))
    .returning();
  if (!u) throw new AppError('CONFLICT', 'This agreement has already ended');
  return u;
}
