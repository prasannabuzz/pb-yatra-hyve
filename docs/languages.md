# Languages (7.1)

The consumer site, the Business portal, customer and agency emails and SMS, and CMS content can be shown in
more than one language. English and Nepali are supported today. Operations and the CMS editor stay in English.

**Status:** every Nepali translation is a **draft that a Nepali reviewer still has to check**. Nepali is therefore
**off in production** by default. See [Switching a language on](#switching-a-language-on).

## How it works

| Part | Where the language comes from | Where the texts are |
|---|---|---|
| Consumer site | The URL: `/ne/...` is Nepali; no prefix is English. A language switcher sits in the header, the mobile menu and the footer. | `apps/web/src/locales/<lang>.json` |
| Business portal | The agency user's own setting (account menu → Language), saved on their account. | `apps/business/src/locales/<lang>.json` |
| API messages (errors, texts written in code for emails) | The `X-YatraHyve-Lang` header that the two sites send. Nothing else counts: Operations and the CMS never send it, so they always get English, whatever the browser's language. | `apps/api/src/locales/<lang>.json` |
| Emails and SMS | Their own templates per language (Operations → Notifications, a tab per language). | Seeded from `packages/shared/src/notification-templates-ne.ts` |
| CMS content | Each entry's **Translations** panel. | `cms_entries.translations` |
| Labels shared between apps (statuses, product names…) | The `*_LABEL(S)` tables in `@yatrahyve/shared` are translated when a site starts. | The site's catalogue |

### Message catalogues

The catalogues are gettext-style: **the English text is the key**, and a missing translation shows the English.

- `tt('Seats {0}', seats)` returns a string; `tx(...)` returns React nodes, so a placeholder can hold a link or bold
  text. Placeholders are `{0}`, `{1}`…
- A translation may drop a placeholder (Nepali has no plural "s", for example) but must never add one.
- A message built at run time (a template literal) can't be translated: pass the parts as placeholders instead.
- A label in an array or table must be written as `tt('…')` where it is written, not passed through `tt()` later as
  a variable, so the extractor finds it.
- Besides `tt`/`tx` calls, the checks include the shared label tables (`*_LABEL`/`*_LABELS`) an app names, the
  booking status labels of every product (the API sends `statusLabel` in English; the sites show
  `tt(statusLabel)`), and, for the Business portal, the offering names it shows with `tt(o.label)`.

Check the catalogues against the code:

```bash
npx tsx scripts/i18n/extract.ts
```

It lists, per app and language, how many messages are translated, missing, no longer used, or have placeholders
the English doesn't have. For translators:

```bash
npx tsx scripts/i18n/extract.ts --missing > missing.json
```

This prints the missing messages as JSON. The test suite (`test/unit/languages.test.ts`) fails if:
- a translation breaks a placeholder;
- a catalogue keeps unused messages;
- the consumer site or the Business portal has a message without a translation.

The API's catalogue is checked too, but may be incomplete: about half of its messages are staff-only
(Operations, CMS, supplier set-up) and stay English.

### Who gets which language

- **A booking** stores the language of the page it was made on (`bookings.locale`). All its emails and SMS use that
  language, including emails sent later by a job or by Operations (ticket issued, refund, travel reminder).
- **A customer** has `users.language`. It is set when they register and follows the site language they last used.
- **An agency user** has `agency_users.language`. It is set when they register or are added, and changed from the
  account menu. Agency emails go in the language of the user they are addressed to. Otherwise they use the
  language of the agency's first user.
- A message's language is chosen in this order:
  1. the language the code asks for;
  2. the language of the page that caused it;
  3. the booking's language;
  4. the customer's language;
  5. the agency user's language;
  6. English.

### Email and SMS templates

- Each event has an English template and, where a draft exists, a Nepali one.
- **The English template switches a message on or off for every language.**
- A Nepali template that is switched off, or missing, means the English one is sent. That includes the links and
  the texts written in code (times, refund wording), so a message never mixes languages.
- New Nepali templates are created switched on. Switch off any that haven't been reviewed.
- Nepali SMS are sent as Unicode: a part holds 70 characters, not 160, so a Nepali SMS can cost two or three
  parts. The editor's counter shows this.
- Email footers and the email's `lang` follow the language.

### CMS content

- In every entry editor (except campaigns), the **Translations** panel holds the title and the text fields per
  language.
- Only text is translated. Links, images, prices, codes and the page's structure always come from English, so a
  translation can't break them.
- Translations are checked and cleaned like the English content (rich text is sanitised).
- Only the fields actually translated are stored. A field without a translation **falls back to English**, field
  by field.
- Translations are published, versioned and restored together with the entry.
- The public CMS API takes `?lang=ne`, and the consumer site asks for its language.
- **SEO:**
  - each language's page is its own canonical URL (`/ne/help`);
  - every page lists its alternates with `hreflang`, plus `x-default` (English);
  - the sitemap lists a URL per language, with `xhtml:link` alternates;
  - robots.txt keeps private pages out in every language (`/ne/checkout`…).

## Adding a language

No code change is needed beyond listing the language:

1. Add its code and name to `LOCALES`, `LOCALE_NAMES` and `INTL_LOCALE` in `packages/shared/src/i18n.ts`.
2. Add `apps/web/src/locales/<code>.json` and `apps/business/src/locales/<code>.json`, and optionally
   `apps/api/src/locales/<code>.json`. Start from `--missing` above.
3. Add its email and SMS templates: a file like `notification-templates-ne.ts`, wired into `nepaliTemplate`'s
   lookup, or write them in Operations → Notifications after deploying.
4. Run `npx tsx scripts/i18n/extract.ts` until both sites are complete, then the tests.
5. Switch it on (below). CMS editors then see a tab for it in the Translations panel.

## Switching a language on

The consumer site and the Business portal only offer the languages they were built with. The API only lists in
hreflang, the sitemap and robots.txt the languages it is told about:

| Setting | Where | Default |
|---|---|---|
| `VITE_LANGUAGES` | Build of `apps/web` and `apps/business` (Docker: `SITE_LANGUAGES` build arg) | `en` in production builds; all languages in development |
| `SITE_LANGUAGES` | `apps/api/.env` | `en` in production; `en,ne` in development |

Set both to the same list, e.g. `en,ne`. A `/ne/...` address on a site built without Nepali redirects to the
English page.

**Before switching Nepali on in production:**
- [ ] A Nepali reviewer has checked both site catalogues, especially legal and payment wording: terms
      acknowledgements, cancellation and refund rules, insurance declarations, and the eSIM and wallet notices.
- [ ] The reviewer has checked the email and SMS templates in Operations → Notifications. Switch off any not yet
      reviewed (the English is then sent).
- [ ] The key CMS pages (homepage, help, terms, privacy) have Nepali translations, or English fallback for them is
      accepted.
- [ ] The promotion checks run on Nepali offer text too: the discount-claim check in the CMS matches English words
      only (see below).

## What stays in English

- **Operations, the CMS editor and their API messages.**
- **PDFs:** e-tickets, vouchers, policy schedules, invoices and credit notes. Invoices and credit notes are tax
  documents and are issued in English. A Nepali e-ticket or voucher would be a later addition.
- **Itinerary lines inside emails** (airline, route, times, hotel names): these come from suppliers and are in
  English.
- **Marketing campaign emails** (written in the CMS per campaign, in one language).
- **API field validation messages** (for example "Enter your name"): a Nepali page gets the Nepali message when
  there is one, else a general "invalid input" in Nepali. The sites validate their forms themselves first.
- **The CMS discount-claim check** (a promotion that claims a discount must be backed by a coupon or offer) looks
  for English words. A Nepali translation of a promotion isn't checked: the reviewer must not add discount claims
  the English doesn't make.
