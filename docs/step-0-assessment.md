# YatraHyve — Step 0: Repository Assessment & Architecture Plan

Date: 2026-12-03 · Status: **approved** — repo moved into `~/Desktop/Travel` (see [PROGRESS.md](PROGRESS.md))

## 0. What exists

`~/Desktop/Travel` (this folder) was empty. The existing platform is **eYatra** at `~/Desktop/BuddhaAir`
(`BuddhaAir copy 3` is byte-identical; `BuddhaAir copy` and `copy 2` are older snapshots without the CMS and
the newer admin pages, and can be ignored). It is **not under git**.

Baseline measured today: `npm test` → **93/93 pass** (7 files, unit + HTTP/DB integration); `npm run typecheck` → clean for all 4 apps.
~24k lines of TypeScript.

### 0.1 Technology stack (keep it — no compelling reason to change)

| Layer | Current | Verdict |
|---|---|---|
| Monorepo | npm workspaces (`apps/*`, `packages/*`) | Keep |
| Backend | Node 20, Express 5, Zod 4, pino | Keep |
| DB | PostgreSQL via Drizzle ORM + SQL migrations; PGlite (embedded) in dev/tests | Keep; add a real Postgres to CI |
| Frontends | React 19, Vite 8, Tailwind 4, react-router 7, lucide | Keep |
| Tests | Vitest + Supertest, local Buddha Air stub server | Keep |
| Deploy | Docker (api, migrate, nginx serving 3 SPAs), docker-compose | Keep, add business app |

### 0.2 Application / module inventory

| Item | Path | State | Target role |
|---|---|---|---|
| API | `apps/api` | Production-oriented modular monolith | **Shared backend** for all 4 apps |
| Customer site | `apps/web` | Flight search → book → pay → e-ticket, manage booking, CMS-driven content, design preview | **YatraHyve Consumer** |
| Admin | `apps/admin` | Dashboard, bookings, booking detail, queues, payments, customers, airlines, reports | **YatraHyve Operations** |
| CMS | `apps/cms` | Entries w/ draft→review→approve→publish/schedule, versions, preview, media, SEO, roles | **YatraHyve CMS** |
| Shared | `packages/shared` | Booking statuses + transitions, DTOs, CMS types | Shared contracts |
| UI | `packages/ui` | Tokens, brand marks, status vocabulary | Shared design tokens (per-app themes on top) |
| B2B portal | — | **Missing** | **YatraHyve Business** (new `apps/business`) |
| Mobile app | — | None exists | Out of scope until requested |

### 0.3 Backend domains already present (`apps/api/src`)

| Domain | Files | Quality notes |
|---|---|---|
| Config | `config/env.ts` | Zod-validated; production refuses stub airline / dev gateway / default secrets ✅ |
| Core | `core/` errors, logger, masking, http-client (timeout, GET-only retry, logs every call to `api_transactions`), rate-limit, state machine | Good foundation ✅ |
| Identity | `modules/auth`, `modules/cms/cms-auth.ts` | **Three separate principal tables** (`users`, `admin_users`, `cms_users`), separate JWT secrets/cookies, **fixed** roles (`SUPER_ADMIN/OPERATIONS/FINANCE/SUPPORT`) hard-coded in route guards. CMS has a configurable permission matrix. Lockout, bcrypt(12), password reset codes ✅ |
| Supplier (airlines) | `integrations/airlines/` `IAirlineProvider` + registry + capability flags; Buddha Air provider/mapper | Right pattern, but **flight-only**; credentials only in env; no supplier table, health or rate limiting per supplier |
| Search | `modules/search` | Fan-out across providers, TTL offer cache |
| Pricing | `modules/fares/fare-calculator.ts` | Correct Buddha Air Net Fare maths in paisa ✅. Commission/service fee are **env constants** (violates "no hard-coded commission") |
| Booking | `modules/bookings`, `shared/booking-status.ts` | Idempotency keys, CAS transitions, status history, revalidation, hold expiry ✅. **Table is flight-shaped** (`airline_code NOT NULL`, `trip_type`, `adults/children`) |
| Payments | `integrations/payments` eSewa, Khalti, dev; `modules/payments` | Server-side verification, one PENDING/one SUCCESS partial unique indexes ✅. Fonepay/ConnectIPS/bank transfer missing |
| Ticketing | `modules/tickets` | Issue only on explicit success; lookup-based reconciliation; e-ticket PDF ✅ |
| Jobs | `modules/jobs/reconciliation.job.ts` | In-process interval worker, CAS-safe across instances |
| Notifications | `modules/notifications`, nodemailer | Email only, templates in code |
| Admin queries | `modules/admin` | Dashboard/report/list queries |
| CMS | `modules/cms` | Full workflow, sanitisation, media (sharp), ETag cache, sitemap ✅ |
| Audit | `booking_status_history`, `audit_logs` | Present; not yet uniform across all mutations |

