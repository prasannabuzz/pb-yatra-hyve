# Step 7 go-live checklist

What has to happen before each Step 7 capability is used for real. The code for all of them is built and tested
end to end (`apps/api/test/integration/step7-acceptance.test.ts`), but most are off, or do nothing, until someone
switches them on, enters data or signs an agreement. Each section links to its own page for the details.

Domestic flights, buses and payment gateways are in [deployment.md](deployment.md); Step 6 suppliers are in
[supplier-activation.md](supplier-activation.md).

## For every capability

- [ ] **Keys.** `AGENCY_DATA_KEY` and `SUPPLIER_CREDENTIALS_KEY` are set in production, and different (the API
      refuses to start otherwise), and kept safe apart from the database backups. Webhook secrets and employees'
      identity documents are encrypted with `AGENCY_DATA_KEY`.
- [ ] **Jobs.** `JOBS_ENABLED=true` on exactly the instances meant to run the scheduler. Step 7 adds
      `api.housekeeping`, `analytics.retention`, `analytics.saved-reports` and `corporate.invoices`. Several
      instances are safe, because each task claims its run.
- [ ] **Email.** The email channel is live: Nepali customer emails, storefront-branded emails, approval requests,
      monthly company invoices and scheduled reports all go by email.
- [ ] **Migrations** 0037–0044 have run (`migrate` in Docker Compose), and the dev or staging database was
      checked with the same steps first.
- [ ] **Staging run.** Run the capability's own steps below once on staging with test agencies, before telling
      real agencies.
- [ ] **Permissions.** Check who holds each new permission in Operations → Roles (`market.manage`,
      `distribution.manage`, `agency.manage`, `report.view`, `corporate.invoice.issue`), and that makers and
      checkers are different people where four-eyes applies.

## Languages (7.1)

