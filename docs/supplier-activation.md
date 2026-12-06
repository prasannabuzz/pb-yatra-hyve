# Supplier activation checklist (Step 6)

What has to happen before each Step 6 product sells real travel. Today every new product runs on a **test
supplier** (no real eSIMs, tickets, rooms, policies or vehicles) except **tours** and **rentals**, whose own
inventory is real once Operations enters real packages and partners. Nothing here is switched on by code: each
step is an agreement, a credential, a sandbox run or a switch in Operations.

Domestic flights, buses and payment gateways have their own list in [deployment.md](deployment.md).

## For every product

Do these for each product in addition to its own list below.

1. **Agreement.** A signed agreement with the supplier, plus any licence or authorisation YatraHyve needs to sell
   the product. Record the commission and settlement terms in Operations → Suppliers. See
   [supplier-management.md](supplier-management.md).
2. **Credentials.** Enter sandbox credentials first, then production ones, in Operations → Suppliers. They are
   stored encrypted with `SUPPLIER_CREDENTIALS_KEY`, which production requires. Env vars also work.
3. **Currency.** If the supplier prices or bills in a foreign currency:
   - set its **settlement currency** on the supplier;
   - have Finance set an exchange rate with a buffer (maker-checker; see [products-and-fx.md](products-and-fx.md)).

   Quotes fail with `FX_RATE_UNAVAILABLE` while the rate is missing or expired.
4. **Pricing.** Publish markup and service-fee rules for the product on both channels (B2C, B2B), scoped to the
   supplier where needed. Set the agencies' commission for B2B. Check the commission against the supplier
   agreement's cap.
5. **Sandbox run.** In the supplier's sandbox, run the product's own scenarios (below) on both the consumer site
   and the Business portal: search, quote, book, pay, document, cancel and refund. Then check:
   - the booking reaches the right status;
   - its tax invoice and credit note;
   - the agency's commission and its reversal;
   - Operations' and the agency's reports;
   - `api_transactions` is masked (passports, dates of birth, contact details);
   - the ledger check passes (Finance → Ledger).
6. **Failures.** Force a timeout at the booking step and check the job looks the order up instead of ordering
   twice. Then force a refusal and check that the customer is told and refunded.
7. **Switch over.**
   - Turn the test supplier off (`*_MOCK_ENABLED=false`). Production never enables test suppliers and refuses
     the development payment gateway, so neither can run there by accident.
   - Turn the live supplier on.
   - Turn the product on per channel in Operations → Products. Insurance needs a note naming the authorisation.
8. **Regression.** Run `npm test` (including `step6-acceptance.test.ts`) on the release.

## Travel eSIM (Airalo)

