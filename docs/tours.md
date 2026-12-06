# Tours and activities (6.5)

Customers and agencies book tours, treks, adventure trips and local experiences. Packages are YatraHyve's own
inventory: run either by YatraHyve itself or by a partner operator whose name is on the voucher. Operations
manages them. A package has an itinerary, inclusions, an optional private guide, cancellation terms and dated
departures. Each departure has a capacity and its own prices. Places are held while the customer pays and are
confirmed straight after payment while the departure has room.

**Supplier status:** this is real inventory, not a test integration. The own-inventory supplier
`yatrahyve-tours` runs in production mode and is on when `TOURS_ENABLED=true` (the default). It can also be
switched off in Operations → Suppliers and Products. Outside production, an empty database gets three **sample
packages** (`SAMPLE-SARANGKOT`, `SAMPLE-POONHILL`, `SAMPLE-CHITWAN`) so the flow can be tried. They are
flagged `sample` and titled "(sample)". Customers see "Sample tour · not a real trip" and the voucher carries the
test banner. They are never created in production, and you can turn them off with `TOURS_SAMPLE_DATA=false`.

## Data

| Table | What it holds |
| --- | --- |
| `tour_packages` | Code (unique, links the CMS content), slug (`/tours/:slug`), title, category (TOUR, TREK, ADVENTURE, EXPERIENCE), destination, region, country, days or hours, difficulty, summary, operator (OWN or PARTNER, name, phone, email), meeting point, start time, minimum age, travellers per booking (≤ 12), itinerary (day, title, description, overnight, meals), inclusions, exclusions, private guide (offered, price per booking, note), cancellation terms (free days, charge %), status (DRAFT, PUBLISHED, ARCHIVED), sample flag. |
| `tour_departures` | Package, date and start time (unique together), capacity (1–500), adult price, child price (empty: adults only), group size and group price per adult (both or neither; group price below the adult price), status (OPEN, CLOSED, CANCELLED), note. Prices are in rupees: what the operator charges. |
| `tour_allocations` | Places taken on a departure, keyed by our booking reference: HELD (with `held_until`), CONFIRMED (with a `TR-XXXXXX` confirmation), RELEASED or CANCELLED. |
| `booking_tours` | One per booking: a snapshot of the package and departure, the party (adults, children, guide), unit prices, group price applied, supplier total, travellers (type and age), inclusions, itinerary, terms, sample flag, allocation reference, confirmation, confirmed at, operator charge, cancelled at. |

