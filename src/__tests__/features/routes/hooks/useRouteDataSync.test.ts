import { act, renderHook } from '@testing-library/react-native';
import { stubIdleScheduler, type IdleScheduler } from '@/__tests__/__shared__/idleScheduler';
import { useRouteDataSync } from '@/features/routes/hooks/useRouteDataSync';
import { resetGlobalSyncState } from '@/features/routes/hooks/useRouteSyncContext';
import { getEngine, getNativeModule } from '@/shared/native/engine';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { feedCard } from '@/__tests__/__shared__/feedCard';
import { setFeedHeadIds } from '@/shared/activity/feedHead';
import type { FeedCard } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { FLOW_ADD_ONE, completeFlow } from '@/shared/debug/flowTiming';
import { clearFFIMetrics, getFFIMetrics, setAppMetricsEnabled } from '@/shared/debug/renderTimer';
import { DETECTION_FOREGROUND_MS, followDetection } from '@/features/routes/lib/detectionRun';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(
          () => require('@/shared/native/engine').getNativeModule()?.engine
        )
      ),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        ...require('@/__tests__/__shared__/veloqrsStub').namespacesOver(
          () => require('@/shared/native/engine').getNativeModule()?.engine
        ),
        engine: {
          getStats: () => ({ sectionsDirty: true }),
          triggerRefresh: jest.fn(),
        },
      }),
  ])
);

jest.mock('@/shared/native/engine', () => ({
  getNativeModule: jest.fn(),
  isEngineReady: () => true,
  getEngine: jest.fn(() => undefined),
}));

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => ({
      useNetwork: () => ({ isOnline: true }),
      useIsOnline: () => true,
    }),
    () => ({
      useNetwork: () => ({ isOnline: mockOnline }),
      useIsOnline: () => mockOnline,
    }),
  ])
);

jest.mock('@/features/routes/lib/gpsFetch', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/lib/gpsFetch', [
    () => ({
      fetchDemoGps: jest.fn(),
      fetchApiGps: mockFetchApiGps,
    }),
    () => ({
      fetchDemoGps: mockFetchDemoGps,
      fetchApiGps: mockFetchApiGpsRouteSyncGpsCandidates,
    }),
    () => ({
      fetchDemoGps: mockFetchDemoGpsRouteSyncReconnect,
      fetchApiGps: mockFetchApiGpsRouteSyncReconnect,
    }),
    () => ({
      fetchDemoGps: mockFetchDemoGps,
      fetchApiGps: mockFetchApiGpsUseRouteDataSync,
    }),
    () => ({ fetchDemoGps: jest.fn(), fetchApiGps: jest.fn() }),
  ])
);

jest.mock('@/features/routes/lib/tilePass', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/lib/tilePass', [
    () => jest.requireActual('@/features/routes/lib/tilePass'),
    () => ({
      waitForTilePass: jest.fn(async () => undefined),
      awaitTilePass: jest.fn(async () => undefined),
    }),
  ])
);

