/**
 * Scenario: the engine stores `start_date_local` as a zoneless wall clock
 * stamped as UTC, and the screens built their window bounds from true instants.
 *
 * Expected behaviour: every bound is a wall-clock stamp, so the same local day
 * resolves to the same number in every timezone.
 */

import { formatWeekRange, getMonday, getSunday } from '@/shared/format/format';
import { startDateLocalToEpochSeconds } from '@/shared/time/startDate';
import { periodWindow, trailingDays } from '@/shared/time/trailingWeeks';

/** A local `Date` for wall-clock fields, which is what the device clock gives. */
function local(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

describe('the trailing days window', () => {
  it('runs `days` calendar days, from the start of the first to the end of today, in wall clock', () => {
    const { startTs, endTs } = trailingDays(7, local(2026, 9, 21, 15, 40));

    expect(startTs).toBe(startDateLocalToEpochSeconds('2026-09-15T00:00:00'));
    expect(endTs).toBe(startDateLocalToEpochSeconds('2026-09-21T23:59:59'));
  });

  it('holds an activity from the first and from the last day, and drops the day before', () => {
    const { startTs, endTs } = trailingDays(7, local(2026, 9, 21, 15, 40));
    const stamp = (iso: string) => startDateLocalToEpochSeconds(iso);

    expect(stamp('2026-09-15T00:30:00')).toBeGreaterThanOrEqual(startTs);
    expect(stamp('2026-09-21T23:00:00')).toBeLessThanOrEqual(endTs);
    expect(stamp('2026-09-14T23:30:00')).toBeLessThan(startTs);
  });
});

describe('the period window', () => {
  it('spans exactly seven local days for 7d, today among them', () => {
    const window = periodWindow('7d', local(2026, 12, 13, 15));

    expect([window.oldest, window.newest]).toEqual(['2026-12-07', '2026-12-13']);
    expect(window.startTs).toBe(startDateLocalToEpochSeconds('2026-12-07T00:00:00'));
    expect(window.endTs).toBe(startDateLocalToEpochSeconds('2026-12-13T23:59:59'));
  });

  it('spans PERIOD_DAYS days for 1m and holds the same days dated and stamped', () => {
    const window = periodWindow('1m', local(2026, 12, 13, 15));

    expect([window.oldest, window.newest]).toEqual(['2026-11-14', '2026-12-13']);
    expect(window.endTs - window.startTs + 1).toBe(30 * 86400);
  });

  it('counts calendar days across a month and year boundary', () => {
    const window = trailingDays(28, local(2027, 1, 5, 9));

    expect([window.oldest, window.newest]).toEqual(['2026-12-09', '2027-01-05']);
  });
});

describe('the calendar week around a date', () => {
  it('starts on the Monday and ends on the Sunday, for a Monday, a Saturday and a Sunday', () => {
    for (const day of [19, 24, 25]) {
      const date = new Date(2026, 0, day, 14, 0, 0);
      const monday = getMonday(date);
      const sunday = getSunday(date);
      expect([monday.getMonth(), monday.getDate(), monday.getHours()]).toEqual([0, 19, 0]);
      expect([sunday.getMonth(), sunday.getDate()]).toEqual([0, 25]);
      expect(formatWeekRange(monday, 'en-AU')).toBe('19–25 Jan');
    }
  });

  it('reaches back across a month boundary from a Sunday', () => {
    const monday = getMonday(new Date(2026, 1, 1));
    expect([monday.getMonth(), monday.getDate()]).toEqual([0, 26]);
  });

  it('keeps an activity inside the week that its Saturday falls in', () => {
    const saturday = new Date(2026, 0, 24, 23, 59, 0);
    const start = getMonday(saturday).getTime();
    const end = getSunday(saturday).getTime() + 24 * 60 * 60 * 1000 - 1;
    expect(saturday.getTime()).toBeGreaterThanOrEqual(start);
    expect(saturday.getTime()).toBeLessThanOrEqual(end);
  });
});
