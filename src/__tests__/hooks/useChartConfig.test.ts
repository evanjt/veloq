import { INSIGHTS_CONFIG, maxAgeDaysFor } from '@/features/insights/lib/config';
import { confidenceScore, scoreInsight, rankingScore } from '@/features/insights/lib/rules';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { generateSectionChangedInsights } from '@/features/insights/generators/sectionChanged';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { generateSectionTrendInsights } from '@/features/insights/generators/sectionTrend';
import type { HrvTrend } from 'veloqrs';
import type { Insight, SectionRankingScores } from '@/features/insights/types';
import { datedSeries } from '../__shared__/datedSeries';
import { buildInsightsParams } from '@/features/insights/lib/insightsParams';

jest.mock('@/features/routes/stores/RouteSettingsStore', () => ({
  isRouteMatchingEnabled: jest.fn(() => false),
}));

const NOW = 1_700_000_000_000;

const t = (key: string) => key;

const THIN_HRV = {
  label: 'trendingUp',
  avg: 62,
  latest: 62,
  dataPoints: 2,
  sparkline: datedSeries([60, 62]),
} as HrvTrend;

function everyInsight(): Insight[] {
  return [
    ...generateEfficiencyTrendInsights(
      [
        {
          sectionId: 's1',
          sectionName: 'Climb',
          direction: 0,
          effortCount: 4,
          hrChangeBpm: -6,
          trendSlope: -0.0123,
          points: [],
        } as never,
      ],
      NOW,
      t
    ),
    ...generateHrvTrendInsight(THIN_HRV, NOW, t),
    ...generatePeriodComparisonInsights(
      { count: 6, totalDuration: 21_600, totalDistance: 120_000, totalTss: 400 },
      { count: 3, totalDuration: 9_000, totalDistance: 50_000, totalTss: 160 },
      null,
      undefined,
      {
        metric: 'tss',
        current: 400,
        previous: 160,
        ratio: 400 / 160 - 1,
        comparedStart: 0,
        direction: 'up',
        verdict: 'moved',
      },
      null,
      NOW,
      t
    ),
    ...generateSectionChangedInsights(
      [{ sectionId: 's2', sectionName: 'Bridge', kind: 'recut', at: NOW - 1000 }],
      NOW,
      t
    ),
    ...generateSectionPRInsights(
      [{ sectionId: 's3', sectionName: 'Sprint', bestTime: 90, daysAgo: 2, traversalCount: 4 }],
      NOW,
      t
    ),
    ...generateSectionTrendInsights(
      [
        {
          sectionId: 's4',
          sectionName: 'Loop',
          trend: 1,
          medianRecentSecs: 120,
          bestTimeSecs: 110,
          traversalCount: 5,
          daysSinceLast: 3,
        },
      ],
      new Set<string>(),
      NOW,
      t
    ),
  ];
}

function periodComparison(count: number) {
  const insight = generatePeriodComparisonInsights(
    { count, totalDuration: 3600 * count, totalDistance: 20_000 * count, totalTss: 60 * count },
    { count, totalDuration: 1800 * count, totalDistance: 10_000 * count, totalTss: 30 * count },
    null,
    undefined,
    {
      metric: 'tss',
      current: 60 * count,
      previous: 30 * count,
      ratio: 1,
      comparedStart: 0,
      direction: 'up',
      verdict: 'moved',
    },
    null,
    NOW,
    t
  )[0];
  expect(insight).toBeDefined();
  return insight;
}

function sectionPr(traversalCount: number) {
  const insight = generateSectionPRInsights(
    [{ sectionId: 's9', sectionName: 'Sprint', bestTime: 90, daysAgo: 2, traversalCount }],
    NOW,
    t
  )[0];
  expect(insight).toBeDefined();
  return insight;
}

const { rankingWeight } = INSIGHTS_CONFIG.scoring;

function ranked(ranking?: SectionRankingScores): Insight {
  return {
    id: 'i',
    category: 'section_trend',
    priority: 2,
    title: 'Sunday Climb getting faster',
    icon: 'x',
    iconTone: 'neutral',
    timestamp: 0,
    isNew: false,
    confidence: 1,
    meta: { sectionId: 's1', ranking },
  } as Insight;
}

const flat = (v: number): SectionRankingScores => ({
  relevance: v,
  recency: v,
  improvement: v,
  anomaly: v,
  engagement: v,
});

