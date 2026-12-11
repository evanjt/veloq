import {
  groupedNumber,
  plainNumber,
  setNumberLocale,
  signedDuration,
  dayText,
  dayTextOf,
  localDateTime,
} from '../../../web/connect/format';
import { clock } from '../../../web/connect/pages/FitnessPane';

const AUG_16 = Date.UTC(2026, 7, 16) / 1000;

/**
 * Scenario: an axis tick or readout for a count, a load or a duration in hours
 * is written by one formatter in the page's number locale.
 *
 * Expected behaviour: a whole value carries no trailing zero decimal, a
 * fractional one keeps one decimal, and the decimal mark follows the locale.
 */
describe('connectChartNumberFormat', () => {
  describe('plainNumber', () => {
    afterEach(() => setNumberLocale('en-GB'));

    it('drops the decimal of a whole value and keeps one for a fraction', () => {
      expect(plainNumber(150)).toBe('150');
      expect(plainNumber(0)).toBe('0');
      expect(plainNumber(12.34)).toBe('12.3');
      expect(plainNumber(-0.04)).toBe('0');
    });

    it('writes the decimal mark of the page locale', () => {
      setNumberLocale('de-CH');
      expect(plainNumber(2.5)).toBe('2.5');
      setNumberLocale('fr-FR');
      expect(plainNumber(2.5)).toBe('2,5');
    });
  });

  describe('signedDuration', () => {
    afterEach(() => setNumberLocale('en-GB'));

    it('writes seconds, minutes and hours of a gap with its sign', () => {
      expect(signedDuration(0)).toBe('0 s');
      expect(signedDuration(4.26)).toBe('+4.3 s');
      expect(signedDuration(-12)).toBe('−12 s');
      expect(signedDuration(75)).toBe('+1:15');
      expect(signedDuration(-600)).toBe('−10:00');
      expect(signedDuration(10_000)).toBe('+2 h 47 min');
    });

    it('carries a rounded second into the minute rather than writing 60', () => {
      expect(signedDuration(59.96)).toBe('+1:00');
      expect(signedDuration(3599.6)).toBe('+1 h 00 min');
    });

    it('writes the decimal mark of the page locale', () => {
      setNumberLocale('fr-FR');
      expect(signedDuration(2.5)).toBe('+2,5 s');
    });
  });

  describe('the fitness curve axis duration', () => {
    it('names the unit of every part: seconds, minutes and seconds, then hours and minutes', () => {
      expect(clock(45)).toBe('45 s');
      expect(clock(75)).toBe('1:15');
      expect(clock(3600)).toBe('1 h 00 min');
      expect(clock(4980)).toBe('1 h 23 min');
    });
  });

  describe('groupedNumber', () => {
    afterEach(() => setNumberLocale('en-GB'));

    it('writes a whole number with the locale’s grouping and rounds a fraction away', () => {
      expect(groupedNumber(14000)).toBe('14,000');
      expect(groupedNumber(999)).toBe('999');
      expect(groupedNumber(1234567.6)).toBe('1,234,568');
      expect(groupedNumber(0)).toBe('0');
      expect(groupedNumber(-0.2)).toBe('0');
      setNumberLocale('de-DE');
      expect(groupedNumber(14000)).toBe('14.000');
    });
  });
});

/**
 * Scenario: a day the connect page writes, in a table cell, an axis, a tooltip or a palette row,
 * comes from one formatter in the page's locale, so one page never mixes ISO days with words.
 *
 * Expected behaviour: a wall-clock second is written as its calendar day in the page locale with
 * no zone shift, a `YYYY-MM-DD` string gives the same text, and the locale chooses the words.
 */
describe('connectDayFormat', () => {
  describe('dayText', () => {
    afterEach(() => setNumberLocale('en-GB'));

    it('writes the calendar day in the page locale, not as an ISO string', () => {
      const expected = new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(AUG_16 * 1000));
      expect(dayText(AUG_16)).toBe(expected);
      expect(dayText(AUG_16)).toBe('16 Aug 2026');
    });

    it('keeps the day of a second near midnight, because the digits are a wall-clock reading', () => {
      expect(dayText(AUG_16 + 86_399)).toBe('16 Aug 2026');
      expect(dayText(AUG_16 + 86_400)).toBe('17 Aug 2026');
    });

    it('changes the words with the page locale', () => {
      setNumberLocale('de-DE');
      expect(dayText(AUG_16)).not.toBe('16 Aug 2026');
      expect(dayText(AUG_16)).toContain('2026');
    });
  });

  describe('dayTextOf', () => {
    afterEach(() => setNumberLocale('en-GB'));

    it('writes a day string in the locale', () => {
      expect(dayTextOf('2026-03-01')).toBe('1 Mar 2026');
    });

    it('writes a calendar day string as the same text as its second', () => {
      expect(dayTextOf('2026-08-16')).toBe(dayText(AUG_16));
      expect(dayTextOf('2026-08-16T06:00:00')).toBe(dayText(AUG_16));
    });

    it('writes the day in the page locale', () => {
      setNumberLocale('de-DE');
      expect(dayTextOf('2026-08-16')).toBe(dayText(AUG_16));
    });
  });

  describe('localDateTime', () => {
    afterEach(() => setNumberLocale('en-GB'));

    it('writes the day in words and a locale time of day after it', () => {
      const at = new Date(2026, 7, 16, 6, 5).getTime();
      expect(localDateTime(at)).toBe('16 Aug 2026 06:05');
    });

    vaultIt('gives nothing for a missing moment', () => {
      expect(localDateTime(null)).toBeNull();
      expect(localDateTime(undefined)).toBeNull();
    });
  });
});
