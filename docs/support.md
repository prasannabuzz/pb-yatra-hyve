# Customer support

Milestone 2.4 (Step 2, Consumer MVP). The code:
- API: `apps/api/src/modules/support/support.service.ts` and `apps/api/src/routes/support.routes.ts`;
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
- staff can also change the status from the ticket sidebar, but not out of `CLOSED`.

### Initial priority

| Rule | Priority |
|---|---|
| The booking travels within 1 day | Urgent |
| The booking travels within 2 days, or the category is A payment | High |
| Anything else | Normal |

The queue is ordered by priority, then `OPEN` before others, then whoever has waited longest since their last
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
  - tabs: Active (open plus awaiting customer), Mine, Unassigned (open), Resolved, Closed;
  - search by reference, booking, email or subject;
  - filters for category and priority;
  - a column showing how long the customer has been waiting.
- **Ticket** (`/support/:ref`):
  - the conversation, with internal notes in grey;
  - a composer with "Reply to customer" or "Internal note", and the status to set after sending;
  - sidebar: assignee ("Assign to me"), priority and status, plus the customer's contact and the booking
    (status, route, travel date, total, link).
- **Booking detail** has a Support requests panel listing that booking's requests.

Permissions:
- `support.ticket.view` to see the queue and tickets;
- `support.ticket.manage` to reply, add notes, assign or change status.

By default, Customer Support and Operations Manager hold both, Booking Executive can only view, and Finance roles
hold neither. Anyone active with view access (or Super Admin) can be assigned.

Every staff action is audited:
- `support.ticket.reply`
- `support.ticket.note`
- `support.ticket.update`

Customer creation is audited as `support.ticket.create`.

## Live chat (integration point only)

No live-chat provider is connected. `GET /api/meta` returns `liveChat: null`, and the web app's `LiveChat`
component (mounted in the layout) renders nothing. To add a provider:

1. Return `{ provider, hours }` from `liveChatConfig()` in `apps/api/src/modules/support/live-chat.ts`, driven
   by config (for example `LIVE_CHAT_PROVIDER` and its site key).
2. Load the provider's widget in `apps/web/src/components/LiveChat.tsx` when `meta.liveChat` is set. Keep
   secrets server-side and load only the public widget key.
3. If chats should become tickets, have the provider's webhook call `createTicket` with category `OTHER`.

## Not built yet

- **No automatic closing:** a `RESOLVED` request does not close after N days of quiet. A job for this fits the
  existing jobs runner.
- **No attachments:** customers are asked to describe the problem and not to send card or bank details. Photo
  uploads (e.g. an ID for a name correction) need file storage first.
- **No staff email on a customer reply:** the badge and queue show the work.
- **No SLA reporting:** first-response time is stored (`first_response_at`) but not yet reported.
