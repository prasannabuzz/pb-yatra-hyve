# Ledger & agency wallets

Since milestone 1.5, every money movement YatraHyve handles is a **journal** in a double-entry ledger. Agency
wallets, credit limits, top-ups and manual adjustments are built on it. The spec's rule (§4.5): every
transaction has a unique reference and an audit trail, and no balance is ever overwritten without a matching
ledger entry.

Code: `apps/api/src/modules/ledger/` (`ledger.service.ts` for posting, `ledger-views.ts` for read models),
routes in `routes/finance.routes.ts` and `routes/agency-wallet.routes.ts` (portal wallet). The Business portal's
wallet screens, online top-ups, deposit slips, statements as PDF and alerts (5.5) are in
[agency-wallet.md](agency-wallet.md).

## Model

| Table | What it holds |
| --- | --- |
| `ledger_accounts` | One row per account (`code` is unique). `cached_balance` is maintained by a trigger. |
| `ledger_journals` | One per event. Unique `reference` (`JN…`) and unique `idempotency_key`. Links to booking, payment, refund, agency, top-up; actor and approver. |
| `ledger_entries` | The lines. `amount` is signed: **+ debit, − credit**, never zero. |
| `credit_limits` | Append-only history; the latest row is the agency's limit. |
| `topup_requests` | Deposits waiting to be verified (`TU…`). |
| `ledger_checks` | Results of the hourly integrity check (kept 90 days). |

Each journal's entries sum to zero. An account's balance is the sum of its entries. Credit-normal accounts
(wallets, liabilities, revenue) are shown negated, so a wallet holding NPR 1,000 shows **+1,000**.

### Accounts

| Code | Type | Normal | Meaning |
| --- | --- | --- | --- |
| `AGENCY_WALLET:<agencyId>` | AGENCY_WALLET | credit | What we hold for an agency. Negative = drawing on credit. |
| `CUSTOMER_FUNDS` | CUSTOMER_FUNDS | credit | Paid by customers, not yet ticketed or refunded. |
| `REFUNDS_PAYABLE` | REFUNDS_PAYABLE | credit | Refunds approved, not yet paid out. |
| `SUPPLIER_PAYABLE:<supplier>` | SUPPLIER_PAYABLE | credit | Net fares owed to the supplier for issued tickets. |
| `PLATFORM_REVENUE` | PLATFORM_REVENUE | credit | Markup + fees − discount rules − agency commission. Coupons are booked separately (4.1). |
| `GATEWAY_CLEARING:<gateway>` | GATEWAY_CLEARING | debit | Collected by a gateway, not yet settled to our bank. |
| `BANK` | BANK | debit | Our bank: deposits, bank transfers and gateway settlements received; supplier payments made. |
| `GATEWAY_FEES` | GATEWAY_FEES | debit | Fees gateways deducted from settlements (3.5). |
| `CANCELLATION_SUSPENSE` | CANCELLATION_SUSPENSE | debit | Refunds on issued tickets, to recover from the supplier. |
| `MANUAL_ADJUSTMENTS` | MANUAL_ADJUSTMENTS | debit | Offset for approved manual wallet corrections. |
| `FX_GAIN_LOSS` | FX_GAIN_LOSS | debit | Difference between the booked and paid rupee cost of supplier payments in foreign currency (6.1, [products-and-fx.md](products-and-fx.md)). Positive = loss. |
| `PROMOTIONAL_DISCOUNTS` | PROMOTIONAL_DISCOUNTS | debit | Coupon discounts on issued tickets, a marketing cost set against revenue (4.1, [coupons.md](coupons.md)). |

Accounts are created on first use.

Entries can also carry `foreign_currency` and `foreign_amount` (same sign as the rupee amount), used on supplier
payable lines for suppliers paid in another currency (6.1).

## Posting rules

