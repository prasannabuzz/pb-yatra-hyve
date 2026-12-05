# Supplier management (3.4)

Operations → **Suppliers**: each supplier card has four tabs.
- **Connection:** mode, credentials, rate limit and health. This is the existing framework, described in
  [suppliers.md](suppliers.md).
- **Profile & contacts:** registration details, verification status and the people to call.
- **Commission & settlement:** recorded commission agreements, checked against pricing rules, plus
  settlement terms and what we owe the supplier.
- **Routes:** the routes we sell, with pause and resume.

The card header shows the verification status and the legal name. Everyone with `supplier.view` can see all
of this. Changes need `supplier.manage` (Super Admin and Supplier Manager by default).

## Profile and verification

**Profile** (`PATCH /:code/profile`):
- fields: legal name, trading name, company registration number, PAN/VAT (9 digits), country (2 letters),
  address, website (must be `https://`) and internal notes;
- audited `supplier.profile.update`, with the changed field names only.

**Verification** (`POST /:code/verification`, `{ status, note }`) has three states.

| Status | Meaning | Effect |
|---|---|---|
| `PENDING` (Not verified) | Default; also the state after a suspension is lifted | Sandbox or mock suppliers can be switched on. A **production** supplier can't: switching it on gives 409 "Verify … before switching on live bookings". |
| `VERIFIED` | Documents checked | Needs the legal name and a registration or PAN/VAT number, otherwise 400. |
| `SUSPENDED` | Stopped for a business reason | The supplier is **switched off** at once. Switching it on gives 409 until the suspension is lifted. Needs a note of at least 5 characters. Existing bookings aren't touched. |

Other rules:
- Setting the status it already has gives 409.
- Audited `supplier.verification`, with from, to, note, and whether the change switched the supplier off.
- Lifting a suspension (to `PENDING` or straight to `VERIFIED`) doesn't switch the supplier back on.
  Someone has to do that on the Connection tab, where the production rule above applies.

## Contacts

`POST /:code/contacts`, then `PATCH` or `DELETE /:code/contacts/:id`:
- **Fields:** name, role (account manager, operations / reservations, finance / settlement, technical / API
  or escalation), email and phone. At least one of email or phone is needed.
- **Primary:** at most one per supplier. Marking a contact primary clears the others.
- **Audit:** the contact id and role, or the names of the changed fields. Names, emails and phone numbers
  aren't copied into the audit log.

## Commission agreements

`POST /:code/agreements` records what the supplier signed up to:
- **Fields:**
  - contract reference;
  - fixed NPR per passenger, or a percent of the base fare with an optional cap per passenger;
  - all passengers, adults only or children only;
  - valid from, and valid to (empty means open-ended);
  - notes.
- **Rules:**
  - a percent is at most 100;
  - the end date must be on or after the start date;
  - a fixed agreement has no cap.
- **State:** `ACTIVE`, `UPCOMING` or `ENDED`, from today's date in Nepal time.
- **Changes:** agreements are contract records, so only `validTo` and `notes` can change
  (`PATCH /:code/agreements/:id`). **End** sets `validTo` to today, or to the start date for one that hasn't
  started yet. To change the terms, record a new agreement.

Agreements don't change prices. Pricing passes commission on through `SUPPLIER_COMMISSION` pricing rules (see
[pricing.md](pricing.md)). For each active agreement, the active rules for the same supplier are checked like
for like (`agreementMismatches` in `packages/shared/src/supplier-admin.ts`). Passenger types must overlap. A
rule is flagged when:
- a fixed rule passes on more than a fixed agreement gives;
- a percent rule passes on a higher percent than a percent agreement gives;
- a fixed rule, or a percent rule's maximum, is above a percent agreement's cap.

Flags are warnings in the UI. Publishing a pricing rule isn't blocked.

## Settlement

`PATCH /:code/settlement`:
- **Terms:**
  - model: prepaid deposit, credit, or pay per booking;
  - cycle: daily, weekly, fortnightly or monthly;
  - pay within N days (0 to 120);
  - credit limit (credit only);
  - **paid in:** the settlement currency (rupees by default; 6.1). It can be changed only while nothing is owed.
    See [products-and-fx.md](products-and-fx.md);
  - notes.
