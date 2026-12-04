# YatraHyve — System Architecture

## Technology choice

The repository contained only the two Buddha Air API documents, so a stack was chosen:

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript end-to-end | One type system shared by API, customer app and admin app |
| API | Node 20 + Express 5 | Mature, small, easy to deploy anywhere in Nepal (VPS, container) |
| Validation | Zod | Same schemas validate HTTP input and airline responses |
| Database | PostgreSQL via Drizzle ORM | Relational integrity, transactions, partial unique indexes for idempotency. In development/tests the same schema runs on **PGlite** (embedded Postgres) so the app runs with zero setup |
| Customer app | React 19 + Vite + Tailwind v4 | Fast, mobile-first, static build served from a CDN |
| Admin app | Separate React app | Separate origin/deployment, separate auth cookie, never shipped to customers |
| Tests | Vitest + Supertest | Unit, integration (HTTP + DB) and end-to-end booking flow against a local Buddha Air stub |

## Repository layout

```
apps/
  api/                       Backend (only component that talks to airlines / gateways)
    src/
      config/                env parsing (zod) — fails fast on bad config
      db/                    drizzle schema, client (pg | pglite), migrations, seed
      core/                  errors, logger, masking, http client, idempotency, state machine
      integrations/
        airlines/            IAirlineProvider + registry
          buddha-air/        BuddhaAirProvider, mapper, signer
        payments/            IPaymentGateway + registry (esewa, khalti, fonepay, connectips, bank_transfer, wallet, dev)
        notifications/       channel senders: email (SMTP) live; SMS / push / WhatsApp interface
      modules/
        auth/                customer + admin auth, RBAC
        airports/            sector sync & autocomplete
        search/              search orchestration, offer cache (TTL)
        fares/               airline Net Fare calculator (VAT/GST, PSC)
        pricing/             pricing rules engine, quotes, rule lifecycle (see pricing.md); coupons (see coupons.md)
        ledger/              double-entry ledger, agency wallets, top-ups, statements, integrity check (see ledger.md)
        bookings/            booking service, state machine transitions, revalidation
        payments/            payment service, callbacks, verification
        tickets/             issuance, e-ticket PDF, invoice proxy
        admin/               dashboard, monitoring, booking ops
        notifications/       outbox, event messages, templates (see notifications.md)
        jobs/                durable job queue, scheduler, recurring tasks
    test/                    unit + integration + e2e, Buddha Air stub server
  web/                       Customer booking app
  admin/                     Admin dashboard
packages/
  shared/                    Booking statuses, DTO types shared by all apps
docs/
```

## Component diagram

```
 Customer browser ──► apps/web ──┐                      ┌──► Buddha Air API (sandbox/prod)
                                 │  HTTPS /api/*        │
 Staff browser ───► apps/admin ──┼──► apps/api ─────────┼──► eSewa / Khalti / Fonepay
   (and apps/cms)                │   (Express)          │
 Agency browser ─► apps/business ┤                      │
                                 │      │               └──► SMTP
                                 │      ▼
                                 │  PostgreSQL
```

The browsers never see airline or gateway credentials. All airline traffic is server-to-server.

## Provider abstraction

```ts
interface IAirlineProvider {
  readonly code: string;               // 'U4' (Buddha Air IATA code)
  readonly capabilities: ProviderCapabilities;  // holds, roundTrip, infants, cancellation, refund, invoice, flightStatus
  getSectors(): Promise<Sector[]>;
  search(q: SearchQuery): Promise<FlightOffer[]>;
  reserve(r: ReserveRequest): Promise<ReserveResult>;
  issueTicket(r: IssueRequest): Promise<IssueResult>;
  lookupTransaction(id: string): Promise<IssueResult | null>;
  getFlightStatus(from, to): Promise<FlightStatus[]>;
  downloadInvoice(pnr): Promise<InvoiceDocument>;
}
```

* `AirlineRegistry` holds every configured provider. Search fans out to all providers that serve the route and merges results; bookings store `provider_code` and are routed back to the same provider.
* Core modules (bookings, payments, tickets) depend only on the interface and the provider-neutral DTOs (`FlightOffer`, `IssueResult`, …). Nothing outside `integrations/airlines/buddha-air/` knows a Buddha Air field name.
* Capabilities drive the UI: e.g. `capabilities.cancellation === false` makes the customer app show "Request cancellation" (handled by operations) instead of an instant cancel.
* Adding an airline = add a folder implementing `IAirlineProvider`, plus an entry in
  `integrations/suppliers/definitions.ts`. See [suppliers.md](suppliers.md) for the supplier framework:
  `SupplierAdapter` base contract, Ops-managed enablement and encrypted credentials, health checks, and the
  per-supplier rate limit and circuit breaker.

