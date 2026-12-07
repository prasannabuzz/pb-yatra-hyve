# Step 3 go-live checklist

What has to happen before staff run the business from Operations. The code is built and tested end to end
(`apps/api/test/integration/operations-acceptance.test.ts`). Each section links to its own page for the details.

Do [Step 1](step1-go-live.md) first: hosting, staff accounts and roles are there.

## For every capability

- [ ] **Migrations** 0014–0019 have run.
- [ ] **Access.** The Operations host is behind a VPN or IP allow-list, and each person's role is checked against
      what they do.
- [ ] **Training.** Each team has run its own tasks on staging with its own accounts, including a refund from
      request to payout.

## Booking operations (3.1)

See [booking-operations.md](booking-operations.md).

- [ ] Agree who works the cancellation queue and the *Needs attention* tile, and how often.
- [ ] For operators and airlines without an online cancel, staff know to cancel with them first, then record the
      outcome.

## Dashboard and reports (3.2)

See [reporting.md](reporting.md).

- [ ] Managers know figures are on a booked basis, not by travel or payment date.
- [ ] Check one day's totals against the bank and gateway statements.

## Customer management (3.3)

See [customer-management.md](customer-management.md).

- [ ] Agree who may deactivate an account. The customer isn't emailed, so say who tells them.
- [ ] Staff know deactivation is not a block list: the person can still book as a guest.

## Supplier management (3.4)

See [supplier-management.md](supplier-management.md).

- [ ] Each live supplier has its profile, contacts, agreement, commission and settlement terms entered.
- [ ] Verification documents are kept elsewhere: Operations stores only a note of what was checked.
- [ ] Agree who may pause a route or suspend a supplier. A pause applies to every channel and lasts until resumed.
- [ ] Pricing rules flagged as passing on more commission than agreed are reviewed. They are not blocked.

## Finance (3.5)

See [finance.md](finance.md).

- [ ] `COMPANY_LEGAL_NAME`, `COMPANY_PAN` and `COMPANY_ADDRESS` are set, after an accountant has confirmed the VAT
      treatment. Without the PAN, invoices carry no VAT. Invoices can't be changed once issued.
- [ ] `FISCAL_YEAR_START` and `INVOICE_VAT_PERCENT` are right for the year. Invoice numbers use AD year labels and
      there is no IRD (CBMS) sync: confirm this is acceptable.
- [ ] The settlement CSV mapping is checked against a real export from each gateway, using the import preview.
- [ ] Refund approver and payer, settlement importer and poster, and supplier payment maker and checker are
      different people.
- [ ] Finance knows refunds and supplier payments are made in the gateway or bank portal, then recorded here.
- [ ] Agree how refunds on issued tickets are recovered from suppliers, which the system doesn't do, and who reviews
      the cancellation suspense account.
- [ ] Agree who tells a customer their refund was rejected: no message is sent.

## Support desk (3.6)

See [support.md](support.md).

- [ ] SLA targets and priorities are set. They run in calendar time, with no business hours or holidays, so staff
      the desk or set targets to match.
- [ ] Jobs run, so breaches, escalation and auto-close are checked (`SUPPORT_SLA_INTERVAL_SECONDS`).
- [ ] Agree who watches escalations: staff get no email.

## Audit trail (3.7)

See [audit.md](audit.md).

- [ ] Decide who holds `audit.view` (Super Admin only by default) and who reviews the log, and how often.
- [ ] The audit table is never purged: include it in database sizing.
