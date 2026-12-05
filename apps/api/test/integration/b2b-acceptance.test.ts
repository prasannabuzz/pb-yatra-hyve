import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgencyDashboard, AgencyReport, AgencyWalletView, BusTrip, PricedOffer } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { setAgencyFiles } from '../../src/modules/identity/agency-onboarding';
import { runLedgerCheck } from '../../src/modules/ledger/ledger.service';
import type { IMediaStorage } from '../../src/modules/cms/cms-media';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { createHarness, futureDate, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

/**
 * Step 5 acceptance (5.7): "an agency registers, is approved, funds its wallet, books flights and buses for its
 * customers at its own price, earns commission, cancels and is refunded, runs sub-agents and staff, and reads its
 * dashboard, reports and statements — and every step is in the ledger and the audit trail."
 *
 * Over HTTP only, in the order the Business portal and the Operations console call the API, one cookie jar per
 * person. Suppliers: the Buddha Air sandbox stub and the mock bus operator.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const PW = `agency-${randomUUID()}`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const DEP = futureDate(28);
const MARKUP = 500;
const COMMISSION = 400;
const OWN_MARKUP = 300;

class MemoryFiles implements IMediaStorage {
  files = new Map<string, Buffer>();
  async put(k: string, b: Buffer) {
    this.files.set(k, b);
  }
  async get(k: string) {
    return this.files.get(k) ?? null;
  }
  async remove(k: string) {
    this.files.delete(k);
  }
}

type Staff = Awaited<ReturnType<typeof opsAgent>>;
type Agent = ReturnType<typeof supertest.agent>;
let h: Harness;
let mgr: Staff; // Agency Manager: reviews and approves agencies
let fm: Staff; // Finance Manager: verifies top-ups, asks for credit, approves refunds
let fm2: Staff; // a second Finance Manager: the checker
let fe: Staff; // Finance Executive: pays refunds out
let exec: Staff; // Booking Executive: resolves cancellations
let owner: Agent;
let booker: Agent;
let accountant: Agent;
let agencyId = '';
const refs = { flight: '', bus: '', sub: '' };

const portal = () => supertest.agent(h.app);
async function signIn(email: string, password: string) {
  const a = portal();
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return a;
}
const upload = (a: Agent, url: string, bytes = PDF, name = 'doc.pdf') => a.post(url).set(H).set('Content-Type', 'application/pdf').set('X-File-Name', encodeURIComponent(name)).send(bytes);
const wallet = async (a: Agent = accountant) => ((await a.get('/api/b2b/wallet')).body as AgencyWalletView).wallet;
const bookingId = async (ref: string) => (await db().select().from(schema.bookings).where(eq(schema.bookings.reference, ref)))[0].id;
const journalKeys = async (ref: string) => (await db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.bookingId, await bookingId(ref)))).map((j) => j.kind).sort();
async function approve(approvalId: string) {
  const r = await fm2.post(`/api/admin/approvals/${approvalId}/approve`).send({});
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}
async function ticketed(a: Agent, ref: string) {
  await waitFor(async () => (await a.get(`/api/b2b/bookings/${ref}`)).body.booking.status, (s) => s === 'TICKETED');
  const id = await bookingId(ref);
  await waitFor(() => db().select().from(schema.ledgerJournals).where(eq(schema.ledgerJournals.idempotencyKey, `booking:${id}:ticketed`)), (j) => j.length === 1);
}
async function flight(a: Agent, contact: Record<string, unknown>) {
  const s = await a.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const offer = s.body.outbound[0] as PricedOffer;
  const r = await a
    .post('/api/b2b/flights/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({ outboundOfferId: offer.offerId, passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Pemba', lastName: 'Sherpa', gender: 'MALE', nationality: 'NP' }], ...contact });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { ref: r.body.booking.reference as string, offer, money: r.body.money };
}

beforeAll(async () => {
  h = await createHarness({ PUBLIC_BUSINESS_URL: 'http://business.test' });
  setAgencyFiles(new MemoryFiles());
  MockBusSupplier.reset();
  mgr = await opsAgent(h.app, h.db, 'acc5-mgr@x.test', 'AGENCY_MANAGER');
  fm = await opsAgent(h.app, h.db, 'acc5-fm@x.test', 'FINANCE_MANAGER');
  fm2 = await opsAgent(h.app, h.db, 'acc5-fm2@x.test', 'FINANCE_MANAGER');
  fe = await opsAgent(h.app, h.db, 'acc5-fe@x.test', 'FINANCE_EXECUTIVE');
  exec = await opsAgent(h.app, h.db, 'acc5-exec@x.test', 'BOOKING_EXECUTIVE');
  // YatraHyve's B2B pricing: a markup on top of the fare, and a commission for agencies out of it.
  await db().insert(schema.pricingRules).values(
    (['FLIGHT', 'BUS'] as const).flatMap((productType) => [
      { name: `B2B markup ${productType}`, kind: 'MARKUP', calc: 'FIXED', value: MARKUP, productType, channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
      { name: `B2B commission ${productType}`, kind: 'AGENCY_COMMISSION', calc: 'FIXED', value: COMMISSION, productType, channel: 'B2B', status: 'ACTIVE', publishedAt: new Date() },
    ]),
  );
});
afterAll(async () => h.close());

describe('Step 5 acceptance: YatraHyve Business', () => {
  it('an agency registers, sends its documents, and Operations approves it', async () => {
    owner = portal();
    const reg = await owner
      .post('/api/b2b/register')
      .set(H)
      .send({
        agency: { legalName: 'Himalayan Gateway Pvt. Ltd.', tradeName: 'Himalayan Gateway', panVatNumber: '609876543', email: 'office@himalayan-gw.test', phone: '+977 1 4400000', address: 'Lazimpat', city: 'Kathmandu', licenceNumber: 'DOT-5', contactName: 'Nima Lama' },
        user: { fullName: 'Nima Lama', email: 'nima@himalayan-gw.test', password: PW },
        acceptTerms: true,
      });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    agencyId = reg.body.application.agency.id;
    expect((await owner.get('/api/b2b/flights/search')).status).not.toBe(200); // nothing until approved
    for (const kind of ['REGISTRATION_CERTIFICATE', 'PAN_VAT_CERTIFICATE']) expect((await upload(owner, `/api/b2b/application/documents?kind=${kind}`)).status).toBe(201);
    expect((await owner.post('/api/b2b/application/submit').set(H).send({ note: 'All attached' })).status).toBe(200);

    const detail = (await mgr.get(`/api/admin/agencies/${agencyId}`)).body;
    for (const d of detail.documents) expect((await mgr.post(`/api/admin/agencies/${agencyId}/documents/${d.id}/review`).send({ decision: 'ACCEPTED' })).status).toBe(200);
    const ok = await mgr.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'APPROVED', reason: 'KYC complete' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await owner.get('/api/b2b/auth/me')).body.user.agency.status).toBe('APPROVED');
  });

  it('the owner adds a booking agent and an accountant, each with a temporary password', async () => {
    const add = async (fullName: string, email: string, role: string) => {
      const r = await owner.post('/api/b2b/staff').set(H).send({ fullName, email, role });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return signIn(email, r.body.temporaryPassword);
    };
    booker = await add('Sonam Booker', 'sonam@himalayan-gw.test', 'AGENCY_BOOKER');
    accountant = await add('Gita Accounts', 'gita@himalayan-gw.test', 'AGENCY_ACCOUNTANT');
    expect((await owner.get('/api/b2b/staff')).body.staff).toHaveLength(3);
  });

  it('funds its wallet by bank deposit (Finance verifies the slip) and gets credit through maker-checker', async () => {
    const t = await accountant.post('/api/b2b/wallet/topups').set(H).send({ amount: 50_000, method: 'BANK_TRANSFER', bankReference: 'NABIL-55001', depositedAt: futureDate(-1) });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    const id = t.body.topup.id;
    expect((await upload(accountant, `/api/b2b/wallet/topups/${id}/slip`, PDF, 'deposit.pdf')).status).toBe(200);
    expect((await fm.post(`/api/admin/finance/topups/${id}/approve`).send({})).status).toBe(200);

    const credit = await fm.post(`/api/admin/finance/wallets/${agencyId}/credit-limit`).send({ amount: 20_000, reason: 'Credit committee' });
    expect(credit.status).toBe(202);
    await approve(credit.body.approval.id);
    expect(await wallet()).toMatchObject({ balance: 50_000, creditLimit: 20_000, available: 70_000, outstanding: 0 });
  });

  it('books a flight on the airline for a saved customer at its own price, pays from the wallet, and earns commission', async () => {
    expect((await owner.post('/api/b2b/pricing/markups').set(H).send({ productType: 'FLIGHT', calc: 'FIXED', value: OWN_MARKUP })).status).toBe(201);
    const c = await booker.post('/api/b2b/customers').set(H).send({ fullName: 'Pemba Sherpa', email: 'pemba@example.com', phone: '9841000111' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);

    const before = await wallet();
    const f = await flight(booker, { customerId: c.body.customer.id, contact: { name: 'Pemba Sherpa', email: 'pemba@example.com', phone: '9841000111' } });
    refs.flight = f.ref;
    expect(f.money).toMatchObject({ commission: COMMISSION, agencyMarkup: OWN_MARKUP });
    expect((await booker.post(`/api/b2b/bookings/${f.ref}/pay`).set(H).send({ method: 'wallet' })).status).toBe(200);
    await ticketed(booker, f.ref);
    const pdf = await booker.get(`/api/b2b/bookings/${f.ref}/eticket.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const d = await waitFor(async () => (await booker.get(`/api/b2b/bookings/${f.ref}`)).body, (x) => x.invoices.length === 1);
    expect((await accountant.get(`/api/b2b/bookings/${f.ref}/invoices/${d.invoices[0].id}/pdf`)).status).toBe(200);
    // Paid the selling price, got the commission back when the ticket was issued.
    expect((await wallet()).balance).toBe(before.balance - f.offer.totalAmount + COMMISSION);
    expect(await journalKeys(f.ref)).toEqual(['BOOKING_TICKETED', 'WALLET_BOOKING_DEBIT']);
    expect((await accountant.get('/api/b2b/commissions')).body.summary).toMatchObject({ paid: COMMISSION });
  });

  it('books a bus seat on the operator, paid from the wallet, with its e-ticket', async () => {
    const s = await booker.get(`/api/b2b/bus/search?origin=KTM&destination=PKR&date=${DEP}`);
    const trip = s.body.trips[0] as BusTrip;
    const seats = (await booker.get(`/api/b2b/bus/trips/${trip.tripId}/seats`)).body.seats as { number: string; status: string; womenOnly: boolean }[];
    const seat = seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
    const r = await booker
      .post('/api/b2b/bus/bookings')
      .set(H)
      .set('Idempotency-Key', randomUUID())
      .send({
        tripId: trip.tripId,
        boardingPointId: trip.boardingPoints[0].id,
        droppingPointId: trip.droppingPoints.at(-1)!.id,
        passengers: [{ seatNumber: seat.number, title: 'Mrs', firstName: 'Dolma', lastName: 'Lama', gender: 'FEMALE', age: 40 }],
        contact: { name: 'Dolma Lama', email: 'dolma@example.com', phone: '9841000222' },
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    refs.bus = r.body.booking.reference;
    expect((await booker.post(`/api/b2b/bookings/${refs.bus}/pay`).set(H).send({ method: 'wallet' })).status).toBe(200);
    await ticketed(booker, refs.bus);
    expect((await booker.get(`/api/b2b/bookings/${refs.bus}/eticket.pdf`)).status).toBe(200);
  });

  it('cancels the flight; Operations approves, Finance refunds to the wallet, and the commission goes back', async () => {
    const before = await wallet();
    const quote = (await booker.get(`/api/b2b/bookings/${refs.flight}/cancellation`)).body.quote;
    expect(quote.mode).toBe('REQUEST');
    expect((await booker.post(`/api/b2b/bookings/${refs.flight}/cancel`).set(H).send({ reason: 'Trek postponed' })).body.booking.status).toBe('CANCELLATION_REQUESTED');

    const decided = await exec.post(`/api/admin/bookings/${refs.flight}/cancellation`).send({ approve: true, note: 'Cancelled with the airline', refundAmount: 3000 });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    const refund = (await fm.get(`/api/admin/refunds?q=${refs.flight}`)).body.refunds[0];
    expect((await fm.post(`/api/admin/refunds/${refund.id}/approve`).send({ note: 'Fare rules checked' })).status).toBe(200);
    const pay = await fe.post(`/api/admin/refunds/${refund.id}/process`).send({ gatewayReference: 'WALLET-CREDIT-1' });
    if (pay.status === 202) await approve(pay.body.approval.id);
    else expect(pay.status).toBe(200);

    const b = await waitFor(async () => (await booker.get(`/api/b2b/bookings/${refs.flight}`)).body.booking, (x) => x.status === 'REFUNDED');
    expect(b.status).toBe('REFUNDED');
    await waitFor(() => journalKeys(refs.flight), (k) => k.includes('COMMISSION_REVERSED') && k.includes('WALLET_REFUND_CREDIT'));
    expect((await wallet()).balance).toBe(before.balance + 3000 - COMMISSION);
    expect((await accountant.get('/api/b2b/commissions')).body.summary).toMatchObject({ reversed: COMMISSION });
  });

  it('runs a sub-agent: funds it, it books, and the agency takes its share of the commission', async () => {
    const c = await owner
      .post('/api/b2b/subagents')
      .set(H)
      .send({ legalName: 'Bandipur Travels Pvt Ltd', tradeName: 'Bandipur Travels', email: 'office@bandipur.test', city: 'Tanahun', user: { fullName: 'Bandipur Owner', email: 'owner@bandipur.test' }, commissionSharePercent: 50 });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const subId = c.body.subAgent.id;
    const sub = await signIn('owner@bandipur.test', c.body.temporaryPassword);
    expect((await owner.post(`/api/b2b/subagents/${subId}/transfers`).set(H).set('Idempotency-Key', randomUUID()).send({ direction: 'ALLOCATE', amount: 15_000, note: 'Float' })).status).toBe(201);
    const f = await flight(sub, { contact: { name: 'Hari Gurung', email: 'hari@example.com', phone: '9841000333' } });
    refs.sub = f.ref;
    expect((await sub.post(`/api/b2b/bookings/${f.ref}/pay`).set(H).send({ method: 'wallet' })).status).toBe(200);
    await ticketed(sub, f.ref);
    expect(await journalKeys(f.ref)).toEqual(['BOOKING_TICKETED', 'COMMISSION_SHARE', 'WALLET_BOOKING_DEBIT']);
    const list = (await owner.get('/api/b2b/subagents')).body;
    expect(list.totals).toMatchObject({ bookings: 1, ticketed: 1, commission: COMMISSION, parentShare: COMMISSION / 2 });
  });

  it('reads its dashboard, reports and statement; everything balances and is on the audit trail', async () => {
    const d = (await accountant.get('/api/b2b/dashboard')).body as AgencyDashboard;
    expect(d.totals).toMatchObject({ bookings: 2, ticketed: 2, commission: 2 * COMMISSION, markup: OWN_MARKUP, cancellations: 1, refunds: 1, refundAmount: 3000 });
    expect(d.stages).toMatchObject({ ticketed: 1, cancelled: 1, pending: 0 });
    expect(d.refunds.find((r) => r.status === 'PROCESSED')).toMatchObject({ count: 1, amount: 3000 });
    expect(d.recentTransactions!.map((t) => t.kind)).toEqual(expect.arrayContaining(['COMMISSION_REVERSED', 'WALLET_REFUND_CREDIT', 'COMMISSION_SHARE', 'WALLET_TRANSFER']));
    expect((await accountant.get('/api/b2b/dashboard?format=csv')).status).toBe(200);

    const byProduct = (await accountant.get('/api/b2b/reports?by=product')).body as AgencyReport;
    expect(byProduct.rows.map((r) => [r.key, r.ticketed])).toEqual(expect.arrayContaining([['FLIGHT', 1], ['BUS', 1]]));
    const byStaff = (await accountant.get('/api/b2b/reports?by=staff')).body as AgencyReport;
    expect(byStaff.rows.map((r) => [r.label, r.bookings])).toEqual([['Sonam Booker', 2]]);
    const bySub = (await accountant.get('/api/b2b/reports?by=subagent')).body as AgencyReport;
    expect(bySub.rows[0]).toMatchObject({ bookings: 1, parentShare: COMMISSION / 2 });

    const st = await accountant.get('/api/b2b/wallet/statement?format=csv');
    expect(st.status).toBe(200);
    expect(st.text).toMatch(/NABIL-55001|Top-up/);
    expect((await accountant.get('/api/b2b/wallet/statement?format=pdf')).headers['content-type']).toBe('application/pdf');

    expect((await runLedgerCheck()).ok).toBe(true);
    const actions = new Set((await db().select({ a: schema.auditLogs.action }).from(schema.auditLogs)).map((x) => x.a));
    for (const a of ['b2b.register', 'agency.status', 'b2b.staff.create', 'b2b.booking.create', 'b2b.booking.pay', 'b2b.booking.cancel', 'b2b.subagent.create', 'b2b.subagent.transfer', 'b2b.report.export']) expect(actions, a).toContain(a);
  });
});
