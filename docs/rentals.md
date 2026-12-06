# Vehicle rentals with a driver (6.7)

Customers and agencies book a car, SUV, van or minibus **with its driver** from a partner rental company:

- a **one-way transfer** (an airport pickup, or a trip between cities); or
- a **hire by the day** (the vehicle and driver for one or more days, ending where the hire started or in another
  city).

Self-drive is not offered (see Decisions in PROGRESS: rentals always come with a driver; self-drive can be added
later). The booking is paid first and then confirmed with the rental company. The partner names the driver and
vehicle before pickup, and the customer is told.

**Supplier status:**
- **Own fleet (`yatrahyve-rentals`).** Partners without an API are managed in Operations → Vehicle rentals. This
  is real inventory, running in production mode, on while `RENTALS_ENABLED=true` (the default).
- **Sample partners.** Outside production, an empty database gets two: "Sample Valley Cabs" (Kathmandu, the
  airport, Bhaktapur) and "Sample Lakeside Rides" (Pokhara and its airport). They are flagged `sample`, shown as
  "Sample partner · no real vehicle", and never created in production. Turn them off with
  `RENTALS_SAMPLE_DATA=false`.
- **Test supplier (`mock-rental`).** "Test Rentals (not a real company)", made-up rates, never in production
  (`RENTAL_MOCK_ENABLED`). Its offers are marked **Test** everywhere.
- **No live rental company API yet.** A partner with its own system gets its own adapter behind the contract below.

## Places and distances

Rentals pick up and drop off at fixed places (`RENTAL_PLACES` in `packages/shared/src/rentals.ts`): Kathmandu,
Tribhuvan International Airport (KTM), Bhaktapur, Nagarkot, Dhulikhel, Bandipur, Pokhara, Pokhara International
Airport (PKR), Chitwan (Sauraha), Lumbini and Gautam Buddha International Airport (BWA). An airport is grouped
with its city.

`rentalDistanceKm` estimates the road distance:
- a ride within a city (including its airport) counts as 10 km;
- known roads use a fixed distance where the straight line misleads (Kathmandu–Chitwan goes round by Mugling);
- otherwise it is the straight line × 1.45 for hill roads, rounded to 5 km.

The distance is shown as "about N km" and prices transfers and the empty return of a one-way hire.

## Data

| Table | What it holds |
| --- | --- |
| `rental_partners` | Code (unique), name, phone (on the voucher), email (Operations only), places it picks up from, driving hours a day, a note about the driver, inclusions, exclusions, cancellation terms (free hours before pickup, charge %), status (ACTIVE, INACTIVE), sample flag. |
| `rental_fleet` | One row per partner and category (SEDAN, SUV, VAN, MINIBUS): vehicle ("Toyota Corolla or similar"), seats, bags, air conditioning, vehicles a day, day rate with km included and the extra-km rate, per-km rate and minimum transfer fare, the driver's night allowance, active. |
| `rental_allocations` | Vehicles taken, keyed by our booking reference: fleet row, first and last day, pickup time, total, the terms at booking, CONFIRMED or CANCELLED, an `RN-XXXXXX` confirmation, and the driver once named. |
| `rental_offers` | Offers shown to a customer or agency (supplier, offer key, trip, view, basis), so checkout and booking charge exactly what was shown. They expire. |
| `booking_rentals` | One per booking: a snapshot of the trip, partner, vehicle, inclusions, driver terms, km terms, pickup and drop-off addresses, flight number, notes, supplier total, cancellation policy, test and sample flags, supplier reference, confirmation, driver (name, phone, plate, when assigned), confirmed and cancelled times, supplier refund. |

**Availability (own fleet):** vehicles of a category free on every day of the trip = vehicles a day − confirmed
allocations overlapping those days. Booking locks the fleet row (`FOR UPDATE`) while it counts and re-prices, so
two customers can't take the last vehicle. A vehicle must also have enough seats for the passengers and room for
the bags.

## Supplier contract

`IRentalSupplier` (`apps/api/src/integrations/rentals/types.ts`), registered in `RentalRegistry` and wired through
`SupplierManager` (`of('RENTAL')`).

