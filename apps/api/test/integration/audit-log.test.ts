import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { AuditLogPage, BookingSummary, BusSeatLayout, BusTrip, SupportTicketView } from '@yatrahyve/shared';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';
import { schema } from '../../src/db/client';
import { MockBusSupplier } from '../../src/integrations/buses/mock/mock-bus.supplier';

/** 3.7 — the audit log viewer: filters, record links, CSV export, and an append-only table. */

const H = { 'X-Requested-With': 'yatrahyve' };
let h: Harness;
type Staff = Awaited<ReturnType<typeof opsAgent>>;
let admin: Staff; // Super Admin: audit.view
let cs: Staff; // Customer Support: no audit.view
let ticket: SupportTicketView;
let booking: BookingSummary;

beforeAll(async () => {
  h = await createHarness();
  MockBusSupplier.reset();
  admin = await opsAgent(h.app, h.db, 'audit-admin@example.com', 'SUPER_ADMIN');
  cs = await opsAgent(h.app, h.db, 'audit-cs@example.com', 'CUSTOMER_SUPPORT');

  // Some history: a support reply, a booking note, and a refused sign-in.
  const v = supertest.agent(h.app);
  const t = await v.post('/api/support/tickets').set(H).send({ category: 'OTHER', subject: 'Trekking permits?', message: 'Do you sell them?', contact: { name: 'Hari KC', email: 'hari-audit@example.com' } });
  expect(t.status).toBe(201);
  ticket = t.body.ticket;
  expect((await cs.post(`/api/admin/support/tickets/${ticket.reference}/messages`).send({ body: 'Not yet, sorry.' })).status).toBe(200);

  const s = await h.get(`/api/bus/search?origin=KTM&destination=PKR&date=${futureDate(20)}`);
  const trip = s.body.trips[0] as BusTrip;
  const l = (await h.get(`/api/bus/trips/${trip.tripId}/seats`)).body as BusSeatLayout;
  const seat = l.seats.find((x) => x.status === 'AVAILABLE' && !x.womenOnly)!;
  const b = await v
    .post('/api/bus/bookings')
    .set(H)
    .set('Idempotency-Key', randomUUID())
    .send({
      tripId: trip.tripId,
      boardingPointId: trip.boardingPoints[0].id,
      droppingPointId: trip.droppingPoints[0].id,
      passengers: [{ seatNumber: seat.number, title: 'Mr', firstName: 'Ram', lastName: 'Thapa', gender: 'MALE', age: 40 }],
      contact: { name: 'Ram Thapa', email: 'ram-audit@example.com', phone: '9841000003' },
    });
  expect(b.status).toBe(201);
  booking = b.body.booking;
  expect((await admin.post(`/api/admin/bookings/${booking.reference}/notes`).send({ body: 'Called the customer about pickup.' })).status).toBe(201);

  await supertest(h.app).post('/api/admin/auth/login').set(H).send({ email: 'audit-cs@example.com', password: 'wrong-password' });
}, 60_000);
afterAll(async () => {
  await h.close();
});

const list = async (qs = '') => {
  const r = await admin.get(`/api/admin/audit-logs${qs}`);
  expect(r.status).toBe(200);
  return r.body as AuditLogPage;
};

