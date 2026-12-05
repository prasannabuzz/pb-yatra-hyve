/**
 * Supplier management (3.4): profile and verification, contacts, commission agreements, settlement terms
 * and route availability. Integration settings (credentials, rate limit, health) stay in SupplierManager.
 *
 * Verification is enforced: a suspended supplier is switched off and can't be switched on, and a live
 * (production) supplier must be verified before it's switched on. Route pauses are enforced in search and
 * at booking (see SupplierRegistry.routePaused).
 */
import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import {
  agreementMismatches,
  agreementState,
  type SettlementTerms,
  type SupplierAgreement,
  type SupplierAgreementInput,
  type SupplierAvailability,
  type SupplierCommissionRule,
  type SupplierContact,
  type SupplierContactInput,
  type SupplierContactRole,
  type SupplierManagementView,
  type SupplierProfile,
  type SupplierRoute,
  type SupplierVerificationStatus,
} from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';

const DAY = 86_400_000;
const NPT = 5.75 * 3600_000;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const r2 = (n: number) => Math.round(n * 100) / 100;
const today = () => new Date(Date.now() + NPT).toISOString().slice(0, 10);

export async function supplierRow(code: string) {
  const [s] = await db().select().from(schema.suppliers).where(eq(schema.suppliers.code, code));
  if (!s) throw new AppError('NOT_FOUND', 'Supplier not found');
  return s;
}

/** Tell every API instance to reload supplier state (SupplierManager compares suppliers.updated_at). */
async function touch(supplierId: string, staffId: string) {
  await db().update(schema.suppliers).set({ updatedAt: new Date(), updatedBy: staffId }).where(eq(schema.suppliers.id, supplierId));
}

const staffName = sql<string | null>`(select s.full_name from staff_users s where s.id = ${schema.supplierProfiles.verifiedBy})`;

async function profileOf(supplierId: string): Promise<{ profile: SupplierProfile; terms: SettlementTerms }> {
  const [p] = await db()
    .select({ p: schema.supplierProfiles, verifiedByName: staffName, updatedByName: sql<string | null>`(select s.full_name from staff_users s where s.id = ${schema.supplierProfiles.updatedBy})` })
    .from(schema.supplierProfiles)
    .where(eq(schema.supplierProfiles.supplierId, supplierId));
  const x = p?.p;
  return {
    profile: {
      legalName: x?.legalName ?? null,
      tradeName: x?.tradeName ?? null,
      registrationNumber: x?.registrationNumber ?? null,
      taxNumber: x?.taxNumber ?? null,
      country: x?.country ?? 'NP',
      address: x?.address ?? null,
      website: x?.website ?? null,
      notes: x?.notes ?? null,
      verification: { status: (x?.verificationStatus as SupplierVerificationStatus) ?? 'PENDING', note: x?.verificationNote ?? null, byName: p?.verifiedByName ?? null, at: iso(x?.verifiedAt) },
      updatedAt: iso(x?.updatedAt),
      updatedByName: p?.updatedByName ?? null,
    },
    terms: {
      model: (x?.settlementModel as SettlementTerms['model']) ?? null,
      cycle: (x?.settlementCycle as SettlementTerms['cycle']) ?? null,
      paymentTermsDays: x?.paymentTermsDays ?? null,
      creditLimit: x?.creditLimit ?? null,
      notes: x?.settlementNotes ?? null,
      currency: x?.settlementCurrency ?? 'NPR',
    },
  };
}

async function contactsOf(supplierId: string): Promise<SupplierContact[]> {
  const rows = await db()
    .select()
    .from(schema.supplierContacts)
    .where(eq(schema.supplierContacts.supplierId, supplierId))
    .orderBy(desc(schema.supplierContacts.isPrimary), asc(schema.supplierContacts.role), asc(schema.supplierContacts.name));
  return rows.map((c) => ({ id: c.id, name: c.name, role: c.role as SupplierContactRole, email: c.email, phone: c.phone, isPrimary: c.isPrimary }));
}