The adapter is built (`integrations/esim/airalo/`). The steps below are taken from
[esim.md](esim.md#before-switching-airalo-on-sandbox-checklist).

| | |
| --- | --- |
| Agreement | Airalo partner account. Airalo bills us in USD (settlement currency USD, Finance's USD rate) |
| Env | `AIRALO_ENABLED`, `AIRALO_MODE` (`sandbox` / `production`), `AIRALO_BASE_URL`, `AIRALO_CLIENT_ID`, `AIRALO_CLIENT_SECRET`, `AIRALO_TIMEOUT_MS`, `AIRALO_ORDER_TIMEOUT_MS`; then `ESIM_MOCK_ENABLED=false` |
| Sandbox checks | 1. **Sync now** and compare packages and prices with the partner dashboard; check `droppedItems`.<br>2. Confirm Airalo accepts a JSON order body. Its docs show multipart.<br>3. Place one order: our reference must appear as its description, and `lookupOrder` must find it.<br>4. Check the instructions and usage endpoints.<br>5. Run the order-timeout lookup check. |
| Production | Production credentials with `AIRALO_MODE=production`. Production refuses sandbox credentials. |
| Not used yet | Asynchronous orders and webhooks, top-ups |

## International flights

The offer-and-order contract and the test supplier (`mock-intl-air`) are built. **No live adapter yet.** It waits for
a provider (an NDC aggregator or a GDS).

| | |
| --- | --- |
| Agreement | Provider contract, and how they bill us (deposit, card or BSP). The ticketing authority is usually through the provider. |
| Build | An adapter under `integrations/flights-intl/<provider>/` behind the contract, and a `SUPPLIER_DEFINITIONS` entry (`contract: 'intl-flight'`) with its env credentials |
| Sandbox checks | One-way and return trips, connections, child fares, a price change at order, hold expiry, a ticketing timeout followed by lookup, void, refund after void, and a non-refundable fare. See [international-flights.md](international-flights.md#connecting-a-live-supplier-checklist). |
| Switch over | `INTL_FLIGHTS_MOCK_ENABLED=false`, the provider on, then the "International flights" product switch |
| Not built | Infants, seats and extra bags, changes after ticketing (handled by support), schedule-change notices, multi-city trips |

## Hotels

The rate-check-and-book contract and the test supplier (`mock-hotels`) are built. **No live adapter yet.** It
waits for a bedbank (such as Hotelbeds, WebBeds or RateHawk) or a channel manager for Nepali hotels.

| | |
| --- | --- |
| Agreement | Supplier contract: a prepaid deposit or a credit line, and invoice reconciliation in Finance |
| Build | An `IHotelSupplier` adapter and its definition (`productType: 'HOTEL'`), off by default |
| Sandbox checks | Destination code mapping, boards, room names, and cancellation policies converted to dated charges. Check rate-key expiry, then `checkRate` before booking, then `findBooking` by our reference. Confirm the supplier accepts a booking after our payment, or add a hold step. See [hotels.md](hotels.md#live-adapter-checklist). |
| Content | Add the supplier's image host to the consumer site's and the portal's CSP `img-src` |
| Switch over | `HOTELS_MOCK_ENABLED=false`, the supplier on, then the "Hotels" product switch |

## Tours and activities (own inventory)

No outside API: YatraHyve's own packages and departures, run by its own team or a partner operator.

| | |
| --- | --- |
| Agreement | A written agreement with each partner operator: price, cancellation terms, and who confirms |
| Data | Packages and departures entered in Operations → Tours, with page content in the CMS. Production never creates the sample packages (`TOURS_SAMPLE_DATA`), and they are marked "(sample)" everywhere else. |
| Checks | Publish one real package and book it on both channels. Check the voucher, the manifest, and a cancellation inside and outside the free days. |
| Settlement | What is owed to partner operators is settled manually. Per-operator payables are not in the ledger yet. |
| Not built | On-request confirmation by the operator, and moving a booking to another departure (handled by support) |

## Travel insurance

The insurer contract and the test insurer (`mock-insurance`) are built. **Off by default**: the product stays off
until YatraHyve may sell insurance.

| | |
| --- | --- |
| Authorisation | The insurer's agency agreement, or whatever authorisation Nepal's insurance regulator requires to sell or refer policies. Name it in the note when switching the product on. |
| Build | An adapter behind the insurer contract. If the insurer has no API, use a manual issue queue. |
| Sandbox checks | Quote with ages and countries, the price with options, the declaration, then issue. Check the policy number and certificate links, cancellation within the free look and after it, and an issue timeout followed by lookup. |
| Pricing | Agency commission is capped at our margin. Check the insurer's commission against it. |
| Content | Wording and certificate links from the insurer. The test insurer has none. |
| Switch over | `INSURANCE_MOCK_ENABLED=false`, the insurer on, then Operations → Products → Insurance on with the authorisation note |
| Not built | Annual multi-trip, family pricing, cover for pre-existing conditions, claims (handled by the insurer directly) |

## Vehicle rentals with a driver

Partners without an API are managed in Operations (`yatrahyve-rentals`, real inventory). A partner with its own
system needs its own adapter behind the rental contract. The test supplier is `mock-rental`.

| | |
| --- | --- |
| Agreement | Per partner: rates (day rate with km included, extra km, per-km transfer, minimum fare, night allowance), driving hours, cancellation terms, and how they're paid |
| Data | Partners and fleets entered in Operations → Vehicle rentals → Partners and fleets. Production never creates the sample partners (`RENTALS_SAMPLE_DATA`). |
| Operations | A person watches the manifest and records each driver (name, phone, plate). The customer is told when a driver is recorded. |
| Checks | Book a transfer and a hire by the day on both channels. Check the voucher, assign a driver, and cancel inside and outside the free hours. |
| Switch over | `RENTAL_MOCK_ENABLED=false`, real partners active, then the "Vehicle rentals" product switch |
| Settlement | Partner payables are settled manually |
