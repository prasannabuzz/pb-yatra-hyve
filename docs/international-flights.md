# International flights (6.3)

Customers and agencies book flights abroad: one way or return, direct or with connections, with every traveller's
passport. Offers come from a GDS or aggregator through an **offer-and-order** contract (NDC style); domestic
routes keep going to the domestic airlines.

**Supplier status:** no live GDS or aggregator is connected. Bookings use the **test supplier**
(`mock-intl-air`): real airports, **made-up airlines** (T1 "Test Himalaya Airways", T2 "Test Gulf Wings", T3
"Test Lion Connect", T4 "Test Ganga Air") and tickets that can't be used to travel. Everything it produces is
marked as a test (badges, notes, `testInventory` in the API, e-ticket banner and watermark). It is on when
`INTL_FLIGHTS_MOCK_ENABLED=true` and never in production.

## Contract

`IIntlFlightSupplier` (`apps/api/src/integrations/flights-intl/types.ts`):

| Call | What it does |
| --- | --- |
| `places()` | Airports the supplier sells (code, name, city, country). Cached 1 h. |
| `search({ slices, adults, children, cabin })` | Whole-itinerary offers: one slice for one way, two for return; each slice has its segments (marketing/operating carrier, flight, times local, duration, aircraft, cabin, fare basis). Per offer: validating carrier, fare brand, fares per passenger type (base, taxes), total and currency, baggage, conditions (refundable + penalty, changeable + penalty, void hours), passport required, seats left, expiry. |
| `priceOffer(offerId)` | The price check: the offer as it stands now, or `GONE`. |
| `createOrder({ offerId, reference, passengers, contact, expectedTotal, currency, hold })` | Books with passports. `HELD` (with a payment deadline), `TICKETED` (when `hold: false`), `PRICE_CHANGED`, `PENDING`, `FAILED` (+ `retryable`). Must be idempotent on our `reference`. |
| `ticketOrder({ orderId, amount, currency })` | Pays for a held order and issues tickets (ticket number per passenger). |
| `getOrder(orderId)` / `findOrder(reference)` | Looks an order up: used whenever an answer was unclear, so nothing is booked or ticketed twice. |
| `cancelHold(orderId)` | Releases an unpaid hold. |
| `quoteCancellation(orderId)` → `confirmCancellation(quoteId)` | Quote first (`VOID` or `REFUND`, refund amount, penalty), then confirm: `CANCELLED`, `PENDING` or `FAILED`. |

