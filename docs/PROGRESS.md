# YatraHyve — Development Progress

Plan and roadmap: [step-0-assessment.md](step-0-assessment.md). One entry per completed milestone (spec §16.6).

| Milestone | Status |
|---|---|
| Step 0 — Assessment & plan | ✅ Done (2026-12-03) |
| 1.0 — Repo hygiene & rename | ✅ Done (2026-12-03) |
| 1.1 — Identity & RBAC | ✅ Done (2026-12-03) |
| 1.2 — Booking core generalisation | ✅ Done (2026-12-03) |
| 1.3 — Supplier framework | ✅ Done (2026-12-03) |
| 1.4 — Pricing engine | ✅ Done (2026-12-03) |
| 1.5 — Ledger & wallet | ⏭ Next |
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

---

## 1.2 — Booking core generalisation (2026-12-03)

Design: [booking-workflow.md → Products and channels](booking-workflow.md#products-and-channels-since-12).

**Completed**
- `bookings` is now a product-neutral order header: `product_type` (FLIGHT, BUS, ESIM), `channel` (B2C,
  B2B), `agency_id` and `agency_user_id`. The flight-only columns are nullable, but the database still
  requires them for flights.
- A status machine per product in `packages/shared` (`PRODUCT_LIFECYCLES`), with per-product labels. The
  flight machine is identical to before, which a test asserts. Bus and eSIM have their own machines.
- `transition()` checks the booking's own product. New orchestrator handles header creation (idempotent,
  agency checks), hold and payment-window expiry for every product, and compensating refunds.
- Four of the five hand-written refund inserts now go through `queueRefund`, which caps every refund at the
  captured amount. Behaviour is otherwise unchanged. The fifth, a refund for a paid superseded payment
  attempt in the reconciliation job, runs outside a transaction and is left as it was.
- The flight booking service accepts an `owner`, so an approved agency's user can book through the same flow.
- Operations: the bookings list has a Channel filter and Agency/product tags, and the booking detail shows
  the agency. Demo data includes agency bookings.

**Database changes:** `0005_booking_core`, additive only. It adds 4 columns with defaults, 2 FKs, 2 indexes
(`product_type, status` and `agency_id, created_at`) and 3 CHECK constraints, and drops NOT NULL on 5
flight columns. Verified on a copy of the real dev database: all 3 existing bookings became FLIGHT / B2C
and passed the flight check.

**API changes**
- `GET /api/admin/bookings` accepts `product`, `channel` and `agencyId`, and rows include `productType`,
  `channel` and `agencyId`.
- Booking summaries (customer and Operations) include `productType`, `channel` and `agency`.
- No endpoint was removed or renamed.

**Tests:** 115/115 pass (104 existing, unchanged, plus 11 new: flight machine unchanged, machines closed,
eSIM rules, DB constraints with a positive control, header creation, per-product transitions, bus/eSIM
expiry, refund cap, agency approval gate and B2B flight booking, B2C defaults, 0005 backfill on a
pre-0005 database). Typecheck is clean and the build succeeds. Checked in the browser: the design preview
shows the Channel filter and the Agency tag in the list and on the detail page.

**Outstanding / notes**
- There is no B2B booking endpoint yet. The service supports agency bookings, and the portal and API come
  in Step 5. Agency payment (wallet/credit) depends on 1.5 and 1.7.
- Bus and eSIM have machines but no detail tables or adapters. Those arrive with the products (Step 2 bus,
  Step 6 eSIM), designed against the supplier contracts from 1.3.
- The eSIM rule "no cancellation once delivered" is an assumption. Revisit when the supplier (e.g. Airalo)
  terms are known.
- `BookingSummary` stays flight-shaped (`tripType`, `segments`). A per-product detail block will be added
  when the second product ships.
- Staff actions are still recorded as actor type `admin` in the booking timeline, kept for compatibility
  with existing history.
- Money columns stay as they are. The immutable price snapshot (`price_quotes`) comes with the pricing
  engine in 1.4.

**External dependencies:** none new.
**Next:** 1.3 Supplier framework.

---

## 1.3 — Supplier framework (2026-12-03)

Design: [suppliers.md](suppliers.md).

**Completed**
- **Supplier contract.** A `SupplierAdapter` base (code, product, mode, configured, health check) that
  `IAirlineProvider` now extends. `SUPPLIER_DEFINITIONS` lists the suppliers. Buddha Air is wrapped, gaining
  `mode()` and a sector-list health check; its booking logic is unchanged.
- **Suppliers in the database.** Each supplier has a row, created at boot without overwriting Ops changes.
  Operations can switch a supplier off: no new searches or bookings, while existing bookings are still
  serviced. Operations can also tune its limits. Endpoint and mode stay in deployment config.