`IPaymentGateway` follows the same pattern:

```ts
interface IPaymentGateway {
  code: 'esewa' | 'khalti' | 'fonepay' | 'dev';
  isConfigured(): boolean;
  initiate(p: PaymentInitiation): Promise<InitiationResult>;   // redirect URL or form POST
  verify(p: VerificationInput): Promise<VerificationResult>;   // server-to-server status check
}
```

## Cross-cutting concerns

| Concern | Implementation |
|---|---|
| Config | `config/env.ts` validates all env vars at boot. Production refuses to start with dev-only options (dev payment gateway, stub airline, default JWT secret) |
| Secrets | Only in env / secret manager. `.env` git-ignored, `.env.example` documented |
| Logging | pino JSON logs; `core/mask.ts` masks credentials, phone, email, names, PAN in logs and in `api_transactions` |
| Outbound HTTP | `core/http-client.ts`: timeout, retry only for idempotent GETs, records every call in `api_transactions` |
| Errors | `AppError` with stable `code` → JSON `{ error: { code, message } }`. Provider errors map to `PROVIDER_UNAVAILABLE`, `PROVIDER_TIMEOUT`, `PROVIDER_INVALID_RESPONSE`, `FARE_CHANGED`, `FLIGHT_UNAVAILABLE` |
| Auth | Customer, staff (Operations, CMS) and agency JWTs in separate httpOnly, SameSite cookies with separate secrets; bcrypt password hashes; session revocation via `token_version` |
| Authorisation | Permission-based RBAC: permissions defined in code, roles and grants stored in the DB and editable in Operations; maker-checker approvals for sensitive finance actions. See [identity-rbac.md](identity-rbac.md) |
| CSRF | SameSite cookies + mandatory `X-Requested-With: yatrahyve` header on state-changing requests + strict CORS allow-list |
| Rate limiting | Global limiter, stricter limits on search, auth and payment endpoints |
| Audit | `booking_status_history` (every state change, actor, reason) and `audit_logs` (every staff write, sign-ins, exports; append-only, with a viewer and a route-coverage test: [audit.md](audit.md)) |
| Background jobs | Durable `jobs` queue (claimed with `FOR UPDATE SKIP LOCKED`, leases, backoff retries) and a `job_schedules` scheduler that runs each recurring task on one instance. See [notifications.md](notifications.md) |
| Notifications | Transactional outbox: messages are recorded in the same transaction as the change and delivered by the job queue; templates editable in Operations. See [notifications.md](notifications.md) |

## Data model (summary)

See `apps/api/src/db/schema.ts` for the authoritative definition.

```
users ─< bookings >─ airlines          (bookings = order header: product_type FLIGHT|BUS|ESIM, channel B2C|B2B)
agencies ─< bookings
              │
              ├─< booking_segments        (selected flight snapshot; 1 one-way, 2 round-trip)
              ├─< booking_passengers
              ├─< reservations            (airline hold, expiry, raw ref)
              ├─< payments ─< payment_events
              ├─< tickets                 (per passenger per segment, only on airline confirmation)
              ├─< cancellations
              ├─< refunds
              ├─< notification_outbox ─< notifications (delivery log)
              └─< booking_status_history
staff_users ─< staff_user_roles >─ roles ─< role_permissions >─ permissions
agencies ─< agency_users ─< agency_user_roles >─ roles;  agencies ─< agency_status_history
approval_policies, approval_requests
airports, audit_logs, api_transactions,
flight_searches (search log), search_offers (TTL cache, purged — not inventory)
```

Key constraints:

* `bookings.reference` unique (customer-facing `YH…` code; legacy `EY…` refs remain valid), `bookings.idempotency_key` unique.
* `bookings.provider_transaction_id` unique — the `transaction_id` sent to Buddha Air.
* `payments`: unique `(gateway, gateway_reference)`; partial unique index allowing **one** `SUCCESS` payment per booking and one `PENDING` per booking.
* `tickets`: unique `(booking_id, passenger_id, segment_id)` ⇒ no double ticket rows.
* State transitions are compare-and-set updates (`UPDATE … WHERE id = ? AND status = ?`) inside a transaction that also writes history, so concurrent requests cannot double-issue.
