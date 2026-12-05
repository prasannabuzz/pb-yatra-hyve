# Hotels (6.4)

Customers and agencies book hotel rooms: a destination, check-in and check-out dates, up to four rooms with
adults and children's ages. Rooms come from a hotel supplier (a bedbank or a channel manager) through a
supplier-neutral contract. Nothing is held before payment: the rate is checked, the customer pays, and the room
is booked with the supplier straight after.

**Supplier status:** no live hotel supplier is connected. Bookings use the **test supplier** (`mock-hotels`):
made-up hotels in real cities, made-up photos, and bookings that reserve nothing. Everything it produces is
marked as a test (badges, notes, `testInventory` in the API, voucher banner and watermark). It is on when
`HOTELS_MOCK_ENABLED=true` and never in production.

## Contract

`IHotelSupplier` (`apps/api/src/integrations/hotels/types.ts`), registered in `HotelRegistry` and wired
through `SupplierManager` (`of('HOTEL')`):

| Call | What it does |
| --- | --- |
| `destinations()` | Cities the supplier sells (code, name, country). Cached for an hour. |
| `search({ destination, checkIn, checkOut, rooms, nationality })` | Hotels with content and their rates for the whole stay: room name and beds, board, refundable or not, cancellation charges (from when, how much, in the supplier's currency), total and per-room totals, rooms left, pay-at-hotel taxes, a rate key, expiry. |
| `hotel(hotelId)` | Content: description, address, phone, location, photos, amenities, guest rating, check-in/out times, house rules. |
| `checkRate(rateKey)` | The rate as it stands now: `AVAILABLE` (with the rate) or `GONE`. |
| `book({ rateKey, reference, rooms[leadGuest], contact, nationality, specialRequests, expectedTotal })` | `CONFIRMED` (supplier booking id, hotel confirmation number), `PRICE_CHANGED`, `PENDING`, `FAILED`. Must be idempotent on our `reference`. |
| `getBooking(id)` / `findBooking(reference)` | Looks a booking up: used whenever an answer was unclear, so nothing is booked twice. |
| `quoteCancellation(id)` → `cancel(id)` | The charge if cancelled now (in the supplier's currency), then the cancellation: `CANCELLED` (charge and refund), `PENDING` or `FAILED`. |

Capabilities: `bookingLookup`, `cancellation`.

## Flow

1. **Destinations and search** (`GET /api/hotels/destinations`, `POST /api/hotels/search`): 1–4 rooms, 1–4
   adults and up to 3 children (0–17) per room; 1–30 nights; up to 365 days ahead. Every rate is stored in
   `hotel_offers` (our offer id is the row id) with the pricing rules and the **exchange-rate snapshot**; the
   results show each hotel's cheapest rate for the whole stay, every room.
2. **Hotel page** (`POST /api/hotels/:hotelId/rates`, the stay in the body): content and every rate.
3. **Rate check** (`POST /api/hotels/rates/:id/check`): asks the supplier again; a higher price updates the
   stored rate (so booking charges what the check showed) and says so (`priceChanged`, `previousPrice`).
4. **Booking** (`POST /api/hotels/bookings`, idempotent): one lead guest per room (English letters; title,
   first and last name), the lead guest's nationality, optional special requests, contact, optional coupon. The
   rate is checked once more; a change gives `FARE_CHANGED` (`previousTotal`, `newTotal`, `offerId`) at the new
   price, and booking again takes it. A duplicate (same email, hotel and check-in, unpaid or in progress) is
   refused. The booking starts **Awaiting payment** (`PASSENGER_DETAILS_SUBMITTED`) with a payment window of
   `HOTEL_PAYMENT_MINUTES` (30); when it ends the booking expires ("Payment window expired").
5. **Payment** → `confirmHotelBooking`: `book` with the supplier. `CONFIRMED` records the supplier booking id
   and the hotel's confirmation number (shown as the booking's PNR), sends the **HOTEL_CONFIRMED** email with the
   voucher, and syncs the ledger. No answer or `PENDING` → `findBooking(reference)`, else `lastError` and the
   reconciliation job looks it up later. `FAILED` or `PRICE_CHANGED` after payment → `TICKETING_FAILED` for
   Operations (refund in full or rebook).
6. **Voucher** (`eticket.pdf`, `YatraHyve-Hotel-<ref>.pdf`): hotel, address and phone, check-in/out with times,
   nights, room, meals, guests per room with each lead guest, both references, pay-at-hotel taxes, requests and
   the cancellation terms. Agency bookings show the agency's customer price.

## Cancellation

- **Before payment:** cancelled at once; nothing was booked.
- **Confirmed:** the supplier quotes the charge now, we show it, the customer confirms. Free until the deadline;
  after it, the supplier's charge (e.g. the first night, then the whole stay). Refund =
  total − our retained service fee − (supplier total − supplier refund) × the booking's rate. A non-refundable
  rate refunds nothing but is still cancelled with the hotel. If the supplier refuses, the booking stays
  confirmed and the customer is told.
- The policy is shown in rupees at the booking's rate as an estimate; the supplier's own figure in its currency
  decides at the time. Deadlines are shown in Nepal time.

## Pricing

Each room is priced like a seat (`priceBusSeats` per room total × the exchange rate), so the pricing rules
(markup, service fee, discount, commission) apply per room. Agency markup (5.4) for hotels is per room, set by
destination only; Operations' default limit is NPR 0–3,000 per room. Coupons accept `hotel: { offerId }`.

## Test supplier (`mock-hotels`)

- Prices in **USD** (needs a USD rate in Finance); 9 destinations (Kathmandu, Pokhara, Chitwan, New Delhi,
  Dubai, Bangkok, Singapore, Kuala Lumpur, London), 4–5 made-up hotels each, 2–5 stars.
- Rooms: Standard (2 adults + 1 child), Deluxe (3 adults, 4 guests; 3 stars and up), Family Suite (4 adults +
  up to 3 children, 6 guests; 3 stars and up); only rooms that fit the guests are offered. Boards by star rating (room only, breakfast, half board…).
- Flexible rate: free cancellation until 3 days before check-in (noon local time), then the first night, then
  the whole stay from 1 day before. Non-refundable rate: 12% cheaper.
- Dubai adds AED 15 per room per night city tax, paid at the hotel.
- Photos are generated SVG data URIs (no external images).
- Faults for tests: `search` outage, sticky `priceIncrease`, `gone`, `book` (TIMEOUT, FAILED, PENDING),
  `cancel`; `MockHotelSupplier.reset()`.
- Deterministic: the same search gives the same hotels and prices.

## Screens

- **Consumer:** a "Hotels" tab on the home page; `/hotels` (filters: free cancellation, meals, stars; sort by
  price, stars, guest rating); `/hotels/:hotelId` (photos, amenities, rooms grouped with their rates and terms,
  house rules); `/hotels/checkout` (rate check, lead guest per room, nationality, requests, contact, promo code);
  the booking page (stay panel, payment, "Room confirmed" with the hotel's number and voucher, cancellation
  quote). My bookings show the hotel and dates.
- **Business portal:** Book → Hotels (search, hotels with commission, rooms, lead guests and customer, review,
  wallet payment); booking detail with the stay and voucher; hotel markups by destination.
- **Operations:** a "Hotel" panel on the booking page (supplier booking, hotel confirmation, stay, rooms,
  policy); bookings lists, the dashboard and the cancellation queue show "Hotel, City" and the check-in date.

## Data

- `hotel_offers`: one row per searched rate (supplier, hotel, rate key, room, board, refundable, cancellation
  charges, totals, currency, pricing and exchange-rate snapshot, query, expiry).
- `booking_hotels`: one per booking: the hotel snapshot, stay, rate key, room and board, rooms with lead guests,
  cancellation policy, pay-at-hotel taxes, requests, nationality, supplier currency and total, test flag,
  supplier booking id (unique per supplier), hotel confirmation, confirmed at, cancellation reference, supplier
  charge and refund, cancelled at.
- Lead guests are also stored as booking passengers (for search, support and the timeline).
- Supplier logs mask names, contact details and special requests.

## Live adapter checklist

When a supplier is chosen (bedbank such as Hotelbeds, WebBeds, RateHawk, or a channel manager for Nepali
hotels):

1. Sandbox credentials; an adapter implementing `IHotelSupplier` with its own definition in
   `integrations/suppliers/definitions.ts` (`productType: 'HOTEL'`), off by default.
2. Map destinations (their codes ↔ ours), boards, room names, and cancellation policies to charges with
   timestamps; keep the supplier's currency.
3. Rate keys: respect expiry; `checkRate` before booking; send our reference so `findBooking` works.
4. Content: photos are remote URLs, so add the supplier's image host to the consumer and portal CSP `img-src`
   (Operations shows no photos; its CSP allows `data:` only).
5. Confirm-on-payment: make sure the supplier accepts booking after our payment (no hold), or add a hold step.
6. Credit: decide prepaid deposit vs credit line with the supplier; reconcile its invoices in Finance.
7. Run the integration tests against the sandbox, then switch the test supplier off.

## Not yet

- No live supplier. No map, reviews text, or room photos per room type.
- Changes after booking (dates, names, rooms) go through support.
- Travel reminders (5.x) don't cover hotel stays yet.
- The portal's "Check a price" tool covers flights and buses only.
