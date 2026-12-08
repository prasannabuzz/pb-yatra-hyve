# YatraHyve

Travel booking and distribution platform for Nepal. It serves travellers through a consumer site and travel agencies through a Business portal and a public API, with Operations and CMS apps for staff.

Every product sits behind its own supplier contract (for domestic flights, `IAirlineProvider`), so the core never depends on one supplier's code. Buddha Air (Reservation API V2) is the first airline.

## Apps and packages

| App | Path | Dev URL |
|---|---|---|
| API (Express + PostgreSQL) | `apps/api` | http://localhost:4000 |
| Consumer booking site | `apps/web` | http://localhost:5173 |
| Operations (admin) | `apps/admin` | http://localhost:5174 |
| CMS (website content) | `apps/cms` | http://localhost:5175/cms |
| YatraHyve Business (agency portal) | `apps/business` | http://localhost:5176 |
| Shared types and state machines | `packages/shared` | — |
| Design tokens and shared UI | `packages/ui` | — |

## Products

| Product | Supplier today |
|---|---|
| Domestic flights | Buddha Air adapter (needs credentials), or a local stub |
| Buses | Test operator only |
| International flights | Test supplier only |
| Hotels | Test supplier only |
| Travel eSIM | Test supplier. The Airalo adapter is built but not yet run against Airalo's sandbox, so it is off |
| Tours and activities | Own inventory, managed in Operations |
| Car with driver | Own partner fleet, managed in Operations, plus a test supplier |
| Travel insurance | Test insurer only. The product is switched off by default |

Test suppliers are labelled as test inventory and are refused or disabled in production. What each product needs before it can sell for real is in [Supplier activation](docs/supplier-activation.md) and [Deployment](docs/deployment.md).

## Platform capabilities

- **Customers:** accounts, saved travellers, bookings and e-tickets, cancellation and refund tracking, support requests.
- **Payments:** eSewa, Khalti, Fonepay and connectIPS gateways (Fonepay and connectIPS are not yet certified), bank transfer, agency wallet, and a simulated gateway for development. All charges are in Nepali rupees.
- **Operations:** bookings, pricing rules and coupons, finance and reconciliation, ledger, suppliers, customers, support, reporting, analytics, roles and audit trail.
- **CMS:** homepage, banners, promotions, destinations, routes, articles, pages, navigation and SEO, with draft → review → approve → publish or schedule, version history and preview. Marketing consent and email campaigns.
- **Agencies:** registration and verification, B2B booking, own markup and commissions, wallet and credit, sub-agents and agency hierarchies, white-label storefronts, corporate travel.
- **Expansion:** public booking API at `/api/v1`, supplier distribution, markets and display currencies, English and Nepali (the Nepali translations are drafts awaiting review and are off in production by default).

Progress by milestone is in [PROGRESS.md](docs/PROGRESS.md).

## Quick start (local, no credentials needed)

Requires Node 20+.

```bash
npm install
```

```bash
cp apps/api/.env.example apps/api/.env
```

For a fully local run, set these in `apps/api/.env`. They use the **Buddha Air stub**, a test double whose flights are not real, and the simulated payment gateway:

```
BUDDHA_AIR_ENV=stub
BUDDHA_AIR_BASE_URL=http://127.0.0.1:4010
BUDDHA_AIR_USERNAME=stub-user
BUDDHA_AIR_PASSWORD=stub-pass
BUDDHA_AIR_AGENCY_ID=stub
DEV_PAYMENT_GATEWAY_ENABLED=true

# Super Admin: signs in to both Operations and the CMS
ADMIN_BOOTSTRAP_EMAIL=admin@yatrahyve.local
ADMIN_BOOTSTRAP_PASSWORD=<choose 12+ chars>

# Optional: a separate CMS Administrator with no Operations access (use a different email)
CMS_BOOTSTRAP_EMAIL=cms@yatrahyve.local
CMS_BOOTSTRAP_PASSWORD=<choose 12+ chars>
```

Without `DATABASE_URL`, the API uses an embedded PostgreSQL (PGlite) in `apps/api/.data`, so no database server is needed. Run the seed **before** starting the API, because the embedded database can be used by only one process at a time:

```bash
npm run db:seed -w @yatrahyve/api
```

Start the airline stub and leave it running:

```bash
npm run stub:buddha -w @yatrahyve/api
```

In a second terminal, start the API and all four web apps:

```bash
npm run dev
```

Good to know:

