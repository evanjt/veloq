import { changeLanguage, initialiseI18n } from '@/i18n';
import {
  formatAxisDate,
  formatDateTime,
  formatRelativeDateTime,
  formatShortDateWithYear,
  formatWeekRange,
  formatYear,
  distanceParts,
  formatDateOrDash,
  formatDistance,
  formatFullDate,
  formatDuration,
  formatDurationOrNull,
  formatShortDate,
  formatShortDateIn,
  formatDurationDelta,
  formatDurationHuman,
  formatSpeed,
  formatPower,
  formatHeartRate,
  formatCalories,
  formatLoad,
  formatElevation,
  formatTemperature,
  formatFileSize,
  formatRelativeDate,
  formatTimeSince,
  calendarDaysBetween,
  formatPrGap,
  getMonday,
  getSunday,
  safeGetTime,
  formatDateSpan,
  formatCadence,
  formatCalorieRate,
  formatEnergy,
  formatHeartRateRange,
  formatHrv,
  formatPowerRange,
  formatMinSec,
} from '@/shared/format/format';
import { ABSENT } from '@/shared/format/absent';
import { formatWeight } from '@/shared/format/weight';
import { attemptGap, attemptTime } from '../../../../web/connect/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import type { Insight, PeriodComparison, TFunc } from '@/features/insights/types';
import { seasonValueText } from '@/features/stats/lib/seasonValue';
import { CHART_CONFIGS } from '@/features/activity/lib/chartConfig';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

const MID_JANUARY = new Date(2024, 0, 15, 12, 0);

const t: TFunc = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);

const NOW = Date.UTC(2026, 8, 20);

const stats = (totalTss: number, count = 4) => ({
  count,
  totalDuration: 4 * 3600,
  totalDistance: 100_000,
  totalTss,
});

const comparison = (current: number, previous: number): PeriodComparison => ({
  metric: 'tss',
  current,
  previous,
  ratio: current / previous - 1,
  comparedStart: 0,
  direction: current > previous ? 'up' : 'down',
  verdict: 'moved',
});

function titlePercent(card: Insight): string {
  const params = JSON.parse(card.title.slice(card.title.indexOf(':') + 1)) as { percent: string };
  return params.percent;
}

afterAll(settleVariants);