async function commissionRulesOf(code: string): Promise<SupplierCommissionRule[]> {
  const now = new Date();
  const R = schema.pricingRules;
  const rows = await db()
    .select()
    .from(R)
    .where(and(eq(R.kind, 'SUPPLIER_COMMISSION'), eq(R.status, 'ACTIVE'), eq(R.supplierCode, code), sql`(${R.validFrom} is null or ${R.validFrom} <= ${now})`, sql`(${R.validTo} is null or ${R.validTo} > ${now})`))
    .orderBy(desc(R.priority));
  return rows.map((r) => ({ id: r.id, name: r.name, calc: r.calc as 'FIXED' | 'PERCENT', value: r.value, maxAmount: r.maxAmount, paxType: r.paxType }));
}

async function agreementsOf(supplierId: string, rules: SupplierCommissionRule[]): Promise<SupplierAgreement[]> {
  const A = schema.supplierAgreements;
  const rows = await db()
    .select({ a: A, createdByName: schema.staffUsers.fullName })
    .from(A)
    .innerJoin(schema.staffUsers, eq(schema.staffUsers.id, A.createdBy))
    .where(eq(A.supplierId, supplierId))
    .orderBy(desc(A.validFrom), desc(A.createdAt));
  const t = today();
  return rows.map(({ a, createdByName }) => {
    const base = { calc: a.calc as 'FIXED' | 'PERCENT', value: a.value, capPerPax: a.capPerPax, paxType: (a.paxType as 'ADULT' | 'CHILD' | null) ?? null };
    const state = agreementState({ validFrom: a.validFrom, validTo: a.validTo }, t);
    return {
      id: a.id,
      reference: a.reference,
      ...base,
      validFrom: a.validFrom,
      validTo: a.validTo,
      notes: a.notes,
      state,
      createdByName,
      createdAt: a.createdAt.toISOString(),
      mismatches: state === 'ACTIVE' ? agreementMismatches(base, rules) : [],
    };
  });
}

async function settlementOf(code: string, terms: SettlementTerms) {
  const [acc] = await db().select({ b: schema.ledgerAccounts.cachedBalance }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, `SUPPLIER_PAYABLE:${code}`));
  // Credit-normal account: postings to it are negative, so what we owe is the negated balance.
  const payable = r2(acc ? -Number(acc.b) : 0);
  const since = new Date(Date.now() - 30 * DAY);
  const [issued] = await db()
    .select({ n: sql<number>`coalesce(sum(${schema.bookings.netFareTotal}), 0)::float` })
    .from(schema.bookings)
    .where(and(eq(schema.bookings.provider, code), sql`exists (select 1 from booking_status_history h where h.booking_id = bookings.id and h.to_status = 'TICKETED' and h.created_at >= ${since})`));
  return {
    terms,
    payable,
    issued30d: r2(Number(issued.n)),
    creditUsed: terms.model === 'CREDIT' && terms.creditLimit ? Math.round((payable / terms.creditLimit) * 10_000) / 10_000 : null,
  };
}

/**
 * Routes this supplier sells, from what we've booked with it in the last 90 days (and, for bus operators,
 * the trips it returned to searches), with any pauses. Neither supplier API offers a route list.
 */
