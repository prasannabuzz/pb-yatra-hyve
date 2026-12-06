# White-label storefronts (7.6)

An approved agency can run its own consumer travel site on YatraHyve. It is the same consumer app, served at the
agency's own address with the agency's name, logo, colours, contact details and pages. Bookings made there belong to
the agency's storefront on the **B2B2C** channel. They are priced at the agency's B2B price plus its own markup, and
**YatraHyve collects the payment** through its own gateways. When a booking is issued, the agency's markup and
commission go to its wallet.

## Addresses

- **Subdomain:** `<name>.<STOREFRONT_BASE_DOMAIN>`, e.g. `everest.shops.yatrahyve.com`.
  - Names use 3–40 characters: `a-z`, digits and inner hyphens.
  - Reserved names (`www`, `api`, `admin`, `cms`, `business`, `shop`, …) can't be taken.
  - In development the base domain is `localhost`, so `everest.localhost:5173` works in a browser without DNS.
- **Own domain (optional):** the agency enters e.g. `travel.example.com`. It proves control with a DNS TXT record:

  | Type | Name | Value |
  |---|---|---|
  | TXT | `_yatrahyve.travel.example.com` | `yh-…` (shown in the portal) |

  It then presses *Check the record*. The domain is served only once it is verified. The agency points the domain
  at YatraHyve with a CNAME to its subdomain. The certificate is issued on demand: see
  [deployment.md](deployment.md#white-label-storefronts-76).
- A domain or subdomain belongs to one storefront.

### Which storefront a request is for

The `storefrontHost` middleware (on `/api`, before customer sessions) reads the request's host:

- A live storefront's subdomain, or its verified domain, makes the request that storefront's. Live means status
  *Live*, agency approved and not deleted, and for a domain, verified.
- An address that belongs to a storefront that isn't live (waiting for review, changes needed or taken down) gets
  `404 STOREFRONT_UNAVAILABLE`. Only `/storefront`, `/health`, `/meta` and the domain check still answer there. The
  consumer site then shows *This site is not available*.
- Any other host is YatraHyve's own site. The Operations, Business portal, CMS management and public booking API
  routes (`/admin`, `/b2b`, `/cms/admin`, `/v1`) are never storefront requests.
- Host matches are cached for 30 seconds per API process; a review decision or domain verification clears the cache
  of the process that made it. On other replicas, taking a storefront down applies within 30 seconds.

## Lifecycle

| Status | Label | Who moves it |
|---|---|---|
| `DRAFT` | Draft | The agency sets it up |
| `SUBMITTED` | Waiting for review | The agency sends it (needs at least one product) |
| `ACTIVE` | Live | Operations approves (the agency must be approved) |
| `REJECTED` | Changes needed | Operations, with a note the agency sees; the agency can send it again |
| `SUSPENDED` | Taken down | Operations, with a note; Operations can reopen it |

- Every move is kept in `storefront_status_history` with who made it and the note, and audited
  (`storefront.approve/reject/suspend/reinstate`).
- While live, the agency's edits (brand, products, pages, logo) go live at once without another review. Operations
  can take the storefront down at any time.
- Sub-agents can't have storefronts: `b2b.storefront.manage` can't be granted to them, and the API refuses it.

## What the agency sets (Business portal → Your storefront)

Requires `b2b.storefront.manage` (Agency Admin). The sales list is also visible with `b2b.report.view`.

- address (subdomain) and optional own domain;
- name customers see and a tagline;
- main and accent colours (`#rrggbb`), applied to the whole site's colour scales;
- logo: PNG, JPEG or WebP up to 300 KB, checked by its first bytes; served from `/api/storefront/logo/:id`;
- contact email, phone and office address (header, footer, messages and documents);
- products sold: any of the built products. A product is sold on the storefront only if it is also switched on for
  agencies (the B2B switch), because storefront sales are at the agency's B2B prices;
- pages: About us, Contact, Terms, Privacy and Questions. Each is plain text, published or hidden, and shown at
  `/p/<slug>` and in the menu and footer.

## The consumer site in storefront mode

At start the site reads `GET /api/storefront` together with the language catalogue, before any screen renders.

- The agency's colours replace the site's brand and accent scales (CSS variables mixed from the agency's colour).
  Its logo and name replace YatraHyve's in the header, footer, page titles and favicon.
- The home page shows the search for the products the storefront sells, with its name and tagline. It has no
  YatraHyve campaign sections or announcement bar, and no promo-code box at checkout: YatraHyve's coupons are refused
  on storefronts.
- The footer has the agency's contact details, its pages, its legal name, licence and PAN/VAT, and the line
  *Booking platform: YatraHyve. Payments are collected by YatraHyve on behalf of …*.
- The booking page names the agency (*Everest Holidays booking reference*).

## Pricing and money

- **Price:** the B2B pricing rules that apply to the agency (its own and branch rules, YatraHyve's B2B markup, its
  commission) plus the agency's own markup (its markup rules and limits from [agency-pricing.md](agency-pricing.md)).
  The markup is folded into the customer's price as a service charge; there is no separate markup line.
  Distribution net rates and allotments (7.4) are for the agency's own B2B sales, not its storefront.
- **Payment:** the customer pays YatraHyve through the consumer site's gateways and payment methods, with the
  market rules of 7.2. The gateway returns the customer to the storefront's address.
- **When issued:** the agency's wallet is credited with its markup plus its commission as one *Storefront earnings*
  entry, and YatraHyve's revenue is reduced by the same amount. Nothing is passed to a parent agency. See
  [ledger.md](ledger.md).
- **When refunded:** the first refund approved on an issued booking takes the whole earnings back from the wallet,
  whatever the refund amount, as for agency commission.
- The tax invoice stays YatraHyve's: YatraHyve is the seller collecting the payment.

## Customers and bookings

- Customer accounts are kept per site: the same email can have an account on YatraHyve's site and on each
  storefront, each with its own password (`users.storefront_id`). Sign-in, registration and password reset look only
  at the current site's accounts, and a session made on one site isn't accepted on another.
- Registering on a storefront doesn't record YatraHyve marketing consent. Storefront customers are not in
  Operations' customer list or in marketing campaign audiences.
- A booking is reachable (with the customer's session, guest access or the lookup) only on the site it was made on.
- Bookings have `channel = 'B2B2C'`, `storefront_id` set and `agency_id` null. The agency is found through the
  storefront, so B2B reports and wallets don't count storefront sales as the agency's own bookings.
- Support requests and booking changes go to YatraHyve's Operations team, as on the main site.

## Branding of messages and documents

- Every message about a storefront booking or customer is queued with the storefront's id (`notification_outbox.
  storefront_id`). Emails are rendered with the agency's name in place of YatraHyve's, its colour, links to its
  address, and a footer with its contact details and the line *Booked on YatraHyve, the booking platform … uses*.
  SMS end with *(via YatraHyve)*. The sending address stays YatraHyve's.
- E-tickets, vouchers and the eSIM, bus, international and insurance documents have the agency's name and contact
  details in the header and the same platform line.

## Operations → Storefronts

Viewing needs `agency.view` or `storefront.manage`; deciding needs `storefront.manage` (Operations and Agency
managers).

- list by status, with *Waiting for review* first;
- detail: a preview of the header, colours, address and domain state, contact details, products, pages (including
  hidden ones), the history and the sales;
- *Approve and open*, *Ask for changes* (note), *Take down* (note) and *Reopen*;
- sales for the last 30 days, and a CSV (audited `storefront.sales.export`).

## API

Consumer site (`/api`):

| Method | Path | |
|---|---|---|
| GET | `/storefront` | `{storefront, unavailable}`: the storefront this host serves |
| GET | `/storefront/pages/:slug` | a published page |
| GET | `/storefront/logo/:id` | the logo image |
| GET | `/storefronts/domain-check?domain=` | 200 if a certificate may be issued for the host, else 404 |

Business portal (`/api/b2b`):

| Method | Path | |
|---|---|---|
| GET / PUT | `/storefront` | read, create or update (with `version`) |
| POST | `/storefront/submit` | send for review |
| PUT / DELETE | `/storefront/logo` | `{contentType, data}` (base64) |
| PUT / DELETE | `/storefront/pages/:slug` | `{title, body, published}` |
| POST | `/storefront/domain/verify` | check the TXT record |
| GET | `/storefront/sales?from&to` | sales and earnings |

Operations (`/api/admin`):

| Method | Path | |
|---|---|---|
| GET | `/storefronts?status=` | list |
| GET | `/storefronts/:id` | detail with history |
| POST | `/storefronts/:id/review` | `{action: approve\|reject\|suspend\|reinstate, note}` |
| GET | `/storefronts/:id/sales?from&to&format=csv` | sales |

## Database (migration `0042_storefronts`)

- `agency_storefronts`: one per agency, with unique subdomain and custom domain, the domain token and verification
  time, brand, contact, products, status and review fields;
- `storefront_logos`, `storefront_pages` (unique per slug) and `storefront_status_history`;
- `users.storefront_id`, with email unique per site (`users_email_storefront_uq`);
- `bookings.storefront_id`, with the channel check allowing `B2B2C` only with a storefront and no agency;
- `notification_outbox.storefront_id`.

## Not built yet

- No preview of a storefront before it is approved, and no re-review of changes made while live.
- Pages are plain text; there is no rich text, images or CMS blocks, and the server-rendered SEO head is
  YatraHyve's (the page title is set in the browser).
- The agency's own payment gateway, its own sending address for emails, and its own support desk.
- Insurance has no agency markup product, so storefront insurance sales earn commission only.
- No parent share on storefront earnings.
