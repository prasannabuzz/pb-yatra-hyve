# YatraHyve — Deployment & Operations

## 1. What must be obtained before go-live

| Item | From | Used for | Env var(s) |
|---|---|---|---|
| Sandbox + production base URLs | Buddha Air account manager | All airline calls | `BUDDHA_AIR_BASE_URL`, `BUDDHA_AIR_ENV` |
| API username / password / agency id | Buddha Air onboarding | Flight Search credentials | `BUDDHA_AIR_USERNAME`, `BUDDHA_AIR_PASSWORD`, `BUDDHA_AIR_AGENCY_ID` — or enter them in Operations → Suppliers |
| `X-SIGNATURE` algorithm & secret (if required) | Buddha Air | Request signing | `BUDDHA_AIR_SIGNING_MODE`, `BUDDHA_AIR_SIGNING_SECRET`, `BUDDHA_AIR_SIGNING_PAYLOAD` |
| Supplier credentials key (generate: `openssl rand -hex 32`, keep in your secret manager) | You | Encrypting supplier credentials stored from Operations | `SUPPLIER_CREDENTIALS_KEY` (+ `_PREVIOUS` while rotating) |
| Agency data key (generate: `openssl rand -hex 32`; a different key from the one above) | You | Encrypting agency customers' ID and passport numbers (5.3) | `AGENCY_DATA_KEY` (+ `_PREVIOUS` while rotating) |
| Sample responses for all 7 endpoints | Buddha Air sandbox | Confirm `buddha-air.mapper.ts` aliases | — |
| Agency balance top-up | Buddha Air | Ticket issuance bills this balance | — |
| Commission cap | Buddha Air contract | Upper limit for "Airline commission passed on" pricing rules | Operations → Pricing (legacy `FARE_COMMISSION_*_NPR` only seed the first rules) |
| eSewa merchant product code + secret | eSewa | Payments | `ESEWA_PRODUCT_CODE`, `ESEWA_SECRET_KEY`, `ESEWA_ENV` |
| Khalti live secret key | Khalti merchant dashboard | Payments | `KHALTI_SECRET_KEY`, `KHALTI_ENV` |
| Fonepay merchant code + secret; sandbox certification | Fonepay | Payments (adapter built from the spec, not certified) | `FONEPAY_MERCHANT_CODE`, `FONEPAY_SECRET_KEY`, `FONEPAY_ENV` |
| connectIPS merchant id, app id/name/password, signing key; register return URL `https://<api>/api/payments/callback/connectips` | NCHL / connectIPS | Payments (adapter built from the spec, not certified) | `CONNECTIPS_*` |
| Company bank account details for customer transfers | YatraHyve finance | Bank transfer method | Operations → Payment methods (not env) |
| SMTP credentials + verified sender domain (SPF/DKIM) | Email provider | All customer and agency emails (see [notifications.md](notifications.md)) | `SMTP_*` |
| SMS / WhatsApp / push provider | Not chosen | Optional channels; templates exist, delivery is skipped until a provider is connected | — |
| PAN number for invoicing (optional) | YatraHyve finance | `pan_no` on issue_ticket | `BUDDHA_AIR_PAN_NO` |

The open questions about the API itself are listed in `docs/buddha-air-api-analysis.md` → *Gaps and ambiguities*.

Go-live checklists by development step: [1 foundations](step1-go-live.md), [2 consumer site](step2-go-live.md),
[3 Operations](step3-go-live.md), [4 CMS](step4-go-live.md), [5 Business portal](step5-go-live.md),
[6 new products](step6-go-live.md) and [7 expansion](step7-go-live.md).

For the Step 6 products (eSIM, international flights, hotels, tours, insurance, rentals) see
[supplier-activation.md](supplier-activation.md).

For the Step 7 capabilities (languages, markets, the public API and webhooks, distribution, hierarchies,
storefronts, corporate travel and analytics) see [step7-go-live.md](step7-go-live.md).

## 2. Sandbox certification checklist

1. Fill `apps/api/.env` with sandbox values (`BUDDHA_AIR_ENV=sandbox`).
2. Run the live read-only suite and inspect the printed, masked payloads:
   ```bash
   npm run test:integration:sandbox -w @yatrahyve/api
   ```
   If any search items are reported as *dropped*, add the real field names to the alias lists at the top of `apps/api/src/integrations/airlines/buddha-air/buddha-air.mapper.ts` and add a unit test with the real (anonymised) response.
