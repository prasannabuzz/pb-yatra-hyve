/**
 * Corporate travel (7.7): a company's set-up. Departments, cost centres, travel policies, the company's settings
 * (purposes, what a booking must name, the default policy, the approval chain, payment terms) and its employees.
 *
 * Everything is scoped by the company's id; another company's record is a 404. Employees' ID or passport numbers are
 * encrypted at rest like agency travellers' (AGENCY_DATA_KEY), bound to the employee's row, with the last four
 * characters in clear. Showing a full number is a separate, audited call.
 */
import { and, asc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  OFFERING_CODES,
  POLICY_CAP_PRODUCTS,
  type CorporateSettingsView,
  type CostCentreView,
  type DepartmentView,
  type EmployeeDocumentType,
  type EmployeeInput,
  type EmployeeView,
  type TravelPolicyInput,
  type TravelPolicyView,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { personalDataBox } from '../../core/personal-data';
import { resolveAgencyUser } from '../identity/rbac.service';

const A = schema.agencies;
const D = schema.corporateDepartments;
const CC = schema.corporateCostCentres;
const P = schema.corporatePolicies;
const S = schema.corporateSettings;
const E = schema.corporateEmployees;
const U = schema.agencyUsers;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** The company, if this account is one; otherwise these pages don't exist for it. */
export async function assertCompany(agencyId: string) {
  const [a] = await db().select().from(A).where(eq(A.id, agencyId));
  if (!a || a.accountType !== 'CORPORATE') throw new AppError('NOT_FOUND', 'This is for company accounts');
  return a;
}

export const isCompany = async (agencyId: string | null | undefined) => {
  if (!agencyId) return false;
  const [a] = await db().select({ t: A.accountType }).from(A).where(eq(A.id, agencyId));
  return a?.t === 'CORPORATE';
};

// ---------------------------------------------------------------- departments

export async function listDepartments(companyId: string): Promise<DepartmentView[]> {
  const rows = await db()
    .select({
      d: D,
      approver: U.fullName,
      employees: sql<number>`(select count(*)::int from corporate_employees e where e.department_id = "corporate_departments"."id" and e.active)`,
    })
    .from(D)
    .leftJoin(U, eq(U.id, D.approverId))
    .where(eq(D.companyId, companyId))
    .orderBy(asc(D.name));
  return rows.map(({ d, approver, employees }) => ({ id: d.id, name: d.name, approver: d.approverId ? { id: d.approverId, name: approver ?? '' } : null, employees }));
}

async function ownDepartment(companyId: string, id: string) {
  const [d] = await db().select().from(D).where(and(eq(D.id, id), eq(D.companyId, companyId)));
  if (!d) throw new AppError('NOT_FOUND', 'Department not found');
  return d;
}

/** Approvers must be the company's own active users who can approve trips. */
export async function assertApprovers(companyId: string, ids: string[]) {
  if (!ids.length) return;
  const rows = await db()
    .select({ id: U.id })
    .from(U)
    .where(and(inArray(U.id, ids), eq(U.agencyId, companyId), eq(U.isActive, true), isNull(U.deletedAt)));
  if (rows.length !== new Set(ids).size) throw new AppError('VALIDATION_ERROR', 'Approvers must be active users of this company');
  for (const id of ids) {
    const r = await resolveAgencyUser(id);
    if (!r.permissions.has('b2b.trip.approve')) throw new AppError('VALIDATION_ERROR', 'Each approver needs a role that can approve trips (Travel Approver or Agency Admin)');
  }
}

const uniqueName = (e: unknown, what: string): never => {
  const err = e as { code?: string; cause?: { code?: string } };
  if (err?.code === '23505' || err?.cause?.code === '23505') throw new AppError('CONFLICT', `${what} already exists`);
  throw e;
};

export async function saveDepartment(companyId: string, id: string | null, input: { name: string; approverId?: string | null }) {
  await assertApprovers(companyId, input.approverId ? [input.approverId] : []);
  try {
    if (id) {
      await ownDepartment(companyId, id);
      await db().update(D).set({ name: input.name, approverId: input.approverId ?? null, updatedAt: new Date() }).where(eq(D.id, id));
    } else {
      [{ id }] = await db().insert(D).values({ companyId, name: input.name, approverId: input.approverId ?? null }).returning({ id: D.id });
    }
  } catch (e) {
    uniqueName(e, 'A department with this name');
  }
  return (await listDepartments(companyId)).find((d) => d.id === id)!;
}

/** Deleting a department leaves its employees without one. */
export async function deleteDepartment(companyId: string, id: string) {
  await ownDepartment(companyId, id);
  await db().delete(D).where(eq(D.id, id));
}

// ---------------------------------------------------------------- cost centres

export async function listCostCentres(companyId: string): Promise<CostCentreView[]> {
  const rows = await db().select().from(CC).where(eq(CC.companyId, companyId)).orderBy(asc(CC.code));
  return rows.map((c) => ({ id: c.id, code: c.code, name: c.name, active: c.active }));
}

export async function ownCostCentre(companyId: string, id: string) {
  const [c] = await db().select().from(CC).where(and(eq(CC.id, id), eq(CC.companyId, companyId)));
  if (!c) throw new AppError('NOT_FOUND', 'Cost centre not found');
  return c;
}

/** Cost centres are switched off, not deleted, so past trips and invoices keep them. */
export async function saveCostCentre(companyId: string, id: string | null, input: { code: string; name: string; active?: boolean }) {
  const values = { code: input.code.toUpperCase(), name: input.name, active: input.active ?? true };
  try {
    if (id) {
      await ownCostCentre(companyId, id);
      await db().update(CC).set({ ...values, updatedAt: new Date() }).where(eq(CC.id, id));
    } else {
      [{ id }] = await db().insert(CC).values({ companyId, ...values }).returning({ id: CC.id });
    }
  } catch (e) {
    uniqueName(e, 'A cost centre with this code');
  }
  return (await listCostCentres(companyId)).find((c) => c.id === id)!;
}

// ---------------------------------------------------------------- settings

export async function settingsRow(companyId: string) {
  const [s] = await db().select().from(S).where(eq(S.companyId, companyId));
  return s ?? { companyId, purposes: [] as string[], requirePurpose: true, requireCostCentre: false, defaultPolicyId: null, approvalLevels: [] as { level: number; approverIds: string[] }[], paymentTermsDays: 15, updatedAt: new Date() };
}

export async function getSettings(companyId: string): Promise<CorporateSettingsView> {
  const s = await settingsRow(companyId);
  const ids = [...new Set(s.approvalLevels.flatMap((l) => l.approverIds))];
  const names = ids.length ? await db().select({ id: U.id, name: U.fullName }).from(U).where(inArray(U.id, ids)) : [];
  return {
    purposes: s.purposes,
    requirePurpose: s.requirePurpose,
    requireCostCentre: s.requireCostCentre,
    defaultPolicyId: s.defaultPolicyId,
    approvalLevels: s.approvalLevels.map((l) => ({ level: l.level, approvers: l.approverIds.map((id) => ({ id, name: names.find((n) => n.id === id)?.name ?? '' })) })),
    paymentTermsDays: s.paymentTermsDays,
  };
}

export interface SettingsInput {
  purposes: string[];
  requirePurpose: boolean;
  requireCostCentre: boolean;
  defaultPolicyId: string | null;
  approvalLevels: string[][];
  paymentTermsDays: number;
}

export async function saveSettings(companyId: string, input: SettingsInput): Promise<CorporateSettingsView> {
  if (input.defaultPolicyId) await ownPolicy(companyId, input.defaultPolicyId);
  const levels = input.approvalLevels.filter((l) => l.length);
  for (const l of levels) await assertApprovers(companyId, l);
  const purposes = [...new Set(input.purposes.map((p) => p.trim()).filter(Boolean))];
  const values = {
    purposes,
    requirePurpose: input.requirePurpose,
    requireCostCentre: input.requireCostCentre,
    defaultPolicyId: input.defaultPolicyId,
    approvalLevels: levels.map((approverIds, i) => ({ level: i + 1, approverIds: [...new Set(approverIds)] })),
    paymentTermsDays: input.paymentTermsDays,
  };
  await db()
    .insert(S)
    .values({ companyId, ...values })
    .onConflictDoUpdate({ target: S.companyId, set: { ...values, updatedAt: new Date() } });
  return getSettings(companyId);
}

/** The company's users who can approve trips, for choosing approvers. */
export async function approverCandidates(companyId: string) {
  const users = await db()
    .select({ id: U.id, name: U.fullName, email: U.email })
    .from(U)
    .where(and(eq(U.agencyId, companyId), eq(U.isActive, true), isNull(U.deletedAt)))
    .orderBy(asc(U.fullName));
  const out: typeof users = [];
  for (const u of users) if ((await resolveAgencyUser(u.id)).permissions.has('b2b.trip.approve')) out.push(u);
  return out;
}

// ---------------------------------------------------------------- policies

type PolicyRow = typeof P.$inferSelect;

export async function ownPolicy(companyId: string, id: string): Promise<PolicyRow> {
  const [p] = await db().select().from(P).where(and(eq(P.id, id), eq(P.companyId, companyId), isNull(P.deletedAt)));
  if (!p) throw new AppError('NOT_FOUND', 'Travel policy not found');
  return p;
}

export function policyRules(p: PolicyRow): Required<Omit<TravelPolicyInput, 'description'>> {
  return {
    name: p.name,
    products: p.products as TravelPolicyView['products'],
    maxCabin: (p.maxCabin as TravelPolicyView['maxCabin']) ?? null,
    maxHotelStars: p.maxHotelStars ?? null,
    priceCaps: p.priceCaps ?? {},
    minLeadDays: p.minLeadDays ?? null,
  };
}

export async function listPolicies(companyId: string): Promise<TravelPolicyView[]> {
  const s = await settingsRow(companyId);
  const rows = await db()
    /* Employees without their own policy follow the default, so they count towards it. */
    .select({ p: P, employees: sql<number>`(select count(*)::int from corporate_employees e where e.company_id = "corporate_policies"."company_id" and e.active and (e.policy_id = "corporate_policies"."id" or (e.policy_id is null and "corporate_policies"."id" = ${s.defaultPolicyId})))` })
    .from(P)
    .where(and(eq(P.companyId, companyId), isNull(P.deletedAt)))
    .orderBy(asc(P.name));
  return rows.map(({ p, employees }) => ({ ...policyRules(p), id: p.id, description: p.description, isDefault: s.defaultPolicyId === p.id, employees, updatedAt: p.updatedAt.toISOString() }));
}

function policyValues(input: TravelPolicyInput) {
  const products = [...new Set(input.products)].filter((c) => OFFERING_CODES.includes(c));
  if (!products.length) throw new AppError('VALIDATION_ERROR', 'Allow at least one product');
  const priceCaps = Object.fromEntries(Object.entries(input.priceCaps ?? {}).filter(([k, v]) => (POLICY_CAP_PRODUCTS as readonly string[]).includes(k) && typeof v === 'number' && v > 0)) as Record<string, number>;
  return { name: input.name, description: input.description || null, products, maxCabin: input.maxCabin ?? null, maxHotelStars: input.maxHotelStars ?? null, priceCaps, minLeadDays: input.minLeadDays ?? null };
}

export async function savePolicy(companyId: string, id: string | null, input: TravelPolicyInput): Promise<TravelPolicyView> {
  const values = policyValues(input);
  if (id) {
    await ownPolicy(companyId, id);
    await db().update(P).set({ ...values, updatedAt: new Date() }).where(eq(P.id, id));
  } else {
    [{ id }] = await db().insert(P).values({ companyId, ...values }).returning({ id: P.id });
    // The first policy becomes the default, so every employee has one.
    const s = await settingsRow(companyId);
    if (!s.defaultPolicyId) await db().insert(S).values({ companyId, defaultPolicyId: id }).onConflictDoUpdate({ target: S.companyId, set: { defaultPolicyId: id, updatedAt: new Date() } });
  }
  return (await listPolicies(companyId)).find((p) => p.id === id)!;
}

/** A policy in use (the default, or employees' own) can't be removed. Past trips keep their record of it. */
export async function deletePolicy(companyId: string, id: string) {
  const p = await ownPolicy(companyId, id);
  const s = await settingsRow(companyId);
  if (s.defaultPolicyId === p.id) throw new AppError('CONFLICT', 'This is the default policy. Choose another default first.');
  const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(E).where(and(eq(E.policyId, p.id), eq(E.active, true)));
  if (n) throw new AppError('CONFLICT', `${n} employee(s) are on this policy. Move them to another policy first.`);
  await db().update(P).set({ deletedAt: new Date() }).where(eq(P.id, p.id));
}

// ---------------------------------------------------------------- employees

type EmployeeRow = typeof E.$inferSelect;
const docContext = (companyId: string, employeeId: string) => `corporate-employee-document:${companyId}:${employeeId}`;
const normaliseNumber = (n: string) => n.replace(/[\s-]/g, '').toUpperCase();

export async function employeeViews(companyId: string, rows: EmployeeRow[]): Promise<EmployeeView[]> {
  const [depts, ccs, policies, s] = await Promise.all([
    db().select({ id: D.id, name: D.name }).from(D).where(eq(D.companyId, companyId)),
    db().select().from(CC).where(eq(CC.companyId, companyId)),
    db().select({ id: P.id, name: P.name }).from(P).where(eq(P.companyId, companyId)),
    settingsRow(companyId),
  ]);
  return rows.map((e) => {
    const dep = depts.find((d) => d.id === e.departmentId);
    const cc = ccs.find((c) => c.id === e.costCentreId);
    const policyId = e.policyId ?? s.defaultPolicyId;
    const pol = policies.find((p) => p.id === policyId);
    return {
      id: e.id,
      employeeCode: e.employeeCode,
      title: e.title,
      firstName: e.firstName,
      lastName: e.lastName,
      fullName: `${e.firstName} ${e.lastName}`,
      gender: e.gender as EmployeeView['gender'],
      dateOfBirth: e.dateOfBirth,
      nationality: e.nationality,
      email: e.email,
      phone: e.phone,
      department: dep ? { id: dep.id, name: dep.name } : null,
      costCentre: cc ? { id: cc.id, code: cc.code, name: cc.name } : null,
      policy: pol ? { id: pol.id, name: pol.name, own: !!e.policyId } : null,
      document: e.documentType && e.documentNumberLast4 ? { type: e.documentType as EmployeeDocumentType, last4: e.documentNumberLast4, country: e.documentCountry, expiry: e.documentExpiry } : null,
      active: e.active,
      lastTravelledAt: iso(e.lastTravelledAt),
    };
  });
}

export async function listEmployees(companyId: string, f: { q?: string; departmentId?: string; active?: boolean } = {}): Promise<EmployeeView[]> {
  const where: (SQL | undefined)[] = [eq(E.companyId, companyId)];
  if (f.q) {
    const t = `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(E.firstName, t), ilike(E.lastName, t), ilike(E.employeeCode, t), ilike(E.email, t), ilike(sql`${E.firstName} || ' ' || ${E.lastName}`, t)));
  }
  if (f.departmentId) where.push(eq(E.departmentId, f.departmentId));
  if (f.active !== undefined) where.push(eq(E.active, f.active));
  const rows = await db().select().from(E).where(and(...where)).orderBy(asc(E.lastName), asc(E.firstName)).limit(500);
  return employeeViews(companyId, rows);
}

export async function ownEmployee(companyId: string, id: string): Promise<EmployeeRow> {
  const [e] = await db().select().from(E).where(and(eq(E.id, id), eq(E.companyId, companyId)));
  if (!e) throw new AppError('NOT_FOUND', 'Employee not found');
  return e;
}

export async function getEmployee(companyId: string, id: string): Promise<EmployeeView> {
  return (await employeeViews(companyId, [await ownEmployee(companyId, id)]))[0];
}

async function checkLinks(companyId: string, input: EmployeeInput) {
  if (input.departmentId) await ownDepartment(companyId, input.departmentId);
  if (input.costCentreId) await ownCostCentre(companyId, input.costCentreId);
  if (input.policyId) await ownPolicy(companyId, input.policyId);
}

function employeeValues(input: EmployeeInput) {
  return {
    employeeCode: input.employeeCode || null,
    title: input.title,
    firstName: input.firstName,
    lastName: input.lastName,
    gender: input.gender,
    dateOfBirth: input.dateOfBirth || null,
    nationality: input.nationality.toUpperCase(),
    email: input.email ? input.email.toLowerCase() : null,
    phone: input.phone || null,
    departmentId: input.departmentId || null,
    costCentreId: input.costCentreId || null,
    policyId: input.policyId || null,
    documentType: input.documentType || null,
    documentCountry: input.documentType ? (input.documentCountry?.toUpperCase() ?? null) : null,
    documentExpiry: input.documentType ? input.documentExpiry || null : null,
    ...(input.active !== undefined ? { active: input.active } : {}),
  };
}

/** The document number is write-only: sent to set or change it, left out to keep it, cleared with the type. */
function sealed(companyId: string, id: string, input: EmployeeInput) {
  if (!input.documentType) return { documentNumberEncrypted: null, documentNumberLast4: null };
  if (!input.documentNumber) return {};
  const n = normaliseNumber(input.documentNumber);
  return { documentNumberEncrypted: personalDataBox().seal(n, docContext(companyId, id)).encrypted, documentNumberLast4: n.slice(-4) };
}

const duplicateCode = (e: unknown): never => uniqueName(e, 'An employee with this employee code');

export async function createEmployee(companyId: string, input: EmployeeInput): Promise<EmployeeView> {
  await checkLinks(companyId, input);
  if (input.documentType && !input.documentNumber) throw new AppError('VALIDATION_ERROR', 'Enter the document number');
  const id = crypto.randomUUID();
  try {
    await db().insert(E).values({ id, companyId, ...employeeValues(input), ...sealed(companyId, id, input) });
  } catch (e) {
    duplicateCode(e);
  }
  return getEmployee(companyId, id);
}

export async function updateEmployee(companyId: string, id: string, input: EmployeeInput): Promise<EmployeeView> {
  const cur = await ownEmployee(companyId, id);
  await checkLinks(companyId, input);
  if (input.documentType && !input.documentNumber && !cur.documentNumberEncrypted) throw new AppError('VALIDATION_ERROR', 'Enter the document number');
  try {
    await db().update(E).set({ ...employeeValues(input), ...sealed(companyId, id, input), updatedAt: new Date() }).where(eq(E.id, id));
  } catch (e) {
    duplicateCode(e);
  }
  return getEmployee(companyId, id);
}

/** The full ID number, for the user who asks (the route audits it). */
export async function revealEmployeeDocument(companyId: string, id: string) {
  const e = await ownEmployee(companyId, id);
  if (!e.documentNumberEncrypted) throw new AppError('NOT_FOUND', 'No document number saved');
  return { type: e.documentType as EmployeeDocumentType, number: personalDataBox().open(e.documentNumberEncrypted, docContext(companyId, e.id)) };
}

/** Key rotation (run at boot), as for agency travellers: re-encrypt numbers sealed with an older key. */
export async function rotateEmployeeDocuments(): Promise<number> {
  const b = personalDataBox();
  const current = b.currentKeyId;
  if (!current) return 0;
  const rows = await db()
    .select({ id: E.id, companyId: E.companyId, sealed: E.documentNumberEncrypted })
    .from(E)
    .where(sql`${E.documentNumberEncrypted} is not null and split_part(${E.documentNumberEncrypted}, '.', 2) <> ${current}`);
  let done = 0;
  for (const r of rows) {
    try {
      const plain = b.open(r.sealed!, docContext(r.companyId, r.id));
      await db().update(E).set({ documentNumberEncrypted: b.seal(plain, docContext(r.companyId, r.id)).encrypted }).where(eq(E.id, r.id));
      done++;
    } catch (e) {
      logger.error({ err: e, employeeId: r.id }, 'Could not re-encrypt an employee ID number (is AGENCY_DATA_KEY_PREVIOUS set?)');
    }
  }
  if (done) logger.info({ count: done }, 'Re-encrypted employee ID numbers with the current key');
  return done;
}
