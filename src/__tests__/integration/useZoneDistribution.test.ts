import { renderHook, act } from '@testing-library/react-native';
import { getEngine } from '@/shared/native/engine';
import {
  useZoneDistribution,
  buildZoneDistribution,
} from '@/features/fitness/hooks/useZoneDistribution';
import { useSectionDetail } from '@/shared/native/useSectionDetail';
import { useCacheDays } from '@/shared/app/useCacheDays';
import { useActivityCount } from '@/shared/native/useActivityCount';
import { useLibraryCoverage } from '@/shared/native/useLibraryCoverage';
import type { SportFamily } from '@/shared/activity/sportCategories';
import { FfiSportFamily, MapDistanceBand, maps, RangeCoverage, SyncState } from 'veloqrs';
import { useEngineSubscription } from '@/shared/native/useEngineSubscription';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { useDetailCoordinates } from '@/features/activity/hooks/useDetailCoordinates';
import {
  useRouteDetailPerformance,
  useSectionDetailPerformance,
} from '@/features/routes/hooks/useSectionDetailData';
import { useLedgerActivityNames } from '@/features/routes/hooks/useLedgerActivityNames';
import { NO_EVENT_DETAILS } from '@/shared/ledger/sectionLedger';
import { useStrengthTabState } from '@/features/strength/hooks/useStrengthScreenData';
import { useEngineMapActivities } from '@/features/maps/hooks/useEngineMapActivities';
import { ffiActivityDetailData } from '@/__tests__/__shared__/ffiActivityDetailData';

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  const over = stub.namespacesOver(() => require('@/shared/native/engine').getEngine());
  return stub.withOverrides({
    ...over,
    // The map screen read is fed through its namespace, the way the hook calls it.
    maps: { ...over.maps, getMapScreenData: jest.fn() },
    // One point per blob, read straight off the bytes, so two different
    // blobs decode to two different points and a re-read is visible.
    decodeCoords: (buf: ArrayBuffer) => {
      const bytes = new Uint8Array(buf);
      return bytes.length >= 2 ? [{ latitude: bytes[0], longitude: bytes[1] }] : [];
    },
  });
});

jest.mock('@/shared/app/SyncDateRangeStore', () => ({
  useSyncDateRange: (selector: (s: { oldest: string; newest: string }) => unknown) =>
    selector({ oldest: '2026-01-01', newest: '2026-01-10' }),
}));

jest.mock('@/shared/ffi/sectionConversions', () => ({
  convertNativeSectionToApp: (native: { id: string; name: string }) => ({
    ...native,
  }),
}));

const listeners = new Map<string, Set<() => void>>();

const getZoneDistribution = jest.fn(() => ({
  seconds: [600, 300, 100, 0, 0],
  shares: [60, 30, 10, 0, 0],
  names: [],
}));

const getSectionById = jest.fn((id: string) => ({ id, name: 'Church Hill' }));

const getActivityCount = jest.fn(() => 0);

const getStats = jest.fn(() => ({ activityCount: 0, libraryCount: 12 }));

const libraryCoverage = jest.fn(() => ({ upstream: 400, local: 120 }));

const rangeCoverage = jest.fn(() => RangeCoverage.NotFetched);

const getGpsTrack = jest.fn(() => new Uint8Array([7, 8]).buffer);

const getSectionDetailPerformance = jest.fn(() => ({ records: [], chart: [] }));

const getRouteDetailPerformance = jest.fn(() => ({ sportCounts: [] }));

const getMuscleDetail = jest.fn(() => ({
  slug: 'quads',
  exercises: [{ name: 'Squat', role: 'primary', sets: 3, reps: 8, volumeKg: 900 }],
  totalSets: 3,
  totalReps: 24,
  volumeKg: 900,
  primaryExercises: 1,
  secondaryExercises: 0,
}));

const getActivityNames = jest.fn(() => [{ activityId: 'act-1', name: 'Morning ride' }]);

const hasStrengthData = jest.fn(() => false);

const mapScreenData = () => ({
  activityCount: 1,
  availableSportTypes: ['Ride'],
  categoryCounts: [{ family: FfiSportFamily.Ride, count: 1 }],
  keptCount: 1,
  keptBounds: { minLat: 1, maxLat: 2, minLng: 3, maxLng: 4 },
  results: [
    {
      activityId: 'act-1',
      bounds: { minLat: 1, maxLat: 2, minLng: 3, maxLng: 4 },
      sportType: 'Ride',
      name: 'Morning ride',
      date: 1_700_000_000n,
      distance: 1000,
      duration: 600,
      startLat: 1,
      startLng: 3,
    },
  ],
});

const getMapScreenData = maps.getMapScreenData as unknown as jest.Mock;

