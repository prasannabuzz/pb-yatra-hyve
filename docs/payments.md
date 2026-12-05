# Payments

Milestone 1.7. Spec §7 (payments), step-0 items for Fonepay, connectIPS, bank transfer and the agency wallet.

## Methods

Every way to pay is a **method**. All of them implement `IPaymentGateway`
(`apps/api/src/integrations/payments/`), so the booking and payment services don't know which one is used.

| Method | Code | Kind | Status | Channels |
|---|---|---|---|---|
| eSewa | `esewa` | gateway (redirect / form) | Live when credentials are set (1.0) | B2C, B2B (5.2) |
| Khalti | `khalti` | gateway (redirect) | Live when credentials are set (1.0) | B2C, B2B (5.2) |
| Fonepay | `fonepay` | gateway (redirect) | **Built from the published spec, not certified** on the Fonepay sandbox. Off by default | B2C, B2B (5.2) |
| connectIPS | `connectips` | gateway (form POST) | **Built from the published spec, not certified** on connectIPS UAT. Off by default | B2C, B2B (5.2) |
| Bank transfer | `bank_transfer` | manual; finance confirms | Off until account details are entered | B2C |
| Agency wallet | `wallet` | instant debit | On | B2B |
| Test payment | `dev` | simulated | Development only; refused in production. Its checkout page may post back to the Web and Business origins (`form-action`) | B2C, B2B (5.2), wallet top-ups (5.5) |

`PAYMENT_METHOD_INFO` in `packages/shared/src/payments.ts` lists them with a one-line description that
Operations shows.

## When a method is offered

A method is offered for a booking only when **all** of these hold:

1. **Switched on for the booking's channel** (B2C or B2B) in Operations → Payment methods
   (`payment_gateway_configs`, one row per method × channel).
2. **Configured on this server:** listed in `PAYMENT_GATEWAYS` and its credentials are present and readable.
   Bank transfer also needs account details.
3. **The booking fits its limits:**
   - minimum and maximum amount;
   - *time left on the seat hold*: bank transfer defaults to 4 hours, so finance has time to confirm before
     the airline releases the seat;
   - wallet: balance plus credit limit covers the total.

`GET /api/bookings/:ref/payment-methods` returns every live method with `available` and, when it is not
available, a `reason` in plain words. The booking page greys out unavailable methods and shows the reason.
`POST /api/bookings/:ref/payments` re-checks all of this, so a stale page can't use a blocked method.

Missing settings rows are created at boot (`syncPaymentMethods`). Existing rows are never changed. Defaults:
eSewa, Khalti and the test gateway on; Fonepay and connectIPS off; bank transfer off with a 240-minute hold
requirement; wallet on for B2B. The B2B rows of the online gateways (5.2) start **off**: Finance switches
each on for agencies. A gateway return for an agency booking goes back to YatraHyve Business, not the
customer site ([b2b-booking.md](b2b-booking.md)).

Settings edits are versioned (a stale edit is refused with 409) and audited as `payment.method.update`. Bank
transfer can't be switched on without account details, and the test gateway can't be switched on in production.

## Fonepay (not certified)

- Redirect to `{base}/api/merchantRequest` with `PID, MD=P, PRN, AMT, CRN=NPR, DT (MM/DD/YYYY, Nepal time),
  R1, R2, RU, DV`. `DV` is the hex HMAC-SHA512 of the comma-joined values, keyed with the secret.
- The return is accepted only if its `DV` (over `PRN,PID,PS,RC,UID,BC,INI,P_AMT,R_AMT`) is valid. The
  payment is then verified server-to-server with `verificationMerchant`, which returns XML. We store
  `UID|BC` as the gateway reference.
- `FONEPAY_ENV=dev` uses `dev-clientapi.fonepay.com`, and `live` uses `clientapi.fonepay.com`.
- **Limitation:** Fonepay's verification needs the `UID` and `BC` from the return. If a payer pays but never
  comes back to our site, reconciliation can't verify that payment automatically. Finance resolves it from
  the Fonepay merchant portal.

## connectIPS (not certified)

- Form POST to the connectIPS login page. `TXNAMT` is in **paisa**. `TOKEN` is the RSA-SHA256 signature
  (base64) of `MERCHANTID=…,APPID=…,APPNAME=…,TXNID=…,TXNDATE=…,TXNCRNCY=NPR,TXNAMT=…,REFERENCEID=…,REMARKS=…,PARTICULARS=…,TOKEN=TOKEN`.
- Verification POSTs to `validatetxn` with basic auth (`APP_ID:APP_PASSWORD`) and a signed token over
  `MERCHANTID,APPID,REFERENCEID,TXNAMT`. `SUCCESS` and `FAILED` are final; anything else stays pending and
  reconciliation asks again.
- connectIPS returns to one fixed URL per merchant. Register
  **`https://<api-host>/api/payments/callback/connectips`** as both the success and failure URL. That route reads
  `TXNID` and forwards to the normal per-payment callback.
- `CONNECTIPS_PRIVATE_KEY` is the merchant's PEM private key, or the PEM base64-encoded on one line. An
  unreadable key leaves the method *not connected*; it never breaks startup.

## Bank transfer

