# YatraHyve — Development Progress

Plan and roadmap: [step-0-assessment.md](step-0-assessment.md). One entry per completed milestone (spec §16.6).

| Milestone | Status |
|---|---|
| Step 0 — Assessment & plan | ✅ Done (2026-12-03) |
| 1.0 — Repo hygiene & rename | ✅ Done (2026-12-03) |
| 1.1 — Identity & RBAC | ✅ Done (2026-12-03) |
| 1.2 — Booking core generalisation | ✅ Done (2026-12-03) |
| 1.3 — Supplier framework | ✅ Done (2026-12-03) |
| 1.4 — Pricing engine | ✅ Done (2026-12-03) |
| 1.5 — Ledger & wallet | ✅ Done (2026-12-03) |
| 1.6 — Notifications & jobs | ✅ Done (2026-12-03) |
| 1.7 — Payments | ✅ Done (2026-12-03) |
| **Step 2 — Consumer MVP** | ✅ Done (2026-12-03) |
| 2.1 — Customer accounts | ✅ Done (2026-12-03) |
| 2.2 — Bus supplier framework & mock operator | ✅ Done (2026-12-03) |
| 2.3 — Bus booking flow (consumer) | ✅ Done (2026-12-03) |
| 2.4 — Support tickets, cancellation & refund tracking | ✅ Done (2026-12-03) |
| 2.5 — Consumer acceptance & polish | ✅ Done (2026-12-03) |
| **Step 3 — Operations** | ✅ Done (2026-12-03) |
| 3.1 — Unified booking operations | ✅ Done (2026-12-03) |
| 3.2 — Dashboard & reporting | ✅ Done |
| 3.3 — Customer management | ✅ Done |
| 3.4 — Supplier management | ✅ Done |
| 3.5 — Finance: payments, refunds & reconciliation | ✅ Done |
| 3.6 — Support desk: escalation & SLAs | ✅ Done |
| 3.7 — Audit trail & Operations acceptance | ✅ Done |
| **Step 4 — CMS** | ✅ Done |
| 4.1 — Coupons in the pricing engine | ✅ Done |
| 4.2 — Coupons and offers in the CMS and on the site | ✅ Done |
| 4.3 — Remaining content types | ✅ Done |
| 4.4 — SEO management | ✅ Done |
| 4.5 — Marketing consent and email campaigns | ✅ Done |
| 4.6 — CMS users and CMS acceptance | ✅ Done |
| **Step 5 — YatraHyve Business (B2B portal)** | ✅ Done |
| 5.1 — Business app, agency registration and verification | ✅ Done |
| 5.2 — B2B booking engine: flights and buses | ✅ Done |
| 5.3 — Agency customers | ✅ Done |
| 5.4 — Agency pricing, own markup and commissions | ✅ Done |
| 5.5 — Wallet, credit, invoices and statements in the portal | ✅ Done |
| 5.6 — Sub-agents | ✅ Done |
| 5.7 — Dashboard, reports, agency staff and Step 5 acceptance | ✅ Done |
| **Step 6 — Additional travel products** | ✅ Done |
| 6.1 — Product foundations: new product types, supplier prices in foreign currency | ✅ Done |
| 6.2 — Travel eSIM (Airalo) | ✅ Done |
| 6.3 — International flights | ✅ Done |
| 6.4 — Hotels | ✅ Done |
| 6.5 — Tours and activities | ✅ Done |
| 6.6 — Travel insurance | ✅ Done |
| 6.7 — Vehicle rentals | ✅ Done |
| 6.8 — Step 6 acceptance | ✅ Done |
| **Step 7 — Platform expansion** | ✅ Done |
| 7.1 — Languages | ✅ Done |
| 7.2 — Markets and currencies | ✅ Done |
| 7.3 — Public booking API | ✅ Done |
| 7.4 — Supplier distribution | ✅ Done |
| 7.5 — Advanced agency hierarchies | ✅ Done |
| 7.6 — White-label portals | ✅ Done |
| 7.7 — Corporate travel management | ✅ Done |
| 7.8 — Advanced analytics | ✅ Done |
| 7.9 — Step 7 acceptance | ✅ Done |

**Step 2 plan.** The spec's acceptance criterion: *a customer can register, search available products, complete
supported bookings, make payments, retrieve tickets and view booking history.* Already in place from Step 1:
registration and login, the CMS homepage, domestic flight search and booking (Buddha Air), payments,
confirmation, e-tickets, Manage booking and cancellation requests. Step 2 fills the gaps:

| Milestone | Scope |
|---|---|
| 2.1 | Email verification; phone verification (ready, waits for an SMS provider); profile and password change; saved travellers, used at checkout; payment and refund history in the account |
| 2.2 | `IBusSupplier` behind the supplier framework; bus trip, seat and booking tables; a clearly labelled mock operator (no bus operator API or credentials are available) |
| 2.3 | Bus search widget, results (operator, departure, bus type), seat map and selection, boarding and dropping points, passengers, payment, bus e-ticket, history, cancellation |
| 2.4 | Booking-specific support tickets (customer and Operations sides), FAQ and contact, and cancellation and refund progress for customers. Live chat: integration point only |
| 2.5 | End-to-end acceptance tests for the criterion above, mobile and accessibility pass, and the bus widget on the CMS homepage |

Hotels, eSIM, international flights, rentals and tours stay out of Step 2. The product-agnostic booking core
from 1.2 is what lets them be added later.

**Step 3 plan.** The spec's acceptance criterion: *authorized employees can monitor and manage customer bookings,
supplier transactions, cancellations, refunds and operational issues. All sensitive actions must be
permission-controlled and auditable.*

Already in place from Steps 1–2:
- the Operations app with permission-driven navigation and the spec's ten roles, editable in Roles &
  permissions, plus maker-checker approvals for sensitive actions;
- the bookings list and detail, with lifecycle history, payments, ticketing retry, reconciliation, cancellation
  resolution, the API call log and the ledger;
- payments, bank transfers, refunds, ledger, agency wallets and top-ups, payment methods and pricing;
- the customers list and profile; supplier integration health and settings; notifications; background jobs;
  reports;
- the support queue (2.4); and an audit log API with no page yet.

Gaps against the spec's Step 3 list:
- the booking pages are flight-shaped (bus seats aren't shown, and the travel-date filter skips buses);
- there are no internal booking notes;
- the dashboard lacks gross booking value, commissions, product-wise revenue and supplier performance;
- supplier management is integration-only (no profiles, agreements or settlement);
- there are no supplier-payable, settlement or reconciliation reports, and no exports;
- support has no escalation or SLAs;
- the audit log has no viewer;
- nothing systematically checks that every staff action is permission-checked and audited.

| Milestone | Scope |
|---|---|
| 3.1 | Product-aware booking list and detail. Bus itinerary, seats, operator PNR and operator calls; product and travel-date filters for every product; internal booking notes; one timeline (status, payments, messages, notes, support); a cancellation queue across products |
| 3.2 | Dashboard (gross booking value, net revenue, commissions, product-wise revenue, supplier performance, cancellation and refund requests; daily, weekly and monthly). Reports: product, route, supplier and agency sales; commission; cancellation and refund rates; conversion. Date filters, CSV export, access by `report.view` |
| 3.3 | Customer management: verification status, account status (deactivate and reactivate, permission-controlled and audited), payment and support history, search |
| 3.4 | Supplier management: supplier profiles (registration, verification status, contacts), commission agreements, settlement terms, product availability, alongside the existing API configuration and health |
| 3.5 | Finance: payment monitoring and gateway-vs-ledger reconciliation; one refund workflow across products (initiate → approve → pay); supplier payable and agency receivable; settlement, tax and invoice records; immutable history checked |
| 3.6 | Support desk: escalation levels and SLA timers, links from cancellation and refund requests, SLA reporting, auto-close of resolved requests (from 2.4) |
| 3.7 | Audit log viewer (filters, export); a test that every staff write route checks a permission and writes an audit entry; Step 3 acceptance tests; an Operations mobile and accessibility pass |

Agencies (onboarding, KYC, commissions, wallets as the agency sees them) are Step 5. Operations already has the
agency status, wallet, credit and top-up controls those will build on.


**Step 4 plan.** The spec's acceptance criterion: *an authorized content editor can create, preview, approve and
publish content that becomes visible on the Consumer application.* Marketing users must be able to change the
customer-facing experience without code changes and without access to operational financial functions.

Already in place from Steps 1–2 (see [cms-architecture.md](cms-architecture.md)):
- the separate CMS app on the shared staff identity (1.1), with its own session and a `cms.*` permission matrix
  for the spec's CMS roles (administrator, content manager, content editor, marketing manager, SEO manager);
- one content model with draft → review → approve → publish or schedule, versions and restore, signed preview on
  the real site, media with optimised variants, sanitised rich text, ETag-cached public APIs and a sitemap;
- homepage sections (order, visibility, headings), hero and search tab, banners, destinations, flight and bus
  routes, articles, features, static pages with FAQs, display-only promotions, navigation and footer;
- per-entry SEO fields (title, description, canonical URL, Open Graph, robots); every CMS write audited and
  covered by the route test (3.7).

The acceptance criterion already holds for today's content types. Gaps against the spec's Step 4 list:
- **no coupon codes.** Pricing has automatic `DISCOUNT` rules but no codes, usage limits, budgets or target
  audience, and promotions that mention a discount rely on the editor ticking "pricing supports this";
- **no discount campaigns or offers page**, and checkout has no promo code field;
- destinations lack country, city, popularity, travel guides, their own page and SEO; blogs aren't separate from
  articles; FAQs live only inside pages; seasonal campaigns and recommended products have no homepage section;
- no structured data (JSON-LD), sitemap covers pages and articles only, no managed robots.txt, and crawlers that
  don't run JavaScript see no metadata;
- no marketing consent or unsubscribe, so promotional campaigns (deferred from 1.6) can't be sent;
- no end-to-end test of the Step 4 acceptance criterion, and no check that marketing roles can't reach
  Operations or finance.

| Milestone | Scope |
|---|---|
| 4.1 | Coupons in the pricing engine: `coupons` and `coupon_redemptions`; percent or fixed, cap per booking, minimum spend; eligible products, suppliers, routes and channel; target audience (everyone, signed-in, first booking); validity window, total uses, per-customer uses and a discount budget. Quote with a code (flight and bus), reserve on booking, confirm on payment, release on expiry or cancellation; the discount posted in the ledger, shown on invoices and handled in refunds. Operations: read-only coupon and redemption report for finance |
| 4.2 | Coupons and offers in the CMS: marketing managers create coupons through the CMS workflow (approval before going live) within limits Operations sets (`pricing.manage`: maximum percent, budget); usage and discount given shown without ledger access. Promotions link to a coupon, replacing the manual pricing confirmation. Customer site: promo code at flight and bus checkout, an Offers page and campaign promotions |
| 4.3 | Remaining content types: destinations (country, city, description, gallery, popularity, featured, travel guides, SEO, a `/destinations/:slug` page); blogs alongside travel guides and articles; FAQs as their own type (categories, order) feeding the Help centre; homepage sections for seasonal campaigns and recommended products |
| 4.4 | SEO management: JSON-LD (Organization, Article, FAQPage, BreadcrumbList, destinations), canonical and Open Graph image on every type, sitemap covering destinations and offers, managed robots.txt, server-side meta tags for crawlers, and an SEO overview of missing fields for the SEO manager |
| 4.5 | Marketing consent and email campaigns: consent at registration and in the account (with a consent log), signed one-click unsubscribe (`List-Unsubscribe`), a suppression list; campaigns composed in the CMS, approved before sending, sent to consenting customers in batches through the outbox, with sent, failed and unsubscribed counts |
| 4.6 | CMS user management: fill what the users screen lacks (it already lists users, roles and last sign-in) and add checks that marketing and content roles can't reach Operations or finance; the Step 4 acceptance test (an editor creates, previews, gets approval and publishes; the content appears on the consumer API) across content types and a coupon; a CMS mobile and accessibility pass |

Featured packages need a tours product, which is Step 6; the homepage section is added then. Sending campaigns
needs a production email provider (SMTP is already supported); SMS campaigns wait for an SMS provider (1.6).

**Step 5 plan.** The spec's acceptance criterion: *an approved travel agency can log in, search available
inventory, create bookings, manage customers, access its pricing, track commissions and review its financial
statements.* The portal is a product of its own, with an experience distinct from the consumer site, and it uses
the same booking engine, supplier layer, pricing, payments and ledger as the consumer application.

Already in place from Steps 1–4:
- **Agencies and their users** (1.1): `agencies` with a parent for sub-agents, the status machine (Pending, Under
  review, Approved, Rejected, Suspended, Inactive) with history, `agency_users` with agency roles (Agency
  Admin, Booking Agent, Accountant), the `b2b.*` permissions, a separate sign-in (`/api/b2b/auth/*`) and
  session.
- **Operations API** for agencies: list, detail, create, change status, add a user. The approval and rejection
  emails exist (1.6).
- **Booking engine** (1.2, 2.x): B2B bookings, owned by an agency and an agency user, for flights and buses.
  Booking is refused unless the agency is approved.
- **Pricing** (1.4): B2B channel rules, agency-specific rules, and `AGENCY_COMMISSION` capped at our margin.
  Rules have min and max amounts, and the commission is snapshotted on the booking.
- **Ledger and wallet** (1.5):
  - agency wallet, credit limit, top-up requests verified by finance, adjustments and credit changes through
    maker-checker;
  - statements with CSV;
  - commission credited to the wallet when a booking is ticketed;
  - refunds credited back.
- **Payments** (1.7): the wallet payment method for agency bookings, and separate B2C and B2B gateway
  configuration.
- **Finance and reports** (3.x): invoices and credit notes on every ticketed booking; agency receivable; agency
  sales and commission reports.
- **Operations screens:** wallets, top-ups and the approval queue.

Gaps against the spec's Step 5 list:
- **no Business app,** and **no B2B search or booking API.** Agency bookings exist only inside the API, so
  no agency can book;
- **no self-registration, documents, verification review or contracts.** Agencies are created by staff, and
  Operations has no agency screens apart from wallets;
- **no agency customers.** An agency can't keep its own customers and travellers, or book for them;
- **agencies can't see their pricing or set their own markup.** Operations can only set commission through
  generic pricing rules;
- **the wallet, statements and invoices have no portal screens.** Top-ups are bank transfer only, with no slip
  upload;
- **sub-agents are only a column.** There is no creation by the parent, no wallet allocation, no credit
  limits, no commission sharing and no hierarchy rules;
- **no B2B dashboard or reports, no agency staff management, and no Step 5 acceptance test.**

| Milestone | Scope |
|---|---|
| 5.1 | **Business app and onboarding.** New `apps/business` (YatraHyve Business): its own look, sign-in, password reset, permission-driven navigation, and served by nginx and Docker on its own host. Public agency registration: business details, PAN/VAT, contacts, the first Agency Admin, and documents (registration certificate, PAN/VAT, licence) kept in private storage, never in the public media library. Until approved, an agency sees only its application and can upload documents or answer questions. Operations → Agencies: list and filters, agency detail, document review (accept or reject each with a reason), status changes with reason (approve, reject, suspend, reactivate), and contracts and agreements (commission agreement, dates, signed copy). Everything is audited, and the agency is notified at each step |
| 5.2 | **B2B booking engine: flights and buses.** `/api/b2b` search, quote, book, pay and cancel on the same services the consumer site uses, priced for the B2B channel and the agency. Passengers and contact are those of the agency's customer. Pay from the wallet or credit, or a B2B gateway. Confirmation, e-ticket and invoice downloads; cancellation requests under the supplier's rules. Bookings are listed per agency (and per staff member), with filters. Portal screens: search, results with the agency's net price and commission, passengers, review and pay, booking list and detail. International flights, hotels and eSIM show as not yet available (Step 6) |
| 5.3 | **Agency customers.** Customers and saved travellers that belong to the agency (names, contacts, ID or passport details), chosen at booking, each with their booking history. Search and CSV export. They are kept separate from YatraHyve consumer accounts and are never used for YatraHyve marketing. Permission `b2b.customer.manage` |
| 5.4 | **Agency pricing, own markup and commissions.** *Your pricing* shows the agency's net price and commission per product and route, explained line by line. The agency's own markup (fixed or percent, per product and route) sits within the minimum and maximum Operations sets, and appears on the customer price and the documents the agency gives its customer. Operations → Agency detail: commission and agency-specific rules, published through the existing pricing approval. Commission tracking: earned on ticketing, reversed on refund, pending and paid, per booking and per period |
| 5.5 | **Wallet, credit and statements in the portal.** Balance, available funds, credit limit and outstanding amount. Top-up by bank transfer with a deposit slip, or by gateway (eSewa or Khalti on the B2B configuration, verified on the server). Transaction history with references; statements as CSV and PDF; invoices and credit notes for the agency's bookings; repaying credit used. Low-balance and credit alerts |
| 5.6 | **Sub-agents.** An approved agency creates sub-agents, and Operations oversees them. Sub-agents have their own users and permissions within what the parent allows. Wallet allocation is a ledger transfer from the parent's wallet, never an edited balance. The parent sets credit limits within its own. Commission sharing is the parent's share of a sub-agent's commission, posted in the ledger. The parent sees sub-agent booking history and performance. The hierarchy depth is configurable (one level by default); advanced hierarchies are Step 7 |
| 5.7 | **Dashboard, reports, staff and acceptance.** The B2B dashboard: total, today's and monthly bookings; sales; commissions; wallet and outstanding; pending, successful and cancelled bookings; refund status; recent transactions; and sales analytics, with date filters and CSV. Reports by product, route, staff member and sub-agent. Agency staff management (`b2b.users.manage`): invite, roles, disable, temporary passwords. Isolation tests: no agency, staff member or sub-agent sees data outside its scope. The Step 5 acceptance test, end to end on the stub airline and the mock bus operator. A portal mobile and accessibility pass |

**Decisions in this plan** (to confirm before the milestone that depends on each):
- **The agency's own markup is the agency's money (5.4).** YatraHyve takes its B2B price from the wallet. The
  agency's markup is collected by the agency from its customer, so it is shown on the agency's customer
  documents and in its reports, not posted as YatraHyve revenue. If agencies should instead collect through
  YatraHyve, the markup becomes a payable to the agency in the ledger.
- **Agency customers are the agency's data (5.3).** They aren't YatraHyve accounts, can't sign in, and are
  never added to YatraHyve marketing.
- **Gateway top-ups (5.5)** reuse the 1.7 adapters on the B2B gateway configuration. Fonepay and ConnectIPS
  stay disabled until there are merchant accounts.

**External dependencies:**
- a host name for the Business app;
- B2B merchant accounts with eSewa and Khalti for gateway top-ups (bank transfer works without them);
- legal confirmation that agency deposits aren't regulated stored value (noted in 1.5);
- Buddha Air confirming whether agency bookings need their own agent credentials or fares (the stub is used
  until then).


**Step 6 plan.** The spec's list: *international flights, hotels, eSIM through Airalo, travel insurance, vehicle
rentals, and tours and activities. Each new product must use the common booking, pricing, payment, supplier and
reporting infrastructure wherever applicable.* Every product is offered on the consumer site and in the Business
portal, and managed in Operations.

Already in place from Steps 1–5:
- **Booking engine** (1.2): bookings carry a product type, and each product has its own status machine. eSIM's
  machine already exists (pay, then delivery, no cancelling once delivered). The orchestrator handles expiry,
  payment, compensating refunds and cancellation for any product.
- **Supplier framework** (1.3, 3.4): adapters per product contract, stored credentials, modes (production,
  sandbox, test inventory), health checks, enable and disable, and production refusing test inventory.
- **Pricing** (1.4, 4.1, 5.4): rules scoped by product, channel, route and agency; coupons; agency commission and
  own markup; quotes snapshotted on the booking.
- **Payments, ledger, finance** (1.5, 1.7, 3.5): gateways, wallet and credit, supplier payables, invoices and
  credit notes, refunds and reconciliation, all independent of the product.
- **Reports** (3.2, 5.7) have a product dimension; the portal catalog already lists international flights,
  hotels and eSIM as *not yet available*; airports carry a country.

Gaps:
- **only three product types** (flight, bus, eSIM). Hotels, insurance, rentals and tours have no type, status
  machine or detail tables;
- **everything is in rupees.** Nothing records a supplier price in dollars, an exchange rate or the difference
  when a foreign supplier is paid;
- **flights are domestic only.** There is no contract for a GDS or aggregator (offers, fare rules, passports,
  connections, void);
- **no eSIM, hotel, insurance, rental or tour contract, adapter, screen or document;**
- **no supplier credentials** for any Step 6 product (see External dependencies). As with buses, each product
  gets a clearly labelled test supplier, never presented as live and refused in production.

| Milestone | Scope |
|---|---|
| 6.1 | **Product foundations.** New product types HOTEL, INSURANCE, RENTAL and TOUR, with status machines, detail tables and labels everywhere a product is shown (Operations, reports, invoices, notifications, the portal). Supplier prices in foreign currency: an exchange-rate table set by Finance through maker-checker, with a buffer, and the rate snapshotted on the quote; customers and agencies still pay in rupees. The supplier payable is recorded in the supplier's currency, and the difference at settlement goes to an exchange gain-or-loss ledger account. Product switches per channel in Operations, so the catalog shows what is really available. Shared pieces for the products that follow: traveller documents (passport and expiry), vouchers as PDF, and supplier booking references |
| 6.2 | **Travel eSIM (Airalo).** An eSIM contract shaped after Airalo's published partner API (packages by country or region, data, validity, networks, order, QR code and installation details, order status), checked against Airalo's sandbox before anything is called live; a test supplier until then. Consumer and portal: search by destination, compare packages, buy, and receive the QR code and installation steps by email and on the booking. Delivery runs as a job with retries; a failed delivery goes to Operations and is refunded if not fixed. Operations: package sync, pricing and order follow-up |
| 6.3 | **International flights.** A contract for a GDS or aggregator: offer-based search (one-way, return, connections), fare rules and baggage, a price check before booking, order with passport details, ticketing, void and cancellation, and refunds under the fare rules. A test supplier; the live adapter waits for a provider. Consumer and portal search, results, passengers with passport validation, review and pay, e-ticket. Domestic routes keep going to the domestic airlines |
| 6.4 | **Hotels.** A hotel contract: search by destination, dates, rooms and guests; hotel details, amenities and photos; room rates with board and cancellation deadlines; a rate check, booking, voucher, cancellation and retrieval. A test supplier. Consumer and portal search, hotel page, rooms, guests, pay, voucher; free cancellation until the deadline, the supplier's charge after it |
| 6.5 | **Tours and activities.** YatraHyve's own inventory and partner tour operators, managed in Operations: packages (tours, treks, adventure, local experiences) with itineraries, inclusions, departures with capacity, group and child prices, and optional guides; content and photos through the CMS. It goes through the supplier layer as an own-inventory supplier, so the booking, pricing, payments and reports are the same. Consumer and portal: browse, departure, travellers, pay, voucher. The homepage's featured packages section (waiting since 4.3) |
| 6.6 | **Travel insurance.** An insurer contract: a quote by destination, dates and travellers' ages; cover options; the policy issued with its document; cancellation within the free-look period. Offered on its own and as an add-on to international flights and tours. A test insurer, and switched off until YatraHyve may sell insurance (see Decisions) |
| 6.7 | **Vehicle rentals.** Rentals from partner companies: vehicle categories, pickup and drop-off, dates, with driver, the driver's requirements, price and cancellation terms. A rental contract and a test supplier, with partners' fleets managed in Operations where they have no API. Consumer and portal booking, voucher, booking management |
| 6.8 | **Step 6 acceptance.** End-to-end tests per product on both channels: search, quote, book, pay (gateway and wallet), deliver, cancel and refund, with invoices, commission, ledger checks and reports. Regression of flights and buses, isolation for agencies, a mobile and accessibility pass on the new screens, and an activation checklist per supplier |

**Decisions in this plan** (to confirm before the milestone that depends on each):
- **Order.** eSIM comes first because its lifecycle already exists and Airalo publishes its API. International
  flights and hotels follow, then tours, insurance and rentals. Any milestone can move up when its supplier's
  credentials arrive.
- **Rupees only (6.1).** Customers and agencies pay in NPR, at Finance's exchange rate plus a buffer, fixed when
  the quote is made. Selling in other currencies is Step 7.
- **Airalo (6.2).** The contract follows Airalo's public documentation, but nothing is called live until the
  sandbox confirms each call. Until then it is the test supplier.
- **Tours are YatraHyve's own inventory (6.5),** run through the supplier layer, and are confirmed at once while
  a departure has places. If operators must confirm each booking instead, a booking waits for them as a request.
- **Insurance stays switched off (6.6)** until it is confirmed that YatraHyve may sell it (Nepal's insurance
  regulator, or an insurer's agency agreement).
- **Rentals come with a driver (6.7).** Self-drive can be added later.

**External dependencies:**
- **Airalo** partner account and sandbox credentials;
- **international flights:** a GDS or aggregator account, plus IATA or consolidator ticketing arrangements;
- **hotels:** a hotel supplier account (a bedbank or a channel manager);
- **insurance:** an insurer partnership and the regulator's permission;
- **rentals and tours:** partner agreements, and partners' fleets or APIs;
- **foreign payments:** how suppliers are paid in foreign currency under Nepal Rastra Bank rules, and whether
  card payments in foreign currency are needed.

**Step 7 plan** (confirmed 2026-12-06). The spec's list: *white-label travel portals, public booking APIs, corporate
travel management, advanced agency hierarchies, supplier distribution, advanced analytics, international market
expansion, multi-currency support and multi-language support. These features should build on the existing
platform rather than create separate systems.*

Already in place from Steps 1–6:
- **One booking engine for every product and channel** (1.2, 6.x): bookings carry a channel (B2C, B2B) and an
  owner (customer or agency). Every product has its own status machine, offers bound to whoever searched them
  (6.8), and idempotent booking.
- **Agencies** (5.x): verification, users and roles, wallet and credit, own markup, commission, sub-agents one
  level deep (`AGENCY_HIERARCHY_MAX_DEPTH`, up to 3), reports and statements.
- **Pricing** (1.4, 4.1, 5.4): rules scoped by product, channel, supplier, route and agency; coupons.
- **Exchange rates** (6.1): Finance's rates with a buffer through maker-checker, snapshotted on each quote. The
  ledger records foreign amounts next to rupees and has an exchange gain-or-loss account.
- **Supplier layer** (1.3, 3.4): adapters per contract, own inventory for tours and rentals (6.5, 6.7), supplier
  agreements and settlement terms.
- **CMS** (Step 4): pages, offers and SEO for the consumer site; **reports** (3.2, 5.7) by product, channel,
  agency and supplier, with CSV export.

Gaps:
- **One language:** English only. Screens, emails, PDFs and CMS content have no translations.
- **One currency at the till:** prices are shown and charged in rupees, and every gateway (eSewa, Khalti, Fonepay,
  connectIPS) settles in rupees.
- **One brand:** the consumer site is YatraHyve's only. Agencies have no logo, colours, domain or storefront.
- **No machine access:** agencies and partners can only book through the portal. There are no API keys, no
  versioned public contract and no webhooks.
- **No corporate accounts:** companies, employees as travellers, travel policies, approvals, cost centres or
  monthly billing.
- **Shallow hierarchies:** at most three levels, no pricing rules a parent sets for its whole branch, no branch
  reports, and sub-agents can't be moved.
- **No outward distribution:** YatraHyve's own inventory (tours, rentals) can't be offered to other sellers at
  net rates.
- **Reports, not analytics:** no conversion funnel, no supplier performance, no saved or scheduled reports.

| Milestone | Scope |
|---|---|
| 7.1 | **Languages.** Message catalogues for the consumer site and the Business portal, plus emails, SMS and PDFs. English and Nepali first; adding a language means adding a catalogue, not changing code. The customer's and the agency user's language is stored and used for notifications. CMS content per language with a fallback to English, language URLs and `hreflang`. Operations stays in English |
| 7.2 | **Markets and currencies.** A market is a country with its default language, display currencies, payment methods, phone and address formats, and legal pages. **Display currency** on the consumer site and portal at Finance's rates, clearly marked as approximate while the charge stays in rupees. **Selling in a foreign currency** is an optional step that needs a gateway able to charge it (see Decisions): it adds a charge currency on the quote, the payment and the invoice; rupees stay the ledger's base, with the foreign amount and exchange difference recorded |
| 7.3 | **Public booking API.** A versioned contract (`/api/v1`) over the same services, for all eight offerings: search, offer check, book, pay from the wallet, retrieve, documents, cancellation quote and cancel. API clients belong to an agency, with keys stored hashed, scopes, an IP allowlist, per-client rate limits, idempotency keys and a call log. **Webhooks** (booking confirmed, failed, cancelled, refunded) are signed and retried. A **sandbox** key works only against the test suppliers. An OpenAPI document and a developer page in the portal (keys, webhooks, logs), with Operations able to suspend a client |
| 7.4 | **Supplier distribution.** YatraHyve's own inventory offered to outside sellers through the 7.3 API: tours and rentals first, and contracted hotels if any. Distributors are agencies with net-rate agreements and optional allotments, plus an availability and content feed. Their bookings use the normal lifecycle and their settlement uses the agency ledger (wallet or credit). Operations sees sales per distributor |
| 7.5 | **Advanced agency hierarchies.** Depth set per agency group rather than by one env value, branch-wide pricing rules and markups a parent sets for everything under it, branch reports and consolidated statements, moving a sub-agent to another parent (with its wallet and bookings kept), and permission templates for sub-agent roles |
| 7.6 | **White-label portals.** An approved agency gets its own consumer storefront on the existing consumer app: subdomain or its own domain (with certificate), logo, colours, contact details, which products to sell, its own markup, and a few CMS pages. Bookings belong to the agency on a new B2B2C channel, using its pricing and commission. Customers' accounts are kept per storefront. Emails, PDFs and vouchers carry the agency's brand, with YatraHyve shown as the booking platform. Who collects the payment is a decision below. Operations approves storefronts and can take one down |
| 7.7 | **Corporate travel management.** A company account in the Business app (an account type, not a new app). Employees are travellers with their profiles and documents. Travel policies cover cabin, hotel stars, price caps, booking lead time and allowed products. Out-of-policy bookings go to an approver, with an approval chain and reasons. Cost centres and trip purposes. Billing on credit with a monthly invoice and statement, plus reports per employee, department and cost centre. A travel agency can manage corporate clients as a sub-account |
| 7.8 | **Advanced analytics.** First-party events (search, results, offer viewed, checkout, payment, abandon), with marketing consent respected and nothing personal. Funnels and conversion per product, route and channel. Supplier performance: failures, response times, confirmation time, refusals and refund delays. Margins by product, supplier and agency, and agency performance. **Saved and scheduled reports** emailed as CSV. Operations dashboards for these; agencies see their own funnel and margins |
| 7.9 | **Step 7 acceptance.** End-to-end tests for each capability: languages, currencies, the public API with webhooks, distribution, hierarchies, a white-label storefront, the corporate approval flow and analytics. Then a regression of Steps 2–6, isolation between agencies, storefronts, API clients and companies, a mobile and accessibility pass, and a go-live checklist per capability |

**Decisions in this plan** (confirmed 2026-12-06, including YatraHyve collecting white-label payments):
- **Order.** Languages and markets come first because white-label sites, the API and corporate screens all
  depend on them. The public API comes before distribution, which runs on it. Hierarchies come before
  white-label and corporate, which reuse branch pricing and reports. Analytics comes last, though its event
  capture can start earlier.
- **Languages (7.1):** English and Nepali first. Hindi or Chinese wait for a market that needs them.
- **Currencies (7.2):** display-only first, with charges in rupees. Charging in a foreign currency needs an
  international card acquirer and Nepal Rastra Bank's rules on foreign-currency receipts, so it is built only if
  confirmed.
- **Public API audience (7.3):** agencies first, using their own wallet and credit. Outside partners become
  distributors in 7.4.
- **White-label payments (7.6):** **YatraHyve collects** through its own gateways as the
  platform, and the agency's margin goes to its wallet, like commission. That reuses payments, refunds and the
  ledger. The agency's own gateway (the agency as merchant, with per-agency gateway credentials and
  reconciliation) is not planned.
- **Corporate (7.7):** an account type in the Business app, with companies served directly by YatraHyve or
  through a travel agency.
- **Supplier distribution (7.4):** meant as distributing YatraHyve's own inventory outward, not resale of
  third-party suppliers' content, which their contracts usually forbid.

**External dependencies:**
- **Translations:** a Nepali translator or reviewer for the catalogues and legal pages.
- **Foreign-currency charging:** an international card acquirer, and Nepal Rastra Bank's position on
  foreign-currency receipts.
- **White-label domains:** DNS and certificates for agencies' own domains (an ACME-capable proxy), and terms of
  use for storefronts.
- **Distribution:** permission in supplier contracts for anything resold. Own inventory needs none.
- **Corporate:** legal terms for corporate credit and monthly invoicing.
- **Analytics:** a privacy notice covering first-party analytics.

---

## 1.0 — Repo hygiene & rename (2026-12-03)

**Completed**
- Imported eYatra from `~/Desktop/BuddhaAir` (newest of the four copies; the original is left untouched as a fallback).
- `git init` on `main`; baseline committed unmodified so every later change is a reviewable diff.
  Verified that no `.env`, `.data/` (dev DB, media) or other secrets are tracked.
- Renamed eYatra → **YatraHyve** everywhere in source, config, Docker, nginx and docs:
  package scope `@eyatra/*` → `@yatrahyve/*`, UI copy, CSRF header value (`X-Requested-With: yatrahyve`),
  Postgres DB/user name in `docker-compose.yml`, localStorage keys, logger service name, preview token audience.
- New booking references are `YH` + 6 chars; legacy `EY…` references are still accepted by the API and the
  manage-booking page.

**Applications updated:** all (rename only, no behaviour change besides the reference prefix).
**Database changes:** none (reference column is `varchar(12)`, no constraint on the prefix).
**API changes:** `REF` validation accepts `^(EY|YH)[A-Z0-9]{6}$`.

**Tests:** `npm test` 93/93 pass · `npm run typecheck` clean (4 apps) · `npm run build` succeeds (api + 3 SPAs).

**Outstanding / notes**
- Contact email `support@yatrahyve.com.np` and the `yatrahyve.com.np` domain are **placeholders** carried over
  from the eYatra placeholders. Set the real ones in CMS → Footer and `SMTP_FROM`.
- Local-only files that are not in git were copied as-is and still carry the old name: `apps/api/.env`
  (bootstrap emails `admin@eyatra.local`, `cms@eyatra.local`) and the dev database in `apps/api/.data/`
  (its CMS content was seeded with eYatra copy). To start clean: move `apps/api/.data` aside, update the
  bootstrap emails in `.env`, then `npm run db:seed -w @yatrahyve/api`.
- Existing Docker volumes created with the old `eyatra` Postgres user won't match the renamed compose file;
  there is no deployed environment yet, so this only matters for a local `docker compose` run.
- `npm audit` reports advisories in dev dependencies; to be reviewed during 1.1 (done, see 1.1).

**External dependencies:** unchanged; see the risks section in the assessment.
**Next:** 1.1 Identity & RBAC.

---

## 1.1 — Identity & RBAC (2026-12-03)

Design and how-to: [identity-rbac.md](identity-rbac.md).

**Completed**
- **One staff identity** (`staff_users`) for Operations and CMS. App access comes from `ops.access` /
  `cms.access`, and each app keeps its own cookie and secret.
- **Permission-based RBAC.** There are 57 permissions in code and 17 built-in roles (14 staff, 3 agency); roles
  and grants are stored in the DB and editable. Every Operations endpoint now checks a specific permission
  instead of a role name. The CMS capability matrix is now `cms.*` permissions on the same roles.
- **Escalation guards:** you can grant only what you hold, only a Super Admin can manage Super Admin, and
  nobody can change their own access.
- **Session revocation** for staff and agency users (`token_version`, checked on every request).
- **Maker-checker approvals** (policies, requests, approve/reject/cancel, 72 h expiry, one decision wins).
  Marking a refund as paid out now needs a second person by default.
- **Agency foundation:** agencies (with sub-agents), status machine with history, agency users and roles,
  Operations API, and Business sign-in API (`/api/b2b/auth/*`). The portal UI comes in Step 5.
- **Operations UI:** new Staff, Roles & permissions (with approval policies) and Approvals screens. The
  sidebar and actions follow the signed-in person's permissions.
- **CMS UI:** "CMS Administrator" replaces the CMS's own "Super Admin". People who also work in Operations
  are shown as managed there.
- Wordmark updated from "eYatra" to "YatraHyve" in the Operations, CMS and shared logo (missed in 1.0).

**Database changes**
- `0003_identity_rbac`: new tables `staff_users`, `permissions`, `roles`, `role_permissions`,
  `staff_user_roles`, `agencies`, `agency_status_history`, `agency_users`, `agency_user_roles`,
  `approval_policies`, `approval_requests`, plus `users.token_version`. Data migration copies admin and CMS
  accounts, keeping IDs; same-email accounts are merged.
- `0004_drop_legacy_staff_tables` (hand-ordered): re-points CMS ownership columns to `staff_users`, then
  drops `admin_users` and `cms_users`.
- Verified on a copy of the real dev database: both accounts kept their IDs and mapped roles, no content was
  orphaned, and re-running the boot sync is idempotent.

**API changes**
- Operations: `/api/admin/users`, `/roles`, `/approval-policies`, `/approvals`, `/agencies`. Every existing
  endpoint is permission-guarded. `POST /refunds/:id/process` returns **202** when it goes to approval.
- `/api/admin/auth/me` and `/api/cms/admin/auth/me` now return roles and permissions.
- New `/api/b2b/auth/login|logout|me`.
- New env: `AGENCY_JWT_SECRET` (required in production, must differ from the others) and `PUBLIC_BUSINESS_URL`.

**Tests:** 104/104 pass (93 existing, updated for permissions, plus 11 new: catalogue, enforcement,
revocation, escalation, roles, maker-checker, agencies/B2B sign-in, merge migration on a fresh DB).
Typecheck is clean and the build succeeds. Checked in the browser against a throwaway database:
- Sign in to Operations.
- Create a Finance Executive from the Staff screen.
- Roles and Approvals screens.
- Narrowed sidebar for the Finance Executive.
- CMS refuses that person ("no access to YatraHyve CMS").
- Super Admin can use the CMS.

**Security:** `sanitize-html` (used for CMS rich text) was upgraded 2.17.5 → 2.18.2 for four moderate XSS
advisories. Production dependencies now audit clean. The remaining advisory is `esbuild` inside
`drizzle-kit`, which affects dev servers only and needs a breaking upgrade; deferred.

**Outstanding / notes**
- Customer sessions don't check `token_version` yet (column added). Wire this in with customer account
  work in Step 2.
- Permission changes reach other API instances within 2 s (per-instance cache). That's fine for now, and
  can be revisited with Redis in 1.6.
- Wallet and credit-limit approvals have policies but no handlers yet; these arrive with the ledger in 1.5.
- Agency onboarding screens (documents, KYC, contracts) are deferred to Steps 3/5; API only for now.
- Cookie names keep the legacy `ey_` prefix (`ey_admin`, `ey_cms`, `ey_session`). Renaming them would sign
  everyone out, so do it before launch if wanted.
- Failed or denied sign-ins show as "System" in CMS activity because there is no signed-in actor yet. The
  audit entry still records who it was: the masked email for a failed attempt, the account for a denied one.
- The local `.env` / dev database still use the `@eyatra.local` bootstrap emails (see 1.0).

**External dependencies:** none new.
**Next:** 1.2 Booking core generalisation.

---

## 1.2 — Booking core generalisation (2026-12-03)

Design: [booking-workflow.md → Products and channels](booking-workflow.md#products-and-channels-since-12).

**Completed**
- `bookings` is now a product-neutral order header: `product_type` (FLIGHT, BUS, ESIM), `channel` (B2C,
  B2B), `agency_id` and `agency_user_id`. The flight-only columns are nullable, but the database still
  requires them for flights.
- A status machine per product in `packages/shared` (`PRODUCT_LIFECYCLES`), with per-product labels. The
  flight machine is identical to before, which a test asserts. Bus and eSIM have their own machines.
- `transition()` checks the booking's own product. New orchestrator handles header creation (idempotent,
  agency checks), hold and payment-window expiry for every product, and compensating refunds.
- Four of the five hand-written refund inserts now go through `queueRefund`, which caps every refund at the
  captured amount. Behaviour is otherwise unchanged. The fifth, a refund for a paid superseded payment
  attempt in the reconciliation job, runs outside a transaction and is left as it was.
- The flight booking service accepts an `owner`, so an approved agency's user can book through the same flow.
- Operations: the bookings list has a Channel filter and Agency/product tags, and the booking detail shows
  the agency. Demo data includes agency bookings.

**Database changes:** `0005_booking_core`, additive only. It adds 4 columns with defaults, 2 FKs, 2 indexes
(`product_type, status` and `agency_id, created_at`) and 3 CHECK constraints, and drops NOT NULL on 5
flight columns. Verified on a copy of the real dev database: all 3 existing bookings became FLIGHT / B2C
and passed the flight check.

**API changes**
- `GET /api/admin/bookings` accepts `product`, `channel` and `agencyId`, and rows include `productType`,
  `channel` and `agencyId`.
- Booking summaries (customer and Operations) include `productType`, `channel` and `agency`.
- No endpoint was removed or renamed.

**Tests:** 115/115 pass (104 existing, unchanged, plus 11 new: flight machine unchanged, machines closed,
eSIM rules, DB constraints with a positive control, header creation, per-product transitions, bus/eSIM
expiry, refund cap, agency approval gate and B2B flight booking, B2C defaults, 0005 backfill on a
pre-0005 database). Typecheck is clean and the build succeeds. Checked in the browser: the design preview
shows the Channel filter and the Agency tag in the list and on the detail page.

**Outstanding / notes**
- There is no B2B booking endpoint yet. The service supports agency bookings, and the portal and API come
  in Step 5. Agency payment (wallet/credit) depends on 1.5 and 1.7.
- Bus and eSIM have machines but no detail tables or adapters. Those arrive with the products (Step 2 bus,
  Step 6 eSIM), designed against the supplier contracts from 1.3.
- The eSIM rule "no cancellation once delivered" is an assumption. Revisit when the supplier (e.g. Airalo)
  terms are known.
- `BookingSummary` stays flight-shaped (`tripType`, `segments`). A per-product detail block will be added
  when the second product ships.
- Staff actions are still recorded as actor type `admin` in the booking timeline, kept for compatibility
  with existing history.
- Money columns stay as they are. The immutable price snapshot (`price_quotes`) comes with the pricing
  engine in 1.4.

**External dependencies:** none new.
**Next:** 1.3 Supplier framework.

---

## 1.3 — Supplier framework (2026-12-03)

Design: [suppliers.md](suppliers.md).

**Completed**
- **Supplier contract.** A `SupplierAdapter` base (code, product, mode, configured, health check) that
  `IAirlineProvider` now extends. `SUPPLIER_DEFINITIONS` lists the suppliers. Buddha Air is wrapped, gaining
  `mode()` and a sector-list health check; its booking logic is unchanged.
- **Suppliers in the database.** Each supplier has a row, created at boot without overwriting Ops changes.
  Operations can switch a supplier off: no new searches or bookings, while existing bookings are still
  serviced. Operations can also tune its limits. Endpoint and mode stay in deployment config.
- **Encrypted credentials.**
  - AES-256-GCM, bound to the supplier, with key rotation (re-encrypted at boot).
  - Write-only API. The audit log records field names only.
  - Stored values override env, and env remains the fallback, so existing setups keep working.
- **Rate limit and circuit breaker** per supplier in the shared HTTP client. Only availability failures
  trip it. A refused request is never sent and is logged as `CIRCUIT_OPEN` or `RATE_LIMITED`. Safe for
  ticketing: the booking stays pending and reconciles.
- **Health:** scheduled and on-demand probes, plus circuit events, kept for 7 days. A derived health status
  is shown in Operations.
- **Test inventory:** mock/stub suppliers are labelled in Operations and in `/api/meta` (`testInventory`).
  Production refuses to start, or to enable a supplier, if it would run a mock.
- **Operations → Suppliers** replaces "Airline integrations" (`/airlines` redirects). It adds:
  - Health and circuit state, with "Resume now".
  - Switch on/off.
  - Credential sources, with a write-only update drawer.
  - Rate-limit and breaker settings.
  - "Check connection now".
  - The 24 h monitoring and the API call log are kept.

**Database changes:** `0006_suppliers` adds `suppliers`, `supplier_credentials` and `supplier_health`. It's
additive. Verified on a copy of the real dev database: it applies, and running the supplier sync twice
leaves one `buddha-air` row.

**API changes**
- New `/api/admin/suppliers` endpoints; see [suppliers.md](suppliers.md#operations-api-apiadminsuppliers).
- `/api/admin/api-logs` accepts the `CIRCUIT_OPEN` and `RATE_LIMITED` outcomes.
- `/api/admin/system` airlines include `enabled` and `mode`.
- `/api/meta` airlines include `testInventory`, and `configured` is false while a supplier is switched off.
- New env: `SUPPLIER_CREDENTIALS_KEY` (required in production, validated as 32 bytes),
  `SUPPLIER_CREDENTIALS_KEY_PREVIOUS` and `SUPPLIER_HEALTH_INTERVAL_SECONDS`.

**Tests:** 127/127 pass: 115 existing, 1 config test updated for the new required key, and 12 new:
- Encryption round trip, context binding, tamper detection and rotation.
- Rate limit; breaker open, half-open single trial and recovery.
- Supplier list hides values.
- Permission enforcement.
- Stored credentials are encrypted and actually used (the stub rejects a wrong password), audited without
  values, and can be cleared.
- Switching off stops searches.
- Health check and history.
- Production refuses a mock.
- Circuit opens against an unreachable supplier, stops sending, records it, and resets.
- Required, well-formed key.

Typecheck is clean, the build succeeds, and production dependencies audit clean. Checked in the browser
against a throwaway database with the stub:
- The Suppliers page shows Test inventory.
- "Check connection now" turns it Healthy.
- Credentials are saved through the drawer and shown as "Stored (encrypted)".
- Flight search still works with the stored credential.

**Outstanding / notes**
- Rate limits and circuit state are **per API instance**. With N instances the supplier can see up to N ×
  the limit, and each instance probes health on its own schedule. A shared store (Redis) comes in 1.6
  with the durable jobs work.
- `priority` is stored but not used yet. Search still fans out to every enabled flight supplier. It
  becomes meaningful when a second supplier serves the same route.
- Buddha Air's real rate limit is unknown. The default is 300/min; confirm it with Buddha Air and set it in
  Operations.
- `supplier.manage` (credentials) has no maker-checker step. It can be added to `APPROVAL_ACTIONS` if
  you want two-person control over supplier credentials.
- Payment gateway credentials still come from env only. They move to the same mechanism with 1.7.

**External dependencies:** a production `SUPPLIER_CREDENTIALS_KEY` in your secret manager.
**Next:** 1.4 Pricing engine.

---

## 1.4 — Pricing engine (2026-12-03)

Design: [pricing.md](pricing.md).

**Completed**
- **Pricing rules** replace the hard-coded commission and fee.
  - Kinds: airline commission passed on, markup, service fee, discount, agency commission.
  - Each is fixed (NPR per passenger) or a percentage, with optional min/max caps.
  - Scope: product, supplier, channel, agency, passenger type, route and sale window, plus a priority.
  - One rule of each kind applies per passenger: priority, then the most specific, then the newest.
- **Deterministic engine** (`modules/pricing/engine.ts`), pure and in paisa. The airline Net Fare maths is
  unchanged. Safeguards:
  - A discount can't take the price below the supplier cost.
  - Agency commission comes out of our margin and never changes the customer price.
- **Maker-checker.**
  - Publishing and retiring a rule need a second person (`pricing.rule.publish`, on by default).
  - Approval applies only to the version that was requested, and a pending draft is locked.
  - Live rules are never edited in place: duplicate, publish, retire.
- **Immutable quotes.**
  - Each booking gets a `price_quotes` snapshot (lines + full rule definitions).
  - A trigger blocks UPDATE/DELETE, and a CHECK enforces the balance.
- **Price consistency.**
  - A consumer pays exactly the price shown at search, even if rules change before they book.
  - Revalidation re-prices with the booking's own rules, so only a real airline change raises
    `FARE_CHANGED`.
- **Env constants migrated.** If the rules table is empty at boot, `FARE_COMMISSION_*_NPR` and
  `PLATFORM_SERVICE_FEE_NPR` become live rules, so prices are identical after upgrading. After that the env
  values are ignored, with a warning.
- **Operations → Pricing** (new):
  - Live, Drafts and Retired tabs.
  - Rule drawer.
  - Publish and retire, through approval.
  - Duplicate.
  - A **Price check** panel (live rules, or "as if this draft were live").
- **Elsewhere in Operations:**
  - Booking detail has a **Price quote** panel and a YatraHyve revenue stat (pricing access only).
  - The dashboard shows "YatraHyve revenue (30d)".
- **Customer side:** the website, checkout and e-ticket show markup with our service fee, and our discount
  separately from the airline discount.

**Database changes:** `0007_pricing` adds:
- `pricing_rules`, with CHECKs for kinds, percentages, caps, windows and the agency/B2B scope.
- `price_quotes` and `price_quote_lines`, with the append-only trigger.
- `bookings.markup_total`, `discount_total` and `agency_commission_total` (default 0).

It's additive. Verified on a copy of the real dev database: it applies, the 3 existing bookings get zeros,
both triggers are present and the approval policy is created. Your `.env` has no legacy pricing values, so
no rules were created and prices are unchanged.

**API changes**
- New `/api/admin/pricing` endpoints; see [pricing.md](pricing.md#api-apiadminpricing).
- `GET /api/admin/bookings/:ref` adds `priceQuotes` and `internal.markupTotal`, `discountTotal` and
  `agencyCommissionTotal`.
- `GET /api/admin/dashboard` adds `revenue.platformRevenue30d`.
- `/api/admin/system` no longer echoes the env commission and fee.
- `FareBreakdown` (search, booking) gains `markup` and `discount`. The total per passenger is net + markup
  + service fee − discount.
- New permission `pricing.view`. `pricing.manage` is now marked sensitive. New approval action
  `pricing.rule.publish`.

**Tests:** 143/143 pass. That's 127 existing, with the old `priceOffer` test replaced by engine tests, plus:
- **9 engine unit tests:**
  - With no rules, the price is the net fare.
  - The old service-fee behaviour.
  - Commission through the VAT base.
  - Percent caps and rounding.
  - The discount floor.
  - Rule choice order.
  - Scope.
  - Agency commission.
  - Totals balance across segments.
- **8 integration tests:**
  - Empty start.
  - Validation.
  - Permissions.
  - Maker-checker: locked draft, no self-approval, goes live only after approval.
  - A booking keeps its search price after a rule change, and its quote is stored and immutable.
  - Revalidation uses the booking's rules.
  - Duplicate and delete.
  - Env seeding: once, with the same prices.

Typecheck is clean and the build succeeds. Checked in the browser against a throwaway database seeded
from the env values (150 fee, 125 commission):
- The two seeded rules show as live.
- A price check gives the correct net fare: 7,138.75.
- A 2% route markup draft, capped at 100, previews at +100.
- Publish goes to Approvals ("Requested by you").
- A real booking shows its Price quote panel with NPR 300 revenue.

**Outstanding / notes**
- **Tax on our fees.** VAT on YatraHyve's markup and service fee is not calculated. Confirm the treatment
  with your accountant before charging fees in production.
- **Existing roles.** Roles already in a database don't get `pricing.view` automatically (grants are data
  once seeded). Add it in Roles & permissions where needed. Super Admin always has it.
- **Not yet covered:**
  - Per-booking (not per-passenger) amounts.
  - Coupons / promo codes (Step 4, with CMS promotions).
  - The agency's own markup (Step 5).
  - A B2B search price: there's no agency search endpoint yet.
- **Ledger.** Quotes record agency commission and platform revenue, but nothing posts them to a ledger yet.
  That is 1.5 (done: see above).

**External dependencies:** none new. Confirm the Buddha Air commission cap before creating commission rules.
**Next:** 1.5 Ledger & wallet.

---

## 1.5 — Ledger & wallet (2026-12-03)

Design: [ledger.md](ledger.md).

**Completed**
- **Double-entry ledger.** Every money movement is a journal with a unique reference (`JN…`) and an
  idempotency key, whose signed entries sum to zero. Accounts cover agency wallets, customer funds, refunds
  payable, supplier payable, YatraHyve revenue, gateway clearing, bank, cancellation suspense and manual
  adjustments.
- **Booking money is posted automatically.**
  - A verified payment, a ticket, an approved refund and a paid refund each post a journal.
  - Ticketing splits the customer price into supplier net fare, our revenue and, for B2B, agency commission.
  - Postings are derived from the booking's facts after each commit and are idempotent. A ledger error never
    breaks a booking.
- **Database guarantees** (triggers, so they hold outside the service too):
  - Journals, entries and credit limits are append-only.
  - Balances change only through entries; a direct balance UPDATE is rejected.
  - A journal that doesn't balance can't commit.
- **Agency wallets**: balance, credit limit, available, outstanding. Spending locks the wallet row.
- **Top-ups**: the agency (Business portal API) or finance records a deposit; finance verifies it against the
  bank statement, which credits the wallet. A staff-recorded deposit needs a second person. One claim per
  deposit reference.
- **Manual adjustments and credit limits** go through maker-checker (`finance.wallet.adjust`,
  `finance.credit.manage`, both on by default). Journals record requester and approver.
- **Statements**: opening and running balance for any period in Nepal time, JSON or CSV
  (formula-injection safe), for Operations and the agency. Viewing is audited.
- **Hourly integrity check** (`LEDGER_CHECK_INTERVAL_MINUTES`): posts missing booking journals, compares
  every cached balance with its entries, finds unbalanced journals, stores the result.
- **Operations UI** (new): Ledger (check, balances, journals), Agency wallets, wallet detail (statement +
  CSV, top-ups, credit history, journals; Record deposit, Adjust, Credit limit), Top-ups queue with a nav
  badge, and a Ledger panel on booking detail. All four screens have demo data in the design preview.

**Database changes:** `0008_ledger` adds `ledger_accounts`, `ledger_journals`, `ledger_entries`,
`credit_limits`, `topup_requests` and `ledger_checks`, with their triggers. It's additive.

Verified on a copy of the real dev database:
- It applies, and all 7 triggers are present.
- The first check backfilled 6 journals for the 3 existing ticketed bookings (payment + ticket each) and
  reported the ledger balanced. A second run posted nothing.
- Supplier payable equals gateway clearing (NPR 29,685): those bookings had no fees or markup.

**API changes**
- New `/api/admin/finance` endpoints and Business portal wallet endpoints (`/api/b2b/wallet…`); see
  [ledger.md](ledger.md#api).
- `GET /api/admin/dashboard` adds `totals.pendingTopups`.
- New permission `finance.topup.verify` (sensitive), default for Finance Manager and Finance Executive.

**Tests:** 154/154 pass (143 existing + 11 new ledger integration tests):
- DB guarantees: no direct balance edit, no edits or deletes of entries/journals, unbalanced journal rejected.
- Idempotent posting; unbalanced input refused.
- Top-up: agency request, duplicate reference refused, verify credits the wallet, double verify refused.
- Staff-recorded top-up needs another person; rejection needs a reason; agency can withdraw.
- Agency scope and permissions.
- Adjustment and credit limit through maker-checker; spending on credit; insufficient funds; repeat debit
  posts once.
- Statement: opening, running and closing balances, period validation, CSV.
- Booking postings: payment, ticket (supplier payable = net), refund queued and paid.
- The check backfills a booking with no journals and reports the ledger balanced (trial balance = 0).

The tests found three bugs before they could ship, all fixed:
- The balance trigger referenced a column that doesn't exist on one of its two tables, so **every** posting
  failed (and the safe wrapper hid it).
- Two raw-SQL subqueries compared against the wrong table's `id`, so wallet summaries and the check read zero.
- A repeated wallet debit failed the funds check instead of returning the existing journal.

Typecheck is clean and the build succeeds. Checked in the browser against a throwaway database:
- Verified a deposit recorded by another finance user; the wallet showed NPR 50,000.
- Requested a NPR 350 debit: Approvals showed it, the balance stayed unchanged.
- "Run check now" reported the ledger balanced.
- The CSV statement downloads with Nepal-time dates (this check led to that fix).

**Outstanding / notes**
- **Wallet payments.** Paying for a booking from the wallet, and refunds to the wallet, are in the service but
  not wired: the wallet payment method comes in 1.7, the portal booking and wallet screens in Step 5.
- **Settlement.** Supplier payable, gateway clearing and cancellation suspense accumulate. Settling them
  against bank statements and recovering ticketed refunds from the supplier is not built yet.
- **Existing roles.** Roles already in a database don't get `finance.topup.verify` automatically. Add it in
  Roles & permissions. Super Admin always has it.
- **npm audit** now lists 4 moderate advisories, all in dev-only build tools (esbuild inside `drizzle-kit`
  and `tsup`; dev-server issues, nothing shipped). They were published after 1.4; no dependency changed here.
  The offered `--force` fix downgrades drizzle-kit and would break migrations, so wait for upstream releases.
- **Postings follow the commit**, not inside it. A crash in between leaves a gap that the next check fills
  (at most an hour).

**External dependencies:**
- Finance needs read access to the bank account agencies deposit into.
- Confirm with your legal adviser that prepaid agency deposits stay outside NRB payment-service licensing
  (they are B2B and not spendable elsewhere).

**Next:** 1.6 Notifications & jobs.

---

## 1.6 — Notifications & jobs (2026-12-03)

Design: [notifications.md](notifications.md).

**Completed**
- **Transactional outbox.** Business code calls `notify(tx, …)` inside the transaction that makes the change, so
  a committed change always gets its message and a rolled-back one never does. Each message has a dedupe key
  (one message per event per channel), and every delivery attempt is logged in the existing `notifications`
  table, which is now the delivery log.
- **11 events wired**, covering the spec §10 list except campaigns and verification OTP (see Outstanding):
  - registration and password reset code;
  - booking confirmed (seats held, pay by), payment received, e-ticket (PDF attached), cancellation, refund
    approved and refund paid. These hook into the booking state machine, so every path sends the same message;
  - travel reminder about a day before departure;
  - agency approved or rejected;
  - wallet top-up credited or rejected, and manual adjustment.
- **Editable templates** (event × channel × locale):
  - Plain text with `{{variables}}`. Each event lists its variables with sample values.
  - Validation on save; versioned; audited; optimistic concurrency.
  - Email HTML is generated from the text in one escaped layout, so staff can't inject HTML.
- **Channels.** Email is live through SMTP. SMS, push and WhatsApp have the sender interface and SMS templates
  (off by default), but **no provider**: their messages are marked *skipped*, never reported as sent.
  Operations shows each channel as *Live* or *Not connected*.
- **One-time codes:** the subject isn't stored, the code is wiped once delivered or expired, an expired code is
  never sent late, and codes can't be retried or resent.
- **Durable job queue** (`jobs`):
  - claimed with `FOR UPDATE SKIP LOCKED` under a 5-minute lease, so a dead worker's job is picked up again;
  - exponential backoff (30 s → 1 h), then *dead* with an `onDead` hook;
  - jobs a request queues are run straight away in that process; the poller retries and catches up.
- **Scheduler** (`job_schedules`): each recurring task runs on exactly one instance (compare-and-set on
  `next_run_at`), with its last status, duration and result stored. The 1.0 interval worker and the ledger check
  are now scheduled tasks, along with CMS scheduled publishing, travel reminders and housekeeping.
- **Operations UI** (new):
  - **Notifications:** channel status and a 24-hour summary; a message log with filters, retry and resend;
    templates with an editor, variable picker and sandboxed preview.
  - **Background jobs:** recurring tasks with run now and pause/resume; the queue with retry and cancel.
  - Booking detail shows the booking's messages.
  - Both pages have demo data in the design preview.

**Database changes:** `0009_notifications_jobs` adds `notification_templates`, `notification_outbox`, `jobs`
and `job_schedules`, and adds `notifications.outbox_id`. The old one-row-per-template unique index is replaced
by "one SENT row per outbox message". The migration is additive; existing rows are kept.

Verified on a copy of the real dev database (which was at 1.0):
- All 10 migrations apply.
- 15 default templates are created, and a second sync creates none.
- The 3 existing delivery-log rows are kept.
- Travel reminders, housekeeping and the ledger check run as scheduled tasks and report OK.

**API changes**
- New `/api/admin/notifications` endpoints (overview, template edit and preview, message log, retry, resend)
  and `/api/admin/jobs` endpoints (tasks, queue, run now, pause, retry, cancel); see
  [notifications.md](notifications.md#api).
- `GET /api/admin/bookings/:ref` returns the booking's messages from the outbox under `notifications`.
- New permissions `notification.view` (Operations Manager, Booking Executive, Customer Support) and
  `notification.manage` (Operations Manager). The jobs pages use the existing `system.view` / `system.operate`.
- New env `JOB_POLL_SECONDS` (default 5).
- The template defaults and renderer moved to `@yatrahyve/shared`, so the Operations demo renders the same text.

**Tests:** 175/175 pass (154 existing, 21 new in `notifications-jobs.test.ts`, plus refund-email checks in an
existing test).
- Outbox: written with the business change and rolled back with it; dedupe; HTML escaping.
- Retries: backoff to dead, then retry from Operations.
- Channels: an unconnected channel is skipped, then delivered once an SMS sender is connected.
- Templates:
  - variable, placeholder and subject validation; a stale edit is refused; audited;
  - preview with sample values;
  - the password reset email can't be switched off; switching a template off skips queued messages.
- One-time codes: wiped after sending, never retried or resent, and an expired code is skipped.
- Message log: recipient masking and search; resend.
- Job queue: overlapping workers run each job once; an expired lease is recovered and a live one is not;
  retry and cancel; permissions.
- Scheduler: a due task runs once and moves to its next slot; pause, resume and run now.
- Travel reminder sent once; agency approval and wallet top-up emails; refund approved and paid emails.

Existing tests were updated for queued delivery: they wait for the email instead of expecting it before the
response returns.

Typecheck is clean and the build succeeds. Checked in the design preview:
- Notifications: message log, templates list, editor drawer and sandboxed email preview.
- Background jobs: tasks, queue, and retry of a failed job.
- Booking detail: the *Messages sent* panel.
- Table cells were not wrapping long descriptions; fixed.

**Outstanding / notes**
- **No SMS, push or WhatsApp provider.** The interfaces and SMS templates exist; choose a provider (SMS sender
  IDs in Nepal need NTA registration) and implement `IMessageSender`.
- **Promotional campaigns** are deferred to Step 4: they need marketing consent and unsubscribe handling.
- **Email/phone verification OTP** at registration isn't built. The only one-time code is password reset.
- **B2B booking messages** go to the booking contact the agency entered, not to the agency.
- **Templates are English only.** The table supports locales, but no Nepali templates have been written.
- **Bounces and delivery receipts** from the email provider aren't processed.
- **Existing roles** don't get `notification.view` / `notification.manage` automatically. Add them in
  Roles & permissions; Super Admin always has them.
- **Multi-instance:** at least one instance must run with `JOBS_ENABLED=true`, otherwise retries and
  recurring tasks stop. Instances without it still send what they queue.
- A job can run twice after a crash between sending and recording success, so a duplicate email is possible
  in that rare case. A message is never lost.
- `npm audit` still lists the same 4 moderate dev-only advisories as 1.5; nothing changed.

**External dependencies:**
- SMTP account with SPF/DKIM on the sending domain.
- Later: an SMS / WhatsApp provider.

**Next:** 1.7 Payments.

---

## 1.7 — Payments (2026-12-03)

Design: [payments.md](payments.md).

**Completed**
- **Payment method settings per channel** (`payment_gateway_configs`, one row per method × channel):
  - on/off, order, customer-facing name, minimum and maximum amount, and minimum time left on the seat hold;
  - account details for bank transfer;
  - versioned (a stale edit is refused), audited, and created at boot when missing.
- **A method is offered only when** it is switched on for the channel, the server has working credentials,
  and the booking fits its limits. The booking page lists every live method and says why one can't be used
  ("Needs at least 4 hours before the seat hold ends…"). The server re-checks on payment.
- **Fonepay and connectIPS adapters** behind `IPaymentGateway`, built from the published specs:
  - Fonepay: HMAC-SHA512 request signing, return signature check, and server-side verification (XML).
  - connectIPS: RSA-SHA256 token signing, amount in paisa, `validatetxn` with basic auth, and a fixed return
    URL (`/api/payments/callback/connectips`) that forwards to the normal callback.
  - **Both are off by default and not certified** on their sandboxes. Neither is presented as live.
- **Bank transfer with manual confirmation:**
  - The customer sees the account details and a reference for the transfer remarks, then reports their bank
    reference.
  - Finance confirms against the statement in Operations → Bank transfers; confirming starts ticketing through
    the same path as a gateway payment. Finance can also reject; money that did arrive is refunded.
  - A transfer still open when the seat hold ends is cancelled. If its money arrives later, confirming records
    it and queues a full refund.
  - A bank reference can only be claimed once, and choosing another method after reporting a transfer is
    refused, so nobody pays twice.
- **Agency wallet payments** (`POST /api/b2b/bookings/:ref/pay`): debit the wallet, record the payment, and
  move to ticketing in one transaction, checked against balance plus credit limit. Refunds of wallet payments
  go back to the wallet.
- **Ledger:** bank transfers are captured into `BANK`. Wallet payments post no gateway capture (the wallet
  debit already moved the money). The ledger check stays balanced in every flow tested.
- **Customer web:** per-booking methods with reasons, the bank transfer panel and report form, Fonepay and bank
  transfer tiles, method names instead of codes in payment details, and slower polling while a bank transfer
  waits for finance. The design preview has a full demo bank transfer flow.
- **Operations:** new **Payment methods** page (per channel; status *Offered* / *Not connected* / *Off* /
  *Needs details*; edit drawer) and **Bank transfers** queue (waiting / hold ended / confirmed / rejected /
  refunded; confirm and reject drawers). There's a nav badge, a bell alert and a dashboard count, and both pages
  have demo data.

**Database changes:** `0010_payments_methods` adds `payment_gateway_configs` and adds `deposit_reported_at`,
`deposit_date`, `deposit_note` and `decided_by` to `payments`. The migration is additive. Verified on a copy of
the real dev database: all 11 migrations apply, the 7 default method rows are created, and the existing
payments are unchanged.

**API changes**
- `GET /api/meta` → `paymentMethods` now comes from the settings (live B2C methods, in order).
- New: `GET /api/bookings/:ref/payment-methods`, `POST /api/bookings/:ref/payments/:paymentId/bank-deposit`,
  `GET /api/payments/callback/:gateway`.
- Payment initiation can now return `{kind:"instructions"}` (bank transfer).
- B2B: `GET /api/b2b/bookings/:ref/payment-methods`, `POST /api/b2b/bookings/:ref/pay`.
- Admin: `GET`/`PUT /api/admin/payment-methods`, and `GET /api/admin/bank-transfers` with `POST …/confirm`
  and `…/reject`. The dashboard has `totals.pendingBankTransfers`.
- New permissions: `payment.config.manage` (Finance Manager) and `payment.bank.verify` (Finance Manager,
  Finance Executive).
- New env: `FONEPAY_ENV`, and `CONNECTIPS_ENV`, `CONNECTIPS_MERCHANT_ID`, `_APP_ID`, `_APP_NAME`,
  `_APP_PASSWORD`, `_PRIVATE_KEY`. The `PAYMENT_GATEWAYS` default now includes `fonepay,connectips`; they
  stay unconnected without credentials.

**Tests:** 192/192 pass (175 existing, 17 new in `payments-methods.test.ts`).
- Settings: the list shows connected / live status; order and name changes reach customers; switching a
  method off blocks it; validation, stale edits and permissions are enforced, and edits are audited.
- Limits: amount limits; the hold-time rule blocks bank transfer on short airline holds.
- Bank transfer:
  - instructions are shown; the report is validated; re-verifying never settles it;
  - switching method after reporting is refused; a bank reference can't be claimed twice;
  - confirming starts ticketing and posts to `BANK`; a short amount is refused; confirm and reject are audited;
  - rejecting with received money refunds it; a late confirm after the hold ended queues a full refund;
  - the ledger check passes throughout.
- Wallet:
  - insufficient funds is refused with no payment created; a successful payment tickets;
  - the ledger holds only the wallet debit and the ticketing journal; the agency gets an email;
  - a refund is credited back to the wallet; other agencies can't see or pay the booking.
- Fonepay request and return signatures and verification, and connectIPS token signing and validation (with a
  generated key), all against local HTTP stubs. A bad key leaves connectIPS unconnected; the fixed-URL callback
  redirects safely.
- **Fix found by the full run:** the in-process job runner's delayed re-check kept running after the runner
  was detached, which made 3 notification tests timing-dependent. It now checks the attached runner when it
  fires.
- **Fix found by the new tests:** two people reporting the same bank reference crashed (500). It now returns
  409. The unique-violation check now lives in `core/errors.ts` and is shared with approvals.

Typecheck is clean, the build succeeds, and `npm audit` shows the same 4 moderate dev-only advisories. Checked
in the design preview: the customer bank transfer panel, and the Ops Payment methods and Bank transfers pages,
including the confirm drawer.

**Outstanding / notes**
- **Fonepay and connectIPS are not certified.** Get merchant sandbox accounts, run a payment through each, then
  switch them on. Register the connectIPS return URL.
- **Fonepay payers who never return** to our site can't be verified automatically, because Fonepay's check needs
  values from the return. Finance resolves these from the Fonepay portal.
- **Bank transfer is unavailable on short airline holds** (Buddha Air holds are short). Enable it only with a
  hold-time rule finance can meet.
- **Wallet refunds** still go through the normal *Process refund* step (maker-checker, with a reference
  entered). Once processed, the ledger credits the agency wallet instead of a gateway; there's no automatic
  instant credit yet.
- **Gateway payments for agencies** (paying a B2B booking by card or app) arrive with the Business portal in
  Step 5; agencies pay from the wallet today.
- **Existing roles** don't get `payment.config.manage` / `payment.bank.verify` automatically. Add them in
  Roles & permissions.
- No automatic bank statement import; finance matches transfers by hand.

**External dependencies:**
- Fonepay merchant code and secret, plus sandbox access.
- connectIPS (NCHL) merchant id, app id, name and password, and signing key, plus UAT access.
- Company bank account details for the bank transfer instructions.

**Next:** Step 2 — Consumer MVP.

---

## 2.1 — Customer accounts (2026-12-03)

Design: [customer-accounts.md](customer-accounts.md).

**Completed**
- **Email verification:** a 6-digit code is emailed on registration and can be re-sent from the account.
  - Codes are stored as hashes, expire after 30 minutes and are tied to the address they were sent to.
  - One resend a minute; five wrong tries burn the code. The code is wiped from the outbox after delivery.
- **Phone verification, ready but waiting for an SMS provider.** The flow and the SMS template exist, but
  without a provider the API says so plainly (503) and the page says text messages aren't available. A test
  attaches an SMS sender and the whole flow works.
- **Profile:** name and mobile number can be changed; changing the number clears its verification; audited.
- **Password change:** checks the current password, then signs out every other device and keeps this one.
- **Session hardening:**
  - Customer sessions now carry the account's token version and are checked on each request.
  - A password reset signs out everywhere, and deactivating an account ends its sessions immediately (before,
    sessions lasted up to 7 days).
  - Older sessions keep working through the upgrade.
- **Saved travellers:** up to 20 per customer; add, edit and remove in the account.
  - At checkout, chips fill a passenger card, offering only travellers who fit the seat (fare nationality
    group, child or adult age on the travel dates).
  - "Save these travellers" remembers the passengers after booking, refreshing a match instead of duplicating.
    Saving never fails the booking.
- **Payments & refunds** tab: every payment on the customer's bookings, and each refund with its progress.
- **Account page rebuilt** with Trips, Travellers, Payments & refunds, and Profile & security tabs, plus a
  verify-email banner. Each tab has its own link (`?tab=`). The design preview demo covers all of it.
- **Fix found in the browser check:** a signed-in customer opening an account link landed on login, then on the
  plain account page, because the page treated "session still loading" as "signed out". The app now waits for
  the first session check.

**Database changes:** `0011_customer_accounts` adds `users.email_verified_at` and `users.phone_verified_at`,
and the tables `verification_codes` and `customer_travellers`. The migration is additive. Verified on a copy of
the dev database: all 12 migrations apply, and both new templates are created at boot.

**API changes**
- `GET /api/auth/me` returns the full profile (adds `emailVerified`, `phoneVerified`, `createdAt`).
- New:
  - `GET`/`PATCH /api/me/profile` and `POST /api/me/password`;
  - `POST /api/me/verify/{email|phone}/send` and `POST /api/me/verify/{email|phone}`;
  - `GET`/`POST /api/me/travellers`, plus `PUT` and `DELETE /api/me/travellers/:id`;
  - `GET /api/me/payments`.
- `POST /api/bookings` accepts `saveTravellers` from signed-in customers.
- New notification events `EMAIL_VERIFICATION_CODE` and `PHONE_VERIFICATION_CODE` (both sensitive). The email
  one can't be switched off.

**Tests:** 205/205 pass (192 existing, 13 new in `customer-accounts.test.ts`).
- Email: code on registration; wrong code; used code; already verified; resend throttle; lock after five wrong
  tries; the code is wiped once sent.
- Phone: no number yet; no SMS provider gives 503; works with a provider; a code is refused after the number
  changes; a new number needs verifying again.
- Profile: validation and audit.
- Password change: wrong current password, weak password, this device stays signed in, other devices are
  signed out, old password refused. Deactivation and reset end sessions.
- Travellers: CRUD, duplicates, validation, other customers get 404, the limit of 20, saving from a booking
  (match refreshed, new one added), guests and opt-outs save nothing.
- Payment and refund history shows the customer's own records only.
- The notification test that counted events now follows the event list.

Typecheck is clean and the build succeeds. Checked in the design preview: the Trips, Travellers, Payments and
Profile tabs; tab links on a fresh load; checkout chips (the child traveller isn't offered for an adult seat).

**Outstanding / notes**
- **No SMS provider**, so phone verification can't be completed in production yet (same dependency as 1.6).
- **Changing the account email** isn't self-service yet: support does it.
- Verification doesn't gate anything yet. Support (2.4) can use it to confirm identity.
- **Wishlist and an in-app notification centre** (spec §3.1) aren't built. They are candidates for 2.5 or Step 4.
- Operations doesn't show a customer's verification status yet (Step 3, customer management).

**External dependencies:** an SMS provider, for phone verification (NTA sender ID registration in Nepal).

**Next:** 2.2 Bus supplier framework & mock operator.

---

## 2.2 — Bus supplier framework & mock operator (2026-12-03)

Design: [buses.md](buses.md).

**Completed**
- **`IBusSupplier` contract**, behind the 1.3 supplier framework. It covers:
  - cities, search, seat layout;
  - seat hold and release;
  - confirmation, with a lookup for unclear outcomes;
  - cancellation.

  A supplier may be one operator or an aggregator, and every trip names its operator, so several suppliers
  and operators are searched together. A bus supplier is added like any other: an adapter plus a
  `SUPPLIER_DEFINITIONS` entry. Operations can then switch it on and off, store its credentials and watch its
  health with no new code.
- **Shared registry:** `SupplierRegistry` now holds each product's live adapters. `AirlineRegistry` reuses it
  (same API) and `ctx.buses` is new. The `SupplierManager` fills both.
- **Mock bus operator `mock-bus`, clearly labelled test inventory.** No bus operator API or credentials exist,
  so it generates a deterministic timetable:
  - 6 cities and 7 routes, both ways;
  - up to 4 fictional "Test …" operators a day: deluxe 2+2, tourist 2+1, non-AC, and an AC sleeper on two decks;
  - women-only front seats, seats already sold elsewhere, and the operator's cancellation policy.

  It is labelled everywhere it appears: mode `mock` → **Test inventory** in Operations, `testInventory: true`
  on every trip, layout and booking, and in `/api/meta`. It is never enabled in production (`defaultEnabled`
  is false there). Tests can inject its failures.
- **Bus service:**
  - search across suppliers, priced with the pricing rules (product `BUS`);
  - seat layout with customer prices;
  - booking that holds the seats with the operator (fares re-checked against the live layout and the hold,
    never taken from the browser);
  - confirmation after payment through the shared `issueTickets`, with lookup-based reconciliation (never
    confirms twice);
  - cancellation: before payment the seats are released; a confirmed ticket is cancelled with the operator,
    the policy charge applies, and the refund is queued for Finance.
- **Seat safety:** a database index lets a seat be live on only one of our bookings. Expired holds and
  pre-payment cancellations release our seat rows.
- **Shared booking paths now aware of buses:**
  - booking summaries carry a `bus` block and the supplier's capabilities;
  - customer messages describe the bus, seats and boarding point;
  - travel reminders include bus trips;
  - the flight e-ticket PDF is no longer attached to bus messages (the bus e-ticket is 2.3).
- **Operations:**
  - the Suppliers page shows the bus operator with a bus icon and its bus capabilities, and says "None needed"
    for a supplier without credentials;
  - the admin design-preview demo includes it.

**Database changes:** `0012_bus_supplier` adds three tables:
- `bus_trips`: trips seen in search, with the pricing rules each was shown with;
- `booking_bus_trips`: the booked trip, boarding and dropping points, policy and hold reference;
- `booking_bus_seats`: seat per passenger, fares, status, ticket number, and the live-seat unique index.

The migration is additive. Verified on a copy of the dev database: all 13 migrations apply, and the `mock-bus`
supplier row is created at boot.

**API changes**
- New public endpoints:
  - `GET /api/bus/cities`;
  - `GET /api/bus/search?origin&destination&date`;
  - `GET /api/bus/trips/:tripId/seats`.
- `GET /api/meta` lists `buses`.
- `BookingSummary.bus` (optional).
- New error code `SEAT_UNAVAILABLE` (409).
- New env vars: `BUS_MOCK_ENABLED` (default true, ignored in production) and `BUS_HOLD_MINUTES` (15).

**Tests:** 224/224 pass (205 existing, 19 new in `bus.test.ts`).
- Supplier: registration as test inventory and never in production; `/api/meta`; switched off in Ops → 503.
- Search: city list, validation, past dates and unknown routes, several operators, sleeper decks, stable trip
  ids.
- Seat layout: women-only seats, sold seats, unknown or expired trip.
- Pricing: BUS rules apply per seat; `priceBusSeats` grouping and the discount floor.
- Booking and hold: seats held on both sides and no longer offered; summary block.
- Refusals: taken seat, women-only seat for a man, duplicate booking, bad input; the database live-seat guard.
- Failures and releases: an operator outage while holding (booking failed, seat back on sale); cancelling
  before payment; hold expiry.
- Confirmation: after payment only, through the shared issuance; idempotent; a pending confirmation resolved
  by lookup; a refused confirmation retried.
- Cancelling a ticket: operator charge, service fee kept, refund queued, seats back on sale; an operator
  refusal leaves the ticket unchanged. Policy bands.

Typecheck is clean (api, web, admin). `npm audit --omit=dev`: 0 vulnerabilities. Checked in the design preview:
the Suppliers page shows the bus operator, its Test inventory label, its capabilities and the "None needed"
credentials note.

**Outstanding / notes**
- **No real bus operator is connected.** Only test inventory exists. Bus booking stays a test feature until a
  real operator's API and credentials are available.
- The customer bus flow is 2.3:
  - endpoints to book, pay and cancel;
  - search widget, results, seat map, checkout;
  - the bus e-ticket PDF;
  - history.
- The service layer is ready for all of it.
- **Partial cancellation:** the contract and the mock support it; the service cancels whole bookings for now.
- The mock keeps holds and tickets in memory: an API restart forgets them. A real operator wouldn't.
- Operations' booking list and detail don't show bus seats yet (Step 3, booking management).

**External dependencies:** a bus operator or aggregator API, with credentials and documentation.

**Next:** 2.3 Bus booking flow (consumer).

---

## 2.3 — Bus booking flow (consumer) (2026-12-03)

Design: [buses.md](buses.md#api-23-booking-payment-ticket-cancellation).

**Completed**
- **Search:**
  - a Flights / Buses switch on the home page, shown only while a bus supplier is open;
  - a bus search form (city pickers reuse the airport picker, plus the date picker).
- **Results** (`/bus`):
  - operator, departure and arrival, duration, bus type, amenities, seats left, fare from;
  - sort and filters (time of day, AC, sleeper/seater, operator);
  - previous/next day;
  - the **Test inventory** note while results come from the mock operator.
- **Seat map** (`/bus/trip/:tripId`):
  - lower and upper decks, sleeper berths;
  - available, taken, selected and women-only states, with accessible seat buttons and labels;
  - at most 6 seats;
  - boarding and dropping points, and the running total.
- **Passengers** (`/bus/checkout`):
  - one passenger per seat, with women-only seats fixed to Female;
  - saved travellers, and optional saving;
  - contact, cancellation policy and the confirmation box;
  - if a seat was taken meanwhile, you go back to the map with that seat named;
  - the idempotency key is replaced after any error.
- **Booking API:** `POST /api/bus/bookings` holds the seats with the operator. It grants the browser access to
  the booking, saves travellers on request, and is audited (`bus.booking.create`).
- **Payment:** the existing flow, unchanged. After a verified payment the shared issuance confirms the seats
  with the operator.
- **Bus e-ticket:** a PDF with the trip, points, seat per passenger, fare and cancellation bands. A test-inventory
  ticket is marked **not valid for travel**. It is also attached to the ticket email.
- **Booking page:** the shared page, now product-aware:
  - bus steps;
  - "Seats held" before any PNR;
  - a bus itinerary card;
  - Operator PNR;
  - a per-seat fare table;
  - wording for the operator;
  - "Search again" goes back to the bus search;
  - a cancelled ticket shows as cancelled.
- **Cancellation:**
  - `GET /api/bookings/:ref/cancellation` quotes what cancelling would do, for any product;
  - the page shows the operator charge, the service fee kept and the refund before you confirm;
  - `/cancel` cancels a bus ticket with the operator at once and queues the refund.
- **History:** bus bookings show on Manage booking and in the account, where upcoming trips use the bus
  departure date. The design preview has bus data and a seeded bus ticket.

**Database changes:** none (2.2's tables cover it).

**API changes**
- New: `POST /api/bus/bookings` and `GET /api/bookings/:ref/cancellation` (`CancellationQuote` in shared).
- `BusSeatLayout.trip`.
- Product-aware behaviour:
  - `/cancel` (bus tickets go straight to the operator);
  - `eticket.pdf` (bus e-ticket);
  - `invoice` (422 for non-flight bookings);
  - the ticket email attachment.
- Bus passengers' `tickets` come from the confirmed seats.

**Tests:** 229/229 pass (224 existing, 5 new in `bus-booking-flow.test.ts`). Everything goes over HTTP, the way
the web app calls it:
- validation: idempotency key, age, title, more than 6 seats, a women-only seat for a man;
- booking → dev gateway payment → operator confirmation → bus e-ticket PDF and email. Also covered: same key
  gives the same booking, access stays with the booking browser, the seats show as taken, the e-ticket is
  refused before ticketing and the invoice is refused;
- the cancellation quote (FREE → INSTANT with the 10% band → NONE), then the online cancel: refund queued and the
  seat back on sale;
- cancelling before payment releases the seat; a clash answers `SEAT_UNAVAILABLE`;
- a signed-in customer saves the passengers and sees the trip in their bookings.

Typecheck is clean (api, web, admin), and the web app builds. `npm audit --omit=dev`: 0 vulnerabilities.

Checked in the design preview, end to end:
- home switch;
- results and filters;
- seat map, including a women-only seat;
- checkout;
- booking held;
- demo payment;
- ticket issued with the operator PNR;
- refund quote (3,700 − 360 − 100 = 3,240) and cancel;
- the printable ticket;
- the Manage list.

No console errors.

**Outstanding / notes**
- **Still test inventory only:** no real bus operator is connected (see 2.2). The UI says so on results, seats,
  checkout, booking and ticket.
- **Partial cancellation:** the service cancels whole bookings. Cancelling single seats is not built.
- **A Buses item in the site menu** is CMS content: Marketing can add it. 2.5 puts the bus widget on the CMS
  homepage and runs the acceptance, mobile and accessibility passes.
- Operations' booking views don't show bus seats yet (Step 3).

**External dependencies:** a bus operator or aggregator API, with credentials and documentation.

**Next:** 2.4 Support tickets, cancellation & refund tracking.

---

## 2.4 — Support tickets, cancellation & refund tracking (2026-12-03)

Design: [support.md](support.md).

**Completed**
- **Support requests (customer):**
  - `/support/new` opens a request about a booking or about nothing in particular:
    - category, booking (from the account or recently viewed bookings), subject and message;
    - name and email only for a guest with no booking.
  - `/support/:ref` shows the thread. The customer can reply or mark it answered, and a closed request says so.
  - `/support` lists this customer's requests and has a "Find a request" form (reference and email) for any
    device.
  - Signed-in customers see their requests on any device, including in the new Account → Support requests tab.
    Guests get access in this browser through an `ey_support` cookie, as with bookings.
  - Emails: "we've got your request" on creation and each staff reply, through the outbox (two new editable
    templates).
- **Support queue (Operations):**
  - a Support item with an open-requests badge, and a dashboard alert line;
  - a queue ordered by priority and waiting time, with Active, Mine, Unassigned, Resolved and Closed tabs,
    search, and category and priority filters;
  - a ticket page with the conversation, a reply/internal-note composer with "status after sending", and
    assignee, priority and status controls, plus the customer and booking panels;
  - a Support requests panel on booking detail.
  - Initial priority comes from travel date and category (Urgent within 1 day).
  - The first public reply assigns the agent.
  - Internal notes, and a note for each change, are never sent to the customer API.
  - Audited actions: `support.ticket.create`, `.reply`, `.note` and `.update`.
- **Cancellation and refund tracking:** the booking page's cancellation and refund notices are replaced by a
  step tracker:
  - requested;
  - cancelled with the airline or operator, or not approved;
  - refund approved (amount and method) or declined;
  - refund paid, with the date.

  A "Questions about this booking?" card lists the booking's requests and links to a new one with the booking
  and category filled in.
- **FAQ and contact:** these were already CMS-driven (the `faqs` page and site contact settings). The Help page
  now adds a Contact support card and a link to the customer's requests, and its cancellation text covers buses.
- **Live chat:** an integration point only.
  - `GET /api/meta` returns `liveChat: null`.
  - A `LiveChat` component is mounted in the layout and renders nothing.
  - The steps to add a provider are in [support.md](support.md#live-chat-integration-point-only).
- **Refactor:** booking access checks (`authorizedBooking`) moved from `public.routes.ts` to
  `modules/bookings/booking-access.ts`, so support can reuse them.
- **Design preview:**
  - the customer demo has a seeded request, the full request flow, and the refund tracker after cancelling the
    demo bus ticket;
  - the admin demo has six requests across every status, replies, notes, assignment and the booking panel.

**Database changes:** migration `0013_support_tickets` adds the tables `support_tickets` and
`support_ticket_messages`, with check constraints on category, status, priority and author. It also has a
constraint that internal messages are staff-only. The migration is additive. Verified on a copy of the dev
database: all 14 migrations apply, and existing bookings are kept.

**API changes**
- New, customer side:
  - `POST /api/support/tickets` and `GET /api/support/tickets?booking=`;
  - `POST /api/support/tickets/lookup`;
  - `GET /api/support/tickets/:ref`, plus `POST …/messages` and `POST …/resolve`.
- New, Operations side:
  - `GET /api/admin/support/tickets`, with status (or `ACTIVE`), assigned, category, priority, q, booking and
    paging;
  - `GET /api/admin/support/staff`;
  - `GET` and `PATCH /api/admin/support/tickets/:ref`, and `POST …/messages`.
- Changed:
  - `BookingSummary.cancellation.resolvedAt`, `refund.processedAt` and `refund.method`;
  - `meta.liveChat`;
  - the dashboard's `totals.openSupportTickets`.
- Shared: `support.ts` (categories, statuses, priorities, views, `LiveChatConfig`), and the notification events
  `SUPPORT_TICKET_RECEIVED` and `SUPPORT_TICKET_REPLY`.

**Tests:** 236/236 pass (229 existing, 7 new in `support.test.ts`). They cover:
- a guest request on a booking: email, cookie access, lookup from another browser;
- validation and refused access: someone else's booking, an unknown reference, a wrong email;
- the signed-in contact from the profile, and listing across devices;
- the queue's ordering and priority, and the detail with its booking;
- the full status flow, with internal notes never reaching the customer;
- assignment and permissions (Finance 403, anonymous 401);
- the refund tracking fields on the booking.

Checks:
- typecheck is clean (api, web, admin), and the web and admin apps build;
- `npm audit --omit=dev`: 0 vulnerabilities.

Checked in the design preview:
- the customer list, thread and reply;
- a new request from the bus booking;
- cancelling the bus ticket and seeing the tracker (NPR 3,240 to eSewa, paying it back);
- the admin queue, a reply (auto-assigned, then Awaiting customer), and the booking panel.

**Outstanding / notes**
- **No auto-close:** a resolved request doesn't close after a quiet period. A job for this fits the jobs runner.
- **No attachments** (e.g. an ID photo for a name correction) until there is file storage.
- **No staff email on a customer reply:** the badge and queue carry it.
- **No SLA reporting:** first-response time is stored but not reported.
- **Live chat** waits for a chosen provider.

**External dependencies:** a live-chat provider, if wanted (account and widget key).

**Next:** 2.5 Consumer acceptance & polish.

---

## 2.5 — Consumer acceptance & polish (2026-12-03)

This closes Step 2. The spec's acceptance criterion is *a customer can register, search available products,
complete supported bookings, make payments, retrieve tickets and view booking history.* It now has its own
end-to-end tests, below.

**Completed**
- **Acceptance tests** (`consumer-acceptance.test.ts`, 3 scenarios, HTTP only, one cookie jar per browser, in
  the order the web app calls the API):
  - **Registered customer:**
    - register and verify the email (code from the email);
    - the site offers both products: `meta` shows open airline and bus suppliers, and the CMS homepage has the
      flight and bus route sections;
    - flight: search → book (saving the traveller) → dev-gateway payment → ticketed → e-ticket PDF;
    - bus: search → seat → book → pay → ticketed → bus e-ticket PDF;
    - both e-ticket emails arrive with the PDF;
    - on a second device, before signing in the booking is refused. After signing in: both trips in the
      history (newest first), an e-ticket download, and both payments;
    - after-sales: the bus cancellation quote and online cancel, the refund in the account, and a support
      request that also shows on the first device.
  - **Guest (flight):**
    - book and pay with no account;
    - recent bookings in that browser, and account history refused (401);
    - on another device, a wrong email is refused; lookup by airline PNR and email works, then the e-ticket
      downloads.
  - **Guest (bus):** the same lookup and e-ticket on another device.
- **Bus widget on the CMS homepage** ([buses.md](buses.md#homepage-25)):
  - **Hero → Search:**
    - "Offer bus search" (`busSearch`, default on);
    - "Tab open first" (`defaultProduct`, flight or bus). A visitor's own choice still wins for their visit.
    - Buses still appear only while a bus supplier is open.
  - **Routes:**
    - a "Travel by: Flight | Bus" field (`product`, default `FLIGHT`);
    - bus routes pick from the cities the open bus suppliers serve (`GET /api/cms/admin/bus-cities`), and are
      checked against them on save and publish;
    - bus journey times up to 1,440 minutes; flights stay capped at 600.
  - **Popular bus routes** (`busRoutes`): a new homepage section. Each card opens tomorrow's bus search. The
    section is hidden while no supplier serves both cities.
  - In bus mode, the hero's "Popular" shortcuts show bus routes.
  - Launch content gains the section and four bus routes.
  - Bus routes are no longer dropped by the airport filter on the public homepage.
- **Mobile and accessibility pass:** every customer page was checked at 375 px in the design preview, using a
  script for:
  - accessible names;
  - labels and alt text;
  - duplicate ids;
  - horizontal overflow;
  - tap targets under 24 px;
  - one h1 and heading order.

  Plus a manual look at the screens. Fixed:
  - **the booking, checkout and seat-map pages scrolled sideways on phones.** Their two-column grid had no
    mobile column, so it grew to its widest content (470 px on a 375 px screen). Now `grid-cols-1`;
  - the footer logo used the header logo's gradient. Both SVGs had the id `ey-sky`. The same clash existed in
    the destination artwork. Now `useId`;
  - the account header greeting overlapped the trip counts on phones (the counts now sit on their own row), and
    the email didn't truncate;
  - "Upcoming" trips listed a cancelled bus ticket while its refund was pending (`REFUND_PENDING` is no longer
    upcoming);
  - Flights/Buses, the segmented controls and the payment method choice are radio groups. They now take arrow
    keys and one Tab stop (`onRadioGroupKeys` plus a roving tabIndex);
  - small tap targets made 40 px tall: Copy PNR (now also named), Request cancellation, "My question is
    answered", "Find flights";
  - missing h1 on the bus checkout ("Who's travelling?") and the empty flight results page;
  - the inspiration page's heading jump (h1→h3), and its category filters used tab roles with no tab panels.
    They are now pressed/unpressed buttons;
  - bus route names wrap on phones instead of being cut off.

**Database changes:** none. The CMS changes are new JSON fields with defaults, so existing hero and route
entries keep working as they are: no bus tab change, and flight routes.

**API changes**
- New: `GET /api/cms/admin/bus-cities`.
- CMS schemas:
  - `hero.busSearch` and `hero.defaultProduct`;
  - `route.product`, with bus city validation and the 1,440-minute bus limit;
  - the `busRoutes` homepage section key.
- The public homepage keeps bus routes.

**Tests:** 240/240 pass (236 existing, plus 3 acceptance scenarios and 1 CMS test). The CMS test covers:
- the bus city list;
- unknown city refused;
- a non-airport city accepted for a bus route but not for a flight;
- the 600 and 1,440-minute limits;
- `FLIGHT` as the default product;
- the hero defaults and an unknown product refused.

The launch-content test now also checks the bus routes and the section.

Checks:
- typecheck is clean (api, web, admin, cms), and web, admin and cms build;
- `npm audit --omit=dev`: 0 vulnerabilities;
- the 375 px audit is clean on 17 customer pages;
- the radio-group keys were checked in the preview.

**Outstanding / notes**
- **Existing installs:** launch content is seeded only into an empty CMS. On an existing install, Marketing adds
  **Popular bus routes** from Homepage → Sections and creates the bus routes. The CMS editor's new controls were
  typechecked and built, but not clicked through (the CMS app has no design-preview mode).
- **No automated browser tests yet:** the acceptance tests drive the API the way the web app does, and the
  mobile/accessibility pass used a script and screenshots in the preview. A Playwright suite with axe in CI is a
  good Step 3 or 7 item. It needs a browser download in CI.
- **Not re-audited this pass:** colour contrast (only by eye), and screen-reader announcements on async
  updates. The admin and CMS consoles are staff tools and weren't part of this pass.
- Still from Step 2: no real bus operator (test inventory only), no SMS provider, no live chat provider, and the
  support follow-ups listed in 2.4.

**External dependencies:** none new.

**Next:** Step 3 — Operations (permission-driven navigation, unified bookings, suppliers, finance and reconciliation, support desk, audit viewer).

## 3.1 — Unified booking operations (2026-12-03)

Operations now runs flights and buses from the same screens. Details: [booking-operations.md](booking-operations.md).

**Completed**
- **Product-aware booking list:**
  - each row has a `travel` line (route, city names, date, time, airline or operator);
  - `travelDate`, `departFrom` and the departure sort match bus trips, not just flight segments;
  - a Product filter;
  - Airline / operator, route and departure columns, and a CSV export with product and carrier;
  - the Reservations and Tickets queues and the dashboard's recent bookings and departures use the same line.
- **Bus booking detail:**
  - a Bus trip panel: operator, bus type, cities and times, operator PNR, boarding and dropping points,
    cancellation rules, and seats with deck, passenger, age, status and ticket;
  - operator wording throughout (net fare, the cancellation box, API calls).
- **Operator calls:** the mock operator now logs its booking calls (`hold`, `confirm`, `cancel`) to
  `api_transactions` with a `mock://` URL and masked payloads, so they show on the booking like any supplier's.
- **Internal notes:** staff-only, append-only, permission-controlled (`booking.note.add`) and audited
  (`admin.booking.note`).
- **Timeline:** one server-built list per booking, in time order. It covers status changes, payments and
  gateway events, messages, notes, cancellation request and resolution, refunds, and support requests and their
  messages. Each line shows who acted. Duplicate lines are folded. Operations can filter it by kind.
- **Cancellation queue:**
  - `GET /api/admin/cancellations` covers every product, with open requests ordered upcoming-soonest first;
  - a Bookings → Cancellations page with Open, Approved and Rejected tabs, a product filter, a nav badge and a
    dashboard alert;
  - resolving is product-aware: operator wording, and bus seats released on approval;
  - the audit entry now records the product and refund amount.
- **RBAC on upgrade:** a permission new to the catalogue is granted once to already-seeded built-in roles whose
  defaults list it. So existing installs get `booking.note.add`, and an administrator's later removal sticks.
- **Admin demo (`/preview/admin`):**
  - about a quarter of the generated bookings are now buses on the mock operator's services (one way, seats,
    operator PNRs, `mock-bus` calls);
  - seeded notes, the timeline and the cancellation queue;
  - adding a note and resolving a request work against the in-memory copy;
  - seeded support requests (which talk about flights) stay on flight bookings;
  - cancellation and refund dates are never after "now".

**Database changes:** migration `0014_booking_notes`:
- `booking_notes` (id, booking → bookings cascade, staff → staff_users, body, created_at);
- index on (booking_id, created_at).

It applied cleanly to a copy of the dev database (`.data/pglite`).

**API changes**
- New:
  - `POST /api/admin/bookings/:ref/notes` (`booking.note.add`, audited, rate-limited);
  - `GET /api/admin/cancellations` (`booking.view`).
- `GET /api/admin/bookings`:
  - rows gain `travel`;
  - date filters and the departure sort cover buses.
- `GET /api/admin/bookings/:ref` gains `notes` and `timeline`.
- `POST /api/admin/bookings/:ref/cancellation`: product-aware reason and bus seat release; the audit metadata
  gains `product` and `refundAmount`.
- `GET /api/admin/dashboard`: `totals.openCancellations`.
- Shared: `booking-ops.ts`, with `TimelineEvent`, `BookingNote`, `TravelLine`, `CancellationQueueRow` and
  `dedupeTimeline`.
- New permission: `booking.note.add` (Bookings group).

**Tests:** 245/245 pass (240 existing plus 5 in `booking-ops.test.ts`):
- **Bus list:** the bus row's travel line and carrier; product, travel-date and depart-from filters; the
  departure sort; seats and operator calls on the detail.
- **Notes:**
  - validation;
  - Booking Executive and Customer Support can add notes; Agency Manager gets 403 while still able to view;
  - order and authors in the detail and timeline;
  - the audit row;
  - absent from the customer API.
- **Timeline:** all five kinds present for a bus booking with a support request and a note, in time order, with
  the opening support message folded.
- **Cancellation queue:**
  - two support-only bus requests, soonest first, with travel and hours to departure;
  - the flight filter excludes them;
  - Customer Support gets 403 on resolve;
  - Operations Manager approves with a refund: seats cancelled, "Cancelled with the operator" in the history,
    the timeline's resolved line with actor and note, audit metadata;
  - the request moves to the Approved tab with who resolved it;
  - the dashboard count.
- **RBAC upgrade:** a pre-3.1 install gets `booking.note.add` on Booking Executive at the next sync; a later
  removal survives the following sync.

Checks:
- typecheck is clean (api, web, admin, cms); web, admin, cms and api build;
- `npm audit --omit=dev`: 0 vulnerabilities;
- in the preview:
  - Cancellations page and a bus booking (itinerary, seats, timeline, adding a note) checked by hand;
  - no horizontal overflow at 375 px on either page.

**Outstanding / notes**
- **Resolving stays on the booking page:** there is no approve button in the queue itself, so the note and
  refund are entered with the booking in view.
- **No in-app operator cancel yet:** for operators with an online cancel API, Operations can't trigger it from
  the booking page. Staff cancel it with the operator and record the outcome.
- **Assignment and SLAs** for cancellation requests are 3.6. The audit log viewer, and audit entries on the
  timeline, are 3.7.
- **Older installs:** the support permissions from 2.4 weren't back-filled (the upgrade grant starts with
  3.1). Grant them in Roles & permissions if a role is missing them.
- The Tickets drawer's print view is still flight-shaped. For buses, use the customer e-ticket PDF.
- The approve and reject buttons ask for confirmation in a native dialog, so they weren't clicked in the
  preview. The API test covers approving a bus request.

**External dependencies:** none new.

**Next:** 3.2 — Dashboard & reporting.

## 3.2 — Dashboard & reporting (2026-12-03)

Sales reporting across products and channels, and a financial block on the dashboard. Definitions and API:
[reporting.md](reporting.md).

**Completed**
- **Reports & analytics page** (`/reports`):
  - date range presets (7, 30, 90 days, this month, last month, 12 months) and a custom from/to;
  - grouping by day, week or month (automatic by span), and product and channel filters, all kept in the URL;
  - KPI cards: GBV, net revenue and margin, commissions (supplier and agency), sold and conversion,
    cancellation rate, refunds; deltas against the previous period of the same length;
  - tabs: Overview (GBV and net revenue charts, where the money goes, the series table), Products & channels,
    Routes, Suppliers, Agencies, Cancellations & refunds (rates by product, reasons), Conversion (searches →
    bookings → paid → sold), Payments (methods, success rates);
  - a CSV button on every table and "Export this tab".
- **Dashboard** (with `report.view`): Sales performance for today, 7 and 30 days (GBV, net revenue,
  commissions, conversion, cancellation requests, pending refunds), 30-day GBV per day, revenue by product and
  the top suppliers. Staff without `report.view` keep the operational dashboard only.
- **One fact query:** a row per booking loaded in a single query; every table is a grouping of those rows, so
  totals agree across tables. The aggregation helpers live in `@yatrahyve/shared`, and the design preview
  uses the same ones.
- **Admin demo:** reports, CSV export and the dashboard block are built from the demo bookings (flights,
  buses, agency bookings with the 1% agency commission, refunds); the demo invents a flight search log of about
  seven searches per booking.

**Database changes:** none (reads existing tables).

**API changes**
- `GET /api/admin/reports` now takes `from`/`to` (or `days` 1–366), `granularity`, `product` and `channel`,
  and returns a `SalesReport` (replaces the 7–90-day report).
- New `GET /api/admin/reports/export?view=…` (CSV attachment, audited `admin.report.export`).
- `GET /api/admin/dashboard` gains `performance` (`null` without `report.view`).
- Shared `reports.ts`: `SalesReport`, `SalesMetrics`, `SalesRates`, `SalesFact`, `DashboardPerformance`,
  `REPORT_EXPORTS`, bucket helpers, the aggregation helpers, `toCsv` and `reportCsv`.
- Fixed: the dashboard's `bookingsDaily` ticketed count used an outer column Drizzle rendered unqualified
  inside a subquery; it now names `bookings.id` literally.

**Tests:** 256/256 pass (245 before, plus 8 in `reports.test.ts` and 3 in `unit/report-helpers.test.ts`; the
old reports test in `admin-console-endpoints.test.ts` was rewritten for the new shape):
- totals checked against sums from the database: bookings, paid, sold, passengers, GBV, supplier cost, net
  revenue, supplier and agency commission, collected, cancellations and refunds;
- product, channel, route, supplier and agency breakdowns;
- product and channel filters; the previous period; day, week and month buckets;
- validation: from after to, over 366 days, days with from/to, a malformed date, an unknown granularity;
- CSV export: header and rows, the filename, every view, the audit row;
- RBAC: Customer Support gets 403 on reports and export and `performance: null` on the dashboard;
- dashboard performance figures;
- helpers: CSV quoting and formula escaping, ISO week and month buckets, money counted only on sold bookings,
  rates and grouping order.

Checks:
- typecheck clean (api, web, admin, cms); all four build; `npm audit --omit=dev`: 0 vulnerabilities;
- preview: reports tabs, a supplier CSV download, and the dashboard block; no horizontal overflow at 375 px.

**Outstanding / notes**
- Booked basis only; "by travel date" and "by payment date" views aren't built.
- Bus and eSIM searches aren't logged, so their funnels start at bookings.
- Agency tables fill once the B2B booking API exists (Step 5).
- The aggregation runs in the API process over one query; fine at current volumes. A daily summary table is
  the next step if volumes grow a lot (see reporting.md).
- Screenshots in the preview were partly blocked by the app window not drawing; the pages were checked by
  their rendered text and layout measurements instead.

**External dependencies:** none new.

**Next:** 3.3 — Customer management.

## 3.3 — Customer management (2026-12-03)

Operations can see whether a customer's account is verified and active, review their payments, refunds and
support history, find them by any booking identifier, and deactivate or reactivate the account. Details:
[customer-management.md](customer-management.md).

**Completed**
- **Customer list:**
  - account status (Registered, Guest, Deactivated) and email and phone verification on every row;
  - open support requests per customer;
  - new tabs: Unverified email and Deactivated;
  - stat cards for verified and deactivated accounts;
  - search also matches a booking reference, airline or operator PNR, flight or bus ticket number, or phone
    digits.
- **Customer profile:**
  - verification marks next to email and phone, and the last sign-in;
  - tabs for Bookings, Payments & refunds (every attempt, gateway, status, failure reason; refunds with
    status and paid-out date), Support (requests with status, linked to the support page) and Account
    (status, verification dates, history);
  - the activity feed now includes refunds, support requests and account changes.
- **Deactivate and reactivate:**
  - a drawer on the profile asks for a reason and explains the effect;
  - needs the new `customer.manage` permission;
  - audited;
  - a deactivated account can't sign in, and its sessions end at once;
  - bookings are untouched;
  - a red banner on the profile shows who deactivated it, when and why.
- **Sign-in:** a deactivated customer who enters the right password is told the account is deactivated
  (403). A wrong password still gets the generic message.
- **Fix:** bus bookings weren't counted as ticketed for customers, and their seat confirmations were missing
  from the activity feed, because bus tickets are stored per seat. Ticketed now means the booking reached
  TICKETED, which is how the 3.2 reports count "sold".
- **Admin demo:** verification and account state for the demo customers, two deactivated accounts with
  history, support requests per customer, the new search, and deactivate and reactivate against the in-memory
  copy.

**Database changes:** migration `0015_customer_account_events`:
- `customer_account_events` (id, user → users cascade, action DEACTIVATE or REACTIVATE, reason, staff →
  staff_users, created_at);
- index on (user_id, created_at).

It applied cleanly to a copy of the dev database (`.data/pglite`).

**API changes**
- `GET /api/admin/customers`:
  - rows gain `accountStatus`, `emailVerified`, `phoneVerified` and `openSupportTickets`;
  - segments `unverified` and `deactivated`;
  - search by booking reference, PNR, ticket number or phone digits;
  - `stats` gains `verified` and `deactivated`.
- `GET /api/admin/customers/:id` gains `account`, `payments`, `refunds` and `support`. `activity` adds refund,
  support and account items.
- New: `POST /api/admin/customers/:id/deactivate` and `/reactivate`, with `{ reason }`
  (`customer.manage`, audited, rate-limited).
- `POST /api/auth/login`: a deactivated account with the right password gets 403 with an explanation.
- New permission: `customer.manage` (Customers group), on Operations Manager by default and granted to it on
  existing installs at the next boot.
- Shared: `customer-admin.ts` (`AdminCustomerRow`, `CustomerAccountInfo`, history row types, segments,
  reason limits).
- The customer queries moved from `admin/admin-queries.ts` to `customers/customer-admin.service.ts`.

**Tests:** 261/261 pass (256 before, plus 5 in `customer-management.test.ts`; the customer stats assertion
in `admin-console-endpoints.test.ts` was updated):
- **List:**
  - account status, verification and open support for a registered bus customer and a guest;
  - the unverified segment before and after verifying;
  - stats;
  - an invalid segment gives 400.
- **Search:** finds the customer by reference (any case), PNR, bus seat ticket number and formatted phone
  digits; a partial reference doesn't match.
- **Profile:**
  - the account, payments (gateway, amount, product), refunds, support request (category, status, booking);
  - every activity kind, newest first;
  - the view audit row;
  - a guest has no account.
- **Deactivation rules:**
  - Customer Support gets 403;
  - a missing or short reason gives 400;
  - a guest or a bad id gives 404.
- **Deactivate and reactivate:**
  - the session ends (401);
  - the right password gets 403 with the message, a wrong one 401 with the generic message;
  - deactivating twice gives 409;
  - the deactivated segment;
  - the booking is still available to Operations;
  - reactivating restores sign-in, the history is newest first, and reactivating twice gives 409;
  - both audit rows carry the reason.

Checks:
- typecheck is clean (api, web, admin, cms); all four build;
- `npm audit --omit=dev`: 0 vulnerabilities;
- preview:
  - the list, the Deactivated tab, a deactivated profile, reactivating with a reason, and the profile tabs;
  - search by reference, phone and name;
  - no horizontal overflow at 375 px.

**Outstanding / notes**
- **No customer email:** the customer isn't emailed when their account is deactivated or reactivated. That
  would need a new notification template.
- **Not a block list:** a deactivated person can still look up bookings and book as a guest.
- **No merge:** customers are grouped by contact email, so one person with two emails shows twice.
- **No profile editing:** Operations can't edit a customer's name, email or phone, or verify them on their
  behalf.

**External dependencies:** none new.

**Next:** 3.4 — Supplier management.

## 3.4 — Supplier management (2026-12-03)

Operations can record who each supplier is and verify them, keep their contacts, record the commission they
agreed to and see where pricing passes on more, record settlement terms beside what we owe, and pause
individual routes. All of this sits next to the existing connection settings and health. Details:
[supplier-management.md](supplier-management.md).

**Completed**
- **Supplier card tabs:** Connection (unchanged), Profile & contacts, Commission & settlement, and Routes.
  The header shows the verification status and legal name. The tabs show the contact count, the
  active-agreement count and the number of paused routes.
- **Profile and verification:**
  - registration fields (legal name, trading name, registration number, PAN/VAT, country, address, website,
    notes);
  - verify, suspend and lift, each with a note.
- **Verification is enforced:**
  - suspending switches the supplier off, and it can't be switched on until the suspension is lifted;
  - a supplier in production mode can't be switched on until verified;
  - verifying needs a legal name and a registration or PAN/VAT number.
- **Contacts:** add, edit and remove, with a role and one primary. Email or phone is required.
- **Commission agreements:**
  - fixed or percent with an optional cap, by passenger type, with validity dates;
  - active, upcoming or ended;
  - end an agreement;
  - each active agreement is checked against the supplier's active `SUPPLIER_COMMISSION` pricing rules, and
    a warning names any rule that passes on more than was agreed.
- **Settlement:**
  - recorded terms: model, cycle, payment days, credit limit, notes;
  - what we owe now, from the `SUPPLIER_PAYABLE` ledger account;
  - net fares issued in the last 30 days;
  - credit used, amber from 75% and red from 90%.
- **Routes:**
  - the routes the supplier sold in the last 90 days (plus cached bus trips), with 30-day booking counts;
  - pause a route (one direction) with a reason, and resume it;
  - a paused route drops out of flight and bus search, including a return trip with a paused leg, and booking
    it gives 503;
  - this takes effect at once on every API server.
- **Admin demo:**
  - a verified Buddha Air with contacts and agreements, including one deliberate mismatch with the child
    commission rule, and a paused route;
  - an unverified test bus operator;
  - every action works against the in-memory copy.

**Database changes:** migration `0016_supplier_management`. It adds four tables: `supplier_profiles`,
`supplier_contacts`, `supplier_agreements` and `supplier_route_pauses`, with check constraints and a unique
(supplier, origin, destination) on pauses. Nothing existing changed. It applied cleanly to a copy of the dev
database (`.data/pglite`).

**API changes**
- `GET /api/admin/suppliers` also returns `management`: verification, legal name, contacts, paused routes
  and active agreements, per supplier.
- New, under `/api/admin/suppliers/:code`, each returning `{ management }`:
  - `GET /management`;
  - `PATCH /profile`;
  - `POST /verification`;
  - `PATCH /settlement`;
  - `POST /contacts`, then `PATCH` or `DELETE /contacts/:id`;
  - `POST /agreements`, then `PATCH /agreements/:id` (end date and notes only);
  - `POST /route-pauses`, then `DELETE /route-pauses/:id`.
- Reads need `supplier.view`; writes need `supplier.manage`. Every write is audited (`supplier.profile.update`,
  `supplier.verification`, `supplier.settlement.update`, `supplier.contact.*`, `supplier.agreement.*`,
  `supplier.route.pause` and `supplier.route.resume`). Contact names, emails and phones aren't copied into the
  audit log.
- Changed behaviour:
  - `PATCH /:code {enabled: true}` gives 409 for a suspended supplier, or a production supplier that isn't
    verified;
  - flight search, flight booking, bus search and bus booking respect route pauses (booking gives 503
    `PROVIDER_NOT_CONFIGURED`).
- Shared: `supplier-admin.ts` (types, labels, `agreementState`, `agreementMismatches`).
- No new permissions.

**Tests:** 269/269 pass (261 before, plus 8 in `supplier-management.test.ts`):
- **Profile:** the PAN and website rules, and a Supplier Manager edit with its audit field list. Operations
  Manager can read but gets 403 on a write.
- **Verification:** needs the legal details; the same status twice gives 409.
- **Suspend:**
  - the supplier is switched off and bus search gives 503;
  - switching on gives 409;
  - after lifting, switching on works;
  - the audit row records `disabled`.
- **Production gate:** an unverified production supplier can't be switched on; once verified it can.
- **Contacts:** email or phone required, a single primary, edit and remove, PII-free audit.
- **Agreements:**
  - validation (percent ≤ 100, end ≥ start, no cap on fixed);
  - a FIXED 150 rule against an agreement of 120 is flagged;
  - ending sets the state to ENDED.
- **Settlement:** terms saved; payable matches the ledger after a ticketed booking; credit used = payable ÷
  limit.
- **Bus route pause:**
  - search is empty for that direction, and the reverse direction still sells;
  - booking gives 503;
  - a duplicate pause gives 409;
  - after resuming, it sells again.
- **Flight route pause:** one way and round trip are excluded, and the reverse direction still sells.

Checks:
- typecheck is clean (api, web, admin, cms); all four build;
- `npm audit --omit=dev`: 0 vulnerabilities;
- preview:
  - every new tab;
  - the mismatch warning;
  - pausing a route (validation, then success, then the tab count updates);
  - no horizontal overflow at 375 px.

**Outstanding / notes**
- **No supplier route list:** the supplier APIs don't list routes, so the list comes from our bookings and,
  for buses, cached trips. Any route can still be paused before it's sold.
- **No payments:** no supplier statements, payment runs or deposit top-ups. Settlement and supplier payables
  are 3.5.
- **No documents:** verification documents aren't uploaded or stored. The note records what was checked.
- **Every channel:** pauses and suspensions apply to all channels. There's no B2B-only control.
- **No end date:** a pause lasts until someone resumes it.
- **No hard block on mismatches:** a pricing rule that passes on more commission than agreed is flagged,
  but it can still be published.

**External dependencies:** none new.

**Next:** 3.5 — Finance: payments, refunds & reconciliation.

## 3.5 — Finance: payments, refunds & reconciliation (2026-12-03)

Finance staff can approve or reject every refund before it is paid, whatever the product, and see each
refund's history. They can reconcile gateway payments against the ledger and import gateway settlement files,
track and pay what we owe suppliers, see how long agencies have owed us, and keep numbered invoices and
credit notes that can't be edited. Details: [finance.md](finance.md).

**Completed**
- **One refund workflow:**
  - every refund (flight, bus, staff, customer or system) starts *To approve*;
  - a Finance Manager approves it (possibly for less) or rejects it with a reason, and can't decide one they
    started;
  - a rejection puts the booking back to its earlier status;
  - payout is unchanged: refund.process, with the maker-checker policy still on;
  - an append-only `refund_events` history;
  - the customer is told at approval, not at request;
  - the ledger `REFUND_QUEUED` journal is posted only on approval.
- **Reconciliation page:**
  - the last 24 hours by gateway, with stuck payments;
  - each gateway's captured payments and refunds against their journals, settled amounts, clearing balance,
    unsettled amounts and the difference;
  - exceptions: not posted, amount differs, refund not posted, stuck pending, not settled.
- **Gateway settlements:**
  - CSV import with a preview in the browser;
  - each line is matched to payments and refunds;
  - an import is a draft until a second person posts it, which needs every line matched;
  - posting creates the `GATEWAY_SETTLEMENT` journal (Dr bank, Dr gateway fees, Cr clearing);
  - a draft can be discarded with a reason;
  - one settlement per gateway and bank reference.
- **Supplier payables:**
  - for each supplier, what we owe (from the ledger), 30-day issued and paid amounts, terms and the last
    payment;
  - a statement with CSV;
  - recording a payment goes through maker-checker and posts `SUPPLIER_PAYMENT` (Dr payable, Cr bank),
    once per bank reference.
- **Agency receivables:** what each agency owes and since when, its credit used, an aging bucket and the
  last top-up.
- **Invoices:**
  - a tax invoice when a booking is ticketed and a credit note for each refund paid;
  - numbered without gaps per fiscal year;
  - the supplier fare is exempt, and our charges are VAT-inclusive once `COMPANY_PAN` is set;
  - list, detail and a sales-register CSV;
  - an invoices panel on booking detail;
  - the hourly check issues any missing ones.
- **Admin:**
  - four new pages under Finance, with a Refunds badge for refunds to approve;
  - the Approvals nav item now also shows for `refund.approve` and `finance.supplier.pay`;
  - demo data for every new screen.

**Database changes:** migration `0017_finance`.
- `refunds` gains requested-by, requested amount, approved by and at, and decision note, plus a status check
  (`REQUESTED|PENDING|PROCESSED|REJECTED`), amount > 0 and a (status, created) index.
- New tables:
  - `refund_events` (append-only);
  - `gateway_settlements`, guarded by a trigger: no delete, changes only while DRAFT, totals fixed; a check
    that net = gross − fees; and unique (gateway, bank ref) unless discarded;
  - `gateway_settlement_lines` (append-only);
  - `invoices` (append-only), with total and VAT checks, one invoice per booking and one credit note per
    refund;
  - `invoice_sequences`, with a `START` marker row.
- History back-filled for existing refunds.
- The dev database copy (`.data/pglite`) was already on 0017 from the dev server:
  - triggers and the guard are present;
  - its one invoice belongs to a booking ticketed after `START`;
  - it holds no refunds.

**API changes**
- New refund routes: `GET /api/admin/refunds/:id`, and `POST /refunds/:id/approve` and `/reject`.
- Changed refund routes:
  - `GET /refunds` returns `{total, refunds, counts}` with a flat row shape and status, search and paging;
  - `POST /refunds/:id/process` gives 409 until the refund is approved.
- New under `/api/admin/finance`: `reconciliation`, `settlements` (list, detail, import, post, discard),
  `payables` (list, statement and CSV, payments), `receivables`, and `invoices` (list, detail,
  `register.csv`).
- `POST /api/admin/finance/settlements` accepts bodies up to 2 MB; everything else stays at 100 kB.
- Dashboard `totals.refundsToApprove`. Booking detail `invoices`, which is null without
  `finance.ledger.view` because it shows the net fare.
- New permissions `refund.approve`, `finance.settlement.manage` and `finance.supplier.pay`, plus the
  `finance.supplier.pay` approval policy.
- New env: `COMPANY_LEGAL_NAME`, `COMPANY_PAN`, `COMPANY_ADDRESS`, `INVOICE_VAT_PERCENT`,
  `FISCAL_YEAR_START`, `PAYMENT_STUCK_MINUTES`, `GATEWAY_SETTLE_DAYS`.
- Ledger: the `GATEWAY_FEES` account and the `GATEWAY_SETTLEMENT` and `SUPPLIER_PAYMENT` journal kinds.
- Shared: `finance.ts` (types, CSV parser, VAT and invoice maths, fiscal year, numbering).
- Web: the refund tracker and account page show *Being checked* while a refund is requested.

**Tests:** 290/290 pass (269 before, plus 9 in `finance.test.ts` and 12 in `finance-helpers.test.ts`). Eleven
existing tests were updated for refunds that now start *requested*.
- **Refund workflow:**
  - requested → no ledger posting;
  - an Executive gets 403 approving, the initiator can't approve their own, and over-approval gives 400;
  - a lowered amount is approved and the journal follows;
  - pay → `REFUND_PAID`;
  - rejecting restores the booking;
  - the history events are checked.
- **Reconciliation:** the ledger agrees; stuck-pending and not-settled exceptions are flagged.
- **Settlements:**
  - a mismatch blocks posting, the importer can't post, and a duplicate bank reference gives 409;
  - the posted journal balances, and clearing falls by gross;
  - discard works.
- **Payables:** what is owed matches the ledger; a payment goes to approval; a second person executes it;
  a duplicate bank reference gives 409.
- **Receivables:** aging of an agency on credit.
- **Invoices:**
  - the split and VAT are correct, with gapless numbers;
  - a credit note follows a paid refund;
  - updating or deleting an invoice, refund event or posted settlement fails at the database.
- **Unit:** CSV parsing and reading, VAT, invoice and credit-note splits, fiscal year, numbering, buckets.

Checks:
- typecheck is clean (api, web, admin, cms); all four build;
- `npm audit --omit=dev`: 0 vulnerabilities;
- preview:
  - Refunds: approve in the drawer, then the counts and the payout step update;
  - Reconciliation and the settlement draft drawer (posting blocked by unmatched lines);
  - Payables & receivables and Invoices;
  - no horizontal overflow at 375 px.

**Outstanding / notes**
- **No live gateway APIs:** nothing calls a gateway refund or settlement API. Refunds are paid in the
  merchant portal, and settlements are imported as CSV.
- **CSV columns unverified:** the mapping hasn't been checked against real eSewa, Khalti or Fonepay exports.
  Check the preview first.
- **No IRD link:** no CBMS/IRD sync, and fiscal years use AD labels (no Bikram Sambat). Have an accountant
  confirm the VAT treatment before setting `COMPANY_PAN` in production.
- **Older bookings:** only bookings ticketed after the migration get invoices.
- **No downloads:** customers and agencies can't download invoices yet.
- **No rejection message:** a customer isn't notified when a refund is rejected.
- **No supplier recovery:** refunds on issued tickets aren't recovered from suppliers yet.
- **No payment runs:** there are no supplier payment runs or bank files.

**External dependencies:** none new. Production needs the company PAN, legal name and address to issue VAT
invoices.

**Next:** 3.6 — Support desk: escalation & SLAs.

## 3.6 — Support desk: escalation & SLAs (2026-12-03)

Every support request now has first-response and resolution targets by priority, with timers that stop while
we wait for the customer. Late requests escalate automatically to a team lead, and on to the operations manager
if they stay open. Requests are linked to the cancellation or refund they are about, and staff can message a
customer straight from a cancellation or a refund. An SLA report shows how we are doing, and resolved
requests close after 7 quiet days. Details: [support.md](support.md).

**Completed**
- **SLA targets** per priority in `support_sla_policies` (Urgent 30 min / 4 h, High 2 h / 12 h, Normal 8 h /
  2 days, Low 1 day / 4 days), editable by `support.supervise`, with order and range checks.
- **Timers:**
  - due times are written on each ticket at creation and re-timed on a priority change;
  - the resolution clock runs only while `OPEN` (`paused_since`, `paused_seconds`);
  - breach flags are set on the late reply or late resolution, or by the SLA check, and never cleared;
  - one central `statusChange` applies the clock rules for every status change (customer, staff, sidebar,
    auto-close);
  - states shown: On track, Due soon (last 25%), Overdue, Paused, Met, Missed, n/a.
- **Escalation levels** 0 Front line, 1 Team lead, 2 Operations manager:
  - automatic, by the new `support.sla` scheduled task: level 1 on a missed target, level 2 when still open
    50% past the resolution target;
  - manual: raising needs `support.ticket.manage`, lowering needs `support.supervise`, both with a reason
    and an internal note;
  - append-only `support_escalations` history.
- **Auto-close:** the same task closes `RESOLVED` requests quiet for `SUPPORT_AUTO_CLOSE_DAYS` (7; 0 = off),
  with a system line in the thread.
- **Links:** Cancellation and Refund requests (and Payment, for refunds) link to the booking's latest
  cancellation and refund. The Cancellations queue and refund rows carry chips for those requests.
- **Messaging the customer:** staff can open a request on a booking (Awaiting customer, assigned to them, no
  first-response target), linked to a cancellation or refund. The customer gets the reply email and can see
  and answer it with the same booking access as their own requests. This also covers telling a customer why
  a refund was rejected (a 3.5 gap), by hand.
- **SLA report:** first reply and resolution on-time rates and medians (resolution excludes time waiting for
  the customer), escalated, reopened and auto-closed; by priority, category and assignee; and the live
  overdue, due-soon, paused and per-level counts.
- **Admin:**
  - queue: Escalated and Overdue tabs, an SLA column, escalation tags, escalated requests first;
  - ticket: SLA, Escalation and Linked panels;
  - new page SLAs & reporting (`/support/sla`) with the target editor;
  - Cancellations: a Support column with chips and *Message*;
  - refund drawer: *Customer conversation* with chips and *Message the customer* (highlighted after a
    rejection);
  - an alert line for escalated requests.
- Demo data (`/preview/admin`) covers all of it: an auto-escalated urgent request, a manually escalated refund
  request with linked cancellation and refund, targets, and the report.

**Database changes** (migration `0018_support_sla`)
- `support_tickets` gains `first_response_due_at`, `resolution_due_at`, `paused_seconds`, `paused_since`,
  `first_response_breached`, `resolution_breached`, `escalation_level` (0–2), `escalated_at`, `closed_at`,
  `auto_closed`, `reopen_count`, `cancellation_id`, `refund_id` and `opened_by`, with indexes for the SLA
  check, the report and the links.
- New `support_sla_policies` (seeded with the defaults) and `support_escalations` (immutable by trigger).
- Back-fill of existing tickets: due times from the policies, breach flags from stored reply and resolve
  times, `paused_since` for anything not open, and `closed_at` for closed ones. Checked on a copy of the dev
  database and on a database at 0017 with seeded open, waiting and closed tickets.

**API changes**
- `GET /api/admin/support/tickets` takes `escalated` and `overdue`; `counts` gains `escalated` and `overdue`;
  rows gain `escalationLevel` and `sla`.
- Ticket detail gains `closedAt`, `escalations`, `links` and `openedByStaff`.
- New: `POST /api/admin/support/tickets` (open a request on a booking), `POST /tickets/:ref/escalate`,
  `GET` and `PUT /support/sla`, `GET /support/sla-report`.
- Cancellation queue rows and refund rows gain `supportTickets` chips. Dashboard `totals.escalatedSupportTickets`.
- New permission `support.supervise` (Operations Manager by default, granted on upgrade).
- New audit actions `support.ticket.open`, `support.ticket.escalate` and `support.sla.update`.
- New env `SUPPORT_SLA_INTERVAL_SECONDS` (300) and `SUPPORT_AUTO_CLOSE_DAYS` (7).

**Tests:** 307/307 pass (290 before, plus 10 in `support-sla.test.ts` and 7 in the unit `support-sla.test.ts`).
- **Integration:**
  - timers at creation, and re-timing on a priority change;
  - the SLA check flags breaches and escalates to levels 1 and 2;
  - manual escalation, including 403 without `support.ticket.manage` or, for lowering, `support.supervise`, and 409 at the same level;
  - auto-close after the quiet period, and a reopen counting;
  - target validation and the update audit;
  - a refund-linked staff-opened request: the email, guest access and the refund chip;
  - the cancellation link and the queue chip;
  - the SLA report figures.
- **Unit:** due times, timer states, first-response breach, pause and resume, late resolution judged at the
  last stop, reopen and close.
- The existing support tests pass unchanged.

**Checks**
- typecheck is clean (api, web, admin, cms); all four build;
- `npm audit --omit=dev`: 0 vulnerabilities;
- preview: queue tabs and SLA badges; escalating a request to Operations manager; ticket SLA, escalation and
  linked panels; SLAs & reporting; *Message* from Cancellations (the new chip appears); *Message the
  customer* from a refund; no horizontal overflow at 375 px.

**Outstanding / notes**
- **Calendar time only:** targets run 24/7, with no business hours or Nepali holidays.
- **Older tickets:** their earlier waiting time isn't known, so it counts against resolution.
- **When targets change:** new targets apply only to requests opened or re-prioritised afterwards.
- **No emails:** staff get no email on an escalation, and customers get none on auto-close.
- **The report is computed in memory:** fine at current volumes.
- **Cancellation requests have no owner or SLA of their own.** They are tracked through the linked support
  request.

**External dependencies:** none.

**Next:** 3.7 — Audit trail & Operations acceptance.

## 3.7 — Audit trail & Operations acceptance (2026-12-03)

Step 3 is complete. Authorized staff can monitor and manage bookings, supplier transactions, cancellations,
refunds and support issues. A test now proves that every staff route checks a permission and every staff
change writes an audit entry. The audit trail can't be edited, and it has a viewer with filters and CSV export.
Operations was given a keyboard and mobile pass. Details: [audit.md](audit.md).

**Completed**
- **Route coverage test** (`route-coverage.test.ts`): walks the real router: 163 staff routes, 93 of them writes.
  - Every route under `/api/admin` and `/api/cms/admin` must have a permission guard, and every write an audit
    call (or the maker-checker path).
  - Exceptions are listed with reasons. Routes said to be checked or audited in a service must call it, and
    stale entries fail the test.
  - The walk is itself tested on a small router.
  - `requirePermission`, `requireCms`, `requireCap` and `requireArea` now tag themselves, and `asyncHandler`
    keeps the wrapped function, so the test can read them. No behaviour change.
  - Gap found and fixed: the supplier health check wasn't audited (now `supplier.health_check`).
- **Audit log viewer:**
  - API: `GET /api/admin/audit-logs` with period, area, action, actor type, staff member, record and text
    filters, paging, staff names and record links (booking, support request, refund, customer, supplier), and
    facets for the menus;
  - `GET /audit-logs/export` gives the same filter as CSV (up to 50,000 rows, formula-safe cells, rate
    limited), and the export is itself audited (`audit.export`);
  - admin: Access → Audit log (`/audit`), with filters in the URL, a details drawer (*Everything by this
    person*, *Everything on this record*) and Export CSV;
  - booking detail has an *Audit trail* button.
- **Append-only:** `audit_logs` is protected by the `yh_forbid_change()` trigger.
- **Step 3 acceptance test** (`operations-acceptance.test.ts`): one guest flight, end to end over HTTP, each
  step by the owning role with default permissions, each first refused for a role that must not do it.
  - Monitoring: the dashboard (Reporting Analyst, who can't open bookings); the booking list, detail and
    timeline (Booking Executive).
  - Supplier transactions: the Buddha Air call log and a health check (Supplier Manager; refused for Customer
    Support and the Booking Executive).
  - A booking note (Customer Support; refused for the analyst).
  - Cancellation: requested by the customer, seen in the queue, refused for Customer Support, resolved by
    the Booking Executive.
  - Refund: approved by the Finance Manager (refused for the Finance Executive and the Booking Executive);
    paid by the Finance Executive; the maker can't confirm their own payout, and a second Finance Manager
    does; the customer sees it paid.
  - A support request linked to the refund: answered by Customer Support, escalated, and lowered only by
    the Operations Manager; it shows in the SLA report.
  - The audit trail names the right person for every step, and is readable only with `audit.view` (the
    Operations Manager gets 403); the export works.
- **Mobile and accessibility pass** (all 30 Operations pages at 375 px, checked by a script in the preview):
  - no horizontal overflow, and one page heading each;
  - every search box now has a label (the shared `SearchBox`, the header search, the approval reject reason);
  - clickable table rows and cards are reachable with Tab and open with Enter or Space, with a focus ring;
  - tabs move with the arrow keys (one tab stop);
  - drawers: focus moves into the panel and returns to where it was, Tab stays inside, they are labelled by
    their title, and with stacked panels Escape closes only the top one (it used to close both);
  - the phone menu: `aria-modal`, Escape closes it, focus moves to its close button and back to the menu
    button, and `aria-expanded` is set.
- Demo data (`/preview/admin`): audit entries for all of the above. The duplicate demo staff name ("Sabina
  Thapa" twice) is now Nisha Rai for the support agent.

**Database changes** (migration `0019_audit_log`)
- New indexes on `audit_logs`: `(action, created_at)` and `(actor_id, created_at)`.
- New trigger `audit_logs_immutable`. Applied to a copy of the dev database.

**API changes**
- `GET /api/admin/audit-logs` now takes filters and returns `{from, to, total, page, pageSize, logs, facets}`
  instead of a bare `{logs}`. Rows are shaped (`at`, `actorName`, `entityLabel`, `entityPath`, …).
- New: `GET /api/admin/audit-logs/export` (CSV).
- New audit actions: `audit.export` and `supplier.health_check`.
- Shared: `audit.ts` (actor types, area labels, row and page types, the export limit).

**Tests:** 327/327 pass (307 before, plus 6 in `route-coverage.test.ts`, 7 in `audit-log.test.ts` and 7 in `operations-acceptance.test.ts`).
- **Route coverage:** 6 tests: permission on every staff route, audit on every staff write, exemptions that
  name a real service call, no stale exemptions, and a self-check of the walk.
- **Audit log:** 7 tests:
  - 403 without `audit.view`;
  - newest first, with names and record links, sign-ins under the person and a refused one anonymous;
  - each filter, and a `%` searched literally;
  - paging, an empty period, and validation (dates, over 366 days, a bad actor type or area);
  - the CSV export and its own audit entry;
  - `UPDATE` and `DELETE` refused by the database.
- **Step 3 acceptance:** 7 scenarios, as above.

**Checks**
- typecheck is clean (api, web, admin, cms); all four build;
- `npm audit --omit=dev`: 0 vulnerabilities;
- preview: the audit log (area filter, details drawer, one-record filter, CSV export) and the booking's
  *Audit trail*; keyboard flow on Refunds (Tab to a row, Enter, focus in the drawer, stacked drawer, Escape
  twice back to the row); the 375 px script on 30 pages.

**Outstanding / notes**
- **Not covered by the coverage test:** agency (`/api/b2b`) and customer (`/api/me`) routes.
- **No retention:** the audit table grows without limit, by design (append-only).
- **Who can read the log:** `audit.view` stays Super Admin by default. Grant it in Roles & permissions (for
  example to Operations Manager) if wanted.
- **Not a full WCAG audit:** the accessibility pass is keyboard and labelling; colour contrast and screen
  reader runs (VoiceOver, NVDA) haven't been done.
- **Step 3 deferred items, as noted in each milestone:**
  - no business hours for SLAs;
  - no live gateway refund or settlement APIs, and settlement CSV columns unverified;
  - no IRD/CBMS link;
  - no supplier payment runs;
  - no staff email on escalation.

**External dependencies:** none.

**Next:** Step 4 — CMS.

---

## 4.1 — Coupons in the pricing engine (2026-12-04)

Coupon codes now work end to end in the API: a customer's code is checked at checkout, taken off the booking,
held while the booking is unpaid, used when it's paid and given back if the booking never gets there. The
discount reaches the price quote, the ledger, the invoice and cancellation refunds, and Operations has a
read-only Coupons page. A coupon only ever takes off our own charges, never the supplier's fare. Details:
[coupons.md](coupons.md).

**Completed**
- **Coupon terms** (shared `coupons.ts`): percent or fixed amount, maximum discount, minimum spend; products,
  suppliers and route; audience (everyone, signed-in, first paid booking); validity window; total uses, uses per
  customer (account or contact email) and a discount budget; status draft, live, paused or retired.
- **The discount:** the offer on the price after pricing rules, capped by the maximum, by what's left of the
  budget and by our margin (markup + fee − discount rules). One code per booking.
- **Checkout check:** `POST /api/coupons/check` for a flight selection or bus seats returns the price before
  and after, or 422 `COUPON_NOT_VALID` with one of 13 reasons and wording for the customer. It holds nothing and
  is rate limited (20 per 10 minutes) against guessing.
- **Booking with a code:** `couponCode` on `POST /api/bookings` and `POST /api/bus/bookings`. The coupon is
  checked again inside the booking transaction with the coupon row locked, so the last use can't go twice. A code
  that no longer applies refuses the booking and books nothing.
- **The use follows the booking**, in the same transaction as each status change: held when booked, used when
  paid, given back when the booking expires, fails, is cancelled unpaid or is refunded without a ticket. A ticket
  cancelled later keeps its coupon used.
- **Fare changes** keep the coupon on the terms saved at booking time, never more than first promised.
- **Where it shows:**
  - booking: `coupon_code`, `coupon_discount_total` (part of `discount_total`), and `coupon` in the booking
    summary;
  - price quote: `coupon_code`, `coupon_discount`;
  - ledger: the ticketed journal debits a new **Coupon discounts** account (`PROMOTIONAL_DISCOUNTS`) and
    credits revenue before the coupon, so coupon cost is visible on its own;
  - invoice: the service-charge line names the coupon;
  - bus cancellation: the refund keeps our service fee only up to what the customer paid of it after discounts
    (`retainedServiceFee`). This also corrects bookings with a discount rule, which used to keep the full fee.
- **Operations:** Finance → Coupons (`/coupons`, `pricing.view`): every coupon with its offer, scope, uses (paid
  and held) and discount given against the budget; a drawer with the terms, usage and each booking that used it
  (linked), and an audited CSV export of the uses. Booking detail shows the coupon under *Discount*.
- Demo data (`/preview/admin`): four coupons (live, first-bus-only, paused route offer, retired) with uses on
  demo bookings.

**Database changes** (migration `0020_coupons`)
- New tables `coupons` and `coupon_redemptions` (one per booking), with checks on status, calculation,
  audience, positive limits and the validity window.
- New columns `bookings.coupon_code`, `bookings.coupon_discount_total`, `price_quotes.coupon_code`,
  `price_quotes.coupon_discount`, each checked to be between zero and the row's total discount.
- Applied to a copy of the dev database: existing bookings get no coupon and a zero coupon discount.

**API changes**
- New: `POST /api/coupons/check`; `GET /api/admin/pricing/coupons`; `GET /api/admin/pricing/coupons/:id`
  (`format=csv` for the uses).
- `couponCode` (optional) on both consumer booking endpoints; new error code `COUPON_NOT_VALID` (422).
- `BookingSummary.coupon` and `PriceQuoteView.coupon` (new fields).
- New ledger account type `PROMOTIONAL_DISCOUNTS`; new audit action `pricing.coupon.export`; the bus booking
  audit entry records the coupon.
- Bus cancellation quotes may now show a smaller kept service fee (see above).

**Tests:** 347/347 pass (327 before, plus 7 unit and 13 integration tests in the two `coupons.test.ts` files).
- **Unit** (`coupons.test.ts`, 7): the percent, fixed, maximum and margin caps; applying a coupon keeps the quote
  balanced; every term check; code normalising; the kept service fee.
- **Integration** (`coupons.test.ts`, 13):
  - the checkout check for flights and bus seats, and the refusals: unknown, draft, paused, product, supplier,
    route, minimum spend, not started, ended and sign-in needed;
  - booking with a code: the total, quote, booking columns, use held then used on payment, the ticketed journal
    (coupon discounts debited, revenue before the coupon, balanced) and the invoice line;
  - a code that no longer applies refuses the booking and holds nothing;
  - the last use held by an unpaid booking and given back when it is cancelled; two bookings racing for the
    last use (exactly one wins);
  - per-customer limit by contact email (any case); the budget giving the last booking what's left; first-booking
    codes;
  - a fare change keeping the coupon; a paid bus ticket cancelled keeps its coupon and keeps only the part of the
    fee the customer paid;
  - Operations: usage and uses listed, CSV export audited, the coupon on booking detail, and 403 without
    `pricing.view`.

**Checks**
- typecheck is clean (api, web, admin, cms); all four build;
- `npm audit --omit=dev`: 0 vulnerabilities;
- preview: Finance → Coupons list and details drawer.

**Outstanding / notes**
- **No screen creates coupons yet.** Marketing creates them in the CMS, with approval and within limits
  Operations sets, in 4.2. Until then `createCoupon` is only used by tests.
- **No promo code field on the customer site yet** (4.2). The API is ready for it.
- **Discounts are capped at our margin.** A trip with no fee or markup can't be discounted. Going below the
  supplier's fare (marketing-funded) needs a decision on invoicing and VAT first.
- **Agency bookings** can't use coupons; codes don't stack.
- **Flight cancellations** are resolved by staff, who set the refund amount themselves; they should keep the
  coupon in mind (the booking detail shows it).

**External dependencies:** none.

**Next:** 4.2 — Coupons and offers in the CMS and on the site.

## 4.2 — Coupons and offers in the CMS and on the site (2026-12-04)

Marketing now creates coupons in the CMS. Each one is approved by someone else before it goes live, and stays
within limits Operations sets. Customers can type a code at flight and bus checkout, find listed codes on a new
Offers page, and see the code on campaigns that advertise it. A promotion can no longer promise a discount
that no live coupon gives. Details: [coupons.md](coupons.md#creating-a-coupon-in-the-cms-42).

**Completed**
- **Coupon content type** (`coupon`, new CMS area *Coupons*, given to Marketing Managers): code, offer, where it
  applies, audience, dates, limits and *List on the Offers page*, validated by a new schema. Codes are stored
  upper-case, are never reused and can't change once the coupon has been live.
- **Stricter workflow for coupons**:
  - always approved before publishing, whatever the site setting or the publisher's rights;
  - the approver can't be the person who last wrote it or sent it for review;
  - can't be scheduled (its own "valid from" date starts it later).
- **Published state drives pricing**, in the same transaction as the workflow step:
  - publishing creates or updates the live `coupons` row;
  - turning *Active* off pauses it (and on again resumes it), as does unpublishing;
  - archiving or deleting retires it;
  - edits stay in the working copy until approved and published again.
- **Operations' limits** (`coupon_limits`, edited on Operations → Coupons with `pricing.manage`, audited):
  - highest percentage (default 20%);
  - most off one booking (default NPR 1,000; percentage coupons then need a cap within it);
  - largest budget per coupon (default NPR 1,00,000; every coupon then needs a budget).
  Approval and publishing check them and name every problem. The CMS editor shows the same problems as
  marketing types (`couponLimitProblems` in the shared package).
- **Marketing sees usage without bookings or the ledger:** the coupon editor shows uses (paid, held, given back),
  discount given and on hold, and budget left. Customers, references and journals stay in Operations.
- **Coupon entries are hidden** from CMS users without the Coupons area or the approve right (lists, detail,
  versions, dashboard).
- **Promotions link a coupon:**
  - a new *Coupon it advertises* field;
  - discount wording needs a live linked coupon to be approved or published. The manual tick remains only for
    offers an Operations discount rule gives without a code;
  - public promotions carry the coupon's offer, and are hidden while their coupon isn't usable (paused,
    retired, not started, ended, out of uses or budget);
  - promotion cards on the site show *Use code …*.
- **Customer site:**
  - *Have a promo code?* in the flight and bus checkout summaries: applies the code, shows the coupon line and
    new total, and sends `couponCode` with the booking;
  - a refused code at booking can be removed and the booking made again;
  - new `/offers` page: listed codes with their conditions, *Copy*, and *Use on flights / buses*. A code chosen
    there or on a campaign is applied automatically at the next checkout;
  - the booking page shows the coupon in the fare summary.
- **Demo** (`/preview/customer`, `/preview/admin`):
  - invented codes DEMO10 and DEMOBUS on the Offers page, with a demo campaign advertising DEMO10;
  - checkout and booking apply them;
  - Operations' limits panel.

**Database changes** (migration `0021_coupon_cms`)
- `coupons.cms_entry_id` (unique, references `cms_entries`).
- New table `coupon_limits`, one row (`id = 'default'`), with checks on the percentage and positive amounts. With
  no row the defaults apply.
- Applied by the dev API on start (dev database). No data is changed. Existing Marketing Manager roles get the
  new `cms.area.coupons` permission once, through the usual role sync.

**API changes**
- Public: `GET /api/cms/offers`. Promotions in `/api/cms/promotions`, `/homepage` and `/site` include
  `data.coupon`, and promotions whose coupon isn't usable are left out. The sitemap lists `/offers`.
- CMS: entries of type `coupon`; `GET /api/cms/admin/entries/:id/coupon-usage`, `GET /api/cms/admin/coupons/limits`,
  `GET /api/cms/admin/coupons/linkable`. Coupons refuse publishing until approved, refuse scheduling, and refuse
  approval by their author or submitter (403).
- Operations: `GET` and `PUT /api/admin/pricing/coupon-limits`. New audit action `pricing.coupon_limits.update`.
- Shared:
  - `CouponData`, `CouponLimits`, `DEFAULT_COUPON_LIMITS`, `couponLimitProblems`, `PublicOffer`,
    `couponOfferText`, `CouponUsageSummary`, `LinkableCoupon`;
  - `PromotionData.couponCode` and `.coupon`;
  - CMS area `coupons`, type `coupon`; `/offers` in `NAV_INTERNAL_ROUTES` and `RESERVED_PAGE_SLUGS`.

**Tests:** 358/358 pass (347 before, plus 2 unit and 9 integration tests).
- **Unit** (`coupons.test.ts`, +2): the limit checks and the customer wording of an offer.
- **Integration** (`cms-coupons.test.ts`, 9):
  - a coupon goes live only when approved and published, and then works at checkout. Before that it is unknown,
    can't be published by marketing or the administrator, can't be scheduled, and is audited at each step;
  - the four-eyes rule;
  - live terms are kept while a change waits for approval, then apply. The code is locked; *Active* off/on
    pauses and resumes; unpublishing pauses; archiving retires;
  - codes are never reused (live or in another draft);
  - term validation, with empty fields meaning no limit;
  - Operations' limits: defaults, `pricing.manage` only, audited, checked on approval (every problem named) and
    again on publishing after they tighten;
  - marketing's usage view (counts and totals only, no customer data). Content editors can't see, open or create
    coupons;
  - promotions:
    - discount wording without a coupon, or with one not yet live, is refused;
    - a linked live coupon shows in public output;
    - pausing the coupon hides the promotion and the offer;
  - the Offers page lists only ticked, started coupons with uses left, soonest-ending first; the sitemap lists
    `/offers`.

**Checks**
- typecheck is clean (api, web, admin, cms); all four build;
- `npm audit --omit=dev`: 0 vulnerabilities. The full `npm audit` now reports 4 moderate advisories in dev-only
  tooling (esbuild under drizzle-kit and tsup, a dev-server advisory published since 4.1); no dependency changed
  in this milestone;
- preview, customer site:
  - Offers page;
  - campaign card with its code;
  - *Use on flights* → search → checkout applied DEMO10 automatically, capped at the NPR 150 service fee;
  - removing it, and a bus-only code refused on a flight with the customer wording;
- preview, Operations: limits panel shown and edited.

**Outstanding / notes**
- **CMS screens not checked in a browser.** The CMS has no demo mode, and signing in needs a real account. The
  coupon editor, usage panel and promotion coupon picker are covered by typecheck and the API tests only.
  Worth a look when signed in.
- **The Offers link isn't in the navigation by default.** Add it in CMS → Navigation (it's in the link picker).
  Existing sites keep their published menu.
- **Offers and promotions are cached for 30 s** like other public content. A coupon that runs out of uses can
  stay listed for up to that long; checkout still refuses it with the reason.
- **Personal codes** (one per customer) aren't generated; use *uses per customer* on a shared code. Email
  campaigns are 4.5.
- Unchanged from 4.1: discounts are capped at our margin; agency bookings can't use coupons; one code per
  booking.

**External dependencies:** none.

**Next:** 4.3 — Remaining content types.

---

## 4.3 — Remaining content types

**Completed**
- **Destinations** are full content with their own pages:
  - new fields: country (default Nepal), city, page text (rich text), a gallery of up to 12 captioned photos,
    popularity 0–100 and SEO; featured, region, airport and short description as before;
  - each destination has a URL; `/destinations` lists them (featured, then most popular, then manual order);
  - `/destinations/:slug` shows the photo or illustration, place, *Flights from Kathmandu*, the text, the gallery,
    flight routes into its airport, the travel guides written about it (guides first) and three more places;
  - homepage destination cards open the destination page and gain an *All destinations* link;
  - destinations appear in the CMS SEO overview, so the SEO manager can edit them.
- **Blog posts** alongside guides and articles:
  - articles have a **Format**: travel guide, article or blog post;
  - `/inspiration` lists guides and articles; new `/blog` lists blog posts, and a post lives at `/blog/:slug`;
  - a link to an article under the wrong prefix redirects to the right one, and the canonical URL follows the
    format;
  - articles saved before 4.3 have no format and keep showing where they did: guide categories read as guides,
    the rest as articles.
- **FAQs** are their own content type (CMS → Pages → FAQs):
  - question, plain-text answer, one of eight categories, and *Show on the Help centre*; list order sets the order
    within a category; same review and publish workflow; editable by anyone with the pages area;
  - the Help centre lists the marked FAQs and links to all questions;
  - pages can switch on *Show the FAQ library*: every published FAQ, grouped by category, with topic links.
    The FAQs page uses it. Per-page Q&A still works for questions that belong to one page.
- **Homepage sections:**
  - *Seasonal campaign*: a promotion with the new placement *Homepage — seasonal campaign*, shown as a wide band
    with its end date. It follows every promotion rule (coupon link, discount wording);
  - *Recommended trips*: routes marked *Recommended trip*, flights and buses together, with an optional badge. Bus
    routes show only while a bus supplier serves both cities;
  - tours join Recommended trips when they launch (Step 6).
- **Upgrade of existing content**, once, on the first start after this release:
  - destinations without a URL get one from their title (`-2` etc. if taken);
  - the questions inside the `faqs` page become FAQ entries (category *General*, same order, live if the page was
    live), and the page switches to the FAQ library;
  - every change is recorded in the entry's history.
- **Demo preview** (`/preview/customer`): destinations index and pages, FAQs page and Help centre from FAQ
  entries, blog page (empty: no blog posts are invented), seasonal and recommended sections (empty unless content
  exists).

**Database changes:** none. New fields live in the entries' JSON data. The upgrade above rewrites content rows
once and records the marker `upgrade:4.3` in `cms_settings`.

**API changes**
- Public:
  - `GET /api/cms/destinations` now sorts featured, then popularity, then order, and leaves out page text and
    gallery;
  - new `GET /api/cms/destinations/:slug` and `GET /api/cms/faqs` (`?help=1`);
  - `GET /api/cms/articles` gains `format` and `excludeBlog`, and every article carries `data.format`;
  - `/homepage` includes `HOME_SEASONAL` promotions;
  - the sitemap adds `/destinations`, each destination, `/blog` (once there is a post), and blog posts under `/blog/`.
- CMS: entries of type `faq`; destinations have slugs and are in `GET/PATCH /api/cms/admin/seo`.
- Shared:
  - type `faq` (area `pages`), `FaqData`, `PublicFaq`, `FAQ_CATEGORIES`;
  - `ARTICLE_FORMATS`, `ARTICLE_FORMAT_LABELS`, `articleFormat()`, `articlePath()`;
  - `DestinationData` gains country, city, body, gallery, popularity and SEO; `GalleryImage`;
    `PublicDestinationPage`;
  - `RouteData.recommended` and `.badge`; `PageData.showFaqLibrary`;
  - placement `HOME_SEASONAL`; homepage sections `seasonal` and `recommended`;
  - `destination` added to `CMS_SLUG_TYPES`; `destinations`, `blog` and `faq` reserved as page URLs;
    `/destinations` and `/blog` in the navigation link picker;
  - launch content: destination URLs and fields, six FAQ entries, the two new homepage sections.

**Tests:** 368/368 pass in 36 files (358 before, plus 10 integration tests).
- **Integration** (`cms-content-types.test.ts`, 10):
  - launch destinations have pages with their guides and flight routes; drafts and unknown URLs are 404;
  - a full destination: gallery photo resolved, script stripped from the text, popularity ordering, lists without
    page text, homepage order;
  - bad destination data and duplicate or reserved URLs refused;
  - destinations in the SEO overview and the sitemap, drafts left out;
  - blog posts on their own list and off `/inspiration`, old articles' formats, an unknown format refused, blog
    URLs in the sitemap;
  - FAQs grouped in category order and the Help centre subset;
  - FAQ permissions (marketing can't, page editors can), validation, markup stripped, drafts private;
  - homepage layout has both new sections; a seasonal campaign and a recommended route with badge show; badge
    length checked;
  - the upgrade: URLs (with a clash), FAQs moved with order and live state, page switched, history noted, and it
    runs only once.
- `cms.test.ts`: the launch-content check now expects the FAQs page to show the library and six FAQ entries.

**Checks**
- typecheck is clean (api, web, admin, cms); all four build;
- preview, customer site: destinations index, Pokhara's page (guide and route listed), homepage cards linking to
  destination pages, FAQs page grouped by topic, Help centre with its *All questions* link, empty blog page, and
  `/blog/<guide>` redirecting to `/inspiration/<guide>`; no console errors.

**Outstanding / notes**
- **CMS screens not checked in a browser**, as in 4.2: the destination, FAQ and article forms are covered by
  typecheck and the API tests only.
- **Existing homepage layouts don't get the new sections automatically.** Add *Seasonal campaign* and
  *Recommended trips* in CMS → Homepage → Sections. New installs have them.
- **Migrated FAQs are all *General*.** Put them in the right categories after the upgrade.
- **Destination ↔ guide link is by airport code.** A destination without an airport lists no guides.
- **Blog and Destinations aren't in the menu by default.** Add them in CMS → Navigation (they're in the link
  picker).
- JSON-LD, robots.txt and server-side meta tags for these pages are 4.4.

**External dependencies:** none.

**Next:** 4.4 — SEO management.

---

## 4.4 — SEO management

**Completed**
- **Server-side meta tags.** Every HTML page of the customer site now arrives with its own head tags, so crawlers
  and link previews that don't run JavaScript see them:
  - title, description, canonical URL, Open Graph (title, description, type, URL, image), Twitter card and
    handle, and robots;
  - the API builds them (`GET /api/cms/head?path=`) from published content only; nginx includes them into
    `index.html` with SSI (internal `/_seo_head` location, cookies stripped so a preview never leaks in);
  - if the API can't answer, `index.html`'s default title and description are used;
  - the Vite dev server does the same with a small plugin;
  - in the browser, `useSeo` keeps updating the same tags as visitors move around (no duplicates).
- **Structured data (JSON-LD):**
  - homepage: Organization (as `TravelAgency`: name, logo, contact, address and social links from the footer)
    and WebSite;
  - destination pages: `TouristDestination` with place and images;
  - articles: `Article`, or `BlogPosting` for blog posts, with dates, author and publisher;
  - the FAQs page (FAQ library and per-page Q&A) and the Help centre: `FAQPage`;
  - `BreadcrumbList` on destinations, articles, CMS pages and the listing pages;
  - values are escaped so no content can close the script element.
- **Canonical URL and sharing image on every type.** The canonical is the entry's own setting, else its real
  address (an article opened under the wrong section still points at the right one). The sharing image is the
  SEO image, else the entry's image, else the site default.
- **Private and unknown pages** (checkout, account, bookings, tickets, sign-in, previews, support requests) are
  `noindex, nofollow`; search results `noindex, follow`; unknown or unpublished addresses get "Page not found"
  with `noindex`.
- **Managed robots.txt** (`/robots.txt`): keeps crawlers out of the private pages above, adds the SEO manager's
  extra rules (each line checked), names the sitemap, and becomes `Disallow: /` when indexing is off.
- **Site SEO** (CMS → SEO, for SEO managers and settings admins; live on save, audited):
  - *Allow search engines* switch for staging or before launch (robots.txt, every page and the sitemap follow it);
  - extra robots.txt rules, with the robots.txt as served shown beside them;
  - organisation logo for search results; Twitter / X handle.
- **Sitemap:** adds `/help`, image entries for destinations, pages and articles, lists `/offers` only while an
  offer is listed, leaves out entries whose canonical points elsewhere, and is empty while indexing is off.
- **SEO overview:** destinations filter; new checks *No URL*, *Duplicate title*, *Duplicate description*,
  *Canonical points elsewhere*; descriptions and sharing images count the fallbacks the site uses; site-wide
  checks (indexing off, no default sharing image, no organisation logo, site address not https); links to
  sitemap.xml and robots.txt.
- **nginx:** besides the SSI include, locations that set their own `add_header` were dropping the server's
  security headers (pre-existing: the customer site's pages went out without their Content-Security-Policy, and
  the CMS's pages without `X-Frame-Options`, CSP and `X-Robots-Tag`). Caching now uses `expires`, so the headers
  apply everywhere.

**Database changes:** none. Site SEO is a new `cms_settings` row (`seo`).

**API changes**
- Public: new `GET /api/cms/head?path=` (`format=json` for the data) and `GET /api/cms/robots.txt`; sitemap as
  above; `GET /api/cms/site` settings gain `allowIndexing` and `twitterSite`.
- CMS: new `GET/PATCH /api/cms/admin/seo/settings` (audit `cms.seo.settings.update`); `GET /seo` returns each
  item's `path` and a `site` report.
- Shared (`seo.ts`): `SeoSettings`, `DEFAULT_SEO_SETTINGS`, `ROBOTS_LINE`, `STATIC_PAGE_SEO` (the fixed pages'
  titles and descriptions, used by both the server and the app), `PRIVATE_PAGE_PREFIXES`, `isPrivatePath()`,
  `fullTitle()`, `entryPath()`; `bus` and `support` reserved as page URLs.

**Tests:** 380/380 pass in 37 files (368 before, plus 12 integration tests).
- **Integration** (`cms-seo.test.ts`, 12): homepage tags and Organization/WebSite data; destination and
  breadcrumbs; article canonical under the right section; FAQPage on the FAQs page and Help centre; private,
  search, unknown and unpublished addresses; an entry's own SEO fields, sharing image and escaping; robots.txt
  rules; Site SEO permissions, validation and audit; indexing off across robots.txt, tags, sitemap and site
  settings; sitemap images and canonical-elsewhere exclusion; overview checks and duplicates.

**Checks**
- typecheck clean (api, web, admin, cms); all four build; the SSI directives survive the Vite build.
- Against the local API in the browser pane: the raw HTML of `/`, `/destinations/pokhara`, a guide opened under
  `/blog/`, `/checkout` and an unknown page carries the right tags and JSON-LD; `/robots.txt` is served; moving
  from Pokhara to `/destinations` in the app updates the tags, removes Pokhara's JSON-LD and leaves one of each
  tag; no console errors.

**Outstanding / notes**
- **nginx not run here** (no Docker daemon). The SSI include and the header change need a check once deployed:
  `curl -s https://<site>/destinations/pokhara | grep canonical`, and that the CSP header is on HTML pages.
- **CMS screens not checked in a browser**, as in 4.2 and 4.3 (the Site SEO panel and overview).
- **Set the customer site address to https://** in CMS settings before launch; canonical URLs and the sitemap
  use it.
- **Local dev data still says "eYatra"** (site name, footer, homepage SEO title were seeded before the rename).
  Production seeds say YatraHyve.
- Page content is still rendered in the browser; only the head is server-rendered.

**External dependencies:** none. (Search Console / Bing Webmaster verification and sitemap submission are done
by whoever owns the domain.)

**Next:** 4.5 — Marketing consent and email campaigns.

## 4.5 — Marketing consent and email campaigns

**Completed**
- **Consent.**
  - Registration has an unticked checkbox with the consent wording.
  - Account → Profile & security has *Email preferences* to opt in or out. Booking and account emails are
    unaffected.
  - Every change is logged with:
    - its source (registration, account, unsubscribe page, one-click, staff);
    - the wording version;
    - the campaign whose link was used;
    - IP and user agent.
  - Registering without ticking the box logs nothing.
- **Suppression list.** Addresses on it never get marketing email, whatever their consent says.
  - Opting out adds the address automatically, and only the customer can lift that by opting in again.
  - Staff add bounces, complaints and manual blocks in CMS → Email marketing → Suppression list (audited).
  - A customer opting in never lifts those.
- **Unsubscribe.**
  - Each campaign email carries a signed, non-expiring per-customer link to `/unsubscribe`.
    - The page shows the masked address and a button; opening it changes nothing.
    - It is `noindex` and kept out of robots.txt.
  - RFC 8058 one-click: `List-Unsubscribe` and `List-Unsubscribe-Post` headers point at
    `POST /api/marketing/unsubscribe`, so mail clients' unsubscribe buttons work.
  - A tampered link is refused.
- **Campaigns in the CMS** (new type `campaign`, area *promotions*: Email marketing → Email campaigns). The
  editor has:
  - subject, plain-text message, optional button and link;
  - an audience (everyone who agreed / with a ticketed booking / never booked) with a live count of who it reaches;
  - an email preview rendered from the stored template;
  - a *Sending* panel with recipients, waiting, sent, failed, skipped and unsubscribed counts, which refreshes
    while sending.
- **Approval and sending.**
  - Campaigns always need approval, by someone other than the author, as for coupons.
  - Publishing sends ("Send now"), or it can be scheduled. A campaign is sent once and can't be edited afterwards.
  - Unpublishing ("Stop sending"), archiving or deleting cancels what hasn't gone, including emails waiting for a
    retry.
  - Sending is refused when SMTP isn't configured or the audience is empty.
- **Delivery.**
  - A `campaign.prepare` job fixes the recipient list.
  - `campaign.batch` jobs then hand `CAMPAIGN_BATCH_SIZE` recipients every `CAMPAIGN_BATCH_SECONDS` to the
    existing outbox, so retries, backoff and the outbox screen all apply.
  - A new per-event delivery hook in the outbox re-checks each recipient just before sending and adds the
    unsubscribe headers. It skips:
    - cancelled campaigns;
    - closed accounts;
    - customers who unsubscribed or were suppressed in the meantime.
- **Template.** The new `MARKETING_CAMPAIGN` template is editable in Operations → Notifications.
  - It must keep `{{unsubscribeUrl}}`.
  - Marketing emails get a footer saying why the customer receives them.
- **Operations:** the customer page shows marketing consent, suppression and the consent log.

**Database changes:** migration `0022_marketing_campaigns`:
- `users.marketing_consent` (default false) and `marketing_consent_at`;
- new tables `marketing_consent_log`, `marketing_suppressions` (email primary key), `email_campaigns` (one per
  CMS entry) and `campaign_recipients` (unique per campaign and email, linked to the outbox row).

**API changes**
- **Customer:**
  - `POST /api/auth/register` accepts `marketingConsent`;
  - new `GET/PUT /api/me/marketing` (audit `customer.marketing.opt_in` / `opt_out`);
  - new `GET/POST /api/marketing/unsubscribe` (CSRF-header exempt, for one-click).
- **CMS:**
  - new `GET /entries/:id/campaign`, `GET /campaigns/audience`, `POST /campaigns/preview`;
  - `GET/POST/DELETE /marketing/suppressions` (audit `marketing.suppression.add` / `remove`);
  - the entry workflow sends, cancels and refuses edits for campaigns.
- **Operations:** the customer detail gains `marketing`.
- **Notifications:**
  - event `MARKETING_CAMPAIGN`;
  - `registerDeliveryHooks(event, {guard, headers})`;
  - outgoing messages can carry headers (passed to nodemailer).
- **Shared:** `marketing.ts` (consent wording, sources, suppression reasons, audiences, `CampaignData`,
  `CampaignSendView`, `MarketingPreferences`); `campaign` CMS type; `unsubscribe` reserved as a page URL and
  private for SEO.
- **Env:** `CAMPAIGN_BATCH_SIZE` (200), `CAMPAIGN_BATCH_SECONDS` (60).

**Tests:** 392/392 pass in 38 files (380 before, plus 12 integration tests).
- **Integration** (`marketing-campaigns.test.ts`, 12):
  - consent at registration and in the account, with log and suppression;
  - a bounce stays suppressed after the customer opts in;
  - suppression list permissions and audit;
  - campaign permissions, validation and preview;
  - approval required, and the author can't approve their own campaign;
  - sent once, to the right customers, in batches, with the unsubscribe headers;
  - one-click unsubscribe with masked status, counts, and a tampered token refused;
  - the delivery hook skips a customer who unsubscribed after the list was fixed;
  - unpublishing cancels the rest;
  - the template must keep the unsubscribe link;
  - Operations consent view.

**Checks**
- typecheck clean (api, web, admin, cms); all four build.
- In the browser pane, against the local API, with a test customer created there:
  - the registration checkbox records consent, and the account's *Email preferences* shows it on;
  - `/unsubscribe` with a real signed link shows the masked address, and its button turns consent off;
  - a tampered link shows "isn’t valid".

**Outstanding / notes**
- **CMS screens not checked in a browser** (campaign editor, sending panel, suppression list), as in 4.2–4.4.
- **No bounce or complaint processing** from the mail provider: add them to the suppression list by hand until a
  provider with webhooks is chosen.
- **Provider limits and sender reputation:**
  - set the batch size and interval to the SMTP provider's quota;
  - set up SPF, DKIM and DMARC on the sending domain before the first campaign (Gmail and Yahoo require them
    for bulk senders).
- **Unsubscribe links in sent emails stop working if `JWT_SECRET` is rotated.** Customers can still opt out in
  their account.
- **Consent wording:** if it changes, bump `MARKETING_CONSENT_WORDING.version` so the log shows who agreed to
  which text.
- Details in [marketing.md](marketing.md).

**External dependencies:** an SMTP provider that allows bulk marketing email, and DNS access for SPF, DKIM and
DMARC.

**Next:** 4.6 — CMS users and CMS acceptance.

## 4.6 — CMS users and CMS acceptance

**Completed**
- **Users screen** (CMS → Users & permissions):
  - search by name or email, and filter by role and status (active, password not yet changed, locked,
    disabled), with a count of each;
  - columns for assigned content and the exact last sign-in on hover;
  - each person's dialog shows status, when they were added, last sign-in, lock expiry, assigned content and
    their latest activity, linked to *All their activity*;
  - Activity logs accept `?actor=` and show a removable "Only <name>" filter.
- **Administrator-chosen passwords are temporary.** A new account, or a password reset from the users screen,
  must be replaced at the next sign-in:
  - until then the CMS answers only who-am-I and the password change (enforced by the API, not just the screen);
  - the CMS shows a *Choose your own password* screen;
  - the new password must differ from the temporary one;
  - a reset also ends the person's sessions;
  - administrators change their own password from My account, not the users screen.
- **Sign out everywhere** for a person (ends their sessions in both apps; audited).
- **Hand over assigned content when disabling someone.** The dialog offers the active CMS users; the API refuses
  the person themself, inactive or non-CMS people; the number moved is audited.
- **Role separation, tested end to end.**
  - Every default CMS role holds only `cms.*` permissions, in the definitions and in the database.
  - For each CMS role:
    - Operations refuses the sign-in (audited `admin.login_denied`);
    - the CMS session gets 401 from **every** Operations route, found by walking the real router (bookings,
      customers, payments, refunds, ledger, finance, staff…);
    - the CMS cookie presented as an Operations cookie is rejected.
  - The CMS can't hand out anything outside the CMS: no non-CMS role on the users screen, no unknown area or
    action in the permission matrix. Even granting every CMS permission to every role adds nothing outside `cms.*`.
  - People who also work in Operations (or Super Admins) can't be changed from the CMS.
- **Step 4 acceptance test** (`cms-acceptance.test.ts`). For each journey:
  1. The author creates it; it isn't public.
  2. They preview it on the real site; only they see it.
  3. They can't publish or approve it; they submit it.
  4. Someone else approves and publishes it.
  5. It appears on the consumer API, and every step is audited.

  The journeys:
  - destinations, flight routes, guides, blog posts, pages and FAQs (content editor);
  - features and the hero (content manager);
  - banners and promotions (marketing);
  - a coupon (marketing). It is refused at checkout until it is published, then gives its discount on a real
    flight quote and is listed on the Offers page.

  Email campaigns are covered by their own suite (4.5).
- **CMS mobile and accessibility pass** (from the code):
  - **Dialogs:** they move focus in, keep Tab inside, close on Escape (only the top one when stacked) and return
    focus to what opened them. They are labelled by their title and sit as a bottom sheet on phones. Footer
    buttons wrap.
  - **Mobile menu:** it is a proper dialog with the same focus handling.
  - **Header and search:**
    - a *Skip to content* link;
    - a labelled search, plus a search button on phones, where the header search was hidden;
    - the search page has its own search box;
    - the account menu has a label and closes on Escape.
  - **Forms and labels:**
    - required fields say "required" to screen readers instead of "star";
    - field errors are announced;
    - the role-permission checkboxes have names, and their rows and columns are table headers;
    - the media search is labelled.

**Database changes:** migration `0023_staff_must_change_password`, which adds `staff_users.must_change_password`
(default false; existing accounts are unaffected).

**API changes**
- **CMS:**
  - `GET /auth/me` and the sign-in return `mustChangePassword`;
  - while it is set, every other CMS route returns 403;
  - `POST /auth/password` clears it and refuses an unchanged password.
- **CMS users:**
  - `GET /users` adds `mustChangePassword` and `assignedCount`;
  - `POST /users` and a password set through `PATCH /users/:id` make the password temporary;
  - `PATCH /users/:id` accepts `signOut` and `reassignTo` and returns `reassigned`;
  - your own password, role, status or sessions can't be changed there (409).
- **Shared staff auth:** `StaffActor.mustChangePassword`.

**Tests:** 414/414 pass in 40 files (392 before, plus 22 integration tests).
- **`cms-acceptance.test.ts` (11):** the ten content journeys above and the coupon.
- **`cms-access.test.ts` (11):**
  - default roles are CMS-only;
  - per CMS role: Operations sign-in, every Operations route, and a cookie swap;
  - the CMS can't grant outside the CMS;
  - mixed accounts are managed only from Operations;
  - temporary passwords;
  - sign out everywhere and hand-over on disable;
  - users-screen permissions.

**Checks**
- typecheck clean (api, web, admin, cms); all four build.
- The CMS sign-in page at phone width in the browser pane: labelled fields, no sideways scroll.

**Outstanding / notes**
- **The signed-in CMS screens have still not been checked in a browser** (as in 4.2–4.5): there's no local test
  account. Adding a throwaway CMS administrator to the local dev database was blocked by this session's
  permissions, so the mobile and accessibility pass was done by reading the code.
  - To check them: sign in locally with the `CMS_BOOTSTRAP_*` account.
  - Or allow a local test account, and they can be checked here (users screen, campaign editor, suppression
    list, the forced password screen, dialogs at phone width).
- **Temporary passwords apply to CMS-managed accounts.** Operations' own staff screen doesn't set the flag yet.
  An account created there gets no forced change, and Operations doesn't enforce it.
- **Bootstrap accounts** (`*_BOOTSTRAP_*`) aren't marked temporary, since the deployer chose the password.

**External dependencies:** none.

**Step 4 complete.** Against the spec's Step 4 list:
- coupons with limits, budgets and audiences;
- offers and campaigns;
- all content types;
- SEO;
- marketing consent and email campaigns;
- CMS users;
- the acceptance criterion, now tested.

Featured packages wait for tours (Step 6), and SMS campaigns for an SMS provider.

**Next:** Step 5 — B2B agency portal (plan first).

---

## 5.1 — Business app, agency registration and verification

**Completed**
- **YatraHyve Business** (`apps/business`, port 5176 in development, `:8083` in Docker).
  - **Its own look:** a dark brand sidebar and a split sign-in screen. It reuses the shared buttons, panels and
    notes, so it behaves like the other YatraHyve apps.
  - **Signed out:** sign in, *Forgot your password?* (6-digit email code), and a three-step registration (your
    business, office and contact, your sign-in) that checks each step before moving on.
  - **Navigation comes from the user's permissions and the agency's status.** An agency that is still applying
    sees only *Application*. An approved agency sees *Overview* and *Agency profile*. Later milestones add their
    entries with their permissions.
  - **Application page:**
    - progress (details, documents, review, approved);
    - a banner for the current status, quoting what Operations last asked for;
    - editable business details;
    - each required document with its review status and the reason it was turned down;
    - optional documents;
    - *Send application*, with a note;
    - the history.

    Everything locks during review. Users without `b2b.profile.manage` see it read-only.
  - **Overview** (approved agencies) shows only real data: the agency, the user's role, and the live wallet
    balance, credit limit and pending top-ups (`b2b.wallet.view`).
  - **Mobile:** the menu is a drawer, and there is no sideways scroll at 375px.
  - **Accessibility:** labelled fields with announced errors, a skip link, and step progress with
    `aria-current`.
- **Registration and the application, end to end in the API** (see [agencies.md](agencies.md)):
  - **Public registration** creates a `PENDING` agency and its Agency Admin in one transaction and signs them
    in. Duplicate PAN/VAT numbers and emails are refused.
  - **Agencies still applying can sign in but do nothing else.** Every business route stays `APPROVED`-only.
    Suspended and closed agencies can't sign in.
  - **Sending the application** needs the PAN/VAT number and both required documents (company registration and
    PAN/VAT certificate).
  - **Agency password reset:** hashed 6-digit codes, 5 tries, 15 minutes; a reset ends every session and lifts
    any lock.
- **Private document storage.** Documents and signed contracts are stored outside the CMS media library, in
  `AGENCY_DOCS_DIR`, under server-generated keys.
  - **Uploads:** PDF, JPEG or PNG, checked by content; 10 MB each; 20 per agency.
  - **Serving:** only to the agency's own users and staff with `agency.view`. Files go out `no-store`,
    `nosniff` and sandboxed.
  - **Audit:** every staff view is audited.
- **Operations → Agencies** (new nav item under Customers, `agency.view`).
  - **List:** tabs per status, starting with *To review* (oldest application first). Search by code, name,
    email, PAN or city; filter by source (registered online or added by Operations); documents waiting; pages.
  - **Agency page:**
    - business details, with *Edit*;
    - documents: open (audited), accept, or *Not accepted* with a reason; Operations can also upload;
    - the actions allowed from the current status, each asking for a reason the agency sees: *Start review*,
      *Ask for changes*, *Approve*, *Reject*, *Suspend*, *Close account*, *Reactivate*;
    - what still blocks approval;
    - people, with *Add user* (temporary password);
    - sub-agents;
    - contracts and agreements: add with an optional signed copy, attach or replace the signed copy, open it,
      end it early with a reason; the state comes from the dates;
    - the history, with staff names.
  - **First approval** is refused until both required documents are accepted. Reactivation skips this check.
- **The agency is emailed at every step:** application received, changes requested, approved or reactivated,
  rejected, suspended, closed, and the password reset code. Links use `PUBLIC_BUSINESS_URL`; before, they used
  the customer site's `/business`, which doesn't exist.
- **Deploy:**
  - nginx server block `:8083` for Business: its own CSP, `noindex`, 12 MB uploads, and 404 for the Operations
    and CMS APIs;
  - the customer host now returns 404 for `/api/b2b/*`;
  - the admin host accepts 12 MB uploads;
  - Dockerfile, compose (port and `agency-docs` volume), `npm run dev` and `dev:business`, and a launch config.

**Database changes:** migration `0024_agency_onboarding`.
- **New tables:**
  - `agency_documents`: kind, file, status, reason, who uploaded and reviewed, soft delete;
  - `agency_contracts`: kind, title, reference, dates, notes, signed copy, ended early with reason, created by;
  - `agency_password_resets`.
- **`agencies` gains** `city`, `website`, `licence_number`, `contact_name`, `contact_phone`, `registered_via`
  (default `OPS`, so existing agencies are unchanged) and `submitted_at`.
- **`agency_status_history.agency_user_id`:** set when the agency itself sends the application.

**API changes**
- **New, `/api/b2b`:**
  - `POST /register`;
  - `POST /auth/password/forgot`, `/verify`, `/reset`;
  - `GET`/`PATCH /application`;
  - `POST /application/documents?kind=`, `GET /application/documents/:id/file`,
    `DELETE /application/documents/:id`;
  - `POST /application/submit`.
- **Changed, `/api/b2b/auth/me` and `/auth/login`:** they now succeed for agencies that are still applying.
  Business routes are unchanged (`APPROVED` only).
- **`/api/admin/agencies`:**
  - **list** gains `q`, `via`, `page`, `counts` and `docsWaiting`;
  - **detail** adds documents, contracts, `approvalBlockers` and named history;
  - **new:** `PATCH /:id`, document upload, file and review, and contracts (create, file, view, terminate);
  - **`POST /:id/status`** refuses a first approval without accepted documents (409, with `blockers`).
- **New permission:** `b2b.profile.manage` (Agency Admin).
- **New notification events:** `AGENCY_APPLICATION_RECEIVED`, `AGENCY_CHANGES_REQUESTED`, `AGENCY_SUSPENDED`,
  `AGENCY_DEACTIVATED`, `AGENCY_PASSWORD_RESET_CODE` (sensitive). Their default templates are created at boot.
- **New env:** `AGENCY_DOCS_DIR` (default `.data/agency-docs`). Tests use a throwaway temporary directory.

**Tests:** 426 in 41 files (4.6 had 414): 415 pass. The 11 that fail are the time-of-day failures below, not 5.1. New: `agency-onboarding.test.ts` (12); `identity-rbac.test.ts` updated.
- **`agency-onboarding.test.ts` (12):**
  - registration and duplicates;
  - an agency still applying is signed in but blocked from business routes;
  - details editing;
  - uploads: checked by content, private storage, safe headers, not reachable through the media route;
  - sending needs the required documents and locks the application;
  - Operations list, search, document view (audited), rejection with reason, *ask for changes*;
  - the agency sees the message, replaces the document and resends;
  - approval blocked until documents are accepted, then approved with the Business URL in the email;
  - suspension, reactivation without documents, closure, and the emails for each;
  - rejection and resending;
  - Booking Agents can read but not change the application;
  - agencies can't reach each other's files;
  - Operations uploads and edits;
  - contracts (validation, signed copy, download headers, states, end early, audit);
  - password reset (unknown email, sensitive code, wrong code, reuse, old session ended).
- **`identity-rbac.test.ts`:** updated for the new sign-in rule and the document gate on approval.

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build.
- **In the browser pane on localhost**, with generated test values in the local dev database:
  - registered a test agency through the three steps (field errors shown on an empty step);
  - landed on its application, uploaded both required documents, and sent it; the page locked and showed the
    review banner;
  - the document link returned the PDF with `no-store` and a sandbox CSP;
  - checked the layout at 375px and at 1280px. Fixed the mobile menu's close button, which overlapped the
    "Business" label.

**Outstanding / notes**
- **Operations → Agencies has not been checked in a browser.** There's no local staff account I may use (as in
  4.2–4.6). It is typechecked and its API is covered by the tests. To check it: sign in to Operations locally
  with the `ADMIN_BOOTSTRAP_*` account. The test agency *Gorkha Test Travels* (AG00001) is waiting in *To
  review* in the local dev database.
- **Time-of-day test failures, not caused by 5.1:** the full run was made between 00:00 and 05:45 Nepal time, when the UTC date is still the previous day. Eleven date-window tests fail then: audit-log ×3, finance ×4, ledger ×1 (wallet statement), operations-acceptance ×2, support-sla ×1. They fail the same way on 33e936f with the 5.1 changes stashed, and pass outside that window. Fixing their date handling is a separate change.
- **No virus scanning of uploads**, and **no PAN/VAT lookup** against the tax office; staff check the
  certificate.
- **Operations isn't alerted to new applications** except by the *To review* count.
- **Creating an agency from Operations** has no screen (API only); agencies register themselves.
- **Agency staff management in the portal** is 5.7.

**External dependencies:**
- a public host name and TLS for YatraHyve Business (`PUBLIC_BUSINESS_URL`);
- SMTP, already needed, for the application and reset emails;
- a backed-up volume for `AGENCY_DOCS_DIR` in production.

**Next:** 5.2 — B2B booking engine: flights and buses.

---

## 5.2 — B2B booking engine: flights and buses

**Completed**
- **`/api/b2b` booking engine** on the same services as the consumer site (see [b2b-booking.md](b2b-booking.md)).
  A booking has an agency owner, `{channel: 'B2B', agencyId, agencyUserId}`. Search, holds, payment, ticketing,
  cancellation and refunds are the existing code paths.
  - **Priced for the agency:** flight and bus search take the sale channel, so the pricing engine applies B2B
    rules and that agency's rules only. Each offer carries the agency commission (`agencyCommission`,
    `agencyCommissionFrom`). Exact quotes before booking return total, commission and net.
  - **Booking:** flights hold seats with the airline straight away, with a retry route if the hold fails. Buses
    book and hold seats in one step. Both need an `Idempotency-Key`. Passengers and contact are the agency's
    customer; consumer coupons are refused.
  - **Paying:** from the agency wallet (balance plus credit limit, settled at once with a ledger debit), or a
    gateway Finance has switched on for B2B. Gateway returns go to the Business portal and are verified by the
    server.
  - **Documents:** e-ticket PDF, and invoice and credit-note PDFs drawn from the stored invoice rows (new
    `invoice-pdf.ts`), billed to the agency.
  - **Cancelling:** a quote by mode (free, instant with the operator's charge, request for flights, none), then
    cancel. Refunds go through Finance as before.
  - **Booking list per agency:** stage tabs with counts, product, who booked (including "me"), text search,
    booking dates, pages. Another agency's booking is always a 404.
  - **Permissions:** `b2b.booking.create`, `b2b.booking.view`, `b2b.booking.cancel` (accountants view only). A
    suspended agency gets 403. Bookings, payments and cancellations are audited.
- **Portal screens** in YatraHyve Business:
  - **New booking:** product tabs from the catalogue. International flights, hotels and eSIM show as *not yet
    available* (Step 6).
  - **Flights:** search (with the passengers' nationality), results with customer fare, commission and net,
    passengers and customer, review, hold.
  - **Buses:** search, trips, seat map, boarding and dropping points, passengers, review with the operator's
    cancellation bands, hold.
  - **Booking detail:** pay panel (methods, hold countdown), payment result and verify, itinerary, passengers and
    tickets, customer, payments, cancellation and refund, price breakdown, documents, cancel panel.
  - **Bookings list:** cards on phones and tablets, a table from 1024px; filters fold away on phones.
  - **Navigation:** *New booking* and *Bookings*, by permission; shortcut cards on the Overview.
- **Commission clawback** (decided after the first 5.2 commit): when an issued agency ticket is refunded, the
  whole commission is taken back from the agency's wallet as Finance approves the first refund (journal
  `COMMISSION_REVERSED`, once per booking; the ledger check backfills it). No refund, no clawback. The booking
  page says so.
- **Fixed on the way:** the bus seat map was priced with the stored basis of the trip's latest search,
  whatever channel made it. A B2B price could reach a consumer (and the other way round). It is now priced for
  the caller.

**Database changes:** migration `0025_b2b_bookings`: index `bookings_agency_user_idx` on
`(agency_user_id, created_at)`, for the "booked by" filter. No new tables.

**API changes**
- **New, `/api/b2b`:** `GET /catalog`, `/airports`; `POST /flights/search`, `/flights/quote`,
  `/flights/bookings`; `GET /bus/cities`, `/bus/search`, `/bus/trips/:tripId/seats`; `POST /bus/quote`,
  `/bus/bookings`; `GET /bookings`, `/bookings/:ref`; `POST /bookings/:ref/reserve`;
  `GET /bookings/:ref/payment-methods`; `POST /bookings/:ref/pay`, `/bookings/:ref/payments/verify`;
  `GET /bookings/:ref/cancellation`; `POST /bookings/:ref/cancel`; `GET /bookings/:ref/eticket.pdf`,
  `/bookings/:ref/invoices/:id/pdf`.
- **Moved:** the agency payment-methods and pay routes from `agencies.routes.ts` to the new router.
- **Payment methods:** eSewa, Khalti, Fonepay, connectIPS and the dev gateway now have a B2B settings row,
  created **off** at boot. Bank transfer stays consumer-only; the wallet stays B2B-only and on.
- **Gateway callback:** an agency booking returns to `PUBLIC_BUSINESS_URL/bookings/<ref>?payment=…`.
- **Shared types:** `b2b.ts` (catalogue, stages, list and detail views); `PricedOffer.agencyCommission`,
  `BusTrip.agencyCommissionFrom`.

**Tests:** 437 in 42 files (5.1 had 426): 426 pass. The 11 that fail are the same time-of-day failures as in 5.1 (below), not 5.2. New: `b2b-bookings.test.ts` (11); `payments-methods.test.ts` updated.
- **`b2b-bookings.test.ts` (11):**
  - catalogue (live and *not yet available* products);
  - B2B pricing with markup and commission, not leaking to another agency or to consumers;
  - quotes; permissions (accountant refused search; signed out refused);
  - flight: book, wallet pay, ticket, commission credited, e-ticket and invoice PDFs, cancellation request;
  - gateway pay once Finance enables it for B2B, with the default B2B rows and the return to the Business URL;
  - idempotency, coupons refused, missing key refused;
  - free cancellation of an unpaid hold, and isolation between agencies;
  - no funds, so the wallet shows as unavailable;
  - bus: search, seat map priced per caller, quote, book, pay, instant cancel;
  - list filters (stage, product, booked by, text, dates);
  - a suspended agency gets 403;
  - commission clawback: nothing while the refund waits for Finance, taken once when approved (not again for a
    second refund), shown on the booking, and the ledger check stays clean.
- **`payments-methods.test.ts`:** updated for the B2B gateway rows.

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with a generated test agency, wallet and B2B rules:
  - flight search showing customer fare, commission and net; book; pay from the wallet; ticketed;
  - e-ticket and invoice downloads (PDF, attachment);
  - bus seat map, book, pay, instant cancellation with the refund requested to the wallet;
  - the list and detail at 1280px, 800px and 375px, with no sideways scroll; the products not yet available;
    the phone menu.
  - **Fixed from the check:** a blank *New booking* page (an effect returned the Promise from
    `scrollIntoView`), the cramped table at tablet width, wrapping of long emails, raw refund and cancellation
    statuses, misleading e-ticket text on a cancelled booking, and the invoice title without VAT.

**Outstanding / notes**
- **Operations screens** (Payment methods' agencies tab, bookings) were not checked in a browser, for the same
  reason as 4.2–5.1: no local staff account I may use.
- **Not in 5.2:** saved agency customers (5.3), the agency's own markup (5.4), wallet top-up by gateway,
  sub-agents (5.6), infants online (as on the consumer site).
- **Time-of-day test failures, as in 5.1:** the full run was made at 00:56 Nepal time. The same 11 date-window
  tests fail (audit-log ×3, finance ×4, ledger ×1, operations-acceptance ×2, support-sla ×1); they pass outside
  00:00–05:45 NPT. Fixing their date handling is a separate change.

**External dependencies:** merchant accounts (or the existing ones' agreement) for gateway payments by agencies,
before Finance switches any gateway on for B2B.

**Next:** 5.3 — Agency customers.

---

## 5.3 — Agency customers

**Completed**
- **The agency's customers** on YatraHyve Business (see [agency-customers.md](agency-customers.md)):
  - **Customers:** name, email, mobile, address, notes, who added them, last booked. Add, edit, delete; one
    customer per email within an agency.
  - **Travellers** for each customer (up to 30): names as on the ID, gender, date of birth, nationality, and an
    ID document (passport, citizenship, national ID, driving licence, other) with number, country and expiry.
  - **ID numbers are encrypted** (AES-256-GCM, new `AGENCY_DATA_KEY`, bound to the agency and traveller). Only
    the last four characters are returned; showing the full number is a separate, rate-limited, audited call.
    Key rotation re-encrypts at boot, like supplier credentials.
  - **Search** by name, email, phone or a traveller's name; sort by last booked, name or newest; **CSV export**
    (no ID numbers, formula-safe, audited).
  - **Deleting** a customer removes them and their travellers; their bookings stay, unlinked.
- **Chosen at booking** (flights and buses): find a saved customer to fill the contact, fill each passenger
  from a saved traveller (bus ages worked out from the date of birth; women-only seats offer female travellers
  only), or save a new customer from the contact. New passengers are saved to the customer by default. The
  booking records the customer.
- **Booking history:** the agency's booking list filters by customer; the customer page shows their latest
  bookings; the booking page links to the saved customer.
- **Kept apart from YatraHyve:** agency customers are not accounts and are never used for marketing. Operations
  → Customers (3.3) now counts consumer bookings only; before 5.3 an agency booking's contact appeared there as
  a YatraHyve guest customer.
- **Portal:** *Customers* in the menu (`b2b.customer.manage`), the list (cards on phones, a table from 768px),
  and the customer page (details, travellers, bookings).

**Database changes:** migration `0026_agency_customers`.
- **New tables:** `agency_customers`; `agency_customer_travellers` (with `document_number_encrypted` and
  `document_number_last4`).
- **`bookings.agency_customer_id`** (set null when the customer is deleted), with an index on it and
  `created_at`.

**API changes**
- **New, `/api/b2b`:** `GET`/`POST /customers`; `GET /customers/export.csv`; `GET`/`PATCH`/`DELETE
  /customers/:id`; `POST /customers/:id/travellers`; `PATCH`/`DELETE /customers/:id/travellers/:tid`;
  `POST /customers/:id/travellers/:tid/document`.
- **Changed:**
  - `POST /flights/bookings` and `/bus/bookings` accept `customerId`, `saveCustomer` and `saveTravellers`
    (these need `b2b.customer.manage`);
  - `GET /bookings` accepts `customer`; list items carry `agencyCustomerId`; the booking detail carries
    `agencyCustomer`;
  - `/api/admin/customers` (Operations) counts consumer bookings only.
- **New env:** `AGENCY_DATA_KEY` (required in production, different from `SUPPLIER_CREDENTIALS_KEY`) and
  `AGENCY_DATA_KEY_PREVIOUS`.

**Tests:** 443 in 43 files (5.2 had 437), all passing. New: `agency-customers.test.ts` (6). `misc.test.ts` now also checks that production refuses to start without `AGENCY_DATA_KEY`.
- **`agency-customers.test.ts` (6):**
  - customers: add, edit, list, search by phone digits and email, duplicate email (409), validation; another
    agency and the accountant can't see them; signed out is 401; audited;
  - travellers: ID number encrypted and bound to its row, last four only, full number shown and audited
    without the number, blank keeps it, null removes it; duplicates and bad input refused; deleting the
    customer removes the travellers;
  - at booking: a flight for a saved customer saves the passenger and updates last booked; the history filter;
    a bus booking saving a new customer, retried with the same key (one booking, one customer); another
    agency's customer refused; deleting the customer keeps the booking, unlinked;
  - CSV export: formula-safe, no ID numbers, only this agency, audited, accountant refused;
  - Operations → Customers leaves agency booking contacts out, and no YatraHyve account is created;
  - key rotation re-encrypts with the new key and opens with the previous one.

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with a generated test agency:
  - added a customer and a traveller with a passport; the number showed as `•••• 3456` and in full on *Show
    number*;
  - booked a flight: found the customer on the passengers step, filled the passenger from the saved
    traveller, held the seats; the booking links to the customer, and the customer page and the filtered
    booking list show it;
  - CSV export downloaded without ID numbers;
  - customer list and page at 375px with no sideways scroll.
  - **Fixed from the check:** the price overflowing the customer page's bookings panel; the bookings list
    filters and table cramped at 1024px with the sidebar (cards and stacked filters now up to 1280px); a note
    that pointed to an activity log agencies can't see.

**Outstanding / notes**
- **Operations screens** were not checked in a browser (no local staff account I may use, as in 4.2–5.2); the
  change there is the consumer-only filter, covered by the tests.
- **Not built:** importing customers, merging duplicates, an agency-side activity log (5.7), passport numbers
  on airline bookings (international flights, Step 6).
- **The time-of-day test failures from 5.1 and 5.2 didn't occur:** this run was at 08:31 Nepal time, outside
  00:00–05:45. Their date handling is still a separate fix.

**External dependencies:** a production `AGENCY_DATA_KEY` in the secret manager, separate from the supplier
credentials key.

**Next:** 5.4 — Agency pricing, own markup and commissions.

---

## 5.4 — Agency pricing, own markup and commissions

**Completed** (see [agency-pricing.md](agency-pricing.md))
- **The agency's own markup:** per product (flight, bus) and optionally per route, a fixed amount or a percentage
  of the agency's price, per passenger or seat. The most specific route rule wins; the result is held within the
  minimum and maximum Operations sets (per agency, a default for all, or built in). Fixed rules outside the limits
  are refused; ones left outside by a later change are flagged and held within the limits.
- **The markup is the agency's money** (the plan's decision): the wallet is debited YatraHyve's price only; the
  markup is never in YatraHyve's ledger, invoice or revenue.
- **Quoted means charged:** the markup rules travel with the priced search result and quote, so the booking
  charges what the customer was quoted. Bookings store `agency_markup_total`.
- **On the customer price everywhere the agency's customer looks:** portal search, seat maps, quotes, booking
  page and list (*Your price, commission, net, your markup, your customer pays*); the traveller's flight and bus
  e-tickets, ticket attachment and booking emails (markup folded into *Service charges*, plus a *Booked through*
  block with the agency's contact); the public manage-booking page (customer view, *Paid through {agency}*).
- **The public site refuses changes to agency bookings:** reserve, payments, payment methods, bank deposit,
  verify, cancel, cancellation quote and invoice return 403 naming the agency. The traveller's refund email is
  not sent for agency bookings.
- **Your pricing** (portal): the commission the agency earns per product and route from the live rules (rule
  names hidden), its limits, the markup editor, and a **price check** that runs a live search and explains the
  cheapest results line by line (supplier fare, YatraHyve charges by kind, your price, commission, net, your
  markup and which rule applied, customer pays).
- **Operations → Agency detail → Pricing:** the agency's commission and agency-specific rules, with *New
  commission rule* (flight or bus) published through the existing pricing approval; the agency's markup limits;
  its markups, read-only. **Operations → Pricing** has the default markup limits; the booking detail shows the
  agency price and what the customer pays.
- **Commissions** (portal): pending, paid (ticket issued), taken back (issued ticket refunded) and not earned,
  per booking and per month (when the money moved, Nepal time), from the ledger journals; summary tiles, filters
  and CSV.

**Database changes:** migration `0027_agency_pricing`.
- **New tables:** `agency_markups` (unique per agency, product and route), `agency_markup_limits` (agency null =
  default; unique per agency and product).
- **`bookings.agency_markup_total`** (default 0).

**API changes**
- **New, `/api/b2b`:** `GET /pricing`; `POST /pricing/markups`, `PATCH`/`DELETE /pricing/markups/:id`
  (`b2b.markup.manage`, audited); `POST /pricing/check` (rate-limited); `GET /commissions`,
  `/commissions/export.csv` (`b2b.report.view`, export audited).
- **New, `/api/admin/pricing`:** `GET`/`PUT /markup-limits` (audited `pricing.markup_limits.update`),
  `GET /agencies/:id/markups`; `GET /rules` accepts `agencyId`.
- **Changed:** B2B offers, quotes, seat maps and booking money add `agencyMarkup` and `customerPrice`
  (`agencyMarkupFrom` on bus trips); public booking summaries of agency bookings are the customer view with
  `bookedThrough`; Operations booking detail adds `internal.agencyMarkupTotal`.

**Tests:** 449 in 44 files (5.3 had 443). New: `agency-pricing.test.ts` (6). `b2b-bookings.test.ts` updated for the new money fields.
- **`agency-pricing.test.ts` (6):**
  - commission and limits shown to the agency; markup CRUD, validation, limits (agency, default, built in),
    duplicates, permissions, audit; Operations limits and the agency's rules;
  - flight: markup on search, quote, booking and list; the route rule beats the any-route one; another agency and
    the consumer site see none; the wallet pays only the agency price and no ledger line carries the markup;
    held within a lower maximum; the minimum applies with no rule;
  - bus: per seat on search, seat map, quote and booking;
  - customer view: manage page, e-ticket and email show the customer price and the agency; payments,
    cancellation and invoice refused for the agency booking;
  - price check explained line by line, adding up;
  - commissions: pending, paid, taken back, not earned; by month; CSV; accountant allowed, booking agent refused.

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with a generated test agency and a generated local staff user on that throwaway database only:
  - *Your pricing*: commissions, validation, adding a route markup, price check explanations;
  - the booking page with markup and customer price; the traveller's public manage page (customer view, no pay
    or cancel); *Commissions*;
  - Operations → Agency detail: setting the agency's limits, a commission rule drafted and sent for approval;
    Operations → Pricing markup limits.
  - **Fixed from the check:** missing thousands separators in the explanation notes, "per passenger" on bus
    rules, and the public tracker showing payment as pending for agency bookings.

**Outstanding / notes**
- **Built-in markup limits** (0–2,000 per flight passenger, 0–500 per bus seat) are a placeholder business
  default for Operations to confirm or override.
- **The traveller's refund email is suppressed for agency bookings;** the agency tells its customer.
- **Not built:** collecting the markup through YatraHyve (a payable to the agency), per-booking markup,
  sub-agent commission sharing (5.6), commission on the dashboard (5.7).

**External dependencies:** none.

**Next:** 5.5 — Wallet, credit and statements in the portal.


## 5.5 — Wallet, credit and statements in the portal

**Completed** (see [agency-wallet.md](agency-wallet.md))
- **Wallet page** (Business portal): available to spend, balance, credit limit, credit in use (with the share of
  the limit); active alerts; top-ups and repayments with status, references, slip and the journal each was
  credited as; statement for any period up to 366 days with CSV and **PDF**; alert settings.
- **Top-up by bank deposit with the slip:** the agency sees YatraHyve's bank details (the B2B bank-transfer
  instructions), sends the reference and date with a PDF/JPEG/PNG slip (stored privately under the agency's
  `slips/`), and can add or replace the slip while Finance hasn't decided. Operations → Top-ups links the slip
  (audited) and flags deposits sent without one.
- **Top-up online (eSewa, Khalti):** on the gateways Finance has switched on for B2B. The top-up starts UNPAID;
  the shared gateway callback recognises `TU…` references, verifies the payment **server to server**, credits
  the wallet in the same transaction (Dr gateway clearing, Cr wallet, idempotent by top-up) and returns the agency
  to its Wallet page with the result. The agency can re-check a payment; reconciliation re-checks unpaid ones
  after 2 minutes and fails them after a day. Gateway settlement import matches top-ups (shown as *agency
  top-up*).
- **Repaying credit:** the same two ways with purpose REPAYMENT; shown and journalled as a credit repayment.
- **Invoices page:** YatraHyve's invoices and credit notes for the agency's bookings, filtered by type,
  reference and date, each as PDF. Only the agency's own (checked through the booking).
- **Low-balance and credit alerts:** the agency sets *available below NPR x* (default off) and *credit in use
  reaches x%* (default 80%). Each emails WALLET_ALERT once per crossing and re-arms when the wallet recovers;
  checked with every wallet journal, credit-limit change and settings change.
- **Overview:** the wallet panel shows credit in use and alerts, and links to Wallet.
- **Operations → Top-ups:** tabs for online unpaid and failed; rows show online payments, repayments and the slip.

**Database changes:** migration `0028_wallet_portal`.
- **`topup_requests`:** `purpose`, `gateway`, `merchant_reference` (unique), `gateway_reference`,
  `verified_amount`, `verified_at`, `verification_attempts`, slip fields; statuses add UNPAID and FAILED; check
  that method GATEWAY ⇔ gateway and merchant reference set.
- **New table `agency_wallet_alerts`.**
- **`gateway_settlement_lines.topup_id`.**

**API changes**
- **New, `/api/b2b`:** `GET /wallet` (now `AgencyWalletView`), `GET /wallet/statement?format=csv|pdf` (export
  audited), `POST /wallet/topups` (adds `purpose`), `POST /wallet/topups/online` (rate-limited),
  `POST /wallet/topups/:id/verify`, `POST`/`GET /wallet/topups/:id/slip`, `POST /wallet/topups/:id/cancel`,
  `PUT /wallet/alerts`, `GET /invoices`, `GET /invoices/:id/pdf`. The wallet routes moved from
  `agencies.routes.ts` to the new `agency-wallet.routes.ts`.
- **New, `/api/admin/finance`:** `GET /topups/:id/slip` (audited `finance.topup.slip.view`).
- **Changed:** `GET /api/payments/callback/:gateway/:mref` completes top-ups; the dev gateway's checkout and
  POST find top-ups; `TopupView` adds `purpose`, `gateway`, `gatewayReference`, `slip`; settlement lines add
  kind `TOPUP`. New notification event `WALLET_ALERT`.

**Tests:** 455 in 45 files (5.4 had 449). New: `agency-wallet.test.ts` (6).
- **`agency-wallet.test.ts` (6):** wallet view and permissions; deposit with slip, Finance viewing the slip and
  approving, repayment; online top-up (pending, credited, repeated callback credits once, failed, closed after a
  day, settlement matched as a top-up, ledger check clean); statement JSON, CSV and PDF; invoices scoped to the
  agency; alerts (defaults, crossing, one email per crossing, re-arming, settings).

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build; `npm test` 455/455.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with a generated test agency user on that database only: Wallet page; an online top-up through
  the development gateway, credited, with the return banner; a bank deposit with a slip; the slip and statement
  PDF/CSV downloads; saving a low-balance alert and seeing it on Wallet and Overview; Invoices; phone width
  (375 px, no sideways scroll).
  - **Fixed from the check:** the dev gateway's checkout page had `form-action 'self'`, which blocked its
    redirect back to the Business portal (also affected 5.2 agency gateway payments); the Overview showed the
    *number* of waiting top-ups as an NPR amount; "Money out" showed −0; radio choices had no accessible name.

**Outstanding / notes**
- **eSewa and Khalti must be switched on for B2B** by Finance (Operations → Payment methods → agencies) before
  agencies can top up online; Fonepay and connectIPS aren't offered for top-ups.
- **The amount credited is the amount the gateway reports as paid**, not the amount the agency typed.
- **The default 80% credit alert** is a placeholder for the business to confirm.
- Repayment wasn't exercised in the browser (the test agency had no credit in use); it is covered by the
  integration test. Operations → Top-ups was checked by typecheck and the API test, not in the browser.
- **Not built:** connectIPS or card top-ups, automatic bank-statement matching, SMS alerts, sub-agent wallets (5.6).

**External dependencies:** live eSewa and Khalti merchant credentials (already needed since 1.7) to take real
online top-ups.

**Next:** 5.6 — Sub-agents.

## 5.6 — Sub-agents

**Completed** (see [sub-agents.md](sub-agents.md))
- **Creating sub-agents:** an approved agency's admin creates a sub-agent in the Business portal (**Sub-agents
  → New sub-agent**) with its first user, whose temporary password is shown once. Sub-agents start APPROVED
  (the parent vouches), with `registered_via` PARENT. Operations can also create one under a parent.
- **Hierarchy depth** is `AGENCY_HIERARCHY_MAX_DEPTH` (default 1, 0 switches sub-agents off, at most 3),
  checked on every creation.
- **Permissions within what the parent allows:** the parent ticks what the sub-agent may do; its users get their
  role's permissions limited to that, along the whole chain, worked out on each request. A parent can't allow
  what it doesn't have. If any ancestor isn't APPROVED, the sub-agent's users are refused.
- **Users:** the parent adds users (Agency Admin, Booking Agent, Accountant; temporary password shown once)
  and disables or re-enables them.
- **Wallet allocation by ledger transfer:** *Give funds* and *Take back* post a balanced `WALLET_TRANSFER`
  journal between the two wallet accounts (idempotent per request; capped at what the parent can spend, or at
  what the sub-agent holds). Both statements show it; the sub-agent is notified.
- **Credit within the parent's own:** the parent sets the sub-agent's limit up to its own. Credit a sub-agent
  uses counts against the parent's limit: one calculation (`wallet-position.ts`) gives *available* for booking
  debits, wallet payments, alerts, the portal and Operations, and locks the whole chain's wallets top level first.
  The parent's Wallet page says how much its sub-agents are using.
- **Commission sharing:** the parent sets a share (0–100 %). When a sub-agent's ticket is issued, the share of
  its commission moves from its wallet to the parent's (`COMMISSION_SHARE`, same transaction as
  `BOOKING_TICKETED`), and comes back with the commission reversal on refund (`COMMISSION_SHARE_REVERSED`).
- **Booking history and performance:** the Sub-agents page lists each sub-agent with its balance and this
  month's bookings, ticketed, sales, its commission and the parent's share; the detail page adds six months,
  its bookings (read-only), a CSV statement, settings, users, details and history.
- **Suspension:** the parent suspends and reactivates its sub-agents (users signed out); a suspension by
  YatraHyve can only be lifted by Operations.
- **Operations oversight:** the agency page shows a sub-agent's parent, level, share and allowed permissions, or
  an agency's sub-agents with balance, limit, credit in use and share; Agencies has a *Sub-agents* source filter.

**Database changes:** migration `0029_sub_agents`.
- **New table `sub_agent_settings`:** allowed permissions, commission share (check 0–100), who changed them.
- **`credit_limits.set_by_agency_user`:** limits a parent sets for its sub-agents.
- **`agencies`:** check that an agency isn't its own parent.
- New journal kinds `WALLET_TRANSFER`, `COMMISSION_SHARE`, `COMMISSION_SHARE_REVERSED` (shared types).

**API changes**
- **New, `/api/b2b`:** `GET`/`POST /subagents`, `GET /subagents/:id`, `PUT /subagents/:id/settings`,
  `POST /subagents/:id/status`, `POST /subagents/:id/users`, `POST /subagents/:id/users/:userId/enable|disable`,
  `POST /subagents/:id/transfers` (optional `Idempotency-Key`), `PUT /subagents/:id/credit-limit`,
  `GET /subagents/:id/statement` (CSV), `GET /subagents/:id/bookings`. All changes audited `b2b.subagent.*`.
- **Changed:** `GET /api/admin/agencies/:id` adds `hierarchy`; the list's `via` filter accepts PARENT;
  `WalletSummary` adds `subAgentCredit` and `parentAgencyId`, and `available` follows the credit tree; agency
  sign-in and every request apply the parent's ceiling.
- **New env:** `AGENCY_HIERARCHY_MAX_DEPTH`.

**Tests:** 464 in 46 files (5.5 had 455). New: `sub-agents.test.ts` (9).
- **`sub-agents.test.ts` (9):** the credit tree (pure cases); creation, roles, duplicate users and depth; the
  permission ceiling; transfers both ways with idempotency and limits, ledger check clean; credit within the
  parent's limit counting against it; the share at ticketing (once) and its reversal on refund; the parent's
  list and detail figures; suspension by the parent, by Operations, and of the parent (sub-agent refused with
  the parent named); Operations' hierarchy view.

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build; `npm test` 464/464.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with a generated test agency user on that database only: creating a sub-agent (validation, the
  one-time password), giving and taking back funds (both balances), a credit limit above the parent's refused
  and one within it accepted, saving permissions and the share, adding a user and disabling another, suspending
  and reactivating, phone width (375 px, no sideways scroll).
  - **Fixed from the check:** the detail page's confirmation appeared at the top, out of sight of the forms
    further down; the page now scrolls to it.

**Outstanding / notes**
- **Sub-agents are approved at creation** on the parent's word, with no document review; Operations can
  suspend them like any agency. The business should confirm this.
- **The share is taken at ticketing at the rate in force then**; changing it affects later tickets only. Only
  the direct parent takes a share.
- **No emails on creation or suspension:** the parent passes on the temporary password; users change it with
  *Forgot password*.
- **Pricing isn't inherited** from the parent: sub-agents get the generic B2B rules, their own agency rules and
  their own markup.
- **The 5.4 commission report doesn't show shares**; they are on both statements and the Sub-agents page.
- The Wallet hint about sub-agents' credit and the share on a real ticket weren't exercised in the browser (the
  test sub-agent never used credit or ticketed); both are covered by the integration test. Operations' agency
  page was checked by typecheck and the API test, not in the browser.
- **Not built:** parent-wide pricing rules, sub-agent reports (5.7), deeper or flexible hierarchies (Step 7).

**External dependencies:** none.

**Next:** 5.7 — Dashboard, reports, staff and acceptance.

## 5.7 — Dashboard, reports, staff and acceptance

**Completed** (see [agency-reports.md](agency-reports.md))
- **B2B dashboard** (the portal's home page), for a period chosen by preset or dates (this month by default):
  - bookings today, this month and in the period, with the change on the period before;
  - pending, ticketed, needing attention, cancelled and lapsed bookings, linking to the filtered list;
  - sales, commission, the agency's own markup, average booking, and refund status;
  - sales analytics: a chart by day, week or month with the figures in a table, and the split by product;
  - the wallet (available, balance, credit, outstanding) and its latest transactions;
  - CSV export.
  - A Booking Agent sees counts without money, and the wallet needs `b2b.wallet.view`.
- **Reports** by product, route, staff member and sub-agent (with the agency's share of each sub-agent's
  commission), with totals and CSV.
  - Built on the same per-booking facts as Operations' reports (3.2), so the figures agree.
  - Agencies never see YatraHyve's costs or margin.
- **Agency staff management** (`b2b.users.manage`, **Staff** page):
  - add a staff member with a role and a temporary password shown once;
  - change roles (pick, then save; applies on the next request);
  - disable (signs out) and re-enable;
  - issue a new temporary password.
  - Nobody changes their own access, and the agency keeps an active Agency Admin.
  - Sub-agents manage their own staff when their parent allows it (allowed by default).
- **Isolation tests:** no agency, staff member or sub-agent sees bookings, figures, wallet, invoices, staff or
  sub-agents outside its scope; each role reaches only what it allows.
- **Step 5 acceptance test**, end to end over HTTP, on the Buddha Air stub and the mock bus operator. In order:
  1. registration, documents and approval;
  2. staff;
  3. a bank top-up with its slip, and credit through maker-checker;
  4. a flight for a saved customer at the agency's own markup, paid from the wallet, with e-ticket, invoice
     and commission;
  5. a bus seat;
  6. cancellation, refund to the wallet and the commission taken back;
  7. a sub-agent that is funded, books, and shares its commission;
  8. the dashboard, reports and statement, a clean ledger check and the audit trail.
- **Portal mobile and accessibility pass** (see Checks).

**Database changes:** none.

**API changes**
- **New, `/api/b2b`:**
  - `GET /dashboard?from&to[&format=csv]`;
  - `GET /reports?by=product|route|staff|subagent&from&to[&format=csv]` (exports audited `b2b.report.export`);
  - `GET`/`POST /staff`, `PUT /staff/:userId/role`, `POST /staff/:userId/enable|disable`,
    `POST /staff/:userId/reset-password` (audited `b2b.staff.*`).
- **Changed:**
  - `SalesFact` adds `agencyUserId` and `agencyMarkup`;
  - `facts()` takes an agency filter and is exported;
  - `b2b.users.manage` can be allowed to sub-agents, and is by default for new ones;
  - changing a role clears the permission cache.

**Tests:** 484 in 48 files (5.6 had 464). New: `agency-reports.test.ts` (12), `b2b-acceptance.test.ts` (8).
- **`agency-reports.test.ts` (12):** dashboard figures, stages, refunds, wallet and recent transactions; date
  filters, comparison, limits and CSV; a booking agent without money; reports by product, route, staff and
  sub-agent agreeing with the dashboard, with CSV; staff (add, duplicate and invalid roles, role change in the
  same session, disable signs out, new password, last admin, own access, another agency's user); a sub-agent's
  own staff and the parent taking that away; isolation between agencies, sub-agent and parent, and roles.
- **`b2b-acceptance.test.ts` (8):** the Step 5 acceptance scenario above.
- **`sub-agents.test.ts`:** a sub-agent admin now has `b2b.users.manage` by default.

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build; `npm test` 484/484.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with generated test agency users on that database only, and bookings made through the local API
  on the stub airline and mock bus operator:
  - the dashboard (figures, stages, chart, products, wallet and transactions);
  - Reports by staff member and sub-agent;
  - Staff: validation, adding, changing a role, a new password, disabling;
  - phone width (375 px, no sideways scroll) for the dashboard, Reports and Staff;
  - a scripted check of 13 portal pages for unlabelled controls, nameless buttons and links, images without
    text, heading order and duplicate ids (none found).
  - **Fixed from the check:**
    - the chart's axis amounts were clipped (now "20k", with exact amounts in the tooltip and table);
    - the role menu changed the role on every selection, which a keyboard user moving through the list would
      trigger repeatedly; it now needs *Save role*;
    - staff rows laid out inconsistently.

**Outstanding / notes**
- **Staff get temporary passwords by hand**, as sub-agents do. There is no invitation email with a
  set-your-password link.
- **Last-admin guard:** with today's roles only an Agency Admin can manage staff and nobody can change their own
  access, so an agency can't lose its last admin through the portal. The guard is there for roles added later.
- **"Sales" is YatraHyve's selling price** to the agency. The agency's markup, collected from its own customer,
  is shown separately.
- Not checked in the browser: a booking agent's money-free dashboard, and keyboard-only operation of the period
  picker and chart. The first is covered by the integration test; the chart's figures are in a table.
- **Not built:** saved or scheduled reports, an agency-side activity log, invitation emails.

**External dependencies:** none.

**Step 5 complete.** Against the plan:
- registration and verification (5.1);
- B2B booking for flights and buses (5.2);
- agency customers (5.3);
- the agency's pricing, markup and commissions (5.4);
- wallet, credit, invoices and statements (5.5);
- sub-agents (5.6);
- the dashboard, reports and staff, with the acceptance test (5.7).

Hotels, eSIM and international flights in the portal wait for Step 6.

**Next:** Step 6 — Additional travel products (plan above), starting with 6.1.

## 6.1 — Product foundations

**Completed** (see [products-and-fx.md](products-and-fx.md))
- **New product types** HOTEL, TOUR, INSURANCE and RENTAL, with labels, document names and status machines:
  - tours hold places like bus seats;
  - hotels, rentals and insurance are booked after payment, with no hold.
  - Issuing, reconciling, cancelling and e-ticket documents now dispatch on the product explicitly; a product
    without its handler gets `CAPABILITY_NOT_SUPPORTED` instead of the flight path.
- **Offerings and product switches.**
  - Eight offerings (domestic and international flights, buses, eSIM, hotels, tours, insurance, rentals), each
    available only when built, switched on for the channel and with a supplier open.
  - Operations → **Products**: a switch per offering for the consumer site and the Business portal, a reason
    required to switch off, audited.
  - Flight and bus search, quote and booking on both channels answer 503 `PRODUCT_UNAVAILABLE` when off.
  - The consumer site (via `/api/meta` and `GET /api/products`) hides switched-off buses; the portal's Book page
    marks offerings *Soon* or *Unavailable*. The old fixed B2B product list is replaced by the shared one.
- **Exchange rates.**
  - Operations → **Exchange rates**: 12 currencies, rate with a buffer and a validity, a live preview and
    history.
  - Setting a rate goes through maker-checker (`finance.fx.set`); a change over 5% needs a note; history is
    append-only.
  - An expired rate stops quoting in that currency (503 `FX_RATE_UNAVAILABLE`).
  - Quotes and bookings keep the supplier currency, amount, applied rate and rate id.
- **Suppliers paid in foreign currency.**
  - Settlement currency on the supplier's terms, changeable only while nothing is owed.
  - The payable line records the foreign amount; Payables show what is owed in that currency and the booked
    rate.
  - A payment needs both amounts; the difference from the booked rate posts to the new `FX_GAIN_LOSS` account,
    under a row lock. The payment form estimates it.
- **Travel documents:** passport type, number (encrypted, last four shown), country and expiry on passengers;
  key rotation at boot; a validity rule (six months after the trip by default).
- **Voucher PDF** for products without an e-ticket, with the test-supplier banner and watermark.
- `personalDataBox` moved to `core/personal-data.ts`, shared by agency customers and passengers.

**Database changes** (migration `0030_products_fx`)
- New `exchange_rates` (append-only trigger) and `product_switches`.
- `bookings`: `supplier_currency`, `supplier_amount`, `fx_rate`, `fx_rate_id` (all or none); the product type
  check accepts the new types.
- `price_quotes`: the same FX columns.
- `booking_passengers`: `document_type`, `document_number_encrypted`, `document_number_last4`,
  `document_country`, `document_expiry`.
- `ledger_entries`: `foreign_currency`, `foreign_amount` (both or neither).
- `supplier_profiles.settlement_currency` (default `NPR`).

**API changes**
- **New:**
  - `GET /api/products`;
  - `GET /api/admin/products`, `PUT /api/admin/products/:code` (audited `product.switch`);
  - `GET /api/admin/exchange-rates`, `GET /api/admin/exchange-rates/:currency`,
    `POST /api/admin/exchange-rates` (202 pending approval; audited `finance.fx.request`).
- **Changed:**
  - `/api/meta` adds `products`; `GET /api/b2b/catalog` returns the shared offerings with reason codes;
  - flight and bus search and booking routes (consumer and B2B) can answer 503 `PRODUCT_UNAVAILABLE`;
  - supplier payables add `currency` and `foreign`; supplier payments accept `foreignAmount`;
  - settlement terms add `currency`;
  - booking passengers add `document`.
- **Permissions:** `finance.fx.manage` (Finance Manager, sensitive) with the approval action `finance.fx.set`;
  `product.manage` (Operations Manager).

**Tests:** 505 in 50 files (5.7 had 484). New: `products-fx.test.ts` (17), `test/unit/products.test.ts` (4).
- **`products-fx.test.ts` (17):** lifecycles of the new types, which the database accepts and which never take
  the flight path; rates (a second person, conversion with the buffer and the snapshot, the big-change note,
  bad input and permissions, history and stale rates); the settlement currency and its guard; the payable in
  foreign currency, payments with the exchange difference, part payments and deposits; offerings with reasons,
  per-channel switches enforced by the API, unknown offerings; passport numbers encrypted, bound to the
  passenger, masked and re-sealed on key rotation; the voucher with its test marking; the shared buffer rule.
- **Unit (4):** passport validity and number normalisation, a lifecycle for every product type, conversion to
  the paisa.
- **Updated:** the B2B catalog (8 offerings), the unknown product type, route coverage (product switch audited
  in the service), supplier terms (currency).

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build; `npm test` 505/505.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with generated test staff on that database only:
  - Products: buses switched off with a reason, then `/api/meta` showing `SWITCHED_OFF` and bus search 503;
  - Exchange rates: a USD rate, an expired EUR rate, a EUR change sent for approval with the note rule and the
    preview;
  - Payables with a supplier owed USD 100, the drawer and the payment form's FX estimate.
  - **Fixed from the check:** the Products and Exchange rates tables overflowed at 800 px (the last-change
    column moved into the drawer; only currencies with a rate or pending change are listed, with the expiry in
    the status).

**Outstanding / notes**
- **Nothing is priced in a foreign currency yet.** The conversion and foreign payables are exercised in tests
  with the stub airline given foreign columns; eSIM (6.2) is the first real use.
- Each new offering adds its own supplier lookup as its milestone lands; until then it shows *Soon*.
- Passport fields exist but no flow collects them yet (international flights, 6.3). Vouchers are not used by a
  product yet.
- The dev database gets migration 0030 on the next API start.
- Rates are entered by hand; no bank or Nepal Rastra Bank feed.
- Not checked in the browser: the portal's Book tabs, the supplier settlement currency select, and the consumer
  site hiding the bus tab (covered by tests and the `/api/meta` check).

**External dependencies:** none.

**Next:** 6.2 — Travel eSIM (Airalo).

## 6.2 — Travel eSIM (Airalo)

**Completed** (see [esim.md](esim.md))
- **eSIM supplier contract** `IEsimSupplier`, shaped after Airalo's partner API v2: catalogue, order, order lookup
  by our reference, data usage.
  - **Test supplier** `mock-esim` (26 plans, QR codes that can't be installed, everything marked as a test;
    production refuses it). This is what bookings use today.
  - **Airalo adapter** written from the public docs (token cache, paging, exact lookup match, error mapping,
    timeouts and throttling treated as pending, secrets masked in the call log). **Off** until checked in
    Airalo's sandbox (checklist in esim.md).
- **Catalogue:** synced into `esim_packages` every 24 h, at boot for an empty supplier, and on demand; packages
  no longer listed go inactive; an empty sync changes nothing. Operations can hide a package with a reason.
- **Pricing:** dollar price × Finance's exchange rate (with buffer), then the `ESIM` pricing rules; agency
  commission and agency markup per destination (limit NPR 0–1,000). No rate → not on sale.
- **Consumer site:** eSIM tab on the home page, `/esim` (destination search, sort and coverage filters, plan
  cards), checkout (1–5 eSIMs, coupons), booking page with a QR code per eSIM, SM-DP+ address, activation
  code, ICCID, steps and the PDF. My bookings lists eSIMs.
- **Business portal:** Book → Travel eSIM (destination, plan, customer, review, wallet payment), booking detail
  with the QR codes, Pricing → eSIM markup per destination.
- **Delivery job** `esim.deliver`: looks the order up before ordering (reference per attempt), retries
  retryable failures, marks **TICKETING_FAILED** on a permanent refusal or when attempts run out. Operations can
  retry (lookup first). The hourly `esim.refund-undelivered` schedule does a last lookup and then requests the
  refund after 24 h. No cancellation after delivery.
- **Activation codes** encrypted at rest; only the customer and the booking agency see them. Operations sees
  ICCIDs and can check data usage.
- **Notifications:** `ESIM_DELIVERED` (email with the eSIM PDF) and `ESIM_DELIVERY_DELAYED`.
- **Operations → Travel eSIM:** Orders (by delivery state), Packages (search, hide/show, cost and consumer
  price), Catalogue sync (history, Sync now). The booking page has an eSIM panel.

**Database changes** (migration `0031_esim`)
- New `esim_packages` (unique supplier + package id; kind and price checks; hidden-by staff),
  `esim_sync_runs`, `booking_esims` (package snapshot, quantity 1–5, delivery state and attempts) and
  `booking_esim_sims` (ICCID unique, encrypted activation details, position per booking).

**API changes**
- **New (consumer):** `GET /api/esim/destinations`, `GET /api/esim/packages`, `GET /api/esim/packages/:id`,
  `POST /api/esim/bookings` (idempotent).
- **New (portal):** `GET /api/b2b/esim/destinations`, `/esim/packages`, `/esim/packages/:id`,
  `POST /api/b2b/esim/quote`, `POST /api/b2b/esim/bookings`.
- **New (Operations, under `/api/admin`):** `GET /esim/packages`, `PUT /esim/packages/:id/visibility` (audited
  `esim.package.hide` / `.show`), `GET /esim/sync-runs`, `POST /esim/sync` (audited `esim.sync`),
  `GET /esim/orders`, `GET /bookings/:ref/esim/usage/:iccid`.
- **Changed:** booking views add `esim`; the e-ticket endpoint returns the eSIM PDF for eSIM bookings; coupon
  check accepts `esim`; agency markup accepts `ESIM` (destination only); the `ESIM` offering is built.
- **Config:** `ESIM_MOCK_ENABLED`, `ESIM_PAYMENT_MINUTES`, `ESIM_DELIVERY_ATTEMPTS`, `ESIM_AUTO_REFUND_HOURS`,
  `ESIM_SYNC_INTERVAL_HOURS`, `AIRALO_*`.

**Tests:** 520 in 52 files (6.1 had 505). New: `esim.test.ts` (10), `test/unit/airalo-mapper.test.ts` (5).
- **`esim.test.ts` (10):** catalogue and search; hide/show and sync rules; book, pay, deliver, email with PDF,
  Operations can't see activation codes, usage, no cancel after delivery; cancel before payment; busy supplier →
  failed → Operations retry with a new reference; permanent refusal, automatic refund, late delivery found by
  lookup; coupon and product switch; portal wallet booking with the dollar ledger entry; the Airalo adapter
  against a stubbed API (token once, paging, exact lookup, masking, timeout and throttling).
- **Unit `airalo-mapper.test.ts` (5).**
- **Updated:** route coverage, offerings (eSIM built), B2B catalogue, agency pricing limits; the circuit-breaker
  test finds Buddha Air by code now that more than one supplier is listed.

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build; `npm test` 520/520.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with generated test staff and a test agency on that database only:
  - consumer: eSIM tab, Thailand plans with the test note, checkout of 2 eSIMs, dev test payment, booking page
    with two QR codes, codes, ICCIDs and the PDF button;
  - portal: Book → Travel eSIM end to end with a wallet payment, booking detail with the QR code;
  - Operations: Travel eSIM orders and packages, booking page with ICCIDs and the usage check, no activation
    codes.
  - **Fixed from the check:** flight wording on eSIM bookings (status "Awaiting payment" before payment,
    "the eSIM is sent" payment notes, "The price is held", the portal commission note, the Operations booking
    header, delivery card and supplier transaction label; the empty passengers table is hidden).

**Also fixed:** report periods (statements, audit log, SLA, reconciliation, invoices) defaulted to the **UTC**
date read as Nepal midnight, so between 00:00 and 05:45 Nepal time the default range left out everything since
midnight. `period()` now takes today's date in Nepal time. Found because the suite was run at 01:35 Nepal time.

**Outstanding / notes**
- **Airalo is not live.** Nothing has been sent to Airalo; the sandbox checklist (docs/esim.md) must be run
  first, including whether orders accept JSON or need a form body.
- Not used yet: Airalo webhooks and asynchronous orders, top-ups.
- The Operations price breakdown still says "2 × adult" for eSIM quantity (shared quote lines).
- New dependency `qrcode` (QR images in the API and PDF); `npm audit` reports 4 moderate findings not yet
  reviewed.
- The dev database gets migration 0031 on the next API start (already applied this session).
- No consumer demo-mode eSIM data.

**External dependencies:** Airalo partner sandbox credentials (not yet provided).

**Next:** 6.3 — International flights.

## 6.3 — International flights

**Completed** (see [international-flights.md](international-flights.md))
- **Offer-and-order contract** `IIntlFlightSupplier` for a GDS or aggregator (NDC style): airports, offer search
  (one-way, return, connections), price check, order with passports (hold or instant), ticketing, order lookup by
  id and by our reference, hold release, cancellation quote then confirm (void or refund under the fare rules).
  New `IntlFlightRegistry`, wired through `SupplierManager` (definitions with `contract: 'intl-flight'`).
- **Test supplier** `mock-intl-air`: 27 real airports, four made-up carriers, deterministic schedules, direct and
  one-stop itineraries, Saver/Flex brands, child fares, 2 h holds, 24 h void window, fault injection for tests.
  Never in production. **No live adapter**: it waits for a provider (checklist in the doc).
- **Booking flow:** search refuses Nepal-to-Nepal routes (domestic airlines keep those); offers stored with the
  pricing rules and exchange-rate snapshot; price check reprices at that rate; booking validates names, ages
  (no infants), passports (valid 6 months after the trip, `INTL_PASSPORT_VALIDITY_MONTHS`) and duplicates with
  field-level issues; reserve = price check + held order, hold ≤ `INTL_FLIGHT_PAYMENT_MINUTES`; fare change →
  `FARE_CHANGED` at the new price; an unanswered order is found by our reference. Payment → ticketing; unclear
  answers go to reconciliation (order lookup); refusals → `TICKETING_FAILED`.
- **Cancellation:** unpaid → cancelled and hold released; ticketed → supplier quote, void (all back but our
  service fee) or refund under the fare rules (airline charge at the booking's rate), tickets VOID/REFUNDED,
  refund queued, ledger synced; otherwise a request for Operations.
- **Pricing:** `priceAirFares` (shared `pricePaxGroups` with domestic flights): commission on the base fare only,
  taxes as given, no VAT on top; agency markup per route.
- **E-ticket:** international itinerary receipt PDF (local times, connections, masked passports, ticket numbers,
  baggage, rules); test banner and watermark. No GST invoice for international suppliers.
- **Consumer site:** "International" tab on the home page (domestic tab renamed "Flights in Nepal" while it
  shows), `/international` (sort, direct-only and refundable filters, flight details, baggage and rules),
  `/international/checkout` (price check, travellers with passports, server field errors, promo code), booking
  page itinerary with masked passports and the void deadline. My bookings and support show the whole route.
- **Business portal:** Book → International flights (search, offers with commission, travellers with passports,
  review, wallet payment); booking detail with the itinerary and masked passports.
- **Operations:** "International flight" panel on the booking page; passports by last four characters.
- **Lists and reports** now label a connecting trip by its first origin and last destination (bookings list and
  departure ordering, B2B bookings, agency commissions, reports, customers' favourite route, supplier routes,
  support tickets). The customers query also stopped double-counting bookings with several outbound flights.
- **Masking:** supplier logs mask `dateOfBirth`, document numbers and whole passport objects.

**Database changes** (migration `0032_intl_flights`)
- `booking_segments`: `arrival_date`, `slice_index`, `segment_index`.
- New `booking_flight_orders` (one per booking): supplier, offer and order ids, validating carrier, fare brand,
  cabin, slices/baggage/conditions, supplier currency and total, test flag, payment deadline, ticketed at, void
  until, cancellation reference, supplier refund; unique (supplier, order id).

**API changes**
- **New (consumer):** `GET /api/intl-flights/places`, `POST /api/intl-flights/search`,
  `POST /api/intl-flights/offers/:id/price`, `POST /api/intl-flights/bookings` (idempotent; audited
  `intl-flight.booking.create`).
- **New (portal):** the same four under `/api/b2b/intl-flights/…` (booking audited `b2b.booking.create`).
- **Changed:** booking views add `intlFlight` (and passenger `document`); `reserve`, `cancel`, the cancellation
  quote, ticketing, reconciliation and `eticket.pdf` dispatch international bookings; the coupon check accepts
  `intl: { offerId }`; the invoice endpoint refuses international suppliers; the domestic booking flow refuses
  international offers; `FLIGHT_INTERNATIONAL` is built.
- **Config:** `INTL_FLIGHTS_MOCK_ENABLED`, `INTL_FLIGHT_PAYMENT_MINUTES`, `INTL_PASSPORT_VALIDITY_MONTHS`.

**Tests:** 545 in 54 files (6.2 had 520). New: `intl-flights.test.ts` (15), `test/unit/intl-flights.test.ts` (10).
- **Integration (15):** airports and one-way search at Finance's rate; connections, return with a child, domestic
  and bad searches refused, supplier outage; price check unchanged / increased / sold out; passport, age, name
  and duplicate-passport validation; connecting family trip held, paid, ticketed, e-ticket PDF and email, no
  invoice; fare change then accepted; sold out at booking and order timeout found by reference; ticketing
  timeout resolved by reconciliation and refusal → failed; unpaid cancel releases the hold; void keeps only the
  service fee; Saver and Flex refunds after the void window; coupon; portal wallet booking with the list's route
  label; passports masked in the supplier log; product switch.
- **Unit (10):** `priceAirFares`, the test network, passport masking, the outbound route label.
- **Updated:** built offerings; the B2B catalogue test (international flights are now sold).

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build; `npm test` 545/545.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with a test exchange rate and generated test staff and agency on that database only:
  - consumer: International tab, KTM ⇄ LHR return for two adults and a child, checkout with passports (a
    passport valid less than six months after the trip refused on the field), hold with PNR, test payment, 3
    tickets, PDF, void quote and cancellation with the refund tracker;
  - portal: KTM → SIN booking for a customer, wallet payment, ticket and e-ticket link, list label;
  - Operations: bookings list "KTM ⇄ LHR", booking page with the international panel.
  - **Fixed from the check:** page titles (results, checkout, booking page); server field errors now focus the
    field; "Seats held" for several travellers; "Taxes and airport charges" instead of "Passenger service
    charge" on international fares; ticket numbers shown once per traveller (one number covers every flight) and
    "3 e-tickets" instead of one per flight, also in the portal and Operations; Operations' ticket card shows the
    tickets' own status (VOID, REFUNDED) instead of "None" after a cancellation.

**Outstanding / notes**
- **No live supplier.** The adapter waits for a GDS/aggregator contract; see the checklist.
- **Pricing rules:** FLIGHT rules without a supplier code apply to international bookings too; scope them.
- Not supported yet: infants, ancillaries (seats, bags), changes after ticketing, multi-city, schedule-change
  notices, mixed-carrier returns.
- Holds are released when a customer cancels; when our own (shorter) hold expires the supplier's hold just lapses.
- The dev database gets migration 0032 on the next API start (applied this session).
- No consumer demo-mode data for international flights.

**External dependencies:** a GDS or aggregator account (sandbox and production) and its billing arrangement.

**Next:** 6.4 — Hotels.

## 6.4 — Hotels

**Completed** (see [hotels.md](hotels.md))
- **Hotel contract** `IHotelSupplier` for a bedbank or channel manager: destinations, search by destination,
  dates, rooms and guests (children's ages), hotel content (description, amenities, photos, house rules), room
  rates with board and cancellation charges, rate check, booking, lookup by id and by our reference,
  cancellation quote then cancel. New `HotelRegistry`, wired through `SupplierManager` (`of('HOTEL')`).
- **Test supplier** `mock-hotels`: 9 cities (Kathmandu, Pokhara, Chitwan, New Delhi, Dubai, Bangkok, Singapore,
  Kuala Lumpur, London), made-up hotels in USD, Standard/Deluxe/Family rooms by occupancy, boards by stars,
  flexible (free until 3 days before) and non-refundable rates, Dubai city tax paid at the hotel, generated SVG
  photos, fault injection. Never in production. **No live adapter**: checklist in the doc.
- **Booking flow (confirm on payment):** rates stored with the pricing rules and exchange-rate snapshot; rate
  check before booking (a higher price updates the stored rate); booking validates one lead guest per room and
  duplicates; it starts "Awaiting payment" with a `HOTEL_PAYMENT_MINUTES` window and expires after it. Payment →
  booked with the supplier: confirmed (supplier booking id and hotel confirmation number), unclear answers found
  by our reference or left to reconciliation, refusals → `TICKETING_FAILED`. A price change at booking returns
  `FARE_CHANGED` at the new price.
- **Cancellation:** unpaid → cancelled; confirmed → the supplier's quote, free before the deadline, the
  supplier's charge after it (converted at the booking's rate), our service fee kept; refund queued, ledger
  synced. A refusal leaves the booking confirmed.
- **Pricing:** per room (rules apply per room); agency markup per room by destination (default limit NPR
  0–3,000); coupons for hotels.
- **Voucher:** hotel voucher PDF on the shared voucher layout; **HOTEL_CONFIRMED** email with the voucher
  attached (SMS template off).
- **Consumer site:** "Hotels" tab on the home page; `/hotels` results with filters and sorting;
  `/hotels/:hotelId` with photos, amenities, rooms and every rate's terms; `/hotels/checkout`; booking page stay
  panel, payment, confirmation with the hotel's number and voucher, cancellation quote with "Hotel charge"; My
  bookings show the hotel and dates; the fare table is per room.
- **Business portal:** Book → Hotels (search, hotels with commission, rooms, lead guests and customer, review,
  wallet payment); booking detail with the stay and voucher; hotel markups by destination on Pricing.
- **Operations:** "Hotel" panel on the booking page; bookings list, dashboard and cancellation queue show
  "Hotel, City" with the check-in date; markup limits for hotels.
- **Lists and reports:** B2B bookings, agency commissions and support tickets label a stay "Hotel, City" with
  the check-in as the travel date.
- **Masking:** supplier logs mask lead guest names, contact details and special requests.

**Database changes** (migration `0033_hotels`)
- New `hotel_offers` (one row per searched rate: supplier, hotel, rate key, room, board, refundable,
  cancellation charges, totals and currency, pricing and exchange-rate snapshot, query, expiry).
- New `booking_hotels` (one per booking): hotel snapshot, stay, rate key, room and board, rooms with lead
  guests, cancellation policy, pay-at-hotel taxes, requests, nationality, supplier currency and total, test flag,
  supplier booking id (unique per supplier), hotel confirmation, confirmed at, cancellation reference, supplier
  charge and refund, cancelled at.

**API changes**
- **New (consumer):** `GET /api/hotels/destinations`, `POST /api/hotels/search`,
  `POST /api/hotels/:hotelId/rates`, `POST /api/hotels/rates/:id/check`, `POST /api/hotels/bookings`
  (idempotent; audited `hotel.booking.create`).
- **New (portal):** the same five under `/api/b2b/hotels/…` (booking audited `b2b.booking.create`).
- **Changed:** booking views add `hotel`; ticketing, reconciliation, the cancellation quote and cancel, and
  `eticket.pdf` dispatch hotel bookings; the coupon check accepts `hotel: { offerId }`; HOTEL is in the agency
  markup products; `TravelLine.stay` in Operations lists; `ROOM_UNAVAILABLE` (409); HOTEL is built.
- **Lifecycle:** for hotels, rentals and insurance, "Awaiting payment" can expire and counts as a hold status.
- **Config:** `HOTELS_MOCK_ENABLED`, `HOTEL_PAYMENT_MINUTES` (30).

**Tests:** 565 in 56 files (6.3 had 545). New: `hotels.test.ts` (15), `test/unit/hotels.test.ts` (5).
- **Integration (15):** destinations and search in rupees at Finance's rate; bad stays and a supplier outage;
  hotel page, rates and the rate check; Dubai pay-at-hotel tax; two rooms for a family confirmed after payment
  with voucher and email; price change at booking; unclear answer found by reference, on-request left to
  reconciliation, refusal → failed; unpaid cancel and payment-window expiry; free cancellation; charge inside
  the deadline and non-refundable; refusal leaves the booking confirmed; coupon; portal wallet booking with
  commission; masking; product switch.
- **Unit (5):** nights and rooms labels, the cancellation policy in words (free, late, non-refundable), the test
  supplier's deterministic per-room rates, occupancy and deadlines.
- **Updated:** built offerings and the product list, the B2B catalogue, hotel hold statuses, markup limits.

**Checks**
- typecheck clean (api, web, admin, cms, business); all five build; `npm test` 565/565.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with a test USD rate and generated test staff and agency on that database only:
  - consumer: Hotels tab, Dubai for two adults and a child, results, hotel page with photos and rates (AED city
    tax), checkout, test payment, "Room confirmed" with the hotel's number, voucher PDF, cancellation quote and
    cancellation with the refund in progress;
  - portal: Chitwan, two rooms, lead guests and customer, review with commission, wallet payment, confirmed,
    voucher link;
  - Operations: bookings list with both stays, booking page with the hotel panel.
  - **Fixed from the check:** the destination icon was hidden behind the select; addresses repeated the city;
    the cancellation box said "ticket", "Operator charge" and had no supplier name; the terms still showed after
    cancelling; "(optional)" on the portal's room counters; the portal's commission note; Operations labelled the
    hotel's number "Supplier booking" and the reference "Airline transaction_id".

**Outstanding / notes**
- **No live supplier.** The adapter waits for a bedbank or channel manager; see the checklist (remote photos
  will need the image host in the consumer and portal CSP).
- Operations' price quote lists a room as "2 × adult"; the ledger and timeline still say "Ticket issued" /
  "Issuing ticket" for a confirmed stay.
- Travel reminders don't cover hotel stays yet; changes after booking go through support; the portal's "Check
  a price" tool covers flights and buses only.
- The dev database gets migration 0033 on the next API start (applied this session).
- No consumer demo-mode data for hotels.

**External dependencies:** a hotel supplier account (sandbox and production) and its payment terms (deposit or
credit).

**Next:** 6.5 — Tours and activities.

---

## 6.5 — Tours and activities

**Completed** (see [tours.md](tours.md))
- **Own inventory through the supplier layer:** the `ITourSupplier` contract, `TourRegistry` wired through
  `SupplierManager` (`of('TOUR')`), and the own-inventory supplier `yatrahyve-tours` (production mode, instant
  confirmation, cancellation). Places are counted in `tour_allocations` (held while paying, then confirmed),
  with a row lock on the departure so the last places can't be sold twice. TOUR is built.
- **Packages and departures in Operations** (`/tours`):
  - packages run by YatraHyve or a partner operator: tour, trek, adventure or local experience; itinerary by
    day; inclusions and exclusions; meeting point; minimum age; a private guide; cancellation terms;
  - draft → on sale → archived;
  - departures with a capacity, adult and child prices and an optional group price;
  - guards: the code is locked once a package has bookings; a departure's date is locked with bookings;
    capacity can't drop below sold + held; a departure with live bookings can't be cancelled;
  - a manifest per departure. New permission `tour.manage`.
- **Booking flow (hold → pay → confirm):** browse, package page, quote for the party, then the booking:
  - **pricing:** the group price applies to every adult once the party reaches the group size; children are
    under 12; nobody under the minimum age;
  - **checks:** places first, then duplicates, then the hold; **RESERVED** ("Places on hold — awaiting
    payment") for `TOUR_HOLD_MINUTES`;
  - **payment → confirmation:** **TICKETED** ("Tour confirmed") with a `TR-` code; reconciliation looks the
    allocation up by reference;
  - **expiry:** a lapsed hold releases the places, and a late payment on a full departure fails safely.
- **Cancellation:** free until the package's free days before departure (Nepal dates). After that the
  operator keeps its percentage of the tour price. Nothing can be cancelled on or after the departure date. Our
  service fee is kept.
- **Pricing:** each traveller and the guide priced through the pricing rules (TOUR); agency markup for tours
  product-wide per traveller (default limit NPR 0–3,000); coupons for tours.
- **Voucher and notifications:** tour voucher PDF on the shared voucher layout (`YatraHyve-Tour-<ref>.pdf`).
  **TOUR_CONFIRMED** email with the voucher attached (SMS template off). The booking events cover the tour
  (hold → confirmed → cancelled).
- **CMS:** new `tour` type (area `tours`, granted to Marketing, the content manager and the content editor),
  linked by package code: description, highlights, body, photo, gallery, featured, popularity, SEO. New homepage
  section `tours` ("Featured tours and activities"), added to stored layouts automatically. `/tours` and
  `/hotels` reserved as page slugs.
- **Sample packages:** three samples (Sarangkot sunrise, Poon Hill trek, Chitwan safari) on an empty database
  outside production only. They are marked as samples everywhere (`TOURS_SAMPLE_DATA`).
- **Consumer site:**
  - `/tours` with kind, place and search filters;
  - `/tours/:slug` with itinerary, inclusions, meeting point, terms, departures and a live party price;
  - `/tours/checkout` with travellers, contact, terms and a promo code;
  - booking page: Places / Payment / Tour confirmation, places countdown, tour panel, "Tour confirmed" with the
    voucher, "Cancel this tour" with "Operator charge";
  - My bookings shows the tour; homepage featured section.
- **Business portal:** Book → Tours and activities (package with commission, date and party with commission and
  markup, travellers and customer, review, wallet payment); booking detail tour panel and voucher; tours markup
  on Pricing (no places).
- **Operations:** Tours pages and nav; Tour panel on the booking page; lists, dashboard and cancellation queue
  show "Title, Destination"; markup limits for tours.
- **Lists and reports:** B2B bookings, agency commissions and support tickets label a tour by its title and
  departure date.

**Database changes** (migration `0034_tours`)
- New `tour_packages`, `tour_departures` (unique package + date + time), `tour_allocations` (unique reference)
  and `booking_tours` (one per booking: package and departure snapshot, party, prices, travellers, terms,
  allocation, confirmation, operator charge). Checks on statuses, capacity, prices, group pricing and party size.

**API changes**
- **New (consumer):** `GET /api/tours`, `GET /api/tours/featured`, `GET /api/tours/:slug`,
  `POST /api/tours/quote`, `POST /api/tours/bookings` (idempotent; audited).
- **New (portal):** `GET /api/b2b/tours`, `GET /api/b2b/tours/:slug`, `POST /api/b2b/tours/quote`,
  `POST /api/b2b/tours/bookings` (with `customerId` / `saveCustomer`).
- **New (Operations):** `/api/admin/tours/packages` (list, create, get, update, status),
  `/api/admin/tours/packages/:id/departures`, `/api/admin/tours/departures/:id` (update, status),
  `/api/admin/tours/departures/:id/manifest`; audited `tour.package.*` and `tour.departure.*`.
- **Changed:**
  - booking views add `tour`;
  - ticketing, reconciliation, the cancellation quote and cancel, hold expiry and `eticket.pdf` dispatch tour
    bookings;
  - the coupon check accepts `tour: { departureId, adults, children, guide }`;
  - TOUR is in the agency markup products;
  - `TravelLine.tour` appears in Operations lists;
  - TOUR is built.
- **Config:** `TOURS_ENABLED` (true), `TOUR_HOLD_MINUTES` (30), `TOURS_SAMPLE_DATA` (true).

**Tests:** 580 in 58 files (6.4 had 565). New: `tours.test.ts` (12) and `test/unit/tours.test.ts` (3).
- **Integration (12):**
  - packages: create, validation, publish and list, permissions;
  - browsing: from-prices and the package with departures, terms and guide;
  - party pricing: group price, children, guide, pricing rules;
  - booking: hold → pay → confirmation with voucher and email, shown in Operations;
  - places: no overselling when bookings race; release on cancel and hold expiry, and a late payment failing on
    a full departure;
  - cancellation: free period; operator charge; nothing on the departure date;
  - other channels: portal wallet booking with commission; CMS content and featured tours; coupon;
  - product switch and samples only outside production.
- **Unit (3):** date arithmetic, duration labels, cancellation terms in words.
- **Updated:** built products, the product list and the B2B catalogue; markup limits.

**Checks**
- typecheck clean (api, web, admin, cms, business, shared); all builds pass; `npm test` 580/580.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with the sample packages and generated test staff on that database only:
  - consumer: `/tours` with the three samples; Poon Hill trek page; two adults and a child; checkout refused a
    child under the minimum age, then held the places; test payment; "Tour confirmed" with a `TR-` code; voucher
    PDF; cancellation quote with the 30% operator charge; homepage featured section after adding CMS entries;
  - Operations: packages list, package page (3 sold, 9 left), manifest, departure editor refusing a capacity
    below the places sold, booking page with the Tour panel.
  - **Fixed from the check:** the guide option repeated its note.
- Not checked in the browser: the portal tour flow and the CMS tour form. Both typecheck and build. The portal
  API is covered by the integration test.

**Outstanding / notes**
- **On-request confirmation** by partner operators (a request state and queue) and **operator payables** in the
  ledger are not built; settlement with partners is manual.
- Moving a booking to another departure, or changing travellers, goes through support.
- Travel reminders don't cover tours yet; the portal's "Check a price" tool covers flights and buses only.
- Tour CMS content is cached for 60 seconds; `/api/tours/featured` is cached for 60 seconds in browsers.
- The fare breakdown and Operations price quote show units as "Place" / "adult" rather than adult, child and
  guide.
- The site header menu comes from the CMS: add a link to `/tours` in Navigation.
- On the next start, the dev database gets migration 0034 and, as it has no packages, the three samples.

**External dependencies:** partner operator agreements (contacts, terms, payment) for packages they run. No
external API is needed.

**Next:** 6.6 — Travel insurance.

---

## 6.6 — Travel insurance

**Completed** (see [insurance.md](insurance.md))
- **Insurer contract:** `IInsuranceSupplier` (quote, recheck, issue, policy lookup by number or by our
  reference, cancellation quote and cancel), `InsuranceRegistry` wired through `SupplierManager`
  (`of('INSURANCE')`). INSURANCE is built.
- **Test insurer** `mock-insurance` ("Test Insurer (not a real insurer)", never in production):
  - three plans (Essential, Standard, Premium) with age limits;
  - zones from the countries;
  - covers in USD (NPR within Nepal);
  - adventure and helicopter-rescue options;
  - `TP-` policy numbers, a 15-day free look;
  - injectable faults for tests.
- **Switched off until authorised:** offerings can now be **off by default** (`defaultOn: false`); insurance is.
  - **Switching on:** Operations → Products asks for a note of at least 10 characters naming the authorisation
    (`switchOnNote`), recorded in the audit trail.
  - **API changes:** `ProductSwitchView` carries `switchOnNote`, and the switch service treats a missing row as
    the offering's default.
- **Flow (pay → issue):**
  - **Quote and price:** quote by countries, dates and ages, with offers stored in `insurance_offers`; options
    priced live.
  - **Booking checks:** the age on the start date must match the quote; a passport is needed outside Nepal; the
    declaration is required; a duplicate for the same contact and dates is refused; the premium is rechecked
    (`FARE_CHANGED`).
  - **Payment and issue:** **Awaiting payment** for `INSURANCE_PAYMENT_MINUTES`, then pay. Issued policies
    become **TICKETED** ("Policy issued") with the policy number as PNR.
  - **When issue is unclear:** a timeout looks the policy up by our reference first; a referral waits for
    reconciliation; a refusal goes to TICKETING_FAILED.
- **Cancellation:**
  - **Free look** (15 days from issue, and only until the day before cover starts): full premium refunded, our
    fee kept.
  - **After that,** or once cover has started, it can't be cancelled.
  - **An insurer refusal** leaves the policy in force (422).
- **Add-on:**
  - shown on international flight and tour bookings (consumer and portal), prefilled from the trip
    (`GET /insurance/trip/:ref`: countries, dates, travellers, existing policies);
  - a separate policy linked back through `linkedReference`;
  - the portal only links the agency's own bookings.
- **Pricing:** each traveller's premium and options go through the pricing rules (INSURANCE, zone as the
  destination). No agency markup on insurance; agencies earn commission (capped at our margin). Coupons for
  insurance.
- **Documents and notifications:**
  - the policy schedule PDF on the shared voucher layout (`YatraHyve-Insurance-<ref>.pdf`);
  - the **POLICY_ISSUED** email with it attached (SMS template off);
  - the booking events, support tickets, B2B lists and Operations lists describe the policy.
- **Consumer site:**
  - the Insurance tab on the homepage;
  - `/insurance`: trip form, plans side by side, test-insurer note;
  - `/insurance/checkout`: options, travellers, contact, declaration, promo code;
  - the booking page: Plan / Payment / Policy, "Policy issued" with the schedule, the policy panel, "Cancel
    this policy" with "Insurer charge";
  - My bookings;
  - the add-on card.
- **Business portal:** Book → Travel insurance (trip, plan with commission, options, travellers and customer,
  declaration, review, wallet payment, `?for=REF` prefill); the booking detail's insurance panel and schedule;
  "Add travel insurance for this trip" on flight and tour bookings.
- **Operations:** the Travel insurance panel on the booking page, "Retry policy issue (lookup first)", list and
  dashboard text, the Products drawer's switch-on authorisation.

**Database changes** (migration `0035_insurance`)
- New `insurance_offers` and `booking_insurance` (one per booking: plan snapshot, zone, countries, dates, quote
  key, options, covers, excess, premiums, free look, linked booking, policy number unique per insurer,
  certificate, issue, free-look end, cancellation and insurer refund). Checks on dates, days and amounts.

**API changes**
- **New (consumer):** `GET /api/insurance/countries`, `POST /api/insurance/quote`,
  `GET /api/insurance/offers/:id`, `POST /api/insurance/offers/:id/price`, `GET /api/insurance/trip/:ref`,
  `POST /api/insurance/bookings` (idempotent; audited `insurance.booking.create`).
- **New (portal):** the same under `/api/b2b/insurance/…`; bookings take `customerId` / `saveCustomer` and no
  coupon.
- **Changed:**
  - booking views add `insurance`;
  - ticketing, reconciliation, the cancellation quote and cancel, payment expiry and `eticket.pdf` dispatch
    insurance bookings;
  - the coupon check accepts `insurance: { offerId, options }`;
  - `TravelLine.insurance` appears in Operations lists;
  - `ProductSwitchView.switchOnNote`;
  - `PUT /api/admin/products/:code` requires the note when switching insurance on.
- **Config:** `INSURANCE_MOCK_ENABLED` (true), `INSURANCE_PAYMENT_MINUTES` (30).

**Tests:** 600 in 60 files (6.5 had 580). New: `insurance.test.ts` (15) and `test/unit/insurance.test.ts` (5).
- **Integration (15):**
  - **switch:** off by default; switching on needs the authorisation; switching off again stops sales;
  - **quotes:** three Asia plans with covers and options; zones and age limits; bad trips and an insurer
    outage;
  - **booking and issue:** a family policy with an option, paid and issued, with schedule and email; shown in
    Operations;
  - **premium change:** `FARE_CHANGED`, then booking at the new price;
  - **unclear issue answers:** a timeout found by reference; a referral waiting; a refusal failing;
  - **payment window:** an unpaid cancel; expiry when the window ends;
  - **cancellation:** free look with the fee kept; nothing once cover started; an insurer refusal;
  - **other channels:** the tour add-on prefill and link; the portal with commission; a coupon; masking in the
    insurer log.
- **Unit (5):** days and ages, the free-look end, the terms in words, zones, the country list (each country
  once, no retired codes).
- **Updated:** built products; the product list (insurance switched off, rentals not built).

**Checks**
- typecheck clean (api, web, admin, cms, business, shared); all builds pass; `npm test` 599/599, then the new
  unit test (600).
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards), with insurance switched on in that database only, generated test names, and the test gateway:
  - **Quote:** the Insurance tab on the homepage; a Thailand + India trip for two (34 and 8) quoted three Asia
    plans with the test-insurer note.
  - **Checkout:** it refused a date of birth that didn't match the quoted age and a missing declaration; the
    adventure option repriced live.
  - **Booking:** paid with the test gateway; "Policy issued" with a `TP-` number; schedule PDF
    (`YatraHyve-Insurance-<ref>.pdf`); cancelled in the free look with a refund in progress.
  - **Add-on:** a held sample tour showed "Add travel insurance for this trip". The quote was prefilled (Nepal,
    the tour date, two travellers), and checkout was prefilled with their names and titles, with no passports
    inside Nepal.
- **Fixed from the check:**
  - the country list repeated retired codes (Benin as DY, Burkina Faso as HV and others);
  - the age boxes were full width;
  - a duplicate key in the price summary left a stale row;
  - the refund tracker said "Cancelled with the airline" for insurance, and for hotels and tours too; it now
    names the insurer, hotel or operator;
  - an unfounded "Most chosen" badge was removed.
- **Not checked in the browser:**
  - the portal insurance flow and the Operations panels and Products drawer; these need staff or agency sign-in
    on the throwaway database. They typecheck and build, and the integration tests cover the portal and the
    switch rule;
  - the international-flight add-on; the API prefill is covered by the code path shared with tours.

**Outstanding / notes**
- **No live insurer and no authorisation yet,** so insurance stays switched off. A real insurer is a new
  adapter on the contract.
- **Separate payment:** the add-on is a separate payment. Bundling it into the trip's payment is not built.
- **Scope:** single trip, residents of Nepal; no annual cover; claims go to the insurer; policy changes go
  through support.
- **Caching:** `GET /api/insurance/countries` is cached for an hour in browsers.
- **Option wording:** the test insurer's helicopter-rescue description writes rupees with Western digit
  grouping, unlike the cover limits.
- **On the next start,** the dev database gets migration 0035; insurance stays off there until switched on in
  Operations.

**External dependencies:**
- **Authorisation to sell insurance:** an insurer's agency agreement, or the Nepal Insurance Authority's
  permission.
- **An insurer's API or issue process,** its plans, wordings and commission terms.

**Next:** 6.7 — Vehicle rentals.

## 6.7 — Vehicle rentals

**Completed** (see [rentals.md](rentals.md))
- **Rental contract:** `IRentalSupplier` (search, offer check, book, lookup by id or by our reference,
  cancellation quote and cancel), `RentalRegistry` wired through `SupplierManager` (`of('RENTAL')`). RENTAL is
  built. Rentals always come with a driver (see Decisions): a **one-way transfer** or a **hire by the day**, in four
  categories (car, SUV or jeep, van, minibus), between eleven pickup places (cities and airports) with estimated
  road distances.
- **Partners managed in Operations** (`yatrahyve-rentals`, real inventory, production mode):
  - partners with places, the driver's hours and a note, inclusions, exclusions and cancellation terms;
  - a fleet row per category: vehicle, seats, bags, AC, vehicles a day, day rate with km included and the
    extra-km rate, per-km rate and minimum transfer fare, the driver's night allowance;
  - availability from confirmed allocations overlapping the trip's days, counted under a row lock;
  - two **sample partners** outside production ("Sample Valley Cabs", "Sample Lakeside Rides"), marked as samples.
- **Test supplier** `mock-rental` ("Test Rentals (not a real company)", never in production): made-up rates,
  `MR-` booking ids, a test driver named at confirmation, free until 24 h before pickup then 50%, injectable
  faults.
- **Pricing:** transfers by distance with a minimum fare; hires by the day plus the driver's nights away and, for
  a one-way hire, the vehicle's return. Then the pricing rules (one unit per vehicle, pickup and drop-off as
  origin and destination), coupons, and on the portal commission and the agency's own markup (product-wide,
  built-in limit NPR 0–3,000).
- **Flow (pay → confirm):**
  - search (6 h lead time, up to 365 days ahead, hires up to 30 days); offers stored in `rental_offers`;
  - checkout re-check (`FARE_CHANGED`, `ROOM_UNAVAILABLE`, `OFFER_EXPIRED`); a duplicate unpaid booking refused;
  - **Awaiting payment** for `RENTAL_PAYMENT_MINUTES` (30), then confirmed with the supplier: **TICKETED**
    ("Rental confirmed", the confirmation as PNR);
  - a timeout is looked up by our reference; on request waits for reconciliation; a refusal goes to
    TICKETING_FAILED.
- **Driver:** Operations records the driver, phone and number plate from the manifest; the customer is told
  (RENTAL_DRIVER_ASSIGNED, email and SMS) and the booking page and voucher show them.
- **Cancellation:** free until the partner's deadline (our fee kept), then the partner's percentage, nothing after
  pickup; a supplier refusal leaves the rental confirmed.
- **Documents and notifications:** the voucher (`YatraHyve-Rental-<ref>.pdf`), RENTAL_CONFIRMED (email with the
  voucher; SMS off), RENTAL_DRIVER_ASSIGNED; supplier logs mask names, contacts, addresses and notes.
- **Consumer site:**
  - the "Car with driver" tab on the homepage;
  - `/rentals`: transfer or by the day, places, date, time, last day, passengers and bags; vehicle cards with
    what's included and the terms; the test/sample note;
  - `/rentals/checkout`: lead passenger, where to meet (airport meeting point and arriving flight), drop-off
    address, notes for the driver, contact, promo code;
  - the booking page: Vehicle / Payment / Rental confirmation, "Rental confirmed" with the voucher, the rental
    panel with the driver once named, "Cancel this rental" with "Rental company charge";
  - My bookings and the refund tracker ("the rental company").
- **Business portal:** Book → Vehicle rentals (trip, vehicle with commission and markup, pickup details and
  customer, review, wallet payment); the booking detail's "Car with driver" panel and rental voucher.
- **Operations:**
  - **Vehicle rentals:** the manifest of upcoming rentals with **Assign driver**; partners and fleets with an
    editor and Stop/Start sales; fleet changes can't strand upcoming bookings;
  - the booking page's "Car with driver" panel and "Retry rental confirmation (lookup first)";
  - lists, dashboard, support and B2B lists describe the rental;
  - the new permission `rental.manage` (Operations Manager, Supplier Manager).

**Database changes** (migration `0036_rentals`)
- New `rental_partners`, `rental_fleet` (unique per partner and category), `rental_allocations` (unique per
  reference), `rental_offers` and `booking_rentals` (one per booking: trip, partner and vehicle snapshot, terms,
  pickup details, supplier total, confirmation, driver, cancellation). Checks on kinds, categories, dates, days,
  passengers and amounts.

**API changes**
- **New (consumer):** `GET /api/rentals/places`, `POST /api/rentals/search`, `GET /api/rentals/offers/:id`,
  `POST /api/rentals/offers/:id/check`, `POST /api/rentals/bookings` (idempotent).
- **New (portal):** the same under `/api/b2b/rentals/…`; bookings take `customerId` / `saveCustomer` and no
  coupon; audited `b2b.booking.create`.
- **New (Operations):** `GET/POST /api/admin/rentals/partners`, `GET/PUT /api/admin/rentals/partners/:id`,
  `PUT /api/admin/rentals/partners/:id/status`, `GET /api/admin/rentals/manifest`,
  `PUT /api/admin/rentals/bookings/:ref/driver`; audited `rental.partner.create`, `rental.partner.update`,
  `rental.partner.status`, `rental.driver.assign`.
- **Changed:**
  - booking views add `rental`; `TravelLine.rental` in Operations lists;
  - ticketing, reconciliation, the cancellation quote and cancel, payment expiry and `eticket.pdf` dispatch
    rentals;
  - the coupon check accepts `rental: { offerId }`;
  - agency markups and limits include RENTAL (product-wide);
  - notification events RENTAL_CONFIRMED and RENTAL_DRIVER_ASSIGNED.
- **Config:** `RENTALS_ENABLED` (true), `RENTAL_MOCK_ENABLED` (true), `RENTAL_PAYMENT_MINUTES` (30),
  `RENTAL_MIN_LEAD_HOURS` (6), `RENTALS_SAMPLE_DATA` (true).

**Tests:** 625 in 62 files (6.6 had 600). New: `rentals.test.ts` (18) and `test/unit/rentals.test.ts` (7).
- **Integration (18):**
  - **search:** a transfer with test inventory, cheapest first; a hire with km terms; bad trips and a supplier
    outage;
  - **checkout:** offer check and reload; `FARE_CHANGED`, then booking at the new price;
  - **booking and confirmation:** a transfer paid and confirmed, with voucher, email and driver; unclear answers
    (timeout found by reference, on request, refusal); an unpaid cancel and expiry;
  - **Operations:** a new partner priced from its rates and sold until booked up; a one-way hire's return;
    sample partners; only `rental.manage` changes partners or assigns drivers;
  - **cancellation:** free period (fee kept); the partner's half after it; a refusal;
  - **other channels:** a coupon; the portal with commission and markup and a wallet booking; masking in the
    supplier log; switched off.
- **Unit (7):** distances, hire days, transfer and hire pricing, the cancellation schedule and its words, the
  policy in rupees, a transfer's end date.
- **Updated:** built products (RENTAL), the product list (rentals on sale), the portal catalogue, the agency
  markup limits (RENTAL), and the product-type test (a rental-typed booking now goes to the rental path).

**Checks**
- typecheck clean (api, web, admin, cms, business, shared); all builds pass; `npm test` 625/625.
- **In the browser pane on localhost**, against a throwaway database in the session scratchpad (deleted
  afterwards, with a generated staff login for it only), generated test names, and the test gateway:
  - **Search:** the "Car with driver" tab; KTM airport → Pokhara for two listed sample and test vehicles, each
    marked, about 210 km.
  - **Booking:** a sample car with an airport meeting point, flight and notes; Awaiting payment with the 30-minute
    window; paid with the test gateway; "Rental confirmed" with an `RN-` code; voucher PDF
    (`YatraHyve-Rental-<ref>.pdf`).
  - **Operations:** the manifest listed it; a test driver assigned and shown on the customer's booking page;
    the partner editor saved with an upcoming booking; the booking page's rental panel.
  - **Cancel:** free period, full refund (no service fee in that database), refund in progress.
- **Fixed from the check:** the test note on checkout spoke of "these vehicles" for one vehicle; the driving
  hours a day were shown on transfers.
- **Not checked in the browser:** the portal flow (it needs an agency sign-in on the throwaway database). It
  typechecks and builds, and the integration tests cover the portal booking.

**Outstanding / notes**
- **No rental company API yet:** partners are run from Operations. A partner with its own system is a new adapter
  on the contract.
- **Scope:** with a driver only (no self-drive); fixed pickup places (no free addresses or map pins for pricing);
  one vehicle per booking; extra kilometres on a hire are settled with the driver, not through us.
- **Distances are estimates** (straight line × 1.45, with known roads fixed); partners agree to price on them.
- **Drivers are entered by Operations;** partners have no portal of their own.
- **On the next start,** the dev database gets migration 0036 and, outside production, the two sample partners.

**External dependencies:**
- **Partner agreements** with rental companies: fleets, rates, terms and how they name drivers.
- **A rental company's API,** if one is chosen.
- **SMS provider** (already outstanding) for the driver message.

**Next:** 6.8 — Step 6 acceptance.

## 6.8 — Step 6 acceptance

**Completed**
- **Step 6 acceptance test** (`step6-acceptance.test.ts`), end to end over HTTP, on the test suppliers (eSIM,
  international flights, hotels, insurer, rentals), an own tour package created in Operations, the Buddha Air
  stub and the mock bus operator:
  - **Setup:**
    - Finance's USD rate;
    - insurance switched on with its authorisation note;
    - the eSIM catalogue synced;
    - a published tour with a departure;
    - B2B markup and agency commission rules for every product type;
    - two approved agencies with funded wallets.
  - **Consumer site, each new product** (eSIM, international flight, hotel, tour, insurance, rental):
    - search and quote, book, pay with the test gateway;
    - delivered (TICKETED) with the payment equal to the total;
    - its document as a PDF, its tax invoice, and the journals (payment captured, booking ticketed);
    - another browser gets 404 on the booking and its document.
  - **Consumer cancellation:**
    - a delivered eSIM can't be cancelled;
    - the others are cancelled under the supplier's terms, then approved and paid out by Finance (maker-checker);
    - each is REFUNDED for the quoted amount, with a credit note.
  - **Business portal, each new product:**
    - booked for a customer with commission, paid from the wallet, delivered;
    - its document and invoice PDF;
    - the wallet moved by exactly −price + commission;
    - journals: wallet debit and booking ticketed.
  - **Portal cancellation:**
    - refunded to the wallet and the commission taken back (wallet +refund − commission);
    - journals: refund queued, wallet refund credit, commission reversed;
    - a credit note, and the booking shows the commission as reversed.
  - **Regression:** a domestic flight and a bus, each booked and ticketed on both channels (gateway and wallet),
    with commission on the portal.
  - **Isolation:**
    - another agency gets 404 on the first agency's bookings (detail, document, cancellation quote, cancel, pay);
    - its booking list and reports are empty;
    - it can't reach the first agency's insurance trip link;
    - neither another agency nor a customer can open, check, price or book an offer searched by the first agency
      (rental, hotel rate, international flight, insurance plan): 410 `OFFER_EXPIRED`;
    - the first agency still books its own offer at the price shown.
  - **Reports and books:**
    - Operations' sales report counts every product sold on both channels, with refunds per product, both
      channels and the agency's commission;
    - the export works;
    - the agency's own report by product agrees with Operations' count for it;
    - the ledger check passes, every booking has its tax invoice, and no refund is left pending.
- **Fixed from the acceptance test: offers belonged to no one.** For hotels, international flights, insurance and
  rentals, anyone with an offer id could check, price or book an offer searched by another channel or agency.
  The check then overwrote the stored offer with the other party's price. The insurance offer page also showed
  an agency's view, with its commission, to anyone. Now an offer can be opened, checked, priced and booked only by
  the channel and agency it was shown to. Anyone else gets 410 `OFFER_EXPIRED`, as for an expired offer.
  Rentals' offer page already enforced this.
- **Mobile and accessibility pass** in the browser pane at 375 px. It used a scripted check for:
  - page overflow;
  - unlabelled fields and nameless buttons and links;
  - heading order and one `h1`;
  - duplicate ids;
  - images without alt text;
  - targets under 24 px.

  Pages checked:
  - **Consumer site:** the search, results, details and checkout pages of all six new products, and a booking page
    for each.
  - **Business portal:** the six booking screens, a booking detail for each product, bookings, invoices,
    commissions, wallet and reports.
  - **Operations:** rentals (manifest and driver drawer), tours, eSIM, products, exchange rates, bookings, a
    booking page for each product, and reports.

  **Fixed:**
  - the remove-country and remove-traveller buttons in the insurance search were under 24 px;
  - the international flight checkout skipped from h2 to h4 (the fare rules now take a heading level);
  - the eSIM panel in Operations pushed the page 10 px wider on a phone;
  - the account menu buttons in the portal and in Operations had no usable name on a phone.

  Also checked:
  - the driver drawer is a named modal dialog with every field labelled;
  - focus moves into the drawer, and Escape closes it and returns focus to the trigger;
  - the rentals manifest shows as cards on a phone.
- **Activation checklist per supplier:** [supplier-activation.md](supplier-activation.md), linked from
  [deployment.md](deployment.md). It covers:
  - the common steps (agreement, credentials, currency and rate, pricing, sandbox run on both channels,
    failures, switch over, regression);
  - per product: Airalo (built, waiting for credentials), international flights and hotels (waiting for a
    provider and adapter), tours and rentals (own inventory: partner agreements and data), and insurance (off
    until authorised).

**Database changes:** none.

**API changes**
- **Changed:** offers for hotels, international flights, insurance and rentals are bound to the channel and agency
  that searched them. Check, price, the offer page and booking answer 410 `OFFER_EXPIRED` to anyone else.
  `GET /api/insurance/offers/:id` and `GET /api/b2b/insurance/offers/:id` now check the owner.

**Tests:** 653 in 63 files (6.7 had 625). New: `step6-acceptance.test.ts` (28):
- 12 on the consumer site: six products booked, paid and delivered, then six cancellations and refunds;
- 12 in the portal: the same with the wallet and commission;
- 2 flight and bus regression tests;
- 1 isolation test;
- 1 reports and ledger test.

**Checks**
- Typecheck clean (api, web, admin, cms, business, shared); all builds pass; `npm test` 653/653.
- **Browser pass:** in the browser pane on localhost, against a throwaway database in the session scratchpad. It
  used generated logins for that database only (a staff login and a test agency) and generated test names. The
  database and logins were deleted afterwards. Pages and fixes are listed above.

**Outstanding / notes**
- Everything in Step 6 sells only test or sample inventory until its supplier is activated. See
  [supplier-activation.md](supplier-activation.md).
- No live adapter yet for international flights, hotels or insurance (no provider chosen). Airalo's adapter is
  built but not yet run against its sandbox.
- **Manual settlement:** payments to tour operators and rental partners are settled by hand, not as payables in the
  ledger.
- The scripted check doesn't replace a screen-reader run or a colour-contrast audit. Both are worth doing before
  launch.

**External dependencies:** the Step 6 list above (Airalo; flight, hotel and insurance providers; partner
agreements; foreign payments under Nepal Rastra Bank rules).

**Step 6 complete.** Against the plan:
- product foundations: product types, switches, exchange rates (6.1);
- travel eSIM (6.2);
- international flights (6.3);
- hotels (6.4);
- tours and activities (6.5);
- travel insurance (6.6);
- vehicle rentals with a driver (6.7);
- the acceptance test, accessibility pass and activation checklist (6.8).

Every product is on both the consumer site and the Business portal. Each runs on a test supplier or YatraHyve's
own inventory until its supplier is activated.

**Next:** 7.1 — Languages (Step 7 plan above).

## 7.1 — Languages

**Completed**
- **Message catalogues** (gettext style: the English text is the key; a missing translation shows the English):
  - consumer site: `apps/web/src/locales/ne.json`, **1,383 of 1,383** messages in Nepali;
  - Business portal: `apps/business/src/locales/ne.json`, **1,025 of 1,025**;
  - API: `apps/api/src/locales/ne.json`, **228 of 430**. All customer- and agency-facing errors and texts written
    in code are translated. The rest are Operations, CMS and supplier set-up messages, which stay English.
  - Shared `*_LABEL(S)` tables (statuses, product names, document types…) are translated when a site starts, so
    each use needs no wrapping.
  - **Adding a language means adding catalogues and listing its code**, not changing screens (see
    [languages.md](languages.md)).
- **`scripts/i18n/extract.ts`** finds every translatable message in the code:
  - `tt`/`tx` in the sites;
  - `st`, `translatable` and `new AppError` in the API;
  - the label tables and the static page SEO.

  It reports per catalogue what is translated, missing, unused or has a placeholder the English lacks. With
  `--missing` it prints the missing messages as JSON for translators.
- **Consumer site:**
  - language URLs: `/ne/...` is Nepali, English has no prefix;
  - a language switcher in the header, the mobile menu and the footer;
  - every page, form, error and date in the chosen language;
  - the site sends its language to the API (`X-YatraHyve-Lang`).
- **Business portal:** each agency user picks a language in the account menu. It is saved on their account
  (`PUT /api/b2b/auth/me/language`) and follows them to any device.
- **Stored languages:**
  - `bookings.locale`: the language of the page the booking was made on;
  - `users.language`: set at registration, then follows the site language the customer uses;
  - `agency_users.language`: set at registration or when a user is added, changed by the user.
- **Emails and SMS:**
  - a Nepali draft of all 39 templates, seeded alongside the English;
  - Operations → Notifications has a tab per language;
  - a message goes in the language of the code's request, else the page, else the booking, the customer or the
    agency user, else English;
  - the English template switches a message on or off for every language, and a Nepali template that is off (for
    example, not yet reviewed) means the English is sent;
  - texts written in code (times, refund wording, wallet movements) and site links are put into the language of
    the template actually sent, so a fallback never mixes languages;
  - email footers and the email's `lang` follow the language;
  - the SMS counter knows Nepali is sent as Unicode (70 characters a part).
- **API errors** are translated for the sites. Only the header counts, never the browser's Accept-Language, so
  Operations and the CMS stay English. A field validation error on a Nepali page shows its translation when
  there is one, else a general Nepali "invalid input", never English technical text.
- **CMS content per language:**
  - a Translations panel in every entry editor (except campaigns) and on the singletons;
  - only text is translated: links, images, prices and structure come from English;
  - translations are validated and sanitised like English, and stored sparsely;
  - fallback to English field by field;
  - published, versioned and restored with the entry;
  - the public CMS API reads `?lang=` and caches per language;
  - promotions and offers show their translated name and description.
- **SEO:**
  - each language's page is its own canonical;
  - `hreflang` alternates for every language plus `x-default`;
  - a sitemap URL per language with `xhtml:link` alternates;
  - robots.txt rules per language.
- **Gating:** `VITE_LANGUAGES` (sites) and `SITE_LANGUAGES` (API) decide which languages are offered. Both default
  to English only in production, so Nepali goes live only after review. A `/ne/` address on a site built
  without Nepali redirects to the English page.
- **Fixed along the way:** a Nepali booking whose Nepali template was switched off got an English email that
  still said "(नेपाली समय)". Times and refund wording are now translated at delivery.

**Database changes** — migration `0037_languages`:
- `bookings.locale`, `users.language` and `agency_users.language`: `varchar(8)`, default `en`;
- `cms_entries.translations` (default `{}`), `cms_entries.published_translations` and
  `cms_entry_versions.translations`: jsonb;
- `notification_templates` rows per language (the existing `locale` column), seeded for Nepali.

**API changes**
- The `X-YatraHyve-Lang` request header (`en`/`ne`) sets the language of messages and of anything the request
  stores (booking, customer, agency user).
- `PUT /api/b2b/auth/me/language` `{ language }`; `GET /api/b2b/auth/me` returns `language`.
- `GET /api/auth/me` keeps the customer's language in step with the site's.
- Public CMS endpoints take `?lang=`. `/api/cms/head?path=/ne/...` gives that language's canonical and the
  alternates.
- CMS admin entries take and return `translations`.
- New setting: `SITE_LANGUAGES`.

**Tests** — full suite **675 passed in 65 files** (22 new):
- `test/unit/languages.test.ts` (15):
  - language picking and language paths;
  - placeholders;
  - label-table translation;
  - API messages;
  - CMS overlay, cleaning and fallback;
  - notification variables and links per language;
  - a Nepali draft for every template, with no unknown variables;
  - Nepali email rendering;
  - **the catalogues:** no broken placeholders or unused messages anywhere, and both sites fully translated.
- `test/integration/languages.test.ts` (7):
  - errors translated only with the header (Accept-Language ignored);
  - a Nepali booking stores its language and gets a Nepali email with Nepali links;
  - English fallback, entirely in English, when the Nepali template is off, and nothing when English is off;
  - a customer registers in Nepali and follows the site's language;
  - an agency user's language from registration, its reset email in Nepali with no page language, and the
    language setting (invalid language and no session refused);
  - CMS translations saved clean and sparse, live only once published, field-level fallback;
  - the Nepali page's canonical, alternates, sitemap entries and robots.txt.
- Updated: `cms-seo.test.ts` (sitemap with alternates).

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- `npx tsx scripts/i18n/extract.ts`: web 100%, business 100%, api 53% (the rest staff-only), no broken
  placeholders.

**Outstanding / notes**
- **The Nepali texts are drafts.** A Nepali reviewer must check them before Nepali is switched on in production:
  the site catalogues, the email and SMS templates, and the legal and payment wording first. The checklist is in
  [languages.md](languages.md).
- **PDFs stay English:** e-tickets, vouchers, policy schedules, invoices and credit notes.
- Supplier itinerary lines in emails stay English, and so do marketing campaign emails.
- API field validation messages are mostly English in the catalogue. Nepali pages show a general Nepali message
  instead.
- The CMS discount-claim check matches English words only, so Nepali promotion text relies on the reviewer.
- Nepali SMS cost more (70 characters a part).
- The Docker build takes the languages as a build argument. The Docker files are still unbuilt in this
  environment.

**External dependencies:** a Nepali reviewer, a person, for the translations.

**Next:** 7.2 — Markets and currencies.

## 7.2 — Markets and currencies

Decision applied: **display only, with charges in rupees.** Charging in a foreign currency was not built.

**Completed**
- **Markets:** a market is a country with:
  - its default language;
  - its display currencies (the first is the default);
  - its payment methods (all live methods, or a list of consumer gateways);
  - its phone code and example;
  - its legal pages (terms, privacy, refunds);
  - an order.

  Exactly one market is the default, and it is always active. Seeds: Nepal is active and the default, with NPR
  and USD. India, the US, the UK, Australia and China are ready but off.
- **Operations → Markets** (`market.manage`, Operations managers):
  - a list with each market's status, currencies (with a "no rate" tag), language and payment methods;
  - a form to create and edit;
  - edits are checked against the copy they started from (409 if stale);
  - creates and edits are audited with the fields that changed.
- **Display currency on the consumer site:**
  - a country and currency picker (globe button) in the header, the mobile menu and the footer, shown only when
    there is a choice;
  - "≈ USD 54.53" under headline prices (flights, international, hotels, tours, buses, rentals, eSIM,
    insurance) and under "Complete payment";
  - the payment page says the charge is in NPR, gives the rate's date, and warns that the bank may convert
    differently;
  - rates are Finance's rates in force **without the supplier buffer**, and a stale rate falls back to rupees;
  - choosing a country switches to its default language when the site offers it.
- **Business portal:** a display currency in the account menu. It adds an approximate amount beside
  "Customer pays" in every booking flow.
- **The market in the API:**
  - the site sends `X-YatraHyve-Market`;
  - a consumer booking records the active market (else the default), and an agency booking records the
    default;
  - payment methods offered for a booking, and accepted, follow its market, and so does the `/api/meta` list;
  - Operations sees the market on a consumer booking.
- **Phone format:** every consumer phone field's placeholder is the market's example (on ten pages).
- **Legal pages:** footer and help-page links go to the market's own terms, privacy and refund pages.
- **Fixed along the way:** the help page's legal link labels were missed in 7.1 and are now translated.
- 22 new consumer-site and 5 Business portal messages, with Nepali drafts. Both sites are still 100% in the
  extractor.

**Database changes** — migration `0038_markets`:
- new table `markets`, with jsonb currencies, payment methods and legal pages, and a unique partial index so
  only one market can be the default;
- `bookings.market`: `varchar(2)`, default `NP`.

**API changes**
- `GET /api/markets` (public): active markets, the default market and the display rates. Cached for 60 s.
- `GET` and `POST /api/admin/markets`, `PUT /api/admin/markets/:code`, all with `market.manage`.
- The `X-YatraHyve-Market` request header, allowed by CORS.
- `GET /api/bookings/:ref/payment-methods`, the payment start and `/api/meta` follow the market.
- The Operations booking view returns `market`.
- New permission: `market.manage`.

**Tests** — full suite **686 passed in 67 files** (11 new):
- `test/unit/markets.test.ts` (4):
  - conversion and rounding;
  - market currencies;
  - legal link rewrites;
  - exactly one default seed.
- `test/integration/markets.test.ts` (7):
  - the seeds and what the public sees;
  - display rates without the buffer, with stale rates left out;
  - Operations edits: validation, permissions, audit and stale edits;
  - one default, always on;
  - creating a market once;
  - the booking's market;
  - the market's payment methods offered and enforced, the `/meta` filter and the Operations view.
- Updated: `route-coverage.test.ts` (the new audited routes).

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- Checked in a browser on a throwaway database:
  - the picker;
  - USD and then INR approximations;
  - the checkout's phone placeholder after switching to India;
  - Operations → Markets and its form.

**Outstanding / notes**
- **Charging in a foreign currency is not built.** It needs an international card acquirer and Nepal Rastra
  Bank's rules.
- **Address formats are not built.** No consumer form collects a postal address.
- Market and currency names are shown in English on the Nepali site.
- The footer's payment logos are CMS images, so they aren't filtered by market. The method list from
  `/api/meta` is.
- The new Nepali texts are drafts for the same review as 7.1.
- Before switching on another market, give each of its currencies a rate and create its legal pages (see
  [markets.md](markets.md)).

**External dependencies:** none for display currencies. Foreign-currency charging would need an acquirer and
NRB approval.

**Next:** 7.3 — Public booking API.

## 7.3 — Public booking API

Decision applied: **agencies first, paying from their own wallet and credit.** Details:
[public-api.md](public-api.md).

**Completed**
- **`/api/v1` for all eight products** (flights in Nepal, international flights, hotels, buses, car with driver,
  eSIM, tours, insurance). It covers search, offer check or quote, booking, holding a flight again, paying from
  the wallet, retrieving and listing, e-ticket/voucher/policy and invoice PDFs, cancellation quotes and
  cancelling. The routes are the portal's own: `b2bBookingRoutes` is now a factory, so the portal and v1 share
  every handler, price, markup and rule. Only the guard and the limiters differ.
- **API clients:**
  - a client belongs to an agency and acts as the agency user who created it, narrowed to its scopes (search,
    book, pay, read, cancel);
  - live or sandbox;
  - an IP allowlist (addresses and CIDR ranges, IPv4 and IPv6);
  - its own rate limit per minute, with `RateLimit-*` headers;
  - up to 10 active clients per agency.
- **Keys:** `yh_live_…` / `yh_test_…`, shown once and stored as a SHA-256 hash, compared in constant time. Two
  active keys per client allow rotation without downtime.
- **Idempotency keys** are required on bookings, holds, payments and cancellations. A retry gets the first
  answer replayed. The same key with a different request is refused, and so is a retry while the first is
  running. Keys are scoped to the client.
- **Call log:** method, route, status, time, IP, error code, idempotency key and booking reference; no bodies.
  Refusals are logged once the key is known.
- **Payment and audit:** the API pays from the wallet only, and the audit trail records the API client on every
  action.
- **Sandbox:** sandbox keys reach only non-production suppliers. The supplier registry hides production
  suppliers, the booking service checks again on insert, and sandbox and live bookings are kept apart.
- **Webhooks:** booking.confirmed, failed, cancelled and refunded are raised in the booking state machine for
  API-made bookings.
  - Each delivery is signed (`YatraHyve-Signature: t=…,v1=HMAC-SHA256`) and sent by the job queue with a 10 s
    timeout, no redirects and up to 8 attempts.
  - Endpoints get a test ping and redelivery.
  - Signing secrets are encrypted at rest.
  - In production, URLs must be https and public (checked on save and at delivery).
- **OpenAPI 3.1** at `/api/v1/openapi.json` (48 paths), with bodies and queries generated from the routes' own
  Zod schemas.
- **Portal → Developers** (`b2b.api.manage`, Agency admins):
  - clients (create, edit, revoke);
  - keys (make, revoke);
  - webhooks (add, edit, rotate the secret, test, delete; deliveries with retry);
  - the call log, with a failed-only filter.
- **Operations → API clients** (`agency.view`): every client with calls in the last 24 h, details and recent
  calls. Suspend (with a reason the agency sees) and reinstate need `agency.manage` and are audited.
- **Housekeeping job** every 6 hours: call logs and delivered webhooks are kept 90 days, idempotency records 7
  days.
- **Fixed along the way:** the Operations app's dev proxy matched every path starting with `/api`, so loading
  `/api-clients` directly went to the API. It now proxies `/api/` only.
- **Translations:** 77 Business portal messages and 11 API messages, with Nepali drafts.

**Database changes** — migration `0039_public_api`:
- new tables `api_clients`, `api_keys`, `api_call_logs`, `api_idempotency_keys` (unique per client and key),
  `webhook_endpoints` and `webhook_deliveries`;
- `bookings.api_client_id`.

**API changes**
- `/api/v1/*`: the routes above, plus `GET /api/v1/openapi.json`.
- `/api/b2b/developers/clients…`: clients, keys, calls, webhooks and deliveries (`b2b.api.manage`). Every change
  is audited.
- `/api/admin/api-clients`: the list and `:id/calls` (`agency.view`), and `:id/suspend` and `:id/reinstate`
  (`agency.manage`).
- New error codes: `SANDBOX_LIVE_SUPPLIER` (403), `IDEMPOTENCY_KEY_REUSED` (422), `IDEMPOTENCY_IN_PROGRESS`
  (409).
- New permission: `b2b.api.manage`.

**Tests** — full suite **701 tests in 69 files** (15 new). In the full run, 700 passed and 1 failed: a new
call-log assertion that caught a wrong logged path. After the fix, that file and the unit file passed (15/15).
- `test/unit/public-api.test.ts` (4):
  - keys: format, hash, live and sandbox;
  - IP allowlists;
  - which status raises which event;
  - the signature.
- `test/integration/public-api.test.ts` (11):
  - portal clients and keys, including rotation and the limits;
  - OpenAPI coverage: every documented route exists;
  - key authentication;
  - book, pay from the wallet, retrieve, PDF, and the call log, including refusals' paths;
  - **all eight products booked and paid through v1**;
  - idempotency: replay, reuse and scoping across clients;
  - scopes, IP allowlist and rate limit;
  - the sandbox;
  - webhooks: signature, retry after a 500, redeliver, ping, and nothing for portal bookings;
  - Operations suspend and reinstate.
- Still passing: `route-coverage.test.ts` (6).

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- Checked in a browser on a throwaway database:
  - Developers: create a client, the key shown once, live calls from the page (catalogue, 401 on a bad key, the
    OpenAPI document), the call log, and adding a webhook with its secret and test delivery;
  - Operations → API clients: the list and details, suspend, reinstate.

**Outstanding / notes**
- **Rate limits are per API instance** (in memory). A shared limit needs a store such as Redis.
- **The API pays from the wallet only.** Gateway or card payment through the API isn't built.
- **Sandbox limits:** tours and own rentals have no test supplier. In production the sandbox reaches only
  suppliers in their own sandbox mode. Sandbox payments are real wallet entries on that deployment.
- IP allowlists depend on the real client address. Check `TRUST_PROXY` if a load balancer sits in front of
  nginx (see [deployment.md](deployment.md)).
- No hosted developer site or SDK: agencies get the OpenAPI document and [public-api.md](public-api.md).
- Refusal messages that include values are in English only. The new Nepali texts are drafts for the same review
  as 7.1.

**External dependencies:** none. Agencies need an HTTPS endpoint to receive webhooks in production.

**Next:** 7.4 — Supplier distribution.


## 7.4 — Supplier distribution

Decision applied: **YatraHyve's own inventory only** (tours and the managed rental fleets). Hotels are all
third-party suppliers, so there is no contracted hotel inventory to distribute. Details:
[distribution.md](distribution.md).

**Completed**
- **Distribution agreements** (Operations → Distribution, `distribution.manage`):
  - one open agreement per approved agency, with a margin per product (tours, rentals) and validity dates;
  - draft → active ⇄ suspended → ended; **activation by a second person**; suspending and ending need a reason the
    agency sees; rates and dates change only while not active, with a version check;
  - every change audited.
- **Net rates:** for a distributor with an agreement in force, tours and own rentals cost the operator's price plus
  the agreement's margin, **replacing B2B pricing rules and commission**. The agency's own markup still applies.
  Quotes and offers record the agreement, and bookings are stamped with it.
- **Allotments:** places on a tour departure, or vehicles a day on a fleet over a date range, with a release
  period. Protected places are taken out of everyone else's availability (in search, quote, hold and confirm),
  while the distributor sees its own unused allotment. An allotment can't exceed the room left. Use is counted
  from the distributor's own bookings.
- **Feeds** on the agency routes, so in the portal and in the public API (`/api/v1`, scope `search`):
  `GET /distribution` (agreement and allotments), `/distribution/tours` (content, departures at net prices,
  places and allotments, `updatedSince`) and `/distribution/rentals` (partners, net rate cards, vehicles free
  each day, up to 62 days). Added to the OpenAPI document.
- **Settlement** through the agency's wallet or credit, as for any agency booking; no ledger changes.
- **Sales per distributor** in Operations: bookings, confirmed, cancelled, net sales, operator cost and margin
  per agreement and product for a date range, with an audited CSV export.
- **Portal → Distribution**, shown only to agencies with an open agreement: the terms, the allotments with use and
  release dates, and the feed endpoints. The portal session now says whether the agency is a distributor.
- **Translations:** 27 Business portal messages and 4 API messages, with Nepali drafts.

**Database changes** — migration `0040_distribution`:
- new tables `distribution_agreements` (one non-ended per agency), `distribution_tour_allotments` (unique per
  agreement and departure) and `distribution_rental_allotments`;
- `bookings.distribution_agreement_id`, `tour_allocations.agency_id`, `rental_allocations.agency_id`.

**API changes**
- `/api/admin/distribution/…`: agreements (list, get, create, update, activate, suspend, end), tour and rental
  allotments (add, change, delete), `inventory` for the pickers, and `sales` (JSON or `format=csv`).
- `/api/b2b/distribution`, `/distribution/tours`, `/distribution/rentals`, also at `/api/v1/…`.
- `/api/b2b/auth/me` returns `user.distributor`.
- New permission: `distribution.manage` (Operations managers and Agency managers).

**Tests** — full suite **709 tests in 70 files**, all passing (8 new).
- `test/integration/distribution.test.ts` (8):
  - agreement lifecycle, one per agency, version check and the second-person rule;
  - net rates: 11,200 on a 10,000 tour at 12%, no commission, the booking stamped and the wallet debited 11,200;
    a suspension restores normal prices;
  - tour allotments: the room check, availability for the public, another agency and the distributor, refusal
    when only protected places remain, use counted, release and suspension;
  - rental allotments and the rentals feed: net rate card, availability per day with protection;
  - the tours feed and refusals without an agreement in force;
  - sales per distributor and the CSV;
  - ending an agreement.

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- Checked in a browser on a throwaway database: creating an agreement in Operations, the second-person refusal
  and activation by a colleague, adding a tour allotment, and the portal's Distribution page and tours feed for the
  distributor (net margin, allotment and release date).

**Outstanding / notes**
- Hotels aren't distributed: there is no contracted hotel inventory.
- If Operations lowers a departure's capacity or a fleet's vehicles below what allotments protect, nothing warns.
- One margin per product per agreement; no per-package or per-fleet margins.
- Rental allotments are counted conservatively (busiest day of a trip; released by the trip's start).
- Cancellation charges kept on cancelled distributor bookings aren't in the sales report's margin.
- The new Nepali texts are drafts for the same review as 7.1.

**External dependencies:** none.

**Next:** 7.5 — Advanced agency hierarchies.


## 7.5 — Advanced agency hierarchies

Details: [agency-hierarchies.md](agency-hierarchies.md). A *branch* is an agency and everything under it.

**Completed**
- **Depth per agency group** (Operations → Agency groups, `agency.manage`):
  - groups with a code, name, description and 0–5 levels of sub-agents, set on top-level agencies;
  - sub-agents follow their top agency; with no group the depth is still `AGENCY_HIERARCHY_MAX_DEPTH`;
  - refused: lowering a group below its deepest hierarchy, a group shallower than an agency's branch, and a group
    on a sub-agent.
- **Branch-wide pricing rules:** Operations can tick *Also for its sub-agents, at every level* on an agency's
  pricing rule. Every agency below then gets it, including commission rules.
- **Branch markups:** a parent with markup and sub-agent rights sets markups *for its sub-agents' sales*. Each
  sub-agent's own rules come first, then the nearest parent's, then those further up, held within the selling
  agency's limits. Sub-agents see the markups set above them, read-only.
- **Permission templates** (portal → Your branch, up to 30): what a sub-agent may do, plus optional limits per
  role (Agency Admin, Booking Agent, Accountant).
  - Chosen on the sub-agent's page or when creating one.
  - Changing a template updates every sub-agent using it.
  - Choosing permissions by hand unlinks the template, and deleting one leaves sub-agents' permissions as they are.
  - Role limits apply on every request.
- **Branch report:** every agency in the branch with its level, parent, bookings, ticketed, cancelled, sales,
  commission, share passed up, balance and credit limit, with totals. Shown in the portal (Your branch) and in
  Operations (agency detail → Branch).
- **Consolidated statement:** each wallet's opening, money in and out and closing, plus combined figures in which
  money moved within the branch (a journal touching two of its wallets) is shown as internal and left out.
  Entries are shown side by side; the CSV export is audited.
- **Moving a sub-agent** (Operations, agency detail → Hierarchy → Move, `agency.manage`), to another parent or to
  the top level, with a reason.
  - Kept: its wallet, ledger, bookings, users, credit limit and own sub-agents.
  - Refused: a parent in its own branch, an unapproved parent, too deep for the group, a credit limit above the
    new parent's, and credit in use that doesn't fit the new parent's free credit.
  - Changed: its allowances are cut to what the new parent may grant, its share goes to 0 and any template is
    unlinked, and its users are signed out.
  - Recorded in the status history and the audit log.
- **Translations:** 55 Business portal messages and 14 API messages, with Nepali drafts.

**Database changes** — migration `0041_agency_hierarchies`:
- new tables `agency_groups` (unique code, depth check 0–5) and `sub_agent_templates` (unique name per agency);
- `agencies.group_id` (indexed);
- `agency_markups.applies_to` (`SELF`/`BRANCH`, default `SELF`), with the unique scope index now including it;
- `pricing_rules.include_branch` (only with an agency);
- `sub_agent_settings.template_id` (set null when the template is deleted) and `role_permissions`.
- Existing agencies, rules and markups behave as before.

**API changes**
- `/api/admin`:
  - `GET`/`POST /agency-groups`, `PUT /agency-groups/:id`;
  - `PUT /agencies/:id/group`;
  - `POST /agencies/:id/move`;
  - `GET /agencies/:id/branch`;
  - `GET /agencies/:id/branch/statement` (JSON or `format=csv`).
  - The agency detail's `hierarchy` adds `group` and `branchHeight`; pricing rules take `includeBranch`.
- `/api/b2b`:
  - `GET`/`POST /subagent-templates`, `PUT`/`DELETE /subagent-templates/:id`;
  - `GET /branch`;
  - `GET /branch/statement` (JSON or `format=csv`).
  - Sub-agent creation and settings accept `templateId`.
  - Markups take `appliesTo`.
  - `GET /pricing` adds `branchMarkups`.
- No new permissions. New audit actions: `agency.group.create/update/assign`, `agency.move`,
  `agency.branch.statement.export`, `b2b.subagent.template.*`, `b2b.branch.statement.export`.

**Tests** — full suite **715 tests in 71 files**, all passing (6 new).
- `test/integration/hierarchies.test.ts` (6):
  - groups and depth: the env default until a group is set, a second level allowed by the group, and the refusals;
  - branch pricing rules reaching every level;
  - branch markups: own rules first, then the parent's, and the 403 without sub-agent rights;
  - templates and role limits, with propagation, unlinking and deletion;
  - branch report and consolidated statement: combined money in of 20,000, with 7,000 internal over 4 entries;
  - moving: the refusals (depth 409 `{allowed: 1, would: 2}`, credit), a move with the wallet kept, the user
    signing in again, history, moving to the top level, 403 for Finance staff, and the ledger still balancing.
- Still passing: sub-agents, agency pricing, pricing, distribution and `route-coverage.test.ts`.

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- Checked in a browser on a throwaway database:
  - Operations: creating a group, assigning it (the Hierarchy panel then allows 2 levels), and the Branch panel's
    figures (50,000 in, 8,000 moved within the branch);
  - portal: Your branch, creating a template with an Accountant limit, applying it to a sub-agent (kept after a
    reload), and the markup form's *For* choice.

**Outstanding / notes**
- Role limits are a union across a user's roles; there is no per-user limit.
- Moves are a single Operations action, with no second-person approval. Past bookings and commission shares stay
  with whom they were made; the old parent no longer sees the moved branch.
- Groups set only depth (no default markups, credit or commission per group).
- The consolidated statement's JSON shows 500 entries; the CSV has all of them.
- The new Nepali texts are drafts for the same review as 7.1.

**External dependencies:** none.

**Next:** 7.6 — White-label portals.

## 7.6 — White-label portals

Details: [storefronts.md](storefronts.md). Decision: **YatraHyve collects** the payment; the agency's markup and
commission go to its wallet.

**Completed**
- **Storefronts** (Business portal → Your storefront, `b2b.storefront.manage`): one per approved top-level agency.
  - Address: a subdomain under `STOREFRONT_BASE_DOMAIN`, with reserved names refused, and optionally the agency's
    own domain, proved by a DNS TXT record at `_yatrahyve.<domain>`.
  - Name, tagline, main and accent colours, logo (PNG, JPEG or WebP up to 300 KB, checked by its first bytes),
    contact details and the products sold.
  - Pages: About us, Contact, Terms, Privacy and Questions, in plain text, shown or hidden.
  - Sent for review; Operations approves, asks for changes or takes it down with a note the agency sees. Edits
    while live go live at once.
  - The agency's sales and earnings, with whether each was credited.
- **Which site a request is for:** the API reads the host. A live storefront's subdomain or verified domain makes
  the request that storefront's; an address of a storefront that isn't live gets `STOREFRONT_UNAVAILABLE`. Cached for
  30 seconds per process. A domain check endpoint lets the TLS proxy issue certificates on demand only for live
  storefronts.
- **Consumer site in storefront mode:** read at start. The agency's colours replace the site's colour scales,
  including the home page artwork, and its logo and name replace YatraHyve's in the header, footer, titles and
  favicon. The home page shows only its search (the products it sells) and the trust strip. Its pages are at
  `/p/<slug>`; the footer has its contact details, legal name, licence and PAN/VAT, and *Booking platform:
  YatraHyve*. There is no promo-code box. A storefront that isn't live shows *This site is not available*.
- **B2B2C bookings:** channel `B2B2C`, with `storefront_id` set and no `agency_id`.
  - Price: the agency's B2B pricing (rules, branch rules and commission) plus its own markup, folded into the
    price as a service charge. Distribution net rates and allotments stay with B2B sales.
  - Products: those the storefront sells that are also switched on for agencies. YatraHyve's coupons are refused.
  - Payment: the consumer gateways, methods and market rules; the gateway returns the customer to the storefront.
  - Ledger: when issued, the wallet gets the markup plus commission as *Storefront earnings* and YatraHyve's
    revenue is that much lower; the first approved refund takes it all back. No parent share. The ledger check
    repairs a missing reversal.
- **Customers per site:** accounts unique per site (the same email on YatraHyve and on each storefront), with
  sign-in, registration and password reset scoped to the site. Sessions are bound to their site, and bookings are
  reachable (session, guest access, lookup) only on theirs. No YatraHyve marketing consent from a storefront.
  Storefront customers are left out of Operations' customer list and campaign audiences.
- **Branding:** messages about a storefront booking or customer are queued with the storefront and rendered with
  the agency's name, colour, links and contact footer, plus the platform line; SMS add *(via YatraHyve)*. E-tickets
  and vouchers (flight, bus, eSIM, international, hotel, tour, rental, insurance) carry the agency's name and
  contact details with *Booked on YatraHyve, the booking platform … uses*. The booking page names the agency.
- **Operations → Storefronts:** list by status, detail with a header preview, colours, address and domain state,
  contact, products, pages, history and sales, the four decisions, and a sales CSV.
- **Translations:** 13 consumer-site, 56 Business portal and 17 API messages, with Nepali drafts.

**Database changes** — migration `0042_storefronts`:
- new tables `agency_storefronts` (unique agency, subdomain and custom domain), `storefront_logos`,
  `storefront_pages` (unique per slug) and `storefront_status_history`;
- `users.storefront_id`; the unique email is replaced by `users_email_storefront_uq` on (site, email);
- `bookings.storefront_id` (indexed); `bookings_channel_chk` allows `B2B2C` only with a storefront and no agency;
- `notification_outbox.storefront_id`.
- Existing customers, bookings and messages belong to YatraHyve's own site, as before.

**API changes**
- `/api`:
  - `GET /storefront`, `GET /storefront/pages/:slug`, `GET /storefront/logo/:id`;
  - `GET /storefronts/domain-check?domain=`.
  - Every consumer route is scoped to the storefront the host serves.
  - Booking views add `storefront {name, color, email, phone, website}` and `channel` can be `B2B2C`.
- `/api/b2b`:
  - `GET`/`PUT /storefront`, `POST /storefront/submit`;
  - `PUT`/`DELETE /storefront/logo`, `PUT`/`DELETE /storefront/pages/:slug`;
  - `POST /storefront/domain/verify`, `GET /storefront/sales`.
- `/api/admin`: `GET /storefronts`, `GET /storefronts/:id`, `POST /storefronts/:id/review`,
  `GET /storefronts/:id/sales` (JSON or `format=csv`).
- New permissions: staff `storefront.manage` (Operations and Agency managers) and agency `b2b.storefront.manage`
  (Agency Admin; not for sub-agents). New audit actions: `b2b.storefront.create/update/submit/logo/page/domain`,
  `storefront.approve/reject/suspend/reinstate`, `storefront.sales.export`.
- New setting: `STOREFRONT_BASE_DOMAIN` (default `localhost`).

**Tests** — full suite **729 tests in 72 files**, all passing (14 new).
- `test/integration/storefronts.test.ts` (14):
  - setup: reserved and malformed addresses, colours, address taken by another agency, sub-agent refused, logo
    checked by its bytes and served, pages;
  - not open before approval (`STOREFRONT_UNAVAILABLE`, YatraHyve's site unaffected, domain check 404);
  - review: send, ask for changes with a note, send again, approve, history and audit, 403 for staff without
    `storefront.manage`;
  - brand, products, pages and `meta` on the storefront's host, a bus search refused (not sold);
  - price = B2B price + 500 markup; YatraHyve's site keeps its price, and a storefront offer booked there is priced
    as YatraHyve's own sale;
  - coupons refused;
  - a B2B2C booking paid by the dev gateway, returned to the storefront, issued, the wallet credited 650 (markup
    500 + commission 150), the sales row and CSV;
  - branded outbox and email;
  - the booking not reachable on YatraHyve's site;
  - the refund taking the 650 back;
  - accounts per site (same email twice, passwords and sessions per site, no marketing consent, not in the
    Operations list);
  - own domain: TXT record refused then accepted, served and certificate check;
  - taking down and reopening;
  - permissions.
- Still passing: pricing, agency pricing, ledger, customer accounts, distribution, hierarchies, public API and
  `route-coverage.test.ts`.

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- Checked in a browser on a throwaway database:
  - Operations: the Storefronts list, the detail with the header preview, approving (Live, history);
  - Business portal: Your storefront (status, form with preview, pages, sales), saving a new tagline;
  - consumer site at `everest.localhost`: the agency's colours, name, tagline, only Flights and Buses, trust strip,
    footer with contact, pages, legal name and platform line; the About page; an unknown subdomain showing *This
    site is not available*;
  - the same search priced 7,580 on the storefront (B2B price) and 7,280 on YatraHyve's site.
- Found and fixed while testing:
  - a storefront quote didn't balance (the folded markup was missing from the service charges total);
  - a flaky check in `public-api.test.ts` (7.3): it took the API key's secret as the text after the last `_`, but
    the secret can contain `_`; it now strips the known prefix.

**Outstanding / notes**
- No preview before approval, and no re-review of edits made while live (Operations can take a storefront down).
- Pages are plain text. The server-rendered SEO head (nginx SSI from the CMS) is still YatraHyve's; the browser
  sets the agency's title after loading.
- Emails are sent from YatraHyve's address. Support requests go to YatraHyve's Operations team.
- Insurance has no agency markup, so storefront insurance sales earn commission only. No parent share on storefront
  earnings. The tax invoice stays YatraHyve's.
- Taking a storefront down applies at once on the API process that made the decision and within 30 seconds on
  others.
- The new Nepali texts are drafts for the same review as 7.1.

**External dependencies:** for production, wildcard DNS and a wildcard certificate for the storefront base domain,
and a TLS proxy that issues certificates on demand for agencies' own domains (see
[deployment.md](deployment.md#white-label-storefronts-76)).

**Next:** 7.7 — Corporate travel management.

## 7.7 — Corporate travel management

Details: [corporate-travel.md](corporate-travel.md). Decision: a company is an **agency row with
`account_type = 'CORPORATE'`**, so it reuses users, roles, the wallet with credit, the ledger, B2B booking for all
eight products, tax invoices and statements.

**Completed**
- **Company accounts:**
  - Operations creates one (Agencies → *New account* → *Company*), which then goes through the usual application
    and approval; or an agency adds a company client as a sub-account, approved at once.
  - Companies can't have sub-agents.
  - Agency-only permissions (pricing, own markup, sub-agents, storefront, distribution, API clients) are masked off
    for companies, and the company permissions for agencies.
  - New permissions `b2b.corporate.manage` and `b2b.trip.approve`.
  - New role *Travel Approver*, only for companies.
  - The portal's menu, badge and booking wording follow the account type.
- **Employees as travellers:** profile, department, cost centre, policy, and one identity document stored
  encrypted with the personal-data key. Only the last four characters are shown; a full view is audited. Keys
  rotate at start-up.
- **Travel policies:** products allowed, highest international cabin, highest hotel stars, price caps per traveller
  (hotels per room-night) and minimum days ahead. The first policy becomes the default; employees without their
  own policy follow it.
- **Set-up:** trip purposes (required by default), cost centres (optionally required), departments with an
  approver, default policy, payment terms and a multi-level approval chain.
- **Trips:**
  - Every company booking (all eight products) carries a `trip`: employees, cost centre, purpose and an optional
    reason. Booking forms show a *Trip and contact* section, and the chosen employees fill the passengers.
  - Each booking is checked against its travellers' policies. If it breaks a policy, it needs a reason, then
    approval at each level: the lead employee's department approver first, never the booker. A fallback to any
    approver avoids a dead end.
  - Payment waits for approval (409). A decline needs a note and cancels the unpaid booking.
  - Emails to approvers and the booker.
  - *Approvals* and *Trips* pages, and a trip panel on the booking page.
- **Reports:** trips, issued, spend (issued less refunds) and out-of-policy trips by employee, department, cost
  centre or purpose, with CSV. Trips with several employees are split evenly.
- **Monthly invoice:**
  - The hourly `corporate.invoices` task issues last month's invoice once per company: the month's issued bookings
    and processed refunds, with a cost-centre split. Months with nothing to bill are skipped.
  - Numbered `CI-YYYYMM-<code>`, due after the company's payment terms, emailed, with PDF and CSV.
  - Operations sees the company's employees, trips and invoices on its page and can issue a finished month on
    demand.
- **Translations:** 145 Business portal and 28 API messages, with Nepali drafts.

**Database changes** — migration `0043_corporate`:
- `agencies.account_type` (`AGENCY` | `CORPORATE`, checked);
- new tables `corporate_departments`, `corporate_cost_centres`, `corporate_policies`, `corporate_settings`,
  `corporate_employees`, `corporate_trips` (one per booking), `corporate_trip_decisions` and
  `corporate_invoices` (unique per company and month).

**API changes**
- `/api/b2b/corporate` (company accounts only):
  - `overview` and `settings`;
  - departments, cost centres, policies;
  - employees (`/:id/document` to reveal);
  - trips (`?status`, `?awaiting=me`), `/trips/:ref/reason` and `/trips/:ref/decision`;
  - `reports` (JSON or CSV);
  - invoices (JSON, PDF, CSV).
- Each product's `POST /api/b2b/<product>/bookings` takes `trip` (required for companies, refused for agencies).
  `POST /bookings/:ref/pay` answers 409 until the trip can be paid. The booking detail has `trip`. `/auth/me` has
  `agency.accountType`.
- `/api/admin/agencies`:
  - `POST /` takes `accountType`, and `GET /` takes `?type=`;
  - `GET /:id/corporate`, `POST /:id/corporate/invoices` and `GET /:id/corporate/invoices/:invoiceId/(pdf|csv)`.
- Sub-agent creation takes `accountType`.
- New notification events: `TRIP_APPROVAL_REQUESTED`, `TRIP_APPROVED`, `TRIP_DECLINED` and
  `CORPORATE_INVOICE_ISSUED`.
- New audit actions: `b2b.corporate.*` and `corporate.invoice.issue`.

**Tests** — full suite **742 tests in 73 files**, all passing (13 new).
- `test/integration/corporate.test.ts` (13):
  - company accounts from Operations and as an agency's client, and the permission mask;
  - roles only for companies;
  - policies (the default, refused deletion, unknown cap products), departments, cost centres and settings, with
    approver checks;
  - employees with encrypted documents, an audited reveal and policy counts;
  - trips required for companies and refused for agencies;
  - an in-policy trip paid and issued;
  - an out-of-policy trip held for a reason and two approval levels (the booker excluded, payment blocked until
    approved);
  - a decline with a note cancelling the booking;
  - reports by each grouping, with CSV;
  - the monthly invoice from the scheduler (an idle company client skipped) and from Operations, with lines,
    cost centres, the email, PDF and CSV;
  - access by other accounts.
- `languages.test.ts`: the Business portal is still fully translated.

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- Checked in a browser on a throwaway database:
  - Business portal as the company admin: the company menu, Employees, Travel policies, Company set-up;
  - a domestic flight booked for an employee on the same day and above the cap: *Reason needed* with both breaks
    listed and no pay panel;
  - the reason sent, *Waiting for level 1*;
  - as the Travel Approver: Approvals, then approved; Trips with the decision;
  - the pay panel back for the admin; Travel reports and Monthly invoices;
  - Operations: the *Company travel* panel and issuing a month's invoice with PDF and CSV links.
- Found and fixed while testing:
  - the default policy counted only employees assigned to it explicitly;
  - the scheduler would have emailed an empty invoice to every idle company each month;
  - agency wording on the booking pages and badge for companies.

**Outstanding / notes**
- An approval must come before the fare hold runs out; nothing extends a hold while a trip waits.
- B2B pricing rules and commission still apply to companies, as to agencies.
- The monthly invoice is a statement of the month's travel; each booking's tax invoice stays the VAT document.
- No CSV import of employees. *Last trip booked* is the booking date, not the travel date.
- Some dashboard and pricing wording is still agency wording.
- The new Nepali texts are drafts for the same review as 7.1.

**External dependencies:** none.

**Next:** 7.8 — Advanced analytics.

## 7.8 — Advanced analytics

Details: [analytics.md](analytics.md). Decision: funnel events are **recorded on the server from the API calls the
sites already make**, keyed by a random per-tab visit id. There is no tracking script, third party, cookie or
personal data. Money figures reuse the 3.2 per-booking facts, so margins agree with Reports.

**Completed**
- **First-party events:**
  - Stages: search (with the number of results), offer opened, checkout (traveller details), payment started and
    paid, for all eight products. *Saw results* and *abandoned* are derived.
  - Recorded on YatraHyve's site (`WEB`), agency storefronts (`B2B2C`) and the Business portal (`B2B`, with the
    agency).
  - The consumer site reports choosing a domestic flight with `POST /api/analytics/offer`, because the server sees
    nothing for that step.
- **Consent and privacy:**
  - The visit id lives in `sessionStorage` and is sent in `X-YatraHyve-Visit`.
  - No id is sent when the visitor has opted out (the new *Privacy choices* in the site and storefront footers) or
    the browser has Global Privacy Control or Do Not Track on.
  - The server also refuses `Sec-GPC: 1` and `DNT: 1`, and signed-in customers without marketing consent.
  - Stored: channel, stage, product, route codes, result count, amount, market and device class. Never a user,
    booking, IP or user agent.
  - Events are deleted after `ANALYTICS_RETENTION_DAYS` (default 395) by the daily `analytics.retention` task.
- **Funnels:** distinct visits per step and conversion, by product, channel and the 50 busiest routes, plus a daily
  series. Product and channel filters.
- **Supplier performance:**
  - API calls, failed share, response time p50 and p95, and failures by outcome, overall and per operation;
  - refusals (bookings that reached `FAILED` or `TICKETING_FAILED`);
  - confirmation time from payment to ticket (p50 and p90);
  - refund delay (p50 and p90), refunds waiting and the oldest one.
- **Margins** by product, supplier and agency. **Agency performance:** bookings, sold, GBV, net revenue, commission,
  cancellation and refund rates, portal searches → paid, and the last booking.
- **Saved and scheduled reports:**
  - A table, a relative period, filters, and an email schedule: daily, Monday or the 1st, at 06:00 NPT.
  - Recipients are limited to the owner's organisation (staff with `report.view`, or the agency's own users with
    `b2b.report.view`) and checked again at send time.
  - The 15-minute `analytics.saved-reports` task claims each due report once and queues the new `SCHEDULED_REPORT`
    email. The CSV is attached at delivery.
  - CSV download and *Email now*.
- **Operations → Analytics:** Funnel, Suppliers, Margins, Agencies and Saved reports tabs, with CSV for every table.
  The nav now has *Reports* and *Analytics*.
- **Business portal → Analytics** (agencies): its own funnel by product and route, earnings by product (commission
  + markup), and saved reports for its own users.
- **Translations:** 45 Business portal and 4 site messages, with Nepali drafts.

**Database changes** — migration `0044_analytics`:
- `analytics_events`: visit, channel, stage, product, route, results, amount, agency, storefront, market and device,
  with checks and indexes on time and on (agency, time);
- `saved_reports`: owner, creator, kind, window, filters, schedule, recipients, next and last run, status, and soft
  delete.

**API changes**
- `POST /api/analytics/offer` (always 204).
- `/api/admin/analytics`, `report.view`:
  - `funnel`, `suppliers`, `margins`, `agencies`;
  - `export?kind=` (audited);
  - `reports` CRUD, `/reports/:id/csv` and `/reports/:id/send` (audited `admin.saved_report.*`).
- `/api/b2b/analytics`, `b2b.report.view`: the agency's view, `export`, and `reports` (audited `b2b.analytics.export`
  and `b2b.saved_report.*`).
- The `collectFunnelEvents` middleware on `/api`. New env `ANALYTICS_RETENTION_DAYS`. New notification event
  `SCHEDULED_REPORT` with the new `staff` audience. New scheduler tasks `analytics.saved-reports` and
  `analytics.retention`.

**Tests** — full suite **754 tests in 74 files**, all passing (12 new).
- `test/integration/analytics.test.ts` (12):
  - a web visit from search to paid, with the route and nothing personal;
  - no events without a visit id, with GPC or DNT, or for a customer without marketing consent;
  - abandoned checkouts;
  - the Business portal channel, and an agency seeing only its own funnel and earnings;
  - retention;
  - supplier figures (calls, failures, p50/p95, refusals, confirmation and refund times) and CSV;
  - margins agreeing with `/api/admin/reports`;
  - access only with `report.view`;
  - next run times;
  - staff saved reports (validation, recipients limited to staff who can view reports, CSV);
  - the scheduled email with its CSV attachment, sent once;
  - agency saved reports (own users only, isolation).
- `languages.test.ts`: the site and Business portal are still fully translated.

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- Checked in a browser on a throwaway database with seeded events:
  - Operations → Analytics: every tab, filters, and a saved report created with a schedule and *Email now* (queued;
    no email provider in development);
  - Business portal → Analytics: the agency sees only its own figures, matching its row in Operations. A real flight
    search in the portal added one search;
  - the consumer site: *Privacy choices* turns measurement off (no visit id is created after that), and choosing a
    flight records the offer step. Database rows confirmed `WEB` and `B2B` events with no personal columns.
- Found and fixed while testing: *Privacy choices* rendered a block inside the footer's paragraph (React warning).

**Outstanding / notes**
- The funnel counts visits (per tab), not people. A visit that pays after the period ends counts as abandoned in
  it. Operations and `/api/v1` bookings aren't in the funnel; they are in margins and agency performance.
- Funnel queries scan the period's events. A daily roll-up will be needed at high volume.
- The privacy notice (CMS) should mention anonymous measurement and Privacy choices; that is content, not code.
- The development API on port 4000 hadn't started since the 7.6 work: its local PGlite database already had
  `agency_storefronts` but not the matching migration record. Fixed after 7.8 by correcting that record (see 7.9).
  Tests and throwaway databases were unaffected.
- The new Nepali texts are drafts for the same review as 7.1. The API catalogue stays partly translated (55%).

**External dependencies:** none. Scheduled reports need the email channel configured, as any other email.

**Next:** 7.9 — Step 7 acceptance.

## 7.9 — Step 7 acceptance

**Completed**
- **Step 7 acceptance test** (`step7-acceptance.test.ts`, 10 tests), end to end over HTTP in one story around one
  agency network, on the Buddha Air stub, the test payment gateway and an own tour created in Operations:
  - **Parties:** Himalaya Network (P), a top-level agency; Makalu Travels (Q), another agency; Annapurna Hydro (C),
    a company account with a booker, a travel manager and two Travel Approvers; staff with different roles; and a
    webhook receiver.
  - **Languages (7.1):** a customer books in Nepali; the booking keeps `ne`, the confirmation subject is in
    Devanagari, a validation error comes back in Nepali, and an agency user changes their own language and back.
  - **Markets (7.2):** Finance's USD rate is published; India is switched on with eSewa only; a booking from India
    records its market and offers only eSewa (the test gateway is refused).
  - **Hierarchies (7.5):** a two-level agency group; P creates sub-agent A and allows it sub-agents; A's own
    sub-agent can't have any; P's branch markup applies to A's sale, paid from the float P allocated; P's branch
    report shows A, and A's doesn't show P.
  - **Public API (7.3):** P's live client books and pays over `/api/v1` (logged, PDF e-ticket); signed
    `booking.confirmed` and `booking.cancelled` webhooks arrive and their signatures verify.
  - **Distribution (7.4):** an agreement made by one manager is refused activation by the same person and activated
    by another; P's API quote for YatraHyve's tour is the net rate plus 12% with no commission, Q's price differs;
    the booking records its agreement and the wallet moves by exactly the price.
  - **Storefront (7.6):** unavailable before review; submitted, approved; a customer books on its host and pays
    the agency's price; P's wallet is credited markup + commission, shown as credited in its storefront sales.
  - **Corporate (7.7):** policy, department, cost centre, two approval levels and an employee; an in-policy trip is
    paid at once; an out-of-policy trip can't be paid, needs a reason, refuses the level-2 approver first, then
    passes both levels and is paid; a declined trip needs a note and cancels its booking; the cost-centre report
    counts 3 trips, 2 issued, 2 out of policy.
  - **Analytics (7.8):** the funnel by channel (web, storefront, portal) and route; margins agree with Reports; each
    agency sees only its own funnel and earnings; a daily saved report emails a CSV once; an agency report can't go
    to an outside address.
  - **Isolation:** another agency gets 404 on P's, A's and C's bookings and documents; Q's API key gets 404 on P's
    API bookings and its list holds only its own; Q can't see P's client calls or deliveries; P's key can't reach A's
    or C's bookings; A can't open P's booking; the storefront booking is 404 on the main site and to Q; P gets 404 on
    the company pages; the company can't open developers or change a storefront; saved reports and their CSVs don't
    cross agencies; another browser can't open a web booking.
  - **Books:** the ledger check passes, and every issued booking is TICKETED with one tax invoice.
- **Regression of Steps 2–6:** the full suite (all earlier acceptance tests and isolation tests included).
- **Mobile and accessibility pass** at 375 px in the browser pane, on a throwaway database seeded by running the
  acceptance story against it. The same scripted checks as 6.8: overflow, unlabelled fields, nameless buttons and
  links, heading order with one `h1`, duplicate ids, missing alt text, targets under 24 px. Pages:
  - **Operations:** Markets, Exchange rates, Agency groups, API clients, Distribution, Storefronts, every Analytics
    tab, Agencies, the agency page for a parent, a sub-agent and a company (Hierarchy, Branch, Company travel), and
    the create dialogs.
  - **Business portal, as an agency** (in English and Nepali): dashboard, Developers, Your storefront,
    Distribution, Sub-agents and a sub-agent, Your branch, Analytics, Your pricing, Commissions, Wallet.
  - **Business portal, as a company** (in English and Nepali): Approvals, Trips, Employees, Travel policies,
    Company set-up, Travel reports, Monthly invoices.
  - **Consumer site:** home in English and Nepali, the menu, the country and currency picker, Privacy choices,
    and the Himalaya storefront (home, Nepali, sign-in, register).

  **Fixed:**
  - Operations → Distribution, new agreement: on a phone the margin fields took the whole row and the product names
    shrank to nothing.
  - Consumer site and storefronts: on a phone *Privacy choices* opened partly off screen (it now sits at the bottom
    of the screen); the footer's legal links and that button were 16 px targets on wrapping lines.
  - Business portal, in Nepali: booking statuses (sent by the API in English), the dashboard's figures and stages,
    the wallet statement summary, commission states, sub-agent figures and funds choices, customer details, booking
    details (rental driver, cancellation quote), Pricing's route names and the storefront's product names were in
    English. The consumer site's booking page showed its status in English too. They are now translated, and the
    catalogue check includes every product's status labels and the offering names, so a missing one fails the tests.
  - Business portal: Analytics opened for a company account by its address (the menu already hid it).
  - Checkbox rows under 24 px: Markets' currencies (now one label per chip), Company set-up, Employees, a sub-agent's
    permissions and the storefront's page toggles; the Operations breadcrumb links.
- **Go-live checklist per capability:** [step7-go-live.md](step7-go-live.md), linked from
  [deployment.md](deployment.md). It covers the common steps (keys, jobs, email, migrations, staging run,
  permissions), then languages, markets, the public API and webhooks, distribution, hierarchies, storefronts,
  corporate travel and analytics.
- The development API on port 4000 starts again: its local database had the 7.6 table without the matching
  migration record. The record was corrected by hand (after a backup); nothing in the repository changed.

**Database changes:** none.

**API changes:** none. The API still sends `statusLabel` in English; the sites translate it.

**Tests** — full suite **764 tests in 75 files**, all passing (10 new).
- `test/integration/step7-acceptance.test.ts` (10), as above.
- `languages.test.ts` now also covers the status labels and offering names (through `scripts/i18n/extract.ts`).

**Checks**
- `npm run typecheck` and `npm run build` pass for every app.
- `scripts/i18n/extract.ts`: consumer site 1448/1448, Business portal 1513/1513.
- The browser pass used a throwaway database and generated logins for it only; both were deleted afterwards.

**Outstanding / notes**
- Everything in [step7-go-live.md](step7-go-live.md) is configuration, agreements or review, not code: Nepali
  translator review, market rates and legal pages, storefront DNS and certificates, distribution and company
  agreements, the privacy notice.
- The new Nepali texts (here and in 7.2–7.8) are drafts for the 7.1 review.
- The browser pane has no Nepali date data, so dates showed in English there; desktop browsers have it. Worth a
  check on the phones customers use.
- `/api/b2b/analytics` answers a company account with its own (empty) figures; only the page is hidden from it.
- As in 6.8, the scripted check doesn't replace a screen-reader run or a colour-contrast audit before launch.

**External dependencies:** none new. The checklist names what each capability needs from outside (a Nepali
reviewer, DNS and certificates, agreements, an acquirer for charging in other currencies).

**Step 7 complete.** Against the plan:
- languages: English and Nepali on the consumer site, the Business portal, emails and SMS (7.1);
- markets and display currencies, with payment methods per market (7.2);
- the public booking API with keys, sandbox, idempotency and signed webhooks (7.3);
- distribution of YatraHyve's own tours and rental fleets at net rates (7.4);
- deeper agency hierarchies with branch pricing, templates, reports and moves (7.5);
- white-label storefronts with B2B2C bookings (7.6);
- corporate travel with policies, approvals, reports and monthly invoices (7.7);
- analytics: funnel, suppliers, margins, agency performance and scheduled reports (7.8);
- the acceptance test, accessibility pass and go-live checklist (7.9).

**Next:** none planned. Steps 1–7 of the roadmap ([step-0-assessment.md](step-0-assessment.md)) are complete. What
remains before launch is outside the code: the go-live lists in [deployment.md](deployment.md),
[supplier-activation.md](supplier-activation.md) and [step7-go-live.md](step7-go-live.md).

## After Step 7 — Buddha Air sandbox and consumer search polish (2026-12-08)

- **Buddha Air:** the adapter follows the responses observed in the UAT sandbox
  ([analysis](buddha-air-api-analysis.md)). One test ticket was issued there. USD fares for foreign nationals are
  shown but not bookable. Sector names are stored in title case.
- **Consumer site:** consistent search fields across flights, hotels, car with driver and the country and currency
  dialog; every airport listed; international results laid out like domestic ones; header restyled and aligned
  with page content; Buddha Air logo on flight results.
- **Development:** a sample USD rate on the embedded database ([products-and-fx.md](products-and-fx.md)).

**Still open:** the Buddha Air agency ID (still a placeholder) and their confirmation of cancellation charge periods
and balance deduction; booking and payment of USD fares (international gateways); a full website booking through to
e-ticket against the sandbox; review of the new Nepali strings.

