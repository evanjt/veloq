/**
 * Scenario: the sync tree mounts at launch beside every other reader of the
 * activity window.
 * Expected behaviour: it invalidates nothing before the engine has spoken, it
 * writes no metrics Rust already stored with the page, and a route-settings
 * change does not re-render it.
 */

import React from 'react';
import { act, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { stubIdleScheduler, type IdleScheduler } from '@/__tests__/__shared__/idleScheduler';
import { feedCard } from '@/__tests__/__shared__/feedCard';

import { GlobalDataSync } from '@/composition/GlobalDataSync';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import {
  IDLE_EXTENDED_FETCH,
  PICKUP_DEADLINE_MS,
  isExtendedFetchRunning,
} from '@/shared/app/extendedFetch';
import { SyncState } from 'veloqrs';
import { formatLocalDate } from '@/shared/time/localDay';
import { useRouteDataSync } from '@/features/routes/hooks/useRouteDataSync';
import { resetGlobalSyncState } from '@/features/routes/hooks/useRouteSyncContext';
import { getEngine, getNativeModule } from '@/shared/native/engine';
import { onBackupReconnect } from '@/features/settings/lib/autobackup';

/**
 * Whether the block running drives the real route sync pass. When it does, the activity hooks
 * and the route sync hook are the real ones and the hooks around the pass are mocked; otherwise
 * the reverse.
 */
let mockBodies = false;

/** A module that is `mocked` while `mocking()` holds and the real one otherwise. */
function mockSwitched<T extends Record<string, unknown>>(
  path: string,
  mocked: T,
  mocking: () => boolean
): T {
  return new Proxy(mocked, {
    get: (target, key) =>
      mocking() ? target[key as string] : jest.requireActual(path)[key as string],
  });
}

jest.mock('@/features/activity/hooks', () =>
  mockSwitched(
    '@/features/activity/hooks',
    {
      useActivityWindowRequest: jest.fn(),
      useActivityBoundsCache: jest.fn(() => ({ progress: { status: 'idle' } })),
    },
    () => !mockBodies
  )
);
jest.mock('@/features/routes/hooks/useRouteDataSync', () =>
  mockSwitched(
    '@/features/routes/hooks/useRouteDataSync',
    { useRouteDataSync: jest.fn(() => ({ progress: { status: 'idle' }, isSyncing: false })) },
    () => !mockBodies
  )
);
jest.mock('@/features/routes/hooks/useSectionHealthCheck', () => ({
  useSectionHealthCheck: jest.fn(),
}));
jest.mock('@/shared/native/useEngineSync', () => ({ useEngineSync: jest.fn() }));
jest.mock('@/shared/native/useSyncAuthExpiry', () => ({ useSyncAuthExpiry: jest.fn() }));
jest.mock('@/shared/native/usePushedWritesOnForeground', () =>
  mockSwitched(
    '@/shared/native/usePushedWritesOnForeground',
    { usePushedWritesOnForeground: jest.fn() },
    () => mockBodies
  )
);
jest.mock('@/features/strength/hooks/useExerciseSets', () =>
  mockSwitched(
    '@/features/strength/hooks/useExerciseSets',
    { useStrengthReconnect: jest.fn(), useStrengthRemoteWrites: jest.fn() },
    () => mockBodies
  )
);
jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () =>
  mockSwitched(
    '@/features/activity/hooks/useMapPreviewCoordinates',
    { useMutatedPreviewTracks: jest.fn(), useStoredPreviewTracks: jest.fn() },
    () => mockBodies
  )
);
jest.mock('@/features/routes/lib/timeStreamBackfill', () =>
  mockSwitched(
    '@/features/routes/lib/timeStreamBackfill',
    {
      backfillTimeStreams: jest.fn(async () => ({ total: 0, remaining: 0 })),
      timeStreamsProgress: jest.fn(),
    },
    () => mockBodies
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, getNativeModule: jest.fn(), isEngineReady: () => getEngine() != null };
});
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/features/settings/lib/notifications/notificationService', () => ({
  updateSyncNotification: jest.fn(),
  dismissSyncNotification: jest.fn(),
}));
jest.mock('@/features/settings/lib/autobackup', () => ({
  onSyncComplete: jest.fn(),
  onBackupReconnect: jest.fn(),
}));
// The tree mounts under NetworkProvider in the app. Here only the value the
// reconnect subscribers read is needed, not the NetInfo listener behind it.
jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ isOnline: true, hasReading: true }),
  useIsOnline: () => mockOnline,
}));
let mockOnline = true;
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
const mockFetchApiGps = jest.fn(async (..._args: unknown[]) => undefined);
const mockFetchDemoGps = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('@/features/routes/lib/gpsFetch', () => ({
  fetchDemoGps: mockFetchDemoGps,
  fetchApiGps: mockFetchApiGps,
}));

