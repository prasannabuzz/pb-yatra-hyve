# Agencies: registration, verification and contracts (5.1)

Travel agencies register on **YatraHyve Business** (`apps/business`, its own host). They send an application with
their documents, Operations checks it, and only an approved agency can do business. Code:
`apps/api/src/modules/identity/agency-onboarding.ts`, `agency.service.ts`, `agency-auth.ts`,
`agency-password-reset.ts`, `routes/agencies.routes.ts`; shared definitions in `packages/shared/src/agencies.ts`.

## The application

```
register ──► PENDING ──(agency sends it)──► UNDER_REVIEW ──(Operations)──► APPROVED ──► SUSPENDED / INACTIVE
                ▲                                │   │                         ▲              │
                └────── Operations asks ─────────┘   └──► REJECTED             └─ reactivate ─┘
                        for changes                        │
                                                           └─(agency fixes it and sends it again)─► UNDER_REVIEW
```

1. **Registration** (`POST /api/b2b/register`, public, rate-limited). It takes the business details, PAN/VAT,
   office and contact person, and the first user, who becomes **Agency Admin**. The person ticks a declaration
   that the details are correct and that they may register the agency. One transaction creates a `PENDING`
   agency (`registered_via = SELF`) and its admin, and signs them in.
   - A PAN/VAT already used by an agency that isn't rejected or closed is refused, and so is an email that
     already has a Business account.
2. **While applying** (`PENDING`, `UNDER_REVIEW`, `REJECTED`), agency users can sign in but see only their
   application. Every business route (`requireAgency`) answers 403 "not approved yet". The application routes
   use `requireAgencySession`.
3. **Editing** the details and documents is allowed while `PENDING` or `REJECTED`, by users with the new
   permission `b2b.profile.manage` (Agency Admin has it).
   - During review it is locked.
   - Once approved, details change only through Operations.
4. **Sending it** (`POST /application/submit`, with an optional note) needs a PAN/VAT number and both
   **required documents**: the company registration certificate and the PAN/VAT certificate. Neither may have
   been turned down. The agency moves to `UNDER_REVIEW`, `submitted_at` is set, and the agency gets
   `AGENCY_APPLICATION_RECEIVED`.
5. **Operations decides** (Operations → Agencies):
   - **Accept or turn down each document.** Turning one down needs a reason, which the agency sees next to the
     document.
   - **Ask for changes** (`UNDER_REVIEW → PENDING`): the reason is emailed (`AGENCY_CHANGES_REQUESTED`) and shown
     at the top of the agency's application until they send it again.
   - **Approve:** refused until both required documents are **accepted** and the PAN/VAT number is set. This
     check applies to the first approval only; reactivating a suspended or closed agency skips it.
   - **Reject, suspend, close (`INACTIVE`), reactivate:** each needs a reason. The agency is emailed every time.
6. **Suspended and closed agencies** can't sign in. A suspension also ends access for anyone already signed in,
   because the session is re-checked on every request.

Status changes are compare-and-set and follow `AGENCY_TRANSITIONS`; every change is written to
`agency_status_history`.
- **Who made the change:** a staff member (`actor_id`) or an agency user (`agency_user_id`, when they send the
  application).
- **What the agency sees:** the agency's own history shows staff changes as "YatraHyve". Operations sees the
  staff member's name.

## Documents and private storage

