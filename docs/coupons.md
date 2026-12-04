# Coupons

Milestones 4.1 (the engine) and 4.2 (the CMS, Operations' limits and the customer site). The code:
- rules and shared types: `packages/shared/src/coupons.ts`;
- the service (check, hold, redeem, give back, lists): `apps/api/src/modules/pricing/coupons.service.ts`;
- checkout check: `apps/api/src/routes/coupons.routes.ts`; booking with a code: `couponCode` on
  `POST /api/bookings` and `POST /api/bus/bookings`;
- Operations: `/api/admin/pricing/coupons` in `apps/api/src/routes/pricing.routes.ts` and
  `apps/admin/src/pages/Coupons.tsx`;
- in the CMS (4.2): `apps/api/src/modules/cms/cms-coupons.ts`, the `coupon` schema in `cms-schemas.ts`, and
  `apps/cms/src/components/CouponForm.tsx`;
- on the customer site (4.2): `apps/web/src/components/PromoCode.tsx`, `apps/web/src/pages/Offers.tsx`;
- tests: `apps/api/test/unit/coupons.test.ts`, `apps/api/test/integration/coupons.test.ts` and
  `apps/api/test/integration/cms-coupons.test.ts`.

Coupons are for consumer (B2C) bookings. Marketing creates and runs them in the CMS; someone else approves each
one; Operations sets the limits they must stay within and sees every booking that used them.

## What a coupon is

| Field | Meaning |
|---|---|
| Code | 3–24 letters, digits or dashes, stored upper-case. Customers can type it in any case. A code is never reused, even after it is retired |
| Offer | A percentage of the price, or a fixed amount off the booking |
| Maximum discount | Most one booking can get off (useful with a percentage) |
| Minimum spend | The price before the coupon must be at least this |
| Products, suppliers, route | Where it applies. Empty means anywhere. A route applies in that direction only |
| Who can use it | Everyone (guests too), signed-in customers, or signed-in customers on their first paid booking (no earlier booking with a successful payment, by account or contact email) |
| Valid from / until | When bookings can use it |
| Uses in total | Bookings that can use it |
| Uses per customer | Per account, or per contact email for guests (checked both ways) |
| Budget | Total discount it may give. The booking that reaches it gets what is left |
| Status | Draft (never offered; customers are told the code is unknown), Live, Paused, Retired |

## How the discount is worked out

```
price before coupon = supplier cost + markup + service fee − discount rules
coupon discount     = the offer on that price, capped by the maximum discount,
                      by what is left of the budget, and by our own charges
                      (markup + service fee − discount rules)
price paid          = price before coupon − coupon discount
```

**A coupon only gives away our margin.** The customer always pays at least the supplier's fare, so the
supplier payable, invoices and VAT on our charges stay right. If a trip has no fee or markup, a code can't take
anything off and the customer is told so (`NO_MARGIN`). A deeper discount, paid out of marketing money, would
need an accounting decision first (see *Not covered yet*).

The coupon is taken off the booking as a whole. Per-passenger and per-seat prices (e-tickets, seat fares) are
shown before the coupon, and the booking total after it.

## A coupon's use follows the booking

| Booking | Use |
|---|---|
| Made with a code | **Held** (`RESERVED`). Counts against every limit at once, so an unpaid booking can't lose its discount to someone else |
| Paid | **Used** (`REDEEMED`) |
| Expires, fails, or is cancelled before payment | **Given back** (`RELEASED`): the use and the budget are free again |
| Refunded without a ticket ever being issued | Given back |
| Ticketed, then cancelled | Stays used: the customer got the discount on what they paid |

The use is updated in the same transaction as the booking's status change (`core/state-machine.ts`).

When a booking is made, the coupon row is locked (`SELECT … FOR UPDATE`) while the limits are checked and the use
is recorded, so two customers racing for the last use can't both get it.

**A fare change keeps the coupon.** When the airline changes the fare before the seat is held, the booking is
re-priced with the coupon's terms as they were when the booking was made (saved on the use), never giving more
than it first promised. If the new price leaves nothing to take off, the use is given back.

## Creating a coupon in the CMS (4.2)

A coupon is a CMS entry of type `coupon` in the new **Coupons** area (`cms.area.coupons`, given to Marketing
Managers; CMS Administrators have every area). The entry's title is the coupon's name; the terms above are its
data, plus **List on the Offers page**.

It follows the normal CMS workflow (draft → in review → approved → published) with stricter rules:

| Rule | Why |
|---|---|
| Must be **approved** before it is published, whatever the site's “require approval” setting and even if the publisher can approve | A coupon gives money away |
| The approver can't be the person who last wrote it or sent it for review | Four eyes |
| Approval and publishing check it against **Operations' limits** (below), naming every problem | Marketing can save a draft outside them, but it can't go live |
| It can't be scheduled | Its own “valid from” date starts it later |
| The code can't change once the coupon has been live, and is never reused by another coupon | Customers, emails and the ledger refer to it |

The `coupons` row that pricing uses follows the entry's **published** state, in the same transaction as the
workflow step (`syncCouponEntry`):

| Entry | Coupon |
|---|---|
| Published | Live (created on first publish, terms updated on each republish) |
| Published but turned off (*Active* off) | Paused at once; on again resumes it |
| Unpublished | Paused |
| Archived or deleted | Retired |

Editing a live coupon changes only the working copy: customers keep the published terms until the change is
approved and published again. Bookings already made keep the terms they were booked with.

Coupon entries are only shown to people with the Coupons area or the right to approve; other CMS users don't see
them in lists, search or the dashboard.

**Usage in the CMS.** The coupon's editor shows uses (paid, held by unpaid bookings, given back), discount given
and on hold, and budget left (`GET /api/cms/admin/entries/:id/coupon-usage`). It never shows bookings, customers
or the ledger: those stay in Operations.

## Limits Operations sets (4.2)

One row in `coupon_limits`, edited in Operations → Coupons → *Limits on marketing's coupons* by anyone with
`pricing.manage` (audited as `pricing.coupon_limits.update` with the values before and after):

| Limit | Default | Effect |
|---|---|---|
| Highest percentage off | 20% | Percentage coupons can't offer more |
| Most off one booking | NPR 1,000 | Percentage coupons must have a maximum discount within it; fixed coupons can't take more off |
| Largest budget per coupon | NPR 1,00,000 | Every coupon needs a budget within it |

Empty means no limit. The rules are `couponLimitProblems` in the shared package, so the CMS editor shows the same
problems while marketing types. New limits apply when a coupon is next approved or published; live coupons keep
their terms.

| Route | Permission |
|---|---|
| `GET /api/admin/pricing/coupon-limits` | `pricing.view` |
| `PUT /api/admin/pricing/coupon-limits` `{ maxPercent, maxDiscountPerBooking, maxBudget }` | `pricing.manage` |
| `GET /api/cms/admin/coupons/limits` | CMS: Coupons or Promotions area, or approve |

## Promotions and the Offers page (4.2)

**A promotion that promises a discount advertises a coupon.** The promotion has a *Coupon it advertises* field
(`couponCode`, picked from `GET /api/cms/admin/coupons/linkable`). Approval and publishing refuse a promotion
whose wording sounds like a discount (`DISCOUNT_TERMS`) unless it links a live coupon. The old manual
“Pricing confirmed” tick is now only for offers an Operations discount rule honours without a code
(“Honoured by a discount rule”). A linked coupon must be live when the promotion is approved and published.

On the site, each promotion carries its coupon (`data.coupon`: code, offer and conditions, no usage). A promotion
whose coupon isn't usable right now (paused, retired, not started, ended, out of uses or budget) is hidden, so the
site never advertises a code that won't work. CMS preview shows it without the coupon instead.

**Offers page.** `GET /api/cms/offers` lists live coupons that marketing ticked *List on the Offers page*, that have
started, haven't ended and have uses and budget left, soonest-ending first. It is cached like other public content
(30 s). The customer site shows them at `/offers` with the code, the conditions in plain words, and *Use on
flights* / *Use on buses*, which carry the code to the next checkout in that tab. `/offers` is in the sitemap and
can be added to the navigation (it is in the CMS link picker).

## Checkout

```
POST /api/coupons/check
{ "code": "dashain10", "email": "optional contact email",
  "flight": { "outboundOfferId": "…", "inboundOfferId": "…" }   // or
  "bus": { "tripId": "…", "seatNumbers": ["A1", "A2"] } }
→ 200 { "coupon": { "code": "DASHAIN10", "name": "…", "priceBefore": 7680, "discount": 300, "priceAfter": 7380, "currency": "NPR" } }
→ 422 { "error": { "code": "COUPON_NOT_VALID", "message": "This code has expired.", "details": { "reason": "ENDED" } } }
```

The check holds nothing and is limited to 20 requests per 10 minutes per visitor, so codes can't be guessed.
The booking request carries `couponCode` and checks everything again. If the code no longer applies, the
booking is refused with the same 422 and nothing is booked; the customer can remove the code and book again.

Reasons (`COUPON_REFUSALS` in the shared package has the customer wording): `UNKNOWN`, `NOT_STARTED`, `ENDED`,
`INACTIVE`, `PRODUCT`, `SUPPLIER`, `ROUTE`, `MIN_SPEND`, `SIGN_IN`, `FIRST_BOOKING`, `USED_UP`, `CUSTOMER_LIMIT`,
`NO_MARGIN`.

**On the customer site (4.2)** both checkouts have *Have a promo code?* in the trip summary. Applying calls the
check above (with the contact email when it's filled in), shows the coupon line and the new total, and the booking
sends `couponCode`. A code chosen on the Offers page or a promotion is tried automatically at the next checkout.
If the booking refuses the code, the customer sees why and can remove it and book again. The booking page shows
the coupon in the fare summary.

## Where the discount shows up

- **Booking:** `discount_total` includes it; `coupon_code` and `coupon_discount_total` say which part was the
  coupon. The booking summary has `coupon: { code, discount }`.
- **Price quote:** `coupon_code` and `coupon_discount` (part of `discount`), shown in Operations' price quote.
- **Ledger:** the `BOOKING_TICKETED` journal debits a new **Coupon discounts** account (`PROMOTIONAL_DISCOUNTS`)
  with the coupon's part and credits revenue before the coupon. Revenue therefore shows what we charged, and
  coupon cost is visible on its own. See [ledger.md](ledger.md#posting-rules).
- **Invoice:** the service-charge line reads "YatraHyve service charges, after coupon CODE (NPR x off)". Its
  amount is what the customer actually paid us.
- **Cancellation:** a refund keeps our service fee, but never more of it than the customer paid after the coupon
  (`retainedServiceFee`). Before 4.1 the full fee was kept even when a discount rule had taken some of it off.
- **Reports and the dashboard:** net revenue is markup + fees − all discounts − commission, so it is net of
  coupons.

## Operations

Finance → **Coupons** (`/coupons`), for anyone with `pricing.view` or `pricing.manage`: each coupon with its offer,
where it applies, uses (paid and held), discount given against the budget, and a details drawer listing every
booking that used it, linked to the booking. **Export CSV** downloads those uses and is audited
(`pricing.coupon.export`). Booking detail shows the coupon under *Discount*.

| Route | Permission |
|---|---|
| `GET /api/admin/pricing/coupons?status&q` | `pricing.view` |
| `GET /api/admin/pricing/coupons/:id?status` → `{ coupon, redemptions }`; `&format=csv` for the CSV | `pricing.view` |

## Database

Migration `0021_coupon_cms` (4.2):
- `coupons.cms_entry_id` (unique): the CMS entry a coupon is run from; null for coupons made in code;
- `coupon_limits`: one row (`id = 'default'`), percentage in (0, 100], positive amounts or null.

Migration `0020_coupons`:
- `coupons`: the terms above, with checks on status, calculation, audience, positive limits and the validity
  window;
- `coupon_redemptions`: one per booking (unique `booking_id`), with the code, customer, status, discount and the
  terms at booking time;
- `bookings.coupon_code`, `bookings.coupon_discount_total` and `price_quotes.coupon_code`,
  `price_quotes.coupon_discount`, each checked to be between zero and the row's total discount.

## Not covered yet

- **Agency (B2B) bookings** can't use coupons.
- **Personal codes** (one code per customer, e.g. for email campaigns) aren't generated; a shared code with
  *uses per customer* is the way for now. Email campaigns are milestone 4.5.
- **Discounts beyond our margin** (paid for by marketing, below the supplier's fare) aren't possible: they need
  an accounting decision on how to invoice and tax them.
- **One code per booking.** Codes don't stack.
