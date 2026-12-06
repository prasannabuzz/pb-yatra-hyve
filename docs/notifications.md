# Notifications & background jobs

Milestone 1.6. Spec §10 (centralised notification service) and step-0 items G10/G11.

## How a message is sent

```
business transaction ──► notification_outbox row (+ jobs row) ──commit──► job worker
                                                                            │ render template (event × channel × locale)
                                                                            ▼
                                                              channel sender (Email live; SMS / Push / WhatsApp: interface only)
                                                                            │
                                                              notifications (delivery log, one row per attempt)
```

* **Outbox in the same transaction.** Code that changes state calls `notify(tx, {...})` with the transaction
  it is already in. A committed change always gets its message, and a rolled-back one never does. A crash after
  commit loses nothing: the job is in the database.
* **One message per logical event.** Every call carries a `dedupeKey` (e.g. `booking:<id>:TICKET_ISSUED`). The
  outbox stores `<dedupeKey>:<channel>` under a unique index, so retried business code can't send twice.
* **One row per channel.** `notify` creates a row for each *enabled* template of the event that has a recipient:
  an email address for EMAIL, a phone number for SMS, Push and WhatsApp.
* **Delivery** runs as a `notification.deliver` job. The worker loads the template at delivery time, renders it
  with the stored variables, adds attachments (the e-ticket PDF for `TICKET_ISSUED`), sends it, and records the
  attempt in `notifications`.

Code: `apps/api/src/modules/notifications/` (`notification.service.ts`, `booking-events.ts`,
`ticket-attachment.ts`), templates and rendering in `packages/shared/src/notification-templates.ts`, channel
senders in `apps/api/src/integrations/notifications/channels.ts`.

## Events