```
customer chooses bank transfer ──► payment PENDING, booking PAYMENT_PENDING
        │                           page shows account details + reference for the remarks
        ▼
customer reports the transfer (bank reference, date) ──► Operations → Bank transfers
        │
        ├─ finance confirms (amount ≥ due) ──► payment SUCCESS ──► ticketing (same path as gateways)
        ├─ finance rejects ──► payment FAILED; customer can pay another way
        │      └─ money did arrive? enter it ──► payment REFUNDED, refund queued for that amount
        └─ seat hold ends first ──► payment CANCELLED by hold expiry
               └─ money arrives later ──► finance "records & refunds": full refund queued
```

- **One bank reference, one payment.** References are unique per method, so the same receipt can't be
  claimed twice (409).
- Once a transfer is reported, choosing another method is refused (409) so the customer doesn't pay twice.
- A short amount can't be confirmed. Reject it and enter what arrived, so it is refunded.
- Re-verification never settles a bank transfer; only finance does.
- The money lands in the ledger's `BANK` account, not a gateway clearing account.
- Operations → Bank transfers has tabs for *Waiting*, *Hold ended* (reported, but the hold ran out),
  *Confirmed*, *Rejected* and *Refunded*. The dashboard and the bell show how many reported transfers are waiting.
- Confirm and reject are audited (`payment.bank.confirm`, `payment.bank.reject`). Permission:
  `payment.bank.verify` (Finance Manager, Finance Executive).

Airline holds on the Buddha Air stub last 15 minutes, so bank transfer is shown as unavailable there (the hold
requirement isn't met). Lower *Time left on seat hold* only if finance can really confirm that fast.

## Agency wallet

`POST /api/b2b/bookings/:ref/pay {"method":"wallet"}` (Business portal session, `b2b.booking.create`, own
agency's bookings only). In one transaction it:

1. checks the method and that balance plus credit limit covers the total;
2. posts `WALLET_BOOKING_DEBIT` (Dr agency wallet, Cr customer funds);
3. inserts a `SUCCESS` payment whose gateway reference is the journal reference;
4. moves the booking to `PAYMENT_SUCCESS` (ticketing follows) and emails the agency.

No `PAYMENT_CAPTURED` journal is posted for wallet payments: the debit already moved the money. A refund of a
wallet payment is paid back to the wallet (`WALLET_REFUND_CREDIT`) instead of through a gateway.

## Ledger

| Method | Debit on capture |
|---|---|
| eSewa, Khalti, Fonepay, connectIPS, test | `GATEWAY_CLEARING:<code>` |
| Bank transfer | `BANK` |
| Wallet | *(no capture; `WALLET_BOOKING_DEBIT` instead)* |

See [ledger.md](ledger.md).

## API

| Method & path | Who |
|---|---|
| `GET /api/meta` → `paymentMethods` (live B2C methods, in order) | Public |
| `GET /api/bookings/:ref/payment-methods` | Booking owner |
| `POST /api/bookings/:ref/payments {gateway}`: initiation `redirect`, `form` or `instructions` | Booking owner |
| `POST /api/bookings/:ref/payments/:paymentId/bank-deposit {bankReference, depositDate?, note?}` | Booking owner |
| `GET /api/payments/callback/:gateway?…` (gateways with one fixed return URL) | Gateway |
| `GET /api/payments/callback/:gateway/:mref` also completes agency wallet top-ups (`TU…` references, 5.5): see [agency-wallet.md](agency-wallet.md#online-esewa-khalti) | Gateway |
| `GET /api/b2b/bookings/:ref/payment-methods` | Agency, `b2b.booking.view` |
| `POST /api/b2b/bookings/:ref/pay {method:"wallet"}` | Agency, `b2b.booking.create` |
| `GET /api/admin/payment-methods` | `payment.view` or `payment.config.manage` |
| `PUT /api/admin/payment-methods/:id {enabled, sortOrder, label, minAmount, maxAmount, minHoldMinutes, instructions, version}` | `payment.config.manage` |
| `GET /api/admin/bank-transfers?status=OPEN\|LATE\|SUCCESS\|FAILED\|CANCELLED\|REFUNDED` | `payment.view` or `payment.bank.verify` |
| `POST /api/admin/bank-transfers/:paymentId/confirm {amountReceived, bankReference}` | `payment.bank.verify` |
| `POST /api/admin/bank-transfers/:paymentId/reject {reason, receivedAmount?, bankReference?}` | `payment.bank.verify` |

## Configuration

| Env | Meaning |
|---|---|
| `PAYMENT_GATEWAYS` | Gateways this server registers (default `esewa,khalti,fonepay,connectips`). Bank transfer and wallet are always registered |
| `FONEPAY_ENV` (`dev`\|`live`), `FONEPAY_MERCHANT_CODE`, `FONEPAY_SECRET_KEY` | Fonepay |
| `CONNECTIPS_ENV` (`uat`\|`live`), `CONNECTIPS_MERCHANT_ID`, `CONNECTIPS_APP_ID`, `CONNECTIPS_APP_NAME`, `CONNECTIPS_APP_PASSWORD`, `CONNECTIPS_PRIVATE_KEY` | connectIPS |

Credentials only make a method *connectable*. It is offered once it's also switched on in Operations.

## Not built yet

- Sandbox certification of Fonepay and connectIPS (needs merchant accounts).
- Topping up the agency wallet by gateway (card or wallet app). Since 5.2 agencies can pay a *booking* by gateway once Finance switches one on for B2B; wallet top-ups are still by bank transfer or cash (5.5).
- Partial payments, and automatic bank statement import for matching transfers.


## Refunds and reconciliation (3.5)

Every refund now waits for a finance manager's approval before it can be paid out, and payments are
reconciled against the ledger and gateway settlement files. See [finance.md](finance.md).
