import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOOKING_STATUSES, BOOKING_TRANSITIONS, PRODUCT_LIFECYCLES, PRODUCT_TYPES, canTransition, statusLabel } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { transition } from '../../src/core/state-machine';
import { createBooking } from '../../src/modules/bookings/booking.service';
import { expireHolds, insertBookingHeader, queueRefund } from '../../src/modules/bookings/orchestrator';
import { changeAgencyStatus, createAgency, createAgencyUser } from '../../src/modules/identity/agency.service';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { insertStaff, opsAgent } from '../support/staff';

describe('product lifecycles', () => {
  it('keeps the flight machine exactly as before', () => {
    expect(PRODUCT_LIFECYCLES.FLIGHT.transitions).toEqual(BOOKING_TRANSITIONS);
    expect(PRODUCT_LIFECYCLES.FLIGHT.statuses).toEqual(BOOKING_STATUSES);
    for (const from of BOOKING_STATUSES) {
      for (const to of BOOKING_STATUSES) expect(canTransition(from, to, 'FLIGHT')).toBe(BOOKING_TRANSITIONS[from].includes(to));
    }
  });

  it('every product machine is closed and has labels', () => {
    for (const p of PRODUCT_TYPES) {
      const life = PRODUCT_LIFECYCLES[p];
      expect(life.statuses).toContain(life.initial);
      for (const [from, tos] of Object.entries(life.transitions)) {
        expect(life.statuses).toContain(from);
        for (const to of tos!) expect(life.statuses).toContain(to);
      }
      for (const s of life.holdStatuses) expect(life.transitions[s]).toContain('EXPIRED');
      for (const s of life.statuses) expect(statusLabel(s, p)).toBeTruthy();
    }
  });

  it('eSIM has no supplier hold and cannot be cancelled once delivered', () => {
    expect(PRODUCT_LIFECYCLES.ESIM.statuses).not.toContain('RESERVED');
    expect(canTransition('PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', 'ESIM')).toBe(true);
    expect(canTransition('PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', 'FLIGHT')).toBe(false);
    expect(canTransition('TICKETED', 'CANCELLATION_REQUESTED', 'ESIM')).toBe(false);
    expect(statusLabel('TICKETED', 'ESIM')).toBe('eSIM ready');
    expect(statusLabel('TICKETED', 'BUS')).toBe('Ticket confirmed');
  });
});

