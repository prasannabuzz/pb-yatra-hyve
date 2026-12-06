# Advanced agency hierarchies (7.5)

Builds on [sub-agents.md](sub-agents.md) (5.6). Code: `apps/api/src/modules/b2b/hierarchy.service.ts`,
`sub-agents.service.ts`, `agency-markup.service.ts`, `pricing/pricing.service.ts`; routes
`apps/api/src/routes/hierarchy.routes.ts` (Operations) and `sub-agents.routes.ts` (portal). Pages: Operations →
*Agency groups* and the agency detail's *Hierarchy* and *Branch* panels (`apps/admin/src/pages/AgencyHierarchy.tsx`);
portal → *Your branch* (`apps/business/src/pages/Branch.tsx`), the sub-agent page and *Your pricing*.

A **branch** is an agency and everything under it, at every level.

## Depth per agency group

- Operations → *Agency groups* (`agency.manage` to change, `agency.view` to read): a code (2–20 letters, digits,
  `-`, `_`), a name, a description and **how many levels of sub-agents** the group allows (0–5).
- A group is set on a **top-level agency** (agency detail → *Hierarchy*). Its sub-agents follow their top agency;
  putting a sub-agent in a group is refused (400).
- With no group, depth is `AGENCY_HIERARCHY_MAX_DEPTH` (default 1), as before. 0 means no sub-agents.
- Refused with 409:
  - lowering a group below the deepest hierarchy already in it (`{deepest}`);
  - giving an agency a group shallower than its branch already is (`{height, allowed}`).
- Creating a sub-agent (portal or Operations) checks the group's depth.

## Branch-wide pricing rules (Operations)

A B2B pricing rule for one agency can be ticked **"Also for its sub-agents, at every level"**
(`pricing_rules.include_branch`, which requires an agency). Every agency in the branch then gets the rule, along
with its own agency rules and the generic ones. In the price breakdown such a rule shows as an agency rule for the
selling agency (the snapshot records `branchOf`, the agency that set it). Branch commission rules count in
the sub-agents' commission too.

## Branch markups (parent agency)

In *Your pricing → Your markup* a user with both `b2b.markup.manage` and `b2b.subagent.manage` chooses **For:
your own sales** or **your sub-agents' sales** (`appliesTo: SELF | BRANCH`).

- A BRANCH markup applies to every agency below the parent, at every level, **where that agency has no matching
  markup of its own**. The sub-agent's own rules win, then the nearest ancestor's, then the next one up. Within
  one level the usual order applies (route specificity, then most recent).
- The result is held within the **selling agency's** markup limits.
- Without `b2b.subagent.manage`, creating, changing or deleting a BRANCH markup is refused (403).
- A sub-agent sees the markups set above it in its own *Your pricing* ("Set for you by the agency you work
  under"), read-only (`branchMarkups` in `GET /pricing`).
- As before, the markup is collected by the agency that sells, from its customer.

## Permission templates (parent agency)

*Your branch → Permission templates* (`b2b.subagent.manage`), up to 30 per agency, unique names:

- **What the sub-agent may do**: the same list as a sub-agent's settings, capped by what the parent can grant.
- **What each role keeps** (optional): for Agency Admin, Booking Agent or Accountant, the subset a user with that
  role keeps. A user keeps the union over their roles. If any of a user's roles has no limit, roles don't
  restrict that user.

On a sub-agent's page the parent chooses a template or *None: choose permissions here*:

- **Changing a template updates every sub-agent using it.**
- Choosing permissions by hand unlinks the template (the role limits that still fit are kept).
- Deleting a template leaves its sub-agents with their current permissions.

Role limits apply at sign-in and on every request, just like the parent's ceiling.

## Branch report and consolidated statement

- **By agency** (portal *Your branch*, Operations agency detail → *Branch*): each agency in the branch with its
  level and parent, bookings, ticketed, cancelled, sales, commission, share passed to its parent, wallet balance and
  credit limit, with totals for the sub-agents and for the whole branch, for a date range (default: this month, Nepal time).
- **Consolidated statement** (`from`–`to`, up to 366 days): each wallet's opening, money in, money out and closing,
  and the combined figures. **Money moved within the branch** (transfers, allocations, commission shares) is any
  journal that touches two of the branch's wallets. It is shown as *internal* and left out of the combined money
  in and out, so the totals show only money that entered or left the branch. The JSON lists the first 500 entries
  (`truncated` says if there are more); the CSV has every entry and is audited.

## Moving a sub-agent (Operations)

Agency detail → *Hierarchy* → *Move* (`agency.manage`): choose a new parent, or the top level, and give a reason.

- **Kept:** the agency, its users, wallet, ledger, bookings, its own sub-agents and its credit limit.
- **Refused:**
  - a parent inside its own branch;
  - a parent that isn't approved;
  - a move that makes the hierarchy deeper than the new top agency's group allows (409 `{allowed, would}`);
  - a credit limit above the new parent's (409 `{creditLimit, parentLimit}`);
  - credit the branch is using that doesn't fit in the new parent's free credit (409 `{used, room}`).
- **Changed:**
  - its allowances are cut to what the new parent can grant;
  - its commission share goes to 0 and any template is unlinked (the new parent sets them);
  - moved to the top level, the parent's settings are removed and its group decides its depth;
  - its users are signed out so the portal reloads what they may do.
- The status history says "Moved from X to Y: reason", the move is audited (`agency.move`), and both parents'
  wallet alerts are checked.
- Past bookings, commission shares and statements stay with whom they were made. The old parent no longer
  sees the moved branch.

## API

**Operations (`/api/admin`)**

| Route | Permission |
| --- | --- |
| `GET /agency-groups` | `agency.view` |
| `POST /agency-groups`, `PUT /agency-groups/:id` | `agency.manage` (audited `agency.group.create/update`) |
| `PUT /agencies/:id/group` `{groupId \| null}` | `agency.manage` (audited `agency.group.assign`) |
| `POST /agencies/:id/move` `{parentAgencyId \| null, reason}` | `agency.manage` (audited `agency.move`) |
| `GET /agencies/:id/branch?from&to` | `agency.view` |
| `GET /agencies/:id/branch/statement?from&to[&format=csv]` | `agency.view` or `finance.ledger.view` (CSV audited) |

`GET /agencies/:id` → `hierarchy` adds `group` and `branchHeight`. Pricing rules take `includeBranch`.

**Portal (`/api/b2b`)**

| Route | Permission |
| --- | --- |
| `GET /subagent-templates` | `b2b.subagent.manage` or `b2b.report.view` |
| `POST /subagent-templates`, `PUT`/`DELETE /subagent-templates/:id` | `b2b.subagent.manage` (audited) |
| `PUT /subagents/:id/settings` `{templateId, commissionSharePercent}` | `b2b.subagent.manage` |
| `POST /subagents` accepts `templateId` | `b2b.subagent.manage` |
| `GET /branch?from&to` | `b2b.subagent.manage` or `b2b.report.view` |
| `GET /branch/statement?from&to[&format=csv]` | `b2b.subagent.manage`, `b2b.report.view` or `b2b.wallet.view` (CSV audited) |
| `POST`/`PATCH /pricing/markups` accept `appliesTo` | `b2b.markup.manage` (+ `b2b.subagent.manage` for BRANCH) |

## Not built

- Role limits are a union across a user's roles. There is no per-user limit except through roles.
- Moves are a single Operations action, with no second-person approval.
- No per-group defaults other than depth (for example default markups or credit).
- The consolidated statement's JSON is capped at 500 entries; use the CSV for more.
