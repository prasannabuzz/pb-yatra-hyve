# Agency pricing, own markup and commissions (5.4)

What an agency pays YatraHyve, what it earns, what it adds for itself, and what its customer pays. Code:
`apps/api/src/modules/b2b/agency-markup.service.ts`, `agency-pricing.service.ts`,
`routes/agency-pricing.routes.ts`; portal screens `apps/business/src/pages/Pricing.tsx` and `Commissions.tsx`;
Operations `apps/admin/src/pages/Agencies.tsx` (agency pricing panel) and `Pricing.tsx` (markup limits);
shared types `packages/shared/src/agency-pricing.ts`.

## The four figures

| Figure | What it is | Who gets it |
|---|---|---|
| **Your price** (`total`) | YatraHyve's B2B price: supplier fare + B2B pricing rules ([pricing.md](pricing.md)) | Debited from the agency's wallet |
| **Your commission** | `AGENCY_COMMISSION` rules for B2B, for all agencies or this one | Credited to the wallet when the ticket is issued |
| **Your net cost** | Your price − commission | |
| **Your markup** | The agency's own markup, on top of its price | **Collected by the agency from its customer** |
| **Your customer pays** (`customerPrice`) | Your price + your markup | |

**The markup is the agency's money.** YatraHyve debits only its own price from the wallet. The markup never goes
through YatraHyve's ledger, invoice or revenue; it is shown on the documents the agency gives its customer and
in the agency's reports. (If agencies should collect through YatraHyve instead, the markup would become a payable
to the agency in the ledger: a business decision, not built.)

## The agency's markup

*Your pricing → Your markup* (`b2b.markup.manage`). A rule is: product (flight, bus or travel eSIM), optionally a route (from,
to, or both; an eSIM rule takes a destination only, a country or region code), and either a **fixed amount** (NPR) or a **percentage** of the agency's price. It applies per
passenger on flights, per seat on buses and per eSIM. Rules can be paused (`active: false`). Up to 200 per agency; one per
product and route.

**Which rule applies, per passenger or seat:**
1. The most specific active rule for the route wins: from *and* to, then from *or* to, then any route. Ties go to
   the most recently changed rule.
2. FIXED = the value; PERCENT = value % of the agency's price for that passenger or seat, rounded to the rupee.
3. The result is held within Operations' **minimum and maximum** for the product.
4. With no rule, the markup is the minimum (0 unless Operations sets one).

**Branch markups (7.5):** a parent agency can set a markup *for its sub-agents' sales* (`appliesTo: BRANCH`,
needs `b2b.subagent.manage` too). A sub-agent's own rules come first, then the nearest parent's branch
rules, then those further up; the result is held within the selling agency's limits. Details:
[agency-hierarchies.md](agency-hierarchies.md).

**Limits** (Operations, `pricing.manage`): per product, for one agency, or as the default for all agencies.
An agency's own limits win over the default; with neither, the built-in default is **0–2,000 per flight
passenger, 0–500 per bus seat and 0–1,000 per eSIM** (a business default for Operations to confirm). A fixed rule outside the
limits is refused when saved; a percentage must be over 0 and at most 100. If Operations later narrows the limits,
rules already outside them are flagged in the portal and the markup is held within the new limits.

**Quoted means charged.** The markup rules and limits are stored with each priced search result and quote (the
`PricingBasis`), so a booking charges the markup its customer was quoted, even if the agency changes its rules in
between. Bookings store it in `bookings.agency_markup_total`.

## Where the customer price appears

- **Portal:** search results, seat maps, the quote, the booking page (*Your price, commission, net, your markup,
  your customer pays*) and the bookings list.
- **The traveller's documents:** the e-ticket PDFs (flight and bus), the ticket email attachment, and the booking
  emails show the customer price, with the markup folded into *Service charges*, and a **Booked through** block
  with the agency's name, phone and email. The commission and the agency's price are never shown to the traveller.