| Event | Journal kind | Debit | Credit | Idempotency key |
| --- | --- | --- | --- | --- |
| Payment verified (SUCCESS) | `PAYMENT_CAPTURED` | Gateway clearing (bank transfer: Bank) | Customer funds | `payment:<id>:captured` |
| Booking ticketed | `BOOKING_TICKETED` | Customer funds (total), coupon discounts (the coupon's part, 4.1) | Supplier payable (net fare), revenue (total + coupon − net − commission), agency wallet (commission, B2B) | `booking:<id>:ticketed` |
| Refund approved (by a finance manager, 3.5) | `REFUND_QUEUED` | Cancellation suspense (refund of the payment the ticket used) **or** customer funds (e.g. a duplicate payment) | Refunds payable | `refund:<id>:queued` |
| Issued agency ticket refunded (5.2) | `COMMISSION_REVERSED` | Agency wallet (the commission credited at ticketing) | Revenue | `booking:<id>:commission-reversed` (once per booking, with the first approved refund of the ticket's payment) |
| Refund paid out | `REFUND_PAID` | Refunds payable | Gateway clearing | `refund:<id>:paid` |
| Top-up verified | `WALLET_TOPUP` | Bank | Agency wallet | `topup:<id>` |
| Manual adjustment | `WALLET_ADJUSTMENT` | Wallet or manual adjustments, by direction | the other | `adjustment:<requestId>` |
| Booking paid from wallet | `WALLET_BOOKING_DEBIT` | Agency wallet | Customer funds | `booking:<id>:wallet-debit` |
| Refund to wallet | `WALLET_REFUND_CREDIT` | Refunds payable | Agency wallet | `refund:<id>:paid` |
| Parent ↔ sub-agent transfer (5.6) | `WALLET_TRANSFER` | Giver's wallet | Receiver's wallet | `transfer:<parentId>:<key>` |
| Sub-agent ticket: parent's share of its commission (5.6) | `COMMISSION_SHARE` | Sub-agent wallet | Parent wallet | `booking:<id>:commission-share` (same transaction as `BOOKING_TICKETED`) |
| …given back when the commission is reversed (5.6) | `COMMISSION_SHARE_REVERSED` | Parent wallet | Sub-agent wallet | `booking:<id>:commission-share-reversed` (same transaction as `COMMISSION_REVERSED`) |
| Gateway settlement posted (3.5) | `GATEWAY_SETTLEMENT` | Bank (net), gateway fees (fees) | Gateway clearing (gross) | `settlement:<id>` |
| Supplier paid (3.5) | `SUPPLIER_PAYMENT` | Supplier payable | Bank | `supplier-payment:<code>:<BANKREF>` |

A refund that is only *requested* or was *rejected* posts nothing ([finance.md](finance.md#refunds-one-workflow-for-every-product)).

Since 1.7 the wallet payment method ([payments.md](payments.md#agency-wallet)) posts the last two. A wallet
payment gets no `PAYMENT_CAPTURED` journal (the debit already moved the money), and a refund of a wallet payment
is credited back to the wallet instead of paid out through a gateway.

**Booking postings are derived, not inline.** After each payment, ticketing, cancellation or refund
transaction commits, `syncBookingLedger(bookingId)` reads the booking's current facts and posts whatever
journals are missing. Keys make it idempotent, so it can run any number of times. A ledger error never
breaks a booking (`syncBookingLedgerSafe` logs it). The hourly check then finds the gap and posts it.

### Storefront sales (7.6)

A booking on an agency's storefront (channel `B2B2C`) is paid like a consumer booking (gateway → customer funds).
When it is issued, the `BOOKING_TICKETED` journal credits the storefront agency's wallet with its markup plus its
commission (*Storefront earnings*), and platform revenue is that much lower. No commission share goes to a parent
agency. The first approved refund on the issued booking posts `COMMISSION_REVERSED` for the whole earnings (same
idempotency key as agency commission), and the ledger check repairs a missing reversal. See
[storefronts.md](storefronts.md).

## Database guarantees

Enforced by triggers in migration `0008_ledger`, so they hold even for code that bypasses the service:
- `ledger_journals`, `ledger_entries` and `credit_limits` are append-only (UPDATE/DELETE rejected).
- `cached_balance` changes only through the entry trigger. A direct `UPDATE ledger_accounts SET cached_balance`
  is rejected. Accounts can't be deleted, and their code, type, side and agency can't change.
- A deferred constraint trigger rejects, at commit, any journal that has fewer than two entries or doesn't sum
  to zero.
- `idempotency_key` is unique, so a retried event can't post twice.
- Wallet spending locks the wallet row (`SELECT … FOR UPDATE`), so two bookings can't spend the same balance.
- At most one pending or approved top-up per `(method, bank reference)`.

Mistakes are corrected with a new, approved adjustment, never by editing.

## Wallet terms

```
balance     = money held for the agency (negative = credit in use)
available   = balance + credit limit          (what it can spend now)
outstanding = max(0, −balance)                (what it owes us)
```

With sub-agents (5.6) credit a sub-agent uses also uses its parent's limit, so `available` is capped by the
room left at every level above it; see [sub-agents.md](sub-agents.md#credit-within-the-parents-own). Wallet
spending locks the wallets of the agency and all its parents, top level first.

## Top-ups

1. The agency transfers money to our bank, then tells us with the deposit slip: Business portal
   `POST /api/b2b/wallet/topups` (needs `b2b.wallet.topup`). Finance can also record a deposit on its behalf.
2. Finance checks the bank statement and verifies it in **Operations → Top-ups** (`finance.topup.verify`).
   - Verify posts Dr Bank / Cr wallet. Reject needs a reason, which the agency sees.
   - If staff recorded the deposit, **someone else** must verify it.
3. The agency can withdraw a pending request.

Since 5.5 agencies can also top up online (eSewa, Khalti), credited automatically once the gateway confirms
the payment, and repay credit the same ways. See [agency-wallet.md](agency-wallet.md).

Only APPROVED agencies can top up.

## Maker-checker

| Action | Approval action (default on) | Permission |
| --- | --- | --- |
| Manual wallet credit/debit | `finance.wallet.adjust` | `finance.wallet.adjust` |
| Change credit limit | `finance.credit.manage` | `finance.credit.manage` |

A request returns `202 PENDING_APPROVAL`; a different person with the permission and `approval.decide`
approves it in Operations → Approvals. Each journal records who requested and who approved it. A manual
debit may take a wallet beyond its available balance (the drawer warns the requester).

## Statements

`GET /api/admin/finance/wallets/:agencyId/statement?from=YYYY-MM-DD&to=YYYY-MM-DD[&format=csv]` and the
portal's `GET /api/b2b/wallet/statement` (also `format=pdf` there):
- Dates are whole days in Nepal time (UTC+05:45), `to` inclusive. Default: the last 30 days.
- Opening balance, each line with its running balance, money in/out, closing balance.
- The CSV escapes values that spreadsheets would read as formulas.
- Viewing a statement is audited (`finance.statement.view`).

## Reconciliation

`runLedgerCheck()` runs every `LEDGER_CHECK_INTERVAL_MINUTES` (default 60) with the other jobs, and on
demand from Operations → Ledger → **Run check now**. It:
1. posts journals that are missing for any booking (paid, ticketed or refunded),
2. compares every account's cached balance with the sum of its entries,
3. counts journals that don't balance,
4. stores the result. A failure is logged as `LEDGER CHECK FAILED` and shown in red on the Ledger page.

The first run after upgrading backfills journals for existing bookings.

## Operations UI

- **Ledger**: latest check, balances by account type (debits − credits must be 0), journals filtered by type
  or booking, journal detail with its entries.
- **Agency wallets**: totals held and owed, one row per agency.
- **Wallet detail**: balance, credit limit, available, outstanding; statement with CSV; top-ups; credit-limit
  history; recent journals. Actions: Record deposit, Adjust, Credit limit.
- **Top-ups**: To verify / Credited / Rejected / Withdrawn / Online, unpaid / Online, failed; a badge shows the
  pending count. Rows link the agency's deposit slip and flag deposits sent without one.
- **Booking detail**: a Ledger panel with the booking's journals.

## Permissions

| Permission | Default roles |
| --- | --- |
| `finance.ledger.view` | Finance Manager, Finance Executive |
| `finance.topup.verify` (new, sensitive) | Finance Manager, Finance Executive |
| `finance.wallet.adjust` | Finance Manager, Finance Executive |
| `finance.credit.manage` | Finance Manager |
| `b2b.wallet.view`, `b2b.wallet.topup` | Agency Admin, Agency Accountant |

Roles that already exist in a database keep their grants: add `finance.topup.verify` in Roles & permissions.

## API

Operations (`/api/admin/finance`):

| Method & path | Permission |
| --- | --- |
| `GET /accounts` (+ latest check) | ledger.view |
| `GET /journals?kind=&agencyId=&booking=&page=&pageSize=` | ledger.view |
| `GET /journals/:id` | ledger.view |
| `GET /wallets`, `GET /wallets/:agencyId` | ledger.view |
| `GET /wallets/:agencyId/statement` | ledger.view |
| `POST /wallets/:agencyId/adjustments` `{direction, amount, reason}` | wallet.adjust (maker-checker) |
| `POST /wallets/:agencyId/credit-limit` `{amount, reason}` | credit.manage (maker-checker) |
| `GET /topups?status=` | ledger.view or topup.verify |
| `POST /topups` `{agencyId, amount, method, bankReference, depositedAt?, note?}` | topup.verify |
| `POST /topups/:id/approve`, `/reject` `{note}` | topup.verify |
| `GET /topups/:id/slip` (audited) | ledger.view or topup.verify |
| `GET /checks`, `POST /checks` | ledger.view |

Business portal (`/api/b2b`, always the signed-in user's own agency): see [agency-wallet.md](agency-wallet.md#api-apib2b-the-signed-in-users-own-agency).

`GET /api/admin/dashboard` adds `totals.pendingTopups`.

## Regulatory note

Agency wallets hold prepaid deposits from registered businesses for buying travel from YatraHyve. They are
not a consumer wallet or stored value that customers can spend elsewhere. Confirm with your legal adviser
that this stays outside Nepal Rastra Bank's payment-service licensing before offering wallets to consumers.

## Not covered yet

- Recovering ticketed refunds from the supplier (cancellation suspense).
- Gateway settlements, supplier payments, receivables and invoices arrived in 3.5: see
  [finance.md](finance.md).
- The hourly check also issues any missing invoices (3.5).