3. Opt-in hold test: `SANDBOX_RESERVE=1 npm run test:integration:sandbox -w @yatrahyve/api`.
4. Do one full booking through the UI with eSewa UAT, then confirm in the admin app:
   * booking `TICKETED`, ticket numbers present;
   * `api_transactions` show `issue-ticket` SUCCESS and payloads are masked;
   * invoice download works.
5. Force failures (wrong credentials, past hold expiry) and confirm the UI and admin show them correctly.
6. Payment methods ([payments.md](payments.md)): for each gateway you'll offer, switch it on in Operations →
   Payment methods, pay one booking in its sandbox, and check the payment is `SUCCESS` with a gateway
   reference. Fonepay and connectIPS must pass this before going live; they haven't been certified yet.
7. After upgrading, add `payment.config.manage` and `payment.bank.verify` to existing finance roles
   (Roles & permissions). New roles get them on first seed only.

## 3. Environments

| | Development | Staging | Production |
|---|---|---|---|
| Database | Embedded PGlite (`.data/`) | PostgreSQL | PostgreSQL (managed, PITR backups) |
| Buddha Air | `stub` or `sandbox` | `sandbox` | `production` |
| Payments | `DEV_PAYMENT_GATEWAY_ENABLED=true` and/or eSewa UAT | eSewa UAT / Khalti sandbox / Fonepay dev / connectIPS UAT | live |
| `COOKIE_SECURE` | false | true | true |

`NODE_ENV=production` refuses to start if: JWT secrets are defaults, the dev gateway is enabled, `BUDDHA_AIR_ENV=stub`, `DATABASE_URL` is not Postgres, `COOKIE_SECURE` is false, or rate limiting is disabled.

## 4. Deploying with Docker Compose

```bash
cp apps/api/.env.example apps/api/.env   # fill in production values, NODE_ENV=production
```

```bash
export POSTGRES_PASSWORD="$(openssl rand -base64 24)"
```

```bash
docker compose up -d --build
```

* `migrate` runs Drizzle migrations once, then `api` starts.
* `web` (nginx) serves the customer site on `:8080`, the admin site on `:8081`, the CMS on `:8082` and **YatraHyve Business** (the agency portal, 5.1) on `:8083`, all reverse-proxying `/api` to the API. The customer host returns 404 for `/api/admin/*` and `/api/b2b/*`; the Business host returns 404 for `/api/admin/*` and `/api/cms/admin/*`.
* Set `PUBLIC_BUSINESS_URL` to the Business host's public HTTPS origin (agency emails link there, and it is allowed by CORS). The Business host is public, because agencies register there, but is not indexed.
* Agency documents and signed contracts are stored in the `agency-docs` volume (`AGENCY_DOCS_DIR=/data/agency-docs`). They are KYC records: **back the volume up** with the database, and keep it off any public path. See [agencies.md](agencies.md).
* The customer host serves `/sitemap.xml` and `/robots.txt` from the CMS, and fills each page's head tags (title, description, canonical, Open Graph, JSON-LD) from `/api/cms/head` with SSI (4.4). Check after deploying: `curl -s https://<site>/destinations/pokhara | grep canonical`.
* **Languages (7.1).** Nepali is off in production until its translations have been reviewed. To offer it, build with `SITE_LANGUAGES=en,ne docker compose build web` (passed to the consumer site and the Business portal as `VITE_LANGUAGES`) and set the same `SITE_LANGUAGES=en,ne` in `apps/api/.env` (hreflang, sitemap, robots.txt). Before switching it on, follow the checklist in [languages.md](languages.md).
* **Markets (7.2).** Only Nepal is switched on at first. Before switching on another market in Operations → Markets, make sure each of its display currencies has a rate in force under Exchange rates, and its legal pages exist. Charges stay in rupees: see [markets.md](markets.md).
* **Public booking API (7.3).** `/api/v1` is served wherever `/api` is proxied; give agencies `PUBLIC_API_URL`/api/v1 (the OpenAPI document is at `/api/v1/openapi.json`). Agencies' IP allowlists rely on the real client address: keep `TRUST_PROXY=true`, and if another load balancer sits in front of nginx, pass the client address through first. Webhook signing secrets are encrypted with `AGENCY_DATA_KEY`. See [public-api.md](public-api.md).
* **Supplier distribution (7.4).** Nothing to configure. Agreements are set up in Operations → Distribution by people with `distribution.manage` (Operations and Agency managers), and need a second person to activate. See [distribution.md](distribution.md).
* **Agency hierarchies (7.5).** `AGENCY_HIERARCHY_MAX_DEPTH` (default 1) is now only the depth for agencies outside any agency group. Deeper networks (up to 5 levels) are set per group in Operations → Agency groups (`agency.manage`). Migration 0041 changes nothing for existing agencies. See [agency-hierarchies.md](agency-hierarchies.md).
* **Corporate travel (7.7).** Nothing to configure. Company accounts are created in Operations → Agencies → *New account* or by an agency as a sub-account; the `corporate.invoices` task issues monthly invoices where jobs run (`JOBS_ENABLED=true`). See [corporate-travel.md](corporate-travel.md).
* **White-label storefronts (7.6).** Agencies' storefronts are served by the customer host (`:8080`) for any host name. Set `STOREFRONT_BASE_DOMAIN`, add wildcard DNS and set up certificates on demand: see [White-label storefronts](#white-label-storefronts-76) below and [storefronts.md](storefronts.md).
* Put TLS in front (load balancer, Caddy or certbot). Set `PUBLIC_WEB_URL`, `PUBLIC_ADMIN_URL` and `PUBLIC_API_URL` to the public HTTPS origins (`PUBLIC_API_URL` = customer origin, because `/api` is proxied there; eSewa/Khalti call back to it).
* Restrict the admin host (`:8081`) by VPN or IP allow-list at the edge.
* Create the first admin: set `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` and run
  ```bash
  docker compose run --rm api node dist/db/seed-cli.js
  ```
  then remove the bootstrap password from the env file.

