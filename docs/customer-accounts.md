# Customer accounts

Milestone 2.1 (Step 2, Consumer MVP). Code: `apps/api/src/modules/customers/account.service.ts`,
`apps/api/src/routes/account.routes.ts`, web `apps/web/src/pages/Account.tsx`.

## What a customer can do

| Area | What |
|---|---|
| Trips | Upcoming and all bookings made while signed in |
| Travellers | Save up to 20 people (title, names as on ID, gender, date of birth, nationality); pick them at checkout |
| Payments & refunds | Every payment on their bookings, and each refund with its status (approved and being paid, or paid back) |
| Profile & security | Change name and mobile number; verify email and phone; change password |

Guests can still book without an account. Nothing here is required to book.

## Verification

- **Email:** a 6-digit code is emailed on registration (in the same transaction as the account) and can be
  re-sent from the account page. Codes last 30 minutes.
- **Phone:** a 6-digit code by SMS, lasting 10 minutes. **No SMS provider is connected yet**, so the API answers
  `503 PROVIDER_NOT_CONFIGURED` and the page says text messages aren't available. Once a provider implements
  `IMessageSender` (see [notifications.md](notifications.md#channels)), phone verification works with no other
  change.
- Codes are stored only as bcrypt hashes. Asking for a new one cancels older codes; a new code can be requested
  once a minute. Five wrong tries burn the code.
- A code is tied to the address it was sent to. If the customer changes their number after the code was sent,
  the code is refused. Changing the phone number clears `phone_verified_at`.
- The code emails and texts are *sensitive* outbox messages: the code is wiped after delivery and they can't be
  resent from Operations. The email verification template can't be switched off.
- Verification doesn't block anything yet. It records that the customer controls the address, which support can
  rely on.

## Sessions

Customer sessions carry the account's token version (`users.token_version`) and are checked on every request:

- **Changing the password** signs out every other device. This device gets a new session.
- **Resetting the password** (forgot password) signs out every device.
- **Deactivating an account** ends its sessions at once. Before 2.1 a session lasted up to 7 days. Since
  3.3, Operations deactivates and reactivates accounts from the customer profile
  ([customer-management.md](customer-management.md)).

Sessions issued before 2.1 have no version. They count as version 0, so nobody is signed out by the upgrade.

## Saved travellers at checkout

- Signed-in customers see their saved travellers as chips above each passenger card. Only travellers who fit
  that seat are shown:
  - same fare group (Nepali, Indian, or foreign);
  - a child aged 2–11 on every travel date for child seats;
  - 12 or older, or no date of birth, for adult seats.
- A traveller already used for another seat is greyed out.
- *Save these travellers to my account* (on by default) sends `saveTravellers: true` with the booking. Matching
  is by first and last name (case-insensitive) and date of birth. A match is refreshed instead of duplicated.
  Past 20, the rest are skipped. Saving never fails the booking.

## API

All need a customer session.

| Method & path | |
|---|---|
| `GET /api/auth/me` | Now returns the full profile: `emailVerified`, `phoneVerified`, `createdAt` |
| `GET /api/me/profile` | Profile plus `canVerifyPhone` |
| `PATCH /api/me/profile {fullName, phone}` | Audited `customer.profile.update` |
| `POST /api/me/password {currentPassword, newPassword}` | Audited `customer.password.change` |
| `POST /api/me/verify/email/send` · `/phone/send` | 409 if already verified, 429 within a minute of the last code, 503 for phone without SMS |
| `POST /api/me/verify/email` · `/phone {code}` | Audited `customer.email.verified` / `customer.phone.verified` |
| `GET /api/me/travellers` · `POST` · `PUT /:id` · `DELETE /:id` | Own travellers only (others' ids answer 404) |
| `GET /api/me/payments` | `{payments, refunds}` across the customer's bookings |
| `POST /api/bookings` `{…, saveTravellers?: boolean}` | Signed-in only; ignored for guests |

## Accounts per storefront (7.6)

Accounts are kept per site: YatraHyve's own site and each agency storefront. The same email can have one account on
each, with its own password. Registration, sign-in and password reset look only at the current site's accounts. The
session records its site and isn't accepted on another. Bookings are reachable only on the site they were made on.
Storefront customers aren't in Operations' customer list or marketing audiences, and registering on a storefront
doesn't record YatraHyve marketing consent. See [storefronts.md](storefronts.md#customers-and-bookings).

## Not built yet

- Changing the account email: it needs verifying the new address first. Support handles it for now.
- Wishlist and in-app notification centre (spec §3.1 Customer Account): later in Step 2 or Step 4.
- ~~Operations doesn't show verification status on the customer page yet.~~ Done in 3.3: see
  [customer-management.md](customer-management.md).
