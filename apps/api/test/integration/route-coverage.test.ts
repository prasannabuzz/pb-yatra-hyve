/**
 * Route coverage (3.7): every staff route checks a permission, and every staff write route writes an audit
 * entry. The test walks the Express router of the real app, so a new route is checked the moment it is
 * added. A route that legitimately skips a rule must be listed below with the reason.
 *
 * - Guards: `requirePermission(...)` and the CMS `requireCap`/`requireArea` tag themselves with
 *   `permissions`; a route is also guarded when its handler checks in code (CMS area rules, `decide()`).
 * - Audit: the handler calls `audit(...)`/`cmsAudit(...)`, or goes through `requestOrExecute(...)` (the
 *   maker-checker path, which audits the request, and whose action handlers audit the execution).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import express, { Router } from 'express';
import { asyncHandler, audit } from '../../src/core/http';
import { requirePermission } from '../../src/modules/identity/staff-auth';
import { createHarness } from '../support/harness';

type Route = { method: string; path: string; guards: string[]; source: string };

const STAFF_PREFIXES = ['/api/admin/', '/api/cms/admin/'];

/** Staff routes that need no permission, and why. */
const UNGUARDED: Record<string, string> = {
  'POST /api/admin/auth/login': 'sign-in',
  'POST /api/admin/auth/logout': 'sign-out only clears the cookie',
  'GET /api/admin/auth/me': 'the signed-in person (needs ops.access)',
  'POST /api/cms/admin/auth/login': 'sign-in',
  'POST /api/cms/admin/auth/logout': 'sign-out only clears the cookie',
  'POST /api/cms/admin/auth/password': 'changing your own password (needs the current one)',
  'POST /api/cms/admin/preview/token': 'any CMS user may preview the site; the token is read-only',
};

/** Routes whose permission check happens in the function they call: [function, what it checks]. */
const GUARDED_IN_SERVICE: Record<string, [string, string]> = {
  'POST /api/admin/approvals/:id/approve': ['decide', 'approval.decide plus the action’s own permission; not your own request'],
  'POST /api/admin/approvals/:id/reject': ['decide', 'approval.decide plus the action’s own permission; not your own request'],
  'POST /api/admin/approvals/:id/cancel': ['cancelRequest', 'only the person who asked'],
  'POST /api/cms/admin/entries': ['createEntry', 'the content type’s area'],
  'POST /api/cms/admin/entries/reorder': ['reorderEntries', 'assertCanEdit on every item'],
  'PATCH /api/cms/admin/entries/:id': ['updateEntry', 'assertCanEdit (area, own-only)'],
  'DELETE /api/cms/admin/entries/:id': ['softDeleteEntry', 'assertCanEdit; publish capability for live content'],
  'POST /api/cms/admin/entries/:id/restore': ['restoreEntry', 'assertCanEdit'],
  'POST /api/cms/admin/entries/:id/:action': ['transitionEntry', 'approve/publish capabilities per transition'],
};

/** Staff write routes that audit in the function they call: [function, the audit action]. */
const AUDITED_IN_SERVICE: Record<string, [string, string]> = {
  'POST /api/admin/auth/login': ['staffLogin', 'staff.login / staff.login_failed'],
  'POST /api/cms/admin/auth/login': ['staffLogin', 'staff.login / staff.login_failed'],
  'POST /api/admin/pricing/rules': ['createRule', 'pricing.rule.create'],
  'PUT /api/admin/products/:code': ['setProductSwitch', 'product.switch'],
  'POST /api/admin/markets': ['createMarket', 'market.create'],
  'PUT /api/admin/markets/:code': ['updateMarket', 'market.update'],
  'PUT /api/admin/esim/packages/:id/visibility': ['setPackageHidden', 'esim.package.hide / esim.package.show'],
  'PUT /api/admin/pricing/rules/:id': ['updateRule', 'pricing.rule.update'],
  'DELETE /api/admin/pricing/rules/:id': ['deleteDraft', 'pricing.rule.delete'],
  'POST /api/admin/pricing/rules/:id/duplicate': ['duplicateRule', 'pricing.rule.create (via createRule)'],
  'POST /api/admin/pricing/rules/:id/publish': ['requestRuleDecision', 'approval.request, then pricing.rule.publish'],
  'POST /api/admin/pricing/rules/:id/retire': ['requestRuleDecision', 'approval.request, then pricing.rule.retire'],
  'POST /api/admin/approvals/:id/approve': ['decide', 'approval.approve, then the action’s own entry'],
  'POST /api/admin/approvals/:id/reject': ['decide', 'approval.reject'],
  'POST /api/admin/approvals/:id/cancel': ['cancelRequest', 'approval.cancel'],
  'POST /api/cms/admin/entries': ['createEntry', 'cms.entry.create'],
  'POST /api/cms/admin/entries/reorder': ['reorderEntries', 'cms.entry.reorder'],
  'PATCH /api/cms/admin/entries/:id': ['updateEntry', 'cms.entry.save'],
  'DELETE /api/cms/admin/entries/:id': ['softDeleteEntry', 'cms.entry.delete'],
  'POST /api/cms/admin/entries/:id/restore': ['restoreEntry', 'cms.entry.restore'],
  'POST /api/cms/admin/entries/:id/:action': ['transitionEntry', 'cms.entry.<transition>'],
  'PATCH /api/cms/admin/seo/:id': ['updateEntry', 'cms.entry.save'],
};