These Docker files were written but **not built in this environment** (no Docker daemon was running); build them once in CI before relying on them.

### White-label storefronts (7.6)

1. Choose the storefronts' base domain and set it in `apps/api/.env`, e.g. `STOREFRONT_BASE_DOMAIN=shops.yatrahyve.com`
   (default `localhost`, for development). Storefront links in emails and payment returns use
   `https://<name>.<base domain>`, with the scheme and port of `PUBLIC_WEB_URL`.
2. DNS: a wildcard record `*.shops.yatrahyve.com` pointing at the customer host's TLS proxy.
3. Certificates:
   - Subdomains: a wildcard certificate for `*.shops.yatrahyve.com` (DNS-01 challenge).
   - Agencies' own domains: issued on demand when the first visitor arrives. The proxy asks the API first, so
     certificates are only issued for live storefronts. With Caddy:
     ```
     {
       on_demand_tls {
         ask http://api:4000/api/storefronts/domain-check
       }
     }
     https:// {
       tls {
         on_demand
       }
       reverse_proxy web:8080
     }
     ```
     The check answers 200 for a live storefront's subdomain or verified domain and 404 otherwise; it is rate-limited.
4. Keep the original `Host` header through every proxy (nginx's customer server already passes `$host` to the
   API). The API decides which storefront a request is for from it.
5. Agencies point their domain at their subdomain with a CNAME, after verifying it with the TXT record the portal shows.

Nothing else changes for YatraHyve's own hosts. A storefront address that isn't live shows *This site is not
available*.

### Analytics (7.8)

- `ANALYTICS_RETENTION_DAYS` (default 395, allowed 30–1100): how long anonymous funnel events are kept. The daily
  `analytics.retention` task deletes older ones. Set it to match the privacy notice.
- Keep `X-YatraHyve-Visit`, `Sec-GPC` and `DNT` request headers through every proxy. Without the visit header
  nothing is recorded.
- Scheduled reports need the email channel. The `analytics.saved-reports` task sends due reports every 15 minutes.
  The jobs runner must be on (`JOBS_ENABLED`).
- Update the privacy notice: anonymous usage measurement, *Privacy choices* in the footer, GPC and Do Not Track
  honoured, nothing personal stored. See [analytics.md](analytics.md).

## 5. Database migrations

