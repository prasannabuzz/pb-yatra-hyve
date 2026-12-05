# Pricing engine

Since milestone 1.4, every price YatraHyve quotes comes from **pricing rules** managed in Operations →
Pricing. The old env constants (`FARE_COMMISSION_*_NPR`, `PLATFORM_SERVICE_FEE_NPR`) are only read once,
to create the first rules.

## The formula

```
supplier cost      = airline Net Fare (Buddha Air §8), after any airline commission passed on
customer price     = supplier cost + markup + service fee − discount
platform revenue   = markup + service fee − discount − agency commission
```

All arithmetic is in integer paisa. The airline's own maths (VAT/GST, PSC) is unchanged in
`modules/fares/fare-calculator.ts`. The engine is `modules/pricing/engine.ts`. It is pure: it takes fares,
rules and a context, and returns lines and totals.

## Rule kinds

| Kind | What it does | Percentage of |
| --- | --- | --- |
| `SUPPLIER_COMMISSION` | Airline commission passed on to the passenger. It lowers the taxable fare, so VAT/GST drop too. Flights only. | base fare + surcharge |
| `MARKUP` | Added to the supplier cost | supplier net fare |
| `SERVICE_FEE` | Our booking fee | supplier net fare |
| `DISCOUNT` | Taken off. Never below the supplier cost: it is capped at markup + service fee | price before discount |
| `AGENCY_COMMISSION` | B2B only. Paid to the agency out of our margin, capped at the margin. It doesn't change the customer price. | supplier net fare |

Each rule is either `FIXED` (NPR per passenger) or `PERCENT`. It can have per-passenger `minAmount` and
`maxAmount` caps.

**Scope** fields left blank mean "any":
- product
- supplier
- channel (B2C/B2B)
- agency (B2B only)
- passenger type
- origin and destination
- sale window (`validFrom` / `validTo`, checked against when the price is quoted)

## Which rule applies

For each passenger type, **one rule of each kind** applies. Among the ACTIVE rules that match:
1. highest `priority`;
2. then the most specific (more scope fields set);
3. then the most recently published;
4. then the lowest id, so the result is always deterministic.

Rules don't stack. For example, a route-specific markup replaces the general one; it isn't added to it.

## Lifecycle and maker-checker

```
DRAFT ──publish (approval)──► ACTIVE ──retire (approval)──► RETIRED
```

- Drafts can be edited and deleted. Each edit bumps `version`.
- Publishing and retiring go through `requestOrExecute('pricing.rule.publish')`.
  - The policy is **on by default**.
  - A second person with `pricing.manage` and `approval.decide` approves in Operations → Approvals.
  - The approval only applies to the draft version it was requested for.
  - A draft is locked while its request is pending.
- ACTIVE rules are never edited. To change one, duplicate it, publish the copy, then retire the original.
  This keeps every stored quote's rule snapshot meaningful.
- Audit actions: `pricing.rule.create|update|delete|publish|retire`, plus the `approval.*` entries.

Permissions:
- `pricing.view`: rules, previews and booking quotes. Default for Operations Manager, Finance Manager and
  Finance Executive.
- `pricing.manage`: drafting and requesting publish/retire. Default for Finance Manager only.
- Roles that already exist in a database keep their grants. Add `pricing.view` in Roles & permissions if
  you want it on an existing role.

## Quotes: what a booking remembers

- **At search**, the API loads the live rules for the channel (public search is B2C). It stores them with
  the offer (`StoredOffer.pricing`: channel, agency, time, rule snapshots).
- **At booking**, a B2C booking reuses the search's rules, so the customer pays **exactly what they were
  shown**, even if a rule changed in the meantime. Any other channel uses the rules live right now.
- The booking header stores the totals:
  - `net_fare_total` (supplier cost)
  - `markup_total`
  - `service_fee_total`
  - `discount_total`
  - `agency_commission_total`
  - `total_amount`