| | |
|---|---|
| Kinds | Company registration certificate, PAN/VAT certificate (both required), tourism or travel agency licence, IATA accreditation, owner or director's ID, other |
| Files | PDF, JPEG or PNG, **checked by their first bytes**, not their name or declared type; up to 10 MB (`AGENCY_FILE_MAX_MB`); at most 20 documents on file per agency |
| Where | `AGENCY_DOCS_DIR` (default `.data/agency-docs`; `/data/agency-docs` volume in Docker), under a server-generated key `<agencyId>/documents/<uuid>.<ext>`. It is a different root from the CMS media library, and no public route reads it |
| Who can open them | The agency's own users (`GET /api/b2b/application/documents/:id/file`), and staff with `agency.view`. Every staff view is audited (`agency.document.view`) |
| How they are served | `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, inline (or `?download=1` for a download) |
| Removing | An agency can remove a document that hasn't been accepted, while its application is open. The row stays (soft delete) for the audit trail; the file is deleted |

Operations can also upload documents for an agency (for agencies it created, or papers received by email).
Those show as uploaded by YatraHyve.

## Contracts and agreements

Operations → Agencies → *Contracts and agreements* keeps what YatraHyve signed with an agency:
- **Kinds:** commission agreement, service agreement, credit agreement, NDA, other.
- **What a contract holds:** title, reference, start and optional end date, notes, and the **signed copy**.
  The signed copy uses the same private storage and checks as documents, and replacing it keeps the old file.
- **State:** *Not started*, *In force*, *Expired* or *Ended early*. It is worked out from the dates. Ending an
  agreement early needs a reason and can't be undone.

Contracts are a record. The commission itself is set in Pricing (agency-specific rules, 5.4), not read from the
contract.

## Sign-in and password reset

- Cookie `yh_b2b` (`AGENCY_JWT_SECRET`), 10-hour sessions, five wrong passwords lock the account for 15 minutes.
- **Password reset** (`/api/b2b/auth/password/forgot`, `/verify`, `/reset`) works like the customer one:
  - the answer never says whether the email has an account;
  - the 6-digit code is stored hashed, expires after 15 minutes and allows 5 wrong tries;
  - the code email (`AGENCY_PASSWORD_RESET_CODE`) is sensitive: its payload is wiped once delivered;
  - a reset ends every session and lifts a sign-in lock.

## Notifications

| Event | When |
|---|---|
| `AGENCY_APPLICATION_RECEIVED` | The agency sends its application |
| `AGENCY_CHANGES_REQUESTED` | Operations sends it back (with the reason) |
| `AGENCY_APPROVED` | Approved, or reactivated after a suspension or closure |
| `AGENCY_REJECTED` | Rejected (with the reason and the portal link to fix it) |
| `AGENCY_SUSPENDED` / `AGENCY_DEACTIVATED` | Suspended or closed (with the reason) |
| `AGENCY_PASSWORD_RESET_CODE` | An agency user asks for a reset code |

They go to the agency's email. Links use `PUBLIC_BUSINESS_URL`.

## API

**YatraHyve Business** (`/api/b2b`)

| Method & path | Who |
|---|---|
| `POST /register` | Anyone (10 an hour per IP) |
| `POST /auth/login`, `/auth/logout`, `GET /auth/me` | Agency users; applying agencies included |
| `POST /auth/password/forgot`, `/verify`, `/reset` | Anyone (10 per 15 minutes per IP) |
| `GET /application` | Any signed-in agency user |
| `PATCH /application` | `b2b.profile.manage`, while `PENDING` or `REJECTED` |
| `POST /application/documents?kind=` (file as the body, name in `X-File-Name`) | `b2b.profile.manage`, while open |
| `GET /application/documents/:id/file` | Any signed-in user of that agency |
| `DELETE /application/documents/:id` | `b2b.profile.manage`, while open; not accepted documents |
| `POST /application/submit` `{note?}` | `b2b.profile.manage` |

**Operations** (`/api/admin/agencies`); every write is audited.

| Method & path | Permission |
|---|---|
| `GET /?status&q&via&page` (with counts per status and documents waiting) | `agency.view` |
| `GET /:id` (details, users, history, documents, contracts, what blocks approval) | `agency.view` |
| `POST /` · `PATCH /:id` | `agency.manage` |
| `POST /:id/status` `{status, reason}` | `agency.manage` |
| `POST /:id/users` | `agency.manage` |
| `POST /:id/documents?kind=` · `POST /:id/documents/:docId/review` `{decision, reason}` | `agency.manage` |
| `GET /:id/documents/:docId/file` (audited) | `agency.view` |
| `POST /:id/contracts` · `POST /:id/contracts/:cid/file` · `POST /:id/contracts/:cid/terminate` | `agency.manage` |
| `GET /:id/contracts/:cid/file` (audited) | `agency.view` |

## Sub-agents

Since 5.6 an approved agency creates sub-agents from the Business portal (created APPROVED, `registered_via`
`PARENT`), and Operations can create one with `parentAgencyId`. The agency page shows the parent or the
sub-agents with their wallets, credit and share. See [sub-agents.md](sub-agents.md).

## Not built yet

- **Operations isn't alerted to new applications** other than through the *To review* tab (with its count).
  There is no staff email.
- **No virus scanning** of uploads. Files are type-checked by content, size-limited, stored outside the web
  root and served sandboxed. Add a scanner before accepting files from unknown agencies at scale.
- **No external check of the PAN/VAT number** (for example against the Inland Revenue Department). Staff verify
  it against the certificate.
- **Invitations by email.** Since 5.7 the agency manages its own staff in the portal (**Staff**, see
  [agency-reports.md](agency-reports.md)) and Operations can still add users from the agency's page (*People →
  Add user*); either way the person gets a temporary password by hand and replaces it through *Forgot your
  password?*.
- **Creating an agency from Operations** is API only (`POST /api/admin/agencies`); agencies normally register
  themselves.

Booking for customers (search, book, pay, cancel, documents, the booking list) is described in
[b2b-booking.md](b2b-booking.md) (5.2); the agency's own customers in [agency-customers.md](agency-customers.md) (5.3).