- **Encrypted credentials.**
  - AES-256-GCM, bound to the supplier, with key rotation (re-encrypted at boot).
  - Write-only API. The audit log records field names only.
  - Stored values override env, and env remains the fallback, so existing setups keep working.
- **Rate limit and circuit breaker** per supplier in the shared HTTP client. Only availability failures
  trip it. A refused request is never sent and is logged as `CIRCUIT_OPEN` or `RATE_LIMITED`. Safe for
  ticketing: the booking stays pending and reconciles.
- **Health:** scheduled and on-demand probes, plus circuit events, kept for 7 days. A derived health status
  is shown in Operations.
- **Test inventory:** mock/stub suppliers are labelled in Operations and in `/api/meta` (`testInventory`).
  Production refuses to start, or to enable a supplier, if it would run a mock.
- **Operations → Suppliers** replaces "Airline integrations" (`/airlines` redirects). It adds:
  - Health and circuit state, with "Resume now".
  - Switch on/off.
  - Credential sources, with a write-only update drawer.
  - Rate-limit and breaker settings.
  - "Check connection now".
  - The 24 h monitoring and the API call log are kept.

**Database changes:** `0006_suppliers` adds `suppliers`, `supplier_credentials` and `supplier_health`. It's
additive. Verified on a copy of the real dev database: it applies, and running the supplier sync twice
leaves one `buddha-air` row.

