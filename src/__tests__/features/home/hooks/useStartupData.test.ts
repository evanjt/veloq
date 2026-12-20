import { act, renderHook } from '@testing-library/react-native';
import { getEngine } from '@/shared/native/engine';
import { useStartupData } from '@/features/home/hooks/useStartupData';
import { useBestEffortsVisits } from '@/features/fitness/hooks/useBestEffortsVisit';
import { SyncState } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { stubIdleScheduler, type IdleScheduler } from '@/__tests__/__shared__/idleScheduler';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        ...require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ),
        decodeCoords: (encoded: string) => mockEncodedCoords.get(encoded) ?? [],
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        ...require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ),
        decodeCoords: () => [],
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        ...require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ),
        decodeCoords: jest.fn(() => [{ latitude: 1, longitude: 2 }]),
      }),
  ])
);

jest.mock('@/features/insights/lib/insightsParams', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/lib/insightsParams',
    [
      () => ({
        buildInsightsParams: () => ({}),
      }),
      () => jest.requireActual('@/features/insights/lib/insightsParams'),
    ]
  )
);

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const listeners = new Map<string, Set<() => void>>();

let syncState: SyncState = SyncState.Syncing;

let reads = 0;

let storedActivities = 1;

const mockEncodedCoords = new Map<string, { latitude: number; longitude: number }[]>();

let mockPreviewRecords: { activityId: string; encodedCoords: string }[] = [];

function engine() {
  return {
    getSyncStatus: () => ({ state: syncState }),
    getStartupData: () => {
      reads += 1;
      return {
        summaryCard: { currentWeek: { count: storedActivities } },
        previewTracks: mockPreviewRecords,
      };
    },
    subscribe: (event: string, cb: () => void) => {
      const forEvent = listeners.get(event) ?? new Set<() => void>();
      forEvent.add(cb);
      listeners.set(event, forEvent);
      return () => forEvent.delete(cb);
    },
  } as unknown as ReturnType<typeof getEngine>;
}

async function announce(event: string) {
  await act(() => {
    listeners.get(event)?.forEach((cb) => cb());
  });
  await act(() => {
    jest.runOnlyPendingTimers();
  });
}

type Listener = (payload?: { kind?: string }) => void;

const listenersUseStartupDataSummaryFollowsWellness = new Map<string, Set<Listener>>();

let ctl = 0;

let bestsNew = false;

function engineUseStartupDataSummaryFollowsWellness() {
  return {
    getSyncStatus: () => ({ state: syncState }),
    getStartupData: () => {
      reads += 1;
      return { summaryCard: { ctl }, previewTracks: [], hasNewBestEfforts: bestsNew };
    },
    subscribe: (event: string, cb: Listener) => {
      const forEvent =
        listenersUseStartupDataSummaryFollowsWellness.get(event) ?? new Set<Listener>();
      forEvent.add(cb);
      listenersUseStartupDataSummaryFollowsWellness.set(event, forEvent);
      return () => forEvent.delete(cb);
    },
  } as unknown as ReturnType<typeof getEngine>;
}

async function announceUseStartupDataSummaryFollowsWellness(
  event: string,
  payload?: { kind?: string }
) {
  await act(() => {
    listenersUseStartupDataSummaryFollowsWellness.get(event)?.forEach((cb) => cb(payload));
  });
  await act(() => {
    jest.runOnlyPendingTimers();
  });
}

const SUMMARY_CARD = { currentWeek: { count: 3 } };

let idle: IdleScheduler;

async function flushInteractions(): Promise<void> {
  await act(() => idle.flush());
}

let subscribers: (() => void)[] = [];

function bundle(previewIds: string[]) {
  return {
    summaryCard: SUMMARY_CARD,
    previewTracks: previewIds.map((id) => ({ activityId: id, encodedCoords: new Uint8Array([1]) })),
    remoteSearch: false,
  };
}

const engineUseStartupDataDeferredBundle = {
  getStartupData: jest.fn((_params: unknown, ids: string[]) => bundle(ids)),
  subscribe: jest.fn((_event: string, cb: () => void) => {
    subscribers.push(cb);
    return () => {};
  }),
};

afterAll(settleVariants);