async function availabilityOf(ctx: AppContext, s: typeof schema.suppliers.$inferSelect): Promise<SupplierAvailability> {
  const since90 = new Date(Date.now() - 90 * DAY);
  const since30 = new Date(Date.now() - 30 * DAY);
  const B = schema.bookings;
  const routeExpr =
    s.productType === 'BUS'
      ? sql`(select t.origin || '-' || t.destination from booking_bus_trips t where t.booking_id = bookings.id)`
      : sql`(select g.origin || '-' || g.destination from booking_segments g where g.booking_id = bookings.id and g.direction = 'OUTBOUND' limit 1)`;
  const booked = await db()
    .select({ route: sql<string | null>`${routeExpr}`, n30: sql<number>`(count(*) filter (where ${B.createdAt} >= ${since30}))::int` })
    .from(B)
    .where(and(eq(B.provider, s.code), gte(B.createdAt, since90)))
    .groupBy(sql`1`);
  const offered =
    s.productType === 'BUS'
      ? await db()
          .selectDistinct({ origin: schema.busTrips.origin, destination: schema.busTrips.destination })
          .from(schema.busTrips)
          .where(and(eq(schema.busTrips.supplier, s.code), gte(schema.busTrips.createdAt, since90)))
      : [];
  const pauses = await db()
    .select({ p: schema.supplierRoutePauses, byName: schema.staffUsers.fullName })
    .from(schema.supplierRoutePauses)
    .innerJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.supplierRoutePauses.createdBy))
    .where(eq(schema.supplierRoutePauses.supplierId, s.id));

  const counts = new Map<string, number>();
  for (const b of booked) if (b.route) counts.set(b.route, Number(b.n30));
  for (const o of offered) if (!counts.has(`${o.origin}-${o.destination}`)) counts.set(`${o.origin}-${o.destination}`, 0);

  const codes = new Set<string>();
  for (const k of [...counts.keys(), ...pauses.map((p) => `${p.p.origin}-${p.p.destination}`)]) k.split('-').forEach((c) => codes.add(c));
  const names = new Map<string, string>();
  if (s.productType === 'BUS') {
    const adapter = ctx.buses.all().find((b) => b.code === s.code);
    if (adapter?.isConfigured()) for (const c of await adapter.listCities().catch(() => [])) names.set(c.code, c.name);
  } else if (codes.size) {
    for (const a of await db().select({ code: schema.airports.code, name: schema.airports.name, city: schema.airports.city }).from(schema.airports).where(inArray(schema.airports.code, [...codes]))) names.set(a.code, a.city ?? a.name);
  }

  const pauseOf = new Map(pauses.map(({ p, byName }) => [`${p.origin}-${p.destination}`, { id: p.id, reason: p.reason, byName, at: p.createdAt.toISOString() }]));
  const mk = (key: string, n: number): SupplierRoute => {
    const [origin, destination] = key.split('-');
    return { origin, destination, originName: names.get(origin) ?? null, destinationName: names.get(destination) ?? null, bookings30d: n, pause: pauseOf.get(key) ?? null };
  };
  const routes = [...counts.entries()].map(([k, n]) => mk(k, n)).sort((a, b) => b.bookings30d - a.bookings30d || `${a.origin}${a.destination}`.localeCompare(`${b.origin}${b.destination}`));
  const otherPauses = [...pauseOf.keys()].filter((k) => !counts.has(k)).map((k) => mk(k, 0));
  return { source: s.productType === 'BUS' ? 'supplier' : 'bookings', routes, otherPauses };
}

export async function managementView(ctx: AppContext, code: string): Promise<SupplierManagementView> {
  const s = await supplierRow(code);
  const [{ profile, terms }, contacts, rules] = await Promise.all([profileOf(s.id), contactsOf(s.id), commissionRulesOf(code)]);
  const [agreements, settlement, availability] = await Promise.all([agreementsOf(s.id, rules), settlementOf(code, terms), availabilityOf(ctx, s)]);
  return { code, profile, contacts, agreements, commissionRules: rules, settlement, availability };
}

/** One line per supplier for the list: verification, primary contact, open agreement issues and pauses. */
export async function managementSummaries() {
  const rows = await db()
    .select({
      code: schema.suppliers.code,
      verification: sql<string | null>`(select p.verification_status from supplier_profiles p where p.supplier_id = suppliers.id)`,
      legalName: sql<string | null>`(select p.legal_name from supplier_profiles p where p.supplier_id = suppliers.id)`,
      contacts: sql<number>`(select count(*) from supplier_contacts c where c.supplier_id = suppliers.id)::int`,
      pausedRoutes: sql<number>`(select count(*) from supplier_route_pauses r where r.supplier_id = suppliers.id)::int`,
      activeAgreements: sql<number>`(select count(*) from supplier_agreements a where a.supplier_id = suppliers.id and a.valid_from <= ${today()} and (a.valid_to is null or a.valid_to >= ${today()}))::int`,
    })
    .from(schema.suppliers);
  return Object.fromEntries(
    rows.map((r) => [r.code, { verification: (r.verification ?? 'PENDING') as SupplierVerificationStatus, legalName: r.legalName, contacts: Number(r.contacts), pausedRoutes: Number(r.pausedRoutes), activeAgreements: Number(r.activeAgreements) }]),
  );
}

