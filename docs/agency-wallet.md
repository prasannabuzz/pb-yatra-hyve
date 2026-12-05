# Agency wallet in the Business portal

Milestone 5.5. Agencies see and manage their wallet from the Business portal (**Wallet** and **Invoices** in the
side menu). The ledger, top-up verification and credit limits underneath are described in [ledger.md](ledger.md);
invoices and credit notes in [finance.md](finance.md).

Code: `apps/api/src/modules/b2b/agency-wallet.service.ts` (portal view, online top-ups, slips),
`modules/ledger/wallet-alerts.ts`, `modules/ledger/statement-pdf.ts`, `routes/agency-wallet.routes.ts`;
screens `apps/business/src/pages/Wallet.tsx` and `Invoices.tsx`.

## What the agency sees

- **Tiles**: available to spend (balance + credit limit), balance, credit limit, credit in use with the share of
  the limit used.
- **Alerts** that are active right now, at the top of Wallet and on the Overview.
- **Top up** (and **Repay credit** while credit is in use): pay online or by bank deposit.
- **Top-ups and repayments**: every request with its status, reference, slip and the journal it was credited as.
  Pending deposits can have their slip added or replaced, or be withdrawn; unpaid online top-ups can be
  re-checked (**Check payment**).
- **Statement** for any period up to 366 days: opening and closing balance, money in and out, each line with
  its reference and running balance. Download as CSV or PDF.
- **Alerts** settings.
- **Invoices**: YatraHyve's invoices and credit notes for the agency's bookings, filterable by type, reference
  and issue date, each downloadable as PDF.

## Topping up

### Bank deposit (checked by Finance)

1. The agency deposits to the account shown (the instructions are the B2B **bank_transfer** method's
   instructions, set in Operations → Payment methods).
2. It sends the amount, method (bank transfer, cheque, cash), slip reference and date, **with the slip** (PDF,
   JPEG or PNG, stored privately in the agency's storage under `slips/`). The portal requires the slip; the API
   accepts it in a second call so a failed upload never loses the request.
3. Finance verifies it in Operations → Top-ups, where the slip opens from the row
   (`GET /api/admin/finance/topups/:id/slip`, audited `finance.topup.slip.view`). Rows without a slip are
   flagged. The rest is unchanged from 1.5.

A slip can be replaced only while the top-up is PENDING.

### Online (eSewa, Khalti)

Offered when the gateway is **enabled for the B2B channel** in Operations → Payment methods (Fonepay and
connectIPS are not used for top-ups; the development gateway is offered only where it is enabled).

1. `POST /wallet/topups/online` creates a top-up row with method GATEWAY and status **UNPAID**, then starts the
   payment with the merchant reference `TUxxxxxxxx-XXXXXX`. At most 5 unpaid online top-ups per agency; 10
   starts per minute per user.
2. The gateway returns the payer to the shared callback `/api/payments/callback/:gateway/:mref`. A top-up
   reference is handled by the top-up flow, which verifies the payment **server to server** with the gateway
   and then redirects to `PUBLIC_BUSINESS_URL/wallet?topup=REF&result=credited|failed|pending|error`.
3. Verified → status APPROVED and the wallet is credited in the same transaction: Dr `GATEWAY_CLEARING:<gw>`,
   Cr agency wallet, journal kind WALLET_TOPUP, idempotency key `topup:<id>` (a repeated callback or check never
   credits twice). **The amount credited is the amount the gateway reports as paid.** The agency gets the
   WALLET_TRANSACTION email.
4. Declined → FAILED. Still unknown → stays UNPAID.
5. Reconciliation (with the other jobs) re-checks UNPAID top-ups older than 2 minutes and marks any still
   unpaid after 24 hours as FAILED.

Gateway settlement import (Operations → Settlements) matches top-up merchant references too. Those lines show
as **agency top-up** (`kind: TOPUP`, `gateway_settlement_lines.topup_id`) and clear the same gateway clearing
account as booking payments.

### Repaying credit

Same two ways to pay, with `purpose: "REPAYMENT"`. It posts like a top-up (it simply raises the balance), but
the journal reads "Credit repayment …" and the request shows as a repayment to the agency and to Finance.

## Alerts

Table `agency_wallet_alerts`, one row per agency (none = defaults).

| Alert | Setting | Default |
| --- | --- | --- |
| Low balance | Available funds below NPR x | off |
| Credit use | Credit in use reaches x% of the limit | 80% |

- Each alert is **armed** until the wallet crosses into it; it then emails the WALLET_ALERT event to the agency
  once and disarms. It re-arms when the wallet is back out of the alert. A run of bookings sends one email,
  not one per booking.
- Checked inside the transaction of every journal that touches an agency wallet, when the credit limit
  changes, and when the agency saves its settings (both alerts re-arm, then are checked against the wallet as
  it is now).
- Active alerts show in the portal regardless of email delivery.

## Statement PDF

`GET /wallet/statement?from=&to=&format=pdf` renders with pdfkit: agency, period, opening, money in and out,
closing, then the lines with page numbers. CSV and PDF downloads are audited `b2b.statement.export`. Dates are
whole days in Nepal time, `to` inclusive, at most 366 days.

## API (`/api/b2b`, the signed-in user's own agency)

| Method & path | Permission |
| --- | --- |
| `GET /wallet` → `AgencyWalletView` (wallet, credit use %, active alerts, settings, top-ups, gateways, bank instructions) | wallet.view |
| `GET /wallet/statement?from=&to=[&format=csv\|pdf]` | wallet.view |
| `POST /wallet/topups` `{amount, method, bankReference, depositedAt?, note?, purpose?}` | wallet.topup |
| `POST /wallet/topups/online` `{amount, gateway, purpose?}` → `{reference, initiation}` | wallet.topup |
| `POST /wallet/topups/:id/verify` (re-check an online top-up) | wallet.topup |
| `POST /wallet/topups/:id/slip` (raw file body), `GET /wallet/topups/:id/slip` | wallet.topup / wallet.view |
| `POST /wallet/topups/:id/cancel` | wallet.topup |
| `PUT /wallet/alerts` `{lowBalanceBelow, creditUsePercent}` (null = off) | wallet.topup |
| `GET /invoices?kind=INVOICE\|CREDIT_NOTE&q=&from=&to=&page=` (25 a page) | wallet.view or report.view |
| `GET /invoices/:id/pdf` | wallet.view or report.view |

Only APPROVED agencies can top up. Invoices are found through their booking's `agency_id`, so an agency only
ever sees its own.

## Database (migration 0028)

- `topup_requests`: `purpose` (TOPUP/REPAYMENT), `gateway`, `merchant_reference` (unique),
  `gateway_reference`, `verified_amount`, `verified_at`, `verification_attempts`, slip fields
  (`slip_storage_key`, `slip_content_type`, `slip_file_name`, `slip_size`). Statuses add UNPAID and FAILED.
  Check: method GATEWAY ⇔ gateway and merchant reference set.
- `agency_wallet_alerts` (new).
- `gateway_settlement_lines.topup_id`.

## Not covered

- Card or bank (connectIPS) top-ups, and automatic matching of bank deposits to statements.
- Alerts by SMS or to individual users (email goes to the agency's address).
- Sub-agent wallets are in [sub-agents.md](sub-agents.md) (5.6): transfers with the parent, credit within the
  parent's limit, and the parent's share of commission.
