# Markets and display currencies (7.2)

A **market** is a country the consumer site serves. It decides five things for a visitor:

- the site's default language;
- the currencies prices may be shown in;
- the payment methods offered;
- the phone number format;
- the legal pages (terms, privacy, refunds).

**Every charge stays in Nepali rupees.** Another currency is only an approximate guide shown next to the rupee
price. Charging in a foreign currency has not been built (see the end of this page).

## Setting markets up

Operations → **Markets** (`market.manage`, held by Operations managers). Each market has:

| Field | Notes |
| --- | --- |
| Code | ISO 3166 two-letter code. It can't be changed once the market exists |
| Name | As shown on the site |
| Offered to visitors | Only active markets appear on the site |
| Default market | Exactly one market. It is always active. It is used for visitors who haven't chosen a country and for every agency booking. Making another market the default moves the flag |
| Default language | The site switches to it when a visitor chooses the country, if the site offers that language (see [languages.md](languages.md)) |
| Display currencies | NPR and Finance's currencies. The first is the market's default. A currency without a current rate is shown in rupees only, and the list marks it "no rate" |
| Payment methods | "All live methods", or a list of consumer gateways. Agency-only methods (wallet, credit) can't be chosen |
| Phone code and example | The example is the placeholder of every phone field on the site |
| Legal pages | Site paths for terms, privacy and refunds. They replace the standard links in the footer and on the help page |
| Order | The order in the country list |

Edits are checked against the copy the editor started from: a stale edit is refused (409). Every create and
edit is audited (`market.create`, `market.update`), with the fields that changed.

Seeded markets:

- **Nepal**: active and the default, with NPR and USD.
- **India, United States, United Kingdom, Australia and China**: ready but off. Operations switches one on
  when it's wanted, after checking its currencies have a rate and its legal pages exist.

## Display rates

The site converts with **Finance's exchange rates** (Operations → Exchange rates), **without the supplier
buffer**. The buffer protects supplier costs; a shopper's guide should be the plain rate.

- Only rates in force are used. A rate past its maximum age is left out, and that currency falls back to rupees.
- Amounts of 100 or more are rounded to whole units; smaller amounts keep two decimals.
- The amount is marked "≈", and screen readers hear "about …".
- On the payment page, a note says the charge is in NPR, gives the rate's date, and warns that the visitor's
  bank or wallet may convert at a different rate.

## How the site and API use the market

- The visitor's market and currency are kept in their browser (`yh.market`, `yh.currency`), chosen with the
  globe button in the header, the mobile menu or the footer. The button appears only when there is a choice.
- Each API request carries `X-YatraHyve-Market`. An unknown or inactive market counts as the default.
- **A booking records its market** (`bookings.market`). Agency bookings always record the default market.
- **Payment methods follow the booking's market.** The checkout lists only that market's methods. A payment
  started with any other method is refused (`PAYMENT_GATEWAY_NOT_CONFIGURED`, 503). The site's footer list
  (`/api/meta`) is filtered the same way.
- Operations sees the market on a consumer booking.

The **Business portal** has no markets. Each agency user can pick a display currency in the account menu,
kept in that browser (`yhb.currency`). It adds an approximate amount beside "Customer pays" while booking.

## API

| Endpoint | Access | Notes |
| --- | --- | --- |
| `GET /api/markets` | Public | Active markets, the default market, and the display rates in force. Cached for 60 s |
| `GET /api/admin/markets` | `market.manage` | Every market, with who changed it last and which currencies have no rate |
| `POST /api/admin/markets` | `market.manage` | Create (409 if the code exists) |
| `PUT /api/admin/markets/:code` | `market.manage` | Update, with `expectedUpdatedAt` |

## Not built

- **Charging in a foreign currency.** It needs an international card acquirer able to settle foreign currency
  into Nepal, and Nepal Rastra Bank's rules for it. When that's agreed, a charge currency would be added to the
  quote, payment, invoice and refund, with the ledger staying in rupees and the exchange difference recorded.
- **Address formats.** No consumer form collects a postal address, so nothing uses one yet.
- **Market and currency names** are shown in English on the Nepali site, except names already in the catalogue.
- **The payment logos in the footer** are images edited in the CMS, so they aren't filtered by market. The list
  of method names from `/api/meta` is.