describe('insightConfidence', () => {
  /**
   * Scenario: `confidence` was computed by two emit sites out of fifteen, and the
   * ranker gave the other thirteen a flat 0.5. A generator that measured nothing
   * therefore outscored one that measured its own thinness, which is live on the
   * tab since the score became the sort key.
   *
   * Expected behaviour: every generator either computes a confidence from the
   * population it has, or says it has none. The two are not the same to the
   * ranker, and neither is a default.
   */

  // Two days of seven: the thin-but-honest reading Q77 measured the inversion on.

  /** Every insight this suite reaches, from the generators that take fixtures. */

  it('leaves no generator with an uncomputed confidence', () => {
    const insights = everyInsight();
    expect(insights.length).toBeGreaterThan(0);

    for (const insight of insights) {
      expect(insight).toHaveProperty('confidence');
      const { confidence } = insight;
      if (confidence !== null) {
        expect(typeof confidence).toBe('number');
        expect(confidence).toBeGreaterThanOrEqual(0);
        expect(confidence).toBeLessThanOrEqual(1);
      }
    }
  });

  it('scores a declared absence differently from a computed confidence', () => {
    const declared = { confidence: null } as Insight;
    const computed = { confidence: 0.5 } as Insight;

    expect(confidenceScore(declared)).toBe(0);
    expect(confidenceScore(computed)).toBeGreaterThan(0);
    expect(confidenceScore(computed)).not.toBe(confidenceScore(declared));
  });

  vaultIt('does not substitute a default for a confidence nobody computed', () => {
    const uncomputed = {} as Insight;
    expect(confidenceScore(uncomputed)).toBe(0);
  });

  /** A week against a week, from `count` activities in each. */

  it('ranks a thin comparison below a thinner-but-honest trend, and a solid one above it', () => {
    // Q77's acceptance evidence: an HRV trend on two of seven days computed 8.6
    // points and lost to a period comparison that computed nothing and took the
    // flat 15. Now both count, so the one standing on more wins and the one
    // standing on less loses. Same priority throughout, so confidence and the
    // category base are what separate them.
    const hrv = generateHrvTrendInsight(THIN_HRV, NOW, t)[0];
    const thin = periodComparison(1);
    const solid = periodComparison(6);

    expect(hrv).toBeDefined();
    expect(hrv.priority).toBe(thin.priority);
    expect(scoreInsight(hrv).score).toBeGreaterThan(scoreInsight(thin).score);
    expect(scoreInsight(solid).score).toBeGreaterThan(scoreInsight(hrv).score);
  });

  it('never lets a generator that counted nothing outrank one that counted something', () => {
    const counted = { priority: 2, category: 'period_comparison', confidence: 0.1 } as Insight;
    const silent = { priority: 2, category: 'period_comparison', confidence: null } as Insight;

    expect(scoreInsight(counted).score).toBeGreaterThan(scoreInsight(silent).score);
  });

  vaultIt('reports confidence as its own term, not folded into the priority base', () => {
    const scored = scoreInsight({ priority: 2, category: 'hrv_trend', confidence: 1 } as Insight);

    expect(scored.breakdown.confidence).toBe(INSIGHTS_CONFIG.scoring.confidenceWeight);
    expect(scored.breakdown.base).toBe((6 - 2) * 25);
  });

  /** One PR, set over `traversalCount` outings. */

  it('weighs a record by the outings it was set over', () => {
    // A record over three outings and one over fifty used to be the same claim:
    // the row carried no count, so the generator declared it had no population.
    expect(sectionPr(2).confidence).toBeLessThan(sectionPr(8).confidence as number);
    expect(sectionPr(50).confidence).toBe(1);
    expect(scoreInsight(sectionPr(8)).score).toBeGreaterThan(scoreInsight(sectionPr(2)).score);
  });

  it('weighs an FTP step by the days of estimate behind it', () => {
    const step = (sampleCount: number) =>
      generateFitnessMilestoneInsights(
        {
          latestFtp: 260,
          latestDate: NOW,
          previousFtp: 240,
          previousDate: NOW,
          deltaWatts: 20,
          sampleCount,
        },
        null,
        null,
        NOW,
        t
      )[0];

    expect(step(3)).toBeDefined();
    expect(step(3).confidence).toBeLessThan(step(20).confidence as number);
    expect(step(20).confidence).toBe(1);
  });

  it('weighs a pace step by the snapshots behind it', () => {
    const step = (sampleCount: number) =>
      generateFitnessMilestoneInsights(
        {},
        {
          latestPace: 3.5,
          latestPaceMetricText: '4:46',
          previousPaceMetricText: '5:33',
          latestPaceImperialText: '7:40',
          previousPaceImperialText: '8:56',
          latestDate: NOW,
          previousPace: 3.2,
          previousDate: NOW,
          gainPercent: 9.375,
          deltaSeconds: 1000 / 3.2 - 1000 / 3.5,
          sampleCount,
        },
        null,
        NOW,
        t
      )[0];

    expect(step(2)).toBeDefined();
    expect(step(2).confidence).toBeLessThan(step(10).confidence as number);
  });

  it('reads a trend with no count as standing on nothing, not on a default', () => {
    const noCount = generateFitnessMilestoneInsights(
      { latestFtp: 260, latestDate: NOW, previousFtp: 240, previousDate: NOW, deltaWatts: 20 },
      null,
      null,
      NOW,
      t
    )[0];

    expect(noCount.confidence).toBe(0);
  });
});

