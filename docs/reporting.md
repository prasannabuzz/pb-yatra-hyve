# Dashboard & reporting (3.2)

Operations → **Reports & analytics** and the dashboard's **Sales performance** block. Both need `report.view`
(Super Admin, Operations Manager and Finance by default; Customer Support has `dashboard.view` only, so it
sees the operational dashboard without money).

## Definitions

All figures are on a **booked basis**: a booking, and everything that later happens to it (payment, ticket,
cancellation, refund), is attributed to the day it was **created**, in Nepal time (UTC+5:45). Re-running a
past period can therefore change it slightly as its bookings are cancelled or refunded.

| Term | Meaning |
|---|---|
| Bookings | Bookings created in the period, any outcome. |
| Paid | Bookings with a verified payment (`SUCCESS`, or `REFUNDED` afterwards). |
| Sold | Bookings that reached `TICKETED` at any point: an issued e-ticket, confirmed bus seats or a delivered eSIM. A sold booking stays sold if it's later cancelled. |
| Gross booking value (GBV) | `total_amount` of sold bookings: what customers were charged. |
| Supplier cost | `net_fare_total` of sold bookings: what's owed to the airline or operator. |
| Net revenue | Markup + service fees − discounts − agency commission, on sold bookings. The same sum the ledger books as platform revenue. |
| Supplier commission | The per-passenger `commission` in the fare breakdown × passengers. It's already deducted from the net fare, so it's shown for information and not added to net revenue. |
| Agency commission | `agency_commission_total` on sold agency (B2B) bookings. |
| Collected | Verified payments received on the period's bookings. |
| Cancellations | Sold bookings with a cancellation request (latest request; any status). "Approved" counts the approved ones. |
| Refunds | Refunds raised (not rejected) on the period's bookings; "paid" counts `PROCESSED`. |
| Conversion | sold ÷ bookings. The funnel also shows searches → bookings for flights. |
| Cancellation rate | cancellations ÷ sold. |
| Refund rate | refund amount ÷ GBV. |
| Margin | net revenue ÷ GBV. |

Supplier performance adds, per supplier: hold success (bookings the supplier held seats for ÷ bookings),
ticketing success (sold ÷ paid), median seconds from payment to ticket, and API calls, success rate and
average duration from `api_transactions` over the same window.

## How it's computed

`apps/api/src/modules/reports/reports.service.ts` loads **one fact row per booking** in the window with a
single query (correlated subqueries for status history, payments, route, cancellation and refunds). The
aggregation is plain TypeScript in `packages/shared/src/reports.ts` (`addFact`, `groupFacts`, `seriesOf`,
`supplierRowsOf`, `funnelOf`, …), so every table is a grouping of the same rows and the totals always agree.
The design preview (`/preview/admin`) builds facts from its demo bookings and uses the same helpers.

This is fine at current volumes (a 366-day window is a few thousand rows). If volumes grow by orders of
magnitude, move to a nightly per-day summary table; the response shape wouldn't change.

## Agencies' own reports (5.7)

The Business portal's dashboard and reports use the same facts, filtered to one agency's B2B bookings (or its
sub-agents'), and show only the agency's side: sales, commission, its markup, refunds. See
[agency-reports.md](agency-reports.md).

## Advanced analytics (7.8)

Operations → **Analytics** adds:
- the booking funnel from anonymous first-party events, for every product and channel;
- supplier response times, refusals, confirmation and refund delays;
- margins by product, supplier and agency;
- agency performance;
- saved reports emailed as CSV.

Margins use the same facts as this page. See [analytics.md](analytics.md).

## API

All under `/api/admin`, `report.view`.

| Endpoint | What it does |
|---|---|
| `GET /reports?from=&to=&granularity=&product=&channel=` | A `SalesReport`: period, totals and the previous period of the same length, a series by day/week/month, and breakdowns by product, channel, route, supplier and agency, the conversion funnel, payment methods and cancellation reasons. `from`/`to` are `YYYY-MM-DD` (Nepal time), or pass `days=1..366` instead (ending today). Granularity defaults to day up to 45 days, week up to 120, month beyond. 400 when `from` is after `to`, the span exceeds 366 days, or `days` is combined with `from`/`to`. |
| `GET /reports/export?view=&…` | One table as CSV, same filters. `view` is `series`, `products`, `channels`, `routes`, `suppliers`, `agencies`, `funnel` or `payments`. Sent as an attachment (`yatrahyve-<view>-<from>-to-<to>.csv`, `Cache-Control: no-store`) and audited as `admin.report.export` with the view and filters. Cells that look like spreadsheet formulas are prefixed with `'`. |
| `GET /dashboard` | Adds `performance` (today, 7 and 30 days; 30-day daily GBV; products; suppliers; pending refunds). `null` without `report.view`. |

## Limits

- **Searches:** only flight searches are logged here (`flight_searches`). Bus and eSIM funnels start at
  "bookings started" and show "not logged" for searches. The 7.8 Analytics funnel covers every product
  ([analytics.md](analytics.md)).
- **Agencies:** there's no B2B booking API yet (Step 5), so the agency tables only fill once agencies book.
- **Booked basis only:** there's no "by travel date" or "by payment date" view yet.
- **Currency:** everything is NPR.