describe('useStartupData', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('@/features/insights/lib/insightsParams', 0);
  });

  describe('startupDataReadCount', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the launch sync lands its pages one after another, and each one
     * announces `activities`. The startup bundle is a single FFI call that costs
     * 70 to 85 ms on the JS thread under the engine write lock, and a trace of a
     * real launch caught it running five times in the first four and a half
     * seconds for one screen's worth of data.
     *
     * Expected behaviour: the bundle is read once while a sync is in flight, and
     * again when that sync settles. Announcements outside a sync still refresh it,
     * because then they are the only signal there is.
     *
     * Scenario: the sync writes the athlete profile and wellness before any
     * activity, so the read at mount, and the one the wellness announcement
     * spends, see an empty library.
     *
     * Expected behaviour: a read that saw no activity does not spend the sync's one
     * read, so the first announcement of stored rows reads again and the card's
     * week and the feed's previews do not wait for the settle.
     */

    /**
     * Fire a channel, then let the deferred read run. Two acts, because the effect
     * the callback schedules is only flushed when the first one returns, and a
     * timer run inside it would come too early to see the interaction.
     */

    describe('useStartupData read count', () => {
      let unmountRendered: (() => void) | null = null;

      beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        listeners.clear();
        reads = 0;
        storedActivities = 1;
        mockEncodedCoords.clear();
        mockPreviewRecords = [];
        syncState = SyncState.Syncing;
        mockGetEngine.mockReturnValue(engine());
      });

      afterEach(async () => {
        // Unmount on the fake clock the test rendered on. Left to the testing
        // library's own cleanup, the unmount runs after `useRealTimers` has swapped
        // the clock out from under React, and an unmount that then has to wait on
        // React waits forever: three of these five tests spent the full 30 s hook
        // budget in that cleanup on the CI runner, twice, and never here.
        await act(() => {
          unmountRendered?.();
        });
        unmountRendered = null;
        jest.useRealTimers();
      });

      async function mount() {
        const rendered = await renderHook(() => useStartupData(['a1']));
        unmountRendered = rendered.unmount;
        await act(() => {
          jest.runOnlyPendingTimers();
        });
        return rendered;
      }

      vaultIt('reads once when a launch sync announces five times', async () => {
        await mount();

        for (let i = 0; i < 5; i += 1) await announce('activities');

        expect(reads).toBe(1);
      });

      it('reads again for the first stored rows when the read at mount saw an empty library', async () => {
        storedActivities = 0;
        await mount();
        expect(reads).toBe(1);

        storedActivities = 3;
        await announce('activities');
        expect(reads).toBe(2);

        await announce('activities');
        await announce('activities');
        expect(reads).toBe(2);
      });

      it('reads again when the sync settles, so the feed is not left stale', async () => {
        await mount();
        await announce('activities');
        expect(reads).toBe(1);

        syncState = SyncState.Idle;
        await announce('syncSettled');

        expect(reads).toBe(2);
      });

      vaultIt('still refreshes on an announcement outside a sync', async () => {
        syncState = SyncState.Idle;
        await mount();
        expect(reads).toBe(1);

        await announce('sections');

        expect(reads).toBe(2);
      });

      vaultIt('paints from the first read even though a sync is running', async () => {
        const { result } = await mount();

        expect(reads).toBe(1);
        expect(result.current.data).not.toBeNull();
      });

      vaultIt('does not read again when the settle brings nothing new to announce', async () => {
        syncState = SyncState.Idle;
        await mount();
        const after = reads;

        await announce('syncSettled');

        expect(reads).toBe(after);
      });

      it('retains an unchanged startup track while replacing its changed neighbour', async () => {
        syncState = SyncState.Idle;
        mockEncodedCoords.set('old', [{ latitude: 46.2, longitude: 7.3 }]);
        mockEncodedCoords.set('new', [{ latitude: 47.1, longitude: 7.3 }]);
        mockEncodedCoords.set('same', [{ latitude: 46.5, longitude: 7.3 }]);
        mockPreviewRecords = [
          { activityId: 'a1', encodedCoords: 'old' },
          { activityId: 'a2', encodedCoords: 'same' },
        ];
        const { result } = await mount();
        const firstA1 = result.current.data?.previewTracks.get('a1');
        const firstA2 = result.current.data?.previewTracks.get('a2');

        mockPreviewRecords = [
          { activityId: 'a1', encodedCoords: 'new' },
          { activityId: 'a2', encodedCoords: 'same' },
        ];
        await announce('sections');

        expect(result.current.data?.previewTracks.get('a1')).not.toBe(firstA1);
        expect(result.current.data?.previewTracks.get('a2')).toBe(firstA2);
      });
    });
  });

  describe('useStartupData.summaryFollowsWellness', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: a fresh install's first sync writes wellness before it finishes
     * landing activities. The startup bundle holds every announcement while a sync
     * is in flight, so the card kept the zeros of the read that ran before wellness
     * existed, and a pull to refresh reads queries the card is not painted from.
     *
     * Expected behaviour: wellness is written once per sync, not once per page, so
     * its announcement reads the bundle straight away rather than waiting for the
     * settle. A refresh reads it too, so the card and the Fitness screen cannot
     * disagree.
     */

    describe('the summary card follows the wellness it summarises', () => {
      let unmountRendered: (() => void) | null = null;

      beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        listenersUseStartupDataSummaryFollowsWellness.clear();
        reads = 0;
        ctl = 0;
        bestsNew = false;
        syncState = SyncState.Syncing;
        mockGetEngine.mockReturnValue(engineUseStartupDataSummaryFollowsWellness());
      });

      afterEach(async () => {
        await act(() => {
          unmountRendered?.();
        });
        unmountRendered = null;
        jest.useRealTimers();
      });

      async function mount() {
        const rendered = await renderHook(() => useStartupData(['a1']));
        unmountRendered = rendered.unmount;
        await act(() => {
          jest.runOnlyPendingTimers();
        });
        return rendered;
      }

      it('reads the bundle when wellness lands mid-sync, without waiting for the settle', async () => {
        const { result } = await mount();
        expect(reads).toBe(1);
        expect(result.current.data?.summaryCardData).toEqual({ ctl: 0 });

        ctl = 38;
        await announceUseStartupDataSummaryFollowsWellness('bodyStored', { kind: 'wellness' });

        expect(reads).toBe(2);
        expect(result.current.data?.summaryCardData).toEqual({ ctl: 38 });
      });

      it('reads the trophy state again when the sync judges a new best after its one read', async () => {
        const { result } = await mount();
        expect(result.current.data?.hasNewBestEfforts).toBe(false);

        bestsNew = true;
        await announceUseStartupDataSummaryFollowsWellness('bodyStored', {
          kind: 'best_efforts_seen',
        });

        expect(result.current.data?.hasNewBestEfforts).toBe(true);
      });

      it('reads again after a visit to Best efforts, which clears the trophy state', async () => {
        bestsNew = true;
        const { result } = await mount();
        expect(result.current.data?.hasNewBestEfforts).toBe(true);

        bestsNew = false;
        await act(() => {
          useBestEffortsVisits.setState((s) => ({ count: s.count + 1 }));
        });
        await act(() => {
          jest.runOnlyPendingTimers();
        });

        expect(result.current.data?.hasNewBestEfforts).toBe(false);
      });

      vaultIt('leaves a body of some other kind alone, so the hold still holds', async () => {
        await mount();
        expect(reads).toBe(1);

        await announceUseStartupDataSummaryFollowsWellness('bodyStored', {
          kind: 'activity_detail',
        });

        expect(reads).toBe(1);
      });

      it('reads the bundle when the feed refreshes, whatever the sync is doing', async () => {
        const { result } = await mount();
        expect(reads).toBe(1);

        ctl = 38;
        await act(() => {
          result.current.refresh();
        });
        await act(() => {
          jest.runOnlyPendingTimers();
        });

        expect(reads).toBe(2);
        expect(result.current.data?.summaryCardData).toEqual({ ctl: 38 });
      });
    });
  });
});

