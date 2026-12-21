import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { generateStrengthInsights } from '@/features/insights/generators/strength';
import type {
  StrengthBalancePair,
  StrengthProgressionRecord,
  StrengthSummary,
} from '@/features/strength/types';
import { formatBalanceRatio } from '@/features/strength/lib/formatting';
import { generateInsights } from '@/features/insights/lib/generateInsights';

const en = resolvedLocale('en-AU');

const english = en as unknown as { strength: Record<string, Record<string, string>> };

const t = (key: string, params?: Record<string, string | number>) => {
  const [, group, name] = key.match(/^strength\.(muscles|balancePairs)\.(\w+)$/) ?? [];
  if (group) return english.strength[group][name];
  if (!params) return key;
  return `${key}:${JSON.stringify(params)}`;
};

/**
 * The balance verdict is the engine's, so a fixture states it rather than
 * re-deriving it here: `strength/aggregate.rs` owns the arithmetic and its own
 * tests cover it.
 */
function makeSummary(
  muscles: { slug: string; weightedSets: number }[],
  activityCount = 4,
  balance: StrengthSummary['balance'] = []
): StrengthSummary {
  return {
    muscleVolumes: muscles.map((muscle) => ({
      slug: muscle.slug,
      primarySets: Math.floor(muscle.weightedSets),
      secondarySets: 0,
      weightedSets: muscle.weightedSets,
      totalReps: 0,
      volumeKg: 0,
      exerciseNames: [],
      shade: 1,
    })),
    activityCount,
    totalSets: muscles.reduce((sum, muscle) => sum + Math.round(muscle.weightedSets), 0),
    maxWeightedSets: Math.max(0, ...muscles.map((muscle) => muscle.weightedSets)),
    shadeCeilings: [0, 0, 0, 0, 0],
    minBalanceWeightedSets: 4,
    balance,
  };
}

function makeProgression(
  muscleSlug: string,
  weeklyWeightedSets: number[],
  fields: Partial<StrengthProgressionRecord> = {}
): StrengthProgressionRecord {
  const baseline = weeklyWeightedSets.slice(0, 2);
  const recent = weeklyWeightedSets.slice(-2);
  const average = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
  const baselineAverage = average(baseline);
  const recentAverage = average(recent);

  return {
    muscleSlug,
    weeklyWeightedSets,
    recentAverage,
    baselineAverage,
    peakWeightedSets: Math.max(0, ...weeklyWeightedSets),
    changePct:
      baselineAverage > 0 ? ((recentAverage - baselineAverage) / baselineAverage) * 100 : null,
    trend:
      recentAverage > baselineAverage ? 'up' : recentAverage < baselineAverage ? 'down' : 'flat',
    signalDelta: null,
    ...fields,
  };
}

