/**
 * Scenario: a section ridden forty times and run three times. A run record in
 * the last week produced a card whose confidence stood on 43 traversals, whose
 * icon was a bicycle, and which named no sport anywhere.
 *
 * Expected behaviour: the card carries the record's sport and that sport's
 * traversals, and labels itself with the record's sport rather than the
 * section's.
 */

import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { cardSportType } from '@/features/insights/lib/cardSport';
import type { SectionPR, Insight, TFunc } from '@/features/insights/types';
import { i18n, initialiseI18n } from '@/i18n';
import type { EfficiencyTrend } from 'veloqrs';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { printedValue } from '@/features/insights/lib/printedValue';
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

const NOW = 1_700_000_000_000;
const t = (key: string) => key;

const RUN_PR: SectionPR = {
  sectionId: 'auto1',
  sectionName: 'Shared Climb',
  bestTime: 300,
  daysAgo: 2,
  sportType: 'Run',
  traversalCount: 3,
};

describe('a section PR card', () => {
  it('carries the sport the record was set in', () => {
    const [insight] = generateSectionPRInsights([RUN_PR], NOW, t);
    expect(insight.supportingData?.sections?.[0].sportType).toBe('Run');
  });

  it("carries that sport's traversals, not the section's", () => {
    const [insight] = generateSectionPRInsights([RUN_PR], NOW, t);
    expect(insight.supportingData?.sections?.[0].traversalCount).toBe(3);
  });

  it('stands its confidence on the three runs', () => {
    const [runInsight] = generateSectionPRInsights([RUN_PR], NOW, t);
    const [rideInsight] = generateSectionPRInsights(
      [{ ...RUN_PR, sportType: 'Ride', traversalCount: 43 }],
      NOW,
      t
    );
    expect(runInsight.confidence).toBeLessThan(rideInsight.confidence as number);
  });
});

describe('the sport a card labels itself with', () => {
  it("is the record's, where there is one", () => {
    expect(cardSportType('Run', ['Ride'])).toBe('Run');
  });

  vaultIt("falls back to the section's only sport", () => {
    expect(cardSportType(undefined, ['Ride'])).toBe('Ride');
  });

  it('is nothing for ground several sports have taken, whichever is busier', () => {
    expect(cardSportType(undefined, ['Ride', 'Run'])).toBeUndefined();
  });

  vaultIt('is nothing when neither says', () => {
    expect(cardSportType(undefined, undefined)).toBeUndefined();
    expect(cardSportType(undefined, [])).toBeUndefined();
  });
});

vaultDescribe('insightSheetStatesFigureOnce', () => {
  // Scenario: a section record, a heart rate and HRV trend, and an efficiency
  // trend each print their headline figure in the sheet's hero, and the same
  // figure again in the header subtitle and the body under it.
  //
  // Expected behaviour: where a sheet leads with a hero, neither its subtitle nor
  // its body prints the hero's value. The subtitle keeps what the hero does not
  // (the day of a record, the mean of an HRV trend, the effort count of an
  // efficiency trend), and the body keeps the rule that fired.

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
});
