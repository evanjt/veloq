import { renderHook, waitFor, act } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import {
  useActivity,
  useActivityIntervals,
  useActivityStreams,
} from '@/features/activity/hooks/useActivities';
import { getEngine } from '@/shared/native/engine';
import { queryKeys } from '@/shared/query/queryKeys';
import { streamBuffers } from '@/__tests__/__shared__/streamBuffers';
import { queryClient } from '@/shared/query/QueryProvider';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
      }),
  ])
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

const engine = {
  getActivityRecord: jest.fn(() => ({ id: 'a1', name: 'Morning ride', isDetail: true })),
  getActivityIntervals: jest.fn(() => ({ intervals: [] })),
  getActivityStreams: jest.fn(() => streamBuffers({ time: [0, 1, 2] })),
  syncActivityDetail: jest.fn(),
  syncActivityIntervals: jest.fn(),
  syncActivityStreams: jest.fn(),
  subscribe: jest.fn(() => () => {}),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const PAST_THE_WINDOW_MS = 6 * 60 * 1000;

const WITHIN_THE_WINDOW_MS = 3 * 60 * 1000;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

async function openDetail() {
  const view = await renderHook(() => useActivity('a1'), { wrapper });
  await waitFor(() => expect(view.result.current.data).not.toBeUndefined());
  return view;
}

const stored = { id: 'ride-7', name: 'Harbour loop', isDetail: true };

const engineActivityRecordReadFailure = {
  getActivityRecord: jest.fn(),
  syncActivityDetail: jest.fn(),
  subscribe: jest.fn(() => () => {}),
};

function wrapperActivityRecordReadFailure({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

const lockedRead = () => {
  throw new Error('database is locked');
};

const engineUseActivitiesBodyStoredWakesOnlyItsOwnBody = {
  getActivityStreams: jest.fn(() => streamBuffers({ time: [0, 1, 2] })),
  syncActivityStreams: jest.fn(),
  subscribe: jest.fn((_channel: string, _listener: (payload?: unknown) => void) => () => {}),
};

function announce(payload: unknown) {
  return act(async () => {
    for (const [channel, listener] of engineUseActivitiesBodyStoredWakesOnlyItsOwnBody.subscribe
      .mock.calls) {
      if (channel === 'bodyStored') listener(payload);
    }
  });
}

const engineUseActivitiesStreamsReadOncePerRender = {
  getActivityStreams: jest.fn(
    () => streamBuffers({ time: [0, 1, 2] }) as ReturnType<typeof streamBuffers> | null
  ),
  syncActivityStreams: jest.fn(),
  subscribe: jest.fn((_channel: string, _listener: () => void) => () => {}),
};

afterAll(settleVariants);

describe('activityDetailRetention', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: a rider opens one activity after another. Each detail brings its
   * body, its intervals and its streams into the query cache.
   *
   * Expected behaviour: an open detail keeps everything it is showing, and a
   * closed one is let go within minutes. SQLite is the source and a re-read is
   * sub-second, so nothing is worth pinning for hours.
   */

  /** Longer than the retention window, so anything unmounted is gone. */

  /** Inside it, so a step to a neighbour and back is still a cache hit. */

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
  });

  afterEach(() => {
    client.clear();
    jest.useRealTimers();
  });

  describe('activity detail retention', () => {
    it('keeps the body an open detail is showing', async () => {
      const view = await openDetail();
      const readsAtOpen = engine.getActivityRecord.mock.calls.length;

      jest.advanceTimersByTime(PAST_THE_WINDOW_MS);

      expect(view.result.current.data).toMatchObject({ id: 'a1' });
      expect(engine.getActivityRecord).toHaveBeenCalledTimes(readsAtOpen);
    });

    vaultIt('lets a closed detail go and reads the engine again on reopen', async () => {
      const view = await openDetail();
      const readsAtOpen = engine.getActivityRecord.mock.calls.length;
      await view.unmount();

      jest.advanceTimersByTime(PAST_THE_WINDOW_MS);
      await openDetail();

      expect(engine.getActivityRecord.mock.calls.length).toBeGreaterThan(readsAtOpen);
    });

    vaultIt('still has the body for a step to a neighbour and back', async () => {
      const view = await openDetail();
      const readsAtOpen = engine.getActivityRecord.mock.calls.length;
      await view.unmount();

      jest.advanceTimersByTime(WITHIN_THE_WINDOW_MS);
      await openDetail();

      expect(engine.getActivityRecord).toHaveBeenCalledTimes(readsAtOpen);
    });

    const detailQueries: [string, () => { data: unknown }, readonly unknown[]][] = [
      ['body', () => useActivity('a1'), queryKeys.activities.detail('a1')],
      ['intervals', () => useActivityIntervals('a1'), queryKeys.activities.intervals('a1')],
      ['streams', () => useActivityStreams('a1'), queryKeys.activities.streams('a1')],
    ];

    vaultIt.each(detailQueries)(
      'holds the %s of a closed detail for minutes, not hours',
      async (_what, hook, key) => {
        const view = await renderHook(hook, { wrapper });
        await waitFor(() => expect(view.result.current.data).not.toBeUndefined());
        await view.unmount();

        jest.advanceTimersByTime(WITHIN_THE_WINDOW_MS);
        expect(client.getQueryCache().find({ queryKey: key })).toBeDefined();

        jest.advanceTimersByTime(PAST_THE_WINDOW_MS - WITHIN_THE_WINDOW_MS);
        expect(client.getQueryCache().find({ queryKey: key })).toBeUndefined();
      }
    );
  });
});