describe('booking core', () => {
  let h: Harness;
  let agencyId: string;
  let agencyUserId: string;
  const header = (over: Record<string, unknown> = {}) => ({
    productType: 'BUS' as const,
    owner: { channel: 'B2C' as const },
    idempotencyKey: randomUUID(),
    provider: 'TEST_BUS',
    contactName: 'Hari Thapa',
    contactEmail: 'hari@x.test',
    contactPhone: '9841000000',
    netFareTotal: 1000,
    serviceFeeTotal: 50,
    totalAmount: 1050,
    fareBreakdown: [],
    ...over,
  });

  beforeAll(async () => {
    h = await createHarness();
    const staff = await insertStaff(h.db, 'agencies@x.test', 'AGENCY_MANAGER', 'staff-password-123');
    const a = await createAgency({ legalName: 'Himal Travels Pvt Ltd', email: 'ops@himal.test' }, staff.id);
    agencyId = a.id;
    agencyUserId = (await createAgencyUser({ agencyId, email: 'booker@himal.test', fullName: 'Booker', password: 'agency-password-1', roleCodes: ['AGENCY_BOOKER'] })).id;
  });
  afterAll(async () => h.close());

  it('database refuses inconsistent headers', async () => {
    const base = { reference: 'YHTEST01', idempotencyKey: randomUUID(), provider: 'X', providerTransactionId: randomUUID().slice(0, 24), status: 'PASSENGER_DETAILS_SUBMITTED', contactName: 'a', contactEmail: 'a@x.test', contactPhone: '1', netFareTotal: 1, serviceFeeTotal: 0, totalAmount: 1, fareBreakdown: [] };
    // B2B without an agency
    await expect(db().insert(schema.bookings).values({ ...base, productType: 'BUS', channel: 'B2B' })).rejects.toThrow();
    // B2C with an agency
    await expect(db().insert(schema.bookings).values({ ...base, productType: 'BUS', channel: 'B2C', agencyId })).rejects.toThrow();
    // Flight missing flight fields
    await expect(db().insert(schema.bookings).values({ ...base, productType: 'FLIGHT', channel: 'B2C' })).rejects.toThrow();
    // Unknown product
    await expect(db().insert(schema.bookings).values({ ...base, productType: 'CRUISE', channel: 'B2C' })).rejects.toThrow();
    // Control: the same row is fine as a consumer bus booking (no flight fields needed)
    await expect(db().insert(schema.bookings).values({ ...base, productType: 'BUS', channel: 'B2C' })).resolves.toBeDefined();
  });

  it('creates non-flight headers in their initial status, with a timeline entry', async () => {
    const b = await db().transaction((tx) => insertBookingHeader(tx, header(), { type: 'system' }));
    expect(b).toMatchObject({ productType: 'BUS', channel: 'B2C', status: 'PASSENGER_DETAILS_SUBMITTED', airlineCode: null });
    expect(b.reference).toMatch(/^YH[A-Z0-9]{6}$/);
    const hist = await db().select().from(schema.bookingStatusHistory).where(eq(schema.bookingStatusHistory.bookingId, b.id));
    expect(hist).toHaveLength(1);
  });

  it('enforces each product’s own transitions', async () => {
    const esim = await db().transaction((tx) => insertBookingHeader(tx, header({ productType: 'ESIM' }), { type: 'system' }));
    await expect(db().transaction((tx) => transition(tx, esim.id, 'PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', { type: 'system' }))).rejects.toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
    });
    await db().transaction((tx) => transition(tx, esim.id, 'PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', { type: 'system' }));
    const [row] = await db().select().from(schema.bookings).where(eq(schema.bookings.id, esim.id));
    expect(row.status).toBe('PAYMENT_PENDING');
  });

  it('expires bus holds and eSIM payment windows', async () => {
    const past = new Date(Date.now() - 60_000);
    const bus = await db().transaction((tx) => insertBookingHeader(tx, header(), { type: 'system' }));
    await db().transaction(async (tx) => {
      await transition(tx, bus.id, 'PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', { type: 'system' });
      await transition(tx, bus.id, 'RESERVATION_PENDING', 'RESERVED', { type: 'system' }, 'Seats held', { holdExpiresAt: past });
    });
    const esim = await db().transaction((tx) => insertBookingHeader(tx, header({ productType: 'ESIM' }), { type: 'system' }));
    await db().transaction((tx) => transition(tx, esim.id, 'PASSENGER_DETAILS_SUBMITTED', 'PAYMENT_PENDING', { type: 'system' }, null, { holdExpiresAt: past }));
    const fresh = await db().transaction((tx) => insertBookingHeader(tx, header(), { type: 'system' }));
    await db().transaction(async (tx) => {
      await transition(tx, fresh.id, 'PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', { type: 'system' });
      await transition(tx, fresh.id, 'RESERVATION_PENDING', 'RESERVED', { type: 'system' }, null, { holdExpiresAt: new Date(Date.now() + 600_000) });
    });

    await expireHolds();
    const status = async (id: string) => (await db().select().from(schema.bookings).where(eq(schema.bookings.id, id)))[0].status;
    expect(await status(bus.id)).toBe('EXPIRED');
    expect(await status(esim.id)).toBe('EXPIRED');
    expect(await status(fresh.id)).toBe('RESERVED');
  });

  it('compensating refunds are capped at what was captured', async () => {
    const b = await db().transaction((tx) => insertBookingHeader(tx, header(), { type: 'system' }));
    const [pay] = await db()
      .insert(schema.payments)
      .values({ bookingId: b.id, gateway: 'dev', merchantReference: `M-${randomUUID().slice(0, 8)}`, status: 'SUCCESS', amount: 1050, verifiedAmount: 1000 })
      .returning();
    await expect(db().transaction((tx) => queueRefund(tx, { bookingId: b.id, payment: pay, amount: 1050, reason: 'x', actor: { type: 'system' } }))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const r = await db().transaction((tx) => queueRefund(tx, { bookingId: b.id, payment: pay, reason: 'Supplier failed', actor: { type: 'system' } }));
    expect(r).toMatchObject({ amount: 1000, status: 'REQUESTED' });
  });

  it('agency bookings need an approved agency, then run the normal flight flow', async () => {
    const owner = { channel: 'B2B' as const, agencyId, agencyUserId };
    await expect(db().transaction((tx) => insertBookingHeader(tx, header({ owner }), { type: 'agency', id: agencyUserId }))).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const staff = await insertStaff(h.db, 'approver@x.test', 'AGENCY_MANAGER', 'staff-password-123');
    await changeAgencyStatus(agencyId, 'UNDER_REVIEW', staff.id, 'Documents received');
    await changeAgencyStatus(agencyId, 'APPROVED', staff.id, 'KYC complete');

    const s = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(20), tripType: 'ONE_WAY', adults: 1, children: 0 });
    const created = await createBooking(
      h.ctx,
      {
        outboundOfferId: s.body.outbound[0].offerId,
        passengers: [{ paxType: 'ADULT', title: 'Mr', firstName: 'Ram', lastName: 'Shrestha', gender: 'MALE', nationality: 'NP' }],
        contact: { name: 'Ram Shrestha', email: 'ram@x.test', phone: '9851000001' },
        idempotencyKey: randomUUID(),
        owner,
      },
      { type: 'agency', id: agencyUserId },
    );
    expect(created).toMatchObject({ productType: 'FLIGHT', channel: 'B2B', agencyId, agencyUserId, userId: null });

    const ops = await opsAgent(h.app, h.db, 'ops@x.test', 'OPERATIONS_MANAGER');
    const list = await ops.get('/api/admin/bookings?channel=B2B');
    expect(list.status).toBe(200);
    expect(list.body.bookings.map((x: { reference: string }) => x.reference)).toEqual([created.reference]);
    expect(list.body.bookings[0]).toMatchObject({ channel: 'B2B', productType: 'FLIGHT' });
    const detail = await ops.get(`/api/admin/bookings/${created.reference}`);
    expect(detail.body.booking).toMatchObject({ channel: 'B2B', agency: { code: expect.stringMatching(/^AG\d{5}$/) } });
  });

  it('consumer bookings stay FLIGHT / B2C', async () => {
    const s = await h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(25), tripType: 'ONE_WAY', adults: 1, children: 0 });
    const c = await h
      .post('/api/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({
        outboundOfferId: s.body.outbound[0].offerId,
        passengers: [{ paxType: 'ADULT', title: 'Ms', firstName: 'Gita', lastName: 'Rai', gender: 'FEMALE', nationality: 'NP' }],
        contact: { name: 'Gita Rai', email: 'gita@x.test', phone: '9851000002' },
      });
    expect(c.body.booking).toMatchObject({ productType: 'FLIGHT', channel: 'B2C', agency: null, status: 'RESERVED' });
  });
});

