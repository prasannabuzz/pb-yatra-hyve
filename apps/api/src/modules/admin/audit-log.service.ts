/**
 * Audit log viewer (3.7): filtered, paged reads of `audit_logs`, and a CSV export of the same filter.
 * The table is written by `audit()` / `cmsAudit()` and is never updated or deleted.
 */
import { and, desc, eq, gte, ilike, inArray, like, lt, or, sql, type SQL } from 'drizzle-orm';
import {
  AUDIT_AREAS,
  AUDIT_EXPORT_LIMIT,
  auditArea,
  auditAreaLabel,
  toCsv,
  type AuditActorType,
  type AuditLogPage,
  type AuditLogRow,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';

export interface AuditFilter {
  from: Date;
  to: Date;
  area?: string;
  action?: string;
  actorType?: AuditActorType;
  actorId?: string;
  entityType?: string;
  entityId?: string;
  q?: string;
}

const a = schema.auditLogs;
const like_ = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function where(f: AuditFilter): SQL {
  const w: SQL[] = [gte(a.createdAt, f.from), lt(a.createdAt, f.to)];
  if (f.area) w.push(like(a.action, `${like_(f.area)}.%`));
  if (f.action) w.push(like(a.action, `${like_(f.action)}%`));
  if (f.actorType) w.push(eq(a.actorType, f.actorType));
  if (f.actorId) w.push(eq(a.actorId, f.actorId));
  if (f.entityType) w.push(eq(a.entityType, f.entityType));
  if (f.entityId) w.push(eq(a.entityId, f.entityId));
  if (f.q) {
    const t = `%${like_(f.q)}%`;
    w.push(or(ilike(a.action, t), ilike(a.entityId, t), ilike(sql`${a.metadata}::text`, t), ilike(a.ip, t))!);
  }
  return and(...w)!;
}

export async function auditPage(f: AuditFilter, page: number, pageSize: number): Promise<Omit<AuditLogPage, 'from' | 'to'>> {
  const cond = where(f);
  const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(a).where(cond);
  const rows = await db().select().from(a).where(cond).orderBy(desc(a.createdAt), desc(a.id)).limit(pageSize).offset((page - 1) * pageSize);

  // Facets ignore the area/staff filters themselves, so the dropdowns keep every choice for the period.
  const period = and(gte(a.createdAt, f.from), lt(a.createdAt, f.to))!;
  const areaRows = await db()
    .select({ area: sql<string>`split_part(${a.action}, '.', 1)`, count: sql<number>`count(*)::int` })
    .from(a)
    .where(period)
    .groupBy(sql`1`);
  const staffRows = await db()
    .select({ id: a.actorId, count: sql<number>`count(*)::int` })
    .from(a)
    .where(and(period, eq(a.actorType, 'staff')))
    .groupBy(a.actorId);
  const typeRows = await db().selectDistinct({ t: a.entityType }).from(a).where(period);
  const names = await staffNames(staffRows.map((r) => r.id).filter((x): x is string => !!x));

  return {
    total,
    page,
    pageSize,
    logs: await toRows(rows),
    facets: {
      areas: areaRows
        .map((r) => ({ area: r.area, label: AUDIT_AREAS[r.area] ?? r.area, count: r.count }))
        .sort((x, y) => x.label.localeCompare(y.label)),
      staff: staffRows
        .filter((r) => r.id)
        .map((r) => ({ id: r.id!, name: names.get(r.id!) ?? 'Former staff', count: r.count }))
        .sort((x, y) => x.name.localeCompare(y.name)),
      entityTypes: typeRows.map((r) => r.t).filter((t): t is string => !!t).sort(),
    },
  };
}

/** CSV of the filtered log, newest first, up to AUDIT_EXPORT_LIMIT rows. `truncated` says whether it stopped early. */
export async function auditCsv(f: AuditFilter): Promise<{ csv: string; rows: number; truncated: boolean }> {
  const rows = await db().select().from(a).where(where(f)).orderBy(desc(a.createdAt), desc(a.id)).limit(AUDIT_EXPORT_LIMIT + 1);
  const truncated = rows.length > AUDIT_EXPORT_LIMIT;
  const out = await toRows(rows.slice(0, AUDIT_EXPORT_LIMIT));
  const csv = toCsv(
    ['Time (UTC)', 'Area', 'Action', 'Actor type', 'Actor', 'Actor ID', 'Record type', 'Record', 'Record ID', 'IP', 'Details'],
    out.map((r) => [r.at, auditAreaLabel(r.action), r.action, r.actorType, r.actorName, r.actorId, r.entityType, r.entityLabel, r.entityId, r.ip, r.metadata ? JSON.stringify(r.metadata) : null]),
  );
  return { csv, rows: out.length, truncated };
}

async function staffNames(ids: string[]) {
  const m = new Map<string, string>();
  if (!ids.length) return m;
  const uuids = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!uuids.length) return m;
  for (const s of await db().select({ id: schema.staffUsers.id, name: schema.staffUsers.fullName }).from(schema.staffUsers).where(inArray(schema.staffUsers.id, uuids))) m.set(s.id, s.name);
  return m;
}

