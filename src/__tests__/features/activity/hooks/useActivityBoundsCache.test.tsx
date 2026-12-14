import { renderHook, act, waitFor } from '@testing-library/react-native';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { useActivityBoundsCache } from '@/features/activity/hooks/useActivityBoundsCache';
import { atUtcOffsetAsync } from '@/__tests__/__shared__/fixedOffsetDate';
import * as FileSystem from 'expo-file-system/legacy';
import { clearBoundsCache } from '@/shared/storage/libraryWipe';
import type { DerivedClearResult } from '@/shared/native/engineClears';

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

let mockLocale = 'en-GB';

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

function setEngineCount(count: number) {
  mockEngineUseActivityBoundsCache.getActivityCount.mockReturnValue(count);
  mockEngineUseActivityBoundsCache.getStats.mockReturnValue({
    activityCount: count,
    oldestDate: null,
    newestDate: null,
  });
}

const mockEngineActivityBoundsCacheOneRead = {
  getStats: jest.fn(),
  getActivityCount: jest.fn(),
  subscribe: jest.fn((_event: string, _callback: () => void) => () => {}),
  initWithPath: jest.fn(() => true),
};

function activitiesSubscriber(): () => void {
  const call = mockEngineActivityBoundsCacheOneRead.subscribe.mock.calls.find(
    ([event]) => event === 'activities'
  );
  if (!call) throw new Error('the hook never subscribed to activities');
  return call[1];
}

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

const mockCopyAsync = FileSystem.copyAsync as jest.Mock;

const mockDeleteAsync = FileSystem.deleteAsync as jest.Mock;

async function clear(): Promise<boolean> {
  const { result } = await renderHook(() => useActivityBoundsCache());
  let cleared = false;
  await act(async () => {
    cleared = await result.current.clearCache();
  });
  return cleared;
}

afterAll(settleVariants);

