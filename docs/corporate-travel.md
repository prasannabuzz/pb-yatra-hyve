# Corporate travel management (7.7)

A **company account** books its employees' travel in the YatraHyve Business portal. It is an agency row with
`account_type = 'CORPORATE'`, so it reuses everything an agency has: users and roles, the wallet with credit, the
ledger, B2B booking for all eight products, tax invoices and statements. On top of that it gets employees, travel
policies, an approval chain, cost centres and trip purposes, reports and a monthly invoice.

## Creating a company

- **Served by YatraHyve:** Operations → Agencies → *New account* → *Company* (`agency.manage`). It starts as
  Pending like any application: add documents and the first user, approve it, then set a credit limit on its
  wallet.
- **Managed by an agency:** an agency with `b2b.subagent.manage` adds a sub-account with *Company* as its type
  (Business portal → Sub-agents). It is approved at once, as other sub-agents are, and sits under the agency in
  the hierarchy (wallet transfers, credit within the parent's, the parent's view of its bookings).
- A company can't have sub-agents of its own. Operations' agency list can be filtered by type (`?type=CORPORATE`)
  and shows a *Company* tag.

## Permissions and roles

| Permission | What it allows |
|---|---|
| `b2b.corporate.manage` | Employees (including viewing a full document number, audited), departments, cost centres, travel policies and set-up |
| `b2b.trip.approve` | Deciding trips outside the policy |

These permissions exist only on company accounts; agency-only ones (pricing, own markup, sub-agents, storefront,
distribution, API clients) are removed from a company's users whatever their role says. The mask is applied in
`accountPermissions()` in `agency-auth.ts`, so `/auth/me` and every guard see the same list.

New role **Travel Approver** (`TRAVEL_APPROVER`): portal access, view bookings, approve trips and view reports. It
can be given only to a company's users (`This role is only for company accounts` otherwise). Agency Admin has
everything, Booking Agent books, Accountant sees the wallet, invoices and reports.

## Set-up (Business portal → Company set-up)

- **Trip purposes**: a list bookers pick from; *Every booking needs a purpose* (on by default).
- **Cost centres**: code (unique, upper-cased) and name; switching one off keeps it on past trips and invoices.
  *Every booking needs a cost centre* is optional; the lead employee's cost centre counts when none is chosen.
- **Departments**: unique name, optional approver (must hold `b2b.trip.approve`).
- **Default travel policy** and **payment terms** (days, default 15) for the monthly invoice.
- **Approval chain**: levels, each with one or more approvers.

## Employees (Business portal → Employees)

Title, name, gender, date of birth, nationality, email, phone, employee code (unique per company), department,
cost centre, policy (none = the company default) and one identity document (passport, citizenship certificate,
national ID…, with country and expiry).

The document number is encrypted with the personal-data key (context
`corporate-employee-document:<company>:<employee>`), shown only as its last four characters, and revealed in full
only to `b2b.corporate.manage` through `POST /employees/:id/document`, which is audited. Keys rotate at start-up
with the other personal data (`rotateEmployeeDocuments()`).

## Travel policies (Business portal → Travel policies)

| Rule | Checked against |
|---|---|
| Products allowed | The booking's product (domestic and international flights are separate) |
| Highest cabin | International flights' cabin (domestic flights have one cabin) |
| Highest hotel stars | The hotel's star rating |
| Price caps (NPR) | Per traveller; hotels per room-night. Flight, bus, hotel, tour, insurance, rental, eSIM |
| Book at least *n* days ahead | Travel date against today in Nepal |

The first policy becomes the default. A policy can't be removed while it is the default or employees use it.

## Booking a trip

For a company, every booking form's customer section becomes **Trip and contact**: choose the employees
travelling, cost centre, purpose and, optionally, a reason. The chosen employees appear in *Fill from a saved
traveller* for the passenger fields. The API takes a `trip` object on each product's `POST …/bookings`:

```json
{ "trip": { "employeeIds": ["…"], "costCentreId": "…", "purpose": "Site visit", "reason": null } }
```

A company booking without `trip` is refused (400), and an agency booking with one is refused too.