- **Shown beside the terms:**
  - **We owe now:** the balance of the ledger account `SUPPLIER_PAYABLE:<code>` (see
    [ledger.md](ledger.md));
  - **Issued in the last 30 days:** net fares of bookings that reached TICKETED;
  - **Credit used:** payable ÷ credit limit, on credit terms only. Amber from 75%, red from 90%.

These are recorded terms. No payment to the supplier is made or scheduled from here.

## Routes and pausing

Neither supplier API lists its routes. Buddha Air's sectors call returns airports, and the bus API returns
cities. So the route list (`availability.source: 'bookings'`) is built from:
- the supplier's bookings in the last 90 days, with the count for the last 30;
- for buses, also the routes in the bus trip cache (searched recently).

Names come from the airports table or the bus city list.

**Pausing** (`POST /:code/route-pauses`, `{ origin, destination, reason }`):
- **Who and what:** needs `supplier.manage` and a reason of at least 5 characters. Any route can be paused,
  listed or not. Codes are upper-cased, and the same route twice gives 409.
- **Effect:** the supplier stops selling that **direction**, at once on every API server. The registry
  reloads when `suppliers.updated_at` changes. The reverse direction is separate.
  - **Flight search:** the supplier is left out for that route. A return trip is left out if either leg is
    paused.
  - **Flight booking:** 503 "… is not selling this route right now".
  - **Bus search:** the paused supplier's trips are left out.
  - **Bus booking:** 503.
  - Existing bookings aren't touched.
- **Resume:** `DELETE /:code/route-pauses/:id`.
- **Audit:** `supplier.route.pause` and `supplier.route.resume`.
- **Not in the list:** paused routes with no recent bookings show under the list (`otherPauses`).

## API

All under `/api/admin/suppliers`. Every write returns the updated `{ management }` view.

| Method | Path | Permission |
|---|---|---|
| GET | `/` (now also returns `management`: verification, legal name and counts per supplier) | `supplier.view` |
| GET | `/:code/management` | `supplier.view` |
| PATCH | `/:code/profile` | `supplier.manage` |
| POST | `/:code/verification` | `supplier.manage` |
| PATCH | `/:code/settlement` | `supplier.manage` |
| POST | `/:code/contacts` | `supplier.manage` |
| PATCH, DELETE | `/:code/contacts/:id` | `supplier.manage` |
| POST | `/:code/agreements` | `supplier.manage` |
| PATCH | `/:code/agreements/:id` (`validTo`, `notes`) | `supplier.manage` |
| POST | `/:code/route-pauses` | `supplier.manage` |
| DELETE | `/:code/route-pauses/:id` | `supplier.manage` |

Types: `packages/shared/src/supplier-admin.ts`. Service: `apps/api/src/modules/suppliers/supplier-admin.service.ts`.

## Database

Migration `0016_supplier_management`:
- **`supplier_profiles`:** one row per supplier (cascade). Holds the registration fields, the verification
  status (check constraint), note, staff and date, the settlement model, cycle, payment days, credit limit and
  notes, and the last editor.
- **`supplier_contacts`:** name, role (check constraint), email, phone, is_primary. Indexed on supplier.
- **`supplier_agreements`:** reference, calc, value, cap per passenger, passenger type, valid from and to,
  notes, created by. Check constraints cover calc, value ≥ 0 (and ≤ 100 for a percent), and end ≥ start. The
  API rejects a cap on a fixed agreement. Indexed on (supplier, valid_from).
- **`supplier_route_pauses`:** origin, destination, reason, created by and at. Unique on
  (supplier, origin, destination).

A supplier with no profile row reads as not verified, with empty terms.

## Not built

- **No supplier route list:** routes come from our own bookings, because the supplier APIs don't list them. A
  new route appears only after its first booking, or for buses its first search, but it can be paused before
  then.
- **No payments or statements:** no supplier statement, payment run or deposit top-up. Settlement and
  supplier payables are milestone 3.5.
- **No document uploads:** there are no verification documents stored. The note records what was checked.
- **No B2B channel controls:** a pause or suspension applies to every channel.
- **No date-ranged pauses:** a pause lasts until someone resumes it.
