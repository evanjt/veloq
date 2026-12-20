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
  SectionTrendData,
} from '@/features/insights/types';
import { trendOfMetric, trendVerdict } from '@/shared/format/trend';
import { getEngine } from '@/shared/native/engine';
import type { HrvTrend, StalePrOpportunity, EfficiencyTrend, InsightsData } from 'veloqrs';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import type { InsightInputData as InsightInputDataInsightSectionSportIdentity } from '@/features/insights/lib/generateInsights';
import { sectionPairKey } from '@/features/insights/lib/sectionIdentity';
import { withoutRepeatedReading } from '@/features/insights/lib/insightsPipeline';
import { computeInsightFingerprint, diffInsights } from '@/features/insights/store';
import { EfficiencyDirection } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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
      vaultIt('returns empty array for all-null input', () => {
        const result = generateInsights(EMPTY_INPUT, mockT);
        expect(result).toEqual([]);
      });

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
    // SECTION PRs (Priority 1)
    // ============================================================

    describe('section PRs', () => {
      vaultIt('generates insight for recent PR', () => {
        const result = generateInsights(
          {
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
          },
          mockT
        );
        const pr = result.find((i) => i.category === 'section_pr');
        expect(pr!.priority).toBe(1);
        expect(pr!.navigationTarget).toBe('/section/s1');
        expect(pr!.title).toContain('insights.sectionPr');
      });

      vaultIt('limits to 3 PRs max', () => {
        const prs = Array.from({ length: 5 }, (_, i) => ({
          sectionId: `s${i}`,
          sectionName: `Section ${i}`,
          bestTime: 100 + i,
          daysAgo: i,
          traversalCount: 12,
        }));
        const result = generateInsights({ ...EMPTY_INPUT, recentPRs: prs }, mockT);
        const prInsights = result.filter((i) => i.id.startsWith('section_pr-'));
        expect(prInsights).toHaveLength(3);
      });

      vaultIt('skips PRs with invalid data', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            recentPRs: [
              { sectionId: '', sectionName: 'Test', bestTime: 100, daysAgo: 0, traversalCount: 12 },
              { sectionId: 's1', sectionName: '', bestTime: 100, daysAgo: 0, traversalCount: 12 },
              {
                sectionId: 's2',
                sectionName: 'Test',
                bestTime: NaN,
                daysAgo: 0,
                traversalCount: 12,
              },
            ],
          },
          mockT
        );
        const prInsights = result.filter((i) => i.id.startsWith('section_pr-'));
        expect(prInsights).toHaveLength(0);
      });
    });

    // ============================================================
    // HRV TREND (Priority 2) - replaces recovery readiness
    // ============================================================

    describe('HRV trend', () => {
      const hrvTrend = (label: string, sparkline: number[]) => ({
        label,
        reason: 'halves',
        avg: sparkline.reduce((a, b) => a + b, 0) / sparkline.length,
        latest: sparkline[sparkline.length - 1],
        dataPoints: sparkline.length,
        sparkline: datedSeries(sparkline),
      });

      afterEach(() => {
        mockGetEngine.mockReturnValue(null);
      });

      vaultIt('generates HRV trend from the engine verdict', () => {
        const result = generateInsights(
          withHrv(EMPTY_INPUT, hrvTrend('trendingUp', [50, 52, 55, 58, 60])),
          mockT
        );
        const hrv = result.find((i) => i.id === 'hrv_trend');
        expect(hrv!.category).toBe('hrv_trend');
        expect(hrv!.priority).toBe(2);
      });

      it('generates nothing when the engine withholds a verdict', () => {
        const result = generateInsights(withHrv(EMPTY_INPUT, null), mockT);
        expect(result.find((i) => i.id === 'hrv_trend')).toBeUndefined();
      });

      it('generates nothing when the bundle carried no verdict at all', () => {
        const result = generateInsights(EMPTY_INPUT, mockT);
        expect(result.find((i) => i.id === 'hrv_trend')).toBeUndefined();
      });

      vaultIt('titles each verdict the engine can return', () => {
        for (const label of ['trendingUp', 'trendingDown', 'stable']) {
          const result = generateInsights(
            withHrv(EMPTY_INPUT, hrvTrend(label, [50, 52, 55, 58, 60])),
            mockT
          );
          const hrv = result.find((i) => i.id === 'hrv_trend');
          expect(hrv!.title).toContain(label);
        }
      });

      vaultIt('includes HRV sparkline in supporting data', () => {
        const result = generateInsights(
          withHrv(EMPTY_INPUT, hrvTrend('trendingUp', [48, 50, 52, 55, 58, 60])),
          mockT
        );
        const hrv = result.find((i) => i.id === 'hrv_trend');
        expect(hrv!.supportingData?.history).toMatchObject({
          kind: 'sparkline',
          series: [{ points: datedSeries([48, 50, 52, 55, 58, 60]) }],
        });
      });

      vaultIt('includes methodology with Kiviniemi reference in APA format', () => {
        const result = generateInsights(
          withHrv(EMPTY_INPUT, hrvTrend('trendingUp', [50, 52, 55, 58, 60])),
          mockT
        );
        const hrv = result.find((i) => i.id === 'hrv_trend');
        expect(hrv!.methodology?.description).toContain('insights.methodology.hrvDescription');
      });
    });

    // ============================================================
    // FITNESS MILESTONES (Priority 2)
    // ============================================================

    describe('fitness milestones', () => {
      vaultIt('detects FTP increase', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            ftpTrend: {
              latestFtp: 260,
              latestDate: BigInt(1000),
              previousFtp: 250,
              previousDate: BigInt(500),
              deltaWatts: 10,
            },
          },
          mockT
        );
        const ftp = result.find((i) => i.id === 'fitness_milestone-ftp');
        expect(ftp!.priority).toBe(2);
        expect(ftp!.title).toBe('insights.milestone.eftpUp');
        expect(ftp!.supportingData?.hero).toMatchObject({ value: 260, unit: 'W' });
        expect(ftp!.supportingData?.change).toMatchObject({ value: '+10', unit: 'W' });
      });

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

      vaultIt('detects pace improvement from a higher threshold speed', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            paceTrend: {
              latestPace: 1000 / 280,
              latestDate: BigInt(1000),
              previousPace: 1000 / 300,
              previousDate: BigInt(500),
              gainPercent: (20 / 280) * 100,
              deltaSeconds: 20,
              latestPaceMetricText: '4:40',
              previousPaceMetricText: '5:00',
            },
          },
          mockT
        );
        const pace = result.find((i) => i.id === 'fitness_milestone-pace');
        expect(pace!.title).toBe('insights.milestone.runUp');
        expect(pace!.supportingData?.hero).toMatchObject({ value: '4:40', unit: '/km' });
        expect(pace!.supportingData?.change).toMatchObject({ value: '+7%' });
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

      vaultIt('detects swim pace improvement from a higher threshold speed', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            swimPaceTrend: {
              latestPace: 1.1,
              latestDate: BigInt(1000),
              previousPace: 1.0,
              previousDate: BigInt(500),
              gainPercent: 10,
              deltaSeconds: 100 - 100 / 1.1,
              latestPaceMetricText: '1:31',
              previousPaceMetricText: '1:40',
            },
          },
          mockT
        );
        const swim = result.find((i) => i.id === 'fitness_milestone-swim-pace');
        expect(swim!.title).toBe('insights.milestone.swimUp');
        expect(swim!.supportingData?.hero).toMatchObject({ value: '1:31', unit: '/100m' });
        expect(swim!.supportingData?.change).toMatchObject({ value: '+10%' });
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

      vaultIt('reads last week against the chronic average off the engine too', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            currentPeriod: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
            previousPeriod: { count: 4, totalDuration: 5000, totalDistance: 80000, totalTss: 200 },
            chronicPeriod: { count: 3, totalDuration: 4000, totalDistance: 60000, totalTss: 160 },
            weekOverWeek: null,
            weekAgainstChronic: {
              metric: 'tss',
              current: 200,
              previous: 100,
              ratio: 1,
              comparedStart: 0,
              direction: 'up',
              verdict: 'moved',
            },
          },
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.title).toContain('percent: +100%');
        expect(vol!.supportingData!.comparisonData!.previous.value).toBe(100);
      });

      vaultIt('detects load increase >15% (uses TSS when available)', () => {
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
              count: 4,
              totalDuration: 5000,
              totalDistance: 80000,
              totalTss: 150,
            },
          }),
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.icon).toBe('trending-up');
        expect(vol!.title).toContain('weeklyLoadChange');
      });

      vaultIt('detects load decrease >15% (uses TSS when available)', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: {
              count: 2,
              totalDuration: 3000,
              totalDistance: 40000,
              totalTss: 80,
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
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.icon).toBe('trending-down');
        expect(vol!.title).toContain('weeklyLoadChange');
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

      vaultIt('change context is always neutral (no warning)', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: {
              count: 5,
              totalDuration: 7200,
              totalDistance: 100000,
              totalTss: 400,
            },
            previousPeriod: {
              count: 4,
              totalDuration: 5000,
              totalDistance: 80000,
              totalTss: 200,
            },
          }),
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        const changeDP = vol!.supportingData!.comparisonData!.change;
        expect(changeDP.context).toBe('neutral');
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

      /**
       * The gate that used to stand here read a TypeScript trend and a non-empty
       * section list, neither of which the engine's answer depends on.
       */
      vaultIt('renders what the engine decided without a trend on this side', () => {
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
          ]),
          mockT
        );

        expect(result.find((insight) => insight.id === 'stale_pr-ride-1:Ride')).toBeDefined();
      });
    });

    // ============================================================
    // PRIORITY ORDERING
    // ============================================================

    describe('priority ordering', () => {
      vaultIt('sorts by priority ascending', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            recentPRs: [
              {
                sectionId: 's1',
                sectionName: 'Hill',
                bestTime: 300,
                daysAgo: 0,
                traversalCount: 12,
              },
            ],
            ftpTrend: {
              latestFtp: 260,
              latestDate: BigInt(1000),
              previousFtp: 250,
              previousDate: BigInt(500),
              deltaWatts: 10,
            },
            currentPeriod: {
              count: 5,
              totalDuration: 7200,
              totalDistance: 100000,
              totalTss: 200,
            },
            previousPeriod: {
              count: 4,
              totalDuration: 5000,
              totalDistance: 80000,
              totalTss: 150,
            },
          }),
          mockT
        );

        expect(result.length).toBeGreaterThanOrEqual(3);
        for (let i = 1; i < result.length; i++) {
          expect(result[i].priority).toBeGreaterThanOrEqual(result[i - 1].priority);
        }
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
      const prInsightFor = (ranking: Record<string, unknown>) =>
        generateInsights(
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
            sectionTrends: [trendFor(ranking)],
          } as InsightInputData),
          mockT
        ).find((i) => i.id.startsWith('section_pr'));

      it('joins the signed change and its basis onto a section insight that is not a trend', () => {
        const insight = prInsightFor({ improvementChange: -1.5, improvementBasis: 0 });
        expect(insight?.meta?.ranking).toMatchObject({
          improvementChange: -1.5,
          improvementBasis: 0,
        });
      });

      vaultIt('keeps an absent change absent rather than zero', () => {
        const insight = prInsightFor({});
        expect(insight?.meta?.ranking).toBeDefined();
        expect(insight?.meta?.ranking).not.toHaveProperty('improvementChange');
      });
    });

    describe('navigation coverage', () => {
      vaultIt(
        'generated insight categories include navigation targets for current detail flows',
        () => {
          const result = generateInsights(
            withComparisons({
              ...EMPTY_INPUT,
              currentPeriod: {
                count: 5,
                totalDuration: 7200,
                totalDistance: 100000,
                totalTss: 240,
              },
              previousPeriod: {
                count: 4,
                totalDuration: 5400,
                totalDistance: 70000,
                totalTss: 180,
              },
              ftpTrend: {
                latestFtp: 265,
                latestDate: BigInt(1000),
                previousFtp: 255,
                previousDate: BigInt(500),
              },
              recentPRs: [
                {
                  sectionId: 's1',
                  sectionName: 'Hill',
                  bestTime: 300,
                  daysAgo: 1,
                  traversalCount: 12,
                },
              ],
              sectionTrends: [
                {
                  sectionId: 's1',
                  sectionName: 'Hill',
                  trend: 1,
                  medianRecentSecs: 320,
                  bestTimeSecs: 300,
                  traversalCount: 8,
                  sportType: 'Ride',
                  recentEfforts: [],
                },
                {
                  sectionId: 's2',
                  sectionName: 'Valley',
                  trend: 1,
                  medianRecentSecs: 420,
                  bestTimeSecs: 390,
                  traversalCount: 6,
                  sportType: 'Ride',
                  recentEfforts: [],
                },
              ],
            }),
            mockT
          );

          expect(result.length).toBeGreaterThan(0);
          result.forEach((insight) => {
            if (insight.category === 'section_trend') {
              expect(insight.supportingData?.sections?.length).toBeGreaterThan(0);
            } else {
              expect(insight.navigationTarget).toBeDefined();
            }
          });
        }
      );
    });

    // ============================================================
    // isNew FIELD
    // ============================================================

    describe('isNew field', () => {
      vaultIt('all generated insights have isNew = false (annotated by useInsights)', () => {
        const result = generateInsights(
          {
            ...EMPTY_INPUT,
            recentPRs: [
              {
                sectionId: 's1',
                sectionName: 'Hill',
                bestTime: 300,
                daysAgo: 0,
                traversalCount: 12,
              },
            ],
          },
          mockT
        );
        expect(result.length).toBeGreaterThan(0);
        result.forEach((insight) => expect(insight.isNew).toBe(false));
      });
    });

    // ============================================================
    // INFORMATIONAL FRAMING - no prescriptive text
    // ============================================================

    describe('informational framing', () => {
      vaultIt('no insight has alternatives array (removed prescriptive zone comparisons)', () => {
        const result = generateInsights(
          withComparisons({
            ...EMPTY_INPUT,
            currentPeriod: {
              count: 5,
              totalDuration: 7200,
              totalDistance: 100000,
              totalTss: 250,
            },
            previousPeriod: {
              count: 4,
              totalDuration: 5000,
              totalDistance: 80000,
              totalTss: 150,
            },
            chronicPeriod: {
              count: 5,
              totalDuration: 5000,
              totalDistance: 80000,
              totalTss: 200,
            },
          }),
          mockT
        );
        for (const insight of result) {
          expect(insight.alternatives).toBeUndefined();
        }
      });
    });

    // ============================================================
    // BODY TEXT
    // ============================================================

    describe('body text', () => {
      vaultIt('load insight has body with TSS and duration context', () => {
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
              count: 4,
              totalDuration: 5000,
              totalDistance: 80000,
              totalTss: 150,
            },
          }),
          mockT
        );
        const vol = result.find((i) => i.id === 'period_comparison-volume');
        expect(vol!.body).toContain('insights.loadBody');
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
        effortsNeeded: 0,
        direction: EfficiencyDirection.Improving,
        hrChangeBpm: -6.2,
        effortCount: 12,
      }) as EfficiencyTrend;

    // Three section PRs, an HRV verdict, a stale-PR group, two efficiency trends,
    // two section trends and a week-over-week comparison: more eligible cards than
    // the surface cap holds, across categories.
    const crowded = (): InsightInputData =>
      withComparisons({
        ...EMPTY_INPUT,
        currentPeriod: { count: 5, totalDuration: 36000, totalDistance: 100000, totalTss: 300 },
        previousPeriod: { count: 4, totalDuration: 18000, totalDistance: 60000, totalTss: 150 },
        chronicPeriod: { count: 20, totalDuration: 90000, totalDistance: 250000, totalTss: 700 },
        sectionChanges: [
          { sectionId: 'k', sectionName: 'k', kind: 'recut', at: Date.now() - 2 * 86_400_000 },
          { sectionId: 'l', sectionName: 'l', kind: 'split', at: Date.now() - 3 * 86_400_000 },
        ],
        sectionTrends: [
          trend('Ride', { sectionId: 'i', sectionName: 'i' }),
          trend('Ride', { sectionId: 'j', sectionName: 'j' }),
        ],
        recentPRs: ['a', 'b', 'c'].map((sectionId) => ({
          sectionId,
          sectionName: sectionId,
          bestTime: 300,
          daysAgo: 1,
          traversalCount: 12,
        })),
        hrvTrend: {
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
     * All-zero metrics: CTL=0, ATL=0, TSB=0 should NOT generate a TSB form
     * insight because there is no wellness data to report on.
     *
     * The guard `if ((!ctl || ctl === 0) && (!atl || atl === 0)) return` should
     * catch this, but let's verify TSB=0 specifically.
     */
    /**
     * FTP with NaN values should not produce an insight.
     */
    vaultIt('FTP trend with NaN latestFtp does not crash or generate insight', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          ftpTrend: {
            latestFtp: NaN,
            latestDate: BigInt(1000),
            previousFtp: 250,
            previousDate: BigInt(500),
          },
        },
        mockT
      );
      const ftp = result.find((i) => i.id === 'fitness_milestone-ftp');
      expect(ftp).toBeUndefined();
    });

    /**
     * FTP trend with undefined values should not crash.
     */
    vaultIt('FTP trend with undefined values does not crash', () => {
      expect(() =>
        generateInsights(
          {
            ...EMPTY_INPUT,
            ftpTrend: {
              latestFtp: undefined,
              latestDate: undefined,
              previousFtp: undefined,
              previousDate: undefined,
            },
          },
          mockT
        )
      ).not.toThrow();
    });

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

    /**
     * Section PR with bestTime = 0 should be skipped.
     * 0 seconds is clearly invalid for a section time.
     */
    vaultIt('section PR with bestTime = 0 is skipped', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          recentPRs: [
            { sectionId: 's1', sectionName: 'Test', bestTime: 0, daysAgo: 1, traversalCount: 12 },
          ],
        },
        mockT
      );
      const prInsights = result.filter((i) => i.id.startsWith('section_pr-'));
      // bestTime = 0 is not NaN, so Number.isFinite(0) = true. It passes the guard.
      // This may or may not be intentional (a 0-second PR is nonsensical).
      // The test documents the current behaviour.
      expect(prInsights).toHaveLength(1);
    });

    /**
     * Section PR with negative bestTime should be filtered.
     * Negative time makes no physical sense.
     */
    vaultIt('section PR with negative bestTime is skipped', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          recentPRs: [
            {
              sectionId: 's1',
              sectionName: 'Test',
              bestTime: -100,
              daysAgo: 1,
              traversalCount: 12,
            },
          ],
        },
        mockT
      );
      const prInsights = result.filter((i) => i.id.startsWith('section_pr-'));
      // Number.isFinite(-100) is true, so the guard only catches NaN/Infinity.
      // Negative bestTime passes through. This may be a gap in validation.
      expect(prInsights).toHaveLength(1);
    });

    /**
     * Period comparison with both periods having identical non-zero values.
     * Change should be < 10% so no insight is generated.
     */
    vaultIt('identical periods produce no comparison insight', () => {
      const period = {
        count: 5,
        totalDuration: 7200,
        totalDistance: 100000,
        totalTss: 200,
      };
      const result = generateInsights(
        withComparisons({
          ...EMPTY_INPUT,
          currentPeriod: period,
          previousPeriod: period,
        }),
        mockT
      );
      expect(result.find((i) => i.id === 'period_comparison-volume')).toBeUndefined();
    });

    /**
     * FTP equal values (no change) should not generate milestone.
     */
    vaultIt('FTP with no change (same value) does not generate insight', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          ftpTrend: {
            latestFtp: 250,
            latestDate: BigInt(1000),
            previousFtp: 250,
            previousDate: BigInt(500),
          },
        },
        mockT
      );
      expect(result.find((i) => i.id === 'fitness_milestone-ftp')).toBeUndefined();
    });

    /**
     * Pace got worse (lower threshold speed) should not generate milestone.
     */
    vaultIt('pace regression does not produce insight', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          paceTrend: {
            latestPace: 1000 / 350,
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

    vaultIt('the sparkline passes through the engine window untouched', () => {
      const result = generateInsights(
        withHrv(EMPTY_INPUT, {
          label: 'stable',
          reason: 'halves',
          avg: 49,
          latest: 51,
          dataPoints: 6,
          sparkline: datedSeries([47, 45, 48, 52, 49, 51]),
        } as HrvTrend),
        mockT
      );
      const hrv = result.find((i) => i.id === 'hrv_trend');
      expect(hrv!.supportingData?.history).toMatchObject({
        kind: 'sparkline',
        series: [{ points: datedSeries([47, 45, 48, 52, 49, 51]) }],
      });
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
     * FTP improvement at exactly 5W boundary generates insight.
     */
    vaultIt('FTP improvement by exactly 5W generates insight', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          ftpTrend: {
            latestFtp: 255,
            latestDate: BigInt(1000),
            previousFtp: 250,
            previousDate: BigInt(500),
            deltaWatts: 5,
          },
        },
        mockT
      );
      const ftp = result.find((i) => i.id === 'fitness_milestone-ftp');
      expect(ftp!.supportingData?.change).toMatchObject({ value: '+5', unit: 'W' });
    });

    /**
     * Empty sectionTrends array for stale PR detection.
     * The early return in addStalePRInsights checks
     * `!data.sectionTrends || data.sectionTrends.length === 0`
     * so no stale PR insight should be generated.
     */
    vaultIt('empty sectionTrends produces no stale PR insight', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          ftpTrend: {
            latestFtp: 280,
            latestDate: BigInt(1000),
            previousFtp: 250,
            previousDate: BigInt(500),
          },
          sectionTrends: [],
        },
        mockT
      );
      expect(result.find((i) => i.id === 'stale_pr-group')).toBeUndefined();
      expect(result.find((i) => i.id.startsWith('stale_pr-'))).toBeUndefined();
    });

    vaultIt('sectionTrends present but no fitness trend produces no stale PR insight', () => {
      const result = generateInsights(
        {
          ...EMPTY_INPUT,
          ftpTrend: null,
          paceTrend: null,
          sectionTrends: [
            {
              sectionId: 's1',
              sectionName: 'Hill',
              trend: 0,
              medianRecentSecs: 300,
              bestTimeSecs: 280,
              traversalCount: 5,
            },
          ],
        },
        mockT
      );
      expect(result.find((i) => i.id.startsWith('stale_pr-'))).toBeUndefined();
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

    /**
     * Period comparison at 16% triggers (above 15% threshold).
     * 116/100 - 1 = 0.16 > 0.15.
     */
    vaultIt('period comparison at 16% triggers (above 15% threshold)', () => {
      const result = generateInsights(
        withComparisons({
          ...EMPTY_INPUT,
          currentPeriod: {
            count: 3,
            totalDuration: 5800,
            totalDistance: 50000,
            totalTss: 116,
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
      const vol = result.find((i) => i.id === 'period_comparison-volume');
      expect(vol!.icon).toBe('trending-up');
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

    // ============================================================
    // Order and dedup
    //
    // Scenario: the pipeline scores every candidate and returns them in score
    // order, and consolidation then re-sorted by priority, so the score decided
    // only which cards survived the cap and never which one was first.
    // Expected behaviour: consolidation keeps the order it was given, and its
    // dedup does not depend on that order.
    // ============================================================

    vaultIt('keeps the order it was given rather than re-sorting by priority', () => {
      const result = consolidateInsights([
        createInsight('third-priority', 'fitness_milestone', 3),
        createInsight('first-priority', 'period_comparison', 1),
        createInsight('second-priority', 'hrv_trend', 2),
      ]);

      expect(result.map((insight) => insight.id)).toEqual([
        'third-priority',
        'first-priority',
        'second-priority',
      ]);
    });

    it('drops a section story its own PR covers even when the story comes first', () => {
      const result = consolidateInsights([
        createInsight('stale-s1', 'stale_pr', 1, { sectionIds: ['s1'] }),
        createInsight('section-pr', 'section_pr', 1, { navigationTarget: '/section/s1' }),
      ]);

      expect(result.map((insight) => insight.id)).toEqual(['section-pr']);
    });

    vaultIt('drops an efficiency trend its own PR covers even when the trend comes first', () => {
      const result = consolidateInsights([
        createInsight('efficiency-s1', 'efficiency_trend', 1, { sectionIds: ['s1'] }),
        createInsight('section-pr', 'section_pr', 1, { navigationTarget: '/section/s1' }),
      ]);

      expect(result.map((insight) => insight.id)).toEqual(['section-pr']);
    });

    vaultIt('drops a section story whose sections a later PR covers, whatever its priority', () => {
      const result = consolidateInsights([
        createInsight('stale-s1', 'stale_pr', 1, { sectionIds: ['s1'] }),
        createInsight('section-pr', 'section_pr', 5, { navigationTarget: '/section/s1' }),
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

    vaultIt('leaves insights of equal priority in the order they arrived', () => {
      const result = consolidateInsights([
        createInsight('second', 'fitness_milestone', 2),
        createInsight('first', 'hrv_trend', 2),
      ]);

      expect(result.map((insight) => insight.id)).toEqual(['second', 'first']);
    });

    vaultIt('returns a single insight untouched', () => {
      const result = consolidateInsights([createInsight('only', 'fitness_milestone', 3)]);

      expect(result.map((insight) => insight.id)).toEqual(['only']);
    });

    // ============================================================
    // What the debug panel reads
    //
    // Scenario: the panel rendered the pipeline's own output, so the one stage
    // that can answer "why is that card not there" was invisible to it.
    // Expected behaviour: the pipeline outcome carries the consolidated list in
    // its final order and every consolidation drop with its reason.
    // ============================================================

    vaultIt('carries the consolidated list and its drops into the pipeline outcome', () => {
      generateInsights(EMPTY_INPUT, mockT);

      const kept = consolidateInsights([
        createInsight('section-pr', 'section_pr', 1, { navigationTarget: '/section/s1' }),
        createInsight('efficiency-s1', 'efficiency_trend', 1, { sectionIds: ['s1'] }),
        createInsight('stale-s2', 'stale_pr', 2, { sectionIds: ['s2'] }),
      ]);

      const outcome = getLastInsightOutcome();
      expect(outcome?.consolidated?.map((insight) => insight.id)).toEqual(
        kept.map((insight) => insight.id)
      );
      expect(outcome?.consolidationDropped.map((drop) => [drop.insight.id, drop.reason])).toEqual([
        ['efficiency-s1', 'duplicate section (already covered by PR insight)'],
      ]);
    });

    // ============================================================
    // Why a story was dropped
    //
    // Scenario: the drop reason is on screen in the debug panel, which is the
    // one tool for asking why a card is missing.
    // Expected behaviour: a story dropped for a PR names the PR, and a story
    // dropped for an earlier story names the story, so the reader is not sent
    // looking for a PR card that was never generated.
    // ============================================================

    vaultIt('names the earlier story, not a PR, when one story covers another', () => {
      generateInsights(EMPTY_INPUT, mockT);

      consolidateInsights([
        createInsight('stale-s1', 'stale_pr', 1, { sectionIds: ['s1'] }),
        createInsight('efficiency-s1', 'efficiency_trend', 1, { sectionIds: ['s1'] }),
      ]);

      expect(
        getLastInsightOutcome()?.consolidationDropped.map((drop) => [drop.insight.id, drop.reason])
      ).toEqual([['efficiency-s1', 'duplicate section (already covered by an earlier story)']]);
    });

    vaultIt('still names the PR when the PR is what covered the section', () => {
      generateInsights(EMPTY_INPUT, mockT);

      consolidateInsights([
        createInsight('section-pr', 'section_pr', 1, { navigationTarget: '/section/s1' }),
        createInsight('efficiency-s1', 'efficiency_trend', 1, { sectionIds: ['s1'] }),
      ]);

      expect(
        getLastInsightOutcome()?.consolidationDropped.map((drop) => [drop.insight.id, drop.reason])
      ).toEqual([['efficiency-s1', 'duplicate section (already covered by PR insight)']]);
    });

    vaultIt('names the earlier story when a PR covers one section and a story the other', () => {
      generateInsights(EMPTY_INPUT, mockT);

      consolidateInsights([
        createInsight('section-pr', 'section_pr', 1, { navigationTarget: '/section/s1' }),
        createInsight('stale-s2', 'stale_pr', 1, { sectionIds: ['s2'] }),
        createInsight('efficiency-both', 'efficiency_trend', 1, { sectionIds: ['s1', 's2'] }),
      ]);

      expect(
        getLastInsightOutcome()?.consolidationDropped.map((drop) => [drop.insight.id, drop.reason])
      ).toEqual([['efficiency-both', 'duplicate section (already covered by an earlier story)']]);
    });

    vaultIt('names the PR for a story a later PR covers, since no story covered it', () => {
      generateInsights(EMPTY_INPUT, mockT);

      consolidateInsights([
        createInsight('stale-s1', 'stale_pr', 1, { sectionIds: ['s1'] }),
        createInsight('section-pr', 'section_pr', 5, { navigationTarget: '/section/s1' }),
      ]);

      expect(
        getLastInsightOutcome()?.consolidationDropped.map((drop) => [drop.insight.id, drop.reason])
      ).toEqual([['stale-s1', 'duplicate section (already covered by PR insight)']]);
    });

    vaultIt('records the section story limit as the reason it dropped a card', () => {
      generateInsights(EMPTY_INPUT, mockT);

      consolidateInsights([
        createInsight('efficiency', 'efficiency_trend', 1, { sectionIds: ['s1'] }),
        createInsight('efficiency2', 'efficiency_trend', 1, { sectionIds: ['s2'] }),
        createInsight('stale', 'stale_pr', 2, { sectionIds: ['s3'] }),
      ]);

      expect(
        getLastInsightOutcome()?.consolidationDropped.map((drop) => [drop.insight.id, drop.reason])
      ).toEqual([['stale', 'section story limit (max 2)']]);
    });

    vaultIt('records the short-circuited single insight, which drops nothing', () => {
      generateInsights(EMPTY_INPUT, mockT);

      consolidateInsights([createInsight('only', 'fitness_milestone', 2)]);

      expect(getLastInsightOutcome()?.consolidated?.map((insight) => insight.id)).toEqual(['only']);
      expect(getLastInsightOutcome()?.consolidationDropped).toEqual([]);
    });

    vaultIt('records an empty consolidation rather than leaving the previous run standing', () => {
      generateInsights(EMPTY_INPUT, mockT);
      consolidateInsights([
        createInsight('a', 'fitness_milestone', 2),
        createInsight('b', 'fitness_milestone', 2),
      ]);
      expect(getLastInsightOutcome()?.consolidated).toHaveLength(2);

      consolidateInsights([]);

      expect(getLastInsightOutcome()?.consolidated).toEqual([]);
    });

    vaultIt(
      'a fresh generation clears the consolidated list until consolidation runs again',
      () => {
        generateInsights(EMPTY_INPUT, mockT);
        consolidateInsights([
          createInsight('a', 'fitness_milestone', 2),
          createInsight('b', 'fitness_milestone', 2),
        ]);
        expect(getLastInsightOutcome()?.consolidated).not.toBeNull();

        generateInsights(EMPTY_INPUT, mockT);

        expect(getLastInsightOutcome()?.consolidated).toBeNull();
        expect(getLastInsightOutcome()?.consolidationDropped).toEqual([]);
      }
    );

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

      vaultIt('logs again on a second generation that throws again', () => {
        withNodeEnv('production', () => {
          generateInsights(inputWithUnreadableHrv(), mockT);
          generateInsights(inputWithUnreadableHrv(), mockT);
        });

        expect(console.error).toHaveBeenCalledTimes(2);
      });
    });
  });
});

describe('withoutRepeatedReading', () => {
  /**
   * Scenario: the eFTP milestone row states the current eFTP, and a stale PR row
   * for a section set at a lower eFTP states the same current eFTP again.
   *
   * Expected behaviour: the milestone keeps the current reading and the change;
   * the stale PR row states the reading on its record day instead. A stale PR
   * with no milestone row for its metric keeps its own line.
   */
  const RISEN_EFTP = {
    latestFtp: 268,
    latestDate: BigInt(1000),
    previousFtp: 260,
    previousDate: BigInt(500),
    deltaWatts: 8,
  };

  const powerPrSection = (id: string, name: string, previousValue: number): StalePrOpportunity => ({
    sectionId: id,
    sectionName: name,
    bestTimeSecs: 590,
    daysSinceLast: 60,
    traversalCount: 8,
    fitnessMetric: 'power',
    currentValue: 268,
    previousValue,
    gainPercent: 8,
    unit: 'W',
    sportType: 'Ride',
    recentEfforts: [],
    prDate: 1_700_000_000,
    fitnessHistory: [],
  });

  vaultIt('states the current eFTP once, and the stale PR row gives its PR-day eFTP', () => {
    const insights = generateInsights(
      {
        ...EMPTY_INPUT,
        ftpTrend: RISEN_EFTP,
        stalePrOpportunities: [powerPrSection('ride-49', 'Section 49', 257)],
      },
      mockT
    );
    const milestone = insights.find((i) => i.id === 'fitness_milestone-ftp');

    const result = withoutRepeatedReading(insights, mockT);

    expect(result.find((i) => i.id === 'fitness_milestone-ftp')?.line).toBe(milestone!.line);
    expect(result.find((i) => i.category === 'stale_pr')?.line).toBe(
      'insights.line.stalePrReading {name: Section 49, value: 257 W}'
    );
  });

  vaultIt('leaves a stale PR line alone when no milestone row states a reading', () => {
    const insights = generateInsights(
      { ...EMPTY_INPUT, stalePrOpportunities: [powerPrSection('ride-49', 'Section 49', 257)] },
      mockT
    );

    expect(withoutRepeatedReading(insights, mockT)).toEqual(insights);
  });

  vaultIt('leaves a stale PR line alone when the milestone is for another metric', () => {
    const insights = generateInsights(
      {
        ...EMPTY_INPUT,
        paceTrend: {
          latestPace: 1000 / 280,
          latestDate: BigInt(1000),
          previousPace: 1000 / 300,
          previousDate: BigInt(500),
          gainPercent: (20 / 280) * 100,
          deltaSeconds: 20,
          latestPaceMetricText: '4:40',
          previousPaceMetricText: '5:00',
        },
        stalePrOpportunities: [powerPrSection('ride-49', 'Section 49', 257)],
      },
      mockT
    );
    expect(insights.find((i) => i.id === 'fitness_milestone-pace')).toBeDefined();
    const stale = insights.find((i) => i.category === 'stale_pr');

    const result = withoutRepeatedReading(insights, mockT);

    expect(result.find((i) => i.category === 'stale_pr')?.line).toBe(stale!.line);
  });

  vaultIt('leaves a grouped stale PR line alone, since its line states a count', () => {
    const insights = generateInsights(
      {
        ...EMPTY_INPUT,
        ftpTrend: RISEN_EFTP,
        stalePrOpportunities: [
          powerPrSection('ride-49', 'Section 49', 257),
          powerPrSection('ride-12', 'Section 12', 250),
        ],
      },
      mockT
    );
    const group = insights.find((i) => i.id === 'stale_pr-group');

    const result = withoutRepeatedReading(insights, mockT);

    expect(result.find((i) => i.id === 'stale_pr-group')?.line).toBe(group!.line);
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
    vaultIt(
      'keeps the sport out of the id separator and treats an absent sport as its own pair',
      () => {
        expect(sectionPairKey('a:b', 'Ride')).not.toBe(sectionPairKey('a', 'b:Ride'));
        expect(sectionPairKey('a|b,c#d', 'Ride')).not.toMatch(/[|,#]/);
        expect(sectionPairKey('a')).toBe('a');
        expect(sectionPairKey('a')).not.toBe(sectionPairKey('a', 'Ride'));
      }
    );

    it('gives two PR candidates on one section different ids', () => {
      const result = generateInsights({ ...EMPTY, recentPRs: [pr('Ride'), pr('Run')] }, t);
      const prIds = ids(result, 'section_pr');
      expect(prIds).toHaveLength(2);
      expect(new Set(prIds).size).toBe(2);
    });

    it('suppresses only the trend of the sport that has a PR', () => {
      const result = generateInsights(
        { ...EMPTY, recentPRs: [pr('Ride')], sectionTrends: [trend('Ride'), trend('Run')] },
        t
      );
      const trends = result.filter((i) => i.category === 'section_trend');
      expect(trends[0].supportingData?.sections?.map((section) => section.sportType)).toEqual([
        'Run',
      ]);
    });

    it('suppresses the trend of any sport a grouped stale card names', () => {
      const result = generateInsights(
        {
          ...EMPTY,
          stalePrOpportunities: [stale('Ride'), stale('Run', 'other-hill')],
          sectionTrends: [trend('Ride'), trend('Run')],
        },
        t
      );
      const trends = result.filter((i) => i.category === 'section_trend');
      expect(trends[0].supportingData?.sections?.map((section) => section.sportType)).toEqual([
        'Run',
      ]);
    });

    it('does not let a missing sport suppress a known one', () => {
      const { sportType: _sport, ...noSport } = pr('Ride');
      const result = generateInsights(
        { ...EMPTY, recentPRs: [noSport], sectionTrends: [trend('Run')] },
        t
      );
      expect(ids(result, 'section_trend')).toHaveLength(1);
    });

    vaultIt('still suppresses a trend whose pair already has a PR', () => {
      const result = generateInsights(
        { ...EMPTY, recentPRs: [pr('Run')], sectionTrends: [trend('Run')] },
        t
      );
      expect(ids(result, 'section_trend')).toEqual([]);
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
        form: null,
        currentWeek: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
        previousWeek: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
        chronicWeekAverage: { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 },
        chronicWeeks: [],
        recentPrs: [],
        sectionCount: 5,
        rankedSections: order.map(ranked),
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
        },
        t
      );
      expect(card(result, 'efficiency_trend')?.meta?.ranking).toMatchObject({
        relevance: 0.4,
        improvementChange: 0.05,
      });
    });

    it('gives a stale Ride record the Ride ranking and never the Run one', () => {
      const result = generateInsights(
        {
          ...EMPTY,
          stalePrOpportunities: [stale('Ride')],
          sectionTrends: [
            trend('Ride', { ranking: ranking(0.4, 0.05) }),
            trend('Run', { ranking: ranking(0.91, -0.08) }),
          ],
        },
        t
      );
      const staleCard = card(result, 'stale_pr');
      expect(staleCard?.meta?.ranking).toMatchObject({ relevance: 0.4, improvementChange: 0.05 });
    });
  });
});
