/**
 * Scenario: the caption under a section's plot and the rank beside the selected effort, both
 * written from the engine's own figures.
 * Expected behaviour: the improvement over the earlier efforts and the record falls, each half
 * only when the engine gave its figure, no change written for a change that rounds to zero, and
 * the rank an ordinal of the counted efforts in the reader's language.
 */

import { createInstance, type TFunction } from 'i18next';
import type { FfiEffortProgress } from 'veloqrs';

import { formatEffortProgress, formatEffortRank } from '@/features/routes/lib/sectionProgress';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { formatMonthYear, formatPercent, formatShortDate } from '@/shared/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';

// The numeric values of FfiImprovementBasis, as the lib file matches them without a runtime import.
const MEDIAN_OF_THREE = 0 as FfiEffortProgress['improvementBasis'];
const FIRST_TO_LAST = 1 as FfiEffortProgress['improvementBasis'];

const RECORD_FALL = Date.UTC(2026, 11, 12) / 1000;
const LAST_DECEMBER = Date.UTC(2025, 11, 14) / 1000;

type ProgressFields = { [K in keyof FfiEffortProgress]?: FfiEffortProgress[K] | undefined };

function progress(overrides: ProgressFields = {}): FfiEffortProgress {
  return { effortCount: 6, recordFalls: 0, ...overrides } as FfiEffortProgress;
}

async function translatorFor(locale: string): Promise<TFunction> {
  const instance = createInstance();
  await instance.init({
    lng: locale,
    resources: { [locale]: { translation: resolvedLocale(locale) } },
    interpolation: { escapeValue: false },
  });
  return instance.t.bind(instance) as unknown as TFunction;
}

const dateOf = (seconds: number) => formatShortDate(wallClockSecondsToLocalDate(seconds));

describe('formatEffortProgress', () => {
  it('states the improvement over the three before, then the record falls with the last dated', async () => {
    const t = await translatorFor('en-GB');

    expect(
      formatEffortProgress(
        progress({
          improvementChange: 0.09,
          improvementBasis: MEDIAN_OF_THREE,
          recordFalls: 3,
          latestRecordFall: RECORD_FALL,
        }),
        t
      )
    ).toBe(
      `Last 3 efforts ${formatPercent(9)} faster than the 3 before. ` +
        `Record fell 3 times in this range, last on ${dateOf(RECORD_FALL)}`
    );
  });

  it('names the month of the oldest effort compared when the engine gives it', async () => {
    const t = await translatorFor('en-GB');
    const month = formatMonthYear(wallClockSecondsToLocalDate(LAST_DECEMBER));

    expect(
      formatEffortProgress(
        progress({
          improvementChange: 0.09,
          improvementBasis: MEDIAN_OF_THREE,
          improvementSince: LAST_DECEMBER,
        }),
        t
      )
    ).toBe(`Last 3 efforts ${formatPercent(9)} faster than the 3 before, back to ${month}`);
    expect(
      formatEffortProgress(
        progress({
          improvementChange: -0.14,
          improvementBasis: FIRST_TO_LAST,
          improvementSince: LAST_DECEMBER,
        }),
        t
      )
    ).toBe(`Latest effort ${formatPercent(14)} slower than the first, back to ${month}`);
  });

  it('compares the latest effort with the first when fewer than six are counted', async () => {
    const t = await translatorFor('en-GB');

    expect(
      formatEffortProgress(
        progress({ improvementChange: -0.14, improvementBasis: FIRST_TO_LAST }),
        t
      )
    ).toBe(`Latest effort ${formatPercent(14)} slower than the first`);
  });

  it('writes one record fall as a single fall, dated', async () => {
    const t = await translatorFor('en-GB');

    expect(
      formatEffortProgress(progress({ recordFalls: 1, latestRecordFall: RECORD_FALL }), t)
    ).toBe(`Record fell once in this range, on ${dateOf(RECORD_FALL)}`);
  });

  it('never writes a change that rounds to zero, and keeps the record falls', async () => {
    const t = await translatorFor('en-GB');

    expect(
      formatEffortProgress(
        progress({ improvementChange: 0.001, improvementBasis: MEDIAN_OF_THREE }),
        t
      )
    ).toBeNull();
    expect(
      formatEffortProgress(
        progress({
          improvementChange: 0,
          improvementBasis: MEDIAN_OF_THREE,
          recordFalls: 2,
          latestRecordFall: RECORD_FALL,
        }),
        t
      )
    ).toBe(`Record fell 2 times in this range, last on ${dateOf(RECORD_FALL)}`);
  });
});

describe('formatEffortRank', () => {
  it('reads the rank as an English ordinal of the counted efforts', async () => {
    const t = await translatorFor('en-GB');

    expect(formatEffortRank(2, 6, t)).toBe('2nd of 6');
    expect(formatEffortRank(3, 6, t)).toBe('3rd of 6');
    expect(formatEffortRank(11, 12, t)).toBe('11th of 12');
    expect(formatEffortRank(21, 22, t)).toBe('21st of 22');
  });

  it('reads the rank as a German ordinal of the counted efforts', async () => {
    const t = await translatorFor('de-DE');

    expect(formatEffortRank(2, 6, t)).toBe('2. von 6');
    expect(formatEffortRank(11, 12, t)).toBe('11. von 12');
  });
});