describe('insightRanking', () => {
  /**
   * Scenario: the engine computes four section scores per section and blends them into
   * a relevance composite. They reach TypeScript, the sections tab ranks on them,
   * and the insights tab shows them as data points while no ranking term reads
   * one.
   *
   * Expected behaviour: a section insight is ranked by what the engine says the
   * section is worth. An insight with no section has no such score and says so,
   * rather than taking a middle the way `confidence` used to.
   */

  vaultIt('scores a section the engine rates highly above one it rates poorly', () => {
    expect(rankingScore(ranked(flat(0.9)))).toBeGreaterThan(rankingScore(ranked(flat(0.2))));
  });

  vaultIt('gives a section the engine rates at its ceiling the whole term', () => {
    expect(rankingScore(ranked(flat(1)))).toBeCloseTo(rankingWeight);
    expect(rankingScore(ranked(flat(0)))).toBe(0);
  });

  vaultIt('scores an insight with no section at zero, not at a middle', () => {
    expect(rankingScore(ranked(undefined))).toBe(0);
  });

  it('follows the engine relevance and ignores a component changed on its own', () => {
    const base = { relevance: 0.5, recency: 0.5, improvement: 0.5, anomaly: 0.5, engagement: 0.5 };
    const reference = rankingScore(ranked(base));

    expect(reference).toBeCloseTo(rankingWeight * 0.5);
    expect(rankingScore(ranked({ ...base, improvement: 1, recency: 0 }))).toBe(reference);
    expect(rankingScore(ranked({ ...base, relevance: 0.8 }))).toBeCloseTo(rankingWeight * 0.8);
  });

  vaultIt('clamps a relevance outside the unit range and ignores a non-finite one', () => {
    expect(rankingScore(ranked({ ...flat(0), relevance: 2 }))).toBeCloseTo(rankingWeight);
    expect(rankingScore(ranked({ ...flat(0), relevance: -1 }))).toBe(0);
    expect(rankingScore(ranked({ ...flat(0), relevance: Number.NaN }))).toBe(0);
  });

  vaultIt('lets the engine score separate two insights the other terms tie', () => {
    const strong = scoreInsight(ranked(flat(1)));
    const weak = scoreInsight(ranked(flat(0)));

    expect(strong.insight.priority).toBe(weak.insight.priority);
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.breakdown.ranking).toBeCloseTo(rankingWeight);
    expect(weak.breakdown.ranking).toBe(0);
  });

  describe('insightsParamsOwnedByConfig', () => {
    // Scenario: the windows and caps the engine is asked for were constants beside
    // the builder while the rules read their own copies from the configuration.
    //
    // Expected behaviour: every number in the engine's parameters comes from
    // `INSIGHTS_CONFIG`, so changing it there changes what the engine is asked.

    describe('insights engine parameters', () => {
      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('asks for the section change window the rules gate on', () => {
        const original = INSIGHTS_CONFIG.recency.section_changed ?? { max: 14 };
        INSIGHTS_CONFIG.recency.section_changed = { max: 30 };
        try {
          expect(maxAgeDaysFor('section_changed')).toBe(30);
          expect(buildInsightsParams().sectionChangeWindowDays).toBe(30);
        } finally {
          INSIGHTS_CONFIG.recency.section_changed = original;
        }
      });

      vaultIt('reads the curation numbers from the configuration', () => {
        const params = buildInsightsParams();
        expect(params.rankedLimit).toBe(INSIGHTS_CONFIG.limits.rankedPerSport);
        expect(params.efficiencyPerSport).toBe(INSIGHTS_CONFIG.limits.efficiencyPerSport);
        expect(params.hrvWindowDays).toBe(INSIGHTS_CONFIG.windows.hrvDays);
        expect(params.efficiencyMinHrChangeBpm).toBe(
          INSIGHTS_CONFIG.thresholds.efficiencyMinHrChangeBpm
        );
      });
    });
  });
});