describe('format', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: axis and chart dates built their own order and an apostrophe year,
   * and feed cards named the day with no time.
   *
   * Expected behaviour: every date reads in the app language's own order and year
   * form, and a card subtitle carries the start time beside the relative day.
   */

  describe('dateFormatsFollowLocale', () => {
    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    afterEach(async () => {
      jest.useRealTimers();
      await changeLanguage('en-GB');
    });

    describe('axis dates under French', () => {
      beforeEach(async () => {
        await changeLanguage('fr');
      });

      vaultIt('puts the day where French puts it, with no apostrophe year', () => {
        const label = formatAxisDate(MID_JANUARY, true);
        expect(label).toBe(
          new Intl.DateTimeFormat('fr', { month: 'short', day: 'numeric', year: '2-digit' }).format(
            MID_JANUARY
          )
        );
        expect(label).not.toContain("'");
        expect(label.indexOf('15')).toBeLessThan(label.indexOf('janv'));
      });

      vaultIt('reads month and year alone when the axis does not need the day', () => {
        const label = formatAxisDate(MID_JANUARY, false);
        expect(label).toBe(
          new Intl.DateTimeFormat('fr', { month: 'short', year: 'numeric' }).format(MID_JANUARY)
        );
        expect(label).not.toContain('15');
        expect(label).not.toContain("'");
      });

      vaultIt('reads a tooltip day in the same order as the axis beside it', () => {
        expect(formatShortDateWithYear(MID_JANUARY)).toBe(formatAxisDate(MID_JANUARY, true));
      });
    });

    describe('a year tick', () => {
      vaultIt('reads two digits with no apostrophe in English', () => {
        expect(formatYear(MID_JANUARY, true)).toBe('24');
        expect(formatYear(MID_JANUARY)).toBe('2024');
      });

      vaultIt('takes the year form of the app language', async () => {
        await changeLanguage('ja');
        const label = formatYear(MID_JANUARY, true);
        expect(label).toBe(new Intl.DateTimeFormat('ja', { year: '2-digit' }).format(MID_JANUARY));
        expect(label).toContain('年');
      });
    });

    describe('axis dates carry the year across a boundary', () => {
      it('reads a month tick with its full year, so the year cannot pass for a day', () => {
        expect(formatAxisDate(MID_JANUARY, false)).toBe('Jan 2024');
      });

      it('names the year on each side of new year', () => {
        expect(formatAxisDate(new Date(2023, 11, 31, 12), false)).toContain('2023');
        expect(formatAxisDate(new Date(2024, 0, 1, 12), false)).toContain('2024');
        expect(formatShortDateWithYear(new Date(2023, 11, 31, 12))).toContain('23');
      });
    });

    describe('formatRelativeDateTime', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date(2024, 5, 15, 18, 0));
      });

      vaultIt('reads today with the start time', () => {
        expect(formatRelativeDateTime('2024-06-15T07:12:00')).toBe('Today, 07:12');
      });

      it('tells two rides on one day apart', () => {
        expect(formatRelativeDateTime('2024-06-15T07:12:00')).not.toBe(
          formatRelativeDateTime('2024-06-15T17:40:00')
        );
      });

      vaultIt('reads yesterday with the start time', () => {
        expect(formatRelativeDateTime('2024-06-14T21:05:00')).toBe('Yesterday, 21:05');
      });

      vaultIt('carries the time on a weekday within the week', () => {
        expect(formatRelativeDateTime('2024-06-12T09:30:00')).toBe('Wednesday, 09:30');
      });

      vaultIt('carries the year and the time on an earlier year', () => {
        const label = formatRelativeDateTime('2023-03-04T06:45:00');
        expect(label).toContain('2023');
        expect(label).toContain('06:45');
      });

      vaultIt('follows the app language', async () => {
        await changeLanguage('fr');
        expect(formatRelativeDateTime('2024-06-15T07:12:00')).toBe("Aujourd'hui, 07:12");
      });

      vaultIt('reads a day string with no time as the day alone', () => {
        expect(formatRelativeDateTime('2024-06-15')).toBe('Today');
      });
    });

    describe('formatDateTime', () => {
      vaultIt('leaves the seconds out', () => {
        const label = formatDateTime('2024-06-15T07:12:34');
        expect(label).toContain('07:12');
        expect(label).not.toContain('34');
      });
    });

    describe('formatWeekRange', () => {
      it('reads the days then the month in en-AU, and the month first in en-US', () => {
        expect(formatWeekRange(new Date(2025, 0, 20), 'en-AU')).toBe('20–26 Jan');
        expect(formatWeekRange(new Date(2025, 0, 20), 'en-US')).toBe('Jan 20–26');
      });

      it('names both months across a month or year boundary', () => {
        const cases: [Date, string][] = [
          [new Date(2025, 0, 27), '27 Jan – 2 Feb'],
          [new Date(2025, 11, 29), '29 Dec – 4 Jan'],
          [new Date(2025, 1, 24), '24 Feb – 2 Mar'],
          [new Date(2025, 5, 2), '2–8 June'],
        ];
        for (const [monday, expected] of cases) {
          expect(formatWeekRange(monday, 'en-AU')).toBe(expected);
        }
      });

      it('keeps the German day point and month abbreviation', () => {
        expect(formatWeekRange(new Date(2025, 0, 20), 'de')).toBe('20.–26. Jan.');
      });

      vaultIt('reads Invalid Date for a date that is not one', () => {
        expect(formatWeekRange(new Date(Number.NaN), 'en-AU')).toBe('Invalid Date');
      });
    });
  });

  /**
   * Tests for formatting utilities.
   *
   * Assumptions:
   * - All values from the API can be 0, negative (erroneous), NaN, or undefined
   * - Users should never see "NaN", "undefined", "Infinity" in the UI
   * - Invalid inputs should produce sensible fallbacks, not crash
   */

  describe('format', () => {
    describe('formatDistance', () => {
      it('shows meters below 1km, kilometers above', () => {
        expect(formatDistance(500, true)).toBe('500 m');
        expect(formatDistance(1000, true)).toBe('1.0 km');
        expect(formatDistance(42195, true)).toBe('42.2 km');
      });
    });

    describe('formatDistance unit boundary', () => {
      it('chooses the unit from the value as it prints', () => {
        expect(formatDistance(999.6, true)).toBe('1.0 km');
        expect(formatDistance(999.4, true)).toBe('999 m');
      });

      it('gives the spoken form the same unit and value', () => {
        expect(distanceParts(999.6, true)).toEqual({ value: 1, unit: 'km', decimals: 1 });
      });
    });

    describe('formatRelativeDate', () => {
      // Use mocked dates to make tests deterministic and avoid early-January edge cases
      const MOCK_NOW = new Date('2024-06-15T12:00:00Z').getTime();

      beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(MOCK_NOW);
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('shows "Today" for today', () => {
        const today = new Date().toISOString();
        expect(formatRelativeDate(today)).toBe('Today');
      });

      it('shows "Yesterday" for yesterday', () => {
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        expect(formatRelativeDate(yesterday)).toBe('Yesterday');
      });

      it('shows weekday name for dates within last 7 days', () => {
        const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
        const result = formatRelativeDate(threeDaysAgo.toISOString());
        // Should be a weekday name like "Monday", "Tuesday", etc.
        expect([
          'Sunday',
          'Monday',
          'Tuesday',
          'Wednesday',
          'Thursday',
          'Friday',
          'Saturday',
        ]).toContain(result);
      });

      it('shows month and day for older dates this year', () => {
        // Mock date is June 15, 2024 - so January 15, 2024 is definitely in the past
        const earlierThisYear = new Date(2024, 0, 15).toISOString(); // Jan 15, 2024
        const result = formatRelativeDate(earlierThisYear);
        // Should show "Jan 15" format for dates > 7 days old in current year
        expect(result).toMatch(/Jan.*15|15.*Jan/);
      });
    });

    describe('formatTimeSince', () => {
      const MINUTE = 60_000;
      const HOUR = 60 * MINUTE;
      const DAY = 24 * HOUR;
      const NOW_MS = Date.UTC(2026, 8, 20, 12);

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      /**
       * Scenario: a new best effort's row says how long before the visit its activity
       * started, at the six boundaries where the unit changes.
       *
       * Expected behaviour: the time reads in minutes under an hour, hours under a day,
       * days under two weeks, then weeks, each unit starting at its own boundary.
       */
      vaultIt.each([
        ['59 minutes', 59 * MINUTE, '59 minutes ago'],
        ['60 minutes', 60 * MINUTE, '1 hour ago'],
        ['23 hours', 23 * HOUR, '23 hours ago'],
        ['24 hours', 24 * HOUR, '1 day ago'],
        ['13 days', 13 * DAY, '13 days ago'],
        ['14 days', 14 * DAY, '2 weeks ago'],
      ])('reads a start %s before the clock as %s', (_label, age, expected) => {
        expect(formatTimeSince((NOW_MS - age) / 1000, NOW_MS)).toBe(expected);
      });

      /**
       * Scenario: Hermes on Android has no `Intl.RelativeTimeFormat`, and constructing it
       * crashed the best efforts screen.
       *
       * Expected behaviour: the words come from the app's own strings, so the platform
       * constructor is never read.
       */
      it('reads five hours without Intl.RelativeTimeFormat', () => {
        const intl = Intl as unknown as Record<string, unknown>;
        const original = intl.RelativeTimeFormat;
        delete intl.RelativeTimeFormat;
        try {
          expect(formatTimeSince((NOW_MS - 5 * HOUR) / 1000, NOW_MS)).toBe('5 hours ago');
        } finally {
          intl.RelativeTimeFormat = original;
        }
      });

      vaultIt('reads a start after the clock as no time ago', () => {
        expect(formatTimeSince((NOW_MS + HOUR) / 1000, NOW_MS)).toBe('0 minutes ago');
      });
    });

    describe('getMonday / getSunday', () => {
      it('returns Monday for a Wednesday', () => {
        const wed = new Date(2026, 0, 14); // Wed Jan 14, 2026
        const mon = getMonday(wed);
        expect(mon.getDay()).toBe(1); // Monday
        expect(mon.getDate()).toBe(12);
      });

      it('getSunday returns Sunday of the same week', () => {
        const wed = new Date(2026, 0, 14);
        const sun = getSunday(wed);
        expect(sun.getDay()).toBe(0); // Sunday
        expect(sun.getDate()).toBe(18);
      });

      it('does not mutate input date', () => {
        const orig = new Date(2026, 0, 14);
        const origTime = orig.getTime();
        getMonday(orig);
        expect(orig.getTime()).toBe(origTime);
      });
    });

    // ============================================================
    // EDGE CASE BUG HUNTING - invalid inputs should never leak
    // "NaN", "undefined", "Infinity", or throw errors
    // ============================================================

    // ============================================================
    // Specific-value fallback matrix - each formatter's canonical
    // fallback for NaN/Infinity/-Infinity/negative/null/undefined.
    // The "NaN/Infinity wall" below also checks these but only asserts
    // "no banned string". The matrix additionally locks the fallback value.
    // ============================================================

    // Formatters that reject negative numbers (distance/duration/pace/power/etc.
    // can never be negative in the real world).
    describe.each([
      { name: 'formatDuration', fn: (v: unknown) => formatDuration(v as number), fallback: ABSENT },
      {
        name: 'formatDistance',
        fn: (v: unknown) => formatDistance(v as number, true),
        fallback: ABSENT,
      },
      { name: 'formatSpeed', fn: (v: unknown) => formatSpeed(v as number, true), fallback: ABSENT },
      { name: 'formatPower', fn: (v: unknown) => formatPower(v as number), fallback: ABSENT },
      {
        name: 'formatHeartRate',
        fn: (v: unknown) => formatHeartRate(v as number),
        fallback: ABSENT,
      },
      { name: 'formatCalories', fn: (v: unknown) => formatCalories(v as number), fallback: ABSENT },
      { name: 'formatLoad', fn: (v: unknown) => formatLoad(v as number), fallback: ABSENT },
    ])('$name invalid-input fallback', ({ fn, fallback }) => {
      it.each([NaN, Infinity, -Infinity, -1, null, undefined])('returns %p → fallback', (input) => {
        expect(fn(input)).toBe(fallback);
      });
    });

    // Elevation and temperature accept legitimately-negative values (below sea
    // level, below freezing), so only NaN/Infinity/null/undefined fall back.
    describe.each([
      {
        name: 'formatElevation',
        fn: (v: unknown) => formatElevation(v as number | null, true),
        fallback: ABSENT,
      },
      {
        name: 'formatTemperature',
        fn: (v: unknown) => formatTemperature(v as number | null, true),
        fallback: ABSENT,
      },
    ])('$name invalid-input fallback', ({ fn, fallback }) => {
      it.each([NaN, Infinity, -Infinity, null, undefined])('returns %p → fallback', (input) => {
        expect(fn(input)).toBe(fallback);
      });
    });

    // Zero is a valid value for distance/duration/elevation (displays as
    // normal "0 m" / "0:00"), but a placeholder for pace/speed/temperature
    // where zero is meaningless. Split out to preserve that distinction.
    describe('zero-input handling', () => {
      it.each([
        ['formatDuration', formatDuration, 0, '0:00'],
        ['formatDistance', formatDistance, 0, '0 m'],
        ['formatFileSize', formatFileSize, 0, '0 B'],
      ] as const)('%s(0) returns %p', (_, fn, input, expected) => {
        expect(fn(input as never, true)).toBe(expected);
      });
    });

    // A value the data does not carry prints the absent mark in either unit
    // system, never a zero it would read as a measurement.
    describe('imperial fallbacks', () => {
      vaultIt.each([
        ['formatDistance', () => formatDistance(NaN, false)],
        ['formatSpeed', () => formatSpeed(NaN, false)],
        ['formatElevation', () => formatElevation(null, false)],
        ['formatTemperature', () => formatTemperature(undefined, false)],
        ['formatWeight', () => formatWeight(NaN, false)],
      ])('%s prints the absent mark', (_, fn) => {
        expect(fn()).toBe(ABSENT);
      });

      vaultIt('formatWeight prints the absent mark for a weight it cannot read', () => {
        expect(formatWeight(NaN, true)).toBe(ABSENT);
        expect(formatWeight(Infinity, true)).toBe(ABSENT);
      });
    });

    /**
     * BUG: formatFileSize does not guard against NaN, Infinity, or negative values.
     * Every other format function guards these; formatFileSize was missed.
     * We keep behavioural checks (no banned output) separate from the matrix above
     * because formatFileSize produces unit-scaled output, not a fixed fallback.
     */
    describe('formatFileSize units', () => {
      it.each([
        [999, '999 B'],
        [1_000, '1.0 KB'],
        [1_500_000, '1.5 MB'],
        [143_000_000, '143.0 MB'],
        [2_300_000_000, '2.3 GB'],
      ])('formats %p in decimal units as %p', (bytes, expected) => {
        expect(formatFileSize(bytes)).toBe(expected);
      });
    });

    describe('formatFileSize unit boundary', () => {
      it.each([
        [999.6, '1.0 KB'],
        [999_940, '999.9 KB'],
        [999_960, '1.0 MB'],
        [999_999_999, '1.0 GB'],
      ])('chooses the unit from the value as it prints: %p is %p', (bytes, expected) => {
        expect(formatFileSize(bytes)).toBe(expected);
      });
    });

    describe('formatFileSize edge cases', () => {
      it.each([
        [NaN, /NaN/],
        [Infinity, /Infinity/],
        [-1, /-/],
      ] as const)('%p does not leak %p', (input, banned) => {
        expect(formatFileSize(input)).not.toMatch(banned);
      });
    });

    describe('formatDurationDelta', () => {
      it.each([
        [0, '0 s'],
        [12, '12 s'],
        [59, '59 s'],
        [59.6, '1:00'],
        [60, '1:00'],
        [65, '1:05'],
        [3725, '1:02:05'],
        [-5, ABSENT],
        [NaN, ABSENT],
      ])('%p seconds formats as %p', (input, expected) => {
        expect(formatDurationDelta(input)).toBe(expected);
      });
    });

    describe('formatPrGap', () => {
      it.each([
        [26, '+26 s'],
        [65, '+1:05'],
        [599, '+9:59'],
        [59.6, '+1:00'],
        [599.6, '+10:00'],
        [1575, '+26:15'],
        [3599.6, '+1:00:00'],
        [3723, '+1:02:03'],
      ])('%p seconds behind the record reads %p', (input, expected) => {
        expect(formatPrGap(input)).toBe(expected);
      });

      it('keeps every gap under ten minutes to five characters in en-GB', async () => {
        await initialiseI18n('en-GB');
        for (let s = 1; s < 600; s++) expect(formatPrGap(s).length).toBeLessThanOrEqual(5);
      });

      vaultIt('shows the absent mark rather than a signed one for a value it cannot read', () => {
        expect(formatPrGap(NaN)).toBe(ABSENT);
        expect(formatPrGap(-5)).toBe(ABSENT);
      });
    });

    describe('formatDuration rounding', () => {
      it.each([
        [125.6, '2:06'],
        [125.4, '2:05'],
        [59.5, '1:00'],
        [3599.6, '1:00:00'],
        [409.6, '6:50'],
      ])('%s seconds reads %s', (seconds, expected) => {
        expect(formatDuration(seconds)).toBe(expected);
      });
    });

    /**
     * BUG: formatDurationHuman(59.5) returned "60s" instead of one minute - the "< 60"
     * branch ran before rounding. Locked here so the fix stays in place.
     */
    describe('formatDurationHuman boundary', () => {
      it('59.5 seconds rolls over to 1 min', () => {
        expect(formatDurationHuman(59.5)).toBe('1 min');
      });
    });

    /**
     * formatSpeed must tolerate undefined cast to number without throwing.
     * Pre-existing coverage for NaN/Infinity/negative already lives in the
     * fallback matrix above.
     */
    describe('formatSpeed defensive input', () => {
      vaultIt('does not throw on undefined cast to number', () => {
        expect(() => formatSpeed(undefined as unknown as number, true)).not.toThrow();
      });
    });

    // ============================================================
    // NaN/Infinity WALL - systematic invalid input coverage
    // Every numeric format function must never leak banned strings
    // ============================================================

    describe('NaN/Infinity wall', () => {
      // Every numeric formatter must never leak a banned token for ANY invalid input.
      // One case per formatter (looping the inputs inside) exercises the full
      // input × formatter matrix without one assertion per row.
      const INVALID_INPUTS = [NaN, Infinity, -Infinity, undefined, null];
      const BANNED_STRINGS = ['NaN', 'Infinity', '-Infinity', 'undefined', 'null'];

      const expectClean = (result: string) => {
        BANNED_STRINGS.forEach((banned) => expect(result).not.toContain(banned));
      };

      // Functions that accept a single number and return a string.
      vaultIt.each([
        ['formatDistance', (v: number) => formatDistance(v, true)],
        ['formatDistance (imperial)', (v: number) => formatDistance(v, false)],
        ['formatDuration', (v: number) => formatDuration(v)],
        ['formatDurationDelta', (v: number) => formatDurationDelta(v)],
        ['formatDurationHuman', (v: number) => formatDurationHuman(v)],
        ['formatSpeed', (v: number) => formatSpeed(v, true)],
        ['formatSpeed (imperial)', (v: number) => formatSpeed(v, false)],
        ['formatElevation', (v: number) => formatElevation(v, true)],
        ['formatElevation (imperial)', (v: number) => formatElevation(v, false)],
        ['formatTemperature', (v: number) => formatTemperature(v, true)],
        ['formatTemperature (imperial)', (v: number) => formatTemperature(v, false)],
        ['formatHeartRate', (v: number) => formatHeartRate(v)],
        ['formatPower', (v: number) => formatPower(v)],
        ['formatLoad', (v: number) => formatLoad(v)],
        ['formatCalories', (v: number) => formatCalories(v)],
        ['formatFileSize', (v: number) => formatFileSize(v)],
      ])('%s never leaks a banned token for any invalid input', (_name, fn) => {
        INVALID_INPUTS.forEach((input) => expectClean(fn(input as unknown as number)));
      });
    });

    describe('extreme finite magnitudes do not leak scientific-notation garbage', () => {
      // These inputs are finite, so they slip past the Infinity guard: 1000/1e-300 is
      // 1e303 (finite), which the old code rendered as "1.66e+301:08". The sanity
      // ceilings must send them to the sentinel instead.
      const TINY = 5e-324; // smallest positive double (denormal)
      const SMALL = 1e-300;
      const HUGE = 1e308;

      vaultIt('formatDuration / formatDurationHuman reject an absurdly large duration', () => {
        expect(formatDuration(HUGE)).toBe(ABSENT);
        expect(formatDurationHuman(HUGE)).toBe(ABSENT);
      });

      it('no formatter emits scientific notation for extreme finite inputs', () => {
        const fns = [(v: number) => formatDuration(v), (v: number) => formatDurationHuman(v)];
        [TINY, SMALL, HUGE].forEach((v) =>
          fns.forEach((fn) => expect(fn(v)).not.toMatch(/e[+-]\d/i))
        );
      });
    });

    // The four formatters four features had each written for themselves, now
    // with one home. Related behaviour lives beside the rest of the hub.

    describe("durations in the locale's units", () => {
      beforeEach(async () => {
        await initialiseI18n('en-AU');
      });

      it('writes minutes as min, never as the metre symbol', () => {
        expect(formatDurationHuman(330)).toContain('min');
        expect(formatDurationHuman(330)).not.toMatch(/\dm\b/);
        expect(formatDurationHuman(330)).toBe('5 min 30 s');
        expect(formatDurationHuman(5430)).toBe('1 h 30 min');
      });

      vaultIt('writes French units under fr', async () => {
        await initialiseI18n('fr');
        expect(formatDurationHuman(5430)).toBe('1 h 30 min');
        expect(formatDurationHuman(45)).toBe('45 s');
      });

      vaultIt('writes Japanese units under ja', async () => {
        await initialiseI18n('ja');
        expect(formatDurationHuman(5430)).toBe('1時間30分');
        expect(formatDurationHuman(330)).toBe('5分30秒');
        expect(formatDurationDelta(12)).toBe('12秒');
      });

      vaultIt('writes the same seconds unit in every short form', () => {
        expect(formatDurationDelta(12)).toBe('12 s');
        expect(formatPrGap(12)).toBe('+12 s');
      });
    });

    describe('formatDurationOrNull', () => {
      it('formats a real duration the way formatDuration does', () => {
        expect(formatDurationOrNull(3661)).toBe(formatDuration(3661));
        expect(formatDurationOrNull(90)).toBe('1:30');
      });

      vaultIt('answers null for a missing or unusable time, so the row renders nothing', () => {
        expect(formatDurationOrNull(null)).toBeNull();
        expect(formatDurationOrNull(NaN)).toBeNull();
        expect(formatDurationOrNull(Infinity)).toBeNull();
      });

      it('formats zero rather than dropping it', () => {
        expect(formatDurationOrNull(0)).toBe('0:00');
      });
    });

    describe('formatShortDateWithYear', () => {
      vaultIt('carries the day, the month and a two-digit year with no apostrophe', () => {
        const label = formatShortDateWithYear(new Date('2024-01-15T12:00:00'));
        expect(label).toMatch(/15/);
        expect(label).toMatch(/Jan/);
        expect(label).toMatch(/24/);
        expect(label).not.toContain("'");
      });

      vaultIt('carries the year across a boundary', () => {
        expect(formatShortDateWithYear(new Date('2023-12-31T12:00:00'))).toMatch(/23$/);
        expect(formatShortDateWithYear(new Date('2024-01-01T12:00:00'))).toMatch(/24$/);
      });
    });

    describe('formatAxisDate', () => {
      vaultIt('reads as month and year when the axis does not need the day', () => {
        const label = formatAxisDate(new Date('2024-01-15T12:00:00'), false);
        expect(label).toMatch(/Jan/);
        expect(label).toMatch(/2024/);
        expect(label).not.toMatch(/15/);
      });

      vaultIt('adds the day when the axis needs it', () => {
        const label = formatAxisDate(new Date('2024-01-15T12:00:00'), true);
        expect(label).toMatch(/15/);
        expect(label).toMatch(/Jan/);
        expect(label).not.toContain("'");
      });

      vaultIt('carries the year across a boundary', () => {
        expect(formatAxisDate(new Date('2023-12-31T12:00:00'), false)).toContain('2023');
        expect(formatAxisDate(new Date('2024-01-01T12:00:00'), false)).toContain('2024');
      });
    });

    describe('formatDateOrDash', () => {
      vaultIt('reads a missing date as the absent mark', () => {
        expect(formatDateOrDash(null)).toBe(ABSENT);
      });

      vaultIt('reads an empty string as the absent mark', () => {
        expect(formatDateOrDash('')).toBe(ABSENT);
      });

      it('renders a date string the way the full date does', () => {
        expect(formatDateOrDash('2024-01-15')).toBe(formatFullDate('2024-01-15'));
        expect(formatDateOrDash('2024-01-15')).toMatch(/15/);
      });
    });

    describe('calendarDaysBetween', () => {
      it('is zero for two moments on one calendar day', () => {
        expect(
          calendarDaysBetween(new Date(2024, 4, 10, 0, 5), new Date(2024, 4, 10, 23, 55))
        ).toBe(0);
      });

      it('counts a midnight crossing as one day however close the moments are', () => {
        expect(
          calendarDaysBetween(new Date(2024, 4, 10, 23, 59), new Date(2024, 4, 11, 0, 1))
        ).toBe(1);
      });

      it('does not count a day short of a full 24 hours', () => {
        expect(calendarDaysBetween(new Date(2024, 4, 10, 23, 0), new Date(2024, 4, 11, 1, 0))).toBe(
          1
        );
        expect(calendarDaysBetween(new Date(2024, 4, 10, 1, 0), new Date(2024, 4, 10, 23, 0))).toBe(
          0
        );
      });

      it('is negative when the second date is earlier', () => {
        expect(calendarDaysBetween(new Date(2024, 4, 12), new Date(2024, 4, 10))).toBe(-2);
      });

      it('counts whole days across a spring and an autumn clock change in any zone', () => {
        expect(calendarDaysBetween(new Date(2024, 0, 1, 12), new Date(2024, 11, 31, 12))).toBe(365);
        expect(calendarDaysBetween(new Date(2024, 2, 1), new Date(2024, 3, 30))).toBe(60);
        expect(calendarDaysBetween(new Date(2024, 9, 1), new Date(2024, 10, 30))).toBe(60);
      });
    });

    describe('shared date formatter', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('builds one Intl.DateTimeFormat per locale and option set, not one per date', async () => {
        // A module registry of its own, so no formatter built by an earlier test is already cached.
        let fresh!: {
          format: typeof import('@/shared/format/format');
          i18n: typeof import('@/i18n');
        };
        jest.isolateModules(() => {
          fresh = { format: require('@/shared/format/format'), i18n: require('@/i18n') };
        });
        await fresh.i18n.initialiseI18n('en-GB');

        const day = new Date(2024, 0, 15, 12);
        const frenchExpected = new Intl.DateTimeFormat('fr', {
          month: 'short',
          day: 'numeric',
        }).format(day);

        const constructor = jest.spyOn(Intl, 'DateTimeFormat');
        for (let i = 0; i < 180; i++)
          fresh.format.formatShortDate(new Date(2024, 0, 1 + (i % 28), 12));
        expect(constructor).toHaveBeenCalledTimes(1);

        await fresh.i18n.changeLanguage('fr');
        expect(fresh.format.formatShortDate(day)).toBe(frenchExpected);
        expect(constructor).toHaveBeenCalledTimes(2);

        for (let i = 0; i < 180; i++)
          fresh.format.formatShortDate(new Date(2024, 0, 1 + (i % 28), 12));
        expect(constructor).toHaveBeenCalledTimes(2);
      });

      vaultIt('reads an invalid date as the platform does instead of throwing', () => {
        expect(formatShortDate(new Date(NaN))).toBe('Invalid Date');
        expect(formatShortDate('not a date')).toBe('Invalid Date');
      });

      vaultIt('formats in the locale it is given, whatever the app language', () => {
        expect(formatShortDateIn('2026-03-14', 'de-DE')).toBe('14. März');
        expect(formatShortDateIn('2026-03-14', 'en-AU')).toBe('14 Mar');
      });
    });

    describe('attempt times keep their seconds', () => {
      it('writes two attempts a half minute apart differently', () => {
        expect(attemptTime(3840)).toBe('1:04:00');
        expect(attemptTime(3870)).toBe('1:04:30');
        expect(attemptTime(324)).toBe('5:24');
      });

      it('writes a gap as signed minutes and seconds', () => {
        expect(attemptGap(30)).toBe('+0:30');
        expect(attemptGap(190)).toBe('+3:10');
      });
    });
  });

  /**
   * Scenario: a card's date line names the span its attempts cover in a fraction of the width two
   * labelled dates took, so the line fits beside the scope on a phone at Half.
   */

  describe('formatDateSpan', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    describe('a date span', () => {
      it('writes the year once when both dates fall in it', () => {
        expect(formatDateSpan(new Date(2026, 6, 22), new Date(2026, 9, 3))).toBe(
          '22 July – 3 Oct 2026'
        );
      });

      it('writes both years when the span crosses one', () => {
        expect(formatDateSpan(new Date(2025, 11, 3), new Date(2026, 0, 4))).toBe(
          '3 Dec 2025 – 4 Jan 2026'
        );
      });

      it('writes one date when both are the same day', () => {
        const day = new Date(2026, 9, 3);
        expect(formatDateSpan(day, new Date(2026, 9, 3, 18, 30))).toBe(formatFullDate(day));
      });

      vaultIt('writes the date it has when the other is missing', () => {
        expect(formatDateSpan(null, new Date(2026, 9, 3))).toBe('3 Oct 2026');
        expect(formatDateSpan(new Date(2026, 6, 22), null)).toBe('22 July 2026');
      });

      vaultIt('is empty with neither date', () => {
        expect(formatDateSpan(null, null)).toBe('');
      });
    });

    describe('a date span of engine-dated attempts', () => {
      /** 00:00 on 15 Jan 2024 and 23:30 on 28 May 2026, each the athlete's wall clock stamped as UTC. */
      const FIRST_RIDE = Date.UTC(2024, 0, 15, 0, 0) / 1000;
      const LAST_RIDE = Date.UTC(2026, 4, 28, 23, 30) / 1000;

      it('names the days the attempts were ridden on, whatever zone the device is in', () => {
        expect(
          formatDateSpan(
            wallClockSecondsToLocalDate(FIRST_RIDE),
            wallClockSecondsToLocalDate(LAST_RIDE)
          )
        ).toBe('15 Jan 2024 – 28 May 2026');
      });

      it('keeps two rides on one day as one date', () => {
        const morning = Date.UTC(2026, 4, 28, 0, 15) / 1000;
        expect(
          formatDateSpan(
            wallClockSecondsToLocalDate(morning),
            wallClockSecondsToLocalDate(LAST_RIDE)
          )
        ).toBe('28 May 2026');
      });
    });
  });

  /**
   * Scenario: one week's load read differently on two cards, a whole figure on
   * one and a decimal on the other, and the week's change was printed signed in
   * its row and unsigned in the title above it.
   *
   * Expected behaviour: a load prints the same wherever it is shown, and the
   * period comparison prints its change once, the title and the change row
   * carrying the same string.
   */

  describe('loadAndChangeFormatOnce', () => {
    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    describe('a load prints one way', () => {
      it('prints the Season Comparison load as the Weekly Summary prints it', () => {
        expect(seasonValueText(412.3, 'tss', true)).toBe(formatLoad(412.3));
        expect(seasonValueText(1234.6, 'tss', true)).toBe('1,235');
      });

      it('keeps the unit on hours and distance', () => {
        expect(seasonValueText(12.34, 'hours', true)).toBe('12.3 h');
        expect(seasonValueText(80, 'distance', true)).toBe('80 km');
      });
    });

    describe('the period comparison prints its change once', () => {
      it('carries the same percent in the title and the change row on a rise', () => {
        const [card] = generatePeriodComparisonInsights(
          stats(450),
          stats(340),
          stats(1300),
          [],
          comparison(450, 340),
          null,
          NOW,
          t
        );

        expect(titlePercent(card)).toBe('+32%');
        expect(card.supportingData?.change?.value).toBe('+32%');
      });

      it('carries the same percent in the title and the change row on a fall', () => {
        const [card] = generatePeriodComparisonInsights(
          stats(250),
          stats(340),
          stats(1300),
          [],
          comparison(250, 340),
          null,
          NOW,
          t
        );

        expect(titlePercent(card)).toBe(card.supportingData?.change?.value);
        expect(titlePercent(card)).toBe('-26%');
      });

      it('carries the same percent in a rest week against the four-week average', () => {
        const [card] = generatePeriodComparisonInsights(
          stats(0, 0),
          stats(200),
          stats(1300),
          [],
          null,
          comparison(200, 325),
          NOW,
          t
        );

        expect(titlePercent(card)).toBe(card.supportingData?.change?.value);
        expect(titlePercent(card)).toBe('-38%');
      });
    });
  });

  /**
   * Scenario: power, energy, heart rate and HRV were written by hand at each
   * site, so one statistic read '812W' on one screen and '812 W' on the next,
   * W' read '12.8kJ', and energy was 'cal' on a card and 'kcal' on the tile.
   *
   * Expected behaviour: each quantity has one formatter, the SI symbol separated
   * from the value by a space, and energy in food calories reads kcal.
   */

  describe('unitFormatters', () => {
    describe('formatPowerRange', () => {
      vaultIt('prints a closed zone with one symbol after the range', () => {
        expect(formatPowerRange(0, 150)).toBe('0-150 W');
        expect(formatPowerRange(200.4, 249.6)).toBe('200-250 W');
      });

      vaultIt('prints the open top zone as its lower bound and up', () => {
        expect(formatPowerRange(300, null)).toBe('300+ W');
      });

      vaultIt('never leaks an invalid bound', () => {
        expect(formatPowerRange(NaN, 150)).toBe('0-150 W');
        expect(formatPowerRange(-5, Infinity)).toBe('0+ W');
      });
    });

    describe('formatHeartRateRange', () => {
      vaultIt('prints a zone with one symbol after the range', () => {
        expect(formatHeartRateRange(120, 140)).toBe('120-140 bpm');
      });

      vaultIt('never leaks an invalid bound', () => {
        expect(formatHeartRateRange(NaN, 140)).toBe('0-140 bpm');
      });

      vaultIt('prints an open top zone as its lower bound and a plus', () => {
        expect(formatHeartRateRange(180, null)).toBe('180+ bpm');
      });
    });

    describe('formatEnergy', () => {
      vaultIt('prints joules as kilojoules with a space', () => {
        expect(formatEnergy(12800)).toBe('12.8 kJ');
        expect(formatEnergy(19655)).toBe('19.7 kJ');
      });

      vaultIt('leaves a whole number whole', () => {
        expect(formatEnergy(11000)).toBe('11 kJ');
        expect(formatEnergy(0)).toBe('0 kJ');
      });

      vaultIt.each([NaN, Infinity, -1])('prints the absent mark for %p', (input) => {
        expect(formatEnergy(input)).toBe(ABSENT);
      });
    });

    describe('formatCalories', () => {
      vaultIt('reads kcal, the unit the stat tile and the recording grid read', () => {
        expect(formatCalories(350)).toBe('350 kcal');
        expect(formatCalories(820.4)).toBe('820 kcal');
      });

      vaultIt('keeps a value of a thousand or more in kcal rather than a thousands suffix', () => {
        expect(formatCalories(1234)).toMatch(/^1[,.\u00a0\u202f]?234 kcal$/);
      });
    });

    describe('formatCalorieRate', () => {
      vaultIt('prints kcal per hour with the SI hour symbol', () => {
        expect(formatCalorieRate(546.2)).toBe('546 kcal/h');
      });

      vaultIt.each([NaN, Infinity, -1])('prints the absent mark for %p', (input) => {
        expect(formatCalorieRate(input)).toBe(ABSENT);
      });
    });

    describe('formatHrv', () => {
      vaultIt('prints milliseconds with a space', () => {
        expect(formatHrv(52.4)).toBe('52 ms');
      });

      vaultIt.each([NaN, Infinity, -1])('prints the absent mark for %p', (input) => {
        expect(formatHrv(input)).toBe(ABSENT);
      });
    });

    describe('formatCadence', () => {
      vaultIt('prints revolutions per minute with a space', () => {
        expect(formatCadence(89.6)).toBe('90 rpm');
      });

      it('prints steps a minute for a sport counted in steps', () => {
        expect(formatCadence(170, 'spm')).toBe('170 spm');
      });

      vaultIt.each([NaN, Infinity, -1])('prints the absent mark for %p', (input) => {
        expect(formatCadence(input)).toBe(ABSENT);
      });
    });

    describe('unit words follow the app language', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      afterEach(async () => {
        await changeLanguage('en-GB');
      });

      it('writes energy in the language its unit table gives', async () => {
        await changeLanguage('zh-Hans');
        expect(formatCalories(350)).toBe('350 千卡');
        expect(formatCalorieRate(546)).toBe('546 千卡/h');
      });

      it('writes heart rate in the language its unit table gives', async () => {
        await changeLanguage('es');
        expect(formatHeartRate(140)).toBe('140 lpm');
        expect(formatHeartRateRange(120, 140)).toBe('120-140 lpm');
        expect(formatHeartRateRange(180, null)).toBe('180+ lpm');
      });

      it('writes power in the language its unit table gives', async () => {
        await changeLanguage('zh-Hans');
        expect(formatPower(250)).toBe('250 瓦');
        expect(formatPowerRange(200, 250)).toBe('200-250 瓦');
        expect(formatPowerRange(300, null)).toBe('300+ 瓦');
      });

      it('keeps the English symbols under English', () => {
        expect(formatHeartRate(140)).toBe('140 bpm');
        expect(formatPower(250)).toBe('250 W');
        expect(formatCalories(350)).toBe('350 kcal');
      });
    });

    describe('the caller passes the unit system', () => {
      it('prints each distance, elevation and temperature in the system given', () => {
        expect(formatDistance(1500, true)).toBe('1.5 km');
        expect(formatDistance(1500, false)).toBe('0.9 mi');
        expect(formatElevation(100, true)).toBe('100 m');
        expect(formatElevation(100, false)).toBe('328 ft');
        expect(formatTemperature(20, true)).toBe('20°C');
        expect(formatTemperature(20, false)).toBe('68°F');
      });

      it('does not compile a call that leaves the unit system to a metric default', () => {
        // @ts-expect-error the unit system has no default: an imperial athlete would read metric
        const distanceWithoutSystem = () => formatDistance(1500);
        // @ts-expect-error the unit system has no default: an imperial athlete would read metric
        const elevationWithoutSystem = () => formatElevation(100);
        // @ts-expect-error the unit system has no default: an imperial athlete would read metric
        const temperatureWithoutSystem = () => formatTemperature(20);
        expect([
          distanceWithoutSystem,
          elevationWithoutSystem,
          temperatureWithoutSystem,
        ]).toHaveLength(3);
      });
    });
  });

  vaultDescribe('safeGetTime', () => {
    it('returns a real timestamp for a valid date', () => {
      expect(safeGetTime(new Date('2026-01-15'))).toBe(Date.UTC(2026, 0, 15));
    });

    it.each([
      ['Invalid Date', new Date('invalid')],
      ['null', null],
      ['undefined', undefined],
    ])('returns 0 for %s so comparators stay total', (_label, input) => {
      expect(safeGetTime(input as Date | null | undefined)).toBe(0);
    });

    it('orders invalid dates last rather than leaving the sort undefined', () => {
      const items = [
        { date: new Date('invalid') },
        { date: new Date('2026-01-15') },
        { date: new Date('2026-01-10') },
      ];
      const sorted = [...items].sort((a, b) => safeGetTime(b.date) - safeGetTime(a.date));
      expect(sorted.map((i) => safeGetTime(i.date))).toEqual([
        Date.UTC(2026, 0, 15),
        Date.UTC(2026, 0, 10),
        0,
      ]);
    });
  });
});