| Call | What it does |
| --- | --- |
| `search(query)` | Offers for the trip: one per partner and vehicle category that fits. |
| `checkOffer(offerKey)` | The offer again at today's price, or null if the vehicle is gone. |
| `book({ bookingId, offerKey, reference, lead, pickup details, expectedTotal })` | CONFIRMED (confirmation, maybe a driver), PENDING (on request), PRICE_CHANGED, UNAVAILABLE or FAILED. |
| `getBooking(id)` / `findBooking(reference)` | Look a rental up: used after a timeout and by reconciliation, so a vehicle is never booked twice. |
| `quoteCancellation(id)` / `cancel(id)` | The partner's charge now, and the cancellation. |

Implementations:
- `OwnRentalSupplier` (`integrations/rentals/own/yatrahyve-rentals.supplier.ts`): offer keys `OF1.…`, the
  confirmation is the booking id.
- `MockRentalSupplier` (`integrations/rentals/mock/mock-rental.supplier.ts`): offer keys `MR1.…`, booking ids
  `MR-#######`. It names a test driver at confirmation. Its terms are free until 24 hours before pickup, then 50%.
  Tests can inject faults: search errors, a price increase, and booking timeouts, failures and on-request
  answers.

## Pricing

The partner's price for one vehicle (`rentalTripPrice` in `integrations/rentals/pricing.ts`):

- **Transfer:** the larger of the minimum transfer fare and the per-km rate × the distance, rounded to NPR 10.
- **Hire:** day rate × days + the driver's night allowance × (days − 1). When it ends in another city, add the
  per-km rate × the distance for the vehicle's return. Kilometres beyond `kmPerDay` a day are paid to the driver at
  the extra-km rate; this is shown, not charged by us.

That price then goes through the pricing rules like a bus seat: product RENTAL, one unit per vehicle, origin = the
pickup place code, destination = the drop-off place code. Coupons apply (`rental: { offerId }`). On the portal
the agency's commission and its own markup (product-wide for RENTAL; built-in limit NPR 0–3,000) are added. The
fare table calls the unit "vehicle".

## Flow

The lifecycle is "confirm on payment", like hotels:

1. **Search** (`POST /api/rentals/search`): kind, pickup, drop-off, pickup date and time (Nepal time), last day
   (hire only), passengers, bags.
   - Pickup must be at least `RENTAL_MIN_LEAD_HOURS` ahead (6) and at most 365 days.
   - A hire is at most 30 days; a transfer needs different places.
   - Offers come back cheapest first, with inclusions, exclusions, the driver's terms and the cancellation
     policy in rupees and in words. A supplier that fails is listed in `providerErrors`; the others still answer.
2. **Offer and check:**
   - `GET /api/rentals/offers/:id` reloads it for checkout. An expired offer gives 410 `OFFER_EXPIRED`.
   - `POST /api/rentals/offers/:id/check` re-prices it with the supplier. The portal uses this before its review
     step.
3. **Booking** (`POST /api/rentals/bookings`, idempotent), with:
   - the lead passenger (title, first and last name);
   - the pickup address (or the meeting point at an airport), an optional arriving flight number (normalised,
     e.g. `U4601`), drop-off address and notes for the driver;
   - contact details and an optional coupon.

   A second unpaid booking for the same contact, pickup place, date, time and category is refused. The price is
   checked again under the lock. A changed price is `FARE_CHANGED` (the stored offer is updated, so
   pressing again books the new price), and a vehicle that has gone is `ROOM_UNAVAILABLE` (409). The booking is
   **Awaiting payment** (PASSENGER_DETAILS_SUBMITTED) for `RENTAL_PAYMENT_MINUTES` (30); unpaid, it expires.
4. **Pay**, then **confirm** (ticketing claims the booking first, so it runs once):
   - **Confirmed:** TICKETED ("Rental confirmed") with the confirmation as PNR, and the RENTAL_CONFIRMED email
     with the voucher attached.
   - **A timeout** is followed by a lookup by our reference.
   - **On request** (PENDING) waits for reconciliation, which looks it up again.
   - **A refusal or an unavailable vehicle** goes to TICKETING_FAILED for Operations (the payment is safe).
5. **Driver.** When the partner names the driver, Operations records the name, phone and number plate in
   Operations → Vehicle rentals (`PUT /api/admin/rentals/bookings/:ref/driver`). This is allowed while the
   rental is confirmed and hasn't ended.
   - The booking gets a note, the booking page and voucher show the driver, and the customer gets
     RENTAL_DRIVER_ASSIGNED (email with the voucher; SMS when connected), unless "Tell the customer now" is
     cleared.
   - The test supplier names a test driver itself at confirmation.

## Cancellation

