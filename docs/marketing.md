# Marketing consent and email campaigns (4.5)

Customers get marketing email only if they ask for it, can stop it in one click, and staff can't override
them. Campaigns are written in the CMS, approved by a second person, and sent through the same outbox as every
other email.

## Consent

- **Where it is given:**
  - an unticked checkbox on the registration form;
  - *Email preferences* at the top of Account → Profile & security (`GET/PUT /api/me/marketing`).
- **What is stored:**
  - `users.marketing_consent` and `marketing_consent_at`;
  - one row in `marketing_consent_log` for every change: granted or withdrawn, source, the wording version shown
    (`MARKETING_CONSENT_WORDING` in `packages/shared/src/marketing.ts`), the campaign that carried the unsubscribe
    link, IP and user agent.
- **Sources:** `REGISTRATION`, `ACCOUNT`, `UNSUBSCRIBE_PAGE`, `ONE_CLICK`, `STAFF`.
- **No-change requests log nothing.** Registering without ticking the box writes no log row.
- **Wording changes:** if you change the wording, bump its `version`. The log keeps which version each customer
  agreed to.

## Suppression list

`marketing_suppressions` holds addresses that never get marketing email, whatever their consent says. Account
and booking emails still go to them.

| Reason | Added by | Removed by |
|---|---|---|
| `UNSUBSCRIBED` | Automatically, whenever a customer opts out | Only the customer, by opting in again |
| `MANUAL`, `BOUNCED`, `COMPLAINT` | Staff, in CMS → Email marketing → Suppression list | Staff (audited) |

A customer opting in again lifts their own unsubscribe, never a bounce, complaint or staff entry. Operations
sees consent, suppression and the log on the customer's page.

## Unsubscribe links

- **Token:** every campaign email carries a signed token, `<userId>.<campaignId|0>.<mac>`.
  - The MAC is an HMAC with a key derived from `JWT_SECRET` for this purpose only.
  - Tokens don't expire. A leaked link can only unsubscribe that one customer.
  - Rotating `JWT_SECRET` invalidates links in emails already sent; those customers can still opt out from their
    account.
- **The link in the email** opens `/unsubscribe?t=` on the customer site.
  - The page shows the masked address and an *Unsubscribe* button.
  - Opening the page changes nothing, so link scanners can't unsubscribe anyone.
  - The page is `noindex` and kept out of robots.txt.
- **One-click unsubscribe (RFC 8058):** the email's headers are:
  ```
  List-Unsubscribe: <https://<api>/api/marketing/unsubscribe?t=…>
  List-Unsubscribe-Post: List-Unsubscribe=One-Click
  ```
  Gmail's and Yahoo's unsubscribe buttons POST there. That endpoint is exempt from the CSRF header check and is
  logged as `ONE_CLICK`.

## Campaigns

A campaign is a CMS entry of type `campaign` (CMS → Email marketing → Email campaigns, area *promotions*). It has:
- a subject;
- a plain-text message (tags stripped);
- an optional button text and link;
- an audience:
  - everyone who agreed;
  - …who have a ticketed booking;
  - …who have never booked.

**Workflow:**
1. Marketing writes the campaign and submits it for review.
2. **Someone other than the author** approves it. Campaigns always need approval, whatever the site's approval
   setting.
3. **Publishing sends it** ("Send now"), or schedules it. A campaign is sent **once**. After that it can't be
   edited or restored, and sending again means duplicating it.
4. **Unpublishing ("Stop sending"), archiving or deleting it cancels** what hasn't gone yet. That includes emails
   still waiting in the outbox for a retry.

**Before sending,** the API refuses if:
- the campaign isn't approved;
- it was already sent;
- SMTP isn't configured;
- the audience is empty. This isn't checked for scheduled sends, because the audience may grow by then.

**How it sends:**
1. The `campaign.prepare` job fixes the recipient list in `campaign_recipients`: consenting, active and not suppressed.
   An unverified email address isn't excluded; consent was given by whoever signed in to that account.
2. `campaign.batch` jobs then hand `CAMPAIGN_BATCH_SIZE` recipients (default 200) at a time to the outbox, every
   `CAMPAIGN_BATCH_SECONDS` (default 60). That paces the send for the SMTP provider.
3. **Delivery hook:** just before each email goes, a delivery hook (`registerDeliveryHooks`) checks again.
   - It skips the email if the campaign was cancelled, the account was closed, or the customer unsubscribed or
     was suppressed in the meantime.
   - It adds the unsubscribe headers.
   - The outbox's normal retries and backoff apply.

**Counts** (the editor's *Sending* panel, `GET /api/cms/admin/entries/:id/campaign`) come from the recipient rows
joined to the outbox:

| Count | Meaning |
|---|---|
| Recipients | Customers on the list when the campaign was sent |
| Waiting | Handed to the outbox and not yet delivered, including retries |
| Sent | Delivered |
| Failed | Gave up after the outbox's retries |
| Skipped | Not sent: see the delivery hook above |
| Unsubscribed | Customers who unsubscribed through this campaign's link |

**Preview:** *Preview email* renders the stored `MARKETING_CAMPAIGN` template (Operations → Notifications) with a
sample name.
- The template must contain `{{unsubscribeUrl}}`; saving one without it is refused.
- Marketing emails carry a footer explaining why the customer gets them.

## API

| Method & path | Who |
|---|---|
| `GET/PUT /api/me/marketing` `{marketingConsent}` | Signed-in customer (audited `customer.marketing.opt_in/opt_out`) |
| `GET /api/marketing/unsubscribe?t=` | Anyone with the link: masked email and status |
| `POST /api/marketing/unsubscribe?t=` (or form field `t`) | Anyone with the link |
| `GET /api/cms/admin/entries/:id/campaign` | Anyone who can see the entry |
| `GET /api/cms/admin/campaigns/audience?audience=` | Area *promotions* or approvers |
| `POST /api/cms/admin/campaigns/preview` `{data}` | Area *promotions* or approvers |
| `GET /api/cms/admin/marketing/suppressions?q&page` | Area *promotions* or approvers |
| `POST /api/cms/admin/marketing/suppressions` `{email, reason, note}` | Area *promotions* or approvers (audited) |
| `DELETE /api/cms/admin/marketing/suppressions/:email` | Area *promotions* or approvers (audited); not for unsubscribes |

## Not built yet

- **Bounces and complaints** aren't read from the mail provider (no webhook or feedback loop). Add them to the
  suppression list by hand until a provider is chosen.
- **Provider sending limits:** set `CAMPAIGN_BATCH_SIZE` and `CAMPAIGN_BATCH_SECONDS` to the SMTP provider's
  hourly or daily quota.
- **Sender reputation:** before the first campaign, set up SPF, DKIM and DMARC on the sending domain. Gmail and
  Yahoo require them, and one-click unsubscribe, for bulk senders.
- No opens or clicks tracking, A/B tests or per-customer content beyond the name.