describe('activityRecordReadFailure', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: an open activity's stored record is read again, after a sync or a
   * cache drop, while the database is briefly locked and the engine's read fails.
   *
   * Expected behaviour: the failure is a failed read, which the app's query client
   * reads again, so the activity comes back on screen. It never becomes "nothing
   * stored", which sends the detail screen to wait for a download nobody started.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    (getEngine as jest.Mock).mockReturnValue(engineActivityRecordReadFailure);
  });

  afterEach(() => {
    queryClient.clear();
    jest.useRealTimers();
  });

  describe('a stored activity whose read fails', () => {
    it('reads it again and shows it rather than waiting for a download', async () => {
      engineActivityRecordReadFailure.getActivityRecord
        .mockImplementationOnce(lockedRead)
        .mockReturnValue(stored);

      const view = await renderHook(() => useActivity('ride-7'), {
        wrapper: wrapperActivityRecordReadFailure,
      });
      await act(async () => {
        await jest.runAllTimersAsync();
      });

      expect(view.result.current.data).toEqual(stored);
      expect(view.result.current.error).toBeNull();
      expect(engineActivityRecordReadFailure.syncActivityDetail).not.toHaveBeenCalled();
    });

    it('comes back when a re-read of an open activity fails once', async () => {
      engineActivityRecordReadFailure.getActivityRecord.mockReturnValue(stored);
      const view = await renderHook(() => useActivity('ride-7'), {
        wrapper: wrapperActivityRecordReadFailure,
      });
      await act(async () => {
        await jest.runAllTimersAsync();
      });
      expect(view.result.current.data).toEqual(stored);

      engineActivityRecordReadFailure.getActivityRecord.mockImplementationOnce(lockedRead);
      await act(async () => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.activities.detail('ride-7') });
        await jest.runAllTimersAsync();
      });

      expect(view.result.current.data).toEqual(stored);
      expect(view.result.current.error).toBeNull();
      expect(engineActivityRecordReadFailure.getActivityRecord).toHaveBeenCalledTimes(3);
      expect(engineActivityRecordReadFailure.syncActivityDetail).not.toHaveBeenCalled();
    });

    it('says the read failed, not that it is downloading, when it keeps failing', async () => {
      engineActivityRecordReadFailure.getActivityRecord.mockImplementation(lockedRead);

      const view = await renderHook(() => useActivity('ride-7'), {
        wrapper: wrapperActivityRecordReadFailure,
      });
      await act(async () => {
        await jest.runAllTimersAsync();
      });

      expect(view.result.current.error).not.toBeNull();
      expect(view.result.current.data).toBeUndefined();
      expect(view.result.current.bodyStatus).toBe('idle');
      expect(engineActivityRecordReadFailure.syncActivityDetail).not.toHaveBeenCalled();
    });
  });
});

describe('useActivities.bodyStoredWakesOnlyItsOwnBody', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: an activity detail is open while a sync stores bodies for other
   * activities and other kinds.
   *
   * Expected behaviour: only a `bodyStored` naming this activity and this kind
   * re-reads the stream body. Each re-read is a synchronous parse of 100-500 KB.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    (getEngine as jest.Mock).mockReturnValue(engineUseActivitiesBodyStoredWakesOnlyItsOwnBody);
  });

  afterEach(() => client.clear());

  describe('bodyStored wakes only the body it names', () => {
    it('ignores another activity and another kind, re-reads for its own streams once', async () => {
      const { result } = await renderHook(() => useActivityStreams('a1'), { wrapper });
      await waitFor(() => expect(result.current.isDownloaded).toBe(true));
      const reads = () =>
        engineUseActivitiesBodyStoredWakesOnlyItsOwnBody.getActivityStreams.mock.calls.length;
      const afterFirstPaint = reads();

      await announce({ kind: 'streams', activityId: 'a2' });
      await announce({ kind: 'intervals', activityId: 'a1' });
      await announce({ kind: 'power_curve', activityId: '' });
      expect(reads()).toBe(afterFirstPaint);

      await announce({ kind: 'streams', activityId: 'a1' });
      await waitFor(() => expect(reads()).toBe(afterFirstPaint + 1));
    });
  });
});

