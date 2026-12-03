/**
 * Audit log viewer (3.7). Every staff write writes one `audit_logs` row: who, what, which record, when and from
 * where. The viewer filters and exports them; nothing can edit or delete them.
 */

export const AUDIT_ACTOR_TYPES = ['staff', 'agency', 'customer', 'anonymous', 'system'] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];
export const AUDIT_ACTOR_LABELS: Record<AuditActorType, string> = {
  staff: 'Staff',
  agency: 'Agency user',
  customer: 'Customer',
  anonymous: 'Not signed in',
  system: 'System',
};

/** The part of the action before the first dot, e.g. `support` for `support.ticket.reply`. */
export const AUDIT_AREAS: Record<string, string> = {
  admin: 'Operations (bookings, refunds, sign-ins)',
  agency: 'Agencies',
  approval: 'Approvals',
  booking: 'Bookings (by customers)',
  bus: 'Buses',
  cms: 'Website content',
  customer: 'Customers',
  finance: 'Finance',
  jobs: 'Background jobs',
  notification: 'Notifications',
  payment: 'Payments',
  pricing: 'Pricing',
  rbac: 'Roles & permissions',
  staff: 'Staff sign-in & accounts',
  supplier: 'Suppliers',
  support: 'Support',
  audit: 'Audit log',
};
export const auditArea = (action: string) => action.split('.')[0];
export const auditAreaLabel = (action: string) => AUDIT_AREAS[auditArea(action)] ?? auditArea(action);

export interface AuditLogRow {
  id: string;
  at: string;
  actorType: AuditActorType;
  actorId: string | null;
  actorName: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  /** A readable name for the record, when we can resolve one (a booking or ticket reference, a supplier code). */
  entityLabel: string | null;
  /** Where the record lives in Operations, when it has a page. */
  entityPath: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
}

export interface AuditLogQuery {
  from?: string;
  to?: string;
  area?: string;
  action?: string;
  actorType?: AuditActorType;
  actorId?: string;
  entityType?: string;
  entityId?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface AuditLogPage {
  from: string;
  to: string;
  total: number;
  page: number;
  pageSize: number;
  logs: AuditLogRow[];
  /** For the filters: areas and staff with entries in the period, entity types seen. */
  facets: { areas: { area: string; label: string; count: number }[]; staff: { id: string; name: string; count: number }[]; entityTypes: string[] };
}

/** Exports stop at this many rows; narrow the filters for more. */
export const AUDIT_EXPORT_LIMIT = 50_000;