The partner's terms are fixed at booking (`rentalCancellationSchedule`):
- **Before the free period ends** (pickup − free hours): everything is refunded except our service fee.
- **After that,** until pickup: the partner keeps `round(total × charge % / 100)`; the rest is refunded, less our
  service fee.
- **When free hours is 0,** the charge applies from booking.
- **From the pickup time:** it can't be cancelled; a no-show is charged in full.

An unpaid booking can be cancelled with nothing charged. If the supplier refuses to cancel, the rental stays
confirmed (422). Refunds go through the usual refund queue, and the refund tracker names "the rental company".

## Screens

**Consumer site:**
- the **Car with driver** tab on the homepage;
- `/rentals`: the trip form, vehicle cards, and a test/sample note;
- `/rentals/checkout?offer=`: lead passenger, where to meet, contact, promo code, what's included and not, and
  cancellation terms;
- the booking page: Vehicle / Payment / Rental confirmation, "Rental confirmed" with the voucher, the rental panel
  with the driver, and "Cancel this rental" with "Rental company charge";
- My bookings.

**Business portal:**
- Book → Vehicle rentals: trip, vehicle with commission and markup, pickup details and customer, review, wallet
  payment;
- the booking detail's "Car with driver" panel and the "Rental voucher (PDF)".

**Operations:**
- **Vehicle rentals** (nav, for `supplier.view` or `rental.manage`):
  - *Upcoming rentals*: the manifest by pickup day, with passenger, address, flight, partner, vehicle and driver,
    and **Assign driver**;
  - *Partners and fleets*: list, editor (places, driver terms, inclusions, cancellation terms, a fleet row per
    category), and **Stop sales / Start sales**.
- **Fleet safety rules:** a category with upcoming bookings can't be removed (set it off sale instead), and the
  vehicles a day can't go below the busiest upcoming day. A category with past bookings is taken off sale rather
  than deleted.
- **The booking page:** the "Car with driver" panel and "Retry rental confirmation (lookup first)".
- **Lists, dashboard and support:** show the route, the pickup date and the partner.

**Permissions:** `rental.manage` (group Suppliers) lets staff change partners and fleets and assign drivers. It is
granted to OPERATIONS_MANAGER and SUPPLIER_MANAGER. Viewing needs `supplier.view` or `rental.manage`. Every
change is audited: `rental.partner.create`, `rental.partner.update`, `rental.partner.status`,
`rental.driver.assign`.

## Documents and notifications

- **Voucher** `YatraHyve-Rental-<ref>.pdf` (shared voucher layout, with the test banner for test or sample
  rentals). It shows the trip, vehicle, partner and phone, lead passenger, pickup details, driver, inclusions and
  terms.
- **RENTAL_CONFIRMED:** email with the voucher; the SMS template exists but is off.
- **RENTAL_DRIVER_ASSIGNED:** email "Your driver for {{reference}}" with the voucher, and SMS (on). It has a
  `driver` variable.
- **Supplier logs** mask names, contact details, pickup and drop-off addresses and notes.

## API

| Channel | Endpoints |
| --- | --- |
| Consumer | `GET /api/rentals/places`, `POST /api/rentals/search`, `GET /api/rentals/offers/:id`, `POST /api/rentals/offers/:id/check`, `POST /api/rentals/bookings` |
| Portal | The same under `/api/b2b/rentals/…`; bookings take `customerId` / `saveCustomer` and no coupon |
| Operations | `GET/POST /api/admin/rentals/partners`, `GET/PUT /api/admin/rentals/partners/:id`, `PUT /api/admin/rentals/partners/:id/status`, `GET /api/admin/rentals/manifest?from=&to=&partner=`, `PUT /api/admin/rentals/bookings/:ref/driver` |

Booking views carry `rental` (`RentalBookingDetails`); Operations lists carry `TravelLine.rental`.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `RENTALS_ENABLED` | true | The own-fleet supplier (partners managed in Operations). |
| `RENTAL_MOCK_ENABLED` | true | The test supplier (never in production). |
| `RENTAL_PAYMENT_MINUTES` | 30 | How long a booking waits for payment. |
| `RENTAL_MIN_LEAD_HOURS` | 6 | The earliest pickup from now. |
| `RENTALS_SAMPLE_DATA` | true | Sample partners on an empty database outside production. |

The product can also be switched off in Operations → Products, like the others.

## Distribution (7.4)

The managed fleets can be sold by distributors at net rates, with vehicles a day kept for them over date ranges
and a daily availability feed. See [distribution.md](distribution.md).
