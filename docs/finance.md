# Finance operations (3.5)

Refunds, payment reconciliation, gateway settlements, supplier payables, agency receivables and invoices.
Everything here sits on the double-entry ledger ([ledger.md](ledger.md)). Nothing is pulled from a payment
gateway or sent to a bank or IRD automatically: settlements come from the statement files gateways send, and
refunds and supplier payments are made in the gateway or bank portal, then recorded here.

Operations screens: **Finance → Refunds**, **Reconciliation**, **Payables & receivables** and **Invoices**.
Booking detail also lists a booking's invoices for staff with `finance.ledger.view`.

## Refunds: one workflow for every product

```
requested ──(finance manager approves, may lower the amount)──► approved, to pay ──(refund paid at the gateway, reference recorded)──► paid
    │
    └──(rejected, with a reason)──► rejected: the booking goes back to the status it had before the refund
```

| Status (DB) | Label | Ledger |
| --- | --- | --- |
| `REQUESTED` | To approve | nothing yet |
| `PENDING` | Approved, to pay | `REFUND_QUEUED` posted at approval |
| `PROCESSED` | Paid | `REFUND_PAID` (or `WALLET_REFUND_CREDIT` for wallet payments) |
| `REJECTED` | Rejected | nothing |

- **Every refund starts `REQUESTED`.** This covers flights and buses, refunds started by staff
  (`start-refund`, approved cancellations), customer self-cancellation and system ones (a duplicate payment,
  a bus operator cancellation, a late bank transfer).
- **Approve or reject:** needs `refund.approve` (Finance Manager by default). A staff member can't decide
  a refund they started.
  - The approved amount may be lower than requested, to keep a cancellation fee. It can never exceed what
    was requested, or what was captured less any other approved refunds on that payment.
- **Rejecting** needs a reason of at least 5 characters. If no other refund is open, the booking returns from
  `REFUND_PENDING` to the status it had before (`CANCELLED`, `TICKETING_FAILED` or `EXPIRED`).
- **Paying** needs `refund.process`. It only works on an approved refund (a requested one gives 409). The
  `refund.process` maker-checker policy still applies: with it on, a second person confirms the payout in
  Approvals.
- **Customers** get the refund message (`REFUND_UPDATE`, approved stage) when it is approved, not when it is requested. The
  web refund tracker shows *Checking your refund* while it is requested.
- **Messaging the customer (3.6):** the refund drawer lists the support requests about the refund and has
  *Message the customer*, which opens a support request linked to it and emails the customer. It is
  highlighted after a rejection. Needs `support.ticket.manage`. See [support.md](support.md).
- **History:** every step is written to `refund_events` (append-only): REQUESTED, APPROVED, REJECTED, PAID,
  with the amount, note and actor. The migration back-filled events for refunds made before 3.5.

## Reconciliation

`GET /api/admin/finance/reconciliation?from=&to=` (Nepal dates; the default is the last 30 days) returns:

- **Monitor (last 24 hours)**, by gateway: payments started, paid, failed and pending, the success rate, the
  amount collected, and how many are stuck (pending longer than `PAYMENT_STUCK_MINUTES`, default 30).
- **Gateways against the ledger**, for the period:
  - captured payments against their `PAYMENT_CAPTURED` journals;
  - refunds paid against their `REFUND_PAID` journals;
  - the amount settled by posted settlements, and the clearing account balance;
  - what is still unsettled;
  - the difference, which is 0 when the ledger agrees.
- **Exceptions:**

| Kind | Meaning |
| --- | --- |
| `CAPTURE_NOT_POSTED` | A successful payment has no `PAYMENT_CAPTURED` journal. |
| `CAPTURE_AMOUNT_DIFFERS` | The journal amount isn't the verified amount. |
| `REFUND_NOT_POSTED` | A paid refund has no `REFUND_PAID` journal. |
| `STUCK_PENDING` | A payment from the last 7 days is still pending after `PAYMENT_STUCK_MINUTES`. Bank transfers and wallet payments are excluded. |
| `NOT_SETTLED` | Paid more than `GATEWAY_SETTLE_DAYS` (default 3) ago, and no posted settlement line includes it, whatever the period. |

The hourly ledger check still posts any missing booking journals. This view shows what it couldn't fix.

## Gateway settlements

A gateway pays what it collected, less its fees, into our bank. Finance imports the gateway's settlement
statement (CSV) and posts it:

