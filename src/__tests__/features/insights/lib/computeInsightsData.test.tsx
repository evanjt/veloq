import { computeInsightsFromData as wordBundle } from '@/features/insights/lib/computeInsightsData';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import * as sectionDisplayNames from '@/features/routes/lib/sectionDisplayNames';
import {
  FfiLoadMetric,
  settings,
  EfficiencyDirection,
  type FfiImprovementBasis,
  type InsightsData,
  type EfficiencyTrend,
  type FfiSectionCorrelation,
  type FfiRouteInsight,
} from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { isRouteMatchingEnabled } from '@/features/routes/stores/RouteSettingsStore';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import { decodeCoords } from 'veloqrs/src/coords';
import { wellnessWindow } from '@/features/insights/lib/wellnessWindow';
import { buildInsightsParams } from '@/features/insights/lib/insightsParams';
import { CLOCK_EDGES, localDay } from '@/__tests__/__shared__/clockEdges';
import React from 'react';
import { render } from '@testing-library/react-native';
import { CalendarBody } from '@/features/routes/screens/DetailCalendarCard';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { sectionTrendCandidate } from '@/__tests__/__shared__/sectionTrendCandidate';
import { routeCandidate } from '@/__tests__/__shared__/routeCandidate';
import { sectionChangedCandidate } from '@/__tests__/__shared__/sectionChangedCandidate';
import { withDecidedCandidates } from '@/__tests__/__shared__/decidedCandidates';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => null),
    }),
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
  ])
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => ({
        isRouteMatchingEnabled: jest.fn(() => true),
      }),
      () => ({
        isRouteMatchingEnabled: jest.fn(() => false),
      }),
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
    ]
  )
);

