import { renderHook } from '@testing-library/react-native';
import { useSectionChartData } from '@/features/routes/hooks/useSectionChartData';
import { useSectionChartDataEnriched } from '@/features/routes/hooks/useSectionChartDataEnriched';
import { FfiOffScale, type FfiSectionChartData, type FfiSectionChartPoint } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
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

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}),
    ],
    1
  )
);

function attempt(
  activityId: string,
  overrides: Partial<FfiSectionChartPoint> = {}
): FfiSectionChartPoint {
  return {
    lapId: activityId,
    activityId,
    activityName: activityId,
    activityDate: 1_790_000_000,
    speed: 6,
    sectionTime: 1500,
    sectionDistance: 9000,
    direction: 'same',
    isBest: false,
    outsideDistanceBand: false,
    matchPercentage: 96,
    offScale: FfiOffScale.None,
    estimated: false,
    ...overrides,
  };
}

function chart(points: FfiSectionChartPoint[]): FfiSectionChartData {
  return {
    points,
    minSpeed: 5,
    maxSpeed: 7,
    hasReverseRuns: false,
    bestTimeEstimated: false,
    bestTimeIsRecord: false,
    totalActivities: points.length,
  };
}

const lockFailed = { tag: 'Database', inner: { msg: 'poisoned' } };

const engine = {
  subscribe: () => () => undefined,
  getSectionChartData: jest.fn(() => {
    throw lockFailed;
  }),
};

afterAll(settleVariants);

describe('routeChartPoints', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the route performance read returns attempts in the section chart's
   * shape, one of them outside the band around the route's usual distance and
   * each carrying how much of the route it matched.
   *
   * Expected behaviour: the chart points carry the band flag, the match and the
   * engine's record stamp as read, counted and excluded alike, so the scatter's
   * band styling and match tooltip come from the engine.
   */

  describe('route attempts on the chart', () => {
    it('carries the band flag, the match and the record stamp of each counted attempt', async () => {
      const { result } = await renderHook(() =>
        useSectionChartData({
          preComputedChart: chart([
            attempt('dune-loop-1', { isBest: true, matchPercentage: 99 }),
            attempt('dune-loop-detour', { outsideDistanceBand: true, matchPercentage: 71 }),
          ]),
        })
      );

      expect(
        result.current.chartData.map((p) => [
          p.activityId,
          p.isBest,
          p.outsideDistanceBand,
          p.matchPercentage,
        ])
      ).toEqual([
        ['dune-loop-1', true, false, 99],
        ['dune-loop-detour', false, true, 71],
      ]);
    });

    vaultIt('leaves the match absent for a section lap, which has none', async () => {
      const lap = attempt('ridge-climb');
      delete lap.matchPercentage;
      const { result } = await renderHook(() =>
        useSectionChartData({ preComputedChart: chart([lap]) })
      );

      expect(result.current.chartData[0].matchPercentage).toBeUndefined();
      expect(result.current.chartData[0].outsideDistanceBand).toBe(false);
    });

    it('carries the band flag and the match onto a shown excluded attempt', async () => {
      const { result } = await renderHook(() =>
        useSectionChartDataEnriched({
          chartData: [],
          showExcluded: true,
          excludedPoints: [
            attempt('dune-loop-shortcut', { outsideDistanceBand: true, matchPercentage: 64 }),
          ],
          preComputedCalendarSummary: null,
          bestForwardRecord: null,
          bestReverseRecord: null,
        })
      );

      expect(result.current.combinedChartData).toEqual([
        expect.objectContaining({
          activityId: 'dune-loop-shortcut',
          isExcluded: true,
          outsideDistanceBand: true,
          matchPercentage: 64,
        }),
      ]);
    });
  });

  describe('pace text on the chart points', () => {
    const speedPace = { metricText: '2:46', imperialText: '4:27' };

    it('carries the engine text of each counted and each excluded attempt', async () => {
      const counted = await renderHook(() =>
        useSectionChartData({ preComputedChart: chart([attempt('timed', { speedPace })]) })
      );
      expect(counted.result.current.chartData[0].speedPace).toEqual(speedPace);

      const excluded = await renderHook(() =>
        useSectionChartDataEnriched({
          chartData: [],
          showExcluded: true,
          excludedPoints: [attempt('left-out', { speedPace })],
          preComputedCalendarSummary: null,
          bestForwardRecord: null,
          bestReverseRecord: null,
        })
      );
      expect(excluded.result.current.combinedChartData[0]).toEqual(
        expect.objectContaining({ speedPace })
      );
    });

    it('leaves the text absent for a sport read as a speed', async () => {
      const { result } = await renderHook(() =>
        useSectionChartData({ preComputedChart: chart([attempt('ride')]) })
      );
      expect(result.current.chartData[0].speedPace).toBeUndefined();
    });
  });

  describe('estimated section passes', () => {
    it('carries the engine flag onto each chart point as read', async () => {
      const { result } = await renderHook(() =>
        useSectionChartData({
          preComputedChart: chart([
            attempt('projected', { estimated: true }),
            attempt('gated', { estimated: false }),
          ]),
        })
      );
      expect(result.current.chartData.map((p) => [p.activityId, p.estimated])).toEqual([
        ['projected', true],
        ['gated', false],
      ]);
    });
  });

  describe('section attempts on the chart', () => {
    it("carries each activity's lap count from the same read, and one for an activity it does not name", async () => {
      const { result } = await renderHook(() =>
        useSectionChartData({
          preComputedChart: chart([attempt('harbour-laps'), attempt('harbour-once')]),
          lapCounts: new Map([['harbour-laps', 3]]),
        })
      );

      expect(result.current.chartData.map((p) => [p.activityId, p.lapCount])).toEqual([
        ['harbour-laps', 3],
        ['harbour-once', 1],
      ]);
    });
  });
});

vaultDescribe('sectionAndRouteReadFailure', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: the section chart hook is rendered with no chart payload while the
   * engine's chart read throws.
   *
   * Expected behaviour: the hook reads nothing itself and draws an empty chart,
   * since the screen read supplies the payload.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    (getEngine as jest.Mock).mockReturnValue(engine);
  });

  describe('useSectionChartData', () => {
    const params = {
      sectionTimeRange: '3m' as never,
      preComputedChart: null,
    };

    it('never reads the engine for a chart; the screen read supplies it', async () => {
      const omitted = { ...params } as Partial<typeof params>;
      delete omitted.preComputedChart;
      const { result } = await renderHook(() => useSectionChartData(omitted as typeof params));

      expect(result.current.chartData).toEqual([]);
      expect(engine.getSectionChartData).not.toHaveBeenCalled();
    });
  });
});
