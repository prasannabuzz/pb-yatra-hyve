import { describe, expect, it } from 'vitest';
import { ageOn, freeLookUntil, insuranceCancellationTerms, insuranceDays } from '@yatrahyve/shared';
import { zoneOf } from '../../src/integrations/insurance/mock/mock-insurance.supplier';
import { insuranceCountries } from '../../src/modules/insurance/insurance.service';

/** 6.6 — travel insurance: days covered, ages, the free-look period and the test insurer's zones. */
describe('insurance rules (6.6)', () => {
  it('counts both dates and ages on the start date', () => {
    expect(insuranceDays('2026-12-20', '2026-12-20')).toBe(1);
    expect(insuranceDays('2026-12-20', '2027-01-02')).toBe(14);
    expect(ageOn('1990-12-21', '2026-12-20')).toBe(35);
    expect(ageOn('1990-12-20', '2026-12-20')).toBe(36);
    expect(ageOn('2000-02-29', '2027-02-28')).toBe(26);
  });

  it('ends the free-look period after its days, and never on or after the start of cover', () => {
    expect(freeLookUntil('2026-12-01', '2027-01-30', 15)).toBe('2026-12-15');
    expect(freeLookUntil('2026-12-01', '2026-12-10', 15)).toBe('2026-12-09');
    expect(freeLookUntil('2026-12-01', '2026-12-02', 15)).toBe('2026-12-01');
    expect(freeLookUntil('2026-12-01', '2026-12-01', 15)).toBeNull();
    expect(freeLookUntil('2026-12-01', '2027-01-30', 0)).toBeNull();
  });

  it('states the terms in words', () => {
    expect(insuranceCancellationTerms(15, '2026-12-15')[0]).toMatch(/cancel until 2026-12-15/);
    expect(insuranceCancellationTerms(15, null)[0]).toMatch(/within 15 days of issue/);
    expect(insuranceCancellationTerms(0, null)[0]).toMatch(/cannot be cancelled/);
    expect(insuranceCancellationTerms(15, null).at(-1)).toMatch(/service fee is not refunded/);
  });

  it('the test insurer picks a zone from the countries', () => {
    expect(zoneOf(['NP'])).toBe('NEPAL');
    expect(zoneOf(['NP', 'IN'])).toBe('ASIA');
    expect(zoneOf(['TH', 'AE'])).toBe('ASIA');
    expect(zoneOf(['TH', 'GB'])).toBe('WORLDWIDE_EXCL_US');
    expect(zoneOf(['GB', 'CA'])).toBe('WORLDWIDE');
  });

  it('lists each country once, Nepal first, without retired codes', () => {
    const list = insuranceCountries();
    expect(list[0]).toEqual({ code: 'NP', name: 'Nepal' });
    expect(new Set(list.map((c) => c.name)).size).toBe(list.length);
    for (const old of ['DY', 'HV', 'ZR', 'AN', 'BU', 'YU']) expect(list.some((c) => c.code === old)).toBe(false);
    for (const now of ['BJ', 'BF', 'CD', 'CW', 'MM', 'TH', 'US']) expect(list.some((c) => c.code === now)).toBe(true);
  });
});
