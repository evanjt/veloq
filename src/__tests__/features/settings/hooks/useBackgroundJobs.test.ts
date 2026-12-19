/**
 * Scenario: the range panel and the sections card read the day's request share
 * and the staged cut's progress from the engine.
 *
 * Expected behaviour: the share follows the governor's own channel with no
 * activity stored, and the staged progress is absent when the engine reports
 * none.
 */

import { act, renderHook } from '@testing-library/react-native';

import { SyncState } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { useDailyLimit, useStagedHistory } from '@/features/settings/hooks/useBackgroundJobs';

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

let dailyLimit: { used: number; perDay: number; resetsAtMs: number } | undefined;
let stagedHistory: { done: number; total: number; daysToFinish?: number } | undefined;
const listeners = new Map<string, Set<() => void>>();

function engine() {
  return {
    getSyncStatus: () => ({ state: SyncState.Idle, inFlight: 0, completed: 0, total: 0 }),
    getJobsListData: () => ({ rows: [], history: [], dailyLimit, stagedHistory }),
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

  it('reads no daily limit where the governor reports none', async () => {
    const { result } = renderHook(() => useDailyLimit());
    expect(result.current).toBeNull();
  });

  it("carries the staged cut's history progress, and none when the engine reports none", async () => {
    expect(renderHook(() => useStagedHistory()).result.current).toBeNull();
    stagedHistory = { done: 412, total: 1840, daysToFinish: 3 };
    expect(renderHook(() => useStagedHistory()).result.current).toEqual({
      done: 412,
      total: 1840,
      daysToFinish: 3,
    });
  });
});