describe('useActivities.streamsReadOncePerRender', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the chart on an activity detail is scrubbed, so the screen
   * re-renders on every touch move.
   *
   * Expected behaviour: a re-render costs no engine call. The stored stream body
   * is 100-500 KB, reading it runs a `JSON.parse` and a SQLite `updated_at`
   * write under the engine write lock, and the gesture budget is one frame.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockGetEngine.mockReturnValue(
      engineUseActivitiesStreamsReadOncePerRender as unknown as ReturnType<typeof getEngine>
    );
  });

  afterEach(() => {
    client.clear();
    jest.useRealTimers();
  });

  describe('the streams hook reads the body once', () => {
    vaultIt('costs nothing on a re-render', async () => {
      const { result, rerender } = await renderHook(() => useActivityStreams('a1'), {
        wrapper,
      });
      await waitFor(() => expect(result.current.data?.time).toEqual(new Float64Array([0, 1, 2])));

      const afterFirstPaint =
        engineUseActivitiesStreamsReadOncePerRender.getActivityStreams.mock.calls.length;
      for (let frame = 0; frame < 20; frame++) await rerender(undefined);

      expect(engineUseActivitiesStreamsReadOncePerRender.getActivityStreams.mock.calls.length).toBe(
        afterFirstPaint
      );
    });

    vaultIt('reads the body once for the first paint, not twice', async () => {
      const { result } = await renderHook(() => useActivityStreams('a1'), { wrapper });
      await waitFor(() => expect(result.current.data?.time).toEqual(new Float64Array([0, 1, 2])));

      expect(engineUseActivitiesStreamsReadOncePerRender.getActivityStreams).toHaveBeenCalledTimes(
        1
      );
    });

    /** Nothing stored is the cue to ask Rust, and it must still fire exactly once. */
    vaultIt('asks the engine for a body it does not hold, once', async () => {
      engineUseActivitiesStreamsReadOncePerRender.getActivityStreams.mockReturnValue(null);

      const { rerender } = await renderHook(() => useActivityStreams('a2'), {
        wrapper,
      });
      await waitFor(() =>
        expect(engineUseActivitiesStreamsReadOncePerRender.syncActivityStreams).toHaveBeenCalled()
      );
      for (let frame = 0; frame < 5; frame++) await rerender(undefined);

      expect(engineUseActivitiesStreamsReadOncePerRender.syncActivityStreams).toHaveBeenCalledTimes(
        1
      );
    });

    /** An empty id is a screen with nothing open, and reads nothing at all. */
    vaultIt('reads nothing without an id', async () => {
      await renderHook(() => useActivityStreams(''), { wrapper });

      expect(engineUseActivitiesStreamsReadOncePerRender.getActivityStreams).not.toHaveBeenCalled();
      expect(
        engineUseActivitiesStreamsReadOncePerRender.syncActivityStreams
      ).not.toHaveBeenCalled();
    });
  });

  describe('stream download state', () => {
    it('keeps waiting after SQLite finishes, retries a timeout, and observes the stored body', async () => {
      jest.useFakeTimers();
      engineUseActivitiesStreamsReadOncePerRender.getActivityStreams.mockReturnValue(null);
      const { result } = await renderHook(() => useActivityStreams('pending'), {
        wrapper,
      });
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.bodyStatus).toBe('waiting');
      expect(result.current.isDownloaded).toBe(false);
      await act(() => jest.advanceTimersByTime(15_000));
      expect(result.current.bodyStatus).toBe('timedOut');
      await act(() => result.current.retryBody());
      expect(result.current.bodyStatus).toBe('waiting');
      expect(engineUseActivitiesStreamsReadOncePerRender.syncActivityStreams).toHaveBeenCalledTimes(
        2
      );
      engineUseActivitiesStreamsReadOncePerRender.getActivityStreams.mockReturnValue(
        streamBuffers({ time: [0, 1] })
      );
      await act(async () => {
        engineUseActivitiesStreamsReadOncePerRender.subscribe.mock.calls.find(
          ([channel]) => channel === 'bodyStored'
        )?.[1]();
      });
      await waitFor(() => expect(result.current.bodyStatus).toBe('idle'));
      expect(result.current.isDownloaded).toBe(true);
      expect(result.current.data.time).toEqual(new Float64Array([0, 1]));
      jest.useRealTimers();
    });

    it('recognises a fetched empty body', async () => {
      engineUseActivitiesStreamsReadOncePerRender.getActivityStreams.mockReturnValue(
        streamBuffers()
      );
      const { result } = await renderHook(() => useActivityStreams('empty'), {
        wrapper,
      });
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.isDownloaded).toBe(true);
      await waitFor(() => expect(result.current.bodyStatus).toBe('idle'));
      expect(result.current.data).toEqual({});
      expect(
        engineUseActivitiesStreamsReadOncePerRender.syncActivityStreams
      ).not.toHaveBeenCalled();
    });
  });
});
