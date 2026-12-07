# YatraHyve Design Preview V2

The four production applications run with their real menus, routes, layouts, components and workflows, on isolated demo data. Each one carries the label **DESIGN PREVIEW V2 – DEMO DATA**.

| URL | What |
| --- | --- |
| `/design-preview-v2` | Landing page: the four apps, Business personas, things to try, the production → V2 coverage matrix, limitations, and a reset button |
| `/preview-v2/customer` | Customer website (`apps/web`) |
| `/preview-v2/admin` | Operations console (`apps/admin`) |
| `/preview-v2/cms` | CMS (`apps/cms`) |
| `/preview-v2/business` | YatraHyve Business (`apps/business`) |

Preview V1 (`design-preview/`, port 5177) is untouched and separate.

## Run

```bash
node design-preview-v2/serve.mjs          # dev server, http://localhost:5178/design-preview-v2
node design-preview-v2/serve.mjs check    # type-check V2 (tsc --noEmit with V2's tsconfig)
node design-preview-v2/serve.mjs build    # static build into design-preview-v2/dist
node design-preview-v2/serve.mjs preview  # serve the build on 5178
```

`.claude/launch.json` has a `design-preview-v2` entry for the desktop app's preview pane.

## How it works

Nothing in `apps/` or `packages/` is edited. V2 is its own Vite server (`serve.mjs`) whose root is `design-preview-v2/`. Each app has its own HTML page and entry (`src/entries/*.tsx`), and each entry imports and mounts the production app component as production's `main.tsx` does:

- Customer: `App`.
- Admin: `AdminApp demo`.
- CMS: `CmsApp`.
- Business: `BusinessApp`, after its language catalogue loads.

Each page loads only that app's production stylesheet (`src/css/*.css` imports it).

Three in-memory compile-time hooks, active only on this server:

1. **Preview switch** (`previewSwitch` in `serve.mjs`). Production turns its own demo mode on under `/preview/`, in `apps/web/src/lib/mode.ts` and `apps/admin/src/api.ts`. V2 compiles those two files with the prefix `/preview-v2/` instead, so the same demo branches run under V2's URLs. The files on disk do not change.
2. **Demo bridges** (`demoBridges` in `serve.mjs`). The production api modules load their demo transport with a dynamic import, and for those two importers only V2 resolves that import to a bridge:
   - `src/mock/customer-bridge.ts` adds international flights, eSIM, hotels, tours, insurance and rentals from the V2 catalogue (`src/mock/products.ts`). It switches those offerings on in `/meta`, and passes everything else to production's `customer-mock.ts`.
   - `src/mock/admin-bridge.ts` adds the agency network and Step 7 pages: agencies, agency groups, company accounts, markup limits, markets, tours, rentals, distribution, storefronts, API clients and analytics. Everything else goes to production's `admin-mock.ts`.
3. **Transport** (`src/mock/transport.ts`). This is installed before any production code runs. It answers `/api/*` from the registered adapters:
   - `src/mock/cms.ts` for `/api/cms/admin`.
   - `src/mock/business/` for `/api/b2b` and `/api/markets`.
   - Admin upload routes.

   It refuses every other `/api` call and every other origin (fonts excepted). XHR to the API and `sendBeacon` are disabled. A request with no handler logs `[Preview V2] …` in the console. The server also refuses `/api/*` with a notice page, in case anything gets past the browser.

### Isolation

- **No real API calls.** No request reaches the YatraHyve API, so no booking, reservation, payment, refund, cancellation, ticket, eSIM purchase, wallet movement or CMS publish can happen.
- **Demo state is per tab.** It lives in the tab's sessionStorage under V2 keys (`yh-preview-v2:*`, plus production's own customer demo key). That makes it per origin (port 5178), per tab, and gone when the tab closes. V1 runs on another port and cannot see it.
- **Fixed IDs.** IDs are UUID-shaped, as the production routes expect. References and secrets are invented: keys are `DEMO-ONLY-NOT-A-REAL-KEY`, and domains end in `.test`.

## Demo data

The data is Nepalese and in NPR throughout:

