import { formatReps, formatBestSet, strengthSessionLine } from '@/features/strength/lib/formatting';
import { ABSENT } from '@/shared/format/absent';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => ({ getCurrentLanguage: () => 'de-DE' }),
    () => jest.requireActual('@/i18n'),
  ])
);

const t = (key: string, values?: { count?: number }) =>
  key === 'strength.repsCount' ? `${values?.count} reps` : key;

afterAll(settleVariants);

describe('strengthRepsLocale', () => {
  beforeAll(() => {
    useVariant('@/i18n', 0);
  });

  /**
   * Scenario: a set logged with half a repetition, read in a language that
   * writes a decimal comma.
   *
   * Expected behaviour: the count uses the language's separator and a whole
   * count prints with no decimals.
   */

  describe('formatReps', () => {
    it('writes a half rep with the decimal comma', () => {
      expect(formatReps(7.5)).toBe('7,5');
    });

    it('prints a whole count with no decimals', () => {
      expect(formatReps(8)).toBe('8');
    });
  });
});

describe('strengthBestSet', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
  });

  /**
   * Expected behaviour: a best set prints the figures it carries. A body-weight
   * set has repetitions and no load, so it reads as its repetitions alone rather
   * than as a 0 kg lift.
   */

  it('prints the load and the repetitions of a loaded set', () => {
    expect(formatBestSet({ weightKg: 60, repetitions: 8 }, true, t)).toBe('60 kg · 8 reps');
  });

  it('prints the repetitions alone for a set with no load', () => {
    expect(formatBestSet({ weightKg: undefined, repetitions: 12 }, true, t)).toBe('12 reps');
    expect(formatBestSet({ weightKg: undefined, repetitions: 12 }, false, t)).toBe('12 reps');
  });

  it('prints the load alone for a set with no repetitions', () => {
    expect(formatBestSet({ weightKg: 40, repetitions: undefined }, false, t)).toBe('88.2 lbs');
  });

  vaultIt('prints the absent mark for a set that carries neither', () => {
    expect(formatBestSet({ weightKg: undefined, repetitions: undefined }, true, t)).toBe(ABSENT);
  });
});

describe('strengthSessionLine', () => {
  /**
   * Scenario: the line that opens the Exercises page.
   *
   * Expected behaviour: it names the exercises, the sets and the weight lifted, and leaves the
   * weight out when nothing was lifted with a load.
   */
  const counted = (key: string, values?: { count?: number }) => `${values?.count} ${key}`;

  it('has an exercise, a set and a weight part for a loaded session', () => {
    const line = strengthSessionLine(3, { activeSetCount: 9, totalVolumeKg: 1577 }, true, counted);
    expect(line.split(' · ')).toEqual([
      '3 strength.exerciseCount',
      '9 activity.muscle.setCount',
      '1,577 kg',
    ]);
  });

  it('drops the weight part when no weight was lifted', () => {
    const line = strengthSessionLine(3, { activeSetCount: 9, totalVolumeKg: 0 }, true, counted);
    expect(line.split(' · ')).toHaveLength(2);
  });
});
