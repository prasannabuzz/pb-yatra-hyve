# B2B booking engine: flights and buses (5.2)

Approved agencies book domestic flights and buses for their customers on **YatraHyve Business**. Nothing here
is a second booking system: search, booking, holds, payment, ticketing, cancellation and refunds are the same
services the consumer site uses. The booking simply has an agency owner, `{ channel: 'B2B', agencyId,
agencyUserId }`. Code: `apps/api/src/routes/b2b-bookings.routes.ts`, `modules/b2b/b2b-bookings.service.ts`;
portal screens in `apps/business/src/pages/book/`, `Bookings.tsx`, `BookingDetail.tsx`; shared types in
`packages/shared/src/b2b.ts`.

## What an agency can sell

`GET /api/b2b/catalog` lists the eight offerings (6.1). An offering is available when it is built, switched on
for the Business portal in Operations, and a supplier is open for it; otherwise it carries a reason code
(`NOT_BUILT`, `SWITCHED_OFF`, `NO_SUPPLIER`). See [products-and-fx.md](products-and-fx.md).

| Product | Status |
|---|---|
| Domestic flights | Live (Buddha Air) |
| Buses | Live (connected bus operators) |
| Travel eSIM | Test supplier until Airalo is checked in its sandbox (6.2). See [esim.md](esim.md) |
| International flights, hotels, tours, insurance, rentals | Shown as *Soon*; Step 6 |

## Prices, commission and net

- **Search is priced for the agency.** `searchFlights` and `searchBuses` take the sale channel, which here is
  `B2B` plus the agency. The pricing engine applies B2B rules and the rules for that agency only. The consumer
  price is never shown in the portal, and the B2B price never reaches the consumer site.
- **Commission** (`AGENCY_COMMISSION` rules, B2B only) is returned with every offer: `agencyCommission` on a
  flight offer (all passengers) and `agencyCommissionFrom` on a bus trip (the cheapest seat). The portal shows
  three figures (since 5.4, also the agency's markup and what its customer pays):
  - **Your price:** what the agency pays;
  - **Your commission;**
  - **Your net cost:** fare minus commission.
- **When the commission is paid:** it is credited to the agency's wallet when the ticket is issued (ledger,
  1.5), not taken off the payment.
- **When it is taken back:** if the issued ticket is refunded, the whole commission is debited from the wallet
  (journal `COMMISSION_REVERSED`) when Finance approves the first refund of the ticket's payment. It is taken
  once, whatever the refund amount: a cancellation with the airline's or operator's charge kept still undoes the
  sale. A cancellation with no refund leaves the commission with the agency. The debit can take the wallet below
  zero, as any amount the agency owes; the next booking then needs credit or a top-up. The booking page says
  when the commission was taken back.
- **The exact quote** before booking: `POST /flights/quote` `{outboundOfferId, inboundOfferId?}` and
  `POST /bus/quote` `{tripId, seatNumbers}`. Both use the same rules booking will use, and return
  `{total, commission, net, currency}`.
- **Bus seat maps are priced for whoever asks.** One cached bus trip row serves every channel. Its stored
  pricing basis is reused only when it matches the caller's channel and agency; otherwise the current rules for
  that caller are loaded. Before 5.2 the seat map used the basis of the trip's latest search, whatever channel
  it came from.
- **Agencies don't use consumer coupons.**
- **The agency's own markup (5.4)** is added on top of its price, within limits Operations sets, and every
  offer, seat and quote also carries `agencyMarkup` and `customerPrice` (what the agency's customer pays). The
  markup is collected by the agency, never through YatraHyve. The traveller's e-ticket, emails and public booking
  page show the customer price and *Booked through* the agency, and the public page refuses payments and
  cancellations for agency bookings. See [agency-pricing.md](agency-pricing.md).

## Booking

1. **Search:**
   - **flights:** domestic, one way or return, adults and children, and the passengers' nationality (Buddha Air
     prices Nepali, Indian and foreign passengers differently);
   - **buses:** from, to, date.
2. **Choose:**
   - **flights:** a flight (and a return with the same airline);
   - **buses:** a bus, seats on the seat map (women-only seats marked), boarding and dropping points.
3. **Passengers and customer:** the passengers' names as on their ID, and the **agency's customer** as the
   contact. Tickets and booking emails go to the customer's email. A saved customer and their travellers can
   fill these in, and new ones can be saved (`customerId`, `saveCustomer`, `saveTravellers`; 5.3,
   [agency-customers.md](agency-customers.md)).