Nepali is off in production builds. See [languages.md](languages.md#switching-a-language-on).

- [ ] A Nepali reviewer has checked both site catalogues (`apps/web/src/locales/ne.json`,
      `apps/business/src/locales/ne.json`), starting with legal and payment wording, and the API's error messages
      (`apps/api/src/locales/ne.json`, 55% translated; the rest fall back to a general Nepali message).
- [ ] The reviewer has checked the Nepali email and SMS templates in Operations → Notifications. Any not yet
      reviewed are switched off (English is then sent).
- [ ] The key CMS pages have Nepali versions, or English fallback is accepted.
- [ ] `npx tsx scripts/i18n/extract.ts` shows both site catalogues at 100% for the build being released.
- [ ] Build with `SITE_LANGUAGES=en,ne` and set the same value in `apps/api/.env`.
- [ ] Dates in Nepali: check in the browsers customers use. Browsers without Nepali locale data show dates in
      English; current Chrome, Edge, Firefox and Safari have it.

## Markets and display currencies (7.2)

Only Nepal is on. See [markets.md](markets.md).

- [ ] For each market to switch on, Finance has set a rate (maker-checker) for each of its display currencies;
      a currency without a rate shows rupees only.
- [ ] Its legal pages (terms, privacy, refunds) exist in the CMS, and the market's legal page paths point at them.
- [ ] Its payment methods are chosen and each is live in Operations → Payment methods. Visitors in the market
      are offered only those; any other gateway is refused.
- [ ] Charges stay in rupees. Charging in a foreign currency needs an international acquirer and Nepal Rastra
      Bank's rules; it is not built.

## Public booking API and webhooks (7.3)

See [public-api.md](public-api.md).

- [ ] `PUBLIC_API_URL` is the public origin; agencies are given `PUBLIC_API_URL/api/v1` and the OpenAPI document
      at `/api/v1/openapi.json`.
- [ ] `TRUST_PROXY=true`, and if another load balancer sits in front of nginx, it passes the client address, so IP
      allowlists see the real caller.
- [ ] Rate limits are per instance (in memory). With several API instances, either accept a higher effective limit
      or add a shared store first.
- [ ] Each integrating agency has tested in the sandbox (`yh_test_` keys) on **staging**: sandbox payments are
      real wallet entries on the deployment they run on.
- [ ] Webhook receivers verify `yatrahyve-signature` (HMAC-SHA256 of `t.body`) and reject old timestamps.
- [ ] Operations knows how to suspend a client (Operations → API clients) and that agencies can't lift a
      suspension.

## Supplier distribution (7.4)

Nothing to configure. See [distribution.md](distribution.md).

- [ ] A signed distribution agreement with each distributor agency, with its margins per product.
- [ ] The agreement is entered in Operations → Distribution by one person and activated by another.
- [ ] Tours and managed rental fleets to be distributed are published with real departures and vehicles, and any
      allotments are set with their release periods.
- [ ] The distributor's wallet or credit limit covers the net rates: distributor bookings are paid from the wallet
      or within credit, like any agency booking.
- [ ] Finance knows that cancellation charges kept on distributor bookings aren't in the sales report's margin.

## Agency hierarchies (7.5)

See [agency-hierarchies.md](agency-hierarchies.md).

- [ ] `AGENCY_HIERARCHY_MAX_DEPTH` is the depth wanted for agencies outside any group (default 1).
- [ ] Agency groups with deeper networks (up to 5 levels) are created in Operations → Agency groups, and the
      parent agencies are put in them.
- [ ] Branch-wide pricing rules, if any, are published and marked for the branch.
- [ ] Parent agencies have set their sub-agents' permissions or templates, and their branch markups within their
      own limits.
- [ ] Moving a sub-agent is a single Operations action with no second approval: agree who may do it.

## White-label storefronts (7.6)

See [deployment.md](deployment.md#white-label-storefronts-76) and [storefronts.md](storefronts.md).

- [ ] `STOREFRONT_BASE_DOMAIN` is set (e.g. `shops.yatrahyve.com`).
- [ ] Wildcard DNS for `*.<base domain>` points at the customer host's TLS proxy.
- [ ] A wildcard certificate covers the subdomains; certificates on demand are set up for agencies' own domains,
      asking `/api/storefronts/domain-check` first.
- [ ] Every proxy keeps the original `Host` header.
- [ ] Each storefront has been reviewed in Operations → Storefronts: name, branding, contact details, licence
      number, pages and products. There is no preview before approval and no re-review of later edits, so agree how
      often live storefronts are checked.
- [ ] Each agency's own domain is verified (TXT record) before its CNAME goes live.
- [ ] Customers of storefronts get YatraHyve's terms and pay YatraHyve. Check the storefront footer's operator
      and platform wording with the legal team.

## Corporate travel (7.7)

Nothing to configure. See [corporate-travel.md](corporate-travel.md).

- [ ] A company agreement covering payment terms, credit and the monthly invoice.
- [ ] The company account is created (Operations, or by an agency as a sub-account) and approved, with its users:
      a travel manager, bookers and Travel Approvers.
- [ ] Company set-up is done: departments with approvers, cost centres, purposes, a default travel policy and the
      approval levels.
- [ ] Employees are entered, with identity documents where needed (encrypted). There is no CSV import.
- [ ] Bookers know approval must come before the fare hold runs out: nothing extends a hold while a trip waits.
- [ ] The `corporate.invoices` task runs (jobs on), and Finance has checked the first month's invoice against the
      bookings' tax invoices.

## Analytics (7.8)

See [deployment.md](deployment.md#analytics-78) and [analytics.md](analytics.md).

- [ ] The privacy notice describes anonymous usage measurement, *Privacy choices* in the footer, Global Privacy
      Control and Do Not Track being honoured, and the retention period.
- [ ] `ANALYTICS_RETENTION_DAYS` matches the privacy notice (default 395 days).
- [ ] Proxies pass `X-YatraHyve-Visit`, `Sec-GPC` and `DNT` through; without the visit header nothing is recorded.
- [ ] Customers' marketing consent is collected as before: signed-in customers without it are never measured.
- [ ] Saved reports' recipients are checked when each email goes out. Agree which staff receive scheduled reports.
- [ ] At high volume, funnel queries scan the period's events. Watch their time; a daily roll-up isn't built.
