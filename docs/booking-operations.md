# Booking operations

Milestone 3.1 (Step 3, Operations). The code:
- API: `apps/api/src/modules/admin/booking-ops.service.ts`, `admin-queries.ts` (`bookingRows`, `travelOf`) and
  the booking routes in `apps/api/src/routes/admin.routes.ts`;
- shared types: `packages/shared/src/booking-ops.ts`;
- admin: `apps/admin/src/pages/BookingOps.tsx`, plus `Bookings.tsx`, `BookingDetail.tsx` and `Queues.tsx`.

The Step 3 acceptance criterion asks that authorised staff can monitor and manage bookings, supplier
transactions, cancellations, refunds and operational issues, and that sensitive actions are
permission-controlled and audited. This page covers the booking side.

## One list for every product

`GET /api/admin/bookings` returns flights and buses in one list. Each row has a product-neutral `travel` line,
used by every list and queue in Operations:

| Field | Flight | Bus |
|---|---|---|
| `origin` / `destination` | Airport codes of the outbound segment | Bus city codes |
| `originName` / `destinationName` | null | City names |
| `departureDate` / `departureTime` | Outbound segment | The trip |
| `carrier` | Airline | Bus operator |
| `detail` | Flight number | Bus type |
| `roundTrip` | An inbound segment exists | Always false |

`segments` and `airline` are still there for flights.

Filters:

| Filter | Meaning |
|---|---|
| `product` | `FLIGHT`, `BUS` (or `ESIM`) |
| `travelDate` | Any flight segment, or the bus trip, departs that day |
| `departFrom` | The outbound flight, or the bus trip, departs on or after that day |
| `sort=departure` | By the outbound flight's or the bus trip's departure |
| `status`, `channel`, `paymentStatus`, `ticketStatus`, `agencyId`, `q` | As before |

The Bookings page has a Product filter. Its columns are **Airline / operator**, **Route** and **Departure**,
and the CSV export adds product and carrier. The Reservations and Tickets queues show a **Trip** column, so a
bus shows as "Bus KTM→PKR · operator".

## Booking detail

`GET /api/admin/bookings/:ref` (audited as `admin.booking.view`) adds two fields: `notes` and `timeline`.

For a bus booking, the page shows:
- a **Bus trip** panel:
  - operator and bus type ("test inventory" for the mock operator);
  - cities and times;
  - **operator PNR**;
  - boarding and dropping points;
  - the cancellation rules;
  - a seat table: seat, deck, passenger, age, seat status and ticket number;
- **Operator** wording everywhere the page said "airline": net fare, the cancellation box, the booking id and
  the API calls panel.

**Operator calls.** A real bus operator adapter calls out over `http-client` and is logged like every
supplier. The mock operator runs in-process, so it now records its booking calls (`hold`, `confirm`, `cancel`)
in `api_transactions` with a `mock://mock-bus/<operation>` URL. Searches and seat maps aren't recorded, as for
any supplier they aren't tied to a booking. The payloads are masked like any other.

## Internal notes

`booking_notes` (migration `0014_booking_notes`): `booking_id`, `staff_id`, `body`, `created_at`.

- **Staff only.** No customer API reads them.
- **Append-only.** There is no edit or delete endpoint, so the timeline stays a true record. A correction is
  a new note.
- **`POST /api/admin/bookings/:ref/notes`** `{ body }`, 2–2,000 characters, at most 30 a minute per client.
  It needs `booking.note.add` and is audited as `admin.booking.note`, with the note id and length (not the
  text).

`booking.note.add` is held by Operations Manager, Booking Executive, Customer Support, Finance Manager and
Finance Executive. Agency Manager, Supplier Manager and Reporting Analyst can't add notes. Existing installs get
the grant automatically on upgrade ([identity-rbac.md](identity-rbac.md)).

## Timeline

The server builds the timeline from the records themselves, so it can't drift from the booking. It runs
oldest first. Kinds:

| Kind | Lines |
|---|---|
| `status` | Each status change, with its product-specific label, the reason and who made it (staff name, Customer or System) |
| `payment` | Each payment started (amount, method, merchant reference, current status). Then callback, verified, verification failed and reconciled events, and a manual payment confirmed or rejected with who decided |
| `message` | Each email/SMS from the outbox, with its delivery status and any error |
| `note` | Internal notes |
| `cancellation` | Requested (with the customer's reason), then approved or rejected (with the note and who resolved it) |
| `refund` | Queued, then paid (with the gateway reference and who processed it) |
| `support` | Each support request on the booking (linked to the ticket), plus staff replies, customer messages and internal notes on it |

Two kinds of line are folded so nothing appears twice (`dedupeTimeline`, shared with the demo):
- the status changes a cancellation causes, because its own line already says it;
- a support request's opening message, because it is the request itself.

Gateway payloads are not shown in the timeline. They stay in the Payments panel. In Operations, chips filter
the timeline by kind, and the notes composer sits beside it.

## Cancellation queue

`GET /api/admin/cancellations?status=REQUESTED|APPROVED|REJECTED&product=&page=&pageSize=` (needs
`booking.view`) returns:
- every product's cancellation requests, with the booking, the travel line and the hours to departure;
- `counts` by status;
- for resolved requests, who resolved them.

Ordering:
- **Open:** upcoming departures first, soonest at the top; trips that have already left come last.
- **Resolved:** most recently resolved first.

Operations has **Bookings → Cancellations**, with tabs Open, Approved and Rejected, a product filter and a badge
counting open requests. The dashboard alert bar has a matching line. A row opens the booking, where the request
is approved or rejected.

### Resolving

`POST /api/admin/bookings/:ref/cancellation` `{ approve, note, refundAmount? }` needs
`booking.cancellation.resolve` and is audited as `admin.cancellation.resolve`, with `approve`, `product` and
`refundAmount`. It now knows the product:
- the status reason says "Cancelled with the airline" or "Cancelled with the operator";
- approving a bus booking marks its seats `CANCELLED` as well as voiding the tickets;
- a refund amount queues a refund for Finance, as before. Paying it out is `refund.process`, maker-checker
  where that policy is on.

Bus requests reach this queue only when the operator can't cancel online (`capabilities.cancellation` false).
Operators that can cancel online do it instantly from the customer's booking page (2.3), and that shows in
the Approved tab as resolved by System.

## Not built yet

- **Approving from the queue.** Resolving still happens on the booking page, so the note and refund amount are
  entered with the booking's details in view.
- **Cancelling with the operator from Operations.** For an operator with an online cancel API, staff can't yet
  trigger it from the booking page. Today they cancel it in the operator's own system and record the outcome.
- **Assigning cancellation requests** to a person, and SLA timers on them: Step 3.6.
- **The audit log as a timeline kind:** staff views and actions are audited but not listed here. The audit
  viewer is 3.7.
- **Printable e-ticket from Operations** for buses. The drawer's print view is flight-shaped. Staff can use the
  customer's e-ticket PDF.
