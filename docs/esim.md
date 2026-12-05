# Travel eSIM (6.2)

Customers and agencies buy a data eSIM for a trip abroad: they choose a destination, compare plans, pay, and get
the QR code and installation steps by email and on the booking. Prices come from a supplier catalogue in US
dollars and are sold in rupees at Finance's exchange rate (see [products-and-fx.md](products-and-fx.md)).

**Supplier status:** the Airalo adapter is written from Airalo's published partner API v2 documentation but has
**not** been run against Airalo's sandbox, so it is off (`AIRALO_ENABLED=false`). Bookings use the **test
supplier** (`mock-esim`): a fixed catalogue of 26 plans whose QR codes can't be installed. Everything a test eSIM
produces is marked as a test (badges, PDF banner and watermark, `testInventory` in the API). Production refuses
the test supplier.

## Contract

`IEsimSupplier` (`apps/api/src/integrations/esim/types.ts`), shaped after Airalo:

| Call | What it does |
| --- | --- |
| `listPackages()` | The whole catalogue: per package the country or region, the countries it covers, operator, data (MB or unlimited), validity in days, voice and SMS, networks (country, name, 4G/5G), fair-use text, KYC and top-up flags, net price and currency, suggested retail price. Top-ups are skipped. |
| `order({ bookingId, packageId, quantity, reference })` | Orders `quantity` eSIMs. Returns `DELIVERED` with the eSIMs (ICCID, LPA string, iPhone/Android one-tap links) and installation steps, `PENDING` (no answer, throttled, partial), or `FAILED` with `retryable`. |
| `lookupOrder(reference, bookingId)` | Finds an order by our reference (Airalo: the order `description`, matched exactly). Used before every order and before refunding, so nothing is bought twice. |
| `usage(iccid)` | Data used and left, status, expiry. |

Capabilities: `orderLookup`, `usage`, `topUp` (no top-ups are sold yet).

### Airalo mapping (`integrations/esim/airalo/`)

| Airalo v2 | Ours |
| --- | --- |
| `POST /v2/token` (form: `client_id`, `client_secret`, `grant_type=client_credentials`) | Token cached up to 23 h (or `expires_in` − 5 min); one request at a time (Airalo allows 3 a minute); renewed once on a 401. |
| `GET /v2/packages?limit=1000&page=n` | `data[]` (country or region) → `operators[]` → `packages[]`; `prices.net_price.USD`; paged with `meta.current_page` / `last_page`. A country's `country_code` makes it LOCAL; `world*` is GLOBAL, other slugs REGIONAL. Anything without an id, days, price or data is dropped and counted. |
| `POST /v2/orders` (`quantity`, `package_id`, `type=sim`, `description`=our reference) | `data.sims[]`: `iccid`, `qrcode` ("LPA:1$…") or `lpa`+`matching_id`, `direct_apple_installation_url`; `qrcode_installation` / `manual_installation` HTML as steps. Fewer eSIMs than ordered → PENDING. |
| `GET /v2/orders?filter[description]=…&include=sims,status` | The filter is a LIKE match: only an order whose description equals our reference counts. `failed`/`refunded` → FAILED. |
| `GET /v2/sims/{iccid}/instructions` | iOS (else Android) steps: QR, manual, network (APN, roaming). Falls back to the order's own steps. |
| `GET /v2/sims/{iccid}/usage` | `remaining`, `total`, `status`, `expired_at`. |
| 422 errors (`data` per field, `meta.message`) | Stock, maintenance or credit problems are retryable; anything else (invalid package…) is permanent. Code 83 or HTTP 429 (identical request within a second) → PENDING, then looked up. |
| Timeout or no answer on an order | PENDING, then looked up: never re-ordered blindly. |

Secrets never reach the supplier call log: `client_secret`, `access_token`, `lpa`, `qrcode`, `matching_id`,
activation codes and install links are masked (`core/mask.ts`).

### Before switching Airalo on (sandbox checklist)

1. Put the sandbox client id and secret in Operations → Suppliers → Airalo (stored encrypted), `AIRALO_MODE=sandbox`.
2. Health check, then **Sync now** on Operations → Travel eSIM: compare the package count, a few prices and the
   networks with Airalo's partner dashboard. Check `droppedItems` in the sync log.
3. Confirm the order body: the docs show `multipart/form-data`; we send JSON. If Airalo refuses JSON, switch the
   order call to a form body (`AiraloEsimSupplier.order`).
4. Book one eSIM end to end; check the order appears in Airalo with our reference as its description, and that
   `lookupOrder` finds it.
5. Check the instructions endpoint and the usage endpoint on that ICCID.
6. Force a timeout (very low `AIRALO_ORDER_TIMEOUT_MS`) and check the job finds the order by lookup instead of
   ordering again.
7. Only then: `AIRALO_ENABLED=true`, switch off `ESIM_MOCK_ENABLED`, and for production `AIRALO_MODE=production`
   with production credentials (production refuses sandbox).

Not used yet: Airalo's asynchronous orders and webhooks, top-ups, and the `/v2/sims` listing.

## Catalogue

- `esim_packages` holds the synced catalogue per supplier (unique supplier + package id), with the supplier price
  (4 decimals) and currency, suggested retail price, networks and flags.
- **Sync** (`esim.sync` schedule, every `ESIM_SYNC_INTERVAL_HOURS`, default 24; also at boot for a supplier with no
  packages yet; Operations → **Sync now**): new packages are added, existing ones updated (price changes counted),
  packages the supplier no longer lists are marked inactive (not deleted). A sync that returns **no packages**
  changes nothing and is recorded as failed. Each run is kept in `esim_sync_runs`.