describe('useActivityBoundsCache', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/i18n', 0);
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/native/engine', 3);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/features/stats/hooks/useSeasonBests', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
    useVariant('expo-file-system/legacy', 1);
    useVariant('@/shared/storage/libraryWipe', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@tanstack/react-query', 1);
    useVariant('@/shared/app/SyncDateRangeStore', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
  });

  describe('activityBoundsCacheClear', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 3);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the cache panel's activity count is read from the engine, and the
     * clear resets that display by hand.
     *
     * Expected behaviour: what the panel shows after a clear is what the engine
     * says, so a clear that half-failed shows what actually survived rather than a
     * zero the code asserted.
     */

    describe('the cache panel count after a clear', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        mockEngineUseActivityBoundsCache.subscribe.mockReturnValue(() => {});
        mockEngineUseActivityBoundsCache.initWithPath.mockReturnValue(true);
        mockEngineUseActivityBoundsCache.writeClearSnapshot.mockResolvedValue(undefined);
      });

      it('reports what the engine says once the clear has emptied it', async () => {
        setEngineCount(412);
        const { result } = await renderHook(() => useActivityBoundsCache());
        await waitFor(() => expect(result.current.cacheStats.totalActivities).toBe(412));

        setEngineCount(0);
        await act(async () => {
          await result.current.clearCache();
        });

        await waitFor(() => expect(result.current.cacheStats.totalActivities).toBe(0));
      });

      it('never shows a zero the engine did not report', async () => {
        // A clear the engine refused leaves everything in place. Every rendered
        // count is recorded, because a zero that is corrected on the next render
        // is still a zero the user saw.
        setEngineCount(412);
        const seen: number[] = [];
        const { result } = await renderHook(() => {
          const hook = useActivityBoundsCache();
          seen.push(hook.cacheStats.totalActivities);
          return hook;
        });
        await waitFor(() => expect(result.current.cacheStats.totalActivities).toBe(412));

        const before = seen.length;
        await act(async () => {
          await result.current.clearCache();
        });
        await waitFor(() => expect(result.current.cacheStats.totalActivities).toBe(412));

        expect(seen.slice(before)).not.toContain(0);
      });
    });

    /**
     * The bounds pass moved into the engine, which owns activity storage and the
     * spatial index. What was left behind was a `progress` value with no setter,
     * frozen at idle since the restructure, and an `isSyncing` derived from it that
     * no caller read. Four surfaces branched on the two and none of those branches
     * could ever be taken.
     */

    describe('the bounds sync progress that no longer exists', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        setEngineCount(0);
        mockEngineUseActivityBoundsCache.subscribe.mockReturnValue(() => {});
      });

      vaultIt('is not offered by the hook', async () => {
        const { result } = await renderHook(() => useActivityBoundsCache());

        expect(result.current).not.toHaveProperty('progress');
      });

      vaultIt('is not offered as a cache statistic either', async () => {
        const { result } = await renderHook(() => useActivityBoundsCache());

        expect(result.current.cacheStats).not.toHaveProperty('isSyncing');
      });
    });
  });

  describe('activityBoundsCacheOneRead', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 4);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: an `activities` event fires while a sync write still holds the
     * engine's write lock, and the Cache & Storage screen is open.
     *
     * Expected behaviour: the screen waits on that lock once, not twice.
     * `getStats` already carries the activity count beside the date range
     * (`persistence/mod.rs` `stats()`), so a separate `getActivityCount` is a
     * second wait for a number the first call brought back.
     */

    /** The subscriber the hook registered for the `activities` channel. */

    beforeEach(() => {
      jest.clearAllMocks();
      mockEngineActivityBoundsCacheOneRead.subscribe.mockReturnValue(() => {});
      mockEngineActivityBoundsCacheOneRead.initWithPath.mockReturnValue(true);
      mockEngineActivityBoundsCacheOneRead.getStats.mockReturnValue({
        activityCount: 490,
        oldestDate: 1_700_000_000n,
        newestDate: 1_760_000_000n,
      });
      mockEngineActivityBoundsCacheOneRead.getActivityCount.mockReturnValue(490);
    });

    describe('useActivityBoundsCache', () => {
      vaultIt('takes the write lock once at mount, not twice', async () => {
        await renderHook(() => useActivityBoundsCache());

        await waitFor(() =>
          expect(mockEngineActivityBoundsCacheOneRead.getStats).toHaveBeenCalled()
        );
        expect(mockEngineActivityBoundsCacheOneRead.getActivityCount).not.toHaveBeenCalled();
      });

      vaultIt('takes it once more per activities event, not twice', async () => {
        const { result } = await renderHook(() => useActivityBoundsCache());
        await waitFor(() =>
          expect(mockEngineActivityBoundsCacheOneRead.getStats).toHaveBeenCalled()
        );
        const notify = activitiesSubscriber();
        jest.clearAllMocks();

        mockEngineActivityBoundsCacheOneRead.getStats.mockReturnValue({
          activityCount: 491,
          oldestDate: 1_700_000_000n,
          newestDate: 1_760_000_000n,
        });
        await act(() => notify());

        expect(mockEngineActivityBoundsCacheOneRead.getStats).toHaveBeenCalledTimes(1);
        expect(mockEngineActivityBoundsCacheOneRead.getActivityCount).not.toHaveBeenCalled();
        await waitFor(() => expect(result.current.cacheStats.totalActivities).toBe(491));
      });

      it('still takes the count from the stats it read', async () => {
        const { result } = await renderHook(() => useActivityBoundsCache());

        await waitFor(() => expect(result.current.cacheStats.totalActivities).toBe(490));
      });
    });

    /**
     * Scenario: the engine stamps each activity date as the athlete's wall clock read as UTC, and
     * the stored range is shown in Settings.
     *
     * Expected behaviour: each edge of the range reads the day the engine stamped, in a zone west
     * of Greenwich and in one east of it, so the range ends and starts on the athlete's own days.
     */

    describe('useActivityBoundsCache stored range edges', () => {
      async function rangeAt(offsetHours: number, oldestDate: number, newestDate: number) {
        mockEngineActivityBoundsCacheOneRead.getStats.mockReturnValue({
          activityCount: 2,
          oldestDate,
          newestDate,
        });
        return atUtcOffsetAsync(offsetHours, async () => {
          const { result } = renderHook(() => useActivityBoundsCache());
          await waitFor(() => expect(result.current.cacheStats.totalActivities).toBe(2));
          const { oldestDate, newestDate } = result.current.cacheStats;
          return { oldest: oldestDate, newest: newestDate };
        });
      }

      it('reads the newest ride at 02:00 on 5 Nov as 5 Nov west of Greenwich', async () => {
        const newest = Date.UTC(2026, 10, 5, 2, 0, 0) / 1000;
        const oldest = Date.UTC(2026, 0, 3, 7, 0, 0) / 1000;

        await expect(rangeAt(-8, oldest, newest)).resolves.toEqual({
          oldest: '2026-01-03',
          newest: '2026-11-05',
        });
      });

      it('reads an evening oldest ride as its own day east of Greenwich', async () => {
        const oldest = Date.UTC(2026, 0, 3, 20, 0, 0) / 1000;
        const newest = Date.UTC(2026, 10, 5, 15, 0, 0) / 1000;

        await expect(rangeAt(10, oldest, newest)).resolves.toEqual({
          oldest: '2026-01-03',
          newest: '2026-11-05',
        });
      });
    });
  });

  describe('clearCacheDerived', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 5);
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the athlete taps "clear cache", which until now closed the engine
     * and reopened the same file, deleting nothing from the database.
     * Expected behaviour: the derived catalogue and the re-fetchable activities go
     * through the engine's own clear, the athlete's own sections stay, a rollback
     * copy stands beside the database while it happens, and a re-cut is asked for
     * once it is done.
     */

    describe('clearing the cache', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        mockEngineOpen = true;
        mockEngineClearCacheDerived.subscribe.mockReturnValue(() => {});
        mockEngineClearCacheDerived.initWithPath.mockReturnValue(true);
        mockEngineClearCacheDerived.writeClearSnapshot.mockResolvedValue(undefined);
        mockEngineClearCacheDerived.runClearDerived.mockResolvedValue({
          sectionsRemoved: 12,
          activitiesRemoved: 300,
          activitiesKept: 4,
        });
      });

      it('empties the derived data through the engine rather than reopening the file', async () => {
        await clear();

        expect(mockEngineClearCacheDerived.runClearDerived).toHaveBeenCalledTimes(1);
        expect(mockEngineClearCacheDerived.destroyEngine).not.toHaveBeenCalled();
      });

      it('takes a rollback copy before the clear and drops it once it succeeds', async () => {
        await clear();

        expect(mockEngineClearCacheDerived.writeClearSnapshot).toHaveBeenCalledWith(
          '/data/routes.db.clear-bak'
        );
        const backupOrder =
          mockEngineClearCacheDerived.writeClearSnapshot.mock.invocationCallOrder[0];
        const clearOrder = mockEngineClearCacheDerived.runClearDerived.mock.invocationCallOrder[0];
        expect(backupOrder).toBeLessThan(clearOrder);
        expect(mockDeleteAsync).toHaveBeenCalledWith('file:///data/routes.db.clear-bak', {
          idempotent: true,
        });
      });

      it('puts the snapshot back when the clear throws', async () => {
        mockEngineClearCacheDerived.runClearDerived.mockRejectedValue(
          new Error('database is locked')
        );

        await expect(clear()).rejects.toThrow('database is locked');

        expect(mockCopyAsync).toHaveBeenCalledWith({
          from: 'file:///data/routes.db.clear-bak',
          to: 'file:///data/routes.db',
        });
        expect(mockEngineClearCacheDerived.initWithPath).toHaveBeenCalledWith('/data/routes.db');
      });

      it('fails as not open, and wipes no files, when there is no engine to clear', async () => {
        mockEngineOpen = false;

        await expect(clear()).rejects.toMatchObject({ tag: 'NotInitialized' });

        expect(mockEngineClearCacheDerived.runClearDerived).not.toHaveBeenCalled();
        expect(clearBoundsCache).not.toHaveBeenCalled();
      });

      it('asks for a re-cut once the clear has landed', async () => {
        await clear();

        expect(mockEngineClearCacheDerived.forceRedetectSections).toHaveBeenCalledTimes(1);
        expect(
          mockEngineClearCacheDerived.forceRedetectSections.mock.invocationCallOrder[0]
        ).toBeGreaterThan(mockEngineClearCacheDerived.runClearDerived.mock.invocationCallOrder[0]);
      });

      it('never re-cuts over a database it could not clear', async () => {
        mockEngineClearCacheDerived.runClearDerived.mockRejectedValue(
          new Error('database is locked')
        );

        await expect(clear()).rejects.toThrow();

        expect(mockEngineClearCacheDerived.forceRedetectSections).not.toHaveBeenCalled();
      });

      /** Clear while the wipe outlives the 60 s wait, and hand back its settle hooks. */
      async function clearPastTheWait() {
        jest.useFakeTimers({ doNotFake: ['nextTick'] });
        let land: (removed: DerivedClearResult) => void = () => {};
        let fail: (error: Error) => void = () => {};
        mockEngineClearCacheDerived.runClearDerived.mockReturnValue(
          new Promise<DerivedClearResult>((resolve, reject) => {
            land = resolve;
            fail = reject;
          })
        );

        const { result } = await renderHook(() => useActivityBoundsCache());
        let cleared: boolean | undefined;
        const running = act(async () => {
          cleared = await result.current.clearCache();
        });
        await act(async () => {
          await jest.advanceTimersByTimeAsync(70_000);
        });
        await running;
        jest.useRealTimers();
        pendingLands.push(land);
        return { cleared, land, fail };
      }

      /** Wipes left running by a test, landed so the next test starts with none in flight. */
      const pendingLands: ((removed: DerivedClearResult) => void)[] = [];
      afterEach(async () => {
        for (const land of pendingLands.splice(0)) {
          land({ sectionsRemoved: 0, activitiesRemoved: 0, activitiesKept: 0 });
        }
        await act(async () => {
          await new Promise(process.nextTick);
        });
      });

      it('refuses a second clear while the first wipe is still running, touching nothing', async () => {
        await clearPastTheWait();
        mockEngineClearCacheDerived.writeClearSnapshot.mockClear();
        mockEngineClearCacheDerived.destroyEngine.mockClear();
        mockCopyAsync.mockClear();
        mockEngineClearCacheDerived.runClearDerived.mockRejectedValue(
          new Error('A clear is already running')
        );

        const second = await clear();

        expect(second).toBe(false);
        expect(mockEngineClearCacheDerived.writeClearSnapshot).not.toHaveBeenCalled();
        expect(mockEngineClearCacheDerived.runClearDerived).toHaveBeenCalledTimes(1);
        expect(mockEngineClearCacheDerived.destroyEngine).not.toHaveBeenCalled();
        expect(mockCopyAsync).not.toHaveBeenCalled();
      });

      it('clears again once the wipe that outlived the wait has landed', async () => {
        const { land } = await clearPastTheWait();
        land({ sectionsRemoved: 1, activitiesRemoved: 1, activitiesKept: 1 });
        await act(async () => {
          await new Promise(process.nextTick);
        });
        mockEngineClearCacheDerived.runClearDerived.mockResolvedValue({
          sectionsRemoved: 0,
          activitiesRemoved: 0,
          activitiesKept: 0,
        });

        expect(await clear()).toBe(true);
      });

      it('says the wipe is still running when it outlives the wait', async () => {
        const { cleared } = await clearPastTheWait();

        expect(cleared).toBe(false);
        expect(mockEngineClearCacheDerived.forceRedetectSections).not.toHaveBeenCalled();
      });

      it('re-cuts once when a wipe that outlived the wait lands afterwards', async () => {
        const { land } = await clearPastTheWait();

        land({ sectionsRemoved: 12, activitiesRemoved: 300, activitiesKept: 4 });
        await act(async () => {
          await new Promise(process.nextTick);
        });

        expect(mockEngineClearCacheDerived.forceRedetectSections).toHaveBeenCalledTimes(1);
      });

      it('re-cuts nothing when a wipe that outlived the wait then fails', async () => {
        const { fail } = await clearPastTheWait();

        fail(new Error('database is locked'));
        await act(async () => {
          await new Promise(process.nextTick);
        });

        expect(mockEngineClearCacheDerived.forceRedetectSections).not.toHaveBeenCalled();
      });

      it('answers true when the wipe landed inside the wait', async () => {
        expect(await clear()).toBe(true);
      });

      it('clears nothing when the rollback copy cannot be taken', async () => {
        mockEngineClearCacheDerived.writeClearSnapshot.mockRejectedValue(
          new Error('Backup failed: disk full')
        );

        await expect(clear()).rejects.toThrow();

        expect(mockEngineClearCacheDerived.runClearDerived).not.toHaveBeenCalled();
      });
    });
  });
});