const getActivityDetailData = jest.fn(() =>
  ffiActivityDetailData({ activityCount: 1, sectionCount: 1 })
);

const getUnprocessedStrengthIds = jest.fn(() => ['act-9']);

const getSyncStatus = jest.fn(() => ({ state: SyncState.Idle }));

const engine = {
  subscribe: (event: string, cb: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    set.add(cb);
    listeners.set(event, set);
    return () => set.delete(cb);
  },
  getZoneDistribution,
  getSectionById,
  getActivityCount,
  getStats,
  libraryCoverage,
  rangeCoverage,
  getMuscleDetail,
  getGpsTrack,
  getSectionDetailPerformance,
  getRouteDetailPerformance,
  getActivityNames,
  hasStrengthData,
  getUnprocessedStrengthIds,
  getSyncStatus,
  getActivityDetailData,
};

async function emit(event: string) {
  await act(() => {
    listeners.get(event)?.forEach((cb) => cb());
  });
}

const defaultName = (type: 'power' | 'hr', zone: number) =>
  zone <= 7 ? `${type}-${zone}` : undefined;

describe('engineMemoSubscriptions', () => {
  /**
   * Scenario: hooks that read the engine inside a useMemo keyed on their inputs
   * alone. Nothing re-reads them, so a sync, a trim or a rename never reaches
   * the screen.
   *
   * Expected behaviour: each one subscribes to the engine event that announces
   * its own data, and re-reads when it fires.
   */

  // `useEngine` decodes the section polyline, so it imports a value from the
  // binding rather than only types, and the real module registers a TurboModule.

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    (getEngine as jest.Mock).mockReturnValue(engine);
    getMapScreenData.mockImplementation(mapScreenData);
  });

  describe('useZoneDistribution', () => {
    it('reads the range it is asked for and reads again when the range changes', async () => {
      const { rerender } = await renderHook(
        ({ days }: { days: number }) =>
          useZoneDistribution({ type: 'power', families: ['Ride'], days }),
        { initialProps: { days: 7 } }
      );
      const week = getZoneDistribution.mock.calls.at(-1) as unknown as number[];
      expect(week[3] - week[2]).toBeGreaterThan(6 * 86_400);
      expect(week[3] - week[2]).toBeLessThan(8 * 86_400);

      await rerender({ days: 365 });
      const year = getZoneDistribution.mock.calls.at(-1) as unknown as number[];
      expect(year[3] - year[2]).toBeGreaterThan(364 * 86_400);
      expect(year[3]).toBe(week[3]);
    });
  });

  describe('useSectionDetail', () => {
    it('re-reads the section when sections change', async () => {
      const { result } = await renderHook(() => useSectionDetail('sec-1'));
      const afterMount = getSectionById.mock.calls.length;
      expect(result.current.section?.name).toBe('Church Hill');

      getSectionById.mockImplementation((id: string) => ({
        id,
        name: 'Church Hill Climb',
      }));
      await emit('sections');

      expect(getSectionById.mock.calls.length).toBe(afterMount + 1);
      expect(result.current.section?.name).toBe('Church Hill Climb');
    });
  });

  describe('useCacheDays', () => {
    it('asks the engine for nothing when the count is precomputed', async () => {
      const { result } = await renderHook(() => useCacheDays(7));

      await emit('activities');
      expect(getStats).not.toHaveBeenCalled();
      expect(result.current).toBe(10);
    });
  });

  describe('useEngineSubscription', () => {
    // A library open bumps the open count first, then the identity check marks it ready.
    const openLibrary = () => {
      useEngineStatus.getState().markEngineOpened();
      useEngineStatus.getState().markEngineReady();
    };

    it('bumps the trigger when the engine only appears after it mounted', async () => {
      (getEngine as jest.Mock).mockReturnValue(null);

      const { result } = await renderHook(() => useEngineSubscription(['activities']));
      expect(result.current).toBe(0);

      (getEngine as jest.Mock).mockReturnValue(engine);
      await act(() => openLibrary());
      expect(result.current).toBe(1);

      // A reopen after a clear is a reason to read again, under the same handle.
      await act(() => openLibrary());
      expect(result.current).toBe(2);
    });

    it('re-reads a memo whose engine arrived late', async () => {
      const closedRead = jest.fn(() => undefined);
      (getEngine as jest.Mock).mockReturnValue({
        subscribe: () => () => {},
        getZoneDistribution: closedRead,
      });

      await renderHook(() => useZoneDistribution({ type: 'power', families: ['Ride'], days: 7 }));
      expect(getZoneDistribution).not.toHaveBeenCalled();

      (getEngine as jest.Mock).mockReturnValue(engine);
      await act(() => openLibrary());

      expect(getZoneDistribution).toHaveBeenCalledTimes(1);
    });
  });

  describe('useActivityCount', () => {
    it('re-reads the count when activities change', async () => {
      const { result } = await renderHook(() => useActivityCount());
      const afterMount = getStats.mock.calls.length;
      expect(result.current).toBe(12);

      getStats.mockReturnValue({ activityCount: 0, libraryCount: 13 });
      await emit('activities');

      expect(getStats.mock.calls.length).toBe(afterMount + 1);
      expect(result.current).toBe(13);
    });
  });

  describe('useLibraryCoverage', () => {
    it('reports nothing from an engine that is not there', async () => {
      (getEngine as jest.Mock).mockReturnValue(null);
      const { result } = await renderHook(() => useLibraryCoverage());
      expect(result.current).toBeNull();
    });
  });

  describe('useDetailCoordinates', () => {
    it('re-reads the stored track when the bulk ingest announces one', async () => {
      const { result } = await renderHook(() => useDetailCoordinates('act-1', undefined));
      const afterMount = getGpsTrack.mock.calls.length;
      expect(result.current).toEqual([{ latitude: 7, longitude: 8 }]);

      getGpsTrack.mockReturnValue(new Uint8Array([9, 10]).buffer);
      await emit('activities');

      expect(getGpsTrack.mock.calls.length).toBe(afterMount + 1);
      expect(result.current).toEqual([{ latitude: 9, longitude: 10 }]);
    });
  });

  describe('useLedgerActivityNames', () => {
    const history = [{ details: { ...NO_EVENT_DETAILS, around: ['act-1'] } }];

    it('re-reads the names when activities change', async () => {
      const { result } = await renderHook(() =>
        useLedgerActivityNames(history as unknown as Parameters<typeof useLedgerActivityNames>[0])
      );
      const afterMount = getActivityNames.mock.calls.length;
      expect(result.current['act-1']).toBe('Morning ride');

      getActivityNames.mockReturnValue([{ activityId: 'act-1', name: 'Evening ride' }]);
      await emit('activities');

      expect(getActivityNames.mock.calls.length).toBe(afterMount + 1);
      expect(result.current['act-1']).toBe('Evening ride');
    });
  });

  describe('useStrengthTabState', () => {
    it('re-reads the tab state when a FIT lands', async () => {
      const { result } = await renderHook(() => useStrengthTabState());
      expect(result.current).toBe('awaiting');

      hasStrengthData.mockReturnValue(true);
      await emit('fitParsed');

      expect(result.current).toBe('ready');
    });

    it('is downloading while a sync runs, then awaiting once it settles', async () => {
      hasStrengthData.mockReturnValue(false);
      getSyncStatus.mockReturnValue({ state: SyncState.Syncing });
      const { result } = await renderHook(() => useStrengthTabState());
      expect(result.current).toBe('downloading');

      getSyncStatus.mockReturnValue({ state: SyncState.Idle });
      await act(() => emit('syncSettled'));

      expect(result.current).toBe('awaiting');
    });
  });

  describe('useEngineMapActivities', () => {
    const range = {
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-01-31'),
      selectedFamilies: new Set<SportFamily>(),
      isMetric: true,
    };

    it('keeps the library total when the mapped subset is empty and passes every filter to Rust', async () => {
      getMapScreenData.mockReturnValueOnce({
        activityCount: 292,
        availableSportTypes: ['Ride', 'Run'],
        categoryCounts: [{ family: FfiSportFamily.Ride, count: 0 }],
        keptCount: 0,
        results: [],
        emptyReason: { tag: 'Filtered', inner: { mapped: 3 } },
        unmapped: { withoutGps: 2, downloading: 1 },
      } as never);
      const selectedFamilies = new Set<SportFamily>(['Ride']);
      const { result } = await renderHook(() =>
        useEngineMapActivities({
          ...range,
          selectedFamilies,
          distanceRange: { low: 20_000, high: 60_000 },
          durationRange: { low: 3_600, high: 10_800 },
          isMetric: false,
          nameNeedle: 'ventoux',
        })
      );

      expect(getMapScreenData).toHaveBeenCalledWith(
        {
          oldestTs: range.startDate.getTime() / 1000,
          newestTs: range.endDate.getTime() / 1000,
          sportFamilies: [FfiSportFamily.Ride],
          sportTypes: [],
          distanceBand: MapDistanceBand.All,
          isMetric: false,
          minDistance: 20_000,
          maxDistance: 60_000,
          minMovingTime: 3_600,
          maxMovingTime: 10_800,
          nameNeedle: 'ventoux',
        },
        false,
        true,
        true,
        undefined,
        undefined
      );
      expect(result.current.totalCount).toBe(292);
      expect(result.current.results).toEqual([]);
      expect(result.current.categoryCounts).toEqual([{ category: 'Ride', count: 0 }]);
      expect(result.current.availableTypes).toEqual(['Ride', 'Run']);
      expect(result.current.emptyReason).toEqual({ tag: 'Filtered', inner: { mapped: 3 } });
      expect(result.current.unmapped).toEqual({ withoutGps: 2, downloading: 1 });
    });

    it('sends no distance or duration bound while neither range is set', async () => {
      await renderHook(() => useEngineMapActivities(range));
      const [filter] = getMapScreenData.mock.calls[0] as unknown as [Record<string, unknown>];
      expect(filter).not.toHaveProperty('minDistance');
      expect(filter).not.toHaveProperty('maxDistance');
      expect(filter).not.toHaveProperty('minMovingTime');
      expect(filter).not.toHaveProperty('maxMovingTime');
    });

    it('reads once for a committed duration range and again for none when it is cleared', async () => {
      const duration = { low: 1_800, high: 7_200 };
      const { rerender } = await renderHook(
        (props: { durationRange: typeof duration | null }) =>
          useEngineMapActivities({ ...range, durationRange: props.durationRange }),
        { initialProps: { durationRange: null as typeof duration | null } }
      );
      const before = getMapScreenData.mock.calls.length;

      await rerender({ durationRange: duration });
      expect(getMapScreenData.mock.calls.length).toBe(before + 1);
      expect(getMapScreenData.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({ minMovingTime: 1_800, maxMovingTime: 7_200 })
      );

      await rerender({ durationRange: duration });
      expect(getMapScreenData.mock.calls.length).toBe(before + 1);

      await rerender({ durationRange: null });
      expect(getMapScreenData.mock.calls.length).toBe(before + 2);
      expect(getMapScreenData.mock.calls.at(-1)?.[0]).not.toHaveProperty('minMovingTime');
    });

    it('reports a failed read and reads again on retry', async () => {
      const locked = new Error('database is locked');
      getMapScreenData.mockImplementationOnce(() => {
        throw locked;
      });
      const { result } = await renderHook(() => useEngineMapActivities(range));

      expect(result.current.isError).toBe(true);
      expect(result.current.error).toBe(locked);
      expect(result.current.results).toEqual([]);

      const beforeRetry = getMapScreenData.mock.calls.length;
      await act(() => result.current.refetch());

      expect(getMapScreenData.mock.calls.length).toBe(beforeRetry + 1);
      expect(result.current.isError).toBe(false);
      expect(result.current.error).toBeUndefined();
      expect(result.current.results).toHaveLength(1);
      expect(result.current.keptCount).toBe(1);
    });
  });

  describe('useSectionDetailPerformance', () => {
    it('hands a thrown read back as an error and still re-reads on the next event', async () => {
      const engineDown = new Error('engine down');
      getSectionDetailPerformance.mockImplementation(() => {
        throw engineDown;
      });
      const { result } = await renderHook(() =>
        useSectionDetailPerformance('sec-1', 90, undefined, true)
      );
      expect(result.current.data).toBeNull();
      expect(result.current.error).toBe(engineDown);

      const afterMount = getSectionDetailPerformance.mock.calls.length;
      await emit('sections');
      expect(getSectionDetailPerformance.mock.calls.length).toBe(afterMount + 1);
    });
  });

  describe('useRouteDetailPerformance', () => {
    it('hands a thrown read back as an error', async () => {
      const engineDown = new Error('engine down');
      getRouteDetailPerformance.mockImplementationOnce(() => {
        throw engineDown;
      });
      const { result } = await renderHook(() => useRouteDetailPerformance('route-1', 0, undefined));

      expect(result.current.data).toBeNull();
      expect(result.current.error).toBe(engineDown);
    });
  });
});

describe('buildZoneDistribution', () => {
  it('keeps every heart rate zone the engine totals, so time above the fifth is shown', () => {
    const rows =
      buildZoneDistribution(
        [100, 100, 100, 100, 100, 400, 100],
        [10, 10, 10, 10, 10, 40, 10],
        'hr',
        [],
        defaultName
      ) ?? [];

    expect(rows).toHaveLength(7);
    expect(rows.map((r) => r.seconds)).toEqual([100, 100, 100, 100, 100, 400, 100]);
    expect(rows.map((r) => r.share)).toEqual([10, 10, 10, 10, 10, 40, 10]);
    expect(rows[4].name).not.toBe('Max');
  });

  it('names a zone beyond the defaults rather than dropping it', () => {
    const rows =
      buildZoneDistribution([1, 1, 1, 1, 1, 1, 1, 5], undefined, 'hr', [], defaultName) ?? [];

    expect(rows).toHaveLength(8);
    expect(rows[7].seconds).toBe(5);
    expect(rows[7].zone).toBe(8);
  });
});
