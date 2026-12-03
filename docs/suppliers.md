# YatraHyve — Supplier framework

Milestone 1.3. Code: `apps/api/src/integrations/suppliers/`, `apps/api/src/modules/suppliers/`,
`apps/api/src/core/supplier-guard.ts`, `apps/api/src/core/secret-box.ts`.

## Contracts

- `SupplierAdapter`: what every supplier offers. `code`, `name`, `productType`, `mode()`, `isConfigured()`,
  `healthCheck()`.
- Product contracts extend it. `IAirlineProvider` is the flight contract, `IBusSupplier` the bus contract
  (2.2, see [buses.md](buses.md)). The eSIM contract arrives with that product.
- The live adapters of each product sit in a `SupplierRegistry` (`ctx.airlines`, `ctx.buses`), refilled by the
  `SupplierManager` whenever Operations changes a supplier.
- `SUPPLIER_DEFINITIONS` (`integrations/suppliers/definitions.ts`) lists every supplier the code can talk to:
  its credential fields (and the env var each falls back to) and how to build the adapter.
- Buddha Air is wrapped, not rewritten. It gained `mode()` and a `healthCheck()` (the sector list: read-only,
  authenticated, cheap).

## What lives where

| Setting | Source | Why |
|---|---|---|
| Endpoint URL, sandbox/production/stub | Deployment env (`BUDDHA_AIR_ENV`, `BUDDHA_AIR_BASE_URL`) | Nobody can repoint production from a screen |
| Available in this deployment | Env (`BUDDHA_AIR_ENABLED`) | Deployment kill-switch |
| On/off for new bookings | Operations (`suppliers.enabled`) | Off = no new searches or bookings; existing bookings are still serviced (issuance, lookups) |
| Credentials | Operations (encrypted), else env | Rotating supplier passwords shouldn't need a deploy |
| Rate limit, circuit breaker | Operations (`suppliers.settings`) | Tune to what the supplier allows |

Changes apply immediately on the instance that handled them. Other instances pick them up within a
minute (`refreshIfChanged`).

## Modes and test inventory

`production` (live), `sandbox` (the supplier's test system) or `mock` ("Test inventory", our stub).
Operations and the public `/api/meta` (`testInventory`) label mock suppliers. Production refuses to start,
or to enable a supplier, if it would run a mock.

Mock suppliers today:
- the Buddha Air stub (`BUDDHA_AIR_ENV=stub`, tests and local development);
- `mock-bus`, the bus test operator (2.2). It has no credentials and is never enabled in production.

## Credentials

- AES-256-GCM with `SUPPLIER_CREDENTIALS_KEY`. Format `v1.<keyId>.<iv>.<tag>.<ciphertext>`.
- The supplier code is bound as associated data, so a ciphertext copied to another supplier won't decrypt.
- Write-only: the API returns only *which* fields are set and where each comes from ("stored",
  "environment", or not set). The audit log records field names, never values.
- Rotation: see [deployment.md](deployment.md#supplier-credentials-key-rotation).
- If stored credentials can't be decrypted, the supplier falls back to env values, the error is logged,
  and Operations can clear them.

## Rate limit and circuit breaker

Both run in the shared HTTP client (`core/http-client.ts`), per supplier, per API instance:

- **Rate limit:** a token bucket of `ratePerMinute` (default 300).
- **Circuit breaker:** opens after `breakerFailureThreshold` (default 5) consecutive *availability* failures
  (timeouts, unreachable, HTTP 5xx). A rejected request (4xx, bad credentials, business errors) proves the
  supplier is up and resets the count.
  - After `breakerCooldownSeconds` (default 30) one trial request goes through. Success closes the circuit;
    failure re-opens it.
  - Operations can resume it early.
- A refused request is **never sent**. It is logged in `api_transactions` as `CIRCUIT_OPEN` or
  `RATE_LIMITED` and surfaces as `PROVIDER_UNAVAILABLE`. Ticket issuance treats that like any other
  unreachable supplier: the booking stays `TICKET_ISSUANCE_PENDING` and reconciliation retries via
  transaction lookup. So a fast-fail can't double-issue a ticket or mark one as failed by mistake.
- Opening and closing the circuit are recorded in `supplier_health`.

## Health

`supplier_health` holds probes (every `SUPPLIER_HEALTH_INTERVAL_SECONDS`, default 300, and on demand from
Operations) and circuit events. History is kept for 7 days. Health status is derived in this order:

1. Switched off → **Disabled**.
2. Not configured → **Not configured**.
3. Circuit open, or the last probe failed within 30 min → **Down**.
4. Otherwise, from the 24 h success rate: 97% or more → **Healthy**, 85% or more → **Degraded**, below
   that → **Down**.

## Operations API (`/api/admin/suppliers`)

| Method | Path | Permission |
|---|---|---|
| GET | `/` | `supplier.view` |
| GET | `/:code/health` | `supplier.view` |
| PATCH | `/:code` (`enabled`, `priority`, `settings`) | `supplier.manage` |
| PUT | `/:code/credentials` (`values: {field: string \| null}`) | `supplier.manage` |
| DELETE | `/:code/credentials` | `supplier.manage` |
| POST | `/:code/health-check` | `supplier.manage` |
| POST | `/:code/circuit/reset` | `supplier.manage` |

Profiles, verification, contacts, commission agreements, settlement terms and route pauses are covered in
[supplier-management.md](supplier-management.md). Those endpoints sit under the same path.

## Adding a supplier

1. Implement the product contract (`IAirlineProvider`, `IBusSupplier`) in `integrations/<product>/<supplier>/`,
   including `mode()` and `healthCheck()`.
2. Add a `SUPPLIER_DEFINITIONS` entry with its credential fields.
3. Without real API docs, build it as `mode: 'mock'` so it's labelled Test inventory and can't reach production.
