import { describe, expect, it } from 'vitest';
import { addDays, tourCancellationSummary, tourDurationLabel } from '@yatrahyve/shared';

describe('tour helpers (6.5)', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('labels durations in days or hours', () => {
    expect(tourDurationLabel({ durationDays: 1, durationHours: 6 })).toBe('6 hours');
    expect(tourDurationLabel({ durationDays: 1, durationHours: null })).toBe('1 day');
    expect(tourDurationLabel({ durationDays: 4, durationHours: null })).toBe('4 days');
  });

  it('states the cancellation terms in words, with the last free day', () => {
    expect(tourCancellationSummary({ freeDays: 7, chargePercent: 40 }, '2026-12-20')).toEqual([
      'Free cancellation until 7 days before departure (by the end of 2026-12-13).',
      'After that, the operator keeps 40% of the tour price.',
      'No cancellations on or after the departure date; no-shows are not refunded.',
      'Our service fee is not refunded.',
    ]);
    expect(tourCancellationSummary({ freeDays: 1, chargePercent: 100 })[1]).toBe('After that, nothing is refunded.');
    expect(tourCancellationSummary({ freeDays: 0, chargePercent: 100 })[0]).toBe('Non-refundable: nothing is refunded if you cancel.');
    expect(tourCancellationSummary({ freeDays: 0, chargePercent: 25 })[0]).toBe('If you cancel, the operator keeps 25% of the tour price.');
    expect(tourCancellationSummary({ freeDays: 0, chargePercent: 0 })[0]).toBe('Free cancellation until the day before departure.');
  });
});