Capabilities: `holds`, `orderLookup`, `cancellation`, `infants` (false: infants can't be booked online yet).

## Flow

1. **Search** (`POST /api/intl-flights/search`): refused when both airports are in Nepal ("search domestic
   flights instead"); 1–9 travellers, at most two children per adult; up to 330 days ahead. Offers are stored in
   `search_offers` (our offer id is the row id) with the rules and the **exchange-rate snapshot** they were priced
   with. The domestic booking flow refuses these offers and vice versa.
2. **Price check** (`POST /api/intl-flights/offers/:id/price`): asks the supplier again and reprices at the
   search's rate; the stored offer is updated so booking charges what the check showed.
3. **Booking** (`POST /api/intl-flights/bookings`, idempotent): travellers as in the passport (English
   letters), date of birth (adult 12+, child 2–11 on the travel dates), passport number, issuing country and
   expiry — valid **6 months after the trip** (`INTL_PASSPORT_VALIDITY_MONTHS`); duplicate travellers or passport
   numbers are refused with the field named (`details.issues`). Passport numbers are encrypted; views show the
   last four characters. Then **reserve**: price check once more and `createOrder(hold)`. Our hold is the
   shorter of the supplier's deadline and `INTL_FLIGHT_PAYMENT_MINUTES` (30).
   - **Fare changed** → back to `PASSENGER_DETAILS_SUBMITTED` at the new price (REVALIDATION quote,
     `FARE_CHANGED`); the customer accepts by reserving again.
   - **No answer** → `findOrder(reference)`; only if nothing is found does the booking go back.
   - **Sold out / refused** → `FAILED`.
4. **Payment** → `ticketOrder`. `TICKETED` records the tickets (one per traveller and flight), the void deadline
   and syncs the ledger. A timeout or `PENDING` leaves `lastError`; the reconciliation job looks the order up
   (up to `TICKETING_MAX_LOOKUPS`, then `TICKETING_FAILED` for a manual check). A refusal → `TICKETING_FAILED`; a
   retry looks the order up first.
5. **E-ticket**: `eticket.pdf` renders the international itinerary receipt (every flight in local time,
   connections, travellers with masked passport and ticket numbers, baggage, fare rules, fare summary). No GST
   invoice is issued for an international supplier's booking.

## Cancellation

- **Before payment:** cancelled at once; the held order is released (`cancelHold`; if that fails it lapses at
  the supplier's deadline).
- **Ticketed:** the supplier quotes, we show it, the customer confirms:
  - within the **void window** (test supplier: 24 h) the airline keeps nothing;
  - after it, the fare rules apply (test: Flex refunds less USD 60 a traveller; Saver refunds the taxes only).
  - Customer refund = total paid − our service fee − (supplier total − supplier refund) × the booking's rate.
    Tickets become `VOID` or `REFUNDED`; the refund is queued for Finance and the ledger synced.
- A supplier that answers `PENDING`, has no cancellation or quotes in another currency → a cancellation request
  for Operations.

## Money

Fares are in the supplier's currency (test: USD), converted at Finance's approved rate (with buffer) at search
time and kept with the booking (`fx_rate`, `fx_rate_id`, `supplier_amount`). `priceAirFares` prices them: net =
base − `SUPPLIER_COMMISSION` (base only) + taxes, no Nepali VAT on top, then markup, service fee, discount and
agency commission per traveller. Agencies' own markup applies per route.

**Rules scoping:** pricing rules with `productType = FLIGHT` and **no supplier code apply to international
bookings too**. Scope domestic-only rules to their airline codes, and international rules to `mock-intl-air`
(or the live supplier's code).

## Where it shows

- **Consumer:** "International" tab on the home page, `/international` (laid out like domestic results: route
  summary with Modify, date strip, filters for departure time, price, direct only, refundable and airline,
  sorting, and cards whose fare details show each flight, the price breakdown, baggage and rules),
  `/international/checkout?offer=` (price check, travellers with
  passports, contact, promo code), booking page with the itinerary, masked passports and the void deadline.
- **Business portal:** Book → International flights (search, choose with commission, travellers with passports,
  review, wallet payment); booking detail with the itinerary.
- **Operations:** booking page "International flight" panel (supplier, order id, fare brand, rules, payment
  deadline, ticketed, void until) and passports by last four characters. Lists show the whole route (first
  origin → last destination of the outbound).
- **Supplier log:** calls are recorded in `api_transactions`; names, dates of birth and passports are masked.

## Test supplier details

27 airports with coordinates and fixed UTC offsets; schedules derived from a hash of the route so the same
search gives the same flights; durations from distance; connections at the carrier's hub (75 min–10 h). Fares in
USD, Saver and Flex (×1.35) per itinerary, cabin factors, children 75 % of base. Holds last 2 h; offers 30 min.
Tests drive it with `MockIntlFlightSupplier.inject(...)` (search error, price increase, sold out, order
timeout/refusal, ticketing pending/refusal/timeout, cancellation failure), `ageTicket` and `reset`.

## Connecting a live supplier (checklist)

1. Write the adapter under `integrations/flights-intl/<supplier>/` implementing the contract; add a
   `SUPPLIER_DEFINITIONS` entry with `contract: 'intl-flight'` and its credentials in env.
2. Map their offer and order ids, PNR, ticket numbers, deadlines, baggage and penalties; check that orders are
   idempotent on our reference (or that `findOrder` can find them by it).
3. In their sandbox: one-way and return, connections, child fares, price change at order, hold expiry,
   ticketing timeout followed by lookup, void, refund after void, a non-refundable fare.
4. Confirm the currency and how they bill us (deposit, card, BSP); set Finance's rate for it.
5. Mask anything personal in the call log (passports are already masked by key name).
6. Scope pricing rules; switch the test supplier off; turn the product on in Operations.

## Not yet

Infants, seat selection, extra bags and other ancillaries, changes after ticketing (handled by support),
schedule-change notices from the supplier, multi-city trips, mixed-carrier return fares.
