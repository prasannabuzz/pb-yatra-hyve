# Products, exchange rates and travel documents (6.1)

The foundations the Step 6 products build on: the list of what YatraHyve sells and whether each is on,
supplier prices in foreign currency, passport details, and a generic voucher. See also
[finance.md](finance.md), [ledger.md](ledger.md), [supplier-management.md](supplier-management.md) and
[b2b-booking.md](b2b-booking.md).

## Product types

`PRODUCT_TYPES` (shared `booking-status.ts`): FLIGHT, BUS, ESIM, HOTEL, TOUR, INSURANCE, RENTAL. Each has a
label (`PRODUCT_LABELS`) and the name of its travel document (`PRODUCT_DOCUMENT_LABELS`: e-ticket, voucher,
policy, eSIM details).

| Product | Status machine |
| --- | --- |
| Flight | Held fare, payment, ticketing (unchanged) |
| Bus, tour | Places held, payment, confirmation (tours hold places like seats) |
| Hotel, rental, insurance | `CONFIRM_ON_PAYMENT_TRANSITIONS`: no hold; booked with the supplier after payment; cancellable once confirmed. "Awaiting payment" (`PASSENGER_DETAILS_SUBMITTED`) counts as a hold status, so an unpaid booking expires when its payment window ends (6.4) |

Code that issues, reconciles, cancels or prints documents dispatches on the product explicitly. A product
without its own handler yet gets `CAPABILITY_NOT_SUPPORTED` instead of being treated as a flight.

## Offerings and product switches

What customers see is an **offering** (`OFFERINGS`, shared `products.ts`): domestic flights, buses,
international flights, travel eSIM, hotels, tours, insurance, rentals. Several offerings can share a product
type (domestic and international flights are both FLIGHT).

An offering is **available** on a channel (consumer site B2C, Business portal B2B) when all three hold:

