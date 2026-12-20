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
import { useRangeCoverage } from '@/shared/native/useRangeCoverage';
import type { SportFamily } from '@/shared/activity/sportCategories';
import { FfiSportFamily, MapDistanceBand, maps, RangeCoverage, SyncState } from 'veloqrs';
import { useEngineSubscription } from '@/shared/native/useEngineSubscription';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { useMuscleDetail } from '@/features/strength/hooks/useMuscleDetail';
import { useDetailCoordinates } from '@/features/activity/hooks/useDetailCoordinates';
import {
  useRouteDetailPerformance,
  useSectionDetailPerformance,
} from '@/features/routes/hooks/useSectionDetailData';
import { useLedgerActivityNames } from '@/features/routes/hooks/useLedgerActivityNames';
import { NO_EVENT_DETAILS } from '@/features/routes/lib/sectionLedger';
import { useStrengthTabState } from '@/features/strength/hooks/useStrengthScreenData';
import { useEngineMapActivities } from '@/features/maps/hooks/useEngineMapActivities';
import { useActivityDetailData } from '@/features/activity/hooks/useActivityDetailData';
import { encodeTrack } from '@/__tests__/__shared__/trackBytes';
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
  activities: [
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
    vaultIt('re-reads the zone totals when activities change', async () => {
      await renderHook(() => useZoneDistribution({ type: 'power', sport: 'Cycling', days: 7 }));
      const afterMount = getZoneDistribution.mock.calls.length;
      expect(afterMount).toBeGreaterThan(0);

      await emit('activities');
      expect(getZoneDistribution.mock.calls.length).toBe(afterMount + 1);

      await emit('activities');
      expect(getZoneDistribution.mock.calls.length).toBe(afterMount + 2);
    });

    it('reads the range it is asked for and reads again when the range changes', async () => {
      const { rerender } = await renderHook(
        ({ days }: { days: number }) =>
          useZoneDistribution({ type: 'power', sport: 'Cycling', days }),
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

    vaultIt('reads nothing without a sport, however many events fire', async () => {
      await renderHook(() => useZoneDistribution({ type: 'hr', days: 7 }));

      await emit('activities');
      expect(getZoneDistribution).not.toHaveBeenCalled();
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

    vaultIt('ignores an event it does not depend on', async () => {
      await renderHook(() => useSectionDetail('sec-1'));
      const afterMount = getSectionById.mock.calls.length;

      await emit('groups');
      expect(getSectionById.mock.calls.length).toBe(afterMount);
    });

    vaultIt('reads nothing without a section id', async () => {
      await renderHook(() => useSectionDetail(null));

      await emit('sections');
      expect(getSectionById).not.toHaveBeenCalled();
    });
  });

  describe('useCacheDays', () => {
    vaultIt('re-reads the activity count when activities change', async () => {
      await renderHook(() => useCacheDays());
      const afterMount = getStats.mock.calls.length;
      expect(afterMount).toBeGreaterThan(0);

      await emit('activities');
      expect(getStats.mock.calls.length).toBe(afterMount + 1);
    });

    it('asks the engine for nothing when the count is precomputed', async () => {
      const { result } = await renderHook(() => useCacheDays(7));

      await emit('activities');
      expect(getStats).not.toHaveBeenCalled();
      expect(result.current).toBe(10);
    });
  });

  describe('useEngineSubscription', () => {
    vaultIt('leaves the trigger alone when the engine is there on the first attempt', async () => {
      const { result } = await renderHook(() => useEngineSubscription(['activities']));
      expect(result.current).toBe(0);
    });

    vaultIt('reads once at mount when the engine is available', async () => {
      await renderHook(() => useZoneDistribution({ type: 'power', sport: 'Cycling', days: 7 }));
      expect(getZoneDistribution).toHaveBeenCalledTimes(1);
    });

    it('bumps the trigger when the engine only appears after it mounted', async () => {
      (getEngine as jest.Mock).mockReturnValue(null);

      const { result } = await renderHook(() => useEngineSubscription(['activities']));
      expect(result.current).toBe(0);

      (getEngine as jest.Mock).mockReturnValue(engine);
      await act(() => useEngineStatus.getState().markEngineReady());
      expect(result.current).toBe(1);

      // A reopen after a clear is a reason to read again, under the same handle.
      await act(() => useEngineStatus.getState().markEngineReady());
      expect(result.current).toBe(2);
    });

    it('re-reads a memo whose engine arrived late', async () => {
      const closedRead = jest.fn(() => undefined);
      (getEngine as jest.Mock).mockReturnValue({
        subscribe: () => () => {},
        getZoneDistribution: closedRead,
      });

      await renderHook(() => useZoneDistribution({ type: 'power', sport: 'Cycling', days: 7 }));
      expect(getZoneDistribution).not.toHaveBeenCalled();

      (getEngine as jest.Mock).mockReturnValue(engine);
      await act(() => useEngineStatus.getState().markEngineReady());

      expect(getZoneDistribution).toHaveBeenCalledTimes(1);
    });

    vaultIt('still bumps on every event after the first subscribe', async () => {
      const { result } = await renderHook(() => useEngineSubscription(['activities']));

      await emit('activities');
      expect(result.current).toBe(1);

      await emit('activities');
      expect(result.current).toBe(2);
    });

    vaultIt('subscribes to nothing and never bumps when given no events', async () => {
      const { result } = await renderHook(() => useEngineSubscription([]));

      await emit('activities');
      expect(result.current).toBe(0);
    });

    vaultIt('drops its listeners on unmount', async () => {
      const { unmount } = await renderHook(() => useEngineSubscription(['activities']));
      expect(listeners.get('activities')?.size).toBe(1);

      await unmount();
      expect(listeners.get('activities')?.size).toBe(0);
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

    vaultIt('reads zero from an engine that is not there', async () => {
      (getEngine as jest.Mock).mockReturnValue(null);
      const { result } = await renderHook(() => useActivityCount());
      expect(result.current).toBe(0);
    });
  });

  describe('useLibraryCoverage', () => {
    vaultIt('re-reads the coverage when activities change', async () => {
      const { result } = await renderHook(() => useLibraryCoverage());
      const afterMount = libraryCoverage.mock.calls.length;
      expect(result.current).toEqual({ upstream: 400, local: 120 });

      libraryCoverage.mockReturnValue({ upstream: 400, local: 400 });
      await emit('activities');

      expect(libraryCoverage.mock.calls.length).toBe(afterMount + 1);
      expect(result.current).toEqual({ upstream: 400, local: 400 });
    });

    it('reports nothing from an engine that is not there', async () => {
      (getEngine as jest.Mock).mockReturnValue(null);
      const { result } = await renderHook(() => useLibraryCoverage());
      expect(result.current).toBeNull();
    });
  });

  describe('useRangeCoverage', () => {
    vaultIt('re-reads the window when activities change', async () => {
      const { result } = await renderHook(() => useRangeCoverage(30));
      const afterMount = rangeCoverage.mock.calls.length;
      expect(result.current).toBe(RangeCoverage.NotFetched);

      rangeCoverage.mockReturnValue(RangeCoverage.Loaded);
      await emit('activities');

      expect(rangeCoverage.mock.calls.length).toBe(afterMount + 1);
      expect(result.current).toBe(RangeCoverage.Loaded);
    });

    vaultIt('answers ignorance from an engine that is not there', async () => {
      (getEngine as jest.Mock).mockReturnValue(null);
      const { result } = await renderHook(() => useRangeCoverage(30));
      expect(result.current).toBe(RangeCoverage.NotFetched);
    });
  });

  describe('useMuscleDetail', () => {
    vaultIt('re-reads the breakdown when activities change', async () => {
      await renderHook(() => useMuscleDetail('act-1', 'quads'));
      const afterMount = getMuscleDetail.mock.calls.length;
      expect(afterMount).toBeGreaterThan(0);

      await emit('activities');
      expect(getMuscleDetail.mock.calls.length).toBe(afterMount + 1);
    });

    vaultIt('reads nothing without an activity', async () => {
      await renderHook(() => useMuscleDetail(null, 'quads'));

      await emit('activities');
      expect(getMuscleDetail).not.toHaveBeenCalled();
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

    vaultIt('leaves the stored track unread while the stream body is to hand', async () => {
      const streamLatLng = new Float64Array([1, 2]);
      await renderHook(() => useDetailCoordinates('act-1', streamLatLng));

      await emit('activities');
      expect(getGpsTrack).not.toHaveBeenCalled();
    });

    vaultIt('reads nothing without an activity id', async () => {
      await renderHook(() => useDetailCoordinates('', undefined));

      await emit('activities');
      expect(getGpsTrack).not.toHaveBeenCalled();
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

    vaultIt('reads nothing when the history names no chip', async () => {
      await renderHook(() => useLedgerActivityNames([]));
      await emit('activities');

      expect(getActivityNames).not.toHaveBeenCalled();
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

    vaultIt('re-reads on the activities channel as well', async () => {
      await renderHook(() => useStrengthTabState());
      const afterMount = hasStrengthData.mock.calls.length;

      await emit('activities');

      expect(hasStrengthData.mock.calls.length).toBe(afterMount + 1);
    });

    vaultIt('is hidden when the engine is not open', async () => {
      (getEngine as jest.Mock).mockReturnValue(undefined);
      const { result } = await renderHook(() => useStrengthTabState());

      expect(result.current).toBe('hidden');
    });
  });

  describe('useEngineMapActivities', () => {
    const range = {
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-01-31'),
      selectedFamilies: new Set<SportFamily>(),
      isMetric: true,
    };

    vaultIt('re-reads the map window when activities change', async () => {
      const { result } = await renderHook(() => useEngineMapActivities(range));
      const afterMount = getMapScreenData.mock.calls.length;
      expect(afterMount).toBeGreaterThan(0);
      expect(result.current.activities).toHaveLength(1);

      await emit('activities');
      expect(getMapScreenData.mock.calls.length).toBe(afterMount + 1);
    });

    it('keeps the library total when the mapped subset is empty and passes every filter to Rust', async () => {
      getMapScreenData.mockReturnValueOnce({
        activityCount: 292,
        availableSportTypes: ['Ride', 'Run'],
        categoryCounts: [{ family: FfiSportFamily.Ride, count: 0 }],
        activities: [],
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
        undefined,
        undefined
      );
      expect(result.current.totalCount).toBe(292);
      expect(result.current.activities).toEqual([]);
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
      expect(result.current.activities).toEqual([]);

      const beforeRetry = getMapScreenData.mock.calls.length;
      await act(() => result.current.refetch());

      expect(getMapScreenData.mock.calls.length).toBe(beforeRetry + 1);
      expect(result.current.isError).toBe(false);
      expect(result.current.error).toBeUndefined();
      expect(result.current.activities).toHaveLength(1);
    });

    vaultIt('reads nothing while it is disabled, however many events fire', async () => {
      await renderHook(() => useEngineMapActivities({ ...range, enabled: false }));

      await emit('activities');
      expect(getMapScreenData).not.toHaveBeenCalled();
    });

    vaultIt(
      'asks for the route lines only when the routes switch is on and returns the count and layer',
      async () => {
        const layer = { generation: 3, routes: [] };
        const read = {
          activityCount: 1,
          availableSportTypes: ['Ride'],
          categoryCounts: [],
          activities: [],
          routeCount: 5,
          routeLines: layer,
        } as never;
        getMapScreenData.mockReturnValueOnce(read).mockReturnValueOnce(read);
        const { result, rerender } = await renderHook(
          (props: { showRoutes: boolean }) => useEngineMapActivities({ ...range, ...props }),
          { initialProps: { showRoutes: false } }
        );
        expect((getMapScreenData.mock.calls.at(-1) as unknown[])?.[1]).toBe(false);
        expect(result.current.routeCount).toBe(5);

        await rerender({ showRoutes: true });
        expect((getMapScreenData.mock.calls.at(-1) as unknown[])?.[1]).toBe(true);
        expect(result.current.routeLines).toBe(layer);
      }
    );

    vaultIt(
      'reports no sections and asks Rust for no overlay while sections are switched off',
      async () => {
        getMapScreenData.mockReturnValue({
          activityCount: 0,
          availableSportTypes: [],
          categoryCounts: [],
          activities: [],
          routeCount: 0,
          routeLines: undefined,
          sectionCount: 4,
          sections: {
            stamp: 1,
            sections: [
              {
                id: 's1',
                name: 'Church Hill',
                visitCount: 2,
                distanceMeters: 100,
                encodedPolyline: new ArrayBuffer(0),
              },
            ],
          },
        } as never);
        const { result } = await renderHook(() =>
          useEngineMapActivities({ ...range, showSections: true, sectionsEnabled: false })
        );
        expect(result.current.sectionCount).toBe(0);
        expect(result.current.sections).toEqual([]);
        expect((getMapScreenData.mock.calls.at(-1) as unknown[])?.[2]).toBe(false);
      }
    );

    vaultIt('re-reads the map when route groups change', async () => {
      await renderHook(() => useEngineMapActivities(range));
      const afterMount = getMapScreenData.mock.calls.length;
      await emit('groups');
      expect(getMapScreenData.mock.calls.length).toBe(afterMount + 1);
    });

    vaultIt('reads the section count and gated overlay with the map screen data', async () => {
      getMapScreenData.mockReturnValue({
        activityCount: 0,
        availableSportTypes: [],
        categoryCounts: [],
        activities: [],
        routeCount: 0,
        routeLines: undefined,
        sectionCount: 4,
        sections: { stamp: 1, sections: [] },
      } as never);
      const { result, rerender } = await renderHook(
        (props: { showSections: boolean }) => useEngineMapActivities({ ...range, ...props }),
        { initialProps: { showSections: false } }
      );
      expect(result.current.sectionCount).toBe(4);
      expect((getMapScreenData.mock.calls.at(-1) as unknown[])?.[2]).toBe(false);

      await rerender({ showSections: true });
      expect((getMapScreenData.mock.calls.at(-1) as unknown[])?.[2]).toBe(true);
      const afterToggle = getMapScreenData.mock.calls.length;
      await emit('sections');
      expect(getMapScreenData.mock.calls.length).toBe(afterToggle + 1);
    });

    vaultIt(
      'passes each layer stamp back and keeps both layers through a filter change',
      async () => {
        const encoded = encodeTrack([
          { latitude: 46.5, longitude: 6.6 },
          { latitude: 46.6, longitude: 6.7 },
        ]);
        const read = (shipped: boolean) =>
          ({
            activityCount: 1,
            availableSportTypes: ['Ride'],
            categoryCounts: [],
            activities: [],
            routeCount: 1,
            routeLines: {
              generation: 3,
              stamp: 7,
              routes: shipped
                ? [{ routeId: 'r1', name: 'Loop', activityCount: 2, polyline: encoded }]
                : undefined,
            },
            sectionCount: 1,
            sections: {
              stamp: 7,
              sections: shipped
                ? [
                    {
                      id: 's1',
                      name: 'Weir lane',
                      sportTypes: ['Ride'],
                      visitCount: 2,
                      distanceMeters: 100,
                      encodedPolyline: encoded,
                    },
                  ]
                : undefined,
            },
          }) as never;
        getMapScreenData.mockReturnValueOnce(read(true)).mockReturnValueOnce(read(false));
        const { result, rerender } = await renderHook(
          (props: { nameNeedle: string }) =>
            useEngineMapActivities({ ...range, ...props, showRoutes: true, showSections: true }),
          { initialProps: { nameNeedle: '' } }
        );
        const first = result.current;
        expect((getMapScreenData.mock.calls.at(-1) as unknown[]).slice(3)).toEqual([
          undefined,
          undefined,
        ]);
        expect(first.routeLines?.routes).toHaveLength(1);
        expect(first.sections).toEqual([
          { id: 's1', name: 'Weir lane', visitCount: 2, distanceMeters: 100 },
        ]);

        await rerender({ nameNeedle: 'w' });
        expect((getMapScreenData.mock.calls.at(-1) as unknown[]).slice(3)).toEqual([7, 7]);
        expect(result.current.routeLines).toBe(first.routeLines);
        expect(result.current.sections).toBe(first.sections);
        expect(result.current.sectionsGeoJSON).toBe(first.sectionsGeoJSON);
      }
    );

    vaultIt('is empty when the engine is not open', async () => {
      (getEngine as jest.Mock).mockReturnValue(undefined);
      getMapScreenData.mockReturnValue(undefined);
      const { result } = await renderHook(() => useEngineMapActivities(range));

      expect(result.current.activities).toEqual([]);
      expect(result.current.totalCount).toBe(0);
    });
  });

  describe('useActivityDetailData', () => {
    vaultIt('re-reads the bundle when sections change', async () => {
      const { result } = await renderHook(() => useActivityDetailData('act-1'));
      const afterMount = getActivityDetailData.mock.calls.length;
      expect(afterMount).toBeGreaterThan(0);
      expect(result.current.data?.activityCount).toBe(1);

      await emit('sections');
      expect(getActivityDetailData.mock.calls.length).toBe(afterMount + 1);
    });

    vaultIt('reads nothing while it is disabled', async () => {
      await renderHook(() => useActivityDetailData('act-1', false));

      await emit('activities');
      expect(getActivityDetailData).not.toHaveBeenCalled();
    });

    vaultIt('holds no bundle when the engine is not open', async () => {
      (getEngine as jest.Mock).mockReturnValue(undefined);
      const { result } = await renderHook(() => useActivityDetailData('act-1'));

      expect(result.current.data).toBeNull();
    });
  });

  describe('useSectionDetailPerformance', () => {
    vaultIt('re-reads the records when sections change', async () => {
      await renderHook(() => useSectionDetailPerformance('sec-1', 90, undefined, true));
      const afterMount = getSectionDetailPerformance.mock.calls.length;
      expect(afterMount).toBeGreaterThan(0);

      await emit('sections');
      expect(getSectionDetailPerformance.mock.calls.length).toBe(afterMount + 1);
    });

    vaultIt('reads nothing while the time streams are still being fetched', async () => {
      await renderHook(() => useSectionDetailPerformance('sec-1', 90, undefined, false));

      await emit('sections');
      expect(getSectionDetailPerformance).not.toHaveBeenCalled();
    });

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
    vaultIt('re-reads the attempts when the route groups change', async () => {
      await renderHook(() => useRouteDetailPerformance('route-1', 0, undefined));
      const afterMount = getRouteDetailPerformance.mock.calls.length;
      expect(afterMount).toBeGreaterThan(0);

      await emit('groups');
      expect(getRouteDetailPerformance.mock.calls.length).toBe(afterMount + 1);
    });

    vaultIt('re-reads the attempts when a detection run lands', async () => {
      await renderHook(() => useRouteDetailPerformance('route-1', 0, undefined));
      const afterMount = getRouteDetailPerformance.mock.calls.length;

      await emit('detectionApplied');
      expect(getRouteDetailPerformance.mock.calls.length).toBe(afterMount + 1);
    });

    vaultIt('reads nothing without a route', async () => {
      await renderHook(() => useRouteDetailPerformance(undefined, 0, undefined));

      await emit('groups');
      expect(getRouteDetailPerformance).not.toHaveBeenCalled();
    });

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

  vaultIt('keeps all seven power zones', () => {
    expect(
      buildZoneDistribution([1, 1, 1, 1, 1, 1, 1], undefined, 'power', [], defaultName) ?? []
    ).toHaveLength(7);
  });

  it('names a zone beyond the defaults rather than dropping it', () => {
    const rows =
      buildZoneDistribution([1, 1, 1, 1, 1, 1, 1, 5], undefined, 'hr', [], defaultName) ?? [];

    expect(rows).toHaveLength(8);
    expect(rows[7].seconds).toBe(5);
    expect(rows[7].zone).toBe(8);
  });

  vaultIt("names rows from the athlete's own zone names", () => {
    const rows =
      buildZoneDistribution([5, 5, 5], undefined, 'hr', ['Easy', 'Steady', 'Hard'], defaultName) ??
      [];

    expect(rows.map((r) => r.name)).toEqual(['Easy', 'Steady', 'Hard']);
  });

  vaultIt(
    'falls back to the translated default by zone id, then Z<n>, where the names run out',
    () => {
      const rows =
        buildZoneDistribution(
          [1, 1, 1, 1, 1, 1, 1, 1],
          undefined,
          'hr',
          ['Easy', ''],
          defaultName
        ) ?? [];

      expect(rows[0].name).toBe('Easy');
      expect(rows[1].name).toBe('hr-2');
      expect(rows[6].name).toBe('hr-7');
      expect(rows[7].name).toBe('Z8');
    }
  );

  vaultIt('is undefined when there is no time in any zone', () => {
    expect(
      buildZoneDistribution([0, 0, 0, 0, 0, 0, 0], undefined, 'hr', [], defaultName)
    ).toBeUndefined();
    expect(buildZoneDistribution([], undefined, 'hr', [], defaultName)).toBeUndefined();
  });
});
