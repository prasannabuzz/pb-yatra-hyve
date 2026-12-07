# Step 5 go-live checklist

What has to happen before real agencies use YatraHyve Business. The code is built and tested end to end
(`apps/api/test/integration/b2b-acceptance.test.ts`). Each section links to its own page for the details.

Do [Step 1](step1-go-live.md) and [Step 3](step3-go-live.md) first: payments, the ledger and finance are there.

## For every capability

- [ ] **Migrations** 0024–0029 have run.
- [ ] **Host.** The Business app has a public host name with TLS, set in `PUBLIC_BUSINESS_URL`. The host serves 404
      for the staff APIs.
- [ ] **Keys.** `AGENCY_JWT_SECRET` and `AGENCY_DATA_KEY` are set.
- [ ] **Email.** The email channel is live: applications and password resets go by email.
- [ ] **Terms.** An agency agreement covers commission, credit, deposits, refunds and handling of customers' data.
- [ ] **Staging run.** A test agency registers, is approved, tops up, books, cancels and reads its statement.

## Registration and verification (5.1)

See [agencies.md](agencies.md).

- [ ] `AGENCY_DOCS_DIR` is on a private, persistent, backed-up volume (`agency-docs` in Docker Compose).
- [ ] Agree which documents are required and who reviews applications. Operations only shows a *To review* count.
- [ ] Staff check PAN/VAT certificates themselves: there is no tax office lookup.
- [ ] Uploads aren't virus-scanned. Add a scanner, or accept the risk, before taking files at scale.

## B2B booking (5.2)

See [b2b-booking.md](b2b-booking.md).

- [ ] Buddha Air has confirmed whether agency bookings need separate agent credentials or fares.
- [ ] B2B pricing and commission rules are published.
- [ ] For gateway payments by agencies, the merchant agreements allow it and Finance has switched each gateway on
      for B2B. Otherwise agencies pay from the wallet.
- [ ] Buses are offered only once a real operator is connected (see [Step 2](step2-go-live.md)).

## Agency customers (5.3)

See [agency-customers.md](agency-customers.md).

- [ ] The privacy notice and agency agreement cover the ID and passport numbers agencies store.
- [ ] Agencies know there is no import or merging of customers.

## Agency pricing (5.4)

See [agency-pricing.md](agency-pricing.md).

- [ ] Agency markup limits are confirmed or replaced. The built-in ones (NPR 2,000 per flight passenger, NPR 500 per
      bus seat) are placeholders.
- [ ] Agencies know they collect their markup themselves, and tell their own customers about refunds: the
      traveller's refund email is not sent.

## Wallet and credit (5.5)

See [agency-wallet.md](agency-wallet.md).

- [ ] The legal view on prepaid deposits is confirmed (see [Step 1](step1-go-live.md#ledger-and-wallet-15)).
- [ ] Finance verifies bank top-ups against the statement within an agreed time.
- [ ] For online top-ups, eSewa and Khalti live credentials are in and Finance has switched them on for agencies.
- [ ] Credit limits are set per agency (maker-checker), and the 80% credit alert is confirmed or changed.
- [ ] Someone reviews agency receivables and their age.

## Sub-agents (5.6)

See [sub-agents.md](sub-agents.md).

- [ ] Confirm that sub-agents may be approved on the parent's word, with no document review.
- [ ] `AGENCY_HIERARCHY_MAX_DEPTH` is as wanted (default 1). Deeper networks are in
      [Step 7](step7-go-live.md#agency-hierarchies-75).
- [ ] Parents know they pass on temporary passwords themselves: no email is sent.

## Reports and staff (5.7)

See [agency-reports.md](agency-reports.md).

- [ ] Agencies know there are no invitation emails: they give new staff temporary passwords by hand.
- [ ] Agencies know *Sales* is YatraHyve's price to them, with their markup shown separately.
