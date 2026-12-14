import {
  addDaysToDay,
  dayEndEpochSeconds,
  dayStartEpochSeconds,
  startDateLocalToEpochSeconds,
  localDayEndEpochSeconds,
  localDayStartEpochSeconds,
  wallClockSecondsToLocalDate,
  localWallClockToEpochSeconds,
} from '@/shared/time/startDate';
import { atUtcOffset } from '@/__tests__/__shared__/fixedOffsetDate';
import { buildInsightsParams } from '@/features/insights/lib/insightsParams';

jest.mock('@/features/routes/stores/RouteSettingsStore', () => ({
  isRouteMatchingEnabled: () => mockRouteMatching(),
}));

const ZONES = [0, 10, -7];

const inZone = <T>(offset: number, fn: () => T): T => atUtcOffset(offset, fn);

const DAY_START = Date.UTC(2026, 10, 5) / 1000;

const FIXTURES: [string, number][] = [
  ['2026-08-22T18:30:00', 1787423400],
  ['2026-01-01T00:00:00', 1767225600],
  ['2026-12-31T23:59:59', 1798761599],
  ['2026-06-15T12:00:00.000', 1781524800],
  ['2024-02-29T06:45:30', 1709189130],
];

const mockRouteMatching = jest.fn(() => false);

const withTz = <T>(offset: number, run: () => T): T => atUtcOffset(offset, run);

/**
 * Scenario: feed windows are epoch bounds compared against dates the engine
 * stamps as wall clock reinterpreted as UTC.
 * Expected behaviour: the bounds never move with the device timezone, so an
 * evening ride in UTC+10 stays on its own day and no day falls between pages.
 */

/** UTC, Sydney and Los Angeles as fixed offsets in hours, so no daylight saving applies. */

describe('calendar day windows', () => {
  it('bounds a day the same way in every timezone', () => {
    const starts = ZONES.map((tz) => inZone(tz, () => dayStartEpochSeconds('2026-08-22')));
    const ends = ZONES.map((tz) => inZone(tz, () => dayEndEpochSeconds('2026-08-22')));

    expect(new Set(starts).size).toBe(1);
    expect(new Set(ends).size).toBe(1);
    expect(ends[0] - starts[0]).toBe(86399);
  });

  it('includes an evening activity in its own day', () => {
    const stamp = startDateLocalToEpochSeconds('2026-08-22T18:30:00')!;

    for (const tz of ZONES) {
      const [start, end] = inZone(tz, () => [
        dayStartEpochSeconds('2026-08-22'),
        dayEndEpochSeconds('2026-08-22'),
      ]);
      expect(stamp).toBeGreaterThanOrEqual(start);
      expect(stamp).toBeLessThanOrEqual(end);
    }
  });

  it('steps pages without leaving a gap or an overlap', () => {
    for (const tz of ZONES) {
      inZone(tz, () => {
        const oldest = '2026-03-02';
        const nextEnd = addDaysToDay(oldest, -1);
        expect(nextEnd).toBe('2026-03-01');
        expect(dayEndEpochSeconds(nextEnd) + 1).toBe(dayStartEpochSeconds(oldest));
        expect(addDaysToDay(nextEnd, -30)).toBe('2026-01-30');
      });
    }
  });
});

describe('localDayEpochSeconds', () => {
  /**
   * Scenario: a local calendar date becomes the window bounds the engine reads,
   * in the same wall-clock-as-UTC space as its stored dates, and an engine date
   * is read back as the local date its wall clock names.
   * Expected behaviour: 5 Nov 00:00 and 23:59:59 map to `Date.UTC(2026, 10, 5)`
   * seconds at any device offset, east or west of Greenwich, and a stamp reads
   * back as the wall-clock day it was written with.
   */

  describe.each([
    ['Sydney', 11],
    ['Los Angeles', -8],
    ['UTC', 0],
  ])('local day bounds at the %s offset', (_zone, offset) => {
    it('starts the day at its wall-clock midnight', () => {
      const start = atUtcOffset(offset, () =>
        localDayStartEpochSeconds(new Date(2026, 10, 5, 15, 30))
      );
      expect(start).toBe(DAY_START);
    });

    it('ends the day at 23:59:59', () => {
      const end = atUtcOffset(offset, () => localDayEndEpochSeconds(new Date(2026, 10, 5, 0, 0)));
      expect(end).toBe(DAY_START + 86_399);
    });
  });

  describe.each([
    // Early morning west of Greenwich: read as UTC-local, the stamp lands on the day before.
    {
      zone: 'Los Angeles',
      offset: -8,
      stamp: Date.UTC(2026, 10, 5, 0, 30),
      day: 5,
      hour: 0,
      minute: 30,
    },
    // Late evening east of Greenwich: read as UTC-local, the stamp lands on the day after.
    {
      zone: 'Sydney',
      offset: 11,
      stamp: Date.UTC(2026, 10, 5, 23, 30),
      day: 5,
      hour: 23,
      minute: 30,
    },
  ])('an engine stamp read back at the $zone offset', ({ offset, stamp, day, hour, minute }) => {
    it('is the local date and time its wall clock names', () => {
      const read = atUtcOffset(offset, () => {
        const local = wallClockSecondsToLocalDate(stamp / 1000);
        return {
          year: local.getFullYear(),
          month: local.getMonth(),
          day: local.getDate(),
          hour: local.getHours(),
          minute: local.getMinutes(),
        };
      });
      expect(read).toEqual({ year: 2026, month: 10, day, hour, minute });
    });
  });
});

