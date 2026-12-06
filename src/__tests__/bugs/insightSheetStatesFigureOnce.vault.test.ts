/**
 * Scenario: a section record, a heart rate and HRV trend, and an efficiency
 * trend each print their headline figure in the sheet's hero, and the same
 * figure again in the header subtitle and the body under it.
 *
 * Expected behaviour: where a sheet leads with a hero, neither its subtitle nor
 * its body prints the hero's value. The subtitle keeps what the hero does not
 * (the day of a record, the mean of an HRV trend, the effort count of an
 * efficiency trend), and the body keeps the rule that fired.
 */

import { i18n, initialiseI18n } from '@/i18n';
import type { EfficiencyTrend } from 'veloqrs';
import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { printedValue } from '@/features/insights/lib/printedValue';
import type { Insight, TFunc } from '@/features/insights/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

const t = i18n.t.bind(i18n) as unknown as TFunc;
const NOW = Date.now();
const DAY_S = 86_400;
const NOW_S = NOW / 1000;

beforeAll(() => initialiseI18n('en-GB'));

function expectHeroOnce(insight: Insight) {
  const hero = insight.supportingData?.hero;
  expect(hero).toBeDefined();
  const figure = printedValue(hero as NonNullable<typeof hero>);
  expect(insight.subtitle ?? '').not.toContain(figure);
  expect(insight.body ?? '').not.toContain(figure);
}

describe('a section record sheet', () => {
  vaultIt('does not print the record time in its subtitle or body', () => {
    const [insight] = generateSectionPRInsights(
      [
        {
          sectionId: 'quarry-lane',
          sectionName: 'Quarry Lane',
          bestTime: 312,
          daysAgo: 1,
          sportType: 'Run',
          traversalCount: 9,
        },
      ],
      NOW,
      t
    );

    expect(insight.supportingData?.hero?.value).toBe('5:12');
    expectHeroOnce(insight);
    expect(insight.subtitle).toBe('Yesterday');
  });
});

describe('an HRV trend sheet', () => {
  const trend = (label: string, reason?: string) => ({
    label,
    ...(reason ? { reason } : {}),
    avg: 50,
    latest: 52,
    dataPoints: 6,
    sparkline: [
      { value: 50, date: NOW_S - 2 * DAY_S },
      { value: 52, date: NOW_S - DAY_S },
    ],
  });

  vaultIt.each([
    ['a rise', trend('trendingUp', 'halves')],
    ['a fall', trend('trendingDown', 'halves')],
    ['a steady week', trend('stable', 'halves')],
    ['two low readings', trend('trendingDown', 'lastTwoDays')],
  ])('does not print the latest reading again for %s', (_, shape) => {
    const [insight] = generateHrvTrendInsight(shape, NOW, t);

    expectHeroOnce(insight);
    expect(insight.subtitle).toBe('Mean 50 ms');
  });
});

describe('an efficiency trend sheet', () => {
  const trend = (overrides: Partial<EfficiencyTrend>): EfficiencyTrend =>
    ({
      sectionId: 'quarry-lane',
      sectionName: 'Quarry Lane',
      sportType: 'Run',
      points: [
        { date: NOW_S - 3 * DAY_S, hrPaceRatio: 150 },
        { date: NOW_S - DAY_S, hrPaceRatio: 146 },
      ],
      trendSlope: -0.0004,
      direction: 0,
      hrChangeBpm: -6.2,
      effortCount: 6,
      ...overrides,
    }) as EfficiencyTrend;

  vaultIt('does not print the modelled heart rate change again when efficiency improves', () => {
    const [insight] = generateEfficiencyTrendInsights([trend({})], NOW, t);

    expectHeroOnce(insight);
    expect(insight.subtitle).toMatch(/\b6\b/);
  });

  vaultIt('does not print the modelled heart rate change again when efficiency worsens', () => {
    const [insight] = generateEfficiencyTrendInsights(
      [trend({ direction: 2, hrChangeBpm: 6.2, trendSlope: 0.0004 })],
      NOW,
      t
    );

    expectHeroOnce(insight);
  });
});
