/**
 * Scenario: a foreground sync settles while the feed is scrolling. The widget
 * refresh reads the insights bundle, ranks it in JavaScript and composes the
 * snapshot, about 65 ms of engine calls in one task, and it ran inside the
 * effect that fans the settle out to every screen.
 *
 * Expected behaviour: the settle leaves the widget write to the next idle
 * period, settles that land before it share one write, and the write still
 * happens when the hook unmounts first. Backgrounding writes at once, because
 * the process may freeze before an idle tick, and the write it makes stands in
 * for the one still waiting.
 */

import { AppState } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { FfiStartOutcome, SyncState, type SyncStatus } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';

import { stubIdleScheduler, type IdleScheduler } from '@/__tests__/__shared__/idleScheduler';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

const mockEngine = {
  syncNow: jest.fn(),
  triggerRefresh: jest.fn(),
  eventsAreLive: () => true,
  subscribe: jest.fn(() => () => {}),
  getInsightsData: jest.fn(),
  composeWidgetSnapshot: jest.fn(),
  setWidgetContext: jest.fn(),
};

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  isEngineReady: () => true,
}));

let mockStatus: SyncStatus | null = null;
jest.mock('@/shared/native/useSyncStatus', () => ({
  useSyncState: () => mockStatus?.state ?? null,
  useSyncLastError: () => mockStatus?.lastError,
}));

jest.mock('@/shared/app/NetworkContext', () => ({
  useNetwork: () => ({ isOnline: true, hasReading: true }),
  useIsOnline: () => true,
}));

jest.mock('@/features/maps/lib/basemapFlush', () => ({ flushBasemapSidecars: jest.fn() }));
jest.mock('@/features/settings/lib/autobackup', () => ({ onAppBackground: jest.fn() }));

// The widget module is installed where the platform installs it, so the
// preset's stand-ins for every other native module stay in place. The bridge
// reads it once at import, which is why the modules under test are required
// below rather than imported above.
const mockWidget = {
  writeSnapshot: jest.fn(),
  clearSnapshot: jest.fn(),
  reloadWidgets: jest.fn(),
  publishRecordShortcuts: jest.fn(),
};
(globalThis as unknown as { expo: { modules: Record<string, unknown> } }).expo.modules.VeloqWidget =
  mockWidget;

const { handleAppBackground } =
  require('@/composition/appBackground') as typeof import('@/composition/appBackground');
const { engineSyncHooks } =
  require('@/composition/featureHooks') as typeof import('@/composition/featureHooks');
const { useEngineSync } =
  require('@/shared/native/useEngineSync') as typeof import('@/shared/native/useEngineSync');

const syncing: SyncStatus = {
  state: SyncState.Syncing,
  inFlight: 1,
  completed: 0,
  total: 1,
  stepItemsDone: 0,
  stepItemsTotal: 0,
  heldBackInLastDownload: 0,
};

const idle: SyncStatus = {
  state: SyncState.Idle,
  inFlight: 0,
  completed: 0,
  total: 0,
  stepItemsDone: 0,
  stepItemsTotal: 0,
  heldBackInLastDownload: 0,
};

async function runSync(rerender: (props: undefined) => void): Promise<void> {
  mockStatus = syncing;
  await act(() => rerender(undefined));
  mockStatus = idle;
  await act(() => rerender(undefined));
}

let idleScheduler: IdleScheduler;

beforeEach(() => {
  jest.clearAllMocks();
  idleScheduler = stubIdleScheduler('queued');
  mockStatus = null;
  mockEngine.syncNow.mockReturnValue(FfiStartOutcome.Started);
  mockEngine.getInsightsData.mockReturnValue(null);
  mockEngine.composeWidgetSnapshot.mockReturnValue('{"schemaVersion":12}');
  mockEngine.setWidgetContext.mockReturnValue(true);
  useAuthStore.setState({
    isAuthenticated: true,
    isDemoMode: false,
    isLoading: false,
    authMethod: 'apiKey',
  });
});

afterEach(() => {
  // Drain whatever a test left waiting, so it cannot hold the next one's write.
  idleScheduler.flush();
  idleScheduler.restore();
});

describe('widget refresh after a sync settles', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('composes nothing when a foreground sync settles, and not on an idle tick', async () => {
    const { rerender } = await renderHook(() => useEngineSync(engineSyncHooks));

    await runSync(rerender);
    await act(() => idleScheduler.flush());

    expect(mockEngine.getInsightsData).not.toHaveBeenCalled();
    expect(mockWidget.writeSnapshot).not.toHaveBeenCalled();
  });

  it('writes the synced figures once on backgrounding', async () => {
    const { rerender } = await renderHook(() => useEngineSync(engineSyncHooks));

    await runSync(rerender);
    handleAppBackground();
    await act(async () => {
      jest.advanceTimersByTime(60 * 60 * 1000);
      idleScheduler.flush();
    });

    expect(mockEngine.getInsightsData).toHaveBeenCalledTimes(1);
    expect(mockWidget.writeSnapshot).toHaveBeenCalledTimes(1);
  });

  it('writes after a long idle in the foreground, even once the hook is gone', async () => {
    const { rerender, unmount } = await renderHook(() => useEngineSync(engineSyncHooks));

    await runSync(rerender);
    await unmount();
    await act(async () => {
      jest.advanceTimersByTime(60 * 60 * 1000);
      idleScheduler.flush();
    });

    expect(mockWidget.writeSnapshot).toHaveBeenCalledTimes(1);
  });

  it('writes at once for a settle that lands in the background', async () => {
    const { rerender } = await renderHook(() => useEngineSync(engineSyncHooks));
    const original = AppState.currentState;
    (AppState as { currentState: string }).currentState = 'background';

    await runSync(rerender);
    (AppState as { currentState: typeof original }).currentState = original;

    expect(mockWidget.writeSnapshot).toHaveBeenCalledTimes(1);
  });
});