describe('strengthInsights', () => {
  describe('generateStrengthInsights', () => {
    const pushPull = (
      leftWeightedSets: number,
      rightWeightedSets: number
    ): StrengthSummary['balance'][number] => ({
      id: 'push_pull',
      leftSlug: 'chest',
      rightSlug: 'upper-back',
      leftWeightedSets,
      rightWeightedSets,
      dominantSlug: 'chest',
      ratio: leftWeightedSets / rightWeightedSets,
      status: 'imbalanced',
    });

    const datedWeeks = (dates: number[]) =>
      dates.map((startTs, index) => ({
        ...makeSummary(
          [{ slug: 'chest', weightedSets: index + 2 }],
          index + 1,
          index === 1 ? [] : [pushPull(index + 2, index + 1)]
        ),
        startTs,
      }));

    it('draws no weekly history under the floor and states each figure instead', () => {
      const monthly = makeSummary([{ slug: 'chest', weightedSets: 16 }], 8, [pushPull(3, 1.5)]);
      const weekly = datedWeeks([1000, 2000, 3000, 4000]);

      const result = generateStrengthInsights(
        monthly,
        weekly,
        [makeProgression('chest', [2, 3, 4, 5])],
        5000,
        t
      );
      const card = (id: string) => result.find((insight) => insight.id === id)!;

      for (const id of [
        'strength_balance-push_pull',
        'strength_snapshot',
        'strength_progression-chest',
      ]) {
        expect(card(id).supportingData?.history).toBeUndefined();
        expect(card(id).supportingData?.dataTarget).toBe('/insights?tab=strength');
      }

      expect(card('strength_progression-chest').supportingData?.hero).toMatchObject({
        value: '4.5',
        unit: 'strength.sets',
      });
      expect(card('strength_progression-chest').supportingData?.change).toMatchObject({
        value: '+80%',
      });
      expect(card('strength_balance-push_pull').supportingData?.hero).toMatchObject({
        value: '2.0x',
      });
      expect(card('strength_balance-push_pull').supportingData?.change).toBeUndefined();
      expect(card('strength_snapshot').supportingData?.hero).toMatchObject({ value: 8 });
      expect(card('strength_snapshot').supportingData?.change).toBeUndefined();
    });

    it('states a rise from nothing as new rather than a percentage', () => {
      const monthly = makeSummary([{ slug: 'chest', weightedSets: 16 }]);
      const weekly = [0, 1, 2, 3].map(() => makeSummary([{ slug: 'chest', weightedSets: 4 }], 1));
      const progression = generateStrengthInsights(
        monthly,
        weekly,
        [makeProgression('chest', [0, 0, 4, 8])],
        5000,
        t
      ).find((insight) => insight.id === 'strength_progression-chest');

      expect(progression!.supportingData?.hero).toMatchObject({ value: '6' });
      expect(progression!.supportingData?.change).toMatchObject({ value: 'strength.newSignal' });
    });

    it('draws the weekly bars once the weeks reach the floor', () => {
      const dates = [1000, 2000, 3000, 4000, 5000, 6000];
      const monthly = makeSummary([{ slug: 'chest', weightedSets: 16 }], 8, [pushPull(16, 8)]);

      const result = generateStrengthInsights(
        monthly,
        datedWeeks(dates),
        [makeProgression('chest', [2, 3, 4, 5, 6, 7])],
        7000,
        t
      );
      const history = (id: string) =>
        result.find((insight) => insight.id === id)?.supportingData?.history;

      expect(history('strength_balance-push_pull')).toEqual({
        kind: 'bars',
        target: '/insights?tab=strength',
        mark: { date: 6000 },
        series: [
          {
            label: 'Chest',
            points: dates.map((date, index) => ({ date, value: index === 1 ? 0 : index + 2 })),
          },
          {
            label: 'Upper back',
            points: dates.map((date, index) => ({ date, value: index === 1 ? 0 : index + 1 })),
          },
        ],
      });
      expect(history('strength_snapshot')).toMatchObject({
        kind: 'bars',
        series: [{ points: dates.map((date, index) => ({ date, value: index + 1 })) }],
      });
      expect(history('strength_progression-chest')).toMatchObject({
        kind: 'bars',
        series: [{ points: dates.map((date, index) => ({ date, value: index + 2 })) }],
      });
    });

    it('emits a progression insight for a muscle with clear recent growth', () => {
      const monthly = makeSummary([
        { slug: 'hamstring', weightedSets: 18 },
        { slug: 'quadriceps', weightedSets: 6 },
      ]);
      const weekly = [
        makeSummary([{ slug: 'hamstring', weightedSets: 2 }], 1),
        makeSummary([{ slug: 'hamstring', weightedSets: 3 }], 1),
        makeSummary([{ slug: 'hamstring', weightedSets: 6 }], 1),
        makeSummary([{ slug: 'hamstring', weightedSets: 7 }], 1),
      ];

      const result = generateStrengthInsights(
        monthly,
        weekly,
        [makeProgression('hamstring', [2, 3, 6, 7])],
        Date.now(),
        t
      );
      const progression = result.find((insight) => insight.id === 'strength_progression-hamstring');
      expect(progression!.title).toContain('Hamstrings');
      expect(progression!.supportingData?.hero).toMatchObject({ value: '6.5' });
    });

    it('does not emit strength insights when there is no meaningful signal', () => {
      const monthly = makeSummary([
        { slug: 'quadriceps', weightedSets: 1 },
        { slug: 'hamstring', weightedSets: 1 },
      ]);
      const weekly = [
        makeSummary(
          [
            { slug: 'quadriceps', weightedSets: 1 },
            { slug: 'hamstring', weightedSets: 1 },
          ],
          1
        ),
        makeSummary(
          [
            { slug: 'quadriceps', weightedSets: 1 },
            { slug: 'hamstring', weightedSets: 1 },
          ],
          1
        ),
        makeSummary([], 0),
        makeSummary([], 0),
      ];

      const result = generateStrengthInsights(
        monthly,
        weekly,
        [makeProgression('quadriceps', [1, 1, 0, 0]), makeProgression('hamstring', [1, 1, 0, 0])],
        Date.now(),
        t
      );
      expect(result).toEqual([]);
    });

    // A record that disagrees with the weekly summaries is the one that shows,
    // which is what proves nothing re-derives the ranking here.
    it('reads the engine ranking rather than the weekly summaries', () => {
      const monthly = makeSummary([{ slug: 'chest', weightedSets: 18 }]);
      const weekly = [
        makeSummary([{ slug: 'chest', weightedSets: 9 }], 1),
        makeSummary([{ slug: 'chest', weightedSets: 9 }], 1),
        makeSummary([{ slug: 'chest', weightedSets: 0 }], 1),
        makeSummary([{ slug: 'chest', weightedSets: 0 }], 1),
      ];

      const result = generateStrengthInsights(
        monthly,
        weekly,
        [makeProgression('chest', [1, 2, 5, 6])],
        Date.now(),
        t
      );
      const progression = result.find((insight) => insight.id === 'strength_progression-chest');

      expect(progression!.supportingData?.hero).toMatchObject({ value: '5.5' });
      expect(progression!.iconTone).toBe('neutral');
    });
  });

  describe('the progression body', () => {
    const monthly = makeSummary([{ slug: 'hamstring', weightedSets: 18 }]);
    const weekly = [0, 1, 2, 3].map(() => makeSummary([{ slug: 'hamstring', weightedSets: 4 }], 1));

    const bodyFor = (weeks: number[]) =>
      generateStrengthInsights(
        monthly,
        weekly,
        [makeProgression('hamstring', weeks)],
        Date.now(),
        t
      ).find((insight) => insight.id === 'strength_progression-hamstring')?.body;

    it('gives both averages when the volume starts from zero', () => {
      expect(bodyFor([0, 0, 4, 8])).toBe(
        t('insights.strengthProgression.shiftBody', { muscle: 'Hamstrings', from: '0', to: '6' })
      );
    });

    it('gives both averages when the volume starts from something', () => {
      expect(bodyFor([2, 4, 6, 8])).toBe(
        t('insights.strengthProgression.shiftBody', { muscle: 'Hamstrings', from: '3', to: '7' })
      );
    });

    it('has nothing to say about a muscle with no volume either side', () => {
      expect(bodyFor([0, 0, 0, 0])).toBeUndefined();
    });
  });

  describe('the one ratio formatter', () => {
    const pair = (fields: Partial<StrengthBalancePair>): StrengthBalancePair => ({
      id: 'p',
      label: 'Pair',
      leftSlug: 'a',
      rightSlug: 'b',
      dominantSlug: null,
      leftLabel: 'A',
      rightLabel: 'B',
      leftWeightedSets: 0,
      rightWeightedSets: 0,
      ratio: null,
      status: 'insufficient',
      dominantLabel: null,
      ...fields,
    });

    it('prints the ratio when there is one', () => {
      expect(formatBalanceRatio(pair({ ratio: 1.24, status: 'balanced' }), t)).toBe('1.2x');
      expect(formatBalanceRatio(pair({ ratio: 12.4, status: 'imbalanced' }), t)).toBe('12x');
    });
  });

  describe('the strength gates', () => {
    it('emits the snapshot at exactly the minimum sets, as the per-muscle gate does', () => {
      const monthly = makeSummary([{ slug: 'hamstring', weightedSets: 4 }]);
      const weekly = [makeSummary([{ slug: 'hamstring', weightedSets: 4 }], 1)];
      const ids = generateStrengthInsights(monthly, weekly, [], Date.now(), t).map((i) => i.id);
      expect(ids).toContain('strength_snapshot');
    });

    it('takes the engine trend as the verdict whatever the rounded change reads', () => {
      const monthly = makeSummary([{ slug: 'hamstring', weightedSets: 18 }]);
      const weekly = [makeSummary([{ slug: 'hamstring', weightedSets: 6 }], 1)];
      const progression = makeProgression('hamstring', [5, 5, 6, 6], {
        changePct: 10,
        trend: 'up',
      });
      const ids = generateStrengthInsights(monthly, weekly, [progression], Date.now(), t).map(
        (i) => i.id
      );
      expect(ids).toContain('strength_progression-hamstring');
    });

    it.each([
      ['up', [2, 3, 5, 6], 120],
      ['down', [4, 4, 0, 1], -80],
    ] as const)(
      'judges a %s move in weekly sets on the neutral rung',
      (trend, weeks, changePct) => {
        const monthly = makeSummary([{ slug: 'chest', weightedSets: 14 }]);
        const weekly = [makeSummary([{ slug: 'chest', weightedSets: 6 }], 1)];
        const progression = generateStrengthInsights(
          monthly,
          weekly,
          [makeProgression('chest', [...weeks], { changePct, trend })],
          Date.now(),
          t
        ).find((insight) => insight.id === 'strength_progression-chest');

        expect(progression!.iconTone).toBe('neutral');
        expect(progression!.supportingData?.trend).toEqual({ direction: trend, verdict: 'moved' });
      }
    );
  });
});

