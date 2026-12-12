import { act, renderHook } from '@testing-library/react-native';
import { getEngine } from '@/shared/native/engine';
import {
  TRACK_STAGE_REREAD_MS,
  useSyncLastError,
  useSyncState,
  useSyncStatus,
  useTrackStage,
  useTrackStep,
  SYNC_RUNNING_REREAD_MS,
} from '@/shared/native/useSyncStatus';
import { SyncState, FfiTrackStep, type SyncStatus, type FfiTrackStage, FfiSyncStep } from 'veloqrs';

jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  const over = stub.namespacesOver(() => require('@/shared/native/engine').getEngine());
  return stub.withOverrides({
    ...over,
    sync: {
      ...over.sync,
      getSyncStatus: (...args: unknown[]) =>
        mockNamespaceStatus.value ??
        (over.sync.getSyncStatus as (...a: unknown[]) => unknown)(...args),
    },
  });
});

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

const mockNamespaceStatus: { value?: unknown } = {};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

function status(state: SyncStatus['state'], completed: number): SyncStatus {
  return {
    state,
    completed,
    total: 3,
    inFlight: state === SyncState.Syncing ? 1 : 0,
    lastError: undefined,
  } as unknown as SyncStatus;
}

function fakeEngine(first: SyncStatus) {
  const listeners = new Map<string, Set<() => void>>();
  let snapshot = first;
  return {
    listeners,
    setSnapshot: (s: SyncStatus) => {
      snapshot = s;
    },
    announce: (event: string) => listeners.get(event)?.forEach((cb) => cb()),
    getSyncStatus: jest.fn(() => snapshot),
    subscribe: jest.fn((event: string, cb: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(cb);
      return () => listeners.get(event)?.delete(cb);
    }),
  };
}

function downloading(completed: number, total: number): FfiTrackStage {
  return {
    step: FfiTrackStep.Downloading,
    completed,
    total,
    percent: Math.round((completed / total) * 100),
  };
}

function settledWith(tracks: FfiTrackStage | undefined): SyncStatus {
  return { ...status(SyncState.Idle, 3), tracks } as SyncStatus;
}

function statusSyncStatusReadsOnce(state: SyncStatus['state'], completed: number): SyncStatus {
  return { state, completed, total: 7, inFlight: 0, lastError: undefined } as unknown as SyncStatus;
}

function fakeEngineSyncStatusReadsOnce(first: SyncStatus) {
  const listeners = new Map<string, Set<() => void>>();
  let current = first;
  return {
    listeners,
    liveListeners: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
    setSnapshot: (s: SyncStatus) => {
      current = s;
    },
    announce: (event: string) => listeners.get(event)?.forEach((cb) => cb()),
    getSyncStatus: jest.fn(() => current),
    subscribe: jest.fn((event: string, cb: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(cb);
      return () => listeners.get(event)?.delete(cb);
    }),
  };
}

function statusSyncLineSurvivesLostSettle(state: SyncStatus['state']): SyncStatus {
  return {
    state,
    step: state === SyncState.Syncing ? FfiSyncStep.Activities : undefined,
    completed: 0,
    total: 7,
    inFlight: 0,
    lastError: undefined,
  } as unknown as SyncStatus;
}

function liveEngine(first: SyncStatus) {
  let current = first;
  return {
    setSnapshot: (s: SyncStatus) => {
      current = s;
    },
    eventsAreLive: jest.fn(() => true),
    getSyncStatus: jest.fn(() => current),
    subscribe: jest.fn(() => () => {}),
  };
}