- The consumer site shows a "Test environment" banner whenever the airline isn't in production mode.
- With the embedded database, the API adds a sample USD exchange rate at start, so international flights and hotels (priced in USD by their test suppliers) can be searched. See [exchange rates](docs/products-and-fx.md#exchange-rates).
- To try the agency side, register an agency at http://localhost:5176, upload its documents and submit it, then approve it in Operations → Agencies.
- Without SMTP settings no email is sent. One-time codes are written to the API log in development.
- To use the real Buddha Air sandbox, set `BUDDHA_AIR_ENV=sandbox` with the base URL and credentials from your Buddha Air account manager, and don't run the stub. Without them, domestic flight search returns a "not configured" error and never shows made-up flights.
- Buddha Air quotes foreign nationals in USD. Those fares are shown for comparison but can't be booked online yet.

Every setting is described in [`apps/api/.env.example`](apps/api/.env.example).

## Commands

Run these from the repository root.

| Command | What it does |
|---|---|
| `npm run dev` | API and all four web apps |
| `npm run dev:api`, `dev:web`, `dev:admin`, `dev:cms`, `dev:business` | One app (each is run as `npm run <name>`) |
| `npm run build` | Build every workspace that has a build step |
| `npm run typecheck` | Type-check every workspace that has a type-check step |
| `npm test` | API unit and integration tests |
| `npm run db:seed -w @yatrahyve/api` | Seed the database and create the bootstrap staff |
| `npm run db:migrate -w @yatrahyve/api` | Apply database migrations |
| `npm run db:generate -w @yatrahyve/api` | Generate a migration from schema changes |

## Tests

```bash
npm test
```

Unit and HTTP/database integration tests for the API, in `apps/api/test`.

Live Buddha Air sandbox tests are opt-in and never issue tickets. They are read-only unless `SANDBOX_RESERVE=1`, which also holds a seat. They don't read `apps/api/.env` themselves, so load it first:

```bash
(set -a; source apps/api/.env; set +a; npm run test:integration:sandbox -w @yatrahyve/api)
```

## Design previews

Three ways to look at the interfaces on demo data, without touching real bookings or payments:

| Preview | What it shows | How to open it |
|---|---|---|
| In-app preview | Redesigned consumer app and Operations console | `npm run dev:web`, then http://localhost:5173/design-preview ([guide](docs/redesign-and-design-preview.md)) |
| Design Preview V1 | Redesign proposals for all four apps | `node design-preview/serve.mjs`, then http://localhost:5177/design-preview ([guide](design-preview/README.md)) |
| Design Preview V2 | The four production apps as built, on demo data | `node design-preview-v2/serve.mjs`, then http://localhost:5178/design-preview-v2 ([guide](design-preview-v2/README.md)) |

V1 and V2 borrow their build tools from the repository's `node_modules`, so run `npm install` first.

## Deployment

[`docker-compose.yml`](docker-compose.yml) runs PostgreSQL, the migrations, the API and nginx:

| Site | Port |
|---|---|
| Consumer site and agency storefronts | 8080 |
| Operations | 8081 |
| CMS (under `/cms`) | 8082 |
| YatraHyve Business | 8083 |

Production needs its own secrets, keys and database, and the API refuses to start with unsafe settings. Follow [Deployment](docs/deployment.md) before running it; that page also notes that the Docker files still need a first build to verify them. There is a go-live checklist for each development step: [1](docs/step1-go-live.md), [2](docs/step2-go-live.md), [3](docs/step3-go-live.md), [4](docs/step4-go-live.md), [5](docs/step5-go-live.md), [6](docs/step6-go-live.md), [7](docs/step7-go-live.md).

## Buddha Air API: what is and isn't supported

- **Supported and implemented:** sectors, one-way and round-trip search, hold, ticket issuance, transaction lookup, flight status, invoice download.
- **Not in the API, handled by YatraHyve:** fare revalidation (search again before holding), e-ticket PDF (generated from airline-confirmed data), payment collection, cancellation and refunds (request → operations → finance, tracked in Operations).
- **Not possible online:** infants (the API has no infant field).

Response formats are undocumented. [The API analysis](docs/buddha-air-api-analysis.md) lists what still has to be confirmed with Buddha Air.

## Documentation

**Start here:** [Progress](docs/PROGRESS.md) · [Architecture](docs/system-architecture.md) · [Booking workflow](docs/booking-workflow.md) · [Deployment](docs/deployment.md) · [Original plan](docs/step-0-assessment.md)

**Core platform:** [Identity and roles](docs/identity-rbac.md) · [Suppliers](docs/suppliers.md) · [Pricing](docs/pricing.md) · [Payments](docs/payments.md) · [Ledger](docs/ledger.md) · [Notifications and jobs](docs/notifications.md) · [Products, exchange rates and documents](docs/products-and-fx.md)

**Products:** [Buddha Air API](docs/buddha-air-api-analysis.md) · [Buses](docs/buses.md) · [International flights](docs/international-flights.md) · [Hotels](docs/hotels.md) · [eSIM](docs/esim.md) · [Tours](docs/tours.md) · [Rentals](docs/rentals.md) · [Insurance](docs/insurance.md) · [Supplier activation](docs/supplier-activation.md)

**Customers and operations:** [Customer accounts](docs/customer-accounts.md) · [Booking operations](docs/booking-operations.md) · [Customer management](docs/customer-management.md) · [Supplier management](docs/supplier-management.md) · [Finance](docs/finance.md) · [Support](docs/support.md) · [Reporting](docs/reporting.md) · [Analytics](docs/analytics.md) · [Audit trail](docs/audit.md)

**Content and marketing:** [CMS](docs/cms-architecture.md) · [Coupons](docs/coupons.md) · [Marketing](docs/marketing.md)

**Agencies:** [Registration](docs/agencies.md) · [B2B booking](docs/b2b-booking.md) · [Customers](docs/agency-customers.md) · [Pricing and commissions](docs/agency-pricing.md) · [Wallet](docs/agency-wallet.md) · [Sub-agents](docs/sub-agents.md) · [Dashboard, reports and staff](docs/agency-reports.md) · [Hierarchies](docs/agency-hierarchies.md) · [Storefronts](docs/storefronts.md) · [Corporate travel](docs/corporate-travel.md)

**Expansion:** [Languages](docs/languages.md) · [Markets](docs/markets.md) · [Public API](docs/public-api.md) · [Supplier distribution](docs/distribution.md) · [Go-live checklist](docs/step7-go-live.md)
