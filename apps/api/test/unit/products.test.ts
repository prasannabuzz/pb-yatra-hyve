import { describe, expect, it } from 'vitest';
import { OFFERINGS, PRODUCT_LIFECYCLES, PRODUCT_TYPES, convertToNpr, passportProblem } from '@yatrahyve/shared';
import { assertPassportValid, travelDocumentSchema } from '../../src/modules/bookings/travel-documents';

describe('passports (6.1)', () => {
  it('needs the passport valid after the trip, plus six months by default', () => {
    expect(passportProblem('2027-08-01', '2027-01-31')).toBeNull();
    expect(passportProblem('2027-07-30', '2027-01-31')).toMatch(/6 months after the trip \(until at least 2027-07-31\)/);
    expect(passportProblem('2027-01-31', '2027-01-31')).toMatch(/expires before the end of the trip/);
    expect(passportProblem('2027-02-01', '2027-01-31', 0)).toBeNull();
    expect(passportProblem('31/01/2027', '2027-01-31')).toMatch(/YYYY-MM-DD/);
  });

  it('normalises the number and names the traveller in errors', () => {
    expect(travelDocumentSchema.parse({ type: 'PASSPORT', number: 'pa 123-4567', country: 'np', expiry: '2031-04-30' })).toEqual({ type: 'PASSPORT', number: 'PA1234567', country: 'NP', expiry: '2031-04-30' });
    expect(travelDocumentSchema.safeParse({ type: 'PASSPORT', number: '12', country: 'NP', expiry: '2031-04-30' }).success).toBe(false);
    expect(() => assertPassportValid({ type: 'PASSPORT', number: 'PA1234567', country: 'NP', expiry: '2027-03-01' }, '2027-01-31', 'Sita Rai')).toThrow(/^Sita Rai: /);
  });
});

describe('products (6.1)', () => {
  it('has a lifecycle for every product type and an offering type that exists', () => {
    for (const p of PRODUCT_TYPES) expect(PRODUCT_LIFECYCLES[p].product).toBe(p);
    for (const o of OFFERINGS) expect(PRODUCT_TYPES).toContain(o.productType);
    expect(OFFERINGS.filter((o) => o.built).map((o) => o.code)).toEqual(['FLIGHT_DOMESTIC', 'BUS', 'FLIGHT_INTERNATIONAL', 'ESIM', 'HOTEL', 'TOUR', 'INSURANCE', 'RENTAL']);
  });

  it('converts to the paisa', () => {
    expect(convertToNpr(19.99, 138.975)).toBe(2778.11);
    expect(convertToNpr(1000, 0.9132)).toBe(913.2);
  });
});
