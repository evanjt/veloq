/**
 * Scenario: a day the connect page writes, in a table cell, an axis, a tooltip or a palette row,
 * comes from one formatter in the page's locale, so one page never mixes ISO days with words.
 *
 * Expected behaviour: a wall-clock second is written as its calendar day in the page locale with
 * no zone shift, a `YYYY-MM-DD` string gives the same text, and the locale chooses the words.
 */

import { dayText, dayTextOf, localDateTime, setNumberLocale } from '../../../web/connect/format';

const AUG_16 = Date.UTC(2026, 7, 16) / 1000;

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

  it('gives nothing for a missing moment', () => {
    expect(localDateTime(null)).toBeNull();
    expect(localDateTime(undefined)).toBeNull();
  });
});
