# Sub-agents (5.6)

An approved agency can create **sub-agents**: agencies that sell under it. The parent decides what the
sub-agent's users may do, moves money between the two wallets, gives it credit out of its own limit and takes a
share of its commission. Operations sees the whole hierarchy and keeps the last word on status.

Business portal: **Sub-agents** (needs `b2b.subagent.manage`, which Agency Admin has).
Operations: the agency page shows the parent, the level and the sub-agents with their wallets.

## Hierarchy

- A sub-agent is an ordinary agency row with `parent_agency_id` set (a check stops an agency being its own parent).
- **Depth** is set by the top agency's **agency group** (0–5 levels, 7.5). Without a group it is
  `AGENCY_HIERARCHY_MAX_DEPTH` (0–3, default **1**: a parent's sub-agents can't have their own); 0 switches
  sub-agents off. See [agency-hierarchies.md](agency-hierarchies.md).
- An agency can have sub-agents while its own level is below the maximum. Creation checks this for the
  portal and for Operations (`POST /api/admin/agencies` with `parentAgencyId`).
- **Sub-agents are created APPROVED.** The parent vouches for them; no application or document review.
  `registered_via` is `PARENT`, and the status history names the parent's user. Operations can still suspend,
  reject or deactivate them like any agency. Operations → Agencies has a *Sub-agents* source filter.
- The first user (an Agency Admin) gets a **temporary password shown once** to the parent, who passes it on.
  The user replaces it through *Forgot password*. No email is sent on creation.
- **Company clients (7.7).** `accountType: 'CORPORATE'` creates a company the agency manages as a sub-account
  (history: *Created as a company client of …*). It works like any sub-agent for wallet, credit and the parent's
  view, books for its employees with travel policies and approvals, and can't have sub-agents of its own. See
  [corporate-travel.md](corporate-travel.md).

## Permissions: the parent's ceiling

`sub_agent_settings.allowed_permissions` lists what a sub-agent may do. At sign-in and on every request:

```
effective = role permissions ∩ allowed(sub) ∩ allowed(its parent, if that is a sub-agent too) …
```

- `b2b.access` is always kept, so users can still sign in and see their portal.
- `b2b.subagent.manage` is removed at the deepest level.
- A parent can only allow what it can do itself (`grantable`), and `b2b.subagent.manage` only when the
  sub-agent could still have sub-agents of its own.
- Default for a new sub-agent: everything grantable except `b2b.subagent.manage`. Since 5.7 that includes
  `b2b.users.manage` (managing its own staff).
- **If any ancestor is not APPROVED, the sub-agent's users are refused** with a message naming the parent.
  Suspending a parent stops its whole branch.

Changes apply straight away: the permissions are worked out per request, not stored in the token.

## Users

The parent adds users (Agency Admin, Booking Agent or Accountant, each with a temporary password shown once)
and enables or disables them. Disabling bumps the user's token version, which signs them out.

## Wallets: transfers, not edited balances

Each sub-agent has its own wallet account. The parent moves money with **transfers**, posted as
`WALLET_TRANSFER` journals:

| Direction | Debit | Credit |
| --- | --- | --- |
| Give funds (ALLOCATE) | Parent wallet | Sub-agent wallet |
| Take back (RECLAIM) | Sub-agent wallet | Parent wallet |

- Key `transfer:<parentId>:<Idempotency-Key>` (the portal sends one per form; a repeat returns the first
  transfer with 200, a new one is 201).
- Give funds is limited to what the parent has available; take back to the money the sub-agent holds (never
  its credit).
- Both wallets are locked, top level first, so a transfer can't race a booking.
- Both statements show the transfer; the sub-agent is notified (`WALLET_TRANSACTION`).

## Credit: within the parent's own

The parent sets the sub-agent's credit limit, at most its **own** limit (`credit_limits.set_by_agency_user`
records who). Credit a sub-agent uses also uses the parent's credit. For each agency:

```
own       = max(0, −balance)                         credit it is using itself
below     = Σ over sub-agents (own + below)          credit its branch is using
room      = limit − own − below
available = max(0, balance) + min(room, room of every ancestor, floored at 0)
```