jest.mock('@/features/routes/lib/timeStreamBackfill', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/lib/timeStreamBackfill',
    [
      () => jest.requireActual('@/features/routes/lib/timeStreamBackfill'),
      () => ({
        backfillTimeStreams: jest.fn(async () => ({ total: 0, remaining: 0 })),
        timeStreamsProgress: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/features/routes/lib/detectionRun', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/lib/detectionRun', [
    () => jest.requireActual('@/features/routes/lib/detectionRun'),
    () => ({
      ...jest.requireActual('@/features/routes/lib/detectionRun'),
      followDetection: jest.fn(() => ({ settled: mockSettle.promise, cancel: jest.fn() })),
    }),
  ])
);

const mockFetchApiGps = jest.fn();

const mockGetNativeModule = getNativeModule as jest.MockedFunction<typeof getNativeModule>;

const mockStartGpsPass = jest.fn(() => ({ outcome: 2, run: 0, total: 0 }));

let owed: string[] = [];

const listeners = new Set<() => void>();

function announceActivities() {
  listeners.forEach((listener) => listener());
}

const channels = {
  subscribe: (channel: string, listener: () => void) => {
    if (channel !== 'activities') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = () => done();
  });
  return { promise, resolve };
}

let idle: IdleScheduler;

const mockFetchApiGpsRouteSyncGpsCandidates = jest.fn(async (..._args: unknown[]) => undefined);

const mockFetchDemoGps = jest.fn(async (..._args: unknown[]) => undefined);

const pendingSeen: string[][] = [];

const mockGetFeedCards = jest.fn((_oldest: number, _newest: number): FeedCard[] => []);

const mockGetGpsFetchCandidates = jest.fn();

let mockOnline = false;

const mockFetchApiGpsRouteSyncReconnect = jest.fn(async () => undefined);

const mockFetchDemoGpsRouteSyncReconnect = jest.fn(async () => undefined);

const mockPollDetection = jest.fn(() => 'idle');

const mockStartGpsPassRouteSyncReconnect = jest.fn(() => ({ outcome: 8, run: 0, total: 0 }));

const mockFetchApiGpsUseRouteDataSync = jest.fn(async (..._args: unknown[]) => undefined);

type Listener = (payload?: unknown) => void;

const listenersUseRouteDataSync = new Map<string, Set<Listener>>();

function subscribe(event: string, callback: Listener): () => void {
  const set = listenersUseRouteDataSync.get(event) ?? new Set<Listener>();
  set.add(callback);
  listenersUseRouteDataSync.set(event, set);
  return () => set.delete(callback);
}

function announceTrackStored(activityId: string): void {
  listenersUseRouteDataSync.get('gpsTrackStored')?.forEach((cb) => cb({ activityId }));
}

function addOneEntries(): number[] {
  return getFFIMetrics()
    .filter((e) => e.name === FLOW_ADD_ONE)
    .map((e) => e.durationMs);
}

const mockSettle = {
  promise: Promise.resolve('timeout'),
  resolve: (_outcome: string) => {},
};

afterAll(settleVariants);

describe('useRouteDataSync', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/features/routes/lib/gpsFetch', 0);
    useVariant('@/features/routes/lib/tilePass', 0);
    useVariant('@/features/routes/lib/timeStreamBackfill', 0);
    useVariant('@/features/routes/lib/detectionRun', 0);
  });

  describe('routeSyncDeferredRun', () => {
    beforeAll(() => {
      useVariant('@/shared/app/NetworkContext', 0);
      useVariant('@/features/routes/lib/gpsFetch', 0);
    });

    /**
     * Scenario: the engine announces its activity steps, so `activities` fires
     * twice during one sync, once when the head window's rows land and once at the
     * settle. The second announcement arrives while the head's tracks are still
     * downloading, and the sync refuses a second run.
     *
     * Expected behaviour: the refused pass is handed to the engine, which keeps it
     * owed and starts it when its running pass ends. The hook schedules no run of
     * its own when the first one ends.
     */

    /** The ids the engine says still owe a track; an announcement only triggers a run. */

    /** A promise plus the handle that settles it, so a run can be held open. */

    describe('a run refused while another is in flight', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        resetGlobalSyncState();
        owed = ['a1'];
        listeners.clear();
        (getEngine as jest.Mock).mockReturnValue(channels);
        // The run has to start inside the act() that triggers it. The queue the
        // real manager keeps is not what this test is about.
        idle = stubIdleScheduler('immediate');
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
        mockGetNativeModule.mockReturnValue({
          engine: {
            getActivityCount: () => 0,
            getStats: () => ({ libraryCount: 1 }),
            getGpsFetchCandidates: () =>
              owed.map((activityId) => ({ activityId, sportType: 'Ride' })),
            getUnprocessedStrengthIds: () => [],
            batchFetchOwedFitFiles: () => 0,
            pollSectionDetection: () => 'idle',
            startGpsPass: mockStartGpsPass,
            subscribe: () => () => {},
          },
        } as unknown as ReturnType<typeof getNativeModule>);
      });

      afterEach(() => {
        idle.restore();
        jest.restoreAllMocks();
      });

      it('is handed to the engine, and the hook starts no run of its own after', async () => {
        const first = deferred();
        mockFetchApiGps.mockReturnValueOnce(first.promise).mockReturnValueOnce(deferred().promise);

        await renderHook(() => useRouteDataSync(true));
        expect(mockFetchApiGps).toHaveBeenCalledTimes(1);

        // The settle's announcement, while the head's tracks are still downloading.
        owed = ['a1', 'a2'];
        await act(async () => {
          announceActivities();
        });
        expect(mockFetchApiGps).toHaveBeenCalledTimes(1);
        const { oldest, newest } = useSyncDateRange.getState();
        expect(mockStartGpsPass).toHaveBeenCalledTimes(1);
        expect((mockStartGpsPass.mock.calls[0] as unknown[]).slice(0, 2)).toEqual([oldest, newest]);

        await act(async () => {
          first.resolve();
          await first.promise;
        });

        expect(mockFetchApiGps).toHaveBeenCalledTimes(1);
      });

      vaultIt('hands nothing to the engine when no run was refused', async () => {
        const only = deferred();
        mockFetchApiGps.mockReturnValueOnce(only.promise);

        await renderHook(() => useRouteDataSync(true));
        await act(async () => {
          only.resolve();
          await only.promise;
        });

        expect(mockFetchApiGps).toHaveBeenCalledTimes(1);
        expect(mockStartGpsPass).not.toHaveBeenCalled();
      });
    });
  });

  describe('routeSyncGpsCandidates', () => {
    beforeAll(() => {
      useVariant('@/shared/app/NetworkContext', 0);
      useVariant('@/features/routes/lib/gpsFetch', 1);
    });

    /**
     * Scenario: the tracks a sync owes used to be found by parsing every stored
     * activity body for a `latlng` stream type, minus the ids the device held and
     * the ones it had refused. The engine now answers from the census.
     *
     * Expected behaviour: a live run hands the engine's candidates, for the range
     * the athlete selected, to the download and publishes their ids as pending,
     * without reading a feed card. Demo mode pulls no census, so its fixtures'
     * cards decide.
     */

    describe('the tracks a route sync owes', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        resetGlobalSyncState();
        pendingSeen.length = 0;
        setFeedHeadIds([]);
        idle = stubIdleScheduler('immediate');
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
        useSyncDateRange.setState({ oldest: '2026-01-01', newest: '2026-03-31' });
        const setPending = useSyncDateRange.getState().setGpsSyncPendingIds;
        useSyncDateRange.setState({
          setGpsSyncPendingIds: (ids: readonly string[]) => {
            pendingSeen.push([...ids]);
            setPending(ids);
          },
        });
        (getEngine as jest.Mock).mockReturnValue({
          getFeedCards: mockGetFeedCards,
          subscribe: () => () => {},
        });
        mockGetGpsFetchCandidates.mockReturnValue([
          { activityId: 'ride', sportType: 'Ride', startDate: 1_773_642_600 },
          { activityId: 'run', sportType: 'Run' },
        ]);
        (getNativeModule as jest.Mock).mockReturnValue({
          engine: {
            getActivityIds: () => ['stored'],
            getActivityCount: () => 1,
            getStats: () => ({ libraryCount: 3 }),
            getGpsFetchCandidates: mockGetGpsFetchCandidates,
            getFeedCards: mockGetFeedCards,
            getUnprocessedStrengthIds: () => [],
            batchFetchOwedFitFiles: () => 0,
            pollSectionDetection: () => 'idle',
            getSectionDetectionProgress: () => null,
            subscribe: () => () => {},
          },
        });
      });

      afterEach(() => {
        idle.restore();
        jest.restoreAllMocks();
      });

      it('hands the engine candidates for the selected range to the download and the pending ids', async () => {
        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        expect(mockGetGpsFetchCandidates).toHaveBeenCalledWith('2026-01-01', '2026-03-31');
        expect(mockFetchApiGpsRouteSyncGpsCandidates.mock.calls[0]?.[0]).toEqual([
          { activityId: 'ride', sportType: 'Ride', startDate: 1_773_642_600 },
          { activityId: 'run', sportType: 'Run' },
        ]);
        expect(pendingSeen[0]).toEqual(['ride', 'run']);
        expect(mockFetchDemoGps).not.toHaveBeenCalled();
        expect(mockGetFeedCards).not.toHaveBeenCalled();
      });

      vaultIt('puts the cards the feed is showing first', async () => {
        setFeedHeadIds(['run']);
        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        expect(pendingSeen[0]).toEqual(['run', 'ride']);
      });

      it('fetches nothing when the engine owes no track', async () => {
        mockGetGpsFetchCandidates.mockReturnValue([]);
        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        expect(mockFetchApiGpsRouteSyncGpsCandidates).not.toHaveBeenCalled();
        expect(pendingSeen[0]).toEqual([]);
      });

      vaultIt('asks the fixtures, not the engine, in demo mode', async () => {
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: true });
        mockGetFeedCards.mockReturnValue([
          feedCard({ id: 'stored', hasGps: true, sportType: 'Ride' }),
          feedCard({
            id: 'fresh',
            hasGps: true,
            sportType: 'Run',
            startDateLocal: '2026-03-16T06:30:00',
          }),
          feedCard({ id: 'pool', hasGps: false, sportType: 'Swim' }),
        ]);

        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        expect(mockGetGpsFetchCandidates).not.toHaveBeenCalled();
        const handed = mockFetchDemoGps.mock.calls[0]?.[0] as { activityId: string }[];
        expect(handed.map((c) => c.activityId)).toEqual(['fresh']);
        expect(mockFetchApiGpsRouteSyncGpsCandidates).not.toHaveBeenCalled();
      });
    });
  });

  describe('routeSyncReconnect', () => {
    beforeAll(() => {
      useVariant('@/shared/app/NetworkContext', 1);
      useVariant('@/features/routes/lib/gpsFetch', 2);
    });

    /**
     * Scenario: the app starts a route sync offline with tracks still owed, then
     * the network returns.
     *
     * Expected behaviour: the offline pass hands the owed tracks to the engine,
     * which starts the download itself on the online edge. The hook starts
     * nothing when the network comes back.
     */

    describe('the route sync on reconnect', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        resetGlobalSyncState();
        mockOnline = false;
        idle = stubIdleScheduler('immediate');
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
        (getNativeModule as jest.Mock).mockReturnValue({
          engine: {
            getActivityCount: () => 0,
            getStats: () => ({ libraryCount: 1 }),
            getGpsFetchCandidates: () => [{ activityId: 'a1', sportType: 'Ride' }],
            getUnprocessedStrengthIds: () => [],
            batchFetchOwedFitFiles: () => 0,
            pollSectionDetection: mockPollDetection,
            getSectionDetectionProgress: () => null,
            startGpsPass: mockStartGpsPassRouteSyncReconnect,
            subscribe: () => () => {},
          },
        });
      });

      afterEach(() => {
        idle.restore();
        jest.restoreAllMocks();
      });

      it('hands the tracks owed offline to the engine', async () => {
        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        expect(mockFetchApiGpsRouteSyncReconnect).not.toHaveBeenCalled();
        expect(mockStartGpsPassRouteSyncReconnect).toHaveBeenCalledTimes(1);
        expect((mockStartGpsPassRouteSyncReconnect.mock.calls[0] as unknown[])[2]).toEqual(['a1']);
      });

      it('starts nothing when the network comes back', async () => {
        const { rerender } = await renderHook(() => useRouteDataSync(true));
        await act(async () => {});
        const polls = mockPollDetection.mock.calls.length;
        const handed = mockStartGpsPassRouteSyncReconnect.mock.calls.length;

        mockOnline = true;
        await rerender({});
        await act(async () => {});

        expect(mockFetchApiGpsRouteSyncReconnect).not.toHaveBeenCalled();
        expect(mockPollDetection.mock.calls.length).toBe(polls);
        expect(mockStartGpsPassRouteSyncReconnect.mock.calls.length).toBe(handed);
      });

      vaultIt('hands nothing to the engine when no track is owed', async () => {
        const { engine } = (getNativeModule as jest.Mock)();
        (getNativeModule as jest.Mock).mockReturnValue({
          engine: { ...engine, getGpsFetchCandidates: () => [] },
        });

        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        expect(mockStartGpsPassRouteSyncReconnect).not.toHaveBeenCalled();
      });
    });
  });
});