- **Domestic flights:** Buddha Air, Yeti, Shree and Tara.
- **International flights:** from KTM, PKR and BWA, on Nepal Airlines, Himalaya, Qatar, flydubai, Thai, Malaysia and Air India.
- **Hotels:** in Kathmandu, Pokhara, Chitwan, Lumbini and Nagarkot. All are marked "(demo)".
- **Tours:**
  - Annapurna Base Camp
  - Everest Base Camp
  - Chitwan safari
  - Kathmandu heritage tour
  - Pokhara paragliding
  - Lumbini
- **Insurance:** Himalayan General Insurance (demo).
- **Rentals:** demo partners.

Agencies are shared between the Business demo and the admin bridge:

- Himalayan Routes Travels (AG00027), with sub-agents Pokhara Lakeside Tours, Chitwan Safari Booking Centre and Biratnagar Air Ticketing.
- Everest Hydropower Ltd. (AG00142, company account).
- Mustang Trails (AG00188, applicant).
- Admin adds a review queue and agencies in every status:
  - Gorkha Ticketing Centre
  - Janakpur Yatra Sewa
  - Lumbini Holidays
  - Sagarmatha Corporate Travels
  - Ilam Tea Country Tours
  - Bhaktapur Travel House
  - Annapurna Air Services

Admin's bookings and finance pages use production's own console demo data, a Buddha Air operation with agencies such as "Himal Travels (demo)". So their agency names differ from the agency pages.

### Business personas

Open `/preview-v2/business?persona=owner|company|applicant` to sign in as that persona; add `&reset=1` to start it fresh. You can also sign in with the persona's email and any password:

- `prakash@himalayanroutes.test`
- `sabina@everesthydro.test`
- `tenzing@mustangtrails.test`

Registering signs you in as the applicant. Each persona keeps its own data.

### Demo codes

- Password reset (customer and Business): `246810`.
- Customer coupons: `DEMO10` (flights) and `DEMOBUS` (buses).

## Coverage

The coverage matrix lives in `src/hub/coverage.ts` and is shown on the landing page. It lists every route in each production router and every menu entry, each marked live, partial or not in V2, with notes.

In total there are 162 routes and menu entries: 153 are live on demo data, 9 are partial, and none is missing. The partial ones are all for the same reasons:

- PDFs and CSVs produced by the API.
- Links signed by the API.
- The customer site's `/ne` language prefix.
- Admin sign-out.
- CMS links to the production site.

## QA performed

- **Crawls with no errors.** Every route of the four apps was opened, and detail routes were reached from their lists. Checks: the page heading, no `role=alert` errors, no console errors and no unhandled `[Preview V2]` requests. The crawl covered the customer site, all admin menu items and details, every CMS list, page and setting, and Business for all three personas.
- **Customer flows.** A hotel was booked through the UI: search, rooms, checkout, demo eSewa page, then "Hotel confirmed" with a voucher number. eSIM, tour, insurance, rental and international flights were booked, paid and issued through the bridge, and each booking page renders its production section.
- **Business flows.**
  - A domestic flight was booked with markup and a saved customer, then paid from the wallet; the ticket was issued and commission credited.
  - Every other product was booked and issued.
  - Company persona: an out-of-policy trip needed a reason, then two approval levels; a declined trip cancelled its booking.
  - Applicant persona: uploaded the missing document, then submitted for review.
- **Admin actions.**
  - Approval is blocked until documents are accepted, then approving works.
  - Distribution activation follows four-eyes.
  - Storefront approve.
  - Markup limits.
  - Company invoice.
  - Markets, with an optimistic version check.
  - CSV downloads.
- **CMS workflow.** Create, submit, approve and publish.
- **Responsive.** Each app and the landing page at 375 px (mobile) and 768 px (tablet).
- **Production unaffected.** `npm run typecheck` passes, and `git status` shows changes only in `design-preview-v2/` and `.claude/launch.json`.

## Production finding

**CMS → Coupons can go blank when opened from another content list.** For example, Promotions → Coupons in the sidebar. `EntryListPage` (`apps/cms/src/pages/EntryList.tsx`) is reused across `/content/:type`, so its first render for the new type has the old type's rows, and `couponOfferText()` throws on them. Opening Coupons directly works. The fix is `key={type}` on the route element, or resetting `rows` when `type` changes. Production code was not changed.
