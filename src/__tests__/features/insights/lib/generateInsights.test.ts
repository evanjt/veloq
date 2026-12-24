import type { RoutePath } from '@/shared/app/navigation';
import {
  generateInsights,
  getLastInsightOutcome,
  InsightInputData,
} from '@/features/insights/lib/generateInsights';
import {
  consolidateInsights,
  computeInsightsFromData,
} from '@/features/insights/lib/computeInsightsData';
import type { Insight } from '@/types';
import type {
  PeriodComparison,
  PeriodStats,
  Insight as InsightInsightSectionSportIdentity,
  SectionRankingEntry,
  SectionRankingScores,
  SectionTrendData,
} from '@/features/insights/types';
import { trendOfMetric, trendVerdict } from '@/shared/format/trend';
import { getEngine } from '@/shared/native/engine';
import type { HrvTrend, StalePrOpportunity, EfficiencyTrend, InsightsData } from 'veloqrs';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import type { InsightInputData as InsightInputDataInsightSectionSportIdentity } from '@/features/insights/lib/generateInsights';
import { sectionPairKey } from '@/features/insights/lib/sectionIdentity';
import { computeInsightFingerprint, diffInsights } from '@/features/insights/store';
import { EfficiencyDirection } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { sectionTrendCandidate } from '@/__tests__/__shared__/sectionTrendCandidate';
import { sectionChangedCandidate } from '@/__tests__/__shared__/sectionChangedCandidate';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
      () => ({
        isRouteMatchingEnabled: jest.fn(() => true),
      }),
    ]
  )
);

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const withHrv = (input: InsightInputData, trend: HrvTrend | null): InsightInputData => ({
  ...input,
  hrvTrend: trend,
});

const withStalePrs = (input: InsightInputData, rows: StalePrOpportunity[]): InsightInputData => ({
  ...input,
  stalePrOpportunities: rows,
});

const mockT = (key: string, params?: Record<string, string | number>): string => {
  if (!params) return key;
  const paramStr = Object.entries(params)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
  return `${key} {${paramStr}}`;
};

function withComparisons(input: InsightInputData): InsightInputData {
  const compare = (current: PeriodStats, previous: PeriodStats): PeriodComparison | null => {
    const metric = previous.totalTss > 0 && current.totalTss > 0 ? 'tss' : 'duration';
    const cur = metric === 'tss' ? current.totalTss : current.totalDuration;
    const prev = metric === 'tss' ? previous.totalTss : previous.totalDuration;
    if (prev <= 0 || cur <= 0) return null;
    const trendMetric = metric === 'tss' ? 'weekTss' : 'weekHours';
    const scale = metric === 'tss' ? 1 : 1 / 3600;
    const direction = trendOfMetric(trendMetric, cur * scale, prev * scale);
    const verdict = trendVerdict(trendMetric, direction);
    return {
      metric,
      current: cur,
      previous: prev,
      ratio: cur / prev - 1,
      comparedStart: 0,
      direction,
      verdict,
    };
  };
  const { currentPeriod, previousPeriod, chronicPeriod } = input;
  return {
    ...input,
    weekOverWeek:
      currentPeriod && previousPeriod && currentPeriod.count > 0
        ? compare(currentPeriod, previousPeriod)
        : null,
    weekAgainstChronic:
      previousPeriod && chronicPeriod && previousPeriod.count > 0
        ? compare(previousPeriod, chronicPeriod)
        : null,
  };
}

const EMPTY_INPUT: InsightInputData = {
  currentPeriod: null,
  previousPeriod: null,
  ftpTrend: null,
  paceTrend: null,
  recentPRs: [],
  sectionTrends: [],
};

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

const EMPTY: InsightInputDataInsightSectionSportIdentity = {
  currentPeriod: null,
  previousPeriod: null,
  ftpTrend: null,
  paceTrend: null,
  recentPRs: [],
  sectionTrends: [],
};

const SECTION = 'cedar-hill';

/** The engine's ranking per pair, as the pipeline sends it, read off the trends that carry one. */
function rankingsOf(
  trends: readonly { sectionId: string; sportType?: string | undefined; ranking?: unknown }[]
): SectionRankingEntry[] {
  return trends.flatMap((t) =>
    t.ranking
      ? [
          {
            sectionId: t.sectionId,
            sportType: t.sportType,
            ranking: t.ranking as SectionRankingScores,
          },
        ]
      : []
  );
}

function trend(sportType: string, over: Partial<SectionTrendData> = {}): SectionTrendData {
  return {
    sectionId: SECTION,
    sectionName: 'Cedar Hill',
    trend: sportType === 'Ride' ? 1 : -1,
    medianRecentSecs: sportType === 'Ride' ? 300 : 900,
    bestTimeSecs: sportType === 'Ride' ? 280 : 850,
    traversalCount: sportType === 'Ride' ? 12 : 7,
    sportType,
    daysSinceLast: 3,
    ...over,
  };
}

function pr(sportType: string) {
  return {
    sectionId: SECTION,
    sectionName: 'Cedar Hill',
    bestTime: sportType === 'Ride' ? 280 : 850,
    daysAgo: 4,
    sportType,
    traversalCount: sportType === 'Ride' ? 12 : 7,
    recentEfforts: [],
    previewPoints: [],
  };
}