| Event | Sent when | To | Channels by default |
|---|---|---|---|
| `REGISTRATION` | A customer creates an account | Customer | Email |
| `PASSWORD_RESET_CODE` | A customer asks to reset their password | Customer | Email (SMS template present, off) |
| `EMAIL_VERIFICATION_CODE` | A customer registers or asks to verify their email (2.1) | Customer | Email (can't be switched off) |
| `PHONE_VERIFICATION_CODE` | A customer asks to verify their mobile number (2.1) | Customer | SMS only, so it waits for an SMS provider |
| `BOOKING_CONFIRMED` | The airline confirms a hold; payment is due (again after a fare-change re-reservation) | Booking contact | Email |
| `PAYMENT_CONFIRMED` | A payment is verified | Booking contact | Email (SMS off) |
| `TICKET_ISSUED` | Tickets are issued; PDF attached | Booking contact | Email (SMS off) |
| `ESIM_DELIVERED` | A travel eSIM is delivered (6.2); the eSIM PDF with the QR codes attached. Replaces `PAYMENT_CONFIRMED` and `TICKET_ISSUED` for eSIMs. See [esim.md](esim.md) | Booking contact | Email (SMS off) |
| `ESIM_DELIVERY_DELAYED` | Every delivery attempt failed; says the eSIM is refunded if not delivered within `ESIM_AUTO_REFUND_HOURS` | Booking contact | Email |
| `BOOKING_CANCELLED` | A booking is cancelled (not for drafts abandoned before reservation) | Booking contact | Email |
| `REFUND_UPDATE` | A refund is approved, and again when it is paid | Booking contact | Email |
| `TRAVEL_REMINDER` | 18–30 h before the first departure of a ticketed booking (hourly task) | Booking contact | Email (SMS off) |
| `AGENCY_APPLICATION_RECEIVED` | An agency sends its application (5.1) | Agency email | Email |
| `AGENCY_CHANGES_REQUESTED` | Operations sends an application back with what to fix (5.1) | Agency email | Email |
| `AGENCY_APPROVED` / `AGENCY_REJECTED` | Operations decides an agency application; *approved* also on reactivation | Agency email | Email |
| `AGENCY_SUSPENDED` / `AGENCY_DEACTIVATED` | Operations suspends or closes an agency, with the reason (5.1) | Agency email | Email |
| `AGENCY_PASSWORD_RESET_CODE` | An agency user asks to reset their YatraHyve Business password (5.1). Sensitive: wiped once delivered | Agency user | Email |
| `WALLET_TRANSACTION` | A top-up or repayment is credited (deposit verified, or online payment confirmed) or rejected, or a manual adjustment is posted | Agency email | Email |
| `WALLET_ALERT` | An agency wallet crosses into a low-balance or credit-use alert it set (5.5); once per crossing. See [agency-wallet.md](agency-wallet.md#alerts) | Agency email | Email |
| `TRIP_APPROVAL_REQUESTED` | A company trip outside its travel policy reaches an approval level (7.7). See [corporate-travel.md](corporate-travel.md) | That level's approvers | Email |
| `TRIP_APPROVED` / `TRIP_DECLINED` | Every level approved a trip, or one declined it with a note (the unpaid booking is cancelled) (7.7) | The booker | Email |
| `CORPORATE_INVOICE_ISSUED` | A company's monthly invoice is issued (7.7) | Company email | Email |
| `SCHEDULED_REPORT` | A saved report is due, or someone presses *Email now* (7.8). The CSV is attached when the email is delivered. Audience `staff` for Operations' reports. See [analytics.md](analytics.md#saved-and-scheduled-reports) | The report's recipients: staff with `report.view`, or the agency's users with `b2b.report.view` | Email |
| `MARKETING_CAMPAIGN` | A CMS email campaign is sent (4.5). The template must keep `{{unsubscribeUrl}}`; a delivery hook skips customers who unsubscribed and adds `List-Unsubscribe` headers. See [marketing.md](marketing.md) | Consenting customers | Email |

Booking messages hook into `transition()` in `core/state-machine.ts`, so every path that changes a booking's
status (customer, Operations, reconciliation) sends the same message. B2B booking messages go to the booking
contact the agency entered.

## Templates

* Stored in `notification_templates`, one per event × channel × locale (`en` today). The defaults are created
  at boot when missing (`syncNotificationTemplates`). Templates someone has edited are never overwritten.
* **Plain text with `{{variable}}` placeholders.** Each event declares its variables, with sample values
  (`NOTIFICATION_EVENT_INFO`). Saving a template that uses an unknown variable, leaves a placeholder unclosed, or
  (for email) has no subject is refused.
* **No staff-written HTML.** The email HTML is generated from the text inside one fixed layout: every value is
  escaped, blank lines become paragraphs, and URLs become links. Templates are safe to edit, and all emails
  look the same.
* Edits bump `version` and are audited (`notification.template.update`). Saving uses optimistic concurrency, so
  two people editing at once can't silently overwrite each other. Sent messages record the template version used.
* Switching a template off stops new messages and skips queued ones. The password reset email can't be
  switched off.
* Operations → Notifications → Templates: edit, insert variables, preview with sample values (rendered in a
  sandboxed frame).

## Channels

| Channel | Status | Configure |
|---|---|---|
| Email | **Live** when `SMTP_HOST` is set | `SMTP_*` |
| SMS | Interface only (`IMessageSender`); no provider chosen | Implement and pass `sms` in the app context |
| Push | Interface only | `push` |
| WhatsApp | Interface only | `whatsapp` |

A message for a channel with no working provider is marked **SKIPPED** (log status `NOT_CONFIGURED`). It isn't
treated as a failure to retry. Operations shows each channel as *Live* or *Not connected*, and an enabled
template on an unconnected channel is flagged. Once a provider is connected, skipped messages can be retried.

In development with no SMTP, a one-time code's text is written to the API log (never in production) so you
can test password reset.

## Sensitive messages (one-time codes)

`PASSWORD_RESET_CODE`, `EMAIL_VERIFICATION_CODE` and `PHONE_VERIFICATION_CODE` are marked `sensitive`:
* the subject isn't stored, and the variables (the code) are replaced with `{"wiped":true}` as soon as the
  message is sent, skipped or dead;
* it carries `expires_at`, so a code that couldn't be delivered in time is skipped, not sent late;
* it can't be retried or resent from Operations. The customer asks for a new code.

The hourly housekeeping task wipes any sensitive row that slipped through.

## Statuses

| Outbox status | Meaning |
|---|---|
| `PENDING` | Queued |
| `SENT` | Delivered to the provider |
| `FAILED` | Last attempt failed; another is scheduled (shown as *Retrying*) |
| `DEAD` | All attempts failed (shown as *Failed*). Retry from Operations |
| `SKIPPED` | Channel not connected, template switched off, or expired |
| `CANCELLED` | Reserved for future use |

Operations → Notifications → Messages lists everything with filters. Recipients are masked unless the viewer
has `customer.view`. Only viewers with `customer.view` can search by recipient. *Retry* re-queues a
failed, dead or skipped message. *Resend* sends a delivered one again as a new message.
Permissions: `notification.view`, `notification.manage`.

## Job queue

Table `jobs`. Anything can `enqueueJob(tx, kind, payload, {runAt, maxAttempts, dedupeKey})` inside its
transaction and register a handler with `registerJobHandler(kind, fn, {onDead, label})`.

* **Claiming:** `SELECT … FOR UPDATE SKIP LOCKED`, then mark `RUNNING` with a 5-minute lease (`locked_by`,
  `locked_until`). Several API instances share the queue without running a job twice. If a worker dies, the
  lease expires and another instance picks the job up.
* **Retries:** exponential backoff of 30 s, 1 min, 2 min, 4 min … capped at 1 h. After `max_attempts` (6 for
  messages) the job is `DEAD` and its `onDead` hook runs (messages become DEAD too).
* **Handlers must be idempotent:** a job can run again after a crash between the work and the success write.
  Email delivery accepts this small risk of a duplicate email over losing one.
* **Prompt delivery:** a job queued by a request is run in that process straight away (debounced, with one
  re-check a second later). The poller (`JOB_POLL_SECONDS`, default 5) is the safety net and handles retries.
* Finished jobs are deleted after 14 days. Dead jobs are kept until someone retries them.

## Recurring tasks (scheduler)

Table `job_schedules`, one row per task. Every instance ticks every 5 s. A due task runs on exactly one
instance: the one whose `UPDATE … SET next_run_at = … WHERE next_run_at <= now()` succeeds.

| Task | Every | What |
|---|---|---|
| `bookings.reconcile` | `JOBS_INTERVAL_SECONDS` | Payment and ticketing reconciliation, hold expiry, stale offers (was the 1.0 interval worker) |
| `cms.publish-scheduled` | 30 s | Publishes scheduled CMS entries |
| `ledger.check` | `LEDGER_CHECK_INTERVAL_MINUTES` | Ledger integrity check; reported as failed if the ledger doesn't balance |
| `notifications.travel-reminders` | 1 h | Queues travel reminders |
| `support.sla` | `SUPPORT_SLA_INTERVAL_SECONDS` (300) | Support SLA breaches, automatic escalation, auto-close of resolved requests ([support.md](support.md)) |
| `corporate.invoices` | 1 h | Issues each company's monthly invoice for the month just ended, once; months with nothing to bill are skipped ([corporate-travel.md](corporate-travel.md#monthly-invoice)) |
| `analytics.saved-reports` | 15 min | Emails each saved report that is due, as CSV, to its recipients ([analytics.md](analytics.md)) |
| `analytics.retention` | 1 day | Deletes anonymous funnel events older than `ANALYTICS_RETENTION_DAYS` |
| `maintenance.housekeeping` | 1 h | Wipes one-time codes, skips expired messages, prunes finished jobs |

Each run stores its status, duration, result or error. Operations → Background jobs shows the tasks
(*Run now*, *Pause*/*Resume*) and the queue (failed jobs with *Retry*, queued ones with *Cancel*).
Permissions: `system.view`, `system.operate`. Supplier cache refresh and health probes stay per-instance
intervals: every instance needs its own.

## Running several instances

* `JOBS_ENABLED=true` on **at least one** instance, or retries and recurring tasks never run. It's safe on all
  of them: claims and schedules are compare-and-set.
* An instance with `JOBS_ENABLED=false` still sends the messages its own requests queue.

## API

| Method & path | Permission |
|---|---|
| `GET /api/admin/notifications` (events, templates, channel status, 24 h counts) | `notification.view` |
| `PUT /api/admin/notifications/templates/:id` `{subject, body, enabled, version}` | `notification.manage` |
| `POST /api/admin/notifications/templates/:id/preview` `{subject?, body?}` | `notification.view` |
| `GET /api/admin/notifications/outbox?status&event&channel&q&page&pageSize` | `notification.view` |
| `POST /api/admin/notifications/outbox/:id/retry` · `/resend` | `notification.manage` |
| `GET /api/admin/jobs?status&kind&page&pageSize` (schedules + queue) | `system.view` |
| `POST /api/admin/jobs/schedules/:name/run` · `PATCH /api/admin/jobs/schedules/:name {enabled}` | `system.operate` |
| `POST /api/admin/jobs/:id/retry` · `/cancel` | `system.operate` |

`GET /api/admin/bookings/:ref` now returns the booking's outbox messages under `notifications`.

## Storefront branding (7.6)

A message about a storefront booking or a storefront customer is queued with `storefront_id`. When delivered, the
email is rendered with the agency's name in place of YatraHyve's, its colour, links to the storefront's address, and
a footer with the agency's contact details and the line *Booked on YatraHyve, the booking platform … uses*. SMS end
with *(via YatraHyve)*. The sending address stays YatraHyve's. See [storefronts.md](storefronts.md#branding-of-messages-and-documents).

## Not built yet

* **SMS, push and WhatsApp providers:** choose a provider (and register sender IDs with NTA for SMS in Nepal),
  then implement `IMessageSender`.
* **Locales other than English:** the table supports them; no Nepali templates have been written yet.
* **Delivery receipts / bounces** from the email provider are not processed.
