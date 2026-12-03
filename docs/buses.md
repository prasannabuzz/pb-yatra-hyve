# Buses

Milestone 2.2 (Step 2): the bus supplier framework and a mock operator. The customer screens (search widget,
results, seat map, checkout, bus e-ticket) come in 2.3.

Code:
- `apps/api/src/integrations/buses/`: the `IBusSupplier` contract, the registry and the mock operator.
- `apps/api/src/modules/buses/bus.service.ts`: search, seat layout, booking with a seat hold, confirmation and
  cancellation.
- `apps/api/src/routes/bus.routes.ts`: the public endpoints.
- `packages/shared/src/bus.ts`: the shapes the API returns.

> **Test inventory only.** No bus operator API or credentials are available yet. The only bus supplier is
> `mock-bus`, a generated timetable labelled **Test inventory** everywhere. A real operator plugs in by
> implementing `IBusSupplier` (see [Adding a bus supplier](#adding-a-bus-supplier)). Nothing else changes.

## Model

A **supplier** is an integration: one operator's own system, or an aggregator selling many operators. Every
trip names its **operator**, so results from several suppliers and operators are listed together. Bus bookings
use the shared booking core (`productType = 'BUS'`, the `BUS` lifecycle in `packages/shared/src/booking-status.ts`):

```
PASSENGER_DETAILS_SUBMITTED → RESERVATION_PENDING → RESERVED (seats held) → PAYMENT_PENDING → PAYMENT_SUCCESS
  → TICKET_ISSUANCE_PENDING → TICKETED (operator confirmed) → CANCELLATION_REQUESTED → CANCELLED → REFUND_PENDING → REFUNDED
```

Hold expiry, payments, refunds, the ledger, notifications and the reconciliation job are the same code paths
as flights. `issueTickets` and `reconcileIssuance` hand bus bookings to the bus service.

## `IBusSupplier`

| Method | |
|---|---|
| `listCities()` | Cities served (code + name) |
| `search({origin, destination, date})` | Trips with operator, bus type, AC/sleeper, times, seats left, lowest fare, amenities, boarding and dropping points, cancellation policy |
| `getSeatLayout(tripId)` | Decks, grid positions, seater/sleeper, availability, women-only seats, fare per seat |
| `holdSeats(...)` | Hold seats for named passengers at chosen points. Returns the hold reference, its expiry and the fare of each seat |
| `releaseHold(ref)` | Give seats back (cancelled before payment) |
| `confirm({holdReference, transactionId})` | `CONFIRMED` only on explicit confirmation; `PENDING` means unknown |
| `lookupConfirmation(transactionId)` | Resolves a `PENDING` confirmation; never confirm twice |
| `cancel({pnr, seatNumbers})` | Operator's charge and refund for the cancelled seats |

`capabilities`: `holds`, `cancellation`, `partialCancellation`, `transactionLookup`. A supplier without online
cancellation gets a cancellation *request* for Operations, as with flights.

## Data

| Table | |
|---|---|
| `bus_trips` | One row per supplier trip seen in search (refreshed on every search): our `tripId`, the supplier's trip and the pricing rules its shown price came from. Expires with `SEARCH_OFFER_TTL_MINUTES` |
| `booking_bus_trips` | The trip as booked: operator, times, chosen boarding and dropping points, cancellation policy, hold reference |
| `booking_bus_seats` | One seat per passenger: seat, deck, age, operator fare, customer fare, status `PENDING → HELD → CONFIRMED` (or `RELEASED` / `CANCELLED`), ticket number |

Passengers are ordinary `booking_passengers` rows. `booking_bus_seats_live_uq` lets a seat be live on only one
of our bookings at a time, so we never sell a seat twice even if a supplier would let us. Expired holds and
pre-payment cancellations release the seat rows.

## Prices

The operator's fare is per seat (VAT included). `priceBusSeats` applies the pricing rules with product
`BUS`, matched as passenger type `ADULT`:

1. supplier commission passed on;
2. markup;
3. service fee;
4. discount, never below cost;
5. agency commission (B2B).

Pricing rules can be scoped by city code (origin and destination) and by supplier. The seat fares are checked
again against the supplier's live layout and against the hold. If the hold's fares differ, the seats are
released and the customer is asked to choose again (`FARE_CHANGED`). Prices are never taken from the browser.

## Rules

- Up to 6 seats per booking, one passenger per seat (name, gender, age). Nationality defaults to Nepal.
- Women-only seats need a female passenger.
- Duplicate guard: one active booking per contact email per trip.
- Seat hold: the supplier's expiry, else `BUS_HOLD_MINUTES` (15). The mock holds for 15 minutes.
- Cancelling a confirmed ticket:
  - The operator's policy charge applies. The mock charges 10% from 24 hours before departure, 25% from
    12 hours, and 50% from 4 hours. Inside 4 hours it can't be cancelled.
  - Our service fee is kept.
  - The rest is queued as a refund for Finance.
  - The cancellation is recorded as `APPROVED`, with the operator's reference and charge in the note.
  - If the operator refuses, nothing changes.

## API (2.2)

| Method & path | |
|---|---|
| `GET /api/bus/cities` | Cities of every open bus supplier |
| `GET /api/bus/search?origin=KTM&destination=PKR&date=YYYY-MM-DD` | `{trips, warnings, providerErrors}`. Each trip has `testInventory`. 503 when no bus supplier is open |
| `GET /api/bus/trips/:tripId/seats` | Seat layout with customer prices. 410 if the trip is unknown or the search expired |
| `GET /api/meta` | Now also lists `buses` (code, name, configured, testInventory, capabilities) |

Booking, payment and cancellation endpoints come with 2.3. The service functions behind them
(`createBusBooking`, `cancelBusBooking`, `quoteBusCancellation`, `confirmBusBooking`) are built and tested.
Booking summaries carry a `bus` block (trip, points, seats).

## The mock operator (`mock-bus`)

- Six cities: Kathmandu, Pokhara, Chitwan, Lumbini/Bhairahawa, Biratnagar and Janakpur. Seven routes run both
  ways.
- Up to four services a day from fictional operators, all named "Test …":
  - 06:30 AC deluxe, 2+2 seating;
  - 07:15 tourist sofa seater, 2+1;
  - 13:00 non-AC, 2+2;
  - 19:30 AC sleeper on two decks (routes of 8 hours or more).
- The two front seats on the door side are for women.
- About a third of the seats show as already sold: the same seats for a given trip every time.
- Sold for the next 90 days. Sales close 30 minutes before departure.
- Holds and tickets are kept in memory. They survive an Ops settings change, but not an API restart.
- Mode `mock`:
  - Operations shows **Test inventory**;
  - every trip, layout and booking says `testInventory: true`;
  - `defaultEnabled` is false in production, so production can never run it.
  - `BUS_MOCK_ENABLED=false` hides it elsewhere too.
- Tests can inject failures (`MockBusSupplier.injectFaults`): a hold outage, a pending, refused or timed-out
  confirmation, a refused cancellation.

## Adding a bus supplier

1. Implement `IBusSupplier` in `integrations/buses/<supplier>/`, including `mode()` and `healthCheck()`. Route
   HTTP calls through the shared client to get the per-supplier rate limit and circuit breaker.
2. Map the supplier's data carefully. Drop items that can't be mapped safely and count them in
   `droppedItems`; never guess. Report `CONFIRMED` only when the supplier explicitly confirms.
3. Add a `SUPPLIER_DEFINITIONS` entry with `productType: 'BUS'` and its credential fields. Operations can then
   switch it on and off, store credentials and watch its health.
4. Switch `mock-bus` off in Operations, or with `BUS_MOCK_ENABLED=false`, once real inventory is live.
