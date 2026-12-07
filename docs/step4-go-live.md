# Step 4 go-live checklist

What has to happen before the CMS runs the public site, its offers and its marketing email. The code is built and
tested (`apps/api/test/integration/cms-acceptance.test.ts`). Each section links to its own page for the details.

Do [Step 1](step1-go-live.md) first: hosting and email are there.

## For every capability

- [ ] **Migrations** 0020–0023 have run.
- [ ] **CMS hosting.** `CMS_JWT_SECRET` and `PUBLIC_CMS_URL` are set. In `deploy/nginx.conf`, the customer server's
      `frame-ancestors` is the CMS origin and the CMS server's `frame-src` is the customer origin.
- [ ] **Uploads.** `MEDIA_STORAGE_DIR` is on a persistent, backed-up volume (`media` in Docker Compose).
- [ ] **Browser check.** The signed-in CMS screens have been clicked through, including at phone width: coupons,
      content forms, SEO, campaigns, suppression list, users and the forced password change. They were not checked
      in a browser when built.

## Coupons and offers (4.1, 4.2)

See [coupons.md](coupons.md).

- [ ] Operations has set the limits on marketing's coupons (Operations → Coupons).
- [ ] The coupon's author and its approver are different people.
- [ ] Marketing knows a discount is capped at our margin, agency bookings can't use coupons, and codes don't stack.
- [ ] Staff resolving a flight cancellation take the coupon into account when setting the refund.
- [ ] The Offers link is added in CMS → Navigation if wanted.

## Content (4.3)

See [cms-architecture.md](cms-architecture.md).

- [ ] Terms, Privacy, Cancellation and Refund pages are reviewed by a legal adviser. The seeded text is one line
      each.
- [ ] Real contact details replace the placeholders (`01-5970000`, `support@yatrahyve.com.np`) in CMS → Footer.
- [ ] No sample or "eYatra" text remains. A database seeded before the rename still has it.
- [ ] Homepage sections, destinations, FAQs (in the right categories) and navigation links are published.
- [ ] Images used have the rights to be used.

## SEO (4.4)

- [ ] The customer site address in CMS settings is the `https://` one: canonical URLs and the sitemap use it.
- [ ] Server-rendered head tags work: `curl -s https://<site>/destinations/pokhara | grep canonical`, and the
      Content-Security-Policy header is on HTML pages.
- [ ] A host other than the shipped nginx does the same `/_seo_head` include.
- [ ] `/sitemap.xml` and `/robots.txt` are right, and the domain's owner has verified it and submitted the sitemap
      to Google Search Console and Bing Webmaster Tools.
- [ ] Staging is not indexable.

## Marketing consent and campaigns (4.5)

See [marketing.md](marketing.md).

- [ ] SPF, DKIM and DMARC are set up on the sending domain before the first campaign.
- [ ] The SMTP provider allows bulk marketing email, and `CAMPAIGN_BATCH_SIZE` and `CAMPAIGN_BATCH_SECONDS` are
      within its quota.
- [ ] The consent wording is approved. When it changes, `MARKETING_CONSENT_WORDING.version` is raised.
- [ ] Someone adds bounces and complaints to the suppression list by hand: they aren't processed.
- [ ] The team knows rotating `JWT_SECRET` breaks unsubscribe links in emails already sent.
- [ ] A test campaign to internal addresses arrives, and its unsubscribe link works.

## CMS users (4.6)

See [identity-rbac.md](identity-rbac.md#cms-roles-and-operations-46).

- [ ] Each editor, reviewer and publisher has their own account and role. The bootstrap password is removed or
      changed: it isn't forced to change.
- [ ] Accounts created in Operations → Staff get no forced password change. Ask those people to change it.