describe('useSyncStatus', () => {
  describe('useSyncStatus', () => {
    /**
     * Scenario: a sync runs on a Rust thread. The hook used to re-read a status
     * snapshot every 1.5 s because Rust had no way to announce a step or a settle,
     * so every counter and the terminal state reached the screen a cadence late.
     *
     * Expected behaviour: the hook reads once at mount and then only when the
     * engine announces, and makes no engine call at all on a timer.
     */

    // The sync namespace answers through the engine handle unless a test sets its
    // own status here, so the handle and the namespace can be told apart.

    beforeEach(() => {
      jest.useFakeTimers();
      jest.clearAllMocks();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    vaultIt('reads once at mount and never on a timer while idle', async () => {
      const engine = fakeEngine(status(SyncState.Idle, 0));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      const { result } = await renderHook(() => useSyncStatus());
      expect(result.current?.state).toBe(SyncState.Idle);
      expect(engine.getSyncStatus).toHaveBeenCalledTimes(1);

      await act(() => {
        jest.advanceTimersByTime(30_000);
      });
      expect(engine.getSyncStatus).toHaveBeenCalledTimes(1);
    });

    it('reads the status through the sync namespace, not the handle', async () => {
      const engine = fakeEngine(status(SyncState.Idle, 0));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
      mockNamespaceStatus.value = status(SyncState.Syncing, 2);
      try {
        const { result } = await renderHook(() => useSyncStatus());
        expect(result.current?.state).toBe(SyncState.Syncing);
        expect(result.current?.completed).toBe(2);
        expect(engine.getSyncStatus).not.toHaveBeenCalled();
      } finally {
        delete mockNamespaceStatus.value;
      }
    });

    it('re-reads when the engine announces a step', async () => {
      const engine = fakeEngine(status(SyncState.Syncing, 0));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      const { result } = await renderHook(() => useSyncStatus());
      engine.setSnapshot(status(SyncState.Syncing, 2));
      await act(() => {
        engine.announce('syncProgress');
      });

      expect(result.current?.completed).toBe(2);
    });

    it('re-reads when the engine announces the settle', async () => {
      const engine = fakeEngine(status(SyncState.Syncing, 0));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      const { result } = await renderHook(() => useSyncStatus());
      engine.setSnapshot(status(SyncState.Idle, 3));
      await act(() => {
        engine.announce('syncSettled');
      });

      expect(result.current?.state).toBe(SyncState.Idle);
    });

    vaultIt('drops its subscriptions on unmount', async () => {
      const engine = fakeEngine(status(SyncState.Idle, 0));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      const { unmount } = await renderHook(() => useSyncStatus());
      await unmount();

      const live = [...engine.listeners.values()].reduce((n, set) => n + set.size, 0);
      expect(live).toBe(0);
    });

    vaultIt('does not re-render a state consumer for progress within the same state', async () => {
      const engine = fakeEngine(status(SyncState.Syncing, 0));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
      let renders = 0;
      const { result } = await renderHook(() => {
        renders += 1;
        return useSyncState();
      });
      const first = renders;

      engine.setSnapshot(status(SyncState.Syncing, 2));
      await act(() => engine.announce('syncProgress'));
      expect(result.current).toBe(SyncState.Syncing);
      expect(renders).toBe(first);

      engine.setSnapshot(status(SyncState.Idle, 3));
      await act(() => engine.announce('syncSettled'));
      expect(result.current).toBe(SyncState.Idle);
      expect(renders).toBe(first + 1);
    });

    vaultIt(
      'does not re-render a last-error consumer for progress while the error is unchanged',
      async () => {
        const engine = fakeEngine(status(SyncState.Syncing, 0));
        mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
        let renders = 0;
        const { result } = await renderHook(() => {
          renders += 1;
          return useSyncLastError();
        });
        const first = renders;

        engine.setSnapshot(status(SyncState.Syncing, 2));
        await act(() => engine.announce('syncProgress'));
        expect(renders).toBe(first);
        expect(result.current).toBeUndefined();

        engine.setSnapshot({ ...status(SyncState.Idle, 2), lastError: 'offline' } as SyncStatus);
        await act(() => engine.announce('syncSettled'));
        expect(result.current).toBe('offline');
        expect(renders).toBe(first + 1);
      }
    );

    vaultIt(
      'follows a GPS pass the engine started after the sync settled, and stops with it',
      async () => {
        const engine = fakeEngine(settledWith(undefined));
        mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
        const { result } = await renderHook(() => useTrackStage());
        expect(result.current).toBeNull();

        engine.setSnapshot(settledWith(downloading(0, 12)));
        await act(() => engine.announce('syncProgress'));
        expect(result.current).toEqual(downloading(0, 12));

        // The pass announces only that it started, so its progress is read on the timer.
        engine.setSnapshot(settledWith(downloading(6, 12)));
        await act(() => {
          jest.advanceTimersByTime(TRACK_STAGE_REREAD_MS);
        });
        expect(result.current).toEqual(downloading(6, 12));

        engine.setSnapshot(settledWith(undefined));
        await act(() => {
          jest.advanceTimersByTime(TRACK_STAGE_REREAD_MS);
        });
        expect(result.current).toBeNull();

        const reads = engine.getSyncStatus.mock.calls.length;
        await act(() => {
          jest.advanceTimersByTime(30_000);
        });
        expect(engine.getSyncStatus).toHaveBeenCalledTimes(reads);
      }
    );

    vaultIt('wakes no reader for a timed read that found the stage where it was', async () => {
      const engine = fakeEngine(settledWith(downloading(2, 12)));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
      let renders = 0;
      await renderHook(() => {
        renders += 1;
        return useSyncStatus();
      });
      const first = renders;

      engine.setSnapshot(settledWith(downloading(2, 12)));
      await act(() => {
        jest.advanceTimersByTime(TRACK_STAGE_REREAD_MS * 4);
      });

      expect(engine.getSyncStatus.mock.calls.length).toBeGreaterThan(1);
      expect(renders).toBe(first);
    });

    vaultIt('reports the track step alone, so progress alone does not re-render', async () => {
      const engine = fakeEngine(settledWith(downloading(0, 12)));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
      let renders = 0;
      const { result } = await renderHook(() => {
        renders += 1;
        return useTrackStep();
      });
      expect(result.current).toBe(FfiTrackStep.Downloading);
      const before = renders;

      engine.setSnapshot(settledWith(downloading(6, 12)));
      await act(() => {
        jest.advanceTimersByTime(TRACK_STAGE_REREAD_MS);
      });
      expect(renders).toBe(before);

      engine.setSnapshot(settledWith({ ...downloading(0, 0), step: FfiTrackStep.Held }));
      await act(() => {
        jest.advanceTimersByTime(TRACK_STAGE_REREAD_MS);
      });
      expect(result.current).toBe(FfiTrackStep.Held);
    });
  });

  describe('syncStatusReadsOnce', () => {
    /**
     * Scenario: seven components mount `useSyncStatus`, and Rust announces per sync
     * step. A per-instance subscription read the engine once per component per
     * event, so a single step cost seven blocking FFI calls.
     *
     * Expected behaviour: one engine read per announcement no matter how many
     * components are mounted, and the subscription drops when the last one goes.
     */

    beforeEach(() => jest.clearAllMocks());

    it('reads once per announcement with seven components mounted', async () => {
      const engine = fakeEngineSyncStatusReadsOnce(statusSyncStatusReadsOnce(SyncState.Syncing, 0));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      const mounted = [];
      for (let i = 0; i < 7; i++) mounted.push(await renderHook(() => useSyncStatus()));
      expect(engine.getSyncStatus).toHaveBeenCalledTimes(1);
      expect(engine.subscribe).toHaveBeenCalledTimes(4);

      engine.setSnapshot(statusSyncStatusReadsOnce(SyncState.Syncing, 4));
      await act(() => engine.announce('syncProgress'));

      expect(engine.getSyncStatus).toHaveBeenCalledTimes(2);
      mounted.forEach(({ result }) => expect(result.current?.completed).toBe(4));

      mounted.forEach(({ unmount }) => unmount());
      expect(engine.liveListeners()).toBe(0);
    });

    it('keeps reading for the survivors when one of several unmounts', async () => {
      const engine = fakeEngineSyncStatusReadsOnce(statusSyncStatusReadsOnce(SyncState.Idle, 0));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      const first = await renderHook(() => useSyncStatus());
      const second = await renderHook(() => useSyncStatus());
      await first.unmount();

      engine.setSnapshot(statusSyncStatusReadsOnce(SyncState.Syncing, 1));
      await act(() => engine.announce('sync'));

      expect(second.result.current?.completed).toBe(1);
      await second.unmount();
    });

    it('attaches on a later subscriber when the engine was not open yet', async () => {
      mockGetEngine.mockReturnValue(null as unknown as ReturnType<typeof getEngine>);
      const early = await renderHook(() => useSyncStatus());
      expect(early.result.current).toBeNull();

      const engine = fakeEngineSyncStatusReadsOnce(statusSyncStatusReadsOnce(SyncState.Syncing, 2));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
      const late = await renderHook(() => useSyncStatus());

      expect(late.result.current?.completed).toBe(2);
      await early.unmount();
      await late.unmount();
    });

    /**
     * Scenario: a sync fails and the banner shows its `lastError`. The athlete
     * restores a backup to recover, which replaces the database and announces
     * `syncReset`, but no sync step runs afterwards.
     *
     * Expected behaviour: the snapshot follows the database. A restore is a new
     * library, so the counts and the error from before it are gone.
     */

    it('re-reads after a restore, which announces syncReset and no sync step', async () => {
      const failed = {
        ...statusSyncStatusReadsOnce(SyncState.Idle, 3),
        lastError: 'connection reset',
      } as unknown as SyncStatus;
      const engine = fakeEngineSyncStatusReadsOnce(failed);
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      const mounted = await renderHook(() => useSyncStatus());
      expect(mounted.result.current?.lastError).toBe('connection reset');

      engine.setSnapshot(statusSyncStatusReadsOnce(SyncState.Idle, 0));
      await act(() => engine.announce('syncReset'));

      expect(mounted.result.current?.lastError).toBeUndefined();
      expect(mounted.result.current?.completed).toBe(0);

      await mounted.unmount();
      expect(engine.liveListeners()).toBe(0);
    });
  });
});

describe('syncLineSurvivesLostSettle', () => {
  /**
   * Scenario: the engine's observer is live, but the settle announcement never
   * reaches the listener map (it was queued under an observer that has since
   * been replaced, or dropped while the registration was cleared and set again).
   * The engine is idle and the stored status says so, yet the hook still holds
   * the last `Syncing` snapshot.
   *
   * Expected behaviour: a snapshot that says a sync is running is re-read on a
   * slow timer even when events are live, so the line leaves its step. Nothing
   * polls while the snapshot is idle.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  describe('the sync line when a settle announcement is lost', () => {
    it('leaves the running step once the engine is idle', async () => {
      const engine = liveEngine(statusSyncLineSurvivesLostSettle(SyncState.Syncing));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      const { result } = await renderHook(() => useSyncStatus());
      expect(result.current?.state).toBe(SyncState.Syncing);

      engine.setSnapshot(statusSyncLineSurvivesLostSettle(SyncState.Idle));
      await act(() => jest.advanceTimersByTime(SYNC_RUNNING_REREAD_MS));

      expect(result.current?.state).toBe(SyncState.Idle);
    });

    vaultIt('stops re-reading once the snapshot is idle', async () => {
      const engine = liveEngine(statusSyncLineSurvivesLostSettle(SyncState.Syncing));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      await renderHook(() => useSyncStatus());
      engine.setSnapshot(statusSyncLineSurvivesLostSettle(SyncState.Idle));
      await act(() => jest.advanceTimersByTime(SYNC_RUNNING_REREAD_MS));
      const reads = engine.getSyncStatus.mock.calls.length;

      await act(() => jest.advanceTimersByTime(SYNC_RUNNING_REREAD_MS * 5));

      expect(engine.getSyncStatus).toHaveBeenCalledTimes(reads);
      expect(jest.getTimerCount()).toBe(0);
    });

    vaultIt('never polls an engine that opened idle', async () => {
      const engine = liveEngine(statusSyncLineSurvivesLostSettle(SyncState.Idle));
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);

      await renderHook(() => useSyncStatus());
      await act(() => jest.advanceTimersByTime(SYNC_RUNNING_REREAD_MS * 5));

      expect(engine.getSyncStatus).toHaveBeenCalledTimes(1);
    });
  });
});