jest.mock('veloqrs/src/coords', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs/src/coords', [
    () => jest.requireActual('veloqrs/src/coords'),
    () => ({
      ...jest.requireActual('veloqrs/src/coords'),
      decodeCoords: jest.fn(),
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        FfiCorrelation_Tags: {
          TooFew: 'TooFew',
          Undefined: 'Undefined',
          Inconclusive: 'Inconclusive',
          Mover: 'Mover',
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
    () => ({
      useIAP: () => ({}),
      ErrorCode: {},
    }),
  ])
);

const MEDIAN_OF_THREE = 0 as FfiImprovementBasis;

const t = (key: string, params?: Record<string, string | number>) => {
  if (!params) return key;
  return `${key}:${JSON.stringify(params)}`;
};

function makePeriod(count: number, durationSecs: number, distanceM: number, tss: number) {
  return {
    count,
    totalDuration: Math.round(durationSecs),
    totalDistance: distanceM,
    totalTss: tss,
    loadlessCount: 0,
  };
}

function makeRankedSections(sportType: string) {
  return [
    {
      sectionId: `sec-${sportType.toLowerCase()}-climb-A`,
      sectionName: `${sportType} Climb A`,
      relevanceScore: 0.9,
      recencyScore: 0.8,
      improvementScore: 0.6,
      improvementChange: 0.2,
      improvementBasis: MEDIAN_OF_THREE,
      anomalyScore: 0.1,
      engagementScore: 0.7,
      traversalCount: 18,
      bestTimeSecs: 680,
      medianRecentSecs: 700,
      daysSinceLast: 4,
      trend: 1,
      recentEfforts: [],
    },
    {
      sectionId: `sec-${sportType.toLowerCase()}-flat-B`,
      sectionName: `${sportType} Flat B`,
      relevanceScore: 0.5,
      recencyScore: 0.3,
      improvementScore: 0.2,
      anomalyScore: 0.1,
      engagementScore: 0.4,
      traversalCount: 9,
      bestTimeSecs: 305,
      medianRecentSecs: 320,
      daysSinceLast: 12,
      trend: -1,
      recentEfforts: [],
    },
    {
      // Past the staleness floor, so this is the only section a stale-PR
      // suggestion may name. A at 4 days and B at 12 must never be.
      sectionId: `sec-${sportType.toLowerCase()}-neglected-C`,
      sectionName: `${sportType} Neglected C`,
      relevanceScore: 0.2,
      recencyScore: 0.05,
      improvementScore: 0.2,
      anomalyScore: 0.1,
      engagementScore: 0.3,
      traversalCount: 6,
      bestTimeSecs: 410,
      medianRecentSecs: 430,
      daysSinceLast: 65,
      trend: 0,
      recentEfforts: [],
    },
  ];
}

/** The pipeline over a bundle carrying a candidate for each of its rows, as the engine sends them. */
function computeInsightsFromData(
  bundle: InsightsData | null,
  ...rest: Parameters<typeof wordBundle> extends [unknown, ...infer R] ? R : never
) {
  return wordBundle(bundle ? withDecidedCandidates(bundle) : null, ...rest);
}

function buildFfiData(): InsightsData {
  return {
    blocks: [],
    currentWeek: makePeriod(5, 4 * 3600, 80_000, 320),
    previousWeek: makePeriod(3, 2.5 * 3600, 50_000, 220),
    chronicPeriod: makePeriod(20, 18 * 3600, 320_000, 1280),
    chronicWeekAverage: makePeriod(5, 4.5 * 3600, 80_000, 320),
    weeklyTotals: [],
    ftpTrend: {
      latestFtp: 285,
      latestDate: 1_745_000_000,
      previousFtp: 270,
      previousDate: 1_700_000_000,
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 24,
      history: [],
      changes: [],
      historyDays: [],
    },
    runPaceTrend: {
      latestPace: 4.55,
      latestPaceMetricText: '3:40',
      latestPaceImperialText: '5:54',
      previousPaceMetricText: '3:33',
      previousPaceImperialText: '5:43',
      latestDate: 1_745_000_000,
      previousPace: 4.7,
      previousDate: 1_700_000_000,
      sampleCount: 24,
      history: [],
    },
    swimPaceTrend: { sampleCount: 0, history: [] },
    recentPrCounts: [{ sportType: 'Ride', count: 1 }],
    recentPrs: [
      {
        sectionId: 'sec-ride-climb-A',
        sectionName: 'Sunday Climb',
        bestTime: 690,
        bestEstimated: false,
        daysAgo: 3,
        achievedDate: localWallClockToEpochSeconds(new Date(Date.now() - 3 * 86_400_000)),
        sportType: 'Ride',
        traversalCount: 14,
        standingCount: 4,
        percentileFaster: 75,
        previousBestTime: 700,
        previousBestDate: 1_699_900_000,
        deltaSeconds: 10,
        recentEfforts: [],
        encodedPolyline: new ArrayBuffer(0),
      },
    ],
    sectionCount: 42,
    sportTypes: ['Ride', 'Run'],
    rankedSections: [
      { sportType: 'Ride', sections: makeRankedSections('Ride') },
      { sportType: 'Run', sections: makeRankedSections('Run') },
    ],
    trendSections: [
      {
        sportType: 'Ride',
        sections: makeRankedSections('Ride').filter((section) => section.trend < 0),
      },
      {
        sportType: 'Run',
        sections: makeRankedSections('Run').filter((section) => section.trend !== 0),
      },
    ],
    // The engine's summary over the same rows, faster first.
    candidates: [
      {
        ...sectionTrendCandidate([], { faster: 1, slower: 2 }),
        rows: [
          ...makeRankedSections('Run')
            .filter((section) => section.trend > 0)
            .map((section) => ({ id: section.sectionId, sportType: 'Run' })),
          ...makeRankedSections('Ride')
            .filter((section) => section.trend < 0)
            .map((section) => ({ id: section.sectionId, sportType: 'Ride' })),
          ...makeRankedSections('Run')
            .filter((section) => section.trend < 0)
            .map((section) => ({ id: section.sectionId, sportType: 'Run' })),
        ],
      },
    ],
    scores: [],
    dropped: [],
    routeInsights: [],
    efficiencyTrends: [],
    hasStrengthData: false,
    weekOverWeek: {
      metric: FfiLoadMetric.Tss,
      current: 320,
      previous: 220,
      ratio: 320 / 220 - 1,
      comparedStart: 1_700_000_000,
      direction: 'up',
      verdict: 'moved',
    },
    weekAgainstChronic: {
      metric: FfiLoadMetric.Tss,
      current: 220,
      previous: 320,
      ratio: 220 / 320 - 1,
      comparedStart: 1_699_395_200,
      direction: 'down',
      verdict: 'moved',
    },
    hrvTrend: {
      sources: [],
      label: 'trendingDown',
      reason: 'halves',
      avg: 470 / 7,
      latest: 68,
      dataPoints: 7,
      sparkline: datedSeries([67, 68, 69, 65, 66, 67, 68]),
      // The engine takes the distance off the same window it read the verdict
      // from: 68 against the window's mean of 67.14, over a deviation of 1.245.
      signalDelta: 0.688,
    },
    recentSectionChanges: [],
    servedRides: 0,
    libraryEmpty: false,
    stalePrOpportunities: [
      {
        sectionId: 'sec-ride-neglected-C',
        sectionName: 'Ride Neglected C',
        bestTimeSecs: 410,
        daysSinceLast: 65,
        traversalCount: 6,
        fitnessMetric: 'power',
        currentValue: 285,
        previousValue: 270,
        gainPercent: 5.6,
        unit: 'W',
        sportType: 'Ride',
        recentEfforts: [],
        prDate: 1_700_000_000,
        fitnessHistory: [],
      },
    ],
  };
}

function buildMockEngine(): unknown {
  return {};
}

const tComputeInsightsData = (key: string) => key;

function period(count: number) {
  return {
    count,
    totalDuration: BigInt(3600),
    totalDistance: 10_000,
    totalTss: 60,
    loadlessCount: 0,
  };
}

function pr(sectionId: string) {
  return {
    sectionId,
    sectionName: sectionId,
    bestTime: 100,
    daysAgo: 1,
    sportType: 'Ride',
    traversalCount: 5,
    recentEfforts: [],
    encodedPolyline: sectionId,
  };
}

function data(overrides: Record<string, unknown> = {}): InsightsData {
  return {
    blocks: [],
    currentWeek: period(3),
    previousWeek: period(2),
    chronicPeriod: period(12),
    chronicWeekAverage: period(3),
    recentPrs: [],
    sectionCount: 2,
    sportTypes: ['Ride'],
    rankedSections: [],
    efficiencyTrends: [],
    hasStrengthData: false,
    ...overrides,
  } as unknown as InsightsData;
}

const EAST_OF_UTC = new Date(2026, 8, 12, 12, 0).getTimezoneOffset() <= 0;

const NOW = EAST_OF_UTC ? new Date(2026, 8, 12, 0, 30) : new Date(2026, 8, 12, 23, 30);

function calendarProps(): React.ComponentProps<typeof CalendarBody> {
  return {
    subject: 'section',
    performance: {
      calendarSummary: null,
      sportCounts: [],
      correlations: [inconclusiveRow()],
      correlationFloor: 10,
      efficiencyTrend: efficiencyTrend(),
    } as never,
    range: 'all',
    sport: undefined,
    recordsSettled: true,
    days: 90,
    Scroll: ({ children }) => <>{children}</>,
  };
}

const tInsightsDataEfficiencyTrend = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

const EMPTY_PERIOD = {
  count: 0,
  totalDuration: 0,
  totalDistance: 0,
  totalTss: 0,
  loadlessCount: 0,
};

function efficiencyTrend(): EfficiencyTrend {
  return {
    sectionId: 'larch-lane',
    sectionName: 'Larch Lane',
    sportType: 'Run',
    points: [430, 425, 418, 410].map((hrAtReferencePace, i) => ({
      date: 86_400 * (i + 1),
      paceSecsPerKm: 300,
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
    signalDelta: -0.05,
  } as EfficiencyTrend;
}

function bundle(): InsightsData {
  return {
    blocks: [],
    currentWeek: EMPTY_PERIOD,
    previousWeek: EMPTY_PERIOD,
    chronicWeekAverage: EMPTY_PERIOD,
    chronicWeeks: [],
    recentPrs: [],
    sectionCount: 5,
    rankedSections: [],
    efficiencyTrends: [efficiencyTrend()],
    recentSectionChanges: [],
    stalePrOpportunities: [],
    hasStrengthData: false,
    sportTypes: [],
  } as unknown as InsightsData;
}

function inconclusiveRow(): FfiSectionCorrelation {
  return {
    direction: 'same',
    variable: 'hrv',
    result: { tag: 'Inconclusive', inner: { r: 0.12, n: 14, low: -0.4, high: 0.58 } },
    familySize: 1,
    strength: 'none',
    largestN: 0,
    reading: 'none',
    demoted: false,
    hrvSources: [],
  } as unknown as FfiSectionCorrelation;
}

const efficiencyInsights = (insights: { category: string }[]) =>
  insights.filter((i) => i.category === 'efficiency_trend');

afterAll(settleVariants);

describe('computeInsightsData', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('veloqrs/src/coords', 0);
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('computeInsightsFromData.contract', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/routes/stores/RouteSettingsStore', 0);
      useVariant('veloqrs/src/coords', 0);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
    });

    /**
     * Tier 0.6 contract baseline: locks down the current output shape of
     * `computeInsightsFromData`, the pure computation that consumes pre-fetched
     * FFI data and produces ranked insights.
     *
     * Tier 3.3 consolidates 8 FFI calls into one (`get_insights_inputs`), but
     * the *output* of `computeInsightsFromData` should not change. This test is
     * the regression net for that work - it mocks the FFI surface, exercises
     * the pure compute path with deterministic inputs, and asserts on stable
     * insight IDs / categories / titles.
     *
     * If Tier 3.3 changes the output of computeInsightsFromData, that's a
     * semantics change and needs explicit baseline review, not a silent diff.
     *
     * Reviewed 2026-09-14: the HRV card moved above the stale-PR card at the same
     * priority. R6 now reads a signal delta off the seven-day window, which for this
     * fixture is 0.7 standard deviations, inside the flow corridor, and the stale-PR
     * card declares none. That is the term working rather than the ranking drifting.
     */

    // The enum is not on the mocked module, so the first member is spelt by value.

    /**
     * `trend` is the engine's three-way verdict, not a rate of change: -1
     * declining, 0 stable, 1 improving. Climb A improves off a PR, which is the
     * only path to a priority 2 section-trend card; Flat B declines; Neglected C
     * is stable, so it is filtered out before the generator sees it.
     */

    /**
     * The bundle carries everything now, including the two answers only Rust gives:
     * the HRV verdict, and the stale-PR filter, whose row here is Ride Neglected C
     * at 65 days against the 270 to 285 W gain the fixture's FTP trend carries.
     * There is nothing left for an engine mock to answer.
     */

    describe('Tier 0.6 contract: computeInsightsFromData', () => {
      beforeEach(() => {
        (getEngine as jest.Mock).mockReturnValue(buildMockEngine());
      });

      it('produces a ranked insight list with unique ids given fixture FFI data', () => {
        const { insights } = computeInsightsFromData(buildFfiData(), t);

        expect(insights.length).toBeGreaterThan(0);

        const ids = new Set(insights.map((i) => i.id));
        expect(ids.size).toBe(insights.length); // No duplicate insight IDs.

        for (const ins of insights) {
          expect(ins.priority).toBeGreaterThanOrEqual(1);
          expect(ins.priority).toBeLessThanOrEqual(3);
          expect(typeof ins.title).toBe('string');
          expect(ins.title.length).toBeGreaterThan(0);
        }
      });

      it('adds one route card from the engine route rows and moves no other card', () => {
        const without = computeInsightsFromData(buildFfiData(), t).insights;
        const routeRow = (routeId: string, routeName: string, over: Record<string, unknown>) => ({
          routeId,
          routeName,
          sportType: 'Run',
          isReverse: false,
          isRecentRecord: false,
          trend: 0,
          bestTime: 1500,
          daysSinceLast: 3,
          attemptCount: 9,
          recentEfforts: [],
          ...over,
        });
        const routeInsights = [
          routeRow('route-a', 'Lakeside loop', { isRecentRecord: true }),
          routeRow('route-b', 'Orchard lane', { trend: 1 }),
          routeRow('route-c', 'Mill road', { trend: 1 }),
        ] as unknown as FfiRouteInsight[];
        const base = buildFfiData();
        const ffiData = {
          ...base,
          routeInsights,
          // The engine's route card follows its section trend card.
          candidates: [...base.candidates, routeCandidate(routeInsights)],
        } as InsightsData;

        const { insights } = computeInsightsFromData(ffiData, t);

        const routeCards = insights.filter((i) => i.category === 'route');
        expect(routeCards).toHaveLength(1);
        expect(routeCards[0].id).toBe('route-group');
        expect(routeCards[0].supportingData?.routes?.map((r) => r.navigationTarget)).toEqual([
          '/route/route-a',
          '/route/route-b',
          '/route/route-c',
        ]);
        expect(insights.filter((i) => i.category !== 'route').map((i) => i.id)).toEqual(
          without.filter((i) => i.category !== 'route').map((i) => i.id)
        );
      });

      const WEEK = 604_800;
      const FIRST_WEEK = 1_697_000_000;
      const weekStart = (week: number) => FIRST_WEEK + week * WEEK;
      const weeksOf = (loads: number[], partialLast: boolean) =>
        loads.map((tss, week) => ({
          start: weekStart(week),
          stats: makePeriod(3, 3600, 40_000, tss),
          partial: partialLast && week === loads.length - 1,
        }));
      const weeklyCard = (ffiData: InsightsData) =>
        computeInsightsFromData(ffiData, t).insights.find(
          (insight) => insight.supportingData?.history?.kind === 'bars'
        );

      it('marks the running week the week-over-week card compares, drawn as partial', () => {
        const ffiData = buildFfiData();
        ffiData.weeklyTotals = weeksOf([100, 200, 300, 400, 500, 320], true);
        ffiData.weekOverWeek = { ...ffiData.weekOverWeek!, comparedStart: weekStart(5) };

        const weekly = weeklyCard(ffiData);

        expect(weekly?.supportingData?.history).toMatchObject({
          kind: 'bars',
          mark: { date: weekStart(5) },
          series: [
            {
              label: 'insights.data.weeklyLoad',
              points: [100, 200, 300, 400, 500, 320].map((value, week) => ({
                value,
                date: weekStart(week),
                partial: week === 5,
              })),
            },
          ],
        });
        expect(weekly?.supportingData?.comparisonData?.previous.label).toBe(
          'insights.data.samePointLastWeek'
        );
      });

      it('marks last week on the rest-day card, not the week before it', () => {
        const ffiData = buildFfiData();
        ffiData.currentWeek = makePeriod(0, 0, 0, 0);
        ffiData.weeklyTotals = weeksOf([310, 300, 320, 340, 320, 220], false);
        ffiData.weekAgainstChronic = {
          ...ffiData.weekAgainstChronic!,
          comparedStart: weekStart(5),
        };

        const weekly = weeklyCard(ffiData);

        expect(weekly?.id).toBe('period_comparison-volume');
        expect(weekly?.supportingData?.history).toMatchObject({ mark: { date: weekStart(5) } });
        expect(weekly?.supportingData?.comparisonData?.current.label).toBe(
          'insights.data.lastWeek'
        );
      });

      it('carries the engine section standing into the PR sheet data', () => {
        const { insights } = computeInsightsFromData(buildFfiData(), t);
        const pr = insights.find((insight) => insight.category === 'section_pr');
        expect(pr?.supportingData?.sections?.[0]).toMatchObject({
          standingCount: 4,
          percentileFaster: 75,
          previousBestTime: 700,
          previousBestDate: 1_699_900_000,
          deltaSeconds: 10,
        });
      });

      it('returns [] when ffiData is null', () => {
        const { insights } = computeInsightsFromData(null, t);
        expect(insights).toEqual([]);
      });

      it('names a recorded section change from the bundle without reading the catalogue', () => {
        const getNames = jest
          .spyOn(sectionDisplayNames, 'getAllSectionDisplayNames')
          .mockImplementation(() => {
            throw { tag: 'Database', inner: { msg: 'poisoned' } };
          });
        const getSummaries = jest.fn(() => {
          throw new Error('section summaries must not be read');
        });
        const getSectionNames = jest.fn(() => {
          throw new Error('section names must not be read');
        });
        (getEngine as jest.Mock).mockReturnValue({
          getSectionSummaries: getSummaries,
          getAllSectionNames: getSectionNames,
        });
        const base = buildFfiData();
        const ffiData = {
          ...base,
          recentSectionChanges: [
            {
              sectionId: 'sec-moved',
              sectionName: 'Harbour Climb',
              kind: 'recut',
              at: new Date().toISOString().slice(0, 19).replace('T', ' '),
              encodedPolyline: new Uint8Array(),
            },
          ],
          candidates: [
            ...base.candidates,
            sectionChangedCandidate({
              sectionId: 'sec-moved',
              sectionName: 'Harbour Climb',
              kind: 'recut',
              at: Date.now(),
            }),
          ],
        } as unknown as InsightsData;

        const { insights } = computeInsightsFromData(ffiData, t);

        const changed = insights.find((i) => i.id.startsWith('section_changed-sec-moved'));
        expect(JSON.stringify(changed)).toContain('Harbour Climb');
        expect(getNames).not.toHaveBeenCalled();
        expect(getSummaries).not.toHaveBeenCalled();
        expect(getSectionNames).not.toHaveBeenCalled();
        getNames.mockRestore();
      });

      it('draws the swim pace card from the swim trend the bundle carries', () => {
        const now = new Date('2026-10-01T12:00:00Z');
        jest.useFakeTimers().setSystemTime(now);
        const yesterday = Math.floor(now.getTime() / 1000) - 86_400;
        const base = computeInsightsFromData(buildFfiData(), t).insights;
        const ffiData = {
          ...buildFfiData(),
          swimPaceTrend: {
            latestPace: 1.25,
            latestPaceMetricText: '1:20',
            latestPaceImperialText: '1:13',
            previousPaceMetricText: '1:40',
            previousPaceImperialText: '1:31',
            latestDate: yesterday,
            previousPace: 1.0,
            previousDate: yesterday - 40 * 86_400,
            gainPercent: 25,
            deltaSeconds: 20,
            sampleCount: 6,
            history: [],
          },
        } as InsightsData;

        const { insights } = computeInsightsFromData(ffiData, t);

        jest.useRealTimers();

        expect(base.some((i) => i.id === 'fitness_milestone-swim-pace')).toBe(false);
        expect(insights.some((i) => i.id === 'fitness_milestone-swim-pace')).toBe(true);
      });

      it('carries the engine ranking breakdown onto section-trend insights', () => {
        const { insights } = computeInsightsFromData(buildFfiData(), t);

        const trend = insights.find((i) => i.id.startsWith('section_trend-'));
        if (!trend) throw new Error('expected a section-trend insight');

        const section = trend.supportingData?.sections?.[0];
        const source = ['Ride', 'Run']
          .flatMap((sport) => makeRankedSections(sport))
          .find((r) => r.sectionId === section?.sectionId);
        if (!source) throw new Error('expected a ranked section behind the insight');
        expect(section?.ranking).toEqual({
          relevance: source.relevanceScore,
          recency: source.recencyScore,
          improvement: source.improvementScore,
          anomaly: source.anomalyScore,
          engagement: source.engagementScore,
          ...('improvementChange' in source
            ? {
                improvementChange: source.improvementChange,
                improvementBasis: source.improvementBasis,
              }
            : {}),
        });
      });

      it('gives a section record the engine ranking, though the trend batch leaves its pair out', () => {
        // The engine covers Ride climb A with the record, so the trend batch
        // omits it, but the ranked read still carries its scores. The record
        // card is scored on that ranking.
        const { insights } = computeInsightsFromData(buildFfiData(), t);
        const pr = insights.find((insight) => insight.category === 'section_pr');

        expect(pr?.meta?.ranking).toMatchObject({
          relevance: 0.9,
          recency: 0.8,
          improvement: 0.6,
          anomaly: 0.1,
          engagement: 0.7,
          improvementChange: 0.2,
          improvementBasis: MEDIAN_OF_THREE,
        });
      });

      it('gives a section record no ranking when the ranked read leaves its pair out', () => {
        // The engine ranks every pair a card names. A bundle that omits one
        // leaves the card unscored and its sheet without factors.
        const ffiData = buildFfiData();
        ffiData.rankedSections = [
          {
            sportType: 'Ride',
            sections: makeRankedSections('Ride').filter(
              (section) => !section.sectionId.endsWith('climb-A')
            ),
          },
          { sportType: 'Run', sections: makeRankedSections('Run') },
        ];
        const { insights } = computeInsightsFromData(ffiData, t);
        const pr = insights.find((insight) => insight.category === 'section_pr');

        expect(pr).toBeDefined();
        expect(pr?.meta?.ranking).toBeUndefined();
      });

      it('carries the signed change and its basis, and leaves them off when absent', () => {
        const { insights } = computeInsightsFromData(buildFfiData(), t);
        const trends = insights.filter((i) => i.category === 'section_trend');
        const sections = trends.flatMap((i) => i.supportingData?.sections ?? []);
        const withChange = sections.find((s) => s.sectionId.endsWith('climb-A'));
        const without = sections.find((s) => s.sectionId.endsWith('flat-B'));
        expect(withChange?.ranking).toMatchObject({
          improvementChange: 0.2,
          improvementBasis: MEDIAN_OF_THREE,
        });
        expect(without?.ranking).toBeDefined();
        expect(without?.ranking).not.toHaveProperty('improvementChange');
        expect(without?.ranking).not.toHaveProperty('improvementBasis');
      });

      it('carries improving and declining sections in one summary', () => {
        const { insights } = computeInsightsFromData(buildFfiData(), t);

        const trends = insights.filter((i) => i.category === 'section_trend');
        expect(trends).toHaveLength(1);
        expect(trends[0].supportingData?.sections?.map((section) => section.trend)).toEqual(
          expect.arrayContaining([1, -1])
        );
      });

      // Section trends come from the engine's trend batch and from nothing else.
      // Patterns used to be a fallback when the batch was empty; what it built
      // carried no `daysSinceLast` and no ranking, so it could not pass the
      // recency gate or score on the tiebreak, and it produced nothing either way.
      it('produces no section trends when the trend batch is empty', () => {
        const ffiData = {
          ...buildFfiData(),
          trendSections: [],
          candidates: [],
          routeInsights: [],
        } as InsightsData;

        const { insights } = computeInsightsFromData(ffiData, t);

        expect(insights.filter((i) => i.id.startsWith('section_trend-'))).toEqual([]);
      });

      it('builds no section trends with route matching off while the engine reports sections', () => {
        (isRouteMatchingEnabled as jest.Mock).mockReturnValueOnce(false);

        const { insights } = computeInsightsFromData(buildFfiData(), t);

        expect(insights.filter((i) => i.id.startsWith('section_trend-'))).toEqual([]);
      });

      it('section-derived insights only reference sections present in the FFI ranked-batch', () => {
        const { insights } = computeInsightsFromData(buildFfiData(), t);

        const allowedSectionIds = new Set(
          ['Ride', 'Run'].flatMap((sport) => makeRankedSections(sport)).map((r) => r.sectionId)
        );

        for (const ins of insights) {
          const refs = ins.supportingData?.sections ?? [];
          for (const ref of refs) {
            expect(allowedSectionIds).toContain(ref.sectionId);
          }
        }
      });

      // The engine gates, scores, caps and merges (`persistence/insights/rank.rs`), so the
      // list draws its cards in the order they came and ranks nothing again.
      it('draws the cards in the order the engine ranked them', () => {
        const data = withDecidedCandidates(buildFfiData());
        const forward = wordBundle(data, t).insights.map((i) => i.id);
        const reversed = wordBundle(
          { ...data, candidates: [...data.candidates].reverse() },
          t
        ).insights.map((i) => i.id);

        expect(forward.length).toBeGreaterThan(1);
        expect(reversed).toEqual([...forward].reverse());
      });

      it('draws the HRV card only for a library with a wellness source', () => {
        const source = jest.mocked(settings.getWellnessSource);
        source.mockReturnValue({ available: true, kind: 1, selfReport: true, fitnessHeld: false });
        expect(
          computeInsightsFromData(buildFfiData(), t).insights.some((i) => i.id === 'hrv_trend')
        ).toBe(true);

        source.mockReturnValue({ available: false, selfReport: false, fitnessHeld: false });
        expect(
          computeInsightsFromData(buildFfiData(), t).insights.some((i) => i.id === 'hrv_trend')
        ).toBe(false);
        source.mockReset();
      });
    });
  });

  describe('computeInsightsData', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/routes/stores/RouteSettingsStore', 0);
      useVariant('veloqrs/src/coords', 1);
      useVariant('veloqrs', 1);
      useVariant('react-native-iap', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: a throw inside the insights pipeline came back as an empty list,
     * which the panel shows as the empty-library hint, and nothing was logged.
     *
     * Expected behaviour: a throw is a distinguishable failure that is logged, and
     * one bad polyline drops one card rather than the whole list.
     */

    describe('a throwing insights pipeline', () => {
      let errorSpy: jest.SpyInstance;
      beforeEach(() => {
        errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        (decodeCoords as jest.Mock).mockReturnValue([]);
      });
      afterEach(() => errorSpy.mockRestore());

      it('reports a failure and logs the error', () => {
        const broken = data({ currentWeek: null });

        const result = computeInsightsFromData(broken, tComputeInsightsData);

        expect(result.failed).toBe(true);
        expect(result.insights).toEqual([]);
        expect(errorSpy).toHaveBeenCalled();
      });

      it('reports no failure for an empty library', () => {
        expect(computeInsightsFromData(data(), tComputeInsightsData).failed).toBe(false);
        expect(computeInsightsFromData(null, tComputeInsightsData)).toEqual({
          insights: [],
          failed: false,
        });
      });

      it('drops the one record whose polyline will not decode', () => {
        (decodeCoords as jest.Mock).mockImplementation((p: string) => {
          if (p === 'bad') throw new Error('bad polyline');
          return [{ latitude: 1, longitude: 2 }];
        });
        const input = data({ recentPrs: [pr('bad'), pr('good')] });

        const result = computeInsightsFromData(input, tComputeInsightsData);

        expect(result.failed).toBe(false);
        const ids = result.insights.map((i) => i.id).join(',');
        expect(ids).toContain('good');
        expect(ids).not.toContain('bad');
      });
    });
  });

  describe('computeInsightsWellness', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/routes/stores/RouteSettingsStore', 1);
      useVariant('veloqrs/src/coords', 0);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
    });

    /**
     * Jest sandboxes `process.env`, so assigning TZ here never reaches Node's own
     * timezone cache and the test cannot choose its zone. It picks the local time
     * of day whose UTC spelling falls on the day before instead, which is 00:30
     * east of UTC and 23:30 west of it. Only on UTC itself do the two spellings
     * agree, and there the defect has nothing to show.
     */

    describe('wellnessWindow', () => {
      it('dates the window locally, so today is in it whatever the zone', () => {
        expect(wellnessWindow(NOW, 30).newest).toBe('2026-09-12');
      });

      it('reaches back the window it is given', () => {
        expect(wellnessWindow(NOW, 30).oldest).toBe('2026-08-13');
      });
    });

    describe.each(CLOCK_EDGES)('the insights wellness window on %s', (_name, at) => {
      beforeEach(() => jest.setSystemTime(at));

      it('runs from thirty local days back to today', () => {
        const params = buildInsightsParams();

        expect(params.wellnessNewest).toBe(localDay(at));
        expect(params.wellnessOldest).toBe(localDay(at, -30));
      });
    });
  });

  describe('insightsDataEfficiencyTrend', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/routes/stores/RouteSettingsStore', 0);
      useVariant('veloqrs/src/coords', 0);
      useVariant('veloqrs', 2);
      useVariant('react-native-iap', 1);
    });

    /**
     * Scenario: the efficiency trend is heart rate times pace, a figure nobody can
     * read and whose sign can disagree with heart rate at a matched pace. It is an
     * experimental feature behind the experimental switch.
     *
     * The wellness and speed card joins it there: at a typical library's attempt
     * counts it can only read "No clear link", a null its sample could not find.
     *
     * Expected behaviour: with the switch off the trend appears nowhere, neither on
     * the Insights list, the home-screen widget nor the section and route pages,
     * and the wellness and speed card is absent from both pages. With it on, the
     * insight and both cards are there, each labelled experimental.
     * The list and the widget rank through one computation, the widget passing only
     * the payload, the translator and the units, so the computation reads the switch.
     */

    /** The calendar card's body over a read that carries both experimental cards' inputs. */

    describe('the efficiency trend on the Insights list and the widget', () => {
      it('yields one efficiency insight with the experimental page empty, not labelled experimental', () => {
        useDebugStore.setState({ experimentalFeatures: {} });
        const { insights } = computeInsightsFromData(bundle(), tInsightsDataEfficiencyTrend, true);
        const shown = efficiencyInsights(insights) as { experimental?: boolean }[];
        expect(shown).toHaveLength(1);
        expect(shown[0].experimental).toBeUndefined();
      });
    });

    describe('the experimental cards on the section and route pages', () => {
      const props = calendarProps();

      afterEach(() => {
        useDebugStore.setState({ experimentalFeatures: {} });
      });

      it('draws the efficiency card on a route with the experimental page empty, unlabelled', async () => {
        useDebugStore.setState({ experimentalFeatures: {} });
        const screen = await render(<CalendarBody {...props} subject="route" />);
        expect(screen.getByTestId('section-efficiency-card')).toBeTruthy();
        expect(screen.queryByTestId('section-efficiency-experimental')).toBeNull();
      });

      it('leaves the efficiency card to the section card, not its calendar', async () => {
        useDebugStore.setState({ experimentalFeatures: {} });
        const screen = await render(<CalendarBody {...props} subject="section" />);
        expect(screen.queryByTestId('section-efficiency-card')).toBeNull();
      });

      it.each(['section', 'route'] as const)(
        'draws no wellness and speed card on the %s page without the switch',
        async (subject) => {
          useDebugStore.setState({ experimentalFeatures: {} });
          const screen = await render(<CalendarBody {...props} subject={subject} />);
          expect(screen.queryByTestId('section-correlation-card')).toBeNull();
        }
      );
    });
  });
});
