# Public booking API (7.3)

A versioned API at `/api/v1` for agencies' own programs: their booking sites, apps and back-office systems. It
runs over the same services as the Business portal, so prices, markups, commissions, wallet and credit,
documents and cancellation rules are the agency's own, exactly as in the portal. The API is for **agencies
first**: it pays from the agency's wallet (balance plus credit) and from nothing else.

The OpenAPI 3.1 document is at `GET /api/v1/openapi.json`. It needs no key. Request bodies and queries are
generated from the same Zod schemas the routes validate with, so they can't drift from what the API accepts.
A test checks that every documented route exists.

## What it covers

All eight products: flights in Nepal, international flights, hotels, buses, car with driver, travel eSIM, tours
and activities, and travel insurance. For each product, the API offers:

- **Search:** the product's look-ups and search (cities, airports, destinations and so on).
- **Offer check:** a quote or re-price before booking, where the supplier offers one.
- **Book:** a booking held in the agency's name. A flight in Nepal can be held again with `/bookings/{ref}/reserve`.

These apply to every product:

- **Pay:** `POST /bookings/{ref}/pay` with `{"method":"wallet"}`. Any other method is refused.
- **Retrieve:** `GET /bookings` (with filters) and `GET /bookings/{ref}`.
- **Documents:** the e-ticket, voucher or policy PDF, and invoice PDFs.
- **Cancel:** a quote under the supplier's rules (`GET /bookings/{ref}/cancellation`), then `POST /bookings/{ref}/cancel`.
- **Catalogue:** `GET /catalog`, the products the agency can sell right now.

## API clients and keys

An agency admin manages API clients in the portal under **Developers**. This needs the `b2b.api.manage`
permission, which only Agency admins have by default.

- **The acting user.** A client belongs to the agency and acts as the agency user who created it. Its calls have
  that user's permissions, narrowed to the client's **scopes**: `search`, `book`, `pay`, `read` and `cancel`.
  If that user loses a permission, or is switched off, the client loses it too. Bookings show that user as the
  booker, and the audit trail records the API client.
- **Keys.** A key looks like `yh_live_<8 hex>_<43 characters>`, or `yh_test_…` for a sandbox key. It is shown
  **once**, when it is made. Only a SHA-256 hash of the secret part is stored, so YatraHyve can't show it again.
  A client may have two active keys at once, so a key can be rotated without downtime: make a new key, deploy it,
  then revoke the old one. An agency may have up to 10 active clients.
- **Authentication.** Send `Authorization: Bearer <key>`. Calls skip cookies and CSRF checks. Every answer says
  which environment answered in `YatraHyve-Environment: live|sandbox`.
- **IP allowlist.** This is optional. It holds addresses or CIDR ranges, IPv4 or IPv6. When it is set, calls from
  any other address are refused (403). The address is the one the API sees, so behind proxies `TRUST_PROXY`
  must be right (see below).
- **Rate limit.** Each client has its own limit per minute (60 by default, up to 600). Every answer carries
  `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`. Over the limit, the answer is 429.
  The count is kept **in each API process**, so with several API instances each one allows the limit.
- **Call log.** Each call from a known client is logged after it is answered: method, route, status, time
  taken, IP, error code, Idempotency-Key and booking reference. Bodies are **not** kept. Refusals are logged too,
  once the key has been recognised. Agencies see their log in the portal. Operations sees it for every
  client. Logs are pruned after 90 days.

## Idempotency

Creating a booking, holding a flight again, paying and cancelling all **require** an `Idempotency-Key` header:
8–80 letters, digits, `-` or `_`.

- A retry with the same key and the same request gets the first answer again, with `Idempotent-Replayed: true`.
- The same key with a different request is refused: 422 `IDEMPOTENCY_KEY_REUSED`.
- A retry while the first request is still running is refused: 409 `IDEMPOTENCY_IN_PROGRESS`.
- A 5xx or 429 answer isn't stored, so that request can be retried with the same key.
- Keys belong to the client, so two clients can use the same key without conflict. Records are kept for 7 days.

## Sandbox

A sandbox client (`yh_test_…` keys) works only against **test suppliers**: suppliers whose mode isn't
`production`. Within the sandbox:

- a production supplier is hidden from search, and is refused if reached directly (403 `SANDBOX_LIVE_SUPPLIER`).
  The booking service checks this again when it saves a booking;
- a sandbox client sees only bookings made by sandbox clients, and a live client sees everything else.

Things to know:

- **Tours and own rentals have no test supplier.** They are YatraHyve's own inventory, which always counts as
  production, so they can't be booked in the sandbox.
