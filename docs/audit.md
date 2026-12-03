# Audit trail

Milestone 3.7. The code:
- writing: `audit()` in `apps/api/src/core/http.ts` and `cmsAudit()` in `apps/api/src/modules/cms/cms-entries.service.ts`;
- reading: `apps/api/src/modules/admin/audit-log.service.ts` and the `/audit-logs` routes in `apps/api/src/routes/admin.routes.ts`;
- coverage test: `apps/api/test/integration/route-coverage.test.ts`;
- shared types: `packages/shared/src/audit.ts`;
- admin: `apps/admin/src/pages/Audit.tsx` (Operations → Access → Audit log).

## What is recorded

One `audit_logs` row per action:

| Column | Notes |
|---|---|
| `actor_type` | `staff`, `agency`, `customer`, `anonymous` (not signed in, e.g. a refused sign-in or a guest cancelling) or `system` |
| `actor_id` | Staff, agency user or customer id |
| `action` | `area.thing.verb`, e.g. `support.ticket.reply`. The part before the first dot is the *area* the viewer filters on |
| `entity_type`, `entity_id` | The record, e.g. `booking` + its id |
| `metadata` | What changed or why: amounts, notes' length (not their text), the masked email of a failed sign-in. Staff rows also carry `actorName` as it was at the time |
| `ip` | The caller's IP (behind a proxy, set `TRUST_PROXY`) |

Personal data is kept out: passwords and codes are never written, emails are masked, and note and message bodies
are stored only in their own tables.

**The table is append-only.** A `yh_forbid_change()` trigger (migration `0019_audit_log`) refuses every `UPDATE`
and `DELETE`, the same as the ledger and refund history. A retention policy, if one is ever needed, has to drop
the trigger in a migration that says so.

## Every staff action is permission-checked and audited

`route-coverage.test.ts` walks the real Express router and checks every route under `/api/admin/*` and
`/api/cms/admin/*`:

1. **Permission.** The route (or its router) uses `requirePermission(...)`, a CMS `requireCap` / `requireArea`,
   or checks in the handler (`hasArea`, `canEditEntry`, `permissions.has`). Signing in to an app (`ops.access`,
   `cms.access`) doesn't count for a write.
2. **Audit.** Every write (`POST`, `PUT`, `PATCH`, `DELETE`) calls `audit(...)` / `cmsAudit(...)`, or goes
   through `requestOrExecute(...)` (maker-checker), whose approval request and action handler both audit.

A route that legitimately skips a rule is listed in the test with the reason:
- *no permission needed*: sign-in, sign-out, "who am I", changing your own password, and CMS preview tokens;
- *checked in the service*: approval decisions (`decide()` needs `approval.decide` plus the action's own
  permission) and CMS entry writes (`assertCanEdit`). The test also checks that each such route calls the
  service it names;
- *audited in the service*: sign-in (`staffLogin`), pricing rules, approvals and CMS entries;
- *changes nothing*: sign-out, pricing preview and notification template preview.

A new staff route without a guard or an audit entry fails the test, and so does a listed route that no longer
exists. The test also checks itself against a small router with one guarded and one unguarded route.

Found and fixed when the test was added: the supplier health check (`POST /suppliers/:code/health-check`) wasn't
audited. It now writes `supplier.health_check`.

## Viewer

Operations → Access → **Audit log** (`/audit`), needing `audit.view` (Super Admin by default):
- filters: period (Nepal dates, default the last 30 days, at most 366), area, staff member, kind of actor,
  and a search across action, record id, details and IP. A link can also filter to one record
  (`entityType` + `entityId`);
- each row shows when, who, what (area and action), the record (linked to its page for bookings, support
  requests, refunds, customers and suppliers) and the IP. Clicking a row opens the full details, with
  *Everything by this person* and *Everything on this record*;
- booking detail has an **Audit trail** button for people with `audit.view`;
- **Export CSV** downloads the same filter, newest first, up to 50,000 rows (`X-Export-Truncated` says if it
  stopped). The columns are: time (UTC), area, action, actor type, actor, actor id, record type, record, record id, IP and details (JSON). Cells that
  look like formulas are prefixed so spreadsheets don't run them. **Exporting is itself audited**
  (`audit.export`, with the filter and the row count).

## API

| Route | Permission |
|---|---|
| `GET /api/admin/audit-logs?from&to&area&action&actorType&actorId&entityType&entityId&q&page&pageSize` | `audit.view` |
| `GET /api/admin/audit-logs/export?…same filters…` (CSV; 20 per 10 minutes) | `audit.view` |

The list returns `{from, to, total, page, pageSize, logs, facets}`. `facets` lists the areas, staff and record
types seen in the period, for the filter menus.

## Not covered yet

- **Agency and customer routes** (`/api/b2b/*`, `/api/me/*`) audit their sensitive actions but aren't checked by
  the coverage test, which covers staff routes only.
- **No retention or archiving:** the table grows without limit. It is indexed by time, action, actor and record.
- **Older rows:** a CMS row written before 1.1 has `actor_type = 'cms'`.