describe('oneMinSecSplit', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: four pace formatters each rolled their own minute/second split.
   * Three carried a rounded 60 up to the next minute and the fourth did not, so
   * the swim pace curve drew "1:60" on its axis.
   *
   * Expected behaviour: one split, and a value that rounds to 60 seconds reads as
   * the next minute wherever it is formatted.
   */

  describe('formatMinSec', () => {
    it('carries a rounded 60 up to the next minute', () => {
      // 119.7 s is 1 min 59.7 s. Rounding the remainder alone gives "1:60".
      expect(formatMinSec(119.7)).toBe('2:00');
      expect(formatMinSec(59.6)).toBe('1:00');
      expect(formatMinSec(179.5)).toBe('3:00');
    });

    vaultIt('pads the seconds to two digits', () => {
      expect(formatMinSec(61)).toBe('1:01');
      expect(formatMinSec(120)).toBe('2:00');
      expect(formatMinSec(125)).toBe('2:05');
    });

    vaultIt('formats under a minute and exactly zero', () => {
      expect(formatMinSec(0)).toBe('0:00');
      expect(formatMinSec(9)).toBe('0:09');
    });

    it('never emits a seconds field of 60', () => {
      for (let tenths = 0; tenths <= 6000; tenths++) {
        const seconds = formatMinSec(tenths / 10).split(':')[1];
        expect(Number(seconds)).toBeLessThan(60);
      }
    });
  });

  describe('the activity chart pace formatters share that split', () => {
    // Minutes per km, as the pace and GAP streams carry them. 4.995 is 4 min
    // 59.7 s, which the hand-rolled split printed as "4:60".
    vaultIt.each([
      [4.995, '5:00'],
      [1.995, '2:00'],
      [2.9917, '3:00'],
      [5.5, '5:30'],
      [0, '0:00'],
    ])('formats %d min as %s on the pace and GAP charts', (minutes, expected) => {
      expect(CHART_CONFIGS.pace.formatValue?.(minutes, true)).toBe(expected);
      expect(CHART_CONFIGS.gap.formatValue?.(minutes, true)).toBe(expected);
    });

    it('never emits a seconds field of 60 on either chart', () => {
      for (let tenths = 0; tenths <= 6000; tenths++) {
        const minutes = tenths / 600;
        for (const config of [CHART_CONFIGS.pace, CHART_CONFIGS.gap]) {
          const formatted = config.formatValue?.(minutes, true) ?? '';
          expect(formatted).toBe(formatMinSec(minutes * 60));
        }
      }
    });
  });
});