vaultDescribe('useRouteDataSync', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/features/routes/lib/gpsFetch', 3);
    useVariant('@/features/routes/lib/tilePass', 0);
    useVariant('@/features/routes/lib/timeStreamBackfill', 0);
    useVariant('@/features/routes/lib/detectionRun', 0);
  });

  describe('routeSyncAddOneFlow', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/routes/lib/gpsFetch', 3);
      useVariant('@/features/routes/lib/tilePass', 0);
      useVariant('@/features/routes/lib/timeStreamBackfill', 0);
      useVariant('@/features/routes/lib/detectionRun', 0);
    });

    /**
     * Scenario: one new activity reaches the library with its track. The engine
     * stores it either through the sync's own download or on its own, while
     * pulling the activity's streams, and in the second case the sync finds no
     * track left to fetch.
     *
     * Expected behaviour: the add-one span starts when the engine announces the
     * stored track, whichever path stored it, and the frame that shows the
     * applied sections records one entry.
     */

    describe('the add-one span', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        listenersUseRouteDataSync.clear();
        clearFFIMetrics();
        setAppMetricsEnabled(true);
        // A span left open by an earlier case would be completed here instead.
        completeFlow(FLOW_ADD_ONE);
        clearFFIMetrics();
        resetGlobalSyncState();
        setFeedHeadIds([]);
        idle = stubIdleScheduler('immediate');
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
        useSyncDateRange.setState({ oldest: '2026-01-01', newest: '2026-03-31' });
        // The engine stored the track before the sync looked, so nothing is owed.
        mockGetGpsFetchCandidates.mockReturnValue([]);
        (getEngine as jest.Mock).mockReturnValue({ getFeedCards: () => [], subscribe });
        (getNativeModule as jest.Mock).mockReturnValue({
          engine: {
            getActivityIds: () => ['harbour-swim'],
            getActivityCount: () => 2,
            getStats: () => ({ libraryCount: 2 }),
            getGpsFetchCandidates: mockGetGpsFetchCandidates,
            getUnprocessedStrengthIds: () => [],
            batchFetchOwedFitFiles: () => 0,
            pollSectionDetection: () => 'idle',
            getSectionDetectionProgress: () => null,
            subscribe,
          },
        });
      });

      afterEach(() => {
        setAppMetricsEnabled(false);
        idle.restore();
        jest.restoreAllMocks();
      });

      it('records one entry for a track the engine stored outside the sync download', async () => {
        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        announceTrackStored('ridge-climb');
        completeFlow(FLOW_ADD_ONE);

        expect(mockFetchApiGpsUseRouteDataSync).not.toHaveBeenCalled();
        expect(addOneEntries()).toHaveLength(1);
      });

      it('records nothing on a second frame after the one that completed the span', async () => {
        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        announceTrackStored('ridge-climb');
        completeFlow(FLOW_ADD_ONE);
        completeFlow(FLOW_ADD_ONE);

        expect(addOneEntries()).toHaveLength(1);
      });

      it('records nothing for a frame with no stored track', async () => {
        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        completeFlow(FLOW_ADD_ONE);

        expect(addOneEntries()).toEqual([]);
      });

      it('stops marking once the sync hook unmounts', async () => {
        const { unmount } = await renderHook(() => useRouteDataSync(true));
        await act(async () => {});
        await act(async () => unmount());

        announceTrackStored('ridge-climb');
        completeFlow(FLOW_ADD_ONE);

        expect(addOneEntries()).toEqual([]);
      });

      it('marks once for a track the sync download stored, with no second span', async () => {
        mockGetGpsFetchCandidates.mockReturnValue([
          { activityId: 'ridge-climb', sportType: 'Ride' },
        ]);
        mockFetchApiGpsUseRouteDataSync.mockImplementationOnce(async () => {
          announceTrackStored('ridge-climb');
          return undefined;
        });
        await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        expect(mockFetchApiGpsUseRouteDataSync).toHaveBeenCalledTimes(1);
        completeFlow(FLOW_ADD_ONE);
        completeFlow(FLOW_ADD_ONE);

        expect(addOneEntries()).toHaveLength(1);
      });
    });
  });

  describe('routeSyncRecoveryFollow', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/features/routes/lib/gpsFetch', 4);
      useVariant('@/features/routes/lib/tilePass', 1);
      useVariant('@/features/routes/lib/timeStreamBackfill', 1);
      useVariant('@/features/routes/lib/detectionRun', 1);
    });

    /**
     * Scenario: a launch with no new GPS and a dirty section catalogue resumes a
     * detection run and follows it.
     *
     * Expected behaviour: the follow is given the shared foreground budget and a
     * progress callback, so the same run is judged the same way as when another
     * screen follows it, and the banner percent moves with the run.
     */

    describe('the route sync recovery follow', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        mockSettle.promise = new Promise((resolve) => {
          mockSettle.resolve = resolve;
        });
        resetGlobalSyncState();
        idle = stubIdleScheduler('immediate');
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
        (getNativeModule as jest.Mock).mockReturnValue({
          engine: {
            getActivityCount: () => 0,
            getStats: () => ({ libraryCount: 1 }),
            getGpsFetchCandidates: () => [],
            getUnprocessedStrengthIds: () => [],
            batchFetchOwedFitFiles: () => 0,
            pollSectionDetection: () => 'idle',
            getSectionDetectionProgress: () => ({ phase: 'analysing', percent: 40 }),
            subscribe: () => () => {},
          },
        });
      });

      afterEach(() => {
        idle.restore();
        jest.restoreAllMocks();
      });

      it('follows with the shared budget and moves the percent on a tick', async () => {
        const { result } = await renderHook(() => useRouteDataSync(true));
        await act(async () => {});

        const options = (followDetection as jest.Mock).mock.calls[0]?.[1];
        expect(options.timeoutMs).toBe(DETECTION_FOREGROUND_MS);
        expect(typeof options.onProgress).toBe('function');

        await act(() => options.onProgress({ phase: 'analysing', percent: 40 }));
        expect(result.current.progress).toMatchObject({ status: 'computing', percent: 30 });
      });
    });
  });
});