/**
 * Scenario: `activity_metrics.date` is written by both TypeScript and Rust.
 * Expected behaviour: identical epoch seconds for the same `start_date_local`,
 * independent of the device timezone, since the source string carries no zone.
 * The same fixtures are asserted in `start_date_parity_tests` in net/sync/mod.rs.
 */

describe('start_date_local to epoch seconds', () => {
  it.each(FIXTURES)('parses %s', (input, expected) => {
    expect(startDateLocalToEpochSeconds(input)).toBe(expected);
  });

  it('does not shift with the device timezone', () => {
    const readings = [0, 1, 12, -7].map((offset) =>
      atUtcOffset(offset, () => startDateLocalToEpochSeconds('2026-08-22T18:30:00'))
    );
    expect(new Set(readings).size).toBe(1);
  });

  vaultIt('returns null for missing or unparseable input', () => {
    expect(startDateLocalToEpochSeconds(null)).toBeNull();
    expect(startDateLocalToEpochSeconds(undefined)).toBeNull();
    expect(startDateLocalToEpochSeconds('')).toBeNull();
    expect(startDateLocalToEpochSeconds('not a date')).toBeNull();
  });
});

describe('weekWindowTimebase', () => {
  /**
   * Scenario: the device clock is converted into the wall-clock stamps the
   * engine compares against `activity_metrics.date`.
   */

  describe('insights params section switch', () => {
    vaultIt('asks for sections only with route matching on', () => {
      mockRouteMatching.mockReturnValue(false);
      expect(buildInsightsParams().includeSections).toBe(false);
      mockRouteMatching.mockReturnValue(true);
      expect(buildInsightsParams().includeSections).toBe(true);
      mockRouteMatching.mockReturnValue(false);
    });
  });

  describe('week window timebase', () => {
    it('stamps local midnight as UTC midnight', () => {
      for (const tz of [10, -7, 0]) {
        const seconds = withTz(tz, () => {
          const midnight = new Date(2026, 7, 24);
          return localWallClockToEpochSeconds(midnight);
        });
        expect(new Date(seconds * 1000).toISOString()).toBe('2026-08-24T00:00:00.000Z');
      }
    });

    it('keeps the athlete calendar date for an evening ride in UTC+10', () => {
      const evening = withTz(10, () =>
        localWallClockToEpochSeconds(new Date(2026, 7, 26, 19, 30, 0))
      );
      expect(new Date(evening * 1000).toISOString()).toBe('2026-08-26T19:30:00.000Z');
    });

    it.each([10, -7])('stamps today at local midnight at UTC offset %d', (tz) => {
      const params = withTz(tz, () => buildInsightsParams());
      expect(new Date(Number(params.todayStart) * 1000).toISOString()).toMatch(/T00:00:00\.000Z$/);
    });
  });
});

describe('an impossible calendar day', () => {
  it('has no epoch and is passed through unshifted', () => {
    expect(dayStartEpochSeconds('2026-02-31')).toBeNaN();
    expect(dayEndEpochSeconds('2026-02-31')).toBeNaN();
    expect(addDaysToDay('2026-02-30', 1)).toBe('2026-02-30');
  });

  it('keeps a real leap day', () => {
    expect(addDaysToDay('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDaysToDay('2026-02-28', 1)).toBe('2026-03-01');
  });
});