- **The public booking page** (`/booking/:ref`, the traveller's manage link) shows the same customer view. For an
  agency booking it hides payments, invoices, cancellation and refunds, and says *Paid through {agency}*. Every
  public call that would change or pay for an agency booking (reserve, payments, payment methods, bank deposit,
  verify, cancel, cancellation quote, invoice) is refused with 403, naming the agency to contact.
- **The YatraHyve invoice** stays billed to the agency for YatraHyve's price only.
- The traveller's refund email is not sent for agency bookings; the agency handles its customer.

## Your pricing

`GET /api/b2b/pricing` (`b2b.booking.create`, `b2b.markup.manage` or `b2b.report.view`):
- **Commission** the agency earns, per product and route, from the live `AGENCY_COMMISSION` rules that apply to it
  (rule names and other agencies' rules are never shown).
- **Markup limits** per product, and the agency's markup rules (flagging any outside the limits).

**Price check** (`POST /pricing/check`, `{productType, origin, destination, date, adults?, children?}`; 10 a
minute): a live search, with the cheapest six results explained line by line:

| Line | |
|---|---|
| Supplier fare | What the airline or operator charges |
| YatraHyve charges / discounts | B2B markup, fees and discounts, by kind (not rule names) |
| Your price | What your wallet pays |
| Your commission | Shown as a deduction |
| Your net cost | |
| Your markup | Which of your rules applied, or the minimum |
| Your customer pays | |

## Operations → Agency detail

The agency's **Pricing** panel (`pricing.view`; changes `pricing.manage`):
- **Commission and agency-specific rules:** the pricing rules that name this agency. *New commission rule* opens
  the usual rule drawer with B2B and the agency filled in (flight or bus); drafts are **published through the
  existing pricing approval** (4-eyes, [pricing.md](pricing.md)).
- **Markup limits** for this agency (or *uses the default*).
- **The agency's markups**, read-only.

*Operations → Pricing* has a **Markup limits** panel for the default.

## Commission tracking

*Commissions* in the portal (`b2b.report.view`): `GET /api/b2b/commissions?from=&to=&state=&page=`, and the same
as CSV (`/commissions/export.csv`, formula-safe, `no-store`, audited `b2b.commission.export`).

| State | When |
|---|---|
| **Pending** | Booked, ticket not issued yet |
| **Paid** | Ticket issued: commission credited to the wallet (journal `BOOKING_TICKETED`) |
| **Taken back** | The issued ticket was refunded (journal `COMMISSION_REVERSED`, see [b2b-booking.md](b2b-booking.md)) |
| **Not earned** | Closed, or the hold expired or was cancelled, with no ticket issued |

- **Per booking:** reference, route, customer, commission, state and when, and the agency's markup.
- **Per period:** totals (pending, paid, taken back, net, markup on issued bookings) for the booking-date filter,
  and **by month**, grouped by when the money moved (Nepal time).
- Amounts come from the ledger journals, so the report matches the wallet.

## API

**Agency (`/api/b2b`):**

| Call | Permission | |
|---|---|---|
| `GET /pricing` | booking.create, markup.manage or report.view | Commission, limits, markups |
| `POST /pricing/markups` | markup.manage | Audited `b2b.markup.create` |
| `PATCH`/`DELETE /pricing/markups/:id` | markup.manage | Audited `b2b.markup.update` / `.delete` |
| `POST /pricing/check` | booking.create or markup.manage | Rate-limited |
| `GET /commissions`, `/commissions/export.csv` | report.view | |

Search, seat map and quote responses add `agencyMarkup` and `customerPrice` (flights), `agencyMarkupFrom` (bus
trips) and `agencyMarkup` per seat. Booking money (`B2bMoney`) adds `agencyMarkup` and `customerPrice`.

**Operations (`/api/admin/pricing`):** `GET`/`PUT /markup-limits` (`{agencyId | null, productType, limit | null}`,
audited `pricing.markup_limits.update`), `GET /agencies/:id/markups`, and `GET /rules?agencyId=`.

## Who can do what

| | Agency Admin | Booking Agent | Accountant |
|---|---|---|---|
| See *Your pricing*, price check | ✓ | ✓ | ✓ (no check) |
| `b2b.markup.manage`: set markups | ✓ | | |
| `b2b.report.view`: commissions | ✓ | | ✓ |

## Database

Migration `0027_agency_pricing`: `agency_markups`, `agency_markup_limits` (agency null = default), and
`bookings.agency_markup_total`.

## On the agency's storefront (7.6)

On an agency's white-label storefront the customer pays the agency's B2B price (the B2B rules that apply to it, with
its commission) plus the agency's own markup, from the same markup rules and limits. The markup is folded into the
price as a service charge, so the customer sees one price. The markup and the commission are credited to the
agency's wallet when the booking is issued. See [storefronts.md](storefronts.md#pricing-and-money).

## Not built yet

- **Collecting the markup through YatraHyve** (a payable to the agency).
- **Per-booking markup** (it is per passenger or seat).
- **Pricing rules a parent sets for its whole branch.** Sub-agents get the generic B2B rules, their own
  agency rules and their own markup, not the parent's rules. Commission sharing (5.6) is in
  [sub-agents.md](sub-agents.md).
- Commission is on the B2B dashboard and in Reports since 5.7 ([agency-reports.md](agency-reports.md)).
