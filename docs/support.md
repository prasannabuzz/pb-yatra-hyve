# Customer support

Milestone 2.4 (Step 2, Consumer MVP), with service levels, escalation and links added in 3.6. The code:
- API: `apps/api/src/modules/support/support.service.ts`, `sla.service.ts` (3.6) and
  `apps/api/src/routes/support.routes.ts`;
- shared types: `packages/shared/src/support.ts`;
- web: `apps/web/src/pages/Support.tsx` and `apps/web/src/components/RefundTracker.tsx`;
- admin: `apps/admin/src/pages/Support.tsx`.

## Support requests (tickets)

A support request is a conversation between a customer and Operations. Most are about one booking, but a
request can also be general (for example, "do you sell X?").

| Field | Notes |
|---|---|
| Reference | `SP` + 6 characters, e.g. `SP4QX7KA`. Shown to the customer and used to find the request. |
| Category | Cancelling a booking, A refund, Changing a booking, A payment, My e-ticket, Something else |
| Booking | Optional. When set, the customer must have access to that booking (signed in as its owner, or the booking was opened in this browser). |
| Contact | **Signed in:** the profile. **Guest with a booking:** the booking's contact. **Guest without a booking:** the name and email they type. |
| Priority | Set on creation, changeable by staff (see below). |
| Assignee | Optional. The first staff member to reply publicly is assigned automatically. |

### Statuses

| Status | Customer sees | Meaning |
|---|---|---|
| `OPEN` | Waiting for YatraHyve | New, or the customer has replied. This is what the queue works on. |
| `PENDING_CUSTOMER` | Waiting for your reply | Staff replied and are waiting for the customer. |
| `RESOLVED` | Resolved | Answered. If the customer replies, it reopens as `OPEN`. |
| `CLOSED` | Closed | Final. Nobody can reply publicly; staff can still add internal notes. A new question needs a new request. |

Transitions:
- a customer message sets `OPEN`;
- a staff reply sets `PENDING_CUSTOMER` by default, or `RESOLVED` or `CLOSED` if the agent picks that;
- "My question is answered" (customer) sets `RESOLVED` and adds a system line to the thread;
- staff can also change the status from the ticket sidebar, but not out of `CLOSED`;
- a `RESOLVED` request with no reply for `SUPPORT_AUTO_CLOSE_DAYS` closes automatically (3.6, see below).

### Initial priority

| Rule | Priority |
|---|---|
| The booking travels within 1 day | Urgent |
| The booking travels within 2 days, or the category is A payment | High |
| Anything else | Normal |

The queue is ordered by escalation level (highest first, 3.6), then priority, then `OPEN` before others, then whoever has waited longest since their last
message.

### Internal notes

Staff can leave **internal notes** on any request. They are stored as messages with `internal = true` (a check
constraint allows this only for staff messages). The customer API never returns them. Changes to priority,
assignee and status are recorded as internal notes too, e.g. "Sabina Thapa: priority NORMAL → HIGH; assigned to
Nisha Rai".

## Customer access

- **Signed in:** a customer sees every request they opened while signed in, on any device (Account → Support
  requests, and `/support`).
- **Guest:** opening a request, or looking one up, gives this browser access through an `ey_support` cookie
  (a signed token listing the references, kept 90 days). This works the same way as the booking-access cookie.
- **Lookup:** `/support` has a "Find a request" form (reference and email). It works from any device.
- A request the browser has no access to answers 404, never 403, so references can't be probed.

Rate limits: 10 creates or replies per 10 minutes and 10 lookups per 15 minutes per client.

## Emails

| Event | When | Template |
|---|---|---|
| `SUPPORT_TICKET_RECEIVED` | The request is created (same transaction) | Reference, subject, booking, link |
| `SUPPORT_TICKET_REPLY` | A staff public reply (not a note) | The reply text and a link to the thread |

Both go through the notifications outbox ([notifications.md](notifications.md)), so they can be edited, turned
off and resent from Operations like the other templates. Customer replies don't send any email to staff: the
queue and the dashboard badge show the work instead.

## Where customers find it

