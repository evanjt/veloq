import { renderHook } from '@testing-library/react-native';
import { useActivityStats } from '@/features/activity/components/stats/useActivityStats';
import { i18n } from '@/i18n';
import {
  ActivityRecord,
  FfiMaxHrSource,
  ActivityRecord as ActivityRecordActivityStatsUnitsAndMaxHR,
} from 'veloqrs';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { useActivitySummary } from '@/features/recording/hooks/useActivitySummary';
import { pausedSecondsBetween } from '@/features/recording/lib/pausedTime';
import type { RecordingStreams } from '@/features/recording/types';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ i18n: { language: 'en-AU' }, t: (key: string) => key }),
    }),
  ])
);

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => jest.requireActual('@/i18n'),
    () => ({
      ...jest.requireActual('@/i18n'),
      getCurrentLanguage: () => mockLocale,
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockGetEngine(),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineUseActivityBoundsCache,
      getRouteDbPath: () => '/tmp/routes.db',
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineActivityBoundsCacheOneRead,
      getRouteDbPath: () => '/tmp/routes.db',
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => (mockEngineOpen ? mockEngineClearCacheDerived : null),
      getRouteDbPath: () => '/data/routes.db',
    }),
  ])
);

jest.mock('@/features/wellness', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/wellness', [
    () => jest.requireActual('@/features/wellness'),
    () => ({
      useWellness: () => ({ data: [], isLoading: false }),
      useWellnessCoverage: () => require('veloqrs').RangeCoverage.Loaded,
      timeRangeToDays: () => 30,
    }),
  ])
);

jest.mock('@/features/activity/hooks', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity/hooks', [
    () => jest.requireActual('@/features/activity/hooks'),
    () => ({
      // A screen that reads the streams again would split these to 50%.
      useActivityStreams: () => ({ data: mockDescentStreams, isLoading: false }),
    }),
  ])
);

jest.mock('@/shared/native/useRangeCoverage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useRangeCoverage', [
    () => jest.requireActual('@/shared/native/useRangeCoverage'),
    () => ({
      useRangeCoverage: () => require('veloqrs').RangeCoverage.Loaded,
    }),
  ])
);

jest.mock('@/features/fitness/hooks/useZoneDistribution', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/fitness/hooks/useZoneDistribution',
    [
      () => jest.requireActual('@/features/fitness/hooks/useZoneDistribution'),
      () => ({
        useZoneDistribution: () => ({ data: undefined }),
      }),
    ]
  )
);

jest.mock('@/features/stats/hooks/usePaceCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats/hooks/usePaceCurve', [
    () => jest.requireActual('@/features/stats/hooks/usePaceCurve'),
    () => ({
      usePaceCurve: () => ({ data: undefined }),
    }),
  ])
);

jest.mock('@/features/stats/hooks/useSeasonBests', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/useSeasonBests',
    [
      () => jest.requireActual('@/features/stats/hooks/useSeasonBests'),
      () => ({
        useSeasonBests: () => ({ efforts: [], isLoading: false, headerSummary: undefined }),
      }),
    ]
  )
);

let mockOrigin = { intervals: true, garmin: false };

