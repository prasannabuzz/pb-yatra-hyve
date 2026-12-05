import { createHash, randomBytes, randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgencyCustomerDetail, BusTrip, BusSeatLayout } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';
import { env, setEnv } from '../../src/config/env';
import { rotateAgencyTravellerDocuments } from '../../src/modules/b2b/agency-customers.service';

/**
 * 5.3 — Agency customers: the agency's own customers and travellers, chosen at booking, with their booking
 * history, search and CSV export. Separate from YatraHyve consumers; ID numbers encrypted.
 */
const H = { 'X-Requested-With': 'yatrahyve' };
const DEP = futureDate(24);
const PASSWORD = `pw-${randomUUID()}`;

let h: Harness;
let agencyId: string;
let admin: ReturnType<typeof supertest.agent>;
let booker: ReturnType<typeof supertest.agent>;
let accountant: ReturnType<typeof supertest.agent>;
let other: ReturnType<typeof supertest.agent>;

async function signIn(email: string) {
  const a = supertest.agent(h.app);
  const r = await a.post('/api/b2b/auth/login').set(H).send({ email, password: PASSWORD });
  expect(r.status).toBe(200);
  return a;
}

async function approvedAgency(name: string, email: string, staffId: string) {
  const a = await createAgency({ legalName: name, email }, staffId);
  await changeAgencyStatus(a.id, 'UNDER_REVIEW', staffId, 'Docs');
  await changeAgencyStatus(a.id, 'APPROVED', staffId, 'KYC');
  return a.id;
}