- An immutable **`price_quotes`** row (plus `price_quote_lines`) is written with the full rule snapshot.
  - A trigger rejects UPDATE/DELETE on both tables.
  - A CHECK requires `selling_price = supplier_cost + markup + service_fee − discount`.
- **At revalidation**, the booking is re-priced with its own quote's rules and time. Only a real change from
  the supplier shows up as `FARE_CHANGED`; a rule edit never does. If the price changed, a new
  `REVALIDATION` quote is written. The latest quote is the current one.

Bookings made before 1.4 have no quote. Revalidating them uses the live rules.

## What customers see

- The website, checkout and e-ticket show markup together with our service fee as **"YatraHyve service
  fee"**, and our discount as **"YatraHyve discount"**.
- Airline commission passed on still shows as **"Airline discount"**.
- Agency commission is never shown to the traveller.

## Operations

**Operations → Pricing:**
- Live, Drafts and Retired tabs.
- New / edit drawer.
- Publish and retire, through approval.
- Duplicate.
- **Price check**: price a sample fare with the live rules, or as if a given draft were live.

**Booking detail:**
- A **Price quote** panel: lines, customer price, supplier cost, agency commission and YatraHyve revenue.
  Only visible with `pricing.view`/`pricing.manage`; others get `priceQuotes: null`.
- A "YatraHyve revenue" stat.

The dashboard shows "YatraHyve revenue (30d)": markup + fees − discounts − agency commission, on ticketed
bookings.

## API (`/api/admin/pricing`)

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /rules?status=&productType=&agencyId=` | view | Includes `pendingApproval`. `agencyId` lists one agency's rules (Operations → Agency detail) |
| `GET /rules/:id` | view | |
| `POST /rules` | manage | Creates a DRAFT. The agency is given as `agencyCode` |
| `PUT /rules/:id` | manage | DRAFT only, refused while approval is pending |
| `DELETE /rules/:id` | manage | DRAFT only |
| `POST /rules/:id/duplicate` | manage | New DRAFT |
| `POST /rules/:id/publish`, `/retire` | manage | `202 PENDING_APPROVAL` while the policy is on |
| `POST /preview` | view | Sample fare + context, optional `includeDraftId`. Stores nothing |
| `GET /markup-limits` | view | Agency markup limits: default and per agency (5.4) |
| `PUT /markup-limits` | manage | `{agencyId \| null, productType, limit \| null}`; audited |
| `GET /agencies/:id/markups` | view | The agency's own markup rules, read-only |

`GET /api/admin/bookings/:ref` adds `priceQuotes` and the new `internal.*Total` fields.
`GET /api/admin/dashboard` adds `revenue.platformRevenue30d`.

## Upgrading from env settings

On boot, `syncPricing` runs. If `pricing_rules` is empty, it turns non-zero values into ACTIVE rules:
- `FARE_COMMISSION_ADULT_NPR` / `_CHILD_NPR` → `SUPPLIER_COMMISSION` for buddha-air, adults/children.
- `PLATFORM_SERVICE_FEE_NPR` → `SERVICE_FEE`.

Prices are therefore identical before and after the upgrade. Once any rule exists, the env values are
ignored, with a warning in the log. Remove them from your env when convenient.

## Not covered yet

- **Per-booking amounts.** Rules are per passenger only.
- **Coupons / promo codes** are their own thing since 4.1, applied after the rules: see [coupons.md](coupons.md).
- **The agency's own markup** (5.4) is not a pricing rule: it is the agency's money, added after our B2B price,
  within limits Operations sets. See [agency-pricing.md](agency-pricing.md).
- **Tax on our own fees.** Since 3.5, invoices treat YatraHyve's charges (total − net fare) as VAT-inclusive at
  `INVOICE_VAT_PERCENT` once `COMPANY_PAN` is set ([finance.md](finance.md#invoices-and-credit-notes)). Pricing
  itself still doesn't add VAT on top. Confirm the treatment
  with your accountant before charging fees in production.