1. **Import** (`finance.settlement.manage`). Enter the gateway, the date the money reached the bank, the bank
   reference and the CSV. The file is read in the browser for a preview, then sent as text (up to about
   1.9 MB, 5,000 rows). Each row is matched:
   - a positive amount is matched to a payment by merchant reference, or by the gateway's reference;
     an agency's online wallet top-up (5.5) matches the same way and shows as an **agency top-up** line
     (`kind: TOPUP`);
   - a negative amount is matched to a paid refund by its gateway refund reference;
   - each line gets a result: `MATCHED`, `AMOUNT_MISMATCH`, `NOT_FOUND`, `ALREADY_SETTLED` (in another posted
     settlement) or `DUPLICATE` (twice in this file).

   The import is saved as a **DRAFT**. Each gateway and bank reference can be used once, except by a
   discarded import.
2. **Post** (`finance.settlement.manage`). This must be someone other than the importer, and every line must
   be `MATCHED`. It posts `GATEWAY_SETTLEMENT`: Dr `BANK` net, Dr `GATEWAY_FEES` fees, Cr
   `GATEWAY_CLEARING:<gw>` gross.
3. **Discard** a draft, with a reason, to import a corrected file.

Recognised column names (case and spaces ignored):

| Field | Columns |
| --- | --- |
| merchant reference | `merchant_reference`, `transaction_uuid`, `purchase_order_id`, `order_id`, `product_id`, `merchant_txn_id` |
| gateway reference | `gateway_reference`, `ref_id`, `refid`, `pidx`, `transaction_id`, `txn_id`, `reference` |
| amount (required) | `amount`, `total_amount`, `gross_amount`, `txn_amount` |
| fee (optional) | `fee`, `fees`, `commission`, `service_charge`, `charge` |

Amounts may have thousands separators and an `NPR`/`Rs` prefix.

**These names have not been checked against real eSewa, Khalti or Fonepay exports.** Check the preview
before importing.

The database stops lines and posted settlements from being edited: settlement lines are append-only; a
settlement can't be deleted and can only change while it is a DRAFT; and its totals and reference never
change.

## Supplier payables

The `SUPPLIER_PAYABLE:<code>` account grows with each ticket issued (net fare) and falls when we pay.

- **List:** for each supplier, what we owe now (negative means paid ahead, a deposit), issued and paid in the
  last 30 days, the last payment, the terms recorded in supplier management, and payments waiting for approval.
- **Statement:** a supplier statement for a period, with CSV.
- **Record a payment** (`finance.supplier.pay`, maker-checker `finance.supplier.pay`, on by default):
  - give the amount, bank reference, date paid and an optional note;
  - it posts `SUPPLIER_PAYMENT`: Dr supplier payable, Cr `BANK`;
  - each (supplier, bank reference) can be recorded once, so a retry gives 409.
- **Suppliers paid in foreign currency (6.1):** the list shows what is owed in their currency and the booked
  rate; a payment needs the amount in both currencies, and the difference from the booked rate goes to
  `FX_GAIN_LOSS`. See [products-and-fx.md](products-and-fx.md).

## Agency receivables

Agencies on credit owe us whatever their wallet is below zero. For each agency, the list shows what it owes,
its credit limit and how much of it is used, when the wallet last went below zero, the days owing, an aging
bucket (0–15, 16–30, 31–60, 61+ days) and the last approved top-up.

## Invoices and credit notes

- **One tax invoice per ticketed booking**, issued when the booking is ticketed (`syncBookingLedgerSafe`).
  The hourly check issues any that are missing. Only bookings first ticketed after migration 0017 get one;
  the `START` row in `invoice_sequences` marks when invoicing began.
- **Lines:**
  - the fare collected for the supplier (net fare, exempt on our invoice);
  - YatraHyve's charges (total − net fare), VAT-inclusive, at `INVOICE_VAT_PERCENT` (default 13).
    With a coupon (4.1) the line says so ("after coupon CODE (NPR x off)"); its amount is what the customer
    actually paid us, since a coupon only ever comes off our charges ([coupons.md](coupons.md)).
- **VAT needs a PAN:** with no `COMPANY_PAN` set, the VAT rate is 0 and the page shows a warning.
- **Credit notes:** one for each refund paid from the payment that bought the ticket. It refunds the
  supplier's part first, then our charges. Amounts are stored negative and point to the original invoice.
