# Step 1 go-live checklist

What has to happen before the platform foundations (identity, booking core, suppliers, pricing, ledger,
notifications and payments) are used for real. The code is built and tested, but nothing sells until someone
deploys it, enters credentials and rules, and certifies the airline and the gateways. Each section links to its own
page for the details.

Do this list first: the checklists for Steps [2](step2-go-live.md), [3](step3-go-live.md),
[4](step4-go-live.md), [5](step5-go-live.md), [6](step6-go-live.md) and [7](step7-go-live.md) build on it. The
full table of what to obtain, with env vars, is in [deployment.md](deployment.md#1-what-must-be-obtained-before-go-live).

## For every capability

- [ ] **Production config.** `NODE_ENV=production` with a PostgreSQL `DATABASE_URL`, `COOKIE_SECURE=true`,
      `RATE_LIMIT_ENABLED=true`, `DEV_PAYMENT_GATEWAY_ENABLED=false` and `BUDDHA_AIR_ENV` not `stub`.
- [ ] **Secrets.** `JWT_SECRET`, `ADMIN_JWT_SECRET`, `CMS_JWT_SECRET` and `AGENCY_JWT_SECRET` are set and all
      different.
- [ ] **Keys.** `SUPPLIER_CREDENTIALS_KEY` and `AGENCY_DATA_KEY` (`openssl rand -hex 32` each) are set, different,
      and kept safe apart from the database backups.
- [ ] **Hosts.** TLS is in front, and `PUBLIC_WEB_URL`, `PUBLIC_API_URL`, `PUBLIC_ADMIN_URL`, `PUBLIC_CMS_URL` and
      `PUBLIC_BUSINESS_URL` are the public HTTPS origins. The Operations host is limited by VPN or IP allow-list.
- [ ] **Docker build.** The images have been built and run once in CI or staging. They had not been built when they
      were written.
- [ ] **Database.** Managed PostgreSQL with point-in-time backups, a tested restore, and migrations 0000–0010 run
      (`migrate` in Docker Compose).
- [ ] **Jobs.** `JOBS_ENABLED=true` on at least one instance, or retries, reconciliation, the ledger check,
      reminders and housekeeping never run.
- [ ] **Monitoring.** Logs are collected, `/api/health` is watched, and there are alerts as listed in
      [deployment.md](deployment.md#7-monitoring), including `LEDGER CHECK FAILED`.
- [ ] **Tests.** `npm test`, `npm run typecheck` and `npm run build` pass on the release.

## Identity and roles (1.1)

See [identity-rbac.md](identity-rbac.md).

- [ ] The first Super Admin is created with `ADMIN_BOOTSTRAP_*` and the seed command, then the bootstrap password
      is removed from the env file.
- [ ] Each person has their own account with the narrowest role that does their job. At least two people can act as
      maker and checker for each approval.
- [ ] The approval policies in Operations → Roles & permissions are reviewed and agreed.
- [ ] On a database upgraded from before 3.1, add the permissions that weren't back-filled to the roles that need
      them: `pricing.view`, `finance.topup.verify`, `notification.view`, `notification.manage`,
      `payment.config.manage`, `payment.bank.verify` and the support permissions. A new install has them.
- [ ] Decide whether supplier credentials need two-person control. They don't have it today.
- [ ] Decide whether to rename the `ey_` cookies. After launch, renaming signs everyone out.

## Booking core and suppliers (1.2, 1.3)

See [booking-workflow.md](booking-workflow.md), [suppliers.md](suppliers.md) and
[buddha-air-api-analysis.md](buddha-air-api-analysis.md).

- [ ] The Buddha Air agreement, base URLs and API credentials are in hand, and the credentials are entered in
      Operations → Suppliers or env.
- [ ] The open questions in *Gaps and ambiguities* are answered, including the `X-SIGNATURE` header.
- [ ] The [sandbox certification checklist](deployment.md#2-sandbox-certification-checklist) has passed, and the
      mapper has been checked against real responses.
- [ ] `BUDDHA_AIR_ENV=production` with production credentials, and the agency balance with Buddha Air is topped up.
      Someone watches that balance.
- [ ] Buddha Air's rate limit is confirmed and set in Operations (default 300 a minute). Limits are per instance.
- [ ] The team knows cancellations have no airline API: they are processed with Buddha Air and recorded by hand
      ([runbook](deployment.md#8-operational-runbook)).

## Pricing (1.4)

See [pricing.md](pricing.md).

- [ ] An accountant has confirmed the VAT treatment of our markup and service fee.
- [ ] Buddha Air's commission cap is confirmed before any commission rule is created.
- [ ] Markup, fee and commission rules are published for each product and channel being sold (maker-checker).

## Ledger and wallet (1.5)

See [ledger.md](ledger.md).

- [ ] A legal adviser has confirmed that prepaid agency deposits stay outside Nepal Rastra Bank's payment-service
      licensing.
- [ ] Finance has read access to the bank account agencies deposit into.
- [ ] The ledger check runs and reports balanced, and someone is told when it fails.

## Notifications and jobs (1.6)

See [notifications.md](notifications.md).

- [ ] SMTP is configured (`SMTP_*`), with the real sender in `SMTP_FROM` and SPF, DKIM and DMARC on its domain.
- [ ] The email templates are read through in Operations → Notifications, and a real message arrives.
- [ ] SMS, push and WhatsApp have no provider, so those messages are skipped. Accept this, or choose one (SMS
      sender IDs need NTA registration) and build its sender.
- [ ] Email bounces aren't processed: someone checks the provider's reports.

## Payments (1.7)

See [payments.md](payments.md).

- [ ] Live merchant credentials for each gateway to be offered (eSewa, Khalti, Fonepay, connectIPS), with each
      `*_ENV` set to live or production.
- [ ] Each gateway has completed a sandbox payment. Fonepay and connectIPS are built from their specifications and
      are not certified. The connectIPS return URL is registered.
- [ ] Each method is switched on per channel in Operations → Payment methods.
- [ ] If bank transfer is offered, the company's account details are entered, and its hold-time rule suits short
      airline holds.
- [ ] Finance knows that Fonepay payers who never return, and bank transfers, are matched by hand.
- [ ] One real payment and refund per gateway has been made after switching to live.