const isUuid = (x: string | null): x is string => !!x && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);

/** Resolves readable names and Operations links for the records the page shows. */
async function toRows(rows: (typeof schema.auditLogs.$inferSelect)[]): Promise<AuditLogRow[]> {
  const ids = (type: string) => [...new Set(rows.filter((r) => r.entityType === type).map((r) => r.entityId).filter(isUuid))];
  const bookingRefs = new Map<string, string>();
  const ticketRefs = new Map<string, string>();
  const refundBookings = new Map<string, string>();
  const b = ids('booking');
  if (b.length) for (const x of await db().select({ id: schema.bookings.id, ref: schema.bookings.reference }).from(schema.bookings).where(inArray(schema.bookings.id, b))) bookingRefs.set(x.id, x.ref);
  const t = ids('support_ticket');
  if (t.length) for (const x of await db().select({ id: schema.supportTickets.id, ref: schema.supportTickets.reference }).from(schema.supportTickets).where(inArray(schema.supportTickets.id, t))) ticketRefs.set(x.id, x.ref);
  const rf = ids('refund');
  if (rf.length)
    for (const x of await db()
      .select({ id: schema.refunds.id, ref: schema.bookings.reference })
      .from(schema.refunds)
      .innerJoin(schema.bookings, eq(schema.bookings.id, schema.refunds.bookingId))
      .where(inArray(schema.refunds.id, rf)))
      refundBookings.set(x.id, x.ref);
  const names = await staffNames([...new Set(rows.filter((r) => r.actorType === 'staff' && r.actorId).map((r) => r.actorId!))]);

  return rows.map((r) => {
    const meta = (r.metadata ?? null) as Record<string, unknown> | null;
    let entityLabel: string | null = null;
    let entityPath: string | null = null;
    const id = r.entityId;
    switch (r.entityType) {
      case 'booking':
        entityLabel = (id && bookingRefs.get(id)) ?? null;
        entityPath = entityLabel ? `/bookings/${entityLabel}` : null;
        break;
      case 'support_ticket':
        entityLabel = (id && ticketRefs.get(id)) ?? null;
        entityPath = entityLabel ? `/support/${entityLabel}` : null;
        break;
      case 'refund':
        entityLabel = id && refundBookings.get(id) ? `Refund · ${refundBookings.get(id)}` : null;
        entityPath = id && refundBookings.get(id) ? `/bookings/${refundBookings.get(id)}` : null;
        break;
      case 'supplier':
        entityLabel = id;
        entityPath = id ? `/suppliers` : null;
        break;
      case 'customer':
        entityLabel = id;
        entityPath = id ? `/customers/${id}` : null;
        break;
      case 'staff_user':
        entityLabel = (id && names.get(id)) ?? null;
        break;
    }
    const metaName = typeof meta?.actorName === 'string' ? meta.actorName : null;
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      actorType: r.actorType as AuditActorType,
      actorId: r.actorId,
      actorName: r.actorType === 'staff' ? ((r.actorId && names.get(r.actorId)) ?? metaName) : metaName,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      entityLabel,
      entityPath,
      metadata: meta,
      ip: r.ip,
    };
  });
}

export { auditArea };
