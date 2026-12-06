# Travel insurance (6.6)

Customers and agencies buy single-trip travel insurance for residents of Nepal. The insurer quotes plans for a
trip (the countries visited, the first and last day, and each traveller's age). The customer chooses a plan and
any extra cover, names the travellers and pays. The insurer then issues the policy, and the policy schedule is
emailed as a PDF. During the free-look period, before the trip starts, a policy can be cancelled for a full
refund of the premium. Insurance is sold on its own (`/insurance`) and as an add-on to an international flight
or a tour, prefilled from that booking.

**Status: switched off, test insurer only.**
- **Switched off.** INSURANCE is built, but its product switch is **off by default** on both channels until it
  is confirmed that YatraHyve may sell insurance: an insurer's agency agreement, or the Nepal Insurance
  Authority's permission. Switching it on in Operations → Products needs a note of at least 10 characters
  naming that authorisation. The note goes in the audit trail (`product.switch`).
- **Test insurer only.** The only insurer is the **test insurer** `mock-insurance` ("Test Insurer (not a real
  insurer)"). It is never enabled in production, and `INSURANCE_MOCK_ENABLED=false` turns it off elsewhere.
- **Marked as a test.** Its plans and policies are marked as a test on the quote, at checkout, on the booking
  page ("Test insurer · not a real policy"), in Operations and on the policy schedule.
- **No live insurer yet.** A real insurer is added as a new adapter on the same contract, once one is chosen.

## Data

| Table | What it holds |
| --- | --- |
| `insurance_offers` | One row per quoted plan: supplier, channel and agency, the trip asked for, zone, the insurer's plan (premiums per traveller, options, covers, quote key), pricing basis, FX snapshot, expiry. A booking names its offer by id. |
| `booking_insurance` | One per booking: insurer and plan (code, name, tier), zone, countries, start and end dates, days, quote key, chosen options, covers, excess, premiums, free-look days, wording link, supplier currency and total, test flag, the linked flight or tour booking, policy number (unique per insurer), certificate link, issued at, free-look end date, cancellation reference, insurer refund, cancelled at. |

The travellers are booking passengers with their date of birth. Their passports, required outside Nepal, are
stored encrypted, like international flights.

## Insurer contract

`IInsuranceSupplier` (`apps/api/src/integrations/insurance/types.ts`) is registered in `InsuranceRegistry` and
loaded through `SupplierManager` (`of('INSURANCE')`).

| Method | Does |
| --- | --- |
| `quote(trip)` | The zone and the plans for these travellers. Plans an age stops are listed as *not offered*, with the reason. |
| `checkQuote(plan, options)` | Rechecks the premium just before booking. |
| `issue(request)` | Issues the policy under our booking reference: ISSUED, PENDING (the insurer refers it), PRICE_CHANGED or FAILED. |
| `getPolicy` / `findPolicy(reference)` | Look a policy up by its number, or by our reference after an unclear answer. |
| `quoteCancellation` / `cancel` | The refund during the free look, and the cancellation itself. |

Capabilities: `policyLookup` and `cancellation`.

**The test insurer** has three plans:

| Plan | Ages up to | Cover |
| --- | --- | --- |
| Test Essential | 85 | Medical cover and the basics |
| Test Standard | 80 | Adds trip cancellation, delays and baggage |
| Test Premium | 75 | Highest limits, no excess |

How it quotes and issues:
- **Premiums** are in rupees, by zone, days and age band.
- **Cover limits** are in US dollars, or in rupees within Nepal.
- **Zones** come from the countries visited: NEPAL, ASIA, WORLDWIDE_EXCL_US or WORLDWIDE.
- **Options:** *Trekking and adventure sports* is always offered. *Helicopter rescue* is offered in the Nepal
  and Asia zones only.
- **References:** policy numbers are `TP-########` and cancellation references `PCX-…`.
- **Free look:** 15 days.

Tests can inject faults: a quote error, a premium rise, an issue TIMEOUT, PENDING or FAILED, and a refused
cancellation.

## Flow

1. **Quote**: `POST /api/insurance/quote`.
   - **Limits:** up to 5 countries; start from today to 365 days ahead; at most 180 days; 1–9 travellers aged
     0–85.
   - **What comes back:** the plans, priced in rupees for every traveller.
   - **Offer expiry:** each offer lasts `SEARCH_OFFER_TTL_MINUTES` (or less if the insurer says so). After
     that, booking answers `OFFER_EXPIRED`.
2. **Options**: `POST /api/insurance/offers/:id/price` gives the price with the chosen options.
3. **Book**: `POST /api/insurance/bookings` (idempotent).
   - **The request:** the offer, the options, the travellers (title, names, date of birth, nationality, a
     passport outside Nepal valid past the last day), the declaration (`true`), the contact, an optional coupon
     and an optional `linkedReference`.
   - **Ages:** each traveller's age on the first day must equal the age quoted, in the same order.
   - **Duplicates:** a second policy for the same contact and dates is refused (`CONFLICT`).
   - **Premium check:** the premium is rechecked with the insurer. If it changed, the answer is `FARE_CHANGED`
     with the new total; booking again takes it.
   - **Result:** the booking is **Awaiting payment** (`PASSENGER_DETAILS_SUBMITTED`) for
     `INSURANCE_PAYMENT_MINUTES` (30), then expires.
4. **Pay → issue** (the same confirm-on-payment lifecycle as hotels).
   - **Issued:** the policy number becomes the booking's PNR, and the booking is **TICKETED** ("Policy
     issued"). The POLICY_ISSUED email goes out with the policy schedule attached
     (`YatraHyve-Insurance-<ref>.pdf`); the SMS template is off.
   - **Unclear answer (timeout):** the policy is looked up by our reference before trying again, so it is never
     issued twice.
   - **Referral (PENDING):** waits for reconciliation.
   - **Refusal:** goes to TICKETING_FAILED, for Operations to retry or refund.

**Add-on.**
- **Where it shows:** an international flight or tour booking page shows "Add travel insurance for this trip".
  It is hidden while insurance is off, and once the trip has started.
- **Prefill:** `GET /api/insurance/trip/:ref` returns:
  - the countries: the tour's country, or the flight's destination countries other than Nepal;
  - the dates;
  - the travellers' names, with dates of birth and ages where known;
  - any policies already bought for it.
- **Linking:** the policy is a separate booking, paid separately. It is linked back through `linkedReference`,
  and shows "For your trip: …".
- **Who can link:** the caller must be able to see the trip. On the portal, it must be the same agency's
  booking.

## Pricing

Each traveller's premium, plus the chosen options, is priced through the pricing rules as product INSURANCE,
with the zone as the destination. This is the same per-unit pricing as bus seats.

- **Agency markup:** none on insurance. The customer pays the premium as quoted.
- **Agency commission:** agencies still earn commission rules, capped at our margin as everywhere.
- **Coupons:** they work (`insurance: { offerId, options }` in the coupon check).

## Cancellation

| When | Result |
| --- | --- |
| Not paid yet | Cancels with nothing to refund |
| Issued, within the free look (15 days from issue, and only until the day before cover starts) | Full premium refunded; our service fee is kept |
| After that, or once cover has started | Can't be cancelled (`NONE`) |
| The insurer refuses | 422; the policy stays in force |

The free-look end date is stored at issue and shown on the booking.

## Screens

- **Consumer:**
  - an **Insurance** tab on the homepage;
  - `/insurance`: countries, dates and ages, then the plans side by side (key covers, excess, options, price);
  - `/insurance/checkout`: extra cover with a live price, travellers (passports outside Nepal), contact,
    declaration, promo code;
  - the booking page: Plan / Payment / Policy, "Policy issued" with the policy number and the schedule, the
    policy panel (period, travellers, covers, options, links, free-look terms), and "Cancel this policy" with
    the "Insurer charge";
  - My bookings;
  - the add-on card on international flight and tour bookings.
- **Business portal:**
  - Book → Travel insurance: trip, plan with commission, extra cover, travellers and customer, declaration,
    review, wallet payment. `?for=REF` prefills from one of the agency's bookings and links the policy.
  - The booking detail shows the insurance panel and "Policy schedule (PDF)".
  - International flight and tour bookings show "Add travel insurance for this trip".
- **Operations:**
  - the Travel insurance panel on the booking page: plan, insurer, zone, period, policy, issue date, free-look
    end, options, linked booking, travellers, covers;
  - "Retry policy issue (lookup first)" on TICKETING_FAILED;
  - lists and the dashboard show "Plan insurance, Zone";
  - Products shows that insurance is off until authorised, and asks for the authorisation when it is switched
    on.

## Config

| Variable | Default | Meaning |
| --- | --- | --- |
| `INSURANCE_MOCK_ENABLED` | true | The test insurer (never in production) |
| `INSURANCE_PAYMENT_MINUTES` | 30 | How long an unpaid policy waits for payment |

## Privacy

- **Passports:** encrypted at rest. Only the last four characters are shown.
- **Insurer log:** names, dates of birth, passports and contact details are masked in the insurer log.

## Outstanding

- **No live insurer:** a real one needs an agreement and its API (or a manual issue queue if it has none).
- **Separate payment:** the add-on is a separate payment. Bundling it into the flight or tour payment is not
  built.
- **Narrow cover:** single-trip, residents of Nepal only. Annual multi-trip, family pricing, pre-existing
  conditions cover and claims handling are not built; claims go to the insurer directly.
- **Self-service changes:** changing dates or travellers on an issued policy goes through support.
- **Wordings:** the test insurer publishes no wording or certificate links. A real insurer's links show on the
  booking when it provides them.