async function upsertProfile(supplierId: string, set: Partial<typeof schema.supplierProfiles.$inferInsert>, staffId: string) {
  await db()
    .insert(schema.supplierProfiles)
    .values({ supplierId, ...set, updatedBy: staffId })
    .onConflictDoUpdate({ target: schema.supplierProfiles.supplierId, set: { ...set, updatedBy: staffId, updatedAt: new Date() } });
}

export type ProfilePatch = Partial<Pick<SupplierProfile, 'legalName' | 'tradeName' | 'registrationNumber' | 'taxNumber' | 'country' | 'address' | 'website' | 'notes'>>;

export async function updateProfile(code: string, patch: ProfilePatch, staffId: string) {
  const s = await supplierRow(code);
  await upsertProfile(s.id, patch, staffId);
  return Object.keys(patch);
}

export async function updateSettlement(code: string, patch: Partial<SettlementTerms>, staffId: string) {
  const s = await supplierRow(code);
  const set: Partial<typeof schema.supplierProfiles.$inferInsert> = {};
  if (patch.model !== undefined) set.settlementModel = patch.model;
  if (patch.cycle !== undefined) set.settlementCycle = patch.cycle;
  if (patch.paymentTermsDays !== undefined) set.paymentTermsDays = patch.paymentTermsDays;
  if (patch.creditLimit !== undefined) set.creditLimit = patch.creditLimit;
  if (patch.notes !== undefined) set.settlementNotes = patch.notes;
  if (patch.currency !== undefined) {
    // The payable's rupees were booked against the old currency: change it only once nothing is owed either way.
    const [acc] = await db().select({ balance: schema.ledgerAccounts.cachedBalance }).from(schema.ledgerAccounts).where(eq(schema.ledgerAccounts.code, `SUPPLIER_PAYABLE:${code}`));
    const [cur] = await db().select({ c: schema.supplierProfiles.settlementCurrency }).from(schema.supplierProfiles).where(eq(schema.supplierProfiles.supplierId, s.id));
    if ((cur?.c ?? 'NPR') !== patch.currency && acc && Math.abs(acc.balance) >= 0.005) {
      throw new AppError('CONFLICT', 'Settle what is owed to this supplier (or what it holds for us) before changing its currency');
    }
    set.settlementCurrency = patch.currency;
  }
  await upsertProfile(s.id, set, staffId);
}

/**
 * Verify, unverify or suspend. Verifying needs the legal name and a registration or tax number on file.
 * Suspending also switches the supplier off for new bookings; lifting a suspension leaves it off.
 */
export async function setVerification(ctx: AppContext, code: string, status: SupplierVerificationStatus, note: string | null, staffId: string) {
  const s = await supplierRow(code);
  const { profile } = await profileOf(s.id);
  const before = profile.verification.status;
  if (before === status) throw new AppError('CONFLICT', `This supplier is already ${status === 'VERIFIED' ? 'verified' : status === 'SUSPENDED' ? 'suspended' : 'unverified'}`);
  if (status === 'VERIFIED' && (!profile.legalName || !(profile.registrationNumber || profile.taxNumber))) {
    throw new AppError('VALIDATION_ERROR', 'Add the legal name and a registration or PAN/VAT number before verifying');
  }
  await upsertProfile(s.id, { verificationStatus: status, verificationNote: note, verifiedBy: staffId, verifiedAt: new Date() }, staffId);
  let disabled = false;
  if (status === 'SUSPENDED' && s.enabled) {
    await db().update(schema.suppliers).set({ enabled: false, updatedAt: new Date(), updatedBy: staffId }).where(eq(schema.suppliers.id, s.id));
    disabled = true;
  }
  await ctx.suppliers.load();
  return { before, disabled };
}

const contactValues = (c: SupplierContactInput) => ({ name: c.name, role: c.role, email: c.email ?? null, phone: c.phone ?? null, isPrimary: c.isPrimary ?? false });

/** Only one primary contact per supplier. */
async function clearPrimary(supplierId: string, except?: string) {
  await db()
    .update(schema.supplierContacts)
    .set({ isPrimary: false })
    .where(and(eq(schema.supplierContacts.supplierId, supplierId), except ? sql`${schema.supplierContacts.id} <> ${except}` : sql`true`));
}