/**
 * Scenario: strength insights are generated inside the shared insight
 * pipeline rather than beside it.
 * Expected behaviour: they are scored against `categoryBase`, capped by
 * `maxPerCategory` and counted against `maxTotal`, with no private
 * score-and-pick of their own.
 */
describe('strengthInsightsPipeline', () => {
  const en = resolvedLocale('en-AU');

  const english = en as unknown as { strength: Record<string, Record<string, string>> };

  const t = (key: string, params?: Record<string, string | number>) => {
    const [, group, name] = key.match(/^strength\.(muscles|balancePairs)\.(\w+)$/) ?? [];
    if (group) return english.strength[group][name];
    if (!params) return key;
    return `${key}:${JSON.stringify(params)}`;
  };

  function makeSummary(
    muscles: { slug: string; weightedSets: number }[],
    activityCount = 4,
    balance: StrengthSummary['balance'] = []
  ): StrengthSummary {
    return {
      muscleVolumes: muscles.map((muscle) => ({
        slug: muscle.slug,
        primarySets: Math.floor(muscle.weightedSets),
        secondarySets: 0,
        weightedSets: muscle.weightedSets,
        totalReps: 0,
        volumeKg: 0,
        exerciseNames: [],
        shade: 1,
      })),
      activityCount,
      totalSets: muscles.reduce((sum, muscle) => sum + Math.round(muscle.weightedSets), 0),
      maxWeightedSets: Math.max(0, ...muscles.map((muscle) => muscle.weightedSets)),
      shadeCeilings: [0, 0, 0, 0, 0],
      minBalanceWeightedSets: 4,
      balance,
    };
  }

  const GROWING = ['hamstring', 'quadriceps', 'chest', 'upper-back', 'glutes', 'calves'];

  function growingMonthly(): StrengthSummary {
    return makeSummary(GROWING.map((slug) => ({ slug, weightedSets: 18 })));
  }

  function growingWeekly(): StrengthSummary[] {
    return [2, 3, 6, 7].map((sets) =>
      makeSummary(
        GROWING.map((slug) => ({ slug, weightedSets: sets })),
        1
      )
    );
  }

  function growingProgressions(): StrengthProgressionRecord[] {
    return GROWING.map((slug) => ({
      muscleSlug: slug,
      weeklyWeightedSets: [2, 3, 6, 7],
      recentAverage: 6.5,
      baselineAverage: 2.5,
      peakWeightedSets: 7,
      changePct: 160,
      trend: 'up' as const,
      // The engine's reading of this series: a 4-set rise over weeks whose
      // population deviation is sqrt(4.25).
      signalDelta: 4 / Math.sqrt(4.25),
    }));
  }

  function emptyInput() {
    return {
      currentPeriod: null,
      previousPeriod: null,
      ftpTrend: null,
      paceTrend: null,
      recentPRs: [],
      sectionTrends: [],
    };
  }

  describe('strength insights inside the shared pipeline', () => {
    it('surfaces strength insights from generateInsights', () => {
      const result = generateInsights(
        {
          ...emptyInput(),
          strengthMonthly: growingMonthly(),
          strengthWeekly: growingWeekly(),
          strengthProgressions: growingProgressions(),
        },
        t,
        generateStrengthInsights
      );

      expect(result.some((insight) => insight.category === 'strength_progression')).toBe(true);
    });

    it('yields no strength candidates when there is no strength data', () => {
      const result = generateInsights(
        { ...emptyInput(), strengthMonthly: null, strengthWeekly: [], strengthProgressions: [] },
        t,
        generateStrengthInsights
      );

      expect(result).toEqual([]);
    });
  });
});
