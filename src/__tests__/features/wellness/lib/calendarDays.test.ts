/**
 * Scenario: a health-platform source stores a wellness row only on a day with a reading, so
 * 1, 2 and 9 December are three rows eight days apart.
 *
 * Expected behaviour: the chart rows cover every calendar day, so a row's index is its day
 * offset, an N-day smoothing window spans N days, and a day with no load carries the last
 * known load rather than dropping to zero.
 */

import { calendarDays, carriedLoads } from '@/features/wellness/lib/calendarDays';
import { smoothDataPoints } from '@/shared/math/smoothing';

const row = (id: string, extra: Record<string, number> = {}) => ({ id, ...extra });

describe('calendarDays', () => {
  it('places rows at their day offset from the first date', () => {
    const days = calendarDays([row('2026-12-09'), row('2026-12-01'), row('2026-12-02')]);
    expect(days).toHaveLength(9);
    expect(days.map((d) => d.id).filter((id, i) => [0, 1, 8].includes(i))).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-09',
    ]);
    expect(days[3]).toEqual({ id: '2026-12-04' });
  });

  it('crosses a month and a year end without skipping or repeating a day', () => {
    expect(calendarDays([row('2026-12-30'), row('2027-01-02')]).map((d) => d.id)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('returns nothing for no rows and the row itself for one', () => {
    expect(calendarDays([])).toEqual([]);
    expect(calendarDays([row('2026-12-01', { hrv: 50 })])).toEqual([
      row('2026-12-01', { hrv: 50 }),
    ]);
  });

  it('keeps a seven-day window from reaching a reading seven days away', () => {
    const days = calendarDays([
      row('2026-12-01', { hrv: 40 }),
      row('2026-12-02', { hrv: 40 }),
      row('2026-12-09', { hrv: 80 }),
    ]);
    const raw = days.flatMap((d, x) =>
      d.hrv === undefined ? [] : [{ x, value: d.hrv, rawValue: d.hrv }]
    );
    const smoothed = smoothDataPoints(raw, 7);
    expect(smoothed[2]!.x).toBe(8);
    expect(smoothed[2]!.value).toBe(80);
  });
});

describe('carriedLoads', () => {
  it('carries the last known load over a row with none', () => {
    const loads = carriedLoads([
      row('2026-12-01', { ctl: 50, atl: 60 }),
      row('2026-12-02'),
      row('2026-12-03', { ctl: 52, atl: 58 }),
    ]);
    expect(loads).toEqual([
      { ctl: 50, atl: 60 },
      { ctl: 50, atl: 60 },
      { ctl: 52, atl: 58 },
    ]);
  });

  it('starts a leading gap at the first known load, and at zero when none exists', () => {
    expect(carriedLoads([row('2026-12-01'), row('2026-12-02', { ctl: 40, atl: 30 })])).toEqual([
      { ctl: 40, atl: 30 },
      { ctl: 40, atl: 30 },
    ]);
    expect(carriedLoads([row('2026-12-01')])).toEqual([{ ctl: 0, atl: 0 }]);
  });
});