| Reason it isn't | Code |
| --- | --- |
| Not built yet (its milestone hasn't shipped) | `NOT_BUILT` |
| Switched off in Operations for that channel | `SWITCHED_OFF` |
| No supplier open for it | `NO_SUPPLIER` |

Today domestic flights use the configured airlines, buses the configured bus operators, eSIMs the eSIM
suppliers, international flights the international flight suppliers (6.3), hotels the hotel suppliers (6.4,
[hotels.md](hotels.md)) tours YatraHyve's own-inventory supplier (6.5, [tours.md](tours.md)), which is
real inventory rather than a test supplier, insurance the insurers (6.6, [insurance.md](insurance.md)), and
rentals the rental suppliers (6.7, [rentals.md](rentals.md)): partners' fleets managed in Operations
(`yatrahyve-rentals`, real inventory) and the test supplier `mock-rental`. Every offering is now built, so
`NOT_BUILT` no longer occurs; it stays for future offerings.

**Switches** (Operations → **Products**, `product.manage`, Operations Manager by default):
- one switch per offering and channel; no row means the offering's default, which is on for both except for
  offerings that are **off by default** (`defaultOn: false`: travel insurance, 6.6);
- switching such an offering on needs a note of at least 10 characters naming the authorisation to sell it
  (`switchOnNote`, shown in the drawer); the product list says "Never changed: off by default";
- switching off needs a reason, shown in Operations and recorded in the audit trail (`product.switch`);
- the last change (who, when, reason) is shown in the drawer.

**Enforcement:** consumer and B2B search, quote and booking routes for flights and buses use
`requireOffering`, which answers **503 `PRODUCT_UNAVAILABLE`** with the reason. Bookings already made are not
affected: they can still be paid, cancelled and viewed.

**Where it shows:** `GET /api/products` and `/api/meta` (`products`) for the consumer site, which hides the bus
tab when buses are off; `GET /api/b2b/catalog` for the portal, whose Book page marks offerings *Soon* (not
built) or *Unavailable*.

## Exchange rates

Customers and agencies always pay in rupees. A supplier that prices in another currency is converted at
**Finance's rate plus a buffer**, fixed on the quote.

- **Currencies:** USD, EUR, GBP, INR, AUD, CNY, THB, AED, SGD, JPY, HKD, MYR.
- **A rate** is rupees per unit, with a **buffer** (0–10%, default 2%), a **validity** (1–31 days, default 7)
  and a source.
- **Applied rate** = rate × (1 + buffer ÷ 100), to 4 decimals; the rupee price is rounded to the paisa.
- **History is kept:** rates are append-only (a database trigger refuses changes and deletes); the newest
  row per currency is in force.
- **Expired rate:** quoting in that currency fails with **503 `FX_RATE_UNAVAILABLE`** rather than using an old
  rate.
- **Setting a rate** (`finance.fx.manage`, Finance Manager, sensitive) is the maker-checker action
  `finance.fx.set`, on by default: a second person approves it in Operations → Approvals. A change of more than
  5% from the current rate needs a note.
- **Snapshot:** the quote and the booking keep `supplier_currency`, `supplier_amount`, `fx_rate` (applied)
  and `fx_rate_id`. A database check requires all four or none.

Operations → **Exchange rates** lists currencies with a rate or a pending change (status, expiry), a form with
a live preview of the applied rate, and each currency's history.

**Development sample rate.** The test suppliers for international flights and hotels price in USD, so on the
embedded development database (PGlite, never in production) the API adds a USD rate at start: NPR 149.06 with the
default 2% buffer, valid 31 days, with its source marked as a sample. It is renewed at a later start once it has
expired, and is never written over a rate Finance has set. A real PostgreSQL database gets no rate this way.

The same rates, **without the buffer**, give the approximate prices shown in other currencies on the consumer
site and the Business portal (7.2): see [markets.md](markets.md).

## Suppliers paid in foreign currency

- **Settlement currency** on the supplier's settlement terms (`NPR` by default). It can be changed only while
  nothing is owed, so a payable is never in two currencies.
- **Ticketing** posts the payable in rupees as before, and the ledger line also records the foreign amount
  (`foreign_currency`, `foreign_amount` on `ledger_entries`).
- **Payables** show what is owed in the supplier's currency and the average booked rate.
- **Recording a payment** to such a supplier needs the amount in both currencies. The payment clears the
  payable at the booked rate; anything paid beyond what is owed (a deposit) is valued at the payment's own
  rate. The difference goes to **`FX_GAIN_LOSS`** (debit = loss, credit = gain). The balance is read under a
  row lock so two payments can't clear the same rupees.

Example: owed USD 100 booked at NPR 13,600. Paid USD 100 costing NPR 13,800 → payable cleared 13,600, FX loss
200.

## Travel documents

Passengers can carry a travel document: type (passport), number, issuing country and expiry.

- **The number is encrypted** with the personal-data key (`AGENCY_DATA_KEY`, the same box as agency customers),
  bound to the passenger row; only the last four characters are stored in clear and shown. Keys are rotated at
  boot like the other encrypted fields.
- **Validity:** `passportProblem` refuses a passport that expires before the trip ends or within six months
  after it (the number of months is a parameter for suppliers with other rules).
- Booking views show the document with the masked number. International flights (6.3) are the first flow that
  asks for it (see [international-flights.md](international-flights.md)).

## Vouchers

`renderVoucherPdf` produces a voucher for products without an e-ticket: reference, product, supplier
reference, travellers, dates, inclusions, the supplier's instructions and contact. Bookings on test
suppliers (or sample tour packages and sample rental partners) carry a banner and a watermark saying they are not
valid for travel. Hotels (6.4), tours (6.5), insurance (6.6, the policy schedule) and rentals (6.7) use it.

## API

| Route | Permission | |
| --- | --- | --- |
| `GET /api/products` | public | Offerings for the consumer site (cached 30 s) |
| `GET /api/admin/products` | `supplier.view` | Offerings with switches, suppliers, last change |
| `PUT /api/admin/products/:code` `{B2C?, B2B?, note?}` | `product.manage` | Audited `product.switch` |
| `GET /api/admin/exchange-rates` | `finance.ledger.view` | Rates in force and pending changes |
| `GET /api/admin/exchange-rates/:currency` | `finance.ledger.view` | History |
| `POST /api/admin/exchange-rates` `{currency, rate, bufferPercent, maxAgeDays?, source, note?}` | `finance.fx.manage` | 202 while waiting for approval; audited `finance.fx.request` |

## Database (migration 0030)

- `exchange_rates` (append-only) and `product_switches`.
- `bookings` and `price_quotes`: the FX snapshot columns; `bookings.product_type` accepts the new types.
- `booking_passengers`: document type, encrypted number, last four, country, expiry.
- `ledger_entries`: `foreign_currency`, `foreign_amount` (both or neither).
- `supplier_profiles.settlement_currency`.

## Not built yet

- Travel eSIM (6.2) is the first product priced in a foreign currency (US dollars): see [esim.md](esim.md).
  International flights (6.3) follow, and refund a ticketed booking under the fare rules at the booking's own
  rate: see [international-flights.md](international-flights.md).
- Rates are entered by hand; there is no feed from a bank or Nepal Rastra Bank.
- Customer refunds are in rupees as today. Recovering a refund from a supplier paid in foreign currency is
  not handled yet and comes with the first such product.
