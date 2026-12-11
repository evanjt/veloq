import { renderHook, waitFor, act } from '@testing-library/react-native';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useStrengthScreenData } from '@/features/strength/hooks/useStrengthScreenData';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/useEngineReady', () => ({
  useEngineReady: () => true,
}));

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => mockEngine,
}));

const mockEngine: Record<string, unknown> = {};

const emptySummary = {
  muscleVolumes: [],
  activityCount: 0,
  totalSets: 0,
  maxWeightedSets: 0,
  balance: [],
};

const listeners = new Map<string, (payload?: unknown) => void>();

function screenData(activityCount: number) {
  return {
    summary: {
      muscleVolumes: [],
      activityCount,
      totalSets: activityCount * 4,
      maxWeightedSets: 0,
      shadeCeilings: [0, 0, 0, 0, 0],
      balance: [],
    },
    weekly: [],
    progressions: [],
    exercises: [],
    owedCount: 0,
  };
}

/**
 * Scenario: the strength tab is read on one day, left, and opened again after
 * midnight within the cache's lifetime.
 *
 * Expected behaviour: the second open reads the engine again over the new
 * window, rather than serving the previous day's period from the cache.
 */

describe('useStrengthScreenData across midnight', () => {
  afterEach(() => jest.useRealTimers());

  it('reads the engine again when the day has changed', async () => {
    jest.useFakeTimers({
      doNotFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'queueMicrotask',
        'nextTick',
      ],
    });
    const windows: number[] = [];
    Object.assign(mockEngine, {
      subscribe: () => () => undefined,
      getStrengthScreenData: (startTs: number) => {
        windows.push(startTs);
        return { summary: emptySummary, weekly: [], progressions: [], exercises: [], owedCount: 0 };
      },
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    jest.setSystemTime(new Date(2026, 10, 3, 12, 0, 0));
    const first = await renderHook(() => useStrengthScreenData('1m'), { wrapper });
    await waitFor(() => expect(first.result.current.data).toBeTruthy());
    first.unmount();

    jest.setSystemTime(new Date(2026, 10, 4, 12, 0, 0));
    const second = await renderHook(() => useStrengthScreenData('1m'), { wrapper });
    await waitFor(() => expect(second.result.current.data).toBeTruthy());

    expect(windows).toHaveLength(2);
    expect(windows[1]).toBeGreaterThan(windows[0]);
  });
});

/**
 * Scenario: the strength screen is read while its FIT files are still
 * downloading, so the first read is empty. The files then land and the engine
 * announces `fitParsed`.
 *
 * Expected behaviour: the screen read is fetched again and returns the parsed
 * sets, rather than keeping the empty summary.
 */

describe('useStrengthScreenData on fitParsed', () => {
  it('re-reads the screen once a parse lands after an empty first read', async () => {
    let reads = 0;
    Object.assign(mockEngine, {
      subscribe: (event: string, callback: (payload?: unknown) => void) => {
        listeners.set(event, callback);
        return () => listeners.delete(event);
      },
      getStrengthScreenData: () => {
        reads += 1;
        return screenData(reads === 1 ? 0 : 3);
      },
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = await renderHook(() => useStrengthScreenData('1m'), { wrapper });

    await waitFor(() => expect(result.current.data?.summary.activityCount).toBe(0));
    expect(listeners.has('fitParsed')).toBe(true);

    await act(() => listeners.get('fitParsed')?.());

    await waitFor(() => expect(result.current.data?.summary.activityCount).toBe(3));
    expect(reads).toBe(2);
  });
});