/** Write routes that change nothing, so there is nothing to audit. */
const READ_ONLY_WRITES: Record<string, string> = {
  'POST /api/admin/auth/logout': 'clears the session cookie only',
  'POST /api/cms/admin/auth/logout': 'clears the session cookie only',
  'POST /api/admin/pricing/preview': 'prices a sample search; stores nothing',
  'POST /api/admin/notifications/templates/:id/preview': 'renders a template; stores nothing',
  'POST /api/cms/admin/campaigns/preview': 'renders a campaign email; stores nothing',
};

/** App access alone (signed in to that app) is not a permission check for a write. */
const APP_ACCESS = new Set(['cms.access']);
const IN_HANDLER_CHECK = /\b(hasCap|hasArea|canEditEntry|assertCanEdit)\)?\(|permissions\.has\(/;
const AUDIT_CALL = /\b(audit|cmsAudit|requestOrExecute)\)?\(/;
const calls = (source: string, fn: string) => new RegExp(`\\b${fn}\\)?\\(`).test(source);

let routes: Route[] = [];

beforeAll(async () => {
  const h = await createHarness();
  const app = h.app as unknown as { router: { stack: Layer[] } };
  routes = [];
  walk(app.router.stack, '', []);
}, 60_000);

interface Layer {
  route?: { path: string; methods: Record<string, boolean>; stack: Layer[] };
  handle: ((...a: unknown[]) => unknown) & { stack?: Layer[]; permissions?: string[]; handler?: unknown };
  rawPath?: unknown;
}

function walk(stack: Layer[], prefix: string, inherited: string[]) {
  const guards = [...inherited];
  for (const l of stack) {
    if (l.route) {
      const own = l.route.stack.flatMap((x) => x.handle.permissions ?? []);
      const source = l.route.stack.map((x) => String(x.handle.handler ?? x.handle)).join('\n');
      for (const m of Object.keys(l.route.methods)) {
        if (m === '_all') continue;
        routes.push({ method: m.toUpperCase(), path: (prefix + l.route.path).replace(/\/{2,}/g, '/'), guards: [...guards, ...own], source });
      }
    } else if (l.handle.stack) {
      walk(l.handle.stack, prefix + (typeof l.rawPath === 'string' ? l.rawPath : ''), guards);
    } else if (l.handle.permissions) {
      // Router-level guard (r.use(requirePermission(...))): applies to the routes after it.
      guards.push(...l.handle.permissions);
    }
  }
}

const key = (r: Route) => `${r.method} ${r.path}`;
const staff = () => routes.filter((r) => STAFF_PREFIXES.some((p) => r.path.startsWith(p)) && r.method !== 'HEAD');
const writes = () => staff().filter((r) => r.method !== 'GET');

describe('staff route coverage (3.7)', () => {
  it('finds the staff routes', () => {
    expect(staff().length).toBeGreaterThan(150);
    expect(writes().length).toBeGreaterThan(80);
  });

  it('every staff route checks a permission', () => {
    const guarded = (r: Route) => {
      const real = r.guards.filter((g) => !APP_ACCESS.has(g));
      if (real.length || IN_HANDLER_CHECK.test(r.source) || UNGUARDED[key(r)] || GUARDED_IN_SERVICE[key(r)]) return true;
      // Reads in the CMS are open to every CMS user; writes need a capability or area check.
      return r.method === 'GET' && r.guards.includes('cms.access');
    };
    expect(staff().filter((r) => !guarded(r)).map(key), 'Add requirePermission(...) to these routes, or list them with the reason').toEqual([]);
  });

  it('every staff write route writes an audit entry', () => {
    const missing = writes()
      .filter((r) => !AUDIT_CALL.test(r.source) && !AUDITED_IN_SERVICE[key(r)] && !READ_ONLY_WRITES[key(r)])
      .map(key);
    expect(missing, 'Call audit(...) in these handlers, or list them in AUDITED_IN_SERVICE / READ_ONLY_WRITES with the reason').toEqual([]);
  });

  it('routes exempted to a service really call it', () => {
    const wrong = [...Object.entries(GUARDED_IN_SERVICE), ...Object.entries(AUDITED_IN_SERVICE)]
      .filter(([k, [fn]]) => !calls(routes.find((x) => key(x) === k)?.source ?? '', fn))
      .map(([k, [fn]]) => `${k} → ${fn}`);
    expect(wrong).toEqual([]);
  });

  it('the walk itself catches a missing guard or audit', () => {
    const r = Router();
    r.post('/ok', requirePermission('booking.view'), asyncHandler(async (req, res) => { await audit(req, 'x'); res.end(); }));
    r.post('/open', asyncHandler(async (_req, res) => { res.end(); }));
    const app = express();
    app.use('/api/admin/t', r);
    const saved = routes;
    routes = [];
    walk((app as unknown as { router: { stack: Layer[] } }).router.stack, '', []);
    const found = routes.map((x) => [key(x), x.guards.length > 0, AUDIT_CALL.test(x.source)]);
    routes = saved;
    expect(found).toEqual([
      ['POST /api/admin/t/ok', true, true],
      ['POST /api/admin/t/open', false, false],
    ]);
  });

  it('the exemption lists name only routes that exist', () => {
    const all = new Set(routes.map(key));
    const listed = [UNGUARDED, GUARDED_IN_SERVICE, AUDITED_IN_SERVICE, READ_ONLY_WRITES].flatMap((m) => Object.keys(m));
    expect(listed.filter((k) => !all.has(k))).toEqual([]);
  });
});
