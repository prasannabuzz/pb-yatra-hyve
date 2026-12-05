# YatraHyve — Identity, roles and approvals

Milestone 1.1. Authoritative code: `packages/shared/src/permissions.ts` (catalogue and default roles) and
`apps/api/src/modules/identity/`.

## Who signs in where

| Person | Table | Signs in to | Cookie / secret |
|---|---|---|---|
| Customer | `users` | Customer site | `ey_session` / `JWT_SECRET` |
| Staff (operations, finance, content…) | `staff_users` | Operations and/or CMS | `ey_admin` / `ADMIN_JWT_SECRET`, `ey_cms` / `CMS_JWT_SECRET` |
| Agency user | `agency_users` | YatraHyve Business (`apps/business`, 5.1) | `yh_b2b` / `AGENCY_JWT_SECRET` |

- **One staff account per person.** Which apps they can open follows from their roles: `ops.access` for
  Operations, `cms.access` for the CMS. Each app still has its own cookie and secret, so a CMS session can
  never call `/api/admin/*` and vice versa.
- Agency users of an agency that is still applying (`PENDING`, `UNDER_REVIEW`, `REJECTED`) can sign in, but see
  only their application. Business features need `APPROVED`. Suspended and closed agencies can't sign in (5.1).
- Production refuses to start unless the four JWT secrets are set and all different.

## Permissions and roles

- **Permissions are code.** Each has a code (`refund.process`), an audience (STAFF or AGENCY), a group and a
  label. Routes check permissions, never role names: `requirePermission('booking.view')`.
- **Roles are data.** `roles` + `role_permissions`. At boot `syncRbac` adds new permissions, marks removed
  ones retired, creates any missing built-in role and grants its defaults **once** (`seeded_at`). After
  that, edits made in Operations → Roles & permissions are kept across deploys.
- **Upgrades (since 3.1).** A permission that is new to the catalogue is granted once to the already-seeded
  built-in roles whose defaults list it. So an existing install gets, for example, `booking.note.add` on
  Booking Executive (3.1), `customer.manage` on Operations Manager (3.3) and `support.supervise` on Operations
  Manager (3.6) without a manual change. If an administrator later removes it, it stays removed: the
  permission is no longer new on the next boot. Permissions added before 3.1 (such as the 2.4 support
  permissions) were not back-filled this way; grant them in Roles & permissions on older installs.
- Built-in staff roles: Super Admin, Operations Manager, Booking Executive, Finance Manager, Finance
  Executive, Customer Support, Agency Manager, Supplier Manager, Reporting Analyst, Marketing Manager,
  CMS Administrator, Content Manager, Content Editor, SEO Manager. Agency roles: Agency Admin, Agency
  Booking Agent, Agency Accountant. Custom roles can be added.
- **Super Admin** always has every staff permission, including ones added later, and can't be edited.

### Guards against privilege escalation
- You can grant only permissions you hold (on roles, and when assigning roles to people).
- Only a Super Admin can make someone Super Admin or change a Super Admin.
- Nobody can change their own roles or disable themselves.
- Disabling a person, resetting their password or changing their roles bumps `token_version`; their open
  sessions stop working on the next request.

### Audit
Every staff write is audited, and a test checks that every staff route is permission-checked and every staff
write writes an audit entry. The log is append-only and has a viewer (`audit.view`). See [audit.md](audit.md).

## CMS roles and Operations (4.6)

Marketing and content roles hold only `cms.*` permissions. Operations refuses them at sign-in, and a CMS
session opens no Operations route. Each app has its own cookie and signing key, so a CMS cookie presented to
Operations is rejected. The CMS can only give out CMS roles and CMS permissions, and can't change anyone who
also works in Operations.

`cms-access.test.ts` checks all of this for every CMS role, walking every Operations route in the router, so a
new route is covered automatically.

**Temporary passwords:**
- `staff_users.must_change_password` is set when a CMS administrator creates an account or resets a password.
- Until the person chooses their own password, the CMS API answers only `GET /auth/me` and
  `POST /auth/password`.
- Operations' staff screen doesn't use the flag yet.

## Maker-checker approvals

Sensitive actions (`APPROVAL_ACTIONS`: `refund.process`, `finance.wallet.adjust`, `finance.credit.manage`, `finance.supplier.pay`, `finance.fx.set`)
go through `requestOrExecute`:

1. If the action's policy is enabled (and the amount is at or above its `min_amount`), the request is stored
   in `approval_requests` as `PENDING` and the API answers **202**.
2. Another person with `approval.decide` **and** the action's own permission approves or rejects it in
   Operations → Approvals. The requester can't approve their own request. Only one decision can win
   (compare-and-set), and only one pending request may exist per action and record.
3. On approval the registered handler runs the action, recording the original requester as the actor.
   Requests expire after 72 hours.

Only a Super Admin can switch a policy off or raise its threshold. Today only `refund.process` has a handler.
Wallet and credit handlers arrive with the ledger in 1.5.

3.5 adds the permissions `refund.approve` (Finance Manager), `finance.settlement.manage` and
`finance.supplier.pay` (Finance Manager and Finance Executive), all sensitive, and the `finance.supplier.pay`
approval policy (on by default). Approving a refund is a separate step from paying it, and someone other than
the person who started the refund does it. See [finance.md](finance.md).

6.1 adds `finance.fx.manage` (Finance Manager, sensitive), whose `finance.fx.set` approval policy is on by
default, and `product.manage` (Operations Manager) for product switches. See
[products-and-fx.md](products-and-fx.md).

## Agencies

`agencies` (with optional parent for sub-agents), `agency_status_history`, `agency_users`, `agency_user_roles`,
and since 5.1 `agency_documents`, `agency_contracts` and `agency_password_resets`.
- **Status machine:** `PENDING → UNDER_REVIEW → APPROVED`, with `REJECTED`, `SUSPENDED`, `INACTIVE`.
- **Every change is logged** with who made it (staff, or the agency user who sent the application) and the
  reason.
- **Registration, documents, review, contracts and the Operations API:** [agencies.md](agencies.md).
- **Agency staff (5.7):** agencies manage their own accounts with `b2b.users.manage` (roles, disable, new
  temporary password), keeping an active Agency Admin. See [agency-reports.md](agency-reports.md#staff-staff-apib2bstaff).
- **Sub-agents (5.6):** a sub-agent's users get their role's permissions limited to what its parent allows
  (`sub_agent_settings`), and are refused while any ancestor isn't APPROVED. See [sub-agents.md](sub-agents.md).
- **Permission `b2b.profile.manage`** (edit the agency's details and documents) was added in 5.1. Agency Admin
  has it; on an existing database `syncRbac` adds it to the Agency Admin role once.

## Migration from the eYatra accounts

`0003_identity_rbac` copies `admin_users` into `staff_users`, keeping IDs. CMS users with the same email are
merged into that person's account (the Operations password is kept); others are copied. Roles map
OPERATIONS → Operations Manager, FINANCE → Finance Manager, SUPPORT → Customer Support, CMS Super Admin → CMS
Administrator. The old CMS permission matrix is converted to role grants on first boot. `0004` re-points
content ownership and drops the old tables.

## Bootstrap

In development (PGlite), `ADMIN_BOOTSTRAP_EMAIL`/`_PASSWORD` creates a Super Admin and
`CMS_BOOTSTRAP_EMAIL`/`_PASSWORD` a CMS Administrator, only if no account with that email exists.