describe('booking core migration (0005)', () => {
  it('backfills existing bookings as consumer flights', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = path.resolve(__dirname, '../../drizzle');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const pg = new PGlite();
    const run = async (f: string) => {
      for (const stmt of fs.readFileSync(path.join(dir, f), 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await pg.exec(stmt);
    };
    for (const f of files.filter((x) => x < '0005')) await run(f);
    await pg.exec(`
      insert into airlines (code, name, provider_code) values ('U4', 'Buddha Air', 'BUDDHA_AIR');
      insert into bookings (reference, idempotency_key, provider, airline_code, provider_transaction_id, status, trip_type, nationality, adults, children,
                            contact_name, contact_email, contact_phone, net_fare_total, service_fee_total, total_amount, fare_breakdown)
      values ('EYOLD001', 'k1', 'BUDDHA_AIR', 'U4', 'TX1', 'TICKETED', 'ONE_WAY', 'NP', 1, 0, 'Old', 'old@x.test', '1', 100, 10, 110, '[]');`);
    for (const f of files.filter((x) => x >= '0005')) await run(f);
    const r = await pg.query<{ product_type: string; channel: string; agency_id: string | null }>(`select product_type, channel, agency_id from bookings where reference = 'EYOLD001'`);
    expect(r.rows[0]).toEqual({ product_type: 'FLIGHT', channel: 'B2C', agency_id: null });
    await pg.close();
  });
});