describe('useStartupData.deferredBundle', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('veloqrs', 2);
    useVariant('@/features/insights/lib/insightsParams', 1);
  });

  /**
   * Scenario: the feed's startup bundle was fetched inside a `useMemo`, so the
   * engine answered on the JavaScript thread during render, once on mount and
   * again on every activities and sections event. The bundle also carried the
   * whole insights record and the cached metric id list, neither of which the
   * feed draws.
   *
   * Expected behaviour: no engine call happens during render, several events
   * arriving before the deferred read runs cost one call rather than one each,
   * the last bundle stays on screen while the next read is pending, and the
   * record carries the summary card, preview tracks, sparklines and the search
   * offer, which is each thing the feed draws from it.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    subscribers = [];
    engineUseStartupDataDeferredBundle.getStartupData.mockImplementation(
      (_params: unknown, ids: string[]) => bundle(ids)
    );
    // Read through the import so it reaches the engine variant this block selected.
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineUseStartupDataDeferredBundle as unknown as ReturnType<typeof getEngine>
    );
    idle = stubIdleScheduler('queued');
  });

  afterEach(() => {
    idle.restore();
    jest.restoreAllMocks();
  });

  describe('useStartupData', () => {
    it('makes no engine call while the feed renders', async () => {
      const { result } = await renderHook(() => useStartupData(['a', 'b']));

      expect(engineUseStartupDataDeferredBundle.getStartupData).not.toHaveBeenCalled();
      expect(result.current.data).toBeNull();

      await flushInteractions();

      expect(engineUseStartupDataDeferredBundle.getStartupData).toHaveBeenCalledTimes(1);
      expect(result.current.data?.previewTracks.size).toBe(2);
    });

    it('costs one call when several engine events arrive before the read runs', async () => {
      await renderHook(() => useStartupData(['a']));
      await flushInteractions();
      expect(engineUseStartupDataDeferredBundle.getStartupData).toHaveBeenCalledTimes(1);

      await act(() => {
        for (const notify of subscribers) notify();
        for (const notify of subscribers) notify();
      });
      await flushInteractions();

      expect(engineUseStartupDataDeferredBundle.getStartupData).toHaveBeenCalledTimes(2);
    });

    it('reads the bundle once when a settle, wellness and an open land before the read runs', async () => {
      const handlers = new Map<string, (payload?: unknown) => void>();
      engineUseStartupDataDeferredBundle.subscribe.mockImplementation(
        (event: string, cb: (payload?: unknown) => void) => {
          handlers.set(event, cb);
          return () => {};
        }
      );
      const { result } = await renderHook(() => useStartupData(['a']));
      await flushInteractions();
      expect(result.current.data).not.toBeNull();
      const before = engineUseStartupDataDeferredBundle.getStartupData.mock.calls.length;

      await act(() => {
        handlers.get('syncSettled')?.();
        handlers.get('bodyStored')?.({ kind: 'wellness' });
        result.current.refresh();
      });
      await flushInteractions();

      expect(engineUseStartupDataDeferredBundle.getStartupData.mock.calls.length - before).toBe(1);
    });

    it('keeps the last bundle on screen while the next read is pending', async () => {
      const { result, rerender } = await renderHook(
        ({ ids }: { ids: string[] }) => useStartupData(ids),
        {
          initialProps: { ids: ['a'] },
        }
      );
      await flushInteractions();
      const first = result.current.data;
      expect(first?.previewTracks.size).toBe(1);

      await rerender({ ids: ['a', 'b'] });

      expect(result.current.data).toBe(first);

      await flushInteractions();

      expect(result.current.data?.previewTracks.size).toBe(2);
    });

    it('keeps the last bundle when the engine read fails', async () => {
      const { result } = await renderHook(() => useStartupData(['a']));
      await flushInteractions();
      const first = result.current.data;
      expect(first).not.toBeNull();

      engineUseStartupDataDeferredBundle.getStartupData.mockImplementation(() => {
        throw new Error('engine busy');
      });
      await act(() => {
        for (const notify of subscribers) notify();
      });
      await flushInteractions();

      expect(result.current.data).toBe(first);
    });

    vaultIt(
      'carries the summary card, feed card blocks, preview tracks, sparklines and the search offer, and nothing else',
      async () => {
        const { result } = await renderHook(() => useStartupData([]));
        await flushInteractions();

        expect(engineUseStartupDataDeferredBundle.getStartupData).toHaveBeenCalledTimes(1);
        expect(result.current.data?.previewTracks.size).toBe(0);
        expect(Object.keys(result.current.data ?? {}).sort()).toEqual([
          'feedCardBlocks',
          'previewTracks',
          'remoteSearch',
          'sparklines',
          'summaryCardData',
        ]);
      }
    );

    vaultIt('makes no engine call once the feed has unmounted', async () => {
      const { unmount } = await renderHook(() => useStartupData(['a']));
      await unmount();
      await flushInteractions();

      expect(engineUseStartupDataDeferredBundle.getStartupData).not.toHaveBeenCalled();
    });
  });
});