After the booking is created it is checked against the policy of each employee travelling (violations are the
union; the lead employee's policy is recorded). The trip's status:

| Status | Meaning | Can be paid |
|---|---|---|
| `IN_POLICY` | Nothing broken | Yes |
| `REASON_NEEDED` | Outside the policy, no reason yet | No |
| `PENDING` | Reason given, waiting for an approval level | No |
| `APPROVED` | Every level approved | Yes |
| `DECLINED` | Declined with a note; the unpaid booking is cancelled | — |

`POST /bookings/:ref/pay` answers 409 with `details.tripStatus` until the trip can be paid. The booking page shows
the trip, the policy breaks, the reason, each decision and, when allowed, the pay panel.

### The approval chain

- Level 1 is the lead employee's department approver if there is one, otherwise the chain's level 1. Later levels
  come from the chain.
- The person who booked never decides their own trip. If a level has nobody else, anyone holding
  `b2b.trip.approve` (except the booker) can decide.
- Each decision is a compare-and-set on the current level, so two approvers can't both decide it.
- Approvers are emailed when a trip reaches their level (`TRIP_APPROVAL_REQUESTED`); the booker is emailed when it
  is approved (`TRIP_APPROVED`) or declined (`TRIP_DECLINED`, with the note).
- Business portal → **Approvals** lists the trips waiting for the signed-in user; **Trips** lists all, by status.

## Reports (Business portal → Travel reports)

Trips, issued trips, spend and out-of-policy trips by **employee, department, cost centre or purpose** for a date
range, with CSV. Spend is what issued trips cost less refunds. A trip with several employees is split evenly
between them, so counts can have fractions.

## Monthly invoice

On the first run after a month ends, the scheduler task `corporate.invoices` (hourly) issues each approved
company's invoice for that month: every booking that first reached *Ticketed* (issued) in the month, and
every refund processed in it as a negative line, with travellers, department, cost centre and purpose, and a split
by cost centre. A month with nothing to bill gets no invoice.

- Number `CI-YYYYMM-<company code>`, one per company and month; due date = issue date + payment terms.
- The company is emailed (`CORPORATE_INVOICE_ISSUED`); Business portal → **Monthly invoices** shows it with PDF and
  CSV.
- Operations → the company's page → **Company travel** shows employees, the latest trips and invoices (PDF, CSV)
  and can issue a finished month's invoice on demand (`corporate.invoice.issue`, audited).
- This is a statement of the month's travel. Each booking's tax invoice stays the VAT document, and the wallet
  statement stays the account of what was paid.

## API (`/api/b2b/corporate`, company accounts only; 404 for agencies)

| Route | Permission |
|---|---|
| `GET /overview`, `GET /settings` | manage, book, approve or reports |
| `PUT /settings`, `POST`/`PUT`/`DELETE /departments[/:id]`, `POST`/`PUT /cost-centres[/:id]` | `b2b.corporate.manage` |
| `GET /policies`; `POST`/`PUT`/`DELETE /policies[/:id]` | read / `b2b.corporate.manage` |
| `GET /employees[?q&departmentId&active]`, `GET /employees/:id`; `POST`/`PUT /employees[/:id]`, `POST /employees/:id/document` | read / `b2b.corporate.manage` |
| `GET /trips[?status&awaiting=me]` | `b2b.booking.view` or `b2b.trip.approve` |
| `POST /trips/:ref/reason` | `b2b.booking.create` |
| `POST /trips/:ref/decision` `{approved, note}` (a note is required to decline) | `b2b.trip.approve` |
| `GET /reports?by&from&to[&format=csv]` | `b2b.report.view` |
| `GET /invoices`, `GET /invoices/:id`, `GET /invoices/:id/(pdf\|csv)` | `b2b.wallet.view` or `b2b.report.view` |

Operations (`/api/admin/agencies`): `POST /` takes `accountType`; `GET /?type=`; `GET /:id/corporate`;
`POST /:id/corporate/invoices {period}`; `GET /:id/corporate/invoices/:invoiceId/(pdf|csv)`.

Audit actions: `b2b.corporate.settings`, `b2b.corporate.department.*`, `b2b.corporate.cost_centre.*`,
`b2b.corporate.policy.*`, `b2b.corporate.employee.create/update/document_view`,
`b2b.corporate.trip.reason/approve/decline`, `b2b.corporate.report.export`, `corporate.invoice.issue`.

## Tables (migration `0043_corporate`)

`agencies.account_type`, `corporate_departments`, `corporate_cost_centres`, `corporate_policies`,
`corporate_settings`, `corporate_employees`, `corporate_trips` (one per booking), `corporate_trip_decisions`,
`corporate_invoices`.

## Not built yet

- Approval must come before the fare hold runs out; nothing extends a hold while a trip waits.
- B2B pricing rules and commission still apply to company bookings as to an agency's (Operations can set a
  company's pricing like any agency's).
- No CSV import of employees; *last trip booked* is set when a trip is booked, not travelled.
- The new Nepali texts are drafts for the same review as 7.1.