**Places left** = capacity − CONFIRMED − HELD (whose hold hasn't lapsed). A booking locks the departure row
(`FOR UPDATE`) while it counts, so two customers can't take the last places.

## Supplier contract

`ITourSupplier` (`apps/api/src/integrations/tours/types.ts`), registered in `TourRegistry` and wired through
`SupplierManager` (`of('TOUR')`). The own-inventory implementation is `OwnTourSupplier`
(`integrations/tours/own/yatrahyve-tours.supplier.ts`). Capabilities: instant confirmation and cancellation.

| Call | What it does |
| --- | --- |
| `placesLeft(departureIds)` | Places left per departure. |
| `hold({ departureId, reference, places, until })` | HELD, or `SOLD_OUT` (with places left) / `CLOSED`. Idempotent on the reference. |
| `confirm(reference)` | CONFIRMED with a confirmation code. If the hold has lapsed it re-checks the capacity first. |
| `release(reference)` / `cancel(reference)` | Gives the places back (an expired hold, or a cancelled booking). |
| `find(reference)` | Looks an allocation up: used by retries and reconciliation, so places are never taken twice. |

A partner operator with its own system would get its own adapter behind the same contract. Operators who must
confirm each booking themselves (on request) are not supported yet (see Outstanding).

## Flow

The lifecycle is the bus one: details → hold → pay → confirm.

1. **Browse** (`GET /api/tours?category=&destination=&q=`): published packages with open dates. Each card shows
   the lowest adult price over the open departures, the next date and the CMS photo. `GET /api/tours/featured`
   returns the packages marked *featured* in the CMS (empty while tours are switched off). It is cached for
   60 seconds.
2. **Package** (`GET /api/tours/:slug`): itinerary, inclusions and exclusions, meeting point, guide, terms in
   words, CMS content (description, highlights, body, photo, gallery, SEO), and every upcoming departure with its
   places left. Departures are sold from tomorrow (Nepal date) up to 548 days ahead.
3. **Quote** (`POST /api/tours/quote` `{ departureId, adults, children, guide }`): the price for the party. The
   group price applies to every adult once adults + children reach the group size. Children are under 12 on the
   departure date, and nobody may be under the package's minimum age.
4. **Booking** (`POST /api/tours/bookings`, idempotent): travellers (type, title, first and last name; age for
   children), guide, contact and an optional coupon. Checks run in this order: places, then a duplicate (the
   same contact with a live booking on the departure), then the hold. The booking is then **RESERVED**
   ("Places on hold — awaiting payment") for `TOUR_HOLD_MINUTES` (30). Errors: `SEAT_UNAVAILABLE` (full, or
   only N left), `OFFER_EXPIRED` (off sale or closed), `CONFLICT` (duplicate).
5. **Payment → confirmation:** the ticketing job confirms the allocation. The booking becomes **TICKETED**
   ("Tour confirmed") with the `TR-` code as its PNR. The **TOUR_CONFIRMED** email carries the voucher
   (`YatraHyve-Tour-<ref>.pdf`). If the answer is unclear, reconciliation looks the allocation up by reference.
   If the places are gone, the booking goes to `TICKETING_FAILED` and Operations handles it.
6. **Expiry:** an unpaid hold expires with the booking and releases the places (`expireHolds`).

## Pricing

Each traveller, and the private guide, is a unit priced like a bus seat through the pricing rules
(`productType: 'TOUR'`, no origin or destination). Agency markup for tours applies to the whole product, per
traveller (default limit NPR 0–3,000). Coupons apply to tours (`tour: { departureId, adults, children, guide }`
in the coupon check).

## Cancellation

- Unpaid: cancelled, places released.
- Confirmed: online until the day before departure, never on or after the departure date. The cancellation is
  free when the package has free days and the departure is at least that many days away (Nepal dates).
  Otherwise the operator keeps `chargePercent`% of the tour price (the supplier total). The refund is the total
  minus our service fee minus that charge. It is queued, and the ledger is synced.
- Operations can't cancel a departure that has live bookings: each booking must be cancelled or moved through
  support first.

## Screens

- **Consumer:**
  - `/tours` lists packages with filters (kind, destination, search).
  - `/tours/:slug` shows photos, highlights, itinerary, included and not included, meeting point, cancellation,
    the date picker and the party with a live price.
  - `/tours/checkout` takes travellers, contact, terms and a promo code.
  - The booking page shows Places / Payment / Tour confirmation, "Places held for …", the tour panel and
    "Tour confirmed" with the voucher. Cancellation shows "Operator charge".
  - My bookings shows the tour and its date.
  - The homepage section **Featured tours and activities** (section key `tours`) is hidden when nothing is
    featured.
- **Business portal:**
  - Book → Tours and activities: choose a package (with commission), the date and party (price with commission
    and markup), travellers and customer, then review and pay from the wallet.
  - Booking detail has a tour panel and the voucher.
  - Pricing has a tours markup (product-wide).
- **Operations** (`/tours`):
  - The packages list (status, open departures, CMS content).
  - The package editor: details, operator, itinerary, inclusions, guide, terms. The code is locked once a
    package has bookings.
  - Put on sale / take off sale / archive.
  - Departures: add and edit. The date is locked with bookings, and capacity can't drop below sold + held.
    Departures can be closed, reopened and cancelled.
  - The manifest per departure lists travellers and contacts.
  - The booking page has a Tour panel, and lists and the dashboard show "Title, Destination".
- **CMS** (Content → Tours and activities): the `tour` type, linked by package code. It holds the description,
  highlights, body, main photo, gallery, featured flag, popularity and SEO. The area `tours` is granted to
  Marketing, the content manager and the content editor.

## Permissions

- `tour.manage` (OPERATIONS_MANAGER, SUPPLIER_MANAGER) creates and edits packages and departures.
- Viewing needs `supplier.view` or `tour.manage`.
- The manifest needs `booking.view`.
- Every change is audited (`tour.package.*`, `tour.departure.*`).

## Config

| Variable | Default | Meaning |
| --- | --- | --- |
| `TOURS_ENABLED` | `true` | Registers the own-inventory supplier. |
| `TOUR_HOLD_MINUTES` | `30` | How long places are held while the customer pays. |
| `TOURS_SAMPLE_DATA` | `true` | Seeds the three sample packages on an empty database (never in production). |

## Outstanding

- **On-request confirmation:** partner operators who confirm each booking themselves need a request state and an
  Operations queue.
- **Operator payables:** what YatraHyve owes partner operators is not yet in the ledger as a payable per
  operator; settlement is manual.
- **Changes:** moving a booking to another departure, and changing travellers, go through support.
- **Other gaps:**
  - Travel reminders don't cover tours yet.
  - The portal's "Check a price" tool covers flights and buses only.
  - The CMS content is cached for 60 seconds on the API, so edits show within a minute.
  - The Operations price quote lists units as "adult".

## Distribution (7.4)

Approved agencies with a distribution agreement buy tours at net rates (the operator's price plus the
agreement's margin, replacing B2B rules and commission), may have places kept on departures, and can read a tours
feed. See [distribution.md](distribution.md).
