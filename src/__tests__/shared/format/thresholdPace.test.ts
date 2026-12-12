/**
 * Scenario: the athlete enters threshold pace as minutes and seconds per
 * kilometre or mile, and a figure's day as a calendar date.
 *
 * Expected behaviour: a pace stores as metres per second and reads back as the
 * same minutes and seconds; text that is not a pace is refused; an empty day is
 * today and an impossible date is refused.
 */

import { formatPaceText, parsePaceText, readEffectiveDay } from '@/shared/format/thresholdPace';

describe('parsePaceText', () => {
  it('stores 4:30 per kilometre as metres per second', () => {
    expect(parsePaceText('4:30', true)).toBeCloseTo(3.7037, 4);
  });

  it('stores a mile pace over the mile, not the kilometre', () => {
    expect(parsePaceText('7:15', false)).toBeCloseTo(1609.344 / 435, 2);
  });

  it.each(['', '4', '4:5', '4:60', '0:00', '-4:30', '4:30 /km', '4.5', 'abc'])(
    'refuses %p',
    (text) => {
      expect(parsePaceText(text, true)).toBeNull();
    }
  );
});

describe('formatPaceText', () => {
  it('reads a stored speed back as the minutes and seconds entered', () => {
    expect(formatPaceText(parsePaceText('4:30', true)!, true)).toBe('4:30');
    expect(formatPaceText(parsePaceText('7:05', false)!, false)).toBe('7:05');
  });

  it('pads the seconds', () => {
    expect(formatPaceText(1000 / 245, true)).toBe('4:05');
  });
});

describe('readEffectiveDay', () => {
  vaultIt('takes today for an empty field', () => {
    expect(readEffectiveDay('  ', '2026-06-17')).toBe('2026-06-17');
  });

  it('keeps a real calendar day', () => {
    expect(readEffectiveDay('2026-01-01', '2026-06-17')).toBe('2026-01-01');
    expect(readEffectiveDay('2024-02-29', '2026-06-17')).toBe('2024-02-29');
  });

  it.each(['2026-02-30', '2025-02-29', '2026-13-01', '17/06/2026', '2026-6-1', 'yesterday'])(
    'refuses %p',
    (text) => {
      expect(readEffectiveDay(text, '2026-06-17')).toBeNull();
    }
  );
});