function stale(sportType: string, id = SECTION): StalePrOpportunity {
  return {
    sectionId: id,
    sectionName: 'Cedar Hill',
    bestTimeSecs: 300,
    daysSinceLast: 60,
    traversalCount: 8,
    fitnessMetric: sportType === 'Ride' ? 'power' : 'pace',
    currentValue: sportType === 'Ride' ? 270 : 3.5,
    previousValue: sportType === 'Ride' ? 250 : 3.2,
    gainPercent: 8,
    unit: sportType === 'Ride' ? 'W' : '/km',
    sportType,
    recentEfforts: [],
    prDate: 1_700_000_000,
    fitnessHistory: [],
  };
}

const ids = (insights: InsightInsightSectionSportIdentity[], category: string) =>
  insights.filter((i) => i.category === category).map((i) => i.id);

afterAll(settleVariants);

describe('generateInsights', () => {
  beforeAll(() => {
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
  });

  /**
   * The HRV verdict and the stale-PR filter are both the engine's, and both ride
   * the insights bundle. A generator test states what the bundle carried rather
   * than stubbing a call the pipeline no longer makes.
   */

  // Mock translation function - returns key with interpolated params

  /**
   * The fixture's weeks plus the comparisons `insights_data` carries for them.
   *
   * The ratio and the metric are the engine's, so a generator fixture states its
   * two weeks and this fills the engine half on the same terms `screens.rs` uses.
   */

  describe('generateInsights', () => {
    // ============================================================
    // EDGE CASES
    // ============================================================

    describe('edge cases', () => {
      it('previous period with zero duration does not crash', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: {
              count: 5,
              totalDuration: 7200,
              totalDistance: 100000,
              totalTss: 200,
            },
            previousPeriod: {
              count: 0,
              totalDuration: 0,
              totalDistance: 0,
              totalTss: 0,
            },
          }),
          mockT
        );
        expect(result.find((i) => i.id === 'period_comparison-volume')).toBeUndefined();
      });
    });

    // ============================================================
    // HRV TREND (Priority 2) - replaces recovery readiness
    // ============================================================

    describe('HRV trend', () => {
      afterEach(() => {
        mockGetEngine.mockReturnValue(null);
      });

      it('generates nothing when the engine withholds a verdict', () => {
        const result = generateInsights(withHrv(EMPTY_INPUT, null), mockT);
        expect(result.find((i) => i.id === 'hrv_trend')).toBeUndefined();
      });

      it('generates nothing when the bundle carried no verdict at all', () => {
        const result = generateInsights(EMPTY_INPUT, mockT);
        expect(result.find((i) => i.id === 'hrv_trend')).toBeUndefined();
      });
    });

    // ============================================================
    // FITNESS MILESTONES (Priority 2)
    // ============================================================

    describe('fitness milestones', () => {
      it('does not generate FTP insight when FTP decreased', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            ftpTrend: {
              latestFtp: 240,
              latestDate: BigInt(1000),
              previousFtp: 250,
              previousDate: BigInt(500),
            },
          },
          mockT
        );
        expect(result.find((i) => i.id === 'fitness_milestone-ftp')).toBeUndefined();
      });

      it('does not generate pace insight when pace got worse', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            paceTrend: {
              latestPace: 1000 / 320,
              latestDate: BigInt(1000),
              previousPace: 1000 / 300,
              previousDate: BigInt(500),
            },
          },
          mockT
        );
        expect(result.find((i) => i.id === 'fitness_milestone-pace')).toBeUndefined();
      });
    });

    // ============================================================
    // PERIOD COMPARISON (Priority 2)
    // ============================================================

    describe('period comparison', () => {
      it('reports the engine ratio rather than dividing the two weeks again', () => {
        // The weeks say +25%, the engine says +60%. A generator still doing the
        // divide would round 25 and read the metric off the totals.
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            currentPeriod: { count: 5, totalDuration: 7200, totalDistance: 100000, totalTss: 250 },
            previousPeriod: { count: 4, totalDuration: 5000, totalDistance: 80000, totalTss: 200 },
            weekOverWeek: {
              metric: 'tss',
              current: 320,
              previous: 200,
              ratio: 0.6,
              comparedStart: 0,
              direction: 'up',
              verdict: 'moved',
            },
            weekAgainstChronic: null,
          },
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.title).toContain('percent: +60%');
        expect(vol!.supportingData!.comparisonData!.change.value).toBe('+60%');
      });

      it('signs a week-on-week fall, so a 29% drop does not read as a rise', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            currentPeriod: { count: 3, totalDuration: 5000, totalDistance: 60000, totalTss: 449 },
            previousPeriod: { count: 5, totalDuration: 7200, totalDistance: 90000, totalTss: 632 },
            weekOverWeek: {
              metric: 'tss',
              current: 449,
              previous: 632,
              ratio: -0.29,
              comparedStart: 0,
              direction: 'down',
              verdict: 'moved',
            },
            weekAgainstChronic: null,
          },
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.supportingData!.comparisonData!.change.value).toBe('-29%');
      });

      it('signs a fall against the chronic average the same way', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            currentPeriod: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
            previousPeriod: { count: 4, totalDuration: 5000, totalDistance: 80000, totalTss: 144 },
            chronicPeriod: { count: 3, totalDuration: 4000, totalDistance: 60000, totalTss: 200 },
            weekOverWeek: null,
            weekAgainstChronic: {
              metric: 'tss',
              current: 144,
              previous: 200,
              ratio: -0.28,
              comparedStart: 0,
              direction: 'down',
              verdict: 'moved',
            },
          },
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.supportingData!.comparisonData!.change.value).toBe('-28%');
      });

      // A history is drawn only from six or more weeks, so with fewer the card
      // carries no series and the label assertions would read nothing.
      const timeWeeks = Array.from({ length: 6 }, (_, i) => ({
        start: 1_700_000_000 + i * 7 * 86_400,
        partial: false,
        stats: { count: 2, totalDuration: 3600 * (i + 1), totalDistance: 30000, totalTss: 0 },
      }));

      it('names a time comparison against the average as time, not load', () => {
        // The older weeks carry no load, so the engine compared hours. The title
        // and the series under the bars must name hours, or a +30% change in time
        // reads as a change in training load.
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            currentPeriod: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
            previousPeriod: { count: 4, totalDuration: 5000, totalDistance: 80000, totalTss: 0 },
            chronicPeriod: { count: 4, totalDuration: 4000, totalDistance: 60000, totalTss: 0 },
            chronicWeeks: timeWeeks,
            weekOverWeek: null,
            weekAgainstChronic: {
              metric: 'duration',
              current: 6500,
              previous: 5000,
              ratio: 0.3,
              comparedStart: 0,
              direction: 'up',
              verdict: 'moved',
            },
          },
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.title).toContain('insights.weeklyTime.title');
        expect(vol!.title).not.toContain('weeklyLoad');
        expect(vol!.supportingData!.history!.series[0]!.label).toBe('insights.data.weeklyTime');
      });

      it('names a week over week time comparison as time in its series', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: { count: 5, totalDuration: 7200, totalDistance: 100000, totalTss: 0 },
            previousPeriod: { count: 4, totalDuration: 5000, totalDistance: 80000, totalTss: 0 },
            chronicWeeks: timeWeeks,
          }),
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.title).toContain('insights.weeklyVolumeChange');
        expect(vol!.supportingData!.history!.series[0]!.label).toBe('insights.data.weeklyTime');
      });

      it('says nothing when the engine took no comparison', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            currentPeriod: { count: 5, totalDuration: 7200, totalDistance: 100000, totalTss: 250 },
            previousPeriod: { count: 4, totalDuration: 5000, totalDistance: 80000, totalTss: 200 },
            weekOverWeek: null,
            weekAgainstChronic: null,
          },
          mockT
        );
        expect(result.find((i) => i.id === 'period_comparison-volume')).toBeUndefined();
      });

      it('no insight when load change <15%', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: {
              count: 5,
              totalDuration: 5200,
              totalDistance: 100000,
              totalTss: 195,
            },
            previousPeriod: {
              count: 5,
              totalDuration: 5000,
              totalDistance: 100000,
              totalTss: 200,
            },
          }),
          mockT
        );
        expect(result.find((i) => i.id === 'period_comparison-volume')).toBeUndefined();
      });

      it('falls back to duration when TSS is zero', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: {
              count: 5,
              totalDuration: 7200,
              totalDistance: 100000,
              totalTss: 0,
            },
            previousPeriod: {
              count: 4,
              totalDuration: 5000,
              totalDistance: 80000,
              totalTss: 0,
            },
          }),
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.title).toContain('weeklyVolumeChange');
        expect(vol!.supportingData!.comparisonData!.current.value).toBe(120);
        expect(vol!.supportingData!.comparisonData!.current.unit).toBe('min');
        expect(vol!.supportingData!.comparisonData!.previous.value).toBe(83);
        expect(vol!.supportingData!.comparisonData!.previous.unit).toBe('min');
      });

      it('suppresses period comparison when current week has zero activities', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: {
              count: 0,
              totalDuration: 0,
              totalDistance: 0,
              totalTss: 0,
            },
            previousPeriod: {
              count: 5,
              totalDuration: 7200,
              totalDistance: 100000,
              totalTss: 200,
            },
          }),
          mockT
        );
        expect(result.find((i) => i.id === 'period_comparison-volume')).toBeUndefined();
      });
    });

    // ============================================================
    // REMOVED INSIGHTS - ensure they are gone
    // ============================================================

    describe('stale PR grouping', () => {
      it('formats grouped stale PR subtitles with sport-appropriate units', () => {
        const result = generateInsights(
          withStalePrs(EMPTY_INPUT, [
            {
              sectionId: 'ride-1',
              sectionName: 'North Climb',
              bestTimeSecs: 590,
              daysSinceLast: 60,
              traversalCount: 8,
              fitnessMetric: 'power',
              currentValue: 270,
              previousValue: 250,
              gainPercent: 8,
              unit: 'W',
              sportType: 'Ride',
              recentEfforts: [],
              prDate: 1_700_000_000,
              fitnessHistory: [],
            },
            {
              sectionId: 'swim-1',
              sectionName: 'Pool Threshold Set',
              bestTimeSecs: 360,
              daysSinceLast: 75,
              traversalCount: 5,
              fitnessMetric: 'pace',
              currentValue: 1.1,
              previousValue: 1.0,
              currentMetricText: '1:31',
              previousMetricText: '1:40',
              gainPercent: 10,
              unit: '/100m',
              sportType: 'Swim',
              recentEfforts: [],
              prDate: 1_700_000_000,
              fitnessHistory: [],
            },
          ]),
          mockT
        );

        const stale = result.find((insight) => insight.id === 'stale_pr-group');
        expect(stale!.subtitle).toContain(
          'insights.stalePr.groupSubtitle {metric: insights.stalePr.metricCyclingEftp, current: 270 W}'
        );
        expect(stale!.subtitle).toContain(
          'insights.stalePr.groupSubtitle {metric: insights.stalePr.metricSwimCss, current: 1:31/100m}'
        );
        // Each section's value on its own record day stays off the group.
        expect(stale!.subtitle).not.toContain('250 W');
        expect(stale!.subtitle).not.toContain('1:40');
      });
    });

    describe('ranking join', () => {
      const trendFor = (ranking: Record<string, unknown>) => ({
        sectionId: 's1',
        sectionName: 'Hill',
        trend: 0,
        medianRecentSecs: 320,
        bestTimeSecs: 300,
        traversalCount: 8,
        sportType: 'Ride',
        recentEfforts: [],
        ranking: {
          relevance: 0.5,
          recency: 0.5,
          improvement: 0,
          anomaly: 0.1,
          engagement: 0.5,
          ...ranking,
        },
      });
      const prInsightFor = (ranking: Record<string, unknown>) => {
        const trends = [trendFor(ranking)];
        return generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            recentPRs: [
              {
                sectionId: 's1',
                sectionName: 'Hill',
                bestTime: 300,
                daysAgo: 1,
                traversalCount: 12,
                sportType: 'Ride',
              },
            ],
            sectionTrends: trends,
            sectionRankings: rankingsOf(trends),
          } as InsightInputData),
          mockT
        ).find((i) => i.id.startsWith('section_pr'));
      };

      it('joins the signed change and its basis onto a section insight that is not a trend', () => {
        const insight = prInsightFor({ improvementChange: -1.5, improvementBasis: 0 });
        expect(insight?.meta?.ranking).toMatchObject({
          improvementChange: -1.5,
          improvementBasis: 0,
        });
      });
    });
  });

  describe('hidden categories', () => {
    const efficiencyFor = (sectionId: string): EfficiencyTrend =>
      ({
        sectionId,
        sectionName: sectionId,
        sportType: 'Ride',
        points: [0.64, 0.62, 0.59, 0.58].map((hrAtReferencePace) => ({
          date: 1,
          paceSecsPerKm: 240,
          avgHr: 150,
          hrAtReferencePace,
        })),
        hrChangeIntervalBpm: 2,
        comparison: {
          recentCount: 5,
          baselineCount: 10,
          recentFrom: 1_700_000_000,
          baselineFrom: 1_690_000_000,
          recentHrBpm: 150,
          baselineHrBpm: 156,
          isNew: false,
        },
        effortsNeeded: 0,
        direction: EfficiencyDirection.Improving,
        hrChangeBpm: -6.2,
        effortCount: 12,
      }) as EfficiencyTrend;

    // Three section PRs, an HRV verdict, a stale-PR group, two efficiency trends,
    // two section trends and a week-over-week comparison: more eligible cards than
    // the surface cap holds, across categories.
    const crowdedTrends = (): SectionTrendData[] => [
      trend('Ride', { sectionId: 'i', sectionName: 'i' }),
      trend('Ride', { sectionId: 'j', sectionName: 'j' }),
    ];
    const crowdedChanges = [
      { sectionId: 'k', sectionName: 'k', kind: 'recut', at: Date.now() - 2 * 86_400_000 },
      { sectionId: 'l', sectionName: 'l', kind: 'split', at: Date.now() - 3 * 86_400_000 },
    ];
    const crowded = (): InsightInputData =>
      withComparisons({
        ...EMPTY_INPUT,
        currentPeriod: { count: 5, totalDuration: 36000, totalDistance: 100000, totalTss: 300 },
        previousPeriod: { count: 4, totalDuration: 18000, totalDistance: 60000, totalTss: 150 },
        chronicPeriod: { count: 20, totalDuration: 90000, totalDistance: 250000, totalTss: 700 },
        sectionChanges: crowdedChanges,
        sectionTrends: crowdedTrends(),
        engineCandidates: [
          sectionTrendCandidate(crowdedTrends()),
          ...crowdedChanges.map(sectionChangedCandidate),
        ],
        recentPRs: ['a', 'b', 'c'].map((sectionId) => ({
          sectionId,
          sectionName: sectionId,
          bestTime: 300,
          daysAgo: 1,
          traversalCount: 12,
        })),
        hrvTrend: {
          sources: [],
          label: 'trendingUp',
          reason: 'halves',
          avg: 55,
          latest: 60,
          dataPoints: 5,
          sparkline: datedSeries([50, 52, 55, 58, 60]),
        },
        stalePrOpportunities: [stale('Ride', 'd'), stale('Ride', 'e'), stale('Ride', 'f')],
        efficiencyTrends: [efficiencyFor('g'), efficiencyFor('h')],
      });

    it('the surface cap binds on the crowded input', () => {
      const result = generateInsights(crowded(), t);
      expect(result).toHaveLength(8);
      expect(ids(result, 'section_pr')).toHaveLength(3);
    });

    it('a hidden category frees its slots for the cards that are shown', () => {
      const result = generateInsights(
        { ...crowded(), hiddenCategories: new Set(['section_pr']) },
        t
      );
      expect(result).toHaveLength(8);
      expect(ids(result, 'section_pr')).toEqual([]);
    });

    it('records each hidden candidate as gated with the hidden-category reason', () => {
      generateInsights({ ...crowded(), hiddenCategories: new Set(['section_pr']) }, t);
      const rejected = getLastInsightOutcome()!.rejected;
      const hidden = rejected.filter((r) => r.reason === 'hidden_category');
      expect(hidden.map((r) => r.insight.category)).toEqual([
        'section_pr',
        'section_pr',
        'section_pr',
      ]);
      expect(getLastInsightOutcome()!.capDropped).toEqual([]);
    });

    it('returns nothing when every category that has a card is hidden', () => {
      const categories = new Set([
        'section_pr',
        'section_trend',
        'stale_pr',
        'efficiency_trend',
        'period_comparison',
        'hrv_trend',
        'section_changed',
      ]);
      const result = generateInsights({ ...crowded(), hiddenCategories: categories }, t);
      expect(result).toEqual([]);
    });
  });

  // ============================================================
  // ADDITIONAL EDGE CASE BUG HUNTING
  // ============================================================

  describe('generateInsights - additional edge cases', () => {
    /**
     * Pace trend with zero values should not generate a milestone.
     * pace.latestPace = 0 means 0 m/s - effectively no movement.
     */
    it('pace trend with zero latestPace does not generate insight', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          paceTrend: {
            latestPace: 0,
            latestDate: BigInt(1000),
            previousPace: 1000 / 300,
            previousDate: BigInt(500),
          },
        },
        mockT
      );
      expect(result.find((i) => i.id === 'fitness_milestone-pace')).toBeUndefined();
    });

    /**
     * Period comparison where previous period has zero TSS and zero duration.
     * Both fallback paths have prevValue=0, which triggers the prevValue <= 0 guard.
     */
    it('previous period all zeroes does not generate period comparison', () => {
      const result = generateInsights(
        withComparisons({
          ...EMPTY_INPUT,
          currentPeriod: {
            count: 3,
            totalDuration: 5000,
            totalDistance: 50000,
            totalTss: 150,
          },
          previousPeriod: {
            count: 0,
            totalDuration: 0,
            totalDistance: 0,
            totalTss: 0,
          },
        }),
        mockT
      );
      expect(result.find((i) => i.id === 'period_comparison-volume')).toBeUndefined();
    });
  });

  // ============================================================
  // BOUNDARY CONDITION TESTS
  // ============================================================

  describe('generateInsights - boundary conditions', () => {
    it('confidence tracks the day count the engine reports', () => {
      const result = generateInsights(
        withHrv(EMPTY_INPUT, {
          label: 'trendingUp',
          reason: 'halves',
          avg: 51.6,
          latest: 60,
          dataPoints: 5,
          sparkline: datedSeries([45, 48, 50, 55, 60]),
        } as HrvTrend),
        mockT
      );
      const hrv = result.find((i) => i.id === 'hrv_trend');
      expect(hrv!.category).toBe('hrv_trend');
      expect(hrv!.confidence).toBeCloseTo(5 / 7, 2);
      mockGetEngine.mockReturnValue(null);
    });

    /**
     * FTP improvement by tiny delta (1W) does not generate insight.
     * The minimum threshold is 5W to filter noise from small fluctuations.
     */
    it('FTP improvement below 5W threshold does not generate insight', () => {
      // A step of one watt and a step of none are both under the threshold.
      for (const [latestFtp, deltaWatts] of [
        [251, 1],
        [250, 0],
      ]) {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            ftpTrend: {
              latestFtp,
              latestDate: BigInt(1000),
              previousFtp: 250,
              previousDate: BigInt(500),
              deltaWatts,
            },
          },
          mockT
        );
        const ftp = result.find((i) => i.id === 'fitness_milestone-ftp');
        expect(ftp).toBeUndefined();
      }
    });

    /**
     * Period comparison below the 15% threshold does not trigger.
     * 9% and 10% are both under 0.15.
     */
    it('period comparison below 15% threshold does not trigger', () => {
      for (const totalTss of [109, 110]) {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: {
              count: 3,
              totalDuration: 5450,
              totalDistance: 50000,
              totalTss,
            },
            previousPeriod: {
              count: 3,
              totalDuration: 5000,
              totalDistance: 50000,
              totalTss: 100,
            },
          }),
          mockT
        );
        expect(result.find((i) => i.id === 'period_comparison-volume')).toBeUndefined();
      }
    });
  });

  // ============================================================
  // Insight consolidation
  // ============================================================

  describe('consolidateInsights', () => {
    function createInsight(
      id: string,
      category: Insight['category'],
      priority: Insight['priority'],
      options?: {
        timestamp?: number;
        sectionIds?: string[];
        navigationTarget?: RoutePath;
      }
    ): Insight {
      return {
        id,
        category,
        priority,
        title: id,
        line: id,
        icon: 'star',
        iconTone: 'neutral',
        timestamp: options?.timestamp ?? 0,
        isNew: false,
        navigationTarget: options?.navigationTarget,
        supportingData: options?.sectionIds
          ? {
              sections: options.sectionIds.map((sectionId) => ({
                sectionId,
                sectionName: sectionId,
              })),
            }
          : undefined,
      };
    }

    it('drops overlapping section stories when a recent PR already covers that section', () => {
      const result = consolidateInsights([
        createInsight('section-pr', 'section_pr', 1, {
          navigationTarget: '/section/s1',
        }),
        createInsight('efficiency-s1', 'efficiency_trend', 1, {
          sectionIds: ['s1'],
        }),
        createInsight('stale-s2', 'stale_pr', 2, {
          sectionIds: ['s2'],
        }),
      ]);

      expect(result.map((insight) => insight.id)).toEqual(['section-pr', 'stale-s2']);
    });

    // The two strongest, and strongest now means first: the list arrives in
    // score order rather than priority order.
    it('keeps only the first two non-PR section stories', () => {
      const result = consolidateInsights([
        createInsight('stale', 'stale_pr', 2, {
          sectionIds: ['s2'],
        }),
        createInsight('efficiency', 'efficiency_trend', 1, {
          sectionIds: ['s1'],
        }),
        createInsight('efficiency2', 'efficiency_trend', 1, {
          sectionIds: ['s3'],
        }),
        createInsight('fitness', 'fitness_milestone', 2),
      ]);

      expect(result.map((insight) => insight.id)).toEqual(['stale', 'efficiency', 'fitness']);
    });

    it('drops a section story its own PR covers even when the story comes first', () => {
      const result = consolidateInsights([
        createInsight('stale-s1', 'stale_pr', 1, { sectionIds: ['s1'] }),
        createInsight('section-pr', 'section_pr', 1, { navigationTarget: '/section/s1' }),
      ]);

      expect(result.map((insight) => insight.id)).toEqual(['section-pr']);
    });

    it('keeps a section story the PRs do not cover, whichever way round they arrive', () => {
      const result = consolidateInsights([
        createInsight('stale-s2', 'stale_pr', 1, { sectionIds: ['s2'] }),
        createInsight('section-pr', 'section_pr', 1, { navigationTarget: '/section/s1' }),
      ]);

      expect(result.map((insight) => insight.id)).toEqual(['stale-s2', 'section-pr']);
    });

    it('spends the two section story slots in the order it was given', () => {
      const result = consolidateInsights([
        createInsight('stale-s3', 'stale_pr', 3, { sectionIds: ['s3'] }),
        createInsight('efficiency-s1', 'efficiency_trend', 1, { sectionIds: ['s1'] }),
        createInsight('efficiency-s2', 'efficiency_trend', 1, { sectionIds: ['s2'] }),
      ]);

      expect(result.map((insight) => insight.id)).toEqual(['stale-s3', 'efficiency-s1']);
    });

    // ============================================================
    // GENERATOR ISOLATION
    // ============================================================

    describe('generator isolation', () => {
      // The getter is defined after the spread, so it runs when the generator
      // reads the field, inside its isolation, rather than while the input is built.
      const inputWithUnreadableHrv = (): InsightInputData => {
        const input: InsightInputData = {
          ...EMPTY_INPUT,
          recentPRs: [
            {
              sectionId: 's1',
              sectionName: 'Hill Climb',
              bestTime: 300,
              daysAgo: 1,
              traversalCount: 12,
            },
          ],
        };
        Object.defineProperty(input, 'hrvTrend', {
          get(): HrvTrend | null {
            throw new Error('hrv field arrived in an unexpected shape');
          },
        });
        return input;
      };

      const withNodeEnv = <T>(nodeEnv: 'development' | 'production', run: () => T): T => {
        const previous = process.env.NODE_ENV;
        process.env.NODE_ENV = nodeEnv;
        try {
          return run();
        } finally {
          process.env.NODE_ENV = previous;
        }
      };

      beforeEach(() => {
        jest.mocked(console.error).mockClear();
      });

      it.each(['development', 'production'] as const)(
        'logs a throwing generator under NODE_ENV %s and keeps the other categories',
        (nodeEnv) => {
          const result = withNodeEnv(nodeEnv, () =>
            generateInsights(inputWithUnreadableHrv(), mockT)
          );

          expect(result.find((i) => i.category === 'section_pr')).toBeDefined();
          expect(result.find((i) => i.category === 'hrv_trend')).toBeUndefined();
          expect(console.error).toHaveBeenCalledTimes(1);
          expect(console.error).toHaveBeenCalledWith(
            expect.stringContaining('[insights/hrvTrend]'),
            expect.any(Error)
          );
        }
      );
    });
  });
});

