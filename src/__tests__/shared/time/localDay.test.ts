import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';
import {
  formatRelativeDate,
  getMonday,
  getSunday,
  formatShortDate,
  formatShortDateWithWeekday,
  formatMonth,
  formatMonthYear,
  formatFullDate,
  formatFullDateWithWeekday,
  formatEpochDayUtc,
  formatEpochDayUtcWithYear,
  parseDayString,
} from '@/shared/format/format';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/i18n',
    [
      () => jest.requireActual('@/i18n'),
      () => ({
        getCurrentLanguage: () => 'en-AU',
        i18n: { t: (key: string) => key },
      }),
    ],
    1
  )
);

function dateHandedToIntl(format: (d: string) => string, day: string): Date {
  let seen = new Date(NaN);
  const original = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format');
  Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
    configurable: true,
    get: () => (date?: Date | number) => {
      seen = new Date(date ?? NaN);
      return '';
    },
  });
  try {
    format(day);
  } finally {
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', original!);
  }
  return seen;
}

const localMidnight = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();

afterAll(settleVariants);

describe('localDay', () => {
  beforeAll(() => {
    useVariant('@/i18n', 0);
  });

  describe('parseDay', () => {
    it('reads a real calendar day into its parts', () => {
      expect(parseDay('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    });

    it('refuses a day the calendar does not have rather than rolling it into the next month', () => {
      expect(parseDay('2026-02-31')).toBeNull();
      expect(parseDay('2026-02-29')).toBeNull();
      expect(parseDay('2026-13-01')).toBeNull();
    });

    it('refuses text that is not a day', () => {
      expect(parseDay('2026-2-3')).toBeNull();
      expect(parseDay('')).toBeNull();
    });
  });

  describe('addLocalDays', () => {
    it('moves a date back across a month boundary', () => {
      expect(addLocalDays(new Date(2026, 2, 1, 9, 30), -1)).toEqual(new Date(2026, 1, 28, 9, 30));
    });

    it('moves a date forward across a year boundary', () => {
      expect(addLocalDays(new Date(2026, 11, 31, 23, 0), 1)).toEqual(new Date(2027, 0, 1, 23, 0));
    });

    it('keeps the wall-clock time across a daylight-saving change', () => {
      const shifted = addLocalDays(new Date(2026, 2, 28, 12, 0), 2);
      expect(shifted.getDate()).toBe(30);
      expect(shifted.getHours()).toBe(12);
    });

    it('reads whole weeks as seven days each', () => {
      expect(addLocalDays(new Date(2026, 5, 10, 8), -3 * 7)).toEqual(new Date(2026, 4, 20, 8));
    });

    it('returns a separate date when the shift is zero', () => {
      const date = new Date(2026, 5, 10, 8);
      const shifted = addLocalDays(date, 0);
      expect(shifted).toEqual(date);
      expect(shifted).not.toBe(date);
    });

    it('leaves the date it was given unchanged', () => {
      const date = new Date(2026, 5, 10, 8);
      addLocalDays(date, -27);
      expect(date).toEqual(new Date(2026, 5, 10, 8));
    });
  });
});

describe('temporalBoundary', () => {
  beforeAll(() => {
    useVariant('@/i18n', 0);
  });

  /**
   * Temporal boundary tests.
   * Tests date-dependent formatting and calculation at dangerous boundaries:
   * year-end transitions, leap years, DST edges, ISO week boundaries.
   */

  describe('temporal boundaries', () => {
    describe('leap year', () => {
      it('formatLocalDate handles Feb 29 on leap year', () => {
        const leapDay = new Date('2024-02-29T12:00:00');
        const result = formatLocalDate(leapDay);
        expect(result).toBe('2024-02-29');
      });
    });

    describe('ISO week boundaries', () => {
      it('getMonday returns correct Monday for Jan 1 that falls mid-week', () => {
        // Jan 1, 2025 is a Wednesday
        const jan1 = new Date('2025-01-01T12:00:00');
        const monday = getMonday(jan1);
        expect(monday.getDate()).toBe(30); // Dec 30, 2024
        expect(monday.getMonth()).toBe(11); // December (0-indexed)
        expect(monday.getFullYear()).toBe(2024);
      });

      it('getSunday returns correct Sunday for Jan 1 that falls mid-week', () => {
        // Jan 1, 2025 is a Wednesday
        const jan1 = new Date('2025-01-01T12:00:00');
        const sunday = getSunday(jan1);
        expect(sunday.getDate()).toBe(5); // Jan 5, 2025
        expect(sunday.getMonth()).toBe(0); // January
      });

      it('getMonday handles Sunday correctly', () => {
        // Sunday Jan 5, 2025
        const sunday = new Date('2025-01-05T12:00:00');
        const monday = getMonday(sunday);
        // Monday of this week should be Dec 30, 2024
        expect(monday.getDate()).toBe(30);
        expect(monday.getMonth()).toBe(11); // December
      });

      it('getMonday handles Monday correctly (returns same day)', () => {
        const monday = new Date('2025-01-06T12:00:00');
        const result = getMonday(monday);
        expect(result.getDate()).toBe(6);
        expect(result.getMonth()).toBe(0);
      });
    });

    describe('edge time values', () => {
      it('formatLocalDate keeps midnight and the last millisecond on the same day', () => {
        expect(formatLocalDate(new Date('2026-01-15T00:00:00'))).toBe('2026-01-15');
        expect(formatLocalDate(new Date('2026-01-15T23:59:59.999'))).toBe('2026-01-15');
      });

      it('formatLocalDate zero-pads single-digit months and days', () => {
        expect(formatLocalDate(new Date('2026-03-07T12:00:00'))).toBe('2026-03-07');
      });
    });
  });
});

describe('dayStringsRenderTheirOwnDay', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
  });

  /**
   * Scenario: the fitness charts label their points with a `YYYY-MM-DD` day
   * string, and the strength list labels a set with a wall-clock stamp the
   * engine stores as UTC.
   *
   * Expected behaviour: both render the day they name, wherever the athlete is.
   * `new Date('2026-03-14')` parses as UTC midnight, so west of Greenwich it is
   * the 13th by the time it reaches the formatter.
   *
   * **The assertions do not move the timezone, on purpose.** Jest freezes the
   * process zone: `process.env.TZ` set inside a test changes neither `Date` nor
   * `Intl`, so a test that sets it and reads a rendered string is asserting
   * against the box's own zone whatever it claims. The first draft of this file
   * did exactly that and passed against the unfixed code. What is asserted
   * instead is the property itself, that the instant a day string resolves to is
   * the same instant `new Date(y, m - 1, d)` gives, which is true in every zone
   * and false in every zone but UTC before the fix.
   */

  /**
   * The Date a formatter hands to Intl, whatever it renders. Read at
   * `Intl.DateTimeFormat.prototype.format`, which every date the app prints goes
   * through, so it holds whichever formatter instance was built or reused.
   */

  describe('a day string resolves to its own local day', () => {
    it.each([
      ['formatShortDate', formatShortDate],
      ['formatShortDateWithWeekday', formatShortDateWithWeekday],
      ['formatMonth', formatMonth],
      ['formatMonthYear', formatMonthYear],
      ['formatFullDate', formatFullDate],
      ['formatFullDateWithWeekday', formatFullDateWithWeekday],
    ])('%s', (_name, format) => {
      expect(dateHandedToIntl(format, '2026-03-14').getTime()).toBe(localMidnight(2026, 3, 14));
    });

    /** The first of a month is where an off-by-one day changes the month too. */
    it('does not fall back a month on the first', () => {
      expect(dateHandedToIntl(formatMonth, '2026-03-01').getTime()).toBe(localMidnight(2026, 3, 1));
    });

    it('does not fall back a month on the first for the month and year label', () => {
      expect(dateHandedToIntl(formatMonthYear, '2026-06-01').getTime()).toBe(
        localMidnight(2026, 6, 1)
      );
    });

    /** And the first of January changes the year. */
    it('does not fall back a year on New Year', () => {
      expect(dateHandedToIntl(formatFullDate, '2026-01-01').getTime()).toBe(
        localMidnight(2026, 1, 1)
      );
    });

    /** A full timestamp is an instant, not a day, and keeps its old meaning. */
    it('still treats a timestamp as an instant', () => {
      expect(dateHandedToIntl(formatShortDate, '2026-03-14T12:00:00Z').toISOString()).toBe(
        '2026-03-14T12:00:00.000Z'
      );
    });
  });

  describe('formatRelativeDate', () => {
    it('hands Intl the local day for a bare day', () => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 8, 21, 12));
      try {
        expect(dateHandedToIntl(formatRelativeDate, '2026-08-10').getTime()).toBe(
          localMidnight(2026, 8, 10)
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('keeps an instant as an instant', () => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 8, 21, 12));
      try {
        expect(dateHandedToIntl(formatRelativeDate, '2026-08-10T12:00:00Z').toISOString()).toBe(
          '2026-08-10T12:00:00.000Z'
        );
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('parseDayString', () => {
    it('is local midnight for a plain day', () => {
      expect(parseDayString('2026-03-14').getTime()).toBe(localMidnight(2026, 3, 14));
    });

    it('leaves anything that is not a plain day to Date itself', () => {
      expect(parseDayString('2026-03-14T12:00:00Z').toISOString()).toBe('2026-03-14T12:00:00.000Z');
    });

    it('gives an invalid date back for nonsense rather than guessing', () => {
      expect(Number.isNaN(parseDayString('not a date').getTime())).toBe(true);
    });

    /** A month or day out of range is not a day, so it is not reinterpreted. */
    it('does not build a rolled-over date from an impossible day', () => {
      expect(Number.isNaN(parseDayString('2026-02-31').getTime())).toBe(true);
    });
  });

  describe('a stored wall-clock stamp', () => {
    /**
     * `activity_metrics.date` is seconds, and the engine stores the athlete's
     * wall-clock day as though it were UTC. Reading it in local time is the same
     * off-by-one in the other direction, so the render is pinned to UTC.
     */
    const REFERENCE = new Date(2026, 2, 20);

    it('renders its own day at the start of the UTC day', () => {
      expect(formatEpochDayUtc(Date.UTC(2026, 2, 14) / 1000, REFERENCE)).toBe('14 Mar');
    });

    it('renders its own day at the far end of the UTC day', () => {
      expect(formatEpochDayUtc(Date.UTC(2026, 2, 14, 23, 59) / 1000, REFERENCE)).toBe('14 Mar');
    });

    it.each([
      [0, false],
      [30, false],
      [364, true],
      [365, true],
      [730, true],
    ])('writes a short year when the day falls in another year: %i days back', (days, hasYear) => {
      const reference = new Date(2026, 11, 22);
      const stamp = Date.UTC(2026, 11, 22) / 1000 - days * 86_400;
      const text = formatEpochDayUtc(stamp, reference);
      expect(/'\d{2}/.test(text)).toBe(hasYear);
    });

    it.each([
      [Date.UTC(2026, 0, 1), false],
      [Date.UTC(2025, 11, 31), true],
    ])('draws the year line at the new year, not at 365 days: %s', (ms, hasYear) => {
      const reference = new Date(2026, 0, 2);
      expect(/'\d{2}/.test(formatEpochDayUtc(ms / 1000, reference))).toBe(hasYear);
    });

    it('writes the year on every day when asked', () => {
      expect(formatEpochDayUtcWithYear(Date.UTC(2026, 2, 14) / 1000)).toMatch(/2026/);
    });
  });
});
