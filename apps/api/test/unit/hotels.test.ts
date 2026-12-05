import { describe, expect, it, vi } from 'vitest';
import { hotelNights, roomsLabel } from '@yatrahyve/shared';

vi.mock('../../src/core/http-client', () => ({ recordInProcessCall: async () => undefined }));
const { MockHotelSupplier } = await import('../../src/integrations/hotels/mock/mock-hotels.supplier');
const { cancellationPolicy, nepalWhen } = await import('../../src/modules/hotels/hotels.service');

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

describe('hotel helpers (6.4)', () => {
  it('counts nights and labels rooms', () => {
    expect(hotelNights('2026-12-30', '2027-01-02')).toBe(3);
    expect(roomsLabel([{ adults: 2, childAges: [5] }, { adults: 1, childAges: [] }])).toBe('2 rooms · 3 adults, 1 child');
    expect(roomsLabel([{ adults: 1, childAges: [] }])).toBe('1 room · 1 adult');
    expect(nepalWhen('2026-12-20T06:15:00.000Z')).toBe('20 Dec 2026, 12:00 (Nepal time)');
  });

  it('states a free-cancellation policy in rupees at the booking’s rate', () => {
    const p = cancellationPolicy(true, [{ from: iso(5 * 86_400_000), amount: 40 }, { from: iso(7 * 86_400_000), amount: 120 }], 135, 120, day(8));
    expect(p.refundable).toBe(true);
    expect(p.freeUntil).toBeTruthy();
    expect(p.charges.map((c) => c.amount)).toEqual([5400, 16200]);
    expect(p.summary[0]).toMatch(/^Free cancellation until/);
    expect(p.summary[1]).toMatch(/the hotel charges NPR 5,400/);
    expect(p.summary[2]).toMatch(/the whole stay is charged/);
    expect(p.summary.at(-1)).toBe('Our service fee is not refunded.');
  });

  it('once the deadline has passed there is no free cancellation; non-refundable says so', () => {
    const late = cancellationPolicy(true, [{ from: iso(-3600_000), amount: 40 }, { from: iso(86_400_000), amount: 120 }], null, 120, day(2));
    expect(late.freeUntil).toBeNull();
    expect(late.summary[0]).toMatch(/^Now: the hotel charges NPR 40/);
    const nr = cancellationPolicy(false, [{ from: iso(-60_000), amount: 120 }], 135, 120, day(9));
    expect(nr).toMatchObject({ refundable: false, freeUntil: null });
    expect(nr.summary[0]).toMatch(/Non-refundable/);
  });
});

describe('test hotel supplier (6.4)', () => {
  const s = new MockHotelSupplier();
  const q = (rooms = [{ adults: 2, childAges: [] as number[] }], destination = 'KTM') => ({ destination, checkIn: day(20), checkOut: day(23), rooms, nationality: 'NP' });

  it('gives the same rates for the same search, priced for every room, in dollars', async () => {
    const a = await s.search(q());
    const b = await s.search(q());
    expect(a.hotels.length).toBeGreaterThan(2);
    expect(a.hotels.map((h) => h.rates.map((r) => r.total))).toEqual(b.hotels.map((h) => h.rates.map((r) => r.total)));
    const rate = a.hotels[0].rates[0];
    expect(rate.currency).toBe('USD');
    expect(rate.roomTotals.reduce((x, y) => x + y, 0)).toBeCloseTo(rate.total, 2);
    const two = await s.search(q([{ adults: 2, childAges: [] }, { adults: 2, childAges: [] }]));
    const same = two.hotels[0].rates.find((r) => r.roomName === rate.roomName && r.board === rate.board && r.refundable === rate.refundable)!;
    expect(same.total).toBeCloseTo(rate.total * 2, 1);
  });

  it('offers only rooms that fit the guests, and the flexible rate cancels free until three days before', async () => {
    const big = await s.search(q([{ adults: 4, childAges: [3, 9] }]));
    expect(big.hotels.flatMap((h) => h.rates.map((r) => r.roomName)).every((n) => n === 'Family Suite')).toBe(true);
    const r = (await s.search(q())).hotels[0].rates.find((x) => x.refundable)!;
    expect(r.cancellation[0].from.getTime()).toBeGreaterThan(Date.now() + 16 * 86_400_000);
    expect(r.cancellation.at(-1)!.amount).toBe(r.total);
    const check = await s.checkRate(r.rateKey);
    expect(check).toMatchObject({ status: 'AVAILABLE', rate: { total: r.total } });
    expect((await s.checkRate('nonsense')).status).toBe('GONE');
  });
});