describe('audit log viewer (3.7)', () => {
  it('needs audit.view', async () => {
    expect((await cs.get('/api/admin/audit-logs')).status).toBe(403);
    expect((await cs.get('/api/admin/audit-logs/export')).status).toBe(403);
  });

  it('lists the last 30 days, newest first, with names and record links', async () => {
    const p = await list();
    expect(p.total).toBeGreaterThanOrEqual(4);
    const times = p.logs.map((x) => x.at);
    expect([...times].sort().reverse()).toEqual(times);

    const reply = p.logs.find((x) => x.action === 'support.ticket.reply')!;
    expect(reply).toMatchObject({ actorType: 'staff', actorName: 'CUSTOMER_SUPPORT', entityType: 'support_ticket', entityLabel: ticket.reference, entityPath: `/support/${ticket.reference}` });

    const note = p.logs.find((x) => x.action === 'admin.booking.note')!;
    expect(note).toMatchObject({ actorName: 'SUPER_ADMIN', entityLabel: booking.reference, entityPath: `/bookings/${booking.reference}` });

    expect(p.facets.areas.map((a) => a.area)).toEqual(expect.arrayContaining(['support', 'admin']));
    // Sign-ins are on the trail: the successful ones under the person, the refused one anonymous.
    expect(p.logs.find((x) => x.action === 'admin.login' && x.actorName === 'SUPER_ADMIN')).toBeTruthy();
    expect(p.facets.areas.find((a) => a.area === 'support')!.label).toBe('Support');
    expect(p.facets.staff.map((s) => s.name)).toEqual(expect.arrayContaining(['CUSTOMER_SUPPORT', 'SUPER_ADMIN']));
  });

  it('filters by area, action, person, record and text', async () => {
    const support = await list('?area=support');
    expect(support.logs.length).toBeGreaterThan(0);
    expect(support.logs.every((x) => x.action.startsWith('support.'))).toBe(true);

    expect((await list('?action=admin.booking.note')).logs.map((x) => x.action)).toEqual(['admin.booking.note']);

    const [csRow] = await h.db.select({ id: schema.staffUsers.id }).from(schema.staffUsers).where(eq(schema.staffUsers.email, 'audit-cs@example.com'));
    const mine = await list(`?actorId=${csRow.id}`);
    expect(mine.logs.length).toBeGreaterThan(0);
    expect(mine.logs.every((x) => x.actorId === csRow.id)).toBe(true);

    const [bRow] = await h.db.select({ id: schema.bookings.id }).from(schema.bookings).where(eq(schema.bookings.reference, booking.reference));
    const rec = await list(`?entityType=booking&entityId=${bRow.id}`);
    expect(rec.logs.map((x) => x.action)).toContain('admin.booking.note');
    expect(rec.logs.every((x) => x.entityId === bRow.id)).toBe(true);

    const anon = await list('?actorType=anonymous');
    expect(anon.logs.map((x) => x.action)).toContain('admin.login_failed');
    expect(anon.logs.every((x) => x.actorType === 'anonymous')).toBe(true);
    // Text search looks in the details too ("Called the customer" is not stored; the note length is).
    expect((await list('?q=booking.note')).logs.length).toBe(1);
    // A LIKE wildcard is matched literally.
    expect((await list('?q=%25')).total).toBe(0);
  });

  it('pages', async () => {
    const all = await list('?pageSize=100');
    const p1 = await list('?pageSize=2&page=1');
    const p2 = await list('?pageSize=2&page=2');
    expect(p1.total).toBe(all.total);
    expect([...p1.logs, ...p2.logs].map((x) => x.id)).toEqual(all.logs.slice(0, 4).map((x) => x.id));
  });

  it('a period with nothing in it, and bad input', async () => {
    const old = await list('?from=2020-01-01&to=2020-01-31');
    expect(old).toMatchObject({ from: '2020-01-01', to: '2020-01-31', total: 0, logs: [] });
    expect((await admin.get('/api/admin/audit-logs?from=2026-12-03&to=2026-12-01')).status).toBe(400);
    expect((await admin.get('/api/admin/audit-logs?from=2024-01-01&to=2025-06-01')).status).toBe(400);
    expect((await admin.get('/api/admin/audit-logs?actorType=robot')).status).toBe(400);
    expect((await admin.get('/api/admin/audit-logs?area=DROP%20TABLE')).status).toBe(400);
  });

  it('exports the filtered log as CSV, and the export is itself audited', async () => {
    const r = await admin.get('/api/admin/audit-logs/export?area=support');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toMatch(/yatrahyve-audit-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv/);
    const lines = r.text.trim().split('\r\n');
    expect(lines[0]).toBe('Time (UTC),Area,Action,Actor type,Actor,Actor ID,Record type,Record,Record ID,IP,Details');
    expect(lines.length - 1).toBe(Number(r.headers['x-export-rows']));
    expect(lines.slice(1).every((l) => l.includes(',Support,support.'))).toBe(true);
    expect(r.text).toContain(ticket.reference);

    const [entry] = (await list('?action=audit.export')).logs;
    expect(entry).toMatchObject({ actorName: 'SUPER_ADMIN', action: 'audit.export' });
    expect(entry.metadata).toMatchObject({ area: 'support', rows: lines.length - 1, truncated: false });
  });

  it('the audit table is append-only', async () => {
    const [row] = await h.db.select().from(schema.auditLogs).limit(1);
    await expect(h.db.update(schema.auditLogs).set({ action: 'tampered' }).where(eq(schema.auditLogs.id, row.id))).rejects.toThrow();
    await expect(h.db.delete(schema.auditLogs).where(eq(schema.auditLogs.id, row.id))).rejects.toThrow();
  });
});
