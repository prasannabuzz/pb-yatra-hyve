# Step 6 go-live checklist

What has to happen before each Step 6 product sells real travel. The code is built and tested end to end
(`apps/api/test/integration/step6-acceptance.test.ts`), but each product runs on a test supplier or YatraHyve's own
inventory until it is activated. Test suppliers never run in production.

This page is the checklist to tick. [supplier-activation.md](supplier-activation.md) has the detail for each product:
env vars, sandbox scenarios and what isn't built. Do [Step 1](step1-go-live.md) first.

## For every product

- [ ] **Migrations** 0030–0036 have run.
- [ ] **Agreement** signed with the supplier or partners, with any licence needed, and its terms recorded in
      Operations → Suppliers.
- [ ] **Credentials** entered, sandbox first, then production.
- [ ] **Pricing** rules and agency commission published for the product, on both channels.
- [ ] **Sandbox run** on the consumer site and the Business portal: search, quote, book, pay, document, cancel and
      refund, then invoices, commission, reports, masked `api_transactions` and the ledger check.
- [ ] **Failures** forced: a timeout at booking is looked up rather than ordered twice, and a refusal is refunded.
- [ ] **Switch over:** test supplier off (`*_MOCK_ENABLED=false`), live supplier on, then the product switched on per
      channel in Operations → Products.
- [ ] **Content.** Terms and cancellation wording for the product are published.

## Exchange rates and foreign suppliers (6.1)

See [products-and-fx.md](products-and-fx.md).

- [ ] Each foreign supplier has its settlement currency set.
- [ ] Finance has set rates with a buffer (maker-checker), and someone owns keeping them current. They are entered by
      hand, and quotes fail when a rate is missing or expired.
- [ ] How foreign suppliers are paid under Nepal Rastra Bank rules is confirmed.

## Travel eSIM (6.2)

See [esim.md](esim.md).

- [ ] Airalo partner account, and its [sandbox checklist](esim.md#before-switching-airalo-on-sandbox-checklist)
      passed. Nothing has been sent to Airalo yet.
- [ ] `AIRALO_ENABLED=true` with `AIRALO_MODE=production` and production credentials.
- [ ] Someone handles delivery problems before `ESIM_AUTO_REFUND_HOURS` (default 24), and Finance approves the
      refunds.

## International flights (6.3)

See [international-flights.md](international-flights.md). No live adapter yet.

- [ ] Provider chosen (aggregator or GDS), with ticketing authority and billing arranged.
- [ ] Adapter built and its [live checklist](international-flights.md#connecting-a-live-supplier-checklist) passed.
- [ ] Flight pricing rules are scoped by supplier, so domestic rules don't apply to international bookings by
      accident.
- [ ] Support can handle what isn't built: infants, seats and bags, changes and schedule notices.

## Hotels (6.4)

See [hotels.md](hotels.md). No live adapter yet.

- [ ] Bedbank or channel manager chosen, with deposit or credit terms.
- [ ] Adapter built and its [live checklist](hotels.md#live-adapter-checklist) passed.
- [ ] The supplier's image host is in the consumer site's and portal's CSP `img-src`.
- [ ] Support knows there are no travel reminders for stays, and changes go through them.

## Tours and activities (6.5)

See [tours.md](tours.md).

- [ ] Written agreement with each partner operator: price, cancellation terms and who confirms.
- [ ] Real packages and departures entered in Operations → Tours, with CMS content and a menu link to `/tours`.
      `TOURS_ENABLED` is on.
- [ ] One real package booked on both channels, with voucher, manifest and cancellation checked.
- [ ] Finance settles operators by hand and keeps its own record: they aren't payables in the ledger.

## Travel insurance (6.6)

See [insurance.md](insurance.md). **Stays off** until YatraHyve may sell insurance.

- [ ] Authorisation obtained (an insurer's agency agreement or the Nepal Insurance Authority's permission).
- [ ] Insurer adapter, or a manual issue process, built and tested, with the insurer's wording and certificates.
- [ ] Product switched on in Operations → Products with a note naming the authorisation.

## Vehicle rentals (6.7)

See [rentals.md](rentals.md).

- [ ] Agreement with each partner: rates, hours, cancellation terms and payment.
- [ ] Real partners and fleets entered in Operations → Vehicle rentals. `RENTALS_ENABLED` is on.
- [ ] Named staff watch the manifest and record each driver. SMS has no provider, so check the customer gets the
      email.
- [ ] A transfer and a day hire booked on both channels, a driver assigned, and cancellation checked.
- [ ] Finance settles partners by hand.
