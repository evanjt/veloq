/**
 * Scenario: the range panel and the sections card read the day's request share
 * and the staged cut's progress from the engine.
 *
 * Expected behaviour: the share follows the governor's own channel with no
 * activity stored, and the staged progress is absent when the engine reports
 * none.
 */

import { act, renderHook } from '@testing-library/react-native';

import { FfiJobState, SyncState } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import {
  useDailyLimit,
  useJobsList,
  useStagedHistory,
} from '@/features/settings/hooks/useBackgroundJobs';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let listReads = 0;
let jobRows: Record<string, unknown>[] = [];
let dailyLimit: { used: number; perDay: number; resetsAtMs: number } | undefined;
let stagedHistory: { done: number; total: number; daysToFinish?: number } | undefined;
const listeners = new Map<string, Set<() => void>>();

function engine() {
  return {
    getSyncStatus: () => ({ state: SyncState.Idle, inFlight: 0, completed: 0, total: 0 }),
    getJobsListData: () => {
      listReads += 1;
      return { rows: jobRows, dailyLimit, stagedHistory };
    },
    subscribe: (event: string, callback: () => void) => {
      const forEvent = listeners.get(event) ?? new Set<() => void>();
      forEvent.add(callback);
      listeners.set(event, forEvent);
      return () => forEvent.delete(callback);
    },
  } as unknown as ReturnType<typeof getEngine>;
}

describe('jobs reads', () => {
  beforeEach(() => {
    listeners.clear();
    listReads = 0;
    jobRows = [];
    dailyLimit = undefined;
    stagedHistory = undefined;
    mockGetEngine.mockImplementation(() => engine());
  });

  it('moves the daily request count when the governor spends one, with no activity stored', async () => {
    dailyLimit = { used: 120, perDay: 800, resetsAtMs: Date.UTC(2026, 10, 9) };
    const { result } = renderHook(() => useDailyLimit());
    expect(result.current?.used).toBe(120);

    dailyLimit = { ...dailyLimit, used: 121 };
    await act(() => {
      listeners.get('requestBudgetChanged')?.forEach((callback) => callback());
    });

    expect(result.current?.used).toBe(121);
  });

  it('marks the list unreadable when the engine read throws', async () => {
    mockGetEngine.mockReturnValue({
      ...engine(),
      getJobsListData: () => {
        throw new Error('locked');
      },
    } as unknown as ReturnType<typeof getEngine>);
    const { result } = renderHook(() => useJobsList());
    expect(result.current.rows).toEqual([]);
    expect(result.current.unreadable).toBe(true);
  });

  it('reads no daily limit where the governor reports none', async () => {
    const { result } = renderHook(() => useDailyLimit());
    expect(result.current).toBeNull();
  });

  it("carries the staged cut's history progress, and none when the engine reports none", async () => {
    const none = renderHook(() => useStagedHistory());
    expect(none.result.current).toBeNull();
    none.unmount();
    stagedHistory = { done: 412, total: 1840, daysToFinish: 3 };
    expect(renderHook(() => useStagedHistory()).result.current).toEqual({
      done: 412,
      total: 1840,
      daysToFinish: 3,
    });
  });

  it('takes one engine read per announcement however many readers are mounted', async () => {
    const readers = [1, 2, 3].map(() => renderHook(() => useJobsList()));
    const mounted = listReads;

    await act(() => {
      listeners.get('activities')?.forEach((callback) => callback());
    });

    expect(listReads - mounted).toBe(1);
    readers.forEach((reader) => reader.unmount());
  });

  it('reads again when a reader mounts after every other has unmounted', async () => {
    renderHook(() => useJobsList()).unmount();
    const before = listReads;
    dailyLimit = { used: 5, perDay: 800, resetsAtMs: Date.UTC(2026, 10, 9) };

    const { result } = renderHook(() => useJobsList());

    expect(listReads).toBeGreaterThan(before);
    expect(result.current.dailyLimit?.used).toBe(5);
  });

  describe('while a job runs', () => {
    const running = (done: number) => ({
      job: 'elevation',
      state: FfiJobState.Running,
      done,
      total: 10,
    });

    beforeEach(() => {
      jest.useFakeTimers();
      jobRows = [running(3)];
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('notifies a reader once for a changed count and not for an identical read', async () => {
      let renders = 0;
      const reader = renderHook(() => {
        renders += 1;
        return useJobsList({ live: true });
      });
      const settled = renders;

      await act(() => {
        jest.advanceTimersByTime(10_000);
      });
      expect(renders).toBe(settled);

      jobRows = [running(4)];
      await act(() => {
        jest.advanceTimersByTime(1000);
      });
      expect(renders).toBe(settled + 1);
      expect(reader.result.current.rows[0]).toMatchObject({ done: 4 });
      reader.unmount();
    });

    it('starts no interval for a reader that is only a header mark', async () => {
      const reader = renderHook(() => useJobsList());
      const mounted = listReads;
      await act(() => {
        jest.advanceTimersByTime(5000);
      });
      expect(listReads).toBe(mounted);
      reader.unmount();
    });
  });
});
