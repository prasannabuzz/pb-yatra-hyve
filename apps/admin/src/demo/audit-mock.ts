/**
 * DEMO DATA — design preview only (/preview/admin): the audit log (3.7).
 *
 * Invented entries built from the demo staff and bookings. The real log is written by the API on every staff
 * change; here nothing is recorded.
 */
import { AUDIT_AREAS, AUDIT_EXPORT_LIMIT, auditArea, auditAreaLabel, toCsv, type AuditActorType, type AuditLogPage, type AuditLogRow } from '@yatrahyve/shared';
import { ApiError } from '../api';

type H = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;

export interface DemoAuditContext {
  staff: { id: string; fullName: string }[];
  bookings: () => { id: string; reference: string }[];
  tickets: () => { id: string; reference: string }[];
}

const NOW = Date.now();
const MIN = 60_000;
const nepalDay = (ms: number) => new Date(ms + 5.75 * 3600_000).toISOString().slice(0, 10);
const dayStart = (d: string) => Date.parse(`${d}T00:00:00+05:45`);
const ips = ['103.10.28.14', '27.34.65.201', '110.44.120.9'];

export function auditDemo(ctx: DemoAuditContext): { routes: [string, RegExp, H][] } {
  let rows: AuditLogRow[] | null = null;
  const all = () => (rows ??= seed());

  function seed(): AuditLogRow[] {
    const [lead, ops, fin, fin2, support] = ctx.staff;
    const bs = ctx.bookings();
    const ts = ctx.tickets();
    let n = 0;
    const out: AuditLogRow[] = [];
    const add = (minsAgo: number, who: { id: string; fullName: string } | AuditActorType, action: string, entity: { type: string; id: string; label?: string; path?: string } | null, metadata: Record<string, unknown> | null = null) => {
      const staff = typeof who === 'object';
      out.push({
        id: `demo-audit-${++n}`,
        at: new Date(NOW - minsAgo * MIN).toISOString(),
        actorType: staff ? 'staff' : who,
        actorId: staff ? who.id : null,
        actorName: staff ? who.fullName : null,
        action,
        entityType: entity?.type ?? null,
        entityId: entity?.id ?? null,
        entityLabel: entity?.label ?? null,
        entityPath: entity?.path ?? null,
        metadata,
        ip: staff || who === 'anonymous' ? ips[n % ips.length] : null,
      });
    };
    const bk = (i: number) => {
      const b = bs[i % bs.length];
      return { type: 'booking', id: b.id, label: b.reference, path: `/bookings/${b.reference}` };
    };
    const tk = (i: number) => {
      const t = ts[i % Math.max(1, ts.length)];
      return t ? { type: 'support_ticket', id: t.id, label: t.reference, path: `/support/${t.reference}` } : null;
    };
    // A few working days of history, newest first once sorted.
    for (let day = 0; day < 12; day++) {
      const base = day * 24 * 60;
      add(base + 20, lead, 'admin.login', null, { app: 'ops' });
      add(base + 45, ops, 'admin.login', null, { app: 'ops' });
      add(base + 60, ops, 'admin.booking.note', bk(day), { length: 84 });
      add(base + 75, support, 'support.ticket.reply', tk(day), { status: 'PENDING_CUSTOMER' });
      add(base + 90, ops, 'admin.cancellation.resolve', bk(day + 3), { approve: true, refundAmount: 4300 });
      add(base + 130, fin, 'admin.refund.approve', { type: 'refund', id: `demo-refund-${day}`, label: `Refund · ${bs[(day + 3) % bs.length].reference}`, path: `/bookings/${bs[(day + 3) % bs.length].reference}` }, { amount: 3870, requested: 4300 });
      add(base + 150, fin2, 'approval.request', { type: 'approval', id: `demo-approval-${day}` }, { action: 'refund.process', amount: 3870 });
      add(base + 160, fin, 'approval.approve', { type: 'approval', id: `demo-approval-${day}` }, { action: 'refund.process' });
      if (day % 2 === 0) add(base + 200, 'anonymous', 'admin.login_failed', null, { email: 'k***@yatrahyve.test', app: 'ops' });
      if (day % 3 === 0) add(base + 240, lead, 'supplier.health_check', { type: 'supplier', id: 'buddha-air', label: 'buddha-air', path: '/suppliers' }, { ok: true });
      if (day % 4 === 1) add(base + 300, lead, 'pricing.rule.update', { type: 'pricing_rule', id: `demo-rule-${day}` }, { name: 'Domestic flight service fee', version: 4 + day });
      if (day % 5 === 2) add(base + 330, lead, 'rbac.role.update', { type: 'role', id: 'demo-role-6' }, { added: ['support.supervise'], removed: [] });
      if (day % 3 === 1) add(base + 360, 'customer', 'booking.cancel', bk(day + 5));
      if (day === 4) add(base + 400, ops, 'support.ticket.escalate', tk(1), { from: 0, to: 1, reason: 'Customer chasing a refund' });
      if (day === 6) add(base + 420, lead, 'admin.report.export', { type: 'report', id: 'product' }, { from: nepalDay(NOW - 37 * 86400_000), to: nepalDay(NOW - 7 * 86400_000) });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }

  function filtered(q: URLSearchParams) {
    const to = q.get('to') ?? nepalDay(NOW);
    const from = q.get('from') ?? nepalDay(dayStart(to) - 29 * 86400_000);
    if (from > to) throw new ApiError(400, 'VALIDATION_ERROR', '"from" must be before "to"');
    const lo = dayStart(from);
    const hi = dayStart(to) + 86400_000;
    const inPeriod = all().filter((r) => Date.parse(r.at) >= lo && Date.parse(r.at) < hi);
    const term = q.get('q')?.toLowerCase();
    const list = inPeriod
      .filter((r) => !q.get('area') || auditArea(r.action) === q.get('area'))
      .filter((r) => !q.get('action') || r.action.startsWith(q.get('action')!))
      .filter((r) => !q.get('actorType') || r.actorType === q.get('actorType'))
      .filter((r) => !q.get('actorId') || r.actorId === q.get('actorId'))
      .filter((r) => !q.get('entityType') || r.entityType === q.get('entityType'))
      .filter((r) => !q.get('entityId') || r.entityId === q.get('entityId'))
      .filter((r) => !term || [r.action, r.entityId ?? '', r.ip ?? '', JSON.stringify(r.metadata ?? {})].some((x) => x.toLowerCase().includes(term)));
    return { from, to, inPeriod, list };
  }

  const routes: [string, RegExp, H][] = [
    [
      'GET',
      /^\/audit-logs$/,
      (_m, q): AuditLogPage => {
        const { from, to, inPeriod, list } = filtered(q);
        const page = Math.max(1, Number(q.get('page') ?? 1));
        const pageSize = Math.min(100, Number(q.get('pageSize') ?? 50));
        const count = <K extends string>(key: (r: AuditLogRow) => K | null) => {
          const m = new Map<K, number>();
          for (const r of inPeriod) {
            const k = key(r);
            if (k) m.set(k, (m.get(k) ?? 0) + 1);
          }
          return m;
        };
        return {
          from,
          to,
          total: list.length,
          page,
          pageSize,
          logs: list.slice((page - 1) * pageSize, page * pageSize),
          facets: {
            areas: [...count((r) => auditArea(r.action))].map(([area, c]) => ({ area, label: AUDIT_AREAS[area] ?? area, count: c })).sort((a, b) => a.label.localeCompare(b.label)),
            staff: [...count((r) => r.actorId)].map(([id, c]) => ({ id, name: ctx.staff.find((s) => s.id === id)?.fullName ?? 'Former staff', count: c })).sort((a, b) => a.name.localeCompare(b.name)),
            entityTypes: [...new Set(inPeriod.map((r) => r.entityType).filter((t): t is string => !!t))].sort(),
          },
        };
      },
    ],
    [
      'GET',
      /^\/audit-logs\/export$/,
      (_m, q) => {
        const { from, to, list } = filtered(q);
        const rows = list.slice(0, AUDIT_EXPORT_LIMIT);
        const csv = toCsv(
          ['Time (UTC)', 'Area', 'Action', 'Actor type', 'Actor', 'Actor ID', 'Record type', 'Record', 'Record ID', 'IP', 'Details'],
          rows.map((r) => [r.at, auditAreaLabel(r.action), r.action, r.actorType, r.actorName, r.actorId, r.entityType, r.entityLabel, r.entityId, r.ip, r.metadata ? JSON.stringify(r.metadata) : null]),
        );
        return { csv, filename: `yatrahyve-audit-${from}-to-${to}.csv` };
      },
    ],
  ];
  return { routes };
}