**API changes**
- New `/api/admin/suppliers` endpoints; see [suppliers.md](suppliers.md#operations-api-apiadminsuppliers).
- `/api/admin/api-logs` accepts the `CIRCUIT_OPEN` and `RATE_LIMITED` outcomes.
- `/api/admin/system` airlines include `enabled` and `mode`.
- `/api/meta` airlines include `testInventory`, and `configured` is false while a supplier is switched off.
- New env: `SUPPLIER_CREDENTIALS_KEY` (required in production, validated as 32 bytes),
  `SUPPLIER_CREDENTIALS_KEY_PREVIOUS` and `SUPPLIER_HEALTH_INTERVAL_SECONDS`.

**Tests:** 127/127 pass: 115 existing, 1 config test updated for the new required key, and 12 new:
- Encryption round trip, context binding, tamper detection and rotation.
- Rate limit; breaker open, half-open single trial and recovery.
- Supplier list hides values.
- Permission enforcement.
- Stored credentials are encrypted and actually used (the stub rejects a wrong password), audited without
  values, and can be cleared.
- Switching off stops searches.
- Health check and history.
- Production refuses a mock.
- Circuit opens against an unreachable supplier, stops sending, records it, and resets.
- Required, well-formed key.

Typecheck is clean, the build succeeds, and production dependencies audit clean. Checked in the browser
against a throwaway database with the stub:
- The Suppliers page shows Test inventory.
- "Check connection now" turns it Healthy.
- Credentials are saved through the drawer and shown as "Stored (encrypted)".
- Flight search still works with the stored credential.

**Outstanding / notes**
- Rate limits and circuit state are **per API instance**. With N instances the supplier can see up to N ×
  the limit, and each instance probes health on its own schedule. A shared store (Redis) comes in 1.6
  with the durable jobs work.
- `priority` is stored but not used yet. Search still fans out to every enabled flight supplier. It
  becomes meaningful when a second supplier serves the same route.
- Buddha Air's real rate limit is unknown. The default is 300/min; confirm it with Buddha Air and set it in
  Operations.
- `supplier.manage` (credentials) has no maker-checker step. It can be added to `APPROVAL_ACTIONS` if
  you want two-person control over supplier credentials.
- Payment gateway credentials still come from env only. They move to the same mechanism with 1.7.

**External dependencies:** a production `SUPPLIER_CREDENTIALS_KEY` in your secret manager.
**Next:** 1.4 Pricing engine.

## 1.4 — Pricing engine (2026-12-03)

Design: [pricing.md](pricing.md).

**Completed**
- **Pricing rules** replace the hard-coded commission and fee.
  - Kinds: airline commission passed on, markup, service fee, discount, agency commission.
  - Each is fixed (NPR per passenger) or a percentage, with optional min/max caps.
  - Scope: product, supplier, channel, agency, passenger type, route and sale window, plus a priority.
  - One rule of each kind applies per passenger: priority, then the most specific, then the newest.
- **Deterministic engine** (`modules/pricing/engine.ts`), pure and in paisa. The airline Net Fare maths is
  unchanged. Safeguards:
  - A discount can't take the price below the supplier cost.
  - Agency commission comes out of our margin and never changes the customer price.
- **Maker-checker.**
  - Publishing and retiring a rule need a second person (`pricing.rule.publish`, on by default).
  - Approval applies only to the version that was requested, and a pending draft is locked.
  - Live rules are never edited in place: duplicate, publish, retire.
- **Immutable quotes.**
  - Each booking gets a `price_quotes` snapshot (lines + full rule definitions).
  - A trigger blocks UPDATE/DELETE, and a CHECK enforces the balance.
- **Price consistency.**
  - A consumer pays exactly the price shown at search, even if rules change before they book.
  - Revalidation re-prices with the booking's own rules, so only a real airline change raises
    `FARE_CHANGED`.
- **Env constants migrated.** If the rules table is empty at boot, `FARE_COMMISSION_*_NPR` and
  `PLATFORM_SERVICE_FEE_NPR` become live rules, so prices are identical after upgrading. After that the env
  values are ignored, with a warning.
- **Operations → Pricing** (new):
  - Live, Drafts and Retired tabs.
  - Rule drawer.
  - Publish and retire, through approval.
  - Duplicate.
  - A **Price check** panel (live rules, or "as if this draft were live").
- **Elsewhere in Operations:**
  - Booking detail has a **Price quote** panel and a YatraHyve revenue stat (pricing access only).
  - The dashboard shows "YatraHyve revenue (30d)".
- **Customer side:** the website, checkout and e-ticket show markup with our service fee, and our discount
  separately from the airline discount.

**Database changes:** `0007_pricing` adds:
- `pricing_rules`, with CHECKs for kinds, percentages, caps, windows and the agency/B2B scope.
- `price_quotes` and `price_quote_lines`, with the append-only trigger.
- `bookings.markup_total`, `discount_total` and `agency_commission_total` (default 0).

It's additive. Verified on a copy of the real dev database: it applies, the 3 existing bookings get zeros,
both triggers are present and the approval policy is created. Your `.env` has no legacy pricing values, so
no rules were created and prices are unchanged.

**API changes**
- New `/api/admin/pricing` endpoints; see [pricing.md](pricing.md#api-apiadminpricing).
- `GET /api/admin/bookings/:ref` adds `priceQuotes` and `internal.markupTotal`, `discountTotal` and
  `agencyCommissionTotal`.
- `GET /api/admin/dashboard` adds `revenue.platformRevenue30d`.
- `/api/admin/system` no longer echoes the env commission and fee.
- `FareBreakdown` (search, booking) gains `markup` and `discount`. The total per passenger is net + markup
  + service fee − discount.
- New permission `pricing.view`. `pricing.manage` is now marked sensitive. New approval action
  `pricing.rule.publish`.

**Tests:** 143/143 pass. That's 127 existing, with the old `priceOffer` test replaced by engine tests, plus:
- **9 engine unit tests:**
  - With no rules, the price is the net fare.
  - The old service-fee behaviour.
  - Commission through the VAT base.
  - Percent caps and rounding.
  - The discount floor.
  - Rule choice order.
  - Scope.
  - Agency commission.
  - Totals balance across segments.
- **8 integration tests:**
  - Empty start.
  - Validation.
  - Permissions.
  - Maker-checker: locked draft, no self-approval, goes live only after approval.
  - A booking keeps its search price after a rule change, and its quote is stored and immutable.
  - Revalidation uses the booking's rules.
  - Duplicate and delete.
  - Env seeding: once, with the same prices.

Typecheck is clean and the build succeeds. Checked in the browser against a throwaway database seeded
from the env values (150 fee, 125 commission):
- The two seeded rules show as live.
- A price check gives the correct net fare: 7,138.75.
- A 2% route markup draft, capped at 100, previews at +100.
- Publish goes to Approvals ("Requested by you").
- A real booking shows its Price quote panel with NPR 300 revenue.

**Outstanding / notes**
- **Tax on our fees.** VAT on YatraHyve's markup and service fee is not calculated. Confirm the treatment
  with your accountant before charging fees in production.
- **Existing roles.** Roles already in a database don't get `pricing.view` automatically (grants are data
  once seeded). Add it in Roles & permissions where needed. Super Admin always has it.
- **Not yet covered:**
  - Per-booking (not per-passenger) amounts.
  - Coupons / promo codes (Step 4, with CMS promotions).
  - The agency's own markup (Step 5).
  - A B2B search price: there's no agency search endpoint yet.
- **Ledger.** Quotes record agency commission and platform revenue, but nothing posts them to a ledger yet.
  That is 1.5.

**External dependencies:** none new. Confirm the Buddha Air commission cap before creating commission rules.
**Next:** 1.5 Ledger & wallet.