export async function addContact(code: string, c: SupplierContactInput) {
  const s = await supplierRow(code);
  if (!c.email && !c.phone) throw new AppError('VALIDATION_ERROR', 'Give an email or a phone number');
  if (c.isPrimary) await clearPrimary(s.id);
  const [row] = await db().insert(schema.supplierContacts).values({ supplierId: s.id, ...contactValues(c) }).returning();
  return row.id;
}

async function contactRow(code: string, id: string) {
  const s = await supplierRow(code);
  const [c] = await db().select().from(schema.supplierContacts).where(and(eq(schema.supplierContacts.id, id), eq(schema.supplierContacts.supplierId, s.id)));
  if (!c) throw new AppError('NOT_FOUND', 'Contact not found');
  return { s, c };
}

export async function updateContact(code: string, id: string, patch: Partial<SupplierContactInput>) {
  const { s, c } = await contactRow(code, id);
  const next = { ...contactValues({ name: c.name, role: c.role as SupplierContactRole, email: c.email, phone: c.phone, isPrimary: c.isPrimary }), ...patch };
  if (!next.email && !next.phone) throw new AppError('VALIDATION_ERROR', 'Give an email or a phone number');
  if (patch.isPrimary) await clearPrimary(s.id, id);
  await db().update(schema.supplierContacts).set({ ...next, updatedAt: new Date() }).where(eq(schema.supplierContacts.id, id));
}

export async function deleteContact(code: string, id: string) {
  await contactRow(code, id);
  await db().delete(schema.supplierContacts).where(eq(schema.supplierContacts.id, id));
}

export async function addAgreement(code: string, a: SupplierAgreementInput, staffId: string) {
  const s = await supplierRow(code);
  if (a.calc === 'FIXED' && a.capPerPax != null) throw new AppError('VALIDATION_ERROR', 'A cap only applies to a percentage agreement');
  const [row] = await db()
    .insert(schema.supplierAgreements)
    .values({ supplierId: s.id, reference: a.reference, calc: a.calc, value: a.value, capPerPax: a.capPerPax ?? null, paxType: a.paxType ?? null, validFrom: a.validFrom, validTo: a.validTo ?? null, notes: a.notes ?? null, createdBy: staffId })
    .returning();
  return row.id;
}

/** Agreements are a record of the contract, so only the end date and notes change after they're entered. */
export async function updateAgreement(code: string, id: string, patch: { validTo?: string | null; notes?: string | null }) {
  const s = await supplierRow(code);
  const [a] = await db().select().from(schema.supplierAgreements).where(and(eq(schema.supplierAgreements.id, id), eq(schema.supplierAgreements.supplierId, s.id)));
  if (!a) throw new AppError('NOT_FOUND', 'Agreement not found');
  if (patch.validTo && patch.validTo < a.validFrom) throw new AppError('VALIDATION_ERROR', 'The end date must be on or after the start date');
  await db()
    .update(schema.supplierAgreements)
    .set({ ...(patch.validTo !== undefined ? { validTo: patch.validTo } : {}), ...(patch.notes !== undefined ? { notes: patch.notes } : {}), updatedAt: new Date() })
    .where(eq(schema.supplierAgreements.id, id));
}

export async function pauseRoute(ctx: AppContext, code: string, r: { origin: string; destination: string; reason: string }, staffId: string) {
  const s = await supplierRow(code);
  if (r.origin === r.destination) throw new AppError('VALIDATION_ERROR', 'Origin and destination must be different');
  const [row] = await db()
    .insert(schema.supplierRoutePauses)
    .values({ supplierId: s.id, origin: r.origin, destination: r.destination, reason: r.reason, createdBy: staffId })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new AppError('CONFLICT', `${r.origin}–${r.destination} is already paused`);
  await touch(s.id, staffId);
  await ctx.suppliers.load();
  return row.id;
}

export async function resumeRoute(ctx: AppContext, code: string, id: string, staffId: string) {
  const s = await supplierRow(code);
  const [row] = await db()
    .delete(schema.supplierRoutePauses)
    .where(and(eq(schema.supplierRoutePauses.id, id), eq(schema.supplierRoutePauses.supplierId, s.id)))
    .returning();
  if (!row) throw new AppError('NOT_FOUND', 'Pause not found');
  await touch(s.id, staffId);
  await ctx.suppliers.load();
  return row;
}