let client: QueryClient;

beforeEach(() => {
  mockBodies = false;
  mockOnline = true;
});

describe('GlobalDataSync', () => {
  const mockUseRouteDataSync = useRouteDataSync as jest.MockedFunction<typeof useRouteDataSync>;
  const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

  /** What `useSyncStatus` reads, and the listeners it registers for a re-read. */
  let syncing = false;
  const syncListeners: (() => void)[] = [];

  function announceSync(nowSyncing: boolean) {
    syncing = nowSyncing;
    syncListeners.forEach((listener) => listener());
  }

  const engine = {
    triggerRefresh: jest.fn(),
    getPaceCurve: jest.fn((): { criticalSpeed: number; endDate: string } | null => null),
    syncPaceCurve: jest.fn(),
    getSyncStatus: jest.fn(() => ({ state: syncing ? SyncState.Syncing : SyncState.Idle })),
    subscribe: jest.fn((_channel: string, listener: () => void) => {
      syncListeners.push(listener);
      return () => {};
    }),
  };

  function renderSyncTree() {
    return render(
      React.createElement(QueryClientProvider, { client }, React.createElement(GlobalDataSync))
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
    mockUseRouteDataSync.mockReturnValue({ progress: { status: 'idle' } } as ReturnType<
      typeof useRouteDataSync
    >);
    engine.getPaceCurve.mockReturnValue(null);
    mockUseRouteDataSync.mockReturnValue({
      progress: { status: 'idle' },
      isSyncing: false,
    } as unknown as ReturnType<typeof useRouteDataSync>);
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    syncListeners.length = 0;
    syncing = false;
    useSyncDateRange.setState({ extendedFetch: IDLE_EXTENDED_FETCH });
    mockOnline = true;
  });

  afterEach(() => {
    client.clear();
  });

  it('asks the backup for an owed copy on the offline to online edge, once', async () => {
    const view = await renderSyncTree();
    expect(onBackupReconnect).not.toHaveBeenCalled();

    mockOnline = false;
    await view.rerender(
      React.createElement(QueryClientProvider, { client }, React.createElement(GlobalDataSync))
    );
    expect(onBackupReconnect).not.toHaveBeenCalled();

    mockOnline = true;
    await view.rerender(
      React.createElement(QueryClientProvider, { client }, React.createElement(GlobalDataSync))
    );
    await view.rerender(
      React.createElement(QueryClientProvider, { client }, React.createElement(GlobalDataSync))
    );
    expect(onBackupReconnect).toHaveBeenCalledTimes(1);
  });

  it('expires an accepted window when the mounted sync tree sees no pickup', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(0);
    try {
      await renderSyncTree();
      await act(() => useSyncDateRange.getState().windowAccepted());
      await act(() => jest.advanceTimersByTime(PICKUP_DEADLINE_MS - 1));
      expect(useSyncDateRange.getState().extendedFetch.phase).toBe('awaitingPickup');
      await act(() => jest.advanceTimersByTime(1));
      expect(useSyncDateRange.getState().extendedFetch.phase).toBe('expired');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the widened range running while the engine still holds the slot', async () => {
    await renderSyncTree();

    await act(() => {
      useSyncDateRange.getState().windowAccepted();
      announceSync(true);
    });

    expect(isExtendedFetchRunning(useSyncDateRange.getState().extendedFetch)).toBe(true);

    await act(() => announceSync(false));

    expect(isExtendedFetchRunning(useSyncDateRange.getState().extendedFetch)).toBe(false);
  });
});