### 0.4 Database (current 25 tables, 3 migrations)

`users, password_resets, admin_users, airlines, airports, flight_searches, search_offers, bookings, booking_segments,
booking_passengers, reservations, booking_status_history, payments, payment_events, tickets, cancellations, refunds,
notifications, api_transactions, audit_logs, cms_users, cms_entries, cms_entry_versions, cms_media, cms_settings`.

### 0.5 Gaps & technical debt against the YatraHyve spec

| # | Gap | Severity |
|---|---|---|
| G1 | No git history — any refactor is unrecoverable | **Blocker** |
| G2 | Booking model is flight-specific; bus/eSIM/hotel cannot be added without restructuring | High |
| G3 | No agencies, agency users, sub-agents, hierarchy, KYC documents | High |
| G4 | No ledger/wallet/credit; no supplier payable / agency receivable records | High |
| G5 | No pricing-rule engine (markup/fees/commission/discount rules, B2B vs B2C, min/max) | High |
| G6 | RBAC is fixed roles in code; no permission catalogue; no maker-checker for financial actions | High |
| G7 | Identity split three ways; spec requires central auth (keep separate cookies, unify the service) | Medium |
| G8 | No `suppliers` registry, encrypted credential store, per-supplier health/rate-limit/circuit breaker | Medium |
| G9 | No bus, eSIM, hotel, insurance, rental adapters (no docs/credentials available for any) | Medium |
| G10 | Notifications: email only, no template store, no outbox (lost sends on crash) | Medium |
| G11 | Background jobs are an in-process interval; no durable job/outbox table | Medium |
| G12 | Branding: everything is `eYatra` / `@eyatra/*` / `EY…` booking refs | Low (mechanical) |
| G13 | Tests run on PGlite only; no real-Postgres CI run, no frontend tests | Low |
| G14 | `apps/api/.env` contains real-looking config; must never be committed | Hygiene |

## 1. Target architecture

One shared backend (`apps/api`, modular monolith) + four SPAs + one supplier integration layer.

```
 Consumer (apps/web) ─┐
 Business (apps/business, NEW) ─┤        ┌────────────── apps/api ──────────────┐
 Operations (apps/admin) ───────┼─HTTPS─►│ identity · rbac · customers · agencies│──► Supplier adapters
 CMS (apps/cms) ────────────────┘ /api/* │ suppliers · catalog/search · booking  │    (Buddha Air, bus, Airalo…)
                                         │ orchestration · pricing · payments    │──► Payment gateways
                                         │ ledger/wallet · notifications · cms   │──► SMTP / SMS / push
                                         │ reporting · support · audit · jobs    │
                                         └───────────────┬───────────────────────┘
                                                PostgreSQL (one DB, schema-per-domain naming)
```

Route namespaces: `/api/v1/public/*` (consumer + guest), `/api/v1/b2b/*` (agency users), `/api/v1/ops/*` (staff),
`/api/v1/cms/*` (content staff). Existing un-versioned routes stay as aliases until the apps are migrated.

### 1.1 Domain boundaries (folders under `apps/api/src/modules`)

Each domain owns its tables and exposes a service interface; other domains call the service, never its tables.
That keeps future extraction possible.

`identity`, `rbac`, `customers`, `agencies`, `suppliers`, `catalog` (search per product), `booking`
(orchestrator + per-product state machines), `flights`, `bus`, `esim` (later `hotels`, …), `pricing`, `payments`,
`ledger`, `notifications`, `cms`, `reporting`, `support`, `audit`, `jobs`.

### 1.2 Key design decisions

