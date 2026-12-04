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
| `getSeatLayout(tripId, owner?)` | Decks, grid positions, seater/sleeper, availability, women-only seats, fare per seat, priced for the caller's channel and agency (5.2, [b2b-booking.md](b2b-booking.md)) |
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

Booking summaries carry a `bus` block (trip, points, seats). The seat layout also returns the `trip`, so the
seat page works from a direct link.

## API (2.3): booking, payment, ticket, cancellation

| Method & path | |
|---|---|
| `POST /api/bus/bookings` | Holds the seats and creates the booking (201 `{booking}`, status `RESERVED`). Needs an `Idempotency-Key` header. Body: `tripId`, `boardingPointId`, `droppingPointId`, `passengers[]` (`seatNumber`, `title`, `firstName`, `lastName`, `gender`, `age` 1–120, `nationality`), `contact`, `saveTravellers`. 409 `SEAT_UNAVAILABLE` (with `details.seat`) when a seat was just taken; 409 `OFFER_EXPIRED` when the trip is gone. Grants this browser access to the booking, like the flight booking does |
| `GET /api/bookings/:ref/cancellation` | What cancelling now would do, any product: `{quote: {mode, reason, chargePercent, operatorCharge, serviceFee, refundAmount}}`. `FREE` before payment; `INSTANT` when the operator cancels online (the refund is shown); `REQUEST` when our team cancels (flights); `NONE` when it's too late or the status doesn't allow it |
| `POST /api/bookings/:ref/cancel` | Now product-aware. A confirmed bus ticket is cancelled with the operator at once; the booking goes to `REFUND_PENDING` with the refund queued for Finance |
| `GET /api/bookings/:ref/eticket.pdf` | Bus bookings get the bus e-ticket: trip, boarding and dropping points, seat per passenger, fare, cancellation bands. Test inventory prints **TEST TICKET — NOT VALID FOR TRAVEL** in the header and as a watermark |
| `GET /api/bookings/:ref/invoice` | 422 `CAPABILITY_NOT_SUPPORTED` for buses (operators send no invoice) |

Payment uses the same endpoints as flights (`payment-methods`, `payments`, `payments/verify`): after a verified
payment the shared issuance confirms the seats with the operator. The ticket email attaches the bus e-ticket.
A booking that failed its hold stays under its idempotency key, so the web app sends a new key after any error.

## Web (2.3)

- **Home:** a Flights / Buses switch above the search, shown only while a bus supplier is open (`meta.buses`).
  From 2.5 the CMS controls it (see [Homepage (2.5)](#homepage-25)).
- **`/bus?from&to&date`:** results with the test inventory note, date steps, sort (departure, price, duration)
  and filters (time of day, AC, sleeper/seater, operator). With no query it shows the bus search form.
- **`/bus/trip/:tripId`:** the seat map per deck (sleepers are two rows tall), with available, taken, selected
  and women-only states. Seats are buttons with `aria-pressed` and a full label (number, deck, kind, price,
  women only, availability). It also has the boarding and dropping point lists and a running total. At most 6
  seats per booking. The choice is kept in session storage, and seats taken since are dropped.
- **`/bus/checkout`:** one passenger per seat (title, names, gender, age). Women-only seats are fixed to
  Female. Saved-traveller chips and save-for-next-time when signed in. Contact, the cancellation policy and the
  confirmation box. On `SEAT_UNAVAILABLE` it goes back to the seat map and names the seat.
- **Booking page:** the shared page, with bus wording:
  - steps Bus · Seats · Passengers · Payment · Ticket;
  - "Seats held" before any PNR;
  - an itinerary card with points and seats;
  - Operator PNR;
  - the fare table per seat;
  - cancel shows the refund from the quote before you confirm.
- **History:** bus bookings appear on Manage booking and in the account (upcoming uses the bus departure date).
- **Design preview:** `/preview/customer` has an invented bus timetable (`demo/bus-mock.ts`) and a seeded bus
  ticket, `YHDEMO03`.

## Homepage (2.5)

The bus widget is part of the CMS homepage. Marketing controls it without a release:

- **Hero → Search:**
  - **Offer bus search** (`busSearch`, default on) shows the Flights / Buses tabs.
  - **Tab open first** (`defaultProduct`: `flight` or `bus`, default flight) picks which tab is open first. A
    visitor's own choice is remembered for the rest of their visit and wins.
  - Whatever is set, the Buses tab only appears while a bus supplier is open.
- **Bus routes:**
  - A CMS route has **Travel by: Flight | Bus** (`product`, default `FLIGHT`). A bus route uses bus city codes,
    which the editor offers from `GET /api/cms/admin/bus-cities` (the cities the open suppliers serve).
  - On save and publish, its codes are checked against those cities. With no bus supplier open there is nothing
    to check against, so it can be saved, but it stays hidden.
  - A bus journey time can run to 1,440 minutes; a flight time is capped at 600.
- **Popular bus routes** (`busRoutes`) is a homepage section, placed and titled like the others. It lists the bus
  routes whose cities an open supplier serves, and each card opens tomorrow's bus search. While the Buses tab is
  selected, the hero's "Popular" shortcuts show bus routes too.
- **Launch content** adds the section and four bus routes (Kathmandu–Pokhara, Kathmandu–Chitwan,
  Pokhara–Chitwan, Kathmandu–Lumbini). Launch content is seeded only into an empty CMS. On an existing
  install, add the section from Homepage → Sections (**+ Popular bus routes**) and create the routes under
  Routes.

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