const newCustomer = async (agent: ReturnType<typeof supertest.agent>, body: Record<string, unknown>) => {
  const r = await agent.post('/api/b2b/customers').set(H).send(body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as AgencyCustomerDetail;
};

beforeAll(async () => {
  h = await createHarness();
  const staff = await insertStaff(h.db, 'cust-ops@x.test', 'OPERATIONS_MANAGER', PASSWORD);
  agencyId = await approvedAgency('Machhapuchhre Travels Pvt Ltd', 'owner@mach.test', staff.id);
  await createAgencyUser({ agencyId, email: 'owner@mach.test', fullName: 'Mach Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  await createAgencyUser({ agencyId, email: 'booker@mach.test', fullName: 'Sita Booker', password: PASSWORD, roleCodes: ['AGENCY_BOOKER'] });
  await createAgencyUser({ agencyId, email: 'accounts@mach.test', fullName: 'Hari Accounts', password: PASSWORD, roleCodes: ['AGENCY_ACCOUNTANT'] });
  const otherId = await approvedAgency('Rara Lake Travels Pvt Ltd', 'owner@rara.test', staff.id);
  await createAgencyUser({ agencyId: otherId, email: 'owner@rara.test', fullName: 'Rara Owner', password: PASSWORD, roleCodes: ['AGENCY_ADMIN'] });
  admin = await signIn('owner@mach.test');
  booker = await signIn('booker@mach.test');
  accountant = await signIn('accounts@mach.test');
  other = await signIn('owner@rara.test');
});
afterAll(async () => h.close());
beforeEach(() => {
  h.stub.state.behaviour.fareBump = 0;
  MockBusSupplier.reset();
});

describe('agency customers and travellers (5.3)', () => {
  it('adds, edits and lists customers; refuses a duplicate email; only the agency sees them', async () => {
    const c = await newCustomer(booker, { fullName: 'Anita Sharma', email: 'Anita@Example.com', phone: '9841 111 222', address: 'Lakeside, Pokhara', notes: 'Prefers morning flights' });
    expect(c.customer).toMatchObject({ fullName: 'Anita Sharma', email: 'anita@example.com', phone: '9841111222', travellers: 0, bookings: 0, createdBy: { name: 'Sita Booker' } });

    const dup = await booker.post('/api/b2b/customers').set(H).send({ fullName: 'Someone Else', email: 'anita@example.com' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details.customerId).toBe(c.customer.id);
    // Email and phone are optional; a bad email is refused.
    await newCustomer(admin, { fullName: 'Walk-in Customer' });
    expect((await booker.post('/api/b2b/customers').set(H).send({ fullName: 'Bad', email: 'not-an-email' })).status).toBe(400);
    expect((await booker.post('/api/b2b/customers').set(H).send({ fullName: 'X', userId: 'nope' })).status).toBe(400);

    const ed = await booker.patch(`/api/b2b/customers/${c.customer.id}`).set(H).send({ fullName: 'Anita K. Sharma', email: 'anita@example.com', phone: '9841111222' });
    expect(ed.status).toBe(200);
    expect(ed.body.customer).toMatchObject({ fullName: 'Anita K. Sharma', address: null, notes: null });

    const list = await booker.get('/api/b2b/customers?sort=name');
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { fullName: string }) => i.fullName)).toEqual(['Anita K. Sharma', 'Walk-in Customer']);
    expect((await booker.get('/api/b2b/customers?q=111222')).body.items).toHaveLength(1);
    expect((await booker.get('/api/b2b/customers?q=anita@')).body.items).toHaveLength(1);

    // Another agency, and a user without the permission, see nothing.
    expect((await other.get('/api/b2b/customers')).body.items).toHaveLength(0);
    expect((await other.get(`/api/b2b/customers/${c.customer.id}`)).status).toBe(404);
    expect((await other.patch(`/api/b2b/customers/${c.customer.id}`).set(H).send({ fullName: 'Hijack' })).status).toBe(404);
    expect((await other.delete(`/api/b2b/customers/${c.customer.id}`).set(H)).status).toBe(404);
    expect((await accountant.get('/api/b2b/customers')).status).toBe(403);
    expect((await supertest(h.app).get('/api/b2b/customers')).status).toBe(401);

    const audits = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, c.customer.id));
    expect(audits.map((a) => a.action).sort()).toEqual(['b2b.customer.create', 'b2b.customer.update']);
  });

  it('saves travellers with an encrypted ID number, shows only its last four, and audits every look at it', async () => {
    const c = await newCustomer(booker, { fullName: 'Ramesh Thapa', email: 'ramesh@example.com' });
    const base = `/api/b2b/customers/${c.customer.id}/travellers`;
    const add = await booker
      .post(base)
      .set(H)
      .send({ title: 'Mr', firstName: 'Ramesh', lastName: 'Thapa', gender: 'MALE', dateOfBirth: '1980-04-02', nationality: 'np', document: { type: 'PASSPORT', number: 'pa 1234-5678', country: 'np', expiry: '2031-01-01' } });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    const t = add.body.traveller;
    expect(t).toMatchObject({ nationality: 'NP', document: { type: 'PASSPORT', last4: '5678', country: 'NP', expiry: '2031-01-01' } });
    expect(JSON.stringify(t)).not.toContain('PA12345678');

    // Stored encrypted and bound to this traveller.
    const [row] = await db().select().from(schema.agencyCustomerTravellers).where(eq(schema.agencyCustomerTravellers.id, t.id));
    expect(row.documentNumberEncrypted).toMatch(/^v1\./);
    expect(row.documentNumberEncrypted).not.toContain('5678');

    const shown = await booker.post(`${base}/${t.id}/document`).set(H);
    expect(shown.status).toBe(200);
    expect(shown.headers['cache-control']).toBe('private, no-store');
    expect(shown.body.document).toEqual({ type: 'PASSPORT', number: 'PA12345678' });
    expect((await other.post(`${base}/${t.id}/document`).set(H)).status).toBe(404);
    const looks = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'b2b.customer.document.view'));
    expect(looks).toHaveLength(1);
    expect(JSON.stringify(looks[0].metadata)).not.toContain('5678');

    // Copied to another row, the ciphertext doesn't open.
    const twin = await booker.post(base).set(H).send({ title: 'Mrs', firstName: 'Gita', lastName: 'Thapa', gender: 'FEMALE', nationality: 'NP' });
    await db().update(schema.agencyCustomerTravellers).set({ documentType: 'PASSPORT', documentNumberEncrypted: row.documentNumberEncrypted }).where(eq(schema.agencyCustomerTravellers.id, twin.body.traveller.id));
    expect((await booker.post(`${base}/${twin.body.traveller.id}/document`).set(H)).status).toBe(500);

    // Editing with a blank number keeps it; null removes the document.
    const keep = await booker
      .patch(`${base}/${t.id}`)
      .set(H)
      .send({ title: 'Mr', firstName: 'Ramesh', lastName: 'Thapa', gender: 'MALE', dateOfBirth: '1980-04-02', nationality: 'NP', document: { type: 'PASSPORT', number: '', country: 'NP', expiry: '2032-01-01' } });
    expect(keep.body.traveller.document).toMatchObject({ last4: '5678', expiry: '2032-01-01' });
    expect((await booker.post(`${base}/${t.id}/document`).set(H)).body.document.number).toBe('PA12345678');
    const drop = await booker.patch(`${base}/${t.id}`).set(H).send({ title: 'Mr', firstName: 'Ramesh', lastName: 'Thapa', gender: 'MALE', dateOfBirth: '1980-04-02', nationality: 'NP', document: null });
    expect(drop.body.traveller.document).toBeNull();
    const [cleared] = await db().select().from(schema.agencyCustomerTravellers).where(eq(schema.agencyCustomerTravellers.id, t.id));
    expect(cleared.documentNumberEncrypted).toBeNull();

    // Duplicates and bad input.
    expect((await booker.post(base).set(H).send({ title: 'Mrs', firstName: 'gita', lastName: 'THAPA', gender: 'FEMALE', nationality: 'NP' })).status).toBe(409);
    expect((await booker.post(base).set(H).send({ title: 'Mr', firstName: 'Future', lastName: 'Kid', gender: 'MALE', nationality: 'NP', dateOfBirth: '2999-01-01' })).status).toBe(400);
    expect((await booker.post(base).set(H).send({ title: 'Mr', firstName: 'Bad', lastName: 'Doc', gender: 'MALE', nationality: 'NP', document: { type: 'PASSPORT', number: '<script>' } })).status).toBe(400);

    // Deleting the customer removes the travellers and their encrypted numbers.
    expect((await booker.delete(`/api/b2b/customers/${c.customer.id}`).set(H)).status).toBe(204);
    expect(await db().select().from(schema.agencyCustomerTravellers).where(eq(schema.agencyCustomerTravellers.customerId, c.customer.id))).toHaveLength(0);
    expect((await booker.get(`/api/b2b/customers/${c.customer.id}`)).status).toBe(404);
  });

  it('chooses a customer at booking, saves the passengers as travellers, and shows the booking history', async () => {
    const c = await newCustomer(booker, { fullName: 'Pemba Sherpa', email: 'pemba@example.com', phone: '9851000001' });
    const search = await booker.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    expect(search.status, JSON.stringify(search.body)).toBe(200);
    const contact = { name: 'Pemba Sherpa', email: 'pemba@example.com', phone: '9851000001' };
    const pax = { paxType: 'ADULT', title: 'Mr', firstName: 'Pemba', lastName: 'Sherpa', gender: 'MALE', nationality: 'NP' };
    const r = await booker
      .post('/api/b2b/flights/bookings')
      .set(H)
      .set('Idempotency-Key', randomUUID())
      .send({ outboundOfferId: search.body.outbound[0].offerId, passengers: [pax], contact, customerId: c.customer.id, saveTravellers: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.agencyCustomer).toEqual({ id: c.customer.id, fullName: 'Pemba Sherpa' });

    const d = (await booker.get(`/api/b2b/customers/${c.customer.id}`)).body as AgencyCustomerDetail;
    expect(d.customer.bookings).toBe(1);
    expect(d.customer.lastBookedAt).not.toBeNull();
    expect(d.travellers).toEqual([expect.objectContaining({ firstName: 'Pemba', lastName: 'Sherpa', lastUsedAt: expect.any(String) })]);

    // Booking history: the agency's booking list filtered to the customer.
    const hist = await booker.get(`/api/b2b/bookings?customer=${c.customer.id}`);
    expect(hist.body.items.map((i: { reference: string; agencyCustomerId: string }) => [i.reference, i.agencyCustomerId])).toEqual([[r.body.booking.reference, c.customer.id]]);

    // A bus booking for the same customer, saving the contact as a new customer instead.
    const trips = (await booker.get(`/api/b2b/bus/search?origin=KTM&destination=PKR&date=${DEP}`)).body.trips as BusTrip[];
    const trip = trips[0];
    const seats = (await booker.get(`/api/b2b/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
    const seat = seats.seats.find((s) => s.status === 'AVAILABLE' && !s.womenOnly)!;
    const busBody = (extra: Record<string, unknown>) => ({
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints.at(-1)!.id,
      passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Dawa', lastName: 'Lama', gender: 'MALE', age: 30 }],
      contact: { name: 'Dawa Lama', email: 'dawa@example.com', phone: '9851000002' },
      ...extra,
    });
    const key = randomUUID();
    const b = await booker.post('/api/b2b/bus/bookings').set(H).set('Idempotency-Key', key).send(busBody({ saveCustomer: true, saveTravellers: true }));
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body.agencyCustomer).toMatchObject({ fullName: 'Dawa Lama' });
    // Retried with the same key: one booking, one customer.
    const again = await booker.post('/api/b2b/bus/bookings').set(H).set('Idempotency-Key', key).send(busBody({ saveCustomer: true, saveTravellers: true }));
    expect(again.body.booking.reference).toBe(b.body.booking.reference);
    expect((await booker.get('/api/b2b/customers?q=dawa')).body.items).toEqual([expect.objectContaining({ fullName: 'Dawa Lama', travellers: 1, bookings: 1 })]);

    // Another agency's customer can't be used; nor can someone without the permission.
    const theirs = await newCustomer(other, { fullName: 'Not Yours', email: 'notyours@example.com' });
    const s2 = await booker.post('/api/b2b/flights/search').set(H).send({ origin: 'KTM', destination: 'PKR', departureDate: DEP, tripType: 'ONE_WAY', adults: 1, children: 0 });
    const stolen = await booker
      .post('/api/b2b/flights/bookings')
      .set(H)
      .set('Idempotency-Key', randomUUID())
      .send({ outboundOfferId: s2.body.outbound[0].offerId, passengers: [{ ...pax, firstName: 'Mingma' }], contact: { ...contact, email: 'mingma@example.com' }, customerId: theirs.customer.id });
    expect(stolen.status).toBe(404);
    expect((await booker.get(`/api/b2b/bookings?customer=${theirs.customer.id}`)).body.items).toHaveLength(0);

    // Deleting the customer keeps the booking, which no longer points at them.
    expect((await booker.delete(`/api/b2b/customers/${c.customer.id}`).set(H)).status).toBe(204);
    const kept = await booker.get(`/api/b2b/bookings/${r.body.booking.reference}`);
    expect(kept.status).toBe(200);
    expect(kept.body.agencyCustomer).toBeNull();
  });

  it('exports customers as CSV without ID numbers, and the export is audited', async () => {
    const c = await newCustomer(admin, { fullName: '=HYPERLINK("x")', email: 'csv@example.com', notes: 'VIP' });
    await admin
      .post(`/api/b2b/customers/${c.customer.id}/travellers`)
      .set(H)
      .send({ title: 'Ms', firstName: 'Csv', lastName: 'Person', gender: 'FEMALE', nationality: 'NP', document: { type: 'CITIZENSHIP', number: '27-01-75-99887' } });
    const r = await admin.get('/api/b2b/customers/export.csv?sort=name').buffer(true);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toMatch(/attachment; filename="customers-\d{4}-\d{2}-\d{2}\.csv"/);
    const text = r.text;
    expect(text.split('\r\n')[0]).toContain('"Name","Email","Phone"');
    expect(text).toContain(`"'=HYPERLINK(""x"")","csv@example.com"`);
    expect(text).not.toContain('99887');
    expect(text).not.toContain('notyours@example.com');
    const [a] = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'b2b.customer.export'));
    expect(a).toBeTruthy();
    expect((await accountant.get('/api/b2b/customers/export.csv')).status).toBe(403);
  });

  it('keeps agency customers out of Operations → Customers and away from YatraHyve accounts', async () => {
    const ops = await opsAgent(h.app, h.db, 'cust-mgr@x.test', 'OPERATIONS_MANAGER');
    const rows = (await ops.get('/api/admin/customers?q=example.com')).body.customers as { email: string }[];
    // Agency bookings above used pemba@, dawa@ and csv@example.com as contacts: none are YatraHyve customers.
    expect(rows.map((r) => r.email)).not.toEqual(expect.arrayContaining(['pemba@example.com']));
    expect(rows.map((r) => r.email)).not.toContain('dawa@example.com');
    const users = await db().select().from(schema.users).where(eq(schema.users.email, 'dawa@example.com'));
    expect(users).toHaveLength(0);
  });

  it('re-encrypts ID numbers with a new AGENCY_DATA_KEY, opening them with the previous one', async () => {
    const c = await newCustomer(booker, { fullName: 'Key Rotation', email: 'rotate@example.com' });
    const t = (
      await booker
        .post(`/api/b2b/customers/${c.customer.id}/travellers`)
        .set(H)
        .send({ title: 'Mr', firstName: 'Key', lastName: 'Rotation', gender: 'MALE', nationality: 'NP', document: { type: 'NATIONAL_ID', number: 'NID-7788-9900' } })
    ).body.traveller;
    const sealed = async () => (await db().select().from(schema.agencyCustomerTravellers).where(eq(schema.agencyCustomerTravellers.id, t.id)))[0].documentNumberEncrypted!;
    const before = await sealed();
    const old = env();
    const devKey = createHash('sha256').update('yatrahyve-dev-only-agency-data-key').digest('hex');
    setEnv({ ...old, AGENCY_DATA_KEY: randomBytes(32).toString('hex'), AGENCY_DATA_KEY_PREVIOUS: devKey });
    try {
      expect(await rotateAgencyTravellerDocuments()).toBeGreaterThanOrEqual(1);
      const after = await sealed();
      expect(after.split('.')[1]).not.toBe(before.split('.')[1]);
      expect((await booker.post(`/api/b2b/customers/${c.customer.id}/travellers/${t.id}/document`).set(H)).body.document.number).toBe('NID77889900');
      expect(await rotateAgencyTravellerDocuments()).toBe(0);
    } finally {
      setEnv(old);
    }
  });
});
