# YatraHyve design preview

This is a sandbox for reviewing redesigns of all four YatraHyve products side by side before anything changes in the real apps. It uses demo data only.

## Run it

```bash
node design-preview/serve.mjs          # dev server → http://localhost:5177/design-preview
node design-preview/serve.mjs check    # typecheck
node design-preview/serve.mjs build    # static build → design-preview/dist
node design-preview/serve.mjs preview  # serve the build on :5177
```

You don't need to install anything. The launcher borrows Vite, React and Tailwind from the repository's existing `node_modules`, resolving them through `apps/web`.

## Isolation

- The folder sits outside the npm workspaces (`apps/*`, `packages/*`). Nothing in `package.json`, the lockfile, the Dockerfiles or CI refers to it.
- No file under `apps/`, `packages/`, `docs/` or `infra/` was changed. Production tokens were **copied** from `packages/ui`, not imported, so changes here can never leak back.
- No production API is reachable. There is no dev proxy, and `src/main.tsx` blocks `fetch` and XHR calls to `/api` or to any other origin (fonts excepted). `sendBeacon` does nothing.
- Every action that would book, pay, refund, cancel, issue, publish or move wallet money changes only local state. A toast then confirms that nothing was sent.
- Every screen carries a **Demo data** label. Ride-sharing is shown as a labelled **concept**, because YatraHyve does not offer it.

## Routes

| Route | What |
| --- | --- |
| `/design-preview` | Hub: the four products, their identity, key journeys and status |
| `/design-preview/compare` | One live screen per product, side by side, in four scenarios |
| `/design-preview/device?d=mobile&src=/preview/…` | Any screen in a desktop, tablet or 375 px phone frame |
| `/design-preview/system` | Tokens, type, components and status vocabulary |
| `/design-preview/coverage` | Production routes mapped to preview screens |
| `/preview/customer/*` | YatraHyve Web: search, results, checkout, bus seats, hotels, tours, eSIM, rentals, insurance, trips, manage booking, account, support |
| `/preview/admin/*` | Administration: dashboard, bookings, product operations, refunds, payments, commissions, promotions, customers, agencies, suppliers, reports, access, audit, system |
| `/preview/cms/*` | Studio: home, review queue, calendar, entry lists, editor with live preview, homepage builder, banners, navigation, media, SEO |
| `/preview/business/*` | Business: overview, new booking, bookings, customers, wallet, commissions, invoices, refunds, reports, profile, staff, sub-agents, settings, company approvals |

A dark bar runs across the top of every product. It lets you switch products, open the current screen in a device frame and return to the hub.

## Layout

```
serve.mjs            launcher (dev / build / preview / check)
src/ds/              design system: ui primitives, charts, art, date picker, preview bar
src/data/            seeded demo data per product
src/apps/<product>/  the four previews
src/hub/             hub, compare, devices, system, coverage
```

## Removing it

Delete the `design-preview/` folder, and the `design-preview` entry in `.claude/launch.json` if you no longer want it.