For an agency with no parent and no sub-agents this is the usual `balance + limit`. The wallet view shows
`subAgentCredit` (= `below`); credit alerts count it in the percentage used. Booking debits, payment-method
checks, alerts and Operations' wallet views all use the same figure (`wallet-position.ts`).

## Commission sharing

The parent sets a **share of the sub-agent's commission** (0–100 %, default 0). When a sub-agent's booking is
ticketed and its commission is credited (`BOOKING_TICKETED`), in the same transaction:

| Journal | Debit | Credit | Key |
| --- | --- | --- | --- |
| `COMMISSION_SHARE` | Sub-agent wallet | Parent wallet | `booking:<id>:commission-share` |
| `COMMISSION_SHARE_REVERSED` (with `COMMISSION_REVERSED` on refund) | Parent wallet | Sub-agent wallet | `booking:<id>:commission-share-reversed` |

- The share uses the rate in force **at ticketing** (stored in the journal's metadata with the parent, the
  percent and the commission); a reversal gives back exactly that amount.
- Changing the share affects tickets issued from then on.
- Only the direct parent takes a share.

## What the parent sees

- **List:** each sub-agent's status, users, balance and this month's bookings, ticketed, sales, its commission
  and the parent's share (Nepal time months), with totals.
- **Detail:** wallet tiles, transfers, credit limit, six months of figures, the sub-agent's bookings
  (read-only: only the sub-agent changes them), its statement as CSV, settings, users, details and history.
- Users with `b2b.report.view` but not `b2b.subagent.manage` can read the list, details, bookings and statements
  but change nothing. Reports → *By sub-agent* (5.7) puts them side by side.

## Suspension

The parent can suspend a sub-agent (its users are signed out) and reactivate it, but **only if the parent did
the suspending**. A sub-agent Operations suspended shows "Suspended by YatraHyve" and only Operations can
reactivate it.

## Pricing

Sub-agents get the generic B2B pricing rules plus rules for the sub-agent itself, and set their own markup if
allowed. A parent's agency-specific rules are inherited **only** when Operations ticks *Also for its
sub-agents* on them, and a parent can set **branch markups** for its sub-agents' sales (7.5,
[agency-hierarchies.md](agency-hierarchies.md)).

## API (`/api/b2b`, Business portal)

| Route | Permission |
| --- | --- |
| `GET /subagents?from&to` | `b2b.subagent.manage` or `b2b.report.view` |
| `POST /subagents` (rate-limited) → `{subAgent, user, temporaryPassword}` | `b2b.subagent.manage` |
| `GET /subagents/:id` | `b2b.subagent.manage` or `b2b.report.view` |
| `PUT /subagents/:id/settings` `{allowedPermissions, commissionSharePercent}` | `b2b.subagent.manage` |
| `POST /subagents/:id/status` `{status: SUSPENDED\|APPROVED, reason}` | `b2b.subagent.manage` |
| `POST /subagents/:id/users` · `POST /subagents/:id/users/:userId/enable\|disable` | `b2b.subagent.manage` |
| `POST /subagents/:id/transfers` `{direction, amount, note}` (+ `Idempotency-Key`) | `b2b.subagent.manage` |
| `PUT /subagents/:id/credit-limit` `{amount, reason}` | `b2b.subagent.manage` |
| `GET /subagents/:id/statement?format=csv` · `GET /subagents/:id/bookings` | `b2b.subagent.manage` or `b2b.report.view` |

A sub-agent of another parent is 404. Every change is audited (`b2b.subagent.*`).

Operations: `GET /api/admin/agencies/:id` adds `hierarchy` (parent, depth, maximum, group, branch height,
settings, sub-agents with balance, limit, credit in use and share). Groups, moves, templates and branch reports:
[agency-hierarchies.md](agency-hierarchies.md).

## Not built yet

- Emails to a sub-agent on creation or suspension (the parent passes on the temporary password).
- The 5.4 commission report doesn't show shares; they appear on both statements and in Reports → *By sub-agent* ([agency-reports.md](agency-reports.md)).
