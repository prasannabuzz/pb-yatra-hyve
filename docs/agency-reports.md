# Agency dashboard, reports and staff (5.7)

The Business portal's home page is the agency's dashboard; **Reports** breaks the same figures down; **Staff**
manages the agency's own accounts. See also [b2b-booking.md](b2b-booking.md), [agency-wallet.md](agency-wallet.md)
and [sub-agents.md](sub-agents.md).

## Definitions

Same basis as Operations' sales reports ([reporting.md](reporting.md)), built on the same per-booking facts
(`facts()` in `reports.service.ts`, filtered to the agency's B2B bookings), so the two always agree:

- **Booked basis:** a booking counts on the day (Nepal time) it was made, including its later cancellation and
  refund.
- **Ticketed:** the booking reached TICKETED, whatever happened afterwards.
- **Sales:** what YatraHyve charged for ticketed bookings (the agency's selling price, before its own markup).
- **Commission:** earned on ticketed bookings. **Your markup:** the agency's own markup on ticketed bookings.
- **Cancellations:** ticketed bookings with a cancellation request. **Refunds:** refunds not rejected, and their
  amount.

Agencies never see YatraHyve's figures: net fares, supplier commission, margin, net revenue.

## Dashboard (`/`, `GET /api/b2b/dashboard`)

For a period (this month by default; presets: today, last 7 or 30 days, last month, this year; or any dates,
at most 366 days):

- bookings **today**, **this month** and **in the period** (with the change on the period before);
- where the period's bookings stand: pending, ticketed, needing YatraHyve's attention, cancelled or refunded,
  expired or failed (links to the filtered booking list);
- **sales**, **commission**, own markup, average ticketed booking, refunds;
- **refund status** (requested, approved, paid, rejected);
- **sales over time** by day (up to 62 days), week (up to 190) or month, as a chart with the figures in a table
  underneath, and by product;
- the **wallet** (available, balance, credit limit, outstanding) and its latest 8 transactions in the last 90 days.

Who sees what: the dashboard needs `b2b.booking.view` or `b2b.report.view`. **Money** needs `b2b.report.view`
(a Booking Agent sees counts only; the API sends zeros and `showMoney: false`). The **wallet** needs
`b2b.wallet.view`. `?format=csv` exports the period's series (audited `b2b.report.export`).

## Reports (`/reports`, `GET /api/b2b/reports?by=&from=&to=`)

`b2b.report.view`. One table per dimension, with totals, for the same period choices:

| `by` | Rows |
| --- | --- |
| `product` | Flight, bus |
| `route` | Outbound sector (flights) or cities (buses), per product |
| `staff` | The user who made the booking |
| `subagent` | Each direct sub-agent (all of them, with or without bookings): its bookings, its commission and **your share** of it (from the `COMMISSION_SHARE` journals in the period) |

The product, route and staff totals equal the dashboard's. `?format=csv` downloads the table with a total row
(audited).

## Staff (`/staff`, `/api/b2b/staff`)

`b2b.users.manage` (Agency Admin). The agency's own accounts:

- **Add** someone with a name, email, optional phone and a role (Agency Admin, Booking Agent, Accountant).
  A **temporary password** is shown once; they replace it with *Forgot password*. No email is sent.
- **Change role.** Applies on the next request (permissions are read per request; the cache is cleared).
- **Disable / enable.** Disabling signs them out everywhere.
- **New password:** a new temporary password, shown once; the old one stops working, the account is unlocked
  and signed out.
- **Rules:** nobody changes their own access here; the agency always keeps at least one active Agency Admin
  (checked under a lock, for the day a role other than Agency Admin can manage staff); another agency's
  user is "not found". Everything is audited (`b2b.staff.create`, `.role`, `.enable`, `.disable`,
  `.password_reset`).
- **Sub-agents** manage their own staff the same way when their parent allows `b2b.users.manage` (allowed by
  default since 5.7). The parent's Sub-agents page can also add and disable a sub-agent's users.

| Route | |
| --- | --- |
| `GET /staff` | Accounts and the roles that can be given |
| `POST /staff` `{fullName, email, phone?, role}` (rate-limited) | → `{member, temporaryPassword}` |
| `PUT /staff/:userId/role` `{role}` | |
| `POST /staff/:userId/enable` · `/disable` | |
| `POST /staff/:userId/reset-password` (rate-limited) | → `{member, temporaryPassword}` |

## Isolation

Tested in `agency-reports.test.ts`:
- another agency's bookings, files, cancellation quotes, sub-agents and staff are "not found", and its figures,
  invoices and statement never include them;
- a sub-agent sees only its own bookings;
- a parent sees its sub-agents' bookings only, read-only, through Sub-agents;
- each role reaches only what it allows;
- signed out, nothing.

## Analytics (7.8)

Agencies (not company accounts) get an **Analytics** page (`/analytics`, `b2b.report.view`). It shows:
- their own portal funnel, by product and route;
- earnings by product (commission + markup);
- saved reports emailed as CSV to their own users who can view reports.

See [analytics.md](analytics.md).

## Not built yet

- An agency-side activity log (audit entries are in Operations' audit trail).
- Inviting staff by email with a set-your-password link (the temporary password is passed on by hand, as for
  sub-agents).