1. **Identity** — one `identity` service issuing tokens for four audiences (`customer`, `agency`, `staff`).
   Merge `admin_users` + `cms_users` into `staff_users` (data-migrated; CMS and Ops keep separate cookies and
   a staff member only reaches an app if they hold its `*.access` permission). New `agency_users` belong to an agency.
2. **RBAC** — `permissions` catalogue (code-defined strings like `booking.refund.approve`), `roles`, `role_permissions`,
   `staff_user_roles`; agency-scoped roles for agency users. The ten roles in the spec ship as seeded, editable roles.
   Sensitive actions (`wallet.adjust`, `refund.approve`, `pricing.rule.publish`) require a second approver (maker-checker).
3. **Booking core** — generalise `bookings` into a product-agnostic order header
   (`product_type`, `channel B2C|B2B`, `agency_id`, `agency_user_id`, `customer_id`, `status`, money snapshot)
   with product detail tables: existing `booking_segments/passengers/reservations/tickets` become the flight
   detail; new `bus_booking_details/bus_seats`, `esim_orders`. Each product has its own transition table in
   `packages/shared` (flight keeps today's statuses exactly; bus and eSIM get smaller machines). One orchestrator
   handles idempotency, CAS transitions, timeline, expiry, compensation (payment ok + supplier fail → refund/credit).
4. **Supplier layer** — `SupplierAdapter` base (auth, health, capabilities) + product contracts
   (`FlightSupplier`, `BusSupplier`, `EsimSupplier`…). The existing `BuddhaAirProvider` is wrapped, not rewritten.
   `suppliers` + `supplier_credentials` (AES-GCM encrypted with a key from env/KMS) + `supplier_health`.
   Shared HTTP client gains per-supplier rate limit and circuit breaker. Adapters without real docs are
   `mode: 'mock'` and the UI labels them "Test inventory"; production refuses to boot with a mock enabled.
5. **Pricing** — `pricing_rules` (scope: product, supplier, route, channel, agency/tier, date window; type:
   fixed/percent markup, fee, commission, discount; min/max caps; priority) evaluated deterministically and
   stored as an immutable `price_quotes` snapshot per booking:
   `supplier_cost + markup + fees − discounts = selling_price`, plus `agency_commission`, `platform_revenue`.
   Env commission constants become seed rules.
6. **Ledger** — double-entry: `ledger_accounts` (agency wallet, agency credit, supplier payable, platform revenue,
   gateway clearing, customer refunds payable…), `ledger_journals` (unique reference, idempotency key, actor,
   reason) and `ledger_entries` (append-only, journal must sum to zero, DB trigger forbids UPDATE/DELETE).
   Wallet balance = sum of entries (cached balance updated in the same transaction with CAS; nightly
   reconciliation verifies). No balance is ever written directly.
7. **Payments** — keep `IPaymentGateway`; add Fonepay and ConnectIPS adapters (sandbox-pending, disabled until
   credentials), bank transfer (manual verification by finance), and `wallet` (B2B). Per-channel gateway config.
8. **Notifications** — `notification_templates` (event × channel × locale, editable in Ops/CMS),
   `notification_outbox` written in the business transaction, worker delivers; email live, SMS/push/WhatsApp
   behind interfaces with no live provider until chosen.
9. **Jobs** — durable `jobs` table with `SELECT … FOR UPDATE SKIP LOCKED` (no Redis needed yet); existing
   reconciliation steps become scheduled jobs.
10. **Brand** — rename to YatraHyve: package scope `@yatrahyve/*`, UI copy, booking ref prefix for **new** bookings
    (existing `EY…` refs stay valid).

## 2. Database proposal (new/changed tables)

| Domain | Tables |
|---|---|
| identity/rbac | `staff_users` (from admin_users+cms_users), `agency_users`, `customers` (rename of `users`), `sessions` (refresh/revocation), `roles`, `permissions`, `role_permissions`, `principal_roles`, `approval_requests` |
| agencies | `agencies` (PAN/VAT, status enum Pending/Under Review/Approved/Rejected/Suspended/Inactive, `parent_agency_id` for hierarchy), `agency_documents`, `agency_contracts`, `agency_status_history` |
| suppliers | `suppliers`, `supplier_credentials`, `supplier_products`, `supplier_health_checks`, `supplier_agreements` |
| booking | `bookings` + `product_type`, `channel`, `agency_id`, `agency_user_id`, `price_quote_id`; `booking_notes`; flight detail tables unchanged; `bus_*`, `esim_orders` |
| pricing | `pricing_rules`, `price_quotes`, `price_quote_lines`, `coupons` (+ CMS promotions link), `coupon_redemptions` |
| ledger | `ledger_accounts`, `ledger_journals`, `ledger_entries`, `wallet_balances`, `credit_limits`, `topup_requests` |
| payments | existing + `payment_gateway_configs` (per channel) |
| support | `support_tickets`, `support_messages`, `support_assignments` |
| notifications | `notification_templates`, `notification_outbox` (existing `notifications` becomes delivery log) |
| jobs | `jobs` |

All via new Drizzle migrations (`0003_…`), with data migration for existing rows; soft delete (`deleted_at`) on
master data (agencies, suppliers, customers, staff), never on financial rows.

## 3. Dependency map

```
git + rename ─► identity/RBAC ─► agencies ───────────────┐
              └► booking core generalisation ─► pricing ─►├─► ledger/wallet ─► B2B portal (Step 5)
                 supplier framework ─► bus/eSIM adapters ─┘
              notifications outbox + jobs  (independent, needed by all)
Consumer (Step 2) needs: identity, booking core, pricing, bus adapter
Operations (Step 3) needs: RBAC, booking core, ledger (refunds), support
CMS (Step 4) needs: identity merge, coupons (pricing)
```

## 4. Roadmap

| Step | Milestone | Scope highlights |
|---|---|---|
| 1.0 | Repo hygiene | Move into this repo, `git init`, rename to YatraHyve, CI script, baseline tests green |
| 1.1 | Identity & RBAC | Staff merge, agency users, permission catalogue, seeded roles, maker-checker, sessions |
| 1.2 | Booking core | Product-agnostic header + per-product machines; flight flow unchanged and still green |
| 1.3 | Supplier framework | Registry, encrypted credentials, health, rate limit/circuit breaker; Buddha Air wrapped |
| 1.4 | Pricing engine | Rules, quotes, commissions; replace env constants |
| 1.5 | Ledger & wallet | Double-entry, immutability trigger, statements |
| 1.6 | Notifications & jobs | Templates, outbox, durable jobs |
| 1.7 | Payments | Gateway configs per channel, Fonepay/ConnectIPS sandbox adapters, bank transfer, wallet method |
| 2 | Consumer MVP | Accounts (verification, saved travellers), bus search/seat map/booking (mock adapter), cancellations/refunds tracking, support tickets |
| 3 | Operations | Permission-driven nav, unified bookings, suppliers, finance/reconciliation, support desk, audit viewer |
| 4 | CMS | Coupons/promotions linked to pricing, CMS users on shared identity, remaining content types |
| 5 | Business portal | New app: registration/KYC, dashboard, booking engine, markup, wallet, sub-agents, statements |
| 6–7 | Products & expansion | International/GDS, hotels, Airalo eSIM, insurance, rentals, tours; white-label, public API, multi-currency |

Each step ends with: tests (unit + integration + regression), migrations verified on Postgres and PGlite,
`docs/PROGRESS.md` updated with the phase report required by §16.6.

## 5. Risks & external dependencies

| Risk | Impact | Mitigation |
|---|---|---|
| No git today | Refactors unrecoverable | Step 1.0 first |
| Buddha Air response formats undocumented (see `docs/buddha-air-api-analysis.md` in the eYatra repo) | Mapper may need changes against sandbox | Keep strict mapping + sandbox tests; get sample responses |
| No bus operator, Airalo, hotel, GDS, insurance docs/credentials | Cannot build live adapters | Mock adapters clearly labelled; activation checklist per supplier |
| Fonepay / ConnectIPS merchant onboarding | Cannot verify payments | Disabled adapters until credentials; eSewa/Khalti remain |
| Agency prefunded wallets may fall under NRB regulation | Legal | Treat as agency deposit ledger, not stored-value for consumers; confirm with counsel |
| Generalising `bookings` touches the live flight flow | Regression | Additive migration (new columns with defaults), existing 93 tests must stay green at every step |
| PGlite is single-process | Dev-only quirk | Postgres in docker-compose for integration runs |
| Scale of spec | Scope creep | One phase at a time; no UI-only "done" |