* Schema source: `apps/api/src/db/schema.ts`. Generate after changes: `npm run db:generate -w @yatrahyve/api` (commit the SQL in `apps/api/drizzle/`).
* Apply: `npm run db:migrate -w @yatrahyve/api` (or the `migrate` compose service). Migrations are forward-only; take a backup before applying in production.

## 6. Scaling notes

* The API is stateless (JWT cookies, DB-backed offer cache), so it can run several replicas behind a load balancer.
* Background work (since 1.6): `JOBS_ENABLED=true` on **at least one** replica, or message retries and recurring tasks (reconciliation, ledger check, travel reminders, housekeeping) never run. It is safe on every replica: jobs are claimed with `SKIP LOCKED` and each recurring task runs on one replica at a time. `JOB_POLL_SECONDS` (default 5) sets how often the queue is polled. See [notifications.md](notifications.md#running-several-instances).
* The ledger check (`LEDGER_CHECK_INTERVAL_MINUTES`, default 60, minimum 5) is a recurring task. Alert on the log line `LEDGER CHECK FAILED` or a failed *Ledger check* in Operations → Background jobs; see [ledger.md](ledger.md#reconciliation).
* Agency top-ups are verified against your bank statement. Give the finance team read access to the deposit account before onboarding agencies.
* Rate limits are per-process (in-memory). With several replicas, put a shared limiter at the edge or swap `express-rate-limit`'s store for Redis.

## 7. Monitoring

| Signal | Where |
|---|---|
| Structured JSON logs (pino) | stdout → your log stack. Credentials and PII are redacted. |
| Health | `GET /api/health` (used by Docker `HEALTHCHECK`) |
| Airline/gateway call success, latency, failures | Admin → Integrations (from `api_transactions`) |
| Stuck bookings | Admin dashboard tiles: *Paid, awaiting ticket*, *Failed*, *Needs attention* |
| Messages and jobs | Operations → Notifications (failed / skipped messages, channel status) and → Background jobs (failed jobs, last run of each task). Logs: `Job failed permanently`, `Scheduled task failed`, `not configured — message skipped` |
| Alert suggestions | `TICKETING_FAILED` count > 0; `api_transactions` with `AUTH_FAILED`; Buddha Air search failure rate > 20% for 5 min; payments `PENDING` > 15 min |

Retention: purge `api_transactions` older than your policy (e.g. 180 days); search offers are purged automatically after 1 hour.

## 8. Operational runbook

| Situation | Action |
|---|---|
| Booking `TICKET_ISSUANCE_PENDING` for minutes | Worker checks Transaction Lookup each minute. Admin → booking → *Reconcile*. After `TICKETING_MAX_LOOKUPS` it becomes `TICKETING_FAILED`. |
| `TICKETING_FAILED` | Check API call payloads in admin. If the airline confirms offline that it issued, use *Retry ticketing* (it runs a lookup first and does not re-issue if issued). Otherwise *Start refund*. |
| Cancellation request | Process with Buddha Air (no API), then Approve/Reject in admin with a note and refund amount. |
| Refund pending | Finance refunds in the gateway merchant portal and records the gateway reference in Admin → Refunds. |
| Duplicate payment | Shown as payment `REFUNDED` + refund `PENDING`; process like any refund. |

## Supplier credentials key rotation

1. Generate a new key (`openssl rand -hex 32`).
2. Deploy with `SUPPLIER_CREDENTIALS_KEY=<new>` and `SUPPLIER_CREDENTIALS_KEY_PREVIOUS=<old>`. At boot every
   stored secret is decrypted with the old key and re-encrypted with the new one.
3. Once every instance runs the new config, remove `SUPPLIER_CREDENTIALS_KEY_PREVIOUS`.

The agency data key (`AGENCY_DATA_KEY`) rotates the same way: deploy the new key with the old one in
`AGENCY_DATA_KEY_PREVIOUS`; at boot every stored ID number is re-encrypted; then remove the old key. If it is
lost, the stored ID numbers can't be read; agencies see the last four characters and enter the numbers again.

If the key is lost, stored credentials can't be recovered. Operations shows the supplier falling back to env
config. Clear the stored credentials (Suppliers → Update…, or `DELETE /api/admin/suppliers/:code/credentials`)
and enter them again.

