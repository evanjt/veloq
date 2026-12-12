import { formatSignedPercent, formatDaySpan } from '@/shared/format';

const t = (key: string, { count }: { count: number }) => `${key}:${count}`;

/**
 * Scenario: the week-on-week card printed a fall as "29%" while the card in
 * the same slot printed "-28%", and the chronic branch printed "-0%" for a
 * ratio of exactly zero.
 *
 * Expected behaviour: one format, signed on either side of zero and bare at
 * zero.
 */

describe('formatSignedPercent', () => {
  it('signs a rise', () => {
    expect(formatSignedPercent(0.6)).toBe('+60%');
  });

  it('signs a fall', () => {
    expect(formatSignedPercent(-0.29)).toBe('-29%');
  });

  it('prints zero bare', () => {
    expect(formatSignedPercent(0)).toBe('0%');
  });

  it('prints a move that rounds to zero bare, not as -0%', () => {
    expect(formatSignedPercent(-0.004)).toBe('0%');
    expect(formatSignedPercent(0.004)).toBe('0%');
  });
});

vaultDescribe('daySpan', () => {
  describe('formatDaySpan', () => {
    it.each([
      [1, 'time.daysCount:1'],
      [364, 'time.daysCount:364'],
      [365, 'time.yearsCount:1'],
      [730, 'time.yearsCount:2'],
      [2916, 'time.yearsCount:8'],
    ])('reads %i days as %s', (days, expected) => {
      expect(formatDaySpan(days, t)).toBe(expected);
    });
  });
});
