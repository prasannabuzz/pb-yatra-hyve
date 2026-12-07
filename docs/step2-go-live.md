# Step 2 go-live checklist

What has to happen before the consumer site is opened to customers: accounts, buses and support. The code is built
and tested end to end (`apps/api/test/integration/consumer-acceptance.test.ts`). Each section links to its own page
for the details.

Do [Step 1](step1-go-live.md) first: hosting, domestic flights and payments are there.

## For every capability

- [ ] **Migrations** 0011–0013 have run.
- [ ] **Email.** The email channel is live: verification codes, password resets, tickets and support replies go by
      email.
- [ ] **Staging run.** On staging, register, search, book, pay, download the ticket, ask for a cancellation and
      raise a support request, on a phone and on a desktop.
- [ ] **Accessibility.** Colour contrast and a screen-reader run (VoiceOver, NVDA) are done. The scripted pass did
      not cover them.

## Customer accounts (2.1)

See [customer-accounts.md](customer-accounts.md).

- [ ] The privacy notice covers accounts and saved travellers, and the terms are published.
- [ ] Phone verification can't be completed without an SMS provider. Accept this, or connect one.
- [ ] Support knows how to change a customer's account email on request: it isn't self-service.

## Buses (2.2, 2.3)

See [buses.md](buses.md). **No real bus operator is connected.** The only supplier is test inventory, which never
runs in production, so production doesn't offer buses until an operator is added.

- [ ] Decide whether to launch without buses. If so, remove bus content and menu links from the CMS.
- [ ] Before selling buses: an agreement with an operator or aggregator, its API and credentials, and an adapter
      behind the bus contract.
- [ ] Then: sandbox run of search, seat hold, booking, ticket, cancellation and refund, pricing rules for buses, and
      the supplier switched on in Operations → Suppliers.
- [ ] Support knows that only whole bookings can be cancelled, not single seats.
- [ ] `BUS_MOCK_ENABLED=false` in production's env, so the setting says what happens.

## Support and cancellations (2.4)

See [support.md](support.md).

- [ ] Support staff have accounts with the support role, and someone watches the queue. There is no staff email for
      a customer's reply.
- [ ] The cancellation and refund policy is published, with how long refunds take.
- [ ] `SUPPORT_AUTO_CLOSE_DAYS` is as wanted (default 7, 0 turns it off).
- [ ] There are no attachments and no live chat. Agree how customers send documents, for example for a name
      correction.

## Site content (2.5)

See [cms-architecture.md](cms-architecture.md).

- [ ] The homepage, popular routes and help pages show real content (see [Step 4](step4-go-live.md)).
- [ ] On an existing install, new homepage sections are added by hand in CMS → Homepage → Sections.
- [ ] The core journeys have been clicked through in the browsers customers use. There are no automated browser
      tests.