- **In production, mock suppliers can't be switched on.** The sandbox there reaches only suppliers set to a
  supplier's own sandbox mode. If none is set up, sandbox search returns nothing.
- **Sandbox payments are real wallet entries** on that deployment. They post to the agency's wallet and ledger
  like any other payment. Use a sandbox on a staging deployment, or with a wallet you are prepared to adjust.

## Webhooks

Each client may have up to 5 webhook endpoints, each subscribed to any of these events:

| Event | Sent when the booking becomes |
|---|---|
| `booking.confirmed` | TICKETED |
| `booking.failed` | FAILED, TICKETING_FAILED or EXPIRED |
| `booking.cancelled` | CANCELLED |
| `booking.refunded` | REFUNDED |

Events are raised only for bookings made through the API by that client, and only while the client is active.
Portal bookings don't raise them. Each delivery is a `POST` with a JSON body like this:

```json
{ "id": "<event id>", "type": "booking.confirmed", "created": "2026-12-06T10:00:00.000Z", "sandbox": false,
  "data": { "booking": { "reference": "AB12CD34", "product": "FLIGHT", "status": "TICKETED",
    "previousStatus": "PAYMENT_SUCCESS", "totalAmount": "5400.00", "currency": "NPR", "pnr": "X1Y2Z3" } } }
```

Each delivery has these headers:

- `YatraHyve-Event`: the event type.
- `YatraHyve-Event-Id`: the same for every attempt of one event, so receivers can ignore duplicates.
- `YatraHyve-Signature: t=<unix seconds>,v1=<hex>`. Here `v1` is HMAC-SHA256 of `"<t>.<raw body>"`, keyed with the
  endpoint's signing secret (`whsec_…`).

To verify a delivery:

1. Recompute the HMAC over the raw body exactly as it was received.
2. Compare the two in constant time.
3. Reject timestamps more than about five minutes old.

```js
const [t, v1] = header.split(',').map((p) => p.split('=')[1]);
const ok = crypto.timingSafeEqual(Buffer.from(v1, 'hex'),
  crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest());
```

**Delivery and retries**

- Any 2xx answer within 10 seconds counts as delivered. Redirects aren't followed.
- Anything else is retried by the job queue with backoff, up to 8 attempts.
- The portal shows each delivery, its attempts and the last error. It can send a delivery again, or send a
  `ping` test event.

**Secrets**

- A signing secret is shown when the endpoint is made and whenever it is rotated.
- It is stored encrypted with the agency data key (`AGENCY_DATA_KEY`), so it can be decrypted to sign.

**Address rules**

- In production, a webhook URL must be `https` and must not resolve to a private, loopback or link-local
  address.
- The address is checked when the URL is saved and again at each delivery.
- Outside production, `http` and local addresses are allowed for testing.

Delivered webhooks are pruned after 90 days.

## Operations

**Operations → API clients** lists every agency's clients, with their environment, status, calls in the last 24
hours and last use. Viewing needs `agency.view`. Operations can:

- open a client to see its settings and recent calls (failed only, if wanted);
- **suspend** a client (`agency.manage`, with a reason the agency sees). Its keys stop at once, with 403, and it
  raises no webhooks;
- **reinstate** a suspended client.

Both actions are audited. An agency can revoke its own clients and keys, but can't lift a suspension.

## Deployment

- `/api/v1` is served wherever `/api` is proxied. The OpenAPI document gives `PUBLIC_API_URL` + `/api/v1` as
  the server address, so give agencies that address.
- **Client IP:** the IP allowlist and the call log use the address Express sees. With nginx in front, keep
  `TRUST_PROXY=true`. If there is **another** proxy or load balancer in front of nginx, Express trusts only one
  hop, so allowlists would see that proxy's address. Pass the real client address through, or adjust the trust
  setting, before agencies use allowlists.
- The `api.housekeeping` job runs every 6 hours. It removes call logs and delivered webhooks older than 90 days, and idempotency records older than 7 days.

## Not built

- **Per-cluster rate limits.** The limit is kept in memory in each API instance. A shared store such as Redis
  would be needed for one limit across instances.
- **Other ways to pay.** Gateway or card payment through the API isn't built: the API pays from the wallet only.
- **A public developer site.** Agencies get the OpenAPI document and this page. There's no hosted reference site
  or SDK.
- Error messages that include values (for example the scope or address in a refusal) are in English only.

## Distribution feeds (7.4)

Agencies with a distribution agreement can read `GET /api/v1/distribution`, `/distribution/tours` and
`/distribution/rentals` (scope `search`). See [distribution.md](distribution.md).
