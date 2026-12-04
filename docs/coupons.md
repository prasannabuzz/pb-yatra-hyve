# Coupons

Milestone 4.1. The code:
- rules and shared types: `packages/shared/src/coupons.ts`;
- the service (check, hold, redeem, give back, lists): `apps/api/src/modules/pricing/coupons.service.ts`;
- checkout check: `apps/api/src/routes/coupons.routes.ts`; booking with a code: `couponCode` on
  `POST /api/bookings` and `POST /api/bus/bookings`;
- Operations: `/api/admin/pricing/coupons` in `apps/api/src/routes/pricing.routes.ts` and
  `apps/admin/src/pages/Coupons.tsx`;
- tests: `apps/api/test/unit/coupons.test.ts` and `apps/api/test/integration/coupons.test.ts`.

Coupons are for consumer (B2C) bookings. Creating and running them is marketing's job in the CMS, which is
milestone 4.2. Until then coupons can only be created in code (`createCoupon`); Operations shows them read-only.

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

The promo code field on the customer site comes in 4.2.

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

Migration `0020_coupons`:
- `coupons`: the terms above, with checks on status, calculation, audience, positive limits and the validity
  window;
- `coupon_redemptions`: one per booking (unique `booking_id`), with the code, customer, status, discount and the
  terms at booking time;
- `bookings.coupon_code`, `bookings.coupon_discount_total` and `price_quotes.coupon_code`,
  `price_quotes.coupon_discount`, each checked to be between zero and the row's total discount.

## Not covered yet

- **Creating coupons** in a screen: the CMS, with approval, within limits Operations sets (4.2).
- **The promo code field** at flight and bus checkout, the Offers page and linking promotions to coupons (4.2).
- **Agency (B2B) bookings** can't use coupons.
- **Discounts beyond our margin** (paid for by marketing, below the supplier's fare) aren't possible: they need
  an accounting decision on how to invoice and tax them.
- **One code per booking.** Codes don't stack.