/**
 * Scenario: every stored page announces `activities`, and the sync tree used
 * to answer each announcement by reading and parsing every activity body in
 * the athlete's whole window, to use only its length and its identity.
 *
 * Expected behaviour: a live library runs one route sync pass per
 * announcement from the engine's own candidate read and reads no feed card.
 * Demo mode pulls no census, so its pass reads the fixtures' cards.
 */
describe('the sync tree on an activities announcement', () => {
  const listeners = new Map<string, Set<() => void>>();

  function announce(channel: string) {
    listeners.get(channel)?.forEach((listener) => listener());
  }

  const fixtureCards = [
    feedCard({ id: 'kite-1', sportType: 'Ride', hasGps: true }),
    feedCard({ id: 'kite-2', sportType: 'Run', hasGps: false }),
  ];

  const fakeEngine = {
    getFeedCards: jest.fn((_oldest: number, _newest: number) => fixtureCards),
    // No track has landed yet, which is when a first sync owes its pass.
    getActivityCount: jest.fn(() => 0),
    getStats: jest.fn(() => ({ libraryCount: 2 })),
    getActivityIds: jest.fn((): string[] => []),
    getGpsFetchCandidates: jest.fn((_oldest: string, _newest: string) => []),
    getUnprocessedStrengthIds: jest.fn((): string[] => []),
    batchFetchOwedFitFiles: jest.fn(() => 0),
    pollSectionDetection: jest.fn(() => 'idle'),
    getSectionDetectionProgress: jest.fn(() => null),
    syncActivitiesWindow: jest.fn(() => 'notOwed'),
    getSyncStatus: jest.fn(() => null),
    triggerRefresh: jest.fn(),
    subscribe: jest.fn((channel: string, listener: () => void) => {
      const set = listeners.get(channel) ?? new Set();
      set.add(listener);
      listeners.set(channel, set);
      return () => set.delete(listener);
    }),
  };

  let idle: IdleScheduler;

  async function mountSyncTree() {
    await render(
      React.createElement(QueryClientProvider, { client }, React.createElement(GlobalDataSync))
    );
    await act(async () => {});
    await act(async () => {});
  }

  async function announceActivities() {
    await act(async () => {
      announce('activities');
    });
    await act(async () => {});
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockBodies = true;
    listeners.clear();
    resetGlobalSyncState();
    idle = stubIdleScheduler('immediate');
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    fakeEngine.getStats.mockReturnValue({ libraryCount: 2 });
    fakeEngine.getFeedCards.mockReturnValue(fixtureCards);
    (getEngine as jest.Mock).mockReturnValue(fakeEngine);
    (getNativeModule as jest.Mock).mockReturnValue({ engine: fakeEngine });
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: false, athleteId: 'i1' });
    useSyncDateRange.setState({ oldest: '2026-01-01', newest: '2026-03-31' });
  });

  afterEach(() => {
    idle.restore();
    client.clear();
  });

  it('runs one route pass per announcement and reads no feed card', async () => {
    await mountSyncTree();
    const passesAtMount = fakeEngine.getGpsFetchCandidates.mock.calls.length;
    expect(passesAtMount).toBe(1);

    await announceActivities();
    await announceActivities();
    await announceActivities();

    expect(fakeEngine.getGpsFetchCandidates).toHaveBeenCalledTimes(passesAtMount + 3);
    expect(fakeEngine.getGpsFetchCandidates).toHaveBeenLastCalledWith(
      '2026-01-01',
      formatLocalDate(new Date())
    );
    expect(fakeEngine.getFeedCards).not.toHaveBeenCalled();
  });

  it('still asks the engine for the selected window', async () => {
    await mountSyncTree();

    expect(fakeEngine.syncActivitiesWindow).toHaveBeenCalledWith('2026-01-01', '2026-03-31');
  });

  it('hands the demo fixtures from the feed cards to the demo download', async () => {
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: true, athleteId: 'demo' });
    await mountSyncTree();
    mockFetchDemoGps.mockClear();

    await announceActivities();

    expect(fakeEngine.getFeedCards).toHaveBeenCalled();
    expect(fakeEngine.getGpsFetchCandidates).not.toHaveBeenCalled();
    const handed = mockFetchDemoGps.mock.calls[0]?.[0] as { activityId: string }[];
    expect(handed.map((c) => c.activityId)).toEqual(['kite-1']);
  });
});