4. **Review:** itinerary, passengers, fare rules or the operator's cancellation bands, and the quote.
5. **Hold:**
   - `POST /flights/bookings` holds the seats with the airline straight away. If the hold fails, the response
     carries `reservationError` and `POST /bookings/:ref/reserve` tries again (accepting a changed fare).
   - `POST /bus/bookings` creates the booking and holds the seats in one step. A seat taken meanwhile answers
     409, and the portal sends the user back to the seat map.
   - **Both need an `Idempotency-Key`,** so a retry never books twice.

The booking records the agency **and the user who made it** (`agency_user_id`).

## Paying

`GET /bookings/:ref/payment-methods` lists what Finance enabled for the **B2B** channel (Operations → Payment
methods), each with whether it can be used now and why not.

- **Agency wallet:** `POST /bookings/:ref/pay {method:"wallet"}`.
  - **What it can spend:** the balance plus the credit limit.
  - **How it settles:** at once, in one transaction, with a ledger debit.
  - **After payment:** issuance starts straight away.
- **A gateway enabled for B2B:** `POST /bookings/:ref/pay {method:"<gateway>"}`.
  - **Which gateways:** eSewa, Khalti, Fonepay and connectIPS each now have a B2B settings row. Each starts
    **off** for agencies, and Finance switches it on in Operations → Payment methods (agencies tab). Bank
    transfer stays consumer-only: agencies top up their wallet by bank deposit (with the slip) or online
    instead, from the portal's Wallet page (5.5, [agency-wallet.md](agency-wallet.md)).
  - The response carries the gateway's `initiation`, which the portal follows.
  - **The gateway's return now goes to the Business portal** (`PUBLIC_BUSINESS_URL/bookings/<ref>?payment=…`)
    for an agency booking. Before 5.2 it went to the customer site.
  - **The portal then asks the server to verify** the payment (`POST /bookings/:ref/payments/verify`). The
    browser's word is never taken.
- **Default:** only `wallet` is on for agencies.

## Documents

| Document | When | Route |
|---|---|---|
| E-ticket (PDF) | Ticket issued or cancellation requested | `GET /bookings/:ref/eticket.pdf` |
| Invoice, credit notes (PDF) | Invoice after the ticket is issued; credit note when a refund is paid (3.5) | `GET /bookings/:ref/invoices/:id/pdf` |

- **The invoice PDF** (`modules/finance/invoice-pdf.ts`) is drawn only from the stored invoice row, so it shows
  the same numbers as Finance → Invoices and the sales register.
- **Billed to:** the agency, with its PAN/VAT number.
- **Without a VAT registration** (`COMPANY_PAN` unset) the rate is 0 and the document is titled *Invoice*
  rather than *Tax invoice*.
- **Headers:** every file is served `private, no-store`.

## Cancelling

- `GET /bookings/:ref/cancellation` returns what cancelling now would do:
  - **FREE:** unpaid, so the hold is released;
  - **INSTANT:** a bus operator that cancels online. It shows the operator's charge, our fee and the refund.
  - **REQUEST:** a flight. YatraHyve cancels with the airline under the fare rules, through Operations →
    Bookings.
  - **NONE:** with the reason.
- `POST /bookings/:ref/cancel {reason?}` does it. Refunds go through Finance (3.5), and a wallet payment is
  refunded to the wallet.

## The booking list

`GET /bookings` lists **only the agency's bookings**, newest first, 25 a page.

- **Stage:** `stage` = on hold, paid, issued, needs attention, closed. Each tab shows its count, worked out with
  the other filters applied.
- **Product:** `product` = `FLIGHT` or `BUS`.
- **Who booked:** `bookedBy` = `me` or a user id. The list of the agency's users comes back as `bookers`.
- **Text:** `q` = reference, PNR, customer name, email or phone.
- **Saved customer:** `customer` = an agency customer's id (5.3).
- **Dates:** `from` and `to` are booking dates in Nepal time.

Each row shows:
- route and travel date;
- lead passenger and passenger count;
- the customer;
- total, commission and net;
- status;
- who booked it, and when.

## Who can do what

All routes need an **approved** agency (`requireAgency`); another agency's booking is always a 404.

| Permission | Agency Admin | Booking Agent | Accountant |
|---|---|---|---|
| `b2b.booking.create`: search, quote, book, pay, hold again | ✓ | ✓ | |
| `b2b.booking.view`: list, detail, payment methods, verify, e-ticket, invoice | ✓ | ✓ | ✓ |
| `b2b.booking.cancel`: cancellation quote and cancel | ✓ | ✓ | |

Every booking, payment and cancellation is audited (`b2b.booking.create`, `b2b.booking.pay`,
`b2b.booking.cancel`).

## Not built yet

- Sub-agents book with their **own** wallet, funded by their parent; see [sub-agents.md](sub-agents.md).
- **Infants** can't be added online (as on the consumer site).