describe('insightSectionSportIdentity', () => {
  beforeAll(() => {
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
  });

  /**
   * Scenario: one section id is ridden and run. Each sport has its own records,
   * trend and stale-PR standing, so a fact about the section is a fact about the
   * (section id, exact sport) pair.
   *
   * Expected behaviour: the pair survives the ranked fold, card ids, same-pair
   * suppression, story consolidation and the seen-fingerprint; a missing sport
   * never stands in for a known one.
   */

  describe('section and sport identity', () => {
    it('gives two PR candidates on one section different ids', () => {
      const result = generateInsights({ ...EMPTY, recentPRs: [pr('Ride'), pr('Run')] }, t);
      const prIds = ids(result, 'section_pr');
      expect(prIds).toHaveLength(2);
      expect(new Set(prIds).size).toBe(2);
    });
  });

  describe('consolidation by pair', () => {
    const now = Date.now();
    const base = (
      over: Partial<InsightInsightSectionSportIdentity>
    ): InsightInsightSectionSportIdentity => ({
      id: 'x',
      category: 'stale_pr',
      priority: 2,
      title: 'x',
      line: 'x',
      icon: 'star',
      iconTone: 'neutral',
      timestamp: now,
      isNew: false,
      ...over,
    });
    const section = (sportType: string) => ({
      sectionId: SECTION,
      sectionName: 'Cedar Hill',
      sportType,
    });

    it('keeps a Run stale story beside a Ride PR on the same section', () => {
      const kept = consolidateInsights([
        base({ id: 'pr', category: 'section_pr', supportingData: { sections: [section('Ride')] } }),
        base({ id: 'stale', supportingData: { sections: [section('Run')] } }),
      ]);
      expect(kept.map((i) => i.id)).toEqual(['pr', 'stale']);
    });

    it('drops a Ride stale story already covered by a Ride PR', () => {
      const kept = consolidateInsights([
        base({ id: 'pr', category: 'section_pr', supportingData: { sections: [section('Ride')] } }),
        base({ id: 'stale', supportingData: { sections: [section('Ride')] } }),
      ]);
      expect(kept.map((i) => i.id)).toEqual(['pr']);
    });

    it('keeps an earlier Ride story from hiding a Run story', () => {
      const kept = consolidateInsights([
        base({ id: 'a', supportingData: { sections: [section('Ride')] } }),
        base({
          id: 'b',
          category: 'efficiency_trend',
          supportingData: { sections: [section('Run')] },
        }),
      ]);
      expect(kept.map((i) => i.id)).toEqual(['a', 'b']);
    });
  });

  describe('fold of ranked sections', () => {
    const ranked = (sportType: string) => ({
      sportType,
      sections: [
        {
          sectionId: SECTION,
          sectionName: 'Cedar Hill',
          relevanceScore: 0.9,
          recencyScore: 0.8,
          improvementScore: 0.6,
          anomalyScore: 0.1,
          engagementScore: 0.7,
          traversalCount: sportType === 'Ride' ? 12 : 7,
          bestTimeSecs: sportType === 'Ride' ? 280 : 850,
          medianRecentSecs: sportType === 'Ride' ? 300 : 900,
          daysSinceLast: 3,
          trend: sportType === 'Ride' ? 1 : -1,
          recentEfforts: [],
        },
      ],
    });
    const data = (order: string[]) =>
      ({
        blocks: [],
        currentWeek: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
        previousWeek: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
        chronicWeekAverage: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
        chronicWeeks: [],
        recentPrs: [],
        sectionCount: 5,
        rankedSections: order.map(ranked),
        candidates: [
          {
            ...sectionTrendCandidate([]),
            rows: order.map((sportType) => ({ id: SECTION, sportType })),
          },
        ],
        efficiencyTrends: [],
        recentSectionChanges: [],
        stalePrOpportunities: [],
        hasStrengthData: false,
      }) as unknown as InsightsData;

    it.each([
      ['Ride', 'Run'],
      ['Run', 'Ride'],
    ])('keeps both sports in either batch order (%s then %s)', (...order) => {
      const { insights } = computeInsightsFromData(data(order), t);
      const trends = insights.filter((i) => i.category === 'section_trend');
      expect(trends).toHaveLength(1);
      const bySport = Object.fromEntries(
        (trends[0].supportingData?.sections ?? []).map((section) => [section.sportType, section])
      );
      expect(bySport.Ride.traversalCount).toBe(12);
      expect(bySport.Run.traversalCount).toBe(7);
      expect(bySport.Ride.trend).toBe(1);
      expect(bySport.Run.trend).toBe(-1);
    });
  });

  describe('fingerprint of pairs', () => {
    const group = (sports: string[], gain = 8): InsightInsightSectionSportIdentity => {
      const [first] = generateInsights(
        {
          ...EMPTY,
          stalePrOpportunities: sports.map((s, i) => ({
            ...stale(s, `sec-${i}`),
            gainPercent: gain,
            currentValue: 270 + gain,
          })),
        },
        t
      ).filter((i) => i.category === 'stale_pr');
      return first;
    };
    const single = (sportType: string) =>
      generateInsights({ ...EMPTY, recentPRs: [pr(sportType)] }, t).filter(
        (i) => i.category === 'section_pr'
      );

    it('reads a replacement of Ride by Run on one section as new', () => {
      const seen = computeInsightFingerprint(single('Ride'));
      const [run] = single('Run');
      expect(diffInsights([run], seen)).toEqual(new Set([run.id]));
    });

    it('changes when a grouped member changes sport', () => {
      expect(computeInsightFingerprint([group(['Ride', 'Run'])])).not.toBe(
        computeInsightFingerprint([group(['Ride', 'Ride'])])
      );
      const seen = computeInsightFingerprint([group(['Ride', 'Run'])]);
      expect(diffInsights([group(['Ride', 'Ride'])], seen).size).toBe(1);
    });

    it('is stable under member order and changing values', () => {
      const a = group(['Ride', 'Run'], 8);
      const reordered: InsightInsightSectionSportIdentity = {
        ...a,
        supportingData: {
          ...a.supportingData,
          sections: [...(a.supportingData?.sections ?? [])].reverse(),
        },
      };
      expect(computeInsightFingerprint([reordered])).toBe(computeInsightFingerprint([a]));
      expect(diffInsights([group(['Ride', 'Run'], 15)], computeInsightFingerprint([a])).size).toBe(
        0
      );
    });

    it('reads an old section-only stored fingerprint without throwing', () => {
      const [ride] = single('Ride');
      expect(diffInsights([ride], 'section_pr-cedar-hill|stale_pr-group')).toEqual(
        new Set([ride.id])
      );
    });
  });

  describe('the engine ranking joined onto a section card', () => {
    const ranking = (relevance: number, improvementChange: number) => ({
      relevance,
      recency: 0.5,
      improvement: 0.5,
      anomaly: 0.1,
      engagement: 0.5,
      improvementChange,
    });

    function efficiency(sportType: string): EfficiencyTrend {
      return {
        sectionId: SECTION,
        sectionName: 'Cedar Hill',
        sportType,
        points: [0.64, 0.62, 0.59, 0.58].map((hrAtReferencePace) => ({
          date: 1,
          paceSecsPerKm: 240,
          avgHr: 150,
          hrAtReferencePace,
        })),
        hrChangeIntervalBpm: 2,
        comparison: {
          recentCount: 5,
          baselineCount: 10,
          recentFrom: 1_700_000_000,
          baselineFrom: 1_690_000_000,
          recentHrBpm: 150,
          baselineHrBpm: 156,
          isNew: false,
        },
        effortsNeeded: 0,
        direction: EfficiencyDirection.Improving,
        hrChangeBpm: -6.2,
        effortCount: 12,
      } as EfficiencyTrend;
    }

    const card = (insights: InsightInsightSectionSportIdentity[], category: string) =>
      insights.find((i) => i.category === category);

    it('gives a Ride record no ranking when only the Run trend is ranked', () => {
      const result = generateInsights(
        {
          ...EMPTY,
          recentPRs: [pr('Ride')],
          sectionTrends: [trend('Run', { ranking: ranking(0.91, -0.08) })],
          sectionRankings: rankingsOf([trend('Run', { ranking: ranking(0.91, -0.08) })]),
        },
        t
      );
      const ride = card(result, 'section_pr');
      expect(ride?.id).toBe(`section_pr-${sectionPairKey(SECTION, 'Ride')}`);
      expect(ride?.meta?.ranking).toBeUndefined();
    });

    it('gives a record with no sport no ranking from a trend with a known sport', () => {
      const { sportType: _sport, ...unknownSport } = pr('Ride');
      const result = generateInsights(
        {
          ...EMPTY,
          recentPRs: [unknownSport],
          sectionTrends: [trend('Run', { ranking: ranking(0.91, -0.08) })],
          sectionRankings: rankingsOf([trend('Run', { ranking: ranking(0.91, -0.08) })]),
        },
        t
      );
      expect(card(result, 'section_pr')?.meta?.ranking).toBeUndefined();
    });

    it.each([
      ['Ride first', ['Ride', 'Run']],
      ['Run first', ['Run', 'Ride']],
    ])('gives a Ride efficiency card the Ride ranking, %s', (_order, sports) => {
      const rows = {
        Ride: trend('Ride', { ranking: ranking(0.4, 0.05) }),
        Run: trend('Run', { ranking: ranking(0.91, -0.08) }),
      } as Record<string, SectionTrendData>;
      const result = generateInsights(
        {
          ...EMPTY,
          efficiencyTrends: [efficiency('Ride')],
          sectionTrends: sports.map((sport) => rows[sport]),
          sectionRankings: rankingsOf(sports.map((sport) => rows[sport])),
        },
        t
      );
      expect(card(result, 'efficiency_trend')?.meta?.ranking).toMatchObject({
        relevance: 0.4,
        improvementChange: 0.05,
      });
    });

    it('gives a stale Ride record the Ride ranking and never the Run one', () => {
      const trends = [
        trend('Ride', { ranking: ranking(0.4, 0.05) }),
        trend('Run', { ranking: ranking(0.91, -0.08) }),
      ];
      const result = generateInsights(
        {
          ...EMPTY,
          stalePrOpportunities: [stale('Ride')],
          sectionTrends: trends,
          sectionRankings: rankingsOf(trends),
        },
        t
      );
      const staleCard = card(result, 'stale_pr');
      expect(staleCard?.meta?.ranking).toMatchObject({ relevance: 0.4, improvementChange: 0.05 });
    });
  });
});