- **Hidden packages:** Operations can take a package off sale with a reason (`supplier.manage`, audited
  `esim.package.hide` / `esim.package.show`). It stays hidden across syncs. Bookings already made are unaffected.

## Search and pricing

- `GET /api/esim/destinations`: countries and regions with packages on sale and the cheapest price for the
  channel.
- `GET /api/esim/packages?destination=TH`: the country's own plans plus regional and global plans that cover it.
  A region code (`asia`) returns that region's plans.
- Each package is priced per eSIM in rupees: the supplier's dollar price × Finance's quoting rate (with its
  buffer), then the pricing rules for product `ESIM` (markup, service fee, discounts, supplier commission; route
  rules match on the destination). For the portal, agency commission and the agency's own markup (per eSIM, set per
  destination; limit NPR 0–1,000 by default).
- No exchange rate for the currency → the package isn't shown (and Operations sees "No exchange rate").

## Booking and delivery

- `POST /api/esim/bookings` (and `/api/b2b/esim/bookings`): package, quantity (1–5, one per phone), contact,
  coupon (consumer only), `Idempotency-Key`. The booking stores a snapshot of the package, the unit supplier price
  and currency, and the exchange rate (`supplier_currency`, `supplier_amount`, `fx_rate`, `fx_rate_id`).
- Status: `PASSENGER_DETAILS_SUBMITTED` → paid straight away (no supplier hold). The price is held for
  `ESIM_PAYMENT_MINUTES` (30); unpaid bookings expire. Cancelling before payment is immediate.
- After payment, `issueTickets` claims the booking (`TICKET_ISSUANCE_PENDING`) and queues the `esim.deliver` job
  (`ESIM_DELIVERY_ATTEMPTS`, default 6, with the usual backoff). The job:
  1. looks the order up by reference `<booking reference>-<attempt>`;
  2. otherwise orders;
  3. delivered → the eSIMs are stored, the booking becomes **TICKETED** (`pnr` = supplier order code), the ledger
     is posted (with the dollar amount), and the *eSIM delivered* email goes out with the PDF;
  4. still pending or a retryable refusal → retried later;
  5. permanent refusal, or every attempt used → **TICKETING_FAILED**, *eSIM delayed* email to the customer, and the
     booking appears under Operations → Travel eSIM → Orders → Failed.
- If the supplier charged a different amount from the booked price, the timeline says so.
- **Activation codes** (LPA, one-tap links) are encrypted at rest (`personalDataBox`, bound to each eSIM row). Only
  the customer's view and the agency's view reveal them (QR image, SM-DP+ address, activation code); Operations
  sees ICCIDs only.
- **After delivery an eSIM can't be cancelled** (the cancellation quote says why).

### Failed deliveries

- **Retry:** Operations → booking → *Retry eSIM delivery* (`booking.ticketing.retry`). It first looks up the last
  order (it may have gone through late); otherwise it queues a new attempt with a fresh reference.
- **Refund:** Operations can start a refund at once. Otherwise the hourly `esim.refund-undelivered` schedule
  requests a refund for bookings still failed after `ESIM_AUTO_REFUND_HOURS` (24), after one last lookup: an eSIM
  delivered late is recorded as delivered, not refunded. The refund then goes through Finance's approval like
  every refund; an agency booking is refunded to its wallet.

## Documents and notifications

- `GET /bookings/:ref/eticket.pdf` returns the **eSIM details PDF**: one page per eSIM with the QR code, ICCID,
  SM-DP+ address, activation code and steps; test eSIMs carry a banner and watermark.
- Events `ESIM_DELIVERED` (email with the PDF; SMS template off) and `ESIM_DELIVERY_DELAYED` (email, mentions the
  refund window). eSIM bookings don't send the flight "payment received" email.

## Operations

Operations → **Travel eSIM** (`/esim`):
- **Orders** (`booking.view`): paid eSIM bookings filtered by delivery (waiting, failed, delivered), attempts and the
  last error.
- **Packages** (`supplier.view`; hide/show needs `supplier.manage`): search, on sale / hidden / no longer offered,
  supplier cost and the consumer price now.
- **Catalogue sync** (`supplier.view`; *Sync now* needs `supplier.manage`, audited `esim.sync`): run history.
- The booking page shows the eSIM panel: plan, delivery attempts, supplier order, ICCIDs and a data-usage check.

Admin API (under `/api/admin`): `GET /esim/packages`, `PUT /esim/packages/:id/visibility`, `GET /esim/sync-runs`,
`POST /esim/sync`, `GET /esim/orders`, `GET /bookings/:ref/esim/usage/:iccid`.

## Configuration

| Variable | Default | |
| --- | --- | --- |
| `ESIM_MOCK_ENABLED` | `true` | Test supplier (never in production) |
| `ESIM_PAYMENT_MINUTES` | 30 | How long the price is held before payment |
| `ESIM_DELIVERY_ATTEMPTS` | 6 | Delivery job attempts |
| `ESIM_AUTO_REFUND_HOURS` | 24 | Failed deliveries refunded after this |
| `ESIM_SYNC_INTERVAL_HOURS` | 24 | Catalogue sync |
| `AIRALO_ENABLED` | `false` | See the checklist above |
| `AIRALO_MODE` | `sandbox` | `sandbox` or `production` (Airalo uses one host; the account decides) |
| `AIRALO_BASE_URL` | `https://partners-api.airalo.com` | |
| `AIRALO_CLIENT_ID`, `AIRALO_CLIENT_SECRET` | — | Or stored in Operations → Suppliers |
| `AIRALO_TIMEOUT_MS`, `AIRALO_ORDER_TIMEOUT_MS` | 20000, 60000 | |
