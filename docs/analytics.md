# Advanced analytics (7.8)

Operations → **Analytics** (`report.view`) and Business portal → **Analytics** (`b2b.report.view`, agencies only).
It covers:
- the booking funnel, built from anonymous first-party events;
- supplier performance;
- margins by product, supplier and agency;
- agency performance;
- saved reports, emailed as CSV on a schedule.

Money figures reuse the 3.2 per-booking facts ([reporting.md](reporting.md)), so margins agree with
Reports to the rupee.

## Funnel events

### What is recorded

The server records events from the API calls a visitor's browser already makes. There is no tracking script and
no third party. The middleware is `collectFunnelEvents` (`apps/api/src/modules/analytics/collect.ts`), mounted on
`/api`. It records after the response is sent, only for responses under 400, and never fails a request.

| Stage | Recorded from |
|---|---|
| `SEARCH` | A product search: domestic and international flights, buses, eSIM packages, hotels, tours, insurance quotes, rentals. Also stores how many options came back. |
| `OFFER` | Opening or pricing one option: flight quote, bus seats, eSIM package, international offer price, hotel rates, tour page, insurance offer, rental offer. The consumer site's domestic flight results don't call the server when a flight is chosen, so the site sends `POST /api/analytics/offer` when the visitor continues to checkout. |
| `CHECKOUT` | A booking created with traveller details (each product's `POST …/bookings`). |
| `PAYMENT` | A payment started (`/bookings/:ref/payments`, or `/bookings/:ref/pay` in the portal). |
| `BOOKED` | A payment verified as paid. A portal wallet payment that pays records both `PAYMENT` and `BOOKED`. |

Two stages are derived, not stored:
- **Saw results:** a search that returned at least one option.
- **Abandoned:** a visit that gave traveller details but never paid in the period.

The same rules serve `/api/b2b/...`, with the `/b2b` prefix stripped.

**Channels**

| Channel | What it covers |
|---|---|
| `WEB` | YatraHyve's own site. |
| `B2B2C` | An agency storefront ([storefronts.md](storefronts.md)), resolved from the host. The storefront and agency are stored. |
| `B2B` | The Business portal. The signed-in user's agency is stored, never the user. |

`/api/v1` (the public API) isn't counted: integrations have no visits.

### Consent and privacy

Each row holds only:
- the visit id;
- channel, stage and product;
- route: airport, city or country codes, such as `KTM-PKR`, `PKR` or `TH+IN`;
- result count and amount;
- the agency and storefront, for B2B and B2B2C;
- market;
- device class (`MOBILE` or `DESKTOP`).

Rows never hold a user, booking, IP address, user agent, name or contact detail.

The **visit id** is 32 random hex characters:
- kept in `sessionStorage`, so it ends with the tab;
- sent in `X-YatraHyve-Visit` by the consumer site, storefronts and the Business portal (`browserVisitId()` in
  `packages/shared/src/analytics.ts`).

Nothing is recorded when any of these is true:
- the request has no valid visit id. The browser sends none when the visitor turned measurement off in the footer's
  **Privacy choices** (`localStorage` `yh.analytics.optout`), or when it has Global Privacy Control or Do Not Track on;
- the request sends `Sec-GPC: 1` or `DNT: 1`;
- a signed-in customer has not agreed to marketing (`users.marketing_consent`).

**Retention:** events older than `ANALYTICS_RETENTION_DAYS` (default 395, about 13 months; allowed 30–1100) are
deleted daily by the `analytics.retention` task.

## Reports

All reports take `from` and `to` as `YYYY-MM-DD` in Nepal time. The default is the last 30 days; the most is 366
days.

| Tab | What it shows |
|---|---|
| **Funnel** | Distinct visits reaching each step, with the share of the step before; searches and paid visits by day. Tables by product, by channel and for the 50 busiest routes. Each row has conversion (paid ÷ searched) and abandonment (abandoned ÷ gave details). Filters: product, channel. |
| **Suppliers** | Per supplier: API calls in the period, failed share, response time p50 and p95, and failures by outcome, all from `api_transactions`. Bookings made in the period. **Refused:** the booking reached `FAILED` or `TICKETING_FAILED`. **Confirmation time:** payment to ticket, p50 and p90. **Refund time:** refund raised to paid, p50 and p90, plus refunds still waiting and the age of the oldest. Select a row to see calls by operation. |
| **Margins** | GBV, supplier cost, agency commission, net revenue, margin and refunds, by product, supplier and agency. Sold bookings created in the period, as in Reports. |
| **Agencies** | Per agency: bookings and sold (with conversion), GBV, net revenue and margin, commission, cancellation and refund rates, portal searches → paid visits, and the last booking. Includes company accounts. |
| **Saved reports** | See below. |

Every table has a **CSV** button. Each export is audited as `admin.analytics.export`.

**An agency's own view** shows only its own figures:
- **Funnel:** its Business portal visits (channel `B2B`, its agency id), by product and route.
- **Earnings by product:** sold, sales, commission, its markup and earnings (commission + markup), with
  margin = earnings ÷ sales.

It never shows YatraHyve's costs or another agency's figures. Exports are audited as `b2b.analytics.export`.

## Saved and scheduled reports

A saved report has:
- a name;
- a table (the kind);
- a relative period: yesterday, last 7 or 30 days, last month, or this month so far;
- optional product and channel filters;
- a schedule: not emailed, every day, every Monday, or the 1st of each month, all at 06:00 Nepal time;
- up to 20 recipients.

**Kinds**
- Operations: `funnel.products`, `funnel.channels`, `funnel.routes`, `suppliers`, `suppliers.operations`,
  `margins.products`, `margins.suppliers`, `margins.agencies`, `agencies.performance`.
- Agencies: `agency.funnel`, `agency.margins`.

**Who can receive them** — reports never leave the organisation that owns them:
- An Operations report goes only to active staff with `report.view`.
- An agency's report goes only to its own active users with `b2b.report.view`.

Recipients are checked when the report is saved and again when each email goes out.

**Sending**
- The `analytics.saved-reports` task runs every 15 minutes.
- A due report is claimed by compare-and-set on `next_run_at`, so it goes out once with several instances.
- It queues one `SCHEDULED_REPORT` email per recipient. The CSV is attached when the email is delivered, built for
  the period fixed at queue time.
- **Email now** sends at once (at most 5 a minute).
- The last run's time and status are kept on the report.
- Operations' saved reports are shared by everyone who can view reports. An agency's are shared by its users who can
  view reports.

## API

| Endpoint | Who | What |
|---|---|---|
| `POST /api/analytics/offer` `{product, route?}` | Anyone | The consumer site chose an option. Always 204; recorded only under the consent rules above. Limit: 60 a minute. |
| `GET /api/admin/analytics/funnel?from&to&product&channel` | `report.view` | `FunnelReport` |
| `GET /api/admin/analytics/suppliers?from&to&product` | `report.view` | `{period, suppliers: SupplierAnalyticsRow[]}` |
| `GET /api/admin/analytics/margins?from&to&product` | `report.view` | `MarginsReport` |
| `GET /api/admin/analytics/agencies?from&to` | `report.view` | `{period, agencies: AgencyPerformanceRow[]}` |
| `GET /api/admin/analytics/export?kind&from&to&…` | `report.view` | One table as CSV, audited |
| `GET/POST /api/admin/analytics/reports`, `PUT/DELETE /reports/:id`, `GET /reports/:id/csv`, `POST /reports/:id/send` | `report.view` | Saved reports, audited as `admin.saved_report.*` |
| `GET /api/b2b/analytics?from&to` | `b2b.report.view` | `AgencyAnalytics` |
| `GET /api/b2b/analytics/export?kind&from&to` | `b2b.report.view` | `agency.funnel` or `agency.margins` as CSV, audited |
| `/api/b2b/analytics/reports…` | `b2b.report.view` | The agency's saved reports, audited as `b2b.saved_report.*` |

CSV cells that look like spreadsheet formulas are prefixed with `'`.

## Tables

- `analytics_events`: one row per recorded step. Indexed by time, and by agency and time.
- `saved_reports`: owner (`STAFF`, or `AGENCY` with its agency), creator, name, kind, window, filters, schedule,
  recipients, next and last run, last status and error. Deleting a report is a soft delete.

Migration `0044_analytics`.

## Limits

- The funnel counts visits, not people. A visitor who searches in two tabs counts twice. Nothing joins visits across
  devices, by design.
- A visit that comes back after the period to pay counts as abandoned in the earlier period.
- Bookings made by Operations or through `/api/v1` aren't in the funnel. They are in margins and agency performance.
- Funnel queries scan the period's events. At high volume a daily roll-up table would be needed. This isn't built.
- Conversion is per visit, so a visit that books twice counts once.
