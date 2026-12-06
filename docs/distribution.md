# Supplier distribution (7.4)

YatraHyve's **own inventory**, the tours it sells (`yatrahyve-tours`) and the managed rental fleets
(`yatrahyve-rentals`), offered to outside sellers at net rates. Distributors are ordinary approved agencies with a
distribution agreement. They book through the portal or the [public API](public-api.md), with the normal booking
lifecycle, and pay from their wallet or credit like any other agency booking.

Third-party supply (flights, hotels, buses, eSIM, insurance) is not distributed. Hotels are all third-party
suppliers, so there is no contracted hotel inventory to offer.

## Agreements

Operations → **Distribution** (`distribution.manage`, given to Operations managers and Agency managers; viewing
also works with `agency.view` or `supplier.view`).

- **One open agreement per agency** (draft, active or suspended), for an **approved** agency only. An ended
  agreement can be followed by a new one.
- **Rates per product:** a margin in percent (0–100) on the operator's price, for tours, rentals or both.
- **Validity:** from a date, and optionally to a date (Nepal dates).
- **Lifecycle:** `DRAFT → ACTIVE ⇄ SUSPENDED → ENDED`.
  - **Activation needs a second person:** it must be done by someone other than the last person to change the
    agreement.
  - Suspending and ending need a reason (shown to the agency). Ending is final.
  - Rates and dates can be changed only while the agreement is not active (draft or suspended), so every rate
    change passes through a second person again. Changes carry a version check (409 if someone else changed it
    first).
- **In force** means active and today within the validity dates. Only an agreement in force gives net rates or
  protects allotments.
- Every change is audited (`distribution.agreement.*`, `distribution.allotment.*`).

## Net rates

For a distributor with an agreement in force, a tour or own-rental price is the operator's price plus the
agreement's margin. **This replaces every B2B pricing rule and the commission** for that product. The agency's own
markup for its customer still applies on top.

Technically, the pricing basis gets one rule, `dist:<agreementId>` (markup, percent, B2B), and
`basis.distribution` records the agreement on quotes and offers. The booking is stamped with
`distribution_agreement_id`. Quote lines don't keep the synthetic rule id (it isn't a stored pricing rule).

Example: a tour at NPR 10,000 for a distributor at 12% costs 11,200, commission 0, and 11,200 is taken from the
wallet.

## Allotments

Places or vehicles kept for one distributor, managed from the agreement's drawer.

- **Tours:** a number of places (1–500) on one departure.
- **Rentals:** a number of vehicles a day (1–200) on one fleet category over a date range.
- **Release:** each allotment has a release period (0–120 days). It protects places while today is before
  `service date − release days`. After that the unused places go back to general sale. For rentals the date is
  the trip's start, checked per day.
- **Effect:** places protected for a distributor are taken out of everyone else's availability (the public, other
  agencies and other distributors). The distributor itself still sees its unused allotment as available.
- **Used** counts the distributor's live bookings on that departure or fleet (`tour_allocations.agency_id`,
  `rental_allocations.agency_id`).
- An allotment can't be larger than the room left: adding or raising one beyond it is refused (409 with the room
  available). The room is the capacity less other sellers' bookings and other allotments; the distributor's own
  bookings count against its allotment, not against the room.
- **Rentals are counted conservatively:** a booking over several days uses the allotment on its busiest day, and
  the whole trip is released by its start date.

## Feeds

On the agency routes, so they are served both in the portal (`/api/b2b/…`) and in the public API
(`/api/v1/…`, scope `search`). Without an agreement in force for the product they return 403.

| Endpoint | What it returns |
|---|---|
| `GET /distribution` | The agreement (code, status, in force, rates, dates, reason) and the allotments with use and release dates. |
| `GET /distribution/tours?updatedSince=` | Every published tour with its content, itinerary, terms and upcoming departures at the distributor's net prices, the places it can book and its allotment on each departure. `updatedSince` (ISO date-time) keeps only packages whose package or departures changed since then. Each package has `updatedAt`. |
| `GET /distribution/rentals?from=&to=` | Active partners with their places, driver hours, inclusions and cancellation terms; each fleet category's net rate card; and the vehicles free for the distributor on each day. At most 62 days; tomorrow and the next 30 by default. |

The rental rate card is a guide: the search and quote give the binding price (distance, nights and minimum fares
apply). Bookings are made with the usual tour and rental calls, which price and count the same way.

The portal has a **Distribution** page, shown only to agencies with an open agreement, with the agreement, the
allotments and these endpoints.

## Settlement

Distributor bookings are agency bookings: paid from the wallet or within the credit limit, refunded to the
wallet, and invoiced as usual. Nothing new is needed in the ledger.

## Sales per distributor

Operations → Distribution → **Sales per distributor** (`agency.view`, `distribution.manage` or `report.view`),
with a CSV export (audited as `distribution.sales.export`). Per agreement and product, for bookings **made**
between two Nepal dates:

- **Bookings**: all of them; **confirmed**: those ticketed (status `TICKETED`); **cancelled**: cancellation
  requested, cancelled, refund pending or refunded.
- For confirmed bookings: **net sales** (what the distributor paid, `total_amount`), **operator cost**
  (`net_fare_total`) and **margin** (the difference), plus travellers (tours) or vehicles (rentals).

## Not built

- **Hotels:** no contracted inventory exists.
- **Operator payables** for partner operators are unchanged; distribution doesn't change what operators are owed.
- **Lowering capacity:** if Operations lowers a departure's capacity or a fleet's vehicles below what allotments
  protect, nothing warns; allotments simply protect what is left.
- **Margins per package or fleet:** one margin per product per agreement.
- **Cancellation charges kept** on cancelled distributor bookings are not in the sales report's margin.