- **Numbers** have no gaps within each series and fiscal year: `YH/2026-27/000001` for invoices and
  `YH-CN/2026-27/000001` for credit notes. The fiscal year starts on `FISCAL_YEAR_START` (default `07-16`,
  roughly 1 Shrawan) and uses AD labels.
- **Seller:** `COMPANY_LEGAL_NAME`, `COMPANY_PAN` and `COMPANY_ADDRESS`. **Buyer:** the agency's legal
  name and PAN for B2B bookings, otherwise the contact name and email.
- **Invoices can't be changed:** an `invoices_immutable` trigger stops any update or delete. Check
  constraints require total = supplier + service and service = taxable + VAT.
- **Sales register:** `GET /invoices/register.csv`. Cells that could be read as spreadsheet formulas are
  made safe.

## Configuration

| Variable | Default | |
| --- | --- | --- |
| `COMPANY_LEGAL_NAME` | `YatraHyve` | Seller on invoices |
| `COMPANY_PAN` | unset | 9 digits. Without it, invoices carry no VAT. |
| `COMPANY_ADDRESS` | unset | |
| `INVOICE_VAT_PERCENT` | `13` | Applied only when `COMPANY_PAN` is set |
| `FISCAL_YEAR_START` | `07-16` | MM-DD |
| `PAYMENT_STUCK_MINUTES` | `30` | Reconciliation |
| `GATEWAY_SETTLE_DAYS` | `3` | Reconciliation |

## Permissions

| Permission | Default roles |
| --- | --- |
| `refund.approve` (sensitive) | Finance Manager |
| `refund.process` | Finance Manager, Finance Executive |
| `finance.settlement.manage` (sensitive) | Finance Manager, Finance Executive |
| `finance.supplier.pay` (sensitive, maker-checker) | Finance Manager, Finance Executive |
| `finance.fx.manage` (sensitive, maker-checker `finance.fx.set`) | Finance Manager: set exchange rates (6.1) |
| `finance.ledger.view` | Payables, receivables, invoices, settlements, exchange rates (read) |
| `payment.view` | Refund list, reconciliation |

At boot, `syncRbac` grants each new permission once to the built-in roles that list it.

## API

Under `/api/admin`:

| Method & path | Permission |
| --- | --- |
| `GET /refunds?status=&q=&page=&pageSize=` → `{total, refunds, counts}` | payment.view |
| `GET /refunds/:id` | payment.view |
| `POST /refunds/:id/approve` `{amount?, note?}` | refund.approve |
| `POST /refunds/:id/reject` `{reason}` | refund.approve |
| `POST /refunds/:id/process` `{gatewayReference, note?}` | refund.process (maker-checker) |
| `GET /finance/reconciliation?from=&to=` | finance.ledger.view or payment.view |
| `GET /finance/settlements?gateway=&status=`, `GET /finance/settlements/:id` | ledger.view or settlement.manage |
| `POST /finance/settlements` `{gateway, settlementDate, bankReference, csv, note?}` | settlement.manage |
| `POST /finance/settlements/:id/post`, `/discard` `{reason}` | settlement.manage |
| `GET /finance/payables`, `GET /finance/payables/:code/statement[?format=csv]` | ledger.view |
| `POST /finance/payables/:code/payments` `{amount, bankReference, paidOn, note?}` | supplier.pay (maker-checker) |
| `GET /finance/receivables` | ledger.view |
| `GET /finance/invoices?from=&to=&kind=&q=&page=`, `GET /finance/invoices/:id` | ledger.view |
| `GET /finance/invoices/register.csv` | ledger.view |

`GET /dashboard` adds `totals.refundsToApprove`. Every write is audited.

## Not covered yet

- **No live gateway APIs:** gateway refund and settlement APIs aren't used. Refunds are paid in the merchant
  portal, and settlements are imported as files.
- **CSV columns unverified:** the column mapping hasn't been checked against real gateway exports.
- **No IRD link:** there is no CBMS/IRD real-time invoice sync, and no Bikram Sambat dates or fiscal-year
  labels.
- **No invoice PDFs:** customers and agencies can't download invoices yet.
- **No rejection message:** customers aren't told when a refund is rejected. Support explains.
- **No supplier recovery:** refunds on issued tickets aren't recovered from the supplier
  (`CANCELLATION_SUSPENSE` keeps growing).
- **No automatic run:** there is no supplier payment run or bank file. Each payment is recorded on its own.
