# YatraHyve — Development Progress

Plan and roadmap: [step-0-assessment.md](step-0-assessment.md). One entry per completed milestone (spec §16.6).

| Milestone | Status |
|---|---|
| Step 0 — Assessment & plan | ✅ Done (2026-12-03) |
| 1.0 — Repo hygiene & rename | ✅ Done (2026-12-03) |
| 1.1 — Identity & RBAC | ✅ Done (2026-12-03) |
| 1.2 — Booking core generalisation | ⏭ Next |
| 1.3 — Supplier framework | Pending |
| 1.4 — Pricing engine | Pending |
| 1.5 — Ledger & wallet | Pending |
| 1.6 — Notifications & jobs | Pending |
| 1.7 — Payments | Pending |
| Steps 2–7 | Pending |

---

## 1.0 — Repo hygiene & rename (2026-12-03)

**Completed**
- Imported eYatra from `~/Desktop/BuddhaAir` (newest of the four copies; the original is left untouched as a fallback).
- `git init` on `main`; baseline committed unmodified so every later change is a reviewable diff.
  Verified that no `.env`, `.data/` (dev DB, media) or other secrets are tracked.
- Renamed eYatra → **YatraHyve** everywhere in source, config, Docker, nginx and docs:
  package scope `@eyatra/*` → `@yatrahyve/*`, UI copy, CSRF header value (`X-Requested-With: yatrahyve`),
  Postgres DB/user name in `docker-compose.yml`, localStorage keys, logger service name, preview token audience.
- New booking references are `YH` + 6 chars; legacy `EY…` references are still accepted by the API and the
  manage-booking page.

**Applications updated:** all (rename only, no behaviour change besides the reference prefix).
**Database changes:** none (reference column is `varchar(12)`, no constraint on the prefix).
**API changes:** `REF` validation accepts `^(EY|YH)[A-Z0-9]{6}$`.

**Tests:** `npm test` 93/93 pass · `npm run typecheck` clean (4 apps) · `npm run build` succeeds (api + 3 SPAs).

**Outstanding / notes**
- Contact email `support@yatrahyve.com.np` and the `yatrahyve.com.np` domain are **placeholders** carried over
  from the eYatra placeholders. Set the real ones in CMS → Footer and `SMTP_FROM`.
- Local-only files that are not in git were copied as-is and still carry the old name: `apps/api/.env`
  (bootstrap emails `admin@eyatra.local`, `cms@eyatra.local`) and the dev database in `apps/api/.data/`
  (its CMS content was seeded with eYatra copy). To start clean: move `apps/api/.data` aside, update the
  bootstrap emails in `.env`, then `npm run db:seed -w @yatrahyve/api`.
- Existing Docker volumes created with the old `eyatra` Postgres user won't match the renamed compose file;
  there is no deployed environment yet, so this only matters for a local `docker compose` run.
- `npm audit` reports advisories in dev dependencies; to be reviewed during 1.1 (done, see 1.1).

**External dependencies:** unchanged; see the risks section in the assessment.
**Next:** 1.1 Identity & RBAC.

---

## 1.1 — Identity & RBAC (2026-12-03)

Design and how-to: [identity-rbac.md](identity-rbac.md).

**Completed**
- **One staff identity** (`staff_users`) for Operations and CMS. App access comes from `ops.access` /
  `cms.access`, and each app keeps its own cookie and secret.
- **Permission-based RBAC.** There are 57 permissions in code and 17 built-in roles (14 staff, 3 agency); roles
  and grants are stored in the DB and editable. Every Operations endpoint now checks a specific permission
  instead of a role name. The CMS capability matrix is now `cms.*` permissions on the same roles.
- **Escalation guards:** you can grant only what you hold, only a Super Admin can manage Super Admin, and
  nobody can change their own access.
- **Session revocation** for staff and agency users (`token_version`, checked on every request).
- **Maker-checker approvals** (policies, requests, approve/reject/cancel, 72 h expiry, one decision wins).
  Marking a refund as paid out now needs a second person by default.
- **Agency foundation:** agencies (with sub-agents), status machine with history, agency users and roles,
  Operations API, and Business sign-in API (`/api/b2b/auth/*`). The portal UI comes in Step 5.
- **Operations UI:** new Staff, Roles & permissions (with approval policies) and Approvals screens. The
  sidebar and actions follow the signed-in person's permissions.
- **CMS UI:** "CMS Administrator" replaces the CMS's own "Super Admin". People who also work in Operations
  are shown as managed there.
- Wordmark updated from "eYatra" to "YatraHyve" in the Operations, CMS and shared logo (missed in 1.0).

**Database changes**
- `0003_identity_rbac`: new tables `staff_users`, `permissions`, `roles`, `role_permissions`,
  `staff_user_roles`, `agencies`, `agency_status_history`, `agency_users`, `agency_user_roles`,
  `approval_policies`, `approval_requests`, plus `users.token_version`. Data migration copies admin and CMS
  accounts, keeping IDs; same-email accounts are merged.
- `0004_drop_legacy_staff_tables` (hand-ordered): re-points CMS ownership columns to `staff_users`, then
  drops `admin_users` and `cms_users`.
- Verified on a copy of the real dev database: both accounts kept their IDs and mapped roles, no content was
  orphaned, and re-running the boot sync is idempotent.

**API changes**
- Operations: `/api/admin/users`, `/roles`, `/approval-policies`, `/approvals`, `/agencies`. Every existing
  endpoint is permission-guarded. `POST /refunds/:id/process` returns **202** when it goes to approval.
- `/api/admin/auth/me` and `/api/cms/admin/auth/me` now return roles and permissions.
- New `/api/b2b/auth/login|logout|me`.
- New env: `AGENCY_JWT_SECRET` (required in production, must differ from the others) and `PUBLIC_BUSINESS_URL`.

**Tests:** 104/104 pass (93 existing, updated for permissions, plus 11 new: catalogue, enforcement,
revocation, escalation, roles, maker-checker, agencies/B2B sign-in, merge migration on a fresh DB).
Typecheck is clean and the build succeeds. Checked in the browser against a throwaway database:
- Sign in to Operations.
- Create a Finance Executive from the Staff screen.
- Roles and Approvals screens.
- Narrowed sidebar for the Finance Executive.
- CMS refuses that person ("no access to YatraHyve CMS").
- Super Admin can use the CMS.

**Security:** `sanitize-html` (used for CMS rich text) was upgraded 2.17.5 → 2.18.2 for four moderate XSS
advisories. Production dependencies now audit clean. The remaining advisory is `esbuild` inside
`drizzle-kit`, which affects dev servers only and needs a breaking upgrade; deferred.

**Outstanding / notes**
- Customer sessions don't check `token_version` yet (column added). Wire this in with customer account
  work in Step 2.
- Permission changes reach other API instances within 2 s (per-instance cache). That's fine for now, and
  can be revisited with Redis in 1.6.
- Wallet and credit-limit approvals have policies but no handlers yet; these arrive with the ledger in 1.5.
- Agency onboarding screens (documents, KYC, contracts) are deferred to Steps 3/5; API only for now.
- Cookie names keep the legacy `ey_` prefix (`ey_admin`, `ey_cms`, `ey_session`). Renaming them would sign
  everyone out, so do it before launch if wanted.
- Failed or denied sign-ins show as "System" in CMS activity because there is no signed-in actor yet. The
  audit entry still records who it was: the masked email for a failed attempt, the account for a denied one.
- The local `.env` / dev database still use the `@eyatra.local` bootstrap emails (see 1.0).

**External dependencies:** none new.
**Next:** 1.2 Booking core generalisation.
