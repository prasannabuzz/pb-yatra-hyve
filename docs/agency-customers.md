# Agency customers (5.3)

An agency keeps its own customers on **YatraHyve Business**: the people it books for, their contacts, the
travellers they book for (with an ID or passport), and their bookings. Code: `apps/api/src/routes/agency-customers.routes.ts`,
`modules/b2b/agency-customers.service.ts`; portal screens `apps/business/src/pages/Customers.tsx`,
`CustomerDetail.tsx` and `book/CustomerPicker.tsx`; shared types in `packages/shared/src/agency-customers.ts`.

## Whose data this is

- **The agency's.** Every read and write is scoped to the signed-in user's agency, and another agency's customer
  or traveller is always a 404.
- **Not YatraHyve accounts.** Agency customers can't sign in, and they are never matched to consumer accounts.
- **Never used for YatraHyve marketing.** Campaigns reach only consenting consumer accounts (`users`, 4.5).
- **Operations → Customers leaves them out.** Since 5.3 that list, its search and the customer detail count
  consumer (`B2C`) bookings only. Agency bookings are still in Operations → Bookings, as before.

## Customers

`agency_customers`: name, email, mobile, address, notes, who added them, when they last booked.

| Call | What it does |
|---|---|
| `GET /api/b2b/customers?q=&sort=&page=` | 25 a page. `q` matches name, email, phone (digits, ignoring spaces) or a traveller's name. `sort` = `recent` (last booked, default), `name`, `created` |
| `POST /customers`, `PATCH /customers/:id` | Name required; email and mobile optional. An email already used by another of the agency's customers is a 409 with that customer's id |
| `GET /customers/:id` | The customer, counts, and their travellers |
| `DELETE /customers/:id` | Removes the customer and their travellers, ID numbers included. Their bookings stay, unlinked |
| `GET /customers/export.csv?q=&sort=` | Name, email, phone, address, travellers, bookings, last booked, added, notes. **No ID numbers.** Formula-safe cells, UTF-8 with BOM, `no-store`; audited |

## Travellers and ID numbers

`agency_customer_travellers`: title, names as on the ID, gender, date of birth, nationality, and optionally an ID
document: passport, citizenship certificate, national ID, driving licence or other, with number, issuing country
and expiry. A customer can have up to 30.

- **The number is encrypted** with AES-256-GCM under `AGENCY_DATA_KEY`, bound to the agency and the traveller
  (a copied ciphertext won't open on another row). Spaces and dashes are dropped and letters upper-cased first.
- **Only the last four characters** are kept in clear and returned by the API. Editing with a blank number keeps
  the stored one; `document: null` removes it.
- **Showing the full number** is a separate call, `POST /customers/:id/travellers/:tid/document`. It is
  rate-limited, served `no-store`, and every call is audited (`b2b.customer.document.view`, without the number).
- **Keys:** `AGENCY_DATA_KEY` is required in production and must differ from `SUPPLIER_CREDENTIALS_KEY`.
  Development and tests use a fixed dev-only key. Rotation: see [deployment.md](deployment.md).

Travellers: `POST /customers/:id/travellers`, `PATCH`/`DELETE /customers/:id/travellers/:tid`. The same name and
date of birth can't be saved twice for one customer.

## At booking

On the passengers step of a flight or bus booking ([b2b-booking.md](b2b-booking.md)):

1. **Find a saved customer** (name, email, phone or a traveller's name). Choosing one fills the contact.
2. **Fill each passenger from a saved traveller.** Flights keep the searched nationality; buses work out the
   age on the travel date from the date of birth; a women-only seat offers only female travellers.
3. **Or type a new customer** and tick *Save as a new customer*. If one of the agency's customers already has
   that email, the booking is added to them instead, so a retried booking never adds a second customer.
4. **Save these passengers to the customer's travellers** (on by default): new names are added; ones already
   saved are marked as just used.

The booking request carries `customerId`, or `saveCustomer: true`, and `saveTravellers`. Using either needs
`b2b.customer.manage`; booking without a saved customer doesn't. The booking stores `agency_customer_id`, and its
detail shows *Saved customer* with a link.

If the booking itself then fails, a customer saved with *Save as a new customer* stays saved.

## Booking history

`GET /api/b2b/bookings?customer=<id>` lists the customer's bookings with the usual filters. The customer page
shows the latest ten, with *See all*.

## Who can do what

| | Agency Admin | Booking Agent | Accountant |
|---|---|---|---|
| `b2b.customer.manage`: customers, travellers, ID numbers, export, choosing them at booking | ✓ | ✓ | |

Audited: `b2b.customer.create`, `.update`, `.delete`, `.export`, `b2b.customer.traveller.create`, `.update`,
`.delete`, `b2b.customer.document.view`.

## Not built yet

- **Importing customers** from a spreadsheet.
- **Merging two customers.**
- **Passport numbers on airline bookings.** Buddha Air domestic bookings don't take one; international flights
  (Step 6) will use the saved document.
- **Agency-side activity log.** The audit entries are in YatraHyve's audit trail (Operations), not shown in the
  portal yet (5.7).