jest.mock('@/shared/app/source/useLibraryOrigin', () => ({
  ...jest.requireActual('@/shared/app/source/useLibraryOrigin'),
  useLibraryOrigin: () => mockOrigin,
}));

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('@/features/home/hooks/useTodayWorkout', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home/hooks/useTodayWorkout',
    [
      () => jest.requireActual('@/features/home/hooks/useTodayWorkout'),
      () => ({
        useTodayWorkout: () => ({ todayWorkout: null, tomorrowWorkout: null, isLoading: false }),
      }),
    ]
  )
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system/legacy',
    [
      () => jest.requireActual('expo-file-system/legacy'),
      () => ({
        ...jest.requireActual('expo-file-system/legacy'),
        copyAsync: jest.fn().mockResolvedValue(undefined),
        deleteAsync: jest.fn().mockResolvedValue(undefined),
        getInfoAsync: jest.fn().mockResolvedValue({ exists: true }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage/libraryWipe', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage/libraryWipe',
    [
      () => jest.requireActual('@/shared/storage/libraryWipe'),
      () => ({
        clearBoundsCache: jest.fn(async () => {}),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
      () => ({
        isHeatmapEnabled: () => false,
      }),
    ],
    1
  )
);

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@tanstack/react-query',
    [
      () => jest.requireActual('@tanstack/react-query'),
      () => ({
        ...jest.requireActual('@tanstack/react-query'),
        useQueryClient: () => ({ refetchQueries: jest.fn(async () => {}) }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/SyncDateRangeStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/SyncDateRangeStore',
    [
      () => jest.requireActual('@/shared/app/SyncDateRangeStore'),
      () => ({
        useSyncDateRange: (selector: (s: unknown) => unknown) =>
          selector({ expandRange: jest.fn() }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/useSyncStatus',
    [
      () => jest.requireActual('@/shared/native/useSyncStatus'),
      () => ({ useLastSyncSuccessAt: () => null }),
    ],
    1
  )
);

const activity = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
});

const settings = { isMetric: true, maxHR: 185, maxHrSource: FfiMaxHrSource.SportSettings };

let mockLocale = 'en-GB';

async function stat(
  activity: ActivityRecordActivityStatsUnitsAndMaxHR,
  title: string,
  options: { isMetric?: boolean; maxHR?: number; maxHrSource?: FfiMaxHrSource }
) {
  const isMetric = options.isMetric ?? true;
  const { maxHR } = options;
  const maxHrSource = options.maxHrSource ?? FfiMaxHrSource.SportSettings;
  const { result } = await renderHook(() =>
    useActivityStats({ activity, isMetric, maxHR, maxHrSource })
  );
  return result.current.stats.find((s) => s.title === title);
}

const HALF = 60;

const mockDescentStreams = {
  watts: [...Array(HALF).fill(200), ...Array(HALF / 2).fill(200), ...Array(HALF / 2).fill(0)],
  heartrate: Array(HALF * 2).fill(140),
};

let mockSources: { days: number; source?: unknown }[] = [];

const mockEngine = {
  subscribe: () => () => undefined,
  getDailyActivityLoads: () => [],
  getFitnessScreenData: jest.fn(() => ({
    ftpTrend: { sampleCount: 0, history: [], changes: [] },
    ftpTrendCoverage: require('veloqrs').RangeCoverage.Loaded,
    thresholdPaces: [],
    runPaceTrend: { sampleCount: 0, history: [] },
    swimPaceTrend: { sampleCount: 0, history: [] },
    sportMix: { rides: 1, runs: 0, swims: 0 },
    fitnessDays: 42,
    fatigueDays: 7,
    decouplingSources: mockSources,
    loadDots: [],
    ...require('@/__tests__/__shared__/fitnessScreenRead').noCalendarParts(),
  })),
};

const mockGetEngine = jest.fn();

const mockEngineUseActivityBoundsCache = {
  getStats: jest.fn(),
  getActivityCount: jest.fn(),
  subscribe: jest.fn(() => () => {}),
  destroyEngine: jest.fn(),
  initWithPath: jest.fn(() => true),
  enableHeatmapTiles: jest.fn(),
  runClearDerived: jest.fn(() =>
    Promise.resolve({ sectionsRemoved: 0, activitiesRemoved: 0, activitiesKept: 0 })
  ),
  forceRedetectSections: jest.fn(() => true),
  writeClearSnapshot: jest.fn(() => Promise.resolve()),
};

const mockEngineActivityBoundsCacheOneRead = {
  getStats: jest.fn(),
  getActivityCount: jest.fn(),
  subscribe: jest.fn((_event: string, _callback: () => void) => () => {}),
  initWithPath: jest.fn(() => true),
};

const mockEngineClearCacheDerived = {
  getStats: jest.fn(() => ({ activityCount: 0, oldestDate: null, newestDate: null })),
  getActivityCount: jest.fn(() => 0),
  subscribe: jest.fn(() => () => {}),
  destroyEngine: jest.fn(),
  initWithPath: jest.fn(() => true),
  enableHeatmapTiles: jest.fn(),
  runClearDerived: jest.fn(() =>
    Promise.resolve({ sectionsRemoved: 12, activitiesRemoved: 300, activitiesKept: 4 })
  ),
  forceRedetectSections: jest.fn(() => true),
  writeClearSnapshot: jest.fn(() => Promise.resolve()),
};

let mockEngineOpen = true;

const START = 1_700_000_000_000;

function streamsWithPause(): RecordingStreams {
  const time = [0, 10, 610, 620];
  return {
    time,
    latlng: time.map((_, i) => [1 + i * 0.001, 2] as [number, number]),
    altitude: time.map(() => 0),
    heartrate: time.map(() => 0),
    power: time.map(() => 0),
    cadence: time.map(() => 0),
    speed: time.map(() => 0),
    distance: [0, 100, 200, 300],
  };
}

const PAUSES = [{ start: 10, end: 610 }];

async function summaryFor(overrides: Partial<Parameters<typeof useActivitySummary>[0]> = {}) {
  const streams = streamsWithPause();
  const { result } = await renderHook(() =>
    useActivitySummary({
      streams,
      startTime: START,
      stopTime: START + 620_000,
      pausedDuration: 600_000,
      pauseIntervals: PAUSES,
      trimStart: 0,
      trimEnd: streams.time.length - 1,
      canTrim: true,
      isManual: false,
      params: {},
      ...overrides,
    })
  );
  return result.current;
}

afterAll(settleVariants);

describe('useActivitySummary', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/i18n', 0);
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/features/stats/hooks/useSeasonBests', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/shared/storage/libraryWipe', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@tanstack/react-query', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
  });

  /** Four points at 0, 10, 610 and 620 s, with a 600 s pause between 10 and 610. */

  /**
   * Scenario: a GPS recording paused mid-ride is reviewed and saved.
   *
   * Expected behaviour: the summary duration is moving time, so it matches the
   * timer time the FIT writer records and the duration intervals.icu reports.
   */

  describe('useActivitySummary', () => {
    describe('pausedSecondsBetween', () => {
      it('counts only the overlap with the window', () => {
        expect(pausedSecondsBetween(PAUSES, 0, 620)).toBe(600);
        expect(pausedSecondsBetween(PAUSES, 300, 620)).toBe(310);
        expect(pausedSecondsBetween(PAUSES, 610, 620)).toBe(0);
        expect(pausedSecondsBetween(PAUSES, 620, 620)).toBe(0);
      });
    });

    describe('useActivitySummary trim start', () => {
      it('names the store index the saved streams begin at', async () => {
        const trimmed = await summaryFor({ trimStart: 2, trimEnd: 3 });
        expect(trimmed.trimStartIndex).toBe(2);
        expect(trimmed.getTrimmedStreams().time[0]).toBe(streamsWithPause().time[2]);
      });

      it('starts at the first sample when the recording cannot be trimmed', async () => {
        expect(
          (await summaryFor({ trimStart: 2, trimEnd: 3, canTrim: false })).trimStartIndex
        ).toBe(0);
      });
    });

    describe('useActivitySummary duration', () => {
      it('excludes paused time from the whole recording', async () => {
        const { summary } = await summaryFor();
        expect(summary.duration).toBe(20);
        expect(summary.avgSpeed).toBeCloseTo(300 / 20);
      });

      it('keeps the pauses in the elapsed time of the whole recording', async () => {
        expect((await summaryFor()).summary.elapsed).toBe(620);
        expect((await summaryFor({ canTrim: false })).summary.elapsed).toBe(620);
      });

      it('excludes only the pause inside a trimmed window', async () => {
        const { summary, pausedSecondsInWindow } = await summaryFor({
          trimStart: 1,
          trimEnd: 3,
        });
        expect(pausedSecondsInWindow).toBe(600);
        expect(summary.duration).toBe(10);
        expect(summary.elapsed).toBe(610);
      });

      it('reports no paused time for a window after the pause', async () => {
        const { summary, pausedSecondsInWindow } = await summaryFor({
          trimStart: 2,
          trimEnd: 3,
        });
        expect(pausedSecondsInWindow).toBe(0);
        expect(summary.duration).toBe(10);
        expect(summary.elapsed).toBe(10);
      });

      it('takes the typed duration as the elapsed time of a manual entry', async () => {
        const { summary } = await summaryFor({
          isManual: true,
          params: { durationSeconds: '2700' },
        });
        expect(summary.duration).toBe(2700);
        expect(summary.elapsed).toBe(2700);
      });
    });

    /**
     * Scenario: the review's trim handles move over a recording.
     *
     * Expected behaviour: the window's gain and averages are the engine's
     * summary of the samples the window holds, read from one handle built for
     * the recording, and the distance is the window's own.
     */
    describe('useActivitySummary over a trimmed window', () => {
      const RICH: RecordingStreams = {
        time: [0, 10, 20, 30, 40, 50],
        latlng: [0, 1, 2, 3, 4, 5].map((i) => [1 + i * 0.001, 2] as [number, number]),
        altitude: [100, 112, 108, 130, 129, 140],
        heartrate: [0, 140, 152, 0, 168, 160],
        power: [null, 200, 0, 250, 260, null],
        cadence: [0, 0, 0, 0, 0, 0],
        speed: [0, 0, 0, 0, 0, 0],
        distance: [0, 100, 200, 300, 400, 500],
      };

      const engine = () => jest.requireMock<typeof import('veloqrs')>('veloqrs').recordings;

      afterEach(() => {
        jest
          .mocked(engine().recordingWindow)
          .mockClear()
          .mockImplementation(() => undefined);
        jest
          .mocked(engine().recordingWindowSummary)
          .mockClear()
          .mockImplementation(() => ({ elevationGain: 0 }));
      });

      async function richSummary(streams: RecordingStreams, trimStart: number, trimEnd: number) {
        const { result } = await renderHook(() =>
          useActivitySummary({
            streams,
            startTime: START,
            stopTime: START + 50_000,
            pausedDuration: 0,
            pauseIntervals: [],
            trimStart,
            trimEnd,
            canTrim: true,
            isManual: false,
            params: {},
          })
        );
        return result.current.summary;
      }

      it('reads the gain and averages of the window from the engine', async () => {
        const handle = { summary: jest.fn() };
        jest.mocked(engine().recordingWindow).mockImplementation(() => handle);
        jest.mocked(engine().recordingWindowSummary).mockImplementation(() => ({
          elevationGain: 37.5,
          avgHeartrate: 151,
          avgPower: 233,
          avgCadence: 88,
        }));

        const summary = await richSummary(RICH, 1, 4);

        expect(engine().recordingWindow).toHaveBeenCalledWith(
          expect.objectContaining({
            time: RICH.time,
            altitude: RICH.altitude,
            heartrate: RICH.heartrate,
            power: [undefined, 200, 0, 250, 260, undefined],
            latitude: [1, 1.001, 1.002, 1.003, 1.004, 1.005],
          })
        );
        expect(engine().recordingWindowSummary).toHaveBeenLastCalledWith(handle, 1, 4);
        expect(summary.elevationGain).toBe(37.5);
        expect(summary.avgHeartrate).toBe(151);
        expect(summary.avgPower).toBe(233);
        expect(summary.distance).toBe(300);
        expect(summary.hasGps).toBe(true);
      });

      vaultIt('reads no gain and no averages before the engine opens', async () => {
        const summary = await richSummary(RICH, 0, 5);
        expect(engine().recordingWindowSummary).not.toHaveBeenCalled();
        expect(summary.elevationGain).toBe(0);
        expect(summary.avgHeartrate).toBeNull();
        expect(summary.avgPower).toBeNull();
      });

      vaultIt('asks nothing of a recording with no samples', async () => {
        jest.mocked(engine().recordingWindow).mockImplementation(() => ({ summary: jest.fn() }));
        const empty: RecordingStreams = {
          time: [],
          latlng: [],
          altitude: [],
          heartrate: [],
          power: [],
          cadence: [],
          speed: [],
          distance: [],
        };
        const summary = await richSummary(empty, 0, 0);
        expect(engine().recordingWindowSummary).not.toHaveBeenCalled();
        expect(summary.elevationGain).toBe(0);
        expect(summary.avgHeartrate).toBeNull();
      });
    });

    /**
     * Scenario: the review screen previews a trim before saving.
     *
     * Expected behaviour: the delta is the amount removed, so it reads as a
     * positive distance and duration rather than one the formatters clamp to zero.
     */
    describe('useActivitySummary trim delta', () => {
      const N = 100;
      const LONG: RecordingStreams = {
        time: Array.from({ length: N }, (_, i) => i * 10),
        latlng: Array.from({ length: N }, (_, i) => [1 + i * 0.001, 2] as [number, number]),
        altitude: Array.from({ length: N }, () => 0),
        heartrate: Array.from({ length: N }, () => 0),
        power: Array.from({ length: N }, () => 0),
        cadence: Array.from({ length: N }, () => 0),
        speed: Array.from({ length: N }, () => 0),
        distance: Array.from({ length: N }, (_, i) => i * 50),
      };

      function deltaFor(trimStart: number, trimEnd: number) {
        const { result } = renderHook(() =>
          useActivitySummary({
            streams: LONG,
            startTime: START,
            stopTime: START + (N - 1) * 10_000,
            pausedDuration: 0,
            pauseIntervals: [],
            trimStart,
            trimEnd,
            canTrim: true,
            isManual: false,
            params: {},
          })
        );
        return result.current.trimDelta;
      }

      it('reports the removed start as positive amounts', () => {
        expect(deltaFor(10, 99)).toEqual({ distance: 500, duration: 100 });
      });

      it('adds the removed start and end together', () => {
        expect(deltaFor(10, 89)).toEqual({ distance: 1000, duration: 200 });
      });

      it('is absent when nothing is trimmed', () => {
        expect(deltaFor(0, N - 1)).toBeNull();
      });
    });
  });

  /**
   * Scenario: a ride with three GPS fixes is switched to an indoor sport and
   * four more samples are recorded, so the time streams are longer than latlng.
   *
   * Expected behaviour: the review window spans every time sample, so the
   * untrimmed window saves all seven samples and reports no trim.
   */

  describe('useActivitySummaryIndoorTail', () => {
    const START = 1_700_000_000_000;

    function mixedStreams(): RecordingStreams {
      const time = [0, 10, 20, 30, 40, 50, 60];
      return {
        time,
        latlng: [
          [1, 2],
          [1.001, 2],
          [1.002, 2],
        ],
        altitude: time.map(() => 0),
        heartrate: time.map(() => 120),
        power: time.map(() => 0),
        cadence: time.map(() => 0),
        speed: time.map(() => 0),
        distance: [0, 10, 20, 30, 40, 50, 60],
      };
    }

    async function summaryFor(trimStart: number, trimEnd: number) {
      const streams = mixedStreams();
      const { result } = await renderHook(() =>
        useActivitySummary({
          streams,
          startTime: START,
          stopTime: START + 60_000,
          pausedDuration: 0,
          pauseIntervals: [],
          trimStart,
          trimEnd,
          canTrim: true,
          isManual: false,
          params: {},
        })
      );
      return result.current;
    }

    describe('review window over a ride that gains indoor samples', () => {
      it('saves all seven samples and shows no trim for the full window', async () => {
        const out = await summaryFor(0, 6);
        expect(out.getTrimmedStreams().time).toHaveLength(7);
        expect(out.trimDelta).toBeNull();
      });

      it('reports a trim when only the GPS portion is kept', async () => {
        const out = await summaryFor(0, 2);
        expect(out.getTrimmedStreams().time).toHaveLength(3);
        expect(out.trimDelta).not.toBeNull();
      });
    });

    describe('the explanations of a library with no intervals.icu rows', () => {
      const loaded = { ...activity, trainingLoad: 96, intensity: 0.8 };

      afterEach(() => {
        mockOrigin = { intervals: true, garmin: false };
      });

      async function statTitled(title: string, record: ActivityRecord) {
        const { result } = await renderHook(() =>
          useActivityStats({ activity: record, ...settings })
        );
        return result.current.stats.find((s) => s.title === title);
      }

      it('explains training load as Veloq working it out, when the library has no intervals.icu rows', async () => {
        mockOrigin = { intervals: false, garmin: true };
        const stat = await statTitled(i18n.t('metrics.trainingLoad'), loaded);

        expect(stat?.explanation).toBe(i18n.t('activity.explanations.trainingLoadVeloq'));
      });

      it('keeps the intervals.icu explanation of training load when the library has an intervals.icu account', async () => {
        mockOrigin = { intervals: true, garmin: false };
        const stat = await statTitled(i18n.t('metrics.trainingLoad'), loaded);

        expect(stat?.explanation).toBe(i18n.t('activity.explanations.trainingLoad'));
      });
    });
  });
});
