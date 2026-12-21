/**
 * Scenario: five pickers answered "what is a period" with five key sets, five
 * label sets, four day tables and their own arithmetic, so seven days had five
 * names and a month was thirty days on one tab and a calendar month on another.
 *
 * Expected behaviour: one `Period` type, one label set in every locale and one
 * day table, and every picker in the app draws its options from it.
 */

import {
  PERIOD_DAYS,
  SPAN_PERIODS,
  periodRangeDays,
  periodStart,
  type Period,
} from '@/shared/app/period';
import { RANGE_DAYS } from '@/features/routes/constants';
import { timeRangeToDays } from '@/features/wellness/hooks/useWellness';

const DAY_MS = 86_400_000;

describe('what a period is', () => {
  it('counts a week, a month and a year the same way everywhere', () => {
    expect(PERIOD_DAYS).toEqual({ '7d': 7, '1m': 30, '3m': 90, '6m': 180, '1y': 365 });
    for (const period of SPAN_PERIODS) {
      expect(timeRangeToDays(period)).toBe(PERIOD_DAYS[period]);
    }
    for (const period of ['1m', '3m', '6m', '1y'] as const) {
      expect(RANGE_DAYS[period]).toBe(PERIOD_DAYS[period]);
    }
  });

  it('gives the engine zero for all, which is how it says no limit', () => {
    expect(periodRangeDays('all')).toBe(0);
    expect(RANGE_DAYS.all).toBe(0);
    expect(periodRangeDays('7d')).toBe(7);
  });

  it.each([
    ['2026-01-31T12:00:00Z', '1m'],
    ['2026-03-31T12:00:00Z', '1m'],
    ['2024-02-29T12:00:00Z', '1y'],
    ['2026-05-15T12:00:00Z', '7d'],
  ])('starts %s minus %s exactly that many days back, no calendar overflow', (now, period) => {
    const at = new Date(now);
    const start = periodStart(period as Period, at);
    expect(Math.round((at.getTime() - start.getTime()) / DAY_MS)).toBe(
      PERIOD_DAYS[period as keyof typeof PERIOD_DAYS]
    );
  });
});