- **Help page** (`/help`): a "Contact support" card, and a link to "See your support requests". The FAQs and
  contact details on that page were already CMS-driven (`faqs` page and the site contact settings).
- **Booking page:** a "Questions about this booking?" card lists that booking's requests and links to a new one
  with the booking and a sensible category filled in.
- **Account:** a Support requests tab.

## Cancellation and refund tracking

The booking page shows a **Cancellation and refund** tracker once a booking has a cancellation or a refund. It
replaces the earlier one-line notices. It is built only from what the booking records:

1. **Cancellation requested**: the date.
2. **Cancelling with the airline or operator** (in progress) → **Booking cancelled** with the date it was
   resolved, or **Cancellation not approved**.
3. **Refund approved**: the amount, the payment method it goes back to, and the date. Alternatively **Refund
   declined**, or "No refund is due under the cancellation rules".
4. **Paying it back** (in progress) → **Refund paid** with the date Finance marked it paid.

For this, `BookingSummary.cancellation` gained `resolvedAt`, and `refund` gained `processedAt` and `method` (the
customer-facing name of the method used to pay). Internal resolution notes are never shown.

## Operations (admin)

- **Support** in the sidebar (Customers group) shows a badge with the number of `OPEN` requests. The dashboard
  alert bar has a matching line.
- **Queue** (`/support`):
  - tabs: Active (open plus awaiting customer), Mine, Unassigned (open), Escalated, Overdue, Resolved, Closed;
  - an SLA column with the running timer, and an escalation tag;
  - a link to **SLAs & reporting** (`/support/sla`): the report and the targets;
  - search by reference, booking, email or subject;
  - filters for category and priority;
  - a column showing how long the customer has been waiting.
- **Ticket** (`/support/:ref`):
  - the conversation, with internal notes in grey;
  - a composer with "Reply to customer" or "Internal note", and the status to set after sending;
  - sidebar: assignee ("Assign to me"), priority and status; SLA timers; escalation (move, history); the
    linked cancellation and refund; the customer's contact and the booking (status, route, travel date,
    total, link).
- **Booking detail** has a Support requests panel listing that booking's requests.

Permissions:
- `support.ticket.view` to see the queue and tickets;
- `support.ticket.manage` to reply, add notes, assign, change status, raise an escalation and message a
  customer about a booking;
- `support.supervise` (3.6) to change SLA targets and lower an escalation. Operations Manager holds it by
  default.

By default, Customer Support and Operations Manager hold both, Booking Executive can only view, and Finance roles
hold neither. Anyone active with view access (or Super Admin) can be assigned.

Every staff action is audited:
- `support.ticket.reply`
- `support.ticket.note`
- `support.ticket.update`
- `support.ticket.open` (staff-opened request, 3.6)
- `support.ticket.escalate` (3.6)
- `support.sla.update` (3.6)

Customer creation is audited as `support.ticket.create`.

## Service levels and escalation (3.6)

### Targets

Each priority has two targets, stored in `support_sla_policies` and editable in Operations → Support → SLAs &
reporting (needs `support.supervise`):

| Priority | First response | Resolution |
|---|---|---|
| Urgent | 30 min | 4 h |
| High | 2 h | 12 h |
| Normal | 8 h | 2 days |
| Low | 1 day | 4 days |

- Targets run on **calendar time (24/7)**. There are no business hours or holidays yet.
- Tighter priorities can't have looser targets (Urgent ≤ High ≤ Normal ≤ Low), and resolution can't be
  shorter than first response.
- When a request is opened, its due times are written on the ticket (`first_response_due_at`,
  `resolution_due_at`). Changing a target applies to requests opened or re-prioritised afterwards. Changing
  a ticket's priority re-times it from its creation time.
- A request that **staff opened** (see *Messaging the customer*) has no first-response target, because we
  wrote first.

### The clocks

- **First response** stops at the first public staff reply. Late is a breach (`first_response_breached`).
- **Resolution** runs only while the request is `OPEN`. When it moves to Awaiting customer, Resolved or
  Closed, `paused_since` is set. When it comes back to `OPEN`, the paused time is added to `paused_seconds`.
  The effective due time is `resolution_due_at + paused_seconds`. A request resolved or closed after that
  time is a breach (`resolution_breached`), judged at the moment the clock last stopped.
