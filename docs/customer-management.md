# Customer management (3.3)

Operations → **Customers**: everyone who has booked plus registered accounts, their verification and account
status, and their bookings, payments, refunds and support history. Staff with `customer.manage` can
deactivate and reactivate accounts.

## Who is a customer

- Customers are grouped by **contact email**, compared case-insensitively. A registered account with no
  bookings is listed too. A registered customer's bookings made while signed in with a different contact
  email show on their profile, but they aren't merged into one list row.
- The customer id in URLs is the URL-safe base64 of the lower-cased email, because guests have no account id.
- **Guests** booked without an account. They have no verification or account status, and can't be
  deactivated.

## List (`GET /api/admin/customers`, `customer.view`)

- **Search (`q`):**
  - name, email or phone: partial match;
  - phone digits: at least 6 digits, ignoring spaces and dashes;
  - booking reference, airline or operator PNR, or ticket number (flight e-ticket or bus seat ticket): exact
    match, case-insensitive.
- **Segments:** `registered`, `guest`, `frequent` (5+ bookings), `unverified` (registered, email not
  verified), `deactivated`.
- **Each row:**
  - `accountStatus` (`ACTIVE`, `DEACTIVATED` or `GUEST`);
  - `emailVerified` and `phoneVerified` (`null` for guests; phone counts only if there is a number);
  - bookings, and ticketed: bookings that reached TICKETED, flights and buses alike;
  - lifetime value (successful payments) and top route;
  - `openSupportTickets` (open or waiting on the customer).
- **`stats`:** total, registered, repeat, verified and deactivated, for the current search and segment.

## Profile (`GET /api/admin/customers/:id`, `customer.view`, audited `admin.customer.view`)

- **`customer`:** the list row.
- **`account`:** `null` for guests. Otherwise active or not, the email and phone verification dates, last
  sign-in, registration date, and `events` (deactivations and reactivations, newest first, with staff name and
  reason).
- **`bookings`:** up to 100, by contact email or the account.
- **Consumers only (5.3):** bookings made by agencies on YatraHyve Business are left out of the list, the
  search and the detail. Their contacts are the agency's customers, not YatraHyve's
  ([agency-customers.md](agency-customers.md)).
- **`payments`:** every attempt, with booking, product, gateway, status, amount and failure reason.
- **`refunds`:** booking, status, amount, reason, raised and paid-out dates.
- **`support`:** the customer's support requests, matched by account or contact email.
- **`activity`:** one feed, newest first, of up to 40 events: bookings, payments, tickets and bus seat
  confirmations, cancellation requests, refunds, support requests, and account changes.

## Deactivate and reactivate

`POST /api/admin/customers/:id/deactivate` and `/reactivate`, body `{ reason }` (5 to 500 characters):
- **Who:** needs `customer.manage`. That's Super Admin and Operations Manager by default; existing installs
  get it on Operations Manager at the next boot (see identity-rbac.md).
- **Limit:** rate-limited to 20 a minute per staff member.
- **Deactivating:**
  - sets `users.is_active = false`;
  - bumps the token version, so every signed-in session ends at its next request;
  - records a `customer_account_events` row.
- **Reactivating** sets the account active again and records an event. The customer signs in with their
  existing password.
- **Errors:** a guest → 404 ("has only booked as a guest"); already in that state → 409.
- **Audit:** `admin.customer.deactivate` and `admin.customer.reactivate`, with entity `user/<id>` and the
  reason.

**What a deactivated customer sees:**
- Signing in with the right password returns 403: "This account has been deactivated. Contact YatraHyve
  support…". A wrong password gets the usual "Incorrect email or password", so the message doesn't reveal
  which emails have accounts.
- Password reset does nothing for a deactivated account, but answers the same way, as before.
- They can still look up a booking by reference and email, and book as a guest. Deactivation is about the
  account, not a block list.
- Their bookings, tickets and refunds aren't touched. Operations keeps managing them.

## Database

Migration `0015_customer_account_events`, table `customer_account_events`:
- columns: id, user → users (cascade), action (`DEACTIVATE` or `REACTIVATE`, check constraint), reason,
  staff → staff_users, created_at;
- index on (user_id, created_at).

## Not built

- **No email to the customer** when their account is deactivated or reactivated.
- **No block list:** a deactivated person can still book as a guest.
- **No merge:** a customer's two emails aren't joined into one person.
- **Not done in Operations:** editing a customer's name, email or phone, and verifying them on their behalf.