- Breach flags are never cleared, so a reopened request still counts as missed.
- A customer reopening a resolved request adds one to `reopen_count`.

Timer states, shown as badges in the queue and the ticket sidebar: On track, Due soon (the last 25% of the
target), Overdue, Paused, Met, Missed, and — for staff-opened requests — n/a.

### Escalation levels

| Level | Who |
|---|---|
| 0 | Front line |
| 1 | Team lead |
| 2 | Operations manager |

- **Automatic:** the `support.sla` task (every `SUPPORT_SLA_INTERVAL_SECONDS`, default 300) sets breach flags
  and escalates:
  - to level 1 when the first response or the resolution target is missed;
  - to level 2 when the request is still `OPEN` 50% past its resolution target.
  Automatic escalations show as "SLA check" and add no message to the thread (system messages are visible
  to customers).
- **Manual:** anyone with `support.ticket.manage` can raise the level, with a reason. Lowering it needs
  `support.supervise`. A manual change also adds an internal note. A closed request can't be escalated.
- Every change is written to `support_escalations` (append-only), with the levels, the reason and the
  staff member (empty for the automatic check).

### Auto-close

The same task closes `RESOLVED` requests that have been quiet for `SUPPORT_AUTO_CLOSE_DAYS` (default 7; 0 turns
it off). It sets `auto_closed` and adds the system line "Closed automatically: resolved N days ago…". No email
is sent.

### Links to cancellations and refunds

- A request in the Cancellation or Refund category is linked to the booking's latest cancellation, and a
  Refund, Cancellation or Payment request to its latest refund (`cancellation_id`, `refund_id`).
- The ticket sidebar shows the linked cancellation and refund with their status. The Cancellations queue and
  the refund drawer show chips for the requests about them (escalated ones are marked).

### Messaging the customer

From a cancellation row ("Message") or a refund ("Message the customer", highlighted after a rejection),
staff can open a support request themselves (`POST /api/admin/support/tickets`). It:
- starts as Awaiting customer, assigned to and opened by that staff member, linked to the cancellation or
  refund;
- emails the booking's contact (`SUPPORT_TICKET_REPLY`);
- is visible to the customer like their own requests (signed in as the booking's owner, or with access to
  the booking in that browser).

### SLA report

`GET /api/admin/support/sla-report?from&to` (`support.ticket.view` or `report.view`), shown on SLAs &
reporting:
- totals for requests opened in the period: first reply on time (rate and median), resolved on time (rate,
  and median excluding time waiting for the customer), escalated, reopened and auto-closed;
- the same broken down by priority, category and current assignee;
- right now: open, overdue (first response, resolution), due soon, paused, and open requests per level.

The report is computed in memory from the period's tickets. That is fine at current volumes; move it to SQL
aggregates if a period ever holds tens of thousands of requests.

## Live chat (integration point only)

No live-chat provider is connected. `GET /api/meta` returns `liveChat: null`, and the web app's `LiveChat`
component (mounted in the layout) renders nothing. To add a provider:

1. Return `{ provider, hours }` from `liveChatConfig()` in `apps/api/src/modules/support/live-chat.ts`, driven
   by config (for example `LIVE_CHAT_PROVIDER` and its site key).
2. Load the provider's widget in `apps/web/src/components/LiveChat.tsx` when `meta.liveChat` is set. Keep
   secrets server-side and load only the public widget key.
3. If chats should become tickets, have the provider's webhook call `createTicket` with category `OTHER`.

## Not built yet

- **No attachments:** customers are asked to describe the problem and not to send card or bank details. Photo
  uploads (e.g. an ID for a name correction) need file storage first.
- **No staff email on a customer reply or an escalation:** the badge, the alert bar and the queue show the work.
- **No business hours:** SLA targets run 24/7.
- **Tickets from before 3.6:** the migration back-filled due times and breach flags from what was stored.
  Earlier time spent waiting for the customer isn't known, so their resolution clock counts it.
- **No email when a request closes automatically.**
